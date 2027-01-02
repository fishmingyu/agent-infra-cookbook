import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { eased, GLIDE_FROM, glideFor, MOTION, panAlong } from "../book/learn/figure-motion.mjs";
import { flowFocusAt, flowMarkup, flowMotionPlan, flowState, flowTimeline } from "../book/learn/flow.mjs";
import { deferPlan, flowOpening, flowRows, followLeft, followPath, pagePath, sourceOf } from "../book/learn/flow-motion.mjs";
import { moreOf } from "../book/learn/edges.mjs";
import { films } from "../book/learn/films.mjs";
import { leadSections, map } from "../book/learn/lead-ins.mjs";
import {
  cellsFocus, clockFocus, endsOf, leastUnit, lessonDiagramMarkup, lessonDiagramState,
} from "../book/learn/lesson-diagrams.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { everySetting, namedInBar, unnamedInBar } from "../book/learn/player.mjs";
import { emphasis } from "../book/learn/text.mjs";
import { LEAST_ZOOM, PHONE_QUERY, rowsFocus, stageZoom, windowZoom } from "../book/learn/timeline.mjs";

const read = (name) => readFileSync(new URL(`../book/learn/${name}`, import.meta.url), "utf8");
const course = JSON.parse(read("curriculum.json"));
// The rules a stylesheet sets for one selector, where a rule starts with it, inside whatever block holds them.
const rule = (css, selector) =>
  css.match(new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
// The text of the first `@media` or `@container` block whose condition is `condition` and that holds `marker`.
const block = (css, condition, marker) => {
  for (let at = css.indexOf(condition); at >= 0; at = css.indexOf(condition, at + 1)) {
    let depth = 0, end = css.indexOf("{", at);
    for (let i = end; i < css.length; i++) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}" && --depth === 0) { end = i; break; }
    }
    const body = css.slice(at, end);
    if (body.includes(marker)) return body;
  }
  return "";
};

test("a flow figure's stage scales to its card until its words would stand under 11px, then scrolls inside it", () => {
  assert.equal(PHONE_QUERY, "(max-width: 600px)");
  // A stage's smallest words are set at 13px (--text-xs): above a phone it stops shrinking where they stand at 11px.
  assert.match(read("tokens.css"), /--text-xs: 13px;/);
  assert.equal(LEAST_ZOOM, 11 / 13);
  assert.equal(stageZoom(900, 1040, false), 900 / 1040);
  assert.equal(stageZoom(1200, 1040, false), 1);
  // At 1100px a 1040-wide stage has some 755 of room, which would set its pills and records at 9.4px (ML2-16): it
  // stops at the least zoom and scrolls inside its card, its text at 11px.
  for (const room of [755, 655, 420]) {
    assert.equal(stageZoom(room, 1040, false), LEAST_ZOOM);
    assert.ok(13 * stageZoom(room, 1040, false) >= 11 - 1e-9);
  }
  // On a phone it stops at 0.8; a lesson diagram keeps its size there, and above a phone scales with no least zoom,
  // as a schedule keeps its lanes' names beside its axis.
  assert.equal(stageZoom(306, 1040, true), 0.8);
  assert.equal(stageZoom(306, 880, true, 1, 0), 1);
  assert.equal(stageZoom(770, 1040, false, 1, 0), 770 / 1040);
  // Both kinds of figure take their zoom from the one rule; a flow figure's stage says its zoom to its stylesheet.
  const flow = read("flow.mjs");
  assert.match(flow, /const width = stageZoom\(room, scene\.size\[0\], phone\)/);
  assert.match(flow, /drawing\.style\.setProperty\("--stage-zoom", zoom\);/);
  assert.match(read("lesson-diagrams.mjs"), /const zoom = stageZoom\(scroller\.clientWidth, least, phone\.matches, 1, 0\);/);
  // The design states the rule.
  assert.match(read("../../DESIGN.md").replace(/\s+/g, " "),
    /A flow figure stops shrinking where its smallest words, set at 13px, would stand under 11px on the screen/);
});

