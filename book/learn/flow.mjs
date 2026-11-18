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
  title: "Three places a hook runs",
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
      does: "adds a saved fact",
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
      does: "refuses a write to config.env",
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
      does: "masks a secret in the result",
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
  title: "Approval, then the sandbox",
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
      does: "a person lets a command start, or not",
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
      does: "limits what a started command reaches",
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
  title: "A server’s tools, through the MCP client",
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
      does: "the server’s tools join the registry",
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
      does: "a call goes through the client",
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
      does: "a new tool arrives with the next list",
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
  title: "One check before every call",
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
      name: "The application decides",
      does: "who the run is for and what they may do",
      frames: [
        { rule: hidden(85, 48), read: hidden(75, 180), text: hidden(855, 256), bad: { ...hidden(75, 180), is: "" },
          good: hidden(75, 180) },
        { rule: { at: [220, 48], show: true } },
        { rule: { at: [360, 62] } },
      ],
    },
    {
      name: "Text the agent reads",
      does: "a page cannot add to the permissions",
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
      name: "A permitted call",
      does: "a call inside the permissions passes",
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
      does: "the provider lets the model pick only tokens that fit the schema",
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
      name: "The answer as a tool call",
      does: "the runtime checks the call and returns an error if it is wrong",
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

// Where a conversation lives, as two columns that play together. Each column is a running program drawn as a
// window, with the disk under it. The left program keeps the conversation in memory only; the right one also
// writes each message to a file. When the programs stop, both windows empty and only the file is left. Started
// again, the right program reads the file back and goes on; the left one has nothing to go on from.
const COLUMN = [215, 645];
const SPOT = { window: [94, 124, 154, 184], file: [304, 326, 348, 370], status: 51 };
const line = (role, text, sign = "") => `<div class="flow-line">${chip(role)}<span>${escape(text)}</span>${sign}</div>`;
const status = `<span class="flow-status"><b>running</b><i>stopped</i></span>`;
// The place of row `row` of a column's window or file.
const seat = (column, where, row, show = true) => ({ at: [COLUMN[column], SPOT[where][row]], show });
const sessions = {
  title: "Where a conversation lives",
  size: [860, 408],
  parts: [
    { id: "name1", label: "In memory", box: [20, 0, 390, 28], bare: true },
    { id: "name2", label: "In storage", box: [450, 0, 390, 28], bare: true },
    { id: "program1", label: "Program", box: [20, 34, 390, 174], kind: "window" },
    { id: "program2", label: "Program", box: [450, 34, 390, 174], kind: "window" },
    { id: "disk1", label: "On disk", box: [20, 226, 390, 170], kind: "disk", holds: [[322, `<span class="flow-none">empty</span>`]] },
    { id: "disk2", label: "On disk", box: [450, 226, 390, 170], kind: "disk" },
    { id: "file", label: "chat.db", box: [458, 258, 374, 130], kind: "file" },
  ],
  focus: [],
  gates: [],
  lanes: [],
  things: {
    on1: status,
    on2: status,
    // Yesterday's exchange in each program, and the copy the right one writes to its file.
    said1: line("user", "draft the report"),
    did1: line("assistant", "draft v1"),
    said2: line("user", "draft the report"),
    did2: line("assistant", "draft v1"),
    kept1: line("user", "draft the report"),
    kept2: line("assistant", "draft v1"),
    // Today's follow-up in each program, the two replies it gets, and what the right program adds to its file.
    more1: line("user", "make it shorter"),
    back1: line("assistant", "make what shorter?", MARK.stop),
    more2: line("user", "make it shorter"),
    back2: line("assistant", "v2, shorter", MARK.done),
    kept3: line("user", "make it shorter"),
    kept4: line("assistant", "v2, shorter"),
  },
  stages: [
    {
      name: "A conversation",
      does: "the assistant drafts a report",
      frames: [
        { on1: { at: [364, SPOT.status], show: true, is: "" }, on2: { at: [794, SPOT.status], show: true, is: "" },
          said1: seat(0, "window", 0, false), did1: seat(0, "window", 1, false), said2: seat(1, "window", 0, false),
          did2: seat(1, "window", 1, false), kept1: seat(1, "window", 0, false), kept2: seat(1, "window", 1, false),
          more1: seat(0, "window", 0, false), back1: { ...seat(0, "window", 1, false), is: "" },
          more2: seat(1, "window", 2, false), back2: { ...seat(1, "window", 3, false), is: "" },
          kept3: seat(1, "window", 2, false), kept4: seat(1, "window", 3, false) },
        { said1: { show: true }, said2: { show: true } },
        { kept1: seat(1, "file", 0) },
        { did1: { show: true }, did2: { show: true } },
        { kept2: seat(1, "file", 1) },
      ],
    },
    {
      name: "The program stops",
      does: "what was only in memory is gone",
      frames: [
        { on1: { is: "" }, on2: { is: "" }, said1: seat(0, "window", 0), did1: seat(0, "window", 1),
          said2: seat(1, "window", 0), did2: seat(1, "window", 1), kept1: seat(1, "file", 0), kept2: seat(1, "file", 1),
          more1: seat(0, "window", 0, false), back1: { ...seat(0, "window", 1, false), is: "" },
          more2: seat(1, "window", 2, false), back2: { ...seat(1, "window", 3, false), is: "" },
          kept3: seat(1, "window", 2, false), kept4: seat(1, "window", 3, false) },
        // A stopped program holds nothing. What the right one wrote to its file is still on the disk.
        { off: ["program1", "program2"], on1: { is: "is-down" }, on2: { is: "is-down" }, said1: { show: false },
          did1: { show: false }, said2: { show: false }, did2: { show: false } },
      ],
    },
    {
      name: "The program starts again",
      does: "only the stored conversation continues",
      off: ["program1", "program2"],
      frames: [
        { on1: { is: "is-down" }, on2: { is: "is-down" }, said1: seat(0, "window", 0, false), did1: seat(0, "window", 1, false),
          said2: seat(1, "file", 0, false), did2: seat(1, "file", 1, false), kept1: seat(1, "file", 0), kept2: seat(1, "file", 1),
          more1: seat(0, "window", 0, false), back1: { ...seat(0, "window", 1, false), is: "" },
          more2: seat(1, "window", 2, false), back2: { ...seat(1, "window", 3, false), is: "" },
          kept3: seat(1, "window", 2, false), kept4: seat(1, "window", 3, false) },
        { off: [], on1: { is: "" }, on2: { is: "" } },
        // The right program reads its file: yesterday's messages are in its window again.
        { said2: seat(1, "window", 0), did2: seat(1, "window", 1) },
        { more1: { show: true }, more2: { show: true } },
        { back1: { show: true }, back2: { show: true } },
        { back1: { is: "is-stopped" }, back2: { is: "is-landed" }, kept3: seat(1, "file", 2), kept4: seat(1, "file", 3) },
      ],
    },
  ],
};

// What a session records and what a tool did are two things. A tool call changes a file, and then the call and its
// result are stored as one batch. When the process ends, both remain; a new process reads the record, sends it to
// the model and gets the answer. The tool is not visited again, so the file is changed once.
const RECORD = { x: 120, task: 148, batch: 198, answer: 248 };
const GAP = { session: 280, parts: 529 };
const resume = {
  title: "What survives a crash",
  size: [960, 372],
  parts: [
    { id: "process", label: "Process", box: [322, 14, 446, 344], frame: true },
    { id: "loop", label: "Loop", box: [340, 60, 110, 280], ports: true, top: true },
    { id: "model", label: "Model client", box: [608, 60, 140, 112], top: true },
    { id: "tools", label: "Tools", box: [608, 228, 140, 112], top: true, ports: true },
    { id: "file", label: "orders.txt", box: [820, 228, 120, 112], top: true, outside: true },
  ],
  focus: [{ id: "session", label: "Session", box: [20, 50, 200, 300], labelAt: 72, ports: true }],
  gates: [],
  lanes: [
    { label: "read", y: 110, from: 220, to: 340, of: "loop" },
    { label: "add", y: 290, from: 340, to: 220, of: "loop" },
    { label: "request", y: 110, from: 450, to: 608, of: "loop" },
    { label: "response", y: 150, from: 608, to: 450, of: "loop" },
    { label: "tool call", y: 270, from: 450, to: 608, of: "loop" },
    { label: "result", y: 310, from: 608, to: 450, of: "loop" },
    { label: "write", y: 290, from: 748, to: 820, of: "tools" },
  ],
  things: {
    task: messages(said("user", "add order #41")),
    // The call as the model writes it, the line the tool adds to the file, and the tool's result.
    call: messages(said("assistant", "append #41")),
    line: `<span class="flow-pill is-file">order #41</span>`,
    done: messages(said("tool", "appended")),
    // The call and its result, stored together.
    batch: messages(said("assistant", "append #41"), said("tool", "appended")),
    // What a new process sends, read from the session, and the answer to it.
    asked: messages(said("user", "add order #41"), said("assistant", "append #41"), said("tool", "appended")),
    answer: messages(said("assistant", "added #41")),
  },
  stages: [
    {
      name: "The effect and the record",
      does: "a tool changes a file; the session stores the call and its result",
      frames: [
        { task: { at: [RECORD.x, RECORD.task], show: true }, call: hidden(678, 150), line: hidden(678, 290),
          done: hidden(678, 310), batch: hidden(395, 290), asked: hidden(RECORD.x, 110), answer: hidden(678, 150) },
        { call: { at: [GAP.parts, 150], show: true } },
        { call: { at: [GAP.parts, 270] } },
        { call: hidden(678, 270), line: { at: [880, 300], show: true } },
        { done: { at: [GAP.parts, 310], show: true } },
        { done: hidden(395, 310) },
        { batch: { at: [GAP.session, 290], show: true } },
        { batch: { at: [RECORD.x, RECORD.batch] } },
      ],
    },
    {
      name: "Resume",
      does: "a new process reads the record and does not run the call again",
      frames: [
        { task: { at: [RECORD.x, RECORD.task], show: true }, call: hidden(678, 150), line: { at: [880, 300], show: true },
          done: hidden(678, 310), batch: { at: [RECORD.x, RECORD.batch], show: true }, asked: hidden(RECORD.x, 110),
          answer: hidden(678, 150) },
        // The process ends. The session and the file are outside it.
        { off: ["process", "loop", "model", "tools"] },
        { off: [] },
        { asked: { at: [GAP.session, 110], show: true } },
        { asked: { at: [GAP.parts, 110] } },
        { asked: hidden(678, 110) },
        { answer: { at: [GAP.parts, 150], show: true } },
        { answer: hidden(395, 150) },
        { answer: { at: [GAP.session, 290], show: true } },
        { answer: { at: [RECORD.x, RECORD.answer] } },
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
  title: "One conversation, two sessions",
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
      does: "a new session starts at an earlier point; the original stays as it was",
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
      does: "a session’s pointer moves back, and nothing is deleted",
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
  title: "A conversation outgrows its window",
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
      name: "The request grows",
      does: "every turn stays in the request",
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
      name: "Left alone",
      does: "the request outgrows the window",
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
      name: "Compacted",
      does: "older turns become a summary",
      frames: [
        reached("is-reached"),
        { sent: { is: "is-reached is-old" } },
        { sent: { is: "", set: { ...none("u1", "c1", "q3", "r1"), ...wide("sum") } } },
        { stored: { set: wide("r2") }, sent: { set: wide("r2") } },
      ],
    },
  ],
};

const FLOWS = { hooks, safety, mcp, capabilities, output, sessions, resume, branches, compaction };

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
export function flowState(id, stage, to) {
  const scene = FLOWS[id];
  const state = { gate: "", off: [], hide: [], things: Object.fromEntries(Object.keys(scene.things).map((key) =>
    [key, { at: [0, 0], show: false, is: "", set: {} }])) };
  scene.stages.forEach((part, s) => {
    part.frames.forEach((frame, f) => {
      if (s > stage || (s === stage && f > to)) return;
      state.gate = frame.gate || "";
      // A stage starts with the parts it does without faded; a frame may fade others, or bring them back.
      if (f === 0) [state.off, state.hide] = [part.off || [], part.hide || []];
      if (frame.off) state.off = frame.off;
      if (frame.hide) state.hide = frame.hide;
      // A frame replaces a thing's place and look, and adds to the sizes set on it.
      for (const [key, change] of Object.entries(frame)) {
        if (["gate", "off", "hide"].includes(key)) continue;
        Object.assign(state.things[key], change, { set: { ...state.things[key].set, ...change.set } });
      }
    });
  });
  return state;
}

export const flowStages = (id) =>
  FLOWS[id].stages.map(({ name, does, gate, off = [], hide = [], frames }) =>
    ({ name, does, gate, off, hide, frames: frames.length }));

const saved = {};

export function flowMarkup(id) {
  const scene = FLOWS[id];
  const [width, height] = scene.size;
  const at = saved[id] || 0;
  const lanes = lanesOf(scene);
  // A lane that belongs to one part says so with `of`, so a stage that does without the part can fade both.
  // A lane with `x` runs down or up instead of across, and a `plain` one has no arrowhead.
  const lines = lanes.map(({ x, y, from, to, of, plain }) =>
    `<path d="${x === undefined ? `M${from} ${y}H${to}` : `M${x} ${from}V${to}`}"${
      plain ? "" : ` marker-end="url(#flow-head-${id})"`}${of ? ` data-of="${of}"` : ""}/>`).join("");
  // A part names the lines that leave or reach its right edge there, so a passing thing never covers a name.
  const named = ([x, y, w]) => lanes.filter((lane) => lane.label && [lane.from, lane.to].includes(x + w))
    .map(({ label, y: at }) => `<span class="flow-lane" style="top:${at - y}px">${escape(label)}</span>`).join("");
  return `<section class="walkthrough flow" aria-label="${escape(scene.title)}" tabindex="-1">
    <header class="tw-head"><h2>${escape(scene.title)}</h2><span>Scripted run</span></header>
    <nav class="tw-stages flow-places" style="--tw-count:${scene.stages.length}" aria-label="Stages">${
      // A tab is a place: the number on its gate in the figure, the place's name, and what is done there.
      scene.stages.map((stage, index) => {
        const gate = scene.gates.find((item) => item.id === own(stage)[0]);
        return `<button type="button" data-tw-stage="${index}" aria-current="${index === at ? "step" : "false"}">
          <b class="flow-n">${gate?.n || index + 1}</b><strong>${escape(stage.name)}</strong><small>${
          escape(stage.does)}</small></button>`;
      }).join("")}</nav>
    <div class="flow-viewport"><div class="flow-stage" style="width:${width}px;height:${height}px">
      ${scene.parts.map(({ id: part, label, box: [x, y, w, h], ports, top, side, frame, bare, kind, outside, chips = [],
        holds = [] }) =>
        `<div class="flow-part${top ? " is-top" : ""}${side ? " is-side" : ""}${frame ? " is-frame" : ""}${
          bare ? " is-bare" : ""}${kind ? ` is-${kind}` : ""}${outside ? " is-outside" : ""}" data-part="${part}"
          style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">${escape(label)}${
          // The tools a part holds from the start, one to a row under its name.
          chips.map((name, row) => `<span class="flow-held" style="top:${ROW[row] - y}px">${tool(name)}</span>`).join("")}${
          // Anything else a part holds from the start, at the height of the line it leaves on.
          holds.map(([at, body]) => `<span class="flow-held" style="top:${at - y}px">${body}</span>`).join("")}${
          ports ? named([x, y, w]) : ""}</div>`).join("")}
      ${[].concat(scene.focus).map(({ id: part = "", label, box: [x, y, w, h], labelAt, ports }) =>
        `<div class="flow-part is-focus" data-part="${part}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><span
          style="top:${labelAt - y}px">${escape(label)}</span>${ports ? named([x, y, w]) : ""}</div>`).join("")}
      <svg class="flow-lines" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
        <defs><marker id="flow-head-${id}" viewBox="0 0 10 10" markerWidth="8" markerHeight="8" refX="9.5" refY="5"
          orient="auto" markerUnits="userSpaceOnUse"><path d="M0 1L10 5L0 9Z"/></marker></defs>
        ${lines}</svg>
      ${scene.gates.map(({ id: gate, n, at: [x, y], of }) =>
        `<span class="flow-gate flow-n" data-gate="${gate}"${of ? ` data-of="${of}"` : ""} style="left:${x}px;top:${y}px">${
          n}</span>`).join("")}
      ${Object.entries(scene.things).map(([key, body]) => `<div class="flow-thing" data-thing="${key}">${body}</div>`).join("")}
    </div></div>
    <footer class="tw-controls"><button type="button" class="button" data-tw="back">Previous</button>
      <button type="button" class="button" data-tw="play">Play</button><span data-tw-count></span>
      <button type="button" class="button primary" data-tw="next">Next ${arrow}</button></footer>
  </section>`;
}

