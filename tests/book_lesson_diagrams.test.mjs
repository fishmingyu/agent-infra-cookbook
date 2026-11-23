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

test("lessons 17–23, 28 and 29 provide static reading material and render the selected demonstrations", () => {
  const readings = lessons.filter(lesson => lesson.resources);
  assert.deepEqual(readings.map(lesson => lessonNumber(lessons, lesson)),
    ["17", "18", "19", "20", "21", "22", "23", "28", "29"]);
  for (const lesson of readings) {
    const markup = lessonResourcesMarkup(lesson);
    // A lesson whose figure says it all has nothing static beside it.
    if (lesson.resources.some(block => block.kind !== "diagram")) assert.match(markup, /<table|<dl>|class="resource-specimen"/);
    assert.match(lesson.summary, /\*\*.+\*\*/);
    // The idea to keep in either form: a paragraph and notes, or, for a core lesson in the newer form, its points.
    if ("takeaways" in lesson) assert.ok(lesson.takeaways.every(point => /\*\*.+\*\*/.test(point)), lesson.id);
    else {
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
  assert.match(score, /Connection error<\/strong> · unscored/);
  assert.match(score, /<tfoot>[\s\S]*2 passed<\/strong> out of <strong>3 scored/);
  assert.doesNotMatch(score, /data-tw|data-player/);
  const program = lessonResourcesMarkup(readings.find(lesson => lesson.id === "program"));
  // The program is shown once, in the figure that runs it.
  assert.match(program, /<pre class="program-source"><code>[\s\S]*members\(\)/);
  assert.doesNotMatch(program, /class="resource-specimen"/);
});

test("each animated mechanism uses the shared timeline, module marks and a focused caption", () => {
  const entries = Object.entries(lessonDiagrams);
  assert.deepEqual(entries.map(([id]) => lessonNumber(lessons, lessons.find(lesson => lesson.id === id))),
    ["19", "21", "17", "18"]);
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

test("a plan waits for the second check", () => {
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
