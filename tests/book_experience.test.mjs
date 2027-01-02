// Skills From Experience plays the two skills of examples/61_skills_from_experience.py, one kept and one refused, by
// the contract of agent/ext/improve/experience.py: a skill is written only from a run whose report is in the folder,
// the held-out tasks run without it and with it, one that got worse refuses it, and only otherwise is a person asked.
// Here the page is held to that rule and to the stage's words; book_evidence_figures compares the skills' lines and
// every result with the example's run.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { events } from "../book/learn/films.mjs";
import { EXPERIENCE_RUN, flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
import { plain } from "../book/learn/text.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = course.lessons.find((item) => item.id === "experience");
const frames = flowStages("experience").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("experience", s, frame) })));
const captions = frames.map((state) => plain(state.caption));
const at = (start) => {
  const found = captions.findIndex((caption) => caption.startsWith(start));
  assert.ok(found >= 0, `no step says "${start}"`);
  return found;
};
const shows = (state, key) => Boolean(state.things[key].show);
const kept = (state) => state.metrics.kept[0];
// The rows of each skill's lines, and of the held-out tasks it is tried on.
const LINES = { "monthly-report": "m", "meals-total": "n" };
const lines = (name) => EXPERIENCE_RUN.skills[name].filter((line) => /^(description|\d)/.test(line))
  .map((_, n) => `${LINES[name]}${n + 1}`);

test("the page opens with the trouble and the line of the loop that changes, then says when a skill is kept", () => {
  const [lost, rule, ...rest] = leadSections("experience");
  assert.deepEqual([lost.title, rule.title, rest.length],
    ["What worked in July is lost", "When a new skill is kept", 0]);
  // The loop is the stage's, and the line marked in it writes the next candidate, beside what it did until now.
  assert.match(lost.figure, /<span class="is-listed">\s*child = propose\(parent, log\)<\/span>/);
  for (const beside of ["a new prompt in place of the old one", "a new skill beside the others"])
    assert.ok(lost.figure.includes(beside), beside);
  // A skill need not raise a score, as a prompt must: the reason is said, and the table sets the two rules together.
  assert.match(rule.text, /leave the score as it was, because no held-out task calls for it\./);
  assert.match(rule.text, /\*\*no harm\*\*, and \*\*a person\*\* decides/);
  const cells = [...rule.figure.matchAll(/<tr><th[^>]*>([\s\S]*?)<\/tr>/g)]
    .map(([, row]) => row.split(/<td[^>]*>/).map((cell) => cell.replace(/<[^>]+>/g, "").trim()));
  assert.deepEqual(cells.find(([name]) => name === "Kept if"),
    ["Kept if", "Practice rose, and held-out did not fall", "No held-out task got worse, and a person approved it"]);
  assert.match(lesson.takeaway, /\*\*no held-out task worse\*\* and \*\*a person\*\* approves it\.$/);
});

test("the page keeps to the stage's words, and the code card says the code's own once", () => {
  // The figure's words, without its buttons: one of them is Replay.
  const figure = flowMarkup("experience").replace(/<button[\s\S]*?<\/button>/g, "").replace(/<[^>]+>/g, " ");
  const page = JSON.stringify([lesson.summary, lesson.resources, lesson.takeaway, lesson.concepts, figure,
    leadSections("experience").map(({ title, sub, text }) => [title, sub, text])]);
  assert.doesNotMatch(page, /\bdraft|\badmi(t|ssion)|\bstaging\b|\bcatalog\b|\breplay|\breviewer\b|\breject|\bchild/i);
  for (const word of ["Proposer", "Candidate", "Grader", "Archive", "Practice Tasks", "Held-Out Tasks", "kept:",
    "refused:"]) assert.ok(page.includes(word), word);
  assert.match(lesson.codeAbout, /^The code calls a new skill a draft\. /);
  assert.match(lesson.exampleAbout, /the code’s words: a new skill is drafted, and a kept one is admitted\.$/);
  // What the scripted run cannot show is said once, under the figure.
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["flow"]);
  assert.match(lesson.resources[0].note,
    /^A scripted model plays .*\. It cannot show that a real model improves this way\.$/);
  assert.equal(page.match(/scripted/gi).length, 1);
});

