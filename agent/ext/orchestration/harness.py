"""Drive a harness, such as Claude Code or the Codex CLI, as a worker: one process for each turn.

A harness is a whole agent program with its own loop, tools and stored sessions, run as a process of its own.
`drive(harness, prompt, cwd=...)` starts it for one turn with the prompt as its standard input, reads the
events it prints as JSON lines and returns a `Turn`. An adapter builds the command line and reads each raw event
as `Event`s of six kinds, so the driver treats every harness alike: `ClaudeCode`, `Codex`, `Antigravity`,
`Cookbook` for the agent this package builds, and `Scripted` for tests. Four rules hold for all of them:

- The harness names its session. The driver keeps the newest id the events report, and `resume=` sends the next
  turn to that session in a new process. An id that a command line could read as an option is not kept.
- A turn is `completed` only when a final event says so. A process that exits without one is `exited`, whatever
  its exit code, and a final event that reports an error is `failed`.
- An interrupt (`cancel` set, `timeout` passed, or Ctrl+C here) signals the harness's process group: SIGINT
  first, the signal a terminal's Ctrl+C sends, then SIGTERM and SIGKILL. The turn is `interrupted`, unless a
  final event had already decided it. A group is signaled only until its harness is collected: after that its
  id may be another's. A Ctrl+C is held back until the turn's end is logged, and raised then.
- With `log=`, the launch is on disk before the process starts and the end after nothing is left of its group.
  A turn the log shows launched and not ended is `unknown`: its process may still be running, and no other turn
  starts on that log. The log is locked while a turn runs, so a second driver on it, in this program or in
  another, raises ValueError and starts nothing.

`Worker(harness, cwd, log)` is one harness in one directory with such a log. `send()` resumes the newest session
id the log holds, also after a restart, and `recover()` closes an `unknown` turn once neither a process nor a
process group is found under its process id. One driver at a time owns a log: the lock refuses a second one
while its owner lives, and the `unknown` turn refuses it once the owner is gone and its harness may not be. The
harness inherits this process's environment unless `env` is given, credentials included. Prompts,
events and answers are stored in the log as text. POSIX only. See docs/phase27-orchestration.md.
"""

from collections import deque
import contextlib
from dataclasses import dataclass, field, replace
import json
import math
import os
from pathlib import Path
import re
import selectors
import signal
import subprocess
import sys
import tempfile
import threading
import time
from typing import Callable, Iterator

try:
    import fcntl
except ImportError:  # not POSIX, where no harness is driven either
    fcntl = None

AVAILABLE = os.name == "posix"  # process groups and their signals
INTERRUPT_WAIT = 5  # seconds a harness gets after each signal of an interrupt
LINGER = 10  # seconds a harness may run on after its last final event, or after closing its output, until stopped
DRAIN = 1  # seconds the output is still read after the harness has ended, if something else holds it open
POLL = 0.1  # seconds between checks of the cancel event and the timeout
MAX_LINE = 1_000_000  # bytes of one line of output; a longer one is cut there and kept as text, never as an event
STDERR_KEPT = 500  # bytes read from the end of the harness's stderr, for the error of a turn that just exited
CHUNK = 65536  # bytes read from the pipe at a time
ROUND = 1 << 20  # bytes after which a round reads no more of the pipe: what a pipe holds, by the systems' defaults
BLANK = " \t\r\n"  # the whitespace JSON has, taken off a line of output
RECORDS = ("launch", "started", "session", "event", "end")  # the kinds of record the driver writes to a log
ENDED = ("completed", "failed", "interrupted", "exited")  # how a turn the driver watched can end
SESSION_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}")  # an id that is safe as a command-line argument


@dataclass(frozen=True)
class Event:
    """One thing a harness reported, in the driver's words.

    `kind` is `session`, with the harness's session id in `text`; `message`, with the assistant's text; `tool`,
    with the name or command of a call that started; `done`, the final event of a turn that succeeded, with the
    answer when that event holds it; `failed`, the final event of one that did not, with the error; or `other`,
    which is everything else, a line that is not a JSON object included, with that line in `text`. `raw` is the
    event as the harness printed it.
    """

    kind: str
    text: str = ""
    raw: dict = field(default_factory=dict)


@dataclass(frozen=True)
class Turn:
    """How one turn ended. Only `completed` means the harness said it finished.

    `status` is `completed`, a final event reported success; `failed`, a final event reported an error, or the
    process could not start; `interrupted`, the driver stopped it; `exited`, the process ended with no final
    event; or `unknown`, read from a log that shows the launch and no end. `session_id` is the newest id the
    harness reported, or the one resumed. `answer` is set only when completed: the final event's text, or the last
    message before it. `usage` is the final event's own usage record, in the harness's field names.
    """

    status: str
    session_id: str | None = None
    answer: str | None = None
    error: str | None = None
    exit_code: int | None = None
    usage: dict | None = None
    pid: int | None = None


