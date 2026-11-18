import assert from "node:assert/strict";
import test from "node:test";

import { bm25, flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { DAYS, KEYS, searchAt, timeAxisMarkup } from "../book/learn/time-axis.mjs";

// Every frame of a figure, in order, as the timeline plays them.
const frames = (id) => flowStages(id).flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState(id, s, frame) })));
const shown = (state, ...keys) => keys.map((key) => state.things[key].show);
const first = (run, test) => run.findIndex(test);

test("figures with an overview and detail name the runtime's parts as the home map does", () => {
  for (const id of ["memory", "skills"]) {
    const figure = flowMarkup(id);
    for (const name of ["Model Client", "Loop", "Tools", "Context"]) assert.ok(figure.includes(`${name}</span>`), `${id}: ${name}`);
    assert.ok(figure.includes("has-detail") && figure.includes("flow-timeline"), id);
    // No setting to choose, no code, and no line of the figure names a class, a method or a file of the runtime.
    assert.ok(!/player-setting|Knowledge|SQLite|search_knowledge|read_skill|\.put\(|\.json|\(\)/.test(figure), id);
    // Every step says what is happening, in one sentence.
    const captions = frames(id).map((state) => state.caption);
    assert.ok(captions.every((caption) => /^[A-Z].*\.$/.test(caption) && caption.length <= 72), id);
  }
});

test("the retrieval figure cuts a document into passages, scores them by BM25 and sends the two best", () => {
  const run = frames("retrieval");
  const figure = flowMarkup("retrieval");
  assert.deepEqual(flowStages("retrieval").map((stage) => stage.name), ["Cut and save", "Search", "Answer"]);
  // Three places side by side and nothing else: no overview of the runtime, no line, no arrow.
  for (const name of ["handbook.md", "Memory", "Context"]) assert.ok(figure.includes(name), name);
  assert.ok(!figure.includes("data-edge") && !figure.includes(">Loop<") && !figure.includes("flow-wire-name"));
  // The document is cut where it stands: every paragraph is there from the first frame, and a passage appears
  // on its paragraph before it moves to Memory.
  assert.deepEqual(shown(run[0], "d1", "d2", "d3", "d4"), [true, true, true, true]);
  const cut = first(run, (state) => state.things.d1.is.includes("is-cut"));
  const made = first(run, (state) => state.things.p1.show);
  const saved = first(run, (state) => state.things.p1.show && state.things.p1.at[0] > 326);
  assert.ok(cut < made && made < saved);
  for (const n of [1, 2, 3, 4]) assert.deepEqual(run[made].things[`p${n}`].at, run[made].things[`d${n}`].at);
  assert.ok(run.at(-1).things.d1.show, "the document is still there after it is cut");
  // All four passages are saved before the question is asked.
  assert.ok(saved < first(run, (state) => state.things.question.show));
  // The scores are BM25's, as the runtime computes it, and the two highest are the passages that are copied.
  const scores = bm25("How many days of paid leave do staff get?", ["Full-time staff get 20 days of paid leave.",
    "Part-time staff get leave by their hours.", "Receipts are due within 30 days.", "Staff may work remotely two days a week."]);
  assert.deepEqual(scores.map((score) => score.toFixed(1)), ["4.2", "1.7", "0.4", "0.7"]);
  for (const score of scores) assert.ok(figure.includes(`<b>${score.toFixed(1)}</b>`));
  const scored = first(run, (state) => state.things.p1.is.includes("is-scored"));
  const returned = first(run, (state) => state.things.c1.show);
  assert.ok(first(run, (state) => state.things.call.show) < scored && scored < returned);
  assert.deepEqual(["p1", "p2", "p3", "p4"].map((key) => run[returned].things[key].is.includes("is-best")),
    [true, true, false, false]);
  // A copy starts on its passage in Memory and lands in Context; the passage itself stays.
  assert.deepEqual(run[returned].things.c1.at, run[returned].things.p1.at);
  assert.ok(run[returned + 1].things.c1.at[0] > 692);
  for (const key of ["p1", "p2", "p3", "p4"]) assert.deepEqual(run.at(-1).things[key].at, run[saved].things[key].at, key);
  // The answer comes after the passages, and names the lines of the best one.
  assert.ok(returned < first(run, (state) => state.things.answer.show) && figure.includes("20 days a year (lines 3-4)."));
  // The words the question shares with a passage are marked in both.
  assert.ok(figure.includes('<b class="flow-word">paid</b>') && !figure.includes('<b class="flow-word">Receipts</b>'));
  assert.equal(run.at(-1).caption, "The other two passages were never sent.");
});

test("the saved facts figure lists a fact in a conversation that never mentioned it", () => {
  const run = frames("memory");
  const saved = first(run, (state) => state.things.fact.show);
  assert.ok(first(run, (state) => state.things.call.show) < saved, "the model's call comes before the save");
  // A new conversation starts without the first one's messages; the fact is still in memory.
  const fresh = first(run, (state) => state.stage === "New conversation");
  assert.deepEqual(shown(run[fresh], "said", "call", "result", "fact"), [false, false, false, true]);
  assert.deepEqual([shown(run[fresh - 1], "first", "second"), shown(run[fresh], "first", "second")],
    [[true, false], [false, true]], "Context says which conversation it holds");
  // The fact is listed right after the system prompt, above the question, before the request is sent.
  const listed = first(run, (state) => state.things.listed.show);
  const [system, fact, question] = ["system", "listed", "asked"].map((key) => run[listed].things[key].at[1]);
  assert.ok(system < fact && fact < question);
  assert.ok(listed < first(run, (state) => state.things.answer.show));
});

test("the updates figure finds the newest save of a key or nothing, never an older one", () => {
  const figure = timeAxisMarkup();
  assert.ok(figure.includes("What a Search Finds, Day by Day") && !/SQLite|Knowledge|revision|r\d\b|\(\)/.test(figure));
  const found = (key) => DAYS.map((_, day) => searchAt(key, day).text);
  // Replaced on Wednesday: the search turns to the newer save that day. Expired on Saturday: it finds nothing,
  // and the save it replaced does not come back.
  assert.deepEqual(found("language"), ["Use Python examples.", "Use Python examples.", "Use Rust examples.",
    "Use Rust examples.", "Use Rust examples.", null, null]);
  assert.ok(searchAt("language", 5).why.includes("does not come back"));
  // Nothing before the first save, and nothing once the key is deleted.
  assert.deepEqual(found("deadline"), [null, "The report is due Friday.", "The report is due Friday.",
    "The report is due Friday.", null, null, null]);
  // Every save is drawn from the day it is made to the day something ends it, with how it ended.
  for (const { saves } of KEYS) for (const save of saves) {
    assert.ok(save.ends > save.day && figure.includes(`grid-column:${save.day + 2} / ${save.ends + 2}`));
    assert.ok(["replaced", "expired", "deleted"].includes(save.how));
  }
});

test("the skills figure lists every skill in one line and reads one skill's text when asked", () => {
  const run = frames("skills");
  const listed = first(run, (state) => state.things.listed.show);
  const asked = first(run, (state) => state.things.asked.show);
  const call = first(run, (state) => state.things.call.show);
  const loaded = first(run, (state) => state.things.loaded.show);
  // The list is in the context before the user asks; the full text enters only after the model's call.
  assert.ok(listed < asked && asked < call && call < loaded);
  assert.ok(run.slice(0, call).every((state) => !state.things.body.show && !state.things.loaded.show));
  // The skills that were not asked for stay on disk.
  for (const key of ["expenses", "travel"]) assert.deepEqual(run.at(-1).things[key].at, run[0].things[key].at, key);
  assert.equal(run.at(-1).caption, "The other two skills were never read.");
});

test("the tool search figure offers the search tool alone until a search finds three more", () => {
  const run = frames("discovery");
  const offered = (state) => Object.entries(state.things).filter(([key, thing]) =>
    thing.show && (key === "finder" || key.endsWith("_offered")) && thing.at[0] > 520).map(([key]) => key);
  const search = first(run, (state) => state.things.search.show);
  const found = first(run, (state) => state.things.found.show);
  const use = first(run, (state) => state.things.use.show);
  // Before the search the request offers one tool, and the model can only search.
  assert.deepEqual(offered(run[search]), ["finder"]);
  assert.ok(search < found && found < use);
  // The three tools the search found are offered only after its result, and the search tool stays.
  assert.deepEqual(offered(run[found]), ["finder"]);
  assert.deepEqual(offered(run[use]).sort(), ["calendar_cancel_offered", "calendar_create_offered", "calendar_search_offered",
    "finder"]);
  // Every held tool stays where it was: offering one copies it, and the rest were never sent.
  for (const key of ["calendar_cancel", "mail_send", "travel_change"]) {
    assert.deepEqual(run.at(-1).things[key].at, run[0].things[key].at, key);
  }
  assert.equal(run.at(-1).caption, "The other 97 tools were never sent.");
});
