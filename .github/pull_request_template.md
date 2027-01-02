<!--
Title: [area] Title: summary, such as "[mcp] OAuth: sign in to HTTP MCP servers in the browser".
The area is the part of the repository the change is about: phase5, mcp, ext, loop, cli, docs, book, ci...
Branch from main. If this builds on other open pull requests, name them and the order to merge them in.
No agent attribution: no Co-Authored-By trailer naming an agent or a model, and no "Generated with" line.
-->

<!-- One paragraph: what changes and why. Add "Closes #N" for the issue it resolves. -->

## What changes

<!-- What a reader or user will see, one bullet per change. Name the limits that remain. -->

-

## Test plan

- [ ] `uv run python .agents/skills/verify/scripts/verify.py`: <!-- passed and skipped counts, or "left to CI" when the machine was busy; explain a failure that comes from the machine -->
- [ ] Tests that pin the new behavior: <!-- name them -->
- [ ] CI

## Checklist

<!-- The review checklist in AGENTS.md. Explain any box you leave unchecked. -->

- [ ] Layers: no upward import and no private name used across modules (`tests/test_layers.py`).
- [ ] Each new check sits at a boundary: model output, tool arguments, a tool reaching the world, history entering
      storage, other processes and servers, files and options. Arguments from Python code are not type-checked again.
- [ ] The contracts in `docs/design.md` hold: each batch is recorded whole before the next request, replay data is
      kept, synchronous and streaming runs are equivalent, and run state lives on the `Run`.
- [ ] Every test and example runs offline (examples `01_chat` and `02_stream` excepted).
- [ ] Docs changed with the behavior: the phase doc in `docs/`, `docs/reference/`, `docs/design.md` for a layer,
      contract or extension point, and `README.md` for the layout or the quickstart.
- [ ] Chinese changed with the English: `book/zh/` for a lesson, `README.zh-CN.md` for `README.md`.
- [ ] No `.env`, `sessions.db` or `.venv` is committed.
