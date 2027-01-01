import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  MAP_PARTS, MAP_PHONE, STAGE_CHANGES, engineeringSpec, lapPlan, mapInView, renderRuntimeMap, stageChanges,
  stageLine, wholeLine,
} from "../book/learn/engineering.mjs";
import { LANDS, travelFor } from "../book/learn/figure-motion.mjs";
import { lessonNumber } from "../book/learn/learning-path.mjs";

const curriculum = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const pages = [curriculum.introduction, ...curriculum.lessons];
const stages = Object.keys(STAGE_CHANGES);
const drawn = (map) => [...map.matchAll(/data-component="([a-z]+)"/g)].map(([, id]) => id);
const tabs = (map) => [...map.matchAll(/class="e-badge" href="#\/lesson\/([a-z]+)\/0"/g)].map(([, id]) => id);
const groupOf = (id) => pages.find((page) => page.id === id).group;

test("every part of the home map is added by exactly one stage, in the course's order of stages", () => {
  assert.deepEqual(stages, curriculum.groups.map((group) => group.id));
  const whole = drawn(renderRuntimeMap(pages));
  const added = stages.flatMap((stage) => STAGE_CHANGES[stage].adds);
  assert.deepEqual([...added].sort(), [...whole].sort());
  assert.equal(new Set(added).size, added.length);
  assert.deepEqual(Object.keys(MAP_PARTS).sort(), [...whole].sort());
  // A stage changes only a part that is already there by then.
  for (const [i, stage] of stages.entries()) {
    const there = new Set(stages.slice(0, i + 1).flatMap((name) => STAGE_CHANGES[name].adds));
    for (const [id, what] of STAGE_CHANGES[stage].changes) assert.ok(there.has(id) && what, `${stage}: ${id}`);
    assert.match(STAGE_CHANGES[stage].line, /^[A-Z].*\.$/);
  }
});

test("the map at a stage shows the parts, lines and tabs up to it, in the places of the whole map", () => {
  const whole = renderRuntimeMap(pages);
  // Without a stage the map is the whole runtime, with no outline or mark for a stage.
  assert.equal(renderRuntimeMap(pages, { stage: null }), whole);
  assert.ok(!/class="e-block[^"]*is-(new|changed)/.test(whole) && !whole.includes('<g class="e-change">')
    && !whole.includes("map-stages"));
  const boxes = (stage) => Object.fromEntries(engineeringSpec({ id: "runtime", lessons: pages, stage }).layout.boxes
    .map(({ id, x, y, w, h }) => [id, [x, y, w, h]]));
  const all = boxes(null);
  for (const [i, stage] of stages.entries()) {
    const map = renderRuntimeMap(pages, { stage });
    const parts = new Set(stages.slice(0, i + 1).flatMap((name) => STAGE_CHANGES[name].adds));
    assert.deepEqual(new Set(drawn(map)), parts, stage);
    for (const [id, box] of Object.entries(boxes(stage))) assert.deepEqual(box, all[id], `${stage}: ${id} stays where it is`);
    // A tab is there only for a lesson the course has taught by this stage.
    const reached = stages.slice(0, i + 1);
    assert.ok(tabs(map).every((id) => reached.includes(groupOf(id))), stage);
    assert.ok(tabs(map).length > 0, stage);
    // A stage after the first outlines what it adds and marks what it changes; the first outlines nothing.
    const outlined = [...map.matchAll(/class="e-block [^"]*is-new[^"]*"[^>]*data-component="([a-z]+)"/g)].map(([, id]) => id);
    assert.deepEqual(outlined.sort(), i ? [...STAGE_CHANGES[stage].adds].sort() : [], stage);
    const marked = [...map.matchAll(/class="e-block [^"]*is-changed[^"]*"[^>]*data-component="([a-z]+)"/g)].map(([, id]) => id);
    assert.deepEqual(marked.sort(), [...new Set(STAGE_CHANGES[stage].changes.map(([id]) => id))].sort(), stage);
  }
  // Before the sandbox Tools reaches the systems below directly, and the stage that adds it puts it on that line.
  const lines = (stage) => engineeringSpec({ id: "runtime", lessons: pages, stage }).wires.map(String).join("");
  assert.ok(lines("basics").includes(">access<") && lines("basics").includes(">data<"));
  const route = (stage) => engineeringSpec({ id: "runtime", lessons: pages, stage }).wires.map((w) => w.path ?? w).join("");
  assert.ok(route("basics").includes('d="M407 462 L407 612"') && !route("basics").includes('d="M407 462 L407 549"'));
  assert.ok(route("safety").includes('d="M407 462 L407 549"') && !route("safety").includes('d="M407 462 L407 612"'));
  // A line to a part not yet drawn is not drawn either: Loop to Tools is the only "execute" before Extensions,
  // which adds Tools to the MCP Client and the MCP Client to its servers.
  const executes = (stage) => (lines(stage).match(/>execute</g) || []).length;
  assert.deepEqual(stages.map(executes), [1, 1, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3]);
  // The key under the map has the same cells at every stage, so choosing one never moves it: only which of them are
  // seen changes.
  const cells = (stage) => [...renderRuntimeMap(pages, { groups: curriculum.groups, stage })
    .matchAll(/<li(?: class="is-unseen" aria-hidden="true")? data-key="([^"]+)" style="--row:(\d+);--column:(\d+)"/g)]
    .map(([, label, row, column]) => `${label} ${row}/${column}`).join(", ");
  for (const stage of stages) assert.equal(cells(stage), cells(null), stage);
  assert.match(renderRuntimeMap(pages, { groups: curriculum.groups }), /--key-rows:3"/);
});

