# What is still missing from this harness?

This audit describes the cookbook's `main` at `640024a` (2026-11-05), compared
with Pi and DeepSeek Harness (DSH) sources pinned on 2026-11-04. It has no rows
for phases 18 to 28, which were added later; the memory consolidation row was
added on 2026-11-27, and the rows on parked calls and on goals on 2026-12-31. It
compares documented contracts. It ranks no models and claims no feature parity.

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
no such public contract.

| Mechanism | Cookbook evidence | Status and specific gap | Next acceptance evidence |
| --- | --- | --- | --- |
| Whole tool batches | [loop](../agent/loop.py), [tests](../tests/test_loop.py) | Present: validation, checked results and complete conversation batches. | Preserve matching call/result IDs through concurrency, interruption and streaming. |
| Canonical request evidence | [request journal](reference/request-evidence.md), [tests](../tests/test_request_journal.py) | Present: final JSON body, declared policy version, physical retry identity and failed-attempt transport facts. Credentials and headers remain host configuration. | Keep the reconstructed request equal to an HTTP capture as native adapters are added. |
| Generative response recovery | [response journal](reference/response-records.md), [process-loss tests](../tests/test_response_journal.py) | Present: complete JSON/HTTP errors and timed SSE captured before parsing; exact-request offline replay and stopped-owner recovery. | Retain complete/partial distinctions and independent usage when adding production retention or batching. |
| Cold model-step continuation | [model-step contract](reference/model-steps.md), [worker-loss tests](../tests/test_model_workflow.py) | Present: child/input/Session binding, full-history/purpose identity, automatic known-result selection and bounded physical attempts. Opt-in foreground control now preserves prefix/fallback and original generation turns. | Preserve frozen requests and current policy while adding remaining background, arbitrary hook and full scheduler state. |
| Native generative protocols | [client](../agent/model/client.py), [response](../agent/model/response.py) | Partial: generative transport is Chat Completions. Native Responses/Messages modalities, cache controls and replay items need complete adapter contracts. | Provider-specific fixtures retain opaque reasoning/tool replay, refusal, cancellation and usage. |
| Context reduction and forks | [compaction](../agent/context/compaction.py), [branches](reference/branches.md) | Present: linear summaries, immutable context forks, pinned cursors, source-bound handoffs and explicit adoption. Terminal tree navigation, cumulative file tracking and environment snapshots remain open. | Keep complete boundaries and source/publication lineage while adding navigation and environment state. |
| Background and prefix summaries | [background](../tests/test_background_compaction.py), [prefix](../tests/test_prefix_compaction.py) | Present: frozen eligible prefixes compose with background snapshots, fallback usage and cancellation. Provider cache gains remain unmeasured. | Live cached-token evidence before claiming cache performance; foreground recovery is opt-in; background recovery retains a separate ownership contract. |
| Interactive steering | [input journal](reference/interactive-inputs.md), [tests](../tests/test_inputs.py) | Present: durable distinct steering/follow-up admission, prefix-bound selection, typed history receipts and epoch recovery. Child activations now accept request steering; follow-ups use their own accepted input. CLI queue controls and batching modes remain open. | Exercise new delivery modes without weakening one activation budget or complete tool recovery. |
| Parked tool calls | [durable approvals](phase13-approvals.md), [task phases](reference/task-phases.md) | Partial: a call that needs a person's yes is stored and its worker may exit, and a phase task sleeps until a deadline or waits for other tasks. A tool of an ordinary run cannot park. In Pi Durable 1.6.0 (2026-11-20) `execute()` may return a sleep, until a time or a typed signal from outside, and holds no process until it is woken. | A parked call wakes once, on its signal or its deadline; a restart while it is parked runs no tool code, and a signal that came first is kept. |
| A goal kept across runs | [plans](phase10-planning.md), [always-on agents](phase22-always-on.md) | Absent: a plan lives in one process with its steps, a [done check](phase28-done-check.md) ends with its run, and what starts an always-on agent's next run is a clock, an event or a finished child. DSH keeps one goal a session as revisioned events, with a cap on its rounds, 256 by default, and leaves it disarmed after a restart until someone resumes it. Its store has "No independent evaluator". | A stored goal with a cap on its rounds, which something other than the worker declares met, and which a restart leaves disarmed. |
| Durable task phases | [phase journal](reference/task-phases.md), [tests](../tests/test_task_phases.py) | Present: JSON phase checkpoints, deadlines, injected clock and explicit bounded stopped-owner recovery. Schema migration and general execution-stack restoration remain open. | Migration fixtures preserve old versions and do not execute work on passive reopen. |
| Background phase dispatch | [phase scheduler](reference/phase-scheduler.md), [process-loss tests](../tests/test_scheduler_process.py) | Present: persistent capacity, exact-revision dispatch, task-side invocation tokens, cancelled-worker retention and explicit stopped-owner reconciliation. Sleeps retain deadlines without workers. | Preserve invocation and receipt boundaries while adding full ownership-graph restoration and cross-host dispatch. |
| Owned dependency waits | [wait contract](reference/dependency-waits.md), [process-loss tests](../tests/test_dependency_process.py) | Present: immutable phase owners, parked waits, held outcomes, owner-aware cycles, fail-fast owned joins and accepted child inputs. One worker runs two real model-backed children. | Restore and validate the complete mixed-journal graph without conflating phase joins, child/model recovery, publication or spend. This first stage covers one phase journal and one host. |
| Durable background summaries | [summary jobs](reference/compaction-jobs.md), [automatic runtime](reference/automatic-durable-summaries.md), [owned-control tests](../tests/test_automatic_summary_control.py) | Present: frozen source/requests, committed child/input binding, known output reuse and atomic source disposition. Automatic Agent thresholds retain foreground turn budgets and exact receipt checks. | Retain complete batches, prepared requests, current guards, consistent archives and independent Run/physical-spend ownership while adding dependency waits and ownership-graph restoration. |
| Child execution recovery | [child journal](reference/children.md), [tests](../tests/test_child_journal.py) | Present: membership, ordered accepted follow-ups, durable conversations, activation outcomes and parent outbox, and owned descendant trees; cross-host ownership remains open. | Stop/join old owners, retain descendant capacity across restart and prove cancellation propagation. |
| Swarm dependency dispatch | [dispatch bridge](reference/swarm-dispatch.md), [tests](../tests/test_swarm_dispatch.py) | Present: verified Board readiness, immutable dependencies, persistent worker slots, child-input dispatch and recoverable publication receipts. | Add cross-host execution without releasing uncertain workers or bypassing independent verification. |
| Failure and stale ownership | [scheduling](reference/swarm-scheduling.md), [tests](../tests/test_swarm_leases.py) | Present: journaled attempts, optional leases, cancellation fences and explicit uncertain-effect reconciliation. A lease cannot prove that an old process or effect stopped. | Prove worker ownership and cleanup before distributing execution across hosts. |
| Shared resource limits | [shared allowance](reference/shared-budget.md), [native decisions](reference/decisions.md#share-native-decision-admission-with-chat) | Present: persistent atomic reservations for parent, summary, child, native decisions and physical retries. Unknown usage blocks fresh admission. Estimates are not hard billing ceilings. | Keep every native adapter in its declared scope; resolve lost usage only with independent host evidence. |
| Cross-process traces | [trace journal](reference/tracing.md), [tests](../tests/test_tracing.py) | Present: durable parent carriers, cold activations, retry siblings, receipt links and linked shared work. OTLP export, metrics and a cross-host scheduler remain open. | Preserve accounting on trace failures and keep shared-work links distinct from parents. |
| Memory consolidation | [memory](../agent/ext/memory/memory.py), [Phase 6](phase6-context-engineering.md#where-saved-facts-sit-among-memorys-layers) | Partial: the model saves notes, and every note is the list each conversation starts with. No pass between sessions reads the stored transcripts to correct, merge or move notes, as the dreaming in [Anthropic's account](https://www.anthropic.com/research/components-of-agent-memory) does. | A pass that reads only stored sessions, names the transcript each change rests on and keeps the started-with list within its bound. |
| Reversible extension lifetime | [hooks](../agent/loop.py), [MCP shutdown](../agent/mcp/server.py) | Partial: Python composition and explicit cleanup, without a plugin mount/unmount graph. | Add owned registrations and exactly-once cleanup only for a concrete dynamic-unloading example. |
| Learned orchestration | [swarm guide](agent-swarms.md), [evaluation](phase5-evaluation.md) | Absent: scripted delegation does not reproduce a trained swarm orchestrator such as PARL. | Compare topology, outcomes, latency and total spend on the same task set and resource envelope. Training claims need a separate experiment. |
| Typed decision inference | [Phase 17](phase17-decisions.md), [native client](../agent/model/decisions.py), [saved outputs](reference/decision-results.md) | Present: text-only Jev, pplx and OpenAI predicate/choice/score adapters, validation, abstention, shared admission and durable native outputs. Multimodal support and live calibration remain open. | Held-out labeled evaluation before production thresholds; native modality fixtures before widening inputs. |

## What to build next

The Present rows above cover task phases, persistent child inputs, shared
allowances, request evidence, traces, context branches and verified swarm
dispatch. The gaps that remain are specific:

1. **Connect the durable runtime.** Each journal recovers its own records:
   responses, model steps, context control, owned trees, phases, summary jobs
   and dependency waits. Restore the complete mixed-journal ownership graph and
   arbitrary hook state while keeping those records independently owned.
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

The [source registry](../scripts/frontier_sources.json) records each reviewed
commit, the documents read, the date and the decisions they inform. Its
`repositories` hold the broad pins: Pi at `5131354` and DSH at `8bd0733`. Its
`scoped_reviews` record narrower reads at later commits, each limited to the
documents it lists. A scoped review does not advance a broad pin, because
unrelated telemetry, UI and persistence changes still need their own audit.

The scoped reviews, on 2026-11-04 except the last:

- **Owned trees.** Pi P2 at `707888e` and DSH at `fcc0ad4`, described in the
  [ownership reference](reference/child-tree.md#source-scope-and-evidence). The
  reporter implementation fixes the requesting branch per input. DSH's manager
  checks exact live callers and root instances, keeps creation ancestry and
  shares one activation pool; catalog names locate members without granting
  authority.
- **Input admission.** Pi at
  [707888e](https://github.com/earendil-works/pi/compare/51313540a462f5f865e277e4118a3fde76d12f1b...707888ece685778881c40d232880c5a0b93a12f1),
  32 commits beyond its registry pin. The 293-file comparison left the queue
  README and loop, and the compaction, extension and durable README contracts,
  unchanged. DSH at
  [fcc0ad4](https://github.com/deepseek-ai/deepseek-harness/compare/8bd073392eef6f54e921a093b95076248eb08cbb...fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159)
  is 260 commits ahead. The API returns only 250 commit records and 300 file
  records for that range, so absence from the list cannot prove a contract
  unchanged.
- **Generative responses.** DSH's architecture and conversation documents at
  `fcc0ad4`, for the [response journal](reference/response-records.md). DSH
  settles compact streams and keeps a process-local live stream, a different
  crash window from this per-line SQLite journal. Retaining an answer restores
  no credentials, environment, branch or external effects.
- **Model steps.** Pi Durable's conversation, model-attempt and tool-recovery
  contracts at `5131354`, the broad pin. Retaining outputs implies no scheduler
  parity.
- **Phase scheduling.** Pi at `4bb837c`, ten commits beyond the storage review
  at `55d3fda`. The specification delta only adds a `submission(id)` read
  interface; scheduler/abort section 5.4 and sleep/wakeup section 5.6 are
  byte-identical between the two pins. The implementation and newer P2/Chord
  changes were not audited, and upstream TypeScript tests were not run.
- **SQLite storage.** Pi Durable's commit paths, row and statement helpers and
  their tests at `55d3fda`, for [context recovery](reference/context-recovery.md).
- **Dependency waits.** Pi's structured-concurrency specification at `d57c2d2`,
  for [dependency waits](reference/dependency-waits.md); DSH's task DAG and
  subagent activation documents at `fcc0ad4`.
- **Parked calls and goals**, on 2026-12-31. The README and changelog of Pi
  Durable at [65caf26](https://github.com/earendil-works/pi/blob/65caf26a5a1b7304253c767b6c214742d8b68a92/packages/durable/README.md#tools-that-park),
  for signals, tools that park and gates, new in 1.6.0; and DSH's goal README at
  [c66d095](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/goal/goal/README.md),
  whose goal store is older than the broad pin. Neither implementation was read
  or run.

Show the pins or check them against the public repositories:

```bash
python3 scripts/check_frontier.py             # offline: show the reviewed pins
python3 scripts/check_frontier.py --check     # compare public repository HEADs
```

A changed HEAD means **review needed**; the relevant contract may be unchanged.
Read the pinned-to-current diff for the listed files, and inspect the
implementing code if a contract changes. Update the matrix, source pin and
acceptance tests together. An unsuccessful fetch remains unknown and exits
nonzero. The checker never rewrites review dates or pins and installs no
background schedule.

For API documentation, re-open the primary endpoint and model pages when adding
or changing an adapter. Record conflicting pages instead of silently borrowing
a limit from another vendor. Re-evaluate thresholds after a model, question,
class taxonomy, language or traffic distribution changes.

Continue with [agent swarms](agent-swarms.md), [decision models](phase17-decisions.md)
and the [implementation roadmap](../ROADMAP.md). Passing offline tests proves
these local contracts. It proves neither live-model quality nor a speedup.
