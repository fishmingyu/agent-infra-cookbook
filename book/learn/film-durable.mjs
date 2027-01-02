import { call, plural, recorder } from "./film-kit.mjs";

// The player draws the code once, so it is the same under every setting.
const DURABLE_CODE = [
  'session.submit("job-41", prompt)',
  "session.begin(response.message, tools)",
  "def claim(call):  # before every call",
  "    if row.result: return row.result",
  "    if row.attempts and not replay_safe:",
  '        return Interrupted("effect is unknown")',
  "    row.attempts += 1      # then the tool runs",
  "session.record(call, result); add_items(batch)",
];

// replay: under "never" the app marks no tool safe to repeat; "keyed" marks record_order safe, and the order system
// keeps each order under its operation ID; "unkeyed" marks it safe too, over an order system that keeps no ID.
function durableFilm({ replay = "never" } = {}) {
  const safe = replay !== "never";
  const keyed = replay !== "unkeyed";
  const journal = [];
  const orders = [];
  let process = "Process A";
  let attempts = 0;
  let result = "no result";
  const f = recorder(() => ({
    value: plural(orders.length, "order"),
    label: "in the order system",
    over: orders.length > 1,
    detail: `${process} · attempts ${attempts} · ${result}`,
  }));
  f.bars.journal = journal;
  f.bars.orders = orders;

  f.phase("Save the call", "The message and the call are in the run’s file before anything runs.");
  journal.push(f.segment("you", "message", 1));
  f.event("you", 'submit("job-41", "Record order #41.")', "The app gives its message an ID, job-41, and the message is saved under it.", {
    seen: true,
    line: 0,
    size: "+1 msg",
  });
  f.event("app", "resume(agent) → request #1", "The app starts the run, and the loop sends the first request.");
  f.event("model", 'record_order(operation_id="order-41")', keyed
    ? "One call. Its operation ID lets the order system tell a repeat from a new order."
    : "One call. It carries an operation ID, which this order system does not keep.");
  journal.push(f.segment("session", "call saved", 1));
  f.event("session", `begin · batch b1 · call_1 replay_safe=${Number(safe)}`, `The call is saved before it runs, and with it that its tool is ${safe ? "" : "not "}marked safe to repeat.`, {
    tag: "journal",
    line: 1,
    size: "+1 call",
  });

  f.phase("Crash in the call", "The order reaches the order system. Its result dies with Process A, before the journal has it.");
  attempts = 1;
  const attempt = f.segment("session", "attempts 1", 1);
  journal.push(attempt);
  f.event("session", "claim(call_1) · attempts 0 → 1", "The attempt is saved just before the tool starts. From here on, the order may be recorded.", {
    tag: "journal",
    line: 6,
  });
  orders.push(f.segment("tool", keyed ? "order-41" : "order #41", 1));
  f.event(
    "tool",
    keyed ? 'INSERT OR IGNORE "order-41" · committed' : "INSERT order #41 · row 1 · committed",
    keyed
      ? "The order system keeps the order under its operation ID. The journal knows nothing of it."
      : "This order system keeps no operation ID, so it takes every insert for a new order.",
    { tag: "orders", line: 6, size: "+1 order" },
  );
  const memory = f.segment("tool", "result", 1, { pending: true });
  journal.push(memory);
  f.event("tool", '→ {"recorded": true} · in memory only', "The result is only in Process A’s memory until record() saves it.", {
    ...call("record_order"),
    line: 6,
  });
  journal.splice(journal.indexOf(memory), 1);
  process = "no process";
  f.event("error", "Process A dies · os._exit(17) before record()", "The result in memory is gone. The run’s file and the order system stay.", {
    tag: "process",
  });
  f.event("session", "record(call_1, result) · never saved", "The journal holds an attempt and no result, and nothing that says the order is recorded.", {
    tag: "journal",
    line: 7,
    skipped: true,
  });

  f.phase("Process B opens the journal", "Opening the file runs nothing. The message is there, and the call, with one attempt and no result.");
  process = "Process B";
  f.event(
    "app",
    safe ? 'DurableSession(path, replay_safe=["record_order"])' : 'DurableSession(path, replay_safe=[])',
    safe ? "Process B opens the same file, and the app marks record_order safe to repeat again."
      : "Process B opens the same file. The app marks no tool safe to repeat.",
  );
  f.event("you", 'submit("job-41", …) → status "pending"', "The message is already there under this ID, so no second one is saved.", { line: 0 });
  f.event("session", "pending() → b1 · attempts 1 · no result", "The order may be recorded, or not. The journal cannot say which.", { tag: "journal" });
  f.event("loop", "resume · recovery finishes batch b1", "No model request: the reply is saved, so the loop goes on with its call.");

  if (!safe) {
    f.phase("Not run again", "The call’s result says Interrupted. The tool does not run again, so the order system keeps one order.");
    f.event("loop", "claim(call_1) · attempts 1 · not safe to repeat", "An attempt, no result, and a tool not marked safe to repeat: running it again could pay twice.", {
      line: 4,
    });
    result = "Interrupted";
    journal.push(f.segment("error", "Interrupted", 1));
    f.event("error", 'Interrupted · "the external effect is unknown"', "Saved as the call’s result. The journal does not guess whether the order is recorded.", { line: 5 });
    f.event("tool", 'record_order("order-41") · not called again', "No second attempt, so no second order.", {
      ...call("record_order", { skipped: true }),
      line: 5,
    });
    journal.push(f.segment("session", "call + result", 2));
    f.event("session", "add_items(b1) · the call and its result", "Now the batch is whole, and it goes into the Session.", {
      tag: "session",
      line: 7,
      size: "+2 msgs",
    });
    f.event("model", '"Interrupted; inspect the backend."', "The backend is the order system: someone has to look there, since nobody knows yet whether the order is recorded.", { seen: true });
    return { id: "durable", code: DURABLE_CODE, phases: f.phases };
  }

  f.phase(
    keyed ? "Run the call again" : "Run it again, no ID kept",
    keyed
      ? "The tool is marked safe to repeat, so the call runs again under the same operation ID. The order system has it already."
      : "The tool is marked safe to repeat, but this order system keeps no operation ID. The same call adds a second order.",
  );
  f.event("loop", "claim(call_1) · attempts 1 · safe to repeat", "Marked safe when the call was saved, and still marked now. It may run three times in all.", {
    line: 4,
  });
  attempts = 2;
  attempt.label = "attempts 2";
  f.event("session", "claim(call_1) · attempts 1 → 2", "The second attempt is saved before the tool runs, as the first was.", { tag: "journal", line: 6 });
  if (keyed) {
    f.event("tool", '"order-41" exists → ignored, no new row', "The order system has this operation ID already, so it adds nothing.", {
      tag: "orders",
      line: 6,
      size: "+0",
    });
  } else {
    orders.push(f.segment("error", "order #41 again", 1));
    f.event("tool", "INSERT order #41 · row 2 · committed", "Nothing tells this order system that it has the order already, so it adds a second one.", {
      tag: "orders",
      line: 6,
      size: "+1 order",
    });
  }
  const saved = f.segment("tool", "result", 1, { pending: true });
  journal.push(saved);
  f.event("tool", '→ {"recorded": true}', "This time the process lives to save it.", { ...call("record_order"), line: 6 });
  delete saved.pending;
  result = "result saved";
  journal.push(f.segment("session", "call + result", 2));
  f.event("session", "record(call_1, result) · add_items(b1)", "The result is saved. The batch is whole, and it goes into the Session.", {
    tag: "journal",
    line: 7,
    size: "+2 msgs",
  });
  f.event("model", '"Recorded order #41."', keyed ? "The answer you see, and one order behind it." : "The answer says nothing of a second order.", {
    seen: true,
  });
  if (!keyed) {
    f.event("error", "2 orders for #41 · paid twice", "The app marked the tool safe to repeat. With this order system it is not.", { tag: "orders" });
  }
  return { id: "durable", code: DURABLE_CODE, phases: f.phases };
}

export const film = {
  title: "An Order Across a Restart",
  source: "agent/ext/long_running/durable.py",
  bars: [
    { key: "journal", label: "the run’s file · run journal and Session", capacity: 6, unit: "row" },
    { key: "orders", label: "order system · outside the runtime", capacity: 2, unit: "order" },
  ],
  controls: [
    {
      key: "replay",
      label: "safe to repeat",
      options: [
        { value: "never", label: "no" },
        { value: "keyed", label: "yes" },
        { value: "unkeyed", label: "yes, no ID kept" },
      ],
    },
  ],
  defaults: { replay: "never" },
  build: durableFilm,
};
