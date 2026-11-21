# Your learning route

For current research and the next runtime contracts, use the
[Pi / DSH gap audit](frontier-harnesses.md), [swarm guide](agent-swarms.md) and
[decision-model series](phase17-decisions.md). These add reading and executable
Python experiments; they are not counted as completed browser questions below.

Follow one report assistant through nine stages: it reads expenses, prepares a
draft, requests approval and checks the saved result. Each lesson isolates
one mechanism. The report assistant is a shared design exercise; the lessons and
standalone Python examples do not assemble or run that complete application.

The interactive learning page is the book's entry point. It is one course of 35 lessons, read in order, with
two kinds of lesson:

- **Core lessons:** 20 lessons (one introduction and 19 questions), about 140 minutes of estimated activity.
  They are enough to understand an agent with a stored session, a managed context, extensions,
  controlled effects, delegated work, verified plans, changes tested in a workspace and outcome checks.
- **Optional deep dives:** 18 lessons, marked with an asterisk, on
  streaming, structured output, branches, memory, tool search, tool programs, async tools, coordination,
  recovery, commands, checkpoints, a shared token budget and tracing. A reader may skip any of them.

The course starts with **Talk to an LLM**, an introduction for composing a request to a scripted model and inspecting it.
Clicking Send with valid input completes the introduction as soon as the request
starts. It counts once toward the progress total; learners may still skip
ahead without completing it. The first
simulated lesson is Message history. Every question stays
accessible. “Next lesson” follows the order of the course. Most simulated
lessons end with a check: a debugging trace, a question with a few answers or, for System prompt,
two assembled requests. A lesson without one is marked complete by the reader. None of these
proves an implemented project or live model.

## One assistant, nine stages

| Stage | Apply it to the report assistant |
| --- | --- |
| 1. Basic agent | The report assistant reads expenses and uses the results to answer. |
| 2. Context and memory | The report conversation continues after the assistant restarts, stays usable as it grows, and a new one follows the user’s reporting preferences. |
| 3. Extensions | The assistant prepares each request for its current user, finds the reporting instructions and connects an expense service. |
| 4. Safety and permissions | The assistant writes a report file only after approval, and only to a destination its user may write. |
| 5. Tools at scale | The assistant holds every reporting tool, totals the expense records in one program, and reads its sources at the same time. |
| 6. Multi-agent | Workers draft report sections while one revision controls the published artifact. |
| 7. Long-running work | The assistant checks source data before comparing expenses, and a restart neither repeats a saved effect nor loses a pending approval. |
| 8. Coding agents | The assistant fixes a bug in its own export code, and its tests show the fix works. |
| 9. Evaluation | The assistant’s success is checked against the saved report and its execution evidence. |

Every stage but Tools at Scale has at least one core question, and a stage's deep dives come after its core
questions. Tools at Scale is optional on the core route: its three deep dives cut what a request carries and how
long the model waits, and no core question relies on them. Each stage
ends with a design checkpoint that asks how its contracts apply to the same report assistant.
These reflections are ungraded and have no side effects.

## Recommended first pass

Talk to an LLM → Message History → System Prompt → Tools & Execution → The Agent Loop → Sessions → Context Compaction → Hooks → Skills → Model Context Protocol → Approval → Permissions → Sandbox → Subagents → Plans & Verification → Workspace Tools → Edit, Test, Fix → Evaluation → Outcomes.

Message history and System prompt form the two parts of Messages. Their films show what the application keeps
and what each request sends. Tools follows four stages: define the handler and schema, send the descriptions,
receive the model's proposal, then run the scripted fixture and return its correlated result. Other simulated
lessons open with a film: change its condition, inspect the outcome, then debug a new trace. Optional predictions
follow the examples. Return to the deep dives when the core contracts make sense. Times are editorial estimates,
not measured completion times.

## Find the implementation

Question numbers follow teaching order. A question taught in parts keeps one
number and gives each part a letter: 02-a and 02-b are the two parts of Messages, 11-a and 11-b those of
Long-term memory and 15-a to 15-c those of Safety controls,
and each is a lesson of its own in the route totals. **Phase numbers follow implementation
order** and remain stable in filenames, examples and existing links. A phase can
support more than one question: Phase 4 covers both context compaction and
sessions, and Phase 6 covers request hooks, output and long-term memory. The
lesson's reference panel names that correspondence explicitly.

Shared phase guides appear once; this table links each learning question to its
owning guide.

