import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramMarkup, lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { MARKS } from "../book/learn/marks.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lessons = [course.introduction, ...course.lessons];
const finalFrame = id => lessonDiagramState(id, Infinity).cells;

test("lessons with resources render their readings and diagrams", () => {
  const readings = lessons.filter(lesson => lesson.resources);
  // By id, so a lesson added before them changes nothing here.
  assert.deepEqual(readings.map(lesson => lesson.id),
    ["retries", "caching", "indexes", "isolation", "mcp-loading", "program", "async", "subagents", "swarm", "handoffs",
      "coordination", "teams", "remote-agents", "planning", "durable", "approvals", "steering", "always-on", "layers", "eval", "trajectory", "resolved",
      "final-state", "harness", "workers", "integrate", "ask", "switch", "optimize", "experience", "evolve", "self-edit"]);
  for (const lesson of readings) {
    const markup = lessonResourcesMarkup(lesson);
    // A lesson whose figure, a diagram or a flow, says it all has nothing static beside it.
    if (lesson.resources.some(block => !["diagram", "flow"].includes(block.kind)))
      assert.match(markup, /<table|<dl>|class="resource-(?:specimen|sketch)"/);
    // The idea to keep in either form: a paragraph and notes, or, for a core lesson in the newer form, its points. A
    // lesson told as one text, as Parallel Workers is, ends on the paragraph alone.
    if ("takeaways" in lesson) assert.ok(lesson.takeaways.every(point => /\*\*.+\*\*/.test(point)), lesson.id);
    else if ("takeaway" in lesson) {
      assert.match(lesson.takeaway, /\*\*.+\*\*/);
      assert.ok(lesson.concepts.every(item => /\*\*.+\*\*/.test(item.text)));
    }
    assert.doesNotMatch(markup, /\*\*/);
    const diagram = lesson.resources.find(block => block.kind === "diagram");
    assert.equal(markup.includes("data-lesson-diagram="), Boolean(diagram && !diagram.disclosure));
    assert.equal(markup.includes('class="resource-replay"'), Boolean(diagram?.disclosure));
    if (diagram) assert.ok(lessonDiagrams[lesson.id], lesson.id);
  }
  const score = lessonResourcesMarkup(readings.find(lesson => lesson.id === "eval"));
  assert.match(score,
    /<dt>Across tasks · standard error<\/dt><dd><strong class="cell-lead">Needs several tasks<\/strong>/);
  assert.match(score, /<tfoot class="is-conclusion">[\s\S]*2 passed<\/strong> out of <strong>3 scored/);
  assert.doesNotMatch(score, /data-tw|data-player/);
  const program = lessonResourcesMarkup(readings.find(lesson => lesson.id === "program"));
  // The program is shown once, in the figure that runs it.
  assert.match(program, /<pre class="program-source"><code>[\s\S]*members\(\)/);
  assert.doesNotMatch(program, /class="resource-specimen"/);
});

test("each animated mechanism uses the shared timeline, module marks and a focused caption", () => {
  const entries = Object.entries(lessonDiagrams);
  assert.deepEqual(entries.map(([id]) => id), ["retries", "subagents", "swarm", "planning", "program", "async", "teams",
    "handoffs", "steering", "always-on", "evolve", "self-edit", "isolation", "resolved", "mcp-loading", "remote-agents"]);
  for (const [id, diagram] of entries) {
    const markup = lessonDiagramMarkup(id);
    assert.match(markup, /class="flow-scrubber"/);
    assert.match(markup, /class="part-mark"/);
    const parts = [...(diagram.rows ?? []), ...diagram.cells].flatMap(({ part }) => part ? [part] : []);
    for (const part of parts) assert.ok(MARKS[part], part);
    const targets = new Set(diagram.cells.map(cell => cell.id));
    for (const stage of diagram.stages) {
      for (const frame of stage.frames) {
        assert.match(frame.caption, /\*\*.+\*\*/);
        for (const id of Object.keys(frame.changes)) assert.ok(targets.has(id), id);
        if (diagram.ticks) assert.ok(frame.time >= 0 && frame.time <= diagram.columns);
        for (const transfer of frame.transfers) {
          assert.ok(targets.has(transfer.from), transfer.from);
          assert.ok(targets.has(transfer.to), transfer.to);
        }
      }
    }
  }
});

