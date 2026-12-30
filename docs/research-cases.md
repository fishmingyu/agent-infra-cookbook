# Seven decisions to test on the July report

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
