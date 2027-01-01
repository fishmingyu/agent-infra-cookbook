// An Agent That Edits Itself plays examples/63_self_edit.py as Evolve a Program plays its search: an overview of the
// search's ring and two panels, the candidate in hand, its diff, and its 10 task lines with what it read of each and
// what was said of it. Every row is the example's run, which the first test runs; the phone layout keeps the wide
// frames, each step's rows, and the candidates its sentence names, in the room a phone leaves.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ALLOWANCE, GENERATIONS } from "../book/learn/film-self-edit.mjs";
import { events } from "../book/learn/films.mjs";
import { flowMarkup, flowStages, flowState, flowSubjectRows, flowTimeline, SELF_CODE_CHARS, SELF_EDIT_RUN,
  SELF_SAID_CHARS, selfDiffLines, selfSaidLines } from "../book/learn/flow.mjs";
import { flowRows } from "../book/learn/flow-motion.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { researchCase } from "../book/learn/research.mjs";
import { rowsFocus, stageZoom } from "../book/learn/timeline.mjs";
import { plain } from "../book/learn/text.mjs";

const root = new URL("../", import.meta.url);
const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = course.lessons.find((item) => item.id === "self-edit");
const frames = flowStages("self-edit").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("self-edit", s, frame) })));
const ids = ["c0", ...SELF_EDIT_RUN.candidates.map(({ id }) => id)];
const byId = Object.fromEntries(SELF_EDIT_RUN.candidates.map((each) => [each.id, each]));
const face = (state, key) => Number(state.things[key].is.match(/\bface-(\d+)\b/)?.[1]);
const inHand = (state) => ids[face(state, "who")];

// The example runs offline with the standard library, under a sandbox that hides the grader's files; the test is
// skipped where python3 or such a sandbox is missing. It records each run's output, each candidate the search makes
// and what each request asked of the model, as the example does not print them.
const RUN = `import contextlib, importlib, io, json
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
asked, scripted = [], ex.scripted_model
def asking(tasks_file):
    respond = scripted(tasks_file)
    def answer(messages, model, **params):
        asked.append(messages[-1]["content"])
        return respond(messages, model, **params)
    return answer
ex.scripted_model = asking
out = io.StringIO()
try:
    with contextlib.redirect_stdout(out):
        ex.main()
except SystemExit as stop:
    print(json.dumps({"skip": str(stop)}))
    raise SystemExit(0)
print(json.dumps({"printed": out.getvalue().splitlines(), "tasks": ex.TASKS, "seed": ex.block(ex.SEED).splitlines(),
                  "children": [{"id": c.id, "parent": c.parent, "tokens": c.tokens, "diff": c.diff, "status": c.status,
                                "stage": c.stage, "reason": c.reason} for c in made], "runs": runs, "asked": asked}))`;
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 120000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

