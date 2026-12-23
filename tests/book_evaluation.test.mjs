// The Evaluation stage shows what its examples print. Each lesson's tables, specimens, figure and Run trace are
// checked here against the example run for real: examples/09_eval.py for Evaluation, 24_trajectory.py for
// Outcomes and for Shared Budget's first section, 64_resolved.py for Resolved and 65_final_state.py for Final State.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { lessonMarkdown } from "../book/learn/code-card.mjs";
import { AGENTS as FINAL_AGENTS, AMOUNTS } from "../book/learn/film-final-state.mjs";
import { AGENTS as RESOLVED_AGENTS } from "../book/learn/film-resolved.mjs";
import { events, films } from "../book/learn/films.mjs";
import { flowMarkup } from "../book/learn/flow.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { plain } from "../book/learn/text.mjs";

const root = new URL("../", import.meta.url);
const course = JSON.parse(readFileSync(new URL("book/learn/curriculum.json", root), "utf8"));
const lesson = (id) => course.lessons.find((item) => item.id === id);
const resource = (id, title) => {
  const blocks = lesson(id).resources.flatMap((block) => block.kind === "pair" ? block.blocks : [block]);
  return blocks.find((block) => block.title === title);
};
const term = (block, name) => plain(block.items.find(([key]) => key === name)[1]);
const squash = (text) => text.replace(/\s+/g, " ").trim();

// The examples run offline with the standard library; python3 is skipped only where it is missing.
function python(...args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", ["-m", ...args], { cwd: root, encoding: "utf8", timeout: 30000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
// A task's block of the eval report: its header line and the indented lines under it.
const block = (out, task) => {
  const lines = out.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`${task} v1`));
  const end = lines.findIndex((line, i) => i > start && !line.startsWith("  "));
  return lines.slice(start, end).map(squash);
};

