// Held-Out Tasks keeps the contract of agent/ext/improve/optimize.py, as examples/60_optimize_prompt.py runs it: the
// proposer reads only practice tasks that failed, a candidate is kept only if its practice score rises and its held-out
// score does not fall, and every candidate, kept or refused, is a line of the lineage, the loop's log. Its figure plays
// the two rounds of The Improvement Loop (tests/book_improve.test.mjs) again, with two tasks held out.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { OPTIMIZE_RUN, flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { events } from "../book/learn/films.mjs";
import { leadIn } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = course.lessons.find((item) => item.id === "optimize");
const frames = flowStages("optimize").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("optimize", s, frame) })));
const metric = (state, key) => state.metrics[key].join(" ").trim();
const shown = (state) => Object.keys(state.things).filter((key) => state.things[key].show);
// The scores examples/60_optimize_prompt.py prints for its three candidates (tests/test_examples.py pins them), and the
// tasks that passed as the figure counts them.
const PRINTED = { 0: ["0.33", "0.50"], 1: ["0.67", "1.00"], 2: ["1.00", "0.50"] };
const COUNTED = { 0: ["1 of 3", "1 of 2"], 1: ["2 of 3", "2 of 2"], 2: ["3 of 3", "1 of 2"] };
const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decode = (text) => text.replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity);
const ROW = /data-thing="(\w+)">([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g;
const figure = flowMarkup("optimize");
const rows = Object.fromEntries([...figure.matchAll(ROW)].map(([, key, row]) => [key, row]));
// A row's name, and its lines.
const from = (key) => decode(rows[key].match(/class="flow-source">([^<]*)</)[1]);
const lines = (key) => [...rows[key].split('class="flow-said-lines">')[1].matchAll(/<span[^>]*>([^<]*)<\/span>/g)]
  .map(([, line]) => decode(line).trim());
// The rows of a set of tasks that `state` shows, t the practice tasks and h the held-out ones.
const tasks = (state, set) => shown(state).filter((key) => new RegExp(`^${set}\\d`).test(key)).sort();
const loses = (set, n) => Object.values(OPTIMIZE_RUN[set]).filter(({ right, answers }) => answers[n] !== right);

test("the figure plays the same two rounds: candidate 1 is kept, and the copied answer is refused", () => {
  assert.deepEqual(flowStages("optimize").map((stage) => stage.name), ["Candidate 0", "Round 1", "Round 2"]);
  // The copy is the problem, up to the wrong answer it gives on a held-out task; its fix is the refusal that follows.
  assert.deepEqual(frames.filter((state) => state.stage === "Round 2").map((state) => state.tag),
    ["problem", "problem", "problem", "fix", "fix"]);
  assert.ok(frames.filter((state) => state.stage !== "Round 2").every((state) => !state.tag));
  for (const n of [0, 1, 2]) assert.deepEqual(["practice", "held"].map((set) => {
    const all = Object.values(OPTIMIZE_RUN[set]);
    return `${all.length - loses(set, n).length} of ${all.length}`;
  }), COUNTED[n]);
  // Candidate 0's two scores, then each candidate's change from the one kept, with the tone of a rise or a fall.
  const scored = (n) => frames.find((state) => metric(state, "version") === `candidate ${n}`
    && metric(state, "held").includes(n ? `→ ${COUNTED[n][1]}` : COUNTED[n][1]));
  assert.deepEqual([metric(scored(0), "practice"), metric(scored(0), "held")], COUNTED[0]);
  assert.deepEqual([metric(scored(1), "practice"), metric(scored(1), "held")], ["1 → 2 of 3 ok", "1 → 2 of 2 ok"]);
  assert.deepEqual([metric(scored(2), "practice"), metric(scored(2), "held")], ["2 → 3 of 3 ok", "2 → 1 of 2 bad"]);
  // The kept prompt is candidate 1's two lines; beside it the figure shows that prompt's own trials and scores.
  const last = frames.at(-1);
  assert.equal(metric(last, "kept"), "candidate 1 ok");
  assert.deepEqual(shown(last).filter((key) => /^p/.test(key)), ["p1", "p2"]);
  assert.deepEqual([metric(last, "practice"), metric(last, "held")], COUNTED[1]);
  assert.deepEqual([tasks(last, "t"), tasks(last, "h")], [["t0a", "t1b", "t2a"], ["h0a", "h1b"]]);
  // Its lines are lit as the agent's prompt, beside the product that The Improvement Loop's last step got wrong.
  assert.deepEqual(last.active, ["candidate", "p1", "p2"]);
  const product = OPTIMIZE_RUN.held["multiply-pairs"];
  assert.deepEqual([from("h1b"), lines("h1b"), last.things.h1b.is], [product.asks, ["21: passes"], "is-new"]);
  // A candidate is marked as it is written: the line it adds, the copied answer on the danger fill.
  for (const [key, is, n] of [["p2", "is-new", 1], ["p3", "is-stopped", 2]]) {
    const written = frames.find((state) => state.things[key].show);
    assert.deepEqual([written.things[key].is, metric(written, "version")], [is, `candidate ${n}`]);
    assert.ok(written.active.includes("writes"));
  }
});

test("a candidate is decided once both sets are scored, and kept if practice rose and held-out did not fall", () => {
  for (const n of [1, 2]) {
    const decided = frames.findIndex((state) => state.things[`l${n}`].show);
    const scored = ["practice", "held"].map((set, at) => frames.findIndex((state) =>
      metric(state, "version") === `candidate ${n}` && metric(state, set).includes(`→ ${COUNTED[n][at]}`)));
    assert.ok(scored[0] >= 0 && scored[1] > scored[0] && decided > scored[1], `candidate ${n}`);
    // Until then the prompt kept is the one before it.
    for (const state of frames.slice(0, decided).filter((each) => metric(each, "version") === `candidate ${n}`))
      assert.equal(metric(state, "kept"), `candidate ${n - 1}`, state.caption);
    assert.equal(metric(frames[decided], "kept"), "candidate 1");
    assert.equal(lines(`l${n}`).at(-1), n === 1 ? "kept" : "refused");
  }
});

test("the proposer reads practice tasks that failed, and no step hands it a held-out one", () => {
  // Nothing but the Archive's line reaches the Proposer: no line joins it to the Grader, which runs both sets.
  assert.deepEqual([...figure.matchAll(/<path data-edge="([^"]+)"/g)].map(([, id]) => id),
    ["writes", "tried", "score", "start"]);
  const reads = frames.filter((state) => state.active.includes("start"));
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0].active.filter((key) => /^[pth]\d/.test(key)), ["p1", "t1a", "t2a"]);
  for (const state of frames.filter((each) => each.active.includes("proposer")))
    assert.ok(!state.active.some((key) => /^h/.test(key)), state.caption);
  // A held-out task had failed too by then, and is not among what it reads.
  assert.deepEqual([reads[0].things.h1a.show, lines("h1a")], [true, ["10: fails, 21 is right"]]);
  // The panels say it over their rows, and both stand from the first step, where neither set has run.
  for (const name of ["Practice Tasks, Read by the Proposer", "Held-Out Tasks, Hidden From the Proposer"])
    assert.ok(figure.includes(name), name);
  assert.ok(frames.every((state) => !state.hide.length));
  assert.deepEqual([tasks(frames[0], "t"), tasks(frames[0], "h")], [[], []]);
});

