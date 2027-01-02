"""How a session run judges a request's size: the last reported tokens, kept with the session, plus estimates since."""

from dataclasses import replace
import json
import os
import threading
import time

import pytest

from agent import Agent, Hook, JSONSession, SQLiteSession, Tool
from agent.context.compaction import (SUMMARY_PROMPT, estimate_tokens, kept_lengths, plan_compaction,
                                      shortened_parts)
from agent.errors import TokenBudgetExceeded, status_error
from agent.ext.evaluation.observability import Budget
from agent.model.client import ScriptedClient

BYTES_PER_TOKEN = 4  # what the scripted provider counts; the runtime's own estimate assumes 3
NUMBERS = {"type": "object", "properties": {"a": {"type": "number"}, "b": {"type": "number"}}}
ADD = Tool("add", "Add two numbers.", NUMBERS, lambda a, b: a + b)


def tokens(value) -> int:
    return len(json.dumps(value, ensure_ascii=False).encode()) // BYTES_PER_TOKEN


def text_of(count: int) -> str:
    return "word " * (count * BYTES_PER_TOKEN // 5)


class Judged(Hook):
    """Records the size a session run knows for each request, as `Budget` reads it."""

    def __init__(self):
        self.sizes = []

    def before_request(self, request):
        estimate = estimate_tokens(request.chat_messages()) + estimate_tokens(request.tools.definitions())
        self.sizes.append(round(estimate * request.run.context_ratio) + request.run.context_offset)
        return request


def usage_reply(content="ok", *, calls=None, model=None, **usage):
    message = {"role": "assistant", "content": content, **({"tool_calls": calls} if calls else {})}
    return json.dumps({**({"model": model} if model else {}), "usage": usage,
                       "choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}]})


def is_summary(messages) -> bool:
    return (messages[0] == {"role": "system", "content": SUMMARY_PROMPT}
            or messages[-1]["content"].startswith("Stop working"))


class Provider:
    """Answers `answers` in order and reports what it was sent; summaries are short."""

    def __init__(self, *answers):
        self.answers, self.turns, self.summaries = list(answers), [], []

    def respond(self, messages, model=None, tools=None, **options):
        prompt = tokens(messages) + (tokens(tools) if tools else 0)
        if is_summary(messages):
            self.summaries.append(messages)
            message = {"role": "assistant", "content": "Short summary."}
        else:
            self.turns.append(messages)
            content, calls = self.answers.pop(0)
            message = {"role": "assistant", "content": content, **({"tool_calls": calls} if calls else {})}
        return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if "tool_calls" in message
                                        else "stop"}], "usage": {"prompt_tokens": prompt,
                                                                 "completion_tokens": tokens(message)}})

    def client(self):
        return ScriptedClient(self.respond)


def call(call_id="c1"):
    return {"id": call_id, "type": "function", "function": {"name": "add", "arguments": '{"a": 1, "b": 2}'}}


def agent(window=40_000, **options):
    return Agent(**{"model": "m", "tools": [], "system_prompt": "", "context_window": window, "compact_at": 0.8,
                    **options})


def stores(tmp_path):
    return {"json": JSONSession, "sqlite": lambda: SQLiteSession(tmp_path / "sessions.db")}


@pytest.mark.parametrize("store", ["json", "sqlite"])
def test_a_later_run_starts_from_the_report_of_the_run_before(store, tmp_path):
    session = stores(tmp_path)[store]()
    provider = Provider(("ok", None), ("ok", None))
    runtime = agent()
    runtime.run(text_of(26_000), session=session, client=provider.client())  # 65% real, over 80% if estimated whole
    runtime.run("next question", session=session, client=provider.client())
    assert provider.summaries == [] and len(provider.turns) == 2


def test_a_report_survives_reopening_a_database(tmp_path):
    path, provider = tmp_path / "sessions.db", Provider(("ok", None), ("ok", None))
    with SQLiteSession(path) as session:
        agent().run(text_of(26_000), session=session, client=provider.client())
        kept = session.get_context_report()
    with SQLiteSession(path) as session:
        assert session.get_context_report() == kept
        agent().run("next question", session=session, client=provider.client())
    assert provider.summaries == []


def test_a_report_is_saved_with_a_json_session_and_stays_out_of_its_messages(tmp_path):
    path, provider = tmp_path / "session.json", Provider(("ok", None), ("ok", None))
    session = JSONSession()
    agent().run(text_of(26_000), session=session, client=provider.client())
    session.save(path)
    assert all("tokens" not in item for item in session.get_items())
    loaded = JSONSession.load(path)
    assert loaded.get_context_report() == session.get_context_report()
    agent().run("next question", session=loaded, client=provider.client())
    assert provider.summaries == []


def test_a_saved_file_without_a_report_still_loads(tmp_path):
    path = tmp_path / "session.json"
    path.write_text(json.dumps({"version": 1, "messages": [{"role": "user", "content": "hi"}]}))
    assert JSONSession.load(path).get_context_report() is None


@pytest.mark.parametrize("report", ["nonsense", {"tokens": "many"},
                                    {"tokens": 1, "entries": 0, "digest": "x", "definitions": 0, "hooked": 0},
                                    {"tokens": True, "entries": 1, "digest": "x", "definitions": 0, "hooked": 0,
                                     "ratio": 1.0},
                                    {"tokens": 1, "entries": 1, "digest": "x", "definitions": 0, "hooked": 0}])
def test_a_malformed_stored_report_is_ignored(report, tmp_path):
    path = tmp_path / "session.json"
    path.write_text(json.dumps({"version": 1, "messages": [{"role": "user", "content": "hi"}],
                                "context_report": report}))
    assert JSONSession.load(path).get_context_report() is None


def test_a_malformed_report_row_is_ignored(tmp_path):
    with SQLiteSession(tmp_path / "sessions.db") as session:
        with session._connection:
            session._connection.execute("CREATE TABLE context_reports (session_id TEXT PRIMARY KEY, report TEXT)")
            session._connection.execute("INSERT INTO context_reports VALUES ('default', 'not json')")
        assert session.get_context_report() is None


