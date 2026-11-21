# Phase 5: Evaluation

Run versioned tasks against an agent several times, check each final answer,
and report outcomes, pass rates and the usage every run cost.

## Run it

After the [setup](../README.md#quickstart), run the offline example:

```bash
uv run python -m examples.09_eval --offline
```

It runs the three tasks in [evals/arithmetic.json](../evals/arithmetic.json)
three times each. Scripted replies stand in for a model; they always add and never call
`multiply`, answer 15 instead of 14 once, and lose their connection once, so
every outcome appears:

```text
source: fixture eval_fixture
trials per task: 3

add-nested v1  max_turns 5
  passed 2  failed 1  budget_exceeded 0  error 0
  pass@1 0.67  pass@3 1.00  pass^3 0.00
  requests 9  prompt tokens ?  completion tokens ?  cost ?
  time median 0.0 s  longest 0.0 s  tokens per pass ?
  trial 2: failed: equals '14'
add-nested-tight v1  max_turns 2
  passed 0  failed 0  budget_exceeded 3  error 0
  pass@1 0.00  pass@3 0.00  pass^3 0.00
  requests 6  prompt tokens ?  completion tokens ?  cost ?
  time median 0.0 s  longest 0.0 s  tokens per pass -
  trial 1: budget_exceeded: agent did not finish within 2 model turns
  trial 2: budget_exceeded: agent did not finish within 2 model turns
  trial 3: budget_exceeded: agent did not finish within 2 model turns
multiply v1  max_turns 5
  passed 0  failed 2  budget_exceeded 0  error 1
  pass@1 0.00  pass@3 -  pass^3 -
  requests 6  prompt tokens ?  completion tokens ?  cost ?
  time median 0.0 s  longest 0.0 s  tokens per pass -
  trial 1: failed: equals '45'
  trial 2: failed: equals '45'
  trial 3: error: APIConnectionError: simulated connection failure

mean over tasks: pass@1 0.22  pass@3 0.50 (2 of 3 tasks)  pass^3 0.00 (2 of 3 tasks)
```

The report names its source. A fixture run checks the task file, the checks and
the report; it says nothing about a model. Omit `--offline` to evaluate the
configured model; `--trials`, `--tasks` and `--record results.jsonl` change the
run. The scripted replies carry no usage, so token and cost totals show `?`, and they answer at once, so
every time is 0.0 s. Tokens per pass share the tokens of every trial, failed ones too, among the passes;
`-` means no trial passed. The time is the median trial's, beside the longest: one slow trial moves a mean
but not the median.
When every request reports `prompt_tokens_details.cached_tokens`, the prompt
tokens show how many of them the provider served from its cache.

## Write a task

```json
{"tasks": [{
  "id": "add-nested", "version": 1,
  "prompt": "Compute (2 + 3) + (4 + 5). Return only the final integer.",
  "max_turns": 5,
  "expect": [{"type": "equals", "value": "14"}]
}]}
```

`version` is an integer or a string: change it when revising a task whose results
are already used for comparisons. `max_turns` is the request
budget, the same limit `Agent.run()` takes (default 10). Each check in `expect`
applies to the final answer, and all must hold:

| Type | Passes when |
| --- | --- |
| `equals` | the answer is exactly `value` |
| `contains` | `value` appears in the answer |
| `regex` | `re.search(value, answer)` finds a match |

Add `"ignore_case": true` to any check. `EvalTask` rejects invalid fields,
empty check values and invalid regular expressions; `load_tasks()` also rejects
unknown task fields and duplicate ids before anything runs. The model,
tools and system prompt are not part of a task: they come from the `Agent` you
pass, as they do for sessions.

## Run tasks from code

```python
from agent import Agent
from agent.ext.evals import format_report, load_tasks, run_eval

agent = Agent.from_files(compact_at=None)
report = run_eval(agent, load_tasks("evals/arithmetic.json"), trials=3, record="results.jsonl")
print(format_report(report))
```

Each trial is `agent.run(prompt, session=JSONSession(), compact_after_run=False,
max_turns=...)` with a new in-memory session, so trials cannot see each other.
A long trial is compacted before a request; it skips compaction after the final
answer because that session will not be used again. `compact_at` and
`context_window` come from the `Agent`; the example passes `compact_at=None`, so
it never compacts. `fixture(task, trial)` returns the scripted replies for one
trial, a function that a `ScriptedClient` calls in place of the API;
[_offline.py](../examples/_offline.py) has the one the example uses. An agent
with subagents passes them as `run_eval(..., subagents=...)`, so each trial
closes its children and counts their usage.

## Outcomes

| Outcome | Raised or returned | Counts toward pass rates |
| --- | --- | --- |
| `passed` | an answer that passes every check | yes |
| `failed` | an answer that fails a check, or an `AgentError` such as a refusal, a truncated answer or a request too large for the context window; the report names the reason | yes |
| `budget_exceeded` | `MaxTurnsExceeded` or `TokenBudgetExceeded`: the turn or token budget ran out before a final answer | yes, as not passed |
| `error` | an `APIError`: a lost connection, an HTTP error, an unparsable response or missing configuration, such as a token budget that cannot be enforced; or a grader that raised on a passing run | no, reported separately |

The first three describe the agent: a refusal or a run that outlasts its budget
is a result about the model as much as a wrong answer is. An error describes the
run: a trial whose request never got through should not lower the pass rate.
Other exceptions, such as a fixture bug or Ctrl+C, stop the evaluation.

## Pass rates

With `n` scored trials of a task, `c` of them passed:

| Rate | Meaning | Estimate |
| --- | --- | --- |
| pass@k | at least one of k trials passes | `1 - C(n-c, k) / C(n, k)` |
| pass^k | all k trials pass | `C(c, k) / C(n, k)` |

Both average over every way to pick k of the n trials. pass@1 and pass^1 are
the success rate; as k grows, pass@k rises and pass^k falls. `add-nested`
passed 2 of 3 trials: some attempt succeeds (pass@3 = 1.00), but three attempts
in a row do not (pass^3 = 0.00). A task with fewer than k scored trials has no
estimate (`-`); the means over tasks say how many tasks they cover.

## Usage

`requests` counts every response received, including one that was billed and
then rejected: the second response of each `add-nested-tight` trial still asked
for tools on its last permitted turn. For this, an `APIError` or `AgentError`
carries its run, usage and history included, as `error.run`; see the
[agent loop reference](reference/agent-loop.md#the-run-and-the-error-that-stops-it). A request with neither a
usable response nor partial usage, like the lost connection, adds nothing. Token
and cost totals follow the rule of the other examples: a total is `?` if any
request omits the field.

When a trial compacts, `summaries` follows `requests` and counts the summary
requests that [sessions](reference/sessions.md#compaction-trigger) describes;
their tokens and cost are part of the totals. Each record lists their usage in
`compaction_usage`. An agent with [subagents](phase5-subagents.md#usage-and-records)
adds `subagents N`, and its children's requests and summaries to the totals.

## Records

`record=path` appends one JSON line per finished trial, before the next starts,
so an interrupted evaluation keeps the trials it completed. Besides the outcome,
answer, failed checks, error, turns, usage, summary usage, the records of its
subagents, with their own usage and summary usage, and duration, each line
holds the trial's conversation, as τ-bench and Inspect AI keep theirs. Text
UTF-8 cannot hold, such as a lone surrogate, is written as a `\uXXXX` escape:

- `messages` is the history the run produced: the system prompt, if the agent
  has one, the user input, then every completed batch. A failed run keeps its completed batches, like a session.
- `pending_calls` lists the calls a model made on its last permitted turn,
  which the budget left unexecuted. That response is not part of `messages`.

The first `add-nested-tight` trial of the example, with its messages reduced to
their roles:

```json
{"task": "add-nested-tight", "trial": 1, "outcome": "budget_exceeded",
 "messages": ["system", "user", "assistant", "tool", "tool"],
 "pending_calls": [{"id": "c", "type": "function", "function": {"name": "add", "arguments": "{\"a\": 5, \"b\": 9}"}}]}
```

The file is opened before the first trial, so a bad path fails before any
request. It is appended to, never replaced; a missing final newline is added.
Running again adds new lines, and the report covers only the current run.

## Boundaries

- The original task-file checks read the final answer. [Phase 16](phase16-trajectory.md)
  adds application-provided trajectory/environment graders, snapshots and reset callbacks.
- Trials run one at a time, with no retry of errors; only a trial's own
  subagents run alongside it.
- No one approves calls during an evaluation: a tool marked `needs_approval`,
  such as `run_command` without an isolating sandbox, is rejected and the
  model receives `Rejected`.
- Records hold whole conversations, including tool results such as fetched
  pages or command output; keep them where that content may be stored.
- Live results depend on the model, its temperature and the provider;
  three trials make a coarse estimate.
- Usage covers the agent's requests, summary requests made before a model
  request, and the requests of its [subagents](phase5-subagents.md#usage-and-records);
  no summary is requested after the final answer.
- A task version is a label. Nothing detects a changed task whose version was
  not changed.

## Design notes

These projects were read on 2026-10-14 at the commits shown:

- Inspect AI, 0dfd986, [scores samples that hit a limit](https://github.com/UKGovernmentBEIS/inspect_ai/blob/0dfd986732b3/docs/setting-limits.qmd)
  (usually as incorrect) and [does not score samples that fail with an error](https://github.com/UKGovernmentBEIS/inspect_ai/blob/0dfd986732b3/docs/handling-errors.qmd); its `Task.version` distinguishes changes to
  a task. Its `pass_at` and `pass_k` reducers implement the two estimators.
- [τ-bench, 59a200c](https://github.com/sierra-research/tau-bench/blob/59a200c6d575/tau_bench/run.py)
  introduced pass^k to measure reliability over repeated trials
  ([arXiv 2406.12045](https://arxiv.org/abs/2406.12045)); pass@k is from
  [Chen et al. 2021](https://arxiv.org/abs/2107.03374).
- [OpenAI Agents SDK, 24ebf1c](https://github.com/openai/openai-agents-python/blob/24ebf1cb0f4b/src/agents/exceptions.py)
  attaches run data, including usage, to its own exceptions; this cookbook
  attaches the whole run, as `error.run`, to both API and agent errors.

Read [evals.py](../agent/ext/evals.py) for the runner and
[09_eval.py](../examples/09_eval.py) for the example. Further extensions are
listed in the [roadmap](../ROADMAP.md).


[Phase 16](phase16-trajectory.md) extends this harness through optional
`prepare(task, trial)`, `observe()` and `grade(record)` callbacks. Observation runs
after cleanup; grading errors stay outside the scored denominator. Trace metadata
is stored on `Trial.audit`, and JSON environment evidence on `Trial.environment`.
