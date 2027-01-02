"""compact_while_running: summarize a snapshot on another thread while requests keep going."""

import json
import os
import signal
import sys
import threading

import pytest

from agent import Agent, JSONSession, RateLimitError, SQLiteSession, Tool
from agent.context.compaction import SUMMARY_PROMPT, model_view, plan_compaction
from agent.errors import Cancelled, status_error

BUSY = {"prompt_tokens": 800, "completion_tokens": 50}  # 85% of the window: past compact_at, below wait_at
FULL = {"prompt_tokens": 960, "completion_tokens": 10}  # 97%: past wait_at
SMALL = {"prompt_tokens": 100, "completion_tokens": 5}
SUMMARY_USAGE = {"prompt_tokens": 300, "completion_tokens": 20}
NUMBERS = {"type": "object", "properties": {"a": {"type": "number"}, "b": {"type": "number"}}}
TOO_LONG = "maximum context length is 1000 tokens. However, you requested about 1200 tokens"


def reply(content=None, calls=None, usage=None):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = calls
    return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}],
                       "usage": usage})


def add_call(call_id, a, b):
    return {"id": call_id, "type": "function", "function": {"name": "add", "arguments": json.dumps({"a": a, "b": b})}}


def is_summary_request(messages):
    return messages[0] == {"role": "system", "content": SUMMARY_PROMPT}


class Model:
    """A client with scripted replies, also streamed. Each summary request waits for a permit from
    `allow()`, on whichever thread it runs, so a test decides exactly when a summary can finish."""

    def __init__(self, replies, *, fail_summary=False):
        self.replies, self.fail_summary = list(replies), fail_summary
        self.requests, self.summaries, self.summary_threads = [], 0, []
        self.permits, self.started = threading.Semaphore(0), threading.Event()
        self.lock = threading.Lock()

    def allow(self, count=1):
        for _ in range(count):
            self.permits.release()

    def chat(self, messages, model, **params):
        if is_summary_request(messages):
            with self.lock:
                self.summaries += 1
                self.summary_threads.append(threading.current_thread() is threading.main_thread())
            self.started.set()
            assert self.permits.acquire(timeout=5), "the summary was never allowed to finish"
            if self.fail_summary:
                raise RateLimitError(429, "busy")
            return reply("Short summary.", usage=SUMMARY_USAGE)
        return self.answer(messages)

    def answer(self, messages):
        """The next scripted reply; an exception in the script is raised instead."""
        self.requests.append(json.loads(json.dumps(messages)))
        next_reply = self.replies.pop(0)
        if isinstance(next_reply, Exception):
            raise next_reply
        return next_reply

    def chat_stream(self, messages, model, **params):
        raw = json.loads(self.answer(messages))
        choice = raw["choices"][0]
        delta = {"content": choice["message"]["content"]}
        if "tool_calls" in choice["message"]:
            delta["tool_calls"] = [{"index": i, **c} for i, c in enumerate(choice["message"]["tool_calls"])]
        chunks = [{"choices": [{"index": 0, "delta": delta}]},
                  {"choices": [{"index": 0, "delta": {}, "finish_reason": choice["finish_reason"]}],
                   "usage": raw["usage"]}]
        return iter([line for chunk in chunks for line in (f"data: {json.dumps(chunk)}", "")] + ["data: [DONE]", ""])

    def context_window(self, model):
        return 1000


def make_agent(function=lambda a, b: a + b, **options):
    options = {"compact_at": 0.8, "context_window": 1000, "compact_while_running": True, **options}
    return Agent(model="m", tools=[Tool("add", "Add two numbers.", NUMBERS, function)], **options)


def run(agent, prompt, session, model, *, streaming=False, on_compacting=None):
    """Run or stream; `on_compacting()` is called at each compacting event, while the runtime has not
    started waiting yet. Returns the result and the event types."""
    if not streaming:
        assert on_compacting is None, "only a streamed run shows when the runtime is about to wait"
        return agent.run(prompt, session=session, client=model), []
    types, result = [], None
    for event in agent.run_stream(prompt, session=session, client=model):
        types.append(event["type"])
        if event["type"] == "compacting" and on_compacting is not None:
            on_compacting()
        if event["type"] == "done":
            result = event["result"]
    return result, types


