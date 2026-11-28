import { call, child, plural, recorder } from "./film-kit.mjs";

const ALWAYS_ON_CODE = [
  "def put(self, source, text=None):  # any thread",
  "    self._events.append(Event(source, text, now))",
  "def step(self):  # one run at a time",
  "    with self._turn:",
  "        events = self._take()  # tick + waiting",
  "        return self._run(events)",
  "    # _run: store the wakes and the inbox, then",
  "    agent.resume(session)",
];

// examples/57_always_on.py: an hourly schedule, a reader the 09:00 turn starts, and a receipt a webhook brings.
// With `arrival` "during" the receipt arrives at 09:30, while turn 2 files the reader's three receipts, and waits for
// turn 3; with "asleep" it arrives at 09:45, after turn 2, and wakes the agent itself. Sizes are illustrative tokens.
const RECEIPT = "Receipt from Rail Nord: travel 86.50 EUR.";

function alwaysOnFilm({ arrival = "during" } = {}) {
  const during = arrival === "during";
  let clock = "08:00";
  let turns = 0;
  let requests = 0;
  const history = [];
  const queue = [];
  const f = recorder(() => ({
    value: clock,
    label: "the runner’s clock",
    detail: `${plural(turns, "turn")} · ${plural(queue.length, "event")} waiting`,
  }));
  f.bars.history = history;
  f.bars.queue = queue;
  const add = (actor, label, size, extra) => history.push(f.segment(actor, label, size, extra));
  const ask = (note) => {
    requests += 1;
    f.event("loop", `request #${requests} · ${plural(history.length, "entry")}`, note, { line: 7 });
  };
  // A turn takes every event waiting, stores a notice for each one that has text, and the inbox's news, then resumes.
  const wake = (time, woke, stored, note) => {
    clock = time;
    turns += 1;
    queue.splice(0);
    f.event("runtime", `${time} step() → turn ${turns} · woken by ${woke}`, note, { tag: "runner", line: 4 });
    for (const [actor, label, size] of stored) add(actor, label, size);
    f.event("session", `store · ${stored.map(([, label]) => label).join(" + ")}`, "One batch, before the turn’s first request: the agent resumes on it.", {
      size: `+${stored.length} msg${stored.length > 1 ? "s" : ""}`,
      line: 6,
    });
  };
  const receiptArrives = (time, note) => {
    clock = time;
    queue.push(f.segment("you", "receipt", 1));
    f.event("loop", `put("receipts", "${RECEIPT}")`, note, { tag: "webhook", line: 1 });
  };
  const fileReceipts = (count, note) => {
    add("model", "calls", 30, { pending: true });
    f.event("model", `tool_calls · file_receipt ×${count}`, note, { line: 7 });
    add("tool", `${count} filed`, 20 * count, { pending: true });
    f.event("tool", `file_receipt ×${count} → filed`, "The calls run as one batch and are recorded whole.", call("file_receipt"));
  };
  const record = () => {
    for (const part of history) delete part.pending;
  };

  f.phase("Asleep", "The runner holds the agent, its session and an hourly schedule. Nothing runs until something is due.");
  f.event("runtime", "AlwaysOn(every=3600) · next tick 09:00", "No one types. The runner sleeps in wait() until a tick or an event.", {
    tag: "runner",
    line: 2,
  });

  f.phase("The 09:00 tick", "The tick wakes the agent. The first turn stores the task, then the wake, and starts a reader.");
  wake("09:00", "schedule", [["you", "task", 30], ["runtime", "[Wake] tick", 20]],
    "The tick is due. The session holds no request yet, so the task goes first.");
  ask("The turn’s first request: the task and the wake notice.");
  add("model", "spawn", 30);
  f.event("model", "tool_calls · spawn_agent(reader)", "A reader takes the overnight receipts in a thread of its own.", { line: 7 });
  f.event("tool", "reader started · agent-1", "spawn_agent returns at once; the turn goes on.", child("running"));
  ask("The spawn’s result is recorded; the model answers.");
  add("model", "answer", 20);
  f.event("model", "A reader is on the overnight receipts.", "The turn ends. Nothing waits, so the agent sleeps.", { seen: true, line: 7 });

  f.phase("The reader finishes", "A finished child wakes the idle agent. Its report reaches the session through the inbox.");
  clock = "09:20";
  queue.push(f.segment("tool", "child", 1));
  f.event("tool", "agent-1 completed · 3 receipts", "on_finish puts an event with no text: the report is in the inbox.", child("completed"));
  wake("09:20", "child", [["runtime", "[Subagent finished]", 60]],
    "The runner reads the inbox as the turn starts, so the idle agent hears the report.");
  ask("The report is in the request.");
  fileReceipts(3, during ? "Three receipts to file. Meanwhile a webhook brings a fourth." : "Three receipts to file.");
  if (during) {
    receiptArrives("09:30", "A run is going on, so the event waits. Nothing interrupts the turn.");
  }
  record();
  ask(during ? "The receipt that arrived is not in it: it waits outside the turn." : "The turn’s last request.");
  add("model", "answer", 20);
  f.event("model", "Filed 3 receipts.", during ? "Turn 2 ends. An event waits, so the next turn is due at once." : "Turn 2 ends. Nothing waits.", {
    seen: true,
    line: 7,
  });

  f.phase("The receipt", during
    ? "The receipt that waited starts turn 3 as soon as turn 2 ends."
    : "The receipt arrives while the agent sleeps and wakes it at once.");
  if (!during) receiptArrives("09:45", "The agent is asleep, so the event wakes it now.");
  wake(during ? "09:40" : "09:45", "receipts", [["runtime", "[Wake] receipt", 30]],
    during ? "The turn takes every event waiting; one waits here." : "The turn takes the one event waiting.");
  ask("The wake notice says what arrived.");
  fileReceipts(1, "One receipt to file.");
  record();
  ask("The turn’s last request.");
  add("model", "answer", 20);
  f.event("model", "Filed 1 receipt.", "Turn 3 ends with nothing waiting. The agent sleeps until 10:00.", { seen: true, line: 7 });

  f.phase("The 10:00 tick", "The next tick wakes the agent again, on the same session. Nothing is new.");
  wake("10:00", "schedule", [["runtime", "[Wake] tick", 20]], "Missed ticks are not stacked: one tick, one turn.");
  ask("The whole day so far is in this request: one session.");
  add("model", "answer", 20);
  f.event("model", "Nothing new since the last check.", `${plural(turns, "turn")}, never two at once, all on one session.`, {
    seen: true,
    line: 7,
  });
  return { id: "always-on", code: ALWAYS_ON_CODE, phases: f.phases };
}

export const film = {
  title: "The Report Assistant, Awake by Itself",
  source: "agent/ext/long_running/always_on.py",
  bars: [
    { key: "history", label: "session · what each turn sends", capacity: 500, unit: "token" },
    { key: "queue", label: "events waiting for a turn", capacity: 3, unit: "event" },
  ],
  controls: [
    {
      key: "arrival",
      label: "the receipt arrives",
      options: [
        { value: "during", label: "during a turn" },
        { value: "asleep", label: "while asleep" },
      ],
    },
  ],
  defaults: { arrival: "during" },
  build: alwaysOnFilm,
};
