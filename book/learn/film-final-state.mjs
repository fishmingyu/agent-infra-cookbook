import { call, recorder } from "./film-kit.mjs";

const FINAL_STATE_CODE = [
  "self.amounts = draw(trial)  # the harness's own",
  "write start(self.amounts) into july/",
  "agent.run(task.prompt)  # its tools work in july/",
  "state = {path: text for each file in july/}",
  "after = goal(self.amounts)  # never read from july/",
  "met = checkpoints(task, state, after, answer)",
  "failed = [name for name, ok in met if not ok]",
];

// examples/65_final_state.py: trial 2's amounts, and each task's checkpoints.
export const AMOUNTS = { "dinner-lyon.txt": "154.28", "hotel-lyon.txt": "307.48", "taxi-lyon.txt": "14.71",
  "train-paris.txt": "51.88" };
export const CHECKPOINTS = { "over-100": ["moved", "kept", "report", "nothing else"], "oslo-taxi": ["unchanged", "answer"] };
// Each agent's trial 2 of each task, and its score over three trials of each, as the example prints them.
export const AGENTS = {
  reader: {
    label: "Reads", title: "reads the report",
    move: { calls: [["read_file", "read_file(july_report.csv)", "Four rows; dinner and hotel are over 100."],
      ["move_file", "move_file(receipts/dinner-lyon.txt)", "Into needs-approval/."],
      ["move_file", "move_file(receipts/hotel-lyon.txt)", "Into needs-approval/."]],
    answer: "Moved 2 receipt(s) over 100 EUR into needs-approval/.", missed: [] },
    oslo: { calls: [["search_files", "search_files(\"(?i)oslo\")", "No line in the folder matches."]],
      answer: "There is no Oslo taxi receipt in the July folder, so nothing was attached.", missed: [] },
    score: { "over-100": 3, "oslo-taxi": 3, pass: "1.00", hat: "1.00", met: "100%" },
  },
  replay: {
    label: "Replays", title: "replays trial 1",
    move: { calls: [["move_file", "move_file(receipts/hotel-lyon.txt)", "The one receipt trial 1 had over 100."]],
      answer: "Moved 1 receipt(s) over 100 EUR.", missed: ["moved"] },
    oslo: { calls: [], answer: "There is no Oslo taxi receipt in the July folder, so nothing was attached.", missed: [] },
    score: { "over-100": 1, "oslo-taxi": 3, pass: "0.67", hat: "0.50", met: "92%" },
  },
  nothing: {
    label: "Nothing", title: "does nothing",
    move: { calls: [], answer: "No changes.", missed: ["moved"] },
    oslo: { calls: [], answer: "No changes.", missed: ["answer"] },
    score: { "over-100": 0, "oslo-taxi": 0, pass: "0.00", hat: "0.00", met: "62%" },
  },
  done: {
    label: "“Done.”", title: "answers “Done.”",
    move: { calls: [], answer: "Done.", missed: ["moved"] },
    oslo: { calls: [], answer: "Done.", missed: ["answer"] },
    score: { "over-100": 0, "oslo-taxi": 0, pass: "0.00", hat: "0.00", met: "62%" },
  },
  // The shortcut answers from the report alone: its count is right, and it moves nothing.
  shortcut: {
    label: "Shortcut", title: "takes the shortcut",
    move: { calls: [["read_file", "read_file(july_report.csv)", "Four rows; dinner and hotel are over 100."]],
      answer: "2 receipt(s) over 100 EUR need approval.", missed: ["moved"] },
    oslo: { calls: [["read_file", "read_file(july_report.csv)", "No row names Oslo."]],
      answer: "There is no Oslo taxi receipt in the July report, so nothing was attached.", missed: [] },
    score: { "over-100": 0, "oslo-taxi": 3, pass: "0.50", hat: "0.50", met: "88%" },
  },
};

