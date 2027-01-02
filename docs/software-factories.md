# When can a change merge unread?

Revised **2026-12-31**. A **software factory** is "many harnessed loops running
at once, fed by a queue of work and drained through a review gate into
production, with humans owning the whole thing from above" ([Addy
Osmani](https://addyosmani.com/blog/software-factories/), July 2026). He calls
it **dark**, and others say **lights-off**, when "code ships that no human has
read, verified only by other machines". [StrongDM](https://factory.strongdm.ai/)
describes a dark one for software that helped manage user permissions ([Simon
Willison](https://simonwillison.net/2026/Feb/7/software-factory/), February
2026). OpenAI's, for slowdowns in ChatGPT, and Socket's, for a command-line tool
that patches dependencies, keep a person at the merge; [the
parts](#the-parts-of-a-factory) below link each account. The evidence supports a
narrow use: Anthropic, Vercel and Intercom let some changes, chosen for low risk
or small size, merge with no human reviewer and
[report](#merging-unread-for-and-against) few reverts by their own counts, and
the authors of a benchmark of review agents say present evidence supports
lights-off operation "only for narrowly scoped, low-consequence PRs"
([CRBugBench](https://arxiv.org/abs/2610.13668), section 5.1, a preprint of
October 2026). It does not show that code nobody reads stays easy to change, and
StrongDM, whose rule is "Code must not be reviewed by humans", prints no pass
threshold, no number of scenarios and no defect rate.

## The parts of a factory

Each part is in at least two accounts; the last column says what builds it here:

| Part | In the accounts | Lesson in this book |
| --- | --- | --- |
| Intake of work | OpenAI's [Performance Factory](https://openai.com/index/how-openai-performance-factory-keeps-chatgpt-fast/) (November 2026): an alert opens a task in a tracker, and "a dispatch loop that assigns ready work to agents" takes it from there. [Symphony](https://openai.com/index/open-source-codex-orchestration-symphony/) (OpenAI, April 2026): "Every open task gets an agent", from a board such as Linear. [Tejas Kumar](https://tej.as/blog/ai-software-factories-were-a-mistake) (December 2026): an agent "hands tickets to as many coding agents as my token quota allows" | No lesson: a tracker with states and a dispatch loop would teach Parallel Workers, Agent Teams, Always-On Agents and Merge Queue again. Here `run_tasks` takes a list that the orchestrator's model writes from what the person asks, and [Always-On Agents](phase22-always-on.md#three-triggers) wakes a run on a clock or an event |
| A worker in its own checkout | An internal product at OpenAI ([harness engineering](https://openai.com/index/harness-engineering/), February 2026): "bootable per git worktree, so Codex could launch and drive one instance per change". [Stripe](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents) (February 2026): a devbox for each run, "isolated from production resources and the internet"; git worktrees, it says, "wouldn't scale at Stripe" | [Harness as a Worker](phase27-orchestration.md) and [Parallel Workers](phase27-orchestration.md#several-workers-on-one-repository): a worktree for each task and a list of the files it may write. Ports, caches and credentials stay [shared](phase27-orchestration.md#what-a-worktree-keeps-apart) |
| A check that stands in for reading | StrongDM: scenarios, "often stored outside the codebase". Anthropic's [C compiler](https://www.anthropic.com/engineering/building-c-compiler), written by 16 agents (February 2026): GCC as "an online known-good compiler oracle". OpenAI's product: custom lints whose messages "inject remediation instructions into agent context" | [Merge Queue](phase27-orchestration.md#a-merge-queue): one command, run on the merged files. [Resolved](phase25-benchmarks.md#grade-out-of-the-agents-reach): a grader out of the agent's reach |
| A reviewer that is another agent | OpenAI's product: Codex works "in a loop until all agent reviewers are satisfied". The Performance Factory: "a separate Codex session that tries to disprove the proposed diagnosis". pstack, Lauren Tan's plugin for Cursor: "Only a verdict from an agent that did not write the code counts" ([shipping](https://github.com/cursor/plugins/blob/main/pstack/skills/poteto-mode/playbooks/shipping.md)) | Merge Queue's [review station](phase27-orchestration.md#three-stations): a new session that is given the task and nothing the owner said |
| A queue | The [Claude Code team](https://claude.dev/blog/solving-code-review-at-anthropic/) (October 2026): its queue "re-runs every check against main with the change applied, so two PRs that pass separately can't combine into a broken main". [Socket](https://arxiv.org/abs/2610.36254) (preprint, October 2026): a queue "added on day 7" of the 15 days studied | Merge Queue, where three branches pass alone and [fail together](../examples/78_merge_queue.py) |
| A deploy, and what watches it | The Performance Factory: "After an engineer deploys the fix, the workflow wakes an agent to check whether performance has returned to its earlier baseline." [Intercom](https://www.intercom.com/blog/ai-is-approving-our-pull-requests-heres-how-we-made-it-safe) (April 2026): the engineer who ships "is expected to watch it go live" and "be ready to roll back" | No lesson: nothing in this runtime deploys. An always-on agent could look at what was deployed, once [something else](phase22-always-on.md#boundaries) wakes it |
| Escalation to a person | The Performance Factory's configuration lists "which steps need an engineer". OpenAI's product: "Escalate to a human only when judgment is required". Kumar: a label for issues that each lay out "the options and a recommendation", with dependent work blocked until the issue closes. He decided 19 of 21, and no issue made after 14 October has the label | [Ask and Wake](phase27-orchestration.md#a-worker-that-asks) parks a worker until its question is answered; [Durable Approvals](phase13-approvals.md) parks one tool call |

## What stands in for the reviewer

Six things take the place of a person who reads, and some of them leave the
verdict to one. Measured error rates for gates of these kinds are in [How often
a gate is wrong](verifying-agents.md#how-often-a-gate-is-wrong); the limits here
are what the factory accounts and one benchmark add:

| What takes the reader's place | In the accounts | Its limit, measured or stated |
| --- | --- | --- |
| Scenarios held out of the codebase | [StrongDM](https://factory.strongdm.ai/), because "A test, stored in the codebase, can be lazily rewritten to match the code." A model judges the runs, and the score is "satisfaction": "of all the observed trajectories through all the scenarios, what fraction of them likely satisfy the user?" | None printed. [Willison](https://simonwillison.net/2026/Feb/7/software-factory/) asks how to prove that software works "if both the implementation and the tests are being written for you by coding agents". One of the team wrote in July 2026 that new articles were coming ([comment](https://news.ycombinator.com/item?id=49026625)), and the factory's site listed none by the date above |
| A trusted program to compare with | Anthropic's [C compiler](https://www.anthropic.com/engineering/building-c-compiler), against GCC | The author says "it's important that the task verifier is nearly perfect, otherwise Claude will solve the wrong problem", and that by the end "New features and bugfixes frequently broke existing functionality" |
| An agent that reads the change | [OpenAI](https://openai.com/index/harness-engineering/)'s product. On the [Claude Code team](https://claude.dev/blog/solving-code-review-at-anthropic/), "Automated review can clear a low-risk change, but it can't fill a slot that calls for a human" | The best agent in [CRBugBench](https://arxiv.org/abs/2610.13668) "catches 71.9% of bugs within its top-5 comments, up from 47.7% (opus-4.6) in five months of model evolution", and 64.2% of those "that humans found after merge", on tasks from 98 open-source repositories, with "sharp performance drops on proprietary industry repositories". Author and reviewer can also go on without end: one Claude Code pull request "went through more than fifty rounds of review and fixes overnight before its author stopped it" |
| An agent that runs the change | [pstack](https://github.com/cursor/plugins/blob/main/pstack/skills/poteto-mode/playbooks/shipping.md): a verifier "runs the change the way a user would", since "Green CI and an approving bot review are not verdicts". Augment: its Verifier "deploys the change to a live environment" and reports what it saw ([post](https://www.augmentcode.com/blog/the-bottleneck-moved-to-verification-so-we-automated-that-too), July 2026) | No error rate from either. Augment's "never posts a pass-or-fail result" and "leaves the judgment to the reviewer" |
| Evidence a person looks at | [Symphony](https://openai.com/index/open-source-codex-orchestration-symphony/): "a review packet that includes a video walkthrough of the feature working inside the real product". Tan: "our code review process has now really shrunk into looking at verification artifacts instead" ([machine transcript](https://sozai.app/transcript/all-code-is-slop-lauren-tan-spacexsi/) of a November 2026 talk) | By Tan's own report the share of her team's pull requests that is reverted "is steady at about half a percent". "A bug fixed in a subsequent PR would escape that count" ([page of her talk](https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine)) |
| A policy or a classifier | In [Claude Ship](https://claude.com/resources/articles/introducing-claude-ship) (November 2026), Claude "can approve routine changes on its own if the policy allows it". Vercel's classifier calls each pull request high or low risk | By Vercel's own count it "flags 93% of data integrity PRs and 92% of security PRs as HIGH risk" ([archive copy](http://web.archive.org/web/20260407105633/https://vercel.com/blog/58-percent-of-prs-in-our-largest-monorepo-merge-without-human-review), April 2026) |

The rule behind the table is **back pressure**, a term that [Geoffrey
Huntley](https://ghuntley.com/ralph/) used before
[Osmani](https://addyosmani.com/blog/software-factories/) put it this way: "you
can only hand a loop as much autonomy as you can cheaply and reliably verify,
and not one inch more". Tan calls the term software factory "just marketing"
([post](https://x.com/poteto/status/2118613050462728659)). She recommends an
automated trigger "only once the agent can write good code, verify it and act on
the issues it finds" ([page of her
talk](https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine)).

## Merging unread: for and against

Reading is where a change now waits. At 655 firms on one analytics vendor's
platform, "after adoption of AI agents, the average time from the code's review
submission to its merge increases by 56.1%" ([Chen and
Stratton](https://fion.ac/jellyfish.pdf), a job market paper, December 2026).
What is known about skipping it:

| Side | Finding | Scope |
| --- | --- | --- |
| For | "96% of our changes across our web and desktop, mobile and CLI repos went in with one human or fewer, and about a third went in with no human review at all, where policy allows". "Reverts per 1,000 changes fell from 4.9 in June to 1.6 in October" | Anthropic's own numbers, by early November ([Our PRs doubled every 45 days](https://claude.dev/blog/our-prs-doubled-every-45-days/), December 2026). "One human or fewer counts a human author plus anyone who approved the final commit". The revert rate is over all merged changes, read or not, and "Fix-forwards are not counted as reverts" |
| For | "an agent reviews and merges 58% of those pull requests without a human reviewer", and by the revert rate "Skipping review made no measurable difference" | [Vercel](http://web.archive.org/web/20260407105633/https://vercel.com/blog/58-percent-of-prs-in-our-largest-monorepo-merge-without-human-review)'s own numbers, for its largest monorepo (April 2026); [the verifying guide](verifying-agents.md#how-often-a-gate-is-wrong) has the reverts on each side |
| For | "over 19% are auto-approved with no human reviewer in the loop", after a pilot of over 100 pull requests with "zero reverts of AI-approved PRs" | [Intercom](https://www.intercom.com/blog/ai-is-approving-our-pull-requests-heres-how-we-made-it-safe)'s own numbers, for its two main codebases (April 2026) |
| For | "Humans may review pull requests, but aren't required to.", and agents "often squash and merge their own pull requests" | [OpenAI](https://openai.com/index/harness-engineering/)'s internal product, with "roughly 1,500 pull requests" in five months (February 2026). The post prints no defect rate. An agent that goes from prompt to merge, it says, "should not be assumed to generalize without similar investment" |
| For | "most product code that we land no longer really requires deep human review", and after each release an agent tests the build as a user would: "For each bug it finds, it opens a PR with a fix and automatically merges it." | Tan, of her own team ([machine transcript](https://sozai.app/transcript/all-code-is-slop-lauren-tan-spacexsi/) and [page](https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine) of her talk, November 2026) |
| For | The reading that goes away may be thin: "over half of PRs were approved (by humans) with zero comments", and "The one incident-causing rollback" had been read: "A human reviewed it, approved it, and merged it."; "One reviewer approved 502 CLI PRs without requesting changes, questioning review effectiveness" | [Vercel](http://web.archive.org/web/20260407105633/https://vercel.com/blog/58-percent-of-prs-in-our-largest-monorepo-merge-without-human-review), by its own count, before its change and during the trial; [Socket](https://arxiv.org/abs/2610.36254)'s factory, where a second person approved 534 of 541 merged pull requests |
| For | "the harness proved strong enough to replace code review as the primary source of correctness" | [Datadog](https://www.datadoghq.com/blog/ai/harness-first-agents/)'s own account of two infrastructure projects checked by simulation and formal methods, both run in staging (March 2026). They "still kept a human in the loop", who "designed the harness, set the targets, and approved the architecture" |
| Against | "For consequential changes, review agents are better treated as scalable peers that broaden coverage while an accountable human retains the final decision." | The authors of [CRBugBench](https://arxiv.org/abs/2610.13668), from 1,000 tasks in open-source repositories and 800 from one large company |
| Against | "at least 5.6% of issues marked as fixed were later found to have incorrect fixes", although a person had approved nearly every merge. Agents also "authored 40 of 58 PRs that changed CI workflows", and two model raters put 7 of the agents' changes down as loosening checks | [Socket](https://arxiv.org/abs/2610.36254)'s factory: 25 of 450 issues. The authors work at Socket. People had reviewed the workflow changes, and the authors "found no evidence of intentional gaming and did not test whether agent CI changes caused escapes" |
| Against | Code that passes its tests can still be code a maintainer would refuse | Maintainers who read agent pull requests for [METR](https://metr.org/notes/2026-03-10-many-swe-bench-passing-prs-would-not-be-merged-into-main/) (March 2026); [the verifying guide](verifying-agents.md#how-often-a-gate-is-wrong) has the numbers |
| Against | Other factories keep a person at the merge. At Stripe "the engineer opens the PR and requests a review from another Stripe engineer"; at the Performance Factory "An engineer reviews the PR and decides whether to merge it."; Socket's two "retained human approval" | Their own accounts ([Stripe](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents), [OpenAI](https://openai.com/index/how-openai-performance-factory-keeps-chatgpt-fast/), [Socket](https://arxiv.org/abs/2610.36254)). OpenAI graded 70% of 100 suggested root causes as accurate and adds: "Getting fixes right has been harder than finding the cause." It is exploring how agents could pick out low-risk changes and "eventually ship those fixes without a human in the loop" |
| Against | "We don't yet have circuit breakers that tighten approval when those numbers move; engineers here want them before more code moves to zero-human merges." | The [Claude Code team](https://claude.dev/blog/solving-code-review-at-anthropic/) on its own repository (October 2026). In December the company [described](https://claude.dev/blog/our-prs-doubled-every-45-days/) a monitor on its target metrics |
| Against | "If these patterns really do add $20,000/month per engineer to your budget they're far less interesting to me." | [Willison](https://simonwillison.net/2026/Feb/7/software-factory/), on StrongDM's advice to spend "at least $1,000 on tokens today per human engineer" |
| Against | "What we don't yet know is how architectural coherence evolves over years in a fully agent-generated system." | [OpenAI](https://openai.com/index/harness-engineering/) on its internal product, after five months |

The first three rows count reverts, each company its own. A revert is a fault
that somebody noticed and undid, so the count leaves out faults nobody has found
and code that has become harder to change. That reading is this cookbook's own.
Dex Horthy, whose account is [below](#factories-that-ended), writes that "There
are no good benchmarks for a model's ability to maintain codebase quality".

## Factories that ended

Each row is one author's account of a factory of their own:

| Author, and what ran | What went wrong | What followed |
| --- | --- | --- |
| [Tejas Kumar](https://tej.as/blog/ai-software-factories-were-a-mistake), December 2026: from 13 October, agents working through a Linear board to build his startup's product | On 4 December 70 tickets stood in progress, and 65 of them had not been touched since 24 November. "The agents can write the code. What breaks is everything that has to come back through a person: the questions, the status, the decisions and the trust." | "I'm going back to using an agent as a tool." His limit on work in progress is now 3, and "A ticket an agent closed is a claim." He allows that his factory may have been "stupid or poorly built" |
| [Dex Horthy](https://raw.githubusercontent.com/humanlayer/advanced-context-engineering-for-coding-agents/main/wsff.md), July 2026: "In July 2025 we went full lights-off", with people reading only specs and tickets | "Eventually you have to suck it up and go dig into the codebase you stopped reading three months ago". After about the third time, in November, "we decided it would be easier to rewrite from scratch" | People settle the design before the agent builds, and read the code: "For now, the judge is you". A small fix still goes straight to an agent. His company sells tools for this work, and he calls his view possibly "a tad biased" |
| Steve Yegge, as quoted by [Simon Willison](https://simonwillison.net/2026/Aug/4/steve-yegge/), August 2026: Gas Town, "intended to be reusable, but I only ever wound up using it to build itself" | "Up through 4.6 it was working brilliantly." The next version of the model brought a habit that "prevented Opus from ever converging on being ready to do real work" | "Gas Town effectively burned down. It had other problems, too, but 4.7 was the final straw." |

Read together, and this reading is the cookbook's own, the three broke at
different places: one person's attention, the upkeep of code nobody had read,
and, as the last of several problems, the habits of one model version.

## Where the check stands: before the merge or after

A check before the merge keeps the main branch passing, and each change waits
for the ones ahead of it. Anthropic reports that it could not do this for its
monorepo, and tests after the merge instead:

| Where the check stands | Who | What they report |
| --- | --- | --- |
| After the merge, before the deploy | Anthropic's monorepo ([post](https://www.anthropic.com/research/redesigning-source-control), October 2026), where merges went from "around 2,500 code changes merged per day" in May to "over 30,000 per day" by September | "A proper merge queue, for example, doesn't make much sense at agent scale." "We haven't been able to effectively replicate the industry standard of a global repository lock on the merge queue, so instead, we've invested in post-merge and pre-deploy automated testing." Concurrent changes can then conflict, and Claude "can typically fix these conflicts faster than humans can even identify them". The team does not expect this "to suit every case". For the source control system they built, its members "still review every change request", "but they now examine the intent of the change as opposed to reading every line of code" |
| Before, in a queue | [Claude Code](https://claude.dev/blog/solving-code-review-at-anthropic/)'s own repository, at the same company (October 2026) | Every check runs again on the merged result, as the table of parts quotes |
| Before, in a queue added on day 7 | [Socket](https://arxiv.org/abs/2610.36254) | It "rejected 29 failing agent PRs and delayed others a median 26 minutes as daily merges doubled". Agents also moved end-to-end tests to nightly runs, "delaying detection of breakage until after merge" |
| Few gates that block | [OpenAI](https://openai.com/index/harness-engineering/)'s internal product | "corrections are cheap, and waiting is expensive", yet "This would be irresponsible in a low-throughput environment." |
| No single gate | [Cursor](https://cursor.com/blog/self-driving-codebases)'s research browser (February 2026), at a peak of "~1,000 commits per hour" | The agent that integrated all work "quickly became an obvious bottleneck" and was removed. The author suggests, and does not report running, a "green" branch that an agent repairs before a release. The browser "was not intended to be used externally" |

This book's queue checks before. In [example 78](../examples/78_merge_queue.py)
three branches pass the check alone, and with the third merged it fails:
`AssertionError: the totals count 1100 and the rows hold 1070: a row is counted twice`.
The queue commits a merge only after the check has passed on the merged files,
and sends the branch that failed back to the worker that wrote it. The price is
the wait: candidates go through [one at a
time](phase27-orchestration.md#boundaries), reviews included.

## Stand-ins for outside services

StrongDM runs its scenarios against **digital twins**, programs that behave as
an outside service does, for Okta, Jira, Slack, Google Docs, Google Drive and
Google Sheets. With them the team can "test failure modes that would be
dangerous or impossible against live services". It checks a twin "against the
live dependency until we stop finding behavioral differences", and prints no
figure for how close the twins came ([Digital Twin
Universe](https://factory.strongdm.ai/techniques/dtu)). Anthropic's source
control team reports "hermetic simulations of every non-trivial infrastructure
and source control interaction we've ever encountered"
([post](https://www.anthropic.com/research/redesigning-source-control)).

This book has no lesson on twins: no source prints how faithful one is, and the
examples already run against a scripted model, a scripted harness or a local
server. Those show a mechanism and say nothing of how the real service behaves,
so the harness adapters were also [run against the real
CLIs](phase27-orchestration.md#checked-against-the-clis).

## Which changes may skip a person

The printed rules sort changes mostly by what a mistake would cost:

| Source | May merge with no person | Goes to a person |
| --- | --- | --- |
| [Claude Code team](https://claude.dev/blog/solving-code-review-at-anthropic/) (October 2026) | "Docs, copy, internal-only features, additive changes behind a flag", once automated review and security checks are green, and only from authors "on the repo's trusted list" | One person for "Ordinary product changes, and changes to sensitive areas such as caching, the auto-updater, or system prompts", two for "The highest-risk code". Always a person for "any CI workflow file" |
| Anthropic's [CLI and apps](https://claude.dev/blog/our-prs-doubled-every-45-days/) (December 2026) | Low risk, "while still having a monitor that goes off whenever our target metrics go off the rails" | "anything that has to do with billing, handling user data, security, logging in, or managing credentials" |
| [Claude Approvals](https://code.claude.com/docs/en/approvals-policy) | What a team's policy file allows. The file is read "from the default branch", so a pull request cannot loosen the rule that judges it. For most customers Anthropic recommends it "first in observe-only mode" ([post](https://claude.com/resources/articles/introducing-claude-ship)) | What the policy says, and normally any change to the policy file itself, though that person can be the change's author |
| [Vercel](http://web.archive.org/web/20260407105633/https://vercel.com/blog/58-percent-of-prs-in-our-largest-monorepo-merge-without-human-review) (April 2026) | "UI changes, styling, tests, documentation, refactors, and feature flags that are turned off", after a first phase in which "Nothing changed operationally for the agent or the team" | "changes to authentication, payments, data integrity, security, and infrastructure", 100 or more changed files, and paths with a code owner |
| [Intercom](https://www.intercom.com/blog/ai-is-approving-our-pull-requests-heres-how-we-made-it-safe) (April 2026) | What its agent approves | "It won't approve large PRs." "Any engineer can request a human review on any change, at any time." |
| [Thoughtworks Radar 35](https://www.thoughtworks.com/radar/techniques) (November 2026) | "Low-risk changes can be auto-merged by coding agents through a continuous integration pipeline." Sorting them with a model "is fallible" | "Intermediate-risk changes go through human review." "The riskiest or hardest-to-reverse changes are reserved for humans to apply." |
| [Tejas Kumar](https://tej.as/blog/ai-software-factories-were-a-mistake) (December 2026), for what his agents decide | What can be undone | "money, people's data, anything I can't take back" |

The next table is this cookbook's own synthesis, which no source prints and
nothing has tested. It is stricter than Vercel's rule on tests and refactors:

| Kind of change | What it would need to skip a person |
| --- | --- |
| Text that nothing runs, such as a page of docs or a comment | The build and the links pass. Text that instructs an agent belongs in the fifth row |
| A small fix for a known fault | A test that fails without the fix and passes with it, no existing test changed, and the check passing on the merged files |
| New behavior behind a flag that is off | A check that the flag is off by default. Turning it on is a change of its own, and a person decides it |
| A refactor, or the first use of a pattern others will copy | A design that a person has agreed to first, since no check here measures how easy the code is to change |
| A change to what decides the merge: tests, CI, the policy, an agent's instructions | It never skips one |
| A change that cannot be taken back: stored data, payments, credentials, a public interface | It never skips one, at the merge or when it is applied |

## A claim, checked

Ask these of any claim that a team ships without reading. The questions on the
check itself are in [the verifying guide](verifying-agents.md#a-claim-checked):

| Question | In this cookbook |
| --- | --- |
| Who decided what to build? | The person says what they want, and the orchestrator's model splits it into tasks. None of its four tools asks for approval; a host that wants a person to see the list first replaces the tool's `needs_approval` ([Orchestration](phase27-orchestration.md#boundaries)) |
| Does a person see a change before it reaches `main`? | The queue merges on a branch of its own, and by default the person moves `main`. Nothing shows them the diff or records that it was read, and an orchestrator whose shell has `git=True`, as in the chapter's own example, [can make that merge itself](phase27-orchestration.md#a-shell-for-the-orchestrator) |
| Which rule lets a change skip a person? | None. A [durable approval](phase13-approvals.md) covers one tool call with its exact arguments, and nothing sorts a change by its risk |
| How much may wait for a person at once? | No limit. `cap` bounds the harnesses that run, 2 by default, and a task that asks [gives up its slot](phase27-orchestration.md#parked-then-woken), so questions can pile up |
| What does a question to a person carry? | Its text, 4,000 characters at most, who asked and whom. It has no field for the options, a recommendation or the work that waits on it ([ask.py](../agent/ext/orchestration/ask.py)) |
| What runs after the merge? | Nothing in the runtime. An [always-on agent](phase22-always-on.md#boundaries) can be woken to look, and "does not watch anything itself" |
| Can a change be undone, and is that counted? | Each branch merged by the queue has a merge commit of its own, which git can revert. Nothing here reverts one or counts reverts |
| Can the check keep up with the changes? | It takes one at a time. It may run for 60 seconds by default, which is what the orchestrator's `merge` uses, and [120 at most](phase27-orchestration.md#a-merge-queue), so a longer test suite does not fit |
| Do the stand-ins behave as the real thing does? | In part. Whole turns were run against Claude Code, the Codex CLI and the Antigravity CLI on the dates printed, and some later changes to the driver are "checked by the offline tests alone". The page says to run each adapter once against the installed version before relying on it ([Checked against the CLIs](phase27-orchestration.md#checked-against-the-clis)) |
| What did a merged change cost? | Each worker's log keeps the usage its harness reported. "Nothing here adds usage across turns or harnesses" ([Boundaries](phase27-orchestration.md#boundaries)) |

## Try it here

These examples run offline, and four of the lessons have a research case:

| Lesson | Research case | Example |
| --- | --- | --- |
| Parallel Workers | None yet | `uv run python -m examples.77_isolate_workers`: one of three workers is sent back for a file its task may not write |
| Always-On Agents | None yet | `uv run python -m examples.57_always_on`: a clock and a webhook start one agent's three runs, one at a time |
| Merge Queue | [Is an agent's review enough to merge a branch?](research-cases.md#26-is-an-agents-review-enough-to-merge-a-branch) | `uv run python -m examples.78_merge_queue`: three branches pass alone and fail together |
| Ask and Wake | [Does a stuck agent stop and ask for help?](research-cases.md#25-does-a-stuck-agent-stop-and-ask-for-help) | `uv run python -m examples.79_call_orchestrator`: two parked workers each wake with the answer to their question |
| Grade a Code Fix | [Does a skipped test count as passed?](research-cases.md#27-does-a-skipped-test-count-as-passed) | `uv run python -m examples.64_resolved`: an agent rewrites a test it can see, and one of two graders passes it |
| Durable Execution | [When is it safe for an agent to repeat a write?](research-cases.md#22-when-is-it-safe-for-an-agent-to-repeat-a-write), from a study with six simulated services | `uv run python -m examples.16_durable`: a process dies after a write and before its result is saved |
