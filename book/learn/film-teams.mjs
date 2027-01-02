import { call, child, recorder } from "./film-kit.mjs";

const TEAMS_CODE = [
  "def claim(worker, id):  # claim_task, on the Board",
  "    if not all(completed(n) for n in needs(id)):",
  '        raise ValueError("dependencies are not …")',
  '    update(id, owner=worker, status="running")',
  "def run(member):  # each run of a teammate",
  "    agent.resume(member.session)  # a message came",
  '    member.status = "idle"  # its Session stays',
  '    board.send(member.name, "lead", answer)',
  "store(inbox())  # before each request of a run",
];

// examples/53_agent_team.py: a lead, a checker and a drafter over one list of tasks on the Board. `checker` is what the
// checker is at when the drafter's message comes. Idle, as in the example, it has ended its first run, and the message
// starts its second. Busy, the other setting, it is still in the first, reading a section, so the message waits in its
// mailbox for that run's next request. Each run that ends sends the lead a notice, which starts the lead's next run: it
// answers "Waiting for the team." until the totals are in, as the example prints. The example runs one teammate at a
// time (max_running=1), which settles the order of its steps and is no step of its own.
const SECTIONS = {
  T1: "Travel, receipts 41, 42, 43: 898.20 EUR",
  T2: "Meals, receipts 51, 52, 53, 42: 171.60 EUR",
  T3: "Travel 898.20 + meals 171.60 = 1,069.80 EUR",
};

