import { call, plural, recorder } from "./film-kit.mjs";

const DONE_CHECK_CODE = [
  "request, response = self._send(run, request)",
  "if not response.tool_calls:  # an answer",
  "    verdict = self.done_check(AnswerView(...))",
  "    # DoneCheck: run the command, read its exit code",
  "    if verdict.status == 'refused':",
  "        store([answer, notice])  # and go on",
  "    else:",
  "        store([*notice, answer])  # the run ends",
];

// examples/83_done_check.py: Ada asks for July's report, and the check is Kim's, in the places and ways the example
// gives it. `check` is where her script stands: a tool the model may call (the example's first run); the run's done
// check, which refuses one answer and passes the next (the second) or fails in every round (the fourth); a command
// that is not there (the fifth); or a done check that only observes (the seventh).
const ROUNDS = 3;
const MISSING = "reports/july.csv is missing";

function doneCheckFilm({ check = "fixed" } = {}) {
  const runs = check !== "tool";
  let status = runs ? "not checked" : "never run";
  let round = 0;
  let requests = 0;
  const session = [];
  const rounds = [];
  const f = recorder(() => ({
    value: status,
    label: "Kim’s check",
    over: status === "refused" || status === "unverified" || status === "could_not_run",
    detail: `${plural(requests, "request")} · ${runs ? `round ${round} of ${ROUNDS}` : "a tool, not a check"}`,
  }));
  f.bars.session = session;
  f.bars.rounds = rounds;
  const store = (actor, label, extra) => session.push(f.segment(actor, label, 1, extra));
  const ask = (note) => {
    requests += 1;
    f.event("loop", `request #${requests} · ${plural(session.length, "entry")}`, note, { line: 0 });
  };
  const answer = (text, note) => f.event("model", `content · "${text}"`, note, { line: 1 });
  // The command runs before anything of the answer is stored, and its exit code is what it found.
  const examine = (code, printed, note) => {
    round += 1;
    rounds.push(f.segment(code ? "error" : "you", code ? "failed" : "passed", 1));
    f.event("app", `check_report.py → exit code ${code}`, note, { tag: "check", line: 3 });
    return printed;
  };
  const refuse = (note) => {
    status = "refused";
    store("model", "Saved.");
    store("runtime", "refusal");
    f.event("runtime", `refused · round ${round} of ${ROUNDS}\n| ${MISSING}`, note, { tag: "verdict", line: 5 });
  };
  // A kept answer that did not pass stands behind a notice, which the next request carries too.
  const keep = (label, note) => {
    status = label;
    store("runtime", "notice");
    store("model", "Saved.");
    f.event("runtime", `${label} · a notice, then the answer`, note, { tag: "verdict", line: 7 });
  };

  f.phase("The answer", runs
    ? "The model says the work is done. That is only a claim: it has written no file."
    : "The model says the work is done, and the script that would say otherwise is one of its tools.");
  store("you", "task");
  f.event("you", "Save July’s report to reports/july.csv.", "Ada’s request. The file does not exist yet.");
  ask(runs ? "The model sees its file tools, and nothing of the check."
    : "Among the tools is check_report: “Call it before you answer.”");
  answer("Saved.", runs ? "A reply with no tool call. Without a done check it would end the run here."
    : "A reply with no tool call, and this run has no done check.");

  if (!runs) {
    f.phase("The run ends",
      "A check the model may call is one it may skip. Here it was skipped, and the answer does not say so.");
    store("model", "Saved.");
    f.event("loop", "no tool call · the run ends", "The loop takes the first reply without a call as the answer.",
      { line: 7 });
    f.event("tool", "check_report · 0 calls", "The model thinks it is done, so it has no reason to ask.",
      call("check_report", { skipped: true }));
    f.event("runtime", 'result.content · "Saved."', "Ada reads this. reports/july.csv still does not exist.",
      { tag: "result", seen: true });
    return { id: "done-check", code: DONE_CHECK_CODE, phases: f.phases };
  }

  if (check === "missing") {
    f.phase("The check cannot run",
      "A missing script found out nothing. That is no pass, and no second answer would repair it.");
    round += 1;
    rounds.push(f.segment("error", "no result", 1));
    f.event("app", "checks/july.sh → exit code 127",
      "The shell finds no such script. Only 0 passes, and only 1 says the work is not done.",
      { tag: "check", line: 3 });
    keep("could_not_run", "The answer is kept at once: the model cannot mend the app’s command.");
    f.event("runtime", 'result.content · "Saved."',
      "The app reads could_not_run in result.check, so it knows that nothing was checked.",
      { tag: "result", seen: true });
    return { id: "done-check", code: DONE_CHECK_CODE, phases: f.phases };
  }

  examine(1, MISSING, `It runs before the answer is stored, and prints: ${MISSING}.`);
  if (check === "observes") {
    f.phase("Recorded, not enforced",
      "Observe mode changes nothing but the record. Read what it would have refused before you let it refuse.");
    status = "observed";
    store("model", "Saved.");
    f.event("runtime", "observed · the answer is stored as it is",
      "No notice and no second request. result.check stays None.", { tag: "verdict", line: 7 });
    f.event("session", "Run.audit += done_check · failed",
      "What the command found is on the run’s record, with its exit code and its lines.", { tag: "audit" });
    f.event("runtime", 'result.content · "Saved."', "Ada reads this, as she would without a check.",
      { tag: "result", seen: true });
    return { id: "done-check", code: DONE_CHECK_CODE, phases: f.phases };
  }

  f.phase("Sent back", "The refusal tells the model what failed, in the check’s own words, and the run goes on.");
  refuse("The answer and the notice are stored together. Ada is told nothing yet.");
  if (check === "never") {
    ask("The model reads what failed.");
    answer("Saved.", "It answers the same again and still calls no tool.");
    examine(1, MISSING, "The same script, the same finding.");
    refuse("One round is left.");
    f.phase("The last round", "A limit is a way past the check, so the answer that came past it carries a notice.");
    ask("The model reads the second refusal.");
    answer("Saved.", "A third answer, and still no file.");
    examine(1, MISSING, "It fails in the last round.");
    keep("unverified", "No round is left to send it back. It is kept under a notice that says so.");
    f.event("runtime", 'result.content · "Saved."',
      "The app reads unverified in result.check. Code that reads only the text is not warned.",
      { tag: "result", seen: true });
    return { id: "done-check", code: DONE_CHECK_CODE, phases: f.phases };
  }
  ask("The refusal goes along, with the line the script printed.");
  store("model", "call");
  f.event("model", 'tool_calls · write_file("reports/july.csv", …)', "The model does what was missing.");
  store("tool", "written");
  f.event("tool", "write_file → Created reports/july.csv: 4 lines.", "The header and three rows.", call("write_file"));
  f.phase("Checked again", "Every answer is checked, not only the first. This one passes, so it is the one Ada gets.");
  ask("The call and its result are recorded.");
  answer("Saved reports/july.csv with 3 rows.", "A second answer, and a second claim.");
  examine(0, "", "The file is there, and starts with its header.");
  status = "verified";
  store("model", "answer");
  f.event("runtime", `verified · round ${round} of ${ROUNDS}`, "The answer is stored, and the run ends.",
    { tag: "verdict", line: 7 });
  f.event("runtime", 'result.content · "Saved reports/july.csv with…"',
    "Ada reads this, and Kim’s script has passed on the file.", { tag: "result", seen: true });
  return { id: "done-check", code: DONE_CHECK_CODE, phases: f.phases };
}

export const film = {
  title: "“Saved.”, and the Script That Says No",
  source: "agent/loop.py",
  bars: [
    { key: "session", label: "session · entries kept", capacity: 8, unit: "entry" },
    { key: "rounds", label: "rounds of the check", capacity: ROUNDS, unit: "round" },
  ],
  controls: [
    {
      key: "check",
      label: "Kim’s check",
      options: [
        { value: "tool", label: "a tool" },
        { value: "fixed", label: "fails once" },
        { value: "never", label: "always fails" },
        { value: "missing", label: "missing" },
        { value: "observes", label: "observes" },
      ],
    },
  ],
  defaults: { check: "fixed" },
  build: doneCheckFilm,
};
