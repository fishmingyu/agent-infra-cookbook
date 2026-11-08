# The answer arrived. What survived?

A model request, a captured response, a saved conversation and a settled token
reservation are different records. A process may lose any later write after
receiving an answer. Sending the same request again can spend tokens twice.

[Open the response experiment](../../book/learn/response-records.html), predict
the recovery action, then inspect the exact request and raw output.

![Capture before parsing, independent publication and accounting](../assets/response-records.svg)

[Open or save the full-size SVG](../assets/response-records.svg).

## Capture before parsing or delivery

[`ResponseJournal`](../../agent/ext/responses.py) is an opt-in outermost attempt
observer for Chat Completions. It commits the request before returning dispatch
permission, captures the entire decoded JSON body before output parsing, and
commits each decoded SSE line before handing it to the consumer. Unknown JSON
fields, reasoning data, refusals, fragmented tool arguments, comments and SSE
metadata remain available in the original captured text.

Each physical retry has a distinct receipt and an ordinal within one logical
request series. The journal retains complete HTTP error bodies as errors.
Short/error excerpts explicitly retain their incomplete status. A streaming
endpoint returning JSON or HTML instead of SSE is captured before rejection;
offline replay preserves the same provider error or content-type failure.

Lines retain order and local monotonic elapsed time, rather than socket bytes,
original newline encodings or server token timestamps. Line hashes include the
sequence, time and text; reads verify the complete chain and extent. JSON bodies
and requests have their own digests. File ownership is the trust boundary: these
hashes cannot resist someone rewriting both the evidence and its hashes.

The stable public `journal_id` identifies this store across reopen. A composing
job can reject an unrelated replacement at the same path. It does not certify
that independently restored component archives represent the same point in
time; preserve their association and use a consistent backup procedure.

The transport remains in `agent/model/`. Its receipt may implement
`response(raw, error_status=None, complete=True, content_type=None)` and `line(raw)`.
Existing accounting-only observers receive no model output. Capture and usage
notification are both attempted for received data, preserving the first callback
failure. A capture failure is not a retryable transport failure. Stream closure
still releases the connection and offers both accounting and terminal metadata.

## Compose observers deliberately

```python
from agent import Client
from agent.ext.budget import TokenLedger
from agent.ext.requests import RequestJournal
from agent.ext.responses import ResponseJournal

responses = ResponseJournal("responses.sqlite", scope="report")
requests = RequestJournal("requests.sqlite")
allowance = TokenLedger("tokens.sqlite", "report", 20_000)
request_observer = requests.observer(
    "parent", protocol="chat-completions", target="configured endpoint",
    policy_version="report-v1", admit=allowance.observer("parent"))
client = Client(on_attempt=responses.observer(
    "parent", target="configured endpoint", policy_version="report-v1",
    admit=request_observer))
```

Response capture is outermost; unrelated wrappers need not forward output
callbacks. `delegate_id` links the immediately nested receipt. Each journal uses
its own transaction. A denied admission prevents I/O. A failure between nested
admission and activation can leave a token reservation requiring its own
reconciliation, even when this response receipt proves no dispatch permission
was returned. The journal never resolves another observer's reservation.

Protect this database as full conversation history: it includes prompts, tool
schemas/results and provider output. The callback receives no authorization
headers or client credentials. Host-provided labels and policy versions remain
assertions, not provider attestations. Native decision persistence uses the separate [decision journal](decision-results.md);
this journal accepts generative Chat Completions bodies.

## Decide from the evidence

| Observed boundary | What is known | Host action |
| --- | --- | --- |
| Prepared admission | No dispatch permission returned | Stop the owner; recover its exact revision as `not_dispatched`; reconcile delegates separately |
| Active receipt with missing/partial output | A remote operation may have run | Stop the owner; explicit recovery stays `uncertain`; no automatic model retry |
| Full JSON or logical SSE `[DONE]`, unfinished receipt | Complete output survives; owner may still be active | Stop/join the owner, then recover the exact revision |
| Complete closed/recovered capture | Historical output is available | Select it explicitly and require the same request |
| Complete HTTP error body | An error response is available | Inspect/replay that error; do not treat it as a successful assistant answer |
| Overflowed capture | The configured storage bound was exceeded | Retain explicit overflow; refuse complete-output replay |

