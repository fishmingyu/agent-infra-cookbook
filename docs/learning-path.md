# Your learning path

Follow one report assistant through thirteen stages: it reads expenses, prepares a
draft, requests approval and checks the saved result. Each lesson isolates
one mechanism. The report assistant is a shared design exercise; the lessons and
standalone Python examples do not assemble or run that complete application.

The book is one course of 60 lessons in thirteen stages, read in order and numbered 01 to 60. A lesson taught in parts
keeps one number and gives each part a letter, as 02-a and 02-b do; the reader marks each part, and the lesson counts
as completed when all its parts are. The book counts lessons from its curriculum, and `tests/test_book.py` checks
the counts on this page against it. There are two kinds of lesson:

- **Core lessons:** 25 lessons, the introduction and 24 more, about 200 minutes of estimated activity. They are
  enough to understand an agent with a stored session, a managed context, extensions, and controlled effects that an
  injected order cannot widen; changes tested in a workspace, answers held to the application's own check, and work that
  outlives a crash; three ways for one agent to reach another and one job fanned out over many; an evaluation whose
  grader has been tested; and the loop that improves an agent, from a prompt to the proposer itself.
- **Optional deep dives:** 35 lessons, marked with an asterisk in the book and "Deep dive" in the table below. A
  reader may skip any of them.

The course starts with **Talk to an LLM**, where the reader composes a request to a scripted model and inspects it.
Every lesson stays open, whatever the reader has finished, and “Next lesson” follows the order of the course. The
reader marks each lesson complete; nothing is graded.

## One assistant, thirteen stages

| Stage | Apply it to the report assistant |
| --- | --- |
| 1. Basic Agent | The report assistant reads expenses and uses the results to answer. |
| 2. Context and Memory | The report conversation continues after the assistant restarts, stays usable as it grows, and a new one follows the user’s reporting preferences. |
| 3. Extensions | The assistant prepares each request for its current user, finds the reporting instructions and connects an expense service. |
| 4. Safety and Permissions | The assistant writes a report file only with a program its user may run, asks first wherever no sandbox bounds the command, and its sandbox keeps the write inside the project. |
| 5. Coding Agents | The assistant fixes a bug in its own export code, and its tests show the fix works. |
| 6. Verification | When the assistant answers that it saved July’s report, Kim’s own check has run on the file, and the result says whether it passed. |
| 7. Long-Running Work | The assistant survives a restart without repeating an order that may already have gone out, waits for Kim’s approval from one process to the next, takes your notes while it works, and files receipts with no one at the keyboard. |
| 8. Tools at Scale | The assistant holds every reporting tool, totals the expense records in one program, and reads its sources at the same time. |
| 9. Between Two Agents | A subagent adds up July’s receipts, a policy question reaches the agent that can answer it, two clerks who share a receipt read it once, and neither of two writers erases the other’s line. |
| 10. Many Agents | A clerk of its own totals each July category, three at a time, a drafter and a checker share one task list, and every run draws on one token allowance. |
| 11. Outside Agents | A program splits a change to the July report into tasks, and coding harnesses do them, each in a checkout of its own. A merge queue brings the branches together under Kim’s check. A worker that needs her answer asks, and goes on once she has answered, and one conversation can move from one harness to another. |
| 12. Evaluation | The assistant saves July’s report in two of three trials, the record of the other says why it failed, and the grader has been tried on agents whose result is known. |
| 13. Self-Improvement | The assistant’s prompt gets better at totals it has never seen, a rewrite that only memorized an answer is refused, and the proposer that was kept writes the next one. |

Every stage but Tools at Scale and Outside Agents has at least one core lesson. A stage's deep dives come after its core
lessons, except in Self-Improvement, which ends on a core lesson that uses what the stage built. Tools at Scale and
Outside Agents have only deep dives, and no core lesson relies on them. A stage's core lessons end with an ungraded
design checkpoint that asks how their contracts apply to the same report assistant; a stage of deep dives shows it after
its last lesson.

## Start with a research question

[Thirty-three cases from March to December 2026](research-cases.md) connect published results to decisions
in Tool Search, Sharing a Finding, Tracing, Context Compaction, Retrieval, Repeated Trials, Programmatic Tools, “Edit,
Test, Fix”, Held-Out Tasks, Skills From Experience, Evolve a Program, Recursive Self-Improvement, Prompt Caching,
Prompt Injection, Approval, Durable Approvals, Subagents, Saved Facts, Model Context Protocol, Skills, Checked
Steps, Durable Execution, Permissions, MCP Loading, Ask and Wake, Merge Queue, Grade a Code Fix, Why a
Trial Failed, Test the Grader, Checkpoints, Shared Budget and Done Check.
Choose a question under a stage on the learning
path or search for “research cases”. Compare two possible actions, check the evidence and follow the lesson link to
see the mechanism.
You can return to your previous lesson.
At the end of each stage, **Compare a worked answer** reveals one design and a record to inspect.

## Recommended first pass

