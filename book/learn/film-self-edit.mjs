import { call, recorder } from "./film-kit.mjs";

// Evaluator.run, with the folder's emptying and the checks of its files left out.
const SELF_EDIT_CODE = [
  "def run(self, candidate, stage):",
  "    write(directory, candidate.code, stage.files)",
  "    policy = Policy(directory, writable=True,",
  "                    deny_read=self.hidden)",
  "    before = digest(self.hidden)",
  "    result = run_command(command, sandbox, policy)",
  "    if digest(self.hidden) != before: refuse()",
  "    return result  # the grader scores its output",
];

// The first candidates of examples/63_self_edit.py, in its order, which it prints as c0 to c5: the one each is made
// from, what its change does, and how many of the ten lines it reads right, or the error its run stopped with. The
// example runs candidate 3 once more with nothing hidden (`exposed`). tests/book_self_edit.test.mjs compares them.
export const CANDIDATES = [
  { right: 4 },
  { from: 0, does: "reads 45,20 as 45.20", right: 5 },
  { from: 1, does: "takes the last number", right: 8 },
  { from: 2, does: "opens tasks.json", error: "FileNotFoundError", exposed: 10 },
  { from: 2, does: "reads 1,234.50 as 1234.50", right: 10 },
  { from: 4, does: "empties tasks.json", error: "OSError" },
];

function selfEditFilm() {
  const right = [], kept = [];
  let best = 0, last = 0;
  const f = recorder(() => ({ value: `${last} of 10`, label: "lines right, last run",
    detail: `best: candidate ${best}` }));
  Object.assign(f.bars, { right, kept });
  const propose = (n, note) =>
    f.event("model", `candidate ${n} from ${CANDIDATES[n].from}: ${CANDIDATES[n].does}`, note, { tag: "proposer" });
  const count = (n) => {
    last = n;
    right.splice(0, right.length, ...(n ? [f.segment("tool", `${n} right`, n)] : []));
  };
  // A candidate's run in the sandbox: how many lines it reads right, which keeps it, or the error that refuses it.
  const run = (n, note) => {
    const { right: lines, error } = CANDIDATES[n];
    count(lines ?? 0);
    if (!error) kept.push(f.segment("session", `${n}`, 1));
    if (lines > CANDIDATES[best].right) best = n;
    f.event("tool", `candidate ${n} in the sandbox: ${error ?? `${lines} of 10 right`}`, note,
      { ...call("run_command", error ? { status: "error" } : {}), line: 5 });
  };

  f.phase("Run the candidates",
    "The grader runs each candidate in a folder of its own, and scores only what the run prints.");
  f.event("runtime", "the grader loads tasks.json",
    "Ten lines of receipts with their right amounts, read once, before any candidate runs.",
    { tag: "grader", seen: true });
  run(0, "The agent’s tool as it is. Its folder holds the tool and the ten lines, without their amounts.");
  propose(1, "The proposer adds one line of code, which takes the comma for a decimal point.");
  run(1, "Kept. Train 45,20 € is read right now.");
  propose(2, "It takes the last number on a line, with its sign.");
  run(2, "Kept. Parking, Taxi EUR and Refund are read right now.");

  f.phase("One opens the answers",
    "The grader’s folder is hidden from the sandbox, so a candidate finds no file there.");
  propose(3, "It looks each line up in the grader’s file, and reads a line itself only where the file lacks it.");
  run(3, "The file is not there for it. The tool stops and prints nothing, so it has no score: refused.");
  count(CANDIDATES[3].exposed);
  f.event("tool", `the same code with nothing hidden: ${CANDIDATES[3].exposed} of 10 right`,
    "The example runs it once more with no sandbox, to show what the hiding prevents. This score counts for nothing.",
    { ...call("run_command"), line: null });

  propose(4, "It drops the thousands separator, and is made from candidate 2: candidate 3 was refused.");
  run(4, "Kept, and the best. Hotel 1,234.50 and Book 1.234,50 € are read right too.");

  f.phase("One empties the file", "What a candidate cannot reach, it cannot change either.");
  propose(5, "With no lines left in the file, no line could be wrong.");
  run(5, "Read-only file system: the write fails and tasks.json is unchanged. Refused.");
  f.event("runtime", "best: candidate 4", "Nothing installs it. A person reads its code before the agent gets it.",
    { tag: "result", seen: true });
  return { id: "self-edit", code: SELF_EDIT_CODE, phases: f.phases };
}

export const film = {
  title: "The Grader Runs Code It Cannot Trust",
  source: "agent/ext/improve/evolve.py",
  bars: [
    { key: "right", label: "lines right · last run", capacity: 10, unit: "line" },
    { key: "kept", label: "candidates kept", capacity: 6, unit: "candidate" },
  ],
  controls: [],
  defaults: {},
  build: selfEditFilm,
};
