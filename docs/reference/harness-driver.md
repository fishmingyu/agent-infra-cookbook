# Harness driver reference

For the walkthrough, start with [Orchestration](../phase27-orchestration.md).
The implementation is [harness.py](../../agent/ext/orchestration/harness.py);
the offline stand-in is [scripted.py](../../agent/ext/orchestration/scripted.py).

## drive

`drive(harness, prompt, *, cwd, resume=None, on_event=None, cancel=None, timeout=None, env=None, log=None)`
runs one turn in one process and returns a `Turn`.

| Argument | Default | Contract |
| --- | --- | --- |
| `harness` | | an adapter: `name`, `argv(resume)` and `parse(event)` |
| `prompt` | | the process's standard input, through a temporary file |
| `cwd` | | the process's working directory |
| `resume` | `None` | a session id the harness reported earlier; `None` starts a session |
| `on_event` | `None` | called with each `Event` in the calling thread; what it raises interrupts the turn and propagates |
| `cancel` | `None` | a `threading.Event`; setting it interrupts the turn, also after the harness has closed its output |
| `timeout` | `None` | seconds from the start after which the turn is interrupted, in the same way |
| `env` | `None` | the process's environment; `None` inherits this process's |
| `log` | `None` | a file the turn's records are appended to; its directory is created |

A harness that cannot be started, fails or exits is not an exception: the
`Turn` says so. What `drive()` raises before it starts a process or writes a
record:

| Raised | When |
| --- | --- |
| `OSError` | the system has no process groups; the program ignores `SIGCHLD`, so the system would collect each child the moment it ends and the driver would signal a process id it no longer holds; `log` cannot be opened or read; the temporary files for the prompt and for stderr cannot be made |
| `ValueError` | a turn in `log` has no `end`; `timeout` is NaN, which would never run out; `prompt` cannot be encoded as UTF-8 |

### How a turn ends

| What happens | The turn | `drive()` |
| --- | --- | --- |
| the harness reports a final event and exits | `completed` or `failed` | returns the `Turn` |
| the harness exits with no final event | `exited` | returns the `Turn` |
| the harness cannot be started | `failed`, `cannot start NAME: …` | returns the `Turn` |
| `cancel` is set, or `timeout` passes | the harness is stopped: `interrupted`, unless a final event decides | returns the `Turn` |
| the harness still runs `LINGER` seconds after its last final event, or after closing its output | the same | returns the `Turn` |
| Ctrl+C, while the turn runs in the main thread | the same, with the error `the driver stopped` | raises `KeyboardInterrupt` once the `end` is logged |
| Ctrl+C in the main thread, before the harness is started | nothing is started: `failed`, `the driver stopped before the harness started` | raises `KeyboardInterrupt` once the `end` is logged |
| `on_event` raises, or a record cannot be written to the log | the same, with the error `the driver stopped` | raises that error once the `end` is logged |
| the `launch` record cannot be written | nothing is started: `failed`, `the driver stopped before the harness started`, if the log takes that record | raises that error |
| the `end` record cannot be written | `unknown` in the log, unless the record reached it after all: only reading the log again says | raises that error |
| the harness outlives SIGKILL by `INTERRUPT_WAIT` seconds, or something is still found in its group that long after it was collected | no `end`: `unknown` | raises `subprocess.TimeoutExpired` |
| the adapter's `parse` raises | the group is killed and the harness collected; no `end`: `unknown` | raises that error at once |

When several of these meet in one turn: of the errors from `on_event` and the
log the first is the one raised, and `subprocess.TimeoutExpired` gives way to
it, with the turn left without an `end` all the same. A Ctrl+C that was held
is raised in the place of any of them, with that error as its context. The
log file is closed in every case.

### Keyboard interrupt

Python raises `KeyboardInterrupt` in the main thread between any two
instructions, where no code can be sure to finish what it began. So while a
turn runs in the main thread, a handler of the driver's that only counts takes
the place of the program's handler for SIGINT. The loop reads the count where
it reads `cancel`: the first Ctrl+C stops the harness as `cancel` does, and a
second sends SIGKILL to the group at once. One that is already counted when
the harness would be started starts nothing. When the turn is over and the log
is closed, the driver puts the program's handler back and calls it once for a
Ctrl+C it held, with the frame the first one interrupted. Python's own handler
raises `KeyboardInterrupt` there.

