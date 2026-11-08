import { plural, recorder } from "./film-kit.mjs";

const MCP_CODE = [
  "# on notifications/tools/list_changed:",
  "server.changed = True",
  "# hook, before each request: servers.update(tools)",
  "held = {tool.name for tool in tools}",
  "every = server.started_with <= held",
  "server.refresh()  # tools/list, if changed",
  "kept += [t for t in server.tools()",
  "         if every or t.name in held]",
];

const registered = (name) => `mcp__local__${name}`;

// An MCP server starts with echo and write_file, then adds weather. Does the next request offer it?
function mcpFilm({ update = "on" } = {}) {
  const hooked = update !== "off";
  const narrowed = update === "narrowed";
  const server = [];
  const snapshot = [];
  const request = [];
  let changed = false;
  const f = recorder(() => ({
    value: `${request.length} / ${server.length}`,
    label: "tools offered / listed",
    detail: `snapshot ${snapshot.length} · server.changed = ${changed ? "True" : "False"}`,
  }));
  f.bars.server = server;
  f.bars.snapshot = snapshot;
  f.bars.request = request;
  const film = { id: "mcp", code: MCP_CODE, phases: f.phases };

  const list = (name) => server.push(f.segment("tool", name, 1, { tool: name }));
  const fetch = () => snapshot.splice(0, snapshot.length, ...server.map((s) => f.segment("session", s.label, 1, { tool: s.tool })));
  const offer = (names) => request.splice(0, request.length, ...names.map((name) => f.segment("model", registered(name), 1, { tool: name })));
  const offeredNames = () => request.map((s) => s.tool);

  f.phase(
    "Start the server",
    narrowed
      ? "The client lists two tools. This agent offers one of them on purpose: a narrowed registry."
      : "The client lists the server's tools once and keeps that list. The agent's registry is built from it.",
  );
  f.event("runtime", "server/discover → protocol 2026-07-28", "The client asks first. This server speaks the newest protocol, so no initialize handshake follows.", {
    tag: "client",
  });
  list("echo");
  list("write_file");
  fetch();
  f.event("tool", "tools/list → echo, write_file", "The client keeps this list as its snapshot and does not ask again unless the server says it changed.", {
    tag: "server",
  });
  f.event("runtime", "subscriptions/listen · toolsListChanged", "The client asks to hear about new tool lists. The server answers this request only when it stops.", {
    tag: "client",
  });
  offer(narrowed ? ["echo"] : ["echo", "write_file"]);
  f.event(
    "runtime",
    narrowed ? "Agent(tools=[mcp__local__echo])" : "servers.tools() → 2 registry tools",
    narrowed
      ? "The application offers echo only. started_with still records both names the server gave."
      : "Each becomes mcp__local__<tool>. started_with records both names for later updates.",
    { size: `+${plural(request.length, "tool")}` },
  );

  f.phase("The server changes", "A change notification is a signal to fetch, not the new list. Nothing the agent offers has changed yet.");
  list("weather");
  f.event("tool", "notifications/tools/list_changed", "The server added weather. The notification carries no list, only the news that it changed.", {
    tag: "server",
  });
  changed = true;
  f.event("runtime", "_dispatch → server.changed = True", "The client notes it and fetches nothing. Its snapshot still holds two tools.", { tag: "client", line: 1 });

  if (!hooked) {
    f.phase("Request 1, stale", "Without update() nothing reads server.changed. The request offers the snapshot from the start, so weather never arrives.");
    f.event("you", "ada: What's the weather in Paris?", "Ada asks for something only the new tool can do.", { seen: true });
    f.event("runtime", "servers.update(request.tools) · no hook", "No hook calls update(), so the agent's registry is the one built at start.", {
      tag: "hook",
      line: 2,
      skipped: true,
    });
    f.event("loop", `request #1 → model · ${plural(request.length, "tool")}`, "The model is offered echo and write_file, as at start.");
    f.event("loop", `${registered("weather")} · not offered`, "The server lists it, but no request offers it, so the model cannot call it.", { skipped: true });
    f.event("model", '"I have no weather tool."', "Ada sees this, although the connected server can tell the weather.", { seen: true });
    return film;
  }

  f.phase(
    "Before request 1",
    narrowed
      ? "update() lists the server again but keeps a narrowed registry narrow. A fresh list is not permission."
      : "The hook refreshes the snapshot, and a registry that held all the server's tools takes the new one.",
  );
  f.event("you", "ada: What's the weather in Paris?", "Ada asks for something only the new tool can do.", { seen: true });
  f.event("runtime", `held = {${offeredNames().join(", ")}}`, narrowed
    ? "The hook hands update() the registry this request would offer: mcp__local__echo alone."
    : "The hook hands update() the registry this request would offer: mcp__local__echo and mcp__local__write_file.", {
    tag: "hook",
    line: 3,
  });
  f.event(
    "runtime",
    narrowed ? "started_with ⊄ held → every = False" : "started_with ⊆ held → every = True",
    narrowed
      ? "This registry held only some of the server's tools, so it may keep only those that remain."
      : "This registry held every tool the server started with, so it takes the server's new tools too.",
    { tag: "hook", line: 4 },
  );
  f.event("runtime", "server.changed → refresh() → tools/list", "The announced change is fetched now, before the request is built.", { tag: "client", line: 5 });
  changed = false;
  fetch();
  f.event("tool", "→ echo, write_file, weather", "The snapshot matches the server again. A snapshot is not yet an offer.", { tag: "server", line: 5, size: "+1 tool" });
  if (narrowed) {
    f.event("runtime", "kept = [mcp__local__echo]", "echo remains on the server, so it stays. Nothing else was held, so nothing else is added.", {
      tag: "hook",
      line: 7,
    });
    f.event("runtime", "write_file, weather · not offered", "The application left write_file out on purpose. A refresh does not widen that choice.", {
      tag: "hook",
      line: 7,
      skipped: true,
    });
    f.event("loop", "request #1 → model · 1 tool", "The model is offered echo alone, exactly as the application chose.");
    f.event("model", '"I have no weather tool."', "Correct for this agent: it was never meant to use anything but echo.", { seen: true });
    return film;
  }
  offer(["echo", "write_file", "weather"]);
  f.event("runtime", "kept = echo, write_file, weather", "Every current tool of the server, the new one included, as fresh registry tools.", {
    tag: "hook",
    line: 6,
    size: "+1 tool",
  });

  f.phase("Request 1", "A fresh list makes weather callable, not trusted. The call still asks first, as every call to this server does.");
  f.event("loop", "request #1 → model · 3 tools", "The model is offered weather for the first time.");
  f.event("model", `${registered("weather")}(city="Paris")`, "The model calls the new tool by its registry name.");
  f.event("you", `approve ${registered("weather")}? → yes`, "The server is not trusted, so each of its calls needs approval. A fresh list does not change that.", {
    tag: "approve",
    seen: true,
  });
  f.event("tool", 'tools/call weather → "14°C, light rain"', "The client sends the call under the server's own name for the tool.", { tag: "server" });
  f.event("model", '"14°C and light rain in Paris."', "Ada gets an answer from a tool that did not exist when the agent started.", { seen: true });
  return film;
}

export const film = {
  title: "A server adds a tool mid-session",
  subtitle: "echo and write_file at start; weather announced later",
  source: "agent/mcp/__init__.py",
  bars: [
    { key: "server", label: "What the server lists", capacity: 4, unit: "tool" },
    { key: "snapshot", label: "Client snapshot, from tools/list", capacity: 4, unit: "tool" },
    { key: "request", label: "What the next request offers", capacity: 4, unit: "tool" },
  ],
  controls: [
    {
      key: "update",
      label: "servers.update()",
      options: [
        { value: "off", label: "off" },
        { value: "on", label: "on" },
        { value: "narrowed", label: "on [echo]" },
      ],
    },
  ],
  defaults: { update: "on" },
  intro: "Press play to follow three lists, the server's, the client's and the request's, or step with the arrow keys.",
  build: mcpFilm,
};
