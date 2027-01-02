# Tools reference

For the walkthrough, start with [Tools](../phase2-tools.md).

## Registration

A `Tool` pairs a name, description, JSON Schema and Python handler. Schemas are
sent unchanged. The registry checks JSON object arguments, Python checks call
signatures, and handlers validate their own values. Full JSON Schema validation
is not implemented.

`ToolRegistry.from_file()` loads `config/tools.json` by default. Pass a path to
replace it, or construct `ToolRegistry([Tool(...)])` directly. Handler paths use
`module:function`. Only load trusted files: importing handlers executes Python
code. Invalid registrations raise `ConfigError` before a model request.

## Tool results and failures

Strings are returned directly as tool-message content, so HTML does not acquire
an extra layer of JSON escaping. Other JSON-compatible results are serialized
once. Unknown names, malformed arguments, handler exceptions and serialization
errors become feedback messages, for example:

```json
{"role": "tool", "tool_call_id": "sum", "content": "{\"error\": {\"type\": \"ValueError\", \"message\": \"unknown tool: missing\"}}"}
```

A handler that exits has failed in the same way, and the run goes on: a command's
`main()` does so when `argparse` refuses the arguments the model wrote.

Call structure and distinct IDs are validated before execution. Tool functions
are responsible for their own timeouts and any effects they perform. A long tool
can poll `agent.tools.cancel_requested()`, which reports whether the run
executing it was cancelled through its `cancel` event, and stop early. Hooks
observe that same event. `agent.tools.registry.cancellation(event)` binds it
for synchronous work outside tool execution and restores it on exit.
`agent.tools.run_context()` returns the `context` of the run executing the tool,
such as the person it acts for; see the [loop reference](agent-loop.md#hooks)
for what it returns outside a tool.

A registry narrows, grows and runs calls through these methods:

- `registry.only(names)` returns a registry of the named tools with the same
  result limit, for a [hook](../phase6-context-engineering.md) that offers fewer
  tools to one request; a name the registry does not know raises `ValueError`.
- `registry.with_tools(extra_tools)` returns an independent registration map with
  the same executor and result limit. A subclass's `execute` policy still handles
  old and new calls, and extending a restricted view keeps its hidden tools
  hidden. Names cannot replace existing registrations. Guards, approval and
  normal result observation still apply.
- `registry.holding(tools)` returns the same with `tools` in place of the
  registered ones, for a hook that exchanges them, as `McpServers.update()` does.
  Rebuilding a plain registry from a custom executor's tool list would lose that
  executor's checks. The registry is shallow-copied, keeping the host's executor
  state; a subclass with special copy semantics can override `holding`, which
  `with_tools` calls.
- `registry.resolve(call)` returns the call the loop runs in place of `call`: the
  call itself, unless a subclass resolves it to another with the same id, as tool
  search does for `call_tool`. It never raises; a call it cannot resolve stays as
  it is.
- `registry.kept()` names the entry points the registry keeps however it is
  narrowed, empty by default; tool search keeps `find_tools` and `call_tool`.
  They grant nothing themselves, so extension policy and `Capabilities` check the
  calls they lead to, not the entry points.
- `execute(call, approve, cancel, check=..., context=...)` asks `check(name,
  arguments)` about each call to a known tool with object arguments, before
  approval: a reason it returns answers the call with a `Refused` error. The loop
  passes its hooks' `before_tool` there.

Every tool message is bounded before it reaches the conversation, including the
errors for an unknown tool or invalid arguments, whose text comes from the
model. Content longer than 100,000 UTF-8 bytes keeps its first and last 50,000
and replaces the middle with `[... N bytes omitted ...]`, as `run_command` does
with its output. Set `ToolRegistry(tools, max_result_bytes=...)` for every tool,
`max_result_bytes` on one `Tool` or registration entry, or `None` for no limit.
The default sits above the built-in tools' own limits, so it only bounds tools
that have none.

## HTTP tools

`get_json(url, timeout=10, max_bytes=1_000_000)` parses any JSON value.
`get_text(...)` returns text, extracting HTML body text by default. Use
`get_text(url, raw_html=True)` to retain markup. Neither mode runs JavaScript.
Both use `urllib`, send no model API credentials, follow redirects, decode the
response charset (UTF-8 by default), and use the errors in
[errors.py](../../agent/errors.py). An address may be written as a browser shows
it: spaces and characters outside ASCII in its path and query are sent
percent-encoded, and what is escaped already stays as it is. A host name outside
ASCII needs its `xn--` form.
The default registered handlers set a 10-second timeout and 64,000-byte cap.

The timeout limits each network wait, not the total download duration. The byte
cap applies to both compressed and decoded source bytes, before HTML extraction.
Oversized text returns the available prefix with `[truncated at 64000 bytes]`
(for the default registered handler); the marker is outside the byte cap.
If the wire limit is reached first, the decoded prefix can be shorter. A cut
through a multibyte character drops only the incomplete trailing character.
JSON responses still require complete data and raise on either size limit.
HTTP error bodies are bounded and may be truncated. A charset that is no text
encoding raises `ExtractionError`: Python also has a `bz2` codec, which would
decompress a page past the cap.

Gzip and deflate are decoded within the same limits. For deliberately truncated
text, the unread remainder and compression trailer cannot be validated. Otherwise
invalid compression, malformed JSON or undecodable text raises `ExtractionError`;
network failures use `APIConnectionError` / `APITimeoutError`, and HTTP failures
use `APIStatusError` subclasses. The registry turns failures into tool feedback.

HTML extraction uses `html.parser`, removes tags, head content, scripts, styles,
comments and templates, and preserves basic paragraph boundaries. It does not
render a page, isolate an article, or evaluate CSS; navigation text can remain,
and a source prefix may end before the main body. It reduces markup overhead,
but is not a prompt-injection defense.

For a subagent's approval, `Subagents` queues the question for the parent's
thread. Cancelling the child overrides an approval that arrives at the same
time; the pending tool does not start. See [subagent approvals](../phase5-subagents.md#approve-a-childs-calls).

`McpServers.update(registry)` also refreshes a server whose first tool list was
empty. Once it offers tools, a registry that excludes all of them stays narrowed.
See [MCP tool changes](../phase5-mcp.md#what-a-server-goes-through).
For HTTP MCP tools, OAuth sign-in and session renewal each have one retry;
an expired token followed by an expired session can recover both in one call.
A cancelled modern HTTP call also closes a response whose headers arrive late,
before reading its stream.

## Long-term memory

`Memory.tools()` supplies `remember(text)` and `forget(id)`, which returns the id
and the text it removed. Its hook, or `Memory.extension()`, lists the scope's facts
in a user message after the system prompt, as they stood when the messages the
model sees began.

A save or `forget` in those messages shows as its tool call, so the list changes
only with a new conversation, a compaction, or a change made outside the
conversation. A fact forgotten in those messages is listed only for the scope
that forgot it. See [Context engineering](../phase6-context-engineering.md#keep-facts-between-conversations).
`Memory.flush_reminder(at)` is a hook that ends one request with a reminder to
save facts: the first that reaches `at` of the model's context window, a number
in (0, 1), since the conversation started or was last compacted, measured as
compaction measures a request, output cap included. It keeps nothing between
requests and works beside the hook or the extension. The mark is soft: where the
correction of the size estimate moves across it, the reminder is skipped or
comes again, and where the notice a [done check](verification.md) stored before
an answer is what crosses it, the reminder is skipped. The model's answer takes a
turn of the run; see
[Save before compaction](../phase6-context-engineering.md#save-before-compaction).
The version-1 JSON file holds `scopes`, a `next_id` counter shared by the
scopes and, once a fact is forgotten, `forgotten`: the ids each scope forgot.
The counter survives deletion and reload, so a stale `forget(id)` fails
instead of deleting a replacement. Older files without a counter start above
their highest saved id. A failed save changes neither facts nor the counter.

## Safety boundaries

These tools accept model-provided HTTP/HTTPS URLs and follow redirects. They
connect only to public addresses: private, loopback, link-local, multicast and
cloud metadata addresses are refused at every hop, and proxy settings are
ignored; see [Sandbox and safety](../phase5-safety.md#address-checks).

Fetched pages may contain prompt injection. Treat their contents as source
material rather than instructions; a system prompt alone does not enforce this
boundary, and nothing in this cookbook detects it.


## Structured execution metadata

`ToolRegistry.perform()` returns a `ToolExecution`: the message, whether the call
`failed`, whether the handler returned `text`, and whether the content was
`truncated` to the result limit. Failure status is independent of truncation and
tells a runtime failure from a normal business object with a field named `error`.
`execute()` still returns only the tool message and can pass this call's
`ToolExecution` to `observe(execution)`. `perform()` goes through a subclass's
`execute()` override, so a custom registry's own policy holds for nested
executors too. Both preserve approval, guards and output bounds.

Restricted registries, from `only()`, execute through their source, so its
`execute()` override still holds. A thread-bound `observe_execution` context lets
exact-signature overrides keep working without an extra keyword. An execution
is taken as the call's only if it matches both the call ID and the returned
message, as reported at the time; helper calls and rewritten responses do not
borrow another execution's status. If none matches, `failed` is None, unknown,
and verification and programs never treat that as success. Copied contexts in
background threads cannot update the parent's observation callback.

Nested executors, such as programs and plans, pass `run_context()` and
`run_cancel()` from [registry.py](../../agent/tools/registry.py), and `run_guard()`
from [loop.py](../../agent/loop.py), to their own registry calls.
`run_guard(check)` refuses an inner call by the executor's own `check`, then by the `before_tool` hooks of the run whose tool is running. A hook
that only leaves a tool out of a request does not refuse it inside a program; put
a refusal in `before_tool`. A program stops at a truncated inner result instead
of computing over part of it, and a plan step whose result was truncated fails
verification.