test("a stage's changed mark is drawn, says what the stage changes, and the key names it and the new outline", () => {
  const seen = (map) => [...map.matchAll(/<li data-key="([^"]+)"/g)].map(([, label]) => label);
  for (const stage of stages) {
    const map = renderRuntimeMap(pages, { groups: curriculum.groups, stage });
    // The mark is a drawing, not a glyph, and its title and its name for a screen reader list the part's changes.
    assert.ok(!/>~</.test(map), stage);
    const marks = [...map.matchAll(/<g class="e-change" role="img" aria-label="([^"]+)"><title>([^<]+)<\/title><circle[^>]*\/><g class="e-change-mark"/g)];
    const parts = [...new Set(STAGE_CHANGES[stage].changes.map(([id]) => id))];
    assert.equal(marks.length, parts.length, stage);
    for (const [, label, title] of marks) assert.ok(label === title && label.startsWith("Changed in this stage: "), stage);
    for (const id of parts) {
      const said = STAGE_CHANGES[stage].changes.filter(([part]) => part === id).map(([, what]) => what).join("; ");
      assert.ok(marks.some(([, label]) => label === `Changed in this stage: ${said}`.replaceAll("'", "&#39;")), `${stage}: ${id}`);
    }
    // The key names the outline and the mark only when the stage draws them.
    assert.equal(seen(map).includes("changed part"), parts.length > 0, stage);
    assert.equal(seen(map).includes("new part"), stages.indexOf(stage) > 0 && STAGE_CHANGES[stage].adds.length > 0, stage);
  }
  const whole = renderRuntimeMap(pages, { groups: curriculum.groups });
  assert.ok(!seen(whole).includes("changed part") && !seen(whole).includes("new part"));
});