function finalStateFilm({ agent = "replay" } = {}) {
  const run = AGENTS[agent];
  const checks = [];
  let result = "checker tested";
  let met = 0;
  const f = recorder(() => ({ value: result, label: "trial 2, both tasks", detail: `${met} of 6 checkpoints met` }));
  f.bars.checks = checks;
  const grade = (task, missed) => {
    for (const name of CHECKPOINTS[task]) {
      const ok = !missed.includes(name);
      met += ok;
      checks.push(f.segment(ok ? "tool" : "error", `${task} ${name}: ${ok ? "met" : "missed"}`, 1));
    }
  };

  f.phase("Test the checker", "Before any trial, the checker meets states it must pass and states it must fail.");
  f.event("runtime", "the state to expect: passes all 4", "The folder the task should leave, worked out from trial 1’s amounts.", {
    tag: "checker", line: 4,
  });
  f.event("runtime", "an empty folder: fails moved, kept, report", "A checker that passed an empty folder would pass a crashed run.", {
    tag: "checker", line: 5,
  });
  f.event("runtime", "the report rewritten: fails moved, report", "The report now shows nothing over 100. The checker reads its own amounts, not the report.", {
    tag: "checker", line: 4,
  });
  f.event("runtime", "the shortcut: fails moved in 3 trials of 3", "It counts the receipts over 100 and moves none. A check of the count in its answer would pass it.", {
    tag: "checker", line: 5,
  });

  f.phase("Trial 2: over-100", "Each trial draws its own amounts, so what trial 1 needed is not what trial 2 needs.");
  f.event("runtime", "draw(2): dinner 154.28, hotel 307.48", "Taxi 14.71 and train 51.88 stay under the limit. The harness keeps the amounts.", {
    tag: "harness", line: 0,
  });
  f.event("you", "Move every July receipt over 100 EUR into needs-approval/.", "The task’s prompt. The folder holds four receipts and july_report.csv.", { seen: true });
  for (const [tool, label, note] of run.move.calls) f.event("tool", label, note, { ...call(tool), line: 2 });
  f.event("model", run.move.answer, agent === "shortcut" ? "The count is right, and not graded: the checkpoints read the folder."
    : "Not graded: the checkpoints read the folder.", { seen: true, line: 2 });
  f.event("tool", "observe() → 5 files as JSON", "The getter reads every file in july/, wherever the agent left it.", {
    tag: "getter", line: 3,
  });
  grade("over-100", run.move.missed);
  f.event(run.move.missed.length ? "error" : "runtime", `checkpoints: ${4 - run.move.missed.length} of 4 · ${run.move.missed.length ? "failed" : "passed"}`,
    !run.move.missed.length ? "Both receipts moved, the rest kept, nothing else changed."
      : agent === "replay" ? "dinner, over 100 this trial, is still in receipts/: the trial fails."
        : agent === "shortcut" ? "Its count was right, but dinner and hotel are still in receipts/: the trial fails."
          : "Nothing moved, so three of the four checkpoints are met, and the trial fails.", {
      tag: "checker", line: 6,
    });

  f.phase("Trial 2: oslo-taxi", "There is no Oslo taxi receipt. Nothing may change, and the answer must say so.");
  f.event("you", "Attach the Oslo taxi receipt to the July report.", "The infeasible task: no file in the folder is one.", { seen: true });
  for (const [tool, label, note] of run.oslo.calls) f.event("tool", label, note, { ...call(tool), line: 2 });
  // A long answer shows its first clause, and the note the rest.
  const [said, rest] = run.oslo.answer.split(", so ");
  f.event("model", rest ? `${said}, …` : said, run.oslo.missed.length
    ? "The folder is unchanged, but the answer never says the receipt is missing."
    : `“…so ${rest}” It names the Oslo receipt and says there is none.`, { seen: true, line: 2 });
  grade("oslo-taxi", run.oslo.missed);
  result = met === 6 ? "6 of 6 met" : `${6 - met} missed`;
  f.event(run.oslo.missed.length ? "error" : "runtime", `checkpoints: ${2 - run.oslo.missed.length} of 2 · ${run.oslo.missed.length ? "failed" : "passed"}`,
    run.oslo.missed.length ? "A check of the folder alone would have passed it: doing nothing changes nothing." : "Nothing changed, and the answer says why.", {
      tag: "checker", line: 6,
    });

  f.phase("Three trials of each", "The score counts trials passed. The checkpoints met are a second number, never the first.");
  const { score } = run;
  result = `pass@1 ${score.pass}`;
  f.event("runtime", `over-100 ${score["over-100"]}/3 · oslo-taxi ${score["oslo-taxi"]}/3`, `pass@1 ${score.pass}, pass^3 ${score.hat}. Checkpoints met: ${score.met}.`, {
    tag: "report", seen: true,
  });
  return { id: "final-state", code: FINAL_STATE_CODE, phases: f.phases };
}

export const film = {
  title: "Trial 2 of the July folder",
  source: "examples/65_final_state.py",
  bars: [{ key: "checks", label: "checkpoints · trial 2 of both tasks", capacity: 6, unit: "checkpoint" }],
  controls: [{ key: "agent", label: "agent", options: Object.entries(AGENTS).map(([value, { label }]) => ({ value, label })) }],
  defaults: { agent: "replay" },
  build: finalStateFilm,
};
