// Merge Queue plays examples/78_merge_queue.py and Cross-Harness Conversation plays examples/81_switch_harnesses.py.
// What the films' reviewer and owners say, and the order of their steps, are checked here against the examples'
// scripts and against the lines tests/test_examples.py pins as their output.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { QUEUE } from "../book/learn/film-integrate.mjs";
import { LIMIT, SECOND, shown } from "../book/learn/film-switch.mjs";
import { events } from "../book/learn/films.mjs";
import { SWITCH, SWITCH_COLD, seen } from "../book/learn/sketches.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const pinned = read("tests/test_examples.py");
const printed = (name) => pinned.slice(pinned.indexOf(`def ${name}`)).split("\n\n\n")[0].split("\n")
  .map((line) => line.trim().replace(/^\[?['"]|['"],?\]?$/g, "").trim());

test("the queue's film says what the example's reviewer and owners say, and moves in the order it prints", () => {
  const example = read("examples/78_merge_queue.py");
  assert.match(example, new RegExp(`^TRIES = ${QUEUE.tries}\\b`, "m"));
  assert.ok(example.includes(`-B check.py`) && QUEUE.check === "python -B check.py");
  // Each task may write its directory and its tests, in the order the candidates come.
  assert.ok(example.includes('"writes": [f"{kind}/*", f"tests/test_{kind}.py"]'));
  const kinds = QUEUE.candidates.map((task) => `"${task.name.replace("-total", "")}"`).join(", ");
  assert.ok(example.includes(`for kind in (${kinds})]`), kinds);
  for (const task of QUEUE.candidates) {
    for (const answer of task.reviews) assert.ok(example.includes(`"${answer}"`), answer);
    if (task.fixed) assert.ok(example.includes(`says("${task.fixed}")`), task.fixed);
  }
  const lines = printed("test_merge_queue_example");
  assert.ok(lines.some((line) => line.includes(QUEUE.failure)));
  // A row of the log shows a reviewer's answer up to its first comma.
  const said = events("integrate").events.filter((event) => /^(approve|reject): /.test(event.label)).map((event) => event.label);
  assert.deepEqual(said, ["travel-total", "travel-total", "lodging-total", "meals-total", "meals-total"].map((name, at, all) => {
    const task = QUEUE.candidates.find((candidate) => candidate.name === name);
    return task.reviews[all.slice(0, at).filter((earlier) => earlier === name).length].split(",")[0];
  }));
  const steps = lines.flatMap((line) => {
    const [, verb, name, tried] = line.match(/^(review|check|back to|merged) ([a-z-]+)(?:, (try \d of \d))?/) ?? [];
    return verb ? [verb === "back to" ? `back to ${name} · ${tried}` : `${verb} ${name}`] : [];
  });
  assert.equal(steps.length, 14, steps.join("\n"));
  const run = events("integrate");
  const labels = run.events.map((event) => event.label).filter((label) => /^(review|check|back to|merged) /.test(label));
  assert.deepEqual(labels, steps);
  // One branch is in progress at a time, and a merge is on the queue's branch only after its check.
  for (const event of run.events) {
    assert.ok(event.bars.station.length + event.bars.owner.length <= 1, event.label);
    const merged = run.events.slice(0, run.events.indexOf(event) + 1).filter((earlier) => earlier.label.startsWith("merged ")).length;
    assert.equal(event.bars.queue.length, merged, event.label);
  }
  const failed = run.events.find((event) => event.actor === "error");
  assert.deepEqual(failed.bars.queue.map((part) => part.label), ["travel-total", "lodging-total"]);
  assert.deepEqual(run.events.at(-1).bars.queue.map((part) => part.label), QUEUE.candidates.map((task) => task.name));
  // The queue runs between what Kim says to the orchestrator and the first sentence it answers her.
  assert.ok(example.includes(`"${QUEUE.said}"]`) && example.includes(`"${QUEUE.told} `));
  assert.deepEqual([run.events[0].label, run.events[1].label, run.events.at(-1).label], [QUEUE.said, "tool_calls · merge", QUEUE.told]);
  assert.deepEqual(run.phases.map((phase) => phase.title), ["Review", "Merge", "Check", "Back"]);
});

test("the conversation's film sends each harness what the example sends it, and each session holds what it was sent", () => {
  const lines = printed("test_switch_harnesses_example");
  const run = events("switch");
  const labels = run.events.map((event) => event.label);
  SWITCH.forEach((turn, at) => {
    const answer = shown(turn.answer);
    assert.ok(turn.answer.startsWith(answer.replace("…", "")), answer);
    assert.ok(labels.includes(turn.question) && labels.includes(answer), `turn ${at + 1}`);
    assert.ok(labels.indexOf(turn.question) < labels.indexOf(answer), `turn ${at + 1}`);
    assert.ok(labels.indexOf(answer) < labels.indexOf(`turn ${at + 1} → the record`), `turn ${at + 1}`);
  });
  // The prompts the film names are the example's: what each carried, and its size.
  for (const [number, carries] of [[1, "the question alone"], [2, "the question alone"], [5, "turns 2, 3, 4, then the question"],
    [6, "turn 5, then the question"]]) {
    const size = SWITCH[number - 1].size;
    assert.ok(labels.includes(`prompt: ${carries} · ${size} characters`), `turn ${number}`);
    assert.ok(lines.some((line) => line.startsWith(`turn ${number}, `) && line.endsWith(`, ${size} characters`)
      && line.includes(carries.replace(", then the question", ""))), `turn ${number}`);
  }
  assert.ok(labels.includes("missed: turns 1, 2, 3, 4 · kept: turns 2, 3, 4"));
  // Kim's fifth sentence names the harness, and the orchestrator writes the question that goes to it.
  assert.ok(read("examples/81_switch_harnesses.py").includes(`SECOND = "${SECOND}"`));
  const second = labels.indexOf(SECOND);
  assert.deepEqual(labels.slice(second, second + 2), [SECOND, SWITCH[4].question]);
  assert.ok(read("examples/81_switch_harnesses.py").includes(`LIMIT = ${LIMIT}`));
  assert.ok(run.events.some((event) => event.note.includes(`${SWITCH_COLD} characters`)));
  for (const [label, verb] of [["Claude Code starts session-1", "claude starts session-1"], ["Codex starts session-2", "codex starts session-2"],
    ["Claude Code resumes session-1", "claude resumes session-1"]]) {
    assert.ok(labels.includes(label) && lines.some((line) => line.includes(verb)), label);
  }
  // At the end the record holds six turns; each session holds the turns it ran and the ones it was sent.
  const end = run.events.at(-1);
  const held = (key) => end.bars[key].map((part) => Number(part.label.replace("turn ", "")));
  assert.deepEqual(held("record"), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(held("claude"), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(held("codex"), [2, 3, 4, 5]);
  assert.deepEqual(end.bars.claude.filter((part) => part.actor === "session").map((part) => part.label), ["turn 5"]);
  assert.equal(end.counter.detail, `cursor: Claude Code ${seen("claude", 6)} · Codex ${seen("codex", 6)}`);
  assert.deepEqual(run.phases.map((phase) => phase.title), ["Record", "Cursor", "Missed turns", "Back again"]);
});
