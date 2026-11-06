# What is still missing from this harness?

Review date: **2026-11-04**. Cookbook baseline: `2cbd7ff` on `main`.
This is a contract comparison, not a model leaderboard or a claim of feature parity.
Open PRs and this local model-step feature are identified separately; they are
not described as merged behavior. Broader upstream registry pins stay unchanged.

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
| Whole tool batches | [loop](../agent/loop.py), [tests](../tests/test_loop.py) | Present: validation, checked results and complete conversation batches. | Preserve matching call/result IDs through concurrency, interruption and streaming. |
| Canonical request evidence | [request journal](reference/request-evidence.md), [tests](../tests/test_request_journal.py) | Present: final JSON body, declared policy version, physical retry identity and failed-attempt transport facts. Credentials and headers remain host configuration. | Keep request reconstruction equal to actual HTTP capture as native adapters are added. |
| Generative response recovery | [response journal](reference/response-records.md), [process-loss tests](../tests/test_response_journal.py) | PR #48: complete JSON/HTTP errors and timed SSE captured before parsing; exact-request offline replay and stopped-owner recovery. | Retain complete/partial distinctions and independent usage when adding production retention or batching. |
| Cold model-step continuation | [model-step contract](reference/model-steps.md), [worker-loss tests](../tests/test_model_workflow.py) | PR #49: actual child/input/Session binding, full-history/purpose identity, automatic known-result selection and bounded physical attempts. Opt-in foreground control now preserves prefix/fallback and original generation turns on this review branch. | Preserve frozen requests and current policy while adding remaining background, arbitrary hook and full scheduler state. |
| Native generative protocols | [client](../agent/model/client.py), [response](../agent/model/response.py) | Partial: generative transport is Chat Completions. Native Responses/Messages modalities, cache controls and replay items need complete adapter contracts. | Provider-specific fixtures retain opaque reasoning/tool replay, refusal, cancellation and usage. |
| Context reduction and forks | [compaction](../agent/context/compaction.py), [branches](reference/branches.md) | Present: linear summaries, immutable context forks, pinned cursors, source-bound handoffs and explicit adoption. Terminal tree navigation, cumulative file tracking and environment snapshots remain open. | Keep complete boundaries and actual source/publication lineage while adding navigation and environment state. |
| Background and prefix summaries | [background](../tests/test_background_compaction.py), [prefix](../tests/test_prefix_compaction.py) | Present: PR #30/#31 merged; frozen eligible prefixes compose with background snapshots, fallback usage and cancellation. Provider cache gains remain unmeasured. | Live cached-token evidence before claiming cache performance; foreground recovery is opt-in; background recovery retains a separate ownership contract. |
| Interactive steering | [input journal](reference/interactive-inputs.md), [tests](../tests/test_inputs.py) | Present: durable distinct steering/follow-up admission, prefix-bound selection, typed history receipts and epoch recovery. Child activations now accept request steering; follow-ups use their own accepted input. CLI queue controls and batching modes remain open. | Exercise new delivery modes without weakening one activation budget or complete tool recovery. |
| Durable task phases | [phase journal](reference/task-phases.md), [tests](../tests/test_task_phases.py) | Present: JSON phase checkpoints, deadlines, injected clock and explicit bounded stopped-owner recovery. Schema migration and general execution-stack restoration remain open. | Migration fixtures preserve old versions and do not execute work on passive reopen. |
| Background phase dispatch | [phase scheduler](reference/phase-scheduler.md), [process-loss tests](../tests/test_scheduler_process.py) | Review branch: persistent capacity, exact-revision dispatch, task-side invocation tokens, cancelled-worker retention and explicit stopped-owner reconciliation. Sleeps retain deadlines without workers. | Preserve invocation and receipt boundaries while adding full ownership-graph restoration and cross-host dispatch. |
| Owned dependency waits | [wait contract](reference/dependency-waits.md), [process-loss tests](../tests/test_dependency_process.py) | Local verification branch: immutable phase owners, parked waits, held outcomes, owner-aware cycles, fail-fast owned joins and actual accepted child inputs. One worker runs two real model-backed children; six-condition/47-record replay. | Restore and validate the complete mixed-journal graph without conflating phase joins, child/model recovery, publication or spend. This first stage covers one phase journal and one host. |
| Durable background summaries | [summary jobs](reference/compaction-jobs.md), [automatic runtime](reference/automatic-durable-summaries.md), [owned-control tests](../tests/test_automatic_summary_control.py) | Review branch: frozen source/requests, committed child/input binding, known output reuse and atomic source disposition. Automatic Agent thresholds retain foreground turn budgets and exact receipt checks; six-condition/52-record runtime replay complements the 11-condition/40-record job replay. | Retain complete batches, prepared requests, current guards, consistent archives and independent Run/physical-spend ownership while adding dependency waits and ownership-graph restoration. |
| Child execution recovery | [child journal](reference/children.md), [tests](../tests/test_child_journal.py) | Present: membership, ordered accepted follow-ups, durable conversations, activation outcomes and parent outbox. PR #46 adds owned descendant trees; cross-host ownership remains open. | Stop/join old owners, retain descendant capacity across restart and prove cancellation propagation. |
| Swarm dependency dispatch | [dispatch bridge](reference/swarm-dispatch.md), [tests](../tests/test_swarm_dispatch.py) | Present: verified Board readiness, immutable dependencies, persistent worker slots, child-input dispatch and recoverable publication receipts. | Add cross-host execution without releasing uncertain workers or bypassing independent verification. |
| Failure and stale ownership | [scheduling](reference/swarm-scheduling.md), [tests](../tests/test_swarm_leases.py) | Present: journaled attempts, optional leases, cancellation fences and explicit uncertain-effect reconciliation. A lease cannot prove that an old process or effect stopped. | Prove actual worker ownership and cleanup before distributing execution across hosts. |
| Shared resource limits | [shared allowance](reference/shared-budget.md), [native decisions](reference/decisions.md#share-native-decision-admission-with-chat) | Present: persistent atomic reservations for parent, summary, child, native decisions and physical retries. Unknown usage blocks fresh admission. Estimates are not hard billing ceilings. | Keep every native adapter in its declared scope; resolve lost usage only with independent host evidence. |
| Cross-process traces | [trace journal](reference/tracing.md), [tests](../tests/test_tracing.py) | Present: durable parent carriers, cold activations, retry siblings, receipt links and linked shared work. OTLP export, metrics and a cross-host scheduler remain open. | Preserve accounting on trace failures and keep shared-work links distinct from parents. |
| Reversible extension lifetime | [hooks](../agent/loop.py), [MCP shutdown](../agent/mcp/server.py) | Partial: Python composition and explicit cleanup, without a plugin mount/unmount graph. | Add owned registrations and exactly-once cleanup only for a concrete dynamic-unloading example. |
| Learned orchestration | [swarm guide](agent-swarms.md), [evaluation](phase5-evaluation.md) | Absent: scripted delegation does not reproduce a trained swarm orchestrator such as PARL. | Compare topology, outcomes, latency and total spend on the same task set and resource envelope. Training claims need a separate experiment. |
| Typed decision inference | [Phase 17](phase17-decisions.md), [native client](../agent/model/decisions.py), [saved outputs](reference/decision-results.md) | Present: text-only Jev, pplx and OpenAI predicate/choice/score adapters, validation, abstention, shared admission and durable native outputs. Multimodal support and live calibration remain open. | Held-out labeled evaluation before production thresholds; native modality fixtures before widening inputs. |

## What to build next

The local [context-checkpoint feature](reference/context-recovery.md) now adds
foreground prefix/fallback and generation-turn recovery over PR #49. Its model
and control admission share a transaction; response, history and accounting
still have explicit recovery boundaries. The seven-condition interactive replay
uses public offline journals. The [phase scheduler](reference/phase-scheduler.md)
adds persistent worker capacity, exact invocation tokens and host wakeups on this
review branch. [Durable summary jobs](reference/compaction-jobs.md) now compose
those workers with frozen requests, actual child/input binding and source-bound
publication receipts. The [automatic adapter](reference/automatic-durable-summaries.md)
connects those jobs to actual Agent thresholds and versioned foreground control.
Its six-condition/52-record experiment preserves original turns, exact receipts
and the unhelpful decision across cold recovery. Local
[dependency waits](reference/dependency-waits.md) now preserve immutable phase
owners, exact selections and held outcomes on one worker. Arbitrary hook state,
complete mixed-journal ownership restoration and cross-host execution remain open.

The completed baseline now includes phases, persistent child inputs, shared
allowances, request evidence, traces, context branches and verified swarm
dispatch. The next gaps are more specific than “add durability”:

1. **Connect the durable runtime.** Response/model/context recovery and owned
   trees have independently reviewed slices and a tested combined preview.
   Phase scheduling preserves capacity and invocation authority; durable summary
   jobs now preserve frozen inputs and atomic source publication. The automatic
   adapter connects threshold checks, saved job handles and foreground decisions
   on this review branch. Local owned dependency waits now release workers,
   select exact child results and preserve held parent outcomes through eight
   process-exit boundaries. Next restore the complete mixed-journal ownership
   graph, preserving these independently owned records.
2. **Native generative adapters.** Give Responses and Messages their own wire
   contracts and fixtures, including opaque reasoning/tool replay, refusals,
   cancellation, cache controls and usage. Keep decision inference separate.
3. **Cross-host ownership.** Persist dispatch authority and require evidence
   that an old worker stopped before releasing capacity. Extend the existing
   revision fences and current/original consent rather than treating expiry
   as proof that an external operation did not happen.
4. **Equal-envelope swarm evaluation.** Compare one agent, a coordinator with
   specialists and dependency-driven workers on identical versioned tasks.
   Report verified outcomes, total physical requests/spend and critical-path
   latency, with fixture runs labeled as harness tests.
5. **Decision quality and modalities.** Add native multimodal fixtures where
   supported and a held-out labeled live evaluation for Jev, pplx and OpenAI.
   Pin class taxonomy, model version, thresholds and abstention policy. Protocol
   tests alone do not establish calibration or production routing quality.

Dynamic plugin unloading, migrations and terminal branch navigation remain
separate concrete capabilities; none follows automatically from the journals.

## Keep the comparison current

The [ownership reference](reference/child-tree.md#source-scope-and-evidence)
now records a scoped review of Pi P2 at `707888e` and DSH at `fcc0ad4`. The
reporter implementation fixes the requesting branch per input. DSH's manager
checks exact live callers/root instances, keeps creation ancestry and shares
one activation pool; catalog names locate members without granting authority.
The source registry's separate `scoped_reviews` lists the documents and code
read for those mechanisms. It leaves the broader repository pins unchanged:
unrelated telemetry, UI and persistence changes still require their own audit.


The earlier input-admission review observed Pi at
[707888e](https://github.com/earendil-works/pi/compare/51313540a462f5f865e277e4118a3fde76d12f1b...707888ece685778881c40d232880c5a0b93a12f1),
32 commits beyond its registry pin. Its complete 293-file comparison left the
queue README/loop and the compaction, extension and durable README contracts
unchanged. This is a recorded observation, not a fresh HEAD check.

That review observed DSH at
[fcc0ad4](https://github.com/deepseek-ai/deepseek-harness/compare/8bd073392eef6f54e921a093b95076248eb08cbb...fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159),
260 commits ahead. The API returned only 250 commit records and 300 file records;
absence from the list cannot prove a contract unchanged. Subsequent scoped
reviews are recorded separately. The response review read complete architecture
and conversation documents, while broader team/subagent/runtime changes still
need their own audit. Broader source pins are not advanced by a partial review.

The model-step feature reuses the already inspected Pi Durable conversation,
model-attempt and tool-recovery contracts at `5131354`. It does not infer
scheduler parity from retaining outputs. Local process-loss tests and the
specific continuation limits are linked in the matrix above.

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

## Focused generative response review

[PR #48](https://github.com/fishmingyu/agent-infra-cookbook/pull/48) adds the
[response journal and exact-request replay](reference/response-records.md),
example 40 and the nine-condition/19-checkpoint experiment. The combined local
preview retains #46's owned descendants and #47's standalone experiment cards.
These preview additions remain distinct from the audited main baseline.

[PR #49](https://github.com/fishmingyu/agent-infra-cookbook/pull/49) adds
[model-step association and cold input continuation](reference/model-steps.md),
example 41 and the ten-condition/26-checkpoint recovery experiment. This combined
preview includes that reviewed slice alongside #46/#47/#48.

[PR #50](https://github.com/fishmingyu/agent-infra-cookbook/pull/50) adds
[foreground context recovery](reference/context-recovery.md), example 42 and the
seven-condition/22-checkpoint experiment. It retains exact prefix/fallback
positions, original logical turns and the consumed overflow resend. Background
work, arbitrary hooks, full scheduler and cross-host restoration remain separate
contracts. All preview additions remain review branches, pending merge.

This change incorporates main `2cbd7ff`, including task phases, child inputs,
native decision persistence, shared allowances, traces, input/context branches
and verified swarm dispatch. The separate
[response capture contract](reference/response-records.md) addresses raw model
output and exact-request offline recovery. Its source review read DSH's
architecture and conversation assembly at `fcc0ad4`; the registry records that
limited scope without advancing broader Pi or DSH pins. DSH's settled compact
streams and process-local live stream have a different crash window from this
per-line SQLite journal. Neither supplies automatic credential, environment,
branch or external-effect restoration merely by retaining an answer.

## Scoped phase scheduling review

Pi was observed at `4bb837c` on 2026-11-04, ten commits beyond the previous
storage review at `55d3fda`. The retrieved specification delta only adds a
`submission(id)` read interface. Scheduler/abort section 5.4 and sleep/wakeup
section 5.6 are byte-identical between those two pins and were read for this
phase dispatcher. The implementation and newer P2/Chord changes were not audited;
upstream TypeScript tests were not run. The registry records this narrow scope
without advancing either broader repository pin.

[PR #51](https://github.com/fishmingyu/agent-infra-cookbook/pull/51) adds the
[phase scheduler](reference/phase-scheduler.md), example 43 and the
eight-condition/23-checkpoint experiment. This combined preview retains the
owned descendants, standalone experiment cards and response/model/context
recovery from #46/#47/#48/#49/#50. These are review branches, pending merge.
[PR #52](https://github.com/fishmingyu/agent-infra-cookbook/pull/52) adds
[durable summary jobs](reference/compaction-jobs.md), example 44 and the
eleven-condition/40-record recovery lab to this preview. The
[automatic adapter](reference/automatic-durable-summaries.md) now adds Agent
thresholds, original foreground turn budgets and the six-condition/52-record
runtime experiment. Ownership-graph restoration and cross-host dispatch remain open.
