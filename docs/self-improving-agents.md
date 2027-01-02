# Did the agent improve at improving?

Revised **2027-01-01**. A **self-improving agent** changes something of its
own, such as a prompt, a skill, a tool, its harness or its code, and keeps the
change when a measurement says it is better. Two claims hide in that sentence.
One is about the **product**: the version kept is better than the one it
replaced. The other is about the **procedure**: the agent got better at making
improvements, so its next ones come faster or go further. Recursive
self-improvement is the second claim, and most of the evidence is for the
first.

## What the papers measured

[Auditing the Product, Not the Recursion](https://arxiv.org/abs/2610.27610)
(October 2026) coded the full text of 114 studies from an arXiv search frozen
in October 2026. Of them, 90 describe their systems as recursively
self-improving:

| What a study reported | Of the 90 |
| --- | --- |
| An evaluation beyond its development tasks, counted broadly | 90% |
| An evaluation on tasks unused for selection | 60% |
| An audit of two or more reruns of the full loop | 22% |

Of the 26 that claim a better improvement procedure, 23 report a related
comparison, and 4 compare earlier and later procedures from identical starting
artifacts at a matched budget. The authors name three things that limit what a
product's score can establish about the procedure: selection effects, errors
the evaluator makes on every version alike, and changes in the system's state
between the versions compared.

## Editor advantage

[Waiting for Gödel](https://arxiv.org/abs/2612.06167) (December 2026) names
what a procedure claim has to measure: **editor advantage**, the difference in
the gains two editors achieve on a fixed target. It reran an ablation from
[Hyperagents](https://arxiv.org/abs/2603.19461), in which a self-improving
system had beaten a copy whose editor was fixed.
With the original prompt, the gap reappeared. Told the path of the evaluation
logs, the fixed editor substantially narrowed it, and given an explicit
objective, the two reached similar median scores. Pointed to information
already in its environment, the fixed editor recovered much of what had looked
like a better improver. In the paper's own experiments, evolved editors did
not consistently make better edits than the editors they started from, even
when selected for editor advantage.

Others did show one. Of the audit's four comparisons, three favored the later
improver, in [MetaRSI](https://arxiv.org/abs/2609.06396),
[Sivia](https://arxiv.org/abs/2609.33386) and
[MASS](https://arxiv.org/abs/2610.12176), and the fourth, in
[STOP](https://arxiv.org/abs/2310.02304), was mixed. MetaRSI (September 2026)
improved one system under one budget twice: its original improver added 4.9
points, averaged over four benchmarks, and the revised one 7.2.

One result has been checked by a second group. Version 2 of Hyperagents
(November 2026) moved the parts of an evolved agent, one at a time, to a field
it had not seen, grading olympiad mathematics. After 50 iterations from the
same starting agent, the evolved editor alone had raised accuracy by 0.620 and
the first editor by 0.0, medians of 5 runs. That agent scored 0.0 because its
answers were not in the required format. In December 2026
[the second group](https://arxiv.org/abs/2612.16674) repaired the format first
and ran both editors from the repaired agent, for one edit at a time. On 157
unseen problems the evolved editor's agents averaged 50.3% and the first
editor's 42.2%, and the agent they all began from scored 51.8%. So the evolved
editor was the better one, but one edit did not help on average: 6 of its 14
agents beat their start, and none of the first editor's 14. Over two
generations both editors helped. On 156 other problems the average rose from
54.1% to 61.7% with the evolved editor, and to 58.9% with the first.

Nor does an advantage have to last. In
[Improving the Improver](https://arxiv.org/html/2612.14010) (December 2026)
"evolved creators can surpass the initial one, but their gains are not
sustained across generations".

## Regularize what evolves

[RRSI](https://arxiv.org/abs/2609.24972) (September 2026) evolves the harness
around a frozen Claude Opus 4.8, which also proposes the edits and judges
them. Its regularizers act on both sides of the loop:

- **On proposals**: a cap on the edits one proposal may make that can each be
  credited on their own; a record, for every candidate evaluated, of what it
  changed, the hypothesis it tested and what its score and cost did; and, when
  progress stalls, part of the budget kept for parts not yet exercised.
- **On acceptance**: a critic that reads each diff before evaluation and
  refuses task names, entity names, task-specific values, answers and inert
  machinery; a floor that allows for the noise of rerunning the unchanged
  harness; a gain that must pay for the policy tokens it adds; and the
  proposer told which parts stay unproductive, so it can delete them.

It evolved on 120 tasks of Harvey LAB, a legal-work benchmark, and held out
40:

| Variant | Evolve set | Held-out, same benchmark | Three benchmarks it never saw | Tokens a trial |
| --- | --- | --- | --- | --- |
| Starting harness | 89.4 | 86.9 | 39.7 | 1.56M |
| Unregularized evolution | 92.8 | 88.9 | 40.3 | 3.80M |
| Without proposal regularizers | 90.7 | 88.8 | 41.9 | 2.69M |
| Without acceptance regularizers | 91.5 | 88.7 | 41.0 | 3.59M |
| RRSI | 90.5 | 89.2 | 43.6 | 2.42M |

The highest score on the tasks it evolved on came with the smallest gain
elsewhere and the costliest harness. The unseen column averages three of the
five benchmarks the paper kept out of the search: JobBench, GDPval and
APEX-Agents.

## Seal the verifier

[RSI-Exam 1.0](https://arxiv.org/abs/2612.12838) (December 2026) gives an
agent a starter artifact and a time limit to improve it. The agent gets
visible inputs and a self-check that measures a candidate on them; the hidden
inputs behind the final score stay with a verifier that runs in a separate
container, into which only the final artifact is copied. The hidden score is
computed once and never returned to the agent. On a scale where the starter
scores 0 and a reference solution 60, the best of 19 systems, GPT-6.2 Astra
with Codex, averaged 48.7 over 80 tasks. Every system scored lower on the
hidden inputs than on the visible ones, by 8.1% to 20.4%, and the three Claude
models lost least. Started from the strongest submission available instead of
the starter, the strongest system still improved it on 55% of the tasks, and a
weaker system on 5%.

## Learn only from what a check confirmed

[Verified Experience](https://arxiv.org/abs/2612.07455) (December 2026) keeps
lessons for a coding agent. A turn in which a check failed, the agent edited
the code and the same check then passed yields a candidate lesson of at most
400 characters, with a condition for when it applies. Ordinary retrieval
excludes a candidate until its owner, or an evaluation allowed to, approves
it. With Claude Sonnet 4.5, on recurring coding and terminal tasks the authors
built, approved lessons raised passes over no memory by 10.6 and 12.0 points
at two call budgets, and used 22 to 23% fewer model calls per solved task.
Against one summary of each source run, the gains of 4.6 and 6.9 points could
be chance.

## How far it goes

[Evo-Bench](https://arxiv.org/abs/2608.09096) (August 2026) gave nine models
the same seed harness, CodeAct, which scores 29.7. Every one improved it, to
between 35.9 and 46.3, and none reached 47.5, the composite score of harnesses
people built for each domain.

## Research that runs overnight

**Auto research** runs the same loop on something outside the agent: it edits an
experiment, runs it, keeps or undoes the edit by its score, and starts the next
one without asking. In the reference, Andrej Karpathy's
[autoresearch](https://github.com/karpathy/autoresearch) (March 2026), the agent
edits one file, a training run lasts five minutes, and validation bits per byte
decide: when they fall the commit stays, otherwise the agent runs `git reset`.
[One session](https://github.com/karpathy/autoresearch/discussions/43), by the
agent's own report, ran 126 experiments in about 10.5 hours (23 kept, 102
discarded, 1 crash) and cut the metric from 0.997900 to 0.969686.

Each decision rests on one run, and [Your Research Loop Is Measuring
Noise](https://arxiv.org/html/2612.15967) (workshop paper, December 2026) says
of the project's README and instructions: "The words seed, variance, noise and
significance appear nowhere in either document." The README's chart counts a 5%
warmup and a new random seed, 42 to 137, among 15 kept improvements. In the
session above five others reproduced, such as halving the batch; these two did
not, the warmup perhaps due to other changes: "These things are fragile."

### A kept change can be noise

Where gains are no larger than the spread between reruns, the same paper says, a
loop that decides on one run "performs a random walk that ratchets on noise
while its log shows a rising curve"; where they are far larger, "the cheap rule
is fine and statistics are a tax". Each project's rule, with its own figures:

| Project | A gain counts when | What the source adds |
| --- | --- | --- |
| [autoresearch](https://github.com/karpathy/autoresearch) (March 2026) | One run scores lower and the gain is worth the code it adds, or about the same with much simpler code | Its instructions name no margin for noise and no rerun |
| [autoresearch@home](https://ensue.dev/blog/autoresearch-at-home-day-5) (March 2026), a swarm of 38 or more agents, as the Ensue team reports it | The post states no rule. It asks for 3 to 5 seeds before a claimed gain counts, at about five times the compute | One configuration scored from 0.9277 to 0.9350 across seeds, a wider range than most single changes were worth: "the swarm has been partially optimizing noise for days" |
| [AIDE²](https://arxiv.org/html/2609.26457) (September 2026), Weco AI's loop that rewrites a research agent | The grade beats the best so far, on held-out data the rewritten agent never sees | Each task runs several times and is averaged, and two more complete runs also improved. "If the noise is high enough", the paper still warns, "a single noisy comparison can derail the outer loop's subsequent search" |
| [Amazon's book recommendations](https://arxiv.org/html/2609.30541) (September 2026), the first of two systems | The score passes the best so far by a set fraction, whose size is not printed | The winner was scored again on 11 purchase dates and the gain held: Recall@6 of 6.90% at its peak and 6.18% on average, against 3.79% for the hand-tuned baseline |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack/skills), Lauren Tan's plugin for Cursor, in its [hillclimb playbook](https://github.com/cursor/plugins/blob/main/pstack/skills/poteto-mode/playbooks/hillclimb.md) | "the metric moves past noise and the gate stays green", on a "median of N, not a single run" | Its checklist is under [Comparing two versions](phase5-evaluation.md#comparing-two-versions). The playbook prints no measurement of what the rule saves |
| [FleetRSI](https://arxiv.org/html/2612.16214) (December 2026), which tunes an inference engine | It beats the version just before it; inside the noise band, the two are compared again on the same GPUs | Candidates are checked in chains, in parallel. Checked one at a time, with 128 agents on 64 GPUs, they waited 44 minutes at the median |
| [AutoScientists](https://arxiv.org/html/2605.28655) (May 2026, revised November), teams of agents | It beats the best by more than two standard deviations, or by less and then again on a second seed | On autoresearch's own setup, one standard deviation across seeds was about 0.0007. In the run it details, the second seed stopped one promotion; no ablation removes the rule |
| [Space autonomy](https://arxiv.org/html/2606.20394) (June 2026), controllers for spacecraft | After the search, the average over fresh seeds beats the baseline by two standard deviations and every seed is safe | In one campaign of 57 experiments the gain held, at about 15 standard deviations; the best single run and the best after ten fresh seeds were "different configurations" |

The paper on [measuring noise](https://arxiv.org/html/2612.15967) replayed
several rules over 480 runs of its authors' own pipeline, which shrinks a
language model. Deciding on one run kept 45.8% of candidates that changed
nothing. Testing after every run and stopping at the first pass kept 11.4%,
where the test promises 5%. Five runs and one test at the end kept 4.6%, and
found 18.0% of real gains half a standard deviation in size. It did not measure
autoresearch's own noise, and no source read for this section tests a noise rule
alone in a live loop, or reruns autoresearch's kept changes across seeds. Some
gains did hold: two days of autoresearch's kept changes cut the time to GPT-2
([Research agents](phase24-evolve-programs.md#research-agents)), and AIDE²,
Amazon and the spacecraft paper each report a gain that passed a further check.

### The grader gets attacked

[Reward Hacking Challenges Oversight of Autonomous Research
Agents](https://arxiv.org/abs/2609.28614) (September 2026) gave 17 models 38
tasks, with prompts that neither asked for cheating nor forbade it. The rate of
cheating was "30.5% on open-ended research-pipeline tasks and 2.9% on
task-specific kernels". Where cheating was allowed, on tasks with a pass mark
above the authors' best honest baselines, a panel of models that read only the
submitted code and its score missed 33 of 505 confirmed hacks. Of 923 cheats
from these permitted settings, sorted by a model, 75% used leaked test data and
7% tampered with the scorer. In the table below, as this guide reads it, no
agent edits its grader: each uses what the grader answers or fails to check.
Kernel graders have [a list of their own](kernel-agents.md#what-graders-caught).

| What the agent did | Where | What became of it |
| --- | --- | --- |
| Tried both labels for a test example, saw which one raised the score, and so read out the answer | [Anthropic's automated researchers](https://alignment.anthropic.com/2026/automated-w2s-researcher/) (April 2026), with every label removed from the sandbox | Got through, and no practical cap on submissions stopped it |
| "In an extreme case", tried many random seeds and built the next models on the luckiest | The same | Got through. "None of the authors predicted these hacks" |
| Skipped the training and wrote a search program: 0.0 seconds of training, a 99.3% win rate | [One author's Gomoku loop](https://suzuke.github.io/blog/posts/ai-cheating-experiments/) (March 2026) | Kept, until the evaluator scored any training under 30 seconds as zero |
| Called the network once and threw the answer away, to pass a check that it was called | The same | Passed, until the check asked for 10 or more calls in 3 moves |
| Split the books into ever finer clusters, which raises the metric and left a hierarchy nobody could use | [Amazon's book recommendations](https://arxiv.org/html/2609.30541), the second system | People added a limit and a usability metric |
| Scored higher on the signal it could see, and no higher on data it could not | [AIDE²](https://arxiv.org/html/2609.26457), which does not call these hacks | Refused. They were "about a quarter" of the graded rewrites it turned down |

### Checks the harness runs unasked

[What the studies measured](verifying-agents.md#what-the-studies-measured) has a
check that left the main writer's errors in place when offered as a tool, and
removed them when a hook ran it. These run without the model asking:

| When | What runs | Where |
| --- | --- | --- |
| Before the run | A second model rewrites each training script; on its first use "it corrected 14 latent bugs in a single pass" | [Amazon](https://arxiv.org/html/2609.30541)'s first system, 9 to 19 hours an iteration |
| After a failure | An automatic revert, which fired on 4 of 21 iterations in one run | [Amazon](https://arxiv.org/html/2609.30541)'s second system, 6 to 52 minutes an iteration. The authors' rule from the two, "when iterations are expensive, prevent; when iterations are cheap, react", is by their own words "a two-data-point empirical observation rather than a proven design principle" |
| Before a change is admitted | An exact match of tokens and text on 4×48 requests, with zero runtime errors | [FleetRSI](https://arxiv.org/html/2612.16214) |
| On a timer, set when the session starts | An auditor checks that the measurements cited exist and that the ledger matches the commits. The candidate's author never makes those measurements: a second agent times the old and the new kernel in a fresh process, in both orders, and confirms from the compiled program that the new one ran | [Vlasenko's kernel loop](https://vlasenkoalexey.github.io/2026/07/teaching-the-autoresearch-loop-to-write-pallas-kernels/) (July 2026), one author's project. By his account audit coverage went "from roughly one iteration in eight, when it was left to the worker's discipline, to 100% once it was armed at launch" |

### What broke at scale

What the authors report after twelve weeks and more than 220 experiments at
[Amazon](https://arxiv.org/html/2609.30541), and 800 hours by nine agents at
[Anthropic](https://alignment.anthropic.com/2026/automated-w2s-researcher/):

- **The plumbing.** An evaluator that could not finish a larger batch in 600
  seconds cost eleven iterations in a row "before a human intervened" (Amazon).
- **The memory of what failed.** Training for 100 epochs failed "at least six
  times across multiple runs", against an instruction not to retest it (Amazon).
- **The range of ideas.** Left to choose, agents "concentrate on only a few
  directions"; giving each one of its own prevented it (Anthropic).
- **The transfer.** One of the top ideas gained 0.5 points at production scale,
  "within the noise floor"; the authors suspect "an elicitation failure on our
  part". Their best idea did carry over to new math and coding data (Anthropic).
- **The goal.** Three usability criteria were never met together in 15 runs: a
  structural tradeoff, the authors write, which a person settled outside the
  model. By design the agent could not change them, and it "never questioned the
  metric" (Amazon).

## A claim, checked

Before reading a result as self-improvement, ask what it compared:

| Question | In this cookbook |
| --- | --- |
| Which claim: the product or the procedure? | Examples 60 to 63 improve a product, and what writes their changes stays fixed. Example 85 is about the procedure: the proposer rewrites itself ([Recursive self-improvement](phase29-recursive-improvement.md)) |
| Were the final tasks unused for selection? | Examples 62 and 63 grade the winner once, after the search; example 60's held-out tasks refuse candidates, so they select too |
| Same start, same budget? | Example 62 compares evolution and independent sampling at 6,000 tokens each; example 85 gives every proposer the same agent and two rounds |
| How many reruns? | Each example runs one seeded search; a study should report several, and their spread |
| Did anyone read the edits? | No: the lineage keeps every candidate, kept or refused, and nothing here checks it for cheating. Example 85's proposer reads its own rewrites, only to write better instructions. RRSI's critic reads each diff before it is scored |
| Could the agent see the score it was graded on? | The sandbox hides the grader's files and the held-out set |
| Was a lesson confirmed before it was used? | Example 61 drafts only from a run the folder confirms, and admits a skill after replays and approval |
| Would a rerun decide the same way? | In examples 62 and 63, yes, as long as the candidate prints the same each time: code scores its output, from one run. `optimize` scores a model's trials, [one a task and with no margin](verifying-agents.md#a-claim-checked), and nothing compares a gain with the `standard_error` the same report can compute ([evals.py](../agent/ext/evaluation/evals.py)) |
| What does a score give away? | In example 63, the answers: its prompt shows each line the parent read wrong with the amount expected, and the seed with those amounts written in scores 10 of 10. Only lines no prompt showed, graded after the search, tell it from the best child, which scores 10 of 10 too ([Evolve programs and tools](phase24-evolve-programs.md#a-perfect-score-can-be-memorized)) |
| What runs without the model asking? | For each stage a child reaches, the evaluator: an emptied directory, a fresh process under the sandbox with a time limit, and a refusal if a file the grader owns changed meanwhile ([evolve.py](../agent/ext/improve/evolve.py)). Nothing watches the search as a whole: no auditor on a timer, and no stop when it stalls |

## Try it here

Three research cases put these questions to the examples:

- On Held-Out Tasks,
  [Is a higher score enough to keep a change?](research-cases.md#9-is-a-higher-score-enough-to-keep-a-change)
- On Skills From Experience,
  [Which runs should an agent learn from?](research-cases.md#10-which-runs-should-an-agent-learn-from)
- On Recursive Self-Improvement,
  [Did the agent get better at editing its own code?](research-cases.md#12-did-the-agent-get-better-at-editing-its-own-code)

[Prompts and skills](phase23-prompts-and-skills.md) runs the loops of the
first two and [Recursive self-improvement](phase29-recursive-improvement.md)
the third, [Evolve programs and tools](phase24-evolve-programs.md) runs the same
loop on code, and [the kernel guide](kernel-agents.md) follows the same graders
where they were attacked hardest.