// Search Indexes shows what examples/58_search_index.py prints: how BM25, vectors and their fusion score one chunk,
// where each of four indexes ranks the answers to five July questions, and what a chunk's context adds. The figure's
// and the film's numbers are checked here against the example run for real, and against the formulas of
// agent/ext/memory/indexes.py: reciprocal rank fusion adds 1 / (60 + rank), and a vector's score is its cosine.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CONTEXT, HANDBOOK, HITS, QUESTIONS, answerRank, parseHit } from "../book/learn/film-indexes.mjs";
import { events } from "../book/learn/films.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { CHUNKS, CONCEPTS, HANDBOOK as HANDBOOK_TEXT, HOW, INDEXES as TABS, cosine, embed, explain, searchDemoMarkup,
  words } from "../book/learn/search-demo.mjs";
import { plain } from "../book/learn/text.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = course.lessons.find((item) => item.id === "indexes");
const resource = (title) => lesson.resources.find((block) => block.title === title);
const part = (block, label) => block.parts.find((item) => item.label.startsWith(label)).lines.map(plain);
const INDEXES = ["bm25", "vectors", "hybrid", "contextual"];
const ORDINAL = { 1: "1st", 2: "2nd", 3: "3rd" };
const list = (items) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const ARTICLE = "https://www.anthropic.com/news/contextual-retrieval";

// The examples run offline with the standard library; python3 is skipped only where it is missing.
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 30000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// The example's output, read back: the handbook's size, the context it shows, and for each question its answer,
// the toy vectors and each index's hits; then where each index ranks each answer.
function run() {
  const out = python(["-m", "examples.58_search_index"]);
  if (out === null) return null;
  const lines = out.split("\n");
  const [, chunks, words] = lines[0].match(/^handbook\.md: (\d+) chunks, (\d+) words$/);
  const [, requests, withContexts] = lines[1].match(/^contexts: (\d+) requests, .*; (\d+) words with them$/);
  const [, id, text] = lines[2].match(/^ {2}(\S+) {2}(.+)$/);
  const context = lines[3].replace(/^ {2}context: /, "");
  const questions = [];
  for (let at = 5; lines[at]?.endsWith("?"); at += 8) {
    const hits = Object.fromEntries(lines.slice(at + 3, at + 7).map((line) => {
      const [, name, rest] = line.match(/^ {2}(\S+) +(.*)$/);
      return [name, rest.split(/ {2}(?=handbook)/)];
    }));
    const [, answer, answerText] = lines[at + 1].match(/^ {2}answer: (\S+) {2}(.+)$/);
    const [, asked, chunk] = lines[at + 2].match(/^ {2}vectors: question (.+); answer (.+)$/);
    questions.push({ question: lines[at], answer, answerText, vectors: { asked, chunk }, hits });
  }
  const table = lines.slice(lines.indexOf("where each index ranks the answer") + 2);
  const ranks = table.slice(0, questions.length).map((line) => line.trim().split(/\s+/).slice(-4));
  const found = table[questions.length].trim().split(/\s+/).slice(-4);
  return { chunks: +chunks, words: +words, requests: +requests, withContexts: +withContexts, id, text, context,
    questions, ranks, found };
}
const printed = run();

