---
name: The Agent Lab
description: An engineering reference you can experiment with. Calm reading column, exact figures, one accent.
colors:
  paper: "#ffffff"
  surface: "#ffffff"
  sunken: "#f1f4f8"
  ink: "#12171b"
  muted: "#485461"
  faint: "#5e6a78"
  line: "#e0e5eb"
  line-strong: "#c3ccd5"
  wire: "#8794a1"
  boundary: "#354d65"
  accent: "#00669e"
  accent-ink: "#004f7b"
  accent-pale: "#dbeefe"
  on-accent: "#ffffff"
  ok: "#006a38"
  ok-pale: "#ddf1e2"
  warn: "#7e4a00"
  warn-pale: "#fae8d7"
  danger: "#91362e"
  danger-pale: "#ffe4e0"
  series-1: "#84beed"
  series-2: "#d9af75"
  series-3: "#9bc58d"
  series-4: "#b9adec"
  series-5: "#a9b9ca"
  held: "#007068"
  actor-you: "#00743e"
  actor-model: "#00669e"
  actor-tool: "#904c00"
  actor-session: "#6450a0"
  actor-runtime: "#546271"
  actor-error: "#9b3f36"
  hover: "rgb(18 23 27 / 0.06)"
  press: "rgb(18 23 27 / 0.1)"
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
  card: "12px"
  pill: "999px"
components:
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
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

# Book visual design

The values here are mirrored from [`book/learn/tokens.css`](book/learn/tokens.css), which is what the pages read. Change
both together. Dark values live in `tokens.css`, and the figure tints mixed from them in `scenes.css`.

## Overview

The book is a technical manual a reader can experiment in: a **Read** surface around a calm column, an **Operate**
surface around the labs. It should feel exact and quiet, like good engineering documentation with live figures in it.
The figures carry the personality; the frame stays out of their way.

## Colors

Each color has one job, so a reader can learn the page's meaning once.

| Role | Tokens | Means |
| --- | --- | --- |
| Surfaces | `paper`, `surface`, `sunken` | Where things sit. `sunken` is the sidebar and any inset area. |
| Text | `ink`, `muted`, `faint` | Content, secondary text, metadata. All pass 4.5:1 on every surface. |
| Rules | `line`, `line-strong`, `wire` | Dividers, control and panel outlines, figure wires. |
| Accent | `accent`, `accent-ink`, `accent-pale` | Action, selection, links. A figure's active path is the same blue. |
| Success | `ok`, `ok-pale` | Done, matched, passed. Never used for selection. |
| Caution | `warn`, `warn-pale` | Hints and unresolved notes. Also systems outside the process in a figure. |
| Failure | `danger`, `danger-pale` | Refused, failed, wrong. |
| Data | `series-1`..`series-5` | Marks in a chart with a label beside them. Dark text sits on them in both themes. `series-5` is a slate, for a series that should read as gray beside the others. |
| Actors | `actor-*`, `actor-*-fill` | Who did each thing in a film: you, the app's loop or the runtime, the model, a tool, the session, an error. You and the model are shown by the role of their messages, `user` and `assistant`; a `system` message is the runtime's gray wherever it is drawn, in a chip, a film's bar or a lead-in's bar, since the app writes it and the Session does not hold it (`actorOf` in `film-kit.mjs`). Used in films, and on the home map, where a color says what a part does in a run. |
| Code | `accent-ink`, `ok`, `warn`, `faint` | Inside code only: a key or keyword, a string, a number or literal, a comment. A keyword and a defined name are also semibold. |

`hover` is a neutral wash in `tokens.css`, so a pointer over something never reads as selected; `press`, a step darker, is the wash under a control held down.

Every color comes from one rule, so the two themes are one palette seen in two lights. A family has one hue in both
themes: blue 243, green 154, amber 66, the tools' orange 58, red 28, violet 293, teal 186, and 250 for the neutrals
(hue, lightness and chroma are OKLCH). A step has one lightness and one chroma for every family; where a hue cannot
reach the chroma inside sRGB it takes the most it can.

| Step | Tokens | Light | Dark |
| --- | --- | --- | --- |
| Strong | `accent`, `held`, an actor's color | 0.49 / 0.125 | 0.74 / 0.118 |
| State | `ok`, `warn`, `danger` | 0.46 / 0.125 | 0.79 / 0.118 |
| Deep | `accent-ink` | 0.41 / 0.10 | 0.85 / 0.08 |
| Fill | an actor's `-fill` | 0.84 / 0.072 | 0.73 / 0.092 |
| Mark | `series-1`..`series-4`; `series-5`, the neutrals' hue at `actor-runtime`'s chroma, 0.03 | 0.78 / 0.09 | 0.74 / 0.092 |
| Pale | `accent-pale` and a state's `-pale` | 0.94 / 0.03 | 0.29 / 0.058 |

A state is a step apart from an actor of its hue, so "passed" is not the green of a part the application provides.
One exception: the dark theme's blue (`accent`, `actor-model`) has lightness 0.68, since it fills buttons and reads
brighter than the other hues at theirs. The neutrals carry a little of hue 250 in both themes: the light theme's
`sunken`, `line` and `line-strong` are faintly cool, and the dark theme's surfaces are no bluer than that.

A part in a figure takes its fill and outline by mixing its actor's color into `surface` (`scenes.css`). The light
theme mixes 9% for the fill and 45% for the outline. On the dark surface 9% is still near black, so the dark theme
mixes 16% to 22% for the fill and 56% to 64% for the outline, each hue its own share so that blue and violet stand
apart, and 28% where a part is in use (18% in light). The line round a group of parts, such as a process or the
runtime, is `line-strong` in light and three parts `wire` to one part `surface` in dark, where `line-strong` is lost.

A role chip (`user`, `assistant`, `tool`, `app`) is a 13% tint of its actor's color, which lets the row under it
show through, and its word is the actor's color mixed four parts to one with `ink`: a step darker in light and
lighter in dark. The word so keeps 4.5:1 on every row a chip stands on, in both themes: `surface`, `paper`,
`sunken`, `stage`, a selected row's `accent-pale`, the states' pale fills and the app's gray rows.

On a phone the code card's code wraps, as a film's does, and never scrolls sideways: a line breaks first between names, hangs two places in from its own start, and its indent is half as wide, the snippet's own indent left out. The page sets `text-size-adjust: 100%`, so a phone's browser never enlarges code it finds wide.

Code is colored by one rule wherever the book shows it: a film's code panel, a request or response body, and a Python file or diff in a flow figure's panel (the coding figures' report_export.py, Plan mode's module, Grade a Code Fix's and Self-edit's patches). `highlight.mjs` marks it with the `syntax-*` classes; `styles.css` holds their colors once. A file that is not Python, such as plan.md or results.json, stays plain. A lit mark over code, and a dropped file's faint lines, color their tokens as they color the rest of their words.

## Typography

One family and its monospace partner. Lab Sans is a subset of Source Sans 3 and Lab Mono a subset of Source Code Pro,
self-hosted so a line has the same width on every machine. A page that misses Lab Sans at its first paint keeps Lab Sans
Fallback, Arial scaled to its width and line box, with a bold face of its own: weight synthesis is off, so without it
every 600 would be drawn at 400. The faces load `optional`, so no text is drawn again once it has been painted, and Lab
Sans is never swapped in later, even at a page switch: the fallback keeps every line where Lab Sans puts it, but not
every word's width, and the sidebar, which stays on the screen through a switch, would change under the reader (a
word in it ends up to 12px from where it ended). The next page load uses it, from the cache. Monospace is for code,
data and traces, never for labels or decoration. Sizes are the seven steps above, fixed per role rather than scaled
with the viewport. Headings are 600;
weight never signals state.

A figure or a film is set in two weights and, under its `--text-lg` title, two sizes, and a stepped figure's sentence a
third. 600 names a block: a title, a part, a panel's label, the event being explained. Everything that is read is 400.
`--text-xs` is for rows, labels and data, `--text-sm` for the words in a picture and controls, and the sentence at a
stepped figure's foot, which says what the step did, `--text-body`. A setting's name and its choices, a bar's name, a count and what an empty
panel says are labels, set in the sans; monospace is kept for code, message content, field names, paths and sizes.
Code in a lesson's running text, its lead-ins, resources, notes and the idea to keep, is `mono` at `--text-xs` in `ink`
on the muted `--stage` tint, the same in all of them, so a lone character in it, as a `-`, reads as code.

The same role has the same type in every figure. A part's name is `--text-sm` at 600, in a still picture as in a flow
figure; the home map alone sets it larger. A flow figure's or lesson diagram's title is `--text-body` at 600. The
sentence that says what a step did is `--text-body` in `ink` at 400, the size of running text and a step over the
figure's other words, since it is the line to read, with the one word it marks at 600, its focus, and a 3px rule in
the accent at its left, 12 from its words, so it never passes for a label under the stage; a lesson diagram's
sentence is the same. A line's name is `--text-xs`,
and an active line is told by its color, not its weight. A button is 600.
A stepped figure's head holds its title alone, and the figure stands under it. A title says the example the figure
plays ("Order 41 Waits for Kim’s Review Through a Restart"), not the mechanism's name. A line, stopping 20 short of
the card's sides, stands under the title only where the first thing under it is bare text, such as a time axis. The
step's sentence stands at the figure's foot, from the left edge, with room for its longest line, so nothing under it
moves. A step has that sentence and nothing under it: where the picture changes in a way that is easy to miss,
or stands still, the sentence says what changed, and no row repeats what the picture shows. A step that a newcomer
would watch without seeing its point says it in a second short sentence, why it happened or what follows from it. A name from the code in
the sentence, a tool, a file, a command or an id such as `c4`, is marked as lesson text marks it and set the same way,
`mono` `xs` in `ink` on a chip of the stage, and a sentence opens with a capital or with such a name, never with a
word in lowercase that reads as if its first letter were lost; a product that spells its name in lowercase, as
gVisor, keeps its spelling. Its length, at most 110 characters, one line on a
desktop, is counted in the words a reader sees (`tests/captions.mjs`). A line stands over the
sentence only where the figure ends in bare text; elsewhere the stage ends at its lowest box and the sentence stands
24 under it. A figure may take its title out
of its card, as a section heading (`lg`) with one line beside it that says what it compares, 12 over the card. The
stage a figure is in is named in the accent color under its timeline, its number and name on one line under its mark;
where a name would reach the next number, every name stands under its number, on one line. Where a name would then
be wider than its number's room, and so wrap, or would stand within 12px of the next, close enough that the two read
as one phrase, the numbers stand alone and the current stage's name stands whole on one line, starting under its own
number and held inside the track: a name is whole on one line or not shown, in every figure. Every figure's controls are one bar: 12px over and under, 20px at the sides, with buttons 40px high in the order
back, play, next. A plain button is filled with `--sunken` and has no outline. No size is off the
scale: the workbenches' smallest text is `--text-xs`, and an answer is set in the sans like the rest of the page.

The book in Chinese is set in the same sizes, weights and colors. Its Latin words, numbers and code stay in Lab Sans and
Lab Mono, so a part's name looks the same in both books, and its Chinese is in the reader's own system font: a file of
one would weigh megabytes. Each is named (`--chinese`: PingFang SC, Hiragino Sans GB, Microsoft YaHei, Noto Sans SC),
since a font the browser falls back to by itself comes in one weight. The marks both languages share, “ ”, — and …, are
the Chinese font's there, at their full width. A heading has no letter spacing, and a heading, a link to go on to and
a row of a run break at their marks and spaces, inside a word only where a line has no other place. A case's title in
the home page's narrow column, a step of a case's path, the name over a figure's number and a stage's name beside a
phone's clock break between words too (`wordBreaks`). The stage's name is set in two lines of even length where one
does not hold it. A Chinese character is as wide as two letters, so a figure counts what its rows hold with
`textWidth`, and a step's sentence has at most 55 characters, a letter counting half: it takes as many lines as the
English one. The parts keep their English names in the figures, as the code has them, and so does what an example sends
or prints; everything a figure says about them is in Chinese.

## Layout

A fixed header and sidebar, then one column. Under 1340px the sidebar narrows to 222px and the column's gutters to
34px; under 1280px, on a tablet as on a phone, the sidebar stands aside as a drawer the menu button opens, so from
1024px up the column holds the widest figure with its words at 11px.
The header holds the name, search and the theme switch, and on a
lesson's page where the lesson is and, where it has room, the facts about it (see "A lesson's heading"). It holds no
tabs: the book is the course. Running text stops at `--measure` (68ch): on a lesson page that is its lead texts, the
text of its sections, notes and the points of the idea to keep. Figures, tables, cards and code keep the column's full
width. Nothing that a reader moves between should change the box it sits in.

The **Talk to an LLM** introduction is the first item in the course directory,
inside the existing course shell. Its form leads with message input and request
options; Input and its User message label share one line above the list of preset
messages. Each configuration entry has a help control showing its short explanation on
hover, keyboard focus or tap, connected with `aria-describedby`, its focus ring hugging the round button so it
stands clear of the label; one opened by focus, from Tab or a tap, stays while the button has it and follows the
button as the page scrolls it into view. Elapsed and
Tokens say how they are counted with the same control; the other metrics and the view tabs have hover
descriptions. The Output limit's code name, `max_tokens`, gives way only where the form's own column is under 410px
wide, whatever the window. The response leads the inspector, with
Send in its header; Response, Raw response and Events share its tabs and one output area. The form's own column
switches between Compose request, the form, and Raw request, the JSON the form makes, so what is set and what is
sent stand on one side and what comes back on the other. Each pair is the readable view and its Raw one. In Raw
response the lines of `choices[0].message`, `finish_reason` and `usage`, the three fields the table over the
workbench names, stand on `accent-pale` with an `accent` bar at their left, and each field's first line names it at
its right in the sans, `accent-ink`: the reply, why it stopped, token counts. The reply
is set in the sans at `body` size, as every answer in the book is; JSON, raw lines and events stay in `mono`, and
a line of them that wraps hangs two places in from its own start, breaking at a space or between fields, never
inside a name. A single
compact status row sits below the output: Status (not sent, sending, complete or failed), HTTP status, Elapsed,
and Tokens as "9 in · 44 out", its words and values in the sans with tabular figures. On a phone Send takes a row of
its own over the response's tabs; it comes before them in the page, so focus meets it where it is drawn.
What the workbench is not (a scripted model; nothing leaves the page) is one line
under the card. The wider inspector gives
reply text more room. The two columns stretch to the same height.
The form and the response stand side by side where the workbench is 900px wide or more, whatever the window (a
container query), so from 1024px, under the drawer, as beside the sidebar at 1280px; under that the form stands over
the response, and its three panes share one height, the tallest's, so a change of tab moves nothing: the reply the
page opens on shows its Raw response whole, with no scroll inside, and only past 760px, as a streamed reply's lines,
does a pane scroll inside with its edges fading, so a long raw response never grows the page by thousands of pixels.
The raw request keeps one height there, 420px. There the page scrolls the columns and their tab rows with them: a
tab row held under the top bar would slide over the rows under it and cut their letters with no fade. A pane that scrolls, in either workbench, is its view's one stop for the keyboard,
whatever it holds, named by its tab and ringed just inside its edge, where the card cannot cut the ring and the
pane's own padding keeps it off the lines; the workbench, which never scrolls, is no stop. A tab, as tall as its row,
rings 2px inside its top and bottom and 6px out at its sides. Where the response's column is too narrow for the four
metrics on one line, they stand two by two.
Side by side it is as tall as its form needs, 600, or the window under the top bar where that is less; each
column's top row holds only its tabs and its one action, with no column name beside them, so nothing there reads
as a tab that is not one; Reset is a plain button. The measurement
row stays at its bottom edge. The active output fills the right column. Each column's view scrolls on its own under
its tabs, so opening More options scrolls the form and leaves the reply where it is, and a long list of events
scrolls the events and leaves the form; the edge a view holds more past fades, as every scroller's does. Reasoning
remains available in Raw response.
A scripted model answers, and a line under the measurements says so.
The request and response inspector remains beside the form on wide screens and
follows it on narrow screens.

