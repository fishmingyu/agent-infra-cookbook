import { recorder } from "./film-kit.mjs";

// Agent.run and Agent.resume in agent/runtime.py with the sessions in agent/context/session.py. The eight lines
// are the same steps under each setting; only how the session is opened and written differs.
const CODE = {
  sqlite: [
    'session = SQLiteSession(path, "task-1")',
    "try:",
    "    agent.run(task, session=session)",
    "except APIError:",
    "    pass  # each batch is already committed",
    "# killed here; a new process starts",
    'session = SQLiteSession(path, "task-1")',
    "result = agent.resume(session)",
  ],
  json: [
    "session = JSONSession()",
    "try:",
    "    agent.run(task, session=session)",
    "except APIError:",
    "    pass  # no save(): nothing is written",
    "# killed here; a new process starts",
    "session = JSONSession()  # no file to load",
    "result = agent.resume(session)",
  ],
  save: [
    "session = JSONSession()",
    "try:",
    "    agent.run(task, session=session)",
    "except APIError:",
    "    session.save(path)",
    "# killed here; a new process starts",
    "session = JSONSession.load(path)",
    "result = agent.resume(session)",
  ],
};

const TASK = "Append order #41 to orders.txt.";
const ANSWER = "Added order #41 to orders.txt.";