test("a flow figure shrinks until the whole of it shows in one window, and never under its least size", () => {
  // A stage 600 tall whose figure passes the window's room by 60 is drawn at nine tenths, and one that fits keeps its size.
  assert.equal(windowZoom(1, 600, 60), 0.9);
  assert.equal(windowZoom(1, 600, 0), 1);
  assert.equal(windowZoom(0.95, 600, -40), 0.95);
  // One that would not fit even at its least size keeps the size its card gave it: its foot is held instead (holdFoot).
  assert.equal(windowZoom(0.95, 600, 200), 0.95);
  assert.ok(Math.abs(windowZoom(1, 650, 99) - LEAST_ZOOM) < 0.01);
  // A phone's figure scrolls with its foot held, so the window does not shrink it there; a window that changes its
  // height measures again.
  const flow = read("flow.mjs");
  assert.match(flow, /drawing\.style\.zoom = phone \? width : windowZoom\(width, tall, /);
  assert.match(flow, /addEventListener\("resize", refit/);
});

test("a schedule on a phone keeps a least width for each unit of time, scrolls, and cuts no name", () => {
  // The unit is as wide as the bar that needs most room for each of its units, and as the times on the axis need.
  assert.equal(leastUnit([{ content: 90, span: 2 }, { content: 40, span: 1 }], []), 45);
  assert.equal(leastUnit([{ content: 30, span: 1 }], [{ at: 0, before: 0, after: 40 }, { at: 1, before: 20, after: 20 }]), 68);
  assert.equal(leastUnit([], [{ at: 0, before: 0, after: 40 }, { at: 1, before: 0, after: 0 }, { at: 2, before: 20, after: 20 }]), 34);
  const css = read("lesson-diagrams.css");
  const phone = block(css, "@container (max-width: 560px)", "--schedule-unit");
  assert.match(phone,
    /min-width: calc\(var\(--columns, 1\) \* var\(--schedule-unit, 0px\) \+ 2 \* var\(--scene-padding\)\)/);
  // The scene alone reads its unit, so the unit is not inherited, and measuring it restyles no node in the scene.
  assert.match(css, /@property --schedule-unit \{ syntax: "\*"; inherits: false; \}/);
  // A lane's name stays 12px in from the card's edge while the axis scrolls under it, its surface reaching to the
  // edge, so it never sits flush on it ("Slot 1", "Time (illustrative)", ML6-04).
  assert.match(phone, /\.diagram-schedule \.schedule-group > \.diagram-name \{\n {4}position: sticky; left: 12px; z-index: 3;[^}]*box-shadow: -12px 0 var\(--surface\);/);
  // Once the axis has scrolled, a bar or a time passing under the left edge fades out over 24px under the names, so
  // no word shows cut there ("or the table", "UR", "ered", "n 3"); at rest nothing fades. A bar wider than the view
  // keeps its words clear of the fade.
  assert.match(phone, /\.diagram-schedule :is\(\.diagram-ticks, \.diagram-lane-bars\)::before \{\n {4}content: ""; position: sticky; left: 0; z-index: 2; display: block; width: 24px;[^}]*grid-column: 1 \/ -1;[^}]*visibility: hidden; background: linear-gradient\(to right, var\(--surface\), transparent\);/);
  assert.match(phone, /\.lesson-diagram-scroll\[data-more~="left"\] \.diagram-schedule :is\(\.diagram-ticks, \.diagram-lane-bars\)::before \{\n {4}visibility: visible;/);
  assert.match(phone, /\.schedule-bar\.is-wide > :is\(\.diagram-name, \.diagram-status\) \{ left: 28px; \}/);
  // Nothing on the axis or in a bar is hidden to make room: no time and no status is left out on a phone.
  for (const body of [phone, block(css, "@container (max-width: 560px)", "retries")])
    assert.ok(!/data-diagram-tick[^{]*\{[^}]*visibility: hidden|diagram-status \{ visibility: hidden/.test(body), body);
});

test("a still picture's rows wrap their words, its columns stack on a phone, and a wide block of parts turns", () => {
  const css = read("lead-ins.css");
  // A row's text wraps; it is never cut to an ellipsis. Every row's chip column is one width.
  assert.ok(!/text-overflow: ellipsis/.test(rule(css, ".sf-row > span:nth-child(2)")));
  assert.match(rule(css, ".sf-row .player-chip, .sf-name"), /flex: 0 0 84px/);
  // Columns and pictures set against each other stand one under another on a phone, the arrow between them.
  const phone = block(css, "@media (max-width: 600px)", ".sf-compare.has-tree >");
  assert.match(phone, /\.sf-columns, \.sf-columns\.is-two \{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(phone, /\.sf-compare, \.sf-compare\.is-right-wide, \.sf-compare\.has-tree \{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(phone, /\.sf-compare > \.sf-arrow svg \{[^}]*transform: rotate\(90deg\)/);
  // A block of parts wider than it is tall is also drawn turned, with the same parts and the same names.
  const parts = [[0, 0, "<span>A</span>"], [1, 0, "<span>B</span>"], [2, 0, "<span>C</span>"], [2, 1, "<span>D</span>"]];
  const wide = map(parts, [{ from: [0, 0], to: [1, 0], there: "ask", back: "answer" }, { from: [2, 0], to: [2, 1], there: "save" }]);
  assert.ok(wide.includes('class="sf-map can-turn"') && /--w:620px;--h:144px;--tw:384px;--th:244px/.test(wide));
  const names = (form) => [...wide.matchAll(new RegExp(`<small class="is-${form}"[^>]*>([^<]+)</small>`, "g"))].map((m) => m[1]);
  assert.deepEqual(names("tall").sort(), names("wide").sort());
  assert.ok(!map([[0, 0, "A"], [0, 1, "B"]], []).includes("can-turn"), "a block taller than it is wide stays as it is");
  // A link to another row and column goes down, then across; with a part in that corner, across, then down into the
  // top of the part it reaches, so it never runs under a part.
  const free = map([[0, 0, "A"], [1, 1, "S"]], [{ from: [0, 0], to: [1, 1], there: "save" }]);
  assert.match(free, /<path d="M74 50V122H/);
  const blocked = map([[0, 0, "A"], [0, 1, "C"], [1, 1, "S"]], [{ from: [0, 0], to: [1, 1], there: "save" }]);
  assert.match(blocked, /<path d="M154 22H310V94/);
  // Every picture of parts the lessons draw is, turned, at most 400 wide, so a phone's column scales it (fitStills)
  // by no less than about 0.85 and its words stay readable.
  for (const lesson of [course.introduction, ...course.lessons]) for (const section of leadSections(lesson.id)) {
    for (const [, w, tw] of String(section.figure ?? "").matchAll(/class="sf-map[^"]*" style="--w:(\d+)px;--h:\d+px(?:;--tw:(\d+)px)?/g))
      assert.ok(Number(tw ?? w) <= 400, `${lesson.id}: a block of ${tw ?? w}px`);
  }
});

test("a table of three or more columns stacks on a phone, each value under its column's name", () => {
  for (const lesson of course.lessons) for (const item of (lesson.resources ?? []).flatMap((b) => b.blocks ?? [b])) {
    if (item.kind !== "comparison") continue;
    const markup = lessonResourcesMarkup({ ...lesson, resources: [item] }, item.place);
    const table = markup.slice(markup.indexOf("<table"), markup.indexOf("</table>"));
    assert.equal(table.includes("is-stacking"), item.columns.length >= 3, `${lesson.id}: ${item.title}`);
    if (item.columns.length < 3) continue;
    // Every value carries the name of its column, so it is labeled when the columns stack.
    const body = table.slice(table.indexOf("<tbody>"), table.indexOf("</tbody>"));
    const labels = [...body.matchAll(/<td data-label="([^"]*)"/g)].map((m) => m[1]);
    assert.equal(labels.length, item.rows.length * (item.columns.length - 1), `${lesson.id}: ${item.title}`);
    assert.deepEqual([...new Set(labels)], item.columns.slice(1).map((c) => c.replace(/\*\*/g, "").replace(/’/g, "’")),
      `${lesson.id}: ${item.title}`);
  }
  const css = block(read("lead-ins.css"), "@media (max-width: 600px)", ".sf-table.is-stacking");
  assert.match(css, /\.sf-table\.is-stacking :is\(th, td\)\[data-label\]::before \{\n\s+content: attr\(data-label\)/);
  assert.match(css, /\.sf-table\.is-stacking thead \{[^}]*clip-path: inset\(50%\)/);
  // On a phone a request's name stands over its bar, so the bars' key starts at the column's edge, as they do.
  const bars = block(read("lead-ins.css"), "@media (max-width: 600px)", ".sf-bar-row");
  assert.match(bars, /grid-template-areas: "label note" "bar bar"/);
  assert.match(bars, /\.sf-legend \{ padding-left: 0; \}/);
  // The first column's name stands on a line of its own over the row's name, never run into it ("Claim An agent").
  const rowName = css.match(/\.sf-table\.is-stacking :is\(th, td\)\[data-label\]::before \{([^}]*)\}/)[1];
  assert.match(rowName, /content: attr\(data-label\);/);
  assert.match(rowName, /display: block/);
});

test("a specimen's code wraps on a phone, so what changes at a line's end stays in view, and JSON breaks between fields", () => {
  const css = block(read("lesson-resources.css"), "@media (max-width: 600px)", ".resource-part pre");
  assert.match(css, /\.resource-part pre \{ white-space: pre-wrap; overflow-wrap: break-word; \}/);
  // A diff may change the end of a long line; on a phone that line wraps, and its end stays in view. The chapter on
  // evolving programs holds such a diff, and no page does, so this one is the chapter's.
  const diff = lessonResourcesMarkup({ resources: [{ kind: "specimen", title: "One change", parts: [{ label: "The diff",
    code: "<<<<<<< SEARCH\n    return 0\n=======\n    return size - room\n>>>>>>> REPLACE", language: "python" }] }] });
  assert.match(diff, /<pre><code>[\s\S]*<\/span> size - room<\/span>[\s\S]*<\/code><\/pre>/);
  const lesson = (id) => course.lessons.find((item) => item.id === id);
  // Held-Out Tasks' log is compact JSON, with no space to wrap at: each comma between fields is a place to break.
  const optimize = lessonResourcesMarkup(lesson("optimize"));
  const lineage = optimize.match(/<pre><code>([\s\S]*?)<\/code><\/pre>/)[1];
  assert.ok(lineage.includes("accepted"), lineage);
  assert.ok(!/,(?!<wbr>)(?![^<]*>)/.test(lineage), "every comma outside a tag is followed by a break");
  // Each line is a block of its own that wraps under its start (hangingLines).
  assert.match(lineage, /^<span class="code-hang" style="--hang:0">/);
  assert.equal(lineage.replace(/<\/span>(?=<span class="code-hang")/g, "\n").replace(/<[^>]+>/g, "").replace(/&quot;/g, "\""),
    lesson("optimize").resources.flatMap((item) => item.parts ?? []).find((part) => part.code?.includes("accepted")).code);
});

test("a bar's legend names each narrow part whole, wrapping to more lines, and a setting's options wrap", () => {
  const bar = { capacity: 100 };
  const parts = [{ label: "system", size: 40 }, { label: "Hello, Ada.", size: 5 }, { label: "Hello, Ada.", size: 5 }];
  // At 400px the system part holds its name; the short message does not, and is named once under the bar.
  assert.ok(namedInBar(parts[0], bar, 400) && !namedInBar(parts[1], bar, 400));
  assert.deepEqual(unnamedInBar(parts, bar, 400).map((p) => p.label), ["Hello, Ada."]);
  assert.deepEqual(unnamedInBar(parts, bar, 100).map((p) => p.label), ["system", "Hello, Ada."]);
  const css = read("player.css");
  assert.match(rule(css, ".player-legend"), /flex-wrap: wrap/);
  // The legend keeps one height through the run, and through every setting: the player reserves the most lines any
  // event of any run its settings play gives it, so changing a setting moves nothing (R5-09).
  const player = read("player.mjs");
  assert.match(player, /function reserveLegends\(el, spec, runs\)/);
  assert.match(player, /const runs = everySetting\(spec\)\.map\(\(settings\) => events\(id, settings\)\);/);
  assert.equal((player.match(/reserveLegends\(el, spec, runs\);/g) ?? []).length, 3);
  const history = films.messages;
  assert.deepEqual(everySetting(history).map((settings) => settings[history.controls[0].key]),
    history.controls[0].options.map((option) => option.value));
  assert.deepEqual(everySetting({ controls: [], defaults: { a: 1 } }), [{ a: 1 }]);
  // A name longer than the whole line, as "I don't know your name." under a phone's Message history, wraps at its
  // spaces under its own start beside its swatch, and is never cut.
  assert.match(rule(css, ".player-legend span"), /align-items: flex-start;\s*gap: 5px;\s*max-width: 100%;/);
  assert.doesNotMatch(rule(css, ".player-legend span"), /nowrap/);
  assert.match(rule(css, ".player-swatch"), /flex: none;/);
  // On a phone a setting's options wrap and each stands whole; none scrolls out of sight.
  const phone = block(css, "@media (max-width: 720px)", ".player-segmented");
  assert.match(phone, /\.player-head \.player-segmented \{[^}]*flex-wrap: wrap/);
  assert.ok(!/overflow-x: auto/.test(rule(phone, ".player-head .player-segmented")));
});

test("a player's panel and log keep their height, and where one still holds more, it scrolls and fades that edge", () => {
  const css = read("player.css");
  // Under 1024px the panel keeps a fixed height, so the transport under it never moves: room for the note, the key
  // point and some lines of code, whose own box scrolls to the line that ran.
  const stacked = block(css, "@media (max-width: 1023px)", ".player-panel");
  assert.match(stacked, /\.player-panel \{\s*height: 420px;/);
  assert.match(stacked, /\.player\[data-run-trace\] \.player-panel \{\s*height: 480px;/);
  assert.match(rule(css, ".player-panel"), /overflow-y: auto;/);
  // The edge past which there is more fades, as a figure's does inside its card: the panel's, and the log's, so a
  // row it has scrolled past is never cut through its text. A keyboard's ring round the log is drawn whole.
  const fade = (more) => rule(css, `.player-panel[data-more="${more}"],\n.player-log[data-more="${more}"]`);
  assert.match(fade("below"), /mask-image: linear-gradient\(to bottom, black calc\(100% - 32px\), transparent\);/);
  assert.match(fade("above"), /mask-image: linear-gradient\(to top,/);
  assert.match(fade("above below"), /mask-image: linear-gradient\(to bottom, transparent, black 32px,/);
  assert.match(rule(css, ".player-log:focus-visible"), /outline: 2px solid var\(--accent\);/);
  assert.ok(css.lastIndexOf(".player-log:focus-visible {\n  mask-image: none;\n}") > css.indexOf('.player-log[data-more="above below"]'));
  const player = read("player.mjs");
  assert.match(player, /for \(const box of \[panel, log, el\.querySelector\("\.player-code pre"\)\]\.filter\(Boolean\)\) markEdges\(box\);/);
  assert.equal(moreOf({ start: 0, size: 100, whole: 300 }), "below");
  assert.equal(moreOf({ start: 40, size: 100, whole: 300 }), "above below");
  assert.equal(moreOf({ start: 200, size: 100, whole: 300 }), "above");
  assert.equal(moreOf({ start: 0, size: 100, whole: 100 }), "");
  assert.equal(moreOf({ start: 12, size: 100, whole: 300 }, "x"), "left right");
  assert.match(player, /panel\.addEventListener\("scroll", edges, \{ passive: true \}\);\n\s+log\.addEventListener\("scroll", edges, \{ passive: true \}\);/);
  assert.match(player, /el\.dataset\.playing = String\(Boolean\(player\.playing\)\);\n[^]*?\n\s+edges\(\);\n\s+return follow && current \? followEvent\(current, logBy\) : 0;\n\s+\}/);
});

test("code in a lesson's words is set alike everywhere: in its notes, its resources and its lead-ins", () => {
  // The mono face a step smaller, in ink, on the muted tint, which keeps on with a line it wraps onto.
  const inline = new RegExp(["font: 400 var\\(--text-xs\\) \\/ 1 var\\(--mono\\);", "color: var\\(--ink\\);",
    "padding: 1px 4px; border-radius: calc\\(var\\(--radius-sm\\) \\/ 2\\); background: var\\(--stage\\);",
    "-webkit-box-decoration-break: clone; box-decoration-break: clone;"].join("\\s*"));
  assert.match(read("styles.css"), new RegExp(`\\.keep-idea code,\\n\\.takeaway-points code,\\n\\.keep-notes code \\{\\s*${inline.source}`));
  assert.match(rule(read("lesson-resources.css"),
    ":is(.resource-terms, .resource-table, .resource-part p, .resource-note, .resource-context > p) code"), inline);
  assert.match(rule(read("lead-ins.css"), ".lead-text code, .lead-note code, .sf-table code"), inline);
  // Repeated Trials' lost connection, a note under its idea, names the trial's result as the record writes it, in code,
  // which these rules set.
  const lesson = (id) => course.lessons.find((item) => item.id === id);
  const lost = lesson("eval").concepts.find((item) => item.title === "A lost connection");
  assert.match(emphasis(lost.text), /Its result is <code>error<\/code>/);
});

test("a system outside the runtime is sunken in light and a step over the card in dark", () => {
  const scenes = read("scenes.css");
  const cut = scenes.indexOf(':root[data-theme="dark"]');
  assert.match(scenes.slice(0, cut), /--fig-outside-fill: var\(--sunken\);/);
  assert.match(scenes.slice(cut), /--fig-outside-fill: var\(--stage\);/);
  // The dark stage fill stands over the dark surface, where the sunken fill would stand under it.
  const tokens = read("tokens.css");
  const dark = tokens.slice(tokens.indexOf(':root[data-theme="dark"]'));
  const hex = (name) => dark.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))[1];
  const light = (value) => [1, 3, 5].reduce((sum, i) => sum + parseInt(value.slice(i, i + 2), 16), 0);
  assert.ok(light(hex("stage")) > light(hex("surface")) && light(hex("sunken")) < light(hex("surface")));
  // Every outside part, in a flow figure and in a still picture, takes that fill.
  for (const [file, selector] of [["tools-walkthrough.css", ".flow-part.is-outside"], ["lead-ins.css", ".sf-part.is-outside"],
    ["tools-walkthrough.css", ".flow-part.is-filesystem"]])
    assert.match(rule(read(file), selector), /background: var\(--fig-outside-fill\)/, selector);
});

test("a wait reads as the card's own ground in both themes, and a lesson diagram's pill stands clear of an accent bar", () => {
  // A bar where nothing works takes the shades of a system outside the runtime: sunken in light, a step over the card
  // in dark, where the sunken fill read as a hole (R5UI-6).
  const scenes = read("scenes.css");
  const cut = scenes.indexOf(':root[data-theme="dark"]');
  assert.match(scenes.slice(0, cut), /--fig-wait-fill: var\(--sunken\);/);
  assert.match(scenes.slice(cut), /--fig-wait-fill: var\(--stage\);/);
  const diagrams = read("lesson-diagrams.css");
  for (const selector of ['.schedule-bar[data-cell="parent-wait"]'])
    assert.match(rule(diagrams, selector), /var\(--fig-wait-fill\)/, selector);
  assert.doesNotMatch(diagrams, /--bar-fill: var\(--sunken\)/);
  // A pill in flight is the card's surface in a 1px accent ring, so it never melts into a bar of the accent's pale fill
  // it crosses or lands on (R5UI-4).
  const pill = rule(diagrams, ".diagram-transfer");
  assert.match(pill, /border: 1px solid var\(--accent\);/);
  assert.match(pill, /background: var\(--surface\);/);
  assert.match(pill, /padding: 3px 6px;/);
});

test("every figure's transport is the book's buttons: 40px high, Play set at 600", () => {
  // DESIGN.md: every figure's controls are one bar with buttons 40px high, and a button is 600 (R6UI-9).
  const stage = read("stage.css");
  assert.match(rule(stage, '.flow-transport :is([data-tw="frame-back"], [data-tw="frame-next"])'), /width: 40px; height: 40px;/);
  assert.match(rule(stage, '.flow-transport [data-tw="play"]'), /height: 40px;[^}]*font: 600 var\(--text-sm\) \/ 1 var\(--sans\);/);
  assert.match(read("../../DESIGN.md"), /The transport has round 40px step buttons/);
  assert.match(read("../../DESIGN.md"), /with buttons 40px high in the order/);
});

test("a long piece of code wraps between its fields, so the comma after it never starts a line", () => {
  // At 390 `choices[0].finish_reason` filled its cell and the comma after it began the next line (R6UI-8).
  assert.equal(emphasis("`choices[0].finish_reason`, why the model stopped"),
    "<code>choices[0].<wbr>finish_reason</code>, why the model stopped");
  // A short piece moves whole, as a word does.
  assert.equal(emphasis("`a.b`, `usage`."), "<code>a.b</code>, <code>usage</code>.");
  assert.match(read("lead-ins.mjs"), /const value = \(cell\) => codeMarks\(escape\(cell\)\);/);
});

test("the Code and Run card's tabs are a workbench's, a lesson's part presses, and a unit's count keeps its column", () => {
  const styles = read("styles.css");
  // Underlined in the accent in the card's title band, as the workbenches' tabs are, never a raised pill (R5UI-15).
  assert.match(rule(styles, ".code-tabs"), /height: 52px;[^}]*border-bottom: 1px solid var\(--line\);[^}]*background: var\(--band\);/);
  assert.match(rule(styles, '.code-tabs [aria-selected="true"]'), /border-bottom-color: var\(--accent\);/);
  assert.doesNotMatch(read("stage.css"), /\.code-card \.code-tabs/);
  // Held down, the part at the end of a lesson's heading darkens under the press wash as every control does (R5UI-10).
  assert.match(rule(styles, ".lesson-part:active > .sf-part"), /linear-gradient\(var\(--press\), var\(--press\)\)/);
  // Held down, a tab as tall as its band washes where its focus ring stands, rounded and inset, not as a block over the
  // whole band (R6UI-7), in the Code and Run card as in a workbench.
  assert.match(rule(styles, ':is(.code-tabs, .rq-tabs) [role="tab"]:active:not(:disabled)'), /background-image: none !important;/);
  assert.match(rule(styles, ':is(.code-tabs, .rq-tabs) [role="tab"]:active:not(:disabled)::after'),
    /content: ""; position: absolute; inset: 2px -6px; border-radius: var\(--radius-sm\); background: var\(--press\);/);
  assert.match(rule(styles, '.code-tabs [role="tab"]:focus-visible::after'), /inset: 2px -6px;[^}]*border-radius: var\(--radius-sm\);/);
  // The dark theme's one action darkens a step on hover, toward the page, never to its near-white `accent-ink`, and a
  // step more held down, under a dark wash, its dark words 4.5:1 or more on both (R6UI-6). Its edge is clear, so the
  // wash reaches it and no ring of the hover's color stays round the pressed fill (R8UI-9).
  assert.match(rule(styles, ':root[data-theme="dark"] .primary:hover'),
    /^\s*background: color-mix\(in oklab, var\(--accent\) 92%, black\);\s*$/);
  assert.match(rule(styles, ".primary"), /border: 1px solid transparent;/);
  assert.doesNotMatch(rule(styles, ".primary:hover"), /border/);
  assert.match(rule(styles, ':root[data-theme="dark"] .primary'), /--press: rgb\(0 0 0 \/ 0\.1\);/);
  assert.match(read("tokens.css"), /--accent: #4fa0db;\n\s+--accent-ink: #a0d5fe;\n\s+--accent-pale: #0c2e46;\n\s+--on-accent: #05101c;/);
  // A unit's row has no arrow after its count of parts, which stands in the minutes' column all the same (R5UI-11).
  assert.match(rule(styles, ".path-unit .path-duration"), /margin-right: calc\(14px \+ 12px\);/);
});

test("on a phone a flow figure keeps what each frame acts on in view, as a schedule keeps its clock", () => {
  // Approval's user says no at the gate inside Tools: the frame keeps the gate and the answer in view.
  assert.equal(flowState("safety", 0, 4).caption, "The user reads the command and says no.");
  const { span } = flowFocusAt("safety", 3, 4);
  assert.ok(span[0] <= 474 && span[1] >= 608 && span[1] - span[0] < 200, String(span));
  // A phone shows 346px of the stage drawn at 0.8 after 20px of padding: from the start the gate is out of view, and
  // the stage scrolls to center it; where it already shows, nothing moves.
  const view = { left: 0, width: 346, max: 882 - 346 };
  const screen = ([from, to]) => [20 + from * 0.8, 20 + to * 0.8];
  const left = followLeft({ span: screen(span), last: screen(span) }, view);
  assert.ok(left > 0 && screen(span)[0] >= left + 48 && screen(span)[1] <= left + 346 - 48, String(left));
  assert.equal(followLeft({ span: screen(span), last: screen(span) }, { ...view, left }), null);
  // What is wider than the view keeps in view what the frame finishes with.
  assert.equal(followLeft({ span: [10, 800], last: [600, 640] }, view), 620 - 173);
  // In every flow figure, each frame's focus is kept in view where it fits, and the scroll stays within the stage.
  for (const id of ["hooks", "safety", "mcp", "capabilities", "sandbox", "injection", "skills", "discovery", "sessions",
    "durable", "testloop"]) {
    const plan = flowTimeline(id);
    for (let to = 1; to <= plan.end; to++) {
      const focus = flowFocusAt(id, to - 1, to);
      if (!focus) continue;
      const [from, end] = screen(focus.span[1] - focus.span[0] <= (346 - 96) / 0.8 ? focus.span : focus.last);
      const at = followLeft({ span: screen(focus.span), last: screen(focus.last) }, view) ?? 0;
      assert.ok(at >= 0 && at <= view.max, `${id} ${to}`);
      if (end - from <= 346 - 96 && from > 48 && end < 882 - 48)
        assert.ok(from >= at + 47 && end <= at + 346 - 47, `${id} ${to}: ${from}–${end} from ${at}`);
    }
  }
  // The figure scrolls as a frame begins, smoothly, and at once under reduced motion; it opens on its first frame's
  // subject at once; dragging the slider follows once, to the frame it is let go at.
  const flow = read("flow.mjs");
  assert.match(flow, /paint\(\);\n {4}stopPan\(\);\n {4}const along = follows \? follow\(mode\) : 0;\n {4}const rows = follows \? followRows\(prior\(\) \|\| before, mode, own\) : \{ wait: 0 \};\n {4}const wait = Math\.max\(along, rows\.wait\);\n {4}rows\.pan\?\.\(wait\);/);
  // A tall figure's page keeps the trip of every thing the frame sends on its way, one that travels, comes out of
  // sight or is carried away, in the room with what the frame changes where they fit together, and else stands where
  // it sets off as it opens, goes with it to where it lands and then on to what the frame changes (pagePath).
  assert.match(flow, /\.filter\(\(\[, item\]\) => TRAVELS\.has\(item\.kind\)\)/);
  // What it ends on, the best first: what the frame changes, its effect, what it marks with what it brings into view
  // unmarked and the parts it names, as an overview's new pill over the row its turn adds to a panel, and what it
  // marks alone.
  assert.match(flow, /landing: sent\.map\(\(\[key, item\]\) => box\(key, item\.to\)\), targets: \[span, ends, adds, brings, marks\], land,\n\s+arrive, effect \},/);
  // Where each sets off includes the part it leaves, where that is as short as a node, as the Loop that hands Tools
  // its call: the sentence names it, and the page shows it as the thing sets off (R12 UI: Loop out of view as the
  // pill left it at 390).
  // It reads the part where it stood, before the frame moved any (`boxes`).
  assert.match(flow, /const stood = geometry\(scene, before\)\.boxes;\n\s+const leaves = sent\.map\(\(\[, item\]\) => sourceOf\(stood, item\.from\)\)\.filter\(Boolean\)\.map\(onScreen\);/);
  assert.match(flow, /cause: \[\.\.\.sent\.map\(\(\[key, item\]\) => box\(key, item\.from\)\), \.\.\.leaves\],/);
  assert.match(flow, /let to = roomFor\(el, span, ends, scrollY, marks, adds, brings, shown, \.\.\.led\);/);
  assert.match(flow, /stops: \[\[wait, start\], \.\.\.stops\.map\(\(\[at, y\]\) => \[wait \+ at, y\]\)\] \}\); \} \};/);
  assert.match(flow, /const instant = mode === "open" \|\| motion\.reduced\.matches;/);
  assert.match(flow, /viewport\.scrollTo\(\{ left, behavior: instant \? "instant" : "smooth" \}\)/);
  assert.match(flow, /if \(!opening\) return;\n\s+rule\(current\);\n\s+follow\("open"\);/);
  assert.match(flow, /seek\(timelineSeek\(plan, Number\(event\.target\.value\)\), \{ follows: false \}\);/);
  assert.match(flow, /addEventListener\("change", \(event\) => \{\n\s+if \(!timeline \|\| !event\.target\.matches\('input\[type="range"\]'\)\) return;\n\s+follow\("jump"\);\n\s+const earlier = prior\(\);\n\s+if \(earlier\) followRows\(earlier, "jump"\);/);
});

// The page of a tall figure on a phone, as roomFor finds it: the room from the header's foot at 56 to the held foot's
// top at 704, 12px in from each; a box is [top, bottom] as measured with the page at 0, and a place is the page's top.
const ROOM = { above: 56, below: 704 };
const room = (boxes, at) => {
  const there = boxes.map(({ top, bottom }) => [top - at, bottom - at]);
  const span = [Math.min(...there.map(([top]) => top)), Math.max(...there.map(([, bottom]) => bottom))];
  const by = rowsFocus({ span }, ROOM);
  return by === null ? null : Math.max(0, at + by);
};
const boxOf = ([top, bottom]) => ({ top, bottom });

test("a tall flow figure's page shows where what a frame sends sets off, where it lands, then what it changes", () => {
  const plan = (from, cause, landing, target, land = 1023, effect = 2046) => pagePath({ from, cause: [boxOf(cause)],
    landing: [boxOf(landing)], targets: [[boxOf(target)]], land, effect }, { room, rows: (at) => room([boxOf(target)], at) ?? at });
  const shows = (box, at) => room([boxOf(box)], at) === null;
  // Permissions 8: the refusal is carried up from the gate into Loop while Context's rows wait 900px below. The page
  // first shows the trip whole, holds on it until it has landed, and reaches the rows as the line into Context lands.
  const carried = plan(1900, [1120, 1145], [1036, 1061], [2040, 2130]);
  assert.ok(carried.start !== null && shows([1120, 1145], carried.start) && shows([1036, 1061], carried.start), JSON.stringify(carried));
  assert.deepEqual(carried.stops.map(([time]) => time), [1023, 2046]);
  assert.equal(carried.stops[0][1], carried.start);
  assert.ok(shows([2040, 2130], carried.end));
  // The rows show long after the landing only where the frame's last change comes later; else a travel after it.
  assert.equal(plan(1900, [1120, 1145], [1036, 1061], [2040, 2130], 674, 674).stops[1][0], 674 + MOTION.travel);
  // The page leaves where they land only once they have wholly arrived, so a pill is never cut as it settles.
  const settles = pagePath({ from: 1900, cause: [boxOf([1120, 1145])], landing: [boxOf([1036, 1061])],
    targets: [[boxOf([2040, 2130])]], land: 674, arrive: 810, effect: 674 }, { room, rows: (at) => room([boxOf([2040, 2130])], at) ?? at });
  assert.deepEqual(settles.stops.map(([time]) => time), [674, 810 + MOTION.travel]);
  // Where it sets off shows already and the trip is taller than the room, the page stands there as it opens, with no
  // wait, and goes with it to its landing.
  const seen = plan(1000, [1300, 1325], [600, 625], [2040, 2130]);
  assert.equal(seen.start, 1000);
  assert.ok(shows([600, 625], seen.stops[0][1]));
  // Where the whole trip fits the room, the page first goes where it shows whole, though where it sets off shows
  // already, and stands still while it travels, as Sandbox's failure carried up into Loop: no glide under the pill.
  const fits = plan(1000, [1300, 1325], [900, 925], [2040, 2130]);
  assert.ok(fits.start !== 1000 && shows([1300, 1325], fits.start) && shows([900, 925], fits.start), JSON.stringify(fits));
  assert.equal(fits.stops[0][1], fits.start);
  // Where the trip and the rows fit the room together, the page goes straight to where it shows them all.
  const together = plan(1900, [1120, 1145], [1036, 1061], [1300, 1420]);
  assert.equal(together.start, null);
  for (const box of [[1120, 1145], [1036, 1061], [1300, 1420]]) assert.ok(shows(box, together.end), String(box));
  // Rows taller than the room never count as shown with the trip because their top shows: Sessions 6's new row,
  // 1100px under the trip, is reached after it, from where the trip shows.
  // Its page goes for the rows as roomFor does: the changes are taller than the room, so to the row it marks.
  const rows = (at) => {
    const by = rowsFocus({ span: [772 - at, 1879 - at], end: [772 - at, 1879 - at], marks: [1834 - at, 1879 - at] }, ROOM);
    return by === null ? at : at + by;
  };
  const tall = pagePath({ from: 577, cause: [boxOf([851, 877])], landing: [boxOf([772, 797])],
    targets: [[boxOf([772, 1879])], [boxOf([772, 1879])], [boxOf([1834, 1879])]], land: 674, effect: 674 }, { room, rows });
  assert.deepEqual(tall, { start: 577, stops: [[674, 577], [674 + MOTION.travel, 1879 - 692]], end: 1879 - 692 });
  // Where the page goes for a frame's rows shows the trip too, it simply goes there.
  assert.deepEqual(plan(1000, [1300, 1325], [1200, 1225], [1400, 1500]), { start: null, stops: [], end: 1000 });
  // A pill is seen up to the room's own edges, though the page puts what it goes to 12px in from them: Compaction's
  // rows that slide up together, the last 4px over the held foot's margin, show at the end, so the page goes there.
  assert.deepEqual(plan(1000, [1670, 1700], [1500, 1530], [1550, 1600]), { start: null, stops: [], end: 1000 });
  // A trip taller than the room shows where it sets off as near where it lands as it can, at the room's foot for a
  // landing above, so the room is its to cross; then the page goes with it to its landing.
  const long = plan(3000, [2400, 2425], [1100, 1125], [2500, 2600]);
  assert.equal(long.start, 2425 - (ROOM.below - 12));
  assert.ok(shows([1100, 1125], long.stops[0][1]));
  // Where it sets off includes the part it leaves, as short as a node, from its top as far down as its name stands
  // (flow.mjs followRows): the Tools a result leaves, never a panel whose row sets off.
  const boxes = [{ id: "tools", box: [20, 300, 132, 72] }, { id: "panel", box: [4, 500, 328, 400] },
    { id: "loop", box: [20, 120, 132, 140] }];
  assert.deepEqual(sourceOf(boxes, [94, 372]), [300, 372]);
  assert.deepEqual(sourceOf(boxes, [94, 260]), [120, 192]);
  assert.equal(sourceOf(boxes, [168, 700]), null);
  assert.equal(sourceOf(boxes, [300, 60]), null);
});

// A phone shows 346px of a flow figure's stage, drawn at 0.8 after 20px of padding.
const PHONE = { left: 0, width: 346, max: 1040 * 0.8 + 40 - 346 };
const onPhone = (focus) => ({ ...focus, span: focus.span.map((x) => 20 + x * 0.8),
  whole: (focus.whole ?? focus.span).map((x) => 20 + x * 0.8), last: focus.last.map((x) => 20 + x * 0.8),
  head: 20 + focus.head * 0.8, move: focus.move && { ...focus.move, source: focus.move.source.map((x) => 20 + x * 0.8) } });
const shows = (left, from, to) => 20 + from * 0.8 >= left - 1 && 20 + to * 0.8 <= left + PHONE.width + 1;

test("on a phone what is wider than the view keeps its start in view, and the name of the part it starts in", () => {
  // The rule: a span wider than the view stands its start 48px in, or the part's name where that leaves a third of
  // the view to the span; where the name stands farther before it, the start alone; nothing moves where it is so.
  assert.equal(followLeft({ span: [100, 900], last: [300, 900], head: 200 }, PHONE), 200 - 48);
  assert.equal(followLeft({ span: [100, 900], last: [300, 900], head: 0 }, PHONE), 300 - 48);
  assert.equal(followLeft({ span: [100, 900], last: [300, 900], head: 200 }, { ...PHONE, left: 152 }), null);
  // A part that is a row of the figure (`side`) keeps its name pinned at the card's left edge, on its own fill, while
  // the stage scrolls under it, and only the stage's right edge fades (R01).
  const css = read("tools-walkthrough.css");
  assert.match(rule(css, ".flow-part.is-side > :is(.flow-name, .flow-rowname)"),
    /position: sticky; left: calc\(-20px \/ var\(--stage-zoom, 1\)\); z-index: 1; align-self: stretch;/);
  assert.match(css, /\.flow-viewport:has\(\.flow-part\.is-side\)\[data-more="left"\] \{ mask-image: none; \}/);
  // The view keeps what the frame acts on right of the names (`inset`), and needs no part's name of its own.
  const flow = read("flow.mjs");
  assert.match(flow, /const inset = Math\.max\(0, \.\.\.\[\.\.\.el\.querySelectorAll\("\.flow-part\.is-side > :first-child"\)\]/);
  assert.match(flow, /head: inset \? undefined : at\(focus\.head\)/);
  // Saved Facts' rows are as wide as their panel: listing the fact in Conversation 2 keeps the panel's left edge, its
  // role chips and each row's start in view (R09), and so does Use the fact's last frame, which lights a row in two
  // panels.
  const rows = { said: 560, call: 560, result: 560, done: 560, listed: 560, copy: 560, fact: 560, asked: 560,
    answer: 560 };
  for (const [from, to] of [[9, 10], [12, 13]]) {
    const focus = flowFocusAt("memory", from, to, rows);
    assert.equal(focus.head, 400);
    const at = followLeft(onPhone(focus), PHONE);
    assert.ok(shows(at, 400, 430 + 84), `${to}: ${at}`);
  }
  // A row that lands in a panel as the line into the part the panel magnifies lands is what the frame finishes
  // with: the remembered request, the call and its result, the question and the answer stand from the panel's left
  // edge, not from the load line's end in Context, which would cut each after a word (Q01).
  for (const [to, caption] of [[1, "The user asks the model to remember a preference: answers in one sentence."],
    [11, "The user asks a question, and says nothing about how long the answer should be."],
    [13, "The model answers in one sentence: the fact reached a conversation where nobody had said it."]]) {
    const stage = flowTimeline("memory").offsets.findLastIndex((offset) => offset <= to);
    assert.equal(flowState("memory", stage, to - flowTimeline("memory").offsets[stage]).caption, caption);
    const focus = flowFocusAt("memory", to - 1, to, rows);
    assert.deepEqual([focus.last[0], focus.head], [430, 400], caption);
    assert.ok(shows(followLeft(onPhone(focus), { ...PHONE, left: 144 }), 400, 430 + 84), caption);
  }
  assert.deepEqual(flowFocusAt("memory", 4, 5, rows).last, [430, 990]);
  // Workspace Tools lights the two lines its first edit names, 5 and 15: the view stands on the file's panel from its
  // left edge, so the lines show from their numbers, wherever the view stood.
  assert.equal(flowState("workspace", 2, 1).caption,
    "Tools finds that text twice, on line 5 and on line 15, and cannot tell which one is meant.");
  const twice = flowFocusAt("workspace", 7, 8, { f5: 660, f15: 660 });
  assert.equal(twice.head, 356);
  for (const left of [0, 400]) assert.ok(shows(followLeft(onPhone(twice), { ...PHONE, left }) ?? left, 356, 356 + 300));
});

test("on a phone Branches stands its tree whole on the stage, so what a frame names shows whole together", () => {
  // The wide figure once drew its toast as a tree 1040px across; at 390px the view held two of its cards, so frame 1's
  // four messages and the frame where both sessions share two of them never stood in view together (R10C-02, R14). A
  // phone draws its own layout, the same frames on a stage 336 wide: the journal's tree, its two branches side by
  // side, over Context.
  const html = flowMarkup("branches", { layout: "phone" });
  const width = Number(html.match(/class="flow-stage[^"]*" style="width:(\d+)px;/)[1]);
  const zoom = stageZoom(299, width, true);
  assert.ok(width * zoom <= 299, String(width));
  const box = (part) => html.match(new RegExp(`data-part="${part}"[^>]*?style="left:(\\d+)px;top:(\\d+)px;` +
    `width:(\\d+)px;height:(\\d+)px"`)).slice(1).map(Number);
  const [journal, context] = ["detailJournal", "detailContext"].map(box);
  assert.ok(journal[1] + journal[3] < context[1]);
  // The room a phone leaves under its 56px header and over the held foot, 143 tall with its 16px fade, at 390x844.
  const room = 844 - 143 - 16 - 56;
  const plan = flowTimeline("branches");
  const at = (to) => {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    return flowState("branches", stage, to - plan.offsets[stage], { layout: "phone" });
  };
  // Rows and boxes of one line are 48 tall and a head's label 27, centered where they stand; what a frame names spans
  // from its highest one's top to its lowest's bottom, and that fits the room.
  const span = (state, keys) => {
    for (const key of keys) assert.ok(state.things[key].show, `${state.caption} ${key}`);
    const edges = keys.flatMap((key) => [-1, 1].map((side) =>
      state.things[key].at[1] + side * (key.startsWith("h") ? 27 : 48) / 2));
    return (Math.max(...edges) - Math.min(...edges)) * zoom;
  };
  const first = at(0);
  assert.match(first.caption, /^Session 1 has four messages, .* Its head is the last, Formal draft\.$/);
  assert.ok(span(first, ["j1", "j2", "j3", "j4", "h1"]) <= room);
  const fork = at(1);
  assert.equal(fork.caption, "You want a shorter one too, so the app forks at First draft: session 2 starts with its "
    + "head there.");
  assert.ok(span(fork, ["j2", "h2", "h1"]) <= room);
  // The boxes Context passes on its way back show with the rows it loads, at 360x780 too.
  const walk = at(3);
  assert.match(walk.caption, /^Context walks back from session 2’s head to the first message\. /);
  assert.ok(span(walk, ["j1", "j2", "j5", "h2", "c1", "c2", "c3"]) <= room);
  assert.ok(span(walk, ["j1", "c3"]) / zoom * 0.8 <= 780 - 143 - 16 - 56);
  const shared = [...Array(plan.end + 1).keys()].map(at).find((state) => /^Both sessions share/.test(state.caption));
  assert.equal(shared.caption, "Both sessions share Write a toast and First draft, which are stored only once.");
  assert.deepEqual(["j1", "j2", "j3", "j4", "j5", "j6"].filter((key) => shared.active.includes(key)), ["j1", "j2"]);
  assert.ok(span(shared, ["j1", "j2", "h1", "h2"]) <= room);
  // The two branches stand side by side in the panel, boxes 152 wide.
  const sides = ["j4", "j6"].map((key) => shared.things[key].at[0]);
  assert.ok(sides[1] - sides[0] >= 152 && sides[0] - 76 > journal[0] && sides[1] + 76 < journal[0] + journal[2]);
  // Where the request carries what Context loaded, the lines that light stand far over Context's panel, so the
  // frame names the panel: wherever the reader stood, the page ends with its three rows, which the sentence names, in
  // the room (R19), and the sentence names no Loop a screen above them (R12 UI). Each is one line, 48 tall.
  const frames = [...Array(plan.end + 1).keys()];
  const sends = frames.find((to) => at(to).caption.startsWith("The request carries these three messages, "));
  assert.deepEqual(at(sends).about, ["detailContext"]);
  const boxes = [...html.matchAll(new RegExp(`data-part="([^"]+)"[^>]*?style="left:(\\d+)px;top:(\\d+)px;` +
    `width:(\\d+)px;height:(\\d+)px"`, "g"))].map(([, id, ...rest]) => ({ id, box: rest.map(Number) }));
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, id, d]) => ({ id, d }));
  const heights = Object.fromEntries(Object.keys(at(sends).things).map((key) => [key, 48]));
  const rows = flowRows(at(sends - 1), at(sends), { boxes, lanes }, heights);
  for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
    for (const top of [-600, -400, -200, 0, 150]) {
      const screen = ([a, b]) => [top + a * scale, top + b * scale];
      const by = rowsFocus({ span: screen(rows.span), end: rows.end && screen(rows.end),
        adds: rows.adds && screen(rows.adds), marks: rows.marks && screen(rows.marks),
        brings: rows.brings && rows.brings.map(screen),
        shown: rows.shown && rows.shown.map(screen) }, { above: 56, below }) ?? 0;
      for (const key of ["c1", "c2", "c3"]) {
        const [low, high] = screen([at(sends).things[key].at[1] - 24, at(sends).things[key].at[1] + 24]);
        assert.ok(low - by >= 56 && high - by <= below, `${key} from ${top}`);
      }
    }
  }
  // A phone draws it so from the start, and the figure is drawn again where the screen crosses a phone's width, at the
  // frame the reader stood at: a phone turned on its side at frame 5 of Sessions had gone back to frame 1.
  const flow = read("flow.mjs");
  assert.match(flow, /FLOWS\[id\]\?\.layouts\?\.phone && globalThis\.matchMedia\?\.\(PHONE_QUERY\)\.matches \? "phone" : undefined/);
  assert.match(flow, /phone\.addEventListener\("change", redraw\);/);
  assert.match(flow, /const frame = standing\[id\];\n {4}release\(\);/);
  assert.match(flow, /release = mountScene\(figure, id, figure\.dataset\.layout, frame\);/);
});

