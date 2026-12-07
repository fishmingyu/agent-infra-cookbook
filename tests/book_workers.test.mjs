// Parallel Workers plays examples/77_isolate_workers.py: four tasks, a worktree each, two harnesses at a time. What
// the film's workers say, the paths they may write and change, the file one of them should not have touched and the
// order the tasks end in are checked here against the example's script and against the lines tests/test_examples.py
// pins as its output.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { WORKERS } from "../book/learn/film-workers.mjs";
import { events } from "../book/learn/films.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const example = read("examples/77_isolate_workers.py");
const pinned = read("tests/test_examples.py");

test("the film's tasks, their files and what their workers say are the example's", () => {
  assert.ok(example.includes(`CAP = ${WORKERS.cap}`));
  for (const task of WORKERS.tasks) {
    const after = task.after ? `; after ${task.after.join(", ")}` : "";
    assert.ok(pinned.includes(`'task ${task.name}: writes ${task.writes.join(", ")}${after}'`), task.name);
    assert.ok(pinned.includes(`: ${task.changed.join(", ")} committed on its branch'`), task.name);
    for (const text of task.says) assert.ok(example.includes(`says("${text}")`), text);
  }
  assert.ok(pinned.includes(`'back to meals-total: it changed ${WORKERS.contract}, outside what its task may write'`));
  // The run starts from what Kim says and ends with the first sentence the orchestrator answers her.
  assert.ok(example.includes(`SAID = "${WORKERS.said}"`) && example.includes(`TOLD = "${WORKERS.told} `));
  const run = events("workers").events;
  assert.deepEqual([run[0].label, run[1].label, run.at(-1).label], [WORKERS.said, "tool_calls · run_tasks · 4 tasks", WORKERS.told]);
});

test("the film starts, sends back and ends the tasks in the order the example prints", () => {
  const run = events("workers");
  const labels = run.events.map((event) => event.label);
  // The example's lines, as the film's labels for the same steps.
  const printed = pinned.split("\n").map((line) => line.trim().replace(/^'|',?\]?$/g, ""));
  const steps = printed.flatMap((line) => {
    const start = line.match(/^start (\S+) in .*: (\d) of (\d) running$/);
    if (start) return [`start ${start[1]} · ${start[2]} of ${start[3]}`];
    const back = line.match(/^back to (\S+): /);
    if (back) return [`back to ${back[1]}`];
    const done = line.match(/^done (\S+) in \d turns?: /);
    return done ? [`commit on ${done[1]} → done`] : [];
  });
  assert.equal(steps.length, 9, steps.join("\n"));
  const at = steps.map((step) => labels.indexOf(step));
  assert.ok(at.every((index) => index >= 0) && at.every((index, i) => !i || index > at[i - 1]),
    `${steps.join("\n")}\n\n${labels.join("\n")}`);
});

test("never more harnesses run than the cap, and every task ends on a branch of its own", () => {
  const run = events("workers");
  for (const event of run.events) assert.ok(event.bars.places.length <= WORKERS.cap, event.label);
  assert.ok(run.events.some((event) => event.bars.places.length === WORKERS.cap));
  const end = run.events.at(-1);
  assert.deepEqual(end.bars.places, []);
  assert.deepEqual(end.bars.branches.map((part) => part.label).sort(), WORKERS.tasks.map((task) => task.name).sort());
  assert.equal(end.counter.value, "0 of 2 running");
  assert.equal(end.counter.detail, "4 of 4 tasks done");
  // The export task's worktree is made only once the three it is after are done.
  const labels = run.events.map((event) => event.label);
  const exported = labels.indexOf("git worktree add -b export");
  for (const name of WORKERS.tasks.at(-1).after) assert.ok(labels.indexOf(`commit on ${name} → done`) < exported, name);
});
