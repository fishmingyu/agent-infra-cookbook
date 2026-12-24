import { codeBreaks, hangingLines, highlightPython } from "./highlight.mjs";
import { mark } from "./marks.mjs";
import { HANDOFF_ROLES, HANDOFF_SYSTEM, programMembers } from "./lesson-diagram-content.mjs";

const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

// The words stand in a span of their own, so a bar too short for them can end them in an ellipsis.
const name = (label, part) => `<span class="diagram-name"${part ? ` data-part="${part}"` : ""}>
  ${part ? mark(part, 16) : ""}<span class="diagram-label">${escape(label)}</span></span>`;

function datum(cell, state, options) {
  const { variant = "", label = cell.title, markPart = cell.part, reveal = false } = options;
  return `<div class="diagram-datum ${variant}" data-cell="${cell.id}" data-tone="${state.tone}"
    ${reveal ? `data-reveal aria-hidden="${state.tone === "idle"}"` : ""}>
    ${options.leading ?? ""}${name(label, markPart)}
    <span class="diagram-detail">${escape(state.detail)}</span>
    <span class="diagram-status"><span>${escape(state.status)}</span></span>
  </div>`;
}

function dependencyPaths(id, links) {
  return `<svg class="diagram-paths" aria-hidden="true">
    <defs>${["rest", "active"].map(tone => `<marker id="lesson-diagram-${id}-${tone}"
      viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto" markerUnits="userSpaceOnUse">
      <path class="diagram-tip ${tone}" d="M0 0L8 4L0 8Z"/></marker>`).join("")}</defs>
    ${links.map((_, index) => `<path data-link="${index}"/>`).join("")}
  </svg>`;
}

const ACTOR = { user: "you", assistant: "model", tool: "tool" };
// The parts of a cell the frames change: an empty detail and status are hidden.
const changing = (detail, status) => `<span class="diagram-detail">${escape(detail)}</span>
  <span class="diagram-status"><span>${escape(status)}</span></span>`;
const revealed = (def, state) => `data-cell="${def.id}" data-tone="${state.tone}" data-reveal aria-hidden="${state.tone === "idle"}"`;

// A row's code wraps where code may (codeBreaks), as `expense(` / `member="eli")`, never inside a name; prose as prose.
const codeText = (def) => def.prose ? escape(def.title) : codeBreaks(escape(def.title));

// Programmatic Tools: the same total two ways, each a Tools box over a Context box. A Context row says who wrote it;
// a Tools item is a call and what it returned.
function programScene(_id, spec, _cell, item) {
  const row = key => {
    const [def, state] = item(key);
    // A call that carries code shows its opening lines under its name, each on a line of its own, then "…)".
    const opening = def.opening ? `<span class="program-opening">${def.opening.map((line, n) =>
      `<span>${highlightPython(line)}${n === def.opening.length - 1 ? " …)" : ""}</span>`).join("")}</span>` : "";
    return `<div class="program-row${def.prose ? " is-prose" : ""}" ${revealed(def, state)}>
      <span class="player-chip actor-${ACTOR[def.role]}">${def.role}</span><span class="program-text">${
        codeText(def)}${opening}</span>
      ${changing(state.detail, state.status)}</div>`;
  };
  const called = key => {
    const [def, state] = item(key);
    const program = def.kind === "program" ? `<pre class="program-source"><code>${hangingLines(spec.code, highlightPython)}</code></pre>
      <span class="program-inner"><span>members() · expense() × ${programMembers.length}</span> called inside the program</span>` : "";
    return `<div class="program-call${program ? " is-program" : ""}" ${revealed(def, state)}>
      <span class="program-text">${codeText(def)}</span>${changing(state.detail, state.status)}${program}</div>`;
  };
  const count = key => {
    const [def, state] = item(key);
    return `<span class="program-count" data-cell="${def.id}" data-tone="${state.tone}">${changing(state.detail, state.status)}</span>`;
  };
  const way = (side, heading) => {
    const ids = spec.cells.filter(c => c.id.startsWith(side + "-"));
    return `<section class="program-way" data-way="${side}">
      <h3>${escape(heading)}</h3>
      <div class="program-part program-tools">${name("Tools", "tools")}<span class="program-empty" data-empty>Nothing called yet</span>
        ${ids.filter(c => c.kind === "call" || c.kind === "program").map(c => called(c.id)).join("")}</div>
      <div class="program-part program-context"><div class="program-part-head">${name("Context", "context")}${count(side + "-requests")}</div>
        ${ids.filter(c => c.role).map(c => row(c.id)).join("")}</div>
    </section>`;
  };
  // Both totals side by side, which only a phone shows, under the two ways it stands one under the other.
  const totals = () => {
    const [def, state] = item("totals");
    const ways = def.ways.map(([heading, count]) =>
      `<span><span>${escape(heading)}</span><b>${escape(count)}</b></span>`).join("");
    return `<div class="program-totals" ${revealed(def, state)} aria-label="${escape(def.title)}">${ways}${
      changing(state.detail, state.status)}</div>`;
  };
  return `<div class="diagram-program">${way("l", "One call at a time")}${way("r", "One program")}${totals()}</div>`;
}

