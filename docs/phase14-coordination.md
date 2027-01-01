# Agent coordination

Bind worker identity, isolate drafts and compare revisions when publishing shared
results.

## The question

Lea published the report's introduction as revision 1. Bo drafted the appendix
from the empty report and tries to publish against revision 0. Compare the
refusal of that stale write with an explicit merge against the current revision.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.22_coordination
```

```text
lea  claim_task intro: at revision 0, now 1
lea  write_draft report.md: in lea's own folder
bo   claim_task appendix: at revision 0, now 1
bo   write_draft report.md: in bo's own folder
lea  publish_task intro from report revision 0: report now at revision 1
bo   publish_task appendix from report revision 0: refused: artifact conflict: read the newer revision with read_artifact and merge it
task states: intro completed, appendix running
bo   read_artifact report: revision 1: Introduction: July spending by category.
bo   publish_task appendix from report revision 1: report now at revision 2
bo   send_mail lea: mail 1 from bo
report, revision 2: Introduction: July spending by category. | Appendix: the July receipts.
task states: intro completed, appendix completed
isolated drafts: True
lea  read_mail: mail 1 from bo: I added the appendix to revision 1.
lea  read_mail: mail 1 from bo: I added the appendix to revision 1.
lea  ack_mail 1: mail 1 acknowledged
lea  read_mail: nothing
```

Bo's refused publication changes nothing: the appendix task stays `running`
and Bo's, and its draft stays in Bo's folder. In a new run Bo reads revision 1
with `read_artifact`, which returns its revision and content, and publishes the
merged report against it. Bo's mail names him as its
sender because his tools do, and it stays in Lea's mailbox, read twice, until
she acknowledges it.

## How it works

### Identity is installed with the tools

`Board.tools(worker)` binds the claim's owner and the mail's sender in Python
closures. No tool takes an owner or a sender argument, so the model cannot pass
itself off as another worker.

### Publication is one transaction

The task's owner, the task's revision and the artifact's base revision are
checked in the same transaction that writes the artifact and completes the task.
A conflict leaves both the task and the artifact unchanged.

### Mail stays until it is acknowledged

Reading the mailbox returns the same message again until the recipient
acknowledges it with `ack_mail`.

## Connect it

```python
with Board("board.sqlite", "drafts", ["lea", "bo"]) as board:
    lea = Agent(tools=board.tools("lea"))
    bo = Agent(tools=board.tools("bo"))
# Claims and publications carry expected revisions.
# A stale write must be inspected and merged explicitly.
```

`Board(database, directory, workers)` takes the worker names the host trusts.
Each worker's tools:

- list, schedule, claim, release and fail tasks, and renew a claim;
- write drafts in the worker's own folder;
- read a published artifact with its revision;
- publish a task's artifact against the task's and the artifact's revisions;
- send, read and acknowledge mail.

The published artifacts live in SQLite, and a publication completes its task in
the same transaction.

Read the [implementation](../agent/ext/agents/coordination.py) and
[contract reference](reference/coordination.md).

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

## Reference and adaptation

The [swarm guide](agent-swarms.md) explains the remaining composition:
verified dependency readiness, worker dispatch, durable child outcomes and
the refusal of a stale owner. The current Board has no automatic scheduler.
DeepSeek Harness's
[agent team contract](https://github.com/deepseek-ai/deepseek-harness/blob/8bd073392eef6f54e921a093b95076248eb08cbb/docs/subsystems/agent-team.md),
at a pinned commit, is a concrete reference: a revisioned graph of tasks whose
updates stay separate from the delivery of a subagent's inbox.

Anthropic's [Effective harnesses for long-running agents](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents)
hands work from one session to the next through a progress file and the git history.

## Boundaries

Draft directories are not OS isolation. The Board checks each draft path and
refuses a worker folder that is a symlink, but that is no defense against a
hostile process changing the file system at the same time.
Claims have no lease by default. A lease's deadline stops a late publication to
the Board; it does not stop an external effect or a process still running.
Recovery and dispatch are explicit host operations. The dispatch bridge saves
worker reservations and admits children on one host; it does not hand work to
other hosts, dispatch to an owned child tree, or learn how to orchestrate.
