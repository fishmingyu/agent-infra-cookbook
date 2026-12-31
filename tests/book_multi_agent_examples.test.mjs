// The multi-agent and long-running lessons play their examples. Each test here runs a lesson's example for real and
// compares what it prints with the lesson's figure, so a change to either shows up as a difference.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { events, films } from "../book/learn/films.mjs";
import { A2A_ANSWER, A2A_PARENT, A2A_POLICY, A2A_SESSION, A2A_STREAM_SESSION, A2A_TOLD, A2A_WIRE, COORDINATION_RUN,
  PLAN_MODE, PLAN_STEPS, SUBAGENTS_RUN, SWARM_ORDER, SWARM_RUN, TEAM_PUBLISHED, TEAM_RUN, flowMarkup, flowStages,
  flowState } from "../book/learn/flow.mjs";
import { HANDOFF_ANSWERS, HANDOFF_HISTORY, HANDOFF_ROLES, HANDOFF_SENT, HANDOFF_SYSTEM, lessonDiagrams }
  from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";
import { motionPlan } from "../book/learn/lesson-diagram-motion.mjs";
import { REMOTE } from "../book/learn/film-remote-agents.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { plain } from "../book/learn/text.mjs";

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
// A message as a figure writes it: its role, and its text, or its calls, each its name and its arguments' values, a
// number with its name, and words cut after four.
const written = ({ role, content, tool_calls: calls }) => [role, calls ? `Tool call: ${calls.map(({ function: f }) => {
  const values = Object.entries(JSON.parse(f.arguments)).map(([key, value]) => typeof value === "number"
    ? `${key}=${value}` : value.includes(" ") ? `${value.split(" ").slice(0, 4).join(" ")}\u00a0…` : value);
  return `${f.name}(${values.join(", ")})`;
}).join(", ")}` : content];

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

// Each member's Session as examples/53_agent_team.py leaves it: the team's run, with every Session read once it ends.
const TEAM_SESSIONS = `import contextlib, io, json, runpy
from agent.ext.agents.team import Team
kept = {}
run = Team.run
def spy(self, lead, prompt, session=None, **options):
    result = run(self, lead, prompt, session=session, **options)
    kept.update({"lead": session.get_items(), **{name: m.session.get_items() for name, m in self._members.items()}})
    return result
Team.run = spy
with contextlib.redirect_stdout(io.StringIO()):
    runpy.run_module("examples.53_agent_team", run_name="__main__")
print(json.dumps(kept))`;
// The Agent Teams figure's frames, in order, and a thing's words as the figure draws it.
const teamFrames = (layout) => flowStages("teams").flatMap(({ frames: count }, stage) =>
  Array.from({ length: count }, (_, frame) => flowState("teams", stage, frame, { layout })));
const teamWords = (figure, key) => decode(thingOf(figure, key).replace(/<[^>]+>/g, " ")).split(/\s+/).filter(Boolean);

test("the Agent Teams figure draws each member's Session as examples/53_agent_team.py keeps it, and the Board's tasks",
  skip, () => {
    const sessions = JSON.parse(python(["-c", TEAM_SESSIONS]));
    const figure = flowMarkup("teams");
    for (const member of ["lead", "checker", "drafter"]) {
      // Each message the figure names, in the Session's order; a folded row stands for as many messages as it says,
      // the calls among them named in their order, "× 2" for a name twice in a row, then "and their results".
      const items = [...sessions[member]];
      for (const [r, run] of TEAM_RUN[member].entries()) {
        if (r) assert.equal(sessions[member].length - items.length, TEAM_RUN[member].slice(0, r).flat()
          .reduce((sum, [what]) => sum + (typeof what === "number" ? what : 1), 0), `${member} run ${r + 1}`);
        for (const [what, text] of run) {
          if (typeof what !== "number") {
            assert.deepEqual(written(items.shift()), [what, text], `${member} run ${r + 1}`);
            continue;
          }
          const folded = items.splice(0, what);
          assert.equal(folded.length, what, `${member}: ${text}`);
          const names = folded.flatMap((item) => (item.tool_calls ?? []).map(({ function: f }) => f.name));
          const said = names.reduce((groups, name) => {
            if (groups.at(-1)?.[0] === name) groups.at(-1)[1]++;
            else groups.push([name, 1]);
            return groups;
          }, []).map(([name, n]) => (n > 1 ? `${name} × ${n}` : name));
          assert.equal(text, `${said.length > 1 ? `${said.slice(0, -1).join(", ")}, ${said.at(-1)}` : said[0]}`
            + " and their results", `${member}: ${text}`);
          assert.equal(folded.filter((item) => item.role === "tool").length, names.length, `${member}: ${text}`);
        }
      }
      assert.equal(items.length, 0, `${member}: ${items.length} messages the figure does not draw`);
    }
    // A run after the first opens with how many messages came before it, and every row reads as its message does.
    assert.deepEqual(teamWords(figure, "l4e"), ["…", "13", "earlier", "messages"]);
    assert.deepEqual(teamWords(figure, "c2e"), ["…", "4", "earlier", "messages"]);
    assert.deepEqual(teamWords(figure, "c1r2"), ["tool", ...TEAM_RUN.checker[0][2][1].split(" ")]);
    assert.deepEqual(teamWords(figure, "l4r2"), ["assistant", ...TEAM_RUN.lead[3][2][1].split(" ")]);
    // The Board's tasks as the lead creates them: an id, a description and what it needs.
    const created = sessions.lead.filter((item) => item.role === "tool").slice(0, 3)
      .map((item) => JSON.parse(item.content));
    assert.deepEqual(TEAM_RUN.tasks, created.map(({ id, description, needs }) => [id, description, needs.join(", ")]));
    for (const [n, [id, does]] of TEAM_RUN.tasks.entries())
      assert.deepEqual(teamWords(figure, `t${n + 1}`).slice(0, 1 + does.split(" ").length), [id, ...does.split(" ")]);
  });

