# Orchestration

An orchestrator is a program that gives work to other agent programs and
collects what they did. Each of those programs is a harness, such as Claude
Code or the Codex CLI: it has its own loop, tools and stored sessions, and the
orchestrator drives it from outside as a worker process.

The orchestrator here is not an agent. It is standard-library code that starts
processes, reads their events and keeps a log. This chapter starts with one
worker: how to drive a harness for a turn and know how the turn ended. Then
it runs [several workers on one repository](#several-workers-on-one-repository),
each in a checkout of its own.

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
  message: I will add a travel total to report.py.
  tool: python -m pytest -q
  message: Added travel_total() to report.py; 12 tests pass.
  done
  -> completed, session session-1: Added travel_total() to report.py; 12 tests pass.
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
  -> completed, session session-1: The full suite passed before the stop: 12 tests.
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

`ClaudeCode()` drives Claude Code the same way. Each needs its CLI installed and
signed in, as `01_chat` needs an API key. `Scripted(script, home)` needs
neither: it runs [scripted.py](../agent/ext/orchestration/scripted.py), a
process that replays a JSON script, as `ScriptedClient` replays a model.

`Worker(harness, cwd, log)` takes:

| Argument | Default | Meaning |
| --- | --- | --- |
| `harness` | required | The adapter: `ClaudeCode`, `Codex` or `Scripted` |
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
| One long-lived process, a protocol both ways | `claude -p --input-format stream-json`, `codex app-server` | The orchestrator can send more while the turn runs | A protocol of its own for each harness |
| The Agent Client Protocol | An adapter for the harness | The same, through one protocol | An adapter for each harness, and only what it implements |
| A terminal | The harness's own interactive screen | Typed in, as a person would | No events: the orchestrator reads a screen, and whether the harness is idle is a guess |

This chapter builds the first row. Whole turns were run against the Codex CLI;
Claude Code was run only as far as a failed turn, as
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

The adapter's `parse` turns each event into `Event`s of six kinds:

| Kind | Claude Code | Codex CLI |
| --- | --- | --- |
| `session` | `system` with subtype `init`: `session_id` | `thread.started`: `thread_id` |
| `message` | a `text` block of an `assistant` message | `item.completed` with an `agent_message` |
| `tool` | a `tool_use` block of an `assistant` message | `item.started` |
| `done` | `result` with `is_error` false and the subtype `success`; its `result` is the answer | `turn.completed`; the answer is the last `agent_message` |
| `failed` | any other `result` | `turn.failed` |
| `other` | everything else | everything else |

A line that is not a JSON object is an `other` event with the line as its text.
So is a line JSON does not allow, though Python would read it: one that holds
`NaN`, an infinity or the same field twice.
A line longer than `MAX_LINE` bytes (1,000,000) is cut there and is an `other`
event too: no piece of it is read as JSON. So is a last line with no newline,
unless the output ended after it: while something still holds the output open,
more of that line may come. And so is a line with bytes that are not UTF-8:
a damaged line is kept as text and never repaired into an event.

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
resume it and ask what was done. After `cancel`, a `timeout` or
`worker.interrupt()` the turn is returned.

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

## Several workers on one repository

The July report now needs three totals and an export, and four harnesses could
write them at the same time. In one checkout they would edit each other's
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

The example needs git. A scripted harness stands in for the Codex CLI again,
and each scripted worker waits for a file the example makes when another task
gets that far, so the lines come in the same order on every run.

```text
task travel-total: writes travel.py
task meals-total: writes meals.py
task lodging-total: writes lodging.py
task export: writes export.py; after travel-total, meals-total, lodging-total
start travel-total in worktrees/travel-total, on branch travel-total: 1 of 2 running
start meals-total in worktrees/meals-total, on branch meals-total: 2 of 2 running
done travel-total in 1 turn: travel.py committed on its branch
start lodging-total in worktrees/lodging-total, on branch lodging-total: 2 of 2 running
back to meals-total: it changed FORMAT.md, which is not its file
done lodging-total in 1 turn: lodging.py committed on its branch
done meals-total in 2 turns: meals.py committed on its branch
start export in worktrees/export, on branch export: 1 of 2 running
done export in 1 turn: export.py committed on its branch
in export's worktree: FORMAT.md, export.py, lodging.py, meals.py, report.py, travel.py
in Kim's own checkout, on main: FORMAT.md, report.py
run again on the same record: travel-total done, meals-total done, lodging-total done, export done
```

Lodging waits for a place: two harnesses run at a time. Meals also rewrote
`FORMAT.md`, the column names every task reads and none may write, so the
task went back to its worker, in the same session, and was done on the second
turn. Export started after the other three, from their branches merged, and
its worktree holds their files. Kim's own checkout still holds what it held:
every change is on a task's branch. The last line runs the same tasks on the
same record, and no harness starts.

### Set it up

```json
{"tasks": [
  {"name": "travel-total", "prompt": "Add travel_total(rows) to travel.py.", "writes": ["travel.py"]},
  {"name": "export", "prompt": "Add export.py, which prints the totals.", "writes": ["export.py"],
   "after": ["travel-total"]}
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
error, or `waiting` for a task that never started. The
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

After a turn that completed, the orchestrator stages everything in the
task's worktree and asks git which paths differ from the commit the task
started from. That covers a file the harness edited, added, deleted or
committed itself. Each path is held against `writes`:

| What changed | The task |
| --- | --- |
| Only paths `writes` covers | is committed on its branch and is `done` |
| Another path, and tries are left | goes back to its worker: the next prompt, in the same session, names those paths |
| Another path, after `tries` turns (2) | is `refused`; nothing is committed, and the worktree stays for a person to read |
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

At most `cap` harnesses run at once (2). A task starts when a place is free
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

## Checked against the CLIs

Read from `--help` and run on macOS on 2026-12-04, with Claude Code 2.1.317 and
codex-cli 0.171.0:

- **Codex.** `codex exec --json -` read the prompt from standard input, a pipe
  or a file, and printed `thread.started`, `turn.started`, `item.started` and
  `item.completed` items, and `turn.completed` with `usage`. In a directory
  that is no git repository it printed no event, named `--skip-git-repo-check`
  on stderr and exited with code 1. `codex exec -s read-only resume ID
  --json -` continued the session under the same id; `resume` lists no `-s` of
  its own, so the adapter puts options before it. Resuming an id it did not
  hold printed nothing on standard output and exited with code 1. A SIGINT to
  its process group during a command ended it about a second later with exit
  code 1 and no further event, and the session resumed afterwards. `turn.failed`
  was not seen, so the adapter's reading of it is not checked against the CLI.
  Six turns ran through `drive()` on 2026-12-04, as it first stood: a send, a
  resume, an interrupt at a command, a resume after it, a Ctrl+C at a command, which raised
  `KeyboardInterrupt` with the turn `interrupted` in the log, and a resume
  after that. Only Codex was run this way. What changed in the driver after
  those turns is checked by the offline tests alone.
- **Claude Code.** `claude -p --output-format stream-json --verbose` read the
  prompt from standard input and printed `system`/`init`, `assistant` and
  `result`. Both accounts available in that shell were refused by the API, so
  the only turns seen were failed ones, in the shape described under
  [Exit is not done](#exit-is-not-done). A successful turn, a tool call,
  `--resume` and an interrupt were not run, so the adapter's reading of those
  is not checked against the CLI.

Both CLIs change. Run each adapter once against the installed version before
relying on it.

## Boundaries

- One turn at a time for each worker, and one process that owns its log.
  Nothing fences a second orchestrator writing the same log.
- Nothing goes in during a turn. A question the harness would ask a person gets
  no answer; what a call that needs permission may do is set by the harness's
  own options, passed in `args`.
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
  turn. A file git ignores is not compared, and a harness that commits to
  another branch or writes into another worktree is not noticed.
- A task's commit and the merges before it are made with the repository's own
  git identity, configuration and hooks. What git refuses fails the task.
- Worktrees and branches are never removed, and no branch is merged into the
  one the repository has checked out.
- One orchestrator owns a record. Nothing fences a second one on the same file.
- A Ctrl+C in the thread that called `run_tasks()` interrupts the turns that
  run and is raised once they have ended. Their tasks stay `started` in the
  record.
- A worker that asks the orchestrator a question, merging what workers made,
  and passing one conversation between harnesses are not built yet.

Read [harness.py](../agent/ext/orchestration/harness.py) for the
implementation, [76_drive_harness.py](../examples/76_drive_harness.py) for the
example and [test_harness_driver.py](../tests/test_harness_driver.py) for the
contract. For the tasks, read
[tasks.py](../agent/ext/orchestration/tasks.py),
[77_isolate_workers.py](../examples/77_isolate_workers.py) and
[test_harness_tasks.py](../tests/test_harness_tasks.py).
