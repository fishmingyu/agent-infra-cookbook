"""Subagents: children run in background threads; the parent spawns, waits for, cancels and hears from them."""

import json
import threading
import time

import pytest

from agent import Agent, JSONSession, Tool
from agent.ext.agents.subagents import NOTIFICATION, Subagent, Subagents
from agent.tools.registry import cancel_requested, cancellation, run_context
from agent.model.client import ScriptedClient


def reply(content=None, calls=None, usage=None):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = [{"id": f"c{i}-{name}", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
    return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}],
                       "usage": usage})


def scripted(*replies):
    """Replies in turn for a ScriptedClient; it records each request's messages."""
    requests, replies = [], iter(replies)
    def respond(messages, **kwargs):
        requests.append(json.loads(json.dumps(messages)))
        return next(replies)
    respond.requests = requests
    return respond


def results(messages):
    """Each tool's result by tool name, decoded when it is JSON."""
    shown = {}
    for message in messages:
        if message["role"] == "tool":
            try:
                content = json.loads(message["content"])
            except ValueError:
                content = message["content"]
            shown[message["tool_call_id"].split("-", 1)[1]] = content
    return shown


def team(child_tools=(), finished=None, **options):
    """One "general" subagent; `finished` is set when a child stops."""
    child = Agent(model="child", tools=child_tools)
    on_finish = (lambda record: finished.set()) if finished is not None else None
    return Subagents([Subagent("general", "Works on a separate task", child)], on_finish=on_finish, **options)


def until_cancelled(started):
    def long_task():
        started.set()
        while not cancel_requested():
            time.sleep(0.01)
        return "stopped early"
    return Tool("long", "Long", {}, long_task)


def test_the_parent_spawns_a_child_and_waits_for_its_answer():
    subagents = team(client=ScriptedClient(scripted(reply("42", usage={"prompt_tokens": 7, "completion_tokens": 1}))))
    parent = scripted(reply(calls=[("spawn_agent", {"agent": "general", "task": "What is 6 x 7?"})]),
                      reply(calls=[("wait_agent", {"id": "agent-1"})]),
                      reply("The child says 42."))
    result = Agent(model="parent", tools=subagents.tools(), inbox=subagents.finished).run("Ask a subagent.", client=ScriptedClient(parent))
    assert result.content == "The child says 42."
    shown = results(result.messages)
    assert shown["spawn_agent"] == {"id": "agent-1", "status": "running"}
    assert shown["wait_agent"] == {"id": "agent-1", "agent": "general", "status": "completed", "answer": "42"}
    [record] = subagents.delivered
    assert record["task"] == "What is 6 x 7?" and record["usage"] == [{"prompt_tokens": 7, "completion_tokens": 1}]
    assert [m["content"] for m in record["messages"]] == ["What is 6 x 7?", "42"]  # it saw only its task
    # It may also have been reported before the second request; either way it is counted once.


def test_a_child_that_finishes_unasked_is_reported_before_the_next_request():
    finished = threading.Event()
    subagents = team(client=ScriptedClient(scripted(reply("done"))), finished=finished)
    gate = Tool("wait_here", "Wait", {}, lambda: finished.wait(5) and "ok")  # holds the batch until the child stops
    parent = scripted(reply(calls=[("spawn_agent", {"agent": "general", "task": "T"}), ("wait_here", {})]),
                      reply("Noted."))
    result = Agent(model="parent", tools=[gate, *subagents.tools()], inbox=subagents.finished).run("Go.", client=ScriptedClient(parent))
    sent = parent.requests[1][-1]  # a notice is sent as a user message
    assert sent["role"] == "user" and sent["content"].startswith(NOTIFICATION)
    assert json.loads(sent["content"][len(NOTIFICATION):]) == {
        "id": "agent-1", "agent": "general", "status": "completed", "answer": "done"}
    assert result.messages[-2] == {"role": "notice", "content": sent["content"]} and len(subagents.delivered) == 1


def test_a_child_outlives_the_run_and_reaches_the_next_one(tmp_path):
    finished = threading.Event()
    release = threading.Event()
    slow = Tool("slow", "Slow", {}, lambda: release.wait(5) and "read")
    subagents = team([slow], finished, client=ScriptedClient(scripted(reply(calls=[("slow", {})]), reply("found it"))))
    agent = Agent(model="parent", tools=subagents.tools(), inbox=subagents.finished)
    session = JSONSession()
    first = agent.run("Start it.", session=session, client=ScriptedClient(scripted(
        reply(calls=[("spawn_agent", {"agent": "general", "task": "T"})]), reply("Started."))))
    assert first.content == "Started." and subagents.delivered == []  # still running when the run ends
    release.set()
    assert finished.wait(5)
    second = scripted(reply("It found it."))
    agent.run("Any news?", session=session, client=ScriptedClient(second))
    roles = [(m["role"], (m.get("content") or "")[:20]) for m in session.get_items()][-3:]
    assert roles == [("user", "Any news?"), ("notice", NOTIFICATION[:20]), ("assistant", "It found it.")]
    assert "No answer was given" not in json.dumps(session.get_items())  # a report is not an unanswered request


