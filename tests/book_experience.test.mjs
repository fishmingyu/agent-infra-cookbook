// Skills From Experience keeps the contract of agent/ext/improve/experience.py, as examples/61_skills_from_experience.py runs
// it: a draft only from a trial the folder confirms, a refusal before anyone is asked when a held-out task does worse,
// approval only after the replays, and a Catalog that reads only what was admitted. book_evidence_figures checks the
// drafts' lines and the printed rows against the example.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { DRAFTS, flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { events } from "../book/learn/films.mjs";

const frames = flowStages("experience").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("experience", s, frame) })));
const metric = (state, key) => state.metrics[key].join(" ").trim();
const figure = flowMarkup("experience");
// The words a row of the figure shows, without its markup.
const said = (key) => figure.match(new RegExp(`data-thing="${key}">([\\s\\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)`))[1]
  .replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const LINES = { "monthly-report": ["m", 9], "meals-total": ["n", 8] };
const lines = (name) => Array.from({ length: LINES[name][1] }, (_, n) => `${LINES[name][0]}${n + 1}`);
// What "staging/" reads over the stage: the drafts it holds, by name, or "empty".
const stagedText = (names) => names.length ? [...names].sort().join(", ") : "empty";

test("a skill is drafted only from a trial the folder confirmed; the June trial's “Saved.” drafts nothing", () => {
  assert.deepEqual(flowStages("experience").map((stage) => stage.name), ["Draft", "Replay", "Approve", "Refuse"]);
  // Each draft's lines appear through the draft line, only after the trial it comes from has passed.
  const drafted = frames.filter((state) => state.active.includes("draft"));
  assert.deepEqual(drafted.map((state) => ["m1", "n1"].map((key) => state.things[key].show)), [[true, false], [true, true]]);
  const [report, meals] = drafted;
  assert.ok(report.things.g1.show && said("g1").startsWith("july-report passed:"));
  assert.ok(meals.things.g3.show && said("g3").startsWith("july-meals passed:"));
  for (const [state, name] of [[report, "monthly-report"], [meals, "meals-total"]]) {
    assert.ok(lines(name).every((key) => state.things[key].is === "is-new"), name);
  }
  // The June trial's answer says it saved, but the folder has no june.md: it fails, and the draft line stays dark.
  const june = frames.find((state) => state.things.g2.show);
  assert.ok(june.things.g2.is === "is-stopped" && !june.active.includes("draft"));
  assert.equal(said("g2"), "june-report failed: answer 'Saved.'; no reports/june.md not drafted");
  assert.equal(metric(frames.filter((state) => state.stage === "Draft").at(-1), "staging"), "meals-total, monthly-report");
});

test("approval is asked only after the replays show no held-out task did worse, and never for the regressing draft", () => {
  const asked = frames.filter((state) => state.active.includes("ask"));
  assert.equal(asked.length, 1);
  const [ask] = asked;
  // Both replays of monthly-report stand above the question, and neither is worse with it.
  assert.ok(ask.things.r1.show && ask.things.r2.show && ask.things.h1.show);
  assert.deepEqual([said("r1"), said("r2")], ["august-report: failed without it, passed with it",
    "august-meals: passed without it, passed with it"]);
  assert.ok(frames.indexOf(ask) > frames.findIndex((state) => state.things.r2.show));
  // The person asked stands outside the runtime, beside Admission.
  assert.match(figure, /class="flow-part is-node is-outside" data-part="reviewer"/);
  // While meals-total is under review nobody is asked: its replay shows the August meals total falling, and the
  // refusal follows with no question between.
  const review = frames.filter((state) => state.things.h2.show);
  assert.ok(review.length && review.every((state) => !state.active.includes("ask") && !state.active.includes("approve")));
  const fell = review.find((state) => state.things.q2.show);
  assert.equal(said("q2"), "august-meals: passed without it, failed with it");
  assert.equal(fell.things.q2.is, "is-stopped");
  const refused = frames.at(-1);
  assert.equal(refused.things.q3.is, "is-stopped");
  assert.equal(said("q3"), "refused: held-out tasks did worse with it: august-meals");
});

test("only the admitted skill reaches skills/, which the Catalog reads; the refused draft stays in staging", () => {
  const moved = frames.filter((state) => state.active.includes("move"));
  assert.equal(moved.length, 1);
  const [move] = moved;
  assert.equal(move.stage, "Approve");
  assert.ok(move.things.mh2.show && !move.things.mh.show);
  assert.deepEqual([said("mh"), said("mh2")], ["staging/monthly-report/SKILL.md drafted",
    "skills/monthly-report/SKILL.md admitted"]);
  assert.deepEqual([metric(move, "staging"), metric(move, "catalog")], ["meals-total", "monthly-report ok"]);
  // Until the move nothing is listed; the refused draft keeps its place in staging/, marked refused.
  assert.ok(frames.slice(0, frames.indexOf(move)).every((state) => metric(state, "catalog") === "—"));
  const last = frames.at(-1);
  assert.ok(last.things.nh2.show && !last.things.nh.show && last.things.mh2.show);
  assert.equal(said("nh2"), "staging/meals-total/SKILL.md refused");
  assert.deepEqual([metric(last, "staging"), metric(last, "catalog")], ["meals-total", "monthly-report ok"]);
});

