// Prompt Caching draws what a provider with a prefix cache reads, as examples/55_prompt_cache.py simulates it: a
// request is read from the cache up to its first part that differs from an earlier request, and everything after
// that part is read again.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { REPORTED, SIZE, SUMMARY } from "../book/learn/film-caching.mjs";
import { events } from "../book/learn/films.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";

const curriculum = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = curriculum.lessons.find((item) => item.id === "caching");
const figure = lesson.resources.find((block) => block.kind === "context");
const group = (label) => figure.groups.find((item) => item.label === label).rows;
const cached = ([, , tone]) => tone.endsWith(" cached");
const total = (segments) => segments.reduce((sum, [, units]) => sum + units, 0);
const read = (segments) => total(segments.filter(cached));
// A segment as it was sent, whether or not this request read it from the cache.
const sent = ([name, units, tone]) => [name, units, tone.replace(/ cached$/, "")];
const n = (value) => value.toLocaleString("en-US");

test("a request is read from the cache as one run of parts from its start, and its note says how much", () => {
  for (const { rows } of figure.groups) {
    for (const [label, segments, note] of rows) {
      const first = segments.findIndex((segment) => !cached(segment));
      assert.ok(first > -1, `${label}: something in every request is new`);
      assert.ok(segments.slice(first).every((segment) => !cached(segment)), `${label}: the cached part is a prefix`);
      assert.equal(note, `${n(read(segments))} of ${n(total(segments))}`, label);
    }
  }
  // A cached part keeps its own color; a bracket under the bar spans the cached run, as wide as the note says, and
  // the legend draws that bracket.
  const markup = lessonResourcesMarkup(lesson);
  assert.doesNotMatch(markup, /is-cached/);
  assert.match(markup, /class="sf-seg is-tool"[^>]*data-name="travel"/);
  assert.match(markup, /<i class="sf-cache-key"><\/i>read from the cache/);
  const rows = figure.groups.flatMap(({ rows: lines }) => lines);
  const scale = Math.max(...rows.map(([, segments]) => total(segments)));
  const brackets = [...markup.matchAll(/class="sf-bar-row( has-cache)?(?: has-under)?"[\s\S]*?class="sf-bar[^"]*" style="[^"]*?(?:;--cached:([\d.]+)%)?"/g)]
    .map(([, has, width]) => (has ? Number(width) : 0));
  assert.deepEqual(brackets.map((width) => Math.round(width * 1000)),
    rows.map(([, segments]) => Math.round((read(segments) / scale) * 100 * 1000)));
  assert.match(markup, /<table/);
});

test("appending keeps the prefix: each request reads the whole of the one before from the cache", () => {
  const rows = group("A stable system prompt").map(([, segments]) => segments);
  assert.equal(read(rows[0]), 0);
  rows.slice(1).forEach((segments, i) => {
    assert.equal(read(segments), total(rows[i]));
    assert.deepEqual(segments.slice(0, rows[i].length).map(sent), rows[i].map(sent));
  });
});

test("a clock in the system prompt stops the cache after the tool definitions, in every request", () => {
  const rows = group("A clock in the system prompt").map(([, segments]) => segments);
  assert.equal(read(rows[0]), 0);
  for (const segments of rows.slice(1)) {
    assert.deepEqual(segments.filter(cached).map(sent), [["tool definitions", SIZE.tools, "system"]]);
    assert.equal(sent(segments[1])[1], SIZE.clock);
  }
  // The specimen's clock is the first request's, and it stands at the top of the system prompt.
  const specimen = lesson.resources.find((block) => block.kind === "specimen");
  assert.equal(specimen.parts[1].lines[0], "**Today is Thursday 26 November, 09:41:07.**");
  assert.deepEqual(specimen.parts[1].lines.slice(1), specimen.parts[0].lines);
});

