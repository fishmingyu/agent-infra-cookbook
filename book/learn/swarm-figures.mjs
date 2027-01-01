// The same July workload as the Run trace. Every schedule uses the same scale, including the parent's last turn.
import { film, swarmSchedule } from "./film-swarm.mjs";
import { MOTION, drawOnce, flight, travelFor } from "./figure-motion.mjs";
import { motionControl } from "./lead-ins.mjs";
import { mark } from "./marks.mjs";
import { chooseTab, tabList } from "./tablist.mjs";
import { ticksFor } from "./research.mjs";
import { emphasis, textWidth } from "./text.mjs";
import { playButton, playState } from "./timeline.mjs";

// Keep A and B in the examples. A single assignment, a batch and a message have different destinations. The three
// diagrams share one frame, 304 by 92: boxes 60 by 28 in three columns 60 apart, the line between them at MID, a
// batch's clerks at UP and DOWN with its fork and its join halfway between the columns, so the widest chip on the
// fork stands CLEAR off the Parent and the clerks both. What each sends is a chip with its word in `mono`, as A's
// result is on the routes.
const MID = 46, UP = 20, DOWN = 72, FORK = 92, JOIN = 212, HEAD = "m-5-4 5 4-5 4";
const COLUMN = { left: 2, middle: 122, right: 242 }, ROW = { [MID]: 32, [UP]: 6, [DOWN]: 58 };
const centre = (column, row = MID) => [COLUMN[column] + 30, row];
export const chipWidth = label => textWidth(label) * 6.6 + 8;
const VIEWS = {
  spawn_agent: { boxes: { parent: ["left", MID, "Parent"], a: ["right", MID, "Clerk A"] },
    lines: `M67 ${MID}H237${HEAD}` },
  run_swarm: {
    boxes: { parent: ["left", MID, "Parent"], a: ["middle", UP, "Clerk A"], b: ["middle", DOWN, "Clerk B"],
      table: ["right", MID, "Table", true] },
    lines: `M67 ${MID}H${FORK}V${UP}H117${HEAD}M${FORK} ${MID}V${DOWN}H117${HEAD}`
      + `M187 ${UP}H${JOIN}V${DOWN}H187M${JOIN} ${MID}H237${HEAD}`,
  },
  send_message: { boxes: { a: ["left", MID, "Clerk A"], b: ["right", MID, "Clerk B"] },
    lines: `M67 ${MID}H237${HEAD}` },
};
// At rest each chip stands on its line where it shows what the diagram does: the task and the message halfway, the
// list on the fork with its two tasks on the branches' corners, a little short of them so their edges stand 4px off the
// arrowheads' strokes even where a row of three draws the diagrams at their smallest, 279 of 304 wide, and the table
// on the join, as far off the Table's and within 16 of its box.
const REST = { "spawn_agent travel": [152, MID], "run_swarm list": [FORK, MID], "run_swarm travel": [FORK - 10, UP],
  "run_swarm meals": [FORK - 10, DOWN], "run_swarm table": [205.6, MID], "send_message #42": [152, MID] };

// A chip is seen only where its word stands clear of the boxes, so no box ever cuts it: it opens beside the box it
// leaves and lands beside the box it reaches, CLEAR off their edges, and fades as it lands while that box lights. Where
// a line leaves it no room to travel, a chip opens where it stands, whole, and stays as long as a flight takes, the
// line beside it saying where it came from.
export const CLEAR = 6;
const rectOf = ([column, row]) => ({ x: COLUMN[column], y: ROW[row], w: 60, h: 28 });
export const pillAt = (label, [x, y]) => ({ x: x - chipWidth(label) / 2, y: y - 8, w: chipWidth(label), h: 16 });
// How far apart two boxes stand: 0 where they touch or overlap.
export const apart = (a, b) => Math.hypot(Math.max(0, b.x - a.x - a.w, a.x - b.x - b.w),
  Math.max(0, b.y - a.y - a.h, a.y - b.y - b.h));
// The part of the line `points` where the chip `label` stands CLEAR off the box it leaves, `from`, and the box it
// reaches, `to`, either of which may be missing: found from each end a quarter pixel at a time.
function clearWay(points, label, from, to) {
  const lengths = points.slice(1).map(([x, y], i) => Math.hypot(x - points[i][0], y - points[i][1]));
  const total = lengths.reduce((sum, n) => sum + n, 0);
  const spot = way => {
    let i = 0;
    while (i < lengths.length - 1 && way > lengths[i]) way -= lengths[i++];
    const [[ax, ay], [bx, by]] = [points[i], points[i + 1]], share = lengths[i] ? way / lengths[i] : 0;
    return [ax + (bx - ax) * share, ay + (by - ay) * share];
  };
  const clear = (way, box) => !box || apart(pillAt(label, spot(way)), box) >= CLEAR;
  let [start, end] = [0, total];
  while (start < total && !clear(start, from)) start += 0.25;
  while (end > start && !clear(end, to)) end -= 0.25;
  let run = 0;
  const corners = lengths.slice(0, -1).flatMap((n, i) => (run += n) > start && run < end ? [points[i + 1]] : []);
  return [spot(start), ...corners, spot(end)];
}

