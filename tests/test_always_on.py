"""Always-on agents: a schedule tick or an event wakes the agent, it runs one turn on its session, and sleeps again."""

from contextlib import closing
import json
import queue
import sqlite3
import threading

import pytest

from agent import Agent, JSONSession, ScriptedClient, SQLiteSession, Tool
from agent.ext.long_running.always_on import KEY, TICK, WAKE, AlwaysOn
from agent.ext.long_running.durable import DurableSession
from agent.ext.agents.subagents import NOTIFICATION, Subagent, Subagents
from agent.messages import notice

TASK = "Keep the July expense report up to date."


class Clock:
    """A clock the test moves by hand, so the schedule needs no real sleep."""

    def __init__(self, now=0.0):
        self.now = now

    def __call__(self):
        return self.now


def reply(content=None, calls=()):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = [{"id": f"c{i}", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
    return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}]})


def scripted(*replies):
    """A ScriptedClient's reply function that answers in turn and keeps each request's messages."""
    requests, replies = [], iter(replies)
    def respond(messages, **kwargs):
        requests.append(json.loads(json.dumps(messages)))
        return next(replies)
    respond.requests = requests
    return respond


def agent(respond, tools=(), **options):
    return Agent(model="offline", client=ScriptedClient(respond), tools=tools, compact_at=None, **options)


def wakes(session):
    """What each wake notice in the session records, in order."""
    return [(item[KEY]["run"], item[KEY]["source"]) for item in session.get_items() if KEY in item]


def test_a_schedule_tick_wakes_the_agent_for_one_turn():
    clock, respond = Clock(), scripted(reply("Nothing new yet."))
    runner = AlwaysOn(agent(respond), JSONSession(), TASK, every=60, clock=clock)
    assert runner.step() is None and runner.runs == []  # asleep until the first tick
    clock.now = 59.5
    assert runner.step() is None
    clock.now = 60
    record = runner.step()
    assert (record["run"], record["status"], record["answer"]) == (1, "completed", "Nothing new yet.")
    assert record["woke"] == [{"source": "schedule", "text": TICK, "at": 60}]
    # The first turn stores the task as the session's request, then the wake as a notice the model reads as user text.
    sent = respond.requests[0]
    assert sent[0] == {"role": "user", "content": TASK}
    assert sent[1] == {"role": "user", "content": f"{WAKE}schedule: {TICK}"}
    assert wakes(runner.session) == [(1, "schedule")]
    assert runner.step() is None  # the next tick is at 120


def test_ticks_missed_during_a_long_wait_are_not_stacked():
    clock, respond = Clock(), scripted(reply("One check."), reply("Next."))
    runner = AlwaysOn(agent(respond), JSONSession(), TASK, every=10, clock=clock)
    clock.now = 35  # three ticks were due: 10, 20 and 30
    assert [event["at"] for event in runner.step()["woke"]] == [10]
    assert runner.step() is None
    clock.now = 40  # the next one ahead of 35
    assert runner.step()["woke"][0]["at"] == 40


def test_an_event_during_a_run_waits_for_the_next_turn_and_waiting_events_join_one_turn():
    clock = Clock()
    runner = None
    def respond(messages, **kwargs):
        respond.requests.append(json.loads(json.dumps(messages)))
        if len(respond.requests) == 1:  # while the first turn runs, two more events arrive
            clock.now = 5
            runner.put("receipts", "A receipt arrived: Hotel Lumen, 412.00 EUR.")
            runner.put("receipts", "A receipt arrived: Rail Nord, 86.50 EUR.")
            return reply("Filed the taxi receipt.")
        return reply("Filed both receipts.")
    respond.requests = []
    runner = AlwaysOn(agent(respond), JSONSession(), TASK, clock=clock)
    runner.put("receipts", "A receipt arrived: Taxi, 23.00 EUR.")
    first = runner.step()
    assert [event["text"] for event in first["woke"]] == ["A receipt arrived: Taxi, 23.00 EUR."]
    assert "Hotel Lumen" not in json.dumps(respond.requests[0])  # it arrived after the run started
    assert [event.text for event in runner.pending()] == ["A receipt arrived: Hotel Lumen, 412.00 EUR.",
                                                         "A receipt arrived: Rail Nord, 86.50 EUR."]
    second = runner.step()
    assert len(second["woke"]) == 2 and len(respond.requests) == 2  # both answered in one turn, one request
    assert [m["content"] for m in respond.requests[1][-2:]] == [
        f"{WAKE}receipts: A receipt arrived: Hotel Lumen, 412.00 EUR.",
        f"{WAKE}receipts: A receipt arrived: Rail Nord, 86.50 EUR."]
    assert wakes(runner.session) == [(1, "receipts"), (2, "receipts"), (2, "receipts")]
    assert runner.step() is None and runner.pending() == []


