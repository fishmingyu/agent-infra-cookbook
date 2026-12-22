import { call, recorder } from "./film-kit.mjs";

// Five July questions asked of four indexes over the expense handbook, as examples/58_search_index.py asks them.
// The player draws the code once, so it names every setting's line instead of changing with it.
const CODE = [
  "chunks = [Chunk(id, line) for id, line in lines]",
  "written = contextualize(chunks, handbook, client, m)",
  "index = BM25Index(chunks)",
  "index = VectorIndex(chunks, embed)",
  "index = HybridIndex(chunks, embed)",
  "index = HybridIndex(written, embed)",
  "hits = index.search(question, 3)",
];

// What the example prints: the handbook's chunks, and the words an index reads without and with their contexts.
export const HANDBOOK = { chunks: 12, words: 96, withContexts: 257 };
export const CONTEXT = {
  id: "handbook.md:17",
  text: "It must be filed within 30 days.",
  context: "The Mileage section of the July expense handbook: the deadline for a mileage claim.",
};
// The five questions, the chunk that answers each and its text, a short name for it on the bar, and what the
// question has to do with the handbook's words.
export const QUESTIONS = [
  ["Is a cab to the airport covered?", "handbook.md:3", "Taxis are covered when no train runs.", "cab",
    "Neither cab nor airport is a word of the handbook."],
  ["What goes under code 6420?", "handbook.md:8", "Client dinners go under category code 6420.", "6420",
    "Three passages name a category code; one of them is 6420."],
  ["How long do I have to file a mileage claim?", "handbook.md:17", "It must be filed within 30 days.", "mileage",
    "The answer names neither mileage nor a claim."],
  ["Do I need approval before booking travel?", "handbook.md:4", "Travel over 500 EUR needs approval before booking.",
    "approval", "Asked in the handbook’s own words."],
  ["Is a card statement enough?", "handbook.md:21", "A card statement is not a receipt.", "card",
    "Asked in the handbook’s own words."],
];
// Each index's three best hits for each question, as the example prints them: a chunk and its score, and for a
// fused hit where each ranking put it.
export const HITS = {
  bm25: [
    ["handbook.md:7 4.74", "handbook.md:21 4.15", "handbook.md:3 1.74"],
    ["handbook.md:8 5.04", "handbook.md:9 2.50", "handbook.md:12 2.38"],
    ["handbook.md:16 4.67", "handbook.md:7 3.37", "handbook.md:21 1.87"],
    ["handbook.md:4 8.13", "handbook.md:13 4.24"],
    ["handbook.md:21 8.70", "handbook.md:7 1.58", "handbook.md:16 1.09"],
  ],
  vectors: [
    ["handbook.md:3 0.50"],
    ["handbook.md:12 1.00", "handbook.md:8 0.89", "handbook.md:9 0.82"],
    ["handbook.md:16 0.71"],
    ["handbook.md:4 1.00", "handbook.md:13 0.71"],
    ["handbook.md:21 0.89"],
  ],
  hybrid: [
    ["handbook.md:3 0.0323 (bm25 3, vectors 1)", "handbook.md:7 0.0164 (bm25 1)", "handbook.md:21 0.0161 (bm25 2)"],
    ["handbook.md:8 0.0325 (bm25 1, vectors 2)", "handbook.md:12 0.0323 (bm25 3, vectors 1)",
      "handbook.md:9 0.0320 (bm25 2, vectors 3)"],
    ["handbook.md:16 0.0328 (bm25 1, vectors 1)", "handbook.md:7 0.0161 (bm25 2)", "handbook.md:21 0.0159 (bm25 3)"],
    ["handbook.md:4 0.0328 (bm25 1, vectors 1)", "handbook.md:13 0.0323 (bm25 2, vectors 2)"],
    ["handbook.md:21 0.0328 (bm25 1, vectors 1)", "handbook.md:7 0.0161 (bm25 2)", "handbook.md:16 0.0159 (bm25 3)"],
  ],
  contextual: [
    ["handbook.md:3 0.0325 (bm25 2, vectors 1)", "handbook.md:7 0.0164 (bm25 1)", "handbook.md:21 0.0159 (bm25 3)"],
    ["handbook.md:8 0.0325 (bm25 1, vectors 2)", "handbook.md:12 0.0323 (bm25 3, vectors 1)",
      "handbook.md:9 0.0320 (bm25 2, vectors 3)"],
    ["handbook.md:17 0.0328 (bm25 1, vectors 1)", "handbook.md:16 0.0323 (bm25 2, vectors 2)",
      "handbook.md:7 0.0159 (bm25 3)"],
    ["handbook.md:4 0.0328 (bm25 1, vectors 1)", "handbook.md:13 0.0323 (bm25 2, vectors 2)",
      "handbook.md:2 0.0159 (bm25 3)"],
    ["handbook.md:21 0.0328 (bm25 1, vectors 1)", "handbook.md:3 0.0161 (bm25 2)", "handbook.md:7 0.0159 (bm25 3)"],
  ],
};
// A printed hit as its chunk and its score.
export const parseHit = (text) => {
  const [id, score] = text.split(" ");
  return { id, score };
};
// Where the answer stands among the hits, from 1, or 0 when it is not among them.
export const answerRank = (index, question) =>
  HITS[index][question].findIndex((text) => parseHit(text).id === QUESTIONS[question][1]) + 1;
const ORDINAL = ["", "1st", "2nd", "3rd"];

