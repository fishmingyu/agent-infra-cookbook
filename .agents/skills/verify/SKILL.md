---
name: verify
description: Run the checks a change in this repository needs - with --changed only the tests and examples the change concerns, for work under way and before a commit; without it the whole suite, every offline example, the CLI and the documentation links, once before a pull request. Not a code review; the reviewer agent does that.
---

While you work, and before a commit, run from the repository root:

```bash
uv run python .agents/skills/verify/scripts/verify.py --changed
```

It names the test files that the change concerns and runs them, with the examples
that changed, the CLI and the documentation links. The change is what is not
committed yet, or else the last commit; `--changed main` takes all that differs from
where the branch left `main`. It finds tests by the names they hold, so add the
ones you know of when it says that none names a file you changed.

Once, before the pull request, on the branch that holds all of its work:

```bash
uv run python .agents/skills/verify/scripts/verify.py
```

One whole run keeps the machine busy for minutes, so a second one on the same
machine waits until the first has ended. Never start one in each of several
worktrees: merge first, then run it once. "Running tests" in `AGENTS.md` has the rule.

Each run prints one line per check, then the output of those that failed, and exits 1
if any did. A whole run is:

1. `uv run python -m pytest -q`, which includes the layering test. It is
   offline; tests that need bubblewrap, Docker or macOS skip when those are
   missing.
2. Every `examples/NN_*.py`: with `--offline` when it takes the flag, as it is
   when it never loads `.env`. Examples that need an API key are skipped, and so
   are those that stop because no sandbox here can hide a grader's files.
3. `uv run python -m agent --help`.
4. Every relative link in a tracked Markdown file resolves.

CI runs the same checks, the suite in a step of its own and the rest with
`--skip-tests`.

Report each result. For a failure, read its output, fix the cause in the code or
the docs, and run what failed again; never weaken a check to make it pass. If a
failure comes from the machine rather than the change, such as a missing Docker
image or a time limit under load, say so instead of fixing it.