Talk to an LLM → Message History → System Prompt → Tools & Execution → The Agent Loop → Sessions → Context Compaction → Hooks → Skills → Model Context Protocol → Approval → Permissions → Sandbox → Prompt Injection → Workspace Tools → Edit, Test, Fix → Done Check → Durable Execution → Subagents → Handoffs → Messages Between Agents → Agent Swarm → Repeated Trials → Why a Trial Failed → Test the Grader → The Improvement Loop → Held-Out Tasks → Recursive Self-Improvement

Message History and System Prompt form the two parts of Messages. Their figures show what the application keeps
and what each request sends. Tools follows four steps: define the tool, send the request, receive a call, then
return the result. Every later lesson shows a flow figure that plays the mechanism step by step, but Search Indexes,
Programmatic Tools and Sharing a Finding, which have a figure of their own. A film, where a lesson has one, is the Run
trace under **Go deeper**. Return to the deep dives when the core contracts make sense.
Times are editorial estimates, not measured completion times.

## Find the implementation

Lesson numbers follow the order of the course, and the table gives each part its letter. Each chapter's file name keeps
a phase number, which records the order the code was built in; the numbers stay so that existing links keep working.
One chapter can serve several lessons: [Context and sessions](phase4-context.md) covers Sessions and Context
Compaction, and [Context engineering](phase6-context-engineering.md) covers Structured Output, Prompt Caching, Saved
Facts and Hooks. A lesson's reference panel names its chapter, and this table links each lesson to it.