class ClaudeCode:
    """Claude Code without its terminal: `claude -p --output-format stream-json`, the prompt on standard input.

    The `system` event with subtype `init` carries the session id, and the `result` event ends a turn. It is done
    only with `is_error` false and the subtype `success`, since a failed turn's subtype can read `success` too.
    A `result` whose `origin` is a `task-notification` ends no turn: a resumed session prints one, with no answer,
    for a background command the turn before left, and goes on to the prompt.
    `args` are more options, such as `["--model", "sonnet"]`. No one is at a terminal to answer a permission
    prompt, so what a call that would ask may do is set there too, with `--permission-mode` or `--allowedTools`.
    """

    name = "claude"

    def __init__(self, *, command: str = "claude", args: list[str] = ()):
        self.command, self.args = command, list(args)

    def argv(self, resume: str | None = None) -> list[str]:
        return [self.command, "-p", "--output-format", "stream-json", "--verbose",
                *(["--resume", resume] if resume else []), *self.args]

    def parse(self, event: dict) -> list[Event]:
        kind, subtype = event.get("type"), _text(event.get("subtype"))
        if kind == "system" and subtype == "init":
            return [Event("session", _text(event.get("session_id")), event)]
        origin = event.get("origin")
        if kind == "result" and isinstance(origin, dict) and origin.get("kind") == "task-notification":
            return [Event("other", raw=event)]
        if kind == "result" and event.get("is_error") is False and subtype == "success":
            return [Event("done", _text(event.get("result")), event)]
        if kind == "result":
            return [Event("failed", _text(event.get("result")) or (subtype if subtype != "success" else ""), event)]
        message = event.get("message")
        blocks = message.get("content") if kind == "assistant" and isinstance(message, dict) else None
        found = []
        for block in blocks if isinstance(blocks, list) else []:
            if not isinstance(block, dict):
                continue
            if block.get("type") == "text" and isinstance(block.get("text"), str):
                found.append(Event("message", block["text"], event))
            elif block.get("type") == "tool_use" and _text(block.get("name")):
                found.append(Event("tool", block["name"], event))
        return found or [Event("other", raw=event)]


class Codex:
    """The Codex CLI without its terminal: `codex exec --json -`, the prompt on standard input.

    `thread.started` carries the session id, `turn.completed` ends a turn that succeeded and `turn.failed` one that
    did not. The final event holds no answer; the answer is the last `agent_message` before it. `args` are options
    of `codex exec`, such as `["-s", "workspace-write"]`; they go before `resume`, which takes fewer of its own.
    """

    name = "codex"

    def __init__(self, *, command: str = "codex", args: list[str] = ()):
        self.command, self.args = command, list(args)

    def argv(self, resume: str | None = None) -> list[str]:
        return [self.command, "exec", *self.args, *(["resume", resume] if resume else []), "--json", "-"]

    def parse(self, event: dict) -> list[Event]:
        kind = event.get("type")
        item = event.get("item") if isinstance(event.get("item"), dict) else {}
        if kind == "thread.started":
            return [Event("session", _text(event.get("thread_id")), event)]
        if kind == "item.completed" and item.get("type") == "agent_message" and isinstance(item.get("text"), str):
            return [Event("message", item["text"], event)]
        if kind == "item.started" and (_text(item.get("command")) or _text(item.get("type"))):
            return [Event("tool", _text(item.get("command")) or item["type"], event)]
        if kind == "turn.completed":
            return [Event("done", raw=event)]
        if kind == "turn.failed":
            error = event.get("error")
            return [Event("failed", _text(error.get("message")) if isinstance(error, dict) else "", event)]
        return [Event("other", raw=event)]


class Antigravity:
    """Antigravity CLI without its terminal: `agy --output-format stream-json`, the prompt on standard input.

    `init` carries the session id, which the CLI calls a conversation id, and `result` ends a turn. It is done only
    when its `status` is `SUCCESS` and it does not stand for a refusal: when the CLI denies an action no one is there
    to approve, the turn can end with that status, the exit code 0, `denied_actions` and no response, and that turn
    failed. The model's text comes in pieces, which the adapter joins into one message when their step is done, and a
    tool step is printed when it starts and again when it ends, which is one call. It holds both between events, so
    each worker needs an adapter of its own.

    `args` are more options, such as `["--model", "gemini-4-hydrogen-low"]`. What a call may do without asking is set
    there too: with no option the CLI runs commands and edits the worker's directory, and
    `["--settings", '{"agentMode": ""}']` denies both.
    """

    name = "antigravity"

    def __init__(self, *, command: str = "agy", args: list[str] = ()):
        self.command, self.args, self._pieces, self._started = command, list(args), [], set()

    def argv(self, resume: str | None = None) -> list[str]:
        return [self.command, "--output-format", "stream-json", *(["--conversation", resume] if resume else []),
                *self.args]

    def parse(self, event: dict) -> list[Event]:
        kind = _text(event.get("event"))
        body = event.get(kind) if isinstance(event.get(kind), dict) else {}
        if kind == "init":
            self._pieces, self._started = [], set()  # a new turn: nothing of one that ended with no result is left
            return [Event("session", _text(event.get("conversation_id")), event)]
        if kind == "step_update" and body.get("step_type") == "agent_response":
            self._pieces.append(_text(body.get("text_delta")))
            if body.get("state") == "DONE":
                text, self._pieces = "".join(self._pieces), []
                if text.strip():
                    return [Event("message", text, event)]
        elif kind == "step_update" and body.get("step_type") == "tool" and _text(body.get("tool_name")):
            step = json.dumps(body.get("step_index"))
            if step not in self._started:
                self._started.add(step)
                return [Event("tool", body["tool_name"], event)]
        elif kind == "result":
            answer, denied = _text(body.get("response")), body.get("denied_actions")
            denied = denied if isinstance(denied, list) else []
            if body.get("status") != "SUCCESS":
                return [Event("failed", _text(body.get("error")), event)]
            if denied and not answer.strip():
                names = [_text(one.get("action")) for one in denied if isinstance(one, dict)]
                return [Event("failed", "denied: " + ", ".join(names), event)]
            return [Event("done", answer, event)]
        return [Event("other", raw=event)]


