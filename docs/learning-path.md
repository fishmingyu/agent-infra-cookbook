# Your learning route

For current research and the next runtime contracts, use the
[Pi / DSH gap audit](frontier-harnesses.md), [swarm guide](agent-swarms.md) and
[decision-model series](phase17-decisions.md). These add reading and executable
Python experiments; they are not counted as completed browser questions below.

For background context work, use the standalone
[durable summary experiment](../book/learn/compaction-jobs.html): predict reuse,
transcript fallback or a hold, then inspect 11 conditions and 40 actual-runtime
records. The source, child/model evidence and task completion stay visibly
separate. It extends the recovery route without changing the course-question
ids or saved progress.

For dependent background work, continue to the
[owned wait experiment](../book/learn/dependency-waits.html): one worker runs two
model-backed children because their parent commits a wait and returns. Six
conditions and 47 public-runtime records distinguish immutable ownership,
wait dependencies, live capacity, exact child outputs and explicit recovery.

Follow one report assistant through eight stages: it reads expenses, prepares a
draft, requests approval and checks the saved result. Each browser lab isolates
one mechanism. The report assistant is a shared design exercise; the labs and
standalone Python examples do not assemble or run that complete application.

The interactive learning page is the book's entry point. It offers two routes:

- **Core route:** 17 lessons (one introduction and 16 questions), about 120 minutes of estimated activity. Start
  here to understand an agent with a stored session, a managed context, extensions,
  controlled effects, delegated work, verified plans and outcome checks.
- **Full course:** all 27 lessons, including 10 optional deep dives into
  streaming, structured output, memory, scheduling, recovery and coordination.

Both start with **Talk to an LLM**, an introduction for composing a request to a scripted model and inspecting it.
Clicking Send with valid input completes the introduction as soon as the request
starts. It counts once toward both route progress totals; learners may still skip
ahead without completing it. The first
simulated question is “Does the model remember your name?” Every question stays
accessible. “Before this” links identify concepts to know before jumping in;
“Next on your route” follows the route selected on the home page. Most simulated
lessons end with a check: a debugging trace, a question with a few answers or, for System prompt,
two assembled requests. A lesson without one is marked complete by the reader. None of these
proves an implemented project or live model.

## One assistant, eight stages

| Stage | Apply it to the report assistant |
| --- | --- |
| 1. The basic agent | The report assistant reads expenses and uses the results to answer. |
| 2. Sessions | The report conversation continues after the assistant restarts. |
| 3. Context and memory | The assistant keeps a long report conversation usable and follows the user’s reporting preferences in a new one. |
| 4. Extending the agent | The assistant prepares each request for its current user, finds the reporting instructions and connects an expense service. |
| 5. Safety and permissions | The assistant writes a report file only after approval, and only to a destination its user may write. |
| 6. Multi-agent | Workers draft report sections while one revision controls the published artifact. |
| 7. Long-horizon tasks | The assistant checks source data before comparing expenses and preparing the report. |
| 8. Evaluation | The assistant’s success is checked against the saved report and its execution evidence. |

Every stage has at least one core question, and its deep dives come last. Each stage
ends with a design checkpoint that asks how its contracts apply to the same report assistant.
These reflections are ungraded and have no side effects.

## Recommended first pass

Talk to an LLM → Message history → System prompt → Tools & execution → The agent loop → Session storage → Session resume → Context compaction → Hooks → Skills → MCP client → Approval & sandbox → Permissions → Subagents → Plans & verification → Evaluation → Outcomes.

Message history and System prompt form the two parts of Messages. Their films show what the application keeps
and what each request sends. Tools follows four stages: define the handler and schema, send the descriptions,
receive the model's proposal, then run the scripted fixture and return its correlated result. Other simulated
lessons open with a film: change its condition, inspect the outcome, then debug a new trace. Optional predictions
follow the examples. Return to the deep dives when the core contracts make sense. Times are editorial estimates,
not measured completion times.

## Find the implementation

