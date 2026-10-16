# Session reference

For the walkthrough, start with [Phase 4: Context](../phase4-context.md).

## Storage protocol

`Session` defines four operations:

| Method | Behavior |
| --- | --- |
| `get_items()` | Return an independent copy of the full history, including nested parts and reasoning metadata |
| `add_items(items)` | Append a complete batch, or leave storage unchanged on failure |
| `pop_item()` | Remove and return the latest message |
| `clear()` | Remove every message |

`add_items()` validates a batch before storing it. History begins with a user
message, and each assistant tool-call batch must include all its results.
Unserializable data, including non-JSON numbers such as NaN, raises `ValueError`.
`pop_item()` removes individual messages: remove a tool-result batch together
with its assistant message, or the remaining history will fail validation on load.
Each session supports one synchronous caller.

Sessions exclude system messages. Each run prepends the current
`Agent.system_prompt` once. Model, tools and request options remain caller
configuration. `max_turns` and `timeout` pass through to the loop and client.

## JSON snapshots

`JSONSession` holds messages in memory. `save(path)` writes this format:

```json
{"version": 1, "messages": []}
```

Saving writes UTF-8 JSON with Unicode preserved and non-JSON numbers rejected.
It writes a temporary file in the destination directory, then replaces the
snapshot with `os.replace()`. A failed write leaves the previous snapshot intact
and removes the temporary file. The parent directory must already exist.
Neither construction nor an agent run saves the file automatically.

`load(path)` checks the version, message list, roles, content types and tool
pairings. Content is text or a list of parts; assistants may omit it when calling
tools. A nonempty history starts with a user message. Every assistant tool-call
batch must be followed by exactly one result per ID before another user or
assistant message. Broken history raises `ValueError`; filesystem failures
retain their native exceptions. Loading preserves raw fields and executes no tools.

Snapshots contain messages, not the system prompt, model, handlers, API settings
or request options. Supply these through `Agent` when reopening a session.

## SQLite storage

`SQLiteSession(path, session_id="default")` uses a
`messages(id, session_id, message)` table, with one JSON message per row in
conversation order. Opening creates the table if needed and validates the
selected conversation like `JSONSession.load()`.

`add_items()` serializes and validates the batch before inserting all its rows
in one transaction. The user input is committed before the first model request;
each completed assistant/tool batch is committed before the next request.
There is no `save()`. Use a context manager or call `close()` to release the
connection. The implementation uses `sqlite3` with its default rollback journal.

## Recording and recovery

`Agent.run(prompt, session=...)` stores the user message, then records each
completed batch through the loop's `on_messages` callback. A batch contains an
assistant message with all its tool results, or a final answer. Returned input
history is not appended a second time.

`resume(session, **params)` sends the unfinished stored request without adding
another user message. History must end in an unanswered user input or a completed
tool-result batch. Empty or already answered sessions raise `ValueError` before
any model request. Use `run()` for a new user request.

Failures, including `Ctrl+C`, leave the input and completed batches in the
session. For JSON, only an explicit save makes that state durable. `APIError`
and `AgentError` propagate with their diagnostic fields; the failed response and
unexecuted calls are not stored. Invalid run arguments leave the session unchanged.

`MaxTurnsExceeded.pending_calls` is diagnostic data on the exception; it is not
saved or executed by `resume()`. Resuming makes a new model request with recorded
tool results. The model can request another execution of a tool.

A batch is stored only after all its tools return. If interruption occurs during
a later tool, an earlier tool's external effect may have happened without being
recorded. Resuming can repeat that effect. Stored batches do not guarantee
exactly-once execution; use idempotent tools where possible.

For streaming, `Agent.run_stream()` and `resume_stream()` use the same storage
rules. The whole batch is recorded before the first `tool_result` event. Closing
the iterator during those result events leaves the batch recorded; a storage
failure raises before any result event is emitted. JSON batches stay in memory
until `save()`; SQLite commits them when added.

## Compaction trigger

