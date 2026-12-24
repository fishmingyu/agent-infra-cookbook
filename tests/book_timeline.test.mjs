import assert from "node:assert/strict";
import test from "node:test";
import { flowTimeline } from "../book/learn/flow.mjs";
import { timelineFrame, timelineMarkup, timelinePlan, timelinePosition, timelineSeek } from "../book/learn/timeline.mjs";

const stages = [
  { name: "Start", does: "Read input", frames: 3 },
  { name: "Save", does: "Record work", frames: 2 },
  { name: "Resume", frames: 4 },
];

test("a lesson chooses its frame interval without changing the shared default", () => {
  assert.equal(timelinePlan(stages).frameMs, 900);
  assert.equal(timelinePlan(stages, { frameMs: 2100 }).frameMs, 2100);
  assert.equal(flowTimeline("durable").frameMs, 1800);
  assert.equal(flowTimeline("sessions").frameMs, 2300);
  assert.equal(flowTimeline("safety").frameMs, 1900);
});

test("single-frame navigation crosses chapter boundaries and stops at the ends", () => {
  const plan = timelinePlan(stages);
  assert.deepEqual(plan.offsets, [0, 3, 5]);
  assert.equal(plan.end, 8);
  assert.deepEqual(timelineFrame(plan, 2), { stage: 0, frame: 2 });
  assert.deepEqual(timelineFrame(plan, 3), { stage: 1, frame: 0 });
  assert.deepEqual(timelineFrame(plan, 4), { stage: 1, frame: 1 });
  assert.deepEqual(timelineFrame(plan, 5), { stage: 2, frame: 0 });
  assert.deepEqual(timelineFrame(plan, -1), { stage: 0, frame: 0 });
  assert.deepEqual(timelineFrame(plan, 9), { stage: 2, frame: 3 });
});

test("the template connects equally spaced stage dots to numbered labels, plus frame controls", () => {
  const markup = timelineMarkup(timelinePlan(stages), 1);
  for (const name of ["Previous frame", "Next frame", "Playback position"])
    assert.ok(markup.includes(`aria-label="${name}"`));
  assert.equal((markup.match(/data-time-mark=/g) || []).length, 3);
  assert.equal((markup.match(/data-time-guide=/g) || []).length, 3);
  assert.match(markup, /data-tw-stage="1" aria-current="step"/);
  assert.match(markup, /max="300"/);
  const one = timelineMarkup(timelinePlan([{ name: "A < B", frames: 1 }]));
  assert.ok(one.includes("A &lt; B") && !one.includes("NaN"));
});

test("equal stage spacing preserves every frame even when chapter lengths differ", () => {
  for (const plan of [timelinePlan(stages), flowTimeline("sessions"),
    timelinePlan([{ name: "One", frames: 1 }, { name: "Two", frames: 1 }]),
    timelinePlan([{ name: "Only", frames: 1 }])]) {
    for (let frame = 0; frame <= plan.end; frame++)
      assert.equal(timelineSeek(plan, timelinePosition(plan, frame)), frame);
    assert.equal(timelineSeek(plan, -1), 0);
    assert.equal(timelineSeek(plan, plan.stages.length * 100), plan.end);
  }
  // Sessions' stages hold 8, 2 and 3 frames: the first's eighth frame stands at 700/8, the second's at 150, and
  // the last at 300.
  const plan = flowTimeline("sessions");
  assert.deepEqual(plan.offsets.map(frame => timelinePosition(plan, frame)), [0, 100, 200]);
  assert.equal(timelinePosition(plan, 7), 700 / 8);
  assert.deepEqual([90, 99, 100, 166, 199, 200, 300].map(value => timelineSeek(plan, value)), [7, 8, 8, 9, 10, 10, 12]);
});

test("a press on a stage's dot lands on that stage's first frame, not the end of the stage before", () => {
  // The track reads a press by its pixel: the dot's center read 99.9916 in Shared Budget, and its left half less, so
  // a press there landed on the last frame of the stage before, with the stage before still marked as current.
  for (const plan of [timelinePlan(stages), flowTimeline("budget"), flowTimeline("sessions")]) {
    plan.offsets.forEach((offset, stage) => {
      for (const short of [0, 0.01, 2]) assert.equal(timelineSeek(plan, stage * 100 - short), offset, `${stage} - ${short}`);
      assert.equal(timelineSeek(plan, stage * 100 + 2), offset);
    });
  }
});
