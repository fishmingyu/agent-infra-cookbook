// Evolve a Program plays two loops of examples/71_map_elites.py on one floor plan. The first starts every round from its
// best candidate and never gets round the wall. The second keeps the best candidate that ends in each part of the floor,
// and the way to the mail room leads through its weakest. Here the page is held to the rule it states and to the numbers
// its figure and its film hold; tests/test_examples.py runs the example and compares those numbers with the run.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { ALLOWANCE, KEPT, TOKENS } from "../book/learn/film-evolve.mjs";
import { events } from "../book/learn/films.mjs";
import { EVOLVE_RUN, floorPlan, flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
import { plain } from "../book/learn/text.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = course.lessons.find((item) => item.id === "evolve");
// Every frame of the figure, in order, as the timeline plays them.
const frames = flowStages("evolve").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("evolve", s, frame) })));
const captions = frames.map((state) => plain(state.caption));
const at = (start) => {
  const found = captions.findIndex((caption) => caption.startsWith(start));
  assert.ok(found >= 0, `no step says "${start}"`);
  return found;
};
const { candidates, floor } = EVOLVE_RUN;
const numbers = Object.keys(candidates).map(Number);
const shown = (state, keys) => keys.filter((key) => state.things[key].show);
const rows = numbers.map((n) => `k${n}`);
// A candidate's line: itself and every candidate its moves came from, the first one first.
const lineOf = (n) => (n ? [...lineOf(candidates[n].from), n] : []);
const STEP = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const squareOf = (mark) => floor.flatMap((row, y) => [...row].flatMap((c, x) => (c === mark ? [[x, y]] : [])))[0];

/** Where a list of moves ends on the page's floor: a move stops at a wall or at the edge. */
function walk(moves) {
  let [x, y] = squareOf("S");
  for (const move of moves) {
    const [squares, way] = move.split(" "), [dx, dy] = STEP[way];
    for (let n = 0; n < Number(squares); n++) {
      if (!floor[y + dy]?.[x + dx] || floor[y + dy][x + dx] === "#") break;
      [x, y] = [x + dx, y + dy];
    }
  }
  return [x, y];
}
/** The score the page's rule gives: from 100, 10 off for each square still left to the mail room and 1 for each move. */
const scored = ([x, y], moves) => {
  const [mx, my] = squareOf("M");
  return 100 - 10 * (Math.abs(x - mx) + Math.abs(y - my)) - moves;
};

test("the page opens with the trouble and the line of the loop that changes, then shows the floor it happens on", () => {
  const [trouble, wall, when] = leadSections("evolve");
  assert.deepEqual([trouble.title, wall.title, when.title],
    ["The best so far can be a dead end", "A wall in the way", "When to keep the weaker ones"]);
  // The loop is the stage's, and the line marked in it is the choice of the candidate a round starts from.
  assert.match(trouble.figure, /<span class="is-listed">\s*parent = choose\(kept\)<\/span>/);
  // The floor is the figure's own, still: the same wall, and the same two places.
  assert.equal(wall.figure, floorPlan());
  assert.ok(flowMarkup("evolve").includes(floorPlan()));
  for (const name of ["Mail room", "Printer", "Wall"]) assert.ok(floorPlan().includes(`>${name}<`), name);
  // The rule is said before the first score, and every score on the page follows from it.
  assert.match(wall.note, /A move stops at a wall or at the edge\. From 100%, the score loses 10 for each square still left to the mail room, counted as if there were no wall, and 1 for each move\./);
  for (const n of numbers) {
    const { moves, end, score, from } = candidates[n];
    assert.deepEqual([walk(moves), scored(end, moves.length)], [end, score], `candidate ${n}`);
    assert.deepEqual(moves.slice(0, -1), from ? candidates[from].moves : [], `candidate ${n} adds one move`);
  }
});