test("parallel work still waits for the last input and background results wait for a request", () => {
  const { "parallel-compare": comparison, "serial-compare": serial } = finalFrame("subagents");
  assert.equal(comparison.status, "Ends at 5");
  assert.equal(serial.status, "Ends at 7");
  const waiting = lessonDiagramState("subagents", 5).cells;
  assert.equal(waiting["parent-wait"].status, "No answers yet");
  assert.equal(waiting["parallel-a"].status, "Finished");
  assert.equal(waiting["parallel-compare"].status, "");

  // Async Tools, as examples/15_async_tools.py runs and prints it (book_extensions_examples.test.mjs compares the
  // two): style finishes while request 3 is out and waits for request 4; the contact lookup starts while the page is
  // still being read, and the page enters the request after it ends.
  // A queued result's dashed line has no name, and reads Queued only from the frame that queues it.
  assert.ok(["style-wait", "contacts-wait"].every(id => lessonDiagrams.async.cells.find(cell => cell.id === id).title === ""));
  assert.equal(lessonDiagramState("async", 3).cells["style-wait"].status, "");
  const queued = lessonDiagramState("async", 4).cells;
  assert.deepEqual([queued.style.status, queued["style-wait"].status], ["Ready", "Queued"]);
  assert.equal(queued.page.status, "Running");
  assert.equal(queued["request-4"].status, "");
  const lookup = lessonDiagramState("async", 5).cells;
  assert.equal(lookup["request-3"].status, "Contacts");
  assert.deepEqual([lookup.contacts.status, lookup.page.status], ["Running", "Running"]);
  const moves = (frame) => lessonDiagramState("async", frame).transfers.map(({ from, to }) => [from, to]);
  assert.deepEqual([moves(3), moves(6), moves(7)], [[["sheet", "request-3"]], [["style", "request-4"]], [["page", "request-5"]]]);
  assert.equal(lessonDiagramState("async", 7).cells["contacts-wait"].status, "");
  assert.deepEqual(["contacts", "contacts-wait"].map(id => lessonDiagramState("async", 8).cells[id].status), ["Ready", "Queued"]);
  assert.equal(finalFrame("async").page.status, "Delivered");
});

test("a parent that does not wait answers you while its child reads, and the report joins its next request", () => {
  const diagram = lessonDiagrams.subagents;
  const frames = diagram.stages.flatMap(stage => stage.frames);
  const first = frames.indexOf(diagram.stages.at(-1).frames[0]);
  const states = frames.map((_, index) => lessonDiagramState("subagents", index)).slice(first);
  const cell = id => diagram.cells.find(item => item.id === id);
  const end = id => cell(id).column + cell(id).span;
  assert.equal(diagram.stages.at(-1).name, "Without waiting");
  // The three stages before it keep their parent, which waits for both results.
  assert.deepEqual(diagram.stages.map(stage => stage.name), ["One at a time", "Two children", "Compare", "Without waiting"]);
  // The parent answers you while the child still reads: its bars overlap the read, and it never shows as waiting.
  assert.ok(cell("talk-answer").column < end("talk-b") && end("talk-answer") <= end("talk-b"));
  const answering = states.find(state => state.cells["talk-answer"].status === "Replying");
  assert.equal(answering.cells["talk-b"].status, "Reading");
  // The report waits on its line from the child's end to the parent's next request, which takes it.
  assert.ok(cell("talk-report").waiting);
  assert.equal(cell("talk-report").column, end("talk-b"));
  assert.equal(end("talk-report"), cell("talk-next").column);
  const delivered = states.findIndex(state => state.cells["talk-report"].status === "Delivered");
  assert.deepEqual(states[delivered].transfers.map(({ from, to }) => [from, to]), [["talk-report", "talk-next"]]);
  assert.equal(states[delivered].time, cell("talk-next").column);
  for (const state of states.slice(0, delivered)) assert.equal(state.cells["talk-next"].tone, "idle");
  // The runtime's loop reads the inbox before every request, and spawn_agent returns before the child has done anything.
  const loop = readFileSync(new URL("../agent/loop.py", import.meta.url), "utf8");
  const method = (name) => { const at = loop.indexOf(`    def ${name}(`); return loop.slice(at, loop.indexOf("\n    def ", at)); };
  const turn = method("run").slice(method("run").indexOf("for turn in range(1, self.max_turns + 1):"));
  assert.ok(turn.indexOf("yield from self._begin_turn(run, input_ready)") < turn.indexOf("yield from self._send(run, request)"));
  assert.ok(method("_begin_turn").includes("self._commit(run, self.inbox())"));
  assert.ok(method("_send").includes("yield from self._respond(run, request)"));
  const subagents = readFileSync(new URL("../agent/ext/agents/subagents.py", import.meta.url), "utf8");
  const spawn = subagents.slice(subagents.indexOf("    def spawn("), subagents.indexOf("    def wait("));
  assert.ok(spawn.indexOf("child.thread.start()") < spawn.indexOf('return {"id": child.id, "status": "running"}'));
  // The lesson's code card marks the lines that stage runs.
  const lesson = lessons.find(item => item.id === "subagents");
  assert.deepEqual(Object.keys(lesson.codeSteps), ["One at a time", "Two children", "Compare", "Without waiting"]);
});