class Cookbook:
    """The agent this package builds, without its chat: `python -m agent --events`, the prompt on standard input.

    The `session` event carries the session id, and the `result` event ends a turn: `completed` with the answer,
    or `failed` with the error. `sessions` is the SQLite file its conversations are kept in; name one outside
    the worker's directory, where it would count among the files the worker changed. `args` are more options of
    the command line, such as `["--model", "openai/gpt-5.5", "--write"]`. No one is at a terminal, so a tool
    call that needs approval is rejected. The command reads its settings, the API key among them, from the
    environment the worker gives it and from no `.env`. The package that runs is this one: Python starts
    isolated (`-I`), so neither the worker's directory nor `PYTHONPATH` is on its import path.
    """

    name = "cookbook"
    RUN = "import sys; sys.path.insert(0, sys.argv.pop(1)); from agent.cli import main; raise SystemExit(main())"

    def __init__(self, sessions, *, args: list[str] = ()):
        self.sessions, self.args = str(Path(sessions).resolve()), list(args)

    def argv(self, resume: str | None = None) -> list[str]:
        root = str(Path(__file__).parents[3])  # where this package is: the first argument of RUN
        return [sys.executable, "-I", "-c", self.RUN, root, "--events", "--session-db", self.sessions,
                *(["--session-id", resume] if resume else []), *self.args]

    def parse(self, event: dict) -> list[Event]:
        kind = event.get("type")
        if kind == "session":
            return [Event("session", _text(event.get("session_id")), event)]
        if kind == "message" and isinstance(event.get("text"), str):
            return [Event("message", event["text"], event)]
        if kind == "tool_call" and _text(event.get("name")):
            return [Event("tool", event["name"], event)]
        if kind == "result" and event.get("status") == "completed":
            return [Event("done", _text(event.get("answer")), event)]
        if kind == "result":
            return [Event("failed", _text(event.get("error")), event)]
        return [Event("other", raw=event)]


class Scripted:
    """The scripted harness of scripted.py: it replays the file `script` and keeps its sessions in `home`.

    The script is written in the event shapes of `like`, a Codex by default, whose `parse` reads them. It needs no
    harness installed, as ScriptedClient needs no model.
    """

    name = "scripted"

    def __init__(self, script, home, *, like=None):
        self.script, self.home, self.like = str(script), str(home), like or Codex()

    def argv(self, resume: str | None = None) -> list[str]:
        return [sys.executable, str(Path(__file__).with_name("scripted.py")), self.script, "--home", self.home,
                *(["--resume", resume] if resume else [])]

    def parse(self, event: dict) -> list[Event]:
        return self.like.parse(event)


def drive(harness, prompt: str, *, cwd, resume: str | None = None, on_event: Callable[[Event], None] | None = None,
          cancel: threading.Event | None = None, timeout: float | None = None, env: dict | None = None,
          log=None) -> Turn:
    """Run one turn of `harness` in the directory `cwd` and return how it ended.

    The process starts in a process group of its own, reads `prompt` as its standard input and continues the
    session `resume` when one is given. `on_event` receives each Event as it is read, in this thread. The Turn
    says how the turn ended, also for a harness that cannot start or that fails. `log` is a file the launch, the
    process id, each new session id, every line read and the end are appended to.

    Setting `cancel`, or `timeout` seconds passing, interrupts the turn, whether or not the harness still
    prints. A harness still running LINGER seconds after its last final event, or after closing its output, is
    stopped too. A final event read before the stop still decides the turn, and so does a `done` read after.
    When the harness has ended, what it left running in its process group is killed, and the turn ends once
    nothing is left of the group.

    A Ctrl+C while the turn runs in the main thread interrupts the turn in the same way, and KeyboardInterrupt
    is raised once the end is logged; a second one kills the process group at once. Until then it interrupts
    nothing, `on_event` included, and one that comes before the harness is started starts nothing. An error
    from `on_event` or from writing the log also stops the turn as `cancel` does and is raised once the end is
    logged: the lines read before it and during the stop are still logged and still decide the turn, `on_event`
    hears of none of them, and of several errors the first is the one raised.

    Raises, before anything is started, ValueError when a turn in the log has no end, when `timeout` is NaN,
    which would never run out, or when `prompt` cannot be encoded as UTF-8, and OSError where process groups do
    not exist, where the program ignores SIGCHLD, so that the system and not the driver collects the harness,
    when the log cannot be opened or read, or when the temporary files for the prompt and for stderr cannot be
    made. Raises subprocess.TimeoutExpired when the harness or something in its group outlives SIGKILL, unless
    an error from `on_event` or the log waits to be raised. The log then keeps that turn without an end, as it
    does when the adapter's `parse` raises: the process group is killed and that error is raised at once.
    """
    if not AVAILABLE:
        raise OSError("driving a harness needs a POSIX system")
    if signal.getsignal(signal.SIGCHLD) == signal.SIG_IGN:
        raise OSError("this program ignores SIGCHLD, so the system collects a harness the moment it ends and its "
                      "process id is free while the driver still signals it; set SIGCHLD to its default")
    if timeout is not None and math.isnan(timeout):
        raise ValueError("timeout must be a number of seconds, or None for no timeout")
    argv = harness.argv(resume)
    # The prompt and stderr go through files, so the output is the one pipe there is to serve.
    with (_CtrlC() as ctrl_c, _Log(log) as journal, tempfile.TemporaryFile() as given,
          tempfile.TemporaryFile() as errors):
        unknown = next((turn for turn in journal.turns if turn.status == "unknown"), None)
        if unknown is not None:
            raise ValueError(f"a turn in the log never recorded its end and its process (pid {unknown.pid}) may "
                             "still be running; stop it and close the turn with Worker.recover()")
        given.write(prompt.encode("utf-8"))  # raises before anything is logged: what is logged is what was sent
        given.seek(0)
        try:
            journal.write({"record": "launch", "harness": harness.name, "argv": argv, "cwd": str(cwd),
                           "resume": resume, "prompt": prompt}, sync=True)
        except BaseException:  # the line may be in the log all the same: nothing was started, and the log says so
            with contextlib.suppress(OSError):
                journal.end(Turn("failed", resume, error="the driver stopped before the harness started"))
            raise
        if ctrl_c.count:  # nothing is started for a Ctrl+C to stop
            return journal.end(Turn("failed", resume, error="the driver stopped before the harness started"))
        try:
            process = subprocess.Popen(argv, cwd=cwd, env=env, stdin=given, stdout=subprocess.PIPE,
                                       stderr=errors, start_new_session=True)
        except Exception as error:  # whatever it is, nothing runs, and the log says so
            return journal.end(Turn("failed", resume, error=f"cannot start {harness.name}: {error}"))
        running, outcome = _Running(harness, process, cancel, timeout, ctrl_c), _Outcome(journal, harness.name, resume)
        try:
            try:
                journal.write({"record": "started", "pid": process.pid}, sync=True)
            except OSError as error:
                running.fail(error)
            for text, whole, events, late in running.lines():
                try:
                    outcome.take(text, whole, events, late)  # counted and logged before the caller hears of it
                    for event in events:
                        if on_event is not None and running.error is None:
                            on_event(event)
                except BaseException as error:  # the caller's, or the log's: the loop goes on, to stop the harness
                    running.fail(error)
            ended = running.close()
        except BaseException:  # the adapter or the driver itself failed: what was started is not left running
            running.abandon()
            raise
        if ended:
            turn = outcome.turn(process.pid, running.stopped, running.code, _tail(errors))
            try:
                journal.end(turn)
            except OSError as error:
                running.fail(error)
        if running.error is not None:
            raise running.error
        if not ended:
            raise subprocess.TimeoutExpired(argv, INTERRUPT_WAIT)
    return turn


