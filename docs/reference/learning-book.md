# Interactive book reference

Authored figures in `docs/assets/` are copied as assets during the reference
build. Relative Markdown image links retain their image targets; they do not
become source-code pages. This supports inspectable and exportable SVG principle
diagrams alongside the browser experiments.


The [decision calibration lab](../../book/learn/decision-calibration.html)
adds a prediction, live probability/margin controls, coverage/error and
reliability diagrams, weighted traffic and native Jev/pplx/OpenAI payload
inspectors. All probabilities are authored teaching data; no API request is
made. Its 3,636 policy configurations are compared with public Python decision
interfaces, and SVG exports include axes, labels and scope descriptions.
Chapter links to experiment HTML pages open the running experiment; the source
appendix retains a separate view of the underlying HTML and JavaScript.

The [local book setup](../../book/README.md) covers installation and preview.
The [teaching design](../learning-design.md) owns the instructional sequence and
feedback. This reference describes how to maintain the implementation.

## Context branch replay

The [branch-context experiment](../../book/learn/branch-context.html) presents ten
conditions and runtime-derived snapshots. [scripts/branch_learning.py](../../scripts/branch_learning.py)
invokes public BranchJournal, Agent and TokenLedger interfaces with authored
ScriptedClient replies and a real fixture tool. Regenerate its canonical JSON
with `uv run python -m scripts.branch_learning`; `--check` compares the saved data.
Controlled BaseException exits illustrate response boundaries; real subprocess
loss and atomic rollback are tested separately.

The browser draws immutable shared prefixes, independent branch tails, the frozen
source/target points and the captured artifact. It replays these records and
executes no Python, database or model. The inspector projects journal records;
identities are aliases, not runnable storage records. Summary invocation counters
and source effect counts are observed by the fixture; authored usage belongs to
the handoff-only allowance. No live performance or quality is measured. Prediction
edits reset the comparison, and SVG exports retain the selected state and scope.


## Steering and follow-up replay

The [input experiment](../../book/learn/interactive-inputs.html) compares six
conditions and 41 public-runtime snapshots. Generate them with
`uv run python -m scripts.input_learning`; `--check` verifies the saved fixture.
The generator calls InputJournal, DurableSession and Agent with authored replies
and actual local tools. A real SQLite trigger demonstrates a failed history
save. A clean pause shows save-before-ack state; subprocess death is tested
separately. Projection replaces opaque journal ids and omits randomized digests.

The SVG shows the persistent queue, request/idle gates and complete stored
batches. Counters observe scripted invocation starts and fixture tool effects;
they do not estimate provider quality, speed or billing. Browser controls select
records, never dispatch Python. Prediction edits reset the comparison; SVG
exports retain the scenario, exact step and offline scope.

The [static principle figure](../assets/interactive-inputs.svg) is generated
from the final normal snapshot with the same `inputFigure` renderer. Regenerate
it after the JSON using Node's module loader; tests compare it with that output.

## Owned descendant replay

The [child-tree experiment](../../book/learn/child-tree.html) is the next link
from the branch-context experiment. Its nine conditions and 36 checkpoints come
from `uv run python -m scripts.tree_learning`; `--check` compares the saved data.
Public Tree/Child/Branch APIs perform admission, actual nested model/tool runs,
subtree closure, target routing, copy rejection and receipt acknowledgment.
Displayed UI views and model replies are authored fixture inputs. Barrier-driven
cases record a suspended invocation and join it after the last selected checkpoint.
Real process death is verified separately in runtime tests.

The authored topology is one root, reviewer and checker. Solid SVG edges encode
creation ancestry; dashed edges encode each input's frozen reply destination.
Capacity and outbox panels show projected committed records. Source ids are
canonical aliases; full transcripts and opaque invocation guards are omitted.
The browser selects records and exports their standalone SVG, without dispatching
Python or evaluating live model quality. The static principle figure is rendered
from the final later-request case by the same pure `treeFigure` function.

## Files and ownership

