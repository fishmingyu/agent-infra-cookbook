# Outcomes and resource evidence

Grade a run by what it changed, keep the record of what it did, and keep estimated tokens apart from reported ones.

## The question

An agent returns the exact expected answer “Saved.”, but the reports folder has no file. Compare a score
that reads only the answer with a grader that inspects the environment and the record of what the run did.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.24_trajectory
```

In it the folder refuses the write, the answer still says "Saved.", and the grader
fails the trial on what the folder holds. The run is under `Budget(1000, reserve_output=32)`, and the example
prints the budget's check before the second request, `48 reported + 164 input + 32 output = 244 of 1000`, and
the 48 tokens each response reported. Six more trials of the same task then
end in six ways, and each failed one is named by its record.

## How it works

### Extend the evaluation harness

`run_eval` takes three optional callbacks, called for each trial. `prepare(task, trial)` resets the world before
the run. `observe()` reads its state after the run and its cleanup, as JSON kept in `Trial.environment`.
`grade(record)` returns failed checks beyond the final text. A grader that raises turns a pass into an `error`,
never into a pass, and leaves any other outcome as it was.

Anthropic's [Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
separates a trial's transcript from its outcome, the final state of the environment: a flight-booking agent may say
the flight is booked, and the outcome is whether a reservation exists in the environment's database.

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
turns run out. The score counts the five that did not pass alike. The records hold what
tells them apart: whether the model called a tool, which call's execution
failed in `Trial.audit` and with what error type, and whether a budget stopped
the run. [Evaluation](phase5-evaluation.md#failures-by-trace) lists the causes in
the order they are tried.

[Hugging Face](https://huggingface.co/blog/agentic-evals) (23 Nov 2026) did this by
reading its traces: in 19 of 24 rollouts the model called `mark_task_complete` in its first
response, several failures began with a missing NumPy or SciPy, and only two of
13 failed the fit check. "The score alone could not tell these failures from an
incorrect fit. The traces could."

### Keep metadata on the Run

`Run.audit` holds a row for each tool call, saying whether its execution failed; nothing the model writes can
change it. `Trace` adds a row for each model request: the model, the tool names, the estimated input and a SHA-256
of the model, system prompt and tool definitions, with no prompt or argument text. It records the request as it
sees it, so place it after the hooks that change the request.

### Budget estimates and measured usage differ

`Budget` stops a run before a model request that could take it past its token
limit. It adds up three numbers:

- the usage reported so far, compaction summaries included;
- the input: in a session run, the size known from reported tokens, and otherwise the whole estimate;
- the request's output limit: its own `max_tokens` when set, which `Budget` never lowers, or else
  `reserve_output`, an estimate that a longer answer can exceed.

A stop raises `TokenBudgetExceeded`, which evaluation counts as `budget_exceeded`. A response
without usage raises `ConfigError`, an evaluation `error`: the budget cannot be enforced. Place `Budget`
after any hook that adds to the request. A summary request is counted once reported, not stopped in
advance, and finishing a recorded batch during recovery sends no request and is not checked.

`Budget`'s `choose=` and `windows=` options are deprecated: pick the model with `Agent(route=...)`, and
context control owns model windows. While `windows` is still passed, a route to a model missing from it
raises `ConfigError`; see the [reference](reference/trajectory.md#budget).

A stable configuration prefix is not evidence of a provider cache hit, and the budget is not a hard
billing ceiling.

### Can two workers spend the same tokens?

Both read 800 remaining tokens. Each proposes a request that reserves 520: about
20 tokens of input and an output cap of 500. Checked against its own run, each
fits, so both are sent. A shared reservation has to decide which request owns
those tokens before either is sent.

`TokenLedger` holds that shared allowance. Bind `ledger.observer(label)` to
`Client(on_attempt=...)` or `ScriptedClient(on_attempt=...)`. The model layer
calls it before each attempt it sends, retries and background summary requests
included, so no hook has to recognize a summary by its text. Child clients must
bind the same path, scope and allowance; a different scope is a different budget.

A response with complete usage is charged what it used, and the rest of its
reservation is freed; usage above the reservation is recorded in full. An
interrupted stream keeps the usage it reported as a lower bound, and the ledger
admits nothing new until a trusted host settles it from evidence. A later smaller
or invalid report cannot lower that bound, and a timeout cannot prove the request
cost nothing. A settlement names the receipt's revision, so a late report from a
lost worker cannot overwrite it.

```bash
uv run python -m examples.29_shared_budget
```

This offline example runs real child agents, with usage the script reports:
the parent spends 20, child b is refused while child a holds 520, and the
parent's stream drops after reporting 30 tokens, so nothing is admitted until
the host settles it at 40. It prints each request's reservation and what it
spent, which the lesson's figure plays.
The [reference](reference/shared-budget.md) covers the receipt states, storage
failures, explicit host recovery and the limits of estimated admission control.

### Could you reconstruct the request after a restart?

The [request journal](reference/request-evidence.md) keeps the final body of each request,
after the request hooks and the client's defaults. Each retry gets its own record in one
series of attempts, refused and failed attempts included. The body comes back with its JSON
values in their order. The journal is a record of its own, apart from the conversation the
model sees.

![Final request capture, retries and independent accounting](assets/request-evidence.svg)

Run `uv run python -m examples.33_request_evidence` for a request a hook chose, a
real local HTTP retry, and the body read back after the journal is reopened. That a
request got through, that its output was valid and that its token count was valid
are recorded apart. A recording callback that fails never makes the client send a
request again.

The [response journal](reference/response-records.md) keeps what came back: the whole
raw JSON body, HTTP error bodies and each SSE line with its time. Each capture is tied
to the attempt that received it and to the request as it was sent. A known output, the
application's success, the saved conversation and the settled tokens are separate
records.

### The worker restarted. Did it lose its caller?

In the example a parent admits work and exits, a new Python process starts
the child, and the child's first HTTP request fails and is retried. There is one
caller, one new child activation and two HTTP attempts side by side: a retry does
not become the parent of the next retry.

![Persistent parent carrier, cold activation and sibling HTTP attempts](assets/cross-process-traces.svg)

Run `uv run python -m examples.36_tracing`. The [trace journal](reference/tracing.md)
saves the parent's carrier, a small record of its ids, before a new child is admitted,
and reads it back when the child starts in a new process. Each attempt is a span of its
own; the attempts of one request share a series and are joined to the request and budget
records by their receipt. `TraceHook` copies the current ids into the run's audit; it adds
nothing to the conversation or to provider headers.

The example ends by printing the parent's trace, each span under its parent with
the state it ended in: `parent.run`, then `child.activation` under it, then two
`model.attempt` spans that ended `error` and `response`. The new process stands
for a worker that starts again after a crash; the crash itself, and marking the
old span interrupted, are in [the tracing tests](../tests/test_tracing.py).

When two callers wait on one shared operation, the operation starts a new root that
links to both; giving it two parents would merge two separate trees. After its owner
stops, recovery marks an unfinished span interrupted. Recovering the child and settling
unknown token usage are separate actions for the host.

## Connect it

```python
agent = Agent(hooks=[Budget(5000, reserve_output=256), Trace()])
report = run_eval(agent, tasks, prepare=reset_world,
    observe=read_backend_state, grade=check_actual_outcome)
# Fixture runs validate the harness, not live model quality.
```

`run_eval` calls `prepare(task, trial)`, `observe()` and `grade(record)` when they are given. A `Trial` keeps
the run's audit and the JSON environment. `Trace` adds a fingerprint of each request to the audit; `Budget`
checks each model request against the reported usage, the estimated input and the output limit.

Read the implementation in [evals.py](../agent/ext/evaluation/evals.py) and
[observability.py](../agent/ext/evaluation/observability.py), and the
[contract reference](reference/trajectory.md).

## Boundaries

- Nothing here sets provider cache control or infers a cache hit. No exact tokenizer is used for the sizes it
  estimates, and no budget is a hard spending ceiling.
- Nothing resets the environment on its own: the application supplies the reset, the observation and the graders.
- A shared allowance covers only the clients that bind its observer: every chat client and every
  [native decision client](reference/decisions.md#share-native-decision-admission-with-chat) must bind it
  explicitly, or it spends outside the allowance.
- A fixture run tests the harness; it is not a benchmark of a live model.
