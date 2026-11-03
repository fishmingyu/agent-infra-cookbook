# Phase 16: Outcomes & resource evidence

Grade actual outcomes, retain trajectory evidence and keep resource measurements explicit.

## The question

An agent returns the exact expected answer “Saved.”, but the backend has no file. Compare answer-only scoring with a grader that inspects the environment and the recorded trajectory.

The browser question starts with a prediction, then lets the reader change a condition,
inspect the authored engineering figure and debug a faulty implementation. Its values
are illustrative. The Python example below exercises real handlers through the runtime.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.24_trajectory
```

The scripted client makes the example deterministic; it demonstrates the harness
contract, not a live model's competence. Tests check actual state and denied effects.

## How it works

### Extend the evaluation harness

run_eval accepts per-trial prepare, observe and grade callbacks. The application resets the world, captures JSON state after execution/cleanup, and adds checks beyond final text. Grading errors remain errors.

### Keep metadata on the Run

Run.audit retains authoritative tool-execution failure metadata. Trace fingerprints the request preparation it sees without logging prompt or argument text. Trace should follow request-mutating hooks.

### Budget estimates and measured usage differ

`Budget` stops a run before a model request that could take it past its token
limit: the usage reported so far, compaction summaries included, plus the
estimated input, plus the request's output limit. That limit is the request's
own `max_tokens` when set, which `Budget` never lowers; otherwise it is
`reserve_output`, an estimate that a longer answer can exceed. A stop raises
`TokenBudgetExceeded`, which evaluation counts as `budget_exceeded`. A response
without usage, or a route to a model missing from `windows`, raises
`ConfigError`, an evaluation `error`: the budget cannot be enforced. A summary
request is counted once reported, not stopped in advance, and finishing a
recorded batch during recovery sends no request and is not checked. A stable
configuration prefix is not evidence of a provider cache hit, and the budget is
not a hard billing ceiling.

## Connect it

```python
agent = Agent(hooks=[Budget(5000, reserve_output=256), Trace()])
report = run_eval(agent, tasks, prepare=reset_world,
    observe=read_backend_state, grade=check_actual_outcome)
# Fixture runs validate the harness, not live model quality.
```

run_eval optionally calls prepare(task,trial), observe() and grade(record). Trial stores audit and JSON environment evidence. Trace appends request fingerprints; Budget checks each model request against reported usage, the estimated input and the output limit, and can route to configured model windows.

Read the implementation in [evals.py](../agent/ext/evals.py) and
[observability.py](../agent/ext/observability.py), and the
[contract reference](reference/trajectory.md). The owning layer is `agent/ext/`;
it uses the public runtime, registry and hook interfaces and adds no runtime dependency.

## Reference and adaptation

[Primary reference](https://www.anthropic.com/research/demystifying-evals-for-ai-agents) supplies context for the mechanism.
This cookbook's API, examples, fixtures and browser experiments are original teaching
implementations with the explicit limits below; no reported performance improvement
from another system is attributed to this implementation.

## Boundaries

No provider cache control, cache-hit inference, exact tokenizer, hard spending ceiling, global child-agent budget or automatic environment reset is implied. The application supplies reset/observation/graders and model-window configuration. Fixtures are not live model benchmarks.

Keep world-facing validation in tool handlers and backends. A diagram or scripted
success does not establish live-model reliability. See [runtime design](design.md)
for the layer, run-record and whole-batch contracts that remain in effect.