test("a skill is written only from a run whose report the grader found in the folder", () => {
  assert.deepEqual(flowStages("experience").map((stage) => stage.name), ["Write", "Try", "Keep", "Failed run", "Refuse"]);
  const written = frames.filter((state) => state.active.includes("writes"));
  assert.deepEqual(written.map((state) => state.metrics.candidate[0]), ["monthly-report", "meals-total"]);
  for (const [state, row] of [[written[0], "p1"], [written[1], "p3"]]) {
    const name = state.metrics.candidate[0], [, passed] = EXPERIENCE_RUN.practice[Number(row[1]) - 1];
    // The run stands read beside the lines written from it, which were not there a step before. The proposer reads
    // that run and nothing out of the archive, so the line from there stays still.
    assert.ok(passed && shows(state, row) && state.active.includes(row), name);
    assert.ok(!state.active.includes("archive") && !state.active.includes("start"), name);
    assert.ok(lines(name).every((key) => state.things[key].is === "is-new"), name);
    assert.ok(lines(name).every((key) => !shows(frames[frames.indexOf(state) - 1], key)), name);
  }
  // June's answer says it saved, and the folder has no report: nothing is written from that run.
  const june = at("The next practice task is June’s report. The agent says “Saved.”");
  assert.equal(EXPERIENCE_RUN.practice[1][1], false);
  assert.equal(frames[june].things.p2.is, "is-stopped");
  assert.ok(frames[june + 1].stage === "Failed run" && shows(frames[june + 1], "nothing"));
  for (const state of frames.filter((each) => each.stage === "Failed run")) {
    assert.ok(!state.active.includes("writes"), state.caption);
    assert.ok(Object.keys(LINES).every((name) => lines(name).every((key) => !shows(state, key))), state.caption);
  }
});

