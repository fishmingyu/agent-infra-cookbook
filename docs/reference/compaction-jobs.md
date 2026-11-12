# Can a background summary survive without its Future?

A durable summary job freezes the source conversation, compaction plan, window,
model and its prepared prefix/transcript requests before dispatch. A worker receives
that snapshot, never the live Session. Its model result belongs to its own
durable child input and response receipt. The task phase records which fallback
stage remains; restarting cannot spend another prefix request merely because a
Python Future disappeared.

The extension composes PhaseScheduler, DurableTasks, ChildJournal and
ModelJournal. It supplies independently scheduled summary jobs and explicit
coordinator publication. The existing `Agent.compact_while_running` integration
remains a separate adapter until it can preserve the same source and result
ownership contracts. No execution stack or run context is serialized.

## Freeze, run, publish

![Frozen summary jobs, independent paid output and the source/task commit gap](../assets/compaction-jobs.svg)

[Open or save the full-size mechanism figure](../assets/compaction-jobs.svg).

```bash
uv run python -m examples.44_compaction_jobs
```

The authored offline example runs a foreground `Agent.resume` while a real
background prefix request waits. It then refuses the prefix and summarizes its
frozen transcript. An actual SQLite failure loses the final task checkpoint
after the source marker commits. Recovery leaves one marker, retains two later
entries, and makes three total physical requests: prefix, foreground, transcript.
Summary children report 14 fixture tokens, the foreground Run reports 7, and
the shared ledger records 21. This demonstrates ownership and recovery rather
than live cache savings, latency or model quality.

```python
from agent.ext.compaction_jobs import CompactionJobs

with CompactionJobs("summary-jobs", current_client_factory,
                    scope="experiment", target="configured provider",
                    policy_version="summary-v1") as jobs:
    job = jobs.prepare("summary-41", source, model="configured-model", window=32000)
    if job is not None:
        jobs.poll()                 # summary workers; no source publication
        # The host can run foreground turns on source here.
        jobs.wait(10)               # current local invocations only
        jobs.apply("summary-41", source)  # source's coordinating thread
```

`current_client_factory(spec, stage)` supplies the current model client with
its existing admission observers. `prepare` and `get` never configure that
client. `prefix_body`, if supplied, is the complete already-prepared summary
request, including the final instruction and explicit output cap. Its caller
establishes prefix eligibility. With `prepare`, an oversized prefix selects the
transcript without dispatching the prefix. `prepare_frozen` keeps the prefix as
given: the runtime judged its cap from reported tokens, which an estimate here
lacks. Planning uses the existing estimates rather than a provider tokenizer,
scaled by `ratio`, the caller's reported tokens per estimated token. A ratio other
than 1 is frozen with the job, since checking the plan on every read needs it.
`prepare_frozen` also takes `output_limit`, the most the summary model accepts, which
capped the plan's output, and freezes it for the same reason.
That check derives the plan again, so a store whose jobs were frozen by a different
planner fails closed on read; there is no migration, as for the other journals.

New version-two jobs preserve each prepared body's model: `model=` selects the
transcript fallback, while an eligible `prefix_body` can retain a different
hook-selected model. `client_factory(spec, stage)` must configure the current
client for `spec['bodies'][stage]['model']`. The worker's Agent and its frozen
request use that same stage model. Version-one admissions retain their original
single-model requirement and are read without rewriting their source or bodies.

Preparation binds a caller request id to one source storage identity and a
complete frozen snapshot. The identity includes the physical database path,
store id, backend and conversation/branch id. A different conversation with the
same text cannot receive the result. JSONSession is transient; durable
publication uses a persistent session implementing the compaction receipt
protocol. SQLiteSession, DurableSession and BranchSession provide that protocol.

Reusing an id with identical explicit options returns its original snapshot
even after the source grows. Changed options or a different source under that
id are refused. The frozen spec also binds the stable child, model and response
journal identities. Before any model activation, the job store records the
actual child and immutable input identity for that stage. A missing promised
child, an old child-only archive or a replaced journal holds continuation.
Protect and back up the composed stores together; this is not an atomic backup
protocol across independently restored databases.

`jobs()` passively discovers every checked job in admission order, including
terminal outcomes. It does not configure a client, call a guard, publish on a
source or advance another ready stage. The returned copies retain the original
source and request identities even when the current route or policy differs;
that read grants no permission to continue. A resumed host must select by actual
source ownership and use the current guarded continuation APIs. Missing or
corrupt component ownership still fails closed.

