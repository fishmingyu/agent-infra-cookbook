import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { SKILLS_HEADING, WEEK, WEEK_ROWS, bm25, flowMarkup, flowStages, flowState, foundOn, handbookPassages, hasFlow }
  from "../book/learn/flow.mjs";
import { plain as plainText } from "../book/learn/text.mjs";
import { captionFits } from "./captions.mjs";

// Every frame of a figure, in order, as the timeline plays them.
const frames = (id) => flowStages(id).flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState(id, s, frame) })));
const shown = (state, ...keys) => keys.map((key) => state.things[key].show);
const first = (run, test) => run.findIndex(test);
// A part's box on a figure's stage, [left, top, width, height], as its markup places it.
const boxOf = (id, part) => flowMarkup(id).match(new RegExp(`data-part="${part}"[^>]*?style="left:(\\d+)px;`
  + "top:(\\d+)px;width:(\\d+)px;height:(\\d+)px")).slice(1).map(Number);
const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const css = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");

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
  for (const id of ["memory", "memory-flush", "skills"]) {
    const figure = flowMarkup(id);
    for (const name of ["Model Client", "Loop", "Tools", "Context"]) assert.ok(figure.includes(`${name}</span>`), `${id}: ${name}`);
    assert.ok(figure.includes("has-detail") && figure.includes("flow-timeline"), id);
    // No setting to choose, no code, and no line of the figure names a class, a method or a file of the runtime.
    // A tool's name stands only where the model reads or says it: the skills catalog's heading, whole or with some
    // of its words marked, and a call the model makes, as `Tool call: read_skill(calendar)` or as the pill that waits
    // in the Loop; and in the sentence that says which tool that is.
    const said = figure.replace(/<span class="is-added">([^<]*)<\/span>/g, "$1").replaceAll(SKILLS_HEADING, "")
      .replace(/Tool call: \w+\([^()<]*\)/g, "").replace(/data-tool="\w+"><svg[\s\S]*?<\/svg>\w+</g, "<")
      .replace(/<code>\w+<\/code>/g, "");
    assert.ok(!/player-setting|Knowledge|SQLite|search_knowledge|read_skill|\.put\(|\.json|\(\)/.test(said), id);
    // Every step says what is happening, in one sentence.
    const captions = frames(id).map((state) => state.caption);
    assert.ok(captions.every(captionFits), id);
  }
});

