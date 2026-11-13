import { recorder } from "./film-kit.mjs";

// Agent.run in agent/runtime.py with SQLiteSession in agent/context/session.py, which the film calls the session.
// A run without a session starts from the new message alone; with one it reads the session's messages and adds
// its own, and the session writes each addition to its file as it happens. `session` is the film's setting: a
// run with one, or without.
const CODE = {
  none: ['agent.run("Compute 2 + 3.")', 'agent.run("Add 3 to that.")', "# the app closes; a new process starts", 'agent.run("Double it.")'],
  stored: [
    'session = SQLiteSession("chat.db", "chat-1")',
    'agent.run("Compute 2 + 3.", session=session)',
    'agent.run("Add 3 to that.", session=session)',
    "# the app closes; a new process starts",
    'session = SQLiteSession("chat.db", "chat-1")',
    'agent.run("Double it.", session=session)',
  ],
};
// The code line of each step, by setting.
const LINES = {
  none: { runs: [0, 1, 3], exit: 2 },
  stored: { open: 0, runs: [1, 2, 5], exit: 3, reopen: 4 },
};
// Three runs: the second and third only make sense with the ones before them.
const RUNS = [
  { ask: "Compute 2 + 3.", short: "2 + 3", answer: "5" },
  { ask: "Add 3 to that.", short: "add 3", answer: "8", lost: "Add 3 to what?" },
  { ask: "Double it.", short: "double", answer: "16", lost: "Double what?" },
];

// What the runtime does with a session is the application's work, not a message, so its rows are grey.
const APP = { tag: "app", aside: true };

function sessionsFilm({ session: mode = "stored" } = {}) {
  const kept = mode !== "none";
  const at = LINES[mode];
  const request = [];
  const disk = [];
  const count = (n) => `${n} message${n === 1 ? "" : "s"}`;
  const f = recorder(() => ({
    value: count(request.length),
    label: "in the last request",
    detail: kept ? `chat.db ${disk.length}` : "no session",
  }));
  f.bars.request = request;
  f.bars.disk = disk;

  const run = (index) => {
    const { ask, short, answer, lost } = RUNS[index];
    const line = at.runs[index];
    const knows = index === 0 || disk.length > 0;
    const mine = f.segment("you", short, 1);
    f.event("you", `"${ask}"`, index ? "It only makes sense with what came before." : "The first message of the conversation.", { seen: true, line });
    if (kept) {
      disk.push(mine);
      f.event("runtime", "add_items([user]) · written to chat.db", "The runtime adds your message to the session before it asks the model. The session writes it at once.", {
        ...APP,
        line,
      });
    }
    request.splice(0, request.length, ...(kept ? disk : [mine]).map((segment) => ({ ...segment })));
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
      disk.push(f.segment("model", answer, 1));
      f.event("runtime", "add_items([assistant]) · written to chat.db", "The reply joins the session too. The next run will read both.", { ...APP, line });
    } else {
      f.event("runtime", "run() returns · nothing is kept", "The run's messages were its own. They are gone now that it has returned.", { ...APP, skipped: true, line });
    }
  };

  f.phase(
    "Run 1",
    kept
      ? "agent.run() is the loop of lesson 4. Given a session, it adds your message and the reply to it."
      : "agent.run() is the loop of lesson 4. With no session, its messages are gone when it returns.",
  );
  if (kept)
    f.event("runtime", 'open "chat.db", "chat-1" · 0 messages', "A session is a list of messages kept for you in a file. The id names one conversation in that file.", {
      ...APP,
      line: at.open,
    });
  run(0);

  f.phase(
    "Run 2, same process",
    kept
      ? "The second run reads the session, so its request carries the first exchange."
      : "A run without a session starts from the new message alone, in the same process and a moment later.",
  );
  run(1);

  f.phase("The app closes", kept ? "The process ends, and what it held ends with it. chat.db is a file, so it stays." : "The process ends. There was no session to lose.");
  request.length = 0;
  f.event("runtime", "process exits · what it held is gone", kept ? "Nothing had to be saved first: every message was written when it was added." : "Everything held only in this process is gone.", {
    ...APP,
    line: at.exit,
  });

  f.phase(
    "A new process",
    kept ? "The new process opens the same file and id, and the conversation goes on where it stopped." : "Still no session, so this run also has only its own message.",
  );
  if (kept)
    f.event("runtime", `open "chat.db", "chat-1" · ${count(disk.length)}`, "Opening the same file with the same id finds the stored messages.", { ...APP, line: at.reopen });
  run(2);
  return { id: "sessions", code: CODE[mode], phases: f.phases };
}

export const film = {
  title: "Where a conversation lives",
  subtitle: "Three runs: two in one process, one after a restart",
  source: "agent/context/session.py",
  bars: [
    { key: "request", label: "The request carries", capacity: 5, unit: "message" },
    { key: "disk", label: "On disk: chat.db", capacity: 6, unit: "message" },
  ],
  controls: [
    {
      key: "session",
      label: "session",
      options: [
        { value: "stored", label: "with" },
        { value: "none", label: "without" },
      ],
    },
  ],
  defaults: { session: "stored" },
  intro: "Press play to watch three runs, or step with the arrow keys. Compare what each request carries with what the file holds.",
  build: sessionsFilm,
};
