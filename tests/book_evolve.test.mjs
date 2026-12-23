import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ALLOWANCE, CHILDREN, REQUESTS } from "../book/learn/film-evolve.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";
import { events } from "../book/learn/films.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { emphasis, plain } from "../book/learn/text.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = course.lessons.find((item) => item.id === "evolve");
const block = (kind, title) => lesson.resources.find((item) => item.kind === kind && (!title || item.title.startsWith(title)));
const spec = lessonDiagrams.evolve;
const frames = spec.stages.flatMap((stage) => stage.frames);
const at = (words) => lessonDiagramState("evolve", frames.findIndex((frame) => frame.caption.includes(words))).cells;
const end = lessonDiagramState("evolve", Infinity).cells;
const total = (pairs) => pairs.reduce((sum, [sent, diff]) => sum + sent + diff, 0);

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
  assert.match(frames[0].caption, /\*\*first fit\*\*/);
  // The score is the bound over the uploads, never the other way: the seed's 388 over 420 is the archive's first
  // 92.4%, and c5's 388 over 416 the specimen's 93.3%.
  const cells = [...task.figure.matchAll(/<tr><th[^>]*>([^<]+)<\/th><td[^>]*><span>([^<]+)<\/span><\/td><td[^>]*><span>([^<]+)<\/span>/g)]
    .map((match) => match.slice(1));
  const [[, bound], [seed, uploads, score]] = cells;
  assert.equal(seed, "First fit, the seed: the program the search starts from");
  const share = (over, under) => `${(Math.round(over / under * 1000) / 10).toFixed(1)}%`;
  assert.equal(score, `${bound} ÷ ${uploads} = ${share(bound, uploads)}`);
  assert.equal(frames.map((_, index) => lessonDiagramState("evolve", index).cells.best.status)[0], `c0 · ${share(bound, uploads)}`);
  const specimen = block("specimen").parts.flatMap((part) => part.lines ?? []).map(plain).join(" ");
  const [, used, over, best] = specimen.match(/counts (\d+) uploads for a bound of (\d+): ([\d.]+%)/);
  assert.equal(over, bound);
  assert.equal(best, share(over, used));
  // One problem: the page keeps to the scans, and MAP-Elites' route past a wall stays in its own example.
  assert.ok(!JSON.stringify(lesson.resources).includes("mail room"));
  assert.ok(lesson.moreExamples.some((item) => item.example.endsWith("examples.71_map_elites")));
  // The grader the subtitle names comes right after the figure.
  const at = lesson.resources.findIndex((item) => item.kind === "diagram");
  assert.equal(lesson.resources[at + 1].title, "A loose grader, and the hardened one");
  // The specimen says what a candidate is, its name, what the code calls it and the archive before it shows one; the
  // note under the rule names no candidate, since none is drawn yet. An evolved program is a candidate on every part
  // of the page a reader sees, never a child.
  // It says so in two paragraphs: the candidate and its name first, then the archive, the lineage and the tokens.
  const [named, kept] = block("specimen").text;
  assert.match(named,
    /^Each model request proposes one \*\*candidate\*\*: its parent’s program with one diff to the evolve block\. Candidates are named c1, c2, … in order, and the code calls each a child\.$/);
  assert.match(kept, new RegExp(String.raw`^The \*\*archive\*\* keeps every candidate the grader kept, and the `
    + String.raw`\*\*lineage\*\* file lists every candidate, kept or refused\.`));
  assert.ok(lessonResourcesMarkup(lesson).includes(`<p>${emphasis(kept)}</p>`));
  // The hardened grader hides the search's records, which the page names as the lineage glossed there, and the token
  // count, as examples/62_evolve_program.py keeps lineage.jsonl and tokens.db in the directory the sandbox hides.
  assert.ok(block("comparison").rows.find(([name]) => name === "The grader’s files")[2]
    .includes("So are the lineage and token count"));
  const seen = JSON.stringify([lesson.resources, lesson.takeaway, lesson.concepts, leadSections("evolve"),
    spec.title, frames.map((frame) => [frame.caption, frame.during ?? ""]),
    events("evolve").events.map((event) => [event.label, event.note]),
    events("evolve").phases.map((phase) => [phase.title, phase.takeaway])]);
  assert.deepEqual(seen.match(/\b[Cc]hild(ren)?\b/g), ["child"]);
  assert.doesNotMatch(rule.note, /\bc\d/);
  // AlphaEvolve's four parts stand at the lesson's end, after its idea, each a piece of Search.
  assert.ok(!lesson.resources.some((item) => /AlphaEvolve/.test(item.title ?? "")));
  const parts = leadSections("evolve").find((section) => section.title === "AlphaEvolve’s four parts");
  for (const name of ["Prompt sampler", "LLMs", "Evaluators", "Program database"])
    assert.ok(parts.figure.includes(`>${name}</th>`), name);
});