**Text must not move a reader's place.** These rules exist because each one fixed a visible jump:

- A state change alters color or background only, never `font-weight`, size or tracking, so a label keeps its width.
- Numerals are tabular everywhere. A value that updates has a width in `ch`.
- Swapped text is laid as every variant in one grid cell, the others `visibility: hidden`, so the box is as tall as
  the longest at any width.
- Space for what will appear is reserved up front: a lesson's completion is drawn from the start, as `.is-later`.
- A walkthrough draws every state at the height of its tallest.
- Navigation keeps position: a page drawn again stays where the reader was, and the sidebar keeps its scroll and open
  stages.
- Only `.is-new` rows animate, because a re-render otherwise replays every entrance.
- A page just opened comes up from a faint copy of itself, in place, over 160ms; it never moves, and the sidebar,
  drawn once, keeps its place across the switch. The page is prepared out of sight while the page left stands, in
  tasks of about 12ms between frames, so no frame waits long on it, and shows in one frame with the top bar it goes
  with and the sidebar marked for it: the current link, and a stage the switch opens, change in that frame, so
  nothing in the sidebar moves while the page left stands, and nothing on the page moves after it. A dialog and its
  scrim fade in where they stand, over 120ms. A sidebar stage opens and closes by its height over `fade` where the
  browser can tween it, and at once elsewhere or under reduced motion. A change of theme lands in one frame: no color
  eases from the old theme.
- In a flow figure and a lesson diagram, Play's first move waits for what is left of the shown sentence's time, counted
  from when the reader came to the figure, the screen showing 80% of it, and at least a second, in which the eye goes
  from the button to the picture (`watchSeen`, `waitLeft`). Structured Output's tokens wait their first step's whole
  time, and a Run trace shows its first event at once.
- A box that travels along an arrow fades in at the arrow's start and out at its end, the edge of the part the arrow
  goes into; it never slides under a part, nor stands over the part's name. A name it must cross on its way, a line's
  or a part's, fades while it passes.

**A figure fits its card at every width.** Nothing in a figure, a still picture, a table or a Run trace stands past
its card's edge, and nothing is cut where the reader cannot scroll to it. `tests/book_layout.test.mjs` pins these
rules:

- A flow figure's stage and a lesson diagram's scene scale to their card wherever the card is narrower than they are
  (`stageZoom` in `timeline.mjs`). A flow figure stops shrinking where its smallest words, set at 13px, would stand
  under 11px on the screen (a zoom of 11/13), and below that scrolls inside the card; on a phone (600px and under) it
  stops at 0.8. From 1024px up no figure comes to that: the widest stage, 1052px, stands at 0.86 in a 1024px window's
  column, and a schedule's 1040px at 0.9, so every figure fits its card at rest, nothing cut, its words 11px or more.
- Above a phone a flow figure also fits the window: its stage shrinks, never under that same 11/13, until its title,
  its numbers, its stage, its sentence and its controls show at once under the page's header, 836px in a window 900px
  tall (`windowZoom`), so the page need not move while it plays. A figure that would pass the window even there keeps
  its size, and its foot is held.
  A lesson diagram scales with no least zoom above a phone, where a schedule keeps its lanes' names beside its axis,
  and on a phone keeps its own size and scrolls. A card is as wide as its column, never as wide as what it holds.
  A line's name, the smallest words on a stage, is scaled back up so it never stands under 11px on
  the screen. Every box that scrolls fades the edge past which there is more of it, over about a line, so what it has
  scrolled past is never cut through its letters (`edges.mjs`): a figure's stage, a film's log, panel and code, the
  Code and Run card, whose code fades on both axes where it scrolls sideways past a long line, inside a box whose
  ground and corners stand whole round it, the workbenches' views and panes, a time axis, the home map where a window
  scrolls it, the sidebar's lessons and search's results; the
  Run tab's command wraps instead. One
  whose left edge holds names pinned over what scrolls (a schedule, a
  flow figure whose rows name themselves)
  fades only its right edge, and each pinned name fades into what passes under it over 16px, once there is something
  under it. A schedule's names, which stand over their bars on a phone, keep 12px from the card's edge, their ground
  reaching to it; once the axis has scrolled, a bar or a time passing under that edge fades out over 24px under them,
  so no word shows cut there. A code box scrolls to what it marks so that the marks stand clear of its fades, on a
  line's top above or below the target, or, where they fit the box but not between its fades, in its middle. A figure
  that scrolls keeps what a step does
  in view: a flow figure, as a frame begins, scrolls to center what the frame acts on (where the things that move or
  appear end up, the end of a line it draws and the part it lands in, the part whose gate acts) where that stands
  past either edge of what shows, 48px in, or, where it is wider than the view, what the frame finishes with, at once
  under reduced motion; a frame that names its subject keeps that in view. A figure's first frame stands where the
  figure opens, on its subject or at the stage's left edge where it names none, however the reader comes back to it:
  its stage, Home or Replay. A figure taller than the screen, as the coding figures are on a phone, first comes into
  view on that subject too: where the page first comes to rest with the figure's top within 48px under the header,
  the page glides, as for a step, so what the first frame names stands in the room its held foot leaves. It does so
  once, only down the page, and never before a step or where the page was drawn again with the figure already up.
  Where what a frame sends sets off far from
  where the view stands, the view glides there over `travel` on its easing, and the frame's motion, its pill and its
  sentence, wait for it; then the view goes with the pill. A row that lands in a detail panel as the line into the
  part it magnifies lands is what the frame finishes with, so the view stands on the panel's left edge. A line is
  seen to come from the part it leaves: where that part and the line's end do not show together, the view starts on
  the part and goes along the line; of two lines drawn at once, the one whose part stands farther out of view. A
  frame that sends nothing and changes only what stands out of view glides there first, and its change and its
  sentence wait for the view. Moves that stand in columns a phone cannot show at once, as two sandboxes' pills
  or a cascade from the lead to each member, play one after another, the view going to each as it starts and holding
  there while it shows; the cells a frame changes in one column no wider than the view stand whole. Where the rows
  a frame marks are taller than the room, as each request Prompt Caching sends is, the view stands on the first of
  them, the request's start. A figure of places that scrolls inside its card glides to the place a step changes
  or where its pill lands. - A time axis on a phone (a schedule)
  keeps a least width for each unit of its time, measured so that every bar holds its name and widest status whole
  and every time on the axis stands clear of the next, and scrolls inside its card; the axis's first time starts at
  its edge and its last ends at its other, so neither runs past the scene. A row's name stays at the card's left
  edge as the axis scrolls under it, and the axis scrolls to keep the clock in view, and with the clock the bars the
  frame changes, their names and statuses whole: the earliest of them starts at the left edge where the clock still
  shows with it, else the clock stands two thirds of the way in. A bar wider than the view, as one that spans most
  of the axis can be, keeps its name and status just inside the view's left edge as the axis scrolls under them, so
  what it holds shows wherever the clock stands, and a pill sent to it or from it goes straight across the rows from
  the other end; once the axis has scrolled on a phone, any bar that starts under the left fade keeps its name and
  status so too, while what shows of it holds them; a bar that shows less lets them go under the fade with it, so no
  word is cut there. A schedule's frame that names a bar the clock has passed goes back to it as it changes. A tree
  keeps its newest version in view with the parent its line comes from, the same under Next and Previous, the pair
  standing from the parent's left edge where it is only a little narrower than the view; one that names a path wider
  than its card stands on the path's first version and goes along it to the last. A number or a name is never cut to
  make room. - A still picture's rows wrap their words; the chip column is one width, as wide as `assistant`, so
  every row's text starts at one edge. Under 600px, columns and two pictures set against each other stand one under
  another, the arrow between them pointing down with its name beside it. A block of parts wider than it is tall is
  drawn turned on a phone, its columns as rows, and a picture of fixed size wider than its column is scaled to it.
  On a phone a small picture's card is as wide as the cards under it, the picture centered in it. A row of parts a
  stream runs along, as Model Context Protocol's opener, stands in a column on a phone, the stream running down it,
  so its words keep their size. - Under 600px a table of three or more columns stands as one block per row, 18 under
  its rule and 20 over the next: the first column's name on a small line of its own, the row's name under it as the
  block's title (`body`, 600) with its detail under that, then each value under the name of its column (`xs`,
  `muted`), its lead and detail kept; where every value is a few words, two stand side by side. A heading is never
  run into the row's name, where the two would read as one phrase. In a pair, or on a phone, a table's row names
  take half as much again of its width, never more than two fifths, so its values keep the larger part. - Under
  600px a flow figure's metrics stand two to a row, an odd last one across the row, so three or four take two rows
  over the stage. - Text in a box with a ground of its own never runs past it. Structured Output's generated JSON
  keeps 12px at its box's sides on a phone, so it stands on one line at 390px; narrower, it breaks only after the
  comma between its fields, and its box keeps room for both lines from the first frame, so nothing under it moves.
  Its checks are as tall as the candidates they replace, so the last frame moves nothing either. A figure that holds
  a table keeps 4px round it, the table where it stood, so a link at its edge keeps its whole ring in the figure
  that scrolls it. - A name is shown whole or not at all, in a figure's stages, a bar's legend, a setting's options
  and a pill. A legend wraps to more lines, a name longer than the whole line at its spaces under its own start, and
  keeps, through every run its settings play, the height of the most any event gives it, so changing a setting moves
  nothing; a setting's options wrap on a phone.

## Elevation & Depth

Two levels. Words and still figures stand on the page with no frame: a request to scale,
a table, a list of terms, the notes of the idea to keep. A card is what the reader operates or what a figure depicts as
an object: a figure that is played or operated (a control in it, or a round trip, a stream or a flow line that keeps
playing), a film, a workbench, the Code and Run card, and a specimen that depicts a thing (a slip, a handoff, a
program). Every card has the same edge: `surface`, `--radius-card`, and `--raise`, a `line` hairline all round, so its
left edge lines up with the text's, and `--shadow-card` under it: a contact line and a long soft fall, pulled in at
the sides, that lifts the card off the page without a halo. A card the reader plays or operates, and the Code and Run
card, is a **stage**, drawn as a window, after Docker's product cards: the scene on `surface` with a 1px
`--stage-edge` border; its title (`body`, 600) and any setting beside it in a `--band` a shade over the surface with a
`line` hairline under it, as a window's title bar; and its transport in a `--band` of the same shade under a hairline.
The Code and Run card's tabs stand in its title band as a workbench's do: words in `faint`, the chosen one in
`ink` over a 2px `accent` line on the band's hairline. The transport has round 40px step buttons, one Play pill in the
accent, a frame counter in `mono` (the frame and the last), and a slider whose 6px track on `--stage` fills in the
accent to the frame under a white thumb ringed in the accent; on a touch screen the slider's box is 44px tall, so a
finger that lands near the track still takes the thumb. Every played figure has this one transport
(`timeline.mjs`): a lesson diagram, a flow figure, a film and the Structured Output figures.
Play, Pause and Replay stand in one cell, the words not said unseen, so the counter and the track beside it never
move. Play is a figure's one control that starts it: a film shows its events faintly before it plays, with no
second button over them. A figure whose stages follow one another marks them on its track; a film's track, whose events are not
stages, and the output figures' are plain, and a figure of places counts the steps of the place shown. Readouts and the film's inspector are `--stage` cells, a
step over the surface in either theme. What runs now is ringed in the accent and nothing glows; a planned bar is
opaque, so the time grid does not run through it. No texture lies under a scene. Nothing in a card is a second card:
its items are parted by `line` hairlines, and a small readout in it is a `--chip` fill (`sunken` in light, `paper` in
dark, since `sunken` would read as a hole in a dark card). Dialogs cast their own shadow.

## Shapes

