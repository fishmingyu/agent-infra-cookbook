// The overview and the Run trace describe one illustrative schedule. The overlapping lists are a separate example.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { film, swarmSchedule } from "../book/learn/film-swarm.mjs";
import { SWARM_RUN } from "../book/learn/flow.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { searchFields } from "../book/learn/learning-path.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = course.lessons.find(item => item.id === "swarm");
const markup = lessonResourcesMarkup(lesson);
const panelPattern = /role="tabpanel" id="([^"]+)"([\s\S]*?)(?=<div role="tabpanel"|<\/section>)/g;
const panels = new Map([...markup.matchAll(panelPattern)].map(([, id, body]) => [id, body]));

test("each comparison starts with one selected tab and one corresponding panel", () => {
  for (const [id, selected, keys] of [["schedule", SWARM_RUN.maxRunning, [1, 3, 6]],
    ["routes", "post", ["post", "lead", "script"]]]) {
    for (const key of keys) {
      const tab = `${id}-tab-${key}`, target = `${id}-panel-${key}`, active = selected === key;
      assert.ok(markup.includes(`id="${tab}" role="tab" aria-controls="${target}"`));
      assert.ok(markup.split(`id="${tab}"`)[1].split(">")[0]
        .includes(`aria-selected="${active}" tabindex="${active ? 0 : -1}"`));
      assert.ok(panels.get(target).includes(`aria-labelledby="${tab}"`));
      assert.match(panels.get(target), new RegExp(`^.*?aria-hidden="${!active}"`, "s"));
    }
  }
});

test("Gantt bars keep one scale across limits and show every wait, the failed row and the join", () => {
  const serial = swarmSchedule(1);
  const percent = units => 100 * units / serial.answer;
  const baseline = [...serial.lanes, { start: serial.table, end: serial.answer }];
  for (const { value } of film.controls[0].options) {
    const panel = panels.get("schedule-panel-" + value);
    const { lanes, table, answer, requests } = swarmSchedule(value);
    assert.ok(panel.includes(`--join:${percent(table)}%`));
    assert.ok(panel.includes(`answers at <strong>${answer}</strong>`));
    assert.ok(panel.includes(`${requests} requests`));
    const rows = panel.split('<div class="sg-row">').slice(1);
    assert.equal(rows.length, SWARM_RUN.items.length + 1);
    rows.forEach((row, i) => {
      const { item, start, end, error } = lanes[i] ?? { item: "parent", start: table, end: answer };
      assert.equal(row.match(/<span>([^<]+)/)[1].toLowerCase(), SWARM_RUN.items[i] ?? "parent");
      assert.ok(row.includes(`>${start}–${end}</span>`));
      const bars = [...row.matchAll(/class="sg-(\w+)" style="left:(\d+)%;width:(\d+)%"/g)]
        .map(([, kind, left, width]) => [kind, Number(left), Number(width)]);
      const ref = baseline[i];
      assert.deepEqual(bars, [
        ...(start ? [["wait", 0, percent(start)]] : []),
        [error ? "failed" : item === "parent" ? "reply" : "work", percent(start), percent(end - start)],
        ["serial", percent(ref.start), percent(ref.end - ref.start)],
      ]);
    });
  }
});

test("the lesson distinguishes delegation, a batch and a peer message before introducing the example", () => {
  const [intro, example] = lesson.resources;
  assert.equal(intro.kind, "swarm-basics");
  assert.deepEqual(intro.items.map(item => item[1]), ["spawn_agent", "run_swarm", "send_message"]);
  assert.ok(markup.indexOf('class="swarm-basics"') < markup.indexOf(example.title));
  assert.match(markup, /<strong>subagent<\/strong>.*<strong>swarm<\/strong>/);
  assert.match(markup, /Both can work at once/);
  assert.match(markup, /href="#\/lesson\/teams\/0"/);
  const compare = lesson.resources.find(block => block.title === "Two ways to start subagents");
  for (const [label, lead] of [["Can jobs overlap?", "Yes."], ["Worker to worker", "No built-in route."]]) {
    const row = compare.rows.find(([name]) => name === label);
    for (const answer of row.slice(1)) assert.ok(answer.startsWith("**" + lead + "**"));
  }
});

test("omitting the first clerk’s result leads to a second check on every route", () => {
  const search = searchFields(lesson, course.groups, leadSections("swarm")).join(" ");
  assert.ok(search.includes("gantt chart") && search.includes("letta"));
  const routes = lesson.resources.find(block => block.kind === "swarm-routes").routes;
  assert.equal((markup.match(/Leave out A’s result/g) ?? []).length, 1);
  assert.match(markup, /Clerk A.*receipt 42.*Clerk B/);
  assert.doesNotMatch(markup, /refund note|840 \+ 210/);
  for (const { via, name, harness, missing } of routes) {
    const panel = panels.get("routes-panel-" + via);
    assert.ok(search.includes(name.toLowerCase()) && search.includes(harness.toLowerCase()));
    assert.ok(panel.includes(harness) && panel.includes("1 check"));
    assert.ok(panel.includes("2 checks") && panel.includes(missing));
  }
  assert.equal(new Set(routes.map(route => route.missing)).size, 3);
  assert.equal((markup.match(/class="sr-break"/g) ?? []).length, 3);
});

test("the book separates decoding gains from pass rates and links each study in the guide", () => {
  const results = lesson.resources.find(block => block.title === "What Letta measured");
  const [speed, memory] = results.rows.map(row => row.join(" "));
  assert.match(speed, /6 hours.*Decoding speedup.*12\.6%.*42\.3%.*Message Board/);
  assert.match(memory, /60 minutes.*Pass rate.*Dynamic Workflows.*66\.7% at \$65.*57\.8% at \$32/);
  const guide = read("docs/agent-swarms.md");
  const pages = markup + ["swarm", "coordination", "teams"].map(id => leadIn(id, "deeper")).join("");
  for (const path of ["www.letta.com/blog/studying-swarm-architectures/", "www.letta.com/blog/swarm-harness/",
    "www.anthropic.com/research/multi-agent-governance", "arxiv.org/abs/2612.28759", "arxiv.org/abs/2611.12856",
    "arxiv.org/abs/2606.10662v3", "arxiv.org/abs/2610.16120"]) {
    assert.ok(guide.includes(`(https://${path})`) && pages.includes(`href="https://${path}"`), path);
  }
});
