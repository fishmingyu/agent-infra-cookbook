# Roadmap

Phases 1–6 are implemented.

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

## Phase 5: Composition & Extensions

Work in this order, following the [design criteria](docs/design.md#criteria-for-the-next-phase):

- [x] [Evaluation](docs/phase5-evaluation.md): versioned tasks with expected outcomes, model or fixture, request budgets and usage reporting
- [x] [Sandbox & safety](docs/phase5-safety.md): execution boundaries and URL policies at the tool layer
- [x] [Context control](docs/phase4-context.md#compact-a-long-conversation): checks before model requests and window-aware compaction budgets
- [x] [Cancellation](docs/reference/sessions.md#recording-and-recovery): Ctrl+C stops a request; an interrupted batch keeps finished results and marks the other calls `Interrupted`
- [x] [Subagents](docs/phase5-subagents.md): background children with separate history, bounded execution and results reported to the parent
- [x] [MCP client](docs/phase5-mcp.md): stdio and Streamable HTTP servers' tools in the registry, with explicit startup and call timeouts, cancellation and shutdown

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

## Known limits

Each phase doc's Boundaries section says what it leaves out. The larger ones:

- MCP over HTTP opens no `subscriptions/listen` stream, so it sees a new tool
  list only on a response stream, and it does not ask a stream that broke for
  its request again.
- MCP results that ask for input (`input_required`: sampling, elicitation)
  fail the call; the client offers no capabilities.
- The size check before a request counts what hooks add only through the
  tokens the last request reported.
