# Can automatic compaction resume the right background job?

The optional adapter connects the [summary job service](compaction-jobs.md)
to actual Agent thresholds and model control. Without a driver, the process-local
Future behavior remains.

Start with the [automatic summary experiment](../../book/learn/automatic-summaries.html).
Predict the next action, then inspect six conditions and 52 boundaries from
actual owned Agent activations. The figure separates foreground request order,
the frozen summary child and five independently owned collection records.

![Foreground generations, frozen summary child and independently owned collection records](../assets/automatic-summaries.svg)

[Open or save the full-size mechanism figure](../assets/automatic-summaries.svg).

## Let the runtime admit the job

```python
from agent import Agent
from agent.ext.background import DurableSummaries
from agent.ext.compaction_jobs import CompactionJobs

# configure_summary(spec, stage) supplies the host's current observed client.
with CompactionJobs("summary-jobs", configure_summary, scope="application",
                    target="configured provider", policy_version="v1") as jobs:
    agent = Agent(client=foreground_client, compact_while_running=True,
                  summary_driver=DurableSummaries(jobs))
    result = agent.run("Continue the investigation", session=persistent_session)
```

Run `uv run python -m examples.45_automatic_summaries` for an always-offline
example: the ordinary threshold admits a job, foreground measurement proceeds
while the summary waits, then one complete tool batch precedes publication. A
fresh driver sees no pending result after collection. Authored replies and
token reports demonstrate control behavior, not cache hit rates or live speed.

## Start with the missing connection

The runtime knows when context reaches `compact_at` or `wait_at`, which request
actually went out after hooks, and which foreground generation or tool batch
must finish before its view can change. The job service knows the frozen summary
input, child/model evidence, worker capacity and source publication receipt.
Neither should infer the other's state from summary text or from a missing
Future.

The runtime uses a context-layer protocol supplied by a host-installed
extension. It must keep imports downward. The extension owns the persistent job
service, current summary clients, credentials, policy and resource scope. The
runtime keeps context selection, thresholds, Run records and whole-batch timing.
The existing transient mode remains available without the extension.

## Freeze what the runtime actually prepared

Admission needs the actual source storage/conversation identity, complete frozen
history, compaction plan, reserve and output limits, window, transcript model and
the eligible prepared prefix request. The job must use this exact snapshot if
hooks or other coordinator actions add history after it was prepared. Recapturing
later history under an older prefix can discard material that the prefix never
summarized.

The prefix can use a hook-selected model while transcript fallback uses the
Agent's configured model. Version-two jobs preserve those models independently
while retaining the version-one single-model contract.
Integration passes the eligible prepared prefix without changing its model or
silently disabling reuse. That runtime prefix contains messages, model, selected
tool definitions and the computed summary cap; it does not inherit every
generation parameter. Direct prepared job bodies retain their opaque parameters.
Each body must carry
one valid output-limit spelling.

Current configuration and guards apply before new dispatch. Credentials,
callbacks and live run context are supplied again, never serialized. A summary
child uses its own client binding and Run; a foreground ModelJournal proxy is
bound to its actual Session and cannot be borrowed for a different summary
child. Returned tool calls still cannot execute through the summary worker.

## Discover before deciding what may continue

`CompactionJobs.jobs()` now exposes checked admissions and terminal outcomes
without dispatch, source publication, client construction or current guard
evaluation. The adapter selects by the actual source identity and a stable
job/owner binding. Matching text alone is insufficient. Reopening must preserve
original/current attempt limits and component archive consistency.

A ready next phase can be scheduled explicitly. A cold running claim, held paid
model output or missing promised child requires stopped-owner reconciliation.
The runtime must surface that condition at a required wait rather than spin
forever or issue a replacement summary. Opening an Agent or inspecting pending
work grants no recovery or paid retry authority.

Durable child activations pass `compact_after_run=False` because the
live Session closes when the activation returns. A durable provider can own its
frozen worker input beyond that lifetime: automatic background work during the
run is supported there too. The false flag still skips after-run work;
the transient mode keeps its existing foreground fallback. The foreground
model/control binding and ordinary Agent paths share these thresholds.

## Preserve the foreground checkpoint