// The three diagrams play on one clock, in reading order: the parent gives Clerk A its task; the parent's list opens
// on the fork beside it, where it splits into the two tasks, which the clerks work on at once; their rows come out
// beside the clerks, close on the join and become the table; then Clerk A tells Clerk B what it found. Each chip
// travels at the flight's pace (figure-motion.mjs), and the box it reaches lights in the accent while it holds it, as
// B does on the routes when it takes A's result. A diagram starts `gap` after the one before it lets go, and
// the clock rests at the end. Returns the cycle, each chip's steps and each light, in milliseconds.
export const BASICS = { gap: 400, hold: 450, split: 300, work: 600, rest: 1200 };
// How long a chip that cannot travel stands, a short flight's time, and how far each row stops short of the join.
const STAND = travelFor(0), ROWS = 10;
export function basicsPlan() {
  const chips = new Map(), lights = [];
  const chip = (view, label) => {
    const key = `${view} ${label}`;
    if (!chips.has(key)) chips.set(key, { view, label, rest: REST[key], steps: [] });
    return chips.get(key);
  };
  const rect = (view, name) => name && rectOf(VIEWS[view].boxes[name]);
  // Sends a chip along `points` from `at`, clear of the box it leaves, `from`: `box`, the box it reaches, holds it
  // `hold` and lights while it does. Returns when it is free to go on.
  const send = (view, label, points, at, { from, box, hold = 0 } = {}) => {
    const way = flight(clearWay(points, label, rect(view, from), rect(view, box)), at);
    chip(view, label).steps.push(...way.steps);
    if (box) lights.push({ view, box, on: way.lands, off: way.end + hold + MOTION.fade });
    return way.end + hold;
  };
  // Opens a chip at `point` from `at`, whole after `fade`, until `until`, a flight's time on unless given, when it
  // fades; `box` lights as it fades and holds it `hold`. Returns when it is free to go on.
  const stand = (view, label, [x, y], at, { box, hold = 0, until = at + STAND } = {}) => {
    chip(view, label).steps.push({ t: at, x, y, opacity: 0 }, { t: at + MOTION.fade, x, y, opacity: 1 },
      { t: until - MOTION.fade, x, y, opacity: 1 }, { t: until, x, y, opacity: 0 });
    if (box) lights.push({ view, box, on: until - MOTION.fade, off: until + hold + MOTION.fade });
    return until + hold;
  };
  const { gap, hold, split, work, rest } = BASICS;
  const [from, to] = [centre("left"), centre("right")];
  let at = send("spawn_agent", "travel", [from, to], 0, { from: "parent", box: "a", hold }) + gap;
  // The list stands on the fork a flight's time and `split` more, then fades, and its two tasks leave where it stood,
  // one above the line and one below it, so they never cover each other.
  const splits = at + STAND + split;
  stand("run_swarm", "list", [FORK, MID], at, { until: splits });
  const task = (label, row, box) => send("run_swarm", label,
    [[FORK, MID + Math.sign(row - MID) * 8], [FORK, row], centre("middle", row)], splits, { box, hold: work });
  at = Math.max(task("travel", UP, "a"), task("meals", DOWN, "b"));
  at = Math.max(send("run_swarm", "travel", [[JOIN, UP], [JOIN, MID - ROWS]], at),
    send("run_swarm", "meals", [[JOIN, DOWN], [JOIN, MID + ROWS]], at));
  at = stand("run_swarm", "table", REST["run_swarm table"], at, { box: "table", hold }) + gap;
  at = send("send_message", "#42", [from, to], at, { from: "a", box: "b", hold });
  return { cycle: Math.round(at + rest), chips: [...chips.values()], lights };
}
// Each chip and each light names its keyframes, which the figure's stylesheet plays on its cycle
// (lesson-resources.css).
export function basicsKeyframes(plan) {
  const pct = t => `${Math.round(t / plan.cycle * 100000) / 1000}%`;
  const at = ({ x, y }) => `transform:translate(${Math.round(x * 10) / 10}px,${Math.round(y * 10) / 10}px)`;
  const chips = plan.chips.map(({ steps }, i) => {
    const start = steps[0].t > 0 ? `0%{${at(steps[0])};opacity:0}` : "";
    const moves = steps.map(step => `${pct(step.t)}{${at(step)};opacity:${step.opacity}}`).join("");
    return `@keyframes sb-chip-${i}{${start}${moves}100%{${at(steps.at(-1))};opacity:0}}`;
  });
  const lights = plan.lights.map(({ on, off }, i) => {
    const rise = Math.min(on + MOTION.fade, off - MOTION.fade);
    return `@keyframes sb-lit-${i}{0%,${pct(on)}{opacity:0}${pct(rise)},${pct(off - MOTION.fade)}{opacity:1}${
      pct(off)},100%{opacity:0}}`;
  });
  return [...chips, ...lights].join("");
}
function assignment(tool, plan) {
  const { boxes, lines } = VIEWS[tool];
  const place = ([column, row]) => [COLUMN[column], ROW[row]];
  const box = ([column, row, label, report]) => {
    const [x, y] = place([column, row]);
    return `<g${report ? ' class="sb-result"' : ""}><rect x="${x}" y="${y}" width="60" height="28" rx="5"/>
      <text x="${x + 30}" y="${y + 19}">${label}</text></g>`;
  };
  // The lights stand behind the lines and the boxes, the chips under the boxes, which they ride beneath.
  // Each chip and light keeps its index in the plan, which names its keyframes, and only this diagram's are drawn here.
  const own = items => items.map((item, i) => ({ ...item, i })).filter(item => item.view === tool);
  const lit = own(plan.lights).map(({ box: name, i }) => {
    const [x, y] = place(boxes[name]);
    return `<rect class="sb-lit" style="--sb-name:sb-lit-${i}" x="${x - 3}" y="${y - 3}"
      width="66" height="34" rx="8"/>`;
  }).join("");
  const chips = own(plan.chips).map(({ label, rest, i }) => {
    const width = chipWidth(label);
    return `<g class="sb-pill" style="--sb-name:sb-chip-${i};--sb-rest:translate(${rest[0]}px,${rest[1]}px)"><rect
      x="${-width / 2}" y="-8" width="${width}" height="16" rx="4"/><text y="4">${label}</text></g>`;
  }).join("");
  // A diagram on one line keeps the batch's height beside it in a row of three and stands on its own height below it,
  // cut to its line (lesson-resources.css).
  const line = Object.values(boxes).every(([, row]) => row === MID);
  return `<svg viewBox="0 0 304 92"${line ? ' class="is-line" preserveAspectRatio="xMidYMid slice"' : ""}
    aria-hidden="true">${lit}<path d="${lines}"/>${chips}${Object.values(boxes).map(box).join("")}</svg>`;
}

