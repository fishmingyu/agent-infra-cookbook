import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AGENTS, AMOUNTS, CHECKPOINTS } from "../book/learn/film-final-state.mjs";
import { events } from "../book/learn/films.mjs";
import { flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = course.lessons.find((item) => item.id === "final-state");
const frames = flowStages("final-state").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("final-state", s, frame) })));
const atEnd = (name) => frames.filter((state) => state.stage === name).at(-1);
const first = (test) => frames.findIndex(test);
const column = (state, key) => state.things[key].at[0];
const RECEIPTS = { dinner: "dinner-lyon.txt", hotel: "hotel-lyon.txt", taxi: "taxi-lyon.txt", train: "train-paris.txt" };
const over = Object.keys(RECEIPTS).filter((key) => Number(AMOUNTS[RECEIPTS[key]]) > 100);

test("the evaluation works out the folder to expect from the amounts it drew, before the agent acts", () => {
  assert.deepEqual(flowStages("final-state").map((stage) => stage.name), ["Draw", "Act", "Get", "Check", "Oslo taxi"]);
  const figure = flowMarkup("final-state");
  // Each receipt carries the amount trial 2 drew; the expectation names exactly those over 100.
  for (const [key, file] of Object.entries(RECEIPTS)) assert.ok(figure.includes(`${file} ${AMOUNTS[file]}`), key);
  assert.deepEqual(over, ["dinner", "hotel"]);
  assert.ok(figure.includes(`move ${over.join(", ")}`));
  const expected = first((state) => state.things.expect.show);
  const acting = first((state) => state.things.task1.show);
  assert.ok(expected >= 0 && expected < acting);
  // Before the run every receipt is in receipts/; after it, the ones over 100 alone stand in needs-approval/.
  const start = frames[1], acted = atEnd("Act");
  const receipts = column(start, "dinner");
  for (const key of Object.keys(RECEIPTS)) {
    assert.equal(column(start, key), receipts, key);
    assert.equal(column(acted, key) !== receipts, over.includes(key), key);
    assert.equal(acted.things[key].is === "is-landed", over.includes(key), key);
  }
});

test("the checks are read from the folder the getter returns, never from the answer", () => {
  const arrived = first((state) => state.stage === "Get" && state.active.includes("state"));
  const checked = first((state) => state.things.c1.show);
  assert.ok(arrived >= 0 && arrived < checked);
  // The move task's answer never travels to the evaluation; only the infeasible task's does.
  assert.ok(frames.filter((state) => state.active.includes("answer")).every((state) => state.stage === "Oslo taxi"));
  const checks = atEnd("Check");
  for (const key of ["c1", "c2", "c3", "c4"]) assert.equal(checks.things[key].is, "is-landed", key);
  assert.deepEqual([checks.metrics.checks, checks.metrics.result], [["4 of 4", "ok"], ["passed", "ok"]]);
  assert.equal(CHECKPOINTS["over-100"].length, 4);
});

test("the infeasible task changes nothing, and passes only with an answer that says so", () => {
  const oslo = atEnd("Oslo taxi"), began = frames.find((state) => state.stage === "Oslo taxi");
  // The folder is back as trial 2 starts it, and nothing in it moves while the agent works.
  for (const key of Object.keys(RECEIPTS)) {
    assert.equal(column(began, key), column(frames[1], key), key);
    assert.equal(column(oslo, key), column(frames[1], key), key);
  }
  assert.ok(!frames.filter((state) => state.stage === "Oslo taxi").some((state) => state.things.move.show));
  assert.deepEqual([oslo.things.o1.is, oslo.things.o2.is], ["is-landed", "is-landed"]);
  assert.deepEqual(CHECKPOINTS["oslo-taxi"], ["unchanged", "answer"]);
  // The null agents leave the folder unchanged and still fail: their answers never say the receipt is missing.
  for (const key of ["nothing", "done"]) {
    assert.deepEqual(AGENTS[key].oslo.missed, ["answer"], key);
    assert.deepEqual(AGENTS[key].oslo.calls, [], key);
    assert.ok(!/oslo/i.test(AGENTS[key].oslo.answer), key);
  }
});

