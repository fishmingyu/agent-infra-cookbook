import { recorder } from "./film-kit.mjs";

// Agent.run in agent/runtime.py with JSONSession in agent/context/session.py. A run without a session starts
// from the new message alone; with one it reads the session's messages and adds its own. `session` is the
// film's setting: none, one that stays in the process, or one saved to a file and loaded by the next process.
const CODE = {
  none: ['agent.run("Compute 2 + 3.")', 'agent.run("Add 3 to that.")', "# the app closes; a new process starts", 'agent.run("Double it.")'],
  memory: [
    "session = JSONSession()",
    'agent.run("Compute 2 + 3.", session=session)',
    'agent.run("Add 3 to that.", session=session)',
    "# the app closes; a new process starts",
    "session = JSONSession()  # nothing was saved",
    'agent.run("Double it.", session=session)',
  ],
  file: [
    "session = JSONSession()",
    'agent.run("Compute 2 + 3.", session=session)',
    'agent.run("Add 3 to that.", session=session)',
    'session.save("chat.json")',
    "# the app closes; a new process starts",
    'session = JSONSession.load("chat.json")',
    'agent.run("Double it.", session=session)',
  ],
};
// The code line of each step, by setting.
const LINES = {
  none: { runs: [0, 1, 3], exit: 2 },
  memory: { open: 0, runs: [1, 2, 5], exit: 3, reopen: 4 },
  file: { open: 0, runs: [1, 2, 6], save: 3, exit: 4, reopen: 5 },
};
// Three runs: the second and third only make sense with the ones before them.
const RUNS = [
  { ask: "Compute 2 + 3.", short: "2 + 3", answer: "5" },
  { ask: "Add 3 to that.", short: "add 3", answer: "8", lost: "Add 3 to what?" },
  { ask: "Double it.", short: "double", answer: "16", lost: "Double what?" },
];

// What the runtime does with a session is the application's work, not a message, so its rows are grey.
const APP = { tag: "app", aside: true };

function sessionsFilm({ session: mode = "file" } = {}) {
  const kept = mode !== "none";
  const at = LINES[mode];
  const request = [];
  const session = [];
  const disk = [];
  const count = (n) => `${n} message${n === 1 ? "" : "s"}`;
  const f = recorder(() => ({
    value: count(request.length),
    label: "in the last request",
    detail: kept ? `session ${session.length} · chat.json ${disk.length}` : "no session",
  }));
  f.bars.request = request;
  f.bars.session = session;
  f.bars.disk = disk;

  const run = (index) => {
    const { ask, short, answer, lost } = RUNS[index];
    const line = at.runs[index];
    const knows = index === 0 || session.length > 0;
    const mine = f.segment("you", short, 1, { pending: true });
    f.event("you", `"${ask}"`, index ? "It only makes sense with what came before." : "The first message of the conversation.", { seen: true, line });
    if (kept) {
      session.push(mine);
      f.event("runtime", "add_items([user])", "The runtime adds your message to the session before it asks the model.", { ...APP, line });
    }
    // Hatching marks a message that is only in this process; a request is not where that is shown.
    request.splice(0, request.length, ...(kept ? session : [mine]).map(({ pending, ...rest }) => rest));
    f.event(
      "loop",
      `request #${index + 1} → model · ${count(request.length)}`,
      kept ? "The request is built from the session." : "No session was passed, so the request holds the new message alone.",
      { line },
    );
    f.event("model", `"${knows ? answer : lost}"`, knows ? "The model answers from the messages it was sent." : "Nothing in the request says what to work on. Asking is the correct answer.", {
      seen: true,
      line,
    });
    if (kept) {
      session.push(f.segment("model", knows ? answer : "?", 1, { pending: true }));
      f.event("runtime", "add_items([assistant])", "The reply joins the session too. The next run will read both.", { ...APP, line });
    } else {
      f.event("runtime", "run() returns · nothing is kept", "The run's messages were its own. They are gone now that it has returned.", { ...APP, skipped: true, line });
    }
  };
  const save = () => {
    for (const segment of session.filter((s) => s.pending)) {
      delete segment.pending;
      disk.push({ ...segment });
    }
    f.event("runtime", `session.save("chat.json") · ${count(disk.length)}`, "save() writes the whole session to the file. It is on disk now.", { ...APP, line: at.save });
  };

  f.phase(
    "Run 1",
    kept
      ? "agent.run() is the loop of lesson 4. Given a session, it adds your message and the reply to it."
      : "agent.run() is the loop of lesson 4. With no session, its messages are gone when it returns.",
  );
  if (kept) f.event("runtime", "JSONSession() · 0 messages", "A session is a list of messages that the runtime keeps for you.", { ...APP, line: at.open });
  run(0);

  f.phase(
    "Run 2, same process",
    mode === "none"
      ? "A run without a session starts from the new message alone, in the same process and a moment later."
      : mode === "file"
        ? "The second run reads the session, so its request carries the first exchange. save() then writes it to chat.json."
        : "The second run reads the session, so its request carries the first exchange. Nothing writes it to disk.",
  );
  run(1);
  if (mode === "file") save();
  if (mode === "memory")
    f.event("runtime", "no save() · chat.json is not written", "The session exists only as a list in this process.", { ...APP, skipped: true, line: at.exit });

  f.phase(
    "The app closes",
    mode === "none"
      ? "The process ends. There was no session to lose."
      : mode === "file"
        ? "The process ends, and what it held ends with it. chat.json stays."
        : "The process ends, and what it held ends with it. The session was nowhere else.",
  );
  session.length = 0;
  request.length = 0;
  f.event("runtime", "process exits · what it held is gone", "Everything held only in this process is gone.", { ...APP, line: at.exit });

  f.phase(
    "A new process",
    mode === "none"
      ? "Still no session, so this run also has only its own message."
      : mode === "file"
        ? "The new process loads chat.json, and the conversation goes on where it stopped."
        : "No file was written, so the new session is empty. The conversation starts over.",
  );
  if (mode === "file") {
    session.push(...disk.map((s) => ({ ...s })));
    f.event("runtime", `JSONSession.load("chat.json") · ${count(session.length)}`, "Loading reads the stored messages back into this process.", { ...APP, line: at.reopen });
  }
  if (mode === "memory") f.event("runtime", "JSONSession() · 0 messages", "There is no file to load, so this is a new, empty session.", { ...APP, line: at.reopen });
  run(2);
  if (mode === "file") save();
  return { id: "sessions", code: CODE[mode], phases: f.phases };
}

export const film = {
  title: "Where a conversation lives",
  subtitle: "Three runs: two in one process, one after a restart",
  source: "agent/context/session.py",
  bars: [
    { key: "request", label: "The request carries", capacity: 5, unit: "message" },
    { key: "session", label: "The session, in this process", capacity: 6, unit: "message" },
    { key: "disk", label: "On disk: chat.json", capacity: 6, unit: "message" },
  ],
  controls: [
    {
      key: "session",
      label: "session",
      options: [
        { value: "file", label: "saved" },
        { value: "memory", label: "not saved" },
        { value: "none", label: "None" },
      ],
    },
  ],
  defaults: { session: "file" },
  intro: "Press play to watch three runs, or step with the arrow keys. Compare what each request carries with what the session and the file hold.",
  build: sessionsFilm,
};