export function swarmBasicsMarkup({ title, text, items }) {
  const plan = basicsPlan();
  return `<section class="swarm-basics"><h2>${emphasis(title)}</h2><p class="lead-text">${emphasis(text)}</p>
    <div class="sb-views" role="group" aria-label="${title}" style="--sb-cycle:${plan.cycle}ms" data-cycles="2">${
      items.map(([heading, tool, detail]) => `<div>
      <h3>${emphasis(heading)}</h3><code>${tool}</code>${assignment(tool, plan)}<p>${emphasis(detail)}</p>
    </div>`).join("")}${motionControl()}<style>${basicsKeyframes(plan)}</style></div></section>`;
}

// Tabs keep all the alternatives in one grid cell, so a change never moves the next section.
function comparison(id, title, choices, selected, control = "") {
  const tabs = choices.map(({ key, label }) =>
    `<button type="button" id="${id}-tab-${key}" role="tab" aria-controls="${id}-panel-${key}"
      aria-selected="${key === selected}" tabindex="${key === selected ? 0 : -1}">${label}</button>`).join("");
  const panels = choices.map(({ key, panel }) =>
    `<div role="tabpanel" id="${id}-panel-${key}" aria-labelledby="${id}-tab-${key}"
      aria-hidden="${key !== selected}" tabindex="0">${panel}</div>`).join("");
  return `<div class="swarm-figure" data-swarm="${id}">
    <div class="code-tabs" role="tablist" aria-label="${title}">${tabs}</div>
    ${control}<div class="swarm-panels">${panels}</div>
  </div>`;
}

const serial = swarmSchedule(1);
const span = serial.answer;
const percent = t => `${100 * t / span}%`;
// A bar that the replay draws carries its interval in units, so the clock can draw it as far as the time reached; the
// one-slot line under it is a reference and stands whole.
const interval = (start, end, tone, timed = true) =>
  `<i class="sg-${tone}" style="left:${percent(start)};width:${percent(end - start)}"${
    timed ? ` data-from="${start}" data-to="${end}"` : ""}></i>`;
