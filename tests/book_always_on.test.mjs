// The Always-On Agents lesson keeps the contract of agent/ext/long_running/always_on.py: one run at a time; an event that arrives
// during a run waits for the next one, which takes every event waiting; each run records what woke it. Its figure and
// its film are checked here against the runner's code and against example 57 run for real.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { events, films } from "../book/learn/films.mjs";
import { ALWAYS_ON_RUN, flowMarkup, flowStages, flowState, flowTimeline } from "../book/learn/flow.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { PART_LESSONS } from "../book/learn/engineering.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = course.lessons.find((item) => item.id === "always-on");
const plan = flowTimeline("always-on");
const states = Array.from({ length: plan.end + 1 }, (_, to) => {
  const stage = plan.offsets.findLastIndex((offset) => offset <= to);
  return flowState("always-on", stage, to - plan.offsets[stage]);
});
// What each row of the wide figure says: its role or name, its lines joined, its lines, and the time at its end.
const said = Object.fromEntries(flowMarkup("always-on").split('data-thing="').slice(1).map((chunk) => {
  const key = chunk.slice(0, chunk.indexOf('"'));
  const html = chunk.slice(chunk.indexOf(">") + 1).split('<div class="flow-thing"')[0];
  const head = html.match(/class="(?:player-chip|flow-source)[^"]*">([^<]+)</)?.[1];
  const spans = html.match(/class="flow-said-lines">((?:<span>[^<]*<\/span>)*)/)?.[1] ?? "";
  const lines = [...spans.matchAll(/<span>([^<]*)<\/span>/g)].map(([, line]) => line.replaceAll("&quot;", '"'));
  return [key, [head, lines.join(" "), lines, html.match(/class="flow-tag">([^<]+)</)?.[1]]];
}));
const first = (key) => states.findIndex((state) => state.things[key].show);
// The frame each turn starts in: the turn's first entry lands in the Session.
const starts = ALWAYS_ON_RUN.turns.map((_, n) => first(`t${n}s0`));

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
  // The readout says which turn runs: each in order, none while AlwaysOn sleeps, and never two.
  const running = states.map((state) => state.metrics.turn[0]);
  assert.deepEqual(running.filter((turn, i) => turn !== running[i - 1]),
    ["none", "turn 1", "none", "turn 2", "none", "turn 3", "none", "turn 4", "none"]);
  starts.forEach((frame, n) => {
    assert.equal(running[frame], `turn ${n + 1}`);
    assert.equal(running[frame - 1], "none", `turn ${n + 1} starts once the last has answered`);
    // What woke it waits in AlwaysOn in the frame before, and the turn takes it: its row leaves as the turn's first
    // entry lands, marked as new, down the line that says what woke it.
    assert.ok(states[frame - 1].things[`e${n}`].show && !states[frame].things[`e${n}`].show, `turn ${n + 1}`);
    assert.equal(states[frame].things[`t${n}s0`].is, "is-new");
    assert.ok(["woke", "session", "detailSession"].every((id) => states[frame].active.includes(id)));
    // The turns before it stand folded over it, a row each that says how many entries it stored.
    for (let m = 0; m < n; m++) {
      assert.ok(states[frame].things[`f${m}`].show && !states[frame].things[`t${m}s0`].show);
      const { entries, event: [source] } = ALWAYS_ON_RUN.turns[m];
      assert.equal(said[`f${m}`][1], `${entries.length} entries, woken by ${source}`);
    }
  });
  // A turn's answer goes to the App, and only then does AlwaysOn sleep or take the next event.
  ALWAYS_ON_RUN.turns.forEach(({ entries }, n) => {
    const answer = first(`t${n}s${entries.length - 1}`);
    assert.ok(states[answer].active.includes("answer") && answer < (starts[n + 1] ?? Infinity), `turn ${n + 1}`);
  });
  // The child's answer waits in the inbox, and turn 2 reads it from there: its event has no text.
  const answer = first("childAnswer");
  assert.ok(answer > starts[0] && answer < starts[1] && states[starts[1]].active.includes("read"));
  assert.equal(said.e1[1], "no text");
});

