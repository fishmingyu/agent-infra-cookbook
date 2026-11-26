# Interactive book reference

## Talk to an LLM

[request.html](../../book/learn/request.html) supplies the first course entry,
**Talk to an LLM**, at `index.html#/lesson/request/0`. The existing course shell
keeps its directory and, in the top bar, its breadcrumb (Stage 1, then Lesson 01); old standalone links
redirect here. The home learning path, runtime map and course search link to the
introduction; Message history links back to it.
Input and request options make up the form; the user message is one of three presets. Configuration explanations appear on hover, focus or tap. Response
and Send share the inspector header. Response, Raw response and Events share one tabbed output area. The form's
column switches between Compose request and Raw request, which retains draft/sent snapshots and Copy JSON.
The columns stretch to equal height inside one shared scroll area. On wide
screens it is at most 600 high, and fits the viewport below the top bar where that is less, with metrics pinned to the
bottom edge. Output fills the right column; headers and tabs remain available
while both columns scroll together. Narrow screens keep the stacked page flow.
Sending preserves the selected view so streaming
can be observed from its first event. Starting a request with Send immediately
marks this introduction complete, even if the request later fails. The Next link
only navigates. The introduction counts once toward the 35 lessons of the course,
including when its completion was saved by an earlier
version. Its completion immediately updates the sidebar counter and progress bar;
continuing preserves existing lesson ids and saved completions. Its pure request builder and response projection
live in [request-model.mjs](../../book/learn/request-model.mjs); the UI keeps
the last sent snapshot and results in page memory only. Every
submission contains one user message and at most one system message.

