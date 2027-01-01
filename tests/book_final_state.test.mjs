// Final State's figure plays trial 2 of each task as examples/65_final_state.py runs it: the agent's messages, the
// July folder and the checks met are the example's own, and the phone layout keeps the wide frames, each step's
// rows in the room a phone leaves.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AGENTS, AMOUNTS, CHECKPOINTS } from "../book/learn/film-final-state.mjs";
import { events } from "../book/learn/films.mjs";
import { FINAL_RUN, flowMarkup, flowStages, flowState, flowTimeline } from "../book/learn/flow.mjs";
import { flowRows } from "../book/learn/flow-motion.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { rowsFocus, stageZoom } from "../book/learn/timeline.mjs";
import { plain } from "../book/learn/text.mjs";

const root = new URL("../", import.meta.url);
const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = course.lessons.find((item) => item.id === "final-state");
const frames = flowStages("final-state").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("final-state", s, frame) })));
const atEnd = (name) => frames.filter((state) => state.stage === name).at(-1);
const first = (test) => frames.findIndex(test);
const column = (state, key) => state.things[key].at[0];
const RECEIPTS = { dinner: "dinner-lyon.txt", hotel: "hotel-lyon.txt", taxi: "taxi-lyon.txt", train: "train-paris.txt" };
const over = Object.keys(RECEIPTS).filter((key) => Number(AMOUNTS[RECEIPTS[key]]) > 100);
const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decode = (text) => text.replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity);
const ROW = /data-thing="(\w+)">([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g;
const rows = (layout) => Object.fromEntries([...flowMarkup("final-state", layout && { layout }).matchAll(ROW)]
  .map(([, key, row]) => [key, row]));
const lines = (row) => [...(row.split('class="flow-said-lines">')[1] ?? "").split('<span class="flow-tag">')[0]
  .matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map(([, line]) => decode(line));
// A row's lines joined back as they were before they broke: a line that goes on starts with two spaces.
const unbroken = (row) => lines(row).reduce((all, line) => line.startsWith("  ")
  ? [...all.slice(0, -1), `${all.at(-1)} ${line.trimStart()}`] : [...all, line], []);
const MOVE = ["u1", "c1", "r1", "c2", "r2", "r3", "a1"], OSLO = ["u2", "c3", "r4", "a2"];

// The example runs offline with the standard library; python3 is skipped only where it is missing.
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 60000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

test("the figure's rows are trial 2 of each task as the example runs it: messages, folder and checks", (t) => {
  // The agent that reads the report, trial 2 of each task, as run_eval keeps it; the folder prepare writes; the checks.
  const script = `import importlib, json
from pathlib import Path
from tempfile import TemporaryDirectory
from agent import Agent, file_tools
from agent.ext.evaluation.evals import run_eval
ex = importlib.import_module("examples.65_final_state")
with TemporaryDirectory() as directory:
    folder = Path(directory).resolve()
    july = ex.July(folder)
    bot = Agent(model="offline", tools=[*file_tools(folder), ex.move_tool(folder)], compact_at=None)
    report = run_eval(bot, [ex.MOVE, ex.OSLO], trials=3, fixture=lambda task, trial: ex.agent("reader"),
                      prepare=july.prepare, observe=july.observe, grade=july.grade)
trials = {s.task: s.trials[1] for s in report.tasks}
print(json.dumps({"trials": {task: {"messages": [m for m in t.messages if m["role"] != "system"],
                                    "failed": t.failed_checks, "outcome": t.outcome} for task, t in trials.items()},
                  "start": ex.start(ex.draw(2)), "checks": ex.CHECKS}))`;
  const out = python(["-c", script]);
  if (out === null) return t.skip("python3 is not installed");
  const run = JSON.parse(out);
  // A message is its text, or its calls, each its name and its arguments as the model sent them.
  const said = (message) => message.tool_calls
    ? message.tool_calls.map(({ function: call }) => `${call.name} ${call.arguments}`) : message.content.split("\n");
  const row = rows();
  for (const [task, keys] of [["over-100", MOVE], ["oslo-taxi", OSLO]]) {
    const { messages, failed, outcome } = run.trials[task];
    assert.deepEqual([failed, outcome], [[], "passed"], task);
    assert.deepEqual(messages.map((message) => ({ role: message.role, lines: said(message) })), FINAL_RUN[task], task);
    keys.forEach((key, n) => {
      assert.ok(row[key].includes(`>${messages[n].role}</span>`), `${task} ${key}`);
      assert.deepEqual(unbroken(row[key]), said(messages[n]), `${task} ${key}`);
    });
    assert.deepEqual(FINAL_RUN.checks[task], Object.entries(run.checks[task]), task);
  }
  // The folder's receipts hold trial 2's amounts, each on its file's line "Total: ... EUR"; the report is the file.
  for (const [name, amount] of FINAL_RUN.receipts) {
    assert.ok(run.start[`receipts/${name}`].split("\n").includes(`Total: ${amount} EUR`), name);
    assert.equal(AMOUNTS[name], amount, name);
  }
  assert.deepEqual(run.start["july_report.csv"].trimEnd().split("\n"), FINAL_RUN.report);
  for (const [key, name] of Object.entries(RECEIPTS)) {
    assert.equal(decode(row[key].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim(),
      `${name} Total: ${AMOUNTS[name]} EUR`, key);
  }
  assert.ok(row.report.includes(`july_report.csv</b><span class="flow-tag">${FINAL_RUN.report.length} lines`));
  // Each check as the example says it, by its name, in the tone of a check met.
  const checks = [...FINAL_RUN.checks["over-100"], ...FINAL_RUN.checks["oslo-taxi"]];
  // Each says it is met at its end, so the verdict reads from the rows in view as well as from the tiles, which a
  // phone shows a screen above the last two (R20); trial 2 failed none of them, as the run above says.
  checks.forEach(([name, says], n) => {
    assert.ok(row[`g${n + 1}`].includes(`<span class="flow-source">${name}</span>`), name);
    assert.deepEqual(unbroken(row[`g${n + 1}`]), [says], name);
    assert.ok(row[`g${n + 1}`].endsWith('<span class="flow-tag">met</span></div></div>'), name);
  });
});

test("the evaluation writes the folder, the agent moves only the receipts over 100, the grader reads the state", () => {
  assert.deepEqual(flowStages("final-state").map((stage) => stage.name),
    ["Draw", "Act", "Get", "Check", "Oslo taxi", "Other agents"]);
  assert.deepEqual(over, ["dinner", "hotel"]);
  // The folder is written before the prompt reaches the Loop.
  const written = first((state) => state.things.dinner.show && state.active.includes("write"));
  const asked = first((state) => state.things.u1.show);
  assert.ok(written >= 0 && written < asked);
  // Before the run every receipt is in receipts/; after it, the ones over 100 alone stand in needs-approval/, and
  // they cross as Tools moves them, after the call that names them.
  const start = frames[1], acted = atEnd("Act");
  const receipts = column(start, "dinner");
  for (const key of Object.keys(RECEIPTS)) {
    assert.equal(column(start, key), receipts, key);
    assert.equal(column(acted, key) !== receipts, over.includes(key), key);
  }
  const moving = first((state) => column(state, "dinner") !== receipts);
  assert.ok(frames[moving - 1].things.c2.show && frames[moving].active.includes("move"));
  // The checks come after the getter reads the folder, over the line that carries its state; no check of over-100
  // reads the answer, and the trial passes 4 of 4.
  const got = first((state) => state.stage === "Get" && state.active.includes("files"));
  const checked = first((state) => state.things.g1.show);
  assert.ok(got >= 0 && got < checked && frames[checked].active.includes("state"));
  assert.ok(FINAL_RUN.checks["over-100"].every(([, says]) => !/answer/.test(says)));
  const checks = atEnd("Check");
  for (const key of ["g1", "g2", "g3", "g4"]) assert.ok(checks.things[key].show, key);
  assert.deepEqual([checks.metrics.checks, checks.metrics.result], [["4 of 4", "ok"], ["passed", "ok"]]);
  assert.equal(CHECKPOINTS["over-100"].length, 4);
  assert.deepEqual(FINAL_RUN.checks["over-100"].map(([name]) => name), CHECKPOINTS["over-100"]);
});

test("the infeasible task changes nothing, and passes only with an answer that says so", () => {
  const oslo = atEnd("Oslo taxi");
  const began = frames.find((state) => state.stage === "Oslo taxi" && state.active.includes("write"));
  // The folder is back as trial 2 starts it, and nothing in it moves while the agent works.
  for (const key of Object.keys(RECEIPTS)) {
    assert.equal(column(began, key), column(frames[1], key), key);
    assert.equal(column(oslo, key), column(frames[1], key), key);
  }
  const osloFrames = frames.filter((state) => state.stage === "Oslo taxi");
  assert.ok(!osloFrames.some((state) => state.active.includes("move")));
  assert.ok(osloFrames.every((state) => MOVE.every((key) => !state.things[key].show)));
  assert.ok(oslo.things.g5.show && oslo.things.g6.show && !oslo.things.g1.show);
  assert.deepEqual([oslo.metrics.checks, oslo.metrics.result], [["2 of 2", "ok"], ["passed", "ok"]]);
  assert.deepEqual(CHECKPOINTS["oslo-taxi"], ["unchanged", "answer"]);
  // Its answer reaches the evaluation before the grader reads the folder and the answer.
  const answered = osloFrames.findIndex((state) => state.things.a2.show && state.active.includes("answer"));
  const graded = osloFrames.findIndex((state) => state.things.g6.show);
  assert.ok(answered >= 0 && answered < graded);
  // The null agents leave the folder unchanged and still fail: their answers never say the receipt is missing.
  for (const key of ["nothing", "done"]) {
    assert.deepEqual(AGENTS[key].oslo.missed, ["answer"], key);
    assert.deepEqual(AGENTS[key].oslo.calls, [], key);
    assert.ok(!/oslo/i.test(AGENTS[key].oslo.answer), key);
  }
});

test("the last stage tries the grader on two other agents the example runs: one that does nothing, and the shortcut", (t) => {
  // Trial 2 of oslo-taxi by the agent that does nothing, and of over-100 by the shortcut, as run_eval keeps them, and
  // what the example prints of them.
  const script = `import contextlib, importlib, io, json
from pathlib import Path
from tempfile import TemporaryDirectory
from agent import Agent, file_tools
from agent.ext.evaluation.evals import run_eval
ex = importlib.import_module("examples.65_final_state")
trials = {}
with TemporaryDirectory() as directory:
    folder = Path(directory).resolve()
    july = ex.July(folder)
    for kind, task in [("nothing", ex.OSLO), ("shortcut", ex.MOVE)]:
        bot = Agent(model="offline", tools=[*file_tools(folder), ex.move_tool(folder)], compact_at=None)
        report = run_eval(bot, [task], trials=3, fixture=lambda task, trial, kind=kind: ex.agent(kind),
                          prepare=july.prepare, observe=july.observe, grade=july.grade)
        trial = report.tasks[0].trials[1]
        trials[kind] = {"task": task.id, "messages": [m for m in trial.messages if m["role"] != "system"],
                        "missed": [check.split(":")[0] for check in trial.failed_checks], "outcome": trial.outcome}
out = io.StringIO()
with contextlib.redirect_stdout(out):
    ex.main()
print(json.dumps({"trials": trials, "printed": out.getvalue()}))`;
  const out = python(["-c", script]);
  if (out === null) return t.skip("python3 is not installed");
  const run = JSON.parse(out);
  const said = (message) => ({ role: message.role, lines: message.tool_calls
    ? message.tool_calls.map(({ function: call }) => `${call.name} ${call.arguments}`) : message.content.split("\n") });
  // The one that does nothing answers at once; the shortcut's call and its result are the reader's, then it answers.
  const { nothing, shortcut } = run.trials;
  assert.deepEqual(nothing.messages.map(said),
    [FINAL_RUN["oslo-taxi"][0], { role: "assistant", lines: [FINAL_RUN.others.nothing.answer] }]);
  assert.deepEqual(shortcut.messages.map(said),
    [...FINAL_RUN["over-100"].slice(0, 3), { role: "assistant", lines: [FINAL_RUN.others.shortcut.answer] }]);
  for (const [kind, trial] of Object.entries(run.trials)) {
    assert.deepEqual([trial.task, trial.missed, trial.outcome],
      [FINAL_RUN.others[kind].task, FINAL_RUN.others[kind].missed, "failed"], kind);
  }
  // What the example prints of them: the folder alone would pass the one that does nothing, and the checker refuses
  // the shortcut, which a check of the answer's count passes, for the check it misses.
  assert.match(run.printed, /^Checking only that the folder is unchanged, oslo-taxi would also pass: does nothing,/m);
  assert.match(run.printed, /^ {2}a check of the answer's count passes it on 3 of 3 trials$/m);
  assert.match(run.printed, /^ {2}the checker passes it on 0 of 3: it misses moved$/m);
  // The figure: each answer as run_eval keeps it, then each check of its task, met or, in the danger's tone, missed;
  // the messages the shortcut shares with the reader come back unmarked.
  const row = rows();
  const [idle, short] = frames.filter((state) => state.stage === "Other agents");
  assert.deepEqual(unbroken(row.nA), [FINAL_RUN.others.nothing.answer]);
  assert.deepEqual(unbroken(row.sA), [FINAL_RUN.others.shortcut.answer]);
  const verdicts = (keys, checks) => keys.map((key, n) => {
    assert.ok(row[key].includes(`<span class="flow-source">${checks[n][0]}</span>`), key);
    assert.deepEqual(unbroken(row[key]), [checks[n][1]], key);
    return row[key].match(/<span class="(is-\w+)">/)[1] + " " + row[key].match(/<span class="flow-tag">(\w+)</)[1];
  });
  assert.deepEqual(verdicts(["n1", "n2"], FINAL_RUN.checks["oslo-taxi"]), ["is-ok met", "is-bad missed"]);
  assert.deepEqual(verdicts(["s1", "s2", "s3", "s4"], FINAL_RUN.checks["over-100"]),
    ["is-bad missed", "is-ok met", "is-ok met", "is-ok met"]);
  const panel = ["heads", "report", "noMessages", ...Object.keys(RECEIPTS)];
  const shown = (state) => Object.keys(state.things).filter((key) => state.things[key].show && !panel.includes(key));
  assert.deepEqual(shown(idle), ["u2", "nA", "n1", "n2"]);
  assert.deepEqual(shown(short), ["u1", "c1", "r1", "sA", "s1", "s2", "s3", "s4"]);
  assert.deepEqual(["u1", "c1", "r1"].map((key) => short.things[key].is), ["", "", ""]);
  assert.deepEqual([idle.things.n2.is, short.things.s1.is], ["is-stopped", "is-stopped"]);
  assert.deepEqual([idle.metrics.task, idle.metrics.checks, idle.metrics.result],
    [["oslo-taxi"], ["1 of 2", "bad"], ["failed", "bad"]]);
  assert.deepEqual([short.metrics.task, short.metrics.checks, short.metrics.result],
    [["over-100"], ["3 of 4", "bad"], ["failed", "bad"]]);
  // No receipt moves: the folder stands as prepare writes it, the receipts over 100 still in receipts/.
  for (const key of Object.keys(RECEIPTS)) assert.equal(column(short, key), column(frames[1], key), key);
  // These runs happened, in the example; no step of them is tagged as one that did not.
  assert.ok(frames.every((state) => !state.tag));
});

// How tall a phone's row stands (tools-walkthrough.css): a message or a check 14 and 18 a line, and a message 20 more
// for its role over its lines; a receipt 44, the report 34, the folders' names 24, and the line a trial's messages show
// before the first, a line of 13px text, 24 at most.
const heightOf = (row) => {
  // A phone's row: a check that says it is met stands two lines tall at least, its tag under its name.
  if (row.includes("flow-said-lines")) {
    const count = row.includes('class="flow-tag"') ? Math.max(lines(row).length, 2) : lines(row).length;
    return 14 + 18 * count + (row.includes("is-over") ? 20 : 0);
  }
  if (row.includes("is-empty")) return 24;
  if (row.includes("is-report")) return 34;
  if (row.includes("is-file")) return 44;
  if (row.includes("flow-final-heads")) return 24;
  throw new Error(`no height for ${row.slice(0, 80)}`);
};

test("on a phone the figure keeps its frames, its panels under the overview, and each step's rows in view", () => {
  const css = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");
  assert.match(css,
    /\.flow\[data-flow="final-state"\]\[data-layout="phone"\] \.flow-stage \{\n {2}--row-width: 292px;/);
  const html = flowMarkup("final-state", { layout: "phone" });
  const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/)
    .slice(1).map(Number);
  const zoom = stageZoom(299, width, true);
  assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${width}`);
  const placed = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  const boxes = [...html.matchAll(placed)]
    .map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
  // The folder's panel, then the trial's, its messages over its checks, under the overview, 312 wide; the stage ends
  // with the last.
  const panels = boxes.filter(({ id }) => /Panel$/.test(id));
  assert.deepEqual(panels.map(({ id }) => id), ["folderPanel", "messagesPanel"]);
  const low = Math.max(...boxes.filter((box) => !panels.includes(box)).map(({ box: [, y, , h] }) => y + h));
  panels.forEach(({ box: [x, y, w] }, n) => {
    assert.deepEqual([x, w], [12, 312]);
    assert.ok(y > low && (n === 0 || y > panels[n - 1].box[1]));
  });
  assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height);
  // A row holds what it holds on a desktop; a message's lines hold 34 characters under its role, and a check's 26
  // beside its name, as they hold 65 beside a role there, or 63 beside a check's name, but for a path in quotes that
  // cannot break, which takes 35. A check stands beside its name, so the checks stand close to the folder.
  assert.match(css, new RegExp(String.raw`\.flow\[data-flow="final-state"\]\[data-layout="phone"\] `
    + String.raw`\.flow-line\.is-wire \.flow-source \{ flex-basis: 72px; \}`));
  const [desk, small] = [rows(), rows("phone")];
  assert.deepEqual(Object.keys(small), Object.keys(desk));
  const heights = {};
  for (const [key, row] of Object.entries(small)) {
    assert.deepEqual(unbroken(row), unbroken(desk[key]), key);
    const room = row.includes("player-chip") ? 34 : 26;
    assert.equal(row.includes("is-over"), row.includes("player-chip"), key);
    for (const line of lines(row))
      assert.ok(line.length <= room || /^ {2}"[^ ]+"\}?$/.test(line) && line.length <= 35, `${key}: ${line}`);
    for (const line of lines(desk[key]))
      assert.ok(line.length <= (desk[key].includes("player-chip") ? 65 : 63), `${key}: ${line}`);
    heights[key] = heightOf(row);
  }
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
  const plan = flowTimeline("final-state");
  const at = (to, layout) => {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    return flowState("final-state", stage, to - plan.offsets[stage], { layout });
  };
  for (let to = 0; to <= plan.end; to++) {
    const [wide, after] = [at(to), at(to, "phone")];
    const frame = ({ caption, hide, off, active, about, metrics }) => [caption, hide, off, active, about, metrics];
    assert.deepEqual(frame(after), frame(wide), `${to}`);
    for (const [key, thing] of Object.entries(after.things)) {
      assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${to} ${key}`);
      // A row is 292 wide, a receipt 144.
      const [x, y] = thing.at, half = small[key].includes('is-file"') ? 72 : 146;
      if (thing.show) assert.ok(x - half >= 0 && x + half <= width && y <= height, `${to} ${key}`);
    }
    if (to === 0) continue;
    // What a step marks stands in the room the held foot leaves (rowsFocus), at 360x780 and at 390x844: the receipts
    // as they move, july_report.csv as Tools reads it, and each message and check as it arrives.
    const before = at(to - 1, "phone");
    const span = flowRows(before, after, { boxes, lanes }, heights);
    const look = (state, key) =>
      JSON.stringify([state.things[key].show, state.things[key].is, state.active.includes(key)]);
    const marked = Object.keys(after.things).filter((key) => after.things[key].show
      && look(before, key) !== look(after, key)
      && (after.things[key].is || after.active.includes(key) || after.about.includes(key)));
    for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
      for (const top of [-1600, -1200, -800, -400, 0, 150, 300, 450]) {
        const screen = ([a, b]) => [top + a * scale, top + b * scale];
        const by = span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
          adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks),
          brings: span.brings && span.brings.map(screen),
          shown: span.shown && span.shown.map(screen) }, { above: 56, below });
        for (const key of marked) {
          const [, y] = after.things[key].at;
          const [lowEdge, high] = screen([y - heights[key] / 2, y + heights[key] / 2]).map((edge) => edge - (by ?? 0));
          assert.ok(lowEdge >= 56 - 1 && high <= below + 1, `${to} ${key} from ${top}: ${lowEdge}–${high}`);
        }
        // As Tools moves the receipts between july/'s folders, july/ stands over them, and with it the line that moves
        // them and the folders' names.
        if (to === 5) {
          assert.deepEqual(after.about, ["july"]);
          const [, y, , h] = boxes.find(({ id }) => id === "july").box;
          const [lowEdge, high] = screen([y, y + h]).map((edge) => edge - (by ?? 0));
          assert.ok(lowEdge >= 56 - 1 && high <= below + 1, `${to} july from ${top}: ${lowEdge}–${high}`);
        }
        // As the evaluation writes the folder afresh for oslo-taxi, the two receipts go back under the folders' names
        // with the evaluation in view, from wherever the reader stood: the step before brought the page up from the
        // last check of over-100 to the messages' top, so no step goes the whole way at once.
        if (after.caption === "Before it runs, the evaluation writes the same July folder afresh.") {
          const [, y] = boxes.find(({ id }) => id === "evaluation").box, [, heads] = after.things.heads.at;
          const [lowEdge, high] = screen([y, heads + heights.heads / 2]).map((edge) => edge - (by ?? 0));
          assert.ok(lowEdge >= 56 - 1 && high <= below + 1, `${to} evaluation from ${top}: ${lowEdge}–${high}`);
        }
      }
    }
  }
});

