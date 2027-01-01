# The worker restarted. Can we still find its parent?

`TraceJournal` records the host's work as spans saved to disk. A small carrier
names one trace and one span; it carries no prompt, credentials, policy or
permission to run anything.

- A parent saved before the work is admitted joins a restarted worker to its
  original caller.
- A link records work shared by several callers without giving it two parents.
- Each physical HTTP retry has a span of its own, in the same logical series.

The implementation belongs to `agent/ext/`: it builds on the existing attempt
observer and the child journal's interfaces. The model, loop and runtime import
no trace storage. Tracing is opt-in and adds no message the model sees and no
HTTP header.

![Cold-worker parent restoration, physical retry siblings and linked shared work](../assets/cross-process-traces.svg)

[Open or save the full-size SVG](../assets/cross-process-traces.svg).

## Contracts

### Spans

- A span's start is saved before the work it traces begins. Its end, and its
  recovery, carry the span's revision, so a stale handle cannot write either.
- A span still open when its process exits stays active until the host recovers
  it and marks it interrupted. Recovery replays no work and settles nothing.
- Cancellation and a transport error are different outcomes. A `response` span
  means the transport completed, not that the usage was valid, the answer right
  or an effect done. A crash can leave both an active span and a budget
  reservation that was never settled.
- Wall-clock times from separate hosts do not put their spans in one order.
  Parent ids and links record relationships; they do not prove which process
  owned the work.

### Parents across a restart

- `remember(key)` saves the current parent before the work is admitted.
  Repeating the key keeps its first parent. Reopening the journal or reading it
  never starts a span, a child or a model request.
- The trace database and the child, request and budget databases commit in
  separate transactions, so a trace binding can be left without its work. That
  orphan is harmless.
- `admit_child` and `send_child` save the parent binding before the input is
  inserted, through the child journal's `before_admit` hook, which runs only for
  a new input. A traced duplicate of an input admitted without tracing never
  invents a parent for it.
- `activate_child` restores the binding, starts one activation span and pins the
  input it expects. Work admitted without a binding starts a root marked as such;
  a later input is never run in its place.

### Model attempts

- `observer` binds the parent and one logical series to each client call. Each
  physical attempt starts a new child span before the nested observers admit it.
- The attempt's request receipt id joins the trace to the request record and its
  accounting receipt. A shared client is never changed.
- A trace failure after the request was sent cannot skip the nested observer's
  accounting, nor turn an observer's exception into a transport retry.
- `TraceHook` puts the current ids in `Run.audit`. It creates no request spans,
  infers no cache hits, authenticates no peer, changes no model context and
  approves no tool.

### What a carrier may hold

- A carrier read from another process or a file is strict JSON of bounded size,
  with a version and nonzero hexadecimal trace and span ids. Unknown fields,
  duplicate keys and oversized input are refused, and there is no free-form
  baggage.
- Span attributes and events are bounded scalar metadata. Records the journal
  writes itself leave out prompt and exception text.

