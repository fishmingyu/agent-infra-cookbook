// The home map: the runtime the course builds, drawn as it stands after each stage, with the stages beside it.
import { ICONS } from "./elements.mjs";
import { MOTION, flight } from "./figure-motion.mjs";
import { lessonNumber, numberedLessons } from "./learning-path.mjs";
import { MARKS, mark } from "./marks.mjs";
import { emphasis } from "./text.mjs";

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

const LID = 10; // vertical room a store's lid takes from its content
// The map's type sizes, in its own units. It is shown at 0.83 of its size or more, on a desktop as on a phone
// (scenes.css), so each stands over the figures' 11px floor. A part's name is `part`; a narrow part's on a phone,
// `narrow`; that of a smaller part, one that belongs to another, `minor`.
const SIZE = { part: 17, narrow: 15, minor: 14.5, wire: 14, tab: 13.5, caps: 13.5 };

// Advance widths used for layout, after Lab Sans semibold, which sets about a twelfth narrower than the Arial metrics
// below.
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

// Colors come from the page theme (scenes.css); the fallbacks are its light values.
const style = `
  .e-text{fill:var(--fig-ink,#12171b);font-family:var(--sans,"Lab Sans","Lab Sans Fallback",Arial,sans-serif)}
  .e-caps{fill:var(--fig-muted,#485461);font-size:${SIZE.caps}px;font-weight:600}
  .e-region.is-ground{fill:var(--fig-external,#f1f4f8)}
  .e-region.is-panel{fill:var(--fig-bg,#ffffff);stroke:var(--fig-group-line,#c3ccd5);stroke-width:1}
  .e-shape{fill:var(--fig-node,#ffffff);stroke:var(--fig-stroke,#c3ccd5);stroke-width:1}
  .e-lid{fill:none;stroke:var(--fig-stroke,#c3ccd5);stroke-width:1}
  .e-name{font-size:${SIZE.part}px;font-weight:600}.e-name.is-narrow{font-size:${SIZE.narrow}px}
  .e-name.is-minor{fill:var(--fig-muted,#485461);font-size:${SIZE.minor}px;font-weight:400}
  .part-mark{color:var(--fig-ink,#12171b)}
  .c-yours .e-shape{fill:var(--fig-you-pale,#e8f2ee);stroke:var(--fig-you-line,#8cc0a8)}
  .c-yours .part-mark{color:var(--fig-you,#00743e)}
  .c-runs .e-shape{fill:var(--fig-model-pale,#e8f1f6);stroke:var(--fig-model-line,#8cbad3)}
  .c-runs .part-mark{color:var(--fig-model,#00669e)}
  .c-reach .e-shape{fill:var(--fig-tool-pale,#f5efe8);stroke:var(--fig-tool-line,#cdae8c)}
  .c-reach .part-mark{color:var(--fig-tool,#904c00)}
  .c-data .e-shape{fill:var(--fig-store-pale,#f1eff6);stroke:var(--fig-store-line,#b9b0d4)}
  .c-data .e-lid{stroke:var(--fig-store-line,#b9b0d4)}.c-data .part-mark{color:var(--fig-store,#6450a0)}
  .c-loop .e-shape{fill:var(--fig-loop-pale,#dbeefe)}
  .c-loop .part-mark{color:var(--fig-accent-ink,#004f7b)}.c-loop .e-name{fill:var(--fig-accent-ink,#004f7b)}
  .c-outside .e-shape{fill:var(--fig-node,#ffffff);stroke:var(--fig-group-line,#c3ccd5)}
  .c-outside .e-name{fill:var(--fig-muted,#485461)}
  .e-block{cursor:pointer}.e-block:hover .e-shape,.e-block:hover .e-lid{stroke:var(--fig-accent,#00669e)}
  .e-block.is-active .e-shape{stroke:var(--fig-accent,#00669e);stroke-width:1.7}
  .e-block.is-new .e-shape,.e-block.is-new .e-lid{stroke:var(--fig-accent,#00669e);stroke-width:2}
  .e-change circle{fill:var(--fig-warn-pale,#fae8d7);stroke:var(--fig-warn,#7e4a00);stroke-width:1}
  .e-change-mark{fill:none;stroke:var(--fig-warn,#7e4a00);stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}
  .e-new circle{fill:var(--fig-accent,#00669e);stroke:var(--fig-bg,#ffffff);stroke-width:1}
  .e-new-mark{fill:none;stroke:var(--fig-on-accent,#ffffff);stroke-width:3.4;stroke-linecap:round}
  .e-tab{fill:var(--fig-node,#ffffff);stroke:var(--fig-stroke,#c3ccd5);stroke-width:1}
  .e-badge-text{fill:var(--fig-muted,#485461);font-size:${SIZE.tab}px;font-weight:700}
  .is-core .e-tab{fill:var(--fig-loop-pale,#dbeefe);stroke:var(--fig-accent,#00669e)}
  .is-core .e-badge-text{fill:var(--fig-accent-ink,#004f7b)}
  .is-done .e-tab{fill:var(--fig-ok-pale,#ddf1e2);stroke:var(--fig-ok,#006a38)}
  .e-check{fill:none;stroke:var(--fig-ok,#006a38);stroke-width:3.2;stroke-linecap:round;stroke-linejoin:round}
  .e-badge:hover .e-tab,.e-badge:focus .e-tab{stroke:var(--fig-accent,#00669e);stroke-width:1.7}
  .e-badge:hover .e-badge-text,.e-badge:focus .e-badge-text{fill:var(--fig-accent-ink,#004f7b)}
  .e-hit{fill:transparent;stroke:none}.e-ring{fill:none;stroke:none}.e-badge:focus-visible{outline:none}
  .e-badge:focus-visible .e-ring{stroke:var(--fig-accent,#00669e);stroke-width:2}
  .e-route{fill:none;stroke:var(--fig-line,#8794a1);stroke-width:1.2;stroke-linejoin:round;stroke-linecap:round}
  .e-route.is-active{stroke:var(--fig-accent,#00669e);stroke-width:2}.e-route.is-reply{stroke-dasharray:1.5 4}
  .e-head{fill:var(--fig-line,#8794a1)}.e-head.is-active{fill:var(--fig-accent,#00669e)}
  .e-wire-label{fill:var(--fig-muted,#485461);font-size:${SIZE.wire}px}
  .e-wire-label.is-active{fill:var(--fig-accent-ink,#004f7b);font-weight:500}
  .e-lap{pointer-events:none}.e-lit{fill:none;stroke:var(--fig-accent,#00669e);stroke-width:2;opacity:0}
  .e-lap-message{fill:var(--fig-accent,#00669e);stroke:var(--fig-bg,#ffffff);stroke-width:2.5;opacity:0}
`;