def test_at_most_max_running_children_run_at_once():
    release = threading.Event()
    subagents = team([Tool("hold", "Hold", {}, lambda: release.wait(5) and "ok")], max_running=1,
                     client=ScriptedClient(scripted(reply(calls=[("hold", {})]), reply("a"))))
    subagents.spawn("general", "first")
    with pytest.raises(ValueError, match="already running"):
        subagents.spawn("general", "second")
    release.set()
    assert subagents.wait("agent-1", timeout=5)["status"] == "completed"


def test_a_failed_child_reports_its_error_and_usage():
    usage = {"prompt_tokens": 3, "completion_tokens": 2}
    subagents = team(client=ScriptedClient(scripted(reply(calls=[("missing", {})], usage=usage))), max_turns=1)
    subagents.spawn("general", "T")
    report = subagents.wait("agent-1", timeout=5)
    assert report["status"] == "failed" and report["error"].startswith("MaxTurnsExceeded")
    assert subagents.delivered[0]["usage"] == [usage]
    assert subagents.delivered[0]["turns"] == 1


@pytest.mark.parametrize("failure_type", ["api", "partial", "hook"])
def test_a_failed_child_keeps_completed_turns_in_its_callback_and_delivered_record(failure_type):
    from agent import Hook
    from agent.errors import APIConnectionError

    usage = {"prompt_tokens": 3, "completion_tokens": 2}
    callback_records = []

    class Stop(Hook):
        def before_request(self, request):
            if failure_type == "hook" and request.run.turns:
                raise RuntimeError("hook stopped the child")
            return request

    def respond(messages, **params):
        if messages[-1]["role"] == "tool":
            failure = APIConnectionError("connection lost")
            if failure_type == "partial":
                failure.partial = {"usage": {"prompt_tokens": 5}}
            raise failure
        return reply(calls=[("missing", {})], usage=usage)

    child = Agent(model="child", hooks=[Stop()])
    subagents = Subagents([Subagent("general", "d", child)], client=ScriptedClient(respond),
                          on_finish=callback_records.append)
    subagents.spawn("general", "T")
    assert subagents.wait("agent-1", timeout=5)["status"] == "failed"
    [record] = subagents.delivered
    assert callback_records == [record]
    assert record["turns"] == 1
    assert record["usage"] == [usage] + ([{"prompt_tokens": 5}] if failure_type == "partial" else [])
    assert [message["role"] for message in record["messages"]] == ["user", "assistant", "tool"]


def test_a_child_that_fails_before_its_first_request_keeps_zero_turns():
    from agent import Hook

    class Stop(Hook):
        def before_request(self, request):
            raise ValueError("cannot prepare the first request")

    child = Agent(model="child", hooks=[Stop()])
    subagents = Subagents([Subagent("general", "d", child)], client=ScriptedClient(scripted()))
    subagents.spawn("general", "T")
    assert subagents.wait("agent-1", timeout=5)["status"] == "failed"
    [record] = subagents.delivered
    assert record["turns"] == 0 and record["usage"] == []


def test_a_child_that_exits_is_reported_as_failed_and_frees_its_place():
    from agent import Hook

    class Exits(Hook):
        def before_request(self, request):
            raise SystemExit(2)  # as argparse raises on a bad argument; it is no Exception

    callback_records = []
    child = Agent(model="child", hooks=[Exits()])
    subagents = Subagents([Subagent("general", "d", child)], max_running=1, client=ScriptedClient(scripted()),
                          on_finish=callback_records.append)
    subagents.spawn("general", "T")
    assert subagents.wait("agent-1", timeout=5) == {"id": "agent-1", "agent": "general", "status": "failed",
                                                    "error": "SystemExit: 2"}
    assert callback_records == subagents.delivered and len(callback_records) == 1
    assert subagents.spawn("general", "T")["id"] == "agent-2"


def test_a_child_runs_with_its_parents_context():
    whoami = Tool("whoami", "Who the run is for", {}, lambda: run_context())
    subagents = team([whoami], client=ScriptedClient(scripted(reply(calls=[("whoami", {})]), reply("done"))))
    parent = scripted(reply(calls=[("spawn_agent", {"agent": "general", "task": "Who?"})]),
                      reply(calls=[("wait_agent", {"id": "agent-1"})]), reply("ok"))
    Agent(model="parent", tools=subagents.tools(), inbox=subagents.finished).run(
        "Go.", client=ScriptedClient(parent), context={"user": "ada"})
    [record] = subagents.delivered
    assert results(record["messages"])["whoami"] == {"user": "ada"}


