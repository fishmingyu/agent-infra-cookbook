# Phase 2: Tools

Phase 1 returns raw model responses and extracts useful fields. Phase 2 adds
explicit function definitions, tool-call extraction and execution. It does
not require the Phase 3 agent loop or startup wrapper.

## Definition and registration

A `Tool` pairs a name, description, JSON Schema and Python handler. Schemas are
sent unchanged to the model. `ToolRegistry` checks JSON object arguments; Python
checks call signatures, and handlers validate their own values. It does not implement
a full JSON Schema validator.

Registrations live in `config/tools.json`, separate from example inputs:

```json
[
  {
    "name": "add",
    "description": "Add two finite numbers.",
    "parameters": {
      "type": "object",
      "properties": {"a": {"type": "number"}, "b": {"type": "number"}},
      "required": ["a", "b"],
      "additionalProperties": false
    },
    "handler": "agent.builtin_tools:add"
  }
]
```

Load them using `ToolRegistry.from_file()` (the repository default) or
`ToolRegistry.from_file("my-tools.json")`. Handler paths use `module:function`.
Only load trusted registration files: importing their handlers executes Python
code. Invalid registrations raise `ConfigError` before a model request.
You can also build `ToolRegistry([Tool(...)])` directly.

## One request, one execution step

```bash
python -m examples.03_tools --offline
```

Without `--offline`, this uses the same raw `chat()` API as Phase 1. The request
contains this task and the registered schemas. With the add-only registration
shown above, the full request is as follows (the default file additionally
registers `get_json` and `get_text`):

```json
{
  "model": "<OPENROUTER_MODEL or DEFAULT_MODEL>",
  "messages": [{"role": "user", "content": "Use add to calculate 2 + 3."}],
  "stream": false,
  "tools": [{
    "type": "function",
    "function": {
      "name": "add",
      "description": "Add two finite numbers.",
      "parameters": {
        "type": "object",
        "properties": {"a": {"type": "number"}, "b": {"type": "number"}},
        "required": ["a", "b"],
        "additionalProperties": false
      }
    }
  }]
}
```

The offline response is deterministic:

```json
{
  "model": "offline",
  "choices": [{
    "index": 0,
    "message": {
      "role": "assistant",
      "content": null,
      "tool_calls": [{
        "id": "sum",
        "type": "function",
        "function": {"name": "add", "arguments": "{\"a\":2,\"b\":3}"}
      }]
    },
    "finish_reason": "tool_calls"
  }]
}
```

`extract_response(raw)` normalizes text and validates the complete tool-call
batch. The example prints the raw body, extracted fields and Phase 1 summary,
then executes the calls sequentially. The tool output is:

```json
{"role": "tool", "tool_call_id": "sum", "content": "5"}
```

It stops here: there is no second model request or model-written final answer.
`--tools my-tools.json` completely replaces the registrations. Live responses
can choose different IDs, arguments or plain text instead of a tool call.
`StreamAccumulator` also assembles streamed tool-call fragments; it is retained
for a future streaming loop.

## Tool results and failures

Strings are returned directly as tool-message content, so HTML does not acquire
an extra layer of JSON escaping. Other JSON-compatible results are serialized
once. Unknown names, malformed arguments, handler exceptions and serialization
errors become feedback messages, for example:

```json
{"role": "tool", "tool_call_id": "sum", "content": "{\"error\": {\"type\": \"ValueError\", \"message\": \"unknown tool: missing\"}}"}
```

Call structure and distinct IDs are validated before execution. Tool functions
are responsible for their own timeouts and any effects they perform.

## HTTP tools

`get_json(url, timeout=10, max_bytes=1_000_000)` parses any JSON value.
`get_text(...)` returns text, extracting HTML body text by default. Use
`get_text(url, raw_html=True)` to retain markup. Neither mode runs JavaScript. Both use
`urllib`, send no model API credentials, follow redirects, decode the response
charset (UTF-8 by default), and share Phase 1's HTTP error translation.
The default registered handlers set a 10-second timeout and 64,000-byte cap.

The timeout limits each network wait, not the total download duration. The byte
cap applies to both compressed and decoded source bytes, before HTML extraction.
Oversized text returns the available prefix with `[truncated at 64000 bytes]`
(for the default registered handler); the marker is outside the byte cap.
If the wire limit is reached first, the decoded prefix can be shorter. A cut
through a multibyte character drops only the incomplete trailing character.
JSON responses still require complete data and raise on either size limit.
HTTP error bodies are bounded and may be truncated.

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

## Safety boundaries (Phase 5)

These tools accept model-provided HTTP/HTTPS URLs and follow redirects,
including to private, loopback and metadata addresses. They can expose internal
services through SSRF; there is currently no private-address filter. They should
run only in an environment where those accessible resources are acceptable.

Fetched pages may contain prompt injection. Treat their contents as source
material rather than instructions; a system prompt alone does not enforce this
boundary. URL policies, redirect checks, approval and sandboxing are deferred
to Phase 5, "Sandbox & safety".