def finish(agent, session):
    """Wait until the background summary of `session` is made; it is not stored yet."""
    agent._background[id(session)].future.exception(timeout=5)


def markers(session):
    return [item for item in session.get_items() if item["role"] == "compaction"]


def sent_text(request):
    return json.dumps(request)


class OwnerSession(SQLiteSession):
    """Refuses every thread but the one that opened it, so that a summarizing thread that touches the session fails."""

    @property
    def _connection(self):
        assert threading.get_ident() == self._owner, "the session was used from another thread"
        return self._opened

    @_connection.setter
    def _connection(self, connection):
        self._owner, self._opened = threading.get_ident(), connection


@pytest.fixture(params=["json", "sqlite"])
def session(request, tmp_path):
    if request.param == "json":
        yield JSONSession()
    else:
        with OwnerSession(tmp_path / "sessions.db") as stored:
            yield stored


# ---- options ----

@pytest.mark.parametrize("options", [
    {"compact_while_running": True, "compact_at": None},
    {"compact_while_running": True, "compact_at": 0.95},  # not below wait_at, 0.9 by default
    {"wait_at": 0},
    {"wait_at": 1.5},
])
def test_invalid_options(options):
    with pytest.raises(ValueError):
        Agent(model="m", **options)


def test_off_by_default_the_run_waits_for_its_summary():
    session, model = JSONSession(), Model([reply("one " * 200, usage=BUSY)])
    model.allow()
    result = make_agent(compact_while_running=False).run("old " * 200, session=session, client=model)
    assert result.compacted and result.compaction_usage == [SUMMARY_USAGE] and len(markers(session)) == 1
    assert model.summary_threads == [True]


@pytest.mark.parametrize('background', [False, True])
def test_sessions_need_no_hash_even_when_background_compaction_is_disabled(background):
    class Store(JSONSession):
        __hash__ = None

        def __eq__(self, other):
            return self is other
    session = Store()
    model = Model([reply('one ' * 200, usage=BUSY)])
    agent = make_agent(compact_while_running=background, compact_at=0.8 if background else None)
    result = agent.run('old ' * 200, session=session, client=model)
    assert result.content == 'one ' * 200
    if background:
        assert agent.has_pending_compaction(session)
        model.allow()
        assert agent.apply_pending_compaction(session, wait=True)


def test_equal_sessions_have_independent_background_summaries_and_weak_ownership():
    import gc
    from weakref import ref
    class Store(JSONSession):
        __hash__ = None

        def __eq__(self, other):
            return isinstance(other, Store)
    first, second = Store(), Store()
    model = Model([reply('one ' * 200, usage=BUSY), reply('two ' * 200, usage=BUSY)])
    agent = make_agent()
    agent.run('old ' * 200, session=first, client=model)
    agent.run('old ' * 200, session=second, client=model)
    assert len(agent._background) == 2
    pending = agent._background[id(first)]
    owner = ref(first)
    del first
    gc.collect()
    assert owner() is None and len(agent._background) == 1
    model.allow(2)
    pending.future.exception(timeout=5)
    assert agent.apply_pending_compaction(second, wait=True)


# ---- after a run ----

def test_a_run_past_compact_at_returns_while_its_summary_is_made():
    session, model = JSONSession(), Model([reply("one " * 200, usage=BUSY)])
    agent = make_agent()
    result = agent.run("old " * 200, session=session, client=model)
    assert model.started.wait(5)  # being made ...
    assert not result.compacted and result.compaction_usage == [] and not markers(session)  # ... but not stored
    assert agent.has_pending_compaction(session) and model.summary_threads == [False]
    model.allow()


