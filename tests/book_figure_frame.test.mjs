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
