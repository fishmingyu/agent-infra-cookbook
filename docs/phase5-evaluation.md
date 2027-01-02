# Evaluation

Run versioned tasks against an agent several times, check each final answer,
and report outcomes, pass rates with their standard error, what kept each
failed trial from passing, and the usage every run cost.

## One task, three trials

After the [setup](../README.md#quickstart), run one task three times:

```bash
uv run python -m examples.86_repeated_trials
```

```text
trial 1: answers 'Saved.', the folder holds reports/july.md: passed
trial 2: answers 'Saved.', the folder holds nothing: failed
trial 3: answers 'Saved.', the folder holds reports/july.md: passed
pass rate: 2 of 3, 67%
at least one of 3 passes, pass@3: 100%
all 3 pass, pass^3: 0%
```

The task is to save July's report. A model picks each word by chance among the
likely ones, so the same request can end in two ways. Here the replies are
scripted to differ: in trial 2 no tool is called and the answer is "Saved." all
the same. A single run would have shown an agent that works or one that does
not, whichever it happened to be. The share of trials that pass, the **pass
rate**, says how often it works; here it says nothing about a model. The other
two numbers answer other questions. pass@3 says whether at least one of three
tries works, which matters when you can ask again; pass^3 says whether all three
do, which matters when nobody checks the result.

Each trial starts from an empty folder and a new session, so trial 2 cannot pass
on the report trial 1 left. When its run is over, a **grader**, a function of the
application's, looks in the folder and says what is missing. The answer decides
nothing here, and the grader changes nothing in the run. A check that acts
inside a run, and can send its answer back, is a [done check](phase28-done-check.md).

## Three tasks from a file

A task can also be checked by its answer alone, and a file can hold several:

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
  trial 2: failed: equals '14'
add-nested-tight v1  max_turns 2
  passed 0  failed 0  budget_exceeded 3  error 0
  pass@1 0.00  pass@3 0.00  pass^3 0.00
  requests 6  prompt tokens ?  completion tokens ?  cost ?
  trial 1: budget_exceeded: agent did not finish within 2 model turns
  trial 2: budget_exceeded: agent did not finish within 2 model turns
  trial 3: budget_exceeded: agent did not finish within 2 model turns
multiply v1  max_turns 5
  passed 0  failed 2  budget_exceeded 0  error 1
  pass@1 0.00  pass@3 -  pass^3 -
  requests 6  prompt tokens ?  completion tokens ?  cost ?
  trial 1: failed: equals '45'
  trial 2: failed: equals '45'
  trial 3: error: APIConnectionError: simulated connection failure

mean over tasks: pass@1 0.22  pass@3 0.50 (2 of 3 tasks)  pass^3 0.00 (2 of 3 tasks)
standard error of pass@1, clustered by task: 0.22
not passed, by trace: wrong result 3, out of turns 3, unscored 1
```

The report names its source. A fixture run checks the task file, the checks and
the report; it says nothing about a model. Omit `--offline` to evaluate the
configured model; `--trials`, `--tasks` and `--record results.jsonl` change the
run. The scripted replies carry no usage, so token and cost totals show `?`.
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

A file may also carry a `canary` beside its tasks, as the files in
[evals/](../evals/) do: a string asking that the file stay out of training
corpora, as Terminal-Bench marks its task files. It is checked as a nonempty
string and never sent to the model. It asks a crawler; it cannot stop a model
that reads the file, or a corpus that ignores it.

Add `"ignore_case": true` to any check. `EvalTask` rejects invalid fields,
empty check values and invalid regular expressions; `load_tasks()` also rejects
unknown task fields, duplicate ids and a task without a check before anything
runs. A task made in code may leave `expect` out when the evaluation has a
grader, as example 86's does; with neither, `run_eval()` raises `ValueError`
before anything runs, since its trials would pass whatever a run did. The model,
tools and system prompt are not part of a task: they come from the `Agent` you
pass, as they do for sessions.

## Run tasks from code

```python
from agent import Agent
from agent.ext.evaluation.evals import format_report, load_tasks, run_eval

agent = Agent.from_files(compact_at=None)
report = run_eval(agent, load_tasks("evals/arithmetic.json"), trials=3, record="results.jsonl")
print(format_report(report))
```

Each trial is `agent.run(prompt, session=JSONSession(), compact_after_run=False,
max_turns=...)` with a new in-memory session, so trials cannot see each other.
A long trial is compacted before a request; it skips compaction after the final
answer because that session will not be used again. `compact_at` and
`context_window` come from the `Agent`; the example passes `compact_at=None`, so
it never compacts.

`fixture(task, trial)` returns the scripted replies for one
trial, a function that a `ScriptedClient` calls in place of the API;
[_offline.py](../examples/_offline.py) has the one the example uses. An agent
with subagents passes them as `run_eval(..., subagents=...)`, so each trial
closes its children and counts their usage.

[Outcomes and resource evidence](phase16-trajectory.md) extends this harness with three optional
callbacks: `prepare(task, trial)`, `observe()` and `grade(record)`. `observe()` runs after the trial's
cleanup, and a grader that raises turns a pass into an unscored `error`. The run's audit is kept on
`Trial.audit`, and the JSON `observe()` returns on `Trial.environment`.

[Benchmarks](phase25-benchmarks.md) builds on those callbacks: a coding task is validated before
its trials and its patch graded on a fresh copy, as SWE-bench does, and a run is graded by the
folder it leaves, as OSWorld and τ-bench grade a final state.

## Outcomes

| Outcome | Raised or returned | Counts toward pass rates |
| --- | --- | --- |
| `passed` | an answer that passes every check, the task's and the grader's | yes |
| `failed` | an answer that fails a check, the task's or the grader's, or an `AgentError` such as a refusal, a truncated answer or a request too large for the context window; the report names the reason | yes |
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

## Standard error

Trials of one task share its difficulty, so they are not independent: three
trials of one task say less than one trial each of three tasks. The report's
standard error of pass@1 therefore takes the task as its unit. With `T` tasks
that have a scored trial, `p_t` the share of task `t`'s scored trials that
passed and `p̄` their mean, the report's pass@1:

```text
SE = sqrt( Σ (p_t − p̄)² / (T (T − 1)) )
```

This is the cluster-robust (Liang-Zeger) variance of `p̄`, with clusters the
tasks, times the small-sample factor `T / (T − 1)`; that factor is what turns
the divisor `T²` into `T (T − 1)`. In the example the rates are 2/3, 0 and 0
around 2/9, so the squares sum to 24/81 and `SE = sqrt(24/81 / 6) = 2/9 ≈ 0.22`.

Counting the 8 scored trials as independent would give
`sqrt(0.25 · 0.75 / 8) ≈ 0.15`, as if three trials of a task were three
tasks. With one trial per task it is `sqrt(p̄(1 − p̄) / (T − 1))`. A single
task gives `-`: there is nothing to cluster over, however many trials it has.
`EvalReport.standard_error()` returns the number.

[Hugging Face](https://huggingface.co/blog/agentic-evals) (23 Nov 2026) reports the same choice
for 8 tasks of 3 rollouts each: a mean of 0.46 with a standard error of about
0.11 "when rollouts are clustered by task".

## Comparing two versions

Is the new prompt better than the old one? Each side's pass rate would come out
a little different on another run, so the question is whether the difference is
larger than that. Two published sets of rules say how to find out:
[Pi's documentation evals](https://github.com/earendil-works/pi/blob/65caf26a5a1b7304253c767b6c214742d8b68a92/packages/evals/README.md),
which run Pi's agent with and without its own documentation, and
[pstack's benchmark checklist](https://github.com/cursor/plugins/blob/6806285baa693aa11896f68bdb1b9d12d54ff779/pstack/skills/benchmark-checklist/SKILL.md),
written for speed measurements. Both were read on 2026-12-31.

- **Alternate the sides.** pstack runs A, B, A, B, so that warmup, caches "and
  drift favor neither"; Pi alternates their order by run number "to reduce order
  bias".
- **Run each side more than once.** pstack asks for at least 5 runs a side. Pi
  runs one unless told otherwise, and says "One repetition cannot establish
  stability."
- **Count a pair only when both sides have a score.** In Pi one pair without
  them withholds the headline pass rates of its whole set.
- **Show the spread beside the difference.** "A gap smaller than the run-to-run
  variation is no measurable difference" (pstack).

`run_eval` runs one agent, so the application alternates. Here `agents` holds
the two and `tasks` what both are asked:

```python
pairs = []
for number in range(5):
    order = ("old", "new") if number % 2 == 0 else ("new", "old")
    pairs.append({name: run_eval(agents[name], tasks, record=f"{name}.jsonl") for name in order})

def finished(report):
    return not any(task.count("error") for task in report.tasks)

scored = [pair for pair in pairs if all(finished(report) for report in pair.values())]
rates = {name: [pair[name].pass_at(1) for pair in scored] for name in agents}
```

A pair in which either side has an `error` is left out: `pass_at(1)` drops that
trial, so the side that lost a connection would be averaged over fewer tasks
than the other. Then compare the medians of the rates that are left, and print
both ranges.

## Failures by trace

A score counts the trials that did not pass and says nothing of why.
`failure_cause(trial)` reads one trial's record and names the first of these
that holds, and the report's last line counts them:

| Cause | The record shows |
| --- | --- |
| `unscored` | the outcome is `error`: the run never got a score |
| `out of turns`, `out of tokens` | a budget stopped the run; `run_trial` records `turns` only for the turn budget |
| `stopped` | an `AgentError`, such as a refusal, ended the run without an answer |
| `no action` | the run answered without calling any tool |
| `tool error: <type>` | the first call whose execution failed, by the type of its error, such as `ModuleNotFoundError` |
| `unverified` | the run acted, its tools worked, and its own [done check](phase28-done-check.md) had failed on the answer it kept |
| `wrong result` | the run acted, its tools worked, and a check of the trial failed |

A tool error is read from `Trial.audit`, where each call's execution says
whether it failed, and its type from that call's result; a result cut to its
size limit leaves `tool error` without a type. A done check is one the agent
was given, and it rules on an answer before the trial does. Its rulings are in
the same audit, and the last one decides: a done check that could not run, or
that only observes, leaves `wrong result`. In the example, `add-nested`
trial 2 and both `multiply` failures added and answered wrongly, the tight
task ran out of turns three times, and the lost connection is unscored.
[Outcomes and resource evidence](phase16-trajectory.md#which-failure-was-it) tells apart, that way,
the five trials of one task that did not pass.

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

- A task file's checks read only the final answer. [Outcomes and resource evidence](phase16-trajectory.md)
  adds graders the application provides, which read the run's record or the environment it leaves, and
  callbacks that reset the environment and read it back.
- Trials run one at a time, with no retry of errors; only a trial's own
  subagents run alongside it.
- No one approves calls during an evaluation: a tool marked `needs_approval`,
  such as `run_command` without an isolating sandbox, is rejected and the
  model receives `Rejected`.
- Records hold whole conversations, including tool results such as fetched
  pages or command output; keep them where that content may be stored.
- Live results depend on the model, its temperature, the harness and the
  provider; three trials make a coarse estimate, and the standard error says
  how coarse only across tasks, never across trials of one task.
- `failure_cause` names the first cause it finds; a trial can have more, and
  only its messages show them all.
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

Read on 2026-11-26: [Hugging Face, "How to build and maintain an agentic
evaluation"](https://huggingface.co/blog/agentic-evals) (23 Nov 2026) clusters rollouts by task for
its standard error, linking Miller's [arXiv 2411.00640](https://arxiv.org/abs/2411.00640);
it gives no formula, so the one above is the textbook cluster-robust estimate,
not theirs. It also reads traces to group failures by cause, which
`failure_cause` does for the records this harness keeps.

Read [evals.py](../agent/ext/evaluation/evals.py) for the runner, and
[86_repeated_trials.py](../examples/86_repeated_trials.py) and
[09_eval.py](../examples/09_eval.py) for the examples.