test("the Agent Teams figure plays examples/53_agent_team.py in its order, one run slot handed on as each run ends",
  skip, () => {
    const printed = python(["-m", "examples.53_agent_team"]);
    // The order the figure plays: the checker is refused, the drafter claims and publishes, then messages the idle
    // checker, whose message wakes it; its second run claims and publishes T3.
    const order = ["checker  claim_task T3 refused: dependencies are not completed",
      "drafter  claim_task T1 at revision 0, now 1", "drafter  publish_task T1", "drafter  send_message to checker",
      "mail     drafter -> checker (woke it)", "checker  claim_task T3 at revision 0, now 1",
      "checker  publish_task T3"]
      .map((prefix) => firstAt(printed, prefix));
    assert.ok(order.every((at, i) => at >= 0 && at > (order[i - 1] ?? -1)), JSON.stringify(order));
    assert.match(printed, /^tasks    T1 completed drafter r2 \| T2 completed drafter r2 \| T3 completed checker r2$/m);
    assert.match(printed, /^runs: checker 2 \(stopped\), drafter 1 \(stopped\)$/m);
    const [, travel, meals, sum] = printed.match(/^published totals: Travel (\d+) \+ meals (\d+) = (\d+)$/m);
    const all = teamFrames();
    // T3 publishes the totals, and the checker's answer, which the Session shows, gives their sum.
    assert.ok(all.some(({ caption }) => caption === "It publishes the totals as `T3`’s result, and `T3` completes."));
    assert.equal(Number(travel) + Number(meals), Number(sum));
    // What it publishes stands under T3, its name and its content as the example prints them, marked as it comes.
    const [name, content] = TEAM_PUBLISHED;
    assert.match(printed, new RegExp(`^published ${name}: ${content.replace("+", "\\+")}$`, "m"));
    for (const layout of [undefined, "phone"]) {
      assert.deepEqual(teamWords(flowMarkup("teams", { layout }), "t3Published"), TEAM_PUBLISHED.join(" ").split(" "));
      const states = teamFrames(layout), at = states.findIndex(({ things }) => things.t3Published.show);
      assert.equal(plain(states[at].caption), "It publishes the totals as T3’s result, and T3 completes.");
      assert.ok(states[at].things.t3Published.is === "is-new" && states.slice(at).every(({ things }) =>
        things.t3Published.show), layout);
    }
    assert.ok(all.some(({ caption }) => caption.startsWith(`It answers: the totals come to ${sum}`)));
    assert.match(printed, new RegExp(`^lead: ${TEAM_RUN.lead[3][2][1].replace(/[.()]/g, "\\$&")}$`, "m"));
    // Each idle notice the lead hears, as the example prints it, and the lead's answer to it.
    const heard = lines(printed.split("---- the lead heard, and answered ----\n")[1].split("---- result ----")[0])
      .filter(Boolean);
    TEAM_RUN.lead.slice(1).forEach(([[, notice], ...rest], n) => {
      const { name, status, answer } = JSON.parse(notice.replace("[Teammate idle] ", ""));
      assert.equal(heard[2 * n], `${name} ${status}: ${answer}`);
      const [said] = rest.filter(([role]) => role === "assistant");
      if (heard[2 * n + 1] !== "  lead: shutdown_teammate × 2") assert.equal(heard[2 * n + 1], `  lead: ${said[1]}`);
    });
    // One run slot, as the example sets max_running=1: one marker, in the cell of the teammate that runs. A teammate
    // waiting is never shown while the slot is free, and the lead's runs take none.
    const source = readFileSync(new URL("examples/53_agent_team.py", root), "utf8");
    assert.equal(Number(source.match(/max_running=(\d+)/)[1]), 1);
    const figure = flowMarkup("teams");
    assert.equal(figure.split('class="flow-pill is-slot"').length - 1, 1);
    const slotOf = (part) => {
      const [x, y, w, h] = figure.match(new RegExp(`data-part="${part}Slot"[^>]*style="left:(\\d+)px;top:(\\d+)px;`
        + "width:(\\d+)px;height:(\\d+)px")).slice(1).map(Number);
      return [x + w / 2, y + h / 2];
    };
    const holder = ({ things: { slot } }) => !slot.show ? null
      : ["checker", "drafter"].find((member) => String(slot.at) === String(slotOf(member)));
    const holders = all.map(holder);
    assert.ok(all.every((frame, n) => holders[n] !== undefined), "the slot stands in a teammate's cell");
    for (const [n, frame] of all.entries()) {
      const shown = (key) => frame.things[key].show;
      if (shown("drafterWaits") || shown("checkerWaits")) assert.ok(holders[n], frame.caption);
      for (const member of ["checker", "drafter"]) {
        const states = ["Waits", "Idle", "Stopped"].filter((state) => shown(`${member}${state}`));
        assert.ok(states.length <= (holders[n] === member ? 0 : 1), `${n}: ${member} ${states}`);
      }
    }
    // The slot goes to the checker as it is added, to the drafter as the checker's refused run ends, back to the
    // checker as the drafter's run ends, and is free once the checker's second run ends. A run's end is one step:
    // the frame that hands the slot on, or frees it, also brings the idle notice of the run that ended up the mail
    // line into the Lead, whose next run starts with it.
    const moves = holders.flatMap((now, n) => (n && now !== holders[n - 1] ? [[n, now]] : []));
    assert.deepEqual(moves.map(([, now]) => now), ["checker", "drafter", "checker", null]);
    assert.deepEqual(moves.map(([n]) => all[n].caption), ["It adds the checker, who takes the one run slot.",
      "Its run ends: the drafter gets the slot, the lead a notice.",
      "Its run ends: the checker gets the slot back, the lead a notice.",
      "Its run ends and frees the slot; its notice brings the lead the totals."]);
    // The checker's last answer comes the step before, in its Session: the answer and the run's end, which the overview
    // shows, are steps of their own, since a phone stands them too far apart to show together.
    const [freed] = moves.at(-1);
    assert.ok(plain(all[freed - 1].caption).startsWith("It answers: the totals come to 1050")
      && all[freed - 1].things.c2r2.is === "is-new" && !all[freed - 1].things.l4r0.show);
    for (const [[n], notice] of [[moves[1], "l2r0"], [moves[2], "l3r0"], [moves[3], "l4r0"]]) {
      assert.ok(!all[n - 1].things[notice].show && all[n].things[notice].show && all[n].things[notice].is === "is-new",
        notice);
      assert.ok(all[n].active.includes("lead-mail") && all[n].active.includes("detailLead"), notice);
    }
    // The checker's next run starts on its own Session with the drafter's message, which waited in the Board's mail.
    const woke = all.findIndex(({ caption }) => caption.startsWith("The checker’s next run starts"));
    assert.ok(all[woke - 1].things.message.show && all[woke].things.c2r0.is === "is-new");
    assert.ok(TEAM_RUN.checker[1][0][1].includes(printed.match(/\(woke it\): (.+)$/m)[1]));
    // The statuses are the team's own (agent/ext/agents/team.py), and both teammates end stopped, as in the run.
    const team = readFileSync(new URL("agent/ext/agents/team.py", root), "utf8");
    for (const status of ["waiting", "idle", "stopped"]) assert.match(team, new RegExp(`status = "${status}"`));
    assert.ok(["checkerStopped", "drafterStopped"].every((key) => all.at(-1).things[key].show));
    // One sentence a frame, at most 72 characters of the words a reader sees, and the frames are the same on a phone.
    for (const { caption } of all) assert.ok(plain(caption).length <= 72 && !/[.!?] [A-Z]/.test(caption), caption);
    assert.deepEqual(teamFrames("phone").map(({ caption }) => caption), all.map(({ caption }) => caption));
  });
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
  // Three stages, twelve frames, each caption one short sentence.
  assert.deepEqual(flowStages("subagents").map(stage => [stage.name, stage.frames]), [["Spawn", 5], ["Read", 4], ["Collect", 3]]);
  for (const { caption } of run) assert.ok(plain(caption).length <= 72 && /^[^.]+(?:\.\d[^.]*)*\.$/.test(caption), caption);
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
  // A reader's pill opens in Tools as spawn_agent starts it, then travels into its slot, one pill the whole way, as its
  // Session starts (no second pill waits in the slot for it); it goes back with its answer: agent-2's to Tools,
  // agent-1's to Context, as its notice.
  const spawned = firstShown(run, "p1");
  assert.ok(plain(run[spawned].caption).startsWith("Tools runs both calls") && run[spawned].active.includes("tools"));
  for (const key of ["p1", "p2"]) {
    const [opens, lands] = [run[spawned].things[key].at, run[spawned + 1].things[key].at];
    assert.ok(run[spawned + 1].things[key].show && opens[1] < lands[1], key);
  }
  assert.equal(spawned + 1, firstShown(run, "k1s"));
  assert.ok(!Object.keys(run[0].things).some((key) => /^o\d$/.test(key)));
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
    [["One call", 4], ["A slot frees", 4], ["A failure is a row", 2], ["The rest stop", 1], ["One table", 3]]);
  for (const { caption } of run) assert.ok(plain(caption).length <= 72 && /^[^.]+(?:\.\d[^.]*)*\.$/.test(caption), caption);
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
  // The six the call names stand faint by their names alone until the clerks take their slots (`is-named`), and only
  // then are they run_swarm's records.
  const named = run.findIndex(state => state.things.r1.show);
  assert.match(plain(run[named].caption), /^Its model calls run_swarm once: one task, six categories\.$/);
  for (let n = 1; n <= 6; n++) assert.match(run[named].things[`r${n}`].is, /\bis-faint is-named\b/);
  const recorded = run.findIndex(state => state.things.r1.show && !/\bis-named\b/.test(state.things.r1.is));
  assert.match(plain(run[recorded].caption), /^Each clerk takes a slot in Subagents/);
  for (const [index, state] of run.entries()) {
    if (index < recorded) continue;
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
  // The first three clerks' pills open in Tools as run_swarm starts them and travel, each the one pill the whole way,
  // into their slots; no second pill waits in a slot for them.
  const opening = run.findIndex(state => state.things.travel.show);
  assert.match(plain(run[opening].caption), /^Tools runs run_swarm/);
  for (const item of ["travel", "meals", "software"]) {
    const [opens, lands] = [run[opening].things[item].at, run[opening + 1].things[item].at];
    assert.ok(run[opening].things[item].show && run[opening + 1].things[item].show && opens[1] < lands[1], item);
  }
  assert.ok(!Object.keys(run[0].things).some(key => key.endsWith("Out")));
  // The tiles count the model requests as the example does: the parent's, and those of the clerks that have stopped
  // (Subagents' delivered records), two for each, which the hardware clerk's max_turns of 2 spends too; they end at
  // the line the example prints, which the last sentence says.
  const each = SWARM_RUN.requests.clerks / SWARM_RUN.items.length;
  assert.equal(each, Number(source.match(/max_running=3, max_turns=(\d+)/)[1]));
  for (const [index, state] of run.entries()) {
    const ended = index < firstShown(run, "r1") ? 0
      : SWARM_RUN.items.filter((_, n) => face(state, n) === "done").length;
    assert.equal(metricText(state, "clerks"), String(ended * each), state.caption);
    const parent = !index ? 0 : index < firstShown(run, "q4") ? 1 : 2;
    assert.equal(metricText(state, "parent"), String(parent), state.caption);
  }
  assert.deepEqual([metricText(run.at(-1), "parent"), metricText(run.at(-1), "clerks")],
    [String(SWARM_RUN.requests.parent), String(SWARM_RUN.requests.clerks)]);
  assert.match(plain(run.at(-1).caption), new RegExp(`parent made ${SWARM_RUN.requests.parent} requests, the clerks ${
    SWARM_RUN.requests.clerks}\\.$`));
  // The table joins Context only once every clerk has stopped: run_swarm reports no child before then. The frame
  // that says it returns the table lights the items' rows, which make it, in item order, to the end; the next adds it.
  const tableAt = firstShown(run, "q3");
  assert.ok(SWARM_RUN.items.every((_, n) => face(run[tableAt - 2], n) === "done"));
  assert.match(plain(run[tableAt - 1].caption), /^Every clerk has stopped, so run_swarm returns one table/);
  const keys = SWARM_RUN.items.map((_, n) => `r${n + 1}`);
  for (const state of run.slice(tableAt - 1)) assert.deepEqual(state.active.filter(key => /^r\d$/.test(key)), keys);
  assert.ok(run[tableAt - 1].active.includes("answer"));
  assert.ok(run[tableAt].active.includes("add") && plain(run[tableAt].caption).startsWith("Loop adds the table to Context"));
  const swarm = readFileSync(new URL("agent/ext/agents/swarm.py", root), "utf8");
  assert.ok(swarm.indexOf("while waiting and len(self.subagents.running()) < self.subagents.max_running:")
    < swarm.indexOf("# Only now is each child reported"));
  // The hardware clerk's row is its failure, and its pill shows it stopped.
  const failed = run.findIndex(state => state.things.r4.is.includes("is-stopped"));
  assert.ok(failed > 0 && run[failed].things.hardware.is.includes("is-stopped"));
  // What read_receipts raised stands under its slot from the failure until office takes the slot.
  assert.ok(source.includes(`raise ValueError(f"receipts/july/{category}.pdf: ${SWARM_RUN.unreadable}")`));
  assert.deepEqual([run[failed].things.unreadable.show, run[failed].things.unreadable.is], [true, "is-stopped"]);
  assert.ok(!run[failed - 1].things.unreadable.show && !run[failed + 1].things.unreadable.show);
  assert.ok(thingOf(figure, "unreadable").includes(SWARM_RUN.unreadable));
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
  // The parent's answer stands beside the parent once it answers, as the example prints it; the row of its Context
  // the figure draws is wait_agent's result, as the parent's run keeps it, the message before that answer.
  assert.equal(A2A_ANSWER, said("Parent answer:"));
  assert.ok(flowMarkup("remote-agents").includes(`<span class="flow-answer" style="width:196px">“${A2A_ANSWER}”</span>`));
  const kept = JSON.parse(python(["-c", `import agent, contextlib, io, json, runpy
seen, run = [], agent.Agent.run
def keep(self, *args, **options):
    seen.append(run(self, *args, **options))
    return seen[-1]
agent.Agent.run = keep
with contextlib.redirect_stdout(io.StringIO()):
    runpy.run_module("examples.75_a2a", run_name="__main__")
print(json.dumps([result.messages for result in seen]))`])).find(messages =>
    messages.some(message => message.tool_calls?.some(call => call.function.name === "spawn_agent")));
  assert.deepEqual(kept.at(-3).tool_calls.map(call => call.function.name), ["wait_agent"]);
  assert.deepEqual([kept.at(-2).role, kept.at(-2).content], [A2A_TOLD.role, A2A_TOLD.lines[0]]);
  // The rows before it are the run's first four messages, a call as Subagents writes one: its name, then its
  // arguments' values, a number with its name, a spawned task cut after four words.
  const firstLines = (rows) => Object.values(rows).map(({ role, lines: [line] }) => [role, line]);
  assert.deepEqual(kept.slice(0, 4).map(written), firstLines(A2A_PARENT));
  assert.equal(kept.length, 6);
  assert.deepEqual([kept.at(-1).role, kept.at(-1).content], ["assistant", A2A_ANSWER]);
  assert.ok(!A2A_TOLD.lines[0].includes(A2A_POLICY));
  assert.equal(metric(shown.at(-1), "waited"), said("wait_agent:").split(" - ")[0]);
  // Each task's states on the server, in order, as the readout shows them: SUBMITTED, WORKING, COMPLETED.
  const states = shown.map(frame => metric(frame, "task")).filter((state, i, all) => state !== all[i - 1]);
  assert.deepEqual(states, ["none", "SUBMITTED", "WORKING", "COMPLETED", "none", "SUBMITTED", "WORKING", "COMPLETED"]);
  // The answer reaches the parent after the reply to SendMessage, the policy text never: no row of the wire holds it.
  const reply = shown.findIndex(frame => frame.things.task.show);
  const answered = shown.findIndex(frame => frame.things.said.show);
  const handed = shown.findIndex(frame => frame.things.told.show);
  assert.ok(handed === answered - 1 && shown[handed].active.includes("result"));
  assert.match(plain(shown[handed].caption), /^wait_agent hands the parent the answer, and nothing of the work\.$/);
  // The parent's answer, in the caption's own words: "No:" as its first word would read as a second colon.
  assert.equal(REMOTE.parent, "No: the travel policy excludes the minibar.");
  assert.equal(plain(shown[answered].caption), `The parent answers no: ${REMOTE.parent.slice("No: ".length)}`);
  assert.ok(reply > 0 && answered > reply);
  // SendMessage asked for an early reply, but the policy agent had finished first: the reply is the completed task.
  assert.equal(plain(shown[reply].caption), "Asked to reply early, the server sends the task, already completed.");
  // The parent's question and its calls land in its Context as the parent spawns the policy agent, before the wire
  // carries the task.
  const spawned = shown.findIndex(frame => frame.things.question.show);
  assert.match(plain(shown[spawned].caption), /^Asked about the minibar, the parent spawns the policy agent/);
  assert.ok(Object.keys(A2A_PARENT).every(key => shown[spawned].things[key].show
    && shown[spawned].things[key].is === "is-new"));
  assert.ok(!shown[spawned].things.send.show && shown[spawned + 1].things.send.show);
  // The stream's task runs on a new context, whose Session the server starts afresh: the second question, the same
  // call and policy text, and its answer, as the server keeps them, in the first context's place.
  const contexts = JSON.parse(python(["-c", `import contextlib, io, json, runpy
with contextlib.redirect_stdout(io.StringIO()):
    found = runpy.run_module("examples.75_a2a", run_name="__main__")
print(json.dumps([context.session.get_items() for context in found["server"].contexts.values()]))`]));
  assert.equal(contexts.length, 2);
  assert.deepEqual(contexts[1].map(written), firstLines(A2A_STREAM_SESSION));
  assert.deepEqual(contexts[0].map(written), firstLines(A2A_SESSION));
  const opened = shown.findIndex(frame => frame.things.submitted.show);
  assert.ok(shown[opened].things.asked2.show && !shown[opened - 1].things.asked2.show);
  assert.ok(shown.slice(opened).every(frame => !frame.things.asked.show));
  assert.ok(Object.keys(A2A_STREAM_SESSION).every(key => shown.at(-1).things[key].show));
  assert.ok(Object.values(A2A_WIRE).every(row => !text(row).join(" ").includes(A2A_POLICY)));
  // The policy text stands in the first context's Session from then on, till the stream's task starts a new one.
  assert.ok(answered < opened && shown.slice(answered, opened).every(frame => frame.things.policy.show));
  for (const frame of shown) assert.ok(plain(frame.caption).length <= 72 && plain(frame.caption).endsWith("."), frame.caption);
  assert.equal(lessonDiagrams["remote-agents"], undefined);
  // Every call the A2A client makes stands after the figure, before its idea: the three the figure plays, GetTask,
  // which the example's client does not need, and CancelTask. The waits between GetTask calls are RemoteAgent's.
  const calls = leadSections("remote-agents").find(section => section.title === "A2A, call by call");
  assert.ok(leadIn("remote-agents", "after").includes("A2A, call by call"));
  assert.ok(!leadIn("remote-agents", "deeper").includes("A2A, call by call"));
  assert.ok(calls.figure.includes("CancelTask") && calls.text.includes("**CancelTask**") && calls.text.includes("**GetTask**"));
  assert.match(a2a, /^POLL = \(0\.05, 1\.0\)/m);
  assert.ok(calls.figure.includes("after 50 ms, then twice as long each time, up to a second"));
  assert.ok(!course.lessons.find(item => item.id === "remote-agents").resources.some(block => block.title === calls.title));
});