def test_subagents_may_give_their_children_another_context():
    whoami = Tool("whoami", "Who the run is for", {}, lambda: run_context())
    subagents = team([whoami], client=ScriptedClient(scripted(reply(calls=[("whoami", {})]), reply("done"))),
                     context={"user": "child"})
    parent = scripted(reply(calls=[("spawn_agent", {"agent": "general", "task": "Who?"})]),
                      reply(calls=[("wait_agent", {"id": "agent-1"})]), reply("ok"))
    Agent(model="parent", tools=subagents.tools(), inbox=subagents.finished).run(
        "Go.", client=ScriptedClient(parent), context={"user": "ada"})
    assert results(subagents.delivered[0]["messages"])["whoami"] == {"user": "child"}


def test_tool_errors_reach_the_parent_model():
    subagents = team(client=ScriptedClient(scripted()))
    parent = scripted(reply(calls=[("spawn_agent", {"agent": "nobody", "task": "T"}), ("wait_agent", {"id": "x"})]),
                      reply("ok"))
    shown = results(Agent(model="parent", tools=subagents.tools(), inbox=subagents.finished).run("Go.", client=ScriptedClient(parent)).messages)
    assert "unknown subagent: nobody" in shown["spawn_agent"]["error"]["message"]
    assert "unknown subagent id: x" in shown["wait_agent"]["error"]["message"]


def test_a_long_child_task_compacts_in_its_own_session():
    from agent.context.compaction import SUMMARY_PROMPT
    page = Tool("read", "Read", {}, lambda: "w" * 1500)
    summaries = []
    replies = iter([reply(calls=[("read", {})], usage={"prompt_tokens": 600, "completion_tokens": 10}),
                    reply(calls=[("read", {})], usage={"prompt_tokens": 900, "completion_tokens": 10}),
                    reply("done")])
    def child_chat(messages, **kwargs):
        if messages[0] == {"role": "system", "content": SUMMARY_PROMPT}:
            summaries.append(1)
            return reply("Read pages of w.")
        return next(replies)
    child = Agent(model="child", tools=[page], context_window=1000, compact_at=0.5)
    subagents = Subagents([Subagent("general", "d", child)], client=ScriptedClient(child_chat))
    subagents.spawn("general", "Read twice.")
    assert subagents.wait("agent-1", timeout=5)["status"] == "completed" and summaries


@pytest.mark.parametrize("stop", ["cancel_agent", "cancel_all", "close"])
def test_each_way_to_stop_a_child_cancels_it_and_reports_it_once(stop):
    started = threading.Event()
    subagents = team([until_cancelled(started)], client=ScriptedClient(scripted(reply(calls=[("long", {})]))))
    subagents.spawn("general", "T")
    assert started.wait(5) and subagents.running() == ["agent-1"] == subagents.unreported()
    if stop == "cancel_agent":  # returns the report itself
        assert subagents.cancel("agent-1")["status"] == "cancelled"
        reported = subagents.delivered
    elif stop == "cancel_all":  # leaves the report for the parent's next request
        assert subagents.cancel_all() == ["agent-1"] == subagents.unreported()  # stopped, not yet reported
        reported = [json.loads(notice["content"][len(NOTIFICATION):]) for notice in subagents.finished()]
    else:  # returns the records never reported
        reported = subagents.close()
    [record] = reported
    assert record["status"] == "cancelled" and subagents.running() == [] == subagents.unreported()
    assert subagents.delivered[0]["turns"] == 1
    assert subagents.close() == []
    if stop == "cancel_agent":
        assert results(record["messages"])["long"] == "stopped early"  # the tool saw the cancel and returned


def test_a_child_that_cannot_stop_at_once_shows_as_cancelling():
    release = threading.Event()
    subagents = team(client=ScriptedClient(lambda **kwargs: release.wait(5) and reply("late")))  # stuck in a model request
    subagents.spawn("general", "T")
    assert subagents.cancel("agent-1")["status"] == "cancelling"
    release.set()  # the answer already under way still counts
    assert subagents.wait("agent-1", timeout=5) == {"id": "agent-1", "agent": "general", "status": "completed",
                                                   "answer": "late"}


def test_a_child_is_told_no_one_can_approve_its_call():
    ran = []
    risky = Tool("delete", "Delete", {}, lambda: ran.append(1) or "deleted", needs_approval=True)
    subagents = team([risky], client=ScriptedClient(scripted(reply(calls=[("delete", {})]), reply("could not"))))
    subagents.spawn("general", "Delete it.")
    assert subagents.wait("agent-1", timeout=5)["answer"] == "could not" and ran == []
    error = results(subagents.delivered[0]["messages"])["delete"]["error"]
    assert error == {"type": "Rejected",
                     "message": "this call needs approval, and no one can approve calls in this run"}


