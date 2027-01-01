// Authored engineering figures: coordinates express topology, not a shared card layout.
import { ICONS } from "./elements.mjs";
import { MOTION, flight } from "./figure-motion.mjs";
import { lessonNumber, numberedLessons } from "./learning-path.mjs";
import { MARKS, mark } from "./marks.mjs";

const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );

const WIDTH = 1200;
const LID = 10; // vertical room a store's lid takes from its content
const TOP = 96; // figures start below this line; the page heading names them
// Sizes of the small figure text, in figure units. The stylesheet and the layout metrics both read them. The wide map
// is shown at 720 of its 864, 0.83 of its size, from 800px up (scenes.css), so its regions' names, at 13.5, stand at
// 11.25px, over the figures' 11px floor.
const SIZE = { caps: 13.5, wire: 14, step: 11.5, label: 14.5 };
// The one-column map is shown at 0.83 of its size or more: 360 of its 432 at 360px, where it takes the window's width
// (scenes.css). Its regions' names and its tabs' numbers are set larger there, so every word on it is 11px or more.
const PHONE_SIZE = { caps: 13.5, tab: 13.5 };

// Advance widths used for layout. Lab Mono is 0.6em wide; the sans table follows Lab Sans semibold, which sets about
// a twelfth narrower than the Arial metrics below.
function sansWidth(value, size) {
  let em = 0;
  for (const c of String(value)) {
    // A Chinese character or full-width mark is a whole em wide, which the 0.92 below would narrow.
    if (/[\u3000-\u9fff\uff00-\uffef]/.test(c)) em += 1 / 0.92;
    else if (c === " ") em += 0.278;
    else if ("iljI.,:;'|!".includes(c)) em += 0.26;
    else if ("ftr()[]/-".includes(c)) em += 0.36;
    else if ("mwMW".includes(c)) em += 0.88;
    else if (c >= "A" && c <= "Z") em += 0.72;
    else em += 0.58;
  }
  return em * size * 0.92;
}

// Geometry of the figure being built: the legend reads it, and the layout tests check it.
let layout = null;
const record = (key, item) => {
  if (layout) layout[key].push(item);
};

// Colors come from the page theme (scenes.css); the fallbacks are its light values.
const style = `
  .e-bg{fill:var(--fig-bg,#ffffff)}
  .e-text{fill:var(--fig-ink,#12171b);font-family:var(--sans,"Lab Sans","Lab Sans Fallback",Arial,sans-serif)}
  .e-caps{fill:var(--fig-muted,#485461);font-size:${SIZE.caps}px;font-weight:600}
  .e-region{fill:var(--fig-region,#354d65);fill-opacity:.075}
  .e-region.is-outside{fill:var(--fig-outside,#7e4a00);fill-opacity:.1}
  .e-region.is-ground{fill:var(--fig-external,#f1f4f8);fill-opacity:1}
  .e-region.is-panel{fill:var(--fig-bg,#ffffff);fill-opacity:1;stroke:var(--fig-group-line,#c3ccd5);stroke-width:1}
  .e-shape{fill:var(--fig-node,#ffffff);stroke:var(--fig-stroke,#c3ccd5);stroke-width:1}
  .e-lid{fill:none;stroke:var(--fig-stroke,#c3ccd5);stroke-width:1}
  .k-external .e-shape{fill:var(--fig-external,#f1f4f8)}
  .e-name{fill:var(--fig-ink,#12171b);font-size:16px;font-weight:600}
  .part-mark{color:var(--fig-ink,#12171b)}.e-part{font-size:17px}
  .c-yours .e-shape{fill:var(--fig-you-pale,#e8f2ee);stroke:var(--fig-you-line,#8cc0a8)}
  .c-yours .part-mark{color:var(--fig-you,#00743e)}
  .c-runs .e-shape{fill:var(--fig-model-pale,#e8f1f6);stroke:var(--fig-model-line,#8cbad3)}
  .c-runs .part-mark{color:var(--fig-model,#00669e)}
  .c-reach .e-shape{fill:var(--fig-tool-pale,#f5efe8);stroke:var(--fig-tool-line,#cdae8c)}
  .c-reach .part-mark{color:var(--fig-tool,#904c00)}
  .c-data .e-shape{fill:var(--fig-store-pale,#f1eff6);stroke:var(--fig-store-line,#b9b0d4)}
  .c-data .e-lid{stroke:var(--fig-store-line,#b9b0d4)}.c-data .part-mark{color:var(--fig-store,#6450a0)}
  .c-loop .e-shape{fill:var(--fig-loop-pale,#dbeefe)}
  .c-loop .part-mark{color:var(--fig-accent-ink,#004f7b)}.c-loop .e-part{fill:var(--fig-accent-ink,#004f7b)}
  .c-outside .e-shape{fill:var(--fig-node,#ffffff);stroke:var(--fig-group-line,#c3ccd5)}.c-outside .e-part{fill:var(--fig-muted,#485461)}
  .e-body{fill:var(--fig-body,#485461);font-size:12.5px}
  .e-block{cursor:pointer}.e-block:hover .e-shape,.e-block:hover .e-lid{stroke:var(--fig-accent,#00669e)}
  .e-block.is-active .e-shape,.e-block.is-active .e-lid{stroke:var(--fig-accent,#00669e);stroke-width:1.7}
  .e-block.is-new .e-shape,.e-block.is-new .e-lid{stroke:var(--fig-accent,#00669e);stroke-width:2}
  .e-change circle{fill:var(--fig-warn-pale,#fae8d7);stroke:var(--fig-warn,#7e4a00);stroke-width:1}
  .e-change-mark{fill:none;stroke:var(--fig-warn,#7e4a00);stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}
  .e-new-key{fill:var(--fig-node,#ffffff);stroke:var(--fig-accent,#00669e);stroke-width:2}
  .e-block.is-blocked .e-shape{stroke:var(--fig-danger,#91362e);stroke-width:1.4;stroke-dasharray:5 4;
    fill:var(--fig-danger-pale,#ffe4e0)}
  .e-block.is-blocked .e-lid{stroke:var(--fig-danger,#91362e)}
  .e-badge rect{fill:var(--fig-node,#ffffff);stroke:var(--fig-stroke,#c3ccd5);stroke-width:1}
  .e-badge-text{fill:var(--fig-muted,#485461);font-size:13.5px;font-weight:700}
  .e-badge:hover rect,.e-badge:focus rect{stroke:var(--fig-accent,#00669e)}
  .e-badge:hover .e-badge-text,.e-badge:focus .e-badge-text{fill:var(--fig-accent-ink,#004f7b)}
  .e-badge-key{fill:var(--fig-node,#ffffff);stroke:var(--fig-stroke,#c3ccd5)}.e-hit{fill:transparent;stroke:none}
  .e-ring{fill:none;stroke:none}.e-badge:focus-visible{outline:none}
  .e-badge:focus-visible .e-ring{stroke:var(--fig-accent,#00669e);stroke-width:2}
  .e-badge.is-done rect,.e-badge-key.is-done{fill:var(--fig-accent,#00669e);stroke:var(--fig-accent,#00669e)}
  .e-badge.is-done .e-badge-text,.e-badge-key.is-done+.e-badge-text{fill:var(--fig-on-accent,#ffffff)}
  .e-badge.is-done:hover rect,.e-badge.is-done:focus rect{fill:var(--fig-accent-ink,#004f7b);stroke:var(--fig-accent-ink,#004f7b)}
  .e-badge.is-done:hover .e-badge-text,.e-badge.is-done:focus .e-badge-text{fill:var(--fig-on-accent,#ffffff)}
  .e-route{fill:none;stroke:var(--fig-line,#8794a1);stroke-width:1.2;stroke-linejoin:round;stroke-linecap:round}
  .e-route.is-active{stroke:var(--fig-accent,#00669e);stroke-width:2}.e-route.is-policy{stroke-dasharray:5 4}
  .e-route.is-reply{stroke-dasharray:1.5 4}.e-route.is-blocked{stroke:var(--fig-danger,#91362e);stroke-dasharray:4 4}
  .e-route.is-faint{stroke:var(--fig-faint-line,#e0e5eb)}
  .e-head{fill:var(--fig-line,#8794a1)}.e-head.is-active{fill:var(--fig-accent,#00669e)}
  .e-head.is-blocked{fill:var(--fig-danger,#91362e)}.e-head.is-faint{fill:var(--fig-faint-line,#e0e5eb)}
  .e-joint{fill:var(--fig-line,#8794a1)}.e-joint.is-active{fill:var(--fig-accent,#00669e)}
  .e-wire-label{fill:var(--fig-muted,#485461);font-size:${SIZE.wire}px}
  .e-wire-label.is-active{fill:var(--fig-accent-ink,#004f7b);font-weight:500}
  .e-wire-label.is-blocked{fill:var(--fig-danger,#91362e)}.e-wire-label.is-faint{fill:var(--fig-faint,#5e6a78)}
  .e-step{fill:var(--fig-bg,#ffffff);stroke:var(--fig-line,#8794a1)}
  .e-step-text{fill:var(--fig-muted,#485461);font-size:${SIZE.step}px;font-weight:700}
  .is-active .e-step{stroke:var(--fig-accent,#00669e)}.is-active .e-step-text{fill:var(--fig-accent-ink,#004f7b)}
  .is-blocked .e-step{stroke:var(--fig-danger,#91362e)}.is-faint .e-step{stroke:var(--fig-faint-line,#e0e5eb)}
  .is-faint .e-step-text{fill:var(--fig-faint,#5e6a78)}
  .e-label{fill:var(--fig-muted,#485461);font-size:${SIZE.label}px}
  .e-divider{stroke:var(--fig-faint-line,#e0e5eb);stroke-width:1}
  .e-lap{pointer-events:none}.e-lit{fill:none;stroke:var(--fig-accent,#00669e);stroke-width:2;opacity:0}
  .e-lap-message{fill:var(--fig-accent,#00669e);stroke:var(--fig-bg,#ffffff);stroke-width:2.5;opacity:0}
`;

