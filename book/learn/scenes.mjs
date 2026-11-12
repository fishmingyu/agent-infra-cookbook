import { expandedStories, expandedChanges, expandedParts } from "./expanded-models.mjs";
import { engineeringHeight, engineeringSpec, renderEngineering } from "./engineering.mjs";
import { defaults, newMemory, remember, simulate } from "./labs.mjs";

const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

// Concrete pictures, followed by the runtime vocabulary they stand for.
export const stories = {
  ...expandedStories,
  durable: {
    title: "A crash separates intent, effect, and durable knowledge",
    prompt:
      "The backend committed an order, but the worker died before saving its result. Which work is safe to run again?",
    frames: [
      ["Ambiguous effect", "An unsafe interrupted call returns Interrupted. Its external effect may have happened."],
      ["Safe replay", "A tool declared safe can retry; the backend's stable operation_id prevents a second order."],
      ["Reuse a result", "A checked result committed before the crash is reused without invoking the handler."],
    ],
  },
  async: {
    title: "Async execution separates resource overlap from result visibility",
    prompt:
      "The XLS result is ready while HTML is still running. Must the LLM wait for the whole batch before fetching contacts?",
    frames: [
      ["Sequential", "Each call blocks further generation until execution and result prefill complete."],
      [
        "Batch barrier",
        "Calls execute concurrently, but a complete batch waits for its slowest result before the next turn.",
      ],
      [
        "Completion-driven",
        "Background tasks continue during inference. Turn-boundary delivery can consume a ready result without waiting for its batch peers.",
      ],
    ],
  },
  messages: {
    title: "Message selection at the request boundary",
    prompt: "Which messages cross the application-to-provider boundary in the next request?",
    frames: [
      ["Omit history", "The app has a conversation, but this request contains only the latest question."],
      ["Include history", "The earlier message crosses the request boundary. Now the name is available as evidence."],
      ["Request evidence", "Conversation memory here is a message payload assembled by the application."],
    ],
  },
  system: {
    title: "A rule at the front of each request",
    prompt: "Where does the rule live, and what does the next request carry after the app replaces it?",
    frames: [
      ["Same rule", "The request is built from two places: the rule the app holds, then the stored messages."],
      ["Replace the rule", "The app replaces the rule. The stored messages stay as they were."],
      ["Next request", "The next request carries the new rule at the front, so the answer follows it."],
    ],
  },
  tools: {
    title: "From tool proposal to guarded execution",
    prompt: "Follow assistant.tool_calls through dispatch, argument validation, policy checks, and handler execution.",
    frames: [
      ["Proposal only", "A structured tool call is present. With the executor off, no handler has run."],
      [
        "Invalid arguments",
        "Enable execution with malformed arguments: the registry rejects the call before the handler.",
      ],
      ["Execute handler", "With valid arguments, the runtime invokes the handler and records a tool result."],
    ],
  },
  loop: {
    title: "Request, execute, commit, repeat",
    prompt: "Two additions produce intermediate results. How do those results reach another model request?",
    frames: [
      ["Ask", "The first response asks for two additions. A tool proposal is still waiting for execution."],
      [
        "Act and record",
        "Both results join the assistant message in a complete batch. The next request can read them.",
      ],
      ["Ask again", "The return path carries 5 and 9, then 14. A final answer exits the loop."],
    ],
  },
  stream: {
    title: "Response assembly before tool execution",
    prompt: "Argument text arrives a piece at a time. Locate the boundary between display and execution.",
    frames: [
      ["First fragment", "The first piece is visible, but the argument object is incomplete."],
      ["Try too early", "An early execution attempt cannot parse the partial JSON. No successful handler runs."],
      ["Finish and validate", "A complete response with a normal finish can be validated before execution."],
    ],
  },
  sessions: {
    title: "Side effects, process state, and durable storage",
    prompt:
      "A tool changes a file. Then the process dies. Inspect the effect, the working record, and durable storage.",
    frames: [
      ["The side effect", "The file changed and the completed tool batch exists in memory. JSON has not been saved."],
      ["A crash", "The external file survives. The unsaved in-memory execution record does not."],
      [
        "A durable batch",
        "SQLite commits the completed batch. A resumed request can read it; this is not exactly-once execution.",
      ],
    ],
  },
  compaction: {
    title: "Stored history and model context are separate views",
    prompt:
      "Separate stored history from model_view(history), then account for input, tool schemas, and reserved output.",
    frames: [
      ["Full context", "History, tool schemas, and reserved output compete for a 1,200-unit window."],
      ["Compact view", "Summarize older history into a smaller reading view. The stored originals remain."],
      ["Output overflow", "Reserve 1,000 output units: even the smaller history view no longer fits."],
    ],
  },
  safety: {
    title: "Independent approval and isolation boundaries",
    prompt: "An untrusted page asks for a write. Trace the proposal through approval and filesystem isolation.",
    frames: [
      ["Approval withheld", "Without approval the tool call never starts. The filesystem gate has not been reached."],
      ["Path denied", "Approval lets the operation start. An isolating sandbox still blocks the outside write."],
      ["Workspace permitted", "The approved workspace write passes both controls in this configured sandbox."],
    ],
  },
  eval: {
    title: "Evidence, success estimates, and consistency",
    prompt: "Two attempts pass, one fails, and one hits an API error. Decide what these observations can establish.",
    frames: [
      ["Count attempts", "Two of three scored attempts pass. The API error remains visible outside that denominator."],
      ["Change the question", "In a sample of all three scored attempts, at least one passes, but not all three pass."],
      ["Keep errors visible", "More API errors change coverage, not the success fraction among scored attempts."],
    ],
  },
  subagents: {
    title: "Dependency constraints on parallel execution",
    prompt: "Read two sources, then compare them. Find the independent work and the dependency that remains.",
    frames: [
      ["One worker", "The reads run one after another. Comparison starts at time 5 and finishes at 7."],
      ["Two workers", "The reads overlap. Comparison still waits until both results exist, then finishes at 5."],
      ["Four workers", "Extra workers leave the same dependency in place. This task still finishes at 5."],
    ],
  },
  mcp: {
    title: "A host catalog is larger than the model's loaded tools",
    prompt:
      "Refresh discovery, then compare eager loading with search. MCP carries definitions; the function-calling layer chooses what enters context.",
    frames: [
      ["Load everything", "A fresh host catalog preloads every permitted schema when deferral is off."],
      ["Defer the catalog", "Only echo and find_tools are loaded. The host still holds the full definitions."],
      ["Find weather", "A successful match adds weather to the next request, while current permission still applies."],
    ],
  },
  context: {
    title: "Run context and request derivation",
    prompt: "Ada is a viewer. Bo is an editor. Follow how the application constructs a request for each person.",
    frames: [
      ["Ada's request", "The application supplies viewer context. The hook offers read_file to this request."],
      [
        "Bo's request",
        "Editor context allows both tools to be offered. Other approval and execution guards still apply.",
      ],
      ["Shared base", "Switch back to Ada. The shared registry still holds both tools; only this request is narrowed."],
    ],
  },
  output: {
    title: "Validation before structured output publication",
    prompt: "The application needs a name and a role. Watch where an answer can be rejected and repaired.",
    frames: [
      ["Plain prose", "The first answer is not JSON. A notice records why it was rejected; output stays null."],
      ["A missing field", "Valid JSON can still miss the required role. The next notice asks for a correction."],
      ["The right shape", "The third answer satisfies the schema. Only then is run.output published."],
    ],
  },
  memory: {
    title: "Scope-aware retrieval across sessions",
    prompt: "Trace how run identity selects a memory scope before a fresh request is assembled.",
    frames: [
      ["Save scoped fact", "A preference is saved in Ada's scope with its own identity."],
      ["Switch identity", "Bo's scope has no facts. Ada's preference does not appear in Bo's request."],
      [
        "New session",
        "A new conversation for Ada can load her scoped fact. It does not need the earlier chat messages.",
      ],
    ],
  },
};

