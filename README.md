<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/banner-dark.svg">
    <img alt="Agent Infra Cookbook" src="docs/assets/readme/banner-light.svg" width="480">
  </picture>
</p>

<p align="center">
  English · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  Learn how agents work by building one: an agent runtime in Python's standard library, one layer at a time.
</p>

<p align="center">
  <a href="https://fishmingyu.github.io/agent-infra-cookbook/"><img alt="Read The Agent Lab" src="docs/assets/readme/badge-agent-lab.svg" height="28"></a>
  &nbsp;
  <a href="https://discord.com/invite/AtrukE7Jpx"><img alt="Join our Discord" src="docs/assets/readme/badge-discord.svg" height="28"></a>
</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#the-agent-lab">The Agent Lab</a> ·
  <a href="#chapters-by-stage">Chapters</a> ·
  <a href="#how-the-code-is-organized">Code layout</a> ·
  <a href="#community">Community</a>
</p>

<p align="center">
  <a href="https://fishmingyu.github.io/agent-infra-cookbook/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/lab-home-dark.webp">
      <img alt="The Agent Lab home page: the runtime map with its parts, and the thirteen stages of the course" src="docs/assets/readme/lab-home-light.webp" width="880">
    </picture>
  </a>
</p>

The cookbook builds the infrastructure behind an agent: HTTP model calls, streaming, tools, the agent loop,
sessions and compaction, sandboxes, subagents, MCP, durable runs, and agents that improve their own prompts and code.
Each chapter adds one layer, with a doc, runnable examples and tests. The `agent` package has no runtime dependencies
and no provider SDK, so every line between your prompt and the model is code you can read.

## Quickstart

