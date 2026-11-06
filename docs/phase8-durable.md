# Phase 8: Durable execution

A worker can die after changing the world and before saving its result. Recover
from the knowledge actually committed, keeping the original tool intent separate
from complete conversation history.

## Run it

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.16_durable
```

This offline example starts subprocesses, exits a worker with `os._exit(17)`
after its external effect, and starts a new process over the same SQLite files.
A separate toy backend stores an order under a stable idempotency key. No network
message or real order is sent.

```text
unsafe recovery: Interrupted; inspect the backend. effects=1; attempts=1
safe recovery: Recorded order #41. effects=1; attempts=2
duplicate submission: inputs=1; no new execution
```

The scripted client demonstrates recovery policy, not a live model's ability to
reconcile an uncertain effect. The browser experiment models the same five
boundaries without killing a process: intent, attempt, effect, result, batch.

## The reference: Pi Durable

The design follows [Pi Durable's explanation](https://earendil.com/posts/pi-durable/)
and its [specification at c856eb0](https://github.com/earendil-works/pi/blob/c856eb0b6ecbe233ab830f3374e992639ceb1c06/packages/durable/docs/spec.md),
reviewed on 2026-11-02. The portable ideas we adopt are:

- Commit intent before dispatch and commit results before publishing them.
- Reuse a result already stored for the same durable call.
- Repeat an interrupted call only under an explicit replay-safe declaration.
- Deduplicate input admission with a stable request id.

Pi Durable implements these within a generic task state machine, with ownership,
child tasks, durable waits, conversations, documents and transcript views. This
chapter implements a smaller synchronous tool journal through the existing loop.
It is an original standard-library implementation, not a port of that scheduler.
See the [reference comparison](reference/durable.md#scope-of-the-adaptation).

## Connect the journal

```python
from agent.ext.durable import DurableSession

with DurableSession("work.sqlite", replay_safe=["record_order"]) as session:
    admitted = session.submit("job-41", "Record order #41.")
    if admitted["status"] == "pending":
        result = session.resume(agent, context=current_identity, approve=ask)
    else:
        print(admitted["answer"])
