// The Steering lesson keeps the contract of agent/loop.py and agent/ext/long_running/inputs.py: a steering input joins the
// history after the tool batch in progress is recorded and before the next request; a follow-up waits for a final
// answer; each boundary takes at most one input. Its figure, its requests to scale and its film are checked here
// against the runtime's code and against example 38 run for real.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { events } from "../book/learn/films.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = course.lessons.find((item) => item.id === "steering");
const diagram = lessonDiagrams.steering;
const frames = diagram.stages.flatMap((stage) => stage.frames);
const states = frames.map((_, index) => lessonDiagramState("steering", index));
const cell = (id) => diagram.cells.find((item) => item.id === id);
const end = (id) => cell(id).column + cell(id).span;

// The examples run offline with the standard library; python3 is skipped only where it is missing.
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 30000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

test("the runtime selects steering only before a request, and steering then one follow-up when idle", () => {
  const loop = read("agent/loop.py");
  const method = (name) => { const at = loop.indexOf(`    def ${name}(`); return loop.slice(at, loop.indexOf("\n    def ", at)); };
  const run = method("run");
  // Steering is selected at the top of a turn, before its request; a batch is recorded whole before the next turn.
  const turn = run.slice(run.indexOf("for turn in range(1, self.max_turns + 1):"));
  assert.ok(turn.indexOf("yield from self._begin_turn(run, input_ready)") < turn.indexOf("yield from self._send(run, request)"));
  assert.ok(method("_begin_turn").includes('self._inputs(run, "request")'));
  const execute = loop.slice(loop.indexOf("    def _execute("), loop.indexOf("    def _call("));
  assert.ok(execute.indexOf("self._commit(run, batch)") < execute.indexOf("return batch"));
  // Input waiting for an answer is selected only once a reply with no calls is committed.
  const answered = turn.slice(turn.indexOf("if not calls:"), turn.indexOf("for call in calls:"));
  assert.ok(answered.indexOf("self._commit(run, [response.message])") < answered.indexOf('self._inputs(run, "idle")'));
  assert.ok(answered.includes('self._inputs(run, "idle")') && !turn.slice(turn.indexOf("for call in calls:")).includes("_inputs("));
  const inputs = read("agent/ext/long_running/inputs.py");
  const select = inputs.slice(inputs.indexOf("    def _select("), inputs.indexOf("    def _claim("));
  assert.match(select, /AND \(\? = 'idle' OR mode = 'steering'\)/);
  assert.match(select, /ORDER BY CASE mode WHEN 'steering' THEN 0 ELSE 1 END, id LIMIT 1/);
  assert.match(inputs, /def enqueue\(self, request_id, text, \*, mode='follow_up'\)/);
});

test("the figure delivers the steering only once the batch is recorded, and the follow-up after the final answer", () => {
  // The steering waits on its line from when it was typed, during read_a, until the batch ends with read_b.
  assert.ok(cell("steer").column > cell("read-a").column && cell("steer").column < end("read-a"));
  assert.equal(end("steer"), end("read-b"));
  assert.equal(cell("request-2").column, end("read-b"));
  // The follow-up waits until request 2 has answered, and request 3 is its own.
  assert.equal(end("follow"), end("request-2"));
  assert.equal(cell("request-3").column, end("request-2"));
  const delivered = (id) => states.findIndex((state) => state.cells[id].status === "Delivered");
  const steer = delivered("steer"), follow = delivered("follow");
  for (const state of states.slice(0, steer)) {
    assert.notEqual(state.cells["read-b"].status, "Recorded", "the batch is recorded only when the steering joins");
    assert.equal(state.cells["request-2"].tone, "idle");
  }
  assert.equal(states[steer].cells["read-b"].status, "Recorded");
  assert.equal(states[steer].time, end("read-b"));
  assert.deepEqual(states[steer].transfers.map(({ from, to }) => [from, to]), [["steer", "request-2"]]);
  // The follow-up still waits while request 2 runs, and goes only after its final answer.
  for (const state of states.slice(steer, follow)) assert.equal(state.cells.follow.status, "Queued");
  assert.equal(states[follow - 1].cells["request-2"].status, "Answered");
  assert.equal(states[follow].time, end("request-2"));
  assert.deepEqual(states[follow].transfers.map(({ from, to }) => [from, to]), [["follow", "request-3"]]);
  // One input per request: no frame delivers two, and each goes to a request of its own.
  const deliveries = states.flatMap((state) => state.transfers.map(({ to }) => to));
  assert.deepEqual(deliveries, ["request-2", "request-3"]);
  assert.deepEqual(diagram.stages.map((stage) => stage.name), Object.keys(lesson.codeSteps));
});