test("the retrieval figure saves the passages, marks the question's words in their lines, sends the two best", () => {
  const run = frames("retrieval");
  const figure = flowMarkup("retrieval");
  assert.deepEqual(flowStages("retrieval").map((stage) => stage.name), ["Cut and save", "Search", "Answer"]);
  // Skills' overview, with Knowledge under Context and the file it is filled from under Knowledge; the panels
  // magnify Knowledge and Context. Knowledge's holds the pieces before they are saved too, so it is named for the file.
  for (const name of ["Model Client", "Loop", "Tools", "Context", "Knowledge", "handbook.md", "Passages of handbook.md"])
    assert.ok(figure.includes(`${name}</`), name);
  for (const part of ["has-detail", 'data-part="detailMemory"', 'data-part="detailContext"'])
    assert.ok(figure.includes(part), part);
  // A passage is named by the file and the lines it came from, and shows those lines whole: the headings stand in
  // the file and are never saved.
  assert.deepEqual(handbookPassages.map(({ source }) => source),
    ["handbook.md:3-4", "handbook.md:6", "handbook.md:10-11", "handbook.md:15-16"]);
  const row = (key) => {
    const at = figure.indexOf(">", figure.indexOf(`data-thing="${key}"`)) + 1;
    return figure.slice(at, figure.indexOf('<div class="flow-thing"', at));
  };
  const plain = (html) => html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"');
  const text = (key) => plain(row(key));
  const faces = (key) => row(key).split('<span class="flow-face">').slice(1).map(plain);
  // Before the cut, the panel holds handbook.md as the file has it, dashed, each piece by its lines: a passage's
  // first face, its piece, shown while it is dashed, and each heading a row of its own. Saved, a passage shows its
  // second face, its name (tools-walkthrough.css).
  handbookPassages.forEach(({ source, text: lines }, index) => {
    const whole = lines.split("\n").join("");
    assert.deepEqual(faces(`p${index + 1}`), [`${source.split(":")[1]}${whole}`, `${source}${whole}`], source);
  });
  assert.deepEqual(["h1", "h2", "h3"].map(text), ["1# Leave", "8# Expenses", "13# Remote work"]);
  assert.ok(["p1", "p2", "p3", "p4"].every((key) => !text(key).includes("#")));
  const [opening, cut, stored] = run;
  assert.ok(["h1", "h2", "h3", "p1", "p2", "p3", "p4"].every((key) => opening.things[key].show
    && opening.things[key].is.endsWith("is-pending")));
  assert.match(css, /\.flow\[data-flow="retrieval"\]\n {2}:is\(\.is-pending > \.flow-face:nth-child\(1\), \.flow-thing:not\(\.is-pending\) > \.flow-face:nth-child\(2\)\) \{\n {2}display: block;/);
  const down = (state, keys) => [...keys].sort((a, b) => state.things[a].at[1] - state.things[b].at[1]);
  assert.deepEqual(down(opening, ["h1", "h2", "h3", "p1", "p2", "p3", "p4"]), ["h1", "p1", "p2", "h2", "p3", "h3", "p4"]);
  assert.ok(["h1", "h2", "h3"].every((key) => !cut.things[key].show) && cut.things.p1.is.endsWith("is-pending"));
  assert.ok(["p1", "p2", "p3", "p4"].every((key) => stored.things[key].is === "is-new"
    && String(stored.things[key].at) === String(opening.things[key].at)) && stored.active.includes("save"));
  // All four are saved before the question is asked, and stay in Knowledge to the end.
  const saved = first(run, (state) => state.things.p1.show && state.things.p1.is !== "is-pending");
  assert.ok(saved < first(run, (state) => state.things.user.show));
  assert.ok(run.slice(saved).every((state) => shown(state, "p1", "p2", "p3", "p4").every(Boolean)));
  // Context offers the request its one tool, in a row of its own over the system prompt, lit as request 1 goes.
  assert.equal(text("offered"), "toolssearch_knowledge");
  assert.ok(run.every((state) => state.things.offered.show && state.things.offered.at[1] < state.things.system.at[1]));
  const offers = run.filter((state) => state.active.includes("offered"));
  assert.ok(offers.length === 1 && offers[0].things.count.show && offers[0].things.count.is === "face-0");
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
  // The model's call comes before the search: it waits in the Loop, under its name at the Loop's top, and goes on
  // into Tools as the search runs; Context holds none of it until the Loop adds it with its result, as one batch. On
  // one line search_knowledge is wider than the Loop, so its pill holds it in two, and the Loop is 88 tall (R12 UI:
  // it waited on the lines under the Loop, and slid over the Loop's name and the response's on its way there).
  const called = first(run, (state) => state.things.held.show);
  assert.ok(called < matched && !run[called].active.includes("detailContext") && !run[called].things.call.show);
  const [lx, ly, lw, lh] = boxOf("retrieval", "loop"), [tx, ty, tw, th] = boxOf("retrieval", "tools");
  const [wx, wy] = run[called].things.held.at;
  assert.ok(wx > lx && wx < lx + lw && wy - 23 >= ly + 34 && wy + 23 <= ly + lh && lh === 88, `${wx} ${wy}`);
  assert.deepEqual(run[called - 1].things.held.at, run[called].things.held.at);
  assert.match(figure, /data-thing="held"><span class="flow-pill is-call" data-tool="search_knowledge">.*<span class="flow-pill-lines"><span>search_<\/span><span>knowledge<\/span><\/span>/);
  const [rx, ry] = run[matched].things.held.at;
  assert.ok(!run[matched].things.held.show && rx > tx && rx < tx + tw && ry > ty && ry < ty + th);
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
  // the answer names the best; the other two are never sent. The result rests where the call waited, in the Loop
  // under its name (R12 UI: it rested on the result's line under the Loop), and starts there: Tools stands under the
  // Loop, so a result that rose out of it would cross Tools' name.
  const back = first(run, (state) => state.things.back.show);
  assert.ok(scored < back && !run[back].things.found.show);
  assert.deepEqual([run[back - 1].things.back.at, run[back].things.back.at], [run[called].things.held.at,
    run[called].things.held.at]);
  assert.match(flowMarkup("retrieval"), /class="flow-part is-top[^"]*" data-part="loop"/);
  const returned = first(run, (state) => state.things.found.show);
  assert.ok(returned === back + 1 && run[returned].things.found.is === "is-new" && !run[returned].things.back.show);
  assert.ok(run[returned].things.call.show && run[returned].things.call.is === "is-new");
  assert.equal(run[returned].caption, "The call and its result go into Context together, as one batch.");
  assert.ok(text("found").includes('"key": "handbook.md:3-4"') && text("found").includes('"key": "handbook.md:6"'));
  assert.ok(!text("found").includes("handbook.md:10-11") && !text("found").includes("handbook.md:15-16"));
  const second = first(run, (state) => state.things.count.is === "face-1");
  assert.ok(second > returned && run[second].caption.startsWith("Request 2 sends four messages"));
  assert.ok(returned < first(run, (state) => state.things.answer.show)
    && figure.includes("Full-time staff get 20 days of paid leave a year. (handbook.md:3-4)"));
  const end = run.at(-1);
  assert.equal(end.caption, "The other two passages were never sent. They cost no tokens and cannot mislead the model.");
  assert.deepEqual(["p3", "p4", "s3", "s4"].map((key) => end.things[key].is), Array(4).fill("is-faint"));
  assert.ok(run.every((state) => captionFits(state.caption)));
});

test("the skills figure draws the Sessions lines, as Saved Facts does, with every line's name in lower case", () => {
  const markup = flowMarkup("skills");
  const edge = (id, of = markup) => of.match(new RegExp(`data-edge="${id}"\\s+d="([^"]+)"`))?.[1];
  assert.equal(edge("keep"), "M152 258H186V86H220");
  for (const id of ["request", "reply", "keep", "load", "read"]) assert.equal(edge(id), edge(id, flowMarkup("memory")), id);
  assert.ok(!markup.includes('data-edge="remember"') && markup.includes('data-part="session"'));
  const names = [...markup.matchAll(/data-edge-label="[^"]+"[^>]*>([^<]+)</g)].map(([, name]) => name);
  assert.deepEqual([...new Set(names)].sort(),
    ["call", "load", "names", "read", "request", "response", "result", "save", "text", "use"]);
  // What a step adds to Context reaches it through Session, a call only with its result, as the one batch they are.
  const run = frames("skills");
  for (const state of run) for (const id of ["asked", "call", "loaded", "use", "found", "cancel", "gone", "answer"]) {
    if (state.things[id].is === "is-new") assert.ok(state.active.includes("load"), `${state.caption} ${id}`);
  }
  for (const [call, result] of [["call", "loaded"], ["use", "found"], ["cancel", "gone"]])
    assert.equal(first(run, (state) => state.things[call].show), first(run, (state) => state.things[result].show), call);
});

test("the saved facts figure lists a fact in a conversation that never mentioned it", () => {
  const run = frames("memory");
  const saved = first(run, (state) => state.things.fact.show);
  // The model's call comes before the save: it waits in the Loop, under its name at the Loop's top, as Sessions holds
  // it, and goes on to Tools; Context holds none of it until the Loop saves it with its result.
  const called = first(run, (state) => state.things.asks.show);
  assert.ok(called < saved);
  assert.equal(run[called].caption, "The model replies with a call of remember, the tool that saves a fact.");
  assert.ok(!run[called].things.call.show && !run[called].active.includes("detailFirst"));
  const box = (part) => flowMarkup("memory").match(new RegExp(`data-part="${part}"[^>]*?style="left:(\\d+)px;`
    + "top:(\\d+)px;width:(\\d+)px;height:(\\d+)px")).slice(1).map(Number);
  const [lx, ly, lw, lh] = box("loop"), [tx, , tw] = box("tools"), [wx, wy] = run[called].things.asks.at;
  assert.ok(wx > lx && wx < lx + lw && wy - 13 >= ly + 34 && wy + 13 <= ly + lh, `${wx} ${wy}`);
  assert.match(flowMarkup("memory"), /class="flow-part is-top[^"]*" data-part="loop"/);
  const [rx] = run[saved].things.asks.at;
  assert.ok(!run[saved].things.asks.show && rx > tx && rx < tx + tw);
  // The call and its result are one batch: saved to Session whole, then loaded into Context together.
  const batch = first(run, (state) => state.things.call.show);
  assert.ok(saved < batch && batch === first(run, (state) => state.things.result.show));
  assert.equal(run[batch].things.call.is, "is-new");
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
  // It is drawn once and stands through the conversation: its sentence says who writes it, that every request carries
  // it, and that Session never does.
  assert.equal(run[listed].caption,
    "The list is one user message, written by the runtime. Every request carries it; Session never keeps it.");
  assert.ok(listed < first(run, (state) => state.things.answer.show));
});

test("the updates figure finds the newest save of a key or nothing, never an older one", () => {
  const run = frames("revisions");
  assert.deepEqual(flowStages("revisions").map((stage) => stage.name), ["Save", "Update", "Expire", "Ask", "Delete"]);
  assert.ok(flowMarkup("revisions").includes("What a Search Finds, Day by Day"));
  const found = (key) => WEEK.map((day) => foundOn(key, day).row?.text ?? null);
  // Replaced on Wednesday: the search turns to the newer save that day. Expired on Friday: it finds nothing, and the
  // save it replaced does not come back.
  assert.deepEqual(found("language"), ["Use Python examples.", "Use Python examples.", "Use Rust examples.",
    "Use Rust examples.", null, null, null]);
  assert.equal(foundOn("language", "Fri").why, "revision 2 expired");
  // Nothing before the first save; replaced on Thursday; and once the key is deleted on Saturday, nothing: the newest
  // row is the delete, as the page says a delete is a new save, and the saves before it do not come back.
  assert.deepEqual(found("deadline"), [null, "Report due Friday.", "Report due Friday.", "Report due Monday.",
    "Report due Monday.", null, null]);
  assert.equal(foundOn("deadline", "Sat").why, "revision 3 is a delete");
  // Every save, the delete too, is a row of its own with the key's next revision, and none is ever taken away: the
  // figure counts them as it keeps them.
  assert.deepEqual(WEEK_ROWS.map(({ key, revision }) => `${key} ${revision}`),
    ["language 1", "deadline 1", "language 2", "deadline 2", "deadline 3"]);
  const rows = WEEK_ROWS.map((_, n) => `r${n + 1}`);
  for (const [n, key] of rows.entries()) {
    const saved = first(run, (state) => state.things[key].show);
    assert.ok(run.slice(saved).every((state) => state.things[key].show), key);
    assert.equal(run[saved].metrics.kept[0], String(n + 1), key);
    assert.equal(run[saved].metrics.day[0], WEEK_ROWS[n].day, key);
  }
  // A row that no longer counts is marked so from the day it stops: replaced by the next save of its key, or expired.
  const ended = (key) => run.find((state) => state.things[key].is.startsWith("is-")
    && !state.things[key].is.includes("new"));
  assert.deepEqual(rows.slice(0, 4).map((key) => [ended(key).metrics.day[0], ended(key).things[key].is]),
    [["Wed", "is-replaced"], ["Thu", "is-replaced"], ["Fri", "is-expired"], ["Sat", "is-replaced"]]);
  assert.ok(flowMarkup("revisions").includes("[deleted]"));
  // Each day's search shows what foundOn finds for each key, one answer a key. A frame that only says what has changed
  // that day shows none, and never the day before's: a row says the search is still to come.
  const answered = (state, key) => Object.keys(state.things).filter((thing) => thing.startsWith(key)
    && state.things[thing].show);
  const idOf = (key, day) => {
    const { row, why } = foundOn(key, day);
    return `${key}${row ? row.revision
      : why === "no save yet" ? "Empty" : why.endsWith("delete") ? "Deleted" : "Expired"}`;
  };
  for (const [at, state] of run.entries()) {
    const unasked = ["Monday:", "Wednesday:", "Friday:", "Saturday:"].some((day) => state.caption.startsWith(day));
    assert.equal(state.things.unasked.show, unasked, `${at} unasked`);
    for (const key of ["language", "deadline"]) {
      assert.deepEqual(answered(state, key), unasked ? [] : [idOf(key, state.metrics.day[0])], `${at} ${key}`);
    }
  }
  // Friday's model search finds nothing, and the model answers from that. Retrieval has played a tool's round trip,
  // so here it is one step (R22): the call and its empty result go into Context together, as one batch. Before it,
  // the search goes out, and then Knowledge's rows say why nothing is found: the first one holds both words of the
  // query and was replaced, and the only one that still counts, which lights, holds neither. The day's finds stay
  // dark, where a lit row would read as a match (R23).
  const none = first(run, (state) => state.things.none.show), read = none - 1, searched = none - 2;
  assert.ok(run[none].metrics.day[0] === "Fri" && run[none].things.call.show && run[none].things.call.is === "is-new");
  assert.ok(run[none].caption.includes("the result is an empty list, []") && !run[read].things.call.show);
  assert.ok(["hits", "result", "add"].every((lane) => run[none].active.includes(lane)));
  assert.ok(["calls", "search"].every((lane) => run[searched].active.includes(lane)));
  assert.equal(run[searched].caption, "The model guesses Python: it searches Knowledge for “Python examples”.");
  const query = ["Python", "examples"], counts = WEEK_ROWS.filter((row) => foundOn(row.key, "Fri").row === row);
  assert.ok(query.every((word) => WEEK_ROWS[0].text.includes(word) && run[read].caption.includes(`“${word}”`)));
  assert.ok(run[read].things.r1.is === "is-replaced" && counts.length === 1);
  assert.ok(!query.some((word) => counts[0].text.includes(word)));
  assert.deepEqual(run[read].active, ["memory", "detailRows", `r${WEEK_ROWS.indexOf(counts[0]) + 1}`]);
  assert.deepEqual(run[read].about, ["r1"]);
  // The request that carries the empty result leaves before its answer comes.
  const answer = first(run, (state) => state.things.answer.show);
  assert.ok(answer === none + 2 && run[none + 1].active.includes("request") && !run[none + 1].active.includes("reply"));
  assert.ok(["reply", "add"].every((lane) => run[answer].active.includes(lane)) && !run[answer].active.includes("request"));
  assert.equal(run.filter((state) => state.stage === "Ask").length, 6);
  // Until Friday the row where the model's request will stand says none is sent; from Friday's first frame, that the
  // model is asked next.
  const markup = flowMarkup("revisions");
  assert.ok(markup.includes("No model request until Friday.</span><span class=\"flow-face\">The model is asked next."));
  const friday = first(run, (state) => state.metrics.day[0] === "Fri");
  assert.ok(run.slice(0, friday).every((state) => state.things.waiting.is === "face-0"));
  assert.ok(run.slice(friday).every((state) => !state.things.waiting.show || state.things.waiting.is === "face-1"));
  // One word for each: the app saves, and the user asks.
  const said = run.map((state) => state.caption).join(" ");
  assert.ok(!/\byou\b|assistant saved/i.test(said));
  assert.ok(said.includes("the app saves") && said.includes("the user wants"));
  for (const state of run) assert.ok(captionFits(state.caption), state.caption);
});

test("the skills figure lists every skill in one line and reads one skill's text when asked", () => {
  const run = frames("skills");
  const listed = first(run, (state) => state.things.listed.show);
  const asked = first(run, (state) => state.things.asked.show);
  const call = first(run, (state) => state.things.waitsRead.show);
  const opened = first(run, (state) => state.active.includes("open"));
  const loaded = first(run, (state) => state.things.loaded.show);
  // The list is in the context before the user asks. The model's call waits in the Loop, goes on to Tools, which opens
  // that skill's file, and only then does the full text enter.
  assert.ok(listed < asked && asked < call && call < opened && opened < loaded);
  assert.ok(run.slice(0, loaded).every((state) => !state.things.call.show && !state.things.loaded.show));
  assert.ok(run[opened].active.includes("calendar") && !run[opened].things.waitsRead.show);
  // It follows the text: it searches before it cancels, and the run ends with the answer.
  const [searched, cancelled, answered] = ["use", "cancel", "answer"].map((key) => first(run, (state) => state.things[key].show));
  assert.ok(loaded < searched && searched < cancelled && cancelled < answered);
  // The skills that were not asked for stay on disk, lit as the last step names them.
  for (const key of ["expenses", "travel"]) {
    assert.deepEqual(run.at(-1).things[key].at, run[0].things[key].at, key);
    assert.ok(run.at(-1).active.includes(key), key);
  }
  assert.match(run.at(-1).caption, /^The other two skills were never read: /);
});

test("in the skills figure the user's message stands a row's gap under the listed system prompt, ruled in the gap", () => {
  // The listed prompt is six lines of 18px (its heading takes two), with 8.25px over them and 3.75px under, so its
  // chip and first line stand just where the one-line prompt's do as it takes that row's place, and that line never
  // shows twice; a row is 34px high, and the rows of Context stand 40 apart, so 6 apart at their edges.
  const css = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");
  assert.match(css, /\.flow-line\.is-block \{\s*height: auto; align-items: start; padding-block: 4px; line-height: 18px;/);
  assert.match(css, /\.flow\[data-flow="skills"\] \.flow-line\.is-block \{ padding-block: 8\.25px 3\.75px; \}/);
  assert.match(css, /\.flow\[data-flow="skills"\] \.flow-line\.is-block \.player-chip \{ margin-top: -2\.25px; \}/);
  // The skill's text is such a block of two lines. Every row of Context, tall or not, keeps the same gap to the next.
  const block = (lines) => lines * 18 + 8.25 + 3.75, ROW = 34, PITCH = 40;
  const TALL = { listed: block(6), loaded: block(2) };
  const last = frames("skills").at(-1).things;
  const order = ["listed", "asked", "call", "loaded", "use", "found", "cancel", "gone", "answer"];
  for (const [index, key] of order.slice(1).entries()) {
    const over = order[index];
    const gap = last[key].at[1] - (TALL[key] ?? ROW) / 2 - (last[over].at[1] + (TALL[over] ?? ROW) / 2);
    assert.ok(Math.abs(gap - (PITCH - ROW)) < 0.01, `${over} to ${key}: ${gap}`);
  }
  // The text fills as it arrives, as a row of one line does.
  assert.ok(css.includes('.flow[data-flow="skills"] .flow-thing.is-new .flow-line.is-said { background: var(--ok-pale); }'));
  // A rule stands halfway between a row's lower edge and the next one's upper edge, so the block keeps a row's gap to
  // its rule as a row of one line does.
  const source = readFileSync(new URL("../book/learn/flow.mjs", import.meta.url), "utf8");
  assert.match(source, /half: Math\.max\(row\?\.half \?\? 0, messageNodes\.get\(key\)\.offsetHeight \/ 2\)/);
  assert.match(source, /rule\.style\.top = `\$\{\(rows\[index\]\.y \+ rows\[index\]\.half \+ row\.y - row\.half\) \/ 2 - y\}px`;/);
});

test("the tool search figure offers the same tools throughout and calls what a search found through call_tool", () => {
  const run = frames("discovery");
  const [top, height] = flowMarkup("discovery").match(/data-part="offered"[^>]*?top:(\d+)px;width:\d+px;height:(\d+)px/)
    .slice(1).map(Number);
  const offered = (state) => Object.entries(state.things).filter(([key, thing]) =>
    thing.show && (["finder", "caller"].includes(key) || key.endsWith("_offered")) && thing.at[1] > top
    && thing.at[1] < top + height).map(([key]) => key).sort();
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
  // As the runtime unwraps call_tool, a pill on Tools names the tool it runs, and the call's row marks it.
  const unwrap = first(run, (state) => state.things.unwrapSearch.show);
  assert.equal(unwrap, use + 1);
  assert.ok(run[unwrap].active.includes("calendar_search") && run[unwrap].things.use.is === "is-read");
  // Every held tool stays where it was: offering one copies it, and the rest were never sent.
  for (const key of ["calendar_cancel", "run_command", "travel_book"]) {
    assert.deepEqual(run.at(-1).things[key].at, run[0].things[key].at, key);
  }
  assert.equal(run.at(-1).caption, "Of 100 definitions, 4 were sent, and 96 never were.");
  // The figure ends in the rows of its lists, so a line stands over the step's sentence.
  assert.ok(flowMarkup("discovery").includes('class="flow-foot is-ruled"'));
});

test("a line's name stands clear of anything resting on the line: above it, or below the lower line of a pair", () => {
  // A pill is about 27px high, so 15px clears half of it. A figure that names its lines in the stage (`wires`) stands
  // a line's name over it, or under the lower line of a pair, so a pair's names stand outside it. Tracing names its
  // lines in the drawing now, as the figures with panels do, beside the line and clear of what rests on it.
  const names = (id) => {
    const markup = flowMarkup(id);
    return [...markup.matchAll(/class="flow-wire-name( is-below)?" data-wire="([^"]+)"[^>]*style="left:[\d.]+px;top:([\d.]+)px">/g)]
      .map(([, below, wire, top]) => ({ wire, below: Boolean(below), top: Number(top),
        line: Number(markup.match(new RegExp(`data-edge="${wire}"\\s+d="M[\\d.]+ ([\\d.]+)H`))[1]) }));
  };
  for (const id of ["hooks", "budget"]) {
    for (const { wire, below, top, line } of names(id)) assert.equal(top, line + (below ? 15 : -15), `${id} ${wire}`);
  }
  const source = readFileSync(new URL("../book/learn/flow.mjs", import.meta.url), "utf8");
  assert.match(source, /lane\.y \+ \(lowerOfPair\(lane, lanes\) \? NAME_CLEAR : -NAME_CLEAR\)\}px/);
  assert.match(source, /const NAME_CLEAR = 15;/);
  assert.ok(!flowMarkup("tracing").includes("flow-wire-name"));
});

test("a store is drawn as a cylinder filled whole: its lid is a line of its own, never part of the filled body", () => {
  // In one path the lid's arc would close on itself and cancel the body's fill under it, leaving half the top unfilled.
  const svgs = [flowMarkup("sessions"), flowMarkup("branches")]
    .flatMap((text) => [...text.matchAll(/<svg class="flow-store-shape"[\s\S]*?<\/svg>/g)].map((m) => m[0]));
  assert.ok(svgs.length >= 2);
  for (const svg of svgs) {
    const paths = [...svg.matchAll(/<path\s+d="([^"]+)"([^>]*)>/g)];
    assert.equal(paths.length, 2, svg);
    assert.ok(/Z$/.test(paths[0][1].trim()) && (paths[0][1].match(/M/g) || []).length === 1, paths[0][1]);
    assert.match(paths[1][2], /fill:none/);
  }
});