// What each index is, and the line of the code that builds it.
const INDEXES = {
  bm25: ["BM25 index", "An inverted index: each word points at the passages that hold it.", 2],
  vectors: ["vector index", "Each passage is a vector over the toy embedder’s 12 concepts.", 3],
  hybrid: ["hybrid index", "BM25 and vectors over the same passages; a search fuses their two rankings.", 4],
  contextual: ["contextual index", "BM25 and vectors again, each passage read with its context in front.", 5],
};

// What each phase of questions shows, by index: [why the first hit is what it is].
const LESSONS = {
  bm25: [
    "No passage holds cab or airport. The taxi passage shares only covered, and two passages that share a, to or is come first.",
    "Only one passage holds 6420, a rare word, so it scores far above the other codes.",
    "The deadline passage shares no word with the question. BM25 cannot score it at all.",
    "Questions in the handbook’s own words: BM25 finds both.",
  ],
  vectors: [
    "Cab and taxi are one concept, so the taxi passage is the only one that points partly the question’s way.",
    "The toy embedder has no dimension for 6420: every code looks alike, and the plainest one comes first.",
    "The deadline passage names no concept: its vector is all zeros, and it is never found.",
    "Approval and payment are concepts the table lists, and card is one of payment’s words: vectors find both.",
  ],
  hybrid: [
    "Vectors rank the taxi passage first and BM25 third: 1/61 + 1/63 puts it ahead of BM25’s first.",
    "BM25’s first and the vectors’ second add up to more than any other passage.",
    "Neither index scores the deadline passage, so their fusion cannot find it either.",
    "Both indexes agree, and their fusion does too.",
  ],
  contextual: [
    "The taxi passage is still found by its vector, now with BM25’s second rank too.",
    "The contexts name each code’s meal or fee, and 6420 stays the only passage with its number.",
    "Its context names mileage and a claim: both indexes now rank the deadline passage first.",
    "Five of five: the contexts help the passages that need their document and leave the rest as they were.",
  ],
};
const PHASES = [["Other words", [0]], ["An exact code", [1]], ["A passage alone", [2]], ["Plain questions", [3, 4]]];

function indexesFilm({ index = "contextual" } = {}) {
  const contextual = index === "contextual";
  const [name, note, line] = INDEXES[index];
  let found = 0;
  let asked = 0;
  const f = recorder(() => ({
    value: `${found} of 5 found`,
    label: "answers found first",
    detail: `${name} · ${asked} of 5 questions asked`,
  }));
  const held = [];
  const answered = [];
  f.bars.index = held;
  f.bars.found = answered;

  f.phase("Cut the handbook", "The handbook is cut into 12 passages of one sentence, each named by its line.");
  held.push(f.segment("session", "passages", HANDBOOK.words));
  f.event("loop", `cut handbook.md · ${HANDBOOK.chunks} passages, ${HANDBOOK.words} words`,
    "One passage for each sentence; the headings are left out.", { line: 0 });

  if (contextual) {
    f.phase("Write contexts",
      "A model writes each passage’s context once, before any question. The passages’ own text stays as it was.");
    f.event("loop", `${HANDBOOK.chunks} requests · the handbook, then one passage`,
      "Each starts with the whole handbook, too short to cache; a long one is read from the cache after the first.",
      { line: 1 });
    held.unshift(f.segment("model", "contexts", HANDBOOK.withContexts - HANDBOOK.words));
    f.event("model", "context: the deadline for a mileage claim",
      `Written for search: what ${CONTEXT.id} leaves out of “${CONTEXT.text}”`, { line: 1 });
  }

  f.phase("Build the index", "The index reads every passage once, before any question is asked.");
  const words = contextual ? HANDBOOK.withContexts : HANDBOOK.words;
  f.event("runtime", `${name} · ${HANDBOOK.chunks} passages, ${words} words`, note, { line });

  PHASES.forEach(([title, questions], at) => {
    f.phase(title, LESSONS[index][at]);
    for (const number of questions) {
      const [question, , answer, short, about] = QUESTIONS[number];
      const top = parseHit(HITS[index][number][0]);
      const rank = answerRank(index, number);
      asked += 1;
      f.event("you", question, about, { seen: true });
      if (rank === 1) found += 1;
      answered.push(f.segment(rank === 1 ? "tool" : "error", short, 1));
      const where = rank === 1 ? "the answer" : rank ? `the answer ${ORDINAL[rank]}` : "the answer missing";
      f.event("tool", `${top.id} first, ${top.score}\n${where}`,
        `The answer ${rank === 1 ? "comes first" : rank ? `comes ${ORDINAL[rank]}` : "is not scored"}: “${answer}”`,
        { ...call("search"), line: 6 });
    }
  });
  return { id: "indexes", code: CODE, phases: f.phases };
}

export const film = {
  title: "Five July Questions, Four Indexes",
  source: "examples/58_search_index.py",
  bars: [
    { key: "index", label: "what the index reads", capacity: 260, unit: "word" },
    { key: "found", label: "answers found first", capacity: 5, unit: "question" },
  ],
  controls: [
    {
      key: "index",
      label: "index",
      options: [
        { value: "bm25", label: "BM25" },
        { value: "vectors", label: "Vectors" },
        { value: "hybrid", label: "Hybrid" },
        { value: "contextual", label: "Contextual" },
      ],
    },
  ],
  defaults: { index: "contextual" },
  build: indexesFilm,
};
