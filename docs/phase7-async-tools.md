# Asynchronous tools

Run functions in background threads while the same parent agent continues making
model requests. Consume the first useful completion instead of waiting for the
slowest member of a batch. This chapter implements **turn-boundary delivery**;
it does not modify a model's token stream.

## Run it

After the [setup](../README.md#quickstart), run:

```bash
uv run python -m examples.15_async_tools
```

The example uses a `ScriptedClient` and in-memory functions. Events hold each
task until the request it ends during has gone out, so the run keeps the order
the book's Async Tools lesson draws:

- the event page is still being read when the contact lookup starts from the
  attendee sheet;
- a report that ends while a request is out joins the next one.

Each request prints with the reports its inbox took and the calls it made; a
`wait_tasks` call shows the counts it returned. The final handler checks that the
PDF, the contacts and the style are in. It prepares a message record and sends no
network message:

```text
mode: turn-boundary asynchronous tools
request 1 with no results: read_html, read_xls, read_style
request 2 with no results: wait_tasks -> {"ready": 1, "pending": 2}
request 3 with read_xls: fetch_contacts
request 4 with read_style: wait_tasks -> {"ready": 1, "pending": 1}
request 5 with read_html: save_pdf
request 6 with fetch_contacts: wait_tasks -> {"ready": 1, "pending": 0}
request 7 with save_pdf: send
request 8 with no results: wait_tasks -> {"ready": 1, "pending": 0}
request 9 with send: the answer
lookup started while the page was read: True
send waited for all inputs: True
answer: Prepared event.pdf for 2 contacts using sans-serif.
network messages sent: 0
```

This shows which work may overlap and the order its inputs impose. It does not
show how well a live model schedules, and it is not a latency benchmark.

## Three protocols, plus the API approximation

The workload follows [AsyncLM Figure 2](https://arxiv.org/html/2412.07017v1#S1.F2):
read the HTML, the attendee rows and the style; save a PDF summary of the HTML
and look up contacts from the attendee rows; then send, using the PDF, the
contacts and the style.

The lesson compares **three delivery rules**: one call per request, a group that waits for its slowest read, and
reads in the background. Its figure follows the turn-boundary run through Context: each read's task id comes back at
once as its call's result, and the attendee sheet's report joins request 3 as a notice under the same id.

1. **Sequential.** Decode one call, execute it, prefill its result, then continue.
2. **Batch-parallel.** Decode a set of independent calls in one response. Release
   them together, execute concurrently, and wait for all results before the next
   turn. A fast XLS read cannot release Fetch while HTML still holds the barrier.
3. **Token-level async model.** Release each complete call immediately; result
   delivery can occur at a safe boundary while other functions continue.
4. **Turn-boundary async.** Release calls after a complete API response. Continue
   independent work, then receive ready completions before a later request. There
   is no all-functions barrier, but an in-flight request cannot consume new input.

The paper uses a serving-side interrupt protocol that protects unfinished calls.
It explicitly discusses scheduling in
[section 4.1](https://arxiv.org/html/2412.07017v1#S4.SS1), using a longest-estimated-
execution-time-first strategy. Its
[API variant](https://arxiv.org/html/2412.07017v1#S5.SS5) restarts a request to emulate
an interrupt. Our extension instead lets the current response complete.

## Connect background tools to an agent

```python
from agent import Agent
from agent.ext.scale.async_tools import AsyncTools

with AsyncTools([read_html, read_xls, fetch_contacts], max_running=4) as background:
    agent = Agent(tools=background.tools(), inbox=background.finished)
    result = agent.run("Prepare the event announcement.")
```

Each supplied item is an ordinary `Tool`. Its input name, parameter schema,
`needs_approval` predicate and original handler remain in effect. The parent's
registry invokes request guards and asks for approval in the parent's thread,
before background dispatch. A rejected call starts no task.

Parent request hooks stay on the parent's thread. If a worker uses a program or
plan, inherited request guards refuse its nested calls before checks or effects;
start a child run with its own hooks and record for background orchestration.

The return contract changes: a call immediately receives a JSON receipt such as
`{"id":"task-<pool>-1","tool":"read_html","status":"running"}`. This completes the
assistant/tool conversation batch. The function's eventual bounded output is
reported separately, correlated by task id. A receipt does not prove execution
finished. `completed` means a handler returned through `ToolRegistry`; its content
can still be normal tool-error feedback.

`finished()` drains ready reports as entries with role `notice`. The loop commits
them before its next model request. A function finishing during inference cannot
change the current request.

The model may call `wait_tasks(timeout=30)` when it has no independent work. It
waits for **any** unreported completion, not for every running function, and
returns `ready` and `pending` counts. The full reports stay queued for the inbox
before the next request: put together in its one tool result, they could pass
the result's size limit and be cut.

Python callers may instead use `wait(timeout=30)`, which consumes ready reports
and returns `completed` reports and `pending` ids; those reports are not repeated
in the inbox.

The base loop still executes ordinary tool-call batches sequentially. This
extension achieves concurrency because its wrapped handlers dispatch quickly;
it does not change the base loop into a batch-parallel executor.

## Policies, state and shutdown

One `AsyncTools` instance belongs to one parent. Share it across that parent's
turns, not across unrelated users or agents. Worker calls see the submitting
run's context. Their cancellation check combines the run's event with the task's
own event. At capacity a new submission returns tool-error feedback instead of
silently spawning more workers.

A normal `after_tool` hook sees the **receipt**, not the eventual output. Use
`filter_result(name, content)` to redact a finished result before it is kept and
delivered. A filter that fails or returns invalid text fails closed: the task
reports failure without unfiltered output. Original per-tool result-size limits
are applied to filtered results too. World-facing policies and idempotency still
belong to the original handler and its backend.

`records` gives current snapshots in submission order, including undelivered
completions. `delivered` retains consumed reports in completion order. Both live
on the pool; delivered notices and receipts also become part of the parent's
`Run` and, when supplied, its session. No second tool-role message is appended
for an already acknowledged assistant call.

`cancel_task(id)` requests cooperative cancellation. A handler can poll
`cancel_requested()` and raise `Cancelled`. If it ignores cancellation and returns,
the task is `completed` with `cancel_requested: true`, not falsely reported as
stopped. An exception outside ordinary tool-error handling becomes a failed task.
Closing the pool rejects new work, requests cancellation and joins workers for
at most five seconds total. Uncooperative workers can outlive that wait.

A model's final answer does not implicitly drain pending tasks. The application
owns shutdown and must decide whether unfinished work should be awaited or
cancelled. Ctrl+C preserves the run record through the normal loop contract;
a context manager then requests worker cancellation. Background tasks are not
persisted or replayed after process exit. Their external effects may already
have happened. Durable exactly-once execution needs a separate application design.

## Boundaries

- Threads hide blocking I/O; they do not provide parallel Python CPU execution.
- The model must track result dependencies. The pool does not infer a task DAG or
  validate that an application-level Send has all of its required inputs.
- Tools with mutable shared state must provide their own concurrency control.
- There is no native CML decoder, fine-tuned model, token interruption, provider
  prefix-cache control, implicit request cancellation/restart or CLI option here.
- The browser timing model is distinct from the real threaded extension. Keep
  the [figure design](learning-design.md) and
  [runtime reference](reference/async-tools.md) aligned with this contract.