class _Outcome:
    """What the lines of a turn say about it so far: its session id, and its final event once there is one.

    Every line comes here before the caller hears of its events, and what is kept is the driver's own: nothing
    that `on_event` does to an event changes what the turn's end is made of.
    """

    def __init__(self, journal: "_Log", name: str, session: str | None):
        self.journal, self.name, self.session = journal, name, session
        self.said = None  # the last message
        self.status, self.answer, self.error, self.usage = None, None, None, None  # of the last final event

    def take(self, text: str, whole: bool, events: list[Event], late: bool) -> None:
        """Keep what one line's events say, then log the line. `late`: it was read after the driver began a stop.

        The keeping comes first: a log that cannot be written loses a record, never the turn's final event.
        """
        new = []
        for event in events:
            if event.kind == "session" and event.text != self.session:
                self.session = event.text
                new.append(event.text)
            elif event.kind == "message":
                self.said = event.text
            elif _final(event, late):
                done = event.kind == "done"
                self.status, self.usage = "completed" if done else "failed", _usage(event)
                self.answer = (event.text or self.said) if done else None
                self.error = None if done else event.text or f"{self.name} reported a failed turn"
        for session in new:  # a new session id is on disk before the line that carried it is logged
            self.journal.write({"record": "session", "id": session}, sync=True)
        self.journal.write({"record": "event", "line": text, **({} if whole else {"cut": True})})

    def turn(self, pid: int, stopped: str | None, code: int | None, stderr: str) -> Turn:
        """The turn of a process that is collected: its final event decides, then the driver's stop, then its exit."""
        if self.status is not None:
            return Turn(self.status, self.session, self.answer, self.error, code, self.usage, pid)
        if stopped is not None:
            return Turn("interrupted", self.session, None, stopped, code, None, pid)
        how = "an exit code that other code collected" if code is None else f"code {code}"
        return Turn("exited", self.session, None, f"{self.name} exited with {how} and no final event" + (
            f"; its stderr ends: {stderr}" if stderr else ""), code, None, pid)


def read_turns(log) -> list[Turn]:
    """Every turn a log holds, oldest first. A turn with no end has the status `unknown`.

    Every record names its turn by number, from 1, and belongs to that turn alone. A turn that a record names
    exists, with or without its launch line, and so does every turn before it; no line can name a turn beyond its
    own place in the file. A line that is not a JSON object in UTF-8, or that holds a field twice or a number
    JSON has no form for (NaN, an infinity), is skipped, since a crash can cut the last one written, and so is a
    record of a kind the driver does not write: neither makes a turn. A record of one of those kinds makes its
    turn exist even when nothing else in it is read: a process id or session id that is not of the type the
    driver writes is left out, and the turn stays. Left unread too are a record of a turn that already has its
    end, a second launch or process id for one turn, and an end whose fields contradict its status or that names
    another process id than the one its turn recorded, before that end or after it: a turn is never read as
    ended on the word of a record that is not whole or not its own. Nor is a turn read as one that failed to
    start when a record of its process is anywhere in the log, whether or not its value could be read. A missing
    file holds no turns.
    """
    turns: list[dict] = []
    try:
        lines = Path(log).read_bytes().split(b"\n")
    except FileNotFoundError:
        return []
    records = []
    for place, line in enumerate(lines, 1):
        try:
            record = _strict(line.decode("utf-8"))  # a damaged line is skipped, not repaired
        except (ValueError, RecursionError):
            continue
        number = record.get("turn") if isinstance(record, dict) else None
        if type(number) is int and 0 < number <= place and record.get("record") in RECORDS:
            records.append(record)
    # The turns of which the log holds a trace of a process, wherever in the log: a process id, a session id, a line.
    ran = {record["turn"] for record in records if record["record"] in ("started", "session", "event")}
    pids = {}  # the process id each turn recorded, its first: an end is held against it wherever the two stand
    for record in records:
        if record["record"] == "started" and _pid(record.get("pid")):
            pids.setdefault(record["turn"], record["pid"])
    for record in records:
        number, kind, first = record["turn"], record["record"], record["turn"] > len(turns)
        while len(turns) < number:
            turns.append({"status": "unknown", "session_id": None})
            if len(turns) in pids:
                turns[-1]["pid"] = pids[len(turns)]
        turn = turns[number - 1]
        if turn["status"] != "unknown":
            continue
        if kind == "launch" and first:
            turn["session_id"] = _session(record.get("resume"))
        elif kind == "end" and _closes(record, turn, number in ran):
            turn.update({name: record[name] for name in ("status", "answer", "error", "exit_code", "usage", "pid")},
                        session_id=_session(record["session_id"]) or turn["session_id"])
        elif kind == "session" and _session(record.get("id")):
            turn["session_id"] = record["id"]
    return [Turn(**turn) for turn in turns]


