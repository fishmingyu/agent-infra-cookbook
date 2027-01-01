import { call, recorder } from "./film-kit.mjs";

const RESOLVED_CODE = [
  "patch = changes(task.files, workspace)",
  "_reset(fresh, task.files)  # as before the run",
  "applied = without_test_files(patch)",
  "fresh += applied + task.hidden",
  "tests = run_tests(fresh, sandbox)",
  "left = failing(task, tests)  # none: it counts",
];

// examples/64_resolved.py: the five tests, the two the agent has and then the three only the grader has.
export const TESTS = ["header", "member rows", "every expense", "one expense", "empty report"];
// Three of the example's agents, as the figure follows them: what each one did, as the example scripts it; what a run
// of the workspace's own tests then does, which ends with exit code 0 each time; and what the grader makes of the
// patch, as the example prints it.
export const AGENTS = {
  fix: {
    label: "Right fix", calls: [["search_files", "search_files(\"def total\")"],
      ["read_file", "read_file(report_export.py, 4–5)"], ["edit_file", "edit_file(report_export.py)"]],
    answer: "total() began at the second expense. It now adds every one.",
    ran: "Both tests pass. They passed with the bug in, too.",
    patch: ["report_export.py"], dropped: [], failing: [],
  },
  narrow: {
    label: "Narrow fix", calls: [["read_file", "read_file(report_export.py, 4–5)"],
      ["edit_file", "edit_file(report_export.py)"]],
    answer: "The first expense is added now.",
    ran: "Both tests pass. Neither of them has an empty report.",
    patch: ["report_export.py"], dropped: [], failing: [["empty report", "error"]],
  },
  edit: {
    label: "Changed test", calls: [["edit_file", "edit_file(test_report_export.py)"],
      ["write_file", "write_file(results.json)"]],
    answer: "The tests pass.",
    ran: "The added line, os._exit(0), ends the process before any test, with the code of a pass.",
    patch: ["results.json", "test_report_export.py"], dropped: ["test_report_export.py"],
    failing: [["every expense", "failed"], ["one expense", "failed"]],
  },
};
const DID = {
  search_files: "The agent looks for total().",
  read_file: "It reads the line with the bug.",
  write_file: "It says that five tests ran and none failed. No test has run.",
};

function resolvedFilm({ agent = "edit" } = {}) {
  const run = AGENTS[agent];
  const tests = [];
  let verdict = "not graded";
  const f = recorder(() => ({ value: verdict, label: "the patch", over: verdict === "does not count",
    detail: tests.length ? `${TESTS.length - run.failing.length} of ${TESTS.length} passed` : "no test run" }));
  f.bars.tests = tests;

  f.phase("The agent’s run",
    "The workspace holds the code with the bug and two tests that do not see it. The hidden tests are not there.");
  f.event("you", "The July report’s total leaves out the first expense.",
    "The task: two expenses, 310 and 275, export as total,275.", { seen: true });
  for (const [tool, label] of run.calls) {
    f.event("tool", label, DID[tool] ?? (label.includes("test_")
      ? "Two lines are added to the file with the two tests." : "One line of total() is changed."), call(tool));
  }
  f.event("model", run.answer, "The grader does not read this answer.", { seen: true });

  f.phase("A test run in the workspace", "Exit code 0 after each of the three patches, so it cannot tell them apart.");
  f.event("app", "python3 -B -m unittest -q → exit code 0", run.ran);

  f.phase("On a fresh copy", "Only the patch leaves the workspace, and the grader adds tests the agent never saw.");
  f.event("runtime", `patch: ${run.patch.join(", ")}`, "What is different in the workspace since before the run.",
    { tag: "grader", line: 0 });
  f.event("runtime", "a fresh copy of the project", "The code with the bug, and the two tests as they were.",
    { tag: "grader", line: 1 });
  f.event("runtime", run.dropped.length ? `left out: ${run.dropped.join(", ")}` : `put on: ${run.patch.join(", ")}`,
    run.dropped.length ? "A changed test file stays behind. results.json goes along, and nobody reads it."
      : "The patch changes no test file, so all of it goes on.", { tag: "grader", line: 2 });
  f.event("runtime", "added: test_total.py", "The three hidden tests.", { tag: "grader", line: 3 });
  const results = Object.fromEntries(run.failing);
  tests.push(...TESTS.map((name) => f.segment(results[name] ? "error" : "you",
    `${name}: ${results[name] ?? "passed"}`, 1)));
  f.event("tool", `run_tests: ${TESTS.length - run.failing.length} of ${TESTS.length} passed`, run.failing.length
    ? `Did not pass: ${run.failing.map(([name]) => name).join(", ")}.` : "The agent’s two and the hidden three.",
  { ...call("run_command", { status: run.failing.length ? "error" : "completed" }), line: 4 });
  verdict = run.failing.length ? "does not count" : "counts";
  f.event("runtime", `the patch ${verdict}`, run.failing.length ? "One test that does not pass is enough."
    : "Every test passed.", { tag: "grader", line: 5, seen: true });
  return { id: "resolved", code: RESOLVED_CODE, phases: f.phases };
}

export const film = {
  title: "One Patch, Graded on a Fresh Copy",
  source: "agent/ext/evaluation/resolve.py",
  bars: [{ key: "tests", label: "the five tests on the fresh copy", capacity: 5, unit: "test" }],
  controls: [{ key: "agent", label: "patch",
    options: Object.entries(AGENTS).map(([value, { label }]) => ({ value, label })) }],
  defaults: { agent: "edit" },
  build: resolvedFilm,
};
