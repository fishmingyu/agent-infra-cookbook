# Agent loop reference

For the walkthrough, start with [Phase 3: Agent Loop](../phase3-agent-loop.md).

## Loop

`run_agent(messages, model, tools, *, max_turns=10, **params)` uses non-streaming
`chat()` requests. Input messages are copied. On each turn it extracts choice 0
with `extract_response`, preserves the full assistant message (including opaque
reasoning metadata), validates all calls, executes tools sequentially and
appends one result per call ID. Actual tool calls drive execution: both `stop`
and `tool_calls` finish reasons are accepted when calls are present.

A final answer requires `stop`, no calls and nonempty text content. Text parts
are joined as in [Phase 1](../phase1-model.md). A truncated or otherwise unfinished
response raises `AgentError` before executing tools. So does an HTTP 400 that
reports the output limit in place of `finish_reason` "length", as OpenAI does
through OpenRouter ("max_tokens or model output limit was reached"); its cause
is the API error. Malformed response structure raises `ExtractionError`.
The extracted `refusal` field is kept separate from answer content. A model
refusal raises `AgentError` with the refusal text before any tools execute.
The client retries failed requests with backoff; see [client.py](../../agent/client.py).
An API error that still reaches the loop propagates. The loop does not
automatically retry an executed tool batch. A refusal because the request is
larger than the context window (HTTP 400 or 413 whose message reads like
OpenRouter's "maximum context length is N tokens", OpenAI's
`context_length_exceeded` or "exceeds the context window", or Anthropic's
"prompt is too long", and not like a rate limit) is raised as
`ContextLimitExceeded`, an `AgentError` whose cause is the API error. Its
`requested` and `window` hold the token counts the message states, or None.
Only OpenRouter's wording was observed for this cookbook; the others follow Pi
and LangChain.
Tool execution failures become feedback so the model can correct a call.
`APIError` and `AgentError` raised during the loop carry completed history in
`messages`, excluding the failed response. Passing this history to `run_agent()`
preserves the results of tools already executed. A `KeyboardInterrupt` carries
the same two fields; during tool calls, it first records the interrupted batch,
as [sessions](sessions.md#recording-and-recovery) describes. `cancel`, a
`threading.Event`, stops a run from another thread the same way and raises
`Cancelled`. They also carry `usage`, shaped
like `AgentResult.usage`: one entry per response received, including a response
that then failed its checks (a refusal, a truncated answer, or calls on the last
permitted turn), plus usage retained in an error's `partial` response.
A request with neither a usable response nor partial usage, such as a connection
or HTTP error or an unparsable body, adds no entry.

`max_turns` counts model requests, not tool executions. `MaxTurnsExceeded`
subclasses `AgentError`. Tools requested on the last permitted turn are not
executed, and that assistant message is excluded from the exception's history.
The exception retains those calls in `pending_calls` for diagnostics.
Passing `stream=` (even `False`) raises `TypeError`, matching `chat()`.
Multiple-choice requests are unsupported.

`AgentResult` contains `content` (string), `messages`, `turns`, `usage` (one entry
per response), and the final response's `model` and `reasoning`; an `Agent` with
[subagents](../phase5-subagents.md) also fills `subagents`. The printed
summary adds token usage and cost across every turn and any compaction request.
A total field is shown as `?` if a request omits it; known partial cost is not
presented as full cost.

Pass `chat_fn` to supply scripted responses. `on_messages` receives each
completed batch for storage; exceptions from that callback propagate.
`prepare(history, usage, models)` is a generator called before every request;
`models` names the model of each response so far, which a router can vary. It
may yield events and returns the messages to send. `inbox()`, also called before
every request, returns messages to add to the history first, such as subagent
notifications; they are handed to `on_messages` as a batch. Session runs use it to send a
compacted view, while the loop's own history, the result and errors keep every
message. Session runs also set `compacted`, `compactions` and `compaction_usage`
on the result; see the [compaction
reference](sessions.md#compaction-options-and-usage).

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
    elif event["type"] == "done":                   # last on success
        result = event["result"]                    # the AgentResult run_agent() returns
```

Each streamed response is assembled by `StreamAccumulator` into the
message a non-streaming response would carry, with the same checks, so history,
limits and errors match `run_agent()`. That includes `reasoning_details`: some
models need their signed reasoning sent back with tool calls. Only opening a
stream is retried; text already shown cannot be taken back. Server error events
raise `APIStatusError` with the assembled result in `partial`; connection and
parsing failures also retain the fields received so far. Requests start when you iterate;
close the iterator if you stop early.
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

When a session triggers automatic compaction, the Agent streaming methods yield
`{"type": "compacting"}` before requesting the summary: before a model request,
which can fall between tool batches, or after the run, before `done`. The CLI shows that work and numbers tool calls so repeated calls to the
same tool can be matched to their results.

All calls in one response are announced before any tools execute. The tools
then run sequentially, and their complete batch is recorded through
`on_messages` before the first `tool_result` event. Closing the iterator during
those result events leaves the whole batch recorded; a storage failure raises
before any result event is emitted; an interrupted batch is recorded without
result events. JSON sessions record batches in memory
until an explicit `save()`; SQLite sessions commit each batch when added.

## Event contract

Events are dictionaries with a `type` discriminator. Treat their payloads as
read-only: they can refer to messages and calls still used by the loop.

| Type | Payload | Meaning |
| --- | --- | --- |
| `reasoning`, `content`, `refusal` | `text` | A text fragment; the response may still fail validation |
| `tool_call` | `call` | A call with validated structure has been announced; execution has not started |
| `tool_result` | `message` | The complete batch has executed and `on_messages` has returned |
| `compacting` | None | The session runtime is about to send an automatic summary request, before a request or after the run; it is not emitted when there is nothing to summarize |
| `done` | `result` | Successful completion; the Agent wrapper has also finished any automatic compaction |

Within each tool response, the ordering is:

```text
text fragments, if any
validate the complete response
announce all tool_call events
execute all tools in order
record the assistant and every result through on_messages
emit all tool_result events
prepare the next request: a session may compact here (compacting)
request the next model response
```

`tool_call` is an announcement, not an execution receipt. Stopping iteration
there can leave the call unexecuted. By the first `tool_result`, every tool in
that batch has already returned. A tool-result payload may contain an error.

`stream_agent()` supplies progress; persistence depends on the callback. The
Agent wrapper connects that callback to the session. JSON needs an explicit
save to reach disk; SQLite commits during the callback. The stream alone is
insufficient to reconstruct a session's full assistant messages and metadata.

Exceptions propagate through iteration; there is no terminal error event and
no `done` on failure. A `compacting` event announces an attempt, not a successful
summary. Closing releases the model stream, but does not cancel a synchronous
handler already running. See the [observation recipe](../recipes/observe-and-store.md).

## Startup configuration

`Agent.from_files()` loads `config/tools.json` and `config/system.md` once when
constructed. Tools use `ToolRegistry.from_file`; the prompt is read as text.
Repository defaults work independently of the current directory; explicit
relative paths resolve against the caller's current directory.

Supply file paths or completely replace fields:

```python
agent = Agent.from_files(tools_path="my-tools.json", system_prompt_path="my-system.md")
agent = Agent(tools=my_tools, system_prompt="My instructions.")
agent = Agent(tools=[], system_prompt="")  # no files, tools or system message
```

The constructor accepts explicit configuration and never reads files. In
`from_files`, `None` loads the corresponding file; supplying `tools` or
`system_prompt` skips that file completely, including intentional `[]` and `""`.
The library does not read `.env`; callers invoke `load_env()` explicitly.
An explicit `model` overrides `OPENROUTER_MODEL`, which overrides the shared
default model. `Agent.run()` starts a fresh task; `run_agent()` accepts a history.
File-loading failures raise `ConfigError` with the relevant file path once.
