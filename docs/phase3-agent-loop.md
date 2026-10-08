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

A final answer requires `stop`, no calls and text content. Text parts are joined
as in Phase 1. A truncated or otherwise unfinished response raises `AgentError`
before executing tools. Malformed response structure raises `ExtractionError`.
API errors propagate without retries; tools might already have had effects.
Tool execution failures become feedback so the model can correct a call.

`max_turns` counts model requests, not tool executions. `MaxTurnsExceeded`
subclasses `AgentError` and carries the current `messages`. Tools requested on
the last permitted turn are not executed. Passing `stream=` (even `False`)
raises `TypeError`, matching `chat()`. Multiple-choice requests are unsupported.
The separate Phase 2 stream accumulator is retained for future streaming work.

`AgentResult` contains `content` (string), `messages`, `turns`, `usage` (one entry
per response), and the final response's `model` and `reasoning`. The printed
summary adds token usage and cost across every turn. A total field is shown as
`?` if any turn omits it; known partial cost is not presented as full cost.
The result retains per-turn usage and the final response's model and reasoning.

## Arithmetic example

```bash
python -m examples.04_agent_loop --offline
```

The task input is `Compute (2 + 3) + (4 + 5).` The model receives the task and loaded tool schemas. Offline mode uses scripted replies, but the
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
model and token usage, so these
summary fields show `None` / `?`. Omit `--offline` to use a real tool-capable model; live wording
and call order may differ.
