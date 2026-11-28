// Skills From Experience keeps the contract of agent/ext/improve/experience.py, as examples/61_skills_from_experience.py runs
// it: a draft only from a trial the folder confirms, a refusal before anyone is asked when a held-out task does worse,
// approval only after the replays, and a Catalog that reads only what was admitted.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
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
  // The person asked stands outside the runtime, under Admission: the call goes down to the Reviewer and the answer
  // comes back up, each resting in the part it goes to.
  const figure = flowMarkup("experience");
  const box = (part) => figure.replace(/\s+/g, " ")
    .match(new RegExp(`data-part="${part}"[^>]*left:(\\d+)px;top:(\\d+)px;width:(\\d+)px;height:(\\d+)px`))
    .slice(1).map(Number);
  const inside = ([x, y], [left, top, width, height]) => x > left && x < left + width && y > top && y < top + height;
  assert.match(figure, /class="flow-part is-top is-outside" data-part="reviewer"/);
  const [, admitTop, , admitHeight] = box("admit");
  assert.ok(box("reviewer")[1] > admitTop + admitHeight);
  for (const state of asked) assert.ok(inside(state.things.ask.at, box("reviewer")) && state.active.includes("ask"));
  const answered = frames.filter((state) => state.things.say.show);
  assert.ok(answered.length);
  for (const state of answered) assert.ok(inside(state.things.say.at, box("admit")) && !state.things.ask.show);
  assert.ok(answered.some((state) => state.active.includes("answer")));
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
  assert.ok(!frames.some((state) => state.things.meals.at[0] >= admitted.things.monthly.at[0] - 1));
  assert.equal(metric(last, "listed"), "monthly-report");
  assert.equal(metric(last, "staged"), "meals-total");
});

// The staging/ part's box, and the drafts standing in it at a frame, by name.
const figureBox = (part) => flowMarkup("experience").replace(/\s+/g, " ")
  .match(new RegExp(`data-part="${part}"[^>]*left:(\\d+)px;top:(\\d+)px;width:(\\d+)px;height:(\\d+)px`))
  .slice(1).map(Number);
const within = ([x, y], [left, top, width, height]) => x > left && x < left + width && y > top && y < top + height;
const DRAFTS = { monthly: "monthly-report", meals: "meals-total" };
const inStaging = (state) => Object.entries(DRAFTS)
  .filter(([key]) => state.things[key].show && within(state.things[key].at, figureBox("staging"))).map(([, name]) => name);
const stagedText = (names) => names.length === 0 ? "nothing" : names.length === 1 ? names[0] : `${names.length} drafts`;