A scripted model answers, in [scripted-model.mjs](../../book/learn/scripted-model.mjs): the book runs as
static pages, holds no API key and sends no request. Each preset message has a reply written in advance, and
the request's own fields shape it: a system prompt asks for one sentence, an offered `add` tool turns the
addition into a call, JSON mode returns the bare object, a stop sequence ends the text before it, and
`max_tokens` cuts the reply, even inside a call's arguments, and ends it with `length`. Temperature and
`top_p` change only the body. A token is one word with the space after it. The page reads the events a
request would produce: the request with a placeholder key, the HTTP outcome, raw JSON or SSE lines and
completion. SSE events keep their order; the displayed event time is when the page reads them. First-event
time measures the first returned data event. No response history is kept and tool calls are displayed
without execution. JSON mode requires `json` in an actually sent user/system message, as required by
[DeepSeek’s JSON output guide](https://api-docs.deepseek.com/guides/json_mode/).
The build versions browser assets together, and the local preview serves them
with `Cache-Control: no-store`, so rebuilds do not reuse stale modules.
The request preview follows every edit. Invalid drafts are marked explicitly and cannot be sent; validation
does not leave the previous request body on screen. Copy JSON copies the displayed draft or sent snapshot.
Without the JSON instruction, the UI shows a message beside the switch and disables Send.
The page offers no system prompt; lesson 02-b teaches it.

`node --test tests/book_request.test.mjs` checks option omission, independent messages and delta assembly;
[book_scripted_model.test.mjs](../../tests/book_scripted_model.test.mjs) checks that a stream and a whole
body assemble the same reply and that each field shapes it as described.

The Tools walkthrough's `toolsStep(index, tool)` supplies the same authored state to its controller and offline
tests; `tool` is the card or function the reader picked on the first stage, whose definition shows beside them.
Definition, request and proposal states have no execution result; the final state carries the scripted file
content with the original call identity. Returning to a proposal clears that displayed result. This fixture
performs no model or filesystem I/O.

The [local book setup](../../book/README.md) covers installation and preview.
The [teaching design](../learning-design.md) owns the instructional sequence and
feedback. This reference describes how to maintain the implementation.

## Files and ownership

The System prompt film supplies an `initialView` and per-event `view` snapshots
for the right panel. Each snapshot carries its title, code and highlighted line;
other films keep their static code sketches. Its request bar retains a next-request
preview between turns. The film has no setting: one rule is set once and both turns run under it.

| File | Owns |
| --- | --- |
| [curriculum.json](../../book/learn/curriculum.json) | Groups, questions, predictions with their answers and misconception feedback, end-of-lesson reviews, concept explanations, sketches, reference paths, example commands and further reading |
| [learning-path.mjs](../../book/learn/learning-path.mjs) | Selected-route membership, resume targets, next questions and progress totals, using stable lesson ids |
| [labs.mjs](../../book/learn/labs.mjs) | Pure deterministic teaching models and sample memory operations |
| [predict.mjs](../../book/learn/predict.mjs) | Prediction surfaces, their edits, the comparison with a run, and the debugging trace view |
| [async-schedule.mjs](../../book/learn/async-schedule.mjs) | Discrete-event schedules for one LLM and concurrent functions under four delivery policies |
| [durable-model.mjs](../../book/learn/durable-model.mjs) | Five crash boundaries, conservative replay, result reuse and independent backend idempotency |
| [engineering.mjs](../../book/learn/engineering.mjs) | Authored architecture, sequence, pipeline, lifetime, dependency, state and evidence figures; component shapes, wrapped text, wire labels, the generated legend and the layout geometry the tests check |
| [scenes.mjs](../../book/learn/scenes.mjs) | Simulation-derived state, mechanism walkthroughs and component inspection |
| [films.mjs](../../book/learn/films.mjs) | The film of every question, by lesson id, and `events()`, which lists a film's events in order. Tools, Streaming, Structured output, Sessions, Context compaction, Hooks, Model Context Protocol, Approval and Permissions still register a film, but their pages show a walkthrough, independent animations, the replay or a flow figure instead; `hasFlow` also selects that single-page layout |
| [film-kit.mjs](../../book/learn/film-kit.mjs) | The actors and the recorder a film is written with: each event keeps the bars and counter as they stand after it, a `loop` event is marked as one of the app's grey rows, and the chips of you and the model read `user` and `assistant` |
| `film-<id>.mjs` | One question's film: its scenario as phases of events, the code sketch they point at, its bars and its one setting |
| [highlight.mjs](../../book/learn/highlight.mjs) | The one rule that colours code: `highlightJSON` and `highlightPython` mark keys, strings, numbers and literals, keywords, defined names and comments with `syntax-*` classes. Every lesson, film and panel calls it |
| [player.mjs](../../book/learn/player.mjs) | Plays a film in one fixed box: rows, bars, the highlighted code line, one setting, and transport controls; a film has a title and no `subtitle` or `intro`. An eye marks an event shown to the user; no counter numbers the steps. A film with `lean`, and every Run trace, has a one-line head with the setting at its right, no count, and bars named at their left; a Run trace narrower than 640px names each bar over it |
| [lesson-resources.mjs](../../book/learn/lesson-resources.mjs) | Reads the ordered `resources` of the lessons that have them (17–23, 28 and 29) from the curriculum. Renders specimens, tables and definitions. A diagram can play inline or in a disclosure; `flow` plays the lesson's flow figure from `flow.mjs`, and `context` draws `groups` of requests on one scale with `requestBars` from `lead-ins.mjs`, each row a label, its segments and a note. |
| [mark.svg](../../book/learn/mark.svg), [mark-large.svg](../../book/learn/mark-large.svg) | The book's mark, for 32 and under and for 48 and over. The top bar and the opening screen paint it in `--ink` through a CSS mask; every page's tab icon is `mark.svg` itself |
| [tokens.css](../../book/learn/tokens.css) | The book's fonts, colours for both themes, type scale and reading measure. `DESIGN.md` says what each is for |
| [scenes.css](../../book/learn/scenes.css) | Figure presentation and the `--fig-*` theme colours, preserved topology, expansion and inspection controls |
| [player.css](../../book/learn/player.css) | The film player: its fixed box, actor colours, bars and the phone layout |
| `tools-walkthrough.mjs`, `tools-walkthrough.css` | The Tools lesson's four stages, scripted read_file fixture, paired code/message panes, scoped type styles and the mark that matching names share; the app releases playback when leaving the lesson. The stylesheet holds the frame both walkthroughs share (`.walkthrough`, `tw-*`) |
| `marks.mjs`, `lucide-LICENSE.txt` | A mark for each part of the runtime, by the part's id on the home map, and `mark()`, which draws one at a size. The drawings are icons of Lucide 1.74.0, unchanged, under the ISC licence in the second file. The home map draws a part's mark before its name; an outside system has none |
| `flow.mjs` | The flow figures, by lesson id (Structured output, Sessions, Branches, Context compaction, Retrieval, Saved facts, Hooks, Skills, Tool search, Model Context Protocol, Approval, Permissions, Sandbox, Agent coordination, Durable execution, Durable approvals, Outcomes, Shared budget, Tracing, Workspace tools, Edit test fix, Commands and tests, Checkpoints): the parts and lanes of the stage, the things that travel it, and per stage the frames that move, change or hide them. A lane may name the x it starts and ends at, and a part may list the tools or the text it holds. A scene with `wires` names each line on the line and stops it at the edges of the lesson's part; a frame's `gate` names the part that acts in that frame. A scene with `places` in place of `timeline` shows its stages as tabs that play alone, as Hooks does. A stage may fade a part it does without (`off`) or leave one out (`hide`), a frame may do either too, a lane may be a `plain` line, a part may be an outline around others (`frame`), a bare name (`bare`) or a window, a disk or a file (`kind`), a lane with `x` runs down, and a frame may `set` sizes on a thing, which the compaction figure's bars are drawn from. `flowState` gives every thing's place after a frame, which the tests read. Sessions pairs a high-level Harness diagram with Context and Session detail. Source messages first enter Context; a later copy starts at those Context rows and lands in Session. Model and Tools origins stay explicit, with solid active links and filled message highlights. Its chapter controls are Save results, App closes and Resume; pausing or seeking updates both views. Every other figure plays on the shared timeline, and a frame's `caption` is the one sentence at the figure's foot. A scene's `title` names the example it plays; with a `subtitle` the title and that line stand outside the card as a section heading, and `headRule` draws a line under the title where the first thing under it is bare text. A lesson diagram takes a `subtitle` in the same way, and `footRule` draws a line over its sentence where it ends in bare text. The stage ends at its lowest box. A part with `as` is a part of the runtime: it carries that part's mark from `marks.mjs` and the colour of its class on the home map; `family` gives a part a class's colour without a mark. A scene with `detail` has an overview and two detail panels, placed by `OVER` and filled by rows; Tool search has three lists and no overview, and Retrieval four places (the document, Memory, the search, Context). Its handbook is real text (`HANDBOOK`), cut at blank lines and drawn by `textLines` as a bar for each line with a mark on every word of the question; `bm25` scores the passages as `agent/ext/retrieval.py` does, and `handbookPassages` gives the passages to the tests. An empty panel says so until its first row arrives. `tests/book_flow_details.test.mjs` pins what those figures show. A scene's `metrics` are the numbers over the stage, each `{ id, label, start }`; a frame's `metrics` sets some of them, as text or `[text, tone]` with a tone of `ok`, `warn` or `bad`, and a value stays until a frame sets another. A stage's `tag`, `problem` or `fix`, follows the step's sentence; and its `down`, or a frame's, names the process outlines (`frame` parts) that have exited. A lane's `nameAt` places its name, as past a process outline; a lane with `labelAt` and `still` keeps its name shown, as Model Context Protocol names its transport. Durable execution and Durable approvals draw the parts that hold state side by side with `holdParts` and `holdLanes`: a worker process with the Loop and Tools in it, the run journal, and a system outside the runtime; Agent coordination draws two workers, the board and the shared report, and Outcomes the Loop and Tools, the folder and the grader, with parts of their own. Shared budget sets the token ledger beside a parent run, a child run and the model API; Tracing sets the trace journal beside a parent run and a worker process that is replaced. The Coding Agents figures name the workspace's own files: Workspace tools sets the workspace, Tools and Context side by side; Edit, test, fix the Loop, Tools, the sandbox the tests run in and the workspace; Commands and tests a command's process in the sandbox; Checkpoints the checkpoint store beside Tools and the workspace. `tests/book_flow_holders.test.mjs` pins what survives each crash and refusal, and what each coding figure ends with. Every value a metric takes is laid unseen under the one shown, so the row never changes height. A lesson listed here shows its figure in the film's place, and a lesson with resources shows it where they say `flow`; the styles are in `tools-walkthrough.css` with the shared frame |
| `structured-output.mjs`, `structured-output.css` | Structured output highlights a schema inside compact request JSON beside the resulting answer. Under it, an answer to the same request under each of three response formats (none, JSON object mode, JSON Schema) stands in three cards, each marked for whether it is valid JSON and whether it matches the schema; `answerChecks()` works the marks out from the answers. Then the two ways the page goes on to play stand side by side on the Loop's four parts, each marking the part that enforces the schema: the model as it generates, or Tools on a call, with a line back for an error. Two independent animations show probability replacement, changing token sets, filtering and token movement during provider generation,  then, on the parts of the runtime, one box that rides from part to part while the tool-definition and assistant-message JSON under it follow: a field-level validation failure, a matching tool-error message sent back and a corrected call handed on. Each keeps its scene elements mounted and has playback, single-step and seek controls, resumable pauses and fixed caption space; `tests/book_output.test.mjs` checks normalization, token legality, the example’s most-probable selection, pacing and schema reuse, error-message continuity and the way each step of the tool figure travels. The older output flow remains registered but is not rendered by the lesson. |
| `lead-ins.mjs`, `lead-ins.css` | The still sections of a lesson, by lesson id: `before` its figure and `after` it, and `takeawaysMarkup`, the points a core lesson in the newer form ends on. A section is a title, an optional line beside it (`sub`), a sentence or two, an optional `note` and an optional figure; one with no title is a sentence or two alone, after the figure, built from the module's helpers (`bar` for a request to scale, `bars` for several on one scale and `requestBars` for groups of them on one scale with no window, `map` for a few parts stood in rows and columns with the arrows between them, `sides` for two pictures side by side, `doc` for a file, `table`, `rows`). `partsFigure(name)` gives a small picture of parts for a lesson that writes its own sections, as Structured output does. `leadIn(id, where)` gives the markup, which `app.mjs` places around the lesson's figure and, for the first lesson, above its workbench. `tests/book_lead_ins.test.mjs` pins their length and the words each defines. The window sizes named under the Context compaction picture (GPT-4o 128,000, GPT-5 400,000, Gemini 2.5 Pro 1,048,576) are the `context_length` values OpenRouter's model list gave on 2026-11-18, the list `agent/model/client.py` reads a model's window from |
| `time-axis.mjs` | The figure of Updates & expiry: a week of saves under two keys, and `searchAt(key, day)`, what a search finds on a day and why. The reader moves a range input; nothing plays |
| `timeline.mjs` | Shared progress-bar template: per-lesson frame intervals, chapter/frame coordinates, accessible previous/next-frame buttons, equal stage spacing, small key marks and vertical resize-aware guides to numbered stage labels. Track coordinates map to actual frames independently of frame counts. `flow.mjs` supplies each lesson's frames; Sessions uses 1800ms instead of the 900ms default. |
| `session-layouts.mjs`, `session-layout-demos.css` | The independent [Session layout comparison](../../book/learn/session-layout-demos.html) offers an overview with magnified detail and a single expanded view. The optional Sessions `layout` argument on `flowMarkup`, `flowState` and `mountFlow` changes geometry while preserving the authored frames and commit order; the course defaults to overview A with dashed magnification guides. Both views place a Report file entry inside an external File System; the expanded view uses a cylinder for Session. Switching views preserves the current frame and pauses playback. |
| `stream-replay.mjs`, `stream-replay.css` | The Streaming lesson's panel: the first lesson's response views, answered by the scripted model at a slower pace, chunk by chunk with the answer assembled so far beside the raw lines and stream events. Each Send starts from an empty panel. What the latest event added is filled in the answer and on the raw lines that carried it, and a caret stands where the answer last grew while the stream is open; without a stream the whole answer is one such piece. `replay()`, `answer()`, `arrived()` and `marked()` are what its offline tests read; nothing is sent |
| [app.mjs](../../book/learn/app.mjs) | Routes, accessible controls, experiment playback, feedback, notes, local progress and search |
| [styles.css](../../book/learn/styles.css) | Responsive workbench layout, focus and reduced-motion presentation, and the colours of the `syntax-*` classes |
| [build_book.py](../../scripts/build_book.py) | Course installation, versioned modules and link checks |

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
`index.html` with its assets under `learn/`, and versions every module, stylesheet
and data file with one revision so a rebuilt book never mixes old and new ones.
The book is the course alone: it builds no chapter, source or search pages. A
question links to its chapter (`doc`, a Markdown path under `docs/`) and its code
(`source`) on GitHub, through `onGitHub` in `learning-path.mjs`.

The final check covers HTML paths, fragments and local assets, and that each
question's `doc` and `source` exist in the checkout. `check` performs the same
validation without rebuilding. [test_book.py](../../tests/test_book.py) builds the
book into a temporary directory, so the test suite, and with it CI, catches a
broken link. `serve` reads the generated directory and binds `127.0.0.1:3000` by
default; `--port` changes the port. Editing sources requires a rebuild, then a
refresh.

## Question data

Each lesson has a stable unique `id`, a group id, a title, a scenario, a
prediction, an experiment description, a takeaway, concept explanations, a
simplified Python sketch, a source path, a chapter path (`doc`), an example
command and an optional end-of-lesson review (`debug`). A lesson listed in `flow.mjs` may leave out the
scenario, the prediction, the experiment, the hints and the sketch: its page is the figure, the idea to keep
and the readings. Branches is the one such lesson.

The idea to keep has two forms. The older one is a `takeaway` paragraph and `concepts` (a term and its
explanation). A lesson in the newer form has neither: what they taught stands in its still sections, where the
reader first needs it, and a core lesson (`"path": "core"`) may have `takeaways` instead, one to three short
points that restate what the body has taught, which `takeawaysMarkup` in `lead-ins.mjs` lists under the same heading. A deep dive has no
`takeaways`. Search reads `takeaway`, or the `takeaways` of a lesson in the newer form. A lesson that names another
links it as `[Title](#/lesson/<id>/0)`; a link counts as its words, not its address, when a sentence is measured.

Nine groups own the teaching order, a `label` that is a noun phrase (the home page, the sidebar and the table of contents all show it), a project `milestone`
and a design `checkpoint`. Lessons occur in contiguous groups and their array
order defines question numbers. A lesson with a `parent` is a part of that
lesson and follows it directly; the parent names the unit in `unit`. The unit
shares one number and its pages take letters (02-a, 02-b), so a part does not
move the numbers after it, while progress and minutes still count each
part as a lesson. `lessonNumber` in `learning-path.mjs` and `lesson_numbers` in
`tests/test_book.py` apply the rule. A lesson's `path` is `core` or `deep-dive`;
`prerequisites` names earlier lessons, `project` applies its idea to the report
assistant, and `referenceLabel` names its implementation Phase or API reference.
A core lesson's prerequisites are core lessons. The shared report assistant is
a design thread; stage reflections do not execute or grade a complete project.

"Go deeper" is two lists. "In the repository" has the lesson's chapter (`doc`, named by
`referenceLabel` without its phase), its code (`source`) and its example, whose file is read from
the `example` command, then, for a lesson with resources, the Run trace, which opens the lesson's film
under both lists. "In other agents" has the lesson's `reading`: one to three pages on the
same mechanism. Each has a `source` (the agent), a `title` that starts with the source and says in
two to six words what is worth reading there, a `note` that is the page's own title, and an
`href`. The source's mark is drawn before the title from `logo-<name>.svg`. A file in a
repository is linked at the commit that was read; a test checks the form, not that the page
still exists. The `project` sentence is kept in the data and no longer shown on the lesson page.

