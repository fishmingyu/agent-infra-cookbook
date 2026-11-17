---
name: The Agent Lab
description: An engineering reference you can experiment with. Calm reading column, exact figures, one accent.
colors:
  paper: "#ffffff"
  surface: "#ffffff"
  sunken: "#f4f5f7"
  ink: "#14171c"
  muted: "#4a5261"
  faint: "#616b7a"
  line: "#e3e6eb"
  line-strong: "#c6ccd5"
  wire: "#8a93a1"
  boundary: "#3a4a66"
  accent: "#1a4fc4"
  accent-ink: "#123a94"
  accent-pale: "#e8eefb"
  on-accent: "#ffffff"
  ok: "#11703c"
  ok-pale: "#e3f3e9"
  warn: "#8a5300"
  warn-pale: "#fbf0da"
  danger: "#b3261e"
  danger-pale: "#fbe9e7"
  series-1: "#8db4e8"
  series-2: "#e3b26b"
  series-3: "#9ccb8b"
  held: "#0f766e"
  actor-you: "#2c7a4b"
  actor-model: "#1a4fc4"
  actor-tool: "#9a5200"
  actor-session: "#6a48bd"
  actor-runtime: "#586273"
  actor-error: "#b3261e"
  hover: "rgb(20 23 28 / 0.06)"
  scrim: "rgb(0 0 0 / 0.5)"
  shadow: "rgb(0 0 0 / 0.2)"
typography:
  display:
    fontFamily: "Lab Sans, Lab Sans Fallback, Arial, sans-serif"
    fontSize: "46px"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Lab Sans, Lab Sans Fallback, Arial, sans-serif"
    fontSize: "34px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.015em"
  section:
    fontFamily: "Lab Sans, Lab Sans Fallback, Arial, sans-serif"
    fontSize: "26px"
    fontWeight: 600
    lineHeight: 1.25
  subsection:
    fontFamily: "Lab Sans, Lab Sans Fallback, Arial, sans-serif"
    fontSize: "21px"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: "Lab Sans, Lab Sans Fallback, Arial, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.6
  interface:
    fontFamily: "Lab Sans, Lab Sans Fallback, Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
  meta:
    fontFamily: "Lab Sans, Lab Sans Fallback, Arial, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.4
  code:
    fontFamily: "Lab Mono, ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.55
rounded:
  sm: "4px"
  md: "6px"
  pill: "999px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.md}"
    height: "40px"
  button-primary-hover:
    backgroundColor: "{colors.accent-ink}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "40px"
  nav-link-current:
    backgroundColor: "{colors.accent-pale}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.md}"
---

# Design

The values here are mirrored from [`book/learn/tokens.css`](book/learn/tokens.css), which is what the pages read. Change
both together. Dark values live only in `tokens.css`.

## Overview

The book is a technical manual a reader can experiment in: a **Read** surface around a calm column, an **Operate**
surface around the labs. It should feel exact and quiet, like good engineering documentation with live figures in it.
The figures carry the personality; the frame stays out of their way.

## Colors

Each colour has one job, so a reader can learn the page's meaning once.

| Role | Tokens | Means |
| --- | --- | --- |
| Surfaces | `paper`, `surface`, `sunken` | Where things sit. `sunken` is the sidebar and any inset area. |
| Text | `ink`, `muted`, `faint` | Content, secondary text, metadata. All pass 4.5:1 on every surface. |
| Rules | `line`, `line-strong`, `wire` | Dividers, control and panel outlines, figure wires. |
| Accent | `accent`, `accent-ink`, `accent-pale` | Action, selection, links. A figure's active path is the same blue. |
| Success | `ok`, `ok-pale` | Done, matched, passed. Never used for selection. |
| Caution | `warn`, `warn-pale` | Hints and unresolved notes. Also systems outside the process in a figure. |
| Failure | `danger`, `danger-pale` | Refused, failed, wrong. |
| Data | `series-1`..`series-3` | Marks in a chart with a label beside them. Dark text sits on them in both themes. |
| Actors | `actor-*`, `actor-*-fill` | Who did each thing in a film: you, the app's loop or the runtime, the model, a tool, the session, an error. You and the model are shown by the role of their messages, `user` and `assistant`. Used only in films. |
| Code | `accent-ink`, `ok`, `warn`, `faint` | Inside code only: a key or keyword, a string, a number or literal, a comment. A keyword and a defined name are also semibold. |

`hover` is a neutral wash in `tokens.css`, so a pointer over something never reads as selected.

Code is coloured by one rule wherever the book shows it: a lesson's sketch, a film's code panel, a request or
response body, and the reference's Python and JSON. `highlight.mjs` marks it in the browser and `book_markdown.py`
in the build, with the same `syntax-*` classes; `styles.css` holds their colours once.

## Typography

One family and its monospace partner. Lab Sans is a subset of Source Sans 3 and Lab Mono a subset of Source Code Pro,
self-hosted so a line has the same width on every machine. Monospace is for code, data and traces, never for labels or
decoration. Sizes are the seven steps above, fixed per role rather than scaled with the viewport. Headings are 600;
weight never signals state.