test("on a phone Durable execution and Durable approvals stand their panels under the overview, a card a row", () => {
  // At 390px the wide stage, 1040 wide at 0.8, showed some 360 of the journal's 600-wide row: the view stood on the
  // cell a step changed, its call cut at the left ("eplay_safe" over a lone "1"), and the order system's one row out
  // of view beside an empty frame. A phone draws its own layout, the same frames on a stage 336 wide.
  const css = read("tools-walkthrough.css");
  assert.match(css, /\[data-layout="phone"\] \.flow-stage \{ --row-width: 292px; \}/);
  assert.match(css, /\.flow-line\.is-card \{\n {2}display: grid; grid-template: 32px repeat\(3, 28px\) \/ 100px 1fr;/);
  assert.match(css, /\.flow-line\.is-card \{[^}]*height: 120px;/);
  const HEIGHTS = { "is-card": 120, "is-head": 24, "is-empty": 32, "is-cells": 34, "flow-cell": 26, "flow-pill": 26 };
  const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  for (const id of ["durable", "approvals"]) {
    const html = flowMarkup(id, { layout: "phone" });
    const [width, height] = html.match(/class="flow-stage" style="width:(\d+)px;height:(\d+)px"/).slice(1).map(Number);
    // A 360px screen's card leaves its stage 269 wide, a 390px one's 299: at 0.8 the stage stands whole in either, so
    // nothing scrolls sideways and no word stands cut at the view's edge.
    const zoom = stageZoom(299, width, true);
    assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${id}: ${width}`);
    const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
    const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)]
      .map(([, lane, d]) => ({ id: lane, d }));
    const kinds = Object.fromEntries([...html.matchAll(/data-thing="([^"]+)"[^>]*>\s*<\w+ class="([^"]+)"/g)]
      .map(([, key, names]) => [key, Object.keys(HEIGHTS).find((name) => names.split(" ").includes(name))]));
    const heights = Object.fromEntries(Object.entries(kinds).map(([key, kind]) => [key, HEIGHTS[kind]]));
    // Each journal row is a card: the call on its line, and under it each other column's name beside its cell.
    const card = html.match(/<div class="flow-line is-card"><b>record_order\(order-41\)<\/b>(.*?)<\/div>/)[1];
    assert.deepEqual([...card.matchAll(/<span>([^<]+)<\/span><span><\/span>/g)].map(([, name]) => name),
      id === "durable" ? ["safe to repeat", "attempts", "result"] : ["decision", "attempts", "result"]);
    const plan = flowTimeline(id);
    const at = (to, layout) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout });
    };
    for (let to = 0; to <= plan.end; to++) {
      // The same frames as the wide layout: each caption, part and thing as it is there; only where it stands differs,
      // and the cards name their own columns, so the journal has no row of names.
      const [wide, after] = [at(to), at(to, "phone")];
      const frame = ({ caption, hide, off, down, active, about, metrics }) =>
        [caption, hide, off, down, active, about, metrics];
      assert.deepEqual(frame(after), frame(wide));
      assert.deepEqual(Object.keys(wide.things).filter((key) => !(key in after.things)), ["head"]);
      for (const [key, thing] of Object.entries(after.things)) {
        assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${id} ${to} ${key}`);
        const [x, y] = thing.at;
        if (thing.show) assert.ok(x >= 0 && x <= width && y <= height, `${id} ${to} ${key}`);
      }
      if (to === 0) continue;
      // What a step changes stands in the room the held foot leaves (rowsFocus): at 360x780, under the 56px header and
      // over a foot of 143 and its 16px fade, and at 390x844. Wherever the reader stood, the page ends with each row
      // the step changes, or that a cell it changes stands over, in that room: the row's first line, the call or the
      // order's id, and the changed cell.
      const before = at(to - 1, "phone");
      const rows = flowRows(before, after, { boxes, lanes }, heights);
      // A step that changes nothing on the stage changes a tile over it, as the model's answer, and names that tile,
      // which the page keeps in the room as it does a row (followRows).
      if (!rows) {
        const tiles = Object.keys(after.metrics)
          .filter((key) => JSON.stringify(after.metrics[key]) !== JSON.stringify(before.metrics[key]));
        assert.ok(tiles.length && tiles.every((key) => after.about.includes(key)), `${id} ${to}`);
        continue;
      }
      const look = (state, key) => `${state.things[key].show}|${state.things[key].is}|${state.active.includes(key)}`;
      const changed = Object.keys(after.things)
        .filter((key) => after.things[key].show && look(before, key) !== look(after, key));
      const holds = (row, [x, y]) => Math.abs(x - after.things[row].at[0]) <= 146
        && Math.abs(y - after.things[row].at[1]) <= heights[row] / 2;
      // A frame whose changes stand too far apart for one view names what its sentence is about (`lead`), and that
      // stands in the room: Durable Execution's second run, which empties the Session far over the journal's row, and
      // Durable Approvals' order 99, whose frame clears the mark on the order system's row far under it.
      const about = rows.lead ?? rows.span;
      const marks = Object.keys(kinds)
        .filter((key) => ["is-card", "is-cells"].includes(kinds[key]) && after.things[key].show)
        .flatMap((row) => {
          const cells = changed.filter((key) => kinds[key] === "flow-cell" && holds(row, after.things[key].at));
          if (!changed.includes(row) && !cells.length) return [];
          const top = after.things[row].at[1] - heights[row] / 2;
          const middle = (cell) => after.things[cell].at[1];
          return [[row, top, top + Math.min(heights[row], 34)], ...cells.map((cell) => [cell, middle(cell) - 13,
            middle(cell) + 13])];
        }).filter(([, high, low]) => !rows.lead || (high >= about[0] && low <= about[1]));
      assert.ok(!rows.lead || marks.some(([key]) => after.things[key].is === "is-new"), `${id} ${to}: no mark in view`);
      // A step that saves to the journal changes a row of it.
      if (/\bsave[ds]\b/.test(after.caption))
        assert.ok(marks.some(([key]) => kinds[key] === "is-card"), `${id} ${to}`);
      for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
        assert.ok((about[1] - about[0]) * scale <= below - 56 - 24, `${id} ${to}: ${about}`);
        for (const top of [-600, -400, -200, 0, 150, 300, 450]) {
          const screen = ([a, b]) => [top + a * scale, top + b * scale];
          const by = rowsFocus({ span: screen(rows.span), end: rows.end && screen(rows.end),
            ...rows.lead && { lead: screen(rows.lead), rows: rows.rows.map(screen) } }, { above: 56, below });
          for (const [key, a, b] of marks) {
            const [low, high] = screen([a, b]).map((y) => y - (by ?? 0));
            assert.ok(low >= 56 && high <= below, `${id} ${to} ${key} from ${top}: ${low}–${high}`);
          }
        }
      }
    }
  }
});