The carrier and SQLite format are cookbook contracts, not an OpenTelemetry/OTLP
exporter. No metrics, provider cache measurement or cross-host scheduler is implied.
The ids have the sizes of [W3C Trace Context](https://www.w3.org/TR/trace-context/),
a 32-digit hexadecimal trace id and a 16-digit span id, neither all zeros, but the
carrier is versioned JSON, not a `traceparent` string such as the `TRACEPARENT`
variable Claude Code gives its subprocesses. It has no trace flags and no
`tracestate`. A process that speaks Trace Context needs it rewritten as
`00-<trace_id>-<span_id>-01`; this module neither writes nor reads that form.


## Use it across a restart

```python
from agent.ext.long_running.tracing import TraceHook, TraceJournal

trace = TraceJournal("traces.sqlite", scope="support-workflow")
with trace.span("parent.run"):
    child = trace.admit_child(children, "ticket-42", "reader", "Read record 42")

# A new process reinstalls the matching ChildDefinition objects and clients.
# No live Python span or copied thread context is needed to restore this parent.
reopened = TraceJournal("traces.sqlite", scope="support-workflow")
record = reopened.activate_child(children, child["id"])
```

Use the wrappers for new admissions and follow-ups; direct `ChildJournal` calls
remain valid but have no stored trace parent. `activate_child` observes exactly
one invocation and returns the child record. A blocked invocation is
recorded as blocked, not successful execution. Cancelled, paused and failed
outcomes keep their distinct categories. Credentials, current capabilities,
approval and child recovery remain host configuration.

For chat, summaries and native decisions, compose the observer explicitly:

```python
observe = trace.observer("model.attempt", admit=requests.observer(
    "worker", protocol="chat-completions", target="configured route", policy_version="v1",
    admit=ledger.observer("worker")))
# Install observe as the configured client's on_attempt. No shared client is changed by a run.
```

Each physical attempt stores `series` and `attempt`; its `admitted` event stores
the nested request receipt id. That request record links the token receipt.
Without a request journal, the optional nested receipt may identify only a budget
reservation or be absent. Native `DecisionJournal` receipt/series links survive
this wrapper. A cached decision result sends no new request and creates no
physical-attempt span. Streaming exhaustion, incomplete streams and consumer
closure retain their transport outcome; response completion does not
assert valid usage. Trace events keep a completeness flag, never raw usage.

Install `TraceHook()` in the agent to copy the current host trace/span ids into
`Run.audit`. This audit stays on that run; the child journal's outcome schema does
not copy the entire audit. HTTP attempts are correlated through their durable
trace/request records. Preserve explicit `context=` and `contextvars` inheritance
for application identity and guards independently of trace identity.

Run the [always-offline example](../../examples/36_tracing.py):

```bash
uv run python -m examples.36_tracing
```

An assistant hands a train receipt to a reader in a fresh Python process, and a
carrier with it. A local server stands in for the model API and answers every
request with HTTP 503: the reader's client sends its request once more and gives
up, so July's report lacks the train's amount. The last lines open the trace
file and print the trace as a tree, each span under the one that started it,
with the state it ended in:

```text
July's report: hotel 310 EUR, train missing
assistant: ok
  reader: error
    request: error, HTTP 503
    request: error, HTTP 503
```

Here the carrier goes to the new process on its command line. A child admitted
through the child journal finds its parent in the saved binding instead.
[The tracing tests](../../tests/test_tracing.py) admit such a child in a process
that exits before another one runs it, tie its two attempts to their request and
budget records, and kill a worker, whose open spans recovery marks interrupted.
When the host may run that child's input again is for
[the child journal](children.md) to say. No live model, telemetry collector or
performance measurement is used.

| Interface | Contract |
| --- | --- |
| `TraceContext.parse(carrier)` / `context.carrier()` | Strict versioned UTF-8 JSON, at most 512 bytes, trace/span ids only. Treat external ids as untrusted correlation labels. |
| `TraceJournal(path, scope=..., max_events=32)` | Dedicated durable namespace; reopening with another scope fails. Connections are short-lived, with WAL and FULL synchronization. |
| `span(name, parent=..., links=..., attributes=...)` | Commit before entry; inherit the current parent unless explicitly `None`; always reset ambient context. Work exceptions remain primary if terminal tracing also fails. |
| `start(...)` | Return a revision-bound `Span` handle without changing ambient context. |
| `Span.event(kind, attributes)` | Append bounded scalar metadata; return false and flag truncation beyond the custom-event limit. |
| `Span.finish(state, attributes)` | Persist one terminal state; a stale or already finished handle cannot write again. |
| `remember(key, parent=...)` / `parent(key)` | Freeze/read the first traced admission intent; duplicate calls never replace it, and reading never dispatches work. |
| `admit_child` / `send_child` / `activate_child` | Compose public child APIs, preserve admission-time parentage and pin one expected input. |
| `observer(label, admit=..., parent=...)` | Bind call-time parent and a nested logical series; create a new span per physical attempt. |
| `get`, `spans`, `events` | Passive fresh records; trace filtering follows parentage, not cross-trace links. |
| `recover(id, revision, actor=..., reason=...)` | After stopping old work, mark only a current active span interrupted. No operation retry, cancellation or budget resolution. |

Custom metadata is limited to 16 scalar attributes and 4,096 encoded bytes;
string values have at most 256 characters. A span has at most eight links.
Its start and terminal events survive custom-event truncation. Automatic labels
and exception categories omit prompt, argument and exception-message content;
application-supplied attributes can still expose data. Protect the database.

The [tests](../../tests/test_tracing.py) terminate a real parent process before
cold child activation, correlate HTTP retries and native results, exercise
concurrent shared clients and trace-storage failures, and fence late writes after
recovery. A saved trace is evidence about observed relationships, not a complete
transcript of everything that happened before a hard process loss.

## Design evidence

Pi's pinned [Chord telemetry schema](https://github.com/earendil-works/pi/blob/51313540a462f5f865e277e4118a3fde76d12f1b/packages/chord/src/telemetry.ts)
distinguishes parent carriers, linked shared work and persisted job carriers. Its
[three-host example](https://github.com/earendil-works/pi/blob/51313540a462f5f865e277e4118a3fde76d12f1b/packages/chord/test/examples/62-telemetry/main.ts)
joins independently instrumented hosts into a trace. This extension teaches those
relationships using standard-library SQLite and real local subprocesses; it does
not claim the full Chord library or its product configuration.
