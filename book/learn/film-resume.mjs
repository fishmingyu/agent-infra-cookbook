import { recorder } from "./film-kit.mjs";

// Agent.run and Agent.resume in agent/runtime.py with SQLiteSession in agent/context/session.py, which the film
// calls the session. A tool writes a line and its batch is stored; then the connection fails and the process
// dies. The film has no setting: a crash before the batch is stored belongs to the durable execution lesson.
const CODE = [
  'session = SQLiteSession(path, "task-1")',
  "try:",
  "    agent.run(task, session=session)",
  "except APIError:",
  "    pass  # each batch is already committed",
  "# killed here; a new process starts",
  'session = SQLiteSession(path, "task-1")',
  "result = agent.resume(session)",
];
// The code line of each step.
const AT = { run: 2, except: 3, kill: 5, reopen: 6, resume: 7 };

const TASK = "Append order #41 to orders.txt.";
const ANSWER = "Added order #41 to orders.txt.";

function resumeFilm() {
  const memory = [];
  const disk = [];
  let lines = 0;
  const f = recorder(() => ({
    value: `${lines} line${lines === 1 ? "" : "s"}`,
    label: "of order #41 in orders.txt",
    over: lines > 1,
    detail: `process ${memory.length} · disk ${disk.length} messages`,
  }));
  f.bars.memory = memory;
  f.bars.disk = disk;
  // What the runtime and the session do is the application's work, not a message: those rows are grey.
  const record = f.event;
  f.event = (actor, label, note, extra = {}) =>
    record(actor, label, note, actor === "runtime" || actor === "session" ? { ...extra, tag: "app", aside: true } : extra);
  // A message exists in the process first and is hatched until it is on disk. The loop hands each whole batch
  // to add_items(), and the session commits it there.
  const hold = (actor, label) => memory.push(f.segment(actor, label, 1, { pending: true }));
  const store = (n) => {
    for (const segment of memory.slice(-n)) {
      delete segment.pending;
      disk.push({ ...segment });
    }
  };

  f.phase("Act, then store the batch", "The file changes first. Then the batch, the call together with its result, is committed in one transaction.");
  hold("you", "user");
  f.event("you", TASK, "One request with an effect outside the conversation.", { seen: true, line: AT.run });
  store(1);
  f.event("session", "add_items([user]) · committed", "The runtime stores your input before the first model request. It is on disk now.", { line: AT.run, size: "+1 msg" });
  f.event("loop", "request #1 → model · 1 message", "The request is built from the stored session.", { line: AT.run });
  hold("model", "call c1");
  f.event("model", 'tool_calls · append_line("order #41") · c1', "The model proposes one call. It is in this process only, as part of an unfinished batch.", {
    line: AT.run,
    size: "+1 msg",
  });
  lines = 1;
  hold("tool", "result c1");
  f.event("tool", 'orders.txt += "order #41"', "The effect happens first. Nothing records it until the call returns and its batch is stored.", {
    line: AT.run,
    seen: true,
    size: "+1 msg",
  });
  store(2);
  f.event("session", "add_items([call c1, result c1]) · committed", "One transaction holds the call and its result. On disk now: a call with its answer.", {
    line: AT.run,
    size: "+2 msgs",
  });

  f.phase("The connection dies", "The batch was committed before the request that failed. The kill takes only what the process held.");
  f.event("loop", "request #2 → model · 3 messages", "The request that would turn the result into an answer.", { line: AT.run });
  f.event("error", "connection reset → APIConnectionError", "The client's retries ran out. The error's run holds the 3 messages; no answer exists.", {
    line: AT.except,
  });
  f.event("runtime", "except APIError · nothing to save", "The session committed the batch inside add_items(). There is nothing left to write.", { line: AT.except });
  memory.length = 0;
  f.event("error", "process killed · what it held is gone", "Everything held only in this process is gone: the run and its error.", { line: AT.kill });

  f.phase("Restart and reopen", "The session is a file, so it outlived the process. It ends with a tool result: a request resume() may continue.");
  for (const segment of disk) memory.push({ ...segment });
  f.event("session", 'open path, "task-1" · 3 messages', "Opening checks the history: it starts with a user message, and every call has its result.", { line: AT.reopen });
  f.event("runtime", '_check_resumable · last role "tool" · ok', "History ends with a tool result, so a request still needs its answer.", { line: AT.resume });

  f.phase("Resume, without replay", "resume() sends the stored call and its result. It never re-runs a stored call, so the line is written once.");
  f.event("loop", "resume() → request · 3 messages", "No new user message is added. The request carries the stored call and its result.", { line: AT.resume });
  f.event("tool", 'append_line("order #41") · not run again', "resume() does not replay stored calls. The model reads the saved result instead.", {
    line: AT.resume,
    skipped: true,
  });
  hold("model", "answer");
  f.event("model", ANSWER, "The answer the lost request would have given.", { seen: true, line: AT.resume, size: "+1 msg" });
  store(1);
  f.event("session", "add_items([answer]) · committed", "The answer is committed too. The whole task is on disk.", { line: AT.resume, size: "+1 msg" });
  return { id: "resume", code: CODE, phases: f.phases };
}

export const film = {
  title: "What survives a crash",
  subtitle: "A tool appends a line; the process dies before the answer",
  source: "agent/context/session.py",
  bars: [
    { key: "memory", label: "In this process", capacity: 6, unit: "message" },
    { key: "disk", label: "On disk: sessions.db", capacity: 6, unit: "message" },
  ],
  controls: [],
  defaults: {},
  intro: "Press play to watch the run and the crash, or step with the arrow keys. Click any event to inspect it.",
  build: resumeFilm,
};
