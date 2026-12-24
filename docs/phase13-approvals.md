# Durable approvals

Persist the pending decision and bind it to the exact operation it authorizes.

## The question

A call that records an order needs approval. It is saved, then the worker waits
for a reviewer and restarts. Compare an approval of those exact arguments with a
later proposal that changes them.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.21_approvals
```

```text
paused: order-41 waits for a decision; attempts: order-41 0, order-99 0
orders recorded: none
paused: order-41 waits for a decision; attempts: order-41 0, order-99 0
approved: order-41, by kim
paused: order-99 waits for a decision; attempts: order-41 1, order-99 0
orders recorded: order-41
```

One response asks to record orders 41 and 99. The first worker pauses at order
41 and spends no attempt. A second worker opens the journal again, as a second
process would, resumes the run, finds the decision still pending and pauses
again, without asking Kim a second time. Kim approves order 41, and that worker resumes once more
and records it. Given a database path and a decision, the example runs one
worker, so two commands make the two processes real. Then it pauses again, since order 99
is another call and waits for a decision of its own.

## How it works

### Pause is durable state

The approval request is saved in the same SQLite transaction that gives back the
attempt the call has not used, so a reopened process pauses again without
spending the attempt budget.

The attempt is counted before guards and approval run. A process that dies
between the two leaves no request: on restart the call is settled as
`Interrupted`, unless its tool is replay-safe, and it never runs unapproved.

LangGraph's [interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts) also save a paused graph's state
with a checkpointer and wait until the caller resumes it with a value.

### Resolution belongs to the host

A trusted application calls `resolve(id, approved, actor)`; it is not an agent
tool. A decision that conflicts with one already made is refused, and the
reviewer's name is kept with the decision.

### Keep policy current

After approval, current guards still apply. The journal enforces a rejection:
every `Agent` run with this session uses it as its checkpoint, whether
`session.resume()` or `agent.resume()` started the run. A call with changed
arguments does not reuse an approval, and cancelling the run withdraws the
requests still pending.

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

`DurableSession.approve` is a run's approval callback: it saves a request for
the exact call and raises `Paused`. `pending_approvals` lists only the requests
still waiting for a decision. `resolve(id, approved, actor)` is input from the
trusted host, not a model tool. Resuming rebuilds the current policy and the
original checkpoint.

Read the [implementation](../agent/ext/long_running/durable.py) and
[contract reference](reference/approvals.md).

## Boundaries

The journal is the one [Durable execution](phase8-durable.md) uses, with one
owner and one run at a time. A reviewer approves or rejects a call and cannot
edit it: to change its arguments, reject it and propose a new call. Durable
approvals do not make external effects atomic.
