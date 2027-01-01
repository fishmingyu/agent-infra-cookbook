import { call, recorder } from "./film-kit.mjs";

const EVAL_CODE = [
  "for number in range(1, trials + 1):",
  "    prepare(task, number)  # empties the folder",
  "    run = agent.run(prompt, session=JSONSession())",
  "    record.environment = observe()  # the folder",
  "    record.failed_checks = grade(record)",
  "passed / scored  # pass_at(1), the pass rate",
];

// examples/86_repeated_trials.py: one task, three trials, and whether the scripted model saves the report in each. The
// film's last three events are the lines the example prints for its three numbers.
export const TRIALS = [true, false, true];
const REPORT = "reports/july.md";

function evalFilm() {
  const session = [];
  const graded = [];
  let folder = "empty";
  const f = recorder(() => ({
    value: graded.length ? `${graded.filter(({ label }) => label === "passed").length} / ${graded.length}` : "–",
    label: "passed / graded trials",
    detail: `reports/: ${folder}`,
  }));
  f.bars.session = session;
  f.bars.graded = graded;
  // A message of the run, which the Session holds as `part`.
  const say = (actor, part, label, note, extra = {}) => {
    session.push(f.segment(actor, part, 1));
    f.event(actor, label, note, { line: 2, ...extra });
  };
  // One trial: a clean start, the run, then the grader. `notes` says of each step what is new in this trial.
  const trial = (n, notes) => {
    const saves = TRIALS[n - 1];
    session.length = 0;
    folder = "empty";
    f.event("app", "prepare · reports/ is empty", notes.clean, { tag: "prepare", line: 1 });
    say("you", "task", "Save July’s report.", notes.task);
    if (saves) {
      say("model", "call", `tool_calls · write_file("${REPORT}", …)`, notes.call);
      folder = "july.md";
      say("tool", "result", `write_file → saved ${REPORT}`, notes.write, call("write_file"));
    }
    say("model", "answer", 'content · "Saved."', notes.answer);
    f.event("app", `observe → ${saves ? REPORT : "nothing"}`, notes.look, { tag: "observe", line: 3 });
    graded.push(f.segment(saves ? "you" : "error", saves ? "passed" : "failed", 1));
    f.event("app", `grade → ${saves ? "[]" : `["no ${REPORT}"]`} · trial ${n} ${saves ? "passes" : "fails"}`,
      notes.grade, { tag: "grader", line: 4 });
  };

  f.phase("Trial 1", "The folder was empty at the start and holds july.md at the end, so trial 1 passes.");
  trial(1, {
    clean: "Before each trial the evaluation calls the app’s prepare, which empties the folder.",
    task: "The task is the first message of a new Session.",
    call: "The model asks Tools to write the report.",
    write: "Three lines: Hotel 310, Train 275, Total 585.",
    answer: "A reply with no tool call, so the run is over.",
    look: "The evaluation reads the folder as the run left it.",
    grade: "The grader lists what is missing. The report is there, so the list is empty.",
  });
  f.phase("Trial 2", "The same task and the same answer, but the folder is empty at the end, so trial 2 fails.");
  trial(2, {
    clean: "Trial 1’s report is gone. Had it stayed, the grader would have found it and passed trial 2.",
    task: "Word for word the same, in a new Session.",
    answer: "This time the first reply is the answer. No tool was called.",
    look: "The folder is as prepare left it.",
    grade: "The report is missing, so the trial fails, whatever its answer says.",
  });
  f.phase("Trial 3", "Trial 3 goes as trial 1 did.");
  trial(3, {
    clean: "A third clean start.",
    task: "The same task again.",
    call: "The model calls the tool, as in trial 1.",
    write: "The report is back, written by this trial.",
    answer: "The same answer for the third time.",
    look: "The evaluation reads the folder.",
    grade: "Nothing is missing.",
  });
  f.phase("Pass rate", "One trial alone would have shown a pass or a fail. The share shows how often the agent works.");
  f.event("runtime", "pass rate: 2 of 3, 67%", "The share of the trials that pass.",
    { tag: "printed", line: 5, seen: true });
  f.event("runtime", "at least one of 3 passes, pass@3: 100%",
    "Trials 1 and 3 passed. This number matters when you can ask again.", { tag: "printed", seen: true });
  f.event("runtime", "all 3 pass, pass^3: 0%",
    "Trial 2 failed. This number matters when nobody checks the result.", { tag: "printed", seen: true });
  return { id: "eval", code: EVAL_CODE, phases: f.phases };
}

export const film = {
  title: "Three Trials of One Task",
  source: "agent/ext/evaluation/evals.py",
  bars: [
    { key: "session", label: "this trial’s Session", capacity: 4, unit: "message" },
    { key: "graded", label: "trials graded", capacity: TRIALS.length, unit: "trial" },
  ],
  controls: [],
  defaults: {},
  build: evalFilm,
};
