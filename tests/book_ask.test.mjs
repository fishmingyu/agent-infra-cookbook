// Ask and Wake plays examples/79_call_orchestrator.py: three tasks, one harness at a time, two workers that
// ask and are parked. The questions, the answers and what the film's workers say are checked here against the
// example's script, and the order of its steps against the lines tests/test_examples.py pins as its output.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ASK } from "../book/learn/film-ask.mjs";
import { events } from "../book/learn/films.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const example = read("examples/79_call_orchestrator.py");
const pinned = read("tests/test_examples.py");
const asking = ASK.tasks.filter((task) => task.question);

test("the film's tasks, their questions, the answers and what their workers say are the example's", () => {
  assert.ok(example.includes(`cap=${ASK.cap},`));
  // Each task may write its directory and its tests, in the order the film's tasks come.
  assert.ok(example.includes('"writes": [f"{kind}/*", f"tests/test_{kind}.py"]'));
  const kinds = ASK.tasks.map((task) => `"${task.name.replace("-total", "")}"`).join(", ");
  assert.ok(example.includes(`for kind in (${kinds})]`), kinds);
  for (const task of ASK.tasks) {
    for (const text of task.says) assert.ok(example.includes(`says("${text}")`), text);
  }
  assert.deepEqual(asking.map((task) => task.name), ["travel-total", "meals-total"]);
  for (const task of asking) {
    assert.ok(example.includes(`"${task.name}": "${task.question}"`), task.question);
    assert.ok(example.includes(`"${task.name}": "${task.answer}"`), task.answer);
    assert.ok(pinned.includes(`${task.name} asked kim and ended its turn (${task.name}-1): ${task.question}`), task.name);
  }
  // One asks through the MCP tool and one through the program, as the example's first line says.
  assert.ok(pinned.includes("'travel-total can call the MCP tool ask; meals-total can run the program ask.py in its shell'"));
  assert.deepEqual(asking.map((task) => task.way), ["tool", "program"]);
  // What Kim says, what the orchestrator passes to her, what she replies and what it tells her at the end.
  for (const [name, text] of [["SAID", ASK.said], ["REPLIED", ASK.replied], ["TOLD", ASK.told]]) {
    assert.ok(example.includes(`${name} = "${text}"`), name);
  }
  assert.ok(example.includes(`PASSED = ("${ASK.passed} `));
  const labels = events("ask").events.map((event) => event.label);
  const at = [ASK.said, "tool_calls · run_tasks · 3 tasks", ASK.passed, ASK.replied, "tool_calls · answer ×2",
    "tool_calls · run_tasks · no new task", ASK.told].map((label) => labels.indexOf(label));
  assert.ok(at[0] === 0 && at.every((index, i) => !i || index > at[i - 1]) && at.at(-1) === labels.length - 1, at.join(" "));
});

test("the film starts, parks, wakes and ends the tasks in the order the example prints", () => {
  const labels = events("ask").events.map((event) => event.label);
  const from = pinned.indexOf("def test_call_orchestrator_example");
  const printed = pinned.slice(from, pinned.indexOf("\n\n\n", from)).split("\n")
    .map((line) => line.trim().replace(/^'|',?\]?$/g, "").trim());
  const steps = printed.flatMap((line) => {
    const [, verb, name] = line.match(/^(start|wake|done) (\S+?)(?: in its session.*)?$/) ?? [];
    if (verb) return [verb === "done" ? `commit on ${name} → done` : `${verb} ${name}`];
    const asked = line.match(/^(\S+) asked kim and ended its turn/);
    return asked ? [`park ${asked[1]}`] : [];
  });
  assert.equal(steps.length, 10, steps.join("\n"));
  const at = steps.map((step) => labels.indexOf(step));
  assert.ok(at.every((index) => index >= 0) && at.every((index, i) => !i || index > at[i - 1]),
    `${steps.join("\n")}\n\n${labels.join("\n")}`);
});

test("a parked task holds no place, and every task ends on a branch of its own", () => {
  const run = events("ask");
  for (const event of run.events) assert.ok(event.bars.places.length <= ASK.cap, event.label);
  // While both workers wait for Kim, nothing runs, and the third task is already done.
  const waiting = run.events.find((event) => event.label === "→ 2 tasks asked · 1 done");
  assert.deepEqual(waiting.bars.places, []);
  assert.deepEqual(waiting.bars.parked.map((part) => part.label), asking.map((task) => task.name));
  assert.deepEqual(waiting.bars.branches.map((part) => part.label), ["lodging-total"]);
  // No worker is woken before Kim has answered it.
  const labels = run.events.map((event) => event.label);
  for (const task of asking) {
    assert.ok(labels.indexOf(`${task.name}-1: ${task.answer}`) < labels.indexOf(`wake ${task.name}`), task.name);
  }
  const end = run.events.at(-1);
  assert.deepEqual([end.bars.places, end.bars.parked], [[], []]);
  assert.deepEqual(end.bars.branches.map((part) => part.label).sort(), ASK.tasks.map((task) => task.name).sort());
  assert.equal(end.counter.detail, "0 parked · 3 of 3 tasks done");
});
