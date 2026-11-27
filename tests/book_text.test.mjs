// The words the book shows read as one book: its prose takes the curly apostrophe (it’s, Kim’s), spells the noun
// licence, and a count's noun takes its plural. What a person or a model says, a task and a line a program prints
// are quoted as they are: such a line in a film's label is listed in SAID below and left as written.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { events, films } from "../book/learn/films.mjs";
import { flowStages, hasFlow } from "../book/learn/flow.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lessons = [course.introduction, ...course.lessons];
// Fields that hold code, paths or commands, not prose.
const CODE = new Set(["code", "codeSteps", "example", "href", "source", "doc", "id", "url", "snippets", "moreExamples"]);
const strings = (value, key = "") => CODE.has(key) ? [] : typeof value === "string" ? [value]
  : Array.isArray(value) ? value.flatMap((item) => strings(item))
    : value && typeof value === "object" ? Object.entries(value).flatMap(([name, item]) => strings(item, name)) : [];
// Inline code in the text keeps its own quotes.
const prose = (text) => text.replace(/`[^`]*`/g, "");
// Quoted as written: a task a person gives and an answer a model gives in a film's label.
const SAID = ["Add Hotel Lumen's July invoice to the report.", "Your team's approved total is $1,005."];

function shown(id) {
  const lesson = lessons.find((item) => item.id === id);
  const diagram = lessonDiagrams[id];
  return [...strings(lesson), ...(diagram ? strings({ title: diagram.title, cells: diagram.cells, stages: diagram.stages }) : []),
    ...(hasFlow(id) ? flowStages(id).flatMap((stage) => strings(stage)) : []),
    ...(films[id] ? events(id).events.flatMap((event) => [event.label, event.note ?? ""].map(String)) : [])];
}

test("the book's prose takes the curly apostrophe and spells the noun licence, in every lesson", () => {
  const wrong = [];
  for (const { id } of lessons) for (const text of shown(id)) {
    if (SAID.includes(text)) continue;
    if (/[A-Za-z]'[a-z]/.test(prose(text))) wrong.push(`${id}: ${text}`);
    if (/\blicens(e|es)\b/.test(prose(text))) wrong.push(`${id}: the noun is licence: ${text}`);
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
