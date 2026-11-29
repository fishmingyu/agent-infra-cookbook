# The worker restarted. Can we still find its parent?

`TraceJournal` records host work as durable spans. A small carrier identifies one
trace and one span; it carries no prompt, credentials, policy or execution grant.
Explicit parentage joins a restarted worker to its original caller. Links record
shared work without assigning it two parents. Physical HTTP retries have distinct
spans in the same logical series.

The implementation belongs to `agent/ext/`: it composes the existing attempt
observer and child-journal interfaces. The model, loop and runtime import no trace
storage. Tracing is opt-in and writes no model-visible messages or HTTP headers.

![Cold-worker parent restoration, physical retry siblings and linked shared work](../assets/cross-process-traces.svg)

[Open or save the full-size SVG](../assets/cross-process-traces.svg).

## Contracts

- A span start commits before the traced operation. End and recovery are revision
  fenced. An unfinished span after a process exits remains active until explicit
  host recovery marks it interrupted; this never replays or reconciles work.
- `remember(key)` freezes the current parent carrier before durable admission.
  Repeating the key retains its original parent. Reopening or reading never
  starts a span, child or model request. Trace and child/request/budget databases
  have separate transactions; an orphan trace binding is possible and harmless.
- `admit_child` and `send_child` persist a namespaced parent binding before input
  insertion, through the public child API's new-input-only `before_admit` hook.
  A later traced duplicate never invents a parent for an untraced historical input.
  `activate_child` restores that binding, starts
  one activation span and pins the expected input. Existing work admitted without
  a binding starts a clearly marked root; a later input is never substituted.
- `observer` binds parentage and one logical series per client invocation. Each
  physical attempt starts a fresh child span before nested admission. Its
  request receipt id joins the trace to request evidence and its accounting
  receipt. Shared clients are never mutated. Trace failure after I/O cannot
  skip delegate accounting or turn an observer exception into a transport retry.
- `TraceHook` puts current ids in `Run.audit`. It does not create request spans,
  infer cache hits, authenticate a peer, change model context or approve tools.
- Carriers entering from a process or file are bounded strict JSON with a version
  and nonzero hexadecimal trace/span ids. Unknown fields, duplicates and oversized
  input are rejected. There is no arbitrary baggage. Span attributes/events are
  bounded scalar metadata. Automatic records omit prompt and exception text.
- Cancellation and a transport error are distinct outcomes. A response span means
  transport completion, not valid usage, a correct answer or successful effects.
  A crash can leave both an active span and an unsettled budget reservation.
- Wall-clock timestamps from separate hosts do not establish a global order.
  Parent ids and links express relationships; they do not prove execution ownership.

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

It admits a child before launching a fresh Python process. A real local HTTP 503
and response produce two sibling attempts with exact request/budget links. Two
requesters are also linked to a separate shared-work root. It ends by printing
the parent's trace, each span with its parent and final state. All replies are
authored; no live model, telemetry collector or performance measurement is used.
The fresh process stands for a worker that starts again; a killed worker and the
recovery that marks its spans interrupted are in
[the tracing tests](../../tests/test_tracing.py).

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