function text(x, y, lines, cls = "e-body", anchor = "start", step = 21) {
  return `<text class="e-text ${cls}" x="${x}" y="${y}" text-anchor="${anchor}">${(Array.isArray(lines)
    ? lines
    : [lines]
  )
    .map((s, i) => `<tspan x="${x}" dy="${i ? step : 0}">${esc(s)}</tspan>`)
    .join("")}</text>`;
}

// A tinted region; "outside" marks systems beyond the process. Its name sits inside the top-left corner, or
// labelX units from the left edge. look "ground" fills it with the inset color and look "panel" draws a plain
// outlined panel, so a panel can sit on a ground without the tints mixing.
function boundary(x, y, w, h, label, outside = false, options = {}) {
  // A region's name stands at its top: at the left, or with `align` in the middle or at the right.
  // A long one may be set in `lines`, the first `top` under the region's edge.
  const { look = "", labelX = 18, align = "start", caps = SIZE.caps, lines = [label], top = 24 } = options;
  const cls = look ? ` is-${look}` : outside ? " is-outside" : "";
  const wide = Math.max(...lines.map((line) => sansWidth(line, caps)));
  const at = align === "middle" ? x + w / 2 : align === "end" ? x + w - labelX : x + labelX;
  const left = align === "middle" ? at - wide / 2 : align === "end" ? at - wide : at;
  record("groups", { x, y, w, h, label });
  record("labels", { x: left, y: y + top - 12, w: wide, h: lines.length * (caps + 3), text: label });
  return `<rect class="e-region${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="12"/>
    ${text(at, y + top, lines, "e-caps", align, caps + 2)}`;
}

// Five component kinds, told apart by outline: runtime process, external system, storage, a check
// or policy gate, and a payload or record.
function shape(kind, x, y, w, h, cls = "e-shape") {
  if (kind === "store") {
    const rx = w / 2,
      ry = Math.min(6, h / 4);
    return `<path class="${cls}" d="M${x} ${y + ry}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}
      A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}Z"/>
      <path class="e-lid ${cls === "e-shape" ? "" : cls}" d="M${x} ${y + ry}A${rx} ${ry} 0 0 0 ${x + w} ${y + ry}"/>`;
  }
  if (kind === "gate") {
    const c = Math.min(9, h / 3);
    return `<path class="${cls}" d="M${x + c} ${y}H${x + w - c}L${x + w} ${y + c}V${y + h - c}L${x + w - c} ${y + h}
      H${x + c}L${x} ${y + h - c}V${y + c}Z"/>`;
  }
  if (kind === "data") {
    const f = Math.min(12, h / 2.5);
    return `<path class="${cls}" d="M${x} ${y}H${x + w - f}L${x + w} ${y + f}V${y + h}H${x}Z"/>
      <path class="e-lid ${cls === "e-shape" ? "" : cls}" d="M${x + w - f} ${y}V${y + f}H${x + w}"/>`;
  }
  return `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(8, h / 3)}"/>`;
}

// A route between components. Its label sits beside the longest segment: above a horizontal one, right of
// a vertical one; side "below" or "left" flips it, and x and y place it exactly.
function wire(points, label = "", options = {}) {
  const {
    x,
    y,
    anchor,
    side = "",
    active = false,
    policy = false,
    blocked = false,
    faint = false,
    reply = false,
    step = 0,
    dot = false,
    arrow = true,
    start = false,
  } = options;
  const state = blocked ? "is-blocked" : active ? "is-active" : faint ? "is-faint" : "";
  record("wires", { active, policy, blocked, reply, points, label });
  const suffix = blocked ? "-BLOCKED" : active ? "-ACTIVE" : faint ? "-FAINT" : "";
  const markers =
    (arrow ? ` marker-end="url(#ARROW${suffix})"` : "") + (start ? ` marker-start="url(#ARROW${suffix})"` : "");
  const d = points.map(([px, py], i) => `${i ? "L" : "M"}${px} ${py}`).join(" ");
  const cls = `e-route ${state}${policy ? " is-policy" : ""}${reply ? " is-reply" : ""}`;
  let path = `<path class="${cls}" d="${d}"${markers}/>`;
  if (dot) path += `<circle class="e-joint ${state}" cx="${points[0][0]}" cy="${points[0][1]}" r="3"/>`;
  let tag = "";
  if (label) {
    let [lx, ly, align] = [x, y, anchor || "middle"];
    if (lx === undefined) {
      let best = -1,
        vertical = false;
      for (let i = 1; i < points.length; i++) {
        const [ax, ay] = points[i - 1],
          [bx, by] = points[i];
        const length = Math.abs(bx - ax) + Math.abs(by - ay);
        if (length > best) {
          best = length;
          vertical = ax === bx;
          lx = (ax + bx) / 2;
          ly = (ay + by) / 2;
        }
      }
      if (vertical) {
        align = side === "left" ? "end" : "start";
        lx += side === "left" ? -8 : 8;
        ly += 4;
      } else ly += side === "below" ? 17 : -7;
    }
    const w = sansWidth(label, SIZE.wire) + (step ? 26 : 0);
    const left = align === "middle" ? lx - w / 2 : align === "end" ? lx - w : lx;
    record("labels", { x: left, y: ly - SIZE.wire, w, h: SIZE.wire + 4, text: label });
    tag = `<g class="${state}">${
      step
        ? `<circle class="e-step" cx="${left + 10}" cy="${ly - 4.5}" r="9.5"/>${text(
            left + 10,
            ly - 0.6,
            String(step).padStart(2, "0"),
            "e-step-text",
            "middle",
          )}`
        : ""
    }${text(left + (step ? 26 : 0), ly, label, `e-wire-label ${state}`)}</g>`;
  }
  return { path, label: tag, toString: () => path + tag };
}

const KINDS = {
  process: "runtime component",
  external: "external system",
  store: "storage",
  gate: "check or policy gate",
  data: "payload or record",
};

// The key under the map: the line styles and component kinds it draws, a lesson's tab, each color, and what a stage
// marks. Each entry has a row and a column on `key.columns` equal columns: the lines, kinds and tabs fill the first
// rows, the colors start a row of their own with "completed" after them, and what a stage outlines or marks takes
// the row after. An entry the map does not draw now (no lesson completed, no stage chosen) keeps its cell, unseen,
// so the key is as tall at every stage and choosing one never moves what is under it. `key.skip` names component
// kinds the figure does not key and `key.call` renames the plain line. The key stands outside the map's own box, in
// the page (renderRuntimeMap), so on a phone it wraps under a map that scrolls sideways.
const KEY_LEFT = 35;
const KEY_ICON = { w: 24, h: 15 };
// A lesson's tab is keyed as it looks on a part: a pill with a number in it; a completed one, filled. What a stage
// adds is outlined in the accent; what it changes carries the drawn mark at its corner.
const TAB_KEY = (done) => `<rect class="e-badge-key${done ? " is-done" : ""}" x="0" y="0" width="22" height="15"
    rx="7.5"/>${text(11, 11, "01", "e-badge-text", "middle")}`;
