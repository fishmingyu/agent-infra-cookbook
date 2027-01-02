// Search Indexes' demo: the reader asks the July expense handbook a question, one of the five the example asks or
// one of their own, and picks an index. Every chunk shows the score that index gives it, its rank, and what in it the
// index matched: the question's words for BM25, the question's concepts for the vectors, both for the fused indexes,
// and for the contextual one the context a model wrote, indexed in front of the chunk. Over the rows a line says how the
// chosen index scores them (`HOW`). Under Vectors the question's vector stands under it, and each chunk's beside its
// name, the counts its cosine is made of. Nothing plays; the reader changes the question or the index and reads the
// scores, and on a desktop the question, the index, the twelve rows and the sentence under them stand in one window.
// The data and the arithmetic are examples/58_search_index.py and agent/ext/memory/indexes.py again, and
// tests/book_search_demo.test.mjs checks both against the example run for real.
import { glidePage } from "./figure-motion.mjs";
import { announceStage, holdFoot, roomFor } from "./timeline.mjs";
import { emphasis } from "./text.mjs";

// examples/58_search_index.py: the handbook, the toy embedder's concepts, the contexts and the five questions.
export const HANDBOOK = `# Travel
Book trains in standard class.
Taxis are covered when no train runs.
Travel over 500 EUR needs approval before booking.

# Meals
Meals on a trip are covered up to 40 EUR a day.
Client dinners go under category code 6420.
Team lunches and drinks go under category code 6410.

# Training
Conference fees for staff abroad go under category code 7120.
Courses need approval from your manager.

# Mileage
Claim mileage for a private car at 0.30 EUR per kilometre.
It must be filed within 30 days.

# Receipts
Every expense needs an itemized receipt.
A card statement is not a receipt.`;

export const CONCEPTS = {
  taxi: ["taxi", "taxis", "cab", "cabs"],
  train: ["train", "trains", "rail"],
  flight: ["flight", "flights", "airport", "plane"],
  meal: ["meal", "meals", "dinner", "dinners", "lunch", "lunches"],
  drink: ["drink", "drinks", "wine", "alcohol"],
  code: ["code", "category"],
  training: ["course", "courses", "training"],
  approval: ["approval", "approve", "permission"],
  mileage: ["mileage", "private car", "kilometre"],
  deadline: ["how long", "deadline", "due"],
  receipt: ["receipt", "receipts", "proof"],
  payment: ["card", "statement", "bank"],
};

export const CONTEXTS = {
  "Book trains in standard class.": "The Travel section of the July expense handbook: the class of a train ticket.",
  "Taxis are covered when no train runs.": "The Travel section of the July expense handbook: when a taxi is refunded.",
  "Travel over 500 EUR needs approval before booking.":
    "The Travel section of the July expense handbook: approval for an expensive trip.",
  "Meals on a trip are covered up to 40 EUR a day.":
    "The Meals section of the July expense handbook: the daily limit for meals.",
  "Client dinners go under category code 6420.":
    "The Meals section of the July expense handbook: the category code for client dinners.",
  "Team lunches and drinks go under category code 6410.":
    "The Meals section of the July expense handbook: the category code for team lunches.",
  "Conference fees for staff abroad go under category code 7120.":
    "The Training section of the July expense handbook: the category code for conference fees.",
  "Courses need approval from your manager.": "The Training section of the July expense handbook: approval for a course.",
  "Claim mileage for a private car at 0.30 EUR per kilometre.":
    "The Mileage section of the July expense handbook: the rate for a private car.",
  "It must be filed within 30 days.": "The Mileage section of the July expense handbook: the deadline for a mileage claim.",
  "Every expense needs an itemized receipt.":
    "The Receipts section of the July expense handbook: the receipt every claim needs.",
  "A card statement is not a receipt.": "The Receipts section of the July expense handbook: what is not a receipt.",
};

export const QUESTIONS = [
  ["Is a cab to the airport covered?", "Taxis are covered when no train runs."],
  ["What goes under code 6420?", "Client dinners go under category code 6420."],
  ["How long do I have to file a mileage claim?", "It must be filed within 30 days."],
  ["Do I need approval before booking travel?", "Travel over 500 EUR needs approval before booking."],
  ["Is a card statement enough?", "A card statement is not a receipt."],
];

