import { mark as partMark } from "./marks.mjs";
import { emphasis } from "./predict.mjs";

// What a lesson says before and after its figure, without motion: the words it needs, defined once, and still
// pictures of the things the figure then sets moving. A section is a heading, a line beside it, a sentence or
// two and a figure. LEAD lists a lesson's sections by where they stand: `before` its figure, or `after` it.

const escape = (value) => String(value).replace(/[&<>"']/g,
  (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

const ROLE_ACTOR = { user: "you", assistant: "model", system: "runtime", tool: "tool" };
const chip = (role) => `<span class="player-chip actor-${ROLE_ACTOR[role]}">${role}</span>`;
// One message as a row: its role and a few words of its text. `size` says how long it is, where that matters.
const row = (role, text, size = "") => `<div class="sf-row">${chip(role)}<span>${escape(text)}</span>${
  size ? `<small>${escape(size)}</small>` : ""}</div>`;
// A row that is not a message: a short name in the chip's place, then the text.
const entry = (name, text, size = "") => `<div class="sf-row"><span class="sf-name">${escape(name)}</span><span>${
  escape(text)}</span>${size ? `<small>${escape(size)}</small>` : ""}</div>`;
const rows = (title, ...items) => `<div class="sf-list">${title ? `<h4>${escape(title)}</h4>` : ""}${items.join("")}</div>`;

// A part of the runtime as every figure draws it: its mark, its name and the colour of its class on the home map.
const FAMILY = { loop: "runs", context: "data", session: "data", memory: "data", client: "reach", tools: "reach",
  mcp: "reach", sandbox: "reach", hooks: "yours", interface: "yours", multi: "runs" };
export const part = (as, label) => `<span class="sf-part c-${FAMILY[as]}">${partMark(as, 16)}${escape(label)}</span>`;
// The part a lesson is about, as a link to its place on the home map, which then shows where it is.
const PART_NAME = { client: "Model Client", loop: "Loop", tools: "Tools", context: "Context", session: "Session",
  memory: "Memory", mcp: "MCP Client", hooks: "Hooks", sandbox: "Sandbox", interface: "Interface",
  multi: "Multi-Agent" };
export const partLink = (id) => `<a class="lesson-part" href="#/part/${id}" title="Show ${
  escape(PART_NAME[id])} on the map">${part(id, PART_NAME[id])}</a>`;
// Something outside the runtime: no mark, a sunken ground.
export const outside = (label) => `<span class="sf-part is-outside">${escape(label)}</span>`;
const arrow = (label = "", back = false) => `<span class="sf-arrow${back ? " is-back" : ""}">${
  label ? `<small>${escape(label)}</small>` : ""}<svg viewBox="0 0 64 10" preserveAspectRatio="none" aria-hidden="true">
  <path d="${back ? "M64 5H2M7 1 2 5l5 4" : "M0 5H62M57 1l5 4-5 4"}"/></svg></span>`;

// A request drawn to scale against the window it must fit. A segment is [name, units, tone]; tones are the
// actors' colours, as the films and the compaction figure use them, and a request that passes the window's end
// is marked. `window: false` leaves the window out, for a picture about what a request holds and not its limit.
const WINDOW = 20000;
function bar(label, segments, { note = "", scale = 0, window = true } = {}) {
  const total = segments.reduce((sum, [, units]) => sum + units, 0);
  scale = Math.max(window ? WINDOW : 0, total, scale);
  const over = window && total > WINDOW;
  return `<div class="sf-bar-row"><span class="sf-bar-label">${escape(label)}</span>
    <div class="sf-bar${over ? " is-over" : ""}${window ? "" : " is-open"}" style="--window:${WINDOW / scale * 100}%">
      ${segments.map(([name, units, tone]) => `<i class="sf-seg is-${tone}" style="width:${units / scale * 100}%"${
        name ? ` data-name="${escape(name)}"` : ""}></i>`).join("")}
    </div>${note ? `<span class="sf-bar-note${over ? " is-over" : ""}">${escape(note)}</span>` : ""}</div>`;
}
// What every request starts with, and a task's turns as the messages each adds: a question, then a tool call and
// its result when the model reads something, then the reply. A turn is [tool result, reply] in units; the short
// messages are drawn at the least width that still shows.
const FIXED = [["", 1000, "system"], ["", 2000, "system"]];
const SHORT = 200;
const TASK = [[2400, 300], [1500, 300], [0, 500], [3200, 300], [1200, 300], [2600, 400], [0, 400], [3900, 300]];
const turns = (count) => [...FIXED, ...TASK.slice(0, count).flatMap(([result, reply]) => [
  ["", SHORT, "user"], ...(result ? [["", SHORT, "assistant"], ["", result, "tool"]] : []), ["", reply, "assistant"]])];
// A request that asks one question of some documents: what every request starts with, then the question.
const ASKED = [["", 1000, "system"], ["", 1000, "system"], ["", 600, "user"]];
// A break in a bar, which sets one document apart from the next.
const APART = ["", 110, "gap"];
// Requests set one under another share one scale, so the window stands at the same place in every row and a
// request too large for it runs past its end. A row is the arguments of `bar`.
const bars = (...rows) => {
  const scale = Math.max(...rows.map(([, segments]) => segments.reduce((sum, [, units]) => sum + units, 0)));
  return rows.map(([label, segments, options = {}]) => bar(label, segments, { ...options, scale })).join("");
};
// One pass over a set of tasks: a cell for each task, in the tasks' order, filled by whether its run passed. Passes
// set one under another show which tasks pass every time and which change from pass to pass.
const pass = (label, failed, tasks = 20) => [label, Array.from({ length: tasks }, (_, task) =>
  [["", 100, failed.includes(task + 1) ? "fail" : "pass"], ["", 14, "gap"]]).flat().slice(0, -1),
  { window: false, note: `${tasks - failed.length} of ${tasks}` }];
// Folders and the files in them, one to a row, a step in for each level. A row is [depth, kind, name, tone].
const ICON = {
  folder: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
  file: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7ZM14 2v4a2 2 0 0 0 2 2h4",
};
// A row of a tree is [depth, kind, name, tone]. A file given `pick` in place of a tone is a choice: the reader opens
// it, and whatever beside the tree is marked with the same number shows. A row of kind "more" stands for what is
// not drawn.
const treeIcon = (kind) => `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON[kind]}"/></svg>`;
const tree = (title, ...items) => `<div class="sf-tree">${title ? `<h4>${escape(title)}</h4>` : ""}${
  items.map(([depth, kind, name, tone = ""]) => kind === "more"
    ? `<span class="is-more" style="--depth:${depth}">…</span>`
    : typeof tone === "object"
      ? `<label style="--depth:${depth}"><input type="radio" name="sf-pick" value="${tone.pick}"${
        tone.pick ? "" : " checked"} aria-label="${escape(tone.label)}">${treeIcon(kind)}${escape(name)}</label>`
      : `<span${tone ? ` class="is-${tone}"` : ""} style="--depth:${depth}">
    ${treeIcon(kind)}${escape(name)}</span>`).join("")}</div>`;
// Parts stood in rows and columns, so a picture of a few parts is a block and not a line. A part is
// [column, row, markup], with "on" after it for the part a picture is about and "idle" for one it does without;
// a link joins two parts that are neighbours in a row or a column, with a name for what
// goes `there` and, if something comes `back`, a name for that. `gap` is the room between columns, as wide as the
// longest name over it needs; a lone upright arrow carries its name on the `side` given, right unless said.
const CELL = { w: 148, h: 44, dy: 100 };
export function map(parts, links, { gap = 88 } = {}) {
  const dx = CELL.w + gap;
  const [cols, rows] = [Math.max(...parts.map(([c]) => c)), Math.max(...parts.map(([, r]) => r))];
  const lines = [], names = [];
  const head = (x, y, dx, dy) => `M${x - 5 * dx - 4 * dy} ${y - 5 * dy - 4 * dx}L${x} ${y}L${x - 5 * dx + 4 * dy} ${y - 5 * dy + 4 * dx}`;
  const name = (text, style) => text && names.push(`<small style="${style}">${escape(text)}</small>`);
  for (const { from: [c1, r1], to: [c2, r2], there = "", back, side = "right" } of links) {
    if (r1 === r2) {
      // Side by side: the arrow there above, the arrow back below, each name on its own arrow's outer side.
      const dir = Math.sign(c2 - c1), left = Math.min(c1, c2) * dx + CELL.w + 6, right = Math.max(c1, c2) * dx - 6;
      const [a, b] = dir > 0 ? [left, right] : [right, left], y = r1 * CELL.dy + (back === undefined ? 22 : 14);
      lines.push(`M${a} ${y}H${b}${head(b, y, dir, 0)}`);
      name(there, `left:${(left + right) / 2}px;top:${y - 6}px;transform:translate(-50%,-100%)`);
      if (back !== undefined) {
        lines.push(`M${b} ${y + 16}H${a}${head(a, y + 16, -dir, 0)}`);
        name(back, `left:${(left + right) / 2}px;top:${y + 22}px;transform:translateX(-50%)`);
      }
    } else {
      // One above the other: the arrow there on the left, the arrow back on the right, names outside them.
      const dir = Math.sign(r2 - r1), top = Math.min(r1, r2) * CELL.dy + CELL.h + 6, bottom = Math.max(r1, r2) * CELL.dy - 6;
      const [a, b] = dir > 0 ? [top, bottom] : [bottom, top], x = c1 * dx + CELL.w / 2 - (back === undefined ? 0 : 10);
      const [leftOf, rightOf] = [`left:${x - 10}px;top:${(top + bottom) / 2}px;transform:translate(-100%,-50%)`,
        `left:${x + (back === undefined ? 10 : 30)}px;top:${(top + bottom) / 2}px;transform:translateY(-50%)`];
      lines.push(`M${x} ${a}V${b}${head(x, b, 0, dir)}`);
      name(there, back === undefined && side === "right" ? rightOf : leftOf);
      if (back !== undefined) {
        lines.push(`M${x + 20} ${b}V${a}${head(x + 20, a, 0, -dir)}`);
        name(back, rightOf);
      }
    }
  }
  const [width, height] = [cols * dx + CELL.w, rows * CELL.dy + CELL.h];
  return `<div class="sf-map" style="width:${width}px;height:${height}px">
    <svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true"><path d="${lines.join("")}"/></svg>
    ${parts.map(([c, r, body, state]) => `<span class="sf-spot${state ? ` is-${state}` : ""}" style="left:${c * dx}px;top:${
      r * CELL.dy}px">${body}</span>`).join("")}
    ${names.join("")}</div>`;
}
// Streaming, as a picture that keeps moving: the model sends one small piece after another, the Model Client
// joins them as they arrive, and the Loop gets the reply whole. The pieces are the reply of lesson 02.
const PIECES = ["Hel", "lo", ",", " Ada", "."];
// An arrow between two parts of a picture that keeps moving, and what rides it. It points left, or right for
// `there`. What rides it comes out from under the part it leaves and goes in under the part it reaches.
const lane = (body = "", there = false) => `<span class="sf-lane${there ? " is-there" : ""}">${body}<svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
  <path d="M100 5H1"/></svg><svg class="sf-lane-head" viewBox="0 0 8 10" aria-hidden="true"><path d="M7 1 2 5l5 4"/></svg></span>`;
// Two parts and a round trip that keeps playing: one thing rides the upper arrow there, then another rides the
// lower arrow back. Each is named on itself, so the arrows carry no word.
const roundTrip = (left, right, there, back) => `<div class="sf-trip">${left}
  ${lane(`<span class="sf-box sf-there">${escape(there)}</span>`, true)}
  ${lane(`<span class="sf-box sf-back">${escape(back)}</span>`)}${right}</div>`;
const streaming = () => `<div class="sf-stream">
  ${part("loop", "Loop")}
  ${lane()}
  ${part("client", "Model Client")}
  ${lane(PIECES.map((piece, i) => `<code class="sf-box sf-piece" style="--i:${i}">${escape(piece)}</code>`).join(""))}
  ${outside("Model")}
  <code class="sf-box sf-joined">${PIECES.map((piece, i) => `<i class="sf-seg-${i}">${escape(piece)}</i>`).join("")}</code>
</div>`;
// The four parts a run of the loop passes between stand as a block: the Loop and Tools above, the Model Client
// and the model below. Every picture of the four uses these places.
const FOUR = [[0, 0, part("loop", "Loop")], [1, 0, part("tools", "Tools")], [0, 1, part("client", "Model Client")],
  [1, 1, outside("Model")]];
// Two or more small pictures side by side, each under a short name, for things to set against each other.
export const sides = (...items) => `<div class="sf-sides">${items.map(([title, body]) =>
  `<div class="sf-side"><h4>${escape(title)}</h4>${body}</div>`).join("")}</div>`;
// A file as text: its name, then its lines. A line is a string, or [text, tone] to mark it.
const doc = (name, ...lines) => `<div class="sf-doc"><h4>${escape(name)}</h4>${lines.map((line) =>
  typeof line === "string" ? `<span>${escape(line)}</span>`
    : `<span class="is-${line[1]}">${escape(line[0])}</span>`).join("")}</div>`;
// The three skills of the lesson: a name, the one line a request lists, the first of its instructions, and how
// many more lines the file has.
const SKILL_FILES = [
  ["calendar", "Manage calendar events.", ["Search for the event before you change it.",
    "Cancel one event; never a whole series."], 58],
  ["expenses", "File an expense report.", ["Ask for the receipt before you file.", "File one report for each trip."], 43],
  ["travel", "Book and change trips.", ["Check the calendar before you book.", "Ask before you cancel a booking."], 78],
];
// Four parts in a row, and one stream at a time between them: nothing else is drawn, no line and no arrow, until
// a stream draws its own. It starts where it leaves its first part, which stays as it is. Each part it then meets
// it reaches with an arrow's head, runs along that part's own border, over it and under it at once, and goes on
// from its far side. `out` is the parts one stream passes, first to last, and `back` the parts the stream
// after it passes; `there` and `back` name the two in a few plain words. A part in `idle` has no hand in either.
const FLOW = { x: { loop: 8, tools: 252, mcp: 496, server: 740 }, top: 40, corner: 5,  // a part's corner, 6px, less the pixel the line is in from it
  // How far down a part's side a stream meets it: halfway, so it parts evenly over the part and under it.
  at: { out: 22, back: 22 }, names: { loop: "Loop", tools: "Tools", mcp: "MCP Client" } };
const flowRing = (id, dir, upper, y) => {
  // The line lies on the border itself: one pixel in from the part's box, with the border's own corners.
  const [left, right, r] = [FLOW.x[id] + 1, FLOW.x[id] + 147, FLOW.corner];
  const [enter, leave] = dir > 0 ? [left, right] : [right, left], [edge, turn] = upper ? [FLOW.top + 1, 1] : [FLOW.top + 43, -1];
  return `L${enter} ${y}V${edge + turn * r}Q${enter} ${edge} ${enter + dir * r} ${edge}H${leave - dir * r}Q${leave} ${edge} ${leave} ${edge + turn * r}V${y}`;
};
const flowWay = (ids) => Math.sign(FLOW.x[ids[1]] - FLOW.x[ids[0]]);
const flowRoute = (ids, which, upper) => {
  const [dir, y] = [flowWay(ids), FLOW.top + FLOW.at[which]];
  // The part a stream leaves is not marked: the stream begins at the side it leaves by, and runs along the border
  // of each part after it.
  return `M${FLOW.x[ids[0]] + (dir > 0 ? 147 : 1)} ${y}${ids.slice(1).map((id) => flowRing(id, dir, upper, y)).join("")}`;
};
// An arrow's head, its point at `x` and facing `dir`.
const flowHead = (x, y, dir) => `M${x - dir * 7} ${y - 4.5}L${x} ${y}L${x - dir * 7} ${y + 4.5}`;
// The heads of the arrows a stream flows along: one where it meets each part after its first.
const flowTips = (ids, which) => ids.slice(1).map((id) =>
  flowHead(FLOW.x[id] + (flowWay(ids) > 0 ? -3 : 151), FLOW.top + FLOW.at[which], flowWay(ids))).join("");
// One stream, drawn twice, over the parts and under them. It is a thin line of the accent inside two soft halos,
// each a blurred copy of the line, so the light falls away evenly from it. It is uncovered from its first part to
// its last behind a head of light with a fading tail: the head is three strokes that end at one point, each
// shorter and paler than the one under it. What uncovers it is blurred too, so its end fades in and is never a
// cut across the glow. Nothing along the line repeats.
const flowStream = (ids, which) => {
  const [key, routes, area] = [`sf-flow-${which}-${ids.join("-")}`, [true, false].map((upper) => flowRoute(ids, which, upper)),
    'filterUnits="userSpaceOnUse" x="-24" y="-24" width="944" height="170"'];
  const each = (name, more = "") => routes.map((d) => `<path class="${name}"${more} d="${d}"/>`).join("");
  // The heads of its arrows glow with the line that reaches them.
  const tips = `<path class="is-tip" d="${flowTips(ids, which)}"/>`;
  return `<filter id="${key}-soft" ${area}><feGaussianBlur stdDeviation="1.6"/></filter>
    <filter id="${key}-wide" ${area}><feGaussianBlur stdDeviation="5"/></filter>
    <filter id="${key}-edge" ${area}><feGaussianBlur stdDeviation="4"/></filter>
    <mask id="${key}" maskUnits="userSpaceOnUse" x="-24" y="-24" width="944" height="170"><g filter="url(#${key}-edge)">${
      each(`is-reveal is-${which}`, ' pathLength="100"')}</g></mask>
    <g class="sf-run is-${which}" mask="url(#${key})">
      <g class="is-halo" filter="url(#${key}-wide)">${each("is-line")}${tips}</g>
      <g class="is-aura" filter="url(#${key}-soft)">${each("is-line")}${tips}</g>
      ${each("is-stream")}${tips}
      <g class="is-head is-${which}" filter="url(#${key}-soft)">${[14, 8, 3].map((length, layer) =>
        each(`is-light is-layer-${layer}`, ` pathLength="100" style="--length:${length}"`)).join("")}</g>
    </g>`;
};
// What Tools holds stands under it, a tool a line. One in `fresh` is put there by the stream that ends in Tools:
// it comes in as that stream arrives.
const flowTools = (held, fresh = []) => `<span class="sf-flow-tools" style="left:${FLOW.x.tools}px;top:${FLOW.top + 52}px">${
  [...held, ...fresh].map((name, n) => `<span class="player-chip actor-tool${n < held.length ? "" : " is-new"}"${
    n < held.length ? "" : ` style="--i:${n - held.length}"`}>${escape(name)}</span>`).join("")}</span>`;
const flowline = (out, back, there, returned, { idle = [], held = [], fresh = [] } = {}) => {
  const { x, top } = FLOW, ids = Object.keys(x), [width, height] = [896, top + 132];
  // A stream's name comes up over the middle of its way as the stream sets off, and goes when it does.
  const over = (way) => (x[way[0]] + x[way.at(-1)] + 148) / 2;
  return `<div class="sf-flowline" style="width:${width}px;height:${height}px">
    <svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true">
      ${flowStream(out, "out")}${flowStream(back, "back")}</svg>
    ${ids.map((id) => `<span class="sf-spot${idle.includes(id) ? " is-idle" : ""}" style="left:${x[id]}px;top:${top}px">${
      id === "server" ? outside("MCP Server") : part(id, FLOW.names[id])}</span>`).join("")}
    ${flowTools(held, fresh)}
    <small class="is-out" style="left:${over(out)}px;top:${top - 16}px">${escape(there)}</small>
    <small class="is-back" style="left:${over(back)}px;top:${top - 16}px">${escape(returned)}</small>
  </div>`;
};
// One picture in several forms, of which the reader shows one: a choice for each over the picture, and the forms
// laid on one another so that choosing moves nothing.
const forms = (...items) => `<div class="sf-switch"><div class="sf-forms" role="radiogroup" aria-label="Which the picture shows">${
  items.map(([name], pick) => `<label><input type="radio" name="sf-form" value="${pick}"${pick ? "" : " checked"}>${escape(name)}</label>`).join("")}</div>
  <div class="sf-stack">${items.map(([, body], pick) => `<div data-pick="${pick}">${body}</div>`).join("")}</div></div>`;
// What a part holds, drawn inside that part: its mark and name over the things, on the part's own ground. A
// reader has met the part by its colour, so its contents wear it too.
const held = (as, label, body) =>
  `<div class="sf-held c-${FAMILY[as]}"><h4>${partMark(as, 14)}${escape(label)}</h4>${body}</div>`;
// A tool as a request offers it: where it comes from, then its name, what it is for and its parameters, each in
// the colour the Tools lesson gives it.
const toolCard = (from, name, does, takes) => `<div class="sf-tool"><small>${escape(from)}</small><div class="sf-card">
  <code class="tw-part is-name">${escape(name)}</code><p class="tw-part is-does">${escape(does)}</p>
  <code class="tw-part is-takes">${takes.map((one) => `<span>${escape(one)}</span>`).join("")}</code></div></div>`;
// A table that sets two or more things side by side: the first row names them.
const table = (head, ...body) => `<table class="sf-table"><thead><tr>${head.map((cell) =>
  `<th>${escape(cell)}</th>`).join("")}</tr></thead><tbody>${body.map(([name, ...cells]) =>
  `<tr><th>${escape(name)}</th>${cells.map((cell) => `<td>${escape(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
const mark = (role, text, tone) => `<div class="sf-row is-${tone}">${chip(role)}<span>${escape(text)}</span></div>`;

const legend = (...keys) => `<div class="sf-legend">${keys.map(([tone, name]) =>
  `<span><i class="sf-seg is-${tone}"></i>${escape(name)}</span>`).join("")}</div>`;

// Groups of requests on one scale, each under a short name, with no window: a picture of what each conversation
// sends, set against another way of doing the same task. A group is { label, rows }, a row [label, segments, note].
export const requestBars = (groups, keys = []) => {
  const size = (segments) => segments.reduce((sum, [, units]) => sum + units, 0);
  const scale = Math.max(...groups.flatMap(({ rows: lines }) => lines.map(([, segments]) => size(segments))));
  return `<div class="sf-groups">${groups.map(({ label, rows: lines }) => `<div class="sf-group"><h4>${escape(label)}</h4>${
    lines.map(([name, segments, note]) => bar(name, segments, { note, scale, window: false })).join("")}</div>`).join("")}</div>${
    keys.length ? legend(...keys) : ""}`;
};

const LEAD = {
  // The first lesson's page is the workbench itself, so its one still section stands above it: the two parts the
  // rest of the book builds on.
  request: {
    before: [
      {
        title: "Model Client",
        sub: "The part that talks to the model",
        // The sentence hands the reader the workbench under the picture.
        text: "Try it below: compose a **request**, send it, and read the **response**.",
        figureFirst: true,
        figure: roundTrip(part("client", "Model Client"), outside("Model"), "request", "response"),
      },
    ],
  },
  // Streaming changes what passes between the parts of lesson 04, so it is drawn on the same row of parts.
  stream: {
    before: [
      {
        // The lesson's own title and line say what this is; the section is its picture alone.
        bare: "Streaming: the parts the pieces pass",
        text: "Try it below: send the same request with **stream** on and off.",
        figureFirst: true,
        figure: streaming(),
      },
    ],
  },
  // The Loop is the part most later figures stand around, so the lesson that builds it draws it once, between
  // the two parts it talks to.
  loop: {
    before: [
      {
        title: "Loop",
        sub: "The part that runs the calls and asks again",
        figureFirst: true,
        figure: map(FOUR, [{ from: [0, 0], to: [1, 0], there: "tool call", back: "result" },
          { from: [0, 0], to: [0, 1], there: "request", back: "response" },
          { from: [0, 1], to: [1, 1], back: "" }]),
      },
    ],
  },
  // The figure of Sessions shows a line's name only while something is on it. Before it plays, the same parts
  // stand still with every line named, under the two words the lesson is about.
  sessions: {
    before: [
      {
        title: "Context and Session",
        sub: "Where a conversation is while the app is open, and after it closes",
        text: "**Context** holds the messages of a run while the app is open. **Session** stores them, so they are still there after it closes.",
        figure: map([[0, 0, part("tools", "Tools")], [1, 0, part("loop", "Loop")], [2, 0, part("context", "Context")],
          [0, 1, outside("File System")], [2, 1, part("session", "Session")]],
        [{ from: [1, 0], to: [0, 0], there: "call", back: "result" },
          { from: [1, 0], to: [2, 0], there: "update", back: "use" },
          { from: [0, 0], to: [0, 1], there: "write" },
          { from: [2, 0], to: [2, 1], there: "save", back: "load" }]),
      },
    ],
  },
  branches: {
    before: [
      {
        title: "Fork and rewind",
        sub: "Two things one list of messages cannot do",
        text: "A **rewind** goes back along the list. A **fork** splits it.",
        figure: `<div class="sf-columns is-two">
          ${rows("One list", row("user", "Write a toast"), row("assistant", "First draft"), row("user", "More formal"),
            row("assistant", "Formal draft"))}
          ${rows("What it cannot do", entry("go back", "Ask again from the first draft."),
            entry("split", "Try a shorter one and keep the formal one."))}
        </div>`,
      },
    ],
    after: [
      {
        title: "What each session sends next",
        sub: "The messages on its own line, and no other session’s",
        figure: `<div class="sf-columns">
          ${rows("Session 1, after the fork", row("user", "Write a toast"), row("assistant", "First draft"),
            row("user", "More formal"), row("assistant", "Formal draft"))}
          ${rows("Session 2, forked at the first draft", row("user", "Write a toast"), row("assistant", "First draft"),
            row("user", "Shorter"), row("assistant", "Short draft"))}
          ${rows("Session 1, after the rewind", row("user", "Write a toast"), row("assistant", "First draft"))}
        </div>`,
      },
    ],
  },
  retrieval: {
    before: [
      {
        title: "Unrelated text",
        sub: "Why not send every document with the question",
        text: "A question needs a few lines of your documents. The rest **costs tokens**, can **mislead the answer**, and is often too much for the context window.",
        figure: `${bars(
          ["Every document sent", [...ASKED, APART, ["handbook.md", 3400, "unrelated"], ["", 500, "needed"],
            ["", 1500, "unrelated"], APART, ["expenses.md", 4600, "unrelated"], APART, ["travel.md", 3800, "unrelated"]],
            { window: false }],
          ["Search first, then send", [...ASKED, APART, ["", 500, "needed"]], { window: false }])}
          ${legend(["system", "system prompt, tool definitions"], ["user", "the question"],
            ["needed", "text the question needs"], ["unrelated", "unrelated text"])}`,
      },
      {
        title: "Memory",
        sub: "Text the runtime keeps outside a conversation",
        text: "Each document is cut into **passages** and saved in **Memory**. The model **searches** them with a tool.",
      },
    ],
    after: [
      {
        title: "BM25 or embeddings",
        sub: "Two ways to score a passage",
        text: "This runtime scores with **BM25**. Many systems use **embeddings**, or both.",
        figure: table(["", "BM25", "Embedding search"],
          ["Compares", "the words of the question and the passage", "their meaning, as two vectors"],
          ["“paid leave” finds", "passages that contain those words", "those, and ones that say it another way"],
          ["“holidays” finds", "nothing here: no passage has the word", "the passage about paid leave"]),
      },
    ],
  },
  memory: {
    before: [
      {
        title: "Memory",
        sub: "What outlives a conversation",
        text: "**Memory** is a short list of facts the runtime keeps **outside every conversation**.",
        figure: table(["", "Session", "Memory"],
          ["Holds", "every message of one conversation", "a few facts someone chose to keep"],
          ["Lasts", "as long as that conversation", "until a fact is removed"],
          ["Enters Context", "message by message", "listed after the system prompt, when a conversation starts"]),
      },
    ],
    after: [
      {
        title: "Memory has a cost",
        sub: "Why it stays short",
        text: "Every saved fact is sent with **every request**, and one that stops being true has to be **removed**.",
      },
    ],
  },
  revisions: {
    before: [
      {
        title: "Facts go stale",
        sub: "Why a saved fact needs a way out",
        text: "A model that still finds an old fact will **follow it**.",
        figure: `<div class="sf-compare">
          ${held("memory", "Memory", rows("Saved last month", entry("language", "Use Python examples.")))}
          ${arrow("still found")}
          ${rows("Today", row("user", "From now on, show Rust."), mark("assistant", "Here is a Python example…", "bad"))}
        </div>`,
      },
      {
        title: "Memory, searched",
        sub: "The same Memory, reached another way",
        text: "Here Memory is **searched**, not listed. Each fact is saved under a **key**, and a save may carry a time after which it no longer counts.",
        figure: held("memory", "Memory", rows("", entry("language", "Use Python examples."),
          entry("deadline", "The report is due Friday."))),
      },
    ],
  },
  skills: {
    before: [
      {
        title: "Skill",
        sub: "A folder with one file of instructions",
        text: "The file opens with the skill’s **name** and **one line** on what it is for. Open each file to see.",
        figure: `<div class="sf-compare has-tree">
          ${tree("Skills", [0, "folder", "skills"], ...SKILL_FILES.flatMap(([name], pick) => [[1, "folder", name],
            [2, "file", "SKILL.md", { pick, label: `Open ${name}/SKILL.md` }]]), [1, "more"])}
          <div class="sf-stack">${SKILL_FILES.map(([name, does, lines, more], pick) => `<div data-pick="${pick}">${
            doc(`${name}/SKILL.md`, [`name: ${name}`, "listed"], [`description: ${does}`, "listed"], "",
              ...lines.map((line) => [line, "body"]), [`… ${more} more lines`, "more"])}</div>`).join("")}</div>
          ${arrow("listed as")}
          <div class="sf-list sf-request"><h4>In every request</h4>
            <div class="sf-group">${row("system", "…")}${SKILL_FILES.map(([name, does], pick) =>
              `<div class="sf-row is-listed" data-pick="${pick}"><span class="sf-name">${escape(name)}</span><span>${
                escape(does)}</span></div>`).join("")}</div>
            ${row("user", "…")}
          </div>
        </div>
        ${legend(["listed", "listed in every request"], ["body", "read only when the model asks"])}`,
      },
    ],
  },
  discovery: {
    before: [
      {
        title: "Every tool has a definition",
        sub: "What a hundred tools cost a request",
        text: "A request carries the **definition** of every tool it offers.",
        figure: `${bars(["100 tools offered", [["", 1000, "system"], ["", 15000, "tools"], ["", 1200, "messages"]]],
          ["1 tool offered", [["", 1000, "system"], ["", 300, "tools"], ["", 1200, "messages"]]],
          ["After a search, 4", [["", 1000, "system"], ["", 750, "tools"], ["", 1500, "messages"]]])}
          ${legend(["system", "system prompt"], ["tools", "tool definitions"], ["messages", "messages"],
            ["window", "context window"])}`,
      },
      {
        title: "A tool that finds tools",
        sub: "Search by name and description",
        text: "One **search tool** stands in for the rest. What it finds is offered **from the next request on**.",
        figure: `<div class="sf-compare">
          ${held("tools", "Tools", doc("A tool’s definition", ["name: calendar_cancel", "listed"],
            ["description: Cancel a calendar event.", "listed"], ["schema: { event_id: string, notify: boolean }", "body"]))}
          ${arrow("a search returns")}
          ${rows("In the search result", entry("found", "calendar_cancel · Cancel a calendar event."))}
        </div>
        ${legend(["listed", "read by a search"], ["body", "sent only once the tool is offered"])}`,
      },
    ],
    after: [
      {
        title: "Finding is not permission",
        sub: "A search adds nothing a rule removed",
        text: "If a hook removed a tool from the request, finding it **does not bring it back**.",
      },
    ],
  },
  mcp: {
    before: [
      {
        // The lesson's title and the line beside it have already named MCP, so the section has no heading.
        bare: "Two things the MCP Client does. Discover: it asks the server for its tools, and what the server offers comes back through it into Tools. Call: a tool call goes from the Loop through Tools and the MCP Client to the server, and its result comes back the same way",
        wordsFirst: true,
        text: "**MCP** is a protocol by which any program, an **MCP server**, offers its tools to any agent. The **MCP Client** lists them, adds them to Tools and passes each call on.",
        // The same four parts in two forms. In each, one stream at a time: out to the server, along the border
        // of every part it meets, then back. In Discover what comes back is put in Tools, beside the tool it
        // already holds; in Call Tools holds all three. The reader chooses the form.
        figure: forms(["Discover", flowline(["mcp", "server"], ["server", "mcp", "tools"], "asks for its tools",
          "the tools it offers", { idle: ["loop"], held: ["read_file"], fresh: ["echo", "write_file"] })],
          ["Call", flowline(["loop", "tools", "mcp", "server"], ["server", "mcp", "tools", "loop"], "a tool call",
            "its result", { held: ["read_file", "echo", "write_file"] })]),
      },
      {
        title: "What the model sees",
        sub: "The same three things as for any tool",
        text: "To the model, a server’s tool **looks like any other**. Nothing in a request marks where a tool comes from.",
        figure: held("tools", "Tools", `<div class="sf-tools">${[
          ["Local", "read_file", "Read the text of a local file.", ["path: string"]],
          ["From the MCP server", "mcp__example__echo", "Repeat the text it is given.", ["text: string"]],
          ["From the MCP server", "mcp__example__write_file", "Write text to a file on the server.",
            ["path: string", "text: string"]],
        ].map(([from, name, does, takes]) => toolCard(from, name, does, takes)).join("")}</div>`),
      },
    ],
  },
  safety: {
    before: [
      {
        title: "A tool that runs commands",
        sub: "Why this one tool needs controls",
        text: "A tool that runs shell commands can do **anything your account can**.",
        figure: rows("What one command can reach", entry("read", "~/.ssh/id_ed25519, your private key"),
          entry("write", "~/.ssh/config, outside the project"), entry("network", "any address, with what it just read")),
      },
      {
        title: "Approval",
        sub: "A question before a call runs",
        text: "**Approval** puts a call to the user before it runs, unless the call was already allowed.",
      },
    ],
  },
  capabilities: {
    before: [
      {
        title: "Permissions",
        sub: "What this run may do, set by the application",
        text: "A call is checked against the run’s **permissions** before anyone is asked. Nothing the model reads can change them.",
        figure: table(["", "Approval", "Permissions"],
          ["Decided by", "the user", "a rule the application set"],
          ["Decided", "call by call, as each arrives", "once, for the whole run"]),
      },
    ],
  },
  sandbox: {
    before: [
      {
        title: "Sandbox",
        sub: "A boundary around the running command",
        text: "Both gates read the call. A **sandbox** is a boundary the operating system puts around the command while it runs.",
      },
    ],
    after: [
      {
        title: "Four things that can stop a call",
        sub: "A hook, approval, permissions and the sandbox",
        text: "They differ in **who decides** and **what they look at**, so one does not replace another.",
        figure: table(["", "Decided by", "When", "Looks at"],
          ["Hook", "your code", "before and after a call", "the call and its result"],
          ["Permissions", "the application's rule", "before a call starts", "the call's arguments and the user"],
          ["Approval", "the user", "before a call starts", "the call as text"],
          ["Sandbox", "the operating system", "while the command runs", "what the process touches and takes"]),
      },
    ],
  },
  // The audit is what a run did, noted by the runtime as it happened. The conversation holds what was said; the
  // audit holds none of that text, and nothing sends it to the model or saves it with the session.
  audit: {
    before: [
      {
        title: "Audit",
        sub: "What a run did, noted as it happens",
        text: "As a run goes, the runtime notes **what it did**: each request it sent, and how each tool call ended. These notes are the run’s **audit**.",
        figure: table(["", "Conversation", "Audit"],
          ["Holds", "what the user, the model and the tools said", "what the runtime did, with none of that text"],
          ["Read by", "the model, in every request", "whoever started the run, after it"],
          ["Kept in", "the Session", "the run, until it ends"]),
      },
    ],
    after: [
      {
        title: "What goes into the audit",
        sub: "Loop notes every tool call; each part you add notes its own",
        text: "A line says **that** something happened and how it ended, never what a request or a result said.",
        figure: table(["When", "The audit notes"],
          ["A tool call ends", "whether it ran, and whether it failed"],
          ["A rule decides about a call", "allowed or refused, and for which user"],
          ["A request is sent", "which model, how large, what it cost"]),
      },
    ],
  },
  // Time and cost are read from what each run already keeps, and both can get worse while the pass rate holds.
  metrics: {
    before: [
      {
        title: "What a run takes",
        sub: "Time and tokens, beside how many passed",
        text: "Counting passes says how often the agent is right. It does not say **how long** a run takes or **what a pass costs**, and both can get worse while the passes hold.",
        figure: table(["", "Asks", "Read from"],
          ["Passes", "how many runs passed their check", "how each run ended"],
          ["Time", "how long a run usually takes, and at worst", "the clock, from a run’s start to its end"],
          ["Cost", "what one pass costs", "the tokens each response reports"]),
      },
    ],
  },
  // A run the caller does not wait for: started with an id, followed by its numbered events, stopped by a mark.
  background: {
    before: [
      {
        title: "A run that outlives its caller",
        sub: "Started with an id, followed by its events",
        text: "So far the application **waits** for a run to end. A **background run** is answered at once with an **id**, and goes on whether or not anyone is listening.",
        figure: table(["", "Waiting for a run", "A background run"],
          ["The application gets back", "the answer, when the run ends", "an id, at once"],
          ["If the application leaves", "the run is lost", "the run goes on"],
          ["To follow the run", "stay connected", "ask for the events after the last one seen"]),
      },
    ],
    after: [
      {
        title: "What has to be kept",
        sub: "The run’s state, outside any one connection",
        text: "Everything a later request needs is **saved as it happens**, under the run’s id. No connection holds any of it.",
        figure: table(["Kept", "So that"],
          ["The run’s id and how it stands", "a later request finds the run and learns whether it still goes on"],
          ["Every event, numbered", "a reader asks for the events after the last it saw"],
          ["A mark to stop", "the run meets it before its next step"]),
      },
    ],
  },
  // An evaluation stands outside the runtime, at its interface: it gives a task to fresh runs and counts the
  // runs whose outcome passes the task's check.
  eval: {
    before: [
      {
        title: "An evaluation runs from outside",
        sub: "One task, run in fresh sessions and checked",
        text: "An **evaluation** gives one task to several fresh runs of the agent, checks each outcome and counts the passes.",
        figure: map([[0, 0, outside("Task")], [1, 0, part("interface", "Interface")], [2, 0, outside("Report")],
          [1, 1, part("session", "Fresh Session ×4")]],
        [{ from: [0, 0], to: [1, 0], there: "prompt, check" }, { from: [1, 0], to: [1, 1], there: "run", back: "outcome" },
          { from: [1, 0], to: [2, 0], there: "passes" }], { gap: 104 }),
      },
    ],
    // Which tasks to give it, and how far a count over them can be trusted: a task one reply answers passes
    // whatever the runtime does, and one pass over twenty tasks moves by two or three with nothing changed.
    after: [
      {
        title: "A task worth running",
        sub: "A worse agent should fail it",
        text: "The sum above shows how a run is scored, and would pass **with the tools and the context broken**. A task tells you something only if a worse agent would fail it.",
        figure: table(["", "The sum above", "Fix a failing test"],
          ["Needs", "one reply", "files read, an edit, a test run, several requests"],
          ["Checked by", "the text of the answer", "the tests, run in the workspace"],
          ["Fails when", "the model cannot add", "a tool, the loop or the context breaks"]),
      },
      {
        title: "How many runs",
        sub: "A small difference can be chance",
        text: "An agent does not pass the same tasks every time. Over 20 tasks, two or three more failures can be chance, so **run each task several times** before comparing versions.",
        figure: bars(pass("20 tasks, each run once", [4, 11, 17]), pass("The same agent, run again", [2, 4, 9, 13, 19]),
          pass("And once more", [4, 15])) + legend(["pass", "passed"], ["fail", "failed"]),
      },
    ],
  },
  // The budget Outcomes checks belongs to one run in one process. A ledger in a file holds an allowance that a
  // run, its children and its summaries draw on together.
  budget: {
    before: [
      {
        title: "One run’s budget",
        sub: "The check from the Outcomes lesson",
        text: "Before each request, a run adds what it has **spent**, the next request and room for the answer. Only **that run** is counted.",
      },
      {
        title: "One allowance for many runs",
        sub: "A ledger that no process holds",
        text: "A **ledger** in a file holds one allowance for a run, its children and its summaries. Each request is **reserved** there before it is sent.",
        figure: table(["", "The ledger records", "So that"],
          ["Before a request", "its estimated input and output cap", "two runs cannot spend the same tokens"],
          ["After the response", "the usage it reports", "what it did not use is free again"],
          ["No usage comes back", "that its cost is unknown", "nothing new starts until it is settled"]),
      },
    ],
  },
  // A run's audit and request records stay in its process. A span is saved first, under the span it runs in, so
  // a child in another process, or a worker after a crash, still finds where its work belongs.
  tracing: {
    before: [
      {
        title: "Records in one process",
        sub: "What a run keeps about itself",
        text: "A run’s audit and request records describe **one process**. A child in another process, or a worker after a crash, has **no memory** of its caller.",
      },
      {
        title: "Span",
        sub: "One record for each piece of work",
        text: "A **span** names its trace, the span it runs **under** and how it ended. It is saved **before** its work starts, so a crash leaves it open, not missing.",
        figure: table(["Span", "Runs under", "Ended"], ["parent.run", "—", "ok"],
          ["activation 1", "parent.run", "interrupted"], ["attempt 1", "activation 1", "error"],
          ["attempt 2", "activation 1", "reply"]),
      },
    ],
  },
  // A tool result stays in the conversation, so what a coding agent reads and writes is sent again with every
  // later request: four ways to fix one line of a 400-line file, on one scale.
  workspace: {
    before: [
      {
        title: "A file in every request",
        sub: "What reading or writing a whole file costs",
        text: "A tool result stays in the conversation, so it goes with **every later request**. A whole file read once is sent again on each turn.",
        figure: `${bars(["Read the whole file", [["", 1000, "system"], ["", 200, "user"], ["", 9000, "tool"]],
          { window: false, note: "10,200 tokens" }],
          ["Search, then read 2 lines", [["", 1000, "system"], ["", 200, "user"], ["", 150, "tool"]],
            { window: false, note: "1,350 tokens" }],
          ["Then write the file back", [["", 1000, "system"], ["", 200, "user"], ["", 150, "tool"],
            ["", 9000, "assistant"]], { window: false, note: "10,350 tokens" }],
          ["Or replace one line", [["", 1000, "system"], ["", 200, "user"], ["", 150, "tool"],
            ["", 120, "assistant"]], { window: false, note: "1,470 tokens" }])}
          ${legend(["system", "system prompt, tool definitions"], ["user", "user"], ["tool", "tool result"],
            ["assistant", "the model’s tool call"])}`,
      },
      {
        title: "Edit by exact text",
        sub: "The model names what to replace",
        text: "**edit_file** takes the text to replace and the new text. The old text must occur **exactly once**, or nothing changes.",
        figure: toolCard("Tools", "edit_file", "Replace text that occurs exactly once in a file.",
          ["path", "old_text", "new_text"]),
      },
    ],
    after: [
      {
        title: "Paths stay in the workspace",
        sub: "What the file tools refuse",
        text: "A path that leaves the workspace, through **..**, an absolute path or a link, is **refused**. So is a write to .git.",
      },
    ],
  },
  // A failing test says what went wrong; each run's output then goes with every later request, so a quiet test
  // command keeps the loop affordable.
  testloop: {
    before: [
      {
        title: "A test says what went wrong",
        sub: "A failure is the next instruction",
        text: "After a change, a coding agent runs the **tests**. A failing test names the check and **what it expected**.",
        figure: doc("python3 -m unittest -q", ["FAIL: test_the_total_counts_every_expense", "listed"],
          "  File \"test_report_export.py\", line 8", ["AssertionError: 'total,275' != 'total,585'", "listed"],
          ["exit code 1", "body"]),
      },
      {
        title: "Every run is sent again",
        sub: "What three test runs add to a request",
        text: "Each run’s output stays in **every later request**. A **quiet** test command prints little more than its failures.",
        figure: `${bars(["After one verbose run", [["", 1000, "system"], ["", 400, "user"], ["", 3000, "tool"]],
          { window: false, note: "4,400 tokens" }],
          ["After three verbose runs", [["", 1000, "system"], ["", 400, "user"], ["", 3000, "tool"], ["", 3000, "tool"],
            ["", 3000, "tool"]], { window: false, note: "10,400 tokens" }],
          ["After three quiet runs", [["", 1000, "system"], ["", 400, "user"], ["", 300, "tool"], ["", 300, "tool"],
            ["", 50, "tool"]], { window: false, note: "2,050 tokens" }])}
          ${legend(["system", "system prompt, tool definitions"], ["user", "task and edits"], ["tool", "test output"])}`,
      },
    ],
  },
  commands: {
    before: [
      {
        title: "A command, bounded",
        sub: "What run_command gives a test, and takes away",
        text: "**run_command** starts one shell in the sandbox. It returns the **exit code**, the output and whether it **timed out**.",
        figure: table(["", "By default", "So that"],
          ["Time limit", "10 seconds, at most 120", "a hung test cannot hold the run"],
          ["Output", "first and last 8,000 bytes of each stream", "a long log cannot fill the request"],
          ["Variables", "none named with KEY, SECRET or TOKEN", "a test cannot print a credential"],
          ["Input", "empty", "nothing waits for someone to type"]),
      },
    ],
  },
  checkpoints: {
    before: [
      {
        title: "A way back for files",
        sub: "What a fork does for a conversation",
        text: "A fork starts again from an earlier message. A **checkpoint** keeps each file as it was when a message arrived, so its **changes can be undone**.",
      },
    ],
    after: [
      {
        title: "Only what the file tools change",
        sub: "What a checkpoint does not see",
        text: "A file that a **command** writes, or that **you** edit, is not saved first. A restore leaves it as it is.",
      },
    ],
  },
  compaction: {
    before: [
      {
        title: "Context window",
        sub: "The limit every request has to fit",
        text: "The **context window** is the most a model can read and write in one request, counted in **tokens**, pieces of words, not characters. A larger request is **refused**.",
        figure: `${bars(["Early in a task", turns(2)], ["Later", turns(5)], ["Later still", turns(8), { note: "refused" }])}
          ${legend(["system", "system prompt, tool definitions"], ["user", "user"], ["assistant", "assistant"],
            ["tool", "tool result"], ["window", "context window"])}`,
        note: "Windows differ by model: GPT-4o reads 128,000 tokens in one request, GPT-5 reads 400,000, and Gemini 2.5 Pro about a million.",
      },
      {
        title: "Compaction",
        sub: "A summary is sent in place of old turns",
        text: "In **compaction**, Context has the model summarise the oldest turns and saves the summary to Session. **Session still holds every message.**",
        figure: sides(
          ["Every turn", map([[0, 0, part("context", "Context")], [1, 0, part("client", "Model Client")], [0, 1, part("session", "Session")]],
            [{ from: [0, 1], to: [0, 0], there: "messages" }, { from: [0, 0], to: [1, 0], there: "request" }])],
          ["Near the window", map([[0, 0, part("context", "Context")], [1, 0, part("client", "Model Client")], [0, 1, part("session", "Session")]],
            [{ from: [0, 0], to: [1, 0], there: "old turns", back: "summary" },
              { from: [0, 0], to: [0, 1], there: "summary" }])]),
      },
    ],
    after: [
      {
        title: "What a summary keeps",
        sub: "And what it drops from the request",
        figure: `<div class="sf-compare is-right-wide">
          ${rows("The first turn, as the session stores it", row("user", "What was Q3 revenue?"),
            row("assistant", "Tool call: read q3.csv"), row("tool", "q3.csv: 400 rows", "9,000 tokens"),
            row("assistant", "Q3 revenue was 1.2M."))}
          ${arrow("summarised")}
          ${rows("What the next request carries instead",
            entry("summary", "Asked for Q3 revenue; q3.csv gave 1.2M.", "1,000 tokens"))}
        </div>`,
        note: "Compaction loses detail: a later question about one row of the file needs the file read again.",
      },
    ],
  },
};

const section = ({ title, sub, text, figure, note, figureFirst, bare, wordsFirst }) => {
  // A section with no heading, where the lesson's title already says what it is about: `bare` is what the picture
  // shows, for a reader who cannot see it. Its sentence follows the picture, or leads to it when `wordsFirst`.
  if (bare) {
    // A picture its sentence leads to is a small one, in a frame no wider than itself.
    const [picture, words] = [`<div class="lead-figure${wordsFirst ? " is-small" : ""}" role="img" aria-label="${escape(bare)}">${figure}</div>`,
      text ? `<p class="lead-text">${emphasis(text)}</p>` : ""];
    return wordsFirst ? `<section class="lead-section">${words}${picture}</section>`
      : `<section class="lead-section is-figure-first">${picture}${words}</section>`;
  }
  const picture = figure ? `<div class="lead-figure" role="img" aria-label="${escape(title)}">${figure}</div>` : "";
  const words = text ? `<p class="lead-text">${emphasis(text)}</p>` : "";
  return `<section class="lead-section${figureFirst ? " is-figure-first" : ""}">
    <div class="lead-heading"><h2>${escape(title)}</h2>${sub ? `<p>${escape(sub)}</p>` : ""}</div>
    ${figureFirst ? picture + words : words + picture}
    ${note ? `<p class="lead-note">${emphasis(note)}</p>` : ""}
  </section>`;
};

export const hasLeadIn = (id) => id in LEAD;
// The sections of a lesson that stand `where` ("before" or "after") its figure, as markup; "" when it has none.
export const leadIn = (id, where) => {
  const sections = LEAD[id]?.[where] || [];
  return sections.length ? `<div class="lead-in is-${where}">${sections.map(section).join("")}</div>` : "";
};
export const leadSections = (id) => [...(LEAD[id]?.before || []), ...(LEAD[id]?.after || [])];
