import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ALLOWANCE, CHILDREN, REQUESTS } from "../book/learn/film-evolve.mjs";
import { EVOLVE_RUN, flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { events } from "../book/learn/films.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { emphasis, plain } from "../book/learn/text.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = course.lessons.find((item) => item.id === "evolve");
const block = (kind, title) => lesson.resources.find((item) => item.kind === kind && (!title || item.title.startsWith(title)));
// Every frame of the figure, in order, as the timeline plays them.
const run = flowStages("evolve").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("evolve", s, frame) })));
const captions = run.map((state) => plain(state.caption));
const total = (pairs) => pairs.reduce((sum, [sent, diff]) => sum + sent + diff, 0);
const share = (over, under) => `${(Math.round(over / under * 1000) / 10).toFixed(1)}%`;
const sum = (list) => list.reduce((all, n) => all + n, 0);
const everyone = [EVOLVE_RUN.seed, ...EVOLVE_RUN.candidates];
const candidate = (id) => everyone.find((each) => each.id === id);

// What the figure draws of a thing, face by face: the text a reader sees, with a line break where it wraps, and the
// part of it marked as changed.
const figure = flowMarkup("evolve");
const decode = (text) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&amp;/g, "&");
function read(html) {
  let text = "", mark = "", depth = 0;
  for (const [, tag, words] of html.matchAll(/(<[^>]+>)|([^<]+)/g)) {
    if (words !== undefined) {
      text += decode(words);
      if (depth) mark += decode(words);
    } else if (tag === "<br>") text += "\n";
    else if (tag.startsWith('<span class="is-changed"')) depth = 1;
    else if (depth && tag.startsWith("</")) depth--;
    else if (depth) depth++;
  }
  return { text, mark };
}
// A thing's markup, to the end of the element that holds it.
const thingHtml = (key) => {
  const open = `data-thing="${key}">`, start = figure.indexOf(open) + open.length;
  let depth = 1;
  for (const tag of figure.slice(start).matchAll(/<(\/?)div\b/g)) {
    depth += tag[1] ? -1 : 1;
    if (!depth) return figure.slice(start, start + tag.index);
  }
  throw new Error(key);
};
const faces = (key) => thingHtml(key).split('<span class="flow-face">').slice(1)
  .map((html) => ({ ...read(html), html }));
// The words of a row, cell by cell.
const cellsOf = (html) => [...html.matchAll(/<span[^>]*>(.*?)<\/span>/gs)].map(([, inner]) => read(inner).text.trim());
// The face a frame shows of a thing, by its `face-<n>` class.
const faceAt = (state, key) => faces(key)[Number(state.things[key].is.match(/\bface-(\d+)\b/)[1])];
const box = (part) => figure.match(new RegExp(`data-part="${part}"\\s+style="left:(\\d+)px;top:(\\d+)px;width:(\\d+)px;`
  + "height:(\\d+)px")).slice(1).map(Number);

