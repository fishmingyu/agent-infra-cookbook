# Phase 4: Context

Keep a conversation across user requests, save it, and resume unfinished work.
When history grows, summarize older turns to reduce the context sent to the model.

## Run it

After the [setup](../README.md#quickstart), try either storage backend:

```bash
uv run python -m examples.06_session --offline
uv run python -m examples.06_session --offline --backend sqlite
```

Both use scripted replies and real `add` calls:

1. Ask for `2 + 3`; the tool returns `5`, and the model answers `5`.
2. Reopen the stored conversation and ask to add `3` to the previous result.
   The tool returns `8`, then the example simulates an API connection failure.
3. Reopen again and resume. The model answers `8` using the stored tool result.

Storage is temporary unless you pass `--session demo.json` or, with SQLite,
`--session demo.db`. The demo replaces that JSON file or the database conversation
named `example`; it does not resume an existing conversation. Omit `--offline`
to use a live model without the simulated failure.

## Keep conversation history

With a [live model configured](../README.md#use-a-live-model):

```python
from agent import Agent, JSONSession, load_env

load_env()
agent = Agent.from_files()
session = JSONSession()

first = agent.run("Compute 2 + 3.", session=session)
second = agent.run("Add 3 to the previous result.", session=session)
print(first.content, second.content)
```

Each run stores the user input, sends the conversation, then stores completed
message batches. A batch is an assistant message with all its tool results, or
the final answer. The next run can use those results without asking the user
to repeat them.

`session.get_items()` returns a copy of the full history. The agent prepends its
current system prompt for each run; sessions store conversation messages only.
Calling `run()` without a session still starts a fresh task.

## Save and reopen

| | `JSONSession` | `SQLiteSession` |
| --- | --- | --- |
| Messages live in | Memory | A SQLite database |
| Written to disk | On explicit `save(path)` | On each completed batch |
| Recovery after process exit | Last saved snapshot | Every committed batch |
| Conversations per file | One | Several, keyed by `session_id` |

Save the JSON session above, then load it for another request:

```python
session.save("conversation.json")
restored = JSONSession.load("conversation.json")
third = agent.run("Add 3 again.", session=restored)
```

For SQLite, opening the same path and ID restores that conversation. There is
no separate `save()`:

```python
from agent import SQLiteSession

with SQLiteSession("sessions.db", "project-a") as db_session:
    agent.run("Compute 2 + 3.", session=db_session)
```

JSON saves replace the snapshot atomically. SQLite commits each batch in one
transaction. Both validate history when loading; model settings and tool handlers
remain the caller's configuration.

## Resume an unfinished request

`run()` adds a user message. `resume()` continues the stored request without
adding another one. For the JSON session above, save completed work on failure:

```python
from agent import APIError, AgentError

try:
    result = agent.run("Add 3 to the previous result.", session=session)
except (APIError, AgentError, KeyboardInterrupt):
    session.save("interrupted.json")
    raise
```

After handling the failure and deciding to continue, use the same agent
configuration and load the snapshot:

```python
restored = JSONSession.load("interrupted.json")
result = agent.resume(restored)
```

History must end in an unanswered user message or a completed tool-result batch.
Recorded tools are not replayed by `resume()`, though the model can request a
new execution. Empty or already answered sessions raise `ValueError`.

## Compact a long conversation

Before each model request of a session run, and again after the run, the agent
compares the size of the context with the model's context window. At 80% by
default, it requests a summary of older turns, so a long tool loop is compacted
between its batches instead of growing until the API rejects it. Set the window
explicitly when needed:

```python
agent = Agent.from_files(compact_at=0.8, context_window=128_000)
```

Use `compact_at=None` to disable automatic compaction, or
`agent.compact(session)` to request a summary now. Without an explicit window,
the client reads the API's model catalog; an unknown window skips automatic
compaction. Without token usage, pre-request checks use estimates and the
post-run check is skipped.

Request hooks can defer most of a large tool catalog. Automatic context control
initially estimates schema cost after those hooks select definitions, then uses
the last selected schema estimate for later turns. A large host catalog alone
does not trigger a summary request. Manual compaction reserves the configured
registry because it has no prepared request to filter; see
[tool context loading](reference/tool-discovery.md).

The model receives a summary plus the latest whole turns that fit 20,000
tokens, or a quarter of the window if that is smaller. When the current,
unfinished turn alone is larger, the cut falls inside it: the model sees the
summary, that turn's request again, and the turn's latest tool batches. A call
always stays with its results. An answered conversation with no turn that fits
is summarized entirely. The session retains the original messages and adds a
compaction marker, so saving a session preserves its full record.

See the [observation recipe](recipes/observe-and-store.md) for a run that prints
the stored entry count and the smaller model context after compaction.

## Reuse the prompt cache for summaries

A summary is requested by default as a transcript under its own system prompt.
Its first token already differs from the conversation's, so a provider's prompt
cache serves none of it, though compaction runs when the conversation is
longest. With `summarize_with_prefix=True`, an automatic summary instead resends
the run's last request as it went out, with the same system prompt and tools,
then the messages added since and the instruction last:

```python
agent = Agent.from_files(summarize_with_prefix=True)
```

A provider that caches prompt prefixes, as OpenAI and DeepSeek do on their own,
then reads most of the request from its cache. Without such a cache it costs
more than the transcript, which shortens tool results, so the option is off by
default. The summary is requested from the model of that last request; a
manual `compact()`, a request too large to leave room for the summary, or a
reply that calls a tool or is no summary falls back to the transcript. At
`compact_at=0.8` the prefix fits only windows over about 41,000 tokens. In the
CLI, pass `--summarize-with-prefix`. Evaluation reports show the cached prompt
tokens when every request reports them.

The prefix form requires the original conversation messages to remain unchanged
and in order in the hooked request. Hooks may insert reminders or change the
system prompt. If a hook filters, rewrites or reorders history, the transcript
form is used so the summary sees every message its marker will replace.

## Boundaries

- Each session supports one synchronous caller.
- Storage records a tool batch after all its tools finish, or, on Ctrl+C, with
  the finished results and an `Interrupted` result for each other call. A call
  cut short may have partly run; any other failure during a batch leaves its
  effects unrecorded, and resuming can repeat them. Use idempotent tools where
  possible.
- Ctrl+C stops a run in the main thread; another thread sets the run's
  `cancel` event, which takes effect before the next request or tool call.
- Compaction needs a session to store its marker; a run without one is sent as
  it is. The size before a request is estimated; the API decides whether it fits.
  A request it refuses for its size raises
  `ContextLimitExceeded` and stops the run without a retry; completed batches
  stay stored. A first message larger than the window has nothing older to
  summarize. A router's first request is checked against the router's own
  listing; later ones use the window of the model that answered.
- Failed or unhelpful summaries leave the previous context unchanged. They are
  not retried before later model requests at the same window in that run; the
  independent post-run check may try again.

See the [session reference](reference/sessions.md) for validation, storage
formats, recovery and compaction rules. Read [session.py](../agent/context/session.py),
[runtime.py](../agent/runtime.py) and [compaction.py](../agent/context/compaction.py) for
the implementation. Next: [Phase 5: Sandbox & Safety](phase5-safety.md); further
extensions are listed in the [roadmap](../ROADMAP.md).
