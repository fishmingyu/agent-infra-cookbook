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
    title: "A conversation across runs and a restart",
    prompt: "Three runs, the last one in a new process. Which of them can read the earlier messages?",
    frames: [
      ["No session", "Each run starts from its own message. Nothing is kept between runs."],
      ["A session, not saved", "The second run reads the session. After the restart nothing is left of it."],
      ["Saved and loaded", "The session is written to chat.json. The new process loads it and goes on."],
    ],
  },
  resume: {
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
      ["Full context", "History, tool schemas, and reserved output compete for a 20,000-unit window."],
      ["Compact view", "Summarize older history into a smaller reading view. The stored originals remain."],
      ["Output overflow", "Reserve 16,000 output units: even the smaller history view no longer fits."],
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
  hooks: {
    title: "A hook between a call and its handler",
    prompt: "The model proposes two writes. Follow each one from the proposal to its handler.",
    frames: [
      ["No hook", "Both proposed writes go straight to their handlers. config.env is overwritten."],
      ["A hook refuses one", "before_tool returns a reason for config.env. That call never reaches its handler."],
      ["The other runs", "drafts/plan.md is under drafts/. The hook returns None, and the handler runs."],
    ],
  },
  output: {
    title: "Validation before structured output publication",
    prompt: "The application needs a country and its population. Watch where an answer can be rejected and repaired.",
    frames: [
      ["A number is required", "Prose and a population written as text are rejected. The third answer is published."],
      ["A string is allowed", "The same text now matches the schema, so the second answer is published."],
      ["The right type", "An answer is published only when every value has the type its schema asks for."],
    ],
  },
  retrieval: {
    title: "From a handbook to two passages",
    prompt: "A handbook is larger than the window. Follow what reaches the request.",
    frames: [
      ["Paste it all", "The whole handbook goes into the system prompt. The request is larger than the window."],
      ["Save passages", "The handbook is split into passages, each saved under the lines it came from."],
      ["Search", "The model asks for passages. The best two enter the request, each with its key."],
    ],
  },
  revisions: {
    title: "The latest revision, then expiry and deletion",
    prompt: "A fact was updated, and the update expired. Follow which row a search can still return.",
    frames: [
      ["Current revision", "The Rust preference is the latest row of its key and has not expired."],
      ["It expires", "The latest row has expired. The Python row it replaced stays superseded."],
      ["It is forgotten", "A tombstone is the latest row. No revision of the key is returned."],
    ],
  },
  memory: {
    title: "Facts carried across sessions",
    prompt: "A new conversation starts with an empty session. Trace what else reaches its first request.",
    frames: [
      ["Save a fact", "A preference is saved in memory with its own id."],
      ["New session, no memory", "Without memory, the new conversation's request has none of it."],
      ["New session, with memory", "The saved fact is listed in the new request. The earlier messages are not."],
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
      sessions: [{ session: "none" }, { session: "memory" }, { session: "file" }],
      resume: [{ backend: "json" }, { backend: "json" }, { backend: "sqlite" }],
      compaction: [{ compact: false }, { compact: true }, { compact: true, output: 16000 }],
      safety: [{ approval: false }, { approval: true }, { approval: true, target: "inside" }],
      eval: [{ k: 1 }, { k: 3 }, { k: 3, errors: 3 }],
      subagents: [{ workers: 1 }, { workers: 2 }, { workers: 4 }],
      mcp: [
        { refresh: true, scope: "all", defer: false, found: false },
        { refresh: true, scope: "all", defer: true, found: false },
        { refresh: true, scope: "all", defer: true, found: true },
      ],
      hooks: [{ guard: false }, { guard: true }, { guard: true }],
      output: [{ populationType: "number" }, { populationType: "string" }, { populationType: "number" }],
      retrieval: [{ search: false }, { search: true }, { search: true }],
      memory: [{ memory: true }, { memory: false }, { memory: true }],
      revisions: [{ state: "live" }, { state: "expired" }, { state: "forgotten" }],
    };
    Object.assign(settings, changes[id]?.[frame]);
    if (id === "memory") memory = remember(newMemory(), "default", "Short answers, please.");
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
      const saved = p.session !== "none" && p.session !== "memory";
      nodes = [
        node(
          "disk",
          saved ? "chat.json" : p.session === "memory" ? "Session, never saved" : "No session",
          "database",
          observed ? (saved ? ["4 messages"] : ["Nothing on disk"]) : ["What outlives the process?"],
          "A session outlives its process only when it was written to disk.",
          "blue",
          observed ? (saved ? "complete" : "blocked") : "idle",
        ),
        node(
          "request",
          "Run 3's request",
          "envelope",
          observed
            ? [...(result.payload.run3.length > 1 ? [`${result.payload.run3.length - 1} earlier messages`] : []), "Double it."]
            : ["Double it.", "Earlier messages: ?"],
          "The new process builds its request from the session it loaded, then the new message.",
        ),
        node(
          "model",
          "Model API",
          "model",
          observed ? [saved ? "Answer: 16" : "Double what?"] : ["Which messages arrive?"],
          "The model receives this request's payload. The experiment uses a scripted answer.",
          "green",
          observed ? (saved ? "complete" : "blocked") : "idle",
        ),
      ];
      edges = [
        edge("disk", "request", observed ? (saved ? "load the session" : "nothing to load") : "open the session", observed && saved, observed && !saved),
        edge("request", "model", "send payload", observed),
      ];
      break;
    }
    case "resume": {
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
          [`History: ${Number(p.history).toLocaleString("en-US")} units`, observed ? "Original turns stay here" : "What will change here?"],
          "Compaction keeps original messages and appends a marker; it does not replace the stored record.",
          "violet",
        ),
        node(
          "bag",
          "model_view()",
          "bag",
          b
            ? [b.compacted ? "Summary + recent turns" : "Full history view", `History sent: ${b.view.toLocaleString("en-US")} units`]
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
                `${b.total.toLocaleString("en-US")} / ${b.window.toLocaleString("en-US")} units`,
                `Tools ${b.schemas.toLocaleString("en-US")} + output ${b.output.toLocaleString("en-US")}`,
                b.fits ? "Fits inside the window" : "Too large for the window",
              ]
            : ["Capacity: 20,000 units", "History + tools + output"],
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
    case "hooks": {
      const guard = p.guard !== false;
      nodes = [
        node(
          "call",
          "Proposed calls",
          "envelope",
          ["write_file config.env", "write_file drafts/plan.md"],
          "The model proposes calls. Nothing has run yet.",
        ),
        node(
          "hook",
          guard ? "Guard hook" : "No hook",
          "filter",
          observed
            ? guard
              ? ["config.env: refused", "drafts/plan.md: allowed"]
              : ["Nothing is checked"]
            : ["Which calls get through?"],
          "before_tool sees each call's name and arguments, and may return a reason that refuses it.",
          "green",
          observed ? (guard ? "complete" : "blocked") : "idle",
        ),
        node(
          "handler",
          "write_file handler",
          "file",
          observed ? result.payload.written : ["Which files change?"],
          "A handler runs only for a call that nothing refused.",
          "blue",
          observed ? "complete" : "idle",
        ),
      ];
      edges = [
        edge("call", "hook", "each call", observed),
        edge("hook", "handler", observed ? (guard ? "1 of 2 calls" : "2 of 2 calls") : "allowed calls", observed),
      ];
      break;
    }
    case "output": {
      const count = observed ? result.history.filter((m) => m.role === "assistant").length : 0;
      const valid = !!result?.output;
      const population = JSON.stringify(result?.output?.population);
      nodes = [
        node(
          "answer",
          "Assistant content",
          "sheet",
          count ? ['{"country":"France",', `"population":${population}}`] : ["Population requested", "What comes back?"],
          "Model content can be prose, malformed data, or a valid object. Requesting a schema is not proof.",
          "blue",
        ),
        node(
          "check",
          "Runtime validation",
          "filter",
          observed
            ? [
                valid ? `population is a ${p.populationType}` : "Wrong type for population",
                valid ? "Schema check passes" : "Append a correction notice",
              ]
            : ["country: string", `population: ${p.populationType}`],
          "Rejected answers and their correction notices stay in history. Repair consumes the same bounded budget.",
          "amber",
          observed ? (valid ? "complete" : "blocked") : "idle",
        ),
        node(
          "published",
          "run.output",
          "file",
          [observed ? (valid ? `France · ${population}` : "run.output = null") : "Published only after validation"],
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
    case "retrieval": {
      const search = p.search !== false;
      nodes = [
        node(
          "store",
          search ? "docs.sqlite" : "handbook.md",
          "database",
          ["3-4 · 6 · leave", "10-11 · expenses", "15-16 · remote work"],
          "The handbook, saved as passages. Each one keeps the lines it came from.",
          "violet",
          observed && search ? "active" : "idle",
        ),
        node(
          "request",
          "Next request",
          "envelope",
          observed
            ? [`${result.payload.passages.length} passages`, `${result.payload.total} of ${result.payload.window} units`]
            : ["How much is sent?"],
          "A passage enters a request only when it is pasted there or a search returns it.",
          "blue",
          observed ? (search ? "complete" : "blocked") : "idle",
        ),
        node(
          "model",
          "Model API",
          "model",
          observed ? [result.payload.answer ?? "Request refused"] : ["What can it answer?"],
          "The model answers from the passages in this request. The experiment uses a scripted answer.",
          "green",
          observed ? (search ? "complete" : "blocked") : "idle",
        ),
      ];
      edges = [
        edge("store", "request", search ? "search · limit=2" : "paste all", observed),
        edge("request", "model", "send", observed && search, observed && !search),
      ];
      break;
    }
    case "revisions": {
      const forgotten = p.state === "forgotten";
      const found = observed && result.payload.found.length > 0;
      nodes = [
        node(
          "archive",
          "facts.sqlite",
          "database",
          ["language r1 · Python", "language r2 · Rust · expires 20", ...(forgotten ? ["language r3 · deleted"] : [])],
          "Every save and every deletion appends a row. Nothing is updated in place.",
          "violet",
        ),
        node(
          "filter",
          "Latest, then eligible",
          "filter",
          observed
            ? [`latest: r${result.payload.latest}`, { live: "not expired", expired: "expired at 20", forgotten: "a tombstone" }[p.state] || "not expired"]
            : ["Which row is current?"],
          "A search takes the latest row of each key, then drops it if it has expired or was deleted.",
          "blue",
          observed ? (found ? "complete" : "blocked") : "idle",
        ),
        node(
          "result",
          "Search result",
          "envelope",
          observed ? (found ? ["language r2 · profile-v2"] : ["Nothing found"]) : ["What comes back?"],
          "A result carries its key, revision and source. An older revision never stands in.",
          "green",
          observed ? "complete" : "idle",
        ),
      ];
      edges = [
        edge("archive", "filter", "latest row per key", observed),
        edge("filter", "result", found ? "eligible" : "left out", found, observed && !found),
      ];
      break;
    }
    case "memory": {
      const on = p.memory !== false;
      const saved = memory.scopes.default;
      nodes = [
        node(
          "store",
          "memory.json",
          "locker",
          saved.length ? saved.slice(-2).map((f) => `#${f.id} ${f.text}`) : ["No saved facts"],
          "Saved facts have stable ids and outlive every conversation.",
          "violet",
          observed && on ? "active" : "idle",
        ),
        node(
          "session",
          "New session",
          "chat",
          ["0 earlier messages"],
          "A new conversation starts with an empty session.",
          "blue",
        ),
        node(
          "request",
          "Next request",
          "envelope",
          observed
            ? [result.facts.length ? `${result.facts.length} saved fact(s) added` : "No memory text added", "Fresh conversation"]
            : ["What reaches it?", "Fresh conversation"],
          "Memory adds the saved facts to a fresh request. Sample facts here live only in this tab.",
          "green",
          observed ? "complete" : "idle",
        ),
      ];
      edges = [
        edge("store", "request", "saved facts", observed && result.facts.length > 0, observed && !on),
        edge("session", "request", "messages", observed),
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