The marks in `logo-*.svg` (Claude, OpenAI, Pi, DeepSeek, OpenCode, LangChain, LangGraph) are the
single-path icons of Simple Icons 16.38.0, which licenses its files CC0-1.0. Each mark is a
trademark of its owner and is used only to name the source of a link.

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

The introduction has a `referenceLabel`, an `example` and a `reading` too, for its "Go deeper", and a
`readingTitle` that heads its second list, since its pages are two providers' references and not agents.

A lesson without `debug` ends with a button that marks it complete; nothing is graded. No
lesson has a review at present: the forms described here stay in the code, unused.

A review with `type: "cards"` hands the reader cards to arrange. With `mode: "group"` each card
goes under one of the `groups` (an `id` and a `label`), and a card's `answer` is a group id.
With `mode: "order"` the cards are listed as the reader first sees them and a card's `answer` is
its place in the right order, from 1. Such a card has a `role` (`user`, `assistant`, `tool`, or
`app` for what the program does), drawn as its chip, and a `text` that says only what that role
does. The reader drags a card to its place or moves it with its two buttons. Every card has a `why`. Nothing is marked until Check;
then a misplaced card of a group review shows its `why`, and an order review shows the `why` of
the step that belongs at the first wrong place. The reader rearranges and checks again.

A check with `type: "choice"` asks one question: a `prompt`, an optional `context` shown under
it, `options` of `text` and `why`, and the zero-based `answer`, whose `why` starts "This is it".
A picked option shows its `why`, and the check is complete once the answer has been picked.
An option may give a `request` instead of `text`: a list of role and message pairs, drawn as
one line per message with its role chip.