@pytest.mark.parametrize("child", ["with_subagents", "with_spawn_tool"])
def test_children_cannot_have_children(child):
    other = team(client=ScriptedClient(scripted()))
    inner = (Agent(model="m", tools=other.tools(), inbox=other.finished) if child == "with_subagents"
             else Agent(model="m", tools=other.tools()))  # the tools alone would let it spawn
    with pytest.raises(ValueError, match="cannot have subagents"):
        Subagents([Subagent("nested", "d", inner)])


@pytest.mark.parametrize("option", ["session", "cancel", "compact_after_run"])
def test_options_set_for_each_child_cannot_be_passed(option):
    with pytest.raises(ValueError, match=f"Subagents sets {option}"):
        Subagents([Subagent("general", "d", Agent(model="m"))], **{option: None})


def test_a_notification_is_bounded_like_a_tool_result():
    from agent.tools.registry import DEFAULT_MAX_RESULT_BYTES
    finished = threading.Event()
    subagents = team(client=ScriptedClient(scripted(reply("x" * 300_000))), finished=finished)
    subagents.spawn("general", "T")
    assert finished.wait(5)
    [notice] = subagents.finished()
    answer = json.loads(notice["content"][len(NOTIFICATION):])["answer"]
    assert "bytes omitted" in answer and len(answer.encode()) <= DEFAULT_MAX_RESULT_BYTES + 40
    assert len(subagents.delivered[0]["answer"]) == 300_000  # the caller's record keeps all of it


def test_a_notification_survives_lone_surrogates_and_bounds_its_error():
    from agent.tools.registry import DEFAULT_MAX_RESULT_BYTES
    finished = threading.Event()
    def cut(**kwargs):
        raise ValueError("x\ud800y😀")
    subagents = team(client=ScriptedClient(cut), finished=finished)
    subagents.spawn("general", "T")
    assert finished.wait(5)
    [notice] = subagents.finished()
    notice["content"].encode("utf-8")  # valid UTF-8, unlike the error
    assert json.loads(notice["content"][len(NOTIFICATION):])["error"] == "ValueError: x�y\U0001F600"
    assert subagents.delivered[0]["error"] == "ValueError: x\ud800y😀"  # the record keeps the original
    def fail(**kwargs):
        raise ValueError('"\\n' * 100_000)  # each character doubles once escaped in JSON
    failing = team(client=ScriptedClient(fail))
    failing.spawn("general", "T")
    failing._children["agent-1"].thread.join(5)
    [notice] = failing.finished()
    assert len(notice["content"].encode()) <= len(NOTIFICATION) + DEFAULT_MAX_RESULT_BYTES + 200  # JSON-escaped


def test_close_leaves_a_child_that_has_not_stopped_unreported():
    release = threading.Event()
    subagents = team(client=ScriptedClient(lambda **kwargs: release.wait(5) and reply("late", usage={"prompt_tokens": 3})),
                     max_running=1)
    subagents.spawn("general", "T")
    assert subagents.close(wait=0.05) == [] and subagents.delivered == []  # still in its request
    release.set()
    [record] = subagents.close(wait=None)  # waits until it stops
    assert record["usage"] == [{"prompt_tokens": 3}] and subagents.spawn("general", "next")["id"] == "agent-2"


def test_a_childs_summary_requests_are_in_its_record():
    from agent.context.compaction import SUMMARY_PROMPT
    page = Tool("read", "Read", {}, lambda: "w" * 1500)
    replies = iter([reply(calls=[("read", {})], usage={"prompt_tokens": 600, "completion_tokens": 10}),
                    reply(calls=[("read", {})], usage={"prompt_tokens": 900, "completion_tokens": 10}),
                    reply("done")])
    def child_chat(messages, **kwargs):
        if messages[0] == {"role": "system", "content": SUMMARY_PROMPT}:
            return reply("Read pages of w.", usage={"prompt_tokens": 50, "cost": 0.25})
        return next(replies)
    child = Agent(model="child", tools=[page], context_window=1000, compact_at=0.5)
    subagents = Subagents([Subagent("general", "d", child)], client=ScriptedClient(child_chat))
    subagents.spawn("general", "Read twice.")
    subagents.wait("agent-1", timeout=5)
    assert subagents.delivered[0]["compaction_usage"] and all(u == {"prompt_tokens": 50, "cost": 0.25}
                                                        for u in subagents.delivered[0]["compaction_usage"])


def test_a_child_inherits_context_settings_but_not_the_parents_cancel():
    from agent.tools.web import _allow_private
    from agent import private_addresses_allowed
    seen = {}
    def probe():
        seen["private"], seen["cancelled"] = _allow_private.get(), cancel_requested()
        return "ok"
    subagents = team([Tool("probe", "Probe", {}, probe)], client=ScriptedClient(scripted(reply(calls=[("probe", {})]), reply("d"))))
    parent_cancel = threading.Event()
    parent_cancel.set()
    from agent.tools.registry import _cancel
    with private_addresses_allowed():
        token = _cancel.set(parent_cancel)  # as while the parent's spawn_agent call runs
        try:
            subagents.spawn("general", "T")
        finally:
            _cancel.reset(token)
    assert subagents.wait("agent-1", timeout=5)["status"] == "completed"
    assert seen == {"private": True, "cancelled": False}


