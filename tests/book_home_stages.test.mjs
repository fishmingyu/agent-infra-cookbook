import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  MAP_PARTS, MAP_PHONE, PART_SAYS, STAGE_CHANGES, engineeringSpec, lapPlan, renderRuntimeMap, stageChanges, stageLine,
  wholeLine,
} from "../book/learn/engineering.mjs";
import { LANDS, travelFor } from "../book/learn/figure-motion.mjs";
import { lessonNumber, numberedLessons } from "../book/learn/learning-path.mjs";

const curriculum = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const pages = [curriculum.introduction, ...curriculum.lessons];
const stages = Object.keys(STAGE_CHANGES);
const drawn = (map) => [...map.matchAll(/data-component="([a-z]+)"/g)].map(([, id]) => id);
const tabs = (map) => [...map.matchAll(/class="(e-badge[^"]*)" href="#\/lesson\/([a-z-]+)\/0" aria-label="([^"]+)"/g)]
  .map(([, look, id, name]) => ({ look, id, name, n: name.match(/^Lesson (\d\d)(?:-[a-h])?:/)[1] }));
// A tab's number, as the map draws it: with a letter where the part holds one lesson of a unit taught in parts.
const TAB = /^\d\d[a-h]?$/;
const unitNumber = ([lesson]) => lessonNumber(pages, lesson).slice(0, 2);
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
// A line's straight runs, each as the box it covers, a hair over its own width.
const runs = ({ points }) => points.slice(1).map(([bx, by], i) => {
  const [ax, ay] = points[i];
  return { x: Math.min(ax, bx) - 0.5, y: Math.min(ay, by) - 0.5, w: Math.abs(ax - bx) + 1, h: Math.abs(ay - by) + 1 };
});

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

test("the map at a stage shows the parts and lines up to it, in the places of the whole map, and its own lessons", () => {
  const whole = renderRuntimeMap(pages);
  // Without a stage the map is the whole runtime, with no outline or mark for a stage.
  assert.equal(renderRuntimeMap(pages, { stage: null }), whole);
  assert.ok(!/class="e-block[^"]*is-(new|changed)/.test(whole) && !whole.includes('<g class="e-change" role')
    && !whole.includes("map-stages"));
  const boxes = (stage) => Object.fromEntries(engineeringSpec({ lessons: pages, stage }).layout.boxes
    .map(({ id, x, y, w, h }) => [id, [x, y, w, h]]));
  const all = boxes(null);
  for (const [i, stage] of stages.entries()) {
    const map = renderRuntimeMap(pages, { stage });
    const parts = new Set(stages.slice(0, i + 1).flatMap((name) => STAGE_CHANGES[name].adds));
    assert.deepEqual(new Set(drawn(map)), parts, stage);
    for (const [id, box] of Object.entries(boxes(stage))) assert.deepEqual(box, all[id], `${stage}: ${id} stays where it is`);
    // The tabs are the stage's own lessons, every one of them and no other: with those of the stages before among them
    // nothing told which lessons this stage is (readers of round 1).
    const own = numberedLessons(pages.filter((page) => page.group === stage)).map(unitNumber);
    assert.deepEqual([...new Set(tabs(map).map(({ n }) => n))].sort(), own, stage);
    // A stage after the first outlines what it adds and marks what it changes; the first outlines nothing.
    const outlined = [...map.matchAll(/class="e-block [^"]*is-new[^"]*"[^>]*data-component="([a-z]+)"/g)].map(([, id]) => id);
    assert.deepEqual(outlined.sort(), i ? [...STAGE_CHANGES[stage].adds].sort() : [], stage);
    const marked = [...map.matchAll(/class="e-block [^"]*is-changed[^"]*"[^>]*data-component="([a-z]+)"/g)].map(([, id]) => id);
    assert.deepEqual(marked.sort(), [...new Set(STAGE_CHANGES[stage].changes.map(([id]) => id))].sort(), stage);
  }
  assert.deepEqual([...new Set(tabs(whole).map(({ n }) => n))].sort(), numberedLessons(pages).map(unitNumber));
  // A line is drawn only between two parts the map shows, so each stage brings its parts with their lines.
  const names = (stage) => engineeringSpec({ lessons: pages, stage }).layout.wires.map(({ label }) => label).filter(Boolean);
  const count = (name) => stages.map((stage) => names(stage).filter((label) => label === name).length);
  assert.deepEqual(count("execute"), [1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2], "Loop to Tools, then Tools to the MCP Client");
  assert.deepEqual(count("task"), [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1], "Tools to Multi-Agent");
  // Before the sandbox Tools reaches the systems below directly, and the stage that adds it puts it on that line.
  const access = (stage) => engineeringSpec({ lessons: pages, stage }).layout.wires.find(({ label }) => label === "access").points;
  const { world, sandbox, tools } = Object.fromEntries(engineeringSpec({ lessons: pages }).layout.boxes.map((box) => [box.id, box]));
  for (const [stage, to] of [["basics", world], ["extensions", world], ["safety", sandbox], ["evaluation", sandbox]]) {
    const [[, from], [x, end]] = access(stage);
    assert.ok(from === tools.y + tools.h && end === to.y - 2 && x > to.x && x < to.x + to.w, stage);
  }
  // The key has the same cells at every stage, so choosing one never moves it: only which of them are seen changes.
  const cells = (stage) => [...renderRuntimeMap(pages, { groups: curriculum.groups, stage })
    .matchAll(/<li(?: class="is-unseen" aria-hidden="true")? data-key="([^"]+)" style="--row:(\d+);--column:(\d+)"/g)]
    .map(([, label, row, column]) => `${label} ${row}/${column}`).join(", ");
  for (const stage of stages) assert.equal(cells(stage), cells(null), stage);
});