const text = (x, y, lines, cls, { anchor = "start", step = 0 } = {}) =>
  `<text class="e-text ${cls}" x="${x}" y="${y}" text-anchor="${anchor}">${[lines].flat().map((line, i) =>
    `<tspan x="${x}" dy="${i ? step : 0}">${esc(line)}</tspan>`).join("")}</text>`;

// A region, with its name in its top right corner: `is-ground`, the gray ground that stands for everything outside the
// runtime, or `is-panel`, the white panel on it that is the runtime.
function region(layout, look, [x, y, w, h], label) {
  const wide = sansWidth(label, SIZE.caps), right = x + w - 18;
  layout.groups.push({ x, y, w, h, label });
  layout.labels.push({ x: right - wide, y: y + 12, w: wide, h: SIZE.caps + 3, text: label });
  return `<rect class="e-region ${look}" x="${x}" y="${y}" width="${w}" height="${h}" rx="12"/>
    ${text(right, y + 24, label, "e-caps", { anchor: "end" })}`;
}

// A part's outline: a cylinder for storage, a box for the rest.
function shape(kind, x, y, w, h) {
  if (kind !== "store")
    return `<rect class="e-shape" x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(8, h / 3)}"/>`;
  const rx = w / 2, ry = Math.min(6, h / 4);
  return `<path class="e-shape" d="M${x} ${y + ry}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}
      A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}Z"/>
      <path class="e-lid" d="M${x} ${y + ry}A${rx} ${ry} 0 0 0 ${x + w} ${y + ry}"/>`;
}

// A line through `points`, and its name at `x`, `y`: solid for a call, dotted for the reply to it, and in the accent
// for the loop's own (`active`). Where the names of a call and its reply stand one over the other, each opens on a
// small head turned the `way` its line goes.
function wire(layout, points, label = "", { x, y, anchor = "start", active = false, reply = false, arrow = true,
  way = "" } = {}) {
  const state = active ? "is-active" : "";
  layout.wires.push({ active, reply, points, label });
  const path = `<path class="e-route ${state}${reply ? " is-reply" : ""}" d="${points.map(([px, py], i) =>
    `${i ? "L" : "M"}${px} ${py}`).join(" ")}"${arrow ? ` marker-end="url(#ARROW${active ? "-ACTIVE" : ""})"` : ""}/>`;
  if (!label) return { path, name: "" };
  const lead = way ? 12 : 0, w = sansWidth(label, SIZE.wire) + lead, left = anchor === "middle" ? x - w / 2 : x;
  layout.labels.push({ x: left, y: y - SIZE.wire, w, h: SIZE.wire + 4, text: label });
  return { path, name: `<g class="${state}">${way ? `<path class="e-head ${state}" d="M${left} ${
    y - (way === "down" ? 8 : 1.5)}h8l-4 ${way === "down" ? 6.5 : -6.5}z"/>` : ""}${
    text(left + lead, y, label, `e-wire-label ${state}`)}</g>` };
}

// The key under the map, two rows of five: the loop's lines and what each color does in a run; then how a lesson's tab
// is marked, and a part the stage shown adds or changes. An entry the map does not draw now keeps its cell, unseen, so
// the key is as tall at every stage and choosing one never moves what is under it. A phone's map has no tabs, and
// neither has its key. The key stands outside the map's own box, in the page (renderRuntimeMap).
const KEY_LEFT = 35;
const KEY_ICON = { w: 24, h: 15 };
// A part a stage adds: a plus on a disc in the accent. The outline such a part has too is no key to it, since the Loop
// is outlined at every stage.
const newMark = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}"/><path class="e-new-mark"
  transform="translate(${cx - r} ${cy - r}) scale(${r / 12})" d="M12 7v10M7 12h10"/>`;
// A part a stage changes: Lucide's pencil on a small warn-pale disc.
const changeMark = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}"/><g class="e-change-mark"
  transform="translate(${cx - r * 0.62} ${cy - r * 0.62}) scale(${(r * 1.24) / 24})">${ICONS.pencil}</g>`;
// A completed lesson: Lucide's check, in place of the lesson's number.
const checkMark = (cx, cy, size) => `<g class="e-check" transform="translate(${cx - size / 2} ${cy - size / 2}) scale(${
  size / 24})">${ICONS.check}</g>`;
function keyEntries({ fresh, changed }, done, phone) {
  const swatch = (color) =>
    `<g class="c-${color}"><rect class="e-shape" x="0" y="0" width="22" height="15" rx="4"/></g>`;
  const tab = (state, inside) =>
    `<g class="${state}"><rect class="e-tab" x="0" y="0" width="22" height="15" rx="7.5"/>${inside}</g>`;
  const number = text(11, 11, "01", "e-badge-text", { anchor: "middle" });
  const rows = [
    [[`<path class="e-route is-active" d="M0 7.5H18"/><path class="e-head is-active" d="M16 3.5L24 7.5L16 11.5Z"/>`,
      "agent loop"], [swatch("runs"), "control"], [swatch("data"), "conversation"], [swatch("reach"), "outside access"],
    [swatch("yours"), "your code"]],
    [...(phone ? [] : [[tab("is-core", number), "core lesson"], [tab("", number), "optional lesson"],
      [tab("is-done", checkMark(11, 7.5, 13)), "completed", done]]),
    [`<g class="e-new">${newMark(11, 7.5, 7.5)}</g>`, "new part", fresh.length > 0],
    [`<g class="e-change">${changeMark(11, 7.5, 7.5)}</g>`, "changed part", changed.length > 0]]];
  return rows.flatMap((entries, row) => entries.map(([icon, label, shown = true], column) =>
    ({ icon, label, shown, row: row + 1, column: column + 1 })));
}

