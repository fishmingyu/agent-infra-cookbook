# Model requests

Send a chat request over HTTP, extract the answer, then display it as a stream.
Every other chapter sends its requests through this transport layer.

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

An opt-in [response journal](reference/response-records.md) keeps the raw JSON,
or the SSE lines in order, before they are parsed or handed on. It is kept
apart from the token accounting and from what the conversation stores. An
offline client can then answer the identical request from a complete saved
response, without sending it again.

## Send the history again

The model keeps nothing between requests. To go on with a conversation, the
program keeps its messages in a list, appends each reply with
`extract_response(raw, include_message=True)["message"]`, and sends the whole
list with the next question. This example runs offline, once sending the list
and once sending only the last message:

```bash
uv run python -m examples.66_message_history
```

It prints the roles each request carries: the second request with history is
`user, assistant, user`, and the model finds the name in it; without, it is
`user`, and the model cannot.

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

Text can be shown as it arrives, but a tool call is whole only once the stream
has ended with `[DONE]`: its arguments arrive in pieces too. This example
streams a scripted reply to "Compute 2 + 3." with the add tool on offer, prints
each piece as it lands, and prints the call once the stream has ended:

```bash
uv run python -m examples.67_stream_pieces
```

## Retry a failed request

`chat()` and `chat_stream()` send a failed request again when another try can
succeed. [`_with_retries`](../agent/model/client.py) makes at most
`max_retries + 1` attempts, each with the same body. `chat()`, `chat_stream()`
and `Client` default to `max_retries=2`, so three attempts. When the last one
fails, its error is raised; in a run it reaches the loop, which stops and
attaches the run as `error.run`. The loop never sees an attempt that failed
before one that succeeded.

`_should_retry` decides what is sent again. A connection error or a timeout
always is. An `x-should-retry` header of `true` or `false` decides next,
whatever the status. Otherwise 408, 409, 429 and every status of 500 or above
are sent again, and any other status, such as 400, 401, 403 or 404, is raised
after its one attempt. The Claude API's SDK decides the same way, and waits
between 0.5 and 8 s as this client does.

`_backoff` decides how long to wait. A `retry-after-ms` header, or else
`retry-after` in seconds or as an HTTP date, is waited exactly, with no jitter,
when it is 120 s (`MAX_RETRY_AFTER`) or less. Otherwise the client backs off:
0.5 s (`INITIAL_RETRY_DELAY`) doubled for each retry before this one, at most
8 s (`MAX_RETRY_DELAY`), less up to a quarter at random so that many clients do
not retry in step. So a 503 waits 0.375 to 0.5 s before the first retry, and
0.75 to 1 s before the second. Each retry is logged as a warning on the `agent`
logger, with its wait. [54_retries.py](../examples/54_retries.py) plays a 429,
a 503, a reply and two errors that are not retried against a local server:

```bash
uv run python -m examples.54_retries
```

The limits of this policy:

- A stream is retried only until it opens. Once its lines are handed out, a
  dropped connection is raised, because sending the request again would repeat
  text the caller may already have shown. [Claude Code](https://code.claude.com/docs/en/errors#automatic-retries)
  goes further: it sends a request whose connection drops again even after its
  text has begun to stream, and stops only once a text block or a tool call in
  it has completed, which it then keeps.
- A `retry-after` over 120 s is ignored and the backoff is used instead, so the
  client asks again sooner than the server said, and is likely to get another
  429. OpenAI's rate-limit guide treats the header as a minimum and suggests
  deferring the work when the wait is long; an application that wants that
  catches `RateLimitError` and schedules the run again.
- Some 429s never pass: a spend cap or a used-up quota gives the same answer to
  every attempt, and the retries only add their waits before the error.
- A 400 that says the request does not fit the context window is not retried
  here either. The loop raises it as `ContextLimitExceeded` and, in a session,
  compacts and sends a smaller request once, as
  [Context and sessions](phase4-context.md#compact-a-long-conversation) describes.

## Boundaries

`Client(on_attempt=...)` is called before each attempt is sent, retries
included, and can refuse it before any I/O. An error it raises reaches the
caller; only a failure of the transport itself is retried. For a stream it is
first called when iteration starts. The optional
[request journal](reference/request-evidence.md) keeps the final body of each
request, so the request can be rebuilt, and records how each attempt ended,
apart from the token accounting.

`Client.with_observer(bind)` and `ScriptedClient.with_observer(bind)` return a
copy of the client, with the same transport settings, whose observer is
`bind(existing_observer)`. A client may also offer `with_origin(ModelOrigin)`:
the runtime then tells it which Session a request is for, whether the request
asks for a reply or a summary, and the history it was built from, without
adding anything to the request body. The [model-step journal](reference/model-steps.md)
uses both to match each saved response to the child input that asked for it.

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
for SSE assembly.