Workers execute only prefix or transcript phases. A summary child can send one
frozen model request and cannot execute tools, including tool calls returned by
the summary model. A known refusal, unfinished or otherwise unusable prefix can
advance to the frozen transcript stage. A valid but unhelpful summary ends the
job without another stage. Unknown model output blocks continuation until its
own model/input recovery is resolved; task replay consent cannot authorize a
new paid model attempt.

After stopping and joining the previous worker, call
`recover(id, revision, actor=..., reason=...)`. It reconciles the child/model
evidence before considering task replay. It never calls `ModelJournal.retry`
on behalf of the host. A separate explicit model retry grant does not settle
an uncertain token reservation. Original and current attempt bounds intersect;
retrying an uncertain job preserves its phase's started-attempt count.

Publication runs on the Session's coordinating thread. It checks current host
policy, the exact source identity and frozen-history ancestry. Later complete
batches and notices remain in the marker's retained tail. A newer compaction
supersedes the job; a changed prefix makes it stale. These dispositions are
receipts too, so an old discarded job cannot resurrect after a later rewind.

The source stores its typed compaction marker and publication receipt in one
transaction. The job's final checkpoint is a separate transaction. If the host
dies after publishing but before completing the job, the next explicit recovery
reads that receipt and completes without appending another marker. Matching
summary text is never publication evidence. Removing a receipted marker or
restoring an incompatible source archive requires reconciliation.

`cancel(id, revision, actor=..., reason=..., source=...)` needs the exact source
when the current phase is publication. Publication holds the task write fence
while committing the source transaction; cancellation checks its receipt under
that same task fence. Cancellation that commits first prevents publication.
An existing published, stale or superseded source disposition cannot be cancelled
after a lost task checkpoint. If stopped-owner recovery reaches the phase
attempt limit, `apply` can still collect a checked source receipt without
starting another phase or model call.

## Ownership and usage

Task and scheduler recovery require a stopped, joined old invocation. Model
recovery remains independent and preserves frozen requests, current policy,
bounded physical attempts and uncertain usage. Cancellation commits before
signalling; a late summary can remain evidence but cannot publish over cancelled
job state. A completed job and a published source marker cannot be revoked by
pretending the old request never happened.

Current clients, admission observers, credentials and host guards are supplied
again on reopen. The guard can reject a frozen request or publication; it cannot
silently rewrite the job's captured body. Summary usage belongs to the job's
actual child Run and shared ledger. It is not fabricated on an unrelated parent
Run, and collecting known output does not settle an old uncertain reservation.

The current `guard(event)` sees `operation`, `job`, `spec` and optional `body`.
A non-None refusal or mutation of its copied event blocks the action. It may
inspect `jobs.get`; it must not advance/cancel work or dispatch models/tools
while a publication or cancellation fence is held.

The Python runtime and storage remain standard-library-only. Snapshot size and
physical attempt bounds apply before dispatch. Durable capture adds I/O;
retention, migrations, cross-host execution, automatic background threshold
selection and live cache/latency measurements need separate evidence.

## Predict, then inspect the actual owners

[Open the background summary lab](../../book/learn/compaction-jobs.html).
Its 11 conditions and 40 public-runtime records distinguish reuse, transcript
fallback and a hold. Trace a foreground answer during the summary, compare raw
capture with logical model publication, inspect cancelled late output, test
identical text on another source, and follow permanent stale/superseded receipts.
An old child-only archive holds at its committed input binding. A reached phase
cap can still collect a source disposition without another invocation.

The controls select saved Python records; they do not execute Python or emulate
concurrency in the browser. Responses and token counts are authored fixtures.
The figure can be exported as standalone SVG. The inspector exposes frozen
request digests and the independently owned source, child/model and usage facts.

The tests cover real concurrent workers, source publication/cancellation races,
and eight actual process exits: frozen admission, physical admission, before
and after raw capture, completed stage, fallback stage, source commit and final
task checkpoint. Separate publication tests cover SQLiteSession, DurableSession
and BranchSession, including real transaction rollback and archive changes.

Code: [jobs](../../agent/ext/compaction_jobs.py),
[source publication](../../agent/context/publication.py),
[job tests](../../tests/test_compaction_jobs.py),
[source tests](../../tests/test_compaction_publication.py),
[offline example](../../examples/44_compaction_jobs.py).


`prepare()` and `prepare_frozen()` accept `summary_window` when the transcript
model's context differs from the generation `window`. The kept view and its
reserved prompt/tool space use the generation window; summary input and output
fit the summary window. This value is frozen in job options and checked again
after reopening. Old jobs without it retain their existing plan contract.
