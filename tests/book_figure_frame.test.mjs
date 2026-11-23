import assert from "node:assert/strict";
import test from "node:test";
import { flowMarkup } from "../book/learn/flow.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramMarkup } from "../book/learn/lesson-diagrams.mjs";

test("a played figure's head holds its title alone, and the step's sentence stands at its foot", () => {
  for (const figure of [flowMarkup("durable"), lessonDiagramMarkup("planning")]) {
    const head = figure.match(/<header class="tw-head[^"]*">([\s\S]*?)<\/header>/)[1];
    assert.match(head, /^<h2[^>]*>[^<]+<\/h2>$/);
    assert.ok(!figure.includes("data-flow-number"));
    assert.ok(figure.indexOf('class="flow-foot') > figure.indexOf("</header>"));
  }
});

test("a step is one sentence: no figure lists what the step changed under it", () => {
  const ids = ["hooks", "safety", "capabilities", "sandbox", "mcp", "output", "sessions", "branches", "compaction",
    "retrieval", "memory", "skills", "discovery", "durable", "approvals", "coordination", "trajectory", "budget", "tracing",
    "workspace", "testloop", "commands", "checkpoints"];
  for (const id of ids) {
    const foot = flowMarkup(id).match(/<div class="flow-foot[^"]*">([\s\S]*?)<\/div><\/div>\s*(?:<footer|<nav)/);
    assert.ok(foot && !foot[1].includes("<ul") && !foot[1].includes("<h3"), id);
  }
});

test("the step's sentence keeps its marked word semibold, and crowded stage names stand under their numbers", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");
  // A wrapped explanation carries one focus (DESIGN.md); the sentence's marked word must not be set back to 400.
  assert.match(css, /\.flow-step-said strong \{ font-weight: 600; \}/);
  assert.ok(!/flow-step-said strong \{[^}]*font-weight: 400/.test(css));
  const foot = lessonDiagramMarkup("planning").match(/<div class="flow-foot[^"]*">([\s\S]*?)<\/div><\/div><\/div>/)[1];
  assert.match(foot, /<strong>[^<]+<\/strong>/);
  // Stacking is decided where the track is measured, and styled once.
  const timeline = readFileSync(new URL("../book/learn/timeline.mjs", import.meta.url), "utf8");
  assert.match(timeline, /classList\.toggle\("is-stacked", crowded\)/);
  assert.match(css, /\.flow-checkpoints\.is-stacked button \{[^}]*flex-direction: column/);
  // A stacked name keeps to two lines; one cut short carries its whole name as the button's title.
  assert.match(css, /\.flow-checkpoints\.is-stacked strong \{[^}]*-webkit-line-clamp: 2/);
  assert.match(timeline, /stage\.title = name\.textContent/);
});

test("a figure with a subtitle takes its title out of its card, as a heading with the subtitle beside it", () => {
  const flow = flowMarkup("approvals");
  assert.ok(flow.startsWith('<div class="figure-block"><div class="lead-heading figure-heading"><h2>'));
  assert.ok(flow.includes("has-outside-title") && !flow.includes('class="tw-head'));
  const diagram = lessonDiagrams.planning;
  diagram.subtitle = "What each source adds";
  try {
    const markup = lessonDiagramMarkup("planning");
    assert.ok(markup.startsWith('<div class="figure-block">') && markup.includes("<p>What each source adds</p>"));
    assert.ok(!markup.includes('class="tw-head'));
  } finally {
    delete diagram.subtitle;
  }
});

test("a lesson diagram's foot lays every sentence it says unseen in one cell, so it is as tall as the longest", () => {
  for (const [id, diagram] of Object.entries(lessonDiagrams)) {
    const foot = lessonDiagramMarkup(id).split('<div class="flow-foot')[1];
    const now = foot.match(/^[^>]*><div class="flow-step-said"><div class="flow-said-now">([\s\S]*?)<\/div>/);
    assert.ok(now, id);
    assert.equal(now[1].match(/<p aria-live="polite">/g).length, 1, id);
    // A step's sentence and the cue it says while its evidence arrives, each once.
    const said = new Set(diagram.stages.flatMap(({ frames }) => frames.flatMap(({ caption, during }) =>
      during ? [caption, during] : [caption])));
    assert.equal(now[1].match(/<p aria-hidden="true">/g).length, said.size, id);
  }
});
