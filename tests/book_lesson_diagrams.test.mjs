import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramMarkup, lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { flowStages, flowState, flowTimeline } from "../book/learn/flow.mjs";
import { MARKS } from "../book/learn/marks.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lessons = [course.introduction, ...course.lessons];
const finalFrame = id => lessonDiagramState(id, Infinity).cells;

test("lessons with resources render their readings and diagrams", () => {
  const readings = lessons.filter(lesson => lesson.resources);
  // By id, so a lesson added before them changes nothing here.
  assert.deepEqual(readings.map(lesson => lesson.id),
    ["messages", "system", "loop", "retries", "caching", "indexes", "memory", "isolation", "layers", "done-check",
      "planning", "plan-mode", "durable", "approvals", "steering", "always-on", "mcp-loading", "program", "async",
      "subagents", "handoffs", "agent-messages", "coordination", "swarm", "teams", "architectures", "remote-agents",
      "harness", "switch", "workers", "ask", "integrate", "eval", "trajectory", "final-state", "resolved", "improve",
      "optimize", "experience", "evolve", "self-edit", "recursive"]);
  for (const lesson of readings) {
    const markup = lessonResourcesMarkup(lesson) + lessonResourcesMarkup(lesson, "end");
    // A lesson whose figure, a diagram or a flow, says it all has nothing static beside it. All that stands beside
    // Subagents' is a chart of what each request carries, and its bars are drawn. What a study measured may stand
    // as a chart of its own, as Sharing a Finding's does.
    const beside = lesson.resources.map(block => block.kind).filter(kind => !["diagram", "flow"].includes(kind));
    const drawn = beside.every(kind => kind === "context") ? /class="resource-context"[\s\S]*class="sf-bar[ "]/
      : /<table|<dl>|class="(?:resource-(?:specimen|sketch)|swarm-results)"/;
    if (beside.length) assert.match(markup, drawn, lesson.id);
    // The idea to keep in either form: a paragraph and notes, or, for a core lesson in the newer form, its points. A
    // lesson told as one text, as Merge Queue is, ends on the paragraph alone.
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
  // Repeated Trials' table asks three questions of the trials its figure plays, so it stands under the figure, and its
  // Run trace stays under Go deeper.
  const trials = lessonResourcesMarkup(readings.find(lesson => lesson.id === "eval"));
  assert.match(trials, /data-flow="eval"[\s\S]*<table/);
  assert.doesNotMatch(trials, /<table[\s\S]*data-flow="eval"|data-player/);
  const program = lessonResourcesMarkup(readings.find(lesson => lesson.id === "program"));
  // The program is shown once, in the figure that runs it.
  assert.match(program, /<pre class="program-source"><code>[\s\S]*members\(\)/);
  assert.doesNotMatch(program, /class="resource-specimen"/);
});

