// The multi-agent and long-running lessons play their examples. Each test here runs a lesson's example for real and
// compares what it prints with the lesson's figure, so a change to either shows up as a difference.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { events, films } from "../book/learn/films.mjs";
import { flowStages, flowState } from "../book/learn/flow.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";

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
const firstAt = (printed, prefix) => lines(printed).findIndex(line => line.startsWith(prefix));

const LESSONS = ["subagents", "swarm", "handoffs", "coordination", "teams", "planning", "durable", "approvals", "steering",
  "always-on"];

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
      assert.doesNotMatch(text, /\blicens(e|es)\b/, `${id}: the book spells the noun licence: ${text}`);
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
  const heard = lines(printed.split("---- the lead heard ----\n")[1].split("---- result ----")[0]).filter(Boolean);
  assert.deepEqual(heard, ["lead-heard-1", "lead-heard-2", "lead-heard-3"].map(key => {
    const { title, detail } = cell("teams", key);
    return `${title.replace("[Teammate idle] ", "")} idle: ${detail}`;
  }));
  // The totals the checker publishes in the figure's sentence.
  const total = frames("teams").find(frame => frame.caption.includes("publishes the totals")).caption;
  const [, travel, meals, sum] = printed.match(/^published totals: Travel (\d+) \+ meals (\d+) = (\d+)$/m);
  assert.ok(total.includes(`**${travel} + ${meals} = ${sum}**`), total);
  // Every teammate ends stopped in the figure, as in the run.
  const end = lessonDiagramState("teams", Infinity).cells;
  assert.deepEqual([end.checker.status, end.drafter.status], ["Stopped", "Stopped"]);
});

test("the Subagents figure plays examples/10_subagents.py and the meals reader of examples/56_async_subagents.py", skip, () => {
  const lesson = course.lessons.find(item => item.id === "subagents");
  const tasks = lesson.resources.find(block => block.kind === "specimen").parts.slice(1)
    .map(part => part.lines[0].replaceAll("**", ""));
  const ten = python(["-m", "examples.10_subagents"]);
  // The children's tasks are the specimen's, and their answers are the figure's statuses.
  for (const task of tasks) assert.ok(ten.includes(`"task": "${task}"`), task);
  const end = lessonDiagramState("subagents", Infinity).cells;
  assert.match(ten, new RegExp(`^assistant: httpx: ${end["parallel-a"].status}\\. requests: ${end["parallel-b"].status}\\.$`, "m"));
  // The parent waits for the requests reader; the httpx reader, which stops first, reaches it as a notice.
  assert.ok(ten.indexOf("(agent-1 completed: httpx") < ten.indexOf("(agent-2 completed: requests"));
  assert.match(ten, /wait_agent\(\{"id": "agent-2"/);
  assert.match(ten, /notice before the next request: \[Subagent finished\] \{"id": "agent-1".*"answer": "httpx: BSD-3-Clause"\}/);
  assert.match(frames("subagents").find(frame => frame.caption.startsWith("At 3")).caption,
    /requests’ from wait_agent, httpx’s as a notice/);
  assert.match(ten, /^licence text in the parent's history: False$/m);
  // The request drawn to scale for two children is the parent's last: its system prompt, then its history up to the
  // answer, as the example records it, a tool result from wait_agent and the notice among them.
  const context = lesson.resources.find(block => block.kind === "context");
  const parent = context.groups[1].rows[0][1].map(([, , tone]) => tone);
  assert.deepEqual(parent, ["system", ...ten.match(/^parent's history: (.+)$/m)[1].split(", ").slice(0, -1)]);
  assert.ok(context.legend.some(([tone]) => tone === "notice") && /illustrative/.test(context.note));
  // With max_running = 1 the second spawn is refused while the first child reads.
  assert.match(ten, /the second spawn is refused: 1 subagents are already running/);
  assert.match(frames("subagents")[0].caption, /\*\*max_running = 1\*\*.*the spawn for requests is refused/);
  // The parent that never waits answers you, the meals reader finishes while it is idle, and its report joins the
  // request your next message starts.
  const later = python(["-m", "examples.56_async_subagents"]);
  const idle = later.indexOf("(the assistant is idle;"), done = later.indexOf("(agent-2 completed: Meals:");
  const next = later.indexOf("you: The hotel invoice");
  const report = later.indexOf("report before the request: agent-2 completed: Meals:");
  assert.ok(idle >= 0 && idle < done && done < next && next < report, JSON.stringify([idle, done, next, report]));
  assert.ok(later.slice(done, next).includes(end["talk-b"].status));
  assert.match(later, /wait_agent calls: 0$/m);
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

test("the Agent Coordination figure plays examples/22_coordination.py, with the board's task statuses", skip, () => {
  const printed = python(["-m", "examples.22_coordination"]);
  const all = flowStages("coordination").flatMap((stage, s) =>
    [...Array(stage.frames).keys()].map(frame => ({ stage: stage.name, ...flowState("coordination", s, frame) })));
  const at = name => all.filter(state => state.stage === name).at(-1);
  const metric = (state, key) => state.metrics[key][0];
  // Ada's draft is published as revision 1 and her task completes; Bo's, from revision 0, is refused and his task stays
  // running; his merge against revision 1 is published as revision 2 and completes his task.
  assert.match(printed, /^ada  publish_task intro from report revision 0: report now at revision 1$/m);
  assert.deepEqual([metric(at("Publish"), "revision"), metric(at("Publish"), "ada")], ["1", "completed"]);
  assert.match(printed, /^bo   publish_task appendix from report revision 0: refused: artifact conflict/m);
  assert.match(printed, /^task states: intro completed, appendix running$/m);
  assert.deepEqual([metric(at("Old revision"), "revision"), metric(at("Old revision"), "bo")], ["1", "running, draft kept"]);
  assert.match(printed, /^bo   publish_task appendix from report revision 1: report now at revision 2$/m);
  assert.match(printed, /^task states: intro completed, appendix completed$/m);
  const last = all.at(-1);
  assert.deepEqual([metric(last, "revision"), metric(last, "ada"), metric(last, "bo")], ["2", "completed", "completed"]);
  // Each metric a task takes is a status the board gives a task, or one with a note after it.
  const statuses = new Set(all.flatMap(state => ["ada", "bo"].map(key => metric(state, key).split(",")[0])));
  assert.deepEqual([...statuses].sort(), ["completed", "running"]);
  // The report holds both sections at revision 2, as the figure's last frame does.
  assert.match(printed, /^report, revision 2: Introduction: .+ \| Appendix: .+$/m);
  assert.ok(last.things.intro.show && last.things.appendix.show && last.things.rev2.show);
});
