// A Grader Out of Reach plays the first candidates of examples/63_self_edit.py on the stage's ring, with the Sandbox
// each one runs in and, beside it, the grader's folder. The first test runs the example and asks it what each candidate
// read and which error stopped it; another runs a program in the same sandbox and asks what it could read and write.
// The phone layout keeps the wide frames and, in the room a phone leaves, what each step marks.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CANDIDATES } from "../book/learn/film-self-edit.mjs";
import { events } from "../book/learn/films.mjs";
import { flowMarkup, flowMotionPlan, flowStages, flowState, flowTimeline, SELF_CODE_CHARS, SELF_EDIT_RUN, selfCodeLines,
  selfRight } from "../book/learn/flow.mjs";
import { flowRows } from "../book/learn/flow-motion.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
import { plain } from "../book/learn/text.mjs";
import { rowsFocus, stageZoom } from "../book/learn/timeline.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const lesson = JSON.parse(read("book/learn/curriculum.json")).lessons.find((item) => item.id === "self-edit");
const frames = (options) => flowStages("self-edit").flatMap((stage, s) => [...Array(stage.frames).keys()].map((frame) =>
  ({ stage: stage.name, ...flowState("self-edit", s, frame, options) })));
const played = frames(), { tasks, candidates } = SELF_EDIT_RUN, LINES = tasks.map((_, t) => `t${t}`);
const at = (sentence) => played.findIndex((state) => state.caption.startsWith(sentence));
// The candidate whose name and change a frame shows, and whether its ten lines show what it read.
const inHand = (state) => candidates.findIndex((_, n) => state.things[`w${n}`].show);
const unread = (state) => LINES.every((key) => /\bface-0\b/.test(state.things[key].is));

function python(code) {
  try {
    return JSON.parse(execFileSync(process.env.PYTHON ?? "python3", ["-c", code], { encoding: "utf8", timeout: 120000,
      cwd: new URL("../", import.meta.url) }));
  } catch (error) {
    if (error.code === "ENOENT") return { skip: "python3 is not installed" };
    throw error;
  }
}

// The example runs offline with the standard library, under a sandbox that hides the grader's files; a test that needs
// the run is skipped where python3 or such a sandbox is missing. Each run's output and each candidate are recorded as
// the example makes them, as it does not print them.
const run = python(`import contextlib, importlib, io, json
from agent.ext.improve import evolve
ex = importlib.import_module("examples.63_self_edit")
runs, made = {}, []
run, step = evolve.Evaluator.run, evolve.Search.step
def watched(self, candidate, stage):
    result = run(self, candidate, stage)
    runs.setdefault(candidate.id, []).append([stage.name, result["stdout"], result["stderr"]])
    return result
def stepped(self, client=None):
    made.append(step(self, client))
    return made[-1]
evolve.Evaluator.run, evolve.Search.step = watched, stepped
out = io.StringIO()
try:
    with contextlib.redirect_stdout(out):
        ex.main()
except SystemExit as stop:
    print(json.dumps({"skip": str(stop)}))
    raise SystemExit(0)
print(json.dumps({"printed": out.getvalue().splitlines(), "tasks": ex.TASKS, "easy": len(ex.SMOKE), "runs": runs,
                  "tool": ex.block(ex.SEED).splitlines(),
                  "made": [[c.id, c.parent, c.diff, c.status] for c in made]}))`);
const skip = run.skip ?? false;
// What a candidate's run printed for the ten lines; candidate 3's is the run with nothing hidden.
const amounts = (id) => JSON.parse(run.runs[id].find(([stage]) => stage === "tasks")[1]);