test("every candidate, the refused one too, becomes a line of the log", () => {
  const last = frames.at(-1);
  assert.deepEqual(["l0", "l1", "l2"].map((key) => last.things[key].show), [true, true, true]);
  // A line is written once its candidate is decided, kept on the new fill and refused on the danger fill.
  for (const [key, is] of [["l0", "is-new"], ["l1", "is-new"], ["l2", "is-stopped"]]) {
    const written = frames.find((state) => state.things[key].show);
    assert.ok(written.active.includes("score") && written.things[key].is === is, key);
  }
  assert.match(lessonResourcesMarkup(lesson), /lineage\.jsonl/);
  const written = lesson.resources.find((block) => block.kind === "specimen").parts[0].code.split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(written.map(({ id, parent, accepted }) => [id, parent, accepted]),
    [[0, null, true], [1, 0, true], [2, 1, false]]);
  assert.deepEqual(written.map(({ search, held_out }) => [search.toFixed(2), held_out.toFixed(2)]),
    Object.values(PRINTED));
});

test("the page opens on the loop’s line that kept the copied answer, and says the two sets before its figure", () => {
  const before = leadIn("optimize", "before");
  assert.equal(before.match(/class="is-listed">([^<]*)</)[1].trim(), "if good_enough(score, parent):");
  const [trouble, sets] = ["A higher score, a worse agent", "Two sets of tasks"].map((title) => before.indexOf(title));
  assert.ok(trouble >= 0 && sets > trouble);
  // Each set is named in the section that says what the proposer reads of it, and nowhere before that.
  for (const name of ["ractice tasks", "eld-out tasks"]) assert.ok(before.search(name) > sets, name);
  const said = ["Practice tasks</th>", "Their score must rise", "Held-out tasks</th>",
    "Never reads one, so it cannot copy their answers", "Their score must not fall"]
    .map((words) => before.indexOf(words, sets));
  assert.ok(said.every((at, n) => at > (said[n - 1] ?? 0)), String(said));
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["flow", "specimen"]);
});

