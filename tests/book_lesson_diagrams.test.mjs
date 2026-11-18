import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramMarkup, lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";
import { lessonNumber } from "../book/learn/learning-path.mjs";
import { MARKS } from "../book/learn/marks.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lessons = [course.introduction, ...course.lessons];
const finalFrame = id => lessonDiagramState(id, Infinity).cells;

test("the new diagrams cover exactly lessons 17–25 and use the shared timeline and marks", () => {
  const entries = Object.entries(lessonDiagrams);
  assert.deepEqual(entries.map(([id]) => lessonNumber(lessons, lessons.find(lesson => lesson.id === id))),
    ["17", "18", "19", "20", "21", "22", "23", "24", "25"]);
  for (const [id, diagram] of entries) {
    const markup = lessonDiagramMarkup(id);
    assert.match(markup, /class="flow-scrubber"/);
    assert.match(markup, /class="part-mark"/);
    const parts = [...(diagram.rows ?? []), ...diagram.cells].flatMap(({ part }) => part ? [part] : []);
    for (const part of parts) assert.ok(MARKS[part], part);
    const targets = new Set(diagram.cells.map(cell => cell.id));
    for (const stage of diagram.stages) {
      for (const frame of stage.frames) {
        for (const id of Object.keys(frame.changes)) assert.ok(targets.has(id), id);
        if (diagram.ticks) assert.ok(frame.time >= 0 && frame.time <= diagram.columns);
        if (frame.transfer) {
          assert.ok(targets.has(frame.transfer.from), frame.transfer.from);
          assert.ok(targets.has(frame.transfer.to), frame.transfer.to);
        }
      }
    }
  }
});

test("parallel work still waits for the last input and background results wait for a request", () => {
  const { "parallel-compare": comparison, "serial-compare": serial } = finalFrame("subagents");
  assert.equal(comparison.status, "Ends at 5");
  assert.equal(serial.status, "Ends at 7");
  assert.equal(lessonDiagramState("async", 4).cells.page.status, "Ready · queued");
  assert.equal(finalFrame("async").page.status, "Delivered");
});

test("recovery distinguishes an effect from its saved result and binds approval to the same call", () => {
  const durable = finalFrame("durable");
  assert.equal(durable.order.status, "Placed");
  assert.equal(durable.result.status, "No saved result");
  const approvals = finalFrame("approvals");
  assert.equal(approvals["tool-a"].status, "Order placed");
  assert.equal(approvals["tool-b"].status, "Paused");
});

test("the scored denominator excludes connection errors and the outcome can fail after a text pass", () => {
  assert.equal(finalFrame("eval").scored.status, "2 of 3 passed");
  const trajectory = finalFrame("trajectory");
  assert.equal(trajectory["text-grade"].tone, "ok");
  assert.equal(trajectory["world-grade"].tone, "bad");
});