Until then a Ctrl+C interrupts nothing. `on_event` is still called for the
lines read during the stop, as after `cancel`, and an `on_event` that blocks
holds up everything, a second Ctrl+C included.

Nothing is held back where the driver cannot do it:

- In a thread other than the main one. Python hands a Ctrl+C to the code of
  the main thread, and the turn runs on: the host sets `cancel`, or calls
  `Worker.interrupt()`, to stop it.
- In a program that ignores SIGINT, has put the system's default back, or
  handles the signal outside Python. A program that ignores the signal goes on
  ignoring it. One with the system's default ends at once on a Ctrl+C; the
  harness, in a process group of its own, runs on, and the log has its turn as
  `unknown`.

### After an error

An error from `on_event` or from writing the log is one more reason to stop
the turn. The lines the driver had read and not yet handed on, and those it
reads during the stop, are still logged and still decide the turn, and
`on_event` is not called for any of them. A harness that has already ended is
not stopped, and one that reports a final event keeps the status that event
gives it. A log that cannot be written stops nothing more: its records are
lost, the lines still decide the turn, and the harness is stopped and
collected.

### The loop

The loop that reads the process runs in the calling thread and leaves no
thread behind. `cancel`, `timeout` and a held Ctrl+C are checked between
reads, so an `on_event` that is slow delays them. While the harness runs, each
round of the loop looks whether it has ended, sends the signal of a stop that
is due, reads and hands on what it read, and begins a stop if there is a
reason to. Once it has ended, a second loop reads what its output still gives.

When there is a reason to stop the harness, the loop reads the pipe once more,
looks whether the harness still runs and sends the first signal, with no call
to `on_event` in between, then hands on those lines. So a harness that ended
on its own while `on_event` ran is not stopped, and what the harness printed
before the stop is read as printed before it. A harness that has outstayed
`LINGER` is not stopped either when those lines hold a final event, from which
`LINGER` counts anew; no other line puts that stop off. A stop sends SIGINT to
the harness's process group, SIGTERM if the harness still runs
`INTERRUPT_WAIT` seconds later, and SIGKILL after as long again: no signal
twice, and none after the loop has seen the harness end. The loop reads on
between the signals.

Once the harness has ended, stopped or on its own, the loop has seen that
without collecting it. It sends SIGKILL to the group, for what the harness
left running there, unless the stop has sent it already. It reads what the
harness had printed before it ended, however long `on_event` then takes. While
something else holds the output open it reads on for `DRAIN` seconds, and once
more when they are over. Every read goes on until the pipe is empty or at its
end, and stops once it has taken more than `ROUND` bytes; that is as much as a
pipe holds, so the read after `DRAIN` takes all that was in it and sees
whether the output ended there. A last line with no newline is an event only
if the output ended after it; when the reading stops with the output still
open, that line is kept as text. Then the driver collects the harness and
waits until no process is found in the group. A group is never signaled once
its harness is collected. Where `os.waitid` is missing (macOS before Python
3.13) only collecting shows the exit, so what a harness left in its group is
not killed there; if it is still there when the wait for the group runs out,
the turn ends in the `TimeoutExpired` above.

### What the loop cannot tell

- A failure the harness prints between the driver's last read and its first
  signal is taken for the report of the interrupt: the turn is `interrupted`.
  So is the turn of a harness that ends on its own between the driver's look
  for the exit and that signal, and a final event printed then does not put
  off a stop that `LINGER` began.
- Code elsewhere in the program that collects the harness just after the
  driver saw it end leaves the group's id free while the driver still kills
  what was left in the group. The driver refuses to run only where it can see
  that this will happen, in a program that ignores `SIGCHLD`; a loop that
  waits for any child, or a setting made outside Python that has the system
  collect children, it cannot see.

### Constants