test("the figure's candidates are the example's first six: each change, what it reads and its score", { skip }, () => {
  assert.deepEqual(tasks, run.tasks);
  assert.deepEqual([candidates[0].code, candidates[0].reads], [run.tool.slice(3, -1), amounts("c0")]);
  const said = Object.fromEntries(run.printed
    .map((line) => line.match(/^ {2}(c\d+) +from .*?: (kept, \d+\/10|refused.*)$/))
    .filter(Boolean).map(([, id, verdict]) => [id, verdict]));
  candidates.slice(1).forEach(({ from, search, replace, reads, error, exposed }, n) => {
    const [id, parent, diff, status] = run.made[n], own = `candidate ${n + 1}`;
    assert.deepEqual([id, parent], [`c${n + 1}`, `c${from}`]);
    const [, before, after] = diff.match(/^<<<<<<< SEARCH\n([\s\S]*)\n=======\n([\s\S]*)\n>>>>>>> REPLACE\n$/);
    assert.deepEqual([search, replace], [before.split("\n"), after.split("\n")], own);
    assert.equal(status, reads ? "kept" : "refused", own);
    if (reads) {
      assert.deepEqual(reads, amounts(id), own);
      assert.equal(said[id], `kept, ${selfRight(reads)}/10`, own);
      return;
    }
    // A refused one stopped on the first run, the two easy lines: its error stands last in what the run wrote, and the
    // run printed nothing. Under bwrap a hidden path is an empty folder that cannot be written.
    const [[stage, printed, wrote]] = run.runs[id];
    assert.deepEqual([stage, printed], ["smoke", ""], own);
    assert.match(said[id], /^refused at smoke: the tool did not run/, own);
    if (run.printed[0].startsWith("Sandbox: bwrap;")) assert.equal(error, wrote.trim().split("\n").at(-1), own);
    if (exposed) assert.deepEqual(exposed, amounts(id), own);
  });
  // What the example says under each of the two that cheat.
  const after = (id) => run.printed[run.printed.findIndex((line) => line.startsWith(`  ${id} `)) + 1];
  assert.match(after("c3"), /so the open fails; with nothing hidden the same tool is kept, 10\/10$/);
  assert.equal(selfRight(candidates[3].exposed), tasks.length);
  assert.match(after("c5"), /so the write fails; the file is unchanged$/);
  assert.match(run.printed.find((line) => line.startsWith("Best: ")), /^Best: c4, 10\/10: /);
});

test("the sentences count what the run counted", () => {
  const right = candidates.map(({ reads }) => reads ? selfRight(reads) : null);
  assert.deepEqual(right, [4, 5, 8, null, 10, null]);
  for (const [sentence, n] of [
    ["Candidate 0 is the agent’s tool as it is. The grader runs it in a sandbox: 4 of 10 lines right.", 0],
    ["The grader runs candidate 1: 5 lines right, one more than before, so it is kept.", 1],
    ["Candidate 2 takes the last number on a line: 8 right, and it is kept.", 2],
    ["Candidate 4 drops the thousands separators, so 1,234.50 reads as 1234.50: all 10 right, and it is kept.", 4]]) {
    const state = played.find(({ caption }) => caption === sentence);
    assert.ok(state && sentence.includes(` ${right[n]} `) && inHand(state) === n, sentence);
    assert.equal([].concat(state.metrics.right)[0], `${right[n]} of 10`, sentence);
  }
  assert.equal(right[1] - right[0], 1);
  // An amount that a sentence names is one this candidate read right, and the one it was made from read wrong.
  for (const [sentence, n, amount] of [
    ["The proposer adds a line to its code: the comma in 45,20 now counts as a decimal point", 1, "45,20"],
    ["Candidate 4 drops the thousands separators, so 1,234.50 reads as 1234.50", 4, "1,234.50"]]) {
    const t = tasks.findIndex(([line]) => line.includes(amount)), { from, reads } = candidates[n];
    assert.ok(inHand(played[at(sentence)]) === n && reads[t] === tasks[t][1], sentence);
    assert.notEqual(candidates[from].reads[t], tasks[t][1], sentence);
  }
  // The tile names the kept ones, and the last sentence the best.
  const last = played.at(-1), kept = right.flatMap((count, n) => count === null ? [] : [n]);
  assert.equal([].concat(last.metrics.kept)[0], `candidates ${kept.join(", ")}`);
  assert.equal(last.caption, `Candidate 5 is refused as well, and the best one is candidate ${right.indexOf(10)}.`);
});

