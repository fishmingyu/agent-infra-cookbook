# Background tool reference

The [phase guide](../phase7-async-tools.md) explains execution and delivery.
[async_tools.py](../../agent/ext/scale/async_tools.py) owns the threaded extension.

## API

`AsyncTools(tools, max_running=4, max_result_bytes=DEFAULT_MAX_RESULT_BYTES, filter_result=None)`
accepts ordinary `Tool` objects. Names must be unique and cannot collide with
`wait_tasks` or `cancel_task`. Per-tool result limits override the pool limit.
Check the exported `DEFAULT_MAX_RESULT_BYTES` for the runtime default.

| Interface | Contract |
| --- | --- |
| `tools()` | Wrapped original tools plus `wait_tasks` and `cancel_task` |
| `finished()` | Nonblocking drain of unreported completions as role `notice` |
| Model tool `wait_tasks(timeout=30)` | Wait for any completion; return `ready`/`pending` counts, leave reports for inbox |
| Python `wait(timeout=30)` | Wait for any completion, consume `completed` reports and return `pending` ids; timeout 0 polls |
| `cancel(id)` | Request cooperative cancellation; unknown ids raise `ValueError` |
| `records` | Fresh report dictionaries in submission order |
| `delivered` | Consumed reports in completion order |
| `close()` | Reject work, request cancellation, wait at most `CLOSE_WAIT` total |

The receipt has `id`, `tool`, and status `running`. A terminal report contains
`id`, `tool`, `status`, optional `content`, optional `error`, and optional
`cancel_requested`. `completed` includes ordinary tool-error content. `cancelled`
means execution was prevented by cancellation or the handler raised `Cancelled`.
An unhandled worker `BaseException`, or completion-filter failure, is `failed`.
No report promises that an external effect was rolled back.

## Boundary placement

Dispatch happens through the parent's normal registry. Argument-object decoding,
`before_tool` guards and original dynamic approval take place before the wrapper
starts a worker. The worker invokes a copy of that already authorized tool with
approval disabled; it reuses public registry output encoding and bounding. It
never accepts a separate model-generated inner tool name.

The captured run context reaches the handler. A separate cancellation object
combines the captured parent's cancellation check with the task's local event.
Terminal fields and the ready queue are published together under one condition
lock. Draining the queue consumes each completion once, whether by inbox or
Python `wait()`. The model tool `wait_tasks` leaves reports queued: its answer is
only counts, so reports too large to fit in one tool result are never cut from it.
Pool-namespaced, monotonically increasing task ids are independent of assistant
call ids, which correlate only the immediate receipts.

`after_tool` rewrites a receipt. `filter_result(tool_name, content)` transforms a
later completion before it is retained or delivered. Filter exceptions are
reported without their potentially sensitive message or the raw result, and
transformed content is bounded again. A failing filter releases the worker slot.

No session is accessed by worker threads. All conversation commits remain in
the parent's normal loop. Neither inference nor conversation history is mutated
from a worker. A pending job is process-local; only already committed receipts
and completion notices survive in a durable parent session.

Request guards captured from a parent run belong to its thread. A background
handler that uses a program or plan cannot invoke those hooks from its worker:
nested calls are refused before checks or effects. Start a child run with its
own hooks and record for background orchestration. This preserves the parent's
policy and keeps its completed audit stable.

## Verification

[Tests](../../tests/test_async_tools.py) use events to prove first-completion
waiting, approval and guards before dispatch, context propagation, cooperative
and uncooperative cancellation, capacity recovery, error/result bounding,
fail-closed redaction, and whole session batches during concurrent completion.
The [offline example](../../examples/15_async_tools.py) pins the dependency
behavior, and which request each report joins, with events instead of timing
assertions and without a network call. It prints each request with the reports
its inbox took, which `tests/book_extensions_examples.test.mjs` compares with
the Async Tools lesson's figure and Run trace.

The browser's deterministic scheduler checks a different contract: one LLM
resource, dispatch only after complete-call generation, dependencies only after
result delivery, and a barrier in the batch-parallel policy. Costs are explicit
and synthetic. It does not use the Python threads, serve a model or measure KV
cache behavior.
