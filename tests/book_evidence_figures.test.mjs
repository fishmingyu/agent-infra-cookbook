// The flow figures of Repeated Trials, Why a Trial Failed, Shared budget, Skills From Experience and Workspace layers
// draw what their examples run and keep: each test runs the example offline and compares the figure's rows, lines and
// numbers with what it prints, and the phone layouts keep the wide frames, each step's rows in the room a phone leaves.
// The figures of The Improvement Loop and Held-Out Tasks are drawn the same way; tests/book_improve.test.mjs and
// tests/book_optimize.test.mjs compare their rows.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { BUDGET_RUN, EVAL_RUN, EXPERIENCE_RUN, LAYERS_RUN, RECORD_RUN, flowMarkup, flowStages, flowState,
  flowTimeline } from "../book/learn/flow.mjs";
import { flowRows } from "../book/learn/flow-motion.mjs";
import { leadIn } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { rowsFocus, stageZoom } from "../book/learn/timeline.mjs";
import { plain } from "../book/learn/text.mjs";
import { captionFits } from "./captions.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = (id) => course.lessons.find((item) => item.id === id);
const FIGURES = ["eval", "trajectory", "budget", "done-check", "experience", "layers", "improve", "optimize",
  "recursive"];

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

test("every figure plays its stages in about 10 to 18 frames, each said in a caption that fits", () => {
  for (const id of FIGURES) {
    const run = frames(id);
    assert.ok(flowStages(id).length >= 3 && flowStages(id).length <= 5, id);
    assert.ok(run.length >= 9 && run.length <= 18, `${id}: ${run.length}`);
    for (const { caption } of run) assert.ok(captionFits(caption), `${id}: ${caption}`);
    // The figure stands where the page shows it: in the lesson's resources, or in a film's place.
    const markup = lesson(id).resources ? lessonResourcesMarkup(lesson(id)) : "";
    assert.ok(!lesson(id).resources || markup.includes(`data-flow="${id}"`), id);
  }
});