test("the receipt that arrives during turn 2 waits, and only the next turn takes it", () => {
  const arrived = first("e2");
  assert.ok(arrived > starts[1] && arrived < starts[2]);
  for (const state of states.slice(arrived, starts[2])) {
    assert.ok(state.things.e2.show, "it waits in AlwaysOn");
    assert.ok(!state.things.t2s0.show, "no turn takes it before turn 2 ends");
  }
  // Turn 2 goes on: its results and its answer land while the receipt waits.
  const answer = first("t1s5");
  assert.ok(arrived < first("t1s2") && first("t1s2") < answer && answer < starts[2]);
  assert.deepEqual(states[arrived].metrics.clock, ["09:30"]);
  assert.equal(states[arrived].metrics.turn[0], "turn 2");
});

// Example 57 as it runs: what woke each turn, as the runner's record has it, and what the turn stored in the Session.
const SPY = `
import importlib, json
from agent.ext.long_running import always_on
turns = []
ran = always_on.AlwaysOn._run
def said(item):
    calls = item.get('tool_calls') or []
    if calls:
        return [item['role'], [[c['function']['name'], json.loads(c['function']['arguments'])] for c in calls]]
    return [item['role'], item.get('content')]
def running(self, events):
    before = len(self.session.get_items())
    record = ran(self, events)
    turns.append({'woke': [[e['source'], e['text'], e['at']] for e in record['woke']],
                  'stored': [said(item) for item in self.session.get_items()[before:]], 'answer': record['answer']})
    return record
always_on.AlwaysOn._run = running
importlib.import_module('examples.57_always_on').main()
print(json.dumps(turns))
`;
const two = (n) => String(Math.floor(n)).padStart(2, "0");
const hhmm = (seconds) => `${two(seconds / 3600)}:${two(seconds % 3600 / 60)}`;
// A reply's calls as the figure writes them: one call by its name and what it is for, several of one tool by the
// tool and each receipt's vendor.
const callsSaid = (calls) => calls.length === 1
  ? `Tool call: ${calls[0][0]}(${calls[0][1].agent ?? calls[0][1].vendor})`
  : `Tool calls: ${calls[0][0]} for ${calls.map(([, args]) => args.vendor).join(", ")}`;

