# Always-on agents

An agent that keeps one conversation open with no one at the keyboard: it
sleeps until a schedule or an event wakes it, runs once, and sleeps again.

## The question

Three receipts came in overnight and lie in a folder, and none is filed until
someone types. The July report assistant should check the folder every hour, and
file what other services send in between through a webhook, a call to the app.
What starts a run when nobody types, what does that run see, and what happens to
a receipt that arrives in the middle of one?

Every run so far started because someone called `agent.run()`. `AlwaysOn`
starts one agent's runs itself, on an event from any source: a clock, a
webhook, a file watcher or [a finished child](#a-child-that-wakes-its-parent).

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.57_always_on
```

Scripted replies stand in for the model, and a clock the example moves stands
in for the hours, so the output is the same every time:

```text
08:00 receipts in the folder: 3, filed: 0; the first tick is at 09:00
09:00 the tick is due
  09:20 a webhook brings a fourth receipt; it waits for the next run
  run 1, woken by schedule: Filed 3 receipts.
  run 2, woken by webhook: Filed 1 receipt.
10:00 the tick is due
  run 3, woken by schedule: Nothing new since the last check.
July report: travel 521.50 EUR, meals 38.50 EUR (4 receipts)
wakes stored in the session: schedule at 09:00, webhook at 09:20, schedule at 10:00
```

The 09:00 tick, the clock's event, starts run 1: the assistant reads the folder
and files the three receipts. A fourth arrives while it files them: that event
waits, and run 2 starts as soon as run 1 ends. The 10:00 tick starts run 3. The
folder still holds the three receipts, and the session, which all three runs
share, says that they are filed. The scripted model shows the mechanism, not how
well a live model keeps a report.

## Set it up

```python
import threading
from agent import Agent, JSONSession
from agent.ext.long_running.always_on import AlwaysOn

agent = Agent(tools=tools)
runner = AlwaysOn(agent, JSONSession(), "Keep the July expense report up to date.", every=3600)
threading.Thread(target=runner.serve, daemon=True).start()

def on_receipt(receipt):  # a webhook handler, in the web server's thread
    runner.put("webhook", f"Receipt from {receipt['vendor']}: {receipt['amount']} EUR.")
...
runner.stop()
```

`AlwaysOn(agent, session, task)` takes:

| Argument | Default | Meaning |
| --- | --- | --- |
| `task` | required | The request every run answers, stored once as the session's first user message |
| `every` | `None` | Seconds between schedule ticks, by `clock`; none without it |
| `tick` | "It is time for the scheduled check." | What a tick tells the agent |
| `inbox` | the agent's own | Where a [finished child's](#a-child-that-wakes-its-parent) report waits: read as each run starts, and by the loop before each request |
| `clock` | `time.monotonic` | The schedule's time; a test passes one it moves by hand |
| `on_run` | `None` | Called with each run's record, from the thread that ran it |
| `max_events` | 20 | The most events one run takes |
| other options | | Join every run, such as `client`, `max_turns`, `approve`, `context` or `done_check`; the session and cancel event are set here |

A `task` that is empty, an `every` that is not a positive number and a
`max_events` under one are refused, since each would fail without a word.

## How it works

### Three triggers

- **A schedule.** With `every`, a tick is due `every` seconds after the runner
  is made, and every `every` seconds after that. A tick that comes due while a
  run goes on waits for it to end. Ticks missed meanwhile are not stacked: one
  tick wakes the agent, and the next is the first one still ahead.
- **An event.** `put(source, text)` wakes the agent from any thread. `text` is
  what the agent is told. It comes from outside the process, so it is cut from
  its middle to the bytes a tool result may hold, and half an emoji, which no
  session can store, becomes U+FFFD. An event with no text says only that the
  inbox has news, as a finished child's does.
- **Stop.** `stop()` starts no more runs and wakes `serve()` so it returns; the
  run in progress finishes. `stop(cancel=True)` also sets that run's cancel
  event, so it stops before its next request or tool call. `stop()` returns
  the events no run will take.

### One run at a time

A run is one `agent.resume()` on the session, with as many requests as the
agent needs. Runs never overlap: an event that arrives during a run waits for
the next one, and that run is due as soon as this one ends. Every event that
waits when a run starts joins it, at most `max_events`, in the order they
arrived, after a tick that is due. A busy agent therefore answers three receipts
in one run, not in three.

The loop's own [steering](reference/interactive-inputs.md) works differently: a
steering input joins the *next request* of the run in progress. An event here
is news, not someone changing the agent's direction, so it waits for a run of
its own.

### What a wake stores

As a run starts, the runner stores, in one batch:

1. the `task`, as a user message, if the session holds no request yet;
2. a `notice` for each event with text, `[Wake] webhook: Receipt from ...`,
   carrying a `wake` record of the run it woke, its source and when it arrived,
   which code reads instead of the text;
3. what the inbox returns, such as a finished child's `[Subagent finished]`
   notice.

Then it resumes the agent. A notice is not a request, so the whole life of the
agent is one turn of the task, and
[compaction](phase4-context.md#compact-a-long-conversation) repeats the task
after a summary as it does for any long turn.

A wake with nothing to store runs nothing and is recorded as `skipped`. A tick
always has text, so it always starts a run.

A wake can also fail before its batch is stored, as when another program has the
session's file locked. Then its events go back in front of the others that wait,
and what it read from the inbox is kept with them. They start no wake by
themselves, since it would fail in the same way at once: the next event or tick
does. Only a batch that the session refuses, such as one with a number JSON
cannot hold, is given up: kept, it would stop every later wake.

### A child that wakes its parent

In the [subagents](phase5-subagents.md#keep-working-while-a-child-runs) chapter a
finished child's report waits in the parent's inbox until the parent's next
request, and a parent whose run has ended makes none. Here the child's end is an
event, so it starts that run:

```python
from agent.ext.agents.subagents import Subagent, Subagents

subagents = Subagents([Subagent("reader", "reads the receipts that came in", reader)])
agent = Agent(tools=[*tools, *subagents.tools()], inbox=subagents.finished)
runner = AlwaysOn(agent, JSONSession(), "Keep the July expense report up to date.", every=3600)
subagents.on_finish = lambda record: runner.put("child")  # the report is in the inbox
```

The event has no text: as the run starts, the runner reads the report from the
inbox and stores it as a `[Subagent finished]` notice. A child that finishes
while the parent runs is heard by that run, whose loop reads the inbox before
each request. Its event, which waited, then finds nothing left to tell and is
recorded as `skipped`. That is LangChain's rule for async subagents: a busy
orchestrator checks its tasks before each model call, and a finished task wakes
an idle one with a new run
([Agents Are Going Async](https://www.langchain.com/blog/agents-are-going-async)).
[Agent teams](phase21-agent-teams.md) wake an idle teammate in the same way, when
mail reaches it.

### Each run's record

`runs` holds one record per wake, in order, with these fields:

- `run`, its number;
- `woke`, each event's `source`, `text` and `at`;
- `status`: `completed`, `failed`, `cancelled` or `skipped`;
- `answer` and `error`;
- `result`, the run's `AgentResult`, or the `Run` of an error that stopped it;
- `finished`, the `AgentResult` of an earlier run that this wake
  [finished first](#always-on-and-durable-execution), or `None`;
- `started` and `ended`.

A [done check](phase28-done-check.md), the application's own check of a final
answer, leaves its ruling in `result.check`. It rules on every run's answer,
that of a tick that finds nothing new included, and a check that fails there
spends all its rounds on each quiet tick. Let its command pass while nothing is
due, or [wrap the check](phase28-done-check.md#an-answer-that-claims-nothing)
in a function that lets such an answer through.

A failed run does not stop the runner: its record keeps the error, and the next
wake resumes the session, which still holds what that run stored. A run that
raises `KeyboardInterrupt` propagates.

### Serve, or a loop of your own

`serve()` is `while wait(): step()`, for a thread of its own. `wait(timeout)`
sleeps until a run is due or `stop()` is called, and returns whether one is.
`step()` runs the agent once, with a tick whose time has come and the events
that wait, and returns that run's record, or `None` if there are none. A host
with a loop of its own, such as a web server's, calls them itself.

The schedule follows `clock`, but `wait()` sleeps in real time, so a test or an
example that moves its own clock calls `step()` after moving it, as example 57
does. `status` is `running`, `idle` or `stopped`, and `pending()` lists the
events waiting.

## Always-on and durable execution

`AlwaysOn` keeps nothing on disk. The events that wait, its next tick and its
records live in the process. What it runs is a normal session run, so it
combines with [durable execution](phase8-durable.md) through the session:

- Give it a `DurableSession` and every run's tool calls are journaled before
  they run, as [Durable execution](phase8-durable.md) describes. A wake's
  notices are a complete batch, stored before the run's first request.
- After a crash, the session may hold an unfinished tool batch. A runner made
  on such a session refuses it: a wake stored now would stand in front of the
  batch. Finish it first with `agent.resume(session)`, which repeats only
  replay-safe calls and reports the rest as `Interrupted`, then make a new
  runner on the same session. Its first run sees the whole history, so the
  task is not stored twice.
- A run can also leave its batch unfinished while the runner goes on, as one
  paused for [approval](phase13-approvals.md) does. The next wake finishes that
  batch, and that run with it, with `agent.resume` before it stores anything, and
  keeps that run's result as `finished` in its own record. If the batch still
  cannot finish, the wake fails before it has stored anything, and its events
  wait for the next event or tick, as [above](#what-a-wake-stores). So when a
  person has answered, put an event:

  ```python
  session.resolve(request["id"], approved=True, actor="reviewer")  # in any thread
  runner.put("approval")  # without text, since there is nothing to tell the agent
  ```
- An event put but not yet stored is lost with the process. A source that must
  not lose one keeps it until `on_run` receives the record of the run that
  stored it. Or it admits the event to a journal of its own first, as the
  [input journal](reference/interactive-inputs.md) admits user input.
- A schedule that must outlive the process is a durable task's deadline:
  `Continue(until=...)` stores it and `next_wake()` reads it after a restart
  (see [task phases](reference/task-phases.md)), and the host puts an event on
  the runner when it passes. The runner is the clock in the process; the
  journal is what remembers.

## Scheduled agents elsewhere

These pages were read on 2026-11-26:

- Claude Code's [`/loop` and session tasks](https://code.claude.com/docs/en/scheduled-tasks)
  fire "between your turns": a prompt due while Claude is busy waits until the
  current turn ends, and a task missed during a long request fires once, not
  once per missed interval. Its
  [cloud scheduled tasks](https://code.claude.com/docs/en/routines) run on a
  schedule, an API call or a GitHub event, and each run is a new session.
- ChatGPT's [scheduled tasks](https://learn.chatgpt.com/docs/automations?surface=app),
  which a ChatGPT or Codex chat can create, either return to the same chat
  with its context or start a new chat each run. In ChatGPT on the web and
  mobile, a Gmail, Slack or GitHub event can start a run, and ChatGPT "may
  combine" matching events that arrive close together into one run. Event
  triggers are not available in the desktop app, the Codex CLI or the IDE
  extension. The page does not say what happens to a run due while another runs.
- LangSmith Agent Server [cron jobs](https://docs.langchain.com/langsmith/cron-jobs)
  run on one thread or start a new thread each time. A run sent to a thread
  that is busy follows its
  [double texting](https://docs.langchain.com/langsmith/double-texting)
  strategy: `enqueue` by default, or `reject`, `interrupt` or `rollback`.
- OpenCode [in GitHub Actions](https://opencode.ai/docs/github/) runs on a
  comment, an issue, a pull request or a cron schedule; a scheduled run needs a
  prompt, since no comment gives one.

`AlwaysOn` keeps one session, as a task attached to a chat or a cron on one
thread does, and treats a run that comes due during another as `enqueue` does,
joining the events that waited into one run.

Anthropic's [Building always-on agents](https://claude.com/resources/articles/building-always-on-agents),
read on 2026-12-04, builds the same agent from five parts around the loop: a
durable event inbox read by one worker at a time, timers that put events in it,
memory, permissions, and an outbox. `AlwaysOn` holds the inbox and the timer in
memory, and its lock, which lets one run go at a time, is the single worker; the
Session is what carries over, `approve` and a paused tool batch are the
permissions, and `on_run` stands where the outbox would. It has no durable inbox,
so an event that waits is lost with the process and one put twice waits twice; no
follow-up timer the agent sets for itself; no proxy that keeps credentials out of
the agent's reach; and no outbox that paces or retries delivery.

Codex's [Persistent mode](https://learn.chatgpt.com/docs/long-running-work?surface=app#use-persistent-mode),
read on 2026-12-31, puts the wait on the other side. It came with GPT-6.3 Astra
in December 2026 and keeps one turn open: the model reads a clock, sleeps
between checks and takes new input into the same turn. Its
[instructions](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/models-manager/models.json#L87)
rule the scheduled route out: "In Persistent mode, never create automations, and
if the user's goal requires monitoring, keep the turn open and use sleep between
checks until the goal is met or the user's stopping condition is reached." Its
[sleep tool](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/core/src/tools/handlers/sleep.rs#L29-L52)
takes at most twelve hours and "ends early when new input arrives for the active
turn", and the docs say that while the app shows Resting, Codex "is waiting
between checks and uses no model tokens".

| | Who holds the clock | What a wake starts | Turn open while waiting |
| --- | --- | --- | --- |
| `AlwaysOn`, `/loop`, a scheduled task | the host; in a `/loop` with no interval the model picks each delay | a new run, on the kept session or a new one | none |
| Persistent mode | the agent, inside its turn | the next step of the same turn | one, asleep in a tool call |

Waiting uses no model tokens on either side; a check does. A tick that finds
nothing new costs `AlwaysOn` one short run, and each request of that run sends
the kept session's history again, as each request of an open turn does. Only a
run in a new session starts without it. How such checks add up: one
[report](https://github.com/openai/codex/issues/70177) from the mode's second
week counts 21 sleep calls, 20 unchanged checks of a review that only a person
could give and 75 usage updates, in 11 hours 29 minutes of one turn, with
11,030,497 input tokens, 11,009,793 of them cached. Its reporter notes that
these are usage counters and no claim about billed cost.

What differs is who wakes the agent and who ends the work. A timer the host
keeps outlives a turn that ends. For Persistent mode the docs say there is "no
separate goal to manage", and neither they nor the instructions name a second
judge of completion: the model doing the work is told to send a final answer
"when you are done working and have met and verified all active goals and tasks
of the user". Here a done check can be that second judge, of each run's answer.
Nothing in this chapter sleeps inside a run.

## Boundaries

- One process, one runner per session. Two runners on one session would store
  wakes in each other's runs.
- A run in progress cannot be stopped mid-request: `stop(cancel=True)` stops it
  at its next request or tool call, as any cancel does.
- No person answers approvals. Pass `approve=` to decide calls that need it;
  without it they are rejected, as in an evaluation.
- The runner reads the inbox only as a run starts and lets the loop read it
  during the run. It does not watch anything itself: a file watcher, a webhook
  or a child's `on_finish` must call `put()`.

Read [always_on.py](../agent/ext/long_running/always_on.py) for the implementation,
[57_always_on.py](../examples/57_always_on.py) for the example and
[test_always_on.py](../tests/test_always_on.py) for the contract.
