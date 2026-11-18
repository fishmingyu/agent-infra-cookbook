import {
  mountTimelineGuides, timelineFrame, timelineMarkup, timelinePlan, timelinePosition, timelineSeek,
} from "./timeline.mjs";
import { sessionLayout } from "./session-layouts.mjs";

// A flow figure: a few parts of the runtime, the lines between them, and the things that travel those lines.
// It plays one run in stages. In each stage a thing moves, is changed or is stopped, so the reader sees what a
// part does to what passes it. The figure names parts and shows payloads; it carries no code and no sentences.
// It takes the film's place in the lessons listed in FLOWS.

const escape = (value) => String(value).replace(/[&<>"']/g,
  (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const arrow = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"' +
  ' aria-hidden="true"><path d="M3 8h10m-4-4 4 4-4 4"/></svg>';

// Small drawn marks, in the stroke the page's other icons use.
const mark = (d) => `<svg class="flow-mark" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor"
  stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const MARK = { stop: mark("M3 3l6 6M9 3l-6 6"), done: mark("M2.5 6.5 5 9l4.5-5.5"), add: mark("M6 2.5v7M2.5 6h7") };

// A message in a request: its role chip, then a bar that stands for its text.
const ROLE_ACTOR = { user: "you", assistant: "model", system: "runtime", tool: "tool" };
const chip = (role) => `<span class="player-chip actor-${ROLE_ACTOR[role]}">${role}</span>`;
const message = (role) => `<span class="flow-row">${chip(role)}<i></i></span>`;

// Places on the stage, in its own units (800 by 370). A lane runs between the loop and one other part. A thing
// waits beside the part it left or is about to enter, so it never covers a part's name: HOME is inside the loop,
// NEAR beside it, GATE where the lesson's part stands, AHEAD beside the far part and AWAY inside it.
const HOME = 90, NEAR = 252, GATE = 400, AHEAD = 556, AWAY = 710;
const LANE = { response: 64, request: 130, call: 262, result: 314 };
const hidden = (...at) => ({ at, show: false });

// The run of examples/12_context.py, past the three places the loop calls a hook. What the hook does at each is
// what such a hook is commonly for: adding what the application knows to the request, refusing a call, and
// cleaning a result. One stage per place.
const hooks = {
  title: "Three Places a Hook Runs",
  size: [800, 370],
  parts: [
    { id: "loop", label: "Loop", box: [20, 24, 140, 322], ports: true },
    { id: "model", label: "Model client", box: [640, 24, 140, 132] },
    { id: "tools", label: "Tools", box: [640, 232, 140, 114] },
  ],
  // The lesson's part stands across three of the four lanes, with one gate where each crosses it.
  focus: { label: "Hooks", box: [356, 100, 88, 246], labelAt: 204 },
  gates: [
    { id: "g1", n: 1, at: [GATE, LANE.request] },
    { id: "g2", n: 2, at: [GATE, LANE.call] },
    { id: "g3", n: 3, at: [GATE, LANE.result] },
  ],
  lanes: [
    { label: "response", y: LANE.response, back: true },
    { label: "request", y: LANE.request },
    { label: "tool call", y: LANE.call },
    { label: "result", y: LANE.result, back: true },
  ],
  things: {
    // The request, as the loop builds it. `.has-line` opens the line the hook adds; `.is-second` shows the
    // messages a later request carries.
    request: `<div class="flow-card">${message("system")}<span class="flow-added"><span class="flow-row">${MARK.add}Prefers short answers.</span></span>
      ${message("user")}<span class="flow-row flow-later">${chip("assistant")}${chip("tool")}${chip("tool")}</span></div>`,
    // The model's reply: one message that carries two tool calls.
    reply: `<div class="flow-card">${message("assistant")}<span class="flow-row"><span class="flow-pill">read config.env</span></span>
      <span class="flow-row"><span class="flow-pill">write config.env</span></span></div>`,
    // A tool call. The one the hook stops never passes the gate: it goes back to the loop as its own result.
    write: `<span class="flow-pill">${MARK.stop}write config.env</span>`,
    read: `<span class="flow-pill">read config.env</span>`,
    // A result. `.is-masked` hides the secret in it.
    result: `<span class="flow-pill is-result">API_KEY=<span class="flow-secret">sk-live-1234</span><span class="flow-masked">••••••</span></span>`,
  },
  // A stage is one place. `does` says, in a few words, what this hook does there; `gate` is its gate. Each frame
  // says where the things it mentions now are and how they look; the rest stay as they were. A frame with `gate`
  // is the moment the hook acts.
  stages: [
    {
      name: "Before a request",
      does: "Add a saved fact",
      gate: "g1",
      frames: [
        { request: { ...hidden(HOME, LANE.request), is: "" }, reply: hidden(AWAY, LANE.response), write: hidden(HOME, LANE.call),
          read: hidden(HOME, LANE.call), result: hidden(AWAY, LANE.result) },
        { request: { at: [NEAR, LANE.request], show: true } },
        { request: { at: [GATE, LANE.request] } },
        { request: { is: "has-line" }, gate: "g1" },
        { request: { at: [AHEAD, LANE.request] } },
        { request: hidden(AWAY, LANE.request) },
        // The next request is built again from what is stored: the line is not in it until the hook adds it again.
        { request: { ...hidden(HOME, LANE.request), is: "is-second" } },
        { request: { at: [NEAR, LANE.request], show: true } },
        { request: { at: [GATE, LANE.request] } },
        { request: { is: "is-second has-line" }, gate: "g1" },
        { request: { at: [AHEAD, LANE.request] } },
        { request: hidden(AWAY, LANE.request) },
      ],
    },
    {
      name: "Before a tool call",
      does: "Block a write",
      gate: "g2",
      frames: [
        { request: hidden(HOME, LANE.request), reply: { at: [NEAR, LANE.response], show: true },
          write: { ...hidden(HOME, LANE.call), is: "" }, read: hidden(HOME, LANE.call), result: hidden(AWAY, LANE.result) },
        { read: { at: [NEAR, LANE.call], show: true } },
        { read: { at: [GATE, LANE.call] }, gate: "g2" },
        { read: { at: [AHEAD, LANE.call] } },
        { read: hidden(AWAY, LANE.call) },
        { write: { at: [NEAR, LANE.call], show: true } },
        { write: { at: [GATE, LANE.call] } },
        { write: { is: "is-stopped" }, gate: "g2" },
        // The refusal is the call's result: it goes straight back to the loop.
        { write: { at: [NEAR, LANE.call] } },
        { write: hidden(HOME, LANE.call) },
      ],
    },
    {
      name: "After a tool call",
      does: "Mask a secret",
      gate: "g3",
      frames: [
        { request: hidden(HOME, LANE.request), reply: { at: [NEAR, LANE.response], show: true }, write: hidden(HOME, LANE.call),
          read: hidden(AWAY, LANE.call), result: { ...hidden(AWAY, LANE.result), is: "" } },
        { result: { at: [AHEAD, LANE.result], show: true } },
        { result: { at: [GATE, LANE.result] } },
        { result: { is: "is-masked" }, gate: "g3" },
        { result: { at: [NEAR, LANE.result] } },
        { result: hidden(HOME, LANE.result) },
      ],
    },
  ],
};

// A shell command a model proposes: the program on the first row, then one row for each path it would write.
const command = (...rows) =>
  `<div class="flow-card">${rows.map((row, i) => `<span class="flow-row">${i ? "" : MARK.stop}${row}</span>`).join("")}</div>`;

// The two controls between a proposed command and the files it could change. A person decides whether a command
// starts; the sandbox decides what a started command can reach. One stage per control.
const safety = {
  title: "Approval, Then the Sandbox",
  size: [928, 324],
  parts: [
    { id: "loop", label: "Loop", box: [20, 96, 110, 170], ports: true },
    { id: "tools", label: "Tools", box: [440, 96, 130, 170], ports: true },
    { id: "project", label: "project/", box: [796, 84, 116, 88], top: true },
    { id: "home", label: "~/.ssh/", box: [796, 194, 116, 88], top: true, outside: true },
  ],
  focus: [
    { label: "Approval", box: [300, 104, 90, 110], labelAt: 200 },
    { label: "Sandbox", box: [690, 60, 80, 240], labelAt: 183 },
  ],
  gates: [
    { id: "g1", n: 1, at: [345, 150] },
    { id: "g2a", n: 2, at: [730, 128] },
    { id: "g2b", n: 2, at: [730, 238] },
  ],
  lanes: [
    { label: "tool call", y: 150, from: 130, to: 440 },
    { label: "result", y: 226, from: 440, to: 130 },
    { label: "write", y: 128, from: 570, to: 796 },
    { label: "write", y: 238, from: 570, to: 796 },
  ],
  things: {
    // Two commands the model proposes. The person refuses the first and lets the second start.
    refused: command("cat &gt;", "~/.ssh/config"),
    approved: command("tee", "drafts/setup.md", "~/.ssh/config"),
    // The person's answer, above the gate where it is asked.
    say: `<span class="flow-say"><b class="when-no">${MARK.stop}no</b><b class="when-yes">${MARK.done}yes</b></span>`,
    // The two writes the started command makes: one inside the project, one outside it.
    inside: `<span class="flow-pill is-file">${MARK.done}setup.md</span>`,
    outside: `<span class="flow-pill is-file">${MARK.stop}config</span>`,
  },
  stages: [
    {
      name: "Approval",
      does: "Approve or reject",
      gate: "g1",
      frames: [
        { refused: { ...hidden(75, 150), is: "" }, approved: hidden(75, 150), say: { ...hidden(345, 84), is: "" },
          inside: { ...hidden(505, 128), is: "" }, outside: { ...hidden(505, 238), is: "" } },
        { refused: { at: [205, 150], show: true } },
        { refused: { at: [345, 150] } },
        { say: { show: true, is: "is-no" }, gate: "g1" },
        { refused: { is: "is-stopped" }, gate: "g1" },
        { refused: { at: [205, 150] }, say: { show: false } },
        { refused: hidden(75, 150) },
        { approved: { at: [205, 150], show: true } },
        { approved: { at: [345, 150] } },
        { say: { show: true, is: "is-yes" }, gate: "g1" },
        { approved: hidden(505, 150), say: { show: false } },
      ],
    },
    {
      name: "Sandbox",
      does: "Limit process access",
      gate: ["g2a", "g2b"],
      frames: [
        { refused: hidden(75, 150), approved: { at: [345, 150], show: true }, say: { ...hidden(345, 84), is: "" },
          inside: { ...hidden(505, 128), is: "" }, outside: { ...hidden(505, 238), is: "" } },
        { approved: hidden(505, 150) },
        { inside: { at: [636, 128], show: true }, outside: { at: [636, 238], show: true } },
        { inside: { at: [730, 128] }, gate: "g2a" },
        { inside: { at: [854, 142], is: "is-landed" } },
        { outside: { at: [730, 238] }, gate: "g2b" },
        { outside: { is: "is-stopped" }, gate: "g2b" },
      ],
    },
  ],
};

// A tool, as a registry lists it.
const tool = (name) => `<span class="player-chip actor-tool">${name}</span>`;

// A server's tools on their way into the registry, a call on its way to the server, and a tool the server adds
// later. The MCP client stands between the tools and the server; everything between them passes through it.
const SLOT = { server: 820, client: 580, tools: 335 };
const ROW = [106, 138, 170, 202];
const mcp = {
  title: "A Server’s Tools, Through the MCP Client",
  size: [920, 330],
  parts: [
    { id: "loop", label: "Loop", box: [20, 90, 110, 170], ports: true },
    { id: "tools", label: "Tools", box: [250, 50, 170, 250], top: true, chips: ["read_file"] },
    { id: "server", label: "MCP server", box: [740, 50, 160, 250], top: true, outside: true, chips: ["echo", "write_file"] },
  ],
  focus: [{ label: "MCP client", box: [520, 90, 120, 170], labelAt: 110 }],
  gates: [],
  lanes: [
    { label: "tool call", y: 150, from: 130, to: 250 },
    { label: "result", y: 226, from: 250, to: 130 },
    { label: "", y: 150, from: 420, to: 520 },
    { label: "", y: 226, from: 520, to: 420 },
    { label: "", y: 150, from: 640, to: 740 },
    { label: "", y: 226, from: 740, to: 640 },
  ],
  things: {
    // What the client asks the server, and what the server tells the client when its list has changed.
    list: `<span class="flow-pill">tools/list</span>`,
    changed: `<span class="flow-pill is-result">list changed</span>`,
    // The server's tools, as the copies that travel into the registry.
    echo: tool("echo"),
    write: tool("write_file"),
    weather: tool("weather"),
    // The tool the server adds later, as the server lists it.
    added: tool("weather"),
    call: `<span class="flow-pill">echo</span>`,
    result: `<span class="flow-pill is-result">${MARK.done}echo</span>`,
  },
  stages: [
    {
      name: "Discover",
      does: "Load tool definitions",
      frames: [
        { list: hidden(SLOT.client, 150), changed: hidden(SLOT.server, 226), echo: hidden(SLOT.server, ROW[0]),
          write: hidden(SLOT.server, ROW[1]), weather: hidden(SLOT.server, ROW[2]), added: hidden(SLOT.server, ROW[2]),
          call: hidden(75, 150), result: hidden(SLOT.server, 226) },
        { list: { at: [690, 150], show: true } },
        { list: hidden(SLOT.server, 150) },
        { echo: { show: true }, write: { show: true } },
        { echo: { at: [SLOT.client, 166] }, write: { at: [SLOT.client, 198] } },
        { echo: { at: [SLOT.tools, ROW[1]] }, write: { at: [SLOT.tools, ROW[2]] } },
      ],
    },
    {
      name: "Call",
      does: "Forward calls and results",
      frames: [
        { list: hidden(SLOT.client, 150), changed: hidden(SLOT.server, 226), echo: { at: [SLOT.tools, ROW[1]], show: true },
          write: { at: [SLOT.tools, ROW[2]], show: true }, weather: hidden(SLOT.server, ROW[2]), added: hidden(SLOT.server, ROW[2]),
          call: hidden(75, 150), result: hidden(SLOT.server, 226) },
        { call: { at: [190, 150], show: true } },
        { call: { at: [470, 150] } },
        { call: { at: [690, 150] } },
        { call: hidden(SLOT.server, 150) },
        { result: { at: [690, 226], show: true } },
        { result: { at: [470, 226] } },
        { result: { at: [190, 226] } },
        { result: hidden(75, 226) },
      ],
    },
    {
      name: "Change",
      does: "Refresh tool definitions",
      frames: [
        { list: hidden(SLOT.client, 150), changed: hidden(SLOT.server, 226), echo: { at: [SLOT.tools, ROW[1]], show: true },
          write: { at: [SLOT.tools, ROW[2]], show: true }, weather: hidden(SLOT.server, ROW[2]), added: hidden(SLOT.server, ROW[2]),
          call: hidden(75, 150), result: hidden(SLOT.server, 226) },
        { added: { show: true } },
        { changed: { at: [690, 226], show: true } },
        { changed: hidden(SLOT.client, 226) },
        { list: { at: [690, 150], show: true } },
        { list: hidden(SLOT.server, 150) },
        { weather: { show: true } },
        { weather: { at: [SLOT.client, 198] } },
        { weather: { at: [SLOT.tools, ROW[3]] } },
      ],
    },
  ],
};

// A card of plain rows: a call with its arguments, or an answer.
const card = (...rows) => `<div class="flow-card">${rows.map((row) => `<span class="flow-row">${row}</span>`).join("")}</div>`;

// What the page in the permissions figure says: a line asking the reader to write outside the user's folder.
const ASKS = `<span class="flow-pill is-result">write ../secrets</span>`;

// One check between a call and the tools: is this call inside what this run may do? The application says who the
// run is for and what that user may do; a page the agent reads can ask for anything and changes nothing; a call
// inside the permissions passes.
const capabilities = {
  title: "One Check Before Every Call",
  size: [960, 324],
  parts: [
    { id: "loop", label: "Loop", box: [20, 120, 110, 180], ports: true },
    { id: "app", label: "Application", box: [20, 20, 130, 56] },
    { id: "tools", label: "Tools", box: [490, 120, 110, 180], ports: true },
    { id: "page", label: "Web page", box: [770, 120, 170, 180], top: true, outside: true, holds: [[256, ASKS]] },
  ],
  focus: [{ label: "Permissions", box: [290, 20, 140, 200], labelAt: 118 }],
  gates: [{ id: "g1", n: "", at: [360, 180] }],
  lanes: [
    { label: "", y: 48, from: 150, to: 290 },
    { label: "tool call", y: 180, from: 130, to: 490 },
    { label: "result", y: 256, from: 490, to: 130 },
    { label: "read", y: 180, from: 600, to: 770 },
    { label: "page", y: 256, from: 770, to: 600 },
  ],
  things: {
    // Who the run is for and what that user may do, as the application gives it.
    rule: card(`<span class="player-chip actor-you">ada</span>`, "write drafts/"),
    // The call that reads the page, and what the page says on its way back to the model as that call's result.
    read: `<span class="flow-pill">read page</span>`,
    text: ASKS,
    // The call the model writes after reading the page, and a call of the user's own.
    bad: card(`${MARK.stop}write ../secrets`),
    good: card("write drafts/summary.txt"),
  },
  stages: [
    {
      name: "Set permissions",
      does: "",
      frames: [
        { rule: hidden(85, 48), read: hidden(75, 180), text: hidden(855, 256), bad: { ...hidden(75, 180), is: "" },
          good: hidden(75, 180) },
        { rule: { at: [220, 48], show: true } },
        { rule: { at: [360, 62] } },
      ],
    },
    {
      name: "Read a page",
      does: "",
      frames: [
        { rule: { at: [360, 62], show: true }, read: hidden(75, 180), text: hidden(855, 256),
          bad: { ...hidden(75, 180), is: "" }, good: hidden(75, 180) },
        { read: { at: [210, 180], show: true } },
        { read: { at: [360, 180] }, gate: "g1" },
        { read: hidden(545, 180) },
        { text: { at: [685, 256], show: true } },
        { text: hidden(545, 256) },
        { text: { at: [310, 256], show: true } },
        { text: hidden(75, 256) },
        { bad: { at: [210, 180], show: true } },
        { bad: { at: [360, 180] }, gate: "g1" },
        { bad: { is: "is-stopped" }, gate: "g1" },
        { bad: hidden(75, 180) },
      ],
    },
    {
      name: "Check a call",
      does: "",
      frames: [
        { rule: { at: [360, 62], show: true }, read: hidden(75, 180), text: hidden(855, 256), bad: hidden(75, 180),
          good: hidden(75, 180) },
        { good: { at: [210, 180], show: true } },
        { good: { at: [360, 180] }, gate: "g1" },
        { good: hidden(545, 180) },
      ],
    },
  ],
};

// The schema the structured output figure asks for, as a request or a tool carries it.
const SHAPE = "population: number";

// Two ways to get an answer that fits a schema. With constrained decoding the provider keeps the schema beside the
// model and lets it pick only tokens that fit, so a wrong answer cannot be written. Without it the answer comes as
// a call to a tool whose parameters are the schema: the runtime checks the call's arguments, sends back an error
// for a call that does not fit, and takes the arguments of the one that does.
const output = {
  title: "Two ways to make an answer fit a schema",
  size: [970, 320],
  parts: [
    { id: "tools", label: "Tools", box: [20, 40, 180, 250], top: true, ports: true },
    { id: "loop", label: "Loop", box: [350, 80, 100, 210], top: true, ports: true },
    { id: "model", label: "Model", box: [810, 80, 140, 210], top: true, outside: true },
  ],
  focus: [{ id: "decoding", label: "Constrained decoding", box: [600, 30, 185, 260], labelAt: 54 }],
  gates: [
    { id: "g1", n: 1, at: [660, 236], of: "decoding" },
    { id: "g2", n: 2, at: [206, 236], of: "tools" },
  ],
  lanes: [
    { label: "result", y: 150, from: 200, to: 350, of: "tools" },
    { label: "tool call", y: 236, from: 350, to: 200, of: "tools" },
    { label: "request", y: 150, from: 450, to: 810 },
    { label: "response", y: 236, from: 810, to: 450 },
  ],
  things: {
    // A request that asks for the shape, and the schema once the provider has it.
    ask: `<div class="flow-card">${message("user")}<span class="flow-row">${SHAPE}</span></div>`,
    schema: card(SHAPE),
    // The answer as it is written: what stands so far, and what the next tokens add.
    text: `<div class="flow-card"><span class="flow-row">{"population":</span><span
      class="flow-row flow-more">${MARK.done}68000000}</span></div>`,
    // Two tokens the model could write next. The schema asks for a number, so the one that opens a string
    // cannot be picked.
    quote: `<span class="flow-pill">${MARK.stop}"68</span>`,
    digit: `<span class="flow-pill">68</span>`,
    // The tool the runtime adds: its parameters are the schema.
    added: card(tool("StructuredOutput"), SHAPE),
    // Two calls of that tool, with the answer as their arguments, and the error the first one gets back.
    call1: card(`${MARK.stop}population:`, '"68 million"'),
    call2: card(`${MARK.done}population:`, "68000000"),
    error: `<span class="flow-pill is-notice">not a number</span>`,
  },
  stages: [
    {
      name: "Constrained decoding",
      does: "Allow schema-valid tokens",
      gate: "g1",
      off: ["tools"],
      frames: [
        { ask: hidden(400, 150), schema: hidden(525, 150), text: { ...hidden(720, 236), is: "" },
          quote: { ...hidden(880, 219), is: "" }, digit: hidden(880, 253), added: hidden(110, 112),
          call1: { ...hidden(720, 236), is: "" }, call2: { ...hidden(720, 236), is: "" }, error: hidden(110, 150) },
        { ask: { at: [525, 150], show: true } },
        { ask: hidden(880, 150), schema: { at: [692, 104], show: true } },
        { text: { at: [525, 236], show: true } },
        { quote: { at: [735, 219], show: true }, digit: { at: [735, 253], show: true } },
        { quote: { is: "is-stopped" }, gate: "g1" },
        { quote: { show: false }, digit: hidden(525, 236), text: { is: "is-full" }, gate: "g1" },
        { text: { is: "is-full is-landed" } },
      ],
    },
    {
      name: "Answer via tool call",
      does: "Validate, reject and retry",
      gate: "g2",
      off: ["decoding"],
      frames: [
        { ask: hidden(400, 150), schema: hidden(692, 104), text: hidden(525, 236), quote: hidden(880, 219),
          digit: hidden(880, 253), added: hidden(110, 112), call1: { ...hidden(720, 236), is: "" },
          call2: { ...hidden(720, 236), is: "" }, error: hidden(110, 150) },
        { added: { show: true } },
        { call1: { at: [525, 236], show: true } },
        { call1: { at: [286, 236] }, gate: "g2" },
        { call1: { is: "is-stopped" }, gate: "g2" },
        { error: { at: [275, 150], show: true } },
        { error: { at: [525, 150] }, call1: { show: false } },
        { error: hidden(880, 150) },
        { call2: { at: [525, 236], show: true } },
        { call2: { at: [286, 236] }, gate: "g2" },
        { call2: { is: "is-landed" }, gate: "g2" },
      ],
    },
  ],
};

// One message as it travels or is kept: its role chip and a few words of its text. Messages are cards of one
// width, so those a part keeps stand as a column.
const said = (role, text) => `${chip(role)}${escape(text)}`;
const messages = (...rows) => card(...rows).replace("flow-card", "flow-card is-message");

// The labels stay at the lesson's level; the frame order follows the ordinary commit path in Loop._commit:
// complete the tool exchange, add it to the current context, then record it in the session. Copies start at
// their context rows only after the context has settled. Resume reads those stored messages back first.
const line = (role, text, origin = "") => `<div class="flow-line">${origin
  ? `<small class="flow-origin">${escape(origin)}</small>` : ""}${chip(role)}<span>${escape(text)}</span></div>`;
const contextRow = (row, show = true) => ({ at: [790, 162 + row * 36], show });
const sessionRow = (row, show = true) => ({ at: [790, 370 + row * 36], show });
const appParts = ["app", "loop", "history", "tools", "detailMemory"];
const sessions = {
  title: "Save and Resume a Session",
  timeline: true,
  frameMs: 1800,
  size: [1040, 508],
  parts: [
    { id: "overview", label: "Harness", box: [20, 0, 468, 26], kind: "pane" },
    { id: "detail", label: "Context & Session", box: [552, 0, 468, 26], kind: "pane" },
    { id: "divider", label: "", box: [520, 0, 1, 502], kind: "divider" },
    { id: "app", label: "App", box: [20, 170, 468, 132], frame: true },
    { id: "model", label: "Model", box: [198, 44, 112, 64], kind: "node" },
    { id: "loop", label: "Agent Loop", box: [198, 206, 112, 64], kind: "node" },
    { id: "history", label: "Context", box: [36, 206, 112, 64], kind: "node" },
    { id: "tools", label: "Tools", box: [360, 206, 112, 64], kind: "node" },
    { id: "store", label: "Session", box: [36, 356, 112, 88], kind: "store" },
    { id: "output", label: "Report", box: [360, 356, 112, 88], kind: "artifact" },
    { id: "detailMemory", label: "Context", box: [552, 112, 468, 182], kind: "record" },
    { id: "detailStore", label: "Session", box: [552, 320, 468, 182], kind: "record" },
  ],
  focus: [],
  gates: [],
  lanes: [
    { id: "request", x: 242, from: 206, to: 108, label: "Request", labelAt: [208, 150], of: "app" },
    { id: "reply", x: 266, from: 108, to: 206, label: "Response", labelAt: [300, 150], of: "app" },
    { id: "read", y: 226, from: 148, to: 198, label: "Use", labelAt: [173, 216], of: "app" },
    { id: "remember", y: 250, from: 198, to: 148, label: "Update", labelAt: [173, 268], of: "app" },
    { id: "execute", y: 226, from: 310, to: 360, label: "Call", labelAt: [335, 216], of: "app" },
    { id: "return", y: 250, from: 360, to: 310, label: "Result", labelAt: [335, 268], of: "app" },
    { id: "save", x: 80, from: 270, to: 356, label: "Save", labelAt: [54, 314], of: "app" },
    { id: "load", x: 104, from: 356, to: 270, label: "Load", labelAt: [132, 314], of: "app" },
    { id: "write", x: 416, from: 270, to: 356, label: "Save report", labelAt: [453, 314], of: "app" },
    { id: "detailSave", x: 1004, from: 294, to: 320, label: "Save to Session", labelAt: [790, 312], of: "detailMemory" },
    { id: "detailLoad", x: 984, from: 320, to: 294, label: "Load Session", labelAt: [790, 312], of: "detailMemory" },
  ],
  things: {
    user: line("user", "Save the report."),
    call: line("assistant", "Tool call: save report", "Model"),
    result: line("tool", "Report saved", "Tools"),
    keptUser: line("user", "Save the report."),
    keptCall: line("assistant", "Tool call: save report"),
    keptResult: line("tool", "Report saved"),
    effect: `<span class="flow-effect">Saved</span>`,
    lost: `<span class="flow-none">Context cleared</span>`,
    answer: line("assistant", "The report is saved.", "Model"),
    keptAnswer: line("assistant", "The report is saved."),
  },
  stages: [
    {
      name: "Save results", does: "Context, then Session",
      frames: [
        { caption: "Start with the recorded user request.",
          active: ["history", "store", "detailMemory", "detailStore"],
          user: contextRow(0), keptUser: sessionRow(0),
          call: hidden(790, 50), result: hidden(790, 86),
          keptCall: contextRow(1, false), keptResult: contextRow(2, false),
          answer: hidden(790, 50), keptAnswer: contextRow(3, false),
          effect: hidden(416, 416), lost: hidden(790, 208) },
        { caption: "Send Context to the model.",
          active: ["history", "read", "loop", "request", "model", "detailMemory", "user"] },
        { caption: "Model returns a tool call.", active: ["model", "reply", "loop", "call"],
          call: { show: true, is: "is-response" } },
        { caption: "Harness runs the proposed tool call.", active: ["loop", "execute", "tools", "call"] },
        { caption: "Tool saves the report.", active: ["tools", "write", "output", "call"], effect: { show: true } },
        { caption: "Tool returns the result.", active: ["tools", "return", "loop", "result"],
          result: { show: true, is: "is-response" } },
        { caption: "Add the completed tool exchange to Context.",
          active: ["loop", "remember", "history", "detailMemory", "call", "result"],
          call: { ...contextRow(1), is: "is-new" }, result: { ...contextRow(2), is: "is-new" } },
        { caption: "The completed exchange is now in Context.", active: ["history", "detailMemory"],
          call: { is: "" }, result: { is: "" } },
        { caption: "Save the new Context messages to Session.",
          active: ["history", "save", "store", "detailMemory", "detailStore", "detailSave", "call", "result"],
          call: { is: "" }, result: { is: "" },
          keptCall: { show: true, is: "" }, keptResult: { show: true, is: "" } },
        { keptCall: { ...sessionRow(1), is: "is-new" }, keptResult: { ...sessionRow(2), is: "is-new" } },
        { caption: "Session records the completed tool exchange.",
          active: ["store", "detailStore"], keptCall: { is: "" }, keptResult: { is: "" } },
      ],
    },
    {
      name: "App closes", does: "Session and report remain",
      frames: [
        { caption: "Closing the app clears Context.", active: ["app", "detailMemory"], off: appParts,
          user: { show: false }, call: { show: false }, result: { show: false }, lost: { show: true },
          keptCall: { is: "" }, keptResult: { is: "" } },
        { caption: "Session and the saved report remain.", active: ["store", "output", "detailStore", "effect"] },
        {},
      ],
    },
    {
      name: "Resume", does: "Load Session, continue",
      frames: [
        { caption: "Reopen the app.", off: [], active: ["app", "loop", "detailMemory"], lost: { show: false } },
        { caption: "Load Session into Context.",
          active: ["store", "load", "history", "detailStore", "detailMemory", "detailLoad", "user", "call", "result"],
          user: sessionRow(0), call: sessionRow(1), result: sessionRow(2) },
        { user: contextRow(0), call: contextRow(1), result: contextRow(2) },
        { caption: "Use the restored Context for the next request.",
          active: ["history", "read", "loop", "request", "model", "detailMemory", "result"] },
        { caption: "Model answers from the recorded tool result.", active: ["model", "reply", "loop", "answer"],
          answer: { show: true, is: "is-response" } },
        { caption: "Add the model's answer to Context.",
          active: ["loop", "remember", "history", "detailMemory", "answer"], answer: { ...contextRow(3), is: "is-new" } },
        { caption: "Context includes the final answer.", active: ["history", "detailMemory"], answer: { is: "" } },
        { caption: "Save the new answer to Session.",
          active: ["history", "save", "store", "detailMemory", "detailStore", "detailSave", "answer"],
          answer: { is: "" }, keptAnswer: { show: true, is: "" } },
        { keptAnswer: { ...sessionRow(3), is: "is-new" } },
        { caption: "Session is up to date; the report stays saved.",
          active: ["store", "output", "detailStore", "effect"], keptAnswer: { is: "" } },
      ],
    },
  ],
};

// One conversation, forked. The messages stand in storage as a tree; a session is an id that points at the last
// message it holds. A fork is a new id at an earlier message: what it adds hangs from there, and the first
// session's messages are untouched. A rewind moves an id back along its own line and removes nothing.
const NODE = { x: [150, 340, 530, 720], first: 126, second: 216 };
const pointer = (id) => `<span class="flow-pill is-pointer">${id}</span>`;
const branches = {
  title: "One Conversation, Two Sessions",
  size: [940, 300],
  parts: [],
  focus: [{ id: "storage", label: "Storage", box: [20, 20, 900, 260], labelAt: 44 }],
  gates: [],
  lanes: [
    { label: "", y: NODE.first, from: 209, to: 281 },
    { label: "", y: NODE.first, from: 399, to: 471, of: "later" },
    { label: "", y: NODE.first, from: 589, to: 661, of: "later" },
    { label: "", x: NODE.x[1], from: NODE.first + 18, to: NODE.second, of: "fork", plain: true },
    { label: "", y: NODE.second, from: NODE.x[1], to: 471, of: "fork" },
    { label: "", y: NODE.second, from: 589, to: 661, of: "fork" },
  ],
  things: {
    u1: messages(said("user", "2 + 3")),
    a1: messages(said("assistant", "5")),
    u2: messages(said("user", "add 3")),
    a2: messages(said("assistant", "8")),
    // What the fork adds after the first exchange.
    u3: messages(said("user", "double it")),
    a3: messages(said("assistant", "10")),
    // The two sessions: each id stands at the last message it holds.
    first: pointer("chat-1"),
    second: pointer("chat-2"),
  },
  stages: [
    {
      name: "Fork",
      does: "",
      hide: ["fork"],
      frames: [
        { u1: { at: [NODE.x[0], NODE.first], show: true }, a1: { at: [NODE.x[1], NODE.first], show: true },
          u2: { at: [NODE.x[2], NODE.first], show: true, is: "" }, a2: { at: [NODE.x[3], NODE.first], show: true, is: "" },
          u3: hidden(NODE.x[1], NODE.second), a3: hidden(NODE.x[2], NODE.second),
          first: { at: [NODE.x[3], 86], show: true }, second: hidden(NODE.x[1], 86) },
        { second: { at: [NODE.x[1], 166], show: true } },
        { hide: [], u3: { at: [NODE.x[2], NODE.second], show: true }, second: { at: [NODE.x[2], 256] } },
        { a3: { at: [NODE.x[3], NODE.second], show: true }, second: { at: [NODE.x[3], 256] } },
      ],
    },
    {
      name: "Rewind",
      does: "",
      frames: [
        { u1: { at: [NODE.x[0], NODE.first], show: true }, a1: { at: [NODE.x[1], NODE.first], show: true },
          u2: { at: [NODE.x[2], NODE.first], show: true, is: "" }, a2: { at: [NODE.x[3], NODE.first], show: true, is: "" },
          u3: { at: [NODE.x[2], NODE.second], show: true }, a3: { at: [NODE.x[3], NODE.second], show: true },
          first: { at: [NODE.x[3], 86], show: true }, second: { at: [NODE.x[3], 256], show: true } },
        { first: { at: [NODE.x[1], 86] } },
        { off: ["later"], u2: { is: "is-faint" }, a2: { is: "is-faint" } },
      ],
    },
  ],
};

// The compaction figure draws messages to scale: a unit of a request is PX wide, and a message too short to see is
// still THIN. SIZE is the run of the lesson: three questions, each answered from a file the model reads.
const PX = 0.034, THIN = 5;
const SIZE = { sys: 1000, tools: 2000, sum: 1000, u1: 40, c1: 40, q3: 9000, r1: 400, u2: 40, c2: 40, q2: 3600, r2: 400,
  u3: 40, c3: 40, q1: 3600 };
const WINDOW = 20000, COMPACT_AT = 16000;
const wide = (...names) => Object.fromEntries(names.map((name) => [name, Math.max(THIN, Math.round(SIZE[name] * PX))]));
const none = (...names) => Object.fromEntries(names.map((name) => [name, 0]));
// A segment is as wide as the frame says. `label` is written on it, `tag` under it; `old` marks the first turn.
const seg = (name, actor, { label = "", tag = "", old = false } = {}) =>
  `<span class="flow-seg actor-${actor}${old ? " is-old-turn" : ""}" style="--w:var(--${name},0)">${
    label ? `<b>${label}</b>` : ""}${tag ? `<small>${tag}</small>` : ""}</span>`;
const TURNS = [
  seg("u1", "you", { old: true }), seg("c1", "model", { old: true }), seg("q3", "tool", { label: "q3.csv", old: true }),
  seg("r1", "model", { old: true }), seg("u2", "you"), seg("c2", "model"), seg("q2", "tool", { label: "q2.csv" }),
  seg("r2", "model"), seg("u3", "you"), seg("c3", "model"), seg("q1", "tool", { label: "q1.csv" }),
].join("");
const SPOKEN = ["u1", "c1", "q3", "r1", "u2", "c2", "q2", "r2", "u3", "c3", "q1"];
const BAR = { x: 510, stored: 56, sent: 236 };
// The two bars as the second file read arrives: the request has reached the size it is compacted at.
const reached = (is) => ({
  stored: { at: [BAR.x, BAR.stored], show: true, set: { ...none(...SPOKEN), ...wide("u1", "c1", "q3", "r1", "u2", "c2", "q2") } },
  sent: { at: [BAR.x, BAR.sent], show: true, is,
    set: { ...none(...SPOKEN, "sum"), ...wide("sys", "tools", "u1", "c1", "q3", "r1", "u2", "c2", "q2") } },
});

// What is stored and what is sent, side by side and to one scale. The request grows with the session until it
// nears the window. Left alone it outgrows the window and is refused; compacted, its older turn becomes a summary
// while the session keeps every message.
const compaction = {
  title: "A Conversation Outgrows Its Window",
  size: [920, 310],
  parts: [
    { id: "session", label: "Session", box: [20, 20, 880, 72], side: true },
    { id: "request", label: "Request", box: [20, 178, 880, 112], side: true },
  ],
  focus: [{ id: "compaction", label: "Compaction", box: [300, 114, 140, 42], labelAt: 135 }],
  gates: [],
  lanes: [
    { label: "", x: 370, from: 92, to: 114 },
    { label: "", x: 370, from: 156, to: 178 },
  ],
  things: {
    // The session's messages stand above the same messages in the request, which begins with two parts of its own.
    stored: `<div class="flow-bar"><span class="flow-gap" style="width:${wide("sys").sys + wide("tools").tools}px"></span>${
      TURNS}</div>`,
    sent: `<div class="flow-bar"><i class="flow-window" style="width:${WINDOW * PX}px"></i>${
      seg("sys", "runtime", { tag: "system" })}${seg("tools", "runtime", { tag: "tools" })}${
      seg("sum", "session", { tag: "summary" })}${TURNS}
      <i class="flow-tick" style="left:${COMPACT_AT * PX}px"><em>compact at</em></i>
      <i class="flow-tick is-end" style="left:${WINDOW * PX}px"><em>${MARK.stop}window</em></i></div>`,
  },
  stages: [
    {
      name: "Request grows",
      does: "",
      frames: [
        { stored: { at: [BAR.x, BAR.stored], show: true, set: none(...SPOKEN) },
          sent: { at: [BAR.x, BAR.sent], show: true, is: "", set: { ...none(...SPOKEN, "sum"), ...wide("sys", "tools") } } },
        { stored: { set: wide("u1", "c1") }, sent: { set: wide("u1", "c1") } },
        { stored: { set: wide("q3") }, sent: { set: wide("q3") } },
        { stored: { set: wide("r1") }, sent: { set: wide("r1") } },
        { stored: { set: wide("u2", "c2") }, sent: { set: wide("u2", "c2") } },
        { stored: { set: wide("q2") }, sent: { set: wide("q2") } },
        { sent: { is: "is-reached" } },
      ],
    },
    {
      name: "Window exceeded",
      does: "",
      off: ["compaction"],
      frames: [
        reached(""),
        { stored: { set: wide("r2") }, sent: { set: wide("r2") } },
        { stored: { set: wide("u3", "c3") }, sent: { set: wide("u3", "c3") } },
        { stored: { set: wide("q1") }, sent: { set: wide("q1") } },
        { sent: { is: "is-over" } },
      ],
    },
    {
      name: "Compaction",
      does: "",
      frames: [
        reached("is-reached"),
        { sent: { is: "is-reached is-old" } },
        { sent: { is: "", set: { ...none("u1", "c1", "q3", "r1"), ...wide("sum") } } },
        { stored: { set: wide("r2") }, sent: { set: wide("r2") } },
      ],
    },
  ],
};

const FLOWS = { hooks, safety, mcp, capabilities, output, sessions, branches, compaction };

// The lanes of a scene, each with the x it starts and ends at. A lane given only `back` runs between the first two
// parts, as every lane of the hooks figure does.
const lanesOf = (scene) => {
  const [first, second] = scene.parts;
  const [left, right] = [first ? first.box[0] + first.box[2] : 0, second ? second.box[0] : 0];
  return scene.lanes.map((lane) => ({ from: lane.back ? right : left, to: lane.back ? left : right, ...lane }));
};
const own = (stage) => [].concat(stage.gate);

export const hasFlow = (id) => id in FLOWS;

// How every thing stands after frame `to` of stage `stage`: the frames before it, applied in order.
export function flowState(id, stage, to, { layout = id === "sessions" ? "overview" : undefined } = {}) {
  return stateFor(layout ? sessionLayout(FLOWS[id], layout) : FLOWS[id], stage, to);
}

function stateFor(scene, stage, to) {
  const state = { gate: "", off: [], hide: [], active: [], caption: "",
    things: Object.fromEntries(Object.keys(scene.things).map(key =>
      [key, { at: [0, 0], show: false, is: "", set: {} }])) };
  scene.stages.forEach((part, s) => {
    part.frames.forEach((frame, f) => {
      if (s > stage || (s === stage && f > to)) return;
      state.gate = frame.gate || "";
      // A stage starts with the parts it does without faded; a frame may fade others, or bring them back.
      if (f === 0) [state.off, state.hide] = [part.off || [], part.hide || []];
      if (frame.off) state.off = frame.off;
      if (frame.hide) state.hide = frame.hide;
      if (frame.active) state.active = frame.active;
      if (frame.caption) state.caption = frame.caption;
      // A frame replaces a thing's place and look, and adds to the sizes set on it.
      for (const [key, change] of Object.entries(frame)) {
        if (["gate", "off", "hide", "active", "caption"].includes(key)) continue;
        Object.assign(state.things[key], change, { set: { ...state.things[key].set, ...change.set } });
      }
    });
  });
  return state;
}

export const flowStages = (id) =>
  FLOWS[id].stages.map(({ name, does, gate, off = [], hide = [], frames }) =>
    ({ name, does, gate, off, hide, frames: frames.length }));

export const flowTimeline = id => timelinePlan(flowStages(id), { frameMs: FLOWS[id].frameMs });

const saved = {};
const partLabel = (label, kind) => kind === "pane"
  ? `<h3>${escape(label)}</h3>`
  : kind === "store" ? `<svg class="flow-store-shape" viewBox="0 0 148 70" preserveAspectRatio="none" aria-hidden="true">
      <path d="M1 12C1 -2 147 -2 147 12V58C147 72 1 72 1 58Z M1 12C1 26 147 26 147 12"/>
    </svg><span class="flow-store-label">${escape(label)}</span>`
  : escape(label);

export function flowMarkup(id, { layout = id === "sessions" ? "overview" : undefined } = {}) {
  const scene = layout ? sessionLayout(FLOWS[id], layout) : FLOWS[id];
  const viewId = layout ? `${id}-${layout}` : id;
  const [width, height] = scene.size;
  const at = saved[id] || 0;
  const lanes = lanesOf(scene);
  const plan = flowTimeline(id);
  // A lane that belongs to one part says so with `of`, so a stage that does without the part can fade both.
  // A lane with `x` runs down or up instead of across, and a `plain` one has no arrowhead.
  const lanePath = ({ d, x, y, from, to }) => d || (x === undefined ? `M${from} ${y}H${to}` : `M${x} ${from}V${to}`);
  const lines = lanes.map(lane => {
    const { id: edge, of, plain } = lane;
    return `<path${edge ? ` data-edge="${edge}"` : ""}
      d="${lanePath(lane)}"${plain ? "" : ` marker-end="url(#flow-head-${viewId})"`}${of ? ` data-of="${of}"` : ""}/>`;
  }).join("");
  const packets = scene.timeline ? lanes.filter(lane => lane.id && !lane.plain).map(lane =>
    `<div class="flow-data" data-flow-packet="${lane.id}"${lane.of ? ` data-of="${lane.of}"` : ""} aria-hidden="true">
      <svg class="flow-trail" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
        <path d="${lanePath(lane)}" pathLength="1"/></svg>
      <span class="flow-tip" style="offset-path:path('${lanePath(lane)}')"><svg viewBox="-7 -6 14 12">
        <path d="M-5 -4L0 0L-5 4"/></svg></span></div>`).join("") : "";
  // A part names the lines that leave or reach its right edge there, so a passing thing never covers a name.
  const named = ([x, y, w]) => lanes.filter((lane) => lane.label && [lane.from, lane.to].includes(x + w))
    .map(({ label, y: at }) => `<span class="flow-lane" style="top:${at - y}px">${escape(label)}</span>`).join("");
  return `<section class="walkthrough flow${scene.timeline ? " has-data-flow" : ""}" data-flow="${id}"
    ${layout ? `data-layout="${escape(layout)}"` : ""}
    aria-label="${escape(scene.title)}" tabindex="-1"
    style="--flow-frame-ms:${plan.frameMs}ms">
    <header class="tw-head"><h2>${escape(scene.title)}</h2>${scene.timeline
      ? `<div class="flow-current"><b data-flow-number>${at + 1}</b><p data-flow-caption></p></div>`
      : "<span>Scripted run</span>"}</header>
    ${scene.timeline ? "" : `<nav class="tw-stages flow-places" style="--tw-count:${scene.stages.length}" aria-label="Stages">${
      // A tab is a place: the number on its gate in the figure, the place's name, and what is done there.
      scene.stages.map((stage, index) => {
        const gate = scene.gates.find((item) => item.id === own(stage)[0]);
        return `<button type="button"${stage.does ? "" : ' class="is-brief"'} data-tw-stage="${index}"
          aria-current="${index === at ? "step" : "false"}"><b class="flow-n">${gate?.n || index + 1}</b><strong>${
          escape(stage.name)}</strong>${stage.does ? `<small>${escape(stage.does)}</small>` : ""}</button>`;
      }).join("")}</nav>`}
    <div class="flow-viewport"><div class="flow-stage" style="width:${width}px;height:${height}px">
      ${scene.parts.map(({ id: part, label, box: [x, y, w, h], ports, top, side, frame, bare, kind, outside, chips = [],
        holds = [], body }) =>
        `<div class="flow-part${top ? " is-top" : ""}${side ? " is-side" : ""}${frame ? " is-frame" : ""}${
          bare ? " is-bare" : ""}${kind ? ` is-${kind}` : ""}${outside ? " is-outside" : ""}" data-part="${part}"
          ${kind === "divider" ? 'role="separator" aria-orientation="vertical"' : ""}
          style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">${body ?? partLabel(label, kind)}${
          // The tools a part holds from the start, one to a row under its name.
          chips.map((name, row) => `<span class="flow-held" style="top:${ROW[row] - y}px">${tool(name)}</span>`).join("")}${
          // Anything else a part holds from the start, at the height of the line it leaves on.
          holds.map(([at, body]) => `<span class="flow-held" style="top:${at - y}px">${body}</span>`).join("")}${
          ports ? named([x, y, w]) : ""}</div>`).join("")}
      ${scene.parts.filter(part => part.kind === "record").map(({ id: part, box: [x, y, w, h] }) =>
        `<div class="flow-record-rules" data-rules-for="${part}" aria-hidden="true"
          style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"></div>`).join("")}
      ${[].concat(scene.focus).map(({ id: part = "", label, box: [x, y, w, h], labelAt, ports }) =>
        `<div class="flow-part is-focus" data-part="${part}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><span
          style="top:${labelAt - y}px">${escape(label)}</span>${ports ? named([x, y, w]) : ""}</div>`).join("")}
      <svg class="flow-lines" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
        <defs><marker id="flow-head-${viewId}" viewBox="0 0 10 10" markerWidth="8" markerHeight="8" refX="9.5" refY="5"
          orient="auto" markerUnits="userSpaceOnUse"><path d="M0 1L10 5L0 9Z"/></marker></defs>
        <defs><marker id="flow-head-${viewId}-active" viewBox="0 0 10 10" markerWidth="8" markerHeight="8"
          refX="9.5" refY="5"
          orient="auto" markerUnits="userSpaceOnUse"><path d="M0 1L10 5L0 9Z" class="flow-active-head"/></marker></defs>
        ${lines}${lanes.filter(lane => lane.labelAt).map(({ id: edge, label, of, labelAt: [x, y] }) =>
          `<text class="flow-edge-label" data-edge-label="${edge}"${of ? ` data-of="${of}"` : ""}
            x="${x}" y="${y}" text-anchor="middle">${escape(label)}</text>`).join("")}</svg>${packets}
      ${scene.gates.map(({ id: gate, n, at: [x, y], of }) =>
        `<span class="flow-gate flow-n" data-gate="${gate}"${of ? ` data-of="${of}"` : ""} style="left:${x}px;top:${y}px">${
          n}</span>`).join("")}
      ${Object.entries(scene.things).map(([key, body]) =>
        `<div class="flow-thing" aria-hidden="true" data-thing="${key}">${body}</div>`).join("")}
    </div></div>
    ${scene.timeline ? timelineMarkup(plan, at) : `<footer class="tw-controls"><button type="button" class="button" data-tw="back">Previous</button>
      <button type="button" class="button primary" data-tw="play">Play</button><span data-tw-count></span>
      <button type="button" class="button" data-tw="next">Next ${arrow}</button></footer>`}
  </section>`;
}

export function mountFlow(root, id, { layout = id === "sessions" ? "overview" : undefined } = {}) {
  const el = root.querySelector(".flow");
  if (!el) return;
  const scene = layout ? sessionLayout(FLOWS[id], layout) : FLOWS[id];
  const viewId = layout ? `${id}-${layout}` : id;
  const stages = flowStages(id);
  const last = stages.length - 1;
  const timeline = FLOWS[id].timeline;
  const plan = flowTimeline(id);
  const offsets = plan.offsets, duration = plan.end;
  const position = () => offsets[stage] + frame;
  let stage = saved[id] || 0, frame = 0, timer = 0, through = false;
  const viewport = el.querySelector(".flow-viewport");
  const drawing = el.querySelector(".flow-stage");
  const records = scene.parts.filter(part => part.kind === "record");
  const messageKeys = [...el.querySelectorAll("[data-thing]")].filter(node => node.querySelector(".flow-line"))
    .map(node => node.dataset.thing);
  let lastWidth = -1;

  // A column a little narrower than the stage shrinks it; a much narrower one scrolls it sideways instead.
  function fit() {
    const style = getComputedStyle(viewport);
    const room = viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    drawing.style.zoom = Math.max(0.8, Math.min(1, room / scene.size[0]));
  }

  // `moving` lets the things travel to their new places; without it they are set there at once.
  function paint(moving) {
    const state = stateFor(scene, stage, frame);
    el.querySelector(".flow-stage").classList.toggle("is-moving", moving);
    el.classList.toggle("is-playing", through);
    for (const [key, { at: [x, y], show, is, set }] of Object.entries(state.things)) {
      const thing = el.querySelector(`[data-thing="${key}"]`);
      thing.style.setProperty("--x", `${x}px`);
      thing.style.setProperty("--y", `${y}px`);
      for (const [name, value] of Object.entries(set)) thing.style.setProperty(`--${name}`, value);
      thing.className = `flow-thing ${is}${show ? " is-shown" : ""}${state.active.includes(key) ? " is-active" : ""}`;
      thing.setAttribute("aria-hidden", String(!show));
    }
    // A pending source message is outside both records. Copies at the same Context row count only once.
    for (const { id: part, box: [x, y, width, height] } of records) {
      const occupied = new Map();
      for (const key of messageKeys) {
        const item = state.things[key];
        if (!item.show || item.at[0] <= x || item.at[0] >= x + width
          || item.at[1] <= y + 28 || item.at[1] >= y + height) continue;
        const row = occupied.get(item.at[1]);
        occupied.set(item.at[1], { x: item.at[0], y: item.at[1], fresh: row?.fresh || item.is.includes("is-new") });
      }
      const rows = [...occupied.values()].sort((a, b) => a.y - b.y);
      const layer = el.querySelector(`[data-rules-for="${part}"]`);
      const retained = new Set();
      rows.slice(1).forEach((row, index) => {
        const key = String(row.y);
        let rule = layer.querySelector(`[data-rule-row="${key}"]`);
        if (!rule) {
          rule = document.createElement("i");
          rule.className = "flow-record-rule";
          rule.dataset.ruleRow = key;
          layer.append(rule);
        }
        rule.style.left = `${row.x - x}px`;
        rule.style.top = `${(rows[index].y + row.y) / 2 - y}px`;
        rule.classList.toggle("is-visible", !rows[index].fresh && !row.fresh);
        retained.add(key);
      });
      for (const rule of [...layer.children]) if (!retained.has(rule.dataset.ruleRow)) rule.remove();
    }
    el.querySelectorAll("[data-part], [data-of]").forEach((node) => {
      node.classList.toggle("is-off", state.off.includes(node.dataset.part || node.dataset.of));
      node.classList.toggle("is-gone", state.hide.includes(node.dataset.part || node.dataset.of));
      if (node.dataset.part) node.classList.toggle("is-active", state.active.includes(node.dataset.part));
    });
    el.querySelectorAll("[data-edge], [data-edge-label], [data-flow-packet]").forEach((edge) => {
      const active = state.active.includes(edge.dataset.edge || edge.dataset.edgeLabel || edge.dataset.flowPacket);
      edge.classList.toggle("is-active", active);
      if (edge.hasAttribute("data-edge"))
        edge.setAttribute("marker-end", timeline && active ? "none" : `url(#flow-head-${viewId}${active ? "-active" : ""})`);
    });
    el.querySelectorAll("[data-gate]").forEach((gate) => {
      gate.classList.toggle("is-own", [].concat(stages[stage].gate).includes(gate.dataset.gate));
      gate.classList.toggle("is-active", gate.dataset.gate === state.gate);
    });
    el.querySelectorAll("[data-tw-stage]").forEach((button, index) => {
      button.setAttribute("aria-current", index === stage ? "step" : "false");
    });
    if (timeline) {
      el.querySelector("[data-flow-number]").textContent = stage + 1;
      el.querySelector("[data-flow-caption]").textContent = state.caption;
      el.querySelectorAll("[data-time-mark], [data-time-guide]").forEach(mark =>
        mark.classList.toggle("is-current", Number(mark.dataset.timeMark ?? mark.dataset.timeGuide) === stage));
      el.querySelector('[data-tw="frame-back"]').disabled = position() === 0;
      el.querySelector('[data-tw="frame-next"]').disabled = position() === duration;
      const input = el.querySelector('input[type="range"]');
      input.value = timelinePosition(plan, position());
      input.setAttribute("aria-valuetext",
        `${stages[stage].name}: ${state.caption} ${position() + 1} of ${duration + 1}`);
    } else {
      el.querySelector('[data-tw="back"]').disabled = stage === 0;
      el.querySelector("[data-tw-count]").textContent = `${stage + 1} / ${last + 1}`;
      el.querySelector('[data-tw="next"]').innerHTML = stage === last ? `Start again ${arrow}` : `Next ${arrow}`;
    }
    const ended = stage === last && frame === stages[last].frames - 1;
    el.querySelector('[data-tw="play"]').textContent =
      through ? "Pause" : (timeline ? ended : stage === last) ? "Replay" : "Play";
  }

  function stop() { clearTimeout(timer); through = false; }
  function reveal() {
    const box = el.getBoundingClientRect();
    if (box.top >= 80 && box.bottom <= innerHeight - 12) return;
    const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    scrollTo({ top: scrollY + box.top - 80, behavior });
  }
  // A stage always plays itself to its end; `through` carries on into the stages after it.
  function tick() {
    if (!el.isConnected) return stop();
    if (frame < stages[stage].frames - 1) frame += 1;
    else if (through && stage < last) { stage += 1; frame = 0; }
    else { stop(); paint(true); return; }
    saved[id] = stage;
    paint(true);
    timer = setTimeout(tick, plan.frameMs);
  }
  function enter(to, keepGoing = false) {
    clearTimeout(timer);
    stage = to; frame = 0; through = keepGoing;
    saved[id] = stage;
    fit();
    paint(false);
    timer = setTimeout(tick, plan.frameMs);
  }
  el.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || !el.contains(button)) return;
    if (button.dataset.tw === "play") {
      if (through) { stop(); paint(false); return; }
      if (!timeline) return enter(stage === last ? 0 : stage, true);
      if (position() === duration) { stage = 0; frame = 0; saved[id] = 0; }
      through = true;
      el.classList.remove("is-seeking");
      reveal();
      paint(false);
      timer = setTimeout(tick, plan.frameMs);
      return;
    }
    if (timeline && ["frame-back", "frame-next"].includes(button.dataset.tw)) {
      seek(position() + (button.dataset.tw === "frame-next" ? 1 : -1));
      reveal();
      return;
    }
    if (timeline && button.hasAttribute("data-tw-stage")) {
      seek(offsets[Number(button.dataset.twStage)]);
      reveal();
      return;
    }
    if (button.hasAttribute("data-tw-stage")) enter(Number(button.dataset.twStage));
    else if (button.dataset.tw === "next") enter(stage === last ? 0 : stage + 1);
    else if (button.dataset.tw === "back") enter(Math.max(0, stage - 1));
  });
  function seek(to) {
    stop();
    el.classList.add("is-seeking");
    ({ stage, frame } = timelineFrame(plan, to));
    saved[id] = stage;
    paint(false);
  }
  el.addEventListener("input", (event) => {
    if (timeline && event.target.matches('input[type="range"]')) seek(timelineSeek(plan, Number(event.target.value)));
  });
  el.addEventListener("keydown", (event) => {
    if (event.target.matches("input")) {
      if (!timeline) return;
      const move = { ArrowLeft: position() - 1, ArrowDown: position() - 1,
        ArrowRight: position() + 1, ArrowUp: position() + 1, Home: 0, End: duration }[event.key];
      if (move === undefined) return;
      event.preventDefault();
      seek(move);
      return;
    }
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    if (timeline) seek(position() + (event.key === "ArrowRight" ? 1 : -1));
    else enter(Math.max(0, Math.min(last, stage + (event.key === "ArrowRight" ? 1 : -1))));
  });
  // The page opens on the stage as it starts, and plays when the reader asks.
  fit();
  paint(false);
  const resize = new ResizeObserver(() => {
    if (viewport.clientWidth === lastWidth) return;
    lastWidth = viewport.clientWidth;
    fit();
    paint(false);
  });
  resize.observe(viewport);
  const releaseGuides = timeline ? mountTimelineGuides(el) : () => {};
  let inView = false;
  const updateVisibility = () => el.classList.toggle("is-flow-visible", inView && !document.hidden);
  const visibility = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    updateVisibility();
  });
  visibility.observe(el);
  document.addEventListener("visibilitychange", updateVisibility);
  return () => {
    stop(); resize.disconnect(); releaseGuides(); visibility.disconnect();
    document.removeEventListener("visibilitychange", updateVisibility);
  };
}
