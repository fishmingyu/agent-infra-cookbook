// The Always-On Agents lesson keeps the contract of agent/ext/long_running/always_on.py: one run at a time; an event that arrives
// during a run waits for the next one, which takes every event waiting; each run records what woke it. Its figure and
// its film are checked here against the runner's code and against example 57 run for real.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { events, films } from "../book/learn/films.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramMarkup, lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { MARKS } from "../book/learn/marks.mjs";
import { PART_LESSONS } from "../book/learn/engineering.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = course.lessons.find((item) => item.id === "always-on");
const diagram = lessonDiagrams["always-on"];
const frames = diagram.stages.flatMap((stage) => stage.frames);
const states = frames.map((_, index) => lessonDiagramState("always-on", index));
const cell = (id) => diagram.cells.find((item) => item.id === id);
const end = (id) => cell(id).column + cell(id).span;
const turns = diagram.cells.filter((item) => item.id.startsWith("turn-"));
// A column is five minutes from 09:00.
const clock = (column) => {
  const minutes = 9 * 60 + column * 5;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
};

function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 30000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

test("the runner takes a run's events under the turn lock, and put() never waits for a run", () => {
  const source = read("agent/ext/long_running/always_on.py");
  const method = (name) => source.slice(source.indexOf(`    def ${name}(`), source.indexOf("\n    def ", source.indexOf(`    def ${name}(`) + 1));
  // One run at a time: a step holds the turn lock while it takes its events and runs them.
  const step = method("step");
  assert.ok(step.indexOf("with self._turn:") < step.indexOf("events = self._take()"));
  assert.ok(step.indexOf("events = self._take()") < step.indexOf("return self._run(events)"));
  // put() only queues under the condition: an event that arrives during a run waits for the next step.
  const put = method("put");
  assert.ok(put.includes("self._events.append(") && !put.includes("_turn") && !put.includes("_run("));
  // A run takes every event waiting, up to max_events, after a tick that is due; missed ticks are not stacked.
  const take = method("_take");
  assert.match(take, /taken, self\._events = self\._events\[:self\.max_events\], self\._events\[self\.max_events:\]/);
  assert.match(take, /self\._next \+= \(math\.floor\(\(now - self\._next\) \/ self\.every\) \+ 1\) \* self\.every/);
  // What woke it is stored in the session as a notice with a wake record, and kept in the run's record.
  const run = method("_run");
  assert.match(run, /"woke": \[\{"source": e\.source, "text": e\.text, "at": e\.at\} for e in events\]/);
  assert.match(run, /KEY: \{"run": number, "source": event\.source, "at": event\.at\}/);
  // A batch a turn left unfinished is finished first; the wake's notices are stored before the turn they start.
  assert.ok(run.indexOf("self.session.pending()") < run.indexOf("self.session.add_items("));
  assert.ok(run.indexOf("self.session.add_items(") < run.lastIndexOf("self.agent.resume("));
});

test("the figure never runs two turns at once, and each turn starts where something woke it", () => {
  const sorted = [...turns].sort((a, b) => a.column - b.column);
  assert.deepEqual(sorted.map((item) => item.id), ["turn-1", "turn-2", "turn-3", "turn-4"]);
  sorted.slice(1).forEach((turn, i) => assert.ok(turn.column >= end(sorted[i].id), `${turn.id} overlaps`));
  assert.ok(turns.every((item) => item.row === 0), "one lane for the agent");
  // What woke each turn: the 09:00 tick, the reader's end, the receipt that waited, the 10:00 tick.
  assert.equal(cell("turn-1").column, cell("tick-1").column);
  assert.equal(cell("turn-2").column, end("reader"));
  assert.equal(cell("turn-2").column, cell("child-done").column);
  assert.equal(cell("turn-3").column, end("receipt"));
  assert.equal(cell("turn-4").column, cell("tick-2").column);
  const wakers = { "turn-1": "tick-1", "turn-2": "reader", "turn-3": "receipt", "turn-4": "tick-2" };
  for (const [turn, waker] of Object.entries(wakers)) {
    const index = states.findIndex((state) => state.cells[turn].tone !== "idle");
    assert.deepEqual(states[index].transfers.map(({ from, to }) => [from, to]), [[waker, turn]], turn);
    assert.equal(states[index].time, cell(turn).column, `${turn} starts when it is woken`);
  }
  // The agent sleeps between turns: a gap holds an asleep bar, never a turn.
  for (const id of ["asleep-1", "asleep-2"]) assert.ok(turns.every((turn) => end(turn.id) <= cell(id).column
    || turn.column >= end(id)), id);
});

