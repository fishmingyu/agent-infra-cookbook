import assert from "node:assert/strict";
import test from "node:test";

import { flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { DAYS, KEYS, searchAt, timeAxisMarkup } from "../book/learn/time-axis.mjs";

// Every frame of a figure, in order, as the timeline plays them.
const frames = (id) => flowStages(id).flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState(id, s, frame) })));
const shown = (state, ...keys) => keys.map((key) => state.things[key].show);
const first = (run, test) => run.findIndex(test);

test("figures with an overview and detail name the runtime's parts as the home map does", () => {
  for (const id of ["retrieval", "memory", "skills"]) {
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

test("the retrieval figure sends two of four passages, and the other two never leave memory", () => {
  const run = frames("retrieval");
  assert.deepEqual(flowStages("retrieval").map((stage) => stage.name), ["Save passages", "Search", "Answer"]);
  // The handbook arrives as one text and is cut where it stands: the text goes as the passages appear.
  const whole = first(run, (state) => state.things.whole.show);
  assert.ok(whole >= 0 && !run[whole].things.p1.show && run[whole + 1].things.p1.show && !run[whole + 1].things.whole.show);
  // All four passages are saved before the question is asked.
  const saved = first(run, (state) => shown(state, "p1", "p2", "p3", "p4").every(Boolean));
  assert.ok(saved >= 0 && saved < first(run, (state) => state.things.user.show));
  // The search follows the model's call; its two passages travel to the context and become one tool result.
  const called = first(run, (state) => state.things.call.show);
  const travelled = first(run, (state) => state.things.c1.show);
  const result = first(run, (state) => state.things.result.show);
  assert.ok(called < travelled && travelled < result && result < first(run, (state) => state.things.answer.show));
  assert.deepEqual(run[result - 1].things.c1.at, run[result].things.result.at);
  assert.deepEqual(shown(run[result], "c1", "c2"), [false, false]);
  // The passages that did not match stay where they were saved, to the end.
  for (const key of ["p3", "p4"]) assert.deepEqual(run.at(-1).things[key].at, run[saved].things[key].at, key);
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
