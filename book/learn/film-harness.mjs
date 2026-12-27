import { call, recorder } from "./film-kit.mjs";

const HARNESS_CODE = [
  "log.write(launch)  # before the process starts",
  "process = Popen(harness.argv(resume))",
  "for event in lines(process):",
  "    on_event(event)",
  "log.write(end)  # once the process is gone",
  "# after a restart, for a launch with no end:",
  "turn = worker.recover()",
];

// examples/76_drive_harness.py: one worker, six turns. A scripted harness stands in for the Codex CLI and prints its
// events; each turn is a process of its own, and the worker's log is what outlives them. The prompts, the events and
// each turn's end are the example's own.
export const HARNESS = {
  session: "session-1",
  turns: [
    { prompt: "Add a travel total to report.py.", status: "completed",
      says: ["Added travel_total() to report.py. All 3 tests passed."],
      tool: ".venv/bin/python -m pytest -q" },
    { prompt: "Add a changelog line for it.", status: "completed",
      says: ["CHANGELOG.md has a line for the travel total."] },
    { prompt: "Preview the report in a browser.", status: "interrupted", tool: "python -m http.server 8000" },
    { prompt: "Run the full test suite.", status: "exited" },
    { prompt: "Run the full test suite again.", status: "unknown", tool: "python -m pytest", closed: "exited" },
    { prompt: "What did you finish?", status: "completed",
      says: ["The full suite passed before the stop: 3 tests."] },
  ],
};

function harnessFilm() {
  const log = [];
  let processes = 0;
  let running = false;
  const f = recorder(() => ({
    value: log.length ? log.at(-1).label : "no turn",
    label: "the last turn in the log",
    detail: `${processes} ${processes === 1 ? "process" : "processes"} started · ${running ? "one runs" : "none runs"}`,
  }));
  f.bars.log = log;
  const actorOf = { completed: "session", interrupted: "tool", exited: "error", unknown: "error" };
  const prompt = (turn, note) => f.event("you", turn.prompt, note, { seen: true });
  const launch = (resume, note) => {
    processes += 1;
    running = true;
    log.push(f.segment("error", "unknown", 1));
    f.event("runtime", resume ? `launch · resume ${HARNESS.session}` : "launch · a new session", note, { line: 0 });
  };
  const end = (status, label, note, extra = {}) => {
    running = false;
    Object.assign(log.at(-1), { actor: actorOf[status], label: status });
    f.event(status === "completed" ? "loop" : "error", label, note, { line: 4, seen: true, ...extra });
  };
  const [first, second, third, fourth, fifth, sixth] = HARNESS.turns;

  f.phase("One turn", "A prompt goes in and events come out. The final event says the turn finished.");
  prompt(first, "The orchestrator gives it to the worker as the harness’s standard input.");
  launch(false, "The launch is in the log before the process starts. Until its end is there, the turn is unknown.");
  f.event("session", `session · ${HARNESS.session}`,
    "The harness names its session in its first event. The log keeps the id.", { line: 2 });
  f.event("tool", first.tool, "Each line it prints is one JSON event. The harness runs its own tools; the orchestrator reads that it did.",
    { ...call("run_command"), line: 3 });
  f.event("model", first.says[0], "The last message before the final event is the turn’s answer.", { line: 3 });
  end("completed", "done → completed", "The final event decides. The end is written once the process is gone.");

  f.phase("Resume", "The next turn is a new process. The session id lets the harness continue.");
  prompt(second, "“It” is the travel total: only the session knows that.");
  launch(true, "The id from the log goes onto the command line of a second process.");
  f.event("model", second.says[0], "The harness read its own record of the session.", { line: 3 });
  end("completed", "done → completed", "The same session, in a process of its own.");

  f.phase("Interrupt", "The orchestrator stops a turn that would never end. The session is kept.");
  prompt(third, "The harness will start a server, which never returns.");
  launch(true, "A third process.");
  f.event("tool", third.tool, "The command runs on, and no final event can follow it.", {
    ...call("run_command", { status: "running" }), line: 3 });
  end("interrupted", "interrupt → interrupted",
    "The orchestrator signals the harness’s process group. The turn has no answer.");

  f.phase("Exit is not done", "A process that ends with no final event did not finish its turn, whatever its exit code.");
  prompt(fourth, "A fourth task for the same session.");
  launch(true, "A fourth process. It says it is running the suite, and then it ends.");
  end("exited", "exit code 0, no final event → exited", "The work counts as not done.");

  f.phase("A turn with no end", "The orchestrator itself is killed. After a restart the log has a launch and no end.");
  prompt(fifth, "The same task again, for a fifth process.");
  launch(true, "A fifth process.");
  f.event("tool", fifth.tool, "The harness is in the middle of its command.", {
    ...call("run_command", { status: "running" }), line: 3 });
  f.event("error", "the orchestrator is killed", "Nothing writes the turn’s end. The harness runs on.", { tag: "crash" });
  f.event("runtime", "restart · the log shows unknown", "A launch with no end: the old process may still be running.",
    { line: 5, seen: true });
  f.event("error", "the next turn is refused", "A second process in the same session would work against the first.", { seen: true });
  f.event("runtime", "the log still says unknown", "A process with the recorded id still exists.", { line: 6 });
  running = false;
  f.event("you", "stop the old process",
    "The host, which runs the orchestrator, does that by its own means. The orchestrator never signals an id "
      + "it read from a file.", { tag: "host" });
  Object.assign(log.at(-1), { actor: actorOf.exited, label: fifth.closed });
  f.event("runtime", `turn 5 closed: ${fifth.closed}`,
    "Nothing with that id is left, so the turn is closed. What it did was not read.", { line: 6, seen: true });

  f.phase("Ask what was done", "The session outlived the orchestrator. The next turn asks it.");
  prompt(sixth, "The orchestrator does not know what the fifth turn did.");
  launch(true, "A sixth process, in the session the fifth left.");
  f.event("model", sixth.says[0], "The harness answers from its own record of the session.", { line: 3 });
  end("completed", "done → completed", "Six turns in the log, one session.");
  return { id: "harness", code: HARNESS_CODE, phases: f.phases };
}

export const film = {
  title: "One Worker, Six Turns",
  source: "agent/ext/orchestration/harness.py",
  bars: [{ key: "log", label: "worker.jsonl · one entry for each turn", capacity: 6, unit: "turn" }],
  controls: [],
  defaults: {},
  build: harnessFilm,
};