@pytest.mark.parametrize("streaming", [False, True])
def test_the_next_run_starts_at_once_and_switches_to_the_summary_between_requests(session, streaming):
    def add(a, b):
        model.allow()  # the summary finishes while the tool runs ...
        finish(agent, session)
        return a + b

    model = Model([reply("one " * 200, usage=BUSY),
                   reply(calls=[add_call("c1", 2, 3)], usage={"prompt_tokens": 600}),
                   reply("5", usage=SMALL)])
    agent = make_agent(add)
    agent.run("old " * 200, session=session, client=model)
    assert model.started.wait(5)

    result, _ = run(agent, "add 2 and 3", session, model, streaming=streaming)  # before the summary is ready
    before, after = model.requests[-2], model.requests[-1]
    assert "old " * 200 in sent_text(before)  # the first request used the current context
    assert "Short summary." in after[0]["content"] and "old " * 200 not in sent_text(after)  # ... then the summary
    assert [m["role"] for m in after[1:]] == ["user", "assistant", "tool"]  # with what this run added meanwhile
    assert result.content == "5" and result.compacted and result.compaction_usage == [SUMMARY_USAGE]
    stored = session.get_items()
    assert stored[-2]["role"] == "compaction"  # after the complete tool batch
    assert (stored[-2]["keep"], stored[-2]["added"]) == (3, 3)
    assert [m["content"] for m in stored if m["role"] == "user"] == ["old " * 200, "add 2 and 3"]  # nothing deleted


def test_an_unfinished_summary_carries_over_to_a_later_run():
    session = JSONSession()
    model = Model([reply("one " * 200, usage=BUSY), reply("two", usage=SMALL), reply("three", usage=SMALL)])
    agent = make_agent()
    agent.run("old " * 200, session=session, client=model)
    second = agent.run("next", session=session, client=model)  # one request: no boundary to switch at
    assert not second.compacted and "old " * 200 in sent_text(model.requests[-1])
    model.allow()
    finish(agent, session)
    third = agent.run("again", session=session, client=model)
    sent = model.requests[-1]
    assert third.compacted and "Short summary." in sent[0]["content"]
    assert [m["content"] for m in sent[1:]] == ["next", "two", "again"]


def test_a_summary_ready_when_a_run_ends_is_stored_then():
    class Finishing(Model):
        def answer(self, messages):
            if len(self.requests) == 1:  # the second run's request
                self.allow()
                finish(agent, session)
            return super().answer(messages)

    session = JSONSession()
    model = Finishing([reply("one " * 200, usage=BUSY), reply("two", usage=BUSY)])
    agent = make_agent()
    agent.run("old " * 200, session=session, client=model)
    second = agent.run("next", session=session, client=model)
    assert "old " * 200 in sent_text(model.requests[-1])  # sent before the summary was ready
    assert second.compacted and model.summaries == 1  # stored at the end; its BUSY usage predates it
    assert not agent.has_pending_compaction(session)


def test_a_run_that_skips_the_check_after_it_compacts_as_without_the_option():
    # Subagents and evaluation trials run so, on a session nothing stores a summary in later.
    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 200}, {"role": "assistant", "content": "done " * 200}])
    model = Model([reply(calls=[add_call("c1", 1, 1)], usage={"prompt_tokens": 850}), reply("2", usage=SMALL)])
    model.allow()
    result = make_agent().run("add", session=session, client=model, compact_after_run=False)
    assert result.compacted and result.compaction_usage == [SUMMARY_USAGE] and model.summary_threads == [True]
    assert not make_agent().has_pending_compaction(session)


# ---- waiting ----

def test_from_wait_at_a_request_waits_for_the_running_summary():
    session = JSONSession()
    model = Model([reply("one " * 200, usage=BUSY), reply(calls=[add_call("c1", 1, 2)], usage=FULL),
                   reply("3", usage=SMALL)])
    agent = make_agent()
    agent.run("old " * 200, session=session, client=model)
    # 97% before its second request: the run waits, and only then is the summary allowed to finish.
    result, types = run(agent, "add 1 and 2", session, model, streaming=True, on_compacting=model.allow)
    assert types.count("compacting") == 1 and result.compacted and model.summaries == 1
    assert "Short summary." in model.requests[-1][0]["content"]


