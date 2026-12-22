// The words the book shows read as one book: its prose takes the curly apostrophe (it’s, Kim’s), American spelling
// (color, labeled, license, summarize), and a count's noun takes its plural. What a person or a model says, a task and a line a program prints
// are quoted as they are: such a line in a film's label is listed in SAID below and left as written.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { events, films } from "../book/learn/films.mjs";
import { flowStages, hasFlow } from "../book/learn/flow.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { leadParts } from "../book/learn/lesson-resources.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lessons = [course.introduction, ...course.lessons];
// Fields that hold code, paths or commands, not prose.
const CODE = new Set(["code", "codeSteps", "example", "href", "source", "doc", "id", "url", "snippets", "moreExamples"]);
const strings = (value, key = "") => CODE.has(key) ? [] : typeof value === "string" ? [value]
  : Array.isArray(value) ? value.flatMap((item) => strings(item))
    : value && typeof value === "object" ? Object.entries(value).flatMap(([name, item]) => strings(item, name)) : [];
// Inline code in the text keeps its own quotes.
const prose = (text) => text.replace(/`[^`]*`/g, "");
// The book spells as American English does. "cancelled" is the exception: it is the state the runtime saves, Python's
// spelling (CancelledError), and an American one too. A name in code keeps its own spelling, in backticks.
const BRITISH = new RegExp("\\b(?:\\w*colour\\w*|\\w*labell(?:ed|ing|er)|licences?|centre[ds]?|centring|grey(?:s|ed|ish)?|"
  + "\\w*(?:summari|recogni|memori|organi|prioriti|minimi|maximi|normali|seriali|reali|speciali|categori|authori|itemi|"
  + "tokeni|parameteri|optimi|customi|initiali|visuali|synchroni|standardi|utili|finali|generali|locali|quanti)"
  + "s(?:e|es|ed|ing|ation|ations|er|ers)|\\w*(?:behavio|neighbo|favo|hono|flavo|rumo|labo|humo|vapo|endeavo|rigo|vigo)"
  + "ur\\w*|(?:travel|signal|model|tunnel|total)l(?:ed|ing|er|ers)|defence|offence|judgement|"
  + "acknowledgement\\w*)\\b", "i");
// Quoted as written: a task a person gives and an answer a model gives in a film's label.
const SAID = ["Add Hotel Lumen's July invoice to the report.", '"I don\'t know your name."'];

// Every setting a film offers, one at a time, so a line one option alone shows is read too.
function filmSettings(id) {
  const controls = films[id].controls ?? [];
  return [{}, ...controls.flatMap((control) => control.options.map((option) => ({ [control.key]: option.value })))];
}

function shown(id) {
  const lesson = lessons.find((item) => item.id === id);
  const diagram = lessonDiagrams[id];
  return [...strings(lesson), ...(diagram ? strings({ title: diagram.title, cells: diagram.cells, stages: diagram.stages }) : []),
    ...(hasFlow(id) ? flowStages(id).flatMap((stage) => strings(stage)) : []),
    ...(films[id] ? filmSettings(id).flatMap((settings) => {
      const film = events(id, settings);
      return [...film.phases.flatMap((phase) => [phase.title, phase.takeaway ?? ""].map(String)),
        ...film.events.flatMap((event) => [event.label, event.note ?? ""].map(String))];
    }) : [])];
}

test("the book's prose takes the curly apostrophe and American spelling, in every lesson", () => {
  const wrong = [];
  for (const { id } of lessons) for (const text of shown(id)) {
    if (SAID.includes(text)) continue;
    if (/[A-Za-z0-9*_]'[a-z]/.test(prose(text))) wrong.push(`${id}: ${text}`);
    // A plural's possessive: the chunks’ own text.
    if (/[a-z]s' [a-z0-9]/.test(prose(text))) wrong.push(`${id}: a plural's possessive: ${text}`);
    const british = prose(text).match(BRITISH);
    if (british) wrong.push(`${id}: American spelling, not ${british[0]}, in ${text}`);
  }
  assert.deepEqual(wrong, []);
});

test("a count's noun in a film takes its plural: 2 entries, never 2 entrys", () => {
  for (const id of Object.keys(films)) for (const event of events(id).events) {
    assert.doesNotMatch(String(event.label), /\b\d+ \w*[b-df-hj-np-tv-z]ys\b/i, `${id}: ${event.label}`);
    for (const bar of Object.values(event.bars ?? {})) for (const segment of bar)
      assert.doesNotMatch(String(segment.label), /\b\d+ \w*[b-df-hj-np-tv-z]ys\b/i, `${id}: ${segment.label}`);
  }
});

