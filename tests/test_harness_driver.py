"""The harness driver: one process per turn, its events, its session id, an interrupt, and a log that survives."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import selectors
import shlex
import signal
import subprocess
import sys
import threading
import time

import pytest

from agent.ext.orchestration import harness as driver
from agent.ext.orchestration.harness import (Antigravity, ClaudeCode, Codex, Cookbook, Event, Scripted, Turn, Worker,
                                             drive, read_turns)
from examples._offline import session_chat
from test_cli import streamed

pytestmark = pytest.mark.skipif(not driver.AVAILABLE, reason="driving a harness needs process groups")

ROOT = Path(__file__).resolve().parent.parent
# Events in the shapes codex-cli 0.171.0 printed on 2026-12-04.
STARTED = {"type": "thread.started", "thread_id": "$session"}
COMPLETED = {"type": "turn.completed", "usage": {"input_tokens": 25293, "cached_input_tokens": 15232,
                                                 "output_tokens": 5}}
SLEEP = {"type": "item.started", "item": {"id": "item_1", "type": "command_execution",
                                          "command": "/bin/zsh -lc 'sleep 60'", "status": "in_progress"}}


def says(text):
    return {"type": "item.completed", "item": {"id": "item_0", "type": "agent_message", "text": text}}


def scripted(tmp_path, *turns, like=None):
    """A scripted harness that plays `turns`, and the directory it works in."""
    (tmp_path / "script.json").write_text(json.dumps({"turns": turns}), encoding="utf-8")
    (tmp_path / "repo").mkdir(exist_ok=True)
    return Scripted(tmp_path / "script.json", tmp_path / "home", like=like), tmp_path / "repo"


class Shell:
    """A harness that is one shell command printing Codex's events, for what the scripted harness cannot act out."""

    name = "shell"

    def __init__(self, command):
        self.command = command

    def argv(self, resume=None):
        return ["/bin/sh", "-c", self.command]

    def parse(self, event):
        return Codex().parse(event)


def gone(pid, wait=5.0):
    """Whether nothing runs as process `pid`, waiting a little. A process that ended and is not collected yet does
    not run: an orphan stays that way until the system collects it."""
    deadline = time.monotonic() + wait
    while True:
        state = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
        if not state or state.startswith("Z"):
            return True
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.02)


def recovered(worker, wait=5.0):
    """What recover() returns once the system has collected what was left of the old process group.

    Where nothing collects orphaned processes, as in some containers, what ended stays listed and the turn stays
    unknown, as it should: a test that needs the collecting is skipped there.
    """
    deadline = time.monotonic() + wait
    while (turn := worker.recover()) is not None and turn.status == "unknown" and time.monotonic() < deadline:
        time.sleep(0.02)
    if turn is not None and turn.status == "unknown" and turn.pid is not None:
        listed = subprocess.run(["ps", "-eo", "pgid=,stat="], capture_output=True, text=True).stdout.split("\n")
        states = [line.split()[1] for line in listed if line.split()[:1] == [str(turn.pid)]]
        if states and all(state.startswith("Z") for state in states):
            pytest.skip("nothing collects orphaned processes here, so the old group stays listed")
    return turn


@pytest.fixture(params=["seen", "collected"])
def exit_is(request, monkeypatch):
    """The two ways the driver learns that the harness ended: it sees the exit and collects the harness later, or,
    where os.waitid is missing (macOS before Python 3.13), only collecting it tells."""
    if request.param == "collected":
        monkeypatch.delattr(os, "waitid", raising=False)
    elif not hasattr(os, "waitid"):
        pytest.skip("this Python has no os.waitid")
    return request.param


@pytest.fixture
def ends_read(monkeypatch):
    """When the driver read the end of a harness's output: for a harness that closes only its output, the moment
    the driver knows that it has ended."""
    times, read = [], os.read

    def watch(fd, size):
        data = read(fd, size)
        if not data and size == driver.CHUNK:  # the driver's own reads, not those of subprocess
            times.append(time.monotonic())
        return data

    monkeypatch.setattr(os, "read", watch)
    return times


@pytest.fixture
def started(monkeypatch):
    """The process objects made during the test, the harness's first. While an object's returncode is None,
    subprocess asks the system about its process id on its own, as when the object is released."""
    made = []

    class Kept(subprocess.Popen):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            made.append(self)

    monkeypatch.setattr(subprocess, "Popen", Kept)
    return made


class EndsWhenAsked(threading.Event):
    """A cancel event for a scripted harness that waits for `go on`. Once it is set, the driver's next question
    about it lets the harness go on and is answered only when that process has ended: the harness ends on its own
    after the driver found a reason to stop it and before the stop."""

    def __init__(self, home, log):
        super().__init__()
        self.home, self.log = home, log

    def is_set(self):
        if super().is_set() and not (self.home / "go on").exists():
            (self.home / "go on").touch()
            assert gone(read_turns(self.log)[0].pid)  # ended, and not collected
        return super().is_set()


class FailingLog:
    """A log file that refuses a write when `refuses(data)` says so and, once it has refused one, to be closed.

    Of a write it refuses it takes the first `part` bytes, as a disk that fills up in the middle of one does.
    """

    def __init__(self, file, refuses, part):
        self.file, self.refuses, self.part, self.refused = file, refuses, part, 0

    def write(self, data):
        if self.refuses(data):
            self.refused += 1
            self.file.write(data[:self.part])
            raise OSError(28, f"No space left on device, write {self.refused}")
        return self.file.write(data)

    def close(self):
        self.file.close()
        if self.refused:
            raise OSError(28, "No space left on device, at the close")

    def __getattr__(self, name):
        return getattr(self.file, name)


@pytest.fixture
def unwritable(monkeypatch):
    """Make the driver's log refuse the writes that the function given says to refuse."""
    def refuse(refuses, part=0):
        monkeypatch.setattr(driver, "open", lambda path, mode: FailingLog(open(path, mode), refuses, part),
                            raising=False)
    return refuse


FAILED = {"type": "turn.failed", "error": {"message": "stream disconnected"}}
RENAMED = {"type": "thread.started", "thread_id": "s2"}
# For a test whose harness must end on SIGINT, the first signal of a stop, or that sends this program a Ctrl+C.
interruptible = pytest.mark.skipif(signal.getsignal(signal.SIGINT) is not signal.default_int_handler,
                                   reason="Ctrl+C is ignored here, as under a shell's &")
# How a shell harness runs on until it is stopped, half a minute at most. With the trap set first and only short
# sleeps to wait for, it ends on SIGINT whenever the signal comes; with no trap, a shell that gets the signal just as
# a sleep ends can take it as handled and run on (seen here in 2 of 25 runs).
TRAP, RUN_ON = "trap 'exit 1' INT; ", "i=0; while [ $i -lt 600 ]; do sleep 0.05; i=$((i+1)); done"
# A shell job that outlives its harness until the file `stop` appears, half a minute at most.
LEFT = "(i=0; while [ ! -e stop ] && [ $i -lt 600 ]; do sleep 0.05; i=$((i+1)); done) &"


def ctrl_c():
    """What a Ctrl+C at the terminal does to this program."""
    os.kill(os.getpid(), signal.SIGINT)


def test_a_turn_reads_the_events_keeps_the_session_id_and_returns_the_last_message_as_the_answer(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, {"type": "turn.started"}, says("Reading report.py."),
                                        {"type": "item.started", "item": {"type": "command_execution",
                                                                          "command": "pytest -q"}},
                                        says("Added: $prompt"), COMPLETED])
    events = []
    turn = drive(harness, "the travel total", cwd=repo, on_event=events.append)
    assert [(event.kind, event.text) for event in events] == [
        ("session", "session-1"), ("other", ""), ("message", "Reading report.py."), ("tool", "pytest -q"),
        ("message", "Added: the travel total"), ("done", "")]
    assert events[1].raw == {"type": "turn.started"}
    assert turn == Turn("completed", "session-1", "Added: the travel total", None, 0, COMPLETED["usage"], turn.pid)
    assert gone(turn.pid)


def test_a_resumed_turn_goes_to_the_same_session_in_a_new_process(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED], [STARTED, says("second"), COMPLETED])
    first = drive(harness, "Add the travel total.", cwd=repo)
    second = drive(harness, "Now run the tests.", cwd=repo, resume=first.session_id, log=tmp_path / "log.jsonl")
    assert (first.answer, second.answer, second.session_id) == ("first", "second", "session-1")
    assert first.pid != second.pid
    # The id it reports is the one resumed, not a new one: the log has no session record for it.
    assert [json.loads(line)["record"] for line in (tmp_path / "log.jsonl").read_text().splitlines()] == [
        "launch", "started", "event", "event", "event", "end"]
    assert json.loads((tmp_path / "home" / "session-1.json").read_text())["prompts"] == [
        "Add the travel total.", "Now run the tests."]
    assert drive(harness, "Another task.", cwd=repo).session_id == "session-2"  # no resume: a new session


def test_a_process_that_exits_without_a_final_event_is_not_done_whatever_its_exit_code(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("Almost there."), {"exit": 0}],
                             [{"stderr": "panic: lost the model connection"}, {"exit": 3}])
    clean = drive(harness, "go", cwd=repo)
    assert (clean.status, clean.exit_code, clean.answer, clean.session_id) == ("exited", 0, None, "session-1")
    assert clean.error == "scripted exited with code 0 and no final event"
    crashed = drive(harness, "go", cwd=repo, resume="session-1")
    assert (crashed.status, crashed.exit_code, crashed.session_id) == ("exited", 3, "session-1")
    assert crashed.error.endswith("no final event; its stderr ends: panic: lost the model connection")


def test_resuming_a_session_the_harness_does_not_hold_ends_with_no_event(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, COMPLETED])
    turn = drive(harness, "go", cwd=repo, resume="session-9")
    assert (turn.status, turn.exit_code, turn.session_id) == ("exited", 1, "session-9")
    assert "no session session-9 to resume" in turn.error


def test_a_final_event_decides_the_turn_and_the_exit_code_is_only_recorded(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("partly"), FAILED],
                             [STARTED, says("fixed"), COMPLETED, {"exit": 2}])
    failed = drive(harness, "go", cwd=repo)
    assert (failed.status, failed.error, failed.answer, failed.exit_code) == (
        "failed", "stream disconnected", None, 0)
    finished = drive(harness, "go", cwd=repo, resume=failed.session_id)
    assert (finished.status, finished.answer, finished.exit_code) == ("completed", "fixed", 2)