@pytest.mark.parametrize("streaming", [False, True])
def test_an_interrupt_after_the_answer_keeps_the_runs_subagent_records(streaming):
    from agent.context.compaction import SUMMARY_PROMPT
    subagents = team(client=ScriptedClient(scripted(reply("42"))))
    parent = Agent(model="parent", tools=subagents.tools(), context_window=1000, inbox=subagents.finished)
    script = iter([reply(calls=[("spawn_agent", {"agent": "general", "task": "T"})]),
                   reply(calls=[("wait_agent", {"id": "agent-1", "timeout": 5})]),
                   reply("42", usage={"prompt_tokens": 950, "completion_tokens": 10})])
    answered = []
    def respond(messages, **kwargs):
        if messages[0] == {"role": "system", "content": SUMMARY_PROMPT}:
            if answered:
                raise KeyboardInterrupt  # Ctrl+C during the summary after the answer
            return reply("Earlier: old text.")
        if streaming:
            raw = json.loads(next(script))
            answered.extend([1] if "tool_calls" not in raw["choices"][0]["message"] else [])
            delta = dict(raw["choices"][0]["message"])
            if "tool_calls" in delta:
                delta["tool_calls"] = [{"index": i, **c} for i, c in enumerate(delta["tool_calls"])]
            chunk = {"choices": [{"index": 0, "delta": delta, "finish_reason": raw["choices"][0]["finish_reason"]}],
                     "usage": raw.get("usage")}
            return iter([f"data: {json.dumps(chunk)}", "", "data: [DONE]", ""])
        raw = next(script)
        answered.extend([1] if "tool_calls" not in json.loads(raw)["choices"][0]["message"] else [])
        return raw
    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 300}, {"role": "assistant", "content": "ok"}])
    with pytest.raises(KeyboardInterrupt):
        if streaming:
            list(parent.run_stream("Ask.", session=session, client=ScriptedClient(respond)))
        else:
            parent.run("Ask.", session=session, client=ScriptedClient(respond))
    assert [record["id"] for record in subagents.delivered] == ["agent-1"]


def asks(ran):
    return Tool("delete", "Delete a file", {}, lambda: ran.append("deleted") or "deleted", needs_approval=True)


@pytest.mark.parametrize("answer", [True, False, "the folder is under review"])
def test_a_childs_call_is_approved_from_the_parents_thread_while_it_waits(answer):
    ran, asked, told = [], [], []
    def approve(id, call):
        asked.append((id, call["function"]["name"], threading.current_thread() is threading.main_thread()))
        return answer
    subagents = team([asks(ran)], client=ScriptedClient(scripted(reply(calls=[("delete", {})]), reply("done"))),
                     approve=approve, on_ask=lambda id, call: told.append(id))
    parent = scripted(reply(calls=[("spawn_agent", {"agent": "general", "task": "Delete it."})]),
                      reply(calls=[("wait_agent", {"id": "agent-1", "timeout": 5})]), reply("ok"))
    Agent(model="parent", tools=subagents.tools(), inbox=subagents.finished).run("Go.", client=ScriptedClient(parent))
    assert asked == [("agent-1", "delete", True)] and told == ["agent-1"]
    child = results(subagents.delivered[0]["messages"])
    # Only True approves; a string is the reason the child's model reads, as in the parent's own run.
    assert (ran, child["delete"]) == ((["deleted"], "deleted") if answer is True else
                                      ([], {"error": {"type": "Rejected", "message": answer or "rejected by user"}}))


def test_a_childs_question_is_asked_before_the_parents_next_request():
    asked, waiting = [], threading.Event()
    subagents = team([asks([])], client=ScriptedClient(scripted(reply(calls=[("delete", {})]), reply("done"))),
                     approve=lambda id, call: asked.append(id) or True, on_ask=lambda id, call: waiting.set())
    subagents.spawn("general", "Delete it.")
    assert waiting.wait(5) and asked == []
    subagents.finished()  # the parent's inbox, before its next request
    assert asked == ["agent-1"]
    assert subagents.wait("agent-1", timeout=5)["status"] == "completed"


def test_an_unanswered_question_counts_as_rejected(monkeypatch):
    monkeypatch.setattr("agent.ext.agents.subagents.APPROVAL_WAIT", 0.2)
    subagents = team([asks([])], client=ScriptedClient(scripted(reply(calls=[("delete", {})]), reply("done"))),
                     approve=lambda id, call: True)
    subagents.spawn("general", "Delete it.")
    deadline = time.monotonic() + 5
    while subagents.running() and time.monotonic() < deadline:  # no one asks in the meantime
        time.sleep(0.01)
    assert subagents.ask_pending() == 0
    rejected = results(subagents.close()[0]["messages"])["delete"]["error"]
    assert rejected == {"type": "Rejected", "message": "no one answered within 0.2 s, so it did not run"}


