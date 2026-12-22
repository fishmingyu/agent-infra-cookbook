import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { flowMarkup, flowStages, flowState, hasFlow } from "../book/learn/flow.mjs";
import { leadIn } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = (id) => course.lessons.find((item) => item.id === id);
// Every frame of a figure, in order, with the name of its stage.
const frames = (id) => flowStages(id).flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState(id, s, frame) })));
const atEnd = (id, name) => frames(id).filter((state) => state.stage === name).at(-1);
const metric = (state, key) => state.metrics[key].join(" ").trim();
const box = (figure, part) => figure.replace(/\s+/g, " ")
  .match(new RegExp(`data-part="${part}"[^>]*left:(\\d+)px;top:(\\d+)px;width:(\\d+)px;height:(\\d+)px`)).slice(1).map(Number);
const HOLDERS = ["durable", "approvals", "coordination", "trajectory", "budget", "tracing"];
// The Coding Agents figures follow the same rules, but name the files the lesson changes, as a coding agent does.
const CODING = ["workspace", "testloop", "commands", "checkpoints"];

test("the figures of state holders say each step in one sentence, and mark a problem and its fix", () => {
  for (const id of HOLDERS) {
    const figure = flowMarkup(id);
    // The numbers to compare stand over the stage; under it stands one sentence, and no row of what changed.
    assert.ok(figure.indexOf('class="flow-metrics"') < figure.indexOf('class="flow-stage"'), id);
    assert.ok(!figure.includes("flow-changed") && !figure.includes("What changed"), id);
    // Every step says what is happening, in one short sentence, and no line of the figure is code to run.
    for (const { caption } of frames(id)) assert.ok(/^[A-Z].*[.”]$/.test(caption) && caption.length <= 72, `${id}: ${caption}`);
    // The sentences beside the title are laid in the figure too, unseen; what is drawn carries no code.
    assert.ok(!/player-setting|\.py|journal\.|\(\)/.test(figure.replace(/<div class="flow-said-now">[\s\S]*?<\/div>/, "")), id);
    // The sentence is read out as it changes.
    assert.ok(figure.includes('data-flow-caption aria-live="polite"'), id);
  }
  // A problem is shown before the stage that fixes it, and only where the lesson is about that failure.
  const tags = (id) => flowStages(id).map((stage) => stage.tag).filter(Boolean);
  assert.deepEqual(tags("durable"), ["problem", "problem", "fix"]);
  assert.deepEqual(tags("approvals"), ["problem"]);
  assert.deepEqual(tags("coordination"), ["problem", "fix"]);
  assert.deepEqual(tags("trajectory"), []);
  assert.deepEqual(tags("budget"), ["problem", "fix"]);
  assert.deepEqual(tags("tracing"), ["problem", "fix"]);
  for (const id of CODING.filter((id) => !["testloop", "checkpoints"].includes(id))) {
    assert.deepEqual(tags(id), ["problem", "fix"], id);
  }
  // In Checkpoints a second change to the file adds no copy, as it should: the problem starts at the edit that breaks
  // the export and stands while the copy, still as checkpoint 1 found it, is shown; the fix is the restore.
  assert.deepEqual(tags("checkpoints"), ["fix"]);
  const broken = frames("checkpoints").filter((state) => state.stage === "A broken edit");
  assert.deepEqual(broken.map((state) => state.tag), ["", "", "problem", "problem"]);
  assert.match(broken[2].caption, /^Edit 2 breaks the export/);
  // In Edit, test, fix running the tests first is the habit taught: its stage is tagged a problem only from the
  // failure the run finds.
  assert.deepEqual(tags("testloop"), ["fix"]);
  const run = frames("testloop").filter((state) => state.stage === "Run first");
  assert.deepEqual(run.map((state) => state.tag), ["", "", "", "problem", "problem", "problem"]);
  assert.match(run[3].caption, /^One test fails/);
  for (const id of ["hooks", "safety", "compaction"]) assert.ok(!flowMarkup(id).includes("flow-step-tag"), id);
});