## Layout

A fixed header and sidebar, then one column. Running text stops at `--measure` (66ch, about 75 characters); figures and
code may use the full width. Nothing that a reader moves between should change the box it sits in.

The **Talk to an LLM** introduction is the first item in the course directory,
inside the existing course shell. Its form leads with message input and request
options; Input and its User message label share one line above the list of preset
messages. Each configuration entry has a help control showing its short explanation on
hover, keyboard focus or tap, connected with `aria-describedby`. Response metrics
and view tabs have hover descriptions. The response leads the inspector, with
Send in its header. Request, Answer, Raw response and Events share one tabbed
inspector and the same output area. The reply uses a scoped 16px Georgia/serif
font for model output, while the surrounding interface keeps Lab Sans. A single
compact measurement row sits below the output, and the wider inspector gives
reply text more room. The two columns stretch to the same height inside one shared scroll area.
On wide screens its height fits the space below the page heading; the measurement
row stays pinned to its bottom edge. The active output fills the right column,
and longer content scrolls both columns together.
Both column headers and the view tabs stay visible while scrolling. Reasoning
remains available in Raw response.
A scripted model answers, and a line under the measurements says so.
The request and response inspector remains beside the form on wide screens and
follows it on narrow screens. It has no separate top-level navigation tab.

**Text must not move a reader's place.** These rules exist because each one fixed a visible jump:

- A state change alters colour or background only, never `font-weight`, size or tracking, so a label keeps its width.
- Numerals are tabular everywhere. A value that updates has a width in `ch`.
- Swapped text goes in a `.text-stack`: every variant in one grid cell, the others `visibility: hidden`, so the box is as
  tall as the longest at any width.
- A region re-rendered from state marks its variable parts `data-hold`. They keep their tallest height until the width
  changes. Use padding, not margin, on or inside them, because a margin stops collapsing once a minimum height applies.
- Space for what will appear is reserved up front. The loop's trace draws all its rows, with later ones as `.is-later`.
- A walkthrough draws every state at the height of its tallest. Pass `minHeight` to `renderEngineering`.
- Navigation keeps position: step tabs stay pinned within a question, and the sidebar keeps its scroll and open stages.
- Only `.is-new` rows animate, because a re-render otherwise replays every entrance.

## Elevation & Depth

Flat. Panels are a 1px outline on `surface`, inset areas are `sunken`. Only dialogs cast a shadow.

## Shapes

`--radius-sm` (4px) for small controls and chips, `--radius` (6px) for buttons and panels, `--radius-pill` for the toggle
track. Circles only for step numbers and the completion mark.

## Components

The Request workbench uses a configuration column and a wider inspection column
inside one outlined surface. Request preview, last-sent snapshot and response
remain distinct. On wide screens, both columns share a bounded scroll area with
pinned headers and metrics; input edits do not clear the last response. Optional fields expand
in the configuration column. Status uses text as well as semantic colour.

- **Buttons:** one primary per view, `button-primary`. Hover changes the background and never moves the button.
- **Step tabs:** four equal columns, sticky under the header. On a phone each number stacks over its name.
- **Sidebar:** a contents list. The current link is `accent-pale`; a plain number marks position and an asterisk after
  the name marks an optional lesson, which the line under the progress bar explains. A unit's row carries the number in `ink`; its parts sit one step in and carry a letter.
- **Panels:** an experiment is one outlined panel, with its sections divided by rules. Never an outlined card inside it.
- **Films:** a lesson's run, played event by event in one box. See "Films" below.
- **Walkthroughs and flow figures:** a few numbered stages in one outlined panel, with Previous, Play and Next
  under them and no setting to choose. The Tools walkthrough shows two panes of code per stage. A flow figure shows
  parts of the runtime, the lines between them and the things that travel those lines, on a stage of fixed size:
  a message is its role chip and a bar, a tool call is a pill. The lesson's part is `accent-pale` with numbered
  gates where lines cross it; a gate fills with `accent` while something is at it, and a thing it stops turns
  `danger`. A flow figure names parts and shows payloads, with no code and no sentences in it. A part a stage
  does without is dashed and faded. Where size is the subject, messages are a bar drawn to scale in the role
  colours, with a name on a segment that has room for one and under it otherwise.
- **The idea to keep:** a section heading (`lg`), the idea as one paragraph of reading text, then its notes as
  rows of two columns: a short name (`sm`, 600) and one line beside it (`sm`, `muted`), with a rule and the same
  padding above and below every row. Notes are never stacked paragraphs.
- **Go deeper:** two lists, "In this book" and "In other agents". An entry is a linked title (`body`, 600) and one
  line under it (`sm`, `muted`). A page from another agent starts with that agent's mark, drawn in the text colour.