test("a plan refuses the comparison until the revised read passes its check", () => {
  const initialCheck = lessonDiagramState("planning", 2).cells;
  assert.equal(initialCheck["source-a"].coverage, 2 / 3);
  assert.equal(initialCheck["source-b"].coverage, 1);
  const refused = lessonDiagramState("planning", 3).cells;
  assert.deepEqual([refused.compare.status, refused.compare.tone], ["Refused", "bad"]);
  // A revision resets A and the comparison; B's verified read stands.
  const revised = lessonDiagramState("planning", 4).cells;
  assert.deepEqual([revised["source-a"].status, revised["source-a"].coverage], ["Pending", 0]);
  assert.deepEqual(revised["source-b"], initialCheck["source-b"]);
  assert.equal(revised.compare.status, "Waiting for Source A");
  const passed = lessonDiagramState("planning", 5).cells;
  assert.deepEqual([passed["source-a"].status, passed["source-a"].coverage, passed.compare.status], ["Verified", 1, "Ready"]);
  assert.equal(finalFrame("planning").compare.detail, "$18,240 each");
});

test("one call at a time puts every call and result in Context; one program puts only its result there", () => {
  const shown = (position, side) => Object.entries(lessonDiagramState("program", position).cells)
    .filter(([id, cell]) => id.startsWith(side) && cell.tone !== "idle" && !id.endsWith("requests")).map(([id]) => id);
  // Each call: the assistant's row first, then Tools runs it and its result enters Context.
  assert.deepEqual(shown(1, "l-"), ["l-user", "l-ask-1"]);
  assert.deepEqual(shown(2, "l-"), ["l-user", "l-ask-1", "l-run-1", "l-got-1"]);
  const calls = lessonDiagramState("program", 2);
  assert.equal(calls.sequence, true);
  assert.deepEqual(calls.transfers.map(move => [move.from, move.to]), [["l-ask-1", "l-run-1"], ["l-run-1", "l-got-1"]]);
  const left = lessonDiagramState("program", 9);
  assert.equal(left.cells["l-requests"].detail, "5 model requests");
  assert.deepEqual(shown(9, "r-"), []);
  const end = finalFrame("program");
  assert.equal(end["r-requests"].detail, "2 model requests");
  assert.equal(lessonDiagrams.program.cells.find(cell => cell.id === "r-got").title, "$1,005 · 4 calls");
  assert.equal(lessonDiagrams.program.cells.find(cell => cell.id === "l-sum").title, "$310 + $275 + $420 = $1,005");
  // The second way moves into place before its first row appears.
  assert.equal(lessonDiagramState("program", 10).hold > 0, true);
});

test("a swarm runs three clerks at most, starts them in item order, and a failed clerk is one row", () => {
  const { cells } = lessonDiagrams.swarm;
  const clerks = cells.filter(cell => cell.row > 0);
  // Three slot lanes, so never more than three at once; in each lane a clerk starts when the one before it stops.
  for (const lane of [1, 2, 3]) {
    const bars = clerks.filter(cell => cell.row === lane).sort((a, b) => a.column - b.column);
    bars.slice(1).forEach((bar, i) => assert.equal(bar.column, bars[i].column + bars[i].span, bar.id));
  }
  const order = [...clerks].sort((a, b) => a.column - b.column || a.row - b.row).map(cell => cell.id);
  assert.deepEqual(order, ["travel", "meals", "software", "hardware", "training", "office"]);
  // Elapsed time follows the busiest slot: the parent waits until the last clerk stops.
  const ends = clerks.map(cell => cell.column + cell.span);
  assert.equal(cells.find(cell => cell.id === "parent-wait").span, Math.max(...ends));
  const failed = lessonDiagramState("swarm", 3).cells;
  assert.deepEqual([failed.hardware.tone, failed.office.status], ["bad", "Reading"]);
  const end = finalFrame("swarm");
  assert.equal(clerks.filter(cell => end[cell.id].tone === "ok").length, 5);
  assert.deepEqual([end.hardware.status, end["parent-join"].status], ["Unreadable", "5 of 6 totals"]);
});

