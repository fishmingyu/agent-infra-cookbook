// Prompt Caching draws what a provider with a prefix cache reads, as examples/55_prompt_cache.py simulates it: a
// request is read from the cache up to its first part that differs from an earlier request, and everything after
// that part is read again. Its figure plays one request a frame, each part a row of the provider's panel.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { REPORTED, SIZE, SUMMARY } from "../book/learn/film-caching.mjs";
import { events } from "../book/learn/films.mjs";
import { CACHE_READS, JULY_PARTS, JULY_REQUESTS, flowMarkup, flowStages, flowState, julyTokens }
  from "../book/learn/flow.mjs";
import { plain } from "../book/learn/text.mjs";
import { captionFits } from "./captions.mjs";

const curriculum = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = curriculum.lessons.find((item) => item.id === "caching");
const css = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");
const n = (value) => value.toLocaleString("en-US");
// Every frame of the figure, each with the request its panel shows: the parts in order down the panel, and how the
// cache read each.
const frames = (layout) => flowStages("caching").flatMap((stage, s) => [...Array(stage.frames).keys()].map((frame) => {
  const state = flowState("caching", s, frame, { layout });
  const parts = Object.entries(state.things).filter(([key, thing]) => thing.show && key in JULY_PARTS)
    .sort(([, a], [, b]) => a.at[1] - b.at[1]);
  return { stage: stage.name, ...state, parts: parts.map(([key]) => key), looks: parts.map(([, thing]) => thing.is) };
}));
const run = frames();
// The frames where the provider has answered: the metric says what it read. A request it answers over two frames, as
// request 6, its new parts dashed until the second, counts once, by its last.
const read = run.filter((state, at) => state.metrics.cached[0] !== "—"
  && run[at + 1]?.metrics.request[0] !== state.metrics.request[0]);
const cachedOf = (state) => state.parts.slice(0, state.looks.filter((look) => look === "is-cached").length);

test("a request is read from the cache as one run of parts from its start, and the metric says how much", () => {
  assert.deepEqual(flowStages("caching").map((stage) => stage.name), ["Append", "Time at the top", "Time at the end",
    "Compact"]);
  assert.equal(read.length, CACHE_READS.length);
  for (const state of read) {
    const first = state.looks.findIndex((look) => look !== "is-cached");
    assert.ok(first > -1 && state.looks.slice(first).every((look) => look !== "is-cached"), state.caption);
    assert.deepEqual(state.metrics.cached, [`${n(julyTokens(cachedOf(state)))} of ${n(julyTokens(state.parts))}`]);
  }
  assert.deepEqual(read.map((state) => [state.metrics.request[0], ...state.metrics.cached[0].split(" of ").reverse()]),
    CACHE_READS);
  // Each row says its tokens, and how the cache read it in the words its color stands for.
  const figure = flowMarkup("caching");
  for (const [key, [, , tokens]] of Object.entries(JULY_PARTS).filter(([key]) => figure.includes(`data-thing="${key}"`)))
    assert.match(figure, new RegExp(`data-thing="${key}"[\\s\\S]*?<span class="flow-tag">${n(tokens)} tokens`
      + `<i class="is-cached"> · cached</i>`));
  // Every caption fits (captions.mjs), and the numbers it gives are its frame's.
  for (const state of run) {
    assert.ok(captionFits(state.caption), state.caption);
    const [cached, sent] = state.metrics.cached[0].split(" of ");
    for (const number of state.caption.match(/\d,\d{3}/g) ?? [])
      assert.ok([cached, sent].includes(number), state.caption);
  }
});

test("appending keeps the prefix: each request reads the whole of the one before from the cache", () => {
  const stable = read.filter((state) => state.stage === "Append");
  assert.deepEqual(stable.map((state) => state.parts), JULY_REQUESTS.stable.slice(0, 3));
  assert.equal(cachedOf(stable[0]).length, 0);
  stable.slice(1).forEach((state, i) => {
    assert.deepEqual(cachedOf(state), stable[i].parts);
    assert.ok(state.looks.slice(stable[i].parts.length).every((look) => look === "is-new"), state.caption);
  });
});