def test_claude_code_events_give_the_same_turn_and_is_error_decides_a_result(tmp_path):
    def init(tools):
        return {"type": "system", "subtype": "init", "session_id": "$session", "tools": tools}
    done = [init(["Bash"]), {"type": "assistant", "session_id": "$session", "message": {
        "role": "assistant", "content": [
            {"type": "text", "text": "I will run the tests."},
            {"type": "tool_use", "id": "t1", "name": "Bash", "input": {"command": "pytest -q"}}]}},
            {"type": "user", "message": {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t1"}]}},
            {"type": "result", "subtype": "success", "is_error": False, "result": "All 12 tests pass.",
             "session_id": "$session", "usage": {"input_tokens": 3, "output_tokens": 9}}]
    # The second turn is what Claude Code 2.1.317 printed on 2026-12-04 for an account with no credit, cut to
    # the fields read here: the result's subtype is "success", is_error is true, and the process exited with 1.
    refused = [init([]), {"type": "assistant", "error": "billing_error", "message": {"role": "assistant", "content": [
        {"type": "text", "text": "Credit balance is too low"}]}},
               {"type": "result", "subtype": "success", "is_error": True, "result": "Credit balance is too low",
                "terminal_reason": "api_error", "session_id": "$session", "usage": {"input_tokens": 0}},
               {"exit": 1}]
    harness, repo = scripted(tmp_path, done, refused, like=ClaudeCode())
    events = []
    turn = drive(harness, "Run the tests.", cwd=repo, on_event=events.append)
    assert [(event.kind, event.text) for event in events] == [
        ("session", "session-1"), ("message", "I will run the tests."), ("tool", "Bash"), ("other", ""),
        ("done", "All 12 tests pass.")]
    assert (turn.status, turn.answer, turn.usage) == ("completed", "All 12 tests pass.",
                                                      {"input_tokens": 3, "output_tokens": 9})
    turn = drive(harness, "Again.", cwd=repo, resume=turn.session_id)
    assert (turn.status, turn.error, turn.answer, turn.exit_code) == ("failed", "Credit balance is too low", None, 1)
    assert turn.usage == {"input_tokens": 0}  # a failed turn keeps its usage too


def test_the_answer_is_fixed_at_the_final_event_and_of_several_final_events_the_last_counts(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("the answer"), COMPLETED, says("an afterthought")],
                             [FAILED, says("retried"), COMPLETED], [says("partly"), COMPLETED, FAILED])
    first = drive(harness, "go", cwd=repo)
    assert (first.status, first.answer) == ("completed", "the answer")
    second = drive(harness, "go", cwd=repo, resume=first.session_id)
    assert (second.status, second.answer, second.error) == ("completed", "retried", None)
    third = drive(harness, "go", cwd=repo, resume=first.session_id)
    assert (third.status, third.answer, third.error) == ("failed", None, "stream disconnected")


def test_a_claude_code_result_for_a_background_task_of_the_turn_before_ends_no_turn(tmp_path):
    # The shape Claude Code 2.1.337 printed on 2026-12-04 at the start of a resumed turn, before it read the prompt.
    left = {"type": "result", "subtype": "success", "is_error": False, "result": "", "num_turns": 0,
            "origin": {"kind": "task-notification"}, "session_id": "$session"}
    said = {"type": "assistant", "message": {"role": "assistant", "content": [{"type": "text", "text": "Not done."}]}}
    done = {"type": "result", "subtype": "success", "is_error": False, "result": "Not done.", "session_id": "$session"}
    init = {"type": "system", "subtype": "init", "session_id": "$session"}
    harness, repo = scripted(tmp_path, [init, left, init, said, done], like=ClaudeCode())
    events = []
    turn = drive(harness, "Did it finish?", cwd=repo, on_event=events.append)
    assert [(event.kind, event.text) for event in events] == [
        ("session", "session-1"), ("other", ""), ("session", "session-1"), ("message", "Not done."),
        ("done", "Not done.")]
    assert (turn.status, turn.answer) == ("completed", "Not done.")
    assert [event.kind for event in ClaudeCode().parse({**left, "origin": "task-notification"})] == ["done"]


def test_a_claude_code_tool_call_with_no_name_is_no_tool_event():
    for name in (7, "", None):
        call = {"type": "assistant", "message": {"content": [{"type": "tool_use", "name": name}]}}
        assert [event.kind for event in ClaudeCode().parse(call)] == ["other"]


def test_a_codex_item_that_is_no_object_or_has_no_name_starts_no_tool():
    assert [event.kind for event in Codex().parse({"type": "item.started", "item": None})] == ["other"]
    assert [event.kind for event in Codex().parse({"type": "item.started"})] == ["other"]
    assert [event.kind for event in Codex().parse({"type": "item.started", "item": {"id": "item_1"}})] == ["other"]
    assert Codex().parse({"type": "item.started", "item": {"type": "web_search"}})[0] == Event(
        "tool", "web_search", {"type": "item.started", "item": {"type": "web_search"}})


def test_the_adapters_build_the_command_lines_and_read_a_field_of_another_type_as_nothing():
    assert ClaudeCode().argv() == ["claude", "-p", "--output-format", "stream-json", "--verbose"]
    assert ClaudeCode(args=["--model", "sonnet"]).argv("7f3a") == [
        "claude", "-p", "--output-format", "stream-json", "--verbose", "--resume", "7f3a", "--model", "sonnet"]
    assert Codex().argv() == ["codex", "exec", "--json", "-"]
    assert Codex(args=["-s", "read-only"]).argv("01a2") == [
        "codex", "exec", "-s", "read-only", "resume", "01a2", "--json", "-"]
    # A result with no is_error is not a success, and events with fields of another type are read as nothing.
    assert [event.kind for event in ClaudeCode().parse({"type": "result", "result": "ok"})] == ["failed"]
    assert ClaudeCode().parse({"type": "assistant", "message": "text"}) == [
        Event("other", raw={"type": "assistant", "message": "text"})]
    assert Codex().parse({"type": "item.completed", "item": 3}) == [
        Event("other", raw={"type": "item.completed", "item": 3})]
    assert Codex().parse({"type": "turn.failed", "error": "text"})[0] == Event(
        "failed", "", {"type": "turn.failed", "error": "text"})
    assert [event.kind for event in Codex().parse(says(7))] == ["other"]  # no answer is made of a number
    assert ClaudeCode().parse({"type": "assistant", "message": {"content": [{"type": "text", "text": 7}]}})[0].kind == (
        "other")
    # A result is done only with is_error false and the subtype success, and its subtype is never its answer.
    result = {"type": "result", "subtype": "success", "is_error": False}
    assert [(event.kind, event.text) for event in ClaudeCode().parse(result)] == [("done", "")]
    assert [(event.kind, event.text) for event in ClaudeCode().parse({**result, "is_error": True})] == [("failed", "")]
    assert [(event.kind, event.text) for event in ClaudeCode().parse({**result, "subtype": "error_max_turns"})] == [
        ("failed", "error_max_turns")]


def test_the_cookbook_adapter_starts_this_package_and_reads_the_events_of_its_command_line(tmp_path):
    harness = Cookbook(tmp_path / "sessions.db", args=["--model", "test/model"])
    start = [sys.executable, "-I", "-c", Cookbook.RUN, str(ROOT), "--events", "--session-db",
             str(tmp_path / "sessions.db")]
    assert harness.argv() == [*start, "--model", "test/model"]
    # A relative file is named from where the adapter is made, not from the worker's directory.
    assert Cookbook("state/sessions.db").argv()[-1] == str(Path("state/sessions.db").resolve())
    assert harness.argv("7f3a") == [*start, "--session-id", "7f3a", "--model", "test/model"]
    printed = [{"type": "session", "session_id": "7f3a"}, {"type": "message", "text": "I will add them."},
               {"type": "tool_call", "id": "c1", "name": "add", "arguments": "{}"},
               {"type": "tool_result", "id": "c1", "content": "5"},
               {"type": "result", "status": "completed", "answer": "5"},
               {"type": "result", "status": "failed", "error": "HTTP 502"}, {"type": "result"},
               {"type": "tool_call", "name": 3}, {"type": "session", "session_id": 3}]
    assert [(event.kind, event.text) for line in printed for event in harness.parse(line)] == [
        ("session", "7f3a"), ("message", "I will add them."), ("tool", "add"), ("other", ""), ("done", "5"),
        ("failed", "HTTP 502"), ("failed", ""), ("other", ""), ("session", "")]


def step(index, step_type, state="DONE", **fields):
    return {"event": "step_update", "step_update": {"conversation_id": "$session", "step_index": index, "state": state,
                                                    "step_type": step_type, **fields}}


def ended(**fields):
    return {"event": "result", "result": {"conversation_id": "$session", "response": "", "num_turns": 1,
                                          "usage": {"input_tokens": 9, "output_tokens": 1}, **fields}}


def test_antigravity_events_give_one_message_for_each_response_and_one_tool_event_for_each_call(tmp_path):
    # The shapes agy 1.5.28 printed on 2026-12-13.
    init = {"event": "init", "conversation_id": "$session", "init": {"permission_mode": "request-review"}}
    call = {"tool_name": "run_command", "tool_info": {"name": "run_command"}}
    done = [init, step(0, "user_input"), step(1, "agent_response"), step(2, "tool", "ACTIVE", **call),
            step(2, "tool", **call), step(3, "agent_response", "ACTIVE", text_delta="All 12 "),
            step(3, "agent_response", "ACTIVE", text_delta="tests pass."), step(3, "agent_response", text_delta="\n"),
            ended(status="SUCCESS", response="All 12 tests pass.\n")]
    refused = [init, ended(status="ERROR", error="quota exceeded"), {"exit": 1}]
    cut = [init, step(1, "agent_response", "ACTIVE", text_delta="Half a "), {"exit": 3}]
    whole = [init, step(1, "user_input"), step(2, "tool", "ACTIVE", **call), step(2, "tool", **call),
             step(3, "agent_response", text_delta="Whole."), ended(status="SUCCESS", response="Whole.")]
    harness, repo = scripted(tmp_path, done, refused, cut, whole, like=Antigravity())
    heard, later = [], []
    first = drive(harness, "run the tests", cwd=repo, on_event=heard.append)
    second, third = (drive(harness, "again", cwd=repo, resume=first.session_id) for _ in range(2))
    fourth = drive(harness, "again", cwd=repo, resume=first.session_id, on_event=later.append)

    assert [(event.kind, event.text) for event in heard if event.kind != "other"] == [
        ("session", "session-1"), ("tool", "run_command"), ("message", "All 12 tests pass.\n"),
        ("done", "All 12 tests pass.\n")]
    assert (first.status, first.answer, first.usage) == ("completed", "All 12 tests pass.\n", None)
    assert (second.status, second.answer, second.error) == ("failed", None, "quota exceeded")
    assert third.status == "exited"
    # A new turn starts afresh: its step 2 is a call of its own, and no piece of the cut turn is left over.
    assert [(event.kind, event.text) for event in later if event.kind in ("tool", "message")] == [
        ("tool", "run_command"), ("message", "Whole.")]
    assert fourth.answer == "Whole."


def test_antigravity_turn_that_ends_on_a_denied_action_failed_though_the_cli_says_success(tmp_path):
    init = {"event": "init", "conversation_id": "$session", "init": {}}
    denied = [{"action": "command", "display_name": "Bash"}, {"action": "write_file", "display_name": "Edit"}]
    harness, repo = scripted(tmp_path, [init, ended(status="SUCCESS", denied_actions=denied)],
                             [init, ended(status="SUCCESS", response="I may not write there.", denied_actions=denied)],
                             like=Antigravity())
    silent = drive(harness, "write it", cwd=repo)
    told = drive(harness, "write it", cwd=repo, resume=silent.session_id)

    assert (silent.status, silent.error, silent.exit_code) == ("failed", "denied: command, write_file", 0)
    assert (told.status, told.answer) == ("completed", "I may not write there.")  # the model saw it and answered


def test_antigravity_command_lines_and_events_of_another_shape():
    assert Antigravity().argv() == ["agy", "--output-format", "stream-json"]
    assert Antigravity(args=["--mode", "plan"]).argv("7f3a") == [
        "agy", "--output-format", "stream-json", "--conversation", "7f3a", "--mode", "plan"]
    odd = [{"type": "init"}, {"event": 3}, {"event": "step_update", "step_update": "text"},
           step(1, "tool", tool_name=3), step(1, "agent_response", text_delta=3), {"event": "result"},
           ended(status="CANCELLED"), ended(status="SUCCESS", denied_actions=["text"])]
    assert [event.kind for line in odd for event in Antigravity().parse(line)] == [
        "other", "other", "other", "other", "other", "failed", "failed", "failed"]


@pytest.fixture
def model():
    """A local server that answers chat requests as examples/_offline.py scripts them; its base URL."""
    respond = streamed(session_chat())

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            body = "\n".join(respond(messages=request["messages"])).encode() + b"\n"
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):  # the list of models: this API has none
            self.send_error(404)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=lambda: server.serve_forever(poll_interval=0.01), daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def test_this_package_s_own_agent_is_driven_as_a_worker_and_its_session_resumed(tmp_path, model):
    (tmp_path / "repo").mkdir()
    (tmp_path / "repo" / "json.py").write_text("raise SystemExit('the worker ran a file of its directory')\n")
    (tmp_path / "repo" / ".env").write_text("OPENROUTER_BASE_URL=http://127.0.0.1:9\n")  # not read: no settings
    env = {"PATH": os.environ["PATH"], "HOME": str(tmp_path), "XDG_CACHE_HOME": str(tmp_path / "cache"),
           "OPENROUTER_API_KEY": "test", "OPENROUTER_BASE_URL": model, "PYTHONPATH": "."}  # nor is its path
    worker = Worker(Cookbook(tmp_path / "sessions.db", args=["--model", "test/model", "--sandbox", "none"]),
                    tmp_path / "repo", tmp_path / "log.jsonl", env=env)
    heard = []
    first = worker.send("Compute 2 + 3.", on_event=heard.append)
    second = worker.send("Add 3 to the previous result.")

    assert (first.status, first.answer, first.exit_code) == ("completed", "5", 0), first.error
    assert [event.kind for event in heard] == ["session", "tool", "other", "message", "done"]
    assert (second.status, second.answer, second.session_id) == ("completed", "8", first.session_id)
    assert [turn.answer for turn in read_turns(tmp_path / "log.jsonl")] == ["5", "8"]
    assert sorted(path.name for path in (tmp_path / "repo").rglob("*") if path.is_file()) == [".env", "json.py"]


@pytest.mark.parametrize("exit_is", ["prompt", "late"])
def test_an_interrupt_stops_the_process_group_and_the_session_can_be_resumed(tmp_path, exit_is):
    harness, repo = scripted(tmp_path, [STARTED, SLEEP, {"wait": 30}, COMPLETED],
                             [STARTED, says("stopped"), COMPLETED])
    cancel = threading.Event()
    began = time.monotonic()
    turn = drive(harness, "go", cwd=repo, cancel=cancel, on_event=lambda event: event.kind == "tool" and cancel.set())
    assert (turn.status, turn.error, turn.exit_code, turn.session_id) == ("interrupted", "cancelled", 1, "session-1")
    assert time.monotonic() - began < 5 and gone(turn.pid)
    assert drive(harness, "What were you doing?", cwd=repo, resume=turn.session_id).answer == "stopped"


def test_a_timeout_interrupts_the_turn(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, {"wait": 30}, COMPLETED])
    turn = drive(harness, "go", cwd=repo, timeout=0.3)
    assert (turn.status, turn.error, turn.answer) == ("interrupted", "timed out after 0.3 s", None)
    assert gone(turn.pid)


def reacting(event):
    """A harness that runs a command and, when interrupted, prints `event` before it exits.

    It waits in short sleeps: a shell that waits for one long job can miss a signal that arrives just before the
    wait begins, as /bin/sh did here in 4 of 1500 tries.
    """
    said = json.dumps(event).replace('"', '\\"')
    return Shell(f"trap 'echo \"{said}\"; exit 1' INT; echo {shlex.quote(json.dumps(SLEEP))}; {RUN_ON}")


@interruptible
def test_a_final_event_read_before_the_driver_stops_the_harness_decides_the_turn(tmp_path, exit_is):
    harness, repo = scripted(tmp_path, [STARTED, says("done"), COMPLETED, {"wait": 30}], [FAILED, {"wait": 30}])
    cancel = threading.Event()
    turn = drive(harness, "go", cwd=repo, cancel=cancel, on_event=lambda event: event.kind == "done" and cancel.set())
    assert (turn.status, turn.answer, turn.error) == ("completed", "done", None)
    cancel = threading.Event()
    turn = drive(harness, "go", cwd=repo, resume=turn.session_id, cancel=cancel,
                 on_event=lambda event: event.kind == "failed" and cancel.set())
    assert (turn.status, turn.error) == ("failed", "stream disconnected")
    # After the stop a harness may still say it finished; a failure it reports then is the interrupt itself.
    for event, status, error in ((COMPLETED, "completed", None), (FAILED, "interrupted", "cancelled")):
        cancel, events = threading.Event(), []
        turn = drive(reacting(event), "go", cwd=tmp_path, cancel=cancel,
                     on_event=lambda event: events.append(event.kind) or event.kind == "tool" and cancel.set())
        assert (turn.status, turn.error) == (status, error)
        assert events == ["tool", "done" if event is COMPLETED else "failed"]


@pytest.mark.parametrize("said, status", [([FAILED], "failed"), ([], "exited")], ids=["failed", "no final event"])
def test_a_cancel_set_after_the_harness_ended_on_its_own_does_not_make_the_turn_interrupted(tmp_path, said, status,
                                                                                            exit_is):
    harness, repo = scripted(tmp_path, [STARTED, {"until": "go on"}, *said, {"exit": 3}])
    log, cancel = tmp_path / "log.jsonl", threading.Event()

    def busy(event):  # the harness ends while the caller is busy, and then the caller cancels: nothing is left to stop
        if event.kind == "session":
            (tmp_path / "home" / "go on").touch()
            assert gone(read_turns(log)[0].pid)  # ended, and not collected
            cancel.set()

    turn = drive(harness, "go", cwd=repo, cancel=cancel, on_event=busy, log=log)
    assert (turn.status, turn.exit_code) == (status, 3) and "cancelled" not in turn.error


def test_a_harness_that_ends_on_its_own_as_the_driver_is_about_to_stop_it_is_not_signaled(tmp_path, monkeypatch,
                                                                                          exit_is):
    harness, repo = scripted(tmp_path, [STARTED, {"until": "go on"}, {"exit": 3}])
    log, sent, killpg = tmp_path / "log.jsonl", [], os.killpg
    monkeypatch.setattr(os, "killpg", lambda pid, sig: sent.append(sig) or killpg(pid, sig))
    cancel = EndsWhenAsked(tmp_path / "home", log)
    turn = drive(harness, "go", cwd=repo, cancel=cancel, on_event=lambda event: cancel.set(), log=log)
    assert (turn.status, turn.exit_code) == ("exited", 3) and "cancelled" not in turn.error
    assert signal.SIGINT not in sent  # the exit was looked for after the last read and before the first signal


