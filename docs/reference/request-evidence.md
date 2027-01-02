# Reconstructing model requests after restart

Which tools, system instructions and parameters did the model actually receive?
A conversation cannot answer that when request hooks selected a different route
or schema set. A digest identifies a payload only when the payload is also kept.

![Final request capture, separate retry attempts and independent accounting](../assets/request-evidence.svg)

[Open the full-size SVG](../assets/request-evidence.svg).

`RequestJournal` in [requests.py](../../agent/ext/recovery/requests.py) stores the final
JSON body at the client's `on_attempt` seam, after hooks and client defaults.
It preserves all JSON values, object/list order, schemas, parameters and opaque
replay fields. It stores its own encoding and digest; these are **not HTTP wire
bytes** or evidence of a provider cache hit. `reconstruct(id)` reads that body
without executing, recovering or resending anything.

## What must be recorded before dispatch?

```python
from agent import Agent, Client
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.recovery.requests import RequestJournal

journal = RequestJournal('requests.sqlite')
ledger = TokenLedger('tokens.sqlite', 'job-42', 50_000)
observe = journal.observer('parent+summaries', protocol='chat-completions',
    target='configured OpenRouter route', policy_version='read-only-v2',
    admit=ledger.observer('parent+summaries'))
agent = Agent(client=Client(on_attempt=observe))
```

The target, protocol, label and policy version are host declarations. They do
not attest a provider's serving build or prove which policy code was installed.
Authentication headers and connection configuration stay with the client;
reconstruction returns a body, not a credential-bearing HTTP request. Full prompts,
tool results and schemas are deliberately retained. Protect this opt-in database
like its source conversations; text in those fields can be sensitive.

Admission commits a `prepared` row before calling an optional accounting
`admit(body)` callback. Only after a second `active` commit may the observer
return permission to dispatch. An admission exception records `denied` and sends
nothing. Failure to save the request body also prevents dispatch.

`Client`, `ScriptedClient` and native `DecisionClient` bind a new series to each
logical call. Each physical retry gets its own id and sequence number within
that series. An identical later call starts a different series; the journal
never deduplicates model execution merely because bodies have the same hash.
Custom clients must implement the observer protocol explicitly; hidden requests
cannot be reconstructed by wrapping an unrelated high-level interface.

Run [the offline example](../../examples/33_request_evidence.py):

```bash
uv run python -m examples.33_request_evidence
```

```text
physical attempts: 2
retry series: 1
transport outcomes: error, response
reconstructed model: routed-model
selected tools: lookup
policy version: read-only-v2
shared spent: 80
```

A local server returns a fully accounted HTTP 503 and then a valid response.
The real retrying client captures the routed model, and the hook's read-only schema
and parameters. Usage is authored fixture data, not a price or live-quality result.

## Does a closed attempt mean a successful answer or a settled bill?

No. Three separate facts are recorded:

| Evidence | Meaning |
| --- | --- |
| `state` | Prepared, active, usage observed, closed, denied, not dispatched or uncertain |
| `outcome` | Full response received, stream completed, incomplete stream, or observed error |
| `usage`, `usage_state`, `observation_complete` | Bounded raw usage evidence and observation completeness; no billing validation |

`response` means the transport returned a full body. Typed-decision parsing,
structured-output validation or the application can still reject it. A normal
stream parser closes its iterator after `[DONE]`; that is complete transport.
Closing before `[DONE]` retains an incomplete observation and an interruption
outcome. No partial assistant transcript is written to this journal.

`http_status` is a status observed at the HTTP transport boundary when available.
`error_status` is the normalized API exception status; it may come from a provider
error inside an HTTP 200 body. These can differ. Scripted or custom dispatches
with no HTTP evidence leave `http_status` unknown. Error class names are recorded;
exception messages and provider response text are not copied into metadata.
An observer failure can itself stop stream consumption; an error outcome is
an observed failure, not proof that the provider's HTTP service failed.

The journal stores raw usage, including negative or contradictory values when
they fit finite JSON. It does not turn them into a charge. An accounting receipt
such as `TokenLedger` independently validates counts and retains uncertainty.
Invalid or oversized usage has an explicit encoding state. Streaming history
retains at most `max_observations` raw reports and marks truncation; the latest
observation is also kept. An unavailable latest report does not erase earlier
entries. This bounded history is not a replacement for an accounting ledger.

`max_body_bytes` defaults to 2,000,000, `max_usage_bytes` to 16,000 and
`max_observations` to 32. Body limits reject admission before I/O. Usage limits
retain an explicit missing/invalid/oversize/truncated indication rather than
pretending that omitted evidence is complete. A complete observation with no
usage still has unknown cost.

## What if one journal fails after the provider responded?

Request evidence and token accounting use separate transactions. Every usage
observation is offered to both receipts even if one write fails. Known transport
outcome is then offered independently, and the first callback failure propagates.
An accounting disk failure therefore cannot suppress a healthy request journal's
known HTTP response or stream ending. A request-evidence failure cannot suppress
the usage an otherwise healthy ledger records.

Observer failures never trigger an automatic HTTP retry, even when they raise
`APIConnectionError` or `APIStatusError`. Only the physical dispatch/open sits
inside the retry catch. This prevents a recording failure after HTTP 200 from
causing a second paid generation. The exception is propagated unchanged; no
extra state is attached to it.

Cross-journal admission is also not atomic. If accounting starts but the request
journal's active commit fails, the transport sends nothing; the accounting
receipt can still be active. Reconcile that receipt separately with host evidence.
The request journal never releases another component's reservation automatically.

## What does recovery prove?

`attempts()` and `get(id)` return durable records; `reconstruct(id)` verifies the
stored digest and returns a fresh JSON body. `observations(id)` and `events(id)`
read evidence without dispatch. Loading an existing journal executes nothing.

After stopping the old owner, call
`recover(id, revision, actor=..., reason=...)`. A `prepared` callback had not
returned permission to dispatch, so it becomes `not_dispatched`. An `active`
or `observed` receipt becomes `uncertain`: its interrupted tail cannot establish
free execution or safe replay. Recovery advances the revision, rejecting late
writes from an old receipt. It does not cancel the remote operation, replay the
body, reauthorize tools or settle a linked budget receipt.

The digest detects a changed stored body; it is not a signature against someone
who can rewrite the database and digest together. File ownership remains the
trust boundary. Duplicate JSON keys and nonfinite numbers are refused on read.

## Scope and verification

The pinned [DSH architecture](https://github.com/deepseek-ai/deepseek-harness/blob/8bd073392eef6f54e921a093b95076248eb08cbb/docs/architecture.md)
documents reconstructable request facts and durable settled attempts separately
from process-local progress. This cookbook uses an explicit transport observer;
it does not reproduce DSH's event log, projections or compact response streams.

[Tests](../../tests/test_request_journal.py) compare reconstructed bodies with a
real local HTTP server after request hooks and client streaming defaults, cover
all three native decision formats, and exercise retry identity, normal parser
close, dropped streams, independent callback failures, bounded observations,
tampered storage, parallel calls and real process death at receipt boundaries.
The older client, retry, budget, native-decision and layering checks remain gates.

This records payload and attempt evidence. It does not automatically restore a
workflow, prove policy implementation identity, recover credentials, persist
response transcripts, reconstruct a tokenizer's internal prompt, attest serving
builds, infer cache hits or make external effects exactly-once. Current runtime
context, authorization and reconciliation remain host responsibilities.

For generative output, compose the separate outermost
[response journal](response-records.md). It adds opt-in raw response capture and
exact-request offline replay; this request journal retains its existing
content-free accounting and transport responsibilities.
