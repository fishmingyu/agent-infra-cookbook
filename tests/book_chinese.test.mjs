// The Chinese book (scripts/build_book.py) is the English one with its words in Chinese, so its figures and films keep
// the English ones' stages, frames, parts and events, and explain each in Chinese.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

import * as englishFilms from "../book/learn/films.mjs";
import * as englishFlow from "../book/learn/flow.mjs";
import { CAPTION_MOST } from "./captions.mjs";

const folder = mkdtempSync(join(tmpdir(), "chinese-book-"));
after(() => rmSync(folder, { recursive: true, force: true }));
execFileSync(process.env.PYTHON ?? "python3", ["-c",
  "import sys; from pathlib import Path; from scripts import build_book; build_book.build(Path(sys.argv[1]) / 'html')",
  folder], { cwd: new URL("..", import.meta.url), stdio: "pipe", timeout: 60000 });
const learn = join(folder, "html", "zh", "learn");
const load = (name) => import(pathToFileURL(join(learn, name)));

const course = JSON.parse(readFileSync(join(learn, "curriculum.json"), "utf8"));
const lessons = [course.introduction, ...course.lessons];
// A lesson's figures: its own, and each its resources play by name.
const figuresOf = (lesson) => [lesson.id, ...(lesson.resources ?? [])
  .flatMap((block) => (block.kind === "flow" && block.figure ? [block.figure] : []))]
  .filter((id) => englishFlow.hasFlow(id) && id !== "output");
const isChinese = (text) => /[\u3400-\u9fff]/.test(text);
// A film as its page opens, then under each choice of each of its controls.
const settingsOf = (film) => [{}, ...(film.controls ?? []).flatMap((control) =>
  control.options.map((option) => ({ [control.key]: option.value })))];

test("every module and every script of the Chinese book's page still parses", () => {
  const modules = readdirSync(learn).filter((name) => name.endsWith(".mjs"));
  assert.ok(modules.length > 50);
  for (const name of ["app.mjs", "engineering.mjs", "flow.mjs", "request-ui.mjs"]) assert.ok(modules.includes(name));
  // One process reads them all: a module is parsed, and nothing in it runs.
  const check = `import { readFileSync } from "node:fs"; import vm from "node:vm";
    for (const path of process.argv.slice(1))
      new vm.SourceTextModule(readFileSync(path, "utf8"), { identifier: path });`;
  execFileSync(process.execPath, ["--experimental-vm-modules", "--no-warnings", "--input-type=module", "-e", check,
    ...modules.map((name) => join(learn, name))], { stdio: "pipe", timeout: 60000 });
  const page = readFileSync(join(learn, "..", "index.html"), "utf8");
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length > 0);
  for (const [, script] of scripts) new vm.Script(script);
});

test("a lesson's figures keep their stages, frames and parts, and say each frame in Chinese", async () => {
  const flow = await load("flow.mjs"), { textWidth } = await load("text.mjs");
  const figures = lessons.flatMap(figuresOf);
  assert.ok(figures.length > 15, `${figures.length} figures`);
  for (const id of figures) for (const layout of [undefined, "phone"]) {
    const english = englishFlow.flowStages(id), stages = flow.flowStages(id);
    assert.deepEqual(stages.map(({ frames, tag }) => [frames, Boolean(tag)]),
      english.map(({ frames, tag }) => [frames, Boolean(tag)]), id);
    stages.forEach((stage, s) => {
      assert.ok(isChinese(stage.name), `${id}: ${stage.name}`);
      for (let f = 0; f < stage.frames; f++) {
        const there = englishFlow.flowState(id, s, f, { layout }), here = flow.flowState(id, s, f, { layout });
        const at = `${id}, ${layout ?? "wide"}, ${stage.name}, frame ${f + 1}`;
        assert.ok(isChinese(here.caption), `${at}: ${here.caption}`);
        // At most 55 characters, a letter counting half, so it takes as many lines as the English one (DESIGN.md).
        assert.ok(textWidth(here.caption.replaceAll("`", "")) <= CAPTION_MOST, `${at}: ${here.caption}`);
        // The same parts and lines stand, lit as they are in English.
        assert.deepEqual(Object.keys(here.things), Object.keys(there.things), at);
        for (const key of Object.keys(here.things)) {
          assert.deepEqual([here.things[key].show, here.things[key].is], [there.things[key].show, there.things[key].is],
            `${at}: ${key}`);
        }
      }
    });
    assert.doesNotMatch(flow.flowMarkup(id, { layout }), /\bundefined\b|\bNaN\b/, id);
  }
});