Controls are pills and circles, after bencho.dev: a button with words, a track of settings and the setting raised on
it (a film's speed), the Copy button, a workbench's plain buttons and its Send are `--radius-pill`; a button with
only an icon, a step of the transport and the lesson's previous and next are circles. A button that is not the one
action is a soft `--stage` fill with no border, a step darker on hover (`--stage-hover`, in dark a step lighter by as
much lightness as the light theme's, since the dark edge shade sits too near the fill to show a pointer); the one
action is filled in the accent, a
step darker on hover, `accent-ink` in light and the accent mixed toward black in dark, where `accent-ink` is the light
end of the family and would jump to near white. Held down, any control darkens a step more under the `press` wash, a
dark one on the dark theme's one action, whose words are dark, and lets it go when released; nothing moves or grows. A
control that is words alone, as the brand, the search, a crumb, Reset and the lesson before and after, has 2px corners,
and its wash spreads 6px past its words as a ring of the same color, so it presses rounded without moving what stands
beside it. The top bar's brand, search and crumbs take that shape in the `hover` wash under the pointer, their words
keeping their color. A tab is words, never a pill: the chosen one is underlined in the accent, in a workbench as in
the Code and Run card; held down, its wash is drawn where its focus ring stands, 2px inside the band's top and bottom
and 6px past its words, on rounded corners, never as a block over the band. A lesson's part, the pill at the end of its heading, darkens under `press` as every control does. A dialog
is a card
with 12px corners. A field is `--radius` with a
`line-strong` edge, and takes focus with a soft accent ring. A box that scrolls, as a snippet's code on a phone, is a
stop for the keyboard named for what it holds, and takes a button's 2px accent ring, outside its edge, where nothing
it holds can paint over it, or inside the edge of a box as wide as the card that clips it (a workbench's pane), with
no edge faded while it has the focus. A figure's stage is as wide as its card, and its cards and pinned names reach
its edge: it stands in a frame that does not scroll, which draws the ring just inside the stage's edge and over all
the stage holds, so the ring stands whole however far the arrow keys scroll the stage; a stage at its card's top
rounds the ring with the card's corners, and a tall figure's held foot drops its fade while a box in the figure that
scrolls has the focus, so the fade never lies on the ring. The held foot is painted on a layer of its own, which the
card's clip does not round, so it takes the card's lower corners, and so does the band it ends on: at rest at the
card's foot no square corner stands past the card's curve. A box that clips without scrolling holds nothing a reader
can reach, and is no stop and fades no edge. A ring stands whole
wherever its control stands: a control in a box that scrolls comes into view with room for it, Tab's own scroll
leaves every stop 8px over the screen's foot and a lesson diagram, a stop for its arrow keys, 8px under the header
where it fits the screen, a film's row, as wide as its log, rings inside itself, and a button filled with the accent, as every figure's Play is, rings outside
itself, since a ring inside would be drawn in its own fill. `--radius-sm` (6px) for chips, `--radius` (8px) for fields
and panels, 12px for a snippet's box and for the tabs of a figure's places, which hold two lines, and
`--radius-card` (16px) for cards and the home map's ground. A part's mark stands on a tile of its color, and an icon
is drawn at the icon set's own stroke, about 2px at 16px. Circles also for step numbers and the completion mark.

## Components

The Request workbench uses a configuration column and a wider inspection column
inside one outlined surface. Request preview, last-sent snapshot and response
remain distinct. Where its two columns stand side by side the workbench keeps one height, with its tabs and metrics
in view and each column's view scrolling on its own; input edits do not clear the last response. Optional fields expand
in the configuration column. Status uses text as well as semantic color.

- **The mark:** an open ring with a dot in its opening, and in it one stroke that goes round once, crosses itself at
  a right angle and ends on two nodes. One color, `ink`, and no tile behind it. `mark-large.svg` is the drawing for
  48 and over; `mark.svg`, for 32 and under, is the same drawing with heavier lines. On a page the mark is an element
  painted in `ink` through the drawing, so it changes with the theme as the name beside it does. The colors inside
  the two files are for the browser tab, which follows the system's light or dark setting and not the book's theme.
- **Buttons:** one primary per view, `button-primary`. Hover changes the background and never moves the button.
  A primary is flat, as `button-primary` sets no shadow: a figure's Play, the workbench's Complete and the request's
  Send look alike.
- **Tab lists:** the request's and the stream's views, Code and Run, and a figure's places are each one tab list
  (`tablist.mjs`): the chosen tab is the list's one stop for Tab, and the arrow keys, Home and End move the choice
  along it, choosing the tab the focus reaches.
- **Search:** a dialog whose top stays 12% down the window while its results filter, so the field never moves under
  the caret. The field takes the soft accent ring. A result is the lesson's number in `faint` mono, its title in 600
  over its line, and the arrow. The first result stands chosen, on an `accent-pale` fill; the arrow keys move the
  choice, and so does the pointer, so one result alone is ever lit; Enter opens it. Search is drawn once, in idle time,
  a result for every lesson, and kept: opening it puts back the whole list at its top, and a key typed shows the
  results it matches without building them; a result past the list's edge is not laid out until it comes near it.
- **Sidebar:** a contents list. The current link is `accent-pale`; a plain number marks position and an asterisk after
  the name marks an optional lesson, which the line under the progress bar explains. A unit's row carries the number in `ink`; its parts sit one step in and carry a letter.
  Under 1280px, on a tablet as on a phone, it is a drawer over the page: closed, it is inert, so Tab never walks
  the links it holds off the screen;
  opened from the menu button, it scrolls the current lesson to its middle, clear of the fade at its foot, and the
  focus goes there; the page beside it dims under the `scrim`, which a click closes, and closed, the focus goes back
  to the button. The drawer slides on `fade`, its shadow with it, as the scrim dims and clears, so the two move as
  one. The mark that
  stands for the name on a small phone is a stop for Tab like any link, with its ring.
- **Learning path:** on the home page a lesson's number, or a part's letter, stands in a pill: `accent-pale` with
  `accent-ink` for a core lesson, an outline in `line-strong` with `muted` for a deep dive, `ok-pale` with a check when
  done. An asterisk after the name marks a deep dive, as in the sidebar. A row ends with its minutes and an arrow; a
  unit's row, which opens nothing, has no arrow, and its count of parts stands in the minutes' column and says on
  hover that the lesson is completed when every part is: every count of lessons, there, in the sidebar and on the map's
  stages, counts lessons by their numbers. Under the path's heading a `muted` line says to take the core lessons first
  and what a research case is. A stage's research cases, which can wait, stand under its name at the left, and after its
  lessons where the path is one column. A lesson's summary is a line without a closing stop wherever it stands: under
  the title, in the path and in search.
- **Panels:** a played figure, a film or a lesson's own panel is one card, with its sections divided by rules. Never a
  card inside it. A card's edge
  is the `--raise` hairline, with a transparent outline that forced colors draw in its place.
- **Films:** a lesson's run, played event by event in one box. See "Films" below.
- **AI elements:** the shapes a reader would build in an app, after shadcn/ui's AI Elements, drawn in the book's
  tokens; `ai-elements.html` shows each in its states, and the lessons draw the same pieces from `elements.css` and
  `elements.mjs`. A **status pill** is a 6px dot and the word, `xs`, on the pale fill of its tone (`accent-pale` for
  running, `ok-pale`, `warn-pale`, `danger-pale`) in the tone's ink, or outlined in `line-strong` with `muted` words
  when it has no tone, so it reads on the surface and on the stage's chrome alike; the words always say it. A **Tool
  line** is the tool's Lucide icon, named by the tool (a file to read or write, a search, a terminal, code, the web,
  mail, records, a clock, a child run, and the wrench for any other), the call in `mono` and its status. A
  **Confirmation** is a shield, alert, check or cross, in the color of where it stands; a **Subagent** line is the
  Multi-Agent mark. The **Context readout** is the Context mark, used / capacity in `mono`, as wide as its widest
  value, and the share; it turns `warn` at nine tenths and `danger` past the window. Running's dot pulses only on the
  demo page and only where motion is allowed: a figure's statuses are what happened, not what is live.
- **Code and Run:** under a lesson's figures and above the idea to keep, one card with two tabs, the selected one
  underlined in `accent`. Code shows the source the build read for the question, in `mono` on a `--chip` fill with
  its file's line numbers in `faint`, the file linked to those lines and a Copy button, which ends the head's first
  row: the file's name, the code's and what the stage marks wrap beside it, their first row centered on it, so on a
  phone Copy never stands alone on a row of its own, and a range of lines never breaks at its dash; about 30 lines
  show, as many as a snippet with its sentences takes, and a longer one, its folds opened, scrolls inside its box,
  which on a phone is as tall as its code, stopping on a line's top and fading the edge it holds more past, so no line
  is cut through its letters. Each line carries its number, drawn so that copying the code never takes
  the numbers. Over the few lines that carry the lesson's idea stands what they do, one plain sentence in the sans,
  `sm` in `ink`, at the lines' indent and at most 72 letters wide, on a phone across the box: three to seven on a card,
  so a reader who reads only these sentences has the mechanism. Selecting or copying the code leaves them out. The
  lines no sentence is about and no stage marks fold, in a snippet of more than eight lines, behind a pill
  (`line-strong` outline, `xs` 600 in `muted`) that says how many it holds, so a snippet shows at most 18 lines until
  the reader opens more. Shut, the pill stands on a row of its
  own in the place of those lines, at their indent, so it never covers a line's end; open, it stands on a row of its
  own under the fold's last line, at the same indent, and says fold. A fold holds two lines or more: in place of one
  line its pill would take as much room as the line. While the figure above plays, the
  lines its stage runs, and the sentence over them, stand on an `accent-pale` band with a 2px `accent` edge, their
  numbers in `accent-ink`,
  and beside the code's name the stage and its lines are named in `accent-ink` (`xs` 600) after a 6px `accent` dot, every stage's words laid
  in one cell; ranges that touch or overlap are named as one ("lines 180–183, 187"). The code's own box scrolls to those lines when they are out of its view, at once as the page opens and smoothly as the figure moves on; the page never moves.
  Run shows the example's docstring, a `uv` or `python3` switch and the
  command with Copy. The command wraps between its words, a module path after a dot, and a name wider than its line
  only after an underscore between its words, never inside one. Each panel takes its own height, at every width, so the Run tab's few lines leave no empty band
  under them; the tabs stay where they are, and only what is under the card moves.
- **The heading's buttons:** after the lesson's part, three square buttons as tall as it, outlined in
  `line-strong`: Copy as Markdown, then the previous and next lessons. A missing neighbor is drawn faint and does
  nothing. On a phone the part and the buttons take a row under the title.
- **A schedule at rest:** a bar the clock has not reached stands as the plan, a `line-strong` hairline and its name
  in `faint`, so a time figure shows its whole schedule before Play; the bar takes its fill when the clock reaches it,
  and the plan stays under the part the clock has not reached. A bar is opaque, and the clock's cursor stands under
  the bars and over the grid, so it never crosses a bar's words; a wait's dashed line keeps its words on the surface.
  A lesson diagram's status is a status pill of its cell's tone, so a schedule reads as a queue of tasks: running in
  `accent`, ready or done in `ok`, failed in `danger`, and queued or waiting outlined. The pill is as tall as the line
  of text it replaced, so a bar keeps its height. A bar's name and status never leave it: a name the bar cannot hold
  whole is left out, a pill too wide gives up its dot and then its words, keeping the dot alone, and the bar's title
  says both. Where one bar gives up its dot, every pill of that schedule does, so the dot never comes and goes with
  the length of a word. A schedule keeps the width it has in a desktop's card (1040px), so a narrower card scales the whole scene
  and every word shrinks together instead of a bar giving its words up.
  On a phone neither is cut: the schedule keeps a least width for each unit of time and scrolls inside its card
  (see "A figure fits its card").
- **Flow figures:** a few numbered stages in one card, and no setting to choose; each stage tells the code card
  which lines it runs. A flow figure whose
  stages follow one another plays on the shared timeline: Play runs every stage to the end, the stages are numbered
  marks on the track, and one sentence at the figure's foot says what is happening now. A figure whose stages
  stand side by side, as Structured Output's two ways to an answer do, has a tab for each instead, with its name
  and what is done there; a tab plays alone, nothing leads from one to the next, and no place is numbered. The places are a tab
  list over the stage, its panel. A figure's slider says the stage, the sentence and the frame, as "Refuse: The model
  proposes a command. 1 of 14", in a lesson diagram as in a flow figure. A flow figure shows
  parts of the runtime, the lines between them and the things that travel those lines, on a stage of fixed size:
  a message is its role chip and a bar, a tool call is a pill with its tool's icon before the call, as a Tool line
  has it (a shell command, a card with the terminal's icon on its first row); a call that is stopped shows the stop
  mark in the icon's place, so it keeps its width. A part of the runtime has its mark and the color
  of its class on the home map; a part the map does not draw may take a class's color, without a mark, and a
  system outside the runtime is `sunken` in light and, in dark, a step over the card's surface (`--stage`), where
  `sunken` would read as a hole (`--fig-outside-fill` in `scenes.css`). A bar in a lesson diagram's schedule where
  nothing works, a wait, a sleep or an attempt not yet answered, takes the same two shades (`--fig-wait-fill`). The
  lesson's part has its class's full color for its outline and a deeper ground at the moment it acts, and a thing it
  stops turns `danger`. No line is drawn across the lesson's part: a line stops at one edge and goes on from the
  other, and the part carries no numbers. The part is wide enough to hold the thing it handles, which stops inside it
  and never over its name: a part a thing rests in names itself at its top, 6 under its edge, and the thing stands in
  the room under the name (`restIn` in `flow.mjs`; a part that holds a pill is 72 tall). A line's name stands at its
  left end, never inside a part, clear of the line by more than half a pill: above it, or below the lower line of a
  pair, so a thing resting on a line never covers a name. A thing on its way rests in the part it goes to, never on a
  line shorter than itself, and never over another thing: a hold gives way as the settlement that replaces it
  arrives. A thing a part holds is drawn inside that part: what has arrived is never left on the line it
  came by. What a part sends leaves from inside it, as a read leaves the record it reads and a reply the system that
  gives it, travels along the line it lights and lands in the part it goes to, so it never stands across an outline;
  where no line runs between two parts, it goes by a part that does join them, never across a third part. A part that hangs on another stands close beside it, with a gap between them, and parts of one rank are one width. Lanes to
  one part are 64 apart, a thing waiting between two parts clears both, and what a part adds to a thing is `ok`. Where a lesson is about which of several places a piece of text is in, the figure is
  those places side by side with no lines at all: the same piece moves, or a copy of it does while the original
  stays, as in Tool search. A figure of places has no box around a place: a row or a column holds
  its content on the figure's ground, a hairline parts it from the next, and a row that is a part of the runtime
  keeps its class's fill. A flow figure names parts and shows payloads, with no code and no sentences in it,
  except where the payload is code. Evolve a Program's payload is a way across an office, so its panel is the floor
  plan itself, as large as the stage allows: hairlines round the squares, the wall one block in `line-strong`, and the
  two places the way runs between on `fig-outside-fill`, each with an icon in the corner a path leaves free and its
  name just outside. One path is drawn at a time, a line for each move that comes to the middle of the square where it
  ends: 5px with a head while it draws, 4px in `accent` at 60% once it stands. Its score is a pill where it ends, off
  the path, and a part of the floor that keeps a candidate is tinted with `ok` at 12% inside a 2px `ok` outline. The
  lesson shows the same plan still, before the figure plays on it. Background Tools' Context panel lists the
  example's messages in their roles, the task id a call returns marked again in the notice that carries its result.
  Retrieval's Knowledge panel lists the handbook's passages, each by its file and lines, the question's words marked
  in them while the search reads them and each score beside its passage, and its Context panel the tool message
  trimmed to each passage's key, text and score, "…" for the fields later lessons read; Context Compaction's and
  Prompt Caching's panels list a request part by part, each with its tokens, Context Compaction's on a phone each
  part on its first line, cut at a word or a field with " …", all but the summary, which its frames read whole, so
  its Context stands about as tall as the room and the page goes half as far between it and Session, and Prompt
  Caching's says how the cache read each part, `accent-pale` read from it and `warn-pale` the part that changed, its
  clock outlined in `warn`, or in `ok` where it comes with a new part;
  Prompt Injection's Context marks the label Permissions adds in the accent from the moment it lands, and the page's
  order in `warn` while the model reads it; in Approval, Permissions and Sandbox setup.sh's lines stand on the
  accent band as sh runs them, the file a line writes outlined in `ok` where it landed in the project and in
  `danger` where it landed outside,
  struck through where the sandbox stopped it, the rule's decisions in `ok` or `danger` with the program it read
  marked in the same tone, and the reason in a failed command's stderr outlined in `danger`;
  what a step counts, as requests or servers running, is a metric over the stage, never a clock. A part a stage
  does without is dashed and faded. A faded thing, a word in it or its role chip, stands at 85% (`--faded`), so each
  word keeps 4:1 or more against its ground in either theme: set aside, never unreadable. A faded row is dashed in
  `faint` as well, as a part a stage does without is, so the fade is never its only mark: a turn left out of a
  request, a passage never sent, a tool not offered, a task not yet started. Where size is the subject, messages
  are a bar drawn to scale in the role colors, with a name on a segment that has room for one and under it otherwise.
  Where a lesson is about the steps of one pass, as The Agent Loop is, the panel of the part that runs them stands
  the steps down a column, evenly apart, with a line back up to the first named "again"; a check is a step whose way
  out is a line with its word on it, "no", and "yes" goes on down. Each step lights as the part takes it, and what it
  makes is a row of the panel beside it. A step another part does carries that part's class fill.
  A figure about who holds state draws each holder where it stands: a process is a dashed outline with its name
  in the corner, the name of what it is ("App", "Process A"); what runs in it stands inside it; a store and a
  system outside the runtime stand outside it. A process that exits turns its outline and name `danger` on
  `danger-pale` while what ran in it fades, and the process that replaces it takes the same outline under its
  own name, so nothing moves.
  A panel that magnifies a table, as Durable execution's run journal and order system and
  Tracing's trace file, sets the names of its columns over its rows in
  `muted` Lab Mono at `text-xs`, a row for each record, as a span; a cell a step changes is laid over its row in its
  column, alone in `ok-pale` while new, its words in `ok` or `warn` when they are a result or a decision, and a
  result never saved is an empty cell with a dashed `warn` outline on `warn-pale`. A cell a step reads without
  changing it, as the process id Harness as a Worker names, is outlined in `accent` on
  `accent-pale`. On a phone such a panel stands under the overview, as wide as the view, and each row is a card: the
  call on a line of its own, and under it a line for each other column, its name set as the table's names are and
  its cell beside it, so a step's row shows whole, its call and the name of the cell it changes with it; a span's
  card holds its state beside its name, and who started it under it. Cross-Harness Conversation's record has four
  short columns, so on a phone it stays a table, its cells 4 in from their edges, and its six turns stand in a
  phone's screen with the cursors over them. Rows that become a tree, as Tracing's spans do when Kim reads the
  trace, stay where they are: each name moves in 24px a level, 16 on a phone, under the one that started it, and a
  hairline in `line-strong` goes down from that one and across to it, as in a tree of folders.
  Subagents and Agent Swarm draw Skills' overview with Subagents under the parent's parts: a dashed slot for each
  child `max_running` lets run, where a pill in `accent` names the child that runs, in `ok` once it has answered and
  its report waits, in `danger` once it has failed. Their panels hold messages, as Context does, a row's role in its
  chip beside its lines, a line too long for the panel wrapped and its continuation indented two spaces, never
  shrunk: the parent's Context and each child's Session, or a row for each item a swarm works on, the item
  in `ink` beside how it stands, waiting for a slot in `muted`, its child running in `accent-ink`, the
  row its report makes in `ink`, or in `danger` where the child failed or its spawn was refused. Handoffs draws the same overview with the
  Session over Context, and where Subagents stood its three agents, each a pill beside what it does in `muted`; the
  word `active` stands by the one that answers and travels to the next. A reply in its Session's panel ends in a tag
  that names the agent that wrote it, and a batch not saved yet is dashed. Its one metric, the active agent, is for a
  phone alone, whose view leaves the list as it goes down the rows. A panel that holds no row yet says so in one
  faint line under its name, "Nothing yet" (flow.mjs `withBareLines`), or in words of its film's own where there is more
  to say, as "No event waits"; one that holds none again says so again, as Loop's own panel does each time its batch has
  gone up to Context. A row still to come is not drawn: dashed outlines of the rows to come, each with its role, read as
  messages that had failed to load. Agent Swarm's six items stand faint by their names alone as the
  call lands, the items `run_swarm` is about to take, and become its records as the clerks take their slots.
  Messages Between Agents stands two clerks over their Sessions, the mailbox of one between them. A clerk holds the
  receipts on its list as pills, in `muted` until a tool reads one, in `accent` while it does, and in `ok` once it is
  read, with a check, or with an envelope in the check's place where a message told it; the one on both lists is
  semibold, in `ink` until it is read, with a 1px ring of the `accent` where the sentence points at it. On a phone the
  clerks stand side by side, the mailbox under its clerk, and the two Sessions share one place, which shows the one
  whose rows a step last added.
  A panel that magnifies what crosses a wire, as Retries' and Remote agents' do, gives each message a row: who sent
  it in `muted` at its left, then its lines as they arrived in Lab Mono, spaces kept, a status in `ok`, `warn` or
  `danger` by what it means; a line too long for its row goes on under its start, indented two characters, never
  shrunk. A patch, as Grade a Code Fix's, is its diff: each file's name on a `sunken` line with its change at the end,
  its lines under it with their sign where a line number would stand, what it adds in `ok-pale` while new, the line that
  ends a test run on `danger-pale` with a `danger` rule at its left, and the lines of a file the grader leaves out in
  `faint`.
  Repeated Trials, Why a Trial Failed, Shared Budget, Skills from Experience and Workspace Layers magnify what their examples
  keep in the same rows. A trial's Session and a trial's record are messages in their roles, a field of it named in
  `muted` at its left; a table, as the trials and Shared Budget's ledger, sets its names over its rows as a
  journal does, a failed cell's words in `danger`, on `danger-pale` while marked, and on a phone a row of the ledger is
  a card. A
  file, as a skill's SKILL.md or july_report.csv, is its lines in Lab Mono with their numbers under its path on a
  `sunken` line, what became of it at the line's end; a line a step adds, or that a check turns on, is on `ok-pale`
  while new, and a line that makes a skill fail on `danger-pale` in `danger`. Where the
  subject is how much of one allowance is used, it is one bar drawn to scale, outlined in `line-strong`: what is spent
  in `series-1`, what is reserved hatched in `series-2`, hatched in `warn` while its cost is unknown, and what is
  available its empty ground; under it the three amounts, each beside a swatch of its own, side by side, or one under
  another on a phone. The pass rate is a row under the trials it counts, its value large, with what it counts beside it.
  A line that leaves a process names itself just past the outline. Over the stage, at most four metrics give the
  numbers a reader compares from step to step, each a `chip` box of one width with a `muted` label and, on its line, a
  semibold value in `ok`, `warn` or `danger` when it is good or bad, so a changed value moves nothing; on a phone the
  value stands under its label. On a phone a
  metric that would push what the first frame names under the foot stands on the stage instead, beside the parts the
  frame that sets it lights, as the planning figure's answer stands by the Model Client. A figure taller than the
  screen says its metrics that change again in its held foot, over the sentence and in line with its words, while the
  page has left their boxes, under the header or past the screen's foot: a tally of short names in `muted`, each with
  its value in `mono` `ink`, the pairs 14px apart and wrapping whole, with no mark between them to end a line
  (`Parent 1   Stopped clerks 6`), on a phone 6px under the progress line, the value the frame changes, however it was
  reached, in `accent-ink` on a 1px ring of the `accent`, so a count that changes out of view is still read as it
  changes. A name is at most 14 characters, the box's own where that is short. The tally is laid with every line it says
  in one place, so the foot keeps its height, and shows only while a box's value is off the room, less than 90% of its
  line showing there, so no number is said twice on the screen, even where the header cuts a box's name alone; a step
  that changes a metric keeps its box in the room with what the step changes where the two fit together.
  Where a lesson is about a failure and what prevents it, the stage that shows the failure carries a `Problem` tag
  (`danger` on `danger-pale`) after the step's sentence and the stage that prevents it a `Fix` tag (`ok` on `ok-pale`);
  every other figure plays the mechanism working as designed and has neither. A tag is part of its sentence: it stands
  a space and 4px after the sentence's last word, on that word's line and centered on its letters, the word and the
  tag never parted by a line's end, so a tag never stands alone on a line, and it comes and goes with its sentence.
  No step keeps room for a tag it does not carry, so a sentence takes the foot's whole width at every step, and the
  held foot, measured with every sentence and its tag laid in its one place, keeps its height from step to step.
  Play is the figure's primary action, and moves nothing but the figure, except as a tall figure keeps a frame's
  change in view (below). A figure taller than the screen, as several are on a phone, films and Structured Output's
  figures among them, keeps its sentence and its controls at the screen's foot
  while any of it shows, the two as one, the scene passing under them and fading into the sentence's ground, so
  Pause and what is happening stay in view wherever the reader scrolls; coming into view from below, the figure
  shows them first, and its title and scene open above them as the reader scrolls on. On a phone the foot it holds is
  the sentence and the transport's one row, about 150px, more where the figure's longest sentence takes three lines
  or four, as the foot keeps its height from step to step: the track and the stages' names under that row hang past
  the screen's foot and come into view with the figure's own foot. A 3px line along the held foot's top stands for
  the track meanwhile, taking no room: the share played in the `accent` over `line-strong`, with a 2px by 7px tick in
  `muted` where each stage after the first starts, 3:1 or more in either theme, so where the reader stands in the
  figure always shows. A tap on the line goes to the start of the stage under it: each stage's share is a button 44px
  tall, reaching from the faded edge over the stage into the foot, or 24px, 4px into the foot, where no tally
  stands between the line and the sentence, for the pointer alone, since the track's own stage
  buttons stay the ones a keyboard and a screen reader use, and going there says the stage's name as theirs does.
  A tap counts only where the touch itself went down in the button's box, so one the browser moves onto the nearest
  button, as a tap on the sentence's first line, goes nowhere. Since the stages' names under the track hang past the
  screen's foot, the stage shown says its name beside the clock, in `muted` `xs`, on two lines at most.
  A film, which has no sentence, holds its transport.
  What a frame changes stands in the room the held foot leaves: where it stands under the foot or the header, the
  page glides there over `travel`, as a view in its card does, as little as it must, never stopping with a tile, over
  the stage or placed in it, a part's name or a thing the frame changes half under the header, nor with a thing it
  brings half under the foot's fade: it stops short of the name, so the name stands whole, or goes on until it is
  gone, and stands a thing the fade cuts whole over it, whichever keeps what it aims at in the room, cuts the fewest
  and then shows the most whole, going no farther for it than what it cuts is tall, so a row that only dims is whole
  under the header or out of sight above it; and under Play or a step the frame's motion waits for it. It is the
  frame's own change, from the frame before it, whether Next, Previous or a seek reached it, so the page shows what
  the sentence says and not what a step back undid. A frame brings
  what it shows that was not shown or stood elsewhere, what it marks as it was not, and what its sentence names; a
  thing that only loses its light or turns its face, as a gauge once its request is sent, is not brought. The things
  the frame says its sentence is about (`lead`) stand in the room with its change, as the system prompt, which the
  step leaves as it was, over the summary it brings on a phone, and alone where the two do not fit together, over the
  rows the change ends on: of every stop that holds them, the page takes the one that cuts the fewest rows, then shows
  the most of what the frame brings. Where the frame names none, or they do not fit, and the change is taller than the
  room, its effect stands in it (where its last pill lands, what appears as it lands, what
  its cascade changes last), else what it marks with what it brings into view and the parts its sentence names, as an
  Orchestration overview's pill for a worker's turn over the row that turn adds to a panel, else what it marks with all
  it brings, else what it brings, as a message that lands in Context and in Session under a gauge that only dims, else
  what it marks (the rows it adds, marks or lights), else
  the lowest of the places it brings things to that fit the room together, 72px or more apart, as the three rows a call
  adds to Context a screen under the file it wrote, or, where one place alone is taller than the room, the lowest of
  its things that fit there together, as the last seven of the nine parts of a request in Prompt Caching on a phone,
  else its top; where the cause and the effect do not fit the room together, the page shows the cause as the pill sets
  off and goes with it to the effect (a pill
  that opens where it was put out of sight, as Subagents' and Agent Swarm's children at Tools, sets off there); in a
  flow figure every pill a frame sends, one that travels, comes out of sight or is carried away, is seen to set off
  and to land, as Approval's refusal carried up into Loop while Context's rows wait far below: the page keeps its
  trip in the room with what the frame changes where they fit together; else it shows the whole trip where that fits
  the room, standing still while the pill goes, or where it sets off, and goes with it to where it lands; then, once
  the pill has arrived, on to the rows, arriving as the frame's last change lands there, or a `travel` after the
  pill arrives where that came first, and a
  cascade plays its groups in turn, the page going to each. Lines a frame draws before its change lands, where
  the page will not show a quarter of any of them once it stands on the change, a line whose end alone crosses into
  the room counting as unseen, as a phone's request and reply drawn high over
  the panel its row lands in, play within 400ms, every time up to the last of them landing closed up in proportion
  and each after it as much sooner, so the change lands about a second after the step and never after seconds of an
  unchanged screen; where a quarter of any of them shows, or something the room shows changes before the last lands, the frame
  plays at its own pace. A first line drawn up or down the stage that the room shows only from partway along, a tenth
  of it or more out of view, as Prompt Injection's line from Loop down to Context on a phone, stays undrawn until it
  sets off, then draws from where it comes into the room on the rest of its easing, and each time after it comes as
  much sooner as its tip took to get there: the part the reader sees draws as it would have, without the still screen
  before it, where nothing the room shows changes in that time. A pill that lands in a cell the frame leaves as it was is
  no effect, so the cell may go under the foot; a frame whose sentence names the cells it is about (`names`) ends on
  them; a pill that goes by a lane is seen along it, so the lane counts with the cells. A figure lays out its places
  so that what a frame changes and the place it names fit that room together at 360x780, about 540px: where they
  could not, the layout changes, not the follow, as Branches stands its sessions over its journal's messages on a
  phone, so session 1's four messages and both sessions stand whole in one view, and Durable execution and
  Durable approvals stand their tables under a narrower overview, on a stage a 360px screen shows whole, so nothing
  scrolls sideways and a step's row and what saves it fit the room together. Durable execution stands the Session's
  panel over the overview there, so the call and the result the Loop adds to it fit the room with the Loop; the
  result keeps its mark in the journal until the journal next changes, as Subagents' rows do. Done Check does too, with
  the workspace's panel and the check's under the overview. Steering and
  Always-on Agents do the same, each message broken at its spaces onto lines as wide as the panel, never shrunk, and Steering stands the App's
  inputs over Context there, so an input and the message it becomes fit the room together. Subagents and Agent
  Swarm stand the panels that magnify Subagents under the overview, so a child's pill and its rows fit the room
  together, and Context under them, each row's role over its lines; there a row's new mark clears once its own panel
  next changes, since a mark cleared in a panel out of view would take the view away from the rows the frame adds.
  Background Tools and MCP Loading stand their panels under the overview too, a message's role over
  its lines, which wrap at 34 characters, each line after the first indented, and never shrink, and so do Retries,
  Remote agents and Grade a Code Fix, their long lines wrapped, and Plans & Verification's two flows, the calls over the
  steps, the rule over the files, a call, a step or a rule a card. Shared State has no overview: its report stands
  between its two clerks. Agent Teams stands its shared list first, a card for each task, then its three members in
  a row, then their Sessions. The two teammates' Sessions share one place, as tall as the taller, and the one whose
  rows a step last added stands there, the other hidden with its rows (flow.mjs `shares`), so the task a step
  changes, the teammate that changes it and the rows it adds fit the room together. Evolve a
  Program, Skills, Saved facts, Tool search, Hooks and Model Context Protocol stand their panels
  so too, one under another as wide as the view, Tool search's three lists with no overview: a message's role,
  a fact's id or a tool's name stands over its lines, which fold at a sentence's comma or between words to the row's
  width at the same size, the continuation two places in. Each orders its panels by
  what its steps change together, as Evolve's floor over the list its candidate's score goes to, or Memory over the
  conversation the fact reaches. Evolve's floor keeps its six squares by four there, 52px each, its path 3px and its
  rows 28 high, so the ring, the floor and the list stand in one screen. MCP Loading stands its servers' lines over its
  overview and Context right under it,
  each server's status in its box there, since its search and first call turn from the overview to Context and back.
  Permissions and Sandbox stand the rule's table right under Tools' gate, the rule its first row, so the gate, the
  rule and each call checked against it fit the room together; they and Approval stand setup.sh's lines over Context.
  Tool search's rows stand their name or role right over their lines, so the page goes from the search to Tools'
  head and on to its rows in two steps, each less than a view; Hooks opens on its three methods, so the step that
  builds request 1 takes the page to its rows.
  The glide stops wherever the reader scrolls. A film's change
  is its row and the panel's note; Structured Output's, what each
  step writes or checks, and its tool figure ends every step on the map and the call's pane: on a phone the
  definition and the call take turns in one place under the map, each as tall as what it holds, the call checked
  against the definition's line over it, so the page goes there once and stays for the run. The keyboard's focus
  brings its figure into view, wherever in the figure it lands, Play at the foot included: a figure that fits the
  screen stands whole while the focus is in it, 8px under the header or 8px over the screen's foot, whichever moves
  it less, and a taller one stands its top 8px under the header as the focus comes into it. The keyboard's focus is
  never under the held foot: focus in the foot raises it whole, a control focused elsewhere in the figure comes into
  the room, and a stop taller than the room, as a flow's stage on a small
  phone, lets the foot go while it has the focus, so its ring stands whole. Figures refit
  when their
  available width changes, and move as a lesson diagram does ("Motion of a figure"): reduced motion shows each frame
  settled. Messages hidden in a frame are also
  hidden from assistive technology.
  A stage's name is a short action or topic. The line that says what is happening is one sentence with its own
  subject, named as the figure names its parts.
- **Try It:** where a still section's picture stands over a workbench, a section of its own hands the workbench to
  the reader: the heading "Try It" (`lg`) and one line beside it, 12 over the workbench, as heavy as the panel under it.
- **Still sections:** a lesson says what its figure needs before the figure moves. After the figure, a sentence that
  names what the reader has just watched stands alone, with no heading. Any other section is a heading (`lg`),
  with or without one line beside it (`sm`, `muted`), a sentence or two of reading text that marks the new word, and a still
  figure with no frame, as wide as the lesson's figure. In it only a part of the runtime keeps an outline: a bar's window, a card, a chip and a row are fills. A still figure uses the flow figures' marks, class
  colors and message rows: a request to scale against its window, a few parts and the arrows between them, a file
  as text, a table that sets things side by side. A table stands on the page under its heading, in `sm` with a leading
  of 1.55: its column names at 600 over a `line-strong` rule and no band behind them, a hairline between rows and one
  under the last, 14 over and under a row's words and 24 between columns, in every lesson. Its columns are set, not
  drawn from its words: the row names' column takes what its longest name needs to stand on one line from 1024 up,
  at most about a quarter beside columns of sentences and up to two fifths beside values of a few words or a single
  column, and the value columns share the rest equally, so alternatives set side by side always compare at one width.
  A verdict is no alternative to its grounds: a column of short answers, a few words each, beside a column of
  sentences that gives their grounds ("Holds?" beside "Evidence"), the column whose verdicts the table colors or one
  whose every cell is a lead alone, takes only what its longest line needs, never more than an even share, and the
  other value columns share the rest equally. Beside a verdict and one column of sentences the names take up to two
  fifths where those sentences keep the room their longest line needs. A table whose values are all a few words has
  no verdict column: its values stay even. Code and a long word wrap inside their cell, a long piece of code between its
  fields, after a dot, so a comma after it never starts a line. A row's name is a name, in `ink` at 600. Written "Name: detail", it parts at its first ": "
  outside a link or code: the name on a line of its own and the detail under it, `xs` and `muted` ("A shadow git
  repository: Cline"); a name with no ": " stands as it is. A cell that opens with a bold span answers first: the span
  is its lead, a line of its own in `ink` at 600 (`**Yes.** Nothing came back…`), in its row's tone where the table
  colors a verdict, and the rest stands under it as the detail, a step softer and still 4.5:1. A span is a lead only
  where a stop, comma or colon parts it from the rest, or it fills the cell; one that runs on into its sentence
  ("**Its task** alone") leaves the cell one line of text. Bold later in a cell is 500, so the leads carry the scan; a
  cell with no lead is plain text. What parted a name from its detail,
  or a lead from its, is read by a screen reader and copied, never seen. A footer of a label and a sentence is the
  table's conclusion ("Choose", "Limit"): under the last rule it stands as a block of its own, its label `xs` at 600
  over its text in `body`, on a quiet tinted panel with rounded corners, and stays the table's last row for a screen
  reader. A footer labeled "Source" is the citation the rows come from, a line in `xs` and `muted` under the last
  rule. A footer with a value in each column is a total, over a `line-strong` rule. A list of terms stands between
  two rules with a table's rhythm, its terms and meanings parted as a table's names and cells are. Nothing in a table
  moves or changes size on any state. A picture of a few parts is a small figure, as wide
  as the parts and no wider. Where a played figure comes first and a sentence hands over to what follows, a hairline
  parts the two. Three or more parts stand as a block, in rows and columns, and not strung along one
  line; they are one width, and the block is laid out to look well, not to copy where the home map puts them.
  Between two parts, the arrow there carries its name on its outer side and the arrow back on the other. Two
  pictures to set against each other stand side by side, each under a short name with no frame, one line between
  them; where the column is too narrow for both, the second stands under the first, with the line over it and no
  indent. Requests set one under another share one scale, so the window stands at the same place in every row and a
  request too large for it runs past its end. A request is a bar 22 high with rounded ends, filling from the left a
  track of its own height; rows stand apart by the figure's gap and 6 more, so three rows read as three bars. On a timeline a bar is its fill and
  its name, the part the clock has reached a deeper fill while it runs (a part's fill in use, for a bar in a part's
  color, with its status in `ink` in dark, where the part's color would fall under 4.5:1 on that fill), and a
  result done but not yet taken waits on a thin dashed line. A section has a still figure only when
  the figure shows something its sentence and the lesson's figure do not, and a sentence only when it says
  something the heading, the line beside it and the picture do not: two sentences at most, three where they are short,
  and often none. An
  arrow in a picture of parts carries a word or two; what travels and why is the lesson's figure's to show. A section after the figure says what the
  figure leaves out, with or without a figure. No section narrates the animation.
- **Sketches:** two sections of the Orchestration lessons keep a still picture beside their flow figures: a
  heading, the line beside it, a sentence or two and a picture drawn on the page with no frame (`sketches.css`). A
  thing is a box filled in the color of its kind, with a hairline of that color: your program takes your code's green
  under the sign the app has in a flow figure, a harness it drives the model's blue under its maker's
  mark, a file or a git branch the session's purple, a way out of the harness (an MCP server, a shell) the tool's
  orange, and a terminal the outside's gray. Names in a thing are `sm` at 600; the words under a name, a line's name
  and a key are `xs` in `muted`; commands, paths and ids are `mono` at `xs`. A line is `wire` with an open arrowhead
  and its name beside it. Choices stand side by side as panels parted by a dashed rule: a numbered name, a small
  picture on a `band` ground, then one line for what the choice gives (`ok` check) and one for what it costs (`danger`
  cross); the panel the lesson builds has its number on `accent` and a "Built here" pill on its picture. A sketch
  reads its section's width, not the window's: where its columns do not fit side by side they stand one under
  another, every word at its size, and nothing scrolls sideways. In the Orchestration flow figures a harness's part
  carries the same maker's mark before its name, in the text color.
- **Lesson pages:** every lesson page has one scale. The title is `2xl`; the line that says what the lesson is
  about stands under it, `body` and `muted`, without a full stop, so every lesson's heading is as tall as any
  other's and a switch between lessons leaves the page under it where it was. The lesson's part and its buttons stand
  on the title's line, centered on it. A section heading is `lg`, reading text `body`. Whatever a lesson opens with stands 24 under its
  heading.
- **A lesson's heading:** the title and its line. Where the lesson is in the course (the path, the stage, the lesson's number)
  stands in the top bar, `sm`, starting at the left edge of the page's column, and stays in view as the page
  scrolls. After it, past a short `line-strong` line, stand the facts about the lesson, as quiet as the crumbs:
  that it is optional, when it is, its minutes, and that it is done. Its completion has its room from the start,
  unseen until the lesson is done, so finishing a lesson moves nothing. Where the bar is short, the stage's name
  gives way, ending in an ellipsis with the whole name on hover; the path and the lesson's number keep their width.
  Before it does, the bar's controls stand closer, on a laptop (1470px and narrower) and on a tablet held upright.
  Where the bar cannot hold the facts beside the breadcrumb (1340px and narrower), they stand on a line of their own
  under the title, `xs`. A phone's bar holds the lesson's number alone, and a small phone's (420px and narrower)
  shows the mark without the name. The lessons before it are not listed: the course is read in order. Under the bar
  the title and its line stand alone, or over the facts, with the lesson's part at the line's end as a link to the
  home map. A `line` hairline under the heading, as wide as the section under it, parts the
  heading from the lesson, as a line parts one section from the next; what the lesson opens with stands 24 under
  it. No fill and no frame holds the facts: either adds weight, and they are the least of what the page says.
- **Days as frames:** where time is the subject, as in Updates & expiry, a flow figure plays it a day or a step a
  frame, the day a metric over the stage: a save is a row of its own that stays, a save that no longer counts fades
  and says at its tag's end how it ended, and the day's search is a panel of its own beside the rows, so what a
  day finds and what is kept stand together in one view.
- **The idea to keep:** a section heading (`lg`), the idea as one paragraph of reading text, then its notes as
  rows of two columns on the page: a short name (`sm`, 600) and one line beside it (`sm`, `muted`), with a rule
  over each row and under the last, and the same padding above and below each. Both lesson forms use the same renderer. Role examples inside a
  note inherit its small text size; links keep the book's accent and underline. Notes are never stacked paragraphs.
  A lesson marked `"opens": "idea"` shows that paragraph above its figure, with no heading, and only the notes
  under the figure: Hooks does, since nothing before its figure says what a hook is. A lesson in the newer form has
  no paragraph and no notes: what a concept teaches stands in the body where the reader first needs it, and a core
  lesson may end, under the same heading, on one to three points in a list with faint markers, at the measure, each
  restating what the body has taught. A deep dive ends on none. Both forms render until every lesson has moved.
- **Go deeper:** two lists, "In the repository" and "Elsewhere". An entry is a linked title (`body`, 600) and one
  line under it (`sm`, `muted`). A page from elsewhere starts with its source's mark, drawn in the text color,
  which hangs before the title so a second line starts under its first word; the link's icon rides on the title's
  last word, so a title that wraps never leaves it alone at the line's end. The first lesson has the same section under its workbench; its second list is "From model providers". A lesson
  with a Run trace lists it last in the first list, as an entry like the others with a chevron for a link mark;
  it opens the trace under both lists, the page goes to it, and the chevron turns.
- **Research cases.** The opening leads from the course introduction and start button to the runtime map.
  A stage can link to a research question. The chart appears in its lesson beside the study conditions,
  source and date, where the reader has the context to interpret it. A percentage bar starts at zero. Counts use
  one colored square per success with the rest of the grid showing the remaining tasks. The squares show totals,
  and a key under the grid, a filled square and `Each square is one defect`, says what a square counts before the
  reader reaches the limits.
  Values with different denominators stand as separate labeled numbers. Every graphic prints the values too.
  A speedup's bar also starts at zero, and a 2px line in `ink` runs at 1×, the baseline's own speed, through every
  row, meeting between rows as the scale's lines do, down to its tick on the axis, with a key under the bars, so a
  bar that stops short of the line reads as slower. A row's name stands on one line beside its bar, in a 160px
  column that holds about 23 characters of the sans at the chart's size, fewer where m and w crowd in, so a new name is measured on the page before it is kept. Where a finding is a change, each row after its set's first
  prints its change from it (`+3.4`, `−0.6`) in a column of its own, headed `vs. start` in each set's name row, in
  `mono` `xs`: the finding's in `ink` and semibold, the others `muted`. What a study gives for each row beside its
  value, as Letta's costs, stands in that column too, under its own heading (`Cost`), never in the row's name. Where
  the finding is a ratio within a set and the sets share a scale, as two runs that each passed their own limit, the
  set's name says it ("30 times its limit"), since the bars do not. A value over zero draws a bar of 3px at least,
  and one known only as a floor, as a run ended after 300 seconds, a bar whose end points on. A row
  that is one of the designs a lesson's figures color takes that color, as Sharing a Finding' case does from its
  maps: a tint of it, 40% into the panel, edged in its deeper shade with a 2px end at the value, as Letta's bars
  are drawn, so it stands 3:1 on the panel. Where the paper prints an interval for a
  row, a 2px line in `ink` runs across the bar's end from its low end to its high, with 10px ends, each on a 1px
  ring of the panel so it reads on the bar and off it; a key under the chart names it, and the row's value says it
  for a screen reader. It shows as the value does. The same conditions measured on
  two task sets stand under each set's name (`xs`, 600), in the same order, a `line` rule between the sets.
  Bars stand on their scale's axis: under the last set its ticks, four steps where a round step makes them (0 to
  100 by 25, 0× to 1.5× by 0.5×), in the study's unit in `mono` `xs` `muted`, and from each a 1px `line` rises
  through the rows behind the bars, the line at zero in `line-strong`. Each tick's name stands at least 8 clear of
  the next: beside a column of its own, in a chart under 480 wide, the axis names every other of its four steps and
  the lines keep them all. On a narrow chart, under 385 wide or under 440 with such a column, a bar stands under its
  label and the lines stay on the bar. The last condition, the one the finding is about, takes the accent, and in
  the dark theme a brighter blue halfway to `accent-ink`, so it is the brightest mark; the others take the accent's
  hue in a lighter weight that still stands 3:1 on the panel (WCAG 1.4.11), with room to spare in both themes: the
  accent 72% into the surface in the light theme and 72% into the panel in the dark one. A chart draws once, when most of it is on the screen, or once
  it fills half the screen, as a tall one on a zoomed phone does: each bar grows from zero
  over `grow`, a row `stagger` after the one before, its value fading in as it lands; a count's squares light in
  order, 6 ms apart, its value showing with the last; a fact fades in where it stands. Before it is seen it waits
  undrawn, and without a script or with reduced motion it stands whole.
  In a lesson, a choice changes a three-step example beside the same chart. Selection uses the accent, while the
  resulting record names the outcome and marks it with its status color: the path's last step stands on the `sunken`
  ground the steps before it stand on, its words in `ink`, with a 3px rule at its left and a 12px glyph before its
  words in `ok` with a check where the choice works, in `warn` with a cross where it does not, so the outcome is never
  a filled box that reads as a chart's series beside it. A result that is a share is drawn under its path:
  each row's part of its whole on one track, 0 to 100%, its count and share in `mono`, the choice's own row last in
  the accent and the other in the comparison's fill; on a narrow column the track stands under its label. Below 840px
  of column width the example precedes the published evidence. Neither result moves the next paragraph.
- **Lesson navigation.** Under the summary, a short row of text buttons jumps to sections present on this page.
  It wraps, keeping a whole label together, and shares the heading's bottom rule. Focus follows the jump. The
  heading of the target section clears the fixed bar. A jump leaves paused figures and active controls intact.
- **The home map's stages:** the map stands on the page with no frame, heading or buttons of its own, at most 720
  wide, its ground starting at the column's left edge under the title. On its right, 40 away, is an axis of the
  course's stages, as tall as the map: a node for each on one `line-strong` line, a circle of 26 that holds the stage's
  number as the stage marks of a figure's timeline do, with the stage's name beside it in the weight of the map's own
  labels (`sm`, 400), so the axis does not outweigh the map. A stage of optional lessons alone has an asterisk after
  its name, as such a lesson has. After the name, in `xs` `faint` with tabular figures, stands how many of the stage's
  lessons the reader has completed ("2/6"), in `ok` at 600 once all are; "All" counts the whole course. The axis ends
  on a node for the whole runtime, "All", which holds a ring in place of a number. The map opens on the stage of the
  lesson the reader goes on with, the first stage on a first visit, so it shows what they have built so far and not
  fifteen parts at once; the whole runtime opens once every lesson is completed. Only the node of the stage shown is
  filled, in `accent` with its number in `on-accent`. A stage before it has an `accent` outline, number and line and its
  name in `ink`; one after it is outlined in `line-strong`, with `muted` number and name. The item shown is named in
  `accent-ink` and stands on an `accent-pale` block with no outline, 40 tall. No state changes a weight or a size, so
  choosing a stage moves no text. Choosing one is shown, not swapped: the block travels to the item, its edge on that
  side leaving first and the other 90ms after, 300ms each, so it stretches and then settles; the axis's filled line
  slides to the stage's dot in 360ms; and on the map what the stage does without fades out in 160ms, then what it
  brings fades in over 400ms, 35ms apart; what stays is not drawn again. With reduced motion both change at once.
- **The home map's words:** what the stage shown is about stands beside the map, where a reader who has just chosen it
  looks. One sentence in `ink` opens on the stage's number in an `accent` circle of 22, as the axis shows it, and after
  it comes a row for each part the stage adds or changes. On a wide window both stand right under the map. On a phone
  the sentence stands right over the map and the rows under it, so a tap on a stage shows the parts it marks with the
  sentence. The first stage adds the whole loop, so a few sentences in `muted` tell its parts together, each part's name
  in `ink` at 600. The whole runtime's line opens on the axis's ring in place of a number, and after it stands how to
  read the map. The words keep the room of the longest stage's, so choosing another moves nothing, but for a phone's
  rows, which stand under the map and take their own. A stage has three rows at most, each on one line on a wide window,
  since the room a short one leaves shows as a gap over the key. The key comes last, 16 under the words, so that it does
  not read as one more row.
- **The home map's widths:** the map starts at the column's left edge at every width. Where the column has no room
  beside it for the axis, up to 1180px, the stages stand in rows over it, and the item shown keeps its `accent-pale`
  block, on its own button. From 800px up the map stands at 720 of its 864, 0.83 of its size. Under 800px it is drawn for
  a phone, 400 wide, and shown whole at the column's width: the same parts and lines, 696 tall at 432 with its ground, so
  at 390px it stands whole on the screen under the top bar and the stages. Those are one row there, which scrolls
  sideways, on the page's ground, and stays under the top bar while the map is on the screen: the item shown stands in
  its middle and its counts are left out. A tap on a stage takes the page to that row, with the stage's words and its
  map below. A phone's map has no lesson tabs, which would be too small and too close for a finger; the words under it
  end on a button, 40 tall, that goes to the stage's lessons in the list. From 600px to 799px the map stops at 1.25 of its size,
  540px, so its words never stand larger than the page's headings. At 460px and less it takes the window's width, out
  over the column's gutters, its ground square at the window's sides and its parts at the column's edges. Its smallest
  words, the regions' names and the tabs' numbers, are set at 13.5, so at 0.83 of its size none is under 11px.
- **The home map:** the one figure that colors its parts. It reads from the top down. App starts a run on the runtime's
  top edge; under it stand the Loop and the conversation it reads and saves; the Loop's calls go down, to the Model
  Client and to Tools. On the runtime's lower edge stand its ways out, each over the system it reaches and joined to it
  by a plain line: the Model Client, and the three that Tools uses, the Sandbox, the MCP Client and Multi-Agent. Every
  part has a line, no line crosses another, a part or a word, and each says what it carries; the line to a smaller part
  (Hooks, Memory) says only what it belongs to. Two lines side by side are a call, solid, and its reply, dotted, each
  name opening on a small head turned the way its line goes. A color says what a part does in a run, and the key under
  the map names the four: control (Loop in `accent-pale` with an `accent` outline, Multi-Agent in a paler
  `actor-model`), the conversation (`actor-session`: Context, Session, Memory), outside access (`actor-tool`: Model
  Client, Tools, MCP Client, Sandbox), and your code (`actor-you`: App, Hooks). A colored part has the color's mark, a
  pale ground and a soft outline, and a Lucide mark before its name. Outside systems are white on the `sunken` ground,
  with `muted` names and no mark. The two regions carry their names, "Outside" and "Agent runtime", in their top right
  corners, where nothing stands under them to be taken for what they name.
  A part's tabs are lessons: at a stage only that stage's own, and every one of the course's under "All". A tab looks as
  the lesson's number does in the list under the map: `accent-pale` with an `accent` outline for a core lesson, white
  for an optional one, `ok-pale` with a check in place of the number once it is completed; a tab shared by a unit's
  parts is completed only when every part is, and a part alone on its tab keeps its letter ("02a"), 7 wider. Tabs stand
  on the part's top edge, inside its corners and 6 or more from
  each line that meets that edge: where lines meet it, the tabs split to either side of them.
  A part the stage adds has a plus in `on-accent` on an `accent` disc at its corner, beside its `accent` outline, and one
  it changes Lucide's pencil on a `warn-pale` disc. A mark's title, which shows on hover, and its name for a screen
  reader say that the part is new or what the stage changes there; under the stage's sentence a row for each part says
  it again, the mark before the part's name in `ink` and what it is, or what changes in it, in `muted`, since a touch
  screen shows no title.
  The key is two rows of five on equal columns: the loop's line and the four colors, then the three looks of a tab, "new
  part" and "changed part". Every key is a short noun in lower case. An entry the map does not draw now keeps its cell
  unseen, so the key is as tall at every stage. It stands outside the map's own box, and on a phone, without the tabs'
  three, on two columns.
  The map plays one turn of the agent loop when half of it is first on the screen, and again on each map a stage
  draws, 400ms after its new parts start to fade in. A message travels the loop's own lines: it goes to the Model
  Client and back, then to Tools and back. The message is an `accent` dot of 6.5 with a 2.5 ring of the page's ground.
  Each leg takes `travelFor` its length at the flight's pace, and the message is seen whole for `LANDS` of it,
  fading in as it leaves and out as it lands. The part that holds it, the Model Client or Tools for 360ms and
  the Loop for 240ms, lights a 2px `accent` ring 3 outside its edge. The ring stands behind the part's tabs and
  the lines that meet it, so neither is crossed. The turn takes 4.4 seconds. It is over in under five, so the map needs
  no control to stop it, and it then stands as it does with reduced motion, before a script runs and in print.
- **Figures:** see "Figures belong to the page" in [the teaching design](docs/learning-design.md). Their colors read
  `--fig-*` in `scenes.css`, which map onto these tokens; the home map's own stylesheet falls back to the light values.

## Films

A film shows one run as it happens, event by event. It is a lesson's Run trace, under **Go deeper**; the page itself
opens on a figure, which shows what one part does to what passes it.

- **One fixed box.** The player has one height per film, so playing, stepping, changing a setting or clicking an event
  never moves the page. The log scrolls inside it. Where the film is taller than the screen, as every one is on a
  phone, its transport stands held at the screen's foot, its track hanging past it there. Under 1024px, where a phone
  or the sidebar leaves the player too
  narrow to set the two side by side, the log stands over the panel and each keeps a fixed height, a Run trace's
  panel a little taller for its longer notes. The note and the key point always stand whole in the panel: the code
  gives up height to them, down to four lines, and its own box scrolls to the line that ran, as the Code and Run
  card scrolls to its marks, clear of its faded edges, and again whenever the box gives up height. A log or a panel
  that still holds more scrolls, and fades the edge past which there is
  more, as a figure that scrolls does, so a row it has scrolled past is never cut through its text.
- **Dense rows.** Each event is one row: an actor tag, what happened in monospace, its size, and an eye when the user
  of the real program would see it; the legend beside the track reads "shown to the user". No row is numbered: the
  transport's clock counts the events shown, as every figure's does. A step the app's own code takes between messages is a gray row tagged `app`. Rows
  group under short phase titles. A Run trace's title sums up what its phase did, so it is said whole with the
  phase's last event. From the phase's first event its row says, faint, the words before the title's colon ("Run 1"
  of "Run 1: a wrong fix"), or a title with none, so no row is left blank and none gives the phase away; the two lie
  in one cell, so no row already shown moves down.
- **Rows in the form of what they are.** A message keeps its role chip, `user` or `assistant`, and so does a step the
  app or the runtime takes. A tool call is a Tool line: in the chip's column the tool's icon and who ran it, in the
  actor's color with no fill, so it reads apart from a message, and at the row's end a status pill, Completed,
  Error, Running or Not run. An approval is a Confirmation, a shield and Waiting, Approved or Rejected; a child run is
  a Subagent line, Running or Completed. The film says which an event is (`kind` in `film-kit.mjs`); nothing is read
  from a label. A row's form never changes after it appears, so no row grows or shrinks; where the log is narrow,
  as on a phone or beside a Run trace's panel at 1100px, a call's status stands under its text, so the text keeps
  the room its code needs. The panel names the event as its row does and repeats its status.
- **The window's readout.** A bar that is the next request against its window reads out what it fills, as the
  Context element does: at the bar's right in a lean film, in place of the total otherwise, and on a phone on the
  line of the bar's name.
- **State you can see.** A bar shows what the run holds after the current event: the history the next request carries,
  or a request filling its window. Something not yet recorded is hatched in its actor's color, the stripes thinned
  in dark so the name over them keeps 4.5:1. What a provider read
  from its cache keeps its full color, so a color always says whose a part is and never whether it was cached; a
  bracket in `accent` under the bar spans the cached run from the bar's start, in films and in requests drawn to scale
  alike. A bar drawn past its
  window marks the excess in `danger`. A part too narrow for its name is named on the line under its bar, with a
  swatch of its color, and the names wrap to another line where they do not fit on one, so each is whole; the
  legend keeps the height of the most lines any event of the run gives it, and keeps it when empty.
- **The line that ran.** The panel shows the lesson's code with the current line highlighted, then what the event did,
  then the point of its phase. System prompt instead shows the current request snapshot, with its current rule
  and messages, and distinguishes the next request preview from a sent request. Under the code, a link names the
  file that holds it: with the lines it stands on where the code is the file's own, and "in outline", in the sans,
  where it is a sketch of the file. A film's Request bar holds only a request the app has sent.
- **Code that fits.** A film's code line has at most 52 characters. On a wide screen the log is a little wider than
  the panel. Below 1464px the two share the width, so the longest line fits without scrolling sideways down to a
  1356px window. The code keeps one size: on a narrower window a long line wraps under its own start, after an
  opening bracket, at a dot between names or after a slash between a path's names, as a row's label does, and never
  inside a name.
- **A lean head.** Message history has a head of one line: the film's title and the setting at the right.
  It shows no count and no hint, and each of its bars carries its name at the left, at reading
  size, with no total. A film takes this form with `lean`. Every Run trace takes it too, with a wider column for the
  names; where a trace is too narrow to leave its bars room beside that column, as on a phone, each name stands over
  its bar.
- **One setting.** A film exposes the one condition the lesson is about, as a segmented control. Changing it plays the
  run again. A film whose lesson compares nothing has no control: System Prompt sets its rules once and plays two turns under them, since replacing a system prompt in the middle of a conversation is not what an app usually does.
- **Motion.** A new row fades in and a bar part grows or shrinks to its new width. A replaced bar label fades in
  at the same position. Nothing animates with reduced motion.

- **Room for text.** A tag a film sets fits eight characters, in a column as wide as `assistant`, and a label should
  stay near 45, so it fits one line beside the tag; a label that carries two things, such as a reply's text and its tool calls,
  puts each on its own line. A label wraps after an opening bracket, at a dot between names, after a slash between a
  path's names or after a comma with no space; a longer call keeps its last word with the brackets that close it, and
  where the log is as narrow as a small phone leaves it every row's size stands under its text; a short call stays
  whole with the brackets and the comma or colon
  after it, so no line starts with them, and
  a hyphenated name, a command's flag (`--unshare-net`, `-c`) and a file's name (`handbook.md`) are each one word, in
  a row and in the film's code. The panel shows each line of the label on one line and reserves three lines for the note. The counter's detail stays
  on one line. `tests/book_films.test.mjs` holds these limits for every film.

Each question's film is `book/learn/film-<id>.mjs`, written with `film-kit.mjs` and checked against the runtime's
contracts by the `tests/book_films_*.test.mjs` suites; `book/learn/player.mjs` only plays them. A bar has a
`capacity` and a `unit`, and says how much of it is in use, or its own total (`total`) when a sum would mean nothing;
a bar with `context` is the next request against its window and reads out what it fills.

A lesson ends on one row under Go deeper: the previous lesson at its left (all lessons on the first), the button that
marks the lesson complete in its middle, and the next lesson at its right (the course again on the last). Once the
lesson is complete the button reads "Completed" and the next lesson takes the accent on a pale ground, as the way
on. A stage's last core lesson shows its design checkpoint before Go deeper. In a stage with only deep dives
the last lesson holds the checkpoint. The question stays visible. Expanding the worked answer adds the design
and the record to inspect below the question. Reading it leaves completion alone.

Tools & Execution and Streaming are flow figures, as the rest of the first stage is (above): Tools & Execution plays
example 03's run in four stages, define the tool, send the request, receive a call and return the result, and
Streaming plays example 67's `data:` lines, with no workbench of its own: the first lesson's is the one to try a
stream in.

A film's code is colored by the book's one rule for code, described under
"Colors". Source links use secondary color, and the
key-point label uses ink. Every film separates its key point with a thin rule.
Fonts, type sizes and line heights use the shared player styles.

A film has a title and nothing under it or below its controls: no subtitle, no line on how to play it. What a
line there would teach goes in the lesson's text, outside the box. Before playback the reading panel contains the code and existing key
point; event-note space appears with the first event. This compact initial layout
allows the key point to move once when playback starts. During playback the note
reserves three lines so the key point stays in place between events.

The Swarm recovery figure uses the shared `--sans` stack, with matching standalone
SVG fallbacks, instead of its former Inter/system stack.

## Do's and Don'ts

- Do let a heading state the point in sentence case, and name a figure's stages the same way. A figure's title
  is the exception: it is set in title case (`tests/book_flow_captions.test.mjs`).
- Do call each page a lesson wherever the interface names one: search, completion, the footer and the links on.
  A link to a lesson names it as its title does, in title case, with the drawn arrow.
- Don't put a tiny tracked or uppercase label above a heading. Delete it, or make it the heading.
- Don't number sections unless the order is information the reader needs.
- Don't use a serif display face, italic accent words, gradient text, glass or blur, or a cream ground.
- Don't draw colored side stripes on cards, callouts or rows.
- Don't use a Unicode glyph or emoji as an icon. Use a drawn icon, or plain words.
- Don't lift a control on hover or fade content in by moving it.
- Don't define a color outside `tokens.css`. The home map's script only repeats the light values as fallbacks.

Inactive data links are gray and unlabeled; active links are solid blue and thicker. Do not use dashed highlights
or moving dashes for data flow. Center a store's label inside its cylinder's body.

During playback, each active data lane draws a solid blue line progressively over its fine gray rail.
One arrowhead stays attached to the growing line's leading tip; the rail's endpoint marker is removed
while active. A shared progress value drives line length and tip position, following Motion's path-drawing
pattern (https://motion.dev/examples/react-motion-path), with no animation dependency. The draw runs once
per activation, over `travel` and with whatever travels the lane, and holds at its destination. Pausing, leaving
the viewport or hiding the tab freezes progress. Manual seeking and reduced motion show the complete line with one
arrow at its end.

The Coding Agents figures, Workspace Tools, Edit, Test, Fix, Command Limits and Checkpoints, draw one overview, as
Skills draws its own: the Model Client, Loop and Tools in a column, and Context, Checkpoints, the Workspace and the
Sandbox beside them, in the same places in all four, so a reader moving through the group sees the same parts each
time. A part joins them in the first lesson that uses it, so no figure names one its reader has not met: the Sandbox
in Edit, Test, Fix, the checkpoints in their own lesson. A part a later lesson does without stands faded with its
lines, and a phone leaves it out, so the panel the first frame names stands in the screen the figure opens on. Only
the two panels at the right change from lesson to
lesson: Context's newest messages, or the checkpoint's label and copy, over the Workspace's report_export.py, line by
line with its numbers, or over its list of files. A call reads as the model sends it, its tool and its arguments, and
a result as the run returns it. Their rows are `--text-xs` in `mono`, the panels as wide as the file's longest line,
so no line is cut on a desktop. On a phone the figure draws the same frames on a stage a 360px screen shows whole,
as Durable execution does, so nothing scrolls sideways: the panels stand under the overview, the one the first frame
names first, and the figure first comes into view on what it names: the Workspace's file in Workspace tools, the
task in Edit, test, fix, the call in Command limits, the checkpoint in Checkpoints. Context's rows stand from
its top, the newest last, as every panel's do; where a frame would name a file's lines and a message too far apart
for one screen, as the lines a refused edit names and its refusal, it is two frames. Their lines fold to the
panel's width at the same size. A message's role or a field's name stands over its lines; a call breaks between its fields, a line of
the file under its own start, two places in and never inside a name, its number by its first line; a tab stops
every 2 characters. A row arrives on `ok-pale`, a failure or a refusal on `danger-pale`. The lines a tool reads stand
on the code card's `accent-pale` band with its 2px `accent` edge, text an edit names that occurs twice on
`danger-pale` with a `danger` outline, the longer text that occurs once on `accent-pale` with an `accent` outline,
and the line an edit writes on `ok-pale`; of a cut output only the line Tools left in it takes the new fill.

The first stage's figures, Message History, System Prompt, Tools & Execution, The Agent Loop and Streaming, are where a
reader meets the book, so each is short, 8 to 14 frames, and they draw one overview, Skills' own: the Model Client
over the Loop, Context beside the Loop and Tools under it, with Session over Context where the history is the lesson,
AGENTS.md under it where the project's rules are, and the Model API beside the Model Client where the stream is. A
part stands in the same place in all five, so the stage reads as one picture growing. Their panels hold what the
example sends or keeps, a row for each message, its role or name beside its lines in `mono` at `text-sm`, 600 wide.
Only the lines a step adds take `ok-pale`, as AGENTS.md's two lines in the system message; a message a request leaves
out stands faded under a `danger` tag on `danger-pale`. Context holds only what the next request carries, so a reply
and the results the Loop has not added yet stand in a panel of their own under Context's, Held by the Loop, and go
up into Context together, one batch, in the frame that adds them. The Agent Loop's panel is its outline's six steps,
each lit as the Loop takes it, the last the check's way out: Add the answer, stop. Tools & Execution's definitions,
once the request is said to leave the function out, say "stays in Tools" under the function's tag. Streaming sets each `data:` line's delta (the last piece's, which is empty, with its
`finish_reason`, as one JSON object) beside what Model Client has once it is read: the text
grows and goes on to the Loop, and the call's pieces stand `faint` until `[DONE]`, when the whole call turns `ok`. On a
phone the panels stand under the overview, 328 wide, a row's role or name over its lines, folded at 33 characters, a
line it continues two places in.

Structured Output, Sessions and Branches draw their rows so too, on the same overview. In Structured Output each
answer stands in Held by the Loop, under Context's panel, until the Loop adds it, when it goes up into Context; in
Branches a message the model has sent stands dashed, and lit, until the Loop stores it, which lights the panel it
lands in. Structured Output stands parse_output where Tools stands, under the Loop, in the Loop's color without a mark,
and its panel under the overview, its rows 312 wide, the name over the lines: what the check reads and the ValueError
it raises, in `danger`, or the value it returns, and "Not called yet" until its first call; on a phone it stands
last, under Held by the Loop. There is one panel of each: Context is as tall as the rows it holds, and as the Loop adds
an answer it grows by them while the panels under it glide down as far, over `grow`, so no panel stands twice, none
jumps, and Context keeps no room for answers to come. Its
Constrained decoding figure stands before it, after the formats, 760px wide at most, the provider's way and not the
lesson's film. Sessions
stands Session's messages over Context's, as Message History does; Context's rows come only as Context loads them
from Session, so while the Loop holds the call and its result they travel the overview as pills, the call from the
Model Client into the Loop and on into Tools, the 8 back from Tools to the Loop; the Loop and Tools are each 72 tall
and name themselves at their top, so a pill rests, and opens, under the name. The error that ends a request stands under that request in Context, which empties in the frame after. Branches stands the Journal where Session stands, its sessions' heads and its
messages at the right and Context under the overview, rows 312 wide; a message no session's line reaches stands
faded under its `danger` tag.

Progress-bar lessons use the shared timeline template in `book/learn/timeline.mjs`.
Each lesson supplies its frame interval; Durable execution holds each frame for 1800ms,
while the default is 900ms. Previous/next controls move one frame and pause
playback, including across chapter boundaries. Each stage gets an equal portion of the track; frame
counts and playback timing remain independent of that spacing. The stage's small track dot sits directly
above its compact numbered label, joined by a vertical dashed guide. Do not repeat the number inside
the track dot. Pointer seeking maps back to actual frames; arrow keys move one actual frame. Guides
refit on resize. Active data paths in the diagram remain solid.

### Static lesson resources

Agent Swarm's Gantt chart keeps one scale for every slot count. A thin line under each bar marks the
one-slot schedule, a hatched band marks waiting and a dashed line marks the table's return. The hatch is a 1px
line every 4.5px in `line-strong` toward `faint`, so it reads as a texture and not a tint. A clerk's bar is the
model's pale fill; the parent's, a model loop too, is the model's blue in a deeper weight. Each row
prints its interval and outcome. On a phone the interval sits under the item's name.

The Gantt chart replays on one clock, at 600 ms a unit, so equal units take equal time: one slot's 20 units play in
twelve seconds. A cursor in `ink` crosses the shared axis, apart from the table's dashed `accent` line, with its time
on the axis over the tick it passes. Each bar is drawn as far as the cursor has reached it, a row's run fills in as
it goes (`2–`, then `2–4`), its outcome shows as its bar ends, and the table's line shows once the table is ready. A
clerk that fails is drawn as one that works until it stops, and turns to failed only then. The line under the chart
says what changed last, from the plan: who starts, who is done or fails and who takes the slot, when the parent gets
the table and when it answers. The clock holds 700 ms on the first line, on a failure, on the table and on the
answer, so each can be read. The summary and every line stand in one cell, so the page never moves as they change.
A frame moves the clock at most 100 ms, so a page that stalls picks up where it was. The replay plays once when most
of it comes on the screen, holds while it is off it or while the tab is away, and plays again from 0 when another
slot count is chosen. Its row under the parent holds every figure's Play pill, a slider that spans the run on the
chart's own axis, its thumb on the cursor, and to the right, as the run's columns are, the time it stands at in mono
(`5.4 of 9 units`) over how many slots a clerk holds then, in `muted` (`3 of 3 running`): while an item waits that
stays at every slot, since a freed slot goes to the next item at once. The slider says both too, with the line under
the chart. The slider seeks and holds. At the end, and with reduced motion, the chart stands
whole with its summary, as it does without the replay; reduced motion hides the button and keeps the slider.

Sharing a Finding opens on a still picture of steps in time (`.sf-time`): a row for each agent, its name in `ink` at
600, and a column for each step, the later further right, so what one agent does stands over what another does at the
same moment. A step is its words in a cell on `band`, a step in which an agent does nothing is left empty, and the steps
the section's sentence is about take a tint: `accent-pale` the first read of receipt 42, `warn-pale` the second, the one
to save. On a phone an agent's name stands over its steps, and the columns keep their places.

The maps of the three roads hold the lead and both workers in the same places. The selected road takes the
accent, with a cross where the finding is lost. Each road's name opens with a 10px square of its
design's color in Letta's chart below, so the maps teach the chart's key: the shared channel the violet of the
Channel it adds (`series-4`), the road through the lead slate (`series-5`), as Letta draws it in gray, the one by a
script the green of its Script (`series-3`). No state takes violet or slate, so in the swarm figures amber means only a
finding left out, and green beside a map only the Script's design or a word that says it went well. In the selected map
the finding, a chip that reads `#42`, rides the road once every 6.4 seconds, three times: the travel clerk rings in the
accent as it reads the receipt, the part that passes the finding on rings while it holds it, and the meals clerk rings
in the accent too as it takes it. Left out, the chip stops at the cross, turns to the warning's color and fades, and the
meals clerk rings in that color, the color of "read twice" under the map, as it reads the receipt again. On the shared
channel it first looks there: what it gets, `#42` struck through in a dashed ring of the warning's color, rides `read`
up to it and lands before it rings. The chip rides under the parts and turns at the road's corners; each label stands
clear of its way, at least 4px from it. At rest it stands on the road's last leg, on its way to the meals clerk, and
with the finding left out only the cross shows. Its
control stands at the end of the row that holds the checkbox. A narrow column shows only the selected map. The
alternatives share a grid cell so choosing a road or leaving the finding out moves no text below the figure.
Either choice plays every part of the picture again from its start, together.

Letta's results follow, drawn from what its post prints and draws (`swarm-results`). Each model has a panel, under its
name in `ink` at 600, and each design a bar in it. The panels share one scale, 0 to 60% by 20, with ticks in `mono` `xs` beside the plot
and lines behind the bars. A bar is the mean the post prints and stands at most 44px wide in its third of the panel.
Its three runs, read off the post's chart, stand as dots in a strip just right of it, at their values, so a reader
sees how far one run strays from the mean. The mean is printed in `mono` 6px over its own bar's top, never over a
run, so no run's dot stands under it as if it were its value: centered on the bar, or, where it is wider than the
bar, as at 1280 and narrower, ending at the bar's right edge, so the strip's dots keep 4.5px from it. The
road's name stands under the bar. A bar is a tint of its design's color, the one its map's
square shows, 40% of it in the page, so the same bar is found in each panel without reading its name. Its edge,
its 2px top at the mean and
its runs take a deeper shade of that color. On the light page the shade is 72% of the series color in `ink`, 3.6:1
or more. On the dark page it is the series color itself, 8:1. Each run is a 7px dot on a 1.5px ring of the page,
in a strip right of the bar: its first column 8px past the bar's edge and each next 9px along, a dot taking the first column where no other stands within 9px of it on the shortest plot, 140px, up to three, so no dot covers another and two runs of one value both show. A key under the measure names the bar, the mean of three runs, and the dot, one run, in `muted`,
since it names a bar and a run, not a design. The
finding says what the means show and how far the runs bear them out.
Panels stand side by side while each has 230px and stack below that. The chart draws once,
when half of it is on the screen. A bar grows from zero a `stagger` after the one before, and its runs and mean
fade in as it lands. The chart has no frame, as a still has, and every mean it draws is printed over its bar.

Give a reader the **task and its inputs** before asking them to interpret a change. Put a new term beside a
recognizable example on first use. Keep the material in reading order, visible without operating a player.

| What the reader needs | Form |
| --- | --- |
| See what someone receives | Show the message, review slip or code with its actual fields. Label the sender or recipient. |
| Compare choices or interpret a record | Give each row the same columns. Keep the inputs, units, rule and score denominator beside the values they explain. |
| Distinguish responsibilities | Place the name and its short definition on one line or row. Group related entries with spacing and a rule. |
| Follow a change | Use a shared clock for overlap, moving data for a handoff, or an event record for an individual run. |

A wrapped explanation carries **one identifiable focus** in bold, code or a labeled value. Keep the palette and
module marks from the home map. Use neutral surfaces for records and color the individual status that changed.
Keep labels and values together when columns stack. In a table, the row and column headings must still identify
the value without color. A row's tone colors the verdict, its cell's lead, in the one column its table names
(`toneColumn`, its last by default), so the same verdict has the same color in every lesson.

A lesson with resources uses them before or after playback, wherever the reader needs them. Where a lesson is
about which part holds what, its resource is a flow figure on the runtime's parts, as in the lessons from Talk to an
LLM to Skills; where it is
about what a request carries, it is requests drawn to one scale, in groups that set two ways of doing a task side by
side, with no window when the window is not the subject. Its messages are the ones its example sends, in their
roles (a notice in a paler gray than the system prompt); where the example prints no sizes, a note under the
requests says the sizes are illustrative. A diagram reserves
space for future events while keeping the actual values out of view and out of the accessibility tree. Time bars
grow only to the current instant. Show a handoff from its source to its destination, and hold the first and last
frames for reading. Pause freezes both motion and reading time. Reduced motion shows the settled state. The optional
run trace under **Go deeper** exposes the individual events and alternative conditions.

In these lessons, a short cue may direct attention while an action is in flight. Show the result caption when its
evidence can be seen, and count its reading time from that point. A sentence's reading time is one rule for every
stepped figure, `readingMs` in `text.mjs`: 700ms to find the sentence and look back at the picture, then 270ms a word,
some 220 words or 370 Chinese characters a minute, a beginner's pace. Agent Swarm's schedule keeps a clock of its own,
since its bars are drawn to scale. Every flow figure keeps a step, once its motion ends, that long, then the time to
look over what it changes: `lookMs`, 250ms and 100ms a word, for each thing it brings into view, as the rows a panel
gains, and 250ms for each it marks where it stands, as the lines a check marks, up to 5s in all (flow.mjs `flowHolds`),
and never less than its `frameMs` from its start. A thing that only loses its mark adds no time; a step with more to see
than its rows, as a `data:` line of Streaming the reader checks against the sentence, may stay longer (`lingerMs`).
Structured Output's token-by-token figure, which is not a flow figure, keeps the same reading time after each step's
motion where its own fixed pace is shorter (`frameDuration`). A step that shows a run that did not happen says so in its
sentence ("If nothing were hidden, …") and is tagged "What if" in the warning's colors, after its last word as a
`Problem` tag stands, the lines it would read in the
warning's pale, so it never reads as a cheat that worked. Every frame of a flow figure has a sentence of its
own, so a step never shows the picture moving under the words of the step before (`tests/book_flow_captions.test.mjs`). Keep a finished comparison on screen while the
second case runs. On a shared time axis, equal units take equal time to play. When a new item changes a count or
subtotal, show the updated value as that item lands.

**Motion of a figure.** Every lesson diagram and every flow figure moves through `figure-motion.mjs`, with one set
of tokens, so the book has one motion and not two: a lesson diagram plans its frames in `lesson-diagram-motion.mjs`
and a flow figure in `flow-motion.mjs`, and both play them with the same runner. A stylesheet that moves something
itself reads the same tokens as `--motion-*` in `tokens.css`.

A picture that moves by itself, with no Play to stop it (Talk to an LLM's round trip, Streaming's pieces), moves only while it is on the screen, holding where it is while it is off it, and after three
of its cycles there rests as it stands without motion; choosing what it shows plays it again. A round control in its
card's top right corner, with the transport's pause and play icons, pauses it where it stands and plays it on, or
plays it again once it rests, so nothing moves for longer than a reader can stop it (WCAG 2.2.2); a picture with a
control in it is a group, not an image, so its controls stay in reach.

| Token | Value | Used for |
| --- | --- | --- |
| `fade` | 200ms, `ease-out` | Something that appears fades in in the room kept for it; something that leaves fades out where it stood, as it looked; something that takes the place of what leaves, keeping some of its words where they stand or within 8px, fades in over it, which stays whole until then and only then fades out, so the words they share never blink and the place is never empty, those a few pixels away gliding to where they now stand, its other words fading out just before the new ones show, or, where both change at once, over the first half, the new over the second, as a thing that leaves and one that appears over it at once keeping none of its words fade apart; a changed look recolors; a flow figure's thing whose words change or move keeps its old look under the new one, every word kept at full ink, while the words it does not keep fade out over the first half and the new look in over the second; changed words, a count, a metric, a tag or a sentence cross-fade, the old words laid over the new where they stood. A lesson diagram's status, whose words stand on one spot, fades apart: the old words out over the first half, the new in over the second, so two words never share it. |
| `unit` | 35% of the figure's `frameMs` per unit, linear | The clock: the cursor travels from one frame's time to the next, and a bar grows from where the cursor meets it, so its edge is the cursor. Equal units take equal time. |
| `travel` | 560ms, `cubic-bezier(0.32, 0, 0.22, 1)` | A glide of the page or of a figure's view to what a frame changes. |
| `flight` | 812ms to 1232ms by distance (`travelFor`), `cubic-bezier(0.42, 0, 0.58, 1)` | A transfer: the pill opens whole from its middle out over its source, at the spot nearest the cell's middle where it covers no other cell's words, so no words show through it and it mixes with none; travels by a way clear of the words on screen; and fades out beside its target's words, at the target's edge that faces where it comes from, never over them; it opens where it stands and fades where it lands, moving only between 14% of its time and the landing, so it keeps the room each spot was chosen for; its clip takes the pill's own 6px corners, so its 1px ring stands whole round them and its shadow shows; where it opens and where it lands it stands 6px off the words beside it, its source's own included, where any spot near the cell leaves that much, so it never reads as one phrase with them, and where none does it stands off its side whose way is clear; a status pill counts as words, so it never covers one and keeps 2px off its fill, 6px as it lands where a spot leaves that; it rests off the frame's other pills while they open and land, as off words, so two never stand over each other when columns run one command at once; over its source it covers each of the source's own lines whole or keeps 2px off it, so no word shows cut at its end; it never rests across a hairline, a divider or a bar's edge where another spot near the cell stands off them, since a pill on a line reads as riding the seam; a pill that brings a schedule's bar its status lands on the slot where that status then shows, over the slot's middle by whatever way leads there, inside the bar and 2px off its name, never across its bottom edge, where the clock runs, and the old status fades as the pill comes to rest over it, so none of it shows cut beside the pill on its way; a bar wider than the view shows that status clear of the left fade; between two rows one over the other it goes straight across, and opens and lands just inside each row that has the room, never on the seam between two that touch; a way shorter than 40px cannot be followed as travel and would read as a blink, so there the pill opens where it lands, stands whole and fades, in the same time, its source beside it saying where it came from (a flow figure's thing shown before and after still slides the few pixels to where it stands, since it is the same thing seen in both); where the scene scrolls inside its card, as on a phone, it opens and lands in what shows of it, inside the fades at its edges, whether the view stands still or glides, where the view stands as it opens and as it lands: once a glide as the frame begins is over, at the stop a step goes to, or with the view as it goes on with the pill; a cell wider than the view holds it in the part that shows, and where that part is too narrow to hold it the view glides first to the cell's nearer end, as a schedule's does to the bar a pill lands on; it stands off the words that stand still on the screen as the scene scrolls under them, a lane's name and a bar's words pinned at the left fade; what it carries appears there once it has gone, so its words and the new ones never show together, and so does any other change it causes (`then`), as the parent's wait ending with the table it waited for; a flow figure's thing that was not shown opens the same way where it sets off; a flow figure's thing travels from where it stood to where it stands, and a line a step starts to use draws with it; a line's name that a flow figure's thing passes over and then leaves, as Hooks' request card leaves "request" as it stops at Model Client, fades out as the thing reaches it and back once it has passed, so the name is never seen cut at the thing's edge a few letters at a time; so does one the frame draws with its line, as Sessions' "response", a part's name a thing crosses, one a thing opens over, from when its opening middle reaches it, and one a row gliding to its new place crosses; and a phone's page shows the part a thing sets off from with it as it sets off, as far down as its name, where the part is as short as a node. Every trip of a frame takes one time, set by its longest, at least 1.45 times `travel` and at most 2.2 times, so none flashes by; the even curve never darts across the middle. On its way a message stands over everything it passes, on its own ground with a soft shadow that rises as it sets off and settles as it lands, so its words never mix with those it passes; a lesson diagram's pill is `accent-ink` on `surface` inside a 1px `accent` ring, as a flow figure's is, so it reads on a bar of the accent's pale fill as on the card. A lesson diagram's pill takes 1.45 times `travel`, half again by a lane. Things leaving one place together set off 120ms (`stagger`) apart. |
| `grow` | 480ms, `cubic-bezier(0.16, 1, 0.3, 1)` | A seek: the cursor, the bars and a flow figure's things glide to the frame reached, and a measure (a plan's coverage, a request's segments, a score) fills. |

Within a frame, cause comes before effect: the clock runs first, since a transfer happens at the frame's time; a
source shows its change, then its pill leaves; the target changes when the pill lands; a cell named in the frame's
`then` changes once every pill has landed. A bar the clock reaches starts as the cursor reaches it, and one that
ends in the frame changes as it ends. The sentence waits until all of that has moved, saying meanwhile the frame's
cue, if it has one, or still the last frame's sentence. Play, the next-frame button and a step of one frame by the
slider or the arrow keys play a frame this way, its sentence included; a seek backwards or across frames settles
everything at once, its sentence too, with no pill, since the moves between are not the last frame's. A seek that
interrupts a motion starts from where the cursor and the bars stand, so nothing jumps. Nothing in a diagram changes
`display` or size while it moves: rows keep their room unseen, and a placeholder such as "Empty" gives way as the
first row arrives, gone before the row shows: where the row would come sooner, the frame waits a `fade` for it, and
the sentence with it. In a figure that grows, a tree of versions, the line to a new version draws from its
parent over `grow`, and the version fades in as the line's tip reaches it; on a phone, where such a figure scrolls
inside its card, it scrolls to the version a frame shows anew.

A step is read as one cause and its effects, so at most one pill travels in it: calls made together are one pill,
and a call that only makes something appear sends none; it shows on its caller, and what it makes fades in where it
stands, each a `stagger` after the one before (a frame's `cascade`). Where a figure's places stand in columns,
a pill goes by right angles: from over its cell into the gap between rows, or from beside it where
leaving it over its own words would cross another's, along the gaps and the column's empty edge, turning only where
the way is clear, never over another column's rows; where its own column leaves no clear way it may lean into the
empty edge of the next, by no more than half its width. It crosses a row's words only where no way is clear, however
long the way round, and then at the row's end, where it hides least of them, against whatever stands there, or over
a short line whole, never through the middle of a line whose ends would show beside it, and
rather than a line's start, which leaves its words running on after the pill, a line's end. It lands
just inside the row it reaches, as a straight trip does, or inside the row round a target too short to hold it,
and on the row's edge only where no spot inside stands 6px off the words;
the words in that row are those still there as it comes in, so a reply that has faded stands in nobody's way. A trip
by the lane takes half again the `travel`, so its speed stays near a straight trip's. A straight trip also goes by a
way clear of the words on screen where its source and its target leave one; where they leave none it goes by right
angles round the words, by a gap between panels if it must, where that crosses none or far fewer, counting a line
whose words would run on after it as it counts them by right angles. In a one-column layout, as Programmatic Tools'
Context on a phone, where no way between the rows is wide enough, it goes by the rows' right ends, covering a short
line whole and hiding the end of a long one, and never up the middle of the column, with a row's role on its left and
the rest of its words on its right.

A flow figure moves the same way. A thing that changes place travels, except one that only moves up or down inside
the part it stands in, as Compaction's Context rows making room for the summary, which glides there over `grow` as
what lands in that part lands, on no ground of its own; a thing a frame put out of sight at a place
of its own comes out of there, opening whole from its middle out on its own ground as it sets off, so the words it
stands over never show through it, and one taken out of sight somewhere else travels there as far as the edge of the
part it goes into, where the line meets it, and fades there as it arrives, so it never stands over the part's name,
except at a stage's first frame, which lets go of what the stage before left where it stands. A
thing that appears fades in where it will stand, and one that leaves fades out where it stood; where the thing that
appears holds words of the one that leaves where they stand, as Skills' listed system prompt holds the prompt's
line, or within 8px of it, as Commands' call row drawn 2.5px lower than the row it replaces, the old one stays under
it until it has faded in: the words kept stand at full ink, those a few pixels away gliding there, the others go
first, and no line shows twice, so a word kept never fades; where what appears over it at once keeps none of its
words, as Agent Teams' "completed" over "running", the old goes over the first half of the new one's fade and the
new comes in over the second, so two words never share the spot. Where the thing that appears holds all the words
of the one that leaves, laid out the same, farther than 8px off, the old one glides there over `grow` and gives way
to the new as it arrives, so nothing blinks. A thing whose look
changes recolors; where its words change or move, as a secret masked or a mark added, a ghost of its old self stands
under the new look and keeps at full ink every word the new look keeps, those a few pixels away gliding there,
while its other words fade out over the first half of a `fade`; the new look fades in over the second half, and the
ghost goes once it is in, so Self-edit's "Taxi 23.50" never dims while its dash gives way to the sum, and the dash
and the sum never share their spot; a part of a thing whose words go as another's come there fades the same way
apart. Cause comes before effect here too: a part that sends shows its change first, and what it
sends sets off a `fade` later; a part changes as what travels lands in it, as a gate lights when the call reaches
it; a thing sets off with the line it rides as that line starts to draw, as Sessions' add(5, 3) comes back along
the reply once the request has reached Model Client, and one that rides none once what lands in the part it leaves,
or in the part its panel magnifies, has landed there, as Capabilities' two writes leave the process once the script
has reached it, so a pill never runs ahead of its line;
a thing that travels takes its new look as it lands; a thing where something lands appears, changes or gives way
as it arrives, in a lesson diagram once the pill has faded; a thing on a line a step starts to use appears as the line's tip reaches it; a row in a detail panel
appears as the line into the part the panel magnifies lands there, a line that turns a corner drawing as a straight
one does; and a metric changes as the last thing lands. The sentence says what is happening now, so as its frame begins the old one fades out, then the new one in, and two never share the line. A frame lasts
its interval, and never ends before its motion has. Previous, a seek and a place's tab settle at once: what changed
place glides there over `grow`, everything else fades, nothing travels and no line draws. Pause, leaving the
viewport and hiding the tab hold the motion where it stands, and Play goes on from there. The stylesheet moves only what grows in place, on the tokens: a request's segments, a score, a
band of the label Permissions adds to a page, opening over the page's lines, and the rules between rows. Reduced
motion shows each frame settled.

Context and Session records draw subtle 1px dividers centered exactly in the gaps between occupied
message rows, matching the message width. Draw dividers in the same stage coordinate system as the
messages, outside the panel's border box, and center the stroke itself so scaled border rounding cannot
change the clearance above and below. New entries settle before their
green fill appears. The following settled frame clears that fill over `fade`; only then do neighboring
dividers fade in together over `fade`. Retain divider nodes across frames so repainting does not restart
their appearance. Copies at the source are not highlighted as new arrivals; only the destination is.
Pending source messages and duplicate copies at the same row create no extra dividers. Empty future
rows remain unruled. Reduced motion shows these states without transitions.
