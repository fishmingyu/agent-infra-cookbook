// The multi-agent and long-running lessons play their examples. Each test here runs a lesson's example for real and
// compares what it prints with the lesson's figure, so a change to either shows up as a difference.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { events, films } from "../book/learn/films.mjs";
import { A2A_ANSWER, A2A_PARENT, A2A_POLICY, A2A_SESSION, A2A_TOLD, A2A_WIRE, COORDINATION_RUN, HANDOFFS_RUN,
  PLAN_MODE, PLAN_STEPS, SUBAGENTS_RUN, SWARM_ORDER, SWARM_RUN, TEAM_RUN, flowMarkup, flowMotionPlan, flowStages,
  flowState } from "../book/learn/flow.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { REMOTE } from "../book/learn/film-remote-agents.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { plain } from "../book/learn/text.mjs";
import { captionFits } from "./captions.mjs";

const root = new URL("../", import.meta.url);
const course = JSON.parse(readFileSync(new URL("book/learn/curriculum.json", root), "utf8"));

function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 120000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
const skip = { skip: python(["--version"]) === null };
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

const LESSONS = ["subagents", "swarm", "handoffs", "agent-messages", "coordination", "teams", "remote-agents",
  "planning", "plan-mode", "durable", "approvals", "steering", "always-on"];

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
// Whether the lead answers before the next run ends is a race, which the figure draws won: here each run of a teammate
// ends only once the lead has said that it waits.
const TEAM_SESSIONS = `import contextlib, io, json, runpy, threading
from agent.ext.agents.team import Team
from examples import _offline
chats, waits = _offline.team_chats, threading.Semaphore(0)
def in_turn():
    def lead(messages, **options):
        reply = members[0](messages, **options)
        if "Waiting for the team." in reply:
            waits.release()
        return reply
    def teammate(chat):
        def respond(messages, **options):
            reply = chat(messages, **options)
            assert json.loads(reply)["choices"][0]["finish_reason"] != "stop" or waits.acquire(timeout=60)
            return reply
        return respond
    members = chats()
    return lead, *map(teammate, members[1:])
_offline.team_chats = in_turn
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
// The Agent Teams figure's frames, in order, and a thing's words as the figure draws it. On a phone a row also names
// the panel it stands in.
const teamFrames = (layout) => flowStages("teams").flatMap(({ frames: count }, stage) =>
  Array.from({ length: count }, (_, frame) => flowState("teams", stage, frame, { layout })));
const teamWords = (figure, key) => decode(thingOf(figure.replace(/ data-of="\w+"/g, ""), key).replace(/<[^>]+>/g, " "))
  .trim().split(/\s+/).join(" ");

test("the Agent Teams figure draws each member's Session as examples/53_agent_team.py keeps it, and the shared list",
  skip, () => {
    const sessions = JSON.parse(python(["-c", TEAM_SESSIONS]));
    // A notice is stored as JSON after the words that say what it is, and the figure writes it in words: who sent a
    // message and its text, or whose run ended and its answer.
    const heard = (content) => {
      const { from, text, name, status, answer } = JSON.parse(content.slice(content.indexOf("{")));
      return content.startsWith("[Team message] ") ? `from ${from}: ${text}` : `${name} ${status}: ${answer}`;
    };
    const told = ({ role, content }) => [role, role === "notice" ? heard(content) : content];
    // What a folded row says its messages did, from the calls among them and their results.
    const did = (items) => {
      const calls = items.flatMap((item) => item.tool_calls ?? []).map(({ id, function: f }) => [f.name,
        JSON.parse(f.arguments), JSON.parse(items.find((item) => item.tool_call_id === id).content)]);
      const to = (tool) => calls.filter(([name]) => name === tool);
      const [claim] = to("claim_task"), [sent] = to("send_message");
      if (claim) return `${claim[1].id} claimed and ${"error" in claim[2] ? "refused"
        : to("publish_task").some(([, { id }]) => id === claim[1].id) ? "completed" : "left"}`;
      if (sent) return `the ${sent[1].to} told about ${sent[1].text.match(/^Receipt \d+/)[0].toLowerCase()}`;
      return `${to("create_task").length} tasks listed, ${to("add_teammate").length} teammates added`;
    };
    for (const member of ["checker", "drafter"]) {
      const items = [...sessions[member]];
      for (const [what, text] of TEAM_RUN[member]) {
        if (typeof what === "number") assert.equal(did(items.splice(0, what)), text, member);
        else assert.deepEqual(told(items.shift()), [what, text], member);
      }
      assert.equal(items.length, 0, `${member}: ${items.length} messages the figure does not draw`);
    }
    // The lead's Session at five moments. After the first, which draws it whole, a moment says how many messages came
    // before the one it shows, and the last one shows the last message there is.
    const [[[role, asked], [folded, first]], ...later] = TEAM_RUN.lead;
    assert.deepEqual(told(sessions.lead[0]), [role, asked]);
    assert.equal(did(sessions.lead.slice(1, 1 + folded)), first);
    for (const [[count, what], shown] of later) {
      assert.equal(what, "earlier");
      assert.deepEqual(told(sessions.lead[count]), shown);
    }
    assert.equal(sessions.lead.length, later.at(-1)[0][0] + 1);
    assert.equal(later[0][0][0], 1 + folded);
    // Every row reads as its message does, in both layouts, and the list as the lead and its teammates write it.
    const calls = (name) => Object.values(sessions).flat().flatMap((item) => item.tool_calls ?? [])
      .filter((call) => call.function.name === name).map((call) => JSON.parse(call.function.arguments));
    const written = Object.fromEntries(calls("publish_task").map(({ id, content }) => [id, content]));
    const created = sessions.lead.filter((item) => item.role === "tool").slice(0, 3)
      .map((item) => JSON.parse(item.content));
    assert.deepEqual(TEAM_RUN.tasks, created.map(({ id, description, needs }) =>
      [id, description, needs.join(", "), written[id]]));
    for (const layout of [undefined, "phone"]) {
      const figure = flowMarkup("teams", { layout });
      const reads = (key, [what, text]) => assert.equal(teamWords(figure, key), typeof what !== "number"
        ? `${what} ${text}` : text === "earlier" ? `… ${what} earlier entries` : `… ${what} entries: ${text}`, key);
      for (const member of ["checker", "drafter"])
        TEAM_RUN[member].forEach((row, n) => reads(`${member}${n + 1}`, row));
      TEAM_RUN.lead.forEach((moment, n) => moment.forEach((row, m) => reads(`lead${n + 1}${"ab"[m]}`, row)));
      for (const [id, does, needed, result] of TEAM_RUN.tasks) {
        const key = id.toLowerCase();
        assert.equal(teamWords(figure, key), `${id} ${does}${layout ? `${needed && " needs"} owner status` : ""}`);
        if (needed) assert.equal(teamWords(figure, `${key}Needs`), needed);
        assert.equal(teamWords(figure, `${key}Written`), result);
      }
    }
  });

test("the Agent Teams figure plays examples/53_agent_team.py in its order: refused, taken one by one, woken, completed",
  skip, () => {
    const printed = python(["-m", "examples.53_agent_team"]), figure = flowMarkup("teams"), all = teamFrames();
    const shown = (frame, key) => frame.things[key].show;
    // The list at each frame, in the words the example prints it in. The figure tells the drafter's second task in one
    // frame, so it goes by the one line that has T2 running, and it shows every other.
    const listAt = (frame) => TEAM_RUN.tasks.map(([id]) => {
      const key = id.toLowerCase();
      const states = ["Pending", "Running", "Completed"].filter((state) => shown(frame, key + state));
      assert.ok(states.length <= 1 && shown(frame, `${key}Written`) === (states[0] === "Completed"), frame.caption);
      assert.equal(shown(frame, `${key}Owner`), ["Running", "Completed"].includes(states[0]), frame.caption);
      const owner = shown(frame, `${key}Owner`) ? ` ${teamWords(figure, `${key}Owner`)}` : "";
      return `${id} ${states.map((state) => teamWords(figure, key + state))}${owner}`;
    }).join(" | ");
    const drawn = all.map(listAt).filter((list, n, lists) => n > 1 && list !== lists[n - 1]);
    const lists = lines(printed).filter((line) => line.startsWith("list ")).map((line) => line.slice(9));
    assert.equal(all.slice(1, 5).map(listAt).every((list) => list === "T1 pending | T2 pending | T3 pending"), true);
    assert.deepEqual(drawn, lists.filter((list) => !list.includes("T2 running")));
    assert.equal(lists.length, drawn.length + 1);
    // Each call the figure shows is one the example prints, by the member it sets off from, in the same order; the
    // refused one is drawn so, and no other.
    const CALLS = [["createTasks", "lead", "create_task × 3"], ["claimEarly", "checker", "claim_task T3"],
      ["claimT1", "drafter", "claim_task T1"], ["finishT1", "drafter", "publish_task T1"],
      ["finishT2", "drafter", "publish_task T2"], ["claimT3", "checker", "claim_task T3"],
      ["finishT3", "checker", "publish_task T3"]];
    let after = -1;
    for (const [key, member, words] of CALLS) {
      const at = all.findIndex((frame) => shown(frame, key));
      assert.equal(teamWords(figure, key), words);
      assert.deepEqual(all.flatMap((frame, n) => (shown(frame, key) ? [n] : [])), [at], `${words}: one frame`);
      assert.ok(all[at].active.includes(member) && all[at].active.some((id) => id.startsWith(`${member}Call`)), words);
      assert.equal(all[at].things[key].is === "is-stopped", key === "claimEarly");
      const line = lines(printed).findIndex((text, n) =>
        n > after && text.startsWith(`${member.padEnd(8)} ${words.split(" ×")[0]}`));
      assert.ok(line > after, `${words} at line ${line}, after ${after}`);
      assert.equal(lines(printed)[line].includes(" refused: dependencies are not completed"), key === "claimEarly");
      after = line;
    }
    assert.equal(lines(printed).filter((line) => line.startsWith("lead     create_task")).length, 3);
    // The claim of T3 that is refused is the problem, and the same claim, accepted, the fix; no other step is either.
    assert.deepEqual(all.map(({ tag }) => tag), all.map((frame) =>
      shown(frame, "claimEarly") ? "problem" : shown(frame, "claimT3") ? "fix" : ""));
    // Each call of the Board's tools is said in words where its name first shows.
    const handsIn = all.find((frame) => shown(frame, "finishT1"));
    assert.match(plain(handsIn.caption), /^With publish_task the drafter hands in the travel section/);
    // A run that ends leaves its teammate idle and brings the lead a notice, in one frame: what the example prints that
    // the lead heard, in its order.
    const ends = [["checker", 2], ["drafter", 3], ["checker", 4]];
    const heard = lines(printed).filter((line) => /^\w+ idle: /.test(line));
    assert.deepEqual(TEAM_RUN.lead.slice(1, 4).map(([, [, text]]) => text), heard);
    let from = 0;
    for (const [member, moment] of ends) {
      const idle = `${member}Idle`, notice = `lead${moment}b`;
      const at = all.findIndex((frame, n) => n > from && shown(frame, idle) && !shown(all[n - 1], idle));
      assert.ok(at > from && shown(all[at], notice) && !shown(all[at - 1], notice), `${member}, ${notice}`);
      assert.ok(all[at].active.includes(`${member}Notice`) && all[at].things[notice].is === "is-new", notice);
      from = at;
    }
    // The message goes out as the drafter's run ends, and in the next frame it wakes the checker: it is no longer idle,
    // and its second run stands in the same Session, under every row of the first, which are marked.
    const sent = all.findIndex((frame) => shown(frame, "message")), woken = all[sent + 1];
    assert.ok(all[sent].active.includes("message"));
    assert.ok(shown(all[sent], "drafterIdle") && shown(all[sent], "checkerIdle"));
    assert.ok(!shown(woken, "message") && !shown(woken, "checkerIdle") && woken.things.checker4.is === "is-new");
    for (const key of ["checker1", "checker2", "checker3"]) {
      assert.ok(shown(all[sent], key) && shown(woken, key) && woken.active.includes(key), key);
      assert.ok(woken.things[key].at[1] < woken.things.checker4.at[1], key);
    }
    assert.ok(printed.includes(`\nchecker  woken by ${TEAM_RUN.checker[3][1].replace("from ", "")}\n`));
    // Both teammates end stopped, after as many runs as the figure plays, and the lead's answer is what Ada reads.
    assert.match(printed, /^runs: checker 2 \(stopped\), drafter 1 \(stopped\)$/m);
    assert.ok(["checkerStopped", "drafterStopped"].every((key) => shown(all.at(-1), key) && !shown(all.at(-2), key)));
    assert.ok(printed.endsWith(`lead: ${TEAM_RUN.lead.at(-1)[1][1]}\n`));
    // The amounts its sentences say are those the example prints, and it has no word for what the lesson leaves out:
    // the run slot, and the revision a claim names.
    const captions = all.map(({ caption }) => plain(caption));
    for (const amount of captions.join(" ").match(/[\d,]+\.\d\d/g)) assert.ok(printed.includes(amount), amount);
    for (const caption of captions)
      assert.ok(captionFits(caption) && !/\b(slot|mail|revision|lease)\b/.test(caption), caption);
    assert.deepEqual(teamFrames("phone").map(({ caption }) => plain(caption)), captions);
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
  // Three stages, twelve frames, each caption a sentence or two.
  assert.deepEqual(flowStages("subagents").map(stage => [stage.name, stage.frames]), [["Spawn", 5], ["Read", 4], ["Collect", 3]]);
  for (const { caption } of run) assert.ok(captionFits(caption), caption);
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
  // The page opens on the same ask, read by one agent alone: both licenses, each with the size the chart gives it,
  // stand in its Context, beside the answer, which holds no word of either.
  const lesson = course.lessons.find(item => item.id === "subagents");
  const opening = leadIn("subagents", "before");
  const [alone, needed] = opening.slice(0, opening.indexOf("</section>")).split("The answer Ada needs")
    .map(part => plain(part).replaceAll(/\s+/g, " "));
  const shares = Object.fromEntries(lesson.resources.find(block => block.kind === "context").groups[0].rows[0][1]
    .map(([name, units]) => [name, units]));
  assert.ok(alone.includes(SUBAGENTS_RUN.ask) && needed.includes(SUBAGENTS_RUN.answer));
  for (const { package: name, text } of SUBAGENTS_RUN.readers) {
    assert.ok(alone.includes(`Tool call: read_license(${name})`) && alone.includes(text.slice(0, 40)), name);
    assert.ok(alone.includes(`about ${shares[`${name} license`].toLocaleString("en-US")} tokens`), name);
    assert.ok(!needed.includes(text.slice(0, 20)), name);
  }
  // The parent needs both answers and waits for one, whose license is the longer read, as the step that waits says.
  const waits = plain(run[firstShown(run, "c4")].caption);
  assert.ok(waits.startsWith("The parent needs both answers.") && waits.includes(`${two.id}, the longer read`), waits);
  assert.ok(SUBAGENTS_RUN.wait.id === two.id && shares["requests license"] > shares["httpx license"]);
  // A subagent sees its task and nothing of the parent's conversation: spawn hands it the task alone, and it runs on a
  // Session that starts empty. The opening, the step that starts them and the idea to keep all say it.
  assert.match(subagents, /agent\.run\(child\.task, session=JSONSession\(\)/);
  assert.match(plain(run[firstShown(run, "k1s")].caption), /sees only its task, not the parent’s conversation\.$/);
  assert.ok(plain(opening).includes("The subagent sees only that task") && plain(lesson.takeaway).includes("sees only its task"));
  // The code card marks the lines each stage runs.
  assert.deepEqual(Object.keys(lesson.codeSteps), flowStages("subagents").map(stage => stage.name));
  // With max_running = 1 the second spawn is refused while the first child reads, as the text says.
  assert.match(ten, /the second spawn is refused: 1 subagents are already running/);
});

test("the Agent Swarm figure plays examples/51_agent_swarm.py: six calls, then one, and the table", skip, () => {
  const out = python(["-m", "examples.51_agent_swarm"]), source = readFileSync(new URL("examples/51_agent_swarm.py", root), "utf8");
  const figure = flowMarkup("swarm"), run = flowRun("swarm");
  assert.deepEqual(flowStages("swarm").map(stage => [stage.name, stage.frames]),
    [["Six calls", 4], ["One call", 4], ["A slot frees", 3], ["A clerk fails", 2], ["One table", 4]]);
  // The run starts over with the swarm: the calls made one by one are a problem where three of them are refused, and
  // the one call is the fix where its clerks hold the slots and the other three items wait in line.
  const withSwarm = run.findIndex(state => state.stage === "One call");
  const inLine = run.findLastIndex(state => state.stage === "One call");
  assert.deepEqual(run.map(state => state.tag), run.map((_, n) => n === withSwarm - 1 ? "problem"
    : n === inLine ? "fix" : ""));
  for (const { caption } of run) assert.ok(captionFits(caption), caption);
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
  // Without the swarm the same task is written in six calls, a category each. As the example prints it, three clerks
  // run and the runtime refuses the other three spawns; their rows say so, in its words up to the advice it ends on.
  const spawned = lines(out)
    .slice(firstAt(out, "a spawn_agent call for each category:") + 1, firstAt(out, "one run_swarm call:"));
  assert.deepEqual(spawned.map(line => line.trim()), SWARM_RUN.items.map((item, n) => `${item}: ${
    n < SWARM_RUN.maxRunning ? "running" : `refused: ${SWARM_RUN.refused}${SWARM_RUN.refusedMore}`}`));
  assert.deepEqual(rowsOf(figure, "six"),
    SWARM_RUN.items.map(item => `Tool call: spawn_agent(clerk, Total the July ${item} …)`));
  // The table the parent receives is the example's, row for row, and its answer.
  const table = lines(out).slice(lines(out).indexOf("table:") + 1, lines(out).indexOf("table:") + 7);
  assert.deepEqual(table, SWARM_RUN.items.map((item, n) => `[${n + 1}] ${item}: ${SWARM_RUN.rows[n]}`));
  assert.deepEqual(rowsOf(figure, "q3"), table);
  assert.deepEqual(rowsOf(figure, "q4"), [out.match(/^answer: (.+)$/m)[1]]);
  assert.match(out, /^notices after the table: 0$/m);
  // Each category's row, face by face: waiting for a slot, its clerk running, the row its clerk's report makes and, for
  // a category past the slots, its spawn refused.
  for (const [n, item] of SWARM_RUN.items.entries()) {
    const faces = thingOf(figure, `r${n + 1}`).split('<span class="flow-face">').slice(1);
    const held = ["waiting for a slot", "running", SWARM_RUN.rows[n],
      ...n < SWARM_RUN.maxRunning ? [] : [`refused: ${SWARM_RUN.refused}`]];
    assert.deepEqual(faces.map(face => decode(face.match(/<span class="flow-source">([^<]*)<\/span>/)[1])),
      Array(held.length).fill(`[${n + 1}] ${item}`));
    assert.deepEqual(faces.map(face => said(face)[0]), held);
  }
  // Frame by frame, the rows run_swarm keeps say which items run and which wait, as the order has them: never more
  // than three running, and an item waits only while three run, or until the next frame, when the first waiting
  // takes the slot a stop freed. A pill in a slot names each item that runs.
  const faces = ["wait", "run", "done", "refused"];
  const face = (state, n) => faces[Number(state.things[`r${n + 1}`].is.match(/\bface-(\d)\b/)[1])];
  const pillsIn = state => SWARM_RUN.items.filter(item => state.things[item].show);
  // Made one by one, the first three calls fill the slots and the last three are refused.
  const refused = run[withSwarm - 1];
  assert.deepEqual(SWARM_RUN.items.map((_, n) => face(refused, n)),
    ["run", "run", "run", "refused", "refused", "refused"]);
  assert.deepEqual(pillsIn(refused), SWARM_RUN.items.slice(0, SWARM_RUN.maxRunning));
  assert.equal(plain(run[withSwarm - 2].caption),
    "The app lets three subagents run at once (max_running), so only three clerks start, one in each slot.");
  const running = new Set(), stopped = new Set();
  let step = 0;
  // With the swarm all of that goes first, in a frame of its own, which keeps what Ada asked and nothing else. Then the
  // one call lands. The six it names stand faint by their names alone until the clerks take their slots (`is-named`),
  // and only then are they run_swarm's records.
  const cleared = run[withSwarm], named = withSwarm + 1;
  assert.equal(plain(cleared.caption), "Start again, with another tool: run_swarm takes one task and a list of items.");
  const kept = Object.keys(cleared.things).filter(key => cleared.things[key].show && /^(q\d|six|r\d)$/.test(key));
  assert.deepEqual(kept, ["q1"]);
  assert.deepEqual(pillsIn(cleared), []);
  assert.equal(plain(run[named].caption),
    "One call is enough: the task is written once, with {item} where each category goes.");
  assert.ok(!run[named].things.six.show && run[named].things.q2.show);
  assert.deepEqual(pillsIn(run[named]), []);
  for (let n = 1; n <= 6; n++) assert.match(run[named].things[`r${n}`].is, /\bis-faint is-named\b/);
  const recorded = run.findIndex((state, index) => index > named && !/\bis-named\b/.test(state.things.r1.is));
  assert.match(plain(run[recorded].caption), /^The clerks take the three slots/);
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
  const opening = run.findIndex((state, index) => index > named && state.things.travel.show);
  assert.match(plain(run[opening].caption), /^Tools runs run_swarm/);
  for (const item of ["travel", "meals", "software"]) {
    const [opens, lands] = [run[opening].things[item].at, run[opening + 1].things[item].at];
    assert.ok(run[opening].things[item].show && run[opening + 1].things[item].show && opens[1] < lands[1], item);
  }
  assert.ok(!Object.keys(run[0].things).some(key => key.endsWith("Out")));
  // The tiles count the model requests as the example does: the parent's, and those of the clerks that have stopped
  // (Subagents' delivered records), two for each, which the hardware clerk's max_turns of 2 spends too; they end at
  // the line the example prints, which the lesson's note on the cost says. With the swarm the count starts over.
  const each = SWARM_RUN.requests.clerks / SWARM_RUN.items.length;
  assert.equal(each, Number(source.match(/max_running=3, max_turns=(\d+)/)[1]));
  for (const [index, state] of run.entries()) {
    const ended = index < named ? 0 : SWARM_RUN.items.filter((_, n) => face(state, n) === "done").length;
    assert.equal(metricText(state, "clerks"), String(ended * each), state.caption);
    const parent = !index || index === withSwarm ? 0 : index < firstShown(run, "q4") ? 1 : 2;
    assert.equal(metricText(state, "parent"), String(parent), state.caption);
  }
  assert.deepEqual([metricText(run.at(-1), "parent"), metricText(run.at(-1), "clerks")],
    [String(SWARM_RUN.requests.parent), String(SWARM_RUN.requests.clerks)]);
  const lesson = course.lessons.find(item => item.id === "swarm");
  const { clerks, parent } = SWARM_RUN.requests;
  const counted = `The six clerks made **${clerks} model requests** and the parent ${parent}.`;
  assert.ok(lesson.concepts.some(({ text }) => text.startsWith(counted)));
  // The last sentence says what the answer does: it adds five totals, gives their sum, and names the clerk that failed.
  const [, sum] = SWARM_RUN.answer.match(/^5 categories total ([\d.]+) EUR; the hardware clerk failed\.$/);
  assert.equal(plain(run.at(-1).caption).replaceAll("\u00a0", " "),
    `The parent adds up the five totals, ${sum} EUR, and tells Ada that the hardware clerk failed.`);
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
  // The hardware clerk's row is its failure, and its pill shows it stopped. The error counts requests as turns, a word
  // the book keeps for a message and its run, so the sentence says which it means.
  const failed = run.findIndex((state, index) => index > named && state.things.r4.is.includes("is-stopped"));
  assert.ok(failed > 0 && run[failed].things.hardware.is.includes("is-stopped"));
  assert.match(SWARM_RUN.rows[3], / within 2 model turns$/);
  assert.match(plain(run[failed].caption), /limit of 2 requests \(“turns” in the error\)/);
  // What read_receipts raised stands under its slot from the failure until office takes the slot.
  assert.ok(source.includes(`raise ValueError(f"receipts/july/{category}.pdf: ${SWARM_RUN.unreadable}")`));
  assert.deepEqual([run[failed].things.unreadable.show, run[failed].things.unreadable.is], [true, "is-stopped"]);
  assert.ok(!run[failed - 1].things.unreadable.show && !run[failed + 1].things.unreadable.show);
  assert.ok(thingOf(figure, "unreadable").includes(SWARM_RUN.unreadable));
  // The code card marks run_swarm's lines, so it has a step for every stage that the swarm plays.
  assert.deepEqual(Object.keys(lesson.codeSteps), flowStages("swarm").map(stage => stage.name).slice(1));
});

test("Sharing a Finding opens on the two clerks' reads as examples/84_message_an_agent.py makes them", skip, () => {
  // Its first run, in which nothing passes between the clerks: what each reads, in its order, then its answer.
  const [, first] = python(["-m", "examples.84_message_an_agent"]).split(/^\d\. .*$/m);
  const steps = clerk => lines(first).filter(line => line.trim().startsWith(clerk))
    .map(line => line.match(/read_receipts ([\d, ]+):/)).map(read => read ? `reads ${read[1]}` : "answers");
  assert.match(first, /receipt 42 was read twice/);
  const picture = leadIn("architectures", "before");
  // The line over the steps says which way time runs, and the sentence why the receipt is read twice.
  assert.ok(picture.includes("<i>time →</i>") && picture.includes("Receipt 42 is on two lists"));
  const rows = [...picture.matchAll(/<b>([^<]+)<\/b>((?:<span[^>]*>[^<]*<\/span>)+)/g)];
  const drawn = new Map(rows.map(([, name, steps]) => [name,
    [...steps.matchAll(/<span(?: class="is-(\w+)")?>([^<]*)<\/span>/g)].map(([, tone = "", text]) => [text, tone])]));
  assert.deepEqual([...drawn.keys()], ["Travel clerk", "Meals clerk"]);
  const words = name => drawn.get(name).map(([step]) => step);
  assert.deepEqual(words("Travel clerk"), steps("travel"));
  assert.deepEqual(words("Meals clerk"), steps("meals").map(step => step === "reads 42" ? "reads 42 too" : step));
  // Both reads of 42 are marked, the second as the one to save.
  assert.deepEqual([...drawn.values()].flat().filter(([, tone]) => tone),
    [["reads 42", "listed"], ["reads 42 too", "warn"]]);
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
  // The expense rules stay in the policy agent's Session: the parent's history gets only the answer.
  const end = run.events.at(-1).bars;
  assert.ok(end.there.some(segment => segment.label === "expense rules"));
  assert.ok(!end.here.some(segment => segment.label === "expense rules"));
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
  assert.deepEqual(text(A2A_WIRE.card), lines(printed).slice(0, 2));
  // SendMessage carries the child's task, the question the parent spawned it with, as a user's message.
  const asked = example.match(/\('spawn_agent', \{'agent': 'policy', 'task': '([^']+)'\}\)/)[1];
  assert.deepEqual(text(A2A_WIRE.send), [`SendMessage: ${asked}`]);
  assert.match(a2a, /"role": "ROLE_USER", "parts": \[\{"text": text\}\]/);
  // The server replies at once, with the task still at work, and the client asks for it again until it is done: the
  // example's tool takes a moment, so its run goes this way. On a machine too busy to answer in that moment the first
  // reply may hold the task done, so the run is given three tries.
  const calls = `import contextlib, io, json, runpy
