import { call, child, recorder } from "./film-kit.mjs";

const TEAMS_CODE = [
  "def send(self, sender, to, text):  # send_message",
  "    sent = self.board.send(sender, to, text)",
  '    if member.status == "idle":',
  '        member.status = "waiting"  # its next run',
  "def __call__(self):  # a member's inbox, per request",
  "    return [notice(mail) for mail in self.settle()]",
  "# a run ends: the lead gets [Teammate idle]",
];

// examples/53_agent_team.py: a lead, a drafter and a checker over one Board. The drafter's note reaches the checker
// either in the middle of the checker's run or after it has gone idle.
function teamsFilm({ checker = "busy" } = {}) {
  const tasks = { T1: "pending", T2: "pending", T3: "pending" };
  const owner = {};
  let state = "—"; // the checker's
  const board = [];
  const mailbox = [];
  const lead = [];
  const f = recorder(() => ({
    value: `checker ${state}`,
    label: "the checker's status",
    detail: Object.entries(tasks).map(([id, task]) => `${id} ${task}`).join(" · "),
  }));
  f.bars.board = board;
  f.bars.mailbox = mailbox;
  f.bars.lead = lead;
  // A task's part of the board bar: pending, claimed (hatched) or completed.
  const show = () => board.splice(0, board.length, ...Object.entries(tasks).map(([id, task]) => task === "pending"
    ? f.segment("reserve", `${id} pending`, 1)
    : f.segment("session", `${id} · ${owner[id]}${task === "completed" ? " · done" : ""}`, 1, { pending: task === "running" })));
  const claim = (id, note) => {
    tasks[id] = "running";
    owner[id] = "drafter";
    show();
    f.event("tool", `claim_task("${id}") at revision 0 → 1`, note, { ...call("claim_task"), tag: "drafter" });
  };

  f.phase("Tasks", "The lead adds three tasks to the Board. T3 needs T1 and T2, so a claim before they are done is refused.");
  show();
  f.event("you", "Prepare the July report", "The lead's own prompt. Its tools add teammates, tasks and messages.", { seen: true });
  f.event("tool", 'create_task × 3 · T3 needs ["T1", "T2"]', "Creating a task wakes no one. Only a message, or a teammate's own task, starts a run.", {
    ...call("create_task"),
    tag: "lead",
  });
  state = "running";
  f.event("runtime", "add_teammate checker · its own Session", "A thread and an empty Session. The checker's name is bound into its tools here.", {
    ...child("running"),
    tag: "lead",
  });
  f.event("error", "claim_task(\"T3\") refused: needs not completed", "T1 and T2 are still pending. The refusal is the tool's error, which the checker reads.", {
    ...call("claim_task", { status: "error" }),
    tag: "checker",
  });
  if (checker === "idle") {
    state = "idle";
    lead.push(f.segment("runtime", "checker idle", 1));
    f.event("runtime", "checker's run ends → idle · lead notified", "Its run answered its task: T3 must wait. Its Session stays, with the refusal in it.", {
      ...child("completed"),
      tag: "checker",
      line: 6,
    });
  } else {
    f.event("tool", "read_receipts() · running", "The checker keeps working on its own run: a long read of the July receipts.", {
      ...call("read_receipts", { status: "running" }),
      tag: "checker",
    });
  }
  f.event("runtime", "add_teammate drafter · its own Session", "A second teammate, on the travel and meals sections.", {
    ...child("running"),
    tag: "lead",
  });

  f.phase("Claims", "A claim names the revision its teammate read, so of two claims at one revision only the first succeeds.");
  claim("T1", "The Board records the owner. The drafter cannot claim as anyone else: its name is bound.");
  claim("T2", "Both drafting tasks are the drafter's. T3 still waits for both.");

  f.phase("Mail", checker === "idle"
    ? "The checker is idle, so the message marks it waiting: its next run, on the same Session, answers it."
    : "The checker is in a tool call. The message waits in its mailbox; nothing interrupts the call.");
  mailbox.push(f.segment("tool", "from drafter", 1, { pending: true }));
  f.event("tool", 'send_message("checker", "travel total includes …")', "No sender argument: the team wrote drafter into this tool when it built it.", {
    ...call("send_message"),
    tag: "drafter",
    line: 1,
  });
  if (checker === "idle") {
    state = "waiting";
    f.event("runtime", "checker idle → waiting", "Idle teammates have no next request, so the message itself starts a run.", { tag: "team", line: 3 });
  } else {
    f.event("runtime", "checker running → mail waits", "A message never lands inside a batch. The checker reads it between requests.", { tag: "team", line: 1 });
  }

  f.phase("Delivery", checker === "idle"
    ? "The team stores the notice in the checker's Session and resumes it. The notice is the input of the new run."
    : "Before its next request the loop asks the checker's inbox, which stores the message as a notice.");
  if (checker === "idle") {
    state = "running";
    mailbox.splice(0, mailbox.length);
    f.event("loop", "wake: notice stored · resume the Session", "Its second run sees its first: the task, the refusal and now the note.", {
      ...child("running"),
      tag: "checker",
      line: 3,
    });
  } else {
    f.event("tool", "read_receipts() → 32 receipts", "The call returns. Its whole batch is recorded before anything else enters.", {
      ...call("read_receipts"),
      tag: "checker",
    });
    mailbox.splice(0, mailbox.length);
    f.event("loop", "inbox → [Team message] from drafter", "A notice of its own role, with the sender the host wrote, then acknowledged once stored.", {
      tag: "checker",
      line: 5,
    });
  }
  f.event("loop", "request → checker · the note in its history", "The checker's model reads the note as a message from drafter, not from you.", {
    tag: "checker",
  });

  f.phase("Idle", "When a run ends, the lead gets an idle notice with its answer, and team.run resumes the lead.");
  tasks.T1 = tasks.T2 = "completed";
  show();
  f.event("tool", "publish_task T1, T2 · each completes with its section", "Each task and its section change in one transaction.", {
    ...call("publish_task"),
    tag: "drafter",
  });
  lead.push(f.segment("runtime", "drafter idle", 1));
  f.event("runtime", "drafter's run ends → idle · notice to lead", "Its Session is kept for the next message. The notice carries its last answer.", {
    ...child("completed"),
    tag: "drafter",
    line: 6,
  });
  f.event("loop", "[Teammate idle] drafter: Drafted travel and meals", "The lead's next run starts with this notice, in the lead's own Session.", {
    tag: "lead",
  });
  f.event("model", "T1 and T2 are drafted; the checker has the note.", "The lead answers from what its teammates reported.", {
    tag: "lead",
    seen: true,
  });
  return { id: "teams", code: TEAMS_CODE, phases: f.phases };
}

export const film = {
  title: "A lead, a drafter and a checker",
  source: "agent/ext/team.py",
  bars: [
    { key: "board", label: "Board · tasks, claimed, then done", capacity: 3, unit: "task" },
    { key: "mailbox", label: "checker's mailbox · not yet stored", capacity: 1, unit: "message" },
    { key: "lead", label: "lead's mailbox · idle notices", capacity: 2, unit: "notice" },
  ],
  controls: [
    {
      key: "checker",
      label: "checker when mail arrives",
      options: [
        { value: "busy", label: "busy" },
        { value: "idle", label: "idle" },
      ],
    },
  ],
  defaults: { checker: "busy" },
  build: teamsFilm,
};