Question numbers follow teaching order. A question taught in parts keeps one
number and gives each part a letter: 02-a and 02-b are the two parts of Messages and 11-a and 11-b those of
Long-term memory,
and each is a lesson of its own in the route totals. **Phase numbers follow implementation
order** and remain stable in filenames, examples and existing links. A phase can
support more than one question: Phase 4 covers both context compaction and
sessions, and Phase 6 covers request hooks, output and long-term memory. The
lesson's reference panel names that correspondence explicitly.

The reference navigation uses the same eight subject areas. Shared phase guides
appear once; this table links each learning question to its owning guide.

| Question | Route | Implementation guide |
| --- | --- | --- |
| 01. Talk to an LLM | Introduction | [Phase 1 · Model requests](phase1-model.md) |
| 02-a. Does the model remember your name? | Core | [Phase 1 · Model requests](phase1-model.md) |
| 02-b. System prompt | Core | [Phase 3 · Agent loop](phase3-agent-loop.md) |
| 03. Who actually executes a tool call? | Core | [Phase 2 · Tool execution](phase2-tools.md) |
| 04. Why isn’t one model request enough? | Core | [Phase 3 · Agent loop](phase3-agent-loop.md) |
| 05. Can a tool run before its arguments finish streaming? | Deep dive | [API reference · Streaming events](reference/agent-loop.md) |
| 06. Valid JSON. Wrong answer shape. What should happen? | Deep dive | [Phase 6 · Structured output](phase6-context-engineering.md) |
| 07. The app restarts. Is the conversation still there? | Core | [Phase 4 · Context and sessions](phase4-context.md) |
| 08. The tool finished. The connection died. What now? | Core | [Phase 4 · Context and sessions](phase4-context.md) |
| 09. What happens when the conversation no longer fits? | Core | [Phase 4 · Context and sessions](phase4-context.md) |
| 10. The handbook does not fit in the window. What do you send? | Deep dive | [Phase 11 · Retrieval memory](phase11-retrieval.md) |
| 11-a. A new conversation starts. Which facts should follow? | Deep dive | [Phase 6 · Long-term memory](phase6-context-engineering.md) |
| 11-b. An updated fact expired. Does the old one come back? | Deep dive | [Phase 11 · Retrieval memory](phase11-retrieval.md) |
| 12. Hooks | Core | [Phase 6 · Context engineering](phase6-context-engineering.md) |
| 13. Must every tool and Skill fit in the first prompt? | Core | [Phase 9 · Skills and discovery](phase9-skills.md) |
| 14. The server added a tool. Why can’t the model use it? | Core | [Phase 5 · MCP client](phase5-mcp.md) |
| 15. A web page asks the agent to write a secret. Who says no? | Core | [Phase 5 · Sandbox and safety](phase5-safety.md) |
| 16. Can a webpage grant permission to write a private file? | Core | [Phase 15 · Injection and authority](phase15-capabilities.md) |
| 17. Do more agents always finish sooner? | Core | [Phase 5 · Subagents](phase5-subagents.md) |
| 18. Can a slower worker overwrite a newer result? | Deep dive | [Phase 14 · Agent coordination](phase14-coordination.md) |
| 19. A step finished. May its dependents start? | Core | [Phase 10 · Plans and verification](phase10-planning.md) |
| 20. Which intermediate results need another model turn? | Deep dive | [Phase 12 · Programmatic tools](phase12-programmatic.md) |
| 21. Can the LLM keep working while a tool runs? | Deep dive | [Phase 7 · Asynchronous tools](phase7-async-tools.md) |
| 22. The process died. Which work may run again? | Deep dive | [Phase 8 · Durable execution](phase8-durable.md) |
| 23. The reviewer replied tomorrow. Which call may run? | Deep dive | [Phase 13 · Durable approvals](phase13-approvals.md) |
| 24. One answer worked. Is the agent reliable? | Core | [Phase 5 · Evaluation](phase5-evaluation.md) |
| 25. The answer says “Saved.” Did the task succeed? | Core | [Phase 16 · Outcomes and resource evidence](phase16-trajectory.md) |

Use the reference to look up APIs, boundaries and the real Python source. Use
[the local setup](../book/README.md) to build and open the interactive course.
Browser progress and notes are keyed by stable question ids, so reorganizing the
learning order preserves saved completions and direct links. The selected route
is also saved on the current device.
