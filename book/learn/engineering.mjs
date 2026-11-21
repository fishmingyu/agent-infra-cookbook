import { expandedFigure } from "./expanded-figures.mjs";
import { expandedDefaults } from "./expanded-models.mjs";
// Authored engineering figures: coordinates express topology, not a shared card layout.
import { asyncTasks } from "./async-schedule.mjs";
import { lessonNumber } from "./learning-path.mjs";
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
const LINE = 19; // baseline step of block body text
const LID = 10; // vertical room a store's lid takes from its content
const TOP = 96; // figures start below this line; the page heading names them
// Sizes of the small figure text, in figure units. The stylesheet and the layout metrics both read them.
const SIZE = { caps: 13, tag: 12.5, pill: 12.5, wire: 14, step: 11.5, legend: 14, label: 14.5 };

// Advance widths used for layout. Lab Mono is 0.6em wide; the sans table follows Lab Sans semibold, which sets about
// a twelfth narrower than the Arial metrics below.
function sansWidth(value, size) {
  let em = 0;
  for (const c of String(value)) {
    if (c === " ") em += 0.278;
    else if ("iljI.,:;'|!".includes(c)) em += 0.26;
    else if ("ftr()[]/-".includes(c)) em += 0.36;
    else if ("mwMW".includes(c)) em += 0.88;
    else if (c >= "A" && c <= "Z") em += 0.72;
    else em += 0.58;
  }
  return em * size * 0.92;
}
const monoWidth = (value, size, spacing = 0) => [...String(value)].length * (size * 0.6 + spacing);