def test_a_turn_takes_at_most_max_events_and_the_rest_are_due_at_once():
    respond = scripted(reply("a"), reply("b"))
    runner = AlwaysOn(agent(respond), JSONSession(), TASK, max_events=2)
    for n in range(3):
        runner.put("receipts", f"receipt {n}")
    assert [event["text"] for event in runner.step()["woke"]] == ["receipt 0", "receipt 1"]
    assert [event["text"] for event in runner.step()["woke"]] == ["receipt 2"]


def test_a_finished_child_wakes_the_idle_agent_and_its_report_comes_through_the_inbox():
    finished, release = threading.Event(), threading.Event()
    read = Tool("read_receipts", "Read", {}, lambda: release.wait(5) and "taxi 23.00, hotel 412.00, rail 86.50")
    reader = Agent(model="reader", tools=[read], compact_at=None, client=ScriptedClient(scripted(
        reply(calls=[("read_receipts", {})]), reply("3 receipts, 521.50 EUR."))))
    subagents = Subagents([Subagent("reader", "Reads receipts", reader)])
    parent = scripted(
        reply(calls=[("spawn_agent", {"agent": "reader", "task": "Read the July receipts."})]),
        reply("A reader is on the receipts."),
        reply("Added 521.50 EUR to the report."))
    runner = AlwaysOn(agent(parent, tools=subagents.tools(), inbox=subagents.finished), JSONSession(), TASK)
    subagents.on_finish = lambda record: (runner.put("child"), finished.set())  # no text: the inbox has the news
    runner.put("schedule", "Check for new receipts.")
    assert runner.step()["answer"] == "A reader is on the receipts."
    assert runner.step() is None  # idle while the child reads
    release.set()
    assert finished.wait(5)
    second = runner.step()
    assert second["woke"][0]["source"] == "child" and second["woke"][0]["text"] is None
    # The report is the request's news: the inbox's notice, stored before the run, and no wake notice of its own.
    last = parent.requests[-1][-1]
    assert last["content"].startswith(NOTIFICATION) and "521.50 EUR" in last["content"]
    assert wakes(runner.session) == [(1, "schedule")]
    assert second["answer"] == "Added 521.50 EUR to the report."
    subagents.close()


def test_a_child_whose_report_the_last_turn_read_wakes_nothing():
    release, finished = threading.Event(), threading.Event()
    hold = Tool("hold", "Hold", {}, lambda: release.wait(5) and "held")
    reader = Agent(model="reader", client=ScriptedClient(scripted(reply("done"))), compact_at=None)
    subagents = Subagents([Subagent("reader", "Reads receipts", reader)])
    parent = scripted(
        reply(calls=[("spawn_agent", {"agent": "reader", "task": "Read."}), ("hold", {})]),
        reply("Noted the report."))  # the report reached this request through the loop's inbox
    runner = AlwaysOn(agent(parent, tools=[*subagents.tools(), hold], inbox=subagents.finished), JSONSession(), TASK)
    subagents.on_finish = lambda record: (runner.put("child"), finished.set())
    runner.put("user", "Start the reader.")
    threading.Thread(target=lambda: finished.wait(5) and release.set()).start()
    assert runner.step()["status"] == "completed"
    assert parent.requests[-1][-1]["content"].startswith(NOTIFICATION)
    skipped = runner.step()  # busy when the child finished: the event waited, and there is nothing left to tell
    assert (skipped["status"], skipped["woke"][0]["source"]) == ("skipped", "child")
    assert len(parent.requests) == 2
    subagents.close()


