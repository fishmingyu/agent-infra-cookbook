import { recorder } from "./film-kit.mjs";

// The player draws the code once, so it is the same under every setting.
const DURABLE_CODE = [
  'session.submit("job-41", prompt)',
  "session.begin(response.message, tools)",
  "def claim(call):  # before every call",
  "    if row.result: return row.result",
  "    if row.attempts and not replay_safe:",
  '        return Interrupted("effect is unknown")',
  "    row.attempts += 1      # then the handler runs",
  "session.record(call, result); add_items(batch)",
];

// replay: "never" declares nothing; "keyed" declares record_order replay-safe over a backend that
// deduplicates operation_id; "unkeyed" makes the same declaration over a backend that does not.
function durableFilm({ replay = "never" } = {}) {
  const safe = replay !== "never";
  const keyed = replay !== "unkeyed";
  const journal = [];
  const backend = [];
  let worker = "worker 1";
  let attempts = 0;
  let result = "no result";
  const f = recorder(() => ({
    value: `${backend.length} order${backend.length === 1 ? "" : "s"}`,
    label: "at the backend for #41",
    over: backend.length > 1,
    detail: `${worker} · attempts ${attempts} · ${result}`,
  }));
  f.bars.journal = journal;
  f.bars.backend = backend;

  f.phase("Admit, then intend", "The input and the call are on disk before anything runs. A second submit of job-41 will find this input, not add one.");
  journal.push(f.segment("you", "job-41 + user", 1));
  f.event("you", 'submit("job-41", "Record order #41.")', "The input and its request_id commit together. Repeating the id later returns this admission.", {
    seen: true,
    line: 0,
    size: "+1 input",
  });
  f.event("loop", "resume(agent) → request #1", "resume() wires the session and its checkpoint into the agent's loop. Opening the file ran nothing.");
  f.event("model", 'record_order(operation_id="order-41")', "One call, with a key the backend can use to recognise a repeat.");
  journal.push(f.segment("session", "b1 intent", 1));
  f.event("session", `begin · batch b1 · call_1 replay_safe=${Number(safe)}`, "The assistant message and offered schemas are stored before any handler. replay_safe is frozen as admitted.", {
    tag: "journal",
    line: 1,
    size: "+2 rows",
  });

  f.phase("Crash in the window", "The backend committed the order, but its result died with the worker. The journal and the backend are two transactions.");
  attempts = 1;
  const attempt = f.segment("session", "attempts 1", 1);
  journal.push(attempt);
  f.event("session", "claim(call_1) · attempts 0 → 1", "The attempt commits before the handler starts. From here on, an effect may have happened.", {
    tag: "journal",
    line: 6,
  });
  backend.push(f.segment("tool", "order-41", 1));
  f.event(
    "tool",
    keyed ? 'INSERT OR IGNORE "order-41" · committed' : "INSERT order #41 · row 1 · committed",
    keyed
      ? "The backend stores the order under its operation_id, in its own transaction. The journal knows nothing of it."
      : "This backend keeps no key: every insert is a new order. It commits in its own transaction.",
    { tag: "backend", line: 6, size: "+1 order" },
  );
  const memory = f.segment("tool", "result", 1, { pending: true });
  journal.push(memory);
  f.event("tool", '→ {"recorded": true} · in memory only', "The result exists only in the worker's memory until record() commits it.", { tag: "handler", line: 6 });
  journal.splice(journal.indexOf(memory), 1);
  worker = "no worker";
  f.event("error", "worker exits · os._exit(17) before record()", "No finally block or close runs. The stack and the result in memory are gone; both files stay.", {
    tag: "worker",
  });
  f.event("session", "record(call_1, result) · never commits", "Nothing on disk says the order happened. An attempt without a result is all the journal holds.", {
    tag: "journal",
    line: 7,
    skipped: true,
  });

  f.phase("Reopen the same file", "Opening reads state and runs nothing. The repeated request_id finds the admitted input; pending() finds batch b1.");
  worker = "worker 2";
  f.event(
    "runtime",
    safe ? 'DurableSession(path, replay_safe=["record_order"])' : 'DurableSession(path, replay_safe=[])',
    "A new process opens the same file. Opening validates the stored intent but executes no tool.",
  );
  f.event("you", 'submit("job-41", …) → status "pending"', "The same request_id returns the existing admission. No second user message is stored.", { line: 0 });
  f.event("session", "pending() → b1 · attempts 1 · no result", "On disk: the intent and one attempt. Whether the order happened is not on disk.", { tag: "journal" });
  f.event("loop", "recovery: schemas match · finish b1", "Recovery rebuilds current policy and stops if a schema changed. It sends no model request.");

  if (!safe) {
    f.phase("Report the unknown", "Without replay consent, a missing result becomes Interrupted. The handler does not run again; the backend keeps one order.");
    f.event("loop", "claim(call_1) · attempts 1 · not replay-safe", "An attempt without a result, and record_order was never declared replay-safe. Running it again could repeat the order.", {
      line: 4,
    });
    result = "Interrupted";
    journal.push(f.segment("error", "Interrupted", 1));
    f.event("error", 'Interrupted · "the external effect is unknown"', "Recorded as the call's result. The journal does not infer success from its own state.", { line: 5 });
    f.event("tool", 'record_order("order-41") · not called again', "No second attempt, so no second order, whatever the backend does with keys.", { line: 5, skipped: true });
    journal.push(f.segment("session", "history +2", 2));
    f.event("session", "add_items · publish b1 with its result", "The call and its result enter history together, and b1 is marked published.", {
      tag: "journal",
      line: 7,
      size: "+2 msgs",
    });
    f.event("model", '"Interrupted; inspect the backend."', "The model tells you the effect is unknown. Someone must check the backend before retrying.", { seen: true });
    return { id: "durable", code: DURABLE_CODE, phases: f.phases };
  }

  f.phase(
    keyed ? "Replay the same intent" : "Replay without a key",
    keyed
      ? "Replay-safe then and now, so the call runs again with the same operation_id. The backend returns the order it already has."
      : "replay_safe is a promise about the handler and its backend. This backend keeps no key, so the replay adds a second order.",
  );
  f.event("loop", "claim(call_1) · attempts 1 · replay-safe", "Declared replay-safe at admission and still now, within max_attempts=3, so the original call may run again.", {
    line: 4,
  });
  attempts = 2;
  attempt.label = "attempts 2";
  f.event("session", "claim(call_1) · attempts 1 → 2", "The second attempt commits before the handler runs, as the first did.", { tag: "journal", line: 6 });
  if (keyed) {
    f.event("tool", '"order-41" exists → ignored, no new row', "The key and the effect commit together at the backend, so the same operation_id cannot add an order.", {
      tag: "backend",
      line: 6,
      size: "+0",
    });
  } else {
    backend.push(f.segment("error", "order #41 again", 1));
    f.event("tool", "INSERT order #41 · row 2 · committed", "Nothing at the backend recognises the repeat. The second insert is a second order.", {
      tag: "backend",
      line: 6,
      size: "+1 order",
    });
  }
  const saved = f.segment("tool", "result", 1, { pending: true });
  journal.push(saved);
  f.event("tool", '→ {"recorded": true}', "This time the worker lives to save it.", { tag: "handler", line: 6 });
  delete saved.pending;
  result = "result saved";
  journal.push(f.segment("session", "history +2", 2));
  f.event("session", "record, then add_items · publish b1", "The result commits, then the call and result enter history together and b1 is marked published.", {
    tag: "journal",
    line: 7,
    size: "+2 msgs",
  });
  f.event("model", '"Recorded order #41."', keyed ? "The answer you see, backed by a single order." : "The same answer as with a keyed backend. Nothing in it shows the duplicate.", {
    seen: true,
  });
  if (!keyed) {
    f.event("error", "2 orders for #41 · duplicate effect", "The journal did what replay_safe allowed. The declaration was false for this backend.", { tag: "backend" });
  }
  return { id: "durable", code: DURABLE_CODE, phases: f.phases };
}

export const film = {
  title: "A worker dies after the effect",
  subtitle: "Order #41 is committed, then its result is lost",
  source: "agent/ext/durable.py",
  bars: [
    { key: "journal", label: "work.sqlite · survives the worker", capacity: 6, unit: "row" },
    { key: "backend", label: "Backend orders · a separate transaction", capacity: 2, unit: "order" },
  ],
  controls: [
    {
      key: "replay",
      label: "replay_safe",
      options: [
        { value: "never", label: "[]" },
        { value: "keyed", label: "keyed" },
        { value: "unkeyed", label: "no key" },
      ],
    },
  ],
  defaults: { replay: "never" },
  intro:
    "[] declares nothing replay-safe. keyed and no key declare record_order, over a backend with or without a unique operation_id. Press play or step with the arrow keys.",
  build: durableFilm,
};