def test_an_error_from_on_event_after_the_exit_was_seen_before_a_stop_still_ends_the_turn(tmp_path, exit_is):
    # The read before a stop brings the final event and the driver sees the exit, which collects the harness
    # where nothing else shows it. Then the caller fails at that event.
    harness, repo = scripted(tmp_path, [STARTED, {"until": "go on"}, says("done"), COMPLETED])
    log = tmp_path / "log.jsonl"
    cancel = EndsWhenAsked(tmp_path / "home", log)

    def fail(event):
        if event.kind == "session":
            cancel.set()
        elif event.kind == "done":
            raise RuntimeError("the display broke")

    with pytest.raises(RuntimeError, match="the display broke"):
        drive(harness, "go", cwd=repo, cancel=cancel, on_event=fail, log=log)
    [turn] = read_turns(log)
    assert (turn.status, turn.answer, turn.exit_code) == ("completed", "done", 0)


@interruptible
@pytest.mark.parametrize("final, status", [(COMPLETED, "completed"), (FAILED, "failed")], ids=["done", "failed"])
def test_what_the_harness_printed_before_a_ctrl_c_stops_it_still_decides_the_turn(tmp_path, final, status):
    # A Ctrl+C arrives while the caller is busy, and the harness then names a new session and reports its final
    # event. The read before the stop brings both.
    command = (f"{TRAP}echo '{json.dumps(SLEEP)}'; "
               "i=0; while [ ! -e go ] && [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); done; "
               f"echo '{json.dumps(RENAMED)}'; echo '{json.dumps(final)}'; touch said; {RUN_ON}")
    heard, log = [], tmp_path / "log.jsonl"

    def busy(event):
        heard.append(event.kind)
        if event.kind == "tool":
            ctrl_c()
            (tmp_path / "go").touch()
            deadline = time.monotonic() + 10
            while not (tmp_path / "said").exists() and time.monotonic() < deadline:
                time.sleep(0.01)

    with pytest.raises(KeyboardInterrupt):
        drive(Shell(command), "go", cwd=tmp_path, on_event=busy, log=log, timeout=30)
    [turn] = read_turns(log)  # its end was in the log before KeyboardInterrupt was raised
    assert (turn.status, turn.session_id) == (status, "s2") and gone(turn.pid)
    assert heard == ["tool", "session", "done" if final is COMPLETED else "failed"]  # as after a cancel


@pytest.mark.parametrize("error", [RuntimeError, KeyboardInterrupt])
def test_an_error_from_on_event_loses_none_of_the_lines_read_with_the_one_it_was_raised_at(tmp_path, error):
    # One write brings three lines: a command, a new session id and the final event. The caller fails at the first.
    lines = "".join(json.dumps(event) + "\n" for event in (SLEEP, RENAMED, COMPLETED)).encode()
    script = ("import os, signal, time; signal.signal(signal.SIGINT, lambda *_: os._exit(1)); "
              f"os.write(1, {lines!r}); time.sleep(30)")
    heard, log = [], tmp_path / "log.jsonl"

    def fail(event):
        heard.append(event.kind)
        raise error("in the caller")

    with pytest.raises(error, match="in the caller"):
        drive(Shell(f"exec {shlex.quote(sys.executable)} -c {shlex.quote(script)}"), "go", cwd=tmp_path,
              on_event=fail, log=log)
    [turn] = read_turns(log)
    assert (turn.status, turn.session_id, turn.usage) == ("completed", "s2", COMPLETED["usage"])
    assert heard == ["tool"] and gone(turn.pid)  # logged and counted, and the caller heard no more
    assert [json.loads(line)["record"] for line in log.read_text().splitlines()] == [
        "launch", "started", "event", "session", "event", "event", "end"]


@pytest.mark.parametrize("ending", ["echo '{}'", "printf '%s' '{}'; exec 1>&-"], ids=["a line", "the output's end"])
def test_a_failure_printed_before_the_stop_is_read_before_the_stop_and_decides_the_turn(tmp_path, ending):
    # The harness reports a failed turn and runs on; the caller, busy with an earlier event, cancels after that.
    # The report ends with a newline, or with the end of the output, which the same read must find.
    command = (f"{TRAP}echo '{json.dumps(SLEEP)}'; "
               "i=0; while [ ! -e go ] && [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); done; "
               f"{ending.format(json.dumps(FAILED))}; touch said; {RUN_ON}")
    cancel = threading.Event()

    def busy(event):
        if event.kind == "tool":
            (tmp_path / "go").touch()
            deadline = time.monotonic() + 10
            while not (tmp_path / "said").exists() and time.monotonic() < deadline:
                time.sleep(0.01)
            cancel.set()

    turn = drive(Shell(command), "go", cwd=tmp_path, cancel=cancel, on_event=busy, timeout=30)
    assert (turn.status, turn.error) == ("failed", "stream disconnected") and gone(turn.pid)


def test_none_of_the_callers_code_runs_between_the_last_read_and_the_first_signal(tmp_path, monkeypatch):
    # The first event's callback cancels and returns once the second event is printed: that one is read with the
    # stop, and handed on after the signal as a line printed before it.
    command = (f"{TRAP}echo '{json.dumps(SLEEP)}'; "
               "i=0; while [ ! -e go ] && [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); done; "
               f"echo '{json.dumps(FAILED)}'; touch said; {RUN_ON}")
    cancel, events, handed, killpg = threading.Event(), [], [], os.killpg
    monkeypatch.setattr(os, "killpg", lambda pid, sig: handed.append(list(events)) or killpg(pid, sig))

    def busy(event):
        events.append(event.kind)
        if event.kind == "tool":
            cancel.set()
            (tmp_path / "go").touch()
            deadline = time.monotonic() + 10
            while not (tmp_path / "said").exists() and time.monotonic() < deadline:
                time.sleep(0.01)

    turn = drive(Shell(command), "go", cwd=tmp_path, cancel=cancel, on_event=busy, timeout=30)
    assert handed[0] == ["tool"] and events == ["tool", "failed"]
    assert (turn.status, turn.error) == ("failed", "stream disconnected")


def test_a_harness_that_ignores_the_interrupt_is_killed(tmp_path, monkeypatch, exit_is):
    monkeypatch.setattr(driver, "INTERRUPT_WAIT", 1)
    sent, killpg = [], os.killpg
    monkeypatch.setattr(os, "killpg", lambda pid, sig: sent.append(sig) or killpg(pid, sig))
    harness, repo = scripted(tmp_path, [STARTED, {"deaf": True}, SLEEP, {"wait": 30}])
    cancel = threading.Event()
    turn = drive(harness, "go", cwd=repo, cancel=cancel, on_event=lambda event: event.kind == "tool" and cancel.set())
    assert (turn.status, turn.exit_code) == ("interrupted", -signal.SIGKILL)
    assert [sig for sig in sent if sig] == [signal.SIGINT, signal.SIGTERM, signal.SIGKILL]  # the kill is not repeated
    assert gone(turn.pid)


def test_a_harness_that_runs_on_after_its_final_event_is_stopped_and_stays_completed(tmp_path, monkeypatch):
    monkeypatch.setattr(driver, "LINGER", 0.3)
    harness, repo = scripted(tmp_path, [STARTED, says("done"), COMPLETED, {"wait": 30}])
    began = time.monotonic()
    turn = drive(harness, "go", cwd=repo)
    assert (turn.status, turn.answer, turn.exit_code) == ("completed", "done", 1)  # 1: it was interrupted
    assert time.monotonic() - began < 5 and gone(turn.pid)


def test_a_harness_that_prints_faster_than_it_is_read_is_still_stopped_when_asked(tmp_path):
    # Megabytes of lines with no pause, and only then the final event: a read that went on for as long as there
    # was something to read would hand on all of it at once, the final event included.
    line = json.dumps({"type": "item.updated"})
    flood = Shell(f"{TRAP}yes '{line}' | head -n 300000; echo '{json.dumps(COMPLETED)}'")
    cancel, events = threading.Event(), []
    turn = drive(flood, "go", cwd=tmp_path, cancel=cancel, timeout=60,
                 on_event=lambda event: events.append(event.kind) or cancel.set())
    assert (turn.status, turn.error) == ("interrupted", "cancelled") and 0 < len(events) < 300000


def test_lines_that_are_no_final_event_do_not_put_the_stop_off(tmp_path, monkeypatch):
    monkeypatch.setattr(driver, "LINGER", 0.3)
    # It says the turn completed and prints on for half a minute, faster than the caller takes its lines.
    chatty = Shell(f"{TRAP}echo '{json.dumps(COMPLETED)}'; "
                   f"i=0; while [ $i -lt 600 ]; do echo '{json.dumps(SLEEP)}'; sleep 0.02; i=$((i+1)); done")
    began = time.monotonic()
    turn = drive(chatty, "go", cwd=tmp_path, timeout=60, on_event=lambda event: time.sleep(0.05))
    assert turn.status == "completed" and time.monotonic() - began < 10 and gone(turn.pid)


def test_a_final_event_printed_while_the_caller_was_busy_starts_the_time_anew(tmp_path, monkeypatch):
    monkeypatch.setattr(driver, "LINGER", 1.0)
    times, killpg = {}, os.killpg
    monkeypatch.setattr(os, "killpg",
                        lambda pid, sig: times.setdefault("stopped", time.monotonic()) and killpg(pid, sig))
    retried = Shell(f"{TRAP}echo '{json.dumps(FAILED)}'; "
                    "i=0; while [ ! -e go ] && [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); done; "
                    f"echo '{json.dumps(SLEEP)}'; echo '{json.dumps(COMPLETED)}'; touch said; {RUN_ON}")

    def busy(event):  # for longer than LINGER after the failed event, and until the harness has said it completed
        if event.kind == "failed":
            time.sleep(1.1)
            (tmp_path / "go").touch()
            deadline = time.monotonic() + 10
            while not (tmp_path / "said").exists() and time.monotonic() < deadline:
                time.sleep(0.01)
        elif event.kind == "done":  # read with the line before it, when the time had run out
            times["done"] = time.monotonic()

    turn = drive(retried, "go", cwd=tmp_path, timeout=30, on_event=busy)
    assert turn.status == "completed" and gone(turn.pid)
    assert times["stopped"] - times["done"] > 0.5  # not at once, though 1 s had passed since the failed event


@interruptible
def test_a_harness_that_prints_while_it_shuts_down_is_read_and_not_held_up(tmp_path):
    # On SIGINT it prints far more than a pipe holds, then says the turn completed, and exits.
    script = """
import json, signal, sys, time
def stop(*_):
    print(json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": "x" * 750_000}}))
    print(json.dumps({"type": "turn.completed"}), flush=True)
    sys.exit(0)
signal.signal(signal.SIGINT, stop)
print(json.dumps({"type": "item.started", "item": {"type": "command_execution", "command": "sleep 60"}}), flush=True)
time.sleep(30)
"""
    printing = Shell(f"exec {shlex.quote(sys.executable)} -c {shlex.quote(script)}")
    cancel = threading.Event()
    began = time.monotonic()
    turn = drive(printing, "go", cwd=tmp_path, cancel=cancel,
                 on_event=lambda event: event.kind == "tool" and cancel.set())
    assert (turn.status, len(turn.answer), turn.exit_code) == ("completed", 750_000, 0)
    assert time.monotonic() - began < 4  # it left on the first signal, with all it printed read

    # After a Ctrl+C here the driver reads on in the same way, and raises KeyboardInterrupt with the end logged.
    began, heard = time.monotonic(), []
    with pytest.raises(KeyboardInterrupt):
        drive(printing, "go", cwd=tmp_path, log=tmp_path / "log.jsonl",
              on_event=lambda event: heard.append(event.kind) or event.kind == "tool" and ctrl_c())
    [turn] = read_turns(tmp_path / "log.jsonl")
    assert (turn.status, len(turn.answer), turn.exit_code) == ("completed", 750_000, 0)
    assert time.monotonic() - began < 4 and heard == ["tool", "message", "done"]
    assert [json.loads(line)["record"] for line in (tmp_path / "log.jsonl").read_text().splitlines()] == [
        "launch", "started", "event", "event", "event", "end"]


@interruptible
def test_a_second_ctrl_c_kills_the_group_at_once_and_the_turn_still_gets_its_end(tmp_path, monkeypatch):
    harness, repo = scripted(tmp_path, [STARTED, {"deaf": True}, SLEEP, {"wait": 30}])
    sent, killpg, log = [], os.killpg, tmp_path / "log.jsonl"

    def again(pid, sig):  # Ctrl+C arrives a second time as the stop sends its first signal
        sent.extend([sig] if sig else [])
        killpg(pid, sig)
        if sig == signal.SIGINT:
            ctrl_c()

    monkeypatch.setattr(os, "killpg", again)
    began = time.monotonic()
    with pytest.raises(KeyboardInterrupt):
        drive(harness, "go", cwd=repo, log=log, on_event=lambda event: event.kind == "tool" and ctrl_c())
    [turn] = read_turns(log)
    assert sent == [signal.SIGINT, signal.SIGKILL] and time.monotonic() - began < 4  # no INTERRUPT_WAIT in between
    assert (turn.status, turn.error, turn.exit_code) == ("interrupted", "the driver stopped", -signal.SIGKILL)
    assert gone(turn.pid)


@pytest.mark.skipif(not hasattr(os, "waitid"), reason="needs the exit seen before the harness is collected")
def test_an_error_here_still_ends_what_the_harness_left_in_its_group(tmp_path):
    # A shell's background job ignores SIGINT, so the stop ends the shell and leaves the job in the group.
    left = Shell(f"sleep 30 & echo $! > job; echo {shlex.quote(json.dumps(SLEEP))}; wait")

    def refuse(event):
        if event.kind == "tool":
            raise RuntimeError("the display broke")

    with pytest.raises(RuntimeError, match="the display broke"):
        drive(left, "go", cwd=tmp_path, on_event=refuse)
    assert gone(int((tmp_path / "job").read_text()), wait=0)


@pytest.mark.skipif(not hasattr(os, "waitid"), reason="needs the exit seen before the harness is collected")
def test_what_the_harness_leaves_running_in_its_group_ends_with_the_turn(tmp_path, monkeypatch):
    monkeypatch.setattr(driver, "DRAIN", 4)  # were the job not killed, its hold on the output would last this long
    command = "sleep 30 & echo \"{\\\"type\\\": \\\"note\\\", \\\"pid\\\": $!}\"; echo '{\"type\": \"turn.completed\"}'"
    events = []
    began = time.monotonic()
    turn = drive(Shell(command), "go", cwd=tmp_path, on_event=events.append)
    assert turn.status == "completed" and time.monotonic() - began < 3.5
    assert gone(events[0].raw["pid"], wait=0)  # the sleep held the output open until its group was killed