const STEP = 900; // milliseconds a frame is held before the next one starts

export function mountFlow(root, id) {
  const el = root.querySelector(".flow");
  if (!el) return;
  const stages = flowStages(id);
  const last = stages.length - 1;
  let stage = saved[id] || 0, frame = 0, timer = 0, through = false;

  // A column a little narrower than the stage shrinks it; a much narrower one scrolls it sideways instead.
  function fit() {
    const room = el.querySelector(".flow-viewport").clientWidth - 40;
    el.querySelector(".flow-stage").style.zoom = Math.max(0.8, Math.min(1, room / FLOWS[id].size[0]));
  }

  // `moving` lets the things travel to their new places; without it they are set there at once.
  function paint(moving) {
    const state = flowState(id, stage, frame);
    el.querySelector(".flow-stage").classList.toggle("is-moving", moving);
    for (const [key, { at: [x, y], show, is, set }] of Object.entries(state.things)) {
      const thing = el.querySelector(`[data-thing="${key}"]`);
      thing.style.setProperty("--x", `${x}px`);
      thing.style.setProperty("--y", `${y}px`);
      for (const [name, value] of Object.entries(set)) thing.style.setProperty(`--${name}`, value);
      thing.className = `flow-thing ${is}${show ? " is-shown" : ""}`;
    }
    el.querySelectorAll("[data-part], [data-of]").forEach((node) => {
      node.classList.toggle("is-off", state.off.includes(node.dataset.part || node.dataset.of));
      node.classList.toggle("is-gone", state.hide.includes(node.dataset.part || node.dataset.of));
    });
    el.querySelectorAll("[data-gate]").forEach((gate) => {
      gate.classList.toggle("is-own", [].concat(stages[stage].gate).includes(gate.dataset.gate));
      gate.classList.toggle("is-active", gate.dataset.gate === state.gate);
    });
    el.querySelectorAll("[data-tw-stage]").forEach((button, index) => {
      button.setAttribute("aria-current", index === stage ? "step" : "false");
    });
    el.querySelector('[data-tw="back"]').disabled = stage === 0;
    el.querySelector("[data-tw-count]").textContent = `${stage + 1} / ${last + 1}`;
    el.querySelector('[data-tw="next"]').innerHTML = stage === last ? `Start again ${arrow}` : `Next ${arrow}`;
    el.querySelector('[data-tw="play"]').textContent = through ? "Pause" : stage === last ? "Replay" : "Play";
  }

  function stop() { clearTimeout(timer); through = false; }
  // A stage always plays itself to its end; `through` carries on into the stages after it.
  function tick() {
    if (!el.isConnected) return stop();
    if (frame < stages[stage].frames - 1) frame += 1;
    else if (through && stage < last) { stage += 1; frame = 0; }
    else { stop(); paint(true); return; }
    saved[id] = stage;
    paint(true);
    timer = setTimeout(tick, STEP);
  }
  function enter(to, keepGoing = false) {
    clearTimeout(timer);
    stage = to; frame = 0; through = keepGoing;
    saved[id] = stage;
    fit();
    paint(false);
    timer = setTimeout(tick, 450);
  }
  el.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || !el.contains(button)) return;
    if (button.dataset.tw === "play") return through ? (stop(), paint(false)) : enter(stage === last ? 0 : stage, true);
    if (button.hasAttribute("data-tw-stage")) enter(Number(button.dataset.twStage));
    else if (button.dataset.tw === "next") enter(stage === last ? 0 : stage + 1);
    else if (button.dataset.tw === "back") enter(Math.max(0, stage - 1));
  });
  el.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    enter(Math.max(0, Math.min(last, stage + (event.key === "ArrowRight" ? 1 : -1))));
  });
  // The page opens on the stage as it starts, and plays when the reader asks.
  fit();
  paint(false);
  return stop;
}
