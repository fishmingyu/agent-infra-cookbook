// Every lesson diagram moves the same way (lesson-diagram-motion.mjs): one linear clock tied to the figure's frameMs,
// bars that grow with it, a transfer that leaves after its source changes and lands before its target changes, and a
// seek that settles at once. The stylesheet keeps the cursor under the bars and a bar's words inside the bar.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { FRAME_MS, MOTION, motionPlan, unitMs } from "../book/learn/lesson-diagram-motion.mjs";
import { lessonDiagramMarkup, lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";

const css = "\n" + readFileSync(new URL("../book/learn/lesson-diagrams.css", import.meta.url), "utf8");
const rule = selector => {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, selector);
  return css.slice(at, css.indexOf("}", at));
};
// Every frame of every diagram, each with the state before it.
const steps = Object.entries(lessonDiagrams).flatMap(([id, diagram]) => {
  const count = diagram.stages.flatMap(stage => stage.frames).length;
  return Array.from({ length: count - 1 }, (_, index) => ({
    id, diagram, before: lessonDiagramState(id, index), after: lessonDiagramState(id, index + 1),
  }));
});

test("one clock: a unit of a time axis takes the same share of its figure's frame, and the cursor runs linearly", () => {
  const timed = steps.filter(({ diagram }) => diagram.columns !== undefined);
  assert.ok(timed.length > 30);
  for (const { id, diagram, before, after } of timed) {
    const plan = motionPlan(before, after, diagram, "play");
    const unit = Math.round((diagram.frameMs ?? FRAME_MS) * MOTION.unit);
    assert.equal(unitMs(diagram), unit, id);
    if (after.time > before.time) {
      assert.deepEqual(plan.clock, { delay: 0, duration: (after.time - before.time) * unit, easing: "linear" }, id);
      // The frame's own motion is under way for most of it: the sentence waits for the clock and what follows it.
      assert.ok(plan.evidence >= plan.clock.duration, `${id} ${after.position}`);
    }
  }
});

test("a bar grows with the cursor: from where the clock meets it, for as long as the clock stays on it", () => {
  let grown = 0;
  for (const { id, diagram, before, after } of steps.filter(({ diagram }) => diagram.columns !== undefined)) {
    const plan = motionPlan(before, after, diagram, "play");
    const unit = unitMs(diagram);
    for (const bar of plan.bars.filter(bar => bar.to > bar.from)) {
      const { column, span } = diagram.cells.find(cell => cell.id === bar.id);
      grown++;
      assert.equal(bar.easing, "linear", bar.id);
      // Its edge is the cursor: it starts when the clock reaches the part it fills, and takes that part's time.
      assert.equal(bar.delay, (column + bar.from * span - before.time) * unit, `${id} ${bar.id}`);
      assert.ok(Math.abs(bar.duration - (bar.to - bar.from) * span * unit) < 1e-6, `${id} ${bar.id}`);
      assert.ok(bar.delay + bar.duration <= plan.clock.duration + 1e-6, `${id} ${bar.id}`);
    }
  }
  assert.ok(grown > 20, grown);
});

test("cause before effect: a transfer leaves once its source has changed and lands before its target changes", () => {
  let moves = 0;
  for (const { id, diagram, before, after } of steps) {
    const plan = motionPlan(before, after, diagram, "play");
    const clock = plan.clock?.duration ?? 0;
    for (const move of plan.transfers) {
      moves++;
      const where = `${id} ${after.position} ${move.from}→${move.to}`;
      // A transfer happens at the frame's time, after the clock; a source that changes shows it first.
      assert.ok(move.depart >= clock, where);
      if (plan.moments[move.from] !== undefined && after.cells[move.from].tone !== "idle") {
        assert.ok(plan.moments[move.from] + MOTION.fade <= move.depart, where);
      }
      if (plan.moments[move.to] !== undefined) assert.ok(plan.moments[move.to] >= move.land, where);
      assert.ok(move.land > move.depart && move.depart + MOTION.travel <= plan.evidence, where);
    }
    // What the transfers carry has landed before the cells it acts on change.
    const landed = Math.max(...plan.transfers.map(move => move.land));
    for (const key of after.then ?? []) assert.ok(plan.moments[key] >= landed, `${id} ${key}`);
    // The sentence shows once everything has moved.
    if (plan.evidence) assert.ok(plan.end <= plan.evidence, `${id} ${after.position}`);
  }
  assert.ok(moves > 25, moves);
});