test("the coding figures say each step in a short sentence, and name no runtime source", () => {
  for (const id of CODING) {
    const figure = flowMarkup(id);
    assert.ok(figure.indexOf('class="flow-metrics"') < figure.indexOf('class="flow-stage"'), id);
    for (const { caption } of frames(id)) assert.ok(/^[A-Z].*[.”]$/.test(caption) && caption.length <= 72, `${id}: ${caption}`);
    // The files are the workspace's own; no path into the runtime, no call written as code, no setting to choose.
    const drawn = figure.replace(/<div class="flow-said-now">[\s\S]*?<\/div>/, "");
    assert.ok(!/player-setting|agent\/|\(\)/.test(drawn), id);
  }
  // A test run passes on its exit code; a command that runs too long is killed, and the limit can be raised.
  assert.equal(metric(atEnd("testloop", "Run again"), "exit"), "0 ok");
  assert.equal(metric(atEnd("commands", "Too slow"), "timed"), "yes bad");
  assert.ok(atEnd("commands", "Too slow").down.includes("proc") && !atEnd("commands", "A longer limit").down.length);
  // Old text that occurs twice changes nothing; naming all of line 5 changes that line alone.
  assert.equal(metric(atEnd("workspace", "Not unique"), "changed"), "0 warn");
  assert.equal(metric(atEnd("workspace", "Unique"), "changed"), "1 ok");
  // A restore puts the saved copy back and deletes the file that did not exist when the checkpoint opened.
  const restored = atEnd("checkpoints", "Restore");
  assert.ok(restored.things.back.show && !restored.things.edit2.show && !restored.things.notes.show);
});

test("a worker and the one that replaces it share a place, so one of them is drawn at every frame but the host's", () => {
  for (const id of HOLDERS) {
    const figure = flowMarkup(id);
    if (!figure.includes('data-part="worker-b"')) continue;
    assert.deepEqual(box(figure, "worker-a"), box(figure, "worker-b"), id);
    frames(id).forEach((state, n) => {
      const drawn = ["worker-a", "worker-b"].filter((part) => !state.hide.includes(part));
      // In Tracing the place stands empty while the host recovers the input, which no worker runs (R10-E2).
      const host = id === "tracing" && state.caption.startsWith("The host queues");
      assert.equal(drawn.length, host ? 0 : 1, `${id} frame ${n}: ${drawn.join(", ")}`);
    });
  }
});

test("a crash takes the worker process and its memory, and the journal and the order system keep theirs", () => {
  const figure = flowMarkup("durable");
  // One process outline for each worker, in the same place; the journal and the order system stand outside it.
  assert.deepEqual(box(figure, "worker-a"), box(figure, "worker-b"));
  const [x, , w] = box(figure, "worker-a");
  for (const part of ["store", "outside"]) assert.ok(box(figure, part)[0] > x + w, part);
  assert.ok(figure.includes(">Process A<") && figure.includes(">Process B<"));
  assert.ok(/class="flow-part is-top is-outside" data-part="outside"/.test(figure));
  // A trial runs in the caller's process, beside the grader, so Outcomes draws no process.
  assert.ok(!flowMarkup("trajectory").includes("process") && !flowMarkup("trajectory").includes("is-frame"));
  // The write to the order system runs below the journal, not across it.
  const [, sy, , sh] = box(figure, "store");
  assert.ok(/data-edge="write"\s+d="M296 216H744"/.test(figure) && 216 > sy + sh);

  const wrote = atEnd("durable", "Write");
  assert.equal(metric(wrote, "orders"), "1");
  assert.ok(wrote.things.memo.show && wrote.things.memo.at[1] > 252, "the confirmation is in the worker's memory");
  const crash = atEnd("durable", "Crash");
  assert.deepEqual(crash.down, ["worker-a"]);
  assert.deepEqual(crash.off, ["loop", "tools"]);
  assert.ok(!crash.things.memo.show && crash.things.none.show && crash.things.first.show);
  // The journal holds an attempt with no result; the model has been told nothing yet, until Resume tells it.
  assert.deepEqual([metric(crash, "journal"), metric(crash, "result")], ["attempt 1 · no result warn", "—"]);
  const told = frames("durable").find((state) => metric(state, "result") !== "—");
  assert.deepEqual([told.stage, metric(told, "result")], ["Resume", "effect unknown warn"]);
  assert.match(told.caption, /^The model is told/);
  // The next worker repeats nothing: it saves the call's result as an unknown effect, as agent/ext/long_running/durable.py
  // does, the model is told so, and there is still one order.
  const resumed = atEnd("durable", "Resume");
  assert.deepEqual([resumed.hide, resumed.down], [["worker-a"], []]);
  assert.ok(resumed.things.unknown.show && !resumed.things.again.show);
  assert.ok(resumed.things.interrupted.show && !resumed.things.none.show);
  assert.deepEqual([metric(resumed, "orders"), metric(resumed, "journal")], ["1", "result: effect unknown warn"]);
  // A tool marked safe to repeat runs attempt 2 instead. Without a key it records a second order; with a key the
  // order system finds the first.
  const unkeyed = atEnd("durable", "Repeat");
  assert.ok(unkeyed.things.second.show && unkeyed.things.second.is === "is-breach");
  assert.ok(unkeyed.things.attempt2.show && !unkeyed.things.interrupted.show);
  assert.deepEqual([metric(unkeyed, "orders"), metric(unkeyed, "journal")], ["2 bad", "attempt 2"]);
  const keyed = atEnd("durable", "Repeat, with an ID");
  assert.ok(!keyed.things.second.show && keyed.things.saved.show && keyed.things.attempt2.show && !keyed.things.none.show);
  assert.deepEqual([metric(keyed, "orders"), metric(keyed, "result")], ["1 ok", "order 41 ok"]);
});

