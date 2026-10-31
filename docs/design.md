# Design

The cookbook teaches the boundaries of an agent runtime: requests, execution,
storage, context and presentation. Each phase introduces one responsibility and
keeps its implementation available to read.

## Layers and ownership

The package is laid out by layer, and each layer imports only from the ones
below it. [test_layers.py](../tests/test_layers.py) fails when a module imports
upward or reaches into another module's private names.

```mermaid
flowchart TD
    CLI[cli: python -m agent] --> Ext[ext: subagents, evaluation, memory]
    CLI --> MCP[mcp: stdio and HTTP servers]
    Ext --> Runtime[runtime: Agent]
    Runtime --> Loop[loop]
    Runtime --> Context[context: session, compaction]
    Loop --> Model[model: client, parsing, streaming]
    Loop --> Tools[tools: registry, web, shell]
    MCP --> Tools
    Context --> Model
    Model --> Vocabulary[errors, messages, http]
    Tools --> Vocabulary
    MCP --> Vocabulary
    Context --> Vocabulary
```

Arrows show imports and calls. Nothing calls up: the loop learns about storage
and compaction only through the hooks the runtime passes it (`on_messages`,
`prepare`, `recheck`, `inbox`), and the runtime learns about subagents only through its
tools and its `inbox`.

| Layer | Owns | Source |
| --- | --- | --- |
| Vocabulary | Error types; conversation entries (`notice`, `compaction`) and how they become chat messages; the shared HTTP opener and error map | [errors.py](../agent/errors.py), [messages.py](../agent/messages.py), [http.py](../agent/http.py) |
| Model | HTTP requests and retries, response extraction, SSE accumulation, and `respond()`, which turns one request into one `Response` | [model/](../agent/model/) |
| Tools | Schemas, approval, argument decoding and bounded results; the web tools and their address checks; `run_command` and its sandboxes | [tools/](../agent/tools/) |
| MCP | The protocol client: the handshake, requests matched by id, timeouts, cancellation and restarts; the stdio and Streamable HTTP transports; OAuth; `.mcp.json`; a server's tools as registry tools, kept current, its resources and prompts | [mcp/](../agent/mcp/) |
| Context | Validated conversation storage, and the view the model is sent, with summaries of older turns | [context/](../agent/context/) |
| Loop | One run: model requests, stop rules, sequential tool batches, recording and progress events; the `Request` that hooks change and the tool calls they refuse or rewrite | [loop.py](../agent/loop.py) |
| Runtime | What stays the same between runs, and per run the loop, its session and context control | [runtime.py](../agent/runtime.py) |
| Extensions | Background subagents; versioned task evaluation; long-term memory | [ext/](../agent/ext/) |
| Presentation | Assembling an agent from options, terminal input, commands and event rendering | [cli.py](../agent/cli.py) |

Tool handlers contain task-specific behavior. The loop calls the registry without
knowing whether a function adds numbers or reads an HTTP response. The CLI consumes
events without owning tool execution. Dependencies stay explicit through function
arguments, constructors and the file loader.

### Where checks belong

A value is checked once, where it crosses into code that trusts it. Those
crossings are where trust changes or an invariant must hold:

| Boundary | What is checked | Where |
| --- | --- | --- |
| Model output into the program | Response structure, tool calls, finish reason, a final answer against its output schema | [model/](../agent/model/), [loop.py](../agent/loop.py) |
| Model into a tool | Tool name, JSON arguments, approval; each handler checks its own values | [tools/registry.py](../agent/tools/registry.py) |
| A tool into the world | Public addresses, sandbox policy, the domain proxy | [tools/web.py](../agent/tools/web.py), [tools/shell/](../agent/tools/shell/) |
| History into storage | Whole batches, every call with its result, markers between batches | [context/session.py](../agent/context/session.py) |
| Other processes and servers | Timeouts, retries, cancellation, unreadable answers | [model/client.py](../agent/model/client.py), [mcp/](../agent/mcp/) |
| Files and options | tools.json, .mcp.json, task files, CLI options | the loaders that read them |

