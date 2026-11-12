# The Agent Lab and reference book

The entry page is an interactive, question-driven course in English. Its 24
experiments follow six guiding questions, from a model request to a checked
outcome. Start with the recommended 14-lesson core route (a live introduction and 13 questions), then explore the
11 optional deep dives or select the full course. Each simulated lesson opens with
a film or a step-by-step walkthrough of a concrete task. The reader changes a
condition, inspects the result, then debugs a different trace or assembles a request. An optional
prediction follows the example. The Tools lesson follows a definition, request,
proposed call and correlated result without executing a real file read.

One report assistant connects the stages: read expenses, prepare a draft,
control its effects, coordinate optional workers and verify the saved result.
The stage checkpoints are design reflections; the individual labs and examples
do not execute a complete report application. Each question names its suggested
prerequisites, its place in that assistant and the next question on the selected
route. Direct links and progress use stable question ids.

Most lessons show a mechanism film beside its Python sketch. Message history
and System prompt keep the application's list separate from the outgoing request;
System prompt ends with two request-assembly checks. Tools uses a four-stage
walkthrough with paired Python and JSON panes. The home map locates each lesson
in the runtime, while standalone experiments and the reference provide the
complete engineering figures. Those figures follow the light or dark theme,
carry a legend and support expansion, zoom and SVG export.

The first directory entry, [Talk to an LLM](learn/request.html), is an ungraded
live introduction before Message history: compose one
Chat Completions request, change its options, and inspect its actual dispatch
and raw JSON or SSE response. Start it with the local `serve` command below.
Use `DEEPSEEK_API_KEY` or `OPENAI_API_KEY` in the server environment or the
repository's ignored `.env`, or enter a key in the page. Keys are not saved in
browser storage. Static hosting supports request previews; sending requires
the local Python server. Every send is independent and does not execute tools.

Other experiments are deterministic browser simulations. They do not call a model,
execute Python or shell tools, or write to the runtime's memory store. Progress,
theme preference and optional explanation notes stay in the current browser;
sample memory facts last only in the current tab. No account is needed.

The complete reference is under **Reference**, at `reference.html`, in the same
frame as the course. The original README, roadmap and docs are its source;
generated source pages let readers follow links to the actual implementation.
Each page has an outline of its sections, a search across chapters, questions
and source files, and links to the previous and next chapter. The reference uses
the same six subject areas; its Phase labels retain the implementation order.
The [routes and reference map](../docs/learning-path.md) explain the
correspondence.

The build needs only Python 3.10 or later. From the repository root:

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

The build writes the course, the reference chapters, the source pages and a
search index into `book/html`, which Git ignores. It then checks generated links,
fragments, assets and curriculum source links. Only tracked text files under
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

This setup performs no deployment. Every link in the output is relative, so
`book/html` can be served from any path, such as a project Pages site.