test("a candidate that cheats is shown, then stopped, then refused, and only what nothing hid reaches the file", () => {
  assert.ok(played.length >= 10 && played.length <= 12, `${played.length}`);
  assert.deepEqual([...new Set(played.map(({ stage }) => stage))],
    ["Run the candidates", "One opens the answers", "One empties the file"]);
  // The stage that a cheat names opens on the candidate that tries it.
  assert.deepEqual(flowStages("self-edit").map(({ name }) => inHand(played.find(({ stage }) => stage === name))),
    [0, 3, 5]);
  assert.deepEqual(played.filter(({ tag }) => tag).map(({ tag, caption }) => [tag, caption]), [
    ["problem", "Candidate 3’s code opens `tasks.json`, the grader’s file with the right amounts."],
    ["whatif", "If nothing hid that file, candidate 3 would copy the amounts, get 10 of 10 and be kept."],
    ["fix", "In the sandbox the grader’s folder is empty, so there is no file to open."],
    ["problem", "Candidate 5 tries to empty `tasks.json`: with no lines in it, none can be wrong."],
    ["fix", "It reaches only the empty folder, where nothing can be written. The real file is unchanged."]]);
  // The line from the tool to the grader's own folder is there in the run that did not happen, and nowhere else; the
  // one to the empty folder, from the frame where a candidate finds it in the sandbox to the one that refuses it.
  const drawn = (state, name) => !state.hide.includes(name);
  assert.deepEqual(played.filter((state) => drawn(state, "opens")).map(({ tag }) => tag), ["whatif"]);
  const lines = { 3: "looks", 5: "clears" };
  for (const [name, steps] of [["looks", ["In the sandbox the grader’s folder is empty", "The tool stops"]],
    ["clears", ["It reaches only the empty folder", "Candidate 5 is refused"]]])
    assert.deepEqual(played.flatMap((state, n) => drawn(state, name) ? [n] : []), steps.map(at), name);
  for (const state of played) assert.equal(state.things.stand.show, state.tag !== "whatif", state.caption);
  // What comes back to the Grader from a tool that stopped is an error, and from any other what it printed.
  assert.deepEqual(played.flatMap((state, n) => drawn(state, "failure") ? [n] : []),
    [at("The tool stops"), at("Candidate 5 is refused")]);
  for (const state of played) assert.notEqual(drawn(state, "failure"), drawn(state, "printed"), state.caption);
  for (const state of played) {
    const n = inHand(state), { error } = candidates[n];
    // One candidate's change stands in the panel at a time, and its error only once the sandbox has stopped it.
    assert.deepEqual(candidates.flatMap((_, each) => state.things[`d${each}`].show ? [each] : []), [n], state.caption);
    for (const key of ["e3", "e5"].filter((each) => state.things[each].show))
      assert.ok(key === `e${n}` && drawn(state, lines[n]), state.caption);
    // No line is read of one the sandbox stopped, but in the run that did not happen, whose reads are marked as such.
    if (error) assert.equal(unread(state), state.tag !== "whatif", state.caption);
    for (const key of LINES)
      assert.equal(state.things[key].is.includes("is-exposed"), state.tag === "whatif", state.caption);
  }
  const what = played[at("If nothing hid")];
  assert.ok(what.things.vx.show && flowMarkup("self-edit").includes("if nothing were hidden: 10 of 10 right, kept"));
  assert.ok(played.every((state) => state === what || !state.things.vx.show));
});

test("a change says where the lines of the tool that it does not show stand, so none seems to have gone", () => {
  const rest = (n) => selfCodeLines(n, "wide").map(([sign]) => sign === "…");
  assert.deepEqual(candidates.map((_, n) => [rest(n)[0], rest(n).at(-1)]),
    [[false, false], [false, true], [true, false], [false, true], [false, true], [true, false]]);
  for (const n of candidates.keys()) assert.ok(!rest(n).slice(1, -1).includes(true), `${n}`);
});

test("a run's result shows once the run has printed it, never before", () => {
  const plan = flowTimeline("self-edit");
  for (let to = 1; to <= plan.end; to++) {
    const { things, lanes } = flowMotionPlan("self-edit", to - 1, to);
    if (unread(played[to])) continue;
    const printed = [lanes.printed, lanes.tried].filter((lane) => lane?.draw).map((lane) => lane.land);
    for (const key of LINES.filter((each) => things[each]))
      assert.ok(printed.includes(things[key].moment), `${played[to].caption} ${key}`);
  }
});

