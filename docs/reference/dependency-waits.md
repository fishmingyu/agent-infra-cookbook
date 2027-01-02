# Can the parent wait without holding the last worker?

A coordinator admits two model-backed children, then waits for their results.
With one worker, waiting inside its Python phase prevents either child from
running. A durable wait must commit the checkpoint and return. A later host
reconciliation can make the parent runnable from checked dependency receipts.
Opening or inspecting a journal does neither job.

The figure shows owner edges, parked waits, invocation ends, the only worker and
independent child/model spend.

![Immutable task ownership, committed waits and the only worker](../assets/dependency-waits.svg)

[Open or save the full-size mechanism figure](../assets/dependency-waits.svg).

## Which layer owns the wait?

The phase journal owns immutable task-parent edges, parked checkpoints,
dependency receipts and held terminal outcomes. The phase scheduler owns
invocations and capacity. Child/model journals own their accepted inputs and
paid output. A workflow phase can bridge those real child inputs into owned
phase tasks; the wait cannot replace their independent recovery or accounting.

No callable, client, credential or Python stack enters a wait record. The host
reinstalls the workflow and the child/model services. The first version
operates inside one phase journal on one coordinating host; it must not claim
restoration of the entire mixed-journal ownership graph or cross-host execution.
Those remain required follow-on work in the wider harness comparison.

## Preserve the owner before dispatch

An owned task names an existing live parent at admission. The edge is immutable
and belongs to the admitted input, so a repeated id cannot change it. A missing,
cancelled or finishing parent cannot acquire new children. Opening a partial
archive must not recreate a promised child or silently erase its owner.

A successful parent outcome is held as `completing` while its ordinary owned
work is live. No handler runs again for that held result. Finalization happens
only after checked child settlement. Cancelling an owner fences its work and
propagates intent down its ordinary owned subtree, without claiming that a
socket, external effect or paid attempt stopped.

## What does the wait record mean?

A phase returns a typed `Wait` with its next phase, JSON checkpoint, ordered
dependency identities and a join policy. `allSettled` waits for every checked
terminal dependency. `failFast` may request cancellation of the remaining
selected dependencies only when they are actually owned by the waiting task;
it still waits for their settlement. It cannot cancel an unrelated task.

Missing tasks, self-waits and cycles are rejected before a wait commits. The
cycle check follows both durable wait edges and live ownership edges: a child
waiting for its own parent can deadlock even if the explicit wait edges alone
are acyclic. A parent may wait for already settled work. An identical repeat
cannot erase the started-attempt limit or grant a new paid model attempt.

Resolution records exact dependency admissions, revisions, terminal statuses
and JSON results with the parent transition. A cold parent consumes that known
selection; a newer follow-up, matching text or another journal is not the same
dependency. Cancelling a waiting parent propagates intent through its
owned subtree; it does not cancel unrelated dependencies. Reading readiness
starts no handler or recovery operation.

## Is cancelled work really settled?

The existing cancellation record fences a task checkpoint; it does not prove
that its invocation ended. Dependency collection therefore needs an invocation
end receipt as well, for the phase that the cancellation cut off. An earlier
phase needs none: the checkpoint it saved shows that it returned, and a host's
recovery that its owner was stopped. So a task that sleeps between two phases is
settled once it is cancelled, also when its phase ran before the journal held
its first wait and such receipts. A live cancelled worker keeps capacity and can
hold its owner's finish. A cold missing invocation stays unresolved until the
host stops and joins its owner, then records that exact claim as joined.

Known worker completion and explicit stopped-owner reconciliation are distinct
receipt sources. Neither settles an uncertain token reservation or authorizes a
model/tool retry. Current and original replay consent and attempt limits retain
their existing meaning. Storage failures propagate rather than becoming a new
successful dependency result.

`invocation_end(task, claim)` passively reads the checked end receipt, and
`unfinished(task)` lists the claims that may still run: no receipt, and nothing
after them but a cancellation. If a cancelled worker finishes but that write
fails, the scheduler can still retain its error and finished reservation.
`wake().recovery` lists that exact reservation until explicit stopped-owner
reconciliation records the missing join. A phase that was cancelled while it ran
in a version-one journal, which holds no end receipts, needs the same join.
Inspection neither invents an end receipt nor starts a retry.

## Run two real child inputs on one worker

```bash
uv run python -m examples.46_dependency_waits
```

