# The Agent Lab and reference book

The entry page is an interactive, question-driven course in English. Its 23
experiments follow six guiding questions, from a model request to a checked
outcome. Start with the recommended 12-question core route, then explore the
11 optional deep dives or select the full course. Every question
starts with a prediction the reader builds in a figure and locks, lets the
reader change a condition and see the run check that prediction, explains a
small Python sketch, and ends with a trace to debug and an optional explanation
in the reader's own words.

One report assistant connects the stages: read expenses, prepare a draft,
control its effects, coordinate optional workers and verify the saved result.
The stage checkpoints are design reflections; the individual labs and examples
do not execute a complete report application. Each question names its suggested
prerequisites, its place in that assistant and the next question on the selected
route. Direct links and progress use stable question ids.

Each question has an engineering figure, an experiment diagram that responds to
the controls, and a three-state mechanism explanation. The home page maps the
whole runtime and pins each question to its component; lessons use
architectures, sequences, lifetimes, dependency graphs, state projections and
evidence charts. Figures follow the page's light or dark theme, carry their own
legend and support expansion, zoom and SVG export.

Experiments are deterministic browser simulations. They do not call a model,
execute Python or shell tools, or write to the runtime's memory store. Progress,
theme preference and optional explanation notes stay in the current browser;
sample memory facts last only in the current tab. No account is needed.

The complete mdBook remains available through **Reference**, at `reference.html`.
The original README, roadmap and docs are its source; generated source pages
let readers follow links to the actual implementation. Reference pages link
back to the interactive learning path. The reference uses the same six subject
areas; its Phase labels retain the implementation order. The
[routes and reference map](../docs/learning-path.md) explain the correspondence.

Install mdBook **0.5.4** and mdbook-mermaid **0.17.1** from their official
releases, and put both binaries on PATH. The build generates the Mermaid browser
assets locally with `mdbook-mermaid install book`; they are ignored by Git.

From the repository root:

```bash
python3 scripts/build_book.py build
python3 scripts/build_book.py serve
```

Open `http://127.0.0.1:3000/`. The preview binds only to loopback. Stop it with
Ctrl+C. After changing the learning assets, original Markdown or source, rerun
`build` and refresh the page. `serve --port 3001` selects another port.

When the preview runs on a remote machine, forward its port from your computer:

```bash
ssh -N -o ExitOnForwardFailure=yes -L 18765:127.0.0.1:3000 user@server
```

Then open `http://127.0.0.1:18765/` on your computer. A different local port
avoids a collision with a service already using your computer's port 3000.

The build prepares `book/src`, builds mdBook into `book/html`, preserves the
reference introduction, and installs the interactive entry page and its local
assets. It checks generated links, fragments, assets and curriculum source links.
The generated directories are ignored by Git. Only tracked text files under
`agent`, `examples`, `tests`, `config`, `evals`, `scripts` and `book/learn` are
included as source pages. Environment files, session databases and private
agent configuration are excluded.

Browser assets need no bundler or frontend package installation. Optional
Node.js 18+ runs the simulation contract tests, also invoked by pytest when
Node is available:

```bash
node --test tests/book_learning.test.mjs
```

Read the [teaching design](../docs/learning-design.md) and
[maintenance reference](../docs/reference/learning-book.md) before adding a question.

This setup performs no deployment. A future project Pages build should set
`MDBOOK_OUTPUT__HTML__SITE_URL=/agent-infra-cookbook/` before building.
