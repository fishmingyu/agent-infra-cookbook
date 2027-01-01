import { call, plural, recorder } from "./film-kit.mjs";

const ALWAYS_ON_CODE = [
  "def put(self, source, text=None):  # any thread",
  "    self._events.append(Event(source, text, now))",
  "def step(self):  # one run at a time",
  "    with self._running:",
  "        events = self._take()  # the tick and events",
  "        return self._run(events)",
  "    # _run: store the events in the Session, then",
  "    agent.resume(session)",
];

// examples/57_always_on.py: three receipts in a folder, an hourly schedule, and a fourth receipt a webhook brings. With
// `arrival` "during" it arrives at 09:20, while run 1 files the three, and waits for run 2; with "between" it arrives
// at 09:45, after run 1, and starts run 2 itself. Sizes are illustrative tokens.
const RECEIPT = "Receipt from Rail Nord: travel 86.50 EUR.";

function alwaysOnFilm({ arrival = "during" } = {}) {
  const during = arrival === "during";
  let clock = "08:00";
  let runs = 0;
  let requests = 0;
  const history = [];
  const waiting = [];
  const f = recorder(() => ({
    value: clock,
    label: "AlwaysOn’s clock",
    detail: `${plural(runs, "run")} · ${plural(waiting.length, "event")} waiting`,
  }));
  f.bars.history = history;
  f.bars.waiting = waiting;
  const add = (actor, label, size, extra) => history.push(f.segment(actor, label, size, extra));
  // A part of the bar stands for one entry, or for a batch's results, which are an entry each.
  const ask = (note) => {
    requests += 1;
    const entries = history.reduce((sum, part) => sum + (part.entries ?? 1), 0);
    f.event("loop", `request #${requests} · ${plural(entries, "entry")}`, note, { line: 7 });
  };
  const answer = (text, note) => {
    add("model", "answer", 20);
    f.event("model", text, note, { seen: true, line: 7 });
  };
  // A run takes the tick and every event that waits, stores a notice for each in the Session, then resumes the agent.
  const start = (time, woke, stored, note) => {
    clock = time;
    runs += 1;
    waiting.splice(0);
    f.event("runtime", `${time} step() → run ${runs} · woken by ${woke}`, note, { tag: "AlwaysOn", line: 4 });
    for (const [actor, label, size] of stored) add(actor, label, size);
    f.event("session", `store · ${stored.map(([, label]) => label).join(" + ")}`, "Stored before the run’s first request: the agent goes on from there.", {
      size: `+${stored.length} msg${stored.length > 1 ? "s" : ""}`,
      line: 6,
    });
  };
  const receiptArrives = (time, note) => {
    clock = time;
    waiting.push(f.segment("you", "receipt", 1));
    f.event("loop", `put("webhook", "${RECEIPT}")`, note, { tag: "webhook", line: 1 });
  };
  const readFolder = (note) => {
    add("model", "call", 10, { pending: true });
    f.event("model", "tool_calls · read_folder()", note, { line: 7 });
    add("tool", "3 receipts", 40, { pending: true });
    f.event("tool", "read_folder() → 3 receipts", "Hotel Lumen, Taxi Rapide and Bistro Lyon.", call("read_folder"));
    record();
  };
  const fileReceipts = (count, note) => {
    add("model", "calls", 30, { pending: true });
    f.event("model", `tool_calls · file_receipt ×${count}`, note, { line: 7 });
  };
  const filed = (count) => {
    add("tool", `${count} filed`, 20 * count, { pending: true, entries: count });
    f.event("tool", `file_receipt ×${count} → filed`, count > 1 ? "The results are stored with the calls."
      : "The result is stored with the call.", call("file_receipt"));
    record();
  };
  const record = () => {
    for (const part of history) delete part.pending;
  };

  f.phase("Nobody types", "Three receipts came in overnight. Nobody types, and nothing runs until an event comes.");
  f.event("runtime", "AlwaysOn(every=3600) · next tick 09:00", "AlwaysOn waits for the clock’s next tick, or for another event.", {
    tag: "AlwaysOn",
    line: 2,
  });

  f.phase("The 09:00 tick", "The clock’s tick starts run 1. The agent reads the folder and files the three receipts.");
  start("09:00", "schedule", [["you", "task", 30], ["runtime", "[Wake] tick", 20]],
    "The tick is due. The Session is empty, so the task is stored first.");
  ask("The task and the tick’s notice.");
  readFolder("The notice says it is time to check, so the agent looks in the folder.");
  ask("The three receipts are in the request.");
  fileReceipts(3, during ? "Three receipts to file. Meanwhile a webhook brings a fourth." : "Three receipts to file.");
  if (during) receiptArrives("09:20", "Run 1 goes on, so the event waits.");
  filed(3);
  ask(during ? "The fourth receipt is not in it: its event waits for the next run." : "The results are in the request.");
  answer("Filed 3 receipts.", during ? "Run 1 ends. An event waits, so the next run is due at once." : "Run 1 ends. No event waits.");

  f.phase("A fourth receipt", during
    ? "The event that waited starts run 2 as soon as run 1 ends."
    : "The event comes between two runs and starts run 2 at once.");
  if (!during) receiptArrives("09:45", "No run goes on, so the event starts one now.");
  start(during ? "09:20" : "09:45", "webhook", [["runtime", "[Wake] receipt", 30]],
    "The run takes every event that waits; here it is one.");
  ask("The notice says what arrived.");
  fileReceipts(1, "One receipt to file.");
  filed(1);
  ask("The result is in the request.");
  answer("Filed 1 receipt.", "Run 2 ends. No event waits until 10:00.");

  f.phase("The 10:00 tick", "The next tick starts run 3 on the same Session, which says what is filed.");
  start("10:00", "schedule", [["runtime", "[Wake] tick", 20]], "An hour has passed: one tick, one run.");
  ask("All of run 1 and run 2 is in this request.");
  readFolder("The agent looks in the folder again.");
  ask("The same three receipts, and the results that say they are filed.");
  answer("Nothing new since the last check.", `${plural(runs, "run")}, one at a time, on one Session.`);
  return { id: "always-on", code: ALWAYS_ON_CODE, phases: f.phases };
}

export const film = {
  title: "The Report Assistant, Awake by Itself",
  source: "agent/ext/long_running/always_on.py",
  bars: [
    { key: "history", label: "session · what each run sends", capacity: 500, unit: "token" },
    { key: "waiting", label: "events that wait for a run", capacity: 3, unit: "event" },
  ],
  controls: [
    {
      key: "arrival",
      label: "the fourth receipt arrives",
      options: [
        { value: "during", label: "during a run" },
        { value: "between", label: "between two runs" },
      ],
    },
  ],
  defaults: { arrival: "during" },
  build: alwaysOnFilm,
};
