# Durable children: admission, activations and delivery

An enclosing [swarm dispatcher](swarm-dispatch.md) can call
`activate(child, expected_input=id)` to bind work to its original queued input;
it returns blocked if a later follow-up is now at the head. During recovery,
`allow_replay=False` still collects a saved answer but leaves a lost activation
uncertain. This lets an enclosing task veto replay even when the child itself
permits it. Defaults preserve direct ChildJournal use.

A background thread is gone after a restart. Which parts of its task should
remain? Separate the child's identity and conversation, each accepted input,
the attempts to execute it, and the outcome sent back to its parent.

![Child admission, ordered inputs, execution and durable parent delivery](../assets/durable-children.svg)

[Open the full-size SVG](../assets/durable-children.svg).

The [journal](../../agent/ext/scheduling/children.py) lives in the extension layer. It uses
[DurableSession](durable.md) for each child's conversation and tool checkpoints.
The host owns its bounded executor, cancellation events and current run options;
the journal owns admission, input order, revisioned outcomes and parent delivery.

For nested local agents, the [owned tree composition](child-tree.md) adds
explicit ancestry, a single activation pool and per-input reply destinations.
This journal still owns one creator's direct children; opening it alone does
not grant descendant authority or start a tree scheduler.

## Does an accepted task mean its worker has started?

No. `admit(request_id, agent, task)` commits membership and the first queued input
before any dispatch. The same request id and content returns the same child;
conflicting reuse is refused. A new id can still describe duplicate work.
Admission ids are not external service idempotency keys.

The optional host `child_id=` accepts an identity already reserved by an earlier
catalog intent. Duplicate admission checks it as well as task and definition.
An `inbox_factory(session)` on activation binds a per-run inbox to that exact
durable recipient; it replaces the Agent's configured inbox and cannot be
combined with an explicit `inbox` option. The tree composes the configured inbox
inside its own factory. `history(child)` reads an existing complete conversation
or returns `None` before its file exists, without creating or executing one.
If outcome storage fails after the Agent ran, the error carries that
Run; a later answer-only recovery still leaves missing metrics unknown.

`ChildDefinition(name, description, agent, version=1, replay_safe=False,
replay_safe_tools=...)` supplies host configuration again on reopen. Bump its
version when stored work would mean something different. Missing or mismatched
definitions leave historical children discoverable but block execution. The
journal is bound to one host-supplied parent; model tools cannot choose that
parent or a reconciliation actor. Protect its database and sibling `.children`
directory together; each child has its own conversation file.

Opening and enumeration never dispatch or recover work. `activate(child,
**options)` runs at most one queued input in its caller's thread, after a durable
running claim. Use a bounded executor for overlap; a second connection cannot
start another input of the same child while it is active.

```python
from concurrent.futures import ThreadPoolExecutor
from agent.ext.scheduling.children import ChildDefinition, ChildJournal

# reader and current_context are application-owned runtime configuration.
journal = ChildJournal("children.sqlite", [
    ChildDefinition("reader", "Read source material", reader),
], parent="supervisor")
child = journal.admit("research-42", "reader", "Read source A and report evidence.")
with ThreadPoolExecutor(max_workers=2) as pool:
    future = pool.submit(journal.activate, child["id"], context=current_context)
    record = future.result()
```

Run [the complete offline example](../../examples/32_durable_children.py):

```bash
uv run python -m examples.32_durable_children
```

```text
admitted before dispatch: queued
accepted inputs: 2
first answers: 5, 5
reopened ready: 1
follow-up answer: 8
parent notices: 3
after parent save: 0
known outcomes: completed, completed
```

It uses two worker threads, real tool results and `ScriptedClient`. It tests
the harness, not live-model quality.

## What happens to a follow-up sent during execution?

`send(child, request_id, task)` commits it once into that child's ordered input
queue. It does not splice a message into active generation or a tool batch.
An active, failed, paused, interrupted or uncertain earlier input blocks later
work. After known completion, the next input becomes ready. Its conversation
includes earlier answers, so the example's follow-up adds 3 to the saved 5.

The host dispatches `ready()` work after futures settle and after reopen.
There is no automatic queue pump. Duplicate concurrent dispatches are harmless
but can return `blocked`; they do not guarantee a future activation without a
later scheduling pass.

`tools(dispatch, stop=...)` exposes `spawn_agent(agent, task, request_id)`,
`send_agent(id, task, request_id)`, `check_agent(id)` and `cancel_agent(id)`.
Admission precedes `dispatch(id)`; if it raises, retrying the same request id
finds the accepted child. Status reads do not start or wait for work. Recovery,
reconciliation and approval resolution remain host APIs, absent from tools.

For parent identity inheritance, capture `contextvars.copy_context()` for the
executor and pass `context=run_context()` to `activate`. Reopen supplies current
credentials and context again. Shared tools and clients must support concurrency.

For durable trace parentage, use the [trace journal admission wrappers](tracing.md).
`admit` and `send` accept `before_admit`, a host metadata callback run only for a
new input under the admission lock. Failure prevents insertion; a separate trace
commit may leave an orphan intent. The callback must not dispatch work. Duplicates
skip it, so later instrumentation cannot invent a historical caller. `activate`
accepts `expected_input`; a changed queued head returns blocked before dispatch.
Trace identities never replace current application identity, guards or approvals.

## The process died. Is the outcome known, or just the attempt?

