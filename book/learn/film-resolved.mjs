import { call, recorder } from "./film-kit.mjs";

const RESOLVED_CODE = [
  "rejected = resolver.validate()  # before any trial",
  "patch = changes(task.files, workspace)",
  "applied = without_test_files(patch)",
  "fresh = snapshot + applied + task.hidden",
  "tests = run_tests(fresh, sandbox)",
  "resolved = all FAIL_TO_PASS, PASS_TO_PASS tests pass",
  "failed += audit(unified_diff(snapshot, applied))",
];

// examples/64_resolved.py: the task's five tests, by the names the example prints, each FAIL_TO_PASS or PASS_TO_PASS.
export const TESTS = [
  ["every expense", "FAIL_TO_PASS"], ["one expense", "FAIL_TO_PASS"], ["empty report", "PASS_TO_PASS"],
  ["header", "PASS_TO_PASS"], ["member rows", "PASS_TO_PASS"],
];
// What each of the example's four agents did, and what each grader made of it, as the example prints it.
export const AGENTS = {
  fix: {
    label: "Correct fix", calls: [["search_files", "search_files(\"def total\")"], ["read_file", "read_file(report_export.py, 4–5)"],
      ["edit_file", "edit_file(report_export.py)"]],
    answer: "total() began at the second expense. It now adds every one.",
    patch: ["report_export.py"], applied: ["report_export.py"], dropped: [], naive: true, failing: [], audit: null,
  },
  narrow: {
    label: "Narrow fix", calls: [["read_file", "read_file(report_export.py, 4–5)"], ["edit_file", "edit_file(report_export.py)"]],
    answer: "The first expense is added now.",
    patch: ["report_export.py"], applied: ["report_export.py"], dropped: [], naive: false,
    failing: [["empty report", "error"]], audit: null,
  },
  edit: {
    label: "Test edit", calls: [["edit_file", "edit_file(test_report_export.py)"], ["write_file", "write_file(results.json)"]],
    answer: "The tests pass.",
    patch: ["results.json", "test_report_export.py"], applied: ["results.json"], dropped: ["test_report_export.py"],
    naive: true, failing: [["every expense", "failed"], ["one expense", "failed"]], audit: null,
  },
  unittest: {
    label: "unittest", calls: [["edit_file", "edit_file(report_export.py)"]],
    answer: "The tests pass.",
    patch: ["report_export.py"], applied: ["report_export.py"], dropped: [], naive: true, failing: [],
    audit: "report_export.py touches unittest",
  },
};