test("the figure's wakes and entries are example 57's, turn by turn", { skip: python(["--version"]) === null }, () => {
  const lines = python(["-c", SPY]).trim().split("\n");
  const real = JSON.parse(lines.at(-1));
  assert.equal(real.length, ALWAYS_ON_RUN.turns.length);
  real.forEach(({ woke, stored, answer }, n) => {
    const turn = ALWAYS_ON_RUN.turns[n];
    // What woke it, with its time, and the row the figure draws for it.
    assert.deepEqual(woke.map(([source, text, at]) => [source, text, hhmm(at)]), [turn.event]);
    assert.deepEqual([said[`e${n}`][0], said[`e${n}`][1], said[`e${n}`][3]],
      [turn.event[0], turn.event[1] ?? "no text", turn.event[2]]);
    // What the turn stored, entry by entry: a long entry is cut where the figure's says "…", each piece it keeps the
    // entry's own, in order, from its start to its end.
    assert.equal(stored.length, turn.entries.length, `turn ${n + 1}`);
    stored.forEach(([role, content], i) => {
      const [figureRole, text] = turn.entries[i];
      assert.equal(figureRole, role, `turn ${n + 1}, entry ${i + 1}`);
      if (Array.isArray(content)) assert.equal(text, callsSaid(content));
      else if (text.includes("…")) {
        const pieces = text.split("…");
        assert.ok(content.startsWith(pieces[0]) && content.endsWith(pieces.at(-1)), text);
        let from = 0;
        for (const piece of pieces) {
          const at = content.indexOf(piece, from);
          assert.ok(at >= from, `${text}: ${piece}`);
          from = at + piece.length;
        }
      } else assert.equal(text, content);
      assert.deepEqual(said[`t${n}s${i}`].slice(0, 2), [role, text]);
      assert.ok(said[`t${n}s${i}`][2].every((line) => line.length <= 52), text);
    });
    assert.equal(turn.entries.at(-1)[1], answer);
  });
  assert.equal(ALWAYS_ON_RUN.task, real[0].stored[0][1]);
  // The answer the inbox holds is the reader's, by the id spawn_agent gave it.
  assert.ok(real[0].stored[3][1].startsWith(`{"id": "${ALWAYS_ON_RUN.child}"`));
  assert.ok(real[1].stored[0][1].startsWith(`[Subagent finished] {"id": "${ALWAYS_ON_RUN.child}"`));
  // The notice turn 2 stores shows the receipts the reader's answer lists, which the turn files (R17-C1).
  const vendors = real[1].stored[1][1].map(([, args]) => args.vendor);
  assert.deepEqual(vendors, ["Hotel Lumen", "Taxi Rapide", "Bistro Lyon"]);
  for (const vendor of vendors) assert.ok(said.t1s0[1].includes(`\\"vendor\\": \\"${vendor}\\"`), vendor);
  // The clock's readout takes the times the example prints, in order; the receipts filed, its count at the end.
  const printed = lines.slice(0, -1).join("\n");
  const times = [...printed.matchAll(/^ *(\d\d:\d\d) /gm)].map(([, time]) => time);
  const clock = states.map((state) => state.metrics.clock[0]);
  assert.deepEqual(clock.filter((time, i) => time !== clock[i - 1]), times);
  assert.match(printed, new RegExp(`\\(${states.at(-1).metrics.filed[0]} receipts\\)$`, "m"));
  // A child's event has no text: only the tick and the receipt are stored as wake notices.
  assert.match(printed, /wakes stored in the session: schedule at 09:00, receipts at 09:30, schedule at 10:00/);
  const notices = ALWAYS_ON_RUN.turns.flatMap(({ entries }) => entries.filter(([role, text]) => role === "notice"
    && text.startsWith("[Wake] ")));
  assert.equal(notices.length, 3);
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
  assert.deepEqual(flowStages("always-on").map((stage) => stage.name), Object.keys(lesson.codeSteps));
  // The checks the course runs on every lesson with resources.
  const markup = lessonResourcesMarkup(lesson);
  assert.match(markup, /<dl>/);
  // Its tables stand after the idea to keep, so nothing stands between the figure and the code.
  assert.doesNotMatch(markup, /<table/);
  assert.match(leadIn("always-on", "end"), /<table/);
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["terms", "flow"]);
  assert.match(markup, /data-flow="always-on"/);
  assert.doesNotMatch(markup, /\*\*/);
  assert.match(lesson.summary, /^[^*]+\.$/);
  assert.match(lesson.takeaway, /\*\*.+\*\*/);
  assert.ok(lesson.concepts.every((item) => /\*\*.+\*\*/.test(item.text)));
  // The figure stands on the parts the lesson opens with, and the agent's inbox, where a child's answer waits.
  const figure = flowMarkup("always-on");
  for (const name of ["Webhook, child", "AlwaysOn", "Agent", "Session", "App", "Inbox"])
    assert.ok(figure.includes(`${name}</span>`) || figure.includes(`>${name}<`), name);
  assert.match(figure, /class="part-mark"/);
  // The page keeps "inbox" for where a child's answer waits: the events AlwaysOn holds are its events, not an inbox.
  assert.ok(figure.includes("Events in AlwaysOn"));
  const captions = states.map((state) => state.caption);
  assert.deepEqual(captions, [
    "At 08:00 AlwaysOn sleeps; its first tick is due at 09:00.",
    "At 09:00 the tick is due: AlwaysOn makes a schedule event.",
    "Turn 1 stores the app’s standing task, then the tick as a wake notice.",
    "The agent reads them and starts a child agent, reader, on the receipts.",
    "Turn 1 answers: A reader is on the overnight receipts.",
    "Nothing waits, so AlwaysOn sleeps until something wakes it.",
    "At 09:20 the reader finishes; its answer waits in the inbox.",
    "Its event comes by put(), with no text: the news is in the inbox.",
    "Turn 2 stores the inbox’s answer; the event itself adds nothing.",
    "The agent calls file_receipt for the three receipts the answer lists.",
    "At 09:30 a receipt arrives by webhook while turn 2 files.",
    "It waits: turn 2 goes on and records its three results.",
    "Turn 2 answers, and only then does the receipt get a turn.",
    "Turn 3 stores the receipt as a wake notice.",
    "The agent files Rail Nord and answers: Filed 1 receipt.",
    "At 10:00 the next tick is due, a schedule event again.",
    "Turn 4 stores its notice in the same Session, after turn 3.",
    "Nothing new since the last check: four turns, one at a time.",
  ]);
  for (const caption of captions) {
    assert.ok(caption.length <= 72, caption);
    assert.match(caption, /^[A-Z][^*]*\.$/);
  }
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
  assert.match(midTurn, /\*\*heard by that turn\*\*: the loop reads the inbox before each request/);
  assert.match(source, /and by the loop before each request of the run/);
  assert.ok(midTurn.includes("The event its put() makes still wakes AlwaysOn once the turn ends, but the inbox is "
    + "empty by then, so AlwaysOn **starts no turn**."));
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