from agent.ext.agents import a2a
calls, call = [], a2a.RemoteAgent._call
def keep(self, method, params):
    result = call(self, method, params)
    task = result.get("task", result)
    calls.append([method, task["status"]["state"], task["id"]])
    return result
a2a.RemoteAgent._call = keep
with contextlib.redirect_stdout(io.StringIO()):
    runpy.run_module("examples.75_a2a", run_name="__main__")
print(json.dumps(calls))`;
  const made = [0, 1, 2].map(() => JSON.parse(python(["-c", calls])))
    .find(([[, state]]) => state === "TASK_STATE_WORKING");
  assert.equal(made[0][0], "SendMessage");
  assert.ok(made.slice(1).every(([method]) => method === "GetTask"));
  assert.equal(made.at(-1)[1], "TASK_STATE_COMPLETED");
  // Every row names the task by the start of its id, and it is one task: the server makes its id anew on each run.
  const [id] = text(A2A_WIRE.made)[0].match(/(?<=^task )[0-9a-f]{4}…(?= )/);
  assert.equal(new Set(made.map(([, , task]) => task)).size, 1);
  assert.match(made[0][2], /^[0-9a-f]{8}-/);
  assert.deepEqual([text(A2A_WIRE.made), text(A2A_WIRE.poll)],
    [[`task ${id} ${made[0][1]}`], [`${made[1][0]} ${id}`]]);
  assert.match(a2a, /artifact = \{"artifactId": str\(uuid\.uuid4\(\)\), "name": "answer",/);
  assert.deepEqual(text(A2A_WIRE.task), [`task ${id} TASK_STATE_COMPLETED`, `answer: ${REMOTE.answer}`]);
  const entry = course.lessons.find(item => item.id === "remote-agents");
  assert.match(a2a, /params\["configuration"\] = \{"returnImmediately": True\}/);
  assert.match(a2a, /self\._wait\(self\.send\(text, context_id=context_id, return_immediately=True\), cancel, run\)/);
  assert.ok(entry.code.some(ref => ref.endsWith("::RemoteAgent.send")));
  assert.match(entry.codeAbout,
    /^The A2A client calls `send` with `return_immediately=True`, then `_wait`, which asks for the task again until/);
  assert.deepEqual(entry.codeNotes[0],
    [["if return_immediately:", 2], "Ask the server to reply at once, with the task still at work."]);
  // The policy agent's Session holds its question, its tool call, the expense rules and its answer; the parent gets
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
  // The task's states on the server, in order, as the readout shows them, and beside them the parent's wait for it.
  const states = id => shown.map(frame => metric(frame, id)).filter((state, i, all) => state !== all[i - 1]);
  assert.deepEqual(states("task"), ["none", "SUBMITTED", "WORKING", "COMPLETED"]);
  assert.deepEqual(states("waited").slice(1), ["waiting", "completed"]);
  // The answer reaches the parent after the reply to SendMessage; the expense rules stand in no row of the wire.
  const reply = shown.findIndex(frame => frame.things.task.show);
  const answered = shown.findIndex(frame => frame.things.said.show);
  const handed = shown.findIndex(frame => frame.things.told.show);
  assert.ok(handed === answered - 1 && shown[handed].active.includes("result"));
  assert.match(plain(shown[handed].caption), /^wait_agent gives the parent only the answer, not the steps behind it\.$/);
  // The parent's answer, in the caption's own words: "No:" after "Ada:" would read as a second colon.
  assert.equal(REMOTE.parent, "No: the expense rules exclude the minibar.");
  assert.equal(plain(shown[answered].caption), `The parent answers Ada: ${REMOTE.parent.slice("No: ".length)}`);
  // The question goes out, and what comes back is the task the server made of it, still at work. Once the agent has
  // answered, the client asks for the task again, and then it holds the answer.
  const sent = shown.findIndex(frame => frame.things.send.show);
  const made1 = shown.findIndex(frame => frame.things.made.show);
  const polled = shown.findIndex(frame => frame.things.poll.show);
  assert.ok(sent < shown.findIndex(frame => metric(frame, "task") === "SUBMITTED"));
  assert.equal(made1, shown.findIndex(frame => metric(frame, "task") === "WORKING"));
  assert.equal(made1, shown.findIndex(frame => metric(frame, "task") === "SUBMITTED") + 1);
  assert.equal(polled, shown.findIndex(frame => metric(frame, "task") === "COMPLETED") + 1);
  assert.ok(reply === polled + 1 && answered > reply);
  assert.equal(plain(shown[made1].caption), "It replies at once: the task has an id now, and is still at work.");
  assert.equal(plain(shown[reply].caption), "This time the task is done, and the answer is in it.");
  assert.equal(shown.length, 15);
  // Ada's question stands first in the parent's Context, then its call of spawn_agent and the receipt. spawn_agent
  // starts the child in a thread, so the question goes out at once, and the parent's wait_agent lands while the server
  // is at work.
  const spawned = shown.findIndex(frame => frame.things.spawned.show);
  const waits = shown.findIndex(frame => frame.things.waits.show);
  assert.equal(shown.findIndex(frame => frame.things.question.show), spawned - 1);
  assert.match(plain(shown[spawned].caption),
    /^To ask the policy agent, the parent calls spawn_agent, as it does for any subagent\.$/);
  assert.ok(["spawned", "receipt"].every(key => shown[spawned].things[key].is === "is-new"));
  assert.match(readFileSync(new URL("agent/ext/agents/subagents.py", root), "utf8"),
    /child\.thread\.start\(\)\n\s+return \{"id": child\.id, "status": "running"\}/);
  assert.ok(sent === spawned + 1 && waits === made1 + 1 && shown[waits].things.waits.is === "is-new");
  assert.ok(metric(shown[waits], "waited") === "waiting" && metric(shown[waits], "task") === "WORKING");
  assert.ok(waits < shown.findIndex(frame => frame.things.called.show));
  // What the policy agent's Session holds is what the server keeps for the message's context.
  const contexts = JSON.parse(python(["-c", `import contextlib, io, json, runpy