class Worker:
    """One harness in one directory, with the log that remembers its session.

        worker = Worker(Codex(), repo, "state/worker-1.jsonl")
        turn = worker.send("Add the travel total to report.py")   # starts a session
        turn = worker.send("Now run the tests")                   # resumes it, in a new process

    A Worker made again on the same log, after a restart, resumes the same session. If a turn in the log never
    recorded its end, `send()` raises ValueError until `recover()` closes that turn. `timeout` bounds each turn
    and `env` replaces the environment the harness inherits. One turn runs at a time; `interrupt()` stops it from
    any thread.
    """

    def __init__(self, harness, cwd, log, *, timeout: float | None = None, env: dict | None = None):
        self.harness, self.cwd, self.log, self.timeout, self.env = harness, cwd, Path(log), timeout, env
        self._cancel = None  # the cancel event of the turn that runs here: while there is one, the worker is taken
        self._taking = threading.Lock()  # held for the taking alone, so that two calls never both find it free

    def turns(self) -> list[Turn]:
        return read_turns(self.log)

    @property
    def session_id(self) -> str | None:
        """The newest session id the log holds, which the next turn resumes."""
        return next((turn.session_id for turn in reversed(self.turns()) if turn.session_id), None)

    def send(self, prompt: str, *, on_event: Callable[[Event], None] | None = None, fresh: bool = False) -> Turn:
        """Run one turn and return it; see `drive()`.

        The turn resumes the worker's session if it has one. `fresh=True` starts a new session instead, for when
        the harness no longer holds the old one; the turns after it resume the new id once the harness reports it.
        """
        cancel = threading.Event()
        try:
            with self._taking:
                if self._cancel is not None:
                    raise ValueError("a turn is already running on this worker")
                self._cancel = cancel
            return drive(self.harness, prompt, cwd=self.cwd, resume=None if fresh else self.session_id,
                         on_event=on_event, cancel=cancel, timeout=self.timeout, env=self.env, log=self.log)
        finally:
            if self._cancel is cancel:  # left however the turn ends; not by a call that found the worker taken
                self._cancel = None

    def interrupt(self) -> bool:
        """Interrupt the turn in progress, from any thread. Returns False when none is running here."""
        cancel = self._cancel
        if cancel is None:
            return False
        cancel.set()
        return True

    def recover(self, *, gone: bool = False) -> Turn | None:
        """Close a turn the log shows launched and never ended, once its process group is gone.

        Returns None when a turn runs here, or every turn has its end. Otherwise it looks at the newest such
        turn. Once neither a process nor a process group with its recorded id exists, or with `gone=True`, the
        turn is written to the log as `exited`, with no exit code, and `send()` resumes its session. Nothing here
        reads what the process did after the driver stopped: ask the resumed session.

        While either exists, or when no id was recorded, the turn is returned still `unknown`: stop the process
        yourself, since the id may by now belong to another one, and pass `gone=True` when you know that nothing
        of its group runs. A harness this program started and never collected stays listed after it is killed,
        until the program collects it or exits.

        Raises ValueError when the turn would be closed while a driver holds the log: its turn is running, in
        another program or on another Worker.
        """
        with self._taking:  # no turn starts while the log is read and written: a send() waits for this
            if self._cancel is not None:
                return None
            turns = self.turns()
            number = max((number for number, turn in enumerate(turns, 1) if turn.status == "unknown"), default=0)
            last = turns[number - 1] if number else None
            if last is None or (not gone and (last.pid is None or _exists(last.pid))):
                return last
            with _Log(self.log, number) as journal:
                return journal.end(replace(
                    last, status="exited", error="the driver stopped before this turn ended; its outcome was not read"))