test("the requests to scale end with the input each one delivers", () => {
  const context = lesson.resources.find((block) => block.kind === "context");
  const rows = context.groups[0].rows;
  const size = (segments) => segments.reduce((sum, [, units]) => sum + units, 0);
  for (const [, segments, note] of rows) assert.equal(note, `${size(segments).toLocaleString("en-US")} tokens`);
  const [first, second, third] = rows.map(([, segments]) => segments.map(([, , tone]) => tone));
  // Each request is the one before with what happened since: the history only grows.
  assert.deepEqual(second.slice(0, first.length), first);
  assert.deepEqual(third.slice(0, second.length), second);
  // The steering comes after both tool results; the follow-up after the answer that request 2 gave.
  assert.deepEqual(second.slice(first.length), ["assistant", "tool", "tool", "user"]);
  assert.deepEqual(third.slice(second.length), ["assistant", "user"]);
});

test("the film records the batch before the steering joins, and the follow-up waits for the answer", () => {
  for (const mode of ["steering", "follow_up"]) {
    const run = events("steering", { mode }).events;
    const at = (prefix) => run.findIndex((event) => event.label.startsWith(prefix));
    const commit = at("commit batch");
    assert.ok(at('read_b()') < commit, mode);
    // Before the commit the batch is hatched, and no input joins it.
    for (const event of run.slice(at("tool_calls"), commit)) {
      assert.ok(event.bars.history.some((part) => part.pending), `${mode}: ${event.label}`);
      assert.ok(!event.bars.history.some((part) => part.label === "steer"), `${mode}: ${event.label}`);
    }
    assert.ok(run[commit].bars.history.every((part) => !part.pending));
    const request = (n) => run.findIndex((event) => event.label.startsWith(`request #${n} `));
    const steer = at('inputs("request") → steer'), follow = at('inputs("idle") → follow');
    if (mode === "steering") assert.ok(commit < steer && steer < request(2), "steering joins between the batch and request 2");
    else assert.equal(steer, -1, "a follow-up is never taken before a request");
    // The follow-up is taken after a final answer, and only then does its request go.
    assert.ok(run[follow - 1].actor === "model" && !run[follow - 1].label.startsWith("tool_calls"), mode);
    assert.ok(follow < request(mode === "steering" ? 3 : 4), mode);
    // Between two requests, at most one input joins the history.
    const starts = run.flatMap((event, index) => event.label.startsWith("request #") ? [index] : []);
    for (const [i, start] of starts.entries()) {
      const joined = run.slice(start + 1, starts[i + 1]).filter((event) => event.label.includes("recorded"));
      assert.ok(joined.length <= 1, `${mode}: after request ${i + 1}`);
    }
  }
});

test("the film plays example 38: its request order and the inputs it records", { skip: python(["--version"]) === null }, () => {
  const printed = python(["-m", "examples.38_interactive_inputs"]);
  const line = (name) => printed.match(new RegExp(`^${name}: (.*)$`, "m"))[1];
  const run = events("steering").events;
  const requests = run.filter((event) => event.label.startsWith("request #")).map((event) => event.label.split(" · ")[1]);
  assert.deepEqual(requests, line("request order").split(" -> "));
  assert.equal(line("input receipts"), "root, steer, follow");
  const inputs = run.at(-1).bars.history.filter((part) => part.actor === "you").map((part) => part.label);
  assert.deepEqual(inputs, line("input receipts").split(", "));
  assert.equal(line("idle activation"), "None");
  assert.ok(run.at(-1).label.endsWith("→ None"));
});

// Example 38 with the second input's mode as the film's setting: the history the runtime records, entry by entry.
const COUNTERFACTUAL = `
import json, sys
from pathlib import Path
from tempfile import TemporaryDirectory
from agent import Agent, ScriptedClient, Tool
from agent.ext.long_running.inputs import InputJournal
from examples._offline import interactive_chat
with TemporaryDirectory() as directory:
    queue = InputJournal(Path(directory) / 'inputs.sqlite', scope='lesson')
    queue.enqueue('root', 'Read both sources')
    requests = []
    def read_a():
        queue.enqueue('steer', 'Keep the answer brief', mode=sys.argv[1])
        queue.enqueue('follow', 'Summarize the answer')
        return 'A'
    agent = Agent(model='offline', compact_at=None, client=ScriptedClient(interactive_chat(requests)), tools=[
        Tool('read_a', 'Read source A', {}, read_a), Tool('read_b', 'Read source B', {}, lambda: 'B')])
    queue.run(agent)
    print(json.dumps({'requests': requests, 'history': [m['request_id'] if m['role'] == 'input' else m['role']
                                                         for m in queue.history()]}))
`;

test("with either mode the film records the history the runtime records", { skip: python(["--version"]) === null }, () => {
  const role = { you: null, model: "assistant", tool: "tool" };
  for (const mode of ["steering", "follow_up"]) {
    const real = JSON.parse(python(["-c", COUNTERFACTUAL, mode]));
    const run = events("steering", { mode }).events;
    const history = run.at(-1).bars.history.filter((part) => part.actor !== "loop")
      .map((part) => role[part.actor] ?? part.label);
    assert.deepEqual(history, real.history, mode);
    const requests = run.filter((event) => event.label.startsWith("request #")).map((event) => event.label.split(" · ")[1]);
    assert.deepEqual(requests, real.requests, mode);
  }
});
