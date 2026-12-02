import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import test from "node:test";

import { leadIn } from "../book/learn/lead-ins.mjs";
import { LOOP_PLACES, LOOP_STEPS, loopMap } from "../book/learn/loop-map.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const passing = course.lessons.filter((lesson) => lesson.pass);
const name = Object.fromEntries(LOOP_STEPS.map((step) => [step.id, step.name]));
const stepOf = (place) => LOOP_PLACES[place] ?? place;

test("The Agent Loop's figure and every lesson's strip draw the same steps", () => {
  assert.deepEqual(LOOP_STEPS.map((step) => step.name),
    ["Build the request", "Ask the model", "Any tool calls?", "Run the calls", "Add to messages"]);
  const figure = leadIn("loop", "before");
  const drawn = [...figure.matchAll(/class="sf-pass-box [^"]+">(?:<svg[\s\S]*?<\/svg>)?([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(drawn, LOOP_STEPS.map((step) => step.name));
  // The Agent Loop draws the whole pass, so it has no strip of its own.
  assert.equal(loopMap(course.lessons.find((lesson) => lesson.id === "loop")), "");
});

test("a lesson's pass lights one or two places and says, naming each lit step in bold, what happens there", () => {
  assert.ok(passing.length >= 30, "most lessons that act inside one pass have a strip");
  for (const { id, pass } of passing) {
    assert.ok(pass.at.length >= 1 && pass.at.length <= 2, id);
    for (const place of pass.at) assert.ok(place in name || place in LOOP_PLACES, `${id}: ${place}`);
    assert.equal("gate" in pass, pass.at.includes("gate"), `${id}: a gate has its word, and only a gate`);
    const lit = new Set(pass.at.map(stepOf));
    for (const step of LOOP_STEPS) {
      assert.equal(pass.text.includes(`**${step.name}**`), lit.has(step.id), `${id}: ${step.name}`);
    }
    assert.ok(pass.text.endsWith(".") && !/[‘']s\b/.test(pass.text.replace(/’/g, "")) && !pass.text.includes("'"), id);
  }
});

test("the strip lights exactly the steps, request parts, gate and way out its lesson names", () => {
  for (const lesson of passing) {
    const { id, pass } = lesson;
    const markup = loopMap(lesson);
    const steps = /class="loop-map-step[^"]*is-lit[^"]*">(?:<svg[\s\S]*?<\/svg>|<small[^>]*>[^<]*<\/small>)?([^<]+)/g;
    const lit = [...markup.matchAll(steps)].map((m) => m[1]);
    const named = LOOP_STEPS.filter((step) => pass.at.map(stepOf).includes(step.id));
    assert.deepEqual(lit, named.map((step) => step.name), id);
    const chips = [...markup.matchAll(/<i class="loop-map-part">([^<]+)<\/i>/g)].map((m) => m[1]);
    assert.deepEqual(chips, pass.at.filter((place) => stepOf(place) === "request" && place !== "request"), id);
    assert.equal(markup.includes('class="loop-map-gate is-lit"'), pass.at.includes("gate"), id);
    assert.equal(markup.includes('class="loop-map-exit is-lit"'), pass.at.includes("answer"), id);
    // Every step is drawn, lit or not, and the strip is the sentence's picture, hidden from assistive technology.
    assert.equal(markup.split('class="loop-map-step').length - 1, LOOP_STEPS.length, id);
    assert.ok(markup.includes('<div class="loop-map-strip" aria-hidden="true">'), id);
  }
  for (const lesson of course.lessons.filter((item) => !item.pass)) assert.equal(loopMap(lesson), "", lesson.id);
});

test("every name a strip's sentence sets as code is defined in the runtime or its examples", () => {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(new URL(dir, root))) {
      const path = `${dir}${entry}`;
      if (statSync(new URL(path, root)).isDirectory()) walk(`${path}/`);
      else if (path.endsWith(".py")) files.push(read(path));
    }
  };
  walk("agent/");
  walk("examples/");
  for (const { id, pass } of passing) {
    for (const [, code] of pass.text.matchAll(/`([^`]+)`/g)) {
      assert.ok(files.some((text) => text.includes(code)), `${id}: ${code}`);
    }
  }
});

test("the strip stands under the heading's row and wraps rather than shrink its words under 11px", () => {
  assert.match(read("book/learn/app.mjs"), /\$\{stepNav\(lesson\)\}<\/div>\s*\$\{loopMap\(lesson\)\}\s*<\/header>/);
  const css = read("book/learn/loop-map.css");
  const heading = /\.lesson-heading:has\(> \.loop-map\) \{ display: grid; grid-template-columns: minmax\(0, 1fr\) auto/;
  assert.match(css, heading, "the title and its buttons keep one row over the strip");
  assert.match(css, /\.loop-map-strip\.is-wrapped \{ flex-wrap: wrap;/);
  const fit = read("book/learn/lead-ins.mjs");
  assert.match(fit, /const FIXED_SIZE = "[^"]*\.loop-map-strip";/);
  assert.match(fit, /node\.matches\("\.loop-map-strip"\) && zooms\[index\] < 11 \/ 13/);
  assert.match(read("book/learn/index.html"), /<link rel="stylesheet" href="learn\/loop-map\.css" \/>/);
});
