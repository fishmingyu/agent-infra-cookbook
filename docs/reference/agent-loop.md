# Agent loop reference

For the walkthrough, start with [The agent loop](../phase3-agent-loop.md).

## Loop

`run_agent(messages, model, tools, *, client=None, max_turns=10, **params)` sends
non-streaming `chat()` requests through `client`, a `Client` reading the
environment by default; `params` join the request body. Input messages are
copied. Both entry points drive one `Loop` (see [loop.py](../../agent/loop.py)),
and `respond()` in [model/response.py](../../agent/model/response.py) turns each
request into a `Response`. On each turn it extracts choice 0
with `extract_response`, preserves the full assistant message (including opaque
reasoning metadata), validates all calls, executes tools sequentially and
appends one result per call ID. The tool calls drive execution: both `stop`
and `tool_calls` finish reasons are accepted when calls are present.

A final answer requires `stop`, no calls and nonempty text content. Text parts
are joined as in [Model requests](../phase1-model.md). A truncated or otherwise unfinished
response raises `AgentError` before executing tools. So does an HTTP 400 that
reports the output limit in place of `finish_reason` "length", as OpenAI does
through OpenRouter ("max_tokens or model output limit was reached"); its cause
is the API error. Malformed response structure raises `ExtractionError`.
The extracted `refusal` field is kept separate from answer content. A model
refusal raises `AgentError` with the refusal text before any tools execute.
The client retries failed requests with backoff; see [client.py](../../agent/model/client.py).
An API error that still reaches the loop propagates. The loop does not
automatically retry an executed tool batch. Tool execution failures become
feedback so the model can correct a call.

A reply's message is kept as the provider sent it, with one repair. JSON can
write an emoji as two escapes, so a text that was cut, or a chunk of a stream,
can end with half of one. UTF-8 cannot hold half a character: no session could
store the answer, and no terminal print it. `whole_characters()` in
[messages.py](../../agent/messages.py) turns two halves that stand together back
into their character and a half alone into U+FFFD, in every text of the message;
a streamed half waits for the piece with the other one. JSON that the model
writes inside a text, such as a call's arguments, keeps its own escapes.

A refusal because the request is larger than the context window is raised as
`ContextLimitExceeded`, an `AgentError` whose cause is the API error. It is an
HTTP 400 or 413, or an error in a response body without a code, whose message
reads like one of these, and not like a rate limit:

- "maximum context length is N tokens", from OpenRouter, OpenAI and vLLM;
- OpenAI's `context_length_exceeded` or "exceeds the context window";
- Anthropic's "prompt is too long";
- "you requested N output tokens and your prompt contains M input tokens" or
  "should not exceed max_num_tokens (N)", from providers behind OpenRouter.

Its `requested` and `window` hold the token counts the message states, or None.
"maximum context length is N tokens" gives `window`, and `requested` too when it
goes on with "However, you requested M tokens", as vLLM does, or "about M
tokens", OpenRouter. Anthropic's "M tokens > N maximum" gives both. "you
requested N output tokens..." gives only `requested`, the input plus the output,
and "max_num_tokens (N)" only `window`. The OpenRouter wordings were observed for
this cookbook, and vLLM's is the one in the source of 0.6.6, 0.8.5 and 0.10.0;
the others follow Pi and LangChain. An error without a code is judged by its
message alone: the body around it can hold what was generated before a failure,
which can read like anything, and a stream never shows that text with the error.

### The run, and the error that stops it

A run's record is a `Run`: `messages`, `usage`, `models`, `content` and
`reasoning`, then `output` when the run has an output schema and `check` when it
has a [done check](verification.md), a callable of the application's that rules
on each final answer. `turns` and `model` are derived from `models`. The loop
fills the record in as the run goes, and returns it once an answer stands: one
that matches the output schema and that the done check did not send back. Any
exception, including one from a request hook, or `KeyboardInterrupt` that stops
the run carries the same object as `error.run`; the exception itself says only
why the run stopped.