| Name | Value | Bounds |
| --- | --- | --- |
| `INTERRUPT_WAIT` | 5 | seconds the harness gets after SIGINT, after SIGTERM and after SIGKILL |
| `LINGER` | 10 | seconds a harness may run after its last final event, or after closing its output, before it is stopped |
| `DRAIN` | 1 | seconds the driver keeps reading after the process has ended while something outside its group holds its output open, whatever is still printed |
| `POLL` | 0.1 | seconds between checks of `cancel` and `timeout` |
| `MAX_LINE` | 1,000,000 | bytes of one output line; a longer line is one `other` event with its first `MAX_LINE` bytes, and the rest of it is dropped; when those bytes are blank the line counts as a blank one, and is skipped |
| `CHUNK` | 65,536 | bytes of one read of the pipe |
| `ROUND` | 1,048,576 | bytes after which one round of the loop reads no more of the pipe: what a pipe holds at most by the defaults of Linux and macOS; of a pipe an administrator made larger, the read after `DRAIN` may leave the rest |
| `STDERR_KEPT` | 500 | bytes read from the end of stderr; an `exited` turn's error ends with them |
| `SESSION_ID` | `[A-Za-z0-9][A-Za-z0-9._:-]{0,127}` | the session ids the driver keeps |

## Event

| Field | Holds |
| --- | --- |
| `kind` | `session`, `message`, `tool`, `done`, `failed` or `other` |
| `text` | the session id, the assistant's text, the tool's name or command, the answer when the final event holds it, the error, or a line that is not a JSON object, was cut or is not UTF-8 |
| `raw` | the event as the harness printed it; empty for a line that is not a JSON object, was cut or is not UTF-8 |

A line is read as JSON and as nothing looser: one that holds `NaN`, an
infinity or the same field twice in one object is an `other` event with the
line as its text. A `session` event whose id does not match `SESSION_ID`
reaches `on_event` as an `other` event and is not kept. The driver acts on a
harness's events as follows:

| Event | Effect on the turn |
| --- | --- |
| `session` | a new id replaces the session id and is written to the log |
| `message` | its text is the answer of a `done` event that follows with no text of its own |
| `done` | the turn is `completed`; the answer is its text, or the last message before it; its `usage` object is kept |
| `failed` | the turn is `failed`; its text is the error; its `usage` object is kept. Ignored once the driver has stopped the harness |
| `tool`, `other` | none |

## Turn

| Field | Holds |
| --- | --- |
| `status` | `completed`, `failed`, `interrupted`, `exited` or `unknown` |
| `session_id` | the newest id the harness reported, or the one resumed; `None` if neither |
| `answer` | only when `completed`: the final event's text, or the last message before it |
| `error` | `failed`: the final event's text, `NAME reported a failed turn` when it has none, `cannot start NAME: …`, or `the driver stopped before the harness started` when the `launch` record could not be written or a Ctrl+C came first; `interrupted`: `cancelled`, `timed out after N s`, `still running N s after its final event or the end of its output`, or `the driver stopped`; `exited`: `NAME exited with code N and no final event`, then the end of stderr if there is any, with `an exit code that other code collected` in place of `code N` when other code in the program collected the process first; or `the driver stopped before this turn ended; its outcome was not read` for a turn `recover()` closed |
| `exit_code` | the process's exit code, negative for a signal; `None` if it never started, if the turn is `unknown`, if `recover()` closed it, or if other code in the program collected the process first |
| `usage` | a copy of the final event's `usage` object, in the harness's field names; `None` if it has none, or one the log cannot hold as JSON |
| `pid` | the process id; `None` if it never started, or, for a turn read from a log, if no id was recorded |

A final event decides the status, and of several the last one does: `done`
gives `completed` and `failed` gives `failed`. A `failed` event read after the
driver began a stop is not a final event. With no final event, a stop by the
driver gives `interrupted`, and anything else gives `exited`. `unknown` comes
only from reading a log. A line is counted and logged before `on_event` hears
of its events, and the turn keeps values of its own: what `on_event` does to
an event changes nothing of the turn. An error `on_event` raises is a reason
to stop, so it makes `interrupted` the turn of a harness that still runs and
has reported no final event.

## Adapters

| Adapter | New turn | Resumed turn |
| --- | --- | --- |
| `ClaudeCode(command="claude", args=())` | `claude -p --output-format stream-json --verbose ARGS` | `claude -p --output-format stream-json --verbose --resume ID ARGS` |
| `Codex(command="codex", args=())` | `codex exec ARGS --json -` | `codex exec ARGS resume ID --json -` |
| `Antigravity(command="agy", args=())` | `agy --output-format stream-json ARGS` | `agy --output-format stream-json --conversation ID ARGS` |
| `Cookbook(sessions, args=())` | `python -I -c RUN ROOT --events --session-db SESSIONS ARGS` | `… --session-db SESSIONS --session-id ID ARGS` |
| `Scripted(script, home, like=None)` | `python scripted.py SCRIPT --home HOME` | `… --resume ID` |