// A figure's title is set in title case (DESIGN.md, Do's and Don'ts): every word takes a capital, except an article,
// a conjunction or a preposition of three letters or fewer inside the title. A number, a name in code (setup.sh,
// read_amount) and a word after a hyphen's lowercase half are left as written.
const MINOR = new Set(["a", "an", "the", "and", "but", "or", "nor", "for", "so", "yet", "as", "at", "by", "in", "of", "off",
  "on", "per", "to", "up", "via"]);
function notTitleCase(title) {
  const words = title.split(/\s+/);
  return words.filter((word, at) => {
    const bare = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (!bare || /[\d_.]/.test(bare)) return false;
    const inside = at > 0 && at < words.length - 1 && !/[:?!]$/.test(words[at - 1]);
    if (MINOR.has(bare.toLowerCase()) && inside) return bare !== bare.toLowerCase();
    return bare.split("-").some((part) => part && part[0] !== part[0].toUpperCase());
  });
}

test("a figure's title is set in title case: every film, Run trace, lesson diagram, flow figure and walkthrough", async () => {
  const { flowMarkup } = await import("../book/learn/flow.mjs");
  const { structuredOutputMarkup } = await import("../book/learn/structured-output.mjs");
  const { toolsWalkthroughMarkup } = await import("../book/learn/tools-walkthrough.mjs");
  const { timeAxisMarkup } = await import("../book/learn/time-axis.mjs");
  assert.deepEqual(notTitleCase("Two workers, one report"), ["workers,", "one", "report"]);
  assert.deepEqual(notTitleCase("Compare Two Licenses, With One Child or Two"), []);
  assert.deepEqual(notTitleCase("setup.sh Writes Outside the Project, and the Sandbox Stops It"), []);
  assert.deepEqual(notTitleCase("A Lead, A Checker"), ["A"]);
  const headings = (markup) => [...markup.matchAll(/<(?:h2|h3 id="so-\w+-figure")[^>]*>([^<]+)<\/h[23]>/g)].map(([, title]) => title);
  const titles = [
    ...Object.entries(films).map(([id, spec]) => [`${id} film`, spec.title]),
    ...Object.entries(lessonDiagrams).map(([id, diagram]) => [`${id} diagram`, diagram.title]),
    ...lessons.filter(({ id }) => hasFlow(id)).flatMap(({ id }) => headings(flowMarkup(id)).map((title) => [`${id} flow`, title])),
    ...[structuredOutputMarkup(), toolsWalkthroughMarkup(), timeAxisMarkup()].flatMap((markup) => headings(markup)
      .filter((title) => markup.includes(`-figure">${title}`) || markup.includes(`<h2>${title}`))
      .map((title) => ["walkthrough", title])),
  ];
  assert.ok(titles.length >= 60, titles.length);
  const wrong = titles.filter(([, title]) => notTitleCase(title.replace(/&#39;/g, "’")).length).map((pair) => pair.join(": "));
  assert.deepEqual(wrong, []);
});

// How many lessons there are, and which number each has, move whenever a lesson is added or split, so a document names
// lessons by title and the book works the counts out from the curriculum. A count may stand a word or two before its
// noun ("52 interactive lessons"). The learning path guide states its counts, and tests/test_book.py checks them against
// the curriculum.
test("no document writes down a lesson count or a run of lesson numbers", () => {
  const COUNT = /\b(?:\d+|(?:twenty|thirty|forty|fifty|sixty)(?:-\w+)?|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\s+(?:[a-z][\w-]*\s+){0,2}(?:lessons|questions)\b/i;
  // "Lessons 06, 10 and 13", "lessons 1–17", "(06, 10, …)"; a single "lesson 02-b" names one lesson and stays.
  const RUN = /\blessons?\s+\d{1,2}(?:-[a-h])?(?:(?:, |,? and |–| to )\d{1,2}(?:-[a-h])?)+|\(\d{2}(?:–\d{2})?, \d{2}/i;
  const docs = ["README.md", "CONTRIBUTING.md", "DESIGN.md", "book/README.md",
    ...readdirSync(new URL("../docs", import.meta.url), { recursive: true }).filter((name) => name.endsWith(".md"))
      .map((name) => `docs/${name}`)];
  for (const doc of docs) {
    const text = readFileSync(new URL(`../${doc}`, import.meta.url), "utf8").replace(/\s+/g, " ");
    if (doc !== "docs/learning-path.md") assert.doesNotMatch(text, COUNT, doc);
    assert.doesNotMatch(text, RUN, doc);
  }
});

test("every document spells as American English does, outside its links", () => {
  const docs = ["README.md", "CONTRIBUTING.md", "DESIGN.md", "AGENTS.md", "book/README.md",
    ...readdirSync(new URL("../docs", import.meta.url), { recursive: true }).filter((name) => name.endsWith(".md"))
      .map((name) => `docs/${name}`)];
  for (const doc of docs) {
    const text = readFileSync(new URL(`../${doc}`, import.meta.url), "utf8").replace(/https?:\/\/[^\s)]+/g, "");
    assert.doesNotMatch(text, BRITISH, doc);
  }
});

test("every summary is one plain sentence with its stop, short enough for one line beside its title", () => {
  for (const lesson of [course.introduction, ...course.lessons]) {
    assert.match(lesson.summary, /^[A-Z][^*?]+\.$/, `${lesson.id}: ${lesson.summary}`);
    assert.ok(lesson.summary.length <= 85, `${lesson.id}: ${lesson.summary.length} characters`);
  }
});

// A comparison table that compares in words, rather than in counts, opens each cell with its answer: a bold lead of one
// to four words, which the page sets on a line of its own, then at most one short sentence under it, of about 14 words
// and never more than 16. A row's name may be written "Name: detail", and its detail stands on a muted line under it.
// A list of terms is written the same way, each meaning a cell. A table of counts, ranks or rates (Search Indexes',
// Evaluation's trials, Final State's five agents) is not worded: its bold marks the best value or the verdict.
const WORDED = {
  "final-state": ["Three benchmarks graded by final state, as their sources report them", "Before you trust a headline score"],
  resolved: ["Five coding benchmarks, as their sources report them", "Four agents, two graders"],
  program: ["Code Mode", "This runtime’s program beside Code Mode"],
  evolve: ["The grader one writes first, and the one that holds", "Three systems, and how their graders earn trust"],
  "self-edit": ["What the claims of recursive self-improvement rest on"],
  isolation: ["What each level shares with the host"],
  subagents: ["Where each history is kept", "Anthropic’s research lead and this runtime"],
  async: ["Inputs for the announcement", "Receipt and result", "Three ways to run the reads"],
  optimize: ["What may change, and what decides", "How others keep a prompt change"],
  swarm: ["Subagents or a swarm"],
  retries: ["What the client sends again"],
  durable: ["Where the order is recorded", "What the next process can do"],
  caching: ["What a change costs"],
  handoffs: ["Subagent, handoff or team"],
  coordination: ["Bo’s task after each submission"],
  planning: ["The plan for July–September", "Plan mode lets the model write only its plan"],
  steering: ["Steering, follow-up and interrupt"],
  "always-on": ["What wakes the agent", "With no one at the keyboard"],
  layers: ["The words of a layer", "Ways to keep an agent’s changes apart"],
  eval: ["What the scores tell you"],
  trajectory: ["What counts as a save", "Six trials of one task, told apart by their records"],
  experience: ["What keeps a bad skill out"],
};

test("a worded table's cell opens with a lead of one to four words, and at most one short sentence follows it", () => {
  const words = (text) => text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "").split(/\s+/).filter(Boolean);
  const wrong = [];
  for (const [id, titles] of Object.entries(WORDED)) {
    const lesson = course.lessons.find((item) => item.id === id);
    for (const title of titles) {
      const table = lesson.resources.flatMap((block) => block.blocks ?? [block]).find((block) => block.title === title);
      assert.ok(table, `${id}: ${title}`);
      // A dash is a cell with nothing to say, as a passed trial's record has.
      for (const row of table.rows ?? table.items) for (const cell of row.slice(1).filter((value) => value !== "—")) {
        const [, lead, rest] = cell.match(/^\*\*(.+?)\*\*(.*)$/) ?? [];
        if (!lead) { wrong.push(`${id}: no lead: ${cell}`); continue; }
        // The page sets it as a lead over its sentence (leadParts), not as a sentence that opens in bold.
        if (leadParts(cell)[0] === null) wrong.push(`${id}: not set as a lead: ${cell}`);
        if (words(lead).length > 4) wrong.push(`${id}: a lead of ${words(lead).length} words: ${cell}`);
        // A lead with a detail under it ends on its own stop, inside the bold; a lead alone fills its cell, with none.
        if (rest && !/[.?!]$/.test(lead)) wrong.push(`${id}: a lead with no stop of its own: ${cell}`);
        if (!rest && /\.$/.test(lead)) wrong.push(`${id}: a lone lead with a stop: ${cell}`);
        // The detail is a sentence of its own, so it reads the same under the lead or after it.
        if (rest && !/^ [A-Z0-9`[(a-z]/.test(rest)) wrong.push(`${id}: the lead runs into its detail: ${cell}`);
        if (rest && !/[.?!”)]$/.test(lead + rest)) wrong.push(`${id}: no full stop: ${cell}`);
        if (words(rest).length > 16) wrong.push(`${id}: a detail of ${words(rest).length} words: ${cell}`);
        if (/[.?!] [A-Z]/.test(rest.replace(/\[[^\]]*\]\([^)]*\)/g, "link"))) wrong.push(`${id}: two sentences: ${cell}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});