You need Python 3.10+ and [uv](https://docs.astral.sh/uv/getting-started/installation/). On Windows, work inside
[WSL](https://learn.microsoft.com/windows/wsl/install): some examples, such as those that run shell commands, need Linux
or macOS.

```bash
git clone https://github.com/fishmingyu/agent-infra-cookbook.git
cd agent-infra-cookbook
uv sync
uv run python -m examples.04_agent_loop --offline
```

A scripted model calls real Python tools and answers `(2 + 3) + (4 + 5) = 14.` in three turns, with no API key.
Without uv, run `python3 -m examples.04_agent_loop --offline` in your own environment.

To write an agent yourself before you read this one, follow [An agent in one file](docs/one-file-agent.md): 70 lines,
in four steps that each run.

### Use a live model

Put an [OpenRouter](https://openrouter.ai/) key in a `.env` file at the repository root; git ignores it.

```dotenv
OPENROUTER_API_KEY=sk-or-...
```

```bash
uv run python -m examples.01_chat   # one request
uv run python -m agent              # the CLI
```

The CLI streams the answer, tool calls and reasoning, and saves each conversation in `sessions.db`. It works in a
workspace, by default the current directory, whose `AGENTS.md` joins its system prompt
([why](docs/phase3-agent-loop.md#the-projects-instructions)). Shell commands run read-only and offline in bubblewrap on
Linux or Seatbelt on macOS, or in Docker with `--sandbox docker`. Without a sandbox, under `--sandbox none` or when
neither can start, the CLI asks before each command.

| Option | What it does |
| --- | --- |
| `--write` | Let commands write to the workspace |
| `--network`, `--allow-domain D` | Let commands reach the network, asking before each one, or reach only domain `D`, without asking |
| `--session-id ID` | Reopen a conversation; in the chat, `/session` lists them and `/session ID` switches |
| `--memory memory.json` | Keep facts between conversations, asking before each save; at 70% of the window, a reminder to save before compaction |
| `--no-project-instructions` | Leave the workspace's `AGENTS.md` out of the system prompt |
| `--events` | Run one request from standard input and print it as JSON events, for [a program that drives this agent](docs/phase27-orchestration.md#this-cookbooks-agent-as-a-worker) |
| `--mcp .mcp.json` | Connect MCP servers and load their tool schemas on demand ([how](docs/reference/tool-discovery.md)); `--mcp-tool-search auto` loads them upfront while they fit, and a server with `lazy_start` starts on its first call ([how](docs/phase5-mcp.md#load-servers-eagerly-or-lazily)) |

`OPENROUTER_MODEL` picks the model and `OPENROUTER_BASE_URL` another Chat Completions endpoint; `--help` lists
every option.

## The Agent Lab

[The Agent Lab](https://fishmingyu.github.io/agent-infra-cookbook/) is the course built on this code: interactive
lessons in thirteen stages, from one model request to an agent that improves itself; the
[learning path](docs/learning-path.md) splits them into a core path and optional deep dives. Each lesson has a figure
you can play, the code behind it and an example to run, and each stage ends with a checkpoint that applies its idea
to one report assistant. The lessons need no API key; only the first lesson's example calls a real model. All lessons,
including the optional deep dives, and the research cases are also
[in Chinese](https://fishmingyu.github.io/agent-infra-cookbook/zh/).

Start with [Talk to an LLM](https://fishmingyu.github.io/agent-infra-cookbook/learn/request.html): compose a request,
then read its JSON body, the response and the stream of events. To build and serve the book yourself, see
[book/README.md](book/README.md).

## Chapters by stage

Each chapter's file name keeps a phase number, which records the order the code was built in; the book teaches the
same code in thirteen stages. Each row below names a chapter that teaches part of a stage, what it builds and the examples
it runs, so a chapter can appear in more than one stage. For a first read, the [learning path](docs/learning-path.md)
lists the core lessons in order.

| Stage | Chapter | What you build | Examples |
| --- | --- | --- | --- |
| 1. Basic agent | [Model requests](docs/phase1-model.md) | Requests, response parsing, message history, streaming and retries | [`01`](examples/01_chat.py) [`02`](examples/02_stream.py) [`66`](examples/66_message_history.py) [`67`](examples/67_stream_pieces.py) [`54`](examples/54_retries.py) |
|  | [Tools](docs/phase2-tools.md) | Function schemas and tool execution | [`03`](examples/03_tools.py) |
|  | [An agent in one file](docs/one-file-agent.md) | A model call, memory, one tool and the loop, in 70 lines of your own | [`88`](examples/88_one_file_agent.py) |
|  | [The agent loop](docs/phase3-agent-loop.md) | Feed tool results back until the model stops, under one system prompt | [`04`](examples/04_agent_loop.py) [`05`](examples/05_web_tools.py) [`47`](examples/47_system_prompt.py) |
|  | [Context engineering](docs/phase6-context-engineering.md) | A final answer that matches a JSON schema | [`13`](examples/13_output.py) |
| 2. Context and memory | [Context and sessions](docs/phase4-context.md) | Keep sessions, compact them, fork histories and resume saved summaries | [`06`](examples/06_session.py) [`07`](examples/07_observe.py) [`28`](examples/28_compaction.py) [`37`](examples/37_branches.py) [`42`](examples/42_context_recovery.py) |
|  | [Context engineering](docs/phase6-context-engineering.md) | A prefix the prompt cache can reuse, and facts kept between conversations | [`55`](examples/55_prompt_cache.py) [`14`](examples/14_memory.py) [`73`](examples/73_memory_flush.py) |
|  | [Retrieval memory](docs/phase11-retrieval.md) | Scoped search over saved facts and documents, and search indexes | [`19`](examples/19_retrieval.py) [`49`](examples/49_documents.py) [`58`](examples/58_search_index.py) |
| 3. Extensions | [Context engineering](docs/phase6-context-engineering.md) | Hooks that change one request or tool call, and the request pipeline | [`12`](examples/12_context.py) [`48`](examples/48_request_pipeline.py) |
|  | [Skills and discovery](docs/phase9-skills.md) | Skills the model reads only when it needs them | [`17`](examples/17_skills.py) |
|  | [MCP client](docs/phase5-mcp.md) | MCP connections and on-demand tool schemas | [`11`](examples/11_mcp.py) [`25`](examples/25_mcp_discovery.py) |
| 4. Safety and permissions | [Sandbox and safety](docs/phase5-safety.md) | Tool approval, address checks, sandboxed commands and isolation levels | [`08`](examples/08_safety.py) [`70`](examples/70_isolation.py) |
|  | [Injection and authority](docs/phase15-capabilities.md) | Track untrusted data and check capabilities when a tool runs | [`23`](examples/23_capabilities.py) |
| 5. Coding agents | [Coding workspace](docs/phase18-workspace.md) | Read, edit and run commands in one workspace, with undo | [`50`](examples/50_workspace.py) [`59`](examples/59_workspace_layers.py) [`68`](examples/68_commands.py) |
| 6. Verification | [Done checks](docs/phase28-done-check.md) | A check of the application's own that the runtime runs on every final answer, and that sends a failing one back | [`83`](examples/83_done_check.py) |
|  | [Plans and verification](docs/phase10-planning.md) | Steps that unlock once the steps they need pass their checks, and a plan the model writes in plan mode | [`18`](examples/18_planning.py) [`72`](examples/72_plan_mode.py) |
| 7. Long-running work | [Durable execution](docs/phase8-durable.md) | A journal that lets a run, its children and its summaries survive a restart | [`16`](examples/16_durable.py) [`31`](examples/31_task_phases.py) [`38`](examples/38_interactive_inputs.py) [`39`](examples/39_child_tree.py) [`40`](examples/40_response_records.py) [`41`](examples/41_model_steps.py) [`43`](examples/43_phase_scheduler.py) [`44`](examples/44_compaction_jobs.py) [`45`](examples/45_automatic_summaries.py) [`46`](examples/46_dependency_waits.py) |
|  | [Durable approvals](docs/phase13-approvals.md) | Save a pending approval, bound to the exact operation it allows | [`21`](examples/21_approvals.py) |
|  | [Always-on agents](docs/phase22-always-on.md) | Wake on a schedule, an event or a finished child | [`57`](examples/57_always_on.py) |
| 8. Tools at scale | [Skills and discovery](docs/phase9-skills.md) | Tool definitions the model gets only from a search | [`69`](examples/69_tool_search.py) |
|  | [MCP client](docs/phase5-mcp.md#load-servers-eagerly-or-lazily) | MCP servers whose tools load upfront or by search, and a server started by the call that needs it | [`74`](examples/74_mcp_loading.py) |
|  | [Programmatic tools](docs/phase12-programmatic.md) | Let bounded code call tools, under the same tool policy | [`20`](examples/20_programmatic.py) |
|  | [Asynchronous tools](docs/phase7-async-tools.md) | Background tools whose results arrive at the next request | [`15`](examples/15_async_tools.py) |
| 9. Between two agents | [Subagents](docs/phase5-subagents.md) | Children that work in the background and report to their parent | [`10`](examples/10_subagents.py) [`56`](examples/56_async_subagents.py) [`32`](examples/32_durable_children.py) |
|  | [Handoffs](docs/phase20-handoffs.md) | Pass one conversation between agents, each with its own instructions and tools | [`52`](examples/52_handoffs.py) |
|  | [Agent teams](docs/phase21-agent-teams.md#one-message-between-two-agents) | Messages from one agent to another, which each reads before its next request | [`84`](examples/84_message_an_agent.py) |
|  | [Shared state](docs/phase14-coordination.md) | One record that several agents write, which refuses a write from an old revision | [`22`](examples/22_coordination.py) |
| 10. Many agents | [Agent swarm](docs/phase19-agent-swarm.md) | One task over many items, a few children at a time | [`51`](examples/51_agent_swarm.py) |
|  | [Agent teams](docs/phase21-agent-teams.md) | A lead with named teammates who share a task list | [`53`](examples/53_agent_team.py) |
|  | [Shared model budget](docs/reference/shared-budget.md) | One token allowance that a run and its children draw on | [`29`](examples/29_shared_budget.py) |
| 11. Outside agents | [Remote agents](docs/phase26-remote-agents.md) | Serve an agent over A2A, and reach one as a child | [`75`](examples/75_a2a.py) |
|  | [Orchestration](docs/phase27-orchestration.md) | Drive a harness, such as Claude Code, the Codex CLI or this cookbook's own agent, as a worker process; run several on one repository, a worktree for each; let a worker ask a person or another worker and go on from the answer; bring their branches together through a merge queue that reviews, merges and checks one at a time; pass one conversation between two harnesses | [`76`](examples/76_drive_harness.py), [`77`](examples/77_isolate_workers.py), [`78`](examples/78_merge_queue.py), [`79`](examples/79_call_orchestrator.py), [`80`](examples/80_ask_a_worker.py), [`81`](examples/81_switch_harnesses.py), [`82`](examples/82_own_agent_worker.py) |
| 12. Evaluation | [Evaluation](docs/phase5-evaluation.md) | Versioned tasks, repeated trials, pass rates and usage | [`86`](examples/86_repeated_trials.py) [`09`](examples/09_eval.py) |
|  | [Outcomes and resource evidence](docs/phase16-trajectory.md) | Grades, the record of each trial, rebuilt requests, and traces that follow a run across processes | [`24`](examples/24_trajectory.py) [`33`](examples/33_request_evidence.py) [`36`](examples/36_tracing.py) |
|  | [Benchmarks](docs/phase25-benchmarks.md) | Test a grader on agents whose grade is known, then grade a patch, or the final state a run leaves | [`87`](examples/87_test_the_grader.py) [`64`](examples/64_resolved.py) [`65`](examples/65_final_state.py) |
| 13. Self-improvement | [Prompts and skills from experience](docs/phase23-prompts-and-skills.md) | One loop that keeps a change only when a grader scores it better, for a prompt and for skills | [`60`](examples/60_optimize_prompt.py) [`61`](examples/61_skills_from_experience.py) |
|  | [Evolve programs and tools](docs/phase24-evolve-programs.md) | Evolve code, even the agent's own tool, against a grader it cannot reach; keep one of each kind in a MAP-Elites grid | [`62`](examples/62_evolve_program.py) [`63`](examples/63_self_edit.py) [`71`](examples/71_map_elites.py) |
|  | [Recursive self-improvement](docs/phase29-recursive-improvement.md) | Improve the instructions that rewrite an agent's prompt, and test each new set from the same starting agent | [`85`](examples/85_improve_the_proposer.py) |

[Decision models](docs/phase17-decisions.md), validated decisions whose results survive a restart, has no lesson; its
examples are [`26`](examples/26_decisions.py) [`30`](examples/30_decision_budget.py)
[`35`](examples/35_decision_results.py). The learning path lists it with the rest of the
[runtime the course does not teach](docs/learning-path.md#runtime-the-course-does-not-teach).

Run an example by its file name, such as `uv run python -m examples.66_message_history`. All of them run offline except
`01_chat` and `02_stream`; `03` to `06`, `09` and `47` take `--offline`, and without it they call the live model. `62`
and `63` also need bubblewrap or Seatbelt.

## How the code is organized

```text
agent/
  errors.py  messages.py  http.py   the vocabulary every layer shares
  model/      talk to the model: HTTP client, response parsing, streaming
  tools/      what the model can do: registry, web, workspace files, shell/ with its sandboxes
  mcp/        MCP servers over stdio or HTTP, started together or lazily: their tools, resources and prompts
  context/    what the model sees: sessions and branches, compaction and its publication receipts,
              request configuration, control checkpoints
  loop.py     one run: request, run the tool calls, feed the results back
  runtime.py  Agent: the loop, with a session and context control
  ext/        built on the runtime, a package for each kind of work:
    memory/         saved facts, retrieval and search indexes
    safety/         capabilities, and provenance for untrusted data
    scale/          skills and tool discovery, programs, asynchronous tools
    agents/         subagents, swarms, handoffs, teams, coordination, remote agents over A2A
    long_running/   durable tools and approvals, steering, plans, always-on agents, tracing
    workspace/      checkpoints and layers
    evaluation/     tasks and trials, coding benchmarks, budgets, routing
    verification/   checks the app runs on an answer before it stands
    improve/        prompts, skills, programs and the proposer itself, kept against a grader
    orchestration/  outside harnesses driven as worker processes, and the agent that directs them
    scheduling/     durable phase tasks, owned children, swarm dispatch
    recovery/       request and response evidence, model steps, summary jobs
    decisions/      native decisions and their journal
  cli.py      python -m agent
```

Each layer imports only from the layers listed before it, and [test_layers.py](tests/test_layers.py) checks this.
The [design](docs/design.md) says what each layer owns, where values are checked and where to extend it.

Run the tests with `uv run python -m pytest`. They use scripted models and local HTTP servers, so they need no key.

## Community

<a href="https://discord.com/invite/AtrukE7Jpx"><img alt="Join our Discord" src="docs/assets/readme/badge-discord.svg" height="28"></a>

Ask a question, share what you built on the runtime, or tell us which lesson lost you or what was hard to read on
[Discord](https://discord.com/invite/AtrukE7Jpx). Bugs and doc fixes go in
[issues](https://github.com/fishmingyu/agent-infra-cookbook/issues).

Contributions are welcome, and new lessons, phases and examples most of all. [CONTRIBUTING.md](CONTRIBUTING.md) says
how to set up and which constraints a pull request keeps.

## License

[MIT](LICENSE). The book's fonts and icons keep their own licenses:
[the fonts' OFL](book/learn/lab-fonts-OFL.txt) and [Lucide's](book/learn/lucide-LICENSE.txt).
