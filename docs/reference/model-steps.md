# Which saved model result belongs to this input?

A response log can retain an answer without knowing where an interrupted
workflow should use it. Matching prompt text is insufficient: two child inputs
can send the same request, and a request hook can hide their different histories.

[`ModelJournal`](../../agent/ext/model_steps.py) joins the actual child input,
runtime history point and request purpose to numbered physical response receipts.
The host stops the old invocation, reinstalls current configuration and explicitly
recovers its revision. A subsequent activation automatically finds a complete
result at the same history point. It does not require a host-selected response id.

The stable `journal_id` lets a composing job bind this exact store across reopen.
`known_response(step_id)` passively checks the logical attempt, physical receipt,
complete output, frozen request and declared target/policy before returning the
response record. It returns None for unknown work and grants no replay, tool or
accounting permission. [Background summary jobs](compaction-jobs.md) use it when
collecting an already-owned summary artifact.

[Open the recovery experiment](../../book/learn/model-steps.html), predict the
next action and inspect the actual logical/physical bindings at each boundary.

![Accepted input and saved-history identity, frozen requests, physical receipts and independent recovery owners](../assets/model-steps.svg)

[Open or save the full-size mechanism figure](../assets/model-steps.svg).

## Run the failure

```bash
uv run python -m examples.41_model_steps
```

```text
model requests: 2
tool effects: 1
history before recovery: user, assistant, tool
restored answer: Measured 42 samples.
history after recovery: user, assistant, tool, assistant
model steps: known, known
shared spent: 14
```

The example executes a real tool, commits its complete message batch, receives
the final model answer, then fails the logical-step write with a SQLite trigger.
After reopening, recovery associates the captured final answer with the current
history point. The earlier proposal and tool effect are not repeated. Replies
and usage are authored offline fixtures, not evidence of provider performance.

## Compose the owners

```python
from agent.ext.children import ChildDefinition, ChildJournal
from agent.ext.responses import ResponseJournal
from agent.ext.model_steps import ModelJournal

children = ChildJournal("children.sqlite", [ChildDefinition(
    "reader", "Inspect a report", agent, replay_safe=True)], parent="report")
responses = ResponseJournal("responses.sqlite", scope="report")
models = ModelJournal("models.sqlite", responses, scope="report", max_attempts=3)
child = children.admit("report-41", "reader", "Inspect the report")["id"]
result = models.activate_child(
    children, child, target="configured endpoint", policy_version="report-v1")
```

The child journal owns admission, definition versions, the conversation, tool
checkpoints, approval and outcome delivery. The response journal owns raw bodies
and SSE lines. The model journal owns logical steps and their physical bindings.
The configured client's existing request, budget and trace observers remain in
the admission chain. Shared clients are copied through `with_observer(bind)`;
one child never replaces another child's observer. Custom transports must
implement that public seam while retaining their own behavior.

The runtime supplies a public `ModelOrigin`: the actual Session, `generation`
or `summary`, a history snapshot, and optional actual-Run audit callback. Summary
workers receive a snapshot frozen by the session's owner. Origins never enter
provider parameters. `ChildJournal.activate(client_scope=...)` binds the proxy
to that exact Session and active child revision. Its scope ends when
`Agent.resume` returns or fails, before child outcome storage. An old proxy or
another Session cannot start a model call using that binding.

## Identity and dispatch

| Identity | What it distinguishes |
| --- | --- |
| Child-journal id, child id, accepted input id | Separate workflows, workers and follow-ups, even with identical wire prompts |
| Complete saved-history digest | The exact conversation point, including tool batches and typed runtime entries |
| Purpose and occurrence ordinal | Summary versus generation, and repeated requests at the same history point |
| Logical step id | One frozen request, declared target, policy version, replay consent and original attempt limit |
| Physical attempt id | Each actual admission, including HTTP retries; also the response receipt's explicit host label |

Before I/O permission can return, the logical intent and physical identity are
committed, response admission completes, and the physical response binding is
saved. Separate SQLite transactions leave recoverable gaps; they do not form a
distributed transaction. Explicit stopped-owner recovery repairs a missing link
only from its reserved physical label and matching request. Passive reads never
repair it. Reused results verify both the physical binding and logical pointer.

Replay checks the whole frozen request, declared route and policy version.
Object key order is immaterial; array order and JSON value types are significant.
A changed model, prompt, schema, streaming mode or parameter stops at the saved
point. Current hooks and context are rebuilt; the journal does not replace a
changed request with its historical body. Host target and policy labels are
assertions and must be updated when the real configuration changes.

An unresolved earlier step blocks **fresh dispatch** anywhere in that accepted
input, including an unfinished summary that current context control might
otherwise skip. Known results can still be read. This conservative gate prevents
silently abandoning unknown work; inspect and recover the recorded step first.

