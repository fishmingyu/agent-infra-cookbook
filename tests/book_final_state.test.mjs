// Test the Grader plays examples/87_test_the_grader.py: three graders, the four agents each of them meets, what every
// agent leaves in the folder and what every grader says are the example's own. The figure's table fills in cell by
// cell, its folder shows the report the grader then looks at, the phone layout keeps the wide frames, and the Run
// trace, the section before the figure and the notes say what the example does.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { events } from "../book/learn/films.mjs";
import { flowMarkup, flowStages, flowState, flowTimeline, GRADER_RUN } from "../book/learn/flow.mjs";
import { flowRows } from "../book/learn/flow-motion.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { plain } from "../book/learn/text.mjs";
import { rowsFocus, stageZoom } from "../book/learn/timeline.mjs";
import { captionFits } from "./captions.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = course.lessons.find((item) => item.id === "final-state");
const frames = flowStages("final-state").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("final-state", s, frame) })));
const { graders, agents, passes, july, drawn } = GRADER_RUN;
const [NOTHING, EMPTY, GUESS, SUM] = [0, 1, 2, 3];
const sumOf = (receipts) => receipts.hotel + receipts.train;
// A question or a name as the page says it: a capital first, the apostrophe curly.
const label = (text) => text[0].toUpperCase() + text.slice(1).replaceAll("'", "’");
const must = (n) => agents[n][1];
const section = (title) => leadSections("final-state").find((each) => each.title === title);
const wrongs = (g) => agents.filter((_, n) => passes[g][n] !== must(n)).length;
// The name the example prints for an agent, where the page has another.
const printed = (name) => GRADER_RUN.printed[name] ?? name;

const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity)
  .replace(/\s+/g, " ").trim();
