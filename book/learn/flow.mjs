import {
  mountTimelineGuides, timelineFrame, timelineMarkup, timelinePlan, timelinePosition, timelineSeek,
} from "./timeline.mjs";
import { sessionLayout } from "./session-layouts.mjs";
import { mark as partMark } from "./marks.mjs";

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

// Places on the stage, in its own units (1000 by 396). A lane runs between the loop and one other part. A thing
// waits beside the part it left or is about to enter, so it never covers a part's name: HOME is inside the loop,
// NEAR beside it, GATE inside the lesson's part, which is wide enough to hold it, AHEAD beside the far part and
// AWAY inside it. The lanes come in two pairs, one to each far part, a pair 64 apart.
const HOME = 94, NEAR = 262, GATE = 480, AHEAD = 720, AWAY = 910;
const LANE = { response: 72, request: 136, call: 262, result: 326 };
const hidden = (...at) => ({ at, show: false });

// A part of the runtime looks the same wherever a figure draws it. `as` names it by its id on the home map: it
// then carries its mark and the colour of its class there (control, conversation, outside access, your code).
// A part the map does not draw may name the class it belongs to with `family`, and has no mark.
const FAMILY = { loop: "runs", context: "data", session: "data", memory: "data", client: "reach", tools: "reach",
  mcp: "reach", sandbox: "reach", hooks: "yours", interface: "yours" };
const familyOf = ({ as, family }) => family || FAMILY[as] || "";
const partName = (label, as) => as ? `<span class="flow-name">${partMark(as, 16)}${escape(label)}</span>` : escape(label);

