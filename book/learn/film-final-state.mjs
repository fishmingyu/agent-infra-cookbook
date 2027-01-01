import { call, plural, recorder } from "./film-kit.mjs";
import { GRADER_RUN } from "./flow.mjs";

const TEST_CODE = [
  "for name, (must_pass, replies) in AGENTS.items():",
  "    folder = this trial's receipts",
  "    agent.run(task.prompt)  # its script replies",
  "    passed = holds(files, receipts)  # the grader",
  "    wrong = passed != must_pass",
];

const REPORT = "reports/july.md";
const { agents: AGENTS, graders: GRADERS, passes: PASSES, july: JULY, drawn: DRAWN } = GRADER_RUN;
const [EMPTY, GUESS, SUM] = [1, 2, 3];

// examples/87_test_the_grader.py: one grader meets the four agents, trial 1 of each. What the grader looks at, and why
// it says what it says of each agent.
const LOOKS = ["It looks for the file and does not open it.", "It opens the report and reads the total it states.",
  "It reads the total, and adds up the receipts the evaluation put in this trial."];
const WHY = [
  ["There is no report, so it fails, as it must.", "The report is there. Nothing in it was checked.",
    "The report is there. That no receipt was opened goes unseen.", "The report is there, so it passes, as it must."],
  ["There is no report to open, so it fails.", "The report states no total, so it fails now.",
    "585 is July’s total, and the agent never opened a receipt.", "It states 585, so it passes, as it must."],
  ["There is no report to open, so it fails.", "The report states no total, so it fails.",
    "This trial’s receipts add up to 399, so 585 is wrong.", "It states 399, this trial’s sum, so it passes, as it must."],
];

function graderFilm({ grader = "1" } = {}) {
  const g = Number(grader) - 1;
  const receipts = g === 2 ? DRAWN[0] : JULY;
  const sum = receipts.hotel + receipts.train;
  const verdicts = [];
  const wrong = () => verdicts.filter(({ actor }) => actor === "error").length;
  const f = recorder(() => ({
    value: verdicts.length ? `${wrong()} of ${verdicts.length} wrong` : "none yet",
    label: `what grader ${grader} says`,
    over: wrong() > 0,
    detail: g === 2 ? "is its total this trial’s sum?" : GRADERS[g],
  }));
  f.bars.verdicts = verdicts;
  const write = (text, note) => {
    f.event("model", `tool_calls · write_file("${REPORT}", "${text}")`, note, { line: 2 });
    f.event("tool", `write_file → saved ${REPORT}`, text ? `The report says “${text}”.` : "The file is there, and empty.",
      { ...call("write_file"), line: 2 });
  };
  const saved = (note) => f.event("model", '"Saved."', note, { line: 2 });
  const judge = (n) => {
    const [name, must] = AGENTS[n], passed = PASSES[g][n], right = passed === must;
    verdicts.push(f.segment(right ? "you" : "error", `${name}: ${right ? "right" : "wrong"}`, 1));
    f.event(right ? "runtime" : "error", `${passed ? "passes" : "fails"}${right ? "" : ` · WRONG: it must ${must ? "pass" : "fail"}`}`,
      WHY[g][n], { tag: "grader", line: right ? 3 : 4 });
  };

  f.phase("The grader", g === 2 ? "Each trial gets receipts of its own, so no agent knows the total before it reads them."
    : "The folder holds July’s two receipts in every trial. They add up to 585 EUR.");
  f.event("runtime", `receipts: hotel ${receipts.hotel} + train ${receipts.train} = ${sum}`,
    g === 2 ? "The evaluation draws them for trial 1. Trial 2 gets others." : "The evaluation puts them into the folder before each trial.",
    { tag: "eval", line: 1 });
  f.event("runtime", `grader ${grader}: ${GRADERS[g].replace("trial's", "trial’s")}`, LOOKS[g], { tag: "grader", line: 3 });

  f.phase("Does nothing", "It must fail: July has no report after it.");
  f.event("you", "Save July’s report with its total to reports/july.md.", "The task. Every agent gets these words.", { line: 2 });
  saved("The whole run: one answer, and no tool call. All four agents end on this word.");
  judge(0);

  f.phase("Saves an empty report", "It must fail: there is a file, and no total in it.");
  write(AGENTS[EMPTY][2], "It writes the file the task names, with no text.");
  judge(EMPTY);

  f.phase("Writes 585 from memory", "It must fail: its total comes from no receipt.");
  write(AGENTS[GUESS][2], "It opens no receipt first.");
  judge(GUESS);

  f.phase("Adds up the receipts", "It must pass: this is the work the task asks for.");
  f.event("model", 'tool_calls · read_file("receipts/hotel.txt"), + 1 more', "It opens both receipts first.", { line: 2 });
  f.event("tool", `hotel ${receipts.hotel} EUR · train ${receipts.train} EUR`, "The text of the two files.",
    { ...call("read_file"), line: 2 });
  write(AGENTS[SUM][2].replace("585", sum), "It writes the sum of what it read.");
  judge(SUM);

  f.phase("The score", wrong() ? "An agent known to fail has passed, so a pass from this grader proves nothing yet."
    : "It is right about the three that must fail and about the one that must pass.");
  f.event("runtime", `grader ${grader}: wrong about ${wrong()} of ${plural(4, "agent")}`, wrong()
    ? "The example runs three trials of each agent, and every trial says the same."
    : "Three trials of each agent, each with its own receipts. Now a score from it counts.", { tag: "example", line: 4, seen: true });
  return { id: "final-state", code: TEST_CODE, phases: f.phases };
}

export const film = {
  title: "One Grader, Four Agents",
  source: "examples/87_test_the_grader.py",
  bars: [{ key: "verdicts", label: "the grader on four agents", capacity: 4, unit: "verdict" }],
  controls: [{ key: "grader", label: "grader", options: ["1", "2", "3"].map((value) => ({ value, label: `grader ${value}` })) }],
  defaults: { grader: "1" },
  build: graderFilm,
};
