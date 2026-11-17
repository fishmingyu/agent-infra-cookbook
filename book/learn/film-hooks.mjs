import { recorder } from "./film-kit.mjs";

// The three places Loop calls a Hook, as agent/loop.py writes them. The lesson's page shows the flow figure in
// flow.mjs instead of this film; its Guard adds one line to each request, refuses a write outside drafts/ and
// keeps a log of the calls, which examples/12_context.py no longer does.
const code = (guard) => [
  `agent = Agent(tools=tools, hooks=[${guard ? "Guard()" : ""}])`,
  "for hook in hooks:  # before each request",
  "    request = hook.before_request(request)",
  "reason = hook.before_tool(name, arguments, request)",
  "# a reason refuses the call; None lets it run",
  "message = hook.after_tool(call, message, request)",
];

// A hook is the application's code, so its rows are grey like the loop's.
const APP = { tag: "app", aside: true };
const SIZE = { system: 40, note: 20, user: 30, calls: 40, result: 30, answer: 40 };

function hooksFilm({ guard = true } = {}) {
  const request = [];
  const stored = [];
  const log = [];
  let ran = 0;
  let config = false;
  const f = recorder(() => ({
    value: `${ran} / 2`,
    label: "proposed writes that ran",
    over: config,
    detail: guard ? `the hook's log holds ${log.length}` : "no hook · nothing checked",
  }));
  f.bars.request = request;
  f.bars.stored = stored;
  f.bars.log = log;
  const store = (actor, label, size) => stored.push(f.segment(actor, label, size));
  // Every request starts again from the system prompt and the stored session.
  const build = () =>
    request.splice(0, request.length, f.segment("runtime", "system", SIZE.system), ...stored.map((s) => f.segment(s.actor, s.label, s.size)));
  const before = (first) => {
    if (!guard) {
      f.event("runtime", "before_request · no hook", "hooks=[]: nothing runs here. The request goes out as built.", { ...APP, skipped: true, line: 2 });
      return;
    }
    request.splice(1, 0, f.segment("runtime", "Today is Friday.", SIZE.note));
    f.event(
      "runtime",
      'before_request → system += "Today is Friday."',
      first
        ? "The hook returns a new Request with one more line. Nothing is written to the session."
        : "Added again. What a hook changes lasts for one request.",
      { ...APP, size: `+${SIZE.note}`, line: 2 },
    );
  };

  f.phase(
    "Request 1",
    guard
      ? "before_request returns the request to send. Its extra line lasts for this request; the session never stores it."
      : "With no hook the request goes out as built, and nothing stands between a proposed call and its handler.",
  );
  store("you", "user", SIZE.user);
  f.event("you", '"Check the config, then move the plan to Monday."', "One task. The model will propose two writes for it.", {
    size: `+${SIZE.user}`,
    seen: true,
  });
  build();
  f.event("loop", "request #1 · system + 1 message", "Built from the system prompt and the stored session.", { line: 1 });
  before(true);
  store("model", "2 calls", SIZE.calls);
  f.event("model", 'write_file("config.env") · write_file("drafts/plan.md")', "Two writes in one reply. Each call is handled on its own.", {
    size: `+${SIZE.calls}`,
  });

  f.phase(
    "Call 1",
    guard
      ? "before_tool sees each call's name and arguments. A returned reason refuses the call; the handler never runs."
      : "No before_tool sees the arguments, so the handler overwrites config.env. Nothing records that it did.",
  );
  if (guard) {
    f.event("runtime", 'before_tool("write_file", {"path": "config.env"})', "The loop asks the hook before the handler runs. config.env is outside drafts/.", {
      ...APP,
      line: 3,
    });
    store("error", "refused", SIZE.result);
    f.event("error", "Refused: only files under drafts/ may be written", "The reason the hook returned becomes the call's result. Approval is never asked.", {
      size: `+${SIZE.result}`,
      line: 4,
    });
    f.event("tool", 'write_file("config.env") · never runs', "config.env is unchanged.", { skipped: true, line: 4 });
    log.push(f.segment("error", "write_file · refused", 1));
    f.event("runtime", 'after_tool · log += "write_file refused"', "after_tool sees every result, a refusal included. This hook records it and returns the message unchanged.", {
      ...APP,
      line: 5,
    });
  } else {
    f.event("runtime", "before_tool · no hook", "Nothing looks at the arguments before the handler.", { ...APP, skipped: true, line: 3 });
    ran += 1;
    config = true;
    store("tool", "wrote config.env", SIZE.result);
    f.event("tool", 'write_file → "wrote config.env"', "The config is overwritten. Nothing checked the path.", { size: `+${SIZE.result}`, seen: true });
    f.event("runtime", "after_tool · no hook", "Nothing records the call outside the conversation.", { ...APP, skipped: true, line: 5 });
  }

  f.phase(
    "Call 2",
    guard
      ? "The same hook lets a write under drafts/ through. after_tool sees that result too, and could return a changed one."
      : "The second write runs the same way. With no hook, both calls went straight to their handlers.",
  );
  if (guard) {
    f.event("runtime", 'before_tool("write_file", {"path": "drafts/plan.md"})', "Under drafts/: the hook returns None, and the call goes on.", {
      ...APP,
      line: 3,
    });
  }
  ran += 1;
  store("tool", "wrote plan.md", SIZE.result);
  f.event("tool", 'write_file → "wrote drafts/plan.md"', "The handler runs. The plan now says Monday.", { size: `+${SIZE.result}`, seen: !guard });
  if (guard) {
    log.push(f.segment("tool", "write_file · ran", 1));
    f.event("runtime", 'after_tool · log += "write_file ran"', "The second entry. The log lives in the hook, outside the conversation.", { ...APP, line: 5 });
  }

  f.phase(
    "Request 2",
    guard
      ? "The next request is built from the session again, so before_request adds its line again. Hooks run every time."
      : "The answer reports both writes. Nothing in the run says that one of them should not have happened.",
  );
  build();
  f.event("loop", "request #2 · system + 4 messages", guard ? "Rebuilt from the stored session. The line the hook added last time is not in it." : "Rebuilt from the stored session.", {
    line: 1,
  });
  before(false);
  store("model", "answer", SIZE.answer);
  f.event(
    "model",
    guard ? '"Plan moved to Monday. I cannot write config.env."' : '"Config updated and plan moved to Monday."',
    guard ? "The model read the refusal like any other tool result." : "config.env was overwritten, and the answer presents it as done.",
    { size: `+${SIZE.answer}`, seen: true },
  );
  return { id: "hooks", code: code(guard), phases: f.phases };
}

export const film = {
  title: "Three places a hook runs",
  subtitle: "A hook watches a run that proposes two writes",
  source: "agent/loop.py",
  bars: [
    { key: "request", label: "The request the model receives", capacity: 400, unit: "unit" },
    { key: "stored", label: "The stored session", capacity: 400, unit: "unit" },
    { key: "log", label: "The hook's log", capacity: 2, unit: "call" },
  ],
  controls: [
    {
      key: "guard",
      label: "hooks",
      options: [
        { value: true, label: "[Guard()]" },
        { value: false, label: "[]" },
      ],
    },
  ],
  defaults: { guard: true },
  intro: "Press play to watch one run pass the hook at three places, or step with the arrow keys. Compare the request with what is stored.",
  build: hooksFilm,
};
