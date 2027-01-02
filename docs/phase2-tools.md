# Tools

Give the model function schemas, read its requested calls, and execute Python
handlers. This chapter ends with tool results; [The agent loop](phase3-agent-loop.md)
feeds them back to the model.

## Run it

After the [setup](../README.md#quickstart), run:

```bash
uv run python -m examples.03_tools --offline
```

The example asks the model to use `add` for `2 + 3`. A scripted reply requests
`add(2, 3)`, the real handler runs, and the example prints this tool message:

```json
{"role": "tool", "tool_call_id": "sum", "content": "5"}
```

It also prints the raw response and extracted fields. There is no second model
request or model-written final answer in this example.

## Define a tool

A `Tool` pairs a name, description, JSON Schema and Python handler. The schema
tells the model how to request the function; the handler executes in your process.

Registrations live in [config/tools.json](../config/tools.json). Its `add` entry is:

```json
{
  "name": "add",
  "description": "Add two finite numbers.",
  "parameters": {
    "type": "object",
    "properties": {"a": {"type": "number"}, "b": {"type": "number"}},
    "required": ["a", "b"],
    "additionalProperties": false
  },
  "handler": "agent.tools.builtin:add"
}
```

`ToolRegistry.from_file()` loads the default registration list. The handler path
uses `module:function`, so this entry imports `add` from `agent.tools.builtin`.
The default list also registers `multiply`, plus `get_json` and `get_text` for HTTP access.

## Request and execute

With a [live model configured](../README.md#use-a-live-model), the core steps are:

```python
import os

from agent import DEFAULT_MODEL, ToolRegistry, chat, extract_response, load_env

load_env()
tools = ToolRegistry.from_file()
model = os.environ.get("OPENROUTER_MODEL", DEFAULT_MODEL)
raw = chat(
    [{"role": "user", "content": "Use add to calculate 2 + 3."}],
    model=model,
    tools=tools.definitions(),
)
result = extract_response(raw)
for call in result["tool_calls"]:
    print(tools.execute(call))
```

`definitions()` produces the function schemas sent in the request's `tools`
field. The offline response contains this call:

```json
{
  "id": "sum",
  "type": "function",
  "function": {"name": "add", "arguments": "{\"a\":2,\"b\":3}"}
}
```

`arguments` is a JSON-encoded string. The registry decodes it, calls
`add(**arguments)`, and returns a tool message whose `tool_call_id` matches the
request. Strings become message content directly; other JSON-compatible values
are serialized once.

A reply may hold several calls, and the next request must carry a result for each
of them: the model API refuses a history that lacks one (LangChain's
[note on the error](https://docs.langchain.com/oss/python/langchain/errors/INVALID_TOOL_RESULTS),
[Claude's rules for tool results](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls)).
The loop of the next chapter therefore stores a reply and all its results as one batch.

To run the full example live, omit `--offline`. A live model can return different
call IDs, arguments, or plain text. Use `--tools my-tools.json` to replace the
registration list.

## Extend a registry while retaining its executor

Hooks can offer additional tools with `registry.with_tools(extra_tools)`. The
new registry keeps the source's result limit and custom execution policy for
both old and new tools; its registration map is independent. Duplicate names
fail before any handler runs. Extending `registry.only(names)` also preserves
that restricted visibility. See the [tool reference](reference/tools.md).

## Boundaries

- Schemas are sent unchanged. The registry checks that arguments are a JSON
  object, Python checks the call signature, and each handler validates its values.
  There is no full JSON Schema validator.
- Call structure and distinct IDs are validated before execution. Unknown tools,
  invalid arguments and handler failures become error messages for the model.
- Registration files import Python handlers: load only trusted files.
- HTTP tools follow redirects but reach only public addresses: private,
  loopback, link-local and cloud metadata addresses are refused at every hop
  (see [Sandbox and safety](phase5-safety.md#address-checks)). Fetched pages can contain
  prompt injection; see the [HTTP and safety reference](reference/tools.md#http-tools).

Read [tools/registry.py](../agent/tools/registry.py) for registration and execution,
[tools/builtin.py](../agent/tools/builtin.py) for the handlers, and
[web.py](../agent/tools/web.py) for HTTP access. The [tools reference](reference/tools.md)
contains result formats, HTTP limits and error behavior.