Version-two foreground checkpoints bind the driver configuration and a
source-bound job handle before scheduling any worker. Legacy foreground records keep their
interpretation; a changed configuration must not reinterpret a saved request.

A prepared paid generation must consume its original frozen request and history
point. A pending tool intent must publish its complete batch. A ready summary
cannot move either one to another history point. New steering and inbox entries
retain the existing prepared-request ordering contract.

Source marker/disposition, job completion and foreground control publication are
separate commits. A crash after the source marker commits must validate the
exact bound source receipt before adopting that history change into foreground
control. An unrelated compaction marker, another source or a removed receipted
marker requires reconciliation. Recovery must not bypass a still-pending
generation or tool batch merely because useful summary text exists.

## Keep the current scheduling and reporting semantics

The adapter retains `compact_at`, `wait_at`, the existing reserve estimate and
[calibration ratio](sessions.md#compaction-trigger), which `start` passes to the job
with the plan they judged along with the [output limit](sessions.md#model-limits) that
capped it, reported usage sizing, after-run checks and `gave_up`
behavior for unhelpful or
unkept summaries. It preserves later whole batches and notices, honors
`compact_after_run` lifetimes, and leave reusable pending work available when a
foreground wait is cancelled. Explicit job cancellation remains its own action.

The collecting Run must expose only actual consumed summary reports, preserving
unknown usage and links to their owning job/child. Cold recovery must not invent
zero usage, double-report a prior collection or present captured output as a new
physical dispatch. The shared ledger independently owns physical spend and
uncertainty. Publication recovery must distinguish a new marker write from
collecting a source outcome that committed earlier, so manual compaction does
not accidentally request another summary.

Cancellation is checked while waiting and again after saving foreground reports,
before entering publication. It leaves the ready result uncollected. Once
`CompactionJobs.apply` begins its fenced publication, that source transaction
finishes atomically; cancellation does not undo an admitted publication or erase
its receipt. A storage failure there still needs explicit stopped-owner recovery.

`DurableSummaries` retains uncollected terminal failures as well as pending
workers. `collections.sqlite` acknowledges the exact handle and terminal outcome
only after explicit collection. A cold driver therefore still discovers a paid,
unusable result; a completed worker alone does not mean its reports were consumed.
Keep this database with the other job archives. Inconsistent or replaced records
fail closed. Source publication and this acknowledgement are separate commits:
an interrupted collection can recover the known outcome, without model dispatch.
For controlled inputs, the runtime records the reports-consumed flag before
publishing the source and saves the cleared handle afterward. Reports on a Run
describe that Run's collection; they are not additional physical spend.

## Evidence needed before this adapter is complete

The [runtime tests](../../tests/test_automatic_summaries.py) exercise ordinary
and streamed runs, actual hooks, routed prefix/transcript models, notices after
freeze, hard-window waits and cancellation. The
[owned control tests](../../tests/test_automatic_summary_control.py) terminate
real processes at admission, source publication, task completion and foreground
checkpoint boundaries. The same accepted input keeps its five-generation limit.
An unhelpful result's `gave_up` decision commits with descriptor clearing;
a real post-commit failure cannot make the cold input buy that summary again.
Legacy foreground and version-one job tests retain their original contracts.

The [lesson recorder](../../scripts/automatic_summary_learning.py) uses actual
public Agent/control/job/session journals, known replies and deliberate SQLite
failures. Browser controls select those saved boundaries. The unhelpful case's
failure occurs after the foreground decision committed; the source-receipt
case's trigger refuses the foreground checkpoint itself. They are different
commit gaps. [Canonical lesson tests](../../tests/test_automatic_summary_learning.py)
pin those facts, actual dispatch counts and current-activation reports.

Native generative protocols, cross-host
ownership, ownership-graph restoration and live/equal-budget evaluation remain
separate accepted gaps; this adapter alone does not finish the frontier work.


A dedicated `summary_model` has its own transcript input window and output limit.
The runtime freezes these separately from the generation window and revalidates
them with the job. Assembled extension prompt sections and tool schemas reserve
space before the first compaction plan, including when a summary runs in the
background. A cached prefix keeps the original generation model and its limits.
