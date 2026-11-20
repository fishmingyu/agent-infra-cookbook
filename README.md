# Agent Infra Cookbook

Learn how agents work by building their infrastructure with Python's standard
library. This cookbook covers HTTP model calls, streaming, tool execution,
agent loops, and persistent sessions with context compaction.

For Python developers who want to understand the code behind an agent. Each
phase adds one layer, with runnable examples and links to the implementation.
The `agent` package has no runtime dependencies or provider SDKs.

## Quickstart

Requires Python 3.10+. After cloning, run commands from the repository root.

### Install with uv

Install [uv](https://docs.astral.sh/uv/getting-started/installation/) if needed.
On macOS or Linux:

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
```

On Windows, use PowerShell:

```powershell
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
```

Restart your terminal after installation. The standalone installer normally puts
uv in `~/.local/bin` (`$HOME\.local\bin` on Windows); follow its printed PATH
instructions if `uv --version` is not found.

```bash
git clone https://github.com/fishmingyu/agent-infra-cookbook.git
cd agent-infra-cookbook
uv sync
uv run python -m examples.04_agent_loop --offline
```

`uv sync` creates `.venv` and installs the locked development dependencies,
including `pytest`. `uv run` uses that environment without activation. The
offline example needs no API key: scripted model replies call real Python
tools, producing `(2 + 3) + (4 + 5) = 14.` in three model turns.

Already have Python? You can run the examples directly with
`python -m examples.04_agent_loop --offline`. Install `pytest` separately to run
tests. Throughout the tutorial, replace `uv run python` with `python` to use
your own environment.

### Use a live model

Create a git-ignored `.env` file at the repository root with your OpenRouter key:

```dotenv
OPENROUTER_API_KEY=sk-or-...
```

```bash
uv run python -m examples.01_chat
uv run python -m agent
```

The CLI streams the answer, tool calls and any reasoning returned by the model.
It can also run shell commands: in bubblewrap, Seatbelt or Docker, read-only and
offline unless you pass `--write`, `--network` or `--allow-domain pypi.org`, or
without a sandbox after you approve each one.
Each start creates a new conversation in `sessions.db` in the current directory,
stores each completed step and prints the conversation's ID. Use `--session-id ID`
to reopen one, `--session-db PATH` to choose another database, or
`--session conversation.json` to load and save a JSON snapshot instead. In the
chat, `/session` lists the conversations and `/session ID` switches to one; on
exit the CLI prints the command that returns to the current one. With
`--memory memory.json` the agent keeps facts between conversations, asking
before it saves each.
Run `uv run python -m agent --help` for all options.

With `--mcp .mcp.json`, MCP tool schemas are discovered on demand by default.
Keep a common schema resident with `--mcp-always mcp__server__tool` (repeatable),
or use `--no-mcp-tool-search` to preload them all. Search does not replace
approval or argument guards. See [tool context loading](docs/reference/tool-discovery.md)
for the ordinary-function case and the separate native Anthropic cache behavior.

Set `OPENROUTER_MODEL` to select a model and `OPENROUTER_BASE_URL` to change the
Chat Completions endpoint. Tool examples require a model that supports function
tools; omit `--offline` to run them live.

## Tutorial

The book's [Talk to an LLM](book/learn/request.html) lets you compose a model
request and inspect its JSON body, response and SSE events; a scripted model answers. See the
[local book setup](book/README.md) to build and serve it.

This table follows implementation phases. For a guided first read, start with
the [learning routes and reference map](docs/learning-path.md): eight stages,
a 16-lesson core route (an introduction and 15 questions) and 12 optional deep dives.

| Phase | What you build | Example |
| --- | --- | --- |
| [1. Talk to the model](docs/phase1-model.md) | HTTP requests, response parsing and streaming | `01_chat`, `02_stream` |
| [2. Tools](docs/phase2-tools.md) | Function schemas and tool execution | `03_tools` |
| [3. Agent loop](docs/phase3-agent-loop.md) | Tool feedback, stop conditions and streaming | `04_agent_loop`, `05_web_tools`, `47_system_prompt` |
| [4. Context](docs/phase4-context.md) | Keep sessions, fork histories, adopt source-bound handoffs and resume saved summary decisions | `06_session`, `37_branches`, `42_context_recovery` |
| [5. Sandbox & safety](docs/phase5-safety.md) | Tool approval, address checks and sandboxed commands | `08_safety` |
| [5. Evaluation](docs/phase5-evaluation.md) | Versioned tasks, repeated trials, pass rates and usage | `09_eval` |
| [5. Subagents](docs/phase5-subagents.md) | Background delegation; persistent child/input identity, activation outcomes and parent delivery | `10_subagents`, `32_durable_children` |
| [5. MCP client](docs/phase5-mcp.md) | MCP connections, lifecycle and on-demand tool-schema loading | `11_mcp`, `25_mcp_discovery` |
| [6. Context engineering](docs/phase6-context-engineering.md) | Route before assembly, compact before final checks, and restore typed extension state; hooks, output and memory | `12_context`, `13_output`, `14_memory`, `48_request_pipeline` |
| [7. Asynchronous tools](docs/phase7-async-tools.md) | Background execution, first-completion waiting and request-boundary result delivery | `15_async_tools` |
| [8. Durable execution](docs/phase8-durable.md) | Journal tools, retain owned descendants, preserve model/context decisions, wait for tasks and publish source-bound summaries | `16_durable`, `31_task_phases`, `38_interactive_inputs`, `39_child_tree`, `41_model_steps`, `43_phase_scheduler`, `44_compaction_jobs`, `45_automatic_summaries`, `46_dependency_waits` |
| [9. Skills & discovery](docs/phase9-skills.md) | Discover relevant context on demand, then intersect it with current authority. | `17_skills` |
| [10. Plans & verification](docs/phase10-planning.md) | Verification releases dependencies; a revision invalidates only the affected subgraph. | `18_planning` |
| [11. Retrieval memory](docs/phase11-retrieval.md) | Select current scoped evidence before ranking; expiry and deletion do not resurrect history. | `19_retrieval`, `49_documents` |
| [12. Programmatic tools](docs/phase12-programmatic.md) | Move explicit orchestration and data reduction into bounded code while retaining tool policy. | `20_programmatic` |
| [13. Durable approvals](docs/phase13-approvals.md) | Persist the pending decision and bind it to the exact operation it authorizes. | `21_approvals` |
| [14. Agent coordination](docs/phase14-coordination.md) | Dispatch verified dependent work through persistent worker slots; choose recovery actions in the interactive replay. | `22_coordination`, `27_swarm_scheduling`, `34_swarm_dispatch` |
| [15. Injection & authority](docs/phase15-capabilities.md) | Track untrusted data and enforce trusted identity and argument capabilities at execution. | `23_capabilities` |
| [16. Outcomes & resource evidence](docs/phase16-trajectory.md) | Grade outcomes, share allowances, retain model responses, reconstruct requests and trace cold workers and retries | `24_trajectory`, `29_shared_budget`, `33_request_evidence`, `36_tracing`, `40_response_records` |
| [17. Decision models](docs/phase17-decisions.md) | Validate native decisions, preserve results across restart, share admission and explore calibration. | `26_decisions`, `30_decision_budget`, `35_decision_results` |
| [18. Coding workspace](docs/phase18-workspace.md) | Read ranges, search and edit by exact replacement inside one workspace; save each file before its first change and restore it. | `50_workspace` |

For the next mechanisms, read the [Pi / DSH gap audit](docs/frontier-harnesses.md)
and [agent swarm design](docs/agent-swarms.md). They distinguish implemented
contracts, open pull requests and work that still needs an implementation.

Run an example with `uv run python -m examples.<name>`. Examples `03`–`06`
and `09` support `--offline`; the web example uses a local HTTP server.
`08_safety` is always offline and runs its commands in a temporary directory;
`10_subagents` and `11_mcp` to `26_decisions` are always offline;
`11_mcp` and `25_mcp_discovery` start local MCP servers.
`27_swarm_scheduling` is always offline and terminates real local worker processes
to demonstrate durable admission and uncertain-effect recovery.
`28_compaction` and `29_shared_budget` are always offline and demonstrate composed summaries and shared allowances.
`30_decision_budget` is always offline and sends native requests to a local HTTP
server, preserving usage when cancellation or validation withholds a decision.
`50_workspace` is always offline and runs real tests with `run_command` in a temporary workspace.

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
  ext/        built on the runtime: subagents, evaluation, memory, async and durable tools,
              skills, plans, retrieval, programs, coordination, capabilities, budgets, workspace
              checkpoints, and recovery: responses, model steps, phases, scheduling, summary jobs
  cli.py      python -m agent
```

Each layer imports only from the layers listed before it;
[test_layers.py](tests/test_layers.py) checks this. Read the
[design](docs/design.md) for what each layer owns, where values are checked,
extension points and lessons from DSH and Pi. The [observation recipe](docs/recipes/observe-and-store.md)
uses `07_observe` to show progress events, stored history and model context;
it is always offline.

The [architecture explainer](https://claude.ai/artifact/5XAJaMVN2DTSmFc8ACJQW7)
shows the layers, one model request with its hooks, and every phase on one page.

Every phase in the [roadmap](ROADMAP.md) is implemented; each phase doc's
Boundaries section says what it leaves out.

## Learn interactively

The Agent Lab organizes 29 lessons into eight stages: the basic agent,
sessions, context and memory, extending the agent, safety and permissions, multi-agent,
long-horizon tasks and evaluation. A recommended 17-lesson core route begins with Talk to an LLM; the full course includes 12 optional deep dives. Each question
names its prerequisites and the next question on the selected route.

Follow one report assistant as a shared design exercise: predict what happens,
change a condition, inspect the trace, then apply the idea to its next design
decision. The labs need no model API key. Each question links to the real Python
implementation and names the corresponding Phase in the complete reference.
Engineering figures expose system boundaries, protocol sequences, dependency
constraints, state projections and feedback paths. Expand a figure or export its
standalone SVG to inspect the mechanism.

See the [local book setup](book/README.md) to build and open the learning path.
The [teaching design](docs/learning-design.md) explains the questions and feedback.
The home page also links a standalone [claim-recovery experiment](docs/reference/swarm-scheduling.md):
keep the old worker alive while advancing the ownership journal and dependency DAG.

The [durable summary lab](book/learn/compaction-jobs.html) adds 11 conditions and
40 actual-runtime records: reuse known output, advance a frozen transcript
fallback, or hold missing evidence and authority. Its source, job and model
figures expose the publication/checkpoint gap and independent physical spend.

The [dependency lab](book/learn/dependency-waits.html) adds six conditions and
47 actual-runtime records: park a parent on one worker, collect the exact child
inputs after a failed checkpoint, and distinguish cancellation from a joined
invocation. Exportable owner/wait/capacity figures show why a parent can own
work without keeping a worker occupied.

## Tests

```bash
uv run python -m pytest
```

Tests use scripted responses and local HTTP servers; no API key is needed.
Without uv, install the test runner with `python -m pip install pytest`, then
run `python -m pytest`.