A check with `type: "assemble"`, which no lesson uses at present, has readers assign instruction and
question cards to message roles, inspect the constructed request, then choose
how to add the next user question. Completion requires both steps. The next
request retains the original system prompt and conversation. Completion cards do
not repeat the takeaway already shown above the check.

Source paths are repository-relative Python files. A chapter path names a
Markdown file under `docs/`, which the page links on GitHub. Sketches show a core idea and are labeled simplified;
the source link takes the reader to the actual implementation. Example commands
must match an existing example's arguments. Only the introductory chat example
needs a model API key; the remaining linked examples run offline.

## Interaction and storage

Routes use `#/lesson/<id>/<step>`. A question with a film is one page and
ignores the step; a question whose `film-<id>.mjs` exports `null` falls back to
the earlier four steps, 0 to 3 for Predict, Experiment, Understand and Apply. `#/` opens the learning path. An unknown route falls back
to the path. A search dialog finds questions without navigating away; Escape
closes it. The mobile menu closes when navigating to a question.

A question page is one column. Its breadcrumb stands in the top bar, over the column, and ends with the
question's number ("Lesson 04", "Lesson 02-b"); after it the bar says when the question is an optional deep dive,
gives the expected minutes and says when it is completed. Where the bar is short, the stage's name ends in an
ellipsis and the question's number stays whole; at 1340px and narrower the facts stand under the title instead, and
a phone's bar holds only the number. The completion keeps its room, unseen, until the question is done, so being
completed moves nothing. The title's line ends with the question's part of the
runtime, and a line under it parts the heading from the lesson. A page does not list the question's prerequisites. The lesson's **teaching material** comes next.
Lessons with resources (17–23, 28 and 29) place static evidence and demonstrations in their authored order. **Go deeper** lists their event film as the Run trace and opens it under its lists.
It also links the **chapter, source and runnable example** alongside selected readings. The footer links the
next question in the course's order. In the sidebar and the learning path a unit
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

