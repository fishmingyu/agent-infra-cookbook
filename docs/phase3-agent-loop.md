# Phase 3: Agent Loop

Phase 2 executes tools once. Phase 3 appends their results and asks the model
again until it produces a final answer or reaches a stop condition.

## Loop

`run_agent(messages, model, tools, max_turns=10, **params)` uses non-streaming
`chat()` requests. Input messages are copied. On each turn it extracts choice 0
with `extract_response`, preserves the full assistant message (including opaque
reasoning metadata), validates all calls, executes tools sequentially and
appends one result per call ID. Actual tool calls drive execution: both `stop`
and `tool_calls` finish reasons are accepted when calls are present.

A final answer requires `stop`, no calls and nonempty text content. Text parts
are joined as in Phase 1. A truncated or otherwise unfinished response raises `AgentError`
before executing tools. Malformed response structure raises `ExtractionError`.
The extracted `refusal` field is kept separate from answer content. A model
refusal raises `AgentError` with the refusal text before any tools execute.
The client retries a failed request with backoff (Phase 1, `client.py`); an API
error that still reaches the loop propagates. The loop itself never runs tools again.
Tool execution failures become feedback so the model can correct a call.
`APIError` and `AgentError` raised during the loop carry completed history in
`messages`, excluding the failed response. Passing this history to `run_agent()`
preserves the results of tools already executed.

`max_turns` counts model requests, not tool executions. `MaxTurnsExceeded`
subclasses `AgentError`. Tools requested on the last permitted turn are not
executed, and that assistant message is excluded from the exception's history.
The exception retains those calls in `pending_calls` for diagnostics.
Passing `stream=` (even `False`) raises `TypeError`, matching `chat()`.
Multiple-choice requests are unsupported.

`AgentResult` contains `content` (string), `messages`, `turns`, `usage` (one entry
per response), and the final response's `model` and `reasoning`. The printed
summary adds token usage and cost across every turn and any compaction request.
A total field is shown as `?` if a request omits it; known partial cost is not
presented as full cost.

## Streaming

`stream_agent()` takes the same arguments and runs the same loop with
`chat_stream()`, yielding events as they happen:

```python
for event in stream_agent(messages, model, tools):
    if event["type"] in ("reasoning", "content", "refusal"):
        print(event["text"], end="", flush=True)   # a piece of text as it arrives
    elif event["type"] == "tool_call":              # a complete call, before it runs
        print(event["call"]["function"]["name"])
    elif event["type"] == "tool_result":            # the tool message it produced
        ...
    elif event["type"] == "done":                   # always last
        result = event["result"]                    # the AgentResult run_agent() returns
```

Each streamed response is assembled by Phase 1's `StreamAccumulator` into the
message a non-streaming response would carry, with the same checks, so history,
limits and errors match `run_agent()`. That includes `reasoning_details`: some
models need their signed reasoning sent back with tool calls. Text already
shown cannot be taken back, so a stream that fails midway raises with the text
received so far in `partial`, and only opening a stream is retried. Requests
start when you iterate; close the iterator if you stop early.
`Agent.run_stream()` and `Agent.resume_stream()` are the streaming forms of
`run()` and `resume()`.

Display text is normalized, but replay keeps the original `reasoning` or
`reasoning_content` field names. Text and summary fragments are joined within
their blocks; encrypted entries stay intact and in order. The client requests
streamed usage by default and also reads Groq's `x_groq.usage`. Pass
`stream_options={"include_usage": False}` to opt out, or `stream_options=None`
to omit the option for an endpoint that rejects it. OpenRouter already returns
usage automatically. This client uses the Chat Completions protocol; native
Anthropic Messages and Google GenerateContent endpoints require a different protocol.

With a session, the Agent streaming methods yield `{"type": "compacting"}`
before requesting an automatic summary, then `done` with the result. The CLI
shows that work and numbers tool calls so repeated calls to the same tool can
be matched to their results.

