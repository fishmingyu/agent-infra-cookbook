# From a ready task to a durable child

`Swarm` connects the verified Board DAG to persistent ChildJournal inputs. It
owns a single-host dispatch journal and a fixed worker capacity. Register a
Board task with its child definition and artifact name, then explicitly run the
ready queue. Reading or reopening a journal never starts or recovers work.

Open the [interactive dispatch replay](../../book/learn/swarm-dispatch.html).
Predict whether a lost publication return requires a new source request, then
choose host actions across nine failures and pauses. One hundred recorded
checkpoints and their no-change probes are regenerated from public Python
interfaces. The browser selects those authored states; it runs no database,
model, thread or external tool. Fault injection in the generator is separate
from the real process-loss tests described below.

Predict: the Board committed a verified artifact, but the process died before
releasing its dispatch slot. Should the next host call the model again? Follow
the publication receipt in this diagram before reading the recovery rules.

![Eight committed boundaries across dispatch, Board and child journals](../assets/swarm-dispatch.svg)

[Open or save the full-size SVG](../assets/swarm-dispatch.svg).

The Board remains the authority for readiness, claims, leases, verification and
artifact publication. The child journal owns conversation inputs, approvals,
tool checkpoints and activation outcomes. The dispatch journal owns the link
between them and worker-slot reservations. It does not provide a distributed
transaction, a cross-host process lease or a provider billing ceiling.

## Commit before crossing each boundary

1. Reserve a slot and immutable dispatch identity before claiming the task.
   Capacity and one unfinished dispatch per worker/task are checked in SQLite.
2. Claim with that request identity. The Board stores an immutable claim receipt
   in the same transaction as the claim. A lost return can be looked up without
   claiming again; the receipt does not prove that its claim is still current.
3. Admit the child with a request derived from the dispatch identity. Repeated
   admission returns the same child. Save its exact input id, not whichever
   follow-up happens to be at the head when a process restarts.
4. Commit a running revision before activating that input. After process loss,
   an active dispatch requires explicit host recovery after stopping its owner.
   A revision fences journal writes; it cannot stop a tool or a Python thread.
5. Retain the child's outcome before publishing. Only the host's independent
   Board verifier may release dependencies. Board publication stores its receipt
   atomically with the artifact and completed task; a lost return is recoverable
   even if another task subsequently updates the artifact.
6. Release the slot only after execution has returned or the host has stopped
   and reconciled it. Expiry and cancellation alone never free a live slot.

The initial child prompt freezes the task description and each dependency's
published artifact name, revision and content. These are untrusted task data,
not tool authority. Worker definitions and versions come from host configuration.
The scheduler never gives a model claim, publication or reconciliation authority.

## Failure and recovery

An unstarted, durably admitted input may continue after reopening. A started
activation may not. Explicit recovery collects an already saved answer or uses
the intersection of Board task policy, frozen dispatch consent and the child
journal's bounded original/current replay consent. Unknown effects and
pending approvals block the dispatch; they do not complete the Board task.

A stale/expired Board claim cannot publish, even if the child has a good answer.
The host must reconcile it, stop the old invocation and retire that dispatch
before new scheduling. A verifier rejection or artifact conflict keeps the
candidate and slot visible for reconciliation. Retries never reset child attempt
limits. Child follow-ups remain separate inputs and are not silently dispatched
or treated as the original Board result.

Cancellation closes dispatch admission, fences publication and signals local
cooperative cancellation. The host still joins or stops the old owner before
retiring its slot. An exception from storage stops orchestration; reopening and
inspection precede recovery. The next parent request receives outcomes only
through the existing durable child inbox and its acknowledgment contract.

## Run the bridge

```bash
uv run python -m examples.34_swarm_dispatch
```

The [example](../../examples/34_swarm_dispatch.py) reserves two worker slots,
reopens before any child is created, then runs two sources and their verified
join. Its host verifier owns publication; the model sees frozen task/evidence
data and never receives a publish tool.

```python
from agent.ext.swarm import Swarm

swarm = Swarm("swarm.sqlite", board, children,
              {"ada": "reader", "bo": "reader"}, capacity=2)
board.add("source", "Read the source", replay_safe=True)
swarm.register("source", "reader", artifact="source-notes")
swarm.prepare()       # durable reservations only; no model request
swarm.run_ready()     # explicit bounded dispatch and verified publication
```

`board` needs an independent `verify(task, candidate)` callback. `children`
contains the host's versioned `ChildDefinition("reader", ...)`. Register every
dependency before its dependent, so artifact names are unambiguous. A dependency
snapshot comes from its producing task's publication receipt, not the current
value of an artifact another task may since have overwritten.

| Host operation | What it may do | What remains separate |
| --- | --- | --- |
| `prepare()` | Reserve immutable identities within persistent capacity | Board claim, child admission and effects |
| `activate(id, **options)` | Continue unstarted admission and run its exact input once in the caller | Join, verification and publication |
| `settle(id)` | Verify a completed candidate or reuse its matching publication receipt | Failed/paused outcomes and verifier rejection remain blocked |
| `recover(id, revision, actor=..., reason=...)` | Collect a saved answer or permit conservatively safe continuation after stopping old work | Unknown effects, approvals and token receipt reconciliation |
| `retry(id, revision, actor=..., reason=...)` | Authorize one reconciled input retry, or reverify its saved answer | Tool consent and attempt limits cannot be bypassed |
| `cancel(id, actor=..., reason=...)` | Close admission, fence Board publication and signal local cancellation | Joining the owner and releasing its slot |
| `retire(id, revision, actor=..., reason=...)` | After stopping old work, repair partial cancellation and release capacity | No success publication or dependency release |

`max_attempts` from the child journal is fixed in the dispatch configuration.
It bounds activations of each input and, separately, Board claims admitted for a
task. A new Board attempt does not erase a previous input's counter. Retry is an
explicit host reconciliation decision; a reason stating only that a process
stopped does not establish that replay is safe.

## Scope

One coordinating host owns recovery for a dispatch journal. Concurrent local
workers use independent short-lived SQLite connections; independent admissions
share capacity by opening the same dispatch journal. A different journal is a
different declared pool, not a way to establish a global process bound.
Current credentials, model clients and run
options remain process-local. Bind every participating client's shared token
observer separately when using a model allowance; a worker limit counts workers,
not model tokens. No live-model quality, learned orchestration or speedup is
claimed by the offline scheduling tests.

The [tests](../../tests/test_swarm_dispatch.py) use real process exits after
claim, admission, model start, child outcome and Board publication. They also
exercise four-process capacity contention, cancellation during verification,
approval/resumption, stale leases and original/current replay vetoes. This is a
host implementation of the explicit bridge; the upstream
[DSH Team contract](https://github.com/deepseek-ai/deepseek-harness/blob/8bd073392eef6f54e921a093b95076248eb08cbb/docs/subsystems/agent-team.md)
likewise separates task changes from inbox delivery and starting idle agents.