test("Repeated Trials' figure plays the example's three trials, then counts the ones that passed", (t) => {
  // What the example prints, then each trial as run_eval returned it to the example.
  const script = `import json, runpy
ns = runpy.run_module("examples.86_repeated_trials")
run, reports = ns["run_eval"], []
ns["run_eval"] = lambda *args, **options: reports.append(run(*args, **options)) or reports[-1]
ns["main"]()
print(json.dumps([{"messages": trial.messages, "answer": trial.answer, "folder": trial.environment,
                   "missing": trial.failed_checks, "result": trial.outcome} for trial in reports[0].tasks[0].trials]))`;
  const out = python(["-c", script]);
  if (out === null) return t.skip("python3 is not installed");
  const trials = JSON.parse(out.trim().split("\n").at(-1));
  const path = `reports/${EVAL_RUN.file}`, left = (folder) => path in folder ? EVAL_RUN.file : "empty";
  assert.deepEqual(trials.map(({ answer, folder, result }) => [answer, left(folder), result]), EVAL_RUN.trials);
  assert.deepEqual(trials.map(({ missing }) => missing), [[], [`no ${path}`], []]);
  const [share, counted] = EVAL_RUN.rate;
  assert.ok(out.includes(`\npass rate: ${counted.replace(" trials passed", "")}, ${share}\n`), counted);
  // Trials 1 and 3 save the report, the same one; trial 2 answers at once.
  const [first, second, third] = trials.map(({ messages }) => messages);
  const [user, call, result, answer] = first;
  assert.deepEqual([user.role, user.content, answer.role], ["user", EVAL_RUN.prompt, "assistant"]);
  const { name, arguments: args } = call.tool_calls[0].function;
  const written = JSON.parse(args);
  assert.equal(`${name} {"path": "${written.path}", …}`, EVAL_RUN.call);
  assert.equal(written.text, EVAL_RUN.report.join("\n"));
  assert.equal(result.content, EVAL_RUN.written);
  const said = (messages) => messages.map(({ role, content, tool_calls: made }) => [role, content, made?.[0].function]);
  assert.deepEqual(said(third), said(first));
  assert.deepEqual(said(second), [said(first)[0], said(first)[3]]);
  // The figure's rows are those: the Session's messages, the file, the trials' cells and the pass rate.
  const row = rows("eval");
  assert.deepEqual(["u", "c", "r", "a", "s"].map((key) => words(row[key])), [`user ${EVAL_RUN.prompt}`,
    `assistant ${EVAL_RUN.call}`, `tool ${EVAL_RUN.written}`, "assistant Saved.", "assistant Saved."]);
  assert.equal(words(row.file), `${EVAL_RUN.file} ${EVAL_RUN.report.map((line, n) => `${n + 1} ${line}`).join(" ")}`);
  EVAL_RUN.trials.forEach((cells, n) =>
    assert.deepEqual(["t", "a", "f", "o"].map((key) => words(row[key + (n + 1)])), [String(n + 1), ...cells]));
  assert.match(row.rate, /class="flow-line is-score"[^>]*>[\s\S]*<b>67%<\/b>/);
  assert.equal(words(row.rate), `pass rate ${EVAL_RUN.rate.join(" ")}`);
  // Every trial starts clean: an empty folder, and a Session with the task alone. Trial 3 goes as trial 1 did, so its
  // first step holds the whole run but the answer, and its second the answer and the verdict.
  const run = frames("eval"), of = (stage) => run.filter((state) => state.stage === stage);
  const held = (state) => ["u", "c", "r", "a", "s", "none", "file"].filter((key) => state.things[key].show);
  for (const stage of ["Trial 1", "Trial 2"]) assert.deepEqual(held(of(stage)[0]), ["u", "none"], stage);
  assert.deepEqual(held(of("Trial 1").at(-1)), ["u", "c", "r", "a", "file"]);
  assert.ok(of("Trial 2").slice(1).every((state) => held(state).join() === "u,s,none"));
  assert.deepEqual(of("Trial 3").map(held), [["u", "c", "r", "file"], ["u", "c", "r", "a", "file"]]);
  // The evaluation looks in the folder once the run is over and shows the grader what it found, as the lines are
  // drawn: "look" ends in the Evaluation. Only then does the trial's row get a result.
  const judged = run.filter(({ active }) => active.includes("grader"));
  assert.equal(judged.length, 3);
  for (const state of judged) {
    assert.ok(state.things.a.show || state.things.s.show, state.caption);
    assert.match(plain(state.caption), /The evaluation shows the grader .*, so trial \d (?:passes|fails)\b/);
  }
  // One trial alone would mislead either way: the step that says so marks both results, before trial 3 begins. Then
  // the pass rate is counted from the trials that passed, in two steps, the share under the rows it counts.
  const alone = of("Trial 2").at(-1);
  assert.equal(plain(alone.caption), "Seen alone, trial 1 says the agent works and trial 2 says it does not.");
  assert.deepEqual([alone.things.o1.is, alone.things.o2.is, alone.tag], ["is-new", "is-stopped", "problem"]);
  // That is the lesson's problem, and trial 2's failure is not: the pass rate repairs the first and not the second.
  assert.equal(run.findIndex(({ tag }) => tag), run.indexOf(alone));
  const [counts, rate] = of("Pass rate");
  const marked = (state) => Object.keys(state.things).filter((key) => state.things[key].show && state.things[key].is);
  assert.deepEqual([marked(counts), counts.things.rate.show, counts.tag], [["o1", "o3"], false, "fix"]);
  assert.ok(rate.things.rate.show && rate.things.rate.at[1] > rate.things.t3.at[1]);
  assert.deepEqual(["trial", "passed", "failed"].map((key) => rate.metrics[key][0]), ["3 of 3", "2", "1"]);
  // The page opens on trials 1 and 2, as two runs of one request, and says trial and grader before the figure does.
  const before = leadIn("eval", "before"), sent = `user ${EVAL_RUN.prompt}`;
  assert.ok(words(before).includes(`Run 1 ${sent} assistant ${EVAL_RUN.call} assistant Saved. `
    + `reports/ ${EVAL_RUN.file} Run 2 ${sent} assistant Saved. reports/ empty`), words(before));
  for (const word of ["trial", "grader"]) assert.ok(before.includes(`<strong>${word}</strong>`), word);
});