test("every frame says one sentence of 72 characters at most, and the figure stands on the page", () => {
  assert.ok(frames.length >= 9 && frames.length <= 18, `${frames.length}`);
  for (const { caption } of frames) assert.ok(/^[A-Za-z`].*[.”]$/.test(caption) && plain(caption).length <= 72, caption);
  // No frame says what the one before it said.
  frames.slice(1).forEach((state, n) => assert.notEqual(state.caption, frames[n].caption));
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["flow", "comparison"]);
  // The footer says why an agent that does nothing still meets 62% of a trial's checks on average, the mean the
  // example takes of each trial's share: 3 of 4 on over-100, 1 of 2 on oslo-taxi. A share of all 18 checks would be 67%.
  const table = lesson.resources.find((block) => block.kind === "comparison");
  assert.equal(table.footer[0], "Checks met");
  assert.match(table.footer[1],
    /^Doing nothing still meets 62% of a trial’s checks on average: 3 of 4 on over-100, .* and 1 of 2 on oslo-taxi,/);
  assert.match(readFileSync(new URL("../examples/65_final_state.py", import.meta.url), "utf8"),
    /met = \[1 - len\(trial\.failed_checks\) \/ len\(CHECKS\[task\]\) for task, trial in trials\]/);
  assert.equal(`${Math.floor((3 * 3 / 4 + 3 * 1 / 2) / 6 * 100)}%`, AGENTS.nothing.score.met);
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
  assert.match(row("Binary or partial?"), /a null agent here meets 62% of a trial’s checks on average/);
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
  // Three of four checks on each over-100 trial and both on each oslo-taxi trial: a mean share of 88%.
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