| Lesson | Route | Chapter |
| --- | --- | --- |
| 01. Talk to an LLM | Introduction | [Model requests](phase1-model.md) |
| 02-a. Message History | Core | [Model requests](phase1-model.md) |
| 02-b. System Prompt | Core | [The agent loop](phase3-agent-loop.md) |
| 03. Tools & Execution | Core | [Tools](phase2-tools.md) |
| 04. The Agent Loop | Core | [The agent loop](phase3-agent-loop.md) |
| 05. Streaming | Deep dive | [API reference · Streaming events](reference/agent-loop.md) |
| 06. Retries | Deep dive | [Model requests](phase1-model.md) |
| 07. Structured Output | Deep dive | [Context engineering](phase6-context-engineering.md#ask-for-structured-output) |
| 08. Sessions | Core | [Context and sessions](phase4-context.md) |
| 09. Context Compaction | Core | [Context and sessions](phase4-context.md) |
| 10. Prompt Caching | Deep dive | [Context engineering](phase6-context-engineering.md) |
| 11. Branches | Deep dive | [API reference · Context branches](reference/branches.md) |
| 12. Retrieval | Deep dive | [Retrieval memory](phase11-retrieval.md) |
| 13. Search Indexes | Deep dive | [Retrieval memory](phase11-retrieval.md) |
| 14. Updates & Expiry | Deep dive | [Retrieval memory](phase11-retrieval.md) |
| 15. Saved Facts | Deep dive | [Context engineering](phase6-context-engineering.md#keep-facts-between-conversations) |
| 16. Hooks | Core | [Context engineering](phase6-context-engineering.md) |
| 17. Skills | Core | [Skills and discovery](phase9-skills.md) |
| 18. Model Context Protocol | Core | [MCP client](phase5-mcp.md) |
| 19-a. Approval | Core | [Sandbox and safety](phase5-safety.md) |
| 19-b. Permissions | Core | [Injection and authority](phase15-capabilities.md) |
| 19-c. Sandbox | Core | [Sandbox and safety](phase5-safety.md) |
| 20. Prompt Injection | Core | [Injection and authority](phase15-capabilities.md) |
| 21. Sandbox Strength | Deep dive | [Sandbox and safety](phase5-safety.md) |
| 22. Workspace Tools | Core | [Coding workspace](phase18-workspace.md) |
| 23. Edit, Test, Fix | Core | [Coding workspace](phase18-workspace.md) |
| 24. Command Limits | Deep dive | [API reference · Sandbox and commands](reference/safety.md) |
| 25. Checkpoints | Deep dive | [API reference · Workspace and checkpoints](reference/workspace.md) |
| 26. Workspace Layers | Deep dive | [Coding workspace](phase18-workspace.md) |
| 27. Done Check | Core | [Done checks](phase28-done-check.md) |
| 28-a. Checked Steps | Deep dive | [Plans and verification](phase10-planning.md) |
| 28-b. Plan Mode | Deep dive | [Plans and verification](phase10-planning.md) |
| 29. Durable Execution | Core | [Durable execution](phase8-durable.md) |
| 30. Durable Approvals | Deep dive | [Durable approvals](phase13-approvals.md) |
| 31. Steering | Deep dive | [API reference · Interactive inputs](reference/interactive-inputs.md) |
| 32. Always-On Agents | Deep dive | [Always-on agents](phase22-always-on.md) |
| 33-a. Tool Search | Deep dive | [Skills and discovery](phase9-skills.md) |
| 33-b. MCP Loading | Deep dive | [MCP client](phase5-mcp.md#load-servers-eagerly-or-lazily) |
| 34. Programmatic Tools | Deep dive | [Programmatic tools](phase12-programmatic.md) |
| 35. Background Tools | Deep dive | [Asynchronous tools](phase7-async-tools.md) |
| 36. Subagents | Core | [Subagents](phase5-subagents.md) |
| 37. Handoffs | Core | [Handoffs](phase20-handoffs.md) |
| 38. Messages Between Agents | Core | [Agent teams](phase21-agent-teams.md#one-message-between-two-agents) |
| 39. Shared State | Deep dive | [Shared state](phase14-coordination.md) |
| 40. Agent Swarm | Core | [Agent swarm](phase19-agent-swarm.md) |
| 41. Agent Teams | Deep dive | [Agent teams](phase21-agent-teams.md) |
| 42. Sharing a Finding | Deep dive | [When does an agent swarm help?](agent-swarms.md) |
| 43. Shared Budget | Deep dive | [API reference · Shared model budget](reference/shared-budget.md) |
| 44. Remote Agents | Deep dive | [Remote agents](phase26-remote-agents.md) |
| 45. Harness as a Worker | Deep dive | [Orchestration](phase27-orchestration.md) |
| 46. Cross-Harness Conversation | Deep dive | [Orchestration](phase27-orchestration.md) |
| 47. Parallel Workers | Deep dive | [Orchestration](phase27-orchestration.md) |
| 48. Ask and Wake | Deep dive | [Orchestration](phase27-orchestration.md) |
| 49. Merge Queue | Deep dive | [Orchestration](phase27-orchestration.md) |
| 50. Repeated Trials | Core | [Evaluation](phase5-evaluation.md) |
| 51. Why a Trial Failed | Core | [Outcomes and resource evidence](phase16-trajectory.md) |
| 52. Test the Grader | Core | [Benchmarks](phase25-benchmarks.md) |
| 53. Grade a Code Fix | Deep dive | [Benchmarks](phase25-benchmarks.md) |
| 54. Tracing | Deep dive | [API reference · Cross-process traces](reference/tracing.md) |
| 55. The Improvement Loop | Core | [Prompts and skills from experience](phase23-prompts-and-skills.md) |
| 56. Held-Out Tasks | Core | [Prompts and skills from experience](phase23-prompts-and-skills.md) |
| 57. Skills From Experience | Deep dive | [Prompts and skills from experience](phase23-prompts-and-skills.md) |
| 58. Evolve a Program | Deep dive | [Evolve programs and tools](phase24-evolve-programs.md) |
| 59. A Grader Out of Reach | Deep dive | [Evolve programs and tools](phase24-evolve-programs.md) |
| 60. Recursive Self-Improvement | Core | [Recursive self-improvement](phase29-recursive-improvement.md) |

Use the chapters and `docs/reference/` to look up APIs, boundaries and the real Python
source. Use [the local setup](../book/README.md) to build and open the interactive course.
Browser progress and notes are keyed by stable lesson ids, so reorganizing the
learning order preserves saved completions and direct links.

## Runtime the course does not teach

The lessons cover one agent, the runs it starts and the checks around them. Four areas of `agent/ext/` go
further. Each has its docs and offline examples, and no lesson; read them after the stages they build on.

| Area | Modules | Read | Builds on |
| --- | --- | --- | --- |
| Durable swarms and scheduling | `scheduling/`: `swarm_dispatch`, `scheduler`, `task_graph`, `tasks`, `task_children`, `children`, `child_tree` | [When a swarm helps](agent-swarms.md), [swarm scheduling](reference/swarm-scheduling.md), [swarm dispatch](reference/swarm-dispatch.md), [durable children](reference/children.md), [child trees](reference/child-tree.md), [task phases](reference/task-phases.md), [phase scheduler](reference/phase-scheduler.md), [dependency waits](reference/dependency-waits.md) | Agent Swarm, Long-Running Work |
| Recovery records | `recovery/`: `responses`, `model_steps`, `model_control`, `compaction_jobs`, `background` | [Response records](reference/response-records.md), [model steps](reference/model-steps.md), [compaction jobs](reference/compaction-jobs.md), [automatic summaries](reference/automatic-durable-summaries.md), [context recovery](reference/context-recovery.md) | Durable Execution |
| Native decisions | `decisions/`: `decisions`, `decision_journal` | [Decision models](phase17-decisions.md), [decisions](reference/decisions.md), [decision results](reference/decision-results.md) | Structured Output, Shared Budget |
| Request evidence | `recovery/`: `requests` | [Request evidence](reference/request-evidence.md), [request pipeline](reference/request-pipeline.md) | Tracing |

For current research and the next runtime contracts, read the [Pi / DSH gap audit](frontier-harnesses.md), the
[swarm guide](agent-swarms.md), the [guide to verifying agents](verifying-agents.md), the
[guide to software factories](software-factories.md), the [kernel agent guide](kernel-agents.md) and the
[self-improvement guide](self-improving-agents.md).