test("the stage control names every stage, presses the one shown, and the line under it says what it adds", () => {
  const map = renderRuntimeMap(pages, { groups: curriculum.groups });
  const buttons = [...map.matchAll(/data-action="map-stage" data-stage="([a-z-]*)"\s+aria-pressed="(true|false)">([\s\S]*?)<\/button>/g)]
    .map(([, stage, pressed, label]) => [stage, pressed, label.replace(/<[^>]+>/g, "").trim()]);
  // The axis runs through the stages and ends on the whole runtime, which is shown until a stage is chosen.
  assert.deepEqual(buttons.map(([stage]) => stage), [...stages, ""]);
  assert.deepEqual(buttons.map(([, pressed]) => pressed), [...stages.map(() => "false"), "true"]);
  // Each name is followed by how many of its lessons the reader has completed: none, on a first visit. A lesson
  // counts by its number, so a part does not count on its own.
  const count = (group) => pages.filter((page) => !page.parent && (!group || page.group === group.id)).length;
  assert.deepEqual(buttons.map(([, , label]) => label),
    [...curriculum.groups.map((group, i) => `${i + 1}${group.label} 0/${count(group)} completed`),
      `All 0/${count()} completed`]);
  const safety = renderRuntimeMap(pages, { groups: curriculum.groups, stage: "safety" });
  assert.ok(safety.includes('data-stage="safety"\n        aria-pressed="true"') || /data-stage="safety"\s+aria-pressed="true"/.test(safety));
  // The line is the stage's sentence; what it adds is outlined on the map. The whole runtime's line, where the page
  // opens, opens on the axis's ring and says how a stage and a lesson's number mark the map, a row each after the
  // key's icon, so the room the line keeps, as tall as the tallest stage's, holds words there (R11 UI: a blank band of
  // 108px). The tab is called by its number, as the line over the map calls it, never a tab (R19).
  assert.equal(stageLine("safety"), "A call is decided before it runs, and bounded while it runs.");
  assert.ok(stageLine("long-running").startsWith("No new part"));
  assert.equal(stageLine(null), "");
  const whole = renderRuntimeMap(pages, { groups: curriculum.groups })
    .match(/<p aria-live="polite" data-stage-line>([\s\S]*?)<\/p>/)[1];
  assert.ok(whole.startsWith('<span class="map-line-n is-end" aria-hidden="true"></span>'
    + "<span>The whole runtime, as the course’s 12 stages build it."));
  assert.ok(whole.endsWith(`<span>${wholeLine(12)}</span>`));
  assert.deepEqual([...whole.matchAll(/<span class="map-line-change"><svg class="map-key-icon"[\s\S]*?<\/svg><span><b>([^<]+)<\/b>/g)]
    .map(([, lead]) => lead), ["A stage", "A part it changes", "A lesson number"]);
  for (const stage of stages) assert.ok(/^[A-Z].{20,90}\.$/.test(stageLine(stage)) && !stageLine(stage).includes("<"), stage);
  // Under the line, each part the stage changes has a row: the map's change mark, the part's name and its changes,
  // as the mark's title says on hover. A touch screen shows no title, so the page prints them (R16).
  for (const stage of stages) {
    const shown = renderRuntimeMap(pages, { groups: curriculum.groups, stage });
    const line = shown.match(/<p aria-live="polite" data-stage-line>([\s\S]*?)<\/p>/)[1];
    assert.ok(line.includes(stageLine(stage)), stage);
    const rows = [...line.matchAll(/<span class="map-line-change"><svg[^>]*>[\s\S]*?<\/svg><span><b>([^<]+)<\/b>: ([^<]+)\.<\/span>/g)]
      .map(([, part, what]) => `${part}: ${what}`);
    const changes = STAGE_CHANGES[stage].changes;
    assert.deepEqual(rows, [...new Set(changes.map(([id]) => id))].map((id) => `${MAP_PARTS[id]}: ${
      changes.filter(([part]) => part === id).map(([, what]) => what).join("; ")}`), stage);
  }
  assert.match(stageChanges("orchestration"), /<b>Multi-Agent<\/b>: each worker on a branch of its own; /);
  assert.equal(stageChanges("multi-agent"), "");
});

