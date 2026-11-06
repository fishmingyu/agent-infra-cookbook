# When does an agent swarm help?

Revision: **2026-11-04**. A swarm combines task decomposition, bounded concurrent
workers, communication and a way to accept or reject their work. Worker count
alone says little about its usefulness.

## Predict the bottleneck

Three researchers can investigate three independent sources at once. Three
workers cannot independently run "read the ledger → approve the adjustment →
write the final balance" without respecting the dependencies. They also cannot
all publish over the same revision without a conflict policy.

For a fixed task graph, a useful latency lower bound is:

```text
elapsed >= max(critical-path duration, total worker work / worker capacity)
```

Actual elapsed time also includes orchestration, queueing, communication,
verification and retries. A busy lead model can itself become the sequential
resource. Total token cost includes every worker's repeated context, not just
the lead's final answer.

The [scaling-agent study, v3](https://arxiv.org/abs/2512.08296v3)
reports task-dependent gains and regressions across multiple topologies. It is
evidence to test architecture/task alignment, not a universal threshold for
when to spawn a worker.

## Four mechanisms that are often called swarm

| Pattern | Who coordinates? | Good question to ask | Main failure to test |
| --- | --- | --- | --- |
| Independent fan-out | Host runs isolated attempts and chooses/grades outcomes | Can several independent attempts improve coverage? | Correlated errors; multiplying cost without adding evidence |
| Lead and specialists | Lead delegates bounded subtasks and synthesizes | Can independent investigations return concise, sourced findings? | Lead becomes a bottleneck; duplicate searches; unverified summaries |
| Shared-board workers | Scheduler admits ready tasks; workers claim and publish | Can workers progress without overwriting one another? | Stale owner, dead claim, dependency release before verification |
| Learned orchestration | A trained controller chooses decomposition and allocation | Does training improve outcome per time or cost under fixed limits? | Treating more spawning as success; serial collapse; reward gaming |

[Anthropic's research system](https://www.anthropic.com/research/multi-agent-research-system)
is a primary example of a lead with parallel researchers. Its engineering
lessons emphasize task scope, usable tools, evaluation and recovery. Its
reported results are specific to that system and evaluation.

[Kimi K2.5's PARL description](https://www.kimi.com/en/blog/kimi-k2-5)
describes a trained orchestrator with frozen subagents and rewards targeting
both parallel behavior and task outcome. Implementing `spawn()` does not
reproduce that training. The [current Swarm help page](https://www.kimi.com/en/help/agent/agent-swarm)
describes a later K2.6 product; keep the historical K2.5 mechanism and current
product limits separate. No upstream throughput claim is attributed to this cookbook.

## Which control-plane contracts already exist?

[Swarm](reference/swarm-dispatch.md) connects the verified Board DAG to persistent
ChildJournal inputs. It reserves capacity, records the exact Board claim and
child input, retains activation outcomes and publishes only through independent
verification. A lost publication return can be reconciled from its receipt.

![Verified dependencies, worker reservation and durable child publication](assets/swarm-dispatch.svg)

The [dispatch experiment](../book/learn/swarm-dispatch.html) follows these
boundaries through nine conditions and 100 public-runtime checkpoints.
[Task-board scheduling](reference/swarm-scheduling.md) supplies revisioned
claims, optional leases, cancellation and uncertain-effect reconciliation.
A lease's expiry does not prove that a worker or an external operation stopped.

The [phase scheduler](reference/phase-scheduler.md) adds a different queue:
checkpointed phases and persisted sleep deadlines. It binds its worker to the
actual task-side invocation token before recovering a stopped phase. Its
[experiment](../book/learn/phase-scheduler.html) shows why revision+1 alone cannot
identify the caller. A sleeping phase uses no worker after settlement.

Keep phase capacity, child/DAG capacity and the shared model allowance in their
declared resource envelope when composing them. Separate pools do not establish
one global worker bound. The new phase example runs durable child activations
inside the same bounded handler threads and reuses known model output; it makes
no live-model throughput claim.

The reference [DSH Team DAG](https://github.com/deepseek-ai/deepseek-harness/blob/8bd073392eef6f54e921a093b95076248eb08cbb/docs/subsystems/agent-team.md)
separates task revisions, readiness and advisory write scopes from ordinary
subagent messaging. A task board and an inbox retain distinct delivery contracts.
Cross-host liveness, learned orchestration and equal-total-budget topology
quality still require their own implementation and evaluation evidence.

## Specify the durable boundaries before adding workers

| Boundary | Required state | Recovery rule | Evidence to retain |
| --- | --- | --- | --- |
| Admission | Stable task ID, immutable input, parent/root ID, policy version | Repeated admission returns the same task | Unique admission record committed before dispatch |
| Reservation | Scope, reservation ID, estimate, limit and status | Unknown spend keeps its reservation until reconciliation | Requested/settled/unknown usage separately |
| Claim | Worker identity, task revision and ownership epoch | Reclaim only under an explicit policy | New epoch fences old publication |
| Dispatch | Child identity and activation attempt | Restart distinguishes accepted from never admitted | Child admission linked to task and reservation |
| Completion | Outcome, artifact revision, verifier result and provenance | A completed task is not a claim that all external effects are known | Atomic task/artifact settlement or explicit uncertain state |
| Cancellation | Request, observed state and terminal outcome | Stop future admissions; active effects may still finish | A cancellation request is not proof of quiescence |
| Messaging | Message ID, sender, target and acknowledgment | Redelivery is possible; recipient processing is idempotent | Durable acceptance separate from display |

A lease timestamp can tell us that a claim expired. It cannot stop the old
worker from resuming later or undo an external write. Publication needs a
fencing token checked by the resource that accepts the write. If the external
system lacks fencing or idempotency, recovery must expose an unknown effect
and require reconciliation.

## Bound the communication graph

An all-to-all graph of `n` workers has `n(n-1)` directed links. That does not
mean every link sends a message, but it shows why unrestricted broadcasts can
grow faster than worker count. Prefer task-scoped requests and concise
artifact references. Keep the source artifact and provenance available for
verification instead of replacing every finding with a lossy summary.

Select worker capabilities in trusted host code. A message from another agent
is data, not authority to widen tools. Workspaces isolate drafts by convention;
the [sandbox](phase5-safety.md) must enforce process filesystem/network access.
The [capability layer](phase15-capabilities.md) checks actual tool arguments.

## Who owns a descendant after its creator becomes idle?

The [owned child tree](reference/child-tree.md) adds a local durable ownership
composition on the review branch. Creation parent/root ids stay stable; every
descendant activation uses the same capacity pool. The caller's invocation
scope ends when it returns, even if storing its outcome or slot hold fails.
The host explicitly dispatches queued descendants and reconciles stopped owners.

Each accepted input fixes its own result recipient. A first request from root
branch A retains A as its target after the UI shows B; a later request from B
can have a new target. Same-tree peer messages retain the real sender, while
subtree cancellation requires ancestry authority. Names locate member ids and
do not grant that authority. An inherited notice cannot acknowledge another
branch's outbox, and a copied database cannot stand in for the owned store.

Try [the ownership experiment](../book/learn/child-tree.html), then run
`examples.39_child_tree`. It uses real fixture tools and journal transitions,
with authored replies. Cross-host leases, external execution backends, automatic
cold-target wakeup and topology quality evaluation remain separate gaps.

## Compare topologies with the same job and budget

Use one task set, model/version, tool policy, environment and grading rubric.
Run a single-agent baseline, then independent fan-out, a lead with specialists
and a shared-board design. Match the total resource envelope, not just each
worker's per-run limit. Record:

- Verified task success and partial outcomes; count verifier errors separately.
- End-to-end latency, critical-path time, queue time and cleanup completion.
- Total model/summary/worker input and output usage, retries and unknown spend.
- Duplicate investigations, claim conflicts, stale publication rejections and
  work stranded behind failed prerequisites.
- Communication volume and lead context growth, with source provenance.
- Recovery under child death, parent death, cancellation, delayed messages,
  storage failure and repeated input admission.

Fixtures can pin a scheduler's invariants. They cannot establish model
decomposition quality, learned orchestration or a real speedup. See
[outcome evaluation](phase16-trajectory.md) for the existing grader seam.

## Run the current building blocks

```bash
uv run python -m examples.27_swarm_scheduling
uv run python -m examples.34_swarm_dispatch
uv run python -m examples.43_phase_scheduler
```

Predict whether a stale worker can overwrite a replacement, whether a committed
artifact needs another model request, and whether a sleeping phase needs a
thread. Then inspect the separate [lease tests](../tests/test_swarm_leases.py),
[dispatch tests](../tests/test_swarm_dispatch.py) and
[scheduler process tests](../tests/test_scheduler_process.py). These offline
contracts retain uncertainty for missing effects and preserve known results.

The next evaluation compares one agent, coordinated specialists and a verified
DAG on the same versioned tasks and total budget. Protocol tests alone cannot
establish decomposition quality, a trained orchestration policy or a speedup.

The [gap matrix](frontier-harnesses.md) and
[source update procedure](frontier-harnesses.md#keep-the-comparison-current)
track the remaining work and its evidence.
