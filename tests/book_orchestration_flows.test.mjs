// The five Orchestration lessons play a flow figure each (book/learn/flow.mjs): Harness as a Worker plays the six
// turns of examples/76_drive_harness.py, Parallel Workers the three tasks of examples/77_isolate_workers.py, Merge
// Queue the three branches of examples/78_merge_queue.py, Ask and Wake the two questions of
// examples/79_call_orchestrator.py and Cross-Harness Conversation the six turns of examples/81_switch_harnesses.py.
// Their rows are checked here against what tests/test_examples.py pins as each example's output, the example's own
// script and the templates of agent/ext/orchestration/; and at 390px each stands its panels under the overview, with
// what each step's sentence names in view.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  ASK_RUN, HARNESS_RUN, QUEUE_RUN, SWITCH_RUN, WORKERS_RUN, flowMarkup, flowStages, flowState, flowTimeline,
  switchPrompt,
} from "../book/learn/flow.mjs";
import { flowRows } from "../book/learn/flow-motion.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
import { rowsFocus, stageZoom } from "../book/learn/timeline.mjs";
import { plain } from "../book/learn/text.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = (id) => course.lessons.find((entry) => entry.id === id);
const pinned = read("tests/test_examples.py");
// The lines a test pins as an example's output, with the pieces Python joins put together and their quotes left out.
const printed = (name) => {
  const body = pinned.slice(pinned.indexOf(`def ${name}`)).split("\n\n\n")[0];
  return body.split("\n").map((line) => line.trim()).filter((line) => /^\[?['"]/.test(line))
    .reduce((lines, line) => {
      const text = line.replace(/^\[?(['"])(.*)\1[,\]]*$/, "$2");
      // A line that ends with its quote goes on in the next, as Python joins two strings that stand side by side.
      return lines.length && /['"]$/.test(lines.at(-1).raw)
        ? [...lines.slice(0, -1), { raw: line, text: lines.at(-1).text + text }] : [...lines, { raw: line, text }];
    }, []).map(({ text }) => text);
};
const LESSONS = ["harness", "workers", "integrate", "ask", "switch"];
const code = (name) => read(`agent/ext/orchestration/${name}.py`);

test("each orchestration lesson plays one flow figure of 9 to 18 frames, in 3 to 5 stages", () => {
  for (const id of LESSONS) {
    assert.equal(lesson(id).resources.filter((block) => block.kind === "flow").length, 1, id);
    const stages = flowStages(id);
    const frames = stages.reduce((sum, stage) => sum + stage.frames, 0);
    assert.ok(stages.length >= 3 && stages.length <= 5 && frames >= 9 && frames <= 18, `${id}: ${frames}`);
    // Each stage the code card names is one the figure plays.
    for (const name of Object.keys(lesson(id).codeSteps ?? {}))
      assert.ok(stages.some((stage) => stage.name === name), `${id}: ${name}`);
    // The overview names the orchestrator, and so does every sentence under it; a panel's rows keep the words the
    // example prints, "the agent".
    stages.forEach((stage, s) => [...Array(stage.frames).keys()].forEach((f) =>
      assert.doesNotMatch(flowState(id, s, f).caption, /\bthe agent\b/i, `${id} ${s} ${f}`)));
  }
});

test("Harness as a Worker plays the six turns examples/76_drive_harness.py prints, under its scripted session", () => {
  const lines = printed("test_drive_harness_example");
  const example = read("examples/76_drive_harness.py");
  HARNESS_RUN.prompts.forEach((prompt, n) => assert.ok(lines.includes(`turn ${n + 1}: ${prompt}`)
    || lines.some((line) => line.startsWith(`turn ${n + 1}: ${prompt} `)), prompt));
  // Turn 1's events are the lines the example prints for it, as the driver names their kinds.
  const first = HARNESS_RUN.events[0].map(([kind, text]) => `  ${kind}${text ? `: ${text}` : ""}`);
  assert.deepEqual(first, lines.slice(1, 8));
  // The later turns' events are what the example's scripted harness prints; the answers, what the example prints.
  for (const [kind, text] of HARNESS_RUN.events.slice(1).flat())
    if (kind !== "done" && kind !== "session") assert.ok(example.includes(text), text);
  assert.ok(lines.includes("  -> completed, session session-1 again, in a new process: CHANGELOG.md has a line for the "
    + "travel total."));
  assert.ok(lines.includes(`  -> completed, session session-1: ${HARNESS_RUN.events[5][1][1]}`));
  assert.equal(`turns in the log: ${HARNESS_RUN.ends.join(", ")}`, lines.at(-1));
  for (const status of new Set(HARNESS_RUN.ends)) assert.ok(code("harness").includes(`"${status}"`), status);
  // What send() says when it is asked for turn 6 while turn 5 is unknown, as the example prints it.
  assert.ok(lines.includes(`  send() ${HARNESS_RUN.refused}`));
  // The old process is stopped before recover() logs turn 5 exited, and by the host, by a means of its own: the
  // driver never signals an id read from a file, since by then it may be another process's, and recover() closes the
  // turn once nothing is left at that id (Worker.recover). The figure says so in two steps, and the section under it
  // says what the host is.
  const stopped = lines.indexOf("  the host stops the old process and waits until it is no longer listed");
  assert.ok(stopped > 0 && lines.indexOf("  recover() -> exited") > stopped);
  assert.ok(example.includes("Stopping it is the host's part, by a means of its own: the driver never signals an id "
    + "read from a file."));
  const stages = flowStages("harness");
  const figure = flowMarkup("harness");
  const captions = stages.flatMap((stage, s) => [...Array(stage.frames).keys()].map((f) => flowState("harness", s, f)
    .caption));
  const recover = code("harness").slice(code("harness").indexOf("    def recover("));
  assert.match(recover, /Once neither a process nor a process group with its recorded id exists/);
  assert.match(recover, /since the id may by now belong to another one/);
  // It says what the orchestrator does, nothing, and why, in words that need no verb supplied.
  const stop = captions.indexOf("The host stops the old process. The orchestrator signals nothing: "
    + `by now ${HARNESS_RUN.pids[4]} may be another program’s.`);
  assert.ok(stop > 0, "the host stops the old process");
  assert.equal(captions[stop + 1], "The old process is gone, so turn 5 is logged as exited.");
  // The process id that sentence names is the one turn 5's row of the log shows, marked in that step; and turn 5
  // logged exited is the stage's fix, tagged so, after the steps tagged as its problem.
  const plan = flowTimeline("harness");
  const state = (to) => {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    return flowState("harness", stage, to - plan.offsets[stage]);
  };
  assert.ok(state(stop).active.includes("pid5") && state(stop).things.pid5.show);
  assert.ok(figure.includes(`>${HARNESS_RUN.pids[4]}<`) && figure.includes(">pid<"));
  assert.deepEqual([state(stop - 1).tag, state(stop).tag, state(stop + 1).tag], ["problem", "problem", "fix"]);
  // Each turn is a process of its own, so each row of the log has its own process id, logged as the process starts:
  // turn 1's in the step after its launch, before its first event, and every later turn's with its launch.
  assert.equal(new Set(HARNESS_RUN.pids).size, HARNESS_RUN.prompts.length);
  assert.match(code("harness"), /journal\.write\(\{"record": "started", "pid": process\.pid\}/);
  // The id is the one the system gave the process in one run, and the note under the figure says the example does
  // not print it: every run gets new ones.
  const pidAt = captions.findIndex((caption) =>
    caption.includes(`process id the system gave it, ${HARNESS_RUN.pids[0]} in this run`));
  assert.match(lesson("harness").resources[0].note,
    /The process ids are one run’s: .* new ones on every run, and the example does not print them\./);
  assert.ok(lines.every((line) => !line.includes(String(HARNESS_RUN.pids[0]))));
  assert.ok(pidAt === 1 && !state(0).things.pid1.show && state(1).things.pid1.is === "is-new"
    && !state(1).things.sess1.show, captions[pidAt]);
  assert.ok(captions.slice(0, stop).every((caption) => !/\bhost\b/.test(caption)));
  // The figure names no call the page has not introduced, and an id it names is a process's, never bare: the only id
  // it shows is the session's. What Codex says it did is said as its own.
  assert.ok(captions.every((caption) => !/\b(send|recover)\(\)/.test(caption) && !/(?<!process|session) id\b/
    .test(caption)), captions.join(" | "));
  assert.ok(!/>send\(\)</.test(figure) && figure.includes(">refused<"));
  assert.ok(captions.at(-1).startsWith("Codex says the full suite passed"));
  // Turn 3 is interrupted and turn 4 exits by itself, in a stage that names both, turn 4's start and end in two steps
  // of their own.
  assert.deepEqual(stages.map((stage) => stage.name),
    ["One turn", "Resume", "Interrupted or exited", "A turn with no end", "Ask what was done"]);
  const exited = captions.indexOf("Its process ends with no final event, so turn 4 is logged as exited.");
  assert.ok(exited > 0 && captions[exited - 1].startsWith("Turn 4 starts"));
  const ends = leadSections("harness").find((section) => section.title === "Five ways a turn ends");
  assert.match(ends.text, /the \*\*host\*\* stops the old process\./);
  // The host is defined before the figure, where non-interactive mode says who starts and stops each turn.
  const mode = leadSections("harness").find((section) => section.title === "Non-interactive mode");
  assert.ok(mode.note.startsWith("The orchestrator starts each turn's process and interrupts it when it must; one it "
    + "lost track of in a crash is stopped by the **host**, the program that runs the orchestrator."));
  assert.match(ends.note, /^The orchestrator never signals a process by the process id its log holds/);
  // The table says where the figure shows each end in the figure's words, never by a call it does not introduce.
  assert.doesNotMatch(JSON.stringify(ends.figure), /\b(send|recover)\(\)/);
  // The figure shows the scripted harness's session, never a real Codex run's thread id; a note under it says so.
  assert.ok(figure.includes(">session-1<") && !figure.includes("01a24f61"));
  assert.match(lesson("harness").resources[0].note, /real turn of the Codex CLI.*`01a24f61-528d…`.*`session-1`/);
  // The lesson also lists the example whose worker is this book's own agent.
  assert.deepEqual(lesson("harness").moreExamples.map((more) => more.example),
    ["uv run python -m examples.82_own_agent_worker"]);
});

test("Parallel Workers plays examples/77_isolate_workers.py: three tasks, two harnesses at a time, one sent back", () => {
  const lines = printed("test_isolate_workers_example");
  const example = read("examples/77_isolate_workers.py");
  assert.ok(lines.includes(`Kim: ${WORKERS_RUN.asked}`));
  assert.match(example, new RegExp(`^CAP = ${WORKERS_RUN.cap}\\b`, "m"));
  // The orchestrator is an agent with one tool, run_tasks, and the lesson says so before its figure.
  assert.match(example, /Orchestrator\(repo, directory \/ "worktrees", worker, directory \/ "tasks\.json"/);
  assert.match(lesson("workers").resources[0].text, /The orchestrator, an agent whose one tool is `run_tasks`/);
  // run_tasks sends a task back while its checks are fewer than `tries`, 2: once, and its second turn decides.
  assert.match(code("tasks"), /tries: int = 2,/);
  assert.match(code("tasks"), /if refused and work\.checks < tries and error is None:/);
  assert.match(lesson("workers").resources[1].note, /goes back \*\*once\*\*: if its second turn still changes a path/);
  assert.deepEqual(WORKERS_RUN.tasks, lines.flatMap((line) => line.match(/^task (\S+):/)?.[1] ?? []));
  // Each task's row names, under it, the paths it may write, as the example prints the agent's call, from the step
  // where the orchestrator calls run_tasks with them.
  assert.deepEqual(WORKERS_RUN.writes.map((paths, n) => `task ${WORKERS_RUN.tasks[n]}: writes ${paths.join(", ")}`),
    lines.filter((line) => /^task \S+: writes /.test(line)));
  for (const layout of [undefined, "phone"]) {
    const rows = rowsOf("workers", layout && { layout });
    WORKERS_RUN.writes.forEach((paths, n) => assert.ok(rows[`task${n}`].includes(
      `<span class="flow-writes">${paths.join(", ")}</span>`), `${layout} ${n}`));
    assert.ok(rows.head.includes('<span class="flow-writes">writes</span>'));
  }
  const called = flowState("workers", 0, 1);
  assert.match(plain(called.caption), /run_tasks: three tasks, and what each may write\.$/);
  assert.ok(["task0", "task1", "task2"].every((key) => called.things[key].show));
  // Each turn's answer is the scripted worker's; the paths a task's last turn changed are what it commits.
  for (const { answer } of WORKERS_RUN.turns) assert.ok(example.includes(`says("${answer}")`), answer);
  for (const task of WORKERS_RUN.tasks) {
    const last = WORKERS_RUN.turns.findLast((turn) => turn.task === task);
    const turns = WORKERS_RUN.turns.filter((turn) => turn.task === task).length;
    const done = lines.find((line) => line.startsWith(`done ${task} in ${turns} turn`));
    assert.deepEqual(last.paths.map(([path]) => path).sort(), done.split(": ")[1].split(" committed")[0].split(", ")
      .sort(), task);
    assert.ok(last.paths.every(([, allowed]) => allowed), task);
  }
  const refused = WORKERS_RUN.turns.find((turn) => turn.told);
  assert.deepEqual(refused.paths.filter(([, allowed]) => !allowed).map(([path]) => path), ["FORMAT.md"]);
  assert.ok(lines.includes(`back to ${refused.task}: it changed FORMAT.md, outside what its task may write`));
  assert.equal(refused.told, code("tasks").match(/^REFUSED = "(.*)"$/m)[1].replace("{paths}", "FORMAT.md"));
  assert.ok(lines.includes(`the agent: ${WORKERS_RUN.told}`));
  assert.ok(lines.includes(`in Kim's own checkout, on main: ${WORKERS_RUN.main}`));
  // Never more harnesses than the cap: the metric counts those running.
  const plan = flowTimeline("workers");
  for (let to = 0; to <= plan.end; to++) {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    const [count] = flowState("workers", stage, to - plan.offsets[stage]).metrics.running[0].split(" of ");
    assert.ok(Number(count) <= WORKERS_RUN.cap, `${to}`);
  }
});

test("Merge Queue plays examples/78_merge_queue.py: its rows, each branch's tries and what the check counts", () => {
  const lines = printed("test_merge_queue_example");
  const example = read("examples/78_merge_queue.py");
  const rows = [...example.matchAll(/\{"kind": "(\w+)", "amount": (-?\d+), "note": "([^"]+)"\}/g)]
    .map(([, kind, amount, note]) => [note, Number(amount), `${kind}-total`]);
  assert.deepEqual(QUEUE_RUN.rows, rows);
  assert.equal(QUEUE_RUN.held, rows.reduce((sum, [, amount]) => sum + amount, 0));
  assert.ok(lines.includes(`check.py ${QUEUE_RUN.alone}`));
  assert.deepEqual(QUEUE_RUN.order, lines.flatMap((line) => line.match(/^merged (\S+)$/)?.[1] ?? []));
  // What check.py counts once each branch is merged after those before it: meals-total's first try also counts the
  // hotel breakfast, which lodging-total counts.
  const sum = (picked) => rows.filter(picked).reduce((total, [, amount]) => total + amount, 0);
  const [travel, lodging] = ["travel-total", "lodging-total"].map((name) => sum((row) => row[2] === name));
  const meals = sum((row) => row[2] === "meals-total");
  assert.deepEqual(QUEUE_RUN.counted, { "travel-total": travel, "lodging-total": travel + lodging,
    "meals-total 1": travel + lodging + meals + sum(([note]) => note.includes("breakfast")),
    "meals-total": travel + lodging + meals });
  assert.ok(lines.some((line) => line.endsWith(`from the check: ${QUEUE_RUN.failed}`)));
  for (const [branch, said] of Object.entries(QUEUE_RUN.reviews)) {
    const listed = example.slice(example.indexOf("REVIEWS = {"));
    for (const answer of said) assert.ok(listed.includes(`"${answer}"`), `${branch}: ${answer}`);
  }
  for (const answer of Object.values(QUEUE_RUN.fixed)) assert.ok(example.includes(`says("${answer}")`), answer);
  // The prompts that send a branch back: the review's, from integrate.py, and the check's as the example prints it.
  assert.ok(code("integrate").includes(JSON.stringify(QUEUE_RUN.back["travel-total"].join("\n\n"))
    .replace(QUEUE_RUN.back["travel-total"][1], "{problem}")));
  const back = lines.indexOf("meals-total: 2 turns, the second resumes session-3 with the prompt:");
  assert.deepEqual(QUEUE_RUN.back["meals-total"], lines.slice(back + 1, back + 4).map((line) => line.trim()));
  assert.ok(lines.includes(QUEUE_RUN.main));
  // What the orchestrator tells Kim begins as the example prints it, and check.py's row in her checkout says the line
  // the example prints after the fast-forward, in the check's words.
  assert.ok(lines.some((line) => line.startsWith(`the agent: ${QUEUE_RUN.told} `)));
  const [, merge] = QUEUE_RUN.main.match(/^after (git merge --ff-only queue) in her checkout, check\.py passes$/);
  assert.equal(QUEUE_RUN.checkout, `passes in Kim’s checkout, after ${merge}`);
  // Under July's rows check.py's count, in the words of its failure, as each branch is merged: a count past what the
  // rows hold fails; the row keeps that output until the next try is merged.
  assert.ok(lines.some((line) => line.includes(`AssertionError: the totals count ${QUEUE_RUN.counted["meals-total 1"]} `
    + `and the rows hold ${QUEUE_RUN.held}`)));
  const merged = flowStages("integrate").flatMap((stage, s) => [...Array(stage.frames).keys()]
    .map((f) => flowState("integrate", s, f)));
  const counts = merged.map((state) => Object.keys(state.things).filter((key) => /^count\d+$/.test(key)
    && state.things[key].show));
  assert.ok(counts.every((shown) => shown.length <= 1));
  assert.deepEqual([...new Set(counts.flat())], [360, 990, 1100, 1070].map((value) => `count${value}`));
  const row = rowsOf("integrate").count1100;
  assert.equal(decode(row.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim(),
    `check.py the totals count 1100 and the rows hold ${QUEUE_RUN.held}`);
  const failed = merged.find((state) => plain(state.caption).includes("check.py fails"));
  assert.equal(failed.things.count1100.is, "is-stopped");
  assert.ok(failed.things.checkBad2.show && failed.active.includes("check"));
  // The two last steps: the orchestrator's answer, then check.py in Kim's checkout, each a row of its own.
  const [told, checkout] = merged.slice(-2);
  assert.ok(told.things.told.show && !told.things.checkout.show && plain(told.caption).startsWith("The orchestrator answers"));
  assert.ok(checkout.things.checkout.show && plain(checkout.caption).startsWith("Kim fast-forwards main to queue"));
  // A prompt that sends a branch back quotes what it was made from, and stands alone in the panel.
  for (const prompt of ["backTravel", "backMeals"]) {
    const shown = merged.filter((state) => state.things[prompt].show);
    assert.ok(shown.length && shown.every((state) => Object.keys(state.things).filter((key) =>
      ["reject", "backTravel", "backMeals", "approveMeals"].includes(key) && state.things[key].show).length === 1),
    prompt);
  }
  // The reviewer's prompt begins as the example prints the first one.
  const begins = lines.findIndex((line) => line.endsWith("the first begins:"));
  assert.deepEqual(QUEUE_RUN.review, lines.slice(begins + 1, begins + 3).map((line) => line.trim()));
});

test("Ask and Wake plays examples/79_call_orchestrator.py: the lines of asks.jsonl, and what each is told", () => {
  const lines = printed("test_call_orchestrator_example");
  const example = read("examples/79_call_orchestrator.py");
  const ask = code("ask");
  assert.ok(example.includes(`cap=${ASK_RUN.cap}`));
  // The note on asking another worker has an example of its own, listed with the lesson's.
  assert.deepEqual(lesson("ask").moreExamples.map((more) => more.example), ["uv run python -m examples.80_ask_a_worker"]);
  assert.ok(lines.includes(`Kim: ${ASK_RUN.asked}`));
  // A question, an answer and a delivery each a line, as Asks writes them.
  const [asked, answered, delivered] = [ASK_RUN.lines.slice(0, 2), ASK_RUN.lines.slice(2, 4), ASK_RUN.lines.slice(4)];
  assert.ok(ask.includes('{"ask": ask.id, "worker": worker, "to": ask.to, "question": ask.question}'));
  assert.ok(ask.includes('{"ask": id, "delivered": True}'));
  for (const { ask: id, worker, question } of asked)
    assert.ok(lines.includes(`  ${worker} asked kim and ended its turn (${id}): ${question}`), id);
  for (const { ask: id, answer } of answered) assert.ok(lines.includes(`the agent calls answer for ${id}: ${answer}`));
  assert.deepEqual(delivered, asked.map(({ ask: id }) => ({ ask: id, delivered: true })));
  assert.ok(lines.includes(`the agent: ${ASK_RUN.passed}`));
  assert.ok(lines.includes(`Kim: ${ASK_RUN.replied}`));
  assert.ok(lines.includes(`the agent: ${ASK_RUN.told}`));
  // The prompt that wakes each worker is ask.py's ANSWER; the example prints travel-total's.
  const template = ask.match(/^ANSWER = "(.*)"$/m)[1];
  assert.deepEqual(ASK_RUN.woken, asked.map(({ ask: id, question }, n) => template.replace("{id}", id)
    .replace("{question}", question).replace("{to}", "kim").replace("{answer}", answered[n].answer)));
  assert.equal(lines.at(-1), `  ${ASK_RUN.woken[0]}`);
  // travel-total's model calls the MCP tool ask, which goes to the orchestrator's command; the orchestrator calls
  // answer once for each question, and each call goes down to asks.jsonl as its line.
  const steps = flowStages("ask").flatMap((stage, s) => [...Array(stage.frames).keys()]
    .map((f) => flowState("ask", s, f)));
  const asking = steps.findIndex((state) => state.things.askCall.show);
  assert.match(plain(steps[asking].caption), /calls the MCP tool ask\.$/);
  assert.ok(steps[asking].things.t0.show && !steps[asking + 1].things.askCall.show);
  assert.ok(steps[asking + 1].active.includes("ask0") && steps[asking + 1].things.l0.show);
  const answering = steps.findIndex((state) => state.things.answer0.show);
  assert.ok(steps[answering].things.answer1.show && !steps[answering].things.l2.show, "the calls, then their lines");
  assert.match(plain(steps[answering].caption), /calls answer once for each question\.$/);
  const written = steps[answering + 1];
  assert.ok(!written.things.answer0.show && written.active.includes("write") && written.things.l3.show);
  assert.deepEqual(written.things.answer0.at, written.things.answer1.at);
  // The file's lines are drawn as json.dumps writes them.
  const figure = flowMarkup("ask").replaceAll("&quot;", '"');
  for (const line of ASK_RUN.lines) {
    const dumped = JSON.stringify(line).replace(/,"/g, ', "').replace(/":/g, '": ');
    assert.ok(figure.replace(/<\/span><span>/g, " ").replace(/\s+/g, " ").includes(dumped), dumped);
  }
});

test("Cross-Harness Conversation plays examples/81_switch_harnesses.py: each turn's prompt, its size and its cut", () => {
  const lines = printed("test_switch_harnesses_example");
  const conversation = code("conversation");
  assert.match(read("examples/81_switch_harnesses.py"), new RegExp(`\\b${SWITCH_RUN.limit}\\b`));
  SWITCH_RUN.turns.forEach((turn, n) => {
    // What Kim says, before the turn it starts; the agent writes it out as the question.
    const kim = lines.indexOf(`Kim: ${turn.said}`);
    assert.ok(kim >= 0 && lines[kim + 1].startsWith(`turn ${n + 1}, `), turn.said);
    const said = lines.find((line) => line.startsWith(`turn ${n + 1}, ${turn.harness} `));
    assert.ok(said.includes(`${n && turn.harness === "claude" ? "resumes" : "starts"} ${turn.session}: `), said);
    assert.ok(said.endsWith(`, ${turn.sent} characters`), said);
    // Conversation joins the header, each turn it carries and the question with a blank line, which the example
    // leaves out as it prints a prompt, and the figure too.
    const blanks = turn.carried.length ? turn.carried.length + 1 : 0;
    assert.equal(switchPrompt(n).join("\n").length + blanks, turn.sent, `turn ${n + 1}`);
    assert.ok(lines.includes(`the agent: ${turn.answer}`), turn.answer);
    if (turn.cut) assert.ok(said.includes(`not turn ${turn.cut}`), said);
  });
  // The prompts are built as Conversation builds them; the example prints the last.
  for (const piece of ["Turns of this conversation that you have not seen", "Your turn: {question}"])
    assert.ok(conversation.includes(piece), piece);
  const last = lines.indexOf("the prompt of turn 6:");
  assert.deepEqual(switchPrompt(5), lines.slice(last + 1, last + 5).map((line) => line.slice(2)));
  assert.ok(lines.includes(`with no session to resume, turn 6 would be ${SWITCH_RUN.fresh} characters`));
  assert.ok(lines.includes("the last turn each has seen: claude 6, codex 5"));
  // Each harness's cursor after each turn: the last turn it ran to completion in the session it holds.
  SWITCH_RUN.cursors.forEach((pair, n) => ["claude", "codex"].forEach((name, k) => assert.equal(pair[k],
    Math.max(0, ...SWITCH_RUN.turns.slice(0, n + 1).flatMap((turn, m) => (turn.harness === name ? [m + 1] : []))),
    `${name} after turn ${n + 1}`)));
  assert.deepEqual(SWITCH_RUN.cursors.at(-1), [6, 5]);
  // The step that reads what the prompt left out marks nothing new, its point one line of the prompt in view, so Play
  // holds it a second longer than its words (flowHolds).
  const steps = flowStages("switch").flatMap((stage, s) => [...Array(stage.frames).keys()].map((frame) =>
    flowState("switch", s, frame)));
  const cut = steps.findIndex((state) => plain(state.caption).startsWith("Turn 1 is left out"));
  assert.equal(flowTimeline("switch").holds[cut], steps[cut].caption.split(/\s+/).length * 240 + 1000);
});

const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decode = (text) => text.replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity);
const ROW = /data-thing="(\w+)">([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g;
const rowsOf = (id, layout) => Object.fromEntries([...flowMarkup(id, layout).matchAll(ROW)]
  .map(([, key, row]) => [key, row.trim()]));
const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
// How tall a row stands (tools-walkthrough.css): a row of what was said or a card as its style says; a table's names
// 24; a row of a table or an empty panel's note 34; a cell 26; a pill 27.
const heightOf = (row) => {
  const set = row.match(/^<div class="flow-line[^"]*" style="[^"]*height:(\d+)px/);
  if (set) return Number(set[1]);
  if (row.includes("is-head")) return 24;
  if (/^<div class="flow-line (is-cells|is-empty)/.test(row)) return 34;
  if (row.startsWith('<span class="flow-cell')) return 26;
  if (row.includes("flow-pill")) return 27;
  throw new Error(`no height for ${row.slice(0, 80)}`);
};
// Each figure's panels, top to bottom on a phone, and the names a card gives its lines.
const PANELS = { harness: [["turnsPanel", "eventsPanel"], []], workers: [["kimPanel", "tasks", "turn"], []],
  integrate: [["talk", "queueTable", "july"], ["counted", "also"]], ask: [["talk", "tasks", "file"], []],
  switch: [["turn", "cursors", "recordTable"], ["carried", "cut", "sent", "chars"]] };
// What a step's sentence names besides the rows it marks, by the step's index: a part, by the band its name stands in,
// or a row a step leaves as it was, as the cursor that stays at 4 while Codex's moves to 5, and that says Claude Code
// is behind as Kim's next question goes to it, its row under Claude Code's mark on a phone.
const NAMED = { harness: { 11: ["orchestrator"], 12: ["orchestrator"], 14: ["codex"] },
  integrate: { 8: ["count360"], 10: ["count990"], 12: ["count1100"] },
  switch: { 3: ["claude1"], 5: ["claude4"], 6: ["codex"], 7: ["codex0"], 11: ["codex5", "claude4behind"],
    12: ["claude"], 16: ["claude6"] } };

test("on a phone each orchestration figure stands its panels under the overview, with every marked row in view", () => {
  const phone = { layout: "phone" };
  for (const [id, [panels, cardNames]] of Object.entries(PANELS)) {
    const html = flowMarkup(id, phone);
    const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1)
      .map(Number);
    const zoom = stageZoom(299, width, true);
    assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${id}: ${width}`);
    const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
    const box = (part) => boxes.find((each) => each.id === part).box;
    const overview = boxes.filter((each) => !panels.includes(each.id));
    const tops = panels.map((part) => box(part)[1]);
    assert.deepEqual(tops, [...tops].sort((a, b) => a - b), id);
    assert.ok(tops[0] > Math.max(...overview.map(({ box: [, y, , h] }) => y + h)), id);
    for (const part of panels) assert.deepEqual([box(part)[0], box(part)[2]], [4, 328], `${id} ${part}`);
    assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height, id);
    // A row holds the words it holds on a desktop, a card adding the names its columns had over them.
    const [desk, small] = [rowsOf(id), rowsOf(id, phone)];
    const words = (row) => decode(row.replace(/<[^>]+>/g, " ")).split(/\s+/).filter(Boolean);
    const heights = {};
    for (const [key, row] of Object.entries(small)) {
      // A card puts a row's amount first, over its words.
      const [names, order] = row.includes("is-card") ? [cardNames, (list) => list.sort()] : [[], (list) => list];
      assert.deepEqual(order(words(row).filter((word) => !names.includes(word))), order(words(desk[key])),
        `${id} ${key}`);
      heights[key] = heightOf(row);
      // Nothing stands past the stage's right edge, so nothing scrolls sideways.
      const wide = row.match(/^<div class="flow-line[^"]*" style="width:(\d+)px/);
      if (wide) assert.ok(Number(wide[1]) <= 312, `${id} ${key}`);
    }
    const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
    const plan = flowTimeline(id);
    const at = (to, layout) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout });
    };
    for (let to = 0; to <= plan.end; to++) {
      // The same frames as the wide layout; only where things stand differs.
      const [wide, after] = [at(to), at(to, "phone")];
      const frame = ({ caption, hide, off, down, active, about, metrics, tag }) =>
        [caption, hide, off, down, active, about, metrics, tag];
      assert.deepEqual(frame(after), frame(wide), `${id} ${to}`);
      for (const [key, thing] of Object.entries(after.things)) {
        assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${id} ${to} ${key}`);
        const [x, y] = thing.at, half = small[key].startsWith('<div class="flow-line') ? 156 : 0;
        if (thing.show) assert.ok(x - half >= 0 && x + half <= width && y <= height, `${id} ${to} ${key}`);
      }
      if (to === 0) continue;
      // What a step marks stands in the room the held foot leaves (rowsFocus), at 360x780 and at 390x844, wherever
      // the reader stood.
      const before = at(to - 1, "phone");
      const span = flowRows(before, after, { boxes, lanes }, heights);
      const look = (state, key) =>
        JSON.stringify([state.things[key].show, state.things[key].is, state.active.includes(key)]);
      const marked = Object.keys(after.things).filter((key) => after.things[key].show
        && look(before, key) !== look(after, key)
        && (after.things[key].is || after.active.includes(key) || after.about.includes(key)));
      // What comes into view unmarked stands with them, as the pill for a worker's turn in the overview over the row
      // the turn adds to a panel.
      const brought = Object.keys(after.things).filter((key) => after.things[key].show && !before.things[key].show
        && !marked.includes(key));
      for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
        for (const top of [-800, -600, -400, -200, 0, 150, 300, 450]) {
          const screen = ([a, b]) => [top + a * scale, top + b * scale];
          const by = span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
            adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks),
            brings: span.brings && span.brings.map(screen),
            shown: span.shown && span.shown.map(screen) }, { above: 56, below });
          for (const key of [...marked, ...brought]) {
            const [, y] = after.things[key].at;
            const [low, high] = screen([y - heights[key] / 2, y + heights[key] / 2]).map((edge) => edge - (by ?? 0));
            assert.ok(low >= 56 - 1 && high <= below + 1, `${id} ${to} ${key} from ${top}: ${low}–${high}`);
          }
          for (const key of NAMED[id]?.[to] ?? []) {
            const part = boxes.find((each) => each.id === key)?.box;
            const [, y] = after.things[key]?.at ?? [];
            const [low, high] = screen(part ? [part[1], part[1] + 34] : [y - heights[key] / 2, y + heights[key] / 2])
              .map((edge) => edge - (by ?? 0));
            assert.ok(part || after.things[key].show, `${id} ${to} ${key}`);
            assert.ok(low >= 56 - 1 && high <= below + 1, `${id} ${to} ${key} from ${top}: ${low}–${high}`);
          }
        }
      }
    }
  }
});