The course is one line: the reader chooses no route. Resume, next and completion links
follow the order of every lesson, and progress counts them all; an optional deep dive
carries an asterisk and says so in the lesson's facts, and every lesson stays
directly accessible. A route saved by an earlier version is dropped when the page loads. Reordering lessons keeps ids and saved completions intact. Session storage and resume now share `sessions`; old `resume` links redirect there.
`migrateProgress` in `learning-path.mjs` merges either completion and preserves both sets of notes.
It also migrates the earlier `context` id to `hooks`, once per saved progress version.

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
inspecting component contracts. `renderRuntimeMap(lessons)` draws the home map.
A numbered tab carries a lesson's number without a part's letter and links to
`#/lesson/<id>/0`; the parts of a unit that hang on one part of the runtime
share a tab, which opens the first of them and is named after the unit. A part
links to the lesson about it, has its mark from `marks.mjs` before its name, and
takes its colour from its `family`. Given the curriculum's `groups`,
`renderRuntimeMap(lessons, { groups, stage })` adds an axis of the stages on the
map's right (a numbered node for each stage on one line, filled for every stage the map has
reached, and a node for "All" at its end) and, with a `stage`, draws the map as it stands after that group: the parts
`STAGE_CHANGES` adds up to it, lines only between parts it shows, tabs only of
lessons in groups up to it, an `is-new` outline on what the stage adds and a
`~` mark on what it changes; `stageLine(stage)` is the one sentence under the map, empty for the whole runtime.
When a stage is chosen, `showMapStage` in `app.mjs` keeps the axis and moves its marks, fades out the
parts and lines the stage does without, draws the map as `renderRuntimeMap` gives it and fades in what
is new, telling a part by its id and a line or label by where it stands; `tests/book_home_stages.test.mjs`
pins what the map holds at each stage.
The map stands on the page with no frame, heading or buttons of its own.

