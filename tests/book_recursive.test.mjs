// Recursive Self-Improvement plays examples/85_improve_the_proposer.py on the stage's ring: each proposer rewrites the
// agent's prompt twice from the same start, the agent takes the exam, and the proposer that was kept writes the next.
// The run itself is asked what each request of the task with two requests did and what the agent answered in the exam.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { PROPOSERS } from "../book/learn/film-recursive.mjs";
import { events } from "../book/learn/films.mjs";
import { RECURSIVE_RUN, flowMarkup, flowMotionPlan, flowStages, flowState } from "../book/learn/flow.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { studyFor } from "../book/learn/studies.mjs";
import { plain } from "../book/learn/text.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = course.lessons.find((item) => item.id === "recursive");
const frames = (options) => flowStages("recursive").flatMap((stage, s) => [...Array(stage.frames).keys()].map((frame) =>
  ({ stage: stage.name, ...flowState("recursive", s, frame, options) })));
const played = frames();
const metric = (state, key) => state.metrics[key].join(" ").trim();
const shown = (state) => Object.keys(state.things).filter((key) => state.things[key].show);
// Who stands in a part of the ring: the proposer that writes, the one that is tried and the one that was kept.
const held = (state, ...keys) => keys.filter((key) => state.things[key].show);

// The example, with what its one-line report leaves out: under each prompt the calls each reply of a trial asks for,
// watched as the scripted model gives them, since a run that stops at its limit keeps no reply it could not answer.
const RUN = `
import json
from agent import Agent, ScriptedClient
from agent.ext.evaluation.evals import load_tasks, run_eval
from agent.ext.improve.optimize import REFLECT
from agent.ext.improve.proposer import improve_proposer
from examples._offline import product_rules_fixture, proposer_chat
example = __import__("importlib").import_module("examples.85_improve_the_proposer")
search, held_out, exam = (load_tasks(example.EVALS / f"products-{s}.json") for s in ("search", "held-out", "exam"))
agent = Agent.from_files(model="offline", system_prompt=example.START, compact_at=None)
made = improve_proposer(agent, search, held_out, exam, generations=2, rounds=2, fixture=product_rules_fixture,
                        client=ScriptedClient(proposer_chat))
def trials(tasks, prompt):
    agent.system_prompt = prompt
    asked = {}
    def watched(task, trial):
        respond = product_rules_fixture(task, trial)
        def reply(messages, **options):
            said = respond(messages, **options)
            calls = json.loads(said)["choices"][0]["message"].get("tool_calls") or []
            asked.setdefault(task.id, []).append([
                f"{c['function']['name']}({', '.join(str(v) for v in json.loads(c['function']['arguments']).values())})"
                for c in calls])
            return said
        return reply
    return [{"id": task.task, "answer": task.trials[0].answer, "passed": task.trials[0].outcome == "passed",
             "calls": asked[task.task]} for task in run_eval(agent, tasks, fixture=watched).tasks]
tight = [task for task in search if task.max_turns == 2]
print(json.dumps({"start": example.START, "reflect": REFLECT, "tight": [tight[0].prompt, tight[0].max_turns],
  "exam": [[task.prompt, task.max_turns] for task in exam],
  "before": trials(tight, made[0].prompt), "after": trials(tight, made[1].prompt),
  "proposers": [{"id": p.id, "parent": p.parent, "instructions": p.instructions, "kept": p.accepted, "reason": p.reason,
    "exam": p.exam, "sat": trials(exam, p.prompt), "rewrites": [[r.prompt, r.accepted, r.reason] for r in p.rewrites]}
    for p in made]}))
`;
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: new URL("../", import.meta.url), encoding: "utf8",
      timeout: 60000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
const printed = python(["-c", RUN]), run = printed && JSON.parse(printed);

