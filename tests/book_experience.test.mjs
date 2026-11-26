// Skills From Experience keeps the contract of agent/ext/experience.py, as examples/61_skills_from_experience.py runs
// it: a draft only from a trial the folder confirms, a refusal before anyone is asked when a held-out task does worse,
// approval only after the replays, and a Catalog that reads only what was admitted.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { flowStages, flowState } from "../book/learn/flow.mjs";
import { events } from "../book/learn/films.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = course.lessons.find((item) => item.id === "experience");
const frames = flowStages("experience").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("experience", s, frame) })));
const metric = (state, key) => state.metrics[key].join(" ").trim();
const where = (state, key) => state.things[key].at.join(",");

test("a skill is drafted only from a trial the folder confirmed; the June trial's “Saved.” drafts nothing", () => {
  assert.deepEqual(flowStages("experience").map((stage) => [stage.name, stage.tag]),
    [["Grade", ""], ["Draft", ""], ["Replay", ""], ["Approve", ""], ["Regress", "problem"], ["Refuse", "fix"]]);
  const graded = frames.filter((state) => state.stage === "Grade").at(-1);
  assert.deepEqual(["gJuly", "gJune", "gMeals"].map((key) => graded.things[key].is), ["is-landed", "is-stopped", "is-landed"]);
  // Each draft appears through the draft line, only after the trial it comes from has passed.
  const drafted = frames.filter((state) => state.active.includes("draft"));
  assert.deepEqual(drafted.map((state) => [state.things.monthly.show, state.things.meals.show]), [[true, false], [true, true]]);
  for (const state of drafted) assert.ok(state.things.gJuly.is === "is-landed" && state.things.gMeals.is === "is-landed");
  // The draft lane is never lit while the June trial is the subject, and only two drafts exist.
  const june = frames.find((state) => state.caption.startsWith("Nothing is drafted from the June trial"));
  assert.ok(june && !june.active.includes("draft"));
  assert.equal(metric(frames.filter((state) => state.stage === "Draft").at(-1), "staged"), "2 drafts");
});

test("approval is asked only after the replays show no held-out task did worse, and never for the regressing draft", () => {
  const asked = frames.filter((state) => state.things.ask.show);
  assert.ok(asked.length > 0);
  for (const state of asked) {
    assert.equal(where(state, "monthly"), where(frames.find((each) => each.stage === "Replay"), "monthly"));
    assert.deepEqual([state.things.aReport.is, state.things.aMeals.is], ["is-landed", "is-landed"]);
    assert.deepEqual([metric(state, "report"), metric(state, "meals")], ["failed → passed ok", "passed → passed ok"]);
  }
  // While meals-total is under review nobody is asked, and its replay shows the August meals total falling.
  const review = frames.filter((state) => state.things.meals.is === "is-trying" || state.stage === "Refuse");
  assert.ok(review.every((state) => !state.things.ask.show && !state.things.say.show));
  const regressed = frames.filter((state) => state.stage === "Regress").at(-1);
  assert.deepEqual([metric(regressed, "report"), metric(regressed, "meals")], ["passed → passed ok", "passed → failed bad"]);
  assert.deepEqual([regressed.things.aReport.is, regressed.things.aMeals.is], ["is-landed", "is-stopped"]);
});

test("only the admitted skill reaches skills/, which the Catalog reads; the refused draft stays in staging", () => {
  const last = frames.at(-1);
  const admitted = frames.find((state) => state.active.includes("admit"));
  assert.ok(admitted.things.monthly.is === "is-landed" && admitted.stage === "Approve");
  assert.equal(where(last, "monthly"), where(admitted, "monthly"));
  assert.equal(last.things.meals.is, "is-stopped");
  assert.ok(last.active.includes("back") && last.things.meals.at[0] < admitted.things.monthly.at[0]);
  assert.ok(!frames.some((state) => state.things.meals.at[0] >= admitted.things.monthly.at[0] - 1));
  assert.equal(metric(last, "listed"), "monthly-report");
  assert.equal(metric(last, "staged"), "meals-total");
});

test("the film plays the example's run: two drafts, one approval, one refusal", () => {
  const run = events("experience", {}).events;
  assert.deepEqual(run.filter((event) => event.label.startsWith("draft_skill")).map((event) => event.label),
    ["draft_skill(july-report) → monthly-report", "draft_skill(june-report) → None",
      "draft_skill(july-meals) → meals-total"]);
  const approvals = run.filter((event) => event.kind === "approval");
  assert.deepEqual(approvals.map((event) => [event.label, event.status]),
    [["admit_skill monthly-report", "waiting"], ["approve(call) → True", "approved"]]);
  // The replays come before the approval, and the refusal follows the regressing replay with no approval between.
  const firstApproval = run.indexOf(approvals[0]);
  assert.deepEqual(run.slice(firstApproval - 2, firstApproval).map((event) => event.label), [
    "august-report: failed → passed with it", "august-meals: passed → passed with it"]);
  const refused = run.findIndex((event) => event.label.startsWith("refused"));
  assert.equal(run[refused - 1].label, "august-meals: passed → failed with it");
  assert.ok(run.slice(firstApproval + 2).every((event) => event.kind !== "approval"));
  assert.deepEqual(run.at(-1).bars.admitted.map((segment) => segment.label), ["monthly-report"]);
  assert.deepEqual(run.at(-1).bars.staged.map((segment) => segment.label), ["meals-total"]);
  // The specimen is the draft the example writes, and it names no month.
  const skill = lesson.resources.find((block) => block.kind === "specimen").parts[0].code;
  assert.match(skill, /^---\nname: monthly-report\n/);
  assert.doesNotMatch(skill, /July|reports\//);
});
