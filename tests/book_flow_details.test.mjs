import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { SKILLS_HEADING, bm25, flowMarkup, flowStages, flowState, handbookPassages, hasFlow } from "../book/learn/flow.mjs";
import { DAYS, KEYS, endWord, searchAt, timeAxisMarkup } from "../book/learn/time-axis.mjs";

// Every frame of a figure, in order, as the timeline plays them.
const frames = (id) => flowStages(id).flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState(id, s, frame) })));
const shown = (state, ...keys) => keys.map((key) => state.things[key].show);
const first = (run, test) => run.findIndex(test);
const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));

test("every thing a figure shows has been given a place", () => {
  // A thing with no place stands at the stage's corner, half outside the figure.
  for (const { id } of course.lessons.filter((lesson) => hasFlow(lesson.id))) {
    for (const state of frames(id)) {
      for (const [key, thing] of Object.entries(state.things)) {
        assert.ok(!thing.show || thing.at[0] > 0 || thing.at[1] > 0, `${id}, ${state.stage}: ${key}`);
      }
    }
  }
});

test("every Next in a flow figure changes something on screen besides the counter", () => {
  // What a reader sees of a state: the sentence, the parts lit or faded, the lines in use, the metrics, and where and
  // how each shown thing stands. A thing out of sight may move unseen, but not as a frame's only change: Next would
  // then seem lost, as Hooks' "Before a request" once did between the two requests.
  const seen = (state) => JSON.stringify([state.caption, state.gate, state.off, state.hide, state.down, state.active,
    state.tag, state.metrics, Object.entries(state.things).filter(([, thing]) => thing.show)
      .map(([key, thing]) => [key, thing.at, thing.is, thing.set])]);
  for (const { id } of course.lessons.filter((lesson) => hasFlow(lesson.id))) {
    flowStages(id).forEach((stage, s) => {
      for (let frame = 1; frame < stage.frames; frame++)
        assert.notEqual(seen(flowState(id, s, frame)), seen(flowState(id, s, frame - 1)), `${id}, ${stage.name}, frame ${frame + 1}`);
    });
  }
});

