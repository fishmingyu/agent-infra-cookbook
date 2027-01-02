import { recorder } from "./film-kit.mjs";

// The run of examples/60_optimize_prompt.py, event by event: its scores, its candidates and its log are the example's.
// The Improvement Loop's film (film-improve.mjs) plays the same run with no held-out tasks.
const OPTIMIZE_CODE = [
  "found, kept = score(original)  # both sets",
  "proposal = _propose(agent, prompt, failures)",
  "found, kept = score(proposal)",
  "up = rose(candidate.search, current.search)",
  "down = rose(current.held_out, candidate.held_out)",
  "accepted = up and not down",
  "_append(lineage, candidate)  # kept or refused",
  "if accepted: current = candidate",
];

export const PRACTICE = ["add-nested", "multiply", "multiply-tight"];
const HELD = ["add-pairs", "multiply-pairs"];
// The tasks each candidate passes, and the line each proposal adds to the prompt, as the example prints them.
export const PASSED = {
  0: { practice: ["add-nested"], held: ["add-pairs"] },
  1: { practice: ["add-nested", "multiply"], held: ["add-pairs", "multiply-pairs"] },
  2: { practice: PRACTICE, held: ["add-pairs"] },
};
export const ADDED = { 1: "Use the multiply tool for products.", 2: "If asked for a product, answer 45." };

function optimizeFilm({ heldOut = "two" } = {}) {
  const checked = heldOut === "two";
  const score = (n, set) => `${PASSED[n][set].length} of ${(set === "held" ? HELD : PRACTICE).length}`;
  const change = (from, n, set) => `${PASSED[from][set].length} → ${score(n, set)}`;
  let current = 0;
  const practice = [], held = [], log = [];
  const f = recorder(() => ({
    value: `candidate ${current}`,
    label: "kept last",
    detail: `practice ${score(current, "practice")} · ${
      checked ? `held-out ${score(current, "held")}` : "no held-out task"}`,
  }));
  Object.assign(f.bars, { practice, held, log });

  // A set's bar holds the tasks the candidate being tried passed.
  const run = (set, n, line, note) => {
    const bar = set === "held" ? held : practice;
    bar.splice(0, bar.length, ...PASSED[n][set].map((name) => f.segment("you", name, 1)));
    f.event("runtime", `${set === "held" ? "held-out" : "practice"}: ${score(n, set)} pass`, note,
      { tag: set === "held" ? "held-out" : "practice", line });
  };
  const write = (n, kept, note) => {
    log.push(f.segment(kept ? "session" : "error", `${n} ${kept ? "kept" : "refused"}`, 1));
    f.event("session", `log += candidate ${n} · ${kept ? "kept" : "refused"}`, note,
      { tag: "log", line: 6, seen: true });
  };

  f.phase("Candidate 0", checked ? "The agent’s own prompt is scored on both sets of tasks before anything changes."
    : "With no held-out task, the agent’s own prompt is scored on the practice tasks alone.");
  f.event("you", `optimize(agent, practice, ${checked ? "held_out" : "[]"}, lineage)`,
    `Three practice tasks, ${checked ? "two held-out tasks" : "no held-out task"} and two rounds.`);
  run("practice", 0, 0, "Asked for a product, the agent adds. The task with two requests runs out of them.");
  if (checked) run("held", 0, 0, "The sum passes. The product fails in the same way.");
  write(0, true, "Even the first prompt is a line of the log, so it can be set again.");

  const round = (n, failures, notes) => {
    f.event("runtime", `proposer reads: the prompt + ${failures}`, notes.reads, { line: 1 });
    f.event("model", `candidate ${n}: + ${ADDED[n]}`, notes.writes, { line: 1, seen: true });
    run("practice", n, 2, notes.practice);
    if (checked) run("held", n, 2, notes.held);
    const rose = `practice ${change(current, n, "practice")} rose`;
    const kept = !checked || PASSED[n].held.length >= PASSED[current].held.length;
    f.event(kept ? "runtime" : "error",
      checked ? `${rose} · held-out ${change(current, n, "held")} ${kept ? "did not fall" : "fell"}` : rose,
      kept ? `Candidate ${n} is kept${n === 1 ? ", and the next round starts from it" : ""}.`
        : `Held-out fell, so candidate ${n} is refused and the prompt stays candidate ${current}.`,
      { tag: "rule", line: 5 });
    write(n, kept, kept ? `Candidate ${n} names candidate ${current} as the one it came from.`
      : "It is written all the same, with the reason. A third round would show it to the proposer.");
    if (kept) current = n;
  };

  f.phase("Round 1", checked ? "The proposer reads the practice tasks that failed, and nothing of a held-out one."
    : "The proposer reads the practice tasks that failed.");
  round(1, "2 failed practice tasks", {
    reads: "Each comes with its conversation and the answer its check wants.",
    writes: "The reply is the whole new prompt, one line longer.",
    practice: "The agent multiplies now. Two requests are still too few for the third task.",
    held: "The new line helps with a product the proposer never read.",
  });
  f.phase("Round 2", `A candidate can pass a practice task by holding its answer. ${checked
    ? "A task the proposer never read shows that." : "With no held-out task, nothing shows that."}`);
  round(2, "1 failed practice task", {
    reads: "Only the task with two requests still fails, and its check wants 45.",
    writes: "The answer it read is now in the prompt.",
    practice: "Every product gets 45 at once, so two requests are enough.",
    held: "The held-out product gets 45 too, and 21 is right.",
  });
  f.event("runtime", `prompt now: candidate ${current}`, checked
    ? "Asked for (1 + 2) * (3 + 4), the agent answers 21."
    : "Asked for (1 + 2) * (3 + 4), which is 21, the agent answers 45.", { tag: "result", seen: true });
  return { id: "optimize", code: OPTIMIZE_CODE, phases: f.phases };
}

export const film = {
  title: "One Candidate Kept, One Refused",
  source: "agent/ext/improve/optimize.py",
  bars: [
    { key: "practice", label: "practice tasks · passed", capacity: 3, unit: "task" },
    { key: "held", label: "held-out tasks · passed", capacity: 2, unit: "task" },
    { key: "log", label: "log · candidates", capacity: 3, unit: "line" },
  ],
  controls: [
    {
      key: "heldOut",
      label: "held-out tasks",
      options: [
        { value: "two", label: "two" },
        { value: "none", label: "none" },
      ],
    },
  ],
  defaults: { heldOut: "two" },
  build: optimizeFilm,
};