// Handoffs: the roles side by side, each its section of the system prompt and the tools a request offers while it is
// active; under them, across all three, the runtime's places: what you wrote last, the handoffs extension's state and
// the reply, whose call or answer stands one at a time in one cell; and under those the Request panel. Nothing joins
// them: a reply's call travels down its role's column into the reply.
function handoffScene(_id, spec, _cell, item) {
  const of = kind => spec.cells.filter(c => c.kind === kind);
  const tool = def => {
    const [, state] = item(def.id);
    return `<code class="hand-tool" data-cell="${def.id}" data-tone="${state.tone}">${escape(def.title)}${
      changing(state.detail, state.status)}</code>`;
  };
  const role = def => {
    const [, state] = item(def.id);
    return `<section class="hand-role" data-member="${def.id}">
      <div class="hand-head" data-cell="${def.id}" data-tone="${state.tone}">${name(def.title, "multi")}${
        changing(state.detail, state.status)}</div>
      <div class="hand-place"><h4>Section</h4><p class="hand-section">${escape(def.section)}</p></div>
      <div class="hand-place"><h4>Tools</h4><div class="hand-tools">${
        spec.cells.filter(c => c.kind === "tool" && c.member === def.id).map(tool).join("")}</div></div>
    </section>`;
  };
  const place = def => {
    const [, state] = item(def.id);
    return `<div class="hand-row" data-cell="${def.id}" data-tone="${state.tone}"><span class="hand-name">${
      escape(def.title)}</span>${changing(state.detail, state.status)}</div>`;
  };
  const answer = def => {
    const [, state] = item(def.id);
    return `<div class="hand-reply${def.id.startsWith("answer") ? " is-answer" : ""}" ${revealed(def, state)}><span
      class="hand-call">${escape(def.title)}</span>${changing(state.detail, state.status)}</div>`;
  };
  // The Request panel: what the next request sends. Each role's section and tools stand in one place, the active
  // role's shown; each request's messages, after those of the one before, as the request sends them, who wrote each
  // and its words, a call as its tool's name and arguments.
  const sentRole = def => {
    const [, state] = item(def.id);
    const tools = HANDOFF_ROLES.find(([id]) => id === def.of)[2];
    return `<div class="hand-sent-role" ${revealed(def, state)}>${def.kind === "sent-section"
      ? `<p class="hand-section">${escape(HANDOFF_ROLES.find(([id]) => id === def.of)[1])}</p>`
      : `<div class="hand-tools">${tools.map(name => `<code class="hand-tool">${escape(name)}</code>`).join("")}</div>`}${
      changing(state.detail, state.status)}</div>`;
  };
  const group = def => {
    const [, state] = item(def.id);
    return `<div class="hand-sent" ${revealed(def, state)}>${def.earlier ? `<span class="hand-earlier">${def.earlier} earlier message${
      def.earlier === 1 ? "" : "s"}</span>` : ""}${def.said.map(said => `<div class="hand-said${said.prose ? " is-prose" : ""}"><span
      class="player-chip actor-${ACTOR[said.role]}">${said.role}</span><span class="hand-text">${
        said.prose ? escape(said.text) : codeBreaks(escape(said.text))}</span></div>`).join("")}${
      changing(state.detail, state.status)}</div>`;
  };
  const [head] = of("request"), [, sent] = item(head.id);
  return `<div class="diagram-handoffs">
    <div class="hand-roles">${of("role").map(role).join("")}</div>
    <section class="hand-runtime">${of("place").map(place).join("")}
      <div class="hand-row is-reply"><span class="hand-name">Reply</span><div class="hand-slot" data-reserve>${
        of("reply").map(answer).join("")}<span class="hand-empty" data-empty>Nothing yet</span></div></div>
    </section>
    <section class="hand-request">
      <div class="hand-request-head" data-cell="${head.id}" data-tone="${sent.tone}">${name(head.title)}${
        changing(sent.detail, sent.status)}</div>
      <div class="hand-part"><span class="hand-name">System</span><div class="hand-system"><p class="hand-base">${
        escape(HANDOFF_SYSTEM)}</p><div class="hand-slot">${of("sent-section").map(sentRole).join("")}</div></div></div>
      <div class="hand-part"><span class="hand-name">Tools</span><div class="hand-slot">${
        of("sent-tools").map(sentRole).join("")}</div></div>
      <div class="hand-part"><span class="hand-name">History</span><div class="hand-history">${
        of("sent").map(group).join("")}<span class="hand-empty" data-empty>Nothing sent yet</span></div></div>
    </section>
  </div>`;
}

const scenes = {
  handoffs: handoffScene,
  program: programScene,
};

export function lessonDiagramScene(id, spec, state, stage) {
  const byId = new Map(spec.cells.map(item => [item.id, item]));
  const cell = (key, options = {}) => datum(byId.get(key), state.cells[key], options);
  const item = key => [byId.get(key), state.cells[key]];
  return `<div class="diagram-scene" data-frame="${state.position}" data-stage="${stage}" data-settled="true">
    ${scenes[id](id, spec, cell, item)}
    ${spec.links ? dependencyPaths(id, spec.links) : ""}
    <div class="diagram-motions" aria-hidden="true"></div>
  </div>`;
}