test("figures with an overview and detail name the runtime's parts as the home map does", () => {
  for (const id of ["memory", "skills"]) {
    const figure = flowMarkup(id);
    for (const name of ["Model Client", "Loop", "Tools", "Context"]) assert.ok(figure.includes(`${name}</span>`), `${id}: ${name}`);
    assert.ok(figure.includes("has-detail") && figure.includes("flow-timeline"), id);
    // No setting to choose, no code, and no line of the figure names a class, a method or a file of the runtime.
    // A tool's name stands only where the model reads or says it: the skills catalog's heading, whole or with some
    // of its words marked, and a call the model makes, as `Tool call: read_skill(calendar)`.
    const said = figure.replace(/<span class="is-added">([^<]*)<\/span>/g, "$1").replaceAll(SKILLS_HEADING, "")
      .replace(/Tool call: \w+\([^()<]*\)/g, "");
    assert.ok(!/player-setting|Knowledge|SQLite|search_knowledge|read_skill|\.put\(|\.json|\(\)/.test(said), id);
    // Every step says what is happening, in one sentence.
    const captions = frames(id).map((state) => state.caption);
    assert.ok(captions.every((caption) => /^[A-Z].*\.$/.test(caption) && caption.length <= 72), id);
  }
});

test("the retrieval figure cuts a document into passages, scores them in the search and sends the two best", () => {
  const run = frames("retrieval");
  const figure = flowMarkup("retrieval");
  assert.deepEqual(flowStages("retrieval").map((stage) => stage.name), ["Cut and save", "Search", "Answer"]);
  // Four places side by side and nothing else: no overview of the runtime, no line, no arrow. The search has a
  // place of its own, between what is saved and what is sent.
  const places = ["handbook.md", "Knowledge", "Search", "Context"].map((name) => figure.indexOf(`${name}</`));
  assert.ok(places.every((at) => at > 0) && places.every((at, index) => !index || at > places[index - 1]));
  assert.ok(!figure.includes("data-edge") && !figure.includes(">Loop<") && !figure.includes("flow-wire-name"));
  // The document is shown as its lines and never as its words: a passage is named by the file and the lines it
  // came from, and no sentence of the handbook is in the figure but the one the answer quotes. The headings stand
  // in the document and are never cut out.
  assert.deepEqual(handbookPassages.map(({ source }) => source),
    ["handbook.md:3-4", "handbook.md:6", "handbook.md:10-11", "handbook.md:15-16"]);
  for (const { source, text } of handbookPassages.slice(1)) {
    assert.ok(figure.includes(`>${source}<`), source);
    assert.ok(!figure.includes(text.split("\n")[0]), source);
  }
  assert.equal(figure.split('class="flow-para"').length - 1, 4);
  assert.equal(figure.split('class="flow-para is-heading"').length - 1, 3);
  // The document is cut where it stands: every paragraph is there from the first frame and stays, and a passage
  // leaves its paragraph for Memory.
  assert.deepEqual(shown(run[0], "d1", "d2", "d3", "d4"), [true, true, true, true]);
  const cut = first(run, (state) => state.things.d1.is.includes("is-cut"));
  const saved = first(run, (state) => state.things.p1.show);
  assert.ok(cut < saved && run[saved].things.p1.at[0] > 228 && run[saved].things.p1.at[0] < 418);
  for (const n of [1, 2, 3, 4]) assert.deepEqual(run[saved - 1].things[`p${n}`].at, run[saved - 1].things[`d${n}`].at);
  assert.ok(run.at(-1).things.d1.show && !run.at(-1).things.d1.is.includes("is-faint"));
  // All four passages are saved before the question is asked.
  assert.ok(saved < first(run, (state) => state.things.question.show));
  // The search is given the question, then reads the passages out of Memory: its copies start on the saved ones
  // and stand in its own column, and nothing in Memory is marked or scored.
  const asked = first(run, (state) => state.things.query.show);
  const read = first(run, (state) => state.things.s1.show);
  assert.ok(first(run, (state) => state.things.call.show) < asked && asked < read);
  for (const n of [1, 2, 3, 4]) {
    assert.deepEqual(run[read - 1].things[`s${n}`].at, run[saved].things[`p${n}`].at);
    assert.ok(run[read].things[`s${n}`].at[0] > 430 && run[read].things[`s${n}`].at[0] < 698);
  }
  assert.ok(run.every((state) => !/is-matched|is-scored|is-best/.test(state.things.p1.is)));
  // The scores are BM25's, as the runtime computes it, on each passage's name and words.
  const scores = bm25("How many days of paid leave do staff get?",
    handbookPassages.map(({ source, text }) => `${source} ${text}`));
  assert.deepEqual(scores.map((score) => score.toFixed(2)), ["3.52", "2.80", "1.04", "0.65"]);
  for (const score of scores) assert.ok(figure.includes(`<b>${score.toFixed(2)}</b>`));
  // The lesson's table says a search by words finds nothing for a word no passage has.
  assert.deepEqual(bm25("holidays", handbookPassages.map(({ text }) => text)), [0, 0, 0, 0]);
  const matched = first(run, (state) => state.things.s1.is.includes("is-matched"));
  const scored = first(run, (state) => state.things.s1.is.includes("is-scored"));
  const returned = first(run, (state) => state.things.c1.show);
  assert.ok(read < matched && matched < scored && scored < returned);
  assert.deepEqual(["s1", "s2", "s3", "s4"].map((key) => run[returned].things[key].is.includes("is-best")),
    [true, true, false, false]);
  // A copy starts on its passage in the search and lands in Context, inside the tool's result, which appears with
  // it; Memory keeps all four where they were.
  assert.deepEqual(run[returned].things.c1.at, run[returned].things.s1.at);
  assert.ok(run[returned + 1].things.c1.at[0] > 710);
  assert.ok(!run[returned].things.result.show && run[returned + 1].things.result.show);
  assert.ok(figure.includes('class="flow-piece is-result"><span class="player-chip actor-tool">tool</span>'));
  for (const key of ["p1", "p2", "p3", "p4"]) assert.deepEqual(run.at(-1).things[key].at, run[saved].things[key].at, key);
  // The answer comes after the passages, and names the best one.
  assert.ok(returned < first(run, (state) => state.things.answer.show)
    && figure.includes("Full-time staff get 20 days of paid leave a year. (handbook.md:3-4)"));
  // The question's words are marked in the question, and where they stand in a passage's lines.
  assert.ok(figure.includes('<b class="flow-word">paid</b>') && /class="flow-text"><i style="width:\d+px"><b style=/.test(figure));
  assert.equal(run.at(-1).caption, "The other two passages were never sent.");
  assert.ok(run.every((state) => /^[A-Z].*\.$/.test(state.caption) && state.caption.length <= 72));
});

test("the skills figure draws the Sessions lines, as Saved Facts does, with every line's name in lower case", () => {
  const markup = flowMarkup("skills");
  const edge = (id) => markup.match(new RegExp(`data-edge="${id}"\\s+d="([^"]+)"`))?.[1];
  assert.match(edge("keep"), /^M152 153H186V52H220$/);
  assert.match(edge("load"), /^M286 84V140$/);
  assert.match(edge("read"), /^M220 171H152$/);
  assert.ok(!markup.includes('data-edge="remember"') && markup.includes('data-part="session"'));
  const names = [...markup.matchAll(/data-edge-label="[^"]+"[^>]*>([^<]+)</g)].map(([, name]) => name);
  assert.deepEqual([...new Set(names)].sort(),
    ["call", "load", "names", "read", "request", "response", "result", "save", "text", "use"]);
  // What a step adds to Context reaches it through Session.
  const run = frames("skills");
  for (const state of run) for (const id of ["asked", "call", "body", "use"]) {
    if (state.things[id].is === "is-new" || (id === "body" && state.things.body.show))
      assert.ok(state.active.includes("load"), `${state.caption} ${id}`);
  }
});

test("the saved facts figure lists a fact in a conversation that never mentioned it", () => {
  const run = frames("memory");
  const saved = first(run, (state) => state.things.fact.show);
  assert.ok(first(run, (state) => state.caption === "The model calls the remember tool.") < saved,
    "the model's call comes before the save");
  // The call and its result are one batch: saved to Session whole, then loaded into Context together.
  const batch = first(run, (state) => state.things.call.show);
  assert.ok(saved < batch && batch === first(run, (state) => state.things.result.show));
  assert.ok(["keep", "session", "load"].every((id) => run[batch].active.includes(id)));
  // The lines are the Sessions lesson's: the Loop saves to Session, Context loads from it, and the Loop uses
  // Context. No line runs from the Loop to Context, and every line's name is in lower case.
  const markup = flowMarkup("memory");
  const edge = (id) => markup.match(new RegExp(`data-edge="${id}"\\s+d="([^"]+)"`))?.[1];
  assert.match(edge("keep"), /^M152 258H186V86H220$/);
  assert.match(edge("load"), /^M286 118V247$/);
  assert.match(edge("read"), /^M220 278H152$/);
  assert.ok(!markup.includes('data-edge="remember"'));
  const names = [...markup.matchAll(/data-edge-label="[^"]+"[^>]*>([^<]+)</g)].map(([, name]) => name);
  assert.deepEqual([...new Set(names)].sort(), ["call", "facts", "load", "request", "response", "result", "save", "use"]);
  for (const state of run) for (const id of ["said", "asked", "answer"]) {
    if (state.things[id].is === "is-new") assert.ok(state.active.includes("load"), `${state.caption} ${id}`);
  }
  // Each conversation has a panel of its own, named as the context of that conversation, over Memory. The one that
  // is not running is faded, so the change to the second is the whole right side changing, not a label.
  const figure = flowMarkup("memory");
  const panels = ["Context · Conversation 1", "Context · Conversation 2", "Memory</span></div>"].map((name) => figure.indexOf(name));
  assert.ok(panels.every((at) => at > 0) && panels[0] < panels[1]);
  const fresh = first(run, (state) => state.stage === "New conversation");
  assert.deepEqual([run[fresh - 1].off, run[fresh].off], [["detailSecond"], ["detailFirst"]]);
  // The first conversation's messages stay where they were, faded; the second starts from the system prompt
  // alone, below them, and the fact is still in Memory.
  for (const key of ["system", "said", "call", "result"]) {
    assert.ok(run[fresh].things[key].show && run[fresh].things[key].is === "is-faint", key);
    assert.deepEqual(run[fresh].things[key].at, run[fresh - 1].things[key].at, key);
  }
  assert.deepEqual(shown(run[fresh - 1], "system2", "notStarted"), [false, true]);
  assert.deepEqual(shown(run[fresh], "system2", "notStarted", "asked", "fact"), [true, false, false, true]);
  assert.ok(run[fresh].things.system2.at[1] > run[fresh].things.result.at[1]);
  // The overview is the smaller side: every part of it stands left of the panels, which take most of the width.
  assert.ok(/data-part="detailFirst"[^>]*left:400px;top:20px;width:620px/.test(figure.replace(/\s+/g, " ")));
  // The fact is listed once, as the second conversation starts: right after its system prompt, before the user
  // has asked anything, and the question then stands under it.
  const listed = first(run, (state) => state.things.listed.show);
  const asked = first(run, (state) => state.things.asked.show);
  assert.ok(fresh < listed && listed < asked && run[listed].stage === "New conversation");
  const [system, fact, question] = ["system2", "listed", "asked"].map((key) => run[asked].things[key].at[1]);
  assert.ok(system < fact && fact < question);
  assert.ok(run.every((state) => !/every request|Before the request/.test(state.caption)));
  assert.ok(listed < first(run, (state) => state.things.answer.show));
});

test("the updates figure finds the newest save of a key or nothing, never an older one", () => {
  const figure = timeAxisMarkup();
  assert.ok(figure.includes("What a Search Finds, Day by Day") && !/SQLite|Knowledge|revision|r\d\b|\(\)/.test(figure));
  const found = (key) => DAYS.map((_, day) => searchAt(key, day).text);
  // Replaced on Wednesday: the search turns to the newer save that day. Expired on Friday: it finds nothing,
  // and the save it replaced does not come back.
  assert.deepEqual(found("language"), ["Use Python examples.", "Use Python examples.", "Use Rust examples.",
    "Use Rust examples.", null, null, null]);
  assert.ok(searchAt("language", 4).why.includes("does not come back"));
  // Nothing before the first save; replaced on Thursday; and once the key is deleted on Saturday, nothing: the
  // newest save is the delete, as the page says a delete is a new save, and the saves before it do not come back.
  assert.deepEqual(found("deadline"), [null, "Report due Friday.", "Report due Friday.", "Report due Monday.",
    "Report due Monday.", null, null]);
  assert.equal(searchAt("deadline", 5).why,
    "The newest save is a delete, which hides the key. The saves before it do not come back.");
  // Every save is drawn from the day it is made to the day something ends it, with how it ended.
  for (const { saves } of KEYS) for (const save of saves) {
    assert.ok(save.ends > save.day && figure.includes(`grid-column:${save.day + 2} / ${save.ends + 2}`));
    assert.ok(["replaced", "expired", "deleted"].includes(save.how));
  }
  // The end word stands in the last day a save holds: an expiry or a delete names its own day, so "expired" in
  // Thursday's column does not read as Thursday's; a replaced save ends where the next save's bar begins.
  assert.deepEqual(KEYS.flatMap(({ saves }) => saves.map(endWord)), ["replaced", "expired Fri", "replaced", "deleted Sat"]);
  for (const { saves } of KEYS) for (const [index, save] of saves.entries())
    if (save.how === "replaced") assert.equal(saves[index + 1].day, save.ends);
  assert.ok(figure.includes("<small>expired Fri</small>") && figure.includes("<small>deleted Sat</small>"));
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

test("in the skills figure the user's message stands a row's gap under the listed system prompt, ruled in the gap", () => {
  // The listed prompt is six lines of 18px (its heading takes two), with 8.25px over them and 3.75px under, so its
  // chip and first line stand just where the one-line prompt's do as it takes that row's place, and that line never
  // shows twice; a row is 34px high, and the rows of Context stand 40 apart, so 6 apart at their edges.
  const css = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");
  assert.match(css, /\.flow-line\.is-block \{\s*height: auto; align-items: start; padding-block: 4px; line-height: 18px;/);
  assert.match(css, /\.flow\[data-flow="skills"\] \.flow-line\.is-block \{ padding-block: 8\.25px 3\.75px; \}/);
  assert.match(css, /\.flow\[data-flow="skills"\] \.flow-line\.is-block \.player-chip \{ margin-top: -2\.25px; \}/);
  const BLOCK = 6 * 18 + 8.25 + 3.75, ROW = 34, PITCH = 40;
  const run = frames("skills");
  const last = run.at(-1).things, y = (key) => last[key].at[1];
  assert.equal(y("asked") - ROW / 2 - (y("listed") + BLOCK / 2), PITCH - ROW);
  assert.deepEqual(["call", "loaded", "use"].map((key) => y(key) - y("asked")), [PITCH, 2 * PITCH, 3 * PITCH]);
  // The text a read returns comes to stand where the loaded instructions then show.
  assert.deepEqual(run.find((state) => state.things.body.show && state.things.body.at[1] < 400).things.body.at, last.loaded.at);
  // A rule stands halfway between a row's lower edge and the next one's upper edge, so the block keeps a row's gap to
  // its rule as a row of one line does.
  const source = readFileSync(new URL("../book/learn/flow.mjs", import.meta.url), "utf8");
  assert.match(source, /half: Math\.max\(row\?\.half \?\? 0, messageNodes\.get\(key\)\.offsetHeight \/ 2\)/);
  assert.match(source, /rule\.style\.top = `\$\{\(rows\[index\]\.y \+ rows\[index\]\.half \+ row\.y - row\.half\) \/ 2 - y\}px`;/);
});

test("the tool search figure offers the same tools throughout and calls what a search found through call_tool", () => {
  const run = frames("discovery");
  const offered = (state) => Object.entries(state.things).filter(([key, thing]) =>
    thing.show && (["finder", "caller"].includes(key) || key.endsWith("_offered")) && thing.at[0] > 520)
    .map(([key]) => key).sort();
  const search = first(run, (state) => state.things.search.show);
  const found = first(run, (state) => state.things.found.show);
  const use = first(run, (state) => state.things.use.show);
  // The request offers the few tools most tasks need, the search tool and call_tool, and names the groups.
  const list = ["caller", "finder", "run_command_offered"];
  assert.deepEqual(offered(run[search]), list);
  assert.ok(run[search].things.groups.show);
  assert.ok(search < found && found < use);
  // What the search found is never offered: the list stays the same, and the model calls it through call_tool.
  assert.deepEqual(offered(run[found]), list);
  assert.deepEqual(offered(run[use]), list);
  assert.ok(run.at(-1).things.ran.show && run[use].caption.includes("call_tool"));
  // Every held tool stays where it was: offering one copies it, and the rest were never sent.
  for (const key of ["calendar_cancel", "run_command", "travel_change"]) {
    assert.deepEqual(run.at(-1).things[key].at, run[0].things[key].at, key);
  }
  assert.equal(run.at(-1).caption, "The model read 4 of the 100 definitions, run_command and the three found; 96 were never sent.");
  // The figure ends in the rows of its lists, so a line stands over the step's sentence.
  assert.ok(flowMarkup("discovery").includes('class="flow-foot is-ruled"'));
});

test("a line's name stands clear of anything resting on the line: above it, or below the lower line of a pair", () => {
  const markup = flowMarkup("coordination");
  const names = Object.fromEntries([...markup.matchAll(
    /class="flow-wire-name( is-below)?" data-wire="([^"]+)"[^>]*style="left:[\d.]+px;top:([\d.]+)px">/g)]
    .map(([, below, wire, top]) => [wire, { below: Boolean(below), top: Number(top) }]));
  // Lea's call line (y 72) is the upper of its pair; the line back (y 104) is unnamed. Bo's result (y 250) is the
  // lower of a pair, so its name stands under it. A pill is about 27px high, so 15px clears half of it.
  assert.deepEqual(names["lea-submit"], { below: false, top: 72 - 15 });
  assert.deepEqual(names["bo-submit"], { below: false, top: 218 - 15 });
  assert.deepEqual(names["bo-back"], { below: true, top: 250 + 15 });
});

test("a store is drawn as a cylinder filled whole: its lid is a line of its own, never part of the filled body", () => {
  // In one path the lid's arc would close on itself and cancel the body's fill under it, leaving half the top unfilled.
  const svgs = [flowMarkup("sessions"), readFileSync(new URL("../book/learn/session-layouts.mjs", import.meta.url), "utf8")]
    .flatMap((text) => [...text.matchAll(/<svg class="(?:flow-store-shape|session-record-cylinder)"[\s\S]*?<\/svg>/g)].map((m) => m[0]));
  assert.ok(svgs.length >= 2);
  for (const svg of svgs) {
    const paths = [...svg.matchAll(/<path\s+d="([^"]+)"([^>]*)>/g)];
    assert.equal(paths.length, 2, svg);
    assert.ok(/Z$/.test(paths[0][1].trim()) && (paths[0][1].match(/M/g) || []).length === 1, paths[0][1]);
    assert.match(paths[1][2], /fill:none/);
  }
});