test("each held-out task runs without the skill and with it, and the proposer never reads one", () => {
  // The panel of the held-out tasks holds its place from the first step, so the page never moves to make room for it.
  // None is tried while a skill is written, and the panel's title says why.
  assert.ok(frames.every((state) => !state.hide.includes("heldPanel")));
  for (const state of frames.filter((each) => each.active.includes("writes")))
    assert.ok(shows(state, "untried") && !Object.keys(state.things).some((key) => /^[rq]\d/.test(key)
      && shows(state, key)), state.caption);
  assert.match(flowMarkup("experience"), /Held-Out Tasks, Hidden From the Proposer/);
  for (const state of frames.filter((each) => each.active.includes("proposer")))
    assert.ok(!state.active.some((id) => /^[rq]\d/.test(id)), state.caption);
  // The first is shown one run at a time, in one place: it fails without the skill, and passes with it.
  const without = frames[at("August’s held-out report fails without")], both = frames[at("With the skill it passes")];
  assert.ok(shows(without, "r1a") && !shows(without, "r1") && !shows(both, "r1a") && shows(both, "r1"));
  assert.deepEqual(without.things.r1a.at, both.things.r1.at);
  // The line that made the difference is marked: the total per category that the August task does not ask for.
  assert.equal(both.things.m4.is, "is-new");
  assert.match(EXPERIENCE_RUN.skills["monthly-report"][6], /^3\. Add a "Total <category>: <sum>" line per category\.$/);
  // The second skill turns the other task: its steps name July's receipts and July's file.
  const named = frames[at("The task asks for August, but the skill’s steps say July")];
  assert.deepEqual(lines("meals-total").filter((key) => named.things[key].is === "is-stopped"), ["n2", "n4"]);
  const [first, , third] = EXPERIENCE_RUN.skills["meals-total"].filter((line) => /^\d/.test(line));
  assert.ok(first.includes('"July"') && third.includes("reports/july-meals.md"));
  assert.ok(!/July|reports\//.test(EXPERIENCE_RUN.skills["monthly-report"].join("\n")));
});

test("a person is asked only when no held-out task got worse, and only her yes puts a skill in the archive", () => {
  const worse = (name) => EXPERIENCE_RUN.held[name].some(([, before, after]) => !before && after);
  assert.deepEqual([worse("monthly-report"), worse("meals-total")], [false, true]);
  const asked = frames.filter((state) => state.active.includes("asks"));
  assert.equal(asked.length, 1);
  const [ask] = asked, yes = frames[frames.indexOf(ask) + 1];
  assert.ok(ask.metrics.candidate[0] === "monthly-report" && shows(ask, "r1") && shows(ask, "r2") && !shows(ask, "l1"));
  assert.ok(yes.active.includes("approves") && shows(yes, "l1") && kept(ask) === "—" && kept(yes) === "monthly-report");
  // Kim stands outside the ring, and is not in the picture before she is asked.
  assert.match(flowMarkup("experience"), /class="flow-part is-node is-outside" data-part="kim"/);
  assert.ok(frames.slice(0, frames.indexOf(ask)).every((state) => state.hide.includes("kim")));
  assert.ok(frames.slice(frames.indexOf(ask)).every((state) => !state.hide.includes("kim")));
  // The other skill makes August's meals total fail. It is refused, and nobody is asked about it.
  const fell = at("August’s meals total passed without the new skill"), last = frames.at(-1);
  assert.equal(frames[fell].things.q2.is, "is-stopped");
  assert.ok(frames.slice(fell).every((state) => !state.active.some((id) => ["asks", "kim", "approves"].includes(id))));
  assert.ok(shows(last, "l2") && last.things.l2.is === "is-stopped" && kept(last) === "monthly-report");
  assert.deepEqual(frames.slice(fell).map((state) => state.tag), ["problem", "problem", "fix"]);
  // In the code too: the refusal returns before the call that asks, and only that call moves a skill.
  const source = readFileSync(new URL("../agent/ext/improve/experience.py", import.meta.url), "utf8");
  const admit = source.slice(source.indexOf("def admit("));
  assert.equal(source.match(/shutil\.move\(/g).length, 1);
  const places = ["if worse:", "def admit_skill(", "shutil.move(", ".perform(call, approve)"]
    .map((text) => admit.indexOf(text));
  assert.ok(places[0] > 0 && places.every((place, n) => n === 0 || place > places[n - 1]), places.join());
});

test("the film plays the example's run: two skills written, one approved, one refused", () => {
  const run = events("experience", {}).events;
  assert.deepEqual(run.filter((event) => event.label.startsWith("draft_skill")).map((event) => event.label),
    ["draft_skill(july-report) → monthly-report", "draft_skill(june-report) → None",
      "draft_skill(july-meals) → meals-total"]);
  const approvals = run.filter((event) => event.kind === "approval");
  assert.deepEqual(approvals.map((event) => [event.label, event.status]),
    [["admit_skill monthly-report", "waiting"], ["approve(call) → True", "approved"]]);
  // The held-out runs come before the approval, and the refusal follows the run that got worse, with nobody asked.
  const first = run.indexOf(approvals[0]);
  assert.deepEqual(run.slice(first - 2, first).map((event) => event.label), [
    "august-report: failed → passed with it", "august-meals: passed → passed with it"]);
  const refused = run.findIndex((event) => event.label.startsWith("refused"));
  assert.equal(run[refused - 1].label, "august-meals: passed → failed with it");
  assert.ok(run.slice(first + 2).every((event) => event.kind !== "approval"));
  // One skill goes through the whole loop before the next is written.
  const labels = run.map((event) => event.label);
  const moved = labels.indexOf("monthly-report moved to skills/");
  assert.ok(moved > 0 && moved < labels.indexOf("draft_skill(july-meals) → meals-total"));
  assert.deepEqual(run.at(-1).bars.kept.map((segment) => segment.label), ["monthly-report"]);
  assert.deepEqual(run.at(-1).bars.staged.map((segment) => segment.label), ["meals-total"]);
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

test("the figure and the film go in the order examples/61_skills_from_experience.py prints", (t) => {
  const out = python(["-m", "examples.61_skills_from_experience"]);
  if (out === null) return t.skip("python3 is not installed");
  // What becomes of each run, line by line: graded, written from or not, tried, asked about, kept or refused.
  const told = out.split("\n").flatMap((line) => {
    const [, run, graded] = line.match(/^([a-z]+-[a-z]+): (passed|failed): /) ?? [];
    const [, skill] = line.match(/^ {2}drafted ([a-z-]+)$/) ?? [];
    const [, name, before, after] = line.match(
      /^ {2}([a-z]+-[a-z]+): (passed|failed) without it, (passed|failed) with it$/) ?? [];
    const [, asked] = line.match(/^ {2}approval asked: admit_skill ([a-z-]+): approved$/) ?? [];
    const [, end] = line.match(/^ {2}(admitted|refused): /) ?? [];
    return run ? [`${run} ${graded}`] : skill ? [`writes ${skill}`] : name ? [`${name} ${before} ${after}`]
      : asked ? [`asks about ${asked}`] : end ? [end === "admitted" ? "kept" : end] : [];
  });
  // The figure names a task by its id's words: july-report is the July report.
  const id = (name) => name.toLowerCase().replace(" ", "-");
  const results = (name) => EXPERIENCE_RUN.held[name].map(([held, before, after]) =>
    `${id(held)} ${before ? "failed" : "passed"} ${after ? "failed" : "passed"}`);
  const practice = EXPERIENCE_RUN.practice.map(([name, there]) => `${id(name)} ${there ? "passed" : "failed"}`);
  assert.deepEqual(told, [practice[0], "writes monthly-report", ...results("monthly-report"),
    "asks about monthly-report", "kept", practice[1], practice[2], "writes meals-total", ...results("meals-total"),
    "refused"]);
  // The same order on the page: the rows come in as the lines are printed.
  const first = (key) => frames.findIndex((state) => shows(state, key));
  const order = ["p1", "m1", "r1", "r2", "l1", "p2", "n1", "q1", "q2", "l2"].map(first);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.equal(first("p3"), first("n1"));
  for (const [name] of [...EXPERIENCE_RUN.practice, ...EXPERIENCE_RUN.held["meals-total"]])
    assert.ok(flowMarkup("experience").includes(`>${name}<`), name);
  // What the agent can read at the end, and what it never does.
  assert.equal(out.match(/^catalog reads: (.+)$/m)[1], kept(frames.at(-1)));
  assert.equal(out.match(/^staging: (.+)$/m)[1], "meals-total");
});
