# The user changed direction. When may that input run?

Steering changes the current work at the next request boundary. A follow-up
waits until the assistant has given an answer that stands, one that matches the
run's output schema and that no [done check](verification.md) sent back, and no
steering is waiting. Neither mode interrupts a tool batch or injects tokens into
a response. Both are user inputs, distinct from background notices and branch
notes.

Compare the queue, the two gates and the stored conversation:

![Two delivery points and persistent input receipts](../assets/interactive-inputs.svg)

[Open or save the full-size SVG](../assets/interactive-inputs.svg).
This is a normal-runtime snapshot. Dashed routes show queued eligibility;
solid routes connect claims and saved receipts.
The figure does not measure a live model.

## Admission, selection and delivery

[`InputJournal`](../../agent/ext/long_running/inputs.py) takes each input through
three steps, and saves each one. Its conversation is a SQLite file of its own,
kept through the public `DurableSession` interface, which also keeps the tool
checkpoints.

- **Admission.** Each accepted request id keeps its text and mode for good.
  Admitting the same id again reuses it; the same id with other content fails
  before anything runs.
- **Selection.** Choosing an input for the next request is saved as a claim.
  Cancellation can close an input still queued, but not one already selected or
  delivered. Cancelling the active run leaves the queued inputs for a later
  activation, which the host starts explicitly.
- **Delivery.** A selected input is appended to the history as an `input` entry
  before another request, then acknowledged from the stored history. If the save
  fails, the selection can be recovered. A crash after the save but before the
  acknowledgment finds the receipt, and never appends the input twice.

The queue and the conversation are saved in separate transactions, so a
selection records the length and digest of the history before it. A missing
receipt can be reused only against that same history; a history that differs
fails closed. While the queue is attached, the history may only grow. A context
marker keeps the full original history, so it removes no evidence of delivery.

## One activation at a time

Use one coordinating host. Each activation has a saved epoch, and while it is
active no other activation can start. After a process dies, stop the old owner,
inspect the epoch, and recover it explicitly, with an actor and a reason, before
continuing. Recovery runs no model, tool or queued input. The epoch guards
changes to the queue; it cannot stop an old socket, an external effect or a
write to the conversation.

## When a request takes an input

The loop's optional `inputs(phase)` callback is called with `request` before an
ordinary request, and with `idle` once an answer that stands has been saved. At
`request` the journal selects one steering input; at `idle` it selects steering
first, otherwise one follow-up. A selected input gets a request of its own
before another is selected, and a recovered tool batch finishes before either
point. After the last model response the activation allows, no input is
selected: the queued work waits for another activation, with a request budget
of its own.

The replay rules for tools, as admitted and as configured now, still apply, and
so do guards, approvals, request observers and a shared token allowance. Input
ids deduplicate admission and delivery to the history, not model attempts or
external effects. A response lost before it was saved to the conversation stays
unknown. No Python thread or provider stream is restored, and a new activation
never grants authority because an input's text asks for it.

## Run and reopen

```python
from agent.ext.long_running.inputs import InputJournal

queue = InputJournal("user-inputs.sqlite", scope="project-41", replay_safe=["read_file"])
queue.enqueue("initial-41", "Investigate the slow query")
queue.enqueue("constraint-42", "Keep the public API unchanged", mode="steering")
queue.enqueue("later-43", "Summarize the final patch")  # follow_up is the default
result = queue.run(agent, max_turns=10, context=current_identity, approve=ask)
```

When idle, steering has priority, so the prequeued constraint here is selected
first. To adjust an already running task, admit steering from the host while
the activation runs. Admission uses short-lived connections and never touches
the worker's Session connection. Both modes retain their own FIFO order.
Continuous steering can delay follow-ups; the request cap still ends each activation.

`run` returns an `AgentResult`, or `None` when there is no unfinished conversation
or eligible queued input. `stream` lazily activates and yields ordinary Agent
events, an `input` event after each history commit, and one `done` event holding
the result. Close an abandoned iterator. A clean stop releases the activation;
queued work survives. Each explicit activation receives a fresh request budget,
while configured shared token observers retain their independent scope.

Reconstruct the same path/scope and reinstall the current agent, tools, replay
consent, credentials, hooks and context. Opening, `get`, `entries`, `history`,
`events` and `activation` never dispatch work. The derived `conversation_path`
is protected runtime storage; do not edit or replace it. Default limits are
10,000 admitted inputs, 1,000,000 UTF-8 bytes per input and three attempts per
tool. Retained history and events are not a retention policy.

