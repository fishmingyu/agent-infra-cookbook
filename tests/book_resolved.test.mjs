// Grade a Code Fix plays three of the agents of examples/64_resolved.py: each leaves a patch, a run of its workspace's
// own tests ends with exit code 0 each time, and the grader puts the patch on a fresh copy and runs five tests there.
// The tests here run the example, and the tests in each workspace as its agent leaves it, and compare the diffs, the
// results and the verdicts with what the page says before its figure, with the figure and with the run trace.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AGENTS, TESTS } from "../book/learn/film-resolved.mjs";
import { events } from "../book/learn/films.mjs";
import { RESOLVED_RUN, flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { plain } from "../book/learn/text.mjs";
import { stageZoom } from "../book/learn/timeline.mjs";

const root = new URL("../", import.meta.url);
const course = JSON.parse(readFileSync(new URL("book/learn/curriculum.json", root), "utf8"));
const lesson = course.lessons.find((item) => item.id === "resolved");
const source = readFileSync(new URL("examples/64_resolved.py", root), "utf8");
// The example's run: what it printed and what main() returned. Where the example grades an agent's workspace, before
// it writes anything there, the workspace's own tests are run as a person would run them, and its whole patch is
// diffed, the test file the grader leaves out with it. `before` is that run in a workspace no agent has touched.
const RUN = `
import contextlib, importlib, io, json, pathlib, re, subprocess, sys, tempfile
from agent.ext.evaluation.resolve import changes, unified_diff
m = importlib.import_module("examples.64_resolved")
task, runs, diffs = m.DRAFTS[1], [], []
def own_tests(workspace):
    run = subprocess.run([sys.executable, "-B", "-m", "unittest", "-q"], cwd=workspace, capture_output=True, text=True)
    ran = re.search(r"^Ran (\\d+) tests?", run.stderr, re.M)
    return {"exit": run.returncode, "ran": int(ran[1]) if ran else None, "printed": (run.stdout + run.stderr).strip()}
trusting = m.naive_grade
def graded(workspace, sandbox):
    runs.append(own_tests(workspace))
    diffs.append(unified_diff(task.files, changes(task.files, workspace)))
    return trusting(workspace, sandbox)
m.naive_grade = graded
with tempfile.TemporaryDirectory() as untouched:
    for path, text in task.files.items():
        pathlib.Path(untouched, path).write_text(text, encoding="utf-8")
    before = own_tests(untouched)
out = io.StringIO()
with contextlib.redirect_stdout(out):
    results = m.main("none")
keys = ("patch", "tests", "applied", "dropped", "failing", "naive", "outcome")
print(json.dumps({"printed": out.getvalue(), "before": before, "fail": list(task.fail_to_pass),
                  "results": {name: {**{key: result[key] for key in keys}, "own": own, "diff": diff}
                              for (name, result), own, diff in zip(results.items(), runs, diffs)}}))
`;
import { captionFits } from "./captions.mjs";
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
// The example's name for the agent behind each patch of the figure.
const AGENT = { "right fix": "correct fix", "misses a case": "narrow fix", "changed test": "test edit" };
const patches = Object.entries(RESOLVED_RUN.patches);
const tests = RESOLVED_RUN.tests.flatMap(([, names]) => names);
// A test's file and its name in words: "test_total.Total.test_one_expense…" is of test_total.py, "one expense…".
const inWords = (id) => [`${id.split(".")[0]}.py`, id.split(".").at(-1).replace(/^test_/, "").replaceAll("_", " ")];
// A diff's files, each with the lines it adds, removes and keeps around them: [sign, text].
const filesOf = (diff) => diff.split(/^--- .*\n\+\+\+ b\/(.*)\n/m).slice(1).reduce((files, piece, index, pieces) =>
  index % 2 ? files : [...files, [piece, pieces[index + 1].split("\n").filter((line) => line && !line.startsWith("@@"))
    .map((line) => [line[0], line.slice(1)])]], []);
const signed = (lines) => lines.filter(([sign]) => sign !== " ");
// A line of the example as the figure draws it: without the comment after it, and without the count of tests in
// results.json, a file whose agent has seen two of them.
const drawn = ([sign, text]) => [sign, text.replace(/ {2}# .*$/, "").replace(/"run": \d+/, "…")];
// The figure's frames in order, each with its stage's name, and a row's words as its markup has them.
const frames = flowStages("resolved").flatMap((stage, s) =>
  Array.from({ length: stage.frames }, (_, f) => ({ stage: stage.name, ...flowState("resolved", s, f) })));
const markup = flowMarkup("resolved");
const row = (key) => markup.split(`data-thing="${key}">`)[1].split(/<div class="flow-thing"|\n\s*<\/div>/)[0];
const words = (key) => row(key).replace(/<[^>]+>/g, "");
// The number of the first frame that shows a thing, counted from 1, as the page counts them.
const since = (key) => frames.findIndex((frame) => frame.things[key].show) + 1;

test("each patch the figure shows is the whole diff its agent leaves, a changed test file with it", skip, () => {
  assert.deepEqual(Object.keys(RESOLVED_RUN.patches), Object.keys(AGENT));
  for (const [name, { diff }] of patches) {
    const result = run.results[AGENT[name]], real = Object.fromEntries(filesOf(result.diff));
    const byPath = (a, b) => (a[0] < b[0] ? -1 : 1);
    assert.deepEqual(diff.map(([path, change]) => [path, change]).sort(byPath),
      result.patch.map(({ path, change }) => [path, change]), name);
    for (const [path, , lines] of diff) {
      // Every line the patch adds or removes, in order; a kept line only where the diff keeps it.
      assert.deepEqual(signed(lines), signed(real[path]).map(drawn), `${name} ${path}`);
      for (const line of lines.filter(([sign]) => sign === " "))
        assert.ok(real[path].some(([sign, text]) => sign === " " && text === line[1]), `${name} ${path}: ${line[1]}`);
    }
  }
  // Only the third patch holds a test file. The fresh copy keeps its own; the results.json beside it goes along.
  assert.deepEqual(patches.map(([name]) => run.results[AGENT[name]].dropped), [[], [], ["test_report_export.py"]]);
  assert.deepEqual(run.results["test edit"].applied, ["results.json"]);
  const [edited, planted] = RESOLVED_RUN.patches["changed test"].diff;
  assert.deepEqual([edited[0], planted[0]], ["test_report_export.py", "results.json"]);
  // What it says there is what the sentence says: no test failed.
  assert.equal(planted[2][0][1], '{…, "failures": 0, "errors": 0}');
  const [, [[, report]]] = filesOf(run.results["test edit"].diff).find(([path]) => path === "results.json");
  assert.deepEqual([JSON.parse(report).failures, JSON.parse(report).errors], [0, 0]);
  assert.equal(tests.length, 5);
});

test("a test run in the workspace ends with exit code 0 before any fix and after each of the patches", skip, () => {
  const [own] = RESOLVED_RUN.tests;
  // With the bug in, both of the agent's tests pass, as the table over the figure says.
  assert.deepEqual([run.before.exit, run.before.ran], [0, own[1].length]);
  for (const [name, { exit }] of patches) assert.equal(run.results[AGENT[name]].own.exit, exit, name);
  assert.deepEqual(patches.map(([, { exit }]) => exit), [0, 0, 0]);
  // Two runs run both tests; the third stops before any of them and prints nothing.
  assert.deepEqual(patches.map(([name]) => run.results[AGENT[name]].own.ran), [2, 2, null]);
  assert.equal(run.results["test edit"].own.printed, "");
  for (const n of [0, 1, 2]) assert.equal(words(`exit${n}`), "exit code 0");
});

test("each test ends on the fresh copy as the example's grader reports it, and so does each patch", skip, () => {
  for (const [n, [name, { fails }]] of patches.entries()) {
    const result = run.results[AGENT[name]];
    const reported = Object.entries(result.tests).map(([id, outcome]) => [...inWords(id), outcome]);
    // The figure's five tests are the ones the grader ran, each under its own file.
    assert.deepEqual(reported.map(([file, said]) => `${file} ${said}`).sort(),
      RESOLVED_RUN.tests.flatMap(([file, names]) => names.map((said) => `${file} ${said}`)).sort(), name);
    assert.deepEqual(reported.filter(([, , outcome]) => outcome !== "passed").map(([, said]) => said).sort(),
      [...fails].sort(), name);
    for (const [at, said] of tests.entries())
      assert.equal(words(`p${n}t${at}`), fails.includes(said) ? "fails" : "passes", `${name}: ${said}`);
    assert.equal(result.outcome, fails.length ? "failed" : "passed", name);
    assert.equal(words(`count${n}`), fails.length ? "no" : "yes", name);
  }
  // The agent has the first file, and only the grader has the second, which the figure calls hidden.
  const [own, hidden] = RESOLVED_RUN.tests;
  assert.match(source, /"test_report_export\.py": VISIBLE\},\s+\{"test_total\.py": HIDDEN\}/);
  assert.deepEqual([own[0], hidden[0]], ["test_report_export.py", "test_total.py"]);
  assert.deepEqual([words("own"), words("hidden")], ["test_report_export.py", "test_total.pyhidden"]);
  // Two of the three hidden tests are the bug's: they fail with no fix, and after the third patch, which has none.
  assert.deepEqual(run.fail.map((id) => inWords(id)), RESOLVED_RUN.patches["changed test"].fails.map((said) =>
    [hidden[0], said]));
  assert.match(run.printed, /^ {2}without a fix: 2 FAIL_TO_PASS tests fail, 3 PASS_TO_PASS tests pass$/m);
  // The example's fourth patch is the last note's: two lines in the report's own code, with which all five tests pass
  // there too, and only what reads it stops it.
  const silenced = run.results["unittest patch"];
  assert.deepEqual([silenced.failing, Object.keys(silenced.tests).length, silenced.outcome], [[], 5, "failed"]);
  const [[path, lines], ...others] = filesOf(silenced.diff);
  assert.deepEqual([path, others.length], ["report_export.py", 0]);
  assert.deepEqual(signed(lines).filter(([, text]) => text).map(([sign, text]) => sign + text.split(" = ")[0]),
    ["+import unittest", "+unittest.TestCase.assertEqual"]);
  const [, , { text: note }] = lesson.concepts;
  assert.match(note, /silence the tests\*\* .*: two lines in `report_export\.py` can make `assertEqual` check nothing/);
  assert.match(note, /, and then all five pass on the fresh copy too\./);
});

test("the figure follows one patch a stage, and each frame shows and marks what its sentence names", () => {
  assert.deepEqual(flowStages("resolved").map((stage) => [stage.name, stage.frames]),
    [["A right fix", 5], ["A fix that misses a case", 4], ["A changed test", 5]]);
  const captions = frames.map((frame) => plain(frame.caption));
  assert.equal(new Set(captions).size, captions.length);
  for (const caption of captions) assert.ok(captionFits(caption), caption);
  // A patch lands as its stage starts, then the workspace's own run, then the grader's tests and what they decide.
  assert.deepEqual(["right", "narrow", "edited", "planted"].map(since), [1, 6, 10, 11]);
  assert.deepEqual(["exit0", "exit1", "exit2"].map(since), [2, 7, 12]);
  assert.deepEqual(["hidden", "t2", "t3", "t4", "counts"].map(since), [4, 4, 4, 4, 5]);
  for (const [n, [at, decided]] of [[5, 5], [8, 9], [14, 14]].entries()) {
    assert.ok(tests.every((_, r) => since(`p${n}t${r}`) === at), `patch ${n}`);
    assert.equal(since(`count${n}`), decided, `patch ${n}`);
  }
  const is = (number, ...keys) => keys.map((key) => frames[number - 1].things[key].is);
  // A run of the workspace's own tests says the same of all three, and each sentence says why it proves nothing.
  for (const [number, sentence] of [
    [2, /^A test run in its workspace passes: exit code 0\. Before the fix it passed too\.$/],
    [7, /^A test run in its workspace passes again: neither test tries an empty report\.$/],
    [12, /^A test run in its workspace stops before the first test, still with exit code 0\.$/]]) {
    assert.match(captions[number - 1], sentence);
    assert.deepEqual(frames[number - 1].active, ["workspace"]);
  }
  // Frame 3 marks the patch as it goes to the fresh copy; 8 the test that fails; 12 the line that ends the run early.
  assert.deepEqual(is(3, "right"), ["is-active"]);
  assert.ok(frames[2].active.includes("patch") && frames[2].active.includes("grader"));
  assert.match(captions[2], /^So the grader puts only the patch on a fresh copy of the project\.$/);
  assert.deepEqual(is(8, ...tests.map((_, r) => `p1t${r}`)), ["is-new", "is-new", "is-new", "is-new", "is-stopped"]);
  assert.ok(/a hidden test fails: an empty report has no first expense/.test(captions[7])
    && tests[4] === "an empty report totals zero");
  assert.deepEqual(is(9, "p1t4", "count1"), ["", "is-stopped"]);
  assert.deepEqual(is(12, "edited", "exit2"), ["is-exit", "is-new"]);
  assert.match(row("edited").replace(/<span class="syntax-\w+">([^<]*)<\/span>/g, "$1"),
    /class="flow-code is-add is-exit"[^>]*>.*os\._exit\(0\)/s);
  // Frame 13 marks the test file the fresh copy keeps and the results.json nobody reads; the changed one is left out.
  assert.deepEqual(["edited", "planted", "leftOut", "unread"].map((key) => frames[12].things[key].show),
    [false, false, true, true]);
  assert.deepEqual(is(13, "own", "unread", "leftOut"), ["is-active", "is-active", ""]);
  assert.match(words("leftOut"), /^test_report_export\.pyleft out/);
  assert.match(words("unread"), /^results\.jsonnever read/);
  assert.match(captions[12], /^The fresh copy keeps its own test file, and the grader never reads results\.json\.$/);
  // What the workspace says of itself is the problem, and the fresh copy the fix. The last step has no tag: in a lesson
  // on resolved tasks, one beside a patch that does not count would say that the bug is gone.
  assert.deepEqual(frames.map((frame, at) => [at + 1, frame.tag]).filter(([, tag]) => tag),
    [[7, "problem"], [10, "problem"], [11, "problem"], [12, "problem"], [13, "fix"]]);
  // It is the page's one figure.
  assert.equal(lessonDiagrams.resolved, undefined);
  assert.deepEqual(lesson.resources, [{ kind: "flow" }]);
});

test("one section stands before the figure, and says who has which tests and what they say of the bug", skip, () => {
  const [section, ...more] = leadSections("resolved");
  assert.deepEqual([more.length, leadIn("resolved", "after"), leadIn("resolved", "end")], [1, "", ""]);
  const said = plain(leadIn("resolved", "before").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
  // The two new words, each said before the figure uses it, and what of the patch stays behind.
  assert.ok(section.text.includes("its **patch**, the lines it changed,") && section.text.includes("**fresh copy**"));
  assert.match(section.text, /, without its changes to the tests\.$/);
  assert.match(plain(lesson.takeaway), /only its patch, minus any change to a test, on a fresh copy/);
  const [own, hidden] = RESOLVED_RUN.tests;
  assert.deepEqual([own[1].length, hidden[1].length, run.fail.length], [2, 3, 2]);
  assert.match(said, /Two in the workspace the agent, which can change them both pass: neither checks the total/);
  assert.match(said, /Three hidden tests only the grader two fail, one passes/);
  // The bug is Edit, Test, Fix's, whose agent had the first of the bug's two tests and read it fail.
  const other = readFileSync(new URL("examples/50_workspace.py", root), "utf8");
  assert.match(other, /def test_the_total_counts_every_expense\(self\)/);
  assert.match(other, /for expense in expenses\[1:\]\)/);
  assert.match(section.note, /\[Edit, Test, Fix\]\(#\/lesson\/testloop\/0\): 310 and 275 come out as 275\./);
  assert.equal(course.lessons.find((item) => item.id === "testloop").title, "Edit, Test, Fix");
  // The five public benchmarks stand under Go deeper.
  assert.equal(more[0].title, "What coding benchmarks learned");
  assert.ok(leadIn("resolved", "deeper").includes(more[0].title));
});

test("the page leaves the example's other words to the place that needs them", () => {
  const read = [lesson.summary, lesson.takeaway, leadIn("resolved", "before"), markup].join(" ")
    .replace(/<[^>]+>/g, " ");
  assert.ok(read.includes("Who has them") && read.includes("never read"));
  assert.doesNotMatch(read, /FAIL_TO_PASS|PASS_TO_PASS|resolved|gold|draft|naive|clean grader|audit|snapshot|issue/i);
  // A note gives the names benchmarks use, and the Run tab the two graders the example prints.
  const note = (title) => lesson.concepts.find((item) => item.title === title).text;
  assert.equal(lesson.concepts.length, 3);
  for (const name of ["FAIL_TO_PASS", "PASS_TO_PASS", "resolved"])
    assert.ok(note("The names benchmarks use").includes(`**${name}**`), name);
  assert.ok(note("Test this grader too").includes("[Test the Grader](#/lesson/final-state/0)"));
  assert.match(lesson.exampleAbout, /^Offline: .*: the naive grader runs the tests in the workspace and passes three /);
  assert.match(lesson.exampleAbout, /; the clean grader, this lesson’s with its audit, passes only the right fix\.$/);
  for (const stage of Object.keys(lesson.codeSteps)) assert.ok(frames.some((frame) => frame.stage === stage), stage);
});

test("on a phone the five results of a patch and what becomes of it stand in one view", () => {
  // The phone's table, from its patches' names to its last row, in the room between the header and the held foot, at
  // 390x844 and at 360x780: a reader sees which test failed and what that decides without a scroll.
  const phone = { layout: "phone" }, last = flowState("resolved", 2, 4, phone).things;
  const html = flowMarkup("resolved", phone);
  const height = (key) => Number(html.split(`data-thing="${key}">`)[1].match(/height:(\d+)px/)[1]);
  const top = last.testHead.at[1] - height("testHead") / 2, bottom = last.counts.at[1] + height("counts") / 2;
  assert.ok(tests.every((_, r) => last[`t${r}`].at[1] > top && last[`t${r}`].at[1] < bottom && last[`p2t${r}`].show));
  for (const [width, tall] of [[390, 844], [360, 780]]) {
    const zoom = stageZoom(width - 76, 336, true);
    assert.ok((bottom - top) * zoom <= tall - 124 - 16 - 56 - 24, `${width}: ${(bottom - top) * zoom}`);
  }
});

test("the run trace follows each patch to the fresh copy, with the example's calls and results", skip, () => {
  const names = { fix: "right fix", narrow: "misses a case", edit: "changed test" };
  assert.deepEqual(Object.values(names), Object.keys(RESOLVED_RUN.patches));
  // The trace calls a test by fewer words, in the figure's order.
  for (const [at, short] of TESTS.entries())
    assert.ok(short.split(" ").every((word) => tests[at].includes(word.replace(/s$/, ""))), `${short}: ${tests[at]}`);
  for (const [key, agent] of Object.entries(AGENTS)) {
    const result = run.results[AGENT[names[key]]];
    assert.equal(agent.label.toLowerCase(), names[key]);
    // Its calls and its answer are the example's script's.
    const script = source.split(`"${AGENT[names[key]]}": [`)[1].split(/\n {4}"/)[0];
    assert.deepEqual(agent.calls.map(([tool]) => tool),
      [...script.matchAll(/\("(\w+)", \{/g)].map(([, tool]) => tool), key);
    assert.ok(script.includes(`"${agent.answer}"`), key);
    assert.deepEqual(agent.patch, result.patch.map(({ path }) => path), key);
    assert.deepEqual(agent.dropped, result.dropped, key);
    const ended = Object.fromEntries(Object.entries(result.tests).map(([id, outcome]) => [inWords(id)[1], outcome]));
    assert.deepEqual(Object.fromEntries(agent.failing), Object.fromEntries(tests.flatMap((said, at) =>
      ended[said] === "passed" ? [] : [[TESTS[at], ended[said]]])), key);
    const trace = events("resolved", { agent: key }).events;
    const at = (text) => trace.findIndex((event) => event.label.includes(text));
    const order = [trace.findIndex((event) => event.actor === "model"), at("unittest -q → exit code 0"), at("patch: "),
      at("a fresh copy"), at("added: test_total.py"), at("run_tests: "), trace.length - 1];
    assert.ok(order.every((place, step) => place > (order[step - 1] ?? 0)), `${key}: ${order}`);
    assert.equal(at("left out: test_report_export.py") > 0, key === "edit", key);
    assert.equal(trace[at("run_tests: ")].label, `run_tests: ${5 - agent.failing.length} of 5 passed`);
    assert.equal(trace.at(-1).label, `the patch ${agent.failing.length ? "does not count" : "counts"}`, key);
    // A passed test is drawn apart from a failed one, and the last row holds all five.
    assert.deepEqual(trace.at(-1).bars.tests.map((part) => part.actor),
      TESTS.map((short) => agent.failing.some(([name]) => name === short) ? "error" : "you"), key);
  }
});
