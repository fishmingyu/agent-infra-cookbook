// Optimize the Prompt keeps the contract of agent/ext/improve/optimize.py, as examples/60_optimize_prompt.py runs it: the
// reflection reads only failed search trials, a candidate is kept only if the search split rises and the held-out
// split does not fall, and every candidate, kept or not, is a line of the lineage. The figure's panels hold the
// example's own rows: the prompt's lines, each split's trials, what each reflection request sends and the lineage.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { OPTIMIZE_RUN, flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { events } from "../book/learn/films.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { plain } from "../book/learn/text.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = course.lessons.find((item) => item.id === "optimize");
const frames = flowStages("optimize").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("optimize", s, frame) })));
const atEnd = (name) => frames.filter((state) => state.stage === name).at(-1);
const metric = (state, key) => state.metrics[key].join(" ").trim();
const shown = (state) => Object.keys(state.things).filter((key) => state.things[key].show);
// The scores examples/60_optimize_prompt.py prints for its three candidates (tests/test_examples.py pins them).
const PRINTED = { 0: ["0.33", "0.50"], 1: ["0.67", "1.00"], 2: ["1.00", "0.50"] };
const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decode = (text) => text.replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity);
const ROW = /data-thing="(\w+)">([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g;
const rows = Object.fromEntries([...flowMarkup("optimize").matchAll(ROW)].map(([, key, row]) => [key, row]));
// A row's name, and its lines as one text, a line that goes on joined to the one before it.
const from = (key) => decode(rows[key].match(/class="flow-source">([^<]*)</)[1]);
const lines = (key) => [...(rows[key].split('class="flow-said-lines">')[1] ?? "").matchAll(/<span[^>]*>([^<]*)<\/span>/g)]
  .map(([, line]) => decode(line).trim()).join(" ");
const firstShowing = (key) => frames.find((state) => state.things[key].show);

test("the figure plays the example's two rounds: the multiply rule is kept, the memorized answer rejected", () => {
  assert.deepEqual(flowStages("optimize").map((stage) => [stage.name, stage.tag]),
    [["Run", ""], ["Reflect", ""], ["Keep", ""], ["Overfit", "problem"], ["Reject", "fix"]]);
  assert.deepEqual(OPTIMIZE_RUN.scores, Object.values(PRINTED));
  // Candidate 0's scores, then each candidate's change from the kept prompt, with the gate's tone.
  assert.deepEqual([metric(atEnd("Run"), "search"), metric(atEnd("Run"), "held")], PRINTED[0]);
  assert.deepEqual([metric(atEnd("Keep"), "search"), metric(atEnd("Keep"), "held")],
    [`${PRINTED[0][0]} → ${PRINTED[1][0]} ok`, `${PRINTED[0][1]} → ${PRINTED[1][1]} ok`]);
  const rejected = frames.find((state) => state.things.p3.is === "is-stopped");
  assert.deepEqual([metric(rejected, "search"), metric(rejected, "held")],
    [`${PRINTED[1][0]} → ${PRINTED[2][0]} ok`, `${PRINTED[1][1]} → ${PRINTED[2][1]} bad`]);
  assert.equal(rejected.stage, "Reject");
  // The kept prompt is candidate 1's two lines; beside it the figure shows that prompt's own trials and scores.
  const last = frames.at(-1);
  assert.equal(metric(last, "kept"), "candidate 1 ok");
  assert.ok(last.things.p1.show && last.things.p2.show && !last.things.p3.show);
  // Its lines are lit as the agent's prompt, and the frame names the tiles of the candidate and the prompt kept, so a
  // phone shows them with the prompt's panel under them (tests/book_evidence_figures.test.mjs keeps them in the room).
  assert.deepEqual([last.active, last.about], [["optimizer", "p1", "p2"], ["candidate", "kept"]]);
  assert.deepEqual([metric(last, "search"), metric(last, "held")], PRINTED[1]);
  assert.deepEqual(shown(last).filter((key) => /^[sh][A-Z]\d$/.test(key)).sort(), ["hA0", "hM1", "sA0", "sM1", "sT0"]);
  // Each candidate under test is the line it adds to the prompt, on the new fill while its splits run.
  for (const [key, n] of [["p2", 1], ["p3", 2]]) {
    const trying = frames.filter((state) => state.things[key].is === "is-new");
    assert.ok(trying.length >= 3 && trying.every((state) => metric(state, "candidate") === String(n)), key);
  }
});

test("a candidate is kept only once both splits are scored, and only if search rose and held-out did not fall", () => {
  const kept = frames.findIndex((state) => metric(state, "kept") === "candidate 1");
  const scored = frames.findIndex((state) => metric(state, "held").startsWith("0.50 → 1.00"));
  assert.ok(scored >= 0 && kept > scored, "kept after its held-out score");
  assert.equal(frames[kept].stage, "Keep");
  // While a candidate is under test, the kept prompt is still the one before it.
  for (const state of frames.filter((each) => metric(each, "candidate") === "2")) {
    assert.equal(metric(state, "kept"), "candidate 1", state.caption);
  }
  assert.equal(metric(frames.find((state) => metric(state, "candidate") === "1"), "kept"), "candidate 0");
});

test("the reflection reads the failed search trials and no held-out task", () => {
  // The Model Client is reached only from Optimize, by a request and its reply: no line joins it to the Evaluation.
  const lanes = [...flowMarkup("optimize").matchAll(/<path data-edge="([^"]+)"/g)].map(([, id]) => id);
  assert.deepEqual(lanes, ["prompt", "trials", "request", "reply", "append"]);
  const requests = frames.filter((state) => state.active.includes("request"));
  for (const state of requests) assert.ok(state.active.includes("optimizer") && !state.active.includes("evaluation"));
  // Each request's rows are the prompt kept so far and the search trials it failed, never a held-out task.
  assert.deepEqual(requests.map((state) => shown(state).filter((key) => /^q/.test(key))), [["q1", "qM", "qT1"], ["q2", "qT2"]]);
  const held = Object.keys(OPTIMIZE_RUN.held);
  for (const key of ["qM", "qT1", "qT2"]) {
    assert.equal(from(key), "failed");
    assert.ok(!held.some((task) => lines(key).includes(`"${task}"`)), key);
  }
  // A held-out trial that failed too is marked beside the first request, and is not among its rows.
  const unsent = frames.find((state) => state.about.includes("hM0"));
  assert.deepEqual([unsent.stage, unsent.things.hM0.is], ["Reflect", "is-stopped"]);
});

test("every candidate, the rejected one too, becomes a line of the lineage", () => {
  const last = frames.at(-1);
  assert.deepEqual(["l0", "l1", "l2"].map((key) => last.things[key].show), [true, true, true]);
  // A line is appended once its candidate is decided, kept on the new fill and rejected on the danger fill.
  for (const [key, is] of [["l0", "is-new"], ["l1", "is-new"], ["l2", "is-stopped"]]) {
    const written = firstShowing(key);
    assert.ok(written.active.includes("append") && written.things[key].is === is, key);
  }
  const specimen = lessonResourcesMarkup(lesson);
  assert.match(specimen, /lineage\.jsonl/);
  const written = lesson.resources.find((block) => block.kind === "specimen").parts[0].code.split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(written.map(({ id, parent, accepted }) => [id, parent, accepted]), [[0, null, true], [1, 0, true], [2, 1, false]]);
  assert.deepEqual(written.map(({ search, held_out }) => [search.toFixed(2), held_out.toFixed(2)]), Object.values(PRINTED));
});

test("the terms the figure names stand before it", () => {
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["terms", "flow", "specimen"]);
  const terms = lesson.resources[0].items.map(([term]) => term);
  for (const term of ["Search split", "Held-out split", "The rule", "The lineage"]) assert.ok(terms.includes(term), term);
});

test("the film plays the example's run, and without a held-out split the memorized answer is kept", () => {
  const checked = events("optimize", { heldOut: "checked" }).events;
  const gates = checked.filter((event) => event.tag === "rule").map((event) => event.label);
  assert.deepEqual(gates, ["0.33 → 0.67 rose · held-out 0.50 → 1.00 held", "0.67 → 1.00 rose · held-out 1.00 → 0.50 fell"]);
  assert.deepEqual(checked.filter((event) => event.tag === "lineage").map((event) => event.label),
    ["lineage += candidate 0 · kept", "lineage += candidate 1 · kept", "lineage += candidate 2 · rejected"]);
  assert.deepEqual(checked.at(-1).bars.lineage.map((segment) => segment.label), ["0 kept", "1 kept", "2 rejected"]);
  assert.equal(checked.at(-1).label, "prompt now: candidate 1");
  // The reflection's requests are sent before any held-out score of their candidate.
  const reflect = checked.findIndex((event) => event.label.startsWith("reflect"));
  assert.ok(checked.slice(0, reflect).filter((event) => event.tag === "held-out").length === 1);
  const none = events("optimize", { heldOut: "none" }).events;
  assert.ok(!none.some((event) => event.tag === "held-out"));
  assert.equal(none.at(-1).label, "prompt now: candidate 2");
  assert.deepEqual(none.filter((event) => event.tag === "lineage").map((event) => event.label.split(" · ")[1]),
    ["kept", "kept", "kept"]);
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

test("the figure's scores, reasons, prompt and last frame are what examples/60_optimize_prompt.py prints", (t) => {
  const out = python(["-m", "examples.60_optimize_prompt"]);
  if (out === null) return t.skip("python3 is not installed");
  const printed = {}, reasons = [], changes = [];
  let id;
  for (const line of out.split("\n")) {
    const candidate = line.match(/^candidate (\d+): (.*)$/);
    if (candidate) {
      id = candidate[1];
      changes.push(candidate[2]);
    }
    const split = line.match(/^ {2}(search|held-out) +([\d.]+) /);
    if (split) (printed[id] ??= []).push(split[2]);
    const reason = line.match(/^ {2}((?:kept|rejected): .*)$/);
    if (reason) reasons.push(reason[1]);
  }
  assert.deepEqual(printed, PRINTED);
  // Each candidate adds one line to the one it came from: the prompt's panel holds them, numbered.
  assert.deepEqual(changes, OPTIMIZE_RUN.prompt);
  OPTIMIZE_RUN.prompt.forEach((text, n) => {
    const [, number, line] = decode(rows[`p${n + 1}`]).match(/<span class="flow-ln">(\d+)<\/span><span>([^<]*)<\/span>/);
    assert.deepEqual([number, line.replace(/\n +/g, " ")], [String(n + 1), text]);
  });
  // The lineage's rows are the reasons the example prints, a clause to a line.
  assert.deepEqual(reasons, OPTIMIZE_RUN.lineage);
  OPTIMIZE_RUN.lineage.forEach((reason, n) => assert.deepEqual([from(`l${n}`), lines(`l${n}`)], [`candidate ${n}`, reason]));
  // optimize puts the agent's own prompt back and returns the best candidate kept; the example sets that one, as the
  // figure's last frame says.
  const [, best] = out.match(/^prompt now: candidate (\d+)$/m);
  assert.equal(metric(frames.at(-1), "kept"), `candidate ${best} ok`);
  assert.equal(plain(frames.at(-1).caption), `optimize returns candidate ${best}; the example makes it the agent’s prompt.`);
});

test("each split's rows are its trials, and each request's rows what the reflection sends", (t) => {
  // The example's run with the reflection's requests kept, then each candidate's trials on both splits.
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
trials = {"search": {}, "held": {}}
for prompt in prompts:
    agent.system_prompt = prompt
    for split, tasks in (("search", search), ("held", held)):
        for summary in run_eval(agent, tasks, fixture=product_rules_fixture).tasks:
            trial = summary.trials[0]
            trials[split].setdefault(summary.task, []).append([trial.answer, trial.outcome, trial.failed_checks])
print(json.dumps({"sent": sent, "prompts": prompts, "trials": trials}))`;
  const out = python(["-c", script]);
  if (out === null) return t.skip("python3 is not installed");
  const { sent, prompts, trials } = JSON.parse(out);
  assert.deepEqual(prompts, OPTIMIZE_RUN.prompt.map((_, n) => OPTIMIZE_RUN.prompt.slice(0, n + 1).join("\n")));
  // Each task's trial under each candidate: its answer, then its outcome with the checks it failed.
  for (const split of ["search", "held"]) {
    const runs = Object.fromEntries(Object.entries(trials[split]).map(([task, each]) => [task, each.map(([answer, outcome,
      failed]) => [answer, failed.length ? `${outcome}: ${failed.join(", ")}` : outcome])]));
    assert.deepEqual(runs, OPTIMIZE_RUN[split], split);
  }
  // A split's rows show them, a task's answer over its outcome.
  assert.deepEqual([from("sM0"), lines("sM0")], ["multiply", `answer "14" failed: equals '45'`]);
  assert.deepEqual([from("sT0"), lines("sT0")], ["multiply-tight", "answer null budget_exceeded"]);
  assert.deepEqual([from("hM2"), lines("hM2")], ["multiply-pairs", `answer "45" failed: equals '21'`]);
  // Two requests, each with the prompt kept so far and only failed search trials; nothing was rejected before them.
  assert.equal(sent.length, 2);
  assert.deepEqual(sent.map((request) => request.system_prompt), [prompts[0], prompts[1]]);
  assert.deepEqual(sent.map((request) => request.not_kept), [[], []]);
  const search = Object.keys(OPTIMIZE_RUN.search);
  assert.ok(sent.every((request) => request.failed.every((failure) => search.includes(failure.task))));
  // The figure shows of each failure its task, its checks, its answer, and what failed: a check, or an error.
  assert.deepEqual(sent.map((request) => request.failed.map(({ task, checks, answer, failed_checks: failed, error }) =>
    ({ task, checks, answer, ...(failed.length ? { failed_checks: failed } : { error }) }))), OPTIMIZE_RUN.failed);
  assert.equal(lines("qM"), `"task": "multiply" "checks": ["equals '45'"] "answer": "14" "failed_checks": ["equals '45'"]`);
  assert.equal(lines("qT2"), `"task": "multiply-tight" "checks": ["equals '45'"] "answer": null `
    + `"error": "agent did not finish within 2 model turns"`);
  // The error is MaxTurnsExceeded's own text, which counts model requests as turns: the step where multiply-tight
  // first runs out names its max_turns, 2, as model requests, so the error the reflection sends reads as that.
  assert.match(read("agent/errors.py"), /f"agent did not finish within \{max_turns\} model turns"/);
  const tight = JSON.parse(read("evals/products-search.json")).tasks.find((task) => task.id === "multiply-tight");
  const first = frames.find((state) => state.things.sT0.show && state.things.sT0.is === "is-stopped");
  assert.equal(plain(first.caption),
    `multiply-tight uses up max_turns, ${tight.max_turns} model requests: search scores 0.33.`);
  assert.equal(lines("q1"), JSON.stringify(prompts[0]));
  assert.equal(lines("q2"), JSON.stringify(prompts[1]).replace("\\n", "\\n "));
  // The answer copied into candidate 2 is the one the second request's check expects.
  assert.ok(prompts[2].endsWith(`answer ${sent[1].failed[0].checks[0].match(/'(\d+)'/)[1]}.`));
});