- `error.run.messages` is the completed history, excluding the failed response.
  Passing it to `run_agent()` preserves the results of tools already executed.
  During tool calls, an interrupt first records the interrupted batch, as
  [sessions](sessions.md#recording-and-recovery) describes. `cancel`, a
  `threading.Event`, stops a run from another thread the same way and raises
  `Cancelled`. It is checked again after request preparation, immediately before
  model dispatch, including an overflow retry. A hook or summary wait that sees
  cancellation cannot proceed to a new model request; an HTTP request already
  in flight still ends by its client timeout.
- `run.context_ratio` and `run.context_offset` give a request's size as a session
  run knows it, set before each request: its estimate times the ratio, plus the
  offset. They are 1 and 0 without a session, and the offset is 0 with no report that
  matches the history.
- `error.run.usage` has one entry per response received, including a response
  that then failed its checks (a refusal, a truncated answer, or calls on the
  last permitted turn), plus usage retained in an error's `partial` response. A
  request with neither a usable response nor partial usage, such as a connection
  or HTTP error or an unparsable body, adds no entry.
- `run.check` is the done check's latest ruling on an answer that was stored: its
  `status`, such as `"verified"`, and its details. It is None when no check ruled,
  when the check only observed, and again once a later answer is sent back for its
  shape or an input taken at `"idle"` asks for another answer. On an `error.run`
  the status can be `"refused"`, when the run stopped after it had sent an answer
  back.

`max_turns` counts model requests, not tool executions. `MaxTurnsExceeded`
subclasses `AgentError`. Tools requested on the last permitted turn are not
executed, and that assistant message is excluded from the exception's history.
The exception retains those calls in `pending_calls` for diagnostics. An answer
that is sent back on that turn raises it too, with no pending calls, once the
answer and the notice that says why are stored. `DoneCheck`, the done check that
runs a command, sends none back there: an answer that fails is kept as
`"unverified"`. `max_turns` below 1 raises `ValueError`, since the loop would
make no request. Multiple-choice requests (`n` other than 1) are unsupported.

`Agent` runs return an `AgentResult`, a `Run` that also records the session's
summary requests in `compaction_usage` (the usage of each, in order) and whether one
was stored in `compacted`. The printed summary adds token usage and cost across
every turn and any compaction request. A total field is shown as `?` if a
request omits it; known partial cost is not presented as full cost.

### Clients and hooks

Pass `client=ScriptedClient(respond)` to supply scripted responses: `respond`
returns the JSON body a `chat()` request would, and SSE lines when the run
streams; `stream=` gives streamed requests their own function. Any object with
`chat()`, `chat_stream()` and `context_window()`, a `ModelClient`, can stand in;
one that also has `limits(model)` reports a model's input and output limits as
well, as a `ModelLimits` (see [Model limits](sessions.md#model-limits)).

`Loop(limits=...)` is how the loop learns what each model allows: a function
from a model id to `ModelLimits`. Each `Request` carries the selected model's
`ModelLimits` as `limits`, so a hook can check the window of the model `route` chose. Without
the function, the loop asks the client, and an API error reads as nothing known.
Session runs pass context control's lookup, which adds a window a refusal stated.

### Runtime hooks

A runtime plugs into the loop through these `Loop` arguments, all optional. This
is the full list; [design.md](../design.md) and [AGENTS.md](../../AGENTS.md)
refer to it.

- `on_messages(batch)` receives each completed batch for storage; exceptions from
  that callback propagate. The batch is already in `error.run.messages` then, so
  the results of tools that ran are not lost; with a `checkpoint`, the batch
  enters the run only after storing it, and the journal keeps the results instead.
- `prepare(run)` is a generator called before every request: it may yield events
  and returns the messages to send. `run.models` names the model of each response
  so far, which a router can vary. Session runs use it to send a compacted view,
  while the run's own history, the result and errors keep every message; see the
  [compaction reference](sessions.md#compaction-options-and-usage).
- `recheck(run, request, sent)` is a generator called after the hooks built the
  request from `sent`: it may yield events and returns new messages to build
  the request from again, or None to send it. Session runs use it to compact
  when what the hooks added takes the request past `compact_at`. Rebuilt requests
  run through the hooks and recheck again until it returns None, so the size
  baseline records the schemas selected after compaction. Runtime
  compaction stops retrying a window when it cannot reduce the request enough.
- `overflow(run, error)` is a generator called when the API refuses a request
  with `ContextLimitExceeded`: it may yield events and returns smaller messages
  to send that request once more, through the hooks, or None to raise the error.
  The rebuilt request goes through hooks and `recheck` before that retry, so its
  selected schemas become the next turn's budget baseline. A request
  refused again raises. Session runs use it to compact first, at the
  window the error reports when it states one, and keep within it for the rest of the run;
  otherwise at the smaller of the refused request's model's window and the last answering model's.
- `done_check(view)` rules on each final answer, after the output schema if the
  run has one, and before the answer is stored. Its `AnswerView` holds the answer
  as `content` and decoded as `output`, the conversation stored before it as
  `history`, the run's `audit` so far, whether this is the `last_turn`, and the
  run's `context`. It returns a
  [`Verdict`](verification.md#what-a-check-gets-and-returns). An answer ruled
  `"refused"` is stored with the verdict's notice after it, and the loop requests
  again within `max_turns`. One ruled `"unverified"` or `"could_not_run"` is kept,
  with the notice stored before it as its mark. An exception from the callback, or
  Ctrl+C while it runs, stops the run with nothing of the answer stored. An
  `Agent` passes its own `done_check` unless the run is given one, which may be
  None.
- `inbox()`, also called before every request, returns entries to add to the
  history first, such as subagent notices; they are handed to `on_messages` as a
  batch. A notice, `{"role": "notice", ...}` from `messages.notice()`, is stored
  under its own role and sent as a user message, so compaction does not take it
  for a request.
- `inputs(phase)` supplies admitted user work. The loop polls it with `"request"`
  before an ordinary request, after pending tool recovery, and with `"idle"` once
  an answer that stands is stored, never after one that was sent back. It returns
  at most one input, steering first and follow-up only at idle. A selected input
  is stored before dispatch and yields an `input` event. It shares the same
  `max_turns`; no idle poll runs after the last allowed response. See the
  [durable input journal](interactive-inputs.md) for selection, history
  acknowledgment, cancellation and restart.
- `continuing(run)` returns True to finish a request prepared before a restart:
  that turn skips input selection, the inbox and the route decision.
- `on_response(run)` is called after each response arrives, and after a failed
  request has recorded its partial usage, before the response's checks or any
  tool runs. A runtime stores usage and model metadata there.
- `on_history(run)` is called after every batch is stored and `run.messages`
  holds it. Its errors stop the run.
- `checkpoint` is a `ToolCheckpoint`; see [Tool checkpoints](#tool-checkpoints).
- `limits(model)` gives a model's `ModelLimits`, as described above.
- `route(view)` picks the model for each request from a `RouteView`, or returns
  None for the default; `on_model(model, run)` is told the choice before the
  request is prepared. `extensions` are the ordered `Extension`s; `history()`
  returns the stored conversation their views read in place of `run.messages`.
  `on_assembly(request)` receives the request the extensions assembled, before
  preparation; `request_size(request)` returns the final input estimate the
  extension checks share; `on_request(request, sections)` sees the final request
  and its prompt sections just before dispatch. Session runs record the
  request's configuration there. See the [request pipeline](request-pipeline.md).

### Structured output

`output_schema=` on a run, a JSON schema, adds `response_format` as
`{"type": "json_schema", "json_schema": {"name": "answer", "strict": ..., "schema": ...}}` to
every request, unless the run's parameters hold a `response_format` already.

`strict` is true when all of these hold, and false for any other schema:

- the root is an object, with no `anyOf` at the root;
- the schema uses only the keywords `parse_output()` checks (below), with
  `description` and `title`;
- every object in it, `$defs` included, has `"additionalProperties": false` and
  requires all its properties;
- no schema in it is just `true` or `false`.

So a keyword strict mode might refuse, such as `minLength` or `allOf`, is only
asked for and never sent as strict.

A final answer, which passes the checks above first, must then decode as JSON,
from inside one fenced code block if it is wrapped in one, and match the schema.
`parse_output()` in [output.py](../../agent/model/output.py) checks `type`,
`enum`, `const`, `properties`, `required`, `additionalProperties`, `items`,
`anyOf` and `$ref` into `$defs` or `definitions`, and ignores other keywords. In
place of a schema below the root, `true` takes any value and `false` none. A
`$ref` it cannot follow, including a reference-only cycle, raises `ValueError`
when the run starts. Reference chains reach their terminal schema. Non-finite
numbers are refused. Integers may be written as `36.0`; the value `true` is not
`1`, including inside `enum` and `const` containers.

A matching answer goes on to the run's done check, if it has one, which reads the
decoded value in `view.output`. Once the answer stands, it finishes the run with
that value in `output`. One that does not match never reaches the done check. It
is recorded, followed by a `notice` starting `[Output check] ` with the first
difference, which the notice's `output_rejected` field holds as well, and the
loop requests again. A streaming run then yields
`{"type": "output_rejected", "message": <the notice>}`, so a display can mark
the text it showed as not the answer before the next one streams. If that was
the last permitted turn, `MaxTurnsExceeded` is raised after both are recorded,
so a session resumes from the notice.

### Hooks

`hooks=[...]` on `run_agent()`, `stream_agent()` or `Agent` takes `Hook`s; a
run's `hooks` replace the agent's. `context=` on a run is handed to them and to
the tools.

Before each request, after `inbox` and `prepare`, the loop builds a `Request`
from the messages to send. A leading system message whose content is a string
becomes `system`, and the rest `messages`. The request also carries the run's
`tools`, `model` and `params`, the `Run`, the `context`, and `limits`, the
selected model's `ModelLimits`. Its `recovery` is true when the loop only finishes
a recorded tool batch: the hooks run on it and it is never sent.

Each hook's `before_request(request)` returns the request the next hook gets;
the last is sent, with `request.tools.definitions()` as the request's `tools`
when there are any. A system message whose content no hook changed is sent as it
was given, with any other fields, even when its content is empty; a changed one
is sent as `{"role": "system", "content": system}`, and an empty one is left
out. Nothing of it is recorded: the run's history, its result and errors hold
what they would without hooks, and the next request is built again from them.

A response's calls run with the tools its request offered; a call to any other
gets the unknown-tool error. For each call that names an offered tool with
object arguments, `before_tool(name, arguments, request)` runs in hook order
until one returns a reason: the call is then answered with
`{"error": {"type": "Refused", "message": reason}}` without asking `approve` or
running the tool. The arguments are decoded but not checked against the schema.
A `before_tool` that raises refuses the call, with the exception as the reason.
After a call has a result, whether it ran, was refused, rejected or failed, each
hook's `after_tool(call, message, request)` returns the message the next hook
gets; the last joins the batch. An `after_tool` that raises replaces the result
with `{"error": {"type": <exception>, "message": "the result could not be
checked: ..."}}`. Results are bounded before `after_tool`, not after. Ctrl+C
while `before_tool` runs records the call as interrupted before it started.

While a tool runs, `run_context()` returns the run's `context`, as
`cancel_requested()` reports its cancel event. Outside any tool it returns None,
except in a thread started with a copy of a tool's context variables, which
keeps that tool's context: a subagent's child runs with the context of the run
whose call spawned it, unless `Subagents(..., context=...)` sets one. An
exception from `before_request` propagates and stops the run before that
request; `error.run` keeps the responses and completed batches already recorded.
A subagent copies that run's `turns`, usage, messages and the status of its
`check`, if it has one, into its final record even when a hook, API failure or
cancellation stops it. Streaming and synchronous runs call the hooks at
the same points. See [Context engineering](../phase6-context-engineering.md) for examples.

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
        result = event["result"]                    # the Run that run_agent() returns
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
| `output_rejected` | `message` | The final answer failed the output schema; `message` is the stored `[Output check]` notice, and the text shown before it was not the answer |
| `done_check` | `check`, `message` | A done check has ruled on a final answer, and the answer is stored; `check` holds the ruling's `status` and details, and `message` the notice stored with the answer, or None after a pass or an observation. With the status `"refused"`, the text shown before it was not the answer |
| `input` | `message` | A user input from `inputs(phase)` has been stored and joins the next request |
| `compacting` | None | The session runtime is about to send an automatic summary request, or to wait for one made while running: before a request, after one refused as too large, or after the run; it is not emitted when there is nothing to summarize, nor when a summary starts in the background |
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

A project's instructions are read separately, from its workspace:

```python
from agent.runtime import join_project_instructions, load_system_prompt, project_instructions

system = join_project_instructions(load_system_prompt(), project_instructions(workspace))
agent = Agent(tools=my_tools, system_prompt=system)
```

- `project_instructions(workspace) -> str` returns the stripped UTF-8 text of
  `AGENTS.md` at the workspace's root, or `""` when there is no such file. It
  raises `ConfigError` for a path that is not a regular file, for one over
  `MAX_PROJECT_FILE` (32 KiB), and for one that is not UTF-8 text. A larger
  file is refused, not cut, since the whole of it would go in every request.
  Files in subdirectories are not read.
- `join_project_instructions(system_prompt, instructions) -> str` returns the
  system prompt, a blank line, the heading `Project instructions, from
  AGENTS.md:` and the instructions; the system prompt unchanged when the
  instructions are empty.

`python -m agent` reads the workspace's file by default, once, when it builds the
agent, and says so at startup; `--no-project-instructions` leaves it out. The
file speaks with the system prompt's authority, so leave out the file of a
repository you do not trust. The constructor and `from_files` never read it.


## Tool checkpoints

`Loop(checkpoint=...)` accepts the public `ToolCheckpoint` protocol from
[loop.py](../../agent/loop.py). It is opt-in; [DurableSession](durable.md) wires
it with matching session storage. Before announcements, `begin` stores a
validated tool intent. `claim` commits an attempt or returns a saved result;
`record` stores filtered output per call. `saved` protects already recorded
results while settling cancellation. `on_messages` publishes only complete
batches and must retire their checkpoint atomically with history.

On restart, the loop recovers the original assistant batch before another model
request. Dispatch preparation uses current `before_request` policy, intersected
with the original offered tools; changed definitions stop recovery. The offered
tools include those the batch's calls resolved to, as a `call_tool` call resolves
to the tool it names, so recovery reaches no tool the batch could not. This policy
preparation is not itself a model request. Reruns use current guards, approval
and context; reused results have already passed output filters. Each invocation
has its own model budget. Partial model streams are not journaled.


## Execution audit

`Run.audit` records, for each tool call, whether it failed and whether its handler
ran (`False` when the runtime answered for it, as with a refusal), separately
from bounded message text. The loop executes a call with `perform()`, which keeps a custom registry's
`execute()` override. A registry may first `resolve()` the call to another with the same id, as
`call_tool` resolves to the tool it names: checks, approval, `after_tool` and the audit see that call,
and the audit entry adds `"through"` with the name the model called. A custom registry that reports no execution matching the
call ID and returned message leaves failure status unknown (`None`), never
inferred from a truncated error. While a tool runs, `run_guard()` gives the calls
it makes itself, as a program's, this run's `before_tool` hooks. These guards belong
to the thread executing that run. A background nested call is refused before
executor checks or inherited hooks run; a child run can establish its own guards
and audit in that worker. Hook observations belong on this Run, not on exceptions or shared
hook instances. A [done check](verification.md#the-record) adds
`{"kind": "done_check", "check": ...}` for each answer it ruled on, also when it
only observed. Audit entries are not automatically sent to the model or persisted
in conversation sessions. The evaluation harness can retain them in trial records.

## Ordered extensions

`Agent(extensions=[...], route=..., summary_model=...)` separates the decision of
which model to use from request assembly, compaction, transformations and final
read-only checks. `Request.limits` is the selected model's fixed `ModelLimits`.
See [the request pipeline contract](request-pipeline.md) for all roles, owned
state requests, legacy hook migration and cold-session restoration.
