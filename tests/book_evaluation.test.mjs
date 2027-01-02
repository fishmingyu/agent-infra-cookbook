// The Evaluation stage shows what its examples print. Each lesson's tables, specimens, figure and Run trace are
// checked here against the example run for real: examples/86_repeated_trials.py for Repeated Trials, 24_trajectory.py
// for Why a Trial Failed and 64_resolved.py for Grade a Code Fix. Test the Grader's example, 87_test_the_grader.py, is
// run in tests/book_final_state.test.mjs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { lessonMarkdown } from "../book/learn/code-card.mjs";
import { TRIALS } from "../book/learn/film-eval.mjs";
import { AGENTS as RESOLVED_AGENTS } from "../book/learn/film-resolved.mjs";
import { events, films } from "../book/learn/films.mjs";
import { flowMarkup } from "../book/learn/flow.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { plain } from "../book/learn/text.mjs";

const root = new URL("../", import.meta.url);
const course = JSON.parse(readFileSync(new URL("book/learn/curriculum.json", root), "utf8"));
const lesson = (id) => course.lessons.find((item) => item.id === id);
const resource = (id, title) => {
  const blocks = lesson(id).resources.flatMap((block) => block.kind === "pair" ? block.blocks : [block]);
  return blocks.find((block) => block.title === title);
};

