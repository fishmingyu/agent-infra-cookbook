import { recorder } from "./film-kit.mjs";

// Agent.run and Agent.resume in agent/runtime.py with SQLiteSession in agent/context/session.py, which the film
// calls the session. `session` is the film's setting: a run with one, or without.
const CODE = {
  stored: [
    'session = SQLiteSession(path, "task-1")',
    "try:",
    "    agent.run(task, session=session)",
    "except APIError:",
    "    pass  # each batch is already committed",
    "# killed here; a new process starts",
    'session = SQLiteSession(path, "task-1")',
    "result = agent.resume(session)",
  ],
  none: [
    "try:",
    "    agent.run(task)",
    "except APIError:",
    "    pass  # no session: nothing was stored",
    "# killed here; a new process starts",
    "agent.run(task)  # nothing to resume",
  ],
};
// The code line of each step, by setting.
const LINES = {
  stored: { run: 2, except: 3, kill: 5, reopen: 6, again: 7 },
  none: { run: 1, except: 2, kill: 4, reopen: 4, again: 5 },
};

const TASK = "Append order #41 to orders.txt.";
const ANSWER = "Added order #41 to orders.txt.";

function resumeFilm({ session: mode = "stored" } = {}) {
  const stored = mode === "stored";
  const at = LINES[mode];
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
  // to add_items(), and the session commits it there. Without a session nothing reaches the disk.
  const hold = (actor, label) => memory.push(f.segment(actor, label, 1, { pending: true }));
  const store = (n) => {
    if (!stored) return;
    for (const segment of memory.slice(-n)) {
      delete segment.pending;
      disk.push({ ...segment });
    }
  };
  const call = () => {
    hold("model", "call c1");
    f.event("model", 'tool_calls · append_line("order #41") · c1', "The model proposes one call. It is in this process only, as part of an unfinished batch.", {
      line: at.run,
      size: "+1 msg",
    });
  };

  f.phase(
    stored ? "Act, then store the batch" : "Act, with nothing stored",
    stored
      ? "The file changes first. Then the batch, the call together with its result, is committed in one transaction."
      : "The file changes first. With no session, the batch, the call together with its result, stays in the process.",
  );
  hold("you", "user");
  f.event("you", TASK, "One request with an effect outside the conversation.", { seen: true, line: at.run });
  store(1);
  if (stored)
    f.event("session", "add_items([user]) · committed", "The runtime stores your input before the first model request. It is on disk now.", { line: at.run, size: "+1 msg" });
  else f.event("runtime", "no session · nothing is stored", "The run keeps its messages in a list of its own, in this process.", { line: at.run, skipped: true });
  f.event("loop", "request #1 → model · 1 message", stored ? "The request is built from the stored session." : "The request is built from the run's own messages.", {
    line: at.run,
  });
  call();
  lines = 1;
  hold("tool", "result c1");
  f.event("tool", 'orders.txt += "order #41"', "The effect happens first. Nothing records it until the call returns and its batch is stored.", {
    line: at.run,
    seen: true,
    size: "+1 msg",
  });
  store(2);
  if (stored)
    f.event("session", "add_items([call c1, result c1]) · committed", "One transaction holds the call and its result. On disk now: a call with its answer.", {
      line: at.run,
      size: "+2 msgs",
    });
  else f.event("runtime", "[call c1, result c1] · in the run only", "The batch is whole and valid, but it lives only in this process.", { line: at.run, skipped: true });

  f.phase(
    "The connection dies",
    stored
      ? "The batch was committed before the request that failed. The kill takes only what the process held."
      : "The batch exists only in the process. The kill takes it; the file keeps the line.",
  );
  f.event("loop", "request #2 → model · 3 messages", "The request that would turn the result into an answer.", { line: at.run });
  f.event("error", "connection reset → APIConnectionError", "The client's retries ran out. The error's run holds the 3 messages; no answer exists.", {
    line: at.except,
  });
  f.event(
    "runtime",
    stored ? "except APIError · nothing to save" : "except APIError · nothing was stored",
    stored ? "The session committed the batch inside add_items(). There is nothing left to write." : "The batch sits in the run's list. Nothing has written it to disk.",
    { line: at.except },
  );
  memory.length = 0;
  f.event("error", "process killed · what it held is gone", "Everything held only in this process is gone: the run and its error.", { line: at.kill });

  if (!stored) {
    f.phase("Restart: nothing to resume", "No record survived, so there is nothing to resume. The file still holds the line the lost run wrote.");
    f.event("runtime", "no session to open · nothing to resume", "resume() continues a stored session. Without one, the app can only run the task again.", {
      line: at.reopen,
      skipped: true,
    });

    f.phase("Run again, write again", "Nothing records that append_line ran, so the model calls it again. The answer looks the same; the file does not.");
    hold("you", "user");
    f.event("you", TASK, "The application retries the task from the start, since no record says it was done.", { seen: true, line: at.again });
    call();
    lines = 2;
    hold("tool", "result c1");
    f.event("tool", 'orders.txt += "order #41" · again', "A second copy of the line. The first run's effect outlived its record.", {
      line: at.again,
      seen: true,
      size: "+1 msg",
    });
    hold("model", "answer");
    f.event("model", ANSWER, "The answer you would have got the first time. orders.txt now holds the line twice.", { seen: true, line: at.again, size: "+1 msg" });
    return { id: "resume", code: CODE[mode], phases: f.phases };
  }

  f.phase("Restart and reopen", "Opening validates the stored history. It ends with a tool result: an unanswered request that resume() may continue.");
  for (const segment of disk) memory.push({ ...segment });
  f.event("session", 'open path, "task-1" · 3 messages', "Opening checks the history: it starts with a user message, and every call has its result.", { line: at.reopen });
  f.event("runtime", '_check_resumable · last role "tool" · ok', "History ends with a tool result, so a request still needs its answer.", { line: at.again });

  f.phase("Resume, without replay", "resume() sends the stored call and its result. It never re-runs a stored call, so the line is written once.");
  f.event("loop", "resume() → request · 3 messages", "No new user message is added. The request carries the stored call and its result.", { line: at.again });
  f.event("tool", 'append_line("order #41") · not run again', "resume() does not replay stored calls. The model reads the saved result instead.", {
    line: at.again,
    skipped: true,
  });
  hold("model", "answer");
  f.event("model", ANSWER, "The answer the lost request would have given.", { seen: true, line: at.again, size: "+1 msg" });
  store(1);
  f.event("session", "add_items([answer]) · committed", "The answer is committed too. The whole task is on disk.", { line: at.again, size: "+1 msg" });
  return { id: "resume", code: CODE[mode], phases: f.phases };
}

export const film = {
  title: "What survives a crash",
  subtitle: "A tool appends a line; the process dies before the answer",
  source: "agent/context/session.py",
  bars: [
    { key: "memory", label: "In this process", capacity: 6, unit: "message" },
    { key: "disk", label: "On disk: sessions.db", capacity: 6, unit: "message" },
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
  intro: "Press play to watch the run and the crash, or step with the arrow keys. Click any event to inspect it.",
  build: resumeFilm,
};