| File | Owns |
| --- | --- |
| [curriculum.json](../../book/learn/curriculum.json) | Groups, questions, predictions with their answers and misconception feedback, debugging traces, concept explanations, sketches, reference paths, example commands and self-explanation prompts |
| [learning-path.mjs](../../book/learn/learning-path.mjs) | Selected-route membership, resume targets, next questions and progress totals, using stable lesson ids |
| [labs.mjs](../../book/learn/labs.mjs) | Pure deterministic teaching models and sample memory operations |
| [predict.mjs](../../book/learn/predict.mjs) | Prediction surfaces, their edits, the comparison with a run, and the debugging trace view |
| [async-schedule.mjs](../../book/learn/async-schedule.mjs) | Discrete-event schedules for one LLM and concurrent functions under four delivery policies |
| [durable-model.mjs](../../book/learn/durable-model.mjs) | Five crash boundaries, conservative replay, result reuse and independent backend idempotency |
| [engineering.mjs](../../book/learn/engineering.mjs) | Authored architecture, sequence, pipeline, lifetime, dependency, state and evidence figures; component shapes, wrapped text, wire labels, the generated legend and the layout geometry the tests check |
| [scenes.mjs](../../book/learn/scenes.mjs) | Simulation-derived state, mechanism walkthroughs and component inspection |
| [scenes.css](../../book/learn/scenes.css) | Figure presentation and the `--fig-*` theme colours, preserved topology, expansion and inspection controls |
| [app.mjs](../../book/learn/app.mjs) | Routes, accessible controls, experiment playback, feedback, notes, local progress and search |
| [styles.css](../../book/learn/styles.css) | Responsive workbench layout, themes, focus and reduced-motion presentation |
| [build_book.py](../../scripts/build_book.py) | Reference and source pages in the course's frame, their navigation and search index, course installation and link checks |
| [book_markdown.py](../../scripts/book_markdown.py) | Markdown to HTML for the subset the docs use, with GitHub heading ids, and Python highlighting |
| [reference.css](../../book/learn/reference.css) | Reference reading column, outline, tables, code, source pages and search results |
| [reference.mjs](../../book/learn/reference.mjs) | Reference theme switch, contents menu, search and the outline's current section |

The browser course is a presentation layer outside `agent/`. Its experiments
illustrate runtime contracts without importing or executing the Python package.
The Python runtime remains standard-library-only, and so does the build. The
course needs no frontend bundler, remote fonts, image service, API key or
JavaScript package installation.

## Build contract

`python3 scripts/build_book.py build` installs the learning entry page as
`index.html` with its assets under `learn/`. The README becomes `reference.html`,
the roadmap `roadmap.html`, this book's README `building.html`, and each
`docs/*.md` the same path with `.html`. Each tracked source file becomes
`source/<path>.html`, and each directory `source/<path>/index.html`.

Each reference page uses the course's header and sidebar. The sidebar lists the
parts and chapters of `book/SUMMARY.md`, then the source
browser. Links in the Markdown are resolved against the original file and point
at the page built from their target, keeping fragments such as `#quickstart`. A
link to a file without a page fails the build. Heading ids follow GitHub's rule,
so a fragment that works on GitHub works in the book. Python code is coloured
with `tokenize`; a snippet that does not tokenize stays plain. A Mermaid block
is shown as its source with a link to the page on GitHub, which draws it.

The Markdown subset is what the docs use: headings, paragraphs, fenced code,
tables with alignment, ordered, unordered and task lists whose items continue
on the following lines, and inline code, links, images, bold and emphasis. Other syntax
appears as written; extend [book_markdown.py](../../scripts/book_markdown.py)
and its test before relying on it.

`search-index.json` holds each section's heading and text, each question's
title and summary, and each source file's path. A reference page loads it on
the first search.

The final check covers HTML paths, fragments, local assets and each question's
reference/source paths. `check` performs the same validation without rebuilding.
[test_book.py](../../tests/test_book.py) builds the whole book into a temporary
directory, so the test suite, and with it CI, catches a broken link.
`serve` reads the generated directory and binds `127.0.0.1:3000` by default;
`--port` changes the port. Editing sources requires a rebuild, then a refresh.

## Question data

Each lesson has a stable unique `id`, a group id, a title, a scenario, a
prediction, an experiment description, a takeaway, concept explanations, a
simplified Python sketch, a source path, a generated reference path, an example
command, a debugging trace and an optional self-explanation rubric.

Six groups own the teaching order, a guiding `question`, a project `milestone`
and a design `checkpoint`. Lessons occur in contiguous groups and their array
order defines question numbers. A lesson's `path` is `core` or `deep-dive`;
`prerequisites` names earlier lessons, `project` applies its idea to the report
assistant, and `referenceLabel` names its implementation Phase or API reference.
Core prerequisites stay inside the core route. The shared report assistant is
a design thread; stage reflections do not execute or grade a complete project.

A prediction has a `prompt`, `instructions`, a `figure` caption and a `type`.
A `marks` prediction has `columns`, each an `id`, a `label` and the experiment
`condition` (settings) it stands for; `rows`, each an `id`, a `label` and its
`options`; an `answer` for every column and row; and `feedback` keyed
`row=option@column` or `row=option` for every wrong option, plus `right`.
`style: "lifetime"` draws the rows as lanes cut by an `event`, starting at each
row's `begin` percentage. A `seed` lists sample memory facts the experiment
starts with. The `turns` prediction (the loop) has the `given` first calls, the
`calls` to choose from, their `values`, the `answer` requests and `feedback`
for the misconceptions `early`, `repeat`, `extra` and `other`. Answers must be
what the simulation shows under each condition; a test checks every one.

