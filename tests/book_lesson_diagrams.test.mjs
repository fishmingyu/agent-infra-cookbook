import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramMarkup, lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";
import { lessonNumber } from "../book/learn/learning-path.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { MARKS } from "../book/learn/marks.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lessons = [course.introduction, ...course.lessons];
const finalFrame = id => lessonDiagramState(id, Infinity).cells;

test("lessons 17–25 provide static reading material and render the selected demonstrations", () => {
  const readings = lessons.filter(lesson => lesson.resources);
  assert.deepEqual(readings.map(lesson => lessonNumber(lessons, lesson)),
    ["17", "18", "19", "20", "21", "22", "23", "24", "25"]);
  for (const lesson of readings) {
    const markup = lessonResourcesMarkup(lesson);
    assert.match(markup, /<table|<dl>|class="resource-specimen"/);
    assert.match(lesson.summary, /\*\*.+\*\*/);
    assert.match(lesson.takeaway, /\*\*.+\*\*/);
    assert.ok(lesson.concepts.every(item => /\*\*.+\*\*/.test(item.text)));
    assert.doesNotMatch(markup, /\*\*/);
    const diagram = lesson.resources.find(block => block.kind === "diagram");
    assert.equal(markup.includes("data-lesson-diagram="), Boolean(diagram && !diagram.disclosure));
    assert.equal(markup.includes('class="resource-replay"'), Boolean(diagram?.disclosure));
    if (diagram) assert.ok(lessonDiagrams[lesson.id], lesson.id);
  }
  const score = lessonResourcesMarkup(readings.find(lesson => lesson.id === "eval"));
  assert.match(score, /Connection error<\/strong> · unscored/);
  assert.match(score, /<tfoot>[\s\S]*2 passed<\/strong> out of <strong>3 scored/);
  assert.doesNotMatch(score, /data-tw|data-player/);
  const program = lessonResourcesMarkup(readings.find(lesson => lesson.id === "program"));
  assert.match(program, /<pre><code>[\s\S]*members\(\)/);
  assert.match(program, /class="syntax-key">&quot;calls&quot;/);
});

test("each animated mechanism uses the shared timeline, module marks and a focused caption", () => {
  const entries = Object.entries(lessonDiagrams);
  assert.deepEqual(entries.map(([id]) => lessonNumber(lessons, lessons.find(lesson => lesson.id === id))),
    ["17", "18", "19", "20", "21", "22", "23", "25"]);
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
  assert.equal(waiting["parent-wait"].status, "No reports yet");
  assert.equal(waiting["parallel-a"].status, "Finished");
  assert.equal(waiting["parallel-compare"].status, "");

  const queued = lessonDiagramState("async", 4).cells;
  assert.equal(queued.page.status, "Ready · queued");
  assert.equal(queued.style.status, "Ready · queued");
  assert.equal(queued["request-4"].status, "");
  const lookup = lessonDiagramState("async", 5).cells;
  assert.equal(lookup["request-3"].status, "Requests contacts");
  assert.equal(lookup.page.status, "Ready · queued");
  const delivery = lessonDiagramState("async", 6);
  assert.deepEqual(delivery.transfers.map(({ from, to }) => [from, to]), [
    ["style", "request-4"], ["page", "request-4"],
  ]);
  assert.equal(finalFrame("async").page.status, "Delivered");
});

test("a report stays at revision 1 through refusal and a plan waits for the second check", () => {
  const refused = lessonDiagramState("coordination", 3).cells;
  assert.equal(refused.report.status, "Revision 1");
  assert.equal(refused.bo.detail, "Draft based on revision 0");
  assert.equal(refused.bo.status, "Task open · draft kept");
  assert.equal(refused.check.tone, "bad");
  assert.equal(refused["section-intro"].tone, "ok");
  assert.equal(refused["section-appendix"].tone, "idle");
  const merged = finalFrame("coordination");
  assert.equal(merged.report.status, "Revision 2");
  assert.equal(merged.report.detail, "Introduction + appendix");
  assert.equal(merged.bo.status, "Task complete");
  assert.deepEqual(merged["section-intro"], refused["section-intro"]);
  assert.equal(merged["section-appendix"].tone, "ok");

  const initialCheck = lessonDiagramState("planning", 2).cells;
  assert.equal(initialCheck["source-a"].coverage, 2 / 3);
  assert.equal(initialCheck["source-b"].coverage, 1);
  const refreshed = lessonDiagramState("planning", 3).cells;
  assert.equal(refreshed["source-a"].coverage, 1);
  assert.deepEqual(refreshed["source-b"], initialCheck["source-b"]);
  assert.equal(refreshed["source-a"].status, "Check pending");
  assert.equal(refreshed.compare.status, "Waiting for Source A");
  assert.equal(lessonDiagramState("planning", 4).cells.compare.status, "Ready");
});

test("the individual calls feed Context before the model calculates its total", () => {
  const records = lessonDiagramState("program", 2).cells;
  assert.equal(records.expenses.status, "$310 · $275 · $420 · $235");
  assert.equal(records.sum.detail, "");
  assert.equal(records.result.detail, "");
  assert.equal(lessonDiagramState("program", 3).cells.sum.detail, "$1,240");
  assert.equal(finalFrame("program").result.detail, "$1,240 · 5 calls");
});

test("recovery distinguishes an effect from its saved result and binds approval to the same call", () => {
  const durable = finalFrame("durable");
  assert.equal(lessonDiagramState("durable", 0).cells.intent.status, "");
  assert.equal(lessonDiagramState("durable", 2).cells.intent.status, "Attempt started");
  assert.equal(lessonDiagramState("durable", 2).cells.order.status, "");
  assert.equal(durable.order.status, "Recorded");
  assert.equal(durable.result.status, "No saved result");
  const stopped = lessonDiagramState("approvals", 1).cells;
  const restarted = lessonDiagramState("approvals", 2).cells;
  assert.equal(stopped.worker.status, "Worker stopped");
  assert.equal(restarted.worker.status, "New worker reads the journal");
  assert.deepEqual(restarted["journal-a"], stopped["journal-a"]);
  assert.equal(restarted["tool-a"].status, "Paused");
  const approvals = finalFrame("approvals");
  assert.equal(approvals["tool-a"].status, "Order recorded");
  assert.equal(approvals["tool-b"].status, "Paused");
});

test("the outcome can fail after the answer passes its text check", () => {
  const answerOnly = lessonDiagramState("trajectory", 3).cells;
  assert.equal(answerOnly["text-grade"].tone, "ok");
  assert.equal(answerOnly.world.status, "Not inspected");
  assert.equal(answerOnly.verdict.status, "");
  const trajectory = finalFrame("trajectory");
  assert.equal(trajectory["text-grade"].tone, "ok");
  assert.equal(trajectory["world-grade"].tone, "bad");
  assert.equal(trajectory.verdict.status, "Failed");
});
