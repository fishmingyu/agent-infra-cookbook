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
only navigates. The introduction counts once toward the 52 lessons of the course,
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
`top_p` change only the body. A token is one word with the space after it, and in a tool definition, JSON
with no spaces, each word and each run of marks (`pieces`). The page reads the events a
request would produce: the request with a placeholder key, the HTTP outcome, raw JSON or SSE lines and
completion. SSE events keep their order; the displayed event time is when the page reads them, and an
Events row longer than 160 characters ends in an ellipsis where it was cut (`clipped`). First-event
time measures the first returned data event. No response history is kept and tool calls are displayed
without execution. JSON mode requires `json` in an actually sent user/system message, as required by
[DeepSeek’s JSON output guide](https://api-docs.deepseek.com/guides/json_mode/).
The build versions browser assets together, and the local preview serves them
with `Cache-Control: no-store`, so rebuilds do not reuse stale modules.
The request preview follows every edit. Invalid drafts are marked explicitly and cannot be sent; validation
does not leave the previous request body on screen. Copy JSON copies the displayed draft or sent snapshot.
Without the JSON instruction, the UI shows a message beside the switch, and there alone, and disables Send; any other problem stands over Send (`problemShown`).
The page offers no system prompt; lesson 02-b teaches it.
Raw request, its headers, the proposed calls and Raw response set each line as a block (`hangingLines`), so a line
that wraps hangs two places past its own indent; a raw SSE line, like its Events row, also breaks after each comma
between its fields and after a key's colon (`fieldBreaks`), so compact JSON never breaks inside a name. An Events
row's data hangs the same way.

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
other films keep their static code sketches. Before a send the panel previews the request the app would build
from the rule and the session; its Request bar holds only what `chat()` sent, and empties when the second turn
starts, as Message history's does. Every row is a line the program runs. The film has no setting: one rule is set
once and both turns run under it.

| File | Owns |
| --- | --- |
| [curriculum.json](../../book/learn/curriculum.json) | Groups, questions, the idea to keep, concept explanations, reference paths, the code each question shows (`code`), example commands and further reading |
| [code-card.mjs](../../book/learn/code-card.mjs) | The Code and Run card under a lesson's figures, and the lesson as Markdown for the copy button. `codeLines` cuts the highlighted code into lines, `docstringFold` finds a docstring to fold, `snippetFolds` puts it with the lesson's own `folds`, and the card marks the lines of the stage its figure announces (`steps`), scrolling only the code's own box: at once to the stage the figure shows as the page opens, smoothly as the figure moves on, to show every marked line where they fit and else the first. `linesLabel` names a stage's lines once, ranges that touch or overlap merged by `mergeRanges` ("lines 180–183, 187"). Where a stage marks lines further apart than the box shows (`CODE_ROOM`, 22 lines), `stageGaps` folds each run of three or more unmarked lines between them under its first line while that stage is marked, behind a pill that opens that gap alone (`data-code-gap="<stage>:<first line>"`); a gap the reader opens stays open while its stage is marked, and a stage marked anew folds its gaps again. These folds are worked out in the page, and a lesson's own `codeFolds` stand beside them. A snippet that folds its lesson's own blocks (`codeFolds`) folds no stage gaps, so a line carries one fold control at most. |
| [swarm-slots.mjs](../../book/learn/swarm-slots.mjs) | Agent Swarm's knob, the resource kind `slots`: the lesson's six items run with any `max_running` from one to six. `swarmSchedule(n)` keeps run_swarm's order (items start in item order; the next takes the slot that frees first), and six lanes always stand so picking a number moves nothing. `axisSpan(n)` is the axis a pick draws: one slot's whole run, or the shorter run two to six share; the axis, ticks and bars glide on the registered numbers `--ss-span`, `--ss-from`, `--ss-to` and `--ss-slot`. Each bar ends in a status pill, as the lesson's diagram draws its last frame: a clerk's total in `ok`, the failed clerk's "Unreadable" in `danger`, the parent's "6 rows" and "5 of 6 totals"; a pill shows whole or not at all (`.is-tight`), and each bar's title says it. On a phone the bars hold their names alone, and `tableMarkup()` stands the table run_swarm returns under the chart: each row's pill in item order and the parent's answer. The knob is a radio group, so the chosen number carries `aria-checked` alone. Nothing plays |
| [search-demo.mjs](../../book/learn/search-demo.mjs) | Search Indexes' demo, the resource kind `search`: the reader asks the July handbook one of the example's five questions or one of their own, and picks BM25, vectors, hybrid or contextual. It recomputes the four indexes in the page with `agent/ext/indexes.py`'s arithmetic over `examples/58_search_index.py`'s data, and every chunk shows its score, its rank and what the index matched in it: the question's words, the phrases of its concepts, and, for the contextual index, the context it reads in front of the chunk. Chunks keep their order, so a change moves no row; on a phone a chunk keeps no room for a context its index does not read, so its rows grow when Contextual is chosen. Each index is a stage for the code card (`SEARCH_STAGES`). `tests/book_search_demo.test.mjs` checks its data and its first three hits against the example run |
| [learning-path.mjs](../../book/learn/learning-path.mjs) | Resume targets, next questions and progress totals, using stable lesson ids, and what search reads of a lesson: `searchFields` gives its title, then its summary and stage, then the headings it is read under and its idea, and `searchLessons` lists the lessons that match in that order of tiers |
| [text.mjs](../../book/learn/text.mjs) | `emphasis` and `plain`: a lesson's text, with its **marked** words, its links to other lessons (`[text](#/lesson/id/0)`) and its links to pages on the web (`[text](https://…)`, opened with `rel="noopener"`), as markup and as words |
| [engineering.mjs](../../book/learn/engineering.mjs) | The home map: its architecture figure, component shapes, wrapped text, wire labels, the generated legend and the layout geometry the tests check, and the axis of stages beside it |
| [films.mjs](../../book/learn/films.mjs) | The films a page plays, by lesson id: Messages, System prompt and The agent loop, and the Run trace of each lesson with resources; and `events()`, which lists a film's events in order |
| [film-kit.mjs](../../book/learn/film-kit.mjs) | The actors and the recorder a film is written with: each event keeps the bars and counter as they stand after it, and a film that draws something before its first event, as Workspace Layers draws its report, returns `opening()` as its `start`, the bars the player shows before the first event; a `loop` event is marked as one of the app's grey rows, and the chips of you and the model read `user` and `assistant`. `eventKind()` says what an event is, which decides its row's form: a `message` (you or the model), a `step` (anything else), or what the event says with `kind`: a `call`, made with `call(tool)`, an `approval` with `approval(status)`, or a `child` run with `child(status)`. A call names its tool, and each of the three says how it stands with a `status` from `STATUS` in `elements.mjs`. The kind is never read from a label |
| `film-<id>.mjs` | One question's film: its scenario as phases of events, the code they point at, its bars and its one setting. Under the code the player names its `source` (`sourceLink` in `player.mjs`): with the lines it stands on where the code is that file's own (`lines`, as Message history shows lines 32–42 of example 66), and as `in outline` where it is a sketch of the file; `tests/book_films.test.mjs` finds each line of a film with `lines` there, in order. A Run trace plays its lesson's example in the example's words: `tests/book_multi_agent_films.test.mjs` runs the examples of the multi-agent and long-running lessons (Subagents to Always-On Agents) and holds each trace to what its example prints and sends, wherever the two share words: the task, the calls and their arguments, the runtime's errors and statuses, the order of events and the answer |
| [highlight.mjs](../../book/learn/highlight.mjs) | The one rule that colours code: `highlightJSON` and `highlightPython` mark keys, strings, numbers and literals, keywords, defined names and comments with `syntax-*` classes. Every lesson, film and panel calls it. `hangingLines` sets code a line to a block, and `hangStyle` gives a line its indent (`--hang`), so a line that wraps hangs two places in from its own start (`.code-hang`, `.tw-code-line` and `.so-tool-json-line` in `styles.css`). `fieldBreaks` puts a break point after each comma outside a tag and after a key's colon, so compact JSON, as an SSE line or an event carries it, wraps between its fields |
| [player.mjs](../../book/learn/player.mjs) | Plays a film in one fixed box: rows, bars, the highlighted code line, one setting, and transport controls; a film has a title and no `subtitle` or `intro`. A row's label wraps where `rowLabel` lets its code wrap, after an opening bracket, a dot between names or a comma with no space, never inside a name; a short call stands whole on one line (`.player-call`), with the brackets and the comma or colon that follow it, so no line starts with them, and breaks the same way only in a row narrower than it; a hyphenated name is one word (`.player-word`). The film's code wraps at the same points (`codeMarkup`), under its own line's start. An eye marks an event shown to the user; no row is numbered. Its transport is every figure's (`timelineMarkup` from `timeline.mjs`, with `marks: false`): back, Play and next by event, the clock counting the events shown, and a plain slider from before the first event to the last, "shown to the user" beside it. In a Run trace a phase's heading is said whole with the phase's last event; from its first it stands faint (`is-later`) with the words before its colon ("Run 1" of "Run 1: a wrong fix"), or the whole of a heading with none, the two laid in one cell, so no row is left blank and no row already shown moves down. A film with `lean`, and every Run trace, has a one-line head with the setting at its right, no count, and bars named at their left; a Run trace narrower than 640px names each bar over it. `logMarkup()` draws a row in its event's form: a message or a step keeps the actor's chip; a call is a Tool line, its tool's icon and who ran it in the chip's column and a status pill (Completed, Error, Running, Not run) at its end, or under its text where the log is 440px or narrower (`@container player-log`); an approval is a Confirmation, a shield and Waiting, Approved or Rejected; a child run is a Subagent line. The panel repeats the row's head and status. It keeps its height, and the note and the key point stand whole in it: the code gives up height to them, down to four lines and its link, and its own box scrolls to the line that ran as the code card scrolls to its marks (`lineScroll`), never the panel or the page. Where the panel or the log still holds more than its height it scrolls, and the edge past which there is more fades (`data-more`), so a row the log has scrolled past is never cut through its text; under a keyboard's focus the log drops its fade, so its ring is whole. On a phone the panel is 420px tall, a Run trace's 480px. A part not yet recorded is hatched in its actor's fill, the stripes thinned to 45% in dark (`--hatch`) so its name keeps 4.5:1. A segment with `cached: true` is a part a provider read from its cache: it keeps its actor's colour and its title says so, and a bracket under the track spans the run of cached parts from the bar's start (`--cached` on `.player-track`). A bar with `context` is the next request against its window: `usageMarkup()` reads it out as the Context element does, used / capacity and the share, beside the bar in a lean film and in place of the total otherwise. A part whose message has the `system` role, and a chip tagged `system`, take the system's colour (`actorOf` in `film-kit.mjs`), the runtime's grey, whatever actor the film gives them |
| [lesson-resources.mjs](../../book/learn/lesson-resources.mjs) | Reads the ordered `resources` of the lessons that have them (06, 10, 13, 20, 22–33, 38–42 and 45–48) from the curriculum. Renders specimens, tables and definitions; a table's `rowTones` colour the marked words of one column, its last unless its `toneColumn` names another. A table's `rowTones` colour the verdict in the column it names by its heading in `toneColumn`, its last by default (`toneColumn()`), so a verdict has one colour in every lesson. A table of three or more columns carries `is-stacking` and each value the name of its column (`data-label`), so on a phone it stands as one block per row, the first column's name on a small line of its own over the row's name. A diagram can play inline or in a disclosure, and may carry a `note`, a line in plain muted text under it that says what it draws otherwise than its example runs, as Retries does its attempts' lengths. A cell's status in a diagram is the AI elements' status pill, a dot and the word in its tone (`lesson-diagrams.css`), so a schedule reads as a queue; `flow` plays the lesson's flow figure from `flow.mjs`, and `context` draws `groups` of requests on one scale with `requestBars` from `lead-ins.mjs`, each row a label, its segments and a note, and the block's `note` under them, which says where the sizes are illustrative; a segment's tone is its message's role, and `notice` is the runtime's grey, paler than the system prompt's. A lesson diagram, from `lesson-diagram-content.mjs` and drawn by `lesson-diagram-scenes.mjs`, is a schedule on a time axis (Retries, Subagents, Agent swarm, Async tools, Steering, Always-on agents, Evolve a program), a graph (Plans), a tree that grows, a column for each diff from the seed and named so over it (An agent that edits itself), two ways side by side (Programmatic tools) roles side by side (Handoffs: `examples/52_handoffs.py`'s three roles, each its section of the system prompt and the tools a request offers while it is active, `HANDOFF_ROLES`, over the runtime's places, what you wrote last, the extension's state, the next request with its message count and the reply; a call or answer travels down its role's column into the reply, and a transfer changes the role only in the frame after, once its whole batch is saved, the old role going quiet and then the new one lit; on a phone the places are pinned at the card's left edge, as Agent Teams' Board is) or places side by side (Agent teams: each member's status, mailbox and Session over the Board's task list, as columns parted by hairlines with each one's class colour in the band that names it, and nothing drawn between them but what moves; a member's Session stands over its mailbox, and a lane (`[data-lane]`) runs between the members and the Board. At most one pill travels a step, carrying the step's one call (parallel calls are one pill, "claim T1, T2 at revision 0"), and it goes by right angles (`path` on a transfer, `travelMs`): down its own column to a task, up from a mailbox into the Session's last row, or down to the lane, along it and up into another member's mailbox, so it never crosses another member's rows. A call that only makes something appear, as add_teammate does, sends no pill: it shows on its caller and what it makes fades in a stagger later (`cascade`), and what a pill causes changes as it lands (`then`, `cascade`). On a phone each member is as wide as the card shows between its faded edges, so its rows wrap no more than they must, and the scene scrolls, following each step to the member it changes, the effects of its cascade, or where its pill lands, starting at the pill's source and going with it when they stand farther apart than the card shows (`followCells`, `cellsFocus`, `panAlong`), gliding first to a source that stands far from the view while the frame holds its motion (`hold`), and following once where a drag of the slider is let go, while the Board stands pinned at the card's left edge, as wide as the card, each task its id, name and status over what it needs and who holds it; Isolation Levels: the hotel page's order at four levels, each its command's lines over the walls between it and the host's kernel, which runs under all four, then what a way out needs). Isolation Levels reads its commands, the page and the outputs under bubblewrap and Docker from `film-isolation.mjs` (`COMMANDS`, `PAGE`, `OUTPUTS`), and `isolationStop` sends an attempt to the host's kernel only where the film recorded that it reached the host; gVisor and a microVM, which this runtime lacks, print nothing and say what answered. A transfer may name a `fromAnchor` and a `toAnchor`, a cell or a `[data-anchor]` inside one, where it leaves and lands: there an attempt leaves from where its output will stand and lands on the status it becomes. `tests/book_isolation.test.mjs` pins the figure to the table, the film and `sandbox.py`, and runs `examples/70_isolation.py`, which runs the first three commands in the sandbox the machine has with a stand-in key file, comparing what it prints with `OUTPUTS` where bubblewrap or Docker ran. Every diagram moves through `lesson-diagram-motion.mjs`, on the shared `figure-motion.mjs`: `motionPlan(before, after, diagram, mode, slots)` says when each change moves, without the page, and `mountDiagramMotion` plays it with the Web Animations API, so pause and seek stop it anywhere. Its `MOTION` tokens are DESIGN.md's (`--motion-*` in `tokens.css` for what a stylesheet moves); `unitMs` ties the clock to the diagram's `frameMs`. A frame's `then` names cells that change only once its transfers have landed. `sentencePlan(frame, mode, evidence)` in `lesson-diagrams.mjs` says when the frame's sentence shows: once its motion is over, under Play and the next-frame button alike, with its `during` cue, or the last sentence, until then; at once on a seek. Under Play a frame then stays as long as its sentence takes to read (`holdFor`), less the time it has already shown; the sentence a page opens on, and the first one again after Replay, counts as read, so Play's first move comes a frame after the press. Before each change the player captures what is on screen, so a seek that interrupts a motion continues from it; changed words fade out as a `.figure-ghost` where they stood. A placeholder carries `data-empty`; `slots` are the rows beside each one, and the plan fades it out before the first of them shows and back in once the last has gone, holding the frame, and its sentence, a `fade` where a row would come sooner. A schedule bar's words are in `.diagram-label`, and the player sets the bar's `title` and fits its status pill (`.is-tight`, then `.is-dot`); where one bar of a diagram cannot hold the widest status it ever takes with its dot, every status of that diagram goes without it, so a dot never comes and goes with a word's length. A bar with `open` is still running where the axis ends, as Subagents' travel reader is, and its plan fades out there (`.is-open`). A scene wider than its card is scaled to it (`stageZoom`, with no least zoom above a phone, where a schedule keeps its lanes' names beside its axis); on a phone it keeps its size and scrolls inside the card. There a schedule's scene takes its least width from `leastUnit`, the width of one unit of time at which every bar holds its name and widest status and every time on the axis stands clear (`--unit-min`), its lanes' names are pinned at the card's left edge, and the scene scrolls to keep the clock in view with the bars the frame changes, their names and statuses whole: `clockFocus` starts the earliest of them at the left edge where the clock still shows with it, and else puts the clock two thirds of the way in. A scene with no clock, as An agent that edits itself's tree, scrolls to the version a frame shows anew, or to the versions the lines it marks join where it only names a path; where that path is wider than the card, the view stands on its first parent and goes along it to its last version (`followChange`). In a figure that `grows`, the plan's `lines` draw the line to a new version from its parent, and the version stands as the line's tip arrives; the line counts as the frame's motion, so its sentence names the version only once it stands, its `during` cue naming the parent drawn until then. A specimen's code wraps on a phone, compact JSON after a comma, so what changes at a line's end stays in view. `tests/book_diagram_motion.test.mjs` pins the clock, the bars, the order of a transfer, when the sentence shows and the stylesheet's cursor and labels. A figure names in a comment the example it plays; `tests/book_multi_agent_examples.test.mjs` runs examples 10, 18, 21, 22, 52, 53 and 56 and compares what they print with the Subagents, Plans & Verification, Durable Approvals, Agent Coordination, Handoffs and Agent Teams figures. |
| [mark.svg](../../book/learn/mark.svg), [mark-large.svg](../../book/learn/mark-large.svg) | The book's mark, for 32 and under and for 48 and over. The top bar and the opening screen paint it in `--ink` through a CSS mask; every page's tab icon is `mark.svg` itself |
| [tokens.css](../../book/learn/tokens.css) | The book's fonts, colours for both themes, type scale, reading measure and motion tokens (`--motion-*`). `DESIGN.md` says what each is for |
| [scenes.css](../../book/learn/scenes.css) | The home map's presentation and the `--fig-*` theme colours; `--fig-outside-fill` is the ground of a system outside the runtime, `sunken` in light and `stage` in dark |
| [player.css](../../book/learn/player.css) | The film player: its fixed box, actor colours, bars, the rows of each form and the phone layout, where a call's status goes under its text and a lean head's setting keeps the head's width, its options wrapping, each whole, when they do not fit. A bar's legend wraps too, and `reserveLegends` in `player.mjs` gives it the height of the most lines any event of the run needs at the player's width, so no event moves what stands under it |
| `tools-walkthrough.mjs`, `tools-walkthrough.css` | The Tools lesson's four stages, played on the shared timeline one frame each (`toolsTimeline`): example 03's run, the tools `config/tools.json` registers (`DEFINITIONS`), its one message (`MESSAGES`), the call its scripted model writes (`CALL`) and a scripted add fixture for the tool message, which `tests/book_basics_examples.test.mjs` holds to what the example prints; paired code/message panes, scoped type styles and the mark that matching names share; the app releases playback when leaving the lesson. Each stage is announced to the code card, which marks `Tool.definition`, `ToolRegistry.definitions` and the lines of `ToolRegistry._run` that resolve a call and return its result. The second stage's note says why a card and the function under it on the first may differ in name: the model sees definitions, not code, and get_json runs read_json, as `config/tools.json` maps it. The first stage's cards stand side by side where the pane has room for the widest name and one to a row where it does not; under 600 pixels the two panes stand one over the other. A stage that changes cross-fades through a `.tw-ghost` of the one before, and the arrow keys step a stage on the slider too. The stylesheet holds the frame both walkthroughs share (`.walkthrough`, `tw-*`), and stands a flow figure's pill marked `is-tree` from its left edge, as Tracing's journal draws its spans (named as the runtime names them, `child.activation` and `model.attempt`), a step in for each span they run under, so spans of one depth line up | The stylesheet holds the frame both walkthroughs share (`.walkthrough`, `tw-*`) |
| `marks.mjs`, `lucide-LICENSE.txt` | A mark for each part of the runtime, by the part's id on the home map, and `mark()`, which draws one at a size. The drawings are icons of Lucide 1.74.0, unchanged, under the ISC licence in the second file. The home map draws a part's mark before its name; an outside system has none |
| `flow.mjs` | The flow figures, by lesson id (Structured output, Sessions, Branches, Context compaction, Retrieval, Saved facts, Hooks, Skills, Tool search, Model Context Protocol, Approval, Permissions, Sandbox, Prompt injection, Agent coordination, Durable execution, Durable approvals, Outcomes, Shared budget, Tracing, Workspace tools, Edit test fix, Commands and tests, Checkpoints, Final state, Optimize the prompt, Skills from experience): the parts and lanes of the stage, the things that travel it, and per stage the frames that move, change or hide them. A lane may name the x it starts and ends at, and a part may list the tools or the text it holds. A scene with `wires` names each line on the line and stops it at the edges of the lesson's part; a frame's `gate` names the part that acts in that frame. A scene without a `timeline` shows its stages as tabs that play alone, as Hooks does. A stage may fade a part it does without (`off`) or leave one out (`hide`), a frame may do either too, a lane may be a `plain` line, a part may be an outline around others (`frame`), a bare name (`bare`) or a window, a disk or a file (`kind`), a lane with `x` runs down, and a frame may `set` sizes on a thing, which the compaction figure's bars are drawn from. `flowState` gives every thing's place after a frame, which the tests read, and `origins`, the things a frame put out of sight at a place of their own, which come out of there when next shown. A stage shrunk to its card scales a line's name back up to 11px on the screen (`--name-scale`, `LEAST_NAME`); a stage that scrolls inside its card, as on a phone or where it stops at its least zoom, fades the edge past which there is more of it (`data-more`) and keeps what each frame acts on in view as it begins, whether a step, Play or a seek reached it: `flowFocus` in flow-motion.mjs says what that is, strongest first (a thing that travels; else, the latest first, a line's end, a thing that appears or a row a step starts to use; else a gate), where what travels sets off, and what the frame finishes with; `followLeft` where the stage scrolls to, at once under reduced motion. A line's span holds the part it lands in, which shows whole where it fits (`whole`), and a row that appears in a detail panel as the line into the part the panel magnifies lands (`mirrors`) is what the frame finishes with, so the view stands on the panel's rows. What is wider than the view, as a panel's rows, keeps its start and the name of the part it starts in in view. Where something travels, or a line draws, from out of sight of where the view would end, `followPath` stands the view at its source and `panAlong` in figure-motion.mjs scrolls on with the pill or the line's tip, in step, so the source is seen to change before the pill lands; where the view stands far from that source, it glides there over `travel` first, and the frame's motion and sentence wait for it (`glideFor`, `deferPlan`). A frame that names its subject in `about` (`flowSubject`) finishes with it, and keeps what it acts on beside it where both fit; a figure opens on its first frame's subject at once. Context compaction names, in each frame, the stretch of its bars that frame changes, by its x (`stretch`), and its rows' names stay pinned at the card's left edge while the bars scroll under them, so the view keeps that stretch right of them (`inset`). Dragging the slider follows once, where it is let go. `flowFocusAt(id, from, to)` gives the focus by timeline position, and with a `from` of null the first frame's subject, for `tests/book_layout.test.mjs`. Every flow figure moves through `flow-motion.mjs` as a lesson diagram moves: Play and the next-frame button play a frame's own motion, and a frame lasts its `frameMs` and never less than that motion; Previous, a seek and a place's tab settle at once; Pause, leaving the viewport and hiding the tab pause the figure. Sessions pairs a high-level Harness diagram with Context and Session detail, drawn with the home map's lines: the Loop saves to Session, Context loads from Session, and the Loop uses Context. Saved Facts draws the same three lines beside Memory, Session standing over Context, and its call and result enter Context together, as one batch. Source messages appear in Session when the Loop saves them; a later copy starts at those Session rows and rises into Context, as each request is built from what the session holds. Its code card is `SQLiteSession`, which writes each batch through as the figure saves it, and its example runs with `--backend sqlite`. Model and Tools origins stay explicit, with solid active links and filled message highlights. Its chapter controls are Save results, App closes and Resume; pausing or seeking updates both views. Every other figure plays on the shared timeline, and a frame's `caption` is the one sentence at the figure's foot. A scene's `title` names the example it plays; with a `subtitle` the title and that line stand outside the card as a section heading, and `headRule` draws a line under the title where the first thing under it is bare text. A lesson diagram takes a `subtitle` in the same way, and `footRule` draws a line over its sentence where it ends in bare text. The stage ends at its lowest box. A part with `as` is a part of the runtime: it carries that part's mark from `marks.mjs` and the colour of its class on the home map; `family` gives a part a class's colour without a mark. A scene with `detail` has an overview and two detail panels, placed by `OVER` and filled by rows; Tool search has three lists and no overview, and draws `examples/69_tool_search.py`'s run: its hundred tools, the three every request offers, the search and the two calls, which `TOOL_SEARCH` gives `tests/book_extensions_examples.test.mjs` to compare with what the example prints, its two controls described by the start of the runtime's own descriptions (`CONTROLS`), and Retrieval four places (the document, Memory, the search, Context). Its handbook is `examples/49_documents.py`'s (`HANDBOOK`), cut at blank lines with its headings left out, and drawn by `textLines` as a bar for each line with a mark on every word of the question; a passage is named by the file and its lines, `bm25` scores each name and text together as `Knowledge.search` does with `BM25Index` in `agent/ext/indexes.py`, the two best enter Context inside one tool result, and `handbookPassages`, `SCORES` and `ANSWER` give the tests what `tests/book_context_examples.test.mjs` compares with the example's output. An empty panel says so until its first row arrives. A rule between two rows of a panel stands halfway between the one's lower edge and the next one's upper edge, so a message of several lines, as Skills' listed system prompt, keeps a row's gap to it. `tests/book_flow_details.test.mjs` pins what those figures show. A scene's `metrics` are the numbers over the stage, each `{ id, label, start }`; a frame's `metrics` sets some of them, as text or `[text, tone]` with a tone of `ok`, `warn` or `bad`, and a value stays until a frame sets another. A stage's `tag`, `problem` or `fix`, follows the step's sentence, or a frame's from that frame to its stage's end, as Edit, test, fix tags its first stage a problem only from the failure its run finds; and its `down`, or a frame's, names the process outlines (`frame` parts) that have exited. A lane's `nameAt` places its name, as past a process outline; a lane with `labelAt` and `still` keeps its name shown, as Model Context Protocol names its transport, and a name given as a list stands on as many lines. A part a thing rests in names itself at its top (`top`), and the thing stands in the room under the name, at `restIn(box)`; `tests/book_flow_holders.test.mjs` checks, for every frame of every flow figure, that a pill resting in a part stands inside it and clear of its name, and that a line's name between two parts fits the gap between them at 1100 pixels, where it is held at 11px, a point's name, as the transport's, 4px clear of both outlines. Skills draws `examples/17_skills.py`'s run: its system prompt is the one `Catalog.listing` writes, the heading that names read_skill included (`SKILLS_HEADING`), which `tests/book_extensions_examples.test.mjs` compares line for line with the request the example sends. Durable execution and Durable approvals draw the parts that hold state side by side with `holdParts` and `holdLanes`: a worker process with the Loop and Tools in it, the run journal, and a system outside the runtime; Agent coordination draws two workers, the board and the shared report, and under them the App, which reads revision 1 and starts Bo's new run with it, so no revision travels through the board; Durable approvals sends its question along "ask" and Kim's decision back along "decide"; Worker B's run pauses again on the pending decision (`Paused`, as `examples/21_approvals.py`'s second process does) and reads the approval only once the app resumes it after Kim decides, and in both durable figures a read leaves the record it reads and a reply the order system, and a new worker stands before it reads. `tests/book_flow_holders.test.mjs` checks that in these figures every pill at rest stands inside a part, never on a line or across an outline. Outcomes the Loop and Tools, the folder and the grader, with parts of their own. Shared budget sets the token ledger beside a parent run, two child runs and the model API; Tracing sets the trace journal beside a parent run and a worker process that is replaced. `tests/book_budget_tracing.test.mjs` runs `examples/29_shared_budget.py` and `examples/36_tracing.py` and holds both figures to what they print. The Coding Agents figures name the workspace's own files: Workspace tools sets the workspace, Tools and Context side by side; Edit, test, fix the Loop, Tools, the sandbox the tests run in and the workspace; Commands and tests a command's process in the sandbox, where the code comes in from the workspace as the tests import it and a test's verdict shows as it lands; Checkpoints the checkpoint store beside Tools and the workspace. `tests/book_flow_holders.test.mjs` pins what survives each crash and refusal, and what each coding figure ends with; `tests/book_coding.test.mjs` runs `examples/50_workspace.py` and `examples/68_commands.py` and checks the coding figures' files, calls, results and numbers against what they print: Edit, test, fix makes the example's six calls in its order, Workspace tools its file tools' calls, and the failure Edit, test, fix opens on is what the example's tests print. Every value a metric takes is laid unseen under the one shown, so the row never changes height; on a phone two metrics stand to a row, an odd last one across it, a number's name and value two rows of the grid they share, so two in a row stand level under names of one line or two. A tool call that travels is `callPill(tool, text)`: the pill with its tool's icon from `elements.mjs` before the text, as a Tool line shows it, and the tool's name in `data-tool`, which the tests read, and a shell command a model proposes is a card with the terminal's icon on its first row; a stopped call shows the stop mark in the icon's place, so it keeps its width. A lesson listed here shows its figure in the film's place, and a lesson with resources shows it where they say `flow`; the styles are in `tools-walkthrough.css` with the shared frame |
| `structured-output.mjs`, `structured-output.css` | Structured output highlights a schema inside compact request JSON beside the resulting answer; where its section is under 720px wide the answer stands under the request, the arrow turned down, and the JSON of both wraps under each line's own start. Under it, an answer to the same request under each of three response formats (none, JSON object mode, JSON Schema) stands in three cards, each marked for whether it is valid JSON and whether it matches the schema; `answerChecks()` works the marks out from the answers. Then the two ways the page goes on to play stand side by side on the Loop's four parts, each marking the part that enforces the schema: the model as it generates, or Tools on a call, with a line back for an error. Two independent animations show probability replacement, changing token sets, filtering and token movement during provider generation,  then, on the parts of the runtime, one box that rides from part to part while the tool-definition and assistant-message JSON under it follow: a field-level validation failure, a matching tool-error message sent back and a corrected call handed on. Each is a stage with its title in a band, keeps its scene elements mounted and plays on every figure's transport over a plain track (`timelineMarkup` with `marks: false`): single steps, a clock, seeking, resumable pauses and fixed caption space; a step that interrupts a transition shows its frame settled. `toolLayout(width)` stands the tool figure's parts for the width it has: two rows, three rows of two, or three rows with the box as a dot. The page ends on example 13's run as message rows (`COOKBOOK_RUN`). `tests/book_output.test.mjs` checks normalization, token legality, the example’s most-probable selection, pacing and schema reuse, error-message continuity, the way each step of the tool figure travels, that its parts fit each width, and that the last section's rows are what `examples/13_output.py` prints. The older output flow remains registered but is not rendered by the lesson. |
| `lead-ins.mjs`, `lead-ins.css` | The still sections of a lesson, by lesson id: `before` its figure and `after` it, and `takeawaysMarkup`, the points a core lesson in the newer form ends on. Model Context Protocol's opener, a row of four parts a stream runs along (`flowline`), is drawn a second time as a column (`TALL`) that a phone shows in its place, the stream running down it, so no word of it is scaled down. A section is a title, an optional line beside it (`sub`), a sentence or two, an optional `note` and an optional figure; one with no title is a sentence or two alone, after the figure, built from the module's helpers (`bar` for a request to scale, `bars` for several on one scale and `requestBars` for groups of them on one scale with no window, where a segment's tone followed by `cached` (`"system cached"`) marks a part a provider read from its cache: the part keeps its colour, a bracket under the bar spans the cached run from its start, and the legend key `cached` draws that bracket, `map` for a few parts stood in rows and columns with the arrows between them, drawn also turned, its columns as rows, when it is wider than it is tall, which a phone shows, `sides` for two pictures side by side, a row that wraps with a line drawn in the gap before each picture and above it, clipped at the box's edge, so the layout needs no container query, `doc` for a file, `table`, `rows`). The two pictures that keep moving, the round trip and the stream, fit the section they stand in (a container query): the stream's arrows (`--lane`) shorten where it is under 920 pixels, and a picture stands upright where it is narrower still (760 for the stream, 540 for the round trip), the parts one over another and their lanes (`is-upright`) running down between them; with reduced motion the stream keeps its first pieces on the Model's arrow. `partsFigure(name)` gives a small picture of parts for a lesson that writes its own sections, as Structured output does. `leadIn(id, where)` gives the markup, which `app.mjs` places around the lesson's figure and, for the first lesson, above its workbench, and `fitStills(root)` scales a picture drawn at a fixed size (a map, a round trip, a stream, a row of parts) to the box it stands in where that is narrower. A bar's part whose name, measured in its font, does not fit its segment whole is named under it (`is-under`) where it is its row's only such part and the row names nothing else there, and else only by the legend (`is-unnamed`). A row's words wrap and its chip column is one width; under 600px columns and compared pictures stand one under another, and a `table` of three or more columns stacks as a lesson's resource table does. `tests/book_lead_ins.test.mjs` pins their length and the words each defines. The window sizes named under the Context compaction picture (GPT-4o 128,000, GPT-5 400,000, Gemini 2.5 Pro 1,048,576) are the `context_length` values OpenRouter's model list gave on 2026-11-18, the list `agent/model/client.py` reads a model's window from |
| `time-axis.mjs` | The figure of Updates & expiry: `examples/19_retrieval.py`'s week of saves under two keys, each saved twice, and `searchAt(key, day)`, what a search finds on a day and why. The reader moves a range input, whose thumb stands on the line of "now"; nothing plays. On a phone the week scrolls inside the card under its keys, opening on "now" |
| `timeline.mjs` | `announceStage(el, name)`, which a flow figure, a lesson diagram and a film call as their stage changes: it sets `data-figure-stage` and sends a `figure-stage` event that the code card follows. The transport every played figure has: `transportMarkup` (back, Play and next, and the clock) and `timelineMarkup`, which sets it beside the track, with each stage marked on it or, with `marks: false`, a plain track; `playButton` lays Play, Pause and Replay in one cell and `playState` shows one, so the clock and the track never move. Shared progress-bar template: per-lesson frame intervals, chapter/frame coordinates, accessible previous/next-frame buttons, equal stage spacing, small key marks and vertical resize-aware guides to numbered stage labels. `mountTimelineGuides` stands each name beside its number, or under it on one line where one would reach the next number (`namesCrowd`); where a name would then be wider than its number's room, and so wrap, or two names would stand within `NAME_GAP` (12px) and read as one phrase (`namesCut`), the numbers stand alone and the current stage's name starts under its own number, held inside the track, so no figure's stage name wraps. Track coordinates map to actual frames independently of frame counts. `flow.mjs` supplies each lesson's frames; Sessions uses 1800ms instead of the 900ms default. `stageZoom(room, width, phone, least, above)` is the one rule by which a flow figure's stage and a lesson diagram's scene fit their card: scaled to a narrower card, held on a phone (`PHONE_QUERY`, 600px and under) at `least` and above a phone at `above`, `LEAST_ZOOM` (11/13) unless a lesson diagram passes 0, and scrolled inside the card below that, so a flow figure's smallest words, at 13px, never stand under 11px on the screen above a phone. |
| `figure-motion.mjs`, `flow-motion.mjs` | The book's one motion. `figure-motion.mjs` holds the `MOTION` tokens (`fade`, `grow`, `travel`, `stagger`, `unit`; `tokens.css` mirrors them as `--motion-*`) and `motionRunner(root)`, which a lesson diagram and a flow figure play their changes with: it fades in, fades out where a thing stood, recolours, cross-fades words through a `.figure-ghost` (stage.css), or, with `apart`, as a lesson diagram's status, fades the old words out and then the new ones in, so two words never share a spot, and holds every effect, the stylesheet's transitions too, on Pause. Its `panAlong` scrolls a figure that scrolls inside its card with what travels, in step with the pill; with a `wait` (`glideFor`: `travel` where the view must go farther than 24px), it first glides to where the pill sets off on the travel easing (`eased`), keeping that time on an element of the figure so Pause holds it, while the frame holds its motion. `flow-motion.mjs` moves a flow figure: `planFlowMotion(before, after, { boxes, lanes, start }, mode)` says, without the page, how each thing moves from one `flowState` to the next (`travel`, `emerge` from a place a frame put it out of sight at, `carry` there, `appear`, `leave`, `look`, or `glide` on a seek) and when each part, line, metric and thing changes: a part that sends first, what it acts on as the thing lands, a line a step starts to use drawn with what travels it, or, where it leaves a part another line or thing of the step reaches, once that has landed there (Context loads from Session after the save reaches Session), a line of straight runs that turns a corner (`d`) drawn as a straight one is, and a thing on that line shown as its tip reaches it. A scene's `mirrors` names, for each detail panel, the part of the overview it magnifies, so a row appears in the panel, and the panel lights, as the line into that part lands (Sessions, Saved Facts). Mode `play` is a frame's own motion, `jump` a seek and `settle` reduced motion. `mountFlowMotion` captures what is on screen before each frame, so an interrupted motion goes on from where it stands, and plays the plan. `flowMotionPlan(id, from, to, mode)` in `flow.mjs` gives the plan by timeline position, which `tests/book_diagram_motion.test.mjs` reads with the lesson diagrams' plans. |
| `session-layouts.mjs`, `session-layout-demos.css` | The independent [Session layout comparison](../../book/learn/session-layout-demos.html) offers an overview with magnified detail and a single expanded view. The optional Sessions `layout` argument on `flowMarkup`, `flowState` and `mountFlow` changes geometry while preserving the authored frames and commit order; the course defaults to overview A with dashed magnification guides. Both views place a Report file entry inside an external File System; the expanded view uses a cylinder for Session. Switching views preserves the current frame and pauses playback. |
| `elements.mjs`, `elements.css` | What the AI elements demo and the lesson figures share: the Lucide icons (`ICONS`, `icon()` to draw one in place and `sprite()` for a page that uses `<use>`), `toolIcon()`, the icon of a tool by its name (a file to read or write, a search, a terminal, code, the web, mail, records, a clock, a child run, the wrench for any other), `STATUS` and `status()`, a status pill of a dot and its words on a pale `run`, `ok`, `warn` or `danger` fill or outlined with none, and the styles of an icon, a tool's line and the context readout (`.ae-usage`). `index.html` and the demo page load the sheet |
| `ai-elements.html`, `ai-elements.css`, `ai-elements.mjs` | The independent [AI elements demo](../../book/learn/ai-elements.html): the forms of shadcn/ui's AI Elements (Tool, Confirmation, Context, Reasoning, Plan, Queue and task, Subagent, Checkpoint, Terminal, Test results, Sources and inline citation, File tree) drawn in the book's tokens, type and Lucide icons, each in its main states on the July expense report run, with one line naming the lesson it would serve. The lessons draw the same forms from `elements.css`: a film's log, a lesson diagram's statuses and a flow's tool calls. An element is a line that opens with `<details>`; status is a pill, the icon takes the actor colour of whoever acted, and nothing has a shadow. The module puts the icon sprite from `elements.mjs` on the page, switches the theme, colours JSON with `highlight.mjs`, and answers an approval, a checkpoint's Restore and the context and citation disclosures, each state laid in one cell so nothing moves |
| `stream-replay.mjs`, `stream-replay.css` | The Streaming lesson's panel: the first lesson's response views, answered by the scripted model at a slower pace, chunk by chunk with the answer assembled so far beside the raw lines and stream events. Its status row says where the tool call stands: arriving while its arguments stream, ready to run once the response has finished. Its tabs take the arrow keys, Home and End. `tests/book_basics_examples.test.mjs` holds its pieces against what `examples/67_stream_pieces.py` prints. Each Send starts from an empty panel. What the latest event added is filled in the answer and on the raw lines that carried it, and a caret stands where the answer last grew while the stream is open; without a stream the whole answer is one such piece. The answer is set a line to a block (`answerMarkup`), and the raw lines break between fields (`fieldBreaks`), so each wraps under its own start. `replay()`, `answer()`, `arrived()` and `marked()` are what its offline tests read; nothing is sent |
| `tablist.mjs` | Every tab list's keys: `tabList(list, choose)` moves the choice with the arrow keys, Home and End, wrapping at the ends, and `chooseTab` marks the tab chosen as the list's one Tab stop. The request's two lists, the stream's raw views, the code card's Code and Run and a flow figure's places use it |
| [app.mjs](../../book/learn/app.mjs) | Routes, the lesson page, the home map's stages, local progress and search |
| [styles.css](../../book/learn/styles.css) | Responsive workbench layout, focus and reduced-motion presentation, and the colours of the `syntax-*` classes |
| [build_book.py](../../scripts/build_book.py) | Course installation, versioned modules and link checks |

The browser course is a presentation layer outside `agent/`. Its figures and films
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

The build also reads each question's `code`, a list of `file::Name` or
`file::Class.method` references, and writes the source of each, with its first
line's number, into the built `curriculum.json` as `snippets`. A name is a function
or class the file defines, or a name one of its statements assigns, as Edit, test,
fix shows `examples/50_workspace.py::STEPS`, the calls its scripted model makes; a
name the file does not define stops the build. A question's `codeSteps` maps a stage of its
figure, by name, to anchors: a piece of text one line of the snippets holds (or
pieces joined by a newline that lines one after another hold, where no one of
them names one line alone), a pair of them that marks the lines from the first
to the second, or a piece of text and a count that marks that many lines from
it. `code_steps` writes them as
`steps`, each range `[snippet, first, last]` inside one snippet and numbered as
in its file, so two snippets whose numbers overlap never share a mark. An anchor
that no line or more than one line holds, one under 11 characters, a pair split
between snippets or out of order, and a count past its snippet stop the build: a
change to the code fails it rather than leave a mark where it was not meant. A stage the code does not run has no
entry; `tests/book_code_card.test.mjs` checks that every stage named is one the
figure plays, under any of its film's settings. A question's `codeFolds`, anchors
read the same way, names blocks of machinery its figure does not teach:
`code_folds` writes them as `folds`, each block's first line in view and the
rest folded under a control at its end, and stops the build when a fold would
hide a line a stage marks. The Agent Loop names each request of its film by
what its reply brings ("Request 1 · tool calls", "Request 3 · the answer") and
marks the lines of `Loop.run` that request runs: the turn, the request built
and sent, the check for calls, then the batch or the recorded answer and
`return run`; its folds keep each request's lines inside the code's box. It adds `exampleAbout`, the first paragraph of
the example's docstring, and writes `llms.txt` at the root: the questions by
stage, each with its line, its chapter and its code, as llmstxt.org lays an
index out. The code a question shows is versioned with the modules.

The final check covers HTML paths, fragments and local assets, and that each
question's `doc` and `source` exist in the checkout. `check` performs the same
validation without rebuilding. [test_book.py](../../tests/test_book.py) builds the
book into a temporary directory, so the test suite, and with it CI, catches a
broken link. `serve` reads the generated directory and binds `127.0.0.1:3000` by
default; `--port` changes the port. Editing sources requires a rebuild, then a
refresh.

## Question data

Each lesson has a stable unique `id`, a group id, a title, a summary, the idea to keep, a source
path, a chapter path (`doc`), an example command and its readings. Its page is one column: its
figure (a flow figure, a film, a panel of its own, or its resources) with the still sections around
it, the idea to keep, the button that marks it complete, and the readings.

The idea to keep has two forms. The older one is a `takeaway` paragraph and `concepts` (a term and its
explanation). A lesson in the newer form has neither: what they taught stands in its still sections, where the
reader first needs it, and a core lesson (`"path": "core"`) may have `takeaways` instead, one to three short
points that restate what the body has taught, which `takeawaysMarkup` in `lead-ins.mjs` lists under the same heading. A deep dive has no
`takeaways`. Search reads `takeaway`, or the `takeaways` of a lesson in the newer form, with the lesson's title, summary, stage and the headings it is read under. A summary marks a **bold** focus only in a lesson with resources; any other is a plain sentence or a
question, with its stop, which `tests/book_text.test.mjs` checks. A lesson that names another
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
the `example` command; then any `moreExamples`, each an `example` command and a `note` on what it adds, as Tool
search lists the MCP example that searches a server's hundred tools, a command that does not fit after
its note moving whole to the next line; then, for a lesson with resources, the Run
trace, which opens the lesson's film
under both lists. "In other agents" has the lesson's `reading`: one to three pages on the
same mechanism. Each has a `source` (the agent), a `title` that starts with the source and says in
two to six words what is worth reading there, a `note` that is the page's own title, and an
`href`. The source's mark is drawn before the title from `logo-<name>.svg`. A file in a
repository is linked at the commit that was read; a test checks the form, not that the page
still exists. The `project` sentence is kept in the data and no longer shown on the lesson page.

The marks in `logo-*.svg` (Claude, OpenAI, Pi, DeepSeek, OpenCode, LangChain, LangGraph) are the
single-path icons of Simple Icons 16.38.0, which licenses its files CC0-1.0. `logo-huggingface.svg` is a
plain smiling face drawn for the book in the same form, one path on a 24 by 24 grid, and copies no artwork.
Each mark is a trademark of its owner and is used only to name the source of a link.

The introduction has a `referenceLabel`, an `example` and a `reading` too, for its "Go deeper", and a
`readingTitle` that heads its second list, since its pages are two providers' references and not agents.

Every lesson ends with a button that marks it complete; nothing is graded.

Source paths are repository-relative Python files. A chapter path names a
Markdown file under `docs/`, which the page links on GitHub. Example commands
must match an existing example's arguments. Only the introductory chat example
needs a model API key; the remaining linked examples run offline.

## Interaction and storage

Routes use `#/lesson/<id>/<step>`. Every question is one page and ignores the step, which
links from when a lesson had four steps still carry. `#/` opens the learning path. An unknown route falls back
to the path. A search dialog finds lessons without navigating away; its top stays put while the results filter, the arrow keys move
through the results (the field names the one they stand on with `aria-activedescendant`) and Enter opens it, or the
first; Escape closes it. Search and the path list show a summary without its closing stop, as a lesson's heading
does. On a phone the sidebar is a drawer: closed, it is `inert`; the menu button opens it with the focus on the
current lesson, and Escape or the button closes it with the focus back on the button. The mobile menu closes when
navigating to a lesson.

A question page is one column. Its breadcrumb stands in the top bar, over the column, and ends with the
question's number ("Lesson 04", "Lesson 02-b"); after it the bar says when the question is an optional deep dive,
gives the expected minutes and says when it is completed. Where the bar is short, the stage's name ends in an
ellipsis and the question's number stays whole; at 1340px and narrower the facts stand under the title instead, and
a phone's bar holds only the number. The completion keeps its room, unseen, until the question is done, so being
completed moves nothing. The title's line ends with the question's part of the
runtime, a button that copies the lesson as Markdown (its idea, notes, code,
example and links, from `lessonMarkdown` in `code-card.mjs`) and the previous and
next questions; on a phone they take a row under the title. The left and right
arrow keys follow those two when nothing on the page has the focus. A line under
the heading parts it from the lesson. A page does not list the question's prerequisites. The lesson's **teaching material** comes next.
Under the teaching material and above the idea to keep, a card has two tabs: **Code**, the question's
`snippets` with their line numbers, a link to those lines on GitHub and a copy button, and **Run**, the example's
command, with `uv` or `python3` (the choice is kept in the browser), its docstring and whether it needs a key. Both
panels share one cell, so switching moves nothing under the card.
Lessons with resources (06, 10, 13, 20, 22–33, 38–42 and 45–48) place static evidence and demonstrations in their authored order. **Go deeper** lists their event film as the Run trace and opens it under its lists.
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
in a fixed set is laid in one grid cell with every other variant unseen, so the box
fits the longest variant from the start. A walkthrough draws all its states at the
tallest state's height, and only the row just revealed animates. `DESIGN.md` lists the rules for new work.

The course is one line: the reader chooses no route. Resume, next and completion links
follow the order of every lesson, and progress counts them all; an optional deep dive
carries an asterisk and says so in the lesson's facts, and every lesson stays
directly accessible. A route saved by an earlier version is dropped when the page loads. Reordering lessons keeps ids and saved completions intact. Session storage and resume now share `sessions`; old `resume` links redirect there.
`migrateProgress` in `learning-path.mjs` merges either completion and preserves both sets of notes.
It also migrates the earlier `context` id to `hooks`, once per saved progress version.

`renderRuntimeMap(lessons, { done })` in `engineering.mjs` draws the home map; `done` is the set of completed
lesson ids, which fills a tab whose every lesson is done, keys a filled tab as "completed" once one is, and counts
each stage's completed lessons after its name on the axis.
A numbered tab carries a lesson's number without a part's letter and links to
`#/lesson/<id>/0`; the parts of a unit that hang on one part of the runtime
share a tab, which opens the first of them and is named after the unit. A part
links to the lesson about it, has its mark from `marks.mjs` before its name, and
takes its colour from its `family`. Given the curriculum's `groups`,
`renderRuntimeMap(lessons, { groups, stage })` adds an axis of the stages on the
map's right (a numbered node for each stage on one line, filled for every stage the map has
reached, and a node for "All" at its end; where the column has no room for it beside the map, the stages stand under the key, on two even columns, and on a phone one to a row) and, with a `stage`, draws the map as it stands after that group: the parts
`STAGE_CHANGES` adds up to it, lines only between parts it shows, tabs only of
lessons in groups up to it, an `is-new` outline on what the stage adds and a
drawn mark on what it changes, whose title and `aria-label` say what the stage changes there; `stageLine(stage)` is the one sentence under the map, empty for the whole runtime.
When a stage is chosen, `showMapStage` in `app.mjs` keeps the axis and moves its marks, fades out the
parts and lines the stage does without, draws the map as `renderRuntimeMap` gives it and fades in what
is new, telling a part by its id and a line or label by where it stands; `tests/book_home_stages.test.mjs`
pins what the map holds at each stage.
The map stands on the page with no frame, heading or buttons of its own.