def test_a_child_cancelled_while_it_waits_stops():
    waiting = threading.Event()
    subagents = team([asks([])], client=ScriptedClient(scripted(reply(calls=[("delete", {})]))),
                     approve=lambda id, call: True, on_ask=lambda id, call: waiting.set())
    subagents.spawn("general", "Delete it.")
    assert waiting.wait(5)
    assert subagents.cancel("agent-1")["status"] == "cancelled"
    assert subagents.ask_pending() == 0


def test_ctrl_c_at_a_childs_prompt_rejects_its_call_and_reaches_the_parent():
    waiting = threading.Event()
    def interrupt(id, call):
        raise KeyboardInterrupt
    subagents = team([asks([])], client=ScriptedClient(scripted(reply(calls=[("delete", {})]), reply("done"))),
                     approve=interrupt, on_ask=lambda id, call: waiting.set())
    subagents.spawn("general", "Delete it.")
    assert waiting.wait(5)
    with pytest.raises(KeyboardInterrupt):
        subagents.ask_pending()
    assert subagents.wait("agent-1", timeout=5)["status"] == "completed"
    assert results(subagents.delivered[0]["messages"])["delete"]["error"]["type"] == "Rejected"


def test_wait_asks_the_childs_question_itself():
    asked, waiting = [], threading.Event()
    subagents = team([asks([])], client=ScriptedClient(scripted(reply(calls=[("delete", {})]), reply("done"))),
                     approve=lambda id, call: asked.append(id) or True, on_ask=lambda id, call: waiting.set())
    subagents.spawn("general", "Delete it.")
    assert waiting.wait(5) and asked == []
    assert subagents.wait("agent-1", timeout=5)["status"] == "completed"  # no inbox read in between
    assert asked == ["agent-1"]


def test_a_wait_ends_when_the_parents_run_is_cancelled_and_the_child_goes_on():
    release, cancel = threading.Event(), threading.Event()
    hold = Tool("hold", "Hold", {}, lambda: cancel.set() or release.wait(5) and "held")  # a person stops the parent
    subagents = team([hold], client=ScriptedClient(scripted(reply(calls=[("hold", {})]), reply("done"))))
    subagents.spawn("general", "T")
    began = time.monotonic()
    with cancellation(cancel):  # as the loop runs the parent's calls
        assert subagents.wait("agent-1", timeout=5) == {"id": "agent-1", "agent": "general", "status": "running"}
    assert time.monotonic() - began < 4
    release.set()
    assert subagents.wait("agent-1", timeout=5)["status"] == "completed"


def test_a_wait_of_a_cancelled_run_asks_no_one_about_the_childs_call():
    asked, waiting, cancel = [], threading.Event(), threading.Event()
    subagents = team([asks([])], client=ScriptedClient(scripted(reply(calls=[("delete", {})]), reply("done"))),
                     approve=lambda id, call: asked.append(id) or True, on_ask=lambda id, call: waiting.set())
    subagents.spawn("general", "Delete it.")
    assert waiting.wait(5)
    cancel.set()
    with cancellation(cancel):
        assert subagents.wait("agent-1", timeout=5)["status"] == "waiting" and asked == []
    assert subagents.wait("agent-1", timeout=5)["status"] == "completed" and asked == ["agent-1"]


def test_a_child_cancelled_while_it_is_being_asked_stops_at_once():
    asking, release = threading.Event(), threading.Event()
    def slow_person(id, call):
        asking.set()
        release.wait(5)
        return True
    subagents = team([asks([])], client=ScriptedClient(scripted(reply(calls=[("delete", {})]))),
                     approve=slow_person)
    subagents.spawn("general", "Delete it.")
    asker = threading.Thread(target=subagents.wait, args=("agent-1", 5))
    asker.start()
    assert asking.wait(5)
    started = time.monotonic()
    assert subagents.cancel("agent-1")["status"] == "cancelled" and time.monotonic() - started < 1
    release.set()
    asker.join(5)


@pytest.mark.parametrize("all_children", [False, True])
def test_cancellation_as_an_approval_arrives_prevents_the_tool(all_children):
    ran = []
    def approve(id, call):
        if all_children:
            subagents.cancel_all(wait=0)
        else:
            subagents.cancel(id)
        return True
    subagents = team([asks(ran)], client=ScriptedClient(scripted(reply(calls=[("delete", {})]))), approve=approve)
    subagents.spawn("general", "Delete it.")
    assert subagents.wait("agent-1", timeout=5)["status"] == "cancelled"
    assert ran == []
    assert results(subagents.delivered[0]["messages"])["delete"]["error"]["type"] == "Cancelled"


