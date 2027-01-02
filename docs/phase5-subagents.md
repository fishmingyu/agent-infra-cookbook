# Subagents

A **subagent** is a child agent that a parent asks to do a job. Several
children can work at once in background threads. The parent can keep
working, wait for a child or hear from it when it stops.

Here the parent uses `send_agent` to give a running child new information.
The children have no built-in way to message each other. A
[swarm](phase19-agent-swarm.md#two-ways-to-start-subagents) uses these
same children to run a batch of independent jobs. A
[team](phase21-agent-teams.md) lets workers send each other messages.

## Run it

After the [setup](../README.md#quickstart), run the offline example:

```bash
uv run python -m examples.10_subagents
```

Scripted replies stand in for the models. You ask the parent to compare the
licenses of httpx and requests. It starts a reader for each in one batch and
waits for the requests reader; the httpx reader stops first, while nothing
waits for it, so its answer arrives as a notice before the parent's next
request. Last, with `max_running=1`, a second reader is refused while the first
runs:

```text
you: Compare the licenses of httpx and requests.
  (agent-1 completed: httpx: BSD-3-Clause)
  (agent-2 completed: requests: Apache-2.0)
  spawn_agent({"agent": "reader", "task": "Read the httpx license and return its name."})
  spawn_agent({"agent": "reader", "task": "Read the requests license and return its name."})
  wait_agent({"id": "agent-2", "timeout": 10})
  notice before the next request: [Subagent finished] {"id": "agent-1", "agent": "reader", "status": "completed", "answer": "httpx: BSD-3-Clause"}
assistant: httpx: BSD-3-Clause. requests: Apache-2.0.
agent-1: 'Read the httpx license and return its name.' -> 'httpx: BSD-3-Clause'; its history: system, user, assistant, tool, assistant
agent-2: 'Read the requests license and return its name.' -> 'requests: Apache-2.0'; its history: system, user, assistant, tool, assistant
parent's history: user, assistant, tool, tool, assistant, tool, notice, assistant
license text in the parent's history: False
with max_running=1: {'id': 'agent-1', 'status': 'running'}
  the second spawn is refused: 1 subagents are already running; wait for or cancel one first
  once agent-1 stops: httpx: BSD-3-Clause
```

Each read stays in its reader's history, as its `tool` message; the parent's
history holds the two answers, one as `wait_agent`'s result and one as a
`notice`, and none of the license text.

## Set up subagents

```python
from agent import Agent
from agent.ext.agents.subagents import Subagent, Subagents

researcher = Agent.from_files(system_prompt="Read the pages you need; report facts with their URLs.")
subagents = Subagents([Subagent("researcher", "reads web pages and reports facts", researcher)])
agent = Agent(tools=subagents.tools(), inbox=subagents.finished)
try:
    print(agent.run("Compare the licenses of httpx and requests.").content)
finally:
    subagents.close()
```

A `Subagent` names an `Agent` and tells the parent model when to use it. Each
child gets its own model, client, tools and system prompt from that `Agent`.
The parent is connected at two points, and the runtime knows nothing else about
subagents: `subagents.tools()` join the parent's tools, and `subagents.finished`
is its `inbox`, which the loop reads before each request.

`Subagents(...)` takes:

- `max_running` (default 4), the children that may run at once;
- `max_turns` for each child (default 10);
- `on_finish(record)`, called from the child's thread when it stops;
- `approve(id, call)` and `on_ask(id, call)` for the children's approvals
  ([below](#approve-a-childs-calls));
- run options for the children, such as a `client`, a `temperature` or a
  `done_check`, the application's own check of
  [every final answer](phase28-done-check.md) before it is stored.

These options are shared by every child; a `done_check` for one kind of child
goes on its `Agent` instead. `Subagents` sets each child's session and cancel
event itself, and rejects them as options. An offline evaluation's fixture
scripts the parent's runs only.

`close(wait=5)` cancels the children still running and waits up to `wait`
seconds for each, or until each stops when `wait` is `None`. It returns the
records of children that stopped without being reported; a child still running
stays unreported, so its record can be collected later. Call it when the parent
is done.

One `Subagents` serves one parent agent: a report goes to whichever asks first.
`specs()` returns the `Subagent` entries in the order given. To run one task
over a list of items through these children, a few at a time, and get one table
back, add a [swarm](phase19-agent-swarm.md).

## What the parent model gets

`subagents.tools()` are six tools:

| Tool | Arguments | Returns |
| --- | --- | --- |
| `spawn_agent` | `agent`, `task` | `{"id": "agent-1", "status": "running"}` at once |
| `wait_agent` | `id`, `timeout` (default 60, at most 600 seconds) | the child's status, with its `answer` or `error` once it has stopped |
| `check_agent` | `id` | the child's status now, without waiting, with its `answer` or `error` once it has stopped |
| `send_agent` | `id`, `message` | `{"id": "agent-1", "status": "running", "queued": 1}`; the message joins the child's history before its next request |
| `list_agents` | none | every child started, in order: `id`, `agent`, `status` and the first 120 characters of its `task` |
| `cancel_agent` | `id` | the child's status after up to a second |

A status is `running`, `waiting` (a call of the child waits for approval),
`cancelling` (asked to stop, not stopped yet), `completed`, `failed` or
`cancelled`. A child that an error ended, even a `SystemExit`, is `failed`, and
its report says why. An unknown name or id, a spawn while `max_running` children
run, or a message to a child that takes no more, returns a tool error the model
can read. The next section says how the three tools in the middle let the parent
go on without waiting.

A child that has stopped also shows, as `check`, what its
[done check](phase28-done-check.md#whoever-reads-the-answer-reads-the-ruling)
ruled on its last answer: `verified`; `unverified`, for an answer that was kept
although the check failed; `could_not_run`; or `refused`, when the child stopped
before it answered again. There is no `check` without a done check, or with one
that only observes.

A child that stops without being waited for is reported before the parent's
next model request: a notice,
`{"role": "notice", "content": "[Subagent finished] {\"id\": ..., \"status\": ..., \"answer\": ...}"}`,
joins the history and the session like any batch, and reaches the model as a
user message. Each child is reported once, by `wait_agent` or by a notice. If
the parent's run has already ended, the next run's first request carries it,
after the new request. The notice has the fields `wait_agent` returns, `check`
among them.

The notice's answer and error are bounded as a tool result is, to 100,000 bytes
once escaped in JSON, and a lone surrogate, which UTF-8 cannot hold, is replaced
with U+FFFD; the record keeps the originals. The notice is built before the
child counts as reported, so a failure there loses nothing.

A notice is not a request, and its role says so: a new request after one is not
taken as unanswered. Compaction keeps it inside the turn it arrived in, and
repeats that turn's request after the summary as usual.

## Keep working while a child runs

`wait_agent` holds the parent's batch until the child stops, so while it waits
the parent cannot answer anyone. Nothing requires it: `spawn_agent` returns at
once, and a child that stops unwaited is reported before the parent's next
request. A parent that never calls `wait_agent` can answer the user, start
other work or end its run while its children read. Run the offline example:

```bash
uv run python -m examples.56_async_subagents
```

The July report assistant starts a travel reader and a meals reader and answers
at once. The meals reader finishes while the assistant is idle, so its report
joins the next request, after the user's next message. That message corrects
the hotel invoice, and the assistant passes it to the travel reader, which is
still reading:

```text
you: The hotel corrected its invoice: the room is 389.00 EUR.
  report before the request: agent-2 completed: Meals: 171.60 EUR in 4 receipts.
  list_agents() -> agent-1 running, agent-2 completed
  send_agent('The hotel corrected its invoice: the room is 389.00 EUR; use that.') -> agent-1 running, 1 queued
assistant: Meals come to 171.60 EUR. I passed the corrected invoice to the travel reader.
  (agent-1 completed: Travel: 898.20 EUR in 3 receipts, with the corrected invoice.)
```

Three tools let the parent look and steer without blocking:

- `check_agent(id)` reads a child's status now. It asks no one, so a child
  whose call waits for approval shows as `waiting` until the parent's thread
  asks, as `wait_agent` and the inbox do. A stopped child checked here counts as
  reported, as one collected by `wait_agent` does, and no notice repeats it.
- `send_agent(id, message)` queues a message for a running child. It reaches
  the child through the loop's own [`inputs`](reference/interactive-inputs.md)
  hook, the one steering uses: before the child's next request, once the tool
  batch in progress is recorded whole. A request takes at most one message,
  stored as an `input` entry with mode `steering`.

  A message sent while the child's last request is in flight is taken once that
  request has answered, so the child answers it in a request of its own. A child
  that has answered with no message waiting, was asked to stop or has stopped
  takes no more: the tool returns an error, and the parent starts a new child
  with the whole task. A message the child's run ends without reading, because
  it reached `max_turns` or failed first, is in its report as `unread`. Messages
  share the child's `max_turns`.
- `list_agents()` lists every child with its status, so the parent can see
  what is still running after a long conversation.

There is no interrupt. LangChain's async subagents restart a child with the
new instruction by default (`"interrupt"`), or hold it until the run ends
(`"enqueue"`). Here the loop takes input only at a request boundary, and a
request in progress cannot be stopped, so an interrupt would land where
`send_agent` already does; to drop a child's work, `cancel_agent` it and start
another. Unfinished children are not listed in the parent's system prompt
either: that would change the prompt with every status and lose what a provider
has [cached](phase6-context-engineering.md#keep-the-prefix-stable); `list_agents` reads them on demand.

The inbox brings a child's report only when the parent makes a request. An
idle parent, one whose run has ended, hears nothing until something starts its
next run. `Subagents(on_finish=...)` is the hook for that: it is called from the
child's thread as the child stops, with its record, so code outside the loop
can wake the parent. An [always-on runner](phase22-always-on.md) does that,
running a turn of the parent as soon as a child finishes.

A done check on the parent also rules on an answer it gives while its children
work, which claims nothing yet. To leave such an answer alone, the application
[wraps the check](phase28-done-check.md#an-answer-that-claims-nothing) in a
function that asks `subagents.running()` first.

The design follows two accounts. LangChain's
[Agents Are Going Async](https://www.langchain.com/blog/agents-are-going-async)
(2026-11-05) gives the orchestrator five tools: to start, check, update, cancel
and list tasks. It checks the tasks before each model call while it is busy,
and a finished task wakes it with a new run when it is idle.

Anthropic's
[multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
(2025-06-13) runs its subagents synchronously: the lead waits for each set to
complete, cannot steer a subagent while it works, and one slow subagent holds
up the rest. The article names what asynchronous execution would cost: result
coordination, state consistency and error propagation. Here a report is stored
once, by `wait_agent`, `check_agent` or the inbox; a child's history stays its
own; and a failed child is a report with its `error`, like any other.

## What a child sees and may do

- Only its task, after its own system prompt; the parent writes everything it
  needs into the task. Its thread starts with a copy of the context variables of
  the call that spawned it, such as `private_addresses_allowed()`, the parent's
  [run context](phase6-context-engineering.md#pass-the-runs-context) and its own
  cancel event. Its history is kept in an in-memory session of its own,
  so a long task is compacted before a request as a conversation would be, and
  ends up in its record.
- Approval through the parent's thread, when `Subagents(approve=...)` is given;
  see below. Without it a call marked `needs_approval` returns `Rejected` with
  "this call needs approval, and no one can approve calls in this run", as in an
  evaluation. A sandboxed `run_command` runs without approval either way.
- No subagents of its own: `Subagents` rejects an `Agent` whose tools include
  `spawn_agent`.
- The same tool objects as any other agent that lists them, from another
  thread: a tool shared with the parent must be safe to call concurrently. The
  sandboxes start their Docker container or domain proxy under a lock.

## Stopping a child

`cancel_agent`, `cancel_all()` and `close()` set a child's `cancel` event. The
child's loop checks it before each model request and each tool call, as
[sessions](reference/sessions.md#recording-and-recovery) describes. A
`run_command` in progress is killed at once, but a model request in progress
finishes first, which can take up to the client's timeout, 120 seconds by
default. Until the child stops, its status reads `cancelling`, and an answer
that request brings still counts, as `completed`. A
[`DoneCheck`](phase28-done-check.md#a-stop-a-cancel-and-a-restart), which runs
a command, starts none for a cancelled child and kills one that is running, so
that answer is reported with `"check": "could_not_run"`. The CLI's exit waits
five seconds for each child and then leaves it: its thread ends with the
process.

`stop(id)` asks one child to stop without waiting for it, and `cancel_all()`
asks every running child. Both leave the children to be reported as usual, so
the parent learns they were cancelled. `running()` lists the children still
running, and `unreported()` those not yet reported, running or stopped.

Cancelling the parent's own run leaves the children it spawned running. A
`wait_agent` in progress returns at once with the child's status as it is, and
asks no one about its calls; the run then stops before its next tool call or
request.

Ctrl+C reaches only the main thread: it stops the parent's current request, and
running children carry on until `cancel_agent` or the CLI's `/cancel` stops them.
An interrupted `run_command` stops only its own processes, in Docker's container
too; the sandbox, which children may be using, stays open until its owner closes
it.

## Usage and records

`subagents.delivered` lists the records of the children reported to the parent,
in order: the report fields, plus `task`, `turns`, `usage`, `compaction_usage`, the
usage of the child's own summary requests, and `messages`. A record joins it when
the parent hears of the child, so a run that fails, even after its answer, loses
none. The examples' task summary adds the children's requests and summaries to
the parent's.

`turns` comes from the child's `Run.turns` on success, failure and cancellation.
For example, a child that receives one tool-calling response and is cancelled
while the tool runs keeps `turns=1`, its usage and the interrupted batch. A
failure before its first response keeps `turns=0`; a failed request with partial
usage does not count as another completed response. A `SystemExit` does not
[carry the run](reference/agent-loop.md#the-run-and-the-error-that-stops-it), so
the record of a child it ended holds the error and no turns. `on_finish(record)`
receives the same progress as the record later delivered to the parent.

An evaluation trial given the agent's subagents, `run_eval(..., subagents=...)`,
closes them when it ends and waits until each has stopped, so none runs into the next trial and every child's final
usage is known. A model request in progress ends by its timeout, but a tool
that never checks `cancel_requested()` keeps the trial waiting until it returns.
`Trial.subagents` keeps every child the trial started; the report counts them
(`subagents N`) and includes their requests and summaries in the token and cost
totals, while `requests` and `summaries` count the parent's.

## Approve a child's calls

Only one thread can ask the person, the one the parent runs in, and a child's
call arrives in the child's. So a child's call that needs approval waits, and
the parent's thread asks `approve(id, call)` about it when it can:

- while it waits for a child in `wait_agent`, the time a child's question most
  often arrives;
- before each of the parent's requests, when `finished()` reads the inbox;
- whenever the application calls `subagents.ask_pending()`, as the CLI does
  before it waits for the next line.

```python
def approve(id, call):
    return input(f"Let {id} run {call['function']['name']}? [y/N] ") == "y"

subagents = Subagents([...], approve=approve, on_ask=lambda id, call: print(f"({id} is waiting)"))
```

`on_ask(id, call)` runs in the child's thread as the question is queued, so an
interface can say that one waits. Questions are asked in the order the children
asked them. Only `True` approves; a string is the reason the model gets for the
rejection.

A question no one has begun to ask within 300 seconds (`APPROVAL_WAIT`) is
withdrawn, and the call is rejected with "no one answered within 300 s"; once it
is being asked, the child waits for the person. A child cancelled while it
waits stops with `Cancelled` at once, and an answer given after that is ignored.
Cancellation is checked again when an answer arrives, before an approved tool
may start.

Ctrl+C at a child's prompt rejects that call and propagates from where the
question was asked: while the parent runs, it interrupts the run as usual; at
the CLI's prompt, the chat goes on.

## CLI

`python -m agent --subagents` lets the agent start copies of itself, with the
same model, tools and system prompt, as the subagent `general`. A child's call
that needs approval, such as one to an untrusted [MCP server](phase5-mcp.md), is
announced as `(Subagent agent-1 asks to run mcp__example__shout; you are asked
when the agent waits for it or before its next request.)`, or, when the chat
waits for your next line, `...; press Enter to answer.)`, and asked in the chat
as `Approve agent-1's call? [y/N]`. When one stops,
the CLI prints `(Subagent agent-1 completed; the agent receives its result with
its next request.)`. After Ctrl+C it names the children still running, such as
`1 subagent still running (agent-1); /cancel stops them.`; `/cancel` stops them
all without leaving the chat, and exiting cancels them too.

## Keep children across a restart

Ordinary `Subagents` threads are not restored after a restart. The separate
[child journal](reference/children.md) saves what a restart needs: which
children exist, each input they accepted, follow-ups included, and the outcome
of each activation, a run of one input.

- A child's work is saved as accepted before the host dispatches it, on an
  executor of the host's with a bounded number of threads. Each child's inputs
  run in order, and each run resumes the child's `DurableSession`.
- An outcome and its entry in the parent's outbox are saved in one transaction.
  The journal counts the report as delivered only once the parent's session has
  stored the notice, which carries the outbox id. The notice holds the answer
  alone: if a done check did not pass it, only the child's own session says so.
- A tool effect that is not safe to repeat and whose result is unknown stays
  uncertain until the host settles it.

![Child identity, input queue, activations and parent delivery](assets/durable-children.svg)

Run `uv run python -m examples.32_durable_children` for children that run at
once, offline, and a follow-up resumed after the journal is reopened. The host
supplies the executor, the current context and cancellation. A child's saved
identity outlives any one thread that runs it.

The [owned child tree](reference/child-tree.md) builds on the child journal and
the branch journal to let children start children of their own, on one machine.
It keeps three things apart: which member created which, which running
activation may act for a member, and where each input's reply goes. Members at
every depth share one limit on activations at once. A creator that goes
idle keeps its descendants, and switching the root branch on display does not
send accepted work's replies anywhere else.

Run `uv run python -m examples.39_child_tree`. The host drives this tree; it is
separate from the in-memory `Subagents` above. A replay still needs the consent
given when the input was accepted and the consent configured now; current
guards and approval of the exact call still apply. Closing a subtree does not
prove that its external effects stopped.

## Where a child's history is stored

| | The child's own history | What the parent's history holds | Which children exist |
| --- | --- | --- | --- |
| `Subagents` | An in-memory `JSONSession`, copied into its record in `delivered` once reported; lost when the process exits | The `wait_agent` or `check_agent` result, or a `notice` | In memory only |
| `ChildJournal` | One `DurableSession` file per child, in the journal's `.children` directory | A `notice` whose `child_event` metadata names the outbox entry | `child_members` and `child_inputs` in the journal's database |
| `ChildTree` | The same, under the ChildJournal of the member that created it | A `notice`, in the session that `tree_inputs` names for that input | `tree_members` in `tree.sqlite`, with a `parent` column |

Every child's history is linear. The only stored tree of messages is the root's
[BranchJournal](reference/branches.md), whose forks share a prefix, and no
child's message becomes a node in it. The child tree's
[files on disk](reference/child-tree.md#is-the-tree-one-database) show where
each part lives after example 39.

## Boundaries

- Children are threads in one process. A request in progress cannot be stopped,
  and work that needs the CPU does not run in parallel.
- `Subagents.delivered` keeps every reported child's record, history included,
  for as long as the `Subagents` lives.
- Nothing about a running child is saved: when the process exits, it is gone.
  Its notice, once delivered, is stored in the parent's session; its own
  history is not.
- When the CLI waits at its prompt, a finished child's result reaches the agent
  with the next message, and a child's question is asked after the next line;
  nothing starts a turn on its own there. An [always-on runner](phase22-always-on.md)
  starts one when a child finishes.
- A message sent with `send_agent` waits for the child's next request; it never
  stops a tool call or a request in progress. The parent cannot hand the
  conversation over, and a child never sees the parent's history.

## Design notes

These projects were read on 2026-10-19 at the commits shown:

- Codex, 36e5861: [`spawn_agent`, `wait_agent` and `close_agent`](https://github.com/openai/codex/blob/36e5861fd9cf/codex-rs/core/src/tools/handlers/multi_agents_spec.rs)
  run child conversations as tasks in the same process, at most six at a time
  and one level deep by default; a child takes the parent's approval policy and
  sandbox, and may fork the parent's history. An interrupt
  [aborts only the session's own turn](https://github.com/openai/codex/blob/36e5861fd9cf/codex-rs/core/src/session/mod.rs).
- Claude Code: Esc stops the current turn, and
  [`Ctrl+X Ctrl+K` stops all background subagents](https://code.claude.com/docs/en/interactive-mode)
  (read 2026-10-19).
- OpenAI Agents SDK, 64cd5df: [`Agent.as_tool()`](https://github.com/openai/openai-agents-python/blob/64cd5dfc5a15/src/agents/agent.py)
  runs a child on generated input and returns its final output, adding its
  usage to the parent's; a handoff instead passes the conversation on.
- Claude Agent SDK, c01a994: [`AgentDefinition`](https://github.com/anthropics/claude-agent-sdk-python/blob/c01a99416a02/src/claude_agent_sdk/types.py)
  describes a subagent; Claude Code stores each child's transcript apart and
  reports a background child with a task notification.
- Pi, 73f8de8: its [subagent extension](https://github.com/badlogic/pi-mono/blob/73f8de80bc87/packages/coding-agent/examples/extensions/subagent/index.ts)
  runs each child as a separate process without a session and reports each
  child's usage.

Read [subagents.py](../agent/ext/agents/subagents.py) for the implementation, and
[10_subagents.py](../examples/10_subagents.py) and
[56_async_subagents.py](../examples/56_async_subagents.py) for the examples.
