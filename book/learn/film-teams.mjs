import { call, child, recorder } from "./film-kit.mjs";

const TEAMS_CODE = [
  "def send(self, sender, to, text):  # send_message",
  "    sent = self.board.send(sender, to, text)",
  '    if member.status == "idle":',
  '        member.status = "waiting"  # its next run',
  "def __call__(self):  # a member's inbox, per request",
  "    return [notice(mail) for mail in self.settle()]",
  "# a run ends: the lead gets [Teammate idle]",
  "lead.resume(session)  # team.run, once mail waits",
];

// examples/53_agent_team.py: a lead, a checker and a drafter over one Board. With the example's max_running=1 the
// checker has gone idle when the drafter's note reaches it, so the note starts its next run. With max_running=2,
// the other setting, the checker is still in a tool call, so the note waits for its next request. Each idle notice
// wakes the lead, which answers "Waiting for the team." until the checker's totals come, as the example prints. A
// run that ends frees its slot for the teammate waiting, which takes it at once, before the lead hears; the lead's
// runs take no slot (Team._next).
function teamsFilm({ checker = "idle" } = {}) {
  const busy = checker === "busy";
  const tasks = { T1: "pending", T2: "pending", T3: "pending" };
  const owner = {};
  let state = "—"; // the checker's
  const board = [];
  const mailbox = [];
  const lead = [];
  const f = recorder(() => ({
    value: `checker ${state}`,
    label: "the checker’s status",
    detail: Object.entries(tasks).map(([id, task]) => `${id} ${task}`).join(" · "),
  }));
  f.bars.board = board;
  f.bars.mailbox = mailbox;
  f.bars.lead = lead;
  // A task's part of the board bar, in the board's words: pending, running (hatched) or completed.
  const show = () => board.splice(0, board.length, ...Object.entries(tasks).map(([id, task]) => task === "pending"
    ? f.segment("reserve", `${id} pending`, 1)
    : f.segment("session", `${id} · ${task} · ${owner[id]}`, 1, { pending: task === "running" })));
  const claim = (id, who, note) => {
    tasks[id] = "running";
    owner[id] = who;
    show();
    f.event("tool", `claim_task("${id}") at revision 0 → 1`, note, { ...call("claim_task"), tag: who });
  };
  const idle = (who, label, note) => {
    lead.push(f.segment("runtime", `${who} idle`, 1));
    f.event("runtime", label, note, { ...child("completed"), tag: who, line: 6 });
  };
  // The slot a run frees goes to the teammate waiting for it in the same step, as the lead wakes.
  const takes = (who, note) => f.event("runtime", `${who} waiting → running · the freed slot`, note, {
    ...child("running"),
    tag: who,
  });
  // team.run stores the notice in the lead's Session and resumes the lead, which has nothing to do yet.
  const wake = (note) => {
    f.event("loop", "wake: notice stored · resume the lead", "The lead was waiting for mail, so the notice starts its next run, on its own Session.", {
      tag: "lead",
      line: 7,
    });
    lead.push(f.segment("model", "lead waits", 1));
    f.event("model", "Waiting for the team.", note, { tag: "lead" });
  };

  f.phase("Tasks", "The lead adds three tasks to the Board. T3 needs T1 and T2, so a claim before they are done is refused.");
  show();
  f.event("you", "Prepare the July report", "The lead’s own prompt. Its tools add teammates, tasks and messages.", { seen: true });
  f.event("tool", 'create_task × 3 · T3 needs ["T1", "T2"]', "Creating a task wakes no one. Only a message, or a teammate’s own task, starts a run.", {
    ...call("create_task"),
    tag: "lead",
  });
  state = "running";
  f.event("runtime", "add_teammate checker · its own Session", "A thread and an empty Session. The checker’s name is bound into its tools here.", {
    ...child("running"),
    tag: "lead",
  });
  f.event("runtime", busy ? "add_teammate drafter · runs too" : "add_teammate drafter · waits for the slot", busy
    ? "With max_running = 2 both teammates run at once."
    : "With max_running = 1 one teammate runs at a time, so the drafter waits.", {
    ...(busy ? child("running") : {}),
    tag: "lead",
  });
  f.event("model", "Waiting for the team. · the lead’s run ends", "Its tasks and teammates are made. team.run now waits until mail reaches the lead.", {
    tag: "lead",
  });
  f.event("error", "claim_task(\"T3\") refused: dependencies are not completed", "T1 and T2 are still pending. The refusal is the tool’s error, which the checker reads.", {
    ...call("claim_task", { status: "error" }),
    tag: "checker",
  });
  if (busy) {
    f.event("tool", 'expenses("travel") · running', "The checker goes on with its run: it reads the travel records while T3 waits.", {
      ...call("expenses", { status: "running" }),
      tag: "checker",
    });
  } else {
    state = "idle";
    idle("checker", "checker’s run ends → idle · lead notified", "Its run answered its task: T3 must wait. Its Session stays, with the refusal in it.");
    takes("drafter", "The checker’s slot goes to the drafter at once. The lead’s runs take no slot, so the lead wakes as well.");
    wake("T3 cannot start yet, so the lead has nothing to do. Its run ends, and it waits for mail again.");
  }

  f.phase("Drafts", "A claim names the revision its teammate read, so of two claims at one revision only the first succeeds.");
  claim("T1", "drafter", busy ? "The drafter’s run started with the checker’s." : "The drafter has held the slot since the checker went idle.");
  claim("T2", "drafter", "Both drafting tasks are the drafter’s. T3 still waits for both.");
  tasks.T1 = tasks.T2 = "completed";
  show();
  f.event("tool", "publish_task T1, T2 · each completes with its section", "Each task and its section change in one transaction.", {
    ...call("publish_task"),
    tag: "drafter",
  });

  f.phase("Mail", busy
    ? "The checker is in a tool call. The message waits in its mailbox; nothing interrupts the call."
    : "The checker is idle, so the message marks it waiting: its next run, on the same Session, answers it.");
  mailbox.push(f.segment("tool", "from drafter", 1, { pending: true }));
  f.event("tool", 'send_message("checker", "travel total includes …")', "No sender argument: the team wrote drafter into this tool when it built it.", {
    ...call("send_message"),
    tag: "drafter",
    line: 1,
  });
  if (busy) {
    f.event("runtime", "checker running → mail waits", "A message never lands inside a batch. The checker reads it between requests.", { tag: "team", line: 1 });
  } else {
    state = "waiting";
    f.event("runtime", "checker idle → waiting", "An idle teammate has no next request, so the message itself starts a run.", { tag: "team", line: 3 });
  }
  idle("drafter", "drafter’s run ends → idle · notice to lead", busy
    ? "Its Session is kept for the next message. The notice carries its last answer."
    : "Its Session is kept for the next message, and its slot is free for the checker.");
  if (!busy) {
    state = "running";
    takes("checker", "The drafter’s slot goes to the checker at once, while its message still waits in the mailbox.");
  }
  wake("The checker’s totals have not come, so the lead answers and waits again.");

  f.phase("Delivery", busy
    ? "Before its next request the loop asks the checker’s inbox, which stores the message as a notice."
    : "The team stores the notice in the checker’s Session and resumes it. The notice is the input of the new run.");
  if (busy) {
    f.event("tool", 'expenses("travel") → 3 rows', "The call returns. Its whole batch is recorded before anything else enters.", {
      ...call("expenses"),
      tag: "checker",
    });
    mailbox.splice(0, mailbox.length);
    f.event("loop", "inbox → [Team message] from drafter", "A notice of its own role, with the sender the host wrote, then acknowledged once stored.", {
      tag: "checker",
      line: 5,
    });
  } else {
    mailbox.splice(0, mailbox.length);
    f.event("loop", "wake: notice stored · resume the Session", "Its second run sees its first: the task, the refusal and now the note.", {
      ...child("running"),
      tag: "checker",
      line: 3,
    });
  }
  f.event("loop", "request → checker · the note in its history", "The checker’s model reads the note as a message from drafter, not from you.", {
    tag: "checker",
  });

  f.phase("Done", "When a run ends, the lead gets an idle notice with its answer, and team.run resumes the lead.");
  claim("T3", "checker", "T1 and T2 are completed now, so the same claim succeeds.");
  tasks.T3 = "completed";
  show();
  f.event("tool", "publish_task T3 · travel 840 + meals 210 = 1050", "The totals and T3’s completion change in one transaction.", {
    ...call("publish_task"),
    tag: "checker",
  });
  state = "idle";
  idle("checker", "checker’s run ends → idle · notice to lead", "The notice carries the answer: Totals check: 1050.");
  f.event("loop", "[Teammate idle] checker: Totals check: 1050", "This notice wakes the lead too, and this time it has work: the totals are in.", {
    tag: "lead",
    line: 7,
  });
  lead.push(f.segment("model", "shutdown × 2", 1));
  f.event("tool", "shutdown_teammate × 2 · checker, drafter", "Both are idle, so both stop at once.", { ...call("shutdown_teammate"), tag: "lead" });
  f.event("model", "July report ready. … Totals check: 1050. …", "The lead answers from what its teammates reported.", {
    tag: "lead",
    seen: true,
  });
  return { id: "teams", code: TEAMS_CODE, phases: f.phases };
}

export const film = {
  title: "A Lead, a Checker and a Drafter",
  source: "agent/ext/agents/team.py",
  bars: [
    { key: "board", label: "Board · tasks, running, then completed", capacity: 3, unit: "task" },
    { key: "mailbox", label: "checker’s mailbox · not yet stored", capacity: 1, unit: "message" },
    { key: "lead", label: "lead’s Session · each idle notice, then its answer", capacity: 6, unit: "entry" },
  ],
  controls: [
    {
      key: "checker",
      label: "checker when mail arrives",
      options: [
        { value: "idle", label: "idle" },
        { value: "busy", label: "busy" },
      ],
    },
  ],
  defaults: { checker: "idle" },
  build: teamsFilm,
};
