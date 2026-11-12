# Interactive book reference

## Talk to an LLM

[request.html](../../book/learn/request.html) supplies the first course entry,
**Talk to an LLM**, at `index.html#/lesson/request/0`. The existing course shell
keeps its directory, its breadcrumb (Stage 1, then Lesson 01) and top navigation; old standalone links
redirect here. The home learning path, runtime map and course search link to the
introduction; Message history links back to it.
Input and request options lead the form, with model connection settings collapsed
below them. Configuration explanations appear on hover, focus or tap. Response
and Send share the inspector header. Request, Answer, Raw response and Events
share one tabbed output area; Request retains draft/sent snapshots and Copy JSON.
The columns stretch to equal height inside one shared scroll area. On wide
screens it fits the viewport below the page heading, with metrics pinned to the
bottom edge. Output fills the right column; headers and tabs remain available
while both columns scroll together. Narrow screens keep the stacked page flow.
Sending preserves the selected view so streaming
can be observed from its first event. Starting a request with Send immediately
marks this introduction complete, even if the request later fails. The Next link
only navigates. The introduction counts once toward the 14-lesson core route and
25-lesson full course, including when its completion was saved by an earlier
version. Its completion immediately updates the sidebar counter and progress bar;
continuing preserves existing lesson ids and saved completions. Its pure request builder and response projection
live in [request-model.mjs](../../book/learn/request-model.mjs); the UI keeps
credentials, the last sent snapshot and results in page memory only. Every
submission contains one user message and at most one system message.

