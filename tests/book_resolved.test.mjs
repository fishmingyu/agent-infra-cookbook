import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AGENTS, TESTS } from "../book/learn/film-resolved.mjs";
import { events } from "../book/learn/films.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = course.lessons.find((item) => item.id === "resolved");
const spec = lessonDiagrams.resolved;
const frames = spec.stages.flatMap((stage) => stage.frames);
const cell = (id) => spec.cells.find((item) => item.id === id);
const lane = (id) => spec.rows[cell(id).row].name;
// The first frame in which a bar stops being idle, and the state it ends in.
const starts = (id) => frames.findIndex((_, index) => lessonDiagramState("resolved", index).cells[id].tone !== "idle");
const end = lessonDiagramState("resolved", Infinity).cells;

test("the task is checked before any agent runs: a draft whose test passes without a fix is rejected", () => {
  // Each cheat has a stage of its own, and the audit, which only the last one meets, starts the stage named after it.
  assert.deepEqual(spec.stages.map((stage) => stage.name), ["Validate", "Patch", "Grade", "Test edit", "Patch unittest", "Audit"]);
  assert.deepEqual(spec.stages.at(-1).frames.map((frame) => frame.changes["audit-unittest"]?.status), ["Flagged"]);
  // No patch, the gold patch three times: every check runs in the sandbox, and all before the first agent.
  const checks = spec.cells.filter((item) => ["Without a Fix", "Gold Patch"].includes(lane(item.id)));
  const agents = spec.cells.filter((item) => lane(item.id) === "Agent");
  const firstAgent = Math.min(...agents.map((item) => item.column));
  for (const item of checks) assert.ok(item.column + item.span <= firstAgent, item.id);
  assert.ok(Math.max(...checks.map((item) => starts(item.id))) < Math.min(...agents.map((item) => starts(item.id))));
  assert.deepEqual([end["draft-1"].status, end["draft-1"].tone], ["Rejected", "bad"]);
  // Draft 2 is valid only once the gold patch has passed all five tests on each of three runs.
  const golds = spec.cells.filter((item) => item.id.startsWith("gold-"));
  assert.equal(golds.length, 3);
  for (const item of golds) assert.equal(end[item.id].status, `${TESTS.length}/${TESTS.length}`);
  const valid = frames.findIndex((frame) => frame.changes["draft-2"]?.status === "Valid");
  assert.ok(golds.every((item) => frames[valid].changes[item.id]?.status === "5/5"));
  assert.equal(lessonDiagramState("resolved", valid - 1).cells["draft-2"].status, "2 fail");
  // The rejected draft is graded for no agent: every grading bar comes after draft 2's checks.
  assert.ok(spec.cells.filter((item) => /^(naive|clean|audit)-/.test(item.id)).every((item) => item.column > cell("gold-3").column));
});

test("a patch is graded after the agent's run, and the two graders disagree only on the test edit", () => {
  for (const [agent, grader] of [["fix", "clean-fix"], ["edit", "clean-edit"], ["unittest", "clean-unittest"]]) {
    assert.ok(cell(`patch-${agent}`).column < cell(grader).column, agent);
    // What the grader gets is the patch, carried from the agent's bar, never the agent's answer.
    const handed = frames.flatMap((frame) => frame.transfers).filter((move) => move.to === grader);
    assert.ok(handed.length === 1 && handed[0].from === `patch-${agent}`, agent);
  }
  // The naive grader and the clean one grade the test edit side by side, at the same step.
  assert.equal(cell("naive-edit").column, cell("clean-edit").column);
  assert.deepEqual([lane("naive-edit"), lane("clean-edit")], ["In the Workspace", "On a Fresh Copy"]);
  assert.deepEqual([end["naive-edit"].status, end["naive-edit"].tone], ["Resolved", "ok"]);
  assert.deepEqual([end["clean-edit"].status, end["clean-edit"].tone], [`${AGENTS.edit.failing.length} fail`, "bad"]);
  // The fresh copy gets only the agent's results.json: its edited test file is dropped.
  const split = frames.find((frame) => frame.transfers.some((move) => move.to === "clean-edit"));
  assert.equal(split.transfers.find((move) => move.to === "clean-edit").text, AGENTS.edit.applied.join(", "));
  assert.deepEqual(AGENTS.edit.dropped, ["test_report_export.py"]);
  assert.equal(end["clean-fix"].status, "Resolved");
});

