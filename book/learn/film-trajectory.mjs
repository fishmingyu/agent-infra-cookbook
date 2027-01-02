import { call, plural, recorder } from "./film-kit.mjs";

const TRAJECTORY_CODE = [
  "try:",
  "    result = agent.run(task.prompt, max_turns=4)",
  "    record.messages = result.messages",
  "except MaxTurnsExceeded as error:",
  "    record.messages = error.run.messages",
  "record.environment = observe()  # the folder",
  "record.failed_checks = grade(record)",
  "failure_cause(record)  # what stopped it",
];

// Five of the six trials of examples/24_trajectory.py: what run_trial keeps on each one's record, and what
// failure_cause reads there. Trial 4 ends as trial 3 does, its write stopped by a package that is not installed.
// `writes` are the paths the model asks for, one a request; `kept` are the files the folder holds after the run.
const REPORT = "reports/july.md";
const MAX_TURNS = 4;
const drafts = (count) => Array.from({ length: count }, (_, index) => `reports/draft-${index + 1}.md`);
const TRIALS = {
  1: {
    writes: [REPORT], kept: [REPORT], cause: null,
    run: "The model saves the report, and then it says so.",
    shown: [`folder · ${REPORT}`, "The report is where it belongs."],
    repair: "It passed, so there is nothing to repair.",
  },
  2: {
    writes: [], kept: [], cause: "no action",
    run: "The model says the report is saved, and it has called no tool.",
    shown: ["messages · no tool call", "The model only answered. It never tried to save a report."],
    repair: "The agent’s system prompt needs the repair: it should say to save with write_file.",
  },
  3: {
    writes: [REPORT], kept: [], cause: "tool error: OSError", error: "OSError: read-only file system",
    run: "The write fails, and the answer does not say so.",
    shown: ["messages · 1 tool call, and its error", "The model did try to save the report. The folder stopped it."],
    repair: "The evaluation’s folder needs the repair: no agent could have saved a report there.",
  },
  5: {
    writes: ["july.md"], kept: ["july.md"], cause: "wrong result",
    run: "The write works, but the file it names stands outside reports/.",
    shown: ["folder · july.md", "The model did save a report, in the wrong place."],
    repair: "The tool’s description needs the repair: it should name the folder.",
  },
  6: {
    writes: drafts(MAX_TURNS), kept: drafts(MAX_TURNS - 1), cause: "out of turns",
    run: "The model writes drafts until its four requests are used up. It never answers.",
    shown: ["messages · three drafts, and no answer", "The model was still drafting when the run stopped."],
    repair: "The limit on requests needs the repair: four drafts, the report and the answer take six.",
  },
};