const capital = word => word[0].toUpperCase() + word.slice(1);
// The replay's clock: equal units take equal time on the shared axis, so one slot's 20 units play in twelve seconds and
// six slots' seven in about four; it holds HOLD_MS where a clerk fails, where the table is ready and where the parent
// answers, so each can be read. Its button and slider are every figure's (timeline.mjs, stage.css).
export const UNIT_MS = 600;
export const HOLD_MS = 700;
const at = t => Number.isInteger(t) ? String(t) : t.toFixed(1);
export const clockText = (t, answer) => `t = ${at(t)} of ${answer} units`;
// How many slots a clerk holds: a clerk holds its slot from its start until it stops, so at a time when one stops and
// the next item starts the slot is counted once.
export const runningText = (running, slots) => `${running} of ${slots} running`;
export const runningAt = (runs, t) => runs.filter(([from, to]) => from <= t && t < to).length;
const NUMBERS = ["no", "one", "two", "three", "four", "five", "six"];
const listed = items => items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items.join("");
// What the replay says each time something changes: who starts at 0, who is done or fails and who takes the slot, when
// the table is ready and when the parent answers. Each line holds the clock if it tells of a failure, the table or
// the answer.
export function scheduleEvents({ lanes, table, answer }) {
  const times = [...new Set([0, ...lanes.map(lane => lane.end), answer])].sort((a, b) => a - b);
  return times.map(t => {
    if (t === answer) return { t, text: "The parent answers.", hold: true };
    const starting = lanes.filter(lane => lane.start === t).map(lane => lane.item);
    if (t === 0) return { t, hold: false, text: starting.length === lanes.length
      ? `All ${NUMBERS[lanes.length] ?? lanes.length} clerks start at once.`
      : `${capital(listed(starting))} start${starting.length === 1 ? "s" : ""}; the rest wait.` };
    const ending = lanes.filter(lane => lane.end === t);
    const done = ending.filter(lane => !lane.error).map(lane => lane.item);
    const failed = ending.filter(lane => lane.error).map(lane => lane.item);
    const clauses = [
      done.length && (t === table ? `${listed(done)} end${done.length === 1 ? "s" : ""} last`
        : `${listed(done)} ${done.length === 1 ? "is" : "are"} done`),
      failed.length && `${listed(failed)} fail${failed.length === 1 ? "s" : ""}`,
      starting.length && `${listed(starting)} take${starting.length === 1 ? "s its slot" : " their slots"}`,
      t === table && "the parent gets the table",
    ].filter(Boolean);
    const text = clauses.length > 2 ? `${clauses.slice(0, -1).join(", ")}, and ${clauses.at(-1)}`
      : clauses.join(", and ");
    return { t, text: `${capital(text)}.`, hold: failed.length > 0 || t === table };
  });
}

function gantt(plan) {
  const { lanes, table, answer, requests } = plan;
  const last = lanes.find(lane => lane.end === table).item;
  const events = scheduleEvents(plan);
  // The cursor's time stands on the axis, over the tick it passes.
  const axis = Array.from({ length: span + 1 }, (_, t) => t % 5 ? "" :
    `<span style="left:${percent(t)}" data-t="${t}">${t}</span>`).join("") + `<b class="sg-cursor">${answer}</b>`;
  const row = (name, start, end, state, tone, baseline) => `<div class="sg-row">
    <span>${name}</span><div class="sg-track" aria-hidden="true">
      ${start ? interval(0, start, "wait") : ""}${interval(start, end, tone)}
      ${interval(baseline.start, baseline.end, "serial", false)}
    </div>
    <span class="sg-period" data-from="${start}" data-to="${end}">${start}–${end}</span>
    <span class="sg-state" data-at="${end}">${state}</span>
  </div>`;
  const workers = lanes.map(({ item, start, end, error, index }) =>
    row(capital(item), start, end, error ? "Failed" : "Done", error ? "failed" : "work", serial.lanes[index])).join("");
  const parent = row("Parent", table, answer, "Reply", "reply", { start: serial.table, end: serial.answer });
  // The clock's row: its slider spans the track as far as the run goes, so its thumb stands on the cursor. Beside it
  // stand the time and how many of the slots a clerk holds at that time, which stays at all of them while one waits.
  const slots = new Set(lanes.map(lane => lane.slot)).size;
  const clock = `<div class="sg-row sg-clock">
    <span>${playButton("replay")}</span>
    <div class="flow-scrubber sg-scrub" style="--span:${percent(answer)}"><div class="flow-track">
      <input type="range" min="0" max="${answer}" step="any" value="${answer}" aria-label="Time in the run"
        aria-valuetext="${clockText(answer, answer)}, ${runningText(0, slots)}"></div></div>
    <span class="sg-status" aria-hidden="true"><output class="sg-now">${answer} of ${answer} units</output>
      <output class="sg-busy">${runningText(0, slots)}</output></span>
  </div>`;
  return `<div class="sg-plot" style="--join:${percent(table)}" data-table="${table}" data-answer="${answer}"
    data-holds="${events.filter(event => event.hold).map(event => event.t).join(" ")}" data-slots="${slots}"
    data-runs="${lanes.map(({ start, end }) => `${start}-${end}`).join(" ")}">
    <div class="sg-row sg-axis"><span>Task</span><div aria-hidden="true">${axis}</div>
      <span>Run</span><span>End</span></div>
    ${workers}${parent}${clock}
    <div class="sg-key" aria-hidden="true"><span><i class="sg-wait"></i>Waiting</span>
      <span><i class="sg-work"></i>Clerk</span><span><i class="sg-failed"></i>Failed</span>
      <span><i class="sg-reply"></i>Parent</span><span><i class="sg-serial"></i>One slot</span>
      <span><i class="sg-join"></i>Table ready</span></div>
  </div>
  <div class="sg-caption"><p class="sg-summary is-shown"><strong>${capital(last)}</strong> finishes last.
    The parent gets the table at <strong>${table}</strong> and answers at <strong>${answer}</strong>.
    The clerks still make ${requests} requests.</p>${
      events.map(({ t, text }) => `<p class="sg-event" data-at="${t}" aria-hidden="true"><b>t = ${t}</b>
    ${text}</p>`).join("")}</div>`;
}

