<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/banner-dark.svg">
    <img alt="Agent Infra Cookbook" src="docs/assets/readme/banner-light.svg" width="480">
  </picture>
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
  <a href="#phases">Phases</a> ·
  <a href="#how-the-code-is-organized">Code layout</a> ·
  <a href="#community">Community</a>
</p>

<p align="center">
  <a href="https://fishmingyu.github.io/agent-infra-cookbook/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/lab-home-dark.webp">
      <img alt="The Agent Lab home page: the runtime map with its parts, and the ten stages of the course" src="docs/assets/readme/lab-home-light.webp" width="880">
    </picture>
  </a>
</p>

The cookbook builds the infrastructure behind an agent: HTTP model calls, streaming, tools, the agent loop,
sessions and compaction, sandboxes, subagents, MCP, durable runs, and agents that improve their own prompts and code.
Each phase adds one layer, with a doc, a runnable example and tests. The `agent` package has no runtime dependencies
and no provider SDK, so every line between your prompt and the model is code you can read.

## Quickstart

You need Python 3.10+ and [uv](https://docs.astral.sh/uv/getting-started/installation/).

```bash
git clone https://github.com/fishmingyu/agent-infra-cookbook.git
cd agent-infra-cookbook
uv sync
uv run python -m examples.04_agent_loop --offline
```

A scripted model calls real Python tools and answers `(2 + 3) + (4 + 5) = 14.` in three turns, with no API key.
Without uv, run `python -m examples.04_agent_loop --offline` in your own environment.

### Use a live model

Put an [OpenRouter](https://openrouter.ai/) key in a `.env` file at the repository root; git ignores it.

```dotenv
OPENROUTER_API_KEY=sk-or-...
```

```bash
uv run python -m examples.01_chat   # one request
uv run python -m agent              # the CLI
```

The CLI streams the answer, tool calls and reasoning, and saves each conversation in `sessions.db`. Shell commands run
in bubblewrap, Seatbelt or Docker, read-only and offline; with `--sandbox none`, it asks before each one.

| Option | What it does |
| --- | --- |
| `--write` | Let commands write to the workspace |
| `--network`, `--allow-domain D` | Let commands reach the network, or only domain `D` |
| `--session-id ID` | Reopen a conversation; in the chat, `/session` lists them and `/session ID` switches |
| `--memory memory.json` | Keep facts between conversations, asking before each save |
| `--mcp .mcp.json` | Connect MCP servers and load their tool schemas on demand ([how](docs/reference/tool-discovery.md)) |

`OPENROUTER_MODEL` picks the model and `OPENROUTER_BASE_URL` another Chat Completions endpoint; `--help` lists
every option.

## The Agent Lab

[The Agent Lab](https://fishmingyu.github.io/agent-infra-cookbook/) is the course built on this code: 52 interactive
lessons in ten stages, from one model request to an agent that improves itself. 24 lessons make the core path and 28
are optional deep dives. Each lesson has a figure you can play, the code behind it and an example to run, and they all
follow one report assistant as it grows. The lessons need no API key.

Start with [Talk to an LLM](https://fishmingyu.github.io/agent-infra-cookbook/learn/request.html): compose a request,
then read its JSON body, the response and the stream of events. To build and serve the book yourself, see
[book/README.md](book/README.md).

## Phases

Each phase links to its doc. For a first read, the [learning path](docs/learning-path.md) gives a shorter order.

| Phase | What you build | Examples |
| --- | --- | --- |
| [1. Talk to the model](docs/phase1-model.md) | Requests, response parsing, message history, streaming and retries | [`01`](examples/01_chat.py) [`02`](examples/02_stream.py) [`66`](examples/66_message_history.py) [`67`](examples/67_stream_pieces.py) [`54`](examples/54_retries.py) |
| [2. Tools](docs/phase2-tools.md) | Function schemas and tool execution | [`03`](examples/03_tools.py) |
| [3. Agent loop](docs/phase3-agent-loop.md) | Feed tool results back until the model stops | [`04`](examples/04_agent_loop.py) [`05`](examples/05_web_tools.py) [`47`](examples/47_system_prompt.py) |
| [4. Context](docs/phase4-context.md) | Keep sessions, fork histories and resume saved summaries | [`06`](examples/06_session.py) [`37`](examples/37_branches.py) [`42`](examples/42_context_recovery.py) |
| [5. Sandbox & safety](docs/phase5-safety.md) | Tool approval, address checks and sandboxed commands | [`08`](examples/08_safety.py) [`70`](examples/70_isolation.py) |
| [5. Evaluation](docs/phase5-evaluation.md) | Versioned tasks, repeated trials, pass rates and usage | [`09`](examples/09_eval.py) |
| [5. Subagents](docs/phase5-subagents.md) | Children that work in the background and report to their parent | [`10`](examples/10_subagents.py) [`32`](examples/32_durable_children.py) [`56`](examples/56_async_subagents.py) |
| [5. MCP client](docs/phase5-mcp.md) | MCP connections and on-demand tool schemas | [`11`](examples/11_mcp.py) [`25`](examples/25_mcp_discovery.py) |
| [6. Context engineering](docs/phase6-context-engineering.md) | The request pipeline, hooks, structured output, memory and caching | [`12`](examples/12_context.py) [`13`](examples/13_output.py) [`14`](examples/14_memory.py) [`48`](examples/48_request_pipeline.py) [`55`](examples/55_prompt_cache.py) |
| [7. Asynchronous tools](docs/phase7-async-tools.md) | Background tools whose results arrive at the next request | [`15`](examples/15_async_tools.py) |
| [8. Durable execution](docs/phase8-durable.md) | A journal that lets a run, its children and its summaries survive a restart | [`16`](examples/16_durable.py) [`31`](examples/31_task_phases.py) [`38`](examples/38_interactive_inputs.py) [`39`](examples/39_child_tree.py) [`41`](examples/41_model_steps.py) [`43`](examples/43_phase_scheduler.py) [`44`](examples/44_compaction_jobs.py) [`45`](examples/45_automatic_summaries.py) [`46`](examples/46_dependency_waits.py) |
| [9. Skills & discovery](docs/phase9-skills.md) | Load skills and tool schemas only when they are needed | [`17`](examples/17_skills.py) [`69`](examples/69_tool_search.py) |
| [10. Plans & verification](docs/phase10-planning.md) | Steps that unlock once their dependencies are verified | [`18`](examples/18_planning.py) |
| [11. Retrieval memory](docs/phase11-retrieval.md) | Scoped search over documents and a search index | [`19`](examples/19_retrieval.py) [`49`](examples/49_documents.py) [`58`](examples/58_search_index.py) |
| [12. Programmatic tools](docs/phase12-programmatic.md) | Let bounded code call tools, under the same tool policy | [`20`](examples/20_programmatic.py) |
| [13. Durable approvals](docs/phase13-approvals.md) | Save a pending approval, bound to the exact operation it allows | [`21`](examples/21_approvals.py) |
| [14. Agent coordination](docs/phase14-coordination.md) | Dispatch dependent work to persistent worker slots | [`22`](examples/22_coordination.py) [`27`](examples/27_swarm_scheduling.py) [`34`](examples/34_swarm_dispatch.py) |
| [15. Injection & authority](docs/phase15-capabilities.md) | Track untrusted data and check capabilities when a tool runs | [`23`](examples/23_capabilities.py) |
| [16. Outcomes & resource evidence](docs/phase16-trajectory.md) | Grades, shared budgets, response records, rebuilt requests and traces | [`24`](examples/24_trajectory.py) [`29`](examples/29_shared_budget.py) [`33`](examples/33_request_evidence.py) [`36`](examples/36_tracing.py) [`40`](examples/40_response_records.py) |
| [17. Decision models](docs/phase17-decisions.md) | Validated decisions whose results survive a restart | [`26`](examples/26_decisions.py) [`30`](examples/30_decision_budget.py) [`35`](examples/35_decision_results.py) |
| [18. Coding workspace](docs/phase18-workspace.md) | Read, edit and run commands in one workspace, with undo | [`50`](examples/50_workspace.py) [`59`](examples/59_workspace_layers.py) [`68`](examples/68_commands.py) |
| [19. Agent swarm](docs/phase19-agent-swarm.md) | One task over many items, a few children at a time | [`51`](examples/51_agent_swarm.py) |
| [20. Handoffs](docs/phase20-handoffs.md) | Pass one conversation between roles with their own prompts and tools | [`52`](examples/52_handoffs.py) |
| [21. Agent teams](docs/phase21-agent-teams.md) | A lead and named teammates with mail and a shared task list | [`53`](examples/53_agent_team.py) |
| [22. Always-on agents](docs/phase22-always-on.md) | Wake on a schedule, an event or a finished child | [`57`](examples/57_always_on.py) |
| [23. Prompts and skills from experience](docs/phase23-prompts-and-skills.md) | Learn prompts and skills from past runs; keep what a held-out check confirms | [`60`](examples/60_optimize_prompt.py) [`61`](examples/61_skills_from_experience.py) |
| [24. Evolve programs and tools](docs/phase24-evolve-programs.md) | Evolve code, even the agent's own tool, against a grader it cannot reach; keep one of each kind in a MAP-Elites grid | [`62`](examples/62_evolve_program.py) [`63`](examples/63_self_edit.py) [`71`](examples/71_map_elites.py) |
| [25. Benchmarks](docs/phase25-benchmarks.md) | Grade a patch, or the final state a run leaves | [`64`](examples/64_resolved.py) [`65`](examples/65_final_state.py) |

Run an example by its file name, such as `uv run python -m examples.04_agent_loop`. All of them run offline except
`01_chat` and `02_stream`; `03` to `06` and `09` take `--offline`, and without it they call the live model.

## How the code is organized

```text
agent/
  errors.py  messages.py  http.py   the vocabulary every layer shares
  model/      talk to the model: HTTP client, response parsing, streaming
  tools/      what the model can do: registry, web, workspace files, shell/ with its sandboxes
  mcp/        MCP servers over stdio or HTTP: their tools, resources and prompts
  context/    what the model sees: session storage, compaction
  loop.py     one run: request, run the tool calls, feed the results back
  runtime.py  Agent: the loop, with a session and context control
  ext/        built on the runtime, a package for each kind of work:
    memory/         saved facts, retrieval and search indexes
    safety/         capabilities, and provenance for untrusted data
    scale/          skills and tool discovery, programs, asynchronous tools
    agents/         subagents, swarms, handoffs, teams, coordination
    long_running/   durable tools and approvals, steering, plans, always-on agents, tracing
    workspace/      checkpoints and layers
    evaluation/     tasks and trials, coding benchmarks, budgets, routing
    improve/        prompts, skills and programs kept against a grader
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

[MIT](LICENSE). The book's fonts and icons keep their own licences:
[the fonts' OFL](book/learn/lab-fonts-OFL.txt) and [Lucide's](book/learn/lucide-LICENSE.txt).
