# Durable phases and scheduled resumption

Can a task pause for an hour without keeping a process alive? Yes: persist the
next phase, its JSON state and a deadline, then end the current invocation.
The host can exit and later call `advance` after the deadline. No Python stack
or sleeping thread is needed.

![Durable phase commits, a process-free sleep, and conservative crash recovery](../assets/task-phases.svg)

[Open the full-size SVG](../assets/task-phases.svg).

The [implementation](../../agent/ext/scheduling/tasks.py) is an extension above the runtime.
`DurableTasks` owns phase state; [DurableSession](durable.md) owns conversation
and tool checkpoints. They are separate journals with separate commit boundaries.
Run [the example](../../examples/31_task_phases.py) to compose them explicitly:

```bash
uv run python -m examples.31_task_phases
```

```text
first phase: sleeping
next wake: 110.0
before deadline: sleeping
due: sum
answer: 5
model requests: 2
transitions: admitted, started, sleeping, started, completed
```

This is an authored offline scenario using `ScriptedClient`; it evaluates
checkpoint behavior, not live model quality. The two requests are a tool call
and its final answer. Waking the final phase sends no model request.

## What exactly survives a restart?

| Record | Persisted fields |
| --- | --- |
| Admission | Task id, workflow name and version, initial phase and normalized JSON input |
| Current checkpoint | Phase, JSON state, status, revision, started attempts, original replay consent and optional deadline |
| Completion | JSON result; terminal tasks cannot advance or be cancelled |
| Transitions | Revision, action, wall-clock time and optional host actor/reason |

Each `submit` is a deduplicated admission: the same id and original input returns
current progress even after the phase changes. Different input or a changed
workflow version under the same id is refused. Returned snapshots are independent
copies. The host protects database files; checkpoints can contain sensitive data.

`Workflow(name, version, phases, replay_safe=...)` supplies trusted Python
callbacks again on every reopen. A callback receives one task snapshot and
returns `Continue(phase, state, until=None)`, `Wait(phase, state, on, policy)`,
`Complete(result)` or `Failed(result)`. State and
results must be JSON-serializable with finite numbers. A continuation must change
the phase or state; increment a persisted poll counter when re-entering the same
phase after a wait. Returning without progress is refused rather than looping.

Definitions, credentials and active Python objects are not stored. A missing
workflow, different version or missing phase blocks invocation without mutation.
Opening, `get`, `events`, `ready` and `next_wake` never execute or recover work.
There is no automatic migration of a checkpoint to a new handler contract.

[Owned dependency waits](dependency-waits.md) add an immutable `owner` at
admission, parked `waiting` checkpoints and exact selected dependency outcomes.
Waits return without retaining a handler. `Complete` and `Failed` decide outcomes;
they remain `completing` until owned work settles. A cancelled invocation needs
checked end/join evidence before a dependency can collect it. These records use
version two; ordinary version-one snapshots keep their existing shape.

An initialized store reopens without schema writes, so a current host guard may
read it while another connection holds the task write fence. `retry` explicitly
requeues a reconciled uncertain phase while preserving its started-attempt count,
original/current replay consent and cap. It does not authorize a nested model
retry or settle an external effect.

`guard_running(id, revision, invocation_id=...)` holds the exact running claim's
write fence during a short external publication. `cancel(..., before_commit=...)`
can check that external receipt before committing cancellation. These callbacks
must not mutate the task or dispatch models/tools under the fence. The external
commit and later task checkpoint remain separate transactions; see
[durable summary publication](compaction-jobs.md) for that composition.

## What wakes a sleeping task?

`clock` returns finite wall-clock seconds, defaulting to `time.time`. All owners
opening the journal must use comparable clocks. `Continue(..., until=110)` commits
`sleeping` even if the deadline has already passed. `ready()` includes due
sleepers; `advance(id)` rechecks the deadline and runs at most one phase. Before
the deadline it returns the unchanged sleeping snapshot.

`next_wake()` returns the earliest persisted deadline, or `None`. An external
scheduler can arm a timer or arrange a later process invocation. The journal
does not create a timer daemon. Ready ids and deadlines are advisory reads;
versions, state and time are checked again when claiming work. Backward clock
jumps can delay resumption; coordinate clocks across processes.

## What if the process dies during a phase?

An invocation first commits `running`, increments its attempt count and advances
its revision. Only then does the callback run, outside the write transaction.
Its continuation/result and transition event commit together. An exception,
Ctrl+C, invalid return or failed result save leaves the attempt `running`.
Close does not change its meaning or claim that an external effect stopped.

