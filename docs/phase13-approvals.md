# Durable approvals

A question to a person is saved beside the call it is about, so the answer can
reach a later process.

## The question

Kim, who approves the payments, looks at every order before it is recorded. She
may answer an hour later, and by then the process that asked may have crashed.
Compare her approval of that exact call with a later call to the same tool with
other arguments.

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

One reply asks to record orders 41 and 99. Process A pauses at order 41 and
spends no attempt. Process B opens the run journal again, resumes the run, finds
the decision still pending and pauses again, without asking Kim a second time.
Kim approves order 41, and Process B resumes once more and records it. Then the
run pauses again, since order 99 is another call and waits for a decision of its
own.

Without arguments the example plays both processes in one. Given a database path
and `wait`, `approve` or `reject`, it plays one of them, so two commands make the
two processes real.

## How it works

### Pause is durable state

The approval request is saved in the same SQLite transaction that gives back the
attempt the call has not used, so a reopened process pauses again without
spending the attempt budget.

The attempt is counted before guards and approval run. A process that dies
between the two leaves no request: on restart the call is settled as
`Interrupted`, unless its tool is marked safe to repeat, and it never runs
unapproved.

LangGraph's [interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts) also save a paused graph's state
with a checkpointer and wait until the caller resumes it with a value.

A paused run costs nothing while it waits: the process can exit, and no request
is sent. An agent can also wait for a person inside an open turn and keep
looking, and each look sends a request. A
[Codex user's report](https://github.com/openai/codex/issues/70177) (22 December
2026, one user's log) counts, in eleven and a half hours of one turn, 21 sleeps,
20 checks of a review that had not changed, and 11,030,497 input tokens,
11,009,793 of them cached: usage counters, which the reporter says are no claim
about billed cost. It asks the agent to stop looking: "Report the human blocker
once and yield until a new user message or a real review event can advance the
work." [Pi Durable 1.6.0](https://github.com/earendil-works/pi/blob/65caf26a5a1b7304253c767b6c214742d8b68a92/packages/durable/CHANGELOG.md)
lets a tool park until a time or a signal from outside, and the call "holds no
invocation meanwhile".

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
