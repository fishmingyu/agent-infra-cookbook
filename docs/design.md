# Design

The cookbook teaches the boundaries of an agent runtime: requests, execution,
storage, context and presentation. Each phase introduces one responsibility and
keeps its implementation available to read.

## Layers and ownership

```mermaid
flowchart TD
    Entry[CLI and examples] --> Runtime[Agent runtime]
    Runtime --> Loop[Agent loop]
    Runtime --> Session[Session storage]
    Runtime --> Context[Context projection and compaction]
    Loop --> Transport[HTTP and response parsing]
    Loop --> Tools[Tool registry and handlers]
    Context --> Transport
```

Arrows show calls between layers. Completed message batches return through the
loop's `on_messages` callback; the runtime connects that callback to the session.

| Layer | Owns | Source |
| --- | --- | --- |
| Transport | HTTP, retries, SSE framing and response extraction | [client.py](../agent/client.py), [extract.py](../agent/extract.py), [stream.py](../agent/stream.py) |
| Tools | Schemas, handler lookup, argument decoding, approval and result serialization | [tools.py](../agent/tools.py) |
| Execution boundaries | Public-address checks for HTTP tools, and sandboxes that wrap shell commands | [web.py](../agent/web.py), [command.py](../agent/command.py), [sandbox.py](../agent/sandbox.py) |
| Loop | Model requests, stop rules, sequential tool batches and progress events | [loop.py](../agent/loop.py) |
| Session | Validated conversation storage and persistence | [session.py](../agent/session.py) |
| Context | The messages sent from stored history, and summaries of older turns | [compaction.py](../agent/compaction.py) |
| Runtime | Configuration and coordination of loop, session and compaction | [runtime.py](../agent/runtime.py) |
| Presentation | Terminal input, commands and event rendering | [__main__.py](../agent/__main__.py) |

Tool handlers contain task-specific behavior. The loop calls the registry without
knowing whether a function adds numbers or reads an HTTP response. The CLI consumes
events without owning tool execution. Dependencies stay explicit through function
arguments, constructors and the file loader.

## Three views of one run

| View | Purpose | Lifetime |
| --- | --- | --- |
| Progress events | Show text fragments, announced calls and completed results | Current iterator; consumers may stop reading |
| Session history | Keep user messages, completed assistant/tool batches and compaction markers | Memory or disk, depending on the backend |
| Model context | Select history for the next request and prepend the current system prompt | Rebuilt before each request |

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

The checks are in [test_loop.py](../tests/test_loop.py),
[test_loop_stream.py](../tests/test_loop_stream.py),
[test_session.py](../tests/test_session.py) and
[test_compaction.py](../tests/test_compaction.py).

## Extension points available today

| Goal | Use | Contract |
| --- | --- | --- |
| Add a tool | `Tool`, `ToolRegistry`, or a trusted `config/tools.json` entry | Validate handler values and define its timeout and effects |
| Add a storage backend | Subclass `Session` and implement its four methods | Copy returned history, validate batches, and store each batch completely or not at all |
| Build another interface | Consume `Agent.run_stream()` or `stream_agent()` | Render progress; let the runtime record session messages |
| Supply scripted model responses | Pass `chat_fn` | Return raw Chat Completions JSON or SSE lines, matching the chosen mode |
| Require a person's approval | `needs_approval` on a `Tool`, and `approve=` on a run | Return `True` only for an explicit yes; anything else rejects the call |
| Add a sandbox backend | Subclass `Sandbox` and implement `wrap()`, and `stop_command()` if killing the host process group does not stop a command | Confine writes and network as the `Policy` says; set `isolated` only if it does, and `filters_domains` only if it routes `Policy.domains` through the proxy |
| Evaluate an agent | A task file, `load_tasks()` and `run_eval()`, with `fixture=` for scripted trials | Name the source in the report; a fixture run tests the harness, not a model |
| Use tools from MCP servers | `McpServer` or `McpServers.from_file()`, then `tools()` into the registry | Set timeouts per server; mark a server trusted only if its annotations may decide approval; `close()` when done |
| Delegate to other agents | `Subagent` entries in `Subagents`, passed as `Agent(subagents=...)` | Give each child what it needs in its task; make shared tools safe to call from several threads; `close()` when done |
| Change startup settings | Pass constructor arguments or `Agent.from_files()` overrides | Explicit values replace defaults; file loading is opt-in |

The current transport speaks Chat Completions. Supporting another native protocol
needs an adapter for requests, responses, streams and errors. Context projection
is currently a module function, not a configurable extension hook.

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