test("a completed lesson fills its tab, a stage counts its completed lessons, and the key names a filled tab", () => {
  // Approval and Permissions, two parts of Safety Controls, hang on Tools and share its tab, which fills only when both
  // are done. Updates & Expiry and Saved Facts are lessons of their own on Memory, a tab each.
  const tab = (done) => [...renderRuntimeMap(pages, { groups: curriculum.groups, done: new Set(done) })
    .matchAll(/<a class="e-badge is-done"[^>]*aria-label="Lesson (\d+)/g)].map(([, n]) => n);
  assert.deepEqual(tab(["tools"]), ["03"]);
  assert.deepEqual(tab(["safety"]), []);
  assert.deepEqual(tab(["safety", "capabilities"]), ["19"]);
  assert.deepEqual(tab(["revisions"]), ["14"]);
  assert.deepEqual(tab(["memory"]), ["15"]);
  const map = renderRuntimeMap(pages, { groups: curriculum.groups, done: new Set(["tools", "memory"]) });
  assert.match(map, /Basic Agent <span class="map-stage-count">1\/\d+<span class="sr-only"> completed/);
  assert.match(map, /Context and Memory <span class="map-stage-count">1\/\d+</);
  // A stage counts its lessons by number, as the sidebar does: Safety Controls' three parts are one lesson of the
  // stage's three, completed when all three are, and All counts up to the last lesson's number.
  const stageCount = (done, label) => renderRuntimeMap(pages, { groups: curriculum.groups, done: new Set(done) })
    .match(new RegExp(`${label}<span class="map-stage-count[^"]*">(\\d+/\\d+)`))[1];
  assert.equal(stageCount(["safety", "capabilities"], "Safety and Permissions "), "0/3");
  assert.equal(stageCount(["safety", "capabilities", "sandbox"], "Safety and Permissions "), "1/3");
  assert.equal(stageCount([], "All "), `0/${Number(lessonNumber(pages, pages.at(-1)).slice(0, 2))}`);
  // The key names a filled tab "completed", in the fifth column of the colors' row; before any lesson is done it
  // keeps that cell unseen.
  assert.match(map, /Legend: [^<]*your code, completed/);
  assert.match(map, /<li data-key="completed" style="--row:2;--column:5">/);
  const fresh = renderRuntimeMap(pages, { groups: curriculum.groups });
  assert.doesNotMatch(fresh, /your code, completed|class="e-badge is-done"/);
  assert.match(fresh, /<li class="is-unseen" aria-hidden="true" data-key="completed" style="--row:2;--column:5">/);
  // A stage whose every lesson is done is counted in green.
  const basics = pages.filter((page) => page.group === "basics").map((page) => page.id);
  assert.match(renderRuntimeMap(pages, { groups: curriculum.groups, done: new Set(basics) }),
    /Basic Agent <span class="map-stage-count is-done">/);
});

test("the map at every stage keeps text inside its parts and labels clear of one another", () => {
  const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const stage of stages) {
    const { layout } = engineeringSpec({ id: "runtime", lessons: pages, stage });
    for (const box of layout.boxes) {
      assert.ok(box.need <= box.h && box.width <= box.w, `${stage}: ${box.id}`);
      for (const label of layout.labels) assert.ok(label.owner === box.id || !overlaps(box, label), `${stage}: "${label.text}" covers ${box.id}`);
    }
    layout.labels.forEach((a, i) => layout.labels.slice(i + 1).forEach((b) =>
      assert.ok(!overlaps(a, b), `${stage}: "${a.text}" / "${b.text}"`)));
  }
});

test("at every stage a part's tabs stand inside its corners, to either side of the lines that meet its top edge", () => {
  for (const stage of [null, ...stages]) {
    const { layout } = engineeringSpec({ id: "runtime", lessons: pages, stage });
    for (const box of layout.boxes) {
      const tabs = layout.labels.filter((label) => label.owner === box.id && /^\d\d$/.test(label.text));
      // Where a line comes down onto the part's top edge: its last point, or its first for a reply that leaves it.
      const ports = layout.wires.flatMap(({ points }) => [points.slice(-2), points.slice(0, 2).reverse()])
        .filter(([[ax, ay], [bx, by]]) => ax === bx && ay < by && by >= box.y - 3 && by <= box.y && bx > box.x
          && bx < box.x + box.w)
        .map(([, [x]]) => x);
      for (const tab of tabs) {
        // The right corner keeps room for the mark of a change.
        assert.ok(tab.x >= box.x && tab.x + tab.w <= box.x + box.w - 12, `${stage}: ${box.id} ${tab.text} overhangs`);
        for (const x of ports) {
          assert.ok(tab.x >= x + 6 || tab.x + tab.w <= x - 6, `${stage}: ${box.id} ${tab.text} touches the line at ${x}`);
        }
      }
    }
  }
  // The parts the loop's lines meet from above have tabs to both sides of them.
  const { layout } = engineeringSpec({ id: "runtime", lessons: pages, stage: null });
  const sides = (id, x) => {
    const xs = layout.labels.filter((label) => label.owner === id && /^\d\d$/.test(label.text)).map((tab) => tab.x);
    return [xs.filter((at) => at < x).length, xs.filter((at) => at > x).length];
  };
  const box = (id) => layout.boxes.find((item) => item.id === id);
  assert.deepEqual(sides("tools", box("tools").x + box("tools").w / 2), [4, 4]);
  assert.deepEqual(sides("sandbox", box("sandbox").x + box("sandbox").w / 2), [2, 2]);
  assert.deepEqual(sides("context", box("context").x + box("context").w / 2), [3, 3]);
});

test("on a phone the map stands whole in one column, with the parts, lines and tabs of the wide map", () => {
  // At 390 the wide map, 864 wide, showed 331 of its 600 pixels and cut off Session, the MCP Client and Multi-Agent
  // (R14); at 651-800 it stood at 0.69-0.79, its words 8.9-10.7px and its tabs 17-19px targets (R12 UI). Under 800px
  // the map is drawn 400 wide, every part inside it, and shown at the column's width, so nothing scrolls out of view;
  // at 768 it stood 460 wide in a 700px column beside an empty strip of 240 (R13 UI), so it takes the whole column.
  assert.equal(MAP_PHONE, "(max-width: 799px)");
  const css = readFileSync(new URL("../book/learn/scenes.css", import.meta.url), "utf8");
  assert.match(css, /\.runtime-map \.engineering-art \{\n {2}min-width: 592px;\n {2}max-width: 720px;/);
  assert.match(css, /\.runtime-map\.is-phone \.engineering-art \{\n {2}min-width: 0;\n {2}max-width: none;\n\}/);
  // From 800px the wide map stands at 720 of its 864, and every word on it is 11px or more there: its regions' names,
  // "Outside" and "Agent runtime", stood at 10.8px (R13 UI).
  const wide = renderRuntimeMap(pages, { groups: curriculum.groups });
  assert.match(wide, /viewBox="-20 23 864 \d+"/);
  const set = (cls) => Number([...wide.matchAll(new RegExp(`#eng-runtime \\.e-${cls}(?:,[^{]*)?\\{[^}]*font-size:([\\d.]+)px`,
    "g"))].at(-1)[1]);
  for (const cls of ["caps", "badge-text", "wire-label", "label", "name", "part"])
    assert.ok(set(cls) * 720 / 864 >= 11, cls);
  const map = renderRuntimeMap(pages, { groups: curriculum.groups, phone: true });
  assert.match(map, /^<figure class="runtime-map is-phone">/);
  assert.match(map, /viewBox="-16 23 432 1075"/);
  const spec = (stage, phone) => engineeringSpec({ id: "runtime", lessons: pages, stage, phone });
  const named = (s) => s.layout.labels.filter((label) => !/^\d\d$/.test(label.text)).map((label) => label.text).sort();
  const tabbed = (s) => s.layout.labels.filter((label) => /^\d\d$/.test(label.text))
    .map((label) => `${label.owner} ${label.text}`).sort();
  const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const where = Object.fromEntries(spec(null, true).layout.boxes.map(({ id, x, y, w, h }) => [id, [x, y, w, h]]));
  for (const stage of [null, ...stages]) {
    const [wide, phone] = [spec(stage, false), spec(stage, true)];
    // The same parts, the same names on the same lines, the same tabs on the same parts.
    const ids = (s) => s.layout.boxes.map(({ id }) => id).sort();
    assert.deepEqual(ids(phone), ids(wide), String(stage));
    assert.deepEqual(named(phone), named(wide), String(stage));
    assert.deepEqual(tabbed(phone), tabbed(wide), String(stage));
    assert.equal(phone.wires.length, wide.wires.length, String(stage));
    for (const box of phone.layout.boxes) {
      // Every part keeps its place at every stage, stands inside the 400 the map is wide and holds its words.
      assert.deepEqual([box.x, box.y, box.w, box.h], where[box.id], `${stage}: ${box.id} stays where it is`);
      assert.ok(box.x >= 0 && box.x + box.w <= 400 && box.need <= box.h && box.width <= box.w, `${stage}: ${box.id}`);
      for (const label of phone.layout.labels) {
        assert.ok(label.owner === box.id || !overlaps(box, label), `${stage}: "${label.text}" covers ${box.id}`);
      }
      // A part's tabs stand inside its corners, clear of the lines that meet its top edge.
      const ports = phone.layout.wires.flatMap(({ points }) => [points.slice(-2), points.slice(0, 2).reverse()])
        .filter(([[ax, ay], [bx, by]]) => ax === bx && ay < by && by >= box.y - 3 && by <= box.y && bx > box.x
          && bx < box.x + box.w)
        .map(([, [x]]) => x);
      for (const tab of phone.layout.labels.filter((label) => label.owner === box.id && /^\d\d$/.test(label.text))) {
        assert.ok(tab.x >= box.x && tab.x + tab.w <= box.x + box.w - 12, `${stage}: ${box.id} ${tab.text} overhangs`);
        for (const x of ports) {
          assert.ok(tab.x >= x + 6 || tab.x + tab.w <= x - 6, `${stage}: ${box.id} ${tab.text} at ${x}`);
        }
      }
    }
    phone.layout.labels.forEach((a, i) => phone.layout.labels.slice(i + 1).forEach((b) =>
      assert.ok(!overlaps(a, b), `${stage}: "${a.text}" / "${b.text}"`)));
    // A part's tabs stand 29 or more apart, so each, a target 29 across, is 24px or more where the map is shown at
    // 0.83 of its size (R9 UI: 16 by 13 at 390).
    for (const box of phone.layout.boxes) {
      const tabs = phone.layout.labels.filter((label) => label.owner === box.id && /^\d\d$/.test(label.text))
        .map((label) => label.x).sort((a, b) => a - b);
      tabs.slice(1).forEach((x, i) => assert.ok(x - tabs[i] >= 29, `${stage}: ${box.id} ${x}`));
    }
  }
  // At 360 the map takes the window's width, 360 of its 432, and every word on it is 11px or more there: the regions'
  // names and the tabs' numbers are set larger than the wide map's, and the smallest of the rest are the lines' names.
  const drawn = renderRuntimeMap(pages, { groups: curriculum.groups, phone: true });
  assert.match(css, /@media \(max-width: 460px\) \{\n {2}\.runtime-map\.is-phone > \.engineering-viewport \{\n {4}margin-inline: -22px;/);
  const scale = 360 / 432;
  // The size a class is set at: the last rule that sets it, as the stylesheet reads.
  const last = (cls) => Number([...drawn.matchAll(new RegExp(`#eng-runtime \\.e-${cls}(?:,[^{]*)?\\{[^}]*font-size:([\\d.]+)px`,
    "g"))].at(-1)[1]);
  assert.deepEqual([last("caps"), last("badge-text")], [13.5, 13.5]);
  for (const cls of ["caps", "badge-text", "wire-label", "label"]) assert.ok(last(cls) * scale >= 11, cls);
  assert.match(drawn, /<path class="e-hit" d="M[\d.]+ [\d.]+h29v29h-29z"\/>/);
  // A focused tab shows a ring round as the tab, 2 wide, in place of the square outline of its target, which crossed
  // the next tab (R11 UI): its outer edge stands no further out than halfway to the next tab.
  for (const map of [drawn, renderRuntimeMap(pages, { groups: curriculum.groups })]) {
    assert.match(map, /#eng-runtime \.e-badge:focus-visible[^{]*\{outline:none\}/);
    assert.match(map, /#eng-runtime \.e-badge:focus-visible \.e-ring[^{]*\{stroke:var\(--fig-accent,#00669e\);stroke-width:2\}/);
    const badges = [...map.matchAll(/<a class="e-badge[\s\S]*?<\/a>/g)].map(([badge]) => badge);
    assert.ok(badges.length > 40);
    for (const badge of badges) {
      const [x, w, h] = badge.match(/<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)" height="([\d.]+)"/).slice(1).map(Number);
      const [left, long, r] = badge.match(/<path class="e-ring" d="M([\d.]+) [\d.]+h([\d.]+)a([\d.]+) /).slice(1).map(Number);
      const [from, to] = [left - r - 1, left + long + r + 1];
      assert.ok(r > h / 2 && from >= x - 3 && to <= x + w + 3, badge.slice(0, 80));
    }
  }
  // The home page draws the map for the window it opens in, and again, at once, when the window crosses MAP_PHONE.
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  assert.match(app, /const mapPhone = matchMedia\(MAP_PHONE\);/);
  assert.match(app, /if \(figure\) showMapStage\(figure, figure\.dataset\.stage \|\| null, \{ instant: true \}\);/);
});

test("on a phone a tapped stage brings its map into view under the header, with what the stage adds or changes", () => {
  // At 390x844 the map, 970 high, stands over its key and the list of stages; a tap on stage 2 left the redrawn map
  // some 700px above and its sentence under the fold (R20). The page goes to the map's top under the 56px header.
  const room = { header: 56, screen: 844 };
  const at = (map, ...parts) => ({ map: { top: map },
    parts: parts.map(([top, bottom]) => ({ top: map + top, bottom: map + bottom })) });
  assert.equal(mapInView(at(-709, [171, 332]), room), -765);
  // A stage that adds no part, as the first and the whole runtime, shows the map's top all the same.
  assert.equal(mapInView(at(-709), room), -765);
  // Where what the stage changes would end past the screen's foot there, as Coding Agents' Internet / File System at
  // the map's foot, the page goes as far down as shows it whole, and no farther than shows its top.
  assert.equal(mapInView(at(-1000, [873, 887]), room), -1000 + 887 - 836);
  assert.equal(mapInView(at(-1000, [40, 900]), room), -1000 + 40 - 64);
  // Where it already shows, the page stays; and where the map stands under the header, so does the page.
  assert.equal(mapInView(at(-300, [400, 500]), room), null);
  assert.equal(mapInView(at(56), room), null);
  // Only a tap or a click on a phone moves the page: a key's press clicks with no count of clicks, and leaves the
  // page where the focus is; the wide map stands beside its list, and nothing moves there.
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  assert.match(app, /\{ reveal: event\.detail > 0 \}/);
  assert.match(app, /if \(reveal && figure\.classList\.contains\("is-phone"\)\) \{/);
  assert.match(app, new RegExp(String.raw`mapInView\(\{ map: viewport\.getBoundingClientRect\(\), parts, line \},\s+`
    + String.raw`\{ header: headerHeight\(\), screen: innerHeight \}\)`));
  // The sentence measured is the chosen stage's own, off the copy that holds its room, which starts where it does: the
  // cell is as tall as the longest stage's, and the line read out is empty as the stage is chosen.
  assert.ok(app.includes('figure.querySelector(`[data-line-of="${stage || ""}"]`).getBoundingClientRect()'));
  assert.match(readFileSync(new URL("../book/learn/scenes.css", import.meta.url), "utf8"),
    /\.map-stage-line \{\n {2}display: grid;\n {2}align-items: start;/);
  assert.deepEqual([...renderRuntimeMap(pages, { groups: curriculum.groups }).matchAll(/data-line-of="([^"]*)"/g)]
    .map(([, stage]) => stage), ["", ...curriculum.groups.map(({ id }) => id).filter((id) => id in STAGE_CHANGES)]);
  // On a phone the stage's sentence stands right under the map (scenes.css), and comes into view with what the stage
  // changes where both fit the room: Coding Agents' Internet / File System at the map's foot, then the sentence.
  const line = (map, top, bottom) => ({ top: map + top, bottom: map + bottom });
  assert.equal(mapInView({ ...at(-1000, [873, 887]), line: line(-1000, 980, 1100) }, room), -1000 + 1100 - 836);
  // Where they do not fit together, as on stage 2, whose Session and Context stand 800px over its sentence's foot,
  // the sentence wins: its rows name the parts the stage changes, and they stood 200px under the screen (R23). A
  // stage that changes no part shows the map's top.
  assert.equal(mapInView({ ...at(-709, [171, 332]), line: line(-709, 980, 1100) }, room), -709 + 1100 - 836);
  assert.equal(mapInView({ ...at(-709), line: line(-709, 980, 1100) }, room), -765);
  // A sentence taller than the room shows its top.
  assert.equal(mapInView({ ...at(-709, [171, 332]), line: line(-709, 100, 1100) }, room), -709 + 100 - 64);
  const scenes = readFileSync(new URL("../book/learn/scenes.css", import.meta.url), "utf8");
  assert.match(scenes, /@media \(max-width: 799px\) \{[\s\S]*?\.runtime-map > \.map-stage-line \{\n {4}order: 1;/);
});

test("the home map plays one turn of its loop along its own lines, in under five seconds, when it is on the screen", () => {
  for (const phone of [false, true]) for (const stage of [null, ...stages]) {
    const spec = engineeringSpec({ id: "runtime", lessons: pages, stage, done: new Set(), phone });
    const plan = lapPlan(spec.layout);
    const where = `${phone ? "phone" : "wide"} ${stage ?? "all"}`;
    // A request to the Model Client and back, then a tool call to Tools and back, each part lit as it holds it.
    assert.deepEqual(plan.lights.map((light) => light.part), ["client", "loop", "tools", "loop"], where);
    // Over in under five seconds, so it needs no control to stop it (WCAG 2.2.2), and never faster than a flight.
    assert.ok(plan.turn < 5000, `${where}: ${plan.turn}ms`);
    // Its legs are the loop's own lines, in the order the map draws them.
    const lines = spec.layout.wires.filter((w) => w.active);
    assert.deepEqual(lines.map((w) => w.label), ["request", "response", "execute", "result"], where);
    let leg = 0;
    for (const { label, points } of lines) {
      const length = points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i][0], y - points[i][1]), 0);
      const marks = plan.steps.slice(leg, leg += Math.ceil(length / 8) + 1);
      // The message leaves from where the line starts and lands where it ends, passing every corner of it, seen whole
      // for LANDS of the way and faded out as it lands.
      assert.deepEqual([marks[0].x, marks[0].y], points[0], `${where} ${label}`);
      assert.deepEqual([marks.at(-1).x, marks.at(-1).y], points.at(-1), `${where} ${label}`);
      for (const [x, y] of points) assert.ok(marks.some((m) => Math.hypot(m.x - x, m.y - y) < 4.1), `${where} ${label}`);
      for (const m of marks) assert.ok(points.slice(1).some(([x, y], i) => {
        const [ax, ay] = points[i];
        return (ax === x ? Math.abs(m.x - x) < 1e-9 : Math.abs(m.y - y) < 1e-9)
          && m.x >= Math.min(ax, x) - 1e-9 && m.x <= Math.max(ax, x) + 1e-9
          && m.y >= Math.min(ay, y) - 1e-9 && m.y <= Math.max(ay, y) + 1e-9;
      }), `${where} ${label}: off its line at ${m.x},${m.y}`);
      assert.equal(marks[0].opacity, 0);
      assert.equal(marks.at(-1).opacity, 0);
      assert.ok(marks.filter((m) => m.opacity === 1).length >= marks.length * (2 * LANDS - 1) - 2, `${where} ${label}`);
      assert.equal(Math.round(marks.at(-1).t - marks[0].t), travelFor(length), `${where} ${label}`);
    }
    assert.equal(leg, plan.steps.length);
  }
  // The rings stand behind the lines and the parts, so a part's tabs stay whole over its ring; the message passes over
  // everything. Each names its keyframes, and plays them only once the map is drawn on the screen.
  const map = renderRuntimeMap(pages, { groups: curriculum.groups });
  const [rings, message] = [map.indexOf('<rect class="e-lit"'), map.indexOf('<circle class="e-lap-message"')];
  assert.ok(rings > 0 && rings < map.indexOf('class="e-route') && map.indexOf('data-component="loop"') < message);
  assert.equal((map.match(/<rect class="e-lit" style="--lap-name:eng-runtime-lit-\d"/g) ?? []).length, 4);
  assert.match(map, /<circle class="e-lap-message"\s+style="--lap-name:eng-runtime-lap"/);
  assert.match(map, /@keyframes eng-runtime-lap\{0%\{transform:translate\(91px,280px\);opacity:0\}/);
  assert.match(map, /#eng-runtime \.e-lit,[^{]*\{[^}]*opacity:0\}#eng-runtime \.e-lap-message,[^{]*\{[^}]*opacity:0\}/);
  assert.doesNotMatch(map, /animation-name/);
  const css = readFileSync(new URL("../book/learn/scenes.css", import.meta.url), "utf8");
  assert.match(css, /\.runtime-map > \.engineering-viewport\[data-reveal="draw"\] :is\(\.e-lap-message, \.e-lit\) \{\n {2}animation: var\(--lap-name\) var\(--lap\) linear 400ms both;\n\}/);
  assert.match(css, /@media print \{\n {2}\.runtime-map \.e-lap \{ display: none; \}\n\}/);
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  assert.match(app, /const lap = drawOnce\(\[\.\.\.main\.querySelectorAll\("\.runtime-map > \.engineering-viewport"\)\]\);/);
});
