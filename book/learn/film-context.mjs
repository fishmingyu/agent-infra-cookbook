import { plural, recorder } from "./film-kit.mjs";

const CONTEXT_CODE = [
  "agent.run(prompt, session=s, context=person)",
  "def before_request(self, request):  # ForPerson",
  '    if request.context["role"] == "viewer":',
  '        tools = request.tools.only(["read_file"])',
  "        return replace(request, tools=tools)",
  "    return request",
  "response = respond(client, request.chat_messages())",
  "message = request.tools.perform(call)",
];

// Who runs the agent under each setting; "none" passes no context at all.
const PEOPLE = { viewer: "Ada", editor: "Bo", none: "Someone" };
const SIZE = { system: 40, read_file: 60, write_file: 70 };

function contextFilm({ role = "viewer" } = {}) {
  const name = PEOPLE[role];
  const viewer = role === "viewer";
  const request = [];
  const stored = [];
  let offered = 0;
  const f = recorder(() => ({
    value: `${offered} of 2 tools`,
    label: "in the request",
    detail: `agent.tools: 2 · ${plural(stored.length, "msg")}, no role`,
  }));
  f.bars.request = request;
  f.bars.stored = stored;
  const store = (actor, label, size, extra) => stored.push(f.segment(actor, label, size, extra));
  const commit = () => stored.forEach((s) => delete s.pending);
  // Every request starts again from the system prompt, the shared registry and the stored history.
  const build = () => {
    request.splice(
      0,
      request.length,
      f.segment("runtime", "system", SIZE.system),
      f.segment("tool", "read_file", SIZE.read_file),
      f.segment("tool", "write_file", SIZE.write_file),
      ...stored.map((s) => f.segment(s.actor, s.label, s.size)),
    );
    offered = 2;
  };
  const narrow = () => {
    request.splice(request.findIndex((s) => s.label === "write_file"), 1);
    offered = 1;
  };
  const hook = (first) => {
    if (viewer) {
      narrow();
      f.event(
        "runtime",
        'replace(request, tools=only(["read_file"]))',
        first
          ? "A new Request with a narrower view of the registry. agent.tools itself still holds write_file."
          : "Narrowed again. The last request's change did not stick; it never touched history or the registry.",
        { tag: "hook", size: `−${SIZE.write_file}`, line: 3 },
      );
    } else {
      f.event(
        "runtime",
        'not "viewer" → return request',
        first
          ? "The hook leaves the request as built: both tools are offered. Approval and other guards still apply."
          : "Unchanged again: the hook decides afresh for every request.",
        { tag: "hook", line: 5 },
      );
    }
  };

  f.phase(`${name} asks`, "The person's role comes from the application, with the run. It is not a message, and the session never stores it.");
  store("you", "user", 30);
  f.event("you", '"Fix the typo in plan.md."', "The same request in every run. Who asks decides what the model may do.", { size: "+30", seen: true });
  f.event(
    "you",
    role === "none" ? "run(…, context=None)" : `run(…, context=${name.toLowerCase()}) · role "${role}"`,
    role === "none"
      ? "No context is passed. Nothing else in the agent or the session says who is asking."
      : "The app knows who is signed in. The role travels with the run, outside every message.",
    { tag: "app", line: 0 },
  );
  f.event("session", "add_items([user]) · no role stored", "Only the user message is stored. A resumed run must be given its context again.", { line: 0 });

  f.phase(
    role === "none" ? "The hook has nothing" : "Request 1",
    role === "none"
      ? "Context is not stored anywhere. Without it the hook cannot decide, and an exception in before_request stops the run."
      : viewer
        ? "The hook builds Ada's request from her context. The model is never offered write_file."
        : "Bo's context lets the hook offer both tools. The shared registry is the same one Ada's run used.",
  );
  build();
  f.event("loop", "Request(system, sent, self.tools, …, context)", "Built from the stored history and the agent's shared registry: both tools, for now.", { line: 1 });

  if (role === "none") {
    f.event("error", 'request.context["role"] → TypeError', "'NoneType' object is not subscriptable. The hook raises before the request is sent.", { tag: "hook", line: 2 });
    f.event("error", "TypeError stops the run · error.run is set", "An exception from before_request ends the run. The loop attaches the run so far to the error.", {
      seen: true,
      line: 1,
    });
    request.splice(0, request.length);
    offered = 0;
    f.event("model", "POST /chat/completions · never sent", "No request reached the model, so no tool was offered to anyone.", { tag: "provider", skipped: true, line: 6 });
    f.event("session", "session holds 1 message · your question", "The question waits unanswered. resume(session, context=ada) can finish it.", { line: 0 });
    return { id: "context", code: CONTEXT_CODE, phases: f.phases };
  }

  f.event("runtime", `request.context["role"] → "${role}"`, "The hook reads the role from the run's context, never from text in the conversation.", { tag: "hook", line: 2 });
  hook(true);
  f.event("model", `POST · tools=[${viewer ? "read_file" : "read_file, write_file"}]`, "The model sees only the schemas in this request. It cannot know what else the registry holds.", {
    tag: "provider",
    line: 6,
  });
  store("model", "call read", 30, { pending: true });
  f.event("model", 'tool_calls · read_file("plan.md")', "Reading is allowed for both roles.", { size: "+30", line: 6 });
  store("tool", "Ship on Fridy.", 30);
  commit();
  f.event("tool", 'read_file → "Ship on Fridy."', "The handler runs and the batch is stored. Nothing about the person enters history.", { size: "+30", line: 7 });

  f.phase(
    "Request 2",
    viewer
      ? "Each request is rebuilt and narrowed again. A call to a tool the request did not offer is answered, never run."
      : "The same proposal runs for Bo. The tool can read the run's context too, through run_context().",
  );
  build();
  f.event("loop", "request #2 · Request(…, self.tools, …)", "Rebuilt from history and the full registry. Hook changes last for one request only.", { line: 1 });
  hook(false);
  store("model", "call write", 40, { pending: true });
  f.event(
    "model",
    'tool_calls · write_file("plan.md", …)',
    viewer ? "A model can name a tool it was not offered. Proposing is not permission." : 'The fix needs a write: "Ship on Friday." And write_file was offered.',
    { size: "+40", line: 6 },
  );
  if (viewer) {
    f.event("error", "write_file not offered → unknown tool", "The request's tools answer the call: ValueError: unknown tool: write_file. No handler is looked up.", {
      tag: "registry",
      line: 7,
    });
    f.event("tool", 'write_file("plan.md", …) · never runs', "plan.md is unchanged. The base registry had the handler; this request did not.", { skipped: true, line: 7 });
    store("error", "unknown tool", 50);
    commit();
    f.event("session", "batch recorded · call + error result", "The refusal is answered like any result, so the model learns it cannot write.", { size: "+50", line: 7 });
  } else {
    store("tool", "wrote plan.md", 30);
    commit();
    f.event("tool", 'write_file → "wrote plan.md for Bo"', "The handler runs and reads run_context() to say whom it acted for. The batch is recorded.", {
      size: "+30",
      line: 7,
    });
  }

  f.phase("What the run leaves", "The request was shaped for one person. The shared registry and the stored conversation carry no trace of the role.");
  build();
  if (viewer) narrow();
  f.event("loop", `request #3 · hook → ${viewer ? "[read_file]" : "both tools"}`, "The third request is built and shaped the same way, from history again.", { line: 1 });
  store("model", viewer ? "can't edit" : "fixed", 40);
  f.event(
    "model",
    viewer ? '"It should say Friday. I can only read."' : '"Fixed: plan.md now says Friday."',
    viewer ? "The model explains the fix it could not make." : "The answer reports the write that ran.",
    { size: "+40", seen: true, line: 6 },
  );
  f.event("runtime", "agent.tools · read_file, write_file", "Unchanged. The next person's run starts from the same registry.", { tag: "registry" });
  f.event("session", `stored: ${plural(stored.length, "message")}, no role`, "No entry says who asked. A resumed run gets its role only from the context passed to it.", {
    line: 0,
  });
  return { id: "context", code: CONTEXT_CODE, phases: f.phases };
}

export const film = {
  title: "Two people, one agent",
  subtitle: "Ada views and Bo edits; a hook shapes each request for them",
  source: "agent/loop.py",
  bars: [
    { key: "request", label: "The request the model receives", capacity: 400, unit: "unit" },
    { key: "stored", label: "The stored session", capacity: 400, unit: "unit" },
  ],
  controls: [
    {
      key: "role",
      label: "context",
      options: [
        { value: "viewer", label: "viewer" },
        { value: "editor", label: "editor" },
        { value: "none", label: "None" },
      ],
    },
  ],
  defaults: { role: "viewer" },
  intro: "Press play to watch one request built for one person, or step with the arrow keys. Compare the request with what is stored.",
  build: contextFilm,
};
