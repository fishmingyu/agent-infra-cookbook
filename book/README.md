# The Agent Lab

The entry page is an interactive course in English, in twelve stages, from a model request to an agent that improves
itself against a fixed evaluator. The [learning path](../docs/learning-path.md) lists its lessons, with the core path
and the optional deep dives. Each lesson is one page: a figure or a film of a concrete task, the idea to keep and
further reading.

One report assistant connects the stages: read expenses, prepare a draft,
control its effects, coordinate optional workers and verify the saved result.
The stage checkpoints are design reflections; the individual lessons and examples
do not execute a complete report application. Each lesson names its place in that assistant and the next
lesson. Direct links and progress use stable lesson ids.

Most lessons show a flow figure: the parts of the runtime a mechanism touches, step by step, from Message history
on, where the first stage's five figures play what examples 66, 47, 03, 04 and 67 send and print. Others play a
film. Every lesson with resources keeps its film under Go deeper, as the Run trace. The home map locates each lesson
in the runtime and grows stage by stage; its figures follow the light or dark theme.

The first lesson in the list, [Talk to an LLM](learn/request.html), is an ungraded
introduction before Message history: compose one
Chat Completions request, change its options, and inspect it with the raw JSON or SSE
response. A scripted model in the page answers, so it works on any static host and
needs no API key. Every send is independent and does not execute tools.

Relevant stages link to [research cases](../docs/research-cases.md). Pick a question, try two actions
in its lesson and compare the outcomes with the evidence. Each lesson has shortcuts to its own figures and code. The stage
questions have worked answers that open without marking a lesson complete.

The figures and films are scripted. They do not call a model, execute Python or
shell tools, or write to the runtime's memory store. Progress and theme
preference stay in the current browser. No account is needed.

The book is the course alone. Each lesson links to its chapter in `docs/` and
to the code behind it on GitHub. A chapter's file name keeps a phase number,
which records the order the code was built in; the
[learning path](../docs/learning-path.md) maps each lesson of the twelve stages to its chapter.

The build needs only Python 3.10 or later. From the repository root:

```bash
python3 scripts/build_book.py build
python3 scripts/build_book.py serve
```

Open `http://127.0.0.1:3000/`. The preview binds only to loopback. Stop it with
Ctrl+C. After changing the learning assets, rerun `build` and refresh the page. `serve --port 3001` selects another port.

When the preview runs on a remote machine, forward its port from your computer:

```bash
ssh -N -o ExitOnForwardFailure=yes -L 18765:127.0.0.1:3000 user@server
```

Then open `http://127.0.0.1:18765/` on your computer. A different local port
avoids a collision with a service already using your computer's port 3000.

The build copies the course into `book/html`, which Git ignores, and versions
its modules together so a rebuilt book never mixes old and new ones. It then
checks local links, fragments and assets, and that each lesson's chapter and
source file exist in the checkout.

Browser assets need no bundler or frontend package installation. Optional
Node.js 18+ runs the book's contract tests, also invoked by pytest when
Node is available:

```bash
node --test tests/book_*.test.mjs
```

Read the [teaching design](../docs/learning-design.md) and
[maintenance reference](../docs/reference/learning-book.md) before adding a lesson.

A link to the book shows a picture where it is shared. [index.html](learn/index.html) names it by its full address,
since the sites that show it resolve no other, and [share.html](share.html) draws it: its first lines say how to draw
it again.

Every other link in the output is relative, so `book/html` can be served from any path.
The `pages` workflow ([pages.yml](../.github/workflows/pages.yml)) builds it from `main` after
each merge and publishes it on the repository's GitHub Pages site, under its project path.
