import assert from "node:assert/strict";
import test from "node:test";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramScene } from "../book/learn/lesson-diagram-scenes.mjs";
import { lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";

test("schedule bars expose elapsed time and preserve the completed serial comparison", () => {
  const at = (id, frame, cell) => lessonDiagramState(id, frame).cells[cell].elapsed;
  assert.equal(at("subagents", 0, "serial-a"), 0);
  assert.equal(at("subagents", 4, "serial-a"), 1);
  assert.equal(at("subagents", 4, "parallel-a"), 0);
  assert.equal(at("subagents", 5, "parallel-b"), 2 / 3);
  assert.equal(at("async", 1, "page"), 0);
  assert.equal(at("async", 2, "page"), 1 / 2);
  assert.equal(at("async", 2, "request-3"), 0);
  assert.equal(at("async", 3, "request-3"), 1 / 3);
});

test("case evidence and completed handoffs appear only in the frames that establish them", () => {
  const scene = (id, position) => lessonDiagramScene(id, lessonDiagrams[id], lessonDiagramState(id, position));
  assert.match(scene("durable", 0), /data-cell="order"[^>]*aria-hidden="true"/);
  assert.match(scene("durable", Infinity), /data-cell="order"[^>]*aria-hidden="false"/);
  const before = scene("approvals", 2), after = scene("approvals", Infinity);
  assert.match(before, /data-cell="review-b"[^>]*aria-hidden="true"/);
  assert.match(before, /data-link="1"[^>]*aria-hidden="true"/);
  assert.match(after, /data-cell="review-b"[^>]*aria-hidden="false"/);
  assert.match(after, /data-link="1"[^>]*aria-hidden="false"/);
  assert.match(before, /class="diagram-name">\s*Run Journal<\/span>/);
});