// The labels above the demo and on its buttons can be translated. A button still sends the example's exact query.
export const QUESTION_LABELS = ["Is a cab to the airport covered?", "What goes under code 6420?",
  "How long do I have to file a mileage claim?", "Do I need approval before booking travel?",
  "Is a card statement enough?"];

// The four indexes, as the example names them, and the stage each is to the code card under the lesson.
export const INDEXES = [["bm25", "BM25"], ["vectors", "Vectors"], ["hybrid", "Hybrid"], ["contextual", "Contextual"]];
export const SEARCH_STAGES = INDEXES.map(([, name]) => name);
// How each index scores a passage, said over the rows it scores, so each new word stands where a reader sees it at work
// and no list of four indexes has to be kept in mind before the demo. BM25 is Retrieval's, so it takes the fewest
// words; the context here is a passage's, and the runtime's Context a reader knows is another thing.
export const HOW = {
  bm25: "**BM25**, Retrieval’s search, adds up the words a passage shares with the question, marked below. A word that "
    + "few passages hold adds more.",
  vectors: "**Vectors** compares what two texts are about. An **embedder** turns each text into a vector, and a passage "
    + "scores the cosine of its vector and the question’s. This embedder only counts the words of a small table, where "
    + "cab and taxis are both **taxi**.",
  hybrid: "**Hybrid** merges the rankings of BM25 and Vectors by place, not by score: a passage gets 1 / (60 + its "
    + "place) from each, and the two add up. 60 is a constant.",
  contextual: "**Contextual** is Hybrid over longer passages. Before indexing, a model wrote one more line for each, which "
    + "says where it stands in the handbook: the passage’s **context**. It has nothing to do with the runtime’s Context.",
};
const RRF_K = 60;

