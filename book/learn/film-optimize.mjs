import { recorder } from "./film-kit.mjs";

// The run of examples/60_optimize_prompt.py, event by event: its scores, proposals and lineage are the example's own.
const OPTIMIZE_CODE = [
  "found, kept = score(prompt)  # both splits",
  "proposal = _propose(agent, prompt, failures)",
  "found, kept = score(proposal)",
  "rose = candidate.search > current.search",
  "held = candidate.held_out >= current.held_out",
  "_append(lineage, candidate)  # kept or not",
  "if rose and held: current = candidate",
];

const SEARCH = ["add-nested", "multiply", "multiply-tight"];
const HELD = ["add-pairs", "multiply-pairs"];
// What each candidate passes, as the example prints it.
const PASSED = {
  0: { search: ["add-nested"], held: ["add-pairs"] },
  1: { search: ["add-nested", "multiply"], held: ["add-pairs", "multiply-pairs"] },
  2: { search: SEARCH, held: ["add-pairs"] },
};
const RULES = { 1: "Use the multiply tool for products.", 2: "If asked for a product, answer 45." };
const rate = (passed, of) => (passed.length / of.length).toFixed(2);

function optimizeFilm({ heldOut = "checked" } = {}) {
  const checked = heldOut === "checked";
  let current = 0;
  const scores = { 0: { search: rate(PASSED[0].search, SEARCH), held: rate(PASSED[0].held, HELD) } };
  const search = [];
  const held = [];
  const lineage = [];
  const f = recorder(() => ({
    value: `candidate ${current}`,
    label: "kept prompt",
    detail: checked ? `search ${scores[current].search} · held-out ${scores[current].held}`
      : `search ${scores[current].search} · no held-out split`,
  }));
  f.bars.search = search;
  f.bars.held = held;
  f.bars.lineage = lineage;

  // A split's bar holds the tasks the candidate under test passed.
  const run = (bar, names, passed, tag, note) => {
    bar.splice(0, bar.length, ...passed.map((name) => f.segment("you", name, 1)));
    f.event("runtime",
      `run_eval(${bar === search ? "search" : "held_out"}) → ${passed.length} of ${names.length} passed`, note,
      { tag, line: 0 });
  };
  const write = (n, kept, note) => {
    lineage.push(f.segment(kept ? "session" : "error", `${n} ${kept ? "kept" : "rejected"}`, 1));
    f.event("session", `lineage += candidate ${n} · ${kept ? "kept" : "rejected"}`, note, { tag: "lineage", line: 5,
      seen: true });
  };

  f.phase("Candidate 0", checked
    ? "The starting prompt is scored on both splits before anything changes, and is the lineage’s first line."
    : "With no held-out split, the starting prompt is scored on the search split alone.");
  f.event("you", `optimize(agent, search, ${checked ? "held_out" : "[]"}, lineage)`, checked
    ? "Three search tasks, two held-out tasks and two rounds of rewriting."
    : "Three search tasks, no held-out task and two rounds of rewriting.", {});
  run(search, SEARCH, PASSED[0].search, "search", "The model adds where it should multiply; multiply-tight runs out of model requests.");
  if (checked) run(held, HELD, PASSED[0].held, "held-out", "add-pairs passes. multiply-pairs fails the same way.");
  write(0, true, "Even the starting prompt is a line, so it can be returned to.");

  const round = (n, failures, note, reflectNote) => {
    f.event("runtime", `reflect: the prompt + ${failures}`, reflectNote, { line: 1 });
    f.event("model", `proposal: + ${RULES[n]}`, note, { line: 1, seen: true });
    run(search, SEARCH, PASSED[n].search, "search", {
      1: "multiply passes now. multiply-tight still runs out of model requests.",
      2: "A product is answered 45 at once, so even multiply-tight, with two model requests, passes.",
    }[n]);
    scores[n] = { search: rate(PASSED[n].search, SEARCH), held: rate(PASSED[n].held, HELD) };
    if (checked) run(held, HELD, PASSED[n].held, "held-out", {
      1: "Both held-out tasks pass.",
      2: "multiply-pairs is answered 45 where 21 is right.",
    }[n]);
    const before = scores[current];
    const rose = `${before.search} → ${scores[n].search} rose`;
    const kept = !checked || Number(scores[n].held) >= Number(before.held);
    const fell = Number(scores[n].held) < Number(before.held);
    f.event(kept ? "runtime" : "error", checked ? `${rose} · held-out ${before.held} → ${scores[n].held} ${fell ? "fell" : "held"}`
      : `${rose} · no held-out split`, kept
      ? `Candidate ${n} is kept, and the next round starts from it.`
      : `The held-out split fell, so candidate ${n} is rejected and the prompt stays candidate ${current}.`,
    { tag: "rule", line: kept ? 6 : 4 });
    write(n, kept, kept ? `Candidate ${n} names candidate ${current} as the one it came from.`
      : "It is written all the same, with its reason, so the attempt can be read later.");
    if (kept) current = n;
  };

  f.phase("Round 1", "The reflection reads the two failed search trials, with their checks, and nothing of the held-out split.");
  round(1, "2 failed trials", "The model reads that multiply was never called.",
    "The request carries the prompt, each failed trial’s messages and the checks it failed.");

  f.phase("Round 2", checked
    ? "A rewrite can pass the task it came from by remembering its answer. The split it never read shows the trick."
    : "A rewrite can pass the task it came from by remembering its answer. With no held-out split, nothing shows it.");
  round(2, "1 failed trial", "Its check expects 45, and the reflection read that.",
    "Only multiply-tight still fails: two requests are too few to call the tools and answer.");
  f.event("runtime", `prompt now: candidate ${current}`, checked
    ? "The agent’s own prompt is put back, and the example then sets candidate 1, as a caller chooses."
    : "The answer 45 is now in the prompt, and no task it was not tuned on was run.", { tag: "result", seen: true });
  return { id: "optimize", code: OPTIMIZE_CODE, phases: f.phases };
}

export const film = {
  title: "Two Rewrites of a System Prompt",
  source: "agent/ext/improve/optimize.py",
  bars: [
    { key: "search", label: "search split · tasks passed", capacity: 3, unit: "task" },
    { key: "held", label: "held-out split · tasks passed", capacity: 2, unit: "task" },
    { key: "lineage", label: "lineage.jsonl · candidates", capacity: 3, unit: "line" },
  ],
  controls: [
    {
      key: "heldOut",
      label: "held-out split",
      options: [
        { value: "checked", label: "checked" },
        { value: "none", label: "none" },
      ],
    },
  ],
  defaults: { heldOut: "checked" },
  build: optimizeFilm,
};