test("on a phone Steering and Always-on Agents stand their panels under the overview, rows broken to fit", () => {
  // At 390px the wide stage showed Context's rows cut at the view's right edge. A phone draws its own layout, the same
  // frames on a stage 336 wide, the panels under the overview: a message breaks onto lines of 19 characters beside its
  // role, and so does an input in the App beside what kind it is.
  const css = read("tools-walkthrough.css");
  assert.match(css, /\[data-flow="always-on"\]\)\[data-layout="phone"\] \.flow-stage \{ --row-width: 292px; \}/);
  const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  for (const id of ["steering", "always-on"]) {
    const html = flowMarkup(id, { layout: "phone" });
    const [width, height] = html.match(/class="flow-stage" style="width:(\d+)px;height:(\d+)px"/).slice(1).map(Number);
    const zoom = stageZoom(299, width, true);
    assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${id}: ${width}`);
    const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
    // The stage is as tall as its lowest box, as the page's follow reads the stage's scale from its height.
    assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height, id);
    const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)]
      .map(([, lane, d]) => ({ id: lane, d }));
    // A thing's height from its markup: a row of n lines is 6 + 18n + 6, an empty panel's row 34, a pill 26.
    const heights = Object.fromEntries(html.split('data-thing="').slice(1).map((chunk) => {
      const [key, inner] = [chunk.slice(0, chunk.indexOf('"')), chunk.slice(chunk.indexOf(">") + 1)];
      const spans = inner.match(/class="flow-said-lines">(.*?)<\/span><\/(?:span|div)>/)?.[1] ?? "";
      const lines = (spans.match(/<span>/g) ?? []).length;
      return [key, /is-said/.test(inner.slice(0, 60)) ? 12 + 18 * lines : /is-empty/.test(inner.slice(0, 60)) ? 34 : 26];
    }));
    // Every line of a row stands within the row's width: 19 characters beside its role, 13 beside its time.
    const ROW = /<span class="flow-said-lines">((?:<span>[^<]*<\/span>)+)<\/span>(<span class="flow-tag">)?/g;
    for (const [, text, tag] of html.matchAll(ROW))
      for (const [, line] of text.matchAll(/<span>([^<]*)<\/span>/g))
        assert.ok(line.replace(/&[a-z#0-9]+;/g, "x").length <= (tag ? 13 : 19), `${id}: ${line}`);
    const plan = flowTimeline(id);
    const at = (to, layout) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout });
    };
    for (let to = 0; to <= plan.end; to++) {
      // The same frames as the wide layout; only where things stand differs.
      const [wide, after] = [at(to), at(to, "phone")];
      const frame = ({ caption, hide, off, down, active, about, metrics }) =>
        [caption, hide, off, down, active, about, metrics];
      assert.deepEqual(frame(after), frame(wide));
      assert.deepEqual(Object.keys(after.things), Object.keys(wide.things), id);
      for (const [key, thing] of Object.entries(after.things)) {
        assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${id} ${to} ${key}`);
        const [x, y] = thing.at;
        if (thing.show) assert.ok(x >= 0 && x <= width && y <= height, `${id} ${to} ${key}`);
      }
      if (to === 0) continue;
      // What a step changes ends in the room the held foot leaves (rowsFocus), at 360x780 and 390x844, wherever the
      // reader stood: each row it adds or marks, with its role and first line, and each cell it changes.
      const before = at(to - 1, "phone");
      const rows = flowRows(before, after, { boxes, lanes }, heights);
      const look = (state, key) => `${state.things[key].show}|${state.things[key].is}`;
      const marks = Object.keys(after.things)
        .filter((key) => after.things[key].show && look(before, key) !== look(after, key))
        .map((key) => [key, after.things[key].at[1] - heights[key] / 2, after.things[key].at[1] + heights[key] / 2]);
      assert.ok(marks.length, `${id} ${to}: the step changes no row`);
      for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
        // Where all a step touches is taller than the room, what it changes fits, and the page ends on that.
        assert.ok((rows.end[1] - rows.end[0]) * scale <= below - 56 - 24, `${id} ${to}: ${rows.end}`);
        for (const top of [-600, -400, -200, 0, 150, 300, 450]) {
          const screen = ([a, b]) => [top + a * scale, top + b * scale];
          const by = rowsFocus({ span: screen(rows.span), end: rows.end && screen(rows.end) }, { above: 56, below });
          for (const [key, a, b] of marks) {
            const [low, high] = screen([a, b]).map((y) => y - (by ?? 0));
            assert.ok(low >= 56 && high <= below, `${id} ${to} ${key} from ${top}: ${low}–${high}`);
          }
        }
      }
    }
  }
});