// The key as the page shows it: a list on equal columns, inset as far from the map's sides as its parts' columns are
// (`--key-inset`, a share of the map's width). Each entry is its icon, drawn with the map's own classes, and its name.
const keyInset = (left, wide) => ((KEY_LEFT - left) / wide).toFixed(4);
function keyMarkup(entries, left, wide) {
  return `<ul class="map-key" aria-label="Key" style="--key-inset:${keyInset(left, wide)}">${entries.map(({ icon,
    label, shown, row, column }) =>
    `<li${shown ? "" : ' class="is-unseen" aria-hidden="true"'} data-key="${esc(label)}" style="--row:${
      row};--column:${column}"><svg class="map-key-icon" width="${KEY_ICON.w}" height="${KEY_ICON.h}"
      viewBox="0 0 ${KEY_ICON.w} ${KEY_ICON.h}" overflow="visible" aria-hidden="true">${icon}</svg><span>${
      esc(label)}</span></li>`).join("")}</ul>`;
}

// Which part of the runtime each lesson is about. The home map hangs a lesson's numbered tab on its part, and a
// lesson's page names that part at its top, as a link back to the map.
export const PART_LESSONS = {
  interface: ["always-on", "eval", "trajectory", "final-state", "resolved", "tracing", "improve", "optimize", "evolve",
    "recursive"],
  multi: ["subagents", "handoffs", "agent-messages", "coordination", "swarm", "teams", "architectures"],
  agents: ["remote-agents", "harness", "workers", "ask", "integrate"],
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
// What a part is, in the row under the map's sentence at the stage that adds it. The first stage adds the whole loop at
// once, so its parts are told together, in the order a run meets them (`story`). MCP Servers stand in the row of the
// client that reaches them.
export const PART_SAYS = {
  memory: "facts worth keeping, saved for later conversations",
  hooks: "functions of your own that the loop runs at set points",
  mcp: "lets the agent use tools that other programs, the MCP servers, offer",
  sandbox: "runs commands, and limits where they write and what they reach on the network",
  multi: "other agents, each running a loop like this one",
  agents: "on another server, or a whole program such as Claude Code or Codex",
};
// What each stage of the course adds to the runtime and what it changes in a part already there, by the curriculum's
// group ids in course order. Every part on the home map, the systems outside included, is added by exactly one
// stage; the map drawn at a stage shows the parts added up to it. A part's changes are printed under the stage's
// line after the part's name, joined by "; ", so each reads as a phrase after it.
export const STAGE_CHANGES = {
  basics: { line: "One loop: ask the model, run the tools, ask again.",
    story: `**App**, a program that uses this runtime, starts a run. **Loop** asks the model through **Model Client**;
      when the model asks for a tool, **Tools** runs it, and the result goes into the next request. **Session** keeps
      every message in memory; **Context** decides which of them the model sees.`,
    adds: ["interface", "loop", "context", "session", "client", "tools", "provider", "world"], changes: [] },
  context: { line: "The conversation survives a restart, and stays small enough to send.",
    adds: ["memory"], changes: [["session", "now saved in a database, so a restart reads it back"],
      ["session", "branches from an earlier message"], ["context", "old messages as a summary"],
      ["context", "the same start each time, so it is cached and costs less"]] },
  extensions: { line: "Your own functions, files of instructions and other programs join the same loop.",
    adds: ["hooks", "mcp", "servers"],
    changes: [["context", "lists each Skill (a file of instructions) and loads its text when the model asks"]] },
  safety: { line: "A call is checked before it runs, and limited while it runs.", adds: ["sandbox"],
    changes: [["tools", "permissions allow or refuse a call, and a person is asked about the risky ones"],
      ["context", "text from outside, such as a web page, arrives labeled as data, not as orders to follow"]] },
  coding: { line: "No new part: the agent edits a project’s files and runs its tests.",
    adds: [], changes: [["world", "a workspace, read by line ranges and changed by exact text"]] },
  verification: { line: "No new part: a check that the app runs decides whether an answer stands.", adds: [],
    changes: [["loop", "the app’s own check on every answer, before it is saved"],
      ["loop", "plans with a check on each step"]] },
  "long-running": { line: "No new part: a run survives a crash, waits for a person and starts by itself.", adds: [],
    changes: [["session", "a journal of each call, for recovery after a crash and for approvals that wait"],
      ["loop", "takes what you type into the next request"], ["interface", "a clock or an event starts a run"]] },
  "tools-at-scale": { line: "No new part: more tools and more calls, with less in each request.", adds: [],
    changes: [["tools", "found by a search, called by a program the model writes, or run in the background"],
      ["mcp", "starts a server only when one of its tools is called"]] },
  "multi-agent": { line: "A second agent gets a task, the whole conversation, a message or a shared record.",
    adds: ["multi"], changes: [] },
  "many-agents": { line: "No new part: one call starts many subagents, or a team stays together.", adds: [],
    changes: [["multi", "one subagent for each item of a list, or a team that shares its tasks"],
      ["client", "every run draws on one budget of tokens, the units a model is billed by"]] },
  orchestration: { line: "Agents that are not part of your program do some of the work.", adds: ["agents"],
    changes: [["multi", "merges their Git branches one at a time"], ["multi", "takes their questions to a person"],
      ["session", "one record of every turn, so a program that takes over reads the turns it missed"]] },
  evaluation: { line: "No new part: many runs of one task, scored by what they did.", adds: [],
    changes: [["interface", "repeats a task, grades each run and reports a score"],
      ["interface", "traces what each run did"]] },
  "self-improvement": { line: "The agent changes its own prompt, skills or code, and keeps what scores better.",
    adds: [], changes: [["interface", "a grader that the agent cannot touch scores each change"],
      ["context", "prompts and skills rewritten from scored runs"],
      ["sandbox", "runs the code that the agent wrote or changed, away from the grader"]] },
};
const STAGES = Object.keys(STAGE_CHANGES);
// The name each part of the home map carries.
export const MAP_PARTS = { interface: "App", multi: "Multi-Agent", loop: "Loop", context: "Context",
  session: "Session", client: "Model Client", tools: "Tools", mcp: "MCP Client", hooks: "Hooks", memory: "Memory",
  sandbox: "Sandbox", provider: "Model API", world: "Internet / File System", servers: "MCP Servers",
  agents: "Outside Agents" };

/** The part a lesson is about: the one that lists it, or else the one that lists the first lesson of its unit. */
export const lessonPart = (lesson) => {
  const lists = (id) => Object.keys(PART_LESSONS).find((part) => PART_LESSONS[part].includes(id));
  return lists(lesson.id) || lists(lesson.parent);
};

// Where the home map is drawn for a phone: a window under 800px, where the page's column would show the wide map, 864
// wide, at less than the 0.83 of its size it has in a wider window, its words and tabs smaller than there (scenes.css).
export const MAP_PHONE = "(max-width: 799px)";
// One plan, laid out for a wide window and for a phone: where each part stands, as [x, y, width, height], and both read
// from the top down. App starts a run on the runtime's top edge. Under it are the Loop and the conversation it reads
// and saves. The Loop's calls go down, to the Model Client and to Tools. On the runtime's lower edge stand its ways
// out, each over the system it reaches: the Model Client, and the three that Tools uses, the Sandbox, the MCP Client
// and Multi-Agent. The phone's map has the same parts and lines, whole on one screen, and leaves the lessons' tabs to
// the list under it, where a finger can press them. `inset`: how far in from a part's left edge its call and reply meet
// it, so its tabs have the rest of that edge; `toolsAt`: where the Loop's call meets Tools; `names`: how far down the
// names of the lines stand that run down the map.
const PLANS = {
  wide: {
    box: [-20, 23, 864, 683], runtime: [20, 96, 784, 464], inset: 16, toolsAt: 264,
    names: { run: 137, client: 440, out: 484 },
    parts: {
      interface: [44, 72, 256, 48],
      hooks: [116, 166, 112, 36], memory: [356, 158, 112, 44],
      loop: [44, 226, 184, 54], context: [320, 226, 184, 54], session: [596, 226, 184, 54],
      tools: [232, 408, 548, 54],
      client: [44, 533, 164, 54], sandbox: [232, 533, 144, 54], mcp: [400, 533, 148, 54], multi: [572, 533, 208, 54],
      provider: [44, 618, 164, 48], world: [232, 618, 144, 48], servers: [400, 618, 148, 48],
      agents: [572, 618, 208, 48],
    },
  },
  phone: {
    box: [-16, 30, 432, 696], runtime: [0, 80, 400, 521], inset: 14, toolsAt: 248,
    names: { run: 120, client: 424, tools: 424, out: 532 },
    parts: {
      interface: [8, 58, 212, 44],
      session: [212, 134, 180, 50], context: [212, 222, 180, 50], memory: [76, 226, 112, 42], hooks: [76, 294, 112, 36],
      loop: [8, 350, 384, 50],
      tools: [104, 462, 288, 44],
      client: [8, 576, 82, 50], sandbox: [104, 576, 96, 50], mcp: [214, 576, 78, 50], multi: [306, 576, 86, 50],
      provider: [8, 656, 82, 48], world: [104, 656, 96, 48], servers: [214, 656, 78, 48], agents: [306, 656, 86, 48],
    },
  },
};

// A lesson's tab on a part's top edge: 20 tall, how far in from the part's left corner the first may stand, and how
// tall a target it is (`hit`). The map is shown at 0.83 of its size or more, so a tab's number is 11px or more on the
// screen, and a target 29 across is 24px. A part's tabs stand 29 apart, each a target as wide as that, where the part
// holds them so; a part with more tabs than that holds stands them closer, 24 apart at the least, so no part or word
// moves. A tab is 4 narrower than that distance, 25 at most and 21 at least, and one with a letter after its number is
// `letter` wider.
const TAB = { h: 20, inset: 6, hit: 29, letter: 7 };
const tabSize = (step) => ({ ...TAB, step, w: Math.min(25, Math.max(21, step - 4)) });
const CLEAR = 6; // the least room between a tab and a line that meets the edge it stands on
// Where a part's tabs stand on its top edge, as their left ends: inside its corners, TAB.inset in from the left one
// and 12 from the right one, where a stage's mark may stand, and CLEAR or more from each line that meets that edge
// (`ports`, left to right). The lines part the edge into stretches, and the tabs are dealt to them in turn from the
// left, in the order of their lessons, so they stand to either side of where the lines meet the part. A stretch at one
// corner holds its tabs against it, one that reaches both corners against the right one, as on a part no line meets,
// and one between two lines centers them. `extras` has how much wider than a number each tab is, and any stretch has
// room for every one of them. Returns the places and the tabs' size: the widest spacing at which the stretches hold
// them all.
function tabPlaces(x, w, ports, extras) {
  const count = extras.length, sum = (widths) => widths.reduce((all, each) => all + each, 0);
  const ends = [x + TAB.inset, ...ports.flatMap((at) => [at - CLEAR, at + CLEAR]), x + w - 12];
  const stretchesAt = (size) => ends.filter((_, i) => i % 2 === 0).map((from, i, all) => ({ from, to: ends[2 * i + 1],
    room: Math.max(0, Math.floor((ends[2 * i + 1] - from - size.w - sum(extras)) / size.step) + 1), tabs: 0,
    first: !i, last: i === all.length - 1 }));
  const sizes = [29, 28, 27, 26, 25, 24].map(tabSize);
  const size = sizes.find((each) => sum(stretchesAt(each).map(({ room }) => room)) >= count) ?? sizes.at(-1);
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
  let taken = 0;
  return { size, places: stretches.flatMap(({ from, to, tabs, first, last }) => {
    const own = extras.slice(taken, taken += tabs), span = tabs * size.step - size.step + size.w + sum(own);
    const start = last ? to - span : first ? from : Math.round((from + to - span) / 2);
    return own.map((_, i) => start + i * size.step + sum(own.slice(0, i)));
  }) };
}

// The map at a `stage`, or the whole runtime without one: the parts added up to that stage, in the places they have on
// the whole map, and only the lines between parts it shows. A part the stage adds has an accent outline and a plus at
// its corner, one it changes a pencil there. The first stage adds every part it shows, so it marks none. On a wide map
// the stage's own lessons are numbered tabs on their parts, and on the whole runtime every lesson is. Each thing drawn
// records its place in `layout`, which the turn of the loop and the tests read.
export function engineeringSpec({ lessons = [], stage = null, done = new Set(), phone = false }) {
  const layout = { boxes: [], labels: [], groups: [], wires: [], fresh: [], changed: [] };
  const plan = PLANS[phone ? "phone" : "wide"], { parts: at, names } = plan;
  const present = new Set(STAGES.slice(0, stage ? STAGES.indexOf(stage) + 1 : undefined)
    .flatMap((id) => STAGE_CHANGES[id].adds));
  const has = (...parts) => parts.every((id) => present.has(id));
  const { adds, changes } = stage ? STAGE_CHANGES[stage] : { adds: [], changes: [] };
  const fresh = new Set(stage === STAGES[0] ? [] : adds);

  const left = (id) => at[id][0], top = (id) => at[id][1];
  const right = (id) => left(id) + at[id][2], foot = (id) => top(id) + at[id][3];
  const across = (id) => left(id) + at[id][2] / 2, level = (id) => top(id) + at[id][3] / 2;
  const port = (id) => left(id) + plan.inset;
  const d = 5; // half the gap between a call and its reply
  const line = (...args) => wire(layout, ...args);
  // A call down the map and the reply beside it, their names one over the other at its right.
  const pair = (x, from, to, [call, reply], y, active = false) => [
    line([[x - d, from], [x - d, to - 2]], call, { x: x + d + 8, y, way: "down", active }),
    line([[x + d, to], [x + d, from + 2]], reply, { x: x + d + 8, y: y + 18, way: "up", active, reply: true })];
  // What one part of the conversation hands the next: along the row they share, or down a phone's column.
  const hands = (from, to, name) => phone
    ? line([[across(from), foot(from)], [across(from), top(to) - 2]], name,
      { x: across(from) + 8, y: (foot(from) + top(to)) / 2 + 4 })
    : line([[left(from), level(from)], [right(to) + 2, level(from)]], name,
      { x: (left(from) + right(to)) / 2, y: level(from) - 7, anchor: "middle" });
  // A plain line: a smaller part to the one it belongs to, and a way out to the system it reaches.
  const joins = (...points) => line(points, "", { arrow: false });
  const turn = top("tools") - 48; // where the wide map's lines from the Loop to Tools turn
  const exit = across("loop");
  // A line is drawn only between two parts the map shows. The loop's own four come in the order its turn takes them.
  const wires = [
    ...pair(port("interface"), foot("interface"), top("loop"), ["run or resume", "events, result"], names.run),
    hands("session", "context", "history"),
    hands("context", "loop", "model’s view"),
    phone
      ? line([[56, top("loop")], [56, level("session")], [left("session") - 2, level("session")]], "save messages",
        { x: 64, y: level("session") + 18 })
      : line([[right("loop") - 20, foot("loop")], [right("loop") - 20, foot("loop") + 28],
        [across("session"), foot("loop") + 28], [across("session"), foot("session") + 2]], "save messages",
      { x: across("context"), y: foot("loop") + 21, anchor: "middle" }),
    ...pair(port("client"), foot("loop"), top("client"), ["request", "response"], names.client, true),
    // The reply takes the upper run, so each leg keeps it on the right, as every pair does.
    ...(phone ? pair(plan.toolsAt, foot("loop"), top("tools"), ["execute", "result"], names.tools, true) : [
      line([[exit - d, foot("loop")], [exit - d, turn + d], [plan.toolsAt - d, turn + d],
        [plan.toolsAt - d, top("tools") - 2]], "execute",
      { x: (exit + plan.toolsAt) / 2, y: turn + d + 17, anchor: "middle", active: true }),
      line([[plan.toolsAt + d, top("tools")], [plan.toolsAt + d, turn - d], [exit + d, turn - d],
        [exit + d, foot("loop") + 2]], "result",
      { x: (exit + plan.toolsAt) / 2, y: turn - d - 7, anchor: "middle", active: true, reply: true })]),
    joins([port("client"), foot("client")], [port("client"), top("provider")]),
    // Until the sandbox stands on that line, Tools reaches the systems below directly.
    ...pair(port("sandbox"), foot("tools"), top(has("sandbox") ? "sandbox" : "world"), ["access", "data"], names.out),
    ...(has("sandbox") ? [joins([port("sandbox"), foot("sandbox")], [port("sandbox"), top("world")])] : []),
    ...(has("mcp") ? [...pair(port("mcp"), foot("tools"), top("mcp"), ["execute", "result"], names.out),
      joins([port("mcp"), foot("mcp")], [port("mcp"), top("servers")])] : []),
    ...(has("multi") ? pair(port("multi"), foot("tools"), top("multi"), ["task", "answer"], names.out) : []),
    ...(has("agents") ? [joins([port("multi"), foot("multi")], [port("multi"), top("agents")])] : []),
    ...(has("hooks") ? [joins([across("hooks"), top("loop")], [across("hooks"), foot("hooks")])] : []),
    ...(!has("memory") ? [] : [phone ? joins([left("context"), level("memory")], [right("memory"), level("memory")])
      : joins([across("memory"), top("context")], [across("memory"), foot("memory")])]),
  ];

  // A part's lessons, each with its number. The lessons of one unit that hang on the same part share a tab, which opens
  // the first of them and is named after the unit. One that is there alone keeps its letter, 02a on Session and 02b on
  // Context, so two tabs never say the same and open two pages.
  const tabsOf = (id) => {
    const tabs = [];
    for (const lesson of phone ? [] : lessons) {
      if (!PART_LESSONS[id]?.includes(lesson.id) || (stage && lesson.group !== stage)) continue;
      const number = lessonNumber(lessons, lesson), unit = number.replace(/-[a-z]$/, "");
      const same = tabs.find((tab) => tab.unit === unit);
      if (!same) tabs.push({ unit, number, title: lesson.short || lesson.title, lessons: [lesson] });
      else {
        same.number = unit;
        same.title = lessons.find((item) => item.id === (lesson.parent || lesson.id)).unit;
        same.lessons.push(lesson);
      }
    }
    return tabs;
  };
  const wider = ({ number, unit }) => number === unit ? 0 : TAB.letter;
  // A tab looks as the lesson does in the list under the map: blue for a core lesson, white for an optional one, and a
  // check on green once it is completed.
  const tabMarkup = (id, tab, x, y, { w, h, step, hit }) => {
    const finished = tab.lessons.every((lesson) => done.has(lesson.id));
    const optional = tab.lessons.every((lesson) => lesson.path === "deep-dive");
    const label = tab.number.replace("-", "");
    layout.labels.push({ x, y: y - h / 2, w, h, text: label, owner: id });
    // A focused tab's ring follows its round ends, 2 wide and at most 2 out from it, its outer edge no further than
    // halfway to the next tab, so it never crosses that tab, as the square of the tab's target would.
    const pad = Math.min(2, (step - w) / 2 - 1), r = h / 2 + pad, long = w + 2 * pad - 2 * r;
    const said = `Lesson ${tab.number}: ${esc(tab.title)}${optional ? ", optional" : ""}${finished ? ", completed" : ""}`;
    return `<a class="e-badge${finished ? " is-done" : optional ? "" : " is-core"}" href="#/lesson/${
      tab.lessons[0].id}/0" aria-label="${said}"><title>${said}</title>
      <path class="e-hit" d="M${x + (w - step) / 2} ${y - hit / 2}h${step}v${hit}h${-step}z"/><rect class="e-tab" x="${
      x}" y="${y - h / 2}" width="${w}" height="${h}" rx="${h / 2}"/>${finished ? checkMark(x + w / 2, y, 15)
      : text(x + w / 2, y + h / 4 - 0.5, label, "e-badge-text", { anchor: "middle" })}<path class="e-ring" d="M${
      x - pad + r} ${y - r}h${long}a${r} ${r} 0 0 1 0 ${2 * r}h${-long}a${r} ${r} 0 0 1 0 ${-2 * r}z"/></a>`;
  };
  // A part: its name opens the lesson that introduces it, and each tab on its top edge the lesson it numbers. `name` is
  // one line or two. A part on the runtime's edge, its way in or a way out, says so with `edge`.
  const part = (id, name, { family, kind = "process", lesson = "", minor = false, narrow = false, edge = false }) => {
    if (!present.has(id)) return "";
    const [x, y, w, h] = at[id], lines = [name].flat(), lid = kind === "store" ? LID : 0;
    const size = minor ? SIZE.minor : narrow ? SIZE.narrow : SIZE.part, step = size + 2;
    // A part of the runtime has a mark before its name; the two are centered together.
    const icon = MARKS[id] ? { size: size > SIZE.narrow ? 18 : 15, gap: 7 } : { size: 0, gap: 0 };
    const long = Math.max(...lines.map((each) => sansWidth(each, size))), wide = icon.size + icon.gap + long;
    const [cx, cy] = [x + w / 2, y + lid + (h - lid) / 2];
    layout.boxes.push({ id, x, y, w, h, kind, edge, width: wide + (narrow ? 10 : 32),
      need: lid + lines.length * step + 10 });
    const ports = [...new Set(layout.wires.flatMap(({ points }) => [points[0], points.at(-1)])
      .filter(([px, py]) => Math.abs(py - y) <= 2 && px > x && px < x + w).map(([px]) => px))].sort((a, b) => a - b);
    const tabs = tabsOf(id), { places, size: tab } = tabPlaces(x, w, ports, tabs.map(wider));
    const what = changes.filter(([changed]) => changed === id).map(([, change]) => change).join("; ");
    const altered = `Changed in this stage: ${what}`;
    // The mark of what the stage does to the part stands at its top right corner, clear of the tabs on that edge. It
    // says it, as its title on hover and to a screen reader.
    const corner = (cls, said, drawing) => {
      layout.labels.push({ x: x + w - 8, y: y - 10, w: 16, h: 16, text: cls, owner: id });
      return `<g class="${cls}" role="img" aria-label="${esc(said)}"><title>${esc(said)}</title>${drawing}</g>`;
    };
    if (fresh.has(id)) layout.fresh.push(id);
    if (what) layout.changed.push(id);
    const body = `<g class="e-block c-${family}${id === "loop" ? " is-active" : ""}${fresh.has(id) ? " is-new" : ""}${
      what ? " is-changed" : ""}" data-component="${id}">${shape(kind, x, y, w, h)}${
      icon.size ? mark(id, icon.size, `x="${cx - wide / 2}" y="${cy - icon.size / 2}" `) : ""}${
      text(cx + (wide - long) / 2, cy + size * 0.33 - ((lines.length - 1) * step) / 2, lines,
        `e-name${minor ? " is-minor" : narrow ? " is-narrow" : ""}`, { anchor: "middle", step })}${
      what ? corner("e-change", altered, changeMark(x + w, y - 2, 8))
        : fresh.has(id) ? corner("e-new", "New in this stage", newMark(x + w, y - 2, 8)) : ""}</g>`;
    return (lessons.some(({ id: one }) => one === lesson) ? `<a href="#/lesson/${lesson}/0">${body}</a>` : body)
      + tabs.map((each, i) => tabMarkup(id, each, places[i], y, { ...tab, w: tab.w + wider(each),
        step: tab.step + wider(each) })).join("");
  };
  // A name on two lines, broken after `mark`: on a phone a way out and the system under it are narrow.
  const broken = (name, after = " ") => name.includes(after)
    ? [name.slice(0, name.indexOf(after) + after.length).trim(), name.slice(name.indexOf(after) + after.length)] : name;
  const fold = (name, after) => phone ? broken(name, after) : name;
  const way = { edge: true, narrow: phone }, system = { family: "outside", narrow: phone };
  return {
    box: plan.box,
    layout,
    regions: [region(layout, "is-ground", plan.box, "Outside"),
      region(layout, "is-panel", plan.runtime, "Agent runtime")],
    wires,
    nodes: [
      part("interface", "App (your code)", { family: "yours", edge: true }),
      part("loop", "Loop", { family: "loop", lesson: "loop" }),
      part("hooks", "Hooks", { family: "yours", lesson: "hooks", minor: true }),
      part("context", "Context", { family: "data", lesson: "compaction" }),
      part("memory", "Memory", { family: "data", kind: "store", lesson: "memory", minor: true }),
      part("session", "Session", { family: "data", kind: "store", lesson: "sessions" }),
      part("tools", "Tools", { family: "reach", lesson: "tools" }),
      part("client", fold("Model Client"), { family: "reach", lesson: "stream", ...way }),
      part("sandbox", "Sandbox", { family: "reach", lesson: "sandbox", ...way }),
      part("mcp", fold("MCP Client"), { family: "reach", lesson: "mcp", ...way }),
      part("multi", fold("Multi-Agent", "-"), { family: "runs", lesson: "subagents", ...way }),
      part("provider", fold("Model API"), system),
      part("world", broken("Internet / File System", "/ "), { ...system, narrow: true }),
      part("servers", fold("MCP Servers"), system),
      part("agents", fold("Outside Agents"), { ...system, lesson: "harness" }),
    ],
  };
}

// One turn of the agent loop, which the home map plays when it comes on the screen and again on each map a stage
// draws (app.mjs, drawOnce): a request leaves the Loop for the Model Client and its response comes back, then a tool
// call leaves for Tools and its result comes back. The message is seen whole for LANDS of each leg, fading in as it
// leaves and out as it lands, and takes `travelFor` the leg's length at the flight's even pace; the part it reaches
// lights its outline while it holds the message. The turn is over in under five seconds, so it needs no control to
// stop it (WCAG 2.2.2), and the map stands as it did before once it is. Its legs are the loop's own lines, the active
// ones, which the map draws in the turn's order: request and response, then execute and result. Returns its steps and
// lights, in milliseconds.
const LAP = [["client", 360], ["loop", 240], ["tools", 360], ["loop", 0]];
export function lapPlan(layout) {
  const lines = layout.wires.filter((w) => w.active);
  let at = 0;
  const steps = [], lights = [];
  for (const [i, [part, hold]] of LAP.entries()) {
    const way = flight(lines[i].points, at);
    steps.push(...way.steps);
    at = way.end;
    lights.push({ part, box: layout.boxes.find((box) => box.id === part), on: way.lands,
      off: at + hold + MOTION.fade });
    at += hold;
  }
  const turn = Math.round(Math.max(at, ...lights.map((light) => light.off)));
  return { turn, steps, lights };
}
function lapMarkup(plan, prefix) {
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

// What a stage is about, in one sentence; the whole runtime has a line of its own (wholeLine). What the stage adds and
// changes in each part is printed after it (stageChanges).
export function stageLine(stage) {
  return stage ? esc(STAGE_CHANGES[stage].line) : "";
}
export const wholeLine = (stages) => `The whole runtime, as the course’s ${stages} stages build it.`;
const WHOLE_STORY = `From the top down: **App** starts a run, and **Loop** keeps it going with what **Context** picks from
  **Session** and **Memory**. Each part on the lower edge, from **Model Client** to **Multi-Agent**, reaches the system
  under it.`;

// Under a stage's sentence, a row for each part it adds, then one for each part it changes, in the order the stage
// lists them: the mark the map draws at that part's corner, the part's name, and what it is or what changes in it. A
// touch screen shows no title, so the rows say it in the page. The first stage, which adds the whole loop, tells its
// parts together (`story`), and the whole runtime, without a stage, how to read the map.
export function stageChanges(stage) {
  const { adds, changes, story } = stage ? STAGE_CHANGES[stage] : { story: WHOLE_STORY };
  if (story) return `<span class="map-line-story">${emphasis(story)}</span>`;
  const row = (icon, id, what) => `<span class="map-line-change"><svg class="map-key-icon" width="16" height="16"
    viewBox="0 0 16 16" aria-hidden="true">${icon}</svg><span><b>${
    esc(MAP_PARTS[id])}</b>: ${esc(what)}.</span></span>`;
  return adds.filter((id) => PART_SAYS[id]).map((id) => row(`<g class="e-new">${newMark(8, 8, 7.5)}</g>`, id, PART_SAYS[id])).join("")
    + [...new Set(changes.map(([id]) => id))].map((id) => row(`<g class="e-change">${changeMark(8, 8, 7.5)}</g>`, id,
      changes.filter(([part]) => part === id).map(([, what]) => what).join("; "))).join("");
}

// The home map. Given the curriculum's `groups`, it has an axis of the stages beside it that draws the map as it
// stands after each stage; `stage` is the group shown, or none for the whole runtime. The axis's line is filled to the
// stage shown, and only that stage's node is filled. A stage of optional lessons alone has the star such a lesson has.
// The axis is as tall as the map's ground. A block of color stands behind the item shown, at row `--at`: one for each
// stage from 0, then the whole runtime.
export function renderRuntimeMap(lessons = [], { stage = null, groups = [], done = new Set(), phone = false } = {}) {
  const { box: [x, y, wide, tall], layout, regions, wires, nodes } = engineeringSpec({ lessons, stage, done, phone });
  const prefix = "eng-runtime", lap = lapMarkup(lapPlan(layout), prefix);
  // The map's own stylesheet styles the key's icons too, and the marks beside the stage's sentence.
  const scoped = style.replace(/([^{}]+)\{/g, (_, selectors) => `${selectors.split(",").map((selector) =>
    `#${prefix} ${selector.trim()},:is(.map-key,.map-line-change) ${selector.trim()}`).join(",")}{`);
  const marker = (suffix, cls) => `<marker id="${prefix}-arrow${suffix}" viewBox="0 0 10 10" markerWidth="8"
      markerHeight="8" refX="9.5" refY="5" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
      <path class="e-head ${cls}" d="M0 1L10 5L0 9Z"/></marker>`;
  const key = keyEntries(layout, done.size > 0, phone);
  // The home map is named by an attribute: a title element would show as a tooltip wherever the pointer rests.
  const art = `<svg xmlns="http://www.w3.org/2000/svg" id="${prefix}" width="${wide}" height="${tall}"
    class="engineering-art" viewBox="${x} ${y} ${wide} ${tall}" role="group"
    aria-label="One loop, and what it reaches." aria-describedby="${prefix}-desc"><desc id="${prefix}-desc">The loop
      calls the model and the tools; context decides what the model sees from the saved history. Legend: ${
      esc(key.filter((entry) => entry.shown).map((entry) => entry.label).join(", "))}.</desc>
    <defs>${marker("", "")}${marker("-ACTIVE", "is-active")}<style>${scoped}${lap.keyframes}</style></defs>
    ${regions.join("")}${lap.rings}${[...wires.map((w) => w.path), ...nodes, ...wires.map((w) => w.name)].join("")
      .replaceAll("#ARROW", `#${prefix}-arrow`)}${lap.message}
  </svg>`;
  const figure = (inside) => `<figure class="runtime-map${phone ? " is-phone" : ""}"${
    stage ? ` data-stage="${esc(stage)}"` : ""}>${inside}</figure>`;
  const viewport = `<div class="engineering-viewport" tabindex="0" aria-label="Agent runtime architecture diagram">
      ${art}</div>${keyMarkup(key, x, wide)}`;
  const stages = groups.filter((group) => group.id in STAGE_CHANGES);
  if (!stages.length) return figure(viewport);

  const shown = stage ? stages.findIndex((group) => group.id === stage) : stages.length;
  // A stage's lessons by number, as the sidebar counts them: one taught in parts is completed when every part is.
  const taught = (id) => numberedLessons(id ? lessons.filter((lesson) => lesson.group === id) : lessons);
  // How many of a stage's lessons the reader has completed, after its name; a finished stage's count is in green.
  const count = (id) => {
    const numbered = taught(id);
    const finished = numbered.filter((unit) => unit.every((lesson) => done.has(lesson.id))).length;
    return numbered.length ? ` <span class="map-stage-count${finished === numbered.length ? " is-done" : ""}">${
      finished}/${numbered.length}<span class="sr-only"> completed</span></span>` : "";
  };
  const optional = (id) =>
    lessons.filter((lesson) => lesson.group === id).every((lesson) => lesson.path === "deep-dive")
      ? `<abbr class="lesson-optional" title="Optional stage">*</abbr>` : "";
  // `map-stage-bar` is the ground the row of stages stands on over a phone's map, whose edges alone fade.
  const axis = `<div class="map-stage-bar"><div class="map-stages" role="group"
      aria-label="Show the runtime after a stage"
      style="--stages:${stages.length};--reached:${shown + 1};--at:${shown}">
      ${stages.map((group, i) => `<button type="button"${i <= shown ? ' class="is-reached"' : ""}
        data-action="map-stage" data-stage="${esc(group.id)}"
        aria-pressed="${stage === group.id}"><span class="map-stage-n">${i + 1}</span><span>${esc(group.label)}${
          optional(group.id)}</span>${count(group.id)}</button>`).join("")}
      <button type="button"${stage ? "" : ' class="is-reached"'} data-action="map-stage" data-stage=""
        aria-pressed="${!stage}"><span class="map-stage-n is-end" aria-hidden="true"></span><span>All</span>${
        count()}</button>
      <span class="map-stage-box" aria-hidden="true"></span>
    </div></div>`;
  // A phone's map has no tabs, so the sentence ends on a way to the lessons of its stage in the list under the map.
  const lessonsOf = (id) => {
    const numbers = taught(id).map(([lesson]) => lessonNumber(lessons, lesson).slice(0, 2));
    return `<button type="button" class="map-line-lessons" data-action="stage-lessons" data-stage="${esc(id ?? "")}">${
      id ? `Go to lessons ${numbers[0]} to ${numbers.at(-1)}` : `Go to all ${numbers.length} lessons`}</button>`;
  };
  // What the stage is about: a sentence that opens on its number, as the axis shows it, then what it adds and changes.
  // On a phone the map stands between the two, so the parts a stage marks are on the screen with the sentence. Every
  // stage's own words are laid unseen under those shown, so the row is as tall as the longest and nothing under it
  // moves (scenes.css).
  const sentence = (id) => `<span class="map-line-n${id ? "" : " is-end"}" aria-hidden="true">${
    id ? stages.findIndex((group) => group.id === id) + 1 : ""}</span><span>${
    id ? stageLine(id) : wholeLine(stages.length)}</span>`;
  const parts = (id) => `${stageChanges(id)}${phone ? lessonsOf(id) : ""}`;
  const words = (name, said) => `<div class="${name}" style="--key-inset:${keyInset(x, wide)}"><p aria-live="polite"
    data-stage-line>${said(stage)}</p>${[null, ...stages.map((group) => group.id)].map((id) =>
    `<p aria-hidden="true" data-line-of="${esc(id ?? "")}"${id === stage ? ' class="is-shown"' : ""}>${said(id)}</p>`)
    .join("")}</div>`;
  return figure(`${axis}${words("map-stage-line", sentence)}${viewport}${words("map-stage-parts", parts)}`);
}