The home map is authored in fixed coordinates on the `width` its spec names. A part is
a component of one of five kinds (`process`, `external`, `store`, `gate`, `data`);
`wire` routes an arrow and puts its label beside the longest segment unless given a position;
`boundary` draws a tinted region, warmer for systems outside the process, or
with look `ground` an inset-coloured area and with look `panel` an outlined
white panel that can sit on a ground, and `align` puts its name in the middle
or at the right; a part the home map draws with `edge`
naming a region sits on that region's edge, which the layout test allows for
that region only. While the map is built these record their geometry, which `engineeringSpec`
returns as `layout`, with `top`, the first row the figure uses.
`renderEngineering` crops the view box to start there. The key is derived from
the layout and stands outside the map's scroll box, as a list under it (`map-key`),
drawn with the map's own classes: `renderRuntimeMap` places it, and on a phone it
wraps on two columns under a map that scrolls sideways. A spec's `key` adjusts it,
as the home map's does: `skip` names kinds to leave out, `call` renames the plain
line, `columns` sets the keys on equal columns, and `colours` adds a key for each
colour family on a row of their own, with "completed" after them. A map drawn with
stages keys "new part" and "changed part" on a third row. An entry the map does not
draw now keeps its cell unseen, so the key's height is the same at every stage.

Figure colours are CSS custom properties (`--fig-ink`, `--fig-accent`,
`--fig-region` and the rest) defined in `scenes.css` for both themes. The SVG's
own stylesheet falls back to the light values. The map is named by its
`aria-label`, not a `<title>`, which would show as a tooltip wherever the pointer rests.