def test_the_last_reply_is_not_counted_twice():
    session, provider = JSONSession(), Provider(("r" * 20_000, [call()]), ("done", None))  # a 5,000 token reply
    judged = Judged()
    agent(tools=[ADD], hooks=[judged]).run(text_of(5000), session=session, client=provider.client())
    prompt, completion = 5000, 5000  # reported for the first request, within rounding of the helper's count
    assert judged.sizes[1] == pytest.approx(prompt + completion + 80, abs=100)  # plus the short tool result


def test_a_hook_message_is_not_counted_twice_in_a_run_or_across_runs():
    class Note(Hook):
        def before_request(self, request):
            return replace(request, messages=[{"role": "user", "content": "n" * 40_000}, *request.messages])

    session, provider = JSONSession(), Provider(("a", [call()]), ("b", None), ("c", None))
    runtime = agent(tools=[ADD], hooks=[Note()])  # 13,000 + 10,000 real; counting the note again passes 32,000
    runtime.run(text_of(13_000), session=session, client=provider.client())
    runtime.run("next", session=session, client=provider.client())
    assert provider.summaries == [] and len(provider.turns) == 3


def test_a_removed_hook_no_longer_counts():
    class Note(Hook):
        def before_request(self, request):
            return replace(request, messages=[{"role": "user", "content": "n" * 72_000}, *request.messages])

    session, provider = JSONSession(), Provider(("ok", None), ("ok", None), ("ok", None))
    noted = agent(hooks=[Note()])
    noted.run(text_of(6000), session=session, client=provider.client(), compact_after_run=False)
    noted.run(text_of(6000), session=session, client=provider.client(), compact_after_run=False)
    assert session.get_context_report()["tokens"] > 29_000  # 18,000 of it the note
    agent().run(text_of(2500), session=session, client=provider.client(), compact_after_run=False)  # 14,500 now
    assert provider.summaries == []


def test_a_compaction_leaves_the_report_behind():
    session, provider = JSONSession(), Provider(("ok", None), ("again", None))
    runtime = agent(4000)
    runtime.run(text_of(3400), session=session, client=provider.client())  # 85%: compacted after the run
    assert [item["role"] for item in session.get_items()].count("compaction") == 1
    report = session.get_context_report()
    assert report["tokens"] > 3000
    sizes = []
    budget_hook = Budget(10**9, reserve_output=16, windows={"m": 100_000})
    seen = type("Seen", (Hook,), {"before_request": lambda self, r: (sizes.append(r.run.context_offset), r)[1]})()
    runtime.hooks = [seen, budget_hook]
    runtime.run("next", session=session, client=provider.client())
    assert sizes == [0]  # the whole view is estimated, not the size reported before the summary


@pytest.mark.parametrize("change", ["the last entry", "an earlier entry"])
def test_a_changed_history_leaves_the_report_behind(change):
    session, provider = JSONSession(), Provider(("ok", None), ("again", None))
    runtime = agent(40_000)
    runtime.run(text_of(20_000), session=session, client=provider.client())
    assert session.get_context_report()["entries"] == 2
    reply = session.pop_item()
    if change == "an earlier entry":  # same count and the same last entry, a much longer request before it
        session.pop_item()
        session.add_items([{"role": "user", "content": text_of(38_000)}, reply])
    else:
        session.add_items([{"role": "assistant", "content": text_of(38_000)}])
    runtime.run("next", session=session, client=provider.client(), compact_after_run=False)
    assert len(provider.summaries) == 1  # measured from the whole history, not the stale report


def test_another_system_prompt_leaves_the_report_behind():
    session, provider = JSONSession(), Provider(("ok", None), ("again", None))
    agent(system_prompt="short").run(text_of(15_000), session=session, client=provider.client())
    agent(system_prompt=text_of(20_000)).run("next", session=session, client=provider.client(),
                                             compact_after_run=False)
    assert len(provider.summaries) == 1