test("the map's lines cross no other line, no part they do not join and no word", () => {
  // On a phone the line that saves the messages crossed the one between Memory and Context, and the two looked joined
  // (readers of round 1).
  for (const phone of [false, true]) for (const stage of [null, ...stages]) {
    const { layout } = engineeringSpec({ lessons: pages, stage, phone });
    const where = `${phone ? "phone" : "wide"} ${stage ?? "all"}`;
    layout.wires.forEach((line, i) => {
      const [from, to] = [line.points[0], line.points.at(-1)];
      for (const other of layout.wires.slice(i + 1))
        assert.ok(!runs(line).some((a) => runs(other).some((b) => overlaps(a, b))), `${where}: ${from} crosses ${other.points[0]}`);
      // A line starts on one part's edge and ends on another's, 2 short of it where it has a head.
      const joined = [from, to].map(([x, y]) => layout.boxes.find((box) =>
        x >= box.x - 2 && x <= box.x + box.w + 2 && y >= box.y - 2 && y <= box.y + box.h + 2)?.id);
      assert.ok(joined.every(Boolean) && joined[0] !== joined[1], `${where}: ${line.label || from} joins ${joined}`);
      for (const box of layout.boxes) {
        const inside = { x: box.x + 1, y: box.y + 1, w: box.w - 2, h: box.h - 2 };
        assert.ok(!runs(line).some((run) => overlaps(run, inside)), `${where}: ${line.label || from} runs through ${box.id}`);
      }
      for (const label of layout.labels)
        assert.ok(!runs(line).some((run) => overlaps(run, label)), `${where}: ${line.label || from} runs through "${label.text}"`);
    });
  }
});

test("a part a stage adds or changes carries a mark of its own, which the key names", () => {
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
    // A part it adds has a plus there, so the two are told apart by more than the color of an outline. The first stage
    // adds every part it shows, and marks none.
    const plus = [...map.matchAll(/<g class="e-new" role="img" aria-label="New in this stage"><title>New in this stage<\/title><circle/g)];
    const added = stages.indexOf(stage) > 0 ? STAGE_CHANGES[stage].adds : [];
    assert.equal(plus.length, added.length, stage);
    // The key names each mark only when the stage draws it.
    assert.equal(seen(map).includes("changed part"), parts.length > 0, stage);
    assert.equal(seen(map).includes("new part"), added.length > 0, stage);
  }
  const whole = renderRuntimeMap(pages, { groups: curriculum.groups });
  assert.ok(!seen(whole).includes("changed part") && !seen(whole).includes("new part"));
});

