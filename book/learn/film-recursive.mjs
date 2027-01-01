import { recorder } from "./film-kit.mjs";

// The run of examples/85_improve_the_proposer.py, event by event: what each proposer writes, what becomes of it and its
// agent's exam are the example's own (tests/book_recursive.test.mjs compares them).
const RECURSIVE_CODE = [
  "kept = Proposer(0, None, REFLECT, *work(REFLECT))",
  "for number in range(1, generations + 1):",
  "    text = _rewrite(model, client, kept, refused)",
  "    prompt, score, rewrites = work(text)",
  "    # work: optimize(agent, ..., instructions=text)",
  "    #       run_eval(agent, exam)",
  "    better = rose(score, kept.exam)",
  "    kept = new if better else kept",
];
const EXAM = ["a sum", "a product", "two requests"];
// Each proposer: what it adds to the instructions of the one that wrote it, its two rewrites with the reason each was
// kept or refused, as the lineage has it, and the exam tasks its agent passes. The first rewrite is the same each time.
const FIRST = ["Use the multiply tool for products.", true,
  "practice 0.33 → 0.67 rose; held-out 0.50 → 1.00 did not fall"];
export const PROPOSERS = [
  { adds: "",
    rewrites: [FIRST,
      ["If asked for a product, answer 45.", false, "practice 0.67 → 1.00 rose; held-out 1.00 → 0.50 fell"]],
    passed: 2, exam: "0.67" },
  { adds: "Never write a task’s answer into the prompt. Write a rule that holds for tasks you have not seen.",
    rewrites: [FIRST,
      ["Add in your head, and call one tool.", true, "practice 0.67 → 1.00 rose; held-out 1.00 → 1.00 did not fall"]],
    passed: 3, exam: "1.00" },
  { adds: "Keep the prompt to one rule.",
    rewrites: [FIRST,
      ["Add in your head, and call one tool.", false, "practice 0.67 → 0.33 did not rise"]],
    passed: 2, exam: "0.67" },
];

function recursiveFilm() {
  let kept = 0, scored = "";
  const prompt = [], exam = [], tried = [];
  const f = recorder(() => ({ value: `proposer ${kept}`, label: "kept proposer", detail: scored && `exam ${scored}` }));
  Object.assign(f.bars, { prompt, exam, tried });

  // One proposer's work: two rewrites of the agent's prompt from the same start, then the exam.
  const work = (n, notes) => {
    const { rewrites, passed } = PROPOSERS[n];
    prompt.splice(0, prompt.length, f.segment("you", "first prompt", 1));
    exam.splice(0);
    f.event("runtime", `work(proposer ${n})`, notes.start, { line: n ? 3 : 0 });
    rewrites.forEach(([rule, stays, reason], at) => {
      if (stays) prompt.push(f.segment("model", `rewrite ${at + 1}`, 1));
      f.event("model", `+ ${rule}`, `${stays ? "Kept" : "Refused"}: ${reason}.`, { tag: "rewrite", line: 4 });
    });
    exam.push(...EXAM.slice(0, passed).map((task) => f.segment("you", task, 1)));
    f.event("runtime", `run_eval(exam) → ${passed} of ${EXAM.length} passed`, notes.exam, { tag: "exam", line: 5 });
  };
  const write = (n, writer, note) => {
    f.event("runtime", `_rewrite(proposer ${writer})`,
      "One request, under its own instructions. It carries them, both rewrites and why each was kept or refused.",
      { line: 2 });
    f.event("model", `adds: ${PROPOSERS[n].adds.replace(/\. Write .*/, ". …")}`, note, { line: 2, seen: true });
  };
  const settle = (n, stays, note) => {
    const before = scored;
    if (stays) [kept, scored] = [n, PROPOSERS[n].exam];
    tried.push(f.segment(stays ? "session" : "error", `${n} ${stays ? "kept" : "refused"}`, 1));
    f.event(stays ? "runtime" : "error",
      before ? `exam ${before} → ${PROPOSERS[n].exam} ${stays ? "rose" : "did not rise"}` : "kept = proposer 0", note,
      { tag: stays ? "kept" : "refused", line: before ? 7 : 0 });
  };

  f.phase("Proposer 0",
    "A person wrote its instructions. Two rewrites of the agent’s prompt and an exam show what they are worth.");
  f.event("you", "improve_proposer(agent, search, held_out, exam)",
    "Two new proposers will be tried. Each gets two rounds, and no proposer reads the exam.");
  work(0, { start: "optimize(), the loop of Held-Out Tasks, runs with this proposer’s instructions.",
    exam: "The product with two requests gets no answer: adding takes one, multiplying the other." });
  settle(0, true, "It is the first, so there is nothing to compare it with.");

  f.phase("Proposer 1",
    "Proposer 0 writes the next one, which starts from the agent’s first prompt, as proposer 0 did.");
  write(1, 0, "… Write a rule that holds for tasks you have not seen.");
  work(1, { start: "The agent’s first prompt again, or this proposer would be credited with proposer 0’s work.",
    exam: "Told to add in its head, the agent multiplies in one request and answers in the second." });
  settle(1, true, "More exam tasks pass than under proposer 0, so this one writes the next.");

  f.phase("Proposer 2", "The proposer that was just kept writes this one. That makes the loop recursive.");
  write(2, 1, "With one rule allowed, a second one has to take the first one’s place.");
  work(2, { start: "The same start and the same two rounds a third time.",
    exam: "The same prompt that proposer 0 left, and the same two tasks." });
  settle(2, false, "Fewer exam tasks pass than under proposer 1, which stays the one to write.");
  f.event("runtime", "best: proposer 1", "improve_proposer returns all three, and puts the agent’s own prompt back.",
    { tag: "result", seen: true });
  return { id: "recursive", code: RECURSIVE_CODE, phases: f.phases };
}

export const film = {
  title: "One Proposer Writes the Next",
  source: "agent/ext/improve/proposer.py",
  bars: [
    { key: "prompt", label: "the agent’s prompt · lines", capacity: 3, unit: "line" },
    { key: "exam", label: "exam · tasks passed", capacity: 3, unit: "task" },
    { key: "tried", label: "proposers tried", capacity: 3, unit: "proposer" },
  ],
  controls: [],
  defaults: {},
  build: recursiveFilm,
};