def test_another_window_leaves_the_report_behind():
    session, provider = JSONSession(), Provider(("ok", None), ("again", None))
    agent(100_000).run(text_of(20_000), session=session, client=provider.client())
    report = session.get_context_report()
    session.set_context_report({**report, "tokens": report["tokens"] // 2})  # believed, this would stay below 80%
    agent(24_000).run("next", session=session, client=provider.client(), compact_after_run=False)
    assert len(provider.summaries) == 1


@pytest.mark.parametrize("usage", [{"completion_tokens": 5}, {"prompt_tokens": 10, "completion_tokens": 5},
                                   {"prompt_tokens": True, "completion_tokens": 5}])
def test_a_report_far_below_the_estimate_does_not_stop_compaction(usage):
    def respond(messages, **options):
        if is_summary(messages):
            return json.dumps({"choices": [{"message": {"role": "assistant", "content": "Short."},
                                            "finish_reason": "stop"}], "usage": usage})
        sent.append(tokens(messages))
        return json.dumps({"choices": [{"message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}],
                           "usage": usage})

    sent, session, runtime = [], JSONSession(), agent()
    for _ in range(8):
        runtime.run(text_of(5000), session=session, client=ScriptedClient(respond))
    assert [item["role"] for item in session.get_items()].count("compaction") >= 1
    assert max(sent) < 32_000


def test_a_failed_report_write_leaves_the_run_and_the_answer_alone(tmp_path):
    path = tmp_path / "sessions.db"
    with SQLiteSession(path) as session:
        session.add_items([{"role": "user", "content": "first"}])
        session.pop_item()
        with session._connection:
            session._connection.execute("CREATE TABLE context_reports (session_id TEXT PRIMARY KEY, report TEXT)")
            session._connection.execute("CREATE TRIGGER no_reports BEFORE INSERT ON context_reports "
                                        "BEGIN SELECT RAISE(ABORT, 'locked'); END")
        result = agent().run("hi", session=session, client=Provider(("answer", None)).client())
        assert result.content == "answer"
        assert session.get_context_report()["entries"] == 2  # held in memory
        session.clear()
        assert session.get_context_report() is None


def test_a_database_opened_read_only_still_reads(tmp_path):
    path = tmp_path / "sessions.db"
    with SQLiteSession(path) as session:
        session.add_items([{"role": "user", "content": "hi"}])
    os.chmod(path, 0o444)
    try:
        with SQLiteSession(path) as session:
            assert session.get_items()[0]["content"] == "hi" and session.get_context_report() is None
            assert session.conversations()[0][1] == 1
    finally:
        os.chmod(path, 0o644)


def test_a_json_subclass_that_skips_init_still_saves(tmp_path):
    class Bare(JSONSession):
        def __init__(self):
            self._messages = []

    session = Bare()
    session.add_items([{"role": "user", "content": "hi"}])
    session.save(tmp_path / "session.json")
    assert "context_report" not in json.loads((tmp_path / "session.json").read_text())


def test_each_conversation_in_a_database_has_its_own_report(tmp_path):
    path = tmp_path / "sessions.db"
    with SQLiteSession(path, "a") as first:
        agent().run("hi", session=first, client=Provider(("ok", None)).client())
    with SQLiteSession(path, "b") as second:
        assert second.get_context_report() is None
    with SQLiteSession(path, "a") as again:
        assert again.get_context_report()["entries"] == 2


def test_clearing_a_session_drops_its_report(tmp_path):
    for session in (JSONSession(), SQLiteSession(tmp_path / "sessions.db")):
        agent().run("hi", session=session, client=Provider(("ok", None)).client())
        assert session.get_context_report() is not None
        session.clear()
        assert session.get_context_report() is None


def test_a_response_without_usage_keeps_the_earlier_report():
    session = JSONSession()
    provider = Provider(("ok", None))
    agent().run("hi", session=session, client=provider.client())
    report = session.get_context_report()
    no_usage = json.dumps({"choices": [{"message": {"role": "assistant", "content": "x"}, "finish_reason": "stop"}]})
    agent().run("again", session=session, client=ScriptedClient(lambda **_: no_usage))
    assert session.get_context_report() == report


def test_a_session_kept_by_a_plain_subclass_gets_a_report_in_memory():
    class Plain(JSONSession):
        def __init__(self):
            super().__init__()
            del self._context_report

    session = Plain()
    assert session.get_context_report() is None
    agent().run("hi", session=session, client=Provider(("ok", None)).client())
    assert session.get_context_report()["entries"] == 2


def budget(window):
    return Budget(10**9, reserve_output=16, windows={"m": window})


def test_budget_lets_a_request_through_that_fits_by_the_reported_tokens():
    session, provider = JSONSession(), Provider(("ok", None), ("ok", None))
    runtime = agent(compact_at=None, hooks=[budget(10_000)])
    runtime.run(text_of(6000), session=session, client=provider.client())  # 60% real, 80% estimated
    runtime.hooks = [budget(7000)]
    runtime.run("next", session=session, client=provider.client())  # 86% real, 114% if estimated whole
    assert len(provider.turns) == 2


def test_budget_still_stops_a_request_the_reported_tokens_say_does_not_fit():
    session, provider = JSONSession(), Provider(("ok", None))
    runtime = agent(compact_at=None, hooks=[budget(10_000)])
    runtime.run(text_of(6000), session=session, client=provider.client())
    runtime.hooks = [budget(6000)]
    with pytest.raises(TokenBudgetExceeded, match="window"):
        runtime.run("next", session=session, client=provider.client())
    assert len(provider.turns) == 1


def test_a_tool_definition_size_is_restored_for_a_hooked_run_after_a_restart(tmp_path):
    class Keep(Hook):
        def before_request(self, request):
            return request

    path, provider = tmp_path / "sessions.db", Provider(("ok", None), ("again", None))
    wide = Tool("wide", "w" * 90_000, NUMBERS, lambda a, b: a + b)  # 30,000 estimated, in every report from here on
    runtime = agent(60_000, tools=[wide], hooks=[Keep()])
    with SQLiteSession(path) as session:
        runtime.run(text_of(12_000), session=session, client=provider.client())
        assert session.get_context_report()["definitions"] > 29_000
    with SQLiteSession(path) as session:  # the definitions counted again would pass 48,000, with old history to cut
        runtime.run(text_of(3000), session=session, client=provider.client(), compact_after_run=False)
    assert provider.summaries == []


def test_a_stated_window_never_raises_a_smaller_configured_one():
    summaries, answers = [], iter(["ok"] * 8)

    def respond(messages, **options):
        if is_summary(messages):
            summaries.append(messages)
            return json.dumps({"choices": [{"message": {"role": "assistant", "content": "Short."},
                                            "finish_reason": "stop"}], "usage": {"prompt_tokens": 10}})
        if not summaries and tokens(messages) > 500:
            raise status_error(400, "maximum context length is 90000 tokens. However, you requested about 2000 tokens")
        return json.dumps({"choices": [{"message": {"role": "assistant", "content": next(answers)},
                                        "finish_reason": "stop"}],
                           "usage": {"prompt_tokens": 40, "completion_tokens": 1}})

    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 1500}, {"role": "assistant", "content": "ack"}])
    runtime = agent(4000, tools=[])
    runtime.run("now", session=session, client=ScriptedClient(respond))
    marker = next(item for item in session.get_items() if item["role"] == "compaction")
    assert marker["keep"] <= 3  # planned at the configured 4,000, not at the stated 90,000


def test_budget_counts_the_selected_tools_once():
    session, provider = JSONSession(), Provider(("ok", None), ("ok", None))
    wide = Tool("wide", "w" * 24_000, NUMBERS, lambda a, b: a + b)  # 6,000 real, 8,000 estimated
    runtime = agent(compact_at=None, tools=[wide], hooks=[budget(20_000)])
    runtime.run(text_of(6000), session=session, client=provider.client())
    runtime.hooks = [budget(13_000)]  # 12,000 real; the tools counted twice would stop this
    runtime.run("next", session=session, client=provider.client())
    assert len(provider.turns) == 2


def test_budget_counts_what_a_hook_changed_since_the_report():
    class Note(Hook):
        def before_request(self, request):
            return replace(request, messages=[{"role": "user", "content": "n" * 12_000}, *request.messages])

    session, provider = JSONSession(), Provider(("ok", None))
    runtime = agent(compact_at=None, hooks=[budget(10_000)])
    runtime.run(text_of(6000), session=session, client=provider.client())
    runtime.hooks = [Note(), budget(7000)]  # 6,000 reported, 4,000 estimated for the new note
    with pytest.raises(TokenBudgetExceeded, match="window"):
        runtime.run("next", session=session, client=provider.client())


def test_budget_without_a_session_still_estimates_the_whole_request():
    provider = Provider(("ok", None))
    runtime = agent(compact_at=None, hooks=[budget(10_000)])
    with pytest.raises(TokenBudgetExceeded, match="window"):
        runtime.run(text_of(8000), client=provider.client())  # 80% real, 107% estimated


def test_the_prefix_is_judged_by_the_reported_tokens():
    answers = [json.dumps({"choices": [{"message": {"role": "assistant", "content": None, "tool_calls": [call()]},
                                        "finish_reason": "tool_calls"}],
                           "usage": {"prompt_tokens": 33_000, "completion_tokens": 1}}),
               usage_reply("done", prompt_tokens=33_100, completion_tokens=1)]
    summaries = []

    def respond(messages, **options):
        if messages[-1]["content"].startswith("Stop working") or is_summary(messages):
            summaries.append(messages)
            return usage_reply("Short.", prompt_tokens=10, completion_tokens=1)
        return answers.pop(0)

    big = Tool("add", "Add.", NUMBERS, lambda a, b: "r" * 28_000)  # 9,333 estimated
    runtime = agent(46_500, tools=[big], summarize_with_prefix=True)  # 80,000 estimated, 33,000 reported, ratio 0.5
    runtime.run("w" * 240_000, session=JSONSession(), client=ScriptedClient(respond))
    # 33,001 + 0.5 x 9,500 leaves 8,192 for a summary; the scaled whole estimate, about 44,800, would not.
    assert summaries[0][-1]["content"].startswith("Stop working")


def test_a_window_a_refusal_states_holds_for_the_rest_of_the_run():
    limit, refused = 1000, []
    provider = Provider(*[("step", [call(f"c{n}")]) for n in range(6)], ("done", None))

    def respond(messages, **options):
        if tokens(messages) > limit:
            refused.append(tokens(messages))
            raise status_error(400, f"maximum context length is {limit} tokens. "
                                    f"However, you requested about {tokens(messages)} tokens")
        return provider.respond(messages, **options)

    runtime = agent(100_000, tools=[Tool("add", "Add.", NUMBERS, lambda a, b: "r" * 800)])
    result = runtime.run("go " + "history " * 450, session=JSONSession(), client=ScriptedClient(respond))
    assert result.content == "done" and len(refused) == 1  # later requests are checked at the stated window


def test_the_retry_after_a_refusal_is_checked_from_its_new_size():
    class Note(Hook):
        def before_request(self, request):
            return replace(request, messages=[*request.messages, {"role": "user", "content": "memory note"}])

    summaries, release = [], threading.Event()
    answers = [{"prompt_tokens": 805, "completion_tokens": 1}, None, {"prompt_tokens": 40, "completion_tokens": 1}]

    def respond(messages, **options):
        if is_summary(messages):
            summaries.append(messages)
            release.wait(5)
            return json.dumps({"choices": [{"message": {"role": "assistant", "content": "Short."},
                                            "finish_reason": "stop"}], "usage": {"prompt_tokens": 10}})
        usage = answers.pop(0)
        if usage is None:
            release.set()
            raise status_error(400, "maximum context length is 1000 tokens. However, you requested about 1200 tokens")
        return json.dumps({"choices": [{"message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}],
                           "usage": usage})

    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 340}, {"role": "assistant", "content": "a " * 60},
                       {"role": "user", "content": "small"}, {"role": "assistant", "content": "ok"}])
    runtime = Agent(model="m", tools=[], system_prompt="", context_window=1000, compact_while_running=True,
                    hooks=[Note()])
    client = ScriptedClient(respond)
    runtime.run("third " * 110, session=session, client=client)  # 80%: a summary starts in the background
    # Refused, then the summary is stored. The old size would start another, with history beyond the keep budget.
    runtime.run("next " * 30, session=session, client=client)
    runtime.apply_pending_compaction(session, wait=True)
    assert len(summaries) == 1