test("Why a Trial Failed's figure fills trial 3's record as the example keeps it, then reads what to repair", (t) => {
  // The six trials with the evaluation's two faults, and trial 3 again with its folder repaired and trial 4 as it was.
  const script = `import json, runpy
ns = runpy.run_module("examples.24_trajectory")
def kept(trial):
    return {"messages": trial.messages, "folder": trial.environment, "missing": trial.failed_checks}
july, repaired = ns["evaluate"](ns["FAULTS"]), ns["evaluate"]({4: ns["FAULTS"][4]})
print(json.dumps({"third": kept(july.trials[2]), "again": kept(repaired.trials[2]),
                  "outcomes": [trial.outcome for trial in july.trials],
                  "scores": [ns["score"](july), ns["score"](repaired)]}))`;
  const out = python(["-c", script]);
  if (out === null) return t.skip("python3 is not installed");
  const { third, again, outcomes, scores } = JSON.parse(out);
  const [user, call, result, answer] = third.messages;
  assert.equal(user.content, RECORD_RUN.prompt);
  const { name, arguments: args } = call.tool_calls[0].function;
  assert.ok(RECORD_RUN.call.endsWith("…}") && `${name} ${args}`.startsWith(RECORD_RUN.call.slice(0, -2)), args);
  assert.equal(result.content, RECORD_RUN.error.map((line) => line.trim()).join(" "));
  assert.equal(answer.content, RECORD_RUN.answer);
  assert.deepEqual([third.folder, third.missing], [[], [RECORD_RUN.grader]]);
  // Repaired, the same replies meet a folder that takes the write.
  assert.deepEqual([again.messages[1], again.messages[3]], [call, answer]);
  assert.deepEqual([again.messages[2].content, again.folder, again.missing],
    [RECORD_RUN.repaired.result, [RECORD_RUN.repaired.folder], []]);
  // The marks of the score are the example's trials, and the counts over the stage its scores.
  assert.equal(outcomes.length, RECORD_RUN.trials);
  assert.deepEqual(outcomes.flatMap((outcome, at) => (outcome === "passed" ? [at + 1] : [])), RECORD_RUN.passed);
  assert.deepEqual(scores, [RECORD_RUN.scores.all, RECORD_RUN.scores.repaired]);
  const passed = (count) => `${RECORD_RUN.passed.filter((trial) => trial <= count).length} of ${count}`;
  assert.deepEqual([RECORD_RUN.scores.before, RECORD_RUN.scores.third], [passed(2), passed(3)]);

  const row = rows("trajectory"), run = frames("trajectory");
  const names = ["u", "c", "e", "a", "f", "g"], shown = (state, keys) => keys.filter((key) => state.things[key].show);
  assert.deepEqual(names.map((key) => words(row[key])), [`user ${RECORD_RUN.prompt}`, `assistant ${RECORD_RUN.call}`,
    `tool ${RECORD_RUN.error.map((line) => line.trim()).join(" ")}`, `assistant ${RECORD_RUN.answer}`,
    `folder ${RECORD_RUN.folder}`, `grader ${RECORD_RUN.grader}`]);
  // The record fills a row at a time, top to bottom: the run's messages, then what the evaluation and the grader add.
  const filled = run.slice(0, 7).map((state) => shown(state, names).join(""));
  assert.deepEqual(filled, ["u", "uc", "uc", "uce", "ucea", "uceaf", "uceafg"]);
  const tops = names.map((key) => run[7].things[key].at[1]);
  assert.deepEqual(tops, [...tops].sort((a, b) => a - b));
  // Only trial 1 is green when all six are graded; the other five are marked the same, which is the problem.
  const marks = (state) => [1, 2, 3, 4, 5, 6].map((n) => state.things[`t${n}`].is);
  const scored = run[7];
  assert.deepEqual([scored.tag, scored.metrics.score[0]], ["problem", RECORD_RUN.scores.all]);
  assert.deepEqual(marks(scored), ["is-landed", ...Array(5).fill("is-stopped")]);
  // Then each sentence marks the row it reads, and no part of the run is at work until the trial runs again, which
  // writes the report before the grader finds it.
  const reading = run.filter((state) => state.stage === "Read the record");
  const marked = ({ things }) => Object.keys(things)
    .filter((key) => things[key].show && things[key].is && !/^t\d$/.test(key));
  assert.deepEqual(reading.map(marked), [["c"], ["e"], ["shut"], ["saved", "report"], ["filled", "passes"]]);
  for (const state of reading.slice(0, 3)) assert.ok(!state.active.includes("loop") && !state.active.includes("tools"));
  const end = run.at(-1);
  assert.deepEqual(shown(end, [...names, "saved", "filled", "passes"]), ["u", "c", "a", "saved", "filled", "passes"]);
  const { result: wrote, folder, grader } = RECORD_RUN.repaired;
  assert.deepEqual(["saved", "filled", "passes"].map((key) => words(row[key])),
    [`tool ${wrote}`, `folder ${folder}`, `grader ${grader}`]);
  assert.deepEqual([end.metrics.score, end.metrics.trial, end.metrics.why[0]],
    [[RECORD_RUN.scores.repaired, "ok"], ["passed", "ok"], "—"]);
  assert.deepEqual(marks(end), ["is-landed", "is-stopped", "is-landed", ...Array(3).fill("is-stopped")]);
  // The evaluation reads the folder into the record, and the grader reads the record alone: in the figure the folder's
  // line ends in the Evaluation, and the grader is given the trial and sends its verdict back.
  assert.match(read("examples/24_trajectory.py"),
    /return \[\] if REPORT in trial\.environment else \[f"no \{REPORT\}"\]/);
  for (const layout of [undefined, "phone"]) {
    const markup = flowMarkup("trajectory", layout && { layout });
    const [ex, ey, ew, eh] = markup.match(
      /data-part="evaluation"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/).slice(1).map(Number);
    const [x, y] = markup.match(/data-edge="look"\s+d="M(\d+) \d+V(\d+)"/).slice(1).map(Number);
    assert.ok(x > ex && x < ex + ew && y === ey + eh, `${layout}: the folder's line ends in the Evaluation`);
    assert.ok(!markup.includes('data-edge="read"'), "no trial here reads a file");
  }
  const observed = run.find((state) => state.things.f.show), graded = run.find((state) => state.things.g.show);
  assert.ok(observed.active.includes("look") && !observed.active.includes("grader"), observed.caption);
  assert.ok(graded.active.includes("trial") && graded.active.includes("verdict") && !graded.active.includes("look"));
  // The section before the figure shows the same score as the figure draws it: one mark passed, and five alike.
  const still = leadIn("trajectory", "before");
  assert.equal(still.split('<span class="is-landed">').length - 1, 1);
  assert.equal(still.split('<span class="is-stopped">').length - 1, 5);
  assert.ok(still.includes(`Score: ${RECORD_RUN.scores.all}`));
});

