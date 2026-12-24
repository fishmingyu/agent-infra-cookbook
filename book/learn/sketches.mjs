import { watchEdges } from "./edges.mjs";
import { commandWords } from "./highlight.mjs";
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
const HARNESS = { claude: "Claude Code", openai: "Codex", book: "This book’s agent" };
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
    [["play", "Start a worker"], ["list", "Read its events"], ["file", "Keep the log"]].map(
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
// The start of the thread id of the real Codex turn the picture shows (docs/phase27-orchestration.md). Codex calls it
// a thread id; harness.py, and the page, call it the session id, so the picture names it so where it first shows.
const SESSION_ID = "01a24f61-528d…";
const SESSION = `<mark>${SESSION_ID}</mark>`;
// The two turns examples/76_drive_harness.py starts with: the prompt and the command the Codex adapter makes for it,
// and for the first the events of that turn, a real one with its reading commands and checks left out. The second
// turn's command is the note under the picture.
const ARGS = "-s workspace-write";
export const TURNS = [
  { prompt: "Add a travel total to report.py.", command: `codex exec ${ARGS} --json -`, events: [
    ["thread.started", `the session id ${SESSION}`],
    ["agent_message", "“I’ll check how report.py calculates totals, then add the travel total and run the project tests.”"],
    ["…"], ["file_change", "<code>report.py</code>"], ["…"],
    ["command_execution", "<code>.venv/bin/python -m pytest -q</code>"],
    ["agent_message", "“Added travel_total() to report.py. … All 3 project tests passed.”"], ["turn.completed"]] },
  { prompt: "Add a changelog line for it.", command: `codex exec ${ARGS} resume ${SESSION} --json -` },
];
// What the orchestrator has for a turn: the prompt, and the command it starts Codex with, which wraps only between its
// words where its card is narrow (commandWords), so a flag never breaks after its dashes.
const turnStart = ({ prompt, command }) => `<div class="sk-start"><span class="sk-said">“${escape(prompt)}”</span>
  <span class="sk-does">starts Codex with</span><span class="sk-command">${icon("terminal", 14)}<code>${
  commandWords(command)}</code></span></div>`;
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
  ["failed", 54, "bad", "cross", "a final event reports **an error**, or the process cannot start",
    "Read the error, then resume the session or stop."],
  ["interrupted", 40, "held", "stop", "**the orchestrator stops it**: an interrupt, a time limit",
    "Resume the session and ask what was done."],
  ["exited", 62, "none", "", "the process ends with **no final event**", "Count the work as not done, whatever the exit code."],
  ["unknown", 30, "lost", "", "**the orchestrator itself is stopped** while the harness runs",
    "Start nothing until its process is gone; then `Worker.recover()` closes the turn as exited."],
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
  { title: "A native SDK or app server",
    picture: stack(orchestrator(), `<div class="sk-pair is-upright is-open">${wire("both", "native protocol")}</div>`,
      harness("openai", "stays running")),
    gain: "**More can be sent** while the turn runs.",
    cost: "**A client for each harness.** The Claude Agent SDK and `codex app-server` each speak their own protocol." },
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

// The three tasks of examples/77_isolate_workers.py: the paths each may write, a directory and its tests.
const owns = (name) => [`${name}/*`, `tests/test_${name}.py`];
export const TASKS = [
  { name: "travel-total", writes: owns("travel") },
  { name: "meals-total", writes: owns("meals") },
  { name: "lodging-total", writes: owns("lodging") },
];
// The branches as git draws them, a row each: main runs from Kim's commit, and every task's branch leaves that commit
// and ends on the task's own. Each row draws its piece of the lines (sketches.css), so the lines still meet where a
// row grows taller, as each does on a phone, where the commits' names stand in a key under the rows.
const lanes = (row) => row === 0
  ? `<i class="sk-main"></i><i class="sk-down"></i><i class="sk-dot is-main"></i>
    <small class="sk-commit-name is-main">Kim’s commit</small>`
  : `<i class="sk-leave"></i>${row < TASKS.length ? `<i class="sk-down"></i>` : ""}<i class="sk-dot"></i>${
    row === 1 ? `<small class="sk-commit-name">the task’s commit</small>` : ""}`;
const branchName = (name, under) => `<span class="sk-branch">${icon("branch")}<span class="sk-name"><b>${name}</b><small>${
  under}</small></span></span>`;
// A file, or a directory when the name ends in a slash or a pattern for what is in one.
const fileName = (name, tone = "") => `<span class="sk-file${tone ? ` is-${tone}` : ""}">${
  icon(/\/\*?$/.test(name) ? "folder" : "file", 14)}<code>${name}</code></span>`;
const branchRow = (row, name, under, writes) => `<div class="sk-branch-row">${branchName(name, under)}
  <span class="sk-lanes">${lanes(row)}</span><span class="sk-writes">${writes}</span></div>`;
const taskBranches = () => `<div class="sk-branches" style="--rows:${TASKS.length + 1}">
  <span class="sk-head">Branch, and its worktree</span><span class="sk-head">Commits</span><span class="sk-head">Its task may write</span>
  ${branchRow(0, "main", "Kim’s own checkout",
    `${fileName("FORMAT.md", "shared")}${fileName("report.py", "shared")}<small>no task may write these</small>`)}
  ${TASKS.map((task, at) => branchRow(at + 1, task.name, `<code>worktrees/${task.name}</code>`,
    task.writes.map((path) => fileName(path)).join(""))).join("")}
  <span class="sk-graph-key"><span><i class="sk-dot is-main"></i>Kim’s commit</span>
    <span><i class="sk-dot"></i>the task’s commit</span></span>
</div>`;

// Tasks over time, a row each. A segment is [from, to, kind, words, sign]: a `run` is a turn, a harness at work; a
// `wait` is a task with no harness yet; a `parked` task has asked and holds no slot. `sign` is how a turn ended.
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
// The rows, and the key under them, which stands outside the box that scrolls them on a narrow page (sketchMarkup).
const schedule = (name, units, rows, spans, keys) => [`<div class="sk-schedule sk-${name}" style="--units:${units}">
  ${spans ? `<div class="sk-row is-spans"><span></span>${spans.map(([from, to, words, tone = ""]) =>
    `<span class="sk-span${tone ? ` is-${tone}` : ""}" style="grid-column:${from + 1} / ${to + 1}">${words}</span>`).join("")}</div>` : ""}
  ${rows.map(([task, segments]) => `<div class="sk-row"><b>${task}</b>${segments.map(segment).join("")}</div>`).join("")}
  <div class="sk-row is-count"><span>Harnesses running</span>${running(rows, units).map(([from, to, count]) =>
    `<span class="sk-running${count ? "" : " is-none"}" style="grid-column:${from + 1} / ${to + 1}">${count}</span>`).join("")}</div>
  </div>`, `<div class="sk-keys">${keys.map(([kind, words, sign]) =>
    `<span><span class="sk-seg is-${kind}${sign ? ` ends-${sign}` : ""} is-key">${
      kind === "parked" ? icon("pause", 12) : ""}${sign ? `<i>${icon(SIGNS[sign], 12)}</i>` : ""}</span>${words}</span>`
  ).join("")}</div>`];
// examples/77_isolate_workers.py with two slots: its starts, the turn sent back and its ends, in the order it prints.
export const CAP_RUN = [
  ["travel-total", [[1, 5, "run", "turn 1", "done"]]],
  ["meals-total", [[1, 7, "run", "turn 1", "back"], [7, 11, "run", "turn 2", "done"]]],
  ["lodging-total", [[1, 5, "wait", "no slot free"], [5, 9, "run", "turn 1", "done"]]],
];
const workerCap = () => schedule("cap", 10, CAP_RUN, null, [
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
    "The next prompt, in the same session, names `FORMAT.md` and asks the worker to undo that change.")}
  <span class="sk-carry">${wire("right", "turn 2")}</span>
  ${checked(2, [["meals/total.py", true], ["tests/test_meals.py", true]], "ok", "done",
    "Both are committed on the branch `meals-total`.")}</div>`;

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

// A way to the file of asks. Side by side the two ways' last lines meet the one file under both; one under the other,
// on a narrow page, each picture names the file at its foot, and the file stands whole after the second.
const way = (title, wrote, through, points) => `<div class="sk-way"><h3>${title}</h3>
  <div class="sk-way-picture"><span class="sk-model">the model writes</span><code>${wrote}</code>${wire("down")}${
    through}${wire("down")}<span class="sk-to-file">${icon("file", 14)}the file of asks</span></div>
  <ul class="sk-points">${points.map(([tone, text]) => point(tone, text)).join("")}</ul></div>`;
const askWays = () => `<div class="sk-ways-in">
  ${way("As an MCP tool", `ask(to="kim", question="…")`,
    node("reach", partMark("mcp", 16), "MCP server", "started by the harness, outside its sandbox"),
    [["gain", "**The model finds it in its tool list.** Nothing in the prompt has to name it."],
      ["cost", "**The harness may hold the call** until someone approves it."],
      ["cost", "**Its definition is sent with every request**, used or not, unless the harness loads tools by search."]])}
  ${way("As a program", `python ask.py --to kim "…"`,
    node("reach", icon("terminal"), "Shell", "the model’s own, inside the sandbox"),
    [["gain", "**Only a command line to hand over**, in the prompt or in a skill."],
      ["gain", "Put in a skill, **the command costs only one line** of each request until the model opens that skill."],
      ["cost", "**The sandbox must let the shell write** the orchestrator’s file."]])}
  <div class="sk-one-file">${icon("file")}<span class="sk-name"><b>The file of asks</b><small>one line for an ask, whichever way it came</small></span>
    <code>${[`{"ask": "${ASKED.id}",`, `"to": "${ASKED.to}",`, `"question": "Which currency…?"}`].map((field) =>
      `<span class="sk-field">${field}</span>`).join(" ")}</code></div></div>`;

// examples/79_call_orchestrator.py with one slot: two workers ask and are parked, the third task runs, Kim answers,
// and a second call of run_tasks wakes the two in the order they asked.
export const ASK_RUN = [
  ["travel-total", [[1, 4, "run", "turn 1", "asked"], [4, 12, "parked", "parked"], [12, 14, "run", "turn 2", "done"]]],
  ["meals-total", [[1, 4, "wait"], [4, 7, "run", "turn 1", "asked"], [7, 14, "parked", "parked"], [14, 16, "run", "turn 2", "done"]]],
  ["lodging-total", [[1, 7, "wait"], [7, 10, "run", "turn 1", "done"]]],
];
const askPlaces = () => schedule("places", 15, ASK_RUN,
  [[1, 10, "The first call"], [10, 12, "Kim answers", "outside"], [12, 16, "The second call"]], [
    ["run", "a turn"], ["run", "asked, and ended its turn", "asked"], ["parked", "parked: no process, no slot"],
    ["wait", "no slot free"], ["run", "committed on its branch", "done"]]);

// ---- Merge Queue --------------------------------------------------------------------------------------

// The rows of examples/78_merge_queue.py and the totals that count each row, as each worker first wrote its branch:
// travel-total skips the refund, and meals-total counts the hotel breakfast that lodging-total counts too.
export const ROWS = [
  { note: "train to the fair", kind: "travel", amount: 420, counted: ["travel"] },
  { note: "refund for the seat upgrade", kind: "travel", amount: -60, counted: [] },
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
// The rows and each branch's total, and under them what the merged check finds, outside the box that scrolls the rows
// on a narrow page. Both rows the merged check trips on are marked (the stylesheet's is-twice): the hotel breakfast,
// counted twice, and the refund, which the total of its kind leaves out, said in that total's column.
const miscounted = (row) => row.counted.length !== 1;
const aloneTogether = () => [`<div class="sk-rows" style="--totals:${CANDIDATES.length}">
  <span class="sk-head">A row of July</span><span class="sk-head is-number">Amount</span>
  ${CANDIDATES.map((name) => `<span class="sk-rows-branch">${icon("branch", 14)}<b>${name}</b></span>`).join("")}
  <span class="sk-rows-alone"><span>${emphasis("`check.py` on the branch alone")}</span></span><span></span>
  ${CANDIDATES.map(() => `<span class="sk-rows-cell">${verdict(true, "passes")}</span>`).join("")}
  ${ROWS.map((row) => `<span class="sk-rows-note${miscounted(row) ? " is-twice" : ""}">${escape(row.note)}</span>
    <span class="sk-rows-amount${miscounted(row) ? " is-twice" : ""}">${amount(row.amount)}</span>
    ${CANDIDATES.map((name) => `<span class="sk-rows-cell${miscounted(row) ? " is-twice" : ""}">${
      row.counted.includes(kindOf(name)) ? `<i class="sk-counts"></i>`
        : !row.counted.length && kindOf(name) === row.kind ? verdict(false, "left out") : ""}</span>`).join("")}`).join("")}
  <span class="sk-rows-sum">The total it returns</span><span></span>
  ${CANDIDATES.map((name) => `<span class="sk-rows-cell is-sum">${amount(totalOf(name))}</span>`).join("")}</div>`,
  `<div class="sk-rows-merged" style="--totals:${CANDIDATES.length}">
    <span class="sk-rows-what">${emphasis("The three merged, `check.py`")}</span>${verdict(false, "fails")}
    <span>${emphasis(`the totals count **${COUNTED}**, the rows hold **${HELD}**: the refund is left out, the hotel `
      + "breakfast counted twice")}</span>
  </div>`];

// examples/78_merge_queue.py: each candidate's tries, and in each try the stations it reached and whether it passed;
// and under the queue what each station does.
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
const queueRun = () => [`<div class="sk-queue">
  <span></span>${[...Array(TRIES)].map((_, at) => `<span class="sk-queue-try">Try ${at + 1}</span>${at + 1 < TRIES ? "<span></span>" : ""}`).join("")}<span></span>
  <span class="sk-head">Branch, in the queue’s order</span>
  ${[...Array(TRIES)].map((_, at) => STATIONS.map((name) => `<span class="sk-head is-station">${name}</span>`).join("")
    + (at + 1 < TRIES ? `<span class="sk-head is-station">back to its worker</span>` : "")).join("")}
  <span class="sk-head">Then</span>
  ${QUEUE_RUN.map(([name, tries]) => `<span class="sk-rows-branch">${icon("branch", 14)}<b>${name}</b></span>
    ${[...Array(TRIES)].map((_, at) => attempt(tries[at]) + (at + 1 < TRIES ? `<span class="sk-queue-back">${
      tries[at + 1] ? wire("right") : ""}</span>` : "")).join("")}
    <span class="sk-queue-end">${verdict(true, "merged")}</span>`).join("")}</div>`,
  `<div class="sk-queue-where"><span><b>review</b>${emphasis("in the branch’s worktree, by another harness")}</span>
    <span><b>merge</b>${emphasis("into the queue’s worktree, **not committed yet**")}</span>
    <span><b>check</b>${emphasis("`check.py` there, on this branch **and every one merged before it**")}</span></div>`];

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
const cursorTurns = () => [`<div class="sk-cursors" style="--turns:${SWITCH.length}">
  <span class="sk-head">Turn</span>${SWITCH.map((_, at) => `<span class="sk-cursor-cell"><b>${at + 1}</b></span>`).join("")}
  <span class="sk-head">Asked</span>${SWITCH.map((turn) => `<span class="sk-cursor-cell">${asked(turn.to)}</span>`).join("")}
  <span class="sk-head">Its prompt carries</span>${SWITCH.map((turn) => `<span class="sk-cursor-cell is-carried">${carries(turn)}</span>`).join("")}
  <span class="sk-head">Characters sent</span>${SWITCH.map((turn) => `<span class="sk-cursor-cell is-number">${turn.size}</span>`).join("")}
  ${["claude", "codex"].map((to) => `<span class="sk-head is-cursor">${logo(MAKER[to])}${
    HARNESS[MAKER[to]]}’s cursor, after the turn</span>${
    SWITCH.map((_, at) => { const last = seen(to, at + 1);
      return `<span class="sk-cursor-cell is-seen${last && last < at + 1 ? " is-behind" : ""}">${last || "–"}</span>`;
    }).join("")}`).join("")}</div>`,
  `<div class="sk-keys"><span>${turnChip(2)}an earlier turn, its question and answer</span>
    <span>${turnChip(1, "cut")}left out for the limit, and said so in the prompt</span>
    <span><span class="sk-cursor-cell is-seen is-behind is-key">4</span>a cursor that is behind: a later turn went to
      the other harness</span></div>`];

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

// Each sketch: what it shows, in words, for a reader who cannot see it, and its markup. A grid of time or of values
// that cannot stand in one column has a third entry, the name of the box that scrolls it sideways where the page is
// too narrow for it (`.sk-scroll`), and draws the grid and what stands under it, a key or a note, which stays in view
// outside that box; every other sketch stands its columns one under another there (sketches.css).
const SKETCHES = {
  "harness-parts": ["You send a request to an orchestrator and read its answer. The orchestrator is an agent. "
    + "Its tools start a worker, read its events and keep the log: they send a prompt to each of three workers "
    + "and read the events each prints. A worker is one harness in one directory. The three here "
    + "are Claude Code, Codex and this book’s agent.", harnessParts],
  "harness-turn": ["One turn of Codex. The orchestrator starts a process with the prompt. The process reports its "
    + "events: its session id, " + SESSION_ID + ", messages, a file change, a test command and the event that completes "
    + "the turn. Then the process ends.", harnessTurn],
  "turn-ends": ["Five ways a turn ends: completed, failed, interrupted, exited and unknown, each with what the "
    + "orchestrator saw and what it may do next.", turnEnds],
  "drive-ways": ["Four ways to drive a harness: a process for each turn, which this lesson builds; a native SDK or app "
    + "server; the Agent Client Protocol; and a terminal.", driveWays],
  "task-branches": ["Four branches. Kim’s checkout is on main, which holds FORMAT.md and report.py; no task may write "
    + "them. Each task has a branch and a worktree of its name, leaves Kim’s commit and ends on its own commit, and may "
    + "write a directory and its test: travel-total travel/ and tests/test_travel.py, and meals-total and lodging-total "
    + "the same for theirs.",
  taskBranches],
  "worker-cap": ["Three tasks with two slots. travel-total and meals-total start; lodging-total waits for a slot and "
    + "starts when travel-total is committed; meals-total is sent back once and committed after its second turn. Two "
    + "harnesses run until lodging-total is committed, then one.", workerCap, "Three tasks with two slots, over time"],
  "turn-check": ["The task meals-total may write meals/ and tests/test_meals.py. After its first turn git lists "
    + "FORMAT.md, which it may not write, and its two paths: the task is sent back. After its second turn git lists its "
    + "two paths alone: the task is done and they are committed.", turnCheck],
  "alone-together": ["Five rows of July and the three totals that count them. check.py passes on each branch alone. "
    + "With the three merged it fails: the totals count 1160 and the rows hold 1070, because travel-total skips the "
    + "refund and both lodging-total and meals-total count the hotel breakfast.", aloneTogether,
    "The rows of July and the totals that count them"],
  "queue-run": ["Three branches in the queue’s order, each through review, merge and check. travel-total is rejected "
    + "by the review, goes back to its worker and passes on its second try. lodging-total passes on its first. "
    + "meals-total passes the review and the merge, fails the check, goes back and passes on its second try. All "
    + "three are merged.", queueRun, "The queue, a row for each branch"],
  "ask-path": ["Four steps. The worker travel-total asks and ends its turn; the question stands in the orchestrator’s "
    + "file of asks; the orchestrator tells Kim, and she answers; the orchestrator wakes the worker with a next turn whose prompt is the "
    + "answer.", askPath],
  "ask-ways": ["Two ways the model reaches the file of asks. As an MCP tool, the model calls ask and a server the "
    + "harness started writes the line. As a program, the model runs ask.py in its shell. Either way the file gets "
    + "the same line.", askWays],
  "ask-places": ["Three tasks with one slot. travel-total asks in its first turn and is parked; meals-total then "
    + "asks and is parked; lodging-total runs and is committed. No harness runs while Kim answers. A second call of "
    + "run_tasks wakes travel-total, then meals-total, and both are committed.", askPlaces, "Three tasks with one slot, over time"],
  "two-records": ["The orchestrator’s record of the conversation holds six questions and their answers: turns 1 to 4 "
    + "and 6 were asked of Claude Code, turn 5 of Codex. Claude Code’s session holds the five turns it ran, its tool "
    + "calls and the files it read; Codex’s session holds turn 5 and its own.", twoRecords],
  "cursor-turns": ["Six turns. Turns 1 to 4 go to Claude Code and carry the question alone: 38, 20, 40 and 25 "
    + "characters. Turn 5 goes to Codex and carries turns 2, 3 and 4, with turn 1 left out: 471 characters. Turn 6 "
    + "goes back to Claude Code and carries turn 5: 268 characters. After turn 5 Claude Code has seen up to turn 4 "
    + "and is behind; after turn 6 it has seen up to 6, and Codex up to 5.", cursorTurns,
    "Six turns, and how far each harness has seen"],
  "prompt-cases": ["Three prompts. A harness that ran the turn before is sent the question alone. A harness with no "
    + "session is sent the turns so far up to a limit, here turns 2, 3 and 4 with one left out, then the question. A "
    + "harness whose session is behind is sent the turns after its cursor, here turn 5, then the question.", promptCases],
};

export const sketchIds = () => Object.keys(SKETCHES);
// A section of a lesson with a sketch in it: `title` and the line beside it (`sub`), `text` before the picture and
// a quiet `note` after it.
// `text` and `after` are a paragraph or a list of them, before the picture and after it. A section with no title goes
// on from the one before it, as the next paragraphs of the same text.
export function sketchMarkup({ figure, title, sub, text, after, note }) {
  const [label, draw, scrolls] = SKETCHES[figure];
  const [drawn, under] = [draw()].flat();
  const paragraphs = (words) => [words ?? []].flat().map((one) => `<p class="lead-text">${emphasis(one)}</p>`).join("");
  const picture = `<div class="sk" data-sketch="${figure}" role="img" aria-label="${escape(plain(label))}">${
    drawn}</div>`;
  // What stands under a grid that scrolls is part of the picture its label already says in words.
  return `<section class="resource-sketch${title ? "" : " is-continued"}">
    ${title ? `<div class="lead-heading"><h2>${emphasis(title)}</h2>${sub ? `<p>${emphasis(sub)}</p>` : ""}</div>` : ""}
    ${paragraphs(text)}
    ${scrolls ? `<div class="sk-scroll" data-scroll-name="${escape(scrolls)}">${picture}</div>` : picture}${
    under ? `<div class="sk sk-under" aria-hidden="true">${under}</div>` : ""}
    ${paragraphs(after)}${note ? `<p class="lead-note">${emphasis(note)}</p>` : ""}</section>`;
}

/** Keeps each sketch's box that scrolls (`.sk-scroll`) saying past which edge it holds more, so that edge fades and the
 *  box is a named stop for the keyboard only while it scrolls (edges.mjs). A schedule pins its tasks' names at its left
 *  edge as it scrolls, so it fades its right edge alone. Returns a function that stops watching. */
export function mountSketches(root) {
  const stops = [...root.querySelectorAll(".sk-scroll")].map((box) =>
    watchEdges(box, "x", { fade: box.querySelector(".sk-schedule") ? "right" : "x" }));
  return () => stops.forEach((stop) => stop());
}