test("a clock in the system prompt stops the cache after the tool definitions, in every request", () => {
  const clock = run.filter((state) => state.stage === "Time at the top");
  assert.deepEqual(read.filter((state) => state.stage === "Time at the top").map((state) => state.parts),
    JULY_REQUESTS.clock);
  // Each request's system prompt starts four seconds later than the one before; from the second on, only the tools
  // are read from the cache, and the system prompt is the part that changed.
  const times = JULY_REQUESTS.clock.map(([, system]) => JULY_PARTS[system][1][0].match(/09:41:(\d\d)/)[1]);
  assert.deepEqual(times, ["07", "11", "15"]);
  for (const state of read.filter((item) => item.stage === "Time at the top").slice(1)) {
    assert.deepEqual(cachedOf(state), ["tools"]);
    assert.equal(state.looks[1], "is-changed");
  }
  assert.equal(JULY_PARTS.tools[2], SIZE.tools);
  // Before the provider answers, the request shows the change and says nothing yet of the cache.
  const unread = clock.find((state) => state.metrics.cached[0] === "—");
  assert.deepEqual(unread.looks.slice(0, 2), ["", "is-changed"]);
  // Each time is marked in its own row, at the top and at a message's end: `warn` where the part changed, `ok` where
  // it is new.
  const row = (key) => flowMarkup("caching").split(`data-thing="${key}"`)[1].split("data-thing=")[0];
  for (const [key, time] of [["clock11", "09:41:11"], ["t1at", "09:41:11"], ["u2at", "09:41:15"]])
    assert.ok(row(key).includes(`<span class="flow-hit is-clock">${time}</span>`), key);
  for (const [state, tone] of [["is-changed", "--warn"], ["is-new", "--ok"]])
    assert.match(css, new RegExp(`\\[data-flow="caching"\\] \\.flow-thing\\.${state} \\.flow-hit\\.is-clock \\{`
      + `[^}]*box-shadow: 0 0 0 1px var\\(${tone}\\); color: var\\(${tone}\\);`));
  // The specimen's clock is the first request's, and it stands at the top of the system prompt.
  const specimen = lesson.resources.find((block) => block.kind === "specimen");
  assert.equal(specimen.parts[1].lines[0], `**${JULY_PARTS.clock7[1][0]}**`);
  assert.deepEqual(specimen.parts[1].lines.slice(1), specimen.parts[0].lines);
});

test("a clock at the end of each new message keeps the prefix: no earlier time changes", () => {
  const end = read.filter((state) => state.stage === "Time at the end");
  assert.deepEqual(end.map((state) => state.parts), JULY_REQUESTS.end);
  assert.equal(cachedOf(end[0]).length, 0);
  end.slice(1).forEach((state, i) => assert.deepEqual(cachedOf(state), end[i].parts));
  // The system prompt is the stable one, each new user and tool message ends with the time, four seconds on, and a
  // message is the one the clockless conversation sends, with the time after it.
  assert.ok(JULY_REQUESTS.end.every((parts) => parts[1] === "system"));
  const stamped = JULY_REQUESTS.end.at(-1).filter((key) => key.endsWith("at"));
  assert.deepEqual(stamped.map((key) => JULY_PARTS[key][1].at(-1).match(/09:41:(\d\d)\.$/)[1]), ["07", "11", "15"]);
  for (const key of stamped)
    assert.deepEqual([JULY_PARTS[key][0], JULY_PARTS[key][1].slice(0, -1)], JULY_PARTS[key.slice(0, 2)].slice(0, 2));
  // The code card shows the hook that writes it, lit in this stage, and the table says what an appended clock costs.
  assert.ok(lesson.code.includes("examples/55_prompt_cache.py::EndClock"));
  assert.equal(lesson.codeSteps["Time at the end"].length, 2);
  const table = lesson.resources.find((block) => block.kind === "comparison");
  assert.match(table.rows[0][0], /^Append a message, with or without the time at its end$/);
});