def test_where_only_collecting_shows_the_exit_what_is_left_of_the_group_is_not_signaled(tmp_path, monkeypatch):
    monkeypatch.delattr(os, "waitid", raising=False)
    monkeypatch.setattr(driver, "INTERRUPT_WAIT", 0.3)
    monkeypatch.setattr(driver, "DRAIN", 0.2)
    left = Shell(LEFT + " echo '{\"type\": \"turn.completed\"}'")
    worker = Worker(left, tmp_path, tmp_path / "worker.jsonl")
    try:
        with pytest.raises(subprocess.TimeoutExpired):  # the group's id is no longer held, so nothing is killed
            worker.send("go")
        [turn] = worker.turns()
        assert turn.status == "unknown" and worker.recover() == turn  # and the turn is not read as ended
    finally:
        (tmp_path / "stop").touch()
    assert recovered(worker).status == "exited"


def test_a_last_line_with_no_newline_is_an_event_only_when_the_output_ended_after_it(tmp_path, monkeypatch):
    monkeypatch.setattr(driver, "DRAIN", 0.3)
    done = "printf '%s' '{\"type\": \"turn.completed\"}'"
    assert drive(Shell(done), "go", cwd=tmp_path).status == "completed"  # the end of the output closed the line
    # A process that left the group holds the output open: whoever wrote the line may still write more of it.
    escape = "import os, time; os.setsid(); open('escaped', 'w').write(str(os.getpid())); time.sleep(30)"
    command = (f"{shlex.quote(sys.executable)} -c {shlex.quote(escape)} & "
               f"i=0; while [ ! -s escaped ] && [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); done; {done}")
    events, log, began = [], tmp_path / "log.jsonl", time.monotonic()
    turn = drive(Shell(command), "go", cwd=tmp_path, on_event=events.append, log=log, timeout=20)
    holder = int((tmp_path / "escaped").read_text())
    try:
        assert turn.status == "exited" and time.monotonic() - began < 5
        assert events == [Event("other", '{"type": "turn.completed"}')]
        assert json.loads(log.read_text().splitlines()[2]) == {"turn": 1, "record": "event", "cut": True,
                                                               "line": '{"type": "turn.completed"}'}
        assert not gone(holder, wait=0)  # it left the group and still holds the output open
    finally:
        os.kill(holder, signal.SIGKILL)


def test_a_process_outside_the_group_that_keeps_printing_does_not_hold_the_turn(tmp_path, monkeypatch):
    monkeypatch.setattr(driver, "DRAIN", 0.3)
    # It leaves the group, says so in a file the shell waits for, and prints its id for the next 20 seconds.
    escape = ("import os, time; os.setsid(); open('escaped', 'w').close(); end = time.monotonic() + 20\n"
              "while time.monotonic() < end: print(os.getpid(), flush=True); time.sleep(0.02)")
    command = (f"echo '{{\"type\": \"turn.completed\"}}'; {shlex.quote(sys.executable)} -c {shlex.quote(escape)} & "
               "i=0; while [ ! -e escaped ] && [ $i -lt 600 ]; do sleep 0.05; i=$((i+1)); done")
    events, cancel = [], threading.Event()
    began = time.monotonic()
    turn = drive(Shell(command), "go", cwd=tmp_path, on_event=events.append, cancel=cancel)
    ids = {int(event.text) for event in events if event.text.isdigit()}
    try:
        assert turn.status == "completed" and time.monotonic() - began < 5
        assert len(ids) == 1 and turn.pid not in ids  # it did start, outside the group, and its lines were read
    finally:
        for pid in ids:
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass  # it ended by itself when no one read its output any more


def test_a_harness_that_closes_its_output_and_runs_on_is_stopped(tmp_path, monkeypatch):
    monkeypatch.setattr(driver, "LINGER", 0.3)
    turn = drive(Shell("echo '{\"type\": \"thread.started\", \"thread_id\": \"s1\"}'; exec 1>&-; sleep 30"), "go",
                 cwd=tmp_path)
    assert (turn.status, turn.session_id) == ("interrupted", "s1") and gone(turn.pid)
    assert turn.error == "still running 0.3 s after its final event or the end of its output"


@interruptible
def test_cancel_and_timeout_still_interrupt_a_harness_that_has_closed_its_output(tmp_path, ends_read, monkeypatch):
    quiet = Shell(f"{TRAP}exec 1>&-; {RUN_ON}")
    cancel = threading.Event()

    def cancel_after_the_end_of_output():
        deadline = time.monotonic() + 20
        while not ends_read and time.monotonic() < deadline:
            time.sleep(0.005)
        cancel.set()

    helper = threading.Thread(target=cancel_after_the_end_of_output)
    helper.start()
    began = time.monotonic()
    try:
        turn = drive(quiet, "go", cwd=tmp_path, cancel=cancel, timeout=30)
    finally:
        helper.join()
    assert (turn.status, turn.error) == ("interrupted", "cancelled") and time.monotonic() - began < 5
    # The timeout: once the end of the output is read, the clock is an hour on.
    del ends_read[:]
    signaled, killpg, clock = [], os.killpg, time.monotonic
    monkeypatch.setattr(os, "killpg", lambda pid, sig: signaled.append(bool(ends_read)) or killpg(pid, sig))
    monkeypatch.setattr(time, "monotonic", lambda: clock() + (3600 if ends_read else 0))
    began = clock()
    turn = drive(quiet, "go", cwd=tmp_path, timeout=3600)
    assert (turn.status, turn.error) == ("interrupted", "timed out after 3600 s") and clock() - began < 5
    assert signaled[0]  # the end of its output was read before the timeout stopped it


def test_what_the_harness_writes_to_stderr_after_closing_its_output_is_still_in_the_error(tmp_path):
    turn = drive(Shell("exec 1>&-; sleep 0.2; echo 'panic: lost the model connection' >&2; exit 3"), "go",
                 cwd=tmp_path)
    assert (turn.status, turn.exit_code) == ("exited", 3)
    assert turn.error.endswith("its stderr ends: panic: lost the model connection")


def test_a_stderr_that_cannot_be_read_does_not_lose_the_turn(tmp_path, monkeypatch):
    def fail(*args):
        raise OSError(5, "Input/output error")

    monkeypatch.setattr(os, "pread", fail)
    log = tmp_path / "log.jsonl"
    turn = drive(Shell("echo oops >&2; exit 3"), "go", cwd=tmp_path, log=log)
    assert (turn.status, turn.error) == ("exited", "shell exited with code 3 and no final event")
    assert read_turns(log) == [turn]


def test_only_the_end_of_a_long_stderr_is_kept(tmp_path):
    turn = drive(Shell("exec 1>&-; head -c 200000 /dev/zero | tr '\\0' x >&2; echo 'panic: the end' >&2; exit 3"),
                 "go", cwd=tmp_path)
    assert (turn.status, turn.exit_code) == ("exited", 3) and turn.error.endswith("xxxxpanic: the end")
    assert len(turn.error) < 1000


def test_a_harness_that_outlives_sigkill_gets_each_signal_once_and_its_turn_is_not_ended(tmp_path, monkeypatch,
                                                                                         exit_is, started):
    monkeypatch.setattr(driver, "INTERRUPT_WAIT", 0.1)
    sent, killpg = [], os.killpg

    def hold_back_the_kill(pid, sig):  # as if the process were stuck where no signal reaches it
        sent.append(sig)
        if sig != signal.SIGKILL:
            killpg(pid, sig)

    def interrupt_at_the_command(event):  # by then the script ignores SIGINT and SIGTERM
        if event.kind == "tool":
            worker.interrupt()

    monkeypatch.setattr(os, "killpg", hold_back_the_kill)
    harness, repo = scripted(tmp_path, [STARTED, {"deaf": True}, SLEEP, {"wait": 30}])
    worker = Worker(harness, repo, tmp_path / "worker.jsonl")
    try:
        with pytest.raises(subprocess.TimeoutExpired):
            worker.send("go", on_event=interrupt_at_the_command)
        assert [sig for sig in sent if sig] == [signal.SIGINT, signal.SIGTERM, signal.SIGKILL]
        [turn] = worker.turns()
        assert turn.status == "unknown" and worker.recover() == turn
        assert started[0].returncode is None  # it still runs, so it is still subprocess's to collect when it ends
    finally:
        killpg(worker.turns()[0].pid, signal.SIGKILL)


@pytest.mark.skipif(not hasattr(os, "waitid"), reason="the test waits for the exit without collecting the harness")
def test_what_the_harness_printed_before_it_ended_is_read_however_long_the_driver_then_takes(tmp_path, monkeypatch):
    waitid, killpg, handed, swept, late = os.waitid, os.killpg, [], [], []

    def look_once_it_has_ended(kind, pid, options):  # so that its last events are unread when the exit is seen
        if handed:  # from then on the harness is on its way out
            waitid(kind, pid, os.WEXITED | os.WNOWAIT)
        return waitid(kind, pid, options)

    def listen(event):
        handed.append(event)
        late.append(bool(swept))  # the driver kills what is left of the group when it sees the exit
        (tmp_path / "home" / "go on").touch()

    monkeypatch.setattr(driver, "DRAIN", 0)  # the time to read on is over the moment the exit is seen
    monkeypatch.setattr(os, "waitid", look_once_it_has_ended)
    monkeypatch.setattr(os, "killpg", lambda pid, sig: swept.append(sig) or killpg(pid, sig))
    # The harness prints the rest only once the driver has handed on its first event, and then ends.
    harness, repo = scripted(tmp_path, [STARTED, {"until": "go on"}, says("first"), COMPLETED])
    turn = drive(harness, "go", cwd=repo, on_event=listen)
    assert (turn.status, turn.answer, turn.session_id) == ("completed", "first", "session-1")
    assert late == [False, True, True]  # the last two events were read after the exit, with no time to read on


@pytest.mark.skipif(not hasattr(os, "waitid"), reason="the test waits for the exit without collecting the harness")
def test_a_last_line_whose_output_ended_is_whole_however_long_the_caller_takes_before_it(tmp_path, monkeypatch):
    monkeypatch.setattr(driver, "DRAIN", 0.2)
    # The harness ends while the caller is busy with its first event; its last line, the final event, has no newline.
    command = (f"echo '{json.dumps(SLEEP)}'; "
               "i=0; while [ ! -e go ] && [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); done; "
               f"echo '{json.dumps(says('all done'))}'; printf '%s' '{json.dumps(COMPLETED)}'")
    log, events = tmp_path / "log.jsonl", []

    def busy(event):
        events.append(event.kind)
        if event.kind == "tool":
            (tmp_path / "go").touch()
            os.waitid(os.P_PID, read_turns(log)[0].pid, os.WEXITED | os.WNOWAIT)
        elif event.kind == "message":
            time.sleep(0.4)  # longer than DRAIN, between the read that brought the last line and the next one

    turn = drive(Shell(command), "go", cwd=tmp_path, on_event=busy, log=log, timeout=30)
    assert (turn.status, turn.answer) == ("completed", "all done") and events == ["tool", "message", "done"]


@pytest.mark.skipif(not hasattr(os, "waitid"), reason="the test waits for the exit without collecting the harness")
def test_a_last_line_that_ends_exactly_where_a_round_stops_reading_is_still_whole(tmp_path, monkeypatch):
    monkeypatch.setattr(driver, "CHUNK", 256)
    monkeypatch.setattr(driver, "ROUND", 1024)
    monkeypatch.setattr(driver, "DRAIN", 0.2)

    def line(length):
        return json.dumps(says("x" * length)) + "\n"

    # After its first event the harness prints two rounds' worth to the byte, the final event last and with no
    # newline, and ends. The caller is busy until then, and again until the time to read on has run out. The
    # 2,048 bytes fit a pipe of any system, so the harness ends with none of them read.
    final, rest = json.dumps(COMPLETED), line(100) * 4
    rest += line(2 * 1024 - len(final) - len(rest) - len(line(0)))
    assert len(rest + final) == 2 * 1024
    (tmp_path / "rest").write_text(rest + final)
    command = (f"echo '{json.dumps(SLEEP)}'; "
               "i=0; while [ ! -e go ] && [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); done; cat rest")
    log, slept = tmp_path / "log.jsonl", []

    def busy(event):
        if event.kind == "tool":
            (tmp_path / "go").touch()
            os.waitid(os.P_PID, read_turns(log)[0].pid, os.WEXITED | os.WNOWAIT)
        elif event.kind == "message" and not slept:
            slept.append(time.sleep(0.4))

    turn = drive(Shell(command), "go", cwd=tmp_path, on_event=busy, log=log, timeout=30)
    assert (turn.status, turn.usage) == ("completed", COMPLETED["usage"])


def test_all_that_the_harness_left_in_the_pipe_is_read_at_its_exit_whatever_one_read_holds(tmp_path, monkeypatch):
    monkeypatch.setattr(driver, "CHUNK", 1024)  # as if the pipe held many times what one read takes
    monkeypatch.setattr(driver, "DRAIN", 0.2)
    command = (f"i=0; while [ $i -lt 600 ]; do echo '{json.dumps(says('x' * 80))}'; i=$((i+1)); done; "
               f"echo '{json.dumps(COMPLETED)}'")
    events = []
    turn = drive(Shell(command), "go", cwd=tmp_path, timeout=30,
                 on_event=lambda event: events.append(event.kind) or time.sleep(0.003))  # two seconds for all of them
    assert turn.status == "completed" and events.count("message") == 600


@pytest.mark.skipif(not hasattr(os, "waitid"), reason="the test waits for the exit without collecting the harness")
def test_the_output_is_read_once_more_when_the_caller_took_all_the_time_there_was_after_the_exit(tmp_path, monkeypatch):
    monkeypatch.setattr(driver, "DRAIN", 0.2)
    # A process that left the group holds the output. Once the harness has ended it prints a line and closes it.
    escape = ("import os, time; os.setsid(); open('escaped', 'w').close(); end = time.monotonic() + 20\n"
              "while not os.path.exists('ended') and time.monotonic() < end: time.sleep(0.01)\n"
              "os.write(1, b'late\\n'); os.close(1); open('said', 'w').close()")
    command = (f"{shlex.quote(sys.executable)} -c {shlex.quote(escape)} & "
               "i=0; while [ ! -e escaped ] && [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); done; "
               f"echo '{json.dumps(SLEEP)}'; "
               "i=0; while [ ! -e go ] && [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); done; "
               f"echo '{json.dumps(COMPLETED)}'")
    log, events = tmp_path / "log.jsonl", []

    def busy(event):
        events.append(event)
        if event.kind == "tool":
            (tmp_path / "go").touch()
            os.waitid(os.P_PID, read_turns(log)[0].pid, os.WEXITED | os.WNOWAIT)
        elif event.kind == "done":  # read after the exit: the caller is busy until the line is printed and DRAIN over
            (tmp_path / "ended").touch()
            deadline = time.monotonic() + 10
            while not (tmp_path / "said").exists() and time.monotonic() < deadline:
                time.sleep(0.01)
            time.sleep(0.3)

    turn = drive(Shell(command), "go", cwd=tmp_path, on_event=busy, log=log, timeout=30)
    assert turn.status == "completed" and [event.kind for event in events] == ["tool", "done", "other"]
    assert events[2].text == "late"