test("the receipt that arrives during turn 2 waits, and only the next turn takes it", () => {
  // It arrives inside turn 2 and waits on its dashed line until turn 2 ends, where turn 3 starts.
  assert.ok(cell("receipt").waiting);
  assert.ok(cell("receipt").column > cell("turn-2").column && cell("receipt").column < end("turn-2"));
  assert.equal(end("receipt"), end("turn-2"));
  const arrived = states.findIndex((state) => state.cells.receipt.tone !== "idle");
  const delivered = states.findIndex((state) => state.cells.receipt.status === "Delivered");
  assert.ok(arrived >= 0 && delivered > arrived);
  for (const state of states.slice(arrived, delivered)) {
    assert.equal(state.cells.receipt.status, "Waiting");
    assert.equal(state.cells["turn-2"].status, "Running", "turn 2 is never interrupted");
    assert.equal(state.cells["turn-3"].tone, "idle");
  }
  // It is delivered in the frame turn 2 ends, into turn 3 and no other.
  assert.equal(states[delivered].cells["turn-2"].tone, "ok");
  assert.equal(states[delivered].time, end("turn-2"));
  assert.deepEqual(states[delivered].transfers.map(({ from, to }) => [from, to]), [["receipt", "turn-3"]]);
  // No frame shows two turns running.
  for (const state of states) assert.ok(turns.filter((turn) => state.cells[turn.id].status === "Running").length <= 1);
});

test("the figure plays example 57: its wakes, their times and the turns they start",
  { skip: python(["--version"]) === null }, () => {
    const printed = python(["-m", "examples.57_always_on"]);
    const woke = [...printed.matchAll(/turn \d, woken by (\w+):/g)].map((match) => match[1]);
    assert.deepEqual(woke, ["schedule", "child", "receipts", "schedule"]);
    assert.equal(turns.length, woke.length);
    assert.match(printed, new RegExp(`^${clock(cell("child-done").column)} the reader finishes$`, "m"));
    assert.match(printed, new RegExp(`^  ${clock(cell("receipt").column)} a receipt arrives by webhook`, "m"));
    assert.match(printed, new RegExp(`^${clock(cell("tick-2").column)} the tick is due$`, "m"));
    // A child's event has no text: only the tick and the receipt are stored as wake notices.
    assert.match(printed, /wakes stored in the session: schedule at 09:00, receipts at 09:30, schedule at 10:00/);
  });

test("the film runs one turn at a time, and the receipt waits only when it arrives during a turn", () => {
  for (const arrival of ["during", "asleep"]) {
    const run = events("always-on", { arrival }).events;
    const starts = run.flatMap((event, index) => event.label.includes(" step() → turn ") ? [index] : []);
    assert.equal(starts.length, 4, arrival);
    // A turn ends with the model's answer, and the next turn starts only after it.
    starts.slice(1).forEach((start, i) => {
      const between = run.slice(starts[i], start);
      assert.ok(between.some((event) => event.actor === "model" && event.seen), `${arrival}: turn ${i + 1} answered`);
    });
    const put = run.findIndex((event) => event.label.startsWith('put("receipts"'));
    const taken = starts[2];
    if (arrival === "during") {
      // It arrives inside turn 2, sits in the queue through turn 2's last request, and turn 3 takes it.
      assert.ok(starts[1] < put && put < taken);
      for (const event of run.slice(put, taken)) assert.equal(event.bars.queue.length, 1, event.label);
      assert.ok(run.slice(put, taken).some((event) => event.label.startsWith("request #")), "turn 2 goes on");
    } else {
      assert.equal(put, taken - 1, "asleep, it wakes the agent at once");
    }
    assert.equal(run[taken].bars.queue.length, 0, `${arrival}: the turn takes every event waiting`);
    assert.match(run[taken].label, /woken by receipts$/);
  }
});

