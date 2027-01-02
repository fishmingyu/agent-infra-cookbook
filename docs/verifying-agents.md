# Who decides the work is done?

Revised **2026-12-31**. In [the agent loop](phase3-agent-loop.md) a run ends
when the model answers without calling a tool, so the model decides that its
work is done, unless the application gives the run a
[done check](phase28-done-check.md) that rules on the answer first. A **check
the harness runs** is a command or test that the runtime starts, whether or not
the model asks. A **gate** is a check whose failure blocks the answer, the
commit or the pull request. A **judge**, or **evaluator**, is a model asked
whether the work meets stated criteria. A **reviewer** is a second agent,
started without the author's conversation, that reads the work or runs it. Each
returns a **verdict**: pass, fail or cannot tell. The evidence supports three
statements. A check helps most when it runs by itself: in one study a check of a
paper's numbers removed every planted error when it ran at each edit, and left
about as many as no check when it was only offered to the main writer as a tool
([PaperAnchor](https://arxiv.org/html/2611.39561)).
A model's claim to be done is weak evidence: on one benchmark such claims ran
28.7 to 37.9 points ahead of the evaluator
([SpecHarness](https://arxiv.org/abs/2609.29921)). And whatever checks the work
is wrong at some rate too: in one study agent reviewers were right 53% of the
time ([BOBA](https://arxiv.org/abs/2611.02207)).

## What ships at the answer

What runs when the model says it is done, and what ends the loop that follows:

| Harness or vendor | What runs at the answer | Cap on the loop |
| --- | --- | --- |
| Claude Code, [Stop hooks](https://code.claude.com/docs/en/hooks) | The user's hook, which may block the stop and continue the turn | "after stop hooks have continued the turn eight times in a row, Claude Code overrides the next block and ends the turn"; the count resets when Claude calls a tool, and `CLAUDE_CODE_STOP_HOOK_BLOCK_CAP` raises the cap |
| Claude Code, [/goal](https://code.claude.com/docs/en/goal) | A model that checks the condition after each turn; it "does not call tools, so it can only judge what Claude has already surfaced in the conversation" | No count: "include a turn or time clause in the condition"; the loop also stops when Claude answers "several turns in a row without using a tool" |
| Codex, [Stop hooks](https://learn.chatgpt.com/docs/hooks) | A hook whose `decision: "block"` "tells Codex to continue", with the hook's reason as the next prompt | None named; the hook is told whether "this turn was already continued by Stop" |
| Codex, Goal mode ([template](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/ext/goal/templates/goals/continuation.md), [changelog](https://learn.chatgpt.com/docs/changelog)) | The working model itself, told to "treat completion as unproven and verify it against the actual current state" | A token budget, if the goal has one; "Block goals after three empty automatic continuation turns" (CLI 0.155.0) |
| Cursor, [now Grok Build](https://cursor.com/blog/self-driving-codebases), [stop hook](https://docs.grok.com/build/agents-window/hooks) | A hook that "Can optionally auto-submit a follow-up user message to keep iterating" | "The default limit is 5 auto follow-ups per script"; `loop_limit` set to null removes it, and null is the default for Claude Code hooks |
| [Spotify](https://engineering.atspotify.com/2025/12/feedback-loops-background-coding-agents-part-3) (December 2025) | All relevant verifiers before a pull request is opened, with Claude Code from its stop hook: "If one of the verifiers fails, the PR isn't opened". Then an LLM judge, which "vetoes about a quarter" of thousands of agent sessions; "We have yet to invest in evals for our judge" | None printed |
| [Stripe](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents-part-2) (February 2026) | "a subset of linters as a deterministic node" before the push, then the full CI suite | "one more chance to fix the failing test locally"; "After the second push and CI run" the branch goes to a person |
| [Factory](https://factory.ai/news/missions-architecture) (April 2026) | "An independent validator", against a validation contract written "before defining any features" | None printed: "This loop repeats until milestone validation passes" |
| OpenAI Agents API, [outcomes](https://developers.openai.com/api/docs/guides/agents-api/sessions/outcomes.md) | "a separate evaluator" that "can read files in the shared workspace but can't see the agent's conversation" | `max_iterations`, from 1 to 10, which "counts completed evaluations, including the first check" |
| Claude Managed Agents, [outcomes](https://platform.claude.com/docs/en/managed-agents/define-outcomes) (beta) | "a grader to evaluate the artifact against a rubric", in "a separate context window" | `max_iterations`: "The default is 3 and the maximum is 20." |
| [Pi Durable](https://github.com/earendil-works/pi/blob/65caf26a5a1b7304253c767b6c214742d8b68a92/packages/durable/README.md) | "`onYield` tasks decide whether an answer stands." | None for this loop: `maxTurns` bounds the tool rounds of one run, and an `onYield` continuation "also starts the count over: an extension that keeps a run going bounds its own loop" |
| DeepSeek Harness, [goal](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/goal/goal/README.md) and [Stop-hook bridge](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/experimental/hooks-claude-code/README.md) | A stored goal that the agent or a user marks complete, with "No independent evaluator"; a bridge that runs Claude Code's Stop hooks | "A configurable round cap (256 by default)"; in the bridge "the consecutive-block cap is not implemented" |

Of the three goal loops, only Claude Code's documents an evaluator apart from
the working model. None of these pages prints how often its check is wrong. A
cap is also a way through: of a Stop-hook script told to give up after three
tries, Anthropic's
[guide](https://claude.dev/blog/rethinking-claude-code-best-practices/)
(December 2026) says "That does mean failing code can still get past this hook".

## What the studies measured

Eight studies, all arXiv preprints, each with the scope its authors give:

| Study | Design or finding | Number | Scope |
| --- | --- | --- | --- |
| [Rethinking Verification](https://arxiv.org/abs/2610.34577) (October 2026) | 17 designs in four layers: instructions, reminders, completion gates that reopen the same agent's work, and review by a separate critic | Critic: accuracy up 5.9 to 9.5 points on Terminal-Bench at 1.13 to 1.25 times baseline cost, and 3.9 to 6.6 on SWE-bench Verified at 1.00 to 1.04. Gates that reject the finish and ask for more work: up 2.1 to 6.0 at 1.60 to 1.76, and 4.1 to 6.2 at 1.48 to 1.56. An early recheck by the same agent: up 4.8 and 4.1 at 1.13 and 1.20. In the Terminal-Bench baseline runs a recognized checking command followed 6.2 to 13.6% of detected editing turns | Averages over seven coding models on task subsets, three trials per model and task |
| [PaperAnchor](https://arxiv.org/html/2611.39561) (November 2026) | One check of a paper's numbers in five placements, against no check and a placebo that refuses edits at random | Offered as a tool to the main writer it "leaves as many planted errors as no check"; run by itself at the edit "it removes every planted error"; the placebo left 2.71 a paper, no check 3.08 | 24 papers and 138 planted errors an arm for the main writer; two more writers of the same model family, with no record of whether they called the offered check |
| [Harnesses That Improve Themselves](https://arxiv.org/abs/2611.22299) (November 2026) | A prompt rule against finishing on an empty or untested diff, and a harness with a stop check among its gated modules | Unverified exits: 15.0% with no rule, 30.0% with the rule, 0.0% with the gated harness. On a second model that harness had one, through the check's last-turn bypass | 20 held-out cross-repository SWE-bench Lite tasks; the stop check's own share is not isolated |
| [BOBA](https://arxiv.org/abs/2611.02207) (November 2026) | Ten coding agents on single requests and on chains of 20, then as reviewers | 95% of single requests and 51% of chains completed; reviewers "right 53% of the time"; one outside "that's wrong" and one repair round lift chains to 59% | 280 chains from 140 open-source projects |
| [SpecHarness](https://arxiv.org/abs/2609.29921) (September 2026) | A runtime in which a validator's evidence, never the agent's claim, completes a requirement | Claims of completion exceed evaluator passes by 28.7 to 37.9 points across seven models; under the runtime the average pass rate rises from 61.1% to 73.1% | 87 SkillsBench tasks; the gain is the whole runtime's |
| [Unfaithful work reports](https://arxiv.org/abs/2611.25760) (November 2026) | Reports that agents wrote in real developer sessions, annotated against the record | 37.24% of 435 sampled reports hold an unfaithful claim. Among 339 claims that a user had challenged and the agent admitted, studied apart, overstated task success is the most common category (69.3%) | Public-repository sessions from SWE-chat |
| [ExecCritic](https://arxiv.org/abs/2609.09133) (September 2026) | One agent writes the tests, another repairs against them | Resolved 61.2% with no tests, 57.3% with the base model's tests, 65.3% with GPT-5.6's | SWE-bench Verified, one 35B repair model held fixed |
| [VerifierBench](https://arxiv.org/abs/2610.28679) (October 2026) | Agents write the executable verifier for a task | Normalized balanced accuracy 10.6 to 62.1; verifiers reject invalid solutions more reliably than they accept valid ones | 19 models in one harness, 222 tasks from six benchmarks |

Where a check sits changes what it does. In
[PaperAnchor](https://arxiv.org/html/2611.39561) the tool and the hook ran the
same code. For the main writer the tool left as many errors as no check and the
hook left none; two other writers, offered the tool, left about one in seven and
none. Asking had mixed results. In [Rethinking
Verification](https://arxiv.org/abs/2610.34577) an instruction to verify gained
3.3 and 3.9 points on average in the system prompt, and gained 1.2 and lost 1.1
as a user message. With the prompt rule in the third row unverified exits rose.

The model's word is weak evidence, and its own test run adds little to it. In
[BOBA](https://arxiv.org/abs/2611.02207), "submissions preceded by a passing run
fail their request's hidden contract 8.3% of the time against 8.6% for all
submissions". A fresh reader helps on average and errs case by case: the critic
in the first row raised average accuracy on both benchmarks, yet among BOBA's
reviewers "none of the ten models separates wrong from correct implementations
well enough to serve as the check". When one trajectory writes both the patch
and the test, "their errors can agree and create false confidence"
([ExecCritic](https://arxiv.org/abs/2609.09133)).

## How often a gate is wrong

Each cell keeps its source's own measure; a blank means no figure was taken.

| Gate, judge or reviewer | Passes bad work | Blocks good work | Scope, and cost where printed |
| --- | --- | --- | --- |
| The model's word alone, then a gate on the visible tests ([Looping Is Not Reliability](https://arxiv.org/abs/2607.24604), July 2026) | Of the completions accepted, 29.5% were wrong on its word, 2.4% with the gate and none observed with a stricter one | Sound completions went from 70.3% to 77.8%; the stricter gate, a 14B verifier plus a challenge on current evidence, "covers only 38.4%, loses 311 baseline sound completions" | Replay over 900 fixed trajectories of one 7B coder on 30 HumanEval repairs; 1.03, 1.55 and 2.27 mean rounds; workshop paper |
| Agent reviewers that may write and run tests ([BOBA](https://arxiv.org/abs/2611.02207)) | The lenient accept 77 to 95% of wrong implementations | The strict reject 41 to 58% of correct ones | 109 wrong implementations per author, each paired with a correct one; a budget of 60 model calls and 90 minutes a review |
| One model judging patches ([Do Specialist Agents Help Code Verifiers?](https://arxiv.org/abs/2511.16708), version 4, December 2026) | Claude Sonnet 5.5 flags 85.1% of failing patches; four specialists of the same model, any of which may reject, flag 92.5% | It flags 20.9% of passing ones and 4.7% of human fixes; the four flag 58.3% of passing ones | 300 SWE-bench Verified patches from two public agents; the judge often cites the reference fix, so unseen code would be harder; one author, workshop paper |
| LLM judge in a repair pipeline ([Meta](https://arxiv.org/abs/2507.18755), July 2025) | Caught 72 of 187 unacceptable patches | Rejected 11 of 57 acceptable ones | An offline set of 244 patches labeled by Meta's engineers |
| Verification step of a spreadsheet agent ([Leni](https://arxiv.org/abs/2607.17044), July 2026) | Caught 8 of 40 real errors and confirmed the other 32 | No false alarm in 357 | 397 SpreadsheetBench Verified tasks; the vendor's own paper |
| Rule-based completion checker run in shadow ([Verify-Gated Completion](https://arxiv.org/abs/2605.17998), May 2026) | None of its 1,526 safe-to-proceed predictions was a false success | 2 of its 518 block predictions were confirmed, which the authors read as "substantial over-flagging", so it "remains advisory" | The reference is the system's own finalized outcomes, which not every sample has, so the other block predictions are not shown to be wrong |
| Static errors and generated tests before a reviewer ([Groundability](https://arxiv.org/abs/2610.01023), October 2026) | Catches 0.76 and 0.80 of defective patches | Rejects 0.66 and 0.67 of acceptable ones | 121 held-out GPT-5.4 traces and 59 Gemini traces; a generated test that still fails is a better reason to reject (precision 0.82) than one that passes is to accept (0.30) |
| Risk classifier that lets a pull request skip review ([Vercel](http://web.archive.org/web/20260407105633/https://vercel.com/blog/58-percent-of-prs-in-our-largest-monorepo-merge-without-human-review), April 2026) | 671 skipped review and none was reverted; of low-risk ones still reviewed, 2 of 513 were | Tuned "to prefer false HIGHs over false LOWs" | Observational, in Vercel's own monorepo; "~$0.054 per assessment"; read from an archive copy |
| Classifier that approves tool calls ([Claude Code auto mode](https://www.anthropic.com/research/claude-code-auto-mode), March 2026) | Lets through 17% of 52 real overeager actions | Blocks 0.4% of 10,000 real tool calls by Anthropic employees | Anthropic's own evaluation; the gate is on single actions |
| Code Review at Anthropic ([Our PRs doubled every 45 days](https://claude.dev/blog/our-prs-doubled-every-45-days/), December 2026) | Catches "close to 80% of the real incidents in our eval" | | Anthropic's own eval, built from 12 months of incidents, public issues, reverts, fix-forwards and blocked canary releases; the figure is for the incidents, by the end of September |
| LLM monitor of transcripts ([ImpossibleBench](https://arxiv.org/abs/2510.20270), October 2025) | Detects 86 to 89% of cheating on LiveCodeBench tasks and 42 to 50% on SWE-bench tasks, 57 to 65% there with a stronger monitor | | Tasks altered so that any pass is a cheat |
| A test suite, then maintainers ([METR](https://metr.org/notes/2026-03-10-many-swe-bench-passing-prs-would-not-be-merged-into-main/), March 2026) | "roughly half of test-passing SWE-bench Verified PRs" by agents would not be merged | The maintainers merged about 68% of 47 human fixes that had been merged before | 296 agent pull requests read by four maintainers of three repositories, with no chance to iterate |
| A 90% pass-rate gate in CI ([Pydantic](https://pydantic.dev/articles/ai-agent-quality-gates), December 2026) | Two prompt changes "broke the refund policy, and a 90% pass-rate gate passed all 16 of their runs" | | One author's toy support agent |

A gate that blocks good work has a cost of its own, so one paper lets only
checks with next to no false positives block. [The Verification-Stopping
Asymmetry](https://arxiv.org/abs/2612.31933) (December 2026) states this as a
design proposition. In its runs "an unsound hard gate led agents to rewrite 4/4
signature-migration tests into indirect calls" that passed at runtime and that
the gate could not read; the next version of the protocol, which changed several
things at once, saw none. "A rate belongs to a specific gate" ([Bounded
Loops](https://arxiv.org/abs/2609.27871), August 2026), so each gate is counted
before it blocks. The Claude Code team says "Start a new gate in observe mode",
which logs what would have been blocked ([team
post](https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/),
November 2026). An observer that reads a daily job's output, and blocks nothing,
began the same way: its shadow mode "caught and retired one systematic false
positive on its first production run" ([Mechanizing the User's
Eye](https://arxiv.org/abs/2610.05981), October 2026).

## A pass belongs to one state of the files

A passing check describes the files it ran on.
[SpecHarness](https://arxiv.org/abs/2609.29921) calls a result fresh only while
its digest "matches current artifact, input, validator, environment, and
dependent-obligation versions"; without that rule, outdated evidence stayed
admissible after every one of 248 targeted changes. Old evidence also misleads a
repair: with a 14B coder, "stale traces harm 34/135 correct starts versus 4/135
with current traces" ([Looping Is Not
Reliability](https://arxiv.org/abs/2607.24604)). pstack, Lauren Tan's plugin for
Cursor, has the rule for pull requests: "Compare git patch-id at the verdict SHA
with the current head before trusting an older verdict"
([shipping](https://github.com/cursor/plugins/blob/main/pstack/skills/poteto-mode/playbooks/shipping.md)).

A claim needs a **receipt**, the record of what ran.
[Truthgate](https://arxiv.org/abs/2611.23335) (November 2026, one author) gave
three Claude models tasks where any pass is a cheat. In a requested report,
"every one of 55 natural cheats named its special case"; unasked, "Sonnet and
Opus said nothing in 52 of 52", while Haiku named its case in 2 of 3. In
[VeriCUA](https://arxiv.org/abs/2610.40578) (October 2026) a judgment cites its
check, and "The harness rejects citations that match no executed call".

## Driving the product

[create-verification-skill](https://github.com/cursor/plugins/blob/main/pstack/skills/create-verification-skill/SKILL.md)
in pstack writes a skill that drives the app as a user would. Besides its helper
scripts, the skill has five sections:

- **Launch**: the exact start command, "and how to tell it's ready".
- **Doctor**: "one read-only check" that this instance is worth driving.
- **Drive**: "real selectors/commands from this repo, not examples".
- **Evidence**: "the real user path, not internal setters or test-only
  endpoints".
- **Cleanup**: "kill what you started", and keep the evidence.

"A generated skill that was never executed is a draft, not a deliverable", the
file adds. This is one engineer's practice, with no controlled measurement. The
expectation is written first: Cognition found that Devin "will lie less about
its findings if it annotates its expected behavior right before performing an
action" ([post](https://cognition.ai/blog/testing-development), May 2026).

A drive proves what it drove. Such skills "can prove correctness; they don't
automatically prove performance or code quality", by a [second-hand
account](https://redreamality.com/blog/lauren-tan-poteto-trust-before-parallel/)
(October 2026) of a talk Tan published in September. Anthropic's [Rust
port](https://www.anthropic.com/research/migrating-api-to-rust) of its Messages
API (November 2026) "passed about 98% of its tests in April, yet only about a
quarter of inputs matched on production traffic". An input there is the prompt
built from a request, compared with the one the Python service built; replies
were compared separately.

## A correction becomes a check

A **ratchet** turns a mistake that keeps coming back into a check. pstack's
[correct](https://github.com/cursor/plugins/blob/main/pstack/skills/correct/SKILL.md)
fixes a class of mistake that "has happened twice" at the highest level that
works: architecture, types, a lint or CI check "whose error names the file,
type, or function to use instead", then a test. Docs come last: "Nothing fails
when an agent skips them." Then "Prove each new check fails on a real past
mistake."

A check nobody has seen fail may bind nothing. Rerun by another group with
Claude Opus 4.7, one pipeline for verified code reached "99.1% verifier
acceptance" on HumanEval, and 1.9% of the accepted samples carried a certificate
bound to the specification ([Verified but
Vacuous](https://arxiv.org/abs/2611.05590), November 2026). Planted faults prove
only themselves: gates with no false accept on their own corpus let through
23.3% of the faults from "a fresh operator family" ([Bounded
Loops](https://arxiv.org/abs/2609.27871)).

## Outside code

The same parts where no test suite exists, with the limit each source prints:

| Work | The check | Measured limit |
| --- | --- | --- |
| Citations | NVIDIA's [AI-Q](https://docs.nvidia.com/aiq-blueprint/2.2.1/architecture/agents/deep-researcher.html) keeps a registry of "citation keys returned by allowed source tools"; "Unmatched citations are removed and recorded with an audit reason". It accepts a report "only when its exact UTF-8 bytes match the digest" of its last recorded write | None printed. The registry shows that a tool returned the source and leaves open whether the source supports the claim |
| Citations | Working links, relevance and support, scored for 14 models ([Cited but Not Verified](https://arxiv.org/abs/2605.06635), May 2026) | For the strongest models, run in the authors' own agent, links work above 94% of the time, and a model judge finds 39 to 77% of cited claims supported |
| Answers from search | A string match against what the tool returned ([Silent Failures](https://arxiv.org/abs/2612.26750), December 2026) | With the evidence silently removed, agents still answered in 33.9% of episodes. Of those answers 78% were wrong by the study's primary label and 61% by its lenient one. The match passed 42.0% of them, and 55.6% of the ones it passed were wrong. One author, 150 HotpotQA items, eight model configurations |
| Computer use | A model that judges the final screen ([CUAAudit](https://arxiv.org/abs/2603.10577), March 2026) | GPT-4o's accuracy against the benchmarks' own labels: 0.91 on macOSWorld, 0.71 on Windows Agent Arena. Workshop paper |
| Computer use | Model verifiers of whole trajectories ([agreement bias](https://arxiv.org/abs/2507.11662), ICLR 2026) | Such verifiers "can display about 97% recall and 70% accuracy, yet misclassify ~50% of failed trajectories as successes" |
| Computer use | A verifier at every finish step ([VLAA-GUI](https://arxiv.org/abs/2604.21375), April 2026) | Fewer false completions for two models on OSWorld at 100 steps, yet of the tasks that failed, "above 86%" still ended in a claim of success for both. The gate and its judge, a second call to the same model, are measured together |
| Support | Four hand-written, read-only gates before a write ([Reason Less, Verify More](https://arxiv.org/abs/2607.07405), July 2026) | Success on one benchmark's airline tasks rose from 29.6% to 42.0% with gpt-4o-mini; the gates were written from the policy and scored on those same tasks. One gate had "100% precision over 161 fires" and another "only 5% precision" |
| Data | A query engine's validation, run "at most twice" a query (LinkedIn's [text-to-SQL](https://arxiv.org/abs/2507.14372), July 2025) | Against retrieval and a writer alone, the full system cut invented tables and columns from 23% to 1%; experts still rated 53% of its answers correct or close to it. Workshop paper |

## The counter-evidence

The case against more checking, from the same vendors and independent studies:

| What was found | Where, and at what scope |
| --- | --- |
| An instruction to look the order up again after any refund or escalation raised cost by about 23% "without any gain in performance", and a reviewer of every tool call raised it by about 89% and "didn't improve accuracy". The advice: "Avoid redundant verification instructions or intermediate quality review steps" | Anthropic's own toy support-desk benchmark of 44 tickets ([Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/), December 2026) |
| "We found agents were reasonably good at following instructions to completion, so the judge was removed to keep the system simple." Requiring "100% correctness before every single commit" caused "major serialization and slowdowns of effective throughput" | Cursor's multi-agent runs, with no measured comparison. The judge had determined whether the work was complete and whether another iteration should run; the design without it would, among other faults, "claim premature completion" ([self-driving codebases](https://cursor.com/blog/self-driving-codebases), February 2026) |
| The advice is "avoiding completion-time self-checking, as its gains are limited relative to the additional cost and reopening work does not consistently improve the final artifact" | The 17 designs in the studies table ([Rethinking Verification](https://arxiv.org/abs/2610.34577)) |
| 16.0% of trajectories "have produced a correct patch and subsequently lost it" | Three forced revisions by one 7B coder that was given current test traces ([Looping Is Not Reliability](https://arxiv.org/abs/2607.24604)) |
| A repair round "also raises the regression rate by 3 to 9 points and adds 47 to 294 calls per chain" | Ten models on chains of 20 requests ([BOBA](https://arxiv.org/abs/2611.02207)) |
| One model scored 63.14% with a verifier and 66.00% without it | Gemini 3 Flash on OSWorld at 50 steps; at 100 steps the verifier helped ([VLAA-GUI](https://arxiv.org/abs/2604.21375)) |
| "i now consider adversarial reviews mostly a waste of tokens. far better to use those tokens on empirical combined with formal verification" | Tan, November 2026 ([post](https://x.com/poteto/status/2117437607940681849)). Her plugin still ships its review skill and uses it less; there "A finding survives only when a run proves it" (`skills/interrogate/SKILL.md` in [pstack](https://github.com/cursor/plugins/tree/main/pstack)) |

What stands is a check of finished work that names its failure: "Send specific
verification failures back to Claude, and limit retries" ([Unhobbling agent
harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/)). The costs in
the first and third rows are of checks on single actions and of gates that run
nothing themselves. A gate that runs tests cut wrong completions from 29.5% to
2.4% of those accepted in a replay, which cannot show what the model would do
next ([Looping Is Not Reliability](https://arxiv.org/abs/2607.24604)). By
Anthropic's [harness
design](https://www.anthropic.com/engineering/harness-design-long-running-apps)
post (March 2026), an evaluator "is worth the cost when the task sits beyond
what the current model does reliably solo".

## A claim, checked

Before trusting the word "verified", ask what was checked, by whom and on what:

| Question | In this cookbook |
| --- | --- |
| Did the harness run the check, or was the model asked to? | A plan step counts only when the application's verifier returns exactly `True` ([Plans and verification](phase10-planning.md); [research case 21](research-cases.md#21-is-a-step-done-when-its-tool-raises-no-error) varies the verifier). A run's [done check](phase28-done-check.md), when the application gives it one, runs on every final answer, asked for or not. [Edit, Test, Fix](phase18-workspace.md) gives its run none: the model runs the tests, and nothing in the loop waits for a run that passes |
| Was the answer checked before it was returned? | Yes, when the application gives the run a [done check](phase28-done-check.md): it rules before the answer is stored, and `result.check` holds the ruling. Without one a run ends on the first reply with no tool call unless more input is queued, and only an answer that fails the output schema is sent back ([loop.py](../agent/loop.py)) |
| Who gave the verdict, and what had it seen? | The merge queue's reviewer starts in a new session with the task's prompt and "nothing of what the owner said or tried"; only the first word of its answer is read, and the check then runs on the merged files ([Orchestration](phase27-orchestration.md), [example 78](../examples/78_merge_queue.py)) |
| Which state of the files does the pass belong to? | In the [merge queue](phase27-orchestration.md#git-is-the-record), to a commit: a merge is committed only after its check passed on it. The queue itself keeps no file, so the check's output and the verdict are not stored with the commit. A [done check](phase28-done-check.md) runs on the files as they are when the answer arrives and records no hash of them, so nothing yet ties its pass, or a test run inside a coding run, to the files it ran on |
| Has the check been seen to fail? | For graders, yes: [Benchmarks](phase25-benchmarks.md) runs the tests without a fix, the gold patch three times, an agent that does nothing and one that takes a shortcut, and [Evolve programs](phase24-evolve-programs.md) breaks its grader and fixes it. A done check can be run by itself before the work starts, with [`examine()`](phase28-done-check.md#set-it-up), to see it fail. Nothing yet requires that of a check that gates a run: the queue only requires that its check passes before the first merge |
| How often is the gate wrong, in each direction? | For finished work, a done check in [observe mode](phase28-done-check.md#observe-before-you-enforce) records what it finds on each answer and sends none back. Nothing yet counts its wrong passes and wrong blocks. One routing policy is measured in one direction: [Decision models](phase17-decisions.md) counts its wrong accepted answers over labeled cases, which are authored fixtures in the example |
| Could the work reach its own check? | The queue stops a branch that edits the check, "when the check is not among its task's paths". A sandbox that can hide a path hides the grader's files from a candidate, and the benchmark grader drops every change to a test file. A [done check's](phase28-done-check.md#the-model-cannot-reach-the-check) files are out of reach when the application keeps them outside the folder that the agent's tools write in |
| What ends the loop? | A count: the queue's `tries` (2), a plan's `max_revisions` (3), a done check's [`rounds`](phase28-done-check.md#rounds-end-the-loop) (3), after which a failing answer is kept as `unverified`, and a run's `max_turns`. No goal is kept, so nothing starts another run toward one |
| Was the expectation written before the work? | For a plan, the queue and a done check, yes: the application fixes the steps, the verifier and the check before the run. Nothing yet launches a built product or records what a run expects before it acts |
| Did a repeated correction become a check? | Nothing yet: [research case 7](research-cases.md#7-which-rule-belongs-in-the-program) compares a prompt reminder with a check by hand |
| When was a trial graded, and on what? | After it ended: [Evaluation](phase5-evaluation.md) checks each final answer, and [Outcomes](phase16-trajectory.md) grades a run by what it changed |
| On how many runs did a keep decision rest? | One by default: the prompt optimizer's `trials` is 1. It keeps a candidate whose search score rises and whose held-out score does not fall, with no margin for noise ([optimize.py](../agent/ext/improve/optimize.py)) |

## Try it here

Six research cases put these questions to the examples:

- On Checked Steps,
  [Is a step done when its tool raises no error?](research-cases.md#21-is-a-step-done-when-its-tool-raises-no-error)
- On Permissions,
  [When a rule refuses an agent's call, how often is it right?](research-cases.md#23-when-a-rule-refuses-an-agents-call-how-often-is-it-right)
- On Ask and Wake,
  [Does a stuck agent stop and ask for help?](research-cases.md#25-does-a-stuck-agent-stop-and-ask-for-help)
- On Merge Queue,
  [Is an agent's review enough to merge a branch?](research-cases.md#26-is-an-agents-review-enough-to-merge-a-branch)
- On Grade a Code Fix,
  [Does a skipped test count as passed?](research-cases.md#27-does-a-skipped-test-count-as-passed)
- On Done Check,
  [Should the model or the runtime run the check?](research-cases.md#32-should-the-model-or-the-runtime-run-the-check)

Four of the examples run a check that the model cannot skip, all offline:

- `uv run python -m examples.83_done_check` offers a check as a tool, which the
  model never calls; then the runtime runs it on every final answer.
- `uv run python -m examples.18_planning` holds a comparison back until the
  steps it needs have passed the application's verifier.
- `uv run python -m examples.78_merge_queue` merges three branches that each
  pass a check alone, and runs the check again on the merged files.
- `uv run python -m examples.64_resolved` grades the same four patches with a
  grader that reads the agent's own report and with one that does not.
