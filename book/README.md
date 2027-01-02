# The Agent Lab

The entry page is an interactive course in thirteen stages, from a model request to an agent that improves itself
against a fixed evaluator. It is in English, and [in Chinese](#the-book-in-chinese) under `zh/`. The
[learning path](../docs/learning-path.md) lists its lessons, with the core path and the optional deep dives. Each
lesson is one page: a figure of a concrete task, the idea to keep and further reading.

One report assistant connects the stages: read expenses, prepare a draft,
control its effects, coordinate optional workers and verify the saved result.
The stage checkpoints are design reflections; the individual lessons and examples
do not execute a complete report application. Each lesson names its place in that assistant and the next
lesson. Direct links and progress use stable lesson ids.

Most lessons show a flow figure: the parts of the runtime a mechanism touches, step by step, from Message history
on, where the first stage's five figures play what examples 66, 47, 03, 04 and 67 send and print. Search Indexes,
Programmatic Tools and Sharing a Finding have a figure of their own. Every lesson with resources but Sharing a Finding
keeps its film under Go deeper, as the Run trace. The home map locates each lesson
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
[learning path](../docs/learning-path.md) maps each lesson of the thirteen stages to its chapter.

The build needs only Python 3.10 or later. From the repository root:

```bash
uv run python scripts/build_book.py build
uv run python scripts/build_book.py serve
```

Open `http://127.0.0.1:3000/`. The preview binds only to loopback. Stop it with
Ctrl+C. After changing the learning assets, rerun `build` and refresh the page. `serve --port 3001` selects another port.

When the preview runs on a remote machine, forward its port from your computer:

```bash
ssh -N -o ExitOnForwardFailure=yes -L 18765:127.0.0.1:3000 user@server
```

Then open `http://127.0.0.1:18765/` on your computer. A different local port
avoids a collision with a service already using your computer's port 3000.

The build copies the course into `book/html`, which Git ignores, and the Chinese book into `book/html/zh`, and versions
their modules together so a rebuilt book never mixes old and new ones. It then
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

## The book in Chinese

There is no second copy of a lesson. [`zh/`](zh) holds the book's Chinese, each file one object of pieces of the
English source and what the Chinese book says for each, and the build puts them where the pieces stand. A change to a
figure or to the page reaches both books; a change to a sentence needs its Chinese changed in the same pull request,
and the build stops and names the sentence until it is. The Chinese edition covers every core lesson, optional
deep dive and research case. Code and the inputs and outputs of the examples keep their original wording. The
[maintenance reference](../docs/reference/learning-book.md#the-book-in-chinese) says how a piece is found.

The top bar switches between the two and keeps the reader's page, place and progress. Before a choice, the book opens in
Chinese where the browser asks for it.
