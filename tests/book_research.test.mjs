import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { checkpointAnswers } from "../book/learn/checkpoint-answers.mjs";
import { lessonMarkdown } from "../book/learn/code-card.mjs";
import { checkpointLesson, searchFields, searchLessons } from "../book/learn/learning-path.mjs";
import { chart, mountResearch, researchCase, stageCases } from "../book/learn/research.mjs";
import { studies, studyFor, studyGroups } from "../book/learn/studies.mjs";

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

test("a speedup is drawn against its baseline, and conditions measured on two task sets keep one order", () => {
  // A bar ends at its value over the study's scale; no value passes the end of its scale or its grid.
  for (const study of studies.filter(s => !s.facts))
    for (const [, rows] of studyGroups(study))
      for (const [, n] of rows) assert.ok(n >= 0 && n <= (study.outOf ?? study.scale ?? 100), study.lesson);
  // KernelBench-Verified: the same kernels, scored twice. Each bar carries the line at 1×, PyTorch's own speed,
  // so the verified bar stops short of it.
  const speed = chart(studyFor("evolve"));
  for (const [n, width] of [[1.43, 95.3], [0.88, 58.7]])
    assert.ok(speed.includes(`width:${width}%`) && speed.includes(`>${n}×<`), String(n));
  assert.equal((speed.match(/<b style="left:66\.7%"><\/b>/g) ?? []).length, 2);
  assert.match(speed, /class="study-parity"><b aria-hidden="true"><\/b>1×: as fast as PyTorch<\/p>/);
  // RRSI: the same three harnesses on the tasks they evolved on, then on benchmarks they never saw; scores, not
  // percentages, so no value is printed with a percent sign.
  const harness = studyFor("optimize");
  const sets = chart(harness).split('class="study-rows">').slice(1);
  assert.equal(sets.length, 2);
  assert.equal(new Set(harness.groups.map(([, rows]) => rows.map(([label]) => label).join())).size, 1);
  assert.match(sets[0], /Legal tasks it evolved on.*>89\.4<.*>92\.8<.*>90\.5</s);
  assert.match(sets[1], /Three benchmarks it never saw.*>39\.7<.*>40\.3<.*>43\.6</s);
  assert.doesNotMatch(chart(harness), /%</);
  // Candidates and studies are counted one square each.
  for (const [id, total, hits] of [["testloop", 120, [6, 119]], ["self-edit", 26, [23, 4]]]) {
    const grids = chart(studyFor(id)).split('class="study-dots">').slice(1).map(part => part.split("</div>")[0]);
    assert.deepEqual(grids.map(part => part.match(/<i[ >]/g).length), [total, total], id);
    assert.deepEqual(grids.map(part => (part.match(/class="hit"/g) ?? []).length), hits, id);
  }
  const lessons = chart(studyFor("experience"));
  for (const value of [43.1, 49.1, 53.7])
    assert.ok(lessons.includes(`width:${value}%`) && lessons.includes(`>${value}%<`), String(value));
  // The copied lesson prints each value in its unit, and names the task set a row was measured on.
  const copied = id => lessonMarkdown(pages.find(page => page.id === id));
  assert.match(copied("evolve"), /\n- Standard protocol · 1\.43×\n- Verified protocol · 0\.88×\n/);
  assert.match(copied("optimize"), /\n- Three benchmarks it never saw: RRSI · 43\.6\n/);
  assert.match(copied("testloop"), /\n- Plus where to repair · 119 \/ 120\n/);
  // A chart whose longest value passes 7 characters widens its value column to that length, so "119 / 120" stays on
  // one line; the charts of shorter values keep the column the stylesheet gives.
  assert.ok(chart(studyFor("testloop")).includes('<figure class="study-chart" style="--study-value:9ch">'));
  for (const study of studies.filter(s => s.lesson !== "testloop")) assert.doesNotMatch(chart(study), /--study-value/);
});

test("a lesson's research guide stands after its chapter, on the page and in the copy", () => {
  // Go deeper lists the chapter, then the guide that goes past it, then the code.
  const app = read("book/learn/app.mjs");
  const [chapter, guide, code] = ['"The full chapter"', "lesson.guide ? moreEntry(onGitHub(lesson.guide.doc)",
    '"The code behind this lesson"'].map(text => app.indexOf(text));
  assert.ok(chapter > 0 && chapter < guide && guide < code);
  const evolve = pages.find(page => page.id === "evolve");
  assert.match(lessonMarkdown(evolve), new RegExp(String.raw`- Chapter: \S+phase24-evolve-programs\.md\n`
    + String.raw`- Guide, When is a faster kernel real\? \S+/docs/kernel-agents\.md\n- Code: `));
  // The case on the coding stage's checkpoint lesson asks what a failure reports, and leaves to the checkpoint
  // which line to edit.
  const coding = lessons.find(lesson => lesson.id === "testloop");
  assert.equal(checkpointLesson(lessons, coding.group).id, "testloop");
  assert.doesNotMatch(JSON.stringify(studyFor("testloop")), /line 5|expenses\[1:\]|Edit line/);
});
