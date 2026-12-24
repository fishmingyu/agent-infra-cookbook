// Three Orchestration sections keep a still picture (book/learn/sketches.mjs) beside the lessons' flow figures: the four
// ways to drive a harness at the end of Harness as a Worker, the branches of examples/77_isolate_workers.py's three
// tasks and what each may write, and the two ways examples/79_call_orchestrator.py's workers write a line to the file
// of asks. What they draw is checked here against the examples and the code they are taken from.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { ASKED, ASKED_TOO, TASKS, sketchIds, sketchMarkup } from "../book/learn/sketches.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = (id) => course.lessons.find((entry) => entry.id === id);
const pinned = read("tests/test_examples.py");
// The lines a test pins as an example's output, without their quotes.
const printed = (test) => pinned.slice(pinned.indexOf(`def ${test}`)).split("\n\n\n")[0].split("\n")
  .map((line) => line.trim().replace(/^\[?['"]|['"],?\]?$/g, "").trim());

const LESSONS = ["harness", "workers", "integrate", "ask", "switch"];
// A lesson's sections drawn as sketches: its resources, then those at its end, after its idea to keep (lead-ins.mjs).
const ended = (id) => leadSections(id).filter((section) => section.sketch)
  .map(({ sketch, ...section }) => ({ kind: "sketch", figure: sketch, ...section }));
const sketched = (id) => [...lesson(id).resources.filter((block) => block.kind === "sketch"), ...ended(id)];

test("three orchestration sections keep a still picture, and every picture is used once", () => {
  const blocks = LESSONS.flatMap(sketched);
  assert.deepEqual(LESSONS.flatMap((id) => sketched(id).map((block) => [id, block.figure])),
    [["harness", "drive-ways"], ["workers", "task-branches"], ["ask", "ask-ways"]]);
  assert.deepEqual(blocks.map((block) => block.figure).sort(), sketchIds().sort());
  // Harness as a Worker builds one of four ways to drive a harness: the four stand at its end, after its idea.
  assert.match(leadIn("harness", "end"), /^<div class="lead-in is-end"><div class="lead-section"><section class="resource-sketch">/);
  for (const id of LESSONS) {
    const markup = lessonResourcesMarkup(lesson(id));
    assert.doesNotMatch(markup, /\*\*|undefined/, id);
    assert.equal((markup.match(/class="resource-sketch[" ]/g) ?? []).length,
      lesson(id).resources.filter((block) => block.kind === "sketch").length, id);
  }
  for (const block of blocks) {
    // A heading, a sentence that leads to the picture, and the picture with words for it.
    assert.ok(block.title && block.text, block.figure);
    assert.match(sketchMarkup(block), /<div class="sk" data-sketch="[a-z-]+" role="img" aria-label="[^"]{60,}">/);
    // A lead is one sentence, or two where one would pack its rules together, and never more than 270 characters.
    const words = [block.text].flat().join(" ").replace(/\*\*|`/g, "");
    assert.ok(words.split(/(?<=[.?!])\s+(?=[A-Z])/).length <= 2 && words.length <= 270, `${block.figure}: ${words}`);
  }
});

test("the branches are the example's three tasks, each with the paths it may write, and main writes nothing", () => {
  const lines = printed("test_isolate_workers_example");
  for (const task of TASKS) assert.ok(lines.includes(`task ${task.name}: writes ${task.writes.join(", ")}`), task.name);
  const branches = sketchMarkup(lesson("workers").resources.find((block) => block.figure === "task-branches"));
  assert.ok(branches.includes('<span class="sk-head">What it may write</span>'));
  assert.match(branches, /<small>nothing:<\/small>.*FORMAT\.md.*report\.py.*<small>stay Kim’s<\/small>/s);
  assert.ok(lines.includes("in Kim's own checkout, on main: FORMAT.md, report.py"));
  for (const task of TASKS) assert.ok(branches.includes(`<code>worktrees/${task.name}</code>`), task.name);
});

test("the two ways to ask are the example's two workers, and the file of asks holds a line for each", () => {
  const example = read("examples/79_call_orchestrator.py");
  const lines = printed("test_call_orchestrator_example");
  assert.ok(lines.includes("travel-total can call the MCP tool ask; meals-total can run the program ask.py in its shell"));
  for (const asked of [ASKED, ASKED_TOO]) {
    assert.ok(lines.includes(`${asked.worker} asked ${asked.to} and ended its turn (${asked.id}): ${asked.question}`));
    assert.ok(example.includes(`"${asked.worker}": "${asked.question}"`), asked.worker);
  }
  // Its fields named and ordered as Asks.ask writes them, which json.dumps joins with ", " and ": ".
  const writer = read("agent/ext/orchestration/ask.py");
  assert.ok(writer.includes('{"ask": ask.id, "worker": worker, "to": ask.to, "question": ask.question}'));
  assert.ok(writer.includes('options = ["--asks", str(self.file.resolve()), "--worker", worker] if worker else []'));
  const ways = sketchMarkup(lesson("ask").resources.find((block) => block.figure === "ask-ways"));
  const asks = [...ways.matchAll(/<span class="sk-line">(.*?)<\/span><\/span>(?=<span class="sk-line">|<\/code>)/g)]
    .map(([, line]) => line.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"'));
  assert.deepEqual(asks, [ASKED, ASKED_TOO].map(({ id, worker, to, question }) => JSON.stringify({ ask: id, worker, to, question })
    .replace(/","/g, '", "').replace(/":"/g, '": "')));
  for (const command of [`ask(to=&quot;${ASKED.to}&quot;, question=&quot;${ASKED.question}&quot;)`,
    `python ask.py --asks … --worker ${ASKED_TOO.worker} --to ${ASKED_TOO.to} &quot;${ASKED_TOO.question}&quot;`]) {
    assert.ok(ways.replace(/<[^>]+>/g, "").includes(command), command);
  }
});

// The rules inside each `@container sketch (...)` block of sketches.css, with the width it applies under.
const narrowBlocks = (css) => [...css.matchAll(/@container sketch \(max-width: (\d+)px\) \{/g)].map((found) => {
  let depth = 1, at = found.index + found[0].length;
  while (depth) depth += { "{": 1, "}": -1 }[css[at++]] ?? 0;
  return { under: Number(found[1]), rules: css.slice(found.index + found[0].length, at - 1) };
});

test("in a section too narrow for a sketch's columns they stand one under another, and nothing scrolls sideways", () => {
  const css = read("book/learn/sketches.css");
  // The section is the container a sketch's layout reads, so a sketch fits its column, not the window.
  assert.match(css, /^\.resource-sketch \{ container: sketch \/ inline-size; \}$/m);
  const blocks = narrowBlocks(css);
  // Its words keep their size: a narrow layout moves things and never sets a font smaller.
  for (const { rules } of blocks) assert.doesNotMatch(rules, /font(-size)?:|zoom|scale\(/);
  assert.doesNotMatch(css, /overflow-x: auto/);
  for (const block of LESSONS.flatMap(sketched)) {
    const markup = sketchMarkup(block);
    const root = markup.match(/role="img" aria-label="[^"]*"><div class="([a-z-]+)/)[1];
    const names = new RegExp(`\\.${root}s?\\b|\\.${root.replace(/s$/, "")}\\b`);
    assert.ok(blocks.some(({ rules }) => names.test(rules)), `${block.figure}: no narrow layout for .${root}`);
  }
});
