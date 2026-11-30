# Why did restart choose a different summary request?

Response capture keeps what a model returned, and [model steps](model-steps.md)
tie that result to the input that was accepted. A restart in a new process also
needs the decisions the runtime made to build the request: the last request a
summary prefix may reuse, the window estimates, which summaries it gave up on as
unhelpful, and how far it had got in falling back from the prefix form to the
transcript.

This feature adds opt-in foreground checkpoints of those decisions to
ModelJournal: the run takes them itself, where a [background summary
driver](automatic-durable-summaries.md) keeps its own. Turn it on before an
input's first activation: a prefix lost in a crash cannot be rebuilt by turning
the feature on afterwards. The configuration, the declared route and policy, and the history the checkpoint
descends from are checked before anything is restored.

The figure separates the step that admits a model request together with its
checkpoint from response capture, the complete history and the allowance.

![Frozen runtime cursor, logical model points and independent durable stores](../assets/context-recovery.svg)

[Open or save the full-size mechanism figure](../assets/context-recovery.svg).

## Run the failure

```bash
uv run python -m examples.42_context_recovery
```

```text
model dispatches: 6
prefix dispatches: 1
transcript dispatches: 1
page reads: a, b, c
resumed summary usage: 15
resumed generation usage: 20010
shared spent: 66065
answer: All three pages checked.
```

Three real fixture reads trigger a prefix refusal followed by a transcript
summary. A SQLite trigger fails the transcript's logical-step write after its
complete output was captured. Reopening continues at summary occurrence two,
uses the known transcript and sends only the final generation. Replies and
usage are authored fixtures, not live model or billing measurements.

## Connect the checkpoint

```python
models = ModelJournal("models.sqlite", responses, scope="report", runtime_control=True)
child = children.admit("read-report", "reader", "Read pages a, b and c")["id"]
result = models.activate_child(children, child, target="configured endpoint", policy_version="report-v1")

# After the previous invocation has stopped and been joined:
member = children.get(child)
models.recover_child(children, child, member["input"]["revision"],
                     actor="host", reason="previous process exited")
result = models.activate_child(children, child, target="configured endpoint", policy_version="report-v1")
```

The mode intent commits before first activation. A previous ordinary child
activation cannot opt in later, including a failure that might have dispatched
a model without leaving a response. Existing model steps, a pending tool intent
or a published current-input assistant are additional evidence against late
capture. A controlled owner that died before the runtime bound its first
checkpoint can continue from its earlier mode intent.

The first mode intent marks the model database as version two. New code
continues to read ordinary version-one inputs; older model-journal binaries
refuse a version-two store on opening. Stop old owners before upgrading.
Captured mode cannot be disabled for that input, and frozen configuration,
route, policy or history changes require reconciliation instead of silent reuse.

## Control state

