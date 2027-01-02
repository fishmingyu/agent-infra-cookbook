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
import { leadSections } from "../book/learn/lead-ins.mjs";
import { PART_LESSONS } from "../book/learn/engineering.mjs";
import { captionFits } from "./captions.mjs";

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
// The frame each run starts in: the run's first entry lands in the Session.
const starts = ALWAYS_ON_RUN.runs.map((_, n) => first(`r${n}s0`));

function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 30000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

test("the runner takes a run's events under its lock, and put() never waits for a run", () => {
  const source = read("agent/ext/long_running/always_on.py");
  const method = (name) => source.slice(source.indexOf(`    def ${name}(`), source.indexOf("\n    def ", source.indexOf(`    def ${name}(`) + 1));
  // One run at a time: a step holds the lock while it takes its events and runs them.
  const step = method("step");
  assert.ok(step.indexOf("with self._running:") < step.indexOf("events = self._take()"));
  assert.ok(step.indexOf("events = self._take()") < step.indexOf("return self._run(events)"));
  assert.match(source, /self\._running = threading\.Lock\(\)  # held while a run goes on: one at a time/);
  // put() only adds the event, under the condition: one that arrives during a run waits for the next step.
  const put = method("put");
  assert.ok(put.includes("self._events.append(") && !put.includes("_running") && !put.includes("_run("));
  // A run takes every event that waits, up to max_events, after a tick that is due; missed ticks are not stacked.
  const take = method("_take");
  assert.match(take, /taken, self\._events = self\._events\[:self\.max_events\], self\._events\[self\.max_events:\]/);
  assert.match(take, /self\._next \+= \(math\.floor\(\(now - self\._next\) \/ self\.every\) \+ 1\) \* self\.every/);
  // What woke it is stored in the session as a notice with a wake record, and kept in the run's record.
  const run = method("_run");
  assert.match(run, /"woke": \[\{"source": e\.source, "text": e\.text, "at": e\.at\} for e in events\]/);
  assert.match(run, /KEY: \{"run": number, "source": event\.source, "at": event\.at\}/);
  // A batch a run left unfinished is finished first; the wake's notices are stored before the run they start.
  assert.ok(run.indexOf("self.session.pending()") < run.indexOf("self.session.add_items("));
  assert.ok(run.indexOf("self.session.add_items(") < run.lastIndexOf("self.agent.resume("));
});

test("the figure never has two runs at once, and each run starts with the event that starts it", () => {
  // The readout says which run goes on: each in order, none between two, and never two.
  const running = states.map((state) => state.metrics.run[0]);
  assert.deepEqual(running.filter((run, i) => run !== running[i - 1]),
    ["none", "run 1", "none", "run 2", "none", "run 3", "none"]);
  starts.forEach((frame, n) => {
    assert.equal(running[frame], `run ${n + 1}`);
    assert.equal(running[frame - 1], "none", `run ${n + 1} starts once the last has answered`);
    // AlwaysOn stores the event in the Session and starts the Agent: the run's first entries land there, marked as new,
    // as both lines leave AlwaysOn.
    assert.ok(["alwayson", "event", "session", "detailSession", "run", "agent"].every((id) => states[frame].active.includes(id)));
    const notice = ALWAYS_ON_RUN.runs[n].entries.findIndex(([role]) => role === "notice");
    assert.equal(states[frame].things[`r${n}s${notice}`].is, "is-new");
    assert.ok(!states[frame].things[`r${n}s${notice + 1}`].show, "and the event comes before anything the agent does");
    // The event of the first two stands in AlwaysOn in the frame before and leaves as the run takes it. The last tick is
    // told by the sentence alone.
    if (n < 2) assert.ok(states[frame - 1].things[`e${n}`].show && !states[frame].things[`e${n}`].show, `run ${n + 1}`);
    else assert.match(states[frame].caption, /^At 10:00 the next tick starts run 3/);
    // The runs before it stand folded over it, a row each that says so, for the Session still holds them, and how many
    // receipts it filed.
    for (let m = 0; m < n; m++) {
      assert.ok(states[frame].things[`f${m}`].show && !states[frame].things[`r${m}s0`].show);
      const { filed } = ALWAYS_ON_RUN.runs[m];
      assert.equal(said[`f${m}`][1], `folded here: ${filed} receipt${filed === 1 ? "" : "s"} filed`);
    }
  });
  // A run's answer goes to the App, and only then does the next one start.
  ALWAYS_ON_RUN.runs.forEach(({ entries }, n) => {
    const answer = first(`r${n}s${entries.length - 1}`);
    assert.ok(states[answer].active.includes("answer") && answer < (starts[n + 1] ?? Infinity), `run ${n + 1}`);
  });
  // Run 1, whose rows the next step folds, shows its three calls in one step and its answer in the next.
  assert.equal(first("r0s6"), first("r0s5") + 1);
  assert.equal(starts[1], first("r0s6") + 1);
});

test("the figure opens on the trouble, and the receipt that arrives during run 1 waits for run 2", () => {
  // Nobody types: the receipts lie in the folder, no event waits, nothing is stored and nothing is filed.
  const [opening] = states;
  assert.equal(opening.tag, "problem");
  assert.ok(opening.things.receipts.show && opening.things.noEvents.show && opening.things.nothingStored.show);
  assert.deepEqual([opening.metrics.clock[0], opening.metrics.run[0], opening.metrics.filed[0]], ["08:00", "none", "0 receipts"]);
  // It is seen to be solved where the receipts are in the report, and nobody has typed.
  assert.deepEqual(states.flatMap((state, i) => state.tag ? [[i, state.tag]] : []), [[0, "problem"], [first("r0s5"), "fix"]]);
  const arrived = first("e1");
  assert.ok(arrived > starts[0] && arrived < starts[1]);
  for (const state of states.slice(arrived, starts[1])) {
    assert.ok(state.things.e1.show, "it waits in AlwaysOn");
    assert.ok(!state.things.r1s0.show, "no run takes it before run 1 ends");
  }
  assert.deepEqual(states[arrived].metrics.clock, ["09:20"]);
  assert.equal(states[arrived].metrics.run[0], "run 1");
  // Run 1 goes on: its three calls with their results, and then its answer, land while the event waits.
  const results = first("r0s5");
  assert.ok(arrived < results && results < starts[1]);
  // A call never stands in the Session without its result: a batch is saved whole, as Sessions teaches.
  ALWAYS_ON_RUN.runs.forEach(({ entries }, n) => entries.forEach(([role], i) => {
    if (role === "tool") assert.equal(first(`r${n}s${i}`), first(`r${n}s${i - 1}`), `run ${n + 1}, entry ${i + 1}`);
  }));
  assert.equal(states[results].metrics.filed[0], "3 receipts");
  assert.equal(states[results - 1].metrics.filed[0], "0 receipts");
  // The 10:00 run finds the three receipts in the folder again, and run 1's row, which says they are filed, is marked.
  const again = first("r2s2");
  assert.ok(states[again].active.includes("f0") && states[again].active.includes("folder"));
});

// Example 57 as it runs: what woke each run, as the runner's record has it, and what the run stored in the Session.
const SPY = `
import importlib, json
from agent.ext.long_running import always_on
runs = []
ran = always_on.AlwaysOn._run
def said(item):
    calls = item.get('tool_calls') or []
    if calls:
        return [item['role'], [[c['function']['name'], json.loads(c['function']['arguments'])] for c in calls]]
    return [item['role'], item.get('content')]
def running(self, events):
    before = len(self.session.get_items())
    record = ran(self, events)
    runs.append({'woke': [[e['source'], e['text'], e['at']] for e in record['woke']],
                 'stored': [said(item) for item in self.session.get_items()[before:]], 'answer': record['answer']})
    return record
always_on.AlwaysOn._run = running
importlib.import_module('examples.57_always_on').main()
print(json.dumps(runs))
`;
const two = (n) => String(Math.floor(n)).padStart(2, "0");
const hhmm = (seconds) => `${two(seconds / 3600)}:${two(seconds % 3600 / 60)}`;
// A reply's calls as the figure writes them: one call by its name and the receipt it files, if any, several of one tool
// by the tool and how many.
const callsSaid = (calls) => calls.length === 1
  ? `Tool call: ${calls[0][0]}(${calls[0][1].vendor ?? ""})`
  : `Tool calls: ${calls[0][0]} × ${calls.length}`;

// What a run stored, as the figure draws it: the results of one reply's calls are one row, a line each, as its calls are.
const rowsOf = (stored) => stored.reduce((rows, [role, content]) => role === "tool" && rows.at(-1)[0] === "tool"
  ? [...rows.slice(0, -1), [role, `${rows.at(-1)[1]}\n${content}`]] : [...rows, [role, content]], []);

test("the figure's events and entries are example 57's, run by run", { skip: python(["--version"]) === null }, () => {
  const lines = python(["-c", SPY]).trim().split("\n");
  const real = JSON.parse(lines.at(-1));
  assert.equal(real.length, ALWAYS_ON_RUN.runs.length);
  real.forEach(({ woke, stored, answer }, n) => {
    const run = ALWAYS_ON_RUN.runs[n];
    // What started it, with its time, and the row the figure draws for it: one for each of the first two.
    assert.deepEqual(woke.map(([source, text, at]) => [source, text, hhmm(at)]), [run.event]);
    if (n < 2) assert.deepEqual([said[`e${n}`][0], said[`e${n}`][1], said[`e${n}`][3]], run.event);
    // What the run stored, row by row and whole, each in lines the panel holds.
    assert.equal(rowsOf(stored).length, run.entries.length, `run ${n + 1}`);
    rowsOf(stored).forEach(([role, content], i) => {
      const [figureRole, text] = run.entries[i];
      assert.equal(figureRole, role, `run ${n + 1}, entry ${i + 1}`);
      assert.equal(text, Array.isArray(content) ? callsSaid(content) : content);
      assert.deepEqual(said[`r${n}s${i}`].slice(0, 2), [role, text.replaceAll("\n", " ")]);
      assert.ok(said[`r${n}s${i}`][2].every((line) => line.length <= 52), text);
    });
    assert.equal(run.entries.at(-1)[1], answer);
    const filing = stored.flatMap(([, content]) => Array.isArray(content) ? content : []).filter(([name]) => name === "file_receipt");
    assert.equal(run.filed, filing.length, `run ${n + 1} files`);
  });
  assert.equal(ALWAYS_ON_RUN.task, real[0].stored[0][1]);
  // The folder holds what both ticks' runs read, and every receipt in it is one that run 1 filed.
  const reads = real.flatMap(({ stored }) => stored.filter(([role, content], i) => role === "tool"
    && stored[i - 1][1][0][0] === "read_folder").map(([, content]) => content));
  assert.equal(reads.length, 2);
  assert.equal(reads[0], reads[1]);
  const receipts = reads[0].split("\n");
  assert.equal(ALWAYS_ON_RUN.folder, `${receipts.length} receipts`);
  const results = real[0].stored.filter(([role]) => role === "tool").map(([, content]) => content);
  for (const receipt of receipts) {
    const [, vendor, category] = receipt.match(/^(.+): (\w+) /);
    assert.ok(results.includes(`filed ${vendor} under ${category}`), receipt);
  }
  // The clock's readout takes the times the example prints, in order; the July report, its count at the end.
  const printed = lines.slice(0, -1).join("\n");
  const times = [...printed.matchAll(/^ *(\d\d:\d\d) /gm)].map(([, time]) => time);
  const clock = states.map((state) => state.metrics.clock[0]);
  assert.deepEqual(clock.filter((time, i) => time !== clock[i - 1]), times);
  assert.match(printed, new RegExp(`^July report: .*\\(${states.at(-1).metrics.filed[0]}\\)$`, "m"));
  // The card says what the example prints at its end, the report's amounts with them.
  const [, travel, meals] = printed.match(/^July report: travel ([\d.]+) EUR, meals ([\d.]+) EUR/m);
  assert.ok(lesson.exampleAbout.includes(`travel ${travel} EUR and meals ${meals} EUR, from ${states.at(-1).metrics.filed[0]}`));
  assert.match(printed, /wakes stored in the session: schedule at 09:00, webhook at 09:20, schedule at 10:00/);
});

test("the film has one run at a time, and the receipt waits only when it arrives during a run", () => {
  for (const arrival of ["during", "between"]) {
    const run = events("always-on", { arrival }).events;
    const starts = run.flatMap((event, index) => event.label.includes(" step() → run ") ? [index] : []);
    assert.equal(starts.length, 3, arrival);
    // A run ends with the model's answer, and the next one starts only after it.
    starts.slice(1).forEach((start, i) => {
      const between = run.slice(starts[i], start);
      assert.ok(between.some((event) => event.actor === "model" && event.seen), `${arrival}: run ${i + 1} answered`);
    });
    const put = run.findIndex((event) => event.label.startsWith('put("webhook"'));
    const taken = starts[1];
    if (arrival === "during") {
      // It arrives inside run 1, waits through run 1's last request, and run 2 takes it.
      assert.ok(starts[0] < put && put < taken);
      for (const event of run.slice(put, taken)) assert.equal(event.bars.waiting.length, 1, event.label);
      assert.ok(run.slice(put, taken).some((event) => event.label.startsWith("request #")), "run 1 goes on");
    } else {
      assert.equal(put, taken - 1, "between two runs, it starts one at once");
    }
    assert.equal(run[taken].bars.waiting.length, 0, `${arrival}: the run takes every event that waits`);
    assert.match(run[taken].label, /woken by webhook$/);
  }
});

test("the lesson stands after Steering on the course, on the App, with a film, a figure and one table", () => {
  const ids = course.lessons.map((item) => item.id);
  assert.equal(ids[ids.indexOf("steering") + 1], "always-on");
  assert.ok(PART_LESSONS.interface.includes("always-on"));
  assert.ok("always-on" in films);
  assert.deepEqual(flowStages("always-on").map((stage) => stage.name), Object.keys(lesson.codeSteps));
  // The checks the course runs on every lesson with resources: the figure is the one block after the lead-in.
  const markup = lessonResourcesMarkup(lesson);
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["flow"]);
  assert.match(markup, /data-flow="always-on"/);
  assert.doesNotMatch(markup, /\*\*/);
  assert.match(lesson.summary, /^[^*]+\.$/);
  assert.match(lesson.takeaway, /\*\*.+\*\*/);
  assert.ok(lesson.concepts.every((item) => /\*\*.+\*\*/.test(item.text)));
  const figure = flowMarkup("always-on");
  for (const name of ["Webhook", "AlwaysOn", "Agent", "Session", "Folder", "App"])
    assert.ok(figure.includes(`${name}</span>`) || figure.includes(`>${name}<`), name);
  assert.match(figure, /class="part-mark"/);
  const captions = states.map((state) => state.caption);
  assert.deepEqual(captions, [
    "At 08:00 three receipts lie in a folder; nobody types, so no run starts.",
    "At 09:00 `AlwaysOn`’s clock makes an event, a tick: it is time to check.",
    "The tick starts run 1. `AlwaysOn` stores the task Ada set earlier, then the tick as a notice, in the Session.",
    "The agent reads the folder and finds the three receipts.",
    "At 09:20 run 1 is still at work when a webhook brings a fourth receipt.",
    "Two runs at once would mix their messages in the Session, so the new event waits in `AlwaysOn`.",
    "Run 1 files the three in the July report: a call and a result for each.",
    "Run 1 answers: Filed 3 receipts.",
    "The event that waited starts run 2 at once.",
    "The agent files the fourth receipt and answers.",
    "At 10:00 the next tick starts run 3, on the same Session.",
    "The folder still holds the same three originals, but the Session says that they are filed.",
    "So the agent answers: Nothing new since the last check.",
  ]);
  for (const caption of captions) {
    assert.ok(captionFits(caption), caption);
    assert.match(caption, /^[A-Z][^*]*\.$/);
  }
});

