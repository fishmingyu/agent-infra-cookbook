import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { eased, GLIDE_FROM, glideFor, MOTION, panAlong } from "../book/learn/figure-motion.mjs";
import { flowFocusAt, flowMotionPlan, flowState, flowTimeline } from "../book/learn/flow.mjs";
import { deferPlan, flowOpening, followLeft, followPath } from "../book/learn/flow-motion.mjs";
import { moreOf } from "../book/learn/edges.mjs";
import { films } from "../book/learn/films.mjs";
import { leadSections, map } from "../book/learn/lead-ins.mjs";
import { cellsFocus, clockFocus, leastUnit } from "../book/learn/lesson-diagrams.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { everySetting, namedInBar, unnamedInBar } from "../book/learn/player.mjs";
import { emphasis } from "../book/learn/text.mjs";
import { LEAST_ZOOM, PHONE_QUERY, stageZoom } from "../book/learn/timeline.mjs";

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
  assert.match(flow, /drawing\.style\.zoom = stageZoom\(room, scene\.size\[0\], matchMedia\(PHONE_QUERY\)\.matches\)/);
  assert.match(flow, /drawing\.style\.setProperty\("--stage-zoom", zoom\);/);
  assert.match(read("lesson-diagrams.mjs"), /const zoom = stageZoom\(scroller\.clientWidth, least, phone\.matches, 1, 0\);/);
  // The design states the rule.
  assert.match(read("../../DESIGN.md").replace(/\s+/g, " "),
    /A flow figure stops shrinking where its smallest words, set at 13px, would stand under 11px on the screen/);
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
  for (const body of [phone, block(css, "@container (max-width: 560px)", "always-on")])
    assert.ok(!/data-diagram-tick[^{]*\{[^}]*visibility: hidden|diagram-status \{ visibility: hidden/.test(body), body);
  // Agent Swarm's axis spans only the run picked; on a phone a unit keeps the width every bar's name needs, and the
  // chart scrolls inside its card with the lanes' names pinned.
  assert.match(rule(css, ".ss-chart"), /overflow: hidden/);
  const knob = block(css, "@media (max-width: 600px)", ".ss-chart");
  assert.match(knob, /\.ss-chart \{ overflow-x: auto;/);
  assert.match(knob, /min-width: calc\(var\(--name-width\) \+ var\(--ss-span\) \* var\(--unit-min, 0px\)\)/);
  assert.match(knob, /\.ss-name \{\n {4}position: sticky; left: 0;[^}]*background: var\(--surface\); box-shadow: -16px 0 var\(--surface\);/);
  // Its names fade into the chart only once it has scrolled: at rest the "0" and every bar's start show whole.
  assert.match(knob, /\.ss-chart\[data-more~="left"\] \.ss-name::after \{/);
  assert.doesNotMatch(css, /(^|\n)\s*\.ss-name::after \{/);
  // Updates & Expiry's days keep a readable width on a phone and scroll inside the card under their keys.
  const days = block(read("lead-ins.css"), "@media (max-width: 600px)", ".ta-scroll");
  assert.match(days, /\.ta-scroll \{[^}]*overflow-x: auto/);
  assert.match(days, /\.ta-scroll > \* \{ min-width: 712px; \}/);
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
  // top of the part it reaches, so it never runs under a part (Sessions' save, turned on a phone).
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
    const markup = lessonResourcesMarkup({ ...lesson, resources: [item] });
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
  // Evolve's diff changes the end of its return line; on a phone that end wraps onto a line of its own.
  const lesson = (id) => course.lessons.find((item) => item.id === id);
  const evolve = lessonResourcesMarkup(lesson("evolve"));
  assert.match(evolve, /<pre><code>[\s\S]*1\.6[\s\S]*<\/code><\/pre>/);
  // Optimize's lineage is compact JSON, with no space to wrap at: each comma between fields is a place to break.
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
  // Evaluation's lost connection, a note under its idea, names the report's mark as code, which these rules set.
  const lesson = (id) => course.lessons.find((item) => item.id === id);
  const lost = lesson("eval").concepts.find((item) => item.title === "A lost connection");
  assert.match(emphasis(lost.text), /the report prints a hyphen, <code>-<\/code>/);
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
  for (const selector of ['.schedule-bar:is([data-cell="parent-wait"], [data-cell="serial-wait"])',
    '[data-lesson-diagram="retries"] .schedule-bar[data-cell^="attempt-"]',
    '[data-lesson-diagram="always-on"] .schedule-bar[data-cell^="asleep-"]', ".ss-bar.is-wait"])
    assert.match(rule(diagrams, selector), /var\(--fig-wait-fill\)/, selector);
  assert.doesNotMatch(diagrams, /--bar-fill: var\(--sunken\)/);
  // A pill in flight is the card's surface in a 1px accent ring, so it never melts into a bar of the accent's pale fill
  // it crosses or lands on (R5UI-4).
  const pill = rule(diagrams, ".diagram-transfer");
  assert.match(pill, /border: 1px solid var\(--accent\);/);
  assert.match(pill, /background: var\(--surface\);/);
  assert.match(pill, /padding: 3px 6px;/);
});

test("the Code and Run card's tabs are a workbench's, a lesson's part presses, and a unit's count keeps its column", () => {
  const styles = read("styles.css");
  // Underlined in the accent in the card's title band, as the workbenches' tabs are, never a raised pill (R5UI-15).
  assert.match(rule(styles, ".code-tabs"), /height: 52px;[^}]*border-bottom: 1px solid var\(--line\);[^}]*background: var\(--band\);/);
  assert.match(rule(styles, '.code-tabs [aria-selected="true"]'), /border-bottom-color: var\(--accent\);/);
  assert.doesNotMatch(read("stage.css"), /\.code-card \.code-tabs/);
  // Held down, the part at the end of a lesson's heading darkens under the press wash as every control does (R5UI-10).
  assert.match(rule(styles, ".lesson-part:active > .sf-part"), /linear-gradient\(var\(--press\), var\(--press\)\)/);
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
  assert.match(flow, /paint\(\);\n {4}stopPan\(\);\n {4}const wait = follows \? Math\.max\(follow\(mode\), followRows\(before, mode\)\) : 0;/);
  assert.match(flow, /const instant = mode === "open" \|\| motion\.reduced\.matches;/);
  assert.match(flow, /viewport\.scrollTo\(\{ left, behavior: instant \? "instant" : "smooth" \}\)/);
  assert.match(flow, /if \(!opening\) return;\n\s+rule\(current\);\n\s+follow\("open"\);/);
  assert.match(flow, /seek\(timelineSeek\(plan, Number\(event\.target\.value\)\), \{ follows: false \}\);/);
  assert.match(flow, /addEventListener\("change", \(event\) => \{\n\s+if \(!timeline \|\| !event\.target\.matches\('input\[type="range"\]'\)\) return;\n\s+follow\("jump"\);\n\s+const from = prior\(\);\n\s+if \(from\) followRows\(stateFor\(scene, from\.stage, from\.frame\), "jump"\);/);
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
  // Compaction draws each request to scale, wider than a phone shows. Its rows keep their names pinned at the card's
  // left edge, on their own fill, while the bars scroll under them, and only its right edge fades (R01).
  const css = read("tools-walkthrough.css");
  assert.match(rule(css, ".flow-part.is-side > :is(.flow-name, .flow-rowname)"),
    /position: sticky; left: calc\(-20px \/ var\(--stage-zoom, 1\)\); z-index: 1; align-self: stretch;/);
  assert.match(css, /\.flow-viewport:has\(\.flow-part\.is-side\)\[data-more="left"\] \{ mask-image: none; \}/);
  // The view keeps what the frame acts on right of the names (`inset`), and needs no part's name of its own.
  const flow = read("flow.mjs");
  assert.match(flow, /const inset = Math\.max\(0, \.\.\.\[\.\.\.el\.querySelectorAll\("\.flow-part\.is-side > :first-child"\)\]/);
  assert.match(flow, /head: inset \? undefined : at\(focus\.head\)/);
  // Each frame names the stretch of the bars it changes, by its x: the view keeps its start right of the names, and
  // as much of it as the view holds: the mark compaction starts at, the summary the model writes, the Session's
  // summary, the window the uncompacted request passes, the room the compacted one still has.
  const at = (tokens) => 170 + tokens * 0.034;
  const PINNED = { ...PHONE, max: 950 * 0.8 + 40 - 346, inset: 92 };
  const stretches = {};
  let left = 0;
  for (let to = 1; to <= flowTimeline("compaction").end; to++) {
    const focus = flowFocusAt("compaction", to - 1, to);
    assert.ok(focus && focus.move === null, String(to));
    left = followLeft({ ...onPhone(focus), head: undefined }, { ...PINNED, left }) ?? left;
    const [from, end] = onPhone(focus).last;
    assert.ok(from >= left + 92 && Math.min(end, from + 346 - 104 - 48) <= left + 346,
      `${to}: ${from}–${end} from ${left}`);
    stretches[to] = focus.last;
  }
  assert.equal(flowState("compaction", 0, 5).caption, "One request passes the mark where compaction starts.");
  assert.equal(stretches[5][0], at(16000));
  assert.equal(flowState("compaction", 1, 3).caption, "Session saves the summary.");
  assert.deepEqual(stretches[9], [734, 768]);
  // Then the summary takes the turn's place at the start of the compacted request, which the phone shows next.
  assert.equal(flowState("compaction", 1, 4).caption, "In the request it takes that turn’s place.");
  assert.ok(stretches[10][0] < stretches[9][0], stretches[10]);
  assert.equal(flowState("compaction", 2, 2).caption, "Not compacted, the request passes the window and is refused.");
  assert.equal(stretches[13][0], at(20000));
  assert.equal(stretches[14][1], at(20000));
  // Saved Facts' rows are as wide as their panel: listing the fact in Conversation 2 keeps the panel's left edge, its
  // role chips and each row's start in view (R09), and so does Use the fact's last frame, which lights a row in two
  // panels.
  const rows = { said: 560, call: 560, result: 560, listed: 560, copy: 560, fact: 560, asked: 560, answer: 560 };
  for (const [from, to] of [[9, 10], [13, 14]]) {
    const focus = flowFocusAt("memory", from, to, rows);
    assert.equal(focus.head, 400);
    const at = followLeft(onPhone(focus), PHONE);
    assert.ok(shows(at, 400, 430 + 84), `${to}: ${at}`);
  }
  // A row that lands in a panel as the line into the part the panel magnifies lands is what the frame finishes
  // with: the remembered request, the call and its result, the question and the answer stand from the panel's left
  // edge, not from the load line's end in Context, which would cut each after a word (Q01).
  for (const [to, caption] of [[1, "The user asks for a preference to be remembered."], [11, "The user asks a question."],
    [13, "The model answers in one sentence."]]) {
    const stage = flowTimeline("memory").offsets.findLastIndex((offset) => offset <= to);
    assert.equal(flowState("memory", stage, to - flowTimeline("memory").offsets[stage]).caption, caption);
    const focus = flowFocusAt("memory", to - 1, to, rows);
    assert.deepEqual([focus.last[0], focus.head], [430, 400], caption);
    assert.ok(shows(followLeft(onPhone(focus), { ...PHONE, left: 144 }), 400, 430 + 84), caption);
  }
  assert.deepEqual(flowFocusAt("memory", 4, 5, rows).last, [430, 990]);
  // Workspace's refused edit names line 15, in reminders(): the view keeps line 15 and the file's name whole (R3-C8).
  assert.equal(flowState("workspace", 2, 2).caption,
    "That text is also on line 15, in reminders(), so nothing is written.");
  const refused = flowFocusAt("workspace", 10, 11, { l15: 180, askEdit: 200 });
  assert.ok(shows(followLeft(onPhone(refused), { ...PHONE, left: 115 }) ?? 115, 20, 245));
});

test("on a phone Branches draws its tree narrower, so the two messages both sessions share show whole together", () => {
  // Frame 5 says both sessions share the first two messages. At 0.8 a phone's view, 346px with a 28px fade at its
  // right, held only the first of two cards 200 wide, 250 apart: "assistant F…" stood under the fade (R10C-02).
  const desktop = flowState("branches", 0, 4), phone = flowState("branches", 0, 4, { layout: "phone" });
  assert.equal(phone.caption, "Both sessions share the first two messages, “Write a toast” and “First draft”.");
  assert.deepEqual(phone.about, ["u1", "a1"]);
  const [u1, a1] = [desktop.things.u1.at[0], desktop.things.a1.at[0]];
  assert.ok((a1 - u1 + 200) * 0.8 > 346 - 28);
  // The phone's layout is the same tree, frame by frame, drawn narrower: cards 136 wide, 40 apart, each role over its
  // words, the lines from one card's edge to the next.
  const plan = flowTimeline("branches");
  for (let to = 0; to <= plan.end; to++) {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to), frame = to - plan.offsets[stage];
    const [wide, narrow] = [flowState("branches", stage, frame), flowState("branches", stage, frame, { layout: "phone" })];
    assert.deepEqual([narrow.caption, narrow.hide, narrow.off, narrow.about], [wide.caption, wide.hide, wide.off, wide.about]);
    for (const [key, thing] of Object.entries(wide.things))
      assert.deepEqual([narrow.things[key].show, narrow.things[key].is], [thing.show, thing.is], `${to} ${key}`);
  }
  const css = read("tools-walkthrough.css");
  assert.match(css, /\.flow\[data-flow="branches"\]\[data-layout="phone"\] \.flow-card\.is-message \{ width: 136px; \}/);
  assert.match(css, /\[data-layout="phone"\] \.flow-card\.is-message \.flow-row \{\n {2}flex-direction: column;/);
  const [p1, p2] = [phone.things.u1.at[0], phone.things.a1.at[0]];
  assert.equal(p2 - p1, 136 + 40);
  // However the reader reaches frame 5, by a step, Play or a seek from any frame, and wherever the view stood, it
  // shows both cards whole, clear of the fade: the stage is 744 wide, at 0.8 after 20px of padding.
  const widths = { u1: 136, a1: 136, u2: 136, a2: 136, u3: 136, a3: 136, first: 92, second: 92 };
  const view = { width: 346, max: 744 * 0.8 + 40 - 346 };
  const screen = (x) => 20 + x * 0.8;
  const onScreen = (focus) => ({ ...focus, span: focus.span.map(screen), whole: (focus.whole ?? focus.span).map(screen),
    last: focus.last.map(screen), head: screen(focus.head), move: focus.move && { ...focus.move, source: focus.move.source.map(screen) } });
  for (let from = 0; from <= plan.end; from++) {
    if (from === 4) continue;
    for (const left of [0, view.max / 2, view.max]) {
      const at = followLeft(onScreen(flowFocusAt("branches", from, 4, widths, { layout: "phone" })), { ...view, left }) ?? left;
      assert.ok(screen(p1 - 68) >= at && screen(p2 + 68) <= at + 346 - 28, `from ${from}, left ${left}: ${at}`);
    }
  }
  // A phone draws it so from the start, and the figure is drawn again where the screen crosses a phone's width.
  const flow = read("flow.mjs");
  assert.match(flow, /FLOWS\[id\]\?\.layouts\?\.phone && globalThis\.matchMedia\?\.\(PHONE_QUERY\)\.matches \? "phone" : undefined/);
  assert.match(flow, /phone\.addEventListener\("change", redraw\);/);
});

test("on a phone a flow figure opens on what its first frame is about, and a frame that moves nothing keeps its subject", () => {
  // Each figure whose first frame names a part or a thing past a phone's view opens on it (R3-C8, R3-S5, N-E12): the
  // user's task in Workspace Tools' Context, the harness, the parent run, the system prompt.
  for (const [id, from, to] of [["workspace", 875, 875], ["final-state", 780, 1020], ["budget", 420, 650],
    ["optimize", 310, 690]]) {
    const focus = flowFocusAt(id, null, 0);
    assert.deepEqual(focus.span, [from, to], id);
    const at = followLeft(onPhone(focus), PHONE);
    assert.ok(at > 0 && shows(at, focus.head, Math.min(to, focus.head + 200)), `${id} ${at}`);
  }
  // Sessions opens on the recorded request its first frame names, in Context and Session (C5-01). A figure whose
  // first frame names nothing, as Compaction's and Retrieval's, opens at its left edge. Whichever way the reader comes
  // back to the first frame (its stage, Home, Replay), from wherever the view stands, it stands where the figure
  // opens (C5-02, C5-04).
  const request = flowFocusAt("sessions", null, 0);
  assert.deepEqual(request.span, [786, 786]);
  const opening = followLeft(onPhone(request), PHONE);
  assert.ok(opening > 0 && shows(opening, 786, 786), String(opening));
  for (const left of [0, 101, 388]) {
    assert.equal(flowOpening(onPhone(request), { ...PHONE, left }), opening);
    assert.equal(flowOpening(null, { ...PHONE, left }), 0);
  }
  for (const id of ["compaction", "retrieval"]) assert.equal(flowFocusAt(id, null, 0), null, id);
  const source = read("flow.mjs");
  assert.match(source, /if \(!from\) \{\n\s+const left = flowOpening\(screen, room\);\n\s+if \(Math\.abs\(left - viewport\.scrollLeft\) >= 1\)\n\s+viewport\.scrollTo/);
  // Checkpoints: "The copy is still the file as checkpoint 1 found it" changes nothing; it names Checkpoint 1, and
  // the view goes back to it from the Workspace (R3-C2).
  const twelfth = flowTimeline("checkpoints").offsets.findLastIndex((offset) => offset <= 12);
  assert.equal(flowState("checkpoints", twelfth, 12 - flowTimeline("checkpoints").offsets[twelfth]).caption,
    "The copy is still the file as checkpoint 1 found it.");
  const still = flowFocusAt("checkpoints", 11, 12);
  assert.deepEqual(still.span, [20, 280]);
  assert.ok(shows(followLeft(onPhone(still), { ...PHONE, left: 311 }) ?? 311, 20, 280));
});

test("on a phone a flow figure follows what the frame is about: what sends a line, and a row that lights", () => {
  // A line drawn from where a thing appears: Hooks' reply appears in the Loop as the call line draws to Tools. The
  // view stands on the Loop as the frame begins, so the reply is seen, and goes along the line to Tools.
  const sent = flowFocusAt("hooks", 11, 12);
  const hooksAt = flowTimeline("hooks").offsets.findLastIndex((offset) => offset <= 12);
  assert.equal(flowState("hooks", hooksAt, 12 - flowTimeline("hooks").offsets[hooksAt]).caption,
    "Loop has the model’s reply: two tool calls.");
  // A line is seen to come from the part it leaves, the Loop (R7-C2).
  assert.deepEqual([sent.span, sent.last, sent.move], [[135, 790], [790, 790],
    { lane: "call", from: 250, to: 790, source: [20, 250] }]);
  const along = followPath(onPhone(sent), PHONE);
  assert.ok(shows(along.start, 135, 250) && shows(along.end, 790, 790), JSON.stringify(along));
  // Commands: the import line reaches /bin/sh and the verdict appears there; the view holds both (R3-C1). It sets
  // off from the Workspace, "the code, its tests", which a phone never showed (R7-C2): the view starts there and goes
  // with the line to the shell. The search of the saved log sets off from the Workspace too.
  for (const [to, caption] of [[3, "The tests import the code, and one fails."],
    [13, "The search reads the saved log, and the row is there."], [17, "The test needs 2 seconds."],
    [22, "The test passes after 2 seconds."]]) {
    const { offsets } = flowTimeline("commands");
    const stage = offsets.findLastIndex((offset) => offset <= to);
    assert.equal(flowState("commands", stage, to - offsets[stage]).caption, caption);
    const focus = flowFocusAt("commands", to - 1, to, { failing: 120, hit: 200, slow: 120, done: 120 });
    const at = followLeft(onPhone(focus), { ...PHONE, left: 511 });
    assert.ok(shows(at, 490, 720), `${caption} ${at}`);
    assert.deepEqual(focus.move.source, [830, 1020], caption);
    const path = followPath(onPhone(focus), { ...PHONE, left: 0 });
    assert.ok(shows(path.start, 830, 1020) && shows(path.end, 490, 720), `${caption} ${JSON.stringify(path)}`);
  }
  // Test Loop draws the run and the import at once ("The tests run in the sandbox and import the code", frames 3 and
  // 11): the view went along the run from Tools and never showed the Workspace on a phone. Of two lines drawn at once
  // it goes along the one whose source stands farther out of what shows, here the import from the Workspace (R8-C2).
  for (const to of [2, 10]) {
    assert.deepEqual(flowFocusAt("testloop", to - 1, to, {}, { view: [0, 395] }).move,
      { lane: "reads", from: 744, to: 670, source: [744, 1020] }, String(to));
    assert.equal(flowFocusAt("testloop", to - 1, to, {}, { view: [600, 995] }).move.lane, "run", String(to));
  }
  // Tool Search's "The search reads every name and description." changes only the Tools list it lights, and the view
  // stayed on the request at 390 and 360: the frame names it, so the view goes there (R8-04, safety and tools).
  assert.deepEqual(flowFocusAt("discovery", 4, 5).span, [20, 500]);
  // Tool Search: as the runtime runs a tool, its row in Tools lights while its result appears in Context. The lit
  // row counts as what the frame does, and the view goes back from Context to the tool that runs (R3-06).
  for (const [to, tool, key] of [[10, "calendar_search", "ran"], [12, "calendar_cancel", "cancelled"]]) {
    const focus = flowFocusAt("discovery", to - 1, to, { [tool]: 440, [key]: 440 });
    assert.deepEqual(focus.span, [40, 1000]);
    assert.ok(shows(followLeft(onPhone(focus), { ...PHONE, left: 400 }), 20, 300), tool);
  }
  // Durable execution: the order system's reply travels back to the worker, farther than the view shows. The view
  // stands with the order system as the reply leaves, then goes with it to the worker (ML3-01), ending with the whole
  // of Tools, where it lands, in view; where the source already shows, it starts from where it stands.
  const reply = flowFocusAt("durable", 3, 4);
  assert.deepEqual(reply.move, { key: "memo", from: 882, to: 170, source: [882, 882] });
  const back = followPath(onPhone(reply), { ...PHONE, left: 0 });
  assert.equal(back.start, Math.min(PHONE.max, Math.round(20 + 882 * 0.8 - 173)));
  assert.ok(shows(back.end, ...reply.whole) && shows(back.end, 170, 296), JSON.stringify([back, reply.whole]));
  assert.deepEqual(followPath(onPhone(reply), { ...PHONE, left: 515 }).start, 515);
  // A trip that a view centered on it holds goes there at once; one whose source shows where the view ends needs
  // nothing more than the focus does.
  assert.deepEqual(followPath({ span: [500, 560], last: [500, 560], move: { source: [340, 360] } }, PHONE),
    { start: null, end: Math.round((340 + 560 - 346) / 2) });
  assert.deepEqual(followPath({ span: [100, 160], last: [100, 160], move: { source: [200, 220] } }, PHONE),
    { start: null, end: null });
  // The view goes with what travels, in step with it, and stops where it stops (figure-motion.mjs `panAlong`).
  assert.match(read("figure-motion.mjs"), /export function panAlong\(scroller, \{ start, end, share, done, wait = 0, on = scroller \}\)/);
  assert.match(read("flow.mjs"), /stopPan = panAlong\(viewport, \{ start, end: left \?\? start, wait, on: drawing,/);
  // Workspace tools' calls land in the Workspace: the line's span holds the part it lands in, so the Workspace's name
  // and line numbers show whole with the line's end, not cut under the left fade (R4-C3).
  for (const to of [2, 6, 10, 15]) {
    const focus = flowFocusAt("workspace", to - 1, to);
    assert.deepEqual([focus.last, focus.whole], [[290, 290], [20, 290]], String(to));
    assert.ok(shows(followLeft(onPhone(focus), { ...PHONE, left: 317 }) ?? 317, 20, 290), String(to));
  }
  // Where the part does not fit with the rest, the view holds what it held before, without it.
  assert.equal(followLeft({ span: [300, 400], whole: [0, 600], last: [400, 400] }, PHONE), Math.round((700 - 346) / 2));
  assert.equal(followLeft({ span: [300, 400], whole: [250, 450], last: [400, 400] }, PHONE), Math.round((700 - 346) / 2));
  assert.equal(followLeft({ span: [300, 400], whole: [150, 400], last: [400, 400] }, PHONE), Math.round((550 - 346) / 2));
  // Final state's Oslo task names its subject, the task, once the receipts have glided back into the folder written
  // afresh for it, which the frame before names: the task pill shows whole, not cut to "…eipt" (R4-E3).
  const oslo = flowFocusAt("final-state", 14, 15, { task2: 230 });
  const offsets = flowTimeline("final-state").offsets, stage = offsets.findLastIndex((offset) => offset <= 14);
  assert.deepEqual(flowState("final-state", stage, 14 - offsets[stage]).about, ["folder"]);
  assert.deepEqual(flowState("final-state", stage, 15 - offsets[stage]).about, ["task2"]);
  assert.equal(oslo.last[1] - oslo.last[0], 230);
  assert.ok(shows(followLeft(onPhone(oslo), { ...PHONE, left: 526 }), ...oslo.last));
  // Tracing's retry is the span the sentence names: the view stands on it in the journal, not on the reply in the
  // Reader, which had left model.attempt 2 off the screen (R5-E5).
  const tracing = flowTimeline("tracing").offsets, at = tracing.findLastIndex((offset) => offset <= 11);
  const retry = flowState("tracing", at, 11 - tracing[at]);
  assert.equal(retry.caption, "The retry is a span of its own beside it, and gets a response.");
  assert.deepEqual(retry.about, ["try2"]);
  const span = flowFocusAt("tracing", 10, 11, { try2: 190 });
  assert.equal(span.last[1] - span.last[0], 190);
  assert.ok(shows(followLeft(onPhone(span), { ...PHONE, left: 336 }) ?? 336, ...span.last));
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
  // A tree's frame that only names a path keeps the cells its lines join in view (R3-S4, self-edit's last frame).
  assert.match(diagrams, /const marked = String\(after\.links\) === String\(before\.links\) \? \[\] : after\.links\.flatMap\(index => diagram\.links\[index\]\);/);
});

test("on a phone the view glides to a pill that sets off far away, and the frame waits for it to arrive", () => {
  // Durable approvals' "Kim approves": the view stands on the Loop, and Kim's decision sets off from the app, where
  // she reviews, some 460px to the right. The view glides there over `travel` rather than closing the gap in 50ms
  // (ML4-02).
  const kim = flowFocusAt("approvals", 8, 9);
  const offsets = flowTimeline("approvals").offsets, stage = offsets.findLastIndex((offset) => offset <= 9);
  assert.match(flowState("approvals", stage, 9 - offsets[stage]).caption, /^Kim approves order 41/);
  const { start } = followPath(onPhone(kim), { ...PHONE, left: 0 });
  assert.ok(start > 400, String(start));
  assert.equal(GLIDE_FROM, 24);
  assert.equal(glideFor(0, start), MOTION.travel);
  assert.equal(glideFor(start, start - 20), 0);
  // Meanwhile the frame holds its motion: every change moves that much later, the pill's departure, the sentence and
  // the frame's end with it; a plan with nothing to wait for is the same plan.
  const plan = flowMotionPlan("approvals", 8, 9);
  const held = deferPlan(plan, MOTION.travel);
  assert.equal(deferPlan(plan, 0), plan);
  assert.deepEqual([held.wait, held.end, held.metrics],
    [MOTION.travel, plan.end + MOTION.travel, plan.metrics + MOTION.travel]);
  for (const [key, item] of Object.entries(plan.things))
    for (const time of ["depart", "land", "moment"].filter((name) => item[name] !== undefined))
      assert.equal(held.things[key][time], item[time] + MOTION.travel, `${key} ${time}`);
  for (const [part, at] of Object.entries(plan.parts)) assert.equal(held.parts[part], at + MOTION.travel, part);
  assert.ok(held.things[kim.move.key].depart >= MOTION.travel);
  const motion = read("flow-motion.mjs");
  assert.match(motion, /const wait = plan\.wait \?\? 0;/);
  assert.match(motion, /crossfade\(caption, snapshot\.caption, wait, \{ apart: true \}\);/);
  assert.match(read("flow.mjs"), /return motion\.enter\(deferPlan\(own, wait\), snapshot\);/);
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
  // Resolved's gold patch: the clock has passed the right edge; the three runs and draft 2's Valid start at step 2,
  // so the view starts there and still holds the clock, rather than the clock a third in, which cut Run 1, Run 2
  // and Valid (R4-E2).
  assert.equal(clockFocus({ clock: 420, bars: [[150, 210], [220, 280], [290, 350], [160, 230]] }, view), 138);
  // Evolve: the clock shows, but c3's new bar runs past the right edge: the view brings it in with the clock and
  // c3's diff before it (R4-C2).
  assert.equal(clockFocus({ clock: 290, bars: [[230, 300], [295, 370]] }, view), 218);
  // Where the bars and the clock cannot show together, the clock stands two thirds of the way in going forward.
  assert.equal(clockFocus({ clock: 900, bars: [[100, 160]] }, view), 900 - 346 * 2 / 3);
  const diagrams = read("lesson-diagrams.mjs");
  assert.match(diagrams, /const bars = current\.changed\.map\(key => cellNodes\.get\(key\)\)/);
  // A bar wider than the view, as Evolve's archive is, keeps its name and status pinned just inside the view's left
  // edge, so "Best so far · c5 · 93.3%" shows wherever the clock stands; the clock leaves it out, and a pill sent to or
  // from it goes straight across the rows, never to a part of it out of view (R5-S1).
  assert.match(diagrams, /const view = el\.querySelector\("\.lesson-diagram-scroll"\)\.clientWidth;/);
  assert.match(diagrams, /wide: cell\.getBoundingClientRect\(\)\.width > view,/);
  assert.match(diagrams, /cell\.classList\.toggle\("is-wide", wide\);/);
  assert.match(diagrams,
    /\.filter\(cell => cell\?\.classList\.contains\("schedule-bar"\) && !cell\.classList\.contains\("is-wide"\)/);
  assert.match(rule(read("lesson-diagrams.css"), ".schedule-bar.is-wide > :is(.diagram-name, .diagram-status)"),
    /^ position: sticky; left: 5px; $/);
  const motion = read("lesson-diagram-motion.mjs");
  assert.match(motion, /if \(cells\.get\(to\)\.classList\.contains\("is-wide"\)\) endX = across\(startX, b\);/);
  assert.match(motion, /else if \(cells\.get\(from\)\.classList\.contains\("is-wide"\)\) startX = across\(endX, a\);/);
  assert.match(diagrams, /const left = clockFocus\(\{ clock: guides\.left \+ time \/ diagram\.columns \* guides\.width, bars \},/);
  // An agent that edits itself's last frame names the path c0 → c1 → c2 → c4, wider than a phone shows: the view
  // stands on c0 and goes along the path to c4, a travel for each line (R4-C1).
  assert.match(diagrams, /const \[start, end\] = \[scrollFor\(middle\(boxes\[0\]\)\), scrollFor\(middle\(boxes\.at\(-1\)\)\)\];/);
  assert.match(diagrams, /along = MOTION\.travel \* after\.links\.length;/);
  assert.match(diagrams, /stopPan = \(\) => \{ halt\(\); clock\.cancel\(\); \};/);
});

test("on a phone an event's data takes its whole row in Events, and an SSE event's JSON breaks after its commas", () => {
  const phone = block(read("request.css"), "@media (max-width: 600px)", ".rq-events li");
  assert.match(phone, /\.rq-events li \{ grid-template-columns: 64px 1fr;/);
  assert.match(phone, /\.rq-events li > span \{ grid-column: 1 \/ -1;/);
  // The request page, which never says SSE, names its rows "stream"; Streaming, which explains SSE, names them so.
  for (const [file, kind] of [["request-ui.mjs", "stream"], ["stream-replay.mjs", "SSE"]])
    assert.match(read(file), new RegExp(`row\\.kind === "${kind}" \\? fieldBreaks\\(highlightJSON\\(row\\.detail\\)\\)`));
  assert.ok(read("highlight.mjs").includes('export const fieldBreaks = (markup) => markup.replace(/,(?![^<]*>)|(?<=<\\/span>):/g, "$&<wbr>");'));
  // An event's data that wraps hangs under its own start, as a raw line does.
  assert.match(read("request.css"), /\n\.rq-events li > span \{ padding-left: 2ch; text-indent: -2ch; \}/);
});