`args` are options of the harness's own, such as a model, a sandbox mode or
allowed tools; nothing here checks them. `Scripted` reads events with
`like.parse`, a `Codex` by default. The
[chapter](../phase27-orchestration.md#one-process-for-each-turn) has the table
of which raw event becomes which kind.

`Cookbook` runs `python -m agent --events`, the command line of this package:
`RUN` puts `ROOT`, the directory this package was imported from, on the import
path, and `-I` starts Python isolated, with neither the worker's directory nor
`PYTHONPATH` on that path, so no file of the worker's directory is imported.
`sessions` is made absolute when the adapter is made.
`Antigravity` joins the pieces of a message and counts a tool step once, and so
holds state between events: give each worker an adapter of its own. `init`
drops what it holds, so a turn that ended with no `result` leaves nothing to
the next. A `result` with the status `SUCCESS` that lists `denied_actions` and
has no `response` is a `failed` event, whose error names the actions.
`Turn.usage` is `None` for both. `Cookbook` prints no usage, and the counts in
an Antigravity `result` add up over the whole conversation, the turns before a
resume included.

`python -m agent --events` prints these events, each a JSON object on one line:

| Event | Fields | When |
| --- | --- | --- |
| `session` | `session_id` | first, once the prompt is read and the session is open |
| `message` | `text` | what the model said, before each tool call and before the result |
| `tool_call` | `id`, `name`, `arguments` (a JSON string) | a call the model made |
| `tool_result` | `id`, `content` | what that call returned, also when it was rejected |
| `result` | `status`: `completed` with `answer`, or `failed` with `error` | last |

It exits with 0 when completed and 1 when failed. A request also fails, with
`result` as its only event, for an empty prompt, a prompt that is not UTF-8,
a `--session-id` the file of sessions holds nothing under, and options the
agent cannot be made from. It exits with 1 and prints nothing more once its
reader has closed standard output. An interrupt ends it with 130 and no
`result`. A summary that cannot be saved after the answer is a warning on
standard error, and the request is still completed. The prompt is read as
UTF-8 whatever the locale, and no `.env` is read: settings come from the
environment. `--events` cannot be used with `--session` or `--subagents`.

Any object with `name`, `argv(resume) -> list[str]` and
`parse(event: dict) -> list[Event]` is an adapter. `parse` receives only JSON
objects and must not raise for one of an unexpected shape: the driver does not
go on with an adapter that does, as [How a turn ends](#how-a-turn-ends) says.

## The scripted harness

`python scripted.py SCRIPT --home DIR [--resume ID]` reads the prompt from
standard input as UTF-8, byte for byte: no newline in it is translated.
`SCRIPT` is a JSON file, `{"turns": [[step, …], …]}`: the steps
of a session's first turn, its second and so on; a turn past the last replays
the last.

| Step | What the process does |
| --- | --- |
| an object with `"type"` or `"event"` | prints it as one line, with `$session` and `$prompt` replaced in its strings |
| `{"wait": seconds}` | sleeps |
| `{"until": name}` | waits until the file `DIR/name` exists, a minute at most |
| `{"exit": code}` | exits at once with that code |
| `{"text": line}` | prints a line as it is |
| `{"stderr": line}` | writes a line to standard error |
| `{"write": path, "content": text}` | replaces a file under the directory it was started in, making the directories of its path |
| `{"run": [program, argument, …]}` | runs a command in that directory and waits for it, a minute at most |
| `{"mcp": [program, argument, …], "call": tool, "arguments": {…}}` | starts that MCP server over stdio and calls one tool of it |
| `{"deaf": true}` | ignores SIGINT and SIGTERM from then on |

`DIR` holds one file per session with the prompts it was sent, replaced whole
at the start of each turn. New sessions are
named `session-1`, `session-2` and so on. `--resume` with an id `DIR` does not
hold exits with code 1 and prints no event. SIGINT or SIGTERM ends the process
with exit code 1 and no further event.

## The log

One JSON object per line, appended in this order for each turn. Every record
also has `turn`: the number of its turn, counted from 1 in the order the turns
were launched.

| `record` | Other keys | Flushed to disk |
| --- | --- | --- |
| `launch` | `harness`, `argv`, `cwd`, `resume`, `prompt` | yes, before the process starts |
| `started` | `pid` | yes |
| `session` | `id` | yes, before the `event` of the line that carried it |
| `event` | `line`, a line that is not blank, without the spaces, tabs and line ends around it; `cut: true` when it was longer than `MAX_LINE`, had no newline when the reading stopped with the output still open, or held bytes that are not UTF-8, which the line shows as U+FFFD | no |
| `end` | the `Turn`'s fields | yes |

`read_turns(log)` returns the turns oldest first. A turn that some record
names exists, and so does every turn before it, with or without its `launch`
line. A turn with no `end` that closes it has the status `unknown`, with the
`pid` and the newest `session` recorded for it: its process may be running. A
record applies to the turn its `turn` names. Nothing is repaired: what is not
read is skipped, and the other records stand. A missing file holds no turns.

| In the log | How it is read |
| --- | --- |
| a line that is not a JSON object in UTF-8, or that holds a field twice, `NaN` or an infinity | skipped: it makes no turn |
| a record of a kind that is not in the table above, or one that names a turn beyond its own line's place in the file | skipped: it makes no turn |
| a record of a turn that already has its end | skipped |
| a `launch` that is not the first record of its turn, or a second `started` | skipped: the first stands |
| a `started` whose `pid` no process can have, or a `session` whose `id` is not an id | the turn exists, without that value; a turn with no `pid` is closed only by `recover(gone=True)` |
| an `end` that does not hold every field of a `Turn`, each of the type the driver writes | does not close its turn |
| an `end` with another `pid` than the one its turn recorded, whether that `started` stands before the `end` or after it | does not close its turn |
| an `end` whose fields contradict its status: only `completed` has an answer, only `completed` has no error, and `usage` comes only with `completed` or `failed` and holds no number that JSON has no form for | does not close its turn |
| an `end` with no `pid` | closes its turn only as `failed` or `exited` and with no exit code or usage, the two ways a turn ends without a process seen: it could not start, or `recover()` closed it. Only as `exited` when the log holds a `started`, `session` or `event` record of the turn, read or not: a process that left a record did start, wherever in the log that record stands |
| an `end` whose `session_id` is not an id, when the turn resumed a name | closes its turn; the name is not read as the turn's session |

When a log ends in a cut line, the next record starts on a line of its own,
and so does the record after a write that failed, which may have left a part
of its line.

## Worker

`Worker(harness, cwd, log, *, timeout=None, env=None)` binds a harness, a
directory and a log.

| Member | Contract |
| --- | --- |
| `turns()` | `read_turns(log)` |
| `session_id` | the newest session id in the log, or `None` |
| `send(prompt, on_event=None, fresh=False)` | one `drive()` that resumes `session_id`, or with `fresh=True` starts a new session; raises `ValueError` at once while a turn runs on this worker, so of calls that come at the same moment one runs its turn, while another driver holds the log, or while any turn in the log is `unknown` |
| `interrupt()` | sets the running turn's cancel event, from any thread; `False` when no turn runs here |
| `recover(gone=False)` | `None` when every turn has its end or one runs here; the newest `unknown` turn, unchanged, while a process or a process group with its `pid` exists or no `pid` was recorded; otherwise, or with `gone=True`, appends an `end` record with the status `exited` and no exit code, and returns that turn; raises `ValueError` when it would close a turn while another driver holds the log |

`recover()` never signals a process. A process id read from a file may belong to
another process by now, so stopping it is left to the host, which then calls
`recover()` again or passes `gone=True`. A `send()` that comes while
`recover()` reads and writes the log waits for it.

A driver locks the log with `flock` before it reads the turns and until the
turn's `end` is written, and so does `recover()` for its write. A second
driver on the same log, on another `Worker` or in another program, raises
`ValueError` and writes nothing. The lock ends with its process, so a driver
that was killed leaves the log free and its turn `unknown`. On a file system
that has no locks the log is driven unlocked.