test("a message to an idle teammate waits in its mailbox for the run slot, then starts its next run", () => {
  const frames = lessonDiagrams.teams.stages.flatMap(stage => stage.frames);
  const at = words => lessonDiagramState("teams", frames.findIndex(frame => frame.caption.includes(words))).cells;
  // One teammate at a time (max_running = 1): the drafter waits while the checker runs, and the checker waits while
  // the drafter runs.
  const added = at("so the drafter waits");
  assert.deepEqual([added.checker.status, added.drafter.status], ["Running", "Waiting"]);
  const refused = at("The Board refuses");
  assert.deepEqual([refused.t3.status, refused["checker-refused"].tone], ["Pending", "quiet"]);
  const mail = at("waits in the checker’s mailbox");
  assert.deepEqual([mail["checker-mail"].tone, mail["checker-note"].tone, mail.checker.status, mail.drafter.status],
    ["active", "idle", "Waiting", "Running"]);
  const woke = at("The checker’s second run first takes");
  assert.deepEqual([woke["checker-mail"].tone, woke["checker-note"].tone, woke.checker.status, woke.drafter.status],
    ["idle", "ok", "Running", "Idle"]);
  // The second claim of T3 succeeds once T1 and T2 are completed; a task shows its owner, and no revision.
  assert.deepEqual([at("its claim of T3 succeeds").t3.detail, at("claims **T1 and T2**").t1.detail],
    ["checker", "drafter"]);
  assert.ok(!/revision/.test(JSON.stringify(lessonDiagrams.teams)));
  const end = finalFrame("teams");
  assert.deepEqual(["t1", "t2", "t3"].map(id => [end[id].status, end[id].detail]),
    [["Completed", "drafter"], ["Completed", "drafter"], ["Completed", "checker"]]);
  assert.deepEqual([end.checker.status, end.drafter.status, end.lead.status], ["Stopped", "Stopped", "Answered"]);
  assert.equal(lessonDiagrams.teams.cells.find(cell => cell.id === "t3").needs, "needs T1, T2");
  // A teammate's status is one of the team's own: running, waiting, idle or stopped.
  const statuses = new Set(frames.flatMap(frame => Object.entries(frame.changes)
    .filter(([id]) => ["checker", "drafter"].includes(id)).map(([, change]) => change.status)));
  assert.deepEqual([...statuses].sort(), ["Idle", "Running", "Stopped", "Waiting"]);
});

test("a swarm's table and a handoff's role are requests drawn to scale", () => {
  const context = id => lessons.find(lesson => lesson.id === id).resources.find(block => block.kind === "context");
  const size = segments => segments.reduce((sum, [, units]) => sum + units, 0);
  for (const { rows } of context("swarm").groups) for (const [, segments, note] of rows)
    assert.equal(note, `${size(segments).toLocaleString("en-US")} tokens`, "swarm");
  // Handoffs counts messages, as its example prints them: the system message, the base prompt and the role's section
  // together, then one for each message of the history; each bar is as long as its count.
  const counted = context("handoffs").groups[0].rows.map(([, segments, note]) => {
    const messages = 1 + segments.slice(2).length;
    assert.equal(note, `${messages} messages`);
    return size(segments) / messages;
  });
  assert.equal(new Set(counted).size, 1, counted.join(", "));
  assert.equal(context("handoffs").note, undefined, "the counts are the example's, so no note says otherwise");
  // The parent that reads all six carries every receipt; with a swarm it carries the table.
  const [alone, swarm] = context("swarm").groups.map(({ rows }) => size(rows[0][1]));
  assert.ok(swarm < alone / 4, `${swarm} / ${alone}`);
  // A handoff keeps the base prompt and the history; only the role's section and tools change.
  const rows = context("handoffs").groups[0].rows.map(([, segments]) => segments);
  assert.deepEqual(rows.map(segments => segments[0][1]), [50, 50, 50]);
  assert.deepEqual(rows.map(segments => segments[1][0]), ["triage", "policy", "policy"]);
  rows.slice(1).forEach((segments, i) => assert.deepEqual(segments.slice(2, rows[i].length), rows[i].slice(2)));
});