| Question | Route | Implementation guide |
| --- | --- | --- |
| 01. Talk to an LLM | Introduction | [Phase 1 · Model requests](phase1-model.md) |
| 02-a. Message History | Core | [Phase 1 · Model requests](phase1-model.md) |
| 02-b. System Prompt | Core | [Phase 3 · Agent loop](phase3-agent-loop.md) |
| 03. Tools & Execution | Core | [Phase 2 · Tool execution](phase2-tools.md) |
| 04. The Agent Loop | Core | [Phase 3 · Agent loop](phase3-agent-loop.md) |
| 05. Streaming | Deep dive | [API reference · Streaming events](reference/agent-loop.md) |
| 06. Structured Output | Deep dive | [Phase 6 · Structured output](phase6-context-engineering.md) |
| 07. Sessions | Core | [Phase 4 · Context and sessions](phase4-context.md) |
| 08. Context Compaction | Core | [Phase 4 · Context and sessions](phase4-context.md) |
| 09. Branches | Deep dive | [API reference · Context branches](reference/branches.md) |
| 10. Retrieval | Deep dive | [Phase 11 · Retrieval memory](phase11-retrieval.md) |
| 11-a. Saved Facts | Deep dive | [Phase 6 · Long-term memory](phase6-context-engineering.md) |
| 11-b. Updates & Expiry | Deep dive | [Phase 11 · Retrieval memory](phase11-retrieval.md) |
| 12. Hooks | Core | [Phase 6 · Context engineering](phase6-context-engineering.md) |
| 13. Skills | Core | [Phase 9 · Skills and discovery](phase9-skills.md) |
| 14. Model Context Protocol | Core | [Phase 5 · MCP client](phase5-mcp.md) |
| 15-a. Approval | Core | [Phase 5 · Sandbox and safety](phase5-safety.md) |
| 15-b. Permissions | Core | [Phase 15 · Injection and authority](phase15-capabilities.md) |
| 15-c. Sandbox | Core | [Phase 5 · Sandbox and safety](phase5-safety.md) |
| 16. Tool Search | Deep dive | [Phase 9 · Skills and discovery](phase9-skills.md) |
| 17. Programmatic Tools | Deep dive | [Phase 12 · Programmatic tools](phase12-programmatic.md) |
| 18. Async Tools | Deep dive | [Phase 7 · Asynchronous tools](phase7-async-tools.md) |
| 19. Subagents | Core | [Phase 5 · Subagents](phase5-subagents.md) |
| 20. Agent Coordination | Deep dive | [Phase 14 · Agent coordination](phase14-coordination.md) |
| 21. Plans & Verification | Core | [Phase 10 · Plans and verification](phase10-planning.md) |
| 22. Durable Execution | Deep dive | [Phase 8 · Durable execution](phase8-durable.md) |
| 23. Durable Approvals | Deep dive | [Phase 13 · Durable approvals](phase13-approvals.md) |
| 24. Background Runs | Deep dive | [Phase 3 · Agent loop](phase3-agent-loop.md) |
| 25. Workspace Tools | Core | [Phase 18 · Coding workspace](phase18-workspace.md) |
| 26. Edit, Test, Fix | Core | [Phase 18 · Coding workspace](phase18-workspace.md) |
| 27. Commands & Tests | Deep dive | [API reference · Sandbox and commands](reference/safety.md) |
| 28. Checkpoints | Deep dive | [API reference · Workspace and checkpoints](reference/workspace.md) |
| 29. Evaluation | Core | [Phase 5 · Evaluation](phase5-evaluation.md) |
| 30. Outcomes | Core | [Phase 16 · Outcomes and resource evidence](phase16-trajectory.md) |
| 31. Audit | Core | [Phase 16 · Outcomes and resource evidence](phase16-trajectory.md) |
| 32. Time & Cost | Deep dive | [Phase 5 · Evaluation](phase5-evaluation.md) |
| 33. Shared Budget | Deep dive | [API reference · Shared model budget](reference/shared-budget.md) |
| 34. Tracing | Deep dive | [API reference · Cross-process traces](reference/tracing.md) |

Use the guides and `docs/reference/` to look up APIs, boundaries and the real Python
source. Use [the local setup](../book/README.md) to build and open the interactive course.
Browser progress and notes are keyed by stable question ids, so reorganizing the
learning order preserves saved completions and direct links.

## Runtime the course does not teach

The lessons cover one agent, the runs it starts and the checks around them. Four areas of `agent/ext/` go
further. Each has its docs and offline examples, and no lesson; read them after the stages they build on.

| Area | Modules | Read | Builds on |
| --- | --- | --- | --- |
| Swarms and scheduling | `swarm`, `scheduler`, `task_graph`, `tasks`, `task_children`, `children`, `child_tree` | [When a swarm helps](agent-swarms.md), [swarm scheduling](reference/swarm-scheduling.md), [swarm dispatch](reference/swarm-dispatch.md), [durable children](reference/children.md), [child trees](reference/child-tree.md), [task phases](reference/task-phases.md), [phase scheduler](reference/phase-scheduler.md), [dependency waits](reference/dependency-waits.md) | Multi-Agent, Long-Running Work |
| Recovery records | `responses`, `model_steps`, `model_control`, `inputs`, `compaction_jobs`, `background` | [Response records](reference/response-records.md), [model steps](reference/model-steps.md), [interactive inputs](reference/interactive-inputs.md), [compaction jobs](reference/compaction-jobs.md), [automatic summaries](reference/automatic-durable-summaries.md), [context recovery](reference/context-recovery.md) | Durable Execution |
| Native decisions | `decisions`, `decision_journal` | [Phase 17 · Decisions](phase17-decisions.md), [decisions](reference/decisions.md), [decision results](reference/decision-results.md) | Structured Output, Shared Budget |
| Request evidence | `requests` | [Request evidence](reference/request-evidence.md), [request pipeline](reference/request-pipeline.md) | Tracing |
