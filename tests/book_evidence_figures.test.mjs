// The flow figures of Evaluation, Outcomes, Shared budget, Skills from experience and Workspace layers draw what
// their examples run and keep: each test runs the example offline and compares the figure's rows, lines and numbers
// with what it prints, and the phone layouts keep the wide frames, each step's rows in the room a phone leaves.
// Optimize the Prompt's figure is drawn the same way; tests/book_optimize.test.mjs compares its rows.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { BUDGET_RUN, DRAFT_PRINTS, DRAFTS, EVAL_RUN, LAYERS_RUN, OUTCOME_RECORD, flowMarkup, flowStages, flowState,
  flowTimeline } from "../book/learn/flow.mjs";
import { flowRows } from "../book/learn/flow-motion.mjs";
import { leadIn } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { rowsFocus, stageZoom } from "../book/learn/timeline.mjs";
import { plain } from "../book/learn/text.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = (id) => course.lessons.find((item) => item.id === id);
const FIGURES = ["eval", "trajectory", "budget", "done-check", "experience", "layers", "optimize"];

// The examples run offline with the standard library; python3 is skipped only where it is missing.
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 60000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
const frames = (id, layout) => flowStages(id).flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState(id, s, frame, { layout }) })));
const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decode = (text) => text.replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity);
const ROW = /data-thing="(\w+)">([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g;
const rows = (id, layout) => Object.fromEntries([...flowMarkup(id, layout && { layout }).matchAll(ROW)]
  .map(([, key, row]) => [key, row]));
const words = (row) => decode(row.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
// The lines of a row: a message's or a field's, each a span of its lines; a file's line, its text after its number.
const lines = (row) => [...(row.split('class="flow-said-lines">')[1] ?? "").matchAll(/<span[^>]*>([^<]*)<\/span>/g)]
  .map(([, line]) => decode(line));

test("every figure plays its stages in about 10 to 18 frames, each said in one sentence of 72 characters at most", () => {
  for (const id of FIGURES) {
    const run = frames(id);
    assert.ok(flowStages(id).length >= 3 && flowStages(id).length <= 5, id);
    assert.ok(run.length >= 9 && run.length <= 18, `${id}: ${run.length}`);
    for (const { caption } of run) assert.ok(/^[A-Za-z`].*[.”]$/.test(caption) && plain(caption).length <= 72, `${id}: ${caption}`);
    // The figure stands where the page shows it: in the lesson's resources, or in a film's place.
    const markup = lesson(id).resources ? lessonResourcesMarkup(lesson(id)) : "";
    assert.ok(!lesson(id).resources || markup.includes(`data-flow="${id}"`), id);
  }
});

test("Evaluation's figure steps the example's three trials of add-nested, then scores them", (t) => {
  // The trials' messages, as run_eval keeps them, and the report the example prints.
  const script = `import json
from pathlib import Path
from agent import Agent
from agent.ext.evaluation.evals import load_tasks, run_eval
from examples._offline import eval_fixture
report = run_eval(Agent.from_files(compact_at=None), load_tasks(Path("evals/arithmetic.json"))[:1], trials=3,
                  fixture=eval_fixture)
print(json.dumps([{"answer": t.answer, "failed": t.failed_checks, "outcome": t.outcome, "requests": len(t.usage),
                   "messages": [m for m in t.messages if m["role"] != "system"]} for t in report.tasks[0].trials]))`;
  const out = python(["-c", script]);
  if (out === null) return t.skip("python3 is not installed");
  const trials = JSON.parse(out);
  assert.deepEqual(trials.map((trial) => [trial.answer, trial.failed, trial.outcome]), EVAL_RUN.trials);
  assert.deepEqual(trials.map((trial) => trial.requests).map((n, i, all) => all.slice(0, i + 1).reduce((a, b) => a + b)),
    EVAL_RUN.requests);
  const [first] = trials;
  assert.equal(first.messages[0].content, EVAL_RUN.prompt);
  const calls = first.messages.filter((message) => message.tool_calls).map((message) => message.tool_calls
    .map(({ function: call }) => `${call.name} ${call.arguments}`));
  assert.deepEqual(calls, EVAL_RUN.calls);
  assert.deepEqual(first.messages.filter((message) => message.role === "tool").map((message) => message.content),
    EVAL_RUN.results);
  // Each trial's messages but its answer are the first's: the figure plays the same calls three times.
  for (const trial of trials) assert.deepEqual(trial.messages.slice(0, -1), first.messages.slice(0, -1));
  // The scores are the report's line.
  const report = python(["-m", "examples.09_eval", "--offline"]);
  const scores = EVAL_RUN.scores.map(([name, value]) => `${name} ${value}`).join("  ");
  assert.ok(report.includes(`add-nested v1  max_turns 5\n  passed 2  failed 1  budget_exceeded 0  error 0\n  ${scores}\n  requests 9`));
  assert.match(report, /trial 2: failed: equals '14'/);
  // The figure's rows are those: the Session's, the trials' cells and the scores.
  const row = rows("eval");
  assert.equal(words(row.u), `user ${EVAL_RUN.prompt}`);
  assert.equal(words(row.c1), `assistant ${EVAL_RUN.calls[0].join(" ")}`);
  assert.deepEqual(["r5", "r9", "r14"].map((key) => words(row[key])), EVAL_RUN.results.map((text) => `tool ${text}`));
  assert.deepEqual(["a14", "a15"].map((key) => words(row[key])), ["assistant 14", "assistant 15"]);
  assert.deepEqual(["f1", "f2", "o2"].map((key) => words(row[key])), ["[]", "equals '14'", "failed"]);
  assert.deepEqual(["s1", "s2", "s3"].map((key) => words(row[key]).split(" ").slice(0, 2).join(" ")),
    EVAL_RUN.scores.map(([name, value]) => `${name} ${value}`));
  // Each trial starts on an empty Session: the prompt alone, then the calls, and only the trial's own answer. Trial 3
  // runs as trial 1 did, so its first step lands the prompt and the calls with their results, no answer yet, and its
  // second the answer and its verdict.
  const run = frames("eval");
  const session = (state) => Object.entries(state.things)
    .filter(([key, thing]) => thing.show && row[key].includes("player-chip")).map(([key]) => key);
  assert.deepEqual(session(run.find((state) => state.stage === "Trial 2")), ["u"]);
  const third = run.filter((state) => state.stage === "Trial 3");
  assert.equal(third.length, 2);
  assert.deepEqual(session(third[0]), ["u", "c1", "r5", "r9", "c2", "r14"]);
  assert.ok(third[1].things.a14.show && third[1].things.o3.show && plain(third[1].caption).endsWith("trial 3 passed."));
  // Once scored, the scores stand in the Session's place, as tall, each value large, over the outcomes they count.
  const end = run.at(-1);
  assert.ok(!end.things.a15.show && end.things.s3.show && end.hide.includes("sessionPanel"));
  assert.ok(run.filter((state) => state.stage !== "Score").every((state) => state.hide.includes("scoresPanel")));
  const box = (part) => flowMarkup("eval").match(new RegExp(`data-part="${part}"[^>]*?style="([^"]+)"`))[1];
  assert.equal(box("scoresPanel"), box("sessionPanel"));
  assert.match(row.s1, /class="flow-line is-score"[^>]*>[\s\S]*<b>0\.67<\/b>/);
  assert.deepEqual(["trial", "requests", "passed", "failed"].map((key) => end.metrics[key][0]), ["3 of 3", "9", "2", "1"]);
  // The scores are pass_at_k and pass_hat_k over the three trials.
  const source = read("agent/ext/evaluation/evals.py");
  assert.match(source, /def pass_at_k\(n: int, c: int, k: int\)/);
  assert.match(source, /def pass_hat_k\(n: int, c: int, k: int\)/);
  // The page keeps no table of what the figure shows; the standard error stands in the notes.
  assert.ok(!lesson("eval").resources.some((block) => block.kind === "pair"));
  assert.match(lesson("eval").concepts.find((item) => item.title === "The mean across tasks").text, /standard error/);
  assert.ok(!leadIn("eval", "before").includes("Fresh Session"));
});

test("Outcomes' figure holds trial 3's record beside the empty folder the grader finds", (t) => {
  const script = `import json, runpy
ns = runpy.run_module("examples.24_trajectory")
trial = ns["summary"].trials[2]
print(json.dumps({"messages": trial.messages, "audit": trial.audit, "environment": repr(trial.environment),
                  "failed": repr(trial.failed_checks), "outcome": trial.outcome}))`;
  const out = python(["-c", script]);
  if (out === null) return t.skip("python3 is not installed");
  const trial = JSON.parse(out.trim().split("\n").at(-1));
  const [user, call, result, answer] = trial.messages;
  assert.equal(user.content, OUTCOME_RECORD.prompt);
  const { name, arguments: args } = call.tool_calls[0].function;
  assert.equal(`${name} ${args}`, OUTCOME_RECORD.call);
  assert.equal(result.content, OUTCOME_RECORD.error.map((line) => line.trim()).join(" "));
  assert.equal(answer.content, OUTCOME_RECORD.answer);
  const audit = trial.audit.find((entry) => entry.kind === "tool_execution");
  assert.equal(OUTCOME_RECORD.audit.map((line) => line.trim()).join(" "),
    `{'kind': '${audit.kind}', 'call_id': '${audit.call_id}', 'failed': ${audit.failed ? "True" : "False"}}`);
  assert.deepEqual([trial.environment, trial.failed, trial.outcome],
    [OUTCOME_RECORD.environment, OUTCOME_RECORD.failed, "failed"]);
  assert.match(out, new RegExp(`^trial 3: ${OUTCOME_RECORD.cause}$`, "m"));
  assert.match(read("examples/24_trajectory.py"), /folder = \{'files': \[\], 'writable': True\}/);
  assert.match(read("examples/24_trajectory.py"), /folder\.update\(files=\[\], writable=trial != 3\)/);
  // The folder's panel shows it as the trial left it: no files, and no writes.
  const row = rows("trajectory");
  assert.deepEqual(["files", "writable"].map((key) => words(row[key])), OUTCOME_RECORD.folder.map((pair) => pair.join(" ")));
  const run = frames("trajectory");
  const answered = run.filter((state) => state.stage === "Answer").at(-1);
  assert.deepEqual([answered.metrics.answer, answered.metrics.outcome[0]], [["passed", "ok"], "—"]);
  // The answer check leaves failed_checks empty, and the grader adds its failed check to that list: the record's row
  // shows [] when the answer passes and the grader's check once it runs, in one place.
  const evals = read("agent/ext/evaluation/evals.py");
  assert.ok(evals.indexOf("record.failed_checks = check_answer(") < evals.indexOf("record.failed_checks.extend(grade(record))"));
  assert.deepEqual([words(row.checks0), answered.things.checks0.show, answered.things.checks.show],
    [`failed_checks ${OUTCOME_RECORD.passed}`, true, false]);
  assert.deepEqual(answered.things.checks0.at, run.at(-1).things.checks.at);
  const end = run.at(-1);
  assert.deepEqual([end.metrics.outcome, end.metrics.trial], [["failed", "bad"], [OUTCOME_RECORD.cause, "bad"]]);
  // The record names its cause: the failed call's error, read from the audit, as failure_cause reads it.
  assert.ok(end.things.e.is === "is-stopped" && end.things.audit.is === "is-stopped");
  assert.match(read("agent/ext/evaluation/evals.py"), /if entry\.get\("kind"\) == "tool_execution" and entry\.get\("failed"\)/);
  // observe reads the folder into the record, and grade reads only the record's environment: in the figure the folder's
  // line ends in the Evaluation, and the grader is given the trial and sends its checks back.
  const example = read("examples/24_trajectory.py");
  assert.ok(example.includes("observe=lambda: dict(folder),")
    && example.includes("grade=lambda trial: [] if 'reports/q3.md' in trial.environment['files']"));
  for (const layout of [undefined, "phone"]) {
    const markup = flowMarkup("trajectory", layout && { layout });
    const part = /data-part="evaluation"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/;
    const [ex, ey, ew, eh] = markup.match(part).slice(1).map(Number);
    const [x, y] = markup.match(/data-edge="observe"\s+d="[^"]*?H(\d+)V(\d+)"/).slice(1).map(Number);
    assert.ok(x > ex && x < ex + ew && y === ey + eh, `${layout}: the folder's line ends in the Evaluation`);
  }
  const observed = run.find((state) => state.things.env.show);
  assert.ok(observed.active.includes("observe") && observed.active.includes("evaluation"));
  assert.ok(!observed.active.includes("grader"), observed.caption);
  const graded = run.find((state) => state.things.checks.show);
  assert.deepEqual(graded.active.filter((key) => ["trial", "grade"].includes(key)), ["trial", "grade"]);
  assert.match(plain(graded.caption), /^The grader sees no reports\/q3\.md in environment/);
});

test("Shared budget's figure draws the example's ledger as one bar, and its rows as the ledger keeps them", (t) => {
  const out = python(["-m", "examples.29_shared_budget"]);
  if (out === null) return t.skip("python3 is not installed");
  const ledger = [...out.matchAll(/^ledger: (.+) reserved (\d+), settled at (\d+)$/gm)]
    .map(([, label, reserved, spent]) => [label, Number(reserved), Number(spent)]);
  assert.deepEqual(ledger, BUDGET_RUN.rows);
  assert.match(out, new RegExp(`^stream usage: uncertain, ${BUDGET_RUN.known} known$`, "m"));
  // The bar after child a, and at the end, is what the example prints.
  const [, afterA, heldA] = out.match(/^after child a: (\d+) spent; (\d+) held$/m).map(Number);
  const [, spent, available] = out.match(/^after reconciliation: (\d+) spent; (\d+) available$/m).map(Number);
  assert.deepEqual(BUDGET_RUN.bars.b4, [afterA, heldA]);
  assert.deepEqual(BUDGET_RUN.bars.b9, [spent, 0]);
  assert.equal(BUDGET_RUN.limit - spent, available);
  // The refusals are the runtime's own words: TokenBudgetExceeded's and ConfigError's.
  const source = read("agent/ext/evaluation/budget.py");
  assert.ok(source.includes("raise ConfigError('token scope has unresolved usage; reconcile it before another request')"));
  assert.equal(BUDGET_RUN.stopped, "ConfigError: token scope has unresolved usage; reconcile it before another request");
  const bar = BUDGET_RUN.bars.b3;
  assert.equal(BUDGET_RUN.refused, `TokenBudgetExceeded: scope ${BUDGET_RUN.scope}: ${bar[0]} spent, ${bar[1]} held; `
    + `cannot reserve 520 of ${BUDGET_RUN.limit} tokens`);
  assert.match(source, /f"scope \{self\.scope\}: \{state\['spent'\]\} spent, \{state\['held'\]\} held; "/);
  // Each bar is drawn to scale, and says its three amounts.
  const row = rows("budget");
  for (const [key, [used, held, uncertain]] of Object.entries(BUDGET_RUN.bars)) {
    assert.match(row[key], new RegExp(`class="is-spent" style="width:${used * 0.7}px"`), key);
    assert.match(row[key], new RegExp(`class="is-held"\\s+style="width:${held * 0.7}px"`), key);
    assert.equal(words(row[key]), `${used} spent ${held} held${uncertain ? ", uncertain" : ""} `
      + `${BUDGET_RUN.limit - used - held} available`, key);
  }
  // In about 16 frames, a bar for each change, and the figure stands after both tables, which name what it plays.
  const run = frames("budget");
  assert.equal(run.length, 16);
  // The host's report has a frame of its own, about the Host, which a phone shows a screen over the row (R20); the
  // ledger settles the row in the next.
  const told = run.findIndex((state) => state.about.includes("host"));
  assert.match(plain(run[told].caption), /^The host reports the stream’s cost from the provider’s records: 40\.$/);
  assert.ok(run[told].active.includes("hUsage") && run[told].things.s4u.show && run[told].things.x2.show);
  assert.ok(run[told + 1].things.s4s.show && run[told + 1].things.n4.show && !run[told + 1].things.x2.show);
  const shown = run.map((state) => Object.keys(BUDGET_RUN.bars).filter((key) => state.things[key].show));
  assert.ok(shown.every((keys) => keys.length === 1));
  assert.deepEqual([...new Set(shown.flat())], Object.keys(BUDGET_RUN.bars));
  // Child b is refused while child a's 520 is held, and no row is written for it.
  const refused = run.find((state) => state.things.x1.show);
  assert.ok(refused.things.b3.show && !refused.things.r3.show);
  assert.ok(!lesson("budget").resources);
  assert.equal(leadIn("budget", "after"), "");
  const before = leadIn("budget", "before");
  assert.ok(before.indexOf("One run’s budget") >= 0 && before.indexOf("One allowance") > before.indexOf("One run’s budget"));
  assert.ok(before.includes("the host, the process that starts the runs"));
});

test("Skills from experience's figure magnifies the drafts' SKILL.md lines as the example writes and grades them", (t) => {
  const out = python(["-m", "examples.61_skills_from_experience"]);
  if (out === null) return t.skip("python3 is not installed");
  for (const key of ["g1", "g2", "g3"]) {
    const [task, line] = DRAFT_PRINTS[key];
    assert.ok(out.includes(`${task}: ${line}\n`), key);
  }
  assert.match(out, /^june-report: .*\n {2}not drafted$/m);
  for (const key of ["h1", "h2"]) assert.match(out, new RegExp(`^${DRAFT_PRINTS[key].replace("?", "\\?")}$`, "m"));
  for (const key of ["r1", "r2", "r3", "r4", "q1", "q2", "q3"]) assert.ok(out.includes(`\n  ${DRAFT_PRINTS[key]}\n`), key);
  // The drafts are the scripted drafter's, line by line, from the files the two July trials saved.
  const script = `import json
from examples._offline import skill_drafter_chat
def draft(path):
    call = {"function": {"name": "save_file", "arguments": json.dumps({"path": path, "text": ""})}}
    run = {"messages": [{"role": "assistant", "tool_calls": [call]}]}
    return json.loads(skill_drafter_chat([{"role": "user", "content": json.dumps(run)}]))["choices"][0]["message"]["content"]
print(json.dumps([draft("reports/july.md"), draft("reports/july-meals.md")]))`;
  const drafted = python(["-c", script]);
  const texts = JSON.parse(drafted);
  const files = Object.values(DRAFTS).map((lines) => lines.join("\n"));
  assert.deepEqual(texts, files.map((file) => `${file}\n`));
  const row = rows("experience");
  DRAFTS["monthly-report"].forEach((line, n) => assert.equal(words(row[`m${n + 1}`]), `${n + 1} ${line}`));
  DRAFTS["meals-total"].forEach((line, n) => assert.equal(words(row[`n${n + 1}`]), `${n + 1} ${line}`));
  // The lines the replays turn on are marked as they do: the totals that pass August's report, the July the meals
  // draft names.
  const run = frames("experience");
  const total = run.find((state) => state.things.m7.is === "is-new" && state.stage === "Replay");
  assert.ok(DRAFTS["monthly-report"][6].includes("Total <category>") && total);
  const regress = run.findIndex((state) => state.things.n5.is === "is-stopped");
  assert.ok(regress > run.findIndex((state) => state.things.q2.is === "is-stopped") && run[regress].things.n7.is === "is-stopped");
  assert.ok(words(row.n5).includes('"July"') && words(row.n7).includes("reports/july-meals.md"));
  assert.match(read("examples/_offline.py"), /month = 'July' if 'list_receipts with "July"' in skill/);
  // Approval is asked only after the replays; the refused draft is never asked about and stays in staging.
  const asked = run.findIndex((state) => state.active.includes("ask"));
  assert.ok(asked > run.findIndex((state) => state.things.r2.show));
  // The ask shows as the example's line without its answer, which joins it when the reviewer approves, in its place.
  assert.equal(`${DRAFT_PRINTS.r3a}: approved`, DRAFT_PRINTS.r3);
  assert.ok(run[asked].things.r3a.show && !run[asked].things.r3.show);
  assert.ok(!run[asked + 1].things.r3a.show && run[asked + 1].things.r3.show);
  assert.deepEqual(run[asked].things.r3a.at, run[asked + 1].things.r3.at);
  assert.ok(!run.slice(run.findIndex((state) => state.things.h2.show)).some((state) => state.active.includes("ask")));
  const end = run.at(-1);
  assert.deepEqual([end.metrics.staging[0], end.metrics.catalog[0]], ["meals-total", "monthly-report"]);
  assert.match(out, /^staging: meals-total$/m);
  assert.match(out, /^catalog reads: monthly-report$/m);
  assert.ok(end.things.mh2.show && !end.things.mh.show && end.things.nh2.show);
  assert.ok(!lesson("experience").resources.some((block) => block.kind === "specimen"));
});

test("Workspace layers' figure steps a bad edit discarded and a good one committed, with the example's lines", (t) => {
  const out = python(["-m", "examples.59_workspace_layers"]);
  if (out === null) return t.skip("python3 is not installed");
  const listed = [...out.split("run 1")[1].split("[tool] edit_file")[0].matchAll(/^\s+(?:-> )?(\d)\t(.*)$/gm)]
    .map(([, , text]) => text);
  assert.deepEqual(listed, LAYERS_RUN.report);
  assert.match(out, /diff: july_report\.csv modified\n {2}-Lena,travel,310\ndiscarded: july_report\.csv/);
  assert.match(out, /diff: july_report\.csv modified\n {2}-total,,695\n {2}\+total,,1005\ncommitted: july_report\.csv/);
  assert.match(out, new RegExp(`in the workspace: ${LAYERS_RUN.fixed}\\n?$`));
  assert.deepEqual(LAYERS_RUN.first, LAYERS_RUN.report.filter((line) => line !== "Lena,travel,310"));
  assert.deepEqual(LAYERS_RUN.diffs, [[["-", "Lena,travel,310"]], [["-", "total,,695"], ["+", LAYERS_RUN.fixed]]]);
  const row = rows("layers");
  assert.equal(words(row.d2), "july_report.csv modified - total,,695 + total,,1005");
  LAYERS_RUN.report.forEach((line, n) => assert.equal(words(row[`w${n + 1}`]), `${n + 1} ${line}`));
  // The workspace's report changes only at the commit; the layer empties at each choice.
  const run = frames("layers");
  const committed = run.findIndex((state) => state.things.w6.show);
  assert.equal(run[committed].stage, "Commit");
  assert.ok(run.slice(0, committed).every((state) => state.things.w5.show && state.metrics.workspace[0] === "total,,695"));
  for (const stage of ["Discard", "Commit"]) assert.ok(run.filter((state) => state.stage === stage).at(-1).things.none.show);
  // What each run is asked and what the model answers stand in a panel, as the example prints them; the second run's
  // task replaces the first's, since each run starts a new conversation (R17-C1: no message was on screen).
  const asked = [...out.matchAll(/^you: (.*)$/gm)].map(([, text]) => text);
  const answered = [...out.matchAll(/^answer: (.*)$/gm)].map(([, text]) => text);
  assert.deepEqual([asked, answered], [LAYERS_RUN.tasks, LAYERS_RUN.answers]);
  assert.deepEqual(["t1", "a1", "t2", "a2"].map((key) => words(row[key])),
    [`user ${asked[0]}`, `assistant ${answered[0]}`, `user ${asked[1]}`, `assistant ${answered[1]}`]);
  for (const [n, key] of [[0, "a1"], [1, "a2"]]) {
    const shown = run.findIndex((state) => state.things[key].show);
    assert.ok(plain(run[shown].caption).startsWith("The model answers that"), key);
    assert.ok(run[shown].things[`t${n + 1}`].show && !run[shown].things[`t${2 - n}`].show, key);
  }
  // The first edit deletes Lena's row: the copy shows it where it stood, struck through, and it alone is marked.
  const edited = run.find((state) => plain(state.caption).startsWith("edit_file deletes"));
  assert.equal(words(row.ug), "- Lena,travel,310");
  assert.ok(row.ug.includes('class="flow-code is-del is-struck"'));
  assert.deepEqual(Object.entries(edited.things).filter(([, thing]) => thing.show && thing.is).map(([key]) => key),
    ["ug"]);
  const copy = ["uf", "u1", "ug", "u2", "u3", "u4"].map((key) => edited.things[key].at[1]);
  assert.deepEqual(copy, [...copy].sort((a, b) => a - b));
  assert.deepEqual(["u1", "u2", "u3", "u4"].map((key) => words(row[key])),
    LAYERS_RUN.first.map((line, n) => `${n + 1} ${line}`));
  assert.match(read("book/learn/tools-walkthrough.css"),
    /\.flow\[data-flow="layers"\] \.flow-code\.is-struck > span:last-child \{ text-decoration: line-through; \}/);
  assert.ok(!lesson("layers").resources.some((block) => block.kind === "specimen"));
  assert.ok(!leadIn("layers", "before").includes("sf-doc"));
});

// How tall a row stands (tools-walkthrough.css): a message or a field 14 and 18 a line; a table's row 34 and its names
// 24, a card 120 and a cell 26; a line of a file 19 a line, a draft's name 19, or 38 on two lines; a diff 19 a line;
// the bar 52, or 88 with its amounts on three lines; an empty row 32.
const heightOf = (row, phone) => {
  if (row.includes("flow-said-lines")) return 14 + 18 * lines(row).length;
  if (row.startsWith('<div class="flow-line is-cells is-head"')) return 24;
  if (row.startsWith('<div class="flow-line is-cells"')) return 34;
  if (row.startsWith('<div class="flow-line is-card"')) return 120;
  if (row.startsWith('<span class="flow-cell')) return 26;
  if (row.startsWith('<span class="flow-pill')) return 27;
  if (row.startsWith('<div class="flow-diff">')) return 19 * (row.match(/class="flow-code/g) ?? []).length;
  if (row.startsWith('<div class="flow-code is-file is-two"')) return 38;
  if (row.startsWith('<div class="flow-code is-file"')) return 19;
  const code = row.match(/^<div class="flow-code(?: is-del is-struck)?" style="height:(\d+)px"/);
  if (code) return Number(code[1]);
  if (row.startsWith('<div class="flow-budget')) return phone ? 88 : 52;
  const score = row.match(/^<div class="flow-line is-score" style="height:(\d+)px"/);
  if (score) return Number(score[1]);
  if (row.includes("is-empty")) return 32;
  if (row.startsWith("<span></span>")) return 0;
  throw new Error(`no height for ${row.slice(0, 80)}`);
};

test("on a phone each figure keeps its frames, its panels under its overview, and each step's rows in view", () => {
  const css = read("book/learn/tools-walkthrough.css");
  assert.match(css, /\[data-flow="layers"\]\)\[data-layout="phone"\] \.flow-stage \{ --row-width: 292px; \}/);
  // A draft's name stands over its tag in two rows of 19 with no gap between, its 38 in all, so the tag never
  // stands on the draft's first line (the flex row's gap, carried into the grid, once pushed it there).
  assert.match(css, /\.flow-code\.is-file\.is-two \{\n {2}display: grid; grid-template-columns: 18px 1fr; grid-template-rows: 19px 19px; gap: 0 10px; height: 38px;\n\}/);
  for (const id of FIGURES) {
    const html = flowMarkup(id, { layout: "phone" });
    const metrics = [...html.matchAll(/data-metric="([^"]+)"/g)].map(([, key]) => key);
    const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1).map(Number);
    const zoom = stageZoom(299, width, true);
    assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${id}: ${width}`);
    const boxes = [...html.matchAll(/data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g)]
      .map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
    // The panels stand under the overview, 312 wide, one under another, and the stage ends with the lowest. A panel
    // that takes another's place in a stage of its own, as Evaluation's scores take the Session's, stands in its box.
    const over = id === "done-check" ? ["sessionPanel"] : [];  // stands over the overview, as Durable Execution's
    const panels = boxes.filter(({ id: part }) => /Panel$/.test(part) && !over.includes(part));
    const overview = boxes.filter((box) => !panels.includes(box));
    const low = Math.max(...overview.map(({ box: [, y, , h] }) => y + h));
    const places = panels.filter(({ box }, n) => !panels.slice(0, n).some((other) => other.box.join() === box.join()));
    places.forEach(({ box: [x, y, w] }, n) => {
      assert.deepEqual([x, w], [12, 312], id);
      assert.ok(y > low && (n === 0 || y > places[n - 1].box[1]), id);
    });
    assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height, id);
    // A row holds what it holds on a desktop, its lines folded, and no line past the row's characters.
    const [desk, small] = [rows(id), rows(id, "phone")];
    assert.deepEqual(Object.keys(small), Object.keys(desk), id);
    const heights = {};
    for (const [key, row] of Object.entries(small)) {
      if (!/is-cells|is-card|<span><\/span>/.test(row + desk[key])) {
        assert.equal(words(row).replace(/\s/g, ""), words(desk[key]).replace(/\s/g, ""), `${id} ${key}`);
      }
      // A row's line holds 23 characters beside a role, 21 beside a name, and 34 alone.
      const room = row.includes("player-chip") ? 23 : row.includes("flow-source") ? 21 : 34;
      for (const line of lines(row)) assert.ok(line.length <= room, `${id} ${key}: ${line}`);
      for (const [, code] of row.matchAll(/<span class="flow-ln">\d*<\/span><span>([^<]*)<\/span>/g)) {
        for (const line of decode(code).split("\n")) assert.ok(line.length <= 32, `${id} ${key}: ${line}`);
      }
      heights[key] = heightOf(row, true);
    }
    const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
    const plan = flowTimeline(id);
    const at = (to, layout) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout });
    };
    for (let to = 0; to <= plan.end; to++) {
      const [wide, after] = [at(to), at(to, "phone")];
      const frame = ({ caption, hide, off, down, active, about, metrics, tag }) =>
        [caption, hide, off, down, active, about, metrics, tag];
      assert.deepEqual(frame(after), frame(wide), `${id} ${to}`);
      for (const [key, thing] of Object.entries(after.things)) {
        assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${id} ${to} ${key}`);
        const [x, y] = thing.at, half = small[key].startsWith('<div class="flow-line') ? 146 : 0;
        if (thing.show) assert.ok(x - half >= 0 && x + half <= width && y <= height, `${id} ${to} ${key}`);
      }
      if (to === 0) continue;
      // What a step marks stands in the room the held foot leaves (rowsFocus), at 360x780 and at 390x844.
      const before = at(to - 1, "phone");
      const span = flowRows(before, after, { boxes, lanes }, heights);
      const look = (state, key) =>
        JSON.stringify([state.things[key].show, state.things[key].is, state.active.includes(key)]);
      const marked = Object.keys(after.things).filter((key) => after.things[key].show
        && look(before, key) !== look(after, key)
        && (after.things[key].is || after.active.includes(key) || after.about.includes(key)));
      // A tile the frame names in `about`, as optimize's prompt kept, stands over the stage in rows of two, each 55
      // high and 8 apart, the last 12 over the stage's top, as the page lays them at 360 and at 390; the page keeps it
      // in the room with what the frame changes (flow.mjs `followRows`), and it stands there.
      const named = after.about.filter((key) => metrics.includes(key) && !(key in after.things));
      const rowsOver = Math.ceil(metrics.length / 2);
      const tileAt = (key) => -12 - (rowsOver - Math.floor(metrics.indexOf(key) / 2)) * 63 + 8;
      const extent = (list) => (list.length ? [Math.min(...list.map(([a]) => a)), Math.max(...list.map(([, b]) => b))]
        : null);
      for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
        for (const top of [-800, -600, -400, -200, 0, 150, 300, 450]) {
          const screen = ([a, b]) => [top + a * scale, top + b * scale];
          const tiles = named.map((key) => [top + tileAt(key), top + tileAt(key) + 55]);
          const own = (box) => [...box ? [screen(box)] : [], ...tiles];
          const by = (span || tiles.length) && rowsFocus({ span: extent(own(span?.span)),
            end: span?.end && extent(own(span.end)), adds: extent(own(span?.adds)), marks: extent(own(span?.marks)),
            brings: [...(span?.brings ?? []).map(screen), ...tiles],
            shown: [...(span?.shown ?? []).map(screen), ...tiles] },
          { above: 56, below });
          for (const [n, [lowEdge, high]] of tiles.entries()) {
            const [from, to] = [lowEdge - (by ?? 0), high - (by ?? 0)];
            assert.ok(from >= 56 - 1 && to <= below + 1, `${id} ${to} ${named[n]} tile from ${top}: ${from}–${to}`);
          }
          for (const key of marked) {
            const [, y] = after.things[key].at;
            const [lowEdge, high] = screen([y - heights[key] / 2, y + heights[key] / 2]).map((edge) => edge - (by ?? 0));
            assert.ok(lowEdge >= 56 - 1 && high <= below + 1, `${id} ${to} ${key} from ${top}: ${lowEdge}–${high}`);
          }
          // A part the frame names in `about`, as the Host that reports the stream's cost, stands there too (R20).
          for (const { id: part, box: [, y, , h] } of boxes.filter(({ id: part }) => after.about.includes(part))) {
            const [lowEdge, high] = screen([y, y + h]).map((edge) => edge - (by ?? 0));
            assert.ok(lowEdge >= 56 - 1 && high <= below + 1, `${id} ${to} ${part} from ${top}: ${lowEdge}–${high}`);
          }
        }
      }
    }
  }
});
