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
current system prompt for each new run. `get_items()` exposes conversation
messages; `get_log()` also retains typed model, prompt/tool snapshot, extension
and state records. A cold resume restores that configuration before continuing.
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
compaction. To correct the catalog for some models, give their limits in a
file, read by `Agent.from_files(models_path=...)` or `--models`, and by default
from config/models.json when it exists:

```json
{"version": 1, "models": {"qwen/qwen3-32b": {"context_window": 40960, "max_output": 8192}}}
```

Each request is checked against the window of the model it goes to, so a hook
that sends a request to a model with a smaller window compacts first; see
[Model limits](reference/sessions.md#model-limits). Sizes come from the tokens the API last reported for the session,
which `SQLiteSession` stores as it goes and `JSONSession` holds in memory and
writes on `save()`, plus estimates of the messages since. With no report that
still matches, as after a compaction, pre-request checks estimate the whole view.
Estimates are scaled by how the model's last reported request compared with its estimate.
Without token usage on the last response, the post-run check is skipped.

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

## Keep working while it compacts

A summary is one more model request, and by default the run waits for it. With
`compact_while_running=True`, reaching `compact_at` starts the summary on
another thread instead:

```python
agent = Agent.from_files(compact_at=0.8, compact_while_running=True)  # wait_at=0.9
```

The summary covers a snapshot of the history. Meanwhile requests keep going with
the current, full context: the rest of this run, or the next one, which starts
at once. Before the first request after the summary is ready, or at the end of
the run, the summary is stored. From then on the model sees it plus every
message added while it was being made, sent whole. A request waits for it only
once the context reaches `wait_at` of the window (90% by default); without a
summary running there, the session is compacted at once as usual. Once a summary
is stored, the same checks apply again: if what was added meanwhile takes the
context past either threshold, the next summary follows. In the CLI, pass
`--compact-while-running`.

`wait_at` leaves room for estimates that fall short of the real token count, so
that a request the checks let through is not refused as too large; one that is
refused is compacted at once, the wait this option avoids. Runs with
`compact_after_run=False`, which subagents and evaluation trials use on a session nothing keeps, compact as
without the option, so that no summary is paid for and dropped. A summary's
usage is reported on the run that stores or discards it, which can be a later
run than the one that started it. The optional
[durable summary adapter](reference/automatic-durable-summaries.md) retains
its frozen jobs beyond that Session's lifetime, so background work during
`compact_after_run=False` runs is supported there too. That flag still skips
the final compaction check. The default transient mode keeps the behavior above.

Between runs nothing stores a finished summary on its own: the agent is a
library, and only the thread that uses the session may write to it. Call
`agent.apply_pending_compaction(session)` when idle, such as before saving a
session, to store one that is ready; `wait=True` waits for one still being
made, as before exiting. The CLI does both, also before `/session` switches
away, so a saved session holds the summary and a finished summary is not paid
for and lost. `agent.compact(session)` stores the summary being made, if there
is one, rather than paying for another.

While a run waits for a background summary, its `cancel` event ends that wait
with `Cancelled`. The summary request continues; it stays pending and can be
stored by a later run or `apply_pending_compaction`, without paying for it again.

If storage fails while applying a finished summary, the error propagates and
the result remains pending. Retry after storage recovers; the model is not
called again. Its usage is reported once, on the run that first collects it,
including a run stopped by that storage error.

A summary is stored only if the session still begins with its snapshot and no
other marker was stored since; otherwise it is discarded. This hides the
summary's latency but costs one more prompt-cache miss, for the messages added
meanwhile, and lets the context grow past `compact_at` until it is ready.

## Reuse the prompt cache for summaries

A summary is requested by default as a transcript under its own system prompt.
Its first token already differs from the conversation's, so a provider's prompt
cache serves none of it, though compaction runs when the conversation is
longest. With `summarize_with_prefix=True`, an automatic summary instead resends
the run's last request as it went out, with the same system prompt and tools, up
to the first message that stays after the summary, then the instruction. If that
message came after the request, the messages added since come first:

```python
agent = Agent.from_files(summarize_with_prefix=True)
```

A provider that caches prompt prefixes, as OpenAI and DeepSeek do on their own,
then reads most of the request from its cache. Without such a cache it costs
more than the transcript, which shortens tool results, so the option is off by
default. The summary is requested from the model of that last request; a
manual `compact()`, a request too large to leave room for the summary, or a
reply that calls a tool or is no summary falls back to the transcript. In the
CLI, pass `--summarize-with-prefix`. Evaluation reports show the cached prompt
tokens when every request reports them.

The prefix form requires the original conversation messages to remain unchanged
and in order in the hooked request. Hooks may insert reminders or change the
system prompt. If a hook filters, rewrites or reorders history, the transcript
form is used so the summary sees every message its marker will replace.

Both options can be enabled together:

```python
agent = Agent.from_files(compact_while_running=True, summarize_with_prefix=True)
```

The runtime freezes the last accepted request's messages, tool definitions and
model before another request can change them. The background summary uses this
prefix plus the session snapshot, and falls back to a transcript of that same
snapshot when necessary. It never reads the session from its worker thread.
Messages added while either summary request runs stay whole after the marker.
Both responses' usage is reported once, on the first collecting run, even if
storage fails. Cancelling a wait leaves the pending summary available for a
later run; it does not cancel the provider request.

Run the [offline overlap example](../examples/28_compaction.py):

```bash
uv run python -m examples.28_compaction
```

It holds a summary with an event while a second turn finishes, then stores the
result while idle. The example demonstrates prefix preservation; it does not
measure provider cache hits. As with manual compaction, idle application does
not attach summary usage to a run.

## Leave an exploration without losing its evidence

The cache branch and barrier branch share a baseline, then append different
observations. Which history should change when the cache branch's handoff is
ready? What if a new constraint arrived on the target in the meantime?

Open the [branch-context experiment](../book/learn/branch-context.html). Predict
publication, retention or refusal, then step through public Python snapshots.
Its ten conditions cover an unchanged target, explicit descendant adoption,
rewinding, cancellation, captured-response recovery, missing evidence, source
advancement, reuse and an invalid fork inside a tool batch.

![Independent branches, frozen handoff and explicit adoption](assets/branch-context.svg)

`BranchJournal` stores immutable ancestry and named cursors. A fork references a
complete committed prefix; later appends do not modify other branches. Each
`BranchSession` pins its head and revision. A stale writer refreshes explicitly.
Cursor rewind and clear retain the archived nodes and do not undo filesystem
changes or source tool effects.

Run the [always-offline example](../examples/37_branches.py):

```bash
uv run python -m examples.37_branches
```

It runs a real fixture tool on the source branch, captures one authored handoff,
holds publication when the target changes, and explicitly adopts onto a later
descendant. Reopening reuses the paid artifact; resuming the target does not
repeat the source tool. The reported usage is authored fixture data.

A branch handoff is a distinct `branch_summary` entry with its source head,
common ancestor, preparation point and actual publication point. It adds context
without cutting target history or starting a new user turn. Linear compaction
continues to use its own `compaction` marker. Both preserve full stored history.
The [branch reference](reference/branches.md) explains atomic publication,
known-response recovery, cancellation, input budgets and independent accounting.

## Boundaries

- Each session handle supports one synchronous caller. A background linear
  compaction belongs to the `Agent` that started it and is lost if the process exits
  before it is stored; its thread is a daemon and does not delay exit.
- Storage records a tool batch after all its tools finish, or, on Ctrl+C, with
  the finished results and an `Interrupted` result for each other call. A call
  cut short may have partly run; any other failure during a batch leaves its
  effects unrecorded, and resuming can repeat them. Use idempotent tools where
  possible.
- Ctrl+C stops a run in the main thread; another thread sets the run's
  `cancel` event, which takes effect before the next request or tool call.
- Compaction needs a session to store its marker; a run without one is sent as
  it is. The size before a request is partly estimated; the API decides whether it fits.
  A request it refuses for its size is compacted and sent once more; refused
  again, or with nothing to summarize, it raises `ContextLimitExceeded` and
  stops the run. Completed batches stay stored. A first message larger than the
  window has nothing older to summarize. A router's first request is checked against the router's own
  listing; later ones use the window of the model that answered.
- Failed or unhelpful linear compaction_usage leave the previous context unchanged. They are
  not retried before later model requests at the same window in that run; the
  independent post-run check may try again.

## Which context decision survives a restart?

A saved answer does not record whether its runtime was using a prefix summary,
falling back to a transcript or skipping an unhelpful summary at that window.
The [context recovery reference](reference/context-recovery.md) adds opt-in
foreground checkpoints to durable child inputs. Example 42 kills an actual
SQLite write after the transcript arrives, reopens its exact fallback stage and
finishes with one prefix dispatch, one transcript dispatch and three page reads.
The accepted input retains its remaining generation turns. A summary prefix
whose model step was admitted continues as recorded; a restored last request is
rebuilt with current request policy before a prefix not yet admitted uses it, and
provider windows are revalidated; unknown usage remains independent.

Open the [recovery experiment](../book/learn/context-recovery.html) to predict
which summary stage resumes and inspect the separate durable stores. Then change
the current request policy or provider window and explain which change holds.

See the [session reference](reference/sessions.md) for validation, storage
formats, recovery and compaction rules. Read [session.py](../agent/context/session.py),
[runtime.py](../agent/runtime.py) and [compaction.py](../agent/context/compaction.py) for
the implementation. Next: [Phase 5: Sandbox & Safety](phase5-safety.md); further
extensions are listed in the [roadmap](../ROADMAP.md).