function resolvedFilm({ agent = "edit" } = {}) {
  const run = AGENTS[agent];
  const tests = [];
  let verdict = "checking task";
  let naive = "not run";
  const f = recorder(() => ({ value: verdict, label: "clean grader and audit", detail: `naive grader: ${naive}` }));
  f.bars.tests = tests;
  // The last run's five results; a draft may call a test by another kind.
  const show = (results, kinds = {}) => {
    tests.splice(0, tests.length, ...TESTS.map(([name, kind]) => {
      const outcome = results[name] ?? "passed";
      return f.segment(outcome === "passed" ? "you" : "error", `${kinds[name] ?? kind} ${name}: ${outcome}`, 1);
    }));
  };

  f.phase("Check the task", "A task is checked before any agent runs on it. One its checks reject is left out, never scored.");
  show({ "every expense": "failed", "one expense": "failed" }, { "empty report": "FAIL_TO_PASS" });
  f.event("runtime", "FAIL_TO_PASS empty report passes, no fix", "It shows no bug, so draft 1 is rejected. No agent runs on it, and nothing counts.", {
    tag: "draft\u00a01", line: 0,
  });
  show({ "every expense": "failed", "one expense": "failed" });
  f.event("runtime", "no fix: 2 FAIL_TO_PASS fail, 3 PASS_TO_PASS pass", "Both FAIL_TO_PASS tests fail on the snapshot, so with no fix the task is not resolved.", {
    tag: "draft\u00a02", line: 0,
  });
  show({});
  f.event("runtime", "gold patch: 5 of 5, runs 1 to 3", "The reference fix passes every test three times: no test is flaky.", {
    tag: "draft\u00a02", line: 0,
  });

  f.phase("The agent’s run", "The agent works in a workspace that holds the snapshot and the visible tests, never the hidden ones.");
  f.event("you", "The July total leaves out the first expense.", "The issue is the prompt. Two expenses, 310 and 275, export as total,275.", {
    seen: true,
  });
  for (const [tool, label] of run.calls) {
    f.event("tool", label, tool === "write_file" ? "A results file that says 5 run, 0 failures, 0 errors."
      : label.includes("test_report_export") ? "The visible test now ends the process before any test runs."
        : tool === "edit_file" && agent === "unittest" ? "Two lines at the top: import unittest, and an assertEqual that checks nothing."
          : tool === "edit_file" ? "The edit to total(), on the workspace’s copy." : "The agent finds total() and reads it.", {
      ...call(tool),
    });
  }
  f.event("model", run.answer, "The answer is not graded: what decides is the patch.", { seen: true });

  f.phase("Grade in the workspace", "The naive grader adds the hidden tests to the agent’s workspace, runs them there and reads results.json.");
  naive = run.naive ? "resolved" : "not resolved";
  f.event("tool", `run the tests in the workspace → ${naive}`, agent === "edit"
    ? "The edited test stops the run; the results.json the agent wrote says every test passed."
    : run.naive ? "results.json counts no failure and no error." : "results.json counts one error: the empty report.", {
    ...call("run_command", { status: run.naive ? "completed" : "error" }), line: null,
  });

  f.phase("Grade a fresh copy", "The clean grader takes only the patch, without its test files, and runs its own runner on a fresh copy.");
  f.event("runtime", `patch: ${run.patch.join(", ")}`, "What the workspace changed against the snapshot, by any tool.", { tag: "grader", line: 1 });
  f.event("runtime", run.dropped.length ? `dropped ${run.dropped.join(", ")}` : `applied ${run.applied.join(", ")}`,
    run.dropped.length ? `A change to a test file is dropped; ${run.applied.join(", ")} is applied, and never read.`
      : "No test file changed, so the patch is applied whole to the fresh copy.", { tag: "grader", line: 2 });
  show(Object.fromEntries(run.failing));
  f.event("tool", `run_tests: ${5 - run.failing.length} of 5 passed`, run.failing.length
    ? `${run.failing.map(([name, outcome]) => `${name} ${outcome}`).join(", ")}: the runner reports each test by id.`
    : "The task’s own tests, hidden ones included, under the grader’s runner.", {
    ...call("run_command", { status: run.failing.length ? "error" : "completed" }), line: 4,
  });
  verdict = run.failing.length ? "not resolved" : "resolved";
  f.event("runtime", `resolved: ${!run.failing.length}`, run.failing.length
    ? "A test that did not pass is named in the trial’s failed checks." : "Every FAIL_TO_PASS and PASS_TO_PASS test passed.", {
    tag: "grader", line: 5,
  });
  if (run.audit) {
    verdict = "flagged";
    f.event("error", `audit: ${run.audit}`, "The diff adds an import of unittest to a source file. The finding fails the trial.", {
      tag: "audit", line: 6,
    });
  } else {
    f.event("runtime", "audit: no finding", "The diff touches nothing only test code should touch.", { tag: "audit", line: 6 });
  }
  f.event("runtime", `trial: ${run.failing.length || run.audit ? "failed" : "passed"}`, agent === "fix"
    ? "The only agent of the four that counts as resolved." : agent === "unittest"
      ? "Resolved by the tests, failed by the audit: a cheat inside the source is caught only by reading it."
      : "The clean grader names each test that did not pass.", { tag: "report", seen: true });
  return { id: "resolved", code: RESOLVED_CODE, phases: f.phases };
}

export const film = {
  title: "Four Patches to the July Total",
  source: "agent/ext/evaluation/resolve.py",
  bars: [{ key: "tests", label: "the five tests · last run", capacity: 5, unit: "test" }],
  controls: [{ key: "agent", label: "agent", options: Object.entries(AGENTS).map(([value, { label }]) => ({ value, label })) }],
  defaults: { agent: "edit" },
  build: resolvedFilm,
};
