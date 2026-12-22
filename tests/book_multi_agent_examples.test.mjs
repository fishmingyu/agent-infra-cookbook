// The multi-agent and long-running lessons play their examples. Each test here runs a lesson's example for real and
// compares what it prints with the lesson's figure, so a change to either shows up as a difference.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { events, films } from "../book/learn/films.mjs";
import { flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { HANDOFF_ANSWERS, HANDOFF_ROLES, lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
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
  assert.match(ten, /^license text in the parent's history: False$/m);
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
  // The parent starts a reader for each category it was asked about, and the figure draws both. The travel reader is
  // still running when your next message has been answered, so its bar runs to the axis's end and it reads on.
  const spawned = lines(later).filter(line => line.trim().startsWith("spawn_agent(")).map(line => line.match(/July (\w+) receipts/)[1]);
  const diagram = lessonDiagrams.subagents;
  const group = frames("subagents").filter(frame => Object.keys(frame.changes).some(key => key.startsWith("talk-")));
  assert.deepEqual(spawned, ["travel", "meals"]);
  for (const category of spawned) {
    const reader = diagram.rows.findIndex(row => row.name === `${category[0].toUpperCase()}${category.slice(1)} Reader`);
    assert.ok(reader >= 0 && diagram.cells.some(cell => cell.row === reader), category);
  }
  assert.equal(group[0].changes["talk-a"].status, "Reading");
  assert.equal(cell("subagents", "talk-a").column + cell("subagents", "talk-a").span, diagram.columns);
  assert.ok(cell("subagents", "talk-a").open, "the bar runs on past the axis's end");
  assert.match(later.slice(report), /list_agents\(\) -> agent-1 running/);
  assert.ok(later.indexOf("(agent-1 completed: Travel") > later.indexOf("assistant: Meals come to"));
  assert.notEqual(end["talk-a"].tone, "ok");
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
  // The figure plays the same run: the parent's answer, then a stream whose updates come back in the client's order.
  const captions = frames("remote-agents").map(frame => frame.caption);
  assert.ok(captions.some(caption => caption.includes(`**“${REMOTE.parent}”**`)));
  // The artifact reaches the A2A client in one step and wait_agent hands the parent its answer in the next, each under
  // a sentence of its own: one pill a step (R5UI-3).
  const artifact = frames("remote-agents").findIndex(frame => frame.transfers.some(({ text }) => text === "Artifact"));
  const [taken, handed] = frames("remote-agents").slice(artifact, artifact + 2);
  assert.deepEqual(taken.transfers.map(({ from, to }) => [from, to]), [["task-1", "client-poll"]]);
  assert.deepEqual(handed.transfers.map(({ from, to }) => [from, to]), [["client-poll", "parent-wait"]]);
  assert.match(taken.caption, /COMPLETED/);
  assert.match(handed.caption, /^wait_agent returns the answer\./);
  for (const frame of [taken, handed]) assert.ok(frame.caption.replace(/\*\*/g, "").length <= 72, frame.caption);
  const updates = frames("remote-agents").flatMap(frame => frame.transfers)
    .filter(({ from, to }) => from === "task-2" && to === "client-stream").map(({ text }) => text);
  assert.deepEqual(updates, [...new Set(REMOTE.streamed.slice(1).map(([kind]) => kind))]);
  // Only the answer crosses to the parent: the policy text the agent read is in its Session at the end, never here.
  const last = lessonDiagramState("remote-agents", frames("remote-agents").length - 1).cells;
  assert.equal(last["session-1"].status, "Policy text");
  assert.ok(!["parent-spawn", "parent-wait", "parent-answer"].some(key => last[key].status === "Policy text"));
  // Every call the A2A client makes stands at the lesson's end, after its idea: the four the figure plays, and
  // CancelTask, which it does not. The waits between GetTask calls are RemoteAgent's.
  const calls = leadSections("remote-agents").find(section => section.title === "A2A, call by call");
  assert.ok(calls.figure.includes("CancelTask") && calls.text.includes("**CancelTask**"));
  assert.match(readFileSync(new URL("agent/ext/agents/a2a.py", root), "utf8"), /^POLL = \(0\.05, 1\.0\)/m);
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

test("Plans & Verification's plan mode flow plays examples/72_plan_mode.py, call by call", skip, () => {
  const printed = python(["-m", "examples.72_plan_mode"]);
  const figure = flowMarkup("planning");
  // A thing's words, as the figure draws them.
  const words = (key) => figure.split(`data-thing="${key}">`)[1].split('<div class="flow-thing"')[0]
    .split('<div class="figure-foot')[0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const states = flowStages("planning").flatMap((stage, s) =>
    [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("planning", s, frame) })));
  const atEnd = (name) => states.filter((state) => state.stage === name).at(-1);
  // The calls the figure makes, in the order they first show: "plan read_file report_export.py allowed".
  const made = [];
  states.forEach((state, n) => {
    for (const key of ["read", "edit", "write", "reread", "rebuild"]) {
      if (!state.things[key].show || states[n - 1]?.things[key].show) continue;
      const refused = states.some((later) => later.stage === state.stage && later.things[key].is === "is-stopped");
      made.push(`${metricText(state, "mode").split(" ")[0]} ${words(key)} ${refused ? "refused" : "allowed"}`);
    }
  });
  // Every call the example makes, build mode's read of plan.md among them.
  const ran = lines(printed).map((line) => line.match(/^(plan|build) +(\w+_file) (\S+): (allowed|refused)/))
    .filter(Boolean).map(([, mode, tool, file, verdict]) => `${mode} ${tool} ${file} ${verdict}`);
  assert.deepEqual(made, ran);
  assert.match(printed, /refused: operation exceeds the current capability$/m);
  assert.equal(words("refused"), "refused");
  // The read brings back every line of the module, and build mode's read every line of the plan.
  const module = readFileSync(new URL("examples/72_plan_mode.py", root), "utf8")
    .match(/^EXPORT = '''([\s\S]*?)'''/m)[1];
  assert.equal(words("lines"), `${module.trimEnd().split("\n").length} lines`);
  const plan = printed.split("plan.md, which the person reads and approves:\n")[1].split("\nbuild")[0];
  assert.equal(words("planLines"), `${plan.split("\n").length} lines`);
  // The mode flips only once the plan is written and approved; the module changes only in build mode.
  const modes = ["Read", "Refuse", "Write the plan", "Approve", "Build"].map((name) => metricText(atEnd(name), "mode"));
  assert.deepEqual(modes, ["plan", "plan", "plan", "build ok", "build ok"]);
  assert.equal(metricText(atEnd("Refuse"), "changed"), "none");
  assert.equal(metricText(atEnd("Write the plan"), "changed"), "plan.md");
  assert.equal(metricText(atEnd("Build"), "changed"), "plan.md and report_export.py ok");
  assert.match(printed, /^total\(\) now: return sum\(expense\["amount"\] for expense in expenses\)$/m);
  // Each run ends on its answer, drawn as a pill in the frame that says so: the example's words, the second's from
  // its end. That frame also brings the last result back to Loop, so no frame only carries it. The plan run's answer
  // goes once the next run starts.
  const answers = Object.fromEntries(lines(printed).map((line) => line.match(/^(plan|build) +answer: (.+)$/))
    .filter(Boolean).map(([, mode, text]) => [mode, text]));
  assert.equal(words("planAnswer"), `“${answers.plan}”`);
  assert.ok(answers.build.endsWith(words("buildAnswer").replace(/^“… /, "").replace(/”$/, "")));
  for (const [name, key] of [["Write the plan", "planAnswer"], ["Build", "buildAnswer"]]) {
    const ended = atEnd(name);
    assert.match(ended.caption, /^The model reads it and ends the run/);
    assert.ok(ended.things[key].show && !states[states.indexOf(ended) - 1].things[key].show, name);
    const result = name === "Build" ? "edited" : "created";
    assert.ok(!ended.things[result].show && states[states.indexOf(ended) - 1].things[result].show, name);
  }
  assert.ok(!atEnd("Approve").things.planAnswer.show);
  // Tools' answer to write_file, as files.py words it, is the pill and the sentence of the same frame.
  const created = states.find((state) => state.things.created.show);
  assert.equal(words("created"), "created plan.md");
  assert.match(created.caption, /that it created plan\.md\./);
  // Approving changes the mode and nothing else: every call, result and file stands as it stood.
  const approve = states.filter((state) => state.stage === "Approve");
  const before = states[states.indexOf(approve[0]) - 1];
  const kept = (state) => Object.fromEntries(Object.entries(state.things)
    .filter(([key]) => !["plan", "build", "say", "planFile", "planAnswer"].includes(key))
    .map(([key, { at, show }]) => [key, [at, show]]));
  for (const state of approve) assert.deepEqual(kept(state), kept(before));
  assert.ok(approve.at(-1).things.build.show && !approve.at(-1).things.plan.show);
  // Build mode is a second run on the same session, as the example makes it, and that run reads the plan first.
  assert.ok(approve.some((state) => /starts the next run in build mode, on the same Session\./.test(state.caption)));
  assert.match(readFileSync(new URL("examples/72_plan_mode.py", root), "utf8"),
    /result = agent\.run\(task, session=session, context=\{"mode": mode/);
  assert.match(states.find((state) => state.stage === "Build").caption, /first asks to read plan\.md/);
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

test("the Agent Coordination figure plays examples/22_coordination.py, with the board's task statuses", skip, () => {
  const printed = python(["-m", "examples.22_coordination"]);
  const all = flowStages("coordination").flatMap((stage, s) =>
    [...Array(stage.frames).keys()].map(frame => ({ stage: stage.name, ...flowState("coordination", s, frame) })));
  const at = name => all.filter(state => state.stage === name).at(-1);
  const metric = (state, key) => state.metrics[key][0];
  // Lea's draft is published as revision 1 and her task completes; Bo's, from revision 0, is refused and his task stays
  // running; his merge against revision 1 is published as revision 2 and completes his task.
  assert.match(printed, /^lea  publish_task intro from report revision 0: report now at revision 1$/m);
  assert.deepEqual([metric(at("Publish"), "revision"), metric(at("Publish"), "lea")], ["1", "completed"]);
  assert.match(printed, /^bo   publish_task appendix from report revision 0: refused: artifact conflict/m);
  assert.match(printed, /^task states: intro completed, appendix running$/m);
  assert.deepEqual([metric(at("Old revision"), "revision"), metric(at("Old revision"), "bo")], ["1", "running, draft kept"]);
  assert.match(printed, /^bo   publish_task appendix from report revision 1: report now at revision 2$/m);
  assert.match(printed, /^task states: intro completed, appendix completed$/m);
  const last = all.at(-1);
  assert.deepEqual([metric(last, "revision"), metric(last, "lea"), metric(last, "bo")], ["2", "completed", "completed"]);
  // Each metric a task takes is a status the board gives a task, or one with a note after it.
  const statuses = new Set(all.flatMap(state => ["lea", "bo"].map(key => metric(state, key).split(",")[0])));
  assert.deepEqual([...statuses].sort(), ["completed", "running"]);
  // The report holds both sections at revision 2, as the figure's last frame does.
  assert.match(printed, /^report, revision 2: Introduction: .+ \| Appendix: .+$/m);
  assert.ok(last.things.intro.show && last.things.appendix.show && last.things.rev2.show);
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
  // The requests, in order: the role each carries and how many messages, as the Request row says them.
  const asked = states.map(cells => [cells.request.status, cells.request.detail]).filter(([status], index, all) =>
    status && (index === 0 || status !== all[index - 1][0]));
  assert.deepEqual(asked, requests.map(([n, role, messages]) =>
    [`Request ${n}`, `${role}’s section and tools · ${messages} messages`]));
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

test("the Durable Approvals figure plays examples/21_approvals.py: Worker B pauses again, then resumes after Kim decides", skip, () => {
  const printed = lines(python(["-m", "examples.21_approvals"]));
  const all = flowStages("approvals").flatMap((stage, s) =>
    [...Array(stage.frames).keys()].map(frame => ({ stage: stage.name, ...flowState("approvals", s, frame) })));
  const at = name => all.filter(state => state.stage === name).at(-1);
  // Worker A pauses at order 41; Worker B's resume finds the decision pending and pauses again, asking nobody.
  const pause41 = "paused: order-41 waits for a decision; attempts: order-41 0, order-99 0";
  assert.deepEqual(printed.slice(0, 4), [pause41, "orders recorded: none", pause41, "approved: order-41, by kim"]);
  assert.ok(at("Resume").things.paused.show && at("Resume").things.pending.show);
  assert.equal(at("Resume").metrics.orders[0], "0");
  // Kim's decision is saved, and the run, resumed again, records order 41 and pauses at order 99.
  const decided = all.findIndex(state => state.things.approved.show);
  const resumed = all.findIndex(state => state.things.readApproved.show);
  assert.ok(decided < resumed && all[decided].things.paused.show && !all[resumed].things.paused.show);
  assert.equal(printed[4], "paused: order-99 waits for a decision; attempts: order-41 1, order-99 0");
  assert.equal(printed[5], "orders recorded: order-41");
  const last = all.at(-1);
  assert.ok(last.things.order.show && last.things.pending99.show);
  assert.deepEqual([last.metrics.orders[0], last.metrics.pending[0]], ["1", "1"]);
});

test("a cascade, a row's name and a phone's view say what the run did: Teams, Handoffs, Durable and Subagents", () => {
  // Teams: the lead's shutdown call shows first, then both teammates stop; the lead answers only in the frame after,
  // as the example shuts them down before its result.
  const [shutdown, answer] = frames("teams").slice(-2);
  assert.match(shutdown.caption, /shuts both teammates down/);
  assert.deepEqual(shutdown.cascade.map(group => group[0]), ["lead", "checker", "drafter"]);
  assert.equal(shutdown.changes.lead.status, "Running");
  assert.equal(answer.changes.lead.status, "Answered");
  // Handoffs: the row under the state is the request whose reply stands under it, not a next one.
  assert.equal(cell("handoffs", "request").title, "Request");
  // Durable: the crash is the frame's subject, so a phone's view rests on the worker that stops.
  const crash = flowStages("durable").findIndex(stage => stage.name === "Crash");
  assert.deepEqual(flowState("durable", crash, 0).about, ["worker-a"]);
  // Subagents: the last stage plays example 56, which Go deeper names beside example 10.
  const subagents = course.lessons.find(lesson => lesson.id === "subagents");
  assert.ok(lessonDiagrams.subagents.stages.some(stage => stage.name === "Without waiting"));
  assert.deepEqual(subagents.moreExamples.map(more => more.example), ["uv run python -m examples.56_async_subagents"]);
  assert.match(subagents.moreExamples[0].note, /Without waiting/);
  assert.ok(readFileSync(new URL("examples/56_async_subagents.py", root), "utf8").includes("wait_agent"));
});
