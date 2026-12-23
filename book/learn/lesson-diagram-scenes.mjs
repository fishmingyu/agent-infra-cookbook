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
    ${options.coverage ? `<div class="plan-coverage" aria-hidden="true" style="--initial-coverage:${state.coverage ?? 0}">
      <span class="plan-months"><span>Jul</span><span>Aug</span><span>Sep</span></span>
      <span class="plan-coverage-track"><i class="plan-coverage-fill"></i><span></span><span></span><span></span></span>
    </div>` : ""}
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
    return `<div class="program-row${def.prose ? " is-prose" : ""}" ${revealed(def, state)}>
      <span class="player-chip actor-${ACTOR[def.role]}">${def.role}</span><span class="program-text">${
        codeText(def)}</span>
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
  return `<div class="diagram-program">${way("l", "One call at a time")}${way("r", "One program")}</div>`;
}

// Agent Teams: the places a piece of work or a message is in. Each member has its status, its mailbox and its
// Session, side by side; the Board's task list stands under them, and over them on a phone (lesson-diagrams.css).
// Nothing joins them: what moves is drawn moving.
const CHIP = { user: "you", assistant: "model", notice: "runtime", tool: "tool" };
function teamScene(_id, spec, _cell, item) {
  const of = (kind, owner) => spec.cells.filter(c => c.kind === kind && (!owner || c.member === owner));
  const head = def => {
    const [, state] = item(def.id);
    return `<div class="team-head" data-cell="${def.id}" data-tone="${state.tone}">${name(def.title, def.part)}
      ${changing(state.detail, state.status)}</div>`;
  };
  const mail = def => {
    const [, state] = item(def.id);
    return `<div class="team-row is-mail" ${revealed(def, state)}><span class="team-text">${escape(def.title)}</span>
      ${changing(state.detail, state.status)}</div>`;
  };
  const entry = def => {
    const [, state] = item(def.id);
    // What a person or a model writes is prose; a notice's header and a tool's call are code.
    return `<div class="team-row${["user", "assistant"].includes(def.role) ? " is-prose" : ""}" ${revealed(def, state)}><span class="player-chip actor-${CHIP[def.role]}">${def.role}</span>
      <span class="team-text">${escape(def.title)}</span>${changing(state.detail, state.status)}</div>`;
  };
  // What a task needs and who holds it at which revision stand together, columns of the row on a wide card and one
  // line under its name on a phone.
  const task = def => {
    const [, state] = item(def.id);
    return `<div class="team-task" ${revealed(def, state)}><span class="team-task-id">${escape(def.title)}</span>
      <span class="team-task-what">${escape(def.what)}</span><span class="team-task-more"><span class="team-needs">${
        escape(def.needs)}</span><span class="diagram-detail">${escape(state.detail)}</span></span>
      <span class="diagram-status"><span>${escape(state.status)}</span></span></div>`;
  };
  // A member's Session stands over its mailbox, so the mailbox is the last place in its column, next to the lane over
  // the Board along which mail goes from one member to another: a message rises from the lane into a mailbox, and
  // from the mailbox into the Session's last row, crossing nobody's rows.
  const member = def => `<section class="team-member" data-member="${def.id}">${head(def)}
    <div class="team-place"><h4>Session</h4><div class="team-slot">${of("entry", def.id).map(entry).join("")}</div></div>
    <div class="team-place is-mailbox"><h4>Mailbox</h4><div class="team-slot is-mailbox">${of("mail", def.id).map(mail).join("")}
      <span class="team-empty" data-empty>Empty</span></div></div>
  </section>`;
  return `<div class="diagram-team">
    <div class="team-members">${of("member").map(member).join("")}</div>
    <div class="team-lane" data-lane aria-hidden="true"></div>
    <section class="team-board"><div class="team-board-head">${name("Board · Task List")}</div>
      <div class="team-slot is-tasks">${of("task").map(task).join("")}<span class="team-empty" data-empty>No tasks yet</span></div>
    </section>
  </div>`;
}

// Handoffs: the roles side by side, each its section of the system prompt and the tools a request offers while it is
// active; under them, across all three, the runtime's places: what you wrote last, the handoffs extension's state and
// the reply, whose call or answer stands one at a time in one cell; and under those the Request panel. As in Agent
// Teams nothing joins them: a reply's call travels down its role's column into the reply.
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

// An Agent That Edits Itself: the archive as a tree that grows, a version per node, each a step right of its parent.
// A version stands where it will stand from the start, unseen until its frame, so nothing moves as the tree grows.
// A column is how many diffs a version is from the seed, and says so over it: a generation is a round of tokens, so
// one generation's children can stand in different columns.
function versionTree(_id, spec, _cell, item) {
  const node = def => {
    const [, state] = item(def.id);
    return `<div class="tree-version" ${revealed(def, state)} style="grid-column:${def.depth + 1};grid-row:${def.row}">
      <span class="tree-id">${escape(def.title)}</span>${changing(def.detail, state.status)}</div>`;
  };
  const depth = Math.max(...spec.cells.map(c => c.depth)) + 1;
  const columns = Array.from({ length: depth }, (_, n) =>
    n ? `${n} diff${n === 1 ? "" : "s"} from the seed` : "The seed");
  return `${name("Tools · read_amount", "tools")}<div class="tree-depths" style="--depths:${depth}">${
    columns.map(text => `<span>${text}</span>`).join("")}</div><div class="diagram-tree" style="--depths:${depth}">${
    spec.cells.map(c => node(c)).join("")}</div>`;
}

// Code breaks after a slash or an underscore, where a path or a name parts, before it breaks inside a word.
const breakable = text => escape(text).replace(/([/_])/g, "$1<wbr>");

// Isolation Levels: four levels side by side, from the one that shares most with the machine, under the page whose
// order they run. Each level is the command's lines over the walls between it and the machine's kernel, outward; the
// machine's kernel runs along the foot, under all four, and what a way out needs stands under it. Like the places of Agent Teams,
// nothing joins them: an attempt travels from its line to where it stops. Every line, output and way out holds its
// room unseen until its frame, so nothing moves as they appear.
function isolationScene(_id, spec, _cell, item) {
  const of = (kind, level) => spec.cells.filter(c => c.kind === kind && (!level || c.level === level));
  // A place no frame gives a status keeps no room for one.
  const said = new Set(spec.stages.flatMap(({ frames }) => frames.flatMap(frame =>
    Object.entries(frame.changes).filter(([, change]) => change.status).map(([key]) => key))));
  const place = (def, className, inner = "") => {
    const [, state] = item(def.id);
    const shown = ["line", "out", "way"].includes(def.kind) ? revealed(def, state)
      : `data-cell="${def.id}" data-tone="${state.tone}"`;
    // An attempt lands on the status it becomes.
    const words = def.kind === "page" || (def.kind === "out" && !def.note)
      ? `<span class="diagram-detail">${breakable(state.detail)}</span><span class="diagram-status"><span></span></span>`
      : ["wall", "kernel"].includes(def.kind) ? `<span class="diagram-detail">${escape(state.detail)}</span>
        <span class="diagram-status"><span data-anchor="status">${escape(state.status)}</span></span>`
        : changing(state.detail, state.status);
    return `<div class="${className}${said.has(def.id) ? "" : " is-silent"}" ${shown}>${inner}${words}</div>`;
  };
  const [page] = of("page");
  const level = (head, index) => {
    const at = head.level, [kernel] = of("kernel", at), [way] = of("way", at);
    const lines = of("line", at).flatMap(line => {
      const out = of("out", at).find(item => item.id === `${line.id}-out`);
      return [place(line, "iso-line", `<code class="iso-command">${breakable(line.title)}</code>`),
        place(out, `iso-out${out.note ? " is-note" : ""}`)];
    });
    return `<section class="iso-level" data-level="${at}" style="--at:${index + 1}">
      <div class="iso-box">
        ${place(head, "iso-head", name(head.title, "sandbox"))}
        <div class="iso-run">${lines.join("")}<span class="iso-empty" data-empty>Nothing run yet</span></div>
        <div class="iso-walls">${of("wall", at).map(wall => place(wall, "iso-wall", name(wall.title))).join("")}</div>
      </div>
      ${place(kernel, "iso-kernel", name(kernel.title))}
      ${place(way, "iso-way", name(way.title))}
    </section>`;
  };
  return `<div class="diagram-isolation">
    ${place(page, "iso-page", `${name(page.title)}<span class="iso-what">${escape(page.what)}</span>`)}
    <div class="iso-levels">
      <div class="iso-host"><span>Machine’s Kernel · ${escape(spec.kernel)}</span></div>
      ${of("head").map(level).join("")}
    </div>
  </div>`;
}

const scenes = {
  teams: teamScene,
  handoffs: handoffScene,
  planning: (_id, _spec, cell) => `<div class="diagram-plan">
    <div class="plan-inputs">
      ${name("The Two Reads", "tools")}
      ${cell("source-a", { variant: "plan-source", coverage: true })}${cell("source-b", { variant: "plan-source", coverage: true })}
    </div>
    ${cell("compare", { variant: "plan-comparison" })}
  </div>`,
  program: programScene,
  "self-edit": versionTree,
  isolation: isolationScene,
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