// Break at spaces or after commas; split a token longer than a line. Continuation lines may be narrower.
function wrap(value, first, rest = first) {
  const lines = [];
  let line = "";
  const room = () => (lines.length ? rest : first);
  for (let word of String(value).split(/(?<=[ ,])/)) {
    if (line && (line + word).trimEnd().length > room()) {
      lines.push(line.trimEnd());
      line = "";
      word = word.trimStart();
    }
    while (word.trimEnd().length > room()) {
      const n = room();
      lines.push(word.slice(0, n));
      word = word.slice(n);
    }
    line += word;
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
}

function wrapSans(value, size, width) {
  const lines = [];
  let line = "";
  for (const word of String(value).split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && sansWidth(next, size) > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

// Geometry of the figure being built: the legend reads it, and the layout tests check it.
let layout = null;
const record = (key, item) => {
  if (layout) layout[key].push(item);
};

// Colours come from the page theme (scenes.css); the fallbacks keep an exported SVG light.
const style = `
  .e-bg{fill:var(--fig-bg,#ffffff)}
  .e-text{fill:var(--fig-ink,#14171c);font-family:"Lab Sans","Lab Sans Fallback",Arial,sans-serif}
  .e-mono{font-family:"Lab Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  .e-caps{fill:var(--fig-muted,#4a5261);font-size:${SIZE.caps}px;letter-spacing:.6px;font-weight:600}
  .e-region{fill:var(--fig-region,#3a4a66);fill-opacity:.075}
  .e-region.is-outside{fill:var(--fig-outside,#8a5300);fill-opacity:.1}
  .e-region.is-ground{fill:var(--fig-external,#f4f5f7);fill-opacity:1}
  .e-region.is-panel{fill:var(--fig-bg,#ffffff);fill-opacity:1;stroke:var(--fig-stroke,#c6ccd5);stroke-width:1}
  .e-shape{fill:var(--fig-node,#ffffff);stroke:var(--fig-stroke,#c6ccd5);stroke-width:1}
  .e-lid{fill:none;stroke:var(--fig-stroke,#c6ccd5);stroke-width:1}
  .k-external .e-shape{fill:var(--fig-external,#f4f5f7)}
  .e-tag{fill:var(--fig-muted,#4a5261);font-size:${SIZE.tag}px;letter-spacing:.5px;font-weight:600}
  .e-tag-code{fill:var(--fig-muted,#4a5261);font-size:11.5px}
  .e-name{fill:var(--fig-ink,#14171c);font-size:16px;font-weight:600}
  .part-mark{color:var(--fig-ink,#14171c)}.e-part{font-size:17px}
  .c-yours .e-shape{fill:var(--fig-you-pale,#ecf3ef);stroke:var(--fig-you-line,#a0c3ae)}
  .c-yours .part-mark{color:var(--fig-you,#2c7a4b)}
  .c-runs .e-shape{fill:var(--fig-model-pale,#eaeffa);stroke:var(--fig-model-line,#98b0e4)}
  .c-runs .part-mark{color:var(--fig-model,#1a4fc4)}
  .c-reach .e-shape{fill:var(--fig-tool-pale,#f6f0e8);stroke:var(--fig-tool-line,#d2b18c)}
  .c-reach .part-mark{color:var(--fig-tool,#9a5200)}
  .c-data .e-shape{fill:var(--fig-store-pale,#f2eff9);stroke:var(--fig-store-line,#bcade1)}
  .c-data .e-lid{stroke:var(--fig-store-line,#bcade1)}.c-data .part-mark{color:var(--fig-store,#6a48bd)}
  .c-loop .e-shape{fill:var(--fig-accent-pale,#e8eefb)}
  .c-loop .part-mark{color:var(--fig-accent-ink,#123a94)}.c-loop .e-part{fill:var(--fig-accent-ink,#123a94)}
  .c-outside .e-shape{fill:var(--fig-node,#ffffff)}.c-outside .e-part{fill:var(--fig-muted,#4a5261)}
  .e-body{fill:var(--fig-body,#4a5261);font-size:12.5px}
  .e-value{font-size:24px;font-weight:700}
  .tone-ok{fill:var(--fig-ok,#11703c)}.tone-bad{fill:var(--fig-danger,#b3261e)}
  .tone-muted{fill:var(--fig-faint,#616b7a)}
  .e-block{cursor:pointer}.e-block:hover .e-shape,.e-block:hover .e-lid{stroke:var(--fig-accent,#1a4fc4)}
  .e-block.is-active .e-shape,.e-block.is-active .e-lid{stroke:var(--fig-accent,#1a4fc4);stroke-width:1.7}
  .e-block.is-new .e-shape,.e-block.is-new .e-lid{stroke:var(--fig-accent,#1a4fc4);stroke-width:2}
  .e-change circle{fill:var(--fig-warn-pale,#fbf0da);stroke:var(--fig-warn,#8a5300);stroke-width:1}
  .e-change-text{fill:var(--fig-warn,#8a5300);font-size:14px;font-weight:600}
  .e-block.is-blocked .e-shape{stroke:var(--fig-danger,#b3261e);stroke-width:1.4;stroke-dasharray:5 4;
    fill:var(--fig-danger-pale,#fbe9e7)}
  .e-block.is-blocked .e-lid{stroke:var(--fig-danger,#b3261e)}
  .e-block[data-selected="true"] .e-shape{fill:var(--fig-accent-pale,#e8eefb);stroke:var(--fig-accent,#1a4fc4);
    stroke-width:2.4}
  .e-block.is-blocked[data-selected="true"] .e-shape{fill:var(--fig-danger-pale,#fbe9e7);stroke:var(--fig-danger,#b3261e)}
  .e-pill rect{fill:none;stroke:var(--fig-stroke,#c6ccd5)}.e-pill-text{fill:var(--fig-muted,#4a5261);
    font-size:${SIZE.pill}px;letter-spacing:.4px;font-weight:600}
  .e-pill.is-active rect{stroke:var(--fig-accent,#1a4fc4)}
  .e-pill.is-active .e-pill-text{fill:var(--fig-accent-ink,#123a94)}
  .e-pill.is-blocked rect{stroke:var(--fig-danger,#b3261e)}
  .e-pill.is-blocked .e-pill-text{fill:var(--fig-danger,#b3261e)}
  .e-badge rect{fill:var(--fig-node,#ffffff);stroke:var(--fig-stroke,#c6ccd5);stroke-width:1}
  .e-badge-text{fill:var(--fig-muted,#4a5261);font-size:10.5px;font-weight:700}
  .e-badge:hover rect,.e-badge:focus rect{stroke:var(--fig-accent,#1a4fc4)}
  .e-badge:hover .e-badge-text,.e-badge:focus .e-badge-text{fill:var(--fig-accent-ink,#123a94)}
  .e-badge-key{fill:var(--fig-node,#ffffff);stroke:var(--fig-stroke,#c6ccd5)}
  .e-route{fill:none;stroke:var(--fig-line,#8a93a1);stroke-width:1.2;stroke-linejoin:round;stroke-linecap:round}
  .e-route.is-active{stroke:var(--fig-accent,#1a4fc4);stroke-width:2}.e-route.is-policy{stroke-dasharray:5 4}
  .e-route.is-reply{stroke-dasharray:1.5 4}.e-route.is-blocked{stroke:var(--fig-danger,#b3261e);stroke-dasharray:4 4}
  .e-route.is-faint{stroke:var(--fig-faint-line,#e3e6eb)}
  .e-head{fill:var(--fig-line,#8a93a1)}.e-head.is-active{fill:var(--fig-accent,#1a4fc4)}
  .e-head.is-blocked{fill:var(--fig-danger,#b3261e)}.e-head.is-faint{fill:var(--fig-faint-line,#e3e6eb)}
  .e-joint{fill:var(--fig-line,#8a93a1)}.e-joint.is-active{fill:var(--fig-accent,#1a4fc4)}
  .e-wire-label{fill:var(--fig-muted,#4a5261);font-size:${SIZE.wire}px}
  .e-wire-label.is-active{fill:var(--fig-accent-ink,#123a94);font-weight:500}
  .e-wire-label.is-blocked{fill:var(--fig-danger,#b3261e)}.e-wire-label.is-faint{fill:var(--fig-faint,#616b7a)}
  .e-step{fill:var(--fig-bg,#ffffff);stroke:var(--fig-line,#8a93a1)}
  .e-step-text{fill:var(--fig-muted,#4a5261);font-size:${SIZE.step}px;font-weight:700}
  .is-active .e-step{stroke:var(--fig-accent,#1a4fc4)}.is-active .e-step-text{fill:var(--fig-accent-ink,#123a94)}
  .is-blocked .e-step{stroke:var(--fig-danger,#b3261e)}.is-faint .e-step{stroke:var(--fig-faint-line,#e3e6eb)}
  .is-faint .e-step-text{fill:var(--fig-faint,#616b7a)}
  .e-step.is-crash{stroke:var(--fig-danger,#b3261e)}
  .e-callout-bar{fill:var(--fig-stroke,#c6ccd5)}.e-callout-bar.is-accent{fill:var(--fig-accent,#1a4fc4)}
  .e-note{fill:var(--fig-ink,#14171c);font-size:14.5px}.e-legend{fill:var(--fig-muted,#4a5261);font-size:${SIZE.legend}px}

  .e-label{fill:var(--fig-muted,#4a5261);font-size:${SIZE.label}px}.e-sub{fill:var(--fig-muted,#4a5261)}
  .e-small{font-size:11.5px;letter-spacing:.4px}.e-muted-text{fill:var(--fig-faint,#616b7a)}
  .e-active-text{fill:var(--fig-accent-ink,#123a94);font-weight:600}.e-danger-text{fill:var(--fig-danger,#b3261e)}
  .e-divider{stroke:var(--fig-faint-line,#e3e6eb);stroke-width:1}
  .e-life{stroke:var(--fig-stroke,#c6ccd5);stroke-width:1;stroke-dasharray:2 5}
  .e-band{fill:var(--fig-region,#3a4a66);fill-opacity:.05}
  .e-activation{fill:var(--fig-node,#ffffff);stroke:var(--fig-stroke,#c6ccd5)}
  .e-activation.is-active{fill:var(--fig-accent-pale,#e8eefb);stroke:var(--fig-accent,#1a4fc4)}
  .e-activation.is-faint{stroke:var(--fig-faint-line,#e3e6eb)}
  .e-row-highlight{fill:var(--fig-accent,#1a4fc4);fill-opacity:.07}
  .e-ring{fill:none;stroke:var(--fig-accent,#1a4fc4);stroke-width:2.4;stroke-linejoin:round}
  .e-chevron{fill:none;stroke:var(--fig-accent,#1a4fc4);stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
  .e-pulse{fill:var(--fig-accent,#1a4fc4)}
  .e-bar-text{fill:#14171c;font-size:12px;font-weight:600}
  .e-bar-faint{fill:none;stroke:var(--fig-line,#8a93a1);stroke-dasharray:4 4}
  .e-strip{fill:none;stroke:var(--fig-stroke,#c6ccd5)}
  .e-history{fill:#9ec1e6}.e-older{fill:#cfdcec}.e-tools{fill:#dfe3e9}.e-output{fill:#efd9a9}
  .e-summary{fill:url(#PREFILL)}.e-overflow{fill:url(#HATCH)}
  .e-bar-gap{stroke:var(--fig-bg,#ffffff);stroke-width:2}
  .e-projection{fill:var(--fig-accent,#1a4fc4);fill-opacity:.06;stroke:var(--fig-accent,#1a4fc4);stroke-opacity:.35;
    stroke-dasharray:3 4}
  .e-window{fill:none;stroke:var(--fig-ink,#14171c);stroke-width:1.2}
  .e-window.is-blocked{stroke:var(--fig-danger,#b3261e)}
  .e-hatch-line{stroke:#14171c;stroke-opacity:.35}
  .e-chart-grid{stroke:var(--fig-faint-line,#e3e6eb);stroke-width:1}
  .e-critical{fill:none;stroke:var(--fig-ink,#14171c);stroke-width:1.5}
  .e-cell-pass{fill:var(--fig-ok-pale,#e3f3e9);stroke:var(--fig-ok,#11703c)}
  .e-cell-fail{fill:var(--fig-danger-pale,#fbe9e7);stroke:var(--fig-danger,#b3261e)}
  .e-cell-error{fill:none;stroke:var(--fig-line,#8a93a1);stroke-dasharray:4 3}
  .e-glyph-pass{fill:var(--fig-ok,#11703c);font-size:20px;font-weight:600}
  .e-glyph-fail{fill:var(--fig-danger,#b3261e);font-size:20px;font-weight:600}
  .e-bracket{fill:none;stroke:var(--fig-line,#8a93a1);stroke-width:1.2}
  .e-crash{stroke:var(--fig-danger,#b3261e);stroke-width:1.6;stroke-dasharray:6 4}
  .e-now{stroke:var(--fig-accent,#1a4fc4);stroke-width:1.6}
  .e-lane{stroke:var(--fig-stroke,#c6ccd5);fill:none}.e-idle{fill:none;stroke:var(--fig-line,#8a93a1);
    stroke-width:.8;stroke-dasharray:3 3}
  .e-decode{fill:var(--fig-ink,#14171c)}.e-decode-text{fill:var(--fig-bg,#ffffff);font-size:12px;font-weight:700}
  .e-request{fill:var(--fig-line,#8a93a1)}.e-call-label{fill:#14171c;font-size:11.5px;font-weight:600}
  .e-barrier{stroke:var(--fig-outside,#8a5300);stroke-dasharray:2 3}.e-selected-row{fill:var(--fig-accent,#1a4fc4);fill-opacity:.06;
    stroke:var(--fig-accent,#1a4fc4);stroke-opacity:.4}
  @media (prefers-reduced-motion: reduce){.e-pulse{display:none}}
`;

function text(x, y, lines, cls = "e-body", anchor = "start", step = 21) {
  return `<text class="e-text ${cls}" x="${x}" y="${y}" text-anchor="${anchor}">${(Array.isArray(lines)
    ? lines
    : [lines]
  )
    .map((s, i) => `<tspan x="${x}" dy="${i ? step : 0}">${esc(s)}</tspan>`)
    .join("")}</text>`;
}

// Free text whose box the layout checks treat like a wire label.
function caption(x, y, value, cls = "e-label", anchor = "start", size = SIZE.label, owner = "") {
  const w = sansWidth(value, size);
  const left = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x;
  record("labels", { x: left, y: y - size, w, h: size + 4, text: value, owner });
  return text(x, y, value, cls, anchor);
}

// A tinted region; "outside" marks systems beyond the process. Its name sits inside the top-left corner, or
// labelX units from the left edge. look "ground" fills it with the inset colour and look "panel" draws a plain
// outlined panel, so a panel can sit on a ground without the tints mixing.
function boundary(x, y, w, h, label, outside = false, options = {}) {
  // A region's name stands at its top: at the left, or with `align` in the middle or at the right.
  const { look = "", labelX = 18, align = "start" } = options;
  const title = label.toUpperCase();
  const cls = look ? ` is-${look}` : outside ? " is-outside" : "";
  const wide = sansWidth(title, SIZE.caps) + title.length * 1.3;
  const at = align === "middle" ? x + w / 2 : align === "end" ? x + w - labelX : x + labelX;
  const left = align === "middle" ? at - wide / 2 : align === "end" ? at - wide : at;
  record("groups", { x, y, w, h, label });
  record("labels", { x: left, y: y + 12, w: wide, h: SIZE.caps + 3, text: title });
  return `<rect class="e-region${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="12"/>
    ${text(at, y + 24, title, "e-caps", align)}`;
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

// Body entries are strings or { text, tone } with tone "ok", "bad" or "muted". Long entries wrap.
// A block with a title alone centres it.
function block(id, x, y, w, h, title, body = [], options = {}) {
  const {
    part = id,
    tag = "",
    status = "",
    active = false,
    blocked = false,
    href = "",
    kind = "process",
    lessons = [],
    maxLines = Infinity,
    value = "",
    align = "",
  } = options;
  const top = y + (kind === "store" ? LID : 0);
  const chars = Math.floor((w - 32) / 7.5);
  let lines = [];
  for (const entry of body) {
    const { text: content, tone = "" } = typeof entry === "object" ? entry : { text: entry };
    wrap(content, chars, chars - 2).forEach((line, i) => lines.push({ line, tone, indent: i > 0 }));
  }
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    const last = lines.at(-1);
    last.line = `${last.line.slice(0, chars - (last.indent ? 3 : 1))}…`;
  }
  const centred = !tag && !lines.length && !status && !value;
  const codeTag = /[a-z]/.test(tag);
  const middle = centred && align !== "start";
  const nameY = centred ? (top + y + h) / 2 + 5 : top + (tag ? 42 : 27);
  const bodyY = nameY + 24;
  const need = (lines.length ? bodyY + (lines.length - 1) * LINE + 13 : nameY + 14) - y + (status ? 22 : 0);
  record("boxes", {
    id,
    x,
    y,
    w,
    h,
    kind,
    active,
    blocked,
    need,
    width:
      Math.max(
        sansWidth(title, 16) + (value ? sansWidth(value, 24) + 16 : 0),
        tag ? (codeTag ? monoWidth(tag, 11.5) : sansWidth(tag, SIZE.tag) + tag.length * 1.1) : 0,
      ) + 32,
  });
  const tspans = lines
    .map(
      ({ line, tone, indent }, i) =>
        `<tspan x="${x + 16 + (indent ? 15 : 0)}" y="${bodyY + i * LINE}"${tone ? ` class="tone-${tone}"` : ""}>${esc(
          line,
        )}</tspan>`,
    )
    .join("");
  const state = blocked ? "is-blocked" : active ? "is-active" : "";
  const pill = status ? sansWidth(status, SIZE.pill) + status.length * 0.8 + 16 : 0;
  const content = `<g class="e-block k-${kind} ${state}" data-scene-node="${esc(part)}" data-component="${esc(id)}">
    ${shape(kind, x, y, w, h)}
    ${tag ? text(x + 16, top + 22, tag, codeTag ? "e-tag-code e-mono" : "e-tag") : ""}
    ${text(middle ? x + w / 2 : x + 16, nameY, title, "e-name", middle ? "middle" : "start")}
    ${value ? text(x + w - 16, nameY + 3, value, `e-value ${active ? "e-active-text" : "e-muted-text"}`, "end") : ""}
    ${lines.length ? `<text class="e-text e-body e-mono">${tspans}</text>` : ""}
    ${
      status
        ? `<g class="e-pill ${state}"><rect x="${x + w - 12 - pill}" y="${y + h - 29}" width="${pill}" height="18"
          rx="9"/>${text(x + w - 12 - pill / 2, y + h - 16.5, status, "e-pill-text", "middle")}</g>`
        : ""
    }
  </g>`;
  if (lessons.length) record("badges", id);
  const badges = lessons
    .map((lesson, i) => {
      const bx = x + w - 12 - (lessons.length - i) * 30 + 4;
      record("labels", { x: bx, y: y - 9, w: 26, h: 18, text: lesson.n, owner: id });
      return `<a class="e-badge" href="#/lesson/${esc(lesson.id)}/0"
        aria-label="Question ${esc(lesson.n)}: ${esc(lesson.title)}"><title>Question ${esc(lesson.n)} · ${esc(
          lesson.title,
        )}</title><rect x="${bx}" y="${y - 9}" width="26" height="18" rx="9"/>
        ${text(bx + 13, y + 4, lesson.n, "e-badge-text", "middle")}</a>`;
    })
    .join("");
  return (href ? `<a href="${href}">${content}</a>` : content) + badges;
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
  record("wires", { active, policy, blocked, reply });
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

function note(x, y, label, body, accent = false, w = WIDTH - 2 * x) {
  const lines = (Array.isArray(body) ? body : [body]).flatMap((line) => wrapSans(line, 13.5, w - 24));
  const h = 32 + lines.length * 20;
  record("notes", { x, y, w, h });
  return `<g class="e-callout"><rect class="e-callout-bar ${accent ? "is-accent" : ""}" x="${x}" y="${y}" width="2.5"
    height="${h}" rx="1.25"/>
    ${text(x + 18, y + 16, label.toUpperCase(), "e-caps")}
    ${text(x + 18, y + 38, lines, "e-note", "start", 20)}</g>`;
}

const KINDS = {
  process: "runtime component",
  external: "external system",
  store: "storage",
  gate: "check or policy gate",
  data: "payload or record",
};

// The line styles and component kinds this figure draws, wrapped onto as many rows as needed.
// `key.skip` names component kinds a figure does not key, `key.rule: false` leaves out the line above the keys,
// `key.call` renames the plain line, and `key.columns` sets every key on that many equal columns, row under row.
// Where a figure's key starts, from the figure's left edge.
const KEY_LEFT = 35;
function legend(found, top, activeLabel = "observed path", width = WIDTH, key = {}) {
  const items = [];
  const lineIcon = (cls, marker) =>
    `<path class="e-route ${cls}" d="M0 7H24"${marker ? ` marker-end="url(#ARROW${marker})"` : ""}/>`;
  const wires = found.wires;
  if (wires.some((w) => w.active) || found.boxes.some((b) => b.active))
    items.push([lineIcon("is-active", "-ACTIVE"), activeLabel]);
  if (wires.some((w) => !w.policy && !w.reply && !w.blocked)) items.push([lineIcon("", ""), key.call || "data / call"]);
  if (wires.some((w) => w.reply)) items.push([lineIcon("is-reply", ""), "reply"]);
  if (wires.some((w) => w.policy)) items.push([lineIcon("is-policy", ""), "policy / notification"]);
  if (wires.some((w) => w.blocked) || found.boxes.some((b) => b.blocked))
    items.push([lineIcon("is-blocked", "-BLOCKED"), "refused / failed"]);
  const kinds = new Set(found.boxes.map((b) => b.kind));
  for (const [kind, label] of Object.entries(KINDS).filter(([kind]) => !(key.skip || []).includes(kind)))
    // A key is drawn as its kind is in the figure, fill included: an outside system is grey, a runtime part white.
    if (kinds.has(kind)) items.push([`<g class="k-${kind}">${shape(kind, 0, 0, 22, 15)}</g>`, label]);
  // A lesson's tab is keyed as it looks on a part: a pill with a number in it.
  if (found.badges.length)
    items.push([`<rect class="e-badge-key" x="0" y="0" width="22" height="15" rx="7.5"/>${
      text(11, 11, "01", "e-badge-text", "middle")}`, "lesson"]);
  // A figure that colours its parts keys each colour, on a row after the others.
  const first = items.length;
  for (const [colour, label] of key.colours || [])
    items.push([`<g class="c-${colour}"><rect class="e-shape" x="0" y="0" width="22" height="15" rx="4"/></g>`, label]);
  if (!items.length) return { markup: "", height: 0, text: "" };
  let x = KEY_LEFT,
    row = 0;
  const step = key.columns ? (width - 70) / key.columns : 0;
  const parts = items.map(([icon, label], index) => {
    const w = step || 32 + sansWidth(label, SIZE.legend) + 24;
    if (x + w > width - 34 || (index === first && index > 0)) {
      x = KEY_LEFT;
      row += 1;
    }
    const place = `translate(${x} ${top + 16 + row * 24})`;
    const markup = `<g transform="${place}">${icon}${text(32, 12, label, "e-legend")}</g>`;
    x += w;
    return markup;
  });
  return {
    markup: `${key.rule === false ? "" : `<path class="e-divider" d="M35 ${top}H${width - 35}"/>`}${parts.join("")}`,
    height: 28 + (row + 1) * 24,
    text: items.map(([, label]) => label).join(", "),
  };
}

const ORDER = [
  "messages",
  "system",
  "tools",
  "loop",
  "stream",
  "output",
  "sessions",
  "compaction",
  "branches",
  "retrieval",
  "memory",
  "revisions",
  "hooks",
  "skills",
  "mcp",
  "safety",
  "capabilities",
  "sandbox",
  "discovery",
  "program",
  "async",
  "subagents",
  "coordination",
  "planning",
  "durable",
  "approvals",
  "background",
  "workspace",
  "testloop",
  "commands",
  "checkpoints",
  "eval",
  "trajectory",
  "audit",
  "metrics",
  "budget",
  "tracing",
];

// Which part of the runtime each lesson is about. The home map hangs a lesson's numbered tab on its part, and a
// lesson's page names that part at its top, as a link back to the map.
export const PART_LESSONS = {
  interface: ["background", "eval", "trajectory", "audit", "metrics", "tracing"],
  multi: ["subagents", "coordination"],
  loop: ["loop", "planning", "testloop"],
  context: ["system", "compaction", "skills"],
  session: ["messages", "sessions", "branches", "durable", "approvals"],
  client: ["request", "stream", "output", "budget"],
  tools: ["tools", "safety", "capabilities", "discovery", "program", "async", "workspace", "checkpoints"],
  mcp: ["mcp"],
  hooks: ["hooks"],
  memory: ["retrieval", "memory", "revisions"],
  sandbox: ["sandbox", "commands"],
};
// What each stage of the course adds to the runtime and what it changes in a part already there, by the curriculum's
// group ids in course order. Every part on the home map, the systems outside included, is added by exactly one
// stage; the map drawn at a stage shows the parts added up to it.
export const STAGE_CHANGES = {
  basics: { line: "One loop: ask the model, run the tools, ask again.",
    adds: ["interface", "loop", "context", "session", "client", "tools", "provider", "world"], changes: [] },
  context: { line: "The conversation is saved and kept within one request, and chosen facts outlast it.",
    adds: ["memory"], changes: [["session", "saved outside the process; a restart reads it back"],
      ["session", "branches from an earlier message"], ["context", "a summary is sent in place of old turns"]] },
  extensions: { line: "Your code and other programs join the same loop.", adds: ["hooks", "mcp", "servers"],
    changes: [["context", "skills listed, their text loaded when asked"]] },
  safety: { line: "A call is decided before it runs, and bounded while it runs.", adds: ["sandbox"],
    changes: [["tools", "approval and permissions decide before a call runs"]] },
  "tools-at-scale": { line: "No new part: more tools and more calls, with less in each request.", adds: [],
    changes: [["tools", "found by a search, called from a program, or run in the background"]] },
  "multi-agent": { line: "More runs of the same picture.", adds: ["multi"], changes: [] },
  "long-running": { line: "No new part: a run checks its steps and outlives a crash.", adds: [],
    changes: [["loop", "plans with checks"], ["session", "a run journal for crash recovery and pending approvals"]] },
  coding: { line: "No new part: the agent edits files and runs their tests in the sandbox.",
    adds: [], changes: [["world", "a workspace read by line ranges and changed by exact text"]] },
  evaluation: { line: "Many runs from outside, scored by what they did.", adds: [],
    changes: [["interface", "trials, graders, a score and a trace of each run"],
      ["client", "each request reserved in an allowance shared by every run"]] },
};
// The name each part of the home map carries.
export const MAP_PARTS = { interface: "Interface", multi: "Multi-Agent", loop: "Loop", context: "Context",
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
// mark at its corner. The first stage adds every part it shows, so it outlines none.
function architecture(lessons = [], stage = null) {
  const ids = lessons.length ? lessons.map((l) => l.id) : ORDER;
  const reached = stage ? STAGES.slice(0, STAGES.indexOf(stage) + 1) : STAGES;
  const present = new Set(reached.flatMap((group) => STAGE_CHANGES[group].adds));
  const has = (...parts) => parts.every((id) => present.has(id));
  const fresh = new Set(stage && stage !== STAGES[0] ? STAGE_CHANGES[stage].adds : []);
  const changed = new Set(stage ? STAGE_CHANGES[stage].changes.map(([id]) => id) : []);
  const taught = (q) => !stage || !lessons.length || reached.includes(lessons[ids.indexOf(q)]?.group);
  const open = (id) => `#/lesson/${id}/0`;
  const W = 184,
    H = 54;
  const TAB = { w: 22, step: 25 }; // a lesson's tab on a part's top edge, and the distance to the next one
  const col = { L: 44, M: 320, R: 596 };
  const mid = { L: col.L + W / 2, M: col.M + W / 2, R: col.R + W / 2 };
  const row = { a: 226, b: 408, out: 614 };
  const d = 5; // half the gap between a call and its reply

  // A part: its name opens its own question, and each numbered tab opens a question built on it.
  const part = (id, x, y, name, sub, options = {}) => {
    const { kind = "process", lesson = "", questions = [], tabs = "right", inset = 12, family = "",
      active = false, minor = false, edge = "", w = W, h = H } = options;
    if (!present.has(id)) return "";
    const lid = kind === "store" ? LID : 0;
    const cx = x + w / 2;
    const nameY = y + lid + (h - lid) / 2 + 5 - (sub ? 10 : 0);
    // A part of the runtime has a mark before its name; the two are centred together.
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
        return { id: q, n: n.replace(/-[a-z]$/, ""), title: lesson?.short || lesson?.title || q, unit };
      })
      .reduce((tabs, tab) => {
        const same = tabs.find((item) => item.n === tab.n);
        if (same) same.title = tab.unit || same.title;
        else tabs.push(tab);
        return tabs;
      }, []);
    if (asked.length) record("badges", id);
    const badges = asked
      .map((q, i) => {
        const bx = tabs === "split"
          ? x + i * (w - TAB.w) / Math.max(1, asked.length - 1)
          : tabs === "left" ? x + inset + i * TAB.step : x + w - inset - (asked.length - i) * TAB.step + TAB.step - TAB.w;
        record("labels", { x: bx, y: y - 9, w: TAB.w, h: 18, text: q.n, owner: id });
        return `<a class="e-badge" href="${open(q.id)}" aria-label="Lesson ${esc(q.n)}: ${esc(q.title)}">
        <title>Lesson ${esc(q.n)} · ${esc(q.title)}</title>
        <rect x="${bx}" y="${y - 9}" width="${TAB.w}" height="18" rx="9"/>
        ${text(bx + TAB.w / 2, y + 4, q.n, "e-badge-text", "middle")}</a>`;
      })
      .join("");
    // A part the stage changes carries a small mark at its top right corner, clear of the tabs on that edge.
    if (changed.has(id)) record("labels", { x: x + w - 8, y: y - 10, w: 16, h: 16, text: "~", owner: id });
    const altered = changed.has(id)
      ? `<g class="e-change"><circle cx="${x + w}" cy="${y - 2}" r="8"/>${text(x + w, y + 2.5, "~", "e-change-text", "middle")}</g>`
      : "";
    const body = `<g class="e-block k-${kind} ${family ? `c-${family}` : ""} ${active ? "is-active" : ""}${
      fresh.has(id) ? " is-new" : ""}${changed.has(id) ? " is-changed" : ""}" data-scene-node="${esc(id)}"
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
  const across = (left, right, y, call, reply) => [
    wire(
      [
        [left, y - d],
        [right - 2, y - d],
      ],
      call,
      { x: (left + right) / 2, y: y - d - 7, anchor: "middle" },
    ),
    wire(
      [
        [right, y + d],
        [left + 2, y + d],
      ],
      reply,
      { x: (left + right) / 2, y: y + d + 17, anchor: "middle", reply: true },
    ),
  ];
  const run = row.b - 48;
  const leave = col.L + W - 8; // where the loop's lines to the session and to tools leave it
  const exit = mid.L; // where the loop's lines to tools leave it, left of the hooks
  const enter = mid.M + 30; // where the loop's lines enter tools, clear of its tabs
  const gate = 38;
  const runtime = { x: 20, y: 96, w: 784, h: 474 };
  const bottom = runtime.y + runtime.h;
  const over = 24; // a smaller part sits this far above the part it belongs to
  const SMALL = 112; // the width of every smaller part; a line to one meets it at its middle
  const stub = (x) => wire([[x, row.a], [x, row.a - over]], "", { arrow: false });
  return {
    title: "One loop, and what it reaches.",
    subtitle: "The parts that carry a run, and the lessons about each",
    width: 824,
    // The ground reaches this far past the parts' width on each side, and the figure starts at the ground's top:
    // what stands nearest each of the ground's four edges is 40 from it (at the top, the tabs on the interface).
    pad: 20,
    top: 23,
    height: 712,
    kind: "System architecture",
    activeLabel: "agent loop",
    // The regions are named on the figure and the parts are told apart by colour, so only the lines, storage and
    // a lesson's tab are keyed.
    key: {
      skip: ["process", "external"],
      rule: false,
      call: "call",
      columns: 5,
      // Every key is a noun or two, in lower case.
      colours: [["runs", "control"], ["data", "conversation"], ["reach", "outside access"], ["yours", "your code"]],
    },
    groups: [
      boundary(-20, 23, 864, 679, "Outside", false, { look: "ground", align: "end" }),
      // The interface covers the panel's top-left corner, so the panel's name sits to its right.
      boundary(runtime.x, runtime.y, runtime.w, runtime.h, "Agent runtime", false, { look: "panel", align: "middle" }),
    ],
    nodes: [
      // The interface and the sandbox sit on the runtime's edge: one is where a run comes in, the other where
      // a tool reaches out.
      part("interface", col.L, runtime.y - 24, "Interface", "", {
        family: "yours",
        edge: "Agent runtime",
        h: 48,
        questions: PART_LESSONS.interface,
      }),
      // Several agents working together. No line: it is not one part of a run but more runs of this picture.
      part("multi", col.R, 128, "Multi-Agent", "", {
        family: "runs",
        lesson: "subagents",
        w: W,
        h: 48,
        questions: PART_LESSONS.multi,
      }),
      part("loop", col.L, row.a, "Loop", "", {
        family: "loop",
        lesson: "loop",
        active: true,
        tabs: "left",
        inset: 34,
        questions: PART_LESSONS.loop,
      }),
      part("context", col.M, row.a, "Context", "", {
        family: "data",
        lesson: "compaction",
        tabs: "left",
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
        questions: PART_LESSONS.client,
      }),
      part("tools", col.M, row.b, "Tools", "", {
        family: "reach",
        lesson: "tools",
        tabs: "left",
        questions: PART_LESSONS.tools,
      }),
      part("mcp", col.R, row.b, "MCP Client", "", { family: "reach", lesson: "mcp", questions: PART_LESSONS.mcp }),
      // Smaller parts sit above the part they belong to; the sandbox sits on the line it checks.
      part("hooks", col.L + W - SMALL, row.a - over - 40, "Hooks", "", {
        family: "yours", lesson: "hooks", questions: PART_LESSONS.hooks, minor: true, w: SMALL, h: 40,
      }),
      part("memory", col.M + W - SMALL, row.a - over - 44, "Memory", "", {
        kind: "store", family: "data", lesson: "memory", questions: PART_LESSONS.memory, minor: true, w: SMALL, h: 44,
      }),
      part("sandbox", mid.M - SMALL / 2, bottom - gate / 2, "Sandbox", "", {
        family: "reach",
        minor: true,
        edge: "Agent runtime",
        lesson: "sandbox",
        questions: PART_LESSONS.sandbox,
        tabs: "split",
        w: SMALL,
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
        "save each step",
        { x: mid.M, y: row.a + H + 21, anchor: "middle" },
      )] : []),
      ...(has("context", "loop") ? [wire(
        [
          [col.M, row.a + H / 2],
          [col.L + W + 2, row.a + H / 2],
        ],
        "model's view",
        { x: (col.L + W + col.M) / 2, y: row.a + H / 2 - 7, anchor: "middle" },
      )] : []),
      ...(has("session", "context") ? [wire(
        [
          [col.M + W, row.a + H / 2],
          [col.R - 2, row.a + H / 2],
        ],
        "selects from",
        { x: (col.M + W + col.R) / 2, y: row.a + H / 2 - 7, anchor: "middle" },
      )] : []),
      ...(has("loop", "client") ? down(mid.L - 40, row.a + H, row.b, "request", "response", row.b - 14, true) : []),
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
      ...(has("tools", "mcp") ? across(col.M + W, col.R, row.b + H / 2, "execute", "result") : []),
      ...(has("client", "provider") ? down(mid.L, row.b + H, row.out, "request", "response", row.b + H + 26) : []),
      // Before the sandbox, Tools reaches the systems below directly; once it is there, the sandbox is the way out.
      ...(has("sandbox", "world")
        ? [...down(mid.M, row.b + H, bottom - gate / 2, "access", "data", 516),
          wire([[mid.M, bottom + gate / 2], [mid.M, row.out]], "", { arrow: false })]
        : has("tools", "world") ? down(mid.M, row.b + H, row.out, "access", "data", 516) : []),
      ...(has("mcp", "servers") ? down(mid.R, row.b + H, row.out, "execute", "result", row.b + H + 26) : []),
      ...(has("hooks", "loop") ? [stub(col.L + W - SMALL / 2)] : []),
      ...(has("memory", "context") ? [stub(col.M + W - SMALL / 2)] : []),
    ],
  };
}

function durability(m) {
  const r = m.result?.recovery;
  const at = Number(m.settings.crashAt);
  const xs = [190, 600, 1010];
  const cut = [0, 245, 310, 410, 475, 540][at];
  const observed = !!r;
  const rows = [
    [1, 220, 600, 190, "1 · commit original intent", "intent"],
    [2, 285, 600, 190, "2 · admit an attempt", "attempt"],
    [3, 345, 600, 1010, "3 · execute operation_id", "backend"],
    [3, 390, 1010, 600, "backend receipt", "backend"],
    [4, 455, 600, 190, "4 · commit checked result", "result"],
    [5, 520, 600, 190, "5 · publish complete batch", "history"],
  ];
  const wires = rows.map(([step, y, from, to, label]) =>
    wire(
      [
        [from, y],
        [to, y],
      ],
      label,
      { active: observed && step <= at, faint: observed && step > at, side: "above" },
    ),
  );
  wires.push(
    wire(
      [
        [310, 720],
        [435, 720],
      ],
      "inspect",
      { active: observed },
    ),
    wire(
      [
        [655, 720],
        [900, 720],
      ],
      "yes · cached",
      { active: !!r?.cached },
    ),
    wire(
      [
        [545, 765],
        [545, 860],
      ],
      "no",
      { x: 565, y: 805, active: observed && !r?.cached },
    ),
    wire(
      [
        [435, 910],
        [310, 910],
      ],
      "no",
      { active: !!r?.interrupted, blocked: !!r?.interrupted },
    ),
    wire(
      [
        [655, 910],
        [900, 910],
      ],
      "yes / first attempt",
      { active: !!r?.retry },
    ),
  );
  return {
    title: "Recover durable knowledge across the external-effect gap",
    subtitle: "Journal, worker and backend commit independently · workload inspired by Pi Durable",
    kind: "Crash timeline and recovery decision tree",
    height: 1160,
    groups: [],
    nodes: [
      block("journal", 65, 110, 250, 60, "SQLite task journal", [], { kind: "store", part: "intent" }),
      block("worker", 475, 110, 250, 60, "Worker process", [], { part: "attempt" }),
      block("external", 885, 110, 250, 60, "External backend", [], { kind: "external", part: "backend" }),
      block("published", 55, 555, 280, 55, "Whole conversation batch", [], {
        kind: "data",
        part: "history",
        active: observed && at >= 5,
      }),
      block("reopen", 45, 680, 265, 80, "Reopen the same database", ["input job-41 · original call"], {
        kind: "store",
        part: "intent",
        active: observed,
      }),
      block("saved", 435, 680, 220, 85, "Saved result?", [], { kind: "gate", part: "result", active: !!r?.cached }),
      block("reuse", 900, 680, 255, 85, "Reuse checked result", ["handler does not run"], {
        kind: "data",
        part: "result",
        active: !!r?.cached,
      }),
      block("safe", 435, 860, 220, 112, "Replay permitted?", ["original + current consent", "attempt budget remains"], {
        kind: "gate",
        part: "replay",
        active: !!r?.retry,
      }),
      block("unknown", 45, 860, 265, 112, "Interrupted", ["external effect unknown", "inspect before deciding"], {
        kind: "data",
        part: "replay",
        blocked: !!r?.interrupted,
      }),
      block(
        "retry",
        900,
        860,
        255,
        112,
        "Run the attempt",
        ["current guards + approval", "same backend operation_id"],
        { part: "backend", active: !!r?.retry },
      ),
    ],
    wires,
    behind: true,
    extra:
      xs.map((x) => `<path class="e-life" d="M${x} 175V570"/>`).join("") +
      (observed
        ? `<path class="e-crash" d="M40 ${cut}H1160"/>` +
          caption(40, cut + 19, `WORKER EXITS · after ${r.stages[at - 1]}`, "e-danger-text e-small")
        : "") +
      caption(
        45,
        645,
        observed
          ? `Recovery: ${r.decision} · backend effects ${r.after.effects}`
          : "Choose a crash boundary, then run the recovery experiment.",
        "e-label",
      ) +
      note(
        45,
        1030,
        "Two transaction boundaries",
        [
          "Input request_id prevents duplicate admission. Backend operation_id prevents duplicate effects only when enforced there.",
          "The journal cannot atomically commit a remote effect. An intent or memo is not proof that the effect happened.",
        ],
        true,
      ),
  };
}

function asynchrony(m) {
  const schedules = m.result?.schedules || [];
  const tasks = asyncTasks(m.settings);
  const job = (id) => tasks.find((t) => t.id === id);
  const labels = { html: "H", xls: "X", style: "T", pdf: "P", contacts: "F", send: "S" };
  const names = [
    "Sequential",
    "Batch-parallel barrier",
    "Token-level async · model",
    "Turn-boundary async · repository",
  ];
  const descriptions = [
    "One call → execute → receive before continuing.",
    "Decode a batch, execute together, wait for every result.",
    "Dispatch complete calls; receive results at safe call boundaries.",
    "Dispatch after the response; any completed result may enter the next request.",
  ];
  const max = Math.ceil(Math.max(50, ...schedules.map((s) => s.total)) / 5) * 5;
  const left = 160,
    width = 975,
    scale = width / max;
  const px = (time) => left + time * scale;
  const layers = [];
  layers.push(
    `<rect class="e-decode" x="35" y="112" width="16" height="14"/>` +
      text(60, 124, "Call-token generation", "e-label") +
      `<rect x="300" y="112" width="16" height="14" fill="#91c3f6"/>` +
      text(325, 124, "Function execution", "e-label") +
      `<rect x="545" y="112" width="16" height="14" fill="url(#PREFILL)"/>` +
      text(570, 124, "Result prefill", "e-label") +
      `<rect class="e-request" x="745" y="112" width="16" height="14"/>` +
      text(770, 124, "Request overhead", "e-label") +
      `<rect class="e-idle" x="955" y="112" width="16" height="14"/>` +
      text(980, 124, "Resource idle", "e-label"),
  );
  const tick = max <= 60 ? 5 : 10;
  const axis = 950;
  const grid = (from, to) =>
    Array.from(
      { length: max / tick + 1 },
      (_, i) => `<path class="e-chart-grid" d="M${px(i * tick)} ${from}V${to}"/>`,
    ).join("");
  for (let t = 0; t <= max; t += tick) layers.push(text(px(t), axis, t, "e-label e-small", "middle"));
  for (let i = 0; i < 4; i++) {
    const top = 178 + i * 190,
      llmY = top + 34,
      execY = top + 92;
    const schedule = schedules[i];
    const selected = schedule && m.settings.focus === schedule.mode;
    if (selected)
      layers.push(`<rect x="25" y="${top - 26}" width="1150" height="186" rx="6"
      class="e-selected-row"/>`);
    layers.push(text(35, top, `0${i + 1}  ${names[i]}`, selected ? "e-name e-active-text" : "e-name"));
    layers.push(text(35 + sansWidth(`0${i + 1}  ${names[i]}`, 17) + 18, top, descriptions[i], "e-label e-muted-text"));
    if (schedule)
      layers.push(
        text(
          1160,
          top,
          `total ${schedule.total.toFixed(2)} · idle ${schedule.idle.toFixed(2)}`,
          "e-label e-small",
          "end",
        ),
      );
    layers.push(
      `<g data-scene-node="llm">${text(35, llmY + 18, "LLM", "e-caps")}</g>` +
        `<g data-scene-node="executor">${text(35, execY + 22, "EXECUTOR", "e-caps")}</g>` +
        grid(llmY - 6, execY + 60) +
        `<path class="e-lane" d="M${left} ${llmY + 27}H1135M${left} ${execY + 57}H1135"/>`,
    );
    if (!schedule) {
      layers.push(text(left, llmY + 18, "Run the simulation to generate a trace", "e-label"));
      continue;
    }
    let previous = 0;
    for (const e of [...schedule.llm, { start: schedule.total, end: schedule.total }]) {
      if (e.start > previous)
        layers.push(`<rect x="${px(previous)}" y="${llmY}"
        width="${(e.start - previous) * scale}" height="26" class="e-idle">
        <title>LLM idle: ${previous} → ${e.start}</title></rect>`);
      previous = e.end;
    }
    previous = 0;
    for (const e of [...schedule.executorActive, { start: schedule.total, end: schedule.total }]) {
      if (e.start > previous)
        layers.push(`<rect x="${px(previous)}" y="${execY}"
        width="${(e.start - previous) * scale}" height="55" class="e-idle"/>`);
      previous = e.end;
    }
    for (const d of schedule.deliveries) {
      const e = schedule.executor.find((event) => event.task === d.task);
      const y = execY + (e.lane || 0) * 19 + 8;
      layers.push(`<path d="M${px(d.completed)} ${y}V${llmY + 46}H${px(d.start)}V${llmY + 28}"
        fill="none" stroke="${job(d.task).color}" stroke-width="1.3" marker-end="url(#ARROW)">
        <title>${job(d.task).label}: completed ${d.completed}, visible after prefill at ${d.end}</title></path>`);
    }
    for (const e of schedule.executor) {
      const task = job(e.task),
        w = (e.end - e.start) * scale;
      const full = e.task === "pdf" ? "Save PDF" : task.label;
      const label = w > full.length * 7 + 8 ? full : labels[e.task];
      const y = execY + (e.lane || 0) * 19;
      layers.push(`<g data-execution="${e.task}"><rect x="${px(e.start)}" y="${y}" width="${w}" height="17"
        fill="${task.color}" rx="2"><title>${task.label}: execute ${e.start} → ${e.end}</title></rect>
        ${text(px(e.start) + w / 2, y + 13, label, "e-call-label", "middle")}</g>`);
    }
    for (const e of schedule.llm) {
      const x = px(e.start),
        w = (e.end - e.start) * scale;
      const cls = e.kind === "decode" ? "e-decode" : e.kind === "request" ? "e-request" : "";
      const fill = cls ? "" : ` fill="${job(e.task).color}"`;
      layers.push(`<g data-inference="${e.kind}" data-task="${e.task || "request"}">
        <rect class="${cls}" x="${x}" y="${llmY}" width="${w}" height="26"${fill} rx="2">
          <title>${e.kind}${e.task ? " · " + job(e.task).label : ""}: ${e.start} → ${e.end}</title></rect>
        ${e.kind === "prefill" ? `<rect x="${x}" y="${llmY}" width="${w}" height="26" fill="url(#PREFILL)"/>` : ""}
        ${
          e.kind === "decode" && w > 16 ? text(x + w / 2, llmY + 18, labels[e.task], "e-decode-text", "middle") : ""
        }</g>`);
    }
    for (const barrier of schedule.barriers)
      if (schedule.mode === "parallel")
        layers.push(
          `<path class="e-barrier" d="M${px(barrier.end)} ${llmY - 3}V${execY + 56}"/>
       ${text(px(barrier.end), llmY - 8, "barrier", "e-label e-small", "middle")}`,
        );
  }
  layers.push(text(35, axis, "TIME UNITS →", "e-caps"));
  layers.push(text(35, 1000, "TASK DEPENDENCIES · RECEIVED INPUTS RELEASE A DEPENDENT CALL", "e-caps"));
  const boxes = [
    ["html", 50, 1030, "Read webpage.html"],
    ["xls", 50, 1120, "Read attendee.xls"],
    ["style", 50, 1210, "Read style.txt"],
    ["pdf", 470, 1030, "Summarize / save PDF"],
    ["contacts", 470, 1120, "Fetch contacts"],
    ["send", 925, 1120, "Send"],
  ];
  const routes = [
    wire(
      [
        [310, 1060],
        [470, 1060],
      ],
      "html",
    ),
    wire(
      [
        [310, 1150],
        [470, 1150],
      ],
      "xls",
    ),
    wire(
      [
        [730, 1060],
        [850, 1060],
        [850, 1135],
        [925, 1135],
      ],
      "pdf",
    ),
    wire(
      [
        [730, 1150],
        [925, 1150],
      ],
      "contacts",
    ),
    wire(
      [
        [310, 1240],
        [810, 1240],
        [810, 1165],
        [925, 1165],
      ],
      "style",
    ),
  ];
  return {
    title: "Remove the batch barrier; preserve dependency and delivery boundaries",
    subtitle: "Same task, one serial LLM, concurrent functions · synthetic costs · all four rows share one time scale",
    kind: "Dual-resource timelines and dependency graph",
    height: 1400,
    legend: false,
    groups: [],
    wires: routes,
    nodes: boxes.map(
      ([id, x, y, label]) =>
        block(`dependency-${id}`, x, y, id === "send" ? 220 : 260, 60, `${labels[id]} · ${label}`, [], {
          part: "deps",
        }) + `<rect x="${x}" y="${y}" width="4" height="60" rx="2" fill="${job(id).color}"/>`,
    ),
    extra:
      layers.join("") +
      note(35, 1300, "Model and source", [
        "Token row uses complete-call safe points. " +
          "Real serving interrupts and provider cache hits are not implemented here.",
        "Workload adapted from AsyncLM Figure 2 (arXiv:2412.07017); " +
          "timings and API-turn model are this cookbook's own.",
      ]),
    behind: true,
  };
}

function messages(m) {
  const sent = !!m.result;
  const included = sent && m.settings.history;
  return {
    title: "Conversation state crosses an explicit request boundary",
    subtitle: "Data-flow diagram · application-owned history → serialized messages → model API",
    height: 590,
    kind: "Data flow",
    groups: [boundary(35, 130, 790, 290, "Application process"), boundary(870, 130, 295, 290, "Model provider", true)],
    nodes: [
      block(
        "history",
        70,
        175,
        260,
        175,
        "Conversation history",
        ["user: My name is Ada.", "assistant: Hello, Ada.", "user: What is my name?"],
        { part: "archive", tag: "STORED BY THE APP", kind: "store" },
      ),
      block(
        "payload",
        460,
        175,
        320,
        175,
        "Request.messages",
        included
          ? ["1 · user: My name is Ada.", "2 · assistant: Hello, Ada.", "3 · user: What is my name?"]
          : [
              "1 · user: What is my name?",
              sent
                ? { text: "earlier messages omitted", tone: "bad" }
                : { text: "the app picks what to include", tone: "muted" },
            ],
        { part: "request", tag: "ACTUAL PAYLOAD", kind: "data", active: included },
      ),
      block(
        "model",
        905,
        175,
        225,
        175,
        "Model invocation",
        [
          "reads this payload",
          sent
            ? included
              ? { text: "name evidence: Ada", tone: "ok" }
              : { text: "name evidence: none", tone: "bad" }
            : { text: "name evidence: pending", tone: "muted" },
        ],
        { part: "model", tag: "STATELESS CALL", kind: "external", active: included },
      ),
    ],
    wires: [
      wire(
        [
          [330, 262],
          [460, 262],
        ],
        included ? "include history" : "select",
        { active: included },
      ),
      wire(
        [
          [780, 262],
          [905, 262],
        ],
        "serialize",
        { active: sent },
      ),
      wire(
        [
          [1017, 350],
          [1017, 470],
          [200, 470],
          [200, 350],
        ],
        "assistant reply → appended to the history by the app",
        { active: sent, reply: true },
      ),
    ],
    extra: note(
      35,
      505,
      "Ownership",
      "Stored conversation and the next request are distinct data structures. Only included facts cross the boundary.",
    ),
  };
}

function system(m) {
  const sent = !!m.result;
  const french = m.settings.rule !== "sentence";
  const rule = french ? "Answer in French." : "Answer in one sentence.";
  return {
    title: "The system prompt joins each request at the boundary",
    subtitle: "Data-flow diagram · the rule the app holds + stored messages → one request → model API",
    height: 670,
    kind: "Data flow",
    groups: [boundary(35, 130, 790, 370, "Application process"), boundary(870, 130, 295, 370, "Model provider", true)],
    nodes: [
      block("rule", 70, 175, 280, 100, "System prompt", [rule], {
        part: "rule",
        tag: "KEPT OUTSIDE THE LIST",
        kind: "data",
        active: sent && french,
      }),
      block(
        "history",
        70,
        305,
        280,
        160,
        "Conversation history",
        ["user: What is a context window?", "assistant: The text a model can read at once.", "user: And what is a token?"],
        { part: "archive", tag: "STORED BY THE APP", kind: "store" },
      ),
      block(
        "payload",
        480,
        175,
        310,
        290,
        "Request.messages",
        sent
          ? [
              { text: `1 · system: ${rule}`, tone: "ok" },
              "2 · user: What is a context window?",
              "3 · assistant: The text a model can read at once.",
              "4 · user: And what is a token?",
            ]
          : ["1 · system: the current rule", { text: "then the stored messages, in order", tone: "muted" }],
        { part: "request", tag: "ACTUAL PAYLOAD", kind: "data", active: sent },
      ),
      block(
        "model",
        905,
        175,
        225,
        290,
        "Model invocation",
        [
          "reads the rule first",
          sent
            ? { text: french ? "answers in French" : "answers in one sentence", tone: "ok" }
            : { text: "answer: pending", tone: "muted" },
        ],
        { part: "model", tag: "STATELESS CALL", kind: "external", active: sent },
      ),
    ],
    wires: [
      wire(
        [
          [350, 225],
          [480, 225],
        ],
        "put first",
        { active: sent },
      ),
      wire(
        [
          [350, 385],
          [480, 385],
        ],
        "then the list",
        { active: sent },
      ),
      wire(
        [
          [790, 320],
          [905, 320],
        ],
        "serialize",
        { active: sent },
      ),
      wire(
        [
          [1017, 465],
          [1017, 550],
          [210, 550],
          [210, 465],
        ],
        "assistant reply → appended to the history by the app",
        { active: sent, reply: true },
      ),
    ],
    extra: note(
      35,
      585,
      "Ownership",
      "The rule and the conversation are separate data. Each request is assembled from both, so replacing the rule edits no stored message.",
    ),
  };
}

function tools(m) {
  const p = m.settings,
    seen = !!m.result,
    good = seen && p.execute && p.arguments !== "invalid";
  return {
    title: "A tool call passes through validation before execution",
    subtitle: "Dispatch pipeline · proposal, trusted arguments, guarded execution, correlated result",
    height: 700,
    kind: "Execution pipeline",
    groups: [boundary(295, 135, 870, 470, "Runtime execution boundary")],
    nodes: [
      block(
        "proposal",
        35,
        185,
        225,
        150,
        "assistant.tool_calls",
        ["id: call_1", "name: add", p.arguments === "invalid" ? "args: not JSON" : 'args: {"a":2,"b":3}'],
        { part: "order", tag: "MODEL OUTPUT", kind: "data", active: seen },
      ),
      block(
        "decode",
        345,
        185,
        220,
        150,
        "Resolve + decode",
        [
          "Known tool name?",
          "JSON object args?",
          seen
            ? p.execute
              ? p.arguments === "invalid"
                ? { text: "REJECT: invalid JSON", tone: "bad" }
                : { text: "validated object", tone: "ok" }
              : { text: "executor disabled", tone: "bad" }
            : { text: "checked here", tone: "muted" },
        ],
        { part: "gate", tag: "TRUST BOUNDARY", kind: "gate", blocked: seen && !good, active: good },
      ),
      block("guard", 640, 185, 215, 150, "Policy gates", ["before_tool hooks", "approval if set", "cancellation"], {
        part: "gate",
        tag: "PRE-EXECUTION",
        kind: "gate",
        active: good,
      }),
      block(
        "handler",
        930,
        185,
        205,
        150,
        "Python handler",
        ["add(a, b)", good ? { text: "2 + 3 → 5", tone: "ok" } : { text: "not executed", tone: "muted" }],
        { part: "handler", tag: "SIDE EFFECT", active: good },
      ),
      block(
        "error",
        345,
        440,
        510,
        120,
        "Rejected before handler",
        ["No handler side effect", "The refusal text becomes the tool result"],
        { part: "gate", blocked: seen && !good },
      ),
      block(
        "result",
        930,
        420,
        205,
        160,
        "Tool result",
        ["role: tool", "tool_call_id: call_1", good ? "content: 5" : "content: error"],
        { part: "handler", kind: "data", active: seen },
      ),
    ],
    wires: [
      wire(
        [
          [260, 260],
          [345, 260],
        ],
        "proposal",
        { active: seen },
      ),
      wire(
        [
          [565, 260],
          [640, 260],
        ],
        "dict",
        { active: good },
      ),
      wire(
        [
          [855, 260],
          [930, 260],
        ],
        "invoke",
        { active: good },
      ),
      wire(
        [
          [1032, 335],
          [1032, 420],
        ],
        "return",
        { active: good },
      ),
      wire(
        [
          [455, 335],
          [455, 440],
        ],
        "invalid",
        { blocked: seen && !good },
      ),
      wire(
        [
          [747, 335],
          [747, 440],
        ],
        "denied",
        { policy: true },
      ),
      wire(
        [
          [855, 500],
          [930, 500],
        ],
        "error",
        { blocked: seen && !good },
      ),
    ],
    extra: note(
      35,
      625,
      "Key separation",
      "Proposing a tool call does not execute Python. Every path ends in one tool result, matched by tool_call_id.",
    ),
  };
}

function loop(m) {
  const seen = m.result ? m.result.events.slice(0, m.cursor ?? m.result.events.length) : [];
  const current = seen.at(-1)?.role;
  const stopped = current === "RUNTIME";
  const asks = seen.filter((e) => e.role.startsWith("MODEL")).length;
  const calls = seen.filter((e) => e.role === "TOOL").length;
  const batches = seen.filter((e) => e.role === "HISTORY").length;
  // [from lane, to lane, label, revealed, blocked, reply]
  const rows = [
    [0, 1, "request #1 · messages + tool definitions", asks >= 1],
    [1, 0, asks >= 1 ? "tool_calls · add(2,3), add(4,5)" : "assistant response · tool_calls", asks >= 1, false, true],
    [0, 2, "execute proposed calls", calls >= 1, stopped && !calls],
    [2, 0, calls >= 2 ? "tool results · 5, 9" : "correlated tool results", calls >= 2, false, true],
    [0, 3, "commit batch #1 · assistant + both tool results", batches >= 1],
    [0, 1, "request #2 · includes complete batch #1", asks >= 2],
    [1, 0, asks >= 2 ? "tool_call · add(5,9)" : "assistant response · tool_call", asks >= 2, false, true],
    [0, 2, "execute proposed call", calls >= 3, stopped && calls === 2],
    [2, 0, calls >= 3 ? "tool result · 14" : "correlated tool result", calls >= 3, false, true],
    [0, 3, "commit batch #2 · assistant + tool result", batches >= 2],
    [0, 1, "request #3 · includes complete batch #2", asks >= 3],
    [1, 0, asks >= 3 ? "final content · 14 · no tool calls" : "final content · no tool calls", asks >= 3, false, true],
    [0, 3, "commit the final assistant message", current === "DONE"],
  ];
  const xs = [150, 470, 790, 1065];
  const names = ["Loop controller", "Model API", "ToolRegistry", "Session"];
  const kinds = ["process", "external", "process", "store"];
  const parts = ["answer", "model", "tools", "history"];
  const turns = [
    [0, 5],
    [5, 10],
    [10, 13],
  ];
  const rowY = [];
  const bands = [];
  const tabs = [];
  let y = 196;
  for (const [i, [start, end]] of turns.entries()) {
    const top = y;
    y += 54;
    for (let r = start; r < end; r++) {
      rowY[r] = y;
      y += 44;
    }
    const bottom = y - 22;
    const label = `TURN ${i + 1} · REQUEST #${i + 1}`;
    bands.push(`<rect class="e-band" x="30" y="${top}" width="1140" height="${bottom - top}" rx="10"/>`);
    tabs.push(caption(1150, top + 24, label, "e-caps", "end", SIZE.caps));
    y = bottom + 14;
  }
  const end = rowY.at(-1) + 34;
  const last = rows.reduce((n, row, i) => (row[3] || row[4] ? i : n), -1);
  const lane = (from, to) => [xs[from] + (to > from ? 6 : -6), xs[to] + (to > from ? -6 : 6)];
  const bar = (laneIndex, a, b, on) =>
    `<rect class="e-activation ${on ? "is-active" : "is-faint"}" x="${xs[laneIndex] - 6}" y="${a}" width="12"
      height="${b - a}" rx="2"/>`;
  const reached = last >= 0 ? rowY[last] + 14 : rowY[0] - 14;
  const activations = [
    bar(0, rowY[0] - 14, rowY[12] + 14, false),
    last >= 0 ? bar(0, rowY[0] - 14, reached, true) : "",
    ...[0, 5, 10].map((r) => bar(1, rowY[r] - 6, rowY[r + 1] + 6, rows[r][3])),
    ...[2, 7].map((r) => bar(2, rowY[r] - 6, rowY[r + 1] + 6, rows[r][3])),
    ...[4, 9, 12].map((r) => bar(3, rowY[r] - 9, rowY[r] + 9, rows[r][3])),
  ];
  const stop = rows.findIndex((row) => row[4]);
  return {
    title: "The agent loop is a request–execution–commit protocol",
    subtitle:
      `Sequence diagram · time flows downward · observed: ${asks} model requests / ` +
      `${calls} tool calls / ${batches} complete batches`,
    height: end + 110,
    kind: "Protocol sequence",
    groups: [],
    nodes: names.map((name, i) =>
      block(`lane-${i}`, xs[i] - 100, 110, 200, 64, name, [], { part: parts[i], kind: kinds[i] }),
    ),
    wires: rows.map(([from, to, label, revealed, blocked, reply], i) =>
      wire(
        lane(from, to).map((x) => [x, rowY[i]]),
        label,
        {
          above: true,
          step: i + 1,
          reply,
          active: revealed && !blocked,
          blocked,
          faint: !revealed && !blocked,
        },
      ),
    ),
    extra:
      bands.join("") +
      xs.map((x) => `<path class="e-life" d="M${x} 174V${end}"/>`).join("") +
      (last >= 0
        ? `<rect class="e-row-highlight" x="31" y="${rowY[last] - 30}" width="1138" height="40" rx="3"/>`
        : "") +
      activations.join("") +
      tabs.join("") +
      (stop >= 0
        ? `<path class="e-route is-blocked" d="M${xs[2] - 9} ${rowY[stop] - 9}l18 18m0 -18l-18 18"/>
          ${text(xs[2] + 18, rowY[stop] + 5, "never executed", "e-label e-danger-text")}`
        : "") +
      note(
        35,
        end + 22,
        stopped ? "Budget stop" : "Invariant",
        stopped
          ? `Request limit ${m.settings.maxTurns} reached: pending calls do not execute; ` +
              "earlier complete batches remain."
          : "Each complete assistant + tool-result batch is recorded before another request. " +
              "Final content is recorded too.",
        true,
      ),
    behind: true,
  };
}

function stream(m) {
  const observed = !!m.result;
  const ok = observed && m.settings.wait;
  return {
    title: "Streaming display and tool execution have different release points",
    subtitle: "Parallel paths · text may be displayed incrementally; a handler waits for a complete validated response",
    height: 690,
    kind: "Protocol boundary",
    groups: [boundary(300, 140, 565, 405, "Model response assembly")],
    nodes: [
      block("wire", 35, 200, 230, 150, "Stream deltas", ['fragment 1: {"a":2,', 'fragment 2: "b":3}'], {
        part: "pieces",
        tag: "INCOMPLETE INPUT",
        kind: "data",
      }),
      block("buffer", 335, 200, 220, 150, "Accumulate response", ["content + call args", "finish metadata"], {
        part: "assembly",
      }),
      block("validate", 630, 200, 200, 150, "Validate", ["Normal finish?", "Complete call?", "Valid arguments?"], {
        part: "assembly",
        kind: "gate",
        active: ok,
        blocked: observed && !ok,
      }),
      block(
        "handler",
        935,
        200,
        200,
        150,
        "Execute handler",
        [
          ok
            ? { text: "add(2,3) → 5", tone: "ok" }
            : observed
              ? { text: "no successful run", tone: "bad" }
              : { text: "waits for validation", tone: "muted" },
          "no fragment runs",
        ],
        { part: "tool", active: ok },
      ),
      block("display", 335, 425, 220, 90, "Incremental display", ["UI content events"], { part: "pieces" }),
    ],
    wires: [
      wire(
        [
          [265, 275],
          [335, 275],
        ],
        "append",
        { active: observed },
      ),
      wire(
        [
          [555, 275],
          [630, 275],
        ],
        "finish",
        { active: ok },
      ),
      wire(
        [
          [830, 275],
          [935, 275],
        ],
        "validated",
        { active: ok },
      ),
      wire(
        [
          [445, 350],
          [445, 425],
        ],
        "content delta",
        { active: observed },
      ),
      wire(
        [
          [150, 350],
          [150, 580],
          [1035, 580],
          [1035, 350],
        ],
        "early execution: partial JSON cannot form a complete call",
        { blocked: observed && !ok, policy: true },
      ),
    ],
    extra: note(
      35,
      610,
      "Contract",
      "Synchronous and streaming runs share the same execution and recording contracts.",
      true,
    ),
  };
}

// Lifetimes on one time axis: the external effect, the in-process record, durable storage and a resumed run.
// The first walkthrough state stops before the exit; the question leaves what survives it open.
function sessions(m) {
  const sent = !!m.result;
  const mode = m.settings.session;
  const saved = mode !== "none" && mode !== "memory";
  const included = sent && saved;
  return {
    title: "A saved session carries a conversation across a restart",
    subtitle: "Data-flow diagram · session on disk → serialized messages → model API",
    height: 590,
    kind: "Data flow",
    groups: [boundary(35, 130, 790, 290, "Application · new process"), boundary(870, 130, 295, 290, "Model provider", true)],
    nodes: [
      block(
        "session",
        70,
        175,
        260,
        175,
        saved ? "chat.json" : mode === "memory" ? "Session, never saved" : "No session",
        saved
          ? ["Compute 2 + 3. → 5", "Add 3 to that. → 8"]
          : [sent ? { text: "nothing was written", tone: "bad" } : { text: "what did the first process leave?", tone: "muted" }],
        { part: "disk", tag: "ON DISK", kind: "store" },
      ),
      block(
        "payload",
        460,
        175,
        320,
        175,
        "Run 3's request",
        included
          ? ["1-4 · the stored messages", "5 · user: Double it."]
          : [
              "1 · user: Double it.",
              sent ? { text: "no earlier messages", tone: "bad" } : { text: "what does this process hold?", tone: "muted" },
            ],
        { part: "request", tag: "ACTUAL PAYLOAD", kind: "data", active: included },
      ),
      block(
        "model",
        905,
        175,
        225,
        175,
        "Model invocation",
        [
          "reads this payload",
          sent
            ? included
              ? { text: "answers 16", tone: "ok" }
              : { text: "asks: double what?", tone: "bad" }
            : { text: "answer: pending", tone: "muted" },
        ],
        { part: "model", tag: "STATELESS CALL", kind: "external", active: included },
      ),
    ],
    wires: [
      wire(
        [
          [330, 262],
          [460, 262],
        ],
        included ? "load" : "open",
        { active: included },
      ),
      wire(
        [
          [780, 262],
          [905, 262],
        ],
        "serialize",
        { active: sent },
      ),
      wire(
        [
          [1017, 350],
          [1017, 470],
          [200, 470],
          [200, 350],
        ],
        saved ? "assistant reply → added to the session, then saved" : "assistant reply → kept in this process only",
        { active: sent, reply: true },
      ),
    ],
    extra: note(
      35,
      505,
      "Lifetime",
      "A run keeps nothing. A session keeps the messages between runs, and a file keeps the session between processes.",
    ),
  };
}
function resume(m, options = {}) {
  const stage = !m.result ? "pending" : options.mode === "story" && !options.frame ? "running" : "exited";
  const observed = stage === "exited";
  const sqlite = m.settings.backend === "sqlite";
  const saved = observed && (sqlite || m.settings.save);
  const ev = [330, 490, 650, 810, 975];
  const end = 1150;
  const now = stage === "running" ? 785 : end;
  const events = [
    "tool runs",
    "batch recorded",
    sqlite ? "add_items()" : m.settings.save ? "save(path)" : "no save()",
    "process exits",
    "reopen",
  ];
  const lanes = { effect: 189, desk: 289, disk: 401, resume: 509 };
  const bar = (x1, x2, y, fill, label) =>
    `<rect x="${x1}" y="${y - 14}" width="${x2 - x1}" height="28" rx="4" fill="${fill}"/>
     ${label ? text(x1 + 12, y + 4.5, label, "e-bar-text") : ""}`;
  const hollow = (x1, x2, y, label, after = "") =>
    `<rect class="e-bar-faint" x="${x1}" y="${y - 14}" width="${x2 - x1}" height="28" rx="4"/>
     ${text(x1 + 12, y + 4.5, label, "e-label e-danger-text")}
     ${after ? text(ev[3] + 14, y + 4.5, after, "e-label e-danger-text") : ""}`;
  const aside = (x, y, label) => text(x + 14, y + 5, label, "e-label e-muted-text");
  const layers = ev.map((x, i) => {
    const crash = i === 3 && stage !== "running";
    const future = stage === "running" && x > now;
    return `<path class="${crash ? "e-crash" : "e-life"}" d="M${x} 136V556"/>
      <circle class="e-step${crash ? " is-crash" : ""}" cx="${x}" cy="122" r="10"/>
      ${text(x, 126, i + 1, "e-step-text", "middle")}
      ${text(x + 16, 126, events[i], `e-label ${crash ? "e-danger-text" : future ? "e-muted-text" : ""}`)}`;
  });
  const exit = stage === "exited" ? end : ev[3];
  layers.push(bar(ev[0], Math.min(now, exit), lanes.effect, "#b9d2ee", "file changed"));
  layers.push(bar(ev[1], Math.min(now, ev[3]), lanes.desk, "#bcdcb0", "assistant call + tool result"));
  if (stage === "running") {
    layers.push(`<path class="e-route is-active" d="M${now} 140V552"/>
      ${text(now + 8, 150, "now", "e-label e-active-text")}`);
    layers.push(sqlite ? bar(ev[2], now, lanes.disk, "#efd9a9", "on disk") : aside(ev[2], lanes.disk, "not saved yet"));
  } else if (stage === "pending") {
    for (const [x, lane] of [
      [ev[3], lanes.effect],
      [ev[3], lanes.desk],
      [ev[2], lanes.disk],
      [ev[4], lanes.resume],
    ])
      layers.push(aside(x, lane, "?"));
  } else {
    layers.push(text(ev[3] + 14, lanes.effect + 4.5, "survives the exit", "e-bar-text"));
    layers.push(`<path class="e-route is-blocked" d="M${ev[3] - 9} ${lanes.desk - 9}l18 18m0 -18l-18 18"/>
      ${text(ev[3] + 18, lanes.desk + 5, "lost with the process", "e-label e-danger-text")}`);
    if (saved)
      layers.push(
        bar(ev[2], end, lanes.disk, "#efd9a9", "completed batch on disk"),
        bar(ev[4], end, lanes.resume, "#c7e3b5", "reads stored result"),
      );
    else
      layers.push(
        hollow(ev[2], end, lanes.disk, "nothing durable", "JSONSession needs save()"),
        hollow(ev[4], end, lanes.resume, "cannot prove it ran"),
      );
  }
  return {
    title: "Durability is a separate boundary from a completed side effect",
    subtitle: "Lifetime diagram · the external effect, process memory, and durable storage end at different times",
    height: 680,
    kind: "Failure and recovery",
    groups: [],
    nodes: [
      block("file", 35, 150, 235, 78, "External file", [], {
        part: "effect",
        tag: "OUTSIDE THE SESSION",
        kind: "external",
        active: observed,
      }),
      block("record", 35, 250, 235, 78, "Run · message batch", [], {
        part: "desk",
        tag: "PROCESS MEMORY",
        active: stage === "running",
        blocked: observed,
      }),
      block("disk", 35, 352, 235, 92, sqlite ? "SQLiteSession" : "JSONSession", [], {
        part: "disk",
        tag: "DURABLE STORAGE",
        kind: "store",
        active: saved,
        blocked: observed && !saved,
      }),
      block("resume", 35, 470, 235, 78, "Agent.resume()", [], {
        part: "disk",
        tag: "AFTER RESTART",
        active: saved,
        blocked: observed && !saved,
      }),
    ],
    wires: [
      wire(
        [
          [ev[2], lanes.desk + 14],
          [ev[2], lanes.disk - 14],
        ],
        sqlite ? "commit" : "save",
        {
          active: saved || (stage === "running" && sqlite),
          blocked: observed && !saved,
          faint: stage === "running" && !sqlite,
        },
      ),
      wire(
        [
          [ev[4], lanes.disk + 14],
          [ev[4], lanes.resume - 14],
        ],
        "read",
        { active: saved, blocked: observed && !saved, faint: stage === "running" },
      ),
    ],
    extra:
      layers.join("") +
      note(
        35,
        580,
        "Recovery limit",
        [
          "A durable receipt supports recovery. It does not make the external write atomic with the session commit.",
          "A model may propose another call after resume; idempotency remains an application concern.",
        ],
        true,
      ),
    behind: true,
  };
}

// Stored history, the derived view and the request budget on one unit scale.
function compaction(m) {
  const b = m.result?.budget;
  const history = +m.settings.history,
    output = +m.settings.output;
  const compacted = !!b?.compacted;
  const view = b?.view ?? history;
  // Illustrative units, as in contextBudget: a 20,000 window, 2,000 of tool schemas, a 1,000 summary and 2,000 of
  // recent turns.
  const WINDOW = 20000,
    SUMMARY = 1000,
    VIEW = 3000;
  const schemas = 2000;
  const n = (u) => u.toLocaleString("en-US");
  const total = view + schemas + output;
  const x0 = 300;
  const s = Math.min(0.62, 840 / Math.max(WINDOW, history, total));
  const px = (u) => x0 + u * s;
  const recent = compacted ? VIEW - SUMMARY : 0;
  const rows = { stored: 178, view: 312, window: 456 };
  const segment = (u1, u2, y, h, cls, label = "") => {
    const w = (u2 - u1) * s;
    return `<rect class="${cls}" x="${px(u1)}" y="${y - h / 2}" width="${w}" height="${h}"/>
      ${label && w > monoWidth(label, 12) + 16 ? text(px(u1) + 8, y + 4.5, label, "e-bar-text") : ""}`;
  };
  const layers = [];
  // Stored history: older turns and, when compacted, the recent turns kept verbatim.
  layers.push(
    segment(
      0,
      history - recent,
      rows.stored,
      30,
      compacted ? "e-older" : "e-history",
      compacted ? "older turns" : "every turn",
    ),
  );
  if (compacted) layers.push(segment(history - recent, history, rows.stored, 30, "e-history", "recent"));
  layers.push(text(px(history) + 10, rows.stored + 5, n(history), "e-label"));
  // Projection of a unit range [a1, a2] on one row onto [b1, b2] on the row below.
  const band = (a1, a2, b1, b2, top = rows.stored + 15, bottom = rows.view - 15) =>
    `<path class="e-projection" d="M${px(a1)} ${top}L${px(a2)} ${top}L${px(b2)} ${bottom}L${px(b1)} ${bottom}Z"/>`;
  if (compacted) {
    layers.push(band(0, history - recent, 0, SUMMARY), band(history - recent, history, SUMMARY, VIEW));
    layers.push(segment(0, SUMMARY, rows.view, 30, "e-history"), segment(0, SUMMARY, rows.view, 30, "e-summary"));
    layers.push(segment(SUMMARY, VIEW, rows.view, 30, "e-history"));
    layers.push(`<path class="e-bar-gap" d="M${px(SUMMARY)} ${rows.view - 15}V${rows.view + 15}"/>`);
    layers.push(
      text(
        (px(0) + px(history - recent)) / 2,
        (rows.stored + rows.view) / 2 + 4,
        "summarize",
        "e-label e-active-text",
        "middle",
      ),
      text(
        (px(history - recent / 2) + px((SUMMARY + VIEW) / 2)) / 2 + 22,
        (rows.stored + rows.view) / 2 - 6,
        "keep",
        "e-label e-active-text",
      ),
    );
    layers.push(text(px(VIEW) + 10, rows.view + 5, `${n(VIEW)} = summary + recent`, "e-label"));
  } else {
    layers.push(band(0, history, 0, history));
    layers.push(segment(0, history, rows.view, 30, "e-history", "full history"));
    layers.push(text(px(history) + 10, rows.view + 5, n(history), "e-label"));
  }
  layers.push(band(0, view, 0, view, rows.view + 15, rows.window - 18));
  // The request: history view, tool schemas and reserved output inside a 20,000-unit window.
  const fit = Math.min(total, WINDOW);
  layers.push(`<rect class="e-strip" x="${px(0)}" y="${rows.window - 18}" width="${WINDOW * s}" height="36"/>`);
  layers.push(segment(0, Math.min(view, WINDOW), rows.window, 36, "e-history"));
  if (view < WINDOW) layers.push(segment(view, Math.min(view + schemas, WINDOW), rows.window, 36, "e-tools"));
  if (view + schemas < WINDOW) layers.push(segment(view + schemas, fit, rows.window, 36, "e-output"));
  if (total > WINDOW) layers.push(segment(WINDOW, total, rows.window, 36, "e-overflow"));
  layers.push(`<rect class="e-window ${total > WINDOW ? "is-blocked" : ""}" x="${px(0)}" y="${rows.window - 18}"
    width="${WINDOW * s}" height="36"/>`);
  layers.push(`<path class="e-route is-policy" d="M${px(WINDOW * 0.8)} ${rows.window - 26}V${rows.window + 26}"/>
    ${text(px(WINDOW * 0.8), rows.window - 32, "compact at 80%", "e-label e-muted-text", "middle")}
    ${text(px(WINDOW), rows.window - 32, n(WINDOW), "e-label", total > WINDOW ? "start" : "middle")}`);
  const keys = [
    ["e-history", `history view ${n(view)}`],
    ["e-tools", `tool schemas ${n(schemas)}`],
    ["e-output", `output reserved ${n(output)}`],
  ];
  let kx = x0;
  for (const [cls, label] of keys) {
    layers.push(`<rect class="${cls}" x="${kx}" y="${rows.window + 34}" width="12" height="12"/>
      ${text(kx + 20, rows.window + 45, label, "e-label")}`);
    kx += monoWidth(label, 13) + 50;
  }
  layers.push(
    text(
      x0,
      rows.window + 78,
      total > WINDOW
        ? `${n(total)} / ${n(WINDOW)} planned units · over by ${n(total - WINDOW)}${compacted ? ", even with the smaller view" : ""}`
        : `${n(total)} / ${n(WINDOW)} planned units · fits`,
      total > WINDOW ? "e-label e-danger-text" : "e-label e-active-text",
    ),
  );
  return {
    title: "Compaction changes the model view while preserving stored history",
    subtitle: "Storage projection + capacity accounting · sizes are illustrative units, not measured token counts",
    height: 680,
    kind: "State projection and budget",
    groups: [],
    nodes: [
      block("original", 35, 124, 230, 112, "Stored history", [`${history.toLocaleString("en-US")} units`], {
        part: "archive",
        tag: "SESSION · KEPT",
        kind: "store",
      }),
      block("view", 35, 264, 230, 100, "model_view()", [compacted ? "summary + recent" : "full history"], {
        part: "bag",
        tag: "DERIVED VIEW",
        active: compacted,
      }),
      block("request", 35, 400, 230, 120, "Next request", ["history + schemas", "+ reserved output"], {
        part: "window",
        tag: "CONTEXT WINDOW",
        kind: "data",
        active: !!b && b.fits,
        blocked: !!b && !b.fits,
      }),
    ],
    wires: [],
    extra:
      layers.join("") +
      note(
        35,
        580,
        "Invariant",
        "Original messages remain in the session. " +
          "Compaction derives a smaller reading view; reserved output still counts.",
        true,
      ),
    behind: true,
  };
}

function safety(m) {
  const p = m.settings,
    observed = !!m.result,
    approved = observed && p.approval,
    allowed = approved && p.target === "inside";
  return {
    title: "Approval and isolation enforce independent decisions",
    subtitle: "Trust boundaries · untrusted content → proposed operation → approval → constrained process → filesystem",
    height: 730,
    kind: "Trust and policy boundaries",
    groups: [
      boundary(295, 135, 870, 360, "Trusted runtime controls"),
      boundary(590, 185, 555, 285, "Isolating sandbox"),
    ],
    nodes: [
      block("page", 35, 220, 215, 150, "Untrusted page", ["asks for a write", "shapes a proposal"], {
        part: "proposal",
        tag: "INPUT, NOT AUTHORITY",
        kind: "external",
      }),
      block(
        "approval",
        330,
        220,
        210,
        150,
        "Approval callback",
        [
          "May this call start?",
          observed
            ? approved
              ? { text: "GRANTED", tone: "ok" }
              : { text: "WITHHELD", tone: "bad" }
            : { text: "awaiting decision", tone: "muted" },
        ],
        { part: "approval", kind: "gate", active: approved, blocked: observed && !approved },
      ),
      block("process", 625, 220, 195, 150, "Tool process", ["runs if approved", "no new authority"], {
        part: "sandbox",
        active: approved,
      }),
      block(
        "policy",
        905,
        220,
        210,
        150,
        "Filesystem policy",
        [
          "workspace: allowed",
          allowed
            ? { text: "drafts/note.txt ok", tone: "ok" }
            : { text: "outside: denied", tone: approved ? "bad" : "" },
        ],
        { part: "sandbox", kind: "gate", active: allowed, blocked: approved && !allowed },
      ),
      block("denied", 330, 555, 210, 90, "Stop before start", ["no process launched"], {
        part: "approval",
        blocked: observed && !approved,
      }),
      block(
        "effect",
        905,
        555,
        210,
        90,
        "File write",
        [allowed ? { text: "workspace effect", tone: "ok" } : "no permitted effect"],
        { part: "sandbox", kind: "external", active: allowed },
      ),
    ],
    wires: [
      wire(
        [
          [250, 295],
          [330, 295],
        ],
        "proposal",
        { active: observed },
      ),
      wire(
        [
          [540, 295],
          [625, 295],
        ],
        "start",
        { active: approved },
      ),
      wire(
        [
          [820, 295],
          [905, 295],
        ],
        "syscall",
        { active: approved },
      ),
      wire(
        [
          [435, 370],
          [435, 555],
        ],
        "withheld",
        { blocked: observed && !approved, policy: true },
      ),
      wire(
        [
          [1010, 370],
          [1010, 555],
        ],
        allowed ? "allowed path" : "path check",
        { active: allowed, blocked: approved && !allowed },
      ),
    ],
    extra: note(
      35,
      665,
      "Scope",
      "A configured isolating backend is shown. Approval is not filesystem authority; " +
        "LocalSandbox is not an isolation boundary.",
    ),
  };
}

function evaluation(m) {
  const p = m.settings;
  const passed = +p.passed,
    failed = +p.failed,
    errors = +p.errors,
    k = +p.k;
  const n = passed + failed;
  const stats = m.result?.stats;
  const cell = 50,
    gap = 10,
    x0 = 70,
    y0 = 178;
  const cells = [...Array(passed).fill("pass"), ...Array(failed).fill("fail")];
  const scoredEnd = x0 + Math.max(1, n) * (cell + gap) - gap;
  const errorStart = scoredEnd + 50;
  const sc = (x0 + scoredEnd) / 2;
  const glyph = { pass: "✓", fail: "✗" };
  const grid = [
    ...cells.map(
      (kind, i) => `<rect class="e-cell-${kind}" x="${x0 + i * (cell + gap)}" y="${y0}" width="${cell}" height="${cell}"
        rx="5"/>${text(x0 + i * (cell + gap) + cell / 2, y0 + 33, glyph[kind], `e-glyph-${kind}`, "middle")}`,
    ),
    ...Array.from(
      { length: errors },
      (_, i) => `<rect class="e-cell-error" x="${errorStart + i * (cell + gap)}" y="${y0}" width="${cell}"
        height="${cell}" rx="5"/>${text(
          errorStart + i * (cell + gap) + cell / 2,
          y0 + 30,
          "ERR",
          "e-label e-muted-text",
          "middle",
        )}`,
    ),
  ];
  if (!n) grid.push(text(x0, y0 + 30, "no scored attempts", "e-label e-muted-text"));
  const bracket = (a, b, y) => `<path class="e-bracket" d="M${a} ${y - 6}V${y}H${b}V${y - 6}"/>`;
  if (n) grid.push(bracket(x0, scoredEnd, y0 + cell + 14));
  if (errors) {
    const errorEnd = errorStart + errors * (cell + gap) - gap;
    grid.push(bracket(errorStart, errorEnd, y0 + cell + 14));
    grid.push(text(errorStart, y0 + cell + 38, "API errors · reported, not scored", "e-label e-muted-text"));
  }
  const estimators = [
    ["single", 35, "pass@1", ["passes / scored", "one attempt passes"], 0, "trials"],
    ["any", 425, `pass@${k}`, [`1 − C(fails,${k}) / C(n,${k})`, `at least one of ${k} passes`], 1, "any"],
    ["all", 815, `pass^${k}`, [`C(passes,${k}) / C(n,${k})`, `all ${k} attempts pass`], 2, "all"],
  ];
  return {
    title: "Success probability and consistency use the same scored evidence",
    subtitle: "Evidence model · API failures stay visible outside the scored denominator; outcomes here are scripted",
    height: 680,
    kind: "Evidence and estimators",
    groups: [boundary(35, 135, 1130, 200, "Observed attempts · scripted outcomes")],
    nodes: estimators.map(([id, x, title, body, index, part]) =>
      block(id, x, 410, 350, 130, title, body, {
        part,
        kind: "gate",
        active: !!stats,
        value: stats ? stats[index].value.replace("Not enough trials", "n < k") : "—",
      }),
    ),
    wires: [
      wire(
        [
          [sc, y0 + cell + 14],
          [sc, 372],
        ],
        `scored · n = ${n}`,
        { arrow: false, active: !!stats, y: y0 + cell + 44, x: sc },
      ),
      ...estimators.map(([, x]) =>
        wire(
          [
            [sc, 372],
            [x + 175, 372],
            [x + 175, 410],
          ],
          "",
          { active: !!stats, dot: true },
        ),
      ),
    ],
    extra:
      `<g data-scene-node="trials">${grid.join("")}</g>` +
      note(
        35,
        580,
        "Interpretation",
        [
          `Scored trials = ${passed} passed + ${failed} failed. API errors = ${errors}, reported beside the score.`,
          "A high chance that one of k attempts succeeds does not establish success on every attempt.",
        ],
        true,
      ),
  };
}

function subagents(m, options) {
  const plan = m.result || { tasks: [], total: 0 };
  const time = options.time ?? plan.total;
  const workers = +m.settings.workers;
  const tasks = plan.tasks.length
    ? plan.tasks
    : [
        { start: 0, end: 2 },
        { start: workers > 1 ? 0 : 2, end: workers > 1 ? 3 : 5 },
        { start: workers > 1 ? 3 : 5, end: workers > 1 ? 5 : 7 },
      ];
  const state = (i) =>
    m.result ? (time >= tasks[i].end ? "COMPLETE" : time >= tasks[i].start ? "RUNNING" : "WAITING") : "PENDING";
  const live = (i) => state(i) === "RUNNING" || state(i) === "COMPLETE";
  const gx = (t) => 210 + t * 130;
  const rows = [598, 642, 686];
  const critical = workers >= 2 ? [1, 2] : [0, 1, 2];
  const chart = tasks.map(
    (task, i) => `${text(70, rows[i] + 5, ["Read A", "Read B", "Compare"][i], "e-label")}
      <path class="e-chart-grid" d="M210 ${rows[i]}H1120"/>
      <rect class="${i === 2 ? "e-output" : "e-history"}" x="${gx(task.start)}" y="${rows[i] - 12}"
        width="${gx(task.end) - gx(task.start)}" height="24" rx="3" opacity="${m.result && !live(i) ? 0.35 : 1}"/>
      ${
        critical.includes(i)
          ? `<rect class="e-critical" x="${gx(task.start)}" y="${rows[i] - 12}"
        width="${gx(task.end) - gx(task.start)}" height="24" rx="3"/>`
          : ""
      }`,
  );
  const join = gx(tasks[2].start);
  const dependency = [
    ...[0, 1]
      .filter((i) => tasks[i].end < tasks[2].start)
      .map((i) =>
        wire(
          [
            [gx(tasks[i].end), rows[i]],
            [join, rows[i]],
          ],
          "",
          { policy: true, arrow: false },
        ),
      ),
    wire(
      [
        [join, rows[0] - 12],
        [join, rows[2] - 13],
      ],
      "",
      { policy: true },
    ),
  ];
  return {
    title: "Parallel workers do not remove dependency edges",
    subtitle: `Dependency DAG + schedule · worker limit ${workers} · inspect t = ${time} · illustrative time units`,
    height: 830,
    kind: "Dependency graph and critical path",
    groups: [boundary(290, 140, 520, 380, "Independent child runs")],
    nodes: [
      block("parent", 35, 255, 190, 115, "Parent run", ["spawn A + B", "collect results"], { part: "task" }),
      block("a", 330, 180, 230, 125, "Read source A", [`t = ${tasks[0].start} → ${tasks[0].end}`, "duration: 2"], {
        part: "a",
        status: state(0),
        active: live(0),
      }),
      block("b", 540, 375, 230, 125, "Read source B", [`t = ${tasks[1].start} → ${tasks[1].end}`, "duration: 3"], {
        part: "b",
        status: state(1),
        active: live(1),
      }),
      block(
        "join",
        935,
        255,
        230,
        125,
        "Compare A + B",
        ["waits for A and B", `t = ${tasks[2].start} → ${tasks[2].end}`],
        { part: "join", status: state(2), active: live(2) },
      ),
    ],
    wires: [
      wire(
        [
          [225, 285],
          [260, 285],
          [260, 242],
          [330, 242],
        ],
        "spawn A",
        { active: !!m.result },
      ),
      wire(
        [
          [225, 340],
          [260, 340],
          [260, 437],
          [540, 437],
        ],
        "spawn B",
        { active: !!m.result },
      ),
      wire(
        [
          [560, 242],
          [870, 242],
          [870, 290],
          [935, 290],
        ],
        "A result",
        { active: !!m.result && time >= tasks[0].end },
      ),
      wire(
        [
          [770, 437],
          [870, 437],
          [870, 345],
          [935, 345],
        ],
        "B result",
        { active: !!m.result && time >= tasks[1].end },
      ),
      ...dependency,
    ],
    extra:
      text(
        70,
        560,
        `SCHEDULE · AT MOST ${workers} WORKER${workers > 1 ? "S" : ""} · CRITICAL PATH OUTLINED`,
        "e-label e-small",
      ) +
      chart.join("") +
      Array.from({ length: 8 }, (_, i) => text(gx(i), 730, i, "e-label e-small", "middle")).join("") +
      (m.result
        ? `<path class="e-route is-active" d="M${gx(time)} 576V710"/>
        ${text(gx(time), 566, `t = ${time}`, "e-label e-active-text", "middle")}`
        : "") +
      note(
        35,
        750,
        "Critical path",
        workers >= 2
          ? "Compare waits for the slower read. Workers beyond two leave this path, and the finish time, unchanged."
          : "One worker runs the reads in series, so the resource limit adds to the dependency.",
        true,
      ),
    behind: true,
  };
}

function mcp(m) {
  const p = m.settings,
    d = m.result?.data;
  const offered = m.result?.lists[1].items || [];
  const remote = p.source !== "local";
  const context = d ? `${d.loaded} schemas · ${d.units} units` : "run to observe";
  return {
    title: "Separate tool transport, host discovery and model-context loading",
    subtitle: "The same function-calling policy applies to MCP-adapted tools and ordinary functions",
    height: 810,
    kind: "Host catalog and deferred schema loading",
    groups: [
      boundary(35, 135, 240, 205, remote ? "MCP transport" : "Local registrations", remote),
      boundary(300, 135, 865, 465, "Function-calling host"),
    ],
    nodes: [
      block(
        "server",
        60,
        185,
        190,
        150,
        remote ? "MCP server" : "Local functions",
        [`${p.count} catalog entries`, "echo · write_file · weather", "representative names only"],
        { part: "server", kind: remote ? "external" : "process" },
      ),
      block(
        "snapshot",
        325,
        185,
        225,
        150,
        "Host catalog",
        ["Full definitions stay here", p.refresh ? "weather registered" : "weather not yet refreshed"],
        { part: "registry", kind: "store", active: !!m.result && p.refresh },
      ),
      block(
        "selection",
        620,
        185,
        230,
        150,
        "Current permission",
        [p.scope === "narrow" ? "echo only" : "configured tool authority", "search grants no permission"],
        { part: "registry", kind: "gate" },
      ),
      block(
        "search",
        325,
        400,
        225,
        170,
        "Tool search",
        [
          'find_tools("weather")',
          p.defer ? "small resident control" : "not needed for eager calls",
          p.found && p.refresh ? "match: weather" : "no usable weather match",
        ],
        { part: "registry", kind: "process", active: !!m.result && p.defer },
      ),
      block(
        "loading",
        620,
        400,
        230,
        170,
        "Schema loading",
        [
          p.defer ? "echo stays resident" : "preload permitted catalog",
          p.defer ? "matches activate next turn" : "all schemas enter context",
          p.defer && p.found ? "weather selected" : "no search selection",
        ],
        { part: "request", kind: "gate", active: !!m.result && p.defer },
      ),
      block("request", 925, 400, 210, 170, "Model request", [context, ...(offered.length ? offered : ["pending"])], {
        part: "request",
        kind: "data",
        active: !!m.result && offered.includes("weather"),
      }),
    ],
    wires: [
      wire(
        [
          [250, 260],
          [325, 260],
        ],
        remote ? "tools/list" : "register",
      ),
      wire(
        [
          [550, 260],
          [620, 260],
        ],
        "candidates",
        { active: !!m.result },
      ),
      wire(
        [
          [735, 335],
          [735, 400],
        ],
        "allowed names",
        { policy: true },
      ),
      wire(
        [
          [437, 335],
          [437, 400],
        ],
        "metadata index",
      ),
      wire(
        [
          [550, 485],
          [620, 485],
        ],
        "match",
        { reply: true, active: !!m.result && p.defer && p.found && p.refresh },
      ),
      wire(
        [
          [850, 485],
          [925, 485],
        ],
        "schemas",
        { active: !!m.result },
      ),
    ],
    extra: note(
      35,
      650,
      "Context is a loading decision, not an MCP protocol cost",
      [
        "The catalog stays on the host. Eagerly loading 100 ordinary function tools costs the same as 100 MCP-adapted definitions.",
        "Units are illustrative. Anthropic expands tool_reference inline and preserves its prefix; this adapter changes request.tools and measures no cache hits.",
      ],
      true,
    ),
  };
}

function hooks(m) {
  const sent = !!m.result;
  const guard = m.settings.guard !== false;
  return {
    title: "A hook stands between a proposed call and its handler",
    subtitle: "Data-flow diagram · proposed call → hook → handler; the result returns through the hook",
    height: 590,
    kind: "Data flow",
    groups: [boundary(35, 130, 790, 290, "Agent loop"), boundary(870, 130, 295, 290, "Outside the loop", true)],
    nodes: [
      block("call", 70, 175, 260, 175, "Proposed calls", ["write_file config.env", "write_file drafts/plan.md"], {
        part: "call",
        tag: "FROM THE MODEL",
        kind: "data",
      }),
      block(
        "hook",
        460,
        175,
        320,
        175,
        guard ? "Guard hook" : "No hook",
        guard
          ? ["before_request: add a line", "before_tool: check the path", "after_tool: record the result"]
          : [{ text: "hooks=[]", tone: "muted" }, sent ? { text: "nothing is checked", tone: "bad" } : { text: "what runs here?", tone: "muted" }],
        { part: "hook", tag: "YOUR CODE", kind: "gate", active: sent && guard },
      ),
      block(
        "handler",
        905,
        175,
        225,
        175,
        "write_file handler",
        [
          sent
            ? guard
              ? { text: "config.env: refused", tone: "ok" }
              : { text: "config.env: overwritten", tone: "bad" }
            : { text: "config.env: pending", tone: "muted" },
          sent ? "plan.md: written" : { text: "plan.md: pending", tone: "muted" },
        ],
        { part: "handler", tag: "SIDE EFFECT", kind: "external", active: sent },
      ),
    ],
    wires: [
      wire(
        [
          [330, 262],
          [460, 262],
        ],
        "each call",
        { active: sent },
      ),
      wire(
        [
          [780, 262],
          [905, 262],
        ],
        guard ? "if allowed" : "every call",
        { active: sent },
      ),
      wire(
        [
          [1017, 350],
          [1017, 470],
          [200, 470],
          [200, 350],
        ],
        guard ? "result → after_tool → stored in the session" : "result → stored in the session",
        { active: sent, reply: true },
      ),
    ],
    extra: note(
      35,
      505,
      "Where a hook stands",
      "The loop calls a hook before each request, before each tool call and after it. The model sees only what the hook lets through.",
    ),
  };
}
function output(m) {
  const count = m.result ? m.result.history.filter((entry) => entry.role === "assistant").length : 0,
    valid = !!m.result?.output;
  const type = m.settings.populationType;
  const answer = count
    ? ['{"country":"France",', `"population":${JSON.stringify(m.result.output.population)}}`]
    : [{ text: "awaiting content", tone: "muted" }];
  return {
    title: "Structured output is published only after runtime validation",
    subtitle: "Bounded correction loop · requesting a response format does not replace checking the returned value",
    height: 650,
    kind: "Validation state machine",
    groups: [boundary(320, 135, 845, 400, "Runtime validation + correction")],
    nodes: [
      block(
        "answer",
        35,
        210,
        250,
        150,
        "Assistant content",
        [...answer, `model requests: ${count}`],
        { part: "answer", tag: "UNTRUSTED ANSWER", kind: "data" },
      ),
      block(
        "parse",
        355,
        210,
        200,
        150,
        "Parse JSON",
        [
          count === 1
            ? { text: "FAIL: prose", tone: "bad" }
            : count
              ? { text: "JSON object", tone: "ok" }
              : { text: "pending", tone: "muted" },
          "keep rejected text",
        ],
        { part: "check", kind: "gate", active: count > 1, blocked: count === 1 },
      ),
      block(
        "schema",
        630,
        210,
        220,
        150,
        "Check schema",
        [
          "country: string",
          `population: ${type}`,
          valid ? { text: "PASS", tone: "ok" } : { text: "pending", tone: "muted" },
        ],
        { part: "check", kind: "gate", active: valid },
      ),
      block(
        "publish",
        935,
        210,
        200,
        150,
        "run.output",
        [valid ? { text: "validated object", tone: "ok" } : "null", "set only on pass"],
        { part: "published", kind: "data", active: valid },
      ),
      block("notice", 630, 420, 220, 104, "Correction notice", ["role: notice", "names the error"], {
        part: "check",
        active: count > 0 && !valid,
      }),
    ],
    wires: [
      wire(
        [
          [285, 285],
          [355, 285],
        ],
        "parse",
        { active: count > 0 },
      ),
      wire(
        [
          [555, 285],
          [630, 285],
        ],
        "object",
        { active: count > 1 },
      ),
      wire(
        [
          [850, 285],
          [935, 285],
        ],
        "pass",
        { active: valid },
      ),
      wire(
        [
          [455, 360],
          [455, 445],
          [630, 445],
        ],
        "reject",
        { blocked: count === 1 },
      ),
      wire(
        [
          [740, 360],
          [740, 420],
        ],
        "reject",
        { blocked: count === 2 },
      ),
      wire(
        [
          [630, 495],
          [160, 495],
          [160, 360],
        ],
        "re-ask · same max_turns budget",
        { policy: true, active: count > 0 && !valid },
      ),
    ],
    extra: note(
      35,
      570,
      "Stop condition",
      "Budget exhaustion leaves output unset. Rejected answers and correction notices remain in the run record.",
      true,
    ),
  };
}

function retrieval(m) {
  const sent = !!m.result;
  const search = m.settings.search !== false;
  const fits = sent && search;
  return {
    title: "Only the passages a search returns enter the request",
    subtitle: "Data-flow diagram · saved passages → ranked search → request → model API",
    height: 590,
    kind: "Data flow",
    groups: [boundary(35, 130, 790, 290, "Application"), boundary(870, 130, 295, 290, "Model provider", true)],
    nodes: [
      block("store", 70, 175, 260, 175, search ? "Saved passages" : "The handbook", ["3-4 · 6 · leave", "10-11 · expenses", "15-16 · remote work"], {
        part: "store",
        tag: search ? "docs.sqlite" : "handbook.md",
        kind: "store",
      }),
      block(
        "payload",
        460,
        175,
        320,
        175,
        "Request",
        sent
          ? search
            ? ["the question", "leave · part-time", { text: "12,880 of 20,000 units", tone: "ok" }]
            : ["the question", "all four passages", { text: "22,640 of 20,000 units", tone: "bad" }]
          : ["the question", { text: "which passages?", tone: "muted" }],
        { part: "request", tag: "ACTUAL PAYLOAD", kind: "data", active: fits },
      ),
      block(
        "model",
        905,
        175,
        225,
        175,
        "Model invocation",
        [
          "reads this request",
          sent
            ? search
              ? { text: "answers, naming 3-4", tone: "ok" }
              : { text: "refused: too long", tone: "bad" }
            : { text: "answer: pending", tone: "muted" },
        ],
        { part: "model", tag: "STATELESS CALL", kind: "external", active: fits },
      ),
    ],
    wires: [
      wire(
        [
          [330, 262],
          [460, 262],
        ],
        search ? "best 2" : "all 4",
        { active: sent },
      ),
      wire(
        [
          [780, 262],
          [905, 262],
        ],
        "send",
        { active: fits },
      ),
      wire(
        [
          [1017, 350],
          [1017, 470],
          [200, 470],
          [200, 350],
        ],
        search ? "search_knowledge(query, limit=2)" : "no search: nothing chooses what to send",
        { active: fits, reply: true },
      ),
    ],
    extra: note(
      35,
      505,
      "What is sent",
      "A passage enters a request only when a search returns it. Each one carries its key, so the answer can say where it came from.",
    ),
  };
}

function memory(m) {
  const store = m.nodes.find((n) => n.id === "store");
  const sent = !!m.result;
  const count = m.result?.facts.length ?? 0;
  const facts =
    store.items.length && !/^No saved facts/.test(store.items[0])
      ? store.items
      : [{ text: store.items[0] || "no saved facts", tone: "muted" }];
  return {
    title: "Saved facts enter a fresh request; earlier messages do not",
    subtitle: "Memory storage is separate from conversation history; saved facts are added to each request",
    height: 650,
    kind: "Memory architecture",
    groups: [
      boundary(35, 135, 350, 400, "What exists before the run"),
      boundary(450, 135, 715, 400, "New run · fresh conversation"),
    ],
    nodes: [
      block("store", 65, 180, 290, 150, "memory.json", facts, {
        part: "store",
        tag: "SAVED FACTS",
        kind: "store",
        maxLines: 3,
        active: sent && count > 0,
      }),
      block("session", 65, 365, 290, 150, "New session", [{ text: "0 earlier messages", tone: "muted" }], {
        part: "session",
        tag: "EMPTY",
        kind: "store",
      }),
      block("hook", 490, 380, 260, 130, "Before each request", ["facts() → system"], {
        part: "request",
        tag: "before_request",
        kind: "gate",
        active: sent,
      }),
      block("request", 860, 380, 265, 130, "Request", ["fresh conversation", `${count} fact(s) added`], {
        part: "request",
        kind: "data",
        active: sent,
      }),
    ],
    wires: [
      wire(
        [
          [355, 255],
          [425, 255],
          [425, 420],
          [490, 420],
        ],
        "saved facts",
        { active: sent && count > 0 },
      ),
      wire(
        [
          [355, 480],
          [490, 480],
        ],
        "messages",
        { active: sent },
      ),
      wire(
        [
          [750, 445],
          [860, 445],
        ],
        "list",
        { active: sent },
      ),
    ],
    extra: note(
      35,
      570,
      "State lifetime",
      [
        "A new session does not delete saved facts, and it holds none of the earlier messages.",
        "Saving is an external effect and may require approval. " +
          "This browser experiment keeps sample facts only in the tab.",
      ],
      true,
    ),
  };
}
function revisions(m) {
  const sent = !!m.result;
  const state = m.settings.state;
  const forgotten = state === "forgotten";
  const found = sent && m.result.payload.found.length > 0;
  return {
    title: "A search reads the latest row of a key, if it is still eligible",
    subtitle: "Data-flow diagram · append-only archive → latest row per key → expiry and deletion → result",
    height: 590,
    kind: "Data flow",
    groups: [boundary(35, 130, 790, 290, "Knowledge store"), boundary(870, 130, 295, 290, "Tool result", true)],
    nodes: [
      block(
        "archive",
        70,
        175,
        260,
        175,
        "Every revision",
        ["language r1 · Python", "language r2 · Rust", forgotten ? "language r3 · deleted" : { text: "r2 expires at 20", tone: "muted" }],
        { part: "archive", tag: "APPEND-ONLY", kind: "store" },
      ),
      block(
        "filter",
        460,
        175,
        320,
        175,
        "Latest, then eligible",
        [
          `latest row of the key: r${forgotten ? 3 : 2}`,
          sent
            ? found
              ? { text: "expires 20 > now 10", tone: "ok" }
              : { text: forgotten ? "deleted = 1" : "expires 20 ≤ now 30", tone: "bad" }
            : { text: "expired or deleted?", tone: "muted" },
        ],
        { part: "filter", tag: "BEFORE RANKING", kind: "gate", active: sent },
      ),
      block(
        "result",
        905,
        175,
        225,
        175,
        "search_knowledge",
        [
          sent
            ? found
              ? { text: "language r2", tone: "ok" }
              : { text: "nothing found", tone: "bad" }
            : { text: "result: pending", tone: "muted" },
          found ? "source: profile-v2" : { text: "r1 never returns", tone: "muted" },
        ],
        { part: "result", tag: "TOOL OUTPUT", kind: "data", active: found },
      ),
    ],
    wires: [
      wire(
        [
          [330, 262],
          [460, 262],
        ],
        "latest per key",
        { active: sent },
      ),
      wire(
        [
          [780, 262],
          [905, 262],
        ],
        found ? "eligible" : "left out",
        { active: found },
      ),
    ],
    extra: note(
      35,
      505,
      "Order of the filters",
      "The latest row is chosen first. Expiry and deletion are checked on that row only, so a superseded row is never reconsidered.",
    ),
  };
}

export function engineeringSpec(model, options = {}) {
  const builders = {
    durable: durability,
    async: asynchrony,
    messages,
    system,
    tools,
    loop,
    stream,
    sessions,
    resume,
    compaction,
    safety,
    eval: evaluation,
    subagents,
    mcp,
    hooks,
    output,
    retrieval,
    memory,
    revisions,
  };
  layout = { boxes: [], labels: [], groups: [], notes: [], wires: [], badges: [] };
  try {
    const spec =
      model.id === "runtime"
        ? architecture(model.lessons, model.stage)
        : model.id in expandedDefaults
          ? expandedFigure(model, { block, wire, note, boundary, caption, text })
          : builders[model.id](model, options);
    spec.top ??= TOP;
    spec.layout = layout;
    return spec;
  } finally {
    layout = null;
  }
}

// The height a figure draws at, legend included. Lets a walkthrough give each of its states the same box.
export function engineeringHeight(model, options = {}) {
  const spec = engineeringSpec(model, options);
  const bottom = Math.max(spec.height, ...spec.layout.notes.map((n) => n.y + n.h + 24));
  const key = spec.legend === false ? { height: 0 } : legend(spec.layout, bottom, spec.activeLabel, spec.width, spec.key);
  return bottom + key.height - spec.top;
}

export function renderEngineering(model, options = {}) {
  const spec = engineeringSpec(model, options);
  const width = spec.width || WIDTH;
  // A figure with `pad` is drawn that much wider on each side; what stands in it keeps its place.
  const pad = spec.pad || 0;
  const prefix = `eng-${model.id}-${options.mode || "overview"}-${options.expanded ? "large" : "inline"}`;
  const selected = options.part || model.nodes?.[0]?.id;
  const bottom = Math.max(spec.height, ...spec.layout.notes.map((n) => n.y + n.h + 24));
  const key =
    spec.legend === false
      ? { markup: "", height: 0, text: "" }
      : legend(spec.layout, bottom, spec.activeLabel, spec.width, spec.key);
  const height = Math.max(bottom + key.height - spec.top, options.minHeight || 0);
  const scoped = style.replace(
    /([^{}]+)\{/g,
    (_, selectors) =>
      selectors
        .split(",")
        .map((selector) => (selector.trim().startsWith("@media") ? selector.trim() : `#${prefix} ${selector.trim()}`))
        .join(",") + "{",
  );
  const paths = spec.wires.map((w) => (typeof w === "string" ? w : w.path)).join("");
  const labels = spec.wires.map((w) => (typeof w === "string" ? "" : w.label)).join("");
  let body = `${spec.groups.join("")}${spec.behind ? spec.extra : ""}${paths}${spec.nodes.join("")}${labels}
    ${spec.behind ? "" : spec.extra || ""}${spec.front || ""}${key.markup}`;
  if (selected)
    body = body.replaceAll(`data-scene-node="${selected}"`, `data-scene-node="${selected}" data-selected="true"`);
  const marker = (suffix, cls) => `<marker id="${prefix}-arrow${suffix}" viewBox="0 0 10 10" markerWidth="8"
      markerHeight="8" refX="9.5" refY="5" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
      <path class="e-head ${cls}" d="M0 1L10 5L0 9Z"/></marker>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" id="${prefix}" width="${width + 2 * pad}" height="${height}"
    class="engineering-art" data-figure="${model.id}"
    viewBox="${-pad} ${spec.top} ${width + 2 * pad} ${height}" role="${model.id === "runtime" ? "group" : "img"}"
    ${// The home map is named by an attribute: a title element would show as a tooltip wherever the pointer rests.
      model.id === "runtime" ? `aria-label="${esc(spec.title)}" aria-describedby="${prefix}-desc">`
        : `aria-labelledby="${prefix}-title ${prefix}-desc">
    <title id="${prefix}-title">${esc(spec.title)}</title>`}<desc id="${prefix}-desc">${esc(spec.subtitle)}.
      ${esc(model.caption || "Select a subsystem to explore its learning question.")}${
        key.text ? ` Legend: ${esc(key.text)}.` : ""
      }</desc>
    <defs>
      ${marker("", "")}${marker("-ACTIVE", "is-active")}
      ${marker("-BLOCKED", "is-blocked")}${marker("-FAINT", "is-faint")}
      <pattern id="${prefix}-prefill" width="6" height="6" patternUnits="userSpaceOnUse">
        <path class="e-hatch-line" d="M-1 1L1 -1M0 6L6 0M5 7L7 5" stroke-width="1"/>
      </pattern>
      <pattern id="${prefix}-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="7" height="7" fill="#fbe9e7"/><path d="M0 0V7" stroke="#b3261e" stroke-width="2.2"/>
      </pattern>
      <style>${scoped
        .replaceAll("#HATCH", `#${prefix}-hatch`)
        .replaceAll("#PREFILL", `#${prefix}-prefill`)}</style></defs>
    <rect class="e-bg" x="${-pad}" y="${spec.top}" width="${width + 2 * pad}" height="${height}"/>
    ${body
      .replaceAll("#ARROW", `#${prefix}-arrow`)
      .replaceAll("#PREFILL", `#${prefix}-prefill`)
      .replaceAll("#HATCH", `#${prefix}-hatch`)}
  </svg>`;
}

// What a stage is about, in one sentence under the map. The parts it adds and changes are marked on the map itself,
// so the line does not list them; the whole runtime has no line.
export function stageLine(stage) {
  return stage ? esc(STAGE_CHANGES[stage].line) : "";
}

// The home map. Given the curriculum's `groups`, it has an axis of the stages beside it that draws the map as it
// stands after each stage; `stage` is the group shown, or none for the whole runtime. A stage the map has reached
// is marked on the axis: every stage up to the one shown, or all of them for the whole runtime. The axis is as tall
// as the map's ground: it is told how much of the figure lies over the ground, in it and under it. A block of
// colour stands behind the item shown, at row `--at`: one for each stage from 0, then the whole runtime.
export function renderRuntimeMap(lessons = [], { stage = null, groups = [] } = {}) {
  const model = {
    id: "runtime",
    lessons,
    stage,
    caption: "The loop calls the model and the tools; context decides what the model sees from the saved history.",
  };
  const stages = groups.filter((group) => group.id in STAGE_CHANGES);
  const shown = stage ? stages.findIndex((group) => group.id === stage) : stages.length;
  const art = renderEngineering(model);
  const [, left, top, wide, total] = art.match(/viewBox="(\S+) (\S+) (\S+) (\S+)"/).map(Number);
  // The sentence under the map starts where the map's key starts, and opens on the stage's number as the axis shows it.
  const said = (id) => id ? `<span class="map-line-n" aria-hidden="true">${stages.findIndex((group) => group.id === id) + 1}</span><span>${
    stageLine(id)}</span>` : "";
  const [, groundTop, ground] = art.match(/class="e-region is-ground" x="\S+" y="(\S+)" width="\S+" height="(\S+)"/).map(Number);
  // The axis ends on the whole runtime: a node after the last stage, reached only when the whole runtime is shown.
  const reached = shown + 1;
  const control = stages.length ? `<div class="map-stages" role="group" aria-label="Show the runtime after a stage"
      style="--over:${groundTop - top};--ground:${ground};--under:${total - ground - (groundTop - top)};--stages:${
        stages.length};--reached:${reached};--at:${shown};grid-template-rows:${groundTop - top}fr repeat(${stages.length + 1}, ${
        ground / (stages.length + 1)}fr) ${total - ground - (groundTop - top)}fr">
      ${stages.map((group, i) => `<button type="button"${i <= shown ? ' class="is-reached"' : ""} style="grid-row:${
        i + 2}" data-action="map-stage" data-stage="${esc(group.id)}"
        aria-pressed="${stage === group.id}"><span class="map-stage-n">${i + 1}</span>${esc(group.label)}</button>`).join("")}
      <button type="button"${stage ? "" : ' class="is-reached"'} style="grid-row:${stages.length + 2}" data-action="map-stage" data-stage=""
        aria-pressed="${!stage}"><span class="map-stage-n is-end" aria-hidden="true"></span>All</button>
      <span class="map-stage-box" aria-hidden="true"></span>
    </div>
    <div class="map-stage-line" style="padding-left:${((KEY_LEFT - left) / wide * 100).toFixed(2)}%"><p aria-live="polite" data-stage-line>${
      said(stage)}</p>${
      // Every stage's line, laid unseen under the one shown, so the row is as tall as the longest and nothing moves.
      [null, ...stages.map((group) => group.id)].map((id) => `<p aria-hidden="true">${said(id)}</p>`).join("")}</div>` : "";
  return `<figure class="runtime-map" data-visual="runtime" data-scene-mode="overview"${
    stage ? ` data-stage="${esc(stage)}"` : ""}>
    <div class="engineering-viewport" tabindex="0" aria-label="Agent runtime architecture diagram">
      ${art}</div>${control}</figure>`;
}
