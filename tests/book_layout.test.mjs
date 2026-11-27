import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { flowFocusAt, flowState, flowTimeline } from "../book/learn/flow.mjs";
import { followLeft } from "../book/learn/flow-motion.mjs";
import { leadSections, map } from "../book/learn/lead-ins.mjs";
import { leastUnit } from "../book/learn/lesson-diagrams.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { namedInBar, unnamedInBar } from "../book/learn/player.mjs";
import { PHONE_QUERY, stageZoom } from "../book/learn/timeline.mjs";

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

test("a figure's stage scales to its card from a tablet up, and scrolls inside it only on a phone", () => {
  assert.equal(PHONE_QUERY, "(max-width: 600px)");
  // At about 1100px a 1040-wide stage has some 770 of room: it is scaled to fit, with no least zoom.
  assert.equal(stageZoom(770, 1040, false), 770 / 1040);
  assert.equal(stageZoom(655, 1040, false), 655 / 1040);
  assert.equal(stageZoom(1200, 1040, false), 1);
  // On a phone it stops at the least zoom and the card scrolls; a lesson diagram keeps its size there.
  assert.equal(stageZoom(306, 1040, true), 0.8);
  assert.equal(stageZoom(306, 880, true, 1), 1);
  // Both kinds of figure take their zoom from the one rule.
  assert.match(read("flow.mjs"), /drawing\.style\.zoom = stageZoom\(room, scene\.size\[0\], matchMedia\(PHONE_QUERY\)\.matches\)/);
  assert.match(read("lesson-diagrams.mjs"), /stageZoom\(scroller\.clientWidth, parseFloat\(getComputedStyle\(canvas\)\.minWidth\) \|\| 0, phone\.matches, 1\)/);
});

