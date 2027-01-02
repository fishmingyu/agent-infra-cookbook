# Outcomes & resource evidence reference

The contract of the evaluation callbacks, `Trace` and `Budget`. [Outcomes and resource evidence](../phase16-trajectory.md#how-it-works)
explains why a grader reads the environment and the trajectory, and how a run-local budget differs from a shared
one.

## API

| Call | Contract |
| --- | --- |
| `run_eval(..., prepare=None, observe=None, grade=None)` | `prepare(task, trial)` before each trial; `observe()` after it and its cleanup, as JSON in `Trial.environment`; `grade(record)` returns more failed checks. A grader that raises turns a pass into `error` and keeps any other outcome. |
| `EvalTask(id, version, prompt, expect=(), max_turns=10)` | `expect` holds checks of the final answer. Without one, `grade` alone decides whether a run that ended with an answer passes; with neither, `run_eval` raises `ValueError` before any trial. |
| `Trial.audit` | The run's `Run.audit`. Each tool call adds `{"kind": "tool_execution", "call_id", "tool", "failed", "ran"}`, and each ruling of a [done check](verification.md#the-record) `{"kind": "done_check", "check"}`. |
| `failure_cause(trial) -> str \| None` | None for a pass; else the first that holds: `unscored`, `out of turns`, `out of tokens`, `stopped`, `no action`, `tool error: <type>` (the first failed execution in `Trial.audit`, typed from its result), `unverified` (the run's own done check had failed on the answer it kept), `wrong result`. `format_report` counts them. |
| `EvalReport.standard_error()` | The standard error of pass@1 with trials clustered by task, `sqrt(Σ (p_t − p̄)² / (T(T − 1)))`; None under two tasks. See [Evaluation](../phase5-evaluation.md#standard-error). |
| `Trace()` | Adds `{"kind": "request_preparation", "model", "prefix_sha256", "tools", "estimated_input"}` per model request, without prompt or argument text. Place it after hooks that change the request. |
| `Budget(max_tokens, *, reserve_output=256)` | Adds `{"kind": "budget", "model", "reported_spent", "estimated_input", "reserved_output"}`. Raises `TokenBudgetExceeded` (evaluation: `budget_exceeded`) or `ConfigError` (evaluation: `error`). |
| `TokenLedger(path, scope, max_tokens).observer(label)` | Persistent shared admission through `Client(on_attempt=...)`; see the [shared allowance reference](shared-budget.md). |

## Budget

Before each model request, `Budget` adds the usage reported so far, compaction summaries included, the request's
input and its output limit. If the sum passes `max_tokens`, it raises `TokenBudgetExceeded`.

- The input is the estimate corrected by `run.context_ratio` and `run.context_offset`, which a session run knows
  from reported tokens; without a session, the whole estimate.
- The output limit is the request's own `max_tokens` or `max_completion_tokens` when set, which `Budget` never
  lowers; otherwise `reserve_output`, an estimate that a longer answer can exceed.
- A response without valid usage raises `ConfigError`: the budget cannot be enforced.
- It sees what hooks before it added, so place it after any hook that adds to the request.
- A summary request is counted once reported, not stopped in advance; one that reports no usage at all, as when it
  is refused, counts for nothing. Finishing a recorded batch during recovery sends no request and is not checked.
- Passed in `Agent(extensions=[...])`, it checks the final calibrated size, after context control, and its `budget`
  row holds that size.

`choose=` and `windows=` are deprecated and emit `DeprecationWarning`. Pick the model with `Agent(route=...)`;
context control owns model windows. While they are still passed to a hook, `choose(request)` sets the request's
model, a model missing from `windows` raises `ConfigError`, and `windows[model]` must hold the input and output
limit; the extension reads neither.

`Budget` is run-local. For admission shared by parents, summaries, retries and children, use
[`TokenLedger`](shared-budget.md) at the client's `on_attempt` seam. Every participating client binds the same
persistent scope, and the ledger does not add a child's usage to its parent's `Run`.

For durable parent/child/retry relationships, compose [TraceJournal and TraceHook](tracing.md). A matching `Trace`
fingerprint neither identifies a distributed trace nor measures provider cache hits.

## Prompt optimization

[optimize.py](../../agent/ext/improve/optimize.py) runs `run_eval` with the same `prepare`, `observe` and `grade` to score
a system prompt on a search split and a held-out split. `optimize(agent, search, held_out, lineage=...)` asks the
model for a new prompt from the failed search trials only, keeps it only if every task is scored with both prompts,
the search pass rate rises and the held-out pass rate does not fall, and appends every candidate to a JSONL lineage
that `read_lineage(path)` reads back as `Candidate` records. See
[Prompts and skills from experience](../phase23-prompts-and-skills.md).

## Limits

No provider cache control, cache-hit inference, exact tokenizer, hard spending ceiling or automatic environment
reset. A stable configuration prefix is no evidence of a provider cache hit. The application supplies reset,
observation and graders. Fixture runs test the harness, not a live model.

## Source

See the implementation in [evals.py](../../agent/ext/evaluation/evals.py) and
[observability.py](../../agent/ext/evaluation/observability.py), and the
[offline example](../../examples/24_trajectory.py).