A debugging trace has a `prompt`, a `context` line, `lines` of `source`, `text`
and `why`, and the zero-based `answer`. Exactly one line, the answer, explains
itself starting "This is it"; every other line says why it is fine or a symptom.

Source paths are repository-relative Python files. Reference paths name the
generated `.html` chapter. Sketches show a core idea and are labeled simplified;
the source link takes the reader to the actual implementation. Example commands
must match an existing example's arguments. Only the introductory chat example
needs a model API key; the remaining linked examples run offline.

## Interaction and storage

Routes use `#/lesson/<id>/<step>`, with steps 0 to 3 for Predict, Experiment,
Understand and Apply. `#/` opens the learning path. An unknown route falls back
to the path. A search dialog finds questions without navigating away; Escape
closes it. The mobile menu closes when navigating to a question.

A question page is one column. Under the title, one line gives the question
number, its route, the expected minutes and the suggested prerequisites. The
four step tabs stay at the top while the page scrolls. After the step, "Go
deeper" links the reference chapter and the Python source, the runnable
example and the question's place in the report assistant. The footer links the
next question on the selected route. Inside a question, the sidebar opens only
the current stage; a stage the reader opens or closes keeps that state while
they move between questions.

Every font size in `styles.css` and `scenes.css` is one of seven steps defined
on `:root`, `--text-xs` (12px) to `--text-2xl` (28px). Only display headings
keep their own sizes.

The home page selects `core` (the default) or `full`. Resume and completion links
follow that route. Progress counts only its members, while all 23 questions stay
visible and directly accessible. A core-route completion can switch to the full
course. Reordering lessons keeps ids and saved completions intact. Resetting
progress keeps the selected route.

`simulate(id, settings, memory)` returns observations, outcome text and metrics.
Each scenario has its own controls and visualization. The loop can advance
one event or play its trace; timers stop when leaving the page or changing a
condition. There are no provider calls, arbitrary code evaluation or real tool
side effects.

A prediction is built and locked on the Predict step with a confidence. A run
whose settings match a column's `condition` checks that column; `compare()` in
`predict.mjs` returns the rows, the verdict and the confidence note, and the
experiment shows them above its figure. The loop compares each request once
the playback reaches it and gives its verdict when the trace ends, unless the
budget stopped the run early. On Apply, clicking the answer line records
completion and whether it was the first click.

`sceneModel(id, options)` derives a semantic graph from the current simulation
result. Loop diagrams use only events revealed by the playback cursor. Subagent
diagrams inspect a schedule time without changing the schedule. `renderScene`
passes that state to authored engineering figures, with native buttons for
inspecting component contracts. `renderRuntimeMap(lessons)` draws the home map;
each lesson's numbered tab is a link to `#/lesson/<id>/0`, and a component links
to its lesson's Understand step.

A figure is authored in fixed coordinates on a 1200-unit-wide canvas. `block`
draws a component of one of five kinds (`process`, `external`, `store`, `gate`,
`data`), centres a title that stands alone, and wraps body text to the box
width; `wire` routes an arrow and puts its label beside the longest segment
unless given a position; `boundary` draws a tinted region, warmer for systems
outside the process; `caption` places free text; `note` draws the closing
callout. While a figure is built these record their geometry, which
`engineeringSpec` returns as `layout`, with `top`, the first row the figure
uses. `renderEngineering` crops the view box to start there, derives the legend
from the layout and grows the canvas to fit the last callout and the legend.

Figure colours are CSS custom properties (`--fig-ink`, `--fig-accent`,
`--fig-region` and the rest) defined in `scenes.css` for both themes. The SVG's
own stylesheet falls back to the light values, so an exported SVG renders light
outside the page. The figure's claim stays in its `<title>`; the page heading
names it on screen.

Predict shows the prediction surface rather than an engineering figure, so no
figure can give away the outcome. Experiment diagrams track settings and
observations. Understand has three explicit frames using scripted contrasting
conditions. Each figure uses the diagram type appropriate to its mechanism.
Frame, selected part and inspected schedule time live only in the tab. Diagram text, including sample memory facts,
is escaped before rendering; a memory scope shows at most three lines of facts.
No image service or chart library is needed. Each exported SVG embeds its
styling and legend and uses unique ids for patterns and markers. A larger dialog
supports zoom and panning; mobile viewports preserve topology through internal
scrolling.

