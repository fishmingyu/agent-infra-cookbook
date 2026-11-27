import assert from "node:assert/strict";
import test from "node:test";
import { lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";

test("schedule bars expose elapsed time and preserve the completed serial comparison", () => {
  const at = (id, frame, cell) => lessonDiagramState(id, frame).cells[cell].elapsed;
  assert.equal(at("subagents", 0, "serial-a"), 0);
  assert.equal(at("subagents", 4, "serial-a"), 1);
  assert.equal(at("subagents", 4, "parallel-a"), 0);
  assert.equal(at("subagents", 5, "parallel-b"), 2 / 3);
  assert.equal(at("async", 1, "page"), 0);
  assert.equal(at("async", 2, "page"), 1 / 7);
  assert.equal(at("async", 3, "request-3"), 0);
  assert.equal(at("async", 4, "request-3"), 1 / 3);
});