test("the stage control names every stage, presses the one shown, and the line under it says what it adds", () => {
  const map = renderRuntimeMap(pages, { groups: curriculum.groups });
  const buttons = [...map.matchAll(/data-action="map-stage" data-stage="([a-z-]*)"\s+aria-pressed="(true|false)">([\s\S]*?)<\/button>/g)]
    .map(([, stage, pressed, label]) => [stage, pressed, label.replace(/<[^>]+>/g, "").trim()]);
  // The axis runs through the stages and ends on the whole runtime, which is drawn when no stage is named.
  assert.deepEqual(buttons.map(([stage]) => stage), [...stages, ""]);
  assert.deepEqual(buttons.map(([, pressed]) => pressed), [...stages.map(() => "false"), "true"]);
  // Each name is followed by how many of its lessons the reader has completed: none, on a first visit. A lesson
  // counts by its number, so a part does not count on its own.
  const count = (group) => pages.filter((page) => !page.parent && (!group || page.group === group.id)).length;
  const optional = (group) => pages.filter((page) => page.group === group.id).every((page) => page.path === "deep-dive");
  assert.deepEqual(buttons.map(([, , label]) => label),
    [...curriculum.groups.map((group, i) => `${i + 1}${group.label}${optional(group) ? "*" : ""} 0/${count(group)} completed`),
      `All 0/${count()} completed`]);
  // A stage of optional lessons alone has the star such a lesson has in every list.
  assert.deepEqual(curriculum.groups.filter(optional).map((group) => group.id), ["tools-at-scale", "orchestration"]);
  assert.match(map, /<span>Outside Agents<abbr class="lesson-optional" title="Optional stage">\*<\/abbr><\/span>/);
  const safety = renderRuntimeMap(pages, { groups: curriculum.groups, stage: "safety" });
  assert.ok(safety.includes('data-stage="safety"\n        aria-pressed="true"') || /data-stage="safety"\s+aria-pressed="true"/.test(safety));
  // The line is the stage's sentence. The whole runtime's opens on the axis's ring, and under it stands how to read the
  // map, from the top down.
  assert.equal(stageLine("safety"), "A call is checked before it runs, and limited while it runs.");
  assert.ok(stageLine("long-running").startsWith("No new part"));
  assert.equal(stageLine(null), "");
  const words = (map) => [...map.matchAll(/<p aria-live="polite"\s+data-stage-line>([\s\S]*?)<\/p>/g)].map(([, said]) => said);
  assert.deepEqual(words(renderRuntimeMap(pages, { groups: curriculum.groups })),
    [`<span class="map-line-n is-end" aria-hidden="true"></span><span>${wholeLine(13)}</span>`, stageChanges(null)]);
  assert.match(stageChanges(null), /^<span class="map-line-story">From the top down: <strong>App<\/strong> starts a run/);
  assert.ok(wholeLine(13).startsWith("The whole runtime, as the course’s 13 stages build it."));
  for (const stage of stages) assert.ok(/^[A-Z].{20,90}\.$/.test(stageLine(stage)) && !stageLine(stage).includes("<"), stage);
  // Under the line, each part the stage adds has a row, then each part it changes: the mark the map draws on it, its
  // name, and what it is or what changes in it. A touch screen shows no title, so the page prints them (R16).
  for (const stage of stages.slice(1)) {
    const [line, parts] = words(renderRuntimeMap(pages, { groups: curriculum.groups, stage }));
    assert.ok(line.endsWith(`<span>${stageLine(stage)}</span>`), stage);
    const rows = [...parts.matchAll(/<span class="map-line-change"><svg[^>]*><g class="e-(new|change)">[\s\S]*?<\/svg><span><b>([^<]+)<\/b>: ([^<]+)\.<\/span>/g)]
      .map(([, mark, part, what]) => `${mark} ${part}: ${what}`);
    const { adds, changes } = STAGE_CHANGES[stage];
    // The MCP servers stand in the row of the client that reaches them.
    assert.deepEqual(adds.filter((id) => !PART_SAYS[id]), stage === "extensions" ? ["servers"] : [], stage);
    assert.match(PART_SAYS.mcp, /the MCP servers/);
    // Three rows at most, so the longest stage leaves no wide gap under the words of a short one.
    assert.ok(rows.length >= 1 && rows.length <= 3, `${stage}: ${rows.length}`);
    assert.deepEqual(rows, [...adds.filter((id) => PART_SAYS[id]).map((id) => `new ${MAP_PARTS[id]}: ${PART_SAYS[id]}`),
      ...[...new Set(changes.map(([id]) => id))].map((id) => `change ${MAP_PARTS[id]}: ${
        changes.filter(([part]) => part === id).map(([, what]) => what).join("; ")}`)], stage);
  }
  assert.match(stageChanges("orchestration"),
    /<b>Multi-Agent<\/b>: merges their Git branches one at a time; takes their questions to a person\./);
  // The first stage adds the whole loop, so its parts are told together, each part that stands in the runtime named
  // once as the map names it.
  const story = stageChanges("basics");
  assert.match(story, /^<span class="map-line-story">/);
  const told = [...story.matchAll(/<strong>([^<]+)<\/strong>/g)].map(([, name]) => name);
  assert.deepEqual([...told].sort(), STAGE_CHANGES.basics.adds.filter((id) => !["provider", "world"].includes(id))
    .map((id) => MAP_PARTS[id]).sort());
});