test("the page keeps to one problem and to the stage's words", () => {
  // Nothing on it, above Go deeper, is of the packing rule (example 62), whose own section is in the chapter.
  const film = ["parts", "best"].flatMap((keeps) => events("evolve", { keeps }).events.map((event) => [event.label, event.note]));
  const page = JSON.stringify([lesson.summary, lesson.resources, lesson.takeaway, lesson.concepts, captions, film,
    leadSections("evolve").map(({ title, sub, text, note }) => [title, sub, text, note])]);
  assert.doesNotMatch(page, /\bpack|uploads?\b|first fit|best fit|\bMB\b|lower bound/i);
  assert.ok(lesson.moreExamples.some((item) => item.example.endsWith("examples.62_evolve_program")));
  // What is tried is a candidate; the code's own names for it and for a part of the floor stay in the code card.
  assert.doesNotMatch(page, /\bchild(ren)?\b|\bparents?\b|\belites?\b|\bcells?\b|\bgrid\b|\blineage\b|\bsearch(es)?\b/);
  assert.match(lesson.codeAbout, /`Elites` calls a part of the floor a cell, and the candidate it keeps there an elite\./);
  // The scripted proposer and what its run cannot show are said once, under the figure.
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["flow"]);
  assert.match(lesson.resources[0].note, /^A scripted model plays .* never that a model improves this way\.$/);
  assert.equal(page.match(/scripted/gi).length, 1);
});

test("the figure plays the two loops on one floor, and every number a sentence says is the run's", () => {
  assert.deepEqual(flowStages("evolve").map((stage) => stage.name), ["Only the best", "The best of each part"]);
  // The ring of the stage's four parts stands beside the floor, and a part's panel holds what the part holds.
  for (const name of ["Proposer", "Candidate", "Grader", "Archive", "The Floor", "A Round Can Start From"])
    assert.match(flowMarkup("evolve"), new RegExp(`>${name}</(span|div)>`), name);
  const { rounds, ends } = EVOLVE_RUN.best;
  const facts = new Set([...numbers, rounds - 1, ...Object.values(candidates).map((each) => `${each.score}%`)].map(String));
  for (const caption of captions)
    for (const [number] of caption.matchAll(/\d+%?/g)) assert.ok(facts.has(number), `${number} in "${caption}"`);
  // The candidate in hand stands on the floor as its whole path, one move to a line, and nothing else does; the scores
  // of earlier ends may stay. The step that is stuck names all of them, over candidate 1's path, and the last step
  // draws the whole way in one line.
  for (const [n, state] of frames.entries()) {
    const face = Number(state.things.who.is.match(/face-(\d+)/)[1]), inHand = numbers[face] ?? 1;
    const drawn = [...numbers.map((m) => `move${m}`), "whole"].filter((lane) => !state.hide.includes(lane));
    assert.deepEqual(drawn, n === frames.length - 1 ? ["whole"] : lineOf(inHand).map((m) => `move${m}`), captions[n]);
  }
  // Where else the first loop's changes end, each with the score the rule gives a route of two moves that ends there.
  const stuck = frames[at("None of 40 changes")];
  for (const [end, score] of Object.entries(ends)) {
    assert.ok(stuck.things[`e${end.replace(",", "")}`].show, end);
    assert.equal(score, scored(end.split(",").map(Number), 2), end);
    assert.ok(score < candidates[1].score);
  }
  assert.deepEqual([stuck.tag, stuck.metrics.round[0], stuck.metrics.best[0]], ["problem", String(rounds), "79%"]);
});