export function swarmScheduleMarkup({ title, text, note }) {
  const choices = film.controls[0].options.map(({ value }) => {
    const plan = swarmSchedule(value);
    return { key: value, label: `${value} ${value === 1 ? "slot" : "slots"}<small>${plan.answer} units</small>`,
      panel: gantt(plan) };
  });
  return `<section><h2>${emphasis(title)}</h2><p class="lead-text">${emphasis(text)}</p>
    ${comparison("schedule", "Clerk slots", choices, film.defaults.maxRunning)}
    <p class="lead-note">${emphasis(note)}</p></section>`;
}

// Hold the lead and both workers in the same places. Follow the result from clerk A to B.
// On a wide page all three maps are visible. On a phone the selected map stands below the tab names.
// In the selected map A's result, receipt 42, rides its route over and over (`.sr-pill`): A checks the receipt, the
// result goes under the part that passes it on, which lights while it holds it, and B takes it and moves on; left
// out, it stops at the cross and turns to the warning's color, and B checks the receipt again; on the Message Board B
// first reads the board and gets no #42 (`is-unread`). Each label stands clear of the way the result goes.
const node = (kind, name, role = "") =>
  `<span class="sr-node sr-${kind}${role ? ` is-${role}` : ""}">${mark(kind)}${name}</span>`;
const line = (d, x, y, label, quiet = false) =>
  `<path class="${quiet ? "sr-assign" : "sr-route"}" d="${d}"/><text x="${x}" y="${y}">${label}</text>`;

function routeMap(via) {
  const peer = via === "post", workflow = via === "script";
  const dispatch = peer ? line("M80 18H47V78m-4-5 4 5 4-5", 69, 56, "task", true)
    + line("M174 18H207V78m-4-5 4 5 4-5", 185, 56, "task", true)
    : workflow ? line("M127 41V161m-4-5 4 5 4-5", 151, 59, "writes", true)
    : line("M47 78V18H80m-5-4 5 4-5 4", 84, 56, "report")
      + line("M174 18H207V78m-4-5 4 5 4-5", 172, 56, "relay");
  const exchange = peer || workflow
    ? line("M47 124V184H72m-5-4 5 4-5 4", 84, 151, peer ? "post" : "return")
      + line("M182 184H207V124m-4 5 4-5 4 5", 172, 151, peer ? "read" : "input") : "";
  // Where the result could be lost in a post, a relay or a script, with room before it on the line for the result
  // to stop clear of it.
  const [x, y] = peer ? [47, 158] : workflow ? [207, 144] : [207, 56];
  return `<span class="sr-map" aria-hidden="true">
    <svg viewBox="0 0 254 202" width="254" height="202">${dispatch}${exchange}
      <g class="sr-break" transform="translate(${x} ${y})"><circle r="9"/><path d="M-3-3 3 3M-3 3 3-3"/></g>
    </svg>
    <span class="sr-pill is-${via}">#42</span>${peer ? '<span class="sr-pill is-unread">#42</span>' : ""}
    ${node("multi", "Lead", via === "lead" ? "hub" : "")}${node("loop", "Clerk A", "a")}${node("loop", "Clerk B", "b")}
    ${peer ? node("session", "Channel", "hub") : workflow ? node("interface", "Script", "hub")
      : '<span class="sr-isolated">Separate sessions</span>'}
  </span>`;
}

export function swarmRoutesMarkup({ title, text, baseline, routes, note }) {
  // The square before a route's name is its architecture's color in Letta's charts below, so the maps teach their key.
  const choices = routes.map(({ name, via, harness, path, missing }, i) => ({
    key: via, label: `<span class="sr-name"><i class="sr-swatch is-${i + 1}" aria-hidden="true"></i>${
      emphasis(name)}</span>${routeMap(via)}`,
    panel: `<p class="sr-description"><b>${emphasis(harness)}</b> ${emphasis(path)}</p>
      <div class="sr-result" role="status">
        <p class="sr-ready"><b>1 check</b> B gets A’s result in time and moves on to the next receipt.</p>
        <p class="sr-missing"><b>2 checks</b> ${emphasis(missing)}</p>
      </div>`,
  }));
  const omit = `<div class="sr-controls"><label><input type="checkbox">Leave out A’s result</label>${
    motionControl()}</div>`;
  return `<section><h2>${emphasis(title)}</h2><p class="lead-text">${emphasis(text)}</p>
    <p class="lead-text sr-baseline">${emphasis(baseline)}</p>
    <p class="sr-question">Follow A’s result through three swarm architectures. Try leaving it out.</p>
    ${comparison("routes", "Swarm architecture", choices, routes[0].via, omit)}
    <p class="lead-note">${emphasis(note)}</p></section>`;
}