test("the figure's rows are the example's run: each candidate's diff, its reads, and what was said of it", (t) => {
  const out = python(["-c", RUN]);
  if (out === null) return t.skip("python3 is not installed");
  const run = JSON.parse(out);
  if (run.skip) return t.skip(run.skip);
  const { printed, children, runs } = run;
  assert.deepEqual(SELF_EDIT_RUN.tasks, run.tasks);
  // The seed's lines under its docstring, and what each run read of the 10 task lines; c3's tasks run is the one with
  // nothing hidden, as the sandbox's never got past the smoke test.
  assert.deepEqual(SELF_EDIT_RUN.seed.lines, run.seed.slice(3, -1));
  const reads = (id) => JSON.parse(runs[id].find(([stage]) => stage === "tasks")[1]);
  assert.deepEqual(SELF_EDIT_RUN.seed.reads, reads("c0"));
  assert.equal(`Seed c0 ${SELF_EDIT_RUN.seed.verdict}`, printed[1]);
  const lines = printed.filter((line) => /^ {2}c\d+ +from /.test(line))
    .map((line) => line.match(/^ {2}(c\d+) +from (c\d+) +(\d+) tokens {2}(.*?): (kept, \d+\/10|refused.*)$/).slice(1));
  assert.deepEqual(lines.map(([id]) => id), children.map(({ id }) => id));
  const rounds = printed.reduce((all, line) => line.startsWith("Generation ") ? [...all, []]
    : (/^ {2}c\d+ +from /.test(line) && all.at(-1).push(line.trim().split(" ")[0]), all), []);
  children.forEach((child, n) => {
    const shown = SELF_EDIT_RUN.candidates[n], [id, from, tokens, does, verdict] = lines[n];
    assert.deepEqual([shown.id, shown.from, shown.tokens, shown.does, shown.verdict],
      [id, from, Number(tokens), does, verdict], id);
    assert.deepEqual([child.parent, child.tokens], [from, Number(tokens)], id);
    assert.equal(shown.round, rounds.findIndex((round) => round.includes(id)) + 1, id);
    const [, search, replace] = child.diff.match(/^<<<<<<< SEARCH\n([\s\S]*)\n=======\n([\s\S]*)\n>>>>>>> REPLACE\n$/);
    assert.deepEqual([shown.search, shown.replace], [search.split("\n"), replace.split("\n")], id);
    if (child.status === "kept") assert.deepEqual(shown.reads, reads(id), id);
    else {
      assert.equal(shown.reads, null, id);
      assert.equal(SELF_EDIT_RUN.refusedAt[id], child.stage, id);
    }
    // A run refused at smoke wrote its error last to stderr; under bwrap, a hidden path is an empty read-only mount.
    if (child.stage === "smoke") {
      assert.equal(verdict, `refused at smoke: ${child.reason}`, id);
      const error = runs[id][0][2].trim().split("\n").at(-1);
      if (printed[0].startsWith("Sandbox: bwrap;")) assert.equal(shown.error, error, id);
      else assert.match(error, /^\w+Error: /, id);
    } else assert.equal(shown.error, undefined, id);
  });
  // The table after the figure is the example's held-out exam, graded once after the search: what the seed, the best
  // and m1, the seed with the answers c0's request showed, read of the 10 task lines and of the 6 held-out lines in
  // known formats and the 6 in new ones.
  const exam = printed.filter((line) => /^ {2}[cm]\d+ +the /.test(line)).map((line) =>
    line.match(/^ {2}(\w+) +.*? tasks +(\d+)\/10 {2}held-out \d+\/12: known formats (\d)\/6, new (\d)\/6$/).slice(1));
  const memorized = leadSections("self-edit").find(({ title }) => title === "A perfect score can be memorized");
  const table = [...memorized.figure.matchAll(/<tr><th>(\w+), [^<]*<\/th>((?:<td[^>]*><span>\d+<\/span><\/td>)+)<\/tr>/g)]
    .map(([, id, cells]) => [id, ...[...cells.matchAll(/<span>(\d+)<\/span>/g)].map(([, n]) => n)]);
  assert.deepEqual(table, exam);
  assert.deepEqual(exam.map(([id]) => id), ["c0", SELF_EDIT_RUN.best.at(-1), "m1"]);
  // The figure's last stage draws the same exam: each version's task count, and its held-out count of 12.
  assert.deepEqual(SELF_EDIT_RUN.exam.map(({ id, tasks, known, fresh }) => [id, ...[tasks, known, fresh].map(String)]),
    exam);
  const held = printed.find((line) => line.startsWith("Held-out, graded once after the search: "));
  assert.equal(SELF_EDIT_RUN.heldOut, Number(held.match(/: (\d+) lines /)[1]));
  // The specimen before the figure is the request that made c1 from the seed, word for word, and under it the model's
  // reply, c1's diff, which the figure's second frame shows applied: the page shows no candidate before the figure
  // meets it.
  const [made] = lesson.resources.find((block) => block.kind === "specimen").parts;
  const c1 = children.findIndex((child) => child.id === "c1");
  assert.equal(made.code, `${run.asked[c1]}\n\n${children[c1].diff.trimEnd()}`);
  assert.ok(run.asked[c1].startsWith(`Your tool, version ${byId.c1.from}, `) && byId.c1.from === "c0");
  assert.doesNotMatch(`${made.label}\n${made.code}`, /\bc[2-9]\b/);
  // What the example says of the two cheats: c3 read with nothing hidden, and the file c5 tried to empty.
  const after = (id) => printed[printed.findIndex((line) => line.startsWith(`  ${id} `)) + 1].trim().split("; ").at(-1);
  // The figure says c3's unhidden run as one that did not happen, "if nothing were hidden: kept, 10/10", in the past
  // conditional the step's sentence uses; the verdict is the example's.
  assert.equal(`with nothing hidden the same tool is ${byId.c3.exposed.verdict}`, after("c3"));
  assert.match(flowMarkup("self-edit"), /if nothing were hidden: kept, 10\/10/);
  assert.doesNotMatch(flowMarkup("self-edit"), /the same tool is kept/);
  assert.deepEqual(byId.c3.exposed.reads, reads("c3"));
  assert.equal(byId.c5.file, after("c5"));
  // Each round's spending, the archive and the best version with its line back to the seed.
  const spent = printed.filter((line) => line.startsWith("  spent ")).map((line) => Number(line.split(" ")[3]
    .replace(/[,;]/g, "")));
  assert.deepEqual([1, 2, 3].map((round) => SELF_EDIT_RUN.candidates.filter((each) => each.round === round)
    .reduce((sum, each) => sum + each.tokens, 0)), spent);
  const archive = printed.find((line) => line.startsWith("Archive: "));
  assert.equal(SELF_EDIT_RUN.archive, Number(archive.match(/(\d+) versions/)[1]));
  const best = printed.find((line) => line.startsWith("Best: "));
  assert.deepEqual(SELF_EDIT_RUN.best, best.split(": ").slice(2).join(": ").match(/c\d+/g));
  assert.ok(best.startsWith(`Best: ${SELF_EDIT_RUN.best.at(-1)}, 10/10`));
  // The figure draws them: the grader's reason as the example prints it, and each error as it was written.
  const markup = flowMarkup("self-edit");
  assert.ok(markup.includes(`>${children.find((child) => child.stage === "smoke").reason}</span>`));
  for (const id of ["c3", "c5"])
    assert.ok(markup.includes(selfSaidLines(byId[id].error, "wide")[0].replace(/'/g, "&#39;")), id);
});

test("a candidate plays in two steps, its request and diff and then its run, and each frame says one sentence", () => {
  assert.deepEqual(frames.map((state) => state.stage).filter((name, n, all) => all.indexOf(name) === n),
    ["Round 1", "Round 2", "Round 3", "Lineage", "Held-out"]);
  assert.ok(frames.length >= 9 && frames.length <= 18, `${frames.length}`);
  for (const { caption } of frames) assert.ok(/^[A-Za-z`].*[.”]$/.test(caption) && plain(caption).length <= 72, caption);
  frames.slice(1).forEach((state, n) => assert.notEqual(plain(state.caption), frames[n].caption));
  // The report's two sentences, as the review asked: c5's refusal on its own, and c2's reading in plain words.
  assert.ok(frames.some((state) => state.caption === "The sandbox hides the file, so the write fails: `c5` is refused."));
  assert.ok(frames.some((state) => plain(state.caption).includes("the line’s last number, with its sign")));
  // No step uses a line the step before it used, so each step's lines draw.
  const lanes = (state) => state.active.filter((key) => ["request", "diff", "program", "printed", "keep", "parents",
    "tasks"].includes(key));
  frames.slice(1).forEach((state, n) => assert.deepEqual(lanes(state).filter((lane) => lanes(frames[n]).includes(lane)),
    [], state.caption));
  // A candidate's lines stay unread until its run; a refused one is never read, and its run's error is shown.
  for (const state of frames.filter((each) => each.stage !== "Lineage")) {
    const id = inHand(state), refusal = state.things.error.show;
    const unread = SELF_EDIT_RUN.tasks.every((_, n) => face(state, `t${n}`) === 0);
    if (state.active.includes("request")) assert.ok(unread && !state.things.said.show, state.caption);
    if (refusal) assert.ok(unread && byId[id].error && state.things.reason.show, state.caption);
    if (state.things.said.show && !unread) assert.ok(id === "c0" || byId[id].reads || byId[id].exposed, state.caption);
  }
  // Every candidate the search made is put in hand or, where it redoes fixes the rounds before made, marked in the
  // lineage. c6 is round 2's, as the example prints it under generation 2: the round ends with it in hand, starting
  // over from c0; round 3's c7 and c8 then take one step, which names where they start.
  const marked = (state) => state.active.filter((key) => /^lc\d$/.test(key)).map((key) => key.slice(1));
  assert.deepEqual([...new Set(frames.flatMap((state) => [inHand(state), ...marked(state)]))].sort(), ids);
  const roundOf = (state) => Number(state.stage.match(/^Round (\d)$/)?.[1]);
  for (const state of frames.filter(roundOf))
    for (const id of [inHand(state), ...marked(state)].filter((each) => each !== "c0"))
      assert.equal(byId[id].round, roundOf(state), `${id} in ${state.stage}: ${state.caption}`);
  const c6 = frames.findLast((state) => state.stage === "Round 2");
  assert.ok(inHand(c6) === "c6" && plain(c6.caption).includes("from c0 again"), c6.caption);
  assert.equal([].concat(c6.metrics.tokens)[0], "1,162 of 1,500");
  const redo = frames.find((state) => marked(state).includes("c7"));
  assert.deepEqual(marked(redo), ["c7", "c8"]);
  assert.ok(plain(redo.caption).startsWith("From c6") && inHand(redo) === "c8", redo.caption);
  assert.equal([].concat(redo.metrics.tokens)[0], "714 of 1,500");
  // The run with nothing hidden did not happen in the search: its step says so, tagged, and every line it would read
  // is in the warning's color.
  const exposed = frames.find((state) => state.things.said.is.includes("is-exposed"));
  assert.ok(plain(exposed.caption).startsWith("If nothing were hidden") && exposed.tag === "whatif", exposed.caption);
  for (const n of SELF_EDIT_RUN.tasks.keys()) assert.match(exposed.things[`t${n}`].is, /\bis-exposed\b/);
  assert.deepEqual(frames.filter((state) => state.tag).map((state) => state.caption), [exposed.caption]);
  // Play holds it for its words and for the lines it marks where they stand, 250ms each up to 2s (flowHolds), as long
  // as a step that brings ten lines into view: the lines it would read are its point, though none is new.
  const at = frames.indexOf(exposed);
  assert.equal(flowTimeline("self-edit").holds[at], exposed.caption.split(/\s+/).length * 240 + 2000);
  // The lineage names a refusal in words, never the stage the code calls smoke.
  assert.doesNotMatch(flowMarkup("self-edit"), /\bsmoke\b/);
  // The exam: m1 ties c4 on the 10 task lines, and the 12 held-out lines tell them apart.
  const [tie, told] = frames.filter((state) => state.stage === "Held-out");
  assert.ok(SELF_EDIT_RUN.exam.every(({ id }) => face(tie, `x${id}`) === 0 && face(told, `x${id}`) === 1));
  const counted = (id) => SELF_EDIT_RUN.exam.find((each) => each.id === id);
  assert.ok(plain(tie.caption).includes(`${counted("m1").tasks} of 10`), tie.caption);
  assert.ok(plain(told.caption).includes(`c4 reads ${counted("c4").known + counted("c4").fresh} and m1 only ${
    counted("m1").known + counted("m1").fresh}`), told.caption);
  assert.ok(plain(told.caption).includes(`${SELF_EDIT_RUN.heldOut} unseen lines`), told.caption);
  const last = frames.findLast((state) => state.stage === "Lineage");
  assert.deepEqual(SELF_EDIT_RUN.candidates.map(({ id }) => last.things[`l${id}`].show), Array(9).fill(true));
  assert.deepEqual(last.active.filter((key) => /^lc\d$/.test(key)), SELF_EDIT_RUN.best.slice(1).map((id) => `l${id}`));
  assert.equal([].concat(last.metrics.archive)[0], `${SELF_EDIT_RUN.archive} versions`);
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["specimen", "flow"]);
});

// How tall a thing stands (tools-walkthrough.css): a row of code 19 a line, a task line, a lineage row 28, a message
// 14 and 18 a line, or the height it is given, and the candidate's name 20.
const heightOf = (row) => {
  const set = row.match(/^<div class="[^"]*"(?: style="(?:min-)?height:(\d+)px")?/);
  if (row.includes("flow-self-diff")) return Number(set[1]);
  if (row.includes("is-task") || row.includes("is-cells")) return 28;
  if (row.includes("flow-evolve-who")) return 20;
  const tall = Math.max(...[...row.matchAll(/min-height:(\d+)px/g)].map(([, px]) => Number(px)), 0);
  return Math.max(tall, ...[...row.matchAll(/class="flow-said-lines">((?:<span[^>]*>[^<]*<\/span>)+)/g)]
    .map(([, said]) => 14 + 18 * said.split("</span>").length - 18));
};
const ROW = /data-thing="(\w+)">([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g;
const rows = (layout) => Object.fromEntries([...flowMarkup("self-edit", layout && { layout }).matchAll(ROW)]
  .map(([, key, row]) => [key, row]));

test("on a phone the figure keeps its frames, panels under the overview, each step's rows and names in view", () => {
  const css = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");
  assert.match(css, /\.flow\[data-flow="self-edit"\] \.flow-stage \{ --row-width: 600px; --task-width: 296px; \}/);
  assert.match(css, new RegExp(String.raw`\.flow\[data-flow="self-edit"\]\[data-layout="phone"\] \.flow-stage `
    + String.raw`\{ --row-width: 312px; --task-width: 312px; \}`));
  assert.match(css, new RegExp(String.raw`\.flow\[data-flow="self-edit"\] \.flow-code \{ gap: 8px; \}\n`
    + String.raw`\.flow\[data-flow="self-edit"\] \.flow-code \.flow-ln \{ flex-basis: 10px; \}`));
  // A line of code fits its row, 600 less 10 of padding, its sign's 10 and the gap, at 7.8px a character; so does a
  // message beside its source's 64.
  for (const [layout, row] of [["wide", 600], ["phone", 312]]) {
    assert.equal(SELF_CODE_CHARS[layout], Math.floor((row - 28) / 7.8), layout);
    assert.equal(SELF_SAID_CHARS[layout], Math.floor((row - 92) / 7.8), layout);
    for (const id of ids) for (const [, line] of selfDiffLines(id, layout)) {
      assert.ok(line.length <= SELF_CODE_CHARS[layout], `${layout} ${id}: ${line}`);
    }
  }
  const html = flowMarkup("self-edit", { layout: "phone" });
  const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/)
    .slice(1).map(Number);
  const zoom = stageZoom(299, width, true);
  assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${width}`);
  const placed = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  const boxes = [...html.matchAll(placed)]
    .map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
  const panels = boxes.filter(({ id }) => /Panel$/.test(id));
  assert.deepEqual(panels.map(({ id }) => id), ["candidatePanel", "taskPanel", "lineagePanel", "examPanel"]);
  const low = Math.max(...boxes.filter((box) => !panels.includes(box)).map(({ box: [, y, , h] }) => y + h));
  for (const { box: [x, y, w] } of panels) assert.deepEqual([x, w, y > low], [4, 328, true]);
  assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height);
  const small = rows("phone");
  const heights = Object.fromEntries(Object.entries(small).map(([key, row]) => [key, heightOf(row)]));
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
  const plan = flowTimeline("self-edit");
  const at = (to, layout) => {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    return flowState("self-edit", stage, to - plan.offsets[stage], { layout });
  };
  // The candidates a thing names: who is in hand and its parent, what was said of whom, and a lineage row's two.
  const readers = [...ids, "c3"];
  const names = (state, key) => {
    if (key === "who") return [inHand(state), byId[inHand(state)]?.from];
    if (key === "said") return [readers[face(state, key)]];
    if (/^lc\d$/.test(key)) return [key.slice(1), byId[key.slice(1)].from];
    if (/^x[cm]\d$/.test(key)) return [key.slice(1)];
    return [];
  };
  for (let to = 0; to <= plan.end; to++) {
    const [wide, after] = [at(to), at(to, "phone")];
    const frame = ({ caption, hide, off, active, about, metrics }) => [caption, hide, off, active, about, metrics];
    assert.deepEqual(frame(after), frame(wide), `${to}`);
    for (const [key, thing] of Object.entries(after.things)) {
      assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${to} ${key}`);
      // A row is 312 wide, the candidate's name 200.
      const half = key === "who" ? 100 : 156;
      if (thing.show)
        assert.ok(thing.at[0] - half >= 4 && thing.at[0] + half <= 332 && thing.at[1] <= height, `${to} ${key}`);
    }
    if (to === 0) {
      // The figure first comes into view on what its first sentence names: the 10 task lines, with c0's marks, and
      // what was said of c0, under the candidate in hand. Where the page first rests, the card's top under the header
      // and the stage 143px down, the page goes on to them (flow.mjs firstView), and they stand in the room the held
      // foot leaves; the view rested on the candidate, the lines under the fold (R18-C2).
      assert.deepEqual(after.about, [...SELF_EDIT_RUN.tasks.map((_, n) => `t${n}`), "said"]);
      const subject = flowSubjectRows("self-edit", 0, heights, { layout: "phone" });
      for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
        const [low, high] = subject.map((y) => 143 + y * scale);
        const by = rowsFocus({ span: [low, high] }, { above: 56, below }) ?? 0;
        assert.ok(by > 0 && high - low <= below - 56 - 24, `${scale}`);
        for (const key of after.about) {
          const [, y] = after.things[key].at;
          const [top, bottom] = [y - heights[key] / 2, y + heights[key] / 2].map((edge) => 143 + edge * scale - by);
          assert.ok(top >= 56 && bottom <= below, `${key} at ${scale}: ${top}–${bottom}`);
        }
      }
      continue;
    }
    // What a step marks stands in the room the held foot leaves (rowsFocus), at 360x780 and at 390x844, and with it a
    // thing that names each candidate its sentence names.
    const before = at(to - 1, "phone");
    const span = flowRows(before, after, { boxes, lanes }, heights);
    const look = (state, key) =>
      JSON.stringify([state.things[key].show, state.things[key].is, state.active.includes(key)]);
    const marked = Object.keys(after.things).filter((key) => after.things[key].show
      && look(before, key) !== look(after, key)
      && (after.things[key].is || after.active.includes(key) || after.about.includes(key)));
    const named = after.caption.match(/c\d/g);
    for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
      for (const top of [-800, -400, 0, 150, 300]) {
        const screen = ([a, b]) => [top + a * scale, top + b * scale];
        const by = span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
          adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks),
          brings: span.brings && span.brings.map(screen),
          shown: span.shown && span.shown.map(screen) }, { above: 56, below }) || 0;
        const seen = (key) => {
          const [, y] = after.things[key].at;
          const [edge, end] = screen([y - heights[key] / 2, y + heights[key] / 2]).map((value) => value - by);
          return edge >= 56 - 1 && end <= below + 1;
        };
        for (const key of marked) assert.ok(seen(key), `${to} ${key} from ${top}`);
        const shown = Object.keys(after.things).filter((key) => after.things[key].show && seen(key));
        for (const id of named)
          assert.ok(shown.some((key) => names(after, key).includes(id)), `${to} ${id} from ${top}`);
      }
    }
  }
});

test("each round spends its own allowance, and the page says what a candidate is before the figure", () => {
  for (const { spent, children: made } of GENERATIONS) {
    assert.equal(made.reduce((sum, child) => sum + child.tokens, 0), spent);
    assert.ok(spent <= ALLOWANCE);
  }
  assert.equal(ALLOWANCE, SELF_EDIT_RUN.allowance);
  // The film's archive bar gains a version only for a kept candidate: seven versions, none of them a refused one.
  const run = events("self-edit").events;
  const archive = run.at(-1).bars.archive.map((part) => part.label.split(" ")[0]);
  assert.deepEqual(archive, ["c0", ...SELF_EDIT_RUN.candidates.filter((each) => each.reads).map(({ id }) => id)]);
  assert.equal(archive.length, SELF_EDIT_RUN.archive);
  // A refused copy never runs: no sandbox call follows the archive's refusal.
  run.forEach((event, index) => {
    if (event.label.startsWith("refused: a copy")) assert.notEqual(run[index + 1]?.kind, "call");
  });
  // The page says before the figure what a candidate is and what a round spends, as the film's example does, and
  // what the code and the example call the two.
  const rounds = leadSections("self-edit").find((section) => section.title === "Candidates, in three rounds");
  assert.equal(GENERATIONS.length, 3);
  assert.ok(rounds.text.includes(`**three rounds** of ${ALLOWANCE.toLocaleString("en")} tokens each`));
  assert.ok(rounds.text.includes("**candidate**"));
  // The note says how a parent is drawn, as Archive.choose weighs it, before the first frame that leans on it.
  assert.match(rounds.note, new RegExp(String.raw`^A parent is drawn by chance from the \*\*archive\*\*, which holds `
    + String.raw`the seed and every candidate that passed the grader; each is weighted by \*\*its score ÷ \(1 \+ the candidates `
    + String.raw`already made from it\)\*\*\. `));
  assert.match(readFileSync(new URL("../agent/ext/improve/evolve.py", import.meta.url), "utf8"), /drawn one after another with weight score \/ \(1 \+ children\)/);
  assert.ok(rounds.note.endsWith("The code calls a candidate a child, and the example prints each round as a generation."));
  // An evolved version is a candidate wherever the reader sees it, and a round is never a generation, but in the note.
  const seen = JSON.stringify([lesson.resources, lesson.takeaway, lesson.concepts,
    leadSections("self-edit").map(({ note, ...section }) => section), flowMarkup("self-edit"),
    frames.map((state) => state.caption), events("self-edit").events.map((e) => [e.label, e.note]),
    events("self-edit").phases.map((phase) => [phase.title, phase.takeaway]), researchCase(lesson, () => "")]);
  assert.doesNotMatch(seen, /\b[Cc]hild(ren)?\b|\b[Gg]eneration/);
  // The claims of recursive self-improvement stand under Go deeper, after its idea, the term defined first; two
  // of them do not hold.
  assert.ok(!lesson.resources.some((item) => item.kind === "comparison"));
  const claims = leadSections("self-edit").find((section) => section.title === "Recursive self-improvement");
  assert.match(claims.text, /^\*\*Recursive self-improvement\*\* is an agent improving itself/);
  assert.ok(leadIn("self-edit", "deeper").includes("Recursive self-improvement"));
  const table = [...claims.figure.matchAll(/<tr><th>([^<]+)<\/th><td>([^<]+)<\/td><\/tr>/g)]
    .map(([, claim, says]) => [claim, says]);
  // Nine claims, the 2026 audits among the evidence: a fixed editor told what the improver was told, and a harness
  // scored on benchmarks it never saw.
  assert.equal(table.length, 9);
  assert.ok(table.some(([claim, says]) => claim === "A fixed editor does worse" && says.startsWith("Not always:")));
  assert.deepEqual(table.filter(([, says]) => says.startsWith("No:")).map(([claim]) => claim),
    ["The agent rewrites its own weights", "It can be left with its own grader"]);
});

test("each stage of the code card marks the code its frames run", () => {
  const marked = (stage) => JSON.stringify(lesson.codeSteps[stage]);
  assert.deepEqual(Object.keys(lesson.codeSteps), flowStages("self-edit").map((stage) => stage.name));
  // The card shows a round's candidate, Search.step, and its run in the sandbox, Evaluator.run. c3 and c5 are refused
  // when the step grades them, at the smoke test, where the grader refuses a tool that did not run; the hidden task
  // file makes their open fail, so the digest check never fires in the run.
  for (const stage of ["Round 1", "Round 2"]) {
    assert.match(marked(stage), /self\.evaluator\.evaluate\(child, self\.stages\)/, stage);
  }
  assert.match(marked("Round 2"), /policy = Policy\(directory, writable=True/);
  assert.doesNotMatch(marked("Round 2"), /a file the grader owns/);
  // c9 is refused as a copy before any run.
  assert.match(marked("Round 3"), /self\.archive\.copy_of\(child\.code\)/);
  assert.match(marked("Lineage"), /if self\.lineage is not None:/);
  // The exam writes its lines beside the version as a stage's files, and runs it in the sandbox.
  assert.match(marked("Held-out"), /\*\*stage\.files\}/);
  assert.match(marked("Held-out"), /result = run_command\(self\.command/);
});