test("the first loop never starts from candidate 9, and the second gets to the mail room through it", () => {
  const first = frames.filter((state) => state.stage === "Only the best");
  const second = frames.filter((state) => state.stage === "The best of each part");
  // Both loops are sent the same candidate 9. The first lists candidate 1 alone, whatever comes.
  assert.ok(first.slice(1).every((state) => shown(state, rows).join() === "k1"));
  assert.equal(frames[at("It scores less than the best")].things.s9.is, "is-stopped");
  // The second keeps one candidate for each part of the floor: as many rows as tinted parts, each part once.
  const part = ([x, y]) => `${Math.floor(x / 2)},${Math.floor(y / 2)}`;
  for (const state of second.slice(1)) {
    const kept = shown(state, rows).map((key) => Number(key.slice(1)));
    assert.equal(new Set(kept.map((n) => part(candidates[n].end))).size, kept.length, state.caption);
    assert.equal(shown(state, ["room1", "room9", "room12", "room17"]).length, kept.length, state.caption);
  }
  assert.deepEqual(shown(second.at(-1), rows), ["k1", "k9", "k12", "k17"]);
  // Keeping candidate 9 is what repairs the loop, and the mark holds to the end.
  const keeps = at("Nothing better ends in its part");
  assert.ok(!frames[keeps - 1].things.k9.show && frames[keeps].things.k9.show);
  assert.deepEqual(frames.map((state) => state.tag), frames.map((_, n) => (n === at("None of 40 changes") ? "problem" : n >= keeps ? "fix" : "")));
  // The way to the mail room is a line through candidate 9, whose score is under half the last one's.
  assert.deepEqual(lineOf(17), [1, 9, 11, 12, 17]);
  assert.deepEqual(candidates[17].end, squareOf("M"));
  assert.ok(candidates[9].score < candidates[17].score / 2);
  assert.ok(numbers.every((n) => n === 9 || candidates[n].score > candidates[9].score), "and it is the weakest of all");
  assert.match(captions.at(-1), /through candidate 9, at less than half the best score/);
  // A candidate comes after the one it starts from, and a round goes round the ring: written, tried, scored, filed.
  for (const n of [11, 12, 17]) {
    const state = frames[at(`Candidate ${n} `)];
    for (const lane of ["writes", "tried", "score", `move${n}`]) assert.ok(state.active.includes(lane), `${n}: ${lane}`);
    assert.ok(state.things[`k${n}`].show && !frames[at(`Candidate ${n} `) - 1].things[`k${n}`].show);
  }
});

test("the table says how many more runs of each loop arrive, and where keeping the weaker ones does not pay", () => {
  const when = leadSections("evolve")[2], { of, best, parts, length } = EVOLVE_RUN.seeds;
  const cells = [...when.figure.matchAll(/<tr><th[^>]*>(?:<span>)?([^<]+)(?:<\/span>)?<\/th><td[^>]*>(?:<span>)?([^<]+)/g)].map(([, name, runs]) => [name, runs]);
  assert.deepEqual(cells, [["Only the best", `${best} of ${of}`], ["The best of each part of the floor", `${parts} of ${of}`],
    ["The best of each length of code", `${length} of ${of}`]]);
  assert.match(when.sub, new RegExp(`\\b${of} more times\\b`));
  assert.match(when.note, /Where each step toward the goal scores higher, changing only the best is enough\.$/);
});

test("the film plays each loop to the end of its tokens, from the candidates it may start from", () => {
  const sum = (list) => list.reduce((total, n) => total + n, 0);
  for (const [keeps, ends] of [["parts", "best: candidate 17, 95%"], ["best", "best: candidate 1, 79%"]]) {
    const { events: played } = events("evolve", { keeps }), last = played.at(-1);
    assert.equal(last.label, ends);
    assert.equal(sum(last.bars.tokens.map((part) => part.size)), sum(TOKENS[keeps]));
    // The next request, as large as the last, would pass the allowance.
    assert.ok(sum(TOKENS[keeps]) <= ALLOWANCE && sum(TOKENS[keeps]) + TOKENS[keeps].at(-1) > ALLOWANCE, keeps);
    assert.equal(last.bars.tokens.length, TOKENS[keeps].length);
    // A copy is refused before it runs, by the line that looks for one: its row is a step, never a call.
    const copies = played.filter((event) => event.label.endsWith("refused before a run"));
    assert.ok(copies.length >= 2 && copies.every((event) => event.kind !== "call" && event.line === 3));
    // Each candidate a round can start from takes its row with the score the film's list gives it.
    for (const event of played) for (const part of event.bars.open)
      assert.match(part.label, new RegExp(`^(\\d+) · ${KEPT[part.of].score}%$`));
  }
  const open = (keeps) => events("evolve", { keeps }).events.at(-1).bars.open.map((part) => part.of);
  assert.deepEqual(open("best"), [1]);
  assert.deepEqual(open("parts"), [1, 9, 12, 17, 28, 38]);
  // The film and the figure tell of the same candidates.
  for (const n of numbers) {
    const { from, score, moves } = candidates[n];
    assert.deepEqual([KEPT[n].from, KEPT[n].score, KEPT[n].adds], [from, score, moves.at(-1)], `candidate ${n}`);
  }
  assert.equal(TOKENS.best.length, EVOLVE_RUN.best.rounds);
});
