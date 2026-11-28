# Outcomes & resource evidence reference

The [phase guide](../phase16-trajectory.md) develops the learning question.

## Interface and state

run_eval optionally calls prepare(task,trial), observe() and grade(record). Trial stores audit and JSON environment evidence. Trace appends request fingerprints; Budget checks each model request against reported usage, the estimated input and the output limit, and can route to configured model windows.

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
`ConfigError`, an evaluation `error`: the budget cannot be enforced. A configured
`windows[model]` is checked against the size known from reported tokens in a
session run, and against the whole estimate otherwise; place `Budget` after any
hook that adds to the request. A summary
request is counted once reported, not stopped in advance, and finishing a
recorded batch during recovery sends no request and is not checked. A stable
configuration prefix is not evidence of a provider cache hit, and the budget is
not a hard billing ceiling.

For admission shared by parents, summaries, retries and children, use
[`TokenLedger`](shared-budget.md) at the client's `on_attempt` seam. It reserves
before I/O and reconciles provider usage independently of when a Run collects
it. All participating clients must explicitly bind the same persistent scope.
This complements the routing and model-window checks of the run-local `Budget`
hook; it does not merge every child's usage into its parent's Run.

## API

| Call | Contract |
| --- | --- |
| `run_eval(..., prepare=None, observe=None, grade=None)` | `prepare(task, trial)` before each trial; `observe()` after it, as JSON in `Trial.environment`; `grade(record)` returns more failed checks. A grader that raises turns a pass into `error` and keeps any other outcome. |
| `Trial.audit` | The run's `Run.audit`. Each tool call adds `{"kind": "tool_execution", "call_id", "tool", "failed", "ran"}`. |
| `failure_cause(trial) -> str \| None` | None for a pass; else the first that holds: `unscored`, `out of turns`, `out of tokens`, `stopped`, `no action`, `tool error: <type>` (the first failed execution in `Trial.audit`, typed from its result), `wrong result`. `format_report` counts them. |
| `EvalReport.standard_error()` | The standard error of pass@1 with trials clustered by task, `sqrt(Σ (p_t − p̄)² / (T(T − 1)))`; None under two tasks. See [Phase 5](../phase5-evaluation.md#standard-error). |
| `Trace()` | Adds `{"kind": "request_preparation", "model", "prefix_sha256", "tools", "estimated_input"}` per model request. |
| `Budget(max_tokens, reserve_output=256, choose=None, windows=None)` | Adds `{"kind": "budget", "model", "reported_spent", "estimated_input", "reserved_output"}`. Raises `TokenBudgetExceeded` (evaluation: `budget_exceeded`) or `ConfigError` (evaluation: `error`). |
| `TokenLedger(path, scope, max_tokens).observer(label)` | Persistent shared admission through `Client(on_attempt=...)`; see the [shared allowance reference](shared-budget.md). |

For durable parent/child/retry relationships, compose [TraceJournal and TraceHook](tracing.md).
The existing `Trace()` remains the request-preparation fingerprint hook; a matching
fingerprint neither identifies a distributed trace nor measures provider cache hits.

## Prompt optimization

[optimize.py](../../agent/ext/improve/optimize.py) runs `run_eval` with the same `prepare`, `observe` and `grade` to score
a system prompt on a search split and a held-out split. `optimize(agent, search, held_out, lineage=...)` asks the
model for a new prompt from the failed search trials only, keeps it only if every task is scored, the search pass
rate rises and the held-out pass rate does not fall, and appends every candidate to a JSONL lineage that
`read_lineage(path)` reads back as `Candidate` records. See [Phase 23](../phase23-prompts-and-skills.md).

## Failure and lifetime

No provider cache control, cache-hit inference, exact tokenizer, hard spending ceiling or automatic environment reset is implied.
The Budget hook has run-local scope; a shared ledger needs explicit client binding.
The application supplies reset/observation/graders and model-window configuration. Fixtures are not live model benchmarks.

Normal tool errors are model feedback. An error that stops the run carries `error.run`;
run-local audit metadata stays on `Run.audit`, outside model context. Each example uses
explicit resource ownership and cleanup. No generic external rollback is promised.

## Verification

See the implementation in [evals.py](../../agent/ext/evaluation/evals.py) and
[observability.py](../../agent/ext/evaluation/observability.py), and the
[offline example](../../examples/24_trajectory.py).
