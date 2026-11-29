import { call, recorder } from "./film-kit.mjs";

const COORDINATION_CODE = [
  'tools = board.tools("bo")  # worker bound here',
  "with transaction:  # publish_task",
  "    _owned(worker, id, revision)",
  "    if revision_of(name) != base_revision:",
  '        raise ValueError("artifact conflict")',
  "    write(name, base_revision + 1, content)",
  "    complete(id)  # in the same transaction",
];

function coordinationFilm({ publish = "merge" } = {}) {
  let revision = 0;
  let mail = 0;
  let lost = false;
  const tasks = {
    intro: { owner: "ada", revision: 0, status: "pending" },
    appendix: { owner: "bo", revision: 0, status: "pending" },
  };
  const report = [];
  const board = [];
  const f = recorder(() => ({
    value: `report r${revision}`,
    label: "canonical revision",
    over: lost,
    detail: mail
      ? `${mail} unacknowledged message for ada`
      : Object.entries(tasks)
          .map(([id, task]) => `${id} ${task.status}`)
          .join(" · "),
  }));
  f.bars.report = report;
  f.bars.board = board;
  for (const id of Object.keys(tasks)) board.push(f.segment("reserve", `${id} pending`, 1, { task: id }));

  // A task's part of the board bar, in the board's words: pending, running (hatched) or completed.
  const show = (id) => {
    const task = tasks[id];
    const at = board.findIndex((s) => s.task === id);
    const owner = task.status === "running" ? ` · ${task.owner}` : "";
    board[at] = f.segment("session", `${id} ${task.status}${owner} · r${task.revision}`, 1, { task: id, pending: task.status === "running" });
  };
  const claim = (worker, id) => {
    Object.assign(tasks[id], { status: "running", revision: 1 });
    show(id);
    f.event("tool", `claim_task("${id}", 0) → revision 1`, worker === "ada"
      ? 'No owner argument: board.tools("ada") bound the worker in a closure, so the model cannot claim as bo.'
      : "A second task, a second owner. The claim’s revision is what publish_task must present later.", { ...call("claim_task"), tag: worker, line: 0 });
  };
  const complete = (id) => {
    Object.assign(tasks[id], { status: "completed", revision: 2 });
    show(id);
  };

  f.phase("Claim and draft", "Identity comes from the host, not the model. Drafts with the same name live in separate directories.");
  f.event("you", 'add("intro"), add("appendix") · revision 0', 'The host adds two pending tasks. Board(..., ["ada", "bo"]) fixed the workers when it opened.', {
    tag: "host",
  });
  claim("ada", "intro");
  claim("bo", "appendix");
  f.event("you", 'artifact("report") → revision 0 · empty', "The report is empty. The host tells both workers to publish against revision 0.", {
    tag: "host",
  });
  f.event("tool", 'write_draft("report.md") → drafts/ada/report.md', "The draft lands in Ada’s own directory. Drafts are private; only publication is shared.", {
    ...call("write_draft"),
    tag: "ada",
    line: 0,
  });
  f.event("tool", 'write_draft("report.md") → drafts/bo/report.md', "The same file name, a different directory. Neither worker can overwrite the other’s draft.", {
    ...call("write_draft"),
    tag: "bo",
    line: 0,
  });

  f.phase("Ada publishes", "Publication checks the claim and the base revision, then writes the artifact and completes the task together.");
  f.event("tool", 'publish_task("intro", 1, "report", 0, …)', "Ada presents her claim’s revision 1 and the artifact revision she started from, 0.", {
    ...call("publish_task"),
    tag: "ada",
    line: 1,
  });
  f.event("session", "owner ada · r1 ✓ · report at 0 = base 0 ✓", "Both checks run inside the write transaction, so nothing can change between them and the write.", {
    tag: "board",
    line: 3,
  });
  revision = 1;
  report.push(f.segment("tool", "intro · ada", 1));
  complete("intro");
  f.event("session", "report → revision 1 · intro completed at r2", "The artifact and the task change in one transaction: both or neither.", {
    tag: "board",
    line: 6,
    seen: true,
  });

  f.phase("Bo’s stale write", publish === "unchecked"
    ? "Without the comparison the last writer wins. Revision 1 now names Bo’s text, and Ada’s completed intro is gone."
    : "Bo started from revision 0, but the report is at 1. The write is refused and nothing changes, not even his task.");
  f.event("tool", 'publish_task("appendix", 1, "report", 0, …)', "Bo’s text holds only the appendix: it was written against the empty revision 0.", {
    ...call("publish_task", { status: publish === "unchecked" ? "completed" : "error" }),
    tag: "bo",
    line: 1,
  });
  if (publish === "unchecked") {
    f.event("session", "report at 1 ≠ base 0 · not compared", "This variant writes without comparing.", {
      tag: "board",
      line: 3,
      skipped: true,
    });
    report.splice(0, report.length, f.segment("tool", "appendix · bo", 1));
    lost = true;
    f.event("session", "write report at revision 0 + 1 = 1 · intro gone", "Bo’s text replaces Ada’s. The revision does not even advance, so it hides the change.", {
      tag: "board",
      line: 5,
    });
    complete("appendix");
    f.event("session", "appendix completed at r2 · no error raised", "The board now says both tasks are done.", { tag: "board", line: 6 });
    f.event("error", 'artifact("report") → r1 · appendix only', "Ada’s completed intro is missing and nothing reported it. A lost update fails silently.", {
      tag: "lost",
      seen: true,
    });
    return { id: "coordination", code: COORDINATION_CODE, phases: f.phases };
  }
  f.event("session", "owner bo · r1 ✓ · report at 1 ≠ base 0", "Bo still owns his claim. The artifact moved on after he read it.", { tag: "board", line: 3 });
  f.event("error", "ValueError: artifact conflict", "Read the newer revision with read_artifact and merge it, it says. The transaction ends without a write.", {
    tag: "board",
    line: 4,
  });
  f.event("session", "report stays r1 · appendix still running at r1", "Neither state changed. Ada’s intro is intact and Bo keeps his claim, ready to publish again.", {
    tag: "board",
  });
  if (publish === "refuse") return { id: "coordination", code: COORDINATION_CODE, phases: f.phases };

  f.phase("Merge explicitly", "A conflict is not retried blindly. Bo merges against the current revision, and the check passes.");
  f.event("tool", 'read_artifact("report") → revision 1 · intro', "Bo reads the current text and its revision with his own tool. Merging is new work, not a retry.", {
    ...call("read_artifact"),
    tag: "bo",
  });
  f.event("tool", 'publish_task("appendix", 1, "report", 1, …)', "The same claim, revision 1, with a merged text: Ada’s intro and Bo’s appendix.", {
    ...call("publish_task"),
    tag: "bo",
    line: 1,
  });
  revision = 2;
  report.push(f.segment("tool", "appendix · bo", 1));
  complete("appendix");
  f.event("session", "report at 1 = base 1 → revision 2 · both sections", "The write and the completion commit together. No section was lost.", {
    tag: "board",
    line: 5,
    seen: true,
  });

  f.phase("Tell Ada", "Mail stays until its recipient acknowledges it. Reading alone does not consume a message.");
  mail = 1;
  f.event("tool", 'send_mail("ada", "I added the appendix to revision 1.")', "Mail 1, from bo. The sender is bound like the claim owner: the model cannot send as Ada.", {
    ...call("send_mail"),
    tag: "bo",
    line: 0,
  });
  f.event("tool", "read_mail() → mail 1 from bo · again → the same", "Reading twice returns the same message. A crash between reading and acting loses nothing.", {
    ...call("read_mail"),
    tag: "ada",
  });
  mail = 0;
  f.event("tool", "ack_mail(1) → read_mail() → nothing", "Only the recipient can acknowledge, and only then does the message leave her mailbox.", { ...call("ack_mail"), tag: "ada" });
  return { id: "coordination", code: COORDINATION_CODE, phases: f.phases };
}

export const film = {
  title: "Two Workers, One Report",
  source: "agent/ext/agents/coordination.py",
  bars: [
    { key: "report", label: 'artifact "report" in SQLite', capacity: 2, unit: "section" },
    { key: "board", label: "tasks · running, then completed", capacity: 2, unit: "task" },
  ],
  controls: [
    {
      key: "publish",
      label: "publish",
      options: [
        { value: "merge", label: "merged" },
        { value: "refuse", label: "refused" },
        { value: "unchecked", label: "lands" },
      ],
    },
  ],
  defaults: { publish: "merge" },
  build: coordinationFilm,
};