test("the figure's proposers, rewrites, requests and exam are the example's own", { skip: !run }, () => {
  const { prompt, instructions, rewrites, tight, exam, passed, kept } = RECURSIVE_RUN;
  assert.equal(prompt, run.start);
  // Proposer 0's instructions are the ones a person wrote for optimize(); each later one adds a line to its writer's.
  assert.equal(run.proposers[0].instructions, run.reflect);
  assert.ok(run.reflect.startsWith(instructions[0]), run.reflect);
  const added = run.proposers.slice(1).map(({ parent, instructions: text }) =>
    text.slice(run.proposers[parent].instructions.length).trim());
  assert.deepEqual(added, instructions.slice(1));
  assert.deepEqual(run.proposers.map(({ parent }) => parent), [null, 0, 1]);
  // A proposer's row says under its name who wrote it.
  const rows = [...flowMarkup("recursive").matchAll(/>(proposer \d) <small>by ([^<]+)<\/small>/g)];
  assert.deepEqual([...new Set(rows.map(([, name, by]) => `${name}: ${by}`))], run.proposers.map(({ id, parent }) =>
    `proposer ${id}: ${parent === null ? "a person" : `proposer ${parent}`}`));
  assert.deepEqual(run.proposers.map((each) => each.kept), kept);
  assert.deepEqual(run.proposers.map((each) => each.sat.filter((trial) => trial.passed).length), passed);
  // Each rewrite is the prompt it starts from, with the line it adds and without the one it drops.
  for (const [n, { rewrites: made }] of run.proposers.entries()) {
    let from = prompt;
    for (const [at, [text, accepted, reason]] of made.entries()) {
      const { adds, drops, kept: stays, why } = rewrites[n][at];
      assert.equal(text, [...from.split("\n").filter((line) => line !== drops), adds].join("\n"), `${n}: ${adds}`);
      assert.equal(accepted, stays, `${n}: ${adds}`);
      // The reason a row gives in words: the held-out tasks fell, or the practice tasks did not rise.
      if (!stays)
        assert.match(reason, why.includes("held-out") ? /rose; held-out .* fell$/ : /^search .* did not rise$/);
      if (stays) from = text;
    }
  }
  // The task with two requests: its calls under the prompt that fails it, and under the one that passes.
  assert.ok(run.tight[0].includes(tight.task) && run.tight[1] === tight.requests);
  assert.deepEqual([run.before[0].calls, run.before[0].answer, run.before[0].passed], [tight.before, null, false]);
  assert.equal(tight.before.length, tight.requests);
  assert.deepEqual([run.after[0].calls, run.after[0].answer, run.after[0].passed],
    [[...tight.after, []], tight.answer, true]);
  // The exam: what each task asks, the limit of the last, and each agent's answers.
  exam.forEach(([asks, answers], t) => {
    assert.ok(run.exam[t][0].includes(asks), asks);
    assert.deepEqual(run.proposers.map((each) => each.sat[t].answer), answers, asks);
  });
  assert.deepEqual(run.exam.map(([, turns]) => turns === 2), [false, false, true]);
});

test("the run trace's rewrites, reasons and scores are the example's own", { skip: !run }, () => {
  for (const [n, made] of run.proposers.entries()) {
    const told = PROPOSERS[n];
    assert.equal(told.adds.replaceAll("’", "'"), n ? RECURSIVE_RUN.instructions[n] : "");
    assert.deepEqual(told.rewrites.map(([, kept, reason]) => [kept, reason.replace("practice", "search")]),
      made.rewrites.map(([, kept, reason]) => [kept, reason]), `proposer ${n}`);
    assert.deepEqual(told.rewrites.map(([rule]) => rule), RECURSIVE_RUN.rewrites[n].map(({ adds }) => adds));
    assert.deepEqual([told.passed, told.exam], [RECURSIVE_RUN.passed[n], made.exam.toFixed(2)]);
  }
  const { events: told } = events("recursive");
  assert.deepEqual(told.filter((event) => ["kept", "refused"].includes(event.tag)).map((event) => event.label),
    ["kept = proposer 0", run.proposers[1].reason, run.proposers[2].reason]);
  assert.equal(told.at(-1).label, "best: proposer 1");
});