@pytest.mark.skipif(not hasattr(os, "waitid"), reason="the test waits for the exit without collecting the harness")
def test_a_harness_that_ends_just_after_the_driver_gave_it_up_is_not_read_as_ended(tmp_path, monkeypatch, started):
    monkeypatch.setattr(driver, "INTERRUPT_WAIT", 0.1)
    command = (f"echo '{json.dumps(SLEEP)}'; i=0; while [ ! -e go ] && [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); "
               f"done; echo '{json.dumps(COMPLETED)}'")
    killpg, monotonic, cancel, log = os.killpg, time.monotonic, threading.Event(), tmp_path / "log.jsonl"
    looked, given_up = [0.0], []  # the driver's last look at the clock, and when it gives the harness up

    def reach_nothing(pid, sig):  # as if the process were stuck where no signal reaches it
        if sig == signal.SIGKILL:
            given_up.append(looked[0] + driver.INTERRUPT_WAIT)  # the driver waits this long after its last look
        elif not sig:
            killpg(pid, sig)

    def clock():
        looked[0] = now = monotonic()
        if given_up and now >= given_up[0] and not (tmp_path / "go").exists():
            # At this look the driver gives the harness up. Only now does it say that the turn completed, and end.
            (tmp_path / "go").touch()
            os.waitid(os.P_PID, started[0].pid, os.WEXITED | os.WNOWAIT)
        return now

    monkeypatch.setattr(os, "killpg", reach_nothing)
    monkeypatch.setattr(time, "monotonic", clock)
    try:
        with pytest.raises(subprocess.TimeoutExpired):
            drive(Shell(command), "go", cwd=tmp_path, cancel=cancel, log=log, on_event=lambda event: cancel.set())
        # Its last line was never read, so the log has no end for the turn: that says less, and nothing false.
        assert [turn.status for turn in read_turns(log)] == ["unknown"]
    finally:
        monkeypatch.undo()
        started[0].wait()


@pytest.mark.skipif(not hasattr(os, "waitid"), reason="the test waits for the exit without collecting the harness")
def test_after_an_error_that_comes_once_the_harness_has_ended_the_rest_of_its_output_still_decides(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, {"until": "go on"}, says("first"), COMPLETED])
    log, heard = tmp_path / "log.jsonl", []

    def refuse(event):
        heard.append(event.kind)
        if event.kind == "message":  # read once the harness has ended, with its final event still unread
            raise RuntimeError("the display broke")
        (tmp_path / "home" / "go on").touch()
        os.waitid(os.P_PID, read_turns(log)[0].pid, os.WEXITED | os.WNOWAIT)

    with pytest.raises(RuntimeError, match="the display broke"):
        drive(harness, "go", cwd=repo, on_event=refuse, log=log)
    [turn] = read_turns(log)
    assert (turn.status, turn.answer, turn.error, turn.exit_code) == ("completed", "first", None, 0)
    assert heard == ["session", "message"]  # nothing was left to stop, and the caller heard no more


def test_a_harness_that_other_code_collected_still_ends_its_turn_with_its_exit_code_lost(tmp_path, exit_is):
    log = tmp_path / "log.jsonl"

    def collect(event):  # as code elsewhere in the program that waits for its children would
        (tmp_path / "go").touch()  # the harness runs until now, so the driver has not collected it before this does
        os.waitpid(read_turns(log)[0].pid, 0)

    turn = drive(Shell("echo '{\"type\": \"turn.started\"}'; "
                       "i=0; while [ ! -e go ] && [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); done; "
                       "echo oops >&2; exit 3"), "go", cwd=tmp_path, on_event=collect, log=log)
    assert (turn.status, turn.exit_code) == ("exited", None)  # its exit code, 3, went to the code that collected it
    assert turn.error == ("shell exited with an exit code that other code collected and no final event; "
                          "its stderr ends: oops")
    assert read_turns(log) == [turn]


@interruptible
def test_ctrl_c_while_the_driver_waits_for_output_stops_the_harness_and_ends_the_turn(tmp_path, exit_is):
    harness, repo = scripted(tmp_path, [STARTED, SLEEP, {"wait": 30}])
    log, began = tmp_path / "log.jsonl", time.monotonic()
    ctrl_c = threading.Timer(0.3, os.kill, (os.getpid(), signal.SIGINT))  # the harness prints nothing more by then

    def after_the_last_event(event):
        if event.kind == "tool":
            ctrl_c.start()

    try:
        with pytest.raises(KeyboardInterrupt):
            drive(harness, "go", cwd=repo, log=log, on_event=after_the_last_event)
    finally:
        ctrl_c.cancel()
    [turn] = read_turns(log)  # its end was in the log before KeyboardInterrupt was raised
    assert (turn.status, turn.error) == ("interrupted", "the driver stopped")
    assert gone(turn.pid) and time.monotonic() - began < 5


@interruptible
def test_a_ctrl_c_as_the_harness_starts_stops_it_with_its_process_id_in_the_log(tmp_path, monkeypatch):
    harness, repo = scripted(tmp_path, [STARTED, SLEEP, {"wait": 30}])
    log, started, popen = tmp_path / "worker.jsonl", [], subprocess.Popen

    def start(*args, **options):  # Ctrl+C arrives once the process is made, before the log has its id
        started.append(popen(*args, **options))
        if len(started) == 1:  # the harness, and not a process this test starts later
            ctrl_c()
        return started[-1]

    monkeypatch.setattr(subprocess, "Popen", start)
    with pytest.raises(KeyboardInterrupt):
        drive(harness, "go", cwd=repo, log=log)
    [turn] = read_turns(log)
    assert (turn.status, turn.error, turn.pid) == ("interrupted", "the driver stopped", started[0].pid)
    assert gone(turn.pid)


@interruptible
def test_a_ctrl_c_that_comes_before_the_harness_is_started_starts_nothing(tmp_path, monkeypatch, started):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    log, fsync, sent = tmp_path / "worker.jsonl", os.fsync, []

    def interrupted(fd):  # Ctrl+C arrives as the launch record goes to the disk
        fsync(fd)
        if not sent:
            sent.append(ctrl_c())

    monkeypatch.setattr(os, "fsync", interrupted)
    with pytest.raises(KeyboardInterrupt):
        drive(harness, "go", cwd=repo, log=log)
    [turn] = read_turns(log)
    assert (turn.status, turn.error, turn.pid) == ("failed", "the driver stopped before the harness started", None)
    assert started == [] and drive(harness, "go", cwd=repo, log=log).answer == "first"


@interruptible
def test_a_ctrl_c_as_a_harness_fails_to_start_is_raised_with_the_failed_turn_in_the_log(tmp_path, monkeypatch):
    def start(*args, **options):
        ctrl_c()
        raise FileNotFoundError(2, "No such file or directory: 'codex'")

    monkeypatch.setattr(subprocess, "Popen", start)
    with pytest.raises(KeyboardInterrupt):
        drive(Codex(), "go", cwd=tmp_path, log=tmp_path / "log.jsonl")
    [turn] = read_turns(tmp_path / "log.jsonl")
    assert turn.status == "failed" and turn.error.startswith("cannot start codex")


@interruptible
def test_a_ctrl_c_after_the_final_event_leaves_the_turn_completed(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("done"), COMPLETED, {"wait": 30}])
    log, began = tmp_path / "log.jsonl", time.monotonic()
    with pytest.raises(KeyboardInterrupt):
        drive(harness, "go", cwd=repo, log=log, on_event=lambda event: event.kind == "done" and ctrl_c())
    [turn] = read_turns(log)
    assert (turn.status, turn.answer) == ("completed", "done") and gone(turn.pid)
    assert time.monotonic() - began < 5  # stopped at the Ctrl+C, not LINGER seconds after the final event


@interruptible
def test_a_ctrl_c_and_an_error_from_on_event_raise_keyboardinterrupt_once_the_end_is_logged(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, SLEEP, {"wait": 30}])

    def fail(event):
        if event.kind == "tool":
            ctrl_c()
            raise RuntimeError("the display broke")

    with pytest.raises(KeyboardInterrupt) as raised:
        drive(harness, "go", cwd=repo, on_event=fail, log=tmp_path / "log.jsonl")
    assert isinstance(raised.value.__context__, RuntimeError)  # the error whose place it took
    assert [turn.status for turn in read_turns(tmp_path / "log.jsonl")] == ["interrupted"]


def test_the_programs_own_ctrl_c_handler_is_put_back_and_called_once_the_turn_has_ended(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, SLEEP, {"wait": 30}])
    calls, log = [], tmp_path / "log.jsonl"

    def mine(signum, frame):  # what the log says by the time the program hears of the Ctrl+C, and of where it hit
        calls.append(([turn.status for turn in read_turns(log)], frame is not None))

    before = signal.signal(signal.SIGINT, mine)
    try:
        turn = drive(harness, "go", cwd=repo, log=log, on_event=lambda event: event.kind == "tool" and ctrl_c())
        assert signal.getsignal(signal.SIGINT) is mine
    finally:
        signal.signal(signal.SIGINT, before)
    assert calls == [(["interrupted"], True)] and (turn.status, turn.error) == ("interrupted", "the driver stopped")


def test_a_turn_in_another_thread_leaves_ctrl_c_to_the_program(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    mine, seen, log = signal.getsignal(signal.SIGINT), [], tmp_path / "log.jsonl"
    thread = threading.Thread(target=lambda: drive(
        harness, "go", cwd=repo, log=log, on_event=lambda event: seen.append(signal.getsignal(signal.SIGINT))))
    thread.start()
    thread.join(30)
    assert seen and set(seen) == {mine} and [turn.status for turn in read_turns(log)] == ["completed"]


def test_a_program_that_ignores_ctrl_c_goes_on_ignoring_it_during_a_turn(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    before, seen = signal.signal(signal.SIGINT, signal.SIG_IGN), []
    try:
        turn = drive(harness, "go", cwd=repo,
                     on_event=lambda event: seen.append(signal.getsignal(signal.SIGINT)) or ctrl_c())
    finally:
        signal.signal(signal.SIGINT, before)
    assert turn.status == "completed" and set(seen) == {signal.SIG_IGN}


def test_a_group_that_cannot_be_asked_about_counts_as_still_there(tmp_path, monkeypatch):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED], [STARTED, says("second"), COMPLETED])
    monkeypatch.setattr(driver, "INTERRUPT_WAIT", 0.2)
    killpg, descriptors = os.killpg, len(os.listdir("/dev/fd"))

    def answer(kill, group):  # what asking about the process and about its group says
        def refuse(pid, sig):
            raise PermissionError(1, "Operation not permitted")

        def missing(pid, sig):
            raise ProcessLookupError(3, "No such process")

        monkeypatch.setattr(os, "kill", {"refused": refuse, "missing": missing}[kill])
        monkeypatch.setattr(os, "killpg", lambda pid, sig: {"refused": refuse, "missing": missing}[group](pid, sig)
                            if sig == 0 else killpg(pid, sig))

    answer("refused", "refused")
    worker = Worker(harness, repo, tmp_path / "worker.jsonl")
    with pytest.raises(subprocess.TimeoutExpired):
        worker.send("go")  # the harness ended, and whether its group is gone cannot be told
    assert len(os.listdir("/dev/fd")) == descriptors  # the log and the pipes are closed all the same
    [turn] = worker.turns()
    assert turn.status == "unknown" and worker.recover() == turn
    answer("missing", "refused")  # no such process, and a group that cannot be asked about
    assert worker.recover() == turn
    answer("missing", "missing")
    assert worker.recover().status == "exited"
    monkeypatch.undo()
    assert worker.send("go").answer == "second"


@pytest.mark.parametrize("error", [RuntimeError, KeyboardInterrupt])
def test_an_error_on_its_way_out_is_the_one_that_propagates_when_the_group_is_not_seen_gone(tmp_path, monkeypatch,
                                                                                         error):
    monkeypatch.setattr(driver, "INTERRUPT_WAIT", 0.2)
    harness, repo = scripted(tmp_path, [STARTED, SLEEP, {"wait": 30}])
    killpg, log = os.killpg, tmp_path / "log.jsonl"

    def still_there(pid, sig):  # as where nothing collects what was killed: the group never reads as gone
        if sig:
            killpg(pid, sig)

    def fail(event):
        if event.kind == "tool":
            raise error("in the caller")

    monkeypatch.setattr(os, "killpg", still_there)
    with pytest.raises(error, match="in the caller"):  # and not the TimeoutExpired of the wait for the group
        drive(harness, "go", cwd=repo, on_event=fail, log=log)
    [turn] = read_turns(log)
    assert turn.status == "unknown" and gone(turn.pid)


def test_blank_lines_between_events_do_not_end_the_reading(tmp_path, monkeypatch):
    monkeypatch.setattr(driver, "DRAIN", 0.01)
    command = f"echo; echo {shlex.quote(json.dumps(says('ok')))}; echo '  '; echo; echo '{json.dumps(COMPLETED)}'"
    kinds, log = [], tmp_path / "log.jsonl"
    turn = drive(Shell(command), "go", cwd=tmp_path, log=log,
                 on_event=lambda event: kinds.append(event.kind) or time.sleep(0.05))
    assert (turn.status, turn.answer) == ("completed", "ok")
    # A blank line is no event and no line of the log.
    assert kinds == ["message", "done"] and log.read_text().count('"record": "event"') == 2


def test_env_replaces_the_environment_the_harness_inherits(tmp_path, monkeypatch):
    monkeypatch.setenv("WORKER_TOKEN", "inherited")
    said = json.dumps(says("token: $WORKER_TOKEN")).replace('"', '\\"')
    harness = Shell(f"echo \"{said}\"; echo '{json.dumps(COMPLETED)}'")
    assert drive(harness, "go", cwd=tmp_path).answer == "token: inherited"
    assert drive(harness, "go", cwd=tmp_path, env={"PATH": os.environ["PATH"]}).answer == "token: "
    worker = Worker(harness, tmp_path, tmp_path / "worker.jsonl", env={**os.environ, "WORKER_TOKEN": "its own"})
    assert worker.send("go").answer == "token: its own"