A figure is authored in fixed coordinates on a 1200-unit-wide canvas, or on the
`width` its spec names, as the home map does. `block` draws a component of one
of five kinds (`process`, `external`, `store`, `gate`, `data`), centres a title
that stands alone, and wraps body text to the box width; `wire` routes an arrow
and puts its label beside the longest segment unless given a position;
`boundary` draws a tinted region, warmer for systems outside the process, or
with look `ground` an inset-coloured area and with look `panel` an outlined
white panel that can sit on a ground, and `align` puts its name in the middle
or at the right; a part the home map draws with `edge`
naming a region sits on that region's edge, which the layout test allows for
that region only; `caption` places free text; `note` draws the closing callout.
While a figure is built these record their geometry, which `engineeringSpec`
returns as `layout`, with `top`, the first row the figure uses.
`renderEngineering` crops the view box to start there, derives the legend from
the layout and grows the canvas to fit the last callout and the legend. A spec's
`key` adjusts the legend, as the home map's does: `skip` names kinds to leave
out, `rule: false` drops the line above it, `call` renames the plain line,
`columns` sets the keys on equal columns, and `colours` adds a key for each
colour family on a row of their own.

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
is escaped before rendering; the memory store shows at most three lines of facts.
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
and `agent-lab-theme-v1` for the theme.
The progress record also stores `path`, defaulting to `core` for existing records.
Completion is added when the reader finds the trace's answer line. A reset
clears progress, first tries and notes after confirmation. Browser-storage failures
leave the current visit functional. Values entered as notes or sample memory
facts are rendered as text, not markup.