test("the page says what is evolved and how it is scored before anything is evolved", () => {
  // The task and its score, then the rule the model may change: the figure's first sentence names first fit, and
  // the specimen the evolve block, both said here first.
  const [task, rule] = leadSections("evolve");
  assert.deepEqual([task.title, rule.title], ["The task and its score", "The rule the model may change"]);
  assert.match(task.text, /10 MB/);
  // The bound is the total size divided by 10 MB, never "sizes over 10 MB".
  assert.match(task.text, /The \*\*lower bound\*\* is the total size ÷ 10 MB, rounded up, and the \*\*score\*\* is that bound ÷ the uploads used/);
  assert.doesNotMatch(task.text, /over 10 MB/);
  assert.match(rule.sub, /the evolve block/);
  assert.match(rule.text, /\*\*first fit\*\*/);
  assert.match(captions[0], /first fit/);
  // The score is the bound over the uploads, never the other way: the seed's 388 over 420 is the archive's first
  // 92.4%, as the specimen says it.
  const cells = [...task.figure.matchAll(/<tr><th[^>]*>([^<]+)<\/th><td[^>]*><span>([^<]+)<\/span><\/td><td[^>]*><span>([^<]+)<\/span>/g)]
    .map((match) => match.slice(1));
  const [[, bound], [seed, uploads, score]] = cells;
  assert.equal(seed, "First fit, the seed: the program the search starts from");
  assert.equal(score, `${bound} ÷ ${uploads} = ${share(bound, uploads)}`);
  assert.equal(run[0].metrics.best[0], `c0 · ${share(bound, uploads)}`);
  assert.deepEqual([EVOLVE_RUN.bound, sum(EVOLVE_RUN.seed.uploads)], [Number(bound), Number(uploads)]);
  // Its points say what a request reads and what the search does with any reply; the diff is the first the figure
  // plays, the seed's score line made best fit for c1, the rule the note names, so the page shows no candidate the
  // reader has not met; c1's count and score the figure gives, not the page before it.
  const specimen = block("specimen").parts.flatMap((part) => part.lines ?? []).map(plain).join(" ");
  assert.match(specimen, /its score is the bound ÷ that count/);
  assert.doesNotMatch(specimen, /\d%|\b(c[1-9]\d?)\b|\d+ uploads/);
  const [reply] = block("specimen").parts;
  assert.equal(reply.code, `<<<<<<< SEARCH\n${EVOLVE_RUN.block.at(-1)}\n=======\n    return ${candidate("c1").rule}\n`
    + ">>>>>>> REPLACE");
  assert.match(reply.label, /makes c1 from the seed/);
  assert.doesNotMatch(reply.label, /\bc[2-9]\b|c10/);
  assert.match(rule.note, new RegExp(`\`${candidate("c1").rule}\``));
  // One problem: the page keeps to the scans, and MAP-Elites' route past a wall stays in its own example.
  assert.ok(!JSON.stringify(lesson.resources).includes("mail room"));
  assert.ok(lesson.moreExamples.some((item) => item.example.endsWith("examples.71_map_elites")));
  // The figure is the flow figure, and the grader the subtitle names comes right after it.
  const at = lesson.resources.findIndex((item) => item.kind === "flow");
  assert.ok(at > 0 && !lesson.resources.some((item) => item.kind === "diagram"));
  assert.equal(lesson.resources[at + 1].title, "A loose grader, and the hardened one");
  // The specimen says what a candidate is, its name, what the code calls it and the archive before it shows one; the
  // note under the rule names no candidate, since none is drawn yet. An evolved program is a candidate on every part
  // of the page a reader sees, never a child.
  // It says so in two paragraphs: the candidate and its name first, then the archive, the lineage and the tokens.
  const [named, kept] = block("specimen").text;
  assert.match(named,
    /^Each model request proposes one \*\*candidate\*\*: its parent’s program with one diff to the evolve block\. Candidates are named c1, c2, … in order, and the code calls each a child\.$/);
  assert.match(kept, new RegExp(String.raw`^The \*\*archive\*\* keeps every candidate that passed the grader, and the `
    + String.raw`\*\*lineage\*\* file lists every candidate, kept or refused\.`));
  assert.ok(lessonResourcesMarkup(lesson).includes(`<p>${emphasis(kept)}</p>`));
  // The hardened grader hides the search's records, which the page names as the lineage glossed there, and the token
  // count, as examples/62_evolve_program.py keeps lineage.jsonl and tokens.db in the directory the sandbox hides.
  assert.ok(block("comparison").rows.find(([name]) => name === "The grader’s files")[2]
    .includes("So are the lineage and token count"));
  const seen = JSON.stringify([lesson.resources, lesson.takeaway, lesson.concepts, leadSections("evolve"),
    figure.replace(/<[^>]+>/g, " "), captions, events("evolve").events.map((event) => [event.label, event.note]),
    events("evolve").phases.map((phase) => [phase.title, phase.takeaway])]);
  assert.deepEqual(seen.match(/\b[Cc]hild(ren)?\b/g), ["child"]);
  assert.doesNotMatch(rule.note, /\bc\d/);
  // AlphaEvolve's four parts stand at the lesson's end, after its idea, each a piece of Search.
  assert.ok(!lesson.resources.some((item) => /AlphaEvolve/.test(item.title ?? "")));
  const parts = leadSections("evolve").find((section) => section.title === "AlphaEvolve’s four parts");
  for (const name of ["Prompt sampler", "LLMs", "Evaluators", "Program database"])
    assert.ok(parts.figure.includes(`>${name}</th>`), name);
});

