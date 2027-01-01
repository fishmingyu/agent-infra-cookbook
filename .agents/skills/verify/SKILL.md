---
name: verify
description: Run every check a pull request in this repository needs - the test suite, the offline examples, the CLI and the documentation links. Use before opening or updating a pull request, or when asked to verify a change. Not a code review; the reviewer agent does that.
---

From the repository root, run:

```bash
python3 .agents/skills/verify/scripts/verify.py
```

It runs each check and prints one line per check, then the output of those that
failed, and exits 1 if any did:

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
the docs, and run the script again; never weaken a check to make it pass. If a
failure comes from the machine rather than the change, such as a missing Docker
image, say so instead of fixing it.
