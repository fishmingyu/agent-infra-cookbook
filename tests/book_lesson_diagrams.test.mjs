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
    ["messages", "system", "loop", "retries", "caching", "indexes", "isolation", "mcp-loading", "program", "async", "subagents", "swarm", "handoffs",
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
  // Evaluation's scores are the last stage of its figure, computed there from the trials it plays
  // (book_evidence_figures), so no table or list of them stands beside it, and its Run trace stays under Go deeper.
  const score = lessonResourcesMarkup(readings.find(lesson => lesson.id === "eval"));
  assert.match(score, /data-flow="eval"/);
  assert.doesNotMatch(score, /<table|<dl>/);
  assert.doesNotMatch(score, /data-player/);
  const program = lessonResourcesMarkup(readings.find(lesson => lesson.id === "program"));
  // The program is shown once, in the figure that runs it.
  assert.match(program, /<pre class="program-source"><code>[\s\S]*members\(\)/);
  assert.doesNotMatch(program, /class="resource-specimen"/);
});

test("each animated mechanism uses the shared timeline, module marks and a focused caption", () => {
  const entries = Object.entries(lessonDiagrams);
  assert.deepEqual(entries.map(([id]) => id), ["planning", "program", "teams", "handoffs", "self-edit", "isolation"]);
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

test("a message to an idle teammate waits in its mailbox for the run slot, then starts its next run", () => {
  const frames = lessonDiagrams.teams.stages.flatMap(stage => stage.frames);
  const at = words => lessonDiagramState("teams", frames.findIndex(frame => frame.caption.includes(words))).cells;
  // One teammate at a time (max_running = 1): the drafter waits while the checker runs, and the checker waits while
  // the drafter runs.
  const added = at("so the drafter waits");
  assert.deepEqual([added.checker.status, added.drafter.status], ["Running", "Waiting"]);
  const refused = at("The Board refuses");
  assert.deepEqual([refused.t3.status, refused["checker-refused"].tone], ["Pending", "bad"]);
  const mail = at("waits in its mailbox");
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
