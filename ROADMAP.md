# Roadmap

- [x] [Talk to an LLM](book/learn/request.html): optional request fields,
  actual dispatch inspection and JSON/SSE results before message-history lessons

Every chapter below is implemented. Each chapter's Boundaries section says what it leaves out, and an open box is
work not yet done.

## [Model requests](docs/phase1-model.md)

- [x] Minimal chat call (raw HTTP)
- [x] Response field extraction
- [x] Streaming (SSE)

## [Tools](docs/phase2-tools.md)

- [x] Tool definition (JSON Schema)
- [x] Tool execution
- [x] External APIs & web access

## [The agent loop](docs/phase3-agent-loop.md)

- [x] Call → execute → feed back
- [x] Stop conditions
- [x] Error handling
- [x] Startup configuration
- [x] Streaming loop

## [Context and sessions](docs/phase4-context.md)

- [x] Conversation history
- [x] Context window management
- [x] Session save & resume
- [x] [Immutable context branches and source-bound handoffs](docs/reference/branches.md), with pinned revisions, complete-batch forks and captured summary recovery

## Composition and extensions

Work in this order, following the [design criteria](docs/design.md#criteria-for-the-next-phase):

- [x] [Evaluation](docs/phase5-evaluation.md): versioned tasks with expected outcomes, model or fixture, request budgets and usage reporting
- [x] [Sandbox and safety](docs/phase5-safety.md): execution boundaries and URL policies at the tool layer
- [x] [Context control](docs/phase4-context.md#compact-a-long-conversation): checks before model requests and window-aware compaction budgets
- [x] [Cancellation](docs/reference/sessions.md#recording-and-recovery): Ctrl+C stops a request; an interrupted batch keeps finished results and marks the other calls `Interrupted`
- [x] [Subagents](docs/phase5-subagents.md): background children with separate history, bounded execution and results reported to the parent
- [x] [MCP client](docs/phase5-mcp.md): stdio and Streamable HTTP servers' tools in the registry, with explicit startup and call timeouts, cancellation and shutdown
- [x] [On-demand tool context](docs/reference/tool-discovery.md): defer MCP schemas by default in the CLI, keep named common tools resident and discover live catalogs through the function-calling extension

Then, extending those:

- [x] [MCP resources and prompts](docs/phase5-mcp.md#resources-and-prompts), `tools/list_changed` and [restarting a server that exited](docs/phase5-mcp.md#what-a-server-goes-through)
- [x] [MCP protocol 2026-07-28](docs/phase5-mcp.md#what-a-server-goes-through): `server/discover`, metadata on every request, the HTTP headers and `x-mcp-header`, with a fallback to `initialize`
- [x] [MCP OAuth](docs/phase5-mcp.md#sign-in-with-oauth): sign in in the browser with PKCE, register dynamically or use a client id, refresh tokens, ask for more scope after a 403
- [x] [Subagents' approvals](docs/phase5-subagents.md#approve-a-childs-calls): a child's call that needs approval waits for the parent's thread to ask the person
- [x] [MCP loading](docs/phase5-mcp.md#load-servers-eagerly-or-lazily): servers started together, `always_load` per server, `--mcp-tool-search auto` by the definitions' size, and `lazy_start` from a cached tool list that honors `ttlMs` and `cacheScope`
- [ ] Listing a running server again when its `ttlMs` runs out, and caching resources and prompts

## [Context engineering](docs/phase6-context-engineering.md)

- [x] [Hooks](docs/phase6-context-engineering.md#what-a-request-is-made-of): change one request's system prompt, messages, tools, model and parameters without changing history
- [x] [Tool hooks](docs/phase6-context-engineering.md#guard-and-rewrite-tool-calls): refuse a call before approval, rewrite a result before it is recorded
- [x] [Run context](docs/phase6-context-engineering.md#pass-the-runs-context): who and what a run is for, for hooks, tools and subagents
- [x] [Structured output](docs/phase6-context-engineering.md#ask-for-structured-output): a final answer that matches a JSON schema, sent back with what is wrong until it does
- [x] [Long-term memory](docs/phase6-context-engineering.md#keep-facts-between-conversations): facts the model saves and drops, kept per scope in a file and shown to every later request

## [Asynchronous tools](docs/phase7-async-tools.md)

- [x] Background handler execution with original approval and request guards before dispatch
- [x] First-completion waits and request-boundary notices, preserving complete conversation batches
- [x] Cooperative task/run cancellation, bounded results, completion redaction and explicit shutdown
- [x] Dual-resource timing model comparing sequential, batch-parallel, token-level research and API-turn policies
- [ ] Native token-stream interruption, serving integration and live-model scheduling evaluation

## [Durable execution](docs/phase8-durable.md)

- [x] SQLite tool intents and per-call checked results, separate from complete conversation batches
- [x] Deduplicated input admission; original/current replay consent and bounded attempt recovery
- [x] Current guards and approval on rerun, immutable cached results, atomic batch publication
- [x] Real subprocess crash tests and an interactive crash-window / recovery decision diagram
- [x] [Task phases and scheduled resumptions](docs/reference/task-phases.md): JSON checkpoints, persistent deadlines, explicit bounded recovery and host reconciliation
- [x] [Persistent phase scheduler](docs/reference/phase-scheduler.md): shared worker reservations, task-side invocation receipts, bounded local dispatch, explicit recovery and host wakeups
- [x] [Persistent child membership, ordered follow-ups, activation outcomes and parent delivery](docs/reference/children.md), composed with bounded host dispatch and durable conversations
- [x] [Generative response capture and exact-request offline replay](docs/reference/response-records.md): complete JSON, timed SSE, independent allowance state and explicit stopped-owner recovery
- [x] [Automatic model-step association for cold child inputs](docs/reference/model-steps.md): full-history/purpose identity, actual Session binding, known-result reuse, bounded physical retries and current admission
- [x] [Foreground context recovery](docs/reference/context-recovery.md): frozen prefix/fallback plans, original turn budget, current policy and control/history reconciliation
- [x] [Verified DAG dispatch to durable child inputs with persistent worker capacity](docs/reference/swarm-dispatch.md)
- [x] [Owned local descendant trees](docs/reference/child-tree.md), shared persistent activation capacity, exact invocation authority and branch-bound result delivery
- [ ] Automatic cold-target wakeup, cross-host ownership, background/arbitrary hook state, full scheduler reconstruction and migrations

## Advanced mechanisms

Each chapter below has a standard-library implementation, an offline example, contract tests, a chapter and
reference documentation, and a lesson with an authored figure.

- [x] [Skills and discovery](docs/phase9-skills.md) — metadata first, bounded skill reads, request-local tool activation
- [x] [Plans and verification](docs/phase10-planning.md) — dependency eligibility, independent verification, bounded local replanning
- [x] [Retrieval memory](docs/phase11-retrieval.md) — scoped ranked search, provenance, revisions, expiry and tombstones
- [x] [Programmatic tools](docs/phase12-programmatic.md) — bounded code interpreter, guarded inner calls, intermediate-data reduction
- [x] [Durable approvals](docs/phase13-approvals.md) — persisted pending decisions, exact-call binding, explicit trusted resolution
- [x] [Agent coordination](docs/phase14-coordination.md) — bound worker identities, isolated drafts, claims, revision-safe publishing and mail
- [x] [Durable swarm admission](docs/reference/swarm-scheduling.md) — immutable dependencies, persisted claim attempts, optional leases, verification and ownership fencing
- [x] Replay-safe expiry recovery versus uncertain effects, explicit host resolution, cancellation records and real process-loss tests
- [x] Question-driven ownership timeline and dependency diagram, checked against Python transitions and exportable as SVG
- [x] Persistent child conversation admission, general task phases/sleeps and verified ready-queue dispatch with shared worker reservations
- [ ] Cross-host ownership, owned descendant trees, learned orchestration and topology evaluation under equal model allowances
- [x] [Injection and authority](docs/phase15-capabilities.md) — trusted per-identity tool/argument policy and untrusted-data provenance
- [x] [Outcomes and resource evidence](docs/phase16-trajectory.md) — actual outcomes, traces, token budgets and model routing (no cache-hit measurement)

## [Decision models](docs/phase17-decisions.md)

- [x] Text-only native Jev, pplx-decider and OpenAI request/response adapters, separate from generative chat
- [x] Complete answer-space validation, refusal handling and host-owned probability/margin abstention
- [x] Offline native-format examples and local HTTP tests; coverage, selective error, Brier and ECE reporting
- [ ] Multimodal inputs and held-out live-provider evaluation
- [x] Native decision shared-budget admission and persistent usage accounting, including cancelled and invalid responses
- [x] [Durable decision outputs and frozen request reconstruction](docs/reference/decision-results.md): typed results, refusal/usage preservation, immutable attempt capture and bounded explicit recovery
- [x] [Owned descendant composition](docs/reference/child-tree.md) for local durable agents
- [ ] Automatic workflow continuation and external decision-workflow integration

## [Coding workspace](docs/phase18-workspace.md)

- [x] Workspace file tools: numbered range reads, bounded search, exact-replacement edits and writes, with path and protected-file checks
- [x] [Workspace checkpoints](docs/reference/workspace.md#checkpoints): a copy of each file before its first change, kept outside the workspace, and restore
- [ ] Saving what commands change, and checkpoints shared by several processes

## [Agent swarm](docs/phase19-agent-swarm.md)

- [x] [Template fan-out](docs/reference/agent-swarm.md): one task over a list of items through `Subagents`, within their one `max_running` bound, joined into one bounded table in item order
- [ ] Retrying the items that failed, and a swarm that survives a process restart

## [Handoffs](docs/phase20-handoffs.md)

- [x] [Role handoffs](docs/reference/handoffs.md): one conversation passed between roles by `transfer_to_<name>` tools, the active role kept in extension state from the next request, through resume and compaction
- [ ] A handoff that also hands over a filtered or summarized history, as the Agents SDK's input filters do

## [Agent teams](docs/phase21-agent-teams.md)

- [x] A lead and named teammates over one Board: teammate Sessions kept between runs, host-bound senders and a flat team
- [x] Mail delivered as notices before a member's next request, or as the input of an idle member's next run, and acknowledged once its Session holds it
- [x] Idle notices with each run's answer, `max_teammates` and `max_running`, approvals from the lead's thread, shutdown after the current run
- [ ] Teams that survive a restart, interrupting a running teammate, and evaluating a team against one agent with the same budget

## [Remote agents](docs/phase26-remote-agents.md)

- [x] `A2AServer`: an Agent served over A2A 1.0's JSON-RPC binding, its card at the well-known path, one Session per context, tasks that stream, list, cancel and can be followed
- [x] `RemoteAgent`: a card read and its interface chosen, the protocol's methods, and a remote agent as a child of `Subagents`, cancelled with `CancelTask`
- [x] [The other agent protocols](docs/reference/a2a.md#a2a-and-the-other-agent-protocols): MCP, ACP, AG-UI, ANP and AP2, compared and not implemented
- [ ] The gRPC and HTTP+JSON bindings, push notifications, file parts, served tasks that ask for input, and tasks that survive a restart

## [Always-on agents](docs/phase22-always-on.md)

- [x] `AlwaysOn`: one conversation woken by a schedule, an event put on it or a finished child, one run at a time, events that arrive during a run taken by the next one
- [x] A parent that need not wait: `check_agent`, `send_agent` and `list_agents` beside `spawn_agent` and `wait_agent`
- [ ] Wakes that survive a restart, and interrupting a child rather than queueing a message to it

## [Prompts and skills from experience](docs/phase23-prompts-and-skills.md)

- [x] `optimize()`: a system prompt proposed from failed search trials, kept only when the search split rises and the held-out split does not fall, with every candidate in a lineage
- [x] `draft_skill()` and `admit()`: a skill drafted only from a graded success, admitted after a held-out replay with no regression and an approval
- [ ] A playbook updated by itemized edits, and memory that records where each fact came from

## [Evolve programs and tools](docs/phase24-evolve-programs.md)

- [x] `Search`, `Archive` and `Evaluator`: diffs to a marked block, graded in stages in a sandbox with the grader out of reach, compared with independent sampling at the same token budget
- [x] A copy of the agent's own tool evolved the same way; a lookup of the grader's answers or an edit to its task file fails where the sandbox hides them, and the examples stop where no sandbox can
- [ ] Islands and novelty in the archive, and evaluation spread over several processes

## [Recursive self-improvement](docs/phase29-recursive-improvement.md)

- [x] `improve_proposer()`: the instructions that rewrite an agent's prompt, improved by the proposer that was kept, each new one tested from the same agent, with the same rounds, on an exam no proposer reads (example 85)
- [ ] Several runs of each proposer, compared with their spread, so that a live model's luck does not decide
- [ ] An archive of proposers, and a proposer whose code changes as well as its instructions

## [Benchmarks](docs/phase25-benchmarks.md)

- [x] `ResolveTask` and `Resolver`: a SWE-bench-shaped task validated before its trials, a patch graded on a fresh copy with the test files reset, and an optional audit of the diff
- [x] A run graded by the final state it leaves, with an infeasible task, null baselines and parameters drawn per trial (example 65)
- [ ] A web task graded by its server's database, and a held-out task set that is refreshed

## [Done checks](docs/phase28-done-check.md)

- [x] `done_check` on an `Agent` or on one run: a function of the application's that rules on every final answer before it is stored; a refused one goes back with the reason, and the ruling is on `Run.check`, in `Run.audit` and in an event
- [x] `DoneCheck`: a command in a sandbox whose exit code is the ruling, with a cap on rounds, a check that could not run told apart from one that failed, and an observe mode that only records (example 83)
- [x] The ruling beside the answer in a subagent's report, a teammate's idle notice, a swarm's row, a durable submission and an always-on agent's record of a wake, and as a trial's failure cause
- [ ] The ruling in a child journal's record and an A2A reply, checks that take over 120 seconds, a second try for one that could not run, a way for the model to say a task cannot be done, and a trace span and a CLI option for the check

## [Orchestration](docs/phase27-orchestration.md)

- [x] `drive()` and `Worker`: an outside harness, Claude Code or the Codex CLI, run as one process for each turn, with its events, its own session id resumed, an interrupt, and a log in which a turn with no recorded end is unknown (example 76)
- [x] `python -m agent --events` and the `Cookbook` adapter: this cookbook's own agent run as a worker, one request as JSON events with its session id, and an offline example of it; an `Antigravity` adapter for Google's `agy`
- [x] `run_tasks()`: workers side by side under a cap, each in a git worktree and on a branch of its own, with the paths each task may write checked after every turn, tasks that wait for others, and a record that a second run goes on from (example 77)
- [x] `Asks` and `run_tasks(asks=...)`: a worker that calls the orchestrator through an MCP tool or a program, ends its turn, frees its place and is resumed with the answer (example 79)
- [x] One owner at a time: a lock on a worker's log for the length of a turn and on a record for the length of a call, so a second orchestrator on either starts nothing
- [x] A question from one worker to another: `run_tasks()` sends an ask that names a task that is done to that task's worker, as a turn in its session, and records the answer (example 80)
- [x] `integrate()`: a merge queue on a branch of its own, one candidate at a time, with a review by another harness in a new session, the host's check on the merge before it is committed, a stopped candidate sent back to its owner's session, and a cap on tries (example 78)
- [x] `Conversation`: one conversation passed between harnesses, with the orchestrator's own record of questions and answers, a cursor for each harness, and a prompt that carries only the turns that harness missed, cut to a limit (example 81)
- [x] `Orchestrator`: the orchestrator as an agent, an `Agent` whose tools write the task list for `run_tasks()`, answer a worker's ask, put the done tasks through `integrate()` and ask a harness the next question of a `Conversation`

## Frontier harness and swarm work

The [evidence-based gap matrix](docs/frontier-harnesses.md) compares pinned Pi,
Pi Durable and DSH contracts. The [swarm guide](docs/agent-swarms.md) describes
the target composition without claiming it already exists.

- [x] Pin reviewed upstream sources and provide an offline display / explicit network change checker
- [x] Merge [PR #31](https://github.com/fishmingyu/agent-infra-cookbook/pull/31), which composes background and prefix summaries around the same complete immutable request snapshot
- [x] [Persist general task phases and sleep deadlines](docs/reference/task-phases.md), with injected-clock and real process-restart tests
- [x] [Journal child admission, activation outcomes and accepted follow-ups](docs/reference/children.md) before dispatch
- [x] [Reserve and reconcile model, summary, decision and child usage](docs/reference/shared-budget.md) within an explicit shared budget scope
- [x] [Compose verified dependency readiness with worker claims, cancellation and stale-owner fencing](docs/reference/swarm-dispatch.md)
- [x] [Persist final request bodies and physical-attempt evidence](docs/reference/request-evidence.md), including failed retries, with explicit reconstruction after restart
- [x] [Persist complete response-attempt streams](docs/reference/response-records.md)
- [x] [Associate model steps and automatically resume known output for cold child inputs](docs/reference/model-steps.md)
- [x] [Restore foreground prefix/fallback and generation-turn checkpoints](docs/reference/context-recovery.md)
- [x] [Dispatch background phases with durable capacity and invocation ownership](docs/reference/phase-scheduler.md), with real process exits
- [x] [Frozen durable background summary jobs and source-bound publication receipts](docs/reference/compaction-jobs.md), with independent model recovery, atomic source disposition and real process exits; local verification branch
- [x] [Automatic durable runtime summaries](docs/reference/automatic-durable-summaries.md): Agent thresholds, original foreground turn budgets, exact source receipts and atomic unhelpful decisions
- [x] [Owned dependency waits](docs/reference/dependency-waits.md): parked parents, held outcomes, exact accepted child inputs, cancellation joins and eight process-exit boundaries; local verification branch
- [ ] Reconstruct arbitrary hook and remaining ownership-graph scheduler state
- [x] [Correlate parent/child/retry traces across processes](docs/reference/tracing.md), with bounded carriers, persisted admission parents, exact request receipts and links for shared work
- [x] [Add branch-aware context](docs/reference/branches.md) and typed handoff provenance
- [x] [Separate durable steering/follow-up admission](docs/reference/interactive-inputs.md), with request/idle delivery points, immutable selection and history receipt recovery
- [ ] Evaluate swarm topologies against the same single-agent task set and total resource envelope


## Next runtime work

- [x] [Compose background and prefix summaries](docs/phase4-context.md#reuse-the-prompt-cache-for-summaries) around the same immutable request snapshot, including fallback usage and cancellation.
- [x] [Reserve and reconcile model, summary and child-agent usage](docs/reference/shared-budget.md) before dispatch, including HTTP retries, with an explicit shared budget scope.
- [x] [Bind native decision API clients](docs/reference/decisions.md#share-native-decision-admission-with-chat) to the same shared reservation and usage-observation protocol.
- [x] Add durable scheduled resumptions and task phases with an injected clock and real process-restart tests.
- [x] Journal child-task admission and outcomes so recovery distinguishes known completion from an unknown external effect.
- [ ] Complete cross-host execution ownership, context-control restoration and equal-budget topology evaluation.

- [x] [Request ownership](docs/reference/request-pipeline.md): decide models before assembly, intersect extension policy, check final size, and restore typed configuration and owned state from content-addressed session records. Offline example 48 covers routing, discovery and cold restoration.