test("a seek, backwards or across frames, settles everything at once and sends no pill", () => {
  for (const [id, diagram] of Object.entries(lessonDiagrams)) {
    const last = diagram.stages.flatMap(stage => stage.frames).length - 1;
    for (const [from, to] of [[last, 0], [0, last], [last, last - 1]]) {
      const plan = motionPlan(lessonDiagramState(id, from), lessonDiagramState(id, to), diagram, "jump");
      assert.deepEqual(plan.transfers, [], id);
      assert.ok(Object.values(plan.moments).every(moment => moment === 0), id);
      assert.equal(plan.evidence, 0, id);
      for (const bar of plan.bars) assert.deepEqual([bar.delay, bar.duration], [0, MOTION.grow], id);
      if (plan.clock) assert.equal(plan.clock.duration, MOTION.grow, id);
    }
  }
});

test("in Agent Teams what changes place travels: each task, message and notice arrives by a transfer", () => {
  const diagram = lessonDiagrams.teams;
  const kinds = new Map(diagram.cells.map(cell => [cell.id, cell]));
  for (const { before, after } of steps.filter(step => step.id === "teams")) {
    const plan = motionPlan(before, after, diagram, "play");
    for (const key of plan.changed) {
      const cell = kinds.get(key);
      const appears = before.cells[key].tone === "idle" && after.cells[key].tone !== "idle";
      const leaves = before.cells[key].tone !== "idle" && after.cells[key].tone === "idle";
      // Only what a person typed into a member's Session appears where it is written.
      if (appears && cell.kind !== "member" && cell.role !== "user") {
        assert.ok(after.transfers.some(move => move.to === key), `${key} arrives`);
      }
      if (leaves) assert.ok(after.transfers.some(move => move.from === key), `${key} leaves as a pill`);
    }
  }
  // A member's rows keep their room while unseen, and "Empty" holds the first row's place, so nothing moves.
  assert.match(css, /:is\(\.team-row, \.team-task\)\[aria-hidden="true"\] \{ visibility: hidden; \}/);
  assert.match(lessonDiagramMarkup("teams"), /class="team-empty" data-empty>Empty</);
});

test("the cursor stands under the bars, which are opaque, and a bar's words stay inside it", () => {
  assert.doesNotMatch(rule(".diagram-time-cursor"), /z-index/);
  const plan = rule(".schedule-bar::before");
  assert.match(plan, /z-index: -2;/);
  assert.match(plan, /background: var\(--surface\);/);
  assert.match(rule(".schedule-bar"), /grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(rule(".schedule-bar > :is(.diagram-name, .diagram-status)"), /min-width: 0; max-width: 100%;/);
  assert.match(rule(".schedule-bar .diagram-label"), /overflow: hidden; text-overflow: ellipsis;/);
  // A fill grows from the left by clipping, so its corners and a wait's dashes stay as drawn.
  assert.match(rule(".schedule-elapsed"), /clip-path: inset\(0 calc\(\(1 - var\(--elapsed\)\) \* 100%\) 0 0\);/);
  for (const [id, diagram] of Object.entries(lessonDiagrams).filter(([, diagram]) => diagram.columns !== undefined)) {
    const markup = lessonDiagramMarkup(id);
    const bars = [...markup.matchAll(/class="diagram-datum schedule-bar[^"]*"[\s\S]*?<\/div>/g)];
    assert.equal(bars.length, diagram.cells.length, id);
    for (const [bar] of bars) assert.match(bar, /<span class="diagram-label">/, id);
  }
  // A pill too wide for its bar gives up its dot, then its words, at the same height.
  assert.match(rule(".diagram-status > span.is-tight::before"), /display: none;/);
  assert.match(rule(".diagram-status > span.is-dot"), /font-size: 0;/);
});

test("the stylesheet moves with the same tokens as the script", () => {
  const block = rule(".lesson-diagram");
  assert.match(block, new RegExp(`--motion-fade: ${MOTION.fade}ms;`));
  assert.match(block, new RegExp(`--motion-grow: ${MOTION.grow}ms;`));
  assert.ok(block.includes(`--motion-ease: ${MOTION.ease};`));
  // Without motion, nothing the stylesheet moves itself is left to transition.
  assert.match(css, /prefers-reduced-motion: reduce\) \{\n {2}\.lesson-diagram :is\([^)]*\.program-way, \.schedule-difference\) \{ transition: none; \}/);
});
