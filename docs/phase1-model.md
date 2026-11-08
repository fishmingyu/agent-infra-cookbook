# Phase 1: Talk to the Model

Send a chat request over HTTP, extract the answer, then display it as a stream.
This is the transport layer used by every later phase.

## Run it

Complete the [setup](../README.md#quickstart) and configure an API key. These two
examples call a live model and do not have an offline mode:

```bash
uv run python -m examples.01_chat
uv run python -m examples.02_stream
```

The first example prints the raw JSON response, extracted answer and a summary
of model, finish reason, token usage and cost. It asks for a short greeting;
the wording varies. The second asks the model to count from 1 to 10 and prints
text as it arrives. Any returned reasoning is displayed separately.

## Make one request

```python
import os

from agent import DEFAULT_MODEL, chat, extract_response, load_env

load_env()
model = os.environ.get("OPENROUTER_MODEL", DEFAULT_MODEL)
messages = [{"role": "user", "content": "Say hello in one short sentence."}]
raw = chat(messages, model=model)
result = extract_response(raw)
print(result["content"])
```

`chat()` sends a JSON body to `<base_url>/chat/completions` using
`urllib.request`. It adds the API key as a Bearer token and returns the response
body as text. The request body has this shape:

```json
{
  "model": "<selected model>",
  "messages": [{"role": "user", "content": "Say hello in one short sentence."}],
  "stream": false
}
```

`extract_response()` parses that text and reads choice 0. Keeping transport and
parsing separate lets you inspect the raw response before using its fields.
The result includes `content`, `reasoning`, `refusal`, `tool_calls`,
`finish_reason`, `model` and `usage`; missing optional fields may be `None`.
Text content parts are joined, while refusal text stays separate from the answer.

## Assemble a stream

A streaming request returns Server-Sent Events (SSE). Each `data:` payload
carries a fragment; `[DONE]` marks the end. Using `model` and `messages` above:

```python
from contextlib import closing

from agent import StreamAccumulator, chat_stream, iter_sse_data

accumulator = StreamAccumulator()
with closing(chat_stream(messages, model=model)) as lines:
    for chunk in iter_sse_data(lines):
        pieces = accumulator.feed(chunk)
        if pieces["content"]:
            print(pieces["content"], end="", flush=True)

result = accumulator.result()
```

`iter_sse_data()` removes SSE framing. `StreamAccumulator` joins text and tool-call
fragments into the same result shape as `extract_response()`. Closing the stream
releases its HTTP connection, including when you stop reading early.

## Boundaries

`Client(on_attempt=...)` admits each physical dispatch, including retries, before
I/O. The optional [request journal](reference/request-evidence.md) freezes the
final body for reconstruction and records transport outcomes independently of
accounting. Observer failures propagate; only actual transport failures can
trigger automatic retries. Streaming admission remains lazy until iteration.

`Client.with_observer(bind)` and `ScriptedClient.with_observer(bind)` return an
independent client that retains its configured transport and existing observer.
The optional `with_origin(ModelOrigin)` factory lets the runtime identify the
actual Session, generation/summary purpose and frozen history snapshot without
adding provider parameters. The [model-step journal](reference/model-steps.md)
uses these seams to correlate cold child activations with captured responses.

- The client uses the Chat Completions protocol. Native Anthropic Messages and
  Google GenerateContent endpoints require a different transport.
- `load_env()` is explicit and reads `.env` from the current directory. Existing
  environment variables take precedence. Library calls do not load it for you.
- The client defaults to two retries with backoff for connection failures and
  retryable HTTP errors. Once a stream opens, it is not retried. A stream without
  `[DONE]` raises an error instead of appearing complete.
- `timeout` limits each network wait, not the total duration of a response.
  API failures raise `APIError` subclasses; malformed responses raise
  `ExtractionError`. Missing usage fields are displayed as `?` in summaries.

Read [client.py](../agent/model/client.py) for requests and retries,
[extract.py](../agent/model/extract.py) for parsing, and [stream.py](../agent/model/stream.py)
for SSE assembly. The next step is [Phase 2: Tools](phase2-tools.md).

## Keep the response before parsing

An opt-in [response journal](reference/response-records.md) retains the raw JSON
or ordered SSE lines before parsing or delivery. Accounting, captured output
and conversation publication remain independent. An exact-request offline
client can reuse complete known output without another transport request.