test("the lesson stands after Steering on the course, on the App, with a film, figure and tables", () => {
  const ids = course.lessons.map((item) => item.id);
  assert.equal(ids[ids.indexOf("steering") + 1], "always-on");
  assert.ok(PART_LESSONS.interface.includes("always-on"));
  assert.ok("always-on" in films);
  assert.deepEqual(diagram.stages.map((stage) => stage.name), Object.keys(lesson.codeSteps));
  // The checks the course runs on every lesson with resources and every lesson diagram.
  const markup = lessonResourcesMarkup(lesson);
  assert.match(markup, /<dl>/);
  // Its tables stand after the idea to keep, so nothing stands between the figure and the code.
  assert.doesNotMatch(markup, /<table/);
  assert.match(leadIn("always-on", "end"), /<table/);
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["terms", "diagram"]);
  assert.match(markup, /data-lesson-diagram="always-on"/);
  assert.doesNotMatch(markup, /\*\*/);
  assert.match(lesson.summary, /^[^*]+\.$/);
  assert.match(lesson.takeaway, /\*\*.+\*\*/);
  assert.ok(lesson.concepts.every((item) => /\*\*.+\*\*/.test(item.text)));
  const figure = lessonDiagramMarkup("always-on");
  assert.match(figure, /class="flow-scrubber"/);
  assert.match(figure, /class="part-mark"/);
  for (const { part } of diagram.rows) if (part) assert.ok(MARKS[part], part);
  const targets = new Set(diagram.cells.map((item) => item.id));
  for (const frame of frames) {
    assert.match(frame.caption, /\*\*.+\*\*/);
    for (const id of Object.keys(frame.changes)) assert.ok(targets.has(id), id);
    assert.ok(frame.time >= 0 && frame.time <= diagram.columns);
    for (const { from, to } of frame.transfers) assert.ok(targets.has(from) && targets.has(to));
  }
  assert.equal(diagram.ticks.length, diagram.columns + 1);
});

