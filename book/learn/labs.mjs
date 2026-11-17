import { expandedDefaults, expandedSimulate } from "./expanded-models.mjs";
// Deterministic teaching models. These never call a provider or execute a real tool.
import { asyncDefaults, compareAsync } from "./async-schedule.mjs";
import { durableDefaults, durableRecovery } from "./durable-model.mjs";

const row = (role, text, kind = "normal") => ({ role, text, kind });
const stat = (label, value) => ({ label, value: String(value) });
const n = (value) => Number(value).toLocaleString("en-US");

export const defaults = {
  ...expandedDefaults,
  durable: { ...durableDefaults },
  async: { ...asyncDefaults },
  messages: { history: true },
  system: { rule: "sentence" },
  tools: { execute: false, arguments: "valid" },
  loop: { maxTurns: 3 },
  stream: { wait: true },
  sessions: { session: "file" },
  resume: { backend: "sqlite", save: false },
  compaction: { history: 14000, output: 1000, compact: true },
  safety: { approval: false, target: "outside" },
  eval: { passed: 2, failed: 1, errors: 1, k: 3 },
  subagents: { workers: 2 },
  mcp: { refresh: false, scope: "all", defer: false, found: false, count: 100, source: "mcp" },
  hooks: { guard: true },
  output: { populationType: "number" },
  retrieval: { search: true },
  memory: { memory: true, text: "I prefer short answers." },
  revisions: { state: "live" },
};

export function loopTrace(maxTurns = 3) {
  const events = [row("USER", "Compute (2 + 3) + (4 + 5).")];
  let requests = 0;
  let calls = 0;
  let storedResults = 0;
  const request = (text) => {
    requests += 1;
    events.push(row(`MODEL ${requests}`, text, "model"));
  };
  const limit = () => {
    events.push(row("RUNTIME", "MaxTurnsExceeded · pending calls do not execute", "error"));
    return { events, requests, calls, storedResults, answer: null, limited: true };
  };
  request("Request add(2, 3) and add(4, 5)");
  if (requests === maxTurns) return limit();
  events.push(row("TOOL", "add(2, 3) → 5"), row("TOOL", "add(4, 5) → 9"));
  calls += 2;
  storedResults += 2;
  events.push(row("HISTORY", "Commit assistant + both tool results together", "saved"));
  request("Read 5 and 9. Request add(5, 9)");
  if (requests === maxTurns) return limit();
  events.push(row("TOOL", "add(5, 9) → 14"));
  calls += 1;
  storedResults += 1;
  events.push(row("HISTORY", "Commit the second complete tool batch", "saved"));
  request("Answer: (2 + 3) + (4 + 5) = 14");
  events.push(row("DONE", "Record the final answer. The loop stops.", "success"));
  return { events, requests, calls, storedResults, answer: 14, limited: false };
}

export function choose(n, k) {
  if (k < 0 || k > n) return 0;
  let result = 1;
  for (let i = 1; i <= k; i += 1) result = (result * (n - i + 1)) / i;
  return result;
}

export function evidence(passed, failed, k) {
  const n = passed + failed;
  if (n < k || n === 0) return { any: null, all: null, single: n ? passed / n : null };
  return { any: 1 - choose(failed, k) / choose(n, k), all: choose(passed, k) / choose(n, k), single: passed / n };
}

export function contextBudget(history, output, compact) {
  const window = 20000;
  const schemas = 2000;
  const threshold = window * 0.8;
  const before = history + schemas + output;
  // This scenario has older, summarizable history; keep a 3,000-unit view: a 1,000 summary and 2,000 of recent turns.
  const compacted = compact && before >= threshold && history > 3000;
  const view = compacted ? 3000 : history;
  const total = view + schemas + output;
  return { history, output, schemas, window, threshold, before, view, total, compacted, fits: total <= window };
}

export function schedule(workers) {
  const tasks =
    workers >= 2
      ? [
          { name: "Read source A", start: 0, end: 2 },
          { name: "Read source B", start: 0, end: 3 },
          { name: "Compare A + B", start: 3, end: 5 },
        ]
      : [
          { name: "Read source A", start: 0, end: 2 },
          { name: "Read source B", start: 2, end: 5 },
          { name: "Compare A + B", start: 5, end: 7 },
        ];
  return { tasks, total: tasks.at(-1).end };
}

