"""Compaction: summarize older history between turns while the session keeps every message."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from agent import Agent, JSONSession, RateLimitError, SQLiteSession, Tool
from agent.client import context_window
from agent.compaction import SUMMARY_PROMPT, model_view, split_point, transcript


def reply(content=None, calls=None, usage=None, finish=None):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = calls
    finish = finish or ("tool_calls" if calls else "stop")
    return json.dumps({"choices": [{"message": message, "finish_reason": finish}], "usage": usage})


def call(call_id, a, b):
    return {"id": call_id, "type": "function", "function": {"name": "add", "arguments": json.dumps({"a": a, "b": b})}}


def turn(text, answer):
    return [{"role": "user", "content": text}, {"role": "assistant", "content": answer}]


@pytest.fixture
def answered():
    """A session holding one long, answered turn: worth compacting."""
    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 200}])
    session.add_items([{"role": "assistant", "content": "done " * 200}])
    return session


def is_summary_request(messages):
    return messages[0] == {"role": "system", "content": SUMMARY_PROMPT}


@pytest.fixture(params=["json", "sqlite"])
def session(request, tmp_path):
    if request.param == "json":
        yield JSONSession()
    else:
        with SQLiteSession(tmp_path / "sessions.db") as stored:
            yield stored


# ---- the view a model sees ----

def test_view_is_the_history_until_compacted():
    history = turn("a", "1") + turn("b", "2")
    assert model_view(history) == history


def test_view_uses_the_latest_marker_and_counts_kept_messages_without_markers():
    first, second, third = turn("a" * 50, "1"), turn("b" * 50, "2"), turn("c", "3")
    history = [*first, *second, {"role": "compaction", "summary": "S1", "keep": 2}, *third,
               {"role": "compaction", "summary": "S2", "keep": 4}, {"role": "user", "content": "d"}]
    view = model_view(history)
    assert "S2" in view[0]["content"] and view[0]["role"] == "user"
    assert view[1:] == [*second, *third, {"role": "user", "content": "d"}]  # the older marker is skipped


# ---- where to split ----

def test_split_keeps_the_latest_whole_turns():
    view = turn("x" * 600, "1") + turn("y" * 600, "2") + [
        {"role": "user", "content": "z" * 100},
        {"role": "assistant", "content": None, "tool_calls": [call("t", 1, 2)]},
        {"role": "tool", "tool_call_id": "t", "content": "3"},
        {"role": "assistant", "content": "3"}]
    assert split_point(view, window=1000) == 4  # whole turns that fit 250 tokens: only the last


def batch(call_id, result):
    return [{"role": "assistant", "content": None, "tool_calls": [call(call_id, 1, 2)]},
            {"role": "tool", "tool_call_id": call_id, "content": result}]


@pytest.mark.parametrize("view, expected", [
    ([], 0),
    (turn("a", "1"), 0),                                                  # everything fits: nothing to do
    (turn("x" * 1000, "1"), 2),                                           # answered, too large: summarize it all
    (turn("a", "1") + [{"role": "user", "content": "x" * 1500}], 2),     # a large request alone: keep it
    # The current turn is too large: cut inside it, at the first batch whose remainder fits.
    (turn("a", "1") + [{"role": "user", "content": "x" * 1500}, *batch("t", "3")], 3),
    ([{"role": "user", "content": "q"}, *batch("a", "r" * 900), *batch("b", "s" * 300)], 3),
    # Even the last batch is too large: keep it anyway; the view shortens its results.
    ([{"role": "user", "content": "q"}, *batch("a", "r" * 900), *batch("b", "s" * 3000)], 3),
])
def test_split_edges(view, expected):
    assert split_point(view, window=1000) == expected


def test_without_a_window_the_budget_is_twenty_thousand_tokens():
    from agent.compaction import budgets, estimate_tokens
    assert budgets(None) == (20_000, 20_000) and budgets(1_000_000) == (20_000, 20_000)
    assert budgets(40_000) == (10_000, 6_000)
    small = turn("x" * 30_000, "1") + [{"role": "user", "content": "next"}]
    assert estimate_tokens(small) < 20_000 and split_point(small) == 0
    large = turn("x" * 90_000, "1") + [{"role": "user", "content": "next"}]
    assert split_point(large) == 2


def test_estimates_count_bytes_so_other_scripts_are_not_underestimated():
    from agent.compaction import estimate_tokens
    assert estimate_tokens([{"role": "user", "content": "汉" * 300}]) > 300  # Claude uses about one token each


def test_view_after_a_cut_inside_a_turn_repeats_the_request():
    request = {"role": "user", "content": "read a, b and c"}
    history = [request, *batch("a", "A"), *batch("b", "B"),
               {"role": "compaction", "summary": "Read a and b.", "keep": 2}]
    view = model_view(history)
    assert "Read a and b." in view[0]["content"]
    assert view[1] == request and view[2:] == batch("b", "B")
    assert view[2]["role"] == "assistant"  # the kept batch follows its request, never a bare tool result


def test_a_repeated_request_keeps_its_head_and_tail():
    request = {"role": "user", "content": "HEAD" + "m" * 5000 + "TAIL?"}
    history = [request, *batch("a", "A"), {"role": "compaction", "summary": "S", "keep": 2}]
    shown = model_view(history, window=1000)[1]["content"]  # 150 tokens: 450 bytes
    assert shown.startswith("HEAD") and shown.endswith("TAIL?") and "bytes omitted" in shown
    assert history[0] == request  # stored history is unchanged


def test_a_single_kept_turn_with_a_huge_request_is_shortened():
    history = [*turn("a", "1"), {"role": "user", "content": "x" * 5000},
               {"role": "compaction", "summary": "S", "keep": 1}]
    assert "bytes omitted" in model_view(history, window=1000)[1]["content"]


def test_a_kept_batch_larger_than_the_budget_has_its_results_shortened():
    history = [{"role": "user", "content": "q"}, *batch("a", "r" * 900), *batch("b", "s" * 3000),
               {"role": "compaction", "summary": "S", "keep": 2}]
    view = model_view(history, window=1000)
    from agent.compaction import estimate_tokens
    assert view[2:4][0]["tool_calls"] == batch("b", "")[0]["tool_calls"]
    assert "bytes omitted" in view[3]["content"] and estimate_tokens(view[2:]) <= 250


def test_transcript_shows_text_and_tool_calls():
    text = transcript([{"role": "user", "content": "add"},
                       {"role": "assistant", "content": None, "tool_calls": [call("t", 2, 3)]},
                       {"role": "tool", "tool_call_id": "t", "content": "5"}])
    assert text == '[user] add\n\n[assistant called add] {"a": 2, "b": 3}\n\n[tool] 5'


# ---- the agent compacts between turns ----

def scripted(answers, *, summary="Short summary.", usage=None, fail_summary=False):
    """Answer user turns with `answers`; answer a summary request with `summary`."""
    requests, answers = [], iter(answers)
    def respond(messages, **kwargs):
        requests.append(json.loads(json.dumps(messages)))
        if is_summary_request(messages):
            if fail_summary:
                raise RateLimitError(429, "busy")
            return reply(summary)
        return reply(next(answers), usage=usage)
    return respond, requests


def test_compacts_after_a_run_near_the_window_and_keeps_full_history(session):
    agent = Agent(model="m", system_prompt="Be brief.", compact_at=0.5, context_window=1000)
    respond, requests = scripted(["one " * 100, "two " * 100, "three"],
                                 usage={"prompt_tokens": 400, "completion_tokens": 200})
    first = agent.run("first " * 100, session=session, chat_fn=respond)
    assert first.compacted  # 600 tokens >= 50% of 1000
    stored = session.get_items()
    assert stored[-1]["role"] == "compaction" and stored[-1]["summary"] == "Short summary."
    assert [m["content"] for m in stored if m["role"] == "user"] == ["first " * 100]  # nothing deleted
    agent.run("second", session=session, chat_fn=respond)
    sent = [r for r in requests if not is_summary_request(r)][-1]  # the second turn's request
    assert sent[0] == {"role": "system", "content": "Be brief."}
    assert sent[1]["role"] == "user" and "Short summary." in sent[1]["content"]
    assert sent[-1] == {"role": "user", "content": "second"}
    assert "first " * 100 not in json.dumps(sent)  # the summarized turn is not sent again


@pytest.mark.parametrize("options, usage", [
    ({"compact_at": 0.9, "context_window": 1000}, {"prompt_tokens": 400, "completion_tokens": 200}),  # below
    ({"compact_at": None, "context_window": 1000}, {"prompt_tokens": 990, "completion_tokens": 9}),   # off
    ({"compact_at": 0.5, "context_window": 1000}, None),                                              # no usage
])
def test_no_compaction_below_the_threshold_or_when_off(options, usage, monkeypatch):
    monkeypatch.setattr("agent.runtime.context_window", lambda *a, **k: pytest.fail("no lookup needed"))
    session = JSONSession()
    respond, requests = scripted(["answer"], usage=usage)
    result = Agent(model="m", **options).run("task " * 50, session=session, chat_fn=respond)
    assert not result.compacted and len(requests) == 1
    assert all(m["role"] != "compaction" for m in session.get_items())


def test_window_comes_from_the_api_when_not_given(monkeypatch):
    looked_up = []
    monkeypatch.setattr("agent.runtime.context_window", lambda model, **kw: looked_up.append(model) or 1000)
    respond, _ = scripted(["answer " * 50], usage={"prompt_tokens": 900, "completion_tokens": 50})
    assert Agent(model="m").run("task " * 400, session=JSONSession(), chat_fn=respond).compacted
    assert looked_up == ["m", "m"]  # before the first request, and after the run (the client caches the list)


def test_window_is_that_of_the_model_that_answered(monkeypatch):
    looked_up = []
    monkeypatch.setattr("agent.runtime.context_window", lambda model, **kw: looked_up.append(model) or 1000)
    routed = json.dumps({"model": "x/routed", "usage": {"prompt_tokens": 10},
                         "choices": [{"message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}]})
    Agent(model="openrouter/auto").run("task", session=JSONSession(), chat_fn=lambda **kw: routed)
    # Before the request only the configured name is known; afterwards, the model that answered,
    # since a router's own listing says little about the model it picked.
    assert looked_up == ["openrouter/auto", "x/routed"]


@pytest.mark.parametrize("summary_finish, stored", [("stop", True), ("length", False)])
def test_the_summary_request_is_accounted_for(summary_finish, stored):
    summary_usage = {"prompt_tokens": 700, "completion_tokens": 120, "cost": 0.0015}
    def respond(messages, **kwargs):
        if is_summary_request(messages):
            return reply("Short.", usage=summary_usage, finish=summary_finish)
        return reply("answer", usage={"prompt_tokens": 900, "completion_tokens": 50})
    result = Agent(model="m", context_window=1000).run("task " * 400, session=JSONSession(), chat_fn=respond)
    assert result.compacted is stored
    assert result.compaction_usage == summary_usage  # paid for even when the summary is not kept
    assert result.usage == [{"prompt_tokens": 900, "completion_tokens": 50}]


def test_auto_summary_does_not_inherit_task_parameters():
    transport = {"base_url": "https://example.com/v1", "api_key": "test", "timeout": 2, "max_retries": 0}
    business = {"response_format": {"type": "json_object"}, "stop": ["END"], "max_tokens": 7,
                "tool_choice": "required", "temperature": 0.9}

    def respond(messages, **options):
        if is_summary_request(messages):
            assert options == {"model": "m", **transport, "max_tokens": 100}  # its own cap: a tenth of the window
            return reply("Short.")
        assert options == {"model": "m", **transport, **business}
        return reply("answer", usage={"prompt_tokens": 900, "completion_tokens": 50})

    result = Agent(model="m", context_window=1000).run(
        "task " * 400, session=JSONSession(), chat_fn=respond, **transport, **business)
    assert result.compacted


def test_no_compaction_usage_without_a_summary_request():
    respond, _ = scripted(["answer"], usage={"prompt_tokens": 10})
    assert Agent(model="m", context_window=1000).run("task", session=JSONSession(), chat_fn=respond).compaction_usage is None


def test_failed_summary_keeps_history_and_the_answer():
    session = JSONSession()
    respond, _ = scripted(["answer"], usage={"prompt_tokens": 900}, fail_summary=True)
    result = Agent(model="m", context_window=1000).run("task " * 50, session=session, chat_fn=respond)
    assert result.content == "answer" and not result.compacted
    assert [m["role"] for m in session.get_items()] == ["user", "assistant"]


def test_a_summary_that_does_not_shrink_the_view_is_not_stored():
    session = JSONSession()
    session.add_items([{"role": "user", "content": "hi"}])
    session.add_items([{"role": "assistant", "content": "hello"}])
    respond, _ = scripted([], summary="a much longer summary than the short exchange it replaces " * 5)
    assert not Agent(model="m").compact(session, chat_fn=respond)
    assert [m["role"] for m in session.get_items()] == ["user", "assistant"]


def test_a_summary_cut_off_at_the_output_limit_is_not_stored(answered):
    before = answered.get_items()
    assert not Agent(model="m").compact(answered, chat_fn=lambda **kw: reply("Half a summ", finish="length"))
    assert answered.get_items() == before


def test_a_refusal_is_not_stored_as_the_summary(answered):
    before = answered.get_items()
    refusal = json.dumps({"choices": [{"finish_reason": "stop", "message": {
        "role": "assistant", "content": "I can't help with that.", "refusal": "I can't help with that."}}]})
    assert not Agent(model="m").compact(answered, chat_fn=lambda **kw: refusal)
    assert answered.get_items() == before


def test_manual_compaction_keeps_an_unfinished_request_resumable(answered):
    session = answered
    session.add_items([{"role": "user", "content": "pending request"}])
    agent = Agent(model="m", context_window=1000)
    respond, requests = scripted(["resumed"])
    assert agent.compact(session, chat_fn=respond)
    assert agent.resume(session, chat_fn=respond).content == "resumed"
    assert requests[-1][-1] == {"role": "user", "content": "pending request"}


def test_compacted_answered_session_has_nothing_to_resume(answered):
    session = answered
    respond, _ = scripted([])
    assert Agent(model="m", context_window=1000).compact(session, chat_fn=respond)
    with pytest.raises(ValueError, match="unfinished request"):
        Agent(model="m").resume(session, chat_fn=respond)  # the summary is not an unanswered request


def test_tools_still_work_after_compaction(answered):
    session = answered
    agent = Agent(model="m", tools=[Tool("add", "Add", {}, lambda a, b: a + b)], context_window=1000)
    replies = iter([reply("Short summary."), reply(calls=[call("t", 2, 3)]), reply("5")])
    agent.compact(session, chat_fn=lambda **kw: next(replies))
    assert agent.run("add 2 and 3", session=session, chat_fn=lambda **kw: next(replies)).content == "5"


# ---- markers in storage ----

def test_markers_survive_saving_and_loading(answered, tmp_path):
    session = answered
    respond, _ = scripted([])
    assert Agent(model="m", context_window=1000).compact(session, chat_fn=respond)
    session.save(tmp_path / "s.json")
    restored = JSONSession.load(tmp_path / "s.json")
    assert restored.get_items() == session.get_items()
    assert model_view(restored.get_items())[0]["content"].endswith("Short summary.")


@pytest.mark.parametrize("marker", [
    {"role": "compaction", "summary": "", "keep": 0},
    {"role": "compaction", "summary": "S", "keep": -1},
    {"role": "compaction", "summary": "S", "keep": True},
    {"role": "compaction", "summary": "S", "keep": 5},   # more than the history holds
])
def test_invalid_markers_are_rejected_and_nothing_is_stored(session, marker):
    session.add_items([{"role": "user", "content": "Task"}])
    session.add_items([{"role": "assistant", "content": "done"}])
    with pytest.raises(ValueError):
        session.add_items([marker])
    assert [m["role"] for m in session.get_items()] == ["user", "assistant"]


def test_a_marker_cannot_start_a_conversation(session):
    with pytest.raises(ValueError):
        session.add_items([{"role": "compaction", "summary": "S", "keep": 0}])


# ---- the context window lookup ----

def test_context_window_is_read_once_per_base_url():
    requests = []

    class Models(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append(self.path)
            body = json.dumps({"data": [{"id": "a/m", "context_length": 64000}, {"id": "b/m"}]}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Models)
    threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()
    try:
        base = f"http://127.0.0.1:{server.server_port}/v1"
        assert context_window("a/m", base_url=base) == 64000
        assert context_window("b/m", base_url=base) is None  # listed without a window
        assert context_window("c/m", base_url=base) is None  # not listed
        assert requests == ["/v1/models"]
    finally:
        server.shutdown()
        server.server_close()


def test_an_api_without_a_model_list_is_asked_once():
    requests = []

    class NoModels(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append(self.path)
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), NoModels)
    threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()
    try:
        base = f"http://127.0.0.1:{server.server_port}/v1"
        assert context_window("m", base_url=base) is None
        assert context_window("m", base_url=base) is None
        assert requests == ["/v1/models"]
    finally:
        server.shutdown()
        server.server_close()


def test_transcript_keeps_both_ends_of_long_tool_text():
    from agent.compaction import TRANSCRIPT_TOOL_CHARS
    long = "H" * 1500 + "M" * 3000 + "T" * 1500
    text = transcript([{"role": "user", "content": "U" * 5000},
                       {"role": "assistant", "content": None, "tool_calls": [
                           {"id": "c", "type": "function", "function": {"name": "write", "arguments": long}}]},
                       {"role": "tool", "tool_call_id": "c", "content": long}])
    half = TRANSCRIPT_TOOL_CHARS // 2
    assert "U" * 5000 in text  # user text is not clipped
    assert text.count("H" * half) == 2 and text.count("T" * half) == 2
    assert "M" * 100 not in text and text.count("[... 4000 characters omitted ...]") == 2


@pytest.mark.parametrize("window, expected", [(None, 8192), (1_000_000, 8192), (40_000, 4000), (5, 1)])
def test_summary_length_cap(window, expected):
    from agent.compaction import summary_max_tokens
    assert summary_max_tokens(window) == expected


def test_manual_compaction_caps_the_summary_unless_told_otherwise():
    seen = []
    def respond(messages, **options):
        seen.append(options.get("max_tokens"))
        return reply("Short.")
    def long_session():
        session = JSONSession()
        session.add_items([{"role": "user", "content": "old " * 20_000}])  # more than 20,000 tokens
        session.add_items([{"role": "assistant", "content": "done " * 200}])
        return session
    Agent(model="m").compact(long_session(), chat_fn=respond)
    Agent(model="m", context_window=20_000).compact(long_session(), chat_fn=respond)
    Agent(model="m").compact(long_session(), chat_fn=respond, max_tokens=300)
    assert seen == [8192, 2000, 300]


def test_a_marker_may_keep_from_inside_a_turn_but_never_from_a_tool_result(session):
    session.add_items([{"role": "user", "content": "Task"}])
    session.add_items(batch("a", "A"))
    with pytest.raises(ValueError, match="tool result"):
        session.add_items([{"role": "compaction", "summary": "S", "keep": 1}])
    session.add_items([{"role": "compaction", "summary": "S", "keep": 2}])  # from the batch's assistant
    assert session.get_items()[-1]["keep"] == 2


def test_an_unfinished_long_turn_is_cut_inside_and_resumes_with_its_request():
    session = JSONSession()
    session.add_items([{"role": "user", "content": "read a, b and c"}])
    session.add_items(batch("a", "A" * 1500))
    session.add_items(batch("b", "B" * 300))
    agent = Agent(model="m", tools=[Tool("add", "Add", {}, lambda a, b: a + b)], context_window=1000)
    respond, requests = scripted(["done"], summary="Read a: it is all A.")
    assert agent.compact(session, chat_fn=respond)
    marker = session.get_items()[-1]
    assert marker["role"] == "compaction" and marker["keep"] == 2  # the batch for b, from its assistant message
    summary_request = next(r for r in requests if is_summary_request(r))
    assert "read a, b and c" in summary_request[1]["content"] and "A" * 1500 in summary_request[1]["content"]
    assert agent.resume(session, chat_fn=respond).content == "done"
    sent = requests[-1]
    assert "Read a: it is all A." in sent[0]["content"]
    assert sent[1] == {"role": "user", "content": "read a, b and c"}
    assert sent[2:] == batch("b", "B" * 300)
    assert "A" * 100 not in json.dumps(sent)  # a's result is only in the summary now


# ---- before each request ----

def reading_agent(**options):
    """An agent with a `read` tool returning a large page for each call."""
    page = Tool("read", "Read", {}, lambda name: f"{name}: " + "w" * 900)
    return Agent(model="m", tools=[page], **options)


def read_call(call_id, name):
    return {"id": call_id, "type": "function", "function": {"name": "read", "arguments": json.dumps({"name": name})}}


def test_a_growing_turn_is_compacted_between_batches_and_continues():
    session = JSONSession()
    sent = []
    replies = iter([reply(calls=[read_call("a", "a")], usage={"prompt_tokens": 60, "completion_tokens": 10}),
                    reply(calls=[read_call("b", "b")], usage={"prompt_tokens": 400, "completion_tokens": 10}),
                    reply(calls=[read_call("c", "c")], usage={"prompt_tokens": 700, "completion_tokens": 10}),
                    reply("done", usage={"prompt_tokens": 500, "completion_tokens": 5})])
    def respond(messages, **kwargs):
        if is_summary_request(messages):
            return reply("Read a and b.", usage={"prompt_tokens": 300, "completion_tokens": 20})
        sent.append(json.loads(json.dumps(messages)))
        return next(replies)
    result = reading_agent(compact_at=0.8, context_window=1000).run(
        "read a, b and c", session=session, chat_fn=respond)
    assert result.content == "done"
    before, after = sent[2], sent[3]  # 700 reported + c's page added crosses 800 before the fourth request
    assert any("w" * 900 in (m.get("content") or "") for m in before)
    assert "Read a and b." in after[0]["content"] and after[1] == {"role": "user", "content": "read a, b and c"}
    assert after[2]["tool_calls"][0]["id"] == "c"  # the latest batch, kept from its assistant message
    assert result.compacted and result.compactions == [{"prompt_tokens": 300, "completion_tokens": 20}]
    assert result.usage[-1] == {"prompt_tokens": 500, "completion_tokens": 5}  # summaries are not model turns
    stored = [m["role"] for m in session.get_items()]
    assert stored.count("tool") == 3 and "compaction" in stored  # nothing was deleted
    assert [m["role"] for m in result.messages].count("tool") == 3  # the run's own record is complete


def test_a_compaction_that_stores_nothing_is_not_retried_in_the_same_run():
    session = JSONSession()
    summaries = []
    replies = iter([reply(calls=[read_call(str(i), str(i))], usage={"prompt_tokens": 900, "completion_tokens": 10})
                    for i in range(3)] + [reply("done")])
    def respond(messages, **kwargs):
        if is_summary_request(messages):
            summaries.append(1)
            return reply("cut off", finish="length")  # an incomplete summary is never stored
        return next(replies)
    result = reading_agent(compact_at=0.8, context_window=1000).run("read", session=session, chat_fn=respond)
    assert result.content == "done" and summaries == [1]  # tried once, then the API decides
    assert not result.compacted and len(result.compactions) == 1


@pytest.mark.parametrize("options, session", [
    ({"compact_at": 0.8}, None),                  # a fresh task: nothing to store a summary in
    ({"compact_at": None}, JSONSession()),        # automatic compaction is off
])
def test_no_window_lookup_without_automatic_compaction(options, session, monkeypatch):
    monkeypatch.setattr("agent.runtime.context_window", lambda *a, **k: pytest.fail("no lookup needed"))
    Agent(model="m", **options).run("task", session=session, chat_fn=lambda **kw: reply("ok"))


def test_an_unknown_window_sends_the_request_unchanged():
    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 20_000}, {"role": "assistant", "content": "ok"}])
    def respond(messages, **kwargs):
        assert not is_summary_request(messages)
        return reply("ok")
    assert not Agent(model="m").run("next", session=session, chat_fn=respond).compacted


# ---- a provider with a real limit ----

def limited_provider(window_tokens, pages):
    """A model that reads `pages` and then answers, served by an API that refuses oversized requests.

    The API counts 4 bytes per token, fewer tokens than the runtime's estimate, and
    reports usage like a real provider; a summary request is answered too.
    """
    from agent.errors import status_error
    calls, refused, summaries = iter(range(pages)), [], []

    def respond(messages, **kwargs):
        tokens = len(json.dumps(messages, ensure_ascii=False).encode()) // 4
        if tokens > window_tokens:
            refused.append(tokens)
            raise status_error(400, f"This endpoint's maximum context length is {window_tokens} tokens. "
                                    f"However, you requested about {tokens} tokens")
        usage = {"prompt_tokens": tokens, "completion_tokens": 10}
        if is_summary_request(messages):
            summaries.append(tokens)
            return reply("Pages read so far: all w.", usage=usage)
        number = next(calls, None)
        if number is None:
            return reply("done", usage=usage)
        return reply(calls=[read_call(f"c{number}", f"p{number}")], usage=usage)
    return respond, refused, summaries


def test_a_tool_loop_that_would_overflow_is_compacted_in_time():
    respond, refused, summaries = limited_provider(1000, pages=6)
    session = JSONSession()
    result = reading_agent(compact_at=0.8, context_window=1000).run("read six pages", session=session, chat_fn=respond)
    assert result.content == "done" and refused == []
    assert summaries and result.compacted and len(result.compactions) == len(summaries)
    assert [m["role"] for m in session.get_items()].count("tool") == 6  # every page is still stored


def test_without_compaction_the_refused_request_stops_the_run():
    from agent import ContextLimitExceeded
    respond, refused, _ = limited_provider(1000, pages=6)
    session = JSONSession()
    with pytest.raises(ContextLimitExceeded) as caught:
        reading_agent(compact_at=None, context_window=1000).run("read six pages", session=session, chat_fn=respond)
    assert len(refused) == 1 and caught.value.requested == refused[0] and caught.value.window == 1000
    stored = session.get_items()
    assert stored[-1]["role"] == "tool"  # the completed batches stay stored, ready to compact and resume
