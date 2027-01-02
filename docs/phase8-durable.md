# Durable execution

A process can die in the middle of a call: after the tool has changed the world
and before its result is saved. A [session](phase4-context.md) saves a batch
once it is whole, so it then holds nothing of the call. The run journal saves
the call before it runs, so the next process can tell that it may already have
run.

## Run it

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.16_durable
```

This offline example records order 41, which pays for Ada's July trip. Its
first process dies with `os._exit(17)` right after the order is written, and a
new process opens the run's file again. The order system is a toy: a SQLite file
of its own that keeps each order under its operation ID. The example's code and
answers call it the backend. No network message or real order is sent.

```text
unsafe recovery: Interrupted; inspect the backend. effects=1; attempts=1
safe recovery: Recorded order #41. effects=1; attempts=2
duplicate submission: inputs=1; no new execution
```

The lesson follows **one interrupted write** across two processes, the Session, the run journal and the order
system. Its recovery table also covers a call that never started and a result that was already saved.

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
from agent.ext.long_running.durable import DurableSession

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

`completed` means answered. When a [done check](phase28-done-check.md), the
application's own check of a final answer, did not pass the answer that was
kept, the admission also has a `check`: `unverified` or `could_not_run`. There
is none after a pass, without a check, or with one that only observes. Pass a
`done_check` that is not the agent's own to `resume()` again.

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
   history transaction; one that a check sends back leaves the input pending.
   `Run.messages` extends only after storage succeeds.

A partial batch lives only in the journal. `get_items()` always returns complete
conversation batches. Ctrl+C preserves already checked results, including a result
whose per-call commit just finished, and records cancellation feedback for the
remaining calls under the ordinary loop contract.

## Recovery decisions

| Stored knowledge | Action |
| --- | --- |
| A checked result exists | Reuse it without calling the handler or repeating its filter |
| No attempt was saved | Run the first attempt with current guards and approval |
| An attempt has no result, and its tool is marked safe to repeat (`replay_safe`) | Repeat the original call within the attempt budget |
| An attempt has no result, and its tool is not marked safe | Return `Interrupted`, explaining that the effect is unknown |
| Attempt budget exhausted | Return `RestartLimit`; look in the order system before deciding |

The tool must have been marked both when the call was saved and now: marking it
after a crash does not let that call run again, and taking the mark away stops
one that could. `max_attempts=3` bounds the attempts admitted,
including ones cut off by a process's death or stopped at policy checks.

A resumed batch prepares its dispatch afresh through `before_request`, keeps
only the current tools that were also offered originally, and stops if an
offered definition changed. New attempts then use the current `before_tool`
guards, approval and run context. This preparation is not itself a model
request.

In delivery terms, a tool not marked safe to repeat runs **at most once**: after a
crash its effect happened once or not at all, and the model is told it is
unknown. A tool marked safe runs **at least once**, within `max_attempts`: it may
run twice, so repeating it must be harmless. Exactly once is the order system's
to give, with an operation ID it records together with the order.

This is not [Temporal](https://docs.temporal.io/workflow-execution)-style replay.
Temporal starts a workflow's code again from the beginning and replays it against
its event history, reusing each recorded activity result; that is why workflow
code must be deterministic, and why a model call belongs in an activity. Here no
code is re-run: the conversation and the tool journal are the saved state, and a
restart continues the loop from them. Temporal retries activities by default, so
they, like the tools marked safe to repeat here, run at least once.

Codex does a third thing when its background server is shut down and started
again, for an update, say. Version 0.180.0
[closes the interrupted turn](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/app-server/src/request_processors/daemon_continuation.rs)
in the saved history and tries once to start a new one, which is told: "The
server restarted and interrupted the previous turn. Continue the unfinished work
from the saved conversation. Check the current state before repeating actions
that may already have completed." It replays no call; the model has to find out
what an interrupted one did. Nothing starts when the permissions or the
environment are no longer the ones saved. The list of running work is written
during the shutdown, so after a crash there is none, and nothing starts.

OpenAI's [guide to persistent reasoning](https://developers.openai.com/api/docs/guides/persistent-reasoning#manage-a-deadline-across-requests)
gives an application whose function changes an external system the order this
journal keeps for every call:
"Before running the function, record the operation and its `call_id` in durable
storage. Save the result there when the function completes."

The original validated response is reused, its replay fields included; recovery
does not ask the model to generate those calls again. Each resume has a new
budget of model requests, while the rounds of a
[done check](phase28-done-check.md#a-stop-a-cancel-and-a-restart) go on from
the stored conversation. This journal does not save the usage and model
counters of an earlier process's `Run`. An incomplete model request can be
repeated from the stored conversation, but generation attempts and their
partial streams are not durable tasks here.

## Three different identities

- `request_id`, the ID the app gives a message, deduplicates the input's
  **admission**: the example submits the same message twice, and it runs once.
- Batch id plus call id locate the same **journal task**, even if another response
  reuses a provider call id.
- An `operation_id` that the order system enforces can deduplicate the
  **external effect**.

A local intent, memo or checkpoint does not make a remote operation atomic. A
crash before the effect can leave the same journal state as a crash after it.
Writing a local "done" flag before the effect can skip work that never happened;
writing it after the effect can repeat work that did happen. Backend idempotency
must commit its key and effect atomically; otherwise reconcile external state.
A model can still propose a new call later, so recovery policy alone does not
prevent semantic duplicates.

## Journals built on this session

Each section below answers one more question about long-running work with a
journal of its own, built on `DurableSession` or beside it. Each has a reference
page with the full contract, and an offline example.

### Steer a task without splitting a tool batch

“Keep this answer brief” should change the current task; “Summarize the final
result” should wait for it. A background notice cannot tell the two apart.

The [input journal](reference/interactive-inputs.md) saves both kinds of input
before it hands either to the loop. A steering input joins before an ordinary
request; a follow-up joins after a final answer that no check sent back, and
steering that waits goes first. A typed entry in the stored history confirms
each selection, so a failed save, or a restart after the save and before the
acknowledgment, cannot drop an input or deliver it twice. The tool batch in
progress is always saved whole first.

Run:

```bash
uv run python -m examples.38_interactive_inputs
```

The journal keeps a `DurableSession` conversation of its own. One activation
has one request cap for all its inputs; work past it stays queued. Cancelling
stops the activation without clearing the queue. After a process is lost, the
host recovers the exact activation epoch explicitly. Reopening supplies the
current tool policy, approval, context and shared model allowance again.

### Keep who created, ran and asked for the work

A reviewer can go idle while its checker is still queued, and which of them
created which should survive that. If root branch A asked for a report,
switching to branch B should leave that report assigned to A; a later request
from B gets a destination of its own.

The [child tree](reference/child-tree.md) adds these rules on top of the public
ChildJournal and BranchJournal interfaces. Saved slots bound the activations of
the whole tree of descendants together. Each input's reply destination is fixed
before the child journal admits it, and exact receipts confirm each delivery,
so none is lost or made twice. Cancelling closes admission for the descendants and takes
away their authority to act, but keeps their slots held until the host stops
and reconciles the old owners.

Run:

```bash
uv run python -m examples.39_child_tree
```

The example sees at most one shared slot in use, five scripted model requests
and one real fixture read. It reuses the checker's evidence when B later asks
the reviewer to continue. It measures no live model quality or speedup.

### Can a task sleep without keeping a process alive?

The separate [phase journal](reference/task-phases.md) adds `Workflow`,
`Continue`, `Complete` and `DurableTasks`. A phase saves a JSON checkpoint, and
optionally a wall-clock deadline, then returns. When it is due, a later process
calls `advance`; no sleeping thread or Python stack has to survive the wait.

![Phase checkpoints, a process-free sleep and recovery decisions](assets/task-phases.svg)

Run `uv run python -m examples.31_task_phases` for an offline calculation by an
agent that saves its answer, sleeps and completes after the journal is
reopened. A crash between the answer in the conversation and the phase's
checkpoint reuses the answer already admitted, without another request. A
missing or changed definition blocks execution.

An interrupted phase runs again only when the host recovers it explicitly, with
replay consent given at admission and still given now, and an attempt left
under the limit. Other effects stay uncertain until the host reconciles them.
This adds bounded continuation of phases alongside the tool journal; durable
ownership of children and rebuilding model attempts are separate work.

[Persistent child admission and outcomes](reference/children.md) combine this
session with a journal of children and their inputs, and a parent outbox.
`submission(request_id)` reads a completed input, its `check` included, without
admitting or running anything. Owned trees of descendants and rebuilding failed
model attempts are handled apart from it.

### The model answered, then history storage failed

[Response capture and offline replay](reference/response-records.md) covers the
model's side: complete JSON bodies and SSE lines are saved before the
conversation is. [Example 40](../examples/40_response_records.py) makes a real
SQLite write fail and uses `Agent.resume` to save the known answer without
another model call. Partial output stays uncertain; recovery by the host
neither authorizes tools nor settles unknown usage.

### Which response should a cold activation use?

The [model-step journal](reference/model-steps.md) ties each physical response
receipt to the child input it answered, the actual Session, the point in the
complete history it continued, and whether it generated an answer or a summary.
After the host explicitly recovers a stopped worker, `activate_child` reuses
the matching known response by itself. A request that would now differ is
held. A missing response needs model retry consent, given at admission and
still given now, or an explicit, bounded reconciliation by the host.

```bash
uv run python -m examples.41_model_steps
```

This example runs a tool and gets its final model answer before a real SQLite
failure stops the model step from being saved. Recovery on a cold host saves
the answer with two model requests in all, one tool effect and no change in
physical spend. The tool checkpoint still owns partial batches and interrupted
effects, and the budget still owns uncertain usage. This continues an accepted
input durably; it does not restore an arbitrary stack, and the reference lists
what it does not rebuild of the scheduler and of context control.

### Which runtime decision was interrupted?

Turn on [foreground context checkpoints](reference/context-recovery.md) before
the input's first activation, with `ModelJournal(..., runtime_control=True)`.
They keep the choice between the prefix and the transcript fallback, the
reported size, the schemas and windows chosen, and the accepted input's
allowance of generation turns. A prepared request is checked before compaction
can move it to another point in the history, and new steering or inbox entries
wait until that prepared result is used.

`uv run python -m examples.42_context_recovery` reopens a known transcript after
the write of its logical step fails. Restoring this state neither settles an
unknown token reservation nor repeats a missing tool result that is unsafe to
repeat. The control reference tells logical turns, current `Run` metrics and
physical model attempts apart, and describes the version-two model store.

### Can a background summary outlive its Future?

[Durable summary jobs](reference/compaction-jobs.md) fix, before scheduling, the
source's identity, its complete history, the plan, and the prepared prefix and
transcript requests. The worker owns a child input of its own. The foreground
Session stays on its coordinating thread, and complete batches added later stay
in the tail the published marker keeps. The source saves the marker and its
receipt together, while the job's completion checkpoint can be recovered on its
own.

Run `uv run python -m examples.44_compaction_jobs`. A foreground answer finishes
while the background prefix request runs. After the prefix request is refused,
the transcript fixed earlier yields a useful summary; then a real SQLite
failure loses the task's completion after publication. Recovery keeps one
marker and makes no further model call. Unknown paid output stays held, and
cancellation cannot erase a decision about the source that is already saved.

These are explicit background jobs. The optional
[automatic adapter](reference/automatic-durable-summaries.md) supplies
`Agent(summary_driver=DurableSummaries(jobs), compact_while_running=True)`. Run
`uv run python -m examples.45_automatic_summaries` to let the real thresholds
admit and collect a job while foreground work goes on. With model control,
version-two checkpoints keep the handle bound to the source and the original
turn budget; they never replace a prepared generation or an unfinished tool
batch with a summary.

On a cold host, `CompactionJobs.jobs()` finds the checked admissions and their
progress, current or final, without dispatching any ready job. Select the actual
source's identity before recovering or applying work explicitly.

New summary jobs can keep a prefix model that a hook selected apart from the
configured transcript model. The frozen body of each stage decides the actual
child Agent's model; reopening does not route either stage to the other model.
Admissions from version one, with a single model, keep their earlier meaning.

### Does a sleeping phase need a sleeping worker?

The [phase scheduler](reference/phase-scheduler.md) saves worker reservations,
dispatches exact checkpoints on a bounded local pool and reports the wakeups it
has saved. A sleeping phase releases its worker once its checkpoint and receipt
are published. On restart, an active reservation stays held until its old owner
has stopped and been reconciled explicitly. A token the task side saves for each
invocation tells which running claim belongs to that reservation; the next
revision number alone cannot tell.

```bash
uv run python -m examples.43_phase_scheduler
```

This example loses a sleeping checkpoint after its child's answer is saved.
Recovery runs the phase again but reuses the child result already accepted, so
physical model dispatches stay at two. The injected clock later makes the
finishing phases due.

### Can the parent wait without holding the last worker?

Return `Wait(next_phase, state, dependencies)` instead of blocking inside the
handler. The [owned wait contract](reference/dependency-waits.md) saves the
checkpoint and the ordered set of dependencies in the phase journal.
`submit(owner=...)` binds the actual children when they are admitted. The next
poll the host makes picks up settled outcomes and makes the parent runnable;
inspecting the journal starts no work.

```bash
uv run python -m examples.46_dependency_waits
```

Two accepted child inputs share one worker and make two physical model
requests. The parent releases the worker while it waits, then collects the
saved answers. The `ChildTask` bridge keeps their original identities across a
phase's recovery; it cannot activate a newer follow-up or grant a model retry.
A task cancelled while its phase runs still needs the receipt that the
invocation ended, and a parent's decided result is held until the work it owns
settles. Eight real process exits test these contracts. Restoring the whole
graph of ownership across the mixed journals is separate work.

## Boundaries

For the larger task-phase, sleep/wake and child-ownership design documented by
Pi Durable, see the [pinned harness comparison](frontier-harnesses.md).
This chapter's tool checkpoint is one part of that design; it does not supply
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
  [phase journal](reference/task-phases.md) above. It does not continue an
  arbitrary Python stack, and has no queued inputs from several users, no forks,
  no migrations and no durable accounting of model retries. Comparing schemas
  cannot detect a handler whose meaning changed.
- Streaming text remains speculative display. Validated tool intents and checked
  results have commit boundaries; partial model text is not persisted as Pi's
  streaming transcript is.
- Stored arguments and results may contain sensitive content. Use the same
  conversation identity and completion filters, and protect its database.

[Durable approvals](phase13-approvals.md) adds exact-call persistent approvals to this session.
