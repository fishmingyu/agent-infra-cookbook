import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { MAP_PARTS, STAGE_CHANGES, engineeringSpec, renderRuntimeMap, stageLine } from "../book/learn/engineering.mjs";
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
  assert.deepEqual(stages.map(executes), [1, 1, 3, 3, 3, 3, 3, 3, 3, 3, 3]);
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
  // The line is the stage's sentence alone: what it adds and changes is marked on the map, and the whole runtime
  // has no line.
  assert.equal(stageLine("safety"), "A call is decided before it runs, and bounded while it runs.");
  assert.ok(stageLine("long-running").startsWith("No new part"));
  assert.equal(stageLine(null), "");
  for (const stage of stages) assert.ok(/^[A-Z].{20,90}\.$/.test(stageLine(stage)) && !stageLine(stage).includes("<"), stage);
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
