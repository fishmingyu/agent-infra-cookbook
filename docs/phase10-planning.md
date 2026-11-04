# Phase 10: Plans & verification

Verification releases dependencies; a revision invalidates only the affected subgraph.

## The question

Source A returns stale content while source B is valid. A comparison depends on both. Decide whether a successful handler return is enough, and what changes when A is revised.

The browser question starts with a prediction, then lets the reader change a condition,
inspect the authored engineering figure and debug a faulty implementation. Its values
are illustrative. The Python example below exercises real handlers through the runtime.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.18_planning
```

The scripted client makes the example deterministic; it demonstrates the harness
contract, not a live model's competence. Tests check actual state and denied effects.

## How it works

### Make dependencies explicit

A fixed DAG gives each step a tool, arguments and prerequisite ids. Unknown tools, unknown dependencies and cycles are refused before effects.

### Keep failure status authoritative

ToolRegistry.perform() returns failure metadata separately from bounded display text. Truncating an error cannot turn a failed tool into verified evidence.

### Replanning has consequences

Revising arguments invalidates the selected step and its descendants, preserving independent verified work. It does not undo external effects; use read-only or idempotent tools when repetition is possible.

## Connect it

```python
plan = Plan(steps, tools, verify=check_actual_result)
agent = Agent(tools=plan.tools())
# run_step requires verified prerequisites.
# revise_step invalidates the step and its descendants.
```

Plan(steps, tools, verify=..., max_revisions=3) validates a fixed DAG. execute(id) runs an eligible pending step through the registry and releases successors only on an exact True from the verifier. revise(id, arguments) spends a revision and invalidates descendants. snapshot() returns independent state.

Read the [implementation](../agent/ext/planning.py) and
[contract reference](reference/planning.md). The owning layer is `agent/ext/`;
it uses the public runtime, registry and hook interfaces and adds no runtime dependency.

## Reference and adaptation

[Primary reference](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents) supplies context for the mechanism.
This cookbook's API, examples, fixtures and browser experiments are original teaching
implementations with the explicit limits below; no reported performance improvement
from another system is attributed to this implementation.

## Boundaries

Plan state is process-local and synchronous. This is not learned planning, search over alternative DAGs, automatic semantic decomposition, rollback or a durable scheduler. A step's call passes the plan's own `check`, then the `before_tool` hooks of the run executing `run_step`; pass `approve` for tools that need approval.

Keep world-facing validation in tool handlers and backends. A diagram or scripted
success does not establish live-model reliability. See [runtime design](design.md)
for the layer, run-record and whole-batch contracts that remain in effect.