def test_a_run_ending_past_wait_at_waits_instead_of_starting_another_summary():
    session = JSONSession()
    model = Model([reply("one " * 200, usage=BUSY), reply("two " * 100, usage=FULL)])
    agent = make_agent()
    agent.run("old " * 200, session=session, client=model)
    result, types = run(agent, "next", session, model, streaming=True, on_compacting=model.allow)
    assert types[-2:] == ["compacting", "done"] and result.compacted and model.summaries == 1
    assert (markers(session)[0]["keep"], markers(session)[0]["added"]) == (2, 2)  # added while it was made


def test_past_wait_at_without_a_running_summary_the_session_is_compacted_now():
    session, model = JSONSession(), Model([reply("one " * 200, usage=FULL)])
    model.allow()
    result = make_agent().run("old " * 200, session=session, client=model)
    assert result.compacted and result.compaction_usage == [SUMMARY_USAGE] and model.summary_threads == [True]


@pytest.mark.skipif(sys.platform == "win32", reason="sends SIGINT to its own process")
def test_an_interrupt_while_waiting_keeps_the_summary_for_a_later_check():
    session = JSONSession()
    model = Model([reply("one " * 200, usage=BUSY), reply("two " * 100, usage=FULL)])
    agent = make_agent()
    agent.run("old " * 200, session=session, client=model)
    ctrl_c = lambda: os.kill(os.getpid(), signal.SIGINT)  # a real signal, as Ctrl+C sends: it ends a blocked wait
    with pytest.raises(KeyboardInterrupt):  # Ctrl+C while the run waits for the summary
        run(agent, "next", session, model, streaming=True,
            on_compacting=lambda: threading.Timer(0.05, ctrl_c).start())
    assert agent.has_pending_compaction(session)  # not dropped: it is still being made and paid for
    model.allow()
    assert agent.apply_pending_compaction(session, wait=True) and len(markers(session)) == 1


# ---- within one run ----


def test_cancelling_a_background_summary_wait_keeps_the_result_for_later():
    session = JSONSession()
    model = Model([reply('one ' * 200, usage=BUSY), reply('two', usage=SMALL)])
    agent, cancel = make_agent(), threading.Event()
    agent.run('old ' * 200, session=session, client=model)
    assert model.started.wait(5)
    try:
        with pytest.raises(Cancelled) as stopped:
            for event in agent.run_stream('next ' * 250, session=session, client=model, cancel=cancel):
                if event['type'] == 'compacting':
                    cancel.set()
        assert len(model.requests) == 1
        assert agent.has_pending_compaction(session) and not markers(session)
        assert stopped.value.run.content is None
    finally:
        model.allow()
        if agent.has_pending_compaction(session):
            assert agent.apply_pending_compaction(session, wait=True)
    assert len(markers(session)) == 1

def test_a_growing_run_starts_the_summary_without_stopping():
    def add(a, b):
        if a == 2:  # the second call: let the summary finish
            model.allow()
            finish(agent, session)
        return a + b

    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 200}])
    session.add_items([{"role": "assistant", "content": "done " * 200}])
    model = Model([reply(calls=[add_call("c1", 1, 1)], usage={"prompt_tokens": 810}),
                   reply(calls=[add_call("c2", 2, 2)], usage={"prompt_tokens": 820}),
                   reply("done", usage=SMALL)])
    agent = make_agent(add)
    result = agent.run("add twice", session=session, client=model)
    first, second, third = model.requests
    assert "old " * 200 in sent_text(second)  # past compact_at, the second request went out anyway
    assert "Short summary." in third[0]["content"] and "old " * 200 not in sent_text(third)
    assert result.compacted and model.summaries == 1
    assert (markers(session)[0]["keep"], markers(session)[0]["added"]) == (5, 2)  # the turn, one batch meanwhile


