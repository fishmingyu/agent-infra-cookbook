// Search Indexes' demo recomputes four indexes in the page. Its data must be examples/58_search_index.py's, and for
// each of the example's five questions its first three hits, with their scores, must be the ones the example prints.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CHUNKS, CONCEPTS, CONTEXTS, HANDBOOK, INDEXES, QUESTIONS, SEARCH_STAGES, explain, search, searchDemoMarkup }
  from "../book/learn/search-demo.mjs";

const root = new URL("../", import.meta.url);
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 30000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

test("the demo's handbook, concepts, contexts and questions are the example's", (t) => {
  const out = python(["-c", "import importlib, json; m = importlib.import_module('examples.58_search_index'); "
    + "print(json.dumps({'handbook': m.HANDBOOK, 'concepts': m.CONCEPTS, 'contexts': m.CONTEXTS, "
    + "'questions': m.QUESTIONS, 'chunks': [[c.id, c.text] for c in m.chunks(m.HANDBOOK)]}))"]);
  if (out === null) return t.skip("python3 is missing");
  const example = JSON.parse(out);
  assert.equal(HANDBOOK, example.handbook);
  assert.deepEqual(CONCEPTS, example.concepts);
  assert.deepEqual(CONTEXTS, example.contexts);
  assert.deepEqual(QUESTIONS, example.questions);
  assert.deepEqual(CHUNKS.map(({ id, text }) => [id, text]), example.chunks);
});

test("for every question, each index ranks the chunks as the example prints them", (t) => {
  const out = python(["-m", "examples.58_search_index"]);
  if (out === null) return t.skip("python3 is missing");
  const lines = out.split("\n");
  for (const [question] of QUESTIONS) {
    const at = lines.indexOf(question);
    for (const [index] of INDEXES) {
      const line = lines.slice(at, at + 8).find((item) => item.startsWith(`  ${index.padEnd(10)}  `));
      const printed = [...line.matchAll(/(handbook\.md:\d+) ([\d.]+)/g)].map(([, id, score]) => `${id} ${score}`);
      const result = search(index, question);
      const digits = index === "bm25" || index === "vectors" ? 2 : 4;
      const shown = result.order.slice(0, 3).map((i) => `${CHUNKS[i].id} ${result.scores[i].toFixed(digits)}`);
      assert.deepEqual(shown, printed, `${index}: ${question}`);
    }
  }
});

test("the sentence under the demo gives the answer's rank, or says it cannot be found", () => {
  const ordinal = { 1: "1st", 2: "2nd", 3: "3rd" };
  for (const [question, answer] of QUESTIONS) {
    const target = CHUNKS.findIndex((chunk) => chunk.text === answer);
    for (const [index] of INDEXES) {
      const rank = search(index, question).ranks[target];
      const said = explain(index, question);
      if (rank) assert.match(said, new RegExp(`the answer, ${CHUNKS[target].id}, \\*\\*${ordinal[rank] ?? `${rank}th`}\\*\\*`), said);
      else assert.match(said, /\*\*cannot find\*\* the answer/, said);
    }
  }
  // A question of the reader's own: the index's best chunk, or that nothing scores.
  assert.match(explain("bm25", "train class"), /^BM25 ranks handbook\.md:2 \*\*1st\*\*/);
  assert.match(explain("bm25", "taxi airport"), /no passage holds \*\*a word\*\*/);
});

test("the demo draws every chunk once, the four indexes and the five questions, and names its stages for the code", () => {
  const markup = searchDemoMarkup();
  assert.equal(markup.match(/class="sd-chunk"/g).length, CHUNKS.length);
  assert.equal(markup.match(/data-index="/g).length, 4);
  assert.equal(markup.match(/data-preset="/g).length, QUESTIONS.length);
  assert.deepEqual(SEARCH_STAGES, ["BM25", "Vectors", "Hybrid", "Contextual"]);
});

test("on a phone a chunk keeps no room for a context its index does not read", () => {
  // Under BM25, Vectors and Hybrid a chunk's context is not read, so on a phone it takes no room: each row is its
  // name, its text and its score, and the rows grow only when Contextual reads the contexts (R08).
  const css = readFileSync(new URL("book/learn/lesson-resources.css", root), "utf8");
  const phone = css.slice(css.indexOf("@media (max-width: 640px) {\n  .sd-chunk"));
  assert.match(phone.slice(0, phone.indexOf("\n}\n")), /\.sd-context:not\(\.is-read\) \{ display: none; \}/);
});

test("a fused chunk lists its ranks BM25 first, as fuse() keeps them", () => {
  for (const [question] of QUESTIONS) {
    for (const index of ["hybrid", "contextual"]) {
      for (const parts of search(index, question).parts) {
        const names = Object.keys(parts);
        assert.deepEqual(names, ["bm25", "vectors"].filter((name) => names.includes(name)));
      }
    }
  }
});