- Preserve selected tool-definition size, model windows, last reported context
  size/model, last source view and frozen eligible request prefix, checked
  window/size and windows where a summary stopped helping. A check can hold a size
  without a window: the agent's own model may list none while a hook
  [routes](sessions.md#model-limits) the request to one that does.
- A cold owner reads each saved model's limits again and refuses a window that
  changed, or that it can no longer read. Input and output limits are not saved, so
  a new one applies from then on.
- A summary for what hooks added that is not kept leaves the request as it was built,
  at the window of its view, whichever window the route asked the summary for.
- Preserve what [sizes a request](sessions.md#compaction-trigger) in `sizing`: the
  per-model ratios, a window a refusal stated, what hooks added to the last request,
  that request's estimate and the tokens reported for it. A cold owner takes the
  record's last response into the session's context report before its first check,
  so a Session that keeps its report only as long as the object, as a subclass that
  does not override the report methods does, still sizes from reported tokens. A record saved before `sizing` existed loads with the
  defaults and estimates until its next report.
- Record a summary's frozen history, plan, prefix, operation and fallback stage
  before dispatch. Restore the occurrence cursor for that exact model step.
  A known prefix rejection followed by an interrupted transcript does not pay
  for the prefix again.
- Preserve the accepted input's logical generation-turn budget. A prepared
  request or pending summary continues its current turn; a published assistant
  ends it. Recovered tools finish before the next turn starts. The existing
  one-off context-overflow resend remains within that same turn, while summaries
  and physical HTTP retries retain their independent attempt/accounting records.
  Its consumed state survives restart: a second overflow cannot grant another
  compaction/resend. A failed resumed overflow summary retains the original
  provider status, body and readable message as its diagnostic cause.
- Finish an already prepared generation before selecting new steering or
  draining the inbox. Those inputs remain queued for the next eligible boundary.
  Existing pending tool checkpoints still recover first.
- Rebuild a restored last request with the current request hooks and current
  run context before a new summary resends it. The run context itself is never
  serialized. When it builds differently, the summary uses its transcript form
  instead of reusing old policy; a hook may read state that the tool batch after
  that request changed, so the difference does not stop the run. Incompatible
  configuration still holds.
- Continue a frozen summary's prefix as recorded once its model step is
  admitted. That step fixes the request body at its occurrence, so restart
  reuses a known reply or sends the same body, also under a run context that
  changed since; route, policy version, window and history are checked as for
  any other step. A prefix saved before its step was admitted has not been sent:
  restart rebuilds its last request with the current hooks and run context, as
  for a new summary, and uses the transcript form when it builds differently.
- Save received model metadata before tool dispatch, and save the history
  boundary after a complete batch commits. A gap between the two journals
  recovers from the stored conversation plus the model receipt.
- Keep physical spend in the ledger and current-invocation metrics on the
  invocation's Run. Restored size estimates and historical prefix metadata are control data;
  they are not fabricated new usage or new budget reservations.

The runtime checks a prepared request's complete current body **before** recheck
can compact history or start a new model point. A changed system prompt, selected
tool, model, parameter or streaming mode cannot abandon the frozen response by
first moving to a different history point. A restored last request is separately
rebuilt with current hooks before a summary prefix built from it is first sent.

Later notices and complete batches can extend a frozen summary; its marker
retains them through `keep` and `added`. A newer compaction marker supersedes the
old pending summary. Its stale result is not published over the newer boundary.

`models.controls(children, child)` reads digest- and shape-checked snapshots.
It does not restore cursors, reconcile history, dispatch or settle usage. Restore
also checks model positions and the logical turn against the complete
assistant publications in history, then gives the new Loop its remaining turn allowance.
`Run.audit` records the restored logical position and remaining allowance;
`Run.turns`, `usage` and `compaction_usage` describe this invocation's consumed results.
An unknown ledger reservation remains the ledger's responsibility.

Child activations accept request-time steering through `inputs`. A new question
after their final answer uses `children.send` and its own accepted input; the
idle selector remains unconsumed. This keeps the conversation answer, activation
outcome and reply destination attached to the same input.

Ordinary clients and non-checkpointed sessions keep their existing behavior.
A root can be expressed as a host-owned child input. The optional
[automatic summary driver](automatic-durable-summaries.md) adds version-two
control state: its frozen driver configuration, source/job handle and
reports-consumed flag commit before background dispatch and source publication.
The source receipt can close a lost foreground checkpoint only for that owned
artifact, after any prepared request or tool batch has finished. Original
version-one foreground states retain their meaning. Arbitrary Python hook
state, execution stacks, environment restoration and cross-host scheduling
retain separate ownership contracts; this checkpoint does not recreate them.

`max_control_bytes` bounds each complete snapshot envelope and its configuration.
Control capture adds SQLite commits at explicit boundaries. Restore reads the
latest snapshot and the necessary original dispatch point rather than decoding
every old snapshot; passive inspection can request the full history. Retention
and compaction of this diagnostic log need a separate crash-window contract.

[Recovery tests](../../tests/test_context_recovery.py) cover real SQLite failures,
current policy, fresh notices, newer markers, partial stream metadata, late mode
changes, frozen physical limits and cumulative turn exhaustion.
[Process tests](../../tests/test_control_process.py) terminate real workers before
binding, inside atomic model/control admission, after metadata and at tool,
history, prefix and transcript boundaries. Unsafe missing tool results remain
`Interrupted` evidence instead of a fabricated successful task.

## Storage decisions from the latest Pi review

The scoped review at
[`55d3fda`](https://github.com/earendil-works/pi/tree/55d3fda7a434e768268796c5b5dced74189c6adf/packages/durable/src/storage/sqlite)
read the batch commit path, row encoding, SQL builders and its contract tests.
It is seven commits beyond the previously observed `707888e`; the broader
registry pin remains unchanged because this is a storage-specific review.

[`SqliteStorage.commit`](https://github.com/earendil-works/pi/blob/55d3fda7a434e768268796c5b5dced74189c6adf/packages/durable/src/storage/sqlite/storage.ts)
reads the needed check state in a few statements, checks batches in order in
memory and accumulates writes per table. Each accepted batch advances the state
seen by the next. A semantic refusal ends the accepted prefix; a database failure
rejects the call and rolls back what the transaction can roll back. Receipts are
delivered after COMMIT returns. Copies flush preceding writes before reading
their source, so the few-statements claim has an explicit fork exception.

The [statement builder](https://github.com/earendil-works/pi/blob/55d3fda7a434e768268796c5b5dced74189c6adf/packages/durable/src/storage/sqlite/statements.ts)
uses one JSON-array parameter for smaller rows and bounded multi-row VALUES for
large text. Its tests compare randomized grouped calls with a memory reference
and individually committed batches, check refusal prefixes and index use, and
count SQL statements. Those are upstream assertions; this review did not run
that TypeScript suite or benchmark the cookbook.

The transferable rule is to preserve sequential checks, atomic publication and
storage-failure semantics when changing commit granularity. Our local control
snapshots and model-step association use one SQLite transaction where they share
a store. Conversation, tool effects, response capture and accounting retain
their explicit cross-journal recovery boundaries. Per-line response durability
still has its own I/O cost; a faster group commit is not evidence that those
independent effects became one transaction.