After stopping the old invocation, the host calls
`recover(id, revision, actor=..., reason=...)`. Replay requires all three:

1. The phase was marked replay-safe when that checkpoint was entered.
2. The matching installed workflow still marks the phase replay-safe.
3. Its started-attempt count is below `max_attempts`, default 3.

Recovery then records `ready`; otherwise it records `uncertain`. Neither result
executes a handler. A committed continuation resets the attempt count at the new
checkpoint. Lowering the configured limit on reopen is also enforced before the
next invocation. There is no implicit phase retry loop.
Replay consent is checked again at dispatch, so revoking it after recovery but
before a restart also holds the task as uncertain without another invocation.

For `uncertain`, inspect the backend and use
`resolve(id, revision, Continue(...) | Complete(...), actor=..., reason=...)`.
Resolution records the host's reconciled checkpoint/result without invoking the
old phase. Actor names are host assertions. Recovery, resolution and cancellation
are Python host APIs; no model tool exposes them.

Every write uses a revision fence. A stale callback, duplicate resolution or
stale cancellation cannot overwrite a newer checkpoint. `cancel` commits a
terminal cancellation and removes its wakeup, but it does not stop a socket,
thread or external side effect. The host separately signals and joins active
work. Use one coordinating host and stop an old invocation before recovery;
the database fence protects journal commits, not external systems.

## Can the next phase reuse an already completed agent answer?

The example's calculation phase admits a stable request id into a
`DurableSession`. It either resumes that input or reads its stored final answer,
then checkpoints a sleeping `finish` phase. If the process dies after saving
the assistant answer but before saving that phase transition, recovery enters
`calculate` again and reuses the admitted answer without another model request.
The final phase consumes only the stored answer and completes the task.

These are separate transactions. A crash before the conversation's final answer
may require another model request; a phase checkpoint alone cannot reconstruct
or account for a lost model attempt. Existing tool-journal replay rules still
govern external tools. Label a whole phase replay-safe only when every nested
effect is safe to revisit or is protected by durable idempotency/reconciliation.

## Dispatch a background phase

The [phase scheduler](phase-scheduler.md) supplies persistent shared worker
reservations and bounded off-thread dispatch. Its task factory opens a fresh
connection for each worker. `advance(..., expected_revision=...,
invocation_id=...)` commits an invocation receipt with the running claim; the
scheduler uses that receipt to avoid recovering another caller's live phase.
`journal_id`, `tasks()` and `invocation(task, revision)` provide passive identity
and inspection. Plain `advance` keeps its existing behavior.

The scheduler's receipt and this journal's phase checkpoint have separate
transactions. Explicit stopped-owner reconciliation handles the gap without
resetting attempts or replaying known completed phases. Example 43 composes the
scheduler with ChildJournal, ModelJournal and TokenLedger to retain a paid answer
across a failed phase checkpoint. [Durable summary jobs](compaction-jobs.md) run
background compaction on these workers.

## Scope and evidence

The phase/sleep separation is inspired by the pinned
[Pi Durable specification](https://github.com/earendil-works/pi/blob/c856eb0b6ecbe233ab830f3374e992639ceb1c06/packages/durable/docs/spec.md),
sections 5.4 and 5.6. This implementation uses explicit host recovery with a
conservative uncertainty state. It does not reproduce Pi's automatic scheduler,
task ownership graph, migrations, watch system or durable generation transcript.

[Public-interface tests](../../tests/test_task_phases.py) kill real processes
after admission, running admission, an external effect, a sleeping checkpoint
and completion. They also crash after a stored agent answer but before its
phase checkpoint, verify reuse with a client that refuses any new request, and
cover clocks, replay revocation, retry limits, version mismatch, two-connection
claim contention, stale callbacks and atomic checkpoint/event rollback.

This is a single-host phase runner, and it runs nothing by itself. Other
journals compose with it: the [phase scheduler](phase-scheduler.md) dispatches
phases, [ChildJournal](children.md) admits children and their follow-ups,
[ModelJournal](model-steps.md) records model attempts, and `submit(owner=...)`
records the parent edges of [owned dependency waits](dependency-waits.md).
Worker leases belong to the [Board](swarm-scheduling.md). No transaction spans
these databases. SQLite uses WAL and `synchronous=FULL`;
filesystem durability remains an operating-system/storage responsibility.
