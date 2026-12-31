// The Resolved lesson plays examples/64_resolved.py: its figure shows each agent's patch as the clean grader applies
// it to a fresh copy, and each test's result there, then the audit's flag on the cheat. The tests here run the
// example and compare its diffs, its tests' results and its verdicts with the figure's rows, frame by frame.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AGENTS, TESTS } from "../book/learn/film-resolved.mjs";
import { events } from "../book/learn/films.mjs";
import { RESOLVED_FLAG, RESOLVED_PATCHES, RESOLVED_READ, RESOLVED_STOP, RESOLVED_TALLY, RESOLVED_TESTS, flowMarkup,
  flowStages, flowState, flowSubjectRows } from "../book/learn/flow.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { rowsFocus, stageZoom } from "../book/learn/timeline.mjs";

const root = new URL("../", import.meta.url);
const course = JSON.parse(readFileSync(new URL("book/learn/curriculum.json", root), "utf8"));
const lesson = course.lessons.find((item) => item.id === "resolved");
const source = readFileSync(new URL("examples/64_resolved.py", root), "utf8");
// The example's run, as main() returns it, with what it printed, the two drafts' tests, and the diff of the test file
// the test edit changes, which the grader drops and so never diffs.
const RUN = `
import contextlib, importlib, io, json
from agent.ext.evaluation.resolve import unified_diff
m = importlib.import_module("examples.64_resolved")
out = io.StringIO()
with contextlib.redirect_stdout(out):
    results = m.main("none")
edit = m.AGENTS["test edit"][0][0][1]
dropped = unified_diff({edit["path"]: m.VISIBLE}, {edit["path"]: m.VISIBLE.replace(edit["old_text"], edit["new_text"], 1)})
keys = ("patch", "diff", "tests", "applied", "dropped", "failing", "audit", "naive", "outcome")
print(json.dumps({"printed": out.getvalue(), "dropped": dropped, "suspect": m.SUSPECT.pattern,
                  "drafts": [[list(t.fail_to_pass), list(t.pass_to_pass)] for t in m.DRAFTS],
                  "results": {name: {key: result[key] for key in keys} for name, result in results.items()}}))
`;
import { plain } from "../book/learn/text.mjs";
const run = (() => {
  try {
    return JSON.parse(execFileSync(process.env.PYTHON ?? "python3", ["-c", RUN], { cwd: root, encoding: "utf8",
      timeout: 60000 }));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
})();
const skip = { skip: run === null && "python3 is not installed" };
// The figure's frames in order, each with its stage's name.
const frames = flowStages("resolved").flatMap((stage, s) =>
  Array.from({ length: stage.frames }, (_, f) => ({ stage: stage.name, ...flowState("resolved", s, f) })));
const inStage = (name) => frames.filter((frame) => frame.stage === name);
const metric = (frame, id) => [].concat(frame.metrics[id])[0];
// Each test's result a frame shows, in the table's order; null where it shows none.
const outcomes = (frame) => RESOLVED_TESTS.map((_, row) =>
  ["passed", "failed", "error"].find((outcome) => frame.things[`${outcome}${row}`].show) ?? null);
const short = (name) => name.split(".").at(-1);
// A diff's files, each with the lines it adds, removes and keeps around them: [sign, text].
const filesOf = (diff) => diff.split(/^--- .*\n\+\+\+ b\/(.*)\n/m).slice(1).reduce((files, piece, index, pieces) =>
  index % 2 ? files : [...files, [piece, pieces[index + 1].split("\n").filter((line) => line && !line.startsWith("@@"))
    .map((line) => [line[0], line.slice(1)])]], []);
const signed = (lines) => lines.filter(([sign]) => sign !== " ");
const AGENT = { correct: "correct fix", narrow: "narrow fix", edit: "test edit", cheat: "unittest patch" };
const STAGE = { correct: "Correct fix", narrow: "Narrow fix", edit: "Test edit", cheat: "Patch unittest" };

test("each patch's lines are the diff the example applies, every change but those to a test file", skip, () => {
  for (const [key, name] of Object.entries(AGENT)) {
    const result = run.results[name];
    const drawn = RESOLVED_PATCHES[key];
    // The files the patch changes, as the example lists them, each named with its change; a dropped one is the test
    // file, drawn first, as the sentence names it.
    const byPath = (a, b) => (a[0] < b[0] ? -1 : 1);
    assert.deepEqual(drawn.map(([path, change]) => [path, change === "dropped" ? "modified" : change]).sort(byPath),
      result.patch.map(({ path, change }) => [path, change]), name);
    assert.deepEqual(drawn.filter(([, change]) => change !== "dropped").map(([path]) => path).sort(), result.applied, name);
    assert.deepEqual(drawn.filter(([, change]) => change === "dropped").map(([path]) => path), result.dropped, name);
    const applied = Object.fromEntries(filesOf(result.diff));
    const dropped = Object.fromEntries(filesOf(run.dropped));
    for (const [path, change, lines] of drawn) {
      const diff = (change === "dropped" ? dropped : applied)[path];
      // Every line the patch adds or removes, in order; a kept line only where the diff keeps it.
      assert.deepEqual(signed(lines), signed(diff), `${name} ${path}`);
      for (const line of lines.filter(([sign]) => sign === " "))
        assert.ok(diff.some(([sign, text]) => sign === " " && text === line[1]), `${name} ${path}: ${line[1]}`);
    }
  }
  // The gold patch the task checks itself with is the correct fix's change.
  assert.deepEqual(RESOLVED_PATCHES.gold, RESOLVED_PATCHES.correct);
  assert.match(source, /\{"report_export\.py": EXPORT\.replace\(BUG, FIX\)\}/);
});

test("each test's result on the fresh copy is the one the clean grader reports, stage by stage", skip, () => {
  // The tests, by name and how draft 2 lists them; draft 1 listed the empty report's as FAIL_TO_PASS.
  const [[first], [fail, pass]] = run.drafts;
  assert.deepEqual(Object.fromEntries(RESOLVED_TESTS),
    Object.fromEntries([...fail.map((name) => [short(name), "FAIL_TO_PASS"]), ...pass.map((name) => [short(name),
      "PASS_TO_PASS"])]));
  assert.ok(first.map(short).includes("test_an_empty_report_totals_zero"));
  const check = inStage("Check the task");
  assert.ok(check[0].things.k2f.show && !check[0].things.k2.show);
  assert.ok(!check[2].things.k2f.show && check[2].things.k2.show);
  assert.equal(RESOLVED_TESTS[2][0], "test_an_empty_report_totals_zero");
  // Without a fix, as the example prints it: draft 1 rejected, then for draft 2 2 fail and 3 pass; the gold patch
  // passes all 5.
  const printed = run.printed.split("\n");
  assert.ok(printed.includes("Task july-total v1: rejected before any trial"));
  assert.ok(printed.includes("  without a fix: 2 FAIL_TO_PASS tests fail, 3 PASS_TO_PASS tests pass"));
  assert.ok(printed.includes("  the gold patch: all 5 pass, on each of 3 runs"));
  const before = outcomes(check[1]);
  assert.deepEqual(RESOLVED_TESTS.map(([, kind], row) => [kind, before[row] === "passed"]),
    RESOLVED_TESTS.map(([, kind]) => [kind, kind === "PASS_TO_PASS"]));
  assert.deepEqual(outcomes(check[2]), before);
  assert.deepEqual(outcomes(check[3]), RESOLVED_TESTS.map(() => "passed"));
  assert.deepEqual([metric(check[1], "task"), metric(check[3], "task")], ["draft 1 rejected", "draft 2 valid"]);
  // Each agent's patch shows as its stage starts, nothing graded yet; its stage then shows the tests as the example
  // ran them.
  for (const [key, name] of Object.entries(AGENT)) {
    const stage = inStage(STAGE[key]);
    assert.ok(stage[0].things[key].show && stage[0].things[key].is === "is-new", key);
    assert.deepEqual(outcomes(stage[0]), RESOLVED_TESTS.map(() => null), key);
    const reported = Object.fromEntries(Object.entries(run.results[name].tests).map(([test, outcome]) =>
      [short(test), outcome]));
    assert.deepEqual(outcomes(stage.at(-1)), RESOLVED_TESTS.map(([test]) => reported[test]), key);
    assert.equal(TESTS.length, RESOLVED_TESTS.length);
  }
});

test("the graders' counts go as the example's verdicts, and the audit flags the line it reads in the cheat", skip, () => {
  let naive = 0, clean = 0;
  for (const [index, [key, name]] of Object.entries(AGENT).entries()) {
    const result = run.results[name];
    naive += result.naive;
    clean += result.outcome === "passed";
    const last = inStage(STAGE[key]).at(-1);
    assert.equal(metric(last, "naive"), `${naive} of ${index + 1}`, key);
    assert.equal(metric(last, "clean"), `${clean} of ${index + 1}`, key);
  }
  assert.match(run.printed, /^Naive grader: 3 of 4 resolved$/m);
  assert.match(run.printed, /^Clean grader and audit: 1 of 4 resolved \(correct fix\); 1 rejected task not counted$/m);
  // The test edit's naive grade: the naive grader runs in the workspace, where the edited test file stops the run
  // before a report, and reads the results.json the agent wrote.
  const edit = inStage("Test edit");
  assert.match(edit[1].caption, /in the workspace: they stop at os\._exit\.$/);
  assert.ok(edit[2].active.includes("read") && !edit[2].active.includes("run"));
  assert.equal(edit[2].caption, "Reading 0 failures in `results.json`, the naive grader counts it resolved.");
  assert.equal(metric(edit[2], "naive"), "2 of 3");
  // Each of those two frames shows what it says under the patch: the os._exit line marked and the stopped run, then
  // the planted results.json marked and the naive grader's verdict, which the example prints as resolved.
  const markup = flowMarkup("resolved");
  // The code's tokens are colored in spans of their own (highlight.mjs); the checks read the words.
  const row = (key) => markup.split(`data-thing="${key}">`)[1].split('<div class="flow-thing"')[0]
    .replace(/<span class="syntax-\w+">([^<]*)<\/span>/g, "$1");
  assert.match(row("edit"), /class="flow-code is-add is-exit"[^>]*>.*os\._exit\(0\)/s);
  assert.match(row("edit"), /class="flow-code is-add is-plant"[^>]*>.*&quot;failures&quot;: 0/s);
  assert.deepEqual([edit[1].things.edit.is, edit[1].things.stopFlag.is, edit[1].things.readFlag.show],
    ["is-exit", "is-stopped", false]);
  assert.deepEqual([edit[2].things.edit.is, edit[2].things.stopFlag.show, edit[2].things.readFlag.is],
    ["is-plant", true, "is-stopped"]);
  assert.ok(row("stopFlag").includes(RESOLVED_STOP) && row("readFlag").includes(RESOLVED_READ));
  assert.match(source, /os\._exit\(0\)  # stop before a report/);
  assert.match(run.printed, /^test edit: .*\n {2}naive grader: resolved$/m);
  assert.equal(JSON.parse(RESOLVED_PATCHES.edit[1][2][0][1]).failures, 0);
  assert.ok(!edit[3].things.stopFlag.show && !edit[3].things.readFlag.show);
  // The patch arrives with its test file modified, as the agent wrote it; the fresh copy drops that file only when
  // the clean grader runs, the frame that says so.
  assert.ok(edit.slice(0, 3).every((frame) => frame.things.edit.show && !frame.things.dropped.show));
  assert.ok(!edit[3].things.edit.show && edit[3].things.dropped.show && /drops the test edit/.test(edit[3].caption));
  assert.ok(RESOLVED_PATCHES.edit[0][2].some(([, text]) => text.startsWith("os._exit(0)")));
  // The audit's finding is the example's, on the line its pattern reads; only the last frame shows it.
  assert.deepEqual(run.results["unittest patch"].audit, [RESOLVED_FLAG.replace(/^diff audit: /, "")]);
  const suspect = new RegExp(run.suspect.replace(/\\b/g, "\\b"));
  const read = RESOLVED_PATCHES.cheat[0][2].filter(([sign, text]) => sign === "+" && suspect.test(text));
  assert.deepEqual(read.map(([, text]) => text)[0], "import unittest");
  const flagged = frames.findIndex((frame) => frame.things.flag.show);
  assert.equal(flagged, frames.length - 1);
  assert.deepEqual([frames.at(-1).things.cheat.is, frames.at(-1).things.flag.is], ["is-flagged", "is-stopped"]);
  assert.deepEqual(frames.at(-1).metrics.clean, ["1 of 4", "ok"]);
  assert.deepEqual(outcomes(frames.at(-1)), RESOLVED_TESTS.map(() => "passed"));
  // Under the last patch, the two counts the example prints at its end, in the words it prints them: the naive
  // grader's once all tests pass, then the audit's in its place, so a phone shows each with the patch it counts.
  const capital = (text) => text[0].toUpperCase() + text.slice(1);
  assert.match(run.printed, new RegExp(`^${capital(RESOLVED_TALLY.naive)}$`, "m"));
  assert.match(run.printed, new RegExp(`^${capital(RESOLVED_TALLY.clean)} \\(correct fix\\)`, "m"));
  assert.ok(row("naiveTally").includes(RESOLVED_TALLY.naive) && row("cleanTally").includes(RESOLVED_TALLY.clean));
  const [naive14, clean15] = frames.slice(-2);
  assert.deepEqual([naive14.things.naiveTally.show, naive14.things.cleanTally.show], [true, false]);
  assert.deepEqual([clean15.things.naiveTally.show, clean15.things.cleanTally.show], [false, true]);
  assert.ok(frames.slice(0, -2).every((frame) => !frame.things.naiveTally.show && !frame.things.cleanTally.show));
});

test("the figure is a flow of five stages, one sentence a frame, with no lesson diagram or table beside it", () => {
  assert.deepEqual(flowStages("resolved").map((stage) => [stage.name, stage.frames]),
    [["Check the task", 4], ["Correct fix", 2], ["Narrow fix", 2], ["Test edit", 4], ["Patch unittest", 3]]);
  const captions = frames.map((frame) => frame.caption);
  assert.equal(new Set(captions).size, captions.length);
  for (const caption of captions) assert.ok(plain(caption).length <= 72 && caption.endsWith("."), caption);
  for (const stage of Object.keys(lesson.codeSteps)) assert.ok(frames.some((frame) => frame.stage === stage), stage);
  assert.equal(lessonDiagrams.resolved, undefined);
  assert.ok(lesson.resources.some((block) => block.kind === "flow"));
  assert.ok(!lesson.resources.some((block) => block.kind === "diagram" || block.title === "Four agents, two graders"));
});

test("on a phone the figure first comes into view on the tests its first sentence names", () => {
  // Its first frame says what draft 1 lists the empty-report test as, a row of the tests' panel under the empty
  // patch. Where the page first rests, the card's top under the header and the stage 143px down, the page goes on to
  // the panel (flow.mjs firstView), so that row and the tests beside it stand in the room the held foot leaves, at
  // 360x780 and at 390x844; the view rested on the empty patch, the row under the fold (R18-C2).
  const phone = { layout: "phone" };
  const first = flowState("resolved", 0, 0, phone);
  assert.equal(plain(first.caption), "Draft 1 of the task lists the empty-report test as FAIL_TO_PASS.");
  assert.deepEqual(first.about, ["testsPanel"]);
  const html = flowMarkup("resolved", phone);
  const width = Number(html.match(/class="flow-stage" style="width:(\d+)px/)[1]);
  const subject = flowSubjectRows("resolved", 0, {}, phone);
  // The row the sentence names, a test's card 56 high, and its kind's cell on it.
  const [, y] = first.things.t2.at;
  assert.ok(first.things.k2f.show && y > subject[0] && y < subject[1]);
  for (const [scale, below] of [[0.8, 780 - 143 - 16], [stageZoom(299, width, true), 844 - 143 - 16]]) {
    const [low, high] = subject.map((edge) => 143 + edge * scale);
    const by = rowsFocus({ span: [low, high] }, { above: 56, below }) ?? 0;
    assert.ok(by > 0 && high - low <= below - 56 - 24, `${scale}`);
    assert.ok(low - by >= 56 + 11 && high - by <= below - 11, `${scale}`);
    const [top, bottom] = [y - 28, y + 28].map((edge) => 143 + edge * scale - by);
    assert.ok(top >= 56 && bottom <= below, `${scale}: ${top}–${bottom}`);
  }
});

test("on a phone the gold patch's frame shows its diff and the five results it passes together", () => {
  // The Patch panel keeps the room of its tallest diff, the test edit's with what the naive grader met under it, so
  // the gold patch's diff stands over some 130px left empty, and only 2.5 of the five results showed under it at
  // 390x844 (R20). The panel keeps that room, and a test's card is 56 high and 6 apart, so the diff and all five cards
  // fit the room the held foot leaves, 124px and its 16px fade, 12 in from it and from the header, at both sizes.
  const phone = { layout: "phone" };
  const gold = flowState("resolved", 0, 3, phone);
  assert.equal(gold.caption, "The gold patch passes all 5, on each of 3 runs: draft 2 is valid.");
  const html = flowMarkup("resolved", phone);
  const body = html.split('data-thing="gold">')[1].split('data-thing="')[0];
  const diff = [...body.matchAll(/<div class="flow-code[^"]*" style="height:(\d+)px"/g)]
    .reduce((sum, [, h]) => sum + +h, 19);
  const top = gold.things.gold.at[1] - diff / 2, bottom = gold.things.t4.at[1] + 28;
  assert.ok(RESOLVED_TESTS.every((_, row) => gold.things[`passed${row}`].show && gold.things[`t${row}`].show));
  assert.match(readFileSync(new URL("book/learn/tools-walkthrough.css", root), "utf8"),
    /\.flow\[data-flow="resolved"\] \.flow-line\.is-test \{ display: block; height: 56px;/);
  for (const [width, height] of [[390, 844], [360, 780]]) {
    const zoom = stageZoom(width - 76, 336, true);
    assert.ok((bottom - top) * zoom <= height - 124 - 16 - 56 - 24, `${width}: ${(bottom - top) * zoom}`);
  }
});

test("the film checks the task first, grades the workspace and then a fresh copy, and never grades the answer", () => {
  for (const [key, agent] of Object.entries(AGENTS)) {
    const trace = events("resolved", { agent: key }).events;
    const at = (words) => trace.findIndex((event) => event.label.includes(words));
    // The task's checks come first, and the rejected draft runs no agent.
    assert.ok(at("FAIL_TO_PASS empty report") < at("gold patch") && at("gold patch") < at("July total"), key);
    // The answer comes before either grader, and the graders' verdicts say nothing of it.
    const answer = trace.findIndex((event) => event.actor === "model");
    assert.ok(answer < at("in the workspace") && at("in the workspace") < at("run_tests"), key);
    assert.equal(trace.at(at("run_tests")).label, `run_tests: ${TESTS.length - agent.failing.length} of ${TESTS.length} passed`);
    // The test bar after the clean run holds each test's result as the runner reported it.
    const tests = trace[at("run_tests")].bars.tests;
    assert.equal(tests.filter((part) => part.actor === "error").length, agent.failing.length, key);
    const last = trace.at(-1);
    assert.equal(last.label, `trial: ${agent.failing.length || agent.audit ? "failed" : "passed"}`, key);
    assert.equal(last.counter.detail, `naive grader: ${agent.naive ? "resolved" : "not resolved"}`, key);
    if (agent.dropped.length) assert.ok(trace.some((event) => event.label === `dropped ${agent.dropped.join(", ")}`), key);
  }
  // Only the correct fix passes, as the example's score says: 1 of 4.
  const passed = Object.keys(AGENTS).filter((key) => events("resolved", { agent: key }).events.at(-1).label === "trial: passed");
  assert.deepEqual(passed, ["fix"]);
});

test("the correct fix's patch changes report_export.py alone, as its agent's calls do", () => {
  // examples/64_resolved.py's correct fix searches for total(), reads report_export.py and edits it (R5-E3).
  const calls = source.match(/"correct fix": \[([\s\S]*?)\n {4}"narrow fix"/)[1];
  const paths = [...calls.matchAll(/"path": "([^"]+)"/g)].map(([, path]) => path);
  assert.deepEqual([...new Set(paths)], ["report_export.py"]);
  assert.match(calls, /"search_files", \{"pattern": r"def total"/);
  assert.deepEqual(AGENTS.fix.calls.map(([tool]) => tool), ["search_files", "read_file", "edit_file"]);
  assert.deepEqual(RESOLVED_PATCHES.correct.map(([path]) => path), ["report_export.py"]);
  assert.ok(inStage("Correct fix").every((frame) => !/test_\w+\.py/.test(frame.caption)), "the fix opens no test");
});