with contextlib.redirect_stdout(io.StringIO()):
    found = runpy.run_module("examples.75_a2a", run_name="__main__")
print(json.dumps([context.session.get_items() for context in found["server"].contexts.values()]))`]));
  assert.deepEqual(contexts[0].map(written), firstLines(A2A_SESSION));
  assert.ok(Object.values(A2A_WIRE).every(row => !text(row).join(" ").includes(A2A_POLICY)));
  // The figure ends with the parent's answer, and by then every row stands: the six of the wire, what the parent's
  // Context got and the work the policy agent's Session keeps.
  assert.equal(answered, shown.length - 1);
  for (const key of [...Object.keys(A2A_WIRE), ...Object.keys(A2A_PARENT), "told", ...Object.keys(A2A_SESSION)])
    assert.ok(shown.at(-1).things[key].show, key);
  for (const frame of shown) assert.ok(captionFits(frame.caption), frame.caption);
  assert.equal(lessonDiagrams["remote-agents"], undefined);
  // The stream of the second question waits under Go deeper, each line as the client printed it, under the question.
  const sections = Object.fromEntries(leadSections("remote-agents").map(section => [section.title, section]));
  const stream2 = sections["Watching a task as it runs"];
  assert.ok(stream2.figure.includes(`<h4>${example.match(/remote\.stream\('([^']+)'\)/)[1]}</h4>`));
  assert.deepEqual(stream2.figure.split('<div class="sf-row">').slice(1)
    .map(row => row.replace(/<\/span>/, " ").replaceAll(/<[^>]+>/g, "").trim()), streamed.map(line => line.trim()));
  // So does every call the A2A client makes: the three the figure plays, SendStreamingMessage, which asked the second
  // question, and CancelTask. The waits between GetTask calls are RemoteAgent's.
  const table = sections["A2A, call by call"];
  assert.equal(leadIn("remote-agents", "after") + leadIn("remote-agents", "end"), "");
  for (const { title } of [stream2, table]) assert.ok(leadIn("remote-agents", "deeper").includes(title), title);
  assert.ok(["GetTask, to wait", "SendStreamingMessage, to watch", "CancelTask, to stop"]
    .every(name => table.figure.includes(name)));
  assert.ok(table.text.includes("**SendStreamingMessage**") && table.text.includes("**CancelTask**"));
  assert.match(a2a, /^POLL = \(0\.05, 1\.0\)/m);
  assert.ok(table.figure.includes("after 50 ms, then twice as long each time, up to a second"));
  assert.ok(!entry.resources.some(block => block.title === table.title));
});