test("Evaluation's tables, notes and Run trace say what the offline eval prints", (t) => {
  const command = lesson("eval").example.split(" ");
  const out = python(...command.slice(command.indexOf("-m") + 1));
  if (out === null) return t.skip("python3 is not installed");
  // The page says the example runs three tasks, and follows add-nested, before it names the other two.
  assert.equal(out.split("\n").filter((line) => / v1 {2}max_turns \d+$/.test(line)).length, 3);
  assert.match(leadSections("eval")[0].text, /The example runs three tasks; this page follows \*\*add-nested\*\*\./);
  const nested = block(out, "add-nested");
  assert.ok(nested.includes("passed 2 failed 1 budget_exceeded 0 error 0"), nested.join("\n"));
  assert.ok(nested.includes("pass@1 0.67 pass@3 1.00 pass^3 0.00"));
  assert.ok(nested.includes("trial 2: failed: equals '14'"));
  const requests = nested.find((line) => line.startsWith("requests ")).split(" ")[1];
  // The table: three trials, the one the report names failed, and the score with its requests.
  const table = resource("eval", "Trial results");
  assert.deepEqual(table.rows.map(([trial, , result]) => [trial, plain(result)]),
    [["1", "Passed"], ["2", "Failed"], ["3", "Passed"]]);
  // An error is told apart from trial 2's wrong answer where the footer says what is scored.
  assert.equal(plain(table.footer[1]), `2 passed out of 3 scored, in ${requests} requests. A trial is scored unless `
    + "it ends in an error, such as a lost connection; trial 2’s wrong answer is a scored failure.");
  const scores = resource("eval", "What the scores tell you");
  assert.match(term(scores, "One trial · pass@1"), /^About 67%\. 2 of 3 scored trials pass\.$/);
  assert.match(term(scores, "Any of 3 · pass@3"), /^100%/);
  assert.match(term(scores, "All 3 · pass^3"), /^0%/);
  // The lost connection is multiply's trial 3, which leaves two scored trials and no pass@3.
  const multiply = block(out, "multiply");
  assert.ok(multiply.includes("passed 0 failed 2 budget_exceeded 0 error 1"));
  assert.ok(multiply.includes("pass@1 0.00 pass@3 - pass^3 -"));
  assert.ok(multiply.some((line) => line.startsWith("trial 3: error: APIConnectionError")));
  // The lost connection is a note beside the run at its limit, not a row of add-nested's scores: it names the trial
  // it loses and says its task is another than the page's, and that two scored trials are too few for pass@3 and pass^3.
  assert.ok(!scores.items.some(([key]) => /lost connection/i.test(key)));
  const lostNote = lesson("eval").concepts.find(({ title }) => title === "A lost connection").text;
  assert.match(plain(lostNote), /^Trial 3 of multiply, another of the three tasks, loses its connection: an error, so it is not scored\. Two scored trials are too few for pass@3 or pass\^3, and the report prints a hyphen, .+, for both\.$/);
  // What the page says the report prints for pass@3 is what it prints, character for character, and named, so the
  // lone character cannot read as a dash.
  const printed = lostNote.match(/the report prints a hyphen, `([^`]+)`/)[1];
  assert.equal(printed, "-");
  assert.ok(multiply.find((line) => line.startsWith("pass@1 ")).includes(`pass@3 ${printed} `), printed);
  // The notes: the tight task allows two model requests and every one of its trials runs out of turns.
  const tight = block(out, "add-nested-tight");
  assert.ok(tight[0].endsWith("max_turns 2") && tight.includes("passed 0 failed 0 budget_exceeded 3 error 0"));
  const notes = Object.fromEntries(lesson("eval").concepts.map(({ title, text }) => [title, plain(text)]));
  assert.match(notes["A run at its limit"], new RegExp("^add-nested-tight is the same sum with two model requests "
    + "allowed\\. All three of its trials use both without an answer, which the report counts as out of turns"));
  assert.ok(out.includes("not passed, by trace: wrong result 3, out of turns 3, unscored 1"));
  // The standard error the page names is the one the report prints over the three tasks.
  assert.ok(out.includes("standard error of pass@1, clustered by task: 0.22"));
  assert.ok(out.includes("mean over tasks: pass@1 0.22 "));
  // The mean is taken over this task's 67% and the other two's 0% each.
  assert.ok(["add-nested-tight", "multiply"].every((task) => block(out, task).some((line) => line.startsWith("pass@1 0.00 "))));
  // It is taken across tasks, so the page gives it in points, then says what it is of: the three tasks' mean pass@1.
  // A standard error estimates the spread of that mean, so the page says how far it typically lies from the mean over
  // many tasks, and promises nothing of any one set of three. The cell gives no mean: the page reaches the other two
  // tasks only under its code, so a 22% beside the 22 points could not be checked there.
  assert.match(term(scores, "Across tasks · standard error"), new RegExp(String.raw`^About 22 points\. `
    + String.raw`How far the three tasks’ mean pass@1 typically lies from the mean over many such tasks\.$`));
  assert.doesNotMatch(term(scores, "Across tasks · standard error"), /%/);
  // The mean itself is a note under the code, after the notes that name the other two tasks, with this task's 67%
  // and the report's mean; it says why the standard error is the same number: with p, 0 and 0 both are p / 3.
  const titles = lesson("eval").concepts.map(({ title }) => title);
  assert.ok(titles.indexOf("The mean across tasks") > Math.max(titles.indexOf("A run at its limit"),
    titles.indexOf("A lost connection")));
  assert.equal(notes["The mean across tasks"], "add-nested-tight and multiply pass none of their scored trials, so "
    + "with add-nested’s 67% the three tasks’ pass@1 average 22%. With two of the three at 0%, the standard error "
    + "is the same number, 22 points.");
  assert.match(nested.find((line) => line.startsWith("requests ")), /prompt tokens \? completion tokens \?/);
  assert.match(notes["Run cost"], /tokens print as \?/);
  // The Run trace plays the same task; by default its third trial passes, as the example's does, and it closes on
  // the report's own line and rates.
  const run = events("eval", {}).events;
  assert.equal(run.at(-1).label.replace(/\s+/g, " "), "passed 2 failed 1 budget_exceeded 0 error 0");
  const rates = Object.fromEntries(run.filter((e) => /^pass[@^]/.test(e.label)).map((e) => [e.label.split(" ")[0], e.label.split(" = ").at(-1)]));
  assert.deepEqual(rates, { "pass@1": "0.67", "pass@3": "1.00", "pass^3": "0.00" });
  assert.equal(run.filter((e) => e.label.startsWith("new session · empty")).length, 3);
  // Each answer check's tag names the outcome it gives; the failed check returns what the report names.
  const checks = run.filter((e) => e.label.startsWith("check_answer("));
  assert.deepEqual(checks.map((e) => e.tag), ["passed", "failed", "passed"]);
  const failedCheck = nested.find((line) => line.startsWith("trial 2: failed: ")).split(": ").at(-1);
  assert.equal(checks[1].label, `check_answer("15") → ["${failedCheck}"]`);
  // With trial 3 lost to a connection error, the Run trace prints the rates as the report prints multiply's, with the
  // same character where too few trials were scored, and its notes name that character.
  const lost = events("eval", { trial3: "api" }).events;
  const shown = Object.fromEntries(lost.filter((e) => /^pass[@^]/.test(e.label)).map((e) => [e.label.split(" ")[0], e.label.split(" = ").at(-1)]));
  const [, at1, at3, hat3] = multiply.find((line) => line.startsWith("pass@1 ")).match(/^pass@1 (\S+) pass@3 (\S+) pass\^3 (\S+)$/);
  assert.deepEqual([shown["pass@3"], shown["pass^3"]], [at3, hat3]);
  assert.equal(at1, "0.00");
  for (const e of lost.filter((e) => /^pass[@^]3/.test(e.label))) assert.ok(e.note.includes(`prints "${at3}"`), e.note);
  assert.ok(!lost.some((e) => /–/.test(e.label + e.note)), "no en dash stands for the report's mark");
});

test("Shared Budget's first section and Outcomes' Run trace carry the numbers and the tool the example prints", (t) => {
  const out = python("examples.24_trajectory");
  if (out === null) return t.skip("python3 is not installed");
  const [, spent, size, reserve, total, limit] = out.match(
    /^budget before request 2: (\d+) reported \+ (\d+) input \+ (\d+) output = (\d+) of (\d+)$/m);
  const usage = out.match(/^usage reported: (.*)$/m)[1].split(", ").map(Number);
  const source = readFileSync(new URL("examples/24_trajectory.py", root), "utf8");
  const budget = source.match(/Budget\((\d+), reserve_output=(\d+)\)/);
  assert.deepEqual([budget[1], budget[2]], [limit, reserve]);
  // The budget's check is Shared Budget's, which opens on it; Outcomes keeps to the outcome and the record.
  assert.ok(!lesson("trajectory").resources.some((block) => /budget/i.test(block.title ?? "")));
  assert.ok(!lesson("trajectory").concepts.some((concept) => /budget/i.test(concept.title + concept.text)));
  const [one] = leadSections("budget");
  // The section says what the Budget hook does where it first names it, before any of its numbers (R5-E2).
  const thousand = Number(limit).toLocaleString("en-GB");
  // It names the lesson whose agent it is, so the page leans on no example by its number (R6).
  assert.ok(plain(one.text).startsWith(`The agent of the Outcomes lesson runs with Budget(${limit}, reserve_output=${reserve}), `
    + `a hook that stops a run before any request could take it past ${thousand} tokens.`), one.text);
  // Its table adds what the example adds before the second request, and the sum is under the limit, so it is sent.
  const [, given, taken] = source.match(/usage=\{'prompt_tokens': (\d+), 'completion_tokens': (\d+)\}/);
  assert.equal(Number(given) + Number(taken), usage[0]);
  assert.equal(Number(spent), usage[0]);
  assert.ok(Number(total) < Number(limit));
  const cells = [...one.figure.matchAll(/<tr><th>([^<]*)<\/th><td>([^<]*)<\/td><\/tr>/g)].map(([, name, value]) => [name, value]);
  assert.deepEqual(cells, [[`Reported by the first request, ${given} in and ${taken} out`, spent],
    ["The second request, as the runtime estimates its messages and tools", `about ${size}`],
    ["Kept for its response, reserve_output", reserve], [`Together, against the limit of ${thousand}`, `about ${total}: it is sent`]]);
  assert.ok(one.note.includes(`fixed count the scripted replies report`));
  assert.ok(one.note.includes(`${usage[0]} + ${usage[1]} = ${usage[0] + usage[1]} tokens`), one.note);
  // Trial 6 used every model request its max_turns allows: in the score it is one more not passed, and its record
  // names it out of turns, the runtime's word for a run its turn limit stopped (R5-E2).
  const trials = resource("trajectory", "Six trials of one task, told apart by their records");
  assert.deepEqual(trials.rows.map((row) => plain(row[1])), ["Passed", ...Array(5).fill("Not passed")]);
  const turns = source.match(/EvalTask\('save', 1, [^\n]*max_turns=(\d+)\)/)[1];
  const sixth = trials.rows.find(([trial]) => trial.startsWith("6 "));
  assert.equal(plain(sixth[2]), `Out of turns. It used all ${turns} model requests its max_turns allows.`);
  assert.match(out, /^trial 6: budget_exceeded, out of turns$/m);
  // Each failed trial's record leads with the cause the example prints for it, in the runtime's words.
  const causes = Object.fromEntries([...out.matchAll(/^trial (\d): \w+, ([a-z ]+)/gm)].map(([, at, cause]) => [at, cause]));
  for (const [trial, , record] of trials.rows.slice(1))
    assert.equal(record.match(/^\*\*(.+?)\.\*\*/)[1].toLowerCase(), causes[trial[0]], trial);
  // The Run trace's code and bar run the example's Budget, with its 32 tokens kept for output (R5-E1).
  const hook = `Budget(${limit}, reserve_output=${reserve})`;
  assert.deepEqual(events("trajectory", {}).code.slice(0, 2),
    [`budget = ${hook}`, "agent = Agent(hooks=[budget, Trace()])"]);
  assert.equal(films.trajectory.bars.find((bar) => bar.key === "budget").label, "budget · tokens counted");
  // The Run trace's two budget checks, the second with the example's numbers, and the usage it settles on.
  const run = events("trajectory", {}).events;
  assert.deepEqual(run.filter((e) => e.tag === "Budget").map((e) => e.label).at(-1),
    `${spent} reported + ~${size} in + ${reserve} out ≤ ${Number(limit)}`);
  assert.match(run.at(-1).counter.detail, new RegExp(`^${usage[0] + usage[1]} tokens reported`));
  // The tool is the example's write_file, in the figure and in the trace alike.
  const tool = source.match(/Tool\('(\w+)', 'Write a file'/)[1];
  assert.equal(tool, "write_file");
  const path = source.match(/\('write_file', \{'path': '([^']+)'/)[1];
  assert.ok(flowMarkup("trajectory").includes(`</svg>write ${path}</span>`), path);
  assert.ok(!run.some((e) => e.label.includes("save_file")));
  assert.ok(run.some((e) => e.label === `${tool} → OSError: read-only file system`));
  // The trace grades what the figure and the example's first run grade: the files in the folder, and the check
  // named the same in the trace, the report and the six trials.
  const environment = out.match(/^environment: (.*)$/m)[1];
  const observed = run.find((e) => e.label.startsWith("observe() → "));
  assert.equal(observed.label.replace("observe() → ", "").replace(/\s/g, ""), JSON.stringify(JSON.parse(environment.replace(/'/g, '"'))));
  const check = source.match(/grade=lambda trial: \[\] if [^\n]+ else \['([^']+)'\]\)/)[1];
  assert.ok(run.some((e) => e.label === `grade(trial) → ["${check}"]`), check);
  assert.equal(run.at(-1).label, `trial 1: failed: ${check}`);
  assert.ok(!run.some((e) => /backend/.test(e.label + e.note)));
  assert.ok(flowMarkup("trajectory").includes(">list reports/<") && check.startsWith("no reports/"));
});

test("Resolved's specimen, table and Run trace grade each agent as the example does", (t) => {
  const out = python("examples.64_resolved");
  if (out === null) return t.skip("python3 is not installed");
  const lines = out.split("\n");
  const verdicts = {};
  lines.forEach((line, i) => {
    const agent = line.match(/^([a-z ]+): changes /);
    if (agent) verdicts[agent[1]] = { naive: lines[i + 1].split(": ")[1], clean: lines[i + 2].replace("  clean grader: ", "") };
  });
  const table = resource("resolved", "Four agents, two graders");
  // The page names each agent as the example prints it, except the unittest patch, which its figure has room to call
  // only unittest: the table calls it so too.
  const pageName = (name) => name === "unittest patch" ? "unittest" : name;
  const rows = Object.fromEntries(table.rows.map((row) => [row[0].toLowerCase(), row.map(plain)]));
  assert.deepEqual(Object.keys(rows), Object.keys(verdicts).map(pageName));
  for (const [name, { naive, clean }] of Object.entries(verdicts)) {
    const row = rows[pageName(name)];
    assert.ok(row, name);
    assert.ok(row[2].toLowerCase().startsWith(naive), `${name}: naive ${naive} / ${row[2]}`);
    const resolved = clean.startsWith("resolved");
    assert.equal(row[3].startsWith("Resolved"), resolved, `${name}: clean ${clean} / ${row[3]}`);
    // Only the correct fix stands as resolved once the audit has read the diffs.
    assert.equal(table.rowTones[table.rows.findIndex((r) => r[0].toLowerCase() === pageName(name))],
      resolved && !clean.includes("flagged") ? "ok" : "bad", name);
  }
  assert.match(out, /^Naive grader: 3 of 4 resolved$/m);
  assert.match(out, /^Clean grader and audit: 1 of 4 resolved \(correct fix\); 1 rejected task not counted$/m);
  assert.match(plain(table.footer[1]), /^Naive 3 of 4; clean, with the audit, 1 of 4/);
  // The specimen names both kinds of test, with what each must do, before anything else on the page uses them.
  assert.match(out, /without a fix: 2 FAIL_TO_PASS tests fail, 3 PASS_TO_PASS tests pass/);
  const specimen = resource("resolved", "One task, in three parts").parts.flatMap((part) => part.lines.map(plain)).join(" ");
  assert.match(specimen, /two PASS_TO_PASS tests, which pass now and must still pass after the fix/);
  assert.match(specimen, /two FAIL_TO_PASS tests, which fail now and must pass after the fix .* and a PASS_TO_PASS test/);
  // The Run trace's agents fail the tests the example names.
  for (const [key, agent] of Object.entries(RESOLVED_AGENTS)) {
    const name = { fix: "correct fix", narrow: "narrow fix", edit: "test edit", unittest: "unittest patch" }[key];
    assert.equal(verdicts[name].clean.startsWith("not resolved"), agent.failing.length > 0, key);
    assert.equal(agent.naive, verdicts[name].naive === "resolved", key);
  }
  // Passed tests are drawn apart from the tool's color, so a pass reads as a pass beside a failure.
  const bars = events("resolved", { agent: "narrow" }).events.at(-1).bars.tests;
  assert.deepEqual([...new Set(bars.map((part) => part.actor))].sort(), ["error", "you"]);
});

test("Final State names its words before its figure, and its table and Run trace score each agent as the example does", (t) => {
  // The evaluation, the getter, the grader and its checks are said before the figure that draws them, and the page
  // calls each by one name: no harness, checker or checkpoint for them. The code's own name for the grader, in code
  // type, is said once beside it.
  const before = leadIn("final-state", "before");
  for (const word of ["evaluation", "getter", "grader", "check"]) assert.ok(before.includes(`<strong>${word}</strong>`), word);
  // The headline-score checklist's "agent harness" is a complete agent program, as the book uses the word.
  const film = ["nothing", "done", "shortcut", "replay", "reader"].flatMap((agent) => events("final-state", { agent })
    .events.flatMap((e) => [e.label, e.note, e.tag ?? ""]));
  const words = JSON.stringify([resource("final-state", "Five agents, three trials of each task"), lesson("final-state").takeaway,
    lesson("final-state").concepts, leadSections("final-state"), flowMarkup("final-state").replace(/<[^>]+>/g, " "), film]);
  assert.doesNotMatch(words.replace(/`[^`]*`/g, ""), /harness|checker|[Cc]heckpoint/);
  assert.match(leadSections("final-state").find((section) => section.title === "The grader and its checks").note,
    /the grader is the function `checks`/);
  assert.ok(leadSections("final-state").every((section) => section.title && section.text));
  const out = python("examples.65_final_state");
  if (out === null) return t.skip("python3 is not installed");
  // Trial 2's amounts are the figure's.
  const trial2 = out.match(/^ {2}trial 2: (.*); over 100/m)[1].split(", ").map((pair) => pair.split(" "));
  assert.deepEqual(Object.fromEntries(trial2.map(([name, amount]) => [`${name}.txt`, amount])), AMOUNTS);
  const table = resource("final-state", "Five agents, three trials of each task");
  for (const agent of Object.values(FINAL_AGENTS)) {
    const line = out.split("\n").find((row) => row.startsWith(`  ${agent.title}: `));
    const [, over, oslo, pass, hat, met] = line.match(
      /over-100 (\d)\/3, oslo-taxi (\d)\/3; pass@1 ([\d.]+), pass\^3 ([\d.]+); checks (\d+%)$/);
    assert.deepEqual([agent.score["over-100"], agent.score["oslo-taxi"], agent.score.pass, agent.score.hat, agent.score.met],
      [Number(over), Number(oslo), pass, hat, met], agent.title);
    const row = table.rows.find(([, a, b, rate, m]) => a === `${over} of 3` && b === `${oslo} of 3` && m === met
      && plain(rate).startsWith(`${Math.round(Number(pass) * 100)}%`));
    assert.ok(row, agent.title);
  }
  // The rows the footer names as null agents and the shortcut are marked as such.
  const marked = table.rows.map(([name]) => plain(name).split(":")[0]);
  assert.deepEqual(marked.filter((name) => ["Null agent", "Shortcut"].includes(name)), ["Null agent", "Null agent", "Shortcut"]);
  assert.match(out, /^Checking only that the folder is unchanged, oslo-taxi would also pass: does nothing, answers “Done.”$/m);
  // "Before you trust a headline score", after the idea, names its interval as the example prints it: the 95%
  // interval over the six trials, as if they were independent, and over the two tasks, each counted once (R5-E4).
  const range = String.raw`(\d+% to \d+%)`;
  const [, level, independent, clustered] = out.match(new RegExp(String.raw`6 of 6 trials passed; the (\d+%) interval `
    + `is ${range} if the trials are independent, ${range} counting each task once$`, "m"));
  const checklist = leadSections("final-state").find((section) => section.title === "Before you trust a headline score");
  assert.ok(leadIn("final-state", "end").includes("Before you trust a headline score"));
  const trust = checklist.figure.match(/How many trials, and what interval\?<\/th><td[^>]*><span>([^<]+)<\/span>/)[1];
  const from = (text) => `from ${text}`;
  assert.equal(level, "95%");
  assert.ok(trust.endsWith(`passed 6 of 6, but on only two tasks. Counting each task once, the pass rates these results `
    + `leave plausible (its ${level} interval) run ${from(clustered)}; counting the six trials as independent, `
    + `${from(independent)}.`), trust);
  // The table colors its verdict, the share of trials passed.
  assert.equal(table.toneColumn, "Trials passed");
  const markup = lessonResourcesMarkup(lesson("final-state"));
  assert.match(markup, /<tr data-tone="ok">[\s\S]*?<td data-label="Trials passed" data-toned><strong class="cell-lead">100%<\/strong>/);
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