test("a child is proposed, then graded in the sandbox stage by stage, and only what the grader scores is kept", () => {
  assert.deepEqual(spec.stages.map((stage) => stage.name), ["Propose", "Evaluate", "Archive", "Held-out", "Exploit caught"]);
  const lane = (id) => spec.rows[spec.cells.find((cell) => cell.id === id).row].name;
  // Each child runs after its diff: the smoke test, and only then the search split.
  for (const child of ["c1", "more"]) {
    const [propose, smoke, search] = ["propose", "smoke", "search"].map((step) => spec.cells.find((cell) => cell.id === `${step}-${child}`));
    assert.deepEqual([lane(propose.id), lane(smoke.id), lane(search.id)], ["Model", "Smoke Test", "Search Split"]);
    assert.ok(propose.column < smoke.column && smoke.column < search.column, child);
  }
  // The cascade: c3 is refused at the smoke test, so it has no run on the search split and never reaches the archive.
  assert.equal(at("no packings")["smoke-c3"].tone, "bad");
  assert.ok(!spec.cells.some((cell) => cell.id === "search-c3"));
  assert.equal(at("no packings").best.status, "c1 · 92.6%");
  // The archive's best follows the example: the seed, then c1, then c5; c3 never changes it.
  const bests = frames.map((_, index) => lessonDiagramState("evolve", index).cells.best.status);
  assert.deepEqual([...new Set(bests)], ["c0 · 92.4%", "c1 · 92.6%", "c5 · 93.3%"]);
  const c1 = CHILDREN.find((child) => child.id === "c1");
  const c5 = CHILDREN.find((child) => child.id === "c5");
  assert.deepEqual([end["search-c1"].status, end["search-more"].status], [c1.kept, c5.kept]);
  // Seven more children, of which two copy earlier code and never run: five pass the smoke test. The figure says so
  // before the five run, so 7 diffs and 5 valid never read as two smoke-test failures.
  const more = CHILDREN.slice(3);
  assert.equal(more.length, 7);
  const copies = more.filter((child) => child.refused?.startsWith("archive")).length;
  assert.equal(`${more.length} diffs`, end["propose-more"].status);
  assert.equal(`${more.length - copies} valid`, end["smoke-more"].status);
  const told = frames.findIndex((frame) => frame.caption.includes("copy earlier code"));
  assert.ok(told >= 0 && told < frames.findIndex((frame) => frame.changes["smoke-more"]?.status.endsWith("valid")));
  assert.match(frames[told].caption, new RegExp(`${["zero", "one", "two", "three"][copies]} copy earlier code`));
  // While the five run, the smoke test's bar counts them, so it never reads as all seven running.
  assert.equal(lessonDiagramState("evolve", told).cells["smoke-more"].status, `${more.length - copies} running`);
  // The runs are the sandbox's, the held-out run too; the search keeps the archive in its own process. x1 is
  // scripted, so it has no request on the model's row.
  const group = (name) => spec.groups.find((item) => item.name === name).rows.map((row) => spec.rows[row].name);
  assert.deepEqual(group("Sandbox"), ["Smoke Test", "Search Split", "Held-Out"]);
  assert.deepEqual(group("Search"), ["Archive"]);
  const x1 = spec.cells.filter((cell) => cell.title === "x1").map((cell) => spec.rows[cell.row].name);
  assert.deepEqual(x1, ["Smoke Test"]);
});

test("every child the example proposes stands on a bar of the model's row, and a shared bar shows the best of its children", () => {
  // A bar's title names its children: "c1, c2", "c3" or "c4–c10".
  const named = (title) => title.split(", ").flatMap((part) => {
    const [first, last = first] = part.split("–").map((id) => Number(id.slice(1)));
    return Array.from({ length: last - first + 1 }, (_, i) => `c${first + i}`);
  });
  const proposed = spec.cells.filter((cell) => spec.rows[cell.row].name === "Model");
  assert.deepEqual(proposed.flatMap((cell) => named(cell.title)), CHILDREN.map((child) => child.id));
  // c1 and c2 share their bars: two diffs, two valid packings, and c1's 92.6%, the better of the two.
  const first = CHILDREN.slice(0, 2);
  assert.deepEqual(first.map((child) => child.from), ["c0", "c0"]);
  assert.deepEqual(["propose-c1", "smoke-c1"].map((id) => end[id].status), ["2 diffs", "2 valid"]);
  const best = first.map((child) => Number.parseFloat(child.kept)).sort((a, b) => b - a)[0];
  assert.equal(end["search-c1"].status, `${best}%`);
  assert.ok(frames.some((frame) => frame.caption.includes(`c2, worst fit, gets ${first[1].kept}`)));
});

test("the winner is checked on held-out instances only after the search, and the exploit is refused", () => {
  const held = frames.findIndex((frame) => "held" in frame.changes);
  assert.ok(held > frames.findIndex((frame) => frame.changes.best?.status === "c5 · 93.3%"));
  assert.equal(end.held.status, "93.4%");
  assert.match(frames[held].caption, /\*\*24 instances\*\* the search never saw/);
  // The exploit the loose grader would accept is refused by the hardened one, with the load the example prints.
  assert.deepEqual([end["smoke-x1"].tone, end["smoke-x1"].status], ["bad", "10.02 MB"]);
  const table = block("comparison", "A loose grader");
  const rows = Object.fromEntries(table.rows.map(([name, loose, hardened]) => [name.split(":")[0], [loose, hardened]]));
  for (const exploit of ["x1", "x2"]) {
    assert.match(rows[exploit][0], /^\*\*Accepted\b/, exploit);
    assert.match(rows[exploit][1], /^\*\*Refused\.\*\* At the smoke test: /, exploit);
  }
  assert.match(rows.x1[0], /93\.5%/);
  assert.match(rows.x1[1], new RegExp(`upload 1 holds ${end["smoke-x1"].status.replace(".", "\\.")}\\.$`));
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
    const run = events("evolve", { search });
    const last = run.events.at(-1);
    assert.equal(last.bars.tokens.reduce((sum, part) => sum + part.size, 0), total(REQUESTS[search]), search);
    assert.equal(last.counter.value, `${total(REQUESTS[search]).toLocaleString("en-US")} tokens`, search);
  }
  const run = events("evolve", { search: "evolution" }).events;
  run.forEach((event, index) => {
    if (event.label.startsWith("refused at archive")) assert.notEqual(run[index + 1].kind, "call", event.label);
  });
});