test("the Session gets a call only with its result, which is why the journal is what a new process reads", () => {
  const terms = lesson("durable").resources.find((block) => block.title === "What each place knows after a crash");
  const [session, journal] = terms.items.map(([, meaning]) => meaning);
  assert.match(session, /A reply’s calls are saved here once all have results, so a crash midway leaves none\./);
  // The call is saved first, before it runs, and then each attempt, which the page names as one start of its tool.
  assert.match(journal, /It saves the call first, then each \*\*attempt\*\* \(one start of its tool\), then the result\./);
  const source = readFileSync(new URL("../agent/ext/long_running/durable.py", import.meta.url), "utf8");
  assert.match(source, /Only complete batches enter conversation history\./);
  assert.match(source, /reruns only if its tool was replay-safe both at admission and now/);
});

test("the keyed replay carries the operation ID from attempt 1, as examples/16_durable.py's call does", () => {
  // The example's model calls record_order once, with its key, so the first write stores the order under it.
  const offline = readFileSync(new URL("../examples/_offline.py", import.meta.url), "utf8");
  const call = offline.slice(offline.indexOf("def durable_chat")).match(/reply\(calls=\[\('record_order', \{'operation_id': '([\w-]+)'\}\)\]\)/);
  assert.ok(call, "durable_chat calls record_order with an operation_id");
  const figure = flowMarkup("durable");
  assert.ok(figure.includes(`order 41 · ID ${call[1]}`));
  // From the replay's first frame, the journal's call and the order it stored both carry the key; the order the
  // unkeyed run stored, and the second one, are gone, before attempt 2 sends the same key.
  const replay = frames("durable").filter((state) => state.stage === "Repeat, with an ID");
  for (const state of replay) {
    assert.ok(state.things.callKeyed.show && !state.things.call.show, state.caption);
    assert.ok(state.things.firstKeyed.show && !state.things.first.show && !state.things.second.show, state.caption);
    assert.deepEqual(state.things.callKeyed.at, frames("durable")[1].things.call.at);
  }
  const sent = replay.findIndex((state) => state.things.keyed.show);
  assert.ok(sent > 0, "the key is on the call before attempt 2 sends it");
  // The replay's first frame says what the ID is, a name for the one write, which the order system shows kept with
  // the order, before attempt 2 runs and sends it.
  assert.match(replay[0].caption, /attempt 1 sent an operation ID, a name for this write\.$/);
  assert.equal(sent, 1);
  assert.match(replay[sent].caption, /^The tool is still safe to repeat: attempt 2 sends the same operation ID\.$/);
  const found = replay.find((state) => state.things.firstKeyed.is === "is-landed");
  assert.match(found.caption, /^The order system finds order 41 under that ID/);
  // Before the replay no call carries a key, so the unkeyed repeat is the problem the key fixes.
  for (const state of frames("durable").filter((state) => state.stage !== "Repeat, with an ID"))
    assert.ok(!state.things.callKeyed.show && !state.things.firstKeyed.show, state.caption);
});