test("on a phone Subagents and Agent Swarm stand their panels under the overview, each row's lines wrapped", () => {
  // The wide stage, 1040 wide, would stand at 0.29 on a 390px phone. A phone draws its own layout, the same frames on
  // a stage 336 wide: the panels that magnify Subagents under the overview, then Context, each row's role over its
  // lines, a line too long for the panel's 34 characters wrapped and its continuation indented, never shrunk. The two
  // Sessions stand side by side, each under the slot it magnifies, their lines of 17 characters, so Context stands
  // close to the rows of both (R10UI-6).
  const css = read("tools-walkthrough.css");
  assert.match(css, /\.flow:is\(\[data-flow="subagents"\], \[data-flow="swarm"\]\)\[data-layout="phone"\] \.flow-line:is\(\.is-said, \.is-item\) \{\n {2}flex-direction: column;/);
  assert.match(css, /\.flow:is\(\[data-flow="subagents"\], \[data-flow="swarm"\]\) \.flow-said-lines > span \{ white-space: pre; \}/);
  const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  const PANELS = { subagents: ["child1", "child2", "detailContext"], swarm: ["detailItems", "detailContext"] };
  const strip = (is) => is.split(" ").filter((name) => name && name !== "is-new").join(" ");
  for (const id of ["subagents", "swarm"]) {
    const html = flowMarkup(id, { layout: "phone" });
    const [width, height] = html.match(/class="flow-stage" style="width:(\d+)px;height:(\d+)px"/).slice(1).map(Number);
    const zoom = stageZoom(299, width, true);
    assert.ok(width === 336 && width * 0.8 <= 269 && width * zoom <= 299, `${id}: ${width}`);
    const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
    const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
    // Each row's height is written on it, each pill 26 high and each empty panel's line 32.
    const heights = Object.fromEntries([...html.matchAll(/data-thing="([^"]+)">\s*<(\w+) class="([^"]+)"(?: style="height:(\d+)px")?/g)]
      .map(([, key, , names, h]) => [key, h ? Number(h) : names.includes("flow-pill") ? 26 : 32]));
    // The panels stand in the order the frames need them: the overview's Subagents, its panels, then Context, as
    // wide as the overview, and the stage as tall as the lowest. Subagents' two Sessions stand side by side, one
    // height, each across the slot it magnifies.
    const panels = PANELS[id].map((panel) => boxes.find((box) => box.id === panel).box);
    const [multi, context, under] = [boxes.find((box) => box.id === "multi").box, panels.at(-1), panels.slice(0, -1)];
    if (id === "subagents") {
      const slots = ["slot1", "slot2"].map((slot) => boxes.find((box) => box.id === slot).box);
      under.forEach(([x, y, w, h], n) => assert.ok(x <= slots[n][0] && x + w >= slots[n][0] + slots[n][2]
        && y === under[0][1] && h === under[0][3] && y > multi[1] + multi[3], `${id} ${n}`));
      assert.ok(under[0][0] + under[0][2] < under[1][0] && under[1][0] + under[1][2] <= width, id);
    } else under.forEach(([x, y, w]) => assert.ok(x === 12 && w === 312 && y > multi[1] + multi[3], `${id}`));
    assert.ok(context[0] === 12 && context[2] === 312 && context[1] > Math.max(...under.map(([, y, , h]) => y + h)), id);
    assert.equal(Math.max(...panels.map(([, y, , h]) => y + h)), height);
    // Every line of every row fits its panel's 34 characters, or a Session's 17, a continued line indented by two
    // spaces.
    for (const row of html.split('<div class="flow-line ').slice(1)) {
      const room = /\bis-child"/.test(row.slice(0, row.indexOf(">"))) ? 17 : 34;
      for (const [, inner] of row.matchAll(/<span class="flow-said-lines[^"]*">((?:<span>[^<]*<\/span>)*)<\/span>/g)) {
        const lines = [...inner.matchAll(/<span>([^<]*)<\/span>/g)].map(([, text]) => text.replace(/&[a-z]+;/g, "_"));
        for (const line of lines) assert.ok(line.length <= room, `${id}: ${line}`);
        lines.slice(1).forEach((line) => assert.ok(line.startsWith("  ") || !line.startsWith(" "), `${id}: ${line}`));
      }
    }
    const plan = flowTimeline(id);
    const at = (to, layout) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout });
    };
    for (let to = 0; to <= plan.end; to++) {
      // The same frames as the wide layout: each caption, part and thing, and each mark a frame adds. A mark clears
      // later on a phone, once its own panel changes, since there it stands out of view.
      const [wide, after] = [at(to), at(to, "phone")];
      const frame = ({ caption, hide, off, down, active, about, metrics }) => [caption, hide, off, down, active, about, metrics];
      assert.deepEqual(frame(after), frame(wide));
      assert.deepEqual(Object.keys(after.things), Object.keys(wide.things));
      for (const [key, thing] of Object.entries(after.things)) {
        const there = wide.things[key];
        assert.deepEqual([thing.show, strip(thing.is)], [there.show, strip(there.is)], `${id} ${to} ${key}`);
        if (there.is.includes("is-new")) assert.match(thing.is, /\bis-new\b/, `${id} ${to} ${key}`);
        const [x, y] = thing.at;
        if (thing.show) assert.ok(x >= 0 && x <= width && y <= height, `${id} ${to} ${key}`);
      }
      // No panel stands empty: each holds a row, or the line that says it holds none yet.
      for (const [x, y, w, h] of panels)
        assert.ok(Object.values(after.things).filter(({ show }) => show).map(({ at }) => at)
          .some(([tx, ty]) => tx > x && tx < x + w && ty > y && ty < y + h), `${id} ${to}: an empty panel at ${y}`);
      if (to === 0) continue;
      // What a step changes stands in the room the held foot leaves (rowsFocus): at 360x780, under the 56px header and
      // over a foot of 143 and its 16px fade, and at 390x844. Wherever the reader stood, the page ends with each thing
      // the step changes in that room: a row whole, or a row taller than the room by its first lines, and each pill.
      const before = at(to - 1, "phone");
      const rows = flowRows(before, after, { boxes, lanes }, heights);
      const look = (state, key) => `${state.things[key].show}|${state.things[key].is}|${state.active.includes(key)}`;
      const changed = Object.keys(after.things)
        .filter((key) => after.things[key].show && look(before, key) !== look(after, key));
      assert.ok(changed.length, `${id} ${to}`);
      for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
        for (const top of [-600, -400, -200, 0, 150, 300, 450]) {
          const screen = ([a, b]) => [top + a * scale, top + b * scale];
          const by = rowsFocus({ span: screen(rows.span), end: rows.end && screen(rows.end) }, { above: 56, below });
          for (const key of changed) {
            const [, y] = after.things[key].at, h = heights[key];
            const [a, b] = h * scale <= below - 56 ? [y - h / 2, y + h / 2] : [y - h / 2, y - h / 2 + 34];
            const [low, high] = screen([a, b]).map((v) => v - (by ?? 0));
            assert.ok(low >= 56 && high <= below, `${id} ${to} ${key} from ${top}: ${low}–${high}`);
          }
        }
      }
    }
  }
});

