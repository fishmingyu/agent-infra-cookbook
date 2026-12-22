import { call, plural, recorder } from "./film-kit.mjs";

const LOADING_CODE = [
  "for server in servers:  # each in a thread",
  "    if server.lazy_start and cache.get(server):",
  "        server.wait_with(cache.get(server))",
  "    else:",
  "        server.start()",
  "loaded, searched = servers.split()",
  "def call(self, tool, arguments):",
  "    if self.waiting:",
  "        self._wake()  # start it, then compare",
];

// examples/74_mcp_loading.py, second run: expenses sets always_load, catalog's hundred tools wait for a search, and
// archive sets lazy_start with its list in the cache file. With the cache empty, the run is the example's first: all
// three start, and archive's list is kept for the next run.
export const LOADING = {
  servers: ["expenses", "catalog", "archive"],
  offered: ["find_tools", "mcp__expenses__word_count", "mcp__expenses__shout", "call_tool"],
  question: "What was archived receipt 41?",
  query: "archived receipt",
  reply: "Receipt 41: hotel night, 212.40 EUR",
  answer: "Receipt 41 was a hotel night, 212.40 EUR.",
  waiting: [true, true, false],
};

function loadingFilm({ cache = "kept" } = {}) {
  const kept = cache === "kept";
  let requests = 0;
  const running = [];
  const servers = [];
  const offered = [];
  const f = recorder(() => ({
    value: `${running.length} of 3 running`,
    label: "MCP servers started",
    detail: `${plural(requests, "request")} · ${plural(offered.length, "tool")} offered`,
  }));
  f.bars.servers = servers;
  f.bars.offered = offered;
  const show = () => servers.splice(0, servers.length, ...LOADING.servers
    .filter((name) => running.includes(name) || name === "archive" && kept)
    .map((name) => f.segment("tool", running.includes(name) ? name : `${name} · cached list`, 1,
      { pending: !running.includes(name) })));
  const start = (...names) => {
    running.push(...names);
    show();
  };
  const ask = (note) => {
    requests += 1;
    f.event("loop", `request #${requests} · the same ${plural(offered.length, "tool")}`, note);
  };

  f.phase("Start", kept
    ? "expenses and catalog start eagerly, together. archive starts lazily: it offers its cached list."
    : "All three start eagerly, together: the cache holds no list for archive yet.");
  if (kept) {
    f.event("session", "cache · archive: 2 tools, fingerprint matches", "An earlier run kept the list. The fingerprint is the server’s command, arguments and environment.", { line: 1 });
    show();
    f.event("runtime", "archive.wait_with(entry) · no process", "archive offers its two tools from the cache. Nothing is started for it.", { line: 2 });
    start("expenses", "catalog");
    f.event("runtime", "start expenses, catalog · in parallel", "Each in a thread of its own: startup takes as long as the slowest server.", { line: 4 });
  } else {
    f.event("session", "cache · no entry for archive", "Nothing to offer in its place, so archive starts with the others.", { line: 1 });
    start("expenses", "catalog", "archive");
    f.event("runtime", "start expenses, catalog, archive · in parallel", "Each in a thread of its own: startup takes as long as the slowest server.", { line: 4 });
    f.event("session", "cache · put(archive) · its 2 tools", "Only a server with lazy_start has its list kept, for the next run to start without it.", { line: 4 });
  }

  f.phase("Split", "expenses’ tools load eagerly, in every request. catalog’s and archive’s load lazily: a search finds them.");
  offered.push(...LOADING.offered.map((name) => f.segment(name.includes("__") ? "tool" : "loop", name.replace("mcp__expenses__", ""), 1)));
  f.event("runtime", "split() · eager: expenses · lazy: the rest", "Decided once, at startup: a tool list that changes mid-conversation restarts the provider’s cache.", { line: 5 });

  f.phase("Search", kept
    ? "A search reads archive’s cached list. Finding a tool starts nothing."
    : "A search reads archive’s list, which the running server gave.");
  f.event("you", LOADING.question, "No receipt tool is in the request: catalog’s and archive’s tools wait for a search.", {
    size: "+1 msg",
    seen: true,
  });
  ask(kept ? "archive still waits. Its definitions are not sent, only its group’s name." : "Four tools, though three servers run: the rest are only group names.");
  f.event("model", `tool_calls · find_tools("${LOADING.query}")`, "There is an archive group, so the model searches.");
  f.event("tool", "→ archive’s find_receipt, with its definition", kept ? "Found in the cached list. archive is still not running." : "Found in the list archive gave when it started.", {
    ...call("find_tools"),
  });

  f.phase("The first call", kept
    ? "The call starts archive. Its live definition must match the cached one, or the call is not sent."
    : "archive already runs, so the call goes straight to it.");
  ask("What the search found arrived in its result. The request’s tools did not change.");
  f.event("model", "tool_calls · call_tool(find_receipt, number 41)", "The model calls the found tool through call_tool.");
  if (kept) {
    start("archive");
    f.event("runtime", "archive starts · lists its tools", "The call wakes it, once, however many calls need it at the same time.", { line: 8 });
    f.event("runtime", "find_receipt: same as the cached definition", "Name, description, schema and annotations are compared. A difference refuses the call unsent.", { line: 8 });
  }
  f.event("tool", `→ ${LOADING.reply}`, "The archive server’s answer, from a real process.", { ...call("find_receipt"), line: 6 });
  ask(kept ? "archive runs now, and the request still offers the same four tools." : "The same four tools, the third request in a row.");
  f.event("model", LOADING.answer, "The answer reads the archive server’s reply.", { size: "+1 msg", seen: true });
  return { id: "mcp-loading", code: LOADING_CODE, phases: f.phases };
}

export const film = {
  title: "Three Servers Loaded Three Ways",
  source: "agent/mcp/__init__.py",
  bars: [
    { key: "servers", label: "servers · running or cached", capacity: 3, unit: "server" },
    { key: "offered", label: "each request · tools offered", capacity: 6, unit: "tool" },
  ],
  controls: [
    {
      key: "cache",
      label: "archive’s list in the cache",
      options: [
        { value: "kept", label: "kept" },
        { value: "empty", label: "empty" },
      ],
    },
  ],
  defaults: { cache: "kept" },
  build: loadingFilm,
};