test("every proposer gets the same start: the first prompt alone, no rewrite or exam left from the one before", () => {
  const starts = played.filter((state, n) => state.things.g0.show && !played[n - 1]?.things.g0.show);
  assert.deepEqual(starts.map((state) => metric(state, "candidate")), ["proposer 0", "proposer 1", "proposer 2"]);
  // Proposer 1's first frame shows the prompt it starts from, and nothing of proposer 0's work but its row.
  const [, second] = starts;
  assert.deepEqual(shown(second).filter((key) => /^(s0|r|t|x)/.test(key)), ["s0"]);
  assert.equal(second.things.s0.is, "is-new");
  // No exam row of an earlier proposer stands while a later one is still at practice.
  for (const state of played.filter((each) => each.things.g0.show))
    assert.ok(!shown(state).some((key) => key.startsWith("x")), state.caption);
});

test("the exam decides which proposer is kept, and comes after both rewrites", () => {
  const passes = (n) => `${RECURSIVE_RUN.passed[n]} of ${RECURSIVE_RUN.exam.length}`;
  const decided = played.filter((state, n) => metric(state, "exam") !== "—"
    && metric(state, "exam") !== metric(played[n - 1], "exam"));
  assert.deepEqual(decided.map((state) => [metric(state, "exam"), metric(state, "kept")]),
    [[passes(0), "proposer 0"], [`${passes(0)} → ${passes(1)} ok`, "proposer 1 ok"],
      [`${passes(1)} → ${passes(2)} bad`, "proposer 1"]]);
  for (const state of decided) {
    assert.ok(state.things.g1.show && state.active.includes("score"), state.caption);
    assert.ok(shown(state).includes("r1") && shown(state).some((key) => /^r2/.test(key)), state.caption);
  }
  // A proposer's row gains its exam in the frame that decides, and the archive holds the one that is kept.
  assert.deepEqual(decided.map((state) => shown(state).filter((key) => /^p\dx$/.test(key)).at(-1)),
    ["p0x", "p1x", "p2x"]);
  assert.deepEqual(decided.map((state) => held(state, "k0", "k1")), [["k0"], ["k1"], ["k1"]]);
});

test("the proposer that was kept goes up the ring from the archive, and writes the next one", () => {
  // A person, then the two kept ones, stand in the Proposer; the three proposers, in order, in the Candidate.
  const order = (...keys) => played.flatMap((state) => held(state, ...keys))
    .filter((key, n, all) => key !== all[n - 1]);
  assert.deepEqual(order("person", "w0", "w1"), ["person", "w0", "w1"]);
  assert.deepEqual(order("c0", "c1", "c2"), ["c0", "c1", "c2"]);
  for (const layout of ["wide", "phone"]) {
    const each = frames({ layout });
    for (const [name, kept] of [["w0", "k0"], ["w1", "k1"]]) {
      // It comes out of the kept one's place and lands in the Proposer as the line from the Archive reaches it.
      const n = each.findIndex((state) => state.things[name].show);
      const { things: { [name]: moved }, lanes: { start } } = flowMotionPlan("recursive", n - 1, n, "play", { layout });
      assert.deepEqual([moved.kind, moved.from, moved.to],
        ["emerge", each[n].things[kept].at, each[n].things[name].at]);
      assert.ok(start.draw && each[n].things[kept].show && moved.land === start.land, `${layout}: ${name}`);
    }
  }
  const recursive = played.find((state) => state.things.w1.show);
  assert.match(recursive.caption, /makes the loop recursive\.$/);
  assert.deepEqual(recursive.active, ["archive", "start", "proposer", "writes", "candidate"]);
});