test("the film plays the example's run, and with no held-out task the copied answer is kept", () => {
  const two = events("optimize", { heldOut: "two" }).events;
  const tagged = (run, tag) => run.filter((event) => event.tag === tag).map((event) => event.label);
  assert.deepEqual(tagged(two, "rule"), ["practice 1 → 2 of 3 rose · held-out 1 → 2 of 2 did not fall",
    "practice 2 → 3 of 3 rose · held-out 2 → 1 of 2 fell"]);
  assert.deepEqual(tagged(two, "log"),
    ["log += candidate 0 · kept", "log += candidate 1 · kept", "log += candidate 2 · refused"]);
  assert.deepEqual(two.at(-1).bars.log.map((segment) => segment.label), ["0 kept", "1 kept", "2 refused"]);
  assert.equal(two.at(-1).label, "prompt now: candidate 1");
  // The proposer's request for a candidate is sent before any held-out score of that candidate.
  const asked = two.findIndex((event) => event.label.startsWith("proposer reads"));
  assert.equal(tagged(two.slice(0, asked), "held-out").length, 1);
  const none = events("optimize", { heldOut: "none" }).events;
  assert.deepEqual(tagged(none, "held-out"), []);
  assert.equal(none.at(-1).label, "prompt now: candidate 2");
  assert.deepEqual(tagged(none, "log").map((label) => label.split(" · ")[1]), ["kept", "kept", "kept"]);
});

// The examples run offline with the standard library; python3 is skipped only where it is missing.
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: new URL("../", import.meta.url), encoding: "utf8",
      timeout: 60000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

test("the figure's scores, reasons, prompt and last step are what examples/60_optimize_prompt.py prints", (t) => {
  const out = python(["-m", "examples.60_optimize_prompt"]);
  if (out === null) return t.skip("python3 is not installed");
  const printed = {}, passed = {}, reasons = [], changes = [];
  let id;
  for (const line of out.split("\n")) {
    const candidate = line.match(/^candidate (\d+): (.*)$/);
    if (candidate) {
      id = candidate[1];
      changes.push(candidate[2]);
    }
    const score = line.match(/^ {2}(search|held-out) +([\d.]+) {2}passed: (.*)$/);
    if (score) {
      (printed[id] ??= []).push(score[2]);
      (passed[id] ??= []).push(score[3].split(", "));
    }
    const reason = line.match(/^ {2}(kept|refused): (.*)$/);
    if (reason) reasons.push(reason.slice(1));
  }
  assert.deepEqual(printed, PRINTED);
  // The tasks that passed are those the figure counts.
  for (const [n, sets] of Object.entries(passed)) ["practice", "held"].forEach((set, at) => {
    const all = Object.entries(OPTIMIZE_RUN[set]);
    assert.deepEqual(all.filter(([, { right, answers }]) => answers[n] === right).map(([name]) => name), sets[at]);
    assert.equal(`${sets[at].length} of ${all.length}`, COUNTED[n][at]);
  });
  // Each candidate adds one line to the one it came from: the prompt's panel holds them, numbered.
  assert.deepEqual(changes, OPTIMIZE_RUN.prompt);
  OPTIMIZE_RUN.prompt.forEach((text, n) => {
    const [, number, line] = decode(rows[`p${n + 1}`])
      .match(/<span class="flow-ln">(\d+)<\/span><span>([^<]*)<\/span>/);
    assert.deepEqual([number, line.replace(/\n +/g, " ")], [String(n + 1), text]);
  });
  // The archive's rows say of each candidate what the example's reason does: each score, whether it rose or fell, and
  // what became of it.
  reasons.forEach(([verdict, reason], n) => {
    const moved = [/search [\d.]+ → [\d.]+ (rose)/, /held-out ([\d.]+) → ([\d.]+) (did not fall|fell)/]
      .map((pattern) => reason.match(pattern));
    const [practice, held] = moved[0] ? [", rose", moved[1][3] === "fell" ? ", fell" : ", rose"] : ["", ""];
    if (held === ", rose") assert.ok(Number(moved[1][2]) > Number(moved[1][1]));
    assert.deepEqual([from(`l${n}`), ...lines(`l${n}`)],
      [`candidate ${n}`, `practice ${COUNTED[n][0]}${practice}`, `held-out ${COUNTED[n][1]}${held}`, verdict]);
  });
  // optimize returns the best candidate kept; the example makes it the agent's prompt and asks for the product, as the
  // figure's last step says.
  const [, best] = out.match(/^prompt now: candidate (\d+)$/m);
  assert.equal(metric(frames.at(-1), "kept"), `candidate ${best} ok`);
  const product = OPTIMIZE_RUN.held["multiply-pairs"];
  assert.ok(out.trimEnd()
    .endsWith(`asked for ${product.asks}, which is ${product.right}, it answers ${product.answers[best]}`));
  assert.ok(frames.at(-1).caption.includes(`Candidate ${best} stays the prompt`)
    && frames.at(-1).caption.endsWith(`the agent says ${product.answers[best]}.`));
});

