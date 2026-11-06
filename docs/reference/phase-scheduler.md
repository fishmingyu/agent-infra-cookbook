# Who owns a background phase after its host disappears?

`PhaseScheduler` dispatches eligible `DurableTasks` phases on a bounded local
pool. Its SQLite journal reserves each worker slot before dispatch. Sleeping
deadlines stay in the task journal and occupy no worker once their checkpoint
and scheduler receipt commit. A new host never assumes that reopening a journal
stopped the previous worker.

This extension belongs above the runtime. It composes the existing phase,
model, child and accounting contracts; it does not turn an unknown external
effect into a safe retry or serialize a thread, Future or Python stack.

Start with the [phase scheduler experiment](../../book/learn/phase-scheduler.html).
Predict a recovery decision and inspect eight conditions with 23 checkpoints
from real offline task and scheduler journals.

![Task claims, invocation tokens and independent scheduler capacity](../assets/phase-scheduler.svg)

[Open or save the full-size mechanism figure](../assets/phase-scheduler.svg).

## Run a failed checkpoint

```bash
uv run python -m examples.43_phase_scheduler
```

```text
initial workers: 2
recovered phase: ready
persisted wake: 110.0
sleeping worker slots: 0
physical model dispatches: 2
shared spent: 14
answers: a=42 samples, b=42 samples
```

Two actual worker threads enter phase handlers. An actual SQLite trigger fails
one sleeping checkpoint after its child answer commits. The old workers are
joined, the scheduler is reopened and the phase is explicitly recovered. Its
stable child admission and ModelJournal preserve the known answer: two total
physical model dispatches and 14 authored fixture tokens. The finish phases
consume stored answers after the injected clock reaches the fixed deadline.
This is not a live performance, quality or provider billing measurement.

## Ownership and recovery

The scheduler freezes a task journal identity and worker capacity per scope.
Each reservation records the exact workflow/version, phase, revision and
checkpoint digests. A worker opens its own task connection and advances only
that revision. It cannot accidentally execute a later phase that another caller
already committed. The task's own admission still precedes the callback.
That admission stores the reservation's invocation token atomically with its
running revision. Matching a revision alone is insufficient: another caller
may have claimed that same phase first. Reconciliation never recovers such a
different invocation; it settles its own stopped reservation and reports the
external running phase as `unowned_running`. Direct task invocations do not
consume this scheduler's worker capacity.

The task checkpoint and scheduler completion receipt are separate transactions.
A crash can leave an active slot even when a sleeping or terminal task already
committed. After stopping and joining the previous invocation, call `reconcile`
with the slot's exact revision and a host actor/reason. It reads actual task
progress, recovers only the matching running phase under original/current
consent and attempt limits, then records the reconciled slot. It never invokes
a phase. A crash after task recovery but before slot settlement can repeat this
inspection without resetting the task's attempt count.

A local worker that raises has ended; its finished receipt releases the physical
slot, while the task's running checkpoint still needs explicit recovery. A cold
active slot retains capacity until reconciliation. A completed phase with a lost
scheduler receipt is collected without invoking it again. Task uncertainty and
unknown token spend remain in their respective journals.

One coordinating host owns a scheduler scope. Capacity reservations are shared
across connections; that prevents two pollers from exceeding the stored limit,
but does not establish cross-host liveness or fence a remote external effect.
The task factory must reopen the same persistent task journal and install its
current workflow definitions, clients, guards and credentials. Its cancellation
Event belongs only to that invocation and is never stored.

## Interfaces