test("the lesson opens on the trouble and says what starts a run, and each thing waits in one place", () => {
  const sections = leadSections("always-on");
  assert.equal(sections.length, 1);
  const [opening] = sections;
  assert.equal(opening.sub, "Receipts arrive overnight; none enters Ada’s report until she types");
  assert.match(opening.text, new RegExp("^A run ends, and nobody is there to type\\. \\*\\*AlwaysOn\\*\\*, a part of the runtime "
    + "that stays on, starts the next run on an \\*\\*event\\*\\*, "));
  // A tick is an event, so the line under the title names the event alone.
  assert.match(lesson.summary, /sleeps until an event wakes it/);
  // The three things that start a run: the message the reader knows, and the two events the figure plays.
  const rows = [...opening.figure.matchAll(/<tr><th[^>]*>([^<]+)<\/th><td/g)].map(([, name]) => name);
  assert.deepEqual(rows, ["A message", "An event: a tick", "An event: a webhook"]);
  const source = read("agent/ext/long_running/always_on.py");
  assert.ok(source.includes("def put(self, source: str, text: str | None = None)"));
  assert.match(source, /clock: Callable\[\[\], float\] = time\.monotonic/);
  assert.match(source, /TICK = "It is time for the scheduled check\."/);
  // The limit: the events that wait are a list in the process, and the run journal is the Session's.
  assert.deepEqual(lesson.concepts.map(({ title }) => title), ["Kept in memory"]);
  assert.match(lesson.concepts[0].text, /kept \*\*in memory\*\*, so a crash loses them/);
  assert.match(source, /self\._events: list\[Event\] = \[\]  # put and not yet taken by a run/);
  assert.match(source, /an event not yet stored is lost with the process/);
  // The reader found four places where things wait, and two words for a run. The page has the events that wait and says
  // run; a child that wakes its parent, and the runner's other triggers, are the chapter's.
  const page = [lesson.summary, lesson.takeaway, lesson.codeAbout, opening.title, opening.sub, opening.text,
    opening.figure.replace(/<[^>]+>/g, " "), ...lesson.concepts.flatMap(({ title, text }) => [title, text]),
    ...states.map((state) => state.caption), flowMarkup("always-on").replace(/<[^>]+>/g, " ")].join("\n");
  assert.doesNotMatch(page, /\bturns?\b|inbox|queue|child|reader/i);
  const chapter = read("docs/phase22-always-on.md");
  assert.match(chapter, /^### A child that wakes its parent$/m);
  assert.match(chapter, /subagents\.on_finish = lambda record: runner\.put\("child"\)/);
  assert.match(read("tests/test_always_on.py"), /def test_a_finished_child_wakes_the_idle_agent_and_its_report_comes_through_the_inbox/);
  const ARTICLE = "https://claude.com/resources/articles/building-always-on-agents";
  assert.ok(lesson.reading.some(({ href }) => href === ARTICLE) && chapter.includes(ARTICLE));
});