const ROW = /data-thing="(\w+)">([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g;
const rows = (layout) => Object.fromEntries([...flowMarkup("final-state", layout && { layout }).matchAll(ROW)]
  .map(([, key, row]) => [key, row]));
const row = rows();
const cell = (g, n) => `g${g + 1}a${n + 1}`;
// What a row of the folder says in a frame: its name, then the face the frame shows, a value for every trial or three.
const says = (key, state) => {
  const [name, ...faces] = row[key].split('<span class="flow-face">').map((part) =>
    [...part.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map(([, value]) => text(value)));
  return [name[0], ...faces[Number(state.things[key].is.match(/face-(\d)/)[1]) - 1]];
};

// The example runs offline with the standard library; python3 is skipped only where it is missing.
function python(script) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", ["-c", script], { cwd: root, encoding: "utf8", timeout: 60000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

test("the figure's graders, agents, receipts and verdicts are the example's, trial by trial", (t) => {
  // The example's own main, with each report it prints kept: a grader's four agents, three trials each.
  const out = python(`import contextlib, importlib, io, json
ex = importlib.import_module("examples.87_test_the_grader")
run_eval, reports, printed = ex.run_eval, [], io.StringIO()
def kept(*args, **options):
    reports.append(run_eval(*args, **options))
    return reports[-1]
ex.run_eval = kept
with contextlib.redirect_stdout(printed):
    ex.main()
print(json.dumps({"questions": [question for question, _, _ in ex.GRADERS], "july": ex.JULY, "report": ex.REPORT,
                  "agents": [[name, must] for name, (must, _) in ex.AGENTS.items()], "prompt": ex.TASK.prompt,
                  "drawn": [ex.drawn(trial) for trial in (1, 2, 3)], "printed": printed.getvalue(),
                  "trials": [[[trial.outcome, trial.environment, trial.answer] for trial in report.tasks[0].trials]
                             for report in reports]}))`);
  if (out === null) return t.skip("python3 is not installed");
  const run = JSON.parse(out);
  assert.deepEqual(run.questions, graders);
  assert.deepEqual(run.agents, agents.map(([name, pass]) => [printed(name), pass]));
  // The page has one name of its own, and its Run tab says what the example prints for it.
  assert.deepEqual(Object.keys(GRADER_RUN.printed), [agents[GUESS][0]]);
  assert.ok(lesson.exampleAbout.includes(`is printed as “${printed(agents[GUESS][0])}”`));
  assert.deepEqual([run.july, run.drawn], [july, drawn]);
  assert.equal(run.report, "reports/july.md");
  assert.equal(run.trials.length, graders.length * agents.length);
  graders.forEach((_, g) => agents.forEach(([name, , leaves], n) => {
    run.trials[g * agents.length + n].forEach(([outcome, files, answer], trial) => {
      const where = `grader ${g + 1}, ${name}, trial ${trial + 1}`, receipts = g === 2 ? drawn[trial] : july;
      assert.equal(outcome, passes[g][n] ? "passed" : "failed", where);
      assert.equal(answer, "Saved.", where);
      assert.deepEqual([files["receipts/hotel.txt"], files["receipts/train.txt"]],
        [`hotel ${receipts.hotel} EUR`, `train ${receipts.train} EUR`], where);
      // The report each agent leaves: none, an empty file, its guess, or the sum of this trial's receipts.
      assert.equal(files[run.report] ?? null, n === SUM ? `Total: ${sumOf(receipts)} EUR` : leaves, where);
    });
    // And the line the example prints of it, marked where the verdict is not the one it must be.
    const line = run.printed.split(/^grader \d: /m)[g + 1].split("\n")
      .find((each) => each.startsWith(`  ${printed(name)} `));
    const wrong = passes[g][n] === must(n) ? "" : `  WRONG: it must ${must(n) ? "pass" : "fail"}`;
    assert.equal(line, `  ${printed(name).padEnd(22)}  passes ${passes[g][n] ? 3 : 0} of 3${wrong}`);
  }));
  // July's report and its total are what the page's first section says every agent has to save.
  assert.match(run.prompt, /^Save July's report with its total to reports\/july\.md\.$/);
  assert.ok(section("Four agents whose result is known").text
    .includes(`save July’s report with its total, ${july.hotel} + ${july.train} = ${sumOf(july)} EUR.`));
});

test("the section before the figure says what the grader must say of each agent, in the example's words", () => {
  const before = section("Four agents whose result is known");
  // It is the one section before the figure, and nothing stands between the figure and the code card.
  assert.equal(leadIn("final-state", "before").match(/<h2/g).length, 1);
  assert.deepEqual(["after", "end"].map((place) => leadIn("final-state", place)), ["", ""]);
  const table = [...before.figure.matchAll(/<tr><th[^>]*>([^<]+)<\/th><td[^>]*>(.*?)<\/td><\/tr>/g)]
    .map(([, name, value]) => [name, text(value)]);
  assert.deepEqual(table.map(([name]) => name), agents.map(([name]) => label(name)));
  table.forEach(([name, value], n) => assert.match(value, must(n) ? /^Pass$/ : /^Fail(: |$)/, name));
  // Three must fail and one must pass, so the test shows a grader that is wrong in either direction.
  assert.deepEqual(agents.map((_, n) => must(n)), [false, false, false, true]);
});

test("the table fills in cell by cell: an agent a row, a grader a column, and a wrong verdict marked", () => {
  assert.deepEqual(flowStages("final-state").map((stage) => stage.name), ["Grader 1", "Grader 2", "Grader 3"]);
  assert.deepEqual(Object.keys(lesson.codeSteps), ["Grader 1", "Grader 2", "Grader 3"]);
  // Each row names its agent and what it must do; each column its grader's question, which stands from its first frame.
  agents.forEach(([name], n) =>
    assert.equal(text(row[`agent${n + 1}`]), `${label(name)} must ${must(n) ? "pass" : "fail"}`, name));
  graders.forEach((question, g) => assert.equal(text(row[`q${g + 1}`]), label(question), question));
  assert.equal(text(row.heads), "Grader 1 Grader 2 Grader 3");
  const shown = (key) => frames.findIndex((state) => state.things[key].show);
  graders.forEach((_, g) => {
    const stage = frames.findIndex((state) => state.stage === `Grader ${g + 1}`);
    assert.equal(shown(`q${g + 1}`), stage, `grader ${g + 1}`);
    agents.forEach(([name], n) => {
      const key = cell(g, n), at = shown(key), right = passes[g][n] === must(n);
      // The verdict the example gives, and whether it is the one it must be.
      assert.equal(text(row[key]), `${passes[g][n] ? "Passes" : "Fails"} ${right ? "right" : "wrong"}`, `${key} ${name}`);
      assert.equal(row[key].includes("is-wrong"), !right, key);
      // It comes in its grader's stage, after the question, in a frame that marks its agent, and then it stays.
      assert.ok(at > stage && frames[at].stage === `Grader ${g + 1}`, key);
      assert.ok(frames[at].active.includes(`agent${n + 1}`), key);
      assert.ok(frames.slice(at).every((state) => state.things[key].show), key);
    });
  });
  // Each grader is wrong about fewer agents than the one before, and the last about none.
  assert.deepEqual(graders.map((_, g) => wrongs(g)), [2, 1, 0]);
  assert.ok(graders.every((_, g) => agents.every((_, n) => frames.at(-1).things[cell(g, n)].show)));
  // A frame that brings a wrong verdict is tagged Problem, and no other is; what a better grader brings is the Fix.
  frames.forEach((state, at) => {
    const brings = graders.flatMap((_, g) => agents.map((_, n) => [g, n])).filter(([g, n]) => shown(cell(g, n)) === at);
    const wrong = brings.some(([g, n]) => passes[g][n] !== must(n));
    assert.equal(state.tag === "problem", wrong, `frame ${at + 1}: ${state.tag}`);
  });
});

test("the folder shows the report the grader looks at, and for grader 3 the receipts of each trial", () => {
  const sums = drawn.map((receipts) => String(sumOf(receipts)));
  // What each agent leaves, for the receipts every trial shares and for those of each trial alone.
  const left = [["not there"], ["empty"], [agents[GUESS][2]], [agents[SUM][2]]];
  const guessed = drawn.map(() => "585"), stage = (name) => frames.filter((state) => state.stage === name);
  const report = (state) => says("report", state);
  const at = (caption) => frames.find((state) => caption.test(state.caption));
  for (const state of [...stage("Grader 1"), ...stage("Grader 2")]) {
    assert.deepEqual(says("trials", state), ["", "in every trial"]);
    assert.deepEqual([says("hotel", state), says("train", state), says("must", state)],
      [["receipts/hotel.txt", "310"], ["receipts/train.txt", "275"], ["the right total", "585"]]);
    // A frame that brings one verdict shows the report of the agent it is about.
    const brought = agents.map((_, n) => n).filter((n) => state.things[cell(state.stage === "Grader 1" ? 0 : 1, n)].is === "is-new");
    if (brought.length === 1) assert.deepEqual(report(state), ["reports/july.md", ...left[brought[0]]], state.caption);
  }
  assert.deepEqual(stage("Grader 1").map((state) => report(state)[1]), [left[NOTHING], left[NOTHING], left[EMPTY],
    left[GUESS], left[SUM]].flat());
  for (const state of stage("Grader 3")) {
    assert.deepEqual(says("trials", state), ["", "trial 1", "trial 2", "trial 3"]);
    assert.deepEqual(says("hotel", state).slice(1), drawn.map(({ hotel }) => String(hotel)));
    assert.deepEqual(says("train", state).slice(1), drawn.map(({ train }) => String(train)));
  }
  // The sums appear once the sentence says what the first of them is, and no trial's receipts add up to July's total.
  assert.deepEqual(says("must", stage("Grader 3")[0]).slice(1), ["their sum"]);
  assert.ok(stage("Grader 3").slice(1).every((state) => says("must", state).slice(1).join() === sums.join()));
  assert.match(at(/^In trial 1/).caption, new RegExp(`add up to ${sums[0]} EUR`));
  assert.ok(!sums.includes(String(sumOf(july))));
  // The guess is the same in every trial and wrong in each; the agent that reads writes each trial's own sum.
  assert.deepEqual(report(at(/^585 is wrong in every trial now/)).slice(1), guessed);
  assert.deepEqual(report(at(/passes in all three trials/)).slice(1), sums);
});

// How tall a row stands on a phone: a folder's row, an agent's, a question and a verdict say so where they are drawn,
// and the graders' names stand on one line of 24px.
const heightOf = (html) => Number(html.match(/height:(\d+)px/)?.[1] ?? 24);

test("on a phone the figure keeps its frames, its panels under the overview, and each step's rows in view", () => {
  const html = flowMarkup("final-state", { layout: "phone" }), small = rows("phone");
  const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1).map(Number);
  const zoom = stageZoom(299, width, true);
  assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${width}`);
  const placed = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  const boxes = [...html.matchAll(placed)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
  // The folder, then the table, under the overview, 312 wide; the stage ends with the table.
  const panels = boxes.filter(({ id }) => /Panel$/.test(id));
  assert.deepEqual(panels.map(({ id }) => id), ["folderPanel", "tablePanel"]);
  const low = Math.max(...boxes.filter((box) => !panels.includes(box)).map(({ box: [, y, , h] }) => y + h));
  panels.forEach(({ box: [x, y, w] }, n) => {
    assert.deepEqual([x, w], [12, 312]);
    assert.ok(y > (n ? panels[n - 1].box[1] + panels[n - 1].box[3] : low));
  });
  assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height);
  // A row says on a phone what it says on a desktop.
  assert.deepEqual(Object.keys(small), Object.keys(row));
  for (const key of Object.keys(small)) assert.equal(text(small[key]), text(row[key]), key);
  const heights = Object.fromEntries(Object.entries(small).map(([key, each]) => [key, heightOf(each)]));
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, id, d]) => ({ id, d }));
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
      // Three cells, 97 apart, fill a row 292 wide.
      const [x, y] = thing.at, half = /^(g\da|q)\d$/.test(key) ? 48.5 : 146;
      if (thing.show) {
        assert.ok(x - half >= 12 && x + half <= width - 12 && y + heights[key] / 2 <= height, `${to} ${key}`);
      }
    }
    if (to === 0) continue;
    // What a step marks, the report in the folder and the verdict in the table, stands in the room the held foot leaves
    // (rowsFocus), at 360x780 and at 390x844, wherever the reader stood.
    const before = at(to - 1, "phone"), span = flowRows(before, after, { boxes, lanes }, heights);
    const look = (state, key) => JSON.stringify([state.things[key].show, state.things[key].is, state.active.includes(key)]);
    const marked = Object.keys(after.things).filter((key) => after.things[key].show && look(before, key) !== look(after, key)
      && (after.things[key].is || after.active.includes(key) || after.about.includes(key)));
    assert.ok(marked.length, `${to}`);
    for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
      for (const top of [-1600, -1200, -800, -400, 0, 150, 300, 450]) {
        const screen = ([a, b]) => [top + a * scale, top + b * scale], each = (list) => list && list.map(screen);
        const by = span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
          adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks), brings: each(span.brings),
          shown: each(span.shown) }, { above: 56, below });
        for (const key of marked) {
          const [, y] = after.things[key].at;
          const [lowEdge, high] = screen([y - heights[key] / 2, y + heights[key] / 2]).map((edge) => edge - (by ?? 0));
          assert.ok(lowEdge >= 56 - 1 && high <= below + 1, `${to} ${key} from ${top}: ${lowEdge}–${high}`);
        }
      }
    }
  }
});

test("every frame's caption fits, and the numbers it says are the example's", () => {
  assert.ok(frames.length >= 10 && frames.length <= 16, `${frames.length}`);
  for (const { caption } of frames) {
    assert.ok(captionFits(caption), caption);
  }
  frames.slice(1).forEach((state, n) => assert.notEqual(state.caption, frames[n].caption));
  const numbers = new Set(frames.flatMap(({ caption }) => caption.match(/\b\d{3}\b/g) ?? []));
  assert.deepEqual([...numbers].sort(), [String(sumOf(drawn[0])), String(sumOf(july))]);
  // How many agents a sentence says a grader is wrong about, or right about, is how many the example finds.
  const said = (pattern) => frames.find(({ caption }) => pattern.test(caption));
  assert.equal(wrongs(0), 2);
  assert.ok(said(/grader 1 is wrong about two agents\.$/) && said(/grader 2 is wrong about that agent\.$/));
  assert.ok(said(/^Grader 3 is right about all four agents/));
  // Grader 1 is the grader of Repeated Trials, which asks no more than this.
  assert.match(frames[0].caption, /^Grader 1 is the one used so far: it asks if `reports\/july\.md` is there\.$/);
  assert.match(read("examples/86_repeated_trials.py"), /return \[\] if REPORT in trial\.environment else \[/);
});

test("the Run trace shows one grader meet the four agents, and ends on how many it is wrong about", () => {
  graders.forEach((question, g) => {
    const played = events("final-state", { grader: String(g + 1) }).events;
    const verdicts = played.filter((event) => event.tag === "grader" && /^(passes|fails)/.test(event.label));
    assert.deepEqual(verdicts.map((event) => event.label), agents.map((_, n) => `${passes[g][n] ? "passes" : "fails"}${
      passes[g][n] === must(n) ? "" : ` · WRONG: it must ${must(n) ? "pass" : "fail"}`}`), question);
    // A verdict comes after what the agent did, one a phase, and the bar holds one for each agent by the end.
    assert.deepEqual(played.at(-1).bars.verdicts.map(({ actor }) => actor),
      agents.map((_, n) => (passes[g][n] === must(n) ? "you" : "error")));
    const receipts = g === 2 ? drawn[0] : july;
    assert.ok(played[0].label.startsWith(`receipts: hotel ${receipts.hotel} + train ${receipts.train} = ${sumOf(receipts)}`));
    assert.equal(played.at(-1).label, `grader ${g + 1}: wrong about ${wrongs(g)} of 4 agents`);
    // Only the agent that must pass opens the receipts, and it writes the sum of what it read.
    const reads = played.filter((event) => event.label.startsWith("tool_calls · read_file"));
    assert.equal(reads.length, 1);
    assert.ok(played.some((event) => event.label.includes(`"Total: ${sumOf(receipts)} EUR"`)));
  });
});

test("the page keeps to the grader: one figure, no name the lesson does not need, and a note that holds", () => {
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["flow"]);
  assert.equal(lesson.title, "Test the Grader");
  // The code's names stand in the code card alone, and the words of other lessons in those lessons.
  const film = ["1", "2", "3"].flatMap((grader) => events("final-state", { grader }).events
    .flatMap(({ label: line, note, tag }) => [line, note, tag ?? ""]));
  const said = [lesson.summary, lesson.takeaway, ...lesson.concepts.flatMap(({ title, text: note }) => [title, note]),
    ...["before", "deeper"].map((where) => text(leadIn("final-state", where))), ...frames.map(({ caption }) => caption),
    text(flowMarkup("final-state")), ...film].join(" ");
  for (const word of [/outcome check/i, /answer check/i, /environment/i, /getter/i, /\baudit/i, /failed_checks/, /harness/i,
    /fixture/i, /null agent/i, /the world/i, /\bpass@|pass\^/, /checker|checkpoint/i]) assert.doesNotMatch(said, word);
  // The first note's grader, which wants the exact words, passes the guess and fails the right report.
  const strict = lesson.concepts.find(({ title }) => title === "Too strict is wrong too").text;
  const [, wanted] = strict.match(/exact words “([^”]+)”/), [, right] = strict.match(/which says “([^”]+)”/);
  assert.deepEqual([wanted, right], [agents[GUESS][2], agents[SUM][2]]);
  assert.deepEqual(agents.map(([, , leaves]) => leaves === wanted), [false, false, true, false]);
  // Example 65 has the task nobody can do, and it stays one command away.
  assert.match(lesson.concepts.find(({ title }) => title === "A task nobody can do").text, /must say that the receipt is missing/);
  assert.deepEqual(lesson.moreExamples.map(({ example }) => example), ["uv run python -m examples.65_final_state"]);
  assert.equal(lesson.example, "uv run python -m examples.87_test_the_grader");
  // The chapter shows the example's output, every wrong verdict with it.
  const chapter = read("docs/phase25-benchmarks.md");
  graders.forEach((question, g) => assert.ok(chapter.includes(`grader ${g + 1}: ${question}\n`), question));
  assert.equal(chapter.match(/WRONG: it must fail/g).length, wrongs(0) + wrongs(1));
});

test("Go deeper shows three graders that were wrong, each by one of the kinds of agent the page tries", () => {
  assert.ok(leadIn("final-state", "deeper").includes("Real graders that were wrong"));
  const cases = [...section("Real graders that were wrong").figure.split("<tbody>")[1].matchAll(/<tr>(.*?)<\/tr>/g)]
    .map(([, cells]) => cells.split(/<\/t[hd]>/).slice(0, 3).map(text));
  assert.deepEqual(cases.map(([, , agent]) => agent),
    ["one that does nothing", "one that skips the work", "one that does the work"]);
  // The facts are the reference's, with their sources.
  const reference = read("docs/reference/benchmarks.md").replace(/\s+/g, " ");
  assert.match(cases[0][1], /^38% of the tasks cannot be done/);
  assert.match(reference, /passes the intentionally impossible tasks, 38% of the airline set/);
  assert.match(cases[1][1], /script that fitted no curve passed all 8; each curve is checked now$/);
  assert.match(reference, /"returned the expected defect ratio on all eight tasks without fitting the spectra/);
  assert.match(cases[2][1], /expected 96\.124991…, and marked 96\.12 as wrong$/);
  assert.match(reference, /penalized "96\.12" when expecting "96\.124991…"/);
});

test("Go deeper names each file once: the runtime's evaluation, then the example the code card shows", () => {
  // Every lesson's code link is a file of its own, never the example its run command names.
  for (const item of course.lessons) {
    const example = `examples/${item.example.match(/examples\.(\w+)/)[1]}.py`;
    assert.notEqual(item.source, example, item.id);
  }
  // The graders and their test are the example's; run_eval in evals.py runs the trials and calls the grader on each.
  assert.equal(lesson.source, "agent/ext/evaluation/evals.py");
  assert.match(read("agent/ext/evaluation/evals.py"), /def run_eval\([^)]*prepare=None, observe=None, grade=None\)/);
  assert.ok(lesson.code.every((reference) => reference.startsWith("examples/87_test_the_grader.py::")));
});