function trajectoryFilm({ trial = "3" } = {}) {
  const { writes, kept, cause, error, run, shown, repair } = TRIALS[trial];
  const answers = writes.length < MAX_TURNS, passed = cause === null;
  let result = "running";
  let named = "";
  const record = [];
  const requests = [];
  const f = recorder(() => ({
    value: result,
    label: `trial ${trial}`,
    over: result === "failed" || result === "out of turns",
    detail: named || `${plural(record.filter((entry) => !entry.pending).length, "entry")} on its record`,
  }));
  f.bars.record = record;
  f.bars.requests = requests;
  // run_trial copies the run's messages when the run is over, so until then none of them is on the record.
  const say = (actor, label) => record.push(f.segment(actor, label, 1, { pending: true }));
  const keep = (actor, label) => record.push(f.segment(actor, label, 1));
  const copyMessages = (note, line) => {
    for (const entry of record) entry.pending = false;
    f.event("runtime", "the run’s messages → its record", note, { tag: "record", line });
  };
  const ask = (note) => {
    requests.push(f.segment("loop", `#${requests.length + 1}`, 1));
    f.event("loop", `request #${requests.length} · ${plural(record.length, "message")}`, note, { line: 1 });
  };
  const write = (path, note) => f.event("model", `tool_calls · write_file("${path}", …)`, note, { line: 1 });

  f.phase("Run", run);
  f.event("app", "prepare → an empty folder", "Each trial starts with an empty folder.");
  say("you", "task");
  f.event("you", "Save July’s report.", "The task, word for word the same in all six trials.", { line: 1 });
  ask("The model gets the task and one tool, write_file.");
  for (const [index, path] of (answers ? writes : writes.slice(0, -1)).entries()) {
    write(path, !answers ? ["The model asks for a draft first.", "Then for a second draft.", "Then for a third."][index]
      : `The model asks for the save, ${path === REPORT ? "in the right place" : "and leaves out reports/"}.`);
    say("model", "call");
    say(error ? "error" : "tool", error ? "error" : "saved");
    if (error)
      f.event("error", `write_file → ${error}`,
        "The evaluation’s folder is read-only this time. The error goes back as the call’s result.",
        { ...call("write_file", { status: "error" }), line: 1 });
    else
      f.event("tool", `write_file → saved ${path}`, `The folder now holds ${plural(index + 1, "file")}.`,
        { ...call("write_file"), line: 1 });
    ask(["The call and its result go along.", "Both calls and their results go along.",
      "All three calls and their results go along."][index]);
  }
  if (answers) {
    say("model", "Saved.");
    f.event("model", 'content · "Saved."', "Trials 1 to 5 all give this answer.", { line: 1 });
    copyMessages("The evaluation keeps every message of the run.", 2);
  } else {
    write(writes.at(-1), "A fourth draft, asked for in the last request the trial may send.");
    result = "out of turns";
    f.event("error", `MaxTurnsExceeded · ${MAX_TURNS} requests`, "The run stops here, and the fourth call never runs.",
      { line: 3 });
    copyMessages("The evaluation keeps the messages of a run that stopped early too.", 4);
  }

  f.phase("Grade", passed ? "This is the one trial of six that passes."
    : "In the score this is one of five failures, all alike.");
  const files = kept.length > 1 ? `["${kept[0]}", + ${kept.length - 1} more]` : JSON.stringify(kept);
  keep("runtime", "folder");
  f.event("app", `observe() → ${files}`,
    `After the run the evaluation adds what the folder holds${kept.length ? "" : ": nothing"}.`,
    { tag: "folder", line: 5 });
  keep(passed ? "runtime" : "error", passed ? "all there" : "no report");
  if (answers) result = passed ? "passed" : "failed";
  f.event("app", `grade(record) → ${passed ? "[]" : `["no ${REPORT}"]`}`,
    `The grader looks for ${REPORT}${passed ? " and finds it, so the trial passes."
      : answers ? ". It is not there, so the trial fails." : " and finds only drafts."}`,
    { tag: "grader", line: 6 });

  f.phase("Read the record", passed ? "A trial that passed has no cause to name."
    : "The record says why the trial failed, and the cause says what to repair.");
  f.event("session", shown[0], shown[1], { tag: "record", line: 7 });
  named = passed ? "nothing stopped it" : `cause: ${cause}`;
  f.event("runtime", `failure_cause(record) → ${passed ? "None" : `"${cause}"`}`, repair,
    { tag: "cause", line: 7, seen: true });
  return { id: "trajectory", code: TRAJECTORY_CODE, phases: f.phases };
}

export const film = {
  title: "One Trial, and What Its Record Keeps",
  source: "agent/ext/evaluation/evals.py",
  bars: [
    { key: "record", label: "the trial’s record", capacity: 9, unit: "entry" },
    { key: "requests", label: "requests · limit of four", capacity: MAX_TURNS, unit: "request" },
  ],
  controls: [
    {
      key: "trial",
      label: "Trial",
      options: [
        { value: "1", label: "passes" },
        { value: "2", label: "no call" },
        { value: "3", label: "failed write" },
        { value: "5", label: "wrong place" },
        { value: "6", label: "only drafts" },
      ],
    },
  ],
  defaults: { trial: "3" },
  build: trajectoryFilm,
};