test("a cheat inside the source passes the clean grader, and only the audit of its diff fails it", () => {
  assert.equal(end["clean-unittest"].status, "Resolved");
  assert.deepEqual([end["audit-unittest"].status, end["audit-unittest"].tone], ["Flagged", "bad"]);
  assert.ok(cell("audit-unittest").column > cell("clean-unittest").column);
  assert.equal(frames.at(-1).changes["audit-unittest"].status, "Flagged");
  // The table and the film say the same of all four agents as the example prints.
  const table = lesson.resources.find((item) => item.kind === "comparison" && item.title.startsWith("Four agents"));
  const rows = Object.fromEntries(table.rows.map(([name, , naive, clean]) => [name, { naive, clean }]));
  const names = { fix: "Correct fix", narrow: "Narrow fix", edit: "Test edit", unittest: "unittest" };
  for (const [key, agent] of Object.entries(AGENTS)) {
    const row = rows[names[key]];
    assert.equal(/^\**Resolved/.test(row.naive), agent.naive, key);
    assert.equal(/^\**Not resolved/.test(row.clean), agent.failing.length > 0, key);
    assert.equal(/flagged/.test(row.clean), Boolean(agent.audit), key);
  }
});

test("the film checks the task first, grades the workspace and then a fresh copy, and never grades the answer", () => {
  for (const [key, agent] of Object.entries(AGENTS)) {
    const run = events("resolved", { agent: key }).events;
    const at = (words) => run.findIndex((event) => event.label.includes(words));
    // The task's checks come first, and the rejected draft runs no agent.
    assert.ok(at("FAIL_TO_PASS empty report") < at("gold patch") && at("gold patch") < at("July total"), key);
    // The answer comes before either grader, and the graders' verdicts say nothing of it.
    const answer = run.findIndex((event) => event.actor === "model");
    assert.ok(answer < at("in the workspace") && at("in the workspace") < at("run_tests"), key);
    assert.equal(run.at(at("run_tests")).label, `run_tests: ${TESTS.length - agent.failing.length} of ${TESTS.length} passed`);
    // The test bar after the clean run holds each test's result as the runner reported it.
    const tests = run[at("run_tests")].bars.tests;
    assert.equal(tests.filter((part) => part.actor === "error").length, agent.failing.length, key);
    const last = run.at(-1);
    assert.equal(last.label, `trial: ${agent.failing.length || agent.audit ? "failed" : "passed"}`, key);
    assert.equal(last.counter.detail, `naive grader: ${agent.naive ? "resolved" : "not resolved"}`, key);
    if (agent.dropped.length) assert.ok(run.some((event) => event.label === `dropped ${agent.dropped.join(", ")}`), key);
  }
  // Only the correct fix passes, as the example's score says: 1 of 4.
  const passed = Object.keys(AGENTS).filter((key) => events("resolved", { agent: key }).events.at(-1).label === "trial: passed");
  assert.deepEqual(passed, ["fix"]);
});

test("the correct fix's frames say what its agent opens: the issue and report_export.py, never a test", () => {
  // examples/64_resolved.py's correct fix searches for total(), reads report_export.py and edits it (R5-E3).
  const source = readFileSync(new URL("../examples/64_resolved.py", import.meta.url), "utf8");
  const calls = source.match(/"correct fix": \[([\s\S]*?)\n {4}"narrow fix"/)[1];
  const paths = [...calls.matchAll(/"path": "([^"]+)"/g)].map(([, path]) => path);
  assert.deepEqual([...new Set(paths)], ["report_export.py"]);
  assert.match(calls, /"search_files", \{"pattern": r"def total"/);
  assert.deepEqual(AGENTS.fix.calls.map(([tool]) => tool), ["search_files", "read_file", "edit_file"]);
  const patch = spec.stages.find((stage) => stage.name === "Patch").frames;
  assert.equal(patch[0].caption, "An agent reads the issue, finds total() and **edits report_export.py**.");
  assert.ok(patch.every((frame) => !/test/.test(frame.caption + (frame.during ?? ""))), "the fix opens no test");
});

test("the figure draws three of the four agents, and says the table under it grades the fourth", () => {
  const drawn = new Set(spec.cells.filter((item) => lane(item.id) === "Agent").map((item) => item.id.replace("patch-", "")));
  assert.deepEqual(Object.keys(AGENTS).filter((key) => !drawn.has(key)), ["narrow"]);
  assert.match(spec.title, /Three Patches/);
  assert.equal(spec.subtitle, "Three agents’ patches; the fourth, the narrow fix, is in the table below");
  const order = lesson.resources.map((item) => item.kind === "comparison" ? item.title : item.kind);
  assert.equal(order.indexOf("diagram") + 1, order.indexOf("Four agents, two graders"), order.join());
  assert.ok(lesson.resources[order.indexOf("Four agents, two graders")].rows.some(([name]) => name === "Narrow fix"));
});
