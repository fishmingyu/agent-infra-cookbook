# Observe a run without owning its history

Use progress events for presentation, let the runtime store complete message
batches, and inspect the model context separately. This recipe uses the existing
Phase 3 and Phase 4 interfaces.

## Run it

```bash
uv run python -m examples.07_observe
```

This example is always offline. Scripted SSE replies request real arithmetic
tools. The observer prints the number of messages already in `JSONSession` when
each event arrives:

```text
tool_call: stored=1
tool_call: stored=1
tool_result: stored=4
tool_result: stored=4
tool_call: stored=4
tool_result: stored=6
content: stored=6
done: stored=7
answer: (2 + 3) + (4 + 5) = 14.
compacted: True
stored entries after compaction: 8
model context messages after compaction: 1
```

## Read the boundaries

The first stored message is the user input. Both calls are announced before any
tool executes. By the first `tool_result`, storage contains the user input,
assistant message and both results: four messages, even though only one result
event has been displayed.

The answer's `content` event arrives before that response is fully validated and
recorded. `done` follows the final stored assistant message. The observer only
reads the session; it never calls `add_items()` or reconstructs history from text.

The example then requests a scripted summary through `Agent.compact()`. Its
agent has an 800-token window, so this short conversation is larger than the kept
budget, a quarter of the window. Seven original messages plus one marker remain
stored. `model_view()` produces one summary message; the runtime will prepend
its current system prompt when making the next request. The summary fixture repeats
the run's answer and does not evaluate a real model's summarization quality.

## Where to change behavior

Change the event consumer to build a different display. To persist this run,
call `session.save(path)` or use `SQLiteSession`; JSON storage here stays in
memory. Keep tool execution and batch recording in the runtime.

The SSE fixture sends one delta per response for readable output. Live replies
can contain many text events; their count is not a progress percentage.
Errors raise from the iterator and do not emit `done`. Closing an iterator
releases the model stream; it does not provide cancellation of a synchronous
handler already running.

Read [07_observe.py](../../examples/07_observe.py), the
[event contract](../reference/agent-loop.md#event-contract) and the
[design](../design.md#three-views-of-one-run) for the implementation and rationale.