test("a film plays the same events under each choice and explains them in Chinese", async () => {
  const { events, films } = await load("films.mjs");
  assert.ok(lessons.filter((lesson) => lesson.id in films).length > 5);
  for (const [id, film] of Object.entries(films)) {
    const settings = settingsOf(film);
    assert.deepEqual(settings, settingsOf(englishFilms.films[id]), id);
    for (const setting of settings) {
      const english = englishFilms.events(id, setting), chinese = events(id, setting);
      assert.deepEqual(chinese.events.map(({ actor, phase }) => [actor, phase]),
        english.events.map(({ actor, phase }) => [actor, phase]), `${id}, ${JSON.stringify(setting)}`);
      for (const text of [...chinese.phases.flatMap(({ title, takeaway }) => [title, takeaway]),
        ...chinese.events.map((event) => event.note)])
        assert.ok(isChinese(text), `${id}, ${JSON.stringify(setting)}: ${text}`);
    }
  }
});

test("a stage is named alike in a lesson's code and in the figure that plays it", async () => {
  const flow = await load("flow.mjs"), { events, films } = await load("films.mjs");
  const { lessonDiagrams } = await load("lesson-diagram-content.mjs");
  const { SEARCH_STAGES } = await load("search-demo.mjs");
  const marked = lessons.filter((lesson) => lesson.steps);
  assert.ok(marked.length > 40, `${marked.length} lessons`);
  for (const lesson of marked) {
    const { id } = lesson;
    const names = lessonDiagrams[id] ? lessonDiagrams[id].stages.map((stage) => stage.name)
      : flow.hasFlow(id) ? flow.flowStages(id).map((stage) => stage.name)
        : settingsOf(films[id]).flatMap((setting) => events(id, setting).phases.map((phase) => phase.title));
    if (id === "indexes") names.push(...SEARCH_STAGES);
    for (const figure of figuresOf(lesson).filter((figure) => figure !== id))
      names.push(...flow.flowStages(figure).map((stage) => stage.name));
    for (const name of Object.keys(lesson.steps)) assert.ok(names.includes(name), `${id}: ${name}`);
  }
});