`get()`, `attempts()` and `events()` are passive. They do not recover, replay,
start a model call or settle accounting. An unfinished owner must be stopped
before `recover(id, revision, actor=..., reason=...)`. Recovery increments the
revision and fences late writes from the old receipt. It cannot kill a socket,
prove an external effect absent or settle unknown token spend.

SSE completeness means the logical `[DONE]` boundary; the normal parser may
close the HTTP connection there. A chunk refusing the request for its size counts
too: the reader stops at it, a replay refuses alike, and the same body sent at once
is complete. Any other error chunk stays incomplete, so its outcome is for the host
to recover. A missing terminator never becomes a complete
tool-call batch. Captured output can be transport-complete and still fail JSON,
tool-call, refusal or application validation when parsed.

## Resume without a new model request

```bash
uv run python -m examples.40_response_records
```

The example triggers a real SQLite failure while saving the assistant message.
The original user entry survives, the full response is already captured, and
the original invocation has ended. After removing the teaching failure:

```python
from agent import Agent

record = responses.attempts()[-1]       # host selects the relevant attempt
replay = responses.replay_client([record["id"]])
restored = Agent(client=replay, model=record["request"]["model"], compact_at=None)
result = restored.resume(session)      # continue the existing unanswered input
```

Reinstall the original model options, system prompt, tool schemas and request
hooks as needed. Replay compares the complete JSON request, including list
order and JSON value types. Object key order is immaterial. A changed prompt,
schema, model, parameter or streaming mode is refused without consuming the
entry. HTTP streaming defaults come from the same public `chat_body` function
used by the HTTP client and observed scripted client.

`ReplayClient` consumes a finite host-selected sequence. It has no network or
accounting fallback and reports no context-window estimate. Reinstall explicit
context control when needed. Reusing a known answer does not settle its earlier
reservation; run-local usage still describes the recovered model result.

Replayed calls pass the current runtime's tool guards and approval checks.
Different tool feedback changes the next request and prevents reuse of an
unrelated historical answer. Model replay alone does not make tool effects
exactly-once: compose the existing durable tool journal when effects may already
have happened. The host must correlate the selected attempts with the actual
session and its original unanswered request. There is no automatic workflow,
branch, environment, credential or Python-stack restoration.

For automatic association within a durable child input, compose the
[model-step journal](model-steps.md). It binds the actual Session, saved-history
point and request purpose before admission, retains physical receipt identities,
and reuses complete output after explicit stopped-owner recovery. It still holds
unknown work and leaves token settlement and tool checkpoints with their owners.

## Limits and evidence

`max_body_bytes`, `max_response_bytes` and `max_lines` bound new storage. An
overflow is explicit and never silently promoted to full output. Per-line WAL
commits use SQLite `synchronous=FULL`; this deliberately adds I/O latency and
does not establish a serving-performance improvement. Large production logs
need their own batching/retention policy and its crash-window contract.

The scoped upstream review read DSH's
[architecture](https://github.com/deepseek-ai/deepseek-harness/blob/fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159/docs/architecture.md)
and [conversation assembly](https://github.com/deepseek-ai/deepseek-harness/blob/fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159/docs/subsystems/conversation.md).
DSH distinguishes process-local live chunks from durable settled message/attempt
streams and uses stable event identities for historical projection. Its
documented hard-loss window before settlement is distinct from this cookbook's
per-line commit policy. This change does not reproduce its compact stream
encoding, UI projection system or full workflow restoration. Broader source
registry pins remain unchanged.

[Tests](../../tests/test_response_journal.py) use local HTTP, real subprocess
death, failed SQLite writes, independent observer errors, current tool guards,
parallel calls and tamper detection. The nine-condition browser experiment is
generated by [public offline APIs](../../scripts/response_learning.py). Replies
and explanatory captions are authored; variable times and opaque identities are
projected out. It measures no live model quality, billing or provider latency.
