// Search Indexes' demo recomputes four indexes in the page. Its data must be examples/58_search_index.py's, and for
// each of the example's five questions its first three hits, with their scores, must be the ones the example prints.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CHUNKS, CONCEPTS, CONTEXTS, HANDBOOK, HOW, INDEXES, QUESTIONS, SEARCH_STAGES, conceptSpans, explain, firsts,
  search, searchDemoMarkup, vectorText, words }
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

test("the demo cuts a reader's own question into the words the index counts, in Chinese and Japanese too", (t) => {
  const asked = "Code 6420, July_2026: 报销GPT-5的API费用 ジョン・スミス 42.5";
  const out = python(["-c",
    "import json, sys; from agent.ext.memory.indexes import words; print(json.dumps(words(sys.argv[1])))", asked]);
  if (out === null) return t.skip("python3 is missing");
  assert.deepEqual(words(asked), JSON.parse(out));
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

test("on the Vectors tab a passage that scores marks apart the concepts the question does not mean", () => {
  // "What goes under code 6420?" names code alone; the answer names code twice and meal once, by "dinners", so its
  // cosine is 0.89, not the 1.00 of the passage that names code alone. The demo underlines "category" and "code" as
  // the question's concept, and "dinners" apart, the meal the sentence says the passage names as well.
  const [question, answer] = QUESTIONS[1];
  const text = CHUNKS.find((chunk) => chunk.text === answer).text;
  const at = (which) => conceptSpans(question, text, which).map(([from, to]) => text.slice(from, to));
  assert.deepEqual(at("shared").sort(), ["category", "code"]);
  assert.deepEqual(at("other"), ["dinners"]);
  assert.match(explain("vectors", question),
    /: it and the question both name a \*\*code\*\*\. It also names a \*\*meal\*\*, so the cosine is \*\*0\.89\*\*/);
  // The tab shows the vectors that cosine is made of, as the example prints them: the question's under it, with the
  // phrases that count, and each passage's beside its name (R23: the tab showed only underlines and a cosine).
  assert.equal(vectorText(question), "code 1");
  assert.equal(vectorText(text), "meal 1, code 2");
  assert.equal(vectorText(QUESTIONS[0][0], { phrases: true }), "taxi 1 (cab), flight 1 (airport)");
  assert.equal(vectorText("It must be filed within 30 days."), "all zeros");
  const markup = searchDemoMarkup();
  // Each count stands on one line, so a narrow row wraps only between them.
  for (const chunk of CHUNKS) assert.ok(markup.includes(`<span class="sd-vector"\n        title="The passage’s vector">${
    vectorText(chunk.text).split(", ").map((term) => `<span class="sd-term">${term}</span>`).join(", ")}</span>`),
    chunk.id);
  assert.match(markup, /<p data-how="vectors">[^]*?<span class="sd-asked-vector" data-asked-vector><\/span><\/p>/);
  const shown = readFileSync(new URL("book/learn/lesson-resources.css", root), "utf8");
  assert.ok(shown.includes(".sd-term { white-space: nowrap; }"));
  assert.match(shown, /\.search-demo\[data-index="vectors"\] \.sd-vector \{ display: inline; \}/);
  // One word for what the embedder counts: a text names a concept, on the tab as in the lead.
  for (const [asked] of QUESTIONS) assert.ok(!/\bmeans?\b|ideas the embedder/.test(explain("vectors", asked)), asked);
  // Each tab counts the lesson's questions whose answer its index ranks first, as the table under the lesson does.
  const course = JSON.parse(readFileSync(new URL("book/learn/curriculum.json", root), "utf8"));
  const { footer } = course.lessons.find((item) => item.id === "indexes").resources.find((table) => table.footer);
  assert.deepEqual(INDEXES.map(([key]) => `${firsts(key)} of 5`), footer.slice(1));
  for (const [key, name] of INDEXES) assert.ok(searchDemoMarkup().includes(`>${name}<small>${firsts(key)} of 5</small>`));
  const css = readFileSync(new URL("book/learn/lesson-resources.css", root), "utf8");
  assert.match(css, /\.sd-w\.is-other \{ box-shadow: inset 0 -2px var\(--faint\); \}/);
  // The sentence stands in the demo's foot, which it holds at the screen's foot while the demo is taller than the
  // screen, as on a phone, where the rows stand some 1,700 pixels deep.
  assert.match(searchDemoMarkup(), /<div class="figure-foot"><div class="flow-foot is-ruled"><p class="sd-line-said"/);
  const demo = readFileSync(new URL("book/learn/search-demo.mjs", root), "utf8");
  assert.match(demo, /const releaseFoot = holdFoot\(el\);/);
});

test("a line over the rows says how the chosen index scores them, and no change of index moves a row", () => {
  // Each index is named and explained on its own tab, over the rows it scores, so the page opens on the problem and
  // not on four names. The four lines share one place, as tall as the longest.
  const markup = searchDemoMarkup();
  for (const [key, name] of INDEXES) {
    assert.ok(HOW[key].startsWith(`**${name}**`), key);
    assert.ok(markup.includes(`<p data-how="${key}">`), key);
  }
  const css = readFileSync(new URL("book/learn/lesson-resources.css", root), "utf8");
  assert.match(css, /\.sd-how p \{ grid-area: 1 \/ 1;/);
  assert.match(css, /\.sd-how p:not\(\.is-on\) \{ visibility: hidden; \}/);
  // A row's first line has one height, whatever stands beside the name; a context would wrap beside the longest vector.
  assert.match(css, /\.sd-meta \{[^}]* height: calc\(1\.3 \* var\(--text-xs\)\);/);
  assert.match(css, /\.search-demo\[data-index="vectors"\] \.sd-context \{ display: none; \}/);
  const demo = readFileSync(new URL("book/learn/search-demo.mjs", root), "utf8");
  assert.match(demo, /how\.classList\.toggle\("is-on", how\.dataset\.how === index\);/);
  // What the lines say is the runtime's arithmetic and the example's table: 60 is RRF_K, and both words are a taxi's.
  const runtime = readFileSync(new URL("agent/ext/memory/indexes.py", root), "utf8");
  assert.match(runtime, /^RRF_K = 60 /m);
  assert.ok(HOW.hybrid.includes("1 / (60 + its place)") && HOW.hybrid.endsWith("60 is a constant."));
  assert.ok(HOW.vectors.includes("cab and taxis are both **taxi**"));
  assert.ok(["cab", "taxis"].every((word) => CONCEPTS.taxi.includes(word)));
  // Three ranks filled alike read as three picked passages: only the first is filled, and the answer has its own mark.
  assert.match(css, /\.sd-chunk\.is-first \.sd-rank \{ background: var\(--accent\);/);
  assert.ok(!/is-top/.test(demo + css.slice(css.indexOf(".sd-ask"), css.indexOf(".swarm-figure {"))));
});

test("a question or an index the reader picks brings the first-ranked passage and the answer into view", () => {
  // At 390 the rows start a screen under the presets, and in a window under 900px tall the last rows stand under the
  // held foot: a pick keeps the passages the sentence names in the room the foot leaves (roomFor), the answer where both do not
  // fit; from the keyboard the focused control stays in view, the rows with it only where all of them fit.
  const demo = readFileSync(new URL("book/learn/search-demo.mjs", root), "utf8");
  assert.match(demo, /row\.classList\.toggle\("is-first", rank === 1\);/);
  assert.match(demo, /el\.querySelectorAll\("\.sd-chunk:is\(\.is-first, \.is-answer\)"\)/);
  assert.match(demo, /const to = keyed \? roomFor\(el, \[held, \.\.\.rows\], \[held\]\) : roomFor\(el, rows, \[answer\]\);/);
  // The room is the one the foot leaves once it holds the new sentence, measured two frames on.
  assert.match(demo, /frame = requestAnimationFrame\(\(\) => \{ frame = requestAnimationFrame\(\(\) => \{/);
  assert.match(demo, /show\(\);\n {4}\/\/ [^\n]*\n {4}bring\(choice \?\? preset, event\.detail === 0\);/);
  assert.match(demo, /chosen\.focus\(\);\n {4}bring\(chosen, true\);/);
  // Typing a question of one's own moves nothing, so the field stays where the reader types.
  assert.match(demo, /input\.addEventListener\("input", show\);/);
  // In every question the example asks, under every index, one passage ranks first.
  for (const [question] of QUESTIONS) for (const [index] of INDEXES)
    assert.equal(search(index, question).ranks.filter((rank) => rank === 1).length, 1, `${index} ${question}`);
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
