"""Swarm: one task template over a list of items, one child per item, joined into one table in item order."""

import json
import threading
import time

import pytest

from agent import Agent, Tool, ToolRegistry
from agent.errors import APIConnectionError, Cancelled
from agent.ext.agents.subagents import Subagent, Subagents
from agent.ext.agents.swarm import MAX_ITEMS, Swarm
from agent.model.client import ScriptedClient
from agent.tools.registry import DEFAULT_MAX_RESULT_BYTES, cancel_requested


def reply(content=None, calls=()):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = [{"id": f"c{i}-{name}", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
    return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}]})


def task_of(messages):
    """The child's task: the first user message, since the children have no system prompt."""
    return next(message["content"] for message in messages if message["role"] == "user")


def workers(respond, child_tools=(), **options):
    """Subagents with one "worker", whose model is `respond(messages)`."""
    child = Agent(model="child", tools=child_tools, compact_at=None)
    return Subagents([Subagent("worker", "Works on one item", child)], client=ScriptedClient(respond), **options)


def until_cancelled(started=lambda: None):
    """A child tool that runs until the child is cancelled."""
    def hold():
        started()
        while not cancel_requested():
            time.sleep(0.01)
        return "stopped"
    return Tool("hold", "Hold", {}, hold)


def call(arguments):
    return {"id": "s1", "type": "function", "function": {"name": "run_swarm", "arguments": json.dumps(arguments)}}


def test_at_most_max_running_children_run_at_once():
    lock, running, peak = threading.Lock(), [0], [0]
    meet = threading.Barrier(2, timeout=5)  # lets a child through only while another runs beside it

    def respond(messages, **kwargs):
        if messages[-1]["role"] == "tool":
            return reply(f"done: {task_of(messages)}")
        with lock:
            running[0] += 1
            peak[0] = max(peak[0], running[0])
        return reply(calls=[("meet", {})])

    def on_finish(record):
        with lock:
            running[0] -= 1

    subagents = workers(respond, [Tool("meet", "Meet", {}, lambda: meet.wait() is not None and "met")],
                        max_running=2, on_finish=on_finish)
    table = Swarm(subagents).run("worker", "Do {item}", list("abcdef"))
    assert table.splitlines() == [f"[{n}] {item}: done: Do {item}" for n, item in enumerate("abcdef", 1)]
    assert peak[0] == 2  # two at once, as the barrier needs, and never three


def test_the_swarm_shares_max_running_with_the_parents_own_children():
    release, lock, running, peak = threading.Event(), threading.Lock(), [0], [0]

    def respond(messages, **kwargs):
        if messages[-1]["role"] == "tool":
            return reply("background done")
        with lock:
            running[0] += 1
            peak[0] = max(peak[0], running[0])
        return reply(calls=[("wait_here", {})]) if task_of(messages) == "background" else reply("A")

    def on_finish(record):
        with lock:
            running[0] -= 1

    subagents = workers(respond, [Tool("wait_here", "Wait", {}, lambda: release.wait(5) and "ok")],
                        max_running=1, on_finish=on_finish)
    subagents.spawn("worker", "background")  # holds the only slot until released
    threading.Timer(0.2, release.set).start()
    assert Swarm(subagents).run("worker", "Do {item}", ["a"]) == "[1] a: A"
    assert peak[0] == 1
    [notice] = subagents.finished()  # the parent's own child is still reported to it as usual
    assert '"answer": "background done"' in notice["content"]


def test_rows_keep_item_order_when_children_finish_out_of_order():
    finished = []
    done = {item: threading.Event() for item in "abc"}

    def respond(messages, **kwargs):
        item = task_of(messages)[-1]
        after = {"a": "b", "b": "c"}.get(item)  # c answers first, then b, then a
        if after is not None:
            assert done[after].wait(5)
        return reply(item.upper())

    def on_finish(record):
        finished.append(record["task"])
        done[record["task"][-1]].set()

    subagents = workers(respond, max_running=3, on_finish=on_finish)
    assert Swarm(subagents).run("worker", "Name {item}", list("abc")) == "[1] a: A\n[2] b: B\n[3] c: C"
    assert finished == ["Name c", "Name b", "Name a"]


