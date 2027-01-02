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

Ada wants July's total, which takes three slow reads: the bank export, the cash
receipts and the card statement. The example makes the reads three ways, and
each way ends in the same answer. A line for each way says how long Ada waits:

```text
reads: read_bank 30 s, read_cash 20 s, read_card 10 s
one call per request: 60 s, 4 model requests
all in one batch: 60 s, 2 model requests
in the background: 30 s, 5 model requests
   0 s  request 1: calls read_bank, read_cash, read_card
   0 s  request 2 with 3 task ids: calls wait_tasks
  10 s  request 3 with the result of read_card: says "215 EUR so far, 2 reads to go." and calls wait_tasks
  20 s  request 4 with the result of read_cash: says "275 EUR so far, 1 read to go." and calls wait_tasks
  30 s  request 5 with the result of read_bank: says "July came to 585 EUR: 310 by bank, 215 by card, 60 in cash."
```

The indented lines are the background run. Each gives the second a request went
out, what had joined the conversation by then, and the model's reply.

A `ScriptedClient` stands in for the model, and a clock that the example moves
stands in for the seconds, so a run takes a fraction of a second and prints the
same lines every time. The clock counts the reads, and no time for a model
request. The example shows which reads overlap and when each result joins. It
does not show how well a live model schedules, and it is not a latency benchmark.

A call can also start from one result while another read still runs: once the card
statement is in, the model can check it against a limit before the bank export is
done. `test_a_call_starts_from_one_result_while_another_read_still_runs` in
[the tests](../tests/test_async_tools.py) pins it.

## Three protocols, plus the API approximation

Take the workload of [AsyncLM Figure 2](https://arxiv.org/html/2412.07017v1#S1.F2):
read the HTML, the attendee rows and the style; save a PDF summary of the HTML
and look up contacts from the attendee rows; then send, using the PDF, the
contacts and the style.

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

with AsyncTools([read_bank, read_cash, read_card], max_running=4) as background:
    agent = Agent(tools=background.tools(), inbox=background.finished)
    result = agent.run("Total July: bank export, cash receipts, card statement.")
```

Each supplied item is an ordinary `Tool`. Its input name, parameter schema,
`needs_approval` predicate and original handler remain in effect. The parent's
registry invokes request guards and asks for approval in the parent's thread,
before background dispatch. A rejected call starts no task.

Parent request hooks stay on the parent's thread. If a worker uses a program or
plan, inherited request guards refuse its nested calls before checks or effects;
start a child run with its own hooks and record for background orchestration.

The return contract changes: a call immediately receives a JSON receipt such as
`{"id":"task-<pool>-1","tool":"read_bank","status":"running"}`. This completes the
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
  validate that a call has every result it needs.
- Tools with mutable shared state must provide their own concurrency control.
- There is no native CML decoder, fine-tuned model, token interruption, provider
  prefix-cache control, implicit request cancellation/restart or CLI option here.
- The book's Background Tools lesson draws the example's run and starts no
  thread. Keep the [figure design](learning-design.md) and the
  [runtime reference](reference/async-tools.md) aligned with this contract.