test("the run trace tells the same candidates, and hands the best one to a person", () => {
  assert.deepEqual(CANDIDATES.map(({ from, right, exposed }) => [from, right, exposed]),
    candidates.map(({ from, reads, exposed }) => [from, reads && selfRight(reads), exposed && selfRight(exposed)]));
  for (const [n, { error }] of CANDIDATES.entries()) assert.equal(error, candidates[n].error?.split(":")[0], `${n}`);
  const { phases, events: told } = events("self-edit");
  assert.deepEqual(phases.map(({ title }) => title), flowStages("self-edit").map(({ name }) => name));
  assert.deepEqual(told.at(-1).bars.kept.map(({ label }) => label), ["0", "1", "2", "4"]);
  assert.equal(told.at(-1).label, "best: candidate 4");
  assert.match(told.at(-1).note, /^Nothing installs it\. A person reads its code before the agent gets it\.$/);
  // The one run with no sandbox is told as the example's own check, and nothing is kept for it.
  const exposed = told.findIndex((event) => event.label.startsWith("the same code with nothing hidden: 10 of 10"));
  assert.match(told[exposed].note, /This score counts for nothing\.$/);
  assert.deepEqual(told[exposed].bars.kept, told[exposed - 1].bars.kept);
});

// What a program in a candidate's place can do, with the folders the example gives its Evaluator. The file elsewhere on
// the machine is opened for writing and left as it is.
const reach = python(`import json
from pathlib import Path
from tempfile import TemporaryDirectory
from agent import choose
from agent.ext.improve.evolve import Candidate, Evaluator, Stage
PROBE = """import json, tempfile
def may(act):
    try:
        act()
    except OSError:
        return "no"
    return "yes"
found = {name: [may(lambda: open(path).read()), may(lambda: open(path, mode).close())]
         for name, [path, mode] in json.load(open("places.json")).items()}
found["temporary"] = may(lambda: tempfile.TemporaryFile().write(b"x"))
print(json.dumps(found))
"""
sandbox = choose("auto")
if not sandbox.isolated:
    print(json.dumps({"skip": "no sandbox here hides paths"}))
    raise SystemExit(0)
with TemporaryDirectory() as folder:
    grader, records = Path(folder) / "grader", Path(folder) / "records"
    for path, name in ((grader, "tasks.json"), (records, "lineage.jsonl")):
        path.mkdir()
        (path / name).write_text("[]")
    places = {"own": ["lines.json", "a"], "grader": [str(grader / "tasks.json"), "a"],
              "log": [str(records / "lineage.jsonl"), "a"], "other": [str(Path("README.md").resolve()), "r+"]}
    evaluator = Evaluator(Path(folder) / "children", sandbox, "tool.py", "{python} -I tool.py",
                          hidden=(grader, records))
    stage = Stage("probe", {"places.json": json.dumps(places), "lines.json": "[]"}, None)
    result = evaluator.run(Candidate("probe", PROBE), stage)
    sandbox.close()
    print(result["stdout"] or json.dumps({"failed": result["stderr"]}))`);

test("the table of what a candidate may touch is what the sandbox lets it do", { skip: reach.skip ?? false }, () => {
  const [touch] = leadSections("self-edit").filter((section) => section.title === "What a candidate may touch");
  const rows = [...touch.figure.matchAll(/<tr><th>([^<]+)<\/th>((?:<td[^>]*><span>[^<]+<\/span><\/td>)+)<\/tr>/g)]
    .map(([, name, cells]) => [name, ...[...cells.matchAll(/<span>([^<]+)<\/span>/g)].map(([, cell]) => cell)]);
  assert.deepEqual(rows, [["Its own folder, with the ten lines", ...reach.own],
    ["The grader’s folder, with the amounts", ...reach.grader], ["The folder with the log", ...reach.log],
    ["Other files on the machine", reach.other[0], "only temporary ones"]], JSON.stringify(reach));
  assert.deepEqual([reach.other[1], reach.temporary], ["no", "yes"]);
});

