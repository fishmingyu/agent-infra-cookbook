import { call, recorder } from "./film-kit.mjs";

const ASK_CODE = [
  "ended = worker.send(prompt)",
  "if asks.of(task.name):  # it asked a question",
  "    parked[task.name] = work  # its slot is free",
  "for name in parked:",
  "    if answered(name):  # every ask of it",
  "        answers = asks.of(name)",
  "        worker.send(prompts(answers))",
  "        # completed: asks.deliver(ask.id)",
];

// examples/79_call_orchestrator.py: three tasks on one repository, one worker at a time. Two workers ask Kim a
// question, one through the MCP tool and one through the program, and end their turns. The orchestrator passes the
// questions to Kim, writes down her answer to each and runs the tasks again. What Kim and the orchestrator say, the
// questions, the answers, what each scripted worker says and the order of the steps are the example's own.
export const ASK = {
  cap: 1,
  said: "Add totals for travel, meals and lodging to the July report.",
  passed: "lodging-total is done. Two workers wait for your answer.",
  replied: "US dollars, two decimals. And yes, a tip is part of a meal.",
  told: "The three tasks are done, each on a branch of its own.",
  tasks: [
    { name: "travel-total", way: "tool", question: "Which currency does the travel total use?",
      answer: "US dollars, two decimals.",
      says: ["I asked Kim which currency the total uses.", "travel/ has travel_total(), in dollars with two decimals."] },
    { name: "meals-total", way: "program", question: "Does a tip count as a meal?",
      answer: "Yes, a tip is part of the meal.",
      says: ["I asked Kim whether a tip is a meal.", "meals/ has meals_total(), tips included."] },
    { name: "lodging-total", says: ["lodging/ has lodging_total()."] },
  ],
};

function askFilm() {
  const places = [];
  const parked = [];
  const branches = [];
  const f = recorder(() => ({
    value: `${places.length} of ${ASK.cap} running`,
    label: "workers at once",
    detail: `${parked.length} parked · ${branches.length} of ${ASK.tasks.length} tasks done`,
  }));
  Object.assign(f.bars, { places, parked, branches });
  const [travel, meals, lodging] = ASK.tasks;
  const leave = (list, task) => list.splice(list.findIndex((part) => part.label === task.name), 1);
  const start = (task, note) => {
    places.push(f.segment("tool", task.name, 1));
    f.event("runtime", `start ${task.name}`, note, { line: 0 });
  };
  const asked = (task, note) => f.event("tool", task.way === "tool" ? "ask(to: kim, question)" : "ask.py --to kim", note);
  const written = (task, note) => f.event("runtime", `${task.name}-1: ${task.question}`, note, { seen: true });
  const says = (task, turn, note) => f.event("model", task.says[turn], note);
  const answered = (task, note) => f.event("tool", `${task.name}-1: ${task.answer}`, note, call("answer"));
  const park = (task, note) => {
    leave(places, task);
    parked.push(f.segment("you", task.name, 1));
    f.event("runtime", `park ${task.name}`, note, { line: 2 });
  };
  const wake = (task, note) => {
    leave(parked, task);
    places.push(f.segment("tool", task.name, 1));
    f.event("runtime", `wake ${task.name}`, note, { line: 6 });
  };
  const done = (task, note) => {
    leave(places, task);
    branches.push(f.segment("session", task.name, 1));
    f.event("session", `commit on ${task.name} → done`, note, { seen: true });
  };

  f.phase("Ask", "A worker that cannot settle a question asks it with the orchestrator’s tool, and ends its turn.");
  f.event("you", ASK.said, "Kim does not say which currency the totals use.", { seen: true });
  f.event("model", `tool_calls · run_tasks · ${ASK.tasks.length} tasks`, "The orchestrator writes the tasks, and none of them names a currency.");
  start(travel, "This worker is started with the orchestrator’s MCP server, which has one tool, ask.");
  asked(travel, "The worker’s model calls the tool, as it calls any other.");
  written(travel, "One line of asks.jsonl: who asks, whom, and the question.");
  says(travel, 0, "The tool’s result told it to end its turn, and it does.");

  f.phase("Park", "A parked task has no process. Its slot goes to the next task.");
  park(travel, "Its turn has ended with a question open, so none of its files are committed yet.");
  start(meals, "The one slot is free. This worker has no MCP server.");
  asked(meals, "Its prompt names a program that does the same, and the model runs it in its shell.");
  written(meals, "Another line of the same file.");
  says(meals, 0, "The program prints what the tool returns: end your turn.");
  park(meals, "Two tasks are parked, and no process runs for either.");
  start(lodging, "It has no question.");
  says(lodging, 0, "A whole task, done in the slot the two parked tasks left.");
  done(lodging, "Its files are committed on its own branch.");
  f.event("tool", "→ 2 tasks asked · 1 done", "No other task can run, so the tool returns. No process waits while Kim is away.",
    { ...call("run_tasks"), line: 4 });
  f.event("model", ASK.passed, "The orchestrator passes both questions to Kim.", { seen: true });

  f.phase("Kim’s answer", "The answer to each question becomes a line of the same file. It may come hours later.");
  f.event("you", ASK.replied, "Kim is back, and answers both at once.", { seen: true });
  f.event("model", "tool_calls · answer ×2", "The orchestrator splits what she says into an answer to each question.");
  answered(travel, "The first part, written under its question.");
  answered(meals, "And the second. No worker has heard anything yet.");

  f.phase("Wake", "Kim’s answer is the prompt of the worker’s next turn, in the session it already had.");
  f.event("model", "tool_calls · run_tasks · no new task", "The orchestrator takes up the parked tasks. Its record of the run shows which had started.",
    { line: 3 });
  wake(travel, "A new process resumes its session. The prompt is the question with Kim’s answer.");
  says(travel, 1, "It goes on with what it knew before it asked.");
  done(travel, "The turn has ended, so Kim’s answer is marked delivered, and the worker’s files are committed.");
  wake(meals, "A parked task goes on before any new one starts.");
  says(meals, 1, "Her answer to the second question was the prompt, in that worker’s session.");
  done(meals, "Three branches, one commit each.");
  f.event("tool", "→ 3 tasks done", "The second call returns.", call("run_tasks"));
  f.event("model", ASK.told, "The orchestrator tells Kim.", { seen: true });
  return { id: "ask", code: ASK_CODE, phases: f.phases };
}

export const film = {
  title: "Ask, End the Turn, Wake With the Answer",
  source: "agent/ext/orchestration/tasks.py",
  bars: [
    { key: "places", label: "slot · one worker at a time", capacity: 1, unit: "slot" },
    { key: "parked", label: "parked · asked, no process", capacity: 2, unit: "task" },
    { key: "branches", label: "branches · one for each task done", capacity: 3, unit: "task" },
  ],
  controls: [],
  defaults: {},
  build: askFilm,
};
