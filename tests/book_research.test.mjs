import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { checkpointAnswers } from "../book/learn/checkpoint-answers.mjs";
import { lessonMarkdown } from "../book/learn/code-card.mjs";
import { checkpointLesson, searchFields, searchLessons } from "../book/learn/learning-path.mjs";
import { chart, mountResearch, researchCase, stageCases } from "../book/learn/research.mjs";
import { studies, studyFor } from "../book/learn/studies.mjs";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const { groups, lessons, introduction } = JSON.parse(read("book/learn/curriculum.json"));
const pages = [introduction, ...lessons];
const icon = name => `<svg data-icon="${name}"></svg>`;

test("each published case has one host, two paths, a source and a next case, independent of lesson progress", () => {
  const guide = read("docs/research-cases.md");
  const app = read("book/learn/app.mjs");
  const home = app.slice(app.indexOf("function home()"), app.indexOf('class="path-section"'));
  assert.ok(home.includes("hero-cta") && home.includes("${runtimeMap()}"));
  assert.doesNotMatch(home, /spotlight|researchCase|stageCases|study-chart|carousel/);
  const links = groups.map(group => stageCases(lessons.filter(lesson => lesson.group === group.id), icon)).join("");
  assert.equal(new Set(studies.map(s => s.lesson)).size, studies.length);
  assert.equal(new Set(studies.map(s => s.url)).size, studies.length);
  assert.equal((links.match(/href="#\/case\//g) ?? []).length, studies.length);
  for (const [index, study] of studies.entries()) {
    const lesson = pages.find(page => page.id === study.lesson);
    const panel = researchCase(lesson, icon);
    assert.ok(panel.includes(chart(study)));
    assert.ok(guide.includes(`(${study.url})`) && panel.includes(`href="${study.url}"`));
    assert.ok(links.includes(`href="#/case/${lesson.id}"`));
    assert.ok(panel.includes(`href="#/case/${studies[(index + 1) % studies.length].lesson}"`));
    assert.ok(panel.includes(`href="#/lesson/${lesson.id}/0"`));
    assert.equal((panel.match(/type="radio"/g) ?? []).length, 2);
    assert.equal((panel.match(/data-works="true"/g) ?? []).length, 1);
    assert.equal((panel.match(/case-outcome" [^>]*aria-hidden="true"/g) ?? []).length, 2);
    assert.doesNotMatch(panel, /\bchecked\b|data-action="finish"/);
    for (const choice of study.choices) {
      assert.equal(choice.path.length, 3);
      assert.ok(panel.includes(choice.action) && panel.includes(choice.why));
    }
  }
  for (const lesson of pages.filter(page => !studyFor(page.id))) assert.equal(researchCase(lesson, icon), "");
});

test("the tool experiment draws tasks, percentage bars share units and conditional measures keep their labels", () => {
  const dots = chart(studyFor("discovery")).split('class="study-dots">').slice(1).map(part => part.split("</div>")[0]);
  assert.deepEqual(dots.map(part => part.match(/<i[ >]/g).length), [60, 60]);
  assert.deepEqual(dots.map(part => part.match(/class="hit"/g).length), [5, 34]);
  for (const [id, values] of [["swarm", [57.8, 66.7]], ["program", [22.7, 57.9]], ["compaction", [56.7, 68.5]]]) {
    const result = chart(studyFor(id));
    for (const value of values) assert.ok(result.includes(`width:${value}%`) && result.includes(`>${value}%<`));
  }
  const recall = chart(studyFor("retrieval"));
  assert.doesNotMatch(recall, /study-bar/);
  assert.match(recall, /70\.0%.*All evidence found.*40\.7%.*Correct when all was found/s);
  const [up, down] = studyFor("eval").facts.map(pair => Number(pair[0]));
  assert.deepEqual([up + down, up - down], [894, 70]);
  assert.match(chart(studyFor("tracing")), /30.*Median.*4\.5 to 701.*90%/s);
});

test("each choice exposes only its own result until the page releases its listeners", () => {
  // A page in transition can have a neighbor containing another set of the same controls.
  const node = hidden => ({
    listeners: {},
    addEventListener(name, fn) { this.listeners[name] = fn; },
    removeEventListener(name, fn) { if (this.listeners[name] === fn) delete this.listeners[name]; },
    setAttribute(key, value) { this[key] = value; },
    getAttribute(key) { return this[key]; },
    "aria-hidden": String(hidden),
  });
  const form = node(false), prompt = node(false), answers = [node(true), node(true)];
  const visible = items => items.filter(item => item["aria-hidden"] === "false");
  form.querySelector = () => prompt;
  form.querySelectorAll = () => answers;
  const release = mountResearch({ querySelector: key => key === ".case-example" ? form : null });
  for (const value of ["0", "1", "0"]) {
    form.listeners.change({ target: { value } });
    assert.deepEqual(visible([prompt, ...answers]), [answers[Number(value)]]);
  }
  release();
  assert.deepEqual(form.listeners, {});
});

test("a paper is searchable and copied with its conditions and both possible decisions", () => {
  const find = query => searchLessons(pages, query, lesson => searchFields(lesson, groups));
  assert.deepEqual(new Set(find("research cases").map(lesson => lesson.id)), new Set(studies.map(s => s.lesson)));
  for (const study of studies) {
    const match = find(study.paper)[0];
    assert.equal(match.id, study.lesson);
    const markdown = lessonMarkdown(match);
    const expected = [study.question, study.url, study.date, study.finding, study.limit];
    for (const part of [...expected, ...study.choices.map(c => c.why)]) assert.ok(markdown.includes(part), part);
  }
});

test("every stage offers a worked answer and evidence before completion", () => {
  assert.deepEqual(Object.keys(checkpointAnswers).sort(), groups.map(g => g.id).sort());
  for (const group of groups) {
    const last = checkpointLesson(lessons, group.id);
    const { answer, evidence } = checkpointAnswers[group.id];
    assert.ok(last && group.checkpoint && answer && evidence);
    assert.notEqual(answer, evidence);
  }
  const app = read("book/learn/app.mjs");
  assert.match(app, /\$\{stageCheckpoint\(lesson\)\}/);
  assert.match(app, /<details><summary>.*Compare a worked answer<\/summary>/);
  assert.match(app,
    /if \(route\.id && !route\.atCase\) \{\s+progress\.last = route\.id/);
});