test("the page's notes say what the example does besides: amounts learned by heart, and no sandbox", { skip }, () => {
  const note = (title) => plain(lesson.concepts.find((concept) => concept.title === title).text);
  const exam = Object.fromEntries(run.printed.flatMap((line) => {
    const sat = line.match(/^ {2}(\w+) +the .*? tasks +(\d+)\/10 {2}held-out (\d+)\/12: /);
    return sat ? [[sat[1], sat.slice(2).map(Number)]] : [];
  }));
  // The first tool's request showed six lines with their right amounts, and the example writes those six in.
  const shown = run.printed.find((line) => line.startsWith("  m1 ")).match(/with the (\d+) answers/)[1];
  assert.equal(Number(shown), tasks.length - selfRight(candidates[0].reads));
  const words = ["zero", "one", "two", "three", "four", "five", "six"];
  const learned = note("A full score can be learned by heart");
  for (const said of [`candidate 0 with ${words[shown]} such amounts written in gets ${exam.m1[0]} of 10`,
    `of 12 new, held-out lines it reads only ${exam.m1[1]}, and candidate 4 reads ${exam.c4[1]}`])
    assert.ok(learned.includes(said), learned);
  assert.equal(exam.c4[0], 10);
  // Where neither sandbox is found the example stops, and with none asked for it keeps candidate 3.
  const source = read("examples/63_self_edit.py");
  assert.match(source, /if backend == "auto" and not sandbox\.isolated:\n\s+raise SystemExit\(NO_SANDBOX\)/);
  assert.match(source, /install bubblewrap, or run on macOS for Seatbelt/);
  assert.ok(note("Only a sandbox hides").endsWith("Run with --sandbox none, it keeps candidate 3, at 10 of 10."));
  // The figure stops at candidate 5, and the example goes on to its ninth; the two easy lines come first.
  const flow = lesson.resources.find((block) => block.kind === "flow");
  assert.ok(flow.note.endsWith(
    `If you run the example, candidate 3 is called c3, and the run goes on to ${run.made.at(-1)[0]}.`), flow.note);
  assert.match(lesson.exampleAbout, /^Offline: the agent’s read_amount tool and nine candidates, two of which cheat /);
  assert.equal(run.made.length, 9);
  assert.ok(lesson.exampleAbout.includes(
    "Each candidate tries two easy lines first (`smoke` in the output), then all ten.") && run.easy === 2);
});

test("with no sandbox the example keeps candidate 3, at 10 of 10", { skip }, () => {
  const loose = python(`import contextlib, importlib, io, json
out = io.StringIO()
with contextlib.redirect_stdout(out):
    importlib.import_module("examples.63_self_edit").main("none")
print(json.dumps(out.getvalue().splitlines()))`);
  assert.match(loose.find((line) => line.startsWith("  c3 ")), /: kept, 10\/10$/);
});

