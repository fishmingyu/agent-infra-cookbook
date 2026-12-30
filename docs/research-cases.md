# Twelve decisions to test on the report assistant

Use these cases alongside the [learning path](learning-path.md). Each starts
with a published result and proposes a small test for Kim's report assistant.
The linked examples demonstrate individual mechanisms. The report tests are
design exercises, and their numbers are separate from the research results.

For a fair comparison, give both versions a copy of the same starting files.
Keep the model, tools, permissions and budget fixed unless one is the subject
of the test. Record a case ID, the version you ran, the final file and the
cost of each attempt. Pair the results by case ID, including timeouts.

## 1. Which tool can supply the missing input?

[ToolDerive, table 3](https://arxiv.org/abs/2612.22756v2) gave two policies
the same missing inputs, query rules and execution loop. On 60 PlanBench-XL
tasks, a model choosing what to search for solved 5. A controller following
input dependencies solved 34.

In [Tool Search](../examples/69_tool_search.py), follow the calls from finding
a calendar tool to cancelling a meeting. Now try downloading a July receipt
by report name. Compare a search for a downloader with a search for a tool
that lists files. Log the missing field, queries, returned tool names and
the first call that produces a usable file ID. Check the downloaded receipt
against the report name. A valid ID can still point to June.

## 2. Did the message arrive in time?

[Letta](https://www.letta.com/blog/studying-swarm-architectures/) gave teams
an hour to prepare memory for a separate agent on FrontierMemory v1.2.
With Gemini 4 Neon, Message Board reached 57.8% at $32 and Dynamic Workflows
reached 66.7% at $65. Several parts of the harness changed together.

[Agent Swarm](phase19-agent-swarm.md) returns a table after the clerks finish.
To isolate the value of early notice, use the same [team](phase21-agent-teams.md)
twice. Give two clerks overlapping claims. Deliver the duplicate warning
immediately in one run and after both checks in the other. Log when the first
clerk posts, when the second reads and when it starts the duplicate check.
Did the message save a lookup? Did the final report charge the receipt once?

## 3. How much work did a retry add?

[How Long Is Long-Horizon?](https://arxiv.org/abs/2612.43913) found a
median of 30 steps across 369 papers with typical counts. The middle 90%
spanned 4.5 to 701. Each paper's environment determines what a step means.

Follow the retry spans in [Tracing](../examples/36_tracing.py). Keep a plan
of read, verify and save. Make the read time out twice before succeeding.
Record each attempt under its planned step, with start time, duration and
outcome. Record the retry limit separately. The trace should account for
five attempts, including two timeouts, and exactly one saved report.

## 4. Which question must survive a summary?

[CompAct-Bench, table 2](https://arxiv.org/abs/2611.25673) selected 200 tasks
that succeeded three times before compaction. With a fixed executor per
benchmark and a target of retaining 10% of the characters, the 12 compactors
averaged 56.7% task accuracy. The best reached 68.5%.

Use the [compaction example](../examples/28_compaction.py) to locate the
history covered by a summary. Pause just after Kim requests receipt 42.
Resume from two summaries of similar length. One leaves the refund pending,
the other calls it approved. Save the source turn, summary, next tool call
and first edit to the draft. Did the assistant seek evidence before editing?

## 5. Where did the refund go?

[Beyond Recall](https://arxiv.org/abs/2612.18117) tested evidence spread
across sessions and media. The systems averaged 70.0% complete evidence
access. On cases with complete evidence, mean answer accuracy was 40.7%.
Each measure has its own denominator.

Borrow the source locations from [Retrieval](../examples/49_documents.py).
Hold the returned evidence fixed. The hotel bill says 280, the credit says
60 and the draft says 220. Ask one version for a total and the other for a
calculation tied to the source lines. Record which sources reached the model,
which it used and how often it subtracted the credit. A result of 160 with
both documents present points to a calculation worth inspecting.

## 6. Why did the pass count move?

[Red-Teaming the Grader, table 4](https://arxiv.org/abs/2612.25276) rescored
85,898 eligible records from a video-editing benchmark. Changing only the
scorer file turned 482 failures into passes and 412 passes into failures.
The net gain of 70 passes hides 894 changed decisions.

Save the outputs from an [evaluation](phase5-evaluation.md). Compare a grader
that expects a fixed row order with one that accepts reordered rows and
checks receipt IDs. Include a correct shuffled file and a file with a
duplicate ID but the right total. Log both grader versions, the surrounding
code version and each verdict by file. Inspect a change in each direction
against Kim's instructions before deciding which grader to trust.

## 7. Which rule belongs in the program?

[Memory as Program, table 3](https://arxiv.org/abs/2612.38570) kept GPT-4o,
the planner and the outer loop fixed on WebArena-Lite. Success rose from
22.7% with memory in context to 57.9% with full MemAP. The system combines
several mechanisms, including filtering and scoring candidate actions.

In [Programmatic Tools](phase12-programmatic.md), find where rows become a
sum. Compare a prompt reminder with an explicit check at that point. Feed
both versions IDs 42, 51 and 42. Try identical copies first, then change
the amount on the last copy. Record the accepted IDs, rejected rows,
conflicts and whether a total was published. Count an exact copy once.
Two different amounts for 42 need review before either reaches the sum.

## 8. What should a failure tell the agent?

[ARTISAN, appendix E.2](https://arxiv.org/abs/2612.36066) had Opus 4.7 repair
two kernels in ten runs each, with six candidates per run. Both conditions got
the same repair rule and the same feedback from every run. When a report also
located the region to repair, the candidates verified on the target shape and
on held-out shapes rose from 6 of 120 to 119 of 120. The held-out shapes fill
the final block differently, so passing on the target shape alone does not
count.

In [Edit, Test, Fix](../examples/50_workspace.py), the failing test prints the
line it got, `total,275`, beside the one it expected, and the agent's next
step is a search for `def total`. Copy the workspace, and in the copy make the
test exit 1 with no message. Give a live model the same task, tools and turn
limit in both. Log every file it reads, every edit it tries, every test run
and the tokens. Then add a test that `reminders()` still lists every expense
after the first, and run it on both results. A fix found without a pointer can
pass the old test and still change the reminders.

## 9. What can held-out tasks miss?

[RRSI, table 2](https://arxiv.org/abs/2609.24972) let Claude Opus 4.8 propose
edits to the harness it ran in, on 120 Harvey LAB legal tasks. Evolution with
no regularizers raised those tasks from 89.4 to 92.8 and the mean of three
benchmarks it never saw from 39.7 to 40.3. RRSI reached 90.5 and 43.6, with
2.42 million tokens a trial against 3.80 million. Its critic reads each diff
before evaluation and refuses task names, task-specific values and answers.

In [Optimize the Prompt](../examples/60_optimize_prompt.py), candidate 2
answers 45 to every product, and multiply-pairs fails, so it is rejected.
Write a candidate 3 that answers 45 only for `(2 + 3) * (4 + 5)`, the
expression both multiply tasks ask, and teach the scripted model to follow it
as it follows candidate 2's line. Run the same rule, then add a check that
reads each rewrite and refuses a line naming a task's numbers or its answer
before any trial runs. Log each line, both scores, the verdict and the check
that gave it. The rule alone keeps candidate 3. Report the kept prompt on a
third set of tasks that chose nothing.

## 10. What makes a run worth a lesson?

[Verified Experience](https://arxiv.org/abs/2612.07455) drafted a lesson only
from a turn in which a check failed, the agent edited the code and the same
check passed. Ordinary retrieval left each lesson out until it was approved.
With Claude Sonnet 4.5 and 24 model calls, on 216 pairs of recurring tasks and
stores, approved lessons passed 116, a summary of each source run 106 and no
memory 93. The 10.6-point gain over no memory held after Holm correction. The
4.6 points over summaries could be chance. The authors built both suites.

In [Skills From Experience](../examples/61_skills_from_experience.py),
june-report answers “Saved.” with no report in the folder, and nothing is
drafted. Give it a second attempt that saves the file, so the check passes
after one change. Draft one skill from the whole second run and another from
the failing check, the change and the passing check, in at most 400 characters
with the condition it applies to. Replay August's tasks with each. Log each
draft, its length, the replays and who approved it.

## 11. Does the winner's lead survive new inputs?

[KernelBench-Verified](https://arxiv.org/abs/2607.16241) scored the same saved
kernels under two protocols. The verified one lets the PyTorch baseline use
TF32, as generated kernels may, and adds hidden tests that draw inputs from
four distributions. A kernel that fails any of them counts as incorrect.
GPT-5.5's geometric mean speedup over PyTorch fell from 1.43× to 0.88×, below
the baseline's own speed. A ReLU that returned its input had scored 374×,
because no original test input was negative.

In [Evolve a Program](../examples/62_evolve_program.py), the search keeps c5
at 93.3% on its 8 instances, then grades it beside the seed on 24 it never
saw: 93.4% against 92.8%. Add held-out instances whose scans come from another
range, such as 0.2 to 9 MB, and grade c5, best fit and the seed on them. Log
each rule's uploads and bound per instance, and each instance's size range.
Report each lead beside the instances it was measured on. A rule tuned to
July's sizes can lose its lead elsewhere.

## 12. Did the editor get better at editing?

[Auditing the Product, Not the Recursion](https://arxiv.org/abs/2610.27610)
coded 114 studies, 90 of which describe their systems as recursively
self-improving. Of the 26 that claim a better improvement procedure, 23 report
a related comparison, but only 4 compare earlier and later procedures from
identical starting artifacts at a matched budget. Only 22% audit two or more
reruns of the full loop. [Waiting for Gödel](https://arxiv.org/abs/2612.06167)
reran one such ablation. Told where the evaluation logs were, a fixed editor
narrowed the gap; given an explicit objective, both reached similar medians.

In [An Agent That Edits Itself](../examples/63_self_edit.py), the scripted
model edits read_amount and never changes. Suppose the edited agent proposed
the next edits, as in DGM. Freeze the agents of rounds 1 and 3, which the
example prints as generations, give each a copy of c0 and 1,500 tokens, and
run each three times. Log the editor, the starting tool, the tokens spent,
each kept version's score and the held-out lines. A later round's higher score
alone says the tool improved, not the editor.