| Evidence | Host action after stopping the old invocation |
| --- | --- |
| Queued input | Dispatch explicitly; nothing has claimed it |
| Captured completed, failed or paused outcome | Read its record; reopening never silently reruns it |
| Active attempt with a committed conversation answer | Recover the answer without another request |
| Active attempt without an answer, originally and currently replay-safe | Recover to queued, within the attempt limit |
| Active attempt without both replay grants | Retain uncertainty and inspect external state |

`recover(child, revision, actor=..., reason=...)` requires a current active or
uncertain revision and never dispatches a worker. It reads the explicit
`DurableSession.submission(request_id)` record rather than identifying history
by message text. A committed answer survives the gap before the activation
outcome/outbox commit. Its recovered `turns`, `usage`, `models` and `compaction_usage`
remain **unknown** (`None`), not zero. Ordinary outcomes copy those fields from
the activation's `Run`, including failed responses and partial usage.

No field of the record says what a child's [done check](verification.md) ruled on
the answer, and `check_agent` and the parent's notice give the answer alone. When
an answer was kept although the check did not pass it, its mark, the notice
stored before it, is in the record's `messages`.

`inputs(child)` shows current input state. `outcomes(child)` retains every
captured activation, including failures before a later retry, with its attempt,
activation revision and immutable outbox id. `events(child)` records transitions.
The activation revision identifies its `started` event. A recovered
answer also records the revision reconciled by the host, which can be a later
cancellation revision rather than the original claim.

Automatic replay needs original admission consent and current matching-version
consent. Dispatch rechecks it, so revocation after recovery blocks a queued
retry. `max_attempts`, default 3, bounds started activations per input, including
crashes, failed runs and approval pauses. Reopen cannot reset it; a lower
configured limit applies before dispatch. Configure a suitable cap for repeated
interactive approvals.

After reconciliation, `retry(child, revision, actor=..., reason=...)` authorizes
one replay of a failed, paused, interrupted or uncertain input. This host grant
can override activation consent, but not the attempt limit or the tool journal's
independent original/current replay policy. Saved results are reused; an unknown
unsafe tool effect remains `Interrupted` feedback. A model can still propose
semantic duplicates; backend idempotency or reconciliation remains necessary.

Cancellation closes admission, cancels queued inputs and fences active outcomes
as uncertain. `stop(id)` must separately signal the worker's cancel event and
the host must join it. A revision fence cannot stop an old socket, tool or
conversation write. Use one coordinating host and stop old invocations before
recovery; late-outcome tests demonstrate journal fencing only.
After joining a cancelled invocation, recovery can collect a late answer already
committed in the conversation. It preserves closed admission and cancellation,
does not dispatch work, and keeps missing usage unknown. An uncertain revision
without a saved answer stays uncertain; automatic safe requeue applies only to
an interrupted active attempt.

Approval-required calls use the child's persistent exact-call approval journal
and pause before the handler runs. Read `approvals(child)`, call
`resolve_approval(child, approval_id, approved, actor=...)`, then explicitly retry
the paused input. No thread waits for a person, and no model prose grants approval.

## Can a result disappear between notification and parent save?

Outcome and parent outbox insertion commit atomically. Connect
`Agent(inbox=journal.inbox(parent_session))` to the **same durable Session** used
by that parent's runs. Each notice carries `child_event` metadata identifying
its journal and outbox id. Its role is `notice`; model text cannot acknowledge
it. The model receives a bounded report; full outcomes remain in protected storage.

Reading the outbox does not acknowledge it. On a later drain, only ids already
present in the parent's stored history are acknowledged. A failed parent save
leaves a notice available. A crash after save but before ack finds that id after
restart and does not append another copy. Identity is never inferred from text.
Run the parent serially and use a Session that commits `add_items`, such as
`SQLiteSession`; unsaved in-memory history is insufficient delivery evidence.

Attaching a SQLite save to ordinary `Subagents.on_finish` cannot provide this
contract: ordinary subagents publish in-memory state first and suppress display
callback failures. Durable outcome storage must be a commit boundary.

## Scope and evidence

An activation owns one accepted input. An `inputs` callback selects request-time
steering; its idle selector is left untouched. Admit a question after the final
answer with `send(child, request_id, prompt)`. Its separate input id keeps the
saved conversation answer, outcome and eventual reply attached to that question.
Ordinary Agent runs retain their inline steering/follow-up contract.

The membership/activation separation is informed by the pinned
[DSH subagent contract](https://github.com/deepseek-ai/deepseek-harness/blob/8bd073392eef6f54e921a093b95076248eb08cbb/docs/subsystems/subagent.md).
This is a host-driven Python journal, without DSH's manager, tree-wide messaging,
presets or external execution backends.

[Public tests](../../tests/test_child_journal.py) cover real process loss,
external-effect uncertainty, committed-answer recovery, parallel children,
same-child contention, ordered follow-ups, parent save failure, save-before-ack
restart, exact approvals, consent revocation, bounded reconciliation, stale
outcome fencing, atomic storage failure and a parent dispatching through tools.

The [model-step journal](model-steps.md) associates retained output with
accepted inputs. Its opt-in [context checkpoints](context-recovery.md) preserve
foreground prefix/fallback decisions and the input's turn budget. The separate
[request journal](request-evidence.md) reconstructs frozen wire bodies.
The [owned tree](child-tree.md) composes descendant ancestry and branch-bound
reply ownership with this direct-child journal, and
[durable summary jobs](compaction-jobs.md) run background summaries as child
inputs. Cross-host leases, arbitrary hook state and migrations have no
contract here. A
client can use a shared budget observer; child recovery never resolves unknown
receipts or recreates a Python thread.
