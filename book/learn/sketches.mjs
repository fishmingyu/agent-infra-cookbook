import { mark as partMark } from "./marks.mjs";
import { emphasis, plain } from "./text.mjs";

// A sketch is a still picture drawn for one section of a lesson: the section's heading, a sentence or two, the
// picture, and under it what the picture costs. The Orchestration lessons are about programs outside the runtime, so
// a sketch draws what the book's other figures have no sign for: a harness under its maker's mark, a process, a file,
// a git branch, a person. A lesson's resources name a sketch by `figure`; SKETCHES draws it.

const escape = (value) => String(value).replace(/[&<>"']/g,
  (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

// Signs for things outside the runtime. The drawings are icons of Lucide (https://lucide.dev), unchanged, under the
// ISC license in lucide-LICENSE.txt; the comment names each icon.
const ICONS = {
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>', // bot
  play: '<polygon points="6 3 20 12 6 21 6 3"/>', // play
  list: '<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>', // list
  terminal: '<path d="M12 19h8"/><path d="m4 17 6-6-6-6"/>', // terminal
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>', // file-text
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>', // folder
  branch: '<line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>', // git-branch
  person: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>', // user
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>', // lock
  check: '<path d="M20 6 9 17l-5-5"/>', // check
  cross: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', // x
  stop: '<rect width="18" height="18" x="3" y="3" rx="2"/>', // square
  pause: '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>', // pause
  screen: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>', // monitor
  back: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>', // undo-2
  question: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>', // circle-help
  box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>', // box
};
export const icon = (name, size = 16) => `<svg class="sk-icon" width="${size}" height="${size}" viewBox="0 0 24 24"
  fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"
  aria-hidden="true">${ICONS[name]}</svg>`;
// A harness's maker's mark, in the text color: the marks the book's reading lists already carry (styles.css). The
// book's own agent has no maker's mark and takes the sign of an agent.
const logo = (name) => (name === "book" ? icon("bot") : `<i class="sk-logo logo-${name}" aria-hidden="true"></i>`);

// A thing in a picture: its sign, its name and, under the name, a few quiet words. Its `tone` is what kind of thing
// it is: a `program` with no model in it, an `agent` that has one, `data` on disk, a `reach` to outside the harness,
// or someone or something `outside` all of them.
const node = (tone, sign, name, under = "") => `<span class="sk-node is-${tone}">${sign}<span class="sk-name"><b>${
  escape(name)}</b>${under ? `<small>${emphasis(under)}</small>` : ""}</span></span>`;
const orchestrator = (under = "") => node("program", icon("bot"), "Orchestrator", under);
const HARNESS = { claude: "Claude Code", openai: "Codex", book: "Our agent" };
const harness = (maker, under = "") => node("agent", logo(maker), HARNESS[maker], under);

// A line with an arrowhead and the name of what goes along it. `way` is right, left, down or up.
const wire = (way, name = "", tone = "") => `<span class="sk-wire is-${way}${tone ? ` is-${tone}` : ""}">${
  name ? `<small>${emphasis(name)}</small>` : ""}<i></i></span>`;

// What a choice gives and what it costs, as two short lines under its picture.
const point = (tone, text) => `<li class="is-${tone}">${icon(tone === "gain" ? "check" : "cross", 14)}<span>${
  emphasis(text)}</span></li>`;
// Choices drawn side by side, one panel each: a number and a name, a small picture, then its points. The one the
// lesson builds carries a badge.
const panels = (name, items) => `<div class="sk-panels sk-${name}" style="--panels:${items.length}">${
  items.map(({ title, built, picture, gain, cost }, at) => `<div class="sk-panel${built ? " is-built" : ""}">
    <h3><span class="sk-count">${at + 1}</span>${escape(title)}</h3>
    <div class="sk-panel-picture">${built ? `<em class="sk-built">Built here</em>` : ""}${picture}</div>
    <ul class="sk-points">${point("gain", gain)}${point("cost", cost)}</ul></div>`).join("")}</div>`;

// ---- Harness as a Worker -------------------------------------------------------------------------------------------

const worker = (maker) => `<div class="sk-worker"><span class="sk-frame-name">${icon("folder", 14)}Worker</span>
  ${harness(maker)}</div>`;
// The orchestrator is an agent. Of its parts only the tools are drawn: the workers are driven from there, so they
// are the row the lines to the workers leave. The name sits in the figure's left margin, each job over a worker.
const orchestratorParts = () => `<div class="sk-orchestrator">
  <div class="sk-orchestrator-head">${icon("bot")}<b>Orchestrator</b><small>an agent</small></div>
  <div class="sk-orchestrator-tools"><span class="sk-tools-name">${partMark("tools", 14)}<b>Tools</b></span>${
    [["play", "Start a worker"], ["list", "Read its events"], ["file", "Keep the record"]].map(
    ([sign, does]) => `<span class="sk-job">${icon(sign, 14)}${does}</span>`).join("")}</div></div>`;
const harnessParts = () => `<div class="sk-parts">
  <div class="sk-parts-you">${node("outside", icon("person"), "You")}<div class="sk-pair is-upright">${
    wire("down", "request")}${wire("up", "answer")}</div></div>
  ${orchestratorParts()}
  ${["claude", "openai", "book"].map((maker) => `<div class="sk-parts-worker"><div class="sk-pair is-upright">${
    wire("down", "prompt")}${wire("up", "events")}</div>${worker(maker)}</div>`).join("")}</div>`;

// One event a harness printed: its type, as Codex names it, and what it carried. A row of "…" stands for lines
// left out.
const event = (kind, carried = "") => (kind === "…" ? `<li class="is-more">…</li>`
  : `<li><small>${kind}</small><span>${carried}</span></li>`);
// The start of the thread id of the real Codex turn the picture shows (docs/phase27-orchestration.md).
const SESSION_ID = "01a24f61-528d…";
const SESSION = `<mark>${SESSION_ID}</mark>`;
// The two turns examples/76_drive_harness.py starts with: the prompt and the command the Codex adapter makes for it,
// and for the first the events of that turn, a real one with its reading commands and checks left out. The second
// turn's command is the note under the picture.
const ARGS = "-s workspace-write";
export const TURNS = [
  { prompt: "Add a travel total to report.py.", command: `codex exec ${ARGS} --json -`, events: [
    ["thread.started", SESSION],
    ["agent_message", "“I’ll check how report.py calculates totals, then add the travel total and run the project tests.”"],
    ["…"], ["file_change", "<code>report.py</code>"], ["…"],
    ["command_execution", "<code>.venv/bin/python -m pytest -q</code>"],
    ["agent_message", "“Added travel_total() to report.py. … All 3 project tests passed.”"], ["turn.completed"]] },
  { prompt: "Add a changelog line for it.", command: `codex exec ${ARGS} resume ${SESSION} --json -` },
];
// What the orchestrator has for a turn: the prompt, and the command it starts Codex with.
const turnStart = ({ prompt, command }) => `<div class="sk-start"><span class="sk-said">“${escape(prompt)}”</span>
  <span class="sk-does">starts Codex with</span><span class="sk-command">${icon("terminal", 14)}<code>${command}</code></span></div>`;
// One process of Codex, in Codex's lane: the events it reports while it runs, in order, and then its end.
const turnProcess = ({ events }) => `<div class="sk-process"><div class="sk-prints">Events it reports</div>
  <ol class="sk-events">${events.map((item) => event(...item)).join("")}</ol>
  <div class="sk-exit">then the process ends</div></div>`;
const turnWires = () => `<div class="sk-pair">${wire("right", "prompt")}${wire("left", "events")}</div>`;
const harnessTurn = () => `<div class="sk-turns">
  <div class="sk-strip is-program">${icon("bot")}<b>Orchestrator</b></div><span></span>
  <div class="sk-strip is-agent">${logo("openai")}<b>Codex</b><small>one process for the turn</small></div>
  ${turnStart(TURNS[0])}${turnWires()}${turnProcess(TURNS[0])}</div>`;

// How a turn can end, one row each, drawn on one scale of time: the process as a bar from its launch, what ended it
// as a sign where it ended, and what the orchestrator may do next. `run` is how far the bar reaches, in hundredths.
const ENDS = [
  ["completed", 72, "ok", "check", "a final event reports **success**", "Use the answer."],
  ["failed", 54, "bad", "cross", "a final event reports **an error**", "Read the error, then resume the session or stop."],
  ["interrupted", 40, "held", "stop", "**the orchestrator stops it**: an interrupt, a time limit",
    "Resume the session and ask what was done."],
  ["exited", 62, "none", "", "the process ends with **no final event**", "Count the work as not done, whatever the exit code."],
  ["unknown", 30, "lost", "", "**the orchestrator stops** before the harness does",
    "Start nothing: the process may still be running."],
];
const endRow = ([status, run, tone, sign, saw, next]) => `<div class="sk-end is-${tone}">
  <b class="sk-status">${status}</b>
  <div class="sk-track" style="--run:${run}%"><i class="sk-ran"></i>${tone === "lost" ? `<i class="sk-maybe"></i>` : ""}
    <span class="sk-ended">${sign ? icon(sign, 12) : ""}</span><span class="sk-saw">${emphasis(saw)}</span></div>
  <span class="sk-next">${emphasis(next)}</span></div>`;
export const ENDINGS = ENDS.map(([status]) => status);
const turnEnds = () => `<div class="sk-ends">
  <div class="sk-end is-head"><span>The turn is</span><span>From the launch to its end</span><span>Then</span></div>
  ${ENDS.map(endRow).join("")}</div>`;

const stack = (...items) => `<div class="sk-stack">${items.join("")}</div>`;
const both = (down, up) => `<div class="sk-pair is-upright">${wire("down", down)}${wire("up", up)}</div>`;
const driveWays = () => panels("ways", [
  { title: "A process for each turn", built: true,
    picture: stack(orchestrator(), both("prompt", "events"), harness("openai", "exits after the turn")),
    gain: "**Nothing to keep alive.** A turn is a command line and the lines it prints.",
    cost: "**Nothing goes in mid-turn.** A question the harness would ask a person gets no reply." },
  { title: "Native SDK / App Server",
    picture: stack(orchestrator(), `<div class="sk-pair is-upright is-open">${wire("both", "native protocol")}</div>`,
      harness("openai", "stays running")),
    gain: "**More can be sent** while the turn runs.",
    cost: "**A client for each harness.** Claude Code and Codex each speak a different protocol." },
  { title: "Agent Client Protocol",
    picture: stack(orchestrator(), `<div class="sk-pair is-upright is-open">${wire("both", "one protocol")}</div>`,
      `<span class="sk-adapter">adapter</span>`, harness("openai")),
    gain: "**One protocol** for every harness that has an adapter.",
    cost: "**Each harness needs an adapter**, and what the adapter leaves out cannot be used." },
  { title: "A terminal",
    picture: stack(orchestrator(), both("keys", "the screen"), node("outside", icon("screen"), "Terminal"), harness("openai")),
    gain: "**Works with any harness** a person can use.",
    cost: "**No events.** It reads a screen and guesses whether the harness is idle." },
]);

// ---- Parallel Workers -------------------------------------------------------------------------------------------

// The four tasks of examples/77_isolate_workers.py: the paths each may write, a directory and its tests, and the
// tasks it comes after.
const owns = (name) => [`${name}/*`, `tests/test_${name}.py`];
export const TASKS = [
  { name: "travel-total", writes: owns("travel") },
  { name: "meals-total", writes: owns("meals") },
  { name: "lodging-total", writes: owns("lodging") },
  { name: "export", writes: owns("export"), after: ["travel-total", "meals-total", "lodging-total"] },
];
// The branches as git draws them: every task's branch leaves Kim's commit on main, and the branch of a task that
// comes after others starts from their commits, on lines drawn lighter than a branch's own. Main runs on to the
// right with nothing taken in. A row is 52px; the graph is 420px wide.
const ROW = 52, AT = { fork: 40, commit: 170, bus: 262, merge: 310, last: 380 };
const laneY = (row) => ROW / 2 + ROW * row;
function branchGraph() {
  const first = TASKS.filter((task) => !task.after), last = TASKS.length;
  const leave = (row, to) => `<path d="M${AT.fork} ${laneY(0)}V${laneY(row) - 8}Q${AT.fork} ${laneY(row)} ${AT.fork + 8} ${
    laneY(row)}H${to}"/>`;
  // A task's commit runs into the branch that takes it in, on a line of its own.
  const join = (row) => `<path class="is-read" d="M${AT.commit} ${laneY(row)}C${AT.bus} ${laneY(row)} ${AT.bus} ${laneY(last)} ${
    AT.merge} ${laneY(last)}"/>`;
  const dot = (x, row, kind = "") => `<circle class="${kind}" cx="${x}" cy="${laneY(row)}" r="6"/>`;
  // What a dot is, said once for each kind, over the first of its kind.
  const said = (x, row, words, under = false) => `<text x="${x}" y="${laneY(row) + (under ? 23 : -13)}">${words}</text>`;
  return `<svg class="sk-graph" width="420" height="${ROW * (last + 1)}" viewBox="0 0 420 ${ROW * (last + 1)}" aria-hidden="true">
    <path class="is-main" d="M8 ${laneY(0)}H412"/>
    ${first.map((_, at) => leave(at + 1, AT.commit) + join(at + 1)).join("")}${leave(last, AT.last)}
    ${dot(AT.fork, 0, "is-main")}${first.map((_, at) => dot(AT.commit, at + 1)).join("")}${
    dot(AT.merge, last, "is-merge")}${dot(AT.last, last)}
    ${said(AT.fork + 44, 0, "Kim’s commit")}${said(AT.commit, 1, "the task’s commit")}${said(AT.merge, last, "starts from the three", true)}${said(AT.merge + 20, 0, "nothing merged into main")}</svg>`;
}
const branchName = (name, under) => `<span class="sk-branch">${icon("branch")}<span class="sk-name"><b>${name}</b><small>${
  under}</small></span></span>`;
// A file, or a directory when the name ends in a slash or a pattern for what is in one.
const fileName = (name, tone = "") => `<span class="sk-file${tone ? ` is-${tone}` : ""}">${
  icon(/\/\*?$/.test(name) ? "folder" : "file", 14)}<code>${name}</code></span>`;
const taskBranches = () => `<div class="sk-branches" style="--rows:${TASKS.length + 1}">
  <span class="sk-head">Branch, and its worktree</span><span class="sk-head">Commits</span><span class="sk-head">Its task may write</span>
  ${branchName("main", "Kim’s own checkout")}
  <div class="sk-graph-cell">${branchGraph()}</div>
  <span class="sk-writes">${fileName("FORMAT.md", "shared")}${fileName("report.py", "shared")}<small>no task</small></span>
  ${TASKS.map((task) => `${branchName(task.name, `<code>worktrees/${task.name}</code>`)}
  <span class="sk-writes">${task.writes.map((path) => fileName(path)).join("")}</span>`).join("")}
</div>`;

// Tasks over time, a row each. A segment is [from, to, kind, words, sign]: a `run` is a turn, a harness at work; a
// `wait` is a task with no harness yet; a `parked` task has asked and holds no place. `sign` is how a turn ended.
const SIGNS = { done: "check", back: "back", asked: "question" };
const segment = ([from, to, kind, words = "", sign = ""]) => `<span class="sk-seg is-${kind}${sign ? ` ends-${sign}` : ""}"
  style="grid-column:${from + 1} / ${to + 1}">${kind === "parked" ? icon("pause", 12) : ""}<span>${words}</span>${
  sign ? `<i>${icon(SIGNS[sign], 12)}</i>` : ""}</span>`;
// How many harnesses run in each unit of time, as runs of one count: [from, to, count].
export function running(rows, units) {
  const counts = [...Array(units)].map((_, at) => rows.filter(([, segments]) =>
    segments.some(([from, to, kind]) => kind === "run" && from <= at + 1 && at + 1 < to)).length);
  return counts.reduce((runs, count, at) => {
    const last = runs.at(-1);
    if (last && last[2] === count) last[1] = at + 2;
    else runs.push([at + 1, at + 2, count]);
    return runs;
  }, []);
}
const schedule = (name, units, rows, spans, keys) => `<div class="sk-schedule sk-${name}" style="--units:${units}">
  ${spans ? `<div class="sk-row is-spans"><span></span>${spans.map(([from, to, words, tone = ""]) =>
    `<span class="sk-span${tone ? ` is-${tone}` : ""}" style="grid-column:${from + 1} / ${to + 1}">${words}</span>`).join("")}</div>` : ""}
  ${rows.map(([task, segments]) => `<div class="sk-row"><b>${task}</b>${segments.map(segment).join("")}</div>`).join("")}
  <div class="sk-row is-count"><span>Harnesses running</span>${running(rows, units).map(([from, to, count]) =>
    `<span class="sk-running${count ? "" : " is-none"}" style="grid-column:${from + 1} / ${to + 1}">${count}</span>`).join("")}</div>
  <div class="sk-keys">${keys.map(([kind, words, sign]) => `<span><span class="sk-seg is-${kind}${sign ? ` ends-${sign}` : ""} is-key">${
    kind === "parked" ? icon("pause", 12) : ""}${sign ? `<i>${icon(SIGNS[sign], 12)}</i>` : ""}</span>${words}</span>`).join("")}</div></div>`;
// examples/77_isolate_workers.py with two places: its starts, the turn sent back and its ends, in the order it prints.
export const CAP_RUN = [
  ["travel-total", [[1, 5, "run", "turn 1", "done"]]],
  ["meals-total", [[1, 7, "run", "turn 1", "back"], [7, 11, "run", "turn 2", "done"]]],
  ["lodging-total", [[1, 5, "wait", "no place free"], [5, 9, "run", "turn 1", "done"]]],
  ["export", [[1, 11, "wait", "comes after the three above"], [11, 15, "run", "turn 1", "done"]]],
];
const workerCap = () => schedule("cap", 14, CAP_RUN, null, [
  ["run", "a turn: one harness at work"], ["wait", "no harness yet"], ["run", "committed on its branch", "done"],
  ["run", "sent back, in the same session", "back"]]);

// What git lists after a turn, each path beside the verdict the task's `writes` gives it, and what follows.
const changedPath = (name, allowed) => `<li class="is-${allowed ? "ok" : "bad"}">${icon(allowed ? "check" : "cross", 12)}<code>${
  name}</code><span>${allowed ? "it may write" : "it may not write"}</span></li>`;
const checked = (turn, paths, tone, verdict, follows) => `<div class="sk-checked">
  <h3>After turn ${turn}, git lists</h3><ul>${paths.map(([name, allowed]) => changedPath(name, allowed)).join("")}</ul>
  ${wire("down")}<div class="sk-verdict is-${tone}"><b>${verdict}</b><span>${emphasis(follows)}</span></div></div>`;
const turnCheck = () => `<div class="sk-check">
  <div class="sk-allowed"><h3>The task</h3><span class="sk-task"><b>meals-total</b><small>may write</small>${
    TASKS[1].writes.map((path) => fileName(path)).join("")}</span>
    <p>${emphasis("Its worker also edits `FORMAT.md` in its first turn.")}</p></div>
  ${checked(1, [["FORMAT.md", false], ["meals/total.py", true], ["tests/test_meals.py", true]], "back", "sent back",
    "The next prompt names `FORMAT.md`, in the same session.")}
  <span class="sk-carry">${wire("right", "turn 2")}</span>
  ${checked(2, [["meals/total.py", true], ["tests/test_meals.py", true]], "ok", "done",
    "Both are committed on the branch `meals-total`.")}
  <div class="sk-others"><span><b>refused</b> A path outside, and no try left: nothing is committed, and a person reads the worktree.</span>
    <span><b>failed</b> The turn did not complete: no paths are compared.</span></div></div>`;

// Two workers and what stands between them, small, for a panel.
const mini = (letter, ...inside) => `<div class="sk-mini"><span class="sk-mini-name">Worker ${letter}</span>${inside.join("")}</div>`;
const held = (name, by) => `<span class="sk-file is-held">${icon("lock", 12)}<code>${name}</code><small>${by}</small></span>`;
const shared = (words) => `<span class="sk-shared">${words}</span>`;
const isolationTiers = () => panels("tiers", [
  { title: "One checkout, paths locked",
    picture: `<div class="sk-tier"><div class="sk-minis">${mini("A")}${mini("B")}</div>
      <div class="sk-checkout"><span class="sk-frame-name">${icon("folder", 14)}one checkout</span>${held("travel/", "A")}${
      held("meals/", "B")}</div></div>`,
    gain: "**Nothing to copy.** A lock keeps two workers off one file.",
    cost: "**Every file is shared.** One worker’s tests read the other’s half-made change." },
  { title: "A worktree each", built: true,
    picture: `<div class="sk-tier"><div class="sk-minis">${mini("A", fileName("travel/"), `<small>${icon("branch", 12)}travel-total</small>`)}${
      mini("B", fileName("meals/"), `<small>${icon("branch", 12)}meals-total</small>`)}</div>${
      shared("one host: ports · caches · credentials")}</div>`,
    gain: "**Files and a branch for each worker**, in one history.",
    cost: "**The host is shared:** ports, databases, caches, the credentials in the home directory." },
  { title: "A container each",
    picture: `<div class="sk-tier"><div class="sk-minis is-boxed">${mini("A", fileName("travel/"), `<small>its own ports</small>`)}${
      mini("B", fileName("meals/"), `<small>its own ports</small>`)}</div>${shared("one host")}</div>`,
    gain: "**Processes and ports apart too.** A worker breaks only its own.",
    cost: "**An image to build and start** for each worker." },
]);

// ---- Ask and Wake -------------------------------------------------------------------------------------

// The first question of examples/79_call_orchestrator.py, and Kim's answer.
export const ASKED = { id: "travel-total-1", worker: "travel-total", to: "kim",
  question: "Which currency does the travel total use?", answer: "US dollars, two decimals." };
const step = (count, way, words) => `<span class="sk-step is-${way}"><b>${count}</b>${wire(way)}<small>${emphasis(words)}</small></span>`;
const askPath = () => `<div class="sk-ask">
  <div class="sk-ask-end">${node("agent", logo("openai"), "Worker", ASKED.worker)}</div>
  <div class="sk-steps">${step(1, "right", "**ask**, then end the turn")}${step(4, "left", "**wake**: the next turn, the answer as its prompt")}</div>
  <div class="sk-ask-middle"><span class="sk-lane-name">${icon("bot")}<b>Orchestrator</b></span>
    <div class="sk-asks"><span class="sk-frame-name">${icon("file", 14)}its file of asks</span>
      <p><small>${ASKED.id} · to ${ASKED.to}</small>${escape(ASKED.question)}</p>
      <p class="is-answer"><small>answer</small>${escape(ASKED.answer)}</p></div></div>
  <div class="sk-steps">${step(2, "right", "it **tells** Kim")}${step(3, "left", "Kim **answers**")}</div>
  <div class="sk-ask-end">${node("outside", icon("person"), "Kim", "a person")}</div></div>`;

const way = (title, wrote, through, points) => `<div class="sk-way"><h3>${title}</h3>
  <div class="sk-way-picture"><span class="sk-model">the model writes</span><code>${wrote}</code>${wire("down")}${through}${wire("down")}</div>
  <ul class="sk-points">${points.map(([tone, text]) => point(tone, text)).join("")}</ul></div>`;
const askWays = () => `<div class="sk-ways-in">
  ${way("As an MCP tool", `ask(to="kim", question="…")`,
    node("reach", partMark("mcp", 16), "MCP server", "started by the harness, outside its sandbox"),
    [["gain", "**The model finds it in its tool list.** Nothing in the prompt has to name it."],
      ["cost", "**The harness may hold the call** until someone approves it."],
      ["cost", "**A request lists the tool**, asked or not, unless the harness finds its tools by search."]])}
  ${way("As a program", `python ask.py --to kim "…"`,
    node("reach", icon("terminal"), "Shell", "the model’s own, inside the sandbox"),
    [["gain", "**Only a command line to hand over**, in the prompt or in a skill."],
      ["gain", "**A skill is one line in a request** until the model reads it."],
      ["cost", "**The sandbox must let the shell write** the orchestrator’s file."]])}
  <div class="sk-one-file">${icon("file")}<span class="sk-name"><b>The file of asks</b><small>one line for an ask, whichever way it came</small></span>
    <code>{"ask": "${ASKED.id}", "to": "${ASKED.to}", "question": "Which currency…?"}</code></div></div>`;

// examples/79_call_orchestrator.py with one place: two workers ask and are parked, the third task runs, Kim answers,
// and a second run wakes the two in the order they asked.
export const ASK_RUN = [
  ["travel-total", [[1, 4, "run", "turn 1", "asked"], [4, 12, "parked", "parked"], [12, 14, "run", "turn 2", "done"]]],
  ["meals-total", [[1, 4, "wait"], [4, 7, "run", "turn 1", "asked"], [7, 14, "parked", "parked"], [14, 16, "run", "turn 2", "done"]]],
  ["lodging-total", [[1, 7, "wait"], [7, 10, "run", "turn 1", "done"]]],
];
const askPlaces = () => schedule("places", 15, ASK_RUN,
  [[1, 10, "The first run"], [10, 12, "Kim answers", "outside"], [12, 16, "The second run"]], [
    ["run", "a turn"], ["run", "asked, and ended its turn", "asked"], ["parked", "parked: no process, no place"],
    ["wait", "no place free"], ["run", "committed on its branch", "done"]]);

// ---- Merge Queue --------------------------------------------------------------------------------------

// The rows of examples/78_merge_queue.py and, once the three branches are merged, the totals that count each row.
export const ROWS = [
  { note: "train to the fair", kind: "travel", amount: 420, counted: ["travel"] },
  { note: "refund for the seat upgrade", kind: "travel", amount: -60, counted: ["travel"] },
  { note: "team dinner", kind: "meals", amount: 80, counted: ["meals"] },
  { note: "three nights", kind: "lodging", amount: 600, counted: ["lodging"] },
  { note: "hotel breakfast", kind: "lodging", amount: 30, counted: ["lodging", "meals"] },
];
export const CANDIDATES = ["travel-total", "lodging-total", "meals-total"];
const kindOf = (candidate) => candidate.replace("-total", "");
export const totalOf = (candidate) => ROWS.filter((row) => row.counted.includes(kindOf(candidate)))
  .reduce((sum, row) => sum + row.amount, 0);
export const COUNTED = CANDIDATES.reduce((sum, candidate) => sum + totalOf(candidate), 0);
export const HELD = ROWS.reduce((sum, row) => sum + row.amount, 0);
const amount = (value) => String(value).replace("-", "−");
const verdict = (ok, words) => `<span class="sk-verdict-chip is-${ok ? "ok" : "bad"}">${icon(ok ? "check" : "cross", 12)}${words}</span>`;
const aloneTogether = () => `<div class="sk-rows" style="--totals:${CANDIDATES.length}">
  <span class="sk-head">A row of July</span><span class="sk-head is-number">Amount</span>
  ${CANDIDATES.map((name) => `<span class="sk-rows-branch">${icon("branch", 14)}<b>${name}</b></span>`).join("")}
  <span class="sk-rows-alone"><span>${emphasis("`check.py` on the branch alone")}</span></span><span></span>
  ${CANDIDATES.map(() => `<span class="sk-rows-cell">${verdict(true, "passes")}</span>`).join("")}
  ${ROWS.map((row) => `<span class="sk-rows-note${row.counted.length > 1 ? " is-twice" : ""}">${escape(row.note)}</span>
    <span class="sk-rows-amount${row.counted.length > 1 ? " is-twice" : ""}">${amount(row.amount)}</span>
    ${CANDIDATES.map((name) => `<span class="sk-rows-cell${row.counted.length > 1 ? " is-twice" : ""}">${
      row.counted.includes(kindOf(name)) ? `<i class="sk-counts"></i>` : ""}</span>`).join("")}`).join("")}
  <span class="sk-rows-sum">The total it returns</span><span></span>
  ${CANDIDATES.map((name) => `<span class="sk-rows-cell is-sum">${amount(totalOf(name))}</span>`).join("")}
  <div class="sk-rows-merged"><span class="sk-rows-what">${emphasis("The three merged, `check.py`")}</span>${verdict(false, "fails")}
    <span>${emphasis(`the totals count **${COUNTED}**, the rows hold **${HELD}**: the hotel breakfast is counted twice`)}</span></div></div>`;

// What each side of a review holds. The owner's session has every turn of its task; the reviewer starts with two things.
const holds = (title, items) => `<div class="sk-holds"><small>${title}</small>${items.map((item) => `<span>${emphasis(item)}</span>`).join("")}</div>`;
export const REJECTED = "reject: travel_total() skips the refund, a travel row with a negative amount.";
const reviewContext = () => `<div class="sk-review">
  <div class="sk-review-side">${node("agent", logo("openai"), "The owner", "the worker of travel-total")}
    ${holds("Its session holds", ["the task", "the files it read", "what it tried", "its own answer"])}</div>
  <div class="sk-review-wire">${wire("right", "wrote")}</div>
  <div class="sk-review-branch"><span class="sk-rows-branch">${icon("branch", 14)}<b>travel-total</b></span>
    <div class="sk-code">${fileName("travel/total.py")}<code>sum(row['amount'] for row in rows</code>
      <code>    if row['kind'] == 'travel' <mark class="is-bad">and row['amount'] &gt; 0</mark>)</code></div>
    <span class="sk-review-check">${verdict(true, "check.py passes")}<small>420 is not above ${HELD}</small></span></div>
  <div class="sk-review-wire">${wire("right", "reads")}</div>
  <div class="sk-review-side">${node("agent", logo("claude"), "The reviewer", "another harness, a new session")}
    ${holds("It is sent", ["the task’s prompt", "`git diff` of the branch"])}</div>
  <div class="sk-review-answer"><span class="sk-review-back">${wire("left", "its answer is the owner’s next prompt")}</span>
    <p>${verdict(false, "reject")}<span>${escape(REJECTED.replace("reject: ", ""))}</span></p></div></div>`;

// examples/78_merge_queue.py: each candidate's tries, and in each try the stations it reached and whether it passed.
export const STATIONS = ["review", "merge", "check"];
export const QUEUE_RUN = [
  ["travel-total", [[["review", false]], [["review", true], ["merge", true], ["check", true]]]],
  ["lodging-total", [[["review", true], ["merge", true], ["check", true]]]],
  ["meals-total", [[["review", true], ["merge", true], ["check", false]], [["review", true], ["merge", true], ["check", true]]]],
];
export const TRIES = 2;
const station = (reached) => !reached ? `<span class="sk-station is-none"></span>`
  : `<span class="sk-station is-${reached[1] ? "ok" : "bad"}">${icon(reached[1] ? "check" : "cross", 12)}</span>`;
const attempt = (stations) => STATIONS.map((name) => station(stations?.find(([reached]) => reached === name))).join("");
const queueRun = () => `<div class="sk-queue">
  <span></span>${[...Array(TRIES)].map((_, at) => `<span class="sk-queue-try">Try ${at + 1}</span>${at + 1 < TRIES ? "<span></span>" : ""}`).join("")}<span></span>
  <span class="sk-head">Candidate, in the queue’s order</span>
  ${[...Array(TRIES)].map((_, at) => STATIONS.map((name) => `<span class="sk-head is-station">${name}</span>`).join("")
    + (at + 1 < TRIES ? `<span class="sk-head is-station">back to its owner</span>` : "")).join("")}
  <span class="sk-head">Then</span>
  ${QUEUE_RUN.map(([name, tries]) => `<span class="sk-rows-branch">${icon("branch", 14)}<b>${name}</b></span>
    ${[...Array(TRIES)].map((_, at) => attempt(tries[at]) + (at + 1 < TRIES ? `<span class="sk-queue-back">${
      tries[at + 1] ? wire("right") : ""}</span>` : "")).join("")}
    <span class="sk-queue-end">${verdict(true, "merged")}</span>`).join("")}
  <div class="sk-queue-where"><span><b>review</b>${emphasis("in the candidate’s worktree, by another harness")}</span>
    <span><b>merge</b>${emphasis("into the queue’s worktree, **not committed yet**")}</span>
    <span><b>check</b>${emphasis("`check.py` there, on this candidate **and every one merged before it**")}</span></div></div>`;

// The second prompt of meals-total in examples/78_merge_queue.py, and what each station sends an owner.
export const BACK_PROMPT = ["With your branch merged into the branch queue, `python -B check.py` fails:",
  `AssertionError: the totals count ${COUNTED} and the rows hold ${HELD}: a row is counted twice`,
  "The branch queue holds what was merged before yours. Fix your part of it."];
const SENT = [["review", "the reviewer’s answer"], ["merge", "the paths that conflict"], ["check", "the check’s output"]];
const backPrompt = () => `<div class="sk-back">
  <div class="sk-back-sent"><h3>Stopped at</h3><h3>Its owner is sent</h3>
    ${SENT.map(([name, sent]) => `<b>${name}</b><span>${sent}</span>`).join("")}</div>
  <div class="sk-prompt"><span class="sk-frame-name">${logo("openai")}meals-total · turn 2 · resumes its session</span>
    ${BACK_PROMPT.map((line, at) => `<p${at === 1 ? ' class="is-output"' : ""}>${at === 1 ? escape(line) : emphasis(line)}</p>`).join("")}</div>
  <div class="sk-back-tries"><span class="sk-try">try 1</span>${wire("right", "stopped")}<span class="sk-try">try ${TRIES} of ${TRIES}</span>
    <span class="sk-back-fork"><span>${wire("right", "passes")}${verdict(true, "merged")}</span>
      <span>${wire("right", "stopped again")}<span class="sk-held">${icon("person", 14)}<b>held</b><small>its branch stays, and Kim decides</small></span></span></span></div>
  <p class="sk-back-writes">${emphasis("At every merge, the paths a candidate changes are held against its task’s `writes`. `check.py` is not among them, so a worker cannot pass the check by editing it.")}</p></div>`;

// The queue's branch as git draws it: it leaves Kim's commit as the tasks' branches did, and takes them in one at a
// time. A branch nearer the queue's ends earlier, so no line crosses another. main moves when Kim fast-forwards it.
const QUEUE_AT = { fork: 40, first: 104, merges: [222, 282, 342], ends: [150, 210, 270], main: 392 };
function queueGraph() {
  const rows = CANDIDATES.length + 2, top = laneY(1);
  const leave = (row, to) => `<path d="M${QUEUE_AT.fork} ${laneY(0)}V${laneY(row) - 8}Q${QUEUE_AT.fork} ${laneY(row)} ${
    QUEUE_AT.fork + 8} ${laneY(row)}H${to}"/>`;
  const join = (at) => { const end = QUEUE_AT.ends[at], to = QUEUE_AT.merges[at], y = laneY(at + 2);
    return `<path d="M${end} ${y}C${to} ${y} ${to} ${y} ${to} ${top + 6}"/>`; };
  const dot = (x, row, kind = "") => `<circle class="${kind}" cx="${x}" cy="${laneY(row)}" r="6"/>`;
  const said = (x, row, words, under = false) => `<text x="${x}" y="${laneY(row) + (under ? 23 : -13)}">${words}</text>`;
  const fixed = QUEUE_RUN.map(([, tries]) => tries.length > 1);
  return `<svg class="sk-graph" width="420" height="${ROW * rows}" viewBox="0 0 420 ${ROW * rows}" aria-hidden="true">
    <path class="is-main" d="M8 ${laneY(0)}H${QUEUE_AT.fork}"/>
    <path class="is-ahead" d="M${QUEUE_AT.fork} ${laneY(0)}H${QUEUE_AT.main}"/>
    <path class="is-ahead" d="M${QUEUE_AT.merges.at(-1)} ${top}C${QUEUE_AT.main} ${top} ${QUEUE_AT.main} ${top} ${QUEUE_AT.main} ${laneY(0) + 6}"/>
    ${leave(1, QUEUE_AT.merges.at(-1))}${CANDIDATES.map((_, at) => leave(at + 2, QUEUE_AT.ends[at]) + join(at)).join("")}
    ${dot(QUEUE_AT.fork, 0, "is-main")}${dot(QUEUE_AT.main, 0, "is-ahead")}
    ${CANDIDATES.map((_, at) => dot(QUEUE_AT.first, at + 2) + (fixed[at] ? dot(QUEUE_AT.ends[at] - 8, at + 2) : "")
      + dot(QUEUE_AT.merges[at], 1, "is-merge")).join("")}
    ${said(QUEUE_AT.fork + 44, 0, "Kim’s commit")}${said(QUEUE_AT.main - 30, 0, "Kim, later")}
    ${said(QUEUE_AT.first + 20, CANDIDATES.length + 1, "first try, then the fix", true)}</svg>`;
}
const MOVES = [["main", "Kim’s own checkout", "**Kim**, with `git merge --ff-only queue`"],
  ["queue", "<code>worktrees/queue</code>", "**The orchestrator**, one merge for each check that passed"]];
const queueBranch = () => `<div class="sk-branches is-queue" style="--rows:${CANDIDATES.length + 2}">
  <span class="sk-head">Branch, and its worktree</span><span class="sk-head">Commits</span><span class="sk-head">Who moves it</span>
  <div class="sk-graph-cell">${queueGraph()}</div>
  ${MOVES.map(([name, under, who]) => `${branchName(name, under)}<span class="sk-writes"><span>${emphasis(who)}</span></span>`).join("")}
  ${CANDIDATES.map((name) => `${branchName(name, `<code>worktrees/${name}</code>`)}
    <span class="sk-writes"><span>${emphasis("**Its owner’s turns**, committed by the orchestrator")}</span></span>`).join("")}</div>`;

// ---- Cross-Harness Conversation ------------------------------------------------------------------------------------------

// examples/81_switch_harnesses.py: the harness each question went to, its answer, the earlier turns its prompt
// carried and left out, and the prompt's size in characters.
export const SWITCH = [
  { to: "claude", question: "Where does the travel total come from?",
    answer: "travel_total() in travel.py adds up the travel rows of ROWS.", carried: [], cut: [], size: 38 },
  { to: "claude", question: "What is it for July?",
    answer: "360: the train to the fair, 420, less the refund of 60.", carried: [], cut: [], size: 20 },
  { to: "claude", question: "Print it with two decimals in export.py.",
    answer: "export.py prints 360.00 now.", carried: [], cut: [], size: 40 },
  { to: "claude", question: "Does check.py still pass?",
    answer: "Yes, check.py passes.", carried: [], cut: [], size: 25 },
  { to: "codex", question: "Is 360 the right travel total for July?",
    answer: "Yes. Both travel rows are counted, and the refund counts as -60.", carried: [2, 3, 4], cut: [1], size: 471 },
  { to: "claude", question: "Note in report.py that the total was checked twice.",
    answer: "report.py says so now, and names both checks.", carried: [5], cut: [], size: 268 },
];
export const SWITCH_SESSIONS = { claude: "session-1", codex: "session-2" };
export const SWITCH_COLD = 509; // turn 6, were it sent to a harness with no session
const MAKER = { claude: "claude", codex: "openai" };
const asked = (to) => `<span class="sk-asked is-${to}">${logo(MAKER[to])}${HARNESS[MAKER[to]]}</span>`;
// The last turn a harness has seen once the first `turns` turns have run: the last one it ran itself.
export const seen = (to, turns) => SWITCH.slice(0, turns).reduce((last, turn, at) => (turn.to === to ? at + 1 : last), 0);
const ran = (to) => SWITCH.flatMap((turn, at) => (turn.to === to ? [at + 1] : []));
const turnChip = (number, tone = "ran") => `<span class="sk-turn-no${tone ? ` is-${tone}` : ""}">${number}</span>`;
const session = (to) => `<div class="sk-session-card">${node("agent", logo(MAKER[to]), HARNESS[MAKER[to]], SWITCH_SESSIONS[to])}
  <div class="sk-holds"><small>Its session holds</small>
    <span>the turns it ran ${ran(to).map((number) => turnChip(number)).join("")}</span>
    <span>its tool calls and the files it read</span></div></div>`;
const twoRecords = () => `<div class="sk-records">
  <div class="sk-conversation"><span class="sk-lane-name">${icon("bot")}<b>Orchestrator</b></span>
    <div class="sk-asks"><span class="sk-frame-name">${icon("file", 14)}its record of the conversation</span>
      ${SWITCH.map((turn, at) => `<p>${turnChip(at + 1)}${asked(turn.to)}<span>${escape(turn.question)}</span></p>`).join("")}
      <small>and the answer to each</small></div></div>
  <div class="sk-sessions">${session("claude")}${session("codex")}</div></div>`;

const carries = (turn) => `${turn.cut.map((number) => turnChip(number, "cut")).join("")}${
  turn.carried.map((number) => turnChip(number)).join("")}<span class="sk-question">question</span>`;
const cursorTurns = () => `<div class="sk-cursors" style="--turns:${SWITCH.length}">
  <span class="sk-head">Turn</span>${SWITCH.map((_, at) => `<span class="sk-cursor-cell"><b>${at + 1}</b></span>`).join("")}
  <span class="sk-head">Asked</span>${SWITCH.map((turn) => `<span class="sk-cursor-cell">${asked(turn.to)}</span>`).join("")}
  <span class="sk-head">Its prompt carries</span>${SWITCH.map((turn) => `<span class="sk-cursor-cell is-carried">${carries(turn)}</span>`).join("")}
  <span class="sk-head">Characters sent</span>${SWITCH.map((turn) => `<span class="sk-cursor-cell is-number">${turn.size}</span>`).join("")}
  ${["claude", "codex"].map((to) => `<span class="sk-head is-cursor">${logo(MAKER[to])}${HARNESS[MAKER[to]]}’s cursor</span>${
    SWITCH.map((_, at) => { const last = seen(to, at + 1);
      return `<span class="sk-cursor-cell is-seen${last && last < at + 1 ? " is-behind" : ""}">${last || "–"}</span>`; }).join("")}`).join("")}
  <div class="sk-keys"><span>${turnChip(2)}an earlier turn, its question and answer</span>
    <span>${turnChip(1, "cut")}left out for the limit, and said so in the prompt</span>
    <span><span class="sk-cursor-cell is-seen is-behind is-key">4</span>a cursor that is behind: a later turn went to the other harness</span></div></div>`;

// The three prompts a question can become, each with the turn of the example that was one.
const promptLine = (words, tone = "") => `<p${tone ? ` class="is-${tone}"` : ""}>${words}</p>`;
const carriedLine = (number) => promptLine(`${turnChip(number)}Turn ${number}: its question and its answer`, "carried");
const promptCase = (count, title, why, turn, lines) => `<div class="sk-case"><h3><span class="sk-count">${count}</span>${title}</h3>
  <p class="sk-case-why">${emphasis(why)}</p>
  <div class="sk-prompt is-case"><span class="sk-frame-name">${logo(MAKER[SWITCH[turn - 1].to])}turn ${turn} · ${SWITCH[turn - 1].size} characters</span>${lines.join("")}</div></div>`;
const yours = (turn) => promptLine(`Your turn: ${escape(SWITCH[turn - 1].question)}`);
const promptCases = () => `<div class="sk-cases">
  ${promptCase(1, "It ran the turn before", "**The question alone.** Its session holds everything before it.", 2,
    [promptLine(escape(SWITCH[1].question))])}
  ${promptCase(2, "It has no session", "**The turns so far, up to a limit,** then the question. The prompt says how many it leaves out.", 5,
    [promptLine("Turns of this conversation that you have not seen (1 earlier left out):", "head"),
      ...SWITCH[4].carried.map(carriedLine), yours(5)])}
  ${promptCase(3, "Its session is behind", `**Only the turns after its cursor,** then the question. With no session this prompt would be ${SWITCH_COLD} characters.`, 6,
    [promptLine("Turns of this conversation that you have not seen:", "head"), ...SWITCH[5].carried.map(carriedLine), yours(6)])}</div>`;

// Each sketch: what it shows, in words, for a reader who cannot see it, and its markup.
const SKETCHES = {
  "harness-parts": ["You send a request to an orchestrator and read its answer. The orchestrator is an agent. "
    + "Its tools start a worker, read its events and keep the record: they send a prompt to each of three workers "
    + "and read the events each prints. A worker is one harness in one directory. The three here "
    + "are Claude Code, Codex and our agent.", harnessParts],
  "harness-turn": ["One turn of Codex. The orchestrator starts a process with the prompt. The process reports its "
    + "events: its session id, " + SESSION_ID + ", messages, a file change, a test command and the event that completes "
    + "the turn. Then the process ends.", harnessTurn],
  "turn-ends": ["Five ways a turn ends: completed, failed, interrupted, exited and unknown, each with what the "
    + "orchestrator saw and what it may do next.", turnEnds],
  "drive-ways": ["Four ways to drive a harness: a process for each turn, which this lesson builds; a native SDK or app "
    + "server; the Agent Client Protocol; and a terminal.", driveWays],
  "task-branches": ["Five branches. Kim’s checkout is on main, which holds FORMAT.md and report.py; no task may write "
    + "them. Each task has a branch and a worktree of its name, and may write a directory and its test: travel-total "
    + "travel/ and tests/test_travel.py, and meals-total and lodging-total the same for theirs. The branch export starts "
    + "from the commits of those three, and its worker then writes export/ and its test. Nothing is merged into main.",
  taskBranches],
  "worker-cap": ["Four tasks with two places. travel-total and meals-total start; lodging-total waits for a place and "
    + "starts when travel-total is committed; meals-total is sent back once and committed after its second turn; "
    + "export waits for the other three. Two harnesses run until lodging-total is committed, then one.", workerCap],
  "turn-check": ["The task meals-total may write meals/ and tests/test_meals.py. After its first turn git lists "
    + "FORMAT.md, which it may not write, and its two paths: the task is sent back. After its second turn git lists its "
    + "two paths alone: the task is done and they are committed. A task with a path outside and no try left is refused; one whose turn did not complete "
    + "has failed.", turnCheck],
  "isolation-tiers": ["Three ways to keep workers apart: one checkout with locked paths; a worktree each, which this "
    + "lesson builds; and a container each.", isolationTiers],
  "alone-together": ["Five rows of July and the three totals that count them. check.py passes on each branch alone. "
    + "With the three merged it fails: the totals count 1100 and the rows hold 1070, because both lodging-total and "
    + "meals-total count the hotel breakfast.", aloneTogether],
  "review-context": ["The owner of travel-total wrote a branch whose total skips rows with a negative amount, and "
    + "check.py passes on it. The reviewer, another harness in a new session, is sent the task’s prompt and the "
    + "branch’s diff, and rejects it for skipping the refund. Its answer is the owner’s next prompt.", reviewContext],
  "queue-run": ["Three candidates in the queue’s order, each through review, merge and check. travel-total is rejected "
    + "by the review, goes back to its owner and passes on its second try. lodging-total passes on its first. "
    + "meals-total passes the review and the merge, fails the check, goes back and passes on its second try. All "
    + "three are merged.", queueRun],
  "back-prompt": ["What an owner is sent: the reviewer’s answer, the paths that conflict or the check’s output. The "
    + "second prompt of meals-total carries the check’s output. A candidate stopped on its last try is held, and Kim "
    + "decides.", backPrompt],
  "queue-branch": ["Five branches. Kim’s checkout stays on main at her commit. The branch queue leaves that commit "
    + "and takes in travel-total, lodging-total and meals-total, one merge each; travel-total and meals-total have a "
    + "second commit, their fix. main moves later, when Kim fast-forwards it to the queue’s branch.", queueBranch],
  "ask-path": ["Four steps. The worker travel-total asks and ends its turn; the question stands in the orchestrator’s "
    + "file of asks; the orchestrator tells Kim, and she answers; the orchestrator wakes the worker with a next turn whose prompt is the "
    + "answer.", askPath],
  "ask-ways": ["Two ways the model reaches the file of asks. As an MCP tool, the model calls ask and a server the "
    + "harness started writes the line. As a program, the model runs ask.py in its shell. Either way the file gets "
    + "the same line.", askWays],
  "ask-places": ["Three tasks with one place. travel-total asks in its first turn and is parked; meals-total then "
    + "asks and is parked; lodging-total runs and is committed. No harness runs while Kim answers. A second run wakes "
    + "travel-total, then meals-total, and both are committed.", askPlaces],
  "two-records": ["The orchestrator’s record of the conversation holds six questions and their answers: turns 1 to 4 "
    + "and 6 were asked of Claude Code, turn 5 of Codex. Claude Code’s session holds the five turns it ran, its tool "
    + "calls and the files it read; Codex’s session holds turn 5 and its own.", twoRecords],
  "cursor-turns": ["Six turns. Turns 1 to 4 go to Claude Code and carry the question alone: 38, 20, 40 and 25 "
    + "characters. Turn 5 goes to Codex and carries turns 2, 3 and 4, with turn 1 left out: 471 characters. Turn 6 "
    + "goes back to Claude Code and carries turn 5: 268 characters. After turn 5 Claude Code has seen up to turn 4 "
    + "and is behind; after turn 6 it has seen up to 6, and Codex up to 5.", cursorTurns],
  "prompt-cases": ["Three prompts. A harness that ran the turn before is sent the question alone. A harness with no "
    + "session is sent the turns so far up to a limit, here turns 2, 3 and 4 with one left out, then the question. A "
    + "harness whose session is behind is sent the turns after its cursor, here turn 5, then the question.", promptCases],
};

export const sketchIds = () => Object.keys(SKETCHES);
// A section of a lesson with a sketch in it: `title` and the line beside it (`sub`), `text` before the picture and
// a quiet `note` after it.
export function sketchMarkup({ figure, title, sub, text, note }) {
  const [label, draw] = SKETCHES[figure];
  return `<section class="resource-sketch">
    <div class="lead-heading"><h2>${emphasis(title)}</h2>${sub ? `<p>${emphasis(sub)}</p>` : ""}</div>
    ${text ? `<p class="lead-text">${emphasis(text)}</p>` : ""}
    <div class="sk" data-sketch="${figure}" role="img" aria-label="${escape(plain(label))}">${draw()}</div>
    ${note ? `<p class="lead-note">${emphasis(note)}</p>` : ""}</section>`;
}