test("the film and the page hold what the example prints", { skip: printed === null && "python3 is missing" }, () => {
  assert.deepEqual([HANDBOOK.chunks, HANDBOOK.words, HANDBOOK.withContexts],
    [printed.chunks, printed.words, printed.withContexts]);
  assert.equal(printed.requests, printed.chunks, "one request writes each chunk's context");
  assert.deepEqual(CONTEXT, { id: printed.id, text: printed.text, context: printed.context });
  assert.deepEqual(QUESTIONS.map(([question, answer, text]) => [question, answer, text]),
    printed.questions.map(({ question, answer, answerText }) => [question, answer, answerText]));
  for (const index of INDEXES) assert.deepEqual(HITS[index], printed.questions.map(({ hits }) => hits[index]), index);
  // The table on the page is the table the example prints, and so is the count under it.
  const table = resource("Where each index ranks the answer");
  assert.deepEqual(table.columns.slice(1), ["BM25", "Vectors", "Hybrid", "Contextual"]);
  assert.deepEqual(table.rows.map(([question]) => question), QUESTIONS.map(([question]) => question));
  assert.deepEqual(table.rows.map((row) => row.slice(1).map(plain)),
    printed.ranks.map((row) => row.map((rank) => ORDINAL[rank] ?? "not found")));
  assert.deepEqual(table.footer.slice(1), printed.found.map((count) => count.replace("/", " of ")));
  // The demo opens on the cab question, and its tabs give the example's scores for it and the taxi passage.
  const [cab] = printed.questions;
  assert.equal(QUESTIONS[0][0], cab.question);
  const said = (index) => plain(explain(index, cab.question));
  const bm25 = parseHit(cab.hits.bm25[answerRank("bm25", 0) - 1]);
  const [top] = cab.hits.bm25.map(parseHit);
  const passage = (id) => HANDBOOK_TEXT.split("\n")[Number(id.split(":")[1]) - 1];
  const shares = (id) => list([...new Set(words(cab.question))].filter((word) => words(passage(id)).includes(word)));
  assert.equal(said("bm25"), `BM25 ranks the answer, ${cab.answer}, ${ORDINAL[answerRank("bm25", 0)]}: it shares `
    + `${shares(cab.answer)} with the question, while ${top.id} shares ${shares(top.id)}, for ${top.score} against `
    + `${bm25.score}.`);
  // The vectors name the concepts the passage and the question both name, then, in a sentence of its own, the one each
  // names alone, as the example prints them (R23).
  const concepts = (line) => line.split(", ").map((pair) => pair.split(" ")[0]);
  const [question, chunk] = [concepts(cab.vectors.asked), concepts(cab.vectors.chunk)];
  const of = (names, other, keep) => list(names.filter((name) => other.includes(name) === keep));
  assert.ok(said("vectors").includes(`it and the question both name a ${of(chunk, question, true)}. It also names a `
    + `${of(chunk, question, false)}, and the question a ${of(question, chunk, false)}, so the cosine is `
    + `${parseHit(cab.hits.vectors[0]).score}.`), said("vectors"));
  // A fused score is read from its places: where the two rankings put the passage, then the sum they make.
  const fused = parseHit(cab.hits.hybrid[0]).score;
  assert.ok(said("hybrid").includes(`it is ${ORDINAL[answerRank("bm25", 0)]} by BM25 and ${
    ORDINAL[answerRank("vectors", 0)]} by Vectors, so `) && said("hybrid").endsWith(` = ${fused}.`), said("hybrid"));
  // The second section's context is the one the example's model wrote, in front of the passage's own text.
  const [, with_] = resource("One passage, without and with its context").parts;
  assert.deepEqual(with_.lines.slice(0, 2).map(plain), [printed.context, printed.text]);
  assert.match(printed.questions[2].hits.contextual[0], /^handbook\.md:17 \S+ \(bm25 1, vectors 1\)$/);
  // The page opens on what Retrieval's search misses: the demo's first question, whose answer BM25 puts where the
  // opening says, since each says the ride in a word the other lacks.
  const [opening, way] = leadSections("indexes");
  assert.ok(plain(opening.text).startsWith(`Asked “${cab.question}”`), opening.text);
  assert.ok(opening.text.includes(`only **${ORDINAL[answerRank("bm25", 0)]}**`), opening.text);
  const [asks, answers] = [words(cab.question), words(cab.answerText)];
  assert.ok(opening.text.endsWith("the question says cab while the answer says taxis."));
  assert.deepEqual([asks.includes("cab"), asks.includes("taxis"), answers.includes("cab"), answers.includes("taxis")],
    [true, false, false, true]);
  // Then the way out, over the same passages and questions the demo has.
  assert.ok(way.text.startsWith("A **search index** ") && plain(way.text).includes(
    `the ${printed.chunks} sentences of an expense handbook`));
  assert.ok(way.note.includes("the five questions") && printed.questions.length === 5 && TABS.length === 4);
  assert.equal(CHUNKS.length, printed.chunks);
});

test("a score is what the runtime's formulas give: a cosine, and 1 / (60 + rank) for each ranking", () => {
  // The demo's cosine for the cab question is the cosine of the two vectors, worked out here, and the film's.
  const [question, , answer] = QUESTIONS[0];
  const [a, b] = [embed(question), embed(answer)];
  const norm = (v) => Math.sqrt(v.reduce((sum, x) => sum + x * x, 0));
  const worked = (a.reduce((sum, x, at) => sum + x * b[at], 0) / norm(a) / norm(b)).toFixed(2);
  assert.equal(cosine(a, b).toFixed(2), worked);
  assert.ok(plain(explain("vectors", question)).includes(`the cosine is ${worked}`));
  assert.equal(parseHit(HITS.vectors[0][0]).score, worked);
  // The fused score adds one term for each ranking the chunk is in, at the ranks BM25 and the vectors gave it.
  const [, bm25Rank, vectorRank] = HITS.hybrid[0][0].match(/\(bm25 (\d), vectors (\d)\)$/).map(Number);
  assert.equal(bm25Rank, answerRank("bm25", 0));
  assert.equal(vectorRank, answerRank("vectors", 0));
  const fused = (1 / (60 + bm25Rank) + 1 / (60 + vectorRank)).toFixed(4);
  const sum = `1 / (60 + ${bm25Rank}) + 1 / (60 + ${vectorRank}) = ${fused}`;
  assert.ok(plain(explain("hybrid", question)).includes(sum));
  assert.equal(parseHit(HITS.hybrid[0][0]).score, fused);
  // Every fused hit the film holds adds up the same way.
  for (const index of ["hybrid", "contextual"])
    for (const hits of HITS[index])
      for (const hit of hits) {
        const terms = [...hit.matchAll(/(?:bm25|vectors) (\d)/g)].map(([, rank]) => 1 / (60 + Number(rank)));
        assert.equal(parseHit(hit).score, terms.reduce((total, term) => total + term, 0).toFixed(4), hit);
      }
});

