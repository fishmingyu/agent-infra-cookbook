// Optimize the Prompt keeps the contract of agent/ext/improve/optimize.py, as examples/60_optimize_prompt.py runs it: the
// reflection reads only failed search trials, a candidate is kept only if the search split rises and the held-out
// split does not fall, and every candidate, kept or not, is a line of the lineage.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { events } from "../book/learn/films.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = course.lessons.find((item) => item.id === "optimize");
const frames = flowStages("optimize").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("optimize", s, frame) })));
const atEnd = (name) => frames.filter((state) => state.stage === name).at(-1);
const metric = (state, key) => state.metrics[key].join(" ").trim();
// The scores examples/60_optimize_prompt.py prints for its three candidates (tests/test_examples.py pins them).
const PRINTED = { 0: ["0.33", "0.50"], 1: ["0.67", "1.00"], 2: ["1.00", "0.50"] };

test("the figure plays the example's two rounds: the multiply rule is kept, the memorized answer rejected", () => {
  assert.deepEqual(flowStages("optimize").map((stage) => [stage.name, stage.tag]),
    [["Run", ""], ["Reflect", ""], ["Gate", ""], ["Keep", ""], ["Overfit", "problem"], ["Reject", "fix"]]);
  // Candidate 0's scores, then each candidate's change from the kept prompt, with the gate's tone.
  assert.deepEqual([metric(atEnd("Run"), "search"), metric(atEnd("Run"), "held")], PRINTED[0]);
  assert.deepEqual([metric(atEnd("Gate"), "search"), metric(atEnd("Gate"), "held")],
    [`${PRINTED[0][0]} → ${PRINTED[1][0]} ok`, `${PRINTED[0][1]} → ${PRINTED[1][1]} ok`]);
  const rejected = frames.find((state) => state.things.p4.is === "is-stopped");
  assert.deepEqual([metric(rejected, "search"), metric(rejected, "held")],
    [`${PRINTED[1][0]} → ${PRINTED[2][0]} ok`, `${PRINTED[1][1]} → ${PRINTED[2][1]} bad`]);
  // The rejected candidate is the one whose held-out split fell, after its search split rose.
  assert.ok(Number(PRINTED[2][0]) > Number(PRINTED[1][0]) && Number(PRINTED[2][1]) < Number(PRINTED[1][1]));
  assert.equal(rejected.stage, "Reject");
  const last = frames.at(-1);
  assert.equal(metric(last, "prompt"), "candidate 1 ok");
  assert.ok(last.things.p3.show && !last.things.p4.show, "the kept prompt has the multiply line alone");
  // Beside the kept prompt the figure shows that prompt's own scores and trials, not those of the rejected one.
  assert.deepEqual([metric(last, "search"), metric(last, "held")], PRINTED[1]);
  assert.deepEqual(["sAdd", "sMul", "sTight", "hAdd", "hMul"].map((key) => last.things[key].is),
    ["is-landed", "is-landed", "is-stopped", "is-landed", "is-landed"]);
});

test("a candidate is kept only once both splits are scored, and only if search rose and held-out did not fall", () => {
  const kept = frames.findIndex((state) => state.things.p3.is === "is-landed");
  const scored = frames.findIndex((state) => metric(state, "held").startsWith("0.50 → 1.00"));
  assert.ok(scored >= 0 && kept > scored, "kept after its held-out score");
  assert.equal(frames[kept].stage, "Keep");
  // While a candidate is under test its line is marked as tried, and the kept prompt is still the one before it.
  for (const state of frames.filter((each) => each.things.p3.is === "is-trying")) assert.equal(metric(state, "prompt"), "candidate 0");
  for (const state of frames.filter((each) => each.things.p4.is === "is-trying")) assert.equal(metric(state, "prompt"), "candidate 1");
});

test("the reflection reads the failed search trials and no held-out task", () => {
  const figure = flowMarkup("optimize");
  // One line leaves the search split for the prompt, and none leaves the held-out split: only a run reaches it.
  const lanes = [...figure.matchAll(/data-edge="([^"]+)"\s+d="M(\d+) (\d+)H(\d+)"/g)]
    .map(([, id, from, y, to]) => ({ id, from: Number(from), y: Number(y), to: Number(to) }));
  const box = (part) => figure.replace(/\s+/g, " ")
    .match(new RegExp(`data-part="${part}"[^>]*left:(\\d+)px;top:(\\d+)px;width:(\\d+)px;height:(\\d+)px`)).slice(1).map(Number);
  const [, heldTop, , heldHeight] = box("held");
  const [searchX, , searchW] = box("search");
  const leaving = lanes.filter((lane) => lane.from === searchX + searchW);
  assert.deepEqual(leaving.map((lane) => lane.id), ["failed"]);
  assert.ok(leaving.every((lane) => lane.y < heldTop));
  assert.ok(!lanes.some((lane) => lane.from === searchX + searchW && lane.y > heldTop && lane.y < heldTop + heldHeight));
  // Failed trials travel only while the reflection is fed: the "failed" line is lit only with the trials on it.
  for (const state of frames.filter((each) => each.active.includes("failed")))
    assert.ok(state.things.failed1.show || state.things.failed2.show, state.caption);
});

