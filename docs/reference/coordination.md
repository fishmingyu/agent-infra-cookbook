# Agent coordination reference

`Board.journal_id` identifies the persistent board across reopen. Optional
`claim(..., request_id=...)` commits a deduplicated historical receipt with its
claim; `claim_receipt(id)` reads it and `check_claim(worker, task, revision)`
separately verifies current unexpired authority. `publication(task, claim_revision)`
retains the exact artifact name, base, published revision and content even after
later artifact updates. Receipts share their claim/publication transaction.
The [dispatch bridge](swarm-dispatch.md) uses them to recover lost returns across
the Board and child journals without repeating a completed model call.

The [phase guide](../phase14-coordination.md) develops the learning question.

## Interface and state

Board(database, directory, workers) binds trusted worker names. Tools claim tasks, write independent drafts, publish with task/artifact revisions, release claims, send/read/ack mail. Canonical artifacts live in SQLite; a publication and task completion are atomic.

### Identity is installed with the tools

Board.tools(worker) binds claim ownership and mail sender in Python closures. The model cannot spoof another worker by adding an owner argument.

### Publication is one transaction

Task ownership, task revision and artifact base revision are checked with the artifact write and completion update. A conflict leaves both states unchanged.

### Mail needs an acknowledgment contract

Mailbox reads are repeatable until the recipient explicitly acknowledges a message. Draft path checks and static symlink refusal are not an OS sandbox.

## API

| Call | Contract |
| --- | --- |
| `Board(database, directory, workers, lease_seconds=None, clock=time.time, verify=None)` | Distinct worker names matching `[a-z][a-z0-9-]{0,31}`, each with its own draft directory. Optional finite positive leases and a host publication verifier. |
| `add(id, description, needs=(), replay_safe=False)`, `tasks()` | Immutable existing dependencies and host replay policy. Task status is pending, running, completed, failed, cancelled or uncertain. Only completed releases dependencies. |
| `schedule()`, `attempts(id)` | Readiness/deadline diagnostics and persistent admission/settlement records. Reads neither dispatch nor recover work. |
| `claim(worker, id, revision)` | `{"id", "owner", "revision"}` with the new revision. A changed or non-pending task raises `ValueError`. |
| `draft(worker, path, content)` | `{"path", "worker"}`: up to 100,000 characters in the worker's own directory. |
| `publish(worker, id, revision, name, base_revision, content)` | `{"id", "artifact", "revision"}`: completes the task and publishes in one transaction. Another owner, a stale task revision or an artifact published since `base_revision` raise `ValueError` and change nothing. |
| `release(worker, id, revision)` | `{"id", "revision"}`: the task returns to pending without an owner. Leased attempts must be unexpired and replay-safe. |
| `renew(worker, id, revision)` | Extend an unexpired lease using the configured duration; return the new deadline without changing its ownership revision. |
| `fail(worker, id, revision, reason)` | Fail the current unexpired attempt with bounded feedback; dependents stay blocked. |
| `recover(id, revision)` | Host-only expiry recovery to pending if replay-safe, else uncertain; advance revision and record the attempt's expiry. |
| `resolve(id, revision, retry=..., actor=...)`, `resolutions(id)` | Host-only reconciliation of uncertain effects; record the actor and retry/stop decision atomically, then inspect it after restart. |
| `cancel(id, revision)` | Host-only cancellation of pending/running task admission and publication; record cancel_requested for active work, not process quiescence. |
| `send(worker, to, text)`, `mail(worker)`, `ack(worker, id)` | 1–4000 characters; unacknowledged mail as `[{"id", "sender", "text"}]`, oldest first. |
| `tools(worker)` | `board_tasks`, `board_schedule`, `claim_task`, `renew_claim`, `write_draft`, `publish_task`, `release_task`, `fail_task`, `send_mail`, `read_mail`, `ack_mail`, with worker bound. Recovery, resolution and cancellation are absent. |

## Failure and lifetime

### Dependency readiness and claim recovery

`Board(..., lease_seconds=30, clock=time.time, verify=...)` opts into expiring
claims. The host adds tasks with immutable `needs` referring to existing tasks
and `replay_safe` recording its recovery policy. `schedule()` derives readiness;
`claim()` checks it again in the same transaction as ownership admission.
Dependencies release only after a publication that passes the configured host
verifier. Without a verifier, completion retains the original worker-publication
semantics and is not independent verification.

Each claim records an attempt keyed by task/revision before work starts. The
revision is also the publication fence. The owner can renew an unexpired claim;
expiry prevents publication even before another worker reclaims it. Recovery is
explicit: `recover(id, revision)` returns a replay-safe task to pending, but puts
other tasks in `uncertain`. `resolve(id, revision, retry=..., actor=...)` is a
trusted host operation after reconciliation, never an agent tool. No lease
proves the previous process stopped or that an external effect did not happen.

Task state, attempt outcomes and canonical publication survive reopening the
database. Model histories, running threads, shared budgets, persistent sleeps
and external side effects require their own contracts. All database users must
use compatible clocks and the same recovery policy; deadlines are stored in
clock units. Claim expiry is opt-in and does not add deadlines to old claims.

Task admission persists whether a publication verifier is required. Reopening
without the callback cannot publish a task requiring one. A leased unsafe
attempt cannot use `release` to bypass its recovery policy. See the
[full scheduling contract](swarm-scheduling.md) and
[offline scheduling example](../../examples/27_swarm_scheduling.py).

Draft directories are not OS isolation and path checks are not a defense against a concurrent hostile filesystem mutator.
The host dispatches and recovers tasks explicitly. The board stores scheduling state, not live child processes, model history or a shared resource budget.

Normal tool errors are model feedback. An error that stops the run carries `error.run`;
run-local audit metadata stays on `Run.audit`, outside model context. Each example uses
explicit resource ownership and cleanup. No generic external rollback is promised.

## Verification

See [the implementation](../../agent/ext/coordination.py),
[offline example](../../examples/22_coordination.py),
and [browser mechanism models](../../book/learn/expanded-models.mjs).
The authored [figures](../../book/learn/expanded-figures.mjs) use the same selected
conditions while preserving topology. Tests check source links, predictions,
debugging feedback and geometry as well as the Python behavioral contracts.