test("the Checked Steps figure plays examples/18_planning.py: A fails, the comparison is refused, B stands", skip,
  () => {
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
  assert.deepEqual(PLAN_STEPS.steps, [["a", "", "through 2026-09-30"], ["b", "", "through 2026-09-30"],
    ["compare", "a, b", "totals agree"]]);
  assert.equal(`answer: ${PLAN_STEPS.answer}`, lines(printed).find(line => line.startsWith("answer: ")));
  // The task, and what A and B are, are said before the table and the figure, as the example's run asks (R17-C1).
  // The exports are named there too, so the figure's two exports of A have a referent (R18), and what would go wrong
  // with no check between the steps, said as what would happen, since the figure's comparison is refused (R1b).
  const [task, tools] = leadSections("planning");
  assert.match(task.text, /^Ada asks the assistant to compare July–September spending in two sources, \*\*A and B\*\*\. /);
  assert.match(task.text, /A’s export stops on August 31, with no error\. If nobody checked it, A’s \*\*two months\*\* would be compared with B’s \*\*three\*\*\.$/);
  assert.match(code, /\.run\(\n\s+"Compare July to September spend in sources A and B\."\)/);
  // The app's programmer wrote the plan, and the model works through its tools: two are named here, and the third,
  // which lists the steps, where the figure first shows them, since the example's scripted model never calls it. A
  // change gives a step new arguments, and the step keeps its tool, what it needs and its check.
  const planTools = readFileSync(new URL("agent/ext/long_running/planning.py", root), "utf8");
  assert.match(tools.text, /^For this task the app’s programmer wrote a \*\*plan\*\*: three \*\*steps\*\*, each a tool call/);
  for (const name of ["run_step", "revise_step"]) assert.ok(tools.text.includes(`**${name}**`), name);
  assert.ok(flowState("planning", 0, 0).caption.includes("`plan_status`"));
  for (const name of ["plan_status", "run_step", "revise_step"]) assert.ok(planTools.includes(`Tool('${name}'`), name);
  assert.match(tools.text, /new arguments \(\*\*revise_step\*\*\), but not change a check\.$/);
  assert.match(planTools, /self\.steps\[id\] = replace\(self\.steps\[id\], arguments=arguments\)/);
  assert.ok(!printed.includes("plan_status") && !code.includes('"plan_status"'));
  assert.match(course.lessons.find((item) => item.id === "planning").exampleAbout, /skips `plan_status`/);
  // What A's read returned shows, under what the check wants, while the step still runs; the check fails it in the next
  // frame, so a reader sees what it judges before the verdict (R1b).
  const [asked, judged] = [flowState("planning", 0, 1), flowState("planning", 0, 2)];
  assert.ok(asked.things.found0.show && asked.things.aRunning.show && !asked.things.aFailed.show);
  assert.ok(judged.things.found0.show && judged.things.aFailed.show && !judged.things.aRunning.show);
  // The figure draws them as they are, the result's words whole on a wide stage.
  const figure = flowMarkup("planning", { layout: undefined });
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
  // A step's card names each of its lines: what it needs, where it needs some, its check, and what its tool returned,
  // which is the part of the call's result that the check reads.
  PLAN_STEPS.steps.forEach(([id, needs, check]) =>
    assert.equal(words(id), `${id} ${needs ? `needs ${needs} ` : ""}check ${check} result`));
  for (const [n, [id, found]] of Object.entries(PLAN_STEPS.found)) {
    const [call, result] = PLAN_STEPS.calls[n];
    assert.ok(call === `run_step ${id}` && result.includes(found) && words(`found${n}`) === found, found);
  }
  // Frame by frame: each call lands, then its result comes back, in the example's order; each state a step takes is
  // the verification history the example prints, and only revise_step puts a step back to pending.
  const all = flowStages("planning").flatMap((stage, s) =>
    [...Array(stage.frames).keys()].map(frame => ({ stage: stage.name, ...flowState("planning", s, frame) })));
  const appears = (key) => all.findIndex(state => state.things[key].show);
  const calls = PLAN_STEPS.calls.map((_, n) => appears(`call${n}`));
  assert.deepEqual(calls, [...calls].sort((x, y) => x - y));
  // A result comes back in the next frame, or, for a step that passes, at the end of the call's own, once the call has
  // landed and the step has run.
  PLAN_STEPS.calls.forEach((_, n) => {
    const back = appears(`result${n}`);
    if (back === calls[n] + 1) return;
    assert.equal(back, calls[n], `result ${n}`);
    const { things } = flowMotionPlan("planning", back - 1, back);
    const [asks, ran, came] = [`call${n}`, `found${n}`, `result${n}`].map((key) => things[key].moment);
    assert.ok(asks < ran && ran < came, `result ${n}: ${asks}, ${ran}, ${came}`);
  });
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
  // What the refusal prevents is said as it comes back, beside the two dates compare would have read: A's runs through
  // August, B's through September.
  const kept = all[appears("result2")];
  assert.equal(kept.caption, "The Plan refuses, so A’s two months are never compared with B’s three.");
  assert.ok(["found0", "found1"].every((key) => kept.things[key].show));
  assert.match(code, /\("A", False\): \("2026-08-31", 12100\), .*\("B", False\): \("2026-09-30", 18240\)/);
  // Compare, refused before it ran, was pending already, so only a's state changes. The result names both, and as it
  // comes back their cards light and the caption says why compare is one of them (R18, R1b).
  const { aPending, comparePending, bVerified } = all[reset].things;
  assert.ok(aPending.is === "is-new" && comparePending.show && comparePending.is === "" && bVerified.show);
  const listed = all[appears("result3")];
  assert.deepEqual(["a", "b", "compare"].filter((row) => listed.active.includes(row)),
    PLAN_STEPS.calls[3][1].replace("invalidated ", "").split(", "));
  assert.equal(listed.caption,
    "The result lists what must run again: step a, and compare, which needs it. Step b stays verified.");
  assert.match(printed, /^revisions: 1$/m);
  // The short export is the problem, and the fresh one that passes the fix; the refusal is neither (R1b).
  assert.deepEqual(all.flatMap(({ tag }, n) => tag ? [[n, tag]] : []),
    [[appears("found0"), "problem"], [appears("aVerified"), "fix"]]);
  // The comparison is refused, and runs nothing, while a is not verified.
  const refused = all[appears("result2")];
  assert.ok(refused.things.aFailed.show && refused.things.comparePending.show);
  assert.ok(plain(all.at(-1).caption).endsWith(PLAN_STEPS.answer));
  assert.deepEqual(all.map((state) => state.metrics.answer[0]),
    [...all.slice(0, -1).map(() => "—"), PLAN_STEPS.answer]);
  assert.deepEqual(all.at(-1).about, ["answer"]);
});

