# Durable tool journal

The [phase guide](../phase8-durable.md) explains failure windows and recovery.
[durable.py](../../agent/ext/long_running/durable.py) owns SQLite state. The
[loop](../../agent/loop.py) knows only the downward `ToolCheckpoint` protocol.

## API

`DurableSession(path, replay_safe=(), max_attempts=3)` implements `Session` and
`ToolCheckpoint` for one process owner and one conversation per dedicated file.

| Interface | Contract |
| --- | --- |
| `submit(request_id, prompt)` | Atomically admit once; return `request_id`, `status`, normalized text `answer`, and `check` as `submission` does |
| `resume(agent, **options)` | Rebuild current policy and continue through the existing loop; provide context/approval again |
| `get_items()` | Complete stored conversation batches, preserving raw provider messages |
| `tasks` | Journal snapshots: batch/call identity, tool, original replay consent, attempts, checked result |
| `pending()` | Unpublished assistant intent and original offered definitions; reads only |
| `begin(message, tools)` | Store intent and original replay consent before dispatch announcements |
| `claim(call)` | Reuse stored result, return interruption feedback, or durably admit an attempt |
| `record(call, message)` | Persist a checked result; replacement with a different result is rejected |
| `saved(call)` | Read a result without admitting work, including during cancellation settlement |
| `add_items(batch)` | Atomically publish whole history and retire its matching pending checkpoint |
| `pop_item()`, `clear()` | Refuse independent deletion of durable history; use a new conversation database |
| `submission(request_id)` | Read a stored prompt, status and answer without admission or execution, with `check`, `"unverified"` or `"could_not_run"`, when the application's [done check](verification.md) did not pass the answer; unknown ids return `None` |
| `close()` | Close the owner connection; no implicit execution or task draining |

Any thread may use the session, one run at a time. A reviewer's
[`resolve()`](approvals.md) may come from another thread than the run's: the
journal's transactions take turns.

No function, credential or run context is stored. Reinstall trusted handlers with
compatible definitions; changing a pending definition stops recovery. Handlers
need application-managed compatibility if their semantics change without a schema
change. Cached output was already filtered; new attempts use current hooks and
approval. A submission id is not the backend's idempotency key.

## Storage boundaries

The versioned database separates `durable_inputs`, `durable_marks`,
`durable_batches`, `durable_calls` and `durable_messages`. Call ids are local to a
batch. A batch can remain unpublished while some results are already saved.
Conversation readers never observe its partial assistant/tool protocol.
Publication and input final settlement occur in the same transactions as their
respective history writes.

An input stays `pending` until an answer stands; one that the output schema or the
done check sends back does not settle it. `completed` then says that the input was
answered, whatever the check found about the answer. When the check did not pass
it, the same transaction writes the ruling's status to `durable_marks`, where
`submission` reads `check`. An answer that passed, that was only observed or that
nothing checked has no `check`.

With a checkpoint, the loop calls `on_messages` before extending `Run.messages`
or emitting a checked result. A storage error therefore cannot publish an
uncommitted success in the run record; the journal keeps the result for recovery. Network model text can already have streamed; it remains speculative.
Cancellation settlement reads saved results before manufacturing unfinished-call
feedback, and cannot replace a saved success with `Interrupted`.

## Scope of the adaptation

Reference reviewed on 2026-11-02:
[Pi Durable specification, c856eb0](https://github.com/earendil-works/pi/blob/c856eb0b6ecbe233ab830f3374e992639ceb1c06/packages/durable/docs/spec.md),
[recovery example](https://github.com/earendil-works/pi/blob/c856eb0b6ecbe233ab830f3374e992639ceb1c06/packages/durable/test/examples/12-recovery.ts).

| Principle | This cookbook |
| --- | --- |
| Intent before effect; checked result before publication | Tool journal plus whole-batch history transaction |
| Explicit safe replay | Original and current trusted name sets, with bounded attempts |
| Stable input request id | Deduplicated admission and final answer lookup |
| Generic phase checkpoints and sleeps | Separate [phase journal](task-phases.md); explicit host advance and recovery |
| Ownership graph | Separate [child journal](children.md), [child tree](child-tree.md) and [dependency waits](dependency-waits.md); this journal restores no thread or child task |
| Durable model attempts and streaming transcript | Separate [response journal](response-records.md) and [model-step journal](model-steps.md); this journal keeps partial generation speculative |
| Forks, watches, documents and migrations | Context forks in the separate [branch journal](branches.md); no watches, documents or schema migrations |

A memo marking intent before an external action provides no proof the action
happened. The browser and subprocess examples deliberately keep the journal and
backend transactions separate and show both sides of that gap.

The separate [child journal](children.md) persists membership, follow-up admission,
activation outcomes and a parent outbox. It uses one `DurableSession` per child
and looks up final answers with `submission`; the journals have separate
transactions. It does not restore live threads. The [child tree](child-tree.md)
composes child journals into persistent descendant ownership.

## Verification

[Tests](../../tests/test_durable.py) kill real subprocesses after intent,
attempt, effect, result, batch and final-answer commits. They cover reopening
without execution, original/current replay consent, crash-loop limits,
deduplicated admission, backend idempotency, current policy, result redaction,
multipart answers, cancellation and immutable results. Existing synchronous and
streaming loop tests preserve the base runtime contract.


## Persistent approval extension

[Durable approvals](../phase13-approvals.md) adds `approve(call)`, `pending_approvals` and
`resolve(id, approved, actor)`. Pending requests and release of the not-started
attempt commit atomically. Resolution is trusted host input; it is not a tool.
Cancellation/publication retires requests, stale or changed calls cannot reuse
approval, and rejection is enforced even if the current predicate is removed.
A call made through tool search's `call_tool`, in a batch that was offered the
definition `CALL_TOOL` of [skills.py](../../agent/ext/scale/skills.py), is journaled
as the model made it and approved as the call of the tool it names, with the
same id; `replay_safe` and `tasks` use the name of that tool. A tool of one's own
named `call_tool`, offered without tool search, is journaled as itself, so what
it names does not make it safe to repeat. Replay consent journaled under another
tool's name, as an older journal may hold it, is not used for this tool.