test("the film plays each index's run: what it finds first, and how many answers it finds", () => {
  for (const index of INDEXES) {
    const { events: run } = events("indexes", { index });
    const searches = run.filter((event) => event.kind === "call");
    assert.equal(searches.length, 5, index);
    searches.forEach((event, number) => {
      const top = parseHit(HITS[index][number][0]);
      assert.ok(event.label.startsWith(`${top.id} first, ${top.score}\n`), event.label);
      const rank = answerRank(index, number);
      const where = rank === 1 ? "the answer" : rank ? `the answer ${ORDINAL[rank]}` : "the answer missing";
      assert.ok(event.label.endsWith(`\n${where}`), event.label);
    });
    // The count and the bar of answers found first agree with the table on the page.
    const found = HITS[index].filter((_, number) => answerRank(index, number) === 1).length;
    const table = resource("Where each index ranks the answer");
    assert.equal(table.footer[INDEXES.indexOf(index) + 1], `${found} of 5`);
    assert.equal(run.at(-1).counter.value, `${found} of 5 found`);
    assert.deepEqual(run.at(-1).bars.found.map((segment) => segment.actor === "tool"),
      HITS[index].map((_, number) => answerRank(index, number) === 1));
    // Only the contextual index asks the model, once a passage, before any question, and reads the contexts in front
    // of the passages: the bar of what the index reads grows by them, and the passages' own words stay as they were.
    const contexts = run.filter((event) => event.actor === "model");
    const question = run.findIndex((event) => event.actor === "you");
    const index_ = run.at(-1).bars.index;
    if (index === "contextual") {
      assert.ok(contexts.length && run.indexOf(contexts.at(-1)) < question);
      assert.deepEqual(index_.map((segment) => [segment.label, segment.size]),
        [["contexts", HANDBOOK.withContexts - HANDBOOK.words], ["passages", HANDBOOK.words]]);
    } else {
      assert.equal(contexts.length, 0);
      assert.deepEqual(index_.map((segment) => [segment.label, segment.size]), [["passages", HANDBOOK.words]]);
    }
  }
  // The deadline passage is found first by the contextual index alone.
  assert.deepEqual(INDEXES.map((index) => answerRank(index, 2)), [0, 0, 0, 1]);
});

test("every concept the film names is a concept of the toy embedder's table, and every word it gives one is the table's", () => {
  const names = Object.keys(CONCEPTS);
  let named = 0;
  for (const index of INDEXES) {
    const run = events("indexes", { index });
    const texts = [...run.phases.map((phase) => phase.takeaway), ...run.events.map((event) => event.note)];
    for (const text of new Set(texts)) {
      // "X and Y are concepts", "X is a concept", "the X concept": each X is a key of the table.
      for (const [, ...words] of text.matchAll(/\b(\w+) and (\w+) are concepts\b|\b(\w+) is a concept\b|\bthe (\w+) concept\b/gi))
        for (const word of words.filter(Boolean)) {
          assert.ok(names.includes(word.toLowerCase()), `${index}: ${word} is not a concept: ${text}`);
          named += 1;
        }
      // "card is one of payment’s words": the word is among that concept's phrases.
      for (const [, word, concept] of text.matchAll(/\b(\w+) is one of (\w+)’s words\b/g))
        assert.ok(CONCEPTS[concept]?.includes(word), `${index}: ${word} is not one of ${concept}’s words`);
      // "Cab and taxi are one concept": both are phrases of the same concept.
      for (const [, a, b] of text.matchAll(/\b(\w+) and (\w+) are one concept\b/g))
        assert.ok(Object.values(CONCEPTS).some((phrases) => phrases.includes(a.toLowerCase()) && phrases.includes(b)),
          `${index}: ${a} and ${b} are not one concept`);
      // "a vector over the toy embedder’s 12 concepts": the table's size.
      for (const [, count] of text.matchAll(/(\d+) concepts\b/g)) assert.equal(Number(count), names.length, text);
    }
  }
  assert.ok(named >= 2, "the vectors run names the concepts it finds");
  // A cosine of 0.50 is half the question's way, not the same way: the film says so of the taxi chunk.
  const taxi = events("indexes", { index: "vectors" }).phases.map((phase) => phase.takeaway)
    .find((text) => text.startsWith("Cab and taxi"));
  assert.equal(HITS.vectors[0][0], "handbook.md:3 0.50");
  assert.doesNotMatch(taxi, /the same way/);
});