test("the page says the trouble, the one line that changes and how three things called self-improvement differ", () => {
  // The trouble and then the two loops stand before the figure; one section more stands under Go deeper.
  const [opening, loops, ...deeper] = leadSections("recursive");
  assert.deepEqual([loops.title, ...deeper.map(({ title }) => title)],
    ["One loop inside another", "What the evidence says so far"]);
  assert.match(plain(opening.text), new RegExp("^In Held-Out Tasks the proposer copied the answer 45 into the prompt, "
    + "and would do so again in round 3: its instructions do not forbid it\\."));
  assert.match(opening.figure, /<span class="is-listed"> {4}child = propose\(parent, log\)<\/span>/);
  assert.match(opening.figure, /until now.*the same proposer in every round.*here.*the proposer that was kept last/s);
  // The figure's panels carry the names the table gives the loops.
  assert.match(loops.figure, /Inner loop.*Outer loop.*the agent’s prompt.*the proposer’s instructions/s);
  for (const name of ["Outer Loop: the Proposers", "Inner Loop: the Agent’s Prompt", "The Exam: Three New Tasks"])
    assert.ok(flowMarkup("recursive").includes(name), name);
  const table = lesson.resources.find((block) => block.kind === "comparison");
  assert.equal(table.title, "Three things people call self-improvement");
  assert.deepEqual(table.rows.map(([name]) => name),
    ["A loop repeats", "The loop is recursive", "A model builds the next model"]);
  // What the page says of other systems is what the chapter and the guide say, with its "in part" and its numbers.
  const chapter = read("docs/phase29-recursive-improvement.md").replace(/\s+/g, " ");
  const guide = read("docs/self-improving-agents.md").replace(/\s+/g, " ");
  const page = plain(lessonResourcesMarkup(lesson).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
  assert.match(chapter, /\| In part: the agent makes each edit, and a fixed step tells it what to edit \|/);
  assert.match(page, /The Darwin Gödel Machine edits its own code, but a fixed step picks what to edit\./);
  assert.match(chapter, /neither lab says that it has reached it/);
  assert.match(page, /Neither OpenAI nor Anthropic says it has reached this\./);
  assert.match(chapter, /The paper calls such loops "a practical form of recursive self-improvement"/);
  // Whether it helps is the research case's to say, in the guide's numbers.
  assert.match(studyFor("recursive").finding, new RegExp("Of 26 that say their proposer got better, only 4 compare the "
    + "new one with the old from the same start, on the same budget\\. In 3 of those the new one did better, and the "
    + "fourth was mixed\\."));
  assert.match(guide, /coded the full text of 114 studies/);
  assert.match(guide,
    /Of the 26 that claim a better improvement procedure, 23 report a related comparison, and 4 compare /);
  assert.match(guide,
    /Of the audit's four comparisons, three favored the later improver, .*? and the fourth, .*? was mixed\./);
  // More rounds of the same proposer write the same line again, as the chapter says.
  assert.match(chapter, /More rounds do not help in that example: .*? writes the same line again/);
  assert.ok(flowMarkup("recursive").includes("Three Proposers, One Exam"));
});

test("a third round of the same proposer writes the same rewrite again", { skip: !run }, () => {
  const again = JSON.parse(python(["-c", `
import json, tempfile
from pathlib import Path
from agent import Agent, ScriptedClient
from agent.ext.evaluation.evals import load_tasks
from agent.ext.improve.optimize import optimize, read_lineage
from examples._offline import product_rules_fixture, prompt_proposer_chat
example = __import__("importlib").import_module("examples.60_optimize_prompt")
search, held_out = (load_tasks(example.EVALS / f"products-{s}.json") for s in ("search", "held-out"))
agent = Agent.from_files(model="offline", system_prompt=example.START, compact_at=None)
with tempfile.TemporaryDirectory() as folder:
    lineage = Path(folder) / "lineage.jsonl"
    optimize(agent, search, held_out, lineage=lineage, rounds=3, fixture=product_rules_fixture,
             client=ScriptedClient(prompt_proposer_chat))
    print(json.dumps([[c.prompt, c.accepted] for c in read_lineage(lineage)]))`]));
  const [, , second, third] = again;
  assert.equal(third[0], second[0]);
  assert.ok(second[0].endsWith("answer 45.") && !second[1] && !third[1]);
});
