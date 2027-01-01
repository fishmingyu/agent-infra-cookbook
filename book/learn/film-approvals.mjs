import { approval, call, recorder } from "./film-kit.mjs";

// The player draws the code once, so it is the same under every setting.
const APPROVALS_CODE = [
  "def claim(call):          # before every call",
  '    if decision == "pending": raise Paused',
  '    if decision == "rejected": return Rejected',
  "    attempts += 1",
  "def approve(call):        # needs_approval=True",
  "    if decided(batch, call): return approved",
  "    insert pending; attempts -= 1; raise Paused",
  'session.resolve(id, approved, actor="kim")',
];

// decision: what Kim does. "approved" and "rejected" resolve a1; "pending" leaves it open.
function approvalsFilm({ decision = "approved" } = {}) {
  const approvals = [];
  const attempts = [];
  let process = "Process A";
  let state = "running";
  let orders = 0;
  const f = recorder(() => ({
    value: state,
    label: process,
    detail: `${approvals.length ? approvals.map((s) => `${s.request} ${s.state}`).join(" · ") : "no requests"} · orders ${orders}`,
  }));
  f.bars.approvals = approvals;
  f.bars.attempts = attempts;
  const claim = (call) => {
    const segment = f.segment("tool", call, 1, { pending: true });
    attempts.push(segment);
    return segment;
  };
  const release = (segment) => attempts.splice(attempts.indexOf(segment), 1);
  const request = (id, order) => {
    const segment = f.segment("you", `${id} · ${order} · pending`, 1, { pending: true, request: id, order, state: "pending" });
    approvals.push(segment);
    return segment;
  };

  f.phase("Save the calls", "Both calls are saved in the run journal before either runs. Then the loop claims the first.");
  f.event("you", 'submit("job-41", "Record orders #41 and #99.")', "The app marks record_order as a tool that needs approval: needs_approval=True.", {
    seen: true,
  });
  f.event("model", "tool_calls · record_order ×2 · order-41, order-99", "Two calls in one reply. Neither runs before Kim has decided on it.");
  f.event("session", "begin · batch b1 · call_1, call_2", "The reply and both calls are saved before either can start.", {
    tag: "journal",
    size: "+2 calls",
  });
  let first = claim("call_1");
  f.event("session", "claim(call_1) · attempts 0 → 1", "The attempt is saved before anyone is asked, so a crash right here would be seen after a restart.", {
    tag: "journal",
    line: 3,
  });

  f.phase("The run pauses", "The pending decision is saved and the attempt given back, together. Process A can stop now.");
  f.event("loop", "needs_approval → session.approve(call_1)", "The app gave the run session.approve to ask with, so the question goes into the run journal.", {
    line: 4,
  });
  const a1 = request("a1", "order-41");
  release(first);
  f.event("session", "INSERT a1 pending · attempts 1 → 0", "Both changes are saved in one transaction. Waiting for Kim costs no attempt.", {
    tag: "journal",
    line: 6,
  });
  state = "Paused";
  f.event("error", 'raise Paused · "…waiting for approval"', "The run stops before the tool starts, and the app gets Paused in place of an answer.", {
    line: 6,
  });
  f.event("app", "pending_approvals → [a1 · record_order order-41]", "The app finds the waiting call here and shows it to Kim. call_2 has not been reached.", {
    ...approval("waiting"),
    seen: true,
  });
  state = "exited";
  f.event("runtime", "Process A exits", "The process is gone. The question is still in the run journal.", { tag: "process" });

  f.phase("Process B resumes too soon", "Kim has not decided yet. Process B pauses at the same call, asks nobody again and spends no attempt.");
  process = "Process B";
  state = "running";
  f.event("app", 'DurableSession("approval.sqlite") · a1 still pending', "Opening the file runs nothing. The question has outlived Process A.");
  if (decision === "pending") {
    f.event("you", "resolve(a1, …) · not called yet", "Kim has not answered. Only the app can save a decision: the model has no tool for it.", {
      ...approval("waiting"),
      tag: "review",
      line: 7,
      skipped: true,
    });
  }
  f.event("loop", "resume · recovery finishes batch b1", "No model request: the reply is saved, so the loop claims its first call again.");
  f.event("session", 'claim(call_1) · decision "pending"', "claim() finds the pending decision before it counts an attempt.", { tag: "journal", line: 1 });
  state = "Paused";
  f.event("error", "raise Paused · attempts still 0", "The run pauses at the same place. However many restarts, call_1 has spent no attempt.", {
    seen: true,
    line: 1,
  });
  if (decision === "pending") return { id: "approvals", code: APPROVALS_CODE, phases: f.phases };

  const approved = decision === "approved";
  delete a1.pending;
  a1.state = approved ? "approved" : "rejected";
  a1.label = `a1 · order-41 · ${a1.state} by kim`;
  if (!approved) a1.actor = "error";
  f.phase("Kim decides", "Only the app can save her decision: the model has no tool for it. Then the app resumes the paused run.");
  f.event("you", `resolve(a1, approved=${approved ? "True" : "False"}, actor="kim")`, "The decision is saved beside its call, with Kim’s name. A second, different one would be refused.", {
    ...approval(a1.state),
    tag: "review",
    seen: true,
    line: 7,
  });

  f.phase(
    approved ? "Run the approved call" : "The rejected call",
    approved
      ? "The decision is for this very call, its arguments included. The tool runs, and its attempt is counted only now."
      : "call_1 gets the result Rejected without an attempt, and nothing reaches the order system.",
  );
  state = "running";
  f.event("loop", "resume · recovery finishes batch b1", "No model request this time either. The run’s own permissions still apply.");
  if (approved) {
    first = claim("call_1");
    f.event("session", "claim(call_1) · approved · attempts 0 → 1", "The decision is no longer pending, so the attempt is counted now.", {
      tag: "journal",
      line: 3,
    });
    f.event("loop", 'approve(call_1) → decided "approved" → True', "The decision is found by the call and its batch, and the saved call must equal this one.", {
      line: 5,
    });
    delete first.pending;
    first.label = "call_1 · ran";
    orders = 1;
    f.event("tool", 'record_order("order-41") · committed', "The tool runs once, after the decision that names its call.", {
      ...call("record_order"),
      line: 5,
      size: "+1 order",
    });
    f.event("session", 'record(call_1, {"recorded": true})', "The result is saved before call_2 starts, so a later resume uses it again.", {
      tag: "journal",
    });
  } else {
    f.event("session", 'claim(call_1) · decision "rejected"', "claim() reads the decision before it counts an attempt.", { tag: "journal", line: 2 });
    f.event("error", 'Rejected · "the recorded approval was rejected"', "Saved as call_1’s result, which the model reads.", { line: 2 });
    f.event("tool", 'record_order("order-41") · never runs', "No attempt, so no order.", {
      ...call("record_order", { skipped: true }),
      line: 2,
    });
  }

  f.phase("A new call, a new decision", "a1 named call_1 and its arguments. order-99 is another call, so it waits for a decision of its own.");
  const second = claim("call_2");
  f.event("session", "claim(call_2) · attempts 0 → 1", "The next call in the batch is claimed like the first.", { tag: "journal", line: 3 });
  f.event("loop", "approve(call_2) → no decision for b1/call_2", `Same tool, same batch, other arguments. Kim’s ${approved ? "approval" : "rejection"} of order-41 does not reach order-99.`, {
    line: 5,
  });
  request("a2", "order-99");
  release(second);
  f.event("session", "INSERT a2 pending · attempts 1 → 0", "A second pending decision, beside its own call, and the attempt is given back again.", { tag: "journal", line: 6 });
  state = "Paused";
  f.event("error", "raise Paused · pending_approvals → [a2]", approved ? "The run pauses again. Order 41 is recorded, and order 99 waits for Kim." : "The run pauses again. Nothing is recorded, and order 99 waits for Kim.", {
    seen: true,
    line: 6,
  });
  return { id: "approvals", code: APPROVALS_CODE, phases: f.phases };
}

export const film = {
  title: "An Order Awaiting Review",
  source: "agent/ext/long_running/durable.py",
  bars: [
    { key: "approvals", label: "run journal · decisions", capacity: 2, unit: "request" },
    { key: "attempts", label: "run journal · attempts", capacity: 2, unit: "attempt" },
  ],
  controls: [
    {
      key: "decision",
      label: "Kim’s decision",
      options: [
        { value: "approved", label: "approve" },
        { value: "rejected", label: "reject" },
        { value: "pending", label: "wait" },
      ],
    },
  ],
  defaults: { decision: "approved" },
  build: approvalsFilm,
};
