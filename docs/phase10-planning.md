# Plans and verification

A step's dependents run only once it is verified, and revising a step resets
only that step and the steps that depend on it.

## The question

Source A returns stale content while source B is valid. A comparison depends on
both. Decide whether a tool that returns normally has done enough, and what
changes when A is revised.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.18_planning
```

The plan reads sources A and B for July to September and compares their totals.
Its verifier, `is_fresh`, accepts a read only when the export runs through
September 30:

```text
run_step a: failed, through 2026-08-31, total 12,100
run_step b: verified, through 2026-09-30, total 18,240
run_step compare: refused: dependencies are not verified
revise_step a: invalidated a, compare
run_step a: verified, through 2026-09-30, total 18,240
run_step compare: verified, totals 18,240 and 18,240
verification history: a failed, b verified, a verified, compare verified
revisions: 1
answer: A and B agree: July to September spend was $18,240.
```

A's handler returned normally, yet its step failed: the export stops in August.
The comparison is refused before its tool runs. Revising A resets A and the
comparison and leaves B verified, so B is not read again.

## How it works

### Make dependencies explicit

The plan is fixed when it is made: each step names a tool, its arguments and the
ids of the steps it needs, and the steps form a graph without loops. Unknown
tools, unknown dependencies and loops are refused before any tool runs.

### Keep failure status authoritative

`ToolRegistry.perform()` reports whether the tool failed apart from the text the
model is shown, which may be cut to its limit. Cutting an error short cannot
turn a failed tool into verified evidence.

Anthropic's
[Effective harnesses for long-running agents](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents)
keeps a list of features under the same rule: each starts as failing, and an
agent marks one passing only after testing it.

### Replanning has consequences

Revising a step's arguments resets that step and every step that depends on it;
verified work that does not depend on it stays. Revising undoes no external
effect, so a step that may run again should use a tool that only reads, or one
that is safe to repeat.

## Connect it

```python
plan = Plan(steps, tools, verify=check_actual_result)
agent = Agent(tools=plan.tools())
# run_step requires verified prerequisites.
# revise_step invalidates the step and its descendants.
```

`Plan(steps, tools, verify=..., max_revisions=3)` checks the steps when it is
made.

- `execute(id)` runs a pending step whose prerequisites are verified, through
  the registry. The steps that need it may run only when the verifier returns
  exactly `True`.
- `revise(id, arguments)` spends one of the revisions and resets the step and
  the steps that depend on it.
- `snapshot()` returns a copy of the plan's state.

Read the [implementation](../agent/ext/long_running/planning.py) and
[contract reference](reference/planning.md).

## Boundaries

The plan's state lives in the process, and its steps run synchronously, one at a
time. It does not learn plans, search other plans, split a task
into steps by itself, roll back effects or schedule work durably.

A step's call passes the plan's own `check`, then the `before_tool` hooks of the
run executing `run_step`; pass `approve` for tools that need approval.
