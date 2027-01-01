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

## Plan mode

Plan mode is not part of `Plan`: it is a [`Capabilities`](capabilities.md) rule set keyed by a mode the
application puts in the run's context, `Capabilities(rules, principal=lambda context: context["mode"])`.

| Mode | Rules |
| --- | --- |
| `"plan"` | Reads and searches; `write_file` and `edit_file` only to `plan.md`, its path resolved, links followed. |
| `"build"` | Every tool. |

A call a mode does not allow is refused before approval, as `operation exceeds the current capability`, and the
handler never runs. The model cannot change the mode: it comes from the run's context, not from a call's arguments.
The plan the model writes is markdown for a person to approve; nothing parses it into `Step`s.

## Limits

Plan state is process-local and synchronous, with one owner. Revising a step does not undo its effects: use
read-only or idempotent tools where a step may run again. There is no learned planning, search over alternative
DAGs, decomposition of a task into `Step`s, rollback or durable scheduler.

## Source

See [the implementation](../../agent/ext/long_running/planning.py),
the [offline example](../../examples/18_planning.py), and plan mode in
[examples/72_plan_mode.py](../../examples/72_plan_mode.py).