def test_a_ratio_comes_from_the_reported_and_estimated_size_of_a_request():
    session = JSONSession()
    agent().run(text_of(6000), session=session, client=Provider(("ok", None)).client())
    assert session.get_context_report()["ratios"]["m"] == pytest.approx(0.75, abs=0.01)  # 4 bytes a token, 3 estimated


def test_a_small_request_leaves_the_ratio_alone():
    session = JSONSession()
    agent().run("hi", session=session, client=Provider(("ok", None)).client())
    assert session.get_context_report()["ratios"] == {}


@pytest.mark.parametrize("prompt, ratio", [(100_000, 2.0), (4500, 0.75), (2500, 0.5)])
def test_a_ratio_stays_within_its_limits(prompt, ratio):
    def respond(messages, **options):
        return json.dumps({"choices": [{"message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}],
                           "usage": {"prompt_tokens": prompt, "completion_tokens": 1}})

    session = JSONSession()
    agent().run("w" * 18_000, session=session, client=ScriptedClient(respond))  # about 6,000 estimated
    assert session.get_context_report()["ratios"]["m"] == pytest.approx(ratio, abs=0.01)


def test_a_ratio_too_low_to_believe_keeps_the_earlier_one():
    answers = [{"prompt_tokens": 4500, "completion_tokens": 1}, {"prompt_tokens": 10, "completion_tokens": 1}]

    def respond(messages, **options):
        return json.dumps({"choices": [{"message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}],
                           "usage": answers.pop(0)})

    session = JSONSession()
    agent().run("w" * 18_000, session=session, client=ScriptedClient(respond))
    agent().run("w" * 18_000, session=session, client=ScriptedClient(respond))
    assert session.get_context_report()["ratios"]["m"] == pytest.approx(0.75, abs=0.01)


def test_new_messages_are_scaled_by_the_ratio():
    session, provider = JSONSession(), Provider(("ok", None), ("ok", None))
    runtime = agent(20_000)
    runtime.run(text_of(12_000), session=session, client=provider.client())
    # 3,800 real, 5,067 estimated: unscaled the total would pass 16,000, scaled it stays at 15,800.
    runtime.run(text_of(3800), session=session, client=provider.client(), compact_after_run=False)
    assert provider.summaries == [] and len(provider.turns) == 2


def test_a_ratio_outlives_the_report_that_no_longer_matches():
    session, provider = JSONSession(), Provider(("ok", None), ("ok", None))
    agent(100_000).run(text_of(12_000), session=session, client=provider.client())
    session.pop_item()
    session.add_items([{"role": "assistant", "content": text_of(15_000)}])  # 27,000 real, 36,000 estimated
    assert session.get_context_report()["ratios"]["m"] == pytest.approx(0.75, abs=0.01)
    agent(100_000).run("next", session=session, client=provider.client(), compact_after_run=False)
    assert provider.summaries == []
    runtime = agent(35_000)  # 80% is 28,000: whole and unscaled this would be summarized
    provider.answers.append(("ok", None))
    runtime.run("again", session=session, client=provider.client(), compact_after_run=False)
    assert provider.summaries == []


def test_the_prefix_is_scaled_for_what_came_after_the_last_request():
    session, provider = JSONSession(), Provider(("first", [call()]), ("done", None))
    big = Tool("add", "Add.", NUMBERS, lambda a, b: "r" * 28_000)  # 7,000 real, 9,333 estimated
    runtime = agent(46_000, tools=[big], summarize_with_prefix=True)  # real 37,000: past 36,800, with room to summarize
    runtime.run(text_of(30_000), session=session, client=provider.client())
    assert len(provider.summaries) == 1 and provider.summaries[0][-1]["content"].startswith("Stop working")


class LongNote(Hook):
    def before_request(self, request):  # 10,000 real tokens, 13,333 estimated
        return replace(request, messages=[{"role": "user", "content": "n" * 40_000}, *request.messages])


def test_a_hook_message_is_scaled_when_taken_out_and_when_added_again():
    session, provider = JSONSession(), Provider(("ok", None), ("ok", None))
    runtime = agent(hooks=[LongNote()])
    runtime.run(text_of(20_000), session=session, client=provider.client(), compact_after_run=False)  # 30,000 real
    runtime.run(text_of(1500), session=session, client=provider.client(), compact_after_run=False)  # 31,500 real
    assert provider.summaries == []


def test_a_hook_message_taken_out_scaled_still_lets_a_full_request_compact():
    session, provider = JSONSession(), Provider(("ok", None), ("ok", None))
    runtime = agent(hooks=[LongNote()])
    runtime.run(text_of(20_000), session=session, client=provider.client(), compact_after_run=False)  # 30,000 real
    runtime.run(text_of(2600), session=session, client=provider.client(), compact_after_run=False)  # 32,600 real
    assert len(provider.summaries) == 1


def test_a_ratio_counts_the_tool_definitions_of_its_request():
    session = JSONSession()
    wide = Tool("wide", "w" * 24_000, NUMBERS, lambda a, b: a + b)  # 6,000 real, 8,000 estimated
    agent(tools=[wide]).run(text_of(6000), session=session, client=Provider(("ok", None)).client())
    assert session.get_context_report()["ratios"]["m"] == pytest.approx(0.75, abs=0.01)


def test_budget_sees_a_scaled_size_right_after_a_compaction():
    seen = []

    class Seen(Hook):
        def before_request(self, request):
            seen.append((request.run.context_ratio, request.run.context_offset))
            return request

    session, provider = JSONSession(), Provider(("ok", None), ("ok", None))
    runtime = agent(hooks=[Seen()])
    runtime.run(text_of(20_000), session=session, client=provider.client(), compact_after_run=False)
    runtime.run(text_of(13_000), session=session, client=provider.client(), compact_after_run=False)  # 33,000 real
    assert len(provider.summaries) == 1 and seen[-1] == (pytest.approx(0.75, abs=0.01), 0)  # the view that remains


def test_a_later_request_uses_the_reported_tokens_not_a_scaled_estimate():
    judged = Judged()
    answers = [usage_reply(prompt_tokens=13_000, completion_tokens=1), usage_reply(prompt_tokens=13_500)]

    def respond(messages, **options):
        return answers.pop(0)

    session, runtime = JSONSession(), agent(hooks=[judged])
    runtime.run("w" * 90_000, session=session, client=ScriptedClient(respond))  # 30,000 estimated, 13,000 reported
    runtime.run("next", session=session, client=ScriptedClient(respond))
    assert session.get_context_report()["ratios"]["m"] == 0.5
    assert judged.sizes[1] == pytest.approx(13_001, abs=10)  # a scaled estimate would say 15,000


def test_a_summary_keeps_the_oldest_messages_when_the_request_really_fits():
    session, runtime = JSONSession(), agent()
    provider = Provider(*[("ok", None)] * 30)
    for number in range(30):
        runtime.run(f"FACT-{number} " + text_of(1600), session=session, client=provider.client())
        if provider.summaries:
            break
    assert "left out" not in provider.summaries[0][-1]["content"] and "FACT-0 " in provider.summaries[0][-1]["content"]


def test_a_report_and_ratio_belong_to_one_model():
    def counting(tokens_per_byte):
        def respond(messages, **options):
            if is_summary(messages):
                summaries.append(options["model"])
                return usage_reply("Short.", prompt_tokens=10, completion_tokens=1)
            return usage_reply(prompt_tokens=round(len(json.dumps(messages)) * tokens_per_byte), completion_tokens=1)
        return ScriptedClient(respond)

    summaries, session = [], JSONSession()
    first = Agent(model="a", tools=[], system_prompt="", context_window=100_000, compact_at=0.8)
    first.run("w" * 170_000, session=session, client=counting(1 / 6))  # 28,000 by a's count, ratio 0.5
    assert session.get_context_report()["ratios"] == {"a": pytest.approx(0.5, abs=0.01)}
    second = Agent(model="b", tools=[], system_prompt="", context_window=100_000, compact_at=0.8)
    judged = Judged()
    second.hooks = [judged]
    second.run("next", session=session, client=counting(1 / 3), compact_after_run=False)
    assert judged.sizes[0] == pytest.approx(56_700, abs=300)  # b's own whole estimate, unscaled
    ratios = session.get_context_report()["ratios"]
    assert ratios == {"a": pytest.approx(0.5, abs=0.01), "b": pytest.approx(1.0, abs=0.01)}
    judged.sizes.clear()
    first.hooks = [judged]
    first.run("again", session=session, client=counting(1 / 6), compact_after_run=False)
    assert judged.sizes[0] == pytest.approx(28_400, abs=300)  # back on a: its ratio from the table


@pytest.mark.parametrize("usage", [{"prompt_tokens": 10, "completion_tokens": 1}, {"completion_tokens": 5}, {},
                                   {"prompt_tokens": 1800, "completion_tokens": 1}])  # last: OpenRouter compressed it
def test_a_report_not_believed_leaves_the_earlier_one_as_the_base(usage):
    judged, answers = Judged(), [usage_reply(prompt_tokens=4500, completion_tokens=1), usage_reply(**usage),
                                 usage_reply(prompt_tokens=9000, completion_tokens=1)]

    def respond(messages, **options):
        return answers.pop(0)

    session, runtime = JSONSession(), agent(hooks=[judged])
    runtime.run("w" * 18_000, session=session, client=ScriptedClient(respond))  # 6,000 estimated, ratio 0.75
    report = session.get_context_report()
    runtime.run("w" * 18_000, session=session, client=ScriptedClient(respond))
    assert session.get_context_report() == report
    runtime.run("w" * 3000, session=session, client=ScriptedClient(respond))  # earlier base, the rest estimated, scaled
    assert judged.sizes[2] == pytest.approx(4501 + 0.75 * (6000 + 1000), abs=50)


def test_total_tokens_alone_give_a_report_and_a_first_ratio():
    session, runtime = JSONSession(), agent()
    client = ScriptedClient(lambda **_: usage_reply(total_tokens=4500))
    runtime.run("w" * 18_000, session=session, client=client)  # 6,000 estimated, a short reply
    report = session.get_context_report()
    assert report["tokens"] == 4500 and report["ratios"]["m"] == pytest.approx(0.75, abs=0.01)


def test_total_tokens_alone_leave_a_model_s_ratio_alone():
    answers = [usage_reply(prompt_tokens=4500, completion_tokens=1), usage_reply(total_tokens=11_900)]
    session, runtime = JSONSession(), agent()
    client = ScriptedClient(lambda **_: answers.pop(0))
    runtime.run("w" * 18_000, session=session, client=client)
    runtime.run("w" * 18_000, session=session, client=client)
    report = session.get_context_report()
    assert report["tokens"] == 11_900 and report["ratios"]["m"] == pytest.approx(0.75, abs=0.01)


def test_a_ratio_does_not_overflow_on_a_huge_count():
    session = JSONSession()
    agent().run("w" * 18_000, session=session, client=ScriptedClient(lambda **_: usage_reply(prompt_tokens=10**400)))
    assert session.get_context_report()["ratios"]["m"] == 2.0


@pytest.mark.parametrize("field, value", [("tokens", 0), ("entries", 0), ("digest", 1), ("definitions", "x"),
                                          ("hooked", None), ("ratios", "x"), ("ratios", {"m": 0}),
                                          ("ratios", {"m": 1e308}),
                                          ("ratios", {"m": 0.1}), ("ratios", {"m": True})])
def test_each_field_of_a_stored_report_is_checked(field, value, tmp_path):
    good = {"tokens": 1, "entries": 1, "digest": "x", "definitions": 0, "hooked": 0, "ratios": {"m": 1.0}}
    path = tmp_path / "session.json"
    messages = [{"role": "user", "content": "hi"}]
    path.write_text(json.dumps({"version": 1, "messages": messages, "context_report": good}))
    assert JSONSession.load(path).get_context_report() == good
    path.write_text(json.dumps({"version": 1, "messages": messages, "context_report": {**good, field: value}}))
    assert JSONSession.load(path).get_context_report() is None


@pytest.mark.parametrize("row", ["null", "[]", '{"tokens": 1}'])
def test_a_report_row_of_the_wrong_shape_is_ignored(row, tmp_path):
    with SQLiteSession(tmp_path / "sessions.db") as session:
        with session._connection:
            session._connection.execute("CREATE TABLE context_reports (session_id TEXT PRIMARY KEY, report TEXT)")
            session._connection.execute("INSERT INTO context_reports VALUES ('default', ?)", (row,))
        assert session.get_context_report() is None


def test_a_null_report_row_is_ignored(tmp_path):
    with SQLiteSession(tmp_path / "sessions.db") as session:
        with session._connection:
            session._connection.execute("CREATE TABLE context_reports (session_id TEXT PRIMARY KEY, report TEXT)")
            session._connection.execute("INSERT INTO context_reports VALUES ('default', NULL)")
        assert session.get_context_report() is None


def test_clearing_one_conversation_leaves_another_s_report(tmp_path):
    path = tmp_path / "sessions.db"
    with SQLiteSession(path, "a") as first, SQLiteSession(path, "b") as second:
        agent().run("hi", session=first, client=Provider(("ok", None)).client())
        agent().run("hi", session=second, client=Provider(("ok", None)).client())
        first.clear()
    with SQLiteSession(path, "a") as first, SQLiteSession(path, "b") as second:
        assert first.get_context_report() is None and second.get_context_report() is not None


@pytest.mark.parametrize("broken", ["setter", "getter", "shape"])
def test_a_backend_s_report_methods_cannot_stop_a_run(broken):
    class Backend(JSONSession):
        def set_context_report(self, report):
            if broken == "setter":
                raise OSError("disk")
            super().set_context_report(report)

        def get_context_report(self):
            if broken == "getter":
                raise OSError("disk")
            return {"tokens": 1} if broken == "shape" else super().get_context_report()

    result = agent().run("hi", session=Backend(), client=Provider(("answer", None)).client())
    assert result.content == "answer"


def test_budget_scales_what_a_hook_adds_like_the_recheck_does():
    class Note(Hook):
        def before_request(self, request):
            return replace(request, messages=[{"role": "user", "content": "n" * 30_000}, *request.messages])

    answers = [usage_reply(prompt_tokens=12_000, completion_tokens=1), usage_reply(prompt_tokens=30_000)]
    session, runtime = JSONSession(), agent(compact_at=None)
    runtime.run("w" * 18_000, session=session, client=ScriptedClient(lambda **_: answers.pop(0)))  # ratio 2
    runtime.hooks = [Note(), budget(31_000)]  # 12,000 + 2 x 10,000 is 32,001 on the window of 31,000
    with pytest.raises(TokenBudgetExceeded, match="window"):
        runtime.run("next", session=session, client=ScriptedClient(lambda **_: answers.pop(0)))


@pytest.mark.parametrize("form", ["hooks", "extensions"])
def test_budget_ignores_a_summary_that_reported_no_usage(form):
    def respond(messages, **options):
        if is_summary(messages):
            return json.dumps({"choices": [{"message": {"role": "assistant", "content": None},
                                            "finish_reason": "content_filter"}]})
        return usage_reply("ok", prompt_tokens=500, completion_tokens=1, total_tokens=501)

    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 900}, {"role": "assistant", "content": "ok"}])
    result = Agent(model="m", tools=[], system_prompt="", context_window=1000, compact_at=0.5,
                   **{form: [Budget(10**6)]}).run("now", session=session, client=ScriptedClient(respond))
    assert result.content == "ok" and result.compaction_usage and not any(result.compaction_usage)


def test_a_retry_with_no_known_window_starts_from_a_whole_estimate():
    judged = Judged()
    answers = [usage_reply(prompt_tokens=60_000, completion_tokens=1), None, usage_reply(prompt_tokens=50)]

    def respond(messages, **options):
        if is_summary(messages):
            return usage_reply("Short.", prompt_tokens=10, completion_tokens=1)
        answer = answers.pop(0)
        if answer is None:
            raise status_error(400, "prompt is too long")
        return answer

    session = JSONSession()
    runtime = Agent(model="m", tools=[], system_prompt="", hooks=[judged], client=ScriptedClient(respond))
    runtime.run("old " * 15_000 + "w" * 10, session=session)
    session.add_items([{"role": "user", "content": "a"}, {"role": "assistant", "content": "b"}])
    runtime.run("now", session=session)
    assert judged.sizes[-1] < 1000  # after the summary the offset from before it no longer applies


def test_a_report_after_a_refusal_matches_the_window_it_stated():
    answers = [None, usage_reply(None, calls=[call()], prompt_tokens=300, completion_tokens=1),
               usage_reply(prompt_tokens=320, completion_tokens=1)]
    judged = Judged()

    def respond(messages, **options):
        if is_summary(messages):
            return usage_reply("Short.", prompt_tokens=10, completion_tokens=1)
        answer = answers.pop(0)
        if answer is None:
            raise status_error(400, "maximum context length is 4000 tokens. However, you requested about 9000 tokens")
        return answer

    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 5000}, {"role": "assistant", "content": "ok"}])
    agent(100_000, tools=[ADD], hooks=[judged]).run("now", session=session, client=ScriptedClient(respond))
    assert judged.sizes[-1] == pytest.approx(301 + 25, abs=25)  # from the report, not a whole estimate


