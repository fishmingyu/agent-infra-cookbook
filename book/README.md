# Local book preview

The book uses mdBook, following tiny-llm's Markdown and SUMMARY-based layout.
The original README, roadmap and docs remain the source of the tutorial.
Generated source pages let readers follow code links inside a private local
preview.

Install mdBook **0.5.4** and mdbook-mermaid **0.17.1** from their official
releases, and put both binaries on PATH. The build generates the Mermaid browser
assets locally with `mdbook-mermaid install book`; they are ignored by Git.

From the repository root:

```bash
python3 scripts/build_book.py build
python3 scripts/build_book.py serve
```

The preview binds only to `127.0.0.1:3000`. Stop it with Ctrl+C. After changing
the original Markdown or source, rerun `build` to refresh the preview.

The build command prepares `book/src`, builds `book/html`, then checks generated
local links, fragments and HTML asset references. Both generated directories
are ignored by Git. Only tracked files under `agent`, `examples`, `tests`,
`config` and `evals` with the selected text extensions are included as source
pages. No environment files, session databases or agent configuration are copied.

This setup performs no deployment. A future project Pages build should set
`MDBOOK_OUTPUT__HTML__SITE_URL=/agent-infra-cookbook/` before building.
