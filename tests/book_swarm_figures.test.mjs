// The overview and the Run trace describe one illustrative schedule. The overlapping lists are a separate example.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { film, swarmSchedule } from "../book/learn/film-swarm.mjs";
import { SWARM_RUN } from "../book/learn/flow.mjs";
import { MOTION, travelFor } from "../book/learn/figure-motion.mjs";
import { leadIn, leadSections, LOOP_CYCLES, restLoops } from "../book/learn/lead-ins.mjs";
import { searchFields } from "../book/learn/learning-path.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { BASICS, CLEAR, HOLD_MS, UNIT_MS, apart, basicsKeyframes, basicsPlan, chipWidth, clockText, mountSchedule, pillAt,
  runningAt, runningText,
  scheduleAt, scheduleEvents } from "../book/learn/swarm-figures.mjs";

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

// A stand-in for an element: its data, style, classes, attributes and listeners, with what the figures' code calls.
function element(props = {}) {
  const listeners = new Map(), attributes = new Map(), on = new Set();
  return Object.assign({
    dataset: {}, textContent: "",
    style: { setProperty(name, value) { this[name] = value; } },
    classList: { on, contains: name => on.has(name), toggle: (name, yes) => { if (yes) on.add(name); else on.delete(name); } },
    setAttribute: (name, value) => attributes.set(name, String(value)),
    getAttribute: name => attributes.get(name) ?? null,
    addEventListener: (type, listener) => listeners.set(type, [...(listeners.get(type) ?? []), listener]),
    removeEventListener: (type, listener) => listeners.set(type, (listeners.get(type) ?? []).filter(other => other !== listener)),
    listening: type => (listeners.get(type) ?? []).length,
    fire(type) { for (const listener of listeners.get(type) ?? []) listener({ type, currentTarget: this, target: this }); },
  }, props);
}

// A stand-in for one schedule's panel, read from its markup: the plot with the bars the replay draws, the outcomes,
// the runs, the cursor, the button, the slider and the readout, and under it the summary and the line for each event.
function plotOf(panel, id = "") {
  const all = (pattern, make) => [...panel.matchAll(pattern)].map(make);
  const bars = all(/<i class="sg-(\w+)" style="[^"]+" data-from="(\d+)" data-to="(\d+)"><\/i>/g, ([, tone, from, to]) => {
    const bar = element({ tone, dataset: { from, to }, style: { clipPath: "" } });
    bar.classList.on.add(`sg-${tone}`);
    return bar;
  });
  const states = all(/<span class="sg-state" data-at="(\d+)">(\w+)<\/span>/g,
    ([, at, word]) => element({ word, dataset: { at } }));
  const periods = all(/<span class="sg-period" data-from="(\d+)" data-to="(\d+)">([^<]*)<\/span>/g,
    ([, from, to, text]) => element({ dataset: { from, to }, textContent: text }));
  const events = all(/<p class="sg-event" data-at="(\d+)" aria-hidden="true">([\s\S]*?)<\/p>/g,
    ([, at, text]) => element({ dataset: { at }, textContent: text.replace(/<[^>]+>/g, "") }));
  const summary = element();
  if (panel.includes('<p class="sg-summary is-shown">')) summary.classList.on.add("is-shown");
  const caption = element({ querySelector: selector => selector === ".sg-summary" ? summary : null,
    querySelectorAll: selector => selector === ".sg-event" ? events : [] });
  const [, table, answer, holds, slots, runs] = panel.match(
    /class="sg-plot" style="[^"]+" data-table="(\d+)" data-answer="(\d+)"\s+data-holds="([\d ]*)" data-slots="(\d+)"\s+data-runs="([\d -]*)"/);
  const [input, readout, cursor, busy] = [element(), element(), element(), element()];
  const button = element({ dataset: { state: panel.match(/data-tw="play" data-state="(\w+)"/)[1] } });
  const section = element({ id });
  const plot = element({ dataset: { table, answer, holds, slots, runs }, parentElement: section,
    bars, states, periods, events, summary, input, readout, cursor, busy, button,
    querySelectorAll: selector => ({ "i[data-from]": bars, ".sg-state[data-at]": states,
      ".sg-period[data-from]": periods })[selector] ?? [],
    querySelector: selector => ({ ".sg-scrub input": input, ".sg-now": readout, ".sg-busy": busy, ".sg-cursor": cursor,
      '[data-tw="play"]': button })[selector] ?? null });
  section.querySelector = selector => ({ ".sg-plot": plot, ".sg-caption": caption })[selector] ?? null;
  input.closest = button.closest = () => plot;
  return plot;
}
// The times of the lines under a plot that show.
const shown = plot => plot.events.filter(line => line.classList.on.has("is-shown")).map(line => Number(line.dataset.at));

// A stand-in for the schedule's card: a tab and a panel for each slot count, the chosen one shown, and the events the
// card dispatches.
function cardOf() {
  const ids = film.controls[0].options.map(({ value }) => "schedule-panel-" + value);
  const plots = ids.map(id => plotOf(panels.get(id), id));
  const sections = plots.map(plot => plot.parentElement);
  const tabs = ids.map(() => element());
  ids.forEach((id, i) => {
    const chosen = id === "schedule-panel-" + SWARM_RUN.maxRunning;
    tabs[i].setAttribute("aria-controls", id);
    tabs[i].setAttribute("aria-selected", String(chosen));
    sections[i].setAttribute("aria-hidden", String(!chosen));
  });
  const list = element({ querySelectorAll: selector => selector === '[role="tab"]' ? tabs : [] });
  const dispatched = [];
  return element({ plots, tabs, dispatched, dispatchEvent: event => dispatched.push(event.type),
    querySelectorAll: selector => ({ ".sg-plot": plots, '[role="tabpanel"]': sections })[selector] ?? [],
    querySelector: selector => selector === '[role="tablist"]' ? list
      : selector === '[role="tabpanel"][aria-hidden="false"] .sg-plot'
        ? plots.find(plot => plot.parentElement.getAttribute("aria-hidden") === "false") ?? null
        : sections.find(section => `#${section.id}` === selector) ?? null });
}

