# Phase 14: Agent coordination

Bind worker identity, isolate drafts and compare revisions when publishing shared results.

## The question

Ada published artifact revision 1. Bo has independent draft notes but tries to publish against revision 0. Compare rejection of that stale write with an explicit merge against the current revision.

The browser question starts with a prediction, then lets the reader change a condition,
inspect the authored engineering figure and debug a faulty implementation. Its values
are illustrative. The Python example below exercises real handlers through the runtime.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.22_coordination
```

The scripted client makes the example deterministic; it demonstrates the harness
contract, not a live model's competence. Tests check actual state and denied effects.

## How it works

### Identity is installed with the tools

Board.tools(worker) binds claim ownership and mail sender in Python closures. The model cannot spoof another worker by adding an owner argument.

### Publication is one transaction

Task ownership, task revision and artifact base revision are checked with the artifact write and completion update. A conflict leaves both states unchanged.

### Mail needs an acknowledgment contract

Mailbox reads are repeatable until the recipient explicitly acknowledges a message. Draft path checks and static symlink refusal are not an OS sandbox.

## Connect it

```python
with Board("board.sqlite", "drafts", ["ada", "bo"]) as board:
    ada = Agent(tools=board.tools("ada"))
    bo = Agent(tools=board.tools("bo"))
# Claims and publications carry expected revisions.
# A stale write must be inspected and merged explicitly.
```

Board(database, directory, workers) binds trusted worker names. Tools claim tasks, write independent drafts, publish with task/artifact revisions, release claims, send/read/ack mail. Canonical artifacts live in SQLite; a publication and task completion are atomic.

Read the [implementation](../agent/ext/coordination.py) and
[contract reference](reference/coordination.md). The owning layer is `agent/ext/`;
it uses the public runtime, registry and hook interfaces and adds no runtime dependency.

## What if the owner disappears?

The Agent Lab home page links a new experiment: **The lease expired. Did the
worker stop?** Predict whether expiry proves process death, then move a shared
timeline through admission, expiry, recovery, reassignment and publication.
Keep the old worker alive and inspect the ownership fence. Toggle replay safety
to see the task remain uncertain; reject the new candidate to keep its dependent
comparison blocked. The diagram exports as a standalone SVG.

The Python example exercises the corresponding durable boundaries:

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

Two worker loops read separate evidence in a bounded executor. The comparison
is claimable only after both sources publish verified artifacts. A separate
subprocess terminates after admission; reopening the board retains its attempt.
An unsafe external-effect case remains uncertain instead of dispatching again.
The model replies are scripted; they establish the mechanism, not live swarm quality.

`Board(..., lease_seconds=30, verify=...)` opts into expiring claims and host
verification. Dependencies in `add(..., needs=...)` must already exist. This
makes the graph acyclic without introducing a mutable planning engine. A claim
commits its attempt before returning; publication settles artifact, task and
attempt together. Recovery advances the task revision, which fences old owners.

Read the [scheduling and recovery contract](reference/swarm-scheduling.md) for
renewal, trusted reconciliation, cancellation and clocks. The host still owns
dispatch and process cleanup; a task board is not an inbox or a model scheduler.

## A ready task is not a running child

Try the [dispatch and recovery lab](../book/learn/swarm-dispatch.html) before
reading the mechanism. Choose how to recover a saved answer or publication,
pause for an exact-call approval, and compare Board readiness with occupied
worker capacity. The source-request counter is separate from the dependent
comparison's requests; billing usage stays unmeasured.

Predict what survives if the host stops after claiming a task but before
creating its child. The [persistent dispatch bridge](reference/swarm-dispatch.md)
reserves a stable dispatch identity, retains the claim receipt, then admits one
exact child input. Two ready tasks may execute concurrently; their dependent
starts only after both candidates pass the Board verifier.

![Dispatch, Board and child commits with recovery boundaries](assets/swarm-dispatch.svg)

Run `uv run python -m examples.34_swarm_dispatch`. It reopens two reserved slots
before any child starts, then produces a verified join through durable children.
A paused approval, unknown activation or failed verifier holds its slot and
blocks dependencies. Cancellation and lease expiry do not prove a worker stopped.

## Reference and adaptation

The [swarm guide](agent-swarms.md) explains the remaining composition:
verified dependency readiness, worker dispatch, durable child outcomes and
stale-owner fencing. The current Board has no automatic scheduler. The pinned
[DSH Team contract](https://github.com/deepseek-ai/deepseek-harness/blob/8bd073392eef6f54e921a093b95076248eb08cbb/docs/subsystems/agent-team.md)
is a concrete reference for a revisioned DAG whose task updates remain separate
from subagent inbox delivery.

[Primary reference](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents) supplies context for the mechanism.
This cookbook's API, examples, fixtures and browser experiments are original teaching
implementations with the explicit limits below; no reported performance improvement
from another system is attributed to this implementation.

## Boundaries

Draft directories are not OS isolation and path checks are not a defense against a concurrent hostile filesystem mutator.
Claims are unleased by default; optional deadlines fence Board publication, not external effects or live processes.
Recovery and dispatch are explicit host operations. The dispatch bridge supplies
single-host persistent worker reservations and child admission; cross-host execution
ownership, owned descendant trees and learned orchestration remain open.

Keep world-facing validation in tool handlers and backends. A diagram or scripted
success does not establish live-model reliability. See [runtime design](design.md)
for the layer, run-record and whole-batch contracts that remain in effect.