Browser storage uses `agent-lab-progress-v1` for completed lesson ids, whether
each trace was debugged on the first click (`firstTry`), the last visited lesson
and optional self-explanation notes, and `agent-lab-theme-v1` for the theme.
The progress record also stores `path`, defaulting to `core` for existing records.
Completion is added when the reader finds the trace's answer line. A reset
clears progress, first tries and notes after confirmation. Browser-storage failures
leave the current visit functional. Values entered as notes or sample memory
facts are rendered as text, not markup.

Experiment settings, the prediction, its confidence and lock, the conditions
already checked, debugging clicks, hint position and sample memory facts live
in the tab's in-memory state. Reloading resets those experiments while
retaining saved completion and notes. The sample memory allocator does not
reuse ids after deletion, and Ada and Bo have separate scopes.

## Async timing model

The asynchronous lesson uses [async-schedule.mjs](../../book/learn/async-schedule.mjs).
All four policies use identical task costs and dependencies. LLM decode, result
prefill and request overhead occupy one sequential resource; function execution
can overlap. A dependency becomes available only after its result's prefill ends.
Batch-parallel execution releases a whole response together and then waits for
all members; turn async can start the next request without that all-member wait.
Token async releases each complete call block and receives at safe call boundaries.
Each schedule greedily chooses visible ready tasks using the selected branch
priority. Different result visibility can change the actual generation order;
the rows do not claim optimal scheduling or unconditional token-async dominance.
The model omits hardware contention, old-history replay and actual cache behavior;
it is not an implementation or benchmark of AsyncLM. Its task graph is attributed
to Figure 2; its costs are this cookbook's own. The repository runtime separately
implements the [turn-boundary extension](async-tools.md).

## Validation

`uv run python -m pytest tests/test_book.py` checks source targets and packaging,
including introduction anchors and nested source-directory links. If Node.js
is available, it also invokes the standalone contract tests:

```bash
node --test tests/book_learning.test.mjs
```

The tests pin each prediction's answers to the simulation under every
condition, feedback for every wrong option, one culprit per debugging trace,
and that a locked prediction is checked only under a condition it predicted.
They also pin last-turn tool suppression, complete stored batches, context
reservations, approval/isolation separation, evaluation denominators, task
dependencies, narrowed MCP registries, transient run context, bounded output
repair and scoped non-reused memory ids.
They also check that pictures cannot expose future loop events, start dependent
work early, lose memory scope isolation or expand a restricted tool selection.
The MCP experiment also checks equal schema cost for local and MCP tool sources,
resident/search/matched definitions and that a search cannot bypass stale
discovery or a current permission restriction. Its units are illustrative;
[tool discovery](tool-discovery.md) documents the native API/cache distinction.
A layout test renders every figure in every mode and walkthrough state, plus
extreme settings, and fails when body text needs more room than its component,
a component straddles a boundary or overlaps another, or a label covers a
component, another label or the edge of the canvas. Widths are estimated from
font metrics, so a figure still needs a look in a browser after a layout change.
The sizes of the small figure text (region names, tags, status pills, wire
labels, step numbers, legend entries and captions) live in one table, `SIZE`
in `engineering.mjs`. The figure stylesheet and the width estimates both read
it, so changing a size reruns the same checks.

Before shipping UI changes, build the book and exercise prediction feedback,
all experiment controls, transfer answers, notes, reload persistence, search,
keyboard navigation, mobile layouts, both themes and the reference return path
in a browser. Browser QA is separate from the Python runtime test suite.


## Durable crash model

[durable-model.mjs](../../book/learn/durable-model.mjs) computes state before and
after one of five crash boundaries. It separates handler attempts, backend
effects, saved results and complete history. Backend idempotency is an explicit
assumption, independent of input deduplication and tool replay consent. The
figure maps that state to a sequence diagram and recovery decision tree.
The Python [durable reference](durable.md) and subprocess tests supply the real
execution contract; the browser model does not persist jobs or execute Python.


## Advanced experiments and figures

[expanded-models.mjs](../../book/learn/expanded-models.mjs) owns deterministic
state, evidence, controls and the three-stage mechanism stories for phases 9–16.
[expanded-figures.mjs](../../book/learn/expanded-figures.mjs) authors eight distinct
topologies using the existing renderer's theme, geometry and interaction primitives.
Each prediction is checked against an independent model result and each debugging
trace has one causal contract violation. Settings are illustrative: no real process,
backend, permission change, provider cache or model performance is simulated as
measured evidence. Python examples 17–24 exercise the runtime instead.
