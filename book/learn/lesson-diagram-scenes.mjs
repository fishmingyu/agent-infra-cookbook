import { mark } from "./marks.mjs";
import { programExpenses } from "./lesson-diagram-content.mjs";

const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

const name = (label, part) => `<span class="diagram-name"${part ? ` data-part="${part}"` : ""}>
  ${part ? mark(part, 16) : ""}${escape(label)}</span>`;

function datum(cell, state, options) {
  const { variant = "", label = cell.title, markPart = cell.part, timed = false, reveal = false } = options;
  return `<div class="diagram-datum ${variant}" data-cell="${cell.id}" data-tone="${state.tone}"
    ${reveal ? `data-reveal aria-hidden="${state.tone === "idle"}"` : ""}
    ${timed ? `style="--start:${cell.column + 1};--span:${cell.span};--elapsed:${state.elapsed ?? 0}"` : ""}>
    ${options.leading ?? ""}${name(label, markPart)}
    <span class="diagram-detail">${escape(state.detail)}</span>
    <span class="diagram-status"><span>${escape(state.status)}</span></span>
    ${options.coverage ? `<div class="plan-coverage" aria-hidden="true" style="--initial-coverage:${state.coverage ?? 0}">
      <span class="plan-months"><span>Jul</span><span>Aug</span><span>Sep</span></span>
      <span class="plan-coverage-track"><i class="plan-coverage-fill"></i><span></span><span></span><span></span></span>
    </div>` : ""}
    ${timed ? '<i class="schedule-elapsed" aria-hidden="true"></i>' : ""}
    ${cell.id === "request-4" ? '<i data-anchor="page-arrival" aria-hidden="true"></i><i data-anchor="style-arrival" aria-hidden="true"></i>' : ""}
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

function schedule(id, spec, cell) {
  const lane = index => `
    <div class="diagram-lane">
      ${name(spec.rows[index].name, spec.rows[index].part)}
      <div class="diagram-lane-bars">
        ${spec.cells.filter(item => item.row === index).map(item =>
          cell(item.id, { variant: item.waiting ? "schedule-bar schedule-queue" : "schedule-bar", timed: true, reveal: true })).join("")}
      </div>
    </div>`;
  return `<div class="diagram-schedule" style="--columns:${spec.columns}">
    <div class="diagram-axis">
      ${name(spec.axis)}
      <div class="diagram-ticks">${spec.ticks.map((tick, index) =>
        `<span data-diagram-tick="${index}" style="--at:${index / spec.columns * 100}%">${escape(tick)}</span>`).join("")}</div>
    </div>
    <div class="diagram-time-area">
      <div class="diagram-time-guides" aria-hidden="true">
        <span class="diagram-time-cursor"></span>
      </div>
      ${id === "subagents" ? `
        ${lane(0)}
        <div class="schedule-group">
          ${name("Two Children", "multi")}
          ${lane(1)}${lane(2)}${lane(3)}
        </div>
        <div class="schedule-difference" aria-hidden="true"><span>2 units saved</span></div>` : `
        ${lane(0)}
        <div class="schedule-group">
          ${name("Tools", "tools")}
          ${spec.rows.slice(1).map((_, index) => lane(index + 1)).join("")}
        </div>`}
    </div>
  </div>`;
}

const scenes = {
  subagents: schedule,
  async: schedule,
  planning: (_id, _spec, cell) => `<div class="diagram-plan">
    <div class="plan-inputs">
      ${name("Quarter Coverage", "loop")}
      ${cell("source-a", { variant: "plan-source", coverage: true })}${cell("source-b", { variant: "plan-source", coverage: true })}
    </div>
    ${cell("compare", { variant: "plan-comparison" })}
  </div>`,
  program: (_id, _spec, cell) => `<div class="diagram-program">
    <div class="program-head"><span></span><h3>Tool Work</h3>${name("Context", "context")}</div>
    <div class="program-route">
      ${name("Individual Calls", "loop")}
      <div class="program-tools program-calls">
        ${cell("first")}${cell("rows")}
      </div>
      <div class="program-context">
        ${cell("members", { variant: "context-entry" })}
        ${cell("expenses", { variant: "context-entry" })}
        ${cell("sum", { variant: "program-total" })}
      </div>
    </div>
    <div class="program-route">
      ${name("One Program", "tools")}
      <div class="program-tools program-local">
        <span class="program-ledger-label">Expense reads</span>
        <div class="program-ledger">
          ${programExpenses.map(({ id }) => cell(id, { variant: "program-operand", reveal: true })).join("")}
        </div>
        ${cell("program", { variant: "program-accumulator", reveal: true })}
      </div>
      <div class="program-context program-return">
        <span class="program-await">No result returned yet</span>
        ${cell("result", { variant: "program-total", reveal: true })}
      </div>
    </div>
  </div>`,
};

export function lessonDiagramScene(id, spec, state, stage) {
  const byId = new Map(spec.cells.map(item => [item.id, item]));
  const cell = (key, options = {}) => datum(byId.get(key), state.cells[key], options);
  return `<div class="diagram-scene" data-frame="${state.position}" data-stage="${stage}" data-settled="true">
    ${scenes[id](id, spec, cell, state)}
    ${spec.links ? dependencyPaths(id, spec.links) : ""}
    <div class="diagram-motions" aria-hidden="true"></div>
  </div>`;
}