def test_a_failing_child_is_one_error_row_and_the_others_complete():
    def respond(messages, **kwargs):
        if task_of(messages) == "Total hardware":
            raise APIConnectionError("the receipts could not be read")
        return reply(f"{task_of(messages)}: ok")

    subagents = workers(respond)
    table = Swarm(subagents).run("worker", "Total {item}", ["travel", "hardware", "meals"])
    assert table.splitlines() == [
        "[1] travel: Total travel: ok",
        "[2] hardware: error: APIConnectionError: the receipts could not be read",
        "[3] meals: Total meals: ok"]
    assert [record["status"] for record in subagents.delivered].count("completed") == 2


def test_a_timeout_cancels_the_children_still_running_and_starts_no_more():
    def respond(messages, **kwargs):
        if messages[-1]["role"] == "tool":
            return reply("too late")
        return reply("A") if task_of(messages) == "Do a" else reply(calls=[("hold", {})])

    subagents = workers(respond, [until_cancelled()], max_running=1)
    table = Swarm(subagents, timeout=1).run("worker", "Do {item}", list("abc"))
    assert table == "[1] a: A\n[2] b: error: timed out\n[3] c: error: timed out"
    assert [(record["task"], record["status"]) for record in subagents.delivered] == [
        ("Do a", "completed"), ("Do b", "cancelled")]  # c never started
    assert subagents.running() == [] and subagents.finished() == []


@pytest.mark.parametrize("arguments, message", [
    ({"agent": "worker", "task": "Total the receipts", "items": ["a"]}, "{item} exactly once"),
    ({"agent": "worker", "task": "{item} and {item}", "items": ["a"]}, "it has 2"),
    ({"agent": "worker", "task": "Do {item}", "items": []}, "1 to 3 strings"),
    ({"agent": "worker", "task": "Do {item}", "items": list("abcd")}, "1 to 3 strings"),
    ({"agent": "worker", "task": "Do {item}", "items": "abc"}, "1 to 3 strings"),
    ({"agent": "worker", "task": "Do {item}", "items": ["a", " "]}, "item 2 must be a nonempty string"),
    ({"agent": "worker", "task": "Do {item}", "items": ["a", 3]}, "item 2 must be a nonempty string"),
    ({"agent": "worker", "task": "Do {item}", "items": ["x" * 201]}, "at most 200 characters"),
    ({"agent": "worker", "task": "Do {item}", "items": ["a", "b", "a"]}, "'a' appears more than once"),
    ({"agent": "boss", "task": "Do {item}", "items": ["a"]}, "unknown subagent: boss"),
])
def test_an_invalid_template_or_invalid_items_are_refused_as_feedback(arguments, message):
    requests = []
    subagents = workers(lambda messages, **kwargs: requests.append(1) or reply("ran"))
    content = ToolRegistry(Swarm(subagents, max_items=3).tools()).execute(call(arguments))["content"]
    error = json.loads(content)["error"]
    assert error["type"] == "ValueError" and message in error["message"]
    assert requests == [] and subagents.unreported() == []  # no child started


def test_cancelling_the_parent_run_cancels_every_child():
    cancel, lock, entered = threading.Event(), threading.Lock(), [0]

    def started():
        with lock:
            entered[0] += 1
            if entered[0] == 2:  # both slots are busy: cancel the parent's run
                cancel.set()

    subagents = workers(lambda messages, **kwargs: reply(calls=[("hold", {})]), [until_cancelled(started)],
                        max_running=2)
    swarm = Swarm(subagents)
    parent = iter([reply(calls=[("run_swarm", {"agent": "worker", "task": "Do {item}", "items": list("abc")})]),
                   reply("Never sent.")])
    agent = Agent(model="parent", tools=swarm.tools(), inbox=subagents.finished)
    with pytest.raises(Cancelled) as stopped:
        agent.run("Go.", client=ScriptedClient(lambda messages, **kwargs: next(parent)), cancel=cancel)
    tool = stopped.value.run.messages[-1]
    assert tool["role"] == "tool"  # the table is kept in the run's history
    assert tool["content"] == "[1] a: error: cancelled\n[2] b: error: cancelled\n[3] c: error: cancelled"
    assert [record["status"] for record in subagents.delivered] == ["cancelled", "cancelled"]  # c never started
    assert subagents.running() == []