Browser storage uses `agent-lab-progress-v1` for completed lesson ids, the last
visited lesson and, from when lessons ended on a check, whether one was done on the
first try (`firstTry`), and `agent-lab-theme-v1` for the theme. Completion is
added when the reader marks a lesson complete. A reset clears progress, first
tries and notes after confirmation. Browser-storage failures leave the current
visit functional.

## Validation

`uv run python -m pytest tests/test_book.py` checks the chapter and source each
question names, packaging and the course's links. If Node.js
is available, it also invokes the standalone contract tests:

```bash
node --test tests/book_*.test.mjs
```

The tests pin the course's order, numbering and progress, what each flow figure,
lesson diagram, film and panel shows at every step against the runtime contract it
teaches, and the home map at every stage.
A layout test renders the home map and fails when body text needs more room than its component,
a component straddles a boundary or overlaps another, or a label covers a
component, another label or the edge of the canvas. Widths are estimated from
font metrics, so a figure still needs a look in a browser after a layout change.
The sizes of the home map's small text (region names, wire labels, step numbers,
legend entries and labels) live in one table, `SIZE` in `engineering.mjs`. The
map's stylesheet and the width estimates both read it, so changing a size reruns
the same checks.

Before shipping UI changes, build the book and exercise every figure's controls,
reload persistence, search, keyboard navigation, mobile layouts and both themes
in a browser. Browser QA is separate from the Python runtime test suite. With the
preview running, `npx impeccable detect --json http://127.0.0.1:3000/` scans a
rendered page for the patterns `DESIGN.md` rules out; it needs
Node and the network, so it stays outside the offline suite.
