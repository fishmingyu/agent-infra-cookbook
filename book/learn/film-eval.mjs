import { plural, recorder } from "./film-kit.mjs";

const EVAL_CODE = [
  "try:",
  "    run = agent.run(prompt, session=JSONSession())",
  "    failed = check_answer(run.content, expect)",
  'except MaxTurnsExceeded: outcome = "budget_exceeded"',
  'except APIError: outcome = "error"  # not scored',
  'n = len(trials) - count("error")  # scored trials',
  "pass_at_k(n, passed, k), pass_hat_k(n, passed, k)",
];

const comb = (n, k) => {
  if (k < 0 || k > n) return 0;
  let value = 1;
  for (let i = 1; i <= k; i += 1) value = (value * (n - k + i)) / i;
  return value;
};
// pass_at_k and pass_hat_k in agent/ext/evals.py: None when fewer than k trials were scored.
const passAt = (n, c, k) => (n < k ? null : n - c < k ? 1 : 1 - comb(n - c, k) / comb(n, k));
const passHat = (n, c, k) => (n < k ? null : comb(c, k) / comb(n, k));
const rate = (value) => (value === null ? "–" : value.toFixed(2));
// A no-break space keeps "trial 1" on one line in its chip.
const trialTag = (n) => `trial\u00a0${n}`;

// How each outcome is drawn: passes in the "you" green, scored failures in red, errors in grey outside the score.
const LOOK = {
  passed: ["you", "passed"],
  failed: ["error", "failed"],
  budget_exceeded: ["error", "budget"],
  error: ["runtime", "error"],
};