def test_the_room_for_a_summary_is_scaled():
    items = [{"role": "user", "content": "old " * 4000}, {"role": "assistant", "content": "ok"},
             {"role": "user", "content": "new " * 1500}, {"role": "assistant", "content": "ok"}]
    kept = estimate_tokens(items[2:])
    scaled = plan_compaction(items, 9000, reserve_tokens=6000, ratio=0.5)  # the reserve makes the room the limit
    assert abs(scaled.max_tokens - (3000 - kept // 2)) < 100  # plus the summary's own prefix


def test_an_answering_model_without_a_ratio_starts_from_one():
    seen = []

    class Seen(Hook):
        def before_request(self, request):
            seen.append(request.run.context_ratio)
            return request

    answers = [usage_reply(None, calls=[call("c1")], model="x", prompt_tokens=4500, completion_tokens=1),
               usage_reply(None, calls=[call("c2")], model="y"), usage_reply(model="y", prompt_tokens=4700)]
    runtime = agent(tools=[ADD], hooks=[Seen()])
    runtime.run("w" * 18_000, session=JSONSession(), client=ScriptedClient(lambda **_: answers.pop(0)))
    assert seen[1] == pytest.approx(0.75, abs=0.01) and seen[2] == 1.0


def test_a_ratio_from_total_tokens_counts_the_reply():
    session = JSONSession()
    reply = "r" * 9000  # 3,000 estimated, as the 6,000 estimated request, scaled by 0.75
    agent().run("w" * 18_000, session=session, client=ScriptedClient(lambda **_: usage_reply(reply, total_tokens=6750)))
    assert session.get_context_report()["ratios"]["m"] == pytest.approx(0.75, abs=0.01)


def long_turns(*sizes):
    """Answered turns of the given estimated tokens, each marked at both ends."""
    items = []
    for number, size in enumerate(sizes):
        items += [{"role": "user", "content": f"START-{number} " + "w " * (size * 3 // 2) + f" END-{number}"},
                  {"role": "assistant", "content": "ok"}]
    return items + [{"role": "user", "content": "now"}, {"role": "assistant", "content": "ok"}]


def test_a_long_message_keeps_its_two_ends_when_cut():
    plan = plan_compaction(long_turns(30_000), 16_000)
    text = plan.prompt[1]["content"]
    assert plan.omitted == 0 and "START-0" in text and "END-0" in text and "bytes omitted" in text


def test_long_messages_share_one_limit_and_short_ones_stay_whole():
    plan = plan_compaction(long_turns(40_000, 15_000, 100, 5000), 16_000)
    text = plan.prompt[1]["content"]
    first, second, third = (text.split(f"START-{n}")[1].split(f"END-{n}")[0] for n in range(3))
    assert "omitted" not in third and abs(len(first) - len(second)) < 200 and len(second) > len(third)
    assert plan.omitted == 0


def test_a_shortened_length_is_never_below_a_whole_one():
    assert kept_lengths([40_000, 10_000], 11_000) == [5500, 5500]
    assert kept_lengths([40_000, 15_000, 500], 11_000) == [5250, 5250, 500]
    assert kept_lengths([40_000, 4000, 3000], 11_000) == [4000, 4000, 3000]
    assert kept_lengths([100, 200], 11_000) == [100, 200]


@pytest.mark.parametrize("budget", [0, 767, 1500, 1635, 1636, 2000, 9000])
def test_parts_are_too_short_to_keep_exactly_when_their_floors_exceed_the_budget(budget):
    parts = ["a" * 100, "b" * 2000, "c" * 5000]
    floor = 100 + 2 * 256 * 3  # the short part whole, the others at MIN_KEPT_TOKENS
    assert (shortened_parts(parts, budget) is None) == (floor > budget)


def test_a_long_history_is_planned_without_shortening_it_once_per_message_left_out():
    items = [{"role": role, "content": f"{n} " + "x" * 3000} for n in range(2000) for role in ("user", "assistant")]
    started = time.perf_counter()
    plan = plan_compaction([*items, {"role": "user", "content": "last"}], 128_000)
    assert time.perf_counter() - started < 5  # a pass per message left out took about a minute
    assert 0 < plan.omitted < 4000 and f"{plan.omitted} earlier messages left out" in plan.prompt[1]["content"]


def test_the_oldest_messages_are_left_out_when_the_limit_would_be_too_small():
    plan = plan_compaction(long_turns(*[2000] * 40), 8000)
    text = plan.prompt[1]["content"]
    assert plan.omitted > 0 and f"{plan.omitted} earlier messages left out" in text
    assert "START-0 " not in text and "START-39" in text


def test_with_nothing_left_to_summarize_there_is_no_summary_request():
    assert plan_compaction(long_turns(9000), 100) is None


def test_a_prefix_stops_at_the_cut_with_what_hooks_added_before_it():
    class Note(Hook):
        def before_request(self, request):
            first = {"role": "user", "content": "early note"}
            return replace(request, messages=[first, *request.messages, {"role": "user", "content": "late note"}])

    def respond(messages, **options):
        if messages[-1]["content"].startswith("Stop working"):
            summaries.append(messages)
            return usage_reply("Short.", prompt_tokens=10, completion_tokens=1)
        calls = None if summaries else [call(f"c{len(requests)}")]
        requests.append(messages)
        return usage_reply(None if calls else "done", calls=calls, completion_tokens=1,
                           prompt_tokens=estimate_tokens(messages) * 3 // 4)

    summaries, requests = [], []
    page = Tool("add", "Add.", NUMBERS, lambda a, b: "page " * 3600)  # 6,000 estimated, 4,500 at 0.75
    agent(52_000, tools=[page], hooks=[Note()], summarize_with_prefix=True).run(
        "read", session=JSONSession(), client=ScriptedClient(respond), max_turns=20)
    assert len(summaries) == 1
    last = requests[-2]  # the request the summary repeats part of
    roles = [message["role"] for message in summaries[0]]
    assert summaries[0][:len(summaries[0]) - 1] == last[:len(summaries[0]) - 1]  # an unchanged start, for the cache
    assert summaries[0][0]["content"] == "early note" and roles.count("tool") < last.count("tool") + 99
    assert not any(message["content"] == "late note" for message in summaries[0])
    assert roles.count("tool") < sum(message["role"] == "tool" for message in last)  # the kept batches are not repeated


def test_a_refused_request_does_not_stop_the_prefix_when_its_tail_is_the_cause():
    answers = [usage_reply(None, calls=[call()], prompt_tokens=30_000, completion_tokens=1), None,
               usage_reply("done", prompt_tokens=100, completion_tokens=1)]
    sent = []

    def respond(messages, **options):
        if messages[-1]["content"].startswith("Stop working") or is_summary(messages):
            sent.append(messages)
            return usage_reply("Short.", prompt_tokens=10, completion_tokens=1)
        answer = answers.pop(0)
        if answer is None:
            raise status_error(400, "maximum context length is 60000 tokens. However, you requested about 90000 tokens")
        return answer

    big = Tool("add", "Add.", NUMBERS, lambda a, b: "r" * 120_000)  # cut to the registry's limit, all of it kept
    runtime = agent(100_000, tools=[big], summarize_with_prefix=True)
    runtime.run("w " * 60_000, session=JSONSession(), client=ScriptedClient(respond))
    assert len(sent) == 1 and sent[0][-1]["content"].startswith("Stop working")
    assert not any(message["role"] == "tool" for message in sent[0])  # the large result stays after the summary


def test_how_much_of_a_long_message_stays_is_scaled():
    whole, scaled = plan_compaction(long_turns(30_000), 16_000), plan_compaction(long_turns(30_000), 16_000, ratio=0.5)
    assert len(scaled.prompt[1]["content"]) > 1.8 * len(whole.prompt[1]["content"])


def test_a_prefix_with_the_reply_after_it_is_judged_by_the_report():
    summaries = []

    def respond(messages, **options):
        if messages[-1]["content"].startswith("Stop working") or is_summary(messages):
            summaries.append(messages)
            return usage_reply("Short.", prompt_tokens=10, completion_tokens=1)
        return usage_reply("done", prompt_tokens=33_000, completion_tokens=1000)

    runtime = agent(42_400, summarize_with_prefix=True)  # 80,000 estimated, 33,000 reported, the ratio held at 0.5
    runtime.run("w" * 240_000, session=JSONSession(), client=ScriptedClient(respond))
    # 34,000 and the instruction leave 8,192 for a summary; the scaled whole estimate, about 40,000, would not.
    assert summaries[0][-1]["content"].startswith("Stop working")


def test_a_prefix_cut_inside_the_last_request_counts_only_its_share():
    summaries, requests = [], []

    def respond(messages, **options):
        if messages[-1]["content"].startswith("Stop working") or is_summary(messages):
            summaries.append(messages)
            return usage_reply("Short.", prompt_tokens=10, completion_tokens=1)
        calls = None if summaries else [call(f"c{len(requests)}")]
        requests.append(messages)
        return usage_reply(None if calls else "done", calls=calls, completion_tokens=1,
                           prompt_tokens=estimate_tokens(messages) * 3 // 4)

    page = Tool("add", "Add.", NUMBERS, lambda a, b: "page " * 2030)  # about 3,450 estimated, 2,590 at 0.75
    runtime = agent(30_000, tools=[page], summarize_with_prefix=True)
    runtime.run("read", session=JSONSession(), client=ScriptedClient(respond), max_turns=20)
    # The whole last request, about 23,300, would leave under a quarter of the window; its share leaves more.
    assert summaries[0][-1]["content"].startswith("Stop working")

