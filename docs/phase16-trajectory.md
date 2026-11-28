# Phase 16: Outcomes & resource evidence

Grade actual outcomes, retain trajectory evidence and keep resource measurements explicit.

## The question

An agent returns the exact expected answer “Saved.”, but the reports folder has no file. Compare answer-only scoring with a grader that inspects the environment and the recorded trajectory.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.24_trajectory
```

In it the folder refuses the write, the answer still says "Saved.", and the grader
fails the trial on what the folder holds. The run is under `Budget(1000, reserve_output=32)`, and the example
prints the budget's check before the second request, `48 reported + 164 input + 32 output = 244 of 1000`, and
the 48 tokens each response reported. Six more trials of the same task then
end in six ways, and each failed one is named by its record. The scripted client makes the example
deterministic; it demonstrates the harness contract, not a live model's competence. Tests check actual state and denied effects.

## How it works

### Extend the evaluation harness

run_eval accepts per-trial prepare, observe and grade callbacks. The application resets the world, captures JSON state after execution/cleanup, and adds checks beyond final text. Grading errors remain errors.

### Which failure was it?

The second part of the example runs the save task six times, each trial
scripted to end another way, and prints its outcomes and then, for each trial
that did not pass, what `failure_cause` reads in its record:

```text
trials: passed 1, failed 4, budget_exceeded 1, error 0
trial 2: failed, no action
trial 3: failed, tool error: OSError
trial 4: failed, tool error: ModuleNotFoundError
trial 5: failed, wrong result
trial 6: budget_exceeded, out of turns
```

Trial 2 answers "Saved." at once; trial 3's write is refused; trial 4 calls
`export_pdf`, which needs a package the environment lacks; trial 5 writes
`q3.md` outside `reports/`; trial 6 writes a draft each turn until its four
turns run out. The score counts four failures alike. The records hold what
tells them apart: whether the model called a tool, which call's execution
failed in `Trial.audit` and with what error type, and whether a budget stopped
the run. [Phase 5](phase5-evaluation.md#failures-by-trace) lists the causes in
the order they are tried.

[Hugging Face](https://huggingface.co/blog/agentic-evals) (23 Nov 2026) did this by
reading its traces: in 19 of 24 rollouts the model called `mark_task_complete` in its first
response, several failures began with a missing NumPy or SciPy, and only two of
13 failed the fit check. "The score alone could not tell these failures from an
incorrect fit. The traces could."

### Keep metadata on the Run

Run.audit retains authoritative tool-execution failure metadata. Trace fingerprints the request preparation it sees without logging prompt or argument text. Trace should follow request-mutating hooks.

### Budget estimates and measured usage differ

`Budget` stops a run before a model request that could take it past its token
limit: the usage reported so far, compaction summaries included, plus the
input, plus the request's output limit. The input is the size known from reported
tokens in a session run, and the whole estimate otherwise. The output limit is the request's
own `max_tokens` when set, which `Budget` never lowers; otherwise it is
`reserve_output`, an estimate that a longer answer can exceed. A stop raises
`TokenBudgetExceeded`, which evaluation counts as `budget_exceeded`. A response
without usage, or a route to a model missing from `windows`, raises
`ConfigError`, an evaluation `error`: the budget cannot be enforced. A configured
`windows[model]` is checked against the same input; place `Budget` after any
hook that adds to the request. A summary
request is counted once reported, not stopped in advance, and finishing a
recorded batch during recovery sends no request and is not checked. A stable
configuration prefix is not evidence of a provider cache hit, and the budget is
not a hard billing ceiling.

### Can two workers spend the same tokens?

Both read 800 remaining tokens. Each proposes a request that reserves 520: about
20 tokens of input and an output cap of 500. Checking each request against its
own run permits both to dispatch. A shared
reservation must decide which request owns those tokens before either can
consume the same balance.

`TokenLedger` supplies the shared scope. Bind `ledger.observer(label)` to
`Client(on_attempt=...)` or `ScriptedClient(on_attempt=...)`. The model layer
calls it before each physical attempt, including retries and background summary
requests; no hook must recognize a summary by its text. Child clients must bind
the same path, scope and allowance. Different scopes are different budgets.

Complete usage charges actual tokens and returns unused reservations. An
interrupted stream keeps its known lower bound and freezes admission. Later
smaller or invalid usage cannot erase that bound. A trusted host reconciles
unknown usage with evidence and a revision fence; a timer cannot prove zero
cost. Actual usage can exceed the reservation and is recorded without clipping.

```bash
uv run python -m examples.29_shared_budget
```

This offline example runs real child agents against authored usage fixtures:
the parent spends 20, child b is refused while child a holds 520, and the
parent's stream drops after reporting 30 tokens, so nothing is admitted until
the host settles it at 40. It prints each request's reservation and what it
spent, which the lesson's figure plays.
The [reference](reference/shared-budget.md) covers the receipt states, storage
failures, explicit host recovery and the limits of estimated admission control.

### Could you reconstruct the request after a restart?

The [request journal](reference/request-evidence.md) captures the final body after
request hooks and client defaults. It keeps each physical retry in its own
record within a logical call series, including denied and failed attempts.
Its body reconstruction preserves JSON values and order; it is a separate audit
channel rather than model-visible conversation history.

![Final request capture, retries and independent accounting](assets/request-evidence.svg)

Run `uv run python -m examples.33_request_evidence` for a hook-selected request,
a real local HTTP retry and reconstruction after reopening. Transport completion,
model-output validity and valid token accounting have separate meanings. A
recording callback failure never causes a fresh HTTP request.

## Connect it

```python
agent = Agent(hooks=[Budget(5000, reserve_output=256), Trace()])
report = run_eval(agent, tasks, prepare=reset_world,
    observe=read_backend_state, grade=check_actual_outcome)