test("after a compaction the cache starts again from the summary; the summary request itself reads from it", () => {
  const [summaryRequest, fifth, sixth] = group("A conversation that compacts").map(([, segments]) => segments);
  // The prefix form resends the last request up to the kept turn, so only the instruction after it is new.
  assert.deepEqual(summaryRequest.filter((segment) => !cached(segment)), [["instruction", SIZE.instruction, "user"]]);
  assert.deepEqual(summaryRequest.slice(0, -1).map(sent), group("A stable system prompt")[2][1].slice(0, 6).map(sent));
  // The next request shares the tools and the system prompt with it, and nothing from the summary on.
  assert.equal(read(fifth), SIZE.tools + SIZE.system);
  assert.equal(sent(fifth[2])[2], "summary");
  assert.equal(read(sixth), total(fifth));
});

test("the film's requests report what the figure draws, and its bar brackets exactly the cached part", () => {
  const notes = figure.groups.flatMap(({ rows }) => rows.map(([, , note]) => note));
  const figured = [...REPORTED.nothing.slice(0, 3), ...REPORTED.clock.slice(0, 2), SUMMARY, ...REPORTED.history.slice(4)];
  assert.deepEqual(notes, figured.map(([prompt, hit]) => `${n(hit)} of ${n(prompt)}`));
  for (const change of ["nothing", "clock", "history"]) {
    const run = events("caching", { change }).events;
    const requests = run.filter((e) => /^(request \d|summary request) /.test(e.label));
    for (const e of requests) {
      const [, prompt, hit] = e.label.match(/· ([\d,]+) tokens · ([\d,]+) cached$/);
      const parts = e.bars.request;
      assert.equal(n(parts.reduce((sum, s) => sum + s.size, 0)), prompt, `${change}: ${e.label}`);
      assert.equal(n(parts.filter((s) => s.cached).reduce((sum, s) => sum + s.size, 0)), hit, `${change}: ${e.label}`);
      const first = parts.findIndex((s) => !s.cached);
      assert.ok(parts.slice(first).every((s) => !s.cached), `${change}: ${e.label} brackets a prefix`);
    }
    assert.equal(requests.length, change === "history" ? 7 : 6);
  }
});

test("the film's clock gives every request a new system prompt, and only appends keep the cache growing", () => {
  const clock = events("caching", { change: "clock" }).events.filter((e) => e.label.startsWith("request "));
  const prompts = clock.map((e) => e.bars.request[1].label);
  assert.equal(new Set(prompts).size, prompts.length);
  assert.equal(prompts[0], "system · 09:41:07");
  const appended = events("caching", { change: "nothing" }).events.filter((e) => e.label.startsWith("request "));
  appended.slice(1).forEach((e, i) => {
    const before = appended[i].bars.request.reduce((sum, s) => sum + s.size, 0);
    assert.ok(e.label.endsWith(`· ${n(before)} cached`), e.label);
  });
  // After the marker is stored, the cache holds the tools and the system prompt, not the summary or the kept turn.
  const history = events("caching").events;
  const marker = history.find((e) => e.actor === "session");
  assert.deepEqual(marker.bars.request.filter((s) => s.cached).map((s) => s.label), ["tools", "system"]);
  assert.equal(marker.bars.request[2].label, "summary");
});

test("the film's bar is the request and reads out no window, since no window is the subject", async () => {
  const { films } = await import("../book/learn/films.mjs");
  const { playerMarkup } = await import("../book/learn/player.mjs");
  const [bar] = films.caching.bars;
  assert.equal(bar.key, "request");
  assert.ok(!bar.context, "3,000 tokens is the bar's scale, not a window");
  assert.doesNotMatch(playerMarkup("caching", { trace: true }), /data-bar-usage/);
});

test("the system prompt and the clock, too narrow to hold their names, are named under their bars at every width", () => {
  const markup = lessonResourcesMarkup(lesson);
  // Every row names its system prompt or its clock, under the bar; no name in this figure is left out.
  const rows = figure.groups.flatMap(({ rows: lines }) => lines);
  const under = [...markup.matchAll(/data-under="([^"]+)"/g)].map(([, name]) => name);
  assert.deepEqual(under, rows.map(([, segments]) => segments[1][0]));
  assert.ok(under.includes("clock") && under.includes("system"));
  assert.equal(markup.split("has-under").length - 1, rows.length);
  // The wider parts keep their names on their segments.
  assert.match(markup, /data-name="tool definitions"/);
  assert.match(markup, /data-name="travel"/);
});