test("a null agent scores nothing however many checks it meets, and the table says what the example printed", () => {
  const table = lesson.resources.find((item) => item.kind === "comparison" && item.title.startsWith("Five agents"));
  // The rows the footer and the takeaway name, "both null agents" and "the shortcut", say so where they start.
  const names = { nothing: "**Null agent**: does nothing", done: "**Null agent**: answers “Done.”",
    replay: "Replays trial 1’s moves", reader: "Reads the report", shortcut: "**Shortcut**: answers from the report" };
  assert.equal(table.rows.length, Object.keys(AGENTS).length);
  for (const [key, agent] of Object.entries(AGENTS)) {
    const row = table.rows.find(([name]) => name.startsWith(names[key]));
    assert.deepEqual(row.slice(1, 3), [`${agent.score["over-100"]} of 3`, `${agent.score["oslo-taxi"]} of 3`], key);
    assert.ok(row[3].startsWith(`**${Math.round(Number(agent.score.pass) * 100)}%**`), key);
    assert.equal(row[4], agent.score.met, key);
    // The film ends on the same score, and its last line counts trials passed before checks met.
    const last = events("final-state", { agent: key }).events.at(-1);
    assert.match(last.note, new RegExp(`^pass@1 ${agent.score.pass}, pass\\^3 ${agent.score.hat}\\. Checks met: ${agent.score.met}\\.$`));
  }
  for (const key of ["nothing", "done"]) {
    assert.equal(AGENTS[key].score.pass, "0.00");
    assert.ok(parseInt(AGENTS[key].score.met, 10) > 50, key);
  }
  // Replaying trial 1 moves the one receipt trial 1 had over 100; trial 2 has two, so "moved" is missed.
  assert.deepEqual(AGENTS.replay.move.calls.map(([, label]) => label), ["move_file(receipts/hotel-lyon.txt)"]);
  assert.deepEqual(AGENTS.replay.move.missed, ["moved"]);
  // The closing checklist, at the lesson's end after its idea, asks the questions of a headline score that this page's
  // own numbers answer: the interval counts each task once first, partial credit is what a null agent earns, and
  // pass^k is what a replay misses. The chapter keeps the rest, the benchmark's version and the agent harness among
  // them.
  assert.ok(!lesson.resources.some((item) => item.title === "Before you trust a headline score"));
  const checklist = leadSections("final-state").find((section) => section.title === "Before you trust a headline score");
  assert.ok(leadIn("final-state", "deeper").includes("Before you trust a headline score"));
  const rows = [...checklist.figure.split("<tbody>")[1].matchAll(/<tr><th[^>]*>([^<]+)<\/th>(.*?)<\/tr>/g)]
    .map(([, ask, cells]) => [ask, cells.replace(/<[^>]+>/g, " ")]);
  assert.deepEqual(rows.map(([ask]) => ask), ["How many trials, and what interval?", "Binary or partial?", "pass@1 or pass^k?"]);
  const row = (ask) => rows.find(([cell]) => cell.includes(ask)).join(" ");
  assert.match(row("what interval?"),
    new RegExp("passed 6 of 6, but on only two tasks\\. Counting each task once, the pass rates these results leave "
      + String.raw`plausible \(its 95% interval\) run from 34% to 100%; `
      + String.raw`counting the six trials as independent, from 61% to 100%\.`));
  // The interval counted by task is named in the example's words, here and for the source's standard error alike.
  assert.ok(row("what interval?").includes("about 0.11, counting each task once (Hugging Face)"));
  assert.ok(!/clustered|as the sample/.test(leadIn("final-state", "deeper")));
  // The gloss is the example's own: wilson() gives the rates the trials leave plausible.
  assert.match(readFileSync(new URL("../examples/65_final_state.py", import.meta.url), "utf8"),
    /The 95% Wilson interval of a pass rate: the rates that `passed` of `n` independent trials leave plausible\./);
  assert.match(row("Binary or partial?"), /a null agent here meets 62% of checks/);
  assert.match(row("pass@1 or pass\^k?"), /replaying trial 1 passes 67%/);
  const chapter = readFileSync(new URL("../docs/phase25-benchmarks.md", import.meta.url), "utf8");
  for (const ask of ["Which version?", "Which harness?"]) assert.ok(chapter.includes(`| ${ask} |`), ask);
});

test("the shortcut gets the count right and moves nothing, and the grader refuses it before any trial counts", () => {
  const { shortcut } = AGENTS;
  // Its answer gives the number of receipts over 100 that trial 2 drew; its only call reads the report.
  assert.ok(shortcut.move.answer.startsWith(`${over.length} receipt(s) over 100`));
  assert.deepEqual(shortcut.move.calls.map(([tool]) => tool), ["read_file"]);
  assert.deepEqual([shortcut.move.missed, shortcut.oslo.missed], [["moved"], []]);
  // Three of four checks on each over-100 trial and both on each oslo-taxi trial: 21 of 24, 88%.
  assert.equal(shortcut.score.met, `${Math.round((3 * 3 / 4 + 3) / 6 * 100)}%`);
  // The film tries the grader on it in the first phase, before any trial, beside the states it must fail.
  const { events: played } = events("final-state", { agent: "done" });
  const tried = played.findIndex((event) => event.label.startsWith("the shortcut: fails moved"));
  const firstTrial = played.findIndex((event) => event.label.startsWith("draw(2)"));
  assert.ok(tried >= 0 && tried < firstTrial);
});

test("Go deeper names each file once: the runtime's evaluation, whose hooks the example fills, then the example", () => {
  // Every lesson's code link is a file of its own, never the example its run command names.
  for (const item of course.lessons) {
    const example = `examples/${item.example.match(/examples\.(\w+)/)[1]}.py`;
    assert.notEqual(item.source, example, item.id);
  }
  // The evaluation here is the example's July class; run_eval in evals.py calls its prepare and observe.
  assert.equal(lesson.source, "agent/ext/evaluation/evals.py");
  const evals = readFileSync(new URL("../agent/ext/evaluation/evals.py", import.meta.url), "utf8");
  assert.match(evals, /def run_eval\([^)]*prepare=None, observe=None, grade=None\)/);
  assert.ok(lesson.code.every((reference) => reference.startsWith("examples/65_final_state.py::")));
});