// The handbook's chunks: each sentence, named by its line, under its section; headings are left out.
export const CHUNKS = (() => {
  let section = "";
  return HANDBOOK.split("\n").flatMap((line, index) => {
    if (line.startsWith("#")) section = line.replace(/^#+\s*/, "");
    return line && !line.startsWith("#")
      ? [{ id: `handbook.md:${index + 1}`, section, text: line, context: CONTEXTS[line] }] : [];
  });
})();

// The words of a text in lower case, as words() in indexes.py cuts them: Python's \w+ over casefolded text, with each
// Chinese or Japanese character a word of its own.
const WORD = /[\p{L}\p{N}_]+/gu, UNSPACED = /[\u3040-\u30ff\u3400-\u9fff]/g;
export const words = (text) => text.toLowerCase().replace(UNSPACED, " $& ").match(WORD) ?? [];

// BM25 over texts, as agent/ext/memory/indexes.py's BM25Index scores them: k1 1.2, b 0.75, idf log(1 + (N - n + .5)/(n + .5)).
function bm25(texts) {
  const postings = new Map();
  const lengths = texts.map((text, index) => {
    const found = words(text);
    for (const word of found) {
      const counts = postings.get(word) ?? new Map();
      counts.set(index, (counts.get(index) ?? 0) + 1);
      postings.set(word, counts);
    }
    return found.length;
  });
  const average = lengths.reduce((sum, length) => sum + length, 0) / Math.max(1, lengths.length) || 1;
  return (query) => {
    const scores = texts.map(() => 0);
    for (const word of new Set(words(query))) {
      const holding = postings.get(word) ?? new Map();
      const idf = Math.log(1 + (texts.length - holding.size + 0.5) / (holding.size + 0.5));
      for (const [index, frequency] of holding) {
        scores[index] += idf * frequency * 2.2 / (frequency + 1.2 * (0.25 + 0.75 * lengths[index] / average));
      }
    }
    return scores;
  };
}

// The toy embedder: one dimension per concept, counting its phrases as whole words, as ToyEmbedder does.
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PATTERNS = Object.values(CONCEPTS).map((phrases) => `\\b(?:${phrases.map(escapeRe).join("|")})\\b`);
export const embed = (text) => PATTERNS.map((pattern) => (text.match(new RegExp(pattern, "gi")) ?? []).length);
export const cosine = (a, b) => {
  const norm = Math.hypot(...a) * Math.hypot(...b);
  return norm ? a.reduce((sum, x, i) => sum + x * b[i], 0) / norm : 0;
};

// The chunks that score above 0, best first; a tie keeps the chunks' order.
const ranked = (scores) => scores.map((score, index) => [score, index]).filter(([score]) => score > 0)
  .sort((a, b) => b[0] - a[0]).map(([, index]) => index);

const indexedText = (chunk, withContext) => (withContext ? `${chunk.context}\n${chunk.text}` : chunk.text);
const engines = Object.fromEntries([false, true].map((withContext) => {
  const texts = CHUNKS.map((chunk) => indexedText(chunk, withContext));
  const vectors = texts.map(embed);
  return [withContext ? "context" : "plain", { bm25: bm25(texts), vectors: (query) => vectors.map((v) => cosine(embed(query), v)) }];
}));

// Every chunk's score, rank (from 1, or null) and, for a fused index, where each ranking put it; `order` is the
// ranking itself. Hybrid fuses BM25 and vectors by 1 / (60 + rank); Contextual does so over chunks with contexts.
export function search(index, question) {
  const engine = engines[index === "contextual" ? "context" : "plain"];
  if (index === "bm25" || index === "vectors") {
    const scores = engine[index](question);
    const order = ranked(scores);
    return { scores, order, ranks: CHUNKS.map((_, i) => (order.includes(i) ? order.indexOf(i) + 1 : null)) };
  }
  const rankings = { bm25: ranked(engine.bm25(question)), vectors: ranked(engine.vectors(question)) };
  const fused = new Map();
  for (let rank = 1; rank <= Math.max(...Object.values(rankings).map((order) => order.length), 0); rank += 1) {
    for (const [name, order] of Object.entries(rankings)) {
      if (rank > order.length) continue;
      const entry = fused.get(order[rank - 1]) ?? { score: 0, ranks: {} };
      entry.score += 1 / (RRF_K + rank);
      entry.ranks[name] = rank;
      fused.set(order[rank - 1], entry);
    }
  }
  // Each chunk's ranks in the rankings' order, BM25 first, as fuse() keeps them.
  for (const entry of fused.values()) entry.ranks = Object.fromEntries(
    Object.keys(rankings).filter((name) => name in entry.ranks).map((name) => [name, entry.ranks[name]]));
  const order = [...fused.entries()].sort((a, b) => b[1].score - a[1].score).map(([i]) => i);
  return {
    scores: CHUNKS.map((_, i) => fused.get(i)?.score ?? 0), order,
    ranks: CHUNKS.map((_, i) => (order.includes(i) ? order.indexOf(i) + 1 : null)),
    parts: CHUNKS.map((_, i) => fused.get(i)?.ranks ?? {}),
  };
}

// The concepts a text names, by name, with their counts: its vector, less its zeros.
export const meaning = (text) => embed(text).flatMap((count, i) => (count ? [[Object.keys(CONCEPTS)[i], count]] : []));
// A text's vector as the example prints it, the concepts in the table's order: "taxi 1, train 1", or "all zeros"; with
// `phrases`, each concept followed by the phrases of the text that count as it where they are not its name, as the
// question's vector is shown: "taxi 1 (cab), flight 1 (airport)".
export const vectorText = (text, { phrases = false } = {}) => {
  const items = meaning(text);
  if (!items.length) return "all zeros";
  return items.map(([name, n]) => {
    const found = phrases ? counting(text, name).filter((phrase) => phrase !== name) : [];
    return `${name} ${n}${found.length ? ` (${found.join(", ")})` : ""}`;
  }).join(", ");
};
// A vector's counts, each kept on one line with its phrases, so a narrow line wraps only between them.
const terms = (text) => text.split(/, (?![^(]*\))/).map((term) => `<span class="sd-term">${escape(term)}</span>`)
  .join(", ");
const ordinal = (n) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const list = (items) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const quoted = (items) => list(items.map((item) => `**${item}**`));
const shared = (question, text) => [...new Set(words(question))].filter((word) => words(text).includes(word));
const concepts = (text) => meaning(text).map(([name]) => name);
// A concept as a sentence names it, with its article where it takes one: "a **taxi**", "**approval**".
const UNCOUNTED = ["training", "approval", "mileage"];
const idea = (name) => `${UNCOUNTED.includes(name) ? "" : "a "}**${name}**`;
const ideas = (names) => list(names.map(idea));
// The concepts a text names, as a list; where one counts more than once, every one says its count:
// "a **meal** once and a **code** twice", but "a **taxi** and a **train**".
const counted = (text) => {
  const items = meaning(text), several = items.length > 1 && items.some(([, n]) => n > 1);
  return list(items.map(([name, n]) =>
    `${idea(name)}${n === 1 ? (several ? " once" : "") : n === 2 ? " twice" : ` ${n} times`}`));
};
// The phrases of a text that count as one concept, each once, as the embedder matches them: "card" and "statement".
const counting = (text, name) => [...new Set((text.match(new RegExp(PATTERNS[Object.keys(CONCEPTS).indexOf(name)], "gi")) ?? [])
  .map((word) => word.toLowerCase()))];
const score = (index, value) => value.toFixed(index === "bm25" || index === "vectors" ? 2 : 4);

// The sentence under the demo: where the index puts the answer to a question of the lesson, and why; for a question
// of the reader's own, which chunk it puts first and why.
const named = (index) => INDEXES.find(([key]) => key === index)[1];
export function explain(index, question) {
  const result = search(index, question);
  const preset = QUESTIONS.find(([asked]) => asked === question.trim());
  if (!preset && !result.order.length) {
    return index === "vectors"
      ? concepts(question).length ? "No passage scores above 0: none **names** a concept the question names."
        : "No passage scores above 0: the question **names none** of the table’s concepts, so its vector is all zeros."
      : index === "bm25" ? "No passage scores above 0: no passage holds **a word** of the question."
        : "Neither ranking has a passage for it: no passage shares **a word or a meaning** with the question.";
  }
  const target = preset ? CHUNKS.findIndex((chunk) => chunk.text === preset[1]) : result.order[0];
  const chunk = CHUNKS[target], rank = result.ranks[target];
  // A text that names none of the table's concepts has a vector of zeros, which points nowhere.
  const means = (text) => concepts(text).length ? `names ${ideas(concepts(text))}`
    : "names none of the table’s concepts, so its vector is all zeros";
  if (!rank) {
    return index === "vectors"
      ? `Vectors **cannot find** the answer: the question ${means(question)}, and ${chunk.id} ${means(chunk.text)}.`
      : index === "bm25" ? `BM25 **cannot find** the answer: ${chunk.id} shares no word with the question.`
        : `${named(index)} **cannot find** the answer: ${chunk.id} shares no word with the question, and ${
          concepts(chunk.text).length ? `${means(chunk.text)} where the question ${means(question)}`
            : means(chunk.text)}.`;
  }
  const lead = `${named(index)} ranks ${preset ? `the answer, ${chunk.id},` : chunk.id} **${ordinal(rank)}**`;
  const top = result.order[0];
  if (index === "bm25") {
    return `${lead}: it shares ${quoted(shared(question, chunk.text))} with the question${rank > 1
      ? `, while ${CHUNKS[top].id} shares ${quoted(shared(question, CHUNKS[top].text))}, for ${score(index, result.scores[top])
      } against ${score(index, result.scores[target])}` : ""}.`;
  }
  if (index === "vectors") {
    // What the passage names beside the question: the concepts both name, then, in a sentence of their own, those it
    // names as well and those the question names as well (R23: "it means taxi, as the question does, and train where the
    // question means flight" needed a second reading). The counts stand in the vectors the demo shows, under the
    // question and by each passage.
    const mine = concepts(chunk.text), asked = concepts(question);
    const both = mine.filter((name) => asked.includes(name)), more = mine.filter((name) => !asked.includes(name));
    const lacks = asked.filter((name) => !mine.includes(name));
    const what = `it and the question both name ${ideas(both)}${more.length ? `. It also names ${ideas(more)}${lacks.length
      ? `, and the question ${ideas(lacks)}` : ""}` : lacks.length ? `. The question also names ${ideas(lacks)}` : ""}`;
    // The passage ranked over it, by what it names: a cosine of 1.00 is a passage that names what the question names,
    // in the same measure, and the sentence says so.
    const first = CHUNKS[top].text, cosine = score(index, result.scores[top]), same = cosine === "1.00";
    const over = `${same && concepts(first).length === 1 ? `${idea(concepts(first)[0])} alone` : counted(first)}${
      same ? ", as the question does" : ""}: a cosine of ${cosine}`;
    return `${lead}: ${what}, so the cosine is **${score(index, result.scores[target])}**${
      rank > 1 ? `. ${CHUNKS[top].id} names ${over}` : ""}.`;
  }
  const parts = Object.entries(result.parts[target]);
  const sum = parts.map(([, r]) => `1 / (60 + ${r})`).join(" + ");
  // Where the two rankings put it comes first, then the sum those places make.
  const by = (name) => name === "bm25" ? "BM25" : "Vectors";
  const places = parts.length === 1 ? `${ordinal(parts[0][1])} by ${by(parts[0][0])} alone`
    : parts[0][1] === parts[1][1] ? `${ordinal(parts[0][1])} by both`
      : parts.map(([name, r]) => `${ordinal(r)} by ${by(name)}`).join(" and ");
  // What a passage's context adds: where Hybrid already ranks the answer as high, only words such as "is" and "a",
  // so the sentence sends the reader to the mileage question, where the context finds what no other index does;
  // else the question's words the context gives it, past those small ones.
  const without = preset && index === "contextual" ? search("hybrid", question).ranks[target] : null;
  const gained = index === "contextual" ? shared(question, chunk.context)
    .filter((word) => !words(chunk.text).includes(word) && !SMALL.includes(word)) : [];
  const after = without && without <= rank
    ? " Hybrid ranks it as high without the context: the mileage question shows what a context adds."
    : gained.length ? ` Its context gives it ${quoted(gained)}, which the passage alone lacks.` : "";
  return `${lead}: it is ${places}, so ${sum} = **${score(index, result.scores[target])}**.${after}`;
}
const SMALL = ["a", "an", "and", "are", "do", "for", "how", "i", "in", "is", "it", "of", "on", "or", "the", "to", "what",
  "when"];

const escape = (value) => String(value).replace(/[&<>"']/g,
  (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
// A line of text with each word in a span that knows where it stands, so a match can be marked in place.
const tokens = (text) => text.split(/([\p{L}\p{N}_]+)/u).map((piece, i, all) => {
  if (i % 2 === 0) return escape(piece);
  const at = all.slice(0, i).join("").length;
  return `<span class="sd-w" data-w="${escape(piece.toLowerCase())}" data-at="${at}" data-to="${at + piece.length}">${
    escape(piece)}</span>`;
}).join("");

// How many of the lesson's questions an index ranks the answer to first: each tab says it, as the table under the
// lesson does.
export const firsts = (index) => QUESTIONS.filter(([question, answer]) =>
  search(index, question).ranks[CHUNKS.findIndex((chunk) => chunk.text === answer)] === 1).length;
export function searchDemoMarkup() {
  const [first] = QUESTIONS[0];
  const rows = CHUNKS.map((chunk, i) => `<li class="sd-chunk" data-chunk="${i}">
      <span class="sd-rank" data-rank></span>
      <div class="sd-text"><div class="sd-meta"><span class="sd-id">${escape(chunk.id)}</span><span class="sd-vector"
        title="The passage’s vector">${terms(vectorText(chunk.text))}</span><span class="sd-context"
        title="The context a model wrote for this passage">${tokens(chunk.context)}</span></div>
        <span class="sd-line">${tokens(chunk.text)}</span></div>
      <div class="sd-score"><span class="sd-track"><i data-bar></i></span><b data-score></b><small data-parts></small>
        <span class="sd-answer" aria-hidden="true">answer</span></div></li>`).join("");
  return `<section class="walkthrough search-demo" data-search-demo aria-labelledby="search-demo-title">
    <header class="tw-head is-ruled"><h2 id="search-demo-title">Ask the Expense Handbook</h2>
      <div class="player-segmented" role="radiogroup" aria-label="Index">${INDEXES.map(([key, name], i) =>
        `<button type="button" role="radio" data-index="${key}" aria-checked="${i === 0}" aria-label="${name}, the answer ${
          ""}ranked first for ${firsts(key)} of ${QUESTIONS.length} questions">${name}<small>${firsts(key)} of ${
          QUESTIONS.length}</small></button>`).join("")}
      </div></header>
    <div class="sd-ask">
      <label for="search-demo-question">Question</label>
      <input id="search-demo-question" class="sd-input" type="text" value="${escape(first)}" autocomplete="off"
        spellcheck="false" maxlength="120" data-question>
      <div class="sd-presets" aria-label="The lesson’s questions">${QUESTIONS.map(([asked], i) =>
        `<button type="button" data-preset="${escape(asked)}" aria-pressed="${asked === first}">${
          escape(QUESTION_LABELS[i])}</button>`).join("")}</div>
      <div class="sd-how">${INDEXES.map(([key]) => `<p data-how="${key}">${emphasis(HOW[key])}${key === "vectors"
        ? ` <span class="sd-asked-vector" data-asked-vector></span>` : ""}</p>`).join("")}</div>
    </div>
    <ol class="sd-chunks" data-chunks>${rows}</ol>
    <div class="figure-foot"><div class="flow-foot is-ruled"><p class="sd-line-said" aria-live="polite"
      data-search-line></p></div></div>
  </section>`;
}

// Marks a chunk's words: the question's words where the index reads words, and the phrases of the question's
// concepts where it reads meaning; the context only where the index reads it. On the Vectors tab a passage that
// scores also marks, apart (`is-other`), the phrases of the concepts it means and the question does not, which take
// its cosine below 1: "dinners", a meal, in the passage on code 6420.
// Where in `text` the phrases stand of the concepts the question means (`shared`), or of the others (`other`).
export function conceptSpans(question, text, which = "shared") {
  const wanted = meaning(question).map(([name]) => Object.keys(CONCEPTS).indexOf(name));
  return PATTERNS.flatMap((pattern, i) => wanted.includes(i) === (which === "shared")
    ? [...text.matchAll(new RegExp(pattern, "gi"))].map((m) => [m.index, m.index + m[0].length]) : []);
}
const within = (spans, at, to) => spans.some(([from, end]) => at >= from && to <= end);
function mark(row, index, question, scored) {
  const readsWords = index !== "vectors", readsMeaning = index !== "bm25", readsContext = index === "contextual";
  const asked = new Set(words(question));
  for (const part of row.querySelectorAll(".sd-context, .sd-line")) {
    const on = part.classList.contains("sd-line") || readsContext;
    part.classList.toggle("is-read", on);
    const text = part.textContent;
    const [spans, apart] = [conceptSpans(question, text),
      index === "vectors" && scored ? conceptSpans(question, text, "other") : []];
    for (const word of part.querySelectorAll(".sd-w")) {
      const at = Number(word.dataset.at), to = Number(word.dataset.to);
      word.classList.toggle("is-word", on && readsWords && asked.has(word.dataset.w));
      word.classList.toggle("is-concept", on && readsMeaning && within(spans, at, to));
      word.classList.toggle("is-other", on && within(apart, at, to));
    }
  }
}

// Returns a function that stops it: the demo holds its foot, the sentence, at the screen's foot while it is taller
// than the screen (holdFoot), so on a phone the sentence stands in view under the question as the reader reads the
// rows. A question or an index the reader picks brings the passages the sentence names, the first-ranked and the
// answer, into the room the foot leaves (`bring`).
export function mountSearchDemo(root) {
  const el = root.querySelector("[data-search-demo]");
  if (!el) return () => {};
  const input = el.querySelector("[data-question]");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let index = "bm25", glide = { stop: () => {} }, frame = 0;
  // The rows the sentence names stand in view (timeline.mjs `roomFor`), the answer kept where both do not fit; a
  // control picked from the keyboard keeps its focus in view, and the rows come with it only where all of them fit.
  // On a phone the rows start a screen under the presets; on a desktop the panel stands in one window, but a shorter
  // window leaves its last rows under the held foot.
  // The room is measured two frames on, once the held foot has taken the height of its new sentence (holdFoot).
  const bring = (control, keyed) => {
    glide.stop();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => {
      const rows = [...el.querySelectorAll(".sd-chunk:is(.is-first, .is-answer)")].map((row) => row.getBoundingClientRect());
      if (!rows.length) return;
      const answer = el.querySelector(".sd-chunk.is-answer")?.getBoundingClientRect() ?? rows[0];
      const held = control.getBoundingClientRect();
      const to = keyed ? roomFor(el, [held, ...rows], [held]) : roomFor(el, rows, [answer]);
      if (to !== null) glide = glidePage(to, { on: el, instant: reduced.matches });
    }); });
  };
  const show = () => {
    const question = input.value;
    const result = search(index, question);
    const top = Math.max(...result.scores, 0);
    const preset = QUESTIONS.find(([asked]) => asked === question.trim());
    for (const button of el.querySelectorAll("[data-index]")) {
      const on = button.dataset.index === index;
      button.setAttribute("aria-checked", String(on));
      button.tabIndex = on ? 0 : -1;
    }
    for (const button of el.querySelectorAll("[data-preset]")) button.setAttribute("aria-pressed", String(button.dataset.preset === question.trim()));
    // The line for the chosen index says how it scores. Under Vectors it ends on the question's vector, and each
    // passage's stands by its name, so a cosine can be worked out.
    el.dataset.index = index;
    for (const how of el.querySelectorAll("[data-how]")) how.classList.toggle("is-on", how.dataset.how === index);
    el.querySelector("[data-asked-vector]").innerHTML = `The question’s vector: <b>${terms(vectorText(question,
      { phrases: true }))}</b>`;
    for (const row of el.querySelectorAll("[data-chunk]")) {
      const i = Number(row.dataset.chunk), rank = result.ranks[i], value = result.scores[i];
      row.classList.toggle("is-first", rank === 1);
      row.classList.toggle("is-answer", Boolean(preset) && CHUNKS[i].text === preset[1]);
      row.querySelector("[data-rank]").textContent = rank ?? "–";
      row.querySelector("[data-bar]").style.width = `${top ? (value / top) * 100 : 0}%`;
      row.querySelector("[data-score]").textContent = value ? score(index, value) : "0";
      row.querySelector("[data-parts]").textContent = result.parts
        ? Object.entries(result.parts[i]).map(([name, r]) => `${name === "bm25" ? "BM25" : "vec"} ${r}`).join(" · ") : "";
      mark(row, index, question, value > 0);
    }
    el.querySelector("[data-search-line]").innerHTML = emphasis(explain(index, question));
    announceStage(el, INDEXES.find(([key]) => key === index)[1]);
  };
  el.addEventListener("click", (event) => {
    const choice = event.target.closest("[data-index]");
    const preset = event.target.closest("[data-preset]");
    if (choice) index = choice.dataset.index;
    if (preset) input.value = preset.dataset.preset;
    if (!choice && !preset) return;
    show();
    // A click from the keyboard, Enter or Space on the button, has no pointer's count (`detail`).
    bring(choice ?? preset, event.detail === 0);
  });
  const releaseFoot = holdFoot(el);
  input.addEventListener("input", show);
  el.querySelector('[role="radiogroup"]').addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const keys = INDEXES.map(([key]) => key);
    const step = ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : -1;
    index = keys[(keys.indexOf(index) + step + keys.length) % keys.length];
    show();
    const chosen = el.querySelector(`[data-index="${index}"]`);
    chosen.focus();
    bring(chosen, true);
  });
  show();
  return () => {
    cancelAnimationFrame(frame);
    glide.stop();
    releaseFoot();
  };
}