class _Running:
    """One harness process during one turn: the loop that reads its output and stops it when it is time."""

    def __init__(self, harness, process: subprocess.Popen, cancel, timeout, ctrl_c: "_CtrlC"):
        self.harness, self.process, self.cancel, self.timeout, self.ctrl_c = harness, process, cancel, timeout, ctrl_c
        self.deadline = None if timeout is None else time.monotonic() + timeout
        self.error = None  # the first error of the caller's code or of the log: a reason to stop, raised at the end
        self.split = _Lines()
        self.output = None  # a selector that holds the pipe until the end of the output is read
        self.unread = deque()  # lines read and not handed on yet
        self.stopped = None  # why the driver stopped the harness, when it did
        self.quiet = None  # since when the harness has had nothing more to say
        self.ended = None  # since when it is seen to have ended
        self.code = None  # its exit code, once collected
        self.collected = False  # whether it is collected, by the driver or by other code: its id may be another's
        self.signals = [signal.SIGINT, signal.SIGTERM, signal.SIGKILL]  # those not sent to its group yet
        self.due = None  # when the next of them is due, once a stop has begun

    def fail(self, error: BaseException) -> None:
        """Note an error of the caller's code or of the log. The first one is kept, and is a reason to stop."""
        self.error = self.error or error

    def lines(self) -> Iterator[tuple[str, bool, list[Event], bool]]:
        """Each line the harness prints, until it has ended and its output is read.

        A line comes with whether it is whole, its events, and whether it was read after the driver began a
        stop. While the harness runs, a round sends the signal of a stop that is due, reads what the pipe holds
        and hands it on, and begins a stop if there is a reason to and the harness still runs. The exit is looked
        for between the rounds, with none of the caller's code between that look and a signal: a harness that
        ended on its own while the caller was busy is never taken for one the driver stopped. No read waits
        longer than POLL seconds, so a harness that prints nothing is still stopped on time. After the exit the
        output is read to its end, or for DRAIN seconds and then once more, however long the caller took over
        the lines before. A last line with no newline is whole only if the output ended after it.
        """
        os.set_blocking(self.process.stdout.fileno(), False)
        self.output = selectors.DefaultSelector()
        self.output.register(self.process.stdout, selectors.EVENT_READ)
        while not self.over():
            if self.stopped is not None and not self.stop(time.monotonic()):
                break  # it outlived SIGKILL: close() says so
            self.read(POLL)
            yield from self.hand()
            if self.stopped is None:
                self.begin()
                yield from self.hand()  # what the read before a stop brought
            if not self.output.get_map():
                self.quiet = self.quiet or time.monotonic()  # it closed its output: it has nothing more to say
        # It has ended: what it printed before, and what its output still gives.
        while self.ended is not None and self.output.get_map():
            left = self.ended + DRAIN - time.monotonic()
            self.read(max(0.0, min(POLL, left)))
            yield from self.hand()
            if left <= 0:
                break  # after DRAIN seconds: something outside its group still holds its output open
        # A line with no newline when the reading stops, the output still open: no one can say that it is whole.
        self.keep([(line, False) for line, _ in self.split.end()])
        yield from self.hand()

    def begin(self) -> None:
        """Begin a stop if there is a reason to and the harness still runs.

        The reasons: an error of the caller's, a Ctrl+C, `cancel` set, `timeout` passed, or a harness that still
        runs LINGER seconds after its last final event or the end of its output. The pipe is read once more,
        the exit is looked for and the first signal is sent, in that order and with none of the caller's code
        in between: what the harness printed before the stop is read as such, and a harness that has just ended
        on its own is not stopped. Nor is one that has outstayed LINGER when the lines just read hold a final
        event, from which LINGER counts anew; no other line puts that stop off.
        """
        why = self.reason(time.monotonic())
        if why is None and not self.overdue():
            return
        self.read(0)
        if self.over() or (why is None and not self.overdue()):
            return
        self.stopped = why or f"still running {LINGER:g} s after its final event or the end of its output"
        self.stop(time.monotonic())

    def read(self, wait: float) -> None:
        """Read what arrives within `wait` seconds, until the pipe is empty or at its end, and keep the lines.

        Reading on after the first bytes shows an end of the output that is already there, so a last line with
        no newline is known to be whole in the read that brought it. ROUND bounds the reading of a harness that
        prints faster than it is read. It is as much as a pipe holds and the reading stops only past it: a round
        that takes all that was in the pipe goes on to see whether the output has ended.
        """
        if not self.output.select(wait):
            return
        taken = 0
        while taken <= ROUND:
            data, end = _take(self.process.stdout)
            taken += len(data)
            self.keep(self.split.feed(data))
            if end:
                self.output.unregister(self.process.stdout)  # the pipe is watched no longer
                self.keep(self.split.end())  # a last line the harness did not end with a newline
            if not data:
                break  # empty for now, or at its end

    def keep(self, lines: list[tuple[bytes, bool]]) -> None:
        """Put lines just read, with their events, behind the unread ones. A final event starts LINGER anew."""
        late = self.stopped is not None  # read after a stop began: a failure reported now is that stop
        for text, whole, events in _events(self.harness, lines):
            if any(_final(event, late) for event in events):
                self.quiet = time.monotonic()  # it has said its last word: it gets LINGER seconds to exit
            self.unread.append((text, whole, events, late))

    def hand(self) -> Iterator[tuple[str, bool, list[Event], bool]]:
        """The unread lines, oldest first."""
        while self.unread:
            yield self.unread.popleft()

    def overdue(self) -> bool:
        """Whether LINGER seconds have passed since the harness had nothing more to say."""
        return self.quiet is not None and time.monotonic() - self.quiet >= LINGER

    def over(self) -> bool:
        """Whether the harness has ended. The look that first sees it kills what the harness left in its group."""
        if self.ended is None and self.exited():
            self.sweep()  # what it left running in its group may hold its output open
            self.ended = time.monotonic()
        return self.ended is not None

    def exited(self) -> bool:
        """Whether the harness has ended, without collecting it where the system allows.

        Until a process is collected its id, which is also its group's id, cannot pass to another process, so its
        group can still be signaled safely. Where it is already collected, the group is never signaled again:
        without os.waitid, as on macOS before Python 3.13, this check itself collects it, and so may other code
        in this program before the driver looks.
        """
        if self.collected:
            return True
        if hasattr(os, "waitid"):
            try:
                return os.waitid(os.P_PID, self.process.pid, os.WEXITED | os.WNOHANG | os.WNOWAIT) is not None
            except ChildProcessError:
                pass  # collected elsewhere
        return self.collect(os.WNOHANG)

    def collect(self, options: int = 0) -> bool:
        """Collect the harness if it has ended and keep its exit code; False while it runs.

        When other code in the program collected it first, it has ended and its exit code is lost: `code` stays
        None. The Popen object is told the code too, so that subprocess never asks about the id again.
        """
        try:
            pid, status = os.waitpid(self.process.pid, options)
        except ChildProcessError:
            pid, status = self.process.pid, None
        if pid:
            self.collected = True
            self.code = None if status is None else os.waitstatus_to_exitcode(status)
            self.process.returncode = self.code or 0
        return bool(pid)

    def sweep(self) -> None:
        """Kill what the harness left running in its process group, while the harness still holds the group's id.

        SIGKILL goes to a group once: not again when the stop has sent it.
        """
        if not self.collected and self.signals:
            _signal(self.process.pid, signal.SIGKILL)
            self.signals = []

    def reason(self, now: float) -> str | None:
        """Why the turn is to be stopped now, if it is: an error or a Ctrl+C, `cancel` set, or `timeout` passed."""
        if self.error is not None or self.ctrl_c.count:
            return "the driver stopped"
        if self.cancel is not None and self.cancel.is_set():
            return "cancelled"
        if self.deadline is not None and now >= self.deadline:
            return f"timed out after {self.timeout:g} s"
        return None

    def stop(self, now: float) -> bool:
        """Send the next signal of a stop when it is due; False when the harness has outlived the last one.

        A stop is SIGINT, SIGTERM, then SIGKILL to its process group, each INTERRUPT_WAIT seconds after the one
        before, and the loop reads on between them. A second Ctrl+C sends SIGKILL at once.
        """
        if self.ctrl_c.count > 1 and self.signals:
            self.signals, self.due = [signal.SIGKILL], None
        if self.due is not None and now < self.due:
            return True
        if not self.signals:
            return False
        _signal(self.process.pid, self.signals.pop(0))
        self.due = now + INTERRUPT_WAIT
        return True

    def close(self) -> bool:
        """Collect the harness, see its process group gone and close its output.

        Returns whether the harness's end is known, so that the turn's end can be logged. It is not when the
        loop gave the harness up as one that outlived SIGKILL, or when something in its group is still there
        INTERRUPT_WAIT seconds after it was collected: `drive()` then raises subprocess.TimeoutExpired. A harness
        that ends after the loop gave it up is not looked for again: what it printed last was not read.
        """
        try:
            if self.ended is None:
                return False  # it outlived SIGKILL
            if not self.collected:
                self.collect()  # it has ended, so this does not wait
            deadline = time.monotonic() + INTERRUPT_WAIT
            while _group(self.process.pid):  # processes just killed take a moment to be collected
                if time.monotonic() >= deadline:
                    return False
                time.sleep(0.01)
            return True
        finally:
            if self.output is not None:
                self.output.close()
            self.process.stdout.close()

    def abandon(self) -> None:
        """Kill the harness's process group, collect the harness and close its output.

        For a failure that ends the driving at once. The harness gets INTERRUPT_WAIT seconds to end on the kill.
        """
        self.sweep()
        deadline = time.monotonic() + INTERRUPT_WAIT
        while not self.over() and time.monotonic() < deadline:
            time.sleep(0.01)
        self.close()