const NEW_KEY = `<rect class="e-new-key" x="1" y="1" width="20" height="13" rx="4"/>`;
// A drawn change mark: Lucide's pencil on a small warn-pale disc, at `x`, `y` and `r` pixels across.
const changeMark = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}"/><g class="e-change-mark"
  transform="translate(${cx - r * 0.62} ${cy - r * 0.62}) scale(${(r * 1.24) / 24})">${ICONS.pencil}</g>`;
const CHANGE_KEY = `<g class="e-change">${changeMark(11, 7.5, 7.5)}</g>`;
function keyEntries(found, activeLabel = "observed path", key = {}, staged = false) {
  const lines = [];
  const line = (cls, head = "") => `<path class="e-route ${cls}" d="M0 7.5H${head ? 18 : 24}"/>${
    head ? `<path class="e-head ${head}" d="M16 3.5L24 7.5L16 11.5Z"/>` : ""}`;
  const wires = found.wires;
  if (wires.some((w) => w.active) || found.boxes.some((b) => b.active))
    lines.push([line("is-active", "is-active"), activeLabel]);
  if (wires.some((w) => !w.policy && !w.reply && !w.blocked)) lines.push([line(""), key.call || "data / call"]);
  if (wires.some((w) => w.reply)) lines.push([line("is-reply"), "reply"]);
  if (wires.some((w) => w.policy)) lines.push([line("is-policy"), "policy / notification"]);
  if (wires.some((w) => w.blocked) || found.boxes.some((b) => b.blocked))
    lines.push([line("is-blocked", "is-blocked"), "refused / failed"]);
  const kinds = new Set(found.boxes.map((b) => b.kind));
  for (const [kind, label] of Object.entries(KINDS).filter(([kind]) => !(key.skip || []).includes(kind)))
    // A key is drawn as its kind is in the figure, fill included: an outside system is gray, a runtime part white.
    if (kinds.has(kind)) lines.push([`<g class="k-${kind}">${shape(kind, 0, 0, 22, 15)}</g>`, label]);
  const tab = TAB_KEY;
  if (found.badges.length) lines.push([tab(false), "lesson"]);
  const completed = [tab(true), "completed", found.done.length > 0];
  const colors = (key.colors || []).map(([color, label]) =>
    [`<g class="c-${color}"><rect class="e-shape" x="0" y="0" width="22" height="15" rx="4"/></g>`, label]);
  // What a stage adds is outlined in the accent; what it changes carries the drawn mark at its corner.
  const marks = staged ? [[NEW_KEY, "new part", found.fresh.length > 0], [CHANGE_KEY, "changed part",
    found.changed.length > 0]] : [];
  const columns = key.columns || 5;
  const entries = [];
  let row = 1, column = 1;
  const place = ([icon, label, shown = true]) => {
    if (column > columns) [row, column] = [row + 1, 1];
    entries.push({ icon, label, shown, row, column: column++ });
  };
  const newRow = () => { if (column > 1) [row, column] = [row + 1, 1]; };
  lines.forEach(place);
  if (colors.length) newRow();
  colors.forEach(place);
  // "completed" waits unseen in its cell until a lesson is done, wherever the map keys colors.
  if (colors.length || completed[2]) place(completed);
  if (marks.length) newRow();
  marks.forEach(place);
  const named = entries.filter((entry) => entry.shown).map((entry) => entry.label).join(", ");
  return { entries, columns, rows: row, text: named };
}

// The key as the page shows it: a list on equal columns, inset as far from the map's sides as its parts' columns are
// (`--key-inset`, a share of the map's width). Each entry is its icon, drawn with the map's own classes, and its name.
const keyInset = (left, wide) => ((KEY_LEFT - left) / wide).toFixed(4);
function keyMarkup({ entries, columns, rows }, left, wide) {
  return `<ul class="map-key" aria-label="Key" style="--key-inset:${keyInset(left, wide)};--key-columns:${
    columns};--key-rows:${rows}">${entries.map(({ icon, label, shown, row, column }) =>
    `<li${shown ? "" : ' class="is-unseen" aria-hidden="true"'} data-key="${esc(label)}" style="--row:${
      row};--column:${column}"><svg class="map-key-icon" width="${KEY_ICON.w}" height="${KEY_ICON.h}"
      viewBox="0 0 ${KEY_ICON.w} ${KEY_ICON.h}" overflow="visible" aria-hidden="true">${icon}</svg><span>${
      esc(label)}</span></li>`).join("")}</ul>`;
}

const ORDER = [
  "messages",
  "system",
  "tools",
  "loop",
  "stream",
  "retries",
  "output",
  "sessions",
  "compaction",
  "caching",
  "branches",
  "retrieval",
  "indexes",
  "revisions",
  "memory",
  "hooks",
  "skills",
  "mcp",
  "safety",
  "capabilities",
  "sandbox",
  "injection",
  "isolation",
  "workspace",
  "testloop",
  "commands",
  "checkpoints",
  "layers",
  "planning",
  "plan-mode",
  "durable",
  "approvals",
  "steering",
  "always-on",
  "discovery",
  "program",
  "async",
  "subagents",
  "handoffs",
  "agent-messages",
  "coordination",
  "swarm",
  "teams",
  "architectures",
  "budget",
  "eval",
  "trajectory",
  "final-state",
  "resolved",
  "tracing",
  "improve",
  "optimize",
  "experience",
  "evolve",
  "self-edit",
  "recursive",
];

// Which part of the runtime each lesson is about. The home map hangs a lesson's numbered tab on its part, and a
// lesson's page names that part at its top, as a link back to the map.
export const PART_LESSONS = {
  interface: ["always-on", "eval", "trajectory", "final-state", "resolved", "tracing", "improve", "optimize", "evolve",
    "recursive"],
  multi: ["subagents", "handoffs", "agent-messages", "coordination", "swarm", "teams", "architectures", "remote-agents",
    "harness", "workers", "integrate", "ask"],
  loop: ["loop", "planning", "testloop", "steering", "done-check", "plan-mode"],
  context: ["system", "compaction", "skills", "caching", "injection", "experience"],
  session: ["messages", "sessions", "branches", "durable", "approvals", "switch"],
  client: ["request", "stream", "output", "budget", "retries"],
  tools: ["tools", "safety", "capabilities", "discovery", "program", "async", "workspace", "checkpoints", "layers"],
  mcp: ["mcp", "mcp-loading"],
  hooks: ["hooks"],
  memory: ["retrieval", "memory", "revisions", "indexes"],
  sandbox: ["sandbox", "commands", "isolation", "self-edit"],
};
// What each stage of the course adds to the runtime and what it changes in a part already there, by the curriculum's
// group ids in course order. Every part on the home map, the systems outside included, is added by exactly one
// stage; the map drawn at a stage shows the parts added up to it. A part's changes are printed under the stage's
// line after the part's name, joined by "; ", so each reads as a phrase after it.
export const STAGE_CHANGES = {
  basics: { line: "One loop: ask the model, run the tools, ask again.",
    adds: ["interface", "loop", "context", "session", "client", "tools", "provider", "world"], changes: [] },
  context: { line: "The conversation is saved, kept small enough for one request, and chosen facts outlast it.",
    adds: ["memory"], changes: [["session", "saved outside the process, so a restart reads it back"],
      ["session", "branches from an earlier message"], ["context", "a summary sent in place of old messages"],
      ["context", "the start of each request kept the same for the prompt cache"]] },
  extensions: { line: "Your code and other programs join the same loop.", adds: ["hooks", "mcp", "servers"],
    changes: [["context", "skills listed, their text loaded when asked"]] },
  safety: { line: "A call is decided before it runs, and bounded while it runs.", adds: ["sandbox"],
    changes: [["tools", "approval and permissions decide before a call runs"],
      ["context", "an untrusted tool’s text arrives labeled as data"]] },
  coding: { line: "No new part: the agent edits files and runs their tests in the sandbox.",
    adds: [], changes: [["world", "a workspace read by line ranges and changed by exact text"]] },
  verification: { line: "No new part: a check the app runs decides whether an answer stands.", adds: [],
    changes: [["loop", "a check of the app’s own on every answer, before it is saved"],
      ["loop", "plans with checks"]] },
  "long-running": { line: "No new part: a run outlives a crash, waits for a person and wakes by itself.", adds: [],
    changes: [["session", "a run journal for crash recovery and pending approvals"],
      ["loop", "what you type joins the next request"], ["interface", "a clock or an event starts a run"]] },
  "tools-at-scale": { line: "No new part: more tools and more calls, with less in each request.", adds: [],
    changes: [["tools", "found by a search, called from a program, or run in the background"]] },
  "multi-agent": { line: "A second agent, given a task, the whole conversation, a message or a shared record.",
    adds: ["multi"], changes: [] },
  "many-agents": { line: "No new part: one call starts many subagents, or a team keeps its teammates.", adds: [],
    changes: [["multi", "one subagent for each item of a list, or teammates who stay and share their tasks"],
      ["client", "each request reserved in one token budget that every run shares"]] },
  orchestration: { line: "No new part: harnesses such as Claude Code run as workers the app starts and reads.",
    adds: [], changes: [["multi", "each worker on a branch of its own"],
      ["multi", "a worker that stops to ask a question and goes on from the answer"],
      ["multi", "a queue that merges their branches one at a time"],
      ["session", "one record of turns, from which each harness gets what it missed"]] },
  evaluation: { line: "No new part: many runs from outside, scored by what they did.", adds: [],
    changes: [["interface", "trials, graders and a score"],
      ["interface", "a trace of what each run did, kept across processes and restarts"]] },
  "self-improvement": { line: "Changes the agent proposes to itself, kept only when a fixed grader says so.", adds: [],
    changes: [["interface", "a fixed grader out of the agent’s reach decides which change is kept"],
      ["context", "the prompt and the skills rewritten from scored runs"],
      ["sandbox", "an evolved program’s code, or a copy of the agent’s own tool, run with the grader out of reach"]] },
};
// Where the home map is drawn in one column (`phone`): a window under 800px, where the page's column would show the
// wide map, 864 wide, at less than the 0.83 of its size it has in a wider window, its words and tabs smaller than
// there (scenes.css).
export const MAP_PHONE = "(max-width: 799px)";
// How far the page scrolls on a phone, where the list of stages stands far under the map, to show the map as a stage
// draws it: to the map's top under the `header`; or, where what the stage adds or changes (`parts`, boxes on the
// screen) would end past the screen's foot, as far down as shows them whole, `margin` in from the room's edges; and
// where the stage's sentence, right under the map on a phone (`line`, its box, with a row for each part the stage
// changes), fits the room with them, as far down as shows it too. Where it does not fit with them, as the map is
// taller than the screen, the sentence wins: the page goes as far down as shows it whole, its rows naming the parts
// over it (R23: on stage 2 they stood 200px under the screen's foot). Null where the parts already show.
export function mapInView({ map, parts, line = null }, { header, screen, margin = 8 }) {
  const [top, foot] = [header + margin, screen - margin];
  const span = parts.length && [Math.min(...parts.map((box) => box.top)), Math.max(...parts.map((box) => box.bottom))];
  if (span && span[0] >= top && span[1] <= foot) return null;
  let by = map.top - header;
  if (span && span[1] - by > foot) by = Math.min(span[1] - foot, span[0] - top);
  if (line && line.bottom - (span ? span[0] : map.top) <= foot - top) {
    if (line.bottom - by > foot) by = line.bottom - foot;
  } else if (line && span) by = Math.min(line.bottom - foot, line.top - top);
  return Math.abs(by) < 1 ? null : Math.round(by);
}
// The name each part of the home map carries.
export const MAP_PARTS = { interface: "App", multi: "Multi-Agent", loop: "Loop", context: "Context",
  session: "Session", client: "Model Client", tools: "Tools", mcp: "MCP Client", hooks: "Hooks", memory: "Memory",
  sandbox: "Sandbox", provider: "Model API", world: "Internet / File System", servers: "MCP Servers" };
const STAGES = Object.keys(STAGE_CHANGES);

/** The part a lesson is about: the one that lists it, or else the one that lists the first lesson of its unit. */
export const lessonPart = (lesson) => {
  const lists = (id) => Object.keys(PART_LESSONS).find((part) => PART_LESSONS[part].includes(id));
  return lists(lesson.id) || lists(lesson.parent);
};

// The home map. Numbered tabs connect the compact runtime topology to its questions. Drawn at a `stage`, it shows the
// parts added up to that stage, in the places they have on the whole map, with only the lines between parts it
// shows and the tabs of the lessons taught by then; a part the stage adds has an accent outline, one it changes a
// mark at its corner. The first stage adds every part it shows, so it outlines none. On a `phone` it is drawn in one
// column (`phoneArchitecture`): the same parts, lines and tabs, read from the top down at the scale of the wide map.
function architecture(lessons = [], stage = null, done = new Set(), phone = false) {
  const ids = lessons.length ? lessons.map((l) => l.id) : ORDER;
  const reached = stage ? STAGES.slice(0, STAGES.indexOf(stage) + 1) : STAGES;
  const present = new Set(reached.flatMap((group) => STAGE_CHANGES[group].adds));
  const has = (...parts) => parts.every((id) => present.has(id));
  const fresh = new Set(stage && stage !== STAGES[0] ? STAGE_CHANGES[stage].adds : []);
  const changed = new Set(stage ? STAGE_CHANGES[stage].changes.map(([id]) => id) : []);
  const changes = (id) => STAGE_CHANGES[stage].changes.filter(([part]) => part === id).map(([, what]) => what);
  const taught = (q) => !stage || !lessons.length || reached.includes(lessons[ids.indexOf(q)]?.group);
  const open = (id) => `#/lesson/${id}/0`;
  const W = 184,
    H = 54;
  // A lesson's tab on a part's top edge: 20 tall, how far in from the part's left corner the first may stand, and how
  // tall a target it is (`hit`). The map is shown at 0.83 of its size or more, on a phone (PHONE_SIZE) as at 1024 and
  // 1440, so a tab's number is 13.5, 11px or more on the screen, and a target 29 across is 24px. A part's tabs stand
  // 29 apart, each a target as wide as that, where the part holds them so, as every part on a phone does; a wide part
  // with more tabs than that holds stands them closer, 24 apart at the least, so no part or word moves (`tabSize`).
  // A tab is 4 narrower than that distance, 25 at most and 21 at least.
  const TAB = { h: 20, inset: 6, hit: 29 };
  const tabSize = (step) => ({ ...TAB, step, w: Math.min(25, Math.max(21, step - 4)) });
  const CLEAR = 6; // the least room between a tab and a line that meets the edge it stands on
  const col = { L: 44, M: 320, R: 596 };
  const mid = { L: col.L + W / 2, M: col.M + W / 2, R: col.R + W / 2 };
  const row = { a: 226, b: 408, out: 614 };
  const d = 5; // half the gap between a call and its reply

  // Where a part's tabs stand on its top edge, as their left ends: inside its corners, TAB.inset in from the left one
  // and 12 from the right one, where a change mark may stand, and CLEAR or more from each line that meets that edge (`ports`, left to right). The lines part the edge into stretches, and the
  // tabs are dealt to them in turn from the left, in the order of their lessons, so they stand to either side of where
  // the lines meet the part. A stretch at one corner holds its tabs against it, one that reaches both corners against
  // the right one, as on a part no line meets, and one between two lines centers them.
  // Returns the places and the tabs' size: the widest spacing at which the stretches hold them all.
  const tabPlaces = (x, w, ports, count) => {
    const ends = [x + TAB.inset, ...ports.flatMap((at) => [at - CLEAR, at + CLEAR]), x + w - 12];
    const stretchesAt = (size) => ends.filter((_, i) => i % 2 === 0).map((from, i, all) => ({ from, to: ends[2 * i + 1],
      room: Math.max(0, Math.floor((ends[2 * i + 1] - from - size.w) / size.step) + 1), tabs: 0, first: !i,
      last: i === all.length - 1 }));
    const sizes = [29, 28, 27, 26, 25, 24].map(tabSize);
    const size = sizes.find((each) => stretchesAt(each).reduce((sum, { room }) => sum + room, 0) >= count)
      ?? sizes.at(-1);
    const stretches = stretchesAt(size);
    for (let dealt = 0; dealt < count; ) {
      const open = stretches.filter((stretch) => stretch.tabs < stretch.room);
      // Tabs past what every stretch holds go to the last one and grow from where it holds them: on a small part, into
      // its left inset. The layout tests check that each tab stays on its part and clear of the lines.
      for (const stretch of open.length ? open : stretches.slice(-1)) {
        if (dealt === count) break;
        stretch.tabs += 1;
        dealt += 1;
      }
    }
    return { size, places: stretches.flatMap(({ from, to, tabs, first, last }) => {
      const span = tabs * size.step - size.step + size.w;
      const start = last ? to - span : first ? from : Math.round((from + to - span) / 2);
      return Array.from({ length: tabs }, (_, i) => start + i * size.step);
    }) };
  };

  // A part: its name opens its own question, and each numbered tab opens a question built on it.
  const part = (id, x, y, name, sub, options = {}) => {
    const { kind = "process", lesson = "", questions = [], ports = [], family = "",
      active = false, minor = false, edge = "", w = W, h = H } = options;
    if (!present.has(id)) return "";
    const lid = kind === "store" ? LID : 0;
    const cx = x + w / 2;
    const nameY = y + lid + (h - lid) / 2 + 5 - (sub ? 10 : 0);
    // A part of the runtime has a mark before its name; the two are centered together.
    const size = minor ? SIZE.label : 17;
    const icon = MARKS[id] ? { size: minor ? 15 : 18, gap: 7 } : null;
    const named = sansWidth(name, size) + (icon ? icon.size + icon.gap : 0);
    record("boxes", {
      id,
      x,
      y,
      w,
      h,
      kind,
      active,
      blocked: false,
      need: nameY + (sub ? 20 : 0) + 12 - y,
      width: Math.max(sansWidth(name, size) + (icon ? icon.size + icon.gap : 0), sansWidth(sub, 12.5)) + 32,
      edge,
    });
    // A tab carries a lesson's number without the letter of its part. The parts of one unit that hang on the same
    // part of the runtime share one tab, which opens the first of them and is named after the unit.
    const asked = questions
      .filter((q) => ids.includes(q) && taught(q))
      .sort((a, b) => ids.indexOf(a) - ids.indexOf(b))
      .map((q) => {
        const lesson = lessons[ids.indexOf(q)];
        const n = lessons.length ? lessonNumber(lessons, lesson) : String(ids.indexOf(q) + 1).padStart(2, "0");
        const unit = lessons.find((item) => item.id === (lesson?.parent || q))?.unit;
        return { id: q, ids: [q], n: n.replace(/-[a-z]$/, ""), title: lesson?.short || lesson?.title || q, unit };
      })
      .reduce((tabs, tab) => {
        const same = tabs.find((item) => item.n === tab.n);
        if (same) {
          same.title = tab.unit || same.title;
          same.ids.push(tab.id);
        } else tabs.push(tab);
        return tabs;
      }, []);
    if (asked.length) record("badges", id);
    // 12 in from the right corner, the last tab stands 4 from the mark of a change.
    const { places, size: tab } = tabPlaces(x, w, ports, asked.length);
    // A focused tab's ring follows its round ends, 2 wide and at most 2 out from it, its outer edge no further than
    // halfway to the next tab, so it never crosses that tab, as the square of the tab's target would.
    const ring = (bx, cy, { w: tw, h, step }) => {
      const pad = Math.min(2, (step - tw) / 2 - 1), r = h / 2 + pad, long = tw + 2 * pad - 2 * r;
      return `<path class="e-ring" d="M${bx - pad + r} ${cy - r}h${long}a${r} ${r} 0 0 1 0 ${2 * r}h${-long}a${r} ${r
        } 0 0 1 0 ${-2 * r}z"/>`;
    };
    const badges = asked
      .map((q, i) => {
        const bx = places[i];
        record("labels", { x: bx, y: y - tab.h / 2, w: tab.w, h: tab.h, text: q.n, owner: id });
        // A tab is filled once the reader has completed every lesson it opens.
        const finished = q.ids.every((lesson) => done.has(lesson));
        if (finished) record("done", q.n);
        return `<a class="e-badge${finished ? " is-done" : ""}" href="${open(q.id)}" aria-label="Lesson ${esc(q.n)}: ${
          esc(q.title)}${finished ? ", completed" : ""}">
        <title>Lesson ${esc(q.n)} · ${esc(q.title)}${finished ? " · completed" : ""}</title>
        <path class="e-hit" d="M${bx + (tab.w - tab.step) / 2} ${y - tab.hit / 2}h${tab.step}v${tab.hit}h${
          -tab.step}z"/><rect x="${bx}" y="${y - tab.h / 2}" width="${tab.w}" height="${tab.h}" rx="${tab.h / 2}"/>
        ${text(bx + tab.w / 2, y + tab.h / 4 - 0.5, q.n, "e-badge-text", "middle")}${ring(bx, y, tab)}</a>`;
      })
      .join("");
    // A part the stage changes carries a small drawn mark at its top right corner, clear of the tabs on that edge. It
    // says what the stage changes there, as its title on hover and to a screen reader.
    if (changed.has(id)) {
      record("labels", { x: x + w - 8, y: y - 10, w: 16, h: 16, text: "changed", owner: id });
      record("changed", id);
    }
    if (fresh.has(id)) record("fresh", id);
    const said = changed.has(id) ? `Changed in this stage: ${changes(id).join("; ")}` : "";
    const altered = changed.has(id)
      ? `<g class="e-change" role="img" aria-label="${esc(said)}"><title>${esc(said)}</title>${
        changeMark(x + w, y - 2, 8)}</g>`
      : "";
    const body = `<g class="e-block k-${kind} ${family ? `c-${family}` : ""} ${active ? "is-active" : ""}${
      fresh.has(id) ? " is-new" : ""}${changed.has(id) ? " is-changed" : ""}"
      data-component="${esc(id)}">${shape(kind, x, y, w, h)}
      ${icon ? mark(id, icon.size, `x="${cx - named / 2}" y="${nameY - icon.size + 3}" `) : ""}
      ${icon ? text(cx - named / 2 + icon.size + icon.gap, nameY, name, minor ? "e-label" : "e-name e-part")
        : text(cx, nameY, name, minor ? "e-label" : "e-name e-part", "middle")}
      ${sub ? text(cx, nameY + 20, sub, "e-body", "middle") : ""}${altered}</g>`;
    return (lesson && ids.includes(lesson) ? `<a href="${open(lesson)}">${body}</a>` : body) + badges;
  };

  // A call and what comes back, as two lines side by side. The call goes down or right; the dotted line is the reply.
  const down = (x, top, bottom, call, reply, y, active = false) => [
    wire(
      [
        [x - d, top],
        [x - d, bottom - 2],
      ],
      call,
      { x: x - d - 8, y, anchor: "end", active },
    ),
    wire(
      [
        [x + d, bottom],
        [x + d, top + 2],
      ],
      reply,
      { x: x + d + 8, y, anchor: "start", reply: true, active },
    ),
  ];
  // Their names stand centered from `from`, which a mark at the left part's corner moves right of itself.
  const across = (left, right, y, call, reply, from = left) => [
    wire(
      [
        [left, y - d],
        [right - 2, y - d],
      ],
      call,
      { x: (from + right) / 2, y: y - d - 7, anchor: "middle" },
    ),
    wire(
      [
        [right, y + d],
        [left + 2, y + d],
      ],
      reply,
      { x: (from + right) / 2, y: y + d + 17, anchor: "middle", reply: true },
    ),
  ];
  if (phone) return phoneArchitecture({ part, down, has });
  const run = row.b - 48;
  const leave = col.L + W - 8; // where the loop's lines to the session and to tools leave it
  const exit = mid.L; // where the loop's lines to tools leave it, left of the hooks
  const enter = mid.M; // where the loop's lines enter tools, between its two groups of tabs
  const ask = mid.L - 40; // where the loop's request and its response meet the model client
  const gate = 38;
  const runtime = { x: 20, y: 96, w: 784, h: 474 };
  const bottom = runtime.y + runtime.h;
  const over = 24; // a smaller part sits this far above the part it belongs to
  const SMALL = 112; // the width of every smaller part; a line to one meets it at its middle
  const GATE = 176; // the sandbox's width, which holds four tabs and a change mark
  // Tools is wider than the parts beside it: its eight tabs stand four to each side of the loop's lines, which meet
  // it at its middle, as the sandbox's leave it below. Multi-Agent's twelve stand on one row from its right corner.
  const TOOLS = 240;
  const MULTI = 304;
  const hooksAt = col.L + W - SMALL / 2; // where the hooks' line meets the loop, right of the interface's lines
  const memoryAt = mid.M; // where the memory's line meets the context, between its tabs
  const stub = (x) => wire([[x, row.a], [x, row.a - over]], "", { arrow: false });
  return {
    title: "One loop, and what it reaches.",
    subtitle: "The parts that carry a run, and the lessons about each",
    width: 824,
    lap: true,
    // The ground reaches this far past the parts' width on each side, and the figure starts at the ground's top:
    // what stands nearest each of the ground's four edges is 40 from it (at the top, the tabs on the interface).
    pad: 20,
    top: 23,
    height: 712,
    kind: "System architecture",
    activeLabel: "agent loop",
    // The regions are named on the figure and the parts are told apart by color, so only the lines, storage and
    // a lesson's tab are keyed.
    key: {
      skip: ["process", "external"],
      call: "call",
      columns: 5,
      // Every key is a noun or two, in lower case.
      colors: [["runs", "control"], ["data", "conversation"], ["reach", "outside access"], ["yours", "your code"]],
    },
    groups: [
      boundary(-20, 23, 864, 679, "Outside", false, { look: "ground", align: "end" }),
      // The interface covers the panel's top-left corner, so the panel's name sits to its right.
      boundary(runtime.x, runtime.y, runtime.w, runtime.h, "Agent runtime", false, { look: "panel", align: "middle" }),
    ],
    nodes: [
      // The interface and the sandbox sit on the runtime's edge: one is where a run comes in, the other where
      // a tool reaches out.
      // Wider than the parts under it, so its ten tabs and the mark of the change Self-Improvement makes all fit
      // on its top edge.
      part("interface", col.L, runtime.y - 24, "App (your code)", "", {
        family: "yours",
        edge: "Agent runtime",
        w: W + 72,
        h: 48,
        questions: PART_LESSONS.interface,
      }),
      // Several agents working together. No line: it is not one part of a run but more runs of this picture.
      part("multi", col.R + W - MULTI, 128, "Multi-Agent", "", {
        family: "runs",
        lesson: "subagents",
        w: MULTI,
        h: 48,
        questions: PART_LESSONS.multi,
      }),
      // The interface's two lines meet the loop at its left and the hooks' line right of them; its tabs stand
      // between and after.
      part("loop", col.L, row.a, "Loop", "", {
        family: "loop",
        lesson: "loop",
        active: true,
        ports: [...(has("interface") ? [col.L + 16 - d, col.L + 16 + d] : []), ...(has("hooks") ? [hooksAt] : [])],
        questions: PART_LESSONS.loop,
      }),
      part("context", col.M, row.a, "Context", "", {
        family: "data",
        lesson: "compaction",
        ports: has("memory") ? [memoryAt] : [],
        questions: PART_LESSONS.context,
      }),
      part("session", col.R, row.a, "Session", "", {
        family: "data",
        kind: "store",
        lesson: "sessions",
        questions: PART_LESSONS.session,
      }),
      part("client", col.L, row.b, "Model Client", "", {
        family: "reach",
        lesson: "stream",
        ports: has("loop") ? [ask - d, ask + d] : [],
        questions: PART_LESSONS.client,
      }),
      part("tools", mid.M - TOOLS / 2, row.b, "Tools", "", {
        family: "reach",
        lesson: "tools",
        w: TOOLS,
        ports: has("loop") ? [enter - d, enter + d] : [],
        questions: PART_LESSONS.tools,
      }),
      part("mcp", col.R, row.b, "MCP Client", "", { family: "reach", lesson: "mcp", questions: PART_LESSONS.mcp }),
      // Smaller parts sit above the part they belong to; the sandbox sits on the line it checks, wide enough for the
      // five lessons its tabs name and the mark of a change beside them.
      part("hooks", col.L + W - SMALL, row.a - over - 40, "Hooks", "", {
        family: "yours", lesson: "hooks", questions: PART_LESSONS.hooks, minor: true, w: SMALL, h: 40,
      }),
      part("memory", memoryAt - SMALL / 2, row.a - over - 44, "Memory", "", {
        kind: "store", family: "data", lesson: "memory", questions: PART_LESSONS.memory, minor: true, w: SMALL, h: 44,
      }),
      part("sandbox", mid.M - GATE / 2, bottom - gate / 2, "Sandbox", "", {
        family: "reach",
        minor: true,
        edge: "Agent runtime",
        lesson: "sandbox",
        questions: PART_LESSONS.sandbox,
        ports: has("world") ? [mid.M - d, mid.M + d] : [],
        w: GATE,
        h: gate,
      }),
      part("provider", col.L, row.out, "Model API", "", { kind: "external", family: "outside", h: 48 }),
      part("world", mid.M - 104, row.out, "Internet / File System", "", { kind: "external", family: "outside", w: 208, h: 48 }),
      part("servers", col.R, row.out, "MCP Servers", "", { kind: "external", family: "outside", h: 48 }),
    ],
    // A line is drawn only between two parts the map shows.
    wires: [
      // The interface's two lines stand at the loop's left, with both names to their right, so the loop's tabs
      // have the middle of its edge.
      ...(has("interface", "loop") ? [wire([[col.L + 16 - d, runtime.y + 24], [col.L + 16 - d, row.a - 2]], "run or resume",
        { x: col.L + 16 + d + 8, y: 137, anchor: "start" }),
      wire([[col.L + 16 + d, row.a], [col.L + 16 + d, runtime.y + 26]], "events, result",
        { x: col.L + 16 + d + 8, y: 155, anchor: "start", reply: true })] : []),
      ...(has("loop", "session") ? [wire(
        [
          [col.L + W - 20, row.a + H],
          [col.L + W - 20, row.a + H + 28],
          [mid.R, row.a + H + 28],
          [mid.R, row.a + H + 2],
        ],
        "save messages",
        { x: mid.M, y: row.a + H + 21, anchor: "middle" },
      )] : []),
      ...(has("context", "loop") ? [wire(
        [
          [col.M, row.a + H / 2],
          [col.L + W + 2, row.a + H / 2],
        ],
        "model’s view",
        { x: (col.L + W + col.M) / 2, y: row.a + H / 2 - 7, anchor: "middle" },
      )] : []),
      ...(has("session", "context") ? [wire(
        [
          [col.M + W, row.a + H / 2],
          [col.R - 2, row.a + H / 2],
        ],
        "builds from",
        { x: (col.M + W + col.R) / 2, y: row.a + H / 2 - 7, anchor: "middle" },
      )] : []),
      // Its names stand on the line of the loop's "execute", clear of the model client's tabs.
      ...(has("loop", "client") ? down(ask, row.a + H, row.b, "request", "response", run + d + 17, true) : []),
      // Both legs keep the reply on the right, as every vertical pair does, so the reply takes the upper run.
      ...(has("loop", "tools") ? [wire(
        [
          [exit - d, row.a + H],
          [exit - d, run + d],
          [enter - d, run + d],
          [enter - d, row.b - 2],
        ],
        "execute",
        { x: (exit + enter) / 2, y: run + d + 17, anchor: "middle", active: true },
      ),
      wire(
        [
          [enter + d, row.b],
          [enter + d, run - d],
          [exit + d, run - d],
          [exit + d, row.a + H + 2],
        ],
        "result",
        { x: (exit + enter) / 2, y: run - d - 7, anchor: "middle", reply: true, active: true },
      )] : []),
      // Its names stand between the mark a stage that changes Tools puts at its corner and the MCP Client.
      ...(has("tools", "mcp")
        ? across(mid.M + TOOLS / 2, col.R, row.b + H / 2, "execute", "result", mid.M + TOOLS / 2 + 8) : []),
      ...(has("client", "provider") ? down(mid.L, row.b + H, row.out, "request", "response", row.b + H + 26) : []),
      // Before the sandbox, Tools reaches the systems below directly; once it is there, the sandbox is the way out.
      ...(has("sandbox", "world")
        ? [...down(mid.M, row.b + H, bottom - gate / 2, "access", "data", 516),
          wire([[mid.M, bottom + gate / 2], [mid.M, row.out]], "", { arrow: false })]
        : has("tools", "world") ? down(mid.M, row.b + H, row.out, "access", "data", 516) : []),
      ...(has("mcp", "servers") ? down(mid.R, row.b + H, row.out, "execute", "result", row.b + H + 26) : []),
      ...(has("hooks", "loop") ? [stub(hooksAt)] : []),
      ...(has("memory", "context") ? [stub(memoryAt)] : []),
    ],
  };
}

