import { plural, recorder } from "./film-kit.mjs";

const TRAJECTORY_CODE = [
  "agent = Agent(hooks=[Budget(1000), Trace()])",
  "prepare(task, trial); result = agent.run(prompt)",
  "failed = check_answer(result.content, expect)",
  "try:",
  "    trial.environment = observe()",
  "    failed += grade(trial)",
  'except Exception: outcome = "error"  # if passed',
];

const LIMIT = 1000;
const RESERVE = 32;

function trajectoryFilm({ grading = "backend" } = {}) {
  let outcome = "running";
  let spent = 0;
  const budget = [];
  const evidence = [];
  const audit = () => evidence.filter((s) => s.audit).length;
  const f = recorder(() => ({
    value: outcome,
    label: "trial 1 outcome",
    over: outcome === "failed" || outcome === "error",
    detail: `${spent} tokens reported · ${plural(audit(), "audit row")}`,
  }));
  f.bars.budget = budget;
  f.bars.evidence = evidence;

  // Budget checks the worst case of the next request: reported usage, the estimated input and the output reservation.
  const check = (input, note) => {
    budget.push(f.segment("runtime", `input ~${input}`, input, { pending: true, estimate: true }));
    budget.push(f.segment("reserve", "out", RESERVE, { estimate: true }));
    evidence.push(f.segment("runtime", "budget", 1, { audit: true }));
    f.event("runtime", `${spent} reported + ~${input} in + ${RESERVE} out ≤ ${LIMIT}`, note, { tag: "Budget", line: 0 });
  };
  const trace = (label, note) => {
    evidence.push(f.segment("runtime", "prep", 1, { audit: true }));
    f.event("runtime", label, note, { tag: "Trace", line: 0 });
  };
  // A response replaces the estimate with the usage the provider reported.
  const respond = (usage) => {
    budget.splice(budget.findIndex((s) => s.estimate), 2, f.segment("session", `reported ${usage}`, usage));
    spent += usage;
  };

  f.phase("Reset the world", "The application, not the harness, knows what the world should look like. Each trial starts from a known state.");
  f.event("you", "run_eval(agent, tasks, prepare, observe, grade)", grading === "none"
    ? "This run passes no observe or grade. Only the answer string will be checked."
    : "The application supplies the callbacks: reset the backend, read it back, judge it.", {});
  f.event("tool", "prepare(task, 1) → reports/ is empty", "A known starting world, so what the trial finds is evidence about this trial alone.", {
    tag: "backend",
    line: 1,
  });

  f.phase("Request 1", "Hooks record the trajectory on Run.audit, outside the model's context. The failed save is on the record.");
  check(150, "Budget checks the worst case before sending, and records its arithmetic on Run.audit.");
  trace("audit += request_preparation · sha256 3f9c…", "A fingerprint of the model, system prompt and tools. No prompt or argument text is logged.");
  respond(180);
  f.event("model", 'tool_calls · save_file("reports/q3.md", …)', "The model asks for the save. The provider reports 180 tokens of usage.", {
    line: 1,
    size: "+180",
  });
  f.event("error", "save_file → OSError: read-only file system", "The tool fails, and its result says so. The model will see the error in its next request.", {
    line: 1,
  });
  evidence.push(f.segment("error", "save failed", 1, { audit: true }));
  f.event("session", "tool_execution · save_file · failed: true", "The loop records the failure on Run.audit. Nothing the model writes can change this row.", {
    tag: "audit",
    line: 1,
  });

  f.phase("Request 2", "The model claims success. The claim is one more piece of evidence, and it contradicts the audit.");
  check(210, "180 tokens are reported now, and the input has grown by the call and its error.");
  trace("audit += request_preparation · same sha256", "Same model, system and tools, so the same hash. That is no evidence of a provider cache hit.");
  respond(214);
  evidence.push(f.segment("model", "Saved.", 1));
  f.event("model", 'content · "Saved."', "The answer claims the save worked. Nothing in the run made that true.", {
    line: 1,
    size: "+214",
    seen: true,
  });

  f.phase(
    "Grade the trial",
    {
      none: "Answer-only grading passes a task that did not happen. The audit and the backend both held the truth.",
      backend: "The answer check passes; the outcome check fails. A failed outcome check overrides a matching answer.",
      down: "A grader that could not run cannot confirm the effect. The trial becomes an error, never a pass.",
    }[grading],
  );
  outcome = "passed";
  f.event("runtime", 'check_answer("Saved.") → [] · passed', "The string matches exactly. That proves the answer, not the file.", {
    tag: "check",
    line: 2,
  });
  if (grading === "none") {
    f.event("tool", "observe is None · the backend is never read", "Nobody looks at reports/. The file is still missing.", {
      tag: "backend",
      line: 4,
      skipped: true,
    });
    f.event("runtime", "grade is None · Run.audit is never read", "The failed save_file row is on the record, but no grader reads it.", {
      tag: "grade",
      line: 5,
      skipped: true,
    });
    f.event("runtime", "pass@1 1.00 · no failed trial listed", "The report says the agent saves files. The backend says otherwise.", {
      tag: "report",
      seen: true,
    });
  } else if (grading === "down") {
    evidence.push(f.segment("error", "observe error", 1));
    f.event("error", "observe() → ConnectionError: backend down", "This time the grader cannot see the world at all.", { tag: "backend", line: 4 });
    outcome = "error";
    f.event("runtime", 'except Exception · passed → "error"', "Only a pass is downgraded: the effect is unknown, so the trial is reported, not scored.", {
      tag: "trial\u00a01",
      line: 6,
    });
    f.event("runtime", "trial 1: error: outcome grading failed", "The report lists the error beside the rates. It does not count as a pass or a failure.", {
      tag: "report",
      seen: true,
    });
  } else {
    evidence.push(f.segment("tool", "saved: false", 1));
    f.event("tool", 'observe() → {"saved": false}', "A JSON snapshot of the backend after the run, kept as Trial.environment.", { tag: "backend", line: 4 });
    evidence.push(f.segment("error", "missing file", 1));
    f.event("runtime", 'grade(trial) → ["backend file was not saved"]', "The grader reads the environment on the record and adds a failed check.", {
      tag: "grade",
      line: 5,
    });
    outcome = "failed";
    f.event("runtime", "outcome passed → failed", "A failed check after a pass makes the trial a failure. The answer was right; the task was not done.", {
      tag: "trial\u00a01",
      line: 5,
    });
    f.event("runtime", "trial 1: failed: backend file was not saved", "The report names the check that failed, so the reader learns why.", {
      tag: "report",
      seen: true,
    });
  }
  return { id: "trajectory", code: TRAJECTORY_CODE, phases: f.phases };
}

export const film = {
  title: "The answer says Saved.",
  subtitle: "Grade one trial by its answer, its audit and the backend",
  source: "agent/ext/evals.py",
  bars: [
    { key: "budget", label: "Budget(1000) · tokens counted", capacity: LIMIT, unit: "token" },
    { key: "evidence", label: "trial 1 · evidence on record", capacity: 8, unit: "entry" },
  ],
  controls: [
    {
      key: "grading",
      label: "observe",
      options: [
        { value: "none", label: "None" },
        { value: "backend", label: "reads" },
        { value: "down", label: "raises" },
      ],
    },
  ],
  defaults: { grading: "backend" },
  intro: "Press play to watch one trial leave its evidence, or step with the arrow keys. Click any event to inspect it.",
  build: trajectoryFilm,
};
