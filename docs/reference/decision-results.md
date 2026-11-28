# The decision arrived. What survives a restart?

`DecisionJournal` separates a durable decision job from each native request
attempt. It saves the complete response before usage observers, semantic
validation and post-I/O cancellation. A saved answer, probability distribution
or refusal can be validated and recovered without another provider request.
A running attempt without a saved response remains uncertain unless both
original and current host policy permit bounded replay.

![Native request, raw-response commit, independent accounting and typed result recovery](../assets/decision-results.svg)

[Open or save the full-size SVG](../assets/decision-results.svg).

The journal lives in `agent/ext/`; the native model client only exposes response
capture and per-call observation hooks. It imports no storage or workflow code.
Read [the journal](../../agent/ext/decisions/decision_journal.py),
[native client](../../agent/model/decisions.py) and
[capture/observation seam](../../agent/model/attempts.py) beside the example.
The client remains text-only Jev, pplx or OpenAI and sends no unsupported
idempotency field. A local request id deduplicates local admission; it is not a
provider-side exactly-once guarantee.

## Persist the boundary, not an action grant

1. Admit one request id, named/versioned definition, original question taxonomy,
   requested provider/model, endpoint fingerprint and native request body. A
   repeated identical admission returns the original job. Changed work under
   the same request id is rejected.
2. Claim a queued job at a new revision and append a numbered attempt before
   dispatch. Reopening or reading records never starts work. Original/current
   replay consent and the original/current attempt limits are rechecked.
3. Bind the configured attempt observer without mutating a shared client.
   Record its optional receipt/series identity so request and budget evidence
   can be reconciled separately. Failed admission sends nothing.
4. Capture an immutable, bounded native response and hash before other
   callbacks. Accounting and transport callbacks still run if capture fails;
   the first failure propagates and never triggers an automatic model retry.
   Capture applies to a complete body returned by the transport. HTTP failures
   retain usage, error type and status through observation; their error bodies
   are not promoted into decision results.
5. Validate the whole response before publishing a reusable result. The
   original native JSON preserves predicate boolean keys, ordinal indices,
   confidence, refusal, provider model name and unknown usage without lossy
   serialization of Python dictionaries.
6. Recover a saved response after stopping its owner, or explicitly reconcile
   unknown effects before retry. Late old responses remain attempt evidence;
   they cannot complete a newer attempt or reopen cancellation.

The application applies its current routing policy and tool approval after
reading a result. A completed decision is neither proof of a correct label nor
authority to execute a workflow. The provider-reported model remains a name,
not serving-build attestation. Missing usage remains unknown.

## Definitions and recovery

```python
from agent.ext.decisions.decision_journal import DecisionDefinition, DecisionJournal

# client is a configured DecisionClient; questions contains host-owned Question objects.
definition = DecisionDefinition("support", client, tuple(questions), version=1)
journal = DecisionJournal("decisions.sqlite", [definition], scope="support-workflow")
job = journal.submit("ticket-42", "support", "The invoice was charged twice.")
result = journal.run(job["id"])
# Reopening can return this saved compatible result without another POST.
```

Run [the complete always-offline example](../../examples/35_decision_results.py):

```bash
uv run python -m examples.35_decision_results
```

It serves authored responses through a real local HTTP endpoint for all three
native protocols. Reopening reuses each result. An observation failure after
capture is recovered without another HTTP request; a refusal with missing usage
stays review/unknown. No provider is contacted and no live quality is measured.

| Interface | Contract |
| --- | --- |
| `DecisionDefinition(name, client, questions, version=1, replay_safe=False)` | Host-installed client and closed taxonomy; fingerprint binds provider/model, endpoint hash and question order/content. Credentials and callbacks remain process-local. |
| `DecisionJournal(path, definitions, scope=..., max_attempts=3, ...)` | One persistent scope; original job limits cannot be widened by reopening with larger defaults. |
| `submit(request_id, definition, state)` | Deduplicate immutable text/declaration; changed input, definition or installed taxonomy under the same id raises ValueError. |
| `run(id, cancel=...)` | Return a compatible cached result or perform one queued attempt; active/failed/uncertain/cancelled work does not restart implicitly. |
| `get`, `jobs`, `attempts`, `events` | Read frozen requests, capture hashes, raw responses, accounting links and host provenance; no dispatch. |
| `result(id)` | Passive fresh typed read of a published historical artifact, including after admission cancellation. |
| `evidence(id, attempt_id)` | Passive validation of one attempt's raw response under its original taxonomy; no result publication or accounting resolution. |
| `recover(id, revision, actor=..., reason=...)` | After stopping old work, validate a saved response or permit bounded originally/currently safe replay; no request is sent. |
| `retry(id, revision, actor=..., reason=...)` | Grant one reconciled retry without altering the original request, clearing cancellation or resetting the counter. |
| `cancel(id, actor=..., reason=...)` | Persist closure and signal local cooperative cancellation; late capture remains evidence for its original attempt. |

The host reinstalls `DecisionDefinition` objects on reopen. Their version and
provider/model/endpoint/question fingerprint must match before `run` can use
the job. Historical evidence remains readable under its stored taxonomy even
when the installed definition is unavailable. The journal does not serialize
the client's configured API key or authentication headers. Prompt, taxonomy and
response content remain sensitive application data.

`run` returns a stored result for a completed compatible job, or performs one
queued attempt. A failed/active/uncertain/cancelled job is never silently
restarted. `recover` requires the current job revision and a host actor/reason
after the old invocation stops. It validates a saved response, or permits
original-and-currently safe replay below the attempt limit. `retry` is a
separate trusted grant for one reconciled attempt and cannot reset its counter.

Cancellation fences result publication and signals local cooperative
cancellation. A blocked socket may still return and its response is retained.
Cancellation is not cleared by recovery or retry. Passive result/evidence
reads preserve the distinction between a known response and runnable work.
Both cached and new activation returns recheck the persistent closure and
published result identity; cancellation from another journal instance cannot
be bypassed through a passive cached read.

For a durable task phase, keep the decision job id in its JSON state and call
`run` with that id. If the decision commits but the phase checkpoint is lost,
explicit phase recovery can reuse the saved result. The task's replay policy
and the decision's replay policy remain independent; an active decision without
evidence still blocks instead of paying again. Persist a reference to the
artifact rather than serializing typed probability dictionaries into phase JSON.

## Transactions and limits

Job ownership, attempt records and raw response capture use one SQLite file;
external HTTP, request evidence and token reservations do not share that
transaction. A response saved before a process exits can coexist with an
unsettled token receipt. Recovery of this journal never releases or resolves
someone else's reservation. Configure every participating client with its
intended allowance scope and reconcile that scope explicitly.

One coordinating host owns recovery and must stop/join an old invocation first.
Revisions fence result publication, not a socket, another process or a remote
effect. Limits bound attempts and stored request/response sizes; oversized or
invalid responses cannot become valid decisions. Full prompts and responses
can be sensitive: protect the database like conversation storage. Streaming,
multimodal input, provider-side result retrieval and external effect execution
remain separate capabilities.

The [offline tests](../../tests/test_decision_journal.py) kill real client
processes during HTTP and after capture/publication, exercise late old responses
and definition changes, and retain known accounting when the capture database
is unavailable. Cancellation while waiting for the publication lock and failure
of an admission receipt's record callback cannot bypass the final fence or skip
its independent outcome notification.
