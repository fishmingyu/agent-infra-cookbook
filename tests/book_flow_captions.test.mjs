import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { flowStages, flowState, hasFlow } from "../book/learn/flow.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
// Structured Output's page draws figures of its own (structured-output.mjs); its older flow is registered, not shown.
const SHOWN = course.lessons.map((lesson) => lesson.id).filter((id) => hasFlow(id) && id !== "output");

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