def test_a_request_hook_failure_keeps_the_childs_tool_history_and_usage():
    from agent import Hook
    class Broken(Hook):
        def before_request(self, request):
            if request.run.turns:
                raise RuntimeError("broken after tools")
            return request
    child = Agent(model="child", tools=[Tool("read", "Read", {}, lambda: "read")], hooks=[Broken()], compact_at=None)
    subagents = Subagents([Subagent("general", "d", child)], client=ScriptedClient(scripted(
        reply(calls=[("read", {})], usage={"prompt_tokens": 7}))))
    subagents.spawn("general", "Read.")
    assert subagents.wait("agent-1", timeout=5)["status"] == "failed"
    record = subagents.delivered[0]
    assert record["usage"] == [{"prompt_tokens": 7}]
    assert results(record["messages"])["read"] == "read"


def test_request_hooks_observe_the_childs_cancel_event_instead_of_the_parents():
    from agent import Hook
    from agent.tools.registry import cancellation
    seen = []
    class Observe(Hook):
        def before_request(self, request):
            seen.append(cancel_requested())
            return request
    child = Agent(model="child", hooks=[Observe()], compact_at=None)
    subagents = Subagents([Subagent("general", "d", child)], client=ScriptedClient(scripted(reply("done"))))
    parent_cancel = threading.Event()
    parent_cancel.set()
    with cancellation(parent_cancel):
        subagents.spawn("general", "Go.")
    assert subagents.wait("agent-1", timeout=5)["status"] == "completed" and seen == [False]


def test_cancelling_a_child_interrupts_its_request_hook():
    from agent import Cancelled, Hook
    started = threading.Event()
    class Wait(Hook):
        def before_request(self, request):
            started.set()
            deadline = time.monotonic() + 5
            while not cancel_requested() and time.monotonic() < deadline:
                time.sleep(0.01)
            if cancel_requested():
                raise Cancelled("cancelled in request hook")
            return request
    child = Agent(model="child", hooks=[Wait()], compact_at=None)
    subagents = Subagents([Subagent("general", "d", child)], client=ScriptedClient(scripted(reply("done"))))
    subagents.spawn("general", "Go.")
    assert started.wait(5)
    assert subagents.cancel("agent-1")["status"] == "cancelled"


# Not waiting: the parent checks a child, sends it a message and lists its children while they run.

def held(started, release, result="ok"):
    """A tool that says it started and returns `result` once released."""
    def hold():
        started.set()
        release.wait(5)
        return result
    return Tool("hold", "Hold", {}, hold)


def test_the_parent_has_six_tools():
    assert [tool.name for tool in team().tools()] == [
        "spawn_agent", "wait_agent", "check_agent", "send_agent", "list_agents", "cancel_agent"]


def test_check_returns_at_once_and_a_stopped_child_checked_is_not_reported_again():
    started, release, finished = threading.Event(), threading.Event(), threading.Event()
    subagents = team([held(started, release)], finished,
                     client=ScriptedClient(scripted(reply(calls=[("hold", {})]), reply("found it"))))
    subagents.spawn("general", "Read the receipts.")
    assert subagents.check("agent-1") == {"id": "agent-1", "agent": "general", "status": "running"}
    release.set()
    assert finished.wait(5)
    assert subagents.check("agent-1")["answer"] == "found it"
    assert subagents.finished() == [] and len(subagents.delivered) == 1


def test_a_child_whose_call_waits_for_approval_shows_as_waiting():
    waiting = threading.Event()
    subagents = team([asks([])], client=ScriptedClient(scripted(reply(calls=[("delete", {})]), reply("done"))),
                     approve=lambda id, call: True, on_ask=lambda id, call: waiting.set())
    subagents.spawn("general", "Delete it.")
    assert waiting.wait(5)
    assert subagents.check("agent-1")["status"] == "waiting"
    assert subagents.statuses() == [{"id": "agent-1", "agent": "general", "status": "waiting", "task": "Delete it."}]
    assert subagents.wait("agent-1", timeout=5)["status"] == "completed"  # waiting for it asks the question


def test_a_message_joins_the_childs_history_before_its_next_request_after_the_batch():
    started, release = threading.Event(), threading.Event()
    child = scripted(reply(calls=[("hold", {})]), reply("23.00 EUR, July 3."))
    subagents = team([held(started, release, "taxi 23.00")], client=ScriptedClient(child))
    subagents.spawn("general", "Read the taxi receipt.")
    assert started.wait(5)
    assert subagents.send("agent-1", "Give the date too.") == {"id": "agent-1", "status": "running", "queued": 1}
    release.set()
    assert subagents.wait("agent-1", timeout=5)["answer"] == "23.00 EUR, July 3."
    second = child.requests[1]
    assert [m["role"] for m in second[-3:]] == ["assistant", "tool", "user"]  # the batch is recorded whole first
    assert second[-1]["content"] == "Give the date too."
    stored = subagents.delivered[0]["messages"]
    assert [m["role"] for m in stored] == ["user", "assistant", "tool", "input", "assistant"]
    assert stored[3]["mode"] == "steering"


