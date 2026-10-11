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
    assert split_point(view) == 4  # the kept part starts at a user message, never inside a tool batch


@pytest.mark.parametrize("view, expected", [
    ([], 0),
    (turn("x" * 300, "1"), 2),                                          # answered: summarize it all
    # Unfinished, and the current turn alone is more than the kept share: keep that turn anyway.
    (turn("a", "1") + [{"role": "user", "content": "x" * 600}], 2),
    (turn("a", "1") + [{"role": "user", "content": "x" * 600},
                       {"role": "assistant", "content": None, "tool_calls": [call("t", 1, 2)]},
                       {"role": "tool", "tool_call_id": "t", "content": "3"}], 2),
])
def test_split_edges(view, expected):
    assert split_point(view) == expected


def test_transcript_shows_text_and_tool_calls():
    text = transcript([{"role": "user", "content": "add"},
                       {"role": "assistant", "content": None, "tool_calls": [call("t", 2, 3)]},
                       {"role": "tool", "tool_call_id": "t", "content": "5"}])
    assert text == '[user] add\n\n[assistant called add] {"a": 2, "b": 3}\n\n[tool] 5'


# ---- compacting a session ----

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
    agent = Agent(model="m")
    respond, requests = scripted(["resumed"])
    assert agent.compact(session, chat_fn=respond)
    assert agent.resume(session, chat_fn=respond).content == "resumed"
    assert requests[-1][-1] == {"role": "user", "content": "pending request"}


def test_compacted_answered_session_has_nothing_to_resume(answered):
    session = answered
    respond, _ = scripted([])
    assert Agent(model="m").compact(session, chat_fn=respond)
    with pytest.raises(ValueError, match="unfinished request"):
        Agent(model="m").resume(session, chat_fn=respond)  # the summary is not an unanswered request


def test_tools_still_work_after_compaction(answered):
    session = answered
    agent = Agent(model="m", tools=[Tool("add", "Add", {}, lambda a, b: a + b)])
    replies = iter([reply("Short summary."), reply(calls=[call("t", 2, 3)]), reply("5")])
    agent.compact(session, chat_fn=lambda **kw: next(replies))
    assert agent.run("add 2 and 3", session=session, chat_fn=lambda **kw: next(replies)).content == "5"


# ---- markers in storage ----

def test_markers_survive_saving_and_loading(answered, tmp_path):
    session = answered
    respond, _ = scripted([])
    Agent(model="m").compact(session, chat_fn=respond)
    session.save(tmp_path / "s.json")
    restored = JSONSession.load(tmp_path / "s.json")
    assert restored.get_items() == session.get_items()
    assert model_view(restored.get_items())[0]["content"].endswith("Short summary.")


@pytest.mark.parametrize("marker", [
    {"role": "compaction", "summary": "", "keep": 0},
    {"role": "compaction", "summary": "S", "keep": -1},
    {"role": "compaction", "summary": "S", "keep": True},
    {"role": "compaction", "summary": "S", "keep": 5},   # more than the history holds
    {"role": "compaction", "summary": "S", "keep": 1},   # would keep a turn that starts with an answer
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