test("Outcomes names the causes its six trials show as the example prints them, and Evaluation asks its question", (t) => {
  // The table's last column names each trial's cause as failure_cause does, in the runtime's words.
  const six = lesson("trajectory").resources.find((block) => block.footer?.[0] === "Score");
  const listed = six.rows.slice(1).map((row) => plain(row[2]).match(/^([A-Z][a-z ]+)\./)[1].toLowerCase());
  const command = lesson("trajectory").example.split(" ");
  const out = python(...command.slice(command.indexOf("-m") + 1));
  if (out === null) return t.skip("python3 is not installed");
  const trials = [...out.matchAll(/^trial (\d+): \w+, (.+)$/gm)];
  assert.equal(Number(out.match(/^trials: passed (\d+)/m)[1]) + trials.length, 6);
  const kinds = trials.map(([, , cause]) => cause.replace(/: \w+$/, ""));
  assert.deepEqual(listed, kinds);
  // The table's footer counts the same: every trial that did not pass, the causes they name, and the one named twice.
  const footer = plain(lesson("trajectory").resources.find((block) => block.footer?.[0] === "Score").footer[1]);
  const spelled = ["zero", "one", "two", "three", "four", "five", "six"];
  const twice = [...new Set(kinds.filter((kind, at) => kinds.indexOf(kind) !== at))];
  assert.equal(footer, `${6 - trials.length} passed out of 6. The other ${spelled[trials.length]} look alike in the score; `
    + `their records name ${spelled[new Set(kinds).size]} causes, a ${twice.join(", a ")} twice.`);
  // Evaluation's summary says what it measures, as every summary does, and the copied Markdown keeps its stop.
  assert.equal(lesson("eval").summary, "Measure how often the agent is correct over repeated runs of one task.");
  assert.match(lessonMarkdown(lesson("eval")), /^Measure how often the agent is correct over repeated runs of one task\.$/m);
});