// A tool that plan_mode's rules do not name, asked for in each mode: what the page says of run_command in plan mode.
const UNLISTED = `import contextlib, io, runpy
from types import SimpleNamespace
with contextlib.redirect_stdout(io.StringIO()):
    example = runpy.run_module("examples.72_plan_mode")
tools = [SimpleNamespace(name=name) for name in ("read_file", "search_files", "write_file", "edit_file", "run_command")]
rules = example["plan_mode"](tools)
print(*(rules.allowed("run_command", {"command": "ls"}, {"mode": mode}) for mode in ("plan", "build")))`;

test("the Plan Mode figure plays examples/72_plan_mode.py: its rules, each call and the files", skip, () => {
  const printed = python(["-m", "examples.72_plan_mode"]);
  const code = readFileSync(new URL("examples/72_plan_mode.py", root), "utf8");
  const figure = flowMarkup("plan-mode");
  // A thing's words, as the figure draws them.
  const words = (key) => figure.split(`data-thing="${key}">`)[1].split('<div class="flow-thing"')[0]
    .split('<div class="flow-foot')[0].replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
  const states = flowStages("plan-mode").flatMap((stage, s) =>
    [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("plan-mode", s, frame) })));
  const atEnd = (name) => states.filter((state) => state.stage === name).at(-1);
  // The rules' rows are plan_mode's: plan's four tools and their checks, and build's entry for every tool.
  const plan = code.match(/rules = \{"plan": \{([\s\S]*?)\},/)[1];
  const planned = [...plan.matchAll(/"(\w+)": (\w+)/g)].map(([, tool, check]) => ["plan", tool, check]);
  assert.deepEqual(PLAN_MODE.rules.slice(0, 4), planned);
  assert.match(code, /"build": \{tool\.name: anything for tool in tools\}/);
  assert.deepEqual(PLAN_MODE.rules[4], ["build", "every tool", "anything"]);
  PLAN_MODE.rules.forEach((rule, n) => assert.equal(words(`r${n}`), rule.join(" ")));
  // The rules of the mode the run is in stand in full ink, and the other mode's muted, so a reader sees which hold.
  assert.equal(words("mode"), "this run’s mode");
  for (const { things, caption } of states) {
    const mode = things.modePlan.show ? "plan" : "build";
    assert.equal(things.modePlan.show, !things.modeBuild.show, caption);
    assert.deepEqual(PLAN_MODE.rules.map((_, n) => things[`r${n}`].is),
      PLAN_MODE.rules.map(([of]) => of === mode ? "" : "is-idle"), caption);
  }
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
  // The model asks for each call, which reaches Permissions before its rule's cell shows; what Permissions allows, Tools
  // does only then, each line setting off as the one before it has landed (R1b: a read came back before it was allowed).
  const moved = (at) => Object.entries(flowMotionPlan("plan-mode", at - 1, at).lanes)
    .filter(([lane]) => states[at].active.includes(lane)).sort(([, a], [, b]) => a.depart - b.depart);
  states.forEach((state, n) => {
    const key = Object.keys(PLAN_MODE.calls).find((name) =>
      state.things[`${name}Cell`].show && !states[n - 1]?.things[`${name}Cell`].show);
    const ways = key ? [["response", "call"]] : state.active.includes("allowed")
      ? [["allowed", "read", "lines", "result", "request"], ["allowed", "write"]] : [];
    if (!ways.length) return;
    const trips = moved(n), names = trips.map(([lane]) => lane);
    assert.ok(ways.some((way) => way.join() === names.join()), `${state.caption} ${names}`);
    trips.slice(1).forEach(([lane, { depart }], at) => assert.ok(depart >= trips[at][1].land - 1, `${n} ${lane}`));
  });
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
  assert.ok(shows(atEnd("Refuse"), "noPlan") && !shows(atEnd("Write the plan"), "noPlan"));
  // plan.md numbers its own two lines, so the figure gives them no numbers beside (R1b: "1 1.").
  PLAN_MODE.plan.forEach((text, n) => assert.equal(words(`pl${n + 1}`).replace(/\s+/g, " "), text));
  // The run ends and the app shows Ada the plan before she approves it, in the next frame (R1b: she approved it as the
  // answer left the Loop). What she reads is what the plan is for: one function changes, and the other does not.
  const given = states.findIndex((state) => state.active.includes("plan"));
  assert.deepEqual(moved(given).map(([lane]) => lane), ["response", "answer", "plan"]);
  assert.deepEqual(moved(given + 1).map(([lane]) => lane), ["approve"]);
  assert.equal(plain(states[given + 1].caption),
    "Ada reads that total() will change and reminders() will not, and approves the plan.");
  assert.ok(shows(atEnd("Approve"), "ex2") && !shows(atEnd("Build"), "ex2") && shows(atEnd("Build"), "ex2new"));
  // Build mode is a second run on the same session, as the example makes it, and that run reads the plan first.
  assert.ok(states.some((state) => /starts the next run in build mode, on the same Session\./.test(plain(state.caption))));
  assert.match(code, /result = agent\.run\(task, session=session, context=\{"mode": mode/);
  assert.match(printed, /^build +read_file plan\.md: allowed$/m);
  // The lesson marks the example's rules at each stage the flow plays. Checked Steps holds the app's plan, a list of
  // checked steps over its table; Plan Mode the model's own, plan.md, the one file plan mode's rules let it write until
  // a person approves. It never says that the model's plan is verified.
  const [checked, modes] = ["planning", "plan-mode"].map((id) => course.lessons.find((item) => item.id === id));
  assert.deepEqual([checked, modes].map((lesson) => lesson.resources.map((block) => block.kind)),
    [["comparison", "flow"], ["terms", "flow"]]);
  assert.match(leadSections("planning")[1].text, /the app’s programmer wrote a \*\*plan\*\*: three \*\*steps\*\*/);
  const twoModes = modes.resources.find((block) => block.kind === "terms");
  assert.match(twoModes.text, /the model first writes \*\*a plan of its own\*\*, plan\.md, and Ada reads it\./);
  assert.deepEqual(twoModes.items.map(([name]) => name), ["Plan mode", "Build mode"]);
  // Each mode has its set of rules in Permissions, a lesson the reader has had, and the figure's part has that lesson's
  // name. A tool that plan mode's rules do not name, as run_command, is refused, and build mode's name every tool.
  assert.ok(twoModes.text.includes("[Permissions](#/lesson/capabilities/0) keeps a set of rules for each mode"));
  assert.ok(figure.includes(">Permissions<") && figure.includes(">Rules in Permissions<"));
  assert.match(twoModes.items[0][1], /every other tool, such as run_command, is refused\.$/);
  assert.equal(python(["-c", UNLISTED]).trim(), "False True");
  // The page opens on what a plan is for: both functions of the example's module hold the slice, and only total()
  // should not, as the plan's two lines say. A careless fix is what would happen, since the figure's run makes none.
  const [opening] = leadSections("plan-mode");
  assert.match(opening.text, /fix to `total\(\)`.*`reminders\(\)`, in the same file, leaves it out \*\*on purpose\*\*/);
  assert.match(opening.text, /a careless fix would change both\.$/);
  assert.equal(module.filter((line) => line.includes("expenses[1:]")).length, 2);
  assert.match(written[1], /^2\. Leave reminders\(\) as it is: it skips the first expense on purpose\.$/);
  for (const lesson of [checked, modes])
    for (const stage of flowStages(lesson.id)) assert.ok(stage.name in lesson.codeSteps, `${lesson.id}: ${stage.name}`);
  assert.ok(modes.code.includes("examples/72_plan_mode.py::plan_mode"));
});

test("the Shared State figure plays examples/22_coordination.py: each read, each write and the report", skip, () => {
  const printed = python(["-m", "examples.22_coordination"]);
  const all = flowStages("coordination").flatMap(({ frames: count }, stage) =>
    Array.from({ length: count }, (_, frame) => flowState("coordination", stage, frame)));
  const markup = flowMarkup("coordination");
  const words = key => decode(thingOf(markup, key).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  // The things of a kind in the order the figure shows them, each once.
  const inOrder = keys => keys.filter(key => all.some(state => state.things[key].show)).sort((a, b) =>
    all.findIndex(state => state.things[a].show) - all.findIndex(state => state.things[b].show));
  // What a clerk does in the example: its call, the revision the call names, and what came of it.
  const calls = [...printed.matchAll(/^ {2}(travel|meals) +(\w+)(?: from (revision \d))?: (.+)$/gm)]
    .map(([, clerk, tool, from, came]) => ({ clerk, tool, from, came }));
  // Each read is a row of its clerk, the report it returned with the revision at its end; the last is the meals
  // clerk's, after the refusal. The example prints the revision first.
  const reads = inOrder(["travelRead0", "mealsRead0", "travelRead1", "mealsRead1", "mealsRead2"]);
  const returned = calls.filter(({ tool }) => /^read_/.test(tool)).map(({ clerk, came }) => {
    const [, revision, held] = came.match(/^(?:(revision \d), )?(.+)$/);
    return [clerk, ["What it read", held, revision].filter(Boolean).join(" ")];
  });
  assert.deepEqual(reads.map(key => [key.match(/^[a-z]+/)[0], words(key)]), returned);
  // Each write is a pill that names the tool, or on the Board the revision the call names; it lands where the example's
  // write is saved, and is stopped where it is refused.
  const writes = inOrder(["travelWrites", "mealsWrites", "travelFrom0", "mealsFrom0", "mealsFrom1"]);
  const made = calls.filter(({ tool }) => !/^read_/.test(tool));
  assert.deepEqual(writes.map(key => [key.match(/^[a-z]+/)[0], words(key)]),
    made.map(({ clerk, tool, from }) => [clerk, from ? `from ${from}` : tool]));
  assert.deepEqual(writes.map(key => all.findLast(state => state.things[key].show).things[key].is),
    made.map(({ came }) => came.startsWith("refused: ") ? "is-stopped" : "is-landed"));
  // The refusal's row gives the Board's error from its colon on, which is what the clerk is to do.
  const refusal = made.find(({ came }) => came.startsWith("refused: ")).came.slice("refused: ".length);
  assert.equal(COORDINATION_RUN.refusal, refusal);
  assert.equal(words("refusal"), `The result of its write \u2026${refusal.split(":")[1]} refused`);
  // The lines are the example's, and the report ends each part as the example leaves it: in the file the meals line
  // alone, the other struck through, and on the Board both lines at revision 2.
  const left = [...printed.matchAll(/^ {2}the report: (.+)$/gm)].map(([, report]) => report);
  const report = state =>
    ["rev0", "rev1", "rev2", "empty", "line1", "line2"].filter(key => state.things[key].show).map(words);
  assert.deepEqual(Object.values(COORDINATION_RUN.lines), left[1].replace(/^revision \d, /, "").split(" | "));
  assert.deepEqual(report(all[3]), [left[0]]);
  assert.ok(all[3].things.lost.show && words("lost") === COORDINATION_RUN.lines.travel && !left[0].includes("Travel"));
  assert.equal(report(all.at(-1)).join(" | ").replace(" | ", ", "), left[1]);
  // The report is empty until the first write, at revision 0, and holds the travel line alone at revision 1.
  assert.deepEqual(report(all[5]), ["revision 0", "empty"]);
  assert.deepEqual(report(all[8]), ["revision 1", COORDINATION_RUN.lines.travel]);
  // The last sentence says both totals.
  for (const line of Object.values(COORDINATION_RUN.lines))
    assert.ok(plain(all.at(-1).caption).replace(/\u00a0/g, " ").includes(line.match(/[\d.]+ EUR/)[0]), line);
});

// What examples/52_handoffs.py sends: each request's messages and tools, and the messages its one Session ends with.
const HANDOFF_REQUESTS = `import contextlib, importlib, io, json
example = importlib.import_module("examples.52_handoffs")
sent, sessions, model, session = [], [], example.model, example.JSONSession
def spy(requests):
    respond = model(requests)
    def wrapped(messages, tools=(), **options):
        names = [tool["function"]["name"] for tool in tools]
        sent.append({"messages": [dict(each) for each in messages], "tools": names})
        return respond(messages, tools, **options)
    return wrapped
def kept():
    sessions.append(session())
    return sessions[-1]
example.model, example.JSONSession = spy, kept
with contextlib.redirect_stdout(io.StringIO()):
    example.main()
print(json.dumps({"sent": sent, "sessions": [each.get_items() for each in sessions]}))`;

test("the Handoffs figure plays examples/52_handoffs.py: who is active, each request and the one Session", skip, () => {
  const printed = lines(python(["-m", "examples.52_handoffs"]));
  const { sent, sessions } = JSON.parse(python(["-c", HANDOFF_REQUESTS]));
  const figure = flowMarkup("handoffs"), run = flowRun("handoffs"), { agents, requests, rule, answers } = HANDOFFS_RUN;
  const names = Object.keys(agents);
  // Four stages, fourteen frames, each caption one short sentence, the same ones on a phone.
  assert.deepEqual(flowStages("handoffs").map(stage => [stage.name, stage.frames]),
    [["Triage first", 3], ["Hand it over", 3], ["Policy answers", 4], ["The next message", 4]]);
  for (const { caption } of run) assert.ok(captionFits(caption), caption);
  const phone = flowRun("handoffs", { layout: "phone" });
  assert.deepEqual(phone.map(({ caption }) => caption), run.map(({ caption }) => caption));
  // An agent is its instructions, which end the system prompt of its requests, and its tools, the only ones they offer.
  const REQUEST = /^ {2}request \d+ +(\w+) +(\d+) messages +tools: (.+)$/;
  const asked = printed.flatMap(line => line.match(REQUEST)?.slice(1) ?? []);
  assert.deepEqual(asked.filter((_, at) => at % 3 === 0), requests);
  assert.equal(sent.length, requests.length);
  for (const [n, { messages, tools }] of sent.entries()) {
    const { says, tools: offered } = agents[requests[n]];
    assert.ok(messages[0].role === "system" && messages[0].content.endsWith(`\n\n${says}`), says);
    assert.deepEqual(tools, offered, requests[n]);
    assert.deepEqual([String(messages.length), tools.join(", ")], asked.slice(3 * n + 1, 3 * n + 3));
  }
  for (const name of names) {
    assert.deepEqual(rowsOf(figure, `says_${name}`), [agents[name].says]);
    assert.deepEqual(rowsOf(figure, `has_${name}`), [agents[name].tools.join(", ")]);
  }
  // The agents share one Session, and the figure's rows are its messages, in order, a call and its result in one row.
  // The first answer gives the rule, which stands in the row over it, as its reason.
  assert.equal(sessions.length, 1);
  const rows = ["u1", "b1", "b2", "a1", "u2", "b3", "b4", "a2"], said = (key) => roles(thingOf(figure, key));
  const drawn = rows.flatMap(key => rowsOf(figure, key).map((text, at) => [said(key)[at], text]));
  assert.deepEqual(drawn, sessions[0].map(written));
  assert.deepEqual(rowsOf(figure, "b2")[1], rule);
  assert.deepEqual(rowsOf(figure, "a1"), [answers[0]]);
  assert.ok(answers[0].endsWith(`: ${rule}.`), answers[0]);
  assert.deepEqual(rowsOf(figure, "u1").concat(rowsOf(figure, "u2")), HANDOFFS_RUN.asks);
  assert.deepEqual(rowsOf(figure, "a2"), [answers[1]]);
  // A call that waits for its result is the same call, in the row its batch then takes.
  for (const [call, batch] of [["c1", "b1"], ["c2", "b2"]]) {
    assert.deepEqual(rowsOf(figure, call), rowsOf(figure, batch).slice(0, 1));
    assert.deepEqual(run[0].things[call].at[0], run[0].things[batch].at[0]);
  }
  // Each message of the model's bears the name of the agent whose request it answers, and it shows while the request's
  // panel holds that agent's instructions and tools, and no other's.
  const by = (key) => [...thingOf(figure, key).matchAll(/<span class="flow-tag">(\w+)<\/span>/g)]
    .map(([, name]) => name);
  assert.deepEqual(rows.flatMap(by), requests);
  const holds = ({ things }) => names.filter(name => things[`says_${name}`].show || things[`has_${name}`].show);
  for (const frames of [run, phone]) for (const key of ["c1", "c2", ...rows].filter(key => by(key).length)) {
    const state = frames[firstShown(frames, key)];
    assert.deepEqual(holds(state), by(key), key);
    assert.ok(state.things[`says_${by(key)}`].show && state.things[`has_${by(key)}`].show, key);
  }
  // A row comes in once the line that brings it has landed, which is the last one of its step: a reply never stands in
  // the Session before its request has gone out.
  for (const layout of ["wide", "phone"]) for (let n = 1; n < run.length; n++) {
    const plan = flowMotionPlan("handoffs", n - 1, n, "play", { layout });
    const last = Math.max(...Object.values(plan.lanes).filter(({ draw }) => draw).map(({ land }) => land));
    for (const key of ["c1", "c2", ...rows].filter(key => run[n].things[key].show && !run[n - 1].things[key].show))
      assert.equal(plan.things[key].moment, last, `${layout} ${run[n].caption} ${key}`);
  }
  // The trouble is shown where triage has no tool for the question, and its repair where policy has answered.
  const marked = run.filter(({ tag }) => tag)
    .map(({ tag, caption }) => [tag, caption.split(" ").slice(0, 4).join(" ")]);
  assert.deepEqual(marked, [["problem", "None of triage’s tools"], ["fix", "The policy agent answers"]]);
  // A frame that says what a request holds shows what the example sends: over that agent's instructions and tools, as
  // many messages in the Session as the request carries after its system prompt.
  const count = ({ things }) => ["c1", "c2", ...rows].filter(key => things[key].show)
    .reduce((sum, key) => sum + said(key).length, 0);
  for (const [n, words] of [[1, "Request 1 holds triage’s"], [2, "Request 2 holds policy’s"],
    [5, "The next request holds writer’s"]]) {
    const at = run.findIndex(({ caption }) => caption.startsWith(words));
    assert.ok(at > 0, words);
    assert.deepEqual(holds(run[at]), [requests[n - 1]], words);
    assert.equal(count(run[at]), sent[n - 1].messages.length - 1, words);
    assert.notDeepEqual(holds(run[at - 1]), holds(run[at]), words);
  }
  // One agent is active at a time. It changes in the frame that saves a transfer's batch, dashed until then, and the
  // next frame's request is the new agent's; each question ends with the agent the example prints.
  const active = ({ things }) => names.filter(name => things[name].at[1] === things.pointer.at[1]);
  for (const [n, state] of run.entries()) {
    assert.deepEqual(active(state).length, 1);
    assert.deepEqual(names.filter(name => state.things[name].is.includes("is-trying")), active(state), state.caption);
    assert.equal(phone[n].metrics.active.join(" ").trim(), active(state)[0]);
  }
  const turns = run.flatMap((state, n) => n && active(state)[0] !== active(run[n - 1])[0] ? [n] : []);
  assert.deepEqual(turns.map(n => active(run[n])[0]), ["policy", "writer"]);
  for (const [n, batch] of [[turns[0], "b1"], [turns[1], "b3"]]) {
    assert.ok(run[n].things[batch].show && !run[n].things[batch].is.includes("is-pending"), batch);
    const [before, after] = JSON.parse(rowsOf(figure, batch)[1], (key, value) => key ? value : [value.from, value.to]);
    assert.deepEqual([active(run[n - 1])[0], active(run[n])[0]], [before, after]);
    assert.deepEqual([holds(run[n]), holds(run[n + 1])], [[before], [after]]);
  }
  for (const state of run.slice(turns[0] - 2, turns[0])) assert.ok(["c1", "b1"].some(key =>
    state.things[key].show && state.things[key].is.includes("is-pending")), state.caption);
  assert.deepEqual([firstShown(run, "a1"), firstShown(run, "a2")].map(n => `active agent: ${active(run[n])[0]}`),
    printed.filter(line => line.startsWith("active agent: ")));
  // What the sentences say of the tools: triage's are all transfers, and read_policy is policy's alone.
  assert.deepEqual(agents.triage.tools, ["transfer_to_policy", "transfer_to_writer"]);
  assert.deepEqual(names.filter(name => agents[name].tools.includes("read_policy")), ["policy"]);
  assert.ok(!agents.policy.tools.some(name => name.includes("draft")));
  // Before the figure, the two agents of the first handoff; under Go deeper, its first three requests, counted in
  // messages as the example prints them, a block a message, so each bar is as long as its count.
  const [cards, , chart] = leadSections("handoffs");
  for (const name of ["triage", "policy"]) for (const words of [agents[name].says, agents[name].tools.join(", ")])
    assert.ok(decode(cards.figure).includes(words), words);
  assert.ok(!decode(cards.figure).includes(agents.writer.says));
  const bars = chart.figure.split('<div class="sf-bar-row').slice(1);
  assert.equal(bars.length, 3);
  for (const [n, bar] of bars.entries()) {
    assert.ok(bar.includes(`Request ${n + 1} · ${requests[n]}`), bar);
    assert.ok(bar.includes(`${sent[n].messages.length} messages`), bar);
  }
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

test("a cascade, a row's name and a phone's view say what the run did: Teams, Durable and Subagents", skip, () => {
  // Teams: both teammates stop in the frame that has the lead's answer, and the Sessions they kept still stand there.
  const shutdown = teamFrames().at(-1);
  assert.match(plain(shutdown.caption), /shuts both teammates down/);
  assert.deepEqual(shutdown.off, ["checker", "drafter"]);
  for (const key of ["checkerStopped", "drafterStopped", "lead5b", "checker1", "drafter1"])
    assert.ok(shutdown.things[key].show, key);
  // Durable: the crash is the frame's subject, so a phone's view rests on the worker that stops; the next frame's is
  // the Session, which holds no call, so the view goes to its panel.
  const crash = flowStages("durable").findIndex(stage => stage.name === "Crash");
  assert.deepEqual([0, 1].map(frame => flowState("durable", crash, frame).about), [["worker-a"], ["sessionPanel"]]);
  // Subagents: Go deeper names example 56, whose parent answers Ada without waiting, and says what it shows.
  const subagents = course.lessons.find(lesson => lesson.id === "subagents");
  assert.deepEqual(subagents.moreExamples.map(more => more.example), ["uv run python -m examples.56_async_subagents"]);
  assert.match(subagents.moreExamples[0].note, /answers Ada without waiting; a reader’s answer comes in with her next message/);
  const later = python(["-m", "examples.56_async_subagents"]);
  assert.match(later, /wait_agent calls: 0$/m);
  const [stopped, next, told] = ["(agent-2 completed: Meals:", "you: The hotel corrected its invoice",
    "report before the request: agent-2 completed: Meals:"].map(line => later.indexOf(line));
  assert.ok(stopped >= 0 && stopped < next && next < told);
});