test("the figure draws the search's parts where the code has them, and every number it says is the run's", () => {
  // The Search draws parents from the Archive, asks the Model Client and runs the candidate in the Sandbox; the
  // Grader runs in the search's own process, so it stands inside the Search, and the Archive is a store.
  const inside = ([x, y, w, h], [X, Y, W, H]) => x >= X && y >= Y && x + w <= X + W && y + h <= Y + H;
  assert.ok(inside(box("grader"), box("search")) && !inside(box("grader"), box("sandbox")));
  assert.match(figure, /class="flow-part is-store[^"]*" data-part="archive"/);
  for (const name of ["Model Client", "Search", "Grader", "Sandbox", "Archive", "Evolve block"])
    assert.match(figure, new RegExp(`>${name}</(span|div)>`), name);
  assert.ok(figure.includes("has-detail") && figure.includes("flow-timeline"));
  // One sentence a step, short enough for one line on a phone.
  assert.ok(captions.every((caption) => /^[A-Z`].*\.$/.test(caption) && plain(caption).length <= 72));
  assert.ok(run.length >= 12 && run.length <= 20, `${run.length} frames`);
  // Every number a sentence says is the run's: a split's size, an upload total, a score, a rule's or the exploit's.
  const numbers = (text) => text.match(/\d+(?:\.\d+)?/g) ?? [];
  const facts = new Set([EVOLVE_RUN.bound, ...Object.values(EVOLVE_RUN.splits), EVOLVE_RUN.heldOut.instances,
    EVOLVE_RUN.heldOut.score, EVOLVE_RUN.heldOut.seed, EVOLVE_RUN.seed.score,
    ...EVOLVE_RUN.candidates.flatMap((each) => [each.score, each.uploads && sum(each.uploads),
      ...numbers(`${each.rule} ${each.refused ?? ""}`)]),
    ...numbers(`${EVOLVE_RUN.exploit.does} ${EVOLVE_RUN.exploit.refused} ${EVOLVE_RUN.exploit.tolerance}`)]
    .filter(Boolean).map(String));
  // The loose grader's room over 10 MB, which the sentence on x1 names, is the example's.
  const example = readFileSync(new URL("../examples/62_evolve_program.py", import.meta.url), "utf8");
  assert.ok(example.includes(`if max(loads.values()) > float(CAPACITY) + ${EVOLVE_RUN.exploit.tolerance}:`));
  for (const caption of captions)
    for (const [number] of caption.replace(/\b[cx]\d+\b/g, "").matchAll(/\d+(?:\.\d+)?%?/g))
      assert.ok(facts.has(number), `${number} in "${caption}"`);
  // The tokens are the film's requests, what the model was sent and its diff, and add up to the allowance's count.
  assert.deepEqual(EVOLVE_RUN.candidates.map((each) => each.tokens),
    REQUESTS.evolution.map(([sent, diff]) => sent + diff));
  assert.equal(EVOLVE_RUN.allowance, ALLOWANCE);
  assert.equal(run.at(-1).metrics.tokens[0],
    `${total(REQUESTS.evolution).toLocaleString("en-US")} of ${ALLOWANCE.toLocaleString("en-US")}`);
  // The film lists the same candidates, from the same parents, with the same verdicts.
  assert.deepEqual(CHILDREN.map((child) => [child.id, child.from, child.kept ?? child.refused]),
    EVOLVE_RUN.candidates.map((each) => [each.id, each.from, each.score ?? each.refused]));
});

test("each candidate is proposed, run on the smoke test and the search split, graded and kept, or refused", () => {
  assert.deepEqual(flowStages("evolve").map((stage) => stage.name),
    ["Propose", "Evaluate", "Archive", "Improve", "Held-out", "Exploit caught"]);
  const lit = (state, ...keys) => keys.every((key) => state.active.includes(key));
  // A line draws only where a step starts to use it, so no step uses a line the step before it used.
  const LINES = ["parents", "request", "diff", "program", "printed", "keep"];
  run.slice(1).forEach((state, n) => {
    const again = LINES.filter((lane) => lit(state, lane) && lit(run[n], lane));
    assert.deepEqual(again, [], `"${state.caption}" uses ${again} again`);
  });
  // Each candidate's diff comes back from the model before it runs; the grader counts what it printed, and only what
  // it scores goes into the archive, as the line into the archive lands.
  const rows = (state) => Object.entries(state.things).filter(([key, thing]) => /^c\d+$/.test(key) && thing.show)
    .map(([key]) => key);
  for (let n = 1; n < run.length; n++) {
    const added = rows(run[n]).filter((key) => !rows(run[n - 1]).includes(key));
    if (added.length) assert.ok(lit(run[n], "printed", "grader", "keep", "archive"), captions[n]);
    if (added.length) assert.ok(lit(run[n], "program") || lit(run[n - 1], "program"), captions[n]);
    if (lit(run[n], "keep")) assert.ok(added.length, captions[n]);
    if (lit(run[n], "diff")) assert.ok(lit(run[n - 1], "request") || lit(run[n], "request"), captions[n]);
  }
  assert.deepEqual(rows(run.at(-1)), everyone.filter((each) => each.score).map((each) => each.id));
  // c3 is refused at the smoke test, so it never runs on the 8 or reaches the archive.
  const refused = run.findIndex((state) => plain(state.caption).startsWith("The smoke test refuses c3"));
  assert.ok(lit(run[refused], "program", "printed") && !lit(run[refused], "keep"));
  assert.ok(run[refused].things.smoke.show && !run[refused].things.split.show);
  // A step that keeps a row shows the count and the row, not the run's splits: on a phone the splits stand in the
  // Sandbox, too far above the Archive's rows for one screen to hold both, and the page goes to the rows. The held-out
  // set, which stands there too, is what its step is about, so the page goes up to it with the count under it.
  for (let n = 1; n < run.length; n++) {
    const added = rows(run[n]).filter((key) => !rows(run[n - 1]).includes(key));
    if (added.length) assert.ok(!["smoke", "split", "held"].some((key) => run[n].things[key].show), captions[n]);
  }
  const heldOut = run.find((state) => state.things.held.show);
  assert.deepEqual(heldOut.about, ["held"]);
  assert.equal(faceAt(run[refused], "result").text, `refusedat ${candidate("c3").refused}`);
  // The archive's rows are the candidates it kept, in the order kept: each with its score and what its rule does.
  for (const id of rows(run.at(-1))) {
    const each = candidate(id);
    const origin = id === "c0" ? "the seed" : `from ${each.from}`;
    assert.deepEqual(cellsOf(thingHtml(id)), [id, `best ${each.score}`, `${origin} · ${each.does}`]);
  }
  // The best so far follows the example, the seed, then c1, then c5, in the metric and in the archive's mark, which
  // one row holds at a time; the refusals pile up as they happen.
  const bests = run.map((state) => state.metrics.best[0]);
  assert.deepEqual([...new Set(bests)], ["c0 · 92.4%", "c1 · 92.6%", "c5 · 93.3%"]);
  for (const state of run) {
    const marked = rows(state).filter((key) => state.things[key].is.includes("is-best"));
    assert.deepEqual(marked.map((key) => `${key} · ${candidate(key).score}`), [state.metrics.best[0]], state.caption);
  }
  assert.deepEqual([...new Set(run.map((state) => state.metrics.refused[0]))], ["none", "c3", "c3, c8, c9"]);
  // What the grader counts is shown as the figure names the count: each search instance's uploads, and the bound
  // over their total, which is the score.
  let counts = 0;
  for (const state of run.filter((each) => each.things.result.show)) {
    const [source, uploads, tag] = cellsOf(faceAt(state, "result").html);
    if (source !== "uploads") continue;
    const each = everyone.find((item) => item.uploads?.join(" ") === uploads);
    assert.ok(each && each.uploads.length === EVOLVE_RUN.splits.search, uploads);
    assert.equal(tag, `${EVOLVE_RUN.bound} ÷ ${sum(each.uploads)} = ${each.score}`);
    assert.equal(share(EVOLVE_RUN.bound, sum(each.uploads)), each.score);
    counts++;
  }
  assert.ok(counts >= 6);
  // c8 and c9 copied earlier code, and the archive refuses them before any run: no line into the sandbox.
  const copies = run.findIndex((state) => plain(state.caption).includes("c8 and c9"));
  assert.ok(!lit(run[copies], "program") && run[copies].metrics.refused[0] === "c3, c8, c9");
  assert.equal(faceAt(run[copies], "result").text, `refusedat ${candidate("c9").refused}`);
});

test("the evolve block shows each candidate's score line as the code has it, with what its diff wrote marked", () => {
  // The lines no candidate changes stand as the seed has them; the priority line and the score line are the
  // candidate's own.
  const fixed = read(thingHtml("block")).text;
  assert.ok(fixed.startsWith(EVOLVE_RUN.block[0]) && fixed.includes(EVOLVE_RUN.block[2]));
  assert.equal(faces("prio")[0].text, EVOLVE_RUN.block[1]);
  assert.equal(faces("ret")[0].text, EVOLVE_RUN.block[3]);
  // Each score line the figure shows is `return` and the rule of the candidate the block holds; what is marked is
  // what its diff wrote over its parent's line, the rest standing as the parent had it.
  const marked = [];
  for (const state of run) {
    const head = faceAt(state, "who").text;
    const id = head.match(/^(c\d+|x1)/)[1];
    if (id === "x1") continue;
    // The frame about c5's parents shows the first, c4; the winner is c5, and c9's code is c5's.
    const held = head.includes("parents") ? "c4" : id === "c9" ? "c5" : id;
    const { text, mark } = faceAt(state, "ret");
    assert.equal(text, `    return ${candidate(held).rule}`, state.caption);
    if (!state.things.ret.is.includes("is-marked")) continue;
    marked.push(id);
    const parent = `    return ${candidate(candidate(id).from).rule}`;
    const [before, after] = [text.slice(0, text.lastIndexOf(mark)), text.slice(text.lastIndexOf(mark) + mark.length)];
    assert.ok(mark && parent.startsWith(before) && parent.endsWith(after)
      && parent.length >= before.length + after.length,
      `${id}: "${mark}" over ${parent}`);
  }
  assert.deepEqual([...new Set(marked)], ["c1", "c2", "c3", "c4", "c5", "c7"]);
  // c3's misspelt name is marked, and turns to the failure's color as the smoke test refuses it.
  assert.ok(thingHtml("ret").includes('<span class="is-typo">rom</span>'));
  assert.ok(candidate("c3").rule.includes("size - rom "));
  // x1 is the seed with the example's two edits, each marked where it stands.
  // It is written by hand, not proposed, and the sentence says so where it first names it.
  const x1 = run.findIndex((state) => plain(state.caption).startsWith("Written by hand, x1"));
  const [prio, ret] = [faceAt(run[x1], "prio"), faceAt(run[x1], "ret")];
  const [[from, to], [line, edited]] = EVOLVE_RUN.exploit.edits;
  assert.equal(prio.text.replace("\n", " "), EVOLVE_RUN.block[1].replace(from, to));
  assert.equal(ret.text, EVOLVE_RUN.block[3].replace(line, edited));
  assert.equal(from.replace(" else", ` ${prio.mark} else`), to);
  assert.equal(line.replace("0", ret.mark), edited);
  assert.equal(captions[x1], `Written by hand, x1 ${EVOLVE_RUN.exploit.does}.`);
  assert.ok(captions.slice(0, x1).every((caption) => !/\bx1\b/.test(caption)));
});

test("the winner is checked on held-out instances only after the search, and the exploit is refused", () => {
  const held = run.findIndex((state) => state.things.held.show);
  assert.ok(held > run.findIndex((state) => state.metrics.best[0] === "c5 · 93.3%"));
  const { instances, winner, score, seed } = EVOLVE_RUN.heldOut;
  // The row names both scores the sentence compares: the winner's and the seed's on the same instances.
  assert.equal(faceAt(run[held], "result").text,
    `held-out${instances} instances the search never saw${winner} ${score} · seed ${seed}`);
  assert.equal(captions[held],
    `On ${instances} instances the search never saw, ${winner} scores ${score}, the seed ${seed}.`);
  // The exploit the loose grader would accept is refused by the hardened one, with the load the example prints.
  const caught = run.at(-1);
  assert.equal(faceAt(caught, "result").text, `refusedat ${EVOLVE_RUN.exploit.refused}`);
  assert.ok(caught.things.result.is.includes("is-stopped") && caught.things.smoke.show && !caught.things.split.show);
  const table = block("comparison", "A loose grader");
  const rows = Object.fromEntries(table.rows.map(([name, loose, hardened]) => [name.split(":")[0], [loose, hardened]]));
  for (const exploit of ["x1", "x2"]) {
    assert.match(rows[exploit][0], /^\*\*Accepted\b/, exploit);
    assert.match(rows[exploit][1], /^\*\*Refused\.\*\* At the smoke test: /, exploit);
  }
  assert.match(rows.x1[0], /93\.5%/);
  assert.ok(EVOLVE_RUN.exploit.refused.endsWith(rows.x1[1].split("At the smoke test: ")[1].replace(/\.$/, "")));
  // x2 scores more than any packing can: the loose grader's share is over 100%.
  assert.ok(Number(rows.x2[0].match(/([\d.]+)%/)[1]) > 100);
  assert.match(rows.x2[1], /: 3 instances, 2 packings\.$/);
});

test("the two searches are drawn by tokens as the film plays them, and the same tokens buy twice the proposals", () => {
  const groups = block("context").groups;
  const sizes = (segments) => segments.map(([, units]) => units);
  const pairs = (list) => list.flat();
  const [byProposals, byTokens] = groups;
  assert.deepEqual(byProposals.rows.map(([, segments]) => sizes(segments)),
    [pairs(REQUESTS.evolution), pairs(REQUESTS.independent.slice(0, REQUESTS.evolution.length))]);
  assert.deepEqual(byTokens.rows.map(([, segments]) => sizes(segments)), [pairs(REQUESTS.evolution), pairs(REQUESTS.independent)]);
  const n = REQUESTS.evolution.length;
  assert.equal(byProposals.label, `By proposals, ${n} each: 93.3% against 92.6%`);
  assert.deepEqual(byProposals.rows.map(([, , note]) => note), [REQUESTS.evolution, REQUESTS.independent.slice(0, n)]
    .map((list) => `${total(list).toLocaleString("en-US")} tokens`));
  assert.deepEqual(byTokens.rows.map(([, , note]) => note),
    [`${n} proposals`, `${REQUESTS.independent.length} proposals`]);
  // Both searches stayed within the same allowance; an evolution request carries about twice what the seed alone does.
  for (const list of Object.values(REQUESTS)) assert.ok(total(list) <= ALLOWANCE);
  assert.equal(byTokens.label, `By tokens, ${ALLOWANCE.toLocaleString("en-US")} each: 93.3% against 92.8%`);
  const mean = (list) => total(list) / list.length;
  assert.ok(mean(REQUESTS.evolution.slice(1)) > 1.8 * mean(REQUESTS.independent));
  // The film's token bar ends where the ledger stopped each search, and a copy refused by the archive never runs.
  for (const search of ["evolution", "independent"]) {
    const film = events("evolve", { search });
    const last = film.events.at(-1);
    assert.equal(last.bars.tokens.reduce((all, part) => all + part.size, 0), total(REQUESTS[search]), search);
    assert.equal(last.counter.value, `${total(REQUESTS[search]).toLocaleString("en-US")} tokens`, search);
  }
  const played = events("evolve", { search: "evolution" }).events;
  played.forEach((event, index) => {
    if (event.label.startsWith("refused at archive")) assert.notEqual(played[index + 1].kind, "call", event.label);
  });
});