test("the Plans & Verification figure plays examples/18_planning.py: A fails, the comparison is refused, B stands", skip, () => {
  const printed = python(["-m", "examples.18_planning"]);
  const code = readFileSync(new URL("examples/18_planning.py", root), "utf8");
  // The calls' panel holds each call and its result as the example prints them, in the order the model makes them; a
  // failed check and a refusal take the danger tone, a verified step the ok one.
  const steps = lines(printed).filter(line => /^(run|revise)_step /.test(line));
  assert.deepEqual(PLAN_STEPS.calls.map(([call, result]) => `${call}: ${result}`), steps);
  assert.deepEqual(PLAN_STEPS.calls.map(([, result, tone]) => tone),
    steps.map(line => /: (failed|refused)/.test(line) ? "bad" : /: verified/.test(line) ? "ok" : ""));
  // The Plan's steps are the example's: their ids and what each needs, and the check is_fresh makes of each.
  assert.match(code, /Plan\(\[Step\("a", "fetch", \{"source": "A"\}\), Step\("b", "fetch", \{"source": "B"\}\),/);
  assert.match(code, /Step\("compare", "compare", \{"ids": \["a", "b"\]\}, \("a", "b"\)\)/);
  assert.match(code, /^QUARTER_END = "2026-09-30"$/m);
  assert.match(code, /return result\["agree"\] if step\.tool == "compare" else result\["through"\] == QUARTER_END/);
  assert.deepEqual(PLAN_STEPS.steps, [["a", "none", "through 2026-09-30"], ["b", "none", "through 2026-09-30"],
    ["compare", "a, b", "totals agree"]]);
  assert.equal(`answer: ${PLAN_STEPS.answer}`, lines(printed).find(line => line.startsWith("answer: ")));
  // The task, and what A and B are, are said before the table and the figure, as the example's run asks (R17-C1).
  // The exports are named there too, so the figure's stale export and fresh export have a referent (R18).
  const task = leadSections("planning").find((section) => section.title === "Two exports that must agree");
  assert.match(task.text,
    /compare July–September spend in the expense exports of two sources, \*\*A and B\*\*, whose totals must agree\.$/);
  assert.match(code, /\.run\(\n\s+"Compare July to September spend in sources A and B\."\)/);
  // A's date is said where it shows: the result of a's read, after the frame that runs it.
  const second = flowState("plan-steps", 0, 1).caption;
  assert.ok(!second.includes("2026-08-31") && flowState("plan-steps", 0, 2).caption.includes("2026-08-31"), second);
  // The figure draws them as they are, the result's words whole on a wide stage.
  const figure = flowMarkup("plan-steps", { layout: undefined });
  const words = (key) => figure.split(`data-thing="${key}">`)[1].split('<div class="flow-thing"')[0]
    .split('<div class="flow-foot')[0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  PLAN_STEPS.calls.forEach(([call, result, , args], n) =>
    assert.deepEqual([words(`call${n}`).replace(/&quot;/g, '"'), words(`result${n}`)],
      [args ? `${call} ${args}` : call, result]));
  // revise_step's row shows the arguments the model sends with it, the step's new ones: a fresh export of A.
  assert.match(code, /\("revise_step", \{"id": "a", "arguments": \{"source": "A", "refresh": True\}\}\)/);
  assert.deepEqual(PLAN_STEPS.calls.map(([, , , args]) => args && JSON.parse(args)),
    [undefined, undefined, undefined, { source: "A", refresh: true }, undefined, undefined]);
  // The model's answer stands in a tile over the stage from the frame that says it.
  assert.ok(figure.includes('data-metric="answer"'));
  PLAN_STEPS.steps.forEach(([id, needs, check]) => assert.equal(words(id), `${id} ${needs} ${check}`));
  // Frame by frame: each call lands, then its result comes back, in the example's order; each state a step takes is
  // the verification history the example prints, and only revise_step puts a step back to pending.
  const all = flowStages("plan-steps").flatMap((stage, s) =>
    [...Array(stage.frames).keys()].map(frame => ({ stage: stage.name, ...flowState("plan-steps", s, frame) })));
  const appears = (key) => all.findIndex(state => state.things[key].show);
  const calls = PLAN_STEPS.calls.map((_, n) => appears(`call${n}`));
  assert.deepEqual(calls, [...calls].sort((x, y) => x - y));
  PLAN_STEPS.calls.forEach((_, n) => assert.equal(appears(`result${n}`), calls[n] + 1, `result ${n}`));
  const history = [];
  all.forEach((state, n) => {
    for (const id of ["a", "b", "compare"]) for (const name of ["Failed", "Verified"]) {
      const key = `${id}${name}`;
      if (state.things[key].show && !all[n - 1]?.things[key].show) history.push(`${id} ${name.toLowerCase()}`);
    }
  });
  assert.equal(`verification history: ${history.join(", ")}`,
    lines(printed).find(line => line.startsWith("verification")));
  const reset = all.findIndex((state, n) => n && state.things.aPending.show && !all[n - 1].things.aPending.show);
  assert.equal(reset, calls[3]);
  // Compare, refused before it ran, was pending already: the revision lights its row and leaves its state unmarked,
  // as the caption says it is reset with a (R18).
  const { aPending, comparePending, bVerified } = all[reset].things;
  assert.ok(aPending.is === "is-new" && comparePending.show && comparePending.is === "" && bVerified.show);
  assert.ok(["a", "compare"].every((row) => all[reset].active.includes(row)));
  assert.equal(plain(all[reset].caption), "revise_step a asks for a fresh export: step a and compare are reset.");
  assert.match(printed, /^revisions: 1$/m);
  // The comparison is refused, and runs nothing, while a is not verified.
  const refused = all[appears("result2")];
  assert.ok(refused.things.aFailed.show && refused.things.comparePending.show);
  assert.ok(plain(all.at(-1).caption).endsWith(PLAN_STEPS.answer));
  assert.deepEqual(all.map((state) => state.metrics.answer[0]),
    [...all.slice(0, -1).map(() => "—"), PLAN_STEPS.answer]);
  assert.deepEqual(all.at(-1).about, ["answer"]);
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
  assert.ok(states.some((state) => /starts the next run in build mode, on the same Session\./.test(plain(state.caption))));
  assert.match(code, /result = agent\.run\(task, session=session, context=\{"mode": mode/);
  assert.match(printed, /^build +read_file plan\.md: allowed$/m);
  // The lesson marks the example's rule at each stage the flow plays.
  const lesson = course.lessons.find((item) => item.id === "planning");
  assert.deepEqual(lesson.resources.map((block) => [block.kind, block.figure]),
    [["comparison", undefined], ["flow", "plan-steps"], ["terms", undefined], ["flow", undefined]]);
  // Two kinds of plan, each said before its figure: the app's list of checked steps above the table, and, between the
  // two figures, the model's own plan.md, which the one rule keeps to itself until a person approves. The subtitle
  // says a step runs once the steps it needs pass, and that in plan mode the model writes, not the mode (R17-C1); it
  // never says the model's plan is verified.
  assert.match(leadSections("planning")[0].text, /\*\*tool steps\*\* the app sets before the run/);
  const twoModes = lesson.resources.find((block) => block.kind === "terms");
  assert.match(twoModes.text, /the plan is \*\*the model’s own\*\*/);
  assert.deepEqual(twoModes.items.map(([name]) => name), ["Plan mode", "Build mode"]);
  assert.match(lesson.summary,
    /^Steps run once the steps they need pass; in plan mode the model writes only its plan\.$/);
  for (const stage of [...flowStages("plan-steps"), ...flowStages("planning")])
    assert.ok(stage.name in lesson.codeSteps, stage.name);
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
  assert.ok(shown(at("A stale draft")).includes("refused") && !shown(at("A stale draft")).includes("rev2"));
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
  // The drafts are what each worker's write_draft writes, report.md in its own folder under drafts/; what Bo is told
  // is his runs' messages: the refusal his publication gets, the task the app starts his next run with, and what
  // read_artifact returns in it.
  const script = ["import contextlib, io, json, runpy, sys", "sys.path.insert(0, '.')", "from agent import Agent",
    "runs, run = [], Agent.run", "def spy(self, task, *args, **options):",
    "    result = run(self, task, *args, **options)", "    runs.append(result.messages)", "    return result",
    "Agent.run = spy", "with contextlib.redirect_stdout(io.StringIO()):",
    "    runpy.run_module('examples.22_coordination', run_name='__main__')", "print(json.dumps(runs))"].join("\n");
  const runs = JSON.parse(python(["-c", script]));
  const calls = runs.flat().flatMap(message => message.tool_calls ?? []).map(call => call.function);
  const drafts = calls.filter(call => call.name === "write_draft").map(call => JSON.parse(call.arguments));
  assert.deepEqual(drafts.map(draft => [draft.path, draft.content]), [["report.md", intro], ["report.md", appendix]]);
  assert.ok(code.includes('Path(folder) / "drafts"'));
  for (const [worker, text] of [["lea", intro], ["bo", appendix]]) {
    assert.ok(markup.includes(`>drafts/${worker}/report.md</span>`), worker);
    assert.ok(markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").includes(text), worker);
  }
  const refused = runs.find(messages => messages.some(message => message.content?.includes("artifact conflict")));
  const merge = runs.find(messages => messages[0].content.startsWith("Your publication was refused"));
  const told = [refused.find(message => message.role === "tool" && message.content.includes("artifact conflict")),
    merge[0], merge.find(message => message.role === "tool")];
  assert.deepEqual(COORDINATION_RUN.told.map(([, role, text]) => [role, text]),
    told.map(message => [message.role, message.content]));
  assert.ok(code.includes(`bo.run("${merge[0].content}")`));
  // Each is drawn whole, its lines as they were broken.
  const shownText = key => markup.match(new RegExp(`data-thing="${key}"[^>]*>([\\s\\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)`))[1]
    .replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
  for (const [key, role, text] of COORDINATION_RUN.told) assert.equal(shownText(key), `${role} ${text}`, key);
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
  // A request is sent where the head lights its number.
  const asked = states.map(cells => [cells.sent.status, cells.sent.detail, shownRole(cells), cells.sent.tone])
    .filter(([status, , , tone], index, all) => status && tone === "active"
      && !all.slice(0, index).some(([earlier, , , was]) => earlier === status && was === "active"))
    .map(([status, detail, roles]) => [status, detail, roles]);
  assert.deepEqual(asked, requests.map(([n, role, messages]) => [`Request ${n}`, `${messages} messages`, [role]]));
  // What each request sends, as the example sends it: the agent's line and the role's section as the system prompt,
  // the role's tools, and the history, a call as its tool's name and arguments. The panel shows each request's
  // messages after the last one's, marked in the first frame whose head names it, the frame that sends it: request
  // 2's carries the saved batch of the first transfer, the frame after the one that saves it.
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
    assert.equal(states[at].sent.tone, "active");
    if (index === 1) {
      assert.equal(states[at - 1].state.status, "policy");
      assert.equal(states[at - 1]["call-1"].status, "Saved");
      assert.deepEqual(shownRole(states[at]), ["policy"]);
    }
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
  // the frame its batch is saved in names the new one, which the next request carries. The first transfer takes a
  // frame for each; the second, one, in which the call lands, then the batch is saved and only then does the state
  // name the new role. The role a question ends with is the one the example prints, and the second question starts
  // with it.
  const transfers = steps.flatMap((step, at) => step.transfers.filter(move => move.text.startsWith("transfer_to_"))
    .map(move => [at, move]));
  assert.deepEqual(transfers.map(([, move]) => move.text), ["transfer_to_policy()", "transfer_to_writer()"]);
  for (const [n, [at, transfer]] of transfers.entries()) {
    const to = transfer.text.slice("transfer_to_".length, -2);
    const saved = states.findIndex((cells, index) => index >= at && cells[transfer.to].status === "Saved");
    assert.equal(saved - at, n ? 0 : 2, transfer.to);
    for (const cells of [states[at - 1], ...states.slice(at, saved)]) assert.notEqual(cells.state.status, to);
    assert.equal(states[saved].state.status, to);
    assert.equal(states[saved][to].status, "Active");
    if (n) {
      const plan = motionPlan(lessonDiagramState("handoffs", at - 1), lessonDiagramState("handoffs", at),
        diagram, "play");
      const [move] = plan.transfers;
      assert.ok(plan.moments[transfer.to] >= move.land && plan.moments.state > plan.moments[transfer.to]
        && plan.moments[to] > plan.moments.state, JSON.stringify(plan.moments));
    }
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
  // Process A pauses at order 41; Process B's resume finds the decision pending and pauses again, without asking Kim
  // again.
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
  assert.match(plain(all[decided + 1].caption), /resumes the run/);
  assert.equal(printed[4], "paused: order-99 waits for a decision; attempts: order-41 1, order-99 0");
  assert.equal(printed[5], "orders recorded: order-41");
  const last = all.at(-1);
  assert.ok(last.things.order.show && last.things.pending99.show && last.things.tried41again.show && last.things.tried99.show);
  assert.deepEqual([metricText(last, "orders"), metricText(last, "waiting")], ["1", "order-99 warn"]);
});

test("a cascade, a row's name and a phone's view say what the run did: Teams, Handoffs, Durable and Subagents", skip, () => {
  // Teams: both teammates stop, and the lead's shutdown calls and their results stand over its answer, as the
  // example shuts them down before its result.
  const shutdown = teamFrames().at(-1);
  assert.match(plain(shutdown.caption), /shuts both teammates down/);
  assert.deepEqual(shutdown.off, ["checker", "drafter"]);
  assert.ok(shutdown.things.shutdown.show && shutdown.things.l4r1.at[1] < shutdown.things.l4r2.at[1]);
  // Handoffs: the request the panel shows is the one the reply over it answers, not a next one.
  const handoffs = frames("handoffs").map((_, index) => lessonDiagramState("handoffs", index).cells);
  const replies = ["call-1", "call-2", "answer-1", "call-3", "call-4", "answer-2"];
  for (const [n, key] of replies.entries()) {
    const at = handoffs.findIndex(cells => cells[key].tone !== "idle");
    assert.equal(handoffs[at].sent.status, `Request ${n + 1}`, key);
  }
  // Durable: the crash is the frame's subject, so a phone's view rests on the worker that stops; the next frame's is
  // the Session, which holds no call, so the view goes to its panel.
  const crash = flowStages("durable").findIndex(stage => stage.name === "Crash");
  assert.deepEqual([0, 1].map(frame => flowState("durable", crash, frame).about), [["worker-a"], ["sessionPanel"]]);
  // Subagents: Go deeper names example 56, whose parent answers Ada without waiting, and says what it shows.
  const subagents = course.lessons.find(lesson => lesson.id === "subagents");
  assert.deepEqual(subagents.moreExamples.map(more => more.example), ["uv run python -m examples.56_async_subagents"]);
  assert.match(subagents.moreExamples[0].note, /answers Ada without waiting; a reader’s answer joins her next request/);
  const later = python(["-m", "examples.56_async_subagents"]);
  assert.match(later, /wait_agent calls: 0$/m);
  assert.ok(later.indexOf("(agent-2 completed: Meals:") < later.indexOf("you: The hotel invoice")
    && later.indexOf("you: The hotel invoice") < later.indexOf("report before the request: agent-2 completed: Meals:"));
});
