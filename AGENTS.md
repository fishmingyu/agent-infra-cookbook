# AGENTS.md

Instructions for coding agents working in this repository. This file is the
source of truth: `CLAUDE.md` imports it, Codex reads it directly, and the
subagents in `.claude/agents/` and `.codex/agents/` point here instead of
repeating it.

## The project

A cookbook that builds an agent runtime with Python's standard library, one
phase at a time; README.md has the tutorial. The `agent` package has no runtime
dependencies, and keeps none. People learn from this code, so it reads idea
first: the main path stays short, and hardening sits at the boundaries.

## Commands

```bash
uv sync                                            # .venv with pytest
uv run python -m pytest tests/test_loop.py         # the tests of one file; offline, no API key
uv run python -m examples.04_agent_loop --offline  # one example
uv run python -m agent --help                      # the CLI
```

The `verify` skill runs what a change concerns (`--changed`) while you work, and
everything once before a pull request: see [Running tests](#running-tests).

## Layers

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
    orchestration/  outside harnesses driven as worker processes
    scheduling/     durable phase tasks, owned children, swarm dispatch
    recovery/       request and response evidence, model steps, summary jobs
    decisions/      native decisions and their journal
  cli.py      python -m agent
```

A module imports only from layers listed before its own; `tests/test_layers.py`
fails on an upward import or on a private name used across modules. A lower
layer learns about a higher one only through the hooks it is given: the loop
through the `Loop` arguments listed under
[Runtime hooks](docs/reference/agent-loop.md#runtime-hooks), the runtime about
subagents through their tools and `inbox`.
`docs/design.md` says what each layer owns.

## Where checks belong

Check a value once, where it crosses into code that trusts it: model output,
tool arguments from the model, a tool reaching the world, history entering
storage, other processes and servers, and files and options. Arguments from
Python code inside those boundaries are not type-checked again; type hints
document them. Keep a check when a wrong value would fail silently, such as
`max_turns=0`. The table under "Where checks belong" in `docs/design.md` is the
reference.

## Writing code

- Standard library only in `agent/`; tests use pytest.
- Lines up to 120 characters. Match the naming and comment density around you.
- A docstring states the contract: what goes in, what comes out, what is
  raised. How a bug was found, or what a provider did on some date, belongs in
  `docs/reference/`.
- A run's record lives on its `Run`; an error that stops a run carries it as
  `error.run`. Attach nothing else to exceptions.
- An entry the runtime adds to a conversation gets its own role, as `notice`
  and `compaction` do. Never tell messages apart by their text.

## Running tests

The whole suite starts sandboxes, containers and every example, and one run keeps a
machine busy for minutes. Several at once slow each other until tests fail on their
time limits with nothing wrong in the code, and everyone else on the machine waits.

- While you work, and before a commit, run only what the change concerns:
  `uv run python .agents/skills/verify/scripts/verify.py --changed`, or the test files
  you name yourself. After a failure, run the tests that failed again, not the suite.
- Run the whole suite once, before the pull request, on the branch that holds all of
  its work, and only through `verify.py`: there a second whole run on the same machine
  waits until the first has ended. When the machine is busy (`uptime` shows a load above
  its number of cores), leave the whole suite to CI, which has a machine of its own, and
  say so in the pull request.
- Agents that work side by side share the machine. Run at most four that build or test
  at a time, tell each to run the tests of its own files only, and leave the whole suite
  to the session that merges their work. Merge what is finished before starting more.
- When a test fails on a time limit, run that test alone before you change any code.
- Leave nothing running: stop the servers, containers and test runs you started.

## Tests and examples

- Every test runs offline: a `ScriptedClient` stands in for the model, and a
  local server for HTTP.
- Every example runs offline, with `--offline` or always, except `01_chat` and
  `02_stream`, which need an API key. `62_evolve_program` and `63_self_edit` also
  need a sandbox that hides paths (bubblewrap or Seatbelt); without one they stop
  unless run with `--sandbox none`.
- A behavior change updates the tests that pin it. A test that pins only an
  argument type check goes with the check.

## Docs

A change to behavior or API updates, in the same pull request, the phase doc in
`docs/`, the reference in `docs/reference/`, `docs/design.md` when a layer,
contract or extension point changes, and `README.md` when the layout or the
quickstart changes. Links to code are relative and must resolve.
`README.zh-CN.md` says in Chinese what `README.md` says, so the two change
together; `tests/test_readme.py` compares them.

A change to how the book looks follows `DESIGN.md`, which holds its colors, type
and the rules that keep text from moving a reader's place.

Teaching text, in the book, a phase doc or a README, follows the `writing-guide`
skill: one idea a lesson, each idea in one place, few new words.

The book is also in Chinese, made from the English one when it is built. A
change to a sentence of any lesson or a research case changes its Chinese in
`book/zh/` in the same pull request: the build stops and names the sentence
until it does. [The maintenance reference](docs/reference/learning-book.md#the-book-in-chinese)
says how.

## Working on the book

A session that changes the book keeps it served for as long as it works, so the
person can open the page at any moment:

- When the session starts, build the book with `uv run python scripts/build_book.py build`, serve it on a
  port no other session uses and give the person the address: `uv run python scripts/build_book.py serve --port 3109`.
  In Claude Code, run the second command in the background so it keeps serving while you work.
- After a change, run `uv run python scripts/build_book.py build` and reload;
  the server keeps running. [book/README.md](book/README.md) has the rest.
- Check that the address still answers on a timer and before each report, and
  start the server again when it does not.

## Git and pull requests

- Branch from `main`; do not push to `main` directly.
- Commit subject: `[area] what changed, in one lowercase sentence`, where the
  area is such as `refactor`, `cli`, `docs` or `phase5`. Pull request title:
  `[area] Title: summary`.
- A pull request body has the sections of `.github/pull_request_template.md`:
  a paragraph on what changes and why, "What changes", "Test plan" and
  "Checklist". `gh pr create --body` does not apply the template, so write
  them yourself. Issues use the forms in `.github/ISSUE_TEMPLATE/`.
- No agent attribution: no `Co-Authored-By` trailer naming an agent or a
  model, and no "Generated with" line in a pull request. The hook in
  `.agents/hooks/` refuses commits and pull requests that carry one.
- Never commit `.env`, `sessions.db` or anything in `.venv`.

## CI

- `tests` (`.github/workflows/tests.yml`) runs on every pull request and on
  `main` after each merge: the full suite with the real bubblewrap and Docker
  sandboxes, then `verify.py --skip-tests` for the examples, the CLI and the
  documentation links, and last a lesson of the book opened in Chrome. A second
  job runs the suite on Python 3.10, the oldest the package supports. A new push
  to a pull request cancels the run it replaces. Seatbelt is tested only when
  the suite runs on a Mac.
- `pages` (`.github/workflows/pages.yml`) builds the book from `main` after each merge, or when started
  by hand, and publishes `book/html` on GitHub Pages. It needs the repository's Pages source set to
  GitHub Actions; the build checks every local link and asset before anything is uploaded.
- `live eval` (`.github/workflows/live-eval.yml`) runs `examples.09_eval`
  against a real model, only when started by hand, with the
  `OPENROUTER_API_KEY` repository secret. The report and the trial records are
  kept as the run's artifact.
- All three run on GitHub's hosted Ubuntu runners, which are thrown away after each
  run. The suite changes a kernel setting and runs Docker, and pull requests
  may come from forks, so it never runs on a machine of ours. Add a
  self-hosted runner only for work that needs one, such as a local model or a
  GPU: give it a label of its own and start its jobs by hand or on a schedule
  from `main`, never on `pull_request`.

## Review checklist

1. **Layers**: does an import go up, or reach a private name in another module?
2. **Checks**: is each new check at a boundary listed above? Is an argument from
   Python code type-checked?
3. **Contracts** (`docs/design.md`, "Contracts to preserve"): is each batch
   recorded whole before the next request, replay data kept, synchronous and
   streaming runs equivalent, run state on the `Run`?
4. **Tests**: do they run offline and pin the changed behavior? Does one pin
   only an internal type check?
5. **Docs**: updated as the Docs section says, with links that resolve?

Report findings most severe first, each with `file:line`, what is wrong and the
failure it causes. Leave out preferences that hide no defect. When nothing is
wrong, say so in one line.

## Agent configuration

| Path | Holds | Read by |
| --- | --- | --- |
| `AGENTS.md` | these instructions | Codex; Claude Code through `CLAUDE.md` |
| `.agents/skills/<name>/SKILL.md` | skills | Codex; Claude Code through the links in `.claude/skills/` |
| `.agents/hooks/` | hook scripts | `.claude/settings.json` and `.codex/hooks.json` |
| `.claude/agents/*.md`, `.codex/agents/*.toml` | subagents | Claude Code, Codex |
| `.mcp.json`, `[mcp_servers]` in `.codex/config.toml` | the same MCP servers | Claude Code, Codex, and `python -m agent --mcp .mcp.json` |

Edit a skill or a hook in `.agents/`, never through a link. A new skill needs
its link in `.claude/skills/`; `tests/test_agent_config.py` checks the links,
the hooks and that both tools list the same MCP servers.