def test_a_message_sent_while_the_child_answers_gets_an_answer_of_its_own():
    answering, release = threading.Event(), threading.Event()
    replies = iter([reply("23.00 EUR."), reply("July 3.")])
    def respond(messages, **kwargs):
        if len(messages) == 1:  # the task's last request is in flight when the parent writes
            answering.set()
            release.wait(5)
        return next(replies)
    subagents = team(client=ScriptedClient(respond))
    subagents.spawn("general", "Read the taxi receipt.")
    assert answering.wait(5)
    subagents.send("agent-1", "And its date?")
    release.set()
    report = subagents.wait("agent-1", timeout=5)
    assert report["answer"] == "July 3." and "unread" not in report


def test_a_stopped_child_takes_no_message_and_one_its_run_never_read_is_reported():
    subagents = team(client=ScriptedClient(scripted(reply("done"))))
    subagents.spawn("general", "T")
    subagents.wait("agent-1", timeout=5)
    with pytest.raises(ValueError, match="agent-1 is completed and takes no more messages"):
        subagents.send("agent-1", "One more thing.")
    with pytest.raises(ValueError, match="nonempty"):
        subagents.send("agent-1", " ")
    # A child that reaches max_turns stops before a next request could carry the message.
    asking, release = threading.Event(), threading.Event()
    def respond(messages, **kwargs):
        asking.set()
        release.wait(5)
        return reply(calls=[("missing", {})])
    last = team(max_turns=1, client=ScriptedClient(respond))
    last.spawn("general", "T")
    assert asking.wait(5)
    last.send("agent-1", "Also the date.")
    release.set()
    report = last.wait("agent-1", timeout=5)
    assert report["status"] == "failed" and report["unread"] == ["Also the date."]


def test_list_shows_every_child_in_order_with_its_status_and_the_start_of_its_task():
    started, release = threading.Event(), threading.Event()
    subagents = team([held(started, release)], client=ScriptedClient(
        lambda messages, **kwargs: reply("done") if len(messages) > 1 else reply(calls=[("hold", {})])))
    subagents.spawn("general", "Read the hotel receipt.")
    subagents.spawn("general", "x" * 200)
    subagents.stop("agent-2")
    listed = subagents.statuses()
    assert [listed[0][key] for key in ("id", "status", "task")] == ["agent-1", "running", "Read the hotel receipt."]
    assert listed[1]["status"] in ("cancelling", "cancelled") and listed[1]["task"] == "x" * 120 + "..."
    release.set()
    subagents.close()


def test_a_message_the_loop_took_but_never_stored_is_reported_unread(monkeypatch):
    # A cancel that lands after the child's inputs() hands a message over and before the loop stores it: the
    # message reached no history, so the report lists it as unread rather than lose it.
    answering, release = threading.Event(), threading.Event()

    def respond(messages, **kwargs):
        answering.set()
        release.wait(5)
        return reply("23.00 EUR.")

    subagents = Subagents([Subagent("general", "d", Agent(model="child", tools=[]))], client=ScriptedClient(respond))
    handed = Subagents._inputs

    def racing(self, child):
        inner = handed(self, child)

        def inputs(phase):
            entries = inner(phase)
            if entries:
                child.cancel.set()
            return entries
        return inputs

    monkeypatch.setattr(Subagents, "_inputs", racing)
    subagents.spawn("general", "Read the taxi receipt.")
    assert answering.wait(5)
    assert subagents.send("agent-1", "Also give its date.")["queued"] == 1
    release.set()
    report = subagents.wait("agent-1", timeout=5)
    assert report["status"] == "completed" and report["unread"] == ["Also give its date."]
    assert [item["role"] for item in subagents.delivered[0]["messages"]] == ["user", "assistant"]


def test_the_notice_cleans_a_message_the_child_never_read(tmp_path):
    from agent.context.session import SQLiteSession

    asking, release = threading.Event(), threading.Event()

    def respond(messages, **kwargs):
        asking.set()
        release.wait(5)
        return reply("done")

    subagents = Subagents([Subagent("general", "d", Agent(model="c", tools=[]))], max_turns=1,
                          client=ScriptedClient(respond))
    subagents.spawn("general", "T")
    assert asking.wait(5)
    subagents.send("agent-1", json.loads('"fix \\ud800 this"'))  # escaped by the model's JSON arguments
    release.set()
    subagents._children["agent-1"].thread.join(5)
    [entry] = subagents.finished()
    assert "fix \ufffd this" in entry["content"]
    session = SQLiteSession(tmp_path / "parent.db")
    session.add_items([{"role": "user", "content": "go"}, entry])  # stores, where a lone surrogate would not
