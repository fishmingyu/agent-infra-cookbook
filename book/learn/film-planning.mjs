import { call, plural, recorder } from "./film-kit.mjs";

// Plan.execute(id) in agent/ext/long_running/planning.py, as the model drives it through run_step and revise_step. The is_fresh
// setting plays examples/18_planning.py: its steps, exports and answer.
// The player draws the code once, so it names the setting instead of changing with it.
const CODE = [
  "plan = Plan(steps, tools, verify=verify)",
  "agent = Agent(tools=plan.tools())",
  "# run_step(id) → plan.execute(id):",
  "if any(states[n] != 'verified' for n in needs):",
  "  raise ValueError('dependencies are not verified')",
  "execution = registry.perform(call)",
  "ok = usable and verify(step, message) is True",
  "# revise_step(id) → reset id and all that need it",
];

const STEPS = [
  { id: "a", needs: [] },
  { id: "b", needs: [] },
  { id: "compare", needs: ["a", "b"] },
];

// What each status looks like in the bar: a verified step is recorded, a failed one is refused, the rest waits.
const LOOK = {
  pending: { actor: "runtime", pending: true },
  running: { actor: "tool", pending: true },
  verified: { actor: "session" },
  failed: { actor: "error" },
};

function planningFilm({ verify = "check" } = {}) {
  const checked = verify === "check";
  const states = { a: "pending", b: "pending", compare: "pending" };
  let changes = 0;
  const steps = [];
  const history = [];
  const eligible = (id) => states[id] === "pending" && STEPS.find((s) => s.id === id).needs.every((n) => states[n] === "verified");
  const f = recorder(() => {
    const verified = STEPS.filter((s) => states[s.id] === "verified").length;
    return {
      value: `${verified} / ${STEPS.length}`,
      label: "steps verified",
      detail: `changes ${changes} / 3 · ${plural(history.length, "attempt")} recorded`,
    };
  });
  f.bars.steps = steps;
  f.bars.history = history;
  for (const step of STEPS) steps.push(f.segment("runtime", "", 1, { step: step.id }));
  // The status bar always shows every step in plan order; only its look and name change.
  const paint = () => {
    for (const segment of steps) {
      const status = states[segment.step];
      const shown = status === "pending" ? (eligible(segment.step) ? "eligible" : "blocked") : status;
      Object.assign(segment, { pending: undefined, ...LOOK[status], label: `${segment.step} ${shown}` });
      if (!segment.pending) delete segment.pending;
    }
  };
  const set = (id, status) => {
    states[id] = status;
    paint();
  };
  const record = (id) => history.push(f.segment(LOOK[states[id]].actor, `${id} ${states[id]}`, 1));

  paint();
  f.phase("A plan, checked first", "The plan is checked before any step runs. A step is eligible once every step it needs is verified.");
  f.event("you", "Compare July to September spend in sources A and B.", "The application turns this into a fixed plan: read A, read B, then compare them.", {
    seen: true,
  });
  f.event("runtime", "Plan([a, b, compare ← a, b]) · no cycle", "An unknown tool, an unknown step or a cycle raises ValueError here, before any step can run.", {
    tag: "plan",
    line: 0,
  });
  f.event("runtime", "plan.tools() → plan_status, run_step, revise_step", "plan_status lists the steps for the model. Only a and b are eligible: compare needs both verified.", {
    tag: "plan",
    line: 1,
  });

  f.phase(
    checked ? "A returns, but stops early" : "A returns, nobody checks",
    checked
      ? "A tool that returns without an error has only finished. The app’s check decides, and a failed step keeps compare blocked."
      : "A check that accepts everything marks an export that stops early as verified.",
  );
  f.event("model", 'run_step(id="a")', "The model asks the plan to run step a. The plan, not the model, decides whether it may.", { line: 2 });
  set("a", "running");
  f.event("tool", 'fetch(source="A") → through 2026-08-31', "The tool gave no error, yet the export stops in August: September is missing.", {
    ...call("fetch"),
    tag: "fetch",
    line: 5,
  });
  set("a", checked ? "failed" : "verified");
  record("a");
  f.event(
    checked ? "error" : "runtime",
    checked ? "is_fresh(a) → False · a failed" : "verify(a) → True · a verified",
    checked
      ? "The app’s check must return exactly True. A is a month short, so the step fails, and compare, which needs it, stays blocked."
      : "lambda *_: True never reads the result, so the export that stops early counts as verified.",
    { tag: "verify", line: 6 },
  );
  f.event("model", 'run_step(id="b")', "b does not depend on a, so it is eligible whatever happened to a.", { line: 2 });
  set("b", "running");
  f.event("tool", 'fetch(source="B") → through 2026-09-30', "A complete quarter from the second source.", { ...call("fetch"), tag: "fetch", line: 5 });
  set("b", "verified");
  record("b");
  f.event("runtime", `${checked ? "is_fresh" : "verify"}(b) → True · b verified`, "Verified results release the steps that need them.", {
    tag: "verify",
    line: 6,
  });

  if (!checked) {
    f.phase("Two months against three", "compare runs on two months of A and three of B, and is verified too. The plan reports success for a wrong comparison.");
    f.event("model", 'run_step(id="compare")', "Both steps it needs read as verified, so compare is eligible.", { line: 3 });
    set("compare", "running");
    f.event("tool", 'compare(ids=["a", "b"]) → totals 12,100 and 18,240', "The totals are what the exports say, but A’s leaves out September, so the comparison is wrong.", {
      ...call("compare"),
      tag: "compare",
      line: 5,
    });
    set("compare", "verified");
    record("compare");
    f.event("runtime", "verify(compare) → True · compare verified", "The same lambda accepts the comparison.", { tag: "verify", line: 6 });
    f.event("model", "Source A shows 34% less spending than B.", "A confident answer that leaves out A’s September. Nothing in the run marks it as suspect.", {
      seen: true,
    });
    f.event("session", "plan.history · 3 verified, 0 failed", "The record says every step was checked. Only a check that reads the result could have caught A.", {
      tag: "history",
    });
    return { id: "planning", code: CODE, phases: f.phases };
  }

  f.phase("The comparison is refused", "While a step it needs has not passed, compare does not run at all. The refusal comes before the tool is called.");
  f.event("model", 'run_step(id="compare")', "The model tries the comparison anyway.", { line: 2 });
  f.event("error", "ValueError: dependencies are not verified", "execute() refuses before calling the tool. The model receives the error as the tool result.", {
    line: 4,
  });
  f.event("tool", 'compare(ids=["a", "b"]) · never runs', "The tool never ran, so nothing compared two months with three.", { ...call("compare", { skipped: true }), tag: "compare", line: 4 });

  f.phase("Change the step that failed", "After a change, the step and every step that needs it must run again. Verified work that does not need it, here b, is kept.");
  f.event("model", 'revise_step(id="a", arguments={…})', 'New arguments replace the old ones: {"source": "A", "refresh": true}, asking for a fresh export.', {
    line: 7,
  });
  changes = 1;
  set("a", "pending");
  set("compare", "pending");
  f.event("runtime", "invalidated [a, compare] · b stays verified", "Step a must run again, and so must compare, which needs it. b does not need a, so its result stands.", {
    tag: "plan",
    line: 7,
  });
  f.event("model", 'run_step(id="a")', "a is pending again, with new arguments, and eligible.", { line: 2 });
  set("a", "running");
  f.event("tool", 'fetch(source="A", refresh=True) → through 2026-09-30', "The fresh export covers the whole quarter.", { ...call("fetch"), tag: "fetch", line: 5 });
  set("a", "verified");
  record("a");
  f.event("runtime", "is_fresh(a) → True · a verified", "The fresh export passes. Both steps that compare needs are now verified.", { tag: "verify", line: 6 });

  f.phase("Verified reads release it", "compare runs only on reads that passed the app’s check, so its answer can be trusted.");
  f.event("model", 'run_step(id="compare")', "Now eligible: every step it needs is verified.", { line: 3 });
  set("compare", "running");
  f.event("tool", 'compare(ids=["a", "b"]) → totals 18,240 and 18,240', "Both sources cover the same quarter and agree.", { ...call("compare"), tag: "compare", line: 5 });
  set("compare", "verified");
  record("compare");
  f.event("runtime", "is_fresh(compare) → True", "The last step is verified. plan.history still keeps a’s failed first attempt.", { tag: "verify", line: 6 });
  f.event("model", "A and B agree: July to September spend was $18,240.", "The answer you see, built only on verified steps.", { seen: true });
  return { id: "planning", code: CODE, phases: f.phases };
}

export const film = {
  title: "A Plan for Quarterly Expenses",
  source: "agent/ext/long_running/planning.py",
  bars: [
    { key: "steps", label: "Step status now", capacity: 3, unit: "step" },
    { key: "history", label: "plan.history, every attempt", capacity: 5, unit: "record" },
  ],
  controls: [
    {
      key: "verify",
      label: "verify",
      options: [
        { value: "check", label: "is_fresh" },
        { value: "always", label: "lambda *_: True" },
      ],
    },
  ],
  defaults: { verify: "check" },
  build: planningFilm,
};
