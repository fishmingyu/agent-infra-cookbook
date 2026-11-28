# Plans & verification reference

The contract of `Plan`, a fixed DAG of tool calls. [Plans and verification](../phase10-planning.md#how-it-works) explains why
dependencies are explicit and why revising a step has consequences.

## API

| Call | Contract |
| --- | --- |
| `Step(id, tool, arguments, needs=())` | One call, eligible when every step in `needs` is verified. |
| `Plan(steps, tools, verify, max_revisions=3, approve=None, check=None)` | No steps, duplicate or empty ids, unknown tools or dependencies, or a cycle raise `ValueError` before any effect. |
| `plan.execute(id)`, tool `run_step(id)` | `{"status": "verified" or "failed", "result": tool message}`. `verify(step, message)` must return exactly `True`; a failed, refused, truncated or interrupted step fails. A failed step needs `revise` before another attempt. |
| `plan.revise(id, arguments)`, tool `revise_step` | `{"invalidated": [id], "revisions": n}`: the step and its descendants return to pending; other verified steps stay verified. Past `max_revisions`, `ValueError`. |
| `plan.snapshot()`, tool `plan_status` | `{"revisions", "steps": [{"id", "tool", "needs", "status", "result", "eligible"}]}`, a copy. |
| `plan.history` | Every attempt as `{"id", "revision", "status", "result"}`. |

## Contracts

- A step's failure status comes from `ToolRegistry.perform()`, apart from its bounded text, so a truncated error
  never reads as verified evidence.
- A step's call passes the plan's own `check`, then the `before_tool` hooks of the run executing `run_step`. Pass
  `approve` for tools that need approval.
- Inherited request guards belong to their run's thread. A background worker must start a child run with its own
  hooks to execute nested calls; using the parent's captured guards refuses the call before checks or effects.

## Limits

Plan state is process-local and synchronous, with one owner. Revising a step does not undo its effects: use
read-only or idempotent tools where a step may run again. There is no learned planning, search over alternative
DAGs, automatic decomposition, rollback or durable scheduler.

## Source

See [the implementation](../../agent/ext/long_running/planning.py),
and the [offline example](../../examples/18_planning.py).