const node = (id, title, kind, items, detail, tone = "blue", state = "idle") => ({
  id,
  title,
  kind,
  items,
  detail,
  tone,
  state,
});
const edge = (from, to, label, active = false, blocked = false) => ({ from, to, label, active, blocked });

export function sceneModel(id, options = {}) {
  const mode = options.mode || "question";
  const frame = options.frame || 0;
  const settings = { ...defaults[id], ...options.settings };
  let memory = options.memory || newMemory();
  let result = options.result || null;
  let cursor = options.cursor;
  if (mode === "story") {
    const changes = {
      ...expandedChanges,
      durable: [
        { crashAt: 3, replay: "unsafe" },
        { crashAt: 3, replay: "safe" },
        { crashAt: 4, replay: "unsafe" },
      ],
      async: [{ focus: "sync" }, { focus: "parallel" }, { focus: "turn" }],
      messages: [{ history: false }, { history: true }, { history: true }],
      system: [{ rule: "sentence" }, { rule: "french" }, { rule: "french" }],
      tools: [{ execute: false }, { execute: true, arguments: "invalid" }, { execute: true }],
      stream: [{ wait: false }, { wait: false }, { wait: true }],
      sessions: [{ backend: "json" }, { backend: "json" }, { backend: "sqlite" }],
      compaction: [{ compact: false }, { compact: true }, { compact: true, output: 1000 }],
      safety: [{ approval: false }, { approval: true }, { approval: true, target: "inside" }],
      eval: [{ k: 1 }, { k: 3 }, { k: 3, errors: 3 }],
      subagents: [{ workers: 1 }, { workers: 2 }, { workers: 4 }],
      mcp: [
        { refresh: true, scope: "all", defer: false, found: false },
        { refresh: true, scope: "all", defer: true, found: false },
        { refresh: true, scope: "all", defer: true, found: true },
      ],
      context: [{ role: "viewer" }, { role: "editor" }, { role: "viewer" }],
      output: [{ maxTurns: 1 }, { maxTurns: 2 }, { maxTurns: 3 }],
      memory: [{ person: "ada" }, { person: "bo" }, { person: "ada" }],
    };
    Object.assign(settings, changes[id]?.[frame]);
    if (id === "memory") memory = remember(newMemory(), "ada", "Short answers, please.");
    result = simulate(id, settings, memory);
    if (id === "loop") cursor = [2, 5, result.events.length][frame];
  }
  const p = settings;
  const observed = !!result;
  const story = stories[id];
  let nodes = [],
    edges = [],
    layout = "flow";
  switch (id) {
    case "skills":
    case "planning":
    case "retrieval":
    case "program":
    case "approvals":
    case "coordination":
    case "capabilities":
    case "trajectory": {
      nodes = expandedParts[id].map((part) =>
        node(
          part.id,
          part.title,
          "process",
          result ? [result.title] : ["Run the experiment to observe this boundary"],
          part.detail,
        ),
      );
      edges = nodes.slice(1).map((n, i) => edge(nodes[i].id, n.id, "inspect the mechanism", observed));
      break;
    }

    case "durable": {
      const r = result?.recovery;
      nodes = [
        node(
          "intent",
          "Durable intent",
          "store",
          ["job-41 · original call + offered tools"],
          "An intent records what may run. A separate attempt admission is committed before guards, approval and execution.",
        ),
        node(
          "attempt",
          "Worker attempt",
          "tool",
          [r ? `${r.after.attempts} admitted attempt(s)` : "No observed attempt"],
          "A crash loses the Python stack. Recovery starts from durable state; it cannot continue an arbitrary instruction.",
        ),
        node(
          "backend",
          "External backend",
          "external",
          [r ? `${r.after.effects} committed effect(s)` : "Effect not observed"],
          "The backend and journal are different transactions. Only the backend can atomically enforce operation_id with its effect.",
        ),
        node(
          "result",
          "Checked result",
          "data",
          [r?.cached ? "Reuse saved output" : "No saved result at the selected boundary"],
          "Each result is filtered and committed before another call starts. Completed results are immutable and reused after reopen.",
        ),
        node(
          "replay",
          "Replay policy",
          "gate",
          [r ? r.decision : "Saved result? Safe replay? Budget?"],
          "Interrupted attempts require both original and current replay-safe consent and a remaining attempt budget. Otherwise report unknown effect.",
        ),
        node(
          "history",
          "Whole conversation batch",
          "store",
          ["assistant call + every tool result"],
          "The complete batch and checkpoint publication share one SQLite transaction. No unanswered tool call enters session history.",
        ),
      ];
      edges = [
        edge("intent", "attempt", "commit before dispatch", observed),
        edge("attempt", "backend", "execute", observed),
        edge("backend", "result", "checked receipt", observed),
        edge("result", "replay", "recover knowledge", observed),
        edge("replay", "history", "publish complete batch", observed),
      ];
      break;
    }

    case "async": {
      nodes = [
        node(
          "llm",
          "Sequential LLM resource",
          "model",
          ["Decode one call at a time", "Prefill occupies the same resource"],
          "Overlapping tools does not create another decoder. Decode, result prefill, and modeled request overhead share one timeline.",
        ),
        node(
          "executor",
          "Concurrent executor",
          "tool",
          ["Independent functions may overlap"],
          "The executor starts only after the complete call is available. Batch APIs release calls after the response; token-level serving can release each complete call block.",
        ),
        node(
          "delivery",
          "Result visibility boundary",
          "gate",
          ["Complete-call or turn boundary"],
          "A finished function is not automatically visible to the current request. Safe token interrupts need inference integration; AsyncTools records completions at later request boundaries.",
        ),
        node(
          "deps",
          "Dependency constraints",
          "join",
          ["HTML → PDF", "XLS → contacts", "PDF + style + contacts → send"],
          "A dependent call needs received inputs, not just dispatched predecessors. Changing the order of ready branches can change the critical path.",
        ),
      ];
      edges = [
        edge("llm", "executor", "dispatch complete call", observed),
        edge("executor", "delivery", "completion queue", observed),
        edge("delivery", "llm", "prefill at a safe boundary", observed),
        edge("delivery", "deps", "release dependent calls", observed),
      ];
      break;
    }
    case "messages": {
      nodes = [
        node(
          "archive",
          "Session history",
          "chat",
          ["Ada: My name is Ada.", "App: Hello, Ada."],
          "The application can store earlier messages. A request may include them or omit them.",
          "violet",
        ),
        node(
          "request",
          "Request.messages",
          "envelope",
          observed ? result.payload.map((m) => m.content) : ["What is my name?", "Earlier messages: ?"],
          "Request.messages is the actual message payload passed to one model invocation.",
        ),
        node(
          "model",
          "Model API",
          "model",
          observed ? [p.history ? "Name evidence: Ada" : "Name evidence: none"] : ["Which facts arrive?"],
          "The model receives this request's payload. The experiment uses a scripted answer.",
          "green",
          observed ? (p.history ? "complete" : "blocked") : "idle",
        ),
      ];
      edges = [
        edge(
          "archive",
          "request",
          observed ? (p.history ? "include history" : "leave history out") : "select messages",
          observed && p.history,
          observed && !p.history,
        ),
        edge("request", "model", "send payload", observed),
      ];
      break;
    }
    case "system": {
      const french = p.rule !== "sentence";
      nodes = [
        node(
          "rule",
          "System prompt",
          "note",
          [french ? "Answer in French." : "Answer in one sentence."],
          "The app holds the rule outside its message list and may replace it between requests.",
          "violet",
        ),
        node(
          "archive",
          "Session history",
          "chat",
          ["What is a context window?", "The text a model can read at once.", "And what is a token?"],
          "The stored conversation holds user and assistant messages. It holds no system message.",
          "violet",
        ),
        node(
          "request",
          "Request.messages",
          "envelope",
          observed ? result.payload.request.map((m) => `${m.role}: ${m.content}`) : ["system: ?", "3 stored messages"],
          "Each request is built again: the current rule first, then the stored messages in order.",
        ),
        node(
          "model",
          "Model API",
          "model",
          observed ? [`Answer language: ${french ? "French" : "English"}`] : ["Which rule arrives?"],
          "The model reads the rule in this request. The experiment uses a scripted answer.",
          "green",
          observed ? "complete" : "idle",
        ),
      ];
      edges = [
        edge("rule", "request", "put first", observed),
        edge("archive", "request", "append in order", observed),
        edge("request", "model", "send payload", observed),
      ];
      break;
    }
    case "tools": {
      const executed = observed && p.execute && p.arguments !== "invalid";
      nodes = [
        node(
          "order",
          "assistant.tool_calls",
          "sheet",
          ["add", p.arguments === "invalid" ? "not JSON" : '{"a": 2, "b": 3}'],
          "A tool call names a function and supplies argument text. The runtime validates and dispatches it.",
        ),
        node(
          "gate",
          "Registry + policy checks",
          "gate",
          observed
            ? [!p.execute ? "Executor: off" : p.arguments === "invalid" ? "Invalid arguments" : "Arguments: valid"]
            : ["Resolve the name", "Check the arguments"],
          "The registry resolves the tool and validates its arguments before invoking a handler.",
          "amber",
          observed ? (executed ? "complete" : "blocked") : "idle",
        ),
        node(
          "handler",
          "Handler + tool result",
          "tool",
          executed ? ["2 + 3 = 5", "Receipt: call_1 → 5"] : [observed ? "Handler runs: 0" : "Will the handler run?"],
          "Only invoking the Python handler performs the addition. A tool result is the receipt.",
          "green",
          executed ? "complete" : "idle",
        ),
      ];
      edges = [
        edge("order", "gate", "structured proposal", observed),
        edge("gate", "handler", executed ? "invoke handler" : "may it run?", executed, observed && !executed),
      ];
      break;
    }
    case "loop": {
      layout = "cycle";
      const seen = result ? result.events.slice(0, cursor ?? result.events.length) : [];
      const asks = seen.filter((event) => event.role.startsWith("MODEL"));
      const calls = seen.filter((event) => event.role === "TOOL");
      const batches = seen.filter((event) => event.role === "HISTORY");
      const done = seen.some((event) => event.role === "DONE");
      const stopped = seen.at(-1)?.role === "RUNTIME";
      const current = seen.at(-1)?.role || "";
      nodes = [
        node(
          "model",
          "Model request",
          "model",
          asks.length
            ? [
                `Request ${asks.length} / ${p.maxTurns}`,
                asks
                  .at(-1)
                  .text.replace(/^Request /, "")
                  .replace(/^Read 5 and 9\. Request /, ""),
              ]
            : ["(2 + 3) + (4 + 5)", "Waiting for a request"],
          "Each visit to the model consumes one request from the budget.",
          "blue",
          current.startsWith("MODEL") ? "active" : "idle",
        ),
        node(
          "tools",
          "ToolRegistry.execute",
          "tool",
          calls.length ? calls.slice(-2).map((event) => event.text) : ["No tool results yet"],
          "Calls proposed on the final permitted request do not execute.",
          "amber",
          stopped ? "blocked" : current === "TOOL" ? "active" : calls.length ? "complete" : "idle",
        ),
        node(
          "history",
          "Session.add_items(batch)",
          "archive",
          [
            `Complete batches: ${batches.length}`,
            batches.length ? "Assistant + tool receipts" : "Waiting for complete results",
          ],
          "Keep each assistant message and all its tool results together before another request.",
          "violet",
          current === "HISTORY" ? "active" : batches.length ? "complete" : "idle",
        ),
        node(
          "answer",
          "Loop controller / final",
          "chat",
          [done ? "14" : stopped ? "Budget exhausted" : "Waiting for final content"],
          "A response without tool calls can finish the run. A budget error is not a final answer.",
          "green",
          done ? "complete" : stopped ? "blocked" : "idle",
        ),
      ];
      edges = [
        edge("model", "tools", "tool calls", asks.length > 0 && !done, stopped),
        edge("tools", "history", "whole batch", batches.length > 0),
        edge("history", "model", "results → next request", asks.length > 1),
        edge("model", "answer", "final content", done),
      ];
      break;
    }
    case "stream": {
      const complete = observed && (mode !== "story" || frame > 0);
      const allowed = complete && p.wait;
      nodes = [
        node(
          "pieces",
          "Stream deltas",
          "pieces",
          complete ? ['{"a": 2,', '"b": 3}'] : ['{"a": 2,', "… still arriving"],
          "Fragments are useful for display. A partial argument string is not yet a validated tool call.",
        ),
        node(
          "assembly",
          "Response validation",
          "gate",
          allowed
            ? ["Normal finish", "Complete call validates"]
            : observed && frame !== 0
              ? ["Early parse attempt", "Incomplete JSON"]
              : ["Wait for completion?"],
          "The Python runtime waits for the complete response and validates the call before execution.",
          "amber",
          allowed ? "complete" : complete ? "blocked" : "idle",
        ),
        node(
          "tool",
          "Handler",
          "tool",
          [allowed ? "add(2, 3) → 5" : observed ? "Successful executions: 0" : "When may execution begin?"],
          "Displaying a fragment gives no proof that a handler ran.",
          "green",
          allowed ? "complete" : "idle",
        ),
      ];
      edges = [
        edge("pieces", "assembly", "assemble", observed),
        edge("assembly", "tool", "validated call", allowed, complete && !allowed),
      ];
      break;
    }
    case "sessions": {
      const beforeCrash = mode === "story" && frame === 0;
      const saved = p.backend === "sqlite" || p.save;
      nodes = [
        node(
          "effect",
          "External file",
          "file",
          [observed ? "One line appended" : "The tool appends a line", "Lives outside the process"],
          "The effect can survive even when the process loses its execution record.",
          "green",
          observed ? "complete" : "idle",
        ),
        node(
          "desk",
          "Process record",
          "archive",
          observed
            ? beforeCrash
              ? ["Assistant + tool result", "In process memory"]
              : ["Process exited", "Memory is gone"]
            : ["Assistant + tool result", "What survives a crash?"],
          "A completed batch in process memory disappears on process exit unless made durable.",
          "violet",
          observed && !beforeCrash ? "faded" : "idle",
        ),
        node(
          "disk",
          p.backend === "sqlite" ? "SQLite session" : "JSON snapshot",
          "database",
          observed
            ? [
                saved ? "Completed batch stored" : "No saved tool result",
                saved ? "Resume can read the receipt" : "A retry may repeat the effect",
              ]
            : ["Has the record been saved?"],
          "Durable results support recovery. They do not make external side effects exactly-once.",
          "blue",
          observed && !beforeCrash ? (saved ? "complete" : "blocked") : "idle",
        ),
      ];
      edges = [
        edge("effect", "desk", "execution receipt", observed),
        edge("desk", "disk", saved ? "commit batch" : "save() not called", observed && saved, observed && !saved),
      ];
      break;
    }
    case "compaction": {
      const b = observed ? result.budget : null;
      nodes = [
        node(
          "archive",
          "Stored history",
          "archive",
          [`History: ${p.history} units`, observed ? "Original turns stay here" : "What will change here?"],
          "Compaction keeps original messages and appends a marker; it does not replace the stored record.",
          "violet",
        ),
        node(
          "bag",
          "model_view()",
          "bag",
          b
            ? [b.compacted ? "Summary + recent turns" : "Full history view", `History sent: ${b.view} units`]
            : ["Which turns get packed?", "Summary + recent turns?"],
          "The request can use a smaller view derived from the stored conversation.",
          "blue",
          b?.compacted ? "complete" : "idle",
        ),
        node(
          "window",
          "Context window",
          "window",
          b
            ? [
                `${b.total} / ${b.window} units`,
                `Tools 120 + output ${b.output}`,
                b.fits ? "Fits inside the window" : "Too large for the window",
              ]
            : ["Capacity: 1,200 units", "History + tools + output"],
          "Reserve space for tool schemas and output as well as history. Units here are illustrative.",
          "green",
          b ? (b.fits ? "complete" : "blocked") : "idle",
        ),
      ];
      if (b)
        nodes[2].meter = {
          value: b.total,
          max: b.window,
          segments: [
            { value: b.view, tone: "violet" },
            { value: b.schemas, tone: "blue" },
            { value: b.output, tone: "amber" },
          ],
        };
      edges = [
        edge("archive", "bag", b?.compacted ? "derive a smaller view" : "build a view", observed),
        edge("bag", "window", "pack + reserve", observed, b && !b.fits),
      ];
      break;
    }
    case "safety": {
      const allowed = observed && p.approval && p.target === "inside";
      nodes = [
        node(
          "proposal",
          "Untrusted input",
          "sheet",
          ["A page requests a write", p.target === "outside" ? "outside-workspace/secret" : "drafts/note.txt"],
          "Untrusted content can influence a proposal. This picture does not claim to detect injection.",
          "violet",
        ),
        node(
          "approval",
          "Approval callback",
          "person",
          observed ? [p.approval ? "User grants approval" : "User withholds approval"] : ["May this operation start?"],
          "Approval decides whether the call may start. It does not widen filesystem permissions.",
          "blue",
          observed ? (p.approval ? "complete" : "blocked") : "idle",
        ),
        node(
          "sandbox",
          "Sandbox policy",
          "fence",
          observed
            ? [
                !p.approval ? "Not reached" : allowed ? "Inside permitted workspace" : "Outside write denied",
                allowed ? "Write permitted" : "No file write",
              ]
            : ["Where may it write?", "Workspace boundary"],
          "This depicts a configured isolating sandbox. LocalSandbox does not provide this isolation.",
          "green",
          observed && p.approval ? (allowed ? "complete" : "blocked") : "idle",
        ),
      ];
      edges = [
        edge("proposal", "approval", "proposed operation", observed),
        edge("approval", "sandbox", "independent policy", observed && p.approval, observed && !p.approval),
      ];
      break;
    }
    case "eval": {
      const rates = observed ? result.stats : null;
      nodes = [
        node(
          "trials",
          "Observed outcomes",
          "flask",
          [`${p.passed} pass · ${p.failed} fail`, `${p.errors} API errors`],
          "Scored outcomes and API failures are different evidence. These are scripted observations.",
          "violet",
        ),
        node(
          "any",
          "pass@k",
          "sample",
          rates
            ? [`Sample k = ${p.k}`, rates[1].value, `Scored n = ${+p.passed + +p.failed}`]
            : ["Pick k scored attempts", "Does any one pass?"],
          "pass@k estimates the chance that at least one of k sampled scored attempts succeeds.",
          "blue",
        ),
        node(
          "all",
          "pass^k",
          "sample",
          rates
            ? [`Sample k = ${p.k}`, rates[2].value, "Same scored denominator"]
            : ["Pick k scored attempts", "Do all of them pass?"],
          "pass^k asks for every sampled attempt to pass. It measures consistency rather than one success.",
          "green",
        ),
      ];
      nodes[0].tiles = [
        ...Array(+p.passed).fill("pass"),
        ...Array(+p.failed).fill("fail"),
        ...Array(+p.errors).fill("error"),
      ];
      edges = [
        edge("trials", "any", "one success is enough", observed),
        edge("any", "all", "change the question", observed),
      ];
      break;
    }
    case "subagents": {
      layout = "fork";
      const tasks = observed ? result.tasks : simulate(id, p).tasks;
      const time = options.time ?? (observed ? result.total : 0);
      const stateAt = (task) =>
        !observed ? "idle" : time >= task.end ? "complete" : time >= task.start ? "active" : "idle";
      nodes = [
        node(
          "task",
          "Parent run",
          "sheet",
          [`Worker limit: ${p.workers}`, "Read A + B, then compare"],
          "A worker limit permits concurrency; it does not remove the task's data dependencies.",
          "violet",
        ),
        node(
          "a",
          "Read source A",
          "book",
          [`t = ${tasks[0].start} → ${tasks[0].end}`, "Duration: 2 units"],
          "Reading A is independent of reading B. It can overlap when another worker is available.",
          "blue",
          stateAt(tasks[0]),
        ),
        node(
          "b",
          "Read source B",
          "book",
          [`t = ${tasks[1].start} → ${tasks[1].end}`, "Duration: 3 units"],
          "Reading B takes longer in this illustrative scenario. Comparison needs its result too.",
          "amber",
          stateAt(tasks[1]),
        ),
        node(
          "join",
          "Compare A + B",
          "join",
          [
            `t = ${tasks[2].start} → ${tasks[2].end}`,
            observed && time < tasks[2].start ? "Waiting for both inputs" : "Both inputs required",
          ],
          "The join starts only after both reads finish. Two or four workers give the same five-unit finish.",
          "green",
          stateAt(tasks[2]),
        ),
      ];
      edges = [
        edge("task", "a", "read A", observed && time >= tasks[0].start),
        edge("task", "b", "read B", observed && time >= tasks[1].start),
        edge("a", "join", "A ready", observed && time >= tasks[0].end),
        edge("b", "join", "B ready", observed && time >= tasks[1].end),
      ];
      break;
    }
    case "mcp": {
      const offered = observed ? result.lists[1].items : [];
      nodes = [
        node(
          "server",
          p.source === "local" ? "Ordinary function registrations" : "MCP server capabilities",
          "server",
          ["echo · write_file", "+ weather (new)"],
          "The host can register many tools without loading every schema into model context. Tool transport does not determine schema cost.",
          "violet",
        ),
        node(
          "registry",
          "Registry snapshot",
          "archive",
          observed
            ? [
                p.refresh ? "Discovery refreshed" : "Old discovery snapshot",
                p.refresh ? "weather discovered" : "weather not discovered",
              ]
            : ["When was it refreshed?"],
          "Refresh the host catalog, then preserve current permission and defer unused schemas. Metadata discovery and model-context loading are separate.",
          "blue",
          observed && p.refresh ? "complete" : "idle",
        ),
        node(
          "request",
          "Request.tools",
          "envelope",
          observed ? offered : ["Which tools make the trip?"],
          "Only loaded tools can be called here. Search can select a permitted tool for the next request; it cannot override an echo-only restriction. This adapter changes its tools array and makes no cache-hit claim.",
          "green",
          observed ? (offered.includes("weather") ? "complete" : "blocked") : "idle",
        ),
      ];
      edges = [
        edge("server", "registry", "refresh discovery", observed && p.refresh, observed && !p.refresh),
        edge("registry", "request", p.scope === "narrow" ? "echo-only selection" : "select tools", observed),
      ];
      break;
    }
    case "context": {
      const editor = p.role === "editor";
      nodes = [
        node(
          "identity",
          editor ? "Bo · editor" : "Ada · viewer",
          "person",
          [`context.role = ${p.role}`],
          "The application supplies identity and permissions as run context; the model does not assign them.",
          "violet",
        ),
        node(
          "shared",
          "Shared base state",
          "server",
          ["read_file", "write_file", "Base registry unchanged"],
          "A hook derives the request's registry without mutating this shared base.",
          "blue",
        ),
        node(
          "request",
          "Derived Request",
          "filter",
          observed ? result.payload.offered_tools : ["Which tools get offered?"],
          "The request hook narrows tools using run context. Context itself is not stored as a conversation entry.",
          "green",
          observed ? "complete" : "idle",
        ),
      ];
      layout = "merge";
      edges = [
        edge("identity", "request", "run context", observed),
        edge("shared", "request", "copy + narrow", observed),
      ];
      break;
    }
    case "output": {
      const count = observed ? Math.min(+p.maxTurns, 3) : 0;
      const valid = !!result?.output;
      nodes = [
        node(
          "answer",
          "Assistant content",
          "sheet",
          count
            ? [
                ["Ada is a viewer.", '{"name":"Ada"}', '{"name":"Ada",', '"role":"viewer"}'][count - 1],
                ...(count === 3 ? ['"role":"viewer"}'] : []),
              ]
            : ["Name and role requested", "What comes back?"],
          "Model content can be prose, malformed data, or a valid object. Requesting a schema is not proof.",
          "blue",
        ),
        node(
          "check",
          "Runtime validation",
          "filter",
          observed
            ? [
                valid ? "Both required fields present" : count === 1 ? "Not JSON" : "Required role missing",
                valid ? "Schema check passes" : "Append a correction notice",
              ]
            : ["name: string", "role: viewer | editor"],
          "Rejected answers and their correction notices stay in history. Repair consumes the same bounded budget.",
          "amber",
          observed ? (valid ? "complete" : "blocked") : "idle",
        ),
        node(
          "published",
          "run.output",
          "file",
          [observed ? (valid ? "Ada · viewer" : "run.output = null") : "Published only after validation"],
          "The runtime exposes output only after validation. It can run out of turns before that happens.",
          "green",
          valid ? "complete" : "idle",
        ),
      ];
      edges = [
        edge("answer", "check", "validate the answer", observed),
        edge("check", "published", valid ? "publish" : "repair or stop", valid, observed && !valid),
      ];
      break;
    }
    case "memory": {
      const person = p.person === "ada" ? "Ada" : "Bo";
      nodes = [
        node(
          "ada",
          "Scope: ada",
          "locker",
          memory.scopes.ada.length ? memory.scopes.ada.slice(-2).map((f) => `#${f.id} ${f.text}`) : ["No saved facts"],
          "Ada's saved facts have stable identities and belong only to Ada's scope.",
          "violet",
          observed && p.person === "ada" ? "active" : "idle",
        ),
        node(
          "bo",
          "Scope: bo",
          "locker",
          memory.scopes.bo.length ? memory.scopes.bo.slice(-2).map((f) => `#${f.id} ${f.text}`) : ["No saved facts"],
          "Switching people selects a different scope. Deleting a fact does not reuse its identifier.",
          "blue",
          observed && p.person === "bo" ? "active" : "idle",
        ),
        node(
          "request",
          `Request for ${person}`,
          "envelope",
          observed
            ? [
                result.facts.length ? `${result.facts.length} scoped fact(s) added` : "No memory text added",
                "Fresh conversation",
              ]
            : ["Which scope is selected?", "Fresh conversation"],
          "A memory hook can add scoped facts to a fresh request. Sample facts here live only in this tab.",
          "green",
          observed ? "complete" : "idle",
        ),
      ];
      edges = [
        edge("ada", "request", "Ada's scope", observed && p.person === "ada"),
        edge("bo", "request", "Bo's scope", observed && p.person === "bo"),
      ];
      layout = "merge";
      break;
    }
  }
  return {
    id,
    title: story.title,
    caption:
      mode === "story"
        ? story.frames[frame][1]
        : mode === "question"
          ? story.prompt
          : observed
            ? id === "loop" && cursor < result.events.length
              ? `Event ${cursor}: ${result.events[Math.max(0, cursor - 1)].text}. ` +
                "Only revealed events appear in this picture."
              : result.note
            : "Inspect the parts, then run the experiment to reveal the flow.",
    nodes,
    edges,
    layout,
    observed,
    settings: p,
    result,
    cursor,
  };
}