export function newMemory() {
  return { nextId: 1, scopes: { default: [] } };
}

export function remember(memory, scope, text) {
  const value = text.trim();
  if (!value || text.length > 500) throw new Error("Use a nonempty fact of at most 500 characters.");
  if (memory.scopes[scope].length >= 50) throw new Error("Memory is full. Forget a fact first.");
  const fact = { id: memory.nextId, text: value };
  return {
    ...memory,
    nextId: memory.nextId + 1,
    scopes: { ...memory.scopes, [scope]: [...memory.scopes[scope], fact] },
  };
}

export function forget(memory, scope, id) {
  if (!memory.scopes[scope].some((fact) => fact.id === id)) throw new Error(`No fact has id ${id}.`);
  return { ...memory, scopes: { ...memory.scopes, [scope]: memory.scopes[scope].filter((f) => f.id !== id) } };
}

export function simulate(id, settings = {}, memory = newMemory()) {
  const p = { ...defaults[id], ...settings };
  if (id in expandedDefaults) return expandedSimulate(id, p);
  switch (id) {
    case "durable": {
      const recovery = durableRecovery(p);
      const { before, after } = recovery;
      return {
        recovery,
        tone: recovery.duplicate ? "error" : recovery.interrupted ? "note" : "success",
        title: recovery.duplicate
          ? "The replay-safe declaration was not true for this backend."
          : recovery.interrupted
            ? "Unknown effect: the journal conservatively stops replay."
            : recovery.cached
              ? "A saved result survives; the handler does not run again."
              : "Recovery can run this attempt.",
        note:
          "The journal and the external backend commit separately. request_id deduplicates input admission; " +
          "operation_id deduplicates effects only when the backend enforces it. This browser model does not kill a real process.",
        stats: [
          stat("Handler attempts", after.attempts),
          stat("Backend effects", after.effects),
          stat("Recovered result", after.result),
        ],
        payload: recovery,
        events: [
          row("ADMIT", "Commit job-41 once; a repeated request_id finds the same input.", "saved"),
          row(
            "INTENT",
            p.journal
              ? "Persist assistant call and original offered tools before dispatch."
              : "Conversation-only recovery has no tool intent journal.",
          ),
          row("EXIT", `Worker dies after: ${recovery.stages[p.crashAt - 1]}. Memory and stack are lost.`, "error"),
          row(
            "DISK",
            p.journal
              ? `attempts=${before.attempts}; saved result=${before.result}; published batch=${before.published}`
              : `No per-call journal. Published whole batch=${before.published}`,
          ),
          row("RECOVER", recovery.decision, recovery.interrupted ? "note" : "saved"),
          row(
            "BACKEND",
            `${after.effects} committed effect(s); ${p.backendKey ? "stable operation_id is enforced" : "no backend deduplication"}.`,
          ),
          row("HISTORY", "Only a complete assistant/tool batch enters the conversation.", "saved"),
        ],
      };
    }

    case "async": {
      const schedules = compareAsync(p);
      const focus = schedules.find((s) => s.mode === p.focus) || schedules[3];
      const alt = compareAsync({ ...p, order: p.order === "save-first" ? "fetch-first" : "save-first" });
      const alternate = alt.find((s) => s.mode === focus.mode);
      return {
        schedules,
        tone: "success",
        title: "Generation and execution are distinct resources.",
        note:
          "Synthetic durations on a shared time axis. Token-level interruption is a research model; " +
          "this repository's AsyncTools delivers completions at request boundaries. Cache hits and real latency are not measured.",
        stats: [
          stat("Selected makespan", focus.total.toFixed(2)),
          stat("LLM idle", focus.idle.toFixed(2)),
          stat("Opposite branch order", alternate.total.toFixed(2)),
        ],
        payload: {
          mode: focus.mode,
          generation_order: p.order,
          tasks: focus.tasks,
          deliveries: focus.deliveries,
          llm: focus.llm,
          executor: focus.executor,
        },
        events: [
          row("RESOURCE", "One sequential LLM decoder; concurrent function execution."),
          ...schedules.map((s) =>
            row(s.mode.toUpperCase(), `makespan ${s.total.toFixed(2)} · LLM idle ${s.idle.toFixed(2)}`),
          ),
          row("DEPENDENCY", "Send waits for PDF, style, and contacts to be received, not merely dispatched.", "saved"),
          row(
            "SCOPE",
            "No token stream, provider, actual cache, file, or network message is executed by this simulator.",
            "note",
          ),
        ],
      };
    }
    case "messages": {
      const payload = [
        ...(p.history
          ? [
              { role: "user", content: "My name is Ada." },
              { role: "assistant", content: "Hello, Ada." },
            ]
          : []),
        { role: "user", content: "What is my name?" },
      ];
      return {
        tone: p.history ? "success" : "note",
        title: p.history ? "The name is in the request." : "The name never reached this request.",
        note: p.history
          ? "The scripted model can ground its answer in the earlier user message."
          : "A real model might guess. This deterministic model says it has no evidence for a name.",
        stats: [stat("Messages sent", payload.length), stat("Earlier facts available", p.history ? 1 : 0)],
        payload,
        events: [
          row("CLIENT", `Send ${payload.length} messages`),
          row("MODEL", p.history ? "Your name is Ada." : "I do not have your name in this conversation.", "model"),
        ],
      };
    }
    case "system": {
      const changed = p.rule !== "sentence";
      const stored = [
        { role: "user", content: "What is a context window?" },
        { role: "assistant", content: "The text a model can read at once." },
        { role: "user", content: "And what is a token?" },
      ];
      const system = { role: "system", content: changed ? "Answer in French." : "Answer in one sentence." };
      return {
        tone: "success",
        title: changed ? "The new rule holds from this request." : "The same rule is sent again.",
        note: "The rule is not in the stored list. The request is built with the current rule at the front.",
        stats: [
          stat("Answer language", changed ? "French" : "English"),
          stat("Stored messages rewritten", 0),
          stat("System messages in the stored list", 0),
        ],
        payload: { request: [system, ...stored], stored_messages: stored },
        events: [
          ...(changed ? [row("APP", 'system = "Answer in French."', "note")] : []),
          row("CLIENT", `Send the rule and ${stored.length} messages`),
          row("MODEL", changed ? "Un morceau de mot que le modèle lit." : "A piece of a word the model reads.", "model"),
        ],
      };
    }
    case "tools": {
      const malformed = p.arguments === "invalid";
      const executes = p.execute && !malformed;
      const events = [row("MODEL", malformed ? 'add(arguments="not JSON")' : 'add(arguments={"a":2,"b":3})', "model")];
      if (!p.execute) events.push(row("RUNTIME", "Executor disabled. The proposal stays a proposal.", "note"));
      else if (malformed) events.push(row("REGISTRY", "ValueError: arguments are not a JSON object", "error"));
      else
        events.push(
          row("REGISTRY", "Resolve add. Decode object arguments."),
          row("HANDLER", "Python computes 2 + 3 → 5", "success"),
          row("RESULT", "tool_call_id=call_1 · content=5", "saved"),
        );
      return {
        tone: executes ? "success" : "note",
        title: executes ? "The handler ran once." : "No handler ran.",
        note: "The model’s structured output and the runtime’s execution are separate events.",
        stats: [stat("Handler executions", executes ? 1 : 0), stat("Tool results", p.execute ? 1 : 0)],
        events,
      };
    }
    case "loop": {
      const run = loopTrace(Number(p.maxTurns));
      return {
        ...run,
        tone: run.limited ? "note" : "success",
        title: run.limited ? "The budget ended before an answer." : "14. Now the model can answer.",
        note: run.limited
          ? "The last response’s tool calls do not execute. Earlier complete batches remain in history."
          : "Three model requests, three tool calls, and two complete tool batches produced a grounded final answer.",
        stats: [
          stat("Model requests", run.requests),
          stat("Tool calls executed", run.calls),
          stat("Recorded tool results", run.storedResults),
        ],
      };
    }
    case "stream": {
      const events = [row("FRAGMENT 1", '{"a": 2,'), row("FRAGMENT 2", ' "b": 3}')];
      if (p.wait)
        events.push(
          row("RESPONSE", "Normal finish. Complete call validates.", "saved"),
          row("HANDLER", "add(2, 3) → 5", "success"),
        );
      else events.splice(1, 0, row("EARLY ATTEMPT", "JSON parse error: the argument text is incomplete", "error"));
      return {
        tone: p.wait ? "success" : "note",
        title: p.wait ? "Display streamed. Execution waited." : "The early attempt had incomplete input.",
        note:
          "This experiment illustrates the failure of early execution; the Python runtime always " +
          "waits for a validated complete response.",
        stats: [stat("Fragments received", 2), stat("Successful handler executions", p.wait ? 1 : 0)],
        events,
      };
    }
    case "sessions": {
      const mode = ["none", "memory"].includes(p.session) ? p.session : "file";
      const first = [
        { role: "user", content: "Compute 2 + 3." },
        { role: "assistant", content: "5" },
      ];
      const second = [
        { role: "user", content: "Add 3 to that." },
        { role: "assistant", content: mode === "none" ? "Add 3 to what?" : "8" },
      ];
      const run2 = [...(mode === "none" ? [] : first), second[0]];
      const run3 = [...(mode === "file" ? [...first, ...second] : []), { role: "user", content: "Double it." }];
      const count = (n) => `${n} message${n === 1 ? "" : "s"}`;
      return {
        tone: mode === "file" ? "success" : "note",
        title:
          mode === "file"
            ? "The conversation goes on after the restart."
            : mode === "memory"
              ? "The session ended with its process."
              : "Each run starts from one message.",
        note:
          mode === "file"
            ? "save() wrote the session to chat.json, and the new process loaded it."
            : mode === "memory"
              ? "The second run read the session, but nothing wrote it to disk. The new process starts an empty one."
              : "A run without a session keeps nothing once it returns, in the same process or a new one.",
        stats: [
          stat("Messages in run 2's request", run2.length),
          stat("Messages in run 3's request", run3.length),
          stat("Messages in chat.json", mode === "file" ? 4 : 0),
        ],
        payload: { run2, run3 },
        events: [
          row("RUN 2", `${count(run2.length)} · ${second[1].content}`, "model"),
          row("PROCESS", "The app closes; a new process starts", "note"),
          row("RUN 3", `${count(run3.length)} · ${mode === "file" ? "16" : "Double what?"}`, "model"),
        ],
      };
    }
    case "resume": {
      const saved = p.backend === "sqlite" || p.save;
      return {
        tone: saved ? "success" : "note",
        title: saved ? "The completed tool batch survives." : "The file changed. The execution record did not survive.",
        note: saved
          ? "A resumed request can use the recorded result. It does not automatically replay that " +
            "call; idempotency is still a separate concern."
          : "After a process exit, an unsaved JSON snapshot has no record of this effect. A new " +
            "execution can repeat it.",
        stats: [
          stat("External effects", 1),
          stat("Durable tool results", saved ? 1 : 0),
          stat("Automatic tool replay", 0),
        ],
        events: [
          row("TOOL", "Append one line to the external file", "success"),
          row(
            "SESSION",
            saved ? "Save assistant + tool result" : "Keep batch in memory; no JSON save()",
            saved ? "saved" : "note",
          ),
          row("PROCESS", "Connection fails; process exits", "error"),
          row(
            "REOPEN",
            saved
              ? "Restore the completed batch; resume the unanswered request"
              : "The saved snapshot cannot prove this tool completed",
            saved ? "saved" : "note",
          ),
        ],
        payload: saved
          ? [
              { role: "assistant", tool_calls: [{ id: "c1", name: "append_line" }] },
              { role: "tool", tool_call_id: "c1", content: "appended" },
            ]
          : [],
      };
    }
    case "compaction": {
      const budget = contextBudget(Number(p.history), Number(p.output), p.compact);
      return {
        budget,
        tone: budget.fits ? "success" : "note",
        title:
          budget.compacted && !budget.fits
            ? "The smaller view still exceeds its window."
            : budget.compacted
              ? "A smaller view leaves room to answer."
              : budget.fits
                ? "This request fits without a summary."
                : "The planned request exceeds its window.",
        note:
          "Illustrative token units: the stored history stays intact. This scenario assumes an " +
          "older turn can be summarized; not every oversized request is compactable.",
        stats: [
          stat("Stored history", n(budget.history)),
          stat("History sent", n(budget.view)),
          stat("Total / window", `${n(budget.total)} / ${n(budget.window)}`),
        ],
        events: [
          row("CHECK", `${n(budget.before)} total units; compact at ${n(budget.threshold)}`),
          ...(budget.compacted
            ? [
                row("SESSION", "Retain originals. Append compaction marker.", "saved"),
                row("VIEW", "Summary + recent whole turns → 3,000 units"),
              ]
            : []),
          row(
            "REQUEST",
            `${n(budget.view)} history + ${n(budget.schemas)} tools + ${n(budget.output)} output`,
            budget.fits ? "success" : "error",
          ),
        ],
      };
    }
    case "safety": {
      const outside = p.target === "outside";
      const allowed = p.approval && !outside;
      return {
        tone: allowed ? "success" : "note",
        title: !p.approval
          ? "Approval refused: the call never starts."
          : outside
            ? "Approved to start. Sandbox still refuses the write."
            : "Both boundaries permit this workspace write.",
        note:
          "No real command or file write happens here. This shows a correctly configured isolating " +
          "sandbox, not the weaker LocalSandbox backend.",
        stats: [
          stat("User approval", p.approval ? "Granted" : "Withheld"),
          stat("Target", outside ? "Outside workspace" : "Inside workspace"),
          stat("Effects permitted", allowed ? 1 : 0),
        ],
        events: [
          row("PAGE", "Untrusted content requests a file write", "note"),
          row("MODEL", `Propose write to ${outside ? "outside-workspace/secret" : "drafts/note.txt"}`, "model"),
          row(
            "APPROVAL",
            p.approval ? "Granted; sandbox policy remains unchanged" : "Rejected before process start",
            p.approval ? "saved" : "error",
          ),
          ...(p.approval
            ? [
                row(
                  "SANDBOX",
                  outside ? "Write denied by filesystem policy" : "Write allowed within workspace",
                  allowed ? "success" : "error",
                ),
              ]
            : []),
        ],
      };
    }
    case "eval": {
      const passed = Number(p.passed),
        failed = Number(p.failed),
        errors = Number(p.errors),
        k = Number(p.k);
      const rates = evidence(passed, failed, k);
      const percent = (n) => (n === null ? "Not enough trials" : `${Math.round(n * 100)}%`);
      return {
        tone: "success",
        title: "The same trials answer different questions.",
        note:
          "Scripted outcomes illustrate the evaluation metrics; they provide no evidence about a " +
          "live model. API errors are visible but excluded from the scored denominator.",
        stats: [
          stat("pass@1", percent(rates.single)),
          stat(`pass@${k} · at least one`, percent(rates.any)),
          stat(`pass^${k} · all`, percent(rates.all)),
        ],
        trials: [...Array(passed).fill("passed"), ...Array(failed).fill("failed"), ...Array(errors).fill("error")],
        events: [
          row("SCORED", `${passed} passed + ${failed} failed = ${passed + failed} scored trials`),
          row("ERRORS", `${errors} API errors reported separately`, errors ? "note" : "normal"),
          row("EVIDENCE", `At least one succeeds: ${percent(rates.any)}. All succeed: ${percent(rates.all)}.`, "saved"),
        ],
      };
    }
    case "subagents": {
      const plan = schedule(Number(p.workers));
      return {
        ...plan,
        tone: "success",
        title:
          Number(p.workers) > 2
            ? "Extra workers cannot remove the dependency."
            : "The comparison waits for both reads.",
        note:
          "Illustrative time units. A and B are independent; comparing them depends on both. More " +
          "workers do not imply fewer model tokens.",
        stats: [
          stat("Worker limit", p.workers),
          stat("Finish time", `${plan.total} units`),
          stat("Tasks completed", 3),
        ],
        events: plan.tasks.map((task) =>
          row("TASK", `${task.name}: starts at ${task.start}, ends at ${task.end}`, "saved"),
        ),
      };
    }
    case "mcp": {
      const initial = ["echo", "write_file"];
      const server = [...initial, "weather"];
      const permitted = p.scope === "narrow" ? ["echo"] : p.refresh ? server : initial;
      const registry = p.defer
        ? ["echo", "find_tools", ...(p.found && permitted.includes("weather") ? ["weather"] : [])]
        : permitted;
      const catalog = Number(p.count);
      const allowed = p.scope === "narrow" ? 1 : catalog - (p.refresh ? 0 : 1);
      const loaded = p.defer ? registry.length : allowed;
      const available = registry.includes("weather");
      return {
        tone: available ? "success" : "note",
        title: available
          ? "weather reaches the next model request."
          : p.scope === "narrow"
            ? "The deliberate restriction is preserved."
            : p.defer && p.refresh
              ? "weather stays deferred until tool search finds it."
              : "The client still holds the old snapshot.",
        note:
          "Schema preloading costs the same for local functions and MCP-adapted tools. Counts and 64 units per schema " +
          "are synthetic. This Chat Completions adapter changes request.tools; it does not measure cache hits.",
        data: { catalog, loaded, units: loaded * 64, eagerUnits: allowed * 64 },
        stats: [
          stat("Loaded schemas", loaded),
          stat("Schema context · illustrative units", loaded * 64),
          stat("weather callable", available ? "Yes" : "No"),
        ],
        lists: [
          { label: "Example catalog entries · not the full catalog", items: server },
          { label: "Next request · representative names", items: registry },
        ],
        events: [
          row(
            "SOURCE",
            p.source === "mcp" ? "MCP tools/list + change notification" : "Ordinary function registrations",
          ),
          row(
            "CLIENT",
            p.refresh ? "Fetch the current tool list" : "No registry refresh",
            p.refresh ? "saved" : "note",
          ),
          row(
            "LOADING",
            p.defer
              ? "Keep echo and find_tools resident; load selected schemas on demand"
              : "Preload every permitted schema",
          ),
          row("REQUEST", `${loaded} schemas; example names = [${registry.join(", ")}]`, available ? "success" : "note"),
        ],
      };
    }
    case "hooks": {
      const guard = p.guard !== false;
      const written = guard ? ["drafts/plan.md"] : ["config.env", "drafts/plan.md"];
      return {
        tone: guard ? "success" : "note",
        title: guard ? "The hook refused the write to config.env." : "Both proposed writes ran.",
        note: guard
          ? "before_tool returned a reason for the call outside drafts/. The line before_request added went " +
            "out with each request and was never stored."
          : "With hooks=[] nothing runs before a request or around a tool call.",
        stats: [stat("Writes proposed", 2), stat("Writes that ran", written.length), stat("Hook lines stored", 0)],
        payload: {
          written,
          system: `You manage files.${guard ? " Today is Friday." : ""}`,
          stored_messages: [
            { role: "user", content: "Check the config, then move the plan to Monday." },
            { role: "assistant", content: "write_file(config.env) · write_file(drafts/plan.md)" },
            { role: "tool", content: guard ? "Refused: only files under drafts/ may be written" : "wrote config.env" },
            { role: "tool", content: "wrote drafts/plan.md" },
          ],
        },
        events: [
          row("MODEL", "Propose write_file for config.env and drafts/plan.md", "model"),
          row("HOOK", guard ? "before_tool refuses config.env" : "No hook checks the calls", guard ? "saved" : "note"),
          row("TOOL", `Wrote ${written.join(", ")}`, guard ? "success" : "note"),
        ],
      };
    }
    case "output": {
      // The schema's type for population decides which of the three scripted answers is the first to pass.
      const type = p.populationType === "string" ? "string" : "number";
      const answers = [
        "France has about 68 million people.",
        '{"country":"France","population":"68 million"}',
        '{"country":"France","population":68000000}',
      ];
      const problems = ["the answer is not JSON", "$.population should be number, not string"];
      const count = type === "string" ? 2 : 3;
      const events = [];
      const history = [];
      for (let i = 0; i < count; i += 1) {
        events.push(row(`MODEL ${i + 1}`, answers[i], "model"));
        history.push({ role: "assistant", content: answers[i] });
        if (i < count - 1) {
          events.push(row("NOTICE", problems[i] + ". Answer again with only the JSON.", "note"));
          history.push({ role: "notice", content: problems[i] });
        }
      }
      const output = JSON.parse(answers[count - 1]);
      return {
        tone: "success",
        title:
          type === "string"
            ? "The second answer matches a schema that asks for a string."
            : "The third answer matches. Now output is available.",
        note:
          "The provider’s response_format does not replace the runtime’s check. Rejected answers " +
          "and their notices remain in history.",
        output,
        history,
        stats: [
          stat("Model requests", count),
          stat("Rejected answers", count - 1),
          stat("run.output", "Validated object"),
        ],
        events,
        payload: {
          output_schema: {
            type: "object",
            required: ["country", "population"],
            properties: {
              country: { type: "string" },
              population: { type },
            },
            additionalProperties: false,
          },
          "run.output": output,
        },
      };
    }
    case "retrieval": {
      const search = p.search !== false;
      const keys = ["handbook.md:3-4", "handbook.md:6", "handbook.md:10-11", "handbook.md:15-16"];
      const passages = search ? keys.slice(0, 2) : keys;
      const total = search ? 12880 : 22640;
      return {
        tone: search ? "success" : "note",
        title: search ? "Two passages answer the question." : "The whole handbook does not fit.",
        note: search
          ? "The search returned the two best-ranked passages with their keys. The other two stayed in the store."
          : "Every passage is in the system prompt, and the request is larger than the window.",
        stats: [
          stat("Passages in the request", passages.length),
          stat("Request units", total),
          stat("Window", 20000),
          stat("Answer names its passage", search ? "yes" : "no"),
        ],
        payload: { passages, total, window: 20000, answer: search ? "20 days a year (handbook.md:3-4)." : null },
        events: [
          row("APP", search ? "Save 4 passages and offer search_knowledge" : "Put the handbook in the system prompt"),
          row(
            search ? "TOOL" : "PROVIDER",
            search ? "Return handbook.md:3-4 and handbook.md:6" : "context length exceeded",
            search ? "saved" : "error",
          ),
          row("MODEL", search ? "20 days a year (handbook.md:3-4)." : "No answer", search ? "model" : "note"),
        ],
      };
    }
    case "memory": {
      const on = p.memory !== false;
      const facts = on ? memory.scopes.default : [];
      return {
        tone: facts.length ? "success" : "note",
        title: !on
          ? "Without memory, the new conversation starts with nothing."
          : facts.length
            ? "The saved facts reach this new request."
            : "No fact is saved yet.",
        note:
          "Sample facts live only in this tab’s simulation. A new conversation does not delete saved facts, " +
          "and it holds none of the earlier messages.",
        stats: [
          stat("Facts in memory", memory.scopes.default.length),
          stat("Facts in this request", facts.length),
          stat("Earlier messages in this request", 0),
          stat("Next fresh id", memory.nextId),
        ],
        facts,
        events: [
          row("SESSION", "A new conversation starts with an empty session"),
          row(
            "MEMORY",
            !on
              ? "No memory: nothing is listed"
              : facts.length
                ? facts.map((f) => `[${f.id}] ${f.text}`).join("\n")
                : "No fact is saved yet",
            facts.length ? "saved" : "note",
          ),
          row("REQUEST", `The request lists ${facts.length} saved fact${facts.length === 1 ? "" : "s"}`, "success"),
        ],
      };
    }
    case "revisions": {
      const state = ["expired", "forgotten"].includes(p.state) ? p.state : "live";
      const found = state === "live" ? [{ key: "language", revision: 2, text: "Use Rust examples.", source: "profile-v2" }] : [];
      return {
        tone: found.length ? "success" : "note",
        title: found.length ? "The current revision is found, with its source." : "Nothing is found, and the older revision stays superseded.",
        note: {
          live: "The Rust row is the latest of its key and holds until time 20.",
          expired: "The latest row expired at 20. The Python row it superseded is not reconsidered.",
          forgotten: "A tombstone is the latest row of the key, so no revision of it is returned.",
        }[state],
        stats: [
          stat("Rows in the archive", state === "forgotten" ? 4 : 3),
          stat("Facts found", found.length),
          stat("Older revisions returned", 0),
        ],
        payload: { found, latest: state === "forgotten" ? 3 : 2, revived: false },
        events: [
          row("STORE", `Latest row of the key: language r${state === "forgotten" ? 3 : 2}`),
          row(
            "FILTER",
            { live: "expires 20 > now 10: it stays", expired: "expires 20 ≤ now 30: it is out", forgotten: "deleted: it is out" }[state],
            found.length ? "saved" : "note",
          ),
          row("RESULT", found.length ? "language r2 · profile-v2" : "Nothing found", found.length ? "success" : "note"),
        ],
      };
    }
    default:
      throw new Error(`Unknown learning experiment: ${id}`);
  }
}