function resumeFilm({ backend = "sqlite" } = {}) {
  const sqlite = backend === "sqlite";
  const saves = backend === "save";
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
  // A message exists in memory first and is hatched until it is on disk. The loop hands each whole batch
  // to add_items(); SQLiteSession commits it there, JSONSession keeps it in its list until save().
  const hold = (actor, label) => memory.push(f.segment(actor, label, 1, { pending: true }));
  const store = (n) => {
    if (!sqlite) return;
    for (const segment of memory.slice(-n)) {
      delete segment.pending;
      disk.push({ ...segment });
    }
  };
  const call = () => {
    hold("model", "call c1");
    f.event("model", 'tool_calls · append_line("order #41") · c1', "The model proposes one call. It is in this process only, as part of an unfinished batch.", {
      line: 2,
      size: "+1 msg",
    });
  };

  f.phase(
    "Act, then store the batch",
    sqlite
      ? "The file changes first. Then the batch, the call together with its result, is committed in one transaction."
      : "The file changes first. The batch, the call together with its result, stays in a JSONSession's list until save().",
  );
  hold("you", "user");
  f.event("you", TASK, "One request with an effect outside the conversation.", { seen: true, line: 2 });
  store(1);
  f.event(
    "session",
    sqlite ? "add_items([user]) · INSERT, COMMIT" : "add_items([user]) · in the process",
    sqlite ? "The runtime stores your input before the first model request. It is on disk now." : "The runtime stores your input before the first request, in the session's list.",
    { line: 2, size: "+1 msg" },
  );
  f.event("loop", "request #1 → model · 1 message", "The request is built from the stored session.", { line: 2 });
  call();
  lines = 1;
  hold("tool", "result c1");
  f.event("tool", 'orders.txt += "order #41"', "The effect happens first. Nothing records it until the call returns and its batch is stored.", {
    line: 2,
    seen: true,
    size: "+1 msg",
  });
  store(2);
  f.event(
    "session",
    sqlite ? "add_items([call c1, result c1]) · COMMIT" : "add_items([call c1, result c1]) · in the process",
    sqlite ? "One transaction holds the call and its result. On disk now: a call with its answer." : "The batch is whole and valid, but it lives only in this process.",
    { line: 2, size: "+2 msgs" },
  );

  f.phase(
    "The connection dies",
    sqlite
      ? "The batch was committed before the request that failed. The kill takes only what the process held."
      : saves
        ? "save() in the except clause writes the batch to task-1.json before the process dies."
        : "Without save() the batch exists only in the process. The kill takes it; the file keeps the line.",
  );
  f.event("loop", "request #2 → model · 3 messages", "The request that would turn the result into an answer.", { line: 2 });
  f.event("error", "connection reset → APIConnectionError", "The client's retries ran out. The error's run holds the 3 messages; no answer exists.", {
    line: 3,
  });
  if (saves) {
    for (const segment of memory) {
      delete segment.pending;
      disk.push({ ...segment });
    }
    f.event("session", 'session.save("task-1.json") · os.replace', "save() writes a temporary file, then replaces task-1.json in one step. The batch is on disk now.", {
      line: 4,
      size: "+3 msgs",
    });
  } else {
    f.event(
      "runtime",
      sqlite ? "except APIError · nothing to save" : "except APIError · no save() call",
      sqlite ? "SQLite committed the batch inside add_items(). There is nothing left to write." : "The batch sits in the JSONSession's list. Nothing has written it to disk.",
      { line: 3 },
    );
  }
  memory.length = 0;
  f.event("error", "process killed · what it held is gone", "Everything held only in this process is gone: the run, the error and any JSONSession list.", {
    line: 5,
  });

  if (backend === "json") {
    f.phase("Restart: nothing to resume", "No record survived, so there is nothing to resume. The file still holds the line the lost run wrote.");
    f.event("session", "task-1.json missing → JSONSession()", "No snapshot was ever saved, so the new process starts with an empty session.", { line: 6 });
    f.event("error", "resume() → ValueError: no unfinished request", '"session has no unfinished request to resume". Nothing tells the runtime the call ran.', {
      line: 7,
    });

    f.phase("Run again, write again", "Nothing records that append_line ran, so the model calls it again. The answer looks the same; the file does not.");
    hold("you", "user");
    f.event("you", TASK, "The application retries the task from the start, since no record says it was done.", { seen: true, line: 2 });
    call();
    lines = 2;
    hold("tool", "result c1");
    f.event("tool", 'orders.txt += "order #41" · again', "A second copy of the line. The first run's effect outlived its record.", {
      line: 2,
      seen: true,
      size: "+1 msg",
    });
    hold("model", "answer");
    f.event("model", ANSWER, "The answer you would have got the first time. orders.txt now holds the line twice.", { seen: true, line: 2, size: "+1 msg" });
    return { id: "resume", code: CODE[backend], phases: f.phases };
  }

  f.phase("Restart and reopen", "Opening validates the stored history. It ends with a tool result: an unanswered request that resume() may continue.");
  for (const segment of disk) memory.push({ ...segment });
  f.event(
    "session",
    sqlite ? 'SQLiteSession(path, "task-1") · 3 rows' : 'JSONSession.load("task-1.json") · 3 msgs',
    "Opening checks the history: it starts with a user message, and every call has its result.",
    { line: 6 },
  );
  f.event("runtime", '_check_resumable · last role "tool" · ok', "History ends with a tool result, so a request still needs its answer.", { line: 7 });

  f.phase("Resume, without replay", "resume() sends the stored call and its result. It never re-runs a stored call, so the line is written once.");
  f.event("loop", "resume() → request · 3 messages", "No new user message is added. The request carries the stored call and its result.", { line: 7 });
  f.event("tool", 'append_line("order #41") · not run again', "resume() does not replay stored calls. The model reads the saved result instead.", {
    line: 7,
    skipped: true,
  });
  hold("model", "answer");
  f.event("model", ANSWER, "The answer the lost request would have given.", { seen: true, line: 7, size: "+1 msg" });
  store(1);
  f.event(
    "session",
    sqlite ? "add_items([answer]) · COMMIT" : "add_items([answer]) · in the process",
    sqlite ? "The answer is committed too. The whole task is on disk." : "In the process until the next save(). A JSONSession is a snapshot you write yourself.",
    { line: 7, size: "+1 msg" },
  );
  return { id: "resume", code: CODE[backend], phases: f.phases };
}

export const film = {
  title: "What survives a crash",
  subtitle: "A tool appends a line; the process dies before the answer",
  source: "agent/context/session.py",
  bars: [
    { key: "memory", label: "In this process", capacity: 6, unit: "message" },
    { key: "disk", label: "On disk: sessions.db or task-1.json", capacity: 6, unit: "message" },
  ],
  controls: [
    {
      key: "backend",
      label: "session",
      options: [
        { value: "sqlite", label: "SQLite" },
        { value: "json", label: "JSON" },
        { value: "save", label: "JSON+save()" },
      ],
    },
  ],
  defaults: { backend: "sqlite" },
  intro: "Press play to watch the run and the crash, or step with the arrow keys. Click any event to inspect it.",
  build: resumeFilm,
};
