import { call, plural, recorder } from "./film-kit.mjs";

const LOADING_CODE = [
  "for server in servers:  # each in a thread",
  "    if server.lazy_start and cache.get(server):",
  "        server.wait_with(cache.get(server))",
  "    else: server.start()",
  "def call(self, tool, arguments, cached=None):",
  "    if self.waiting: self._wake()  # start it",
  "    if cached and self._shown(tool) != cached:",
  "        raise McpToolError  # the call is not sent",
  '    return self._answered("tools/call", ...)',
];

// examples/74_mcp_loading.py, second run: the app sets lazy_start on archive, whose tool list the first run saved, so
// archive waits, and the call starts it. With no saved list, the run is the example's first: all three start, and
// archive's list is saved for the next run. Which tools each request offers is Tool Search's subject: no note says it.
export const LOADING = {
  servers: ["text", "catalog", "archive"],
  question: "What was in archived receipt 41?",
  query: "archived receipt",
  reply: "Receipt 41: hotel night, 212.40 EUR",
  answer: "Receipt 41 was a hotel night, 212.40 EUR.",
  waiting: [true, true, false],
};

const EACH = "Each in a thread of its own: startup takes as long as the slowest server.";
// What an earlier run saves of archive. It lies in a file of its own (agent/mcp/cache.py), so its chip says "saved"
// and leaves the Session's name out.
const LIST = "archive’s tool list · 2 tools";

function loadingFilm({ saved = "there" } = {}) {
  const there = saved === "there";
  let requests = 0;
  const running = [];
  const servers = [];
  const f = recorder(() => ({
    value: `${running.length} of 3 running`,
    label: "MCP servers started",
    detail: plural(requests, "model request"),
  }));
  f.bars.servers = servers;
  const show = () => servers.splice(0, servers.length, ...LOADING.servers
    .filter((name) => running.includes(name) || name === "archive" && there)
    .map((name) => f.segment("tool", running.includes(name) ? name : `${name} · waiting`, 1,
      { pending: !running.includes(name) })));
  const start = (...names) => {
    running.push(...names);
    show();
  };
  const ask = (note) => {
    requests += 1;
    f.event("loop", `request #${requests}`, note);
  };

  f.phase("Start", there
    ? "The text and catalog servers start at startup. archive waits, because an earlier run saved its tool list."
    : "All three servers start at startup: no earlier run has saved a tool list for archive.");
  if (there) {
    f.event("session", LIST,
      "An earlier run saved it, with archive’s command, arguments and environment as they are now.",
      { tag: "saved", line: 1 });
    show();
    f.event("runtime", "archive.wait_with(entry) · no process",
      "Its two tools come from the saved list, so archive need not start for a search to find them.", { line: 2 });
    start("text", "catalog");
    f.event("runtime", "start text, catalog · in parallel", EACH, { line: 3 });
  } else {
    f.event("session", "no tool list for archive yet",
      "Nothing says yet which tools archive has, so it starts with the others.", { tag: "saved", line: 1 });
    start("text", "catalog", "archive");
    f.event("runtime", "start text, catalog, archive · in parallel", EACH, { line: 3 });
    f.event("session", LIST,
      "Only a server with lazy_start has its list saved, so the next run can wait to start it.",
      { tag: "saved", line: 3 });
  }

  f.phase("Search", there
    ? "The search reads archive’s saved list. Finding a tool starts nothing."
    : "The search reads the list that archive gave as it started.");
  f.event("you", LOADING.question, there ? "Only the archive server can answer, and it is not running yet."
    : "Only the archive server can answer, and it is running.", { size: "+1 msg", seen: true });
  ask("The system prompt names an archive group, none of its tools, as in Tool Search.");
  f.event("model", `tool_calls · find_tools("${LOADING.query}")`, "There is an archive group, so the model searches.");
  f.event("tool", "→ archive’s find_receipt, with its definition", there
    ? "Found in the saved list. archive is still not running."
    : "Found in the list archive gave as it started.", call("find_tools"));

  f.phase("The first call", there
    ? "The call starts archive. It goes on only if the live tool matches the saved one."
    : "archive already runs, so the call goes straight to it.");
  ask("It carries the definition that the search found.");
  f.event("model", "tool_calls · call_tool(find_receipt, number 41)", "The model calls the found tool through call_tool.");
  if (there) {
    start("archive");
    f.event("runtime", "archive starts · lists its tools",
      "The call starts it, once, however many calls need it at the same time.", { line: 5 });
    f.event("runtime", "find_receipt: the live tool matches the saved one", "Name, title, description, parameters "
      + "and annotations are compared. Had they differed, the call would be refused.", { line: 6 });
  }
  f.event("tool", `→ ${LOADING.reply}`, "find_receipt’s result, from the archive server’s own process.",
    { ...call("find_receipt"), line: 8 });
  ask("It carries the receipt.");
  f.event("model", LOADING.answer, "The answer restates that result.", { size: "+1 msg", seen: true });
  return { id: "mcp-loading", code: LOADING_CODE, phases: f.phases };
}

export const film = {
  title: "With a Saved List, and Without One",
  source: "agent/mcp/__init__.py",
  bars: [
    { key: "servers", label: "servers · running or waiting", capacity: 3, unit: "server" },
  ],
  controls: [
    {
      key: "saved",
      label: "archive’s saved list",
      options: [
        { value: "there", label: "there" },
        { value: "none", label: "none yet" },
      ],
    },
  ],
  defaults: { saved: "there" },
  build: loadingFilm,
};
