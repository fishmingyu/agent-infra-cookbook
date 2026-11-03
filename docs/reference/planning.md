# Plans & verification reference

The [phase guide](../phase10-planning.md) develops the learning question.

## Interface and state

Plan(steps, tools, verify=..., max_revisions=3) validates a fixed DAG. execute(id) runs an eligible pending step through the registry and releases successors only on an exact True from the verifier. revise(id, arguments) spends a revision and invalidates descendants. snapshot() returns independent state.

### Make dependencies explicit

A fixed DAG gives each step a tool, arguments and prerequisite ids. Unknown tools, unknown dependencies and cycles are refused before effects.

### Keep failure status authoritative

ToolRegistry.perform() returns failure metadata separately from bounded display text. Truncating an error cannot turn a failed tool into verified evidence.

### Replanning has consequences

Revising arguments invalidates the selected step and its descendants, preserving independent verified work. It does not undo external effects; use read-only or idempotent tools when repetition is possible.

## API

| Call | Contract |
| --- | --- |
| `Step(id, tool, arguments, needs=())` | One call, eligible when every step in `needs` is verified. |
| `Plan(steps, tools, verify, max_revisions=3, approve=None, check=None)` | No steps, duplicate or empty ids, unknown tools or dependencies, or a cycle raise `ValueError` before any effect. |
| `plan.execute(id)`, tool `run_step(id)` | `{"status": "verified" or "failed", "result": tool message}`. `verify(step, message)` must return exactly `True`; a failed, refused, truncated or interrupted step fails. A failed step needs `revise` before another attempt. |
| `plan.revise(id, arguments)`, tool `revise_step` | `{"invalidated": [id], "revisions": n}`: the step and its descendants return to pending. Past `max_revisions`, `ValueError`. |
| `plan.snapshot()`, tool `plan_status` | `{"revisions", "steps": [{"id", "tool", "needs", "status", "result", "eligible"}]}`, a copy. |
| `plan.history` | Every attempt as `{"id", "revision", "status", "result"}`. |

## Failure and lifetime

Plan state is process-local and synchronous. This is not learned planning, search over alternative DAGs, automatic semantic decomposition, rollback or a durable scheduler. A step's call passes the plan's own `check`, then the `before_tool` hooks of the run executing `run_step`; pass `approve` for tools that need approval.

Inherited request guards belong to their run's thread. A background worker must
start a child run with its own hooks to execute nested calls; using the parent's
captured guards refuses the call before checks or effects.

Normal tool errors are model feedback. An error that stops the run carries `error.run`;
run-local audit metadata stays on `Run.audit`, outside model context. Each example uses
explicit resource ownership and cleanup. No generic external rollback is promised.

## Verification

See [the implementation](../../agent/ext/planning.py),
[offline example](../../examples/18_planning.py),
and [browser mechanism models](../../book/learn/expanded-models.mjs).
The authored [figures](../../book/learn/expanded-figures.mjs) use the same selected
conditions while preserving topology. Tests check source links, predictions,
debugging feedback and geometry as well as the Python behavioral contracts.
