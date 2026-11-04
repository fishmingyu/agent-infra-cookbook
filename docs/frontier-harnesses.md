# What is still missing from this harness?

Review date: **2026-11-04**. Cookbook baseline: `26ed437` on `main`.
The matrix retains that original audit baseline. Main subsequently merged
#32/#33 (book layout and standard-library reference build), #36 (failed-child
records), and #30/#31 (background and prefix summaries), reaching `5ce80b7`.
This review branch incorporates that main revision; those merged changes are
no longer pending work.

This is a contract comparison, not a model leaderboard or a claim of feature parity.
The decision-model lesson introduced with this page is identified separately below.

Start with a failure: the parent process dies while three workers are running.
Which worker identities, accepted inputs, paid requests and completed effects can
the next process prove? Starting three threads does not answer that question.

## Read the right Pi component

Pi's agent core, coding-agent application and durable harness are different
components in the same upstream repository. A feature documented for one is not
automatically a contract of the others. These snapshots were inspected:

| Component | Pinned primary source | Relevant responsibility |
| --- | --- | --- |
| Pi agent core | [agent README at 5131354](https://github.com/earendil-works/pi/blob/51313540a462f5f865e277e4118a3fde76d12f1b/packages/agent/README.md) | Request preparation, tool execution, steering and follow-up queues |
| Pi coding agent | [compaction at 5131354](https://github.com/earendil-works/pi/blob/51313540a462f5f865e277e4118a3fde76d12f1b/packages/coding-agent/docs/compaction.md) | Branch summaries, context reduction and overflow/length recovery |
| Pi Durable | [durable README at 5131354](https://github.com/earendil-works/pi/blob/51313540a462f5f865e277e4118a3fde76d12f1b/packages/durable/README.md) | Persistent task phases, sleep/wake, child ownership and usage state; experimental API |
| Pi's Chord library | [telemetry schema at 5131354](https://github.com/earendil-works/pi/blob/51313540a462f5f865e277e4118a3fde76d12f1b/packages/chord/src/telemetry.ts), [three-host example](https://github.com/earendil-works/pi/blob/51313540a462f5f865e277e4118a3fde76d12f1b/packages/chord/test/examples/62-telemetry/main.ts) | Typed spans, cross-process carriers and linked shared work; keep library contracts separate from product configuration |
| DeepSeek Harness | [architecture at 8bd0733](https://github.com/deepseek-ai/deepseek-harness/blob/8bd073392eef6f54e921a093b95076248eb08cbb/docs/architecture.md) | Plugin composition, durable events, request reconstruction and provider seams |
| DSH Teams | [team contract at 8bd0733](https://github.com/deepseek-ai/deepseek-harness/blob/8bd073392eef6f54e921a093b95076248eb08cbb/docs/subsystems/agent-team.md) | Revisioned shared DAG, task policy and readiness, separate from inbox delivery |
| DSH subagents | [activation contract at 8bd0733](https://github.com/deepseek-ai/deepseek-harness/blob/8bd073392eef6f54e921a093b95076248eb08cbb/docs/subsystems/subagent.md) | Persistent child discovery, live activation ownership and cold resume |

The rows report documented upstream contracts. The local column below is grounded
in linked implementation and tests. Neither side was performance-benchmarked here.

## The gap matrix

**Present** means a bounded implementation exists. **Partial** means the linked
implementation leaves out the stated behavior. **Absent** means this baseline has
no such public contract. **PR** means available for review, not part of `main`.

| Mechanism | Cookbook evidence | Status and specific gap | Next acceptance evidence |
| --- | --- | --- | --- |
| Whole tool batches | [loop](../agent/loop.py), [tests](../tests/test_loop.py) | Present: validation, checked results and complete conversation batches. Preserve this while adding concurrency. | All call IDs retain results after interruption; synchronous and streaming histories agree. |
| Canonical request replay | [runtime](../agent/runtime.py), [request journal](reference/request-evidence.md) | Partial on baseline main. This branch adds final JSON bodies, declared policy version, retry identity and failed-attempt transport evidence. Headers, credentials, full response-attempt streams and automatic workflow restoration remain outside it. | Reconstruct body values/order after restart and compare with actual HTTP capture; retain uncertainty for a lost admitted attempt and keep observer failures outside transport retry. |
| Native model protocols | [client](../agent/model/client.py), [response](../agent/model/response.py) | Partial: generative transport is Chat Completions. Native Responses/Messages modalities, cache controls and replay items have no complete adapter contract. | Provider-specific fixtures for reasoning/tool replay, refusal, cancellation and usage; no dropped opaque data. |
| Context reduction | [compaction](../agent/context/compaction.py), [branches](reference/branches.md) | Present for linear history on baseline main. This review branch adds immutable context forks, pinned cursors, source-bound branch summaries and explicit descendant adoption. Terminal tree navigation, automatic cumulative file tracking and environment snapshots remain outside it. | Fork at a complete boundary, append independently, recover a saved handoff without another request, and retain source/ancestor plus actual publication lineage. |
| Background summaries | [PR #30](https://github.com/fishmingyu/agent-infra-cookbook/pull/30) | PR: snapshot summary, overflow retry, cancellation while waiting and failed-store reuse. Not on baseline `main`. | Full integration tests with schema-changing hooks and durable sessions after merge. |
| Prefix summary reuse | [PR #31](https://github.com/fishmingyu/agent-infra-cookbook/pull/31) | PR: a frozen eligible prefix composes with background snapshots, fallback usage and cancellation. Hooks that omit history use a transcript. Provider cache hits remain unmeasured. | Merge #30 then #31; record actual cached-token usage, not hash stability. |
| Interactive steering | [input journal](reference/interactive-inputs.md), [loop seam](../agent/loop.py) | Partial on baseline main. This review branch persists distinct steering/follow-up admission, prefix-bound selection, typed history receipts and explicit epoch recovery. Child-specific steering, CLI queue controls and batching modes remain open. | Queue IDs survive process loss; request/idle delivery points stay distinct; complete tool batches and one activation budget are preserved. |
| Durable task phases | [DurableSession](../agent/ext/durable.py), [crash tests](../tests/test_durable.py) | Partial: tool checkpoints and input deduplication exist. General phases, persistent sleeps, model-attempt recovery and schema migration do not. Pi Durable documents these responsibilities. | Real process death at each transition; an injected clock resumes a due phase without keeping a sleeping thread. |
| Child execution recovery | [Subagents](../agent/ext/subagents.py), [owned child tree](reference/child-tree.md) | Partial on baseline main. This review branch adds durable child/input identity, owned ancestry, exact invocation authority, shared activation slots and frozen reply destinations. External providers, automatic cold-target wakeup and cross-host leases remain open. | Real nested delegation, stopped-owner recovery, original-branch routing, failed acknowledgment and no replay of known outputs. |
| Swarm dependency scheduling | [Board](../agent/ext/coordination.py), [Plan](../agent/ext/planning.py) | Partial: Board has revision-safe claims and publications; Plan has verified dependencies. They are separate mechanisms, with no combined worker scheduler. DSH Teams documents a shared DAG. | Two ready workers proceed independently; blocked tasks cannot be claimed; a failed prerequisite cannot release dependents. |
| Worker failure and stale ownership | [coordination tests](../tests/test_coordination.py) | Partial: stale publication is rejected, but claims have no expiry or dead-worker recovery policy. A timeout alone cannot establish that an external effect did not happen. | Epoch/fencing evidence rejects a resumed old owner; explicit reconciliation handles unknown effects. |
| Shared resource limits | [Budget](../agent/ext/observability.py), [PR #37](https://github.com/fishmingyu/agent-infra-cookbook/pull/37), [native binding](reference/decisions.md#share-native-decision-admission-with-chat) | Partial on baseline main. PR #37 adds persistent atomic reservations for parent, summary, child and retry dispatch. This change binds native decisions with the same unknown-usage policy. | Merge #31 → #37 → #34; verify every configured client uses the declared scope. Estimated reservations are not a hard billing ceiling. |
| Cross-process traces | [TraceJournal](reference/tracing.md), [Trace](../agent/ext/observability.py) | Partial on baseline main. This review branch adds durable parent carriers, cold child activation, distinct retry spans, request receipt links and shared-work links. OTLP export, metrics and a cross-host scheduler remain outside it. | Real parent-process exit, cold worker activation and HTTP retry tests retain one trace; legacy untraced input stays an explicit root; tracing failure cannot skip accounting. |
| Reversible extension lifetime | [hooks](../agent/loop.py), [MCP shutdown](../agent/mcp/server.py) | Partial: Python composition and explicit cleanup, without a plugin mount/unmount graph. DSH treats registrations as owned effects; Pi documents extension lifecycle hooks. | Unload during work removes future registrations and cleans owned resources exactly once. Only add this when an example needs dynamic unloading. |
| Learned orchestration | [subagent example](../examples/10_subagents.py) | Absent: scripted delegation does not reproduce a trained swarm orchestrator such as PARL. | A declared live-model evaluation compares topology, outcomes, latency and total spend under equal limits. Training claims require a separate training experiment. |
| Typed decision inference | [Phase 17](phase17-decisions.md), [native client](../agent/model/decisions.py) | Added in this change: text-only predicate/choice/score adapters for Jev, pplx and OpenAI, with validation and abstention. Multimodal support and live calibration remain open. | Local HTTP fixtures validate native contracts; a held-out labeled evaluation is required before choosing production thresholds. |

## What to build first

The following order is our engineering judgment from the gaps, not an upstream
recommendation. Each item has a separate owning layer and a testable stopping point.

1. **Persistent task identity and recovery.** Extend `agent/ext/` with explicit
   admitted/running/waiting/terminal phases and immutable inputs. Keep execution
   outcomes separate from whether an external effect is known. Build on the tool
   journal; do not replace complete conversation batches with half-finished events.
2. **Reservations with a declared scope.** Model and summary dispatch need the
   same admission interface as child work. Persist reservation IDs if they survive
   a process. Distinguish reported, estimated, reserved and unknown usage.
   [PR #37](https://github.com/fishmingyu/agent-infra-cookbook/pull/37) supplies the
   reviewed chat/summary/child/retry slice. This change adds native decision
   binding; this branch also adds durable native outputs and frozen request reconstruction.
   Automatic workflow restoration remains separate.
3. **A composed swarm scheduler.** Join verified readiness with worker-bound
   claims and revision-safe publication. Add cancellation and stale-owner fencing
   before distributing work across processes. See the [swarm design](agent-swarms.md).
4. **Request evidence and native adapters.** Persist the effective request or
   enough versioned facts to derive it, then add each provider protocol with its
   own fixtures. Avoid labeling a Chat Completions translation as native support.
5. **Closed decisions with calibrated escalation.** Keep the choice taxonomy,
   model version, thresholds and deterministic action policy in host code. The
   [decision series](phase17-decisions.md) supplies the first executable slice.
6. **Branch navigation and interactive admission.** Teach fork/steer/follow-up
   as separate contracts, including what is durable and when the next request
   receives it. Add dynamic plugin machinery only for a concrete lifecycle need.

## Keep the comparison current

The [ownership reference](reference/child-tree.md#source-scope-and-evidence)
now records a scoped review of Pi P2 at `707888e` and DSH at `fcc0ad4`. The
reporter implementation fixes the requesting branch per input. DSH's manager
checks exact live callers/root instances, keeps creation ancestry and shares
one activation pool; catalog names locate members without granting authority.
The source registry's separate `scoped_reviews` lists the documents and code
read for those mechanisms. It leaves the broader repository pins unchanged:
unrelated telemetry, UI and persistence changes still require their own audit.

The input-admission review rechecked repository HEADs on 2026-11-04. Pi was
observed at [707888e](https://github.com/earendil-works/pi/compare/51313540a462f5f865e277e4118a3fde76d12f1b...707888ece685778881c40d232880c5a0b93a12f1),
32 commits beyond the registry pin. The complete returned 293-file comparison
leaves the agent queue README/loop and the compaction, extension and durable
README contracts unchanged. New branch UI/ownership and Chord telemetry changes
still need their own scoped audit; this does not advance the reviewed pin.
DSH was observed at [fcc0ad4](https://github.com/deepseek-ai/deepseek-harness/compare/8bd073392eef6f54e921a093b95076248eb08cbb...fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159),
260 commits ahead. GitHub returned only 250 commit records and 300 file records;
absence from that list cannot prove a contract unchanged. Team/subagent docs and
retry-input persistence changes are listed. Fetching the complete relevant
documents and their implementing changes remains pending. These observations
record drift, not newly reviewed parity. The checker continues to report
`REVIEW NEEDED` against both unchanged registry pins.

[PR #46](https://github.com/fishmingyu/agent-infra-cookbook/pull/46), after #45,
adds [owned local descendants and per-input reply destinations](reference/child-tree.md).
One persistent activation pool covers every depth. Invocation-bound delegation,
ancestor closure, explicit stopped-owner recovery and saved recipient receipts
preserve authority and known results. Nine runtime-derived conditions and 36
checkpoints cover branch switches, later requesters, shared capacity and recovery.
The branch incorporates main's new book builder while preserving embedded SVGs
and runnable experiment links. Automatic cold-target wakeup, external execution
providers and cross-host ownership remain open. It remains outside main.
Its review target is #45's `feat/durable-inputs` branch so the descendant change
can be assessed separately while earlier pull requests continue to merge.

[PR #31](https://github.com/fishmingyu/agent-infra-cookbook/pull/31) now composes
background and prefix summaries and has passed independent review and hosted
tests. [PR #37](https://github.com/fishmingyu/agent-infra-cookbook/pull/37) adds a
shared token ledger, per-HTTP-attempt observation, real process contention and
crash tests, plus an interactive allowance/admission/dispatch figure. #31 is
merged; #37 remains pending at that checkpoint. Neither the ledger nor a stable
prefix proves provider cache hits or supplies a hard billing ceiling. The native adapters in this change now
bind the same allowance. The [decision-result journal](reference/decision-results.md)
now adds immutable native responses, refusal/usage retention and bounded explicit
recovery under original/current consent. Real HTTP process-loss tests distinguish
saved results from missing responses. Token reconciliation, automatic workflow
restoration, full generative response transcripts and live calibration remain open.

The first refresh found nine Pi commits after `c5d3978`, through `5131354`.
The four originally cited contract files were unchanged in that delta. Review
of the new Chord telemetry implementation and three-host example added the
cross-process tracing row above. Other changes included coding-agent prompt/tree
navigation exclusion and presentation fixes; they do not establish cookbook
parity. The source registry records the previous pin and this review scope.

[PR #35](https://github.com/fishmingyu/agent-infra-cookbook/pull/35) now supplies
an independently reviewed task-board slice: immutable dependencies, journaled
claims, optional leases, persisted verification requirements and explicit
uncertain-effect recovery, plus a browser timeline. It is still a PR against
the baseline, not a merged persistent child runtime or autonomous dispatcher.
The swarm scheduling rows remain partial until their full stated contracts
have evidence; lease recovery alone does not supply child conversation admission.

The [source registry](../scripts/frontier_sources.json) records reviewed commits,
specific documents, dates and the decisions they inform. Run:

```bash
python3 scripts/check_frontier.py             # offline: show the reviewed pins
python3 scripts/check_frontier.py --check     # compare public repository HEADs
```

A changed HEAD means **review needed**, not that the relevant contract changed.
Read the pinned-to-current diff for the listed files; inspect the implementing
code if a contract changes. Update the matrix, source pin and acceptance tests
together. An unsuccessful fetch remains unknown and exits nonzero. The checker
never rewrites review dates or pins and installs no background schedule.

For API documentation, re-open the primary endpoint and model pages when adding
or changing an adapter. Record conflicting pages instead of silently borrowing
a limit from another vendor. Re-evaluate thresholds after a model, question,
class taxonomy, language or traffic distribution changes.

Continue with [agent swarms](agent-swarms.md), [decision models](phase17-decisions.md)
and the [implementation roadmap](../ROADMAP.md). Passing offline tests proves
these local contracts; it does not prove live-model quality or a speedup.
