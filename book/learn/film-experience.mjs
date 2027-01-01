import { approval, recorder } from "./film-kit.mjs";

// The run of examples/61_skills_from_experience.py, event by event: its trials, drafts, replays and the decision on
// each draft are the example's own.
const EXPERIENCE_CODE = [
  'if trial.outcome != "passed" or grade(trial):',
  "    return None  # nothing is sent",
  "skill = draft(trial, staging)  # a SKILL.md",
  "before = run_eval(build(admitted), held_out)",
  "after = run_eval(build(admitted + [skill]), ...)",
  "if any_worse(before, after): return refused",
  "if approve(call): move(skill, skills_root)",
];

function experienceFilm() {
  const staged = [];
  const admitted = [];
  const f = recorder(() => ({
    value: admitted.length ? admitted.map((s) => s.label).join(", ") : "no skill",
    label: "the Catalog lists",
    detail: `${staged.length} in staging`,
  }));
  f.bars.staged = staged;
  f.bars.admitted = admitted;
  const replay = (task, before, after, note) => f.event(after === "failed" && before === "passed" ? "error" : "runtime",
    `${task}: ${before} → ${after} with it`, note, { tag: "replay", line: after === before ? 4 : 3 });

  f.phase("Grade the trials", "The folder decides each trial. A run that says “Saved.” to a folder that refused the write fails.");
  f.event("you", "run_eval(training, observe=…, grade=…)", "Three report tasks, graded on what the reports folder holds.", {});
  f.event("runtime", "july-report: passed · report in the folder", "The folder holds reports/july.md with a total per category.", { tag: "grade" });
  f.event("error", "june-report: failed · “Saved.”, no file", "The write was refused, and the answer still says it worked.", { tag: "grade" });
  f.event("runtime", "july-meals: passed · total in the folder", "The folder holds reports/july-meals.md.", { tag: "grade" });

  f.phase("Draft into staging", "Only a run that passed and was observed is drafted from. A draft waits in staging, which no Catalog reads.");
  staged.push(f.segment("model", "monthly-report", 1));
  f.event("model", "draft_skill(july-report) → monthly-report", "The model writes steps for any month from the July run.", { line: 2 });
  f.event("runtime", "draft_skill(june-report) → None", "A failed trial is never sent to the drafter.", { tag: "draft", line: 1 });
  staged.push(f.segment("model", "meals-total", 1));
  f.event("model", "draft_skill(july-meals) → meals-total", "It copies the run as it was done: July’s receipts, July’s file.",
    { line: 2 });

  f.phase("Try monthly-report: admitted", "No held-out task did worse with it, so a person was asked, and only then did it move.");
  replay("august-report", "failed", "passed", "Without the skill the August report has no totals; the skill says to total each category.");
  replay("august-meals", "passed", "passed", "The meals total does not read this skill.");
  f.event("runtime", "admit_skill monthly-report", "The same approve callback a run takes before a tool that needs approval.", {
    ...approval("waiting"), line: 6 });
  f.event("you", "approve(call) → True", "The reviewer reads the skill’s text and its replay scores.", {
    ...approval("approved"), line: 6 });
  admitted.push({ ...staged.shift(), actor: "session" });
  f.event("session", "monthly-report moved to skills/", "Staging no longer holds it; skills/ does.", { tag: "skills/", line: 6, seen: true });

  f.phase("Try meals-total: refused", "A draft that makes a held-out task worse is refused before anyone is asked, and stays in staging.");
  replay("august-report", "passed", "passed", "monthly-report is in the Catalog now, for both replays.");
  replay("august-meals", "passed", "failed", "It follows the skill: July’s receipts, saved to reports/july-meals.md.");
  f.event("error", "refused: august-meals did worse with it", "Nobody is asked, and nothing moves.", { tag: "admit", line: 5, seen: true });
  f.event("session", "installed(skills/) → monthly-report", "The next Catalog lists one skill. meals-total stays in staging.", {
    tag: "catalog", seen: true });
  return { id: "experience", code: EXPERIENCE_CODE, phases: f.phases };
}

export const film = {
  title: "Three Trials, Two Drafts, One Skill",
  source: "agent/ext/improve/experience.py",
  bars: [
    { key: "staged", label: "staging/ · drafts no Catalog reads", capacity: 2, unit: "skill" },
    { key: "admitted", label: "skills/ · what the Catalog reads", capacity: 2, unit: "skill" },
  ],
  controls: [],
  defaults: {},
  build: experienceFilm,
};