test("a lesson's still sections, the path's stages and the research cases are in Chinese", async () => {
  const { leadSections } = await load("lead-ins.mjs"), { studies } = await load("studies.mjs");
  // A run of three words between two tags is a sentence or a label; a name in code and a figure's sample text are not.
  const sentences = (html) => html.replace(/<(svg|code|pre)[\s\S]*?<\/\1>/g, " ").split(/<[^>]*>/)
    .filter((text) => /[a-z]{2,} [a-z]+ [a-z]+/.test(text.replace(/`[^`]*`/g, "")));
  for (const { id } of lessons) for (const { figure, ...section } of leadSections(id))
    for (const value of Object.values(section)) if (typeof value === "string")
      for (const text of sentences(value)) assert.ok(isChinese(text), `${id}: ${text.trim()}`);
  for (const { id, label, description, milestone, checkpoint } of course.groups)
    for (const text of [label, description, milestone, checkpoint]) assert.ok(isChinese(text), `${id}: ${text}`);
  for (const { lesson, title, measure, finding, limit, question, choices } of studies)
    for (const text of [title, measure, finding, limit, question,
      ...choices.flatMap(({ action, result, why }) => [action, result, why])])
      assert.ok(isChinese(text), `${lesson}: ${text}`);
});

test("the home map plays the turn of its loop that the English one plays, at every stage", async () => {
  const english = await import("../book/learn/engineering.mjs"), chinese = await load("engineering.mjs");
  const pages = [course.introduction, ...course.lessons];
  for (const phone of [false, true]) for (const stage of [null, ...course.groups.map(({ id }) => id)]) {
    const plan = ({ engineeringSpec, lapPlan }) =>
      lapPlan(engineeringSpec({ lessons: pages, stage, phone }).layout);
    assert.ok(plan(chinese), `${phone ? "phone" : "wide"} ${stage ?? "all"}`);
    assert.deepEqual(plan(chinese), plan(english), `${phone ? "phone" : "wide"} ${stage ?? "all"}`);
  }
});

test("search finds a lesson by its Chinese name, its English one and what a reader types for either", async () => {
  const { searchFields, searchLessons } = await load("learning-path.mjs");
  const pages = [course.introduction, ...course.lessons];
  const first = (query) => searchLessons(pages, query, (lesson) => searchFields(lesson, course.groups))[0]?.id;
  for (const query of ["子 Agent", "子agent", "子智能体", "Subagents"]) assert.equal(first(query), "subagents", query);
  for (const query of ["上下文压缩", "compaction"]) assert.equal(first(query), "compaction", query);
  for (const query of ["技能", "Skills"]) assert.equal(first(query), "skills", query);
});

test("the search demo labels each question in Chinese but scores the example's original words", async () => {
  const english = await import("../book/learn/search-demo.mjs"), chinese = await load("search-demo.mjs");
  const buttons = [...chinese.searchDemoMarkup().matchAll(/data-preset="([^"]+)"[^>]*>([^<]+)<\/button>/g)];
  assert.deepEqual(buttons.map(([, query]) => query), english.QUESTIONS.map(([query]) => query));
  for (const [, query, label] of buttons) {
    assert.ok(isChinese(label), label);
    for (const [index] of english.INDEXES)
      assert.deepEqual(chinese.search(index, query), english.search(index, query), `${index}: ${query}`);
  }
});

test("a text is counted, measured and broken as it reads, in Chinese without spaces to go by", async () => {
  const { chineseLines, lastWord, readingWords, textWidth, wordBreaks } = await load("text.mjs");
  const last = (text) => text.slice(lastWord(text));
  const english = "Loop sends request 1 to the model.";
  assert.deepEqual([readingWords(english), textWidth(english), chineseLines(english, 10), last(english)],
    [7, english.length, null, "model."]);
  // A character is two letters wide and takes 0.6 of a word's time; the last word is the last two characters.
  const chinese = "Loop 把请求 1 发给模型。";
  assert.deepEqual([readingWords(chinese), textWidth(chinese), last(chinese)], [6, 24, "模型。"]);
  assert.equal(last("运行 `sh -c`"), "`sh -c`");
  // No line starts with a closing mark or ends on an opening one, and a Latin word stays whole.
  assert.deepEqual(chineseLines("先看看文件（在不在），再运行 run_command。", 12, 2),
    ["先看看文件", "  （在不", "  在），再运", "  行", "  run_command。"]);
  // A narrow title may break where a word starts, never before a mark or after an opening one, nor inside a tag.
  assert.equal(wordBreaks("什么文件，什么时候（什么 <code>a 文件</code>）？"),
    "什么<wbr>文件，<wbr>什么时候（什么 <code>a <wbr>文件</code>）？");
  assert.equal(wordBreaks("Can the next turn &amp; the summary agree?"), "Can the next turn &amp; the summary agree?");
});

test("the counters and their short labels in the player are in Chinese, apart from names in the code", async () => {
  const flow = await load("flow.mjs");
  // Check both the full labels and those shown after scrolling past them. Values include the example's own output.
  const figures = lessons.flatMap(figuresOf).map((id) => [id, flow.flowMarkup(id)]);
  for (const pattern of [/data-metric="[^>]*><span>([\s\S]*?)<\/span>/g, /data-tally="[^>]*>([^<]*) <b/g]) {
    const labels = figures.flatMap(([id, html]) => Array.from(html.matchAll(pattern), ([, label]) => [id, label]));
    assert.ok(labels.length > 0);
    for (const [id, label] of labels)
      assert.ok(isChinese(label) || ["Loop", "wait_agent"].includes(label), `${id}: ${label}`);
  }
});