`scripts/build_book.py serve` uses [book_request.py](../../scripts/book_request.py)
to expose a same-origin, loopback-only `/api/request` bridge. It reuses `Client`
with retries disabled and its admission observer to capture the final request
body. NDJSON envelopes carry the redacted request, provider HTTP outcome, raw
JSON or SSE lines and terminal completion/error. SSE events retain their order;
the displayed event time is the browser's receipt time, not provider generation
time. First-event time measures the first returned data event, not first token.
No response history is persisted and tool calls are displayed without execution.
JSON mode requires `json` in an actually sent user/system message, as required by
[DeepSeek’s JSON output guide](https://api-docs.deepseek.com/guides/json_mode/).
The build versions browser assets together, and the local preview serves them
with `Cache-Control: no-store`, so rebuilds do not reuse stale modules.
The request preview follows every edit, including empty input and incomplete
tool JSON. Invalid drafts are marked explicitly and cannot be sent; validation
does not leave the previous request body on screen. Copy JSON copies the displayed
draft or sent snapshot.
Without the JSON instruction, the UI shows a message beside the switch and disables Send before
any live request. A disabled system prompt does not satisfy this requirement.

Server keys are selected only for the exact configured provider URL. A custom
endpoint needs an explicitly entered key; local unauthenticated servers receive
a placeholder credential. Hosted static builds offer an editable preview with
Send disabled. The local API rejects cross-origin POSTs and plaintext remote
endpoints. A disconnected browser cannot establish whether provider work or
billing stopped.

Credentials are normalized before dispatch. Inspection redacts payload strings before NDJSON encoding, including
literal and JSON-escaped spellings in raw JSON/SSE. Event types and field names remain intact even when a key
matches a protocol word. Offline echo fixtures cover quotes, backslashes, Latin-1, environment whitespace and
terminal completion in both transport modes. Redaction preserves JSON member names and SSE framing; a changed
multiline JSON event can be re-encoded on one data line. Pending data remains inspectable if a stream fails.

Offline checks use a real local HTTP fixture for JSON, SSE, errors, redaction,
and origin isolation; `node --test tests/book_request.test.mjs` checks option
omission, independent messages and delta assembly. Neither suite calls a model.

The Tools walkthrough's `toolsStep()` supplies the same authored state to its controller and offline tests.
Definition, request and proposal states have no execution result; the final state carries the scripted file
content with the original call identity. Returning to a proposal clears that displayed result. This fixture
performs no model or filesystem I/O.

The [decision calibration lab](../../book/learn/decision-calibration.html)
adds a prediction, live probability/margin controls, coverage/error and
reliability diagrams, weighted traffic and native Jev/pplx/OpenAI payload
inspectors. All probabilities are authored teaching data; no API request is
made. Its 3,636 policy configurations are compared with public Python decision
interfaces, and SVG exports include axes, labels and scope descriptions.
Chapter links to experiment HTML pages open the running experiment; the source
appendix retains a separate view of the underlying HTML and JavaScript.

The [dispatch replay](../../book/learn/swarm-dispatch.html) uses
[`dispatch-fixture.json`](../../book/learn/dispatch-fixture.json), generated by
[`scripts/dispatch_learning.py`](../../scripts/dispatch_learning.py). Regenerate
it with `uv run python -m scripts.dispatch_learning`. The generator invokes the
public Swarm, Board and ChildJournal interfaces with offline ScriptedClient
replies; injected BaseException exits close each selected boundary. A lease
scenario holds and joins an actual local thread. Real subprocess-death tests
remain in the runtime suite.

Its nine cases contain 100 normalized checkpoints. Tests regenerate the whole
fixture and prove every listed no-change probe leaves the captured state,
including journal event counts, unchanged. Browser actions select a recorded
edge or display a checked probe result; unlisted branches are outside this
teaching replay. Back/reset navigate the authored checkpoints, not runtime
rollback. Current replay position lives only in the page's memory.

Diagram exports describe the selected checkpoint. Source and comparison request
starts are separate fixture counters; billing usage stays unmeasured. Chapter
links open runnable experiment HTML; the source appendix retains a separate
HTML/code view.
The inspector distinguishes saved journal records from offline observations:
request counters, the virtual clock and controlled-thread liveness come from
fixture instrumentation.

Authored figures in `docs/assets/` are copied as assets during the reference
build. Relative Markdown image links retain their image targets; they do not
become source-code pages. This supports inspectable and exportable SVG principle
diagrams alongside the browser experiments.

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

## Model-step continuation replay

The [cold-input experiment](../../book/learn/model-steps.html) presents ten
conditions and 26 checkpoints. Regenerate its canonical records with
`uv run python -m scripts.model_step_learning`; `--check` compares the fixture.
The generator invokes public ChildJournal, ModelJournal, ResponseJournal,
TokenLedger and Agent APIs. Actual SQLite failures and controlled invocation
stops illustrate cross-journal boundaries; real subprocess death remains in
the runtime tests.

Its figure follows input/history/purpose identity through frozen requests and
physical response bindings, then separates current authority, tool checkpoints
and allowance state. Physical dispatch counters and fixture effect counts are
observations, not live billing or model-quality measurements. A known result
can coexist with unsettled usage, and identical wire prompts still belong to
different accepted inputs. The browser selects saved records and executes no
Python. The same renderer generates its reference figure and SVG downloads.

## Foreground context recovery replay

The [context recovery experiment](../../book/learn/context-recovery.html) contains
seven conditions and 22 checkpoints from public Agent, ChildJournal, ModelJournal,
ResponseJournal and TokenLedger APIs. Generate them with
`uv run python -m scripts.control_learning`; `--check` compares the canonical data.
The primary sequence captures live dispatch, failed publication, recovery and
completion boundaries in example 42. Other cases exercise current hooks,
provider windows, fresh notices, exact prepared requests, cumulative turns and
late mode activation. Actual SQLite failures interrupt storage; real process
death remains in the runtime tests.

The diagram shows atomic model/control admission, independent response capture,
whole history and allowance. Its summary cursor distinguishes prefix from
transcript occurrence two. Large message text is explicitly excerpted with full
item digests and original text byte counts; identifiers are aliases, so inspector
data cannot be restored as runtime records. Physical dispatch and tool counters
are fixture observations, not speed, quality or provider billing measurements.
The browser only selects records. Prediction edits reset the comparison, and
the same renderer supplies reference diagrams and SVG downloads.

## Background phase scheduler replay

The [phase scheduler experiment](../../book/learn/phase-scheduler.html) presents
eight conditions and 23 public-runtime checkpoints. Regenerate the canonical
records with `uv run python -m scripts.scheduler_learning`; `--check` compares
the saved data. The generator runs actual DurableTasks and PhaseScheduler APIs,
controlled worker threads and real SQLite publication failures. Example 43
adds actual durable child/model/response journals and a shared ledger; model
dispatch counts stay at two when a phase reuses a committed child answer.

The figure separates task-side claims and atomic invocation tokens from worker
reservations, local Futures, deadlines and independent model spend. An external
live invocation demonstrates why matching revision+1 is insufficient. Source
checkpoint bodies retain digests; invocation ids are aliases. Python storage
checks the original envelopes before this projection, whose aliased data cannot
be restored as runnable records. Injected clock values, raw invocation counters
and thread liveness are fixture observations, not live speed or model-quality
measurements. Real process death is tested separately in the runtime suite.
Prediction edits reset the comparison; the same renderer supplies reference
diagrams and SVG downloads, with horizontal keyboard scrolling on small screens.

## Owned dependency wait replay

The [owned wait experiment](../../book/learn/dependency-waits.html) adds six
conditions and 47 actual-runtime records from phase, child, model and token
journals. `uv run python -m scripts.dependency_learning` regenerates them;
`--check` compares the saved canonical projection. Actual controlled threads
and SQLite failures expose cancelled live invocations, missing end receipts,
known paid child output, held parent results and fail-fast owned joins. Eight
real process-exit boundaries remain in the runtime tests.

Its figure distinguishes solid immutable owner edges from dashed active waits,
then shows the only worker, exact accepted input ids, checked invocation ends
and the independent ledger. Task inspection explains the selected state.
Predictions, slider changes and exports only navigate saved records. Replies,
clock values and token counts are fixtures; aliases and selected fields cannot
be restored as runnable journal archives. The reference and SVG download share
the same renderer.

## Files and ownership

The System prompt film supplies an `initialView` and per-event `view` snapshots
for the right panel. Each snapshot carries its title, code and highlighted line;
other films keep their static code sketches. Its request bar retains a next-request
preview between turns and replaces the system segment in place. With
`replayOnChange: false`, changing its setting keeps the corresponding phase and step.

| File | Owns |
| --- | --- |
| [curriculum.json](../../book/learn/curriculum.json) | Groups, questions, predictions with their answers and misconception feedback, debugging traces, concept explanations, sketches, reference paths, example commands and self-explanation prompts |
| [learning-path.mjs](../../book/learn/learning-path.mjs) | Selected-route membership, resume targets, next questions and progress totals, using stable lesson ids |
| [labs.mjs](../../book/learn/labs.mjs) | Pure deterministic teaching models and sample memory operations |
| [predict.mjs](../../book/learn/predict.mjs) | Prediction surfaces, their edits, the comparison with a run, and the debugging trace view |
| [async-schedule.mjs](../../book/learn/async-schedule.mjs) | Discrete-event schedules for one LLM and concurrent functions under four delivery policies |
| [durable-model.mjs](../../book/learn/durable-model.mjs) | Five crash boundaries, conservative replay, result reuse and independent backend idempotency |
| [model-step-model.mjs](../../book/learn/model-step-model.mjs) | Durable input/history identities, logical-to-physical bindings and recovery owners from public runtime records |
| [model_step_learning.py](../../scripts/model_step_learning.py) | Ten executable offline continuation conditions and canonical projected checkpoints |
| [control-model.mjs](../../book/learn/control-model.mjs) | Runtime cursor, prefix/transcript stages and the independent model, response, history and allowance boundaries |
| [control_learning.py](../../scripts/control_learning.py) | Seven executable foreground recovery conditions and canonical projected checkpoints |
| [scheduler-model.mjs](../../book/learn/scheduler-model.mjs) | Task claims, invocation ownership, persistent capacity and host wakeup evidence |
| [scheduler_learning.py](../../scripts/scheduler_learning.py) | Eight executable scheduling conditions and 23 canonical projected checkpoints |
| [engineering.mjs](../../book/learn/engineering.mjs) | Authored architecture, sequence, pipeline, lifetime, dependency, state and evidence figures; component shapes, wrapped text, wire labels, the generated legend and the layout geometry the tests check |
| [scenes.mjs](../../book/learn/scenes.mjs) | Simulation-derived state, mechanism walkthroughs and component inspection |
| [films.mjs](../../book/learn/films.mjs) | The film of every question, by lesson id, and `events()`, which lists a film's events in order. Tools and Streaming still register a film, but their pages show the walkthrough and the replay instead; the registered film is also what gives those two pages the film layout |
| [film-kit.mjs](../../book/learn/film-kit.mjs) | The actors and the recorder a film is written with: each event keeps the bars and counter as they stand after it, a `loop` event is marked as one of the app's grey rows, and the chips of you and the model read `user` and `assistant` |
| `film-<id>.mjs` | One question's film: its scenario as phases of events, the code sketch they point at, its bars and its one setting |
| [highlight.mjs](../../book/learn/highlight.mjs) | The one rule that colours code: `highlightJSON` and `highlightPython` mark keys, strings, numbers and literals, keywords, defined names and comments with `syntax-*` classes. Every lesson, film and panel calls it |
| [player.mjs](../../book/learn/player.mjs) | Plays a film in one fixed box: rows, bars, the highlighted code line, one setting, transport controls and visible playback instructions |
| [tokens.css](../../book/learn/tokens.css) | The book's fonts, colours for both themes, type scale and reading measure. `DESIGN.md` says what each is for |
| [scenes.css](../../book/learn/scenes.css) | Figure presentation and the `--fig-*` theme colours, preserved topology, expansion and inspection controls |
| [player.css](../../book/learn/player.css) | The film player: its fixed box, actor colours, bars and the phone layout |
| `tools-walkthrough.mjs`, `tools-walkthrough.css` | The Tools lesson's four stages, scripted read_file fixture, paired code/message panes, scoped type styles and the mark that matching names share; the app releases playback when leaving the lesson |
| `stream-replay.mjs`, `stream-replay.css` | The Streaming lesson's panel: the first lesson's response views fed by a recorded response, replayed chunk by chunk with the answer assembled so far beside the raw lines and stream events. `replay()` and `answer()` are what its offline tests read; nothing is sent |
| [app.mjs](../../book/learn/app.mjs) | Routes, accessible controls, experiment playback, feedback, notes, local progress and search |
| [styles.css](../../book/learn/styles.css) | Responsive workbench layout, focus and reduced-motion presentation, and the colours of the `syntax-*` classes for the course and the reference |
| [lab.css](../../book/learn/lab.css) | The frame the standalone labs share; each may add its own small stylesheet |
| [build_book.py](../../scripts/build_book.py) | Reference and source pages in the course's frame, their navigation and search index, course installation and link checks |
| [book_markdown.py](../../scripts/book_markdown.py) | Markdown to HTML for the subset the docs use, with GitHub heading ids, and Python and JSON marked with the classes `highlight.mjs` uses |
| [reference.css](../../book/learn/reference.css) | Reference reading column, outline, tables, code, source pages and search results |
| [reference.mjs](../../book/learn/reference.mjs) | Reference theme switch, contents menu, search and the outline's current section |

The browser course is a presentation layer outside `agent/`. Its experiments
illustrate runtime contracts without importing or executing the Python package.
The Python runtime remains standard-library-only, and so does the build. The
course needs no frontend bundler, remote fonts, image service, API key or
JavaScript package installation.

Every page loads two fonts of its own, `lab-sans.woff2` and `lab-mono.woff2`, so
a line has the same width on every machine and the figure metrics hold. They use
`font-display: optional`, so a late font never reflows a page; a page that misses
the window uses a size-adjusted Arial until the next load. They are subsets of
[Source Sans 3](https://github.com/adobe-fonts/source-sans) and
[Source Code Pro](https://github.com/adobe-fonts/source-code-pro), cut with
`fonttools` to the characters the book uses and weights 400-700, stripped of
hinting, and renamed as the license requires; see `lab-fonts-OFL.txt`. A
character outside the subset falls back to the system font, so add it to the cut
if the book starts using it often.

## Build contract

`python3 scripts/build_book.py build` installs the learning entry page as
`index.html` with its assets under `learn/`. The README becomes `reference.html`,
the roadmap `roadmap.html`, this book's README `building.html`, and each
`docs/*.md` the same path with `.html`. Each tracked source file becomes
`source/<path>.html`, and each directory `source/<path>/index.html`. Files in
`docs/assets/` are copied to the same paths, so a chapter's images keep their
relative targets.

Each reference page uses the course's header and sidebar. The sidebar lists the
parts and chapters of `book/SUMMARY.md`, then the source
browser. Links in the Markdown are resolved against the original file and point
at the page built from their target, keeping fragments such as `#quickstart`. A
link to a file without a page fails the build. Heading ids follow GitHub's rule,
so a fragment that works on GitHub works in the book. Python code is coloured
with `tokenize`; a snippet that does not tokenize stays plain. JSON blocks and
`.json` source pages are coloured too, by the same rule as the course. A Mermaid block
is shown as its source with a link to the page on GitHub, which draws it.

The Markdown subset is what the docs use: headings, paragraphs, fenced code,
tables with alignment, ordered, unordered and task lists whose items continue
on the following lines, and inline code, images, links, bold and emphasis.
Other syntax appears as written; extend [book_markdown.py](../../scripts/book_markdown.py)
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
order defines question numbers. A lesson with a `parent` is a part of that
lesson and follows it directly; the parent names the unit in `unit`. The unit
shares one number and its pages take letters (02-a, 02-b), so a part does not
move the numbers after it, while progress, routes and minutes still count each
part as a lesson. `lessonNumber` in `learning-path.mjs` and `lesson_numbers` in
`build_book.py` apply the rule. A lesson's `path` is `core` or `deep-dive`;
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

A debugging trace has a `prompt`, an optional `context` line, `lines` of `source`, `text`
and `why`, and the zero-based `answer`. Exactly one line, the answer, explains
itself starting "This is it"; every other line says why it is fine or a symptom.

The System prompt check uses `type: "assemble"`: readers assign instruction and
question cards to message roles, inspect the constructed request, then choose
how to add the next user question. Completion requires both steps. The next
request retains the original system prompt and conversation. This lesson has
no `recall` card; other lessons may keep one. Completion cards do not repeat
the takeaway already shown above the check.

Source paths are repository-relative Python files. Reference paths name the
generated `.html` chapter. Sketches show a core idea and are labeled simplified;
the source link takes the reader to the actual implementation. Example commands
must match an existing example's arguments. Only the introductory chat example
needs a model API key; the remaining linked examples run offline.

## Interaction and storage

Routes use `#/lesson/<id>/<step>`. A question with a film is one page and
ignores the step; a question whose `film-<id>.mjs` exports `null` falls back to
the earlier four steps, 0 to 3 for Predict, Experiment, Understand and Apply. `#/` opens the learning path. An unknown route falls back
to the path. A search dialog finds questions without navigating away; Escape
closes it. The mobile menu closes when navigating to a question.

A question page is one column. The breadcrumb above the title ends with the
question's number ("Lesson 04", "Lesson 02-b"). Under the title, one line gives its
route, the expected minutes and the suggested prerequisites. The
film comes next, then the idea to keep, a note where the question has one, and the Apply trace. After the step, "Go
deeper" links the reference chapter and the Python source, the runnable
example under the question's number ("Run example 02-b"; example files keep their
own numbers) and the question's place in the report assistant. The footer links the
next question on the selected route. In the sidebar and the learning path a unit
has a row of its own with the number, linked to its first part in the sidebar;
its parts sit one step in under their letters, and the unit's row is checked
when every part is. Inside a question, the sidebar opens only
the current stage on first arrival. After that the stages keep their state, so a
link never moves under the pointer: arriving at a question only opens its stage.

Every font size is one of seven steps defined in `tokens.css`, `--text-xs` (13px)
to `--text-display` (46px), fixed per role. A colour is defined only there.
`tests/test_book.py` checks that the stylesheets stay on those tokens.

Text never moves the reader's place. A state change alters colour or background
only, so a label keeps its width; hovering never moves a control. Text that swaps
in a fixed set sits in a `.text-stack`, so the box fits the longest variant from
the start. `swap()` in `app.mjs` re-renders a region while each part marked
`data-hold` keeps its tallest height until the width changes. A walkthrough
draws all its states at the tallest state's height, the loop's trace reserves its
later rows, and only the row just revealed animates. Moving between steps keeps
the tabs pinned where the reader left them. `DESIGN.md` lists the
rules for new work. A first run still grows the page once, below the figure,
since the result it reveals has no earlier size to hold.

The home page selects `core` (the default) or `full`. Resume and completion links
follow that route. Progress counts only its members, while all 24 questions stay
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
each lesson's numbered tab is a link to `#/lesson/<id>/0`, and a part links to
the question about it.

A figure is authored in fixed coordinates on a 1200-unit-wide canvas, or on the
`width` its spec names, as the home map does. `block`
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

Zoom percentages use the diagram's actual fitted width, independent of its SVG viewBox. Opening a dialog and
selecting Fit each capture that baseline; the next 125% action enlarges it by one quarter. After resizing, Fit
captures the new available width. The optional browser regression checks the home map at phone and wide desktop
sizes, including resize, panning, Escape and focus return:

```bash
node scripts/check_diagram_zoom.mjs --url http://127.0.0.1:3000/ --playwright /path/to/playwright-core --browser /path/to/chromium
```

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
in a browser. Browser QA is separate from the Python runtime test suite. With the
preview running, `npx impeccable detect --json http://127.0.0.1:3000/` scans a
rendered page for the patterns `DESIGN.md` rules out; it needs
Node and the network, so it stays outside the offline suite.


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

## Generative response replay

The [response experiment](../../book/learn/response-records.html) has nine
conditions and 19 snapshots generated with public APIs by
[scripts/response_learning.py](../../scripts/response_learning.py). Rebuild with
`uv run python -m scripts.response_learning`; `--check` compares the saved
fixture. An actual SQLite history failure and stopped iterator/receipt failures
show independent capture, publication and allowance state. Real process loss
is tested separately. Replies and captions are authored. Opaque identities and
variable callback times are omitted from the fixture; runtime storage retains
those times. The browser selects recorded checkpoints, displays raw output and
exports the same SVG mechanism figure as the static reference. It sends no
model request and measures no provider latency or quality.