```

`submit()` atomically stores the user input and admission id. Reusing the id with
the same content returns that admission, including its answer after completion;
reusing it with different content raises `ValueError`. This version accepts one
unfinished input at a time. Opening the database executes nothing. Call `resume()`
explicitly to continue it, passing current identity and approval again.

`resume()` wires the session and its `ToolCheckpoint` into the ordinary `Agent`.
Use it rather than `Agent.run()` to retain submission deduplication and checkpoint
wiring. The application reconstructs the agent and trusted handlers after restart.
Configuration, credentials, callable objects and run context are not serialized.

## What commits when

1. The submitted input and its `request_id` are committed together.
2. After a usable model response, the complete assistant tool-call message and
   offered tool definitions enter the journal before call announcements.
3. Before a call reaches guards, approval and the handler, an attempt is committed.
   An attempt means execution *may* have started, not proof that an effect happened.
4. Each result passes normal `after_tool` filtering and is committed before the
   next call starts. Results already stored are immutable.
5. The assistant and all tool results enter conversation history in one transaction
   with checkpoint publication. A final answer settles admission in its own
   history transaction. `Run.messages` extends only after storage succeeds.

A partial batch lives only in the journal. `get_items()` always returns complete
conversation batches. Ctrl+C preserves already checked results, including a result
whose per-call commit just finished, and records cancellation feedback for the
remaining calls under the ordinary loop contract.

## Change direction without splitting a tool batch

“Keep this answer brief” should affect the current task. “Summarize the final
result” should wait. A background notice cannot express that distinction.

The [input journal](reference/interactive-inputs.md) persists both kinds before
dispatch. Steering joins before an ordinary request; follow-up joins after a
valid final answer, with steering priority. A typed history receipt confirms
each selection. Failed saves and save-before-ack restarts cannot silently drop
or duplicate delivery. The full current tool batch always commits first.

Try the [input experiment](../book/learn/interactive-inputs.html), then run:

```bash
uv run python -m examples.38_interactive_inputs
```

The journal owns a separate DurableSession conversation. An activation shares
one request cap across inputs; exhausted later work stays queued. Cancellation
stops active execution without clearing that queue. Process loss requires
explicit recovery of the exact activation epoch. Reopen supplies current tool
policy, approval, context and shared model allowance again.

## Preserve who created, ran and requested the work

A reviewer can become idle while its checker is still queued. Their creation
relationship should survive. If root branch A asked for a report, switching to
B should keep that report assigned to A. A later request from B has its own
destination.

The [child tree](reference/child-tree.md) adds these contracts through public
ChildJournal and BranchJournal interfaces. Persistent slots bound activations
across the whole descendant tree. Input intents freeze reply ownership before
separate child admission; exact receipts close the delivery gap. Cancellation
fences descendant admission and invocation authority, retaining held capacity
until the host stops and reconciles the old owners.

Try [the ownership experiment](../book/learn/child-tree.html) or run:

```bash
uv run python -m examples.39_child_tree
```

The example observes one shared active slot, five scripted model requests and
one real fixture read. It reuses the checker's evidence when B later asks the
reviewer to continue. No live model quality or speedup is measured.

## Recovery decisions

| Stored knowledge | Action |
| --- | --- |
| A checked result exists | Reuse it without calling the handler or repeating its filter |
| No attempt was admitted | Run the first attempt with current guards and approval |
| An attempt has no result, and replay is safe | Repeat the original call within the attempt budget |
| An attempt has no result, and replay is unsafe | Return `Interrupted`, explaining that the effect is unknown |
| Attempt budget exhausted | Return `RestartLimit`; inspect the backend before deciding |

Safety must have been declared both when the intent was admitted and now. Adding
consent after an unsafe interruption does not authorize replay; removing consent
revokes it. `max_attempts=3` bounds attempt admissions, including ones cut off by
process death or stopped at policy checks. A resumed batch uses a fresh dispatch
preparation through `before_request`, intersects current tools with the original
offered set, and stops if an offered definition changed. New attempts then use
current `before_tool` guards, approval and run context. This preparation is not
itself a model request.

The original validated response is reused, including replay fields; recovery does
not ask the model to regenerate those calls. Each resume has a fresh model-request
budget. Previous process Run usage/model counters are not persisted by this
journal. An incomplete model request can be repeated from stored conversation,
but generation attempts and their partial streams are not durable tasks here.

## Three different identities

- `request_id` deduplicates the input's **admission**.
- Batch id plus call id locate the same **journal task**, even if another response
  reuses a provider call id.
- A backend-enforced `operation_id` can deduplicate the **external effect**.

A local intent, memo or checkpoint does not make a remote operation atomic. A
crash before the effect can leave the same journal state as a crash after it.
Writing a local "done" flag before the effect can skip work that never happened;
writing it after the effect can repeat work that did happen. Backend idempotency
must commit its key and effect atomically; otherwise reconcile external state.
A model can still propose a new call later, so recovery policy alone does not
prevent semantic duplicates.

## Boundaries

For the larger task-phase, sleep/wake and child-ownership design documented by
Pi Durable, see the [pinned harness comparison](frontier-harnesses.md).
This phase's tool checkpoint is one part of that design; it does not supply
a general persistent task scheduler.

- One owner and one conversation per dedicated database. There is no multi-worker
  lease, cross-process scheduling or concurrent-owner fencing.
- SQLite uses WAL and `synchronous=FULL`; crash tests cover process death. Durability
  still depends on the filesystem and storage. This is not replication.
- Storage errors stop the run. Stop that owner and reopen before continuing;
  do not blindly retry a tool after a journal write fails.
- Only ordinary synchronous tools participate. This does not make `AsyncTools`
  threads or `Subagents` durable; a receipt is not their eventual output.
- `DurableSession` does not own generic task phases or timers; use the separate
  [phase journal](reference/task-phases.md) below. No arbitrary Python-stack continuation,
  queued multi-user inputs, forks, migrations or durable
  model retry accounting. Schema equality cannot detect changed handler semantics.
- Streaming text remains speculative display. Validated tool intents and checked
  results have commit boundaries; partial model text is not persisted as Pi's
  streaming transcript is.
- Stored arguments and results may contain sensitive content. Use the same
  conversation identity and completion filters, and protect its database.

[Phase 13](phase13-approvals.md) adds exact-call persistent approvals to this session.

## Can a task sleep without keeping a process alive?

The separate [phase journal](reference/task-phases.md) adds `Workflow`,
`Continue`, `Complete` and `DurableTasks`. A phase commits a JSON checkpoint
and optional wall-clock deadline, then returns. A later process calls `advance`
when it is due; no sleeping thread or Python stack survives the interval.

![Phase checkpoints, a process-free sleep and recovery decisions](assets/task-phases.svg)

Run `uv run python -m examples.31_task_phases` for an offline agent calculation
that checkpoints its answer, sleeps and completes after reopening. A crash
between the conversation answer and phase checkpoint reuses the admitted answer
without another request. Missing or mismatched definitions block execution.
Interrupted phases require explicit host recovery, original and current replay
consent, and an attempt below the limit; other effects remain uncertain until
the host reconciles them. This adds bounded phase continuation alongside the
tool journal. Durable child ownership and model-attempt reconstruction remain
separate work.

[Persistent child admission and outcomes](reference/children.md) compose this
session with a child/input journal and parent outbox. `submission(request_id)`
reads a completed input without admitting or executing work. Owned descendant
trees and failed model-attempt reconstruction remain separate.

## The model answered, then history storage failed

[Response capture and offline replay](reference/response-records.md) adds the
model boundary: complete JSON bodies and SSE lines survive before conversation
publication. Example 40 uses an actual SQLite write failure and `Agent.resume`
to save a known answer without another model call. Partial output remains
uncertain; host recovery neither authorizes tools nor settles unknown usage.

## Which response should a cold activation use?

The [model-step journal](reference/model-steps.md) associates the accepted child
input, actual Session, complete-history point and generation/summary purpose
with its physical response receipts. After explicitly recovering a stopped
worker, `activate_child` reuses the matching known response automatically.
A different effective request holds; a missing response requires original/current
model retry consent or explicit bounded host reconciliation.

```bash
uv run python -m examples.41_model_steps
```

This example runs a tool and receives its final model answer before an actual
SQLite failure stops model-step publication. Cold recovery saves the answer with
two total model requests, one tool effect and unchanged physical spend. The
existing tool checkpoint still owns partial batches and interrupted effects;
the budget still owns uncertain usage. This is durable input continuation,
with explicit limits on scheduler and context-control reconstruction described
in the reference, rather than arbitrary stack restoration.

## Which runtime decision was interrupted?

Enable [foreground context checkpoints](reference/context-recovery.md) before
the input's first activation with `ModelJournal(..., runtime_control=True)`.
They preserve prefix/transcript fallback, reported size, selected schemas,
windows and the accepted input's generation-turn allowance. A prepared request
is validated before compaction can move it to another history point; new
steering/inbox entries wait until that prepared result is consumed.

`uv run python -m examples.42_context_recovery` demonstrates reopening a known
transcript after its logical-step write fails. Restoring this state neither
settles an unknown token reservation nor repeats an unsafe missing tool result.
The control reference distinguishes logical turns, current Run metrics and
physical model attempts, and describes the version-two model store.

Use the [recovery experiment](../book/learn/context-recovery.html) to trace the
same failure across the model/control transaction and the separate response,
history and accounting stores. Then change the current request or provider
window and predict why restoration holds without a fresh dispatch.

## Can a background summary outlive its Future?

[Durable summary jobs](reference/compaction-jobs.md) freeze source identity,
complete history, plan and prepared prefix/transcript requests before scheduling.
The worker owns a separate child input. The foreground Session stays on its
coordinating thread; later complete batches remain in the published marker's
retained tail. The source commits the marker and receipt together, while the
job's completion checkpoint remains independently recoverable.

Run `uv run python -m examples.44_compaction_jobs`. A foreground answer finishes
during the background prefix request. After prefix refusal, the frozen transcript
produces a useful summary; a real SQLite failure then loses task completion
after publication. Recovery keeps one marker and makes no additional model call.
Unknown paid output stays held, and cancellation cannot erase an already committed
source disposition. These are explicit background jobs. The optional
[automatic adapter](reference/automatic-durable-summaries.md) supplies
`Agent(summary_driver=DurableSummaries(jobs), compact_while_running=True)`.
Run `uv run python -m examples.45_automatic_summaries` to let the actual thresholds
admit and collect a job while foreground work continues. With model control,
version-two checkpoints retain the source-bound handle and original turn budget;
they never replace a prepared generation or unfinished tool batch with a summary.
The [automatic summary experiment](../book/learn/automatic-summaries.html)
lets you predict six conditions, then inspect 52 actual Agent/control/job
boundaries, including a lost foreground checkpoint and the atomic unhelpful
decision. Its exportable figure separates the foreground and summary owners.

Use the [background summary experiment](../book/learn/compaction-jobs.html) to
predict the continuation, then inspect its source/job/model owners. Its 40
records come from actual public offline journals and real SQLite failures.

On a cold host, `CompactionJobs.jobs()` discovers checked admissions and their
current or terminal progress without dispatching any ready job. Select the
actual source identity before explicitly recovering or applying work.

New summary jobs can retain a hook-selected prefix model separately from the
configured transcript model. The frozen stage body determines the actual child
Agent model; reopening does not route either stage to the other model. Original
version-one single-model admissions keep their prior interpretation.

## Does a sleeping phase need a sleeping worker?

The [phase scheduler](reference/phase-scheduler.md) persists worker reservations,
dispatches exact checkpoints on a bounded local pool and reports durable wakeups.
A sleeping phase releases its worker after checkpoint and receipt publication.
On restart, an active reservation stays held until its old owner has stopped and
been explicitly reconciled. A task-side invocation token identifies which running
claim actually belongs to that reservation; revision+1 alone is insufficient.

```bash
uv run python -m examples.43_phase_scheduler
```

This example loses a sleeping checkpoint after its child answer commits. Recovery
revisits the phase but reuses that accepted child result, so physical model
dispatches remain two. The injected clock later makes the finish phases eligible.
Open the [scheduler experiment](../book/learn/phase-scheduler.html) to inspect
eight conditions, actual worker liveness and the separate task/receipt stores.

## Can the parent wait without holding the last worker?

Return `Wait(next_phase, state, dependencies)` instead of blocking inside the
handler. The [owned wait contract](reference/dependency-waits.md) records the
checkpoint and ordered dependency set in the phase journal. `submit(owner=...)`
binds actual children at admission. The next explicit host poll selects settled
outcomes and makes the parent runnable; passive inspection starts no work.

```bash
uv run python -m examples.46_dependency_waits
```

Two actual accepted child inputs use one worker and two physical model requests.
The parent releases the worker while waiting, then collects the saved answers.
The `ChildTask` bridge retains their original identities across phase recovery;
it cannot activate a newer follow-up or grant a model retry. A cancelled task
still needs its invocation-end receipt, and a decided parent result is held
until owned work settles. Eight actual process-exit boundaries exercise these
contracts. Open the [dependency experiment](../book/learn/dependency-waits.html)
to inspect six conditions and 47 records, with exportable owner/wait/capacity
figures. Full mixed-journal ownership-graph restoration remains separate work.