test("the schedule replays on one clock: each bar as far as the time reached, each run and outcome as it comes", () => {
  // Equal units take equal time on the shared axis (DESIGN.md): one slot's 20 units play in twelve seconds.
  assert.equal(UNIT_MS * swarmSchedule(1).answer, 12000);
  for (const { value } of film.controls[0].options) {
    const panel = panels.get("schedule-panel-" + value);
    const { lanes, table, answer } = swarmSchedule(value);
    const failed = lanes.find(lane => lane.error);
    // The clock row's slider spans the run, and the page without the replay shows its end and its summary.
    assert.ok(panel.includes(`<input type="range" min="0" max="${answer}" step="any" value="${answer}"`));
    assert.equal(clockText(answer, answer), `t = ${answer} of ${answer} units`);
    const slots = new Set(lanes.map(lane => lane.slot)).size;
    assert.ok(panel.includes(`aria-valuetext="${clockText(answer, answer)}, ${runningText(0, slots)}"`));
    assert.ok(panel.includes(`<span class="sg-status" aria-hidden="true"><output class="sg-now">${answer} of ${answer
    } units</output>\n      <output class="sg-busy">0 of ${slots} running</output></span>`));
    // The one-slot line is a reference: it stands whole while the run's own bars are drawn.
    assert.doesNotMatch(panel, /class="sg-serial"[^>]*data-from/);
    const plot = plotOf(panel);
    assert.ok(plot.summary.classList.on.has("is-shown") && shown(plot).length === 0);
    assert.equal(plot.bars.length, lanes.length + lanes.filter(lane => lane.start).length + 1 + (table ? 1 : 0));
    // At the start no bar shows, only the clerks that start show a run, and the line under the chart says who.
    assert.equal(scheduleAt(plot, -1, true), 0);
    assert.ok(plot.bars.every(bar => bar.style.clipPath === "inset(0 100.00% 0 0)"));
    assert.ok(plot.states.every(state => state.classList.on.has("is-later")));
    assert.deepEqual([...plot.classList.on].sort(), ["is-before-join", "is-running"]);
    assert.deepEqual([plot.readout.textContent, plot.cursor.textContent], [`0 of ${answer} units`, "0"]);
    assert.deepEqual(plot.periods.map(period => period.textContent), [...lanes.map(lane => lane.start ? "" : "0–"), ""]);
    assert.deepEqual(shown(plot), [0]);
    assert.ok(!plot.summary.classList.on.has("is-shown"));
    // A clerk that fails is drawn as one that works until it stops; then it shows as failed, and its run whole.
    const bar = plot.bars.find(item => item.tone === "failed");
    scheduleAt(plot, failed.end - 0.5, true);
    assert.ok(bar.classList.on.has("is-failing"));
    assert.equal(plot.periods[lanes.indexOf(failed)].textContent, `${failed.start}–`);
    scheduleAt(plot, failed.end, true);
    assert.ok(!bar.classList.on.has("is-failing"));
    assert.equal(plot.periods[lanes.indexOf(failed)].textContent, `${failed.start}–${failed.end}`);
    assert.deepEqual(shown(plot), [failed.end]);
    // When the table is ready, every clerk's outcome and run show and the parent's reply has not begun.
    scheduleAt(plot, table, true);
    assert.deepEqual(plot.states.filter(state => state.classList.on.has("is-later")).map(state => state.word), ["Reply"]);
    assert.deepEqual([...plot.classList.on], ["is-running"]);
    for (const item of plot.bars) assert.equal(item.style.clipPath, item.tone === "reply" ? "inset(0 100.00% 0 0)" : "");
    assert.deepEqual(plot.periods.map(period => period.textContent),
      [...lanes.map(lane => `${lane.start}–${lane.end}`), `${table}–`]);
    assert.deepEqual(shown(plot), [table]);
    // A replay that reaches the end says the parent answers; at rest the page shows the whole schedule and its summary.
    scheduleAt(plot, answer, true);
    assert.deepEqual([shown(plot), plot.summary.classList.on.has("is-shown")], [[answer], false]);
    assert.equal(scheduleAt(plot, answer + 5), answer);
    assert.ok(plot.bars.every(item => item.style.clipPath === ""));
    assert.equal(plot.classList.on.size, 0);
    assert.equal(plot.style["--now"], `${100 * answer / 20}%`);
    assert.deepEqual([shown(plot), plot.summary.classList.on.has("is-shown")], [[], true]);
    assert.deepEqual([plot.input.value, plot.input.style["--fill"], plot.input.getAttribute("aria-valuetext")],
      [String(answer), "100%", `t = ${answer} of ${answer} units, ${runningText(0, value)}`]);
  }
  // Halfway through a bar, half of it shows, and the slider says the time and what happened last.
  const plot = plotOf(panels.get("schedule-panel-3"));
  const training = plot.bars.find(bar => bar.dataset.from === "3" && bar.dataset.to === "7");
  scheduleAt(plot, 5);
  assert.equal(training.style.clipPath, "inset(0 50.00% 0 0)");
  assert.deepEqual([plot.readout.textContent, plot.cursor.textContent], ["5 of 9 units", "5"]);
  assert.equal(plot.input.getAttribute("aria-valuetext"), "t = 5 of 9 units, 2 of 3 running: Software is done.");
  assert.equal(plot.busy.textContent, "2 of 3 running");
  scheduleAt(plot, 4.25);
  assert.deepEqual([plot.readout.textContent, plot.cursor.textContent], ["4.3 of 9 units", "4.3"]);
});

