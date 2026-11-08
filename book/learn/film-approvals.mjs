import { recorder } from "./film-kit.mjs";

// The player draws the code once, so it is the same under every setting.
const APPROVALS_CODE = [
  "def claim(call):          # before guards",
  '    if decision == "pending": raise Paused',
  '    if decision == "rejected": return Rejected',
  "    attempts += 1",
  "def approve(call):        # needs_approval=True",
  "    if decided(batch, call): return approved",
  "    insert pending; attempts -= 1; raise Paused",
  'session.resolve(id, approved, actor="kim")',
];

// decision: what the reviewer does the next day. "approved" and "rejected" resolve a1; "pending" leaves it open.
function approvalsFilm({ decision = "approved" } = {}) {
  const approvals = [];
  const attempts = [];
  let worker = "running";
  let orders = 0;
  const f = recorder(() => ({
    value: worker,
    label: "worker",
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

  f.phase("Record the intent", "Both calls are journaled before either runs. claim() counts an attempt before guards and approval see a call.");
  f.event("you", 'submit("job-7", "Record orders #41 and #99.")', "The input is admitted once under job-7. record_order is marked needs_approval=True.", {
    seen: true,
  });
  f.event("model", "tool_calls · record_order ×2 · order-41, order-99", "Two calls in one response. The model proposes them; nothing runs without a decision.");
  f.event("session", "begin · batch b1 · call_1, call_2", "The assistant message and both calls are stored before either can start.", {
    tag: "journal",
    size: "+3 rows",
  });
  let first = claim("call_1");
  f.event("session", "claim(call_1) · attempts 0 → 1", "The attempt is counted before guards and approval, so a death right here is visible after a restart.", {
    tag: "journal",
    line: 3,
  });

  f.phase("Pause on disk", "One transaction stores the request and gives the attempt back. The worker can exit: nothing it needs lives in memory.");
  f.event("loop", "needs_approval → session.approve(call_1)", "The approval callback is the session itself, so the question goes to SQLite instead of a terminal prompt.", {
    line: 4,
  });
  const a1 = request("a1", "order-41");
  release(first);
  f.event("session", "INSERT a1 pending · attempts 1 → 0", "The request and the released attempt commit in one transaction. Waiting spends none of max_attempts=3.", {
    tag: "journal",
    line: 6,
  });
  worker = "Paused";
  f.event("error", 'raise Paused · "…waiting for approval"', "Paused stops the run before the handler. Batch b1 stays unpublished, and call_2 has not been reached.", {
    line: 6,
  });
  f.event("runtime", "pending_approvals → [a1 · record_order order-41]", "The host shows Kim what can be decided. Only call_1 has a request: the run stopped there.", {
    tag: "host",
    seen: true,
  });
  worker = "no process";
  f.event("runtime", "worker process exits", "The process is gone. The pending request is a row in work.sqlite, not a frame on a stack.", { tag: "worker" });

  f.phase(
    "The next day",
    decision === "pending"
      ? "A new process finds the same request. No one has decided yet, and the model has no tool to decide for them."
      : "A new process finds the same request. Only the trusted host resolves it; the model has no tool for that.",
  );
  worker = "running";
  f.event("runtime", 'DurableSession("work.sqlite") · a1 still pending', "Opening reads state and runs nothing. The decision survived the restart, and no attempt was spent.");
  if (decision === "pending") {
    f.event("you", "resolve(a1, …) · not called yet", "Kim has not answered. Nothing else can resolve a1: it is not an agent tool.", {
      tag: "review",
      line: 7,
      skipped: true,
    });
    f.phase("Resume while waiting", "A reopened process pauses again before charging an attempt. Restarting while waiting cannot use up max_attempts.");
    f.event("loop", "resume · recovery finishes batch b1", "No model request: the stored response is reused, and its first call is claimed again.");
    f.event("session", 'claim(call_1) · decision "pending"', "claim() finds the open request before it counts an attempt.", { tag: "journal", line: 1 });
    worker = "Paused";
    f.event("error", "raise Paused · attempts still 0", "The run stops at the same place. However many restarts, call_1 has spent no attempt.", {
      seen: true,
      line: 1,
    });
    return { id: "approvals", code: APPROVALS_CODE, phases: f.phases };
  }

  const approved = decision === "approved";
  delete a1.pending;
  a1.state = approved ? "approved" : "rejected";
  a1.label = `a1 · order-41 · ${a1.state} by kim`;
  if (!approved) a1.actor = "error";
  f.event("you", `resolve(a1, approved=${approved ? "True" : "False"}, actor="kim")`, "A host call, not an agent tool. Kim's identity is kept, and a conflicting second decision would raise.", {
    tag: "review",
    seen: true,
    line: 7,
  });

  f.phase(
    approved ? "Run the approved call" : "Enforce the rejection",
    approved
      ? "The attempt is charged only now. The stored decision matches batch b1, call_1 and its arguments, so the handler runs once."
      : "The journal enforces the rejection: call_1 gets Rejected without an attempt, and nothing reaches the backend.",
  );
  f.event("loop", "resume · recovery finishes batch b1", "No model request: the stored response is reused. Current guards and approval still apply to its calls.");
  if (approved) {
    first = claim("call_1");
    f.event("session", "claim(call_1) · approved · attempts 0 → 1", "The decision is no longer pending, so the attempt is charged now, just before the call is checked.", {
      tag: "journal",
      line: 3,
    });
    f.event("loop", 'approve(call_1) → decided "approved" → True', "Found by batch b1 and call_1, and the stored call must equal this one. Never matched by tool name.", {
      line: 5,
    });
    delete first.pending;
    first.label = "call_1 · ran";
    orders = 1;
    f.event("tool", 'record_order("order-41") · committed', "The handler runs once, after the decision that names it.", { tag: "backend", line: 5, size: "+1 order" });
    f.event("session", 'record(call_1, {"recorded": true})', "The result is saved before call_2 starts, so a later resume reuses it instead of running it again.", {
      tag: "journal",
    });
  } else {
    f.event("session", 'claim(call_1) · decision "rejected"', "claim() reads the decision before it charges an attempt.", { tag: "journal", line: 2 });
    f.event("error", 'Rejected · "the recorded approval was rejected"', "Recorded as call_1's result. The handler never runs, whatever an approver would say now.", { line: 2 });
    f.event("tool", 'record_order("order-41") · never runs', "No attempt, no effect. The rejection lives in the journal, not in the worker.", {
      line: 2,
      skipped: true,
    });
  }

  f.phase("A new call, a new decision", "a1 named call_1 and its arguments. order-99 is another call, so it waits for a decision of its own.");
  const second = claim("call_2");
  f.event("session", "claim(call_2) · attempts 0 → 1", "The next call in the batch is claimed like the first.", { tag: "journal", line: 3 });
  f.event("loop", "approve(call_2) → no decision for b1/call_2", `Same tool, same batch, other arguments. Kim's ${approved ? "approval" : "rejection"} of order-41 does not reach order-99.`, {
    line: 5,
  });
  request("a2", "order-99");
  release(second);
  f.event("session", "INSERT a2 pending · attempts 1 → 0", "A second request, in its own row, and the attempt is given back again.", { tag: "journal", line: 6 });
  worker = "Paused";
  f.event("error", "raise Paused · pending_approvals → [a2]", approved ? "The run pauses again. order-41 ran once; order-99 waits for Kim." : "The run pauses again. Nothing was recorded; order-99 waits for Kim.", {
    seen: true,
    line: 6,
  });
  return { id: "approvals", code: APPROVALS_CODE, phases: f.phases };
}

export const film = {
  title: "The reviewer answers tomorrow",
  subtitle: "Two protected calls, one restart, one decision per exact call",
  source: "agent/ext/durable.py",
  bars: [
    { key: "approvals", label: "durable_approvals · in work.sqlite", capacity: 2, unit: "request" },
    { key: "attempts", label: "Attempts charged · durable_calls", capacity: 2, unit: "attempt" },
  ],
  controls: [
    {
      key: "decision",
      label: "resolve(a1)",
      options: [
        { value: "approved", label: "approve" },
        { value: "rejected", label: "reject" },
        { value: "pending", label: "wait" },
      ],
    },
  ],
  defaults: { decision: "approved" },
  intro: "Press play to watch the decision outlive the worker, or step with the arrow keys. Click any event to inspect it.",
  build: approvalsFilm,
};
