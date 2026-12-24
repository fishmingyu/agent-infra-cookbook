import { commandWords } from "./highlight.mjs";
import { mark as partMark } from "./marks.mjs";
import { emphasis, plain } from "./text.mjs";

// A sketch is a still picture drawn for one section of a lesson: the section's heading, a sentence or two, the
// picture, and under it what the picture costs. The Orchestration lessons are about programs outside the runtime, so
// a sketch draws what the book's other figures have no sign for: a harness under its maker's mark, a file, a git
// branch, a terminal. A lesson's resources or lead-ins name a sketch by `figure`; SKETCHES draws it.

const escape = (value) => String(value).replace(/[&<>"']/g,
  (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

// Signs for things outside the runtime. The drawings are icons of Lucide (https://lucide.dev), unchanged, under the
// ISC license in lucide-LICENSE.txt; the comment names each icon.
const ICONS = {
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>', // bot
  terminal: '<path d="M12 19h8"/><path d="m4 17 6-6-6-6"/>', // terminal
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>', // file-text
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>', // folder
  branch: '<line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>', // git-branch
  check: '<path d="M20 6 9 17l-5-5"/>', // check
  cross: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', // x
  screen: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>', // monitor
};
export const icon = (name, size = 16) => `<svg class="sk-icon" width="${size}" height="${size}" viewBox="0 0 24 24"
  fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"
  aria-hidden="true">${ICONS[name]}</svg>`;
// A harness's maker's mark, in the text color: the marks the book's reading lists already carry (styles.css). The
// book's own agent has no maker's mark and takes the sign of an agent.
const logo = (name) => (name === "book" ? icon("bot") : `<i class="sk-logo logo-${name}" aria-hidden="true"></i>`);

// A thing in a picture: its sign, its name and, under the name, a few quiet words. Its `tone` is what kind of thing
// it is: a `program` with no model in it, an `agent` that has one, a `reach` to outside the harness,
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
  <span class="sk-head">Branch, and its worktree</span><span class="sk-head">Commits</span><span class="sk-head">What it may write</span>
  ${branchRow(0, "main", "Kim’s own checkout",
    `<small>nothing:</small>${fileName("FORMAT.md", "shared")}${fileName("report.py", "shared")}<small>stay Kim’s</small>`)}
  ${TASKS.map((task, at) => branchRow(at + 1, task.name, `<code>worktrees/${task.name}</code>`,
    task.writes.map((path) => fileName(path)).join(""))).join("")}
  <span class="sk-graph-key"><span><i class="sk-dot is-main"></i>Kim’s commit</span>
    <span><i class="sk-dot"></i>the task’s commit</span></span>
</div>`;

// ---- Ask and Wake -------------------------------------------------------------------------------------

// The first question of examples/79_call_orchestrator.py, and Kim's answer; and the second, which meals-total asks
// with the program where travel-total called the MCP tool.
export const ASKED = { id: "travel-total-1", worker: "travel-total", to: "kim",
  question: "Which currency does the travel total use?", answer: "US dollars, two decimals." };
export const ASKED_TOO = { id: "meals-total-1", worker: "meals-total", to: "kim", question: "Does a tip count as a meal?" };
// An ask's line in the file of asks, as Asks.ask writes it with json.dumps: its fields in that order, ", " and ": "
// between them.
export const askLine = ({ id, worker, to, question }) =>
  [["ask", id], ["worker", worker], ["to", to], ["question", question]]
    .map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`);
// A way to the file of asks. Side by side the two ways' last lines meet the one file under both; one under the other,
// on a narrow page, each picture names the file at its foot, and the file stands whole after the second.
const way = (title, who, wrote, through, points) => `<div class="sk-way"><h3>${title}</h3>
  <div class="sk-way-picture"><span class="sk-model">${who}’s model writes</span><code>${commandWords(escape(wrote))}</code>${
    wire("down")}${through}${wire("down")}<span class="sk-to-file">${icon("file", 14)}the file of asks</span></div>
  <ul class="sk-points">${points.map(([tone, text]) => point(tone, text)).join("")}</ul></div>`;
const askWays = () => `<div class="sk-ways-in">
  ${way("As an MCP tool", ASKED.worker, `ask(to="${ASKED.to}", question="${ASKED.question}")`,
    node("reach", partMark("mcp", 16), "MCP server", "started by the harness, outside its sandbox"),
    [["gain", "**The model finds it in its tool list.** Nothing in the prompt has to name it."],
      ["cost", "**The harness may hold the call** until someone approves it."],
      ["cost", "**Its definition is sent with every request**, used or not, unless the harness loads tools by search."]])}
  ${way("As a program", ASKED_TOO.worker,
    `python ask.py --asks … --worker ${ASKED_TOO.worker} --to ${ASKED_TOO.to} "${ASKED_TOO.question}"`,
    node("reach", icon("terminal"), "Shell", "the model’s own, inside the sandbox"),
    [["gain", "**Only a command line to hand over**, in the prompt or in a skill."],
      ["gain", "Put in a skill, **the command costs only one line** of each request until the model opens that skill."],
      ["cost", "**The sandbox must let the shell write** the orchestrator’s file."]])}
  <div class="sk-one-file">${icon("file")}<span class="sk-name"><b>The file of asks</b><small>a line for each ask, whichever way it came</small></span>
    <code>${[ASKED, ASKED_TOO].map((asked) => `<span class="sk-line">${askLine(asked).map((field, at, all) =>
      `<span class="sk-field">${at ? "" : "{"}${escape(field)}${at < all.length - 1 ? "," : "}"}</span>`).join(" ")}</span>`)
      .join("")}</code></div></div>`;


// ---- Cross-Harness Conversation ------------------------------------------------------------------------------------------

// examples/81_switch_harnesses.py, as the lesson's Run film plays it (film-switch.mjs): the harness each question went
// to, its answer, the earlier turns its prompt carried and left out, and the prompt's size in characters.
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
// The last turn a harness has seen once the first `turns` turns have run: the last one it ran itself.
export const seen = (to, turns) => SWITCH.slice(0, turns).reduce((last, turn, at) => (turn.to === to ? at + 1 : last), 0);

// Each sketch: what it shows, in words, for a reader who cannot see it, and its markup. Where its columns do not fit
// side by side it stands them one under another (sketches.css).
const SKETCHES = {
  "drive-ways": ["Four ways to drive a harness: a process for each turn, which this lesson builds; a native SDK or app "
    + "server; the Agent Client Protocol; and a terminal.", driveWays],
  "task-branches": ["Four branches. Kim’s checkout is on main, which holds FORMAT.md and report.py; no task may write "
    + "them: they stay Kim’s. Each task has a branch and a worktree of its name, leaves Kim’s commit and ends on its own commit, and may "
    + "write a directory and its test: travel-total travel/ and tests/test_travel.py, and meals-total and lodging-total "
    + "the same for theirs.",
  taskBranches],
  "ask-ways": ["Two ways the model reaches the file of asks. As an MCP tool, travel-total’s model calls ask and a "
    + "server the harness started writes the line. As a program, meals-total’s model runs ask.py in its shell. Either "
    + "way the file gets a line with the same fields, the ask’s id, its worker, whom it is to and the question: "
    + `${ASKED.id} from ${ASKED.worker} to ${ASKED.to}, “${ASKED.question}”, and ${ASKED_TOO.id} from ${ASKED_TOO.worker} `
    + `to ${ASKED_TOO.to}, “${ASKED_TOO.question}”.`,
  askWays],
};

export const sketchIds = () => Object.keys(SKETCHES);
// A section of a lesson with a sketch in it: `title` and the line beside it (`sub`), `text` before the picture and
// a quiet `note` after it.
// `text` and `after` are a paragraph or a list of them, before the picture and after it. A section with no title goes
// on from the one before it, as the next paragraphs of the same text.
export function sketchMarkup({ figure, title, sub, text, after, note }) {
  const [label, draw] = SKETCHES[figure];
  const paragraphs = (words) => [words ?? []].flat().map((one) => `<p class="lead-text">${emphasis(one)}</p>`).join("");
  return `<section class="resource-sketch${title ? "" : " is-continued"}">
    ${title ? `<div class="lead-heading"><h2>${emphasis(title)}</h2>${sub ? `<p>${emphasis(sub)}</p>` : ""}</div>` : ""}
    ${paragraphs(text)}
    <div class="sk" data-sketch="${figure}" role="img" aria-label="${escape(plain(label))}">${draw()}</div>
    ${paragraphs(after)}${note ? `<p class="lead-note">${emphasis(note)}</p>` : ""}</section>`;
}