def test_a_prompt_the_harness_never_reads_does_not_block_the_turn(tmp_path):
    turn = drive(Shell("echo '{\"type\": \"turn.completed\"}'"), "x" * 2_000_000, cwd=tmp_path)
    assert turn.status == "completed"


def test_the_scripted_harness_takes_the_prompt_as_it_was_sent(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("Got: $prompt"), COMPLETED])
    prompt = "one\r\ntwo\rthree, caf\u00e9, \u6f22"
    turn = drive(harness, prompt, cwd=repo, env={**os.environ, "PYTHONIOENCODING": "latin-1"})
    assert turn.answer == f"Got: {prompt}"
    assert json.loads((tmp_path / "home" / "session-1.json").read_text(encoding="utf-8"))["prompts"] == [prompt]


def test_a_prompt_that_cannot_be_sent_as_it_is_starts_nothing(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    with pytest.raises(ValueError):  # a file name that is no UTF-8, as os.fsdecode gives it
        drive(harness, f"Fix {os.fsdecode(b'report-' + bytes([255]) + b'.py')}", cwd=repo, log=tmp_path / "log.jsonl")
    assert read_turns(tmp_path / "log.jsonl") == []


def test_a_long_prompt_reaches_the_harness_whole_and_then_its_input_ends(tmp_path):
    counted = ("printf '{\"type\": \"item.completed\", \"item\": {\"type\": \"agent_message\", \"text\": \"%s\"}}\\n'"
               " $(wc -c | tr -d ' '); echo '{\"type\": \"turn.completed\"}'")
    turn = drive(Shell(counted), "x" * 2_000_000, cwd=tmp_path)
    assert (turn.status, turn.answer) == ("completed", "2000000")


def test_a_harness_that_cannot_start_is_a_failed_turn_and_keeps_the_session(tmp_path):
    turn = drive(Codex(command=str(tmp_path / "no-such-codex")), "go", cwd=tmp_path, resume="session-1",
                 log=tmp_path / "log.jsonl")
    assert (turn.status, turn.session_id, turn.pid) == ("failed", "session-1", None)
    assert turn.error.startswith("cannot start codex: ")
    assert read_turns(tmp_path / "log.jsonl") == [turn]


def test_a_start_that_fails_for_any_reason_is_a_failed_turn_with_its_end_in_the_log(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    log = tmp_path / "log.jsonl"
    turn = drive(harness, "go", cwd=repo, log=log, env={"PATH": os.environ["PATH"], "WORKERS": 4})  # no string
    assert (turn.status, turn.pid) == ("failed", None) and turn.error.startswith("cannot start scripted: ")
    assert read_turns(log) == [turn] and drive(harness, "go", cwd=repo, log=log).answer == "first"


@pytest.mark.parametrize("length, kept", [(128, True), (129, False)])
def test_a_session_id_is_kept_up_to_128_characters(tmp_path, length, kept):
    started = {"type": "thread.started", "thread_id": "s" * length}
    turn = drive(Shell(f"echo '{json.dumps(started)}'; echo '{json.dumps(COMPLETED)}'"), "go", cwd=tmp_path)
    assert turn.session_id == ("s" * length if kept else None)


def test_lines_that_are_not_events_are_kept_as_text_and_an_id_that_reads_as_an_option_is_not_kept(tmp_path):
    harness, repo = scripted(tmp_path, [{"text": "warning: config ignored"}, {"text": "[1, 2]"}, {"text": "[" * 5000},
                                        {"type": "thread.started", "thread_id": "--dangerously-bypass"},
                                        {"type": "thread.started", "thread_id": 7}, says("ok"), COMPLETED])
    events = []
    turn = drive(harness, "go", cwd=repo, on_event=events.append)
    assert [(event.kind, event.text[:23]) for event in events] == [
        ("other", "warning: config ignored"), ("other", "[1, 2]"), ("other", "[" * 23),
        ("other", "--dangerously-bypass"), ("other", ""), ("message", "ok"), ("done", "")]
    assert (turn.status, turn.session_id) == ("completed", None)


def test_a_line_with_bytes_that_are_no_utf_8_is_kept_as_text_and_never_read_as_an_event(tmp_path):
    events, log = [], tmp_path / "log.jsonl"
    damaged = Shell("""printf '{"type": "turn.completed", "note": "\\377"}\\n'""")  # \377: the byte 0xff
    turn = drive(damaged, "go", cwd=tmp_path, on_event=events.append, log=log)
    shown = '{"type": "turn.completed", "note": "\ufffd"}'
    assert turn.status == "exited" and events == [Event("other", shown)]
    assert json.loads(log.read_text().splitlines()[2]) == {"turn": 1, "record": "event", "cut": True, "line": shown}


def test_a_timeout_that_is_no_number_of_seconds_starts_nothing(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    with pytest.raises(ValueError, match="timeout"):  # NaN compares false with every time: it would never run out
        drive(harness, "go", cwd=repo, timeout=float("nan"), log=tmp_path / "log.jsonl")
    assert read_turns(tmp_path / "log.jsonl") == []
    assert drive(harness, "go", cwd=repo, timeout=float("inf")).status == "completed"


def test_a_line_over_the_limit_is_cut_once_and_no_piece_of_it_is_read_as_an_event(tmp_path):
    # A line whose start alone, and whose end alone, would read as a final event.
    long = json.dumps(COMPLETED) + " " * (driver.MAX_LINE + 500_000) + json.dumps(COMPLETED)
    harness, repo = scripted(tmp_path, [STARTED, {"text": long}, says("after")])
    events = []
    turn = drive(harness, "go", cwd=repo, on_event=events.append, log=tmp_path / "log.jsonl")
    assert [(event.kind, event.text) for event in events] == [
        ("session", "session-1"), ("other", json.dumps(COMPLETED)), ("message", "after")]  # what is kept of it
    assert turn.status == "exited"
    cut = [json.loads(line) for line in (tmp_path / "log.jsonl").read_text().splitlines()][4]
    assert (cut["record"], cut["cut"], cut["line"]) == ("event", True, json.dumps(COMPLETED))


def test_a_deeply_nested_usage_record_never_leaves_a_turn_without_its_end(tmp_path):
    (tmp_path / "line").write_text('{"type": "turn.completed", "usage": ' + '{"a": ' * 3000 + "1" + "}" * 3001)
    turn = drive(Shell("cat line"), "go", cwd=tmp_path, log=tmp_path / "log.jsonl")
    # Where this Python can read a record that deep the turn completed; where it cannot, the line was no event.
    # Which of the two happens depends on the Python: this pins only that the turn gets its end either way.
    assert turn.status in ("completed", "exited") and read_turns(tmp_path / "log.jsonl") == [turn]


def test_an_end_in_the_log_whose_usage_json_cannot_hold_does_not_close_a_turn(tmp_path):
    log = tmp_path / "worker.jsonl"
    end = ('{"turn": 1, "record": "end", "status": "completed", "session_id": "s1", "answer": "ok", "error": null, '
           '"exit_code": 0, "usage": {"output_tokens": %s}, "pid": 4242}\n')
    log.write_text('{"turn": 1, "record": "launch", "resume": null}\n' + end % "NaN" + end % "1e999")
    assert read_turns(log) == [Turn("unknown")]
    with open(log, "a", encoding="utf-8") as file:
        file.write(end % "5")
    assert read_turns(log) == [Turn("completed", "s1", "ok", None, 0, {"output_tokens": 5}, 4242)]


@pytest.mark.parametrize("line", ['\u00a0{"type": "turn.completed"}', '{"type": "turn.completed"}\u2028',
                                  '\x0c{"type": "turn.completed"}', '{"type": "turn.completed"}\x1f',
                                  '{"type": "turn.completed", "note": NaN}',
                                  '{"type": "turn.completed", "usage": {"output_tokens": -Infinity}}',
                                  '{"type": "turn.failed", "type": "turn.completed"}',
                                  '{"type": "turn.completed", "usage": {"output_tokens": 1, "output_tokens": 2}}'])
def test_a_line_that_json_does_not_allow_is_kept_as_text_and_decides_nothing(tmp_path, line):
    (tmp_path / "line").write_text(f" \t{line} \r\n", encoding="utf-8")  # only JSON's own whitespace is taken off
    events = []
    turn = drive(Shell("cat line"), "go", cwd=tmp_path, on_event=events.append)
    assert turn.status == "exited" and events == [Event("other", line)]


def test_an_end_in_the_log_that_json_does_not_allow_does_not_close_a_turn(tmp_path):
    log = tmp_path / "worker.jsonl"
    end = ('{"turn": 1, "record": "end", "status": "completed", "session_id": "s1", "answer": "ok", "error": null, '
           '"exit_code": 0, "usage": null, "pid": 4242, "note": %s}\n')
    log.write_text('{"turn": 1, "record": "launch", "resume": null}\n' + end % "NaN" + end % "-Infinity")
    assert read_turns(log) == [Turn("unknown")]
    with open(log, "a", encoding="utf-8") as file:
        file.write(end % "1")
    assert read_turns(log) == [Turn("completed", "s1", "ok", None, 0, None, 4242)]


def test_what_on_event_does_to_an_event_does_not_change_the_turn(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("done"), COMPLETED])
    log, fail = tmp_path / "log.jsonl", []

    def meddle(event):
        if event.kind == "done":
            event.raw["usage"]["output_tokens"] = object()  # nothing a log can hold
            if fail:
                raise RuntimeError("the display broke")

    turn = drive(harness, "go", cwd=repo, on_event=meddle, log=log)
    assert (turn.status, turn.usage) == ("completed", COMPLETED["usage"]) and read_turns(log) == [turn]
    fail.append(True)
    with pytest.raises(RuntimeError, match="the display broke"):  # and not an error from writing the end
        drive(harness, "go", cwd=repo, on_event=meddle, log=log, resume=turn.session_id)
    assert [(turn.status, turn.usage) for turn in read_turns(log)] == [("completed", COMPLETED["usage"])] * 2


@pytest.mark.parametrize("part", [0, 40], ids=["none of the record", "a part of the record"])
def test_a_log_that_refuses_the_record_of_the_final_event_does_not_lose_the_turns_end(tmp_path, unwritable, part):
    harness, repo = scripted(tmp_path, [STARTED, says("done"), COMPLETED])
    log, refused = tmp_path / "log.jsonl", []
    unwritable(lambda data: b"turn.completed" in data and not refused and not refused.append(data), part)
    with pytest.raises(OSError, match="write 1$"):
        drive(harness, "go", cwd=repo, log=log)
    # The event's record is missing or cut, the end is on a line of its own, and the turn ended as the event said.
    [turn] = read_turns(log)
    assert (turn.status, turn.answer) == ("completed", "done")
    assert refused[0][:part] in log.read_bytes().split(b"\n")


def test_a_log_that_stays_unwritable_keeps_the_harness_from_nothing_and_the_first_error_propagates(
        tmp_path, monkeypatch, unwritable, started):
    harness, repo = scripted(tmp_path, [STARTED, SLEEP, {"wait": 30}])
    log, full, began = tmp_path / "log.jsonl", [], time.monotonic()
    # From the first line of output on, no record can be written: not the lines read during the stop, not the end.
    unwritable(lambda data: bool(full) or b'"record": "event"' in data and not full.append(data))
    with pytest.raises(OSError, match="write 1$"):
        drive(harness, "go", cwd=repo, log=log)
    assert started[0].returncode is not None and gone(started[0].pid, wait=0) and time.monotonic() - began < 5
    with pytest.raises(ChildProcessError):  # it is collected: nothing of it is left for this program to wait for
        os.waitpid(started[0].pid, os.WNOHANG)
    monkeypatch.undo()
    worker = Worker(harness, repo, log)
    [turn] = worker.turns()
    assert (turn.status, turn.session_id) == ("unknown", "session-1") and worker.recover().status == "exited"


def test_a_launch_and_its_end_that_cannot_be_logged_raise_the_first_error_and_start_nothing(tmp_path, unwritable,
                                                                                            started):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    unwritable(lambda data: True)
    with pytest.raises(OSError, match="write 1$"):
        drive(harness, "go", cwd=repo, log=tmp_path / "log.jsonl")
    assert not started and read_turns(tmp_path / "log.jsonl") == []


def test_an_end_that_cannot_be_logged_is_raised_once_the_harness_is_collected(tmp_path, unwritable, started):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    unwritable(lambda data: b'"record": "end"' in data)
    with pytest.raises(OSError, match="write 1$"):
        drive(harness, "go", cwd=repo, log=tmp_path / "log.jsonl")
    assert started[0].returncode is not None and gone(started[0].pid, wait=0)
    assert [turn.status for turn in read_turns(tmp_path / "log.jsonl")] == ["unknown"]


def test_a_program_that_ignores_sigchld_cannot_drive_a_harness(tmp_path, started):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    before = signal.signal(signal.SIGCHLD, signal.SIG_IGN)  # the system then collects every child as it ends
    try:
        with pytest.raises(OSError, match="SIGCHLD"):
            drive(harness, "go", cwd=repo, log=tmp_path / "log.jsonl")
    finally:
        signal.signal(signal.SIGCHLD, before)
    assert not started and not (tmp_path / "log.jsonl").exists()


def test_a_usage_record_that_json_cannot_hold_is_left_out_of_the_turn(tmp_path):
    (tmp_path / "line").write_text('{"type": "turn.completed", "usage": {"input_tokens": 1e999}}')
    turn = drive(Shell("cat line"), "go", cwd=tmp_path, log=tmp_path / "log.jsonl")
    assert (turn.status, turn.usage) == ("completed", None) and read_turns(tmp_path / "log.jsonl") == [turn]
    assert "Infinity" not in (tmp_path / "log.jsonl").read_text()


@pytest.mark.parametrize("error", [RuntimeError, KeyboardInterrupt])
def test_an_error_from_on_event_stops_the_harness_and_propagates(tmp_path, error, exit_is):
    harness, repo = scripted(tmp_path, [STARTED, SLEEP, {"wait": 30}])

    def refuse(event):
        if event.kind == "tool":
            raise error("the display broke")

    with pytest.raises(error, match="the display broke"):
        drive(harness, "go", cwd=repo, on_event=refuse, log=tmp_path / "log.jsonl")
    [turn] = read_turns(tmp_path / "log.jsonl")
    assert (turn.status, turn.error, turn.session_id) == ("interrupted", "the driver stopped", "session-1")
    assert gone(turn.pid)


def test_an_adapter_that_raises_ends_the_driving_at_once_and_leaves_nothing_running(tmp_path):
    class Broken(Codex):
        def parse(self, event):
            if event["type"] == "item.started":
                raise RuntimeError("an event the adapter did not expect")
            return super().parse(event)

    harness, repo = scripted(tmp_path, [STARTED, SLEEP, {"wait": 30}], like=Broken())
    log, descriptors = tmp_path / "log.jsonl", len(os.listdir("/dev/fd"))
    with pytest.raises(RuntimeError, match="did not expect"):
        drive(harness, "go", cwd=repo, log=log)
    [turn] = read_turns(log)  # with no end: the driver does not go on with an adapter that breaks its contract
    assert turn.status == "unknown" and gone(turn.pid, wait=0)
    with pytest.raises(ChildProcessError):  # it is collected: nothing of it is left for this program to wait for
        os.waitpid(turn.pid, os.WNOHANG)
    assert len(os.listdir("/dev/fd")) == descriptors  # the log and the pipes are closed all the same
    assert Worker(harness, repo, log).recover().status == "exited"  # so the turn can be closed at once


def test_a_process_id_that_cannot_be_logged_still_stops_the_harness_and_ends_the_turn(tmp_path, monkeypatch):
    harness, repo = scripted(tmp_path, [STARTED, {"wait": 30}])
    synced, fsync = [], os.fsync

    def fail(descriptor):  # the launch record is synced; the record of the process id, the next step, is not
        synced.append(descriptor)
        if len(synced) == 2:
            raise OSError(28, "No space left on device")
        fsync(descriptor)

    monkeypatch.setattr(os, "fsync", fail)
    began = time.monotonic()
    with pytest.raises(OSError, match="No space left"):
        drive(harness, "go", cwd=repo, log=tmp_path / "log.jsonl")
    [turn] = read_turns(tmp_path / "log.jsonl")
    assert (turn.status, turn.error) == ("interrupted", "the driver stopped")
    assert gone(turn.pid) and time.monotonic() - began < 5


def test_the_log_holds_the_launch_before_the_process_and_every_line_it_printed(tmp_path, monkeypatch):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    log, flushed, fsync = tmp_path / "state" / "worker.jsonl", [], os.fsync
    # What the log's last line is each time the driver has the system write the file to disk.
    monkeypatch.setattr(os, "fsync", lambda fd: flushed.append(json.loads(log.read_text().splitlines()[-1])["record"])
                        or fsync(fd))
    turn = drive(harness, "Add the travel total.", cwd=repo, log=log)
    assert flushed == ["launch", "started", "session", "end"]  # each on disk before the driver goes on
    records = [json.loads(line) for line in log.read_text().splitlines()]
    assert [record["record"] for record in records] == ["launch", "started", "session", "event", "event", "event",
                                                        "end"]
    assert records[0] == {"turn": 1, "record": "launch", "harness": "scripted", "argv": harness.argv(),
                          "cwd": str(repo), "resume": None, "prompt": "Add the travel total."}
    assert records[1] == {"turn": 1, "record": "started", "pid": turn.pid}
    assert records[2] == {"turn": 1, "record": "session", "id": "session-1"}  # on disk before the line it came in
    assert json.loads(records[3]["line"]) == {"type": "thread.started", "thread_id": "session-1"}
    assert records[-1] == {"turn": 1, "record": "end", "status": "completed", "session_id": "session-1",
                           "answer": "first", "error": None, "exit_code": 0, "usage": COMPLETED["usage"],
                           "pid": turn.pid}
    assert read_turns(log) == [turn]
    drive(harness, "go", cwd=repo, log=log)
    assert {json.loads(line)["turn"] for line in log.read_text().splitlines()[len(records):]} == {2}
    assert read_turns(tmp_path / "missing.jsonl") == []


def test_a_cut_last_line_is_skipped_and_the_next_record_starts_on_its_own_line(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED], [STARTED, says("second"), COMPLETED])
    log = tmp_path / "worker.jsonl"
    first = drive(harness, "go", cwd=repo, log=log)
    with open(log, "a", encoding="utf-8") as file:
        file.write('{"record": "launch", "harness": "scr')  # the process died while writing this
    second = drive(harness, "go", cwd=repo, resume=first.session_id, log=log)
    lines = log.read_text().splitlines()  # the cut line stands alone: the next launch is not glued to it and lost
    assert json.loads(lines[lines.index('{"record": "launch", "harness": "scr') + 1])["record"] == "launch"
    with open(log, "a", encoding="utf-8") as file:
        file.write('[1]\n{"turn": 2, "record": "end", "status": "finished"}\n'
                   '{"turn": 2, "record": "started", "pid": "12"}\n')
    assert read_turns(log) == [first, second]


def test_an_end_record_that_is_not_whole_or_not_its_turns_own_does_not_close_a_turn(tmp_path):
    log = tmp_path / "worker.jsonl"
    end = {"turn": 1, "record": "end", "status": "completed", "session_id": "s1", "answer": "ok", "error": None,
           "exit_code": 0, "usage": None, "pid": 4242}
    records = [{"turn": 1, "record": "launch", "resume": None}, {"turn": 1, "record": "started", "pid": 10 ** 30},
               {"record": "started", "pid": 4141}, {"turn": 1, "record": "started", "pid": 4242},
               {"turn": 1, "record": "started", "pid": 4343}, {"turn": 1, "record": "end", "status": "completed"},
               {**end, "answer": 3}, {**end, "pid": 10 ** 30}, {**end, "pid": 4343}, {**end, "pid": None},
               {**end, "session_id": 7}, {**end, "status": "unknown"}, {**end, "turn": 99},
               {**end, "turn": True}, {name: value for name, value in end.items() if name != "turn"},
               # fields that contradict the status: an answer or no error on a turn that did not complete, ...
               {**end, "status": "failed", "error": "no"}, {**end, "status": "exited", "answer": None},
               {**end, "error": "but no"},
               {**end, "status": "interrupted", "answer": None, "error": "cancelled", "usage": {"output_tokens": 5}}]
    log.write_text("".join(json.dumps(record) + "\n" for record in records))
    assert read_turns(log) == [Turn("unknown", pid=4242)]  # the first id a process can have is the turn's
    with open(log, "a", encoding="utf-8") as file:
        file.write(json.dumps(end) + "\n" + json.dumps({**end, "status": "failed", "answer": None,
                                                        "error": "late"}) + "\n")
    assert read_turns(log) == [Turn("completed", "s1", "ok", None, 0, None, 4242)]  # and a turn ends once
    # A later turn whose process got the same id is not closed by a second copy of the old end.
    with open(log, "a", encoding="utf-8") as file:
        file.write("".join(json.dumps(record) + "\n" for record in (
            {"turn": 2, "record": "launch", "resume": "s1"}, {"turn": 2, "record": "started", "pid": 4242}, end)))
    assert read_turns(log)[1] == Turn("unknown", "s1", pid=4242)


def test_a_line_that_is_not_utf_8_or_a_record_of_no_kind_the_driver_writes_is_skipped(tmp_path):
    log = tmp_path / "worker.jsonl"
    end = {"turn": 1, "record": "end", "status": "completed", "session_id": "s1", "answer": "ok", "error": None,
           "exit_code": 0, "usage": None, "pid": 4242}
    start = "".join(json.dumps(record) + "\n" for record in (
        {"turn": 1, "record": "launch", "resume": None}, {"turn": 1, "record": "started", "pid": 4242}))
    # The answer of this end holds a byte that is no UTF-8: the line is damaged, and is not read as repaired.
    log.write_bytes(start.encode() + json.dumps(end).encode().replace(b"ok", b"o\xff") + b"\n")
    assert read_turns(log) == [Turn("unknown", pid=4242)]
    log.write_text(start + json.dumps(end) + "\n" + "".join(json.dumps(record) + "\n" for record in (
        {"turn": 2, "record": None}, {"turn": 2, "record": "note"}, {"turn": 2}, {"turn": 2, "record": ["launch"]})))
    assert read_turns(log) == [Turn("completed", "s1", "ok", None, 0, None, 4242)]  # none of them makes a turn
    # An end that names two process ids: JSON would keep the last, the one that fits. Such a line is not read.
    twice = json.dumps({**end, "pid": 4343})[:-1] + ', "pid": 4242}'
    log.write_text(start + twice + "\n")
    assert json.loads(twice)["pid"] == 4242 and read_turns(log) == [Turn("unknown", pid=4242)]
    # A line nested deeper than Python reads is skipped like any other that is not a record.
    log.write_text(start + "[" * 100_000 + "\n" + json.dumps(end) + "\n")
    assert read_turns(log) == [Turn("completed", "s1", "ok", None, 0, None, 4242)]


def test_a_record_with_a_value_of_another_type_still_makes_its_turn_and_the_value_is_left_out(tmp_path):
    log = tmp_path / "worker.jsonl"
    log.write_text("".join(json.dumps(record) + "\n" for record in (
        {"turn": 1, "record": "started", "pid": "4242"}, {"turn": 1, "record": "session", "id": ["s1"]})))
    worker = Worker(Scripted(tmp_path / "script.json", tmp_path / "home"), tmp_path, log)
    assert worker.turns() == [Turn("unknown")] and worker.recover() == Turn("unknown")  # no id to look for
    assert worker.recover(gone=True).status == "exited"


def test_a_record_of_a_turn_whose_launch_line_is_lost_still_makes_an_unknown_turn(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    log = tmp_path / "worker.jsonl"
    log.write_text('{"turn": 1, "record": "launch", "harn\n' + json.dumps(
        {"turn": 1, "record": "started", "pid": 4242}) + "\n")
    assert read_turns(log) == [Turn("unknown", pid=4242)]  # its process may be running
    with pytest.raises(ValueError, match="pid 4242"):
        drive(harness, "go", cwd=repo, log=log)


def test_a_session_id_read_from_the_log_is_checked_before_it_can_reach_a_command_line(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    log = tmp_path / "worker.jsonl"
    end = {"record": "end", "status": "completed", "session_id": None, "answer": "ok", "error": None,
           "exit_code": 0, "usage": None, "pid": 4242}
    log.write_text("".join(json.dumps(record) + "\n" for record in (
        {"turn": 1, "record": "launch", "resume": "--help"}, {"turn": 1, "record": "started", "pid": 4242},
        {"turn": 1, "record": "session", "id": "--dangerously-bypass-approvals-and-sandbox"}, {"turn": 1, **end},
        {"turn": 2, "record": "launch", "resume": "-x"}, {"turn": 2, "record": "started", "pid": 4243},
        {"turn": 2, **end, "pid": 4243})))
    assert [turn.session_id for turn in read_turns(log)] == [None, None]
    worker = Worker(harness, repo, log)
    assert worker.session_id is None and worker.send("go").session_id == "session-1"  # a new session, not `-x`


def test_a_worker_s_session_is_the_newest_one_a_turn_had(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    worker = Worker(harness, repo, tmp_path / "worker.jsonl")
    assert worker.send("go").session_id == "session-1"
    worker.env = {"PATH": os.environ["PATH"], "WORKERS": 4}  # the next turn cannot start
    lost = worker.send("go", fresh=True)  # and has no session: it resumed none and reported none
    assert (lost.status, lost.session_id, worker.session_id) == ("failed", None, "session-1")


def test_a_resumed_turn_that_reports_another_session_id_keeps_the_new_one(tmp_path):
    log = tmp_path / "worker.jsonl"
    moved = Shell("echo '{\"type\": \"thread.started\", \"thread_id\": \"s2\"}'; echo '{\"type\": \"turn.completed\"}'")
    assert drive(moved, "go", cwd=tmp_path, resume="s1", log=log).session_id == "s2"
    assert {"turn": 1, "record": "session", "id": "s2"} in [json.loads(line) for line in log.read_text().splitlines()]
    assert Worker(moved, tmp_path, log).session_id == "s2"


def test_a_turn_resumed_by_a_name_that_is_no_id_still_has_its_end_in_the_log(tmp_path):
    log = tmp_path / "worker.jsonl"
    turn = drive(Shell("exit 3"), "go", cwd=tmp_path, resume="my thread", log=log)
    assert (turn.status, turn.session_id) == ("exited", "my thread")
    [read] = read_turns(log)
    assert (read.status, read.exit_code, read.session_id) == ("exited", 3, None)  # ended; the name is kept as no id
    assert drive(Shell("exit 3"), "go", cwd=tmp_path, log=log).status == "exited"  # so the next turn can start


def test_a_launch_that_could_not_be_logged_starts_nothing_and_leaves_no_unknown_turn(tmp_path, monkeypatch):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    worker, fsync, started = Worker(harness, repo, tmp_path / "worker.jsonl"), os.fsync, []

    def fail(fd):  # the disk fails as the launch is flushed to it: the line is written, the process is not started
        monkeypatch.setattr(os, "fsync", fsync)
        raise OSError(5, "Input/output error")

    monkeypatch.setattr(os, "fsync", fail)
    monkeypatch.setattr(subprocess, "Popen", lambda *args, **options: started.append(args))
    with pytest.raises(OSError, match="Input/output error"):
        worker.send("go")
    monkeypatch.undo()
    assert not started and worker.turns() == [Turn("failed", error="the driver stopped before the harness started")]
    assert worker.recover() is None and worker.send("go").answer == "first"


def test_a_record_belongs_to_the_turn_it_names_and_every_turn_before_that_one_exists(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    log = tmp_path / "worker.jsonl"
    log.write_text("a line that was damaged\n" + json.dumps({"turn": 2, "record": "started", "pid": 4242}) + "\n")
    assert read_turns(log) == [Turn("unknown"), Turn("unknown", pid=4242)]
    with pytest.raises(ValueError, match="never recorded its end"):
        drive(harness, "go", cwd=repo, log=log)
    # A second copy of a launch is not another turn, and no line names a turn beyond its own place in the file.
    end = {"turn": 1, "record": "end", "status": "failed", "session_id": None, "answer": None,
           "error": "cannot start it", "exit_code": None, "usage": None, "pid": None}
    launch = {"turn": 1, "record": "launch", "resume": None}
    log.write_text("".join(json.dumps(record) + "\n" for record in (
        launch, end, launch, {"turn": 9, "record": "started", "pid": 4242})))
    assert read_turns(log) == [Turn("failed", error="cannot start it")]
    log.write_text("".join(json.dumps(record) + "\n" for record in (
        {**launch, "resume": "s1"}, {"turn": 1, "record": "session", "id": "s2"}, {**launch, "resume": "s1"})))
    assert read_turns(log) == [Turn("unknown", "s2")]


def test_an_end_with_no_process_id_closes_a_turn_only_as_failed_to_start_or_recovered(tmp_path):
    log = tmp_path / "worker.jsonl"
    end = {"turn": 1, "record": "end", "status": "completed", "session_id": None, "answer": "ok", "error": None,
           "exit_code": 0, "usage": None, "pid": None}
    log.write_text(json.dumps({"turn": 1, "record": "launch", "resume": None}) + "\n" + json.dumps(end) + "\n")
    assert read_turns(log) == [Turn("unknown")]  # a turn that completed had a process
    failed = {**end, "status": "failed", "answer": None, "error": "cannot start it"}
    with open(log, "a", encoding="utf-8") as file:
        file.write(json.dumps(failed) + "\n")
    assert read_turns(log) == [Turn("unknown")]  # nor did a turn with an exit code go without one
    closing = {**failed, "exit_code": None}
    with open(log, "a", encoding="utf-8") as file:  # nor does one close it that lacks a field
        file.write("".join(json.dumps({name: value for name, value in closing.items() if name != missing}) + "\n"
                           for missing in ("exit_code", "answer", "usage", "error", "session_id", "pid")))
    assert read_turns(log) == [Turn("unknown")] and Worker(Codex(), tmp_path, log).recover() == Turn("unknown")
    with open(log, "a", encoding="utf-8") as file:
        file.write(json.dumps(closing) + "\n")
    assert read_turns(log) == [Turn("failed", error="cannot start it")]


@pytest.mark.parametrize("trace", [{"record": "started", "pid": "4242"}, {"record": "session", "id": "s1"},
                                   {"record": "event", "line": "{}"}], ids=["started", "session", "event"])
def test_a_turn_whose_process_left_a_trace_in_the_log_is_not_read_as_one_that_failed_to_start(tmp_path, trace):
    log = tmp_path / "worker.jsonl"
    failed = {"turn": 1, "record": "end", "status": "failed", "session_id": None, "answer": None,
              "error": "cannot start it", "exit_code": None, "usage": None, "pid": None}
    launch = {"turn": 1, "record": "launch", "resume": None}
    for records in ((launch, {"turn": 1, **trace}, failed), (launch, failed, {"turn": 1, **trace})):
        log.write_text("".join(json.dumps(record) + "\n" for record in records))
        assert [turn.status for turn in read_turns(log)] == ["unknown"]  # a process was there, and may still be
    with open(log, "a", encoding="utf-8") as file:  # what recover() writes for a turn with no process id
        file.write(json.dumps({**failed, "status": "exited", "error": "its outcome was not read"}) + "\n")
    assert [turn.status for turn in read_turns(log)] == ["exited"]


@pytest.mark.parametrize("end", [
    {"status": "completed", "answer": "ok", "error": None, "exit_code": 0, "pid": 4343},
    {"status": "exited", "answer": None, "error": "its outcome was not read", "exit_code": None, "pid": None},
], ids=["of another process", "of no process"])
def test_an_end_that_stands_before_its_turns_process_id_does_not_close_the_turn(tmp_path, end):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    log = tmp_path / "worker.jsonl"
    log.write_text("".join(json.dumps(record) + "\n" for record in (
        {"turn": 1, "record": "launch", "resume": None},
        {"turn": 1, "record": "end", "session_id": None, "usage": None, **end},
        {"turn": 1, "record": "started", "pid": 4242})))
    assert read_turns(log) == [Turn("unknown", pid=4242)]  # process 4242 may still be running
    with pytest.raises(ValueError, match="never recorded its end"):
        Worker(harness, repo, log).send("go")


def test_a_second_driver_on_a_log_is_refused_while_a_turn_runs_there_and_starts_nothing(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, {"until": "go on"}, says("first"), COMPLETED],
                             [STARTED, says("second"), COMPLETED])
    log, seen = tmp_path / "log.jsonl", []

    def second(event):  # while the turn runs: another Worker on its log, as a second orchestrator would make
        if event.kind == "session":
            other = Worker(harness, repo, log)
            for call in (lambda: other.send("me too"), lambda: other.recover(gone=True)):
                with pytest.raises(ValueError, match="a turn is running on the log .*: one driver at a time"):
                    call()
            seen.append(other.recover().status)  # not closed either: its process is there
            (tmp_path / "home" / "go on").touch()

    assert Worker(harness, repo, log).send("go", on_event=second).answer == "first" and seen == ["unknown"]
    assert [turn.status for turn in read_turns(log)] == ["completed"]  # the second driver wrote nothing
    again = Worker(harness, repo, log).send("again")  # the turn has ended, and the log is free
    assert again.answer == "second" and len({turn.session_id for turn in read_turns(log)}) == 1


def test_a_turn_with_no_end_anywhere_in_the_log_stops_new_turns_until_it_is_closed(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    log = tmp_path / "worker.jsonl"
    # Two launches and one end: only a second writer or a damaged file leaves a turn with no end before the last.
    end = {"turn": 2, "record": "end", "status": "failed", "session_id": None, "answer": None,
           "error": "cannot start", "exit_code": None, "usage": None, "pid": None}
    log.write_text("".join(json.dumps(record) + "\n" for record in (
        {"turn": 1, "record": "launch", "resume": "session-7"}, {"turn": 2, "record": "launch", "resume": None},
        end)))
    worker = Worker(harness, repo, log)
    assert [turn.status for turn in worker.turns()] == ["unknown", "failed"]
    with pytest.raises(ValueError, match="never recorded its end"):
        worker.send("go")
    assert worker.recover() == Turn("unknown", "session-7")
    assert worker.recover(gone=True).status == "exited"
    assert [turn.status for turn in worker.turns()] == ["exited", "failed"]
    assert worker.send("go", fresh=True).answer == "first"


def test_a_worker_resumes_its_session_and_a_new_worker_on_the_same_log_continues_it(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED], [STARTED, says("second"), COMPLETED],
                             [STARTED, says("third: $prompt"), COMPLETED])
    worker = Worker(harness, repo, tmp_path / "worker.jsonl")
    assert worker.session_id is None and worker.turns() == [] and worker.interrupt() is False
    assert [worker.send("one").answer, worker.send("two").answer] == ["first", "second"]
    restarted = Worker(harness, repo, tmp_path / "worker.jsonl")
    assert restarted.session_id == "session-1" and restarted.recover() is None
    assert restarted.send("three").answer == "third: three"
    assert [turn.status for turn in restarted.turns()] == ["completed"] * 3


def test_a_worker_bounds_each_turn_with_its_timeout(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, {"wait": 30}])
    turn = Worker(harness, repo, tmp_path / "worker.jsonl", timeout=0.3).send("go")
    assert (turn.status, turn.error) == ("interrupted", "timed out after 0.3 s")


def test_a_worker_can_start_a_fresh_session_when_the_harness_lost_the_old_one(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED], [STARTED, says("second"), COMPLETED])
    worker = Worker(harness, repo, tmp_path / "worker.jsonl")
    assert worker.send("one").session_id == "session-1"
    (tmp_path / "home" / "session-1.json").write_text("lost")
    lost = worker.send("two")
    assert (lost.status, lost.session_id) == ("exited", "session-1") and "no session session-1" in lost.error
    assert worker.send("two", fresh=True).session_id == "session-2" and worker.session_id == "session-2"
    assert worker.send("three").answer == "second"  # the new session is the one resumed from here on


def test_a_worker_runs_one_turn_at_a_time_and_interrupt_stops_it_from_another_thread(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, SLEEP, {"wait": 30}], [STARTED, says("resumed"), COMPLETED])
    worker = Worker(harness, repo, tmp_path / "worker.jsonl")
    running, turns = threading.Event(), []
    thread = threading.Thread(target=lambda: turns.append(
        worker.send("go", on_event=lambda event: event.kind == "tool" and running.set())))
    thread.start()
    assert running.wait(10)
    with pytest.raises(ValueError, match="already running"):
        worker.send("another")
    assert worker.recover() is None  # the unfinished turn runs here; it is not lost
    assert worker.interrupt() is True
    thread.join(10)
    assert turns[0].status == "interrupted" and worker.send("go on").answer == "resumed"


def test_a_ctrl_c_before_the_turn_starts_does_not_leave_the_worker_taken(tmp_path, monkeypatch):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    worker = Worker(harness, repo, tmp_path / "worker.jsonl")

    def interrupted(resume=None):  # Ctrl+C arrives as the command line is built: nothing is held back yet
        raise KeyboardInterrupt

    with monkeypatch.context() as patched:
        patched.setattr(harness, "argv", interrupted)
        with pytest.raises(KeyboardInterrupt):
            worker.send("go")
    assert worker.turns() == [] and worker.interrupt() is False and worker.send("go").answer == "first"


@interruptible
def test_a_ctrl_c_during_a_turn_does_not_leave_the_worker_taken(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, SLEEP, {"wait": 30}], [STARTED, says("second"), COMPLETED])
    worker = Worker(harness, repo, tmp_path / "worker.jsonl")
    with pytest.raises(KeyboardInterrupt):
        worker.send("go", on_event=lambda event: event.kind == "tool" and ctrl_c())
    assert [turn.status for turn in worker.turns()] == ["interrupted"] and worker.recover() is None
    assert worker.interrupt() is False and worker.send("again").answer == "second"