// The home map on a phone: 400 wide, so a phone's column shows it whole at about the scale a wide screen shows the
// wide map, every part in a row of its own or beside one with no line between them. Session and Context stand over
// the Loop, so their lines to it run straight down, with Memory and Hooks beside them; under it, Tools and the Model
// Client, whose lines pass to the left of Tools, then the MCP Client; the Sandbox on the runtime's lower edge, and the
// systems outside under it, Internet / File System in a row of its own, straight under the Sandbox. Multi-Agent, which
// no line meets, stands under the App. Each part keeps its place at every stage, and a line is drawn only between
// two parts the map shows, as on the wide map. A part is wide enough for its tabs at the phone's spacing (TAB), and
// a line that meets its top edge stands where the tabs on either side of it fit.
function phoneArchitecture({ part, down, has }) {
  const L = 12, R = 388; // the parts' left and right edges, 12 in from the runtime's
  const rows = { app: 72, multi: 146, session: 222, context: 342, hooks: 420, loop: 492, tools: 630, reach: 760,
    out: 920, world: 1000 };
  const H = 54, edge = 859; // a part's height, and the runtime's lower edge, which the Sandbox stands on
  const x = { app: L + 16, save: 184, view: 287, hooks: 120, ask: 93, tools: 282, mcp: 316, gate: 216, api: 104 };
  const loopEnd = rows.loop + H, toolsEnd = rows.tools + H, reachEnd = rows.reach + H;
  const SMALL = 112, GATE = 160, d = 5;
  return {
    title: "One loop, and what it reaches.",
    subtitle: "The parts that carry a run, and the lessons about each",
    width: 400,
    lap: true,
    pad: 16,
    top: 23,
    height: 1098,
    kind: "System architecture",
    activeLabel: "agent loop",
    style: `.e-caps{font-size:${PHONE_SIZE.caps}px}.e-badge-text{font-size:${PHONE_SIZE.tab}px}`,
    key: {
      skip: ["process", "external"],
      call: "call",
      columns: 5,
      colors: [["runs", "control"], ["data", "conversation"], ["reach", "outside access"], ["yours", "your code"]],
    },
    groups: [
      boundary(-16, 23, 432, 1065, "Outside", false, { look: "ground", align: "end", caps: PHONE_SIZE.caps }),
      // The App covers the panel's top-left corner, so the panel's name stands at its right, a word to a line.
      boundary(0, 96, 400, edge - 96, "Agent runtime", false, { look: "panel", align: "end", caps: PHONE_SIZE.caps,
        lines: ["Agent", "runtime"], top: 16 }),
    ],
    nodes: [
      part("interface", L, rows.app, "App (your code)", "", { family: "yours", edge: "Agent runtime", w: 304, h: 48,
        questions: PART_LESSONS.interface }),
      part("multi", R - 364, rows.multi, "Multi-Agent", "", { family: "runs", lesson: "subagents", w: 364, h: 48,
        questions: PART_LESSONS.multi }),
      part("session", 196, rows.session, "Session", "", { family: "data", kind: "store", lesson: "sessions", w: 192,
        questions: PART_LESSONS.session }),
      part("context", 192, rows.context, "Context", "", { family: "data", lesson: "compaction", w: 196,
        ports: has("session") ? [x.view] : [], questions: PART_LESSONS.context }),
      part("memory", 46, rows.context + 5, "Memory", "", { kind: "store", family: "data", lesson: "memory",
        questions: PART_LESSONS.memory, minor: true, w: 130, h: 44 }),
      part("hooks", 64, rows.hooks, "Hooks", "", { family: "yours", lesson: "hooks", questions: PART_LESSONS.hooks,
        minor: true, w: SMALL, h: 40 }),
      part("loop", L, rows.loop, "Loop", "", { family: "loop", lesson: "loop", active: true, w: 308,
        ports: [...(has("interface") ? [x.app - d, x.app + d] : []), ...(has("hooks") ? [x.hooks] : []),
          ...(has("session") ? [x.save] : []), ...(has("context") ? [x.view] : [])],
        questions: PART_LESSONS.loop }),
      part("tools", 124, rows.tools, "Tools", "", { family: "reach", lesson: "tools", w: 264,
        ports: has("loop") ? [x.tools - d, x.tools + d] : [], questions: PART_LESSONS.tools }),
      part("client", L, rows.reach, "Model Client", "", { family: "reach", lesson: "stream", w: 188,
        ports: has("loop") ? [x.ask - d, x.ask + d] : [], questions: PART_LESSONS.client }),
      part("mcp", 244, rows.reach, "MCP Client", "", { family: "reach", lesson: "mcp", w: 144,
        ports: has("tools") ? [x.mcp - d, x.mcp + d] : [], questions: PART_LESSONS.mcp }),
      part("sandbox", x.gate - GATE / 2, edge - 19, "Sandbox", "", { family: "reach", minor: true,
        edge: "Agent runtime", lesson: "sandbox", questions: PART_LESSONS.sandbox,
        ports: has("world") ? [x.gate - d, x.gate + d] : [], w: GATE, h: 38 }),
      part("provider", L, rows.out, "Model API", "", { kind: "external", family: "outside", h: 48 }),
      part("servers", 244, rows.out, "MCP Servers", "", { kind: "external", family: "outside", w: 144, h: 48 }),
      part("world", x.gate - 104, rows.world, "Internet / File System", "", { kind: "external", family: "outside",
        w: 208, h: 48 }),
    ],
    wires: [
      ...(has("interface", "loop") ? [wire([[x.app - d, rows.app + 48], [x.app - d, rows.loop - 2]], "run or resume",
        { x: x.app + d + 8, y: 214, anchor: "start" }),
      wire([[x.app + d, rows.loop], [x.app + d, rows.app + 50]], "events, result",
        { x: x.app + d + 8, y: 232, anchor: "start", reply: true })] : []),
      // Context builds from Session over it, and the model's view goes down to the Loop; the Loop's messages go up to
      // Session past Context's left, between it and Memory.
      ...(has("session", "context") ? [wire([[x.view, rows.context - 2], [x.view, rows.session + H + 2]], "builds from",
        { x: x.view + 8, y: 313, anchor: "start" })] : []),
      ...(has("context", "loop") ? [wire([[x.view, rows.context + H], [x.view, rows.loop - 2]], "model’s view",
        { x: x.view + 8, y: 448, anchor: "start" })] : []),
      ...(has("loop", "session") ? [wire([[x.save, rows.loop], [x.save, rows.session + H / 2],
        [194, rows.session + H / 2]], "save messages", { x: x.save - 8, y: 262, anchor: "end" })] : []),
      ...(has("memory", "context")
        ? [wire([[192, rows.context + 27], [176, rows.context + 27]], "", { arrow: false })] : []),
      ...(has("hooks", "loop") ? [wire([[x.hooks, rows.loop], [x.hooks, rows.hooks + 40]], "", { arrow: false })] : []),
      // The Loop's lines to the Model Client pass to the left of Tools; its lines to Tools come straight down.
      ...(has("loop", "client") ? down(x.ask, loopEnd, rows.reach, "request", "response", 590, true) : []),
      ...(has("loop", "tools") ? down(x.tools, loopEnd, rows.tools, "execute", "result", 590, true) : []),
      ...(has("tools", "mcp") ? down(x.mcp, toolsEnd, rows.reach, "execute", "result", 742) : []),
      // Before the sandbox, Tools reaches the systems below directly, between the Model Client and the MCP Client;
      // once it is there, the sandbox is the way out.
      ...(has("sandbox", "world")
        ? [...down(x.gate, toolsEnd, edge - 19, "access", "data", 716),
          wire([[x.gate, edge + 19], [x.gate, rows.world]], "", { arrow: false })]
        : has("tools", "world") ? down(x.gate, toolsEnd, rows.world, "access", "data", 716) : []),
      ...(has("client", "provider") ? down(x.api, reachEnd, rows.out, "request", "response", 900) : []),
      ...(has("mcp", "servers") ? down(x.mcp, reachEnd, rows.out, "execute", "result", 900) : []),
    ],
  };
}

