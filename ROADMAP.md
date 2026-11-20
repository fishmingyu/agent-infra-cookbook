# Roadmap

- [x] [Talk to an LLM](book/learn/request.html): optional request fields,
  actual dispatch inspection and JSON/SSE results before message-history lessons

Phases 1–17 are implemented with the boundaries in their phase guides.

## [Phase 1: Talk to the Model](docs/phase1-model.md)

- [x] Minimal chat call (raw HTTP)
- [x] Response field extraction
- [x] Streaming (SSE)

## [Phase 2: Tools](docs/phase2-tools.md)

- [x] Tool definition (JSON Schema)
- [x] Tool execution
- [x] External APIs & web access

## [Phase 3: Agent Loop](docs/phase3-agent-loop.md)

- [x] Call → execute → feed back
- [x] Stop conditions
- [x] Error handling
- [x] Startup configuration
- [x] Streaming loop

## [Phase 4: Context](docs/phase4-context.md)

- [x] Conversation history
- [x] Context window management
- [x] Session save & resume
- [x] [Immutable context branches and source-bound handoffs](docs/reference/branches.md), with pinned revisions, complete-batch forks and captured summary recovery

## Phase 5: Composition & Extensions

Work in this order, following the [design criteria](docs/design.md#criteria-for-the-next-phase):

- [x] [Evaluation](docs/phase5-evaluation.md): versioned tasks with expected outcomes, model or fixture, request budgets and usage reporting
- [x] [Sandbox & safety](docs/phase5-safety.md): execution boundaries and URL policies at the tool layer
- [x] [Context control](docs/phase4-context.md#compact-a-long-conversation): checks before model requests and window-aware compaction budgets
- [x] [Cancellation](docs/reference/sessions.md#recording-and-recovery): Ctrl+C stops a request; an interrupted batch keeps finished results and marks the other calls `Interrupted`
- [x] [Subagents](docs/phase5-subagents.md): background children with separate history, bounded execution and results reported to the parent
- [x] [MCP client](docs/phase5-mcp.md): stdio and Streamable HTTP servers' tools in the registry, with explicit startup and call timeouts, cancellation and shutdown
- [x] [On-demand tool context](docs/reference/tool-discovery.md): defer MCP schemas by default in the CLI, keep named common tools resident and discover live catalogs through the function-calling extension

Then, extending what Phase 5 started:

- [x] [MCP resources and prompts](docs/phase5-mcp.md#resources-and-prompts), `tools/list_changed` and [restarting a server that exited](docs/phase5-mcp.md#what-a-server-goes-through)
- [x] [MCP protocol 2026-07-28](docs/phase5-mcp.md#what-a-server-goes-through): `server/discover`, metadata on every request, the HTTP headers and `x-mcp-header`, with a fallback to `initialize`
- [x] [MCP OAuth](docs/phase5-mcp.md#sign-in-with-oauth): sign in in the browser with PKCE, register dynamically or use a client id, refresh tokens, ask for more scope after a 403
- [x] [Subagents' approvals](docs/phase5-subagents.md#approve-a-childs-calls): a child's call that needs approval waits for the parent's thread to ask the person

## [Phase 6: Context engineering](docs/phase6-context-engineering.md)

- [x] [Hooks](docs/phase6-context-engineering.md#what-a-request-is-made-of): change one request's system prompt, messages, tools, model and parameters without changing history
- [x] [Tool hooks](docs/phase6-context-engineering.md#guard-and-rewrite-tool-calls): refuse a call before approval, rewrite a result before it is recorded
- [x] [Run context](docs/phase6-context-engineering.md#pass-the-runs-context): who and what a run is for, for hooks, tools and subagents
- [x] [Structured output](docs/phase6-context-engineering.md#ask-for-structured-output): a final answer that matches a JSON schema, sent back with what is wrong until it does
- [x] [Long-term memory](docs/phase6-context-engineering.md#keep-facts-between-conversations): facts the model saves and drops, kept per scope in a file and shown to every later request

## [Phase 7: Asynchronous tools](docs/phase7-async-tools.md)

- [x] Background handler execution with original approval and request guards before dispatch
- [x] First-completion waits and request-boundary notices, preserving complete conversation batches
- [x] Cooperative task/run cancellation, bounded results, completion redaction and explicit shutdown
- [x] Dual-resource timing model comparing sequential, batch-parallel, token-level research and API-turn policies
- [ ] Native token-stream interruption, serving integration and live-model scheduling evaluation

## [Phase 8: Durable execution](docs/phase8-durable.md)

- [x] SQLite tool intents and per-call checked results, separate from complete conversation batches
- [x] Deduplicated input admission; original/current replay consent and bounded attempt recovery
- [x] Current guards and approval on rerun, immutable cached results, atomic batch publication
- [x] Real subprocess crash tests and an interactive crash-window / recovery decision diagram
- [x] [Task phases and scheduled resumptions](docs/reference/task-phases.md): JSON checkpoints, persistent deadlines, explicit bounded recovery and host reconciliation
- [x] [Persistent phase scheduler](docs/reference/phase-scheduler.md): shared worker reservations, task-side invocation receipts, bounded local dispatch, explicit recovery and host wakeups
- [x] [Persistent child membership, ordered follow-ups, activation outcomes and parent delivery](docs/reference/children.md), composed with bounded host dispatch and durable conversations
- [x] [Generative response capture and exact-request offline replay](docs/reference/response-records.md): complete JSON, timed SSE, independent allowance state and explicit stopped-owner recovery
- [x] [Automatic model-step association for cold child inputs](docs/reference/model-steps.md): full-history/purpose identity, actual Session binding, known-result reuse, bounded physical retries and current admission
- [x] [Foreground context recovery](docs/reference/context-recovery.md): frozen prefix/fallback plans, original turn budget, current policy, control/history reconciliation and seven-condition interactive replay
- [x] [Verified DAG dispatch to durable child inputs with persistent worker capacity](docs/reference/swarm-dispatch.md)
- [x] [Interactive dispatch/recovery replay](book/learn/swarm-dispatch.html): nine authored cases, 100 public-runtime checkpoints, no-change probes and exportable mechanism diagrams
- [x] [Owned local descendant trees](docs/reference/child-tree.md), shared persistent activation capacity, exact invocation authority and branch-bound result delivery
- [ ] Automatic cold-target wakeup, cross-host ownership, background/arbitrary hook state, full scheduler reconstruction and migrations

## Phases 9–16: Advanced mechanisms

Each item includes a standard-library implementation, offline example, contract tests,
phase/reference documentation, and an interactive question with an authored engineering figure.

- [x] [Phase 9: Skills and tool discovery](docs/phase9-skills.md) — metadata first, bounded skill reads, request-local tool activation
- [x] [Phase 10: Plans and verification](docs/phase10-planning.md) — dependency eligibility, independent verification, bounded local replanning
- [x] [Phase 11: Retrieval memory](docs/phase11-retrieval.md) — scoped ranked search, provenance, revisions, expiry and tombstones
- [x] [Phase 12: Programmatic tool calling](docs/phase12-programmatic.md) — bounded code interpreter, guarded inner calls, intermediate-data reduction
- [x] [Phase 13: Durable approvals](docs/phase13-approvals.md) — persisted pending decisions, exact-call binding, explicit trusted resolution
- [x] [Phase 14: Agent coordination](docs/phase14-coordination.md) — bound worker identities, isolated drafts, claims, revision-safe publishing and mail
- [x] [Durable swarm admission](docs/reference/swarm-scheduling.md) — immutable dependencies, persisted claim attempts, optional leases, verification and ownership fencing
- [x] Replay-safe expiry recovery versus uncertain effects, explicit host resolution, cancellation records and real process-loss tests
- [x] Question-driven ownership timeline and dependency diagram, checked against Python transitions and exportable as SVG
- [x] Persistent child conversation admission, general task phases/sleeps and verified ready-queue dispatch with shared worker reservations
- [ ] Cross-host ownership, owned descendant trees, learned orchestration and topology evaluation under equal model allowances
- [x] [Phase 15: Injection and capabilities](docs/phase15-capabilities.md) — trusted per-identity tool/argument policy and untrusted-data provenance
- [x] [Phase 16: Trajectory and environment evaluation](docs/phase16-trajectory.md) — actual outcomes, traces, token budgets and model routing (no cache-hit measurement)

## Limits

Each phase doc's Boundaries section says what it leaves out.

## [Phase 17: Decision models](docs/phase17-decisions.md)

- [x] Text-only native Jev, pplx-decider and OpenAI request/response adapters, separate from generative chat
- [x] Complete answer-space validation, refusal handling and host-owned probability/margin abstention
- [x] Offline native-format examples and local HTTP tests; coverage, selective error, Brier and ECE reporting
- [x] [Interactive probability and calibration experiment](book/learn/decision-calibration.html): authored gates, coverage/error and reliability plots, traffic reweighting and three native contract inspectors
- [ ] Multimodal inputs and held-out live-provider evaluation
- [x] Native decision shared-budget admission and persistent usage accounting, including cancelled and invalid responses
- [x] [Durable decision outputs and frozen request reconstruction](docs/reference/decision-results.md): typed results, refusal/usage preservation, immutable attempt capture and bounded explicit recovery
- [x] [Owned descendant composition](docs/reference/child-tree.md) for local durable agents
- [ ] Automatic workflow continuation and external decision-workflow integration

## [Phase 18: Coding workspace](docs/phase18-workspace.md)

- [x] Workspace file tools: numbered range reads, bounded search, exact-replacement edits and writes, with path and protected-file checks
- [x] [Workspace checkpoints](docs/reference/workspace.md#checkpoints): a copy of each file before its first change, kept outside the workspace, and restore
- [ ] Saving what commands change, and checkpoints shared by several processes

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
- [x] [Dispatch background phases with durable capacity and invocation ownership](docs/reference/phase-scheduler.md), with real process exits and an eight-condition replay
- [x] [Frozen durable background summary jobs and source-bound publication receipts](docs/reference/compaction-jobs.md), with independent model recovery, atomic source disposition and real process exits; local verification branch
- [x] [Interactive durable summary recovery](book/learn/compaction-jobs.html): 11 conditions, 40 public-runtime records, source/job/model figures and independent spend; local verification branch
- [x] [Automatic durable runtime summaries](docs/reference/automatic-durable-summaries.md): Agent thresholds, original foreground turn budgets, exact source receipts and atomic unhelpful decisions
- [x] [Interactive automatic summary decisions](book/learn/automatic-summaries.html): six conditions, 52 public-runtime records, independent foreground/summary owners and exportable mechanism figures
- [x] [Owned dependency waits](docs/reference/dependency-waits.md): parked parents, held outcomes, exact accepted child inputs, cancellation joins, eight process-exit boundaries and a six-condition/47-record replay; local verification branch
- [ ] Reconstruct arbitrary hook and remaining ownership-graph scheduler state
- [x] [Correlate parent/child/retry traces across processes](docs/reference/tracing.md), with bounded carriers, persisted admission parents, exact request receipts and links for shared work
- [x] [Add branch-aware context](docs/reference/branches.md), typed handoff provenance and an interactive runtime-derived replay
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
