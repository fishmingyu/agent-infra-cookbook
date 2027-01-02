# Durable approvals reference

The contract of the approval methods of `DurableSession`. [Durable approvals](../phase13-approvals.md#how-it-works)
explains why a pause is durable state and why resolution belongs to the host.

## API

| Call | Contract |
| --- | --- |
| `session.resume(agent, approve=session.approve, ...)` | Continues the admitted input with this session as checkpoint, rebuilding current policy over the original checkpoint. Raises `Paused` while a decision is pending. `agent.resume(session)` uses the same journal. |
| `session.approve(call)` | The approval callback: records a pending request for this exact call and batch, releases the unstarted attempt and raises `Paused`. Once resolved, returns the decision. |
| `session.pending_approvals` | Still actionable requests: `[{"id", "batch_id", "call", "created"}]`. |
| `session.resolve(id, approved, actor)` | Trusted host input, never a model tool, from any thread: `{"id", "decision", "actor"}`. Unknown, inactive, or a different second decision raise `ValueError`. |
| A rejected call | Answered `{"error": {"type": "Rejected", ...}}` without running, whichever entry point resumes. |

## Contracts

- The approval request and the release of the unstarted attempt commit in one SQLite transaction. A reopened
  process pauses again without spending the attempt budget.
- The attempt is counted before guards and approval run. If the process dies between the two, no request is
  left: on restart the call is settled as `Interrupted`, unless its tool is replay-safe. It never runs
  unapproved.
- Current guards still apply after approval. Changed arguments do not reuse an approval, and cancellation
  retires pending requests.

## Limits

The journal has one owner and runs synchronously, as the [durable tool journal](durable.md) does. A pending call
can be approved or rejected, not edited: reject it and let the model propose a new call. Approval does not make
external effects atomic.

## Source

See [the implementation](../../agent/ext/long_running/durable.py),
and the [offline example](../../examples/21_approvals.py).
