# Agent swarm

One task and a list of items start one child per item, a few at a time, and the
parent gets back one table of answers in item order.

## The question

The report assistant has to total July's expenses in six categories: travel,
meals, software, hardware, training and office. Each category is the same job on
different receipts, and no job needs another's answer. With
[subagents](phase5-subagents.md) the parent model would call `spawn_agent` six
times, keep six ids, wait for each and put the answers back in order itself, and
a spawn past `max_running` would fail until it waited. What if the parent wrote
the task once, gave the six categories, and got one table back?

## Run it

After the [setup](../README.md#quickstart), run the offline example:

```bash
uv run python -m examples.51_agent_swarm
```

```text
you: Total our July expenses by category.
travel: started
meals: started
software: started
meals: completed
hardware: started
travel: completed
training: started
hardware: failed
office: started
software: completed
office: completed
training: completed
table:
[1] travel: 3 receipts, 898.20 EUR
[2] meals: 4 receipts, 171.60 EUR
[3] software: 2 receipts, 178.00 EUR
[4] hardware: error: MaxTurnsExceeded: agent did not finish within 2 model turns
[5] training: 2 receipts, 450.00 EUR
[6] office: 3 receipts, 103.45 EUR
answer: 5 categories total 1801.25 EUR; the hardware clerk failed.
notices after the table: 0
model requests: parent 2, clerks 12, at most 3 at a time
```

Scripted replies stand in for the models, so the run shows the harness, not a
model's skill. The parent makes one `run_swarm` call. Three clerks start, and
the other three categories wait. Hardware starts only when meals has finished
and freed its slot, and training only after travel. Meals finished before
travel, which started first, but the table still lists travel first.

The hardware receipts are unreadable scans: that clerk reads them again and runs
out of its two turns, so its row is an error and the other five rows still hold
their totals. The script holds each clerk until its line is next, so the order
is the same on every run. It is an order the swarm allows, since a clerk starts
only once a slot is free.

## Set up a swarm

```python
from agent import Agent
from agent.ext.agents.subagents import Subagent, Subagents
from agent.ext.agents.swarm import Swarm

clerk = Agent.from_files(system_prompt="You total one category of expense receipts.")
subagents = Subagents([Subagent("clerk", "totals one category of expense receipts", clerk)], max_running=3)
swarm = Swarm(subagents)
agent = Agent(tools=[*subagents.tools(), *swarm.tools()], inbox=subagents.finished)
try:
    print(agent.run("Total our July expenses by category.").content)
finally:
    subagents.close()
```

A `Swarm` is built on one `Subagents`, and its children are that instance's
children: the same agents, `max_turns`, run options, `on_finish` and approval.
`Swarm(subagents, max_items=24, timeout=600)` takes the most items one call may
give, at most 100, and the seconds one call may wait. The parent needs only
`swarm.tools()`; the subagent tools are there to let it start other children
too. Keep `inbox=subagents.finished` so that a child the swarm could not
collect still reaches the parent.

## What the parent model gets

One tool, `run_swarm`:

| Argument | What it is |
| --- | --- |
| `agent` | the subagent to run for each item, by name |
| `task` | the task each child gets, with `{item}` exactly once where the item goes |
| `items` | 1 to `max_items` distinct, nonempty strings of at most 200 characters |

Each child's task is `task` with `{item}` replaced by one item, so the example's
six tasks read `Total the July travel receipts: …`, `Total the July meals
receipts: …` and so on. Other braces in the task stay as they are.

These are the model's arguments, so they are checked when the call starts,
before any child runs. A task without `{item}` or with it twice, an empty item,
a repeated one or too many all return an error the model can read, such as
`task must be a string with {item} exactly once, where each item goes; it has 0`.

The call blocks until every child has stopped, then returns one row per item,
in item order:

```text
[1] travel: 3 receipts, 898.20 EUR
[4] hardware: error: MaxTurnsExceeded: agent did not finish within 2 model turns
```

A row holds the child's answer, or `error:` and what stopped it. A failed child
is one row; the call itself succeeds, and the parent decides what to do about
the row.

## Subagents or a swarm

Both start children through the same `Subagents` and share its `max_running`.
What differs is who runs them:

| | [Subagents](phase5-subagents.md) | Swarm |
| --- | --- | --- |
| The parent's model calls | `spawn_agent` once for each child, then `wait_agent`, `check_agent` or `send_agent` on each | `run_swarm` once, with one task and a list of items |
| The tasks | each its own, written by the model | one task, with each item in place of `{item}` |
| Past `max_running` | the spawn is refused, as a tool error | the item waits its turn, in order |
| While children run | the parent goes on: it can answer, or message or cancel a child | the call waits until every child stops or the timeout passes |
| What comes back | each answer, when waited for or as a notice in the next request | one table, a row per item in item order; a failure is its row |

Use subagents when the tasks differ, or a child needs a message while it works.
Use a swarm when the same job runs over many items and no item needs another's
answer: one call takes the place of a spawn and a wait for every item.

## How it runs

### One bound for every child

Items start in order while `subagents.running()` is below `max_running`; the
others wait in a queue. A child the parent started with `spawn_agent` takes a
slot too, so the swarm and the parent's own children share one bound and never
run more than `max_running` children at once. A swarm started while every slot
is busy waits for one to free.

The swarm checks its children every 0.05 seconds. A stopped child frees its
slot, and at the next check the next item waiting takes it; its report is not
taken yet. The swarm takes the reports when the call ends: once every child it
started has stopped, or at a timeout or a cancel. It takes them in item order,
with `wait()` for a child that stopped and with `cancel()` for one still
running. Taking a report marks the child reported.

### The answer arrives once

`Subagents` reports each child once: by `wait_agent`, or by a notice before the
parent's next request. The swarm collects every child it started with `wait()`,
so the answer is in the table and `finished()` has nothing left to report for
it: "notices after the table: 0". The records still join `subagents.delivered`,
with each child's task, usage and messages.

### Time out, cancel and stop

A call waits at most `timeout` seconds from when it starts. On a timeout the
swarm cancels the children still running, waiting up to a second for each as
`cancel_agent` does, and starts none of the items still waiting; their rows say
`error: timed out`. A child that completed or failed while it was being
cancelled keeps its result.

Cancelling the parent's run, with its `cancel` event, does the same, and those
rows say `error: cancelled`. The table is still the call's result, so the run's
history keeps what finished; the run then stops with `Cancelled` before its next
request. Ctrl+C, or an exception from `approve` at a child's question, cancels the
children still running and propagates as from any tool.

A child that has not stopped a second after its cancel, such as one in the
middle of a model request, is left to stop on its own. It is reported later by a notice,
as any child is; its row has already said `timed out` or `cancelled`, so its
result still reaches the parent only once.

### A bounded table

The table is text, so the registry sends it unescaped. Each row gets an equal
share of 100,000 bytes, the registry's default result limit, less one byte for
the newline. An answer longer than its share is cut from its middle, as a tool
result is, and the row keeps its number and item. Twenty-four children that each
answer 50,000 bytes still return a table under the limit, with every row in it.
A registry with a smaller `max_result_bytes` cuts the whole table from its middle.

## Elapsed time and total cost

The swarm shortens the wait, not the bill. Elapsed time follows the critical
path: the longest chain of children that ran one after another in the same
slot. Total cost is the sum of every child's requests, plus the parent's.

Six clerks that each take time `d`:

| `max_running` | Elapsed, about | Clerk requests |
| --- | --- | --- |
| 1 | `6d` | 12 |
| 3 | `2d` | 12 |
| 6 | `d` | 12 |

The example prints that sum: twelve clerk requests and two from the parent,
however many ran at once. More slots help only while they shorten the critical
path: past the number of items they stay empty, and a provider's rate limit can
hold the requests back anyway. Each child sends its own system prompt, tools
and task with every request, and
[Anthropic reports](https://www.anthropic.com/research/multi-agent-research-system)
that its multi-agent research runs used about 15 times the tokens of a chat. A
swarm pays off when the time it saves, or the separate contexts, are worth what
it costs. [When does an agent swarm help?](agent-swarms.md) asks the same
question of whole topologies.

## What a child sees and may do

- Only its own task, with its item in place, after its own system prompt, as a
  [subagent](phase5-subagents.md#what-a-child-sees-and-may-do) sees it. It does
  not see the other items or their answers.
- No children of its own: `Subagents` refuses an agent with `spawn_agent`, and
  `Swarm` refuses one with `run_swarm`.
- Approval as `Subagents` routes it. With `Subagents(approve=...)`, a child's
  call that needs approval waits, and the parent's thread asks about it while
  the swarm waits, as it does in `wait_agent`. Without it, the call is rejected.

## Boundaries

- The swarm blocks the parent's turn. The parent cannot do other work until the
  table comes back; for that, use `spawn_agent` and notices.
- All items run the same task with one subagent. Different tasks, or a task that
  needs another's answer, belong to subagents, a [plan](phase10-planning.md) or
  a [verified board](phase14-coordination.md).
- Children are threads in one process, as subagents are; nothing about a swarm
  is saved, and a restart loses it. The [swarm dispatch
  bridge](reference/swarm-dispatch.md) keeps child work across restarts.
- A failed item is not retried. The parent model can call `run_swarm` again with
  the items that failed.
- The table holds answers, not proof. Six correlated mistakes look like six
  answers; check them as you would one.

## Design notes

These sources were read on 2026-11-25 at the commits shown:

- Kimi Code, 14affd1: [`AgentSwarm(prompt_template, items)`](https://github.com/MoonshotAI/kimi-code/blob/14affd12d5147b7dc13ed1f0437a149d773e4f9a/docs/en/reference/tools.md)
  needs `{{item}}` in the template and at least two items, runs one subagent per
  item, up to 128 a call, waits for all of them and returns an aggregated
  report. It starts five at once, then one more every 700 ms. There is no cap
  on how many run at once unless one is configured
  ([agent-swarm.ts](https://github.com/MoonshotAI/kimi-code/blob/14affd12d5147b7dc13ed1f0437a149d773e4f9a/packages/agent-core-v2/src/features/swarm/tools/agent-swarm/agent-swarm.ts),
  [agentRunBatch.ts](https://github.com/MoonshotAI/kimi-code/blob/14affd12d5147b7dc13ed1f0437a149d773e4f9a/packages/agent-core-v2/src/features/swarm/session/agentRunBatch.ts)).
- Claude Code [workflows](https://code.claude.com/docs/en/workflows): a script's
  `pipeline(items, fn)` runs one subagent per item, 16 at once by default, and a
  failed agent yields `null` inside it; workflow agents have limits of their own,
  apart from the subagent limit.
- Pi, db79712: the [subagent extension](https://github.com/earendil-works/pi/blob/db79712854e5154f48f10564c3f235abadfcefdc/packages/coding-agent/examples/extensions/subagent/README.md)
  has a parallel mode of at most 8 tasks, 4 at once, each a separate `pi`
  process.
- Google ADK, 03725e8: [`_ParallelWorker`](https://github.com/google/adk-python/blob/03725e8c67ca27b2c07569797a0c18e867e0b217/src/google/adk/workflow/_parallel_worker.py#L69-L85)
  runs a node for each item of its input list, with `max_parallel_workers`.
- Kimi K2.5: its [technical report](https://arxiv.org/html/2602.02276v2) counts
  `CriticalSteps`, the main agent's steps plus the slowest subagent's in each
  stage, because spawning more subtasks helps only if it shortens the critical
  path.

Here the swarm shares the parent's one subagent bound instead of keeping its own,
and a failed child is a row that says why.

The name means something else elsewhere. OpenAI's
[Swarm](https://github.com/openai/swarm/blob/6af0b4caf37dca4526dfd98e9fbd8ce36e7eeb22/README.md),
now replaced by its Agents SDK, is built on agents and handoffs: an agent passes
the conversation to another, which this cookbook teaches in [Handoffs](phase20-handoffs.md).

Read [swarm.py](../agent/ext/agents/swarm.py) for the implementation,
[51_agent_swarm.py](../examples/51_agent_swarm.py) for the example and the
[reference](reference/agent-swarm.md) for the exact contract.
