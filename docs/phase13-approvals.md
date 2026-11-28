# Durable approvals

Persist the pending decision and bind it to the exact operation it authorizes.

## The question

A protected order call is recorded, then the worker waits for a reviewer and restarts. Compare an approval of those exact arguments with a later proposal that changes them.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.21_approvals
```

One response asks to record orders 41 and 99. The first worker pauses at order 41 and spends no attempt. A second
process resumes the run, finds the decision still pending and pauses again, asking nobody. Kim approves order 41, the
process resumes once more and records it, then pauses again, since order 99 is another call and waits for a decision
of its own.

## How it works

### Pause is durable state

The approval request and release of the not-yet-executed attempt share a SQLite transaction. A reopened process pauses again without spending the attempt budget. The attempt is counted before guards and approval run, so a process that dies between the two leaves no request: on restart the call is settled as `Interrupted`, unless its tool is replay-safe, and it never runs unapproved.

LangGraph's [interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts) also save a paused graph's state
with a checkpointer and wait until the caller resumes it with a value.

### Resolution belongs to the host

A trusted application calls resolve(id, approved, actor). It is not an agent tool. Conflicting decisions are rejected and reviewer identity is retained.

### Keep policy current

After approval, current guards still apply. Rejection is enforced by the journal, which every `Agent` run with this session uses as its checkpoint, whether started by `session.resume()` or `agent.resume()`; changed arguments do not reuse approval, and cancellation retires pending requests.

## Connect it

```python
try:
    session.resume(agent, approve=session.approve)
except Paused:
    pending = session.pending_approvals
# Trusted host, possibly in a later process:
session.resolve(pending[0]["id"], approved=True, actor="reviewer")
session.resume(agent, approve=session.approve)
```

DurableSession.approve is a run approval callback that persists exact-call requests and raises Paused. pending_approvals lists only still-actionable requests. resolve(id, approved, actor) is trusted host input, not a model tool. Resume reconstructs current policy and the original checkpoint.

Read the [implementation](../agent/ext/long_running/durable.py) and
[contract reference](reference/approvals.md).

## Boundaries

Same single-owner synchronous journal as [Durable execution](phase8-durable.md). The example supports approve/reject, not editing a pending intent. To change parameters, reject and propose a new call. Durable approvals do not make external effects atomic.