function evalFilm({ trial4 = "api" } = {}) {
  const outcomes = [];
  const recorded = [];
  const scored = [];
  const count = (outcome) => outcomes.filter((o) => o === outcome).length;
  const scoredCount = () => outcomes.length - count("error");
  const f = recorder(() => ({
    value: scoredCount() ? `${count("passed")} / ${scoredCount()}` : "–",
    label: "passed / scored trials",
    detail: `pass@1 ${scoredCount() ? rate(count("passed") / scoredCount()) : "–"} · ${count("error")} unscored`,
  }));
  f.bars.recorded = recorded;
  f.bars.scored = scored;

  const start = (n, note) => {
    recorded.push(f.segment("model", `trial ${n}`, 1, { pending: true }));
    f.event("session", `new session · empty · trial ${n}`, note, { tag: trialTag(n), line: 1 });
  };
  const settle = (n, outcome, label, note, line) => {
    outcomes.push(outcome);
    const [actor, text] = LOOK[outcome];
    const trial = { ...recorded[n - 1], actor, label: text, pending: false };
    recorded[n - 1] = trial;
    if (outcome !== "error") scored.push(trial);
    f.event("runtime", label, note, { tag: label.startsWith("check_answer") ? "check" : trialTag(n), line });
  };
  const answer = (n, reply, note) =>
    f.event("model", `3 requests · add ×3 → "${reply}"`, note, { tag: trialTag(n), line: 1 });

  f.phase("One task, four trials", "All four trials get the same prompt, answer check and request limit.");
  f.event("you", "run_eval(agent, tasks, trials=4)", "Each attempt starts with an empty session.");
  f.event("runtime", 'add-nested v1 · equals "14" · max_turns 5', "The expected answer is 14. Each trial gets up to five model requests.", {
    tag: "task",
  });

  f.phase("Trials 1 and 2", "A wrong answer still counts as a scored trial.");
  start(1, "Trial 1 is open. The score still has no checked trials.");
  answer(1, "14", "The model adds 2 + 3, then 4 + 5, then 5 + 9.");
  settle(1, "passed", 'check_answer("14") → [] · passed', "The first scored trial also gives the first pass.", 2);
  start(2, "Trial 2 starts fresh. Trial 1 stays in the record.");
  answer(2, "15", "Same prompt, another sample: this time the model mis-adds.");
  settle(2, "failed", "check_answer(\"15\") → [\"equals '14'\"] · failed", "15 was checked and failed. The denominator grows to two while passes stay at one.", 2);

  f.phase(
    "Trials 3 and 4",
    {
      api: "Four trials were recorded. Three could be scored.",
      budget: "Reaching the request limit counts as a scored failure.",
      pass: "All four trials were scored. Three passed.",
    }[trial4],
  );
  start(3, "The same task starts from an empty session.");
  answer(3, "14", "Trial 3 returns 14.");
  settle(3, "passed", 'check_answer("14") → [] · passed', "The score is now two passes in three scored trials.", 2);
  start(4, "The last attempt, from the same empty history.");
  if (trial4 === "api") {
    f.event("error", "APIConnectionError · no response", "The first request never reached the model, so there is no answer to check.", {
      tag: trialTag(4),
      line: 4,
    });
    settle(4, "error", 'outcome = "error" · not scored', "The fourth row records the error. The score stays at 2 / 3.", 4);
  } else if (trial4 === "budget") {
    f.event("model", "5 requests · still calling add", "The model keeps asking for tools and never answers within max_turns.", { tag: trialTag(4), line: 1 });
    f.event("error", "MaxTurnsExceeded(5)", "The model answered every request; it just never finished. That is the agent's doing.", {
      tag: trialTag(4),
      line: 3,
    });
    settle(4, "budget_exceeded", 'outcome = "budget_exceeded" · scored', "A scored failure, as a wrong answer is. The record keeps its pending calls.", 3);
  } else {
    answer(4, "14", "A third right answer.");
    settle(4, "passed", 'check_answer("14") → [] · passed', "Three of four scored trials pass.", 2);
  }

  const n = scoredCount();
  const c = count("passed");
  const errors = count("error");
  f.phase("Score the evidence", "Among three tries, pass@3 needs any success. pass^3 needs all three.");
  const scoredNote = errors
    ? "Wrong answers and exhausted budgets count as scored failures. Connection errors stay outside the rate."
    : "Every trial reached the model, so all four are scored.";
  f.event("runtime", `scored = 4 trials − ${plural(errors, "error")} = ${n}`, scoredNote, { tag: "summary", line: 5 });
  if (errors) {
    const miscount = "The model never answered. Counting the trial would report 50% for a fault in the connection.";
    f.event("runtime", "count the error as failed → 2 / 4 = 0.50", miscount, { tag: "summary", line: 5, skipped: true });
  }
  const single = `pass@1 = pass_at_k(${n}, ${c}, 1) = ${rate(passAt(n, c, 1))}`;
  f.event("runtime", single, "The chance that a single attempt passes. format_report prints it beside the outcomes.", {
    tag: "summary",
    line: 6,
    seen: true,
  });
  const any = passAt(n, c, 3);
  const anyNote = any === 1
    ? `At least one of 3 passes: only ${plural(n - c, "scored trial")} failed, so every sample of three holds a pass.`
    : "Some samples of three hold no pass.";
  f.event("runtime", `pass@3 = pass_at_k(${n}, ${c}, 3) = ${rate(any)}`, anyNote, { tag: "summary", line: 6 });
  const all = passHat(n, c, 3);
  const allNote = all === 0
    ? "All 3 pass: no sample of three does. Succeeding once is not succeeding every time."
    : `All 3 pass in ${comb(c, 3)} of the ${comb(n, 3)} possible samples of three.`;
  f.event("runtime", `pass^3 = pass_hat_k(${n}, ${c}, 3) = ${rate(all)}`, allNote, { tag: "summary", line: 6 });
  const tally = `passed ${c}  failed ${count("failed")}  budget_exceeded ${count("budget_exceeded")}  error ${errors}`;
  f.event("runtime", tally, "format_report lists every outcome, errors included, so nothing scored or unscored is hidden.", {
    tag: "report",
    seen: true,
  });
  // Keep a trial on the same line as its status changes. Future results have no text.
  const ledger = (trials, line) => ({
    title: "Trial ledger",
    code: ["Trial   Outcome       In score", ...Array.from({ length: 4 }, (_, index) => {
      if (!trials[index]) return " ";
      const { label, pending } = trials[index];
      const outcome = pending ? "Running" : { passed: "Passed", failed: "Failed", error: "Conn. error", budget: "Turn limit" }[label];
      return `  ${index + 1}     ${outcome.padEnd(14)}${pending ? "–" : label === "error" ? "No" : "Yes"}`;
    })],
    line,
  });
  for (const phase of f.phases) {
    for (const event of phase.events) {
      const trials = event.bars.recorded;
      event.view = ledger(trials, phase === f.phases.at(-1) ? null : trials.length || null);
    }
  }
  return { id: "eval", code: EVAL_CODE, initialView: ledger([], null), phases: f.phases };
}

const trialBar = (key, label, countLabel) => ({
  key, label, capacity: 4, unit: "trial", total: segments => `${segments.length} ${countLabel}`,
});

export const film = {
  title: "Four trials of one task",
  subtitle: "Run **the same arithmetic task** in four fresh sessions.",
  source: "agent/ext/evals.py",
  bars: [trialBar("recorded", "All trials", "started"), trialBar("scored", "Scored trials · denominator", "scored")],
  controls: [
    {
      key: "trial4",
      label: "Trial 4",
      options: [
        { value: "api", label: "Connection error" },
        { value: "budget", label: "Request limit" },
        { value: "pass", label: "Passed" },
      ],
    },
  ],
  defaults: { trial4: "api" },
  build: evalFilm,
};