After process loss, inspect `activation()["active"]`, stop/join the old owner,
then call `recover(epoch, actor="host", reason="old process exited")`. The exact
positive epoch is required: missing/stale expectations cannot clear a different
owner. Call `run` explicitly afterward. Recovered tool batches still obey
original/current replay consent. Saved results are reused; unsafe unknown
effects become `Interrupted` feedback.

`cancel(request_id, actor=..., reason=...)` closes only queued admission and
retains its audit record. Duplicate cancellation is harmless. Selected or
delivered input cannot be revoked by erasing its queue entry; use new steering
to change the task. The run's `cancel` Event separately stops current execution,
preserving complete batches and waiting work.

A cleanup storage failure retains the active epoch for explicit recovery. If
the run already failed, its original exception and `error.run` remain primary;
the cleanup error is chained. If final cleanup alone fails, that error carries
the completed Run. Unknown usage is never converted to zero.

## What other agents call it

The words differ between products, so compare where an input is delivered, not
what it is called. Here [`InputJournal._select`](../../agent/ext/long_running/inputs.py)
takes at most one input at a boundary: steering only before a request, steering
first and then the oldest follow-up after an answer that stands.
[`Loop._inputs`](../../agent/loop.py) records it in history before the request
that carries it.

In [Claude Code](https://code.claude.com/docs/en/interactive-mode#when-claude-code-sends-what-you-queued),
a message sent with Enter while Claude works is queued. If Claude is running
tool calls, the message is passed on as soon as those calls finish, within the
same turn: that is steering here. A message still queued when the turn ends
goes out then, which is a follow-up here. Esc interrupts the turn instead, and
Claude Code then sends what was queued.

In [Codex](https://learn.chatgpt.com/docs/prompting#steering-and-queuing),
"queue" means the other thing. Tab queues a message for the next turn, which is
a follow-up here; Enter while Codex works steers the current turn. Its
documentation does not say at which point of the turn a steering message
arrives, so this page makes no claim about that point.

In a turn that stays open for a long time, that choice decides how long an
answer waits. In one [Codex report](https://github.com/openai/codex/issues/67332)
(December 2026, closed as completed) the user believed they had answered two
questions the agent asked while it worked, and the agent went on as if both were
open. A reply from an OpenAI contributor's account, marked "(response from
codex)", reproduced a matching case: Tab, pressed while typing an answer, "queues
the answer until the current turn finishes. In persistent mode, that can take a
very long time", while Enter reaches the running turn. A
[change](https://github.com/openai/codex/pull/67313) merged on 11 December lets
Tab steer in persistent turns in the terminal. Here the host chooses: an answer
enqueued with `mode="steering"` goes in before the next request, one input to a
request, and one enqueued without a mode waits for the final answer.

[Pi's agent core](https://github.com/earendil-works/pi/blob/1f6f319bb28992a40b99c147fffb23b65a23129d/packages/agent/README.md#steering-and-follow-up)
uses both words as this runtime does: steering is injected once the current
assistant message's tool calls have finished, and follow-ups only when there are
no more tool calls and no steering. By default each queue delivers one message
at a time. The three documentation pages were read on 2026-11-26.

## Evidence and scope

Run `uv run python -m examples.38_interactive_inputs`. The always-offline
[example](../../examples/38_interactive_inputs.py) pauses after initial history
delivery, reopens the conversation and runs fixture tools. It records
one root receipt, one steering receipt, then one follow-up receipt.

[Tests](../../tests/test_inputs.py) cover sync/stream equivalence, schema rejection,
bounded requests, active cancellation, iterator close, concurrent admission,
first-error preservation and exact recovery expectations. Real subprocesses
exit after admission, selection, delivery, an external effect, a checked result
and a committed answer. Restart reconciles records rather than message text.

The delivery points follow the pinned
[Pi agent queue contract](https://github.com/earendil-works/pi/blob/51313540a462f5f865e277e4118a3fde76d12f1b/packages/agent/README.md#steering-and-follow-up)
and [loop implementation](https://github.com/earendil-works/pi/blob/51313540a462f5f865e277e4118a3fde76d12f1b/packages/agent/src/agent-loop.ts),
reviewed on 2026-11-04. This original standard-library journal adds durable host
admission; it does not claim Pi's frontend, extension lifecycle, configurable
queue batching or token interruption. ChildJournal follow-ups remain separate;
this change does not install steering into active child workers.