test("the lesson opens on the parts of an always-on agent, and sets the article's parts beside this runtime's", () => {
  // The parts example 57 has, and what passes between them: what wakes the runner, the one turn it runs, what woke
  // the agent, which the runner stores in the Session itself, and the answer, which reaches the app through on_run;
  // the runner, not the agent, calls on_run (always_on.py), so the wire names only the answer. The clock
  // is the runner's own, so the opening says "its hourly tick" and draws no clock apart from it.
  const [opening] = leadSections("always-on");
  for (const name of ["Webhook, child", "AlwaysOn", "Agent", "Session", "App"])
    assert.ok(opening.figure.includes(`${name}</span>`), name);
  assert.ok(!opening.figure.includes("Clock</span>"));
  assert.match(opening.text, /^\*\*AlwaysOn\*\*, the runtime’s runner, sleeps until .* or its hourly tick wakes it\./);
  for (const name of ["put()", "one turn", "what woke it", "history", "answer"])
    assert.ok(opening.figure.includes(`>${name}</small>`), name);
  // The wire that says what woke the agent leaves AlwaysOn, down from its middle and across into the Session: the
  // one way down in the wide block starts under AlwaysOn, the block's second part.
  const wide = opening.figure.match(/<svg class="is-wide"[^>]*><path d="([^"]+)"/)[1];
  const middle = (1 * (148 + 100) + 74), under = 44 + 6;
  assert.ok(wide.includes(`M${middle} ${under}V`), wide);
  // The figure says no word the page has not said yet: a notice is defined in the terms under it.
  assert.ok(!/notice/.test(opening.figure + opening.text), "the opening names no notice before the terms define it");
  const source = read("agent/ext/long_running/always_on.py");
  assert.ok(source.includes("def put(self, source: str, text: str | None = None)"));
  assert.ok(source.includes("self.on_run(record)"));
  assert.ok(!opening.figure.includes("on_run"), "the map draws no on_run wire from the agent, which never calls it");
  assert.ok(source.includes("self.session.add_items([*entries, *told, *news])"));
  assert.match(source, /clock: Callable\[\[\], float\] = time\.monotonic/);
  // The table's rows are the article's parts, in its order, and its numbers are the runner's defaults. The page keeps
  // "inbox" for where a child's answer waits and "worker" for a process that runs a harness, so the article's inbox
  // and its worker are a queue and its one reader. It stands after the idea to keep, under a sentence that names the
  // article, and its rows name no part of the runner's code the page has not shown: the lock, the hook and the list
  // are said in words.
  const ARTICLE = "https://claude.com/resources/articles/building-always-on-agents";
  const parts = leadSections("always-on").find((section) => section.title === "The parts Anthropic names");
  assert.ok(parts && leadIn("always-on", "end").includes("<h2>The parts Anthropic names</h2>"));
  const rows = [...parts.figure.matchAll(/<tr><th[^>]*>([^<]+)<\/th>((?:<td[\s\S]*?<\/td>)+)<\/tr>/g)]
    .map(([, name, cells]) => [name, ...[...cells.matchAll(/<span>([\s\S]*?)<\/span>/g)].map((cell) => cell[1])]);
  assert.deepEqual(rows.map(([name]) => name.split(":")[0]),
    ["Event queue", "One reader", "Timers", "Memory", "Permissions", "Outbox"]);
  assert.ok(!/inbox|worker/i.test(parts.figure), "the table says queue and reader");
  assert.ok(parts.text.startsWith(`An article by Anthropic, [Building always-on agents](${ARTICLE}), names`));
  assert.match(parts.text, /The table says where each one is in this runtime, and \*\*what it lacks\*\*\.$/);
  assert.match(rows[0][1], new RegExp(`up to ${source.match(/max_events: int = (\d+)/)[1]}$`));
  assert.ok(!/serve\(\)|step\(\)|>approve,/.test(parts.figure));
  assert.match(rows[1][1], /^the turn lock: AlwaysOn runs one turn at a time$/);
  assert.match(source, /self\._turn = threading\.Lock\(\)  # held while a run goes on: one at a time/);
  assert.match(rows[5][1], /<code>AlwaysOn\.runs<\/code>, a list, keeps what woke each turn and how it ended$/);
  assert.match(source, /self\.runs: list\[dict\] = \[\]  # one record per wake, in order/);
  // The note says that a running turn hears a child that finishes, since the loop reads the agent's inbox, and why a
  // tick always runs a turn while that child's wake runs nothing, as the runner's docstrings do.
  const notes = Object.fromEntries(lesson.concepts.map(({ title, text }) => [title, text]));
  const midTurn = notes["A child that finishes mid-turn"];
  assert.match(midTurn, /since the loop reads the agent’s inbox before each request/);
  assert.match(source, /and by the loop before each request of the run/);
  assert.match(midTurn,
    /Its event still waits for that turn to end, but by then the inbox is empty, so AlwaysOn \*\*starts no turn\*\*\./);
  assert.match(midTurn,
    /A tick \*\*always runs a turn\*\*, since its notice has text: “It is time for the scheduled check\.”$/);
  assert.match(source, /TICK = "It is time for the scheduled check\."/);
  assert.match(source, /A wake with nothing to\s+tell, such as a finished child whose report the last run already read, runs nothing\./);
  assert.ok(lesson.reading.some(({ href }) => href === ARTICLE));
  // Only a wake with text is stored as a notice: a finished child's event has none, as its answer is in the inbox.
  const wakes = lesson.resources.find((block) => block.kind === "terms");
  assert.match(wakes.text, /^A tick, or an event with text, is stored as a \*\*notice\*\*/);
  assert.match(wakes.text, /A finished child’s event has no text/);
  assert.match(source, /for event in events if event\.text\]/);
  assert.match(read("examples/57_always_on.py"), /wakes stored in the session/);
});