def test_a_failed_turn_is_recorded_and_the_next_wake_resumes_the_session():
    def respond(messages, **kwargs):
        respond.calls += 1
        if respond.calls == 1:
            raise ConnectionError("network down")
        return reply("Back again.")
    respond.calls = 0
    runner = AlwaysOn(agent(respond), JSONSession(), TASK, max_turns=1)
    runner.put("receipts", "A receipt arrived.")
    failed = runner.step()
    assert failed["status"] == "failed" and "network down" in failed["error"]
    runner.put("schedule", "Check again.")
    assert runner.step()["answer"] == "Back again."
    roles = [item["role"] for item in runner.session.get_items()]
    assert roles == ["user", "notice", "notice", "assistant"]  # both wakes, then the one answer


def inbox_of(*entries):
    """An inbox that returns `entries` once, as a finished child's report comes."""
    waiting = list(entries)
    def inbox():
        taken, waiting[:] = waiting[:], []
        return taken
    return inbox


@pytest.mark.parametrize("lock", ["IMMEDIATE", "EXCLUSIVE"])  # the wake can read and not write, or not even read
def test_a_wake_the_session_cannot_store_leaves_its_events_and_the_inbox_news_for_the_next(tmp_path, lock):
    path = tmp_path / "report.sqlite"
    client, inbox = scripted(reply("Filed.")), inbox_of(notice("The reader is done."))
    with SQLiteSession(path) as session, closing(sqlite3.connect(path, isolation_level=None)) as other_program:
        session._connection.execute("PRAGMA busy_timeout = 0")  # no wait for the lock
        runner = AlwaysOn(agent(client, inbox=inbox), session, TASK)
        runner.put("webhook", "Receipt 0.")
        other_program.execute(f"BEGIN {lock}")
        assert "database is locked" in runner.step()["error"]
        other_program.execute("ROLLBACK")
        assert [event.text for event in runner.pending()] == ["Receipt 0."] and not runner.wait(0)
        runner.put("webhook", "Receipt 1.")
        assert runner.wait(0) and runner.step()["answer"] == "Filed."
        assert [item["content"] for item in session.get_items()] == [
            TASK, f"{WAKE}webhook: Receipt 0.", f"{WAKE}webhook: Receipt 1.", "The reader is done.", "Filed."]


def test_a_batch_the_session_refuses_costs_one_wake():
    # It would be refused every time: kept, it would stop every later wake.
    inbox = inbox_of({**notice("The reader is done."), "cost": float("nan")})
    runner = AlwaysOn(agent(scripted(reply("Filed.")), inbox=inbox), JSONSession(), TASK)
    runner.put("webhook", "Receipt 0.")
    assert runner.step()["error"].startswith("ValueError") and runner.pending() == []
    runner.put("webhook", "Receipt 1.")
    assert runner.step()["answer"] == "Filed." and wakes(runner.session) == [(2, "webhook")]


@pytest.fixture(params=["json", "sqlite", "durable"])
def session(request, tmp_path):
    """Each kind of session, opened by the test's thread."""
    if request.param == "json":
        yield JSONSession()
    else:
        kind = SQLiteSession if request.param == "sqlite" else DurableSession
        with kind(tmp_path / "report.sqlite") as stored:
            yield stored


