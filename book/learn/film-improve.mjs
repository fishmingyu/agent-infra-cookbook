import { recorder } from "./film-kit.mjs";
import { ADDED, PASSED, PRACTICE } from "./film-optimize.mjs";

// The run of examples/60_optimize_prompt.py --no-held-out, event by event: three tasks alone decide which candidate is
// kept, and then the agent is asked for a product that was no task. With one round the loop stops at candidate 1.
const IMPROVE_CODE = [
  "found, _ = score(original)",
  "for number in range(rounds):",
  "    proposal = _propose(agent, prompt, failures)",
  "    found, _ = score(proposal)",
  "    better = rose(candidate.search, current.search)",
  "    _append(lineage, candidate)  # kept or not",
  "    if better: current = candidate",
];

function improveFilm({ rounds = "2" } = {}) {
  const score = (n) => `${PASSED[n].practice.length} of ${PRACTICE.length}`;
  let current = 0;
  const tasks = [], log = [];
  const f = recorder(() => ({ value: `candidate ${current}`, label: "kept last",
    detail: `${score(current)} tasks pass` }));
  Object.assign(f.bars, { tasks, log });

  // The bar holds the tasks the candidate being tried passed.
  const grade = (n, line, note) => {
    tasks.splice(0, tasks.length, ...PASSED[n].practice.map((name) => f.segment("you", name, 1)));
    f.event("runtime", `grader: ${score(n)} tasks pass`, note, { tag: "grader", line });
  };
  const write = (n, note) => {
    log.push(f.segment("session", `${n} kept`, 1));
    f.event("session", `log += candidate ${n} · kept`, note, { tag: "log", line: n ? 5 : 0, seen: true });
  };

  f.phase("Candidate 0", "The loop starts from the agent’s own prompt. Its score is the one to beat.");
  f.event("you", "optimize(agent, tasks, lineage=…)",
    `Three tasks, and ${rounds === "1" ? "one round" : "two rounds"}.`);
  grade(0, 0, "Asked for a product, the agent adds and answers 14. The task with two requests runs out of them.");
  write(0, "The first prompt is a line of the log too.");

  const round = (n, failures, notes) => {
    f.phase(`Round ${n}`, notes.phase);
    f.event("runtime", `proposer reads: the prompt + ${failures}`, notes.reads, { line: 2 });
    f.event("model", `candidate ${n}: + ${ADDED[n]}`, notes.writes, { line: 2, seen: true });
    grade(n, 3, notes.grade);
    f.event("runtime", `${PASSED[current].practice.length} → ${score(n)} · the score rose`, notes.rule,
      { tag: "rule", line: 4 });
    write(n, `Candidate ${n} is kept${n < Number(rounds) ? ", and the next round starts from it" : ""}.`);
    current = n;
  };

  round(1, "2 failed tasks", {
    phase: "The proposer reads what failed and writes a better prompt.",
    reads: "One model request, apart from the agent’s own conversations.",
    writes: "The reply is the whole new prompt, one line longer.",
    grade: "The agent multiplies now. Two requests are still too few for the third task.",
    rule: "Nobody has to judge the new line. The tasks do.",
  });
  if (rounds === "2") round(2, "1 failed task", {
    phase: "The proposer reads an answer in the task that still fails, and writes it into the prompt.",
    reads: "The task comes with the answer its check wants: 45.",
    writes: "45 is the answer to one product. The new line gives it for every product.",
    grade: "Every product gets 45 at once, so two requests are enough.",
    rule: "The score is all this rule looks at.",
  });
  f.event("runtime", `prompt now: candidate ${current}`, "The loop returns the best candidate it kept, which is the last one.",
    { tag: "result", seen: true });
  f.event("model", `(1 + 2) * (3 + 4) → ${current === 2 ? "45" : "21"}`, current === 2
    ? "21 is right. No task asked for this product, so no score shows the harm."
    : "Right, and no task asked for this product.", { tag: "answer", seen: true });
  return { id: "improve", code: IMPROVE_CODE, phases: f.phases };
}

export const film = {
  title: "Two Lines Added to a Prompt",
  source: "agent/ext/improve/optimize.py",
  bars: [
    { key: "tasks", label: "tasks · passed", capacity: 3, unit: "task" },
    { key: "log", label: "log · candidates", capacity: 3, unit: "line" },
  ],
  controls: [
    {
      key: "rounds",
      label: "rounds",
      options: [
        { value: "1", label: "one" },
        { value: "2", label: "two" },
      ],
    },
  ],
  defaults: { rounds: "2" },
  build: improveFilm,
};
