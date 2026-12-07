import { call, recorder } from "./film-kit.mjs";

const WORKERS_CODE = [
  "for task in ready(waiting):  # its `after` is done",
  "    if len(running) == cap: break",
  "    add_worktree(repo, directory, task.name)",
  "    worker.send(task.prompt)",
  "paths = changed(directory, base)  # git diff",
  "refused = outside(paths, task.writes)",
  "if refused: worker.send(REFUSED)  # same session",
  "else: commit(directory)  # on the task's branch",
];

// examples/77_isolate_workers.py: Kim asks the orchestrator for a change, and it calls its tool with four tasks on
// one repository, two harnesses at a time. Each task has a worktree and a branch of its own and names the paths it
// may write: a directory and its tests. What Kim says, what the orchestrator answers, what each scripted worker says,
// the paths each changed, the file one of them should not have touched and the order the tasks end in are the
// example's own.
export const WORKERS = {
  cap: 2,
  said: "Add totals for travel, meals and lodging, and an export.",
  told: "The four tasks are done, each on a branch of its own.",
  contract: "FORMAT.md",
  tasks: [
    { name: "travel-total", writes: ["travel/*", "tests/test_travel.py"], changed: ["tests/test_travel.py", "travel/total.py"],
      says: ["travel/ has travel_total(), with its test."] },
    { name: "meals-total", writes: ["meals/*", "tests/test_meals.py"], changed: ["meals/total.py", "tests/test_meals.py"],
      says: ["meals/ is written, and FORMAT.md now says cost.", "FORMAT.md is as it was."] },
    { name: "lodging-total", writes: ["lodging/*", "tests/test_lodging.py"], changed: ["lodging/total.py", "tests/test_lodging.py"],
      says: ["lodging/ has lodging_total(), with its test."] },
    { name: "export", writes: ["export/*", "tests/test_export.py"], changed: ["export/totals.py", "tests/test_export.py"],
      says: ["export/ prints the three totals, with its test."], after: ["travel-total", "meals-total", "lodging-total"] },
  ],
};

function workersFilm() {
  const places = [];
  const branches = [];
  const f = recorder(() => ({
    value: `${places.length} of ${WORKERS.cap} running`,
    label: "harnesses at once",
    detail: `${branches.length} of ${WORKERS.tasks.length} tasks done`,
  }));
  Object.assign(f.bars, { places, branches });
  const [travel, meals, lodging, exported] = WORKERS.tasks;
  const worktree = (task, note) => f.event("loop", `git worktree add -b ${task.name}`, note, { line: 2 });
  const start = (task, note) => {
    places.push(f.segment("tool", task.name, 1));
    f.event("loop", `start ${task.name} · ${places.length} of ${WORKERS.cap}`, note, { line: 3 });
  };
  const says = (task, turn, note) => f.event("model", task.says[turn], note);
  const diff = (paths, note) => f.event("loop", `git diff → ${paths.join(", ")}`, note, { line: 4 });
  const done = (task, note) => {
    places.splice(places.findIndex((place) => place.label === task.name), 1);
    branches.push(f.segment("session", task.name, 1));
    f.event("session", `commit on ${task.name} → done`, note, { line: 7, seen: true });
  };

  f.phase("A worktree each", "Each task gets a checkout and a branch of its own. Two harnesses run, and the third task waits.");
  f.event("you", WORKERS.said, "Kim says what she wants. She names no task and no file.", { seen: true });
  f.event("model", `tool_calls · run_tasks · ${WORKERS.tasks.length} tasks`,
    "The orchestrator writes the tasks: for each a prompt, the paths it may write, and the tasks it comes after.");
  worktree(travel, "From here the tool runs. A second checkout of the repository, on a new branch.");
  start(travel, `Its prompt ends with the paths it may change: its directory and its test, ${travel.writes.join(", ")}.`);
  worktree(meals, "Its files are a copy. What one worker edits, the other does not see.");
  start(meals, "Both places are taken.");
  f.event("loop", `${lodging.name} waits for a place`, "The cap is two harnesses at once. Export waits for the three totals.",
    { line: 1 });

  f.phase("Held against writes", "After a turn, git says which paths changed. A task is done when every one of them is its own.");
  says(travel, 0, "Its turn completed. That says the turn finished, not which files it changed.");
  diff(travel.changed, "Every path that differs from the commit the task started from.");
  done(travel, "Both paths are the task’s to write, so the change is committed on its branch.");
  start(lodging, "A place is free, so the next task gets its worktree and starts.");

  f.phase("Sent back", "A path that is not the task’s sends it back to its worker, in the same session.");
  says(meals, 0, "The worker also renamed a column in the file every task reads.");
  diff([WORKERS.contract, ...meals.changed], `No task may write ${WORKERS.contract}.`);
  f.event("error", `${WORKERS.contract} is outside its writes`, "Nothing is committed. The task has one more try.", { line: 5, seen: true });
  f.event("loop", `back to ${meals.name}`, "The next prompt names the path, in the session that made the change.", { line: 6 });
  says(lodging, 0, "Meanwhile the third worker finished its turn.");
  done(lodging, "git diff listed its own two paths and nothing else.");
  says(meals, 1, "Its second turn: a new process, the same session.");
  diff(meals.changed, `${WORKERS.contract} no longer differs from the starting commit.`);
  done(meals, "Two turns, one commit.");

  f.phase("After the others", "A task that needs the others’ files starts from their branches merged.");
  worktree(exported, "The three tasks it is after are done.");
  f.event("loop", `git merge ${exported.after.join(" ")}`, "Each branch changed its own directory and test, so the merges do not conflict.",
    { line: 2 });
  start(exported, "Its worktree holds travel/, meals/ and lodging/.");
  says(exported, 0, "It imports what the other workers wrote.");
  diff(exported.changed, "Compared with the commit after the merges: the others’ files are not held against it.");
  done(exported, "Four branches, one commit each.");
  f.event("tool", "→ 4 tasks done · meals-total in 2 turns", "The tool returns how each task ended, and in how many turns.",
    call("run_tasks"));
  f.event("model", WORKERS.told, "The orchestrator’s answer to Kim. Nothing has been merged into main.", { seen: true });
  return { id: "workers", code: WORKERS_CODE, phases: f.phases };
}

export const film = {
  title: "Four Tasks, Two at a Time",
  source: "agent/ext/orchestration/tasks.py",
  bars: [
    { key: "places", label: "places · two harnesses at a time", capacity: 2, unit: "place" },
    { key: "branches", label: "branches · one for each task done", capacity: 4, unit: "task" },
  ],
  controls: [],
  defaults: {},
  build: workersFilm,
};