test("on a phone Handoffs stands its request over its Session, and the rows a step marks are in view", () => {
  // The same frames as the wide layout on a stage 336 wide, each message's role over its lines, which wrap at 34
  // characters and never shrink. A phone leaves the list of agents as it goes down the rows, so it names the active one
  // as a count of its own, which the held foot says.
  const css = read("tools-walkthrough.css");
  assert.ok(css.includes('.flow[data-flow="handoffs"][data-layout="phone"] .flow-stage { --row-width: 292px; }'));
  assert.ok(css.includes('.flow[data-flow="handoffs"] .flow-said-lines > span { white-space: pre; }'));
  const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  const html = flowMarkup("handoffs", { layout: "phone" }), names = ["triage", "policy", "writer"];
  const [width, height] = html.match(/class="flow-stage" style="width:(\d+)px;height:(\d+)px"/).slice(1).map(Number);
  const zoom = stageZoom(299, width, true);
  assert.ok(width === 336 && width * zoom <= 299);
  const boxes = [...html.matchAll(PART)].map(([, id, ...box]) => ({ id, box: box.map(Number) }));
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, id, d]) => ({ id, d }));
  const [agents, request, session] = ["agents", "detailRequest", "detailSession"]
    .map((id) => boxes.find((box) => box.id === id).box);
  for (const [x, , w] of [request, session]) assert.deepEqual([x, w], [12, 312]);
  assert.ok(agents[1] + agents[3] < request[1] && request[1] + request[3] < session[1]);
  assert.equal(session[1] + session[3], height);
  const THING = /data-thing="([^"]+)">\s*<\w+ class="[^"]+"(?: style="height:(\d+)px")?/g;
  const heights = Object.fromEntries([...html.matchAll(THING)].map(([, key, h]) => [key, h ? Number(h) : 26]));
  for (const [, inner] of html.matchAll(/<span class="flow-said-lines[^"]*">((?:<span>[^<]*<\/span>)*)<\/span>/g)) {
    for (const [, line] of inner.matchAll(/<span>([^<]*)<\/span>/g))
      assert.ok(line.replace(/&[a-z]+;/g, "_").length <= 34, line);
  }
  const plan = flowTimeline("handoffs");
  const at = (to, layout) => {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    return flowState("handoffs", stage, to - plan.offsets[stage], { layout });
  };
  for (let to = 0; to <= plan.end; to++) {
    const [wide, after] = [at(to), at(to, "phone")];
    const frame = ({ caption, hide, off, active, about }) => [caption, hide, off, active, about];
    assert.deepEqual(frame(after), frame(wide));
    for (const [key, thing] of Object.entries(after.things))
      assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${to} ${key}`);
    if (to === 0) continue;
    // Each row a step adds, marks or lights stands whole in the room the held foot leaves (rowsFocus), at 360x780 and
    // at 390x844, wherever the reader stood. Who is active is read in the foot, so the list may be out of view.
    const before = at(to - 1, "phone");
    const rows = flowRows(before, after, { boxes, lanes }, heights);
    const look = (state, key) => `${state.things[key].show}|${state.things[key].is}|${state.active.includes(key)}`;
    const marked = ({ things, active }, key) => things[key].is || active.includes(key);
    const changed = Object.keys(after.things).filter((key) => after.things[key].show && marked(after, key)
      && look(before, key) !== look(after, key) && ![...names, "pointer"].includes(key));
    assert.ok(changed.length, `${to}: the step marks no row`);
    for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
      for (const top of [-900, -600, -300, 0, 200, 450]) {
        const screen = ([a, b]) => [top + a * scale, top + b * scale];
        const by = rowsFocus(Object.fromEntries(Object.entries(rows).map(([name, each]) =>
          [name, each && (Array.isArray(each[0]) ? each.map(screen) : screen(each))])), { above: 56, below });
        for (const key of changed) {
          const [, y] = after.things[key].at, h = heights[key];
          const [low, high] = screen([y - h / 2, y + h / 2]).map((v) => v - (by ?? 0));
          assert.ok(low >= 56 && high <= below, `${to} ${key} from ${top}: ${low}–${high}`);
        }
      }
    }
  }
});

test("on a phone Background Tools and MCP Loading stand their panels under the overview, a role over its lines", () => {
  // Wide, Context's rows are 680 and 600 wide, beside a 300-wide overview: at 390px the stage stood at 0.8, a receipt
  // cut at the view's edge. A phone draws its own layout, the same frames on a stage 336 wide: the panels stand under
  // the overview, a message's role over its lines, which wrap at 34 characters and never shrink. MCP Loading's servers
  // stand first, a line each that says when the server starts, its status in its box in the overview.
  const css = read("tools-walkthrough.css");
  const both = '.flow:is([data-flow="async"], [data-flow="mcp-loading"])';
  assert.ok(css.includes(`${both}[data-layout="phone"] .flow-stage { --row-width: 292px; }`));
  assert.ok(css.includes(`${both} .flow-said-lines > span { white-space: pre; }`));
  const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  // Each thing's height as the stylesheet draws it: a cell, a pill, a table's row 32, or a row of lines, 18 a line with
  // 8 of padding, and on a phone 22 more for the role over them.
  const heightOf = (body) => {
    const lines = body.includes("flow-said-lines")
      ? (body.split("flow-said-lines")[1].match(/<span>/g) ?? []).length : 1;
    const over = body.includes("is-over");
    if (body.includes("flow-cell") || body.includes("flow-pill")) return 26;
    if (body.includes("is-block")) return over ? 8 + 22 + 18 * lines : 8 + 18 * lines;
    if (body.includes("is-folded")) return 14 + 18 * lines;
    return body.includes("is-head") ? 24 : 32;
  };
  for (const id of ["async", "mcp-loading"]) {
    const html = flowMarkup(id, { layout: "phone" });
    const [width, height] = html.match(/class="flow-stage" style="width:(\d+)px;height:(\d+)px"/).slice(1).map(Number);
    const zoom = stageZoom(299, width, true);
    assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${id}: ${width}`);
    const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
    // The stage is as tall as its lowest box, as the page's follow reads the stage's scale from its height.
    assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height, id);
    const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)]
      .map(([, lane, d]) => ({ id: lane, d }));
    // A thing's body ends with its own element: a pill or a cell is a span, a row or a card a div of spans.
    const bodies = Object.fromEntries(html.split('data-thing="').slice(1).map((chunk) => {
      const body = chunk.slice(chunk.indexOf(">") + 1);
      const end = body.indexOf(body.startsWith("<span") ? "</div>" : "</div></div>");
      return [chunk.slice(0, chunk.indexOf('"')), body.slice(0, end)];
    }));
    const heights = Object.fromEntries(Object.entries(bodies).map(([key, body]) => [key, heightOf(body)]));
    // A phone's lines are 34 characters at most; a role stands over them. Background Tools' row for what it leaves
    // out has no role.
    for (const [key, body] of Object.entries(bodies)) {
      if (!body.includes("flow-said-lines")) continue;
      if (!body.includes("is-folded")) assert.match(body, /is-over/, `${id} ${key}`);
      const said = body.split('class="flow-said-lines">')[1];
      const lines = [...said.matchAll(/<span>((?:[^<]|<span class="flow-hit">[^<]*<\/span>)*)<\/span>/g)]
        .map(([, line]) => line.replace(/<[^>]+>/g, "").replace(/&quot;/g, "\"").replace(/&#39;/g, "'"));
      assert.ok(lines.every((line) => line.length <= 34), `${id} ${key}`);
    }
    const plan = flowTimeline(id);
    const at = (to, layout) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout });
    };
    const shared = [...html.matchAll(/data-part="([^"]+)" data-shared/g)].map(([, part]) => part);
    if (id === "async") assert.deepEqual(shared, ["detailContext", "detailLater"]);
    for (let to = 0; to <= plan.end; to++) {
      // The same frames as the wide layout: each caption, part and thing as it is there; only where it stands
      // differs, and a server's line says when it starts, so the table has no row of names. Panels a phone
      // stands in one place (`shares`) are hidden by turns, which the wide stage, with room for both, never does.
      const [wide, after] = [at(to), at(to, "phone")];
      const frame = ({ caption, hide, off, down, active, about, metrics }) =>
        [caption, hide.filter((part) => !shared.includes(part)), off, down, active, about, metrics];
      assert.deepEqual(frame(after), frame(wide));
      assert.deepEqual(Object.keys(wide.things).filter((key) => !(key in after.things)),
        id === "async" ? [] : ["head"]);
      for (const [key, thing] of Object.entries(after.things)) {
        assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${id} ${to} ${key}`);
        const [x, y] = thing.at;
        if (thing.show) assert.ok(x >= 0 && x <= width && y <= height, `${id} ${to} ${key}`);
      }
      if (to === 0) continue;
      // What a step changes stands in the room the held foot leaves (rowsFocus), at 360x780 and at 390x844, wherever
      // the reader stood: each row, card or pill it marks, shows, moves or makes the subject, its first two lines.
      // A mark a step clears may stand out of view: where all a step changes cannot show at once, the page goes, as
      // followRows does, to its effect, or else to what it marks.
      const before = at(to - 1, "phone");
      const rows = flowRows(before, after, { boxes, lanes }, heights);
      const marks = Object.keys(after.things).filter((key) => {
        const [was, now] = [before.things[key], after.things[key]];
        return now.show && (!was.show || String(was.at) !== String(now.at) || (now.is && now.is !== was.is)
          || (after.active.includes(key) && !before.active.includes(key)));
      }).map((key) => {
        const top = after.things[key].at[1] - heights[key] / 2;
        return [key, top, top + Math.min(heights[key], 40)];
      });
      assert.ok(rows || !marks.length, `${id} ${to}`);
      for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
        for (const top of [-600, -400, -200, 0, 150, 300, 450]) {
          const screen = ([a, b]) => [top + a * scale, top + b * scale];
          const by = rows
            ? rowsFocus({ span: screen(rows.span), end: rows.end && screen(rows.end),
              marks: rows.marks && screen(rows.marks) }, { above: 56, below }) : 0;
          for (const [key, a, b] of marks) {
            const [low, high] = screen([a, b]).map((y) => y - (by ?? 0));
            assert.ok(low >= 56 && high <= below, `${id} ${to} ${key} from ${top}: ${low}–${high}`);
          }
        }
      }
    }
  }
});

test("on a phone Retries, Remote agents and Grade a Code Fix stand their panels under the overview, long lines "
  + "wrapped", () => {
  // Each panel's rows are lines as they crossed a wire, a Session's messages or a patch's diff: on a phone they stand
  // under the overview, 292 wide, and a line longer than its row goes on under its start, indented, never shrunk.
  const css = read("tools-walkthrough.css");
  assert.match(css, /\.flow:is\(\[data-flow="retries"\], \[data-flow="remote-agents"\], \[data-flow="resolved"\]\)\[data-layout="phone"\] \.flow-stage \{\n {2}--row-width: 292px;\n\}/);
  const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  // A thing's height, from its markup: a row of the wire 14 and 18 a line, a diff 19 a line, a row of a table as its
  // style says.
  const heightOf = (body) => {
    if (body.startsWith('<div class="flow-line is-wire">'))
      return 14 + 18 * (body.match(/<span class="flow-said-lines">(.*?)<\/span><\/div>/s)[1].match(/<span/g) ?? []).length;
    if (body.startsWith('<div class="flow-diff">'))
      return [...body.matchAll(/<div class="flow-code([^"]*)"(?: style="height:(\d+)px")?/g)]
        .reduce((sum, [, , height]) => sum + Number(height ?? 19), 0);
    const [, row] = body.match(/^<div class="flow-line[^>]*height:(\d+)px/) ?? [];
    if (row) return Number(row);
    return [["is-empty", 32], ["flow-cell", 26], ["flow-answer", 46]].find(([name]) => body.includes(name))?.[1];
  };
  for (const [id, expected] of [["retries", []], ["remote-agents", []], ["resolved", []]]) {
    const html = flowMarkup(id, { layout: "phone" });
    const [width, height] = html.match(/class="flow-stage" style="width:(\d+)px;height:(\d+)px"/).slice(1).map(Number);
    const zoom = stageZoom(299, width, true);
    assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${id}: ${width}`);
    const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
    const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
    const bodies = Object.fromEntries(html.split('data-thing="').slice(1)
      .map((piece) => [piece.slice(0, piece.indexOf('"')), piece.slice(piece.indexOf(">") + 1)]));
    const heights = Object.fromEntries(Object.entries(bodies).map(([key, body]) => [key, heightOf(body)]));
    const panels = boxes.filter(({ box: [, , w] }) => w === 312);
    // No line of a row is longer than the row holds, 34 characters of 7.8px beside a 64px name or a 76px chip.
    for (const [key, body] of Object.entries(bodies)) {
      for (const [, text] of body.matchAll(/<span(?: class="is-\w+")?>([^<]*)<\/span>/g))
        for (const line of text.split("\n")) assert.ok(line.replace(/&[a-z]+;/g, "x").length <= 34, `${id} ${key}: ${line}`);
    }
    const plan = flowTimeline(id);
    const at = (to, layout) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout });
    };
    // Panels a phone stands in one place (`shares`), as Remote agents' parent's Context and its last row, are hidden
    // by turns, which the wide stage, with room for both, never does.
    const shared = [...html.matchAll(/data-part="([^"]+)" data-shared/g)].map(([, part]) => part);
    if (id === "remote-agents") assert.deepEqual(shared, ["told", "toldLater"]);
    for (let to = 0; to <= plan.end; to++) {
      // The same frames as the wide layout; only where a thing stands differs.
      const [wide, after] = [at(to), at(to, "phone")];
      const frame = ({ caption, hide, off, down, active, about, metrics }) =>
        [caption, hide.filter((part) => !shared.includes(part)), off, down, active, about, metrics];
      assert.deepEqual(frame(after), frame(wide));
      assert.deepEqual(Object.keys(wide.things).filter((key) => !(key in after.things)), expected);
      for (const [key, thing] of Object.entries(after.things)) {
        assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${id} ${to} ${key}`);
        if (!thing.show) continue;
        // Each row it shows stands whole in its panel, 12 clear of the panel's foot; what is no row, as the parent's
        // answer, stands in the overview over the panels.
        const [x, y] = thing.at;
        const panel = panels.find(({ box: [px, py, pw, ph] }) => x > px && x < px + pw && y > py && y < py + ph);
        if (!panel) {
          assert.ok(y + heights[key] / 2 < Math.min(...panels.map(({ box }) => box[1])), `${id} ${to} ${key}`);
          continue;
        }
        assert.ok(y + heights[key] / 2 <= panel.box[1] + panel.box[3] - 12, `${id} ${to} ${key}`);
        assert.ok(y <= height, `${id} ${to} ${key}`);
      }
      if (to === 0) continue;
      // The rows a step changes stand in the room the held foot leaves, at 360x780 and at 390x844, wherever the reader
      // stood: each whole, its first line to its last. A row that turns faint recedes, and need not stay in view.
      const before = at(to - 1, "phone");
      const rows = flowRows(before, after, { boxes, lanes }, heights);
      const look = (state, key) => `${state.things[key].show}|${state.things[key].is}|${state.active.includes(key)}`;
      const marks = Object.keys(after.things)
        .filter((key) => after.things[key].show && look(before, key) !== look(after, key) && after.things[key].is !== "is-faint")
        .map((key) => [key, after.things[key].at[1] - heights[key] / 2, after.things[key].at[1] + heights[key] / 2]);
      // Every step changes a row, or a part, or a readout above the stage.
      assert.ok(marks.length || rows || JSON.stringify(before.metrics) !== JSON.stringify(after.metrics), `${id} ${to}`);
      for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
        if (!rows) continue;
        for (const top of [-600, -400, -200, 0, 150, 300, 450]) {
          const screen = ([a, b]) => [top + a * scale, top + b * scale];
          const by = rowsFocus({ span: screen(rows.span), end: rows.end && screen(rows.end) }, { above: 56, below });
          for (const [key, a, b] of marks) {
            const [low, high] = screen([a, b]).map((y) => y - (by ?? 0));
            assert.ok(low >= 56 && high <= below, `${id} ${to} ${key} from ${top}: ${low}–${high}`);
          }
        }
      }
    }
  }
});

test("on a phone Retries stands the Loop beside the Model Client, so the reply's row and the Loop show "
  + "together", () => {
  // The Loop stood over the client, 60px higher than the room a phone leaves let it stand with the panel's last row:
  // where the client hands the Loop the reply, its 200 OK row stood half under the held foot (R19). A phone stands
  // the Loop beside the client, the Model API over it, and the frame names the Loop and lights the reply's row.
  const html = flowMarkup("retries", { layout: "phone" });
  const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  const boxes = [...html.matchAll(PART)].map(([, id, ...box]) => ({ id, box: box.map(Number) }));
  const box = (id) => boxes.find((part) => part.id === id).box;
  const [loop, client, api] = ["loop", "client", "api"].map(box);
  assert.ok(loop[1] === client[1] && loop[0] + loop[2] < client[0]);
  assert.ok(api[0] === client[0] && api[1] + api[3] < client[1]);
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, id, d]) => ({ id, d }));
  assert.deepEqual(lanes.filter(({ id }) => ["chat", "reply", "post", "answer"].includes(id)).map(({ d }) => d),
    [`M${loop[0] + loop[2]} 118H${client[0]}`, `M${client[0]} 134H${loop[0] + loop[2]}`,
      `M238 ${client[1]}V${api[1] + api[3]}`, `M262 ${api[1] + api[3]}V${client[1]}`]);
  const bodies = Object.fromEntries(html.split('data-thing="').slice(1)
    .map((piece) => [piece.slice(0, piece.indexOf('"')), piece.slice(piece.indexOf(">") + 1)]));
  const lines = (body) => body.match(/<span class="flow-said-lines">(.*?)<\/span><\/div>/s)[1].match(/<span/g) ?? [];
  const heights = Object.fromEntries(Object.entries(bodies).map(([key, body]) => [key, 14 + 18 * lines(body).length]));
  const plan = flowTimeline("retries");
  const at = (to) => {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    return flowState("retries", stage, to - plan.offsets[stage], { layout: "phone" });
  };
  const to = [...Array(plan.end + 1).keys()]
    .find((frame) => at(frame).caption === "The Model Client returns that reply; Loop never saw the two failures.");
  const [before, after] = [at(to - 1), at(to)];
  assert.ok(after.about.includes("loop") && after.active.includes("r200") && after.active.includes("reply"));
  const rows = flowRows(before, after, { boxes, lanes }, heights);
  const zoom = stageZoom(299, 336, true);
  const seen = { loop: [loop[1], loop[1] + loop[3]], ...Object.fromEntries(["r429", "r503", "r200"].map((key) =>
    [key, [after.things[key].at[1] - heights[key] / 2, after.things[key].at[1] + heights[key] / 2]])) };
  for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
    for (const top of [-600, -400, -200, 0, 150, 300]) {
      const screen = ([a, b]) => [top + a * scale, top + b * scale];
      const by = rowsFocus({ span: screen(rows.span), end: rows.end && screen(rows.end),
        adds: rows.adds && screen(rows.adds), marks: rows.marks && screen(rows.marks),
        brings: rows.brings && rows.brings.map(screen),
        shown: rows.shown && rows.shown.map(screen) }, { above: 56, below }) ?? 0;
      for (const [key, span] of Object.entries(seen)) {
        const [low, high] = screen(span).map((y) => y - by);
        assert.ok(low >= 56 && high <= below, `${key} from ${top} at ${scale}: ${low}–${high}`);
      }
    }
  }
});

test("on a phone a flow figure opens on what its first frame is about, and a frame that moves nothing keeps its subject", () => {
  // Each figure whose first frame names a part or a thing past a phone's view opens on it (R3-C8, R3-S5, N-E12): the
  // file Workspace Tools edits, the checkpoint Checkpoints opens, the harness. Shared Budget, The Improvement Loop,
  // Held-Out Tasks and Test the Grader have phone layouts of their own, their panels under their overviews
  // (book_evidence_figures, book_final_state).
  for (const [id, from, to] of [["workspace", 356, 1032], ["checkpoints", 356, 1032]]) {
    const focus = flowFocusAt(id, null, 0);
    assert.deepEqual(focus.span, [from, to], id);
    const at = followLeft(onPhone(focus), PHONE);
    assert.ok(at > 0 && shows(at, focus.head, Math.min(to, focus.head + 200)), `${id} ${at}`);
  }
  // Saved facts opens on the system prompt its first frame names, in Context (C5-01). A figure whose first frame names
  // nothing, as Compaction's and Retrieval's, opens at its left edge. Whichever way the reader comes back to the first
  // frame (its stage, Home, Replay), from wherever the view stands, it stands where the figure opens (C5-02, C5-04).
  assert.equal(flowState("memory", 0, 0).caption, "A conversation starts. Its Context holds only the system prompt.");
  const request = flowFocusAt("memory", null, 0);
  assert.deepEqual(request.span, [710, 710]);
  const opening = followLeft(onPhone(request), PHONE);
  assert.ok(opening > 0 && shows(opening, 710, 710), String(opening));
  for (const left of [0, 101, 388]) {
    assert.equal(flowOpening(onPhone(request), { ...PHONE, left }), opening);
    assert.equal(flowOpening(null, { ...PHONE, left }), 0);
  }
  for (const id of ["compaction", "retrieval"]) assert.equal(flowFocusAt(id, null, 0), null, id);
  const source = read("flow.mjs");
  assert.match(source, /if \(!earlier\) \{\n\s+const left = flowOpening\(screen, room\);\n\s+if \(Math\.abs\(left - viewport\.scrollLeft\) >= 1\)\n\s+viewport\.scrollTo/);
  // A figure taller than the screen first comes into view on its first frame's subject (flowSubjectRows): armed at
  // its first fit only where it names one and stands under the header, it looks once, where the page comes to rest
  // with its top at the header, and goes only down, as a step's change would; a step first ends it (R16-C1).
  assert.match(source, new RegExp(String.raw`follow\("open"\);\n\s+if \(current\.about\.length && `
    + String.raw`el\.getBoundingClientRect\(\)\.top > headerHeight\(\) \+ ARRIVED\)\n\s+`
    + String.raw`addEventListener\("scroll", rest, \{ passive: true \}\);`));
  assert.match(source, /const rest = \(\) => \{ clearTimeout\(resting\); resting = setTimeout\(firstView, 150\); \};/);
  assert.match(source, /if \(el\.getBoundingClientRect\(\)\.top > headerHeight\(\) \+ ARRIVED\) return;\n\s+seen\(\);/);
  assert.match(source, /if \(to !== null && to > scrollY\) stopRows = glidePage\(to, \{ on: drawing, instant: /);
  assert.match(source, /function go\(toStage, toFrame, mode, \{ follows = true \} = \{\}\) \{\n\s+seen\(\);/);
  // Checkpoints: the refused edit names the checkpoint's empty list of files, and the view goes there with the file's
  // two lines it finds, the row's start in view (R3-C2); the edit and its refusal are one frame (R22-C1).
  assert.equal(flowState("checkpoints", 0, 2).caption,
    "The first edit names text that occurs twice, so it is refused. Still nothing is saved.");
  const still = flowFocusAt("checkpoints", 1, 2, { nothing: 660, f5: 660, f15: 660 });
  assert.deepEqual(still.span, [364, 1024]);
  assert.ok(shows(followLeft(onPhone(still), { ...PHONE, left: 0 }) ?? 0, 356, 356 + 300));
});

test("on a phone a flow figure follows what the frame is about: what sends a line, and a row that lights", () => {
  // A line drawn from where its sender stands, on a figure drawn wide: in Sessions' wide stage the Loop sends the
  // request that fails along the line to the Model Client. The view stands on the Loop as the frame begins, so the
  // line is seen to leave it, and goes along the line to the Model Client. (Tracing played this on a phone until it
  // had a phone layout of its own, R16-C1.)
  const sent = flowFocusAt("sessions", 6, 7);
  assert.equal(flowState("sessions", 1, 0).caption,
    "Now the connection drops and stays down: the next request fails, and the run stops.");
  // A line is seen to come from the part it leaves, the Loop (R7-C2).
  assert.deepEqual([sent.last, sent.move], [[331, 331], { lane: "request", from: 454, to: 331, source: [454, 586] }]);
  const along = followPath(onPhone(sent), PHONE);
  assert.ok(shows(along.start, 454, 586) && shows(along.end, 331, 331), JSON.stringify(along));
  // Command Limits: a command's run lights the files it opens in the Workspace's panel, and the view ends on the
  // panel's left edge, the files' names whole; the test that is killed lights there too (R3-C1). Edit, Test, Fix's
  // first run lights no file: the view holds the Sandbox and the Workspace the line reaches (R8-C2). Its second run
  // opens the changed file, whose line 5 lights in the panel, and the view ends there as Commands' does: on a phone
  // the run lit only the overview, above the view, and nothing in view changed (R19-C1).
  const opened = Object.fromEntries(["file1", "file2", "file3", "file4", "saved"].map((key) => [key, 660]));
  for (const [to, caption] of [
    [1, "Tools runs them in the sandbox, with 10 seconds to finish. The test opens the two marked files."],
    [7, "Tools runs `grep` in the sandbox, where it opens the saved log."],
    [10, "At 1 second, Tools kills the test and every process it started."],
    [13, "This time the test ends by itself, after 2 seconds."]]) {
    const { offsets } = flowTimeline("commands");
    const stage = offsets.findLastIndex((offset) => offset <= to);
    assert.equal(flowState("commands", stage, to - offsets[stage]).caption, caption);
    const focus = flowFocusAt("commands", to - 1, to, opened);
    assert.deepEqual([focus.last, focus.head], [[364, 1024], 356], caption);
    assert.ok(shows(followLeft(onPhone(focus), PHONE) ?? 0, 356, 356 + 300), caption);
  }
  assert.equal(flowState("testloop", 0, 2).caption,
    "Tools runs the tests in the sandbox, on the code in `report_export.py`.");
  const ran = flowFocusAt("testloop", 1, 2);
  assert.deepEqual(ran.last, [264, 264]);
  assert.ok(shows(followLeft(onPhone(ran), PHONE) ?? 0, 208, 320));
  assert.equal(flowState("testloop", 3, 1).caption,
    "The test calls the changed code, which adds up the two expenses again.");
  const reran = flowFocusAt("testloop", 8, 9, { fixed: 660 });
  assert.ok(flowState("testloop", 3, 1).active.includes("fixed"));
  assert.deepEqual([reran.last, reran.head], [[364, 1024], 356]);
  assert.ok(shows(followLeft(onPhone(reran), PHONE) ?? 0, 356, 356 + 300));
  // Tool Search's "The search looks for that word in every tool’s name and description." changes only the Tools list,
  // whose rows it lights, and the view stayed on the request at 390 and 360: the rows are what the frame does, so the
  // view goes there (R8-04, safety and tools). The step before lands the search's call on Tools' head, so the view
  // goes there first.
  assert.equal(flowState("discovery", 1, 1).caption, "Tools runs `find_tools`, with the query “calendar”.");
  assert.equal(flowState("discovery", 1, 2).caption,
    "The search looks for that word in every tool’s name and description.");
  assert.deepEqual(flowFocusAt("discovery", 5, 6).span, [210, 210]);
  // Tool Search: as the runtime unwraps call_tool, the tool's row in Tools lights, with the pill that names it, while
  // the call's row in Context marks its name. The lit row counts as what the frame does, and the view goes back from
  // Context to the tool that runs (R3-06).
  for (const [to, tool, key] of [[11, "calendar_search", "use"], [14, "calendar_cancel", "cancel"]]) {
    const focus = flowFocusAt("discovery", to - 1, to, { [tool]: 384, [key]: 562 });
    assert.deepEqual(focus.span, [18, 402]);
    assert.ok(shows(followLeft(onPhone(focus), { ...PHONE, left: 400 }), 18, 402), tool);
  }
  // Durable execution: the call's row appears in the journal's panel as the line that saves it lands, so the view
  // goes on from the overview to the row's start, the call it names in view. When Process B reads the call, the view
  // stands on what it reads: attempt 1, and the result cell left empty. Its confirmation from the order system lands
  // in Tools, and the view comes back to the overview for it.
  const saved = flowFocusAt("durable", 0, 1, { row: 600, safe0: 128, tried0: 80 });
  assert.deepEqual([saved.last, saved.move], [[410, 1010], null]);
  assert.ok(shows(followLeft(onPhone(saved), PHONE), 410, 634), JSON.stringify(saved));
  const reads = flowFocusAt("durable", 6, 7, { tried1: 80, none: 158 });
  assert.match(flowState("durable", 3, 1).caption, /^It finds attempt 1 and no result: /);
  assert.deepEqual(reads.last, [762, 1000]);
  assert.ok(shows(followLeft(onPhone(reads), PHONE), 762, 1000));
  const confirmed = flowFocusAt("durable", 13, 14);
  assert.match(flowState("durable", 4, 3).caption, /^The order system has that operation ID already, /);
  assert.deepEqual(confirmed.move, { lane: "confirm", from: 236, to: 162, source: [236, 368] });
  assert.ok(shows(followPath(onPhone(confirmed), { ...PHONE, left: 292 }).end, 30, 368));
  // A trip that a view centered on it holds goes there at once; one whose source shows where the view ends needs
  // nothing more than the focus does.
  assert.deepEqual(followPath({ span: [500, 560], last: [500, 560], move: { source: [340, 360] } }, PHONE),
    { start: null, end: Math.round((340 + 560 - 346) / 2) });
  assert.deepEqual(followPath({ span: [100, 160], last: [100, 160], move: { source: [200, 220] } }, PHONE),
    { start: null, end: null });
  // The view goes with what travels, in step with it, and stops where it stops (figure-motion.mjs `panAlong`).
  assert.match(read("figure-motion.mjs"), /export function panAlong\(scroller, \{ start, end, share, done, wait = 0, on = scroller \}\)/);
  assert.match(read("flow.mjs"), /stopPan = panAlong\(viewport, \{ start, end: left \?\? start, wait, on: drawing,/);
  // Workspace Tools' calls reach the Workspace, and the lines they read light in its panel: the view ends on the
  // panel's left edge, so the lines show from their numbers (R4-C3).
  const lines = Object.fromEntries(["f4", "f5", "f15"].map((key) => [key, 660]));
  for (const to of [2, 5, 8]) {
    const focus = flowFocusAt("workspace", to - 1, to, lines);
    assert.deepEqual([focus.last, focus.head], [[364, 1024], 356], String(to));
    assert.ok(shows(followLeft(onPhone(focus), { ...PHONE, left: 0 }) ?? 0, 356, 356 + 300), String(to));
  }
  // Where the part does not fit with the rest, the view holds what it held before, without it.
  assert.equal(followLeft({ span: [300, 400], whole: [0, 600], last: [400, 400] }, PHONE), Math.round((700 - 346) / 2));
  assert.equal(followLeft({ span: [300, 400], whole: [250, 450], last: [400, 400] }, PHONE), Math.round((700 - 346) / 2));
  assert.equal(followLeft({ span: [300, 400], whole: [150, 400], last: [400, 400] }, PHONE), Math.round((550 - 346) / 2));
});

test("on a phone a scene of places goes with its pill, ends on a cascade's effects, and a tree follows a named path", () => {
  const view = { left: 0, width: 360 };
  // What fits shows whole; what already shows stays.
  assert.deepEqual(cellsFocus({ xs: [500, 600] }, view), { start: null, end: 550 });
  assert.equal(cellsFocus({ xs: [150, 200] }, view), null);
  // A pill that lands farther than the view shows starts the view at its source, then goes to where it lands (ML3-01).
  assert.deepEqual(cellsFocus({ xs: [100, 900], from: 100, to: 900 }, view), { start: 100, end: 900 });
  // Where it lands near its source, both show, and nothing pans.
  assert.deepEqual(cellsFocus({ xs: [100, 900, 200], from: 100, to: 200 }, view), { start: null, end: 150 });
  // A cascade ends on its effects: Teams' shutdown keeps both Stopped statuses in view, not the lead (ML3-02).
  assert.deepEqual(cellsFocus({ xs: [100, 500, 640], effects: [[500], [640]] }, view), { start: null, end: 570 });
  assert.deepEqual(cellsFocus({ xs: [100, 500, 1000], effects: [[500], [1000]] }, view), { start: null, end: 1000 });
  const diagrams = read("lesson-diagrams.mjs");
  // Without a pill, a cascade's first group is its cause; the effects are the groups after it.
  assert.match(diagrams, /const groups = \(after\.cascade \?\? \[\]\)\.slice\(transfers\.length \? 0 : 1\)/);
  // The scene goes with the pill once it is drawn, and a drag of the slider follows once, where it is let go.
  assert.match(diagrams, /if \(along && pill\) along\.pan\(pill\);/);
  assert.match(diagrams, /input\.addEventListener\("input", \(\) => manualSeek\(timelineSeek\(plan, Number\(input\.value\)\), \{ follows: false \}\)\);/);
  assert.match(diagrams, /input\.addEventListener\("change", \(\) => \{/);
  // A tree's frame that only names a path keeps the cells its lines join in view (R3-S4).
  assert.match(diagrams, /const marked = String\(after\.links\) === String\(before\.links\) \? \[\] : after\.links\.flatMap\(index => diagram\.links\[index\]\);/);
});

test("on a phone the view glides to what sets off far away, and the frame waits for it to arrive", () => {
  // A figure drawn wide, which a phone scrolls: the view stands at the stage's left, and in Sessions' wide stage the
  // request sets off along the line from the Loop, some 260px to the right. The view glides there over `travel`
  // rather than closing the gap in 50ms (ML4-02); Tracing played this until it had a phone layout of its own (R16-C1).
  const reply = flowFocusAt("sessions", 6, 7);
  assert.equal(flowState("sessions", 1, 0).caption,
    "Now the connection drops and stays down: the next request fails, and the run stops.");
  assert.equal(reply.move.lane, "request");
  const { start } = followPath(onPhone(reply), { ...PHONE, left: 0 });
  assert.ok(start > 200, String(start));
  assert.equal(GLIDE_FROM, 24);
  assert.equal(glideFor(0, start), MOTION.travel);
  assert.equal(glideFor(start, start - 20), 0);
  // Meanwhile the frame holds its motion: every change moves that much later, the pill's departure, the sentence and
  // the frame's end with it; a plan with nothing to wait for is the same plan.
  const plan = flowMotionPlan("sessions", 6, 7);
  const held = deferPlan(plan, MOTION.travel);
  assert.equal(deferPlan(plan, 0), plan);
  assert.deepEqual([held.wait, held.end, held.metrics],
    [MOTION.travel, plan.end + MOTION.travel, plan.metrics + MOTION.travel]);
  for (const [key, item] of Object.entries(plan.things))
    for (const time of ["depart", "land", "moment"].filter((name) => item[name] !== undefined))
      assert.equal(held.things[key][time], item[time] + MOTION.travel, `${key} ${time}`);
  for (const [part, at] of Object.entries(plan.parts)) assert.equal(held.parts[part], at + MOTION.travel, part);
  for (const [lane, item] of Object.entries(plan.lanes))
    for (const time of ["depart", "land"].filter((name) => item[name] !== undefined))
      assert.equal(held.lanes[lane][time], item[time] + MOTION.travel, `${lane} ${time}`);
  assert.ok(held.lanes[reply.move.lane].depart >= MOTION.travel);
  const motion = read("flow-motion.mjs");
  assert.match(motion, /const wait = plan\.wait \?\? 0;/);
  assert.match(motion, /crossfade\(caption, snapshot\.caption, wait, \{ apart: true \}\);/);
  // The plan held back is the frame's own, or that plan with its unseen lines hastened (hastenPlan) or its first
  // line drawn from where the room shows it (enterPlan).
  assert.match(read("flow.mjs"), /const paced = rows\.hasten \? hastenPlan\(own, rows\.hasten\) : rows\.enter \? enterPlan\(own, rows\.enter\) : own;\n {4}const final = deferPlan\(paced, wait\);\n {4}const end = motion\.enter\(final, snapshot\);/);
  // The glide eases from where the view stands to where the pill sets off, on the travel easing, a little each frame,
  // and only then goes with the pill; it keeps its time on the figure, so Pause holds it.
  assert.ok(Math.abs(eased(MOTION.travelEase, 0)) < 1e-6 && Math.abs(eased(MOTION.travelEase, 1) - 1) < 1e-6);
  const frames = [];
  const [raf, caf] = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame];
  globalThis.requestAnimationFrame = (step) => frames.push(step);
  globalThis.cancelAnimationFrame = () => {};
  try {
    const clock = { currentTime: 0, cancelled: false, cancel() { this.cancelled = true; } };
    const on = { animate: (keyframes, { duration }) => (assert.equal(duration, MOTION.travel), clock) };
    const scroller = { scrollLeft: 0 };
    let share = 0.5;
    const stop = panAlong(scroller,
      { start: 463, end: 200, wait: MOTION.travel, on, share: () => share, done: () => false });
    const seen = [];
    for (let time = 0; time < MOTION.travel; time += 16) {
      clock.currentTime = time;
      frames.shift()();
      seen.push(scroller.scrollLeft);
    }
    assert.ok(seen.every((x, i) => !i || (x >= seen[i - 1] && x - seen[i - 1] < 40)), seen.join(" "));
    assert.ok(seen.at(-1) > 440 && seen.at(-1) <= 463);
    // Paused, the clock stands still, and so does the view.
    frames.shift()();
    const paused = scroller.scrollLeft;
    frames.shift()();
    assert.equal(scroller.scrollLeft, paused);
    // Arrived, it goes with the pill: half its way, half of the way on to where it lands.
    clock.currentTime = MOTION.travel;
    for (let i = 0; i < 40; i++) frames.shift()();
    assert.ok(Math.abs(scroller.scrollLeft - (463 + (200 - 463) * share)) < 1, String(scroller.scrollLeft));
    stop();
    assert.ok(clock.cancelled);
  } finally {
    [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] = [raf, caf];
  }
  // A scene of places does the same: it holds its frame's motion while it glides (`hold`).
  const diagrams = read("lesson-diagrams.mjs");
  assert.match(diagrams, /const wait = glideFor\(scroller\.scrollLeft, start\);\n\s+return \{ wait, pan: \(pill\) => \{/);
  assert.match(diagrams, /const wait = Math\.max\(along\?\.wait \?\? 0, rows\?\.wait \?\? 0\);/);
  assert.match(diagrams, /const held = wait \? \{ \.\.\.paced, hold: Math\.max\(current\.hold \?\? 0, wait\) \} : paced;/);
});

test("on a phone a schedule keeps its clock and the bars a frame changes in view, and a tree goes along its path", () => {
  const view = { left: 0, width: 346 };
  // Where the clock and the bars already show, nothing moves.
  assert.equal(clockFocus({ clock: 200, bars: [[100, 160]] }, view), null);
  // The clock has passed the right edge; three runs and their verdict start at step 2, so the view starts there and
  // still holds the clock, rather than the clock a third in, which cut two of the runs and the verdict (R4-E2).
  assert.equal(clockFocus({ clock: 420, bars: [[150, 210], [220, 280], [290, 350], [160, 230]] }, view), 138);
  // The clock shows, but a new bar runs past the right edge: the view brings it in with the clock and the bar before
  // it (R4-C2).
  assert.equal(clockFocus({ clock: 290, bars: [[230, 300], [295, 370]] }, view), 218);
  // Where the bars and the clock cannot show together, the clock stands two thirds of the way in going forward.
  assert.equal(clockFocus({ clock: 900, bars: [[100, 160]] }, view), 900 - 346 * 2 / 3);
  const diagrams = read("lesson-diagrams.mjs");
  assert.match(diagrams, /const keys = current\.changed\.filter\(key => \{/);
  assert.match(diagrams, /const bars = keys\.map\(span\);/);
  // A bar wider than the view, as one that spans most of the axis can be, keeps its name and status pinned just inside
  // the view's left edge, so they show wherever the clock stands; the clock leaves it out, and a pill sent to or from
  // it goes straight across the rows, never to a part of it out of view (R5-S1).
  assert.match(diagrams, /const view = el\.querySelector\("\.lesson-diagram-scroll"\)\.clientWidth;/);
  assert.match(diagrams, /wide: cell\.getBoundingClientRect\(\)\.width > view,/);
  assert.match(diagrams, /cell\.classList\.toggle\("is-wide", wide\);/);
  assert.match(diagrams,
    /return cell\?\.classList\.contains\("schedule-bar"\) && !cell\.classList\.contains\("is-wide"\)/);
  assert.match(rule(read("lesson-diagrams.css"), ".schedule-bar.is-wide > :is(.diagram-name, .diagram-status)"),
    /^ position: sticky; left: 5px; $/);
  const motion = read("lesson-diagram-motion.mjs");
  assert.match(motion, /if \(cells\.get\(to\)\.classList\.contains\("is-wide"\)\) endX = across\(startX, b\);/);
  assert.match(motion, /else if \(cells\.get\(from\)\.classList\.contains\("is-wide"\)\) startX = across\(endX, a\);/);
  assert.match(diagrams, /const clock = guides\.left \+ time \/ diagram\.columns \* guides\.width, port = /);
  assert.match(diagrams, /let left = clockFocus\(\{ clock, bars \}, port\);/);
  // Where the bars a frame changes cannot all show with the clock, those its pills land on do: Steering's frame 6
  // ended with Request 2's "+ steering" cut at the view's edge, the bar its pill lands on (R6UI-1).
  const steering = { clock: 292, bars: [[34, 110], [190, 255], [84, 286], [294, 357]] };
  const all = clockFocus(steering, { left: 22, width: 331 });
  assert.ok(all !== null && 357 > all + 331 - 12, `${all}`);
  const lands = clockFocus({ clock: 292, bars: [[294, 357]] }, { left: 22, width: 331 });
  assert.ok(294 >= lands + 12 && 357 <= lands + 331 - 12 && 292 >= lands + 48, `${lands}`);
  // A bar wider than the view that a pill brings its status shows that status clear of the left fade: near the bar's
  // end the status goes with it, and Remote agents' frame 8 left "Waiting" cut under the fade beside "No." (R6UI-9).
  assert.match(diagrams, /const from = box\.right - status - 5;\n\s+return from >= at \+ EDGE_FADE \? null : \[from - \(EDGE_FADE - 12\), box\.right\];/);
  // Where a figure's last frame names a path wider than a phone shows, as c0 → c1 → c2 → c4 once was, the view stands
  // on its first part and goes along the path to its last, a travel for each line (R4-C1).
  assert.match(diagrams, /const \[start, end\] = \[scrollFor\(middle\(boxes\[0\]\)\), scrollFor\(middle\(boxes\.at\(-1\)\)\)\];/);
  assert.match(diagrams, /along = MOTION\.travel \* after\.links\.length;/);
  assert.match(diagrams, /stopPan = \(\) => \{ halt\(\); clock\.cancel\(\); \};/);
});

test("on a phone an event's data takes its whole row in Events, and an SSE event's JSON breaks after its commas", () => {
  const phone = block(read("request.css"), "@media (max-width: 600px)", ".rq-events li");
  assert.match(phone, /\.rq-events li \{ grid-template-columns: 64px 1fr;/);
  assert.match(phone, /\.rq-events li > span \{ grid-column: 1 \/ -1;/);
  // The request page, which never says SSE, names its rows "stream".
  assert.match(read("request-ui.mjs"), /row\.kind === "stream" \? fieldBreaks\(highlightJSON\(row\.detail\)\)/);
  assert.ok(read("highlight.mjs").includes('export const fieldBreaks = (markup) => markup.replace(/,(?![^<]*>)|(?<=<\\/span>):/g, "$&<wbr>");'));
  // An event's data that wraps hangs under its own start, as a raw line does.
  assert.match(read("request.css"), /\n\.rq-events li > span \{ padding-left: 2ch; text-indent: -2ch; \}/);
});

test("on a phone Programmatic Tools stands its two ways one under the other, and its last frame ends on both totals", () => {
  // At 390px the two ways stood side by side in a scene that scrolled inside its card, and the last frame, which
  // compares their totals, showed the program's way alone. A phone stands the ways one under the other, as wide as
  // the card, and under both a strip of the two totals that only a phone shows; the last frame ends on it.
  const css = read("lesson-diagrams.css");
  const phone = block(css, "@media (max-width: 600px)", ".diagram-program");
  assert.match(phone, /\[data-lesson-diagram="program"\] \.diagram-scene \{ min-width: 0; \}/);
  assert.match(phone, /\.diagram-program \{ grid-template-columns: minmax\(0, 1fr\); grid-template-rows: repeat\(7, auto\); \}/);
  assert.match(phone, /\.program-way\[data-way="r"\] \{ grid-row: 4 \/ span 3; \}/);
  assert.match(phone, /\.program-totals \{\n\s+display: grid; grid-row: 7;/);
  assert.match(rule(css, ".program-totals"), /display: none;/);
  // The strip holds each way's name over the count its own Context shows at the end.
  const last = lessonDiagramState("program", Infinity);
  const strip = lessonDiagramMarkup("program").match(/<div class="program-totals"[\s\S]*?<\/div>/)[0];
  const ways = [...strip.matchAll(/<span><span>([^<]+)<\/span><b>([^<]+)<\/b><\/span>/g)].map(([, way, count]) => [way, count]);
  assert.deepEqual(ways, [["One call at a time", last.cells["l-requests"].detail],
    ["One program", last.cells["r-requests"].detail]]);
  assert.deepEqual(ways.map(([, count]) => count), ["5 model requests", "2 model requests"]);
  // The last frame lights the two counts, then the strip, and the page ends there (followRows' ends).
  assert.deepEqual(last.cascade, [["l-requests"], ["r-requests"], ["totals"]]);
  assert.equal(last.cells.totals.tone, "active");
  assert.deepEqual(endsOf(last), ["totals"]);
});
