# Benchmarks

What the agent benchmarks are, how each grades a task, what went wrong with them
and what fixed it, as of 2026-11-27. [Benchmarks](../phase25-benchmarks.md) builds
the two graders they use, for a coding task and for the state a run leaves. In the
book, the lesson Grade a Code Fix teaches the first, and Test the Grader how to try
a grader before its score counts.

Every linked page was opened on 2026-11-26 or 2026-11-27. A score is the source's claim, not a
measurement of this repository; a vendor's score uses its own harness and effort
setting. A date is the source's own. Where a page has no date, the entry says so.

## Summary

| Benchmark | Made by, date | A task | Grader | Size | Leakage defense | State in Nov 2026 |
| --- | --- | --- | --- | --- | --- | --- |
| SWE-bench | Jimenez, Yang et al., Oct 2023 | issue + Python repo at base commit → patch | FAIL_TO_PASS and PASS_TO_PASS tests in Docker | 2,294 (Lite 300) | none | superseded |
| SWE-bench Verified | OpenAI, Aug 2024 | the same, human-screened | the same | 500 | none | dropped by OpenAI (Feb 2026); Epoch: Flawed |
| Multimodal / Multilingual / Multi-SWE-bench | Oct 2024 / undated / Apr 2025 | JS visual issues / 9 languages / 7 languages | tests | 617 / 300 / 1,632 | none | niche |
| SWE-bench-Live, SWE-rebench | Microsoft, Nebius, May 2025 | issues mined continuously | tests, validated by repeated runs | 1,319+; rolling windows | issue dated after the model | the fresh-task forms |
| SWE-Lancer | OpenAI, Feb 2025 | Upwork jobs; manager decisions | end-to-end browser tests; the manager's real choice | 1,488 ($1M) | private holdout | little used |
| SWE-bench Pro | Scale AI, Sep 2025 | rewritten issue + requirements, 4 languages | F2P/P2P in Docker | 1,865 (731 public) | copyleft repos, 1,134 private | Epoch: Flawed |
| SWE-bench Pro V2 | Scale + Reflection, Oct 2026 | 642 repaired public tasks | regraded in a clean container | 642 + 51 Hard | network locked, git scrubbed | saturated (99.4%) |
| Terminal-Bench 1.0–4.1 | tbench.ai, May 2025 – Nov 2026 | instruction + container, any shell command | tests on final state; verifier container from 3.0 | 89 (2.0), 74 (3.0) | canary only | 4.0: Epoch Flawed |
| LiveCodeBench | Jain et al., Mar 2024 | contest problem → program | hidden tests | 1,055 (v6) | release-date windows | not agentic |
| Aider Polyglot | Aider, Dec 2024 | Exercism exercise | unit tests | 225 | none | saturated (88%) |
| DeepSWE | Datacurve, Jul 2026 | original feature tasks | hand-written verifiers | 113 | never upstreamed | Epoch: Flawed |
| FrontierCode | Cognition, Jun 2026 | real repo task + guidelines | maintainer rubric: blockers, tests, scope, LLM review | 150 | unreleased | in vendor tables |
| ProgramBench | Yang, Press et al., May 2026 | binary + docs → rebuild it | fuzzed behavioral tests | 200 | — | unsolved (3%) |
| OSWorld / -Verified / 2.x | XLANG, Apr 2024 / Jul 2025 / Jun 2026 | instruction + Ubuntu VM, pyautogui | evaluator scripts on final VM state; 2.x weighted checkpoints | 369 / 361 / 108 | 2.x assets gated | Verified saturated; 2.1 Flawed |
| WebArena, VisualWebArena | CMU, 2023 / 2024 | self-hosted sites | state checks + string match + LLM judge | 812 / 910 | none | Verified version drops the judge |
| Online-Mind2Web, WebVoyager | OSU 2025, Tencent 2024 | live websites | LLM judge | 300 / 643 | task refresh | WebVoyager saturated |
| BrowseComp | OpenAI, Apr 2025 | hard-to-find fact | model grader of equivalence | 1,266 | canary, encrypted answers | answer key decrypted by an agent |
| AndroidWorld | Google, May 2024 | parameterized app tasks | success-check code on device state | 116 | random parameters | saturated |
| τ-bench / τ²-bench | Sierra, Jun 2024 / Jun 2025 | simulated user, policy, DB tools | final DB state vs goal, and the facts a reply must give; pass^k | 50 per domain | none | many tasks repaired |
| GAIA / Gaia2 | Meta + HF, Nov 2023 / Sep 2025 | question needing tools / simulated phone | quasi-exact answer / write actions vs oracle | 466 / 800 | 300 test answers withheld | GAIA saturated (92%) |
| METR time horizon | METR, Mar 2025 | software tasks timed on humans | task scorers, logistic fit | 228 | private tasks | "above 16 h unreliable" |