All calls in one response are announced before any tools execute. The tools
then run sequentially, and their complete batch is recorded through
`on_messages` before the first `tool_result` event. Closing the iterator during
those result events leaves the whole batch recorded; a storage failure raises
before any result event is emitted. JSON sessions record batches in memory
until an explicit `save()`; SQLite sessions commit each batch when added.

## Startup configuration

`Agent.from_files()` loads `config/tools.json` and `config/system.md` once when
constructed. There is no intermediary agent manifest. Tools use Phase 2's
`ToolRegistry.from_file`; the prompt is read directly as text. Repository defaults
work independently of the current directory; explicit relative paths resolve
against the caller's current directory.

```python
from agent import Agent, load_env

load_env()
agent = Agent.from_files()              # load the two default files
result = agent.run("Compute (2 + 3) + (4 + 5).")
print(result.content)
```

Supply file paths or completely replace fields:

```python
agent = Agent.from_files(tools_path="my-tools.json", system_prompt_path="my-system.md")
agent = Agent(tools=my_tools, system_prompt="My instructions.")
agent = Agent(tools=[], system_prompt="")  # no files, tools or system message
```

The constructor accepts explicit configuration and never reads files. In
`from_files`, `None` loads the corresponding file; supplying `tools` or
`system_prompt` skips that file completely, including intentional `[]` and `""`.
The library does not read `.env`; callers invoke `load_env()` as in Phase 1.
An explicit `model` overrides `OPENROUTER_MODEL`, which overrides the shared
default model. `Agent.run()` starts a fresh task; `run_agent()` accepts a history.
File-loading failures raise `ConfigError` with the relevant file path once.

## Arithmetic example

```bash
python -m examples.04_agent_loop --offline
```

The task input is `Compute (2 + 3) + (4 + 5).` The model receives the loaded
system prompt and tool schemas. Offline mode uses scripted replies, but the
registered Python tools execute normally. There are three model turns:

1. Assistant calls `add(2, 3)` and `add(4, 5)`; tools return `5` and `9`.
2. Assistant calls `add(5, 9)` using those results; the tool returns `14`.
3. Assistant returns `(2 + 3) + (4 + 5) = 14.`

The feedback message format is:

```json
{"role": "assistant", "content": null, "tool_calls": [{"id": "c", "type": "function", "function": {"name": "add", "arguments": "{\"a\": 5, \"b\": 9}"}}]}
{"role": "tool", "tool_call_id": "c", "content": "14"}
{"role": "assistant", "content": "(2 + 3) + (4 + 5) = 14."}
```

The example prints all assistant/tool feedback, final text, turn count and the
Phase 1 summary format with totals for the entire task. Offline replies omit
model and token usage, so these summary fields show `None` / `?`.
`--tools my-tools.json` and `--system-prompt my-system.md` replace the respective
files. Omit `--offline` to use a real tool-capable model; live wording and call
order may differ.

## Web example

```bash
python -m examples.05_web_tools --offline
python -m examples.05_web_tools --api-url https://example.com/api/project --page-url https://example.com/handbook
```

The task is `Read the JSON API at <api_url> and the page at <page_url>.` Offline
mode starts a local HTTP fixture in `examples/_offline.py` and makes real HTTP
tool requests. It returns the following data:

```json
{"name": "Agent Infra Cookbook", "phase": 2}
```

```html
<html><body><h1>Phase 2</h1><p>Define tools, execute calls, access APIs and web pages.</p></body></html>
```

Turn 1 requests `get_json` and `get_text`. The tool results contain serialized
JSON and extracted body text respectively. The text result is:

```text
Phase 2
Define tools, execute calls, access APIs and web pages.
```
Turn 2 returns:

```text
Agent Infra Cookbook is in Phase 2: define tools, execute calls, access APIs and web pages.
```

The fixture describes the Phase 2 tool layer; the loop demonstrating it is
Phase 3. Live defaults use GitHub's CPython API and `https://www.python.org/`.
The [HTTP safety boundaries](phase2-tools.md#safety-boundaries-phase-5) apply to
all web calls; private-address restrictions and prompt-injection defenses
remain Phase 5 work.
