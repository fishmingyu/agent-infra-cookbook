import { recorder } from "./film-kit.mjs";

const INTEGRATE_CODE = [
  "for task in tasks:  # one branch at a time",
  "    answer = reviewer.send(REVIEW, fresh=True)",
  "    git(queue, \"merge\", \"--no-commit\", task.name)",
  "    ran = run_command(check)  # on the merge",
  "    if ran.exit_code == 0: git(queue, \"commit\")",
  "    else: git(queue, \"reset\", \"--hard\")",
  "    worker.send(BACK[found])  # same session",
  "    # after `tries` entries: held",
];

// examples/78_merge_queue.py: three branches that each pass Kim's check alone. Kim asks the orchestrator to merge
// them, and its tool takes them through a merge queue with a reviewer. What Kim says, what the orchestrator answers,
// what the reviewer answers, what a branch's worker says in its second turn, the check's output and the order of the
// steps are the example's own.
export const QUEUE = {
  tries: 2,
  said: "Merge them.",
  told: "The three branches are merged on the branch queue.",
  check: "python -B check.py",
  failure: "the totals count 1100 and the rows hold 1070",
  candidates: [
    { name: "travel-total", fixed: "travel_total() counts the refund now.",
      reviews: ["reject: travel_total() skips the refund, a travel row with a negative amount.",
        "approve: every travel row is counted."] },
    { name: "lodging-total", reviews: ["approve: every lodging row is counted."] },
    { name: "meals-total", fixed: "meals_total() leaves the hotel breakfast to lodging.",
      reviews: ["approve: the meals rows are counted.", "approve: only the meals rows are counted."] },
  ],
};

function integrateFilm() {
  const station = [];
  const owner = [];
  const queue = [];
  let tried = 1;
  const f = recorder(() => ({
    value: `${queue.length} of ${QUEUE.candidates.length} merged`,
    label: "on the queue’s branch",
    detail: station.length || owner.length ? `try ${tried} of ${QUEUE.tries}` : "no branch in progress",
  }));
  Object.assign(f.bars, { station, owner, queue });
  const [travel, lodging, meals] = QUEUE.candidates;
  const review = (task, note) => {
    owner.length = 0;
    if (!station.length) station.push(f.segment("tool", task.name, 1));
    f.event("runtime", `review ${task.name}`, note, { line: 1 });
  };
  // A reviewer's answer, up to its first comma: a row of the log has room for sixty characters.
  const answers = (task, turn, note) => f.event("model", task.reviews[turn].split(",")[0], note);
  const merge = (task, note) => f.event("runtime", `git merge --no-commit ${task.name}`, note, { line: 2 });
  const check = (task, note) => f.event("runtime", `check ${task.name}`, note, { line: 3 });
  const merged = (task, note) => {
    station.length = 0;
    queue.push(f.segment("session", task.name, 1));
    f.event("session", `merged ${task.name}`, note, { line: 4, seen: true });
    tried = 1;
  };
  const back = (task, note) => {
    station.length = 0;
    owner.push(f.segment("you", task.name, 1));
    tried += 1;
    f.event("runtime", `back to ${task.name} · try ${tried} of ${QUEUE.tries}`, note, { line: 6 });
  };
  const fixes = (task, note) => f.event("model", task.fixed, note);

  f.phase("Review", "The reviewer, another agent, reads the branch in a new session. Its answer begins with approve or reject.");
  f.event("you", QUEUE.said, "Three workers left three branches. Each passes check.py alone, and nobody has run it on the three together.",
    { seen: true });
  f.event("model", "tool_calls · merge", "The orchestrator makes one call. The queue behind it takes the branches in the order of the tasks.");
  review(travel, "The reviewer starts in the branch’s worktree, with the task’s prompt and the branch’s diff.");
  answers(travel, 0,
    "The refund is a travel row with a negative amount. With only this branch merged, Kim’s check would pass it.");
  back(travel, "The reviewer’s answer is the next prompt of the worker that wrote the branch.");
  fixes(travel, "The worker’s second turn, in the same session. Its change is committed on its branch.");
  review(travel, "A new session again: this reviewer has not seen the first answer.");
  answers(travel, 1, "An answer that begins with approve lets the branch on.");

  f.phase("Merge", "The branch is merged in the queue’s worktree, and the merge is committed only when the check passes.");
  merge(travel, "On the queue’s branch, in a worktree of its own. Kim’s checkout is on main and is not touched.");
  check(travel, `${QUEUE.check} runs on the merged files. So far those are one branch’s.`);
  merged(travel, "Exit code 0, so the merge is committed on the queue’s branch.");
  review(lodging, "The next branch, in the order the tasks were given.");
  answers(lodging, 0, "Approved at its first try.");
  merge(lodging, "It changed another file, so nothing conflicts.");
  check(lodging, "Two branches’ files together now.");
  merged(lodging, "The queue’s branch holds two merges, each one checked.");

  f.phase("Check", "The check runs on the merge, so it finds what no branch shows alone.");
  review(meals, "The reviewer reads one branch.");
  answers(meals, 0, "The fault is between two branches, and it sees one.");
  merge(meals, "No conflict here either: each branch wrote a file of its own.");
  check(meals, "This branch, together with the two merged before it.");
  f.event("error", QUEUE.failure, "meals_total() counts the hotel breakfast, and so does lodging_total(). Each branch passed alone.",
    { line: 3, seen: true });
  f.event("runtime", "git reset --hard", "The merge is dropped. The queue’s branch still holds only merges whose check passed.", { line: 5 });

  f.phase("Back", "What stopped a branch is its worker’s next prompt. After the last try, Kim decides.");
  back(meals, "The queue repairs nothing itself. The check’s output goes to the session that wrote meals/.");
  fixes(meals, "In the same session, so the worker knows why it counted the breakfast. It takes it out.");
  review(meals, "Its change is committed on its branch, and the branch goes through the queue again, from the review.");
  answers(meals, 1, "Approved.");
  merge(meals, "The same merge, with the worker’s new commit.");
  check(meals, "1070 counted, 1070 held.");
  merged(meals, "Three merges on the queue’s branch. A branch stopped at its last try would be held, for Kim to decide.");
  f.event("model", QUEUE.told, "The orchestrator tells Kim what the tool returned. main changes once she takes the queue’s branch into it.",
    { seen: true });
  return { id: "integrate", code: INTEGRATE_CODE, phases: f.phases };
}

export const film = {
  title: "Three Branches Through a Merge Queue",
  source: "agent/ext/orchestration/integrate.py",
  bars: [
    { key: "station", label: "in progress · one branch at a time", capacity: 1, unit: "branch" },
    { key: "owner", label: "back with its worker", capacity: 1, unit: "branch" },
    { key: "queue", label: "queue’s branch · merged and checked", capacity: 3, unit: "branch" },
  ],
  controls: [],
  defaults: {},
  build: integrateFilm,
};
