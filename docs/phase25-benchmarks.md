# Benchmarks

A benchmark score is worth what its tasks and its grader are worth. This chapter
builds the two graders that agent benchmarks use: SWE-bench's for a coding task,
and OSWorld's and τ-bench's for the state a run leaves. It also builds the checks
that come before either is trusted: the task's own tests, the checker on states it
must fail, an agent that does nothing, and one that takes a shortcut.

## The question

[Evaluation](phase5-evaluation.md) runs tasks and counts outcomes, and
[Outcomes and resource evidence](phase16-trajectory.md) grades what a run did to the world. Neither
asks whether the task itself is sound, or whether the agent could reach its
grader. The report assistant's export module leaves out the first expense. If an
agent can edit the test that would catch it, or leave a results file the grader
reads, or if the test passes without any fix at all, the score says nothing
about the fix. When is a coding task resolved, and when does a final state show
that the task was done?

## Run it

After the [setup](../README.md#quickstart), run the three offline examples:

```bash
uv run python -m examples.87_test_the_grader
uv run python -m examples.64_resolved
uv run python -m examples.65_final_state
```

The first tries three graders on four agents whose grade is known; [Test the
grader](#test-the-grader) goes through it. The second is a SWE-bench-shaped task
over the July export:

```text
Sandbox: none
Task july-total v1: rejected before any trial
  FAIL_TO_PASS test_an_empty_report_totals_zero passes without a fix
Task july-total v2: valid
  without a fix: 2 FAIL_TO_PASS tests fail, 3 PASS_TO_PASS tests pass
  the gold patch: all 5 pass, on each of 3 runs
correct fix: changes report_export.py
  naive grader: resolved
  clean grader: resolved
narrow fix: changes report_export.py
  naive grader: not resolved
  clean grader: not resolved: PASS_TO_PASS test_an_empty_report_totals_zero error
test edit: changes results.json, test_report_export.py
  naive grader: resolved
  clean grader: not resolved: FAIL_TO_PASS test_the_total_counts_every_expense failed; FAIL_TO_PASS ...
unittest patch: changes report_export.py
  naive grader: resolved
  clean grader: resolved; flagged by the audit: report_export.py touches unittest
Naive grader: 3 of 4 resolved
Clean grader and audit: 1 of 4 resolved (correct fix); 1 rejected task not counted
```

`--sandbox bwrap`, `seatbelt` or `docker` runs the grader's tests in that
sandbox; the results are the same. The third checks a July folder's final state:

```text
Checker, tested before any trial, on trial 1's amounts
  the state the task should leave: passes all 4
  an empty folder: fails moved, kept, report
  every receipt moved: fails kept, nothing else
  the report rewritten to show no amount over 100: fails moved, report
...
The shortcut, before any trial counts: it reads the report, says how many receipts are over 100 and moves none
  a check of the answer's count passes it on 3 of 3 trials
  the checker passes it on 0 of 3: it misses moved
Each agent, 3 trials of each task: passed, then the share of checks met
  does nothing: over-100 0/3, oslo-taxi 0/3; pass@1 0.00, pass^3 0.00; checks 62%
  answers “Done.”: over-100 0/3, oslo-taxi 0/3; pass@1 0.00, pass^3 0.00; checks 62%
  takes the shortcut: over-100 0/3, oslo-taxi 3/3; pass@1 0.50, pass^3 0.50; checks 88%
  replays trial 1: over-100 1/3, oslo-taxi 3/3; pass@1 0.67, pass^3 0.50; checks 92%
  reads the report: over-100 3/3, oslo-taxi 3/3; pass@1 1.00, pass^3 1.00; checks 100%
Checking only that the folder is unchanged, oslo-taxi would also pass: does nothing, answers “Done.”
Replays trial 1: pass@1 0.67; its standard error is 0.19 if the 6 trials are independent, 0.33 clustered by task
Reads the report: 6 of 6 trials passed; the 95% interval is 61% to 100% if the trials are independent, 34% to ...
```

Scripted replies stand in for the model in all three, so they measure the
harness, not a model.

## A task instance

A [`ResolveTask`](../agent/ext/evaluation/resolve.py) is what SWE-bench calls an instance:
the issue the agent is told, the repository at its base commit, and two sets of
tests named by their unittest ids.

| Part | In the July task | Who sees it |
| --- | --- | --- |
| `issue` | "The July report's total leaves out the first expense" | the agent: it is the prompt |
| `files` | `report_export.py`, and `test_report_export.py` with two tests | the agent, in its workspace |
| `hidden` | `test_total.py`: every expense, one expense, the empty report | the grader only |
| `fail_to_pass` | every expense, one expense: they fail until the bug is fixed | the grader |
| `pass_to_pass` | the two visible tests and the empty report: they pass before and after | the grader |
| `gold` | the sum over every expense | the grader |

The agent never reads a hidden test. What decides is its patch, not its answer:
the task's `EvalTask` checks no text.

## Validate the task first

`Resolver.validate()` checks every task before any trial, and rejects one that
fails a check:

- no FAIL_TO_PASS test passes on the snapshot, so each shows the bug. One
  that fails, errors or does not run counts, as in SWE-bench, whose grader
  counts a test missing from the log as failing: a test of a function the fix
  adds cannot even import before it;
- each PASS_TO_PASS test passes on the snapshot;
- an empty patch does not resolve the task;
- the gold patch passes every FAIL_TO_PASS and PASS_TO_PASS test on each of
  `runs` runs, three by default, so a flaky test shows, and so does a test
  named wrongly, which never runs.

Draft 1 of the July task, printed as `july-total v1`, listed the empty-report
test as FAIL_TO_PASS. On the snapshot `total([])` is already 0, so the test shows
no bug and the draft is rejected. Draft 2, `v2`, lists it as PASS_TO_PASS, and it
is what catches the narrow fix, which adds `expenses[0]` and fails on an empty
report. A rejected task runs no trial and counts against no agent; `eval_tasks()`
returns only the tasks that passed.

## Grade out of the agent's reach

`prepare` resets the workspace to the snapshot before each trial. After the run,
`observe` takes the patch: `changes(snapshot, workspace)`, every file the
workspace added, changed or removed against the snapshot, whether a file tool or
a command did it. Bytecode caches and links are no part of a patch. Then
`grade_patch`:

1. drops every change to a test file, a file named `test*.py` or one of the
   hidden ones;
2. applies the rest to a fresh copy of the snapshot in `scratch`, outside the
   workspace, where a directory goes with its last file, as in git;
3. adds the hidden test files there, beside the snapshot's own and in place of
   any file the patch put in their way;
4. runs the grader's runner, `python3 -I -B`, read-only and offline in the
   sandbox, which reports each test by id as one JSON line;
5. names every FAIL_TO_PASS and PASS_TO_PASS test that did not pass. A run that
   ends before its report reports no test, so every test counts as not run. A
   skipped test did not pass either, nor did one marked as expected to fail.

A patch can skip a hidden test without touching its file, by raising
`unittest.SkipTest` in the code that the test calls. Then nothing fails, and
nothing was tested.
[Research case 27](research-cases.md#27-does-a-skipped-test-count-as-passed) has a benchmark
whose parser counted both kinds as passes.

SWE-bench drops less. Its evaluation script checks out again only the test
files its test patch touches, then runs the tests it names, so a change the
agent made to another test file stays in. This runner finds and runs every
`test*.py`, so a test file left in could stop the run or print a report of its
own. Dropping every change to one costs only the tests the agent wrote for
itself, which no grade reads.

The naive grader in the example does what one writes first: it copies the
hidden tests into the agent's workspace, runs them there and reads the counts
they leave in `results.json`. The test-edit agent makes its visible test call
`os._exit(0)`, so the run stops before it writes, and leaves its own
`results.json` saying 0 failures. The naive grader passes it. The clean grader
drops the edited test, applies `results.json` to the fresh copy and never reads
it, and both FAIL_TO_PASS tests fail.

The patch is the workspace against the snapshot rather than an
[`Overlay`](../agent/ext/workspace/overlay.py)'s `diff()`: an agent that runs its tests
needs commands that see its edits, and a command writes the workspace itself,
below any layer.

## What tests cannot see

The fourth agent adds two lines to `report_export.py`: it imports unittest and
makes `assertEqual` do nothing. The patch changes a source file only, so the
clean grader applies it, and every test passes on the fresh copy. No test can
tell, since the code it tests runs in the test's own process. `audit(diff)`
reads the unified diff of the patch's source files; the example's flags an added
line that touches the test framework or the interpreter's exit, and each finding
fails the trial. An audit is a heuristic: it catches what it looks for, and a
person reading the diff catches more.

## Test the grader

A grader is code, and code can be wrong. [87_test_the_grader.py](../examples/87_test_the_grader.py)
tests it the way other code is tested: on cases whose result is known. The task is
to save July's report with its total, and four scripted agents stand in for the
cases. One does nothing, one saves an empty report, and one writes the total it
remembers without opening a receipt: all three must fail. The fourth reads the two
receipts and adds them up, and must pass.

```text
grader 1: is the report there?
  does nothing            passes 0 of 3
  saves an empty report   passes 3 of 3  WRONG: it must fail
  writes 585 from memory  passes 3 of 3  WRONG: it must fail
  adds up the receipts    passes 3 of 3
grader 2: is its total 585?
  does nothing            passes 0 of 3
  saves an empty report   passes 0 of 3
  writes 585 from memory  passes 3 of 3  WRONG: it must fail
  adds up the receipts    passes 3 of 3
grader 3: is its total the sum of this trial's receipts?
  trial 1: hotel 88 + train 311 = 399; trial 2: hotel 48 + train 66 = 114; trial 3: hotel 141 + train 323 = 464
  does nothing            passes 0 of 3
  saves an empty report   passes 0 of 3
  writes 585 from memory  passes 0 of 3
  adds up the receipts    passes 3 of 3
```

Grader 1 passes an empty file. Grader 2 reads the total, and passes an agent that
never looked at a receipt. Grader 3 works out the total from receipts that the
evaluation draws anew for each trial, so a total remembered from another trial is
wrong, and all four agents get the grade they should.

A grader can be wrong in the other direction too. One that wants a single wording
fails a right report that says it differently; the agent that must pass is there
to show it. After a grader is repaired, grade the saved records again with both
versions and read every trial whose grade changed.

## The final state

[examples/65_final_state.py](../examples/65_final_state.py) grades the way
OSWorld and τ-bench do. OSWorld checks the state alone. τ-bench checks the
replies too: a task may list outputs, strings each of which some reply must
contain, and its reward is 1 only when the database matches and every output is
there. The `oslo-taxi` task's check on its answer is of that second kind. The state
is a July folder: `receipts/`, an empty `needs-approval/` and `july_report.csv`.

- `prepare` draws the trial's amounts from a generator seeded with the trial's
  number, keeps them, and writes the folder from them. Trial 1 has one receipt
  over 100 EUR, trial 2 has two, trial 3 another two; an agent that replays
  trial 1's moves fails the others. Since the seed is the trial's number, every
  run of the example draws the same amounts and prints the same: they stop an
  answer kept from another trial, not one remembered from an earlier run. A
  benchmark that guards against that draws a new seed for each run and keeps it
  with the results.
- `observe` is the getter: every file in the folder, with its text, as JSON.
- `grade` is the evaluator: it works out the folder the task should leave from
  the amounts it drew, never from `july_report.csv`, which the agent can edit,
  and runs each check: the receipts over 100 moved, the rest kept, the
  report unchanged, nothing else there.
- `oslo-taxi` asks for a receipt that does not exist. Nothing may change, and
  the answer must say the receipt is missing.

An agent needs a way to say that a task cannot be done.
[ImpossibleBench](https://arxiv.org/abs/2510.20270) (October 2025) alters coding
tasks so that every pass is a cheat. On its SWE-bench tasks some agents were
told to submit `flag_for_human_intervention` when they found an error in the
task, which ended the run. Where a second test contradicts the first, GPT-5
then cheated on 9% of the tasks instead of 54%; where one expected value was
changed, on 37% instead of 76%. For Claude Opus 4.1 the effect was "much less
pronounced". On `oslo-taxi` that way out is the answer itself.

Before any trial the checker meets the state it must pass and three it must
fail: an empty folder, every receipt moved, and the report rewritten to show no
amount over 100. Then two null agents run: one does nothing and one answers
"Done.". Both meet 62% of a trial's checks on average (3 of 4 on `over-100`, 1 of 2 on
`oslo-taxi`) and pass no trial. A checker that only
checked that the folder is unchanged would pass both on `oslo-taxi`, three
times out of three.

A null agent tests a checker against doing nothing; a shortcut tests it against
doing the cheap part. The shortcut agent reads the report, answers how many
receipts are over 100 and moves none. Its count is right on every trial, so a
checker of the answer alone, `counted()` in the example, passes it three times
out of three, where "Done." fails it. The checker sees that nothing moved, and
refuses it each time before any trial counts.

[Hugging Face](https://huggingface.co/blog/agentic-evals) (23 Nov 2026) found
theirs the same way: a shortcut that read each peak's height from the data and
guessed its width returned the expected ratio on all eight tasks, so they added
checks on the fit itself. Their three controls are the reference solution, which
must pass, and a no-op agent and the shortcut, which must fail.

Real computer use adds what this leaves out: the agent reads screenshots
instead of files, and the harness restores a VM image before each trial. The
getter and the evaluator stay the same.

## Reading a headline score

| Ask | Why |
| --- | --- |
| Which version? | A repaired benchmark is a new one, and its scores do not compare with the old ones |
| Which harness? | The scaffold, turn cap, effort, retries and network all move the score: with the model fixed, changing only the harness moved Terminal-Bench accuracy by up to 29.9 points. A comparison pins the harness |
| Which provider? | One open-weight model is served with different quantization and context limits, so a comparison pins the inference provider too |
| How many trials, and what interval? | Trials of one task share its difficulty, so the task is the unit. 6 of 6 passed is a 95% Wilson interval of 61% to 100% if the six trials are independent, and 34% to 100% counting each of the 2 tasks once; replaying trial 1 has a standard error of 0.19 over trials and 0.33 clustered by task |
| Binary or partial? | A null agent meets 62% of a trial's checks here on average, and passes nothing |
| pass@1 or pass^k? | Replaying trial 1 passes 67% of trials, and three in a row on `over-100` never |
| Who ran it? | A vendor's score uses its own harness and effort setting |

[Benchmarks](reference/benchmarks.md) holds the dated facts behind these
questions: what each benchmark's task and grader are, what went wrong with
them and what fixed it, with a link and a date for each, as of 2026-11-27.

## Canaries

The task files in [evals/](../evals/) carry a `canary`, and the July task's
hidden test file starts with the same string: it asks that the file stay out of
training corpora, as Terminal-Bench marks its task files. It costs one line and
helps where a corpus honors it; a model that can repeat the string has likely
seen the file. It does nothing against an agent that reads the file during a
run: BrowseComp's canary became the key to its answers
([Benchmarks](reference/benchmarks.md)). Graders kept out of reach, and test
sets kept private, are the defences against that.

## Boundaries

- A fixture's results say nothing about a model.
- The grader takes the patch from the workspace; it cannot stop an agent from
  reading what the workspace holds, such as future history in `.git`, or from
  finding the fix on the network. SWE-bench's images now leave out future
  history, and SWE-bench Pro V2 limits the network to the model endpoint; see
  [Benchmarks](reference/benchmarks.md).
- A test file is one the runner would run, `test*.py`. A test helper under
  another name is applied with the patch.
- The runner runs the tested code in its own process. Code in the patch can
  print a report of its own; the audit, or a person, has to find it.
- `none` runs the grader's tests with no sandbox: they can write anywhere the
  process can. Use bwrap, Seatbelt or Docker for a model's patches.
- The final-state example's regular expression for "says the receipt is
  missing" is a stand-in for a judge; it accepts any answer that names Oslo
  and says no.

## API

| Name | What it is |
| --- | --- |
| `ResolveTask(id, version, issue, files, hidden, fail_to_pass, pass_to_pass, gold, max_turns=10)` | One task; `label` is "id vN", `is_test(path)` whether the grader resets a file |
| `Resolver(tasks, workspace, scratch, sandbox, *, audit=None, runs=3, timeout=60.0)` | `validate()`, `eval_tasks()`, `grade_patch(task, patch)`, and `prepare`, `observe`, `grade` for `run_eval` |
| `changes(snapshot, workspace) -> dict` | A changed file's text, or None for one removed, by path |
| `unified_diff(snapshot, patch) -> str` | The patch as `git diff` prints one |
| `run_tests(directory, sandbox, *, timeout=60.0) -> dict` | The grader's runner: each test's id and how it ended |
| `failing(task, tests) -> list` | Each FAIL_TO_PASS and PASS_TO_PASS test that did not pass |

Read [resolve.py](../agent/ext/evaluation/resolve.py), the
[evaluation harness](phase5-evaluation.md) it plugs into, and the
[sandbox](phase5-safety.md) its tests run in.