// Letta's runs as its post prints them: a panel for each model and a bar for each architecture, all on one scale, the
// value over each bar; then, from a separate comparison, each model alone and in a swarm, and the points the swarm
// added. Once half of a chart is on the screen it is drawn (figure-motion.mjs, `drawOnce`): each bar grows from zero,
// a bar after another, its value showing as it lands; each model's line runs from alone to the swarm, and the swarm's
// mark and the points added show as it arrives. Each bar and each line names its values for a screen reader.
const signed = value => `+${value.toFixed(1)}%`;
// The column of each run's dot in the strip beside its bar: the first in which it stands at least RUN_APART px from
// every dot already there on the shortest plot, RUN_ROOM px tall (lesson-resources.css), so no dot covers another and
// runs of one value both show; runs far apart share the first column.
export const RUN_ROOM = 140, RUN_APART = 9;
export function runColumns(runs, scale) {
  const columns = [];
  runs.forEach((run, i) => {
    const near = column => runs.slice(0, i)
      .some((other, j) => columns[j] === column && Math.abs(other - run) / scale * RUN_ROOM < RUN_APART);
    let column = 0;
    while (near(column)) column++;
    columns.push(column);
  });
  return columns;
}
export function swarmResultsMarkup({ title, text, measure, scale, architectures, models, finding, gap, source }) {
  const share = (value, of) => `${Math.round(value / of * 1000) / 10}%`;
  const ticks = ticksFor(scale);
  // A bar is the mean the post prints and each dot one run it averages, in a strip beside the bar (`runColumns`); the
  // mean stands over its own bar, `--lw` its characters, so a mean wider than its bar can end at the bar's edge.
  const and = items => items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items.join("");
  const column = (value, runs, name, a, row) => {
    const at = runColumns(runs, scale);
    return `<div class="sx-col is-${a + 1}" style="--v:${
    share(value, scale)};--row:${row};--lw:${signed(value).length}" role="img" aria-label="${name}: ${
    signed(value)} on average${
    runs.length ? `, from runs of ${and(runs.map(signed))}` : ""}"><i class="sx-bar"></i>${runs.map((run, k) =>
    `<i class="sx-run" style="--r:${share(run, scale)};--k:${at[k]}"></i>`).join("")}<b
    aria-hidden="true">${signed(value)}</b></div>`;
  };
  const panels = models.map(([model, setting, values, runs = []], m) => `<div class="sx-panel" role="group"
      aria-label="${model}, ${setting}"><p class="sx-model"><b>${model}</b> ${setting}</p>
      <div class="sx-plot" style="--sx-step:${share(ticks[1], scale)}">${ticks.map(tick =>
        `<span class="sx-tick" style="bottom:${share(tick, scale)}" aria-hidden="true">${tick}%</span>`).join("")}${
        values.map((value, a) => column(value, runs[a] ?? [], architectures[a], a, m * values.length + a))
          .join("")}</div>
      <div class="sx-names" aria-hidden="true">${architectures.map(name => `<span>${name}</span>`).join("")}</div>
    </div>`).join("");
  const counted = Math.max(0, ...models.flatMap(([, , , runs = []]) => runs.map(own => own.length)));
  const many = ["", "one", "two", "three", "four", "five"][counted] ?? counted;
  const key = counted ? `<p class="sx-key" aria-hidden="true"><span><i class="sx-key-bar"></i>Mean of ${many} runs`
    + `</span><span><i class="sx-key-run"></i>One run</span></p>` : "";
  const steps = ticksFor(gap.scale);
  const rows = gap.rows.map(([model, alone, swarm], r) => {
    const added = (swarm - alone).toFixed(1);
    return `<div class="sx-gap-row" style="--from:${share(alone, gap.scale)};--to:${share(swarm, gap.scale)};--row:${r}"
      role="img" aria-label="${model}: ${signed(alone)} alone, ${signed(swarm)} in a swarm, ${added} points more">
      <span class="sx-gap-model" aria-hidden="true">${model}</span><span class="sx-gap-track" aria-hidden="true"><i
        class="sx-gap-line"></i><i class="sx-gap-from"></i><i class="sx-gap-to"></i></span>
      <span class="sx-gap-value" aria-hidden="true">${signed(alone)} → ${signed(swarm)} <b>+${added} pts</b></span>
    </div>`;
  }).join("");
  const axis = `<div class="sx-gap-row sx-gap-axis" aria-hidden="true"><span></span><span class="sx-gap-track">${
    steps.map(tick => `<span style="left:${share(tick, gap.scale)}">${tick}%</span>`)
      .join("")}</span><span></span></div>`;
  const gapKey = `<p class="sx-gap-key" aria-hidden="true"><span><i class="sx-gap-from"></i>${gap.from}</span><span><i
    class="sx-gap-to"></i>${gap.to}</span></p>`;
  return `<section class="swarm-results"><h2>${emphasis(title)}</h2><p class="lead-text">${emphasis(text)}</p>
    <div class="sx-figure"><p class="sx-measure">${emphasis(measure)}</p>${key}<div class="sx-panels">${panels}</div>
      <p class="sx-finding">${emphasis(finding)}</p></div>
    <h3 class="sx-gap-title">${emphasis(gap.title)}</h3><p class="lead-text">${emphasis(gap.text)}</p>
    <div class="sx-figure sx-gap" style="--sx-step:${share(steps[1], gap.scale)}">${gapKey}${rows}${axis}
      <p class="sx-finding">${emphasis(gap.finding)}</p></div>
    <p class="resource-source"><b>Source</b>: ${emphasis(source)}</p></section>`;
}