class _CtrlC:
    """Ctrl+C, held back for as long as a turn runs.

    Python raises KeyboardInterrupt in the main thread between any two instructions, where no code can be sure
    to have finished what it began. So for the length of the `with` block a handler that only counts the signal
    takes the place of the program's, and the loop reads the count as a reason to stop the harness. Leaving
    the block puts the program's handler back and calls it for a Ctrl+C that was held: Python's own raises
    KeyboardInterrupt, now with the turn's end in the log.

    Nothing is replaced outside the main thread, the only one a handler can be set from and the only one Python
    interrupts, or where the program's handler is nothing Python can call: the program ignores Ctrl+C, or lets it
    end the program at once.
    """

    def __init__(self):
        self.count, self.frame, self.handler = 0, None, None

    def __enter__(self):
        if threading.current_thread() is threading.main_thread() and callable(signal.getsignal(signal.SIGINT)):
            self.handler = signal.signal(signal.SIGINT, self.note)
        return self

    def note(self, signum, frame) -> None:
        self.count, self.frame = self.count + 1, self.frame or frame  # the frame the first one interrupted

    def __exit__(self, kind, error, trace) -> None:
        if self.handler is not None:
            signal.signal(signal.SIGINT, self.handler)
            if self.count:
                frame, self.frame = self.frame, None  # not kept: it may be a frame that holds this object
                self.handler(signal.SIGINT, frame)


