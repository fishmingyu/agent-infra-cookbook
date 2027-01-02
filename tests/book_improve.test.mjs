// The Improvement Loop opens Self-Improvement: nine lines of a loop, its four parts, and a map of the line that each
// later lesson changes. Its figure and its film play examples/60_optimize_prompt.py --no-held-out, where three tasks
// alone decide which candidate is kept: so an answer that the proposer copied out of a failed task is kept with a
// perfect score, and another product comes out wrong. tests/book_optimize.test.mjs does the same for Held-Out Tasks.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { events } from "../book/learn/films.mjs";
import { OPTIMIZE_RUN, flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { improvementLoop, leadIn } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = course.lessons.find((item) => item.id === "improve");
const frames = flowStages("improve").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("improve", s, frame) })));
const metric = (state, key) => state.metrics[key].join(" ").trim();
const shown = (state) => Object.keys(state.things).filter((key) => state.things[key].show);
const marked = (state) => shown(state).filter((key) => /is-new|is-stopped/.test(state.things[key].is));
const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decode = (text) => text.replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity);
const ROW = /data-thing="(\w+)">([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g;
const rows = Object.fromEntries([...flowMarkup("improve").matchAll(ROW)].map(([, key, row]) => [key, row]));
const from = (key) => decode(rows[key].match(/class="flow-source">([^<]*)</)[1]);
const line = (key) => decode(rows[key].match(/class="flow-said-lines"><span[^>]*>([^<]*)</)[1]);
const loopLines = (figure) => [...figure.matchAll(/<(?:span|code)(?: class="is-listed")?>([^<]+)</g)]
  .map(([, text]) => decode(text));

test("the page says the loop in nine lines, each in words, then its four parts, and plays them in two rounds", () => {
  const said = [...leadIn("improve", "before")
    .matchAll(/<span style="--in: (\d)"><code>([^<]*)<\/code><small>([^<]*)<\/small><\/span>/g)];
  // The lines are the shared ones that each later lesson shows with its own line marked.
  assert.deepEqual(said.map(([, , code]) => decode(code)), loopLines(improvementLoop()));
  assert.equal(said.length, 9);
  // On a phone a line's words stand under it, as far in as its code.
  assert.ok(said.every(([, far, code, words]) => words.trim() && code.search(/\S/) === Number(far)));
  assert.match(read("book/learn/lead-ins.css"),
    /is-said > span \{ grid-template-columns: calc\(var\(--in\) \* 1ch\) minmax\(0, 1fr\)/);
  const [terms, figure, map] = lesson.resources;
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["terms", "flow", "comparison"]);
  // The terms are the four boxes of the ring, under the ring's own names, each with its name in the nine lines.
  const ring = [...flowMarkup("improve").matchAll(/data-part="(proposer|candidate|grader|archive)"/g)]
    .map(([, id]) => id);
  assert.deepEqual(terms.items.map(([term]) => term.split(": ")[0].toLowerCase()).sort(), ring.sort());
  for (const [term] of terms.items) for (const [, name] of term.matchAll(/`(\w+)(?:\(\))?`/g))
    assert.ok(loopLines(improvementLoop()).some((code) => new RegExp(`\\b${name}\\b`).test(code)), term);
  assert.ok(terms.items.every(([term]) => term.includes(": `")));
  // Once on the page it says that a scripted model plays the proposer, and what the run cannot show.
  assert.match(figure.note, /^A scripted model plays .*\. It cannot show that a real model improves this way\.$/);
  assert.equal((lessonResourcesMarkup(lesson).match(/scripted model/gi) ?? []).length, 1);
  assert.deepEqual(flowStages("improve").map((stage) => [stage.name, stage.tag]),
    [["Candidate 0", ""], ["Change", ""], ["Grade", ""], ["Keep", ""], ["Round 2", ""]]);
  assert.equal(map.title, "One loop, and what each lesson changes");
});

test("the map names the line that each later lesson of the stage changes, and links to the lesson", () => {
  const map = lesson.resources.at(-1), stage = course.lessons.filter((item) => item.group === lesson.group);
  const later = stage.slice(stage.indexOf(lesson) + 1);
  assert.equal(map.rows.length, later.length);
  map.rows.forEach(([name, here, there], n) => {
    assert.ok(there.startsWith(`**[${later[n].title}](#/lesson/${later[n].id}/0).** `), there);
    const changed = name.match(/^`(\w+)`/)[1];
    assert.ok(loopLines(improvementLoop()).some((text) => new RegExp(`\\b${changed}\\b`).test(text)), changed);
    assert.ok(here.trim());
    // Where that lesson marks a line of the loop, it is the line named here.
    const own = leadIn(later[n].id, "before").match(/<span class="is-listed">([^<]*)</)?.[1];
    if (own) assert.match(own, new RegExp(`\\b${changed}\\b`), later[n].id);
  });
});

test("only the score decides: candidate 1 is kept, and so is candidate 2, whose line is a copied answer", () => {
  const scores = [0, 1, 2].map((n) =>
    Object.values(OPTIMIZE_RUN.practice).filter(({ right, answers }) => answers[n] === right).length);
  assert.deepEqual(scores, [1, 2, 3]);
  for (const [n, key] of ["l0", "l1", "l2"].entries()) {
    const kept = frames.findIndex((state) => state.things[key].show);
    const graded = frames.findIndex((state) => metric(state, "version") === `candidate ${n}`
      && new RegExp(`\\b${scores[n]} of 3`).test(metric(state, "passed")));
    // Scored first, then kept, in the step that lights the line from the Grader to the Archive.
    assert.ok(graded >= 0 && kept > graded, `candidate ${n}`);
    assert.ok(frames[kept].active.includes("score") && frames[kept].things[key].is === "is-new");
    assert.equal(metric(frames[kept], "kept"), `candidate ${n}`);
    assert.ok(n === 0 || metric(frames[kept - 1], "kept") === `candidate ${n - 1}`);
    assert.deepEqual([from(key), line(key)], [`candidate ${n}`, `passes ${scores[n]} of 3: kept`]);
  }
  // The line that gives every product one answer is on the danger fill as it is written, and where the harm shows.
  const last = frames.at(-1);
  assert.deepEqual(frames.filter((state) => state.things.p3.is === "is-stopped").map((state) => frames.indexOf(state)),
    [frames.findIndex((state) => state.things.p3.show), frames.length - 1]);
  assert.ok(frames.filter((state) => state.things.p3.show).every((state) => state.tag === "problem"));
  // The page ends on a product that no task asks for: the score is perfect and the answer wrong.
  assert.deepEqual([metric(last, "passed"), metric(last, "kept")], ["3 of 3", "candidate 2"]);
  assert.ok(last.things.other.show && !frames.at(-2).things.other.show);
  const product = OPTIMIZE_RUN.held["multiply-pairs"];
  assert.deepEqual([from("other"), line("other")],
    [product.asks, `${product.answers[2]}: wrong, ${product.right} is right`]);
  assert.ok(!Object.values(OPTIMIZE_RUN.practice).some(({ asks }) => asks === product.asks));
});

test("a round goes once round the ring: the proposer reads, a candidate is written, tried, scored and kept", () => {
  const lanes = [...flowMarkup("improve").matchAll(/<path data-edge="([^"]+)"/g)].map(([, id]) => id);
  assert.deepEqual(lanes, ["writes", "tried", "score", "start"]);
  const taken = (state) => lanes.filter((id) => state.active.includes(id));
  const trip = frames.map(taken).filter((ids) => ids.length).map((ids) => ids.join());
  const round = ["start", "writes", "tried", "score"];
  assert.deepEqual(trip, ["tried", "score", ...round, ...round]);
  // The proposer reads the prompt kept last and the tasks it failed, with the answer each check wants.
  const reads = frames.filter((state) => state.active.includes("proposer") && !state.active.includes("writes"));
  const [first, , second] = reads;
  const tasks = (state) => state.active.filter((key) => /^t/.test(key));
  assert.deepEqual([first.active.filter((key) => /^p\d/.test(key)), tasks(first)], [["p1"], ["t1a", "t2a"]]);
  assert.deepEqual(tasks(second), ["t2a"]);
  for (const key of ["t1a", "t2a"]) assert.match(line(key), /: fails, 45 is right$/);
  // A candidate is the prompt it came from with one more line.
  for (const [key, before] of [["p2", ["p1"]], ["p3", ["p1", "p2"]]]) {
    const written = frames.find((state) => state.things[key].show);
    assert.ok(written.active.includes("writes") && before.every((each) => written.things[each].show));
    assert.deepEqual(marked(written), [key]);
  }
});

test("the film plays the same run, and with one round it stops at the candidate that multiplies", () => {
  const two = events("improve", { rounds: "2" }).events, one = events("improve", { rounds: "1" }).events;
  const tagged = (run, tag) => run.filter((event) => event.tag === tag).map((event) => event.label);
  assert.deepEqual(tagged(two, "grader"), [1, 2, 3].map((n) => `grader: ${n} of 3 tasks pass`));
  assert.deepEqual(tagged(two, "rule"), ["1 → 2 of 3 · the score rose", "2 → 3 of 3 · the score rose"]);
  assert.deepEqual(tagged(two, "log"), [0, 1, 2].map((n) => `log += candidate ${n} · kept`));
  assert.deepEqual(two.at(-1).bars.log.map((segment) => segment.label), ["0 kept", "1 kept", "2 kept"]);
  const ends = (run) => [...tagged(run, "result"), ...tagged(run, "answer")];
  assert.deepEqual(ends(two), ["prompt now: candidate 2", "(1 + 2) * (3 + 4) → 45"]);
  assert.deepEqual(ends(one), ["prompt now: candidate 1", "(1 + 2) * (3 + 4) → 21"]);
  const added = two.filter((event) => /^candidate \d: \+ /.test(event.label))
    .map((event) => event.label.split(": + ")[1]);
  assert.deepEqual(added, OPTIMIZE_RUN.prompt.slice(1));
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

test("the figure's scores, lines and last answer are what examples/60_optimize_prompt.py --no-held-out prints", (t) => {
  const out = python(["-m", "examples.60_optimize_prompt", "--no-held-out"]);
  if (out === null) return t.skip("python3 is not installed");
  const printed = [...out.matchAll(/^candidate (\d): (.*)\n {2}search +([\d.]+) {2}passed: (.*)\n {2}(\w+): (.*)$/gm)];
  assert.deepEqual(printed.map(([, id, added]) => [id, added]),
    OPTIMIZE_RUN.prompt.map((text, n) => [String(n), text]));
  printed.forEach(([, id, , score, passed, verdict], n) => {
    const names = passed.split(", ");
    assert.deepEqual([verdict, line(`l${n}`)], ["kept", `passes ${names.length} of 3: kept`]);
    assert.equal((names.length / 3).toFixed(2), score);
    // Each task's row says what the printed line says of it.
    for (const [t, task] of Object.keys(OPTIMIZE_RUN.practice).entries()) {
      const state = frames.find((each) => each.things[`l${id}`].show);
      const row = shown(state).find((key) => key.startsWith(`t${t}`));
      assert.equal(/: passes$/.test(line(row)), names.includes(task), `${task}, candidate ${n}`);
    }
  });
  // The example asks the agent it is left with for the product of the last step.
  const product = OPTIMIZE_RUN.held["multiply-pairs"];
  assert.match(out, /^prompt now: candidate 2$/m);
  assert.ok(out.trimEnd()
    .endsWith(`asked for ${product.asks}, which is ${product.right}, it answers ${product.answers[2]}`));
});

test("each answer is the trial's own, and the sentences say how the agent got it", (t) => {
  const script = `import json
from pathlib import Path
from agent import Agent
from agent.ext.evaluation.evals import load_tasks, run_eval
from examples._offline import product_rules_fixture
lines = ${JSON.stringify(OPTIMIZE_RUN.prompt)}
tasks = load_tasks(Path("evals/products-search.json"))
agent = Agent.from_files(model="offline", compact_at=None)
runs = []
for n in range(len(lines)):
    agent.system_prompt = "\\n".join(lines[:n + 1])
    report = run_eval(agent, tasks, fixture=product_rules_fixture)
    trials = {summary.task: summary.trials[0] for summary in report.tasks}
    runs.append({task: {"answer": trial.answer, "outcome": trial.outcome,
                        "requests": trial.turns,
                        "called": [call["function"]["name"] for message in trial.messages
                                   for call in message.get("tool_calls") or []]} for task, trial in trials.items()})
print(json.dumps(runs))`;
  const out = python(["-c", script]);
  if (out === null) return t.skip("python3 is not installed");
  const runs = JSON.parse(out), tasks = JSON.parse(read("evals/products-search.json")).tasks;
  for (const { id, prompt, max_turns: most, expect } of tasks) {
    const task = OPTIMIZE_RUN.practice[id];
    assert.equal(prompt, `Compute ${task.asks}. Return only the final integer.`);
    assert.deepEqual(expect, [{ type: "equals", value: task.right }]);
    assert.deepEqual(runs.map((run) => run[id].answer), task.answers, id);
    // A task's row names its limit where that limit ends its trial.
    assert.equal(runs.some((run) => run[id].outcome === "budget_exceeded"), "requests" in task);
    if (task.requests) assert.equal(task.requests, most);
  }
  // “Asked for a product, the agent adds: it answers 14.” “The third task is the same product in at most two requests.
  // The agent needs three, so it has no answer.”
  const [start, multiplies, copied] = runs;
  assert.deepEqual([start.multiply.called, start.multiply.answer], [["add", "add", "add"], "14"]);
  assert.equal(OPTIMIZE_RUN.practice["multiply-tight"].asks, OPTIMIZE_RUN.practice.multiply.asks);
  assert.deepEqual([start.multiply.requests, start["multiply-tight"].requests, start["multiply-tight"].outcome],
    [3, 2, "budget_exceeded"]);
  // “The agent multiplies now, but two requests are still too few for the third task.”
  assert.deepEqual(multiplies.multiply.called, ["add", "add", "multiply"]);
  assert.ok(multiplies.multiply.requests > 2 && multiplies["multiply-tight"].outcome === "budget_exceeded");
  // “All three tasks pass: a product gets 45 at once, with no tool call.”
  for (const id of ["multiply", "multiply-tight"])
    assert.deepEqual([copied[id].requests, copied[id].called], [1, []], id);
});