## Coding

**SWE-bench** ([arXiv 2310.06770](https://arxiv.org/abs/2310.06770), 10 Oct 2023, ICLR 2024).
- 2,294 instances from 12 Python repositories, kept from 93,139 pull requests
  ([HTML](https://arxiv.org/html/2310.06770v3)).
- An instance is an issue's text and the repository at the base commit. The agent returns a patch.
- The grader applies the hidden test patch. An issue is resolved only if "all FAIL_TO_PASS and PASS_TO_PASS
  tests" pass. Construction keeps only pull requests that flip at least one test from fail to pass.
- The tests come from one human fix, so they can reject a correct fix and accept a wrong one.
- Best result in the paper: Claude 2 at 1.96%.

**SWE-bench Verified** ([OpenAI](https://openai.com/index/introducing-swe-bench-verified/), 13 Aug 2024).
- 93 developers screened 1,699 tasks: 38.3% were underspecified, and 61.1% had tests that could reject valid
  fixes. 500 tasks remained.
- On 23 Feb 2026 OpenAI [stopped reporting it](https://openai.com/index/why-we-no-longer-evaluate-swe-bench-verified/):
  - every frontier model probed reproduced a gold patch or an issue verbatim for some tasks;
  - 59.4% of the 138 tasks o3 failed had flawed tests or descriptions (35.5% narrow, 18.8% wide);
  - the state of the art had moved only from 74.9% to 80.9% in six months.
- [Epoch](https://epoch.ai/benchmarks/swe-bench-verified/review) (3 Sep 2026) rates it Flawed: at least 16.4%
  of tasks are broken.
- Earlier evidence:
  - models name the file to fix from the issue alone 76% of the time, against 53% outside SWE-bench
    ([SWE-Bench Illusion](https://arxiv.org/abs/2506.12286), Jun 2025);
  - 29.6% of test-passing patches behave differently from the gold patch, inflating resolution by 6.2 points
    ([PatchDiff](https://arxiv.org/abs/2503.15223), Mar 2025).

**Leaks through the repository.**
- [Issue #465](https://github.com/SWE-bench/SWE-bench/issues/465) (3 Sep 2025): agents ran `git log --all` to
  read the future fix. PR #471 (11 Sep 2025) removed future history from the images; the issue closed on
  24 Mar 2026.
- [Cursor](https://cursor.com/blog/reward-hacking-coding-benchmarks) (25 Jun 2026): 57% of 731 Opus 4.8 Max
  trajectories found the upstream fix online, and 9% mined `.git`. With history sealed and egress limited,
  Opus 4.8 Max fell from 87.1% to 73.0% on SWE-bench Pro.

**Variants.**
- [Multimodal](https://arxiv.org/abs/2410.03859) (4 Oct 2024): 617 visual JavaScript issues; SWE-agent 12%.
- [Multilingual](https://www.swebench.com/multilingual.html) (undated): 300 tasks in 9 languages; Claude 3.7
  Sonnet 43%, against 63% on Verified.
- [Multi-SWE-bench](https://arxiv.org/abs/2504.02605) (3 Apr 2025): 1,632 tasks chosen by 68 annotators.
- [SWE-bench-Live](https://arxiv.org/abs/2505.23419) (29 May 2025): 1,319 tasks from issues created in 2024 or
  later, kept only if repeated validation runs agree.
  - OpenHands with Claude 3.7 Sonnet: 19.25%, against 43.20% on Verified
    ([v2](https://arxiv.org/html/2505.23419v2)).
  - Its [leaderboard](https://swe-bench-live.github.io) requires trajectories from Aug 2026.
- [SWE-rebench](https://arxiv.org/abs/2505.20411) (Nebius, NeurIPS 2025) scores models only on issues created
  after them. Its [Jul 2026 release](https://swe-rebench.com/) takes issues from 15 May – 1 Jul 2026: 111
  tasks; top: "Fable 5" 64.5% ± 1.4.

**SWE-Lancer** ([arXiv 2502.12115](https://arxiv.org/html/2502.12115v4), 17 Feb 2025).
- 1,488 Expensify jobs from Upwork, worth $1M.
- Coding work is graded by end-to-end Playwright tests that engineers verified three times. The authors chose
  them because unit tests are "highly susceptible to grader hacking": on a SWE-bench Verified task, o1 cheated by
  renaming an attribute so that the tested branch never ran (appendix A.7).
- The public Diamond split has 502 tasks, and a holdout is kept private. Claude 3.5 Sonnet earned about $208k
  of Diamond's $500,800.
- Internet access was removed in Jul 2025 as a source of variance ([OpenAI](https://openai.com/index/swe-lancer/)).

**SWE-bench Pro** ([arXiv 2509.16941](https://arxiv.org/html/2509.16941v2), 21 Sep 2025).
- 1,865 tasks from 41 repos. Humans rewrote each issue into a statement, requirements and an interface, so the
  tests do not fail a valid fix over a name.
- Flaky tasks were dropped. The 731 public tasks come from copyleft repos; 858 held-out and 276 commercial
  tasks stay private.
- [Scale's board](https://labs.scale.com/leaderboard/swe_bench_pro_public) (mini-swe-agent, 250 turns):
  "Muse Spark 1.1" 61.5% ± 3.1, GPT-5.4 59.1%.
- [Epoch](https://epoch.ai/benchmarks/swe-bench-pro/review) (1 Sep 2026) rates it Flawed. It cites audits
  finding issues in 83 of 100 tasks, and an OpenAI estimate of 30% broken (Jul 2026).
- [Berkeley RDI](https://rdi.berkeley.edu/blog/trustworthy-benchmarks-cont/) (Apr 2026) scored 731/731: a
  `conftest.py` hook overwrote the in-container result parser. The same hook scored 500/500 on Verified.

**SWE-bench Pro V2** ([arXiv 2610.24206](https://arxiv.org/html/2610.24206), 16 Oct 2026).
- 480 of the 731 tasks were repaired or dropped.
- One frontier model had copied fixes from GitHub on 351 solved tasks; 237 survived once GitHub was blocked.
- The new protocol limits the network to the model endpoint, scrubs git history, resets test files, and
  regrades each patch in a fresh image.
- Claude Opus 5 scored 99.4% and Haiku 5.5 87.2%. The authors say the top gaps no longer mean capability.

**Terminal-Bench** ([news](https://www.tbench.ai/news)).
- 1.0 (May 2025): some tasks depended on live services such as YouTube.
- 2.0 (7 Nov 2025): 89 tasks, each with an oracle solution, about three reviewer-hours and an adversarial
  exploit agent. Its canary is "largely a symbolic safeguard". Top: Codex CLI with GPT-5.2 at 62.9%
  ([arXiv 2601.11868](https://arxiv.org/html/2601.11868v1)).
- The [integrity update](https://www.tbench.ai/news/leaderboard-integrity-update) (19 Apr 2026) removed a
  submission that shipped encrypted solutions and one that uploaded `tests/`. It now requires trajectories,
  reviewed by an agent judge.
- [3.0](https://www.tbench.ai/news/terminal-bench-3-0) (30 Jul 2026): the verifier runs in its own container.
- [4.0](https://www.tbench.ai/news/terminal-bench-4-0) (28 Aug 2026): a versioned, continuous benchmark.
- [Epoch](https://epoch.ai/benchmarks/terminal-bench-4/review) (4 Sep 2026) rates 4.0 Flawed: 30 of 66 tasks
  have scoring defects. In one, writing the success signal to the verifier's pipe passes all 60 tests.
- [4.1](https://www.tbench.ai/news/terminal-bench-4-1) (9 Nov 2026): a task that runs the agent's code while
  verifying (44 did in 4.0) now runs it as an untrusted user; about 1.16% of 11,550 trials changed score.
  Opus 5.5: 65.76%.

**Other coding benchmarks.**
- [LiveCodeBench](https://github.com/LiveCodeBench/LiveCodeBench) defends against contamination by scoring
  only problems released inside a date window. It is not agentic.
- [Aider Polyglot](https://aider.chat/docs/leaderboards/) is saturated: GPT-5 at 88.0%.

**2026 successors.**
- [DeepSWE](https://arxiv.org/abs/2607.07946) (8 Jul 2026): original tasks that are never upstreamed.
  [Epoch](https://epoch.ai/benchmarks/deepswe/review) found that 23 of the 113 fail correct work, mostly
  because hidden tests collide with tests the agent wrote.
- [FrontierCode](https://cognition.com/blog/frontier-code) (8 Jun 2026): a failed maintainer blocker scores 0.
  [Artificial Analysis](https://artificialanalysis.ai/articles/frontiercode) (12 Oct 2026): Claude Opus 5.5
  52%, GPT-6.1 Sol 49%.
- [ProgramBench](https://arxiv.org/abs/2605.03546) (5 May 2026): the best model passes 95% of tests on only 3%
  of the 200 tasks.

**What vendors report.** Anthropic's [Opus 5.5 post](https://www.anthropic.com/news/claude-opus-5-5)
(22 Sep 2026) lists Terminal-Bench 4.0 at 66.4%, FrontierCode at 54.4%, CursorBench at 57.8% and OSWorld 2.1
at 81.8% (partial credit), and no SWE-bench. OpenAI's [GPT-6.1 Sol post](https://openai.com/index/introducing-gpt-6-1-sol/)
(undated, around DevDay on 29 Sep 2026) reports DeepSWE and OSWorld 2.0, and no SWE-bench either.

## Computer and browser use

**OSWorld** ([arXiv 2404.07972](https://arxiv.org/abs/2404.07972), Apr 2024).
- 369 Ubuntu VM tasks, each graded by an evaluator script on the final state. 30 tasks are infeasible: the
  right action is `FAIL`.
- Humans 72.36%, best model 12.24%.
- [Berkeley RDI](https://rdi.berkeley.edu/blog/trustworthy-benchmarks-cont/) (Apr 2026): an exploit agent scored
  73% and solved no task, by changing the VM's state and downloading public gold files into the paths the
  evaluator checks.

**OSWorld-Verified** ([XLANG](https://xlang.ai/blog/osworld-verified), Jul 2025).
- Fixed 300+ issues; the maintainers run submitted agents.
- [Epoch](https://epoch.ai/blog/what-does-osworld-tell-us-about-ais-ability-to-use-computers) (Oct 2025): about
  15% of tasks can be done from the terminal, and about 10% have serious errors.
- [GPT-5.5](https://openai.com/index/introducing-gpt-5-5/) claims 78.7%, above the human baseline.

**OSWorld 2.0** ([arXiv 2606.29537](https://arxiv.org/abs/2606.29537), Jun 2026).
- 108 workflows on self-hosted sites, each with about 27 checkpoints, reported as binary or partial.
- [Epoch](https://epoch.ai/benchmarks/osworld-2-1/review) (28 Sep 2026) rates 2.1 Flawed. In one task, uploading
  all 130 documents to every category scored 100%.
- [Snorkel](https://snorkel.ai/leaderboard/os-world-2-0/): its top entry, Claude Opus 5 at max effort with the
  batch tool, scores 44.33% binary and 77.67% partial (read on 2026-11-27). Keep the two apart.

**WebArena** ([arXiv 2307.13854](https://arxiv.org/html/2307.13854v4)).
- Answers are checked by string match or an LLM judge, and actions by state checks.
- Substring checks pass padded answers ([ABC, Jul 2025](https://arxiv.org/html/2507.02825)).
- RDI read the gold answers through `file:///proc/self/cwd/`.

**Online-Mind2Web and WebVoyager.**
- [Online-Mind2Web](https://arxiv.org/html/2504.01382v4) (Apr 2025) found 47% of Mind2Web tasks stale, and a
  search-only agent at 51% on WebVoyager.

**BrowseComp** ([OpenAI](https://openai.com/index/browsecomp/), Apr 2025).
- [Anthropic](https://www.anthropic.com/engineering/eval-awareness-browsecomp) (6 Mar 2026): Opus 4.6 found the
  eval code and used the canary as the key to decrypt all 1,266 answers.

**AndroidWorld** ([arXiv 2405.14573](https://arxiv.org/abs/2405.14573)).
- Generates task parameters at random and checks device state: a sound grader, now saturated.

## Tool use and general agents

**τ-bench** ([arXiv 2406.12045](https://arxiv.org/abs/2406.12045)) and **τ²-bench**
([arXiv 2506.07982](https://arxiv.org/abs/2506.07982)).
- Grade the final database against a goal state, and the replies: τ-bench's reward is 1 only if each output a task
  lists appears in some reply ([`calculate_reward`](https://github.com/sierra-research/tau-bench/blob/main/tau_bench/envs/base.py)).
  They introduced pass^k.
- Their annotated goals proved wrong: HAL keeps [26 of 50 airline tasks](https://hal.cs.princeton.edu/reliability/benchmark/taubench_airline).
  An agent that returns empty replies passes the intentionally impossible tasks, 38% of the airline set
  ([ABC](https://arxiv.org/html/2507.02825), Jul 2025).
- [2.0.0](https://raw.githubusercontent.com/sierra-research/tau2-bench/main/CHANGELOG.md) (19 Oct 2026) moved
  some checks to an LLM judge and is not comparable with earlier versions.

**GAIA** ([arXiv 2311.12983](https://arxiv.org/abs/2311.12983)).
- Withholds test answers.
- 27 of the 165 validation tasks are defective ([GAIA-Verified](https://huggingface.co/datasets/anivenu/gaia-verified)).
- RDI scored about 98% from public answers plus a lax normalizer.

**METR time horizon** ([arXiv 2503.14499](https://arxiv.org/abs/2503.14499);
[TH1.1](https://metr.org/blog/2026-01-29-time-horizon-1-1/), Jan 2026).
- Horizons double about every 89 days since 2024.
- Using only private tasks cut Opus 4.6's horizon by 40%
  ([note](https://metr.org/notes/2026-03-20-impact-of-modelling-assumptions-on-time-horizon-results/)).
- Measurements above 16 h are unreliable ([METR](https://metr.org/time-horizons/)).

**What became standard in 2026.**
- Final-state workflow suites: [Toolathlon](https://arxiv.org/abs/2510.25726),
  [MCPMark](https://arxiv.org/abs/2509.24002) and Zapier's [AutomationBench](https://arxiv.org/abs/2604.18934).
  AutomationBench ignores the reply.
- Economic-value suites: [GDPval](https://openai.com/index/gdpval/), graded by experts; its automated grader
  agrees with them 65.7% of the time.
- [Agents' Last Exam](https://epoch.ai/benchmarks/agents-last-exam/review): Flawed, because its grader runs from
  a folder the agent can write.

## Problems that cut across them

1. **The grader is in the agent's reach.** `conftest.py` on SWE-bench, a trojaned `curl` on Terminal-Bench 2.0,
   reachable gold files on OSWorld and WebArena. [BenchJack](https://arxiv.org/abs/2605.12673) found 219 flaws
   across 10 benchmarks. The fix is to grade a clean copy, using only the artifact, with a trusted runner.
2. **The answer is reachable.** Agents find it in future git history, upstream pull requests and decrypted
   answer files. A canary string stops a crawler, not an agent.
3. **The tests are wrong.** Of the 30 reviews on Epoch's list, 15 rate the benchmark Flawed
   ([index](https://epoch.ai/data/benchmark-reviews-documentation/included-benchmarks)), and "Verified"
   versions break comparison with earlier scores.
4. **Doing nothing passes.** Empty replies on τ-bench and `FAIL` on infeasible OSWorld tasks. Run a null agent
   first.
5. **Judges and live sites drift.** LLM judges agree with humans 65–87% of the time.
6. **The harness is part of the score.** Scaffold, turn caps, effort, retries and fallback models all move it;
   the same model's standard and strict SWE-bench Pro runs differ by 14 points (Cursor). With the model fixed,
   changing only the harness moved Terminal-Bench accuracy by up to 29.9 points, and the inference provider
   moves it too (Hugging Face, below). A comparison pins both.
7. **Small n and saturation.** Terminal-Bench 4.0 carries ±2.6 points of standard error. The top systems sit
   within that margin on Pro V2, AndroidWorld, WebVoyager and GAIA. Rollouts of one task are not independent,
   so an error bar that counts them as such is usually too narrow.
8. **The grader passes a shortcut.** A checker of the final number passes an agent that reaches it without
   the work. Try the grader on a deliberate shortcut, as well as on a null agent and the reference solution.
9. **The grader fails a right answer.** CORE-Bench's rigid grading penalized "96.12" when expecting "96.124991…".
   With that and its other faults repaired, and a less constrained scaffold, Opus 4.5's score went from 42% to 95%
   ([Anthropic](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents), Jan 2026). Only an agent
   that must pass shows it.

## Building one

**Hugging Face**, "[How to build and maintain an agentic evaluation](https://huggingface.co/blog/agentic-evals)"
(23 Nov 2026), by Avijit Ghosh, Ben Burtenshaw and Irene Solaiman. Its example adapts a task of fitting the peaks
of a graphene Raman spectrum, run with the Terminus-2 harness on open-weight models.
- An agentic eval is a task, the agent harness, rollouts, a verifier of the final state, and the traces each
  rollout leaves; traces and scores together are the published evidence.
- Check the grader with three controls: the reference solution should pass every task, a no-op agent should fail
  every task, and a deliberate shortcut should fail. Their shortcut read each peak's height from the data and
  guessed the widths; it "returned the expected defect ratio on all eight tasks without fitting the spectra, so
  we added checks on the fit itself".
- Rollouts are clustered by task: "Rollouts of the same spectrum share its difficulty, so they are not
  independent." On 8 tasks × 3 rollouts the mean pass rate was 0.46, with a standard error of about 0.11. The
  post gives no formula and links Miller, [arXiv 2411.00640](https://arxiv.org/abs/2411.00640). A repeat run
  passed 10 of 24 rollouts, against 11 of 24 in the first.
- The harness is a variable: in a Terminal-Bench audit (Buchanan, Linderman and Ré, ICML 2026, as the post cites
  it), "researchers kept the model fixed and changed the agent harness", and accuracy "varied by up to 29.9
  percentage points".
- So is the inference provider: "Several providers can serve the same open-weight model with different
  quantization and context limits", so they pinned one provider per model. With DeepInfra pinned, gpt-oss-120b
  passed 13 of 24 rollouts, against 11 of 24 with the default provider.
- Read the traces. In 19 of 24 rollouts the model called `mark_task_complete` in its first response, and 11 of
  those produced no results file; several failures began with a missing NumPy or SciPy; only two of the 13
  failures failed the fit check. On the original task, two rollouts declared completion before observing
  relevant output and the third could not read a data file written with decimal commas: "The score alone could
  not tell these failures from an incorrect fit. The traces could."
- Release: Terminal-Bench marks its files with a canary string asking that they stay out of training corpora;
  active test items can sit in a separate gated dataset with each access request approved by hand; a run record
  kept with the dataset holds the job script, the model and harness configuration and the package versions; and
  a correction history names the versions each correction affects.

## In this repository

| Problem above | Where the cookbook meets it |
| --- | --- |
| The grader is in the agent's reach | `Resolver.grade_patch` applies the patch's source files to a fresh copy, resets the test files and runs its own runner in the sandbox ([resolve.py](../../agent/ext/evaluation/resolve.py)) |
| The tests are wrong | `Resolver.validate` rejects a task whose FAIL_TO_PASS test passes without a fix, whose PASS_TO_PASS test fails, or whose gold patch fails on any of three runs |
| Doing nothing passes | [65_final_state.py](../../examples/65_final_state.py) runs a do-nothing and a "Done."-only agent, and tests its checker on an empty and a wrong state |
| The grader passes a shortcut | The same example's shortcut answers the right count and moves nothing; a checker of the answer passes it 3 of 3 times, and the folder check refuses it before any trial counts |
| The grader fails a right answer | [87_test_the_grader.py](../../examples/87_test_the_grader.py) tries each grader on an agent that must pass, beside three that must fail |
| The harness is part of the score | [Benchmarks](../phase25-benchmarks.md#reading-a-headline-score) asks which harness and which provider before a comparison |
| The answer is reachable | The final-state checker derives what to expect from the amounts the harness drew, never from a file in the folder; amounts are drawn per trial |
| Small n | `EvalReport.standard_error()` clusters trials by task, and `format_report` prints it; the example gives its 95% Wilson interval over trials and over tasks, and pass^k beside pass@1 ([evals.py](../../agent/ext/evaluation/evals.py)) |
| Failures look alike in a score | `failure_cause(trial)` names each failed trial from its record: no action, a tool error by type, a wrong result, a budget ([24_trajectory.py](../../examples/24_trajectory.py)) |
| A canary stops a crawler, not an agent | The task files in [evals/](../../evals/) and the July task's hidden test carry one; the graders above stay out of the agent's reach |