test("a lesson's tab looks as the lesson does in the list: blue for core, white for optional, a check once completed", () => {
  // One look said two things: blue was a core lesson in the list and a completed one on the map, so a reader who had
  // done nothing took six lessons for done (readers of round 1).
  const taught = (map) => tabs(map).map((tab) => ({ ...tab,
    optional: numberedLessons(pages).find((unit) => unitNumber(unit) === tab.n).every((page) => page.path === "deep-dive") }));
  const whole = renderRuntimeMap(pages, { groups: curriculum.groups });
  for (const { look, name, optional } of taught(whole)) {
    assert.equal(look, optional ? "e-badge" : "e-badge is-core", name);
    assert.equal(name.endsWith(", optional"), optional, name);
  }
  const css = readFileSync(new URL("../book/learn/styles.css", import.meta.url), "utf8");
  const rule = (text, selector) => text.match(new RegExp(`${selector.replaceAll(".", "\\.")}\\s*\\{([^}]*)\\}`))[1];
  const [core, done] = [rule(css, "\n.path-state "), rule(css, "\n.is-complete .path-state ")];
  assert.ok(core.includes("background: var(--accent-pale)") && core.includes("color: var(--accent-ink)"));
  assert.ok(done.includes("background: var(--ok-pale)") && done.includes("color: var(--ok)"));
  assert.match(whole, /#eng-runtime \.is-core \.e-tab[^{]*\{fill:var\(--fig-loop-pale,/);
  assert.match(whole, /#eng-runtime \.is-done \.e-tab[^{]*\{fill:var\(--fig-ok-pale,/);
  // Approval and Permissions, two parts of Safety Controls, hang on Tools and share its tab, which is completed only
  // when both are. Updates & Expiry and Saved Facts are lessons of their own on Memory, a tab each.
  const tab = (done) => tabs(renderRuntimeMap(pages, { groups: curriculum.groups, done: new Set(done) }))
    .filter(({ look }) => look === "e-badge is-done").map(({ n, name }) => {
      assert.ok(name.endsWith(", completed"), name);
      return n;
    });
  assert.deepEqual(tab(["tools"]), ["03"]);
  assert.deepEqual(tab(["safety"]), []);
  assert.deepEqual(tab(["safety", "capabilities"]), ["19"]);
  assert.deepEqual(tab(["revisions"]), ["14"]);
  assert.deepEqual(tab(["memory"]), ["15"]);
  const map = renderRuntimeMap(pages, { groups: curriculum.groups, done: new Set(["tools", "memory"]) });
  // A completed lesson's tab has a check in place of its number.
  for (const [tab] of map.matchAll(/<a class="e-badge is-done"[\s\S]*?<\/a>/g))
    assert.ok(tab.includes('class="e-check"') && !tab.includes("e-badge-text"));
  assert.match(map, /Basic Agent<\/span> <span class="map-stage-count">1\/\d+<span class="sr-only"> completed/);
  assert.match(map, /Context and Memory<\/span> <span class="map-stage-count">1\/\d+</);
  // A stage counts its lessons by number, as the sidebar does: Safety Controls' three parts are one lesson of the
  // stage's three, completed when all three are, and All counts up to the last lesson's number.
  const stageCount = (done, label) => renderRuntimeMap(pages, { groups: curriculum.groups, done: new Set(done) })
    .match(new RegExp(`${label}<span class="map-stage-count[^"]*">(\\d+/\\d+)`))[1];
  assert.equal(stageCount(["safety", "capabilities"], "Safety and Permissions</span> "), "0/3");
  assert.equal(stageCount(["safety", "capabilities", "sandbox"], "Safety and Permissions</span> "), "1/3");
  assert.equal(stageCount([], "All</span> "), `0/${Number(lessonNumber(pages, pages.at(-1)).slice(0, 2))}`);
  // The key names the three looks side by side; before any lesson is done it keeps the last one's cell unseen.
  assert.match(map, /Legend: [^<]*core lesson, optional lesson, completed/);
  assert.match(map, /<li data-key="completed" style="--row:2;--column:3">/);
  assert.doesNotMatch(whole, /optional lesson, completed|class="e-badge is-done"/);
  assert.match(whole, /<li class="is-unseen" aria-hidden="true" data-key="completed" style="--row:2;--column:3">/);
  // A stage whose every lesson is done is counted in green.
  const basics = pages.filter((page) => page.group === "basics").map((page) => page.id);
  assert.match(renderRuntimeMap(pages, { groups: curriculum.groups, done: new Set(basics) }),
    /Basic Agent<\/span> <span class="map-stage-count is-done">/);
});

test("the map at every stage keeps text inside its parts and labels clear of one another", () => {
  for (const stage of stages) {
    const { layout } = engineeringSpec({ lessons: pages, stage });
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
    const { layout } = engineeringSpec({ lessons: pages, stage });
    for (const box of layout.boxes) {
      const tabs = layout.labels.filter((label) => label.owner === box.id && TAB.test(label.text));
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
  // The Loop, which the line to Hooks meets from above, has tabs to both sides of it.
  const { layout } = engineeringSpec({ lessons: pages });
  const box = (id) => layout.boxes.find((item) => item.id === id), at = box("hooks").x + box("hooks").w / 2;
  const on = layout.labels.filter((label) => label.owner === "loop" && TAB.test(label.text)).map((tab) => tab.x);
  assert.ok(on.some((x) => x < at) && on.some((x) => x > at), on.join(" "));
});

test("on a phone the map stands whole on one screen, with the parts and lines of the wide map", () => {
  // At 390 the wide map, 864 wide, showed 331 of its 600 pixels and cut off Session, the MCP Client and Multi-Agent
  // (R14); at 651-800 it stood at 0.69-0.79, its words 8.9-10.7px (R12 UI). Under 800px the map is drawn 400 wide, every
  // part inside it, and shown at the column's width, so nothing scrolls out of view; at 768 it stood 460 wide in a
  // 700px column beside an empty strip of 240 (R13 UI), so it takes the whole column.
  assert.equal(MAP_PHONE, "(max-width: 799px)");
  const css = readFileSync(new URL("../book/learn/scenes.css", import.meta.url), "utf8");
  assert.match(css, /\.runtime-map \.engineering-art \{\n {2}display: block;\n {2}width: 100%;\n {2}min-width: 592px;\n {2}max-width: 720px;/);
  assert.match(css, /\.runtime-map\.is-phone \.engineering-art \{\n {2}min-width: 0;\n {2}max-width: none;\n\}/);
  assert.match(css, /@media \(max-width: 460px\) \{\n {2}\.runtime-map\.is-phone > \.engineering-viewport \{\n {4}margin-inline: -22px;/);
  const wide = renderRuntimeMap(pages, { groups: curriculum.groups });
  const map = renderRuntimeMap(pages, { groups: curriculum.groups, phone: true });
  assert.match(wide, /viewBox="-20 23 864 683"/);
  assert.match(map, /^<figure class="runtime-map is-phone">/);
  // The phone's map was 1075 tall, a screen and a third at 390, so its foot and its words were never seen together
  // (readers of round 1). It now stands whole under the header and the row of stages, 56px each.
  const [, across, tall] = map.match(/viewBox="-16 30 (\d+) (\d+)"/).map(Number);
  assert.equal(across, 432);
  assert.ok((tall * 390) / across <= 844 - 2 * 56, `${tall}`);
  // From 800px the wide map stands at 720 of its 864, and at 360 the phone's takes the window's width, 360 of its 432:
  // every word on either is 11px or more there ("Outside" and "Agent runtime" stood at 10.8px, R13 UI).
  const sizes = [...wide.matchAll(/#eng-runtime [^{]*\{[^}]*font-size:([\d.]+)px/g)].map(([, size]) => Number(size));
  assert.ok(sizes.length >= 5);
  for (const size of sizes) for (const scale of [720 / 864, 360 / 432]) assert.ok(size * scale >= 11, `${size}`);
  const spec = (stage, phone) => engineeringSpec({ lessons: pages, stage, phone });
  const named = (s) => s.layout.labels.filter((label) => !TAB.test(label.text)).map((label) => label.text).sort();
  const where = Object.fromEntries(spec(null, true).layout.boxes.map(({ id, x, y, w, h }) => [id, [x, y, w, h]]));
  for (const stage of [null, ...stages]) {
    const [wide, phone] = [spec(stage, false), spec(stage, true)];
    // The same parts and the same names on the same lines.
    const ids = (s) => s.layout.boxes.map(({ id }) => id).sort();
    assert.deepEqual(ids(phone), ids(wide), String(stage));
    assert.deepEqual(named(phone), named(wide), String(stage));
    assert.equal(phone.wires.length, wide.wires.length, String(stage));
    for (const box of phone.layout.boxes) {
      // Every part keeps its place at every stage, stands inside the 400 the map is wide and holds its words.
      assert.deepEqual([box.x, box.y, box.w, box.h], where[box.id], `${stage}: ${box.id} stays where it is`);
      assert.ok(box.x >= 0 && box.x + box.w <= 400 && box.need <= box.h && box.width <= box.w, `${stage}: ${box.id}`);
      for (const label of phone.layout.labels)
        assert.ok(label.owner === box.id || !overlaps(box, label), `${stage}: "${label.text}" covers ${box.id}`);
    }
    phone.layout.labels.forEach((a, i) => phone.layout.labels.slice(i + 1).forEach((b) =>
      assert.ok(!overlaps(a, b), `${stage}: "${a.text}" / "${b.text}"`)));
  }
  // The home page draws the map for the window it opens in, and again, at once, when the window crosses MAP_PHONE.
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  assert.match(app, /const mapPhone = matchMedia\(MAP_PHONE\);/);
  assert.match(app, /if \(figure\) showMapStage\(figure, figure\.dataset\.stage \|\| null, \{ instant: true \}\);/);
});

test("a phone's map has no tabs to press, and the words under it end on the way to the stage's lessons", () => {
  // Twelve tabs on one part's edge, 24px apart, were too small and too close for a finger (readers of round 1). The list
  // under the map has a row for each lesson, so the map leaves them to it, and the guide over it does not name them.
  for (const stage of [null, ...stages]) {
    const map = renderRuntimeMap(pages, { groups: curriculum.groups, stage, phone: true, done: new Set(["tools"]) });
    assert.ok(!map.includes('class="e-badge'), String(stage));
    for (const label of ["core lesson", "optional lesson", "completed"]) assert.ok(!map.includes(`data-key="${label}"`), label);
    const [, line] = [...map.matchAll(/<p aria-live="polite"\s+data-stage-line>([\s\S]*?)<\/p>/g)].map(([, said]) => said);
    const own = numberedLessons(stage ? pages.filter((page) => page.group === stage) : pages).map(unitNumber);
    assert.ok(line.endsWith(`<button type="button" class="map-line-lessons" data-action="stage-lessons" data-stage="${stage ?? ""}">${
      stage ? `Go to lessons ${own[0]} to ${own.at(-1)}` : `Go to all ${own.length} lessons`}</button>`), String(stage));
    assert.ok(!renderRuntimeMap(pages, { groups: curriculum.groups, stage }).includes("map-line-lessons"), String(stage));
  }
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  assert.match(app, /document\.querySelector\(button\.dataset\.stage \? `#stage-\$\{button\.dataset\.stage\}` : "\.path-section"\)/);
  const css = readFileSync(new URL("../book/learn/styles.css", import.meta.url), "utf8");
  assert.match(css, /@media \(max-width: 799px\) \{\n {2}\.map-guide-tabs \{ display: none; \}\n\}/);
});

test("a focused tab shows a ring round as the tab, which never crosses the next one", () => {
  // It stands 2 wide in place of the square outline of the tab's target, which crossed the next tab (R11 UI): its outer
  // edge stands no further out than halfway to the next tab.
  const map = renderRuntimeMap(pages, { groups: curriculum.groups });
  assert.match(map, /#eng-runtime \.e-badge:focus-visible[^{]*\{outline:none\}/);
  assert.match(map, /#eng-runtime \.e-badge:focus-visible \.e-ring[^{]*\{stroke:var\(--fig-accent,#00669e\);stroke-width:2\}/);
  const badges = [...map.matchAll(/<a class="e-badge[\s\S]*?<\/a>/g)].map(([badge]) => badge);
  assert.ok(badges.length > 40);
  for (const badge of badges) {
    const [x, w, h] = badge.match(/<rect class="e-tab" x="([\d.]+)" y="[\d.]+" width="([\d.]+)" height="([\d.]+)"/).slice(1).map(Number);
    const [left, long, r] = badge.match(/<path class="e-ring" d="M([\d.]+) [\d.]+h([\d.]+)a([\d.]+) /).slice(1).map(Number);
    const [from, to] = [left - r - 1, left + long + r + 1];
    assert.ok(r >= h / 2 && from >= x - 3 && to <= x + w + 3, badge.slice(0, 80));
  }
});

test("a chosen stage's words stand beside its map: under it on a wide window, and on a phone its sentence over it", () => {
  // The words stood under the key, out of a laptop's window, so a click on a stage seemed to change nothing but the
  // drawing (readers of round 1). On a phone all of them stood over the map, so a tap on a stage left the parts it adds
  // under the screen's foot: its sentence alone is there now, and what it adds and changes is under the map.
  const css = readFileSync(new URL("../book/learn/scenes.css", import.meta.url), "utf8");
  const order = (selector, where = css) => Number(where.match(new RegExp(`\\.runtime-map > \\.${selector} \\{[^}]*?order: (\\d)`))[1]);
  assert.deepEqual(["engineering-viewport", "map-stage-line", "map-stage-parts", "map-key"].map((name) => order(name)),
    [1, 2, 3, 4]);
  const phone = css.slice(css.lastIndexOf("@media (max-width: 799px)"));
  assert.equal(order("map-stage-line", phone), 0);
  // The words keep the room of the longest stage's, so choosing another never moves the page; on a phone those under
  // the map take their own, and the sentence over it still holds the map in its place.
  assert.match(css, /:is\(\.map-stage-line, \.map-stage-parts\) \{\n {2}display: grid;\n {2}align-items: start;/);
  assert.match(phone, /\.map-stage-parts > \[data-line-of\]:not\(\.is-shown\) \{ display: none; \}/);
  assert.doesNotMatch(phone, /\.map-stage-line > \[data-line-of\]/);
  const copies = (map) => [...map.matchAll(/<p aria-hidden="true" data-line-of="([^"]*)"( class="is-shown")?>/g)];
  const map = renderRuntimeMap(pages, { groups: curriculum.groups, stage: "safety" });
  assert.deepEqual(copies(map).map(([, stage]) => stage), ["", ...stages, "", ...stages]);
  assert.deepEqual(copies(map).filter(([, , shown]) => shown).map(([, stage]) => stage), ["safety", "safety"]);
  // A tap or a click on a phone takes the page to the row of stages, its words and its map. A key's press clicks with no
  // count of clicks, and leaves the page where the focus is; on a wide window nothing moves.
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  assert.match(app, /\{ reveal: event\.detail > 0 \}/);
  assert.match(app, /if \(reveal && figure\.classList\.contains\("is-phone"\)\) \{\n\s+const moved = glidePage\(scrollY \+ figure\.getBoundingClientRect\(\)\.top - headerHeight\(\)/);
  assert.match(app, /copy\.classList\.toggle\("is-shown", copy\.dataset\.lineOf === \(stage \|\| ""\)\)/);
});

test("the home map plays one turn of its loop along its own lines, in under five seconds, when it is on the screen", () => {
  for (const phone of [false, true]) for (const stage of [null, ...stages]) {
    const spec = engineeringSpec({ lessons: pages, stage, phone });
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
  assert.match(map, /@keyframes eng-runtime-lap\{0%\{transform:translate\(55px,280px\);opacity:0\}/);
  assert.match(map, /#eng-runtime \.e-lit,[^{]*\{[^}]*opacity:0\}#eng-runtime \.e-lap-message,[^{]*\{[^}]*opacity:0\}/);
  assert.doesNotMatch(map, /animation-name/);
  const css = readFileSync(new URL("../book/learn/scenes.css", import.meta.url), "utf8");
  assert.match(css, /\.runtime-map > \.engineering-viewport\[data-reveal="draw"\] :is\(\.e-lap-message, \.e-lit\) \{\n {2}animation: var\(--lap-name\) var\(--lap\) linear 400ms both;\n\}/);
  assert.match(css, /@media print \{\n {2}\.runtime-map \.e-lap \{ display: none; \}\n\}/);
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  assert.match(app, /const lap = drawOnce\(\[\.\.\.main\.querySelectorAll\("\.runtime-map > \.engineering-viewport"\)\]\);/);
});