| Interface | Contract |
| --- | --- |
| `PhaseScheduler(path, open_tasks, scope=..., workers=2)` | Bind the persistent task identity and capacity; opening starts no work. `open_tasks(cancel)` returns a fresh `DurableTasks` connection with current workflow definitions. |
| `poll()` | Reserve up to the available capacity and dispatch at most one exact phase per reservation; no phase is run on the caller's thread. |
| `wake()` | Passive `active`, earliest eligible future `at`, blocked task reasons and slots needing recovery. Due times are checked again at dispatch. No timer is armed here. |
| `get(id)`, `attempts()`, `events(id)` | Read checked reservation/receipt evidence without running or recovering work. Checkpoints are digest projections; source task state remains in `DurableTasks`. |
| `local()`, `wait(timeout=None)` | Observe or wait for this object's actual Futures. These observations do not prove that a different host's worker stopped. |
| `reconcile(id, revision, actor=..., reason=...)` | After stopping the owner, reconcile the task/receipt gap and release the reservation without dispatch. A locally live Future blocks reconciliation. |
| `cancel(task, revision, actor=..., reason=...)` | Commit task cancellation before signalling its local Event. A live handler retains capacity until it exits. |
| `close(wait=True)` | Stop local admission, signal local invocation Events and optionally join the pool. It writes no task cancellation or recovery. A blocked socket is not forcibly stopped. |

The task journal exposes `journal_id`, passive `tasks()` and
`invocation(task, running_revision)` reads, and optional
`advance(..., expected_revision=..., invocation_id=...)` dispatch. These additive
metadata tables leave task checkpoints and event revisions unchanged. Older
unlabelled running phases have no scheduler invocation token and need their
own host recovery; they are not adopted by matching a revision.

`local()` reports active/recent Futures, not a durable event archive. A later
poll retires settled local observations to avoid retaining completed handlers
and tracebacks indefinitely. Reservation/receipt events stay in SQLite.

Poll again after a committed phase continuation. A sleeping task's deadline
survives any number of reopens; the host can arm a timer or external wakeup from
`wake()`. No sleeping thread is needed. Missing or mismatched workflow definitions
are reported as blocked and consume no slot. Passive reads never migrate or
recover a task. Queue progress is determined by durable task revisions, not by
how many times the host calls `poll`.

[Owned waits](dependency-waits.md) add `waiting` and `completing` checkpoints.
`poll` explicitly reconciles settled selections and held parent outcomes before
reserving phases. `wake` reports dependency and owned-work blockers; pure journal
finalization or fail-fast cancellation can require a poll even with no free
worker. This does not invoke a parent while it waits or re-run a held result.

Version-two tasks expose passive `invocation_end(task, claim)` evidence.
Cancellation requires that evidence before dependency settlement. If an actual
worker ends but its end write fails, capacity may be finished while the task
remains unsettled. `wake().recovery` retains the exact finished reservation for
explicit stopped-owner reconciliation. The original error, attempts and paid
child output are preserved; `wake` never fabricates a join.

## Source and limits

Pi Durable's [scheduler and abort contract](https://github.com/earendil-works/pi/blob/4bb837c960295478224e9879fcd94ac0a09db5ab/packages/durable/docs/spec.md#54-scheduler-abort-and-ownership)
and [sleep/wakeup contract](https://github.com/earendil-works/pi/blob/4bb837c960295478224e9879fcd94ac0a09db5ab/packages/durable/docs/spec.md#56-sleeping-timers-and-wakeups)
separate reservation, off-line handlers, persisted sleeps, committed abort intent
and joined invocations. This is a scoped specification review, not implementation
or benchmark parity. Pi's automatic restart, migrations, ownership traversal and
abort handlers have broader contracts than this explicit Python host scheduler.

The existing `Agent.compact_while_running` remains a process-local Session
operation. This scheduler supplies durable phase ownership for background work.
[Durable summary jobs](compaction-jobs.md) add frozen requests and source-bound
publication receipts; the [automatic runtime adapter](automatic-durable-summaries.md)
now connects them to Agent thresholds. [Owned waits](dependency-waits.md) add
local ownership and dependency selections; full mixed-journal graph restoration
remains open.
`eligible(task)` may reserve phases for coordinator-only handling; `poll` and
worker claim both check it, and `wake` exposes `host_policy` for blocked phases.
`reconcile(..., allow_replay=False)` can retain task uncertainty while releasing
a stopped slot, without granting a nested model retry. Arbitrary hooks, native provider adapters,
cross-host ownership and equal-budget swarm/live-model evaluations remain open.
