# Durable approvals reference

The [phase guide](../phase13-approvals.md) develops the learning question.

## Interface and state

DurableSession.approve is a run approval callback that persists exact-call requests and raises Paused. pending_approvals lists only still-actionable requests. resolve(id, approved, actor) is trusted host input, not a model tool. Resume reconstructs current policy and the original checkpoint.

### Pause is durable state

The approval request and release of the not-yet-executed attempt share a SQLite transaction. A reopened process pauses again without spending the attempt budget. The attempt is counted before guards and approval run, so a process that dies between the two leaves no request: on restart the call is settled as `Interrupted`, unless its tool is replay-safe, and it never runs unapproved.

### Resolution belongs to the host

A trusted application calls resolve(id, approved, actor). It is not an agent tool. Conflicting decisions are rejected and reviewer identity is retained.

### Keep policy current

After approval, current guards still apply. Rejection is enforced by the journal, which every `Agent` run with this session uses as its checkpoint, whether started by `session.resume()` or `agent.resume()`; changed arguments do not reuse approval, and cancellation retires pending requests.

## API

| Call | Contract |
| --- | --- |
| `session.resume(agent, approve=session.approve, ...)` | Continues the admitted input with this session as checkpoint. Raises `Paused` while a decision is pending. `agent.resume(session)` uses the same journal. |
| `session.approve(call)` | The approval callback: records a pending request for this exact call and batch, releases the unstarted attempt and raises `Paused`. Once resolved, returns the decision. |
| `session.pending_approvals` | Still actionable requests: `[{"id", "batch_id", "call", "created"}]`. |
| `session.resolve(id, approved, actor)` | Trusted host input, never a model tool: `{"id", "decision", "actor"}`. Unknown, inactive, or a different second decision raise `ValueError`. |
| A rejected call | Answered `{"error": {"type": "Rejected", ...}}` without running, whichever entry point resumes. |

## Failure and lifetime

Same single-owner synchronous journal as Phase 8. The example supports approve/reject, not editing a pending intent. To change parameters, reject and propose a new call. Durable approvals do not make external effects atomic.

Normal tool errors are model feedback. An error that stops the run carries `error.run`;
run-local audit metadata stays on `Run.audit`, outside model context. Each example uses
explicit resource ownership and cleanup. No generic external rollback is promised.

## Verification

See [the implementation](../../agent/ext/durable.py),
[offline example](../../examples/21_approvals.py),
and [browser mechanism models](../../book/learn/expanded-models.mjs).
The authored [figures](../../book/learn/expanded-figures.mjs) use the same selected
conditions while preserving topology. Tests check source links, predictions,
debugging feedback and geometry as well as the Python behavioral contracts.
