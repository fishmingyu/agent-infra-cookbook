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

test("the retrieval figure saves the passages, marks the question's words in their lines, sends the two best", () => {
  const run = frames("retrieval");
  const figure = flowMarkup("retrieval");
  assert.deepEqual(flowStages("retrieval").map((stage) => stage.name), ["Cut and save", "Search", "Answer"]);
  // Skills' overview, with Knowledge under Context and the file it is filled from under Knowledge; the panels
  // magnify Knowledge and Context.
  for (const name of ["Model Client", "Loop", "Tools", "Context", "Knowledge", "handbook.md", "Passages in Knowledge"])
    assert.ok(figure.includes(`${name}</`), name);
  for (const part of ["has-detail", 'data-part="detailMemory"', 'data-part="detailContext"'])
    assert.ok(figure.includes(part), part);
  // A passage is named by the file and the lines it came from, and shows those lines whole: the headings stand in
  // the file and are never saved.
  assert.deepEqual(handbookPassages.map(({ source }) => source),
    ["handbook.md:3-4", "handbook.md:6", "handbook.md:10-11", "handbook.md:15-16"]);
  const text = (key) => {
    const at = figure.indexOf(">", figure.indexOf(`data-thing="${key}"`)) + 1;
    return figure.slice(at, figure.indexOf('<div class="flow-thing"', at)).replace(/<[^>]+>/g, "")
      .replace(/&quot;/g, '"');
  };
  handbookPassages.forEach(({ source, text: lines }, index) => {
    assert.equal(text(`p${index + 1}`), `${source}${lines.split("\n").join("")}`, source);
  });
  assert.ok(!figure.includes("# Leave"));
  // All four are saved before the question is asked, and stay in Knowledge to the end.
  const saved = first(run, (state) => state.things.p1.show);
  assert.ok(saved < first(run, (state) => state.things.user.show));
  assert.ok(run.slice(saved).every((state) => shown(state, "p1", "p2", "p3", "p4").every(Boolean)));
  // The search reads each passage for the question's words, marked where they stand in its lines: the passage with
  // lines 3-4 holds six of them, more than any other.
  const QUESTION = "How many days of paid leave do staff get?";
  const asked = new Set(QUESTION.toLowerCase().match(/\w+/g));
  const words = (key) => {
    const at = figure.indexOf(`data-thing="${key}"`);
    const row = figure.slice(at, figure.indexOf('<div class="flow-thing"', at + 1));
    return [...row.matchAll(/<b class="flow-word">([^<]+)<\/b>/g)].map(([, word]) => word.toLowerCase());
  };
  assert.deepEqual(["p1", "p2", "p3", "p4"].map((key) => new Set(words(key)).size), [6, 4, 2, 2]);
  assert.ok(["p1", "p2", "p3", "p4"].every((key) => words(key).every((word) => asked.has(word))));
  const matched = first(run, (state) => state.things.p1.is.includes("is-matched"));
  assert.ok(first(run, (state) => state.things.call.show) < matched);
  assert.ok(run[matched].caption.includes("words"));
  // The scores are BM25's, as the runtime computes it, on each passage's name and words, each beside its passage,
  // and they show only once the search has read them.
  const scores = bm25(QUESTION, handbookPassages.map(({ source, text: lines }) => `${source} ${lines}`));
  assert.deepEqual(scores.map((score) => score.toFixed(2)), ["3.52", "2.80", "1.04", "0.65"]);
  scores.forEach((score, index) => assert.equal(text(`s${index + 1}`), score.toFixed(2)));
  const scored = first(run, (state) => state.things.s1.show);
  assert.ok(matched < scored && run[scored].about.includes("p1"));
  for (const index of [0, 1, 2, 3]) {
    const [score, passage] = [run[scored].things[`s${index + 1}`], run[scored].things[`p${index + 1}`]];
    assert.equal(score.at[1], passage.at[1]);
  }
  // The lesson's table says a search by words finds nothing for a word no passage has.
  assert.deepEqual(bm25("holidays", handbookPassages.map(({ text: lines }) => lines)), [0, 0, 0, 0]);
  // The two best come back as one tool message, in Context, then go to the model with the rest of the request, and
  // the answer names the best; the other two are never sent.
  const returned = first(run, (state) => state.things.found.show);
  assert.ok(scored < returned && run[returned].things.found.is === "is-new");
  assert.ok(text("found").includes('"key": "handbook.md:3-4"') && text("found").includes('"key": "handbook.md:6"'));
  assert.ok(!text("found").includes("handbook.md:10-11") && !text("found").includes("handbook.md:15-16"));
  const second = first(run, (state) => state.metrics.request?.[0] === "2");
  assert.ok(second > returned && run[second].metrics.sent[0] === "4");
  assert.ok(returned < first(run, (state) => state.things.answer.show)
    && figure.includes("Full-time staff get 20 days of paid leave a year. (handbook.md:3-4)"));
  const end = run.at(-1);
  assert.equal(end.caption, "The other two passages were never sent.");
  assert.deepEqual(["p3", "p4", "s3", "s4"].map((key) => end.things[key].is), Array(4).fill("is-faint"));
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
  // A pill is about 27px high, so 15px clears half of it. In Tracing the worker's save line (y 222) is the upper of
  // its pair, so its name stands over it; the read line under it (y 252) is the lower, so its name stands under it.
  const names = (id) => {
    const markup = flowMarkup(id);
    return [...markup.matchAll(/class="flow-wire-name( is-below)?" data-wire="([^"]+)"[^>]*style="left:[\d.]+px;top:([\d.]+)px">/g)]
      .map(([, below, wire, top]) => ({ wire, below: Boolean(below), top: Number(top),
        line: Number(markup.match(new RegExp(`data-edge="${wire}"\\s+d="M[\\d.]+ ([\\d.]+)H`))[1]) }));
  };
  for (const id of ["hooks", "tracing", "budget"]) {
    for (const { wire, below, top, line } of names(id)) assert.equal(top, line + (below ? 15 : -15), `${id} ${wire}`);
  }
  const tracing = Object.fromEntries(names("tracing").map((name) => [name.wire, name]));
  assert.deepEqual([tracing["w-save"].below, tracing["w-read"].below], [false, true]);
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
