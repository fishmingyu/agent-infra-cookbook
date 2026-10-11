# Phase 4: Context

Phase 3 runs one task. Phase 4 retains a conversation between user requests
and stores it as a JSON snapshot or in SQLite. Every request sends the whole
conversation; keeping it within the context window is the next step.
The implementation uses the standard library and the existing OpenRouter
transport, tools and synchronous loop.

## Continuing a conversation

```python
from agent import Agent, JSONSession, load_env

load_env()
agent = Agent.from_files()
session = JSONSession()

first = agent.run("Compute 2 + 3.", session=session)
second = agent.run("Add 3 to the previous result.", session=session)
print(first.content, second.content)
```

`Agent.run(prompt, session=None, **params)` still starts a fresh task when no
session is supplied. With a session, it stores the new user input, sends the
conversation, and stores each completed batch as soon as it exists: an
assistant message with all its tool results, or the final answer.
It does not append returned input history twice. Options such as `max_turns`
and `timeout` still reach Phase 3's `run_agent()`.

`session.get_items()` returns an independent copy of the full conversation,
including nested text parts and opaque reasoning metadata. The session excludes
system messages. Each run prepends the current `Agent.system_prompt` once;
changing agents does not leave the previous system prompt in the conversation.
Model, tools and request options remain caller configuration. Each session
supports one synchronous caller.

## Session storage

`Session` is a small storage protocol, modeled on the OpenAI Agents SDK sessions:

| Method | Behavior |
| --- | --- |
| `get_items()` | an independent copy of the full conversation |
| `add_items(items)` | append one batch, completely or not at all |
| `pop_item()` | remove and return the latest message |
| `clear()` | remove every message |

`add_items()` checks each batch the way loading does: history starts with a user
message and every tool call has its results. A batch that fails, or that cannot
be stored as JSON (a response holding NaN), raises `ValueError` and nothing of it
is stored, so a session can always be loaded again.
`pop_item()` removes single messages; remove tool results together with the
assistant message that called them, or the history fails validation on load.

Two backends implement it:

| | `JSONSession` | `SQLiteSession` |
| --- | --- | --- |
| Where messages live | in memory | a SQLite database |
| When they reach disk | explicit `save(path)` | each batch, in one transaction |
| After the process dies | the last saved snapshot | every completed batch |
| Several conversations per file | no | yes, keyed by `session_id` |

## JSON snapshots

```python
session.save("conversation.json")
restored = JSONSession.load("conversation.json")
third = agent.run("Add 3 again.", session=restored)
```

The snapshot contains full conversation messages:

```json
{"version": 1, "messages": []}
```

`save(path)` writes UTF-8 JSON with Unicode preserved and non-JSON numbers
rejected. It writes a temporary file in the destination directory and replaces
the destination with `os.replace()`. A failed write leaves the previous snapshot
intact and removes the temporary file. The parent directory must already exist.
Saving is explicit; neither construction nor an agent run writes files.

`load(path)` checks the format version, message list, conversation roles, content
types and tool-call/result pairing. Content is text or a list of parts; assistants
may omit it when calling tools. A nonempty conversation starts with a user message.
Every assistant tool-call batch must be followed by exactly one result per ID
before another user or assistant message. Unsupported formats and broken
pairings raise `ValueError`; filesystem failures retain their native exceptions.
Loading preserves raw message fields and does not execute tools.

The snapshot stores messages rather than the agent's system prompt, model,
tool handlers, API settings or request options. Supply those through `Agent`
when loading a session.

## SQLite write-through

```python
from agent import SQLiteSession

with SQLiteSession("sessions.db", "project-a") as session:
    agent.run("Compute 2 + 3.", session=session)
```

The database has one table, `messages(id, session_id, message)`, holding one
JSON message per row in conversation order. Opening a session creates the table
if needed and validates that conversation like `JSONSession.load()`.
`add_items()` serializes the batch first, then inserts all of its rows in one
transaction, so a stored assistant tool call always has its results.
There is no `save()`: the user input is committed before the first model
request, and each completed batch is committed before the next one.
The standard library `sqlite3` module is used with its default rollback journal.

## Resume an unfinished request

```python
from agent import APIError, AgentError

try:
    result = agent.run("Add 3 to the previous result.", session=session)
except (APIError, AgentError):
    session.save("interrupted.json")
    raise
```

After handling the failure and deciding to continue:

```python
restored = JSONSession.load("interrupted.json")
result = agent.resume(restored)
```

`resume(session, **params)` sends the stored unfinished request without adding
another user message. History must end in an unanswered user input or a completed
tool-result batch. Empty or already answered sessions raise `ValueError` before
a model request. Use `run()` for the next user request after a final answer.

Because batches are stored as they complete, any failure, including `Ctrl+C`,
leaves the user input and completed batches in the session. `APIError` and
`AgentError` propagate unchanged, preserving status, body, partial response and
diagnostic fields; the failed response and unexecuted calls are not stored.
Invalid run arguments leave the session unchanged.

`MaxTurnsExceeded.pending_calls` remains diagnostic data on the exception; it
is not saved or executed by `resume()`. A resume makes a new model request.
Recorded tool results are reused without replaying those tools, although the
model can request another execution. Saving after a handled failure does not
provide recovery from process termination midway through a tool's side effect:
a batch is stored only after all of its tools return.
The loop continues to propagate API failures without automatic retries.

## Offline example

```bash
python -m examples.06_session --offline
python -m examples.06_session --offline --session conversation.json
python -m examples.06_session --offline --backend sqlite --session sessions.db
```

The example uses scripted model responses and real registered `add` calls:

1. The first user request calls `add(2, 3)` and answers `5`. A JSON session is
   saved; a SQLite session has already stored each step and is closed.
2. After reopening, the next request calls `add(5, 3)` using the previous result.
3. Offline mode raises one simulated `APIConnectionError` after that tool
   completes. The example stores and reopens the unfinished history, explicitly
   resumes, and answers `8` without executing the second tool again.

Without `--session`, the storage lives in a temporary directory and is removed
when the example finishes. An explicit JSON path is replaced with this
demonstration's conversation; in a database, only the `example` conversation is
replaced. Neither loads an existing conversation.
`--tools` and `--system-prompt` support the same overrides as Phase 3.
Omit `--offline` to use OpenRouter. A live API failure stores completed history
and propagates so the caller can decide when to resume.

The code is in [session.py](../agent/session.py), [runtime.py](../agent/runtime.py)
and the `on_messages` callback of [loop.py](../agent/loop.py).
