# Did the agent improve at improving?

Revised **2026-12-30**. A **self-improving agent** changes something of its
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
the gains two editors achieve on a fixed target. It reran a published ablation
in which a self-improving system had beaten a copy whose editor was fixed.
With the original prompt, the gap reappeared. Told the path of the evaluation
logs, the fixed editor substantially narrowed it, and given an explicit
objective, the two reached similar median scores. Pointed to information
already in its environment, the fixed editor recovered much of what had looked
like a better improver. In the paper's own experiments, evolved editors did
not consistently make better edits than the editors they started from, even
when selected for editor advantage.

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

## A claim, checked

Before reading a result as self-improvement, ask what it compared:

| Question | In this cookbook |
| --- | --- |
| Which claim: the product or the procedure? | Example 63 improves a tool; its editor never changes, DGM's loop without its self-reference |
| Were the final tasks unused for selection? | Examples 62 and 63 grade the winner once, after the search; example 60's held-out split rejects candidates, so it selects too |
| Same start, same budget? | Example 62 compares evolution and independent sampling at 6,000 tokens each |
| How many reruns? | Each example runs one seeded search; a study should report several, and their spread |
| Did anyone read the edits? | No: the lineage keeps every candidate, kept or refused, and nothing here reads it; RRSI's critic reads each diff before it is scored |
| Could the agent see the score it was graded on? | The sandbox hides the grader's files and the held-out set |
| Was a lesson confirmed before it was used? | Example 61 drafts only from a run the folder confirms, and admits a skill after replays and approval |

## Try it here

Three research cases put these questions to the examples:

- On Optimize the Prompt,
  [What can held-out tasks miss?](research-cases.md#9-what-can-held-out-tasks-miss)
- On Skills From Experience,
  [What makes a run worth a lesson?](research-cases.md#10-what-makes-a-run-worth-a-lesson)
- On An Agent That Edits Itself,
  [Did the editor get better at editing?](research-cases.md#12-did-the-editor-get-better-at-editing)

[Prompts and skills](phase23-prompts-and-skills.md) runs the loops of the
first two, [Evolve programs and tools](phase24-evolve-programs.md) the third,
and [the kernel guide](kernel-agents.md) follows the same graders where they
were attacked hardest.