test("a draft leaves staging/ only when admit_skill moves it, and a refusal moves nothing", () => {
  // agent/ext/improve/experience.py moves a directory in one place, admit_skill, which admit reaches only past the refusal.
  const source = readFileSync(new URL("../agent/ext/improve/experience.py", import.meta.url), "utf8");
  assert.equal(source.match(/shutil\.move\(/g).length, 1);
  const admitCode = source.slice(source.indexOf("def admit("));
  assert.ok(admitCode.indexOf("if worse:") < admitCode.indexOf("def admit_skill(")
    && admitCode.indexOf("def admit_skill(") < admitCode.indexOf("shutil.move("));
  // A draft's lines stay where they are; only its name's path changes, at the move, and the refused one's never does.
  const at = (state, key) => state.things[key].at.join(",");
  for (const key of [...lines("monthly-report"), ...lines("meals-total")]) {
    const shown = frames.filter((state) => state.things[key].show);
    assert.ok(shown.every((state) => at(state, key) === at(shown[0], key)), key);
  }
  const move = frames.findIndex((state) => state.active.includes("move"));
  frames.forEach((state, n) => {
    if (state.things.m1.show) assert.equal(state.things[n < move ? "mh" : "mh2"].show, true, state.caption);
  });
  assert.ok(!frames.some((state) => state.things.nh.show && state.things.nh2.show));
  // The refusal is said where the refused draft stands, and nothing travels.
  const refused = frames.filter((state) => state.stage === "Refuse").at(-1);
  assert.equal(refused.caption, "So Admission refuses it before anyone is asked; it stays in `staging/`.");
  assert.deepEqual(refused.active, ["admission"]);
  assert.ok(!frames.some((state) => /goes back|returns? to staging/.test(state.caption)));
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
  // The draft admitted names no month; the one refused names July and July's file.
  assert.match(DRAFTS["monthly-report"].join("\n"), /^---\nname: monthly-report\n/);
  assert.doesNotMatch(DRAFTS["monthly-report"].join("\n"), /July|reports\//);
  assert.match(DRAFTS["meals-total"].join("\n"), /"July"[\s\S]*reports\/july-meals\.md/);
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

test("the figure's staging/ and Catalog read as examples/61_skills_from_experience.py runs", (t) => {
  const out = python(["-m", "examples.61_skills_from_experience"]);
  if (out === null) return t.skip("python3 is not installed");
  // Each trial's grade, as the rows of the drafts' panel show it.
  const graded = Object.fromEntries([...out.matchAll(/^([a-z]+-[a-z]+): (passed|failed): /gm)]
    .map(([, id, outcome]) => [id, outcome]));
  assert.deepEqual(Object.fromEntries(["g1", "g2", "g3"].map((key) => said(key).split(" ").slice(0, 2))
    .map(([task, outcome]) => [task, outcome.replace(":", "")])), graded);
  // The call the reviewer approves, and what the Catalog reads at the end.
  const [, call] = out.match(/approval asked: (admit_skill [a-z-]+): approved/);
  assert.ok(said("r3").includes(call));
  const [, listed] = out.match(/^catalog reads: (.+)$/m);
  assert.equal(frames.at(-1).metrics.catalog[0], listed);
  // What staging/ holds as the example runs: each draft goes in as it is drafted, and leaves only once admitted; a
  // refusal leaves it. The figure reads the same after each draft, after the admission and after the refusal.
  const held = [], seen = [];
  let under = null;
  for (const line of out.split("\n")) {
    const [, drafted] = line.match(/^ {2}drafted ([a-z-]+)$/) ?? [];
    if (drafted) held.push(drafted), seen.push(stagedText(held));
    const [, asked] = line.match(/^admit ([a-z-]+)\?$/) ?? [];
    if (asked) under = asked;
    if (/^ {2}admitted: /.test(line)) held.splice(held.indexOf(under), 1);
    if (/^ {2}(admitted|refused): /.test(line)) seen.push(stagedText(held));
  }
  const [, staged] = out.match(/^staging: (.+)$/m);
  assert.equal(stagedText(held), staged);
  const changes = frames.map((state) => metric(state, "staging")).filter((text, n, all) => n === 0 || text !== all[n - 1]);
  assert.deepEqual(changes, ["empty", ...seen.filter((text, n, all) => n === 0 || text !== all[n - 1])]);
  assert.equal(metric(frames.at(-1), "staging"), staged);
});