export function engineeringSpec(model) {
  layout = { boxes: [], labels: [], groups: [], notes: [], wires: [], badges: [], done: [], fresh: [], changed: [] };
  try {
    const spec = architecture(model.lessons, model.stage, model.done, model.phone);
    spec.top ??= TOP;
    spec.layout = layout;
    return spec;
  } finally {
    layout = null;
  }
}

// One turn of the agent loop, which the home map plays when it comes on the screen and again on each map a stage
// draws (app.mjs, drawOnce): a request leaves the Loop for the Model Client and its response comes back, then a tool
// call leaves for Tools and its result comes back. The message is seen whole for LANDS of each leg, fading in as it
// leaves and out as it lands, and takes `travelFor` the leg's length at the flight's even pace; the part it reaches
// lights its outline while it holds the message. The turn is over in under five seconds, so it needs no control to
// stop it (WCAG 2.2.2), and the map stands as it did before once it is. Its legs are the loop's own lines, the active
// ones, which the map draws in the turn's order: request and response, then execute and result. A map without both of
// the loop's calls has no lap. Returns its markup and its keyframes, in milliseconds as `turn` gives them.
const LAP = [["client", 360], ["loop", 240], ["tools", 360], ["loop", 0]];
export function lapPlan(layout) {
  const lines = layout.wires.filter((w) => w.active);
  const legs = LAP.map(([part, hold], i) => ({
    part, hold, points: lines[i]?.points, box: layout.boxes.find((b) => b.id === part),
  }));
  if (legs.some((leg) => !leg.points || !leg.box)) return null;
  let at = 0;
  const steps = [], lights = [];
  for (const leg of legs) {
    const way = flight(leg.points, at);
    steps.push(...way.steps);
    at = way.end;
    lights.push({ part: leg.part, box: leg.box, on: way.lands, off: at + leg.hold + MOTION.fade });
    at += leg.hold;
  }
  const turn = Math.round(Math.max(at, ...lights.map((light) => light.off)));
  return { turn, steps, lights };
}
function lapMarkup(plan, prefix) {
  if (!plan) return { rings: "", message: "", keyframes: "" };
  const pct = (t) => `${Math.round((t / plan.turn) * 100000) / 1000}%`;
  const moves = plan.steps.map(({ t, x, y, opacity }) =>
    `${pct(t)}{transform:translate(${Math.round(x * 10) / 10}px,${Math.round(y * 10) / 10}px);opacity:${opacity}}`);
  const keyframes = [`@keyframes ${prefix}-lap{${moves.join("")}100%{opacity:0}}`, ...plan.lights.map((light, i) => {
    const rise = Math.min(light.on + MOTION.fade, light.off - MOTION.fade);
    return `@keyframes ${prefix}-lit-${i}{0%,${pct(light.on)}{opacity:0}${pct(rise)},${
      pct(light.off - MOTION.fade)}{opacity:1}${pct(light.off)},100%{opacity:0}}`;
  })].join("");
  // Each part names its keyframes, which the page's stylesheet plays once the map is on the screen (scenes.css).
  const ring = ({ box: { x, y, w, h } }, i) => `<rect class="e-lit" style="--lap-name:${prefix}-lit-${i}" x="${x - 3}"
    y="${y - 3}" width="${w + 6}" height="${h + 6}" rx="${Math.min(8, h / 3) + 3}"/>`;
  // The rings stand behind the lines and the parts, so a part's tabs and the lines that meet it stay whole over its
  // ring; the message passes over everything.
  return {
    rings: `<g class="e-lap" aria-hidden="true" style="--lap:${plan.turn}ms">${plan.lights.map(ring).join("")}</g>`,
    message: `<g class="e-lap" aria-hidden="true" style="--lap:${plan.turn}ms"><circle class="e-lap-message"
      style="--lap-name:${prefix}-lap" r="6.5"/></g>`,
    keyframes,
  };
}

