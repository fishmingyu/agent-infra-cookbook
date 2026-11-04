# What is still missing from this harness?

Review date: **2026-11-04**. Cookbook baseline: `26ed437` on `main`.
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
| Pi agent core | [agent README at c5d3978](https://github.com/earendil-works/pi/blob/c5d3978350c7d32db5d8eb28400d4fa851624703/packages/agent/README.md) | Request preparation, tool execution, steering and follow-up queues |
| Pi coding agent | [compaction at c5d3978](https://github.com/earendil-works/pi/blob/c5d3978350c7d32db5d8eb28400d4fa851624703/packages/coding-agent/docs/compaction.md) | Branch summaries, context reduction and overflow/length recovery |
| Pi Durable | [durable README at c5d3978](https://github.com/earendil-works/pi/blob/c5d3978350c7d32db5d8eb28400d4fa851624703/packages/durable/README.md) | Persistent task phases, sleep/wake, child ownership and usage state; experimental API |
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
| Canonical request replay | [runtime](../agent/runtime.py), [Trace](../agent/ext/observability.py) | Partial: session history omits transient hook changes, configured tools and failed model attempts. A prefix fingerprint cannot reconstruct a request. DSH logs request facts and settled attempts. | Rebuild the exact admitted request after restart, including selected schemas, parameters and policy version; distinguish a lost attempt from zero spend. |
| Native model protocols | [client](../agent/model/client.py), [response](../agent/model/response.py) | Partial: generative transport is Chat Completions. Native Responses/Messages modalities, cache controls and replay items have no complete adapter contract. | Provider-specific fixtures for reasoning/tool replay, refusal, cancellation and usage; no dropped opaque data. |
| Context reduction | [compaction](../agent/context/compaction.py), [tests](../tests/test_compaction.py) | Present for linear history; branch IDs and branch summaries are absent. Pi coding-agent has a separate branch-summary mechanism. | Fork at a complete boundary, append independently, summarize the abandoned branch and retain the source lineage. |
| Background summaries | [PR #30](https://github.com/fishmingyu/agent-infra-cookbook/pull/30) | PR: snapshot summary, overflow retry, cancellation while waiting and failed-store reuse. Not on baseline `main`. | Full integration tests with schema-changing hooks and durable sessions after merge. |
| Prefix summary reuse | [PR #31](https://github.com/fishmingyu/agent-infra-cookbook/pull/31) | PR: resend a complete eligible prefix; transcript fallback when hooks omit history. Provider cache hits remain unmeasured. | Compose with background snapshots; record actual cached-token usage, not hash stability. |
| Interactive steering | [inbox seam](../agent/loop.py), [subagents](../agent/ext/subagents.py) | Partial: notices enter before requests, but there is no user-input admission queue distinguishing steering from follow-up work. Pi documents both. | Queue IDs survive recovery; steering and follow-up have distinct delivery points; no interrupt splits a tool batch. |
| Durable task phases | [DurableSession](../agent/ext/durable.py), [crash tests](../tests/test_durable.py) | Partial: tool checkpoints and input deduplication exist. General phases, persistent sleeps, model-attempt recovery and schema migration do not. Pi Durable documents these responsibilities. | Real process death at each transition; an injected clock resumes a due phase without keeping a sleeping thread. |
| Child execution recovery | [Subagents](../agent/ext/subagents.py) | Partial: bounded background threads, separate histories and approvals. Child membership, accepted follow-ups and activation outcomes are not a persistent scheduler. | Journal admission before dispatch; restart without duplicating an accepted child; identify uncertain external effects. |
| Swarm dependency scheduling | [Board](../agent/ext/coordination.py), [Plan](../agent/ext/planning.py) | Partial: Board has revision-safe claims and publications; Plan has verified dependencies. They are separate mechanisms, with no combined worker scheduler. DSH Teams documents a shared DAG. | Two ready workers proceed independently; blocked tasks cannot be claimed; a failed prerequisite cannot release dependents. |
| Worker failure and stale ownership | [coordination tests](../tests/test_coordination.py) | Partial: stale publication is rejected, but claims have no expiry or dead-worker recovery policy. A timeout alone cannot establish that an external effect did not happen. | Epoch/fencing evidence rejects a resumed old owner; explicit reconciliation handles unknown effects. |
| Shared resource limits | [Budget](../agent/ext/observability.py), [tests](../tests/test_trajectory.py) | Partial: parent-run reported usage plus known summaries. Summaries can run before hooks; children and previous processes are outside its scope. | Atomic reservations across parent, summaries and children; settle/release/unknown outcomes cannot oversubscribe the declared scope. |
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
