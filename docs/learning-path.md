# Your learning route

For current research and the next runtime contracts, use the
[Pi / DSH gap audit](frontier-harnesses.md), [swarm guide](agent-swarms.md) and
[decision-model series](phase17-decisions.md). These add reading and executable
Python experiments; they are not counted as completed browser questions below.

For background context work, use the standalone
[durable summary experiment](../book/learn/compaction-jobs.html): predict reuse,
transcript fallback or a hold, then inspect 11 conditions and 40 actual-runtime
records. The source, child/model evidence and task completion stay visibly
separate. It extends the recovery route without changing the 24 course-question
ids or saved progress.

For dependent background work, continue to the
[owned wait experiment](../book/learn/dependency-waits.html): one worker runs two
model-backed children because their parent commits a wait and returns. Six
conditions and 47 public-runtime records distinguish immutable ownership,
wait dependencies, live capacity, exact child outputs and explicit recovery.

Follow one report assistant through six questions: it reads expenses, prepares a
draft, requests approval and checks the saved result. Each browser lab isolates
one mechanism. The report assistant is a shared design exercise; the labs and
standalone Python examples do not assemble or run that complete application.

The interactive learning page is the book's entry point. It offers two routes:

- **Core route:** 14 lessons (one introduction and 13 questions), about 97 minutes of estimated activity. Start
  here to understand a single-agent system with explicit context, verified work,
  controlled effects and outcome checks.
- **Full course:** all 25 lessons, including 11 optional deep dives into
  streaming, knowledge retrieval, discovery, scheduling, recovery and collaboration.

Both start with **Talk to an LLM**, an introduction for composing a request to a scripted model and inspecting it.
Clicking Send with valid input completes the introduction as soon as the request
starts. It counts once toward both route progress totals; learners may still skip
ahead without completing it. The first
simulated question is “Does the model remember your name?” Every question stays
accessible. “Before this” links identify concepts to know before jumping in;
“Next on your route” follows the route selected on the home page. Completing a
simulated lesson usually checks a debugging trace; System prompt instead checks
two assembled requests. Neither activity proves an implemented project or live model.

## One assistant, six stages

| Stage | Guiding question | Apply it to the report assistant |
| --- | --- | --- |
| 1. Run an agent | How does an agent run? | The report assistant reads expenses and uses the results to answer. |
| 2. Manage its knowledge | What does it know? | The same assistant uses the right reporting policy and produces a structured draft. |
| 3. Organize its work | How does it organize work? | The assistant checks source data before comparing expenses and preparing the report. |
| 4. Control and recover | How does it stay safe and recover? | The assistant saves or sends a report only within its authority, including after a restart. |
| 5. Coordinate agents | How do agents work together? | Optional workers draft report sections while one revision controls the published artifact. |
| 6. Evaluate the outcome | Did it actually work? | The assistant’s success is checked against the saved report and its execution evidence. |

Stage 5 is optional on the core route: a single-agent report assistant can be
understood before adding cooperating workers. Each stage ends with a design
checkpoint that asks how its contracts apply to the same report assistant.
These reflections are ungraded and have no side effects.

## Recommended first pass

Talk to an LLM → Message history → System prompt → Tools & execution → The agent loop → Hooks & run context → Context & compaction → Structured output → Plans & verification → Sessions & recovery → Approval & safety → Injection & authority → Evaluation & evidence → Outcomes & resource evidence.

Message history and System prompt form the two parts of Messages. Their films show what the application keeps
and what each request sends. Tools follows four stages: define the handler and schema, send the descriptions,
receive the model's proposal, then run the scripted fixture and return its correlated result. Other simulated
lessons open with a film: change its condition, inspect the outcome, then debug a new trace. Optional predictions
follow the examples. Return to the deep dives when the core contracts make sense. Times are editorial estimates,
not measured completion times.

## Find the implementation