// Choosing a tab shows its panel and, as a choice does, plays a moving picture in it again (lead-ins.mjs, restLoops).
function mountComparison(card, chosen = () => {}) {
  const list = card.querySelector('[role="tablist"]');
  const tabs = [...list.querySelectorAll('[role="tab"]')];
  const panels = card.querySelectorAll('[role="tabpanel"]');
  const select = tab => {
    const changed = tab.getAttribute("aria-selected") !== "true";
    chooseTab(tabs, tab);
    for (const panel of panels)
      panel.setAttribute("aria-hidden", String(panel.id !== tab.getAttribute("aria-controls")));
    if (!changed) return;
    card.dispatchEvent(new Event("change", { bubbles: true }));
    chosen(card.querySelector(`#${tab.getAttribute("aria-controls")}`));
  };
  const click = event => select(event.currentTarget);
  for (const tab of tabs) tab.addEventListener("click", click);
  const release = tabList(list, select);
  return () => {
    release();
    for (const tab of tabs) tab.removeEventListener("click", click);
  };
}

// The schedule replays on one clock as it comes into view, and again when another slot count is chosen: the cursor
// runs across the shared axis at UNIT_MS a unit, each bar grows from where the cursor meets it, a row's outcome shows
// as its bar ends and the table's line as the table is ready. A clerk that fails works as the others do until it
// stops. The line under the chart says what happened last, and the clock holds on a failure, the table and the answer.
// Off the screen it holds; at the end it rests on the whole schedule and its summary, as the page shows them without
// the replay. The slider seeks and holds; Replay plays from the start. With reduced motion the schedule stands whole
// and the slider still seeks, at once. `live` is whether the replay is playing: at the end a replay still shows
// what happened last, and a schedule at rest its summary.
export function scheduleAt(plot, t, live = false) {
  const answer = Number(plot.dataset.answer);
  const now = Math.max(0, Math.min(answer, t));
  for (const bar of plot.querySelectorAll("i[data-from]")) {
    const [from, to] = [Number(bar.dataset.from), Number(bar.dataset.to)];
    const shown = to > from ? Math.max(0, Math.min(1, (now - from) / (to - from))) : 1;
    bar.style.clipPath = shown >= 1 ? "" : `inset(0 ${(100 * (1 - shown)).toFixed(2)}% 0 0)`;
    if (bar.classList.contains("sg-failed")) bar.classList.toggle("is-failing", now < to);
  }
  for (const state of plot.querySelectorAll(".sg-state[data-at]"))
    state.classList.toggle("is-later", now < Number(state.dataset.at));
  // A row's run shows as far as it has gone: from its start once it starts, and its end once it ends.
  for (const period of plot.querySelectorAll(".sg-period[data-from]")) {
    const [from, to] = [Number(period.dataset.from), Number(period.dataset.to)];
    period.textContent = now >= to ? `${from}–${to}` : now >= from ? `${from}–` : "";
  }
  plot.classList.toggle("is-before-join", now < Number(plot.dataset.table));
  plot.classList.toggle("is-running", now < answer);
  plot.style.setProperty("--now", percent(now));
  const said = at(Math.round(now * 10) / 10);
  const cursor = plot.querySelector(".sg-cursor");
  if (cursor) cursor.textContent = said;
  // While the cursor's time shows, a tick it stands over hides, so no part of the tick's number shows beside it.
  const ticks = plot.querySelector(".sg-axis > div");
  if (ticks && cursor) {
    const width = ticks.clientWidth, chip = cursor.offsetWidth;
    for (const tick of ticks.querySelectorAll("span[data-t]"))
      tick.classList.toggle("is-under", now < answer
        && Math.abs(Number(tick.dataset.t) - now) / span * width < (chip + tick.offsetWidth) / 2 + 2);
  }
  const caption = plot.parentElement?.querySelector(".sg-caption");
  const lines = caption ? [...caption.querySelectorAll(".sg-event")] : [];
  const event = lines.filter(line => Number(line.dataset.at) <= now).at(-1);
  const resting = !live && now >= answer;
  if (caption) {
    caption.querySelector(".sg-summary").classList.toggle("is-shown", resting);
    for (const line of lines) line.classList.toggle("is-shown", !resting && line === event);
  }
  // What the slots hold at this time, where the plot says its runs.
  const runs = (plot.dataset.runs ?? "").split(" ").filter(Boolean).map(run => run.split("-").map(Number));
  const busy = plot.dataset.slots ? runningText(runningAt(runs, now), plot.dataset.slots) : "";
  const input = plot.querySelector(".sg-scrub input");
  if (input) {
    input.value = String(now);
    input.style.setProperty("--fill", `${100 * now / answer}%`);
    input.setAttribute("aria-valuetext", `${clockText(Math.round(now * 10) / 10, answer)}${busy ? `, ${busy}` : ""}${
      !resting && event ? `: ${event.textContent.replace(/^\s*t = [\d.]+\s*/, "").trim()}` : ""}`);
  }
  const readout = plot.querySelector(".sg-now");
  if (readout) readout.textContent = `${said} of ${answer} units`;
  const running = plot.querySelector(".sg-busy");
  if (running && busy) running.textContent = busy;
  return now;
}

