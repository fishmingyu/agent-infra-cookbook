# Orchestration

An orchestrator gives work to other agent programs and collects what they
did. Each of those programs is a harness, such as Claude Code, the Codex CLI,
Antigravity CLI or the agent this cookbook builds: it has its own loop, tools
and stored sessions, and the orchestrator drives it from outside as a worker
process.

The orchestrator is itself an agent, and the one a person talks to. It decides
what the tasks are, answers a worker's question or passes it to the person,
and reads what a merge stopped on. It does all of that through its tools, and
the tools are standard-library code with no model in it: they start processes,
read their events, keep the logs and queue the merges.

This chapter starts with one worker: how to drive a harness for a turn and
know how the turn ended. It passes
[one conversation between two harnesses](#one-conversation-two-harnesses).
Then it runs
[several workers on one repository](#several-workers-on-one-repository),
each in a checkout of its own, lets [a worker ask](#a-worker-that-asks) a
question it cannot settle and go on from the answer, and brings the branches
together through [a merge queue](#a-merge-queue).

From the second section on, each example starts from a sentence Kim says to
the orchestrator, and prints its tool calls among the lines of what the tool
does. A scripted model stands in for the orchestrator's model, so the examples
run offline. Each section then explains the code behind the tool, and its
"Set it up" calls that function directly, as code with no model would.
[The orchestrator as an agent](#the-orchestrator-as-an-agent) comes last: what its
tools are, and what holds whatever the model writes.

## The question

The July report needs a travel total, and a coding harness on this machine can
write it. A program, with no one at a terminal, should hand the harness that
task and later a second one in the same conversation. What does the program
start, what does it read, and how does it know the task was finished? What if
the harness hangs in a command, exits without a word, or outlives the program
that started it?

Most agents so far ran inside this process: a [subagent](phase5-subagents.md)
is an `Agent` on a thread, and its `Run` says how it ended. A
[remote agent](phase26-remote-agents.md) runs elsewhere and answers over A2A,
a protocol it serves. A harness is another process, one this program starts
itself. All the orchestrator has is a command line, the lines the harness
prints, signals and an exit code.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.76_drive_harness
```

A scripted harness stands in for the Codex CLI and prints the events codex
prints, so the example needs no harness installed and its output is the same on
every run. Turn 5 counts on the host to collect a process whose parent has
died, as a desktop or a server does; in a container where nothing does, the
stopped process stays listed, and the example says so and ends after turn 5.

```text
turn 1: Add a travel total to report.py.
  session: session-1
  message: I’ll check how report.py calculates totals, then add the travel total and run the project tests.
  tool: cat report.py
  tool: file_change
  tool: .venv/bin/python -m pytest -q
  message: Added travel_total() to report.py. All 3 tests passed.
  done
  -> completed, session session-1: Added travel_total() to report.py. All 3 tests passed.
turn 2: Add a changelog line for it.
  -> completed, session session-1 again, in a new process: CHANGELOG.md has a line for the travel total.
turn 3: Preview the report in a browser.
  -> interrupted (cancelled), answer None; session session-1 is kept
turn 4: Run the full test suite.
  -> exited, exit code 0, answer None: scripted exited with code 0 and no final event
turn 5: Run the full test suite again. The driver is killed while the harness runs it.
  the log shows: unknown, session session-1; its process still exists: True
  send() refuses: the old process may still be running
  recover() -> unknown
  the host stops the old process and waits until it is no longer listed
  recover() -> exited
turn 6: What did you finish?
  -> completed, session session-1: The full suite passed before the stop: 3 tests.
turns in the log: completed, completed, interrupted, exited, exited, completed
```

Six turns reach one session through six processes. Turn 4 exits with code 0 and
is not `completed`. Turn 5 is started by a second copy of the example that is
killed while the harness works; the harness process outlives it. The scripted
harness shows the mechanism, not what a live model would write.

## Set it up

```python
from agent.ext.orchestration.harness import Codex, Worker

worker = Worker(Codex(args=["-s", "workspace-write"]), "/path/to/repo", "state/worker-1.jsonl", timeout=1800)
turn = worker.send("Add a travel total to report.py.", on_event=print)
if turn.status == "completed":
    print(turn.answer)
    turn = worker.send("Add a changelog line for it.")   # the same session, a new process
```

`ClaudeCode()` drives Claude Code the same way, and `Antigravity()` the
Antigravity CLI, `agy`. Each needs its CLI installed and signed in, as `01_chat`
needs an API key.
`Cookbook(sessions)` drives [the agent this cookbook builds](#this-cookbooks-agent-as-a-worker),
which needs only the API key, in the environment of the orchestrator or in the
worker's `env=`. `Scripted(script, home)` needs none of it: it runs
[scripted.py](../agent/ext/orchestration/scripted.py), a process that replays a
JSON script, as `ScriptedClient` replays a model.

`Worker(harness, cwd, log)` takes:

| Argument | Default | Meaning |
| --- | --- | --- |
| `harness` | required | The adapter: `ClaudeCode`, `Codex`, `Antigravity`, `Cookbook` or `Scripted` |
| `cwd` | required | The directory the harness works in |
| `log` | required | The file that remembers this worker's turns and its session id |
| `timeout` | `None` | Seconds one turn may take before it is interrupted |
| `env` | `None` | The harness's environment; without it, this process's own |

`worker.send(prompt, on_event=...)` runs one turn and returns a `Turn`;
`worker.interrupt()` stops the turn in progress from any thread;
`worker.turns()` reads the log. `send(prompt, fresh=True)` starts a new session
when the harness no longer holds the old one. `drive()` is one turn with no
worker: the same arguments, with `resume=` and `log=` given by the caller. The
[reference](reference/harness-driver.md) lists every field.

## How it works

### Four ways to drive a harness

| Way | The orchestrator talks to | During a turn | The cost |
| --- | --- | --- | --- |
| A process for each turn | `claude -p --output-format stream-json`, `codex exec --json` | Nothing goes in: the prompt is the input, events come out, and a new message is a new turn | No one answers a question the harness would ask a person |
| A native SDK or app server: one long-lived process, a protocol both ways | `claude -p --input-format stream-json`, `codex app-server` | The orchestrator can send more while the turn runs | A client for each harness, since each speaks a different protocol |
| The Agent Client Protocol | An adapter for the harness | The same, through one protocol | An adapter for each harness, and only what it implements |
| A terminal | The harness's own interactive screen | Typed in, as a person would | No events: the orchestrator reads a screen, and whether the harness is idle is a guess |

This chapter builds the first row, and whole turns of it were run against Claude
Code, the Codex CLI and the Antigravity CLI, as
[Checked against the CLIs](#checked-against-the-clis) says. Of the second row
only the flags were checked, in each CLI's `--help`, where `codex app-server`
is marked experimental. The last three rows were not run here. The
rest of the chapter needs only what the first row gives: a prompt goes in,
events come out, and the session can be resumed.

### One process for each turn

`drive()` starts the harness in a process group of its own, with the prompt as
its standard input. The prompt is never an argument, so text that starts with
`--` cannot be read as an option. The prompt and what the harness writes to
stderr each go through a temporary file, which leaves one pipe, the harness's
output. One loop in the calling thread reads it, and nothing is left reading
when the turn returns. `on_event` and the log are steps of that loop: while one
of them is slow, what the harness prints waits in its pipe.

Each line is one JSON event in the harness's own shape. This is a whole turn
as codex-cli 0.171.0 printed it on 2026-12-04, asked to reply with one word:

```json
{"type":"thread.started","thread_id":"01a2406d-24eb-7ea1-9010-8bd618d12a70"}
{"type":"turn.started"}
{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"ok"}}
{"type":"turn.completed","usage":{"input_tokens":25293,"cached_input_tokens":15232,"cache_write_input_tokens":0,"output_tokens":5,"reasoning_output_tokens":0}}
```

A turn that changes a file has more lines. This one is codex-cli 0.171.0 on
2026-12-07, started as `codex exec -s workspace-write --json -` with "Add a
travel total to report.py." in a repository whose `AGENTS.md` names the test
command. Of its 24 lines, the five reading commands, a second message and two
checks are left out here, and so are the `id`, `status` and output fields.
`examples/76_drive_harness.py` scripts a harness that prints events like these,
with one reading command and a shorter last message, under a session of its own,
`session-1`; the lesson's figure plays that run without its third turn:

```json
{"type":"thread.started","thread_id":"01a24f61-528d-7552-9231-74e645bbb732"}
{"type":"item.completed","item":{"type":"agent_message","text":"I’ll check how report.py calculates totals, then add the travel total and run the project tests."}}
{"type":"item.started","item":{"type":"file_change","changes":[{"path":".../report.py","kind":"update"}]}}
{"type":"item.started","item":{"type":"command_execution","command":"/bin/zsh -lc '.venv/bin/python -m pytest -q'"}}
{"type":"item.completed","item":{"type":"command_execution","command":"/bin/zsh -lc '.venv/bin/python -m pytest -q'","exit_code":0}}
{"type":"item.completed","item":{"type":"agent_message","text":"Added `travel_total()` to report.py ... All 3 project tests passed. ..."}}
{"type":"turn.completed","usage":{"input_tokens":131742,"cached_input_tokens":108416,"cache_write_input_tokens":0,"output_tokens":524,"reasoning_output_tokens":24}}
```

A file change has no command, so the adapter names its `tool` event by the
item's type, `file_change`.

The adapter's `parse` turns each event into `Event`s of six kinds:

| Kind | Claude Code | Codex CLI |
| --- | --- | --- |
| `session` | `system` with subtype `init`: `session_id` | `thread.started`: `thread_id` |
| `message` | a `text` block of an `assistant` message | `item.completed` with an `agent_message` |
| `tool` | a `tool_use` block of an `assistant` message | `item.started` |
| `done` | `result` with `is_error` false and the subtype `success`; its `result` is the answer | `turn.completed`; the answer is the last `agent_message` |
| `failed` | any other `result`, but one whose `origin` is a task notification, which is `other` | `turn.failed` |
| `other` | everything else | everything else |

| Kind | Antigravity CLI | `python -m agent --events` |
| --- | --- | --- |
| `session` | `init`: `conversation_id` | `session`: `session_id` |
| `message` | the `text_delta` pieces of an `agent_response` step, joined when the step is `DONE` | `message` |
| `tool` | the first `step_update` of a `tool` step: `tool_name` | `tool_call` |
| `done` | `result` with the status `SUCCESS`; its `response` is the answer | `result` with the status `completed`; its `answer` |
| `failed` | any other `result`, and one with the status `SUCCESS`, `denied_actions` and no `response` | any other `result` |
| `other` | everything else | everything else |

A line that is not a JSON object is an `other` event with the line as its text.
So is a line JSON does not allow, though Python would read it: one that holds
`NaN`, an infinity or the same field twice.
A line longer than `MAX_LINE` bytes (1,000,000) is cut there and is an `other`
event too: no piece of it is read as JSON. So is a last line with no newline,
unless the output ended after it: while something still holds the output open,
more of that line may come. And so is a line with bytes that are not UTF-8:
a damaged line is kept as text and never repaired into an event.

### This cookbook's agent as a worker

The agent of the earlier chapters is a harness too, once it can be started
without its chat. `python -m agent --events` runs one request: the prompt is
standard input, and standard output holds one JSON event on each line. The
lines of a request with one tool call have this shape; the ids are made up
here.

```text
{"type": "session", "session_id": "3f2a9c0e5b7d4e1a8c6f0d2b4a697e31"}
{"type": "tool_call", "id": "call_1", "name": "add", "arguments": "{\"a\": 2, \"b\": 3}"}
{"type": "tool_result", "id": "call_1", "content": "5"}
{"type": "message", "text": "5"}
{"type": "result", "status": "completed", "answer": "5"}
```

The lines the chat prints at its start go to standard error. `--session-id`
with the id of the `session` event continues that conversation in a new
process. An id the file of sessions does not hold fails the request: started
as a new conversation, the worker would go on with nothing remembered and
still complete its turn. No one is asked anything: a tool call that needs
approval is rejected, which without a sandbox is every command. A request that
fails ends with `{"type": "result", "status": "failed", "error": ...}` and
exit code 1, and the steps it completed stay in the session.

```python
from agent import load_env
from agent.ext.orchestration.harness import Cookbook, Worker

load_env()  # the API key, from the orchestrator's own .env
worker = Worker(Cookbook("state/sessions.db", args=["--write"]), "/path/to/repo", "state/worker-2.jsonl")
```

`Cookbook(sessions)` keeps the worker's conversations in the SQLite file
`sessions`, and starts the package it was imported from, whatever the worker's
directory holds. The worker's directory is the agent's workspace, and nothing
more: the command reads no `.env` there, so the files a worker can write do
not choose where its next request is sent. The API key and every other setting
come from the environment the worker passes on.

```bash
uv run python -m examples.82_own_agent_worker
```

```text
turn 1: Compute 2 + 3.
  tool: add
  message: 5
  completed, exit code 0: 5
turn 2: Add 3 to the previous result.
  tool: add
  message: 8
  completed, exit code 0: 8
one session for both turns: True
```

The example starts the command twice through `Cookbook`, with a server on this
machine in the model's place. The second process adds to the 5 the first one
left in the session.

### The session is the harness's

The conversation lives in the harness: its files hold the messages, and the
orchestrator holds only the session's id. The driver keeps the newest id the
events report. The next turn passes it back, as `claude --resume ID` or
`codex exec resume ID`, and a new process continues the same conversation.

The id arrives from another process and goes onto a command line, so the driver
keeps it only if it starts with a letter or a digit, goes on with letters,
digits, `.`, `_`, `:` and `-`, and is at most 128 characters long. An id of
another form is reported as an `other` event.

### Exit is not done

A turn's status comes from its events, not from how the process ended:

| What the driver saw | Status | `answer` |
| --- | --- | --- |
| A `done` event | `completed` | the answer |
| A `failed` event | `failed` | `None` |
| No final event, and the driver stopped the harness | `interrupted` | `None` |
| No final event, and the process ended by itself | `exited` | `None` |
| The harness could not be started | `failed` | `None` |

Of several final events the last counts, except a `failed` one that the
harness prints after the driver stopped it; [Interrupt](#interrupt) says why.
The answer is fixed when the `done` event is read: a message the harness
prints after it changes nothing.

The exit code is recorded on the turn and decides nothing. A process that exits
with code 0 and no final event has not said the task is finished: it may have
crashed between two events or lost its connection. The reverse also happens. On
2026-12-04 Claude Code 2.1.317 answered a request its account could not pay for
with a `result` event whose `subtype` was `success` and whose `is_error` was
true, and exited with code 1. So the adapter reads a `result` as done only when
`is_error` is false and the subtype is `success`.

One `result` ends no turn. A turn can leave a command running in the
background, and the next turn on that session starts with a `result` for it:
`origin` is `{"kind": "task-notification"}`, the answer is empty, and the
prompt has not been read yet. Read as a final event it would give the harness
`LINGER` seconds for all of its work, so the adapter reads it as `other`.

A final event is not the end of the process either. A harness that is still
running `LINGER` seconds (10) after its last final event is stopped, and the
turn keeps the status that event gave it. A harness that closes its output
with no final event and runs on is stopped after the same wait, and that turn
is `interrupted`. When the harness has ended, whatever it left running in its
process group is killed, and the turn's end is written only once nothing is
left of the group.
When something is still in the group `INTERRUPT_WAIT` seconds after the
harness was collected, which can also happen where the group cannot be killed
safely, `drive()` raises `subprocess.TimeoutExpired` and writes no end: the
turn is `unknown`.
[Boundaries](#boundaries) lists when that happens.

### Interrupt

Setting `cancel`, a `timeout` that passes, `worker.interrupt()` from another
thread and Ctrl+C in the orchestrator all do the same: SIGINT to the harness's
process group, the signal a terminal's Ctrl+C sends, then SIGTERM, then
SIGKILL, each only if the harness still runs `INTERRUPT_WAIT` seconds (5)
after the signal before it. They work whether or not the harness still
prints. A turn stopped before any final event is `interrupted` and carries no
answer; a final event the driver read decides the turn here as anywhere, as
the end of this section says. The session id is kept, and the next turn can
resume it and ask what was done. What it answers is the session's account and
no record: under [Checked against the CLIs](#checked-against-the-clis) a
session says of a command that ran for five seconds that it never ran. After
`cancel`, a `timeout` or `worker.interrupt()` the turn is returned.

A Ctrl+C is held back while the turn runs. Python would raise
`KeyboardInterrupt` between any two instructions of the driver, perhaps with
the harness started and nothing in the log to say so. So for the length of a
turn the driver only counts the signal: it stops the harness as `cancel`
would, writes the turn's end, and only then lets `KeyboardInterrupt` reach the
caller. A second Ctrl+C kills the process group at once and no longer waits
for the three signals. This holds for a turn in the main thread, the only one
Python interrupts; the
[reference](reference/harness-driver.md#keyboard-interrupt) says what a turn
in another thread needs.

The driver reads on between the signals, so a harness that prints while it
shuts down is not held up. An error that `on_event` raises stops the harness
in the same way and propagates once the turn's end is in the log. What the
driver had read before the error and what it reads then is logged and decides
the turn as before; only `on_event` is not called again.

A final event read before the stop still decides the turn: the harness had
said how it ended. While it is being stopped a harness can still print. A
`done` event then counts, since the harness says it finished. A `failed` event
then is its report of the interrupt, and the turn stays `interrupted`. Before
it stops a harness the driver reads what the harness has printed and looks for
its exit, so a harness that failed while `on_event` was busy stays `failed`,
whether it has ended by then or runs on.

### The log, and a turn whose end is unknown

A worker's log is a file of JSON lines. Each record names its turn by number,
counted from 1 in the order the turns were launched. The driver appends, in
order:

| Record | Written | Holds |
| --- | --- | --- |
| `launch` | before the process starts, and flushed to disk | the command line, directory, prompt and the id resumed |
| `started` | when the process exists | its process id |
| `session` | when the harness reports a new id, before the line that carried it | the id |
| `event` | for every line read that is not blank | the line, without the spaces, tabs and line ends around it, and `cut` when it was not read as a whole line of UTF-8 |
| `end` | after the process has stopped | the turn |

A `Worker` made again on the same log, after a restart, reads the newest
session id from it and resumes that session.

A `launch` with no `end` says only that the driver was about to start a
process and never recorded how the turn ended. The process may never have
started. It may have ended unseen. Or it may still be running: the harness is
in a process group of its own and can outlive the orchestrator, as in turn 5 of
the example. That turn's status is `unknown`: not `exited`, since the process
may be running, and not `completed`. Two processes writing one session is what
the worker refuses: while any turn in the log is `unknown`, `send()` raises
until `recover()` has closed it, and so does `drive()` on that log.

`recover()` looks for a process, or a process group, with the recorded id: a
command the harness started can outlive it in its group. While either exists,
the turn stays `unknown`. The driver does not signal it, because an id read
from a file may belong to another process by now; stopping it is the host's
decision. Once neither exists, or the host passes `gone=True`, the turn is
written as `exited`, with no exit code. What the harness did after the
orchestrator stopped reading was never read, so the next turn resumes the
session and asks. An `end` record closes nothing if it does not hold every
field of a turn, holds fields that contradict its status, names another
process id than the one its turn recorded, says the harness could not start
when a record of its process is in the log, or names a turn that already has
its end: a turn is not read as ended on the word
of a line that is damaged or not its own. A turn whose `launch` line is damaged
is still a turn, as long as a later record names it.

This is the rule of [durable execution](phase8-durable.md), applied to a
process: record the intent before the effect, and treat work whose end was not
recorded as unknown, not as done and not as never started.

Two things keep a second driver off a session that a turn may be running in:

| The first driver | What stops a second one on its log |
| --- | --- |
| is running its turn | the log is locked from before its turns are read until the end is written: `send()` raises `ValueError` and starts nothing |
| is gone, and its harness may not be | the lock went with its process, and the turn it left is `unknown`: `send()` raises until `recover()` finds the harness gone |

The lock is the system's own, on the file, so nothing is left to clean up
after a driver that was killed.

## One conversation, two harnesses

Kim has asked Claude Code four questions about the travel total and wants a
second opinion from Codex on the fifth. Codex has seen none of the four turns:
they are in Claude Code's session, which only Claude Code can resume. And when
the sixth question goes back to Claude Code, its session knows nothing of what
Codex said. What does each harness have to be sent?

The orchestrator keeps a record of its own: each turn's question and answer,
whichever harness ran it. For each harness it knows the last turn that harness
has seen, its cursor. A prompt then carries the turns after the cursor and the
question.

### Run it offline

```bash
uv run python -m examples.81_switch_harnesses
```

```text
Kim: Where does the travel total come from?
turn 1, claude starts session-1: the prompt is the question alone, 38 characters
the agent: travel_total() in travel.py adds up the travel rows of ROWS.
Kim: What is it for July?
turn 2, claude resumes session-1: the prompt is the question alone, 20 characters
the agent: 360: the train to the fair, 420, less the refund of 60.
Kim: Print it with two decimals in export.py.
turn 3, claude resumes session-1: the prompt is the question alone, 40 characters
the agent: export.py prints 360.00 now.
Kim: Does check.py still pass?
turn 4, claude resumes session-1: the prompt is the question alone, 25 characters
the agent: Yes, check.py passes.
Kim: Get a second opinion on that total from Codex.
turn 5, codex starts session-2: the prompt is turns 2, 3, 4, not turn 1, then the question, 471 characters
the agent: Yes. Both travel rows are counted, and the refund counts as -60.
Kim: Note in report.py that the total was checked twice.
turn 6, claude resumes session-1: the prompt is turn 5, then the question, 268 characters
the agent: report.py says so now, and names both checks.
the last turn each has seen: claude 6, codex 5
the prompt of turn 6:
  Turns of this conversation that you have not seen:
  Turn 5, asked of codex: Is 360 the right travel total for July?
  Turn 5, codex answered: Yes. Both travel rows are counted, and the refund counts as -60.
  Your turn: Note in report.py that the total was checked twice.
with no session to resume, turn 6 would be 509 characters
```

Kim never names a session or says what a prompt carries. The agent chose the
harness for each thing she said with its tool `send_worker`, and for the fifth
wrote out the question her "that total" stood for. Codex started with three of
the four earlier turns: the example's limit is 400
characters of earlier turns, the oldest turn did not fit, and the prompt said
that one was left out. Claude Code was sent one turn, the only one it had not
run itself.

### Set it up

```python
from agent.ext.orchestration.conversation import Conversation
from agent.ext.orchestration.harness import ClaudeCode, Codex, Worker

workers = {
    "claude": Worker(ClaudeCode(), "/path/to/repo", "state/claude.jsonl", timeout=1800),
    "codex": Worker(Codex(args=["-s", "read-only"]), "/path/to/repo", "state/codex.jsonl", timeout=1800),
}
talk = Conversation("state/conversation.jsonl", workers, limit=8000)
talk.send("claude", "Add the travel total to report.py.")
turn = talk.send("codex", "Is that total right?")
print(turn.answer, turn.carried, turn.cut)
talk.send("claude", "Apply what Codex found.")
```

Each harness has a `Worker` and a log of its own, as in the first section, and
both work in the same directory. A `Conversation` made again on the same file
goes on from it.

### What a prompt carries

| The harness asked | Its prompt carries | Because |
| --- | --- | --- |
| ran the turn before | the question | its session holds the rest |
| has no session | the turns so far, up to the limit, then the question | it has seen nothing |
| has a session that is behind | the turns after its cursor, up to the limit, then the question | its session holds the earlier ones |

A harness's cursor is the last turn it ran to completion in the session its
worker holds: that turn's prompt brought what the session had missed until
then. The record keeps each turn's session id for this. A turn that did not
complete moves no cursor, so the next prompt to that harness carries the same
turns again, and its own question and missing answer are carried to no one. A
worker whose log holds no session has seen nothing, whatever the record says,
and so has a new session whose first turn failed.

The limit counts the characters of the turns carried. Whole turns are kept from
the newest back, and the first line of the prompt says how many older ones were
left out. A turn that is cut is not sent later: the harness's cursor moves past
it with the turn it answers. The [reference](reference/harness-conversation.md)
has the prompt's exact text.

### Two records

| | The conversation's record | A harness's session |
| --- | --- | --- |
| Kept by | the orchestrator, in one file | the harness, wherever it keeps sessions |
| Holds | each turn's question and answer, and the harness asked | that harness's own turns: its prompts, tool calls, the files it read, its answers |
| Read by | the orchestrator, for any harness | that harness alone, when it resumes |

So a switch loses detail in one direction only. Codex gets Claude Code's
answers and not the files Claude Code read to reach them; it reads them again
if it needs them. Going back loses nothing: Claude Code's session still holds
all it did, and gains Codex's answer.

Resuming a session also sends the model the same beginning as the turn before,
which a [prompt cache](phase6-context-engineering.md#keep-the-prefix-stable) can reuse, while a new session
starts with a prompt no cache has seen. Whether a given CLI reuses the cache
when it resumes was not measured here.

## Several workers on one repository

The July report now needs three totals, and three harnesses could write them
at the same time. In one checkout they would edit each other's
files, and one worker's tests would run on another's half-written change. What
does each worker get to work in, and who says which files are its own?

Each task gets a [git worktree](https://git-scm.com/docs/git-worktree): a
second checkout of the same repository, with its own files and its own branch.
A task names the files its worker may write, and the orchestrator compares
what changed with that list after every turn.

### Run it offline

```bash
uv run python -m examples.77_isolate_workers
```

The example needs git. A scripted model stands in for the agent's model: it
writes the three tasks and calls `run_tasks` with them. A scripted harness
stands in for the Codex CLI again, and each scripted worker waits for a file
the example makes when another task gets that far, so the lines come in the
same order on every run.

```text
Kim: Add totals for travel, meals and lodging.
the agent calls run_tasks with 3 tasks:
task travel-total: writes travel/*, tests/test_travel.py
task meals-total: writes meals/*, tests/test_meals.py
task lodging-total: writes lodging/*, tests/test_lodging.py
start travel-total in worktrees/travel-total, on branch travel-total: 1 of 2 running
start meals-total in worktrees/meals-total, on branch meals-total: 2 of 2 running
done travel-total in 1 turn: tests/test_travel.py, travel/total.py committed on its branch
start lodging-total in worktrees/lodging-total, on branch lodging-total: 2 of 2 running
back to meals-total: it changed FORMAT.md, outside what its task may write
done lodging-total in 1 turn: lodging/total.py, tests/test_lodging.py committed on its branch
done meals-total in 2 turns: meals/total.py, tests/test_meals.py committed on its branch
run_tasks returns: travel-total done in 1 turn, meals-total done in 2 turns, lodging-total done in 1 turn
the agent: The three tasks are done, each on a branch of its own. meals-total took two turns, the others one.
in Kim's own checkout, on main: FORMAT.md, report.py
run again on the same record: travel-total done, meals-total done, lodging-total done
```

The agent wrote the three tasks; everything between its call and what the call
returned is the tool's code, with no model in it. Lodging waits for a slot: two
harnesses run at a time. Each task may write a directory and its tests, as
`travel/*` and `tests/test_travel.py`; a pattern covers every path under the
directory. Meals also rewrote `FORMAT.md`, the column names every task reads
and none may write, so the task went back to its worker, in the same session,
and was done on the second turn. Kim's own checkout still holds what it held:
every change is on a task's branch. The last line runs the list the agent
wrote, which the orchestrator kept in a file, on the same record, and no
harness starts.

### Set it up

```json
{"tasks": [
  {"name": "travel-total", "prompt": "Add travel_total(rows) in travel/, with its tests.",
   "writes": ["travel/*", "tests/test_travel.py"]},
  {"name": "export", "prompt": "Add export/, which prints the totals, with its tests.",
   "writes": ["export/*", "tests/test_export.py"], "after": ["travel-total"]}
]}
```

```python
from agent.ext.orchestration.harness import Codex, Worker
from agent.ext.orchestration.tasks import read_tasks, run_tasks

def worker(task, directory):
    return Worker(Codex(args=["-s", "workspace-write"]), directory, f"state/{task.name}.jsonl", timeout=1800)

results = run_tasks(read_tasks("tasks.json"), "/path/to/repo", "/path/to/worktrees", worker,
                    "state/record.jsonl", cap=2, on_change=print)
```

| In a task | Meaning |
| --- | --- |
| `name` | The task's name, and the name of its branch and of its worktree's directory |
| `prompt` | What its worker is asked; the paths it may change are added as a last line |
| `writes` | The paths the worker may change, as `fnmatch` patterns: `tests/*` covers every path under `tests` |
| `after` | The tasks that must be done before this one starts |

`run_tasks()` returns a `Result` for each task: `done` with the branch's
commit, `refused` with the paths that are not the task's, `failed` with an
error, `asked` for one whose worker [waits for an answer](#a-worker-that-asks),
or `waiting` for a task that never started. The
[reference](reference/worker-tasks.md) lists every field.

### What a worktree keeps apart

| Thing | In a worktree | So |
| --- | --- | --- |
| Tracked files | A copy for each worker | Two workers can edit the same file without seeing each other |
| The branch | One for each worker | Git refuses to check out one branch in two worktrees |
| History | Shared | A commit made in one is there for all |
| Files git does not track, such as `.env` or installed packages | Missing | Each worktree is set up before its first turn |
| Ports, databases, caches | The host's, shared | Two test servers on port 8000 collide |
| Credentials in the home directory | Shared | A worktree bounds nothing; a [sandbox](phase5-safety.md) does |

A worktree separates the files of the repository and nothing else. It is the
place a worker's changes land, so that a second worker and the person at the
main checkout never see them half done.

### The files a task may write

After a turn that completed, the orchestrator asks git which paths in the
task's worktree differ from the commit the task started from. That covers a
file the harness edited, added, deleted or committed itself. Nothing is
staged for the look, so a worker that is sent back finds its worktree as it
left it and can undo a change with git. Each path is held against `writes`:

| What changed | The task |
| --- | --- |
| Only paths `writes` covers | is committed on its branch and is `done`; a worktree its harness moved to another branch fails the task instead |
| Another path, and tries are left | goes back to its worker: the next prompt, in the same session, names those paths |
| Another path, after `tries` looks (2) | is `refused`; the orchestrator commits nothing, and the worktree stays for a person to read |
| Nothing, because the turn did not complete | is `failed`, with the turn's status and error |

The check runs after the turn, so it finds a change and does not prevent one.
What a harness can touch while it runs is set by its own permissions and by a
sandbox around it.

Two tasks that may write the same file would conflict when their branches
meet, so `read_tasks()` refuses a path with two owners. Workers that never
touch the same file can still disagree about what a column is called. A file
that says so, here `FORMAT.md`, is written before any worker starts and is in
no task's `writes`.

### A cap, and tasks that wait

At most `cap` harnesses run at once (2). A task starts when a slot is free
and every task it is `after` is done; tasks start in the order they are given.

A task that is `after` others needs their work. Its branch starts from the
commit the repository has checked out, and the branches of those tasks are
merged into it before its worker starts. With one owner for each file these
merges do not conflict; one that does fails the task before any harness runs.
What the others wrote is not held against the task: its starting commit is the
one after the merges.

Nothing here merges a branch into the one the repository has checked out. The
branches wait there for a check of the combined result.

### The record

The orchestrator's own file holds one JSON line when a task starts, with the
commit it started from, and one when it ends. Run again on the same record:

| The record shows | On the next run |
| --- | --- |
| `done` | The task is returned as done and no harness starts |
| `started` and no `done` | The task goes on in its worktree, from the same starting commit, and its worker resumes its session |
| Nothing | The task starts as new |

A worker's own log still decides whether a turn may start: a task whose worker
has an [unknown turn](#the-log-and-a-turn-whose-end-is-unknown) fails until
`recover()` closes it.

The record is locked for as long as a call runs. A second `run_tasks()` on the
same file, in this program or another, raises `OSError` before it starts a
worktree or a harness; once the first has returned, or its process is gone,
the next call goes on from what the record shows.

## A worker that asks

The worker on the travel total does not know which currency the total uses.
The harness cannot ask Kim: nothing goes in while a turn runs, and Kim may
answer in three hours. Holding a process open until then keeps a slot under
the cap for a worker that does nothing. How does a worker put a question to
someone outside its turn, and how does the answer reach it?

The orchestrator offers the worker one command, `ask`. It writes the question
to a file and tells the model to end its turn. The orchestrator then parks
the task: no process runs for it, and its slot goes to another task. When
the answer is in the file, the worker's next turn, in the same session, has
the answer as its prompt.

### Run it offline

```bash
uv run python -m examples.79_call_orchestrator
```

```text
travel-total can call the MCP tool ask; meals-total can run the program ask.py in its shell
Kim: Add totals for travel, meals and lodging to the July report.
the agent calls run_tasks with 3 tasks, one harness at a time:
  start travel-total
  travel-total asked kim and ended its turn (travel-total-1): Which currency does the travel total use?
  start meals-total
  meals-total asked kim and ended its turn (meals-total-1): Does a tip count as a meal?
  start lodging-total
  done lodging-total
  -> travel-total asked, meals-total asked, lodging-total done
the agent: lodging-total is done. Two workers wait for your answer. travel-total: Which currency does the travel total use? meals-total: Does a tip count as a meal?
no harness runs, and asks.jsonl holds what was asked; Kim answers:
Kim: US dollars, two decimals. And yes, a tip is part of a meal.
the agent calls answer for travel-total-1: US dollars, two decimals.
the agent calls answer for meals-total-1: Yes, a tip is part of the meal.
the agent calls run_tasks again, with no new task:
  wake travel-total in its session, with the answer to travel-total-1
  done travel-total
  wake meals-total in its session, with the answer to meals-total-1
  done meals-total
  -> travel-total done, meals-total done, lodging-total done
the agent: The three tasks are done, each on a branch of its own.
travel-total: 2 turns, the second resumes session-1 with the prompt:
  The answer to your question travel-total-1 (Which currency does the travel total use?), from kim: US dollars, two decimals.
```

One harness runs at a time here. Travel asked and ended its turn, so meals
started in its slot, and lodging in the slot meals left. `run_tasks` then
returned the two questions to the agent. Nothing Kim had said answers them, so
the agent ended its run with them: nothing ran, and two questions waited in
one file. Kim's reply was the agent's next run. It called `answer` once for
each question, by its id, and `run_tasks` again, which started no task anew:
it sent each parked worker one more turn, in the session the worker already
had.

### Set it up

```python
import json

from agent.ext.orchestration.ask import Asks
from agent.ext.orchestration.harness import Codex, Worker
from agent.ext.orchestration.tasks import read_tasks, run_tasks

asks = Asks("state/asks.jsonl")

def worker(task, directory):
    server = asks.mcp(task.name)  # the command and arguments of this worker's MCP server
    args = ["-s", "workspace-write",
            "-c", f"mcp_servers.orchestrator.command={json.dumps(server['command'])}",
            "-c", f"mcp_servers.orchestrator.args={json.dumps(server['args'])}",
            "-c", 'mcp_servers.orchestrator.default_tools_approval_mode="approve"']
    return Worker(Codex(args=args), directory, f"state/{task.name}.jsonl", timeout=1800)

def run():
    return run_tasks(read_tasks("tasks.json"), "/path/to/repo", "/path/to/worktrees", worker,
                     "state/record.jsonl", asks=asks)

for result in run().values():
    for ask in result.asks:  # of the tasks that are `asked`
        if ask.answer is None:  # one answered on an earlier run waits to be sent, and takes no second answer
            asks.answer(ask.id, input(f"{ask.worker} asks {ask.to}: {ask.question}\n> "))
run()  # each parked worker goes on from its answer
```

`run_tasks()` can be called again whenever an answer has arrived. A host that
can answer at once does it in `on_change`, which hears a task that is parked,
and the worker goes on in the same call. An answer written from another
thread or process while the call runs is found within a tenth of a second,
and wakes its task as soon as a slot is free.

Keep the file of asks outside every worktree: a file inside one would be
listed among the task's changed paths. For the program form, give it a
directory of its own, since the harness's sandbox must let the model's shell
write there. That layout was not run against a CLI; the one run had the file
inside the worker's directory.

### One command, offered two ways

| | As an MCP tool | As a program |
| --- | --- | --- |
| The harness is given | a server when it starts: `asks.mcp(name)` | a command line in its prompt or in a skill: `asks.program(name)` |
| The model learns of it from | the tool's description, in the tool list its harness gives it | what the prompt or the skill says |
| It runs | as a process the harness starts, outside the sandbox of the model's shell commands | in the model's shell, inside that sandbox, which must let it write the file of asks: its directory is one more writable root |
| What can stop it | the harness's approval for MCP tools | the harness's rules for shell commands |
| The model's context holds | the tool's name, description and schema, under 500 characters as JSON, in the tool list of every request, asked or not | the sentence that gives the command line, in the prompt that holds it and in the requests after it; from a skill, the skill's one line until the model reads the skill |

For this one command the two cost about the same. They part when an
orchestrator offers many: each tool of a server is listed in every request,
used or not, unless the harness
[keeps its tools out of the request until a search finds them](phase5-mcp.md#keep-tool-catalogs-out-of-the-initial-context),
while a skill that names ten programs is still one line until a worker needs
it. What a CLI lists in its requests is its own to decide. In the one turn
seen with Claude Code, the model looked the tool up with the CLI's tool
search before it called it, so its first request did not hold the
definition.

Both write the same line to the same file, and both answer the model with the
same sentence: the question is recorded, end your turn, the answer will be
your next prompt. The program also reads the file and the worker's name from
the variables `ORCHESTRATOR_ASKS` and `ORCHESTRATOR_WORKER`, set with
`env=asks.env(name)`, so that one skill serves every worker. A harness may
keep its own variables from the commands its model runs; `asks.program(name)`
carries both as options instead. Everything after the options is the
question, quoted or not; before it, an option the program does not know is
refused with exit code 2.

`to` is a name. When it names another task of the call, `run_tasks()` carries
the question to that task's worker, as
[a question for another worker](#a-question-for-another-worker) shows. Any
other name is the host's: the ask stays open until `asks.answer()` is called.

### Parked, then woken

| When | The task |
| --- | --- |
| A turn completes and its worker has an ask whose answer it was not sent | is `asked`: its slot is free, and its paths are not compared yet |
| Every ask of a parked task has an answer | gets a turn before any new task starts, once a slot is free; the answers are the prompt |
| That turn completes | has its answers marked delivered; it is parked again if it asked again, and its paths are compared if not |
| That turn does not complete | is `failed`; the answers are not delivered |
| Nothing runs and no parked task has its answers | stays `asked`, and `run_tasks()` returns |

A turn that ends in a question is not a try: `tries` counts the times a task's
paths were compared. On a later call with the same record and the same file of
asks, a task that had asked is not sent its prompt again. It is parked from
the start, which `on_change` hears, and goes on from its answers before any
new task starts. The record and the file of asks belong together: a call
whose asks hold a question under the name of a task its record has not started
raises `ValueError`.

### A question for another worker

```bash
uv run python -m examples.80_ask_a_worker
```

```text
report is after travel-total and may ask its worker; one call, one harness at a time:
  start travel-total
  done travel-total
  start report
  report asked travel-total and ended its turn (report-1): Does travel_total() return dollars or cents?
  send travel-total the question report-1, a turn in its session
  travel-total answered report-1: Dollars, rounded to two decimals.
  wake report in its session, with the answer to report-1
  done report
  -> travel-total done, report done
travel-total: 2 turns, the second resumes session-1 with the prompt:
  The worker report asks you: Does travel_total() return dollars or cents?
  Answer in your reply. Change no file.
asks.jsonl:
  {"ask": "report-1", "worker": "report", "to": "travel-total", "question": "Does travel_total() return dollars or cents?"}
  {"ask": "report-1", "answer": "Dollars, rounded to two decimals."}
  {"ask": "report-1", "delivered": true}
```

No harness talks to another. The report's worker asked under the name of the
task `travel-total`, and its question is a line in the same file a question
for Kim would be. That task was done: no process ran for it, and its worker's
session held what it knew. The orchestrator sent that worker the question as
one more turn, recorded the turn's answer as the ask's, and woke the report's
worker with it.

| The task named in `to` | The question |
| --- | --- |
| is done, and a slot is free | is one turn in its worker's session; what the turn answers is the ask's answer |
| has not started, runs, is parked or did not get done | stays open: the task that asked stays parked, and the host may answer |
| is done, and its turn does not complete or says nothing | stays open, and `on_change` hears why; a later call sends it once more |

Only a task that is done is sent a question: its paths are compared and
committed, so a turn that only answers cannot be taken for its work. Two
workers that ask each other both stay parked, and `run_tasks()` returns with
both `asked`. The worker that answers is told to change no file. What it
changes anyway is neither compared nor committed, and the
[merge queue](#a-merge-queue) stops a branch whose worktree holds changes that
are not committed.

### The file of asks

One JSON line for each question, each answer and each answer delivered:

```json
{"ask": "travel-total-1", "worker": "travel-total", "to": "kim", "question": "Which currency does the travel total use?"}
{"ask": "travel-total-1", "answer": "US dollars, two decimals."}
{"ask": "travel-total-1", "delivered": true}
```

Workers append to it from their own processes. Each write locks the file
from its read on, so two commands of one turn that ask at once get a number
each. An answer is written by whoever calls `asks.answer()`, and a second
answer to one question is refused. The [reference](reference/worker-asks.md)
has the rest.

## A merge queue

Three workers are done, and each left a branch that passes Kim's check. Merged,
the three count the hotel breakfast twice: meals took it for a meal, lodging
for a night's cost, and neither branch shows the other's choice. Who merges,
who notices, and who fixes it?

The orchestrator takes the branches one at a time. Each one is a candidate. It
is read by a reviewer that has none of its author's conversation, merged into
a branch of the queue's own, and checked there together with everything
merged before it. A candidate that is stopped goes back to the worker that
wrote it, with what stopped it as the prompt.

### Run it offline

```bash
uv run python -m examples.78_merge_queue
```

```text
Kim: Fill in the three totals of the July report.
the agent calls run_tasks with 3 tasks
run_tasks returns: travel-total done, lodging-total done, meals-total done
the agent: The three totals are filled in, each on a branch of its own.
check.py on each branch alone: travel-total passes, lodging-total passes, meals-total passes
Kim: Merge them.
the agent calls merge
review travel-total
back to travel-total, try 2 of 2, from the review: reject: travel_total() skips the refund, a travel row with a negative amount.
review travel-total
check travel-total, merged into the queue's worktree
merged travel-total
review lodging-total
check lodging-total, merged into the queue's worktree
merged lodging-total
review meals-total
check meals-total, merged into the queue's worktree
back to meals-total, try 2 of 2, from the check: AssertionError: the totals count 1100 and the rows hold 1070: a row is counted twice
review meals-total
check meals-total, merged into the queue's worktree
merged meals-total
merge returns: travel-total merged at try 2, lodging-total merged at try 1, meals-total merged at try 2
the agent: The three branches are merged on the branch queue. The check passes there. travel-total and meals-total each went back to its worker once. Your own branch is as you left it.
on the branch queue: Merge branch 'travel-total' into queue; Merge branch 'lodging-total' into queue; Merge branch 'meals-total' into queue
Kim's checkout, on main, is as she left it: the July report
after git merge --ff-only queue in her checkout, check.py passes
meals-total: 2 turns, the second resumes session-3 with the prompt:
  With your branch merged into the branch queue, `python -B check.py` fails:
  AssertionError: the totals count 1100 and the rows hold 1070: a row is counted twice
  The branch queue holds what was merged before yours. Fix your part of it.
5 reviews, 5 of them in a new session; the first begins:
  Review the branch travel-total, which is checked out here. Its task was:
  Fill in travel_total(rows) in travel/, with its tests.
```

Kim spoke twice, and the agent called one tool each time: `run_tasks` for the
three totals, `merge` for the queue. The check passed on every branch alone
and failed on the third merge. The
reviewer stopped a branch the check let through: the check only asks that the
totals count no more than the rows hold, and with the other two totals still
at 0, a travel total that is 60 too high is far below that. Both workers were
sent back once, in the sessions they wrote their branches in. `merge` returned
each branch's status and the try it was merged at, and `main` moved only when
Kim merged the queue's branch herself.

### Set it up

```python
from agent.ext.orchestration.harness import ClaudeCode, Codex, Worker
from agent.ext.orchestration.integrate import integrate
from agent.ext.orchestration.tasks import read_tasks, run_tasks

tasks = read_tasks("tasks.json")

def worker(task, directory):
    return Worker(Codex(args=["-s", "workspace-write"]), directory, f"state/{task.name}.jsonl", timeout=1800)

def review(task, directory):  # another harness, which may read and not write
    return Worker(ClaudeCode(args=["--permission-mode", "plan"]), directory, "state/reviews.jsonl", timeout=900)

done = run_tasks(tasks, "/path/to/repo", "/path/to/worktrees", worker, "state/record.jsonl")
candidates = [task for task in tasks if done[task.name].status == "done"]
merged = integrate(candidates, "/path/to/repo", "/path/to/worktrees", worker, "python -m pytest -q", review=review)
for candidate in merged.values():
    print(candidate.task, candidate.status, candidate.found, candidate.problem)
```

`worker` is the function `run_tasks()` was given: a `Worker` on the same log
resumes the session that wrote the branch. Every review starts a new session,
also on a log that held one before.

| Argument | Default | Meaning |
| --- | --- | --- |
| `check` | required | A shell command run in the queue's worktree; exit code 0 passes |
| `into` | `"queue"` | The queue's branch, and its worktree's directory under `root` |
| `tries` | `2` | How often one candidate may enter the stations in a call |
| `review` | `None` | `review(task, directory)` returns the reviewer's `Worker`; without it no candidate is reviewed |
| `sandbox` | `None` | The [sandbox](phase5-safety.md) the check runs in; without it, none |
| `timeout` | `60.0` | Seconds the check may run, 120 at most |
| `on_change` | `None` | Hears a `Candidate` at each station and at its end |

### Three stations

| Station | Where | Passes when | Otherwise the owner is sent |
| --- | --- | --- | --- |
| Review | The candidate's worktree, in a new session of the reviewer's harness | The answer's first word is `approve` | The reviewer's answer |
| Merge | The queue's worktree: `git merge --no-ff --no-commit` | Git merges without a conflict, and the merge changes only paths in the task's `writes` | The paths that conflict, and to merge the queue's branch into its own; or the paths that are not its task's |
| Check | The queue's worktree, on the merge that is not committed yet | The command exits 0 in time | The command's output |

The reviewer gets the task's prompt and the commit to compare the branch with,
and nothing of what the owner said or tried. It answers in words, so only the
first word is read, whatever marks a model sets before it, such as `**`. A
candidate whose answer begins with neither word fails: nobody can tell which
was meant, and its owner has nothing to act on. The reviewer is told to change
no file, and a candidate whose reviewer changed one fails. A commit the
reviewer made is taken off the task's branch, also when Ctrl+C ends the
review, so no later call merges it as the owner's work. Its changes stay in
the worktree, where a person can look at them, and the candidate fails in
every call until they are gone. A reviewer or an owner that leaves the
worktree on another branch fails the candidate the same way: only what is on
the task's branch, checked out in the task's worktree, is a candidate.

The merge also shows which paths the candidate changes on the queue's branch.
They are held against the task's `writes` at every merge, in every call, as
`run_tasks()` held them after each turn. A branch that carries another task's
file, or the check itself, is stopped before the check runs.

The check runs on files no branch holds: the merge of this candidate with
every one merged before it. The merge is committed only after the check has
passed, so the queue's branch holds no merge that was not checked, also after a
call that was stopped in the middle. Before every merge the queue's worktree is
reset and the files a check left there are removed, except those git ignores.

The check has to pass where the queue starts, at the commit the checkout is
on. The first call runs it there before any candidate, and raises when it
fails: a check that fails with nothing merged would stop every candidate, and
no owner could fix it. A first check that fails, cannot be run or is stopped
leaves no queue behind, so the next call runs it again.

### Back to the owner

A candidate that a station stops is not repaired by the orchestrator, which has
no model. Its owner gets one more turn in its own session, where the task, the
files and its reasons are still in the conversation. After the turn the
orchestrator commits the owner's worktree, and the candidate enters the
stations again, review first. A worker that makes the check pass by editing
the check is stopped at the merge, when the check is not among its task's
paths. A candidate whose owner's turn did not complete is `failed`. One whose
owner left its branch with no commit the queue's branch lacks, by giving its
change up, is `merged`: nothing of it is left to merge.

Each entry into the stations is a try. After `tries` of them the candidate is
`held`: its branch and worktree stay as its owner left them, the queue's
branch holds nothing of it, and `problem` is what stopped it last. The queue
goes on with the next candidate. A task that is `after` another is tried once
that one is merged, wherever the two stand in the list. While the other is not
merged it is `waiting` and is not tried, since its branch holds the other's
commits.

### Git is the record

The queue keeps no file. A branch with no commit the queue's branch lacks is
merged, and a later call returns it as `merged` without a turn. A candidate
that was held or failed is tried again from the first station, with `tries`
tries. One whose worktree holds changes that are not committed fails before any
turn is spent on it: the branch lacks them, so they would not be merged.

The queue's branch is not `main`. A branch can be checked out in one worktree
only, and `main` is checked out in Kim's. So the queue merges on a branch of
its own, in a worktree under `root`, which starts from the commit her checkout
is on. Once it holds what she wants, `git merge --ff-only queue` in her checkout
moves `main` there without a merge of its own. On a later call the commit her
checkout is on is merged into the queue's branch first, so the queue checks
candidates against what `main` holds by then. That merge is checked as a
candidate's is, and a call raises when it fails: it has no worker to go back
to. The [reference](reference/merge-queue.md) has the rest.

The queue does not ask whether Kim read the three diffs before she moved
`main`. [When can a change merge unread?](software-factories.md) has what teams
that stopped reading report, and the rules others keep.

## The orchestrator as an agent

Every section so far has a decision that the calling code made: which tasks
there are, what the answer to a worker's question is, what happens to a
candidate the queue holds, which harness is asked next. A person who wants
the July report changed writes none of that. They say what they want, and an
agent turns it into those calls.

[`Orchestrator`](reference/orchestrator-agent.md) is that step. It holds what
the functions above need and returns them as tools for an
[`Agent`](phase4-context.md) of this cookbook. Beside them the agent gets a
shell, to read the repository, edit it and commit with:

```python
from pathlib import Path

from agent import Agent, JSONSession
from agent.ext.orchestration.ask import Asks
from agent.ext.orchestration.harness import Codex, Worker
from agent.ext.orchestration.orchestrator import Orchestrator
from agent.tools.shell.command import command_tool
from agent.tools.shell.sandbox import Policy, choose

asks = Asks("state/asks.jsonl")

def worker(task, directory):
    return Worker(Codex(args=["-s", "workspace-write"]), directory, f"state/{task.name}.jsonl",
                  timeout=1800, env=asks.env(task.name))

orchestrator = Orchestrator("july", "worktrees", worker, "state/tasks.json", "state/record.jsonl",
                            asks=asks, check="python -m pytest -q")
shell = command_tool(choose(), Policy(Path("july").resolve(), writable=True, git=True))
lead, session = Agent(tools=[*orchestrator.tools(), shell]), JSONSession()
lead.run("Add a travel total and a meals total to the July report, then merge them.", session=session)
```

| Tool | The model writes | It calls | The model reads |
| --- | --- | --- | --- |
| `run_tasks` | the tasks: for each a name, a prompt, the paths it may change and the tasks it is after | [`run_tasks()`](#several-workers-on-one-repository) | each task's status, and the questions of a task that is parked |
| `answer` | an ask's id and the answer | [`Asks.answer()`](#a-worker-that-asks) | the task that asked |
| `merge` | nothing | [`integrate()`](#a-merge-queue), on the tasks that are done | each candidate's status, and for one that is held, the station and what it found |
| `send_worker` | a worker's name and the next question | [`Conversation.send()`](#one-conversation-two-harnesses) | the turn's status and its answer |

A tool is offered only when the `Orchestrator` was given what it needs:
`run_tasks` with `worker`, `answer` with `asks`, `merge` with `check`,
`send_worker` with `talk`. The model reads a call's result only when the call
returns. What moves in the meantime, such as a worker that starts, reaches the
calling code through `on_task` and `on_candidate`, and that is how the
examples above print it.

### What the agent decides, and what it cannot

The tools decide nothing. Each checks what the model wrote, calls the function
that was there before, and returns its result as JSON. So everything the
program held still holds, whatever the model writes: a worker that changes a
path outside its task's `writes` is sent back, a merge is committed only after
the check passed on it, and nothing reaches the branch the person has checked
out.

The task list the model writes is kept in a file, in the form
[`read_tasks()`](reference/worker-tasks.md) reads. A later `run_tasks` call
adds tasks to it or goes on with it as it is, and a task that is done is not
run again. A list the runner would refuse, such as two tasks that may write
one path, comes back to the model as the tool's error, and no worker is
started.

### A shell for the orchestrator

`run_tasks` and `merge` return a status and, for what went wrong, a message.
With [`run_command`](phase5-safety.md#shell-commands) beside them the agent can
also look: read the code before it writes the tasks, read a worker's branch with
`git show travel-total:travel.py`, or run the check itself when a merge is
refused. `writable=True` lets it edit as well, so a small fix needs no worker,
and [`git=True`](reference/safety.md#committing) lets it commit the fix.
When it edits and when it hands the work to a worker is for its system prompt
to say. The limits:

- It works in the files the person has checked out, on the branch they are on.
  `run_command` tells the model to commit only the files it changed, by name,
  but nothing stops a command from discarding the person's changes, so commit or
  stash them before the run.
- A worker's branch and the merge queue start from commits, so neither has an
  edit of the orchestrator's until it is committed.
- `merge` leaves its result on the queue's branch. With `git=True` the agent can
  bring that branch into the person's own with `git merge`; without it, the
  person does.
- In a sandbox a commit runs the repository's hooks there too, so a hook that
  needs the network fails. `git push` has no network either.
- `Policy(repo)` without `writable=True` lets its commands read the repository
  and not change it.
- Where there is no sandbox, a command can do anything the person can, and each
  one needs the person's approval.
- A command can read files outside the repository as well, and what it prints
  goes to the model. In a sandbox, `deny_read` hides the paths that must not,
  such as `Path.home() / ".ssh"`.

### The person

No tool reaches the person. The agent reaches them the way any agent of this
cookbook does, by ending its run: a question it cannot answer is its answer,
and the person's reply is its next run on the same
[Session](phase4-context.md).

1. The person asks for a travel module. The agent calls `run_tasks`; the travel
   task comes back `asked`, with the worker's question: which currency?
2. Nothing the agent was told says. It ends its run with the question.
3. The person answers "Euros." In its next run the agent calls `answer`, then
   `run_tasks` again, and the worker goes on from the answer in its own
   session.

Between the two runs no process runs for the task, as before: the worker's
turn ended when it asked.

## Checked against the CLIs

On 2026-12-13 the orchestrator agent ran sixteen times with a shell, with
deepseek-v4.1-flash as its model, scripted workers and Seatbelt as the sandbox,
on a repository whose first commit fails the check, so that `merge` refuses.
Some commands read files outside the repository.

- **`Policy(repo)`, eight runs**, with a system prompt that leaves the changes to
  the workers: 5 to 29 commands a run, and no change to the checkout. One run ended
  at its limit of 20 model turns.
- **`writable=True`, eight runs**, with a system prompt that does not say who makes
  the changes: 7 to 27 commands a run. Four runs left files in the checkout that
  nothing commits: three the workers' files, one a test to make the check pass.
  No command committed or merged, and `merge` still refused, as it reads the
  commit. Two runs ended at the limit of 20 model turns, and one without an
  answer.

On 2026-12-14 it ran eight more times with `git=True` and no `merge` tool, under
the same model and sandbox. Each of two workers' branches passed the tests
alone, and merged they counted one row twice. In every run the agent merged both
with git in its shell, ran the tests, fixed the total and committed, in 9 to 17
commands. Four runs were in a linked worktree. In the other four the person had a
change staged, and `git merge` refused the second branch. Three runs unstaged
the change to merge, and one of them left it unstaged. The fourth made the merge
commit without the index, then swept the change into its next commit and redid
that commit without it. No run ended with the change in a commit. The scenario
is small: the README names the test command and no files conflicted.

The conversation between harnesses ran on 2026-12-13 with Claude Code 2.1.337,
codex-cli 0.171.0 and `agy` 1.5.28: five turns, and each after the first asked
about something another harness had been told or had answered. Claude Code and
Codex were each asked twice; the second time their own session was resumed with
the turns it had missed. Every answer was right.

The orchestrator ran as an agent on the same day, with deepseek-v4.1-flash as its
model, Claude Code on one task and Codex on the other. It wrote two tasks; the
first worker asked for an exchange rate through the MCP tool and ended its turn
while the second finished; the agent ended its run with the question, passed the
reply on with `answer`, and merged both branches through the queue, with a check
and no reviewer. In a run before that one, the repository's first commit had no
test, so the check failed on it and `merge` refused to start. The model took the
error for a fault of the workers' tests, tried to add tasks to fix them, which
was refused, and ended its run by asking the person.

The merge queue with a reviewer ran once, with Claude Code as the owner and as
the reviewer, as its entry below says.

Read from `--help` and run on macOS, first on 2026-12-04 with Claude Code 2.1.317
and codex-cli 0.171.0; an entry gives the date and version of each later run:

- **Codex.** `codex exec --json -` read the prompt from standard input, a pipe
  or a file, and printed `thread.started`, `turn.started`, `item.started` and
  `item.completed` items, and `turn.completed` with `usage`. In a directory
  that is no git repository it printed no event, named `--skip-git-repo-check`
  on stderr and exited with code 1. `codex exec -s read-only resume ID
  --json -` continued the session under the same id; `resume` lists no `-s` of
  its own, so the adapter puts options before it. Resuming an id it did not
  hold printed nothing on standard output and exited with code 1. A SIGINT to
  its process group during a command ended it about a second later with exit
  code 1 and no further event, and the session resumed afterwards. On
  2026-12-13 a model newer than this version gave `turn.failed` with the
  message in `error.message`, as the adapter reads it, and exit code 1. With 0.177.4 the
  same model ran four turns through `Worker`: a send that ran a command, a
  resume, an interrupt at a command and a resume after it.
  Six turns ran through `drive()` on 2026-12-04, as it first stood: a send, a
  resume, an interrupt at a command, a resume after it, a Ctrl+C at a command, which raised
  `KeyboardInterrupt` with the turn `interrupted` in the log, and a resume
  after that. Only Codex was run this way. What changed in the driver after
  those turns is checked by the offline tests alone.
- **Codex, asking.** Two turns each way ran through `Worker` on 2026-12-04.
  With the MCP server given as `-c mcp_servers.orchestrator.command=...` and
  `...args=[...]` alone, the question did not reach the file: the model
  reported that the call needed approval and that the session gave none. With
  `-c mcp_servers.orchestrator.default_tools_approval_mode="approve"` the
  question reached the file, in the read-only sandbox and to a file outside
  the worker's directory, and the turn completed. The second turn resumed the
  same session with the answer as its prompt and used it. As a program with
  its options, in `-s workspace-write` with the file inside the worker's
  directory, both turns went the same way. In the read-only sandbox the
  program could not write the file. On this machine Codex is configured with
  `shell_environment_policy.inherit = "core"`, and the program run without its
  options found neither variable in the model's shell. These turns ran
  before the program locked the file and before it read everything after the
  options as the question. Both are checked by the offline tests alone.
- **Claude Code, asking.** `--help` says `--mcp-config` loads MCP servers
  "from JSON files or strings" and does not give the shape. With 2.1.337 on
  2026-12-04, one task ran through
  `run_tasks()` with these options: `--mcp-config` and the string
  `{"mcpServers": {"orchestrator": asks.mcp(name)}}` as JSON,
  `--strict-mcp-config`, `--permission-mode acceptEdits` and
  `--allowedTools mcp__orchestrator__ask`. The model looked the tool up with
  the CLI's tool search, called it and ended its turn; the question was in
  the file and the task was `asked`. After `asks.answer()` a second call
  resumed the session with the answer as its prompt, the worker wrote its
  file, and the task was `done`. The program form was not run with Claude
  Code.
- **Claude Code, the merge queue.** That task then went through `integrate()`
  with a check and a reviewer started with `--permission-mode plan`. The
  reviewer ran `git diff`, `git log` and other commands that read, changed no
  file, and began its answer with `reject`: nothing on the branch said where
  the rounding came from. The owner's session was resumed with that answer
  and changed its file; a second review, in a new session, began with
  `approve`, the check passed and the branch was merged. Plan mode kept the
  reviewer from writing and did not keep it in the worktree: the second
  review read the orchestrator's file of asks and the worker's log in another
  directory. In the owner's second turn one shell command was refused for
  want of an approval, and the turn completed.
- **Claude Code.** `claude -p --output-format stream-json --verbose` read the
  prompt from standard input and printed `system`/`init`, `assistant` and
  `result`. With 2.1.317 both accounts available in that shell were refused by
  the API, so the only turns seen were failed ones, in the shape described
  under [Exit is not done](#exit-is-not-done). With Claude Code 2.1.337 and
  `--allowedTools Bash`, turns ran through `Worker` on 2026-12-04: a send that ran a command, with a
  `tool` event `Bash` and the answer in the `result`; a resume under the same
  session id; an interrupt while the answer was being written, after which
  the CLI printed a `result` with the subtype `error_during_execution` and
  exited with code 0, and the turn was `interrupted`; and a resume after it,
  which said where it had been stopped. Asked to wait for `sleep 60`, the
  model started it in the background and ended its turn. The process stayed
  until the driver stopped it `LINGER` seconds after the `result`, and the
  turn stayed `completed`. The next turn on that session began with the
  `result` of a task notification that [Exit is not done](#exit-is-not-done)
  describes. While the adapter read it as a final event, a turn that took 12
  seconds was stopped and ended `completed` with no answer; read as `other`,
  the same turn took 16 seconds and ended with its answer. An interrupt five
  seconds into a command the model was told to wait for ended as the first
  one did, and nothing of the command was left running. The session, resumed,
  said the command had never run: the CLI had recorded the call as one the
  user rejected.

- **This cookbook's agent.** The offline tests start `python -m agent --events`
  as a process through `Worker`, against a local server that stands in for
  the model: a turn with a tool call, and a second turn that resumes its
  session. On 2026-12-13 two turns ran with a real model, deepseek-v4.1-flash:
  one that read a file with a command, and one that resumed its session.
- **Antigravity CLI.** With `agy` 1.5.28 on 2026-12-13, signed in with a
  personal account, turns ran through `Worker`. The prompt arrived on standard
  input as plain text. A send read a file, and a resume with
  `--conversation ID` knew what it had said. An interrupt while the answer was
  being written and one at a command both ended the turn `interrupted`, and no
  process was left; the session of the first resumed afterwards. An id it did
  not hold gave a `result` with the status `ERROR` and exit code 1.
  With no option it ran a shell command, wrote in the worker's directory and
  under `/private/tmp`, and denied a write to the home directory. With
  `--settings '{"agentMode": ""}'` it denied the command and the write in the
  worker's directory too. With `--mode plan` one turn was denied a command that
  only listed files, and another wrote a plan and asked before going on, which
  is a `completed` turn. Each turn that ended on a denied action printed a
  `result` with the status `SUCCESS`, an empty `response` and `denied_actions`,
  and exited with code 0: the adapter reads it as `failed`. The `usage` of a
  resumed turn counted the turns before it too.

Every CLI here changes. Run each adapter once against the installed version
before relying on it.

A harness can be driven this way when it reads the prompt from standard input,
prints an event that ends the turn, and reports a session id that a later
process can resume. Two more CLIs were read for this on 2026-12-04, from their
source and not run, and have no adapter. `opencode run --format json` (1.2.10)
prints no event for the end of a turn: its output stops after the last model
step, and a failed turn can leave the exit code at 0. `kimi -p PROMPT
--output-format stream-json` (0.18.0) takes the prompt only as an argument, and
prints the session id last, after a turn that succeeded.

## Boundaries

- A `run_tasks` or `merge` call of the orchestrator lasts as long as
  the turns it starts, and the agent's run waits in it. A cancel of that run
  is not passed to the workers; Ctrl+C in the calling thread is, as before.
- `merge` queues the tasks the last `run_tasks` call of this `Orchestrator`
  returned as done. One made again after a restart has none until `run_tasks`
  is called.
- None of the four tools asks for approval. A host that wants a person to see
  the task list before workers start replaces the tool's `needs_approval`.
- One turn at a time for each worker, and one driver at a time on its log. The
  lock that keeps a second one off is the file system's: where it has none,
  nothing does.
- Nothing goes in during a turn. A question the harness would ask a person gets
  no answer; what a call that needs permission may do is set by the harness's
  own options, passed in `args`.
- `Cookbook` saves a command's long output under `.agent-output` in the
  worker's directory. In a repository that does not ignore that directory, the
  files there count among [the files a task wrote](#the-files-a-task-may-write).
- `Antigravity` holds the pieces of a message and the tool steps it has seen
  between events, so an adapter object serves one worker. The other adapters
  keep nothing.
- The harness inherits the orchestrator's environment unless `env` is given.
  An API key variable there can decide which account a harness uses.
- The harness inherits the signals the orchestrator ignores. Under a shell's
  `&`, which ignores SIGINT, a harness that sets no handler of its own lets the
  first signal of a stop pass and ends on SIGTERM, `INTERRUPT_WAIT` seconds
  later.
- A process that leaves its group, as with `setsid`, survives the turn. The
  driver stops reading `DRAIN` seconds (1) after the harness has ended,
  whatever that process still prints.
- The prompt and the harness's stderr each pass through a file with no name in
  the system's temporary directory, gone when the turn ends. Nothing bounds
  what a harness writes to stderr there; the driver reads only its end. A
  process that left the group and still holds stderr keeps that file, and can
  go on filling it, until it ends itself.
- A process group is signaled only while its id is surely the harness's own:
  until the harness is collected. The driver therefore sees the exit without
  collecting, which needs `os.waitid`; Python has it on macOS from 3.13.
  Without it only collecting shows the exit, and then nothing is signaled: if
  the harness left a process in its group that is still there
  `INTERRUPT_WAIT` seconds later, `drive()` raises
  `subprocess.TimeoutExpired` and the turn stays `unknown` for the host to
  close.
- The driver must be the only code that collects the harness. Code elsewhere
  in the program that waits for any child process, as `os.wait()` does, can
  collect it in the instant after the driver saw it end; the kill that follows
  then goes to a group id that may be another's. A harness that other code
  collected has no exit code on its turn. In a program that ignores `SIGCHLD`
  the system collects every child as it ends, so `drive()` raises `OSError`
  there and starts nothing.
- `recover()` cannot tell that a harness is gone while the program that
  started it still runs and has not collected it: after the
  `subprocess.TimeoutExpired` above, a harness that has ended or that the host
  then kills stays listed under that program. `gone=True` is for a host that
  has made sure by its own means that nothing of the old group still runs:
  the harness may be dead while a command it started lives on.
- The turn's end is written once no process is found in the group. A system
  where nothing collects orphaned processes, as in some containers, keeps
  killed ones listed, and the driver then reads the group as not gone. So it
  does a group it is not allowed to ask about.
- A Ctrl+C is held back only for a turn in the main thread, and only in a
  program where Python handles SIGINT, as it does unless told otherwise.
  A turn in another thread runs on while the main thread is interrupted, until
  `cancel` or `worker.interrupt()` stops it. While a Ctrl+C is held, an
  `on_event` that blocks is not interrupted.
- A session id the harness no longer holds is not noticed: the resumed turn
  ends as the harness ends it, and `send(prompt, fresh=True)` is the host's
  decision.
- The log holds prompts, events and answers as text, and grows with every turn;
  `turns()` reads all of it.
- `usage` is the harness's own record in its own field names. Nothing here adds
  usage across turns or harnesses.
- POSIX only: process groups and their signals.
- A worktree separates the repository's tracked files. A harness can still
  write outside it, and ports, caches, databases and credentials are the
  host's. Nothing sets a worktree up: files git does not track are missing.
- The check of `writes` reads what git sees in the task's worktree, after the
  turn. A file git ignores is not compared, and a harness that writes into
  another worktree is not noticed. A commit the harness made itself stays on
  the task's branch when the task is refused.
- A task's commit and the merges before it are made with the repository's own
  git identity, configuration and hooks. What git refuses fails the task.
- Worktrees and branches are never removed, and no branch is merged into the
  one the repository has checked out.
- One call at a time owns a record, by a lock on the file; on a file system
  with no locks nothing keeps a second one off. Nothing locks the merge
  queue: two calls of `integrate()` on one queue are the host's to prevent.
- A Ctrl+C in the thread that called `run_tasks()` interrupts the turns that
  run and is raised once they have ended. Their tasks stay `started` in the
  record. One that arrives while git makes a worktree leaves nothing of it, and
  the next call makes it again. A kill at that moment, or a signal that reaches
  Python and not git, can leave the branch or the directory. The task then
  fails until they are removed, and its error names the one in the way.
- Anything that can write the file of asks can ask under any worker's name or
  answer, or hold its lock and keep every other writer waiting. The file holds
  questions and answers as text.
- Nothing stops a worker that asks in every turn: an ask is not a try, and no
  count ends the task.
- Nothing makes a model end its turn after it asked. Work it does in the same
  turn stays in its worktree and is compared once it ends a turn with nothing
  asked.
- An answer is not checked, a worker's no more than a person's. A question
  goes to another worker only once that worker's task is done, and only to a
  task of the same call; fetching any other answer is the host's.
- The queue runs one harness and one check at a time, reviews included.
- A review is a model's reading. Its answer is parsed for one word; nothing
  checks its reasons, and a reviewer started with write access can change the
  worktree it reads. The queue notices a changed file and not a command the
  reviewer ran.
- The check is whatever command the host gives, run for two minutes at most.
  The queue sets nothing up in its worktree before it: files git does not
  track, such as installed packages, are missing there as in any worktree.
  What a check stages with `git add` becomes part of the merge's commit.
- An owner sent back for a conflict merges the queue's branch into its own.
  The commit that follows is made by the orchestrator, with whatever the turn
  left in the worktree, conflict markers included. The check is what stops
  those.
- The queue's worktree and branch are never removed, and nothing moves the
  branch the repository has checked out. The queue's worktree is the queue's:
  before every merge, files there that git does not track are removed, ignored
  ones excepted. A directory in its place that the queue did not make is not
  reset: the call raises.
- A conversation carries questions and answers as text. Tool calls, files and
  anything else a harness's session holds are not carried, and nothing
  summarizes the turns the limit leaves out.
- The limit counts characters, not tokens, and a turn longer than the limit is
  left out whole.
- One turn of a conversation runs at a time, and nothing chooses the harness:
  the host names it for every question. Two `Conversation` objects on one file
  do not know of each other.
- A turn stopped by Ctrl+C, and one whose `on_event` raised, is in its worker's
  log and not in the conversation's record. Its harness's session holds it, and
  no other harness is sent it.

Read [harness.py](../agent/ext/orchestration/harness.py) for the
implementation, [76_drive_harness.py](../examples/76_drive_harness.py) and
[82_own_agent_worker.py](../examples/82_own_agent_worker.py) for the
examples and [test_harness_driver.py](../tests/test_harness_driver.py) for the
contract. For the tasks, read
[tasks.py](../agent/ext/orchestration/tasks.py),
[77_isolate_workers.py](../examples/77_isolate_workers.py) and
[test_harness_tasks.py](../tests/test_harness_tasks.py). For a worker's
questions, read [ask.py](../agent/ext/orchestration/ask.py),
[79_call_orchestrator.py](../examples/79_call_orchestrator.py),
[80_ask_a_worker.py](../examples/80_ask_a_worker.py) and
[test_harness_asks.py](../tests/test_harness_asks.py). For the merge queue,
read [integrate.py](../agent/ext/orchestration/integrate.py),
[78_merge_queue.py](../examples/78_merge_queue.py) and
[test_harness_integrate.py](../tests/test_harness_integrate.py). For a
conversation between harnesses, read
[conversation.py](../agent/ext/orchestration/conversation.py),
[81_switch_harnesses.py](../examples/81_switch_harnesses.py) and
[test_harness_conversation.py](../tests/test_harness_conversation.py).