def test_messages_added_while_a_summary_is_made_are_sent_whole():
    def batch(number):
        call = {"id": f"c{number}", "type": "function", "function": {"name": "read", "arguments": "{}"}}
        return [{"role": "assistant", "content": None, "tool_calls": [call]},
                {"role": "tool", "tool_call_id": f"c{number}", "content": "x" * 9000}]

    window = 40_000
    snapshot = [{"role": "user", "content": "do the task"}, *[m for i in range(6) for m in batch(i)]]
    plan = plan_compaction(snapshot, window)
    keep = len(plan.view) - plan.split
    added = [m for i in range(100, 105) for m in batch(i)]  # a long tool loop went on meanwhile
    stored = model_view([*snapshot, *added, {"role": "compaction", "summary": "S", "keep": keep + len(added),
                                             "added": len(added)}], window)
    as_if_stored_first = model_view([*snapshot, {"role": "compaction", "summary": "S", "keep": keep}, *added], window)
    assert stored == as_if_stored_first  # the kept part is fitted to its budget; what came after is not cut
    assert all(m["content"] == "x" * 9000 for m in stored[-len(added):] if m["role"] == "tool")


# ---- after a summary is stored, the usual checks apply again ----

def run_with_a_large_result(result, permits):
    """Start a summary, then run a request whose tool returns `result` once `permits` summaries may finish."""
    def read(a, b):
        model.allow(permits)
        finish(agent, session)
        return result

    session = JSONSession()
    model = Model([reply("one " * 200, usage=BUSY), reply(calls=[add_call("c1", 1, 2)], usage={"prompt_tokens": 600}),
                   reply("done", usage=SMALL)])
    agent = make_agent(read)
    agent.run("old " * 200, session=session, client=model)
    return agent.run("read", session=session, client=model), agent, session, model


def test_a_stored_summary_still_past_wait_at_is_followed_by_compaction_now():
    result, agent, session, model = run_with_a_large_result("x" * 3000, permits=2)
    assert model.summaries == 2 and len(markers(session)) == 2  # the background summary, then one at once
    assert model.summary_threads == [False, True]
    assert result.compaction_usage == [SUMMARY_USAGE, SUMMARY_USAGE] and result.compacted
    assert "x" * 3000 not in sent_text(model.requests[-1])  # the request went out within the window


def test_a_stored_summary_past_compact_at_starts_another_in_the_background():
    result, agent, session, model = run_with_a_large_result("x" * 1900, permits=1)
    assert "x" * 1900 in sent_text(model.requests[-1])  # sent at once, not compacted first
    assert model.summary_threads == [False, False] and agent.has_pending_compaction(session)  # the next one runs
    model.allow()
    assert agent.apply_pending_compaction(session, wait=True) and len(markers(session)) == 2


# ---- a request the API refuses as too large ----

def test_a_refused_request_uses_the_running_summary_before_making_another():
    session = JSONSession()
    model = Model([reply("one " * 200, usage=BUSY), status_error(400, TOO_LONG), reply("two", usage=SMALL)])
    agent = make_agent()
    agent.run("old " * 200, session=session, client=model)
    result, types = run(agent, "next", session, model, streaming=True, on_compacting=model.allow)
    assert result.content == "two" and result.compacted and model.summaries == 1 and "compacting" in types
    assert "Short summary." in model.requests[-1][0]["content"]


# ---- storing it while the agent is idle ----

def test_a_finished_summary_can_be_stored_between_runs(session):
    model = Model([reply("one " * 200, usage=BUSY)])
    agent = make_agent()
    agent.run("old " * 200, session=session, client=model)
    assert agent.has_pending_compaction(session)
    assert not agent.apply_pending_compaction(session)  # not ready: nothing is stored, and it keeps running
    model.allow()
    finish(agent, session)
    assert agent.apply_pending_compaction(session)  # from the thread that uses the session, with no run
    assert len(markers(session)) == 1 and not agent.has_pending_compaction(session)
    assert not agent.apply_pending_compaction(session)  # nothing left


