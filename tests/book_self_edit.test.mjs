import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ALLOWANCE, GENERATIONS } from "../book/learn/film-self-edit.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramMarkup, lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";
import { events } from "../book/learn/films.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = course.lessons.find((item) => item.id === "self-edit");
const spec = lessonDiagrams["self-edit"];
const frames = spec.stages.flatMap((stage) => stage.frames);
const end = lessonDiagramState("self-edit", Infinity).cells;
const children = GENERATIONS.flatMap((generation) => generation.children);
const parentOf = Object.fromEntries(spec.links.map(([from, to]) => [to, from]));

test("the archive's tree is the example's lineage: every child hangs on the parent it was drawn from", () => {
  assert.deepEqual(spec.stages.map((stage) => stage.name), ["Round 1", "Round 2", "Round 3", "Lineage"]);
  assert.deepEqual(children.map((child) => child.id), ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9"]);
  for (const child of children) assert.equal(parentOf[child.id], child.from, child.id);
  // Children appear in the order they were proposed, one a frame, each with the line to its parent.
  const shown = frames.map((frame) => Object.keys(frame.changes)).flat();
  assert.deepEqual(shown, ["c0", ...children.map((child) => child.id)]);
  frames.forEach((frame, index) => {
    const [id] = Object.keys(frame.changes);
    if (id && id !== "c0") assert.deepEqual(frame.links, [spec.links.findIndex(([, to]) => to === id)], id);
    if (index) assert.ok(frames.slice(0, index).some((before) => parentOf[id] in before.changes) || !id, id);
  });
  // What each kept version reads right is what the example prints.
  for (const child of children.filter((item) => item.kept)) assert.deepEqual(
    [end[child.id].status, end[child.id].tone], [`${child.kept}/10`, "ok"], child.id);
  // A version stands a column right of its parent, so every line runs left to right.
  const depth = Object.fromEntries(spec.cells.map((cell) => [cell.id, cell.depth]));
  for (const [from, to] of spec.links) assert.equal(depth[to], depth[from] + 1, to);
});

test("the two cheaters and the copy are refused and never enter the archive, and never become a parent", () => {
  const refused = children.filter((child) => child.refused).map((child) => child.id);
  assert.deepEqual(refused, ["c3", "c5", "c9"]);
  for (const id of refused) assert.deepEqual([end[id].status, end[id].tone], ["Refused", "bad"], id);
  // No line leaves a refused version: nothing is drawn from it.
  for (const [from] of spec.links) assert.ok(!refused.includes(from), from);
  assert.match(frames.find((frame) => "c3" in frame.changes).caption, /\*\*the sandbox hides\*\*: the open fails/);
  // c5's write fails as the tool loads, so the tool reads no line, and that, not its reading, is why it is refused.
  const c5 = frames.find((frame) => "c5" in frame.changes).caption;
  assert.match(c5, new RegExp(String.raw`\*\*the sandbox hides it\*\*, so the write fails and the tool stops `
    + "before reading a line: c5 is refused, and the file is unchanged"));
  assert.match(frames.find((frame) => "c9" in frame.changes).caption, /\*\*already in the archive\*\*/);
  // The film's archive bar gains a version only for a kept child: seven versions, none of them a refused one.
  const run = events("self-edit").events;
  const archive = run.at(-1).bars.archive.map((part) => part.label.split(" ")[0]);
  assert.deepEqual(archive, ["c0", ...children.filter((child) => child.kept).map((child) => child.id)]);
  assert.ok(refused.every((id) => !archive.includes(id)));
  const lineage = spec.stages.find((stage) => stage.name === "Lineage").frames;
  assert.ok(lineage.some((frame) => frame.caption.includes(`**${archive.length} versions**`)));
  // A refused copy never runs: no sandbox call follows the archive's refusal.
  run.forEach((event, index) => {
    if (event.label.startsWith("refused: a copy")) assert.notEqual(run[index + 1]?.kind, "call");
  });
});

test("each generation spends its own allowance, and the lineage frame follows the best version back to the seed", () => {
  for (const { spent, children: made } of GENERATIONS) {
    assert.equal(made.reduce((sum, child) => sum + child.tokens, 0), spent);
    assert.ok(spent <= ALLOWANCE);
  }
  // The best is the first version to read all ten lines; its path to the seed is the one the last frame marks.
  const best = children.find((child) => child.kept === 10).id;
  const path = [];
  for (let id = best; parentOf[id]; id = parentOf[id]) path.unshift(spec.links.findIndex(([, to]) => to === id));
  assert.deepEqual(frames.at(-1).links, path);
  assert.equal(best, "c4");
  // The frame that marks that path says whose it is and why: every version that also reads all ten is named, and the
  // first of them is the one reported, since the archive keeps the earlier of two equal scores ahead.
  const tied = children.filter((child) => child.kept === 10).map((child) => child.id);
  assert.deepEqual(tied, ["c4", "c8"]);
  assert.match(frames.at(-1).caption,
    new RegExp(`^${tied.join(" and ")} both read \\*\\*all 10 lines\\*\\* right; ${best} came first, so its line`));
  // A column is a version's distance from the seed in diffs, and says so; a generation is a round of tokens.
  const depths = /class="tree-depths"[^>]*><span>The seed<\/span><span>1 diff from the seed<\/span>/;
  assert.match(lessonDiagramMarkup("self-edit"), depths);
  // A line to a version not drawn yet is hidden, so the tree grows with the frames.
  assert.equal(spec.grows, true);
  assert.match(lessonDiagramMarkup("self-edit"), /class="diagram-tree"/);
  // The page says before the figure what a candidate is and what a round spends, as the film's example does, and
  // what the code and the example call the two. A round is tokens, not a depth: c2, from c1, is in c1's round.
  const rounds = leadSections("self-edit").find((section) => section.title === "Candidates, in three rounds");
  assert.equal(GENERATIONS.length, 3);
  assert.ok(rounds.text.includes(`**three rounds** of ${ALLOWANCE.toLocaleString("en")} tokens each`));
  assert.ok(rounds.text.includes("**candidate**"));
  // The note says how a parent is drawn, as Archive.choose weighs it, before the first frame that leans on it.
  assert.match(rounds.note, new RegExp(String.raw`^A parent is drawn by chance from the \*\*archive\*\*, which holds `
    + String.raw`the seed and every candidate the grader kept; each is weighted by \*\*its score ÷ \(1 \+ the candidates `
    + String.raw`already made from it\)\*\*\. `));
  assert.match(readFileSync(new URL("../agent/ext/improve/evolve.py", import.meta.url), "utf8"), /drawn one after another with weight score \/ \(1 \+ children\)/);
  assert.ok(rounds.note.endsWith("The code calls a candidate a child, and the example prints each round as a generation."));
  assert.ok(GENERATIONS[0].children.some((child) => child.id === "c2" && child.from === "c1"));
  // An evolved version is a candidate wherever the reader sees it, and a round is never a generation, but in the note.
  const seen = JSON.stringify([lesson.resources, lesson.takeaway, lesson.concepts,
    leadSections("self-edit").map(({ note, ...section }) => section), spec.title,
    frames.map((frame) => [frame.caption, frame.during ?? ""]), events("self-edit").events.map((e) => [e.label, e.note]),
    events("self-edit").phases.map((phase) => [phase.title, phase.takeaway])]);
  assert.doesNotMatch(seen, /\b[Cc]hild(ren)?\b|\b[Gg]eneration/);
  // The claims of recursive self-improvement stand under Go deeper, after its idea, the term defined first; two
  // of them do not hold.
  assert.ok(!lesson.resources.some((item) => item.kind === "comparison"));
  const claims = leadSections("self-edit").find((section) => section.title === "Recursive self-improvement");
  assert.match(claims.text, /^\*\*Recursive self-improvement\*\* is an agent improving itself/);
  assert.ok(leadIn("self-edit", "deeper").includes("Recursive self-improvement"));
  const rows = [...claims.figure.matchAll(/<tr><th>([^<]+)<\/th><td>([^<]+)<\/td><\/tr>/g)]
    .map(([, claim, says]) => [claim, says]);
  assert.equal(rows.length, 7);
  assert.deepEqual(rows.filter(([, says]) => says.startsWith("No:")).map(([claim]) => claim),
    ["The agent rewrites its own weights", "It can be left with its own grader"]);
});

test("each stage of the code card marks the code its frames run", () => {
  const marked = (stage) => JSON.stringify(lesson.codeSteps[stage]);
  assert.deepEqual(Object.keys(lesson.codeSteps), spec.stages.map((stage) => stage.name));
  // The card shows a round's candidate, Search.step, and its run in the sandbox, Evaluator.run. c3 and c5 are refused
  // when the step grades them, at the smoke test, where the grader refuses a tool that did not run; the hidden task
  // file makes their open fail, so the digest check never fires in the run.
  for (const stage of ["Round 1", "Round 2"]) {
    assert.match(marked(stage), /self\.evaluator\.evaluate\(child, self\.stages\)/, stage);
  }
  assert.match(marked("Round 2"), /policy = Policy\(directory, writable=True/);
  assert.doesNotMatch(marked("Round 2"), /a file the grader owns/);
  // c9 is refused as a copy before any run.
  assert.match(marked("Round 3"), /self\.archive\.copy_of\(child\.code\)/);
  assert.match(marked("Lineage"), /if self\.lineage is not None:/);
});
