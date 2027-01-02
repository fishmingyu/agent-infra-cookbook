# Contributing

Every contribution is welcome, from a typo to a new phase. New content is the most welcome of all: a mechanism
from another agent worth teaching, a lesson that makes an idea click, an example that shows a failure, a reading
that explains something better than we do. Keep to the constraints below and we will review it and help it land.

Tell us, too, about anything in the book that is uncomfortable to read or use: a crowded layout, small or faint text,
a figure that is hard to follow, a page that breaks on a phone, a control the keyboard cannot reach. A report with a
screenshot helps as much as a fix.

What you contribute is released under the repository's [MIT License](LICENSE).

If you are unsure where something belongs, ask on [Discord](https://discord.com/invite/AtrukE7Jpx) or open an issue
first.

## What you can send

| You have | Start with |
| --- | --- |
| A capability the runtime lacks, or a new phase | A [New capability](https://github.com/fishmingyu/agent-infra-cookbook/issues/new?template=capability.yml) issue, so the owning layer and the contract are agreed before the code |
| A lesson, a figure or a reading for the book | A pull request, or an issue if the lesson needs a new mechanism first |
| Something in the book that is hard to read or use | A [Reading or interface](https://github.com/fishmingyu/agent-infra-cookbook/issues/new?template=reading.yml) issue with the page and a screenshot, or the fix; [DESIGN.md](DESIGN.md) holds the rules a change to the book keeps |
| A doc or a lesson that says what the code does not do | A [Docs or lesson error](https://github.com/fishmingyu/agent-infra-cookbook/issues/new?template=docs.yml) issue, or the fix |
| A bug in the runtime, a tool, the CLI or an example | A [Bug report](https://github.com/fishmingyu/agent-infra-cookbook/issues/new?template=bug_report.yml) |
| A question about how or why | A [Question](https://github.com/fishmingyu/agent-infra-cookbook/issues/new?template=question.yml), or Discord |

## Set up

Fork the repository on GitHub, then clone your fork, with your username in place of `<you>`:

```bash
git clone https://github.com/<you>/agent-infra-cookbook.git
cd agent-infra-cookbook
uv sync
uv run python .agents/skills/verify/scripts/verify.py   # tests, examples, CLI, doc links; a few minutes
uv run python .agents/skills/verify/scripts/verify.py --changed   # while you work: only what your change concerns
```

Node.js 22 or later is optional; with it, the test suite also runs the book's tests.

To work on the book, build it, serve it and open `http://127.0.0.1:3000/`:

```bash
uv run python scripts/build_book.py build
uv run python scripts/build_book.py serve
```

The server shows the last build. After each change, run `build` again in another terminal and reload the page.

## The constraints

[AGENTS.md](AGENTS.md) holds the full rules; they apply to people and coding agents alike. In short:

- **Standard library only** in `agent/`. Tests use pytest.
- **Layers.** A module imports only from the layers listed before its own; `tests/test_layers.py` checks it.
  [docs/design.md](docs/design.md) says what each layer owns.
- **Checks at boundaries.** Check a value once, where it enters from the model, a file, a process or the network.
  Arguments from Python code inside those boundaries are not type-checked again.
- **Offline.** Every test runs with a `ScriptedClient` or a local server. Every example runs offline, except
  `01_chat` and `02_stream`; `62_evolve_program` and `63_self_edit` also need bubblewrap or Seatbelt.
- **Contracts.** Each tool batch is recorded whole before the next request, synchronous and streaming runs agree,
  and a run's record lives on its `Run`. The list is in [docs/design.md](docs/design.md).
- **Readable first.** People learn from this code: keep the main path short and the hardening at the boundaries. A
  docstring states the contract; history and provider quirks go in `docs/reference/`.
- **Docs in the same pull request.** A change to behavior updates its chapter in `docs/`, `docs/reference/`,
  `docs/design.md` for a layer or contract, and the README's stage table or layout.
- **Chinese in the same pull request.** The book and the README are in Chinese too. A sentence changed in a lesson also
  changes in `book/zh/` ([how](docs/reference/learning-book.md#the-book-in-chinese)), and a line changed in README.md
  also changes in README.zh-CN.md. If you write no Chinese, say so in the pull request, and take out of `book/zh/` each
  sentence the build names: the book then builds, and a test names the new sentence until someone adds its Chinese.
- **The book** follows [DESIGN.md](DESIGN.md), and its tests (`tests/book_*.test.mjs`) hold its writing rules: a
  section's length, a table's leads, curly apostrophes.

## Adding new content

**A capability or a phase.** Follow [add-capability](.agents/skills/add-capability/SKILL.md): pick the owning layer,
write the contract down, check only at boundaries, then add the code, an offline example `examples/NN_name.py` with a
test that pins its output, tests through the public interface, and the docs, including its row in the stage table of
both READMEs and [ROADMAP.md](ROADMAP.md).

**A lesson.** Read the [teaching design](docs/learning-design.md) and the
[book reference](docs/reference/learning-book.md) first. A lesson lives in `book/learn/curriculum.json`, its figure
plays what its example runs, and it links the code and the chapter behind it.

**A reading.** A lesson's "Elsewhere" names a few pages from other agents and model providers: whose page it is, its
point in a title, and the link. A new site goes into the list in `tests/book_learning.test.mjs`, with a line on why.

## Pull requests

- Branch from `main`, push the branch to your fork and open the pull request from there. Keep one change in one pull
  request.
- Commit subject: `[area] what changed, in one lowercase sentence`, where the area is such as `book`, `docs`, `mcp`
  or `phase5`. Pull request title: `[area] Title: summary`.
- Fill in the [template](.github/pull_request_template.md): a paragraph on what and why, then What changes, Test
  plan and Checklist. Run `verify.py` before you open it; CI runs the same checks.
- No agent attribution: no `Co-Authored-By` trailer naming an agent or a model, and no "Generated with" line.
- Never commit `.env`, `sessions.db` or anything in `.venv`.

## Working with a coding agent

The repository is set up for one. Claude Code and Codex both read [AGENTS.md](AGENTS.md). The `verify` skill runs
every check a pull request needs, `add-capability` plans new work, and the `reviewer` subagent reviews a change
against the checklist in AGENTS.md.