def test_serve_runs_on_its_own_thread_until_stop(session):
    done = threading.Event()
    runner = AlwaysOn(agent(scripted(reply("Filed."))), session, TASK, on_run=lambda record: done.set())
    thread = threading.Thread(target=runner.serve, daemon=True)
    thread.start()
    runner.put("receipts", "A receipt arrived.")
    assert done.wait(5) and runner.runs[0]["answer"] == "Filed."
    assert runner.status == "idle"
    assert runner.stop() == []
    thread.join(5)
    assert not thread.is_alive() and runner.status == "stopped"
    runner.put("receipts", "Too late.")
    assert runner.step() is None and runner.wait(0) is False  # no run starts after stop()


def test_an_event_cut_inside_an_emoji_still_wakes_the_agent(session):
    runner = AlwaysOn(agent(scripted(reply("Filed."))), session, TASK)
    runner.put("webhook", json.loads('"Paid \\ud83d"'))  # a sender cut its text between the emoji's two escapes
    assert runner.step()["answer"] == "Filed."
    assert session.get_items()[1]["content"] == f"{WAKE}webhook: Paid \ufffd"


def reporter(session, *replies, **options):
    """A runner whose first run asks to send the report, which needs approval, and the list of what was sent."""
    sent = []
    send = Tool("send_report", "Send the report.", {}, lambda: sent.append("July") or "sent", needs_approval=True)
    respond = scripted(reply(calls=[("send_report", {})]), reply("The report is sent."), *replies)
    runner = AlwaysOn(agent(respond, tools=[send]), session, TASK, approve=session.approve, **options)
    runner.put("user", "Send the July report.")
    return runner, sent


def test_an_approval_given_on_another_thread_lets_the_runner_finish_the_call(tmp_path):
    # The person answers in the app's thread while the runner's sleeps, and an event without text wakes it.
    records = queue.Queue()
    with DurableSession(tmp_path / "report.sqlite") as session:
        runner, sent = reporter(session, on_run=records.put)
        thread = threading.Thread(target=runner.serve, daemon=True)
        thread.start()
        assert records.get(timeout=5)["error"].startswith("Paused") and sent == []
        session.resolve(session.pending_approvals[0]["id"], True, "Ada")
        runner.put("approval")
        assert records.get(timeout=5)["finished"].content == "The report is sent." and sent == ["July"]
        runner.stop()
        thread.join(5)


def test_events_behind_a_call_that_waits_for_approval_start_one_wake_until_the_next_event(tmp_path):
    with DurableSession(tmp_path / "report.sqlite") as session:
        runner, sent = reporter(session, reply("Filed two."), reply("Filed the third."), max_events=2)
        assert runner.step()["error"].startswith("Paused")
        for n in range(3):
            runner.put("webhook", f"Receipt {n}.")
        assert runner.wait(0) and runner.step()["error"].startswith("Paused")
        # None is lost, and none starts a wake that would only fail again, the one over max_events included.
        assert [event.text for event in runner.pending()] == ["Receipt 0.", "Receipt 1.", "Receipt 2."]
        assert not runner.wait(0)
        session.resolve(session.pending_approvals[0]["id"], True, "Ada")
        runner.put("approval")
        assert runner.wait(0)
        record = runner.step()
        assert record["finished"].content == "The report is sent." and sent == ["July"]
        assert [event["text"] for event in record["woke"]] == ["Receipt 0.", "Receipt 1."]
        assert runner.wait(0) and runner.step()["answer"] == "Filed the third."  # the rest are due at once again


def test_an_event_that_arrives_during_a_blocked_wake_starts_the_next(tmp_path):
    with DurableSession(tmp_path / "report.sqlite") as session:
        runner, _ = reporter(session)
        assert runner.step()["error"].startswith("Paused")
        resume = runner.agent.resume
        def resume_as_one_arrives(*args, **options):
            runner.put("webhook", "Receipt 1.")
            return resume(*args, **options)
        runner.agent.resume = resume_as_one_arrives
        runner.put("webhook", "Receipt 0.")
        assert runner.step()["error"].startswith("Paused")
        assert [event.text for event in runner.pending()] == ["Receipt 0.", "Receipt 1."] and runner.wait(0)