test("Shared budget's figure draws the example's ledger as one bar, and its rows as the ledger keeps them", (t) => {
  const out = python(["-m", "examples.29_shared_budget"]);
  if (out === null) return t.skip("python3 is not installed");
  const ledger = [...out.matchAll(/^ledger: (.+) reserved (\d+), settled at (\d+)$/gm)]
    .map(([, label, reserved, spent]) => [label, Number(reserved), Number(spent)]);
  const { reserved, known, cost } = BUDGET_RUN.stream;
  assert.deepEqual(ledger, [...BUDGET_RUN.rows, ["parent", reserved, cost]]);
  assert.match(out, new RegExp(`^stream usage: uncertain, ${known} known$`, "m"));
  // The bar after child a is what the example prints, and the last leaves room for the stream it then sends.
  const [, afterA, heldA] = out.match(/^after child a: (\d+) spent; (\d+) held$/m).map(Number);
  const [, spent, available] = out.match(/^after reconciliation: (\d+) spent; (\d+) available$/m).map(Number);
  assert.deepEqual(BUDGET_RUN.bars.b4, [afterA, heldA]);
  assert.deepEqual(BUDGET_RUN.bars.b6, [spent - cost, 0]);
  assert.equal(BUDGET_RUN.limit - spent, available);
  // The refusal is the runtime's own words, TokenBudgetExceeded's.
  const source = read("agent/ext/evaluation/budget.py");
  const bar = BUDGET_RUN.bars.b3;
  assert.equal(BUDGET_RUN.refused, `TokenBudgetExceeded: scope ${BUDGET_RUN.scope}: ${bar[0]} spent, ${bar[1]} held; `
    + `cannot reserve 520 of ${BUDGET_RUN.limit} tokens`);
  assert.match(source, /f"scope \{self\.scope\}: \{state\['spent'\]\} spent, \{state\['held'\]\} held; "/);
  // Each bar is drawn to scale, and says its three amounts; what the code calls held, the page calls reserved.
  const row = rows("budget");
  for (const [key, [used, held]] of Object.entries(BUDGET_RUN.bars)) {
    assert.match(row[key], new RegExp(`class="is-spent" style="width:${used * 0.7}px"`), key);
    assert.match(row[key], new RegExp(`class="is-held"\\s+style="width:${held * 0.7}px"`), key);
    assert.equal(words(row[key]), `${used} spent ${held} reserved ${BUDGET_RUN.limit - used - held} available`, key);
  }
  // In ten frames, a bar for each change, and the figure stands after both sections, which name what it plays.
  const run = frames("budget");
  assert.deepEqual(flowStages("budget").map((stage) => [stage.name, stage.frames]),
    [["Reserve", 3], ["No room", 3], ["Settle", 4]]);
  const shown = run.map((state) => Object.keys(BUDGET_RUN.bars).filter((key) => state.things[key].show));
  assert.ok(shown.every((keys) => keys.length === 1));
  assert.deepEqual([...new Set(shown.flat())], Object.keys(BUDGET_RUN.bars));
  // Child b is refused while child a's 520 is held, and no row is written for it.
  const refused = run.find((state) => state.things.x1.show);
  assert.ok(refused.things.b3.show && !refused.things.r3.show);
  assert.ok(!lesson("budget").resources);
  assert.equal(leadIn("budget", "after"), "");
  const before = leadIn("budget", "before");
  assert.ok(before.indexOf("Three limits, one job") >= 0
    && before.indexOf("One allowance") > before.indexOf("Three limits, one job"));
});