- **Reviews:** cards the reader arranges, under "Check yourself". A card is marked only after Check: `ok` or
  `danger` on its number or its reason, never on the whole card. The reason sits under the card it belongs to.
  A step to put in order is a role chip and what that role does, with no other subject. It is dragged by its
  grip, or with a mouse by the whole row, and its two buttons move it without a pointer; while it is dragged it
  is `accent-pale` with an `accent` outline, never a shadow.
- **Figures:** see "Figures belong to the page" in [the teaching design](docs/learning-design.md). Their colours read
  `--fig-*` in `scenes.css`, which map onto these tokens, and fall back to the light values in an exported SVG.

## Films

A film shows one run as it happens, so a reader sees the mechanism instead of reading about it. It is the first thing
under a question's title, and a lesson that has one is a single page: the film, the idea to keep and, in the four
lessons that have one, a review. Where a lesson is about what one part does to what passes it, a flow figure
takes the film's place.

- **One fixed box.** The player has one height per film, so playing, stepping, changing a setting or clicking an event
  never moves the page. The log scrolls inside it; on a phone the log and the panel each keep a fixed height.
- **Dense rows.** Each event is one row: an actor tag, what happened in monospace, its size, and an eye when the reader
  of the real program would see it. A step the app's own code takes between messages is a grey row tagged `app`. Rows
  group under short phase titles.
- **State you can see.** A bar shows what the run holds after the current event: the history the next request carries,
  or a request filling its window. Something not yet recorded is hatched in its actor's colour. A bar drawn past its
  window marks the excess in `danger`. A part too narrow for its name is named on the one line under its bar, with a
  swatch of its colour; the line keeps its height when empty.
- **The line that ran.** The panel shows the lesson's code with the current line highlighted, then what the event did,
  then the point of its phase. System prompt instead shows the current request snapshot, with its current rule
  and messages, and distinguishes the next request preview from a sent request.
- **Code that fits.** A film's code line has at most 52 characters. On a wide screen the log is a little wider than
  the panel. Below 1464px the two share the width, so the longest line fits without scrolling sideways down to a
  1356px window. The code keeps one size: on a narrower window a long line scrolls sideways inside the panel.
- **One setting.** A film exposes the one condition the lesson is about, as a segmented control. Changing it plays the
  run again. A film whose lesson compares nothing has no control. System prompt keeps the corresponding phase and step so its two rules can be compared in place.
- **Motion.** A new row fades in and a bar part grows or shrinks to its new width. A replaced bar label fades in
  at the same position. Nothing animates with reduced motion.

- **Room for text.** A tag a film sets fits eight characters, in a column as wide as `assistant`, and a label should
  stay near 45, so it fits one line beside the tag; a label that carries two things, such as a reply's text and its tool calls,
  puts each on its own line. The panel shows each line of the label on one line and reserves three lines for the note. The counter's detail stays
  on one line. `tests/book_films.test.mjs` holds these limits for every film.

Each question's film is `book/learn/film-<id>.mjs`, written with `film-kit.mjs` and checked against the runtime's
contracts by the `tests/book_films_*.test.mjs` suites; `book/learn/player.mjs` only plays them. A bar may name its
threshold line (`thresholdLabel`), say its own total (`total`) when a sum would mean nothing, and show only for the
settings it describes (`when`); the player's height does not change when a bar hides.

Completion cards retain status and navigation without repeating the takeaway above the check.

Tools uses a four-stage walkthrough: define the tool, send the request, receive a call and return the result.
Its paired panes separate Python handlers from descriptions and messages. It keeps Lab Sans and Lab Mono;
matching tool names, paths and call ids share a highlight. The walkthrough uses scripted data.

Streaming plays the scripted model's reply in the first lesson's response panel instead of a film: the answer
assembled so far on the left, the raw lines and the stream events on the right. A switch turns the stream off,
and the same response then arrives whole. It sends nothing, and says so under the panel.

A film's code is coloured by the book's one rule for code, described under
"Colors". Source links use secondary colour, and the
key-point label uses ink. Every film separates its key point with a thin rule.
Fonts, type sizes and line heights use the shared player styles.

Each film's original playback instructions remain visible below its bottom
controls. Before playback the reading panel contains the code and existing key
point; event-note space appears with the first event. This compact initial layout
allows the key point to move once when playback starts. During playback the note
reserves three lines so the key point stays in place between events. No replacement
teaching copy is added, and the instructions stay visible while stepping.

The Swarm recovery figure uses the shared `--sans` stack, with matching standalone
SVG fallbacks, instead of its former Inter/system stack.

## Do's and Don'ts

- Do let a heading state the point in sentence case.
- Don't put a tiny tracked or uppercase label above a heading. Delete it, or make it the heading.
- Don't number sections unless the order is information the reader needs.
- Don't use a serif display face, italic accent words, gradient text, glass or blur, or a cream ground.
- Don't draw coloured side stripes on cards, callouts or rows.
- Don't use a Unicode glyph or emoji as an icon. Use a drawn icon, or plain words.
- Don't lift a control on hover or fade content in by moving it.
- Don't define a colour outside `tokens.css`. Figure scripts only repeat the light values as export fallbacks.