test("a schedule on a phone keeps a least width for each unit of time, scrolls, and cuts no name", () => {
  // The unit is as wide as the bar that needs most room for each of its units, and as the times on the axis need.
  assert.equal(leastUnit([{ content: 90, span: 2 }, { content: 40, span: 1 }], []), 45);
  assert.equal(leastUnit([{ content: 30, span: 1 }], [{ at: 0, before: 0, after: 40 }, { at: 1, before: 20, after: 20 }]), 68);
  assert.equal(leastUnit([], [{ at: 0, before: 0, after: 40 }, { at: 1, before: 0, after: 0 }, { at: 2, before: 20, after: 20 }]), 34);
  const css = read("lesson-diagrams.css");
  const phone = block(css, "@container (max-width: 560px)", "--unit-min");
  assert.match(phone, /min-width: calc\(var\(--columns, 1\) \* var\(--unit-min, 0px\) \+ 2 \* var\(--scene-padding\)\)/);
  // A lane's name stays at the card's edge while the axis scrolls under it.
  assert.match(phone, /position: sticky; left: 0;/);
  // Nothing on the axis or in a bar is hidden to make room: no time and no status is left out on a phone.
  for (const body of [phone, block(css, "@container (max-width: 560px)", "always-on")])
    assert.ok(!/data-diagram-tick[^{]*\{[^}]*visibility: hidden|diagram-status \{ visibility: hidden/.test(body), body);
  // Agent Swarm's axis spans only the run picked; on a phone a unit keeps the width every bar's name needs, and the
  // chart scrolls inside its card with the lanes' names pinned.
  assert.match(rule(css, ".ss-chart"), /overflow: hidden/);
  const knob = block(css, "@media (max-width: 600px)", ".ss-chart");
  assert.match(knob, /\.ss-chart \{ overflow-x: auto;/);
  assert.match(knob, /min-width: calc\(var\(--name-width\) \+ var\(--ss-span\) \* var\(--unit-min, 0px\)\)/);
  assert.match(knob, /\.ss-name \{ position: sticky; left: 0;/);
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
    // Every value carries the name of its column, so it is labelled when the columns stack.
    const body = table.slice(table.indexOf("<tbody>"), table.indexOf("</tbody>"));
    const labels = [...body.matchAll(/<td data-label="([^"]*)"/g)].map((m) => m[1]);
    assert.equal(labels.length, item.rows.length * (item.columns.length - 1), `${lesson.id}: ${item.title}`);
    assert.deepEqual([...new Set(labels)], item.columns.slice(1).map((c) => c.replace(/\*\*/g, "").replace(/’/g, "’")),
      `${lesson.id}: ${item.title}`);
  }
  const css = block(read("lead-ins.css"), "@media (max-width: 600px)", ".sf-table.is-stacking");
  assert.match(css, /\.sf-table\.is-stacking td\[data-label\]::before \{ content: attr\(data-label\)/);
  assert.match(css, /\.sf-table\.is-stacking thead \{[^}]*clip-path: inset\(50%\)/);
  // On a phone a request's name stands over its bar, so the bars' key starts at the column's edge, as they do.
  const bars = block(read("lead-ins.css"), "@media (max-width: 600px)", ".sf-bar-row");
  assert.match(bars, /grid-template-areas: "label note" "bar bar"/);
  assert.match(bars, /\.sf-legend \{ padding-left: 0; \}/);
  // The first column's name stands on a line of its own over the row's name, never run into it ("Claim An agent").
  const rowName = css.match(/\.sf-table\.is-stacking th\[data-label\]::before \{([^}]*)\}/)[1];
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
  // The legend keeps one height through the run: the player reserves the most lines any event gives it.
  assert.match(read("player.mjs"), /function reserveLegends\(el, spec, run\)/);
  // On a phone a setting's options wrap and each stands whole; none scrolls out of sight.
  const phone = block(css, "@media (max-width: 720px)", ".player-segmented");
  assert.match(phone, /\.player-head \.player-segmented \{[^}]*flex-wrap: wrap/);
  assert.ok(!/overflow-x: auto/.test(rule(phone, ".player-head .player-segmented")));
});

test("a player's panel keeps its height, and where it holds more, as on a phone, it scrolls and fades that edge", () => {
  const css = read("player.css");
  // Under 1024px the panel keeps a fixed height, so the transport under it never moves.
  assert.match(block(css, "@media (max-width: 1023px)", ".player-panel"), /\.player-panel \{\s*height: 340px;/);
  assert.match(rule(css, ".player-panel"), /overflow-y: auto;/);
  // The edge past which there is more fades, as a figure's does inside its card.
  assert.match(rule(css, '.player-panel[data-more="below"]'), /mask-image: linear-gradient\(to bottom, black calc\(100% - 32px\), transparent\);/);
  assert.match(rule(css, '.player-panel[data-more="above"]'), /mask-image: linear-gradient\(to top,/);
  assert.match(rule(css, '.player-panel[data-more="above below"]'), /mask-image: linear-gradient\(to bottom, transparent, black 32px,/);
  const player = read("player.mjs");
  assert.match(player, /if \(panel\.scrollTop \+ panel\.clientHeight < panel\.scrollHeight - 1\) more\.push\("below"\);/);
  assert.match(player, /panel\.addEventListener\("scroll", edges, \{ passive: true \}\);/);
  assert.match(player, /el\.dataset\.playing = String\(Boolean\(player\.playing\)\);\n\s+edges\(\);/);
});

test("code in a lesson's words is set alike everywhere: in its notes, its resources and its lead-ins", () => {
  const inline = /font: 400 var\(--text-xs\) \/ 1 var\(--mono\);\s*color: var\(--ink\);/;
  assert.match(read("styles.css"), new RegExp(`\\.takeaway-points code,\\n\\.keep-notes code \\{\\s*${inline.source}`));
  assert.match(rule(read("lesson-resources.css"),
    ":is(.resource-terms, .resource-table, .resource-part p, .resource-note, .resource-context > p) code"), inline);
  assert.match(rule(read("lead-ins.css"), ".lead-text code, .lead-note code"), inline);
  // Evaluation's lost connection names the report's mark as code, which these rules set.
  const lesson = (id) => course.lessons.find((item) => item.id === id);
  assert.match(lessonResourcesMarkup(lesson("eval")), /<dd>[^<]*(?:<[^>]+>[^<]*)*the report prints as <code>-<\/code>/);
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

test("on a phone a flow figure keeps what each frame acts on in view, as a schedule keeps its clock", () => {
  // Approval's user says no at the gate inside Tools: the frame keeps the gate and the answer in view.
  assert.equal(flowState("safety", 0, 4).caption, "The user reads the command and says no.");
  const { span } = flowFocusAt("safety", 3, 4);
  assert.ok(span[0] <= 474 && span[1] >= 608 && span[1] - span[0] < 200, String(span));
  // A phone shows 346px of the stage drawn at 0.8 after 20px of padding: from the start the gate is out of view, and
  // the stage scrolls to centre it; where it already shows, nothing moves.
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
  // The figure scrolls as a frame begins, smoothly, and at once under reduced motion.
  const flow = read("flow.mjs");
  assert.match(flow, /paint\(\);\n {4}follow\(before, current\);/);
  assert.match(flow, /viewport\.scrollTo\(\{ left, behavior: motion\.reduced\.matches \? "instant" : "smooth" \}\)/);
});

test("on a phone an event's data takes its whole row in Events, and an SSE event's JSON breaks after its commas", () => {
  const phone = block(read("request.css"), "@media (max-width: 600px)", ".rq-events li");
  assert.match(phone, /\.rq-events li \{ grid-template-columns: 64px 1fr;/);
  assert.match(phone, /\.rq-events li > span \{ grid-column: 1 \/ -1;/);
  for (const file of ["request-ui.mjs", "stream-replay.mjs"])
    assert.match(read(file), /row\.kind === "SSE" \? highlightJSON\(row\.detail\)\.replace\(\/,\(\?!\[\^<\]\*>\)\/g, ",<wbr>"\)/);
});