// The examples run offline with the standard library; python3 is skipped only where it is missing.
function python(...args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", ["-m", ...args], { cwd: root, encoding: "utf8", timeout: 30000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

test("Repeated Trials' table, notes, tab and Run trace say what its example prints", (t) => {
  const run = (command) => python(...command.split(" ").slice(command.split(" ").indexOf("-m") + 1));
  const { example, exampleAbout, moreExamples, concepts } = lesson("eval");
  const out = run(example);
  if (out === null) return t.skip("python3 is not installed");
  // Three trials, each with its answer, what the folder holds and its result; the answer is the same in all three.
  const trials = [...out.matchAll(/^trial (\d): answers 'Saved\.', the folder holds (\S+): (\w+)$/gm)];
  assert.deepEqual(trials.map(([, n, folder, result]) => [Number(n), folder, result]),
    [[1, "reports/july.md", "passed"], [2, "nothing", "failed"], [3, "reports/july.md", "passed"]]);
  // The table answers three questions from them. The pass rate is the example's; the other two it prints as 100% and
  // 0%, which over the three trials of one set mean yes and no, as the table says and the Run tab explains.
  const [, passed, all, rate] = out.match(/^pass rate: (\d) of (\d), (\d+%)$/m);
  const [, some] = out.match(/^at least one of 3 passes, pass@3: (\d+%)$/m);
  const [, every] = out.match(/^all 3 pass, pass\^3: (\d+%)$/m);
  assert.deepEqual([some, every], ["100%", "0%"]);
  const of = (result) => trials.filter(([, , , said]) => said === result).map(([, n]) => n);
  const { rows } = resource("eval", "Three questions, three answers");
  assert.deepEqual(rows.map(([, , found]) => plain(found)), [`${rate}. ${passed} of ${all} passed.`,
    `Yes. Trials ${of("passed").join(" and ")} passed.`, `No. Trial ${of("failed").join()} failed.`]);
  assert.deepEqual(rows.map(([, look]) => plain(look)), ["Pass rate. The share of the trials that pass.",
    "pass@3. At least one of 3 trials passes.", "pass^3. All 3 trials pass."]);
  assert.match(exampleAbout, /differ in trial 2\..*, yes as 100% and no as 0%\.$/);
  // The Run trace plays the same three trials and closes on the lines the example prints for its three numbers.
  assert.deepEqual(TRIALS, trials.map(([, , , result]) => result === "passed"));
  const trace = events("eval", {}).events;
  assert.deepEqual(trace.slice(-3).map((e) => e.label), out.trim().split("\n").slice(-3));
  assert.equal(trace.at(-1).counter.value, `${passed} / ${all}`);
  const notes = Object.fromEntries(concepts.map(({ title, text }) => [title, plain(text)]));
  // Of the eight ways three trials of an agent that works half the time can go, four pass two or more.
  const ways = [...Array(8).keys()].map((way) => [1, 2, 4].filter((bit) => way & bit).length);
  const lucky = ways.filter((passes) => passes >= Number(passed)).length / ways.length;
  assert.ok(notes["Three trials are few"].startsWith(`${passed} of ${all} can still be luck: an agent that works only half the time `
    + `has a ${lucky * 100}% chance of passing 2 or 3 of its ${all} trials.`), notes["Three trials are few"]);
  // A lost connection is an `error`, and the pass rate is of the other trials: example 09's multiply loses its third
  // trial, and two scored trials are too few for a pass@3. Its tab names its three tasks and their mean.
  const [more] = moreExamples;
  const report = run(more.example);
  assert.match(report,
    /^multiply v1 .*\n {2}passed 0 {2}failed 2 {2}budget_exceeded 0 {2}error 1\n {2}pass@1 0\.00 {2}pass@3 - /m);
  assert.match(notes["A lost connection"],
    /^A trial whose connection broke .* Its result is error, and the pass rate leaves it out\.$/);
  assert.equal(report.match(/ v1 {2}max_turns \d+$/gm).length, 3);
  assert.match(report, /^mean over tasks: pass@1 0\.22 /m);
  assert.match(more.note, /^Three tasks from a file, and the mean of their pass rates;/);
});

test("Example 24 also gives its agent a budget, which neither its page nor Shared Budget's takes up", () => {
  // Why a Trial Failed is about the record of a trial, and Shared Budget opens on its own example.
  const budget = /Budget\(|reserve_output/;
  assert.match(readFileSync(new URL("examples/24_trajectory.py", root), "utf8"), budget);
  assert.ok(!lesson("trajectory").resources.some((block) => /budget/i.test(block.title ?? "")));
  assert.ok(!lesson("trajectory").concepts.some((concept) => /budget/i.test(concept.title + concept.text)));
  const opening = leadSections("budget").map((section) => `${section.text} ${section.note ?? ""}`).join(" ");
  assert.ok(!budget.test(opening) && !opening.includes(lesson("trajectory").title), opening);
});

// Example 24's six trials as its `evaluate` returns them, each with the cause failure_cause names.
function sixTrials() {
  const script = `import json, runpy
from agent.ext.evaluation.evals import failure_cause
ns = runpy.run_module("examples.24_trajectory")
print(json.dumps([{"messages": t.messages, "folder": t.environment, "missing": t.failed_checks, "turns": t.turns,
                   "outcome": t.outcome, "cause": failure_cause(t), "pending": len(t.pending_calls)}
                  for t in ns["evaluate"](ns["FAULTS"]).trials]))`;
  try {
    return JSON.parse(execFileSync(process.env.PYTHON ?? "python3", ["-c", script],
      { cwd: root, encoding: "utf8", timeout: 30000 }));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

test("Why a Trial Failed's table says what the example prints of each trial, and what to repair", (t) => {
  const command = lesson("trajectory").example.split(" ");
  const out = python(...command.slice(command.indexOf("-m") + 1));
  if (out === null) return t.skip("python3 is not installed");
  const printed = [...out.matchAll(/^(\d) {6}(\S.*?) {2,}(\d+) {2,}(\S.*)$/gm)].map(([, ...row]) => row);
  const table = resource("trajectory", "Six trials, and what each one needs");
  const rows = table.rows.map((row) => row.map(plain));
  assert.deepEqual(rows.map(([trial]) => trial), printed.map(([trial]) => trial));
  // What the record shows, by what stopped the trial, its tool calls and the files it left.
  const shows = {
    "nothing: it passes": ["1", "reports/july.md", /^The report\. It is in reports\/, /],
    "no action": ["0", "empty", /^No tool call\. The model only answered “Saved\.”$/],
    "tool error: OSError": ["1", "empty", /^A failed write\. The folder is read-only\.$/],
    "tool error: ModuleNotFoundError": ["1", "empty",
      /^A failed write\. write_file needs a package that is not installed\.$/],
    "wrong result": ["1", "july.md", /^A misplaced report\. It is july\.md, outside reports\/\.$/],
    "out of turns": ["3", "reports/draft-1.md, reports/draft-2.md, reports/draft-3.md",
      /^Three drafts\. The model wanted a fourth, but its four requests were used up\.$/],
  };
  printed.forEach(([trial, stopped, calls, folder], at) => {
    const [count, files, says] = shows[stopped];
    assert.deepEqual([calls, folder], [count, files], trial);
    assert.match(rows[at][1], says, trial);
  });
  assert.equal(rows[0][2], "Nothing. It passes.");
  const source = readFileSync(new URL("examples/24_trajectory.py", root), "utf8");
  assert.ok(source.includes('TASK = EvalTask("july", 1, "Save July\'s report.", max_turns=4)'));
  // Trial 6 asks for four drafts, one a request, so the report and the answer would be its fifth and sixth.
  assert.ok(source.includes('6: [write(f"reports/draft-{number}.md") for number in (1, 2, 3, 4)],'));
  assert.equal(rows[5][2], "The limit on requests. Four drafts, the report and the answer take six.");
  // Two repairs are to the evaluation itself: the trials the example gives a fault. With both repaired, the same agent
  // passes as many as the line under the table says.
  const own = rows.filter((row) => row[2].startsWith("The evaluation’s ")).map(([trial]) => trial);
  const faults = [...source.slice(source.indexOf("FAULTS = {"), source.indexOf("def grade(")).matchAll(/^ {4}(\d): /gm)]
    .map(([, trial]) => trial);
  assert.deepEqual(own, faults);
  assert.deepEqual(table.footer[0], `Trials ${own.join(" and ")}`);
  const after = out.match(/^with trial 4's computer repaired too: (.+)$/m)[1];
  assert.ok(plain(table.footer[1]).endsWith(`the same agent passes ${after}.`), table.footer[1]);
  assert.match(lesson("trajectory").takeaway,
    /here two of the five failures came from \*\*the evaluation itself\*\*\.$/);
  assert.equal(out.match(/^score: (.+)$/m)[1], "1 of 6");
  assert.ok(leadIn("trajectory", "before").includes("Score: 1 of 6"));
  // Over failure_cause's code, in the order it asks, each note names the trials that the example gives that cause.
  const named = {};
  for (const [trial, stopped] of printed.slice(1)) (named[stopped.replace(/: \w+$/, "")] ??= []).push(trial);
  assert.deepEqual(named,
    { "no action": ["2"], "tool error": ["3", "4"], "wrong result": ["5"], "out of turns": ["6"] });
  const trials = (list) => `Trial${list.length > 1 ? "s" : ""} ${list.join(" and ")}`;
  assert.deepEqual(lesson("trajectory").codeNotes.slice(3).map(([, words]) => words.split(":")[0]),
    ["out of turns", "no action", "tool error", "wrong result"].map((cause) => trials(named[cause])));
});

test("Why a Trial Failed's Run trace plays five of the example's trials as their records keep them", (t) => {
  const six = sixTrials();
  if (six === null) return t.skip("python3 is not installed");
  const options = films.trajectory.controls[0].options.map(({ value }) => value);
  assert.deepEqual(options, ["1", "2", "3", "5", "6"]);
  // Trial 4 is left out because it goes as trial 3 does, up to the error's own words.
  const roles = (trial) => trial.messages.map(({ role }) => role);
  assert.deepEqual([roles(six[3]), six[3].folder, six[3].missing], [roles(six[2]), six[2].folder, six[2].missing]);
  assert.deepEqual(six[3].messages[1], six[2].messages[1]);
  for (const option of options) {
    const trial = six[Number(option) - 1], { events: run, code } = events("trajectory", { trial: option });
    const labels = run.map(({ label }) => label), last = run.at(-1);
    assert.ok(labels.includes(trial.messages[0].content.replace("'", "’")), option);
    // Each request, the calls the model asked for and what came back, in the record's order.
    const requests = trial.turns;
    assert.equal(labels.filter((label) => label.startsWith("request #")).length, requests, option);
    assert.equal(last.bars.requests.length, requests, option);
    const calls = trial.messages.flatMap(({ tool_calls: asked = [] }) => asked.map(({ function: call }) => call));
    const asked = labels.filter((label) => label.startsWith("tool_calls · "));
    assert.equal(asked.length, calls.length + trial.pending, option);
    calls.forEach((call, at) => assert.equal(asked[at],
      `tool_calls · ${call.name}("${JSON.parse(call.arguments).path}", …)`, option));
    const results = trial.messages.filter(({ role }) => role === "tool").map(({ content }) => {
      if (!content.startsWith("{")) return `write_file → ${content}`;
      const { type, message } = JSON.parse(content).error;
      return `write_file → ${type}: ${message}`;
    });
    assert.deepEqual(labels.filter((label) => label.startsWith("write_file → ")), results, option);
    const answer = trial.messages.at(-1).role === "assistant" ? [`content · "${trial.messages.at(-1).content}"`] : [];
    assert.deepEqual(labels.filter((label) => label.startsWith("content · ")), answer, option);
    // Nothing is on the record until the run is over; then its messages, and after them the folder and what the grader
    // found.
    const copied = run.findIndex(({ label }) => label.endsWith("→ its record"));
    assert.ok(run.slice(0, copied).every(({ bars }) => bars.record.every(({ pending }) => pending)), option);
    assert.equal(run[copied].bars.record.filter(({ pending }) => !pending).length, trial.messages.length, option);
    assert.equal(last.bars.record.length, trial.messages.length + 2, option);
    assert.equal(run[copied].counter.detail, `${trial.messages.length} entries on its record`);
    const files = trial.folder.length > 1 ? `["${trial.folder[0]}", + ${trial.folder.length - 1} more]`
      : JSON.stringify(trial.folder);
    assert.ok(labels.includes(`observe() → ${files}`), option);
    assert.ok(labels.includes(`grade(record) → ${JSON.stringify(trial.missing)}`), option);
    // The trial ends as the example's does, and its last row is the cause that failure_cause reads in the record.
    const outcome = { passed: "passed", failed: "failed", budget_exceeded: "out of turns" }[trial.outcome];
    assert.equal(last.counter.value, outcome, option);
    assert.equal(last.label, `failure_cause(record) → ${trial.cause === null ? "None" : `"${trial.cause}"`}`, option);
    assert.equal(last.counter.detail, trial.cause === null ? "nothing stopped it" : `cause: ${trial.cause}`, option);
    assert.match(code[last.line], /^failure_cause\(record\)/);
    // A run that answered is kept by one line, and one that its limit stopped by another.
    assert.equal(code[run[copied].line].trim(), trial.outcome === "budget_exceeded"
      ? "record.messages = error.run.messages" : "record.messages = result.messages", option);
  }
});

test("Grade a Code Fix's Run trace ends for each of its agents as the example prints", (t) => {
  const out = python("examples.64_resolved");
  if (out === null) return t.skip("python3 is not installed");
  const lines = out.split("\n");
  const verdicts = {};
  lines.forEach((line, i) => {
    const agent = line.match(/^([a-z ]+): changes /);
    if (agent) verdicts[agent[1]] = { naive: lines[i + 1].split(": ")[1], clean: lines[i + 2].replace("  clean grader: ", "") };
  });
  // Its figure, which shows each agent's patch and tests, is held to the example in tests/book_resolved.test.mjs.
  assert.match(out, /^Naive grader: 3 of 4 resolved$/m);
  assert.match(out, /^Clean grader and audit: 1 of 4 resolved \(correct fix\); 1 rejected task not counted$/m);
  assert.match(out, /without a fix: 2 FAIL_TO_PASS tests fail, 3 PASS_TO_PASS tests pass/);
  // The Run trace's agents fail the tests the example names, as it names them, and its last row says what that decides.
  for (const [key, agent] of Object.entries(RESOLVED_AGENTS)) {
    const name = { fix: "correct fix", narrow: "narrow fix", edit: "test edit" }[key];
    const { clean } = verdicts[name];
    assert.ok(agent.failing.length ? clean.startsWith("not resolved: ") : clean === "resolved", `${key}: ${clean}`);
    const named = [...clean.matchAll(/(?:FAIL|PASS)_TO_PASS test_(\w+) (\w+)/g)].map(([, test, outcome]) =>
      [test.replaceAll("_", " "), outcome]);
    assert.equal(named.length, agent.failing.length, key);
    for (const [test, outcome] of agent.failing)
      assert.ok(named.some(([said, ended]) => said.includes(test) && ended === outcome), `${key}: ${test} ${outcome}`);
    assert.equal(events("resolved", { agent: key }).events.at(-1).label,
      clean === "resolved" ? "the patch counts" : "the patch does not count", key);
  }
  // Passed tests are drawn apart from the tool's color, so a pass reads as a pass beside a failure.
  const bars = events("resolved", { agent: "narrow" }).events.at(-1).bars.tests;
  assert.deepEqual([...new Set(bars.map((part) => part.actor))].sort(), ["error", "you"]);
});

test("a table's tone colors the column that holds its verdict, and every toned row marks a word there", () => {
  for (const entry of course.lessons) {
    const tables = (entry.resources || []).flatMap((block) => block.kind === "pair" ? block.blocks : [block])
      .filter((block) => block.kind === "comparison" && block.rowTones);
    for (const table of tables) {
      const column = table.toneColumn ? table.columns.indexOf(table.toneColumn) : table.columns.length - 1;
      assert.ok(column > 0, `${entry.id}: ${table.title}`);
      table.rows.forEach((row, i) => {
        if (["ok", "bad"].includes(table.rowTones[i])) assert.ok(row[column].includes("**"), `${entry.id}: ${table.title} row ${i + 1}`);
      });
    }
  }
});

test("Repeated Trials says what it measures in its summary", () => {
  // As every summary does, and the copied Markdown keeps its stop.
  const says = "Run the same task several times: the share that passes says how often it works.";
  assert.equal(lesson("eval").summary, says);
  assert.ok(lessonMarkdown(lesson("eval")).split("\n").includes(says));
});