// The figure and its key. The figure's stylesheet styles the key's icons too, and the change marks under the home
// map's stage line, so each looks as the map draws it.
function drawEngineering(model) {
  const spec = engineeringSpec(model);
  const width = spec.width || WIDTH;
  // A figure with `pad` is drawn that much wider on each side; what stands in it keeps its place.
  const pad = spec.pad || 0;
  const prefix = `eng-${model.id}`;
  const bottom = Math.max(spec.height, ...spec.layout.notes.map((n) => n.y + n.h + 24));
  const key = spec.legend === false ? null : keyEntries(spec.layout, spec.activeLabel, spec.key, model.staged);
  const height = bottom - spec.top;
  // A spec's own `style` is the figure's alone: the key draws its icons at the wide map's sizes.
  const scope = (css, also) => css.replace(
    /([^{}]+)\{/g,
    (_, selectors) =>
      selectors
        .split(",")
        .map((selector) => (selector.trim().startsWith("@media") ? selector.trim()
          : `#${prefix} ${selector.trim()}${also ? `,${also} ${selector.trim()}` : ""}`))
        .join(",") + "{",
  );
  const lap = lapMarkup(spec.lap ? lapPlan(spec.layout) : null, prefix);
  const scoped = scope(style, ":is(.map-key, .map-line-change)") + scope(spec.style || "", "") + lap.keyframes;
  const paths = spec.wires.map((w) => (typeof w === "string" ? w : w.path)).join("");
  const labels = spec.wires.map((w) => (typeof w === "string" ? "" : w.label)).join("");
  const body = `${spec.groups.join("")}${lap.rings}${spec.behind ? spec.extra : ""}${paths}${
    spec.nodes.join("")}${labels}
    ${spec.behind ? "" : spec.extra || ""}${spec.front || ""}${lap.message}`;
  const marker = (suffix, cls) => `<marker id="${prefix}-arrow${suffix}" viewBox="0 0 10 10" markerWidth="8"
      markerHeight="8" refX="9.5" refY="5" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
      <path class="e-head ${cls}" d="M0 1L10 5L0 9Z"/></marker>`;
  // The home map is named by an attribute: a title element would show as a tooltip wherever the pointer rests.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" id="${prefix}" width="${width + 2 * pad}" height="${height}"
    class="engineering-art" viewBox="${-pad} ${spec.top} ${width + 2 * pad} ${height}" role="group"
    aria-label="${esc(spec.title)}" aria-describedby="${prefix}-desc"><desc id="${prefix}-desc">${esc(spec.subtitle)}.
      ${esc(model.caption)}${key?.text ? ` Legend: ${esc(key.text)}.` : ""}</desc>
    <defs>
      ${marker("", "")}${marker("-ACTIVE", "is-active")}
      ${marker("-BLOCKED", "is-blocked")}${marker("-FAINT", "is-faint")}
      <style>${scoped}</style></defs>
    <rect class="e-bg" x="${-pad}" y="${spec.top}" width="${width + 2 * pad}" height="${height}"/>
    ${body.replaceAll("#ARROW", `#${prefix}-arrow`)}
  </svg>`;
  return { svg, key: key && keyMarkup(key, -pad, width + 2 * pad) };
}

export const renderEngineering = (model) => drawEngineering(model).svg;

// What a stage is about, in one sentence under the map; the whole runtime has a line of its own (wholeLine). The parts
// it adds are outlined on the map, and what it changes in each part is printed under the line (stageChanges).
export function stageLine(stage) {
  return stage ? esc(STAGE_CHANGES[stage].line) : "";
}

// The whole runtime's line, where the page opens: what the map shows, then how a stage and a lesson's number mark it,
// each after the icon the key gives that mark. The page calls a lesson's tab by its number, as the line over the map
// does. With those three rows it stands about as tall as a stage's line with its changes, so the room the line keeps,
// as tall as the tallest, holds words where the reader first sees it.
export function wholeLine(stages) {
  const row = (icon, lead, rest) => `<span class="map-line-change"><svg class="map-key-icon" width="${KEY_ICON.w}"
    height="${KEY_ICON.h}" viewBox="0 0 ${KEY_ICON.w} ${KEY_ICON.h}" overflow="visible" aria-hidden="true">${
    icon}</svg><span><b>${lead}</b> ${rest}</span></span>`;
  return `The whole runtime, as the course’s ${stages} stages build it.${
    row(NEW_KEY, "A stage", "shows the runtime as it stands after it, each part it adds outlined.")}${
    row(CHANGE_KEY, "A part it changes", "carries this mark, and the change is named under the stage’s sentence.")}${
    row(TAB_KEY(false), "A lesson number", "opens that lesson, and fills once you complete it.")}`;
}

// What a stage changes, one row for each part it changes, in the order the stage lists them: the change mark the map
// draws on that part, its name and its changes. A touch screen shows no title, so the rows say it in the page.
export function stageChanges(stage) {
  const changes = stage ? STAGE_CHANGES[stage].changes : [];
  return [...new Set(changes.map(([id]) => id))].map((id) => `<span class="map-line-change"><svg class="map-key-icon"
    width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><g class="e-change">${changeMark(8, 8, 7.5)}</g></svg><span><b>${
    esc(MAP_PARTS[id])}</b>: ${esc(changes.filter(([part]) => part === id).map(([, what]) => what).join("; "))}.</span></span>`)
    .join("");
}

// The home map. Given the curriculum's `groups`, it has an axis of the stages beside it that draws the map as it
// stands after each stage; `stage` is the group shown, or none for the whole runtime. A stage the map has reached
// is marked on the axis: every stage up to the one shown, or all of them for the whole runtime. The axis is as tall
// as the map's ground: it is told how much of the figure lies over the ground, in it and under it. A block of
// color stands behind the item shown, at row `--at`: one for each stage from 0, then the whole runtime.
export function renderRuntimeMap(lessons = [], { stage = null, groups = [], done = new Set(), phone = false } = {}) {
  const model = {
    id: "runtime",
    lessons,
    stage,
    done,
    phone,
    caption: "The loop calls the model and the tools; context decides what the model sees from the saved history.",
  };
  const stages = groups.filter((group) => group.id in STAGE_CHANGES);
  const shown = stage ? stages.findIndex((group) => group.id === stage) : stages.length;
  // A map with stages keeps a row of its key for what a stage marks, so choosing one never moves the page.
  const { svg: art, key } = drawEngineering({ ...model, staged: stages.length > 0 });
  const [, left, top, wide, total] = art.match(/viewBox="(\S+) (\S+) (\S+) (\S+)"/).map(Number);
  // The sentence under the map starts where the map's key starts, and opens on the stage's number as the axis shows it.
  // Under the sentence, what the stage changes in each part, as the mark on that part would say on hover.
  const said = (id) => id ? `<span class="map-line-n" aria-hidden="true">${stages.findIndex((group) => group.id === id) + 1}</span><span>${
    stageLine(id)}${stageChanges(id)}</span>` : `<span class="map-line-n is-end" aria-hidden="true"></span><span>${
    wholeLine(stages.length)}</span>`;
  const [, groundTop, ground] = art.match(/class="e-region is-ground" x="\S+" y="(\S+)" width="\S+" height="(\S+)"/).map(Number);
  // The axis ends on the whole runtime: a node after the last stage, reached only when the whole runtime is shown.
  const reached = shown + 1;
  // How many of a stage's lessons the reader has completed, after its name; a finished stage's count is in green. A
  // lesson counts by its number, as the sidebar's counter does: one taught in parts is completed when every part is.
  const count = (pages) => {
    const numbered = numberedLessons(pages);
    const finished = numbered.filter((unit) => unit.every((lesson) => done.has(lesson.id))).length;
    return numbered.length ? ` <span class="map-stage-count${finished === numbered.length ? " is-done" : ""}">${
      finished}/${numbered.length}<span class="sr-only"> completed</span></span>` : "";
  };
  const control = stages.length ? `<div class="map-stages" role="group" aria-label="Show the runtime after a stage"
      style="--over:${groundTop - top};--ground:${ground};--under:${total - ground - (groundTop - top)};--stages:${
        stages.length};--reached:${reached};--at:${shown};grid-template-rows:${groundTop - top}fr repeat(${stages.length + 1}, ${
        ground / (stages.length + 1)}fr) ${total - ground - (groundTop - top)}fr">
      ${stages.map((group, i) => `<button type="button"${i <= shown ? ' class="is-reached"' : ""} style="grid-row:${
        i + 2}" data-action="map-stage" data-stage="${esc(group.id)}"
        aria-pressed="${stage === group.id}"><span class="map-stage-n">${i + 1}</span>${esc(group.label)}${
          count(lessons.filter((lesson) => lesson.group === group.id))}</button>`).join("")}
      <button type="button"${stage ? "" : ' class="is-reached"'} style="grid-row:${stages.length + 2}" data-action="map-stage" data-stage=""
        aria-pressed="${!stage}"><span class="map-stage-n is-end" aria-hidden="true"></span>All${count(lessons)}</button>
      <span class="map-stage-box" aria-hidden="true"></span>
    </div>
    <div class="map-stage-line" style="--key-inset:${keyInset(left, wide)}"><p aria-live="polite" data-stage-line>${
      said(stage)}</p>${
      // Every stage's line, laid unseen under the one shown, so the row is as tall as the longest and nothing moves.
      [null, ...stages.map((group) => group.id)].map((id) =>
        `<p aria-hidden="true" data-line-of="${esc(id ?? "")}">${said(id)}</p>`).join("")}</div>` : "";
  return `<figure class="runtime-map${phone ? " is-phone" : ""}"${
    stage ? ` data-stage="${esc(stage)}"` : ""}>
    <div class="engineering-viewport" tabindex="0" aria-label="Agent runtime architecture diagram">
      ${art}</div>${key ?? ""}${control}</figure>`;
}