test("Anthropic's numbers are marked as Anthropic's and linked, and the reductions follow from the rates", () => {
  // An outside result stands after the code and the idea to keep, at the lesson's end, under the note on the
  // context's one-time cost, which gives Anthropic's other number; nothing of it comes before the code.
  const table = leadSections("indexes").find((section) => section.title === "What Anthropic measured");
  const end = leadIn("indexes", "end");
  assert.ok(end.includes("<h2>What Anthropic measured</h2>") && !leadIn("indexes", "before").includes("Anthropic"));
  assert.ok(!lesson.resources.some((block) => block.title === "What Anthropic measured"));
  assert.ok(!lessonResourcesMarkup(lesson).includes("Anthropic"));
  assert.equal(lesson.concepts.at(-1).title, "Context, once");
  const rows = [...table.figure.split("<tbody>")[1].matchAll(/<tr><th[^>]*>([^<]+)<\/th>(.*?)<\/tr>/g)]
    .map(([, name, cells]) => [name, ...[...cells.matchAll(/<span>([^<]*)<\/span>/g)].map(([, cell]) => cell)]);
  const rates = rows.map(([, rate]) => parseFloat(rate));
  assert.deepEqual(rates, [5.7, 3.7, 2.9, 1.9]);
  assert.deepEqual(rows.slice(1).map(([, , fewer]) => fewer),
    rates.slice(1).map((rate) => `${Math.round((1 - rate / rates[0]) * 100)}%`));
  assert.ok(table.title.includes("Anthropic") && table.note.startsWith("Source: Anthropic, "));
  const link = `<a href="${ARTICLE}" rel="noopener">Introducing Contextual Retrieval</a>`;
  assert.ok(end.includes(link));
  assert.ok(lesson.reading.some((item) => item.href === ARTICLE && item.source === "Anthropic"));
  // The notes say what the page's tables leave out: the one-time cost here, and on Retrieval, where search starts,
  // when to send everything instead.
  const notes = lesson.concepts.map((concept) => plain(concept.text)).join(" ");
  assert.ok(notes.includes("$1.02 per million document tokens"));
  const retrieval = course.lessons.find((item) => item.id === "retrieval");
  assert.ok(retrieval.concepts.some((concept) => plain(concept.text).includes("200,000 tokens")));
});

test("the demo and the box under it give a passage's context as the example's model wrote it, and the page says where "
  + "the index sits", () => {
  // The line a model writes for "It must be filed within 30 days.", the passage no index finds without it, from the
  // example's CONTEXTS. The Contextual tab says what a passage's context is, and that it is not the runtime's Context,
  // over rows that show each one; the box under the demo sets this one beside the passage alone.
  const source = read("examples/58_search_index.py");
  const written = source.match(/"It must be filed within 30 days\.":\s*"([^"]+)"/)[1];
  assert.ok(HOW.contextual.includes("a model wrote one more line for each") && HOW.contextual.includes("the passage’s **context**"));
  assert.ok(HOW.contextual.endsWith("nothing to do with the runtime’s Context."));
  assert.ok(plain(searchDemoMarkup().replace(/<[^>]+>/g, "")).includes(written));
  const [alone, led] = resource("One passage, without and with its context").parts;
  assert.equal(plain(led.lines[0]), written);
  // Why no index finds it alone: the two words a reader takes for one.
  assert.ok(alone.lines[1].includes("file and filed are two words"));
  assert.ok(words(QUESTIONS[2][0]).includes("file") && words(QUESTIONS[2][2]).includes("filed"));
  // The index stands where the runtime has it: the model's search_knowledge call goes from the Loop through Tools to
  // Knowledge, whose search ranks its passages with a BM25 index (Knowledge.search builds one each time). It comes
  // after the demo, with who builds the other three.
  const sits = leadSections("indexes").find((section) => section.title === "Where the index sits");
  for (const name of ["Loop", "Tools", "Knowledge", "BM25 index"])
    assert.ok(sits.figure.includes(`${name}</span>`), name);
  assert.ok(sits.text.startsWith("`search_knowledge`") && sits.text.includes("**BM25**") && sits.text.includes("your app builds it"));
  assert.match(read("agent/ext/memory/retrieval.py"), /index = BM25Index\(/);
  assert.ok(leadIn("indexes", "after").includes("Where the index sits"));
  assert.ok(!leadIn("indexes", "before").includes("Where the index sits"));
});