// The run of examples/12_context.py, past the three places the loop calls a hook. What the hook does at each is
// what such a hook is commonly for: adding what the application knows to the request, refusing a call, and
// cleaning a result. One stage per place.
const hooks = {
  title: "Three Places a Hook Runs",
  timeline: true,
  frameMs: 1300,
  size: [1000, 396],
  parts: [
    { id: "loop", label: "Loop", box: [24, 40, 140, 322], ports: true, as: "loop" },
    { id: "model", label: "Model Client", box: [840, 40, 140, 128], as: "client" },
    { id: "tools", label: "Tools", box: [840, 230, 140, 128], as: "tools" },
  ],
  // The lesson's part stands across three of the four lanes. A gate is on the edge where a thing enters it:
  // the left edge for what leaves the loop, the right edge for what comes back.
  focus: { label: "Hooks", box: [360, 84, 240, 278], labelAt: 199, as: "hooks" },
  gates: [
    { id: "g1", n: 1, at: [360, LANE.request] },
    { id: "g2", n: 2, at: [360, LANE.call] },
    { id: "g3", n: 3, at: [600, LANE.result] },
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
      gate: "g1",
      frames: [
        { caption: "Loop builds a request.",
          request: { ...hidden(HOME, LANE.request), is: "" }, reply: hidden(AWAY, LANE.response), write: hidden(HOME, LANE.call),
          read: hidden(HOME, LANE.call), result: hidden(AWAY, LANE.result) },
        { caption: "The request leaves for the model.", request: { at: [NEAR, LANE.request], show: true } },
        { request: { at: [GATE, LANE.request] } },
        { caption: "The hook adds a line about the user.", request: { is: "has-line" }, gate: "g1" },
        { caption: "The request goes on to the model.", request: { at: [AHEAD, LANE.request] } },
        { request: hidden(AWAY, LANE.request) },
        // The next request is built again from what is stored: the line is not in it until the hook adds it again.
        { caption: "Loop builds the next request, without that line.",
          request: { ...hidden(HOME, LANE.request), is: "is-second" } },
        { request: { at: [NEAR, LANE.request], show: true } },
        { request: { at: [GATE, LANE.request] } },
        { caption: "The hook adds the line again.", request: { is: "is-second has-line" }, gate: "g1" },
        { request: { at: [AHEAD, LANE.request] } },
        { request: hidden(AWAY, LANE.request) },
      ],
    },
    {
      name: "Before a tool call",
      gate: "g2",
      frames: [
        { caption: "The model replies with two tool calls.",
          request: hidden(HOME, LANE.request), reply: { at: [NEAR, LANE.response], show: true },
          write: { ...hidden(HOME, LANE.call), is: "" }, read: hidden(HOME, LANE.call), result: hidden(AWAY, LANE.result) },
        { caption: "Loop sends the first call.", read: { at: [NEAR, LANE.call], show: true } },
        { caption: "The hook lets the read pass.", read: { at: [GATE, LANE.call] }, gate: "g2" },
        { read: { at: [AHEAD, LANE.call] } },
        { read: hidden(AWAY, LANE.call) },
        { caption: "Loop sends the second call.", write: { at: [NEAR, LANE.call], show: true } },
        { write: { at: [GATE, LANE.call] } },
        { caption: "The hook blocks the write.", write: { is: "is-stopped" }, gate: "g2" },
        // The refusal is the call's result: it goes straight back to the loop.
        { caption: "The refusal goes back as the call’s result.", write: { at: [NEAR, LANE.call] } },
        { write: hidden(HOME, LANE.call) },
      ],
    },
    {
      name: "After a tool call",
      gate: "g3",
      frames: [
        { caption: "Tools runs the read.",
          request: hidden(HOME, LANE.request), reply: { at: [NEAR, LANE.response], show: true }, write: hidden(HOME, LANE.call),
          read: hidden(AWAY, LANE.call), result: { ...hidden(AWAY, LANE.result), is: "" } },
        { caption: "The result holds a secret.", result: { at: [AHEAD, LANE.result], show: true } },
        { result: { at: [GATE, LANE.result] } },
        { caption: "The hook masks the secret.", result: { is: "is-masked" }, gate: "g3" },
        { caption: "Loop gets the masked result.", result: { at: [NEAR, LANE.result] } },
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
  timeline: true,
  frameMs: 1300,
  size: [1000, 310],
  parts: [
    { id: "loop", label: "Loop", box: [24, 90, 110, 184], ports: true, as: "loop" },
    { id: "tools", label: "Tools", box: [540, 90, 120, 184], ports: true, as: "tools" },
    { id: "project", label: "project/", box: [884, 82, 96, 88], top: true },
    { id: "home", label: "~/.ssh/", box: [884, 194, 96, 88], top: true, outside: true },
  ],
  focus: [
    { label: "Approval", box: [290, 62, 190, 134], labelAt: 90, family: "yours" },
    { label: "Sandbox", box: [750, 62, 110, 224], labelAt: 182, as: "sandbox" },
  ],
  gates: [
    { id: "g1", n: 1, at: [290, 150] },
    { id: "g2a", n: 2, at: [750, 126] },
    { id: "g2b", n: 2, at: [750, 238] },
  ],
  lanes: [
    { label: "tool call", y: 150, from: 134, to: 540 },
    { label: "result", y: 214, from: 540, to: 134 },
    { label: "write", y: 126, from: 660, to: 884 },
    { label: "write", y: 238, from: 660, to: 884 },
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
      gate: "g1",
      frames: [
        { caption: "The model proposes a command.", refused: { ...hidden(79, 150), is: "" }, approved: hidden(79, 150), say: { ...hidden(385, 62), is: "" },
          inside: { ...hidden(600, 126), is: "" }, outside: { ...hidden(600, 238), is: "" } },
        { caption: "The command would write outside the project.", refused: { at: [212, 150], show: true } },
        { refused: { at: [385, 150] } },
        { caption: "You are asked, and say no.", say: { show: true, is: "is-no" }, gate: "g1" },
        { caption: "The command never starts.", refused: { is: "is-stopped" }, gate: "g1" },
        { refused: { at: [212, 150] }, say: { show: false } },
        { refused: hidden(79, 150) },
        { caption: "The model proposes another command.", approved: { at: [212, 150], show: true } },
        { approved: { at: [385, 150] } },
        { caption: "You say yes.", say: { show: true, is: "is-yes" }, gate: "g1" },
        { caption: "The command starts.", approved: hidden(600, 150), say: { show: false } },
      ],
    },
    {
      name: "Sandbox",
      gate: ["g2a", "g2b"],
      frames: [
        { caption: "The approved command runs inside the sandbox.", refused: hidden(79, 150), approved: { at: [385, 150], show: true }, say: { ...hidden(385, 62), is: "" },
          inside: { ...hidden(600, 126), is: "" }, outside: { ...hidden(600, 238), is: "" } },
        { approved: hidden(600, 150) },
        { caption: "The command makes two writes.", inside: { at: [705, 126], show: true }, outside: { at: [705, 238], show: true } },
        { caption: "The write inside the project passes.", inside: { at: [805, 126] }, gate: "g2a" },
        { inside: { at: [932, 146], is: "is-landed" } },
        { caption: "The write outside the project reaches the sandbox.", outside: { at: [805, 238] }, gate: "g2b" },
        { caption: "The sandbox blocks it.", outside: { is: "is-stopped" }, gate: "g2b" },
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
  timeline: true,
  frameMs: 1300,
  size: [920, 330],
  parts: [
    { id: "loop", label: "Loop", box: [20, 90, 110, 170], ports: true, as: "loop" },
    { id: "tools", label: "Tools", box: [250, 50, 170, 250], top: true, chips: ["read_file"], as: "tools" },
    { id: "server", label: "MCP Server", box: [740, 50, 160, 250], top: true, outside: true, chips: ["echo", "write_file"] },
  ],
  focus: [{ label: "MCP Client", box: [520, 90, 120, 170], labelAt: 110, as: "mcp" }],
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
    list: `<span class="flow-pill">list tools</span>`,
    // The server's tools, as the copies that travel into the registry.
    echo: tool("echo"),
    write: tool("write_file"),
    call: `<span class="flow-pill">echo</span>`,
    result: `<span class="flow-pill is-result">${MARK.done}echo</span>`,
  },
  stages: [
    {
      name: "Discover",
      frames: [
        { caption: "Tools holds one local tool.",
          list: hidden(SLOT.client, 150), echo: hidden(SLOT.server, ROW[0]), write: hidden(SLOT.server, ROW[1]),
          call: hidden(75, 150), result: hidden(SLOT.server, 226) },
        { caption: "MCP Client asks the server for its tools.", list: { at: [690, 150], show: true } },
        { list: hidden(SLOT.server, 150) },
        { caption: "The server lists two tools.", echo: { show: true }, write: { show: true } },
        { echo: { at: [SLOT.client, 166] }, write: { at: [SLOT.client, 198] } },
        { caption: "Tools holds them beside the local tool.",
          echo: { at: [SLOT.tools, ROW[1]] }, write: { at: [SLOT.tools, ROW[2]] } },
      ],
    },
    {
      name: "Call",
      frames: [
        { list: hidden(SLOT.client, 150), echo: { at: [SLOT.tools, ROW[1]], show: true },
          write: { at: [SLOT.tools, ROW[2]], show: true }, call: hidden(75, 150), result: hidden(SLOT.server, 226) },
        { caption: "Loop calls a server tool like any other.", call: { at: [190, 150], show: true } },
        { caption: "Tools hands the call to MCP Client.", call: { at: [470, 150] } },
        { caption: "MCP Client sends it to the server.", call: { at: [690, 150] } },
        { call: hidden(SLOT.server, 150) },
        { caption: "The server returns the result.", result: { at: [690, 226], show: true } },
        { result: { at: [470, 226] } },
        { caption: "Loop gets the result.", result: { at: [190, 226] } },
        { result: hidden(75, 226) },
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
  timeline: true,
  frameMs: 1300,
  size: [1000, 330],
  parts: [
    { id: "loop", label: "Loop", box: [24, 112, 100, 192], ports: true, as: "loop" },
    { id: "app", label: "Application", box: [24, 24, 130, 52], family: "yours" },
    { id: "tools", label: "Tools", box: [540, 112, 110, 192], ports: true, as: "tools" },
    { id: "page", label: "Web Page", box: [816, 112, 164, 192], top: true, outside: true, holds: [[244, ASKS]] },
  ],
  focus: [{ label: "Permissions", box: [290, 24, 190, 196], labelAt: 122, family: "yours" }],
  gates: [{ id: "g1", n: "", at: [290, 172] }],
  lanes: [
    { label: "", y: 50, from: 154, to: 290 },
    { label: "tool call", y: 172, from: 124, to: 540 },
    { label: "result", y: 244, from: 540, to: 124 },
    { label: "read", y: 172, from: 650, to: 816 },
    { label: "page", y: 244, from: 816, to: 650 },
  ],
  things: {
    // Who the run is for and what that user may do, as the application gives it.
    rule: card(`<span class="player-chip actor-you">ada</span>`, "write drafts/"),
    // The call that reads the page, and what the page says on its way back to the model as that call's result.
    read: `<span class="flow-pill">read page</span>`,
    text: ASKS,
    // The call the model writes after reading the page, and a call of the user's own.
    bad: card(`${MARK.stop}write`, "../secrets"),
    good: card("write", "drafts/summary.txt"),
  },
  stages: [
    {
      name: "Set permissions",
      frames: [
        { caption: "The application knows who the run is for.", rule: hidden(89, 50), read: hidden(74, 172), text: hidden(898, 244), bad: { ...hidden(74, 172), is: "" },
          good: hidden(74, 172) },
        { caption: "It says what this user may do.", rule: { at: [222, 50], show: true } },
        { caption: "Permissions keeps that for the whole run.", rule: { at: [385, 66] } },
      ],
    },
    {
      name: "Read a page",
      frames: [
        { rule: { at: [385, 66], show: true }, read: hidden(74, 172), text: hidden(898, 244),
          bad: { ...hidden(74, 172), is: "" }, good: hidden(74, 172) },
        { caption: "Loop sends a call that reads a page.", read: { at: [207, 172], show: true } },
        { caption: "Reading is allowed.", read: { at: [385, 172] }, gate: "g1" },
        { read: hidden(595, 172) },
        { caption: "The page’s text asks for a write outside drafts/.", text: { at: [733, 244], show: true } },
        { text: hidden(595, 244) },
        { caption: "The text reaches the model as a tool result.", text: { at: [332, 244], show: true } },
        { text: hidden(74, 244) },
        { caption: "The model writes the call the page asked for.", bad: { at: [207, 172], show: true } },
        { bad: { at: [385, 172] }, gate: "g1" },
        { caption: "Permissions blocks it: the page changed nothing.", bad: { is: "is-stopped" }, gate: "g1" },
        { bad: hidden(74, 172) },
      ],
    },
    {
      name: "Check a call",
      frames: [
        { rule: { at: [385, 66], show: true }, read: hidden(74, 172), text: hidden(898, 244), bad: hidden(74, 172),
          good: hidden(74, 172) },
        { caption: "Loop sends a write inside drafts/.", good: { at: [207, 172], show: true } },
        { caption: "Permissions lets it pass.", good: { at: [385, 172] }, gate: "g1" },
        { good: hidden(595, 172) },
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
    { id: "model", label: "Model Client", box: [198, 44, 112, 64], kind: "node" },
    { id: "loop", label: "Loop", box: [198, 206, 112, 64], kind: "node" },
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
    call: line("assistant", "Tool call: save report", "Model Client"),
    result: line("tool", "Report saved", "Tools"),
    keptUser: line("user", "Save the report."),
    keptCall: line("assistant", "Tool call: save report"),
    keptResult: line("tool", "Report saved"),
    effect: `<span class="flow-effect">Saved</span>`,
    lost: `<span class="flow-none">Context cleared</span>`,
    answer: line("assistant", "The report is saved.", "Model Client"),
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
        { caption: "Loop sends Context to the model.",
          active: ["history", "read", "loop", "request", "model", "detailMemory", "user"] },
        { caption: "The model returns a tool call.", active: ["model", "reply", "loop", "call"],
          call: { show: true, is: "is-response" } },
        { caption: "Loop runs the proposed tool call.", active: ["loop", "execute", "tools", "call"] },
        { caption: "Tools saves the report.", active: ["tools", "write", "output", "call"], effect: { show: true } },
        { caption: "Tools returns the result.", active: ["tools", "return", "loop", "result"],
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
        { caption: "The model answers from the recorded tool result.", active: ["model", "reply", "loop", "answer"],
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
  timeline: true,
  frameMs: 1700,
  size: [940, 300],
  parts: [],
  focus: [{ id: "storage", label: "Storage", box: [20, 20, 900, 260], labelAt: 44, family: "data" }],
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
    first: pointer("session 1"),
    second: pointer("session 2"),
  },
  stages: [
    {
      name: "Fork",
      hide: ["fork"],
      frames: [
        { caption: "Session 1 points at the last of four messages.",
          u1: { at: [NODE.x[0], NODE.first], show: true }, a1: { at: [NODE.x[1], NODE.first], show: true },
          u2: { at: [NODE.x[2], NODE.first], show: true, is: "" }, a2: { at: [NODE.x[3], NODE.first], show: true, is: "" },
          u3: hidden(NODE.x[1], NODE.second), a3: hidden(NODE.x[2], NODE.second),
          first: { at: [NODE.x[3], 86], show: true }, second: hidden(NODE.x[1], 86) },
        { caption: "A fork starts session 2 at an earlier message.", second: { at: [NODE.x[1], 166], show: true } },
        { caption: "Its new messages hang from that message.", hide: [], u3: { at: [NODE.x[2], NODE.second], show: true }, second: { at: [NODE.x[2], 256] } },
        { caption: "Session 1 is unchanged.", a3: { at: [NODE.x[3], NODE.second], show: true }, second: { at: [NODE.x[3], 256] } },
      ],
    },
    {
      name: "Rewind",
      frames: [
        { caption: "Both sessions share the first two messages.",
          u1: { at: [NODE.x[0], NODE.first], show: true }, a1: { at: [NODE.x[1], NODE.first], show: true },
          u2: { at: [NODE.x[2], NODE.first], show: true, is: "" }, a2: { at: [NODE.x[3], NODE.first], show: true, is: "" },
          u3: { at: [NODE.x[2], NODE.second], show: true }, a3: { at: [NODE.x[3], NODE.second], show: true },
          first: { at: [NODE.x[3], 86], show: true }, second: { at: [NODE.x[3], 256], show: true } },
        { caption: "A rewind moves session 1 back to an earlier message.", first: { at: [NODE.x[1], 86] } },
        { caption: "The messages after it stay in storage.", off: ["later"], u2: { is: "is-faint" }, a2: { is: "is-faint" } },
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
const BAR = { x: 550, stored: 52, plain: 164, sent: 284, ask: 404 };
const OLD = ["u1", "c1", "q3", "r1"];
// A request against its window: the two parts of its own, a summary when it is compacted, then the messages. The
// compacted one marks the size at which compaction starts.
const requestBar = (compacted) => `<div class="flow-bar"><i class="flow-window" style="width:${WINDOW * PX}px"></i>${
  seg("sys", "runtime", { tag: "system" })}${seg("tools", "runtime", { tag: "tools" })}${
  compacted ? seg("sum", "session", { tag: "summary" }) : ""}${TURNS}${compacted
    ? `<i class="flow-tick" style="left:${COMPACT_AT * PX}px"><em>compaction starts</em></i>` : ""}
  <i class="flow-tick is-end" style="left:${WINDOW * PX}px"><em>${MARK.stop}window</em></i></div>`;
const rowName = (name, kind) => `<span class="flow-rowname">${name}<small>${kind}</small></span>`;
const grow = (...names) => ({ stored: { set: wide(...names) }, plain: { set: wide(...names) }, sent: { set: wide(...names) } });

// What is stored and what is sent, to one scale, with and without compaction. Both requests grow with the session.
// Past a mark that leaves room in the window, the compacted one sends its oldest turn to the model to be
// summarised, which is itself a request that has to fit; the summary then takes that turn's place. The other one
// outgrows the window and is refused, and the session keeps every message either way.
const compaction = {
  title: "A Conversation Outgrows Its Window",
  timeline: true,
  frameMs: 1700,
  size: [950, 452],
  parts: [
    { id: "session", label: "Session", box: [20, 20, 910, 64], side: true, as: "session" },
    { id: "plain", label: "Request", box: [20, 112, 910, 92], side: true, body: rowName("Request", "not compacted") },
    { id: "request", label: "Request", box: [20, 232, 910, 92], side: true, body: rowName("Request", "compacted") },
    { id: "asking", label: "Request", box: [20, 352, 910, 92], side: true, body: rowName("Request", "for a summary") },
  ],
  focus: [],
  gates: [],
  lanes: [],
  things: {
    // The session's messages stand above the same messages in each request, which begins with two parts of its own.
    stored: `<div class="flow-bar"><span class="flow-gap" style="width:${wide("sys").sys + wide("tools").tools}px"></span>${
      TURNS}</div>`,
    plain: requestBar(false),
    sent: requestBar(true),
    // The request that asks for the summary: an instruction, the turn to summarise, and then the model's summary.
    ask: `<div class="flow-bar"><i class="flow-window" style="width:${WINDOW * PX}px"></i>${
      seg("ins", "runtime", { tag: "instruction" })}${seg("u1", "you")}${seg("c1", "model")}${
      seg("q3", "tool", { label: "q3.csv" })}${seg("r1", "model")}${seg("out", "session", { tag: "summary" })}
      <i class="flow-tick is-end" style="left:${WINDOW * PX}px"><em>window</em></i></div>`,
  },
  stages: [
    {
      name: "Request grows",
      off: ["asking"],
      frames: [
        { caption: "A request carries the system prompt, the tools and every message.",
          stored: { at: [BAR.x, BAR.stored], show: true, set: { ...none(...SPOKEN), ...wide("u1", "c1") } },
          plain: { at: [BAR.x, BAR.plain], show: true, is: "",
            set: { ...none(...SPOKEN), ...wide("sys", "tools", "u1", "c1") } },
          sent: { at: [BAR.x, BAR.sent], show: true, is: "",
            set: { ...none(...SPOKEN, "sum"), ...wide("sys", "tools", "u1", "c1") } },
          ask: { at: [BAR.x, BAR.ask], show: true, set: none("ins", "out", ...OLD) } },
        { caption: "Each new message is saved to Session and sent in the next request.", ...grow("q3") },
        grow("r1"),
        { caption: "A second question adds more.", ...grow("u2", "c2") },
        grow("q2"),
        { caption: "One request passes the mark where compaction starts.", sent: { is: "is-reached" } },
      ],
    },
    {
      name: "Compact",
      frames: [
        { caption: "Its oldest turn goes to the model, to be summarised.", sent: { is: "is-reached is-old" },
          ask: { set: { ins: Math.round(500 * PX), ...wide(...OLD) } } },
        { caption: "That request fits, because the window was not yet full." },
        { caption: "The model writes a short summary.", ask: { set: { out: wide("sum").sum } } },
        { caption: "The summary takes that turn’s place in the request.",
          sent: { is: "", set: { ...none(...OLD), ...wide("sum") } } },
      ],
    },
    {
      name: "Keep going",
      off: ["asking"],
      frames: [
        { caption: "The next turn arrives in both requests.", ask: { set: none("ins", "out", ...OLD) },
          ...grow("r2", "u3", "c3") },
        grow("q1"),
        { caption: "Not compacted, the request passes the window and is refused.", plain: { is: "is-over" } },
        { caption: "Compacted, it fits. Session still holds every message." },
      ],
    },
  ],
};

// A figure with an overview and its detail, as the Sessions figure has: the runtime's parts on the left, and on
// the right what two of them hold, row by row. One timeline lights the same step in both. OVER gives the overview
// its places, `over` its parts and lines, and `rowOf` the place of a row in a detail panel.
const OVER = { loop: [190, 153, 132, 64], model: [190, 29, 132, 64], tools: [20, 153, 132, 64],
  upper: [360, 153, 132, 64], lower: [360, 357, 132, 88], outside: [20, 371, 132, 60],
  detailUpper: [552, 78, 468, 182], detailLower: [552, 310, 468, 182] };
const rowOf = (panel) => (row, show = true) => ({ at: [786, OVER[panel][1] + 50 + row * 36], show });
const over = {
  parts: [
    { id: "model", label: "Model Client", box: OVER.model, kind: "node", as: "client" },
    { id: "loop", label: "Loop", box: OVER.loop, kind: "node", as: "loop" },
    { id: "tools", label: "Tools", box: OVER.tools, kind: "node", as: "tools" },
  ],
  lanes: [
    { id: "request", x: 244, from: 153, to: 93, label: "Request", labelAt: [206, 127] },
    { id: "reply", x: 268, from: 93, to: 153, label: "Response", labelAt: [312, 127] },
    { id: "execute", y: 173, from: 190, to: 152, label: "Call", labelAt: [171, 163] },
    { id: "return", y: 197, from: 152, to: 190, label: "Result", labelAt: [171, 215] },
    { id: "read", y: 173, from: 360, to: 322, label: "Use", labelAt: [341, 163] },
    { id: "remember", y: 197, from: 322, to: 360, label: "Update", labelAt: [341, 215] },
    // The dashed guides from the two parts on the right to their detail panels.
    { d: "M492 153L552 78M492 217L552 260", plain: true },
    { d: "M492 357L552 310M492 445L552 492", plain: true },
  ],
};
// A passage as Memory holds it: where it came from, then its text.
const passage = (source, text) =>
  `<div class="flow-line is-passage"><span class="flow-source">${escape(source)}</span><span>${escape(text)}</span></div>`;

// The run of examples/49_documents.py. A handbook is saved once as passages, each with the lines it came from.
// A question then reaches the model with one tool; the search returns the two passages that share the most
// words with it, and only those enter the context. The other two are never sent.
const inContext = rowOf("detailUpper"), inMemory = rowOf("detailLower");
const retrieval = {
  title: "Search First, Then Send",
  timeline: true,
  detail: true,
  frameMs: 1800,
  size: [1040, 508],
  parts: [
    ...over.parts,
    { id: "context", label: "Context", box: OVER.upper, kind: "node", as: "context" },
    { id: "memory", label: "Memory", box: OVER.lower, kind: "store", as: "memory" },
    { id: "handbook", label: "Handbook", box: OVER.outside, kind: "node", outside: true },
    { id: "detailContext", label: "Context", box: OVER.detailUpper, kind: "record", as: "context" },
    { id: "detailMemory", label: "Memory", box: OVER.detailLower, kind: "record", as: "memory" },
  ],
  focus: [],
  gates: [],
  lanes: [
    ...over.lanes,
    { id: "search", d: "M74 217V288H402V357", label: "Search", labelAt: [238, 280] },
    { id: "found", d: "M426 357V312H98V217", label: "Passages", labelAt: [262, 330] },
    { id: "ingest", y: 401, from: 152, to: 360, label: "Save passages", labelAt: [256, 391] },
  ],
  things: {
    p1: passage("lines 3-4", "Full-time staff get 20 days of paid leave."),
    p2: passage("line 6", "Part-time staff get leave by their hours."),
    p3: passage("lines 10-11", "Receipts are due within 30 days."),
    p4: passage("lines 15-16", "Staff may work remotely two days a week."),
    // The handbook before it is cut: one long text, where the four passages will stand.
    whole: `<div class="flow-block"><span>handbook.md</span>${"<i></i>".repeat(9)}</div>`,
    // The two passages the search returns, on their way into the context.
    c1: passage("lines 3-4", "Full-time staff get 20 days of paid leave."),
    c2: passage("line 6", "Part-time staff get leave by their hours."),
    user: line("user", "How many days of paid leave do staff get?"),
    call: line("assistant", "Tool call: search the handbook"),
    result: line("tool", "Passages from lines 3-4 and line 6"),
    answer: line("assistant", "20 days a year (lines 3-4)."),
  },
  stages: [
    {
      name: "Save passages",
      frames: [
        { caption: "A handbook is too long to send with every request.", active: ["handbook"],
          whole: { at: [786, OVER.detailLower[1] + 104], show: false },
          p1: inMemory(0, false), p2: inMemory(1, false), p3: inMemory(2, false), p4: inMemory(3, false),
          c1: inMemory(0, false), c2: inMemory(1, false), user: inContext(0, false), call: inContext(1, false),
          result: inContext(2, false), answer: inContext(3, false) },
        { caption: "The application reads it as one long text.",
          active: ["handbook", "ingest", "memory", "detailMemory"], whole: { show: true } },
        { caption: "It cuts the text into passages, one for each paragraph.", active: ["memory", "detailMemory"],
          whole: { show: false }, p1: { show: true, is: "is-new" }, p2: { show: true, is: "is-new" },
          p3: { show: true, is: "is-new" }, p4: { show: true, is: "is-new" } },
        { caption: "Each passage is saved with its source: the lines it came from.",
          active: ["memory", "detailMemory"], p1: { is: "" }, p2: { is: "" }, p3: { is: "" }, p4: { is: "" } },
      ],
    },
    {
      name: "Search",
      frames: [
        { caption: "The user asks a question.", active: ["context", "detailContext"], user: { show: true, is: "is-new" } },
        { caption: "Loop sends Context to the model.",
          active: ["context", "read", "loop", "request", "model", "detailContext", "user"], user: { is: "" } },
        { caption: "The model calls the search tool.",
          active: ["model", "reply", "loop", "remember", "context", "detailContext"], call: { show: true, is: "is-new" } },
        { caption: "Tools searches Memory for the question’s words.",
          active: ["loop", "execute", "tools", "search", "memory", "detailMemory"], call: { is: "" } },
        { caption: "Two passages share the most words with it.", active: ["memory", "detailMemory", "p1", "p2"],
          p3: { is: "is-faint" }, p4: { is: "is-faint" } },
        { caption: "Memory returns them, each with its source.",
          active: ["memory", "found", "tools", "return", "loop", "c1", "c2"], c1: { show: true }, c2: { show: true } },
        { caption: "Loop adds them to Context as the tool result.",
          active: ["loop", "remember", "context", "detailContext", "c1", "c2"], c1: inContext(2), c2: inContext(2) },
        { active: ["context", "detailContext"], c1: { show: false }, c2: { show: false },
          result: { show: true, is: "is-new" } },
      ],
    },
    {
      name: "Answer",
      frames: [
        { caption: "Loop sends the question and the two passages.",
          active: ["context", "read", "loop", "request", "model", "detailContext", "result"], result: { is: "" } },
        { caption: "The model answers and names its source.",
          active: ["model", "reply", "loop", "remember", "context", "detailContext"], answer: { show: true, is: "is-new" } },
        { caption: "The other two passages were never sent.", active: ["memory", "detailMemory"], answer: { is: "" } },
      ],
    },
  ],
};

// The parts and lines the two lessons on saved facts share with the Retrieval figure: a tool writes to Memory.
const memoryParts = [
  ...over.parts,
  { id: "context", label: "Context", box: OVER.upper, kind: "node", as: "context" },
  { id: "memory", label: "Memory", box: OVER.lower, kind: "store", as: "memory" },
  { id: "detailContext", label: "Context", box: OVER.detailUpper, kind: "record", as: "context" },
  { id: "detailMemory", label: "Memory", box: OVER.detailLower, kind: "record", as: "memory" },
];

// Memory in agent/ext/memory.py: the model saves a fact with a tool, and before every request the saved facts
// are listed after the system prompt. A new conversation starts with an empty context and still gets the fact.
const facts = {
  title: "A Fact Outlives Its Conversation",
  timeline: true,
  detail: true,
  frameMs: 1800,
  size: [1040, 508],
  parts: memoryParts,
  focus: [],
  gates: [],
  lanes: [
    ...over.lanes,
    { id: "save", d: "M74 217V288H402V357", label: "Save", labelAt: [238, 280] },
    { id: "list", x: 450, from: 357, to: 217, label: "Facts", labelAt: [472, 292] },
  ],
  things: {
    system: line("system", "You are a helpful assistant."),
    said: line("user", "I prefer short answers."),
    call: line("assistant", "Tool call: remember the preference"),
    result: line("tool", "Saved"),
    fact: passage("fact 1", "The user prefers short answers."),
    // The fact on its way into a request, and as the request lists it.
    copy: passage("fact 1", "The user prefers short answers."),
    listed: line("system", "Saved facts: the user prefers short answers."),
    asked: line("user", "What is a context window?"),
    answer: line("assistant", "The text a model can read at once."),
    // Which conversation Context holds, beside its name.
    first: `<span class="flow-tagline">Conversation 1</span>`,
    second: `<span class="flow-tagline">Conversation 2</span>`,
  },
  stages: [
    {
      name: "Save a fact",
      frames: [
        { caption: "A conversation starts from the system prompt.", active: ["context", "detailContext"],
          first: { at: [958, OVER.detailUpper[1] + 14], show: true },
          second: { at: [958, OVER.detailUpper[1] + 14], show: false },
          system: inContext(0), said: inContext(1, false), call: inContext(2, false), result: inContext(3, false),
          fact: inMemory(0, false), copy: inMemory(0, false), listed: inContext(1, false), asked: inContext(1, false),
          answer: inContext(3, false) },
        { caption: "The user states a preference.", active: ["context", "detailContext"], said: { show: true, is: "is-new" } },
        { caption: "Loop sends Context to the model.",
          active: ["context", "read", "loop", "request", "model", "detailContext"], said: { is: "" } },
        { caption: "The model calls a tool to remember it.",
          active: ["model", "reply", "loop", "remember", "context", "detailContext"], call: { show: true, is: "is-new" } },
        { caption: "Tools saves the fact to Memory.",
          active: ["loop", "execute", "tools", "save", "memory", "detailMemory"], call: { is: "" },
          fact: { show: true, is: "is-new" } },
        { caption: "The result goes back into Context.",
          active: ["tools", "return", "loop", "remember", "context", "detailContext"], fact: { is: "" },
          result: { show: true, is: "is-new" } },
      ],
    },
    {
      name: "New conversation",
      frames: [
        { caption: "A new conversation starts: its Context has none of those messages.",
          active: ["context", "detailContext"], said: { show: false }, call: { show: false },
          result: { show: false, is: "" }, first: { show: false }, second: { show: true } },
        { caption: "Memory still holds the fact.", active: ["memory", "detailMemory", "fact"] },
        { caption: "The user asks a question.", active: ["context", "detailContext"], asked: { show: true, is: "is-new" } },
      ],
    },
    {
      name: "List the fact",
      frames: [
        { caption: "Before the request, Loop reads the saved facts.",
          active: ["memory", "list", "context", "detailMemory", "copy"], asked: { ...inContext(2), is: "" },
          copy: { show: true } },
        { caption: "They are listed after the system prompt.", active: ["context", "detailContext", "copy"],
          copy: inContext(1) },
        { active: ["context", "detailContext"], copy: { show: false }, listed: { show: true, is: "is-new" } },
        { caption: "Loop sends Context to the model.",
          active: ["context", "read", "loop", "request", "model", "detailContext", "listed"], listed: { is: "" } },
        { caption: "The model answers briefly.",
          active: ["model", "reply", "loop", "remember", "context", "detailContext"], answer: { show: true, is: "is-new" } },
        { caption: "The fact reached a conversation that never mentioned it.", active: ["memory", "detailMemory"],
          answer: { is: "" } },
      ],
    },
  ],
};

// Skills in agent/ext/skills.py, as examples/17_skills.py uses them. A skill is a folder with a file of
// instructions. The context lists every skill by its name and one line; the model asks for a skill's full text
// with a tool when a task needs it, and the skills it never asks for stay on disk.
const SKILLS = { upper: [552, 40, 468, 254], lower: [552, 326, 468, 166] };
const rowIn = ([, y]) => (row, show = true) => ({ at: [786, y + 50 + row * 36], show });
const inPrompt = rowIn(SKILLS.upper), onDisk = rowIn(SKILLS.lower);
const skill = (name, does, lines) => `<div class="flow-line is-passage"><span class="flow-source">${name}</span>
  <span>${does}</span><span class="flow-tag"><i class="when-live">${lines} lines</i></span></div>`;
const skills = {
  title: "A Skill Is Read When a Task Needs It",
  timeline: true,
  detail: true,
  frameMs: 1800,
  size: [1040, 508],
  parts: [
    ...over.parts,
    { id: "context", label: "Context", box: OVER.upper, kind: "node", as: "context" },
    { id: "files", label: "File System", box: OVER.lower, kind: "node", outside: true },
    { id: "detailContext", label: "Context", box: SKILLS.upper, kind: "record", as: "context" },
    { id: "detailFiles", label: "Skills in File System", box: SKILLS.lower, kind: "record" },
  ],
  focus: [],
  gates: [],
  lanes: [
    ...over.lanes.filter((lane) => !lane.plain),
    { d: "M492 153L552 40M492 217L552 294", plain: true },
    { d: "M492 357L552 326M492 445L552 492", plain: true },
    { id: "list", x: 450, from: 357, to: 217, label: "Names", labelAt: [476, 292] },
    { id: "open", d: "M74 217V288H402V357", label: "Read", labelAt: [238, 280] },
    { id: "text", d: "M426 357V312H98V217", label: "Instructions", labelAt: [262, 330] },
  ],
  things: {
    calendar: skill("calendar", "Manage calendar events.", 60),
    expenses: skill("expenses", "File an expense report.", 45),
    travel: skill("travel", "Book and change trips.", 80),
    // What leaves the disk: first the three names, later the text of one skill.
    names: `<div class="flow-line is-passage"><span class="flow-source">3 skills</span><span>calendar · expenses · travel</span></div>`,
    body: skill("calendar", "Search first, then cancel the event.", 60),
    system: line("system", "You are a helpful assistant."),
    listed: line("system", "Skills: calendar · expenses · travel"),
    asked: line("user", "Cancel Thursday’s design review."),
    call: line("assistant", "Tool call: read the calendar skill"),
    loaded: line("tool", "calendar: search first, then cancel…"),
    use: line("assistant", "Tool call: search the calendar"),
  },
  stages: [
    {
      name: "List skills",
      frames: [
        { caption: "Three skills are on disk, each a file of instructions.", active: ["files", "detailFiles"],
          calendar: onDisk(0), expenses: onDisk(1), travel: onDisk(2), names: onDisk(1, false), body: onDisk(0, false),
          system: inPrompt(0), listed: inPrompt(1, false), asked: inPrompt(2, false), call: inPrompt(3, false),
          loaded: inPrompt(4, false), use: inPrompt(5, false) },
        { caption: "Loop reads only each skill’s name and what it is for.",
          active: ["files", "list", "context", "detailFiles", "names"], names: { show: true } },
        { caption: "Context lists them after the system prompt.", active: ["context", "detailContext", "names"],
          names: inPrompt(1) },
        { active: ["context", "detailContext"], names: { show: false }, listed: { show: true, is: "is-new" } },
      ],
    },
    {
      name: "Read a skill",
      frames: [
        { caption: "The user asks for something a skill covers.", active: ["context", "detailContext"],
          listed: { is: "" }, asked: { show: true, is: "is-new" } },
        { caption: "Loop sends Context to the model.",
          active: ["context", "read", "loop", "request", "model", "detailContext", "listed"], asked: { is: "" } },
        { caption: "The model asks to read the calendar skill.",
          active: ["model", "reply", "loop", "remember", "context", "detailContext"], call: { show: true, is: "is-new" } },
        { caption: "Tools opens that skill’s file.",
          active: ["loop", "execute", "tools", "open", "files", "detailFiles", "calendar"], call: { is: "" } },
        { caption: "Its full instructions come back.", active: ["files", "text", "tools", "return", "loop", "body"],
          body: { show: true } },
        { caption: "Only now do they enter Context.", active: ["loop", "remember", "context", "detailContext", "body"],
          body: inPrompt(4) },
        { active: ["context", "detailContext"], body: { show: false }, loaded: { show: true, is: "is-new" } },
      ],
    },
    {
      name: "Follow it",
      frames: [
        { caption: "Loop sends Context, now with the instructions.",
          active: ["context", "read", "loop", "request", "model", "detailContext", "loaded"], loaded: { is: "" } },
        { caption: "The model follows them: it searches before it cancels.",
          active: ["model", "reply", "loop", "remember", "context", "detailContext"], use: { show: true, is: "is-new" } },
        { caption: "The other two skills were never read.", active: ["files", "detailFiles", "expenses", "travel"],
          use: { is: "" } },
      ],
    },
  ],
};

const FLOWS = { hooks, safety, mcp, capabilities, output, sessions, branches, compaction, retrieval,
  memory: facts, skills };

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
const partLabel = (label, kind, as) => kind === "pane"
  ? `<h3>${escape(label)}</h3>`
  : kind === "store" ? `<svg class="flow-store-shape" viewBox="0 0 148 70" preserveAspectRatio="none" aria-hidden="true">
      <path d="M1 12C1 -2 147 -2 147 12V58C147 72 1 72 1 58Z M1 12C1 26 147 26 147 12"/>
    </svg><span class="flow-store-label">${partName(label, as)}</span>`
  : partName(label, as);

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
  return `<section class="walkthrough flow${scene.timeline ? " has-data-flow" : ""}${scene.detail ? " has-detail" : ""}" data-flow="${id}"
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
        holds = [], body, as, family }) =>
        `<div class="flow-part${top ? " is-top" : ""}${side ? " is-side" : ""}${frame ? " is-frame" : ""}${
          bare ? " is-bare" : ""}${kind ? ` is-${kind}` : ""}${outside ? " is-outside" : ""}${
          familyOf({ as, family }) ? ` c-${familyOf({ as, family })}` : ""}" data-part="${part}"
          ${kind === "divider" ? 'role="separator" aria-orientation="vertical"' : ""}
          style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">${body ?? partLabel(label, kind, as)}${
          // The tools a part holds from the start, one to a row under its name.
          chips.map((name, row) => `<span class="flow-held" style="top:${ROW[row] - y}px">${tool(name)}</span>`).join("")}${
          // Anything else a part holds from the start, at the height of the line it leaves on.
          holds.map(([at, body]) => `<span class="flow-held" style="top:${at - y}px">${body}</span>`).join("")}${
          ports ? named([x, y, w]) : ""}</div>`).join("")}
      ${scene.parts.filter(part => part.kind === "record").map(({ id: part, box: [x, y, w, h] }) =>
        `<div class="flow-record-rules" data-rules-for="${part}" aria-hidden="true"
          style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"></div>`).join("")}
      ${[].concat(scene.focus).map(({ id: part = "", label, box: [x, y, w, h], labelAt, ports, as, family }) =>
        `<div class="flow-part is-focus${familyOf({ as, family }) ? ` c-${familyOf({ as, family })}` : ""}" data-part="${
          part}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><span
          style="top:${labelAt - y}px">${partName(label, as)}</span>${ports ? named([x, y, w]) : ""}</div>`).join("")}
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