test("a draft leaves staging/ only when admit_skill moves it: Admission replays it by its path, and a refusal moves nothing", () => {
  // agent/ext/improve/experience.py moves a directory in one place, admit_skill, which admit reaches only past the refusal.
  const source = readFileSync(new URL("../agent/ext/improve/experience.py", import.meta.url), "utf8");
  assert.equal(source.match(/shutil\.move\(/g).length, 1);
  const admitCode = source.slice(source.indexOf("def admit("));
  assert.ok(admitCode.indexOf("if worse:") < admitCode.indexOf("def admit_skill(")
    && admitCode.indexOf("def admit_skill(") < admitCode.indexOf("shutil.move("));
  // Each draft stands in staging/ at every frame it shows, until the one frame that moves monthly-report along the
  // admit line; "In staging" names what stands there.
  const admitted = frames.findIndex((state) => state.active.includes("admit"));
  frames.forEach((state, n) => {
    for (const [key, name] of Object.entries(DRAFTS)) {
      if (!state.things[key].show) continue;
      const moved = key === "monthly" && n >= admitted;
      assert.equal(within(state.things[key].at, figureBox(moved ? "skills" : "staging")), true, `${n}: ${name}`);
    }
    assert.equal(metric(state, "staged"), stagedText(inStaging(state)), `frame ${n}: ${state.caption}`);
  });
  // While a draft is replayed, Admission holds its path, and the draft itself is under test where it stands.
  for (const [key, path] of [["monthly", "monthlyAt"], ["meals", "mealsAt"]]) {
    const replayed = frames.filter((state) => state.things[path].show);
    assert.ok(replayed.length > 0, path);
    for (const state of replayed) {
      assert.ok(within(state.things[path].at, figureBox("admit")), path);
      assert.ok(inStaging(state).includes(DRAFTS[key]), `${state.caption}: ${DRAFTS[key]} is in staging/`);
    }
    assert.match(flowMarkup("experience"), new RegExp(`>staging/${DRAFTS[key]}<`));
  }
  // The refusal is said where the refused draft stands, and nothing travels: no line lights, no draft changes place.
  const refused = frames.filter((state) => state.stage === "Refuse");
  assert.equal(refused.at(-1).caption, "It stays in staging, and the Catalog never lists it.");
  assert.deepEqual(refused.at(-1).about, ["staging"]);
  for (const state of refused) {
    assert.deepEqual(state.active, []);
    assert.equal(where(state, "meals"), where(frames.find((each) => each.things.meals.show), "meals"));
  }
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
  // The specimen is the draft the example writes, and it names no month.
  const skill = lesson.resources.find((block) => block.kind === "specimen").parts[0].code;
  assert.match(skill, /^---\nname: monthly-report\n/);
  assert.doesNotMatch(skill, /July|reports\//);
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

test("the figure grades, replays and admits as examples/61_skills_from_experience.py prints", (t) => {
  const out = python(["-m", "examples.61_skills_from_experience"]);
  if (out === null) return t.skip("python3 is not installed");
  // Each trial's grade, and the draft it gives or not.
  const graded = Object.fromEntries([...out.matchAll(/^([a-z]+-[a-z]+): (passed|failed): /gm)]
    .map(([, id, outcome]) => [id, outcome]));
  const end = frames.filter((state) => state.stage === "Grade").at(-1);
  assert.deepEqual(Object.fromEntries([["july-report", "gJuly"], ["june-report", "gJune"], ["july-meals", "gMeals"]]
    .map(([id, key]) => [id, end.things[key].is === "is-landed" ? "passed" : "failed"])), graded);
  // Each held-out replay, without the draft and with it, as the metrics over the stage show it.
  const replays = (name) => Object.fromEntries([...out.split(`admit ${name}?`)[1].matchAll(
    /^ {2}(august-[a-z]+): (passed|failed) without it, (passed|failed) with it$/gm)].slice(0, 2)
    .map(([, task, before, after]) => [task, `${before} → ${after}`]));
  const shown = (state) => ({ "august-report": metric(state, "report").split(" ").slice(0, 3).join(" "),
    "august-meals": metric(state, "meals").split(" ").slice(0, 3).join(" ") });
  assert.deepEqual(shown(frames.filter((state) => state.stage === "Replay").at(-1)), replays("monthly-report"));
  assert.deepEqual(shown(frames.filter((state) => state.stage === "Regress").at(-1)), replays("meals-total"));
  // The call the reviewer approves, and what the Catalog reads at the end.
  const [, call] = out.match(/approval asked: (admit_skill [a-z-]+): approved/);
  assert.match(flowMarkup("experience"), new RegExp(`>${call}<`));
  const [, listed] = out.match(/^catalog reads: (.+)$/m);
  assert.equal(metric(frames.at(-1), "listed"), listed);
  const [, staged] = out.match(/^staging: (.+)$/m);
  assert.equal(metric(frames.at(-1), "staged"), staged);
  // What staging/ holds as the example runs: each draft goes in as it is drafted, and leaves only once admitted; a
  // refusal leaves it. The figure says the same from the replays on: both drafts while monthly-report is replayed
  // and approved, then meals-total alone.
  const held = [], during = {};
  let under = null;
  for (const line of out.split("\n")) {
    const [, drafted] = line.match(/^ {2}drafted ([a-z-]+)$/) ?? [];
    if (drafted) held.push(drafted);
    const [, asked] = line.match(/^admit ([a-z-]+)\?$/) ?? [];
    if (asked) under = asked;
    if (/^ {2}admitted: /.test(line)) held.splice(held.indexOf(under), 1);
    if (under && /^ {2}(admitted|refused): /.test(line)) during[under] = { ...during[under], after: stagedText(held) };
    if (asked) during[under] = { replayed: stagedText(held) };
  }
  assert.equal(stagedText(held), staged);
  const admittedAt = frames.findIndex((state) => state.active.includes("admit"));
  for (const [name, key] of [["monthly-report", "monthlyAt"], ["meals-total", "mealsAt"]]) {
    const replayed = frames.filter((state, n) => state.things[key].show && (key === "mealsAt" || n < admittedAt));
    assert.ok(replayed.length > 0);
    for (const state of replayed) assert.equal(metric(state, "staged"), during[name].replayed, `${name}: ${state.caption}`);
  }
  assert.equal(metric(frames[admittedAt], "staged"), during["monthly-report"].after);
  assert.equal(metric(frames.at(-1), "staged"), during["meals-total"].after);
});