# Fixture runs validate the harness, not live model quality.
```

run_eval optionally calls prepare(task,trial), observe() and grade(record). Trial stores audit and JSON environment evidence. Trace appends request fingerprints; Budget checks each model request against reported usage, the estimated input and the output limit, and can route to configured model windows.

Read the implementation in [evals.py](../agent/ext/evaluation/evals.py) and
[observability.py](../agent/ext/evaluation/observability.py), and the
[contract reference](reference/trajectory.md). The owning layer is `agent/ext/`;
it uses the public runtime, registry and hook interfaces and adds no runtime dependency.

## Reference and adaptation

[Primary reference](https://www.anthropic.com/research/demystifying-evals-for-ai-agents) supplies context for the mechanism.
This cookbook's API, examples, fixtures and browser experiments are original teaching
implementations with the explicit limits below; no reported performance improvement
from another system is attributed to this implementation.

## The worker restarted. Did it lose its caller?

Predict the graph before running the example: a parent admits work and exits;
a new Python process activates the child; its first HTTP request fails and is
retried. There is one caller, one new child activation and two sibling HTTP
attempts. A retry does not become the parent of the next retry.

![Persistent parent carrier, cold activation and sibling HTTP attempts](assets/cross-process-traces.svg)

Run `uv run python -m examples.36_tracing`. The [trace journal](reference/tracing.md)
saves a bounded parent carrier before new child admission and restores it during
cold activation. Distinct physical attempts share a series and join request and
budget evidence by receipt identity. `TraceHook` copies current ids into the
run's audit; it adds nothing to the conversation or provider headers. The example
ends by printing the parent's trace, each span under its parent with the state
it ended in: `parent.run`, then `child.activation` under it, then two
`model.attempt` spans that ended `error` and `response`. The new process stands
for a worker that starts again after a crash; the crash itself, and marking the
old span interrupted, are in [the tracing tests](../tests/test_tracing.py).

Two callers waiting on one shared operation are links to a new root. Giving the
operation two parents would conflate separate execution trees. Trace recovery
marks an unfinished span interrupted after its owner stops; child recovery and
unknown token reconciliation remain separate host actions.

## Boundaries

No provider cache control, cache-hit inference, exact tokenizer, hard spending ceiling or automatic environment reset is implied.
A shared allowance requires explicit observer binding for every chat or [native decision client](reference/decisions.md#share-native-decision-admission-with-chat).
The application supplies reset/observation/graders and model-window configuration. Fixtures are not live model benchmarks.

Keep world-facing validation in tool handlers and backends. A diagram or scripted
success does not establish live-model reliability. See [runtime design](design.md)
for the layer, run-record and whole-batch contracts that remain in effect.

## Preserve what the model actually returned

The [response journal](reference/response-records.md) complements request facts
with complete raw JSON, HTTP errors and timed SSE lines. Captures bind physical
attempts and frozen requests. Known output, application success, conversation
publication and token settlement are separate evidence.
