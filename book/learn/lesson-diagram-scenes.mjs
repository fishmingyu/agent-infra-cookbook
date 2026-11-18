import { mark } from "./marks.mjs";

const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

const name = (label, part) => `<span class="diagram-name"${part ? ` data-part="${part}"` : ""}>
  ${part ? mark(part, 16) : ""}${escape(label)}</span>`;

function datum(cell, state, { variant = "", label = cell.title, markPart = cell.part, timed = false } = {}) {
  return `<div class="diagram-datum ${variant}" data-cell="${cell.id}" data-tone="${state.tone}"
    ${timed ? `style="--start:${cell.column + 1};--span:${cell.span}"` : ""}>
    ${name(label, markPart)}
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

function schedule(id, spec, cell) {
  const lane = index => `
    <div class="diagram-lane">
      ${name(spec.rows[index].name, spec.rows[index].part)}
      <div class="diagram-lane-bars">
        ${spec.cells.filter(item => item.row === index).map(item =>
          cell(item.id, { variant: "schedule-bar", timed: true })).join("")}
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
        <span class="diagram-overlap"></span><span class="diagram-time-cursor"></span>
      </div>
      ${id === "subagents" ? `
        ${lane(0)}
        <div class="schedule-group">
          ${name("Two Children", "multi")}
          ${lane(1)}${lane(2)}${lane(3)}
        </div>` : `
        ${lane(0)}
        <div class="schedule-group">
          ${name("Tools", "tools")}
          ${lane(1)}${lane(2)}${lane(3)}
        </div>`}
    </div>
  </div>`;
}

const scenes = {
  subagents: schedule,
  async: schedule,
  coordination: (_id, _spec, cell) => `<div class="diagram-publication">
    <div class="publication-drafts">
      <div>${name("Ada", "multi")}${cell("ada", { variant: "draft-sheet" })}</div>
      <div>${name("Bo", "multi")}${cell("bo", { variant: "draft-sheet" })}</div>
    </div>
    <div class="publication-report">
      <h3>Shared Report</h3>
      <div class="publication-history">${cell("older")}${cell("latest")}</div>
    </div>
  </div>`,
  planning: (_id, _spec, cell) => `<div class="diagram-plan">
    <div class="plan-inputs">
      ${name("Plan Inputs", "loop")}
      ${cell("source-a")}${cell("source-b")}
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
      ${cell("sum", { variant: "program-total" })}
    </div>
    <div class="program-route">
      ${name("One Program", "tools")}
      <div class="program-tools program-local">
        <span class="program-rows" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
        ${cell("program")}
      </div>
      ${cell("result", { variant: "program-total" })}
    </div>
  </div>`,
  durable: (_id, _spec, cell) => `<div class="diagram-recovery">
    <div class="recovery-row recovery-head">
      <span></span><h3>Before Crash</h3><h3>Crash</h3><h3>After Restart</h3>
    </div>
    <div class="recovery-row recovery-process">
      ${name("Agent Loop", "loop")}${cell("call")}${cell("crash")}${cell("resume")}
    </div>
    <div class="recovery-row recovery-journal">
      ${name("Run Journal")}${cell("intent")}${cell("result")}${cell("decision")}
    </div>
    <div class="recovery-row recovery-external">
      ${name("Order System")}${cell("order", { variant: "recovery-effect" })}
      <span class="recovery-effect-line" aria-hidden="true"><i></i></span>
    </div>
  </div>`,
  approvals: (_id, _spec, cell) => `<div class="diagram-approvals">
    <div class="approval-lane approval-head">
      ${name("Reviewer")}${name("Run Journal")}${name("Tools", "tools")}
    </div>
    <div class="approval-lane">
      ${cell("review-a", { variant: "approval-slip" })}${cell("journal-a")}${cell("tool-a")}
    </div>
    <div class="approval-lane">
      ${cell("review-b", { variant: "approval-slip" })}${cell("journal-b")}${cell("tool-b")}
    </div>
  </div>`,
  eval: (_id, _spec, cell) => `<div class="diagram-evaluation">
    ${name("Fresh Sessions", "session")}
    <div class="evaluation-trials">${["one", "two", "three", "four"].map(id => cell(id)).join("")}</div>
    <div class="evaluation-measures">
      <div class="evaluation-scored">
        ${cell("scored")}
        <div class="evaluation-ratio" role="img" aria-label="Two passes and one failure, among three scored trials" data-score-meter hidden>
          <i></i><i></i><i></i>
        </div>
      </div>
      ${cell("any", { variant: "evaluation-rate" })}${cell("all", { variant: "evaluation-rate" })}
    </div>
  </div>`,
  trajectory: (_id, _spec, cell) => `<div class="diagram-outcomes">
    <div class="outcome-answer">
      ${cell("answer", { variant: "outcome-quote" })}
      ${cell("text-grade", { variant: "outcome-check" })}
    </div>
    <div class="outcome-record">
      ${cell("tool")}${cell("world")}
      ${cell("world-grade", { variant: "outcome-check" })}
    </div>
  </div>`,
};

export function lessonDiagramScene(id, spec, state) {
  const byId = new Map(spec.cells.map(item => [item.id, item]));
  const cell = (key, options) => datum(byId.get(key), state.cells[key], options);
  return `<div class="diagram-scene">
    ${scenes[id](id, spec, cell)}
    ${spec.links ? dependencyPaths(id, spec.links) : ""}
    <div class="diagram-motions" aria-hidden="true"></div>
  </div>`;
}