Question numbers follow teaching order. A question taught in parts keeps one
number and gives each part a letter: 02-a and 02-b are the two parts of Messages,
and each is a lesson of its own in the route totals. **Phase numbers follow implementation
order** and remain stable in filenames, examples and existing links. A phase can
support more than one question: Phase 4 covers both context compaction and
sessions, and Phase 6 covers request hooks, output and long-term memory. The
lesson's reference panel names that correspondence explicitly.

The reference navigation uses the same six subject areas. Shared phase guides
appear once; this table links each learning question to its owning guide.

| Question | Route | Implementation guide |
| --- | --- | --- |
| 01. Talk to an LLM | Introduction | [Phase 1 · Model requests](phase1-model.md) |
| 02-a. Does the model remember your name? | Core | [Phase 1 · Model requests](phase1-model.md) |
| 02-b. System prompt | Core | [Phase 3 · Agent loop](phase3-agent-loop.md) |
| 03. Who actually executes a tool call? | Core | [Phase 2 · Tool execution](phase2-tools.md) |
| 04. Why isn’t one model request enough? | Core | [Phase 3 · Agent loop](phase3-agent-loop.md) |
| 05. Can a tool run before its arguments finish streaming? | Deep dive | [API reference · Streaming events](reference/agent-loop.md) |
| 06. Why should two users see different tools? | Core | [Phase 6 · Context engineering](phase6-context-engineering.md) |
| 07. What happens when the conversation no longer fits? | Core | [Phase 4 · Context and sessions](phase4-context.md) |
| 08. Valid JSON. Wrong answer shape. What should happen? | Core | [Phase 6 · Structured output](phase6-context-engineering.md) |
| 09. A new conversation starts. Which facts should follow? | Deep dive | [Phase 6 · Long-term memory](phase6-context-engineering.md) |
| 10. An updated fact expired. Does the old one come back? | Deep dive | [Phase 11 · Retrieval memory](phase11-retrieval.md) |
| 11. Must every tool and Skill fit in the first prompt? | Deep dive | [Phase 9 · Skills and discovery](phase9-skills.md) |
| 12. The server added a tool. Why can’t the model use it? | Deep dive | [Phase 5 · MCP client](phase5-mcp.md) |
| 13. A step finished. May its dependents start? | Core | [Phase 10 · Plans and verification](phase10-planning.md) |
| 14. Which intermediate results need another model turn? | Deep dive | [Phase 12 · Programmatic tools](phase12-programmatic.md) |
| 15. Can the LLM keep working while a tool runs? | Deep dive | [Phase 7 · Asynchronous tools](phase7-async-tools.md) |
| 16. The tool finished. The connection died. What now? | Core | [Phase 4 · Context and sessions](phase4-context.md) |
| 17. A web page asks the agent to write a secret. Who says no? | Core | [Phase 5 · Sandbox and safety](phase5-safety.md) |
| 18. Can a webpage grant permission to write a private file? | Core | [Phase 15 · Injection and authority](phase15-capabilities.md) |
| 19. The process died. Which work may run again? | Deep dive | [Phase 8 · Durable execution](phase8-durable.md) |
| 20. The reviewer replied tomorrow. Which call may run? | Deep dive | [Phase 13 · Durable approvals](phase13-approvals.md) |
| 21. Do more agents always finish sooner? | Deep dive | [Phase 5 · Subagents](phase5-subagents.md) |
| 22. Can a slower worker overwrite a newer result? | Deep dive | [Phase 14 · Agent coordination](phase14-coordination.md) |
| 23. One answer worked. Is the agent reliable? | Core | [Phase 5 · Evaluation](phase5-evaluation.md) |
| 24. The answer says “Saved.” Did the task succeed? | Core | [Phase 16 · Outcomes and resource evidence](phase16-trajectory.md) |

Use the reference to look up APIs, boundaries and the real Python source. Use
[the local setup](../book/README.md) to build and open the interactive course.
Browser progress and notes are keyed by stable question ids, so reorganizing the
learning order preserves saved completions and direct links. The selected route
is also saved on the current device.
