# The user changed direction. When may that input run?

Steering changes the current work at the next request boundary. A follow-up
waits until the assistant has produced a valid final answer and no steering is
waiting. Neither mode interrupts a tool batch or injects tokens into a response.
Both are actual user inputs, distinct from background notices and branch notes.

Compare the queue, the two gates and the stored conversation:

![Two delivery points and persistent input receipts](../assets/interactive-inputs.svg)

[Open or save the full-size SVG](../assets/interactive-inputs.svg).
This is a normal-runtime snapshot. Dashed routes show queued eligibility;
solid routes connect claims and saved receipts.
The figure does not measure a live model.

[`InputJournal`](../../agent/ext/long_running/inputs.py) owns admission, selection and delivery
receipts. Its dedicated SQLite conversation uses the public `DurableSession`
interface for tool checkpoints. Each accepted request id has immutable text and
mode. Duplicate admission reuses it; conflicting content fails before dispatch.

Selection is a durable claim. Cancellation can close a queued entry, but cannot
revoke a selected or delivered input. Cancelling the active run leaves queued
work available for an explicit later activation. Selected inputs are appended
as typed `input` entries before another request, then acknowledged from stored
history. A failed save leaves the selection recoverable. A crash after save but
before acknowledgment finds its receipt and never appends it twice.

The queue and conversation use separate transactions. Selection records the
exact preceding history length and digest. A missing receipt is reusable only
against that unchanged prefix; a conflicting history fails closed. History must
remain append-only while attached to the queue. A context marker retains the
full original history and does not remove delivery evidence.

Use one coordinating host. An activation has a persistent epoch and excludes
another activation. After a process dies, stop the old owner, inspect the epoch,
and explicitly recover it with an actor and reason before continuing. Recovery
does not run a model, a tool or a queued input. The epoch fences queue transitions;
it cannot stop an old socket, external effect or conversation write.

The loop's optional `inputs(phase)` callback receives `request` before an
ordinary request or `idle` after a committed valid answer. The journal selects
one steering input at `request`; at `idle` it selects steering first, otherwise
one follow-up. A selected input gets a request of its own before a second input
is selected. Recovered tool batches finish before either delivery point. No
input is selected after the last allowed model response; later queued work
requires another explicit activation and its own request budget.

The original/current tool replay rules, guards, approvals, request observers and
shared token allowance still apply. Input ids deduplicate admission and history
delivery, not model attempts or external effects. A response lost before a
conversation commit remains unknown. No Python thread or provider stream is
restored, and a fresh activation never grants new authority from input prose.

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
first and then the oldest follow-up after a final answer.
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

[Pi's agent core](https://github.com/earendil-works/pi/blob/1f6f319bb28992a40b99c147fffb23b65a23129d/packages/agent/README.md#steering-and-follow-up)
uses both words as this runtime does: steering is injected once the current
assistant message's tool calls have finished, and follow-ups only when there are
no more tool calls and no steering. By default each queue delivers one message
at a time. All three pages were read on 2026-11-26.

## Evidence and scope

Run `uv run python -m examples.38_interactive_inputs`. The always-offline
[example](../../examples/38_interactive_inputs.py) pauses after initial history
delivery, reopens the conversation and runs actual fixture tools. It records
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