def test_of_sends_that_come_at_the_same_moment_one_runs_its_turn_and_the_rest_are_refused_at_once(tmp_path,
                                                                                                  monkeypatch):
    calls, running, refused, go_on = 8, threading.Semaphore(0), threading.Semaphore(0), threading.Event()

    def turn(*args, **options):  # in the place of drive(): a turn that runs until the test lets it end
        running.release()
        go_on.wait(10)
        return Turn("completed")

    def send(together):
        together.wait()
        try:
            worker.send("go")
        except ValueError:
            refused.release()

    monkeypatch.setattr(driver, "drive", turn)
    worker = Worker(Codex(), tmp_path, tmp_path / "worker.jsonl")
    for _ in range(50):
        together = threading.Barrier(calls, timeout=10)
        threads = [threading.Thread(target=send, args=(together,)) for _ in range(calls)]
        for thread in threads:
            thread.start()
        # One call runs its turn, and every other is refused while that turn still runs.
        assert running.acquire(timeout=5) and all(refused.acquire(timeout=5) for _ in range(calls - 1))
        assert worker.interrupt() is True
        go_on.set()
        for thread in threads:
            thread.join(timeout=10)
        assert worker.interrupt() is False  # the turn is over and the worker free again
        go_on.clear()


LOST_DRIVER = """
import json, os, sys
from agent.ext.orchestration.harness import Codex, Worker
class Command(Codex):
    def argv(self, resume=None):
        return json.loads(sys.argv[1])
Worker(Command(), sys.argv[2], sys.argv[3]).send(
    "Add the travel total.", on_event=lambda event: event.kind == "tool" and os._exit(1))
"""