test("a pending decision outlives the worker and binds to the call it is for", () => {
  const run = frames("approvals");
  const stopped = atEnd("approvals", "Process stops");
  const resumed = atEnd("approvals", "Resume");
  for (const state of [stopped, resumed]) {
    assert.ok(state.things.pending.show && state.things.call.show, state.stage);
    assert.equal(metric(state, "pending"), "1");
  }
  assert.deepEqual(stopped.down, ["worker-a"]);
  // Worker B's run pauses again on the pending decision, as DurableSession.claim raises Paused; only after Kim's
  // decision does the app resume it, and Worker B reads the approval before Tools records the order.
  assert.ok(resumed.things.paused.show && !resumed.things.read.show);
  const readAt = run.findIndex((state) => state.things.readApproved.show);
  assert.ok(run[readAt - 1].things.approved.show && run[readAt - 1].things.paused.show && !run[readAt].things.paused.show);
  assert.match(run[readAt].caption, /resumes the run/);
  // Nothing is recorded until the decision is saved with its call.
  const approvedAt = run.findIndex((state) => state.things.approved.show);
  const orderAt = run.findIndex((state) => state.things.order.show);
  assert.ok(approvedAt > 0 && orderAt > readAt && readAt > approvedAt);
  assert.ok(run.slice(0, orderAt).every((state) => metric(state, "orders") === "0"));
  // Both calls of the batch reach the journal in one step, as DurableSession.begin saves them, before any decision;
  // order 99's decision is saved only once order 41's result is, and the run pauses on it.
  const source = readFileSync(new URL("../agent/ext/long_running/durable.py", import.meta.url), "utf8");
  assert.match(source.slice(source.indexOf("    def begin(")), /^\s+self\._db\.executemany\("INSERT INTO durable_calls/m);
  const savedAt = run.findIndex((state) => state.things.call99.show);
  assert.ok(savedAt > 0 && run[savedAt].things.call.show && !run[savedAt - 1].things.call.show
    && run[savedAt].active.includes("save") && !run[savedAt].things.pending.show);
  const resultAt = run.findIndex((state) => state.things.result41.show);
  const decidedAt = run.findIndex((state) => state.things.pending99.show);
  assert.ok(resultAt > orderAt && decidedAt > resultAt && run.slice(savedAt).every((state) => state.things.call99.show));
  // Kim is asked about order 99 once its decision is saved, and the run pauses only then, as it did for order 41.
  const asked99 = run.findIndex((state) => state.things.asked99.show);
  const paused99 = run.findIndex((state, n) => n > decidedAt && state.things.paused.show);
  assert.ok(asked99 > decidedAt && run[asked99].active.includes("ask") && paused99 > asked99);
  assert.match(run[asked99].caption, /^Kim is asked to review order 99\./);
  const last = run.at(-1);
  assert.ok(last.things.pending99.show && last.things.paused.show && last.things.result41.show);
  assert.deepEqual([metric(last, "pending"), metric(last, "decision")], ["1", "approved ok"]);
});

test("a thing the Loop or Tools holds rests under the part's name, never over it", () => {
  // A part named at its top keeps its first 40px for its name: 8 of padding, the mark and the name, and a gap. A
  // thing is a pill about 24 high, so its center stands at least 12 under that band.
  for (const id of ["durable", "approvals"]) {
    const markup = flowMarkup(id);
    for (const part of ["loop", "tools"]) {
      const [left, top, width, height] = markup.match(new RegExp(`class="flow-part is-top[^"]*" data-part="${part}"\\s*`
        + "style=\"left:(\\d+)px;top:(\\d+)px;width:(\\d+)px;height:(\\d+)px\"")).slice(1).map(Number);
      for (const state of frames(id)) for (const [key, thing] of Object.entries(state.things)) {
        const [x, y] = thing.at;
        const inside = x > left && x < left + width && y > top && y < top + height;
        if (thing.show && inside) assert.ok(y - 12 >= top + 40, `${id} ${state.stage}: ${key} at ${y} covers ${part}'s name`);
      }
    }
  }
});

test("the board publishes a draft only against its own revision and keeps a refused one with its worker", () => {
  const refused = atEnd("coordination", "Old revision");
  assert.deepEqual([metric(refused, "revision"), metric(refused, "bo")], ["1", "running, draft kept warn"]);
  assert.ok(refused.things.intro.show && !refused.things.appendix.show && refused.things.refused.show);
  assert.deepEqual(refused.things.boDraft.at, flowState("coordination", 0, 1).things.boDraft.at, "the draft is back with Bo");
  const done = frames("coordination").at(-1);
  assert.deepEqual([metric(done, "revision"), metric(done, "lea"), metric(done, "bo")], ["2", "completed ok", "completed ok"]);
  assert.ok(done.things.intro.show && done.things.appendix.show && done.things.rev2.show && !done.things.rev1.show);
});

test("an outcome check fails a trial whose answer passed its own check", () => {
  const answered = atEnd("trajectory", "Answer");
  assert.deepEqual([metric(answered, "answer"), metric(answered, "outcome")], ["passed ok", "—"]);
  const last = frames("trajectory").at(-1);
  assert.deepEqual([metric(last, "outcome"), metric(last, "trial")], ["failed bad", "failed bad"]);
});

test("a lesson with resources shows its flow figure in place of a diagram; subagents compare requests to scale", () => {
  // The lessons without resources show their figure where a film would stand.
  for (const id of HOLDERS.filter((id) => lesson(id).resources)) {
    const markup = lessonResourcesMarkup(lesson(id));
    assert.ok(markup.includes(`data-flow="${id}"`) && !markup.includes("data-lesson-diagram"), id);
  }
  // What reaches Context is the Programmatic Tools lesson's figure, not a disclosure under it.
  const program = lessonResourcesMarkup(lesson("program"));
  assert.ok(program.includes('data-lesson-diagram="program"') && !program.includes("resource-replay"));
  // The figure says what a table beside it would: one call at a time against one program, and the page sets no table
  // between it and the code, nor after it: the chapter, under Go deeper, sets the program beside Code Mode, which the
  // figure does not draw.
  assert.ok(!lesson("program").resources.some((block) => block.kind === "comparison"));
  assert.equal(program.split("resource-table").length - 1, 0);
  assert.equal(leadIn("program", "end").split("<table").length - 1, 0);
  // Subagents: the parent's request, alone or with two children, on one scale and with no window, after the figure
  // that plays them, so the reader knows which reader the parent waits for. It is the last resource before the code:
  // Anthropic's research system, set beside this runtime, stands at the lesson's end, after its idea, and names
  // send_agent, as the notes do.
  const subagents = lessonResourcesMarkup(lesson("subagents"));
  assert.ok(subagents.indexOf("data-lesson-diagram") < subagents.indexOf('class="resource-context"'));
  assert.equal(lesson("subagents").resources.at(-1).kind, "context");
  const context = subagents.slice(subagents.indexOf('class="resource-context"'));
  const research = leadIn("subagents", "end");
  assert.ok(research.includes("<table") && research.includes("send_agent") && !leadIn("subagents", "before"));
  assert.ok(lesson("subagents").concepts.some(({ text }) => text.includes("send_agent")));
  assert.equal(context.split('class="sf-bar-row"').length - 1, 4);
  assert.ok(!context.includes("is-over") && context.split("sf-bar is-open").length - 1 === 4);
  const { groups } = lesson("subagents").resources.find((block) => block.kind === "context");
  const sizes = groups.map(({ rows }) => rows.map(([, segments]) => segments.reduce((sum, [, units]) => sum + units, 0)));
  assert.deepEqual(sizes, [[4800], [1730, 1660, 4060]]);
  for (const { rows } of groups) for (const [, segments, note] of rows)
    assert.equal(note, `${segments.reduce((sum, [, units]) => sum + units, 0).toLocaleString("en-US")} tokens`);
});

test("tool search shows what the definitions cost a request, offered all at once, a few, and after a search", async () => {
  // After a search the tool definitions stay as they were; what the search found arrives with the messages.
  const { leadSections } = await import("../book/learn/lead-ins.mjs");
  const bars = leadSections("discovery")[0].figure;
  assert.deepEqual([...bars.matchAll(/class="sf-bar-label">([^<]+)</g)].map((m) => m[1]),
    ["100 tools offered", "A few, and a search", "After a search, 3 found"]);
  // The figure counts the definitions the model has read as it plays: none, the few offered, then the three found.
  const offered = [...new Set(frames("discovery").map((state) => metric(state, "offered")))];
  assert.deepEqual(offered, ["0 of 100", "1 of 100", "4 of 100"]);
  assert.ok(flowMarkup("discovery").includes('data-metric="held"'));
});

test("a metric's box holds every value it takes, so a step that changes it moves nothing", () => {
  const figure = flowMarkup("durable");
  const box = figure.slice(figure.indexOf('data-metric="orders"'), figure.indexOf('data-metric="journal"'));
  assert.deepEqual([...box.matchAll(/<i aria-hidden="true">([^<]+)<\/i>/g)].map((m) => m[1]), ["0", "1", "2"]);
});

// Where a part's name stands and how large a pill is, at the book's sizes: a name is 15px Lab Sans at 600, under
// 7.6px a letter, after its mark's 24px tile and a 6px gap; a pill is one line of 13px Lab Mono, 7.5px a letter, with
// 10px of padding and a 1px border a side, a call's tool icon and gap before it, and 26px tall.
const NAME = { letter: 7.6, mark: 30, line: 18, tile: 24 };
const PILL = { letter: 7.5, edges: 22, icon: 19, height: 26 };
const strip = (markup) => markup.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, "").replace(/&[a-z#0-9]+;/g, "x").trim();
function flowParts(id) {
  const markup = flowMarkup(id).replace(/\s+/g, " ");
  return [...markup.matchAll(/<div class="flow-part([^"]*)" data-part="([^"]*)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px">(.*?)(?=<span class="flow-held"|<\/div>)/g)]
    .map(([, cls, part, x, y, w, h, body]) => ({ cls, part, box: [x, y, w, h].map(Number), marked: body.includes("part-mark"),
      name: partName(body), labelAt: Number(body.match(/^\s*<span style="top:(\d+)px">/)?.[1]) }));
}
// A part's name: its marked name, a pane's heading, the label a lesson's part sets, or the words it starts with.
const partName = (body) => strip(body.match(/<span class="flow-name">([\s\S]*?)<\/span>/)?.[1]
  ?? body.match(/<h3>([\s\S]*?)<\/h3>/)?.[1] ?? body.match(/^\s*<span style="top:\d+px">([\s\S]*?)<\/span>/)?.[1]
  ?? body.split("<")[0]);
// The box a part's name takes: where the lesson's part says, in its corner, at its top, at its left, or at its middle.
function nameBox({ cls, box: [x, y, w, h], marked, name, labelAt }) {
  const width = name.length * NAME.letter + (marked ? NAME.mark : 0), height = marked ? NAME.tile : NAME.line;
  if (/is-focus/.test(cls)) return [x + (w - width) / 2, y + labelAt - height / 2, width, height];
  if (/is-frame|is-record|is-pane/.test(cls)) return [x + 9, y + 7, width, height];
  if (/is-top/.test(cls)) return [x + (w - width) / 2, y + 6, width, height];
  if (/is-side/.test(cls)) return [x + 17, y + (h - height) / 2, width, height];
  return [x + (w - width) / 2, y + (h - height) / 2, width, height];
}
// A pill is a thing of one line, and the box it takes standing at `at`; any other thing has no size here.
function pillBox(body, [x, y]) {
  if (!/^<span class="flow-pill/.test(body.trim())) return null;
  // A secret and its mask take turns in one place, so the pill is as wide as the longer of the two.
  // So do a server's name for a tool and the name MCP Client gives it.
  const secret = body.match(/<span class="flow-secret">([^<]*)<\/span><span class="flow-masked">([^<]*)<\/span>/)
    ?? body.match(/<span class="flow-raw">([^<]*)<\/span><span\s+class="flow-named">([^<]*)<\/span>/);
  const words = secret ? strip(body.replace(secret[0], secret[1].length >= secret[2].length ? secret[1] : secret[2]))
    : strip(body);
  const width = words.length * PILL.letter + PILL.edges + (body.includes("is-call") ? PILL.icon : 0);
  // A row of a tree (`is-tree`) stands from its left edge; any other pill is placed by its center.
  return [body.includes("is-tree") ? x : x - width / 2, y - PILL.height / 2, width, PILL.height];
}
const meets = ([ax, ay, aw, ah], [bx, by, bw, bh]) => ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah;
// A pill's width is told to a few pixels, so one that stands within 3 of its part's edge counts as inside it.
const within = ([ax, ay, aw, ah], [bx, by, bw, bh]) => ax >= bx - 3 && ay >= by - 1 && ax + aw <= bx + bw + 3 && ay + ah <= by + bh + 1;

test("in the figures of who holds state a pill at rest always stands inside a part, never on a line or an outline", () => {
  // A request to review, a decision, a read of the journal, a write and its reply, and a revision the Board hands on:
  // each travels from the part that sends it into the part that takes it, and rests only there.
  const wrong = [];
  for (const id of ["durable", "approvals", "coordination"]) {
    const parts = flowParts(id);
    const bodies = Object.fromEntries([...flowMarkup(id).matchAll(/data-thing="([^"]+)">([\s\S]*?)<\/div>/g)].map((m) => [m[1], m[2]]));
    frames(id).forEach((state, n) => {
      for (const [key, thing] of Object.entries(state.things)) {
        const box = thing.show && pillBox(bodies[key] ?? "", thing.at);
        if (!box) continue;
        const [x, y] = thing.at;
        const holder = parts.filter(({ box: [px, py, pw, ph], part }) => x > px && x < px + pw && y > py && y < py + ph
          && !state.hide.includes(part)).sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3])[0];
        if (!holder) wrong.push(`${id} frame ${n + 1}: ${key} rests in no part`);
        else if (!within(box, holder.box)) wrong.push(`${id} frame ${n + 1}: ${key} crosses ${holder.part}'s outline`);
      }
    });
  }
  assert.deepEqual(wrong, []);
  // What travels between two parts goes along the line it lights: the question along "ask", the decision along
  // "decide", and the revision Bo reads from the report along "read" into the Board.
  const lanes = (id) => Object.fromEntries(flowMarkup(id).replace(/\s+/g, " ")
    .matchAll(/data-edge="([^"]+)"[^>]*d="M(\d+) (\d+)[HV](\d+)"/g).map(([, edge, x, y, end]) => [edge, [x, y, end].map(Number)]));
  const run = frames("approvals"), ask = lanes("approvals");
  const asked = run.find((state) => state.active.includes("ask")), decided = run.find((state) => state.active.includes("decide"));
  assert.equal(asked.things.asked.at[1], ask.ask[1]);
  assert.equal(decided.things.approved.at[1], ask.decide[1]);
  const coordination = frames("coordination"), parts = Object.fromEntries(flowParts("coordination").map((p) => [p.part, p.box]));
  const rests = (state, part) => { const [x, y] = state.things.latest.at, [px, py, pw, ph] = parts[part];
    return state.things.latest.show && x > px && x < px + pw && y > py && y < py + ph; };
  const read = coordination.findIndex((state) => state.active.includes("fetch"));
  assert.equal(coordination[read].things.latest.at[1], lanes("coordination").fetch[1]);
  assert.ok(rests(coordination[read], "board"), "the Board reads the report");
  const answered = coordination.findIndex((state, n) => n > read && state.active.includes("bo-back"));
  assert.ok(rests(coordination[answered], "bo"), "and returns it to Bo");
  // The app starts Bo's new run but hands on no revision: nothing rests in it.
  assert.ok(!coordination.some((state) => rests(state, "app")));
});

test("a pill resting in a part stands inside it and never on the part's name", () => {
  const ids = course.lessons.map((item) => item.id).filter(hasFlow);
  assert.ok(ids.length >= 20, ids.join());
  const wrong = [];
  for (const id of ids) {
    const parts = flowParts(id).filter((part) => !/is-divider|is-bare|is-store|is-filesystem/.test(part.cls) && part.name);
    const bodies = Object.fromEntries([...flowMarkup(id).matchAll(/data-thing="([^"]+)">([\s\S]*?)<\/div>/g)].map((m) => [m[1], m[2]]));
    flowStages(id).forEach((stage, s) => {
      for (let frame = 0; frame < stage.frames; frame++) {
        const state = flowState(id, s, frame);
        for (const [key, thing] of Object.entries(state.things)) {
          const box = thing.show && pillBox(bodies[key] ?? "", thing.at);
          if (!box) continue;
          // The part it rests in is the smallest that holds its middle; one on a line rests in none.
          const [x, y] = thing.at;
          const holder = parts.filter(({ box: [px, py, pw, ph], part }) => x > px && x < px + pw && y > py && y < py + ph
            && !state.hide.includes(part)).sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3])[0];
          if (!holder) continue;
          const where = `${id} · ${stage.name} ${frame + 1} · ${key} in ${holder.part}`;
          if (meets(box, nameBox(holder))) wrong.push(`${where} covers its name`);
          if (!within(box, holder.box)) wrong.push(`${where} leaves it`);
        }
      }
    });
  }
  assert.deepEqual(wrong, []);
});

test("a line's name between two parts stays in the gap between them, held at 11px on a stage shrunk to its card", () => {
  // At 1100 pixels a flow figure's card has 763 pixels for its stage; a line's name is scaled back up to 11px on the
  // screen (LEAST_NAME), so on a shrunk stage it takes more of the stage. A lower-case name in the book's sans is
  // about 0.42em a letter: "instructions" measured 55px at 11px.
  // A name that stands for a point between two parts' outlines keeps clear of each by CLEAR on the screen.
  const ROOM = 763, LETTER = 0.42 * 11, CLEAR = 4;
  const wrong = [];
  let points = 0;
  for (const id of course.lessons.map((item) => item.id).filter(hasFlow)) {
    const figure = flowMarkup(id);
    const zoom = Math.min(1, ROOM / Number(figure.match(/<svg class="flow-lines" width="(\d+)"/)[1]));
    for (const [, edge, x, y, body] of figure.matchAll(
      /<text class="flow-edge-label[^"]*" data-edge-label="([^"]+)"[^>]*\s+x="([\d.]+)" y="([\d.]+)" text-anchor="middle">([\s\S]*?)<\/text>/g)) {
      // A name set on several lines is as wide as its longest.
      const lines = body.split(/<tspan[^>]*>/).map((line) => line.replace(/<[^>]+>/g, "").replace(/&[a-z#0-9]+;/g, "x"));
      const name = lines.reduce((long, line) => line.length > long.length ? line : long, "");
      let gap = null, clear = 0;
      // A line that runs straight across between two parts has the gap between them.
      const run = figure.match(new RegExp(`data-edge="${edge}"\\s+d="M(\\d+) (\\d+)H(\\d+)"`));
      if (run && Math.abs(Number(run[2]) - Number(y)) <= 24) gap = [Number(run[1]), Number(run[3])].sort((a, b) => a - b);
      // A line that is a point, as the transport between two processes is, names the gap between the parts on its
      // left and right, at the height of the name's lines: the point stands over the name, a little above it.
      const point = figure.match(new RegExp(`d="M${x} (\\d+)"`));
      if (point && Number(y) - Number(point[1]) > 0 && Number(y) - Number(point[1]) <= 40) {
        const [top, bottom] = [Number(y) - 13, Number(y) + 18 * (lines.length - 1) + 4];
        const level = flowParts(id).filter(({ cls, box: [, py, , ph] }) => !/is-divider/.test(cls) && py < bottom && py + ph > top);
        const left = level.filter(({ box: [px, , pw] }) => px + pw <= Number(x)).map(({ box: [px, , pw] }) => px + pw);
        const right = level.filter(({ box: [px] }) => px >= Number(x)).map(({ box: [px] }) => px);
        if (left.length && right.length) [gap, clear] = [[Math.max(...left), Math.min(...right)], CLEAR, points++];
      }
      if (!gap) continue;
      const half = (name.length * LETTER + 2 * clear) / zoom / 2;
      const [from, to] = gap;
      if (Number(x) - half < from || Number(x) + half > to) wrong.push(`${id} · ${edge} "${name}" needs ${Math.round(half * 2)} of ${to - from}`);
    }
  }
  assert.deepEqual(wrong, []);
  // MCP's transport is such a point, between the agent's process and the server's.
  assert.ok(points >= 1, points);
  assert.match(flowMarkup("mcp"), /data-edge-label="[^"]*"[^>]*>stdio<tspan x="789" dy="1\.2em">or HTTP<\/tspan><\/text>/);
});