test("each animated mechanism uses the shared timeline, module marks and a focused caption", () => {
  const entries = Object.entries(lessonDiagrams);
  assert.deepEqual(entries.map(([id]) => id), ["program"]);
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

test("a plan refuses the comparison until the changed read passes its check", () => {
  // Checked Steps plays its plan as a flow figure: each step's state is the one cell of its row shown.
  const plan = flowTimeline("planning");
  const at = (name, frame = Infinity) => {
    const stage = flowStages("planning").findIndex((each) => each.name === name);
    return flowState("planning", stage, Math.min(frame, plan.stages[stage].frames - 1)).things;
  };
  const state = (things, id) => ["Pending", "Failed", "Verified"].filter((name) => things[`${id}${name}`].show);
  const read = at("Run the reads");
  assert.deepEqual(["a", "b", "compare"].map((id) => state(read, id)), [["Failed"], ["Verified"], ["Pending"]]);
  // The refusal runs nothing: every state stands as it was. Changing a resets a and compare; b's verified read stands.
  const refused = at("Refused");
  assert.deepEqual(["a", "b", "compare"].map((id) => state(refused, id)), [["Failed"], ["Verified"], ["Pending"]]);
  const reset = at("Change a step");
  assert.deepEqual(["a", "b", "compare"].map((id) => state(reset, id)), [["Pending"], ["Verified"], ["Pending"]]);
  assert.deepEqual([reset.aPending.is, reset.comparePending.is, reset.bVerified.is], ["", "", ""]);
  // Only a's state changes as it is reset: compare, refused, was pending already, so its cell is not marked new.
  const first = at("Change a step", 0);
  assert.deepEqual([first.aPending.is, first.comparePending.is], ["is-new", ""]);
  const done = at("Compare");
  assert.deepEqual(["a", "b", "compare"].map((id) => state(done, id)), [["Verified"], ["Verified"], ["Verified"]]);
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
  // A tool's result stands in Context as the tool returned it, so a reader finds the "amount" the program reads.
  assert.equal(lessonDiagrams.program.cells.find(cell => cell.id === "r-got").title, '{"result": 1005, "calls": 4}');
  assert.equal(lessonDiagrams.program.cells.find(cell => cell.id === "l-sum").title, "$310 + $275 + $420 = $1,005");
  // The second way moves into place before its first row appears.
  assert.equal(lessonDiagramState("program", 10).hold > 0, true);
  // Each frame marks the row its sentence adds, and only for that frame: "$420 enters Context" marks $420's row.
  const frames = lessonDiagrams.program.stages.flatMap(stage => stage.frames);
  const marked = position => Object.entries(lessonDiagramState("program", position).cells)
    .filter(([id, cell]) => cell.tone === "ok" && !id.endsWith("requests")).map(([id]) => id);
  const got = frames.findIndex(frame => frame.caption === "Tools reads them, and **$420 enters Context**.");
  assert.deepEqual(marked(got), ["l-got-4"]);
  assert.equal(lessonDiagrams.program.cells.find(cell => cell.id === "l-got-4").title, '{"amount": 420, …}');
  for (let position = 0; position < frames.length - 1; position++) {
    const [now, next] = [marked(position), marked(position + 1)];
    assert.ok(now.length === 1 && !next.includes(now[0]), `${frames[position].caption}: ${now} then ${next}`);
  }
  assert.deepEqual(marked(frames.length - 1), []);
  assert.match(readFileSync(new URL("../book/learn/lesson-diagrams.css", import.meta.url), "utf8"),
    /:is\(\.program-row, \.program-call\)\[data-tone="ok"\] \{ background: var\(--ok-pale\); \}/);
});

test("a handoff's instructions are a request drawn to scale", () => {
  const size = segments => segments.reduce((sum, [, units]) => sum + units, 0);
  // Handoffs' chart stands under Go deeper. It counts messages, as its example prints them: the system message, the
  // app's prompt and the agent's instructions together, then one for each message of the history; each bar is as long
  // as its count.
  const chart = leadSections("handoffs").find(section => section.title === "Three requests of one conversation").figure;
  const rows = chart.split('<div class="sf-bar-row').slice(1).map(row =>
    [...row.matchAll(/<i class="sf-seg is-(\w+)" style="width:([\d.]+)%"(?: data-name="(\w+)")?>/g)]
      .map(([, tone, width, name = ""]) => [name, Number(width), tone]));
  const counted = rows.map((segments, n) => {
    const messages = 1 + segments.slice(2).length;
    assert.ok(chart.split('<div class="sf-bar-row')[n + 1].includes(`>${messages} messages</span>`), String(messages));
    return size(segments) / messages;
  });
  for (const length of counted) assert.ok(Math.abs(length - counted[0]) < 1e-9, counted.join(", "));
  // A handoff keeps the app's prompt and the history; only the agent's instructions change.
  assert.deepEqual(rows.map(([[, , tone]]) => tone), ["system", "system", "system"]);
  assert.deepEqual(rows.map(([, [name, , tone]]) => [name, tone]),
    [["triage", "listed"], ["policy", "listed"], ["policy", "listed"]]);
  rows.slice(1).forEach((segments, i) => assert.deepEqual(segments.slice(2, rows[i].length), rows[i].slice(2)));
});