test("each set's rows are its trials, and the proposer's requests hold what the figure says it reads", (t) => {
  // The example's run with the proposer's requests kept, then each candidate's trials on both sets.
  const script = `import json, tempfile
from pathlib import Path
from agent import Agent, ScriptedClient
from agent.ext.evaluation.evals import load_tasks, run_eval
from agent.ext.improve.optimize import optimize, read_lineage
from examples._offline import product_rules_fixture, prompt_proposer_chat
sent = []
def chat(messages, **kwargs):
    sent.append(json.loads(messages[-1]["content"]))
    return prompt_proposer_chat(messages, **kwargs)
search, held = (load_tasks(Path(f"evals/products-{name}.json")) for name in ("search", "held-out"))
agent = Agent.from_files(model="offline", system_prompt="Use the arithmetic tools. Return only the final integer.",
                         compact_at=None)
with tempfile.TemporaryDirectory() as folder:
    lineage = Path(folder) / "lineage.jsonl"
    optimize(agent, search, held, lineage=lineage, rounds=2, fixture=product_rules_fixture, client=ScriptedClient(chat))
    prompts = [candidate.prompt for candidate in read_lineage(lineage)]
trials = {"practice": {}, "held": {}}
for prompt in prompts:
    agent.system_prompt = prompt
    for name, tasks in (("practice", search), ("held", held)):
        for summary in run_eval(agent, tasks, fixture=product_rules_fixture).tasks:
            trial = summary.trials[0]
            trials[name].setdefault(summary.task, []).append([trial.answer, trial.outcome, trial.failed_checks])
asks = {task.id: task.prompt for task in [*search, *held]}
print(json.dumps({"sent": sent, "prompts": prompts, "trials": trials, "asks": asks}))`;
  const out = python(["-c", script]);
  if (out === null) return t.skip("python3 is not installed");
  const { sent, prompts, trials, asks } = JSON.parse(out);
  assert.deepEqual(prompts, OPTIMIZE_RUN.prompt.map((_, n) => OPTIMIZE_RUN.prompt.slice(0, n + 1).join("\n")));
  // Each task's row holds what it asks and, for each candidate, the trial's answer with what its check makes of it.
  for (const [set, letter] of [["practice", "t"], ["held", "h"]]) {
    assert.deepEqual(Object.keys(trials[set]), Object.keys(OPTIMIZE_RUN[set]));
    Object.entries(OPTIMIZE_RUN[set]).forEach(([task, { asks: asked, right, answers, requests }], at) => {
      assert.equal(asks[task], `Compute ${asked}. Return only the final integer.`);
      assert.deepEqual(trials[set][task].map(([answer]) => answer), answers, task);
      trials[set][task].forEach(([answer, outcome, failed], n) => {
        assert.equal(outcome, answer === null ? "budget_exceeded" : answer === right ? "passed" : "failed");
        assert.deepEqual(failed, outcome === "failed" ? [`equals '${right}'`] : []);
        const row = tasks(frames.find((state) => state.things[`l${n}`].show), letter)[at];
        assert.deepEqual([from(row), ...lines(row)], [requests ? `${asked}, in ${requests} requests` : asked,
          outcome === "passed" ? `${answer}: passes` : `${answer ?? "no answer"}: fails, ${right} is right`]);
      });
    });
  }
  // Two requests, each with the prompt kept so far and only the practice tasks it failed; nothing was refused before.
  assert.equal(sent.length, 2);
  assert.deepEqual(sent.map((request) => request.system_prompt), [prompts[0], prompts[1]]);
  assert.deepEqual(sent.map((request) => request.not_kept), [[], []]);
  assert.deepEqual(sent.map((request) => request.failed.map(({ task }) => task)),
    [0, 1].map((n) => Object.keys(OPTIMIZE_RUN.practice).filter((task) => loses("practice", n)
      .includes(OPTIMIZE_RUN.practice[task]))));
  assert.ok(!Object.keys(OPTIMIZE_RUN.held).some((task) => JSON.stringify(sent).includes(task)));
  // Each failed task comes with the answer its check wants, as the page's table says, and the line copied into
  // candidate 2 holds the one that the second request gave.
  for (const { task, checks } of sent.flatMap((request) => request.failed))
    assert.deepEqual(checks, [`equals '${OPTIMIZE_RUN.practice[task].right}'`]);
  assert.ok(prompts[2].endsWith(`answer ${sent[1].failed[0].checks[0].match(/'(\d+)'/)[1]}.`));
});