Experiment settings, the prediction, its confidence and lock, the conditions
already checked, debugging clicks, hint position and sample memory facts live
in the tab's in-memory state. Reloading resets those experiments while
retaining saved completion and notes. The sample memory allocator does not
reuse ids after deletion.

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

`uv run python -m pytest tests/test_book.py` checks the chapter and source each
question names, packaging and the course's links. If Node.js
is available, it also invokes the standalone contract tests:

```bash
node --test tests/book_learning.test.mjs
```

The tests pin each prediction's answers to the simulation under every
condition, feedback for every wrong option, one culprit per debugging trace,
and that a locked prediction is checked only under a condition it predicted.
They also pin last-turn tool suppression, complete stored batches, context
reservations, approval/isolation separation, evaluation denominators, task
dependencies, narrowed MCP registries, a hook's refusal and its unstored request line, bounded output
repair and non-reused memory ids.
They also check that pictures cannot expose future loop events, start dependent
work early, list a fact the agent has no memory for, or expand a restricted tool selection.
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
keyboard navigation, mobile layouts and both themes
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
state, evidence, controls and the three-stage mechanism stories for seven later lessons: skills,
planning, programs, approvals, coordination, capabilities and trajectory.
[expanded-figures.mjs](../../book/learn/expanded-figures.mjs) authors seven distinct
topologies using the existing renderer's theme, geometry and interaction primitives.
Each prediction is checked against an independent model result and each debugging
trace has one causal contract violation. Settings are illustrative: no real process,
backend, permission change, provider cache or model performance is simulated as
measured evidence. Python examples 17, 18 and 20–24 exercise the runtime instead.