test("after a compaction the cache starts again from the summary; the summary request itself reads from it", () => {
  const [summaryRequest, fifth, sixth] = read.filter((state) => state.stage === "Compact");
  // The prefix form resends the conversation up to the turn it summarizes, so only the instruction after it is new.
  assert.deepEqual(summaryRequest.parts, JULY_REQUESTS.summary);
  assert.deepEqual(cachedOf(summaryRequest), JULY_REQUESTS.summary.slice(0, -1));
  assert.equal(JULY_PARTS.ask[2], SIZE.instruction);
  // On a phone the summary request is taller than the screen too, so its answer comes in two frames, as request 6's
  // does: the travel turn read from the cache with the instruction dashed after it, and then the instruction, new,
  // which the page brings into view. Until the provider reads it, the instruction is dashed.
  const [asked, resent] = [-2, -1].map((back) => run[run.indexOf(summaryRequest) + back]);
  assert.deepEqual(asked.looks, summaryRequest.looks.map((look, at) => at < 6 ? "" : "is-pending"));
  assert.deepEqual(resent.looks, summaryRequest.looks.map((look) => look === "is-new" ? "is-pending" : look));
  assert.equal(resent.metrics.cached[0], summaryRequest.metrics.cached[0]);
  assert.equal(summaryRequest.caption,
    `Only the instruction to summarize, at the end, is new: ${SIZE.instruction} tokens.`);
  // The next request shares the tools and the system prompt with it, and nothing from the summary on.
  assert.deepEqual(fifth.parts, JULY_REQUESTS.compacted[0]);
  assert.deepEqual(cachedOf(fifth), ["tools", "system"]);
  assert.equal(fifth.looks[2], "is-new");
  assert.deepEqual(cachedOf(sixth), fifth.parts);
  // On a phone request 6 is taller than the screen, so its answer comes in two frames: the run read from the cache,
  // all of request 5, with the new parts dashed after it, and then those parts, new.
  const before = run[run.indexOf(sixth) - 1];
  assert.equal(before.metrics.cached[0], sixth.metrics.cached[0]);
  assert.deepEqual(before.parts, sixth.parts);
  assert.deepEqual(before.looks, sixth.looks.map((look) => look === "is-new" ? "is-pending" : look));
  assert.deepEqual(sixth.parts.filter((_, at) => sixth.looks[at] === "is-new"), ["c3", "r1", "r2"]);
});

test("the film's requests report what the figure draws, and its bar brackets exactly the cached part", () => {
  const figured = [...REPORTED.nothing.slice(0, 3), ...REPORTED.clock.slice(0, 3), ...REPORTED.end.slice(0, 3), SUMMARY,
    ...REPORTED.history.slice(4)];
  assert.deepEqual(CACHE_READS.map(([, sent, cached]) => [sent, cached]),
    figured.map(([prompt, hit]) => [n(prompt), n(hit)]));
  for (const change of ["nothing", "clock", "end", "history"]) {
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
  for (const change of ["nothing", "end"]) {
    const appended = events("caching", { change }).events.filter((e) => e.label.startsWith("request "));
    appended.slice(1).forEach((e, i) => {
      const before = appended[i].bars.request.reduce((sum, s) => sum + s.size, 0);
      assert.ok(e.label.endsWith(`· ${n(before)} cached`), e.label);
    });
  }
  // With the time at the end, each question and each result carries a time of its own, and keeps it.
  const times = (e) => e.bars.request.map((s) => s.label.match(/09:41:\d\d$/)?.[0]).filter(Boolean);
  const stamped = events("caching", { change: "end" }).events.filter((e) => e.label.startsWith("request ")).map(times);
  assert.deepEqual(stamped.at(-1), ["07", "11", "15", "19", "23", "27", "31"].map((s) => `09:41:${s}`));
  stamped.slice(1).forEach((now, i) => assert.deepEqual(now.slice(0, stamped[i].length), stamped[i]));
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