def test_the_table_fits_the_result_budget_with_a_row_for_every_item():
    def respond(messages, **kwargs):
        answer = "x" * 50_000
        return reply("\ud800" + answer if task_of(messages) == "Do item 1" else answer)

    items = [f"item {n}" for n in range(1, 25)]
    content = ToolRegistry(Swarm(workers(respond)).tools()).execute(
        call({"agent": "worker", "task": "Do {item}", "items": items}))["content"]
    assert len(content.encode()) <= DEFAULT_MAX_RESULT_BYTES
    assert content.count("bytes omitted") == 24  # each row was cut on its own; the registry cut nothing
    assert all(f"[{n}] item {n}: x" in content for n in range(2, 25))
    assert content.startswith("[1] item 1: �x")  # a lone surrogate cannot spoil the table


def test_each_child_is_reported_once_in_the_table_and_never_as_a_notice():
    subagents = workers(lambda messages, **kwargs: reply(f"{task_of(messages)} done"))
    requests = []
    parent = iter([reply(calls=[("run_swarm", {"agent": "worker", "task": "Do {item}", "items": ["a", "b"]})]),
                   reply("Both are done.")])

    def respond(messages, **kwargs):
        requests.append(json.loads(json.dumps(messages)))
        return next(parent)

    agent = Agent(model="parent", tools=Swarm(subagents).tools(), inbox=subagents.finished)
    result = agent.run("Go.", client=ScriptedClient(respond))
    assert [message["role"] for message in result.messages] == ["user", "assistant", "tool", "assistant"]
    assert requests[1][-1] == {"role": "tool", "tool_call_id": "c0-run_swarm",
                               "content": "[1] a: Do a done\n[2] b: Do b done"}  # no notice follows the table
    assert len(subagents.delivered) == 2 and subagents.finished() == []


def test_a_childs_call_is_approved_from_the_parents_thread_while_the_swarm_waits():
    asked = []

    def approve(id, call):
        asked.append((id, threading.current_thread()))
        return True

    def respond(messages, **kwargs):
        if messages[-1]["role"] == "tool":
            return reply(messages[-1]["content"])
        return reply(calls=[("pay", {})])

    subagents = workers(respond, [Tool("pay", "Pay", {}, lambda: "paid", needs_approval=True)], approve=approve)
    assert Swarm(subagents).run("worker", "Pay {item}", ["a", "b"]) == "[1] a: paid\n[2] b: paid"
    assert sorted(id for id, _ in asked) == ["agent-1", "agent-2"]
    assert all(thread is threading.current_thread() for _, thread in asked)


def test_a_child_that_could_start_a_swarm_is_refused():
    lead = Agent(model="child", tools=Swarm(workers(lambda messages, **kwargs: reply("x"))).tools())
    with pytest.raises(ValueError, match="cannot start swarms"):
        Swarm(Subagents([Subagent("lead", "Leads a swarm", lead)]))


@pytest.mark.parametrize("option", [{"max_items": 0}, {"max_items": MAX_ITEMS + 1}, {"timeout": 0},
                                    {"timeout": float("inf")}])
def test_settings_that_would_refuse_or_time_out_every_call_are_refused(option):
    with pytest.raises(ValueError):
        Swarm(workers(lambda messages, **kwargs: reply("x")), **option)


@pytest.mark.parametrize("failure", [RuntimeError("the prompt failed"), KeyboardInterrupt()])
def test_an_answer_a_child_finished_before_the_swarm_was_interrupted_reaches_the_parent_as_a_notice(failure):
    # Child "a" completes; child "b" asks for approval, and asking raises. No row is built, so neither child is
    # reported by the swarm: finished() brings a's answer, once, and b's stop.
    def respond(messages, **_):
        if task_of(messages) == "Do a":
            return reply("A done")
        return reply("B done") if messages[-1]["role"] == "tool" else reply(calls=[("pay", {})])
    def approve(child, call):
        time.sleep(0.3)  # child a has completed by now
        raise failure
    subagents = workers(respond, [Tool("pay", "Pay", {}, lambda: "paid", needs_approval=True)], approve=approve)
    with pytest.raises(type(failure)):
        Swarm(subagents).run("worker", "Do {item}", ["a", "b"])
    deadline = time.monotonic() + 5
    while subagents.running() and time.monotonic() < deadline:
        time.sleep(0.02)
    notices = subagents.finished()
    assert len(notices) == 2 and any("A done" in notice["content"] for notice in notices)
    assert subagents.finished() == []

