# Agent teams

A lead and named teammates that keep their conversations between tasks, get
messages the host delivers, and share one task list.

Before the team, [one message between two agents](#one-message-between-two-agents)
shows how a message is delivered.

## The question

July's report takes three tasks: write the travel section (T1), write the meals
section (T2) and check the totals (T3). T3 needs the other two. A checker
claimed T3 too early, was refused, and its run ended. A drafter has since
written both sections. Receipt 42, a hotel bill with a dinner on it, is in both,
and the drafter wants the checker to know that its room is in travel and its
dinner in meals. Who delivers the message? When does the checker read it? How
does it know the drafter wrote it?

A [subagent](phase5-subagents.md) answers once and is gone, and a
[Board](phase14-coordination.md) worker reads its mail only if its model calls
`read_mail`. A teammate stays: its Session outlives each run, the host pushes
its mail into that Session, and a message to it when it is idle starts its
next run.

## One message between two agents

Two agents, a travel clerk and a meals clerk, total July's receipts at the same
time. The travel clerk has receipts 42, 41 and 43, and the meals clerk has 51,
52, 53 and 42. Receipt 42 is a hotel bill with a dinner on it, so it is on both
lists. Each clerk's task names the other clerk and its receipts, so each knows
whom to write to. Each has its own Session, and neither can see what the other
has read.

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.84_message_an_agent
```

In [the example](../examples/84_message_an_agent.py), scripted replies stand in
for the two models. The tool calls, the Sessions and the mailboxes are real. The
clerks work in threads, and the example takes their steps in one written order,
so the output is the same on every run:

```text
1. No message
  travel read_receipts 42: room 389.00, dinner 44.00
  travel read_receipts 41, 43: train 96.40; flight 412.80
  meals  read_receipts 51, 52, 53: lunch 38.50; dinner 61.20; lunch 27.90
  meals  read_receipts 42: room 389.00, dinner 44.00
  travel answers: Travel: 3 receipts, 898.20 EUR.
  meals  answers: Meals: 4 receipts, 171.60 EUR.
  receipt 42 was read twice
2. A message in time
  travel read_receipts 42: room 389.00, dinner 44.00
  travel send_message to meals: Receipt 42 is a hotel bill: room 389.00, dinner 44.00.
  travel read_receipts 41, 43: train 96.40; flight 412.80
  meals  read_receipts 51, 52, 53: lunch 38.50; dinner 61.20; lunch 27.90
  meals  before its next request, from travel: Receipt 42 is a hotel bill: room 389.00, dinner 44.00.
  travel answers: Travel: 3 receipts, 898.20 EUR.
  meals  answers: Meals: 4 receipts, 171.60 EUR.
  receipt 42 was read once
3. The same message, too late
  meals  read_receipts 51, 52, 53: lunch 38.50; dinner 61.20; lunch 27.90
  travel read_receipts 42: room 389.00, dinner 44.00
  meals  read_receipts 42: room 389.00, dinner 44.00
  travel send_message to meals: Receipt 42 is a hotel bill: room 389.00, dinner 44.00.
  travel read_receipts 41, 43: train 96.40; flight 412.80
  meals  before its next request, from travel: Receipt 42 is a hotel bill: room 389.00, dinner 44.00.
  travel answers: Travel: 3 receipts, 898.20 EUR.
  meals  answers: Meals: 4 receipts, 171.60 EUR.
  receipt 42 was read twice
```

All three runs end on the same totals. They differ in how often receipt 42 is
read:

1. With no message, the meals clerk has to read it too.
2. The travel clerk reads 42 while the meals clerk's tool is still reading 51,
   52 and 53, and calls `send_message`. The message waits in the meals clerk's
   mailbox. When the tool returns, the message joins that clerk's Session before
   its next request, so the model has the dinner, 44.00, and answers.
3. The meals clerk has begun to read 42 before the message is sent. The message
   still joins its Session before the next request, but by then 42 has been read
   twice.

So a message can change only what the other agent does next.
[Mail is pushed before the next request](#mail-is-pushed-before-the-next-request)
explains how it gets there.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.53_agent_team
```

Scripted replies stand in for the three models; the claims, publications and
messages go through the real Board and team. The example sets `max_running=1`,
so one teammate runs at a time and the output is the same on every run:

```text
lead     create_task T1: Write the travel section
lead     create_task T2: Write the meals section
lead     create_task T3: Check the totals, needs T1 and T2
checker  claim_task T3 refused: dependencies are not completed
drafter  claim_task T1
list     T1 running drafter | T2 pending | T3 pending
drafter  publish_task T1: Travel, receipts 41, 42, 43: 898.20 EUR
list     T1 completed drafter | T2 pending | T3 pending
drafter  claim_task T2
list     T1 completed drafter | T2 running drafter | T3 pending
drafter  publish_task T2: Meals, receipts 51, 52, 53, 42: 171.60 EUR
list     T1 completed drafter | T2 completed drafter | T3 pending
drafter  send_message to checker
checker  woken by drafter: Receipt 42 is in both sections: its room in travel, its dinner in meals.
checker  claim_task T3
list     T1 completed drafter | T2 completed drafter | T3 running checker
checker  publish_task T3: Travel 898.20 + meals 171.60 = 1,069.80 EUR
list     T1 completed drafter | T2 completed drafter | T3 completed checker
lead     shutdown_teammate checker
lead     shutdown_teammate drafter
---- what the lead heard, and what it did ----
checker idle: T3 needs T1 and T2 first.
  lead: Waiting for the team.
drafter idle: Travel 898.20 EUR, meals 171.60 EUR.
  lead: Waiting for the team.
checker idle: The totals are right: 1,069.80 EUR. No part of receipt 42 is counted twice.
  lead: shutdown_teammate, shutdown_teammate
---- result ----
runs: checker 2 (stopped), drafter 1 (stopped)
lead: The July report is ready. Travel 898.20 EUR, meals 171.60 EUR. Together: 1,069.80 EUR.
```

A `list` line shows the tasks after each change. The lead adds the checker
first. Its claim of T3 is refused because T1 and T2 are not completed, so its
run ends and the lead hears that it is idle. The drafter takes one task after
the other in a single run: it claims T1, publishes the travel section, which
completes T1, and does the same with T2 and the meals section. Before its run
ends it tells the checker about receipt 42. The checker is idle, so the message
starts its second run, on the Session it kept. T1 and T2 are completed by now,
so this run claims T3, reads both sections and publishes their sum.

With one teammate running at a time, the drafter's run starts once the checker's
first has ended, and the checker's second once the drafter's has. The lead's own
runs are not counted, so neither teammate waits for the lead.

Each idle notice finds the lead waiting and starts its next run, so the lead
answers every one: twice it has nothing to do and says it waits, and once the
totals are right it shuts both teammates down. The scripted models show the
mechanism; they say nothing about how well a live model leads a team.

## How it works

### A teammate is a thread with a Session

`add_teammate(name, agent, task)` starts a thread with an in-memory
`JSONSession`. The thread runs the task, then waits. A run answers one input:
the task the teammate was added with, or the messages that woke it. Between
runs the Session keeps everything, so the second run sees the first run's
claims and answer.

A teammate is `running`, `waiting` (it has input but `max_running` runs are
under way), `idle` or `stopped`; `stopping` is a running teammate asked to shut
down. The lead's own runs do not count toward `max_running`.

A run that fails, whatever the error, leaves the teammate `idle`. Mail that
waits for it stays on the Board until the next message wakes it, and a task its
run never stored is kept for that run. So a fault costs one run per message,
never a loop of retries.

### Mail is pushed before the next request

Each teammate's run gets an `inbox` from the team. Before every model request
the loop calls it, and it returns a `notice` entry for each of the member's
unacknowledged Board messages. The loop stores them with the history, so they
reach the model as user messages after the whole previous batch:

```text
user       Do both steps
assistant  calls first, second       <- a message arrives while "first" runs
tool       first done
tool       second done
user       [Team message] {"from": "lead", "text": "Also check the refund"}
```

A message never lands inside a batch, because the loop asks its inbox only
between batches.

An idle teammate has no next request. A message to it marks it `waiting`; its
thread stores the waiting notices in its Session itself, with the same records,
and resumes the Session with `Agent.resume`, so the run answers them. The loop's
inbox then acknowledges them as it would any other delivery.

### The sender comes from the host

`send_message(to, text)` has no sender argument. The team binds each member's
name into its tool when it builds it, as `Board.tools(worker)` does. A notice
carries the sender twice, both from the Board's mail row:

- in the JSON of its text, where the message's own text is a quoted string and
  cannot fake a header;
- in its `team_mail` record, which code reads instead of the text.

```json
{"role": "notice",
 "content": "[Team message] {\"from\": \"drafter\", \"text\": \"Receipt 42 is in both sections: ...\"}",
 "team_mail": {"board": "5dfb...", "mail": 2, "from": "drafter", "kind": "message"}}
```

A message is something to read. It cannot approve a call: a teammate's call
that needs approval waits for the thread that runs the lead, which asks
`approve(name, call)`, as [subagents](phase5-subagents.md#approve-a-childs-calls)
do. Without `approve`, such a call is rejected whatever the messages say.

### Acknowledged once stored

Board mail stays readable until it is acknowledged. The inbox acknowledges a
message only when it finds the message's `team_mail` record in the recipient's
Session, so delivery follows stored history, as the
[child journal's inbox](reference/children.md) does. If storing the notices
fails, the run stops and the messages stay unacknowledged; they are offered
again when the member next runs. Once stored, they are never offered again.

### The lead hears each finished run

When a teammate's run ends, the team mails the lead an idle notice with the
run's final answer, or its error:

```text
[Teammate idle] {"name": "checker", "status": "idle", "answer": "The totals are right: 1,069.80 EUR. ..."}
```

Its `status` is what the teammate does next: `idle`, `stopped` after a shutdown,
or `waiting` when a message arrived during the run's last request, so another
run follows at once.

With `Team(..., done_check=check)` a [done check](phase28-done-check.md), the
application's own, rules on each teammate's answer before it stands. The notice
then gives the ruling as well, as in `"check": "unverified"`.

`team.run(lead, prompt, session=...)` runs the lead in the calling thread. When
the lead's run ends, it waits, asking about teammates' calls, until mail reaches
the lead or no teammate has work left. Mail starts the lead's next run on its
Session, the way a message wakes a teammate. With `cancel=event`, as for any
run, setting the event also ends that wait; the teammates go on until `close()`.

Some of these answers claim nothing yet: the checker's first one waits for T1
and T2, and twice the lead says that it waits for the team. A done check would
rule on them too, on the lead's with `team.run(..., done_check=check)`.
[Wrap the check](phase28-done-check.md#an-answer-that-claims-nothing) in a
function that lets such an answer through: for the lead, while `team.members()`
shows a teammate that is running, waiting or stopping.

### The task list is the Board

`create_task(description, needs)` adds `T1`, `T2`, ... to the Board. Teammates
get the Board's task tools under their own names: `board_tasks`,
`board_schedule`, `read_artifact`, `claim_task`, `write_draft`, `publish_task`,
`release_task`, `renew_claim` and `fail_task`. A claim names the revision the
teammate read, so of two claims at one revision only the first succeeds, and a
claim before the task's `needs` are completed is refused. `write_draft` writes
in the worker's own folder, and the others see a section only once it is
published. Publishing completes the task and its artifact in one transaction.
The Board's own `send_mail`,
`read_mail` and `ack_mail` are left out: the team delivers mail, and a model
that acknowledged mail itself could lose it. Creating a task wakes no one; the
lead messages a teammate to start it.

## Connect it

```python
from agent import Agent, JSONSession
from agent.ext.agents.coordination import Board
from agent.ext.agents.subagents import Subagent
from agent.ext.agents.team import Team

with Board("board.sqlite", "drafts", ["lead", "drafter", "checker"]) as board:
    kinds = [Subagent("writer", "Drafts report sections", writer),
             Subagent("auditor", "Checks report totals", auditor)]
    with Team(board, kinds, max_teammates=4, max_running=4, approve=ask_person) as team:
        lead = Agent(tools=[*tools, *team.tools()])
        result = team.run(lead, "Prepare the July report", session=JSONSession())
```

The Board's workers are the names the team may use: the lead's and one per
teammate. `team.run` gives the lead its inbox and still reads the lead's own,
such as `Subagents.finished`, after it. Each `Subagent` is a kind of teammate
the lead may add.

The team adds its tools to each teammate request through
`registry.with_tools()`, so the teammate's own registry and hooks stay in
force. An `Agent` that already has one of those tool names, `add_teammate`
among them, is refused. The [reference](reference/agent-team.md) lists the full
contract.

## What if the owner disappears?

In [Anthropic's December 2026 simulation](https://www.anthropic.com/research/multi-agent-governance),
an exclusive claim prevented another assistant from finishing a silent
owner's work. Expiring the claim let a replacement finish. In a real report
assistant, the original owner could still be sending the report.

Expiry alone cannot tell us what happened to the send. The offline example
compares recovery for a read and a send.

```bash
uv run python -m examples.27_swarm_scheduling
```

```text
initial ready: a, b
admitted attempts after crash: 1
read-only recovery: pending revision 2
verified result: Source A + Source B
attempt outcomes: expired, completed
effect recovery: uncertain attempts 1
external effect kept: True
```

Tasks `a` and `b` each read one source, and the comparison, `join`, can be
claimed only once both have published an artifact the host's check accepts. A
worker in a subprocess claims `a` and exits before it publishes; the reopened
Board still holds its attempt. Once the lease has expired, recovery puts the
replay-safe task back to pending, at revision 2. Two workers then read the two
sources at once, on a pool of two threads, and the comparison runs on what they
published. A task with an external effect, `send`, is not replay-safe: its
crashed attempt stays uncertain, and nothing runs it again. The model replies
are scripted; they show the mechanism, not how well a live swarm works.

`Board(..., lease_seconds=30, verify=...)` turns on claims that expire and a
check the host runs on each publication. The tasks named in
`add(..., needs=...)` must already exist, so the dependencies can never form a
loop. A claim records its attempt before it returns, and a publication settles
the artifact, the task and the attempt together. Recovery raises the task's
revision, so a publication from the old owner is refused.

Read the [scheduling and recovery contract](reference/swarm-scheduling.md) for
renewal, trusted reconciliation, cancellation and clocks. The host still owns
dispatch and process cleanup; a task board is not an inbox or a model scheduler.

## A ready task is not a running child

What survives if the host stops after claiming a task but before creating its
child? The [persistent dispatch bridge](reference/swarm-dispatch.md) saves each
step before it takes the next: it reserves a dispatch id that stays the same
across restarts, keeps the Board's receipt for the claim, then admits exactly
one input to the child. Two ready tasks may run at once; the task that needs
both starts only after both results pass the Board's check.

![Dispatch, Board and child commits with recovery boundaries](assets/swarm-dispatch.svg)

Run `uv run python -m examples.34_swarm_dispatch`. It reserves two slots and
reopens the journal before any child starts, then runs the two reads and their
checked comparison as durable children. A paused approval, an activation whose
outcome is unknown or a result the check refused keeps its slot and blocks the
tasks that depend on it. Cancellation and lease expiry do not prove a worker
stopped.

## Who should read the message?

Here the drafter knows who checks the totals, so one addressed message reaches
the right reader. If another teammate took T3 over, the list would show it both
sections. It would not show a message addressed to the first checker. What any
later reader needs belongs in the section itself, such as which part of receipt
42 it counts.

Two other designs change this decision. In [DeLM](https://arxiv.org/abs/2606.10662v3)
agents claim tasks from a queue and publish discoveries in shared context.
In [ScaleMAS](https://arxiv.org/abs/2610.16120) a worker searches linked
messages and reads a limited number of results. Try hiding the message about
receipt 42 among last month's. A shared store helps only if the next reader can
find and verify the right version. The
[swarm guide](agent-swarms.md#what-to-vary-next) compares both designs with
lead-directed teams.

## Queue or interrupt

What should a message do to a teammate that is in the middle of a run?
LangChain's Deep Agents faces the same choice for
[async subagents](https://docs.langchain.com/oss/python/deepagents/async-subagents)
(read 2026-11-25). Its `update_async_task` sends a running task new
instructions, and its `update_strategy` has two values:

| `update_strategy` | What happens to the running task |
| --- | --- |
| `"interrupt"`, the default | The previous run stops, and the subagent restarts with the full conversation history and the new instructions. |
| `"enqueue"` | The new run is queued behind the current one; the task is `pending` until it starts. |

This team queues. A message never stops a tool call or a model request in
progress, so no batch is cut and no paid response is thrown away. It does not
wait for the run to end either, as `enqueue` does: the busy teammate reads it
before its next request, within the same run. A message that arrives during a
run's final request finds no next request, so it starts the next run, which is
where `enqueue` would start it. Interrupting would need the run's cancel
event and a recorded `Interrupted` result for each call cut short; `close()` does
that for the whole team, and no message can.

## Compared with Claude Code and Codex

This comparison reads Claude Code's agent teams docs and Codex at
[9e51c74](https://github.com/openai/codex/tree/9e51c745e2943abf8ab5cc7fc241a907672042f0),
both on 2026-11-25.

| | Claude Code agent teams | Codex multi-agent v2 | This team |
| --- | --- | --- | --- |
| Shape | A lead and flat teammates; "teammates cannot spawn their own teammates" | A tree of task paths; children may spawn | A lead and flat teammates |
| Messages | `SendMessage` to a name; read "between tool calls during an active turn", an idle session starts a new turn | `send_message` queues without a turn; `followup_task` starts one if the agent is idle | `send_message`: before a busy member's next request; an idle member's next run |
| Mailbox | A JSON file per agent; sent once the write succeeds | In memory; "only history commitment consumes mail" | Board mail in SQLite, acknowledged once the Session holds it |
| Task list | Shared, with dependencies, claimed under file locks | None built in; disjoint work by prompt | The Board: dependencies, revisioned claims, atomic publication |
| When a run ends | An idle notification with the final answer | A `FINAL_ANSWER` message, queued without waking the parent | An idle notice with the answer; `team.run` resumes the lead |
| Approvals | Prompts appear in the lead's session; another agent's message cannot approve | Children inherit the parent's sandbox and approval policy | Asked from the lead's thread; a message grants nothing |
| Shutdown | A request the teammate may accept or reject | `interrupt_agent` | `shutdown_teammate`: the current run finishes, then it stops |
| Limits | No hard limit; three to five advised | `max_concurrent_threads_per_session` 4, root included | `max_teammates` 4 and `max_running` 4, the lead not counted |
| Restart | `/resume` does not restore in-process teammates | Rollouts and an agent graph restore the tree | Nothing restored; see below |

Sources: Claude Code [agent teams](https://code.claude.com/docs/en/agent-teams)
and [cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging);
Codex [multi_agents_spec.rs](https://github.com/openai/codex/blob/9e51c745e2943abf8ab5cc7fc241a907672042f0/codex-rs/core/src/tools/handlers/multi_agents_spec.rs),
[agent_communication.rs](https://github.com/openai/codex/blob/9e51c745e2943abf8ab5cc7fc241a907672042f0/codex-rs/core/src/agent_communication.rs),
[completion.rs](https://github.com/openai/codex/blob/9e51c745e2943abf8ab5cc7fc241a907672042f0/codex-rs/core/src/agent/control/completion.rs)
and [config/mod.rs](https://github.com/openai/codex/blob/9e51c745e2943abf8ab5cc7fc241a907672042f0/codex-rs/core/src/config/mod.rs).
This cookbook's API and example are its own; no result from those systems is
attributed to it.

## What survives a restart?

Nothing of the team itself. Its threads and every teammate's Session live in
memory, so a process restart loses the teammates and their histories. The Board
keeps tasks, claims, artifacts and mail, and the lead's notices stay in the
lead's Session if that Session is saved. A message sent but not yet stored in
its recipient's Session stays unacknowledged on the Board.

For children that survive a restart, use the [child journal](reference/children.md),
which persists membership, ordered inputs and activation outcomes and resumes
each child's `DurableSession`, and the [child tree](reference/child-tree.md),
which keeps descendants and reply destinations. The
[dispatch bridge](#a-ready-task-is-not-a-running-child) starts Board tasks as
those durable children. DeepSeek Harness's
[agent team contract](https://github.com/deepseek-ai/deepseek-harness/blob/8bd073392eef6f54e921a093b95076248eb08cbb/docs/subsystems/agent-team.md),
at a pinned commit, also keeps the two apart: a revisioned graph of tasks, and
the delivery of a subagent's inbox.

## Boundaries

- Teammates are threads in one process: a request in progress cannot be
  stopped, and CPU-bound tools do not run in parallel.
- The team is not durable across a restart; see above.
- A message waits for a request boundary. One sent while a teammate's tool runs
  for an hour waits an hour; nothing interrupts it.
- Names come from the Board's worker set, chosen by the host; a name is used
  once per team. Messages are point to point; there is no broadcast.
- Approvals are asked only in the thread that runs the lead: while
  `team.run` waits, and before each of the lead's requests. A question waits
  while the lead's own request or tool call is in progress.
- Teammates share the Board's draft directories, which are not OS isolation,
  and any tools they are given, which must be safe to call from several threads.
- A claim has no lease by default. A lease's deadline stops a late publication
  to the Board, not an external effect or a process still running. Recovery and
  dispatch are explicit host operations, and the dispatch bridge admits children
  on one host only.
- The example's replies are scripted. Whether a live lead splits work well, or
  a team beats one agent with the same budget, needs its own evaluation.

Read [team.py](../agent/ext/agents/team.py) for the implementation,
[53_agent_team.py](../examples/53_agent_team.py) for the example and the
[contract reference](reference/agent-team.md).