test("every candidate, the rejected one too, becomes a line of the lineage", () => {
  const rows = ["l0", "l1", "l2"];
  const last = frames.at(-1);
  assert.deepEqual(rows.map((key) => [last.things[key].show, last.things[key].is]),
    [[true, "is-landed"], [true, "is-landed"], [true, "is-stopped"]]);
  assert.equal(metric(last, "lineage"), "3 lines");
  // A line is written once its candidate is decided, through the write line.
  for (const key of rows) {
    const written = frames.findIndex((state) => state.things[key].show);
    assert.ok(frames[written].active.includes("write"), key);
  }
  const specimen = lessonResourcesMarkup(lesson);
  assert.match(specimen, /lineage\.jsonl/);
  const lines = lesson.resources.find((block) => block.kind === "specimen").parts[0].code.split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(lines.map(({ id, parent, accepted }) => [id, parent, accepted]), [[0, null, true], [1, 0, true], [2, 1, false]]);
  assert.deepEqual(lines.map(({ search, held_out }) => [search.toFixed(2), held_out.toFixed(2)]), Object.values(PRINTED));
});

test("the film plays the example's run, and without a held-out split the memorized answer is kept", () => {
  const checked = events("optimize", { heldOut: "checked" }).events;
  const gates = checked.filter((event) => event.tag === "gate").map((event) => event.label);
  assert.deepEqual(gates, ["0.33 → 0.67 rose · held-out 0.50 → 1.00 held", "0.67 → 1.00 rose · held-out 1.00 → 0.50 fell"]);
  assert.deepEqual(checked.filter((event) => event.tag === "lineage").map((event) => event.label),
    ["lineage += candidate 0 · kept", "lineage += candidate 1 · kept", "lineage += candidate 2 · rejected"]);
  assert.deepEqual(checked.at(-1).bars.lineage.map((segment) => segment.label), ["0 kept", "1 kept", "2 rejected"]);
  assert.equal(checked.at(-1).label, "prompt now: candidate 1");
  // The reflection's requests are sent before any held-out score of their candidate.
  const reflect = checked.findIndex((event) => event.label.startsWith("reflect"));
  assert.ok(checked.slice(0, reflect).filter((event) => event.tag === "held-out").length === 1);
  const none = events("optimize", { heldOut: "none" }).events;
  assert.ok(!none.some((event) => event.tag === "held-out"));
  assert.equal(none.at(-1).label, "prompt now: candidate 2");
  assert.deepEqual(none.filter((event) => event.tag === "lineage").map((event) => event.label.split(" · ")[1]),
    ["kept", "kept", "kept"]);
});

// The examples run offline with the standard library; python3 is skipped only where it is missing.
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: new URL("../", import.meta.url), encoding: "utf8",
      timeout: 60000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

test("the figure's scores and its last frame are what examples/60_optimize_prompt.py prints", (t) => {
  const out = python(["-m", "examples.60_optimize_prompt"]);
  if (out === null) return t.skip("python3 is not installed");
  const printed = {};
  let id;
  for (const line of out.split("\n")) {
    const candidate = line.match(/^candidate (\d+):/);
    if (candidate) [, id] = candidate;
    const split = line.match(/^ {2}(search|held-out) +([\d.]+) /);
    if (split) (printed[id] ??= []).push(split[2]);
  }
  assert.deepEqual(printed, PRINTED);
  // optimize puts the agent's own prompt back and returns the best candidate kept; the example sets that one, as the
  // figure's last frame says.
  const [, best] = out.match(/^prompt now: candidate (\d+)$/m);
  assert.equal(metric(frames.at(-1), "prompt"), `candidate ${best} ok`);
  assert.equal(frames.at(-1).caption, `Candidate ${best} is returned with its scores, and the example makes it the agent’s prompt.`);
});
