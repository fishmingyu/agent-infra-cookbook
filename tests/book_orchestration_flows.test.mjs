// The five Orchestration lessons play a flow figure each (book/learn/flow.mjs): Harness as a Worker plays five of the
// six turns of examples/76_drive_harness.py, Parallel Workers the three tasks of examples/77_isolate_workers.py, Merge
// Queue the three branches of examples/78_merge_queue.py, Ask and Wake one question of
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

test("Harness as a Worker plays five of the six turns examples/76_drive_harness.py prints, in its session", () => {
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

  const stages = flowStages("harness"), figure = flowMarkup("harness");
  const plan = flowTimeline("harness");
  const state = (to) => {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    return flowState("harness", stage, to - plan.offsets[stage]);
  };
  const captions = [...Array(plan.end + 1).keys()].map((to) => plain(state(to).caption));
  const step = (caption) => {
    const at = captions.findIndex((each) => each.startsWith(caption));
    assert.ok(at >= 0, caption);
    return at;
  };
  assert.deepEqual(stages.map((stage) => stage.name),
    ["One prompt", "Resume", "No final event", "A launch with no end", "Ask what was done"]);
  // It leaves out the turn the example interrupts, so a launch is named by its prompt and no sentence numbers one.
  assert.deepEqual(HARNESS_RUN.played.map((turn) => HARNESS_RUN.ends[turn - 1]),
    HARNESS_RUN.ends.filter((end) => end !== "interrupted"));
  assert.ok(!figure.includes(HARNESS_RUN.prompts[HARNESS_RUN.ends.indexOf("interrupted")]));
  assert.ok(captions.every((caption) => !/\bturn\b/i.test(caption)), captions.join(" | "));
  // The launch is in the log before there is a process, and how it ended once there is none.
  assert.ok(state(0).things.row1.show && !state(0).things.runs.show && state(0).off.includes("codex"));
  const ended = step("The process ends, and your program logs the end: completed.");
  assert.ok(!state(ended - 1).things.end1.show && state(ended).things.end1.show && !state(ended).things.runs.show);
  // The second prompt's process resumes the session the log holds: the step outlines the id it reads there.
  const resumed = state(step("The next prompt goes to a new process, which resumes session-1."));
  assert.ok(resumed.active.includes("session") && resumed.active.includes("read") && resumed.things.runs.show);
  // A process that ends by itself with no final event is not done, whatever its exit code.
  assert.ok(lines.some((line) => line.includes("exited with code 0 and no final event")));
  const exited = state(step("The next process ends with no final event, so its work is not done."));
  assert.equal(exited.tag, "problem");
  assert.ok(exited.things.end4.show && !HARNESS_RUN.events[3].some(([kind]) => kind === "done"));
  // Each turn is a process of its own, and the driver logs its id as it starts. The figure shows one id, that of the
  // process that outlives the program; the example prints none, since every run gets new ones.
  assert.match(code("harness"), /journal\.write\(\{"record": "started", "pid": process\.pid\}/);
  const pid = String(HARNESS_RUN.pid);
  assert.deepEqual([...new Set(figure.match(/\b\d{5}\b/g))], [pid]);
  assert.ok(lines.every((line) => !line.includes(pid)));
  const logged = step(`Your program asks again, and logs the id of the new process, ${pid}.`);
  assert.ok(!state(logged - 1).things.process.show && state(logged).things.process.is === "is-new");
  // The program is killed and the process goes on. Started again, the program finds the launch with no end, and no end
  // is logged before the old process is gone: the example refuses another prompt while it may still run, stops it by a
  // means of its own, since the driver never signals an id read from a file, and only then does recover() log the end.
  const killed = state(logged + 1), found = state(logged + 2), closed = state(logged + 3);
  assert.equal(killed.caption, `Your program is killed, and process ${pid} goes on without it.`);
  assert.ok(killed.off.includes("program") && killed.things.killed.show && killed.things.old.show);
  assert.equal(found.caption, "Started again, your program finds in the log a launch with no end.");
  assert.ok(found.things.none5.show && found.things.old.show && !found.things.end5.show);
  assert.equal(plain(closed.caption), `It makes sure that process ${pid} is gone, then logs the end: exited.`);
  assert.ok(closed.active.includes("process") && !closed.things.old.show && closed.off.includes("codex")
    && !closed.things.none5.show && closed.things.end5.show);
  assert.deepEqual([logged, logged + 1, logged + 2, logged + 3].map((to) => state(to).tag),
    ["", "problem", "problem", "fix"]);
  const refused = lines.indexOf("  send() refuses: the old process may still be running");
  const stopped = lines.indexOf("  the host stops the old process and waits until it is no longer listed");
  assert.ok(refused > 0 && stopped > refused && lines.indexOf("  recover() -> exited") > stopped);
  const recover = code("harness").slice(code("harness").indexOf("    def recover("));
  assert.match(recover, /Once neither a process nor a process group with its recorded id exists/);
  assert.match(recover, /since the id may by now belong to another one/);
  // What Codex says it did is said as its own.
  assert.ok(captions.at(-1).endsWith("; Codex says the suite passed."));
  assert.ok(HARNESS_RUN.events[5][1][1].startsWith("The full suite passed"));
  // The figure shows the scripted harness's session, never a real Codex run's thread id.
  assert.ok(figure.includes(">session-1<") && !figure.includes("01a24f61"));
  // The lesson also lists the example whose worker is this book's own agent.
  assert.deepEqual(lesson("harness").moreExamples.map((more) => more.example),
    ["uv run python -m examples.82_own_agent_worker"]);
});

test("Harness as a Worker and Cross-Harness Conversation know your program, the harness and Kim", () => {
  for (const id of ["harness", "switch"]) {
    const entry = lesson(id), sections = leadSections(id);
    const said = [entry.summary, entry.takeaway, entry.codeAbout ?? "", entry.exampleAbout,
      ...entry.concepts.flatMap(({ title, text }) => [title, text]), ...sections.flatMap((section) =>
        [section.title, section.sub, section.text, section.note ?? "", section.figure ?? ""]),
      ...flowStages(id).flatMap((stage, s) => [stage.name, ...[...Array(stage.frames).keys()]
        .map((f) => flowState(id, s, f).caption)])];
    for (const text of said) assert.doesNotMatch(text, /\b(orchestrator|host|driver|worker)\b/i, `${id}: ${text}`);
    assert.match(flowMarkup(id), /Your Program<\/span>/, id);
    assert.match(sections.map(({ text }) => text).join(" "), /\byour program\b/i, id);
    // Kim is introduced where a page first names her.
    assert.match(said.find((text) => /\bKim\b/.test(text)), /Kim, who owns the repository,/, id);
  }
  // The first section says when to run a whole harness, and that the runtime this book builds is one.
  const [choice] = leadSections("harness");
  assert.match(choice.sub, /^A harness is a whole agent program/);
  assert.match(choice.figure, /<th[^>]*>Use it when<\/th>/);
  assert.match(plain(choice.note), /^The runtime this book builds is a harness too/);
});

test("Parallel Workers plays examples/77_isolate_workers.py: three tasks, two harnesses at a time, one sent back", () => {
  const lines = printed("test_isolate_workers_example");
  const example = read("examples/77_isolate_workers.py");
  assert.ok(lines.includes(`Kim: ${WORKERS_RUN.asked}`));
  assert.match(example, new RegExp(`^CAP = ${WORKERS_RUN.cap}\\b`, "m"));
  // The orchestrator is an agent with one tool, run_tasks, and the lesson says so before its figure.
  assert.match(example, /Orchestrator\(repo, directory \/ "worktrees", worker, directory \/ "tasks\.json"/);
  assert.ok(lesson("workers").resources[0].text.startsWith("The **orchestrator**, an agent of yours with one tool, "
    + "`run_tasks`, gives each total to a worker, a harness with one task."));
  // The steps that show them say how many harnesses run at once, and how often a task goes back: run_tasks sends one
  // back while its checks are fewer than `tries`, 2, so once, and its second turn decides.
  const captions = flowStages("workers").flatMap((stage, s) => [...Array(stage.frames).keys()]
    .map((f) => flowState("workers", s, f).caption));
  assert.equal(WORKERS_RUN.cap, 2);
  assert.ok(captions.includes("`meals-total` starts too: at most two run at once, so `lodging-total` waits."));
  assert.match(code("tasks"), /tries: int = 2,/);
  assert.match(code("tasks"), /if refused and work\.checks < tries and error is None:/);
  assert.ok(captions.includes("It goes back once: turn 2 is its last, in the same worktree and session."));
  // Done is run_tasks's word for a worker that answered and changed its own paths alone: it ran no check of the three
  // together, and the page says so after its idea.
  const [done] = lesson("workers").concepts;
  assert.equal(done.title, "What done means");
  assert.ok(done.text.startsWith("The worker answered and changed **only its own files**. Nobody has tested the three "
    + "branches together yet"));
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
  assert.ok(told.things.told.show && !told.things.checkout.show
    && plain(told.caption).startsWith("The orchestrator tells Kim"));
  assert.ok(checkout.things.checkout.show
    && plain(checkout.caption).startsWith("Kim takes the queue’s branch into main"));
  // Kim owns the repository, so the page calls the worker a branch goes back to its worker, never by the code's name
  // for it, owner.
  assert.match(code("integrate"), /owner = owner or worker\(task, directory\)/);
  for (const words of [merged.map((state) => state.caption), leadSections("integrate"), lesson("integrate").takeaway])
    assert.doesNotMatch(JSON.stringify(words), /\bowner\b/);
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

test("Ask and Wake follows one question of examples/79_call_orchestrator.py, from the only slot to delivery", () => {
  const lines = printed("test_call_orchestrator_example");
  const example = read("examples/79_call_orchestrator.py");
  const ask = code("ask");
  assert.ok(example.includes(`cap=${ASK_RUN.cap}`));
  // The figure draws two of the example's three tasks: travel-total, which asks through the MCP tool, and
  // lodging-total, which asks nothing. The third, meals-total, asks too, with the program, and the note under the
  // figure says it is left out.
  assert.ok(lines.includes("travel-total can call the MCP tool ask; meals-total can run the program ask.py in its "
    + "shell"));
  assert.deepEqual(ASK_RUN.tasks, lines.flatMap((line) => line.match(/^ {2}start (\S+)$/)?.[1] ?? [])
    .filter((task) => task !== "meals-total"));
  assert.ok(lines.some((line) => line.startsWith("  meals-total asked kim and ended its turn ")));
  assert.match(lesson("ask").resources[0].note,
    /^The example has a third task, `meals-total`, left out here\. Its worker asks Kim a question of its own\.$/);
  // The program, and a question to another worker, are the chapter's; the second has an example of its own, listed with
  // the lesson's.
  for (const part of ["One command, offered two ways", "A question for another worker"])
    assert.ok(read("docs/phase27-orchestration.md").includes(`\n### ${part}\n`), part);
  assert.deepEqual(lesson("ask").moreExamples.map((more) => more.example), ["uv run python -m examples.80_ask_a_worker"]);
  assert.ok(example.includes('"prompt": f"Add {kind}_total(rows) in {kind}/, with its tests."'));
  assert.equal(ASK_RUN.prompt, "Add {kind}_total(rows) in {kind}/, with its tests.".replaceAll("{kind}", "travel"));
  // What the orchestrator and Kim say, as the example prints it: an "…" stands for what is said of meals-total.
  for (const [who, shown] of [["the agent", ASK_RUN.passed], ["Kim", ASK_RUN.replied]]) {
    const pieces = shown.split("…").map((piece) => piece.trim()).filter(Boolean);
    const whole = lines.find((line) => line.startsWith(`${who}: ${pieces[0]}`));
    assert.ok(whole && !shown.includes("meals-total"), shown);
    pieces.reduce((from, piece) => {
      assert.ok(whole.indexOf(piece, from) >= from, piece);
      return whole.indexOf(piece, from) + piece.length;
    }, 0);
  }
  // The question, Kim's reply and its delivery each a line, as Asks writes them.
  const [asked, answered, delivered] = ASK_RUN.lines;
  assert.equal(ASK_RUN.lines.length, 3);
  assert.ok(ask.includes('{"ask": ask.id, "worker": worker, "to": ask.to, "question": ask.question}'));
  assert.ok(ask.includes('{"ask": id, "answer": text}') && ask.includes('{"ask": id, "delivered": True}'));
  assert.ok(lines.includes(`  ${asked.worker} asked ${asked.to} and ended its turn (${asked.ask}): ${asked.question}`));
  assert.ok(lines.includes(`the agent calls answer for ${answered.ask}: ${answered.answer}`));
  assert.deepEqual(delivered, { ask: asked.ask, delivered: true });
  // The file's lines are drawn as json.dumps writes them.
  const figure = flowMarkup("ask").replaceAll("&quot;", '"').replace(/<\/span><span>/g, " ").replace(/\s+/g, " ");
  for (const line of ASK_RUN.lines) {
    const dumped = JSON.stringify(line).replace(/,"/g, ', "').replace(/":/g, '": ');
    assert.ok(figure.includes(dumped), dumped);
  }
  // The prompt that wakes the worker is ask.py's ANSWER, which the example prints last.
  const template = ask.match(/^ANSWER = "(.*)"$/m)[1];
  assert.equal(ASK_RUN.woken, template.replace("{id}", asked.ask).replace("{question}", asked.question)
    .replace("{to}", asked.to).replace("{answer}", answered.answer));
  assert.equal(lines.at(-1), `  ${ASK_RUN.woken}`);
  const steps = flowStages("ask").flatMap((stage, s) => [...Array(stage.frames).keys()]
    .map((f) => flowState("ask", s, f)));
  const shows = (key) => steps.findIndex((state) => state.things[key].show);
  const running = (at) => steps[at].metrics.running[0];
  // travel-total's model calls the MCP tool in its first turn; the turn ends as its question becomes a line.
  const asking = shows("askCall");
  assert.match(plain(steps[asking].caption), /calls ask, an MCP tool the orchestrator gave its harness\.$/);
  assert.ok(steps[asking].things.t0.show);
  assert.ok(!steps[asking + 1].things.askCall.show && !steps[asking + 1].things.t0.show);
  assert.ok(steps[asking + 1].active.includes("ask0") && shows("l0") === asking + 1);
  // A parked task is asked and holds no slot, so lodging-total starts in it; and no harness runs until Kim replies.
  const parked = shows("asked0"), replied = shows("replied");
  assert.ok(parked === asking + 2 && running(parked) === "0 of 1" && !steps[parked].things.t1.show);
  assert.ok(steps[parked + 1].things.t1.show && steps[parked + 1].things.running1.show);
  assert.equal(running(parked + 1), "1 of 1");
  assert.ok(shows("done1") < replied && running(replied) === "0 of 1" && !steps[replied].things.call.show);
  // Her reply is a line under its question, then the prompt of the turn that wakes the worker. Once that turn has
  // completed it is marked delivered, before the task's paths are compared and committed, as check() does both.
  const order = ["replied", "l1", "w0", "woken", "l2", "done0"].map(shows);
  assert.ok(order.every((at, n) => at > 0 && (!n || at > order[n - 1])), order.join(" "));
  assert.ok(steps[order[3]].things.w0.show && !steps[order[4]].things.w0.show && !steps[order[4]].things.done0.show);
  const check = code("tasks").slice(code("tasks").indexOf("    def check(future) -> None:"));
  assert.ok(check.indexOf("asks.deliver(ask.id)") > 0
    && check.indexOf("asks.deliver(ask.id)") < check.indexOf("refused = tuple(outside("));
  for (let at = 0; at < steps.length; at++) assert.ok(Number(running(at).split(" of ")[0]) <= ASK_RUN.cap, `${at}`);
});

test("Cross-Harness Conversation plays examples/81_switch_harnesses.py: each prompt and what it leaves out", () => {
  const lines = printed("test_switch_harnesses_example");
  const conversation = code("conversation");
  assert.match(read("examples/81_switch_harnesses.py"), new RegExp(`\\b${SWITCH_RUN.limit}\\b`));
  SWITCH_RUN.turns.forEach((turn, n) => {
    // What Kim says, before the turn it starts; the agent writes it out as the question.
    const kim = lines.indexOf(`Kim: ${turn.said}`);
    assert.ok(kim >= 0 && lines[kim + 1].startsWith(`turn ${n + 1}, `), turn.said);
    const said = lines.find((line) => line.startsWith(`turn ${n + 1}, ${turn.harness} `));
    assert.ok(said.includes(`${n && turn.harness === "claude" ? "resumes" : "starts"} ${turn.session}: `), said);
    // Conversation joins the header, each turn it carries and the question with a blank line, which the example
    // leaves out as it prints a prompt, and the figure too: with them the figure's prompt is as long as the example's.
    const blanks = turn.carried.length ? turn.carried.length + 1 : 0;
    assert.ok(said.endsWith(`, ${switchPrompt(n).join("\n").length + blanks} characters`), said);
    assert.ok(lines.includes(`the agent: ${turn.answer}`), turn.answer);
    const leftOut = said.match(/not turns? ([\d, ]*\d)/)?.[1] ?? "";
    assert.deepEqual(turn.leftOut, leftOut.split(", ").filter(Boolean).map(Number));
    // Kim's words go out as she says them, except where "that total" means nothing to a harness with no session.
    assert.equal(turn.said === turn.question, turn.harness === "claude", turn.said);
  });
  // The record's row says which turns a prompt carried and which it left out.
  assert.match(flowMarkup("switch"), />codex<\/span><span>2, 3, 4<\/span><span>1<\/span>/);
  // The prompts are built as Conversation builds them; the example prints the last.
  for (const piece of ["Turns of this conversation that you have not seen", "Your turn: {question}"])
    assert.ok(conversation.includes(piece), piece);
  const last = lines.indexOf("the prompt of turn 6:");
  assert.deepEqual(switchPrompt(5), lines.slice(last + 1, last + 5).map((line) => line.slice(2)));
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
const PANELS = { harness: [["launchesPanel", "eventsPanel"], []], workers: [["kimPanel", "tasks", "turn"], []],
  integrate: [["talk", "queueTable", "july"], ["counted", "also"]], ask: [["tasks", "talk", "file"], []],
  switch: [["turn", "cursors", "recordTable"], []] };
// What a step's sentence names besides the rows it marks, by the step's index: a part, by the band its name stands in,
// or a row a step leaves as it was, as the cursor that stays at 4 while Codex's moves to 5, and that says Claude Code
// is behind as Kim's next question goes to it, its row under Claude Code's mark on a phone.
const NAMED = { harness: { 1: ["codex"], 8: ["program", "codex", "process"], 9: ["program"], 10: ["codex"] },
  integrate: { 8: ["count360"], 10: ["count990"], 12: ["count1100"] },
  switch: { 3: ["claude1"], 4: ["claude4"], 5: ["codex"], 6: ["codex0"], 9: ["codex5", "claude4behind"],
    10: ["claude"], 13: ["claude6"] } };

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
