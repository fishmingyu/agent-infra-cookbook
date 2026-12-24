// The multi-agent and long-running lessons play their examples. Each test here runs a lesson's example for real and
// compares what it prints with the lesson's figure, so a change to either shows up as a difference.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { events, films } from "../book/learn/films.mjs";
import { A2A_ANSWER, A2A_POLICY, A2A_SESSION, A2A_WIRE, COORDINATION_RUN, PLAN_MODE, SUBAGENTS_RUN, SWARM_ORDER, SWARM_RUN,
  flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { HANDOFF_ANSWERS, HANDOFF_HISTORY, HANDOFF_ROLES, HANDOFF_SENT, HANDOFF_SYSTEM, lessonDiagrams }
  from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";
import { REMOTE } from "../book/learn/film-remote-agents.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";

const root = new URL("../", import.meta.url);
const course = JSON.parse(readFileSync(new URL("book/learn/curriculum.json", root), "utf8"));

function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 30000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
const skip = { skip: python(["--version"]) === null };
const frames = id => lessonDiagrams[id].stages.flatMap(stage => stage.frames);
const cell = (id, key) => lessonDiagrams[id].cells.find(item => item.id === key);
// The index of the first printed line that starts with each prefix, in the order given; -1 where none does.
const lines = printed => printed.split("\n");
const metricText = (state, key) => state.metrics[key].join(" ").trim();
const firstAt = (printed, prefix) => lines(printed).findIndex(line => line.startsWith(prefix));

const LESSONS = ["subagents", "swarm", "handoffs", "coordination", "teams", "remote-agents", "planning", "durable",
  "approvals", "steering", "always-on"];

test("the text these lessons show uses the book's apostrophe and spelling, and a film's counts read as English", () => {
  const skipped = new Set(["code", "codeSteps", "example", "href", "source", "doc", "id"]);
  const strings = (value, key = "") => skipped.has(key) ? [] : typeof value === "string" ? [value]
    : Array.isArray(value) ? value.flatMap(item => strings(item))
      : value && typeof value === "object" ? Object.entries(value).flatMap(([name, item]) => strings(item, name)) : [];
  for (const id of LESSONS) {
    const lesson = course.lessons.find(item => item.id === id);
    const diagram = lessonDiagrams[id];
    const shown = [...strings(lesson), ...(diagram ? strings({ title: diagram.title, cells: diagram.cells, stages: diagram.stages }) : [])];
    for (const text of shown) {
      assert.doesNotMatch(text, /[A-Za-z]'[a-z]/, `${id}: a straight apostrophe in ${text}`);
      assert.doesNotMatch(text, /\blicences?\b/, `${id}: the book spells the noun license: ${text}`);
    }
  }
  // A count's noun takes its plural: "2 entries", never "2 entrys".
  for (const id of LESSONS.filter(id => films[id])) {
    for (const settings of [{}, ...(films[id].controls ?? []).flatMap(control => control.options.map(option =>
      ({ [control.key]: option.value })))]) {
      for (const event of events(id, settings).events) {
        assert.doesNotMatch(event.label, /\b\w*[b-df-hj-np-tv-z]ys\b/i, `${id}: ${event.label}`);
        // Under every setting, not only the one a page opens on: a film's words take the book's apostrophe.
        for (const text of [event.label, event.note]) assert.doesNotMatch(text, /[\w)]'[a-z]/, `${id}: ${text}`);
        for (const bar of Object.values(event.bars)) for (const segment of bar)
          assert.doesNotMatch(segment.label, /\b\w*[b-df-hj-np-tv-z]ys\b/i, `${id}: ${segment.label}`);
      }
    }
  }
});

test("a stage of these lessons marks each run of code lines once, never as two ranges that touch", skip, () => {
  const script = ["import json, sys", "sys.path.insert(0, 'scripts')", "import build_book",
    "course = json.load(open('book/learn/curriculum.json', encoding='utf-8'))",
    "lessons = {lesson['id']: lesson for lesson in course['lessons']}",
    `print(json.dumps({id: build_book.code_steps(lessons[id]['codeSteps'], [build_book.snippet(r) for r in lessons[id]['code']])
      for id in ${JSON.stringify(LESSONS)} if 'codeSteps' in lessons[id]}))`].join("\n");
  const steps = JSON.parse(python(["-c", script]));
  for (const [id, stages] of Object.entries(steps)) for (const [stage, ranges] of Object.entries(stages)) {
    const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    sorted.slice(1).forEach((range, i) => assert.ok(range[0] !== sorted[i][0] || range[1] > sorted[i][2] + 1,
      `${id} ${stage}: ${JSON.stringify(sorted[i])} and ${JSON.stringify(range)} touch`));
  }
});

test("the Agent Teams figure plays examples/53_agent_team.py in its order, with its words", skip, () => {
  const printed = python(["-m", "examples.53_agent_team"]);
  // The order the figure plays: the checker is refused, the drafter claims and publishes, then messages the idle
  // checker, whose message wakes it; its second run claims and publishes T3.
  const order = ["checker  claim_task T3 refused: dependencies are not completed", "drafter  claim_task T1 at revision 0, now 1",
    "drafter  publish_task T1", "drafter  send_message to checker", "mail     drafter -> checker (woke it)",
    "checker  claim_task T3 at revision 0, now 1", "checker  publish_task T3"].map(prefix => firstAt(printed, prefix));
  assert.ok(order.every((at, i) => at >= 0 && at > (order[i - 1] ?? -1)), JSON.stringify(order));
  assert.match(printed, /^tasks    T1 completed drafter r2 \| T2 completed drafter r2 \| T3 completed checker r2$/m);
  assert.match(printed, /^runs: checker 2 \(stopped\), drafter 1 \(stopped\)$/m);
  // The refusal, the note and each idle notice the lead hears, as the figure writes them.
  assert.ok(printed.includes(`refused: ${cell("teams", "checker-refused").detail}`));
  assert.ok(printed.includes(`(woke it): ${cell("teams", "checker-mail").detail}`));
  const section = lines(printed.split("---- the lead heard, and answered ----\n")[1].split("---- result ----")[0])
    .filter(Boolean);
  const heard = section.filter(line => !line.startsWith("  lead: "));
  assert.deepEqual(heard, ["lead-heard-1", "lead-heard-2", "lead-heard-3"].map(key => {
    const { title, detail } = cell("teams", key);
    return `${title.replace("[Teammate idle] ", "")} idle: ${detail}`;
  }));
  // Each notice wakes the lead, and the lead answers it: the figure runs the lead on each one, as team.run does.
  const answers = section.filter(line => line.startsWith("  lead: ")).map(line => line.slice(8));
  assert.equal(answers.length, heard.length);
  const all = frames("teams");
  const leads = lessonDiagrams.teams.cells.filter(item => item.member === "lead").map(item => item.id);
  answers.forEach((answer, index) => {
    const notice = `lead-heard-${index + 1}`;
    // The frame the notice lands in wakes the lead: it runs.
    const woke = all.findIndex(frame => frame.changes[notice]?.tone === "ok");
    assert.equal(all[woke].changes.lead.status, "Running", notice);
    assert.ok(all[woke].cascade.flat().indexOf("lead") > all[woke].cascade.flat().indexOf(notice), notice);
    if (answer === "shutdown_teammate × 2") {
      // The last notice brings the shutdowns, in the frame after it.
      assert.equal(all[woke + 1].changes.lead.detail, answer);
      return;
    }
    // Under the notice in the lead's Session stands its answer, shown in the next frame as the lead waits again.
    const said = leads[leads.indexOf(notice) + 1];
    assert.deepEqual([cell("teams", said).role, cell("teams", said).title], ["assistant", answer]);
    assert.equal(all[woke + 1].changes[said].tone, "ok", said);
    assert.equal(all[woke + 1].changes.lead.status, "Waiting for mail", said);
    // A reply is quoted, so its own full stop does not end the sentence it stands in (ML8-02).
    assert.ok(all[woke + 1].caption.includes(`**“${answer}”**`), all[woke + 1].caption);
  });
  assert.ok(all.every(frame => !/[.!?]\*\* [a-z]/.test(frame.caption)), "a bold span ends its sentence mid-sentence");
  // Between two notices the lead never holds another notice unanswered: no two notices stand next to each other.
  const roles = leads.map(id => cell("teams", id).role).filter(Boolean);
  roles.forEach((role, index) => assert.ok(!(role === "notice" && roles[index + 1] === "notice"), roles.join(", ")));
  // The totals the checker publishes in the figure's sentence.
  const total = frames("teams").find(frame => frame.caption.includes("publishes the totals")).caption;
  const [, travel, meals, sum] = printed.match(/^published totals: Travel (\d+) \+ meals (\d+) = (\d+)$/m);
  assert.ok(total.includes(`**${travel} + ${meals} = ${sum}**`), total);
  // Every teammate ends stopped in the figure, as in the run.
  const end = lessonDiagramState("teams", Infinity).cells;
  assert.deepEqual([end.checker.status, end.drafter.status], ["Stopped", "Stopped"]);
});

test("the Agent Teams figure and trace hand a freed run slot on at once, as examples/53_agent_team.py runs", skip, () => {
  const printed = python(["-m", "examples.53_agent_team"]);
  const slots = Number(readFileSync(new URL("examples/53_agent_team.py", root), "utf8").match(/max_running=(\d+)/)[1]);
  assert.equal(slots, 1);
  // Team._next starts a waiting teammate as soon as fewer than max_running teammates run, and the lead is not
  // counted: no frame holds a teammate waiting while a slot is free, or more teammates running than there are slots.
  const all = frames("teams");
  const teammates = ["checker", "drafter"];
  all.forEach((frame, index) => {
    const cells = lessonDiagramState("teams", index).cells;
    const running = teammates.filter(id => cells[id].status === "Running").length;
    assert.ok(running <= slots, `${index}: ${running} running`);
    if (teammates.some(id => cells[id].status === "Waiting")) assert.equal(running, slots, `${index}: ${frame.caption}`);
  });
  // The example's order: the refused checker's run ends, and the drafter's first call comes next; the drafter's run
  // ends after its message, and the checker's claim comes next. In the figure each hand-over is one frame, the
  // teammate that goes idle first, then the one that takes its slot, before the lead hears of the run that ended. The
  // drafter's hand-over wakes the checker with its message: the checker takes it in first, then the lead hears.
  const calls = lines(printed).filter(line => /^(lead|checker|drafter) +\w+_\w+ /.test(line));
  const next = prefix => calls[calls.findIndex(line => line.startsWith(prefix)) + 1];
  assert.match(next("checker  claim_task T3 refused"), /^drafter  claim_task T1 /);
  assert.match(next("drafter  send_message to checker"), /^checker  claim_task T3 at revision 0/);
  for (const [from, to, heard, between] of [["checker", "drafter", "lead-heard-1", []],
    ["drafter", "checker", "lead-heard-2", ["checker-note"]]]) {
    const handed = all.findIndex(frame => frame.changes[from]?.status === "Idle" && frame.changes[to]?.status === "Running");
    assert.ok(handed > 0, `${from} → ${to}`);
    assert.deepEqual(all[handed].cascade, [[from], [to]]);
    assert.equal(all[handed].transfers.length, 0);
    assert.equal(lessonDiagramState("teams", handed - 1).cells[to].status, "Waiting");
    assert.equal(all.findIndex(frame => frame.changes[heard]?.tone === "ok"), handed + 1 + between.length, heard);
    between.forEach((key, i) => assert.equal(all[handed + 1 + i].changes[key]?.tone, "ok", key));
  }
  // The frame where the lead wakes while a teammate runs says the lead's runs take no slot.
  const woke = all.find(frame => frame.changes["lead-heard-1"]?.tone === "ok");
  assert.match(woke.caption, /The lead’s own runs take \*\*no slot\*\*\./);
  // The Run trace plays the same order: each slot is taken right after the run that freed it ends, before the lead's
  // wake, and the trace says the lead takes none.
  const trace = events("teams").events;
  for (const [from, to] of [["checker", "drafter"], ["drafter", "checker"]]) {
    const ended = trace.findIndex(event => event.label.startsWith(`${from}’s run ends → idle`));
    assert.equal(trace[ended + 1].label, `${to} waiting → running · the freed slot`);
    assert.equal(trace[ended + 1].tag, to);
    assert.match(trace[ended + 2].label, /^wake: notice stored · resume the lead$/);
  }
  assert.ok(trace.some(event => /The lead’s runs take no slot/.test(event.note)));
  const firstClaim = trace.findIndex(event => event.label.startsWith('claim_task("T1")'));
  assert.ok(trace.findIndex(event => event.label.startsWith("drafter waiting → running")) < firstClaim);
});

// What a flow figure draws of a thing: its role chips, and its lines, a line a wrap continues, indented, joined to
// the one before it, so each paragraph reads as the example has it.
const decode = text => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&amp;/g, "&");
function thingOf(figure, key) {
  const open = `data-thing="${key}">`, start = figure.indexOf(open) + open.length;
  assert.ok(start >= open.length, key);
  let depth = 1;
  for (const tag of figure.slice(start).matchAll(/<(\/?)div\b/g)) {
    depth += tag[1] ? -1 : 1;
    if (!depth) return figure.slice(start, start + tag.index);
  }
  throw new Error(key);
}
const said = html => [...html.matchAll(/<span class="flow-said-lines[^"]*">((?:<span>[^<]*<\/span>)*)<\/span>/g)]
  .flatMap(([, inner]) => [...inner.matchAll(/<span>([^<]*)<\/span>/g)].map(([, text]) => decode(text)))
  .reduce((rows, line) => (line.startsWith("  ") ? [...rows.slice(0, -1), `${rows.at(-1)} ${line.trim()}`]
    : [...rows, line]), []);
const roles = html => [...html.matchAll(/<span class="player-chip[^"]*">([^<]*)<\/span>/g)].map(([, role]) => role);
const rowsOf = (figure, key) => said(thingOf(figure, key));
// Every frame of a flow figure, in order, with its stage's name.
const flowRun = (id, options) => flowStages(id).flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map(frame => ({ stage: stage.name, ...flowState(id, s, frame, options) })));
const firstShown = (run, key) => run.findIndex(state => state.things[key].show);

test("the Subagents figure plays examples/10_subagents.py: the parent's Context and each reader's Session", skip, () => {
  const ten = python(["-m", "examples.10_subagents"]), source = readFileSync(new URL("examples/10_subagents.py", root), "utf8");
  const figure = flowMarkup("subagents"), run = flowRun("subagents");
  const [one, two] = SUBAGENTS_RUN.readers;
  // Three stages, eleven frames, each caption one short sentence.
  assert.deepEqual(flowStages("subagents").map(stage => [stage.name, stage.frames]), [["Spawn", 4], ["Read", 4], ["Collect", 3]]);
  for (const { caption } of run) assert.ok(caption.length <= 72 && /^[^.]+(?:\.\d[^.]*)*\.$/.test(caption), caption);
  // The parent's Context holds the example's history, message by message: the role of each row, then its words.
  const parent = ["c1", "c2", "c3", "c4", "c5", "c6", "c7"];
  assert.deepEqual(parent.flatMap(key => roles(thingOf(figure, key))),
    ten.match(/^parent's history: (.+)$/m)[1].split(", "));
  assert.match(ten, new RegExp(`^you: ${SUBAGENTS_RUN.ask}$`, "m"));
  assert.deepEqual(rowsOf(figure, "c1"), [SUBAGENTS_RUN.ask]);
  const spawns = [...ten.matchAll(/^ {2}spawn_agent\((.+)\)$/gm)].map(([, args]) => JSON.parse(args));
  assert.deepEqual(spawns, SUBAGENTS_RUN.readers.map(({ task }) => ({ agent: "reader", task })));
  assert.deepEqual(rowsOf(figure, "c2"), SUBAGENTS_RUN.readers.map(({ task }) =>
    `Tool call: spawn_agent(reader, ${task.split(" ").slice(0, 4).join(" ")} …)`));
  assert.deepEqual(rowsOf(figure, "c3"), SUBAGENTS_RUN.readers.map(({ id }) => `{"id": "${id}", "status": "running"}`));
  assert.deepEqual(JSON.parse(ten.match(/^ {2}wait_agent\((.+)\)$/m)[1]), SUBAGENTS_RUN.wait);
  assert.deepEqual(rowsOf(figure, "c4"), ["Tool call: wait_agent(agent-2, timeout=10)"]);
  assert.deepEqual(JSON.parse(rowsOf(figure, "c5")[0]), { id: two.id, agent: "reader", status: "completed", answer: two.answer });
  assert.deepEqual(rowsOf(figure, "c6"), [ten.match(/^ {2}notice before the next request: (.+)$/m)[1]]);
  assert.deepEqual(rowsOf(figure, "c7"), [ten.match(/^assistant: (.+)$/m)[1]]);
  // No license text reaches the parent: no row of its Context holds a word of either.
  assert.match(ten, /^license text in the parent's history: False$/m);
  for (const key of parent) for (const { text } of SUBAGENTS_RUN.readers) assert.ok(!rowsOf(figure, key).join(" ").includes(text.slice(0, 20)), key);
  // Each reader's Session holds its own history: the system prompt its Agent has, its task, its read, the license's
  // opening, cut, and its answer.
  for (const [n, reader] of SUBAGENTS_RUN.readers.entries()) {
    const keys = ["s", "u", "c", "t", "a"].map(part => `k${n + 1}${part}`);
    assert.match(ten, new RegExp(`^${reader.id}: '${reader.task}' -> '${reader.answer}'; its history: ${
      keys.map(key => roles(thingOf(figure, key))[0]).join(", ")}$`, "m"));
    assert.ok(source.includes(`system_prompt="${SUBAGENTS_RUN.system}"`));
    assert.deepEqual(keys.map(key => rowsOf(figure, key)[0]).slice(0, 3),
      [SUBAGENTS_RUN.system, reader.task, `Tool call: read_license(${reader.package})`]);
    const shown = rowsOf(figure, keys[3])[0];
    assert.ok(shown.endsWith(" …") && reader.text.startsWith(shown.slice(0, -2)), shown);
    assert.ok(source.includes(`"${reader.package}": "${reader.text.slice(0, 40)}`), reader.package);
    assert.deepEqual(rowsOf(figure, keys[4]), [reader.answer]);
  }
  // The order the example's holds make: the wait call, then the httpx answer, which nothing waits for, then the
  // requests answer; wait_agent's result, then the notice, then the parent's answer.
  assert.ok(ten.indexOf(`(${one.id} completed: ${one.answer})`) < ten.indexOf(`(${two.id} completed: ${two.answer})`));
  const order = ["c4", "k1a", "k2a", "c5", "c6", "c7"].map(key => firstShown(run, key));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.equal(new Set(order).size, order.length);
  // A reader's pill stands in its slot from its spawn, and goes back with its answer: agent-2's to Tools, agent-1's
  // to Context, as its notice.
  const spawned = firstShown(run, "p1");
  assert.equal(spawned, firstShown(run, "k1s"));
  assert.ok(run[firstShown(run, "c5")].active.includes("answer") && !run[firstShown(run, "c5")].things.p2.show);
  assert.ok(run[firstShown(run, "c6")].active.includes("notice") && !run[firstShown(run, "c6")].things.p1.show);
  // spawn_agent returns before the child has done anything, and the runtime's loop reads the inbox, where a report
  // nothing waited for stands, before each request.
  const subagents = readFileSync(new URL("agent/ext/agents/subagents.py", root), "utf8");
  const spawn = subagents.slice(subagents.indexOf("    def spawn("), subagents.indexOf("    def wait("));
  assert.ok(spawn.indexOf("child.thread.start()") < spawn.indexOf('return {"id": child.id, "status": "running"}'));
  const loop = readFileSync(new URL("agent/loop.py", root), "utf8");
  const method = name => { const at = loop.indexOf(`    def ${name}(`); return loop.slice(at, loop.indexOf("\n    def ", at)); };
  const turn = method("run").slice(method("run").indexOf("for turn in range(1, self.max_turns + 1):"));
  assert.ok(turn.indexOf("yield from self._begin_turn(run, input_ready)") < turn.indexOf("yield from self._send(run, request)"));
  assert.ok(method("_begin_turn").includes("self._commit(run, self.inbox())"));
  // The specimen's tasks are the example's, and the code card marks the lines each stage runs.
  const lesson = course.lessons.find(item => item.id === "subagents");
  const tasks = lesson.resources.find(block => block.kind === "specimen").parts.slice(1).map(part => part.lines[0].replaceAll("**", ""));
  assert.deepEqual(tasks, SUBAGENTS_RUN.readers.map(({ task }) => task));
  assert.deepEqual(Object.keys(lesson.codeSteps), flowStages("subagents").map(stage => stage.name));
  // With max_running = 1 the second spawn is refused while the first child reads, as the text says.
  assert.match(ten, /the second spawn is refused: 1 subagents are already running/);
});

test("the Agent Swarm figure plays examples/51_agent_swarm.py: its slots, which items wait, and the table", skip, () => {
  const out = python(["-m", "examples.51_agent_swarm"]), source = readFileSync(new URL("examples/51_agent_swarm.py", root), "utf8");
  const figure = flowMarkup("swarm"), run = flowRun("swarm");
  assert.deepEqual(flowStages("swarm").map(stage => [stage.name, stage.frames]),
    [["One call", 3], ["A slot frees", 4], ["A failure is a row", 3], ["One table", 2]]);
  for (const { caption } of run) assert.ok(caption.length <= 72 && /^[^.]+(?:\.\d[^.]*)*\.$/.test(caption), caption);
  // The call, its task and its items, and the order the clerks start and stop in, are the example's.
  assert.ok(source.includes(`TASK = "${SWARM_RUN.task}"`));
  assert.match(out, new RegExp(`^you: ${SWARM_RUN.ask}$`, "m"));
  assert.match(out, /^model requests: parent 2, clerks 12, at most 3 at a time$/m);
  assert.deepEqual(SWARM_RUN.requests, { parent: 2, clerks: 12 });
  assert.equal(SWARM_RUN.maxRunning, 3);
  assert.deepEqual(lines(out).filter(line => /^\w+: (started|completed|failed)$/.test(line)).map(line => {
    const [item, what] = line.split(": ");
    return [what === "started" ? "start" : "stop", item];
  }), SWARM_ORDER);
  assert.deepEqual(rowsOf(figure, "q1"), [SWARM_RUN.ask]);
  assert.deepEqual(rowsOf(figure, "q2"), [`Tool call: run_swarm(clerk, Total the July {item} receipts: …, [${SWARM_RUN.items.join(", ")}])`]);
  // The table the parent receives is the example's, row for row, and its answer.
  const table = lines(out).slice(lines(out).indexOf("table:") + 1, lines(out).indexOf("table:") + 7);
  assert.deepEqual(table, SWARM_RUN.items.map((item, n) => `[${n + 1}] ${item}: ${SWARM_RUN.rows[n]}`));
  assert.deepEqual(rowsOf(figure, "q3"), table);
  assert.deepEqual(rowsOf(figure, "q4"), [out.match(/^answer: (.+)$/m)[1]]);
  assert.match(out, /^notices after the table: 0$/m);
  // Each item's row, face by face: waiting for a slot, its child running, the row its report makes.
  for (const [n, item] of SWARM_RUN.items.entries()) {
    const faces = thingOf(figure, `r${n + 1}`).split('<span class="flow-face">').slice(1);
    assert.deepEqual(faces.map(face => decode(face.match(/<span class="flow-source">([^<]*)<\/span>/)[1])),
      Array(3).fill(`[${n + 1}] ${item}`));
    assert.deepEqual(faces.map(face => said(face)[0]), ["waiting for a slot", `agent-${n + 1} running`, SWARM_RUN.rows[n]]);
  }
  // Frame by frame, the rows run_swarm keeps say which items run and which wait, as the order has them: never more
  // than three running, and an item waits only while three run, or until the next frame, when the first waiting
  // takes the slot a stop freed. A pill in a slot names each item that runs.
  const face = (state, n) => ["wait", "run", "done"][Number(state.things[`r${n + 1}`].is.match(/\bface-(\d)\b/)[1])];
  const running = new Set(), stopped = new Set();
  let step = 0;
  for (const [index, state] of run.entries()) {
    if (index < firstShown(run, "r1")) continue;
    const faces = SWARM_RUN.items.map((_, n) => face(state, n));
    const runs = SWARM_RUN.items.filter((_, n) => faces[n] === "run");
    // Step the example's order to this frame: every start and stop the frame's rows show.
    while (step < SWARM_ORDER.length && (SWARM_ORDER[step][0] === "start" ? runs.includes(SWARM_ORDER[step][1])
      : faces[SWARM_RUN.items.indexOf(SWARM_ORDER[step][1])] === "done")) {
      const [what, item] = SWARM_ORDER[step++];
      if (what === "start") running.add(item); else { running.delete(item); stopped.add(item); }
    }
    assert.deepEqual(runs, SWARM_RUN.items.filter(item => running.has(item)), state.caption);
    assert.ok(runs.length <= SWARM_RUN.maxRunning, state.caption);
    const first = faces.indexOf("wait");
    if (first >= 0 && runs.length < SWARM_RUN.maxRunning) assert.equal(face(run[index + 1], first), "run", state.caption);
    for (const item of runs) assert.ok(state.things[item].show, `${state.caption}: ${item}`);
  }
  assert.equal(step, SWARM_ORDER.length);
  // The table joins Context only once every clerk has stopped: run_swarm reports no child before then.
  const tableAt = firstShown(run, "q3");
  assert.ok(SWARM_RUN.items.every((_, n) => face(run[tableAt - 1], n) === "done"));
  assert.match(run[tableAt].caption, /^Every clerk has stopped/);
  const swarm = readFileSync(new URL("agent/ext/agents/swarm.py", root), "utf8");
  assert.ok(swarm.indexOf("while waiting and len(self.subagents.running()) < self.subagents.max_running:")
    < swarm.indexOf("# Only now is each child reported"));
  // The hardware clerk's row is its failure, and its pill shows it stopped.
  const failed = run.findIndex(state => state.things.r4.is.includes("is-stopped"));
  assert.ok(failed > 0 && run[failed].things.hardware.is.includes("is-stopped"));
  assert.match(source, /the scans are unreadable/);
  assert.deepEqual(Object.keys(course.lessons.find(item => item.id === "swarm").codeSteps), flowStages("swarm").map(stage => stage.name));
});

test("the Remote Agents film plays examples/75_a2a.py: the card, the remote child's answer and the streamed task", skip, () => {
  const printed = python(["-m", "examples.75_a2a"]);
  const said = prefix => lines(printed).find(line => line.startsWith(prefix)).slice(prefix.length).trim();
  assert.equal(said("Agent card:"), REMOTE.card.join(" - "));
  assert.equal(said("Interface:"), REMOTE.face);
  assert.equal(said("Skills:"), REMOTE.skill);
  assert.equal(said("wait_agent:"), `completed - ${REMOTE.answer}`);
  assert.equal(said("Parent answer:"), REMOTE.parent);
  assert.match(said("Task on the server:"), /^TASK_STATE_COMPLETED with 2 messages;/);
  const streamed = lines(printed).slice(firstAt(printed, "Streaming a second question:") + 1).filter(Boolean);
  assert.deepEqual(streamed.map(line => line.trim()), REMOTE.streamed.map(([kind, text]) => `${kind} ${text}`));
  // The film says the same, in the same order: the card, the question, the child's answer, the parent's.
  const run = events("remote-agents");
  const labels = run.events.map(event => event.label);
  const at = label => labels.findIndex(text => text.startsWith(label));
  const order = [`card · ${REMOTE.card[0]} · ${REMOTE.face}`, REMOTE.question, "tool_calls · spawn_agent(policy)",
    "SendMessage", "tool_calls · wait_agent", "read_policy", "→ completed: ", REMOTE.parent];
  assert.ok(order.every(label => at(label) >= 0), labels.join("\n"));
  assert.deepEqual(order.map(at), [...order.map(at)].sort((a, b) => a - b));
  assert.ok(REMOTE.answer.startsWith(labels[at("→ completed: ")].slice("→ completed: ".length).replace(/…$/, "")));
  // Its stream plays the updates the client printed, each by its kind and state.
  const stream = run.phases.find(phase => phase.title === "Stream").events.slice(1);
  assert.deepEqual(stream.map(event => event.label.split(" · ")[0]), REMOTE.streamed.map(([kind]) => kind));
  stream.forEach((event, i) => assert.ok(REMOTE.streamed[i][1].replace("TASK_STATE_", "")
    .startsWith(event.label.split(" · ")[1].replace(/…$/, "")), event.label));
  // The policy text stays in the policy agent's Session: the parent's history gets only the answer.
  const end = run.events.at(-1).bars;
  assert.ok(end.there.some(segment => segment.label === "policy text"));
  assert.ok(!end.here.some(segment => segment.label === "policy text"));
  // Cancelled, the server's task ends CANCELED and the parent is told the child was cancelled.
  const cancelled = events("remote-agents", { parent: "cancels" });
  assert.equal(cancelled.events.at(-1).counter.value, "CANCELED");
  assert.match(cancelled.events.at(-1).label, /cancelled$/);
  // The figure plays the same run, its rows the lines the example prints and the messages its client sends.
  const example = readFileSync(new URL("examples/75_a2a.py", root), "utf8");
  const a2a = readFileSync(new URL("agent/ext/agents/a2a.py", root), "utf8");
  const text = row => row.lines.map(line => [].concat(line)[0]);
  assert.match(a2a, /^CARD_PATH = "\/\.well-known\/agent-card\.json"$/m);
  assert.deepEqual(text(A2A_WIRE.get), ["GET /.well-known/agent-card.json"]);
  assert.deepEqual(text(A2A_WIRE.card), lines(printed).slice(0, 3));
  // SendMessage carries the child's task, the question the parent spawned it with, as a user's message; the client
  // asks for the task at once.
  const asked = example.match(/\('spawn_agent', \{'agent': 'policy', 'task': '([^']+)'\}\)/)[1];
  assert.deepEqual(text(A2A_WIRE.send), ["SendMessage", `ROLE_USER: ${asked}`, "returnImmediately: true"]);
  assert.match(a2a, /params\["configuration"\] = \{"returnImmediately": True\}/);
  assert.match(a2a, /"role": "ROLE_USER", "parts": \[\{"text": text\}\]/);
  // Offline the task is done before the server answers: the reply holds it COMPLETED, its answer the artifact.
  assert.match(a2a, /artifact = \{"artifactId": str\(uuid\.uuid4\(\)\), "name": "answer",/);
  assert.deepEqual(text(A2A_WIRE.task), ["task TASK_STATE_COMPLETED", `artifact answer: ${REMOTE.answer}`]);
  // The stream: its question, then each response as the client printed it.
  assert.equal(text(A2A_WIRE.stream)[1], `ROLE_USER: ${example.match(/remote\.stream\('([^']+)'\)/)[1]}`);
  assert.deepEqual(["submitted", "working", "calling", "artifact", "completed"].map(key => text(A2A_WIRE[key])[0]),
    streamed.map(line => line.trim()));
  // The policy agent's Session holds its question, its tool call, the policy text and its answer; the parent gets
  // only the answer, by wait_agent.
  assert.equal(A2A_POLICY, example.match(/^POLICY = '([^']+)'$/m)[1]);
  assert.deepEqual(Object.values(A2A_SESSION).map(({ role, lines: [line] }) => [role, line]),
    [["user", asked], ["assistant", "Tool call: read_policy()"], ["tool", A2A_POLICY], ["assistant", REMOTE.answer]]);
  assert.match(example, /\[\('read_policy', \{\}\)\]/);
  const shown = flowStages("remote-agents").flatMap((stage, s) =>
    Array.from({ length: stage.frames }, (_, f) => flowState("remote-agents", s, f)));
  const metric = (frame, id) => [].concat(frame.metrics[id])[0];
  // The parent's answer stands beside the parent once it answers, as the example prints it.
  assert.equal(A2A_ANSWER, said("Parent answer:"));
  assert.ok(flowMarkup("remote-agents").includes(`<span class="flow-answer" style="width:196px">“${A2A_ANSWER}”</span>`));
  assert.equal(metric(shown.at(-1), "waited"), said("wait_agent:").split(" - ")[0]);
  // Each task's states on the server, in order, as the readout shows them: SUBMITTED, WORKING, COMPLETED.
  const states = shown.map(frame => metric(frame, "task")).filter((state, i, all) => state !== all[i - 1]);
  assert.deepEqual(states, ["none", "SUBMITTED", "WORKING", "COMPLETED", "none", "SUBMITTED", "WORKING", "COMPLETED"]);
  // The answer reaches the parent after the reply to SendMessage, the policy text never: no row of the wire holds it.
  const reply = shown.findIndex(frame => frame.things.task.show);
  const answered = shown.findIndex(frame => frame.things.said.show);
  assert.equal(shown[answered].caption, `The parent answers: ${REMOTE.parent}`);
  assert.ok(reply > 0 && answered > reply);
  assert.ok(Object.values(A2A_WIRE).every(row => !text(row).join(" ").includes(A2A_POLICY)));
  assert.ok(shown.slice(answered).every(frame => frame.things.policy.show));
  for (const frame of shown) assert.ok(frame.caption.length <= 72 && frame.caption.endsWith("."), frame.caption);
  assert.equal(lessonDiagrams["remote-agents"], undefined);
  // Every call the A2A client makes stands under Go deeper, after the idea: the three the figure plays, GetTask,
  // which the example's client does not need, and CancelTask. The waits between GetTask calls are RemoteAgent's.
  const calls = leadSections("remote-agents").find(section => section.title === "A2A, call by call");
  assert.ok(calls.figure.includes("CancelTask") && calls.text.includes("**CancelTask**") && calls.text.includes("**GetTask**"));
  assert.match(a2a, /^POLL = \(0\.05, 1\.0\)/m);
  assert.ok(calls.figure.includes("after 50 ms, then twice as long each time, up to a second"));
  assert.ok(!course.lessons.find(item => item.id === "remote-agents").resources.some(block => block.title === calls.title));
});

test("the Plans & Verification figure plays examples/18_planning.py: A fails, the comparison is refused, B stands", skip, () => {
  const printed = python(["-m", "examples.18_planning"]);
  const steps = lines(printed).filter(line => /^(run|revise)_step /.test(line));
  assert.deepEqual(steps.map(line => line.split(":")[0] + ": " + line.split(": ")[1].split(/[,:]/)[0]),
    ["run_step a: failed", "run_step b: verified", "run_step compare: refused", "revise_step a: invalidated a",
      "run_step a: verified", "run_step compare: verified"]);
  assert.match(printed, /^verification history: a failed, b verified, a verified, compare verified$/m);
  // The dates and the total the figure shows, from the exports the example reads.
  const states = frames("planning").map((_, index) => lessonDiagramState("planning", index).cells);
  const day = iso => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", day: "numeric", timeZone: "UTC" })
    .split(" ").reverse().join(" ");
  assert.equal(states[1]["source-a"].detail, `Through ${day(steps[0].match(/through (\S+),/)[1])}`);
  assert.equal(states[2]["source-b"].detail, `Through ${day(steps[1].match(/through (\S+),/)[1])}`);
  assert.deepEqual([states[3].compare.status, states[3].compare.detail], ["Refused", printed.match(/refused: (.+)$/m)[1]]);
  // The revision resets A and the comparison; B is not read again.
  assert.match(printed, /^revise_step a: invalidated a, compare$/m);
  assert.equal(lines(printed).filter(line => line.startsWith("run_step b")).length, 1);
  assert.deepEqual(states[4]["source-b"], states[2]["source-b"]);
  const total = printed.match(/totals ([\d,]+) and ([\d,]+)$/m);
  assert.equal(total[1], total[2]);
  assert.equal(states.at(-1).compare.detail, `$${total[1]} each`);
});

test("Plans & Verification's plan mode flow plays examples/72_plan_mode.py: its rule, each call and the files", skip, () => {
  const printed = python(["-m", "examples.72_plan_mode"]);
  const code = readFileSync(new URL("examples/72_plan_mode.py", root), "utf8");
  const figure = flowMarkup("planning");
  // A thing's words, as the figure draws them.
  const words = (key) => figure.split(`data-thing="${key}">`)[1].split('<div class="flow-thing"')[0]
    .split('<div class="flow-foot')[0].replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
  const states = flowStages("planning").flatMap((stage, s) =>
    [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("planning", s, frame) })));
  const atEnd = (name) => states.filter((state) => state.stage === name).at(-1);
  // The rule's rows are plan_mode's: plan's four tools and their checks, and build's entry for every tool.
  const plan = code.match(/rules = \{"plan": \{([\s\S]*?)\},/)[1];
  const planned = [...plan.matchAll(/"(\w+)": (\w+)/g)].map(([, tool, check]) => ["plan", tool, check]);
  assert.deepEqual(PLAN_MODE.rules.slice(0, 4), planned);
  assert.match(code, /"build": \{tool\.name: anything for tool in tools\}/);
  assert.deepEqual(PLAN_MODE.rules[4], ["build", "every tool", "anything"]);
  PLAN_MODE.rules.forEach((rule, n) => assert.equal(words(`r${n}`), rule.join(" ")));
  // Each call stands in the row that decides it, as the example prints it, in the order it makes them: the cell
  // shows once its call is made, and build's row holds its second call in its first's place.
  const ran = lines(printed).map((line) => line.match(/^(plan|build) +(\w+_file) (\S+): (allowed|refused)/))
    .filter(Boolean).map(([, mode, tool, file, verdict]) => ({ mode, tool, cell: `${file}: ${verdict}` }));
  const made = [];
  states.forEach((state, n) => {
    for (const key of Object.keys(PLAN_MODE.calls)) {
      if (state.things[`${key}Cell`].show && !states[n - 1]?.things[`${key}Cell`].show) made.push(key);
    }
  });
  assert.deepEqual(made, ["read", "edit", "write", "reread", "rebuild"]);
  assert.equal(ran.length, made.length);
  made.forEach((key, n) => {
    const [row] = PLAN_MODE.calls[key], [mode, tool] = PLAN_MODE.rules[row];
    assert.equal(words(`${key}Cell`), ran[n].cell, key);
    assert.equal(mode, ran[n].mode, key);
    if (mode === "plan") assert.equal(tool, ran[n].tool, key);
    const shown = states.find((state) => state.things[`${key}Cell`].show);
    assert.equal(words(shown.things.modePlan.show ? "modePlan" : "modeBuild"), mode, key);
  });
  assert.match(printed, /refused: operation exceeds the current capability$/m);
  // The Workspace's lines are the module's and the plan's, and the edit leaves line 2 as the example prints it.
  const module = code.match(/^EXPORT = '''([\s\S]*?)'''/m)[1].replace(/\n$/, "").split("\n");
  assert.deepEqual(PLAN_MODE.module, module);
  const written = printed.split("plan.md, which the person reads and approves:\n")[1].split("\nbuild")[0]
    .split("\n").map((line) => line.trim());
  assert.deepEqual(PLAN_MODE.plan, written);
  assert.ok(printed.includes(`total() now: ${PLAN_MODE.fixed.trim()}`));
  assert.ok(code.includes('"old_text": "for expense in expenses[1:])", "new_text": "for expense in expenses)"'));
  assert.equal(PLAN_MODE.fixed, module[1].replace("expenses[1:])", "expenses)"));
  // The mode turns to build only once Ada approves; plan.md is written in plan mode, report_export.py only in build.
  const shows = (state, key) => state.things[key].show;
  assert.deepEqual(["Read", "Refuse", "Write the plan", "Approve", "Build"].map((name) => shows(atEnd(name), "modeBuild")),
    [false, false, false, true, true]);
  assert.ok(!shows(atEnd("Refuse"), "pl1") && shows(atEnd("Write the plan"), "pl1"));
  assert.ok(shows(atEnd("Approve"), "ex2") && !shows(atEnd("Build"), "ex2") && shows(atEnd("Build"), "ex2new"));
  // Build mode is a second run on the same session, as the example makes it, and that run reads the plan first.
  assert.ok(states.some((state) => /starts the next run in build mode, on the same Session\./.test(state.caption)));
  assert.match(code, /result = agent\.run\(task, session=session, context=\{"mode": mode/);
  assert.match(printed, /^build +read_file plan\.md: allowed$/m);
  // The lesson marks the example's rule at each stage the flow plays.
  const lesson = course.lessons.find((item) => item.id === "planning");
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["comparison", "diagram", "terms", "flow"]);
  // Two kinds of plan, each said before its figure: the app's list of checked steps above the table, and, between the
  // two figures, the model's own plan.md, which the one rule keeps to itself until a person approves. The subtitle
  // says the app checks the steps; it never says the model's plan is verified.
  assert.match(leadSections("planning")[0].text, /\*\*tool steps\*\* the app sets before the run/);
  const twoModes = lesson.resources.find((block) => block.kind === "terms");
  assert.match(twoModes.text, /the plan is \*\*the model’s own\*\*/);
  assert.deepEqual(twoModes.items.map(([name]) => name), ["Plan mode", "Build mode"]);
  assert.match(lesson.summary, /^The app checks each step/);
  for (const stage of flowStages("planning")) assert.ok(stage.name in lesson.codeSteps, stage.name);
  assert.ok(lesson.code.includes("examples/72_plan_mode.py::plan_mode"));
});

test("the Agent Coordination figure plays examples/22_coordination.py: the Board's tasks and the report's revisions", skip, () => {
  const printed = python(["-m", "examples.22_coordination"]);
  const code = readFileSync(new URL("examples/22_coordination.py", root), "utf8");
  const all = flowStages("coordination").flatMap((stage, s) =>
    [...Array(stage.frames).keys()].map(frame => ({ stage: stage.name, ...flowState("coordination", s, frame) })));
  const at = name => all.filter(state => state.stage === name).at(-1);
  const shown = state => Object.keys(state.things).filter(key => state.things[key].show);
  // The Tasks panel's rows are the tasks the example adds, each owned by the worker that claims it; the report's
  // lines are the sections the workers publish.
  for (const [id, description, owner] of COORDINATION_RUN.tasks) {
    assert.ok(code.includes(`board.add("${id}", "${description}")`), id);
    assert.match(printed, new RegExp(`^${owner} +claim_task ${id}: at revision 0, now 1$`, "m"));
  }
  const [intro, appendix] = COORDINATION_RUN.lines;
  assert.ok(code.includes(`("intro", "${intro}")`) && code.includes(`("appendix", "${appendix}")`));
  // Lea's draft is published as revision 1 and her task completes; Bo's, from revision 0, is refused and his task stays
  // running; his merge against revision 1 is published as revision 2 and completes his task.
  assert.match(printed, /^lea  publish_task intro from report revision 0: report now at revision 1$/m);
  assert.deepEqual(["rev1", "line1", "introDone", "appendixRunning"].filter(key => shown(at("Publish")).includes(key)).length, 4);
  assert.match(printed, /^bo   publish_task appendix from report revision 0: refused: artifact conflict/m);
  assert.match(printed, /^task states: intro completed, appendix running$/m);
  assert.ok(shown(at("Old revision")).includes("refused") && !shown(at("Old revision")).includes("rev2"));
  assert.match(printed, /^bo   read_artifact report: revision 1: Introduction: July spending by category\.$/m);
  assert.match(printed, /^bo   publish_task appendix from report revision 1: report now at revision 2$/m);
  assert.match(printed, /^task states: intro completed, appendix completed$/m);
  // The report holds both sections at revision 2, as the figure's last frame does.
  assert.ok(printed.includes(`report, revision 2: ${intro} | ${appendix}`));
  const last = all.at(-1);
  for (const key of ["rev2", "line1", "line2", "introDone", "appendixDone"]) assert.ok(shown(last).includes(key), key);
  // Each status a task takes in the figure is one the Board gives a task.
  const statuses = new Set(all.flatMap(state => shown(state).map(key => key.match(/^(?:intro|appendix)(Pending|Running|Done)$/)?.[1])
    .filter(Boolean)));
  assert.deepEqual([...statuses].sort(), ["Done", "Pending", "Running"]);
  const markup = flowMarkup("coordination");
  for (const status of ["pending", "running", "completed"]) assert.ok(markup.includes(`>${status}</span>`), status);
});

test("the Handoffs figure plays examples/52_handoffs.py: each role's section and tools, its requests, calls and answers", skip, () => {
  const printed = lines(python(["-m", "examples.52_handoffs"]));
  const source = readFileSync(new URL("examples/52_handoffs.py", root), "utf8").replace(/"\s*\n\s*"/g, "");
  const diagram = lessonDiagrams.handoffs, steps = frames("handoffs");
  const states = steps.map((_, index) => lessonDiagramState("handoffs", index).cells);
  // Each role's section is its prompt in the example, and its tools are those a request offers while it is active.
  const requests = printed.filter(line => /^ {2}request \d/.test(line)).map(line =>
    line.match(/request (\d+) +(\w+) +(\d+) messages +tools: (.+)$/).slice(1));
  for (const [id, section, tools] of HANDOFF_ROLES) {
    assert.ok(source.includes(`"${id}": Role("${section}"`), id);
    assert.equal(cell("handoffs", id).section, section);
    assert.deepEqual(diagram.cells.filter(item => item.member === id).map(item => item.title), tools, id);
    for (const [, role, , offered] of requests) if (role === id) assert.deepEqual(offered.split(", "), tools, id);
  }
  // The requests, in order: the number and how many messages, as the Request panel's head says them, with the
  // section and tools of the role each carries, and no other role's.
  const shownRole = cells => HANDOFF_ROLES.map(([id]) => id).filter(id =>
    ["section", "tools"].every(part => cells[`sent-${part}-${id}`].tone !== "idle"));
  const asked = states.map(cells => [cells.sent.status, cells.sent.detail, shownRole(cells)])
    .filter(([status], index, all) => status && (index === 0 || status !== all[index - 1][0]));
  assert.deepEqual(asked, requests.map(([n, role, messages]) => [`Request ${n}`, `${messages} messages`, [role]]));
  // What each request sends, as the example sends it: the agent's line and the role's section as the system prompt,
  // the role's tools, and the history, a call as its tool's name and arguments. The panel shows each request's
  // messages after the last one's, marked in the frame that sends it.
  const script = ["import contextlib, importlib, io, json, sys", "sys.path.insert(0, '.')",
    "example = importlib.import_module('examples.52_handoffs')", "sent, model = [], example.model",
    "def spy(requests):", "    respond = model(requests)",
    "    def wrapped(messages, tools=(), **options):",
    "        sent.append({'messages': [dict(m) for m in messages], 'tools': [t['function']['name'] for t in tools]})",
    "        return respond(messages, tools, **options)", "    return wrapped", "example.model = spy",
    "with contextlib.redirect_stdout(io.StringIO()): example.main()", "print(json.dumps(sent))"].join("\n");
  const sent = JSON.parse(python(["-c", script]));
  const said = message => message.tool_calls
    ? message.tool_calls.map(call => `${call.function.name}(${call.function.arguments})`).join(" ") : message.content;
  assert.equal(sent.length, HANDOFF_SENT.length);
  for (const [index, { messages, tools }] of sent.entries()) {
    const [role, count] = HANDOFF_SENT[index], [, had = 0] = HANDOFF_SENT[index - 1] ?? [];
    const [, section, offered] = HANDOFF_ROLES.find(([id]) => id === role);
    assert.equal(messages[0].content, `${HANDOFF_SYSTEM}\n\n${section}`);
    assert.deepEqual(tools, offered);
    assert.deepEqual(messages.slice(1).map(message => [message.role, said(message)]), HANDOFF_HISTORY.slice(0, count));
    const group = cell("handoffs", `sent-${index + 1}`);
    assert.deepEqual(group.said.map(({ role: speaker, text }) => [speaker, text]), HANDOFF_HISTORY.slice(had, count));
    assert.equal(group.earlier, had);
    const at = states.findIndex(cells => cells.sent.status === `Request ${index + 1}`);
    assert.equal(states[at][`sent-${index + 1}`].tone, "ok");
    assert.ok(states.slice(0, at).every(cells => cells[`sent-${index + 1}`].tone === "idle"), String(index + 1));
  }
  // The bars before the figure are its first three requests, each with the role and the messages the example prints.
  const bars = course.lessons.find(item => item.id === "handoffs").resources.find(block => block.kind === "context")
    .groups[0].rows;
  assert.deepEqual(bars.map(([name, segments, note]) => [name, segments[1][0], note]),
    requests.slice(0, 3).map(([n, role, messages]) => [`Request ${n} · ${role}`, role, `${messages} messages`]));
  // Each call the example makes travels as one pill from the role that made it, in order; the two answers too.
  const calls = printed.filter(line => /^ +calls /.test(line)).map(line => line.trim().slice("calls ".length));
  const pills = steps.flatMap(step => step.transfers).filter(move => move.text !== "answer");
  assert.deepEqual(pills.map(move => move.text.split("(")[0]), calls);
  // What each call returns is what the example's tool returns: the policy's text, and the report's one line.
  const returned = key => states.find(cells => cells[key].tone === "ok")[key].detail.replace(/^→ /, "");
  assert.ok(source.includes(`POLICY = {"hotel": "${returned("call-2")}"}`), returned("call-2"));
  assert.match(source, /return \{"month": "July", "lines": len\(DRAFT\)\}/);
  assert.equal(returned("call-4"), '{"month": "July", "lines": 1}');
  assert.match(readFileSync(new URL("agent/ext/agents/handoffs.py", root), "utf8"), /return \{"from": active, "to": target\}/);
  assert.equal(returned("call-1"), '{"from": "triage", "to": "policy"}');
  const answers = printed.filter(line => line.startsWith("answer: ")).map(line => line.slice("answer: ".length));
  assert.deepEqual(answers, HANDOFF_ANSWERS);
  assert.deepEqual(["answer-1", "answer-2"].map(key => cell("handoffs", key).title), answers);
  // A transfer changes the role only after its batch: the frames its call travels and returns in keep the role, and
  // the frame its batch is saved in names the new one, which the next request carries. The role a question ends with
  // is the one the example prints, and the second question starts with it.
  for (const [at, step] of steps.entries()) {
    const transfer = step.transfers.find(move => move.text.startsWith("transfer_to_"));
    if (!transfer) continue;
    const to = transfer.text.slice("transfer_to_".length, -2);
    const saved = states.findIndex((cells, index) => index > at && cells[transfer.to].status === "Saved");
    assert.ok(saved > at, transfer.to);
    for (const cells of states.slice(at, saved)) assert.notEqual(cells.state.status, to);
    assert.equal(states[saved].state.status, to);
    assert.equal(states[saved][to].status, "Active");
  }
  const roles = printed.filter(line => line.startsWith("active role: ")).map(line => line.slice("active role: ".length));
  const answered = key => states.find(cells => cells[key].tone === "ok").state.status;
  assert.deepEqual([answered("answer-1"), answered("answer-2")], roles);
});

test("the Durable Approvals figure plays examples/21_approvals.py: Process B pauses again, then resumes after Kim decides", skip, () => {
  const printed = lines(python(["-m", "examples.21_approvals"]));
  const all = flowStages("approvals").flatMap((stage, s) =>
    [...Array(stage.frames).keys()].map(frame => ({ stage: stage.name, ...flowState("approvals", s, frame) })));
  const at = name => all.filter(state => state.stage === name).at(-1);
  // Process A pauses at order 41; Process B's resume finds the decision pending and pauses again, asking nobody.
  const pause41 = "paused: order-41 waits for a decision; attempts: order-41 0, order-99 0";
  assert.deepEqual(printed.slice(0, 4), [pause41, "orders recorded: none", pause41, "approved: order-41, by kim"]);
  for (const name of ["Ask", "Resume"]) {
    const state = at(name);
    assert.ok(state.things.paused.show && state.things.pending41.show && !state.things.order.show, name);
    assert.deepEqual([state.things.tried41.show, state.things.tried99.show], [true, true], name);
    assert.deepEqual([metricText(state, "orders"), metricText(state, "waiting")], ["0", "order-41 warn"], name);
  }
  // Kim's decision is saved, and the run, resumed again, records order 41 and pauses at order 99.
  const decided = all.findIndex(state => state.things.approved41.show);
  assert.ok(all[decided].things.paused.show && !all[decided + 1].things.paused.show);
  assert.match(all[decided + 1].caption, /resumes the run/);
  assert.equal(printed[4], "paused: order-99 waits for a decision; attempts: order-41 1, order-99 0");
  assert.equal(printed[5], "orders recorded: order-41");
  const last = all.at(-1);
  assert.ok(last.things.order.show && last.things.pending99.show && last.things.tried41again.show && last.things.tried99.show);
  assert.deepEqual([metricText(last, "orders"), metricText(last, "waiting")], ["1", "order-99 warn"]);
});

test("a cascade, a row's name and a phone's view say what the run did: Teams, Handoffs, Durable and Subagents", skip, () => {
  // Teams: the lead's shutdown call shows first, then both teammates stop; the lead answers only in the frame after,
  // as the example shuts them down before its result.
  const [shutdown, answer] = frames("teams").slice(-2);
  assert.match(shutdown.caption, /shuts both teammates down/);
  assert.deepEqual(shutdown.cascade.map(group => group[0]), ["lead", "checker", "drafter"]);
  assert.equal(shutdown.changes.lead.status, "Running");
  assert.equal(answer.changes.lead.status, "Answered");
  // Handoffs: the request the panel shows is the one the reply over it answers, not a next one.
  const handoffs = frames("handoffs").map((_, index) => lessonDiagramState("handoffs", index).cells);
  const replies = ["call-1", "call-2", "answer-1", "call-3", "call-4", "answer-2"];
  for (const [n, key] of replies.entries()) {
    const at = handoffs.findIndex(cells => cells[key].tone !== "idle");
    assert.equal(handoffs[at].sent.status, `Request ${n + 1}`, key);
  }
  // Durable: the crash is the frame's subject, so a phone's view rests on the worker that stops.
  const crash = flowStages("durable").findIndex(stage => stage.name === "Crash");
  assert.deepEqual(flowState("durable", crash, 0).about, ["worker-a"]);
  // Subagents: Go deeper names example 56, whose parent answers you without waiting, and says what it shows.
  const subagents = course.lessons.find(lesson => lesson.id === "subagents");
  assert.deepEqual(subagents.moreExamples.map(more => more.example), ["uv run python -m examples.56_async_subagents"]);
  assert.match(subagents.moreExamples[0].note, /without waiting; a reader’s report joins your next request/);
  const later = python(["-m", "examples.56_async_subagents"]);
  assert.match(later, /wait_agent calls: 0$/m);
  assert.ok(later.indexOf("(agent-2 completed: Meals:") < later.indexOf("you: The hotel invoice")
    && later.indexOf("you: The hotel invoice") < later.indexOf("report before the request: agent-2 completed: Meals:"));
});