Arguments from Python code inside these boundaries are not type-checked again;
type hints document them. A setting is still checked when a wrong value would
fail silently, such as `max_turns=0`, which would make no request at all.

## Three views of one run

| View | Purpose | Lifetime |
| --- | --- | --- |
| Progress events | Show text fragments, announced calls and completed results | Current iterator; consumers may stop reading |
| Session history | Keep user messages, completed assistant/tool batches and compaction markers | Memory or disk, depending on the backend |
| Model context | Select history for the next request, prepend the current system prompt, and let hooks change the request | Rebuilt before each request |

These views have different completion rules. A text fragment can appear before
the response is validated. A `tool_call` event announces a call before execution.
With a session, a `tool_result` event is emitted only after the whole batch has
been handed to storage. Saving display events would lose the recovery rules.
The [event contract](reference/agent-loop.md#event-contract) defines the ordering.

Compaction appends a marker to history. `model_view()` derives the summary and
retained messages without deleting the stored conversation. The runtime then
adds its system prompt. Sessions currently omit configuration and failed model
attempts, so a saved session is not a complete audit of every request.

Run the [observation recipe](recipes/observe-and-store.md) to see these views
change during the same offline task.

## Contracts to preserve

1. **Validate before effects.** Check the complete batch's call structure and IDs,
   and the response finish state, before any handler runs. Each handler validates
   its argument values. Calls on the last allowed model turn are left unexecuted.
2. **Record whole batches.** Store the assistant message with all its tool results
   before requesting the next response. When Ctrl+C stops a batch, store it with
   the results that finished and an `Interrupted` result for every other call, so
   each call keeps a result. This gives recovery a complete boundary; it does not
   guarantee exactly-once external effects.
3. **Preserve replay data.** Keep the full assistant message, including opaque
   reasoning fields. Normalized display text is insufficient for replay.
4. **Keep execution modes consistent.** Synchronous and streaming runs share one
   loop and produce equivalent completed history for equivalent responses.
5. **Keep persistence explicit.** JSON saves are snapshots; SQLite commits each
   batch. Loading a session never replays tool calls. File-based setup imports
   the configured handler modules.
6. **Call down, never up.** A layer imports only from the layers below it, and
   a lower layer learns about a higher one only through the hooks it is given.
   A run's record lives on its `Run`; an error that stops a run carries it as
   `error.run` instead of copies of its fields.
7. **Keep requests transient.** A hook changes what one request sends; the
   history, the result and errors hold what happened, and the next request is
   built from them again. Tool hooks change history only as the result of the
   call they refused or rewrote. Hooks observe the current run's cancellation
   event, including when a child inherited the parent's thread context.

The checks are in [test_loop.py](../tests/test_loop.py),
[test_loop_stream.py](../tests/test_loop_stream.py),
[test_hooks.py](../tests/test_hooks.py),
[test_session.py](../tests/test_session.py),
[test_compaction.py](../tests/test_compaction.py) and
[test_layers.py](../tests/test_layers.py).

## Extension points available today

| Goal | Use | Contract |
| --- | --- | --- |
| Add a tool | `Tool`, `ToolRegistry`, or a trusted `config/tools.json` entry | Validate handler values and define its timeout and effects |
| Add a storage backend | Subclass `Session` and implement its four methods | Copy returned history, validate batches, and store each batch completely or not at all |
| Build another interface | Consume `Agent.run_stream()` or `stream_agent()` | Render progress; let the runtime record session messages |
| Supply scripted model responses | A `ScriptedClient`, as `Agent(client=...)` or a run's `client=` | Its functions return raw Chat Completions JSON for `chat()` and SSE lines for `chat_stream()` |
| Send requests elsewhere | Any `ModelClient`: `chat()`, `chat_stream()` and `context_window()` | Return the raw text an OpenAI-compatible API would send |
| Add news between requests | `Agent(inbox=...)`, returning `notice()` entries | Return each entry once; it is stored before the next request and sent as a user message |
| Require a person's approval | `needs_approval` on a `Tool`, and `approve=` on a run | Return `True` only for an explicit yes; anything else rejects the call |
| Change what one request sends | A `Hook` with `before_request()`, as `Agent(hooks=...)` or a run's `hooks=` | Return a request built with `replace()`; never change the lists and dicts it holds |
| Guard or rewrite tool calls | A `Hook` with `before_tool()` or `after_tool()` | Refuse with a reason the model can act on; keep the tool message's `tool_call_id` |
| Get an answer a program can read | `output_schema=` on a run, then `run.output` | Keep to the keywords the check covers; a model that cannot follow a schema needs a `response_format` of its own |
| Keep facts between conversations | `Memory`, with `memory.tools()` in the registry and `memory.hook()` in the hooks | Give each person a `scope`; persist the id counter across deletions; ask before saves when the model reads untrusted text |
| Tell hooks and tools whom a run is for | `context=` on a run, read as `request.context` and `run_context()` | Pass it on every run, a resumed one too; it is not stored |
| Add a sandbox backend | Subclass `Sandbox` and implement `wrap()`, and `stop_command()` if killing the host process group does not stop a command | Confine writes and network as the `Policy` says; set `isolated` only if it does, and `filters_domains` only if it routes `Policy.domains` through the proxy |
| Evaluate an agent | A task file, `load_tasks()` and `run_eval()`, with `fixture=` for scripted trials | Name the source in the report; a fixture run tests the harness, not a model |
| Use tools from MCP servers | `StdioServer`, `HttpServer` or `McpServers.from_file()`, then `tools()` and `resource_tools()` into the registry, and `update()` in a hook; `oauth=` for a server that needs a sign-in | Set timeouts per server; mark a server trusted only if its annotations may decide approval; `close()` when done |
| Delegate to other agents | `Subagent` entries in `Subagents`, connected as `Agent(tools=[*tools, *subagents.tools()], inbox=subagents.finished)` | Give each child what it needs in its task; make shared tools safe to call from several threads; pass `approve` to ask about children's calls from the parent's thread; `close()` when done |
| Change startup settings | Pass constructor arguments or `Agent.from_files()` overrides | Explicit values replace defaults; file loading is opt-in |

The current transport speaks Chat Completions. Supporting another native protocol
needs a `ModelClient` that translates requests, responses, streams and errors to
that text. Compaction decides what the stored history becomes; hooks change only
what one request makes of it.

## Lessons from DSH and Pi

The references below were reviewed on 2026-10-13 and pinned to commits so the
design comparison can be checked as those projects evolve. These are design
references; their packages are not dependencies of this cookbook.

- **DSH: name the owner and extension point.** Its architecture distinguishes
  services, providers and consumers, with separate durable session events and
  live agent events. We apply that distinction to the module map and event
  contract above. Our extension surface remains ordinary Python interfaces;
  plugin mounting and unloading are outside the current implementation.
  [DSH architecture, d743267](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/docs/architecture.md).
- **Pi: explain the message flow and event lifecycle.** Its agent core documents
  context transformation, conversion to model messages, and ordered progress
  events. The corresponding cookbook mechanisms are `model_view()`, request
  construction and the streaming iterator. Their schemas and policies differ;
  these are comparable responsibilities, not interchangeable APIs.
  [Pi agent core, db6497c](https://github.com/earendil-works/pi/blob/db6497c3d9c33258947fd8ae22973ac26278abdb/packages/agent/README.md).
- **Pi: preserve history when reducing context.** Compaction stores a summary
  entry and derives subsequent requests from retained history. Our marker uses
  a message count and linear history. Branches, entry IDs and overflow recovery
  would each need a separate lesson and tests.
  [Pi compaction, db6497c](https://github.com/earendil-works/pi/blob/db6497c3d9c33258947fd8ae22973ac26278abdb/packages/coding-agent/docs/compaction.md).

## Criteria for the next phase

A new capability should identify its owning layer, inputs, outputs, state and
failure behavior. Its example should run offline, show an expected result, and
exercise the existing loop through an explicit interface. State changes should
specify what survives interruption and what the next model request receives.

The [roadmap](../ROADMAP.md) prioritizes task evaluation and execution boundaries
before adding subagents and MCP. A task evaluation must report the scenario,
model or fixture, expected outcome and request budget; passing protocol tests
alone does not establish live model quality.
