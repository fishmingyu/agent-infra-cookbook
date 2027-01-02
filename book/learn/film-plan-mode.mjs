import { approval, call, recorder } from "./film-kit.mjs";

// examples/72_plan_mode.py: a set of permission rules for each of two modes. The first run starts in plan mode: the
// model's edit is refused, it writes plan.md, Ada approves it, and the next run makes the same edit in build mode. With
// the setting at build mode, nothing is refused, and a careless model changes reminders() too, before Ada has read
// anything.
// tests/book_multi_agent_films.test.mjs runs both.
const PLAN_MODE_CODE = [
  'rules = {"plan": {"read_file": anything, …',
  '                  "write_file": only_the_plan,',
  '                  "edit_file": only_the_plan},',
  '         "build": {tool.name: anything, …}}',
  'Capabilities(rules, principal=lambda c: c["mode"])',
  'agent.run(task, context={"mode": "plan", …})',
  "# Ada reads plan.md and approves it",
  'agent.run(task, context={"mode": "build", …})',
];

function planModeFilm({ first = "plan" } = {}) {
  let mode = first;
  let allowed = 0;
  let refused = 0;
  const code = [];
  const plan = [];
  const f = recorder(() => ({
    value: `${mode} mode`,
    label: "set by the app for this run",
    detail: `calls allowed ${allowed} · refused ${refused}`,
  }));
  f.bars.code = code;
  f.bars.plan = plan;
  // report_export.py's two functions stand in the workspace before the run: neutral until an edit changes one.
  for (const name of ["total()", "reminders()"]) code.push(f.segment("runtime", name, 1));
  const start = f.opening();
  const changed = (at) => Object.assign(code[at], { actor: "tool", label: `${code[at].label} changed` });
  const calls = (words, note) => f.event("model", `tool_calls · ${words}`, note);
  const done = (tool, said, note, line) => {
    allowed += 1;
    f.event("tool", `${tool} → ${said}`, note, { ...call(tool), line });
  };
  const TASK = "total() leaves out the first expense. Plan the fix.";

  if (first === "build") {
    f.phase("Build mode at once", "Every tool is allowed from the first call. Only the words of the task ask for a plan.");
    f.event("you", TASK, "Ada asks for a plan of the fix.", { seen: true });
    f.event("app", 'agent.run(task, context={"mode": "build", …})', "The app starts this run in build mode.", { line: 7 });
    calls('read_file("report_export.py")', "It looks at the code first.");
    done("read_file", "7 lines", "Both functions skip the first expense: each slices expenses[1:].", 3);
    f.phase("Both functions are changed", "A careless model takes both slices for the mistake. Ada finds out after the change.");
    calls('edit_file("report_export.py", …), twice', "One edit for total(), and one for reminders(), which was right.");
    changed(0);
    done("edit_file", "from line 2, 1 line replaced by 1 line", "Allowed: in build mode the rules hold no edit back.", 3);
    changed(1);
    done("edit_file", "from line 7, 1 line replaced by 1 line", "Allowed too. The reminder email now lists the first expense.", 3);
    f.event("model", "Both functions now use every expense.", "The answer. plan.md was never written, so Ada had no plan to read.", {
      seen: true,
    });
    return { id: "plan-mode", code: PLAN_MODE_CODE, phases: f.phases, start };
  }

  f.phase("Plan mode: read anything", "The app names the mode of each run. Permissions looks it up before every call, and the model has no say in it.");
  f.event("you", TASK, "Ada asks for a plan of the fix.", { seen: true });
  f.event("app", 'agent.run(task, context={"mode": "plan", …})', "The app starts this run in plan mode.", { line: 5 });
  calls('read_file("report_export.py")', "It looks at the code first.");
  done("read_file", "7 lines", "Both functions skip the first expense: each slices expenses[1:].", 0);

  f.phase("The edit comes too early", "It is the right edit, only too early: in plan mode the rules let nothing change but plan.md.");
  calls('edit_file("report_export.py", …)', "It goes straight for the fix: total() should sum every expense.");
  refused += 1;
  f.event("error", "Refused: operation exceeds the current capability", "In plan mode edit_file may change plan.md alone. The tool never runs, and the model reads this.", {
    ...call("edit_file", { status: "error" }),
    line: 2,
  });

  f.phase("Only plan.md may be written", "The model puts its plan in the one file it may write. The code is as it was.");
  calls('write_file("plan.md", …)', "It writes down what it will change, and what it will leave.");
  plan.push(f.segment("tool", "1. fix total()", 1), f.segment("tool", "2. leave reminders()", 1));
  done("write_file", "Created plan.md: 2 lines.", "total() should sum every expense. reminders() skips the first one on purpose.", 1);
  f.event("model", "The plan is in plan.md.", "The answer, and the end of the run.", { seen: true });

  f.phase("Ada reads the plan", "Two lines say what will change, and no code has changed yet. A mistake found here is still only text.");
  f.event("you", "plan.md · approved", "The plan fixes total() and leaves reminders() alone, so Ada approves it.", {
    ...approval("approved"),
    seen: true,
    line: 6,
  });
  f.event("you", "The plan is approved. Carry it out.", "The task of the next run, on the same Session.");
  mode = "build";
  f.event("app", 'agent.run(task, context={"mode": "build", …})', "The app starts it in build mode.", { line: 7 });

  f.phase("The same edit, allowed", "The edit is word for word the one that was refused. Only the mode has changed, and with it the rules.");
  calls('read_file("plan.md")', "It reads the plan that Ada approved.");
  done("read_file", "2 lines", "In build mode every tool is allowed, on any file.", 3);
  calls('edit_file("report_export.py", …)', "The same path, and the same old and new text.");
  changed(0);
  done("edit_file", "from line 2, 1 line replaced by 1 line", "total() now sums every expense. reminders() is as it was.", 3);
  f.event("model", "total() now adds every expense; reminders() is unchanged.", "The answer that Ada gets.", { seen: true });
  return { id: "plan-mode", code: PLAN_MODE_CODE, phases: f.phases, start };
}

export const film = {
  title: "The Same Edit, Refused, Then Allowed",
  source: "examples/72_plan_mode.py",
  bars: [
    { key: "code", label: "report_export.py · its functions", capacity: 2, unit: "function",
      total: (segments) => `${segments.filter((segment) => segment.actor === "tool").length} of 2 changed` },
    { key: "plan", label: "plan.md", capacity: 2, unit: "line" },
  ],
  controls: [
    {
      key: "first",
      label: "the first run starts in",
      options: [
        { value: "plan", label: "plan mode" },
        { value: "build", label: "build mode" },
      ],
    },
  ],
  defaults: { first: "plan" },
  build: planModeFilm,
};