// One frame of the replay's clock, `elapsed` milliseconds after the last: `run` is { t, hold, holds }, the time in
// units, what is left of a hold and the times that hold. The clock moves at most STEP_MS, so a page that stalls picks
// up where it was; at a time that holds it stops there and stands HOLD_MS. Returns the new { t, hold }.
export const STEP_MS = 100;
export function clockStep({ t, hold, holds }, elapsed) {
  const step = Math.max(0, Math.min(STEP_MS, elapsed));
  if (hold > 0) return { t, hold: hold - step };
  const next = t + step / UNIT_MS;
  const held = holds.find(at => t < at && at <= next);
  return held === undefined ? { t: next, hold: 0 } : { t: held, hold: HOLD_MS };
}

// A page out of view holds, as one off the screen does, and plays on when it is back.
export function mountSchedule(card) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const plots = [...card.querySelectorAll(".sg-plot")];
  const state = new Map(plots.map(plot => [plot, { t: Number(plot.dataset.answer), playing: false, hold: 0,
    holds: (plot.dataset.holds ?? "").split(" ").filter(Boolean).map(Number) }]));
  let frame = 0, last = 0, seen = false, away = null;
  const current = () => card.querySelector('[role="tabpanel"][aria-hidden="false"] .sg-plot');
  const show = plot => {
    const { t, playing } = state.get(plot);
    playState(plot.querySelector('[data-tw="play"]'), playing ? "pause" : t >= Number(plot.dataset.answer) ? "replay"
      : "play");
  };
  // A replay that stops shows the time it stopped at; at the end, the whole schedule and its summary.
  const stop = plot => {
    const run = state.get(plot);
    run.playing = false;
    cancelAnimationFrame(frame);
    scheduleAt(plot, run.t);
    show(plot);
  };
  const tick = now => {
    const plot = current();
    const run = plot && state.get(plot);
    if (!run?.playing) return;
    if (run.hold <= 0 && run.t >= Number(plot.dataset.answer)) return stop(plot);
    ({ t: run.t, hold: run.hold } = clockStep(run, now - last));
    last = now;
    run.t = scheduleAt(plot, run.t, true);
    frame = requestAnimationFrame(tick);
  };
  // From its start the replay holds on its first line before the clock moves.
  const play = (plot, from = state.get(plot).t) => {
    if (reduced) return;
    for (const other of plots) if (other !== plot) state.get(other).playing = false;
    const run = state.get(plot);
    run.t = scheduleAt(plot, from >= Number(plot.dataset.answer) ? 0 : from, true);
    run.hold = run.t === 0 ? HOLD_MS : 0;
    run.playing = true;
    cancelAnimationFrame(frame);
    last = performance.now();
    frame = requestAnimationFrame(tick);
    show(plot);
  };
  const press = event => {
    const plot = event.currentTarget.closest(".sg-plot");
    if (state.get(plot).playing) stop(plot);
    else play(plot);
  };
  // The time is read before the replay stops, since stopping draws the time it stopped at, the slider's with it.
  const seek = event => {
    const plot = event.currentTarget.closest(".sg-plot");
    const to = Number(event.currentTarget.value);
    stop(plot);
    state.get(plot).t = scheduleAt(plot, to);
    show(plot);
  };
  const turned = () => {
    const plot = current();
    if (!plot) return;
    if (document.hidden && state.get(plot).playing) {
      away = plot;
      stop(plot);
    } else if (!document.hidden && away === plot) {
      away = null;
      play(plot);
    }
  };
  for (const plot of plots) {
    plot.querySelector('[data-tw="play"]').addEventListener("click", press);
    plot.querySelector(".sg-scrub input").addEventListener("input", seek);
    if (!reduced) state.get(plot).t = scheduleAt(plot, 0);
    show(plot);
  }
  document.addEventListener("visibilitychange", turned);
  // On the screen the chosen schedule plays from where it stands; off it, it holds.
  const watch = new IntersectionObserver(([entry]) => {
    const plot = current();
    if (!plot) return;
    if (entry.isIntersecting && !seen) {
      seen = true;
      play(plot);
    } else if (!entry.isIntersecting && state.get(plot).playing) {
      stop(plot);
      seen = false;
    }
  }, { threshold: 0.4 });
  watch.observe(card);
  const chosen = panel => {
    for (const plot of plots) if (state.get(plot).playing) stop(plot);
    away = null;
    const plot = panel?.querySelector(".sg-plot");
    if (plot) play(plot, 0);
  };
  const release = mountComparison(card, chosen);
  return () => {
    cancelAnimationFrame(frame);
    for (const run of state.values()) run.playing = false;
    watch.disconnect();
    document.removeEventListener("visibilitychange", turned);
    for (const plot of plots) {
      plot.querySelector('[data-tw="play"]').removeEventListener("click", press);
      plot.querySelector(".sg-scrub input").removeEventListener("input", seek);
    }
    release();
  };
}

export function mountSwarmFigures(root) {
  const releases = [...root.querySelectorAll(".swarm-figure")]
    .map(card => card.dataset.swarm === "schedule" ? mountSchedule(card) : mountComparison(card));
  releases.push(drawOnce([...root.querySelectorAll(".sx-figure")]));
  return () => releases.forEach(release => release());
}