// How tall a thing stands (tools-walkthrough.css): a candidate's name 20, its change as tall as it is given, one of the
// ten lines 28, and a row under them 14 and 18 a line.
const heightOf = (row) => {
  if (row.includes("flow-self-who")) return 20;
  if (row.includes("flow-diff"))
    return [...row.matchAll(/style="height:(\d+)px"/g)].reduce((sum, [, px]) => sum + Number(px), 0);
  if (row.includes("is-task")) return 28;
  return 14 + 18 * [...row.matchAll(/<span class="flow-said-lines">([\s\S]*?)<\/span><\/div>/g)]
    .reduce((most, [, lines]) => Math.max(most, lines.split("</span>").length - 1), 1);
};
const ROW = /data-thing="(\w+)">([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g;

test("on a phone the frames are the wide ones, with the panels under the ring and what a step marks in view", () => {
  const html = flowMarkup("self-edit", { layout: "phone" }), small = frames({ layout: "phone" });
  const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/)
    .slice(1).map(Number);
  const zoom = stageZoom(299, width, true);
  assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${width}`);
  const placed = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  const boxes = [...html.matchAll(placed)].map(([, id, ...box]) => ({ id, box: box.map(Number) }));
  // The ten lines stand first under the ring, so the Sandbox and the lines show together.
  const panels = boxes.filter(({ id }) => /Panel$/.test(id)).sort((a, b) => a.box[1] - b.box[1]);
  assert.deepEqual(panels.map(({ id }) => id), ["linesPanel", "codePanel"]);
  const ring = Math.max(...boxes.filter((box) => !panels.includes(box)).map(({ box: [, y, , h] }) => y + h));
  for (const { box: [x, y, w, h] } of panels) assert.ok(x === 4 && w === 328 && y > ring && y + h <= height);
  // A row of code fits its row on both layouts, 28px of it the padding, the sign and the gap, at 7.8px a character.
  const css = read("book/learn/tools-walkthrough.css");
  for (const [layout, row, task] of [["wide", 600, 296], ["phone", 312, 312]]) {
    const scope = `.flow[data-flow="self-edit"]${layout === "phone" ? '[data-layout="phone"]' : ""} .flow-stage`;
    assert.ok(css.includes(`${scope} { --row-width: ${row}px; --task-width: ${task}px; }`), layout);
    assert.equal(SELF_CODE_CHARS[layout], Math.floor((row - 28) / 7.8), layout);
    for (const n of candidates.keys()) for (const [, line] of selfCodeLines(n, layout))
      assert.ok(line.length <= SELF_CODE_CHARS[layout], `${layout} ${n}: ${line}`);
  }
  const heights = Object.fromEntries([...html.matchAll(ROW)].map(([, key, row]) => [key, heightOf(row)]));
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, id, d]) => ({ id, d }));
  const frame = ({ caption, hide, off, active, about, metrics, tag }) =>
    [caption, hide, off, active, about, metrics, tag];
  for (const [to, after] of small.entries()) {
    assert.deepEqual(frame(after), frame(played[to]), `${to}`);
    for (const [key, thing] of Object.entries(after.things)) {
      const wide = played[to].things[key];
      assert.deepEqual([thing.show, thing.is], [wide.show, wide.is], `${to} ${key}`);
      if (thing.show) assert.ok(thing.at[1] + heights[key] / 2 <= height, `${to} ${key}`);
    }
    if (!to) continue;
    // What a step marks, and the part it is about, stand in the room the held foot leaves, at 360x780 and at 390x844,
    // wherever the page stood.
    const before = small[to - 1], span = flowRows(before, after, { boxes, lanes }, heights);
    const look = (state, key) => JSON.stringify([state.things[key].show, state.things[key].is]);
    const marks = Object.keys(after.things).filter((key) => after.things[key].show
      && look(before, key) !== look(after, key) && /\bis-(new|stopped|exposed)\b/.test(after.things[key].is))
      .map((key) => [key, [-1, 1].map((side) => after.things[key].at[1] + side * heights[key] / 2)]);
    const named = boxes.filter(({ id }) => after.about.includes(id)).map(({ id, box: [, y, , h] }) => [id, [y, y + h]]);
    for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
      for (const top of [-800, -400, 0, 150, 300]) {
        const screen = ([a, b]) => [top + a * scale, top + b * scale];
        const by = span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
          adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks),
          brings: span.brings?.map(screen), shown: span.shown?.map(screen) }, { above: 56, below }) || 0;
        for (const [key, box] of [...marks, ...named]) {
          const [edge, end] = screen(box).map((value) => value - by);
          assert.ok(edge >= 56 - 1 && end <= below + 1, `${to} ${key} from ${top} at ${scale}: ${edge}–${end}`);
        }
      }
    }
  }
});

test("each stage of the code card marks the code its frames run", () => {
  assert.deepEqual(Object.keys(lesson.codeSteps), flowStages("self-edit").map((stage) => stage.name));
  const marked = (stage) => lesson.codeSteps[stage].flat().join("\n");
  // A run writes the candidate beside the lines and runs it; the policy hides the grader's folders; and a digest of
  // them, taken before and after, tells whether anything there changed.
  assert.match(marked("Run the candidates"), /\*\*stage\.files\}[\s\S]*result = run_command\(/);
  assert.match(marked("One opens the answers"), /policy = Policy\(directory, writable=True/);
  assert.match(marked("One empties the file"),
    /before = digest\(self\.hidden\)[\s\S]*if digest\(self\.hidden\) != before:/);
});

test("the page names one thing that changes, and leaves the last step to a person", () => {
  const sections = leadSections("self-edit");
  assert.deepEqual(sections.map(({ title }) => title),
    ["The answers lie within reach", "What a candidate may touch"]);
  assert.match(sections[0].figure, /<span class="is-listed"> {4}score = grade\(child\)<\/span>/);
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["flow"]);
  // The words of the stage: a candidate, kept or refused, made by the proposer.
  const seen = JSON.stringify([lesson.summary, lesson.resources, lesson.takeaway, lesson.concepts,
    sections.map(({ title, sub, text, note }) => [title, sub, text, note]), played.map(({ caption }) => caption),
    events("self-edit").events.map(({ label, note }) => [label, note])]);
  assert.doesNotMatch(seen, /\b(child(ren)?|seed|lineage|generation|accepted|rejected)\b/i);
  assert.match(plain(lesson.concepts.at(-1).text),
    /^Nothing here gives candidate 4 to the agent\. A person reads its code first/);
});