def test_ticks_do_not_stack_while_a_call_waits_for_approval(tmp_path):
    clock = Clock()
    with DurableSession(tmp_path / "report.sqlite") as session:
        runner, _ = reporter(session, every=10, clock=clock)
        assert runner.step()["error"].startswith("Paused")
        for clock.now in (10, 20, 30):
            assert runner.wait(0) and runner.step()["error"].startswith("Paused")
            assert not runner.wait(0)
        assert [(event.source, event.at) for event in runner.pending()] == [("schedule", 10)]


def test_stop_with_cancel_stops_the_run_in_progress():
    started, release = threading.Event(), threading.Event()
    def slow():
        started.set()
        release.wait(5)
        return "read"
    respond = scripted(reply(calls=[("slow", {})]), reply("never sent"))
    runner = AlwaysOn(agent(respond, tools=[Tool("slow", "Slow", {}, slow)]), JSONSession(), TASK)
    runner.put("receipts", "A receipt arrived.")
    records = []
    thread = threading.Thread(target=lambda: records.append(runner.step()))
    thread.start()
    assert started.wait(5) and runner.status == "running"
    runner.stop(cancel=True)
    release.set()
    thread.join(5)
    assert records[0]["status"] == "cancelled" and len(respond.requests) == 1


def test_wait_returns_when_an_event_arrives_and_gives_up_at_its_timeout():
    runner = AlwaysOn(agent(scripted()), JSONSession(), TASK)
    assert runner.wait(0.01) is False
    threading.Timer(0.01, runner.put, ("receipts", "A receipt arrived.")).start()
    assert runner.wait(5) is True


@pytest.mark.parametrize("options, message", [
    ({"task": " "}, "task must be"), ({"every": 0}, "every must be"), ({"every": float("inf")}, "every must be"),
    ({"max_events": 0}, "max_events"), ({"cancel": threading.Event()}, "sets cancel"),
])
def test_options_that_would_fail_silently_are_refused(options, message):
    arguments = {"task": TASK, **options}
    with pytest.raises(ValueError, match=message):
        AlwaysOn(agent(scripted()), JSONSession(), **arguments)


def test_a_durable_session_with_an_unfinished_batch_is_finished_first(tmp_path):
    with DurableSession(tmp_path / "report.sqlite") as session:
        session.submit("july", TASK)
        call = {"id": "c", "type": "function", "function": {"name": "file", "arguments": "{}"}}
        session.begin({"role": "assistant", "content": None, "tool_calls": [call]}, [])
        with pytest.raises(ValueError, match="unfinished tool batch"):
            AlwaysOn(agent(scripted()), session, TASK)


def test_a_batch_a_turn_left_unfinished_is_finished_before_the_next_wake_is_stored(tmp_path):
    # A turn can leave its batch unfinished after the runner started, as one paused for approval does. The next wake
    # finishes it before it stores its notice; while it cannot, the wake's events wait rather than being lost.
    ran = []
    file = Tool("file", "File the receipt.", {"type": "object", "properties": {}}, lambda: ran.append("file") or "filed")
    respond = scripted(reply("The receipt is filed."), reply("Filed, and the report is current."))
    with DurableSession(tmp_path / "report.sqlite") as session:
        runner = AlwaysOn(agent(respond, tools=[file]), session, TASK)
        session.submit("july", TASK)
        call = {"id": "c", "type": "function", "function": {"name": "file", "arguments": "{}"}}
        session.begin({"role": "assistant", "content": None, "tool_calls": [call]}, [file.definition()])
        broken = runner.agent.resume
        runner.agent.resume = lambda *args, **kwargs: (_ for _ in ()).throw(RuntimeError("still waiting"))
        runner.put("webhook", "A taxi receipt arrived.")
        first = runner.step()
        assert first["status"] == "failed" and [e.source for e in runner.pending()] == ["webhook"]
        runner.agent.resume = broken
        second = runner.step()
        assert second["status"] == "completed" and ran == ["file"] and runner.pending() == []
        assert session.pending() is None and wakes(session) == [(2, "webhook")]