// While an item waits every slot is held: run_swarm gives a freed slot to the next item at once, so the count under
// the time stays at all the slots until the last items start, and falls as the clerks stop.
test("the clock row says how many slots a clerk holds, all of them while an item waits", () => {
  for (const { value } of film.controls[0].options) {
    const { lanes, table } = swarmSchedule(value);
    const runs = lanes.map(({ start, end }) => [start, end]);
    for (let t = 0; t < table; t += 0.25) {
      const waiting = lanes.filter(lane => lane.start > t).length;
      if (waiting) assert.equal(runningAt(runs, t), value, `${value} slots at ${t}`);
      assert.ok(runningAt(runs, t) <= value);
    }
    assert.equal(runningAt(runs, table), 0);
  }
  const plot = plotOf(panels.get("schedule-panel-3"));
  const counts = [0, 2, 2.5, 4, 5, 6, 6.5, 7, 9].map(t => (scheduleAt(plot, t), plot.busy.textContent));
  assert.deepEqual(counts, ["3 of 3 running", "3 of 3 running", "3 of 3 running", "3 of 3 running", "2 of 3 running",
    "1 of 3 running", "1 of 3 running", "0 of 3 running", "0 of 3 running"]);
  // It reads in `mono` under the time, in `muted`, both to the right as the run's columns are.
  const css = readFileSync(new URL("../book/learn/lesson-resources.css", import.meta.url), "utf8");
  assert.match(css, /\n\.sg-clock > \.sg-status \{\n {2}grid-column: 3 \/ 5; display: grid; justify-items: end; color: var\(--ink\);/);
  assert.match(css, /\.sg-busy \{ color: var\(--muted\); \}/);
});

test("the line under the schedule says what changed at each time, and the clock holds on a failure, the table and the answer", () => {
  assert.deepEqual(scheduleEvents(swarmSchedule(3)).map(({ t, text, hold }) => [t, text, hold]), [
    [0, "Travel, meals and software start; the rest wait.", false],
    [2, "Meals is done, and hardware takes its slot.", false],
    [3, "Travel is done, and training takes its slot.", false],
    [4, "Hardware fails, and office takes its slot.", true],
    [5, "Software is done.", false],
    [6, "Office is done.", false],
    [7, "Training ends last, and the parent gets the table.", true],
    [9, "The parent answers.", true],
  ]);
  assert.deepEqual(scheduleEvents(swarmSchedule(1)).map(event => event.text), ["Travel starts; the rest wait.",
    "Travel is done, and meals takes its slot.", "Meals is done, and software takes its slot.",
    "Software is done, and hardware takes its slot.", "Hardware fails, and training takes its slot.",
    "Training is done, and office takes its slot.", "Office ends last, and the parent gets the table.",
    "The parent answers."]);
  assert.deepEqual(scheduleEvents(swarmSchedule(6)).map(event => event.text), ["All six clerks start at once.",
    "Meals and office are done, and hardware fails.", "Travel is done.", "Training is done.",
    "Software ends last, and the parent gets the table.", "The parent answers."]);
  // Each panel holds its lines in order under the chart, and its plot the times the clock holds.
  for (const { value } of film.controls[0].options) {
    const events = scheduleEvents(swarmSchedule(value));
    const panel = panels.get("schedule-panel-" + value);
    assert.ok(panel.includes(`data-holds="${events.filter(event => event.hold).map(event => event.t).join(" ")}"`));
    assert.deepEqual([...panel.matchAll(/<p class="sg-event" data-at="(\d+)"/g)].map(([, t]) => Number(t)),
      events.map(event => event.t));
  }
  // The summary and every line stand in one cell, so a line that changes never moves the page; the cursor is in `ink`,
  // apart from the table's `accent` line, and a panel not chosen shows no time.
  const css = read("book/learn/lesson-resources.css");
  assert.match(css, /\.sg-caption \{ display: grid; \}\n\.sg-caption > p \{ grid-area: 1 \/ 1; \}\n\.sg-caption > p:not\(\.is-shown\) \{ visibility: hidden; \}/);
  assert.match(css, /\.sg-plot\.is-running \.sg-track::before \{\n[^}]*border-left: 2px solid var\(--ink\);/);
  assert.match(css, /\.sg-plot\.is-running \.sg-cursor \{ visibility: inherit; \}/);
  assert.match(css, /\.sg-track i\.sg-failed\.is-failing \{\n {2}background: var\(--actor-model-fill\);/);
  // Its Play is every figure's pill; with reduced motion the button and every word in it are hidden.
  assert.doesNotMatch(css, /\.sg-clock \.tw-play \{[^}]*border-radius/);
  assert.match(css, /\.sg-clock \.tw-play, \.swarm-figure \.sg-clock \.tw-play > span \{ visibility: hidden; \}/);
});

test("the replay holds where it says so, takes at most a step from a late frame, waits while the tab is away, seeks, and plays the schedule chosen", () => {
  const keys = ["matchMedia", "IntersectionObserver", "document", "requestAnimationFrame", "cancelAnimationFrame"];
  const saved = keys.map(key => globalThis[key]), now = performance.now;
  let clock = 0, hidden = false, reduced = false, observer = null;
  const frames = [], page = element();
  Object.defineProperty(page, "hidden", { get: () => hidden });
  Object.assign(globalThis, {
    matchMedia: () => ({ matches: reduced }),
    IntersectionObserver: class {
      constructor(callback) { observer = { callback, on: true }; }
      observe() {}
      disconnect() { observer.on = false; }
    },
    document: page,
    requestAnimationFrame: step => frames.push(step),
    cancelAnimationFrame: () => { frames.length = 0; },
  });
  performance.now = () => clock;
  // A frame 75 ms after the last moves the clock an eighth of a unit, which floating point keeps exact.
  const frame = (ms = 75) => { clock += ms; frames.shift()?.(clock); };
  const at = plot => Number(plot.readout.textContent.split(" ")[0]);
  // Plays until the plot's clock reaches `t`, and returns how long that took.
  const reach = (plot, t) => {
    const from = clock;
    for (let i = 0; at(plot) < t && frames.length && i < 1000; i++) frame();
    return clock - from;
  };
  try {
    const card = cardOf();
    const [, three, six] = card.plots;
    const release = mountSchedule(card);
    // Mounted, every schedule stands at its start, and none plays until the card is seen.
    for (const plot of card.plots) assert.equal(plot.readout.textContent, `0 of ${plot.dataset.answer} units`);
    assert.deepEqual(card.plots.map(plot => plot.button.dataset.state), ["play", "play", "play"]);
    assert.equal(frames.length, 0);
    observer.callback([{ isIntersecting: true }]);
    assert.equal(three.button.dataset.state, "pause");
    // It holds on its first line, then moves at UNIT_MS a unit to the failure, where it holds again.
    const first = reach(three, 0.1);
    assert.ok(first >= HOLD_MS && first <= HOLD_MS + 2 * 75, String(first));
    assert.equal(reach(three, 4), (4 - 0.125) * UNIT_MS);
    assert.deepEqual(shown(three), [4]);
    assert.ok(reach(three, 4.1) >= HOLD_MS);
    // A frame that comes four seconds late moves the clock one step, not four seconds.
    frame(4000);
    assert.equal(three.readout.textContent, "4.3 of 9 units");
    // With the tab away it stops where it is, and plays on when the tab is back.
    hidden = true;
    page.fire("visibilitychange");
    assert.deepEqual([three.button.dataset.state, frames.length, three.readout.textContent], ["play", 0, "4.3 of 9 units"]);
    hidden = false;
    page.fire("visibilitychange");
    assert.deepEqual([three.button.dataset.state, frames.length], ["pause", 1]);
    // The slider seeks and stops; Play goes on from there, through the holds, to the answer, and rests on the summary.
    three.input.value = "2.5";
    three.input.fire("input");
    assert.deepEqual([three.button.dataset.state, frames.length, three.readout.textContent, shown(three)],
      ["play", 0, "2.5 of 9 units", [2]]);
    three.button.fire("click");
    const played = reach(three, 9);
    assert.ok(played >= (9 - 2.5) * UNIT_MS + 2 * HOLD_MS, String(played));
    assert.deepEqual([shown(three), three.summary.classList.on.has("is-shown")], [[9], false]);
    const end = clock;
    for (let i = 0; frames.length && i < 100; i++) frame();
    assert.ok(clock - end >= HOLD_MS);
    assert.deepEqual([three.button.dataset.state, shown(three), three.summary.classList.on.has("is-shown")],
      ["replay", [], true]);
    // Choosing six slots restarts the card's pictures and plays that schedule from its start.
    card.tabs[2].fire("click");
    assert.deepEqual(card.dispatched, ["change"]);
    assert.deepEqual([six.button.dataset.state, three.button.dataset.state], ["pause", "replay"]);
    reach(six, 1);
    // Off the screen it holds; back on it, it plays on from there.
    observer.callback([{ isIntersecting: false }]);
    assert.deepEqual([six.button.dataset.state, frames.length], ["play", 0]);
    observer.callback([{ isIntersecting: true }]);
    assert.deepEqual([six.button.dataset.state, six.readout.textContent], ["pause", "1 of 7 units"]);
    // Released, it plays nothing and listens to nothing.
    release();
    assert.equal(frames.length, 0);
    assert.ok(!observer.on && page.listening("visibilitychange") === 0);
    for (const plot of card.plots) assert.equal(plot.button.listening("click") + plot.input.listening("input"), 0);
    assert.ok(card.tabs.every(tab => tab.listening("click") === 0));
    three.button.fire("click");
    assert.equal(frames.length, 0);
    // With reduced motion the schedule stands whole and does not play, and the slider still seeks.
    reduced = true;
    const still = cardOf();
    const releaseStill = mountSchedule(still);
    observer.callback([{ isIntersecting: true }]);
    const [, plot] = still.plots;
    assert.deepEqual([frames.length, plot.readout.textContent, plot.button.dataset.state], [0, "", "replay"]);
    plot.input.value = "5";
    plot.input.fire("input");
    assert.deepEqual([frames.length, plot.readout.textContent], [0, "5 of 9 units"]);
    releaseStill();
  } finally {
    keys.forEach((key, i) => { globalThis[key] = saved[i]; });
    performance.now = now;
  }
});

test("A’s result rides its route under the parts, and left out it stops at the cross", () => {
  const css = read("book/learn/lesson-resources.css");
  const points = name => {
    const frames = css.match(new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`))[1];
    return [...frames.matchAll(/translate\(calc\((\d+)px - 50%\), calc\((\d+)px - 50%\)\)/g)]
      .map(([, x, y]) => [Number(x), Number(y)]).filter((point, i, all) => i === 0 || point.join() !== all[i - 1].join());
  };
  // From A, along the route's corners, through the part that passes it on, to B.
  const [a, b] = [[47, 101], [207, 101]];
  assert.deepEqual(points("sr-below"), [a, [47, 184], [127, 184], [207, 184], b]);
  assert.deepEqual(points("sr-above"), [a, [47, 18], [127, 18], [207, 18], b]);
  for (const { via } of lesson.resources.find(block => block.kind === "swarm-routes").routes) {
    const panel = markup.split(`id="routes-tab-${via}"`)[1].split("</button>")[0];
    // One result in each map, before the parts in the markup, so they stand over it; on the Message Board the chip B
    // reads when the result is left out rides there too.
    assert.equal((panel.match(new RegExp(`<span class="sr-pill is-${via}">#42</span>`, "g")) ?? []).length, 1);
    assert.equal((panel.match(/<span class="sr-pill is-unread">#42<\/span>/g) ?? []).length, via === "post" ? 1 : 0);
    assert.equal((panel.match(/<span class="sr-pill is-\w+">#42<\/span>/g) ?? []).length, via === "post" ? 2 : 1);
    assert.ok(panel.indexOf(`<span class="sr-pill is-${via}">`) < panel.indexOf('class="sr-node'));
    assert.match(panel, /class="sr-node sr-loop is-a">.*Clerk A/s);
    assert.match(panel, /class="sr-node sr-loop is-b">.*Clerk B/s);
    assert.equal((panel.match(/class="sr-node [^"]* is-hub"/g) ?? []).length, 1);
    // Left out, it stops on the cross's line just before the cross, its 17px chip at least 4px clear of the cross's
    // 9px circle, so the cross is never hidden.
    const [, x, y] = panel.match(/class="sr-break" transform="translate\((\d+) (\d+)\)"/).map(Number);
    const [before, stop] = points(`sr-${via}-lost`).slice(-2);
    assert.equal(stop[0], x, via);
    assert.ok(Math.abs(stop[1] - y) - 9 - 8.5 >= 4, `${via}: ${stop[1]} against the cross at ${y}`);
    assert.ok(Math.abs(before[1] - y) > Math.abs(stop[1] - y) || before[0] !== x, via);
  }
  // Where it stops it turns to the cross's warning color, and only then fades.
  for (const via of ["post", "lead", "script"]) {
    const frames = css.match(new RegExp(`@keyframes sr-${via}-lost \\{([\\s\\S]*?)\\n\\}`))[1];
    assert.match(frames, new RegExp(String.raw`var\(--accent\); color: var\(--accent-ink\);\n {2}\}\n {2}\d+%, \d+% \{`
      + String.raw`\n {4}opacity: 1;[^}]*var\(--warn\); color: var\(--warn\);\n {2}\}\n {2}\d+%, 100% \{\n {4}opacity: 0;`), via);
  }
  // Left out on the Message Board, B still reads the board: the chip it gets, struck through in a dashed ring of the
  // warning's color, rides "read" from the Channel's corner up to B, and lands before B rings to check again. It only
  // rides then: hidden while the result goes through, at rest and with reduced motion.
  assert.deepEqual(points("sr-post-read"), [[207, 184], [207, 140]]);
  const percent = (name, pattern) => Number(css.match(new RegExp(`@keyframes ${name} \\{[\\s\\S]*?\\n {2}${pattern}`))[1]);
  const landed = percent("sr-post-read", "(\\d+)%, \\d+% \\{ opacity: 1;"), rings = percent("sr-recheck", "\\d+%, (\\d+)% \\{ box-shadow: 0 0 0 0 transparent; \\}\\n {2}\\d+%, \\d+% \\{ box-shadow: 0 0 0 2px var\\(--warn\\)");
  assert.ok(landed < rings, `${landed} < ${rings}`);
  assert.match(css, /\.sr-pill\.is-unread \{\n {2}box-shadow: none; outline: 1px dashed var\(--warn\); outline-offset: -1px; color: var\(--warn\);\n {2}text-decoration: line-through;/);
  assert.match(css, /\[aria-selected="true"\] \.sr-pill\.is-unread \{ animation-name: none; \}/);
  assert.match(css, /\.swarm-figure:has\(input:checked\) \[aria-selected="true"\] \.sr-pill\.is-unread \{ animation-name: sr-post-read; \}/);
  assert.match(css, /\.swarm-figure\[data-motion="still"\] \[aria-selected="true"\] \.sr-pill\.is-unread \{ opacity: 0; \}/);
  assert.match(css, /prefers-reduced-motion[\s\S]*\[aria-selected="true"\] \.sr-pill\.is-unread \{ opacity: 0; \}/);
  assert.match(css, /\[aria-selected="true"\] \.sr-pill \{ animation: sr-below 6\.4s ease-in-out infinite; \}/);
  assert.match(css, /\.sr-node \{ z-index: 2; \}/);
  assert.match(css, /\.sr-pill \{\n {2}position: absolute; left: 0; top: 0; z-index: 1;/);
});

test("an architecture keeps one color from its route map to Letta's charts", () => {
  const routes = lesson.resources.find(block => block.kind === "swarm-routes").routes;
  const results = lesson.resources.find(block => block.kind === "swarm-results");
  // Both blocks list the architectures in one order, so a route's square and that architecture's bars share a class.
  assert.deepEqual(routes.map(route => route.name), results.architectures);
  routes.forEach(({ via, name }, i) => {
    const tab = markup.split(`id="routes-tab-${via}"`)[1].split("</button>")[0];
    assert.ok(tab.includes(`<span class="sr-name"><i class="sr-swatch is-${i + 1}" aria-hidden="true"></i>${name}</span>`), via);
  });
  const css = read("book/learn/lesson-resources.css");
  // Message Board the violet of the Channel it adds, Metaharness slate, as Letta draws it in gray, Dynamic Workflows the
  // green of its Script. No state takes violet or slate, so amber in the swarm figures means only a result missing.
  for (const [i, series] of [[1, 4], [2, 5], [3, 3]])
    assert.match(css, new RegExp(`:is\\(\\.sr-swatch, \\.sx-col\\)\\.is-${i} \\{ --arch: var\\(--series-${series}\\); \\}`));
  assert.match(css, /\.sx-col \{ --sx-fill: var\(--arch\); \}/);
  assert.match(css, /\.sr-session \{ background: var\(--fig-store-pale\); border-color: var\(--fig-store-line\); \}/);
  assert.match(css, /\.sr-interface \{ background: var\(--fig-you-pale\); border-color: var\(--fig-you-line\); \}/);
  // The key names a bar and a run, so it takes no architecture's color; the dumbbell's swarm is Dynamic Workflows'.
  assert.match(css, /\.sx-key \{ --sx-key-edge: var\(--muted\); \}/);
  assert.doesNotMatch(css, /\.sx-key[^{]*\{[^}]*series-/);
  assert.match(css, /\.sx-gap \{ --sx-edge: color-mix\(in oklab, var\(--series-3\) 72%, var\(--ink\)\); \}/);
  // The violet is the Mark step of the palette's violet family in both themes, and the slate the neutrals' at that
  // lightness (book_palette.test.mjs).
  const tokens = read("book/learn/tokens.css");
  assert.match(tokens, /--series-3: #9bc58d;\n {2}--series-4: #b9adec;\n {2}--series-5: #a9b9ca;/);
  assert.match(tokens, /--series-3: #8eb980;\n {2}--series-4: #ada0e0;\n {2}--series-5: #9dadbe;/);
  // Every arrival rings in the accent, B's on the routes and in the small diagrams too; only a recheck rings amber.
  assert.match(css, /@keyframes sr-got \{\n {2}0%, 74% \{ box-shadow: 0 0 0 0 transparent; \}\n {2}77%, 88% \{ box-shadow: 0 0 0 2px var\(--accent\); \}/);
  assert.match(css, /@keyframes sr-recheck \{\n {2}0%, 79% \{ box-shadow: 0 0 0 0 transparent; \}\n {2}82%, 90% \{ box-shadow: 0 0 0 2px var\(--warn\); \}/);
  assert.doesNotMatch(css, /sb-lit\.is-got|--ok\)[^;]*;\s*\}\s*@keyframes sr-recheck/);
  // The parent is a model loop as the clerks are; the runtime returns run_swarm's table, in its gray.
  assert.match(css, /\.sg-reply \{ background: var\(--fig-model-line\); box-shadow: inset 0 0 0 1px var\(--actor-model\); \}/);
  assert.match(css, /\.sb-views > div \.sb-result rect \{\n {2}fill: color-mix\(in srgb, var\(--actor-runtime\) 9%, var\(--surface\)\);/);
});

test("the moving pictures in the lesson rest after three cycles, and a choice plays every part again together", () => {
  const lead = read("book/learn/lead-ins.mjs");
  assert.match(lead, /const LOOPS = "\.sf-trip, \.sf-stream, \.sr-pill, \.sb-pill";/);
  assert.match(lead, /const LOOP_FIGURES = "\.lead-figure, \.swarm-figure, \.sb-views";/);
  assert.match(lead, /for \(const animation of figure\.getAnimations\(\{ subtree: true \}\)\) animation\.currentTime = 0;/);
  // The small diagrams' group has the control; the routes' sits beside the checkbox; the schedule has its own clock.
  const basics = markup.match(/<div class="sb-views" role="group" aria-label="[^"]+"[^>]*>[\s\S]*?<\/section>/)[0];
  assert.equal((basics.match(/data-lead-motion/g) ?? []).length, 1);
  assert.deepEqual([...basics.matchAll(/<text y="4">([^<]+)<\/text>/g)].map(([, word]) => word),
    ["travel", "list", "travel", "meals", "table", "#42"]);
  assert.match(markup, /<div class="sr-controls"><label><input type="checkbox">Leave out A’s result<\/label><button type="button" class="lead-motion" data-lead-motion/);
  assert.match(read("book/learn/lesson-resources.mjs"), /mountSwarmFigures\(/);
});

// The small diagrams as the page draws them: each one's boxes, the chips that ride under them and the lights around
// them, by their places in its frame.
function basicsViews() {
  const basics = markup.match(/<div class="sb-views"[\s\S]*?<\/section>/)[0];
  const names = { Parent: "parent", "Clerk A": "a", "Clerk B": "b", Table: "table" };
  return [...basics.matchAll(/<svg viewBox="0 0 304 92"( class="is-line" preserveAspectRatio="xMidYMid slice")?\s+aria-hidden="true">([\s\S]*?)<\/svg>/g)].map(([, line, svg]) => ({
    svg, line: Boolean(line),
    boxes: Object.fromEntries([...svg.matchAll(/<rect x="(\d+)" y="(\d+)" width="60" height="28" rx="5"\/>\s*<text x="\d+" y="\d+">([^<]+)<\/text>/g)]
      .map(([, x, y, label]) => [names[label], { x: Number(x), y: Number(y), w: 60, h: 28 }])),
    chips: [...svg.matchAll(/<g class="sb-pill" style="--sb-name:sb-chip-(\d+);--sb-rest:translate\(([\d.]+)px,([\d.]+)px\)"><rect\s+x="([-\d.]+)" y="-8" width="([\d.]+)" height="16" rx="4"\/><text y="4">([^<]+)<\/text><\/g>/g)]
      .map(([, i, x, y, left, w, label]) => ({ i: Number(i), x: Number(x), y: Number(y), left: Number(left), w: Number(w), label })),
    lights: [...svg.matchAll(/<rect class="sb-lit" style="--sb-name:sb-lit-(\d+)" x="([-\d.]+)" y="([-\d.]+)"\s+width="66" height="34" rx="8"\/>/g)]
      .map(([, i, x, y]) => ({ i: Number(i), x: Number(x), y: Number(y) })),
    heads: [...svg.matchAll(/H(\d+)m-5-4 5 4-5 4/g)].map(match => {
      const before = svg.slice(0, match.index).match(/(?:M\d+ |V)(\d+)(?:H\d+)?$/);
      return { x: Number(match[1]) - 5, y: Number(before[1]) - 4, w: 5, h: 8 };
    }),
  }));
}
const overlap = (a, b, margin = 0) => a.x < b.x + b.w + margin && b.x < a.x + a.w + margin
  && a.y < b.y + b.h + margin && b.y < a.y + a.h + margin;
// A box as far as its ink reaches, `half` its stroke past its outline on each side.
const inked = (box, half) => ({ x: box.x - half, y: box.y - half, w: box.w + 2 * half, h: box.h + 2 * half });
// Where a chip stands at `t`, between the steps it is given, and after the last where that leaves it.
function chipAt({ steps }, t) {
  const next = steps.findIndex(step => step.t >= t);
  if (next <= 0) return next < 0 ? steps.at(-1) : steps[0];
  const [a, b] = [steps[next - 1], steps[next]], share = b.t === a.t ? 1 : (t - a.t) / (b.t - a.t);
  return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share, opacity: a.opacity + (b.opacity - a.opacity) * share };
}

test("the small diagrams play on one clock in reading order, no box cuts a chip's word, and a box lights as a chip lands beside it", () => {
  const plan = basicsPlan();
  const views = ["spawn_agent", "run_swarm", "send_message"];
  // What each diagram sends, in the order it sends it: the task; the list, its two tasks and the table they fill; the
  // message. Every box lights in the accent, B too as it takes A's result, as on the routes.
  assert.deepEqual(plan.chips.map(chip => `${chip.view} ${chip.label}`), ["spawn_agent travel", "run_swarm list",
    "run_swarm travel", "run_swarm meals", "run_swarm table", "send_message #42"]);
  assert.deepEqual(plan.lights.map(light => [light.view, light.box]), [["spawn_agent", "a"], ["run_swarm", "a"],
    ["run_swarm", "b"], ["run_swarm", "table"], ["send_message", "b"]]);
  // Each diagram starts `gap` after the one before it lets go of what it holds; the clock rests at the end.
  const leaves = view => Math.min(...plan.chips.filter(chip => chip.view === view).map(chip => chip.steps[0].t));
  const free = view => Math.max(...plan.lights.filter(light => light.view === view).map(light => light.off - MOTION.fade));
  assert.equal(leaves(views[0]), 0);
  assert.equal(leaves(views[1]), free(views[0]) + BASICS.gap);
  assert.equal(leaves(views[2]), free(views[1]) + BASICS.gap);
  assert.equal(plan.cycle, Math.round(free(views[2]) + BASICS.rest));
  // The batch's two tasks leave the fork together and the clerks work on them at once.
  const [, list, travel, meals] = plan.chips;
  assert.equal(travel.steps[0].t, meals.steps[0].t);
  const [a, b] = plan.lights.filter(light => light.view === "run_swarm");
  assert.deepEqual([a.on, a.off], [b.on, b.off]);
  // The list opens on the fork beside the Parent, where the line leaves it no room to travel, stands whole a flight's
  // time and `split` more, then fades; its two tasks leave where it stood, one either side of the line, touching.
  const before = travelFor(0) + BASICS.split;
  assert.ok(list.steps.every(step => step.x === list.rest[0] && step.y === list.rest[1]));
  assert.deepEqual(list.steps.map(step => [step.t - travel.steps[0].t, step.opacity]),
    [[-before, 0], [MOTION.fade - before, 1], [-MOTION.fade, 1], [0, 0]]);
  assert.deepEqual([travel, meals].map(({ steps: [first] }) => [first.x, first.y - list.rest[1]]),
    [[list.rest[0], -8], [list.rest[0], 8]]);
  // Every chip leaves and arrives hidden, under a box or as it gives way at the fork or the join.
  for (const chip of plan.chips) assert.deepEqual([chip.steps[0].opacity, chip.steps.at(-1).opacity], [0, 0], chip.label);
  // A box lights as what it was sent fades beside it: a chip that travels lands CLEAR off the box's edge, one that
  // stands is beside it, at most 16px off, which leaves the table's chip 4px off the arrowhead before the Table. The
  // box stays lit, the chip gone, while it holds what it was sent.
  const drawn = basicsViews();
  for (const light of plan.lights) {
    const view = drawn[views.indexOf(light.view)], box = view.boxes[light.box];
    const chip = plan.chips.find(item => item.view === light.view && (light.box === "table" ? item.label === "table"
      : light.view === "run_swarm" ? item.label === (light.box === "a" ? "travel" : "meals") : true));
    const landing = chip.steps.find(step => step.t > light.on && step.opacity === 0);
    const gap = apart(pillAt(chip.label, [landing.x, landing.y]), box), where = `${light.view} ${light.box} ${gap}`;
    assert.ok(light.box === "table" ? gap > CLEAR && gap <= 2 * CLEAR + 4 : Math.abs(gap - CLEAR) <= 0.5, where);
    assert.ok(chipAt(chip, light.on).opacity > 0, where);
    assert.equal(chipAt(chip, light.off - MOTION.fade).opacity, 0, where);
  }
  // No box ever cuts a chip's word: wherever a chip is seen, its word, as wide as its letters in `mono`, stands clear
  // of every box of its diagram, and so does its pill: the fork stands halfway between the Parent and the clerks.
  for (const chip of plan.chips) {
    const { boxes } = drawn[views.indexOf(chip.view)];
    for (let t = 0; t <= plan.cycle; t += 4) {
      const { x, y, opacity } = chipAt(chip, t);
      if (opacity <= 0) continue;
      const word = { x: x - chip.label.length * 3.3, y: y - 5.5, w: chip.label.length * 6.6, h: 11 };
      for (const box of Object.values(boxes)) {
        assert.ok(!overlap(word, box, 1), `${chip.view} ${chip.label} at ${t}`);
        assert.ok(!overlap(pillAt(chip.label, [x, y]), box), `${chip.label} at ${t}`);
      }
    }
  }
  // Two cycles take under twenty seconds.
  assert.ok(2 * plan.cycle < 20000, String(plan.cycle));
});

test("each small diagram draws its lights behind its lines, its chips under its boxes, and at rest every chip clear", () => {
  const plan = basicsPlan();
  const views = basicsViews();
  // The diagrams on one line stand on their own height below a row of three, cut to the line and its lights.
  assert.deepEqual(views.map(view => view.line), [true, false, true]);
  for (const view of views.filter(item => item.line))
    assert.ok(Object.values(view.boxes).every(box => box.y - 3 >= 46 - 22 && box.y + box.h + 3 <= 46 + 22));
  const sheet = read("book/learn/lesson-resources.css");
  assert.match(sheet, /@container \(width < 960px\) \{\n {2}\.sb-views \{ grid-template-columns: minmax\(0, 1fr\); \}\n {2}\.sb-views > div > svg\.is-line \{ aspect-ratio: 304 \/ 44; \}/);
  for (const { svg, boxes, chips, lights, heads } of views) {
    // Lights, then the lines, then the chips, then the boxes, so a chip rides under the boxes and a light stands
    // around its box behind the lines that meet it.
    const first = pattern => svg.search(pattern);
    const order = [first(/class="sb-lit/), first(/<path/), first(/class="sb-pill/), first(/<g><rect|<g class="sb-result">/)]
      .filter(at => at >= 0);
    assert.deepEqual(order, [...order].sort((x, y) => x - y));
    for (const light of lights) {
      const box = Object.values(boxes).find(item => item.x - 3 === light.x && item.y - 3 === light.y);
      assert.ok(box, `light ${light.i}`);
    }
    // A chip is as wide as its word in `mono` and its margins; at rest it stands clear of every box and every other
    // chip, and its edge 4px off every arrowhead, each as it is drawn, half its stroke past its outline (1.25 for the
    // chip, 1.6 for a line), so the head reads as the line's end and not as part of the chip: 4px on the screen even
    // where a row of three draws the diagrams at their smallest, 279 of 304 wide, when the row is 960 wide.
    const off = 4 * 304 / 279;
    const rests = chips.map(chip => {
      assert.equal(chip.w, chipWidth(chip.label));
      assert.equal(chip.left, -chip.w / 2);
      return { x: chip.x - chip.w / 2, y: chip.y - 8, w: chip.w, h: 16, label: chip.label };
    });
    for (const rest of rests) {
      for (const box of Object.values(boxes)) assert.ok(!overlap(rest, box, 2), `${rest.label} and a box`);
      for (const head of heads)
        assert.ok(!overlap(inked(rest, 0.625), inked(head, 0.8), off), `${rest.label} and an arrowhead`);
      for (const other of rests) if (other !== rest) assert.ok(!overlap(rest, other, 2), `${rest.label} and ${other.label}`);
    }
  }
  // The figure carries its keyframes and its cycle, and plays twice; the stylesheet plays every chip and light on it,
  // linear, and stands each chip on its line at rest, with reduced motion and in print.
  const basics = markup.match(/<div class="sb-views"[^>]*>/)[0];
  assert.ok(basics.includes(`style="--sb-cycle:${plan.cycle}ms" data-cycles="2"`));
  assert.ok(markup.includes(`<style>${basicsKeyframes(plan)}</style>`));
  for (const [i] of plan.chips.entries()) assert.match(basicsKeyframes(plan), new RegExp(`@keyframes sb-chip-${i}\\{0%`));
  const css = read("book/learn/lesson-resources.css");
  assert.match(css, /\.sb-views :is\(\.sb-pill, \.sb-lit\) \{ animation: var\(--sb-name\) var\(--sb-cycle\) linear infinite; \}/);
  assert.match(css, /\.sb-views\[data-motion="still"\] \.sb-pill \{ opacity: 1; transform: var\(--sb-rest\); \}/);
  for (const block of ["@media \\(prefers-reduced-motion: reduce\\)", "@media print"])
    assert.match(css, new RegExp(`${block} \\{\\n {2}\\.sb-views :is\\(\\.sb-pill, \\.sb-lit\\) \\{ animation: none !important; \\}\\n {2}\\.sb-views \\.sb-pill \\{ opacity: 1; transform: var\\(--sb-rest\\); \\}\\n\\}`));
  assert.match(css, /\.sb-views \.sb-pill rect \{ fill: var\(--surface\); stroke: var\(--accent\);/);
  assert.match(css, /\.sb-views \.sb-pill text \{ fill: var\(--accent-ink\); font: 600 11px var\(--mono\); \}/);
});

test("a moving picture that says how many cycles it plays rests after them, the others after three", () => {
  const keys = ["matchMedia", "IntersectionObserver", "setTimeout", "clearTimeout"];
  const saved = keys.map(key => globalThis[key]);
  const timers = [];
  let watched = null;
  Object.assign(globalThis, {
    matchMedia: () => ({ matches: false }),
    IntersectionObserver: class { constructor(callback) { watched = callback; } observe() {} disconnect() {} },
    setTimeout: (run, ms) => timers.push({ run, ms }),
    clearTimeout: () => {},
  });
  try {
    const cycle = basicsPlan().cycle;
    const figures = ["2", undefined].map(cycles => element({ dataset: cycles ? { cycles } : {},
      querySelector: () => element(),
      getAnimations: () => [{ effect: { getComputedTiming: () => ({ duration: cycle, delay: 0 }) } }] }));
    const pieces = figures.map(figure => element({ closest: () => figure }));
    const release = restLoops(element({ querySelectorAll: () => pieces }));
    watched(figures.map(target => ({ target, isIntersecting: true })));
    assert.deepEqual(timers.map(timer => timer.ms), [2 * cycle, LOOP_CYCLES * cycle]);
    for (const timer of timers) timer.run();
    assert.deepEqual(figures.map(figure => figure.dataset.motion), ["still", "still"]);
    release();
  } finally {
    keys.forEach((key, i) => { globalThis[key] = saved[i]; });
  }
});

test("Letta's results stand as its post prints them: a panel for each model with its runs, then alone and in a swarm", () => {
  const block = lesson.resources.find(item => item.kind === "swarm-results");
  // The means Studying Swarm Architectures (Letta, December 29, 2026) prints over its bars and beside its lines.
  assert.deepEqual(block.models.map(([model, , values]) => [model, values]), [["Claude Opus 5.5", [42.3, 12.6, 32.8]],
    ["GPT-6.3 Astra", [41.7, 19.9, 35.0]], ["Gemini 4 Neon", [21.4, 4.8, 20.4]]]);
  assert.deepEqual(block.gap.rows, [["GPT-6.3 Astra", 13.7, 33.6], ["DeepSeek-V4.1-Flash", 6.8, 11.3]]);
  // Its chart draws three runs over each bar, read off it here: every bar's runs average to the mean it prints within
  // 0.1 points, so the dots are the runs each mean is taken over (R5: the redraw had shown the means alone).
  for (const [model, , values, runs] of block.models) values.forEach((value, a) => {
    assert.equal(runs[a].length, 3, `${model} ${block.architectures[a]}`);
    const mean = runs[a].reduce((sum, run) => sum + run, 0) / 3;
    assert.ok(Math.abs(mean - value) < 0.1, `${model} ${block.architectures[a]}: ${mean} for ${value}`);
  });
  const section = markup.slice(markup.indexOf('<section class="swarm-results">'));
  // Each bar is its mean over the one scale, in one order across the panels, and it names itself and its runs to a
  // screen reader.
  // `--lw` is the mean's characters, by which a mean wider than its bar ends at the bar's edge.
  const bars = [...section.matchAll(/class="sx-col is-(\d)" style="--v:([\d.]+)%;--row:(\d+);--lw:(\d+)" role="img"\s+aria-label="([^"]+)">([\s\S]*?)<\/div>/g)];
  assert.equal(bars.length, 9);
  const share = value => Math.round(value / block.scale * 1000) / 10;
  const columns = [];
  bars.forEach(([, series, height, row, characters, label, inside], i) => {
    const [model, a] = [block.models[Math.floor(i / 3)], i % 3];
    const [value, runs] = [model[2][a], model[3][a]];
    assert.equal(Number(series), a + 1);
    assert.equal(Number(height), share(value));
    assert.equal(Number(row), i);
    const signed = n => `+${n.toFixed(1)}%`;
    assert.equal(Number(characters), signed(value).length);
    assert.equal(label, `${block.architectures[a]}: ${signed(value)} on average, from runs of ${signed(runs[0])}, ${
      signed(runs[1])} and ${signed(runs[2])}`);
    const dots = [...inside.matchAll(/<i class="sx-run" style="--r:([\d.]+)%;--k:(\d+)"><\/i>/g)]
      .map(([, at, k]) => [Number(at), Number(k)]);
    assert.deepEqual(dots.map(([at]) => at), runs.map(share));
    // A run takes the first column of the strip where it stands 9px from every dot already there, on the plot at its
    // shortest, 140px: no dot covers another, and runs far apart keep to the first column.
    const near = (j, column) => runs.slice(0, j)
      .some((other, i) => dots[i][1] === column && Math.abs(other - runs[j]) / block.scale * 140 < 9);
    dots.forEach(([, k], j) => assert.ok(!near(j, k) && [...Array(k).keys()].every(c => near(j, c)), `${label}: ${j}`));
    columns.push(dots.map(([, k]) => k));
  });
  assert.deepEqual(columns[4], [0, 1, 2], "GPT-6.3 Astra's Metaharness, three runs within a point");
  assert.deepEqual(columns[7], [0, 1, 0], "Gemini 4 Neon's Metaharness, two runs half a point apart");
  assert.ok(columns.every(own => Math.max(...own) <= 2));
  assert.match(read("book/learn/lesson-resources.css"), /@container \(width < 560px\) \{\n {2}\.sx-plot \{ height: 140px; \}/);
  // The mean stands over its own bar, never over a run, and the runs in a strip beside the bar, so a run's dot never
  // stands under the mean as if it were its value.
  const barsCss = read("book/learn/lesson-resources.css");
  // A mean wider than its bar, as at 1280, ends at the bar's right edge, clear of the strip's first column.
  assert.match(barsCss, new RegExp(String.raw`\.sx-col b \{\n {2}position: absolute; bottom: calc\(var\(--v\) \+ 6px\);\n`
    + String.raw` {2}left: min\(var\(--bl\) \+ var\(--bw\) \/ 2, var\(--bl\) \+ var\(--bw\) - var\(--lw\) \* 0\.5ch\);`));
  assert.match(barsCss, /\.sx-run \{\n {2}position: absolute; bottom: var\(--r\); left: calc\(var\(--bl\) \+ var\(--bw\) \+ 8px \+ var\(--k\) \* 9px\);/);
  // The scale holds the highest run, on four lines a panel.
  assert.ok(Math.max(...block.models.flatMap(([, , , runs]) => runs.flat())) <= block.scale);
  assert.deepEqual([...section.matchAll(/class="sx-tick" style="bottom:([\d.]+)%" aria-hidden="true">(\d+)%</g)]
    .map(([, at, tick]) => [Number(at), Number(tick)]), Array(3).fill([[0, 0], [33.3, 20], [66.7, 40], [100, 60]]).flat());
  assert.match(section, /<p class="sx-key" aria-hidden="true"><span><i class="sx-key-bar"><\/i>Mean of three runs<\/span>/);
  // What the finding says of the means and of the runs holds of the values.
  const [mb, mh] = [0, 1];
  for (const [, , values] of block.models) assert.deepEqual([Math.max(...values), Math.min(...values)], [values[mb], values[mh]]);
  assert.match(block.finding, /Message Board had the highest mean with every model.*Metaharness.*the lowest/);
  const apart = block.models.filter(([, , , runs]) => Math.min(...runs[mb]) > Math.max(...runs.slice(1).flat()));
  assert.deepEqual(apart.map(([model]) => model), ["Claude Opus 5.5"]);
  assert.match(block.finding, /Only with Claude Opus 5\.5 did every Message Board run beat every other run/);
  const [, , , astra] = block.models[1];
  assert.ok(block.finding.includes(`Dynamic Workflows ran from +${Math.min(...astra[2])}% to +${Math.max(...astra[2])}%`));
  assert.ok(Math.max(...astra[2]) > Math.max(...astra[mb]));
  assert.match(block.source, /each run read off its chart, where every bar’s three runs average to its printed mean within 0\.1 points/);
  // The points the swarm added, and the gap between the models, come from the values the post prints.
  assert.match(section, /\+13\.7% → \+33\.6% <b>\+19\.9 pts<\/b>/);
  assert.match(section, /\+6\.8% → \+11\.3% <b>\+4\.5 pts<\/b>/);
  const [[, strongAlone, strongSwarm], [, smallAlone, smallSwarm]] = block.gap.rows;
  assert.ok(block.gap.finding.includes(`${(strongAlone - smallAlone).toFixed(1)} to ${(strongSwarm - smallSwarm).toFixed(1)} points`));
  assert.ok(section.includes('href="https://www.letta.com/blog/studying-swarm-architectures/"'));
  // Drawn once on the screen, as a research case's chart is: a bar grows, then its runs and its mean show.
  assert.match(read("book/learn/swarm-figures.mjs"), /releases\.push\(drawOnce\(\[\.\.\.root\.querySelectorAll\("\.sx-figure"\)\]\)\);/);
  const css = read("book/learn/lesson-resources.css");
  assert.match(css, /\.sx-figure\[data-reveal="wait"\] \.sx-bar \{ clip-path: inset\(100% 0 0 0\); \}/);
  assert.match(css, /\.sx-figure\[data-reveal="draw"\] \.sx-bar \{\n {2}clip-path: inset\(0 0 0 0\); transition: clip-path var\(--motion-grow\)/);
  assert.match(css, /\.sx-figure\[data-reveal="wait"\] :is\(\.sx-col b, \.sx-run,/);
  // The swarm in the second chart is a Dynamic Workflows swarm, in that architecture's shade, as its bars are above.
  assert.equal(block.gap.to, "Dynamic Workflows swarm");
  assert.match(css, /\.sx-gap \{ --sx-edge: color-mix\(in oklab, var\(--series-3\) 72%, var\(--ink\)\); \}/);
  assert.match(css, /\.sx-gap-to \{ left: var\(--to\); background: var\(--sx-edge\); \}/);
});