```text
parent checkpoints: waiting, waiting, waiting, completed
reserved slots after each phase: 0, 0, 0, 0
distinct accepted child inputs: 2
physical model requests: 2
shared spent: 14
answers: 42 samples; 42 samples
```

The [example](../../examples/46_dependency_waits.py) uses real `ChildJournal`,
`ModelJournal(runtime_control=True)`, response and token journals, with scripted
offline replies. The parent phase admits each child before returning
`Wait('collect', {}, ('left', 'right'))`. Its next invocation reads the committed
selection from `wait_record('parent')['receipt']`.

| Public boundary | Contract |
| --- | --- |
| `submit(..., owner=parent_id)` | Save an immutable parent edge with the new admitted task; duplicates retain it |
| `Wait(phase, state, on, policy='allSettled')` | Save the ordered dependency set with the next checkpoint; return without a worker |
| `Complete(result)` / `Failed(result)` | Decide a JSON outcome; hold it as `completing` while owned work remains; a decided failure cancels live owned work |
| `owned_children`, `wait_record`, `settled`, `dependency_advice`, `invocation_end`, `unfinished` | Passive checked reads; no dispatch, migration or owner recovery |
| `reconcile_dependencies()` | Publish settled selections and finalize drained held outcomes atomically in the phase journal; run no handler |
| `PhaseScheduler.poll()` | Reconcile these journal decisions, then reserve capacity for exact eligible checkpoints |
| `ChildTask.admit/run` | Bind and check the original accepted child input and current component identities; collect its known result without activating later follow-ups |

`ChildTask` is a host-installed bridge in the extension layer. Its configuration
binds the child, model and response journals, paths, target and policy
version. A partial archive, replaced service or missing promised input is
refused before paid dispatch. Phase replay does not recover an active child
input: explicitly stop/join and reconcile the child/model journals first.
Unknown usage stays unknown. A failure receipt from an input is a known phase
failure; it does not prove external effects stopped.

The first owner, wait or known `Failed` outcome atomically upgrades the phase
journal to version two. Earlier ordinary version-one records retain their
snapshot shape. Older readers reject the new store. Keep a consistent SQLite
archive, including its original metadata; restoring an old version marker over
graph records is refused. Digests bind stored records and detect mismatches;
they do not authenticate an archive against its administrator.

## Read the upstream contract without claiming parity

Pi was observed at
[`d57c2d2`](https://github.com/earendil-works/pi/tree/d57c2d21916eaad1158031526ac6ec860eae5f14)
on 2026-11-04. Its
[durable specification, section 5.5](https://github.com/earendil-works/pi/blob/d57c2d21916eaad1158031526ac6ec860eae5f14/packages/durable/docs/spec.md#55-structured-concurrency)
was fetched at that exact commit and is byte-identical to the earlier scoped
`4bb837c` specification. It defines parked waits, immutable owner edges,
completing outcomes, owner-aware cycle checks and all-settled versus owned
fail-fast joins. The implementation and upstream TypeScript tests have not yet
been audited for this new feature; broader source pins remain unchanged.

DSH's [team contract](https://github.com/deepseek-ai/deepseek-harness/blob/fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159/docs/subsystems/agent-team.md)
at the observed `fcc0ad4` keeps a revisioned shared DAG independent of messages:
task changes do not wake an inbox or start an idle agent. Its
[subagent contract](https://github.com/deepseek-ai/deepseek-harness/blob/fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159/docs/subsystems/subagent.md)
separately binds exact activations, resource cleanup, durable child identity and
cold continuation. A DAG edge is not an activation or a publication receipt.

## What has been verified?

[Process tests](../../tests/test_dependency_process.py) use eight
`os._exit` boundaries: before/after the wait checkpoint, after paid child output,
after child settlement, after parent selection, after parent completion, after
holding a result and after its finalization. Fresh processes reinstall services,
explicitly reconcile stopped owners and finish with two distinct inputs, two
physical model calls and 14 fixture tokens. Reopening again preserves the exact
selection without another handler or paid call. Held results can finalize
without reinstalling the parent definition.

[Phase tests](../../tests/test_dependency_waits.py) cover ownership/wait cycles,
fail-fast authority, cancellation while a real thread remains live, phases that
ran before the first wait, immutable outcomes, partial archives, exact join
identities and attempt limits.
[Bridge tests](../../tests/test_task_children.py) separate phase recovery from
child/model recovery and prove that a later follow-up stays queued. These checks make no live performance or model
quality claim, and do not prove cross-host or full ownership-graph restoration.
