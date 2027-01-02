# When does an agent swarm help?

Revised **2027-01-01**. In this cookbook a **swarm** is one task over many items:
[`run_swarm`](phase19-agent-swarm.md) starts a subagent for each item and returns
their answers to the parent in one table. Others use the word for several other
ways to arrange agents. This guide compares them.

**Can the workers talk to each other?** Check their tools. `run_swarm` gives
them no way to message each other. In a [Team](phase21-agent-teams.md), a worker
can send a result directly to a teammate. Even a team that runs one worker at a
time can do that.

## Predict the bottleneck

Three researchers can investigate three independent sources at once. Three
workers cannot independently run "read the ledger → approve the adjustment →
write the final balance" without respecting the dependencies. They also cannot
all publish over the same revision without a conflict policy.

For a fixed task graph, a useful latency lower bound is:

```text
elapsed >= max(critical-path duration, total worker work / worker capacity)
```

Elapsed time also includes orchestration, queueing, communication,
verification and retries. A busy lead model can itself become the sequential
resource. Total token cost includes every worker's repeated context, not just
the lead's final answer.

The [scaling-agent study, v3](https://arxiv.org/abs/2512.08296v3)
reports task-dependent gains and regressions across multiple topologies. It is
evidence to test architecture/task alignment, not a universal threshold for
when to spawn a worker.

## Two things called a swarm

First ask how many agents can act at once.

**Decentralized handoff.** One agent is active at a time. It passes control by
calling a transfer tool, and the next agent goes on over the same conversation
with its own instructions and tools.
[OpenAI Swarm](https://github.com/openai/swarm/blob/6af0b4caf37dca4526dfd98e9fbd8ce36e7eeb22/swarm/core.py#L280-L286)
introduced the name; the Agents SDK's handoffs, LangGraph Swarm, AutoGen's
[`Swarm` team](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/docs/src/user-guide/agentchat-user-guide/swarm.ipynb)
and ADK's `transfer_to_agent` follow the same idea. Nothing runs in parallel; as
[LangChain puts it](https://docs.langchain.com/oss/python/langchain/multi-agent),
"Handoffs executes sequentially". A handoff changes who answers, not how long
the work takes.

**Parallel workers.** Several agents work at once, each in a context of its
own, and their results are joined. Several mechanisms differ in who decides
what runs.

| Mechanism | Who decides what runs | How results are joined | Main failure to test | In this cookbook |
| --- | --- | --- | --- | --- |
| Template fan-out | One call or script: the same task for each item | One table or list, in item order | Correlated errors; cost multiplied by the items without more evidence | [Agent swarm](phase19-agent-swarm.md) |
| Orchestrator-worker | A lead model, call by call, writing each worker's task | The lead reads each result and synthesizes | The lead becomes the bottleneck; duplicate searches; unverified summaries | [Subagents](phase5-subagents.md) |
| Dynamic workflow | A lead writes a program that creates workers and routes their outputs | The program passes fields between stages and decides what to retry | The program overlooks an input or drops a field | [Programmatic tools](phase12-programmatic.md) shows control flow over tools. It has no worker SDK. |
| Teams | A lead and members, over a shared task list and messages | Completing a task releases its dependents | Stale owner, dead claim, dependency released before verification | [`Team`](phase21-agent-teams.md): members message each other and share the [Board](phase14-coordination.md)'s task list; [swarm dispatch](reference/swarm-dispatch.md) runs durable workers over the same Board |
| Learned orchestration | A trained controller chooses decomposition and allocation | The controller, from the workers' outputs | Treating more spawning as success; serial collapse; reward gaming | none: a scripted `spawn()` is not a trained policy |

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

### How the harnesses implement them

Read on 2026-11-25, at the commits linked; Claude Code and Cursor are closed
source, so their rows cite their documentation. A dash means the source read
documents no such feature.

| System | Handoff | Template fan-out | Orchestrator-worker | Team |
| --- | --- | --- | --- | --- |
| Claude Code | — | [workflows](https://code.claude.com/docs/en/workflows): a script's `pipeline(items, fn)`, 16 agents at once by default | [`Agent`](https://code.claude.com/docs/en/sub-agents): in the background by default, 20 at once, up to three levels deep | [agent teams](https://code.claude.com/docs/en/agent-teams): a mailbox per agent and a shared task list whose claims are locked |
| Codex CLI, [9e51c74](https://github.com/openai/codex/blob/9e51c745e2943abf8ab5cc7fc241a907672042f0/codex-rs/core/src/tools/handlers/multi_agents_spec.rs) | — | — | `spawn_agent`, `wait_agent` and a mailbox per thread; three children by default, which may start their own | an experimental [message board](https://github.com/openai/codex/blob/9e51c745e2943abf8ab5cc7fc241a907672042f0/codex-rs/ext/agent-message-board/README.md), off by default |
| Gemini CLI, [60f8082](https://github.com/google-gemini/gemini-cli/blob/60f8082b14ffa7f10b608270232f3f57b5abbec8/docs/core/subagents.md) | — | — | `invoke_agent`; a subagent cannot call subagents | — |
| OpenCode, [2820f6a](https://github.com/anomalyco/opencode/blob/2820f6a9a5c1b1a53a95686592ee0aac8e2a6463/packages/core/src/tool/plugin/subagent.ts) | — | code mode's [`agent()`](https://github.com/anomalyco/opencode/blob/2820f6a9a5c1b1a53a95686592ee0aac8e2a6463/packages/core/src/codemode/agents.ts): 16 at once, 100 a script | `subagent`: a background child session, one level deep | — |
| Kimi Code, [14affd1](https://github.com/MoonshotAI/kimi-code/blob/14affd12d5147b7dc13ed1f0437a149d773e4f9a/docs/en/reference/tools.md) | — | `AgentSwarm(prompt_template, items)`: up to 128 a call, one aggregated report | `Agent`, in the foreground or background | [Tower](https://github.com/MoonshotAI/kimi-code/blob/14affd12d5147b7dc13ed1f0437a149d773e4f9a/docs/en/guides/tower.md): missions, each with a worktree, a review and a merge |
| Cursor | — | — | the [Task tool](https://cursor.com/docs/subagents): two levels, optionally in a worktree or a cloud VM | — |
| DeepSeek Harness, [4b399c3](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/team/agent-team/README.md) | — | — | `subagent` or `subagent_fork`, eight active per tree | Teams: `team_task_*` with compare-and-set revisions over the subagent tree |
| Pi, [db79712](https://github.com/earendil-works/pi/blob/db79712854e5154f48f10564c3f235abadfcefdc/packages/coding-agent/examples/extensions/subagent/README.md) | — | the example extension's parallel mode: 8 tasks, 4 at once, a `pi` process each | the same extension's single mode | — |
| OpenAI Agents SDK, [6afdd47](https://github.com/openai/openai-agents-python/blob/6afdd47b4fab14d61e0e6f7c002e6ec9b36fcd71/src/agents/handoffs/__init__.py#L224-L240) | `transfer_to_<agent>`; of several in one response, the first wins | `asyncio.gather` in your own code, as its [guide](https://github.com/openai/openai-agents-python/blob/6afdd47b4fab14d61e0e6f7c002e6ec9b36fcd71/docs/multi_agent.md) shows | [`Agent.as_tool`](https://github.com/openai/openai-agents-python/blob/6afdd47b4fab14d61e0e6f7c002e6ec9b36fcd71/src/agents/agent.py#L646-L707) | — |
| LangGraph Swarm, [8956b13](https://github.com/langchain-ai/langgraph-swarm-py/blob/8956b138bbb475b00c98d040176dbb8da667c612/langgraph_swarm/handoff.py#L43-L96) | `Command(goto=…, graph=PARENT)`, with `active_agent` kept in state | — | — | — |
| Google ADK, [03725e8](https://github.com/google/adk-python/blob/03725e8c67ca27b2c07569797a0c18e867e0b217/src/google/adk/tools/transfer_to_agent_tool.py#L49-L118) | `transfer_to_agent`, with an enum of the agents it may reach | [`_ParallelWorker`](https://github.com/google/adk-python/blob/03725e8c67ca27b2c07569797a0c18e867e0b217/src/google/adk/workflow/_parallel_worker.py#L69-L85): a node per item of its input | `AgentTool`, or a sub-agent in `single_turn` mode | — |

In each parallel mechanism a worker is a model loop with a context window of
its own, started from a task its parent writes. Copying the parent's history
instead is an option in Claude Code and DeepSeek Harness, and the default of
Codex's current tools. The [template fan-out in Agent swarm](phase19-agent-swarm.md)
builds the smallest of these mechanisms on the cookbook's subagents.

## How soon can one worker change another's plan?

A travel clerk and a meals clerk total July's expenses. Receipt 42, a hotel bill
with a dinner on it, is on both lists. The travel clerk has read it. Can the
meals clerk use what it says before it reads the receipt itself? With
`run_swarm` alone it cannot. The table comes only when both clerks have stopped,
and by then both have read receipt 42.

[Example 84](../examples/84_message_an_agent.py) runs the two clerks three times.
With no message, receipt 42 is read twice. With a message that reaches the meals
clerk in time, it is read once. With the same message sent too late, it is read
twice. There the travel clerk's task says which receipts the meals clerk has, so
it knows whom to write to. Among many clerks it often cannot tell whom a finding
helps.

[Letta's December 29 study](https://www.letta.com/blog/studying-swarm-architectures/)
compared three designs. In each a lead divides up the work. They differ in who
decides where a finding goes. On a shared channel each worker picks what it
reads. A lead chooses whom to tell. A script has it decided before the work
starts. Here is the way each could carry the same finding in our example.

| Way | Design tested | How the meals clerk learns what receipt 42 says | What to check |
| --- | --- | --- | --- |
| A shared channel | Message Board · SwarmChat | The travel clerk posts it, and the meals clerk reads the channel while both work. | Did the meals clerk read the post before it read the receipt? |
| Through the lead | Metaharness · DeepSeek Harness SuperAgent | The travel clerk reports it to the lead, and the lead passes it on to the meals clerk, which has a session of its own. | Did the lead pass it on in time, and whole? |
| By a script | Dynamic Workflows · Letta Code | The lead writes a program that puts the travel clerk's answer into the meals clerk's task. | Is receipt 42 in that task? How long did the meals clerk wait for it? |

Count the reads of receipt 42 and measure elapsed time separately. Waiting for
the travel clerk may save a read and still delay the report. The parent's final
task is the same either way. It must count receipt 42 once.

The cookbook's [team example](../examples/53_agent_team.py) shows addressed
messages between workers. Its [Board](phase14-coordination.md) also tracks who
may publish each task's result. A task claim alone tells us nothing about
whether a worker read a message. [Example 51](../examples/51_agent_swarm.py)
needs neither mechanism because its categories are independent.

### What the two tests measured

Letta kept one model across the lead and workers within a run. The three
main models were Claude Opus 5.5, GPT-6.3 Astra and Gemini 4 Neon.

- **Inference optimization.** Teams had six hours on eight B300 GPUs to
  improve vLLM. The score was the gain in decoding speed over a fixed
  baseline on a replay of 170 requests. With Opus, mean gains spanned
  +12.6% to +42.3% across harnesses. That is a 29.7 percentage point
  spread in the improvement. Message Board led with each model. One
  worker wrote an idea to a teammate and had a reply in 37 seconds: that code
  path never runs. Another reply came in 9 seconds: the same part had already
  been sped up in a different way.
- **FrontierMemory v1.2.** Teams had an hour to turn past runs into files.
  A separate agent used them on new tasks. With Gemini, Message Board
  reached 57.8% at $32 and Dynamic Workflows reached 66.7% at $65. The
  higher pass rate came with $33 more spend. In some Astra runs the
  generated program failed to assign all the histories.

Metaharness trailed on both tasks. A program can expose the work to be
done up front, while long-lived chats accumulate context. The study changed
whole harnesses, including worker lifetimes and tools. Its traces suggest
why a timely message helped. To isolate that effect, turn messages between
workers on and off in the same harness and compare verified results at equal cost.

A separate comparison in the [same study](https://www.letta.com/blog/studying-swarm-architectures/)
asks whether a swarm helps a smaller model catch up. Under Dynamic Workflows,
the decoding gain increased from 6.8% to 11.3% for DeepSeek-V4.1-Flash
and from 13.7% to 33.6% for Astra. The gap widened from 6.9 to 22.3 points
on this task. Test the model and its coordination code together.

### What to vary next

These studies change different parts of the design. The last column turns
each finding into a test for the report assistant.

| Source | What changed | Test on the report |
| --- | --- | --- |
| [What Do Additional Agents Buy?](https://arxiv.org/abs/2612.28759) · Dec 17, 2026 | On Sonnet 5 and Gemini 3.8 Flash, an optimized single agent matched or beat the teams tested with comparable inference compute. | Give one agent the same steps, tools and budget. Keep the separate contexts only if they improve the result or meet a deadline. |
| [Swarm Harnesses](https://www.letta.com/blog/swarm-harness/) · Dec 16, 2026 | Letta also tried mixed models with four workers and shared memory. This earlier test had its own setup. | Keep the team fixed and change only the checker's model. Count its cost and errors separately. |
| [The political economy of multi-agent governance](https://www.anthropic.com/research/multi-agent-governance) · Dec 9, 2026 | In a simulation a silent owner stalled an exclusive claim. Expiring the claim let another assistant finish. | Stop a worker after a read and again after a send. [Example 27](../examples/27_swarm_scheduling.py) shows why recovery differs. |
| [WorkflowArena](https://arxiv.org/abs/2611.12856) · Nov 2026 | On a subset of tasks the authors held executors fixed and changed who wrote the workflow. Worker performance depended on that plan. | Replay two programs with the same clerks. Verify that every receipt ID appears once and every claimed total has evidence. |
| [DeLM](https://arxiv.org/abs/2606.10662v3) · Oct 2026 revision | Peers claim from a queue and publish findings into shared context without a central lead. | Let the next free checker claim the report. Can it find the receipt without a hand-written summary? |
| [ScaleMAS](https://arxiv.org/abs/2610.16120) · Oct 2026 | Agents publish linked messages and retrieve a bounded set of hits per search. | Add many near-duplicate notes about last month's travel. Can the meals clerk still find what the travel clerk posted on receipt 42? |

## Which control-plane contracts already exist?

[Agent swarm](phase19-agent-swarm.md) is the in-memory end: `run_swarm` starts
one child per item through `Subagents`, within their one `max_running` bound,
and returns one table in item order. Nothing about it survives a restart.

[Agent teams](phase21-agent-teams.md) put a lead and named teammates over one
Board. Each teammate keeps its Session between runs, and its mail reaches it
through its loop's `inbox` before the next request. The team lives in one
process; a restart loses its threads and Sessions.

[Swarm dispatch](reference/swarm-dispatch.md) connects the verified Board DAG to persistent
ChildJournal inputs. It reserves capacity, records the exact Board claim and
child input, retains activation outcomes and publishes only through independent
verification. A lost publication return can be reconciled from its receipt.

![Verified dependencies, worker reservation and durable child publication](assets/swarm-dispatch.svg)

[Task-board scheduling](reference/swarm-scheduling.md) supplies revisioned
claims, optional leases, cancellation and uncertain-effect reconciliation.
A lease's expiry does not prove that a worker or an external operation stopped.

The [phase scheduler](reference/phase-scheduler.md) adds a different queue:
phases saved at checkpoints, and sleep deadlines saved with them. Before it
recovers a stopped phase, it binds its worker to the invocation token the task
side saved, because the next revision number alone cannot identify the caller.
Once a sleeping phase is settled, it holds no worker.

When you combine them, keep phase capacity, child and DAG capacity and the shared model
allowance within the resources you declared: separate pools do not make one
bound on all workers. [Example 43](../examples/43_phase_scheduler.py) runs
durable child activations inside the same bounded handler threads and reuses
known model output; it makes no claim about a live model's throughput.

DeepSeek Harness's
[team contract](https://github.com/deepseek-ai/deepseek-harness/blob/8bd073392eef6f54e921a093b95076248eb08cbb/docs/subsystems/agent-team.md)
at `8bd0733`, the commit the [gap audit](frontier-harnesses.md) pinned on
2026-11-04, keeps task revisions, readiness and advisory write scopes apart from
ordinary subagent messages. A task board and an inbox keep distinct delivery
contracts.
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
The [capability layer](phase15-capabilities.md) checks the arguments of each tool call.

## Who owns a descendant after its creator becomes idle?

The [owned child tree](reference/child-tree.md) adds a local durable ownership
composition. Creation parent/root ids stay stable; every
descendant activation uses the same capacity pool. The caller's invocation
scope ends when it returns, even if storing its outcome or slot hold fails.
The host explicitly dispatches queued descendants and reconciles stopped owners.

Each accepted input fixes its own result recipient. A first request from root
branch A retains A as its target after the UI shows B; a later request from B
can have a new target. Same-tree peer messages retain the real sender, while
subtree cancellation requires ancestry authority. Names locate member ids and
do not grant that authority. An inherited notice cannot acknowledge another
branch's outbox, and a copied database cannot stand in for the owned store.

Run `examples.39_child_tree`. It uses real fixture tools and journal transitions,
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
uv run python -m examples.51_agent_swarm
uv run python -m examples.84_message_an_agent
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
