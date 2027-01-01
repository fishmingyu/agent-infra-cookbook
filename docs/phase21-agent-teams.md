# Agent teams

A lead and named teammates that keep their conversations between tasks, get
messages the host delivers, and share one task list.

## The question

The checker found T3 blocked and stopped. The drafter has since published T1
and T2. The drafter sends "travel total includes the refund". The drafter
already subtracted the refund, so the checker should use the travel total as
it stands. Who delivers the message? When does the checker read it? How does
it know the drafter wrote it?

A [subagent](phase5-subagents.md) answers once and is gone, and a
[Board](phase14-coordination.md) worker reads its mail only if its model calls
`read_mail`. A teammate stays: its Session outlives each run, the host pushes
its mail into that Session, and a message to it when it is idle starts its
next run.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.53_agent_team
```

Scripted replies stand in for the three models; the claims, publications and
messages go through the real Board and team. The example sets `max_running=1`,
so one teammate runs at a time and the output is the same on every run:

```text
lead     create_task T1: Draft the travel section
tasks    T1 pending r0
lead     create_task T2: Draft the meals section
tasks    T1 pending r0 | T2 pending r0
lead     create_task T3: Check the report totals, needs T1 and T2
tasks    T1 pending r0 | T2 pending r0 | T3 pending r0 needs T1+T2
checker  claim_task T3 refused: dependencies are not completed
drafter  claim_task T1 at revision 0, now 1
tasks    T1 running drafter r1 | T2 pending r0 | T3 pending r0 needs T1+T2
drafter  claim_task T2 at revision 0, now 1
tasks    T1 running drafter r1 | T2 running drafter r1 | T3 pending r0 needs T1+T2
drafter  publish_task T1 as travel revision 1
tasks    T1 completed drafter r2 | T2 running drafter r1 | T3 pending r0 needs T1+T2
drafter  publish_task T2 as meals revision 1
tasks    T1 completed drafter r2 | T2 completed drafter r2 | T3 pending r0 needs T1+T2
drafter  send_message to checker
mail     drafter -> checker (woke it): travel total includes the refund
checker  claim_task T3 at revision 0, now 1
tasks    T1 completed drafter r2 | T2 completed drafter r2 | T3 running checker r1
checker  publish_task T3 as totals revision 1
tasks    T1 completed drafter r2 | T2 completed drafter r2 | T3 completed checker r2
lead     shutdown_teammate checker: stopped
lead     shutdown_teammate drafter: stopped
---- the lead heard, and answered ----
checker idle: T3 needs T1 and T2 first; I will check once they are published.
  lead: Waiting for the team.
drafter idle: Drafted travel (840) and meals (210).
  lead: Waiting for the team.
checker idle: Totals check: 1050. Travel 840 includes the 60 refund.
  lead: shutdown_teammate × 2
---- result ----
runs: checker 2 (stopped), drafter 1 (stopped)
published totals: Travel 840 + meals 210 = 1050
lead: July report ready. Drafted travel (840) and meals (210). Totals check: 1050. Travel 840 includes the 60 refund.
```

The lead added the checker first. Its claim of T3 is refused because T1 and T2
are not completed, so its run ends and the lead hears it is idle. The drafter,
waiting for the run slot, takes it as the checker's run ends, without waiting for
the lead, whose runs take no slot. It claims and publishes both, then messages
the checker, which is idle: once the drafter's run ends, the message starts the
checker's second run on the same Session, and that run claims T3.

Each idle notice finds the lead waiting and starts its next run, so the lead
answers every one: twice it has nothing to do and says it waits, and the
checker's totals bring the shutdowns. The scripted models show the mechanism;
they say nothing about how well a live model leads a team.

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

A run that fails, for a model error or a bad configuration, leaves the teammate
`idle`. Mail that waits for it stays on the Board until the next message wakes
it, and a task its run never stored is kept for that run. So a fault costs one
run per message, never a loop of retries.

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
{"role": "notice", "content": "[Team message] {\"from\": \"drafter\", \"text\": \"travel total includes the refund\"}",
 "team_mail": {"board": "5dfb...", "mail": 4, "from": "drafter", "kind": "message"}}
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
[Teammate idle] {"name": "checker", "status": "idle", "answer": "Totals check: 1050. ..."}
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
Session, the way a message wakes a teammate.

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
claim before the task's `needs` are completed is refused. Publishing completes
the task and its artifact in one transaction. The Board's own `send_mail`,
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

## Who should read the refund note?

Here the drafter knows the reader, so one addressed message reaches the
checker. The Board's task list can tell a replacement checker that the
travel draft is ready. It cannot show that checker a message addressed to
someone else. Keep the calculation with the draft so any future owner can
verify it.

Two other designs change this decision. In [DeLM](https://arxiv.org/abs/2606.10662v3)
peers claim tasks from a queue and publish discoveries in shared context.
In [ScaleMAS](https://arxiv.org/abs/2610.16120) a worker searches linked
messages and reads a limited number of results. Try hiding the current
refund among last month's notes. A shared store helps only if the next
reader can find and verify the right version. The [swarm guide](agent-swarms.md#what-to-vary-next)
compares both designs with lead-directed teams.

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
[swarm dispatch bridge](reference/swarm-dispatch.md) dispatches Board tasks to
those durable children.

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
- The example's replies are scripted. Whether a live lead splits work well, or
  a team beats one agent with the same budget, needs its own evaluation.

Read [team.py](../agent/ext/agents/team.py) for the implementation,
[53_agent_team.py](../examples/53_agent_team.py) for the example and the
[contract reference](reference/agent-team.md).