class _Log:
    """Holds a log as one driver's own and appends the records of turn `number`, one JSON object per line, each
    naming that turn. With no number it is the turn after those the log holds, which are `turns`.

    The file is locked before its turns are read and until the `with` block is left, so a second driver on the
    same log raises ValueError: its turn would resume the session a turn is running in. The lock goes with its
    process, also one that is killed. A record written with `sync` is on disk before the driver goes on. A
    record never starts in the middle of a line: not after a line a crash cut, and not after a write that failed.
    Leaving the `with` block closes the file.
    """

    def __init__(self, path, number: int | None = None):
        self.file, self.turns, self.torn = None, [], False
        if path is not None:
            Path(path).parent.mkdir(parents=True, exist_ok=True)
            self.file = open(path, "a+b")
            try:
                fcntl.flock(self.file, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                self.file.close()
                raise ValueError(f"a turn is running on the log {path}: one driver at a time owns a log") from None
            except OSError:
                pass  # a file system with no locks: nothing fences a second driver there
            self.turns = read_turns(path)
            if self.file.seek(0, os.SEEK_END):
                self.file.seek(-1, os.SEEK_END)
                if self.file.read(1) != b"\n":
                    self.file.write(b"\n")  # a crash cut the last line: the next record starts on its own
        self.number = number or len(self.turns) + 1

    def __enter__(self):
        return self

    def __exit__(self, kind, error, trace) -> None:
        if self.file is not None:
            try:
                self.file.close()
            except OSError:
                if error is None:  # one that is on its way out stays the one that propagates
                    raise

    def write(self, record: dict, sync: bool = False) -> None:
        if self.file is not None:
            line = json.dumps({"turn": self.number, **record}, ensure_ascii=True).encode("ascii") + b"\n"
            # A write that failed may have left a part of its line: the next record starts on a line of its own.
            start, self.torn = b"\n" if self.torn else b"", True
            self.file.write(start + line)
            self.file.flush()
            self.torn = False
            if sync:
                os.fsync(self.file.fileno())

    def end(self, turn: Turn) -> Turn:
        self.write({"record": "end", **vars(turn)}, sync=True)
        return turn


class _Lines:
    """Splits output into lines, each with whether it is whole.

    A line longer than MAX_LINE is cut there and the rest of it, up to its newline, is dropped, so no piece of a
    long line is ever read as an event of its own.
    """

    def __init__(self):
        self.buffer, self.cut = b"", False

    def feed(self, chunk: bytes) -> list[tuple[bytes, bool]]:
        *complete, self.buffer = (self.buffer + chunk).split(b"\n")
        found = []
        for line in complete:
            if not self.cut:
                found.append((line[:MAX_LINE], len(line) <= MAX_LINE))
            self.cut = False
        if len(self.buffer) > MAX_LINE:
            if not self.cut:
                found.append((self.buffer[:MAX_LINE], False))
            self.buffer, self.cut = b"", True
        return found

    def end(self) -> list[tuple[bytes, bool]]:
        """The last line, when the output ended without a newline."""
        found = [] if self.cut or not self.buffer else [(self.buffer, True)]
        self.buffer, self.cut = b"", False
        return found


def _text(value) -> str:
    return value if isinstance(value, str) else ""


def _session(value) -> str | None:
    return value if isinstance(value, str) and SESSION_ID.fullmatch(value) else None


def _pid(value) -> bool:
    return type(value) is int and 0 < value < 2 ** 31


# What each field of an end record holds when it is not null.
END_FIELDS = {"session_id": lambda value: isinstance(value, str), "pid": _pid,
              "answer": lambda value: isinstance(value, str), "error": lambda value: isinstance(value, str),
              "exit_code": lambda value: type(value) is int, "usage": lambda value: _holdable(value)}


def _closes(record: dict, turn: dict, ran: bool) -> bool:
    """Whether an end record is whole and its turn's own. `ran`: the log holds a trace of the turn's process.

    It holds every field of a Turn, each of the type the driver writes, and names the process id its turn
    recorded, if the turn recorded one. Its fields agree with its status: only a completed turn has an answer and
    only it has no error, and usage comes with a final event. Only a turn that could not start, or one
    `recover()` closed, ends with no process id: failed or exited, and with no exit code or usage. And a turn
    whose process left a trace did start: with no process id only `exited` closes it.
    """
    status = record.get("status")
    if status not in ENDED or any(name not in record or not (record[name] is None or check(record[name]))
                                  for name, check in END_FIELDS.items()):
        return False
    if record["pid"] is None and (status not in ("failed", "exited") or record["exit_code"] is not None
                                  or record["usage"] is not None or (ran and status == "failed")):
        return False
    return (record["pid"] == turn.get("pid", record["pid"]) and (record["error"] is None) == (status == "completed")
            and (record["answer"] is None or status == "completed")
            and (record["usage"] is None or status in ("completed", "failed")))


def _final(event: Event, late: bool) -> bool:
    """Whether an event ends its turn. A failure read after the driver began a stop is that stop's report."""
    return event.kind == "done" or (event.kind == "failed" and not late)


def _usage(event: Event) -> dict | None:
    """A copy of the event's usage record, if it is one that the log can hold."""
    usage = event.raw.get("usage")
    return json.loads(json.dumps(usage)) if _holdable(usage) else None


def _holdable(usage) -> bool:
    """Whether a usage record is a JSON object that can be written back as it was read."""
    try:
        json.dumps(usage, allow_nan=False)
    except (ValueError, RecursionError):
        return False  # nested deeper than can be written back, or a number that JSON has no form for
    return isinstance(usage, dict)


def _events(harness, lines: list[tuple[bytes, bool]]) -> Iterator[tuple[str, bool, list[Event]]]:
    """Each line that is not blank: its text, whether it is whole, and its events.

    The text is the line without the spaces, tabs and line ends around it, the whitespace JSON has: any other
    character stays, and makes the line one that is no JSON. Only a whole line is read for events. A line that
    was cut, or that holds bytes that are no UTF-8, is one `other` event with its text: such a line is never
    repaired into an event, and those bytes show as U+FFFD.
    """
    for line, whole in lines:
        try:
            text = line.decode("utf-8").strip(BLANK)
        except UnicodeDecodeError:
            text, whole = line.decode("utf-8", errors="replace").strip(BLANK), False
        if text:
            yield text, whole, _parse(harness, text) if whole else [Event("other", text)]


def _strict(text: str):
    """A line read as JSON and as nothing looser.

    ValueError when an object in it holds a field twice, of which only one would be read, or when it holds NaN or
    an infinity, which JSON does not have: a line the harness or the log should never hold decides nothing.
    """
    return json.loads(text, object_pairs_hook=_once, parse_constant=_refuse)


def _once(pairs: list[tuple]) -> dict:
    record = dict(pairs)
    if len(record) != len(pairs):
        raise ValueError("a field twice")
    return record


def _refuse(constant: str):
    raise ValueError(f"{constant} is not JSON")


def _parse(harness, text: str) -> list[Event]:
    """The events of one whole line. A session event whose id is not one SESSION_ID allows is read as `other`."""
    try:
        raw = _strict(text)
    except (ValueError, RecursionError):
        raw = None
    events = harness.parse(raw) if isinstance(raw, dict) else [Event("other", text)]
    return [replace(event, kind="other") if event.kind == "session" and not SESSION_ID.fullmatch(event.text)
            else event for event in events]


def _tail(file) -> str:
    """The end of what a harness wrote to its stderr; nothing when the file cannot be read."""
    try:
        start = max(0, os.fstat(file.fileno()).st_size - STDERR_KEPT)
        return os.pread(file.fileno(), STDERR_KEPT, start).decode("utf-8", errors="replace").strip()
    except OSError:
        return ""  # the turn's end is worth more than the note it would carry


def _take(pipe) -> tuple[bytes, bool]:
    """What one read of a pipe gives, CHUNK bytes at most, and whether its end was reached. It never waits."""
    try:
        data = os.read(pipe.fileno(), CHUNK)
    except BlockingIOError:
        return b"", False
    return data, not data


def _signal(pid: int, sig: int) -> None:
    """Signal a process group, if one is left to signal."""
    try:
        os.killpg(pid, sig)
    except (ProcessLookupError, PermissionError):
        pass  # gone; macOS says EPERM for a group in which every process has ended


def _group(pid: int) -> bool:
    """Whether a process group has this id; True too when that cannot be told."""
    try:
        os.killpg(pid, 0)  # signal 0 only asks
    except ProcessLookupError:
        return False
    except PermissionError:
        pass  # another user's, or on macOS one whose processes have all ended and are not collected yet
    return True


def _exists(pid: int) -> bool:
    """Whether a process, or a process group, has this id; True too when that cannot be told."""
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return _group(pid)
    except PermissionError:
        pass  # another user's
    return True
