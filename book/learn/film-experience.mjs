import { approval, recorder } from "./film-kit.mjs";

// The run of examples/61_skills_from_experience.py, event by event and in its order: each practice run as the folder
// grades it, the skill the proposer writes from one that passed, the held-out tasks without that skill and with it, and
// whether it was kept.
const EXPERIENCE_CODE = [
  'if trial.outcome != "passed" or grade(trial):',
  "    return None  # nothing is sent",
  "skill = draft(trial, staging)  # a SKILL.md",
  "before = run_eval(build(kept), held_out)",
  "after = run_eval(build(kept + [skill]), ...)",
  "if any_worse(before, after): return refused",
  "if approve(call): move(skill, skills_root)",
];

function experienceFilm() {
  const staged = [];
  const kept = [];
  const f = recorder(() => ({
    value: kept.length ? kept.map((skill) => skill.label).join(", ") : "no skill",
    label: "the agent can read",
    detail: `${staged.length} in staging/`,
  }));
  f.bars.staged = staged;
  f.bars.kept = kept;
  const tried = (task, before, after, note) => f.event(after === "failed" ? "error" : "runtime",
    `${task}: ${before} → ${after} with it`, note, { tag: "held-out", line: 4 });

  f.phase("July’s report: a skill",
    "From a run whose report is in the folder, the proposer writes a skill. The agent cannot read it yet.");
  f.event("you", "run_eval(build([]), practice, grade=…)",
    "Three practice tasks, each run once by an agent with no skill. The grader looks in the folder.", {});
  f.event("runtime", "july-report: passed · report in the folder",
    "The task asked for a total per category, and the report has them.", { tag: "practice" });
  staged.push(f.segment("model", "monthly-report", 1));
  f.event("model", "draft_skill(july-report) → monthly-report",
    "The proposer reads the run and writes steps that hold for any month.", { line: 2 });

  f.phase("Tried on August: kept",
    "No held-out task got worse with the skill, so a person was asked, and only then did it move.");
  tried("august-report", "failed", "passed",
    "Without the skill August’s report has no totals. With it the agent adds them.");
  tried("august-meals", "passed", "passed", "This task does not call for the skill, so nothing changes.");
  f.event("runtime", "admit_skill monthly-report",
    "A tool call that needs approval. It carries the skill’s text and both tasks’ results.",
    { ...approval("waiting"), line: 6 });
  f.event("you", "approve(call) → True", "Kim reads the skill and approves it.", { ...approval("approved"), line: 6 });
  kept.push({ ...staged.shift(), actor: "session" });
  f.event("session", "monthly-report moved to skills/", "The agent can read it from now on.",
    { tag: "skills/", line: 6, seen: true });

  f.phase("June’s run: no skill",
    "The answer says “Saved.” here too. The folder decides, so the proposer is not asked.");
  f.event("error", "june-report: failed · “Saved.”, no file",
    "The folder refused the write, and the answer still says it worked.", { tag: "practice" });
  f.event("runtime", "draft_skill(june-report) → None", "Nothing is sent to the proposer.", { line: 1 });

  f.phase("July’s meals: refused",
    "One held-out task got worse with the skill, so it is refused before a person is asked.");
  f.event("runtime", "july-meals: passed · total in the folder", "The folder holds reports/july-meals.md.",
    { tag: "practice" });
  staged.push(f.segment("model", "meals-total", 1));
  f.event("model", "draft_skill(july-meals) → meals-total",
    "It copies the run as it was done: July’s receipts, July’s file.", { line: 2 });
  tried("august-report", "passed", "passed",
    "The agent has monthly-report now, so the report has its totals both ways.");
  tried("august-meals", "passed", "failed",
    "It follows the new skill: July’s receipts, saved to reports/july-meals.md.");
  f.event("error", "refused: august-meals did worse with it",
    "The skill stays in staging/, which the agent does not read.", { tag: "refused", line: 5, seen: true });
  f.event("session", "installed(skills/) → monthly-report", "The next run starts with one skill.",
    { tag: "skills/", seen: true });
  return { id: "experience", code: EXPERIENCE_CODE, phases: f.phases };
}

export const film = {
  title: "Three Runs, Two Skills, One Kept",
  source: "agent/ext/improve/experience.py",
  bars: [
    { key: "staged", label: "staging/ · the agent does not read it", capacity: 2, unit: "skill" },
    { key: "kept", label: "skills/ · what the agent can read", capacity: 2, unit: "skill" },
  ],
  controls: [],
  defaults: {},
  build: experienceFilm,
};
