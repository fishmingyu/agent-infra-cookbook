import threading

import pytest

from agent import Agent, ScriptedClient, Tool
from agent.errors import APIConnectionError
from agent.ext.runs import BackgroundRuns
from examples._offline import as_stream, sequence_chat

EMPTY = {"type": "object", "properties": {}}


def scripted(steps, asked=None):
    replies = sequence_chat(steps)

    def respond(**kwargs):
        if asked is not None:
            asked.append(len(kwargs["messages"]))
        return replies(**kwargs)
    return ScriptedClient(respond, stream=as_stream(respond))


def agent(tools, steps, asked=None):
    return Agent(model="offline", tools=tools, compact_at=None, client=scripted(steps, asked))


def test_a_run_is_answered_with_its_id_and_saves_each_step_numbered(tmp_path):
    read = Tool("read_logs", "Read", EMPTY, lambda: "2,000 lines")
    runs = BackgroundRuns(agent([read], [[("read_logs", {})], "Done."]), tmp_path / "runs.db")
    run = runs.start("Check the logs.")
    assert runs.wait(run, 5) == "done"
    assert runs.events(run) == [
        {"n": 1, "type": "tool_call", "tool": "read_logs", "arguments": "{}"},
        {"n": 2, "type": "tool_result", "tool": "read_logs", "content": "2,000 lines"},
        {"n": 3, "type": "answer", "text": "Done."},
        {"n": 4, "type": "ended", "state": "done"},
    ]


def test_a_reader_reads_on_from_the_last_event_it_saw_and_gets_the_same_events_each_time(tmp_path):
    read = Tool("read_logs", "Read", EMPTY, lambda: "lines")
    runs = BackgroundRuns(agent([read], [[("read_logs", {})], "Done."]), tmp_path / "runs.db")
    run = runs.start("Check the logs.")
    runs.wait(run, 5)
    # Another store on the same file stands for a reader that left and came back.
    reader = BackgroundRuns(agent([], []), tmp_path / "runs.db")
    later = reader.events(run, after=2)
    assert [event["n"] for event in later] == [3, 4] and reader.events(run, after=2) == later
    assert reader.events(run, after=4) == [] and reader.state(run) == "done"


def test_a_cancel_lets_the_step_under_way_finish_and_stops_the_run_before_its_next_request(tmp_path):
    working, let_go, asked = threading.Event(), threading.Event(), []
    slow = Tool("write_summary", "Write", EMPTY, lambda: working.set() or let_go.wait(5) and "written")
    runs = BackgroundRuns(agent([slow], [[("write_summary", {})], "Never asked for."], asked), tmp_path / "runs.db")
    run = runs.start("Summarize.")
    assert working.wait(5)
    assert runs.cancel(run) and runs.state(run) == "cancelling"
    let_go.set()
    assert runs.wait(run, 5) == "cancelled"
    assert [(event["type"], event.get("tool") or event.get("state")) for event in runs.events(run)] == [
        ("tool_call", "write_summary"), ("tool_result", "write_summary"), ("ended", "cancelled")]
    assert len(asked) == 1  # the reply after the tool result was never requested
    assert not runs.cancel(run)  # an ended run is not asked again


def test_a_failed_run_says_why_in_its_last_event(tmp_path):
    def broken(**kwargs):
        raise APIConnectionError("no route")
    failing = Agent(model="offline", tools=[], compact_at=None, client=ScriptedClient(broken, stream=broken))
    runs = BackgroundRuns(failing, tmp_path / "runs.db")
    run = runs.start("Hello.")
    assert runs.wait(run, 5) == "failed"
    assert runs.events(run) == [{"n": 1, "type": "ended", "state": "failed", "error": "APIConnectionError: no route"}]


def test_a_run_of_another_process_cannot_be_cancelled_here_and_an_unknown_id_is_refused(tmp_path):
    read = Tool("read_logs", "Read", EMPTY, lambda: "lines")
    runs = BackgroundRuns(agent([read], [[("read_logs", {})], "Done."]), tmp_path / "runs.db")
    run = runs.start("Check.")
    runs.wait(run, 5)
    assert not BackgroundRuns(agent([], []), tmp_path / "runs.db").cancel(run)
    with pytest.raises(ValueError, match="no run"):
        runs.events("missing")
    with pytest.raises(ValueError, match="own cancel event"):
        runs.start("Check.", cancel=threading.Event())
