import { recorder } from "./film-kit.mjs";

// Agent.run in agent/runtime.py with SQLiteSession in agent/context/session.py, which the film calls the session.
// A run without a session starts from the new message alone; with one it reads the session's messages and adds
// its own, and the session writes each addition to its file as it happens. `session` is the film's setting: a
// run with one, or without.
const CODE = {
  none: ["# no session is passed", 'agent.run("Compute 2 + 3.")', 'agent.run("Add 3 to that.")', 'agent.run("Double it.")'],
  stored: [
    'session = SQLiteSession("chat.db", "chat-1")',
    'agent.run("Compute 2 + 3.", session=session)',
    'agent.run("Add 3 to that.", session=session)',
    'agent.run("Double it.", session=session)',
  ],
};
// Three runs in one process: the second and third only make sense with the ones before them.
const RUNS = [
  { ask: "Compute 2 + 3.", short: "2 + 3", answer: "5" },
  { ask: "Add 3 to that.", short: "add 3", answer: "8", lost: "Add 3 to what?" },
  { ask: "Double it.", short: "double", answer: "16", lost: "Double what?" },
];

// What the runtime does with a session is the application's work, not a message, so its rows are grey.
const APP = { tag: "app", aside: true };

function sessionsFilm({ session: mode = "stored" } = {}) {
  const kept = mode !== "none";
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
    // Both listings open with one line before the three runs.
    const line = index + 1;
    const knows = index === 0 || kept;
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
      line: 0,
    });
  run(0);

  f.phase(
    "Run 2",
    kept ? "The second run reads the session, so its request carries the first exchange." : "A run without a session starts from the new message alone, a moment later in the same process.",
  );
  run(1);

  f.phase(
    "Run 3",
    kept ? "Each run reads what the session holds and adds to it, so the conversation grows run by run." : "Every run is a first run. Nothing connects one to the next.",
  );
  run(2);
  return { id: "sessions", code: CODE[mode], phases: f.phases };
}

export const film = {
  title: "Where a conversation lives",
  subtitle: "Three runs in one process: a question and two follow-ups",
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