def lose_the_driver(harness, cwd, log):
    """Start a turn from another process, which dies as soon as the harness starts a command. The harness runs on."""
    lost = subprocess.run([sys.executable, "-c", LOST_DRIVER, json.dumps(harness.argv()), str(cwd), str(log)],
                          cwd=ROOT, timeout=60)
    assert lost.returncode == 1


def test_a_turn_whose_driver_died_is_unknown_until_its_process_is_gone_and_then_its_session_resumes(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, SLEEP, {"until": "stop"}],
                             [STARTED, says("The total was added before the stop."), COMPLETED])
    log = tmp_path / "worker.jsonl"
    lose_the_driver(harness, repo, log)
    worker = Worker(harness, repo, log)
    [turn] = worker.turns()
    assert (turn.status, turn.session_id, turn.exit_code) == ("unknown", "session-1", None)
    try:
        assert not gone(turn.pid, wait=0)  # the harness outlived the driver that started it
        with pytest.raises(ValueError, match=f"pid {turn.pid}.*may still be running"):
            worker.send("Now run the tests.")
        with pytest.raises(ValueError, match="never recorded its end"):
            drive(harness, "Now run the tests.", cwd=repo, log=log)  # nor without a Worker
        assert worker.recover() == turn and worker.turns() == [turn]  # still unknown: the process exists
    finally:
        (tmp_path / "home" / "stop").touch()  # the host ends it; the driver never signals an id read from a file
    assert gone(turn.pid)
    closed = recovered(worker)
    assert (closed.status, closed.session_id, closed.answer, closed.exit_code) == ("exited", "session-1", None, None)
    assert closed.error == "the driver stopped before this turn ended; its outcome was not read"
    assert worker.turns() == [closed] and worker.recover() is None
    assert worker.send("What did you finish?").answer == "The total was added before the stop."


def test_a_turn_stays_unknown_while_anything_is_left_of_its_process_group(tmp_path):
    # The harness starts a job that outlives it: the job waits for a file, the harness exits soon after the driver.
    left = Shell(f"{LEFT} echo {shlex.quote(json.dumps(SLEEP))}; sleep 0.2")
    log = tmp_path / "worker.jsonl"
    lose_the_driver(left, tmp_path, log)
    worker = Worker(left, tmp_path, log)
    [turn] = worker.turns()
    try:
        assert gone(turn.pid)  # the harness itself has ended
        assert worker.recover() == turn  # and its job, in its process group, has not
    finally:
        (tmp_path / "stop").touch()
    assert recovered(worker).status == "exited"


def test_a_launch_with_no_process_id_stays_unknown_until_the_host_says_the_process_is_gone(tmp_path):
    harness, repo = scripted(tmp_path, [STARTED, says("first"), COMPLETED])
    log = tmp_path / "worker.jsonl"
    log.write_text(json.dumps({"turn": 1, "record": "launch", "harness": "scripted", "resume": None,
                               "prompt": "go"}) + "\n")
    worker = Worker(harness, repo, log)
    assert worker.recover() == Turn("unknown") and worker.turns() == [Turn("unknown")]
    with pytest.raises(ValueError, match="pid None"):
        worker.send("go")
    with pytest.raises(ValueError, match="pid None"):
        drive(harness, "go", cwd=repo, log=log)
    assert worker.recover(gone=True).status == "exited"
    assert worker.send("go").answer == "first"


def test_gone_closes_a_turn_whose_process_id_is_still_listed_and_the_newest_unknown_turn_first(tmp_path):
    log, mine = tmp_path / "worker.jsonl", os.getpid()  # an id that is listed: by now another process has it
    log.write_text("".join(json.dumps(record) + "\n" for record in (
        {"turn": 1, "record": "launch", "resume": None}, {"turn": 1, "record": "started", "pid": mine},
        {"turn": 2, "record": "launch", "resume": None}, {"turn": 2, "record": "started", "pid": mine})))
    worker = Worker(Codex(), tmp_path, log)
    assert worker.recover() == Turn("unknown", pid=mine)
    assert worker.recover(gone=True).status == "exited"
    assert [turn.status for turn in worker.turns()] == ["unknown", "exited"]
    assert worker.recover(gone=True).status == "exited" and worker.recover() is None