export function renderScene(id, options = {}) {
  const model = sceneModel(id, options);
  const spec = engineeringSpec(model, options);
  const mode = options.mode || "question";
  const frame = options.frame || 0;
  const selected = options.part || model.nodes[0].id;
  const part = model.nodes.find((n) => n.id === selected) || model.nodes[0];
  // A walkthrough keeps one box for all its states: the figure's tallest height, and every caption in one stacked cell.
  const states = mode === "story" ? stories[id].frames.map((_, i) => sceneModel(id, { ...options, frame: i })) : [model];
  const minHeight = Math.max(...states.map((state, i) => engineeringHeight(state, { ...options, frame: mode === "story" ? i : frame })));
  const label = (i) =>
    mode === "question"
      ? "The question in this system"
      : mode === "story"
        ? `State ${i + 1}: ${stories[id].frames[i][0]}`
        : "Current observation";
  return `<figure class="visual-scene engineering-figure" data-visual="${id}" data-scene-mode="${mode}">
    <figcaption class="scene-heading"><h2>${escape(stories[id].title)}</h2>
      <div class="diagram-actions"><button data-action="diagram-expand">Expand diagram</button>
        <button data-action="diagram-download">Save SVG</button></div></figcaption>
    ${
      mode === "story"
        ? `<div class="scene-frames" role="group" aria-label="Mechanism walkthrough states">
      ${stories[id].frames
        .map(
          ([label], i) => `<button data-action="scene-frame" data-frame="${i}"
        aria-pressed="${i === frame}"><span>0${i + 1}</span>${escape(label)}</button>`,
        )
        .join("")}</div>`
        : ""
    }
    <div class="engineering-viewport" tabindex="0"
      aria-label="${escape(spec.kind)}; scroll to inspect at full resolution">
      ${renderEngineering(model, { ...options, minHeight })}</div>
    <p class="diagram-pan-hint">Scroll to inspect · Expand for a larger view · Select a component for its contract</p>
    <div class="scene-caption text-stack" data-hold="caption">${states
      .map(
        (state, i) =>
          `<p class="${mode === "story" && i !== frame ? "is-off" : ""}"><span>${escape(label(i))}</span>${escape(state.caption)}</p>`,
      )
      .join("")}</div>
    <div class="scene-parts" role="group" aria-label="Inspect component contracts">
      ${model.nodes
        .map(
          (n) => `<button data-action="scene-part" data-part="${n.id}" data-place="${mode}"
        aria-pressed="${part.id === n.id}">${escape(n.title)}</button>`,
        )
        .join("")}</div>
    <div class="scene-inspection text-stack">${model.nodes
       .map(
         (n) =>
           `<p class="${n.id === part.id ? "" : "is-off"}"><strong>${escape(n.title)}</strong>${escape(n.detail)}</p>`,
       )
       .join("")}</div>
    ${
      mode === "live" && id === "subagents" && model.observed
        ? `<div class="scene-time" role="group"
      aria-label="Inspect the dependency schedule"><span>Inspect time</span>
      ${[...new Set([0, ...model.result.tasks.flatMap((t) => [t.start, t.end])])]
        .sort((a, b) => a - b)
        .map(
          (t) =>
            `<button data-action="scene-time" data-time="${t}"
        aria-pressed="${(options.time ?? model.result.total) === t}">
        t = ${t}</button>`,
        )
        .join("")}</div>`
        : ""
    }
    <details class="diagram-description"><summary>Read the diagram's state as text</summary>
      ${model.nodes
        .map(
          (n) => `<p><strong>${escape(n.title)}</strong>
        ${n.items.map(escape).join(" · ")}</p>`,
        )
        .join("")}
    </details>
  </figure>`;
}