function teamsFilm({ checker = "idle" } = {}) {
  const busy = checker === "busy";
  const tasks = { T1: "pending", T2: "pending", T3: "pending" };
  const owner = {};
  const board = [];
  const mailbox = [];
  const lead = [];
  const f = recorder(() => ({
    value: `${Object.values(tasks).filter((status) => status === "completed").length} of 3`,
    label: "tasks completed",
    detail: Object.entries(tasks).map(([id, status]) => `${id} ${status}`).join(" · "),
  }));
  f.bars.board = board;
  f.bars.mailbox = mailbox;
  f.bars.lead = lead;
  // A task's part of the list, in the Board's words: pending, running (hatched) or completed, and by whom.
  const show = () => board.splice(0, board.length, ...Object.entries(tasks).map(([id, status]) => status === "pending"
    ? f.segment("reserve", `${id} pending`, 1)
    : f.segment("session", `${id} · ${status} · ${owner[id]}`, 1, { pending: status === "running" })));
  const claims = (who, id, note) => {
    tasks[id] = "running";
    owner[id] = who;
    show();
    f.event("tool", `claim_task("${id}")`, note, { ...call("claim_task"), tag: who, line: 3 });
  };
  const finishes = (who, id, note) => {
    tasks[id] = "completed";
    show();
    f.event("tool", `publish_task ${id}: ${SECTIONS[id]}`, note, { ...call("publish_task"), tag: who });
  };
  // A run ends: the teammate stays, idle, and the lead gets a notice with its answer.
  const ends = (who, note) => {
    lead.push(f.segment("runtime", `${who} idle`, 1));
    f.event("runtime", `${who}’s run ends → idle · notice to the lead`, note,
      { ...child("completed"), tag: who, line: 7 });
  };
  const waits = (note) => {
    lead.push(f.segment("model", "lead waits", 1));
    f.event("model", "Waiting for the team.", note, { tag: "lead" });
  };
  const adds = (who, note) => f.event("runtime", `add_teammate ${who} · its own Session`, note,
    { ...child("running"), tag: "lead" });
  const reads = (label, note, status = "completed") => f.event("tool", `read_artifact${label}`, note,
    { ...call("read_artifact", { status }), tag: "checker" });

  f.phase("A shared list",
    "The lead puts three tasks on the list, and adds two teammates to take them. T3 needs T1 and T2.");
  show();
  f.event("you", "Write the July expense report and check its totals.", "Ada’s request to the lead.", { seen: true });
  f.event("tool", 'create_task × 3 · T3 needs ["T1", "T2"]',
    "All three are pending. A task on the list starts nobody: a teammate has to claim it.",
    { ...call("create_task"), tag: "lead" });
  adds("checker", "Its first run begins with the lead’s words: “Check the totals: task T3.”");
  adds("drafter", "Its words are: “Write the sections on the list, one by one.”");
  f.event("model", "Waiting for the team.", "The lead’s run ends. A notice from a teammate will start its next one.",
    { tag: "lead" });

  f.phase("Not yet", "T1 and T2 are still pending, so nobody can take T3.");
  f.event("error", 'claim_task("T3") refused: dependencies are not completed', busy
    ? "The refusal is the result of the call. The checker reads it, and its run goes on."
    : "The refusal is the result of the call, so the checker reads it.",
  { ...call("claim_task", { status: "error" }), tag: "checker", line: 2 });
  if (!busy) {
    ends("checker", "Its answer: “T3 needs T1 and T2 first.” It stays, and keeps its Session.");
    waits("The notice starts the lead’s next run. There is nothing to do yet, so that run ends too.");
  }

  f.phase("Take the next", "The drafter claims a task, finishes it, and claims the next one.");
  claims("drafter", "T1", "The list now says running, with the drafter’s name beside it.");
  finishes("drafter", "T1", "The section is saved and the task completed in one step.");
  if (busy)
    reads('("travel") · running', "The checker is still in its first run, and reads the section that is ready.",
      "running");
  claims("drafter", "T2", "The same run goes on with the next task. Nobody had to hand it out.");
  finishes("drafter", "T2", "Both tasks that T3 needs are completed.");

  f.phase("A message", busy
    ? "The checker is in the middle of a call. The message waits, and interrupts nothing."
    : "The checker is idle, so the message will start its next run.");
  mailbox.push(f.segment("tool", "from drafter", 1, { pending: true }));
  f.event("tool", 'send_message("checker", "Receipt 42 is in both …")',
    "Its room is in travel and its dinner in meals. Without this, 42 would look counted twice.",
    { ...call("send_message"), tag: "drafter" });
  ends("drafter", "Its answer: “Travel 898.20 EUR, meals 171.60 EUR.”");
  waits("Both sections are written. The totals are not checked yet, so the lead waits again.");

  if (busy) {
    f.phase("Before its next request",
      "A run reads the mailbox before each request. There the message joins the Session.");
    reads('("travel") → the travel section', "The call returns, and its result is stored first.");
    mailbox.length = 0;
    f.event("loop", "inbox → the message from the drafter", "It is stored as a notice, after the call and its result.",
      { tag: "checker", line: 8 });
  } else {
    f.phase("Wake", "The message starts a second run, which goes on from what the first one stored.");
    mailbox.length = 0;
    f.event("loop", "the message wakes the checker · a new run",
      "Its Session holds the task, the refusal, and now the message.",
      { ...child("running"), tag: "checker", line: 5 });
  }
  claims("checker", "T3", "T1 and T2 are completed, so this time the claim stands.");
  if (busy) reads('("meals") → the meals section', "It has the travel section already.");
  else reads(" × 2 → both sections", "The Board gives it what the drafter wrote.");
  finishes("checker", "T3", "It adds up what the two sections say.");

  f.phase("Report", "The checker’s answer reaches the lead, which has all it needs for Ada.");
  ends("checker", "Its answer: “The totals are right: 1,069.80 EUR. No part of receipt 42 is counted twice.”");
  lead.push(f.segment("model", "shutdown × 2", 1));
  f.event("tool", "shutdown_teammate × 2 · checker, drafter",
    "Every task is completed, so the lead shuts both teammates down.", { ...call("shutdown_teammate"), tag: "lead" });
  f.event("model", "The July report is ready. … Together: 1,069.80 EUR.", "Ada reads this.",
    { tag: "lead", seen: true });
  return { id: "teams", code: TEAMS_CODE, phases: f.phases };
}

export const film = {
  title: "A Lead, a Checker and a Drafter",
  source: "agent/ext/agents/team.py",
  bars: [
    { key: "board", label: "the shared list · pending, running, completed", capacity: 3, unit: "task" },
    { key: "mailbox", label: "checker’s mailbox · not yet read", capacity: 1, unit: "message" },
    { key: "lead", label: "lead’s Session · each notice, then what it did", capacity: 6, unit: "entry" },
  ],
  controls: [
    {
      key: "checker",
      label: "the checker, when the message comes",
      options: [
        { value: "idle", label: "idle" },
        { value: "busy", label: "busy" },
      ],
    },
  ],
  defaults: { checker: "idle" },
  build: teamsFilm,
};