test("Skills From Experience's figure shows each skill as its file reads, every line the example's proposer writes", (t) => {
  // Both files are the scripted proposer's, line by line, from what the two July runs saved.
  const script = `import json
from examples._offline import skill_drafter_chat
def written(path):
    call = {"function": {"name": "save_file", "arguments": json.dumps({"path": path, "text": ""})}}
    run = {"messages": [{"role": "assistant", "tool_calls": [call]}]}
    return json.loads(skill_drafter_chat([{"role": "user", "content": json.dumps(run)}]))["choices"][0]["message"]["content"]
print(json.dumps([written("reports/july.md"), written("reports/july-meals.md")]))`;
  const files = python(["-c", script]);
  if (files === null) return t.skip("python3 is not installed");
  const { skills } = EXPERIENCE_RUN;
  assert.deepEqual(JSON.parse(files), Object.values(skills).map((lines) => `${lines.join("\n")}\n`));
  // The figure heads a skill with its path, which holds its name, and shows what it is for and its steps, each with
  // the number its file gives it.
  for (const layout of [undefined, "phone"]) {
    const row = rows("experience", layout);
    for (const [name, key] of [["monthly-report", "m"], ["meals-total", "n"]]) {
      const shown = Object.keys(row).filter((id) => id.startsWith(key) && /^.\d$/.test(id)).sort();
      assert.deepEqual(shown.map((id) => words(row[id])),
        [`${name}/SKILL.md`, ...skills[name].filter((line) => !/^(---|name:)/.test(line))], `${layout} ${name}`);
    }
  }
  // The scripted agent does what the skill it was given says: July's receipts, whatever month its task names.
  assert.match(read("examples/_offline.py"), /month = 'July' if 'list_receipts with "July"' in skill/);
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
  assert.equal(words(row.w5), "5 total,,695");
  assert.ok(run.slice(0, committed).every((state) => state.things.w5.show && !state.things.w6.show));
  assert.ok(run.slice(committed).every((state) => state.things.w6.show && !state.things.w5.show));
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
  if (row.startsWith('<span class="flow-holds')) return 16;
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
    // The panels stand under the overview, 312 wide, one under another, and the stage ends with the lowest.
    // Done Check's and Repeated Trials' Session stands over the overview, as Durable Execution's does.
    const over = ["done-check", "eval"].includes(id) ? ["sessionPanel"] : [];
    const panels = boxes.filter(({ id: part }) => /Panel$/.test(part) && !over.includes(part));
    const overview = boxes.filter((box) => !panels.includes(box));
    const low = Math.max(...overview.map(({ box: [, y, , h] }) => y + h));
    panels.forEach(({ box: [x, y, w] }, n) => {
      assert.deepEqual([x, w], [12, 312], id);
      assert.ok(y > low && (n === 0 || y > panels[n - 1].box[1]), id);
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
      // A tile the frame names in `about` stands over the stage in rows of two, each 55 high and 8 apart, the last 12
      // over the stage's top, as the page lays them at 360 and at 390; the page keeps it in the room with what the
      // frame changes (flow.mjs `followRows`), and it stands there.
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