A session run checks the context against `compact_at` of the context window
before each model request and once more after the run. The default is `0.8`;
`None` disables automatic compaction. `agent.compact(session)` requests a
summary manually and returns `False` when no useful marker is stored.

- Before a request, the size is the previous request's reported prompt and
  completion tokens plus an estimate of the messages added since. Before the
  first request, and after a compaction, every message and the tool schemas are
  estimated. Estimates count UTF-8 bytes / 3 (see below), so they run high.
- After the run, the size is the last request's reported prompt plus completion
  tokens, measured against the window of the model that answered.
- A compaction that stores no marker is not attempted again before later
  requests of the same run. The request is sent, and the API decides; a refusal
  for size raises `ContextLimitExceeded` (see the
  [agent loop reference](agent-loop.md#loop)).

An explicit `context_window` bypasses lookup. Otherwise, the client reads
`GET /models` and caches context lengths per base URL for the process. An
unusable catalog is cached; a network failure can be retried on a later lookup.
This lookup reads OpenRouter's public `context_length` field. For endpoints that
need authentication or different fields, supply `context_window`, or
`--context-window` in the CLI. Unknown windows or absent token usage skip
automatic compaction.

## Compaction format

Sizes are estimated as UTF-8 bytes of the messages' JSON divided by 3, which
overestimates: English, Chinese and code all measured at 3 or more bytes per
token on the models tried. The kept part has a budget of 20,000 tokens, or a
quarter of the context window when that is smaller, as Pi and Codex keep about
20,000:

- Walking back from the end, the earliest user message whose remaining turns fit
  starts the kept part, so whole turns are kept.
- If no whole turn fits and the conversation is answered, all of it is summarized.
- If the current turn is unfinished and too large, the cut falls inside it, at
  the earliest assistant message whose remainder fits, or else at its last batch.
  The view then repeats the turn's request after the summary. A tool result never
  starts the kept part, so calls stay with their results.

A repeated request, or the request of a single kept turn, longer than 20,000
tokens (or 15% of the window) keeps its first and last halves. When the last
batch alone is over the budget, its tool results are shortened the same way in
the view. Stored messages are never changed.

Compaction appends a marker to the full session history:

```json
{"role": "compaction", "summary": "...", "keep": 4}
```

`keep` counts the non-marker messages immediately before this marker that are
still sent; they start at a user message, or at an assistant message when the
cut fell inside a turn. The model sees one user message holding the summary, the
repeated request in the second case, those kept messages, and everything after
the marker. Earlier messages remain stored.
Only the latest marker determines the view; later compaction summarizes the
previous summary together with newer messages. Markers are saved, loaded and
validated with the rest of the history.

No marker is stored if the summary fails, is truncated, carries a `refusal`, or
would not shorten the serialized model view. A refusal expressed only as ordinary
text cannot be distinguished from a summary. Automatic API or agent errors during
compaction leave the conversation unchanged; explicit manual calls propagate them.
Automatic compaction before a request can cut the turn in progress, and
`compact()` can cut an unfinished turn so that it resumes with a smaller context.

## Compaction options and usage

Automatic summaries inherit connection settings (`base_url`, `api_key`,
`timeout`, `max_retries`), excluding business output formats, stop sequences, tool
choices and streaming options. Manual `compact()` accepts explicit summary
parameters. Streaming runs yield `{"type": "compacting"}` before each automatic
summary, whether it comes before a request or after the run, and emit `done` last.

The summary request is smaller than the context it replaces. Its transcript keeps
the first and last 1,000 characters of each tool result and of each call's
arguments, as Pi keeps 2,000, and its `max_tokens` is 8,192, or a tenth of the
context window when that is smaller. A summary cut off at that length is
discarded like any other incomplete summary. Pass `max_tokens` to `compact()` to
choose another cap.

`result.compactions` lists the usage of every summary request made during and
after the run, in order, whether or not the summary was kept; `result.compaction_usage`
is the last of them, and `result.compacted` says whether any marker was stored.
`result.usage` holds the run's model requests only. Example task totals include both. The summary is an additional model request
and can incur cost even when it is discarded.