def test_a_failed_store_keeps_the_finished_summary_and_accounts_for_it_only_once():
    class Store(JSONSession):
        fail = False

        def add_items(self, items):
            if self.fail and any(item['role'] == 'compaction' for item in items):
                raise OSError('storage unavailable')
            return super().add_items(items)
    session = Store()
    model = Model([reply('one ' * 200, usage=BUSY), reply('two', usage=SMALL)])
    agent = make_agent()
    agent.run('old ' * 200, session=session, client=model)
    model.allow()
    finish(agent, session)
    session.fail = True
    with pytest.raises(OSError, match='storage unavailable') as stopped:
        agent.run('next', session=session, client=model)
    assert agent.has_pending_compaction(session) and not markers(session)
    assert stopped.value.run.compaction_usage == [SUMMARY_USAGE]
    assert len(model.requests) == 1
    session.fail = False
    result = agent.resume(session, client=model)
    assert result.content == 'two' and result.compacted and result.compaction_usage == []
    assert stopped.value.run.compaction_usage == [SUMMARY_USAGE]
    assert model.summaries == 1 and len(markers(session)) == 1
    assert not agent.has_pending_compaction(session)


def test_waiting_for_a_summary_still_being_made():
    session, model = JSONSession(), Model([reply("one " * 200, usage=BUSY)])
    agent = make_agent()
    agent.run("old " * 200, session=session, client=model)
    assert not agent._background[id(session)].future.done()  # it cannot finish before it is allowed to
    threading.Timer(0.05, model.allow).start()
    assert agent.apply_pending_compaction(session, wait=True) and len(markers(session)) == 1


def test_manual_compaction_uses_the_summary_being_made():
    session, model = JSONSession(), Model([reply("one " * 200, usage=BUSY)])
    agent = make_agent()
    agent.run("old " * 200, session=session, client=model)
    model.allow()
    assert agent.compact(session, client=model) and model.summaries == 1  # not paid for twice
    assert len(markers(session)) == 1


def test_a_stale_summary_is_not_stored_while_idle():
    session, model = JSONSession(), Model([reply("one " * 200, usage=BUSY)])
    agent = make_agent()
    agent.run("old " * 200, session=session, client=model)
    session.pop_item()
    session.add_items([{"role": "assistant", "content": "rewritten"}])
    model.allow()
    assert not agent.apply_pending_compaction(session, wait=True)
    assert not markers(session) and not agent.has_pending_compaction(session)


# ---- discarded summaries ----

def test_a_stale_summary_is_discarded_but_accounted_for(session):
    model = Model([reply("one " * 200, usage=BUSY), reply("two", usage=SMALL)])
    agent = make_agent()
    agent.run("old " * 200, session=session, client=model)
    session.pop_item()  # the history changed under the snapshot
    session.add_items([{"role": "assistant", "content": "rewritten"}])
    model.allow()
    finish(agent, session)
    result = agent.run("next", session=session, client=model)
    assert not result.compacted and result.compaction_usage == [SUMMARY_USAGE]
    assert not markers(session) and "rewritten" in sent_text(model.requests[-1])


def test_a_summary_older_than_another_marker_is_discarded():
    session = JSONSession()
    model = Model([reply("one " * 200, usage=BUSY), reply("two", usage=SMALL)])
    agent = make_agent()
    agent.run("old " * 200, session=session, client=model)
    session.add_items([{"role": "compaction", "summary": "Manual summary.", "keep": 0}])
    model.allow()
    finish(agent, session)
    agent.run("next", session=session, client=model)
    assert [marker["summary"] for marker in markers(session)] == ["Manual summary."]


def test_a_failed_summary_leaves_history_unchanged():
    session = JSONSession()
    model = Model([reply("one " * 200, usage=BUSY), reply("two", usage=SMALL)], fail_summary=True)
    agent = make_agent()
    agent.run("old " * 200, session=session, client=model)
    model.allow()
    finish(agent, session)
    result = agent.run("next", session=session, client=model)
    assert result.content == "two" and not result.compacted and not markers(session)