## Recover from evidence

After the old worker or invocation has stopped and been joined:

```python
member = children.get(child)
models.recover_child(children, child, member["input"]["revision"],
                     actor="host", reason="old process exited and was joined")
result = models.activate_child(
    children, child, target="configured endpoint", policy_version="report-v1")
```

`recover_child` reconciles the input's model steps before asking ChildJournal
to recover its activation. It does not dispatch. The child still requires its
original/current whole-activation replay consent, matching definition and
remaining attempts. Failed or paused children use the child's explicit retry
or approval APIs. Cancellation remains fenced.

| Durable evidence | Model-step result | Consequence on activation |
| --- | --- | --- |
| No physical admission, or admission failed before returning permission | `retry / not_started` | A first dispatch may start through current admission |
| Complete JSON or SSE `[DONE]` survives | `known` | Same-request output is reused without another model dispatch |
| Missing, partial or overflowed output after dispatch permission | `held` | No automatic repetition by default |
| Interrupted model call declared replay-safe originally and now | `retry / safe`, below the original/current physical cap | One resumed invocation may use the current configured client |
| Final conversation answer is already saved | Child `completed` | Collect the saved answer; unavailable old Run metrics remain unknown |

`replay_safe_models=True` is distinct from the child definition's whole-activation
consent and from replay-safe tools. Its intersection with the original model
declaration permits bounded automatic repetition of unknown model work. A trusted
host may instead call `models.retry(step_id, revision, actor=..., reason=...)`
after reconciliation, then separately retry the child. Every physical admission
counts against the original cap, including denied admissions. Reopening with a
larger limit cannot reset it. Old receipts remain intact.

A complete HTTP error is retained as an error. Normal termination can record
the final HTTP error as the logical outcome; recovery of an unfinished invocation
cannot assume an intermediate retry error was its final outcome. Transport-complete
JSON can still fail parsing or output validation. An explicit host retry can
discard its reuse while preserving the evidence and remaining attempt bound.

## Keep output, effects and spend separate

Known output does not grant current tool authority. Replayed proposals still
reach current guards and approval; existing tool checkpoints reuse committed
results and report `Interrupted` for unsafe attempts with no saved result.
Changed tool feedback creates a different history point for the next request.
External effects still need backend idempotency or reconciliation.

A model retry grant does not settle a lost token reservation. Current admission
can deny it until the budget's exact uncertain revision is reconciled. Reusing
known output creates no new budget admission; run-local usage still describes
that historical model result. Workflow physical spend belongs to the ledger,
not a sum of replayed Run usage. The model journal never fabricates zero cost.

## Scope and evidence

Paths, response-store scope and owner scope are pinned. Passive reads verify
logical request/history digests. Recovery verifies physical receipt bindings;
cached activation also checks its logical result pointer before reuse. Protect all files as conversation
history: they contain prompts, schemas, tool output and provider responses.
One coordinating host owns each child conversation; revision fences do not stop
an old socket or external effect. Recover only after stopping its owner.

This extension resumes durable child inputs through the ordinary runtime. A root
workflow can be expressed as a child input owned by its host. It does not restore
Python stacks, credentials, custom client objects, a cross-host scheduler,
background workers or every context-control decision. In particular, ephemeral
prefix-summary/fallback state in the default mode may reconstruct a different request after restart;
that mismatch holds instead of claiming the old result matches. Branch/input
journals and native decision results retain their separate contracts. Opt-in
[foreground context checkpoints](context-recovery.md) add saved prefixes,
summary fallback stages, windows and the accepted input's remaining generation
turns. Full scheduler reconstruction, arbitrary hook/background state,
migrations and cross-host ownership remain open work.

Pi Durable's pinned [conversation and recovery contract](https://github.com/earendil-works/pi/blob/51313540a462f5f865e277e4118a3fde76d12f1b/packages/durable/README.md)
uses durable conversations, model attempts, safe tools and bounded retries as
part of a broader task system. This extension adds the missing model-step
association to the cookbook's separate public journals; it does not claim
equivalence with that scheduler or move the broader source-registry pin.

[Model-step tests](../../tests/test_model_steps.py) cover actual HTTP retries,
admission gaps, changed requests, observer composition, parallel children and
unknown accounting. [Workflow tests](../../tests/test_model_workflow.py) terminate
real processes at intent, attempt, external effect, result, whole-batch and final
answer commits, then reopen through public APIs. The offline example additionally
fails actual model-step storage after the final response capture.

The [record generator](../../scripts/model_step_learning.py) executes public
offline journals for ten conditions and exports 26 checkpoints. The browser
selects those records; it executes no Python and invents no runtime state.
Opaque identities are aliased and variable local timing is omitted. The same
renderer produces the reference SVG and downloadable experiment figures.
