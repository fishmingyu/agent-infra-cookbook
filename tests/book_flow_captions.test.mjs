import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { flowStages, flowState, hasFlow } from "../book/learn/flow.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
// Structured Output's page draws figures of its own (structured-output.mjs); its older flow is registered, not shown.
// A lesson may play a second flow, named by its block's `figure`, as Plans & Verification plays its plan's steps.
const SHOWN = course.lessons.flatMap((lesson) => [lesson.id, ...(lesson.resources ?? [])
  .flatMap((block) => block.kind === "flow" && block.figure ? [block.figure] : [])])
  .filter((id) => hasFlow(id) && id !== "output");

// A frame with no sentence of its own keeps the one before it, so a reader who steps would see the picture move and
// read the same words again. A frame where something sets off says what is happening; the frame where its effect
// shows says what it did (DESIGN.md, "a short cue may direct attention while an action is in flight").
test("every frame of a flow figure says something the frame before it did not", () => {
  assert.ok(SHOWN.length > 20);
  for (const id of SHOWN) {
    let before = null;
    flowStages(id).forEach((stage, s) => {
      for (let f = 0; f < stage.frames; f++) {
        const { caption } = flowState(id, s, f);
        assert.ok(caption, `${id}, ${stage.name}, frame ${f + 1} has no sentence`);
        assert.notEqual(caption, before, `${id}, ${stage.name}, frame ${f + 1} repeats: ${caption}`);
        before = caption;
      }
    });
  }
});

// A stage's name is a short label, written as a sentence starts: only its first word, a name such as "Oslo", or a
// header such as Retry-After takes a capital, as DESIGN.md asks of headings. Figure titles are titles and keep theirs.
test("every stage of a flow figure or a lesson diagram is named in sentence case", async () => {
  const { lessonDiagrams } = await import("../book/learn/lesson-diagram-content.mjs");
  const names = [...SHOWN.flatMap((id) => flowStages(id).map((stage) => [id, stage.name])),
    ...Object.entries(lessonDiagrams).flatMap(([id, diagram]) => diagram.stages.map((stage) => [id, stage.name]))];
  assert.ok(names.length > 150);
  const NAMES = new Set(["Oslo", "Retry-After"]);
  for (const [id, name] of names) {
    const capital = name.split(" ").slice(1)
      .find((word) => /^[A-Z]/.test(word) && !NAMES.has(word) && !/^[A-Z0-9]+$/.test(word));
    assert.equal(capital, undefined, `${id}: "${name}"`);
  }
});
