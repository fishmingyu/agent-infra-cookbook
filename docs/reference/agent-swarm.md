# Agent swarm reference

For the walkthrough, start with [Agent swarm](../phase19-agent-swarm.md).
The implementation is [swarm.py](../../agent/ext/agents/swarm.py); the durable
Board-to-ChildJournal bridge is a separate module, [swarm dispatch](swarm-dispatch.md).

The [schedule](../phase19-agent-swarm.md#elapsed-time-and-total-cost) shows
when each subagent runs. `run_swarm` returns one table to the parent at the
end of the call. It provides no channel between children. The
[three communication designs](../agent-swarms.md#how-soon-can-one-worker-change-anothers-plan)
illustrate how other systems pass findings between workers. For addressed
messages in this cookbook, see [Agent teams](../phase21-agent-teams.md).

## Swarm

`Swarm(subagents, *, max_items=24, timeout=MAX_WAIT)` runs one task over a list
of items through the children of one [`Subagents`](../phase5-subagents.md). It
keeps no children of its own: every child it starts is a child of `subagents`,
with that instance's agents, `max_running`, `max_turns`, run options,
`on_finish`, `approve` and `on_ask`.

| Argument | Default | Contract |
| --- | --- | --- |
| `subagents` | | the parent's `Subagents`; a `ValueError` names a subagent whose agent has a `run_swarm` tool |
| `max_items` | 24 | the most items one call may give, in [1, `MAX_ITEMS`]; a `ValueError` otherwise |
| `timeout` | `MAX_WAIT`, 600 | seconds one call waits for its children, positive and finite; a `ValueError` otherwise |

`swarm.tools()` returns one `Tool`, `run_swarm`, for the parent's registry.
Its description lists the subagents, as `spawn_agent`'s does, states
`max_running` and the timeout, and says whether a child's call that needs
approval waits for the user or is rejected. `swarm.run(agent, task, items)` is
its handler.

### Constants

| Name | Value | Bounds |
| --- | --- | --- |
| `PLACEHOLDER` | `"{item}"` | where each item goes in the task |
| `MAX_ITEM` | 200 | characters in one item |
| `MAX_ITEMS` | 100 | the largest `max_items`: a row's share of the table then always holds its number and item |
| `RESULT_BYTES` | 100,000 | UTF-8 bytes of the whole table, `DEFAULT_MAX_RESULT_BYTES` |
| `MARKER` | 64 | bytes of a row's share kept for the marker of a cut |
| `STOPPED` | `completed`, `failed`, `cancelled` | the statuses of a stopped child |

`MAX_WAIT` and `POLL`, 0.05 seconds, come from
[subagents.py](../../agent/ext/agents/subagents.py).

## run_swarm

| Argument | Schema | Checked when the call starts |
| --- | --- | --- |
| `agent` | string, one of the subagent names | a known name: `unknown subagent: NAME; choose one of …` |
| `task` | string | `{item}` occurs exactly once: `task must be a string with {item} exactly once, where each item goes; it has N` |
| `items` | array of strings | 1 to `max_items` of them: `items must be a list of 1 to N strings`; each nonempty after stripping and at most 200 characters: `item N must be a nonempty string of at most 200 characters`; no two equal: `items must be distinct; 'X' appears more than once` |

Each is a `ValueError`, which the registry returns to the model as
`{"error": {"type": "ValueError", "message": …}}`. No child starts before every
check has passed. The schema also states the bounds, as `minItems`,
`maxItems`, `uniqueItems` and `maxLength`; the registry does not enforce a
schema, so the handler's checks are the ones that hold.

Child `i` runs `task.replace("{item}", items[i])`. Other braces are kept as
written; the task is not a format string.

### Lifecycle

1. Items start in item order while `len(subagents.running()) < subagents.max_running`,
   through `subagents.spawn(agent, task)`. Children the parent started itself
   count toward that bound; items past it wait in the queue.
2. Every `POLL` seconds the call asks the children's pending questions with
   `ask_pending()`, from the thread running the call. A child that stops frees
   its slot for the next item; its report is not taken yet.
3. The polling ends when no item waits and no child it started is still
   running. It ends early when `cancel_requested()` is true, which is the
   parent run's `cancel` event, or when `timeout` seconds have passed since the
   call started. Items still waiting are never started.
4. After the polling, the call takes each started child's report once, in item
   order: `subagents.wait(id, timeout=0)` for a child that stopped, and
   `subagents.cancel(id)` for one still running after an early stop, which
   waits up to one second for it to stop. Taking a report marks the child
   reported and adds its record to `subagents.delivered`.
5. On an exception, the call asks each child it started to stop with
   `subagents.stop(id)` and raises without taking their reports;
   `subagents.finished()` reports those children later.

| How the call ends | Rows of children that did not finish | Result |
| --- | --- | --- |
| Every child stopped | none | the table |
| `timeout` passed | `error: timed out` | the table |
| The parent's run was cancelled | `error: cancelled` | the table; the loop then raises `Cancelled` before the next request, with the table in `error.run` |
| An exception, such as Ctrl+C or one from `approve` | none: no table is built | `run()` asks the children still running to stop and raises it; the registry returns an `Exception` to the model as the call's error, and a `KeyboardInterrupt` stops the run with the call recorded as interrupted. No child is reported by the swarm then, so `finished()` brings each child's answer or stop to the parent as a notice, once |

A child that completed or failed while it was being cancelled keeps its answer
or error. A child that some other code cancelled, such as `cancel_all()`, has
the row `error: cancelled`.

### Table

The result is text: one row per item, in item order, joined by `\n`.

| Child | Row |
| --- | --- |
| completed | `[i] ITEM: ANSWER`, with an empty answer when the child gave none |
| completed, with an answer its [done check](verification.md) did not pass | `[i] ITEM: (check: unverified) ANSWER`, or `(check: could_not_run)` in its place |
| failed | `[i] ITEM: error: ERROR`, where `ERROR` is the report's error, such as `APIConnectionError: …` or `MaxTurnsExceeded: agent did not finish within 2 model turns` |
| not finished | `[i] ITEM: error: timed out` or `[i] ITEM: error: cancelled` |

`i` counts from 1. With `n` items, each row takes at most
`RESULT_BYTES // n - 1` bytes of UTF-8, so the table with its newlines takes at
most `RESULT_BYTES`. When the part after `[i] ITEM: ` does not fit, it is cut
with `truncate_middle` to the row's room less `MARKER`, keeping its start and
end around `[... N bytes omitted ...]`; a `(check: ...)` is at the start, so it
stays. Lone surrogates in an item or answer, which no UTF-8 text can hold, are
replaced with U+FFFD; the child's record keeps the original. A registry whose
`max_result_bytes` is below `RESULT_BYTES` cuts the whole table from its middle.

### Reports and notices

`Subagents` reports a child once. The swarm takes the report of every child it
saw stop, so `finished()` returns no notice for it and the answer reaches the
parent model once, in the table. A child still running one second after its
cancel stays unreported: when it stops, `finished()` reports it before the
parent's next request, as any child is reported, and its row has already said
`timed out` or `cancelled`. `subagents.unreported()` lists such children.

### Approval and children

A child's call that needs approval waits for the thread running `run_swarm` to
ask `subagents.approve(id, call)`, which it does each `POLL` and inside each
`wait()`. Without `approve`, the call is rejected, as for any subagent. A child
cannot start children: `Subagents` refuses an agent with `spawn_agent`, and
`Swarm` one with `run_swarm`.

## Subagents.specs

`subagents.specs()` returns the `Subagent` entries in the order given. The
swarm reads names, descriptions and agents from it.

## Tests

[test_agent_swarm.py](../../tests/test_agent_swarm.py) pins the concurrency
bound, the bound shared with the parent's own children, item order when children
finish out of order, a failed child as one row, the timeout, refused arguments,
parent cancellation, the table's size, one report per child, approval from the
parent's thread and the refused settings.
