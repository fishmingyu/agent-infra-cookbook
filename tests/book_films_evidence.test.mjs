// The collaboration and evidence films keep the contracts of agent/ext/agents/subagents.py, swarm.py, handoffs.py,
// coordination.py, team.py and evals.py.
import assert from "node:assert/strict";
import test from "node:test";
import { events } from "../book/learn/films.mjs";

const sum = (segments) => segments.reduce((total, s) => total + s.size, 0);
const labels = (segments) => segments.map((s) => s.label);

test("the subagents film never runs more children than max_running and starts the comparison after both reads", () => {
  const finish = {};
  for (const maxRunning of [1, 2, 4]) {
    const run = events("subagents", { maxRunning }).events;
    for (const e of run) {
      const inFlight = [...e.bars.one, ...e.bars.two].filter((s) => s.actor === "tool" && s.pending).length;
      assert.ok(inFlight <= maxRunning, `${maxRunning}: ${e.label} has ${inFlight} children running`);
    }
    // The comparison is the parent's own request; it starts only once neither read is in flight.
    const compare = run.findIndex((e) => e.bars.parent.some((s) => s.label === "compare"));
    assert.ok(compare > 0);
    assert.ok([...run[compare].bars.one, ...run[compare].bars.two].every((s) => !s.pending));
    assert.equal(sum(run[compare].bars.parent) - 2, Math.max(sum(run[compare].bars.one), sum(run[compare].bars.two)));
    // Each child is reported exactly once: by wait_agent or by a notice before the next request.
    for (const id of ["agent-1", "agent-2"]) {
      const reports = run.filter(
        (e) => e.label === `wait_agent → ${id} completed · reported` || e.label === `inbox → [Subagent finished] ${id}`,
      );
      assert.equal(reports.length, 1, `${maxRunning}: ${id} reported once`);
    }
    assert.equal(run.at(-1).counter.detail, `0 of ${maxRunning} running · 2 reported`);
    finish[maxRunning] = run.at(-1).counter.value;
  }
  // More slots than independent reads remove no dependency.
  assert.deepEqual(finish, { 1: "t = 7", 2: "t = 5", 4: "t = 5" });
});

test("the subagents film reports an unwaited child as a notice and refuses a spawn beyond the limit", () => {
  const two = events("subagents", { maxRunning: 2 }).events;
  const notice = two.findIndex((e) => e.label.startsWith("inbox → [Subagent finished]"));
  assert.ok(notice > 0);
  assert.equal(two[notice].label, "inbox → [Subagent finished] agent-1");
  assert.ok(two[notice + 1].label.startsWith("request #3"), "the notice is committed before the next request");
  // agent-1 stopped while the parent waited for agent-2, and was not reported then.
  const stopped = two.findIndex((e) => e.label.startsWith("completed at t=2"));
  assert.ok(stopped > 0 && stopped < notice);
  assert.equal(two[stopped].counter.detail.endsWith("0 reported"), true);
  assert.ok(!two.some((e) => e.actor === "error"));

  const one = events("subagents", { maxRunning: 1 }).events;
  const refused = one.findIndex((e) => e.actor === "error");
  assert.match(one[refused].label, /^ValueError: 1 subagents are already running/);
  assert.equal(one[refused].bars.two.length, 0, "the refused child never starts");
  // agent-2 starts only when agent-1 has stopped, at t=2.
  const second = one.find((e) => e.label === "0 running < 1 → start agent-2");
  assert.deepEqual(labels(second.bars.two), ["not started", "read requests"]);
  assert.equal(second.bars.two[0].size, 2);
  assert.ok(!one.some((e) => e.label.startsWith("inbox → [Subagent")), "wait_agent reported both children");

  const four = events("subagents", { maxRunning: 4 }).events;
  assert.deepEqual(
    four.filter((e) => e.skipped).map((e) => e.label),
    ["spawn the comparison now · it has no inputs"],
  );
});

test("the coordination film lets no stale write change the artifact or the task", () => {
  for (const publish of ["merge", "refuse"]) {
    const run = events("coordination", { publish }).events;
    // A published section never disappears.
    for (let i = 1; i < run.length; i++) {
      const now = labels(run[i].bars.report);
      for (const section of labels(run[i - 1].bars.report)) assert.ok(now.includes(section), run[i].label);
    }
    const stale = run.findIndex((e) => e.label === 'publish_task("appendix", 1, "report", 0, …)');
    const conflict = run.findIndex((e) => e.label === "ValueError: artifact conflict");
    assert.ok(stale > 0 && conflict > stale);
    // Neither the artifact nor the task moved between the attempt and the refusal.
    for (let i = stale; i <= conflict + 1; i++) {
      assert.deepEqual(run[i].bars, run[stale - 1].bars, run[i].label);
      assert.equal(run[i].counter.value, "report r1");
    }
    assert.ok(run[conflict].counter.detail.includes("appendix running"));
  }
  const merged = events("coordination", { publish: "merge" }).events;
  assert.equal(merged.at(-1).counter.value, "report r2");
  assert.deepEqual(labels(merged.at(-1).bars.report), ["intro · ada", "appendix · bo"]);
  assert.ok(merged.at(-1).bars.board.every((s) => !s.pending));
  // The merge publishes against the current revision with the same claim.
  assert.ok(merged.some((e) => e.label === 'publish_task("appendix", 1, "report", 1, …)'));
  // Mail stays readable until its recipient acknowledges it.
  const read = merged.findIndex((e) => e.label.startsWith("read_mail()"));
  const ack = merged.findIndex((e) => e.label.startsWith("ack_mail(1)"));
  assert.ok(read > 0 && ack > read);
  assert.equal(merged[read].counter.detail, "1 unacknowledged message for ada");
  assert.notEqual(merged[ack].counter.detail, merged[read].counter.detail);

  const refused = events("coordination", { publish: "refuse" }).events;
  assert.equal(refused.at(-1).counter.value, "report r1");
  assert.deepEqual(labels(refused.at(-1).bars.report), ["intro · ada"]);
  assert.ok(refused.at(-1).bars.board.find((s) => s.task === "appendix").pending, "Bo keeps his claim");
});

test("the coordination film shows the lost update a missing revision check allows", () => {
  const run = events("coordination", { publish: "unchecked" }).events;
  assert.ok(!run.some((e) => e.label.startsWith("ValueError")));
  assert.deepEqual(
    run.filter((e) => e.skipped).map((e) => e.line),
    [3],
    "the skipped event is the base_revision comparison",
  );
  const end = run.at(-1);
  assert.deepEqual(labels(end.bars.report), ["appendix · bo"]);
  assert.equal(end.counter.value, "report r1", "the revision does not even advance");
  assert.equal(end.counter.over, true);
  assert.equal(end.actor, "error");
  assert.ok(end.bars.board.every((s) => !s.pending), "the board says both tasks are done");
});

test("the eval film leaves errors out of the denominator and scores budget exhaustion", () => {
  const scoredOutcomes = (e) => labels(e.bars.scored);
  const api = events("eval", { trial3: "api" }).events;
  for (const e of api) {
    assert.ok(!scoredOutcomes(e).includes("error"), e.label);
    const errors = e.bars.recorded.filter((s) => s.label === "error").length;
    const settled = e.bars.recorded.filter((s) => !s.pending).length;
    assert.equal(e.bars.scored.length, settled - errors, e.label);
  }
  // Every trial starts from an empty session of its own.
  assert.equal(api.filter((e) => e.label.startsWith("new session · empty")).length, 3);
  // The connection error moves neither count of the pass rate, and leaves too few scored trials for k = 3.
  const error = api.findIndex((e) => e.label === 'outcome = "error" · not scored');
  assert.equal(api[error].counter.value, api[error - 1].counter.value);
  assert.equal(api[error].counter.value, "1 / 2");
  assert.deepEqual(
    api.filter((e) => e.skipped).map((e) => e.label),
    ["count the error as failed → 1 / 3 = 0.33"],
  );
  assert.deepEqual(api.filter((e) => /^pass[@^]/.test(e.label)).map((e) => e.label), [
    "pass@1 = pass_at_k(2, 1, 1) = 0.50",
    "pass@3 = pass_at_k(2, 1, 3) = -",
    "pass^3 = pass_hat_k(2, 1, 3) = -",
  ]);

  const budget = events("eval", { trial3: "budget" }).events;
  assert.ok(budget.some((e) => e.actor === "error" && e.label === "MaxTurnsExceeded(5)"));
  assert.equal(budget.at(-1).counter.value, "1 / 3");
  assert.ok(scoredOutcomes(budget.at(-1)).includes("budget"));
  assert.ok(!budget.some((e) => e.skipped));

  // By default trial 3 passes, as the example's does: its report's numbers close the film.
  const passed = events("eval", {}).events;
  assert.equal(passed.at(-1).counter.value, "2 / 3");
  assert.deepEqual(passed.filter((e) => /^pass[@^]/.test(e.label)).map((e) => e.label), [
    "pass@1 = pass_at_k(3, 2, 1) = 0.67",
    "pass@3 = pass_at_k(3, 2, 3) = 1.00",
    "pass^3 = pass_hat_k(3, 2, 3) = 0.00",
  ]);
  assert.equal(passed.at(-1).label, "passed 2  failed 1  budget_exceeded 0  error 0");
});

test("each eval trial keeps its place while the ledger reveals how it is scored", () => {
  const run = events("eval", { trial3: "api" });
  assert.ok(run.initialView.code.slice(1).every(line => !line.trim()));
  for (let n = 1; n <= 3; n++) {
    const first = run.events.find(e => e.bars.recorded.length === n);
    const checked = run.events.find(e => e.bars.recorded.length === n && !e.bars.recorded[n - 1].pending);
    const id = first.bars.recorded[n - 1].id;
    assert.equal(checked.bars.recorded[n - 1].id, id);
    assert.equal(checked.bars.scored.some(s => s.id === id), n !== 3);
    assert.equal(first.view.code.length, run.initialView.code.length);
    assert.ok(first.view.code.slice(n + 1).every(line => !line.trim()));
    assert.match(first.view.code[n], /Running\s+–$/);
    assert.match(checked.view.code[n], n === 3 ? /Conn\. error\s+No$/ : /(?:Passed|Failed)\s+Yes$/);
  }
});

test("the trajectory film keeps the failed call on the record and never passes an effect it could not observe", () => {
  const outcomes = {};
  for (const grading of ["none", "backend", "down"]) {
    const { code, events: run } = events("trajectory", { grading });
    // The answer string matches in every setting.
    assert.ok(run.some((e) => e.label === 'check_answer("Saved.") → []' && e.tag === "passed"));
    // The failed save is on Run.audit whatever the grader reads.
    assert.ok(labels(run.at(-1).bars.evidence).includes("save failed"));
    // Each request fits the budget: reported usage, the estimated input and the reserved output.
    for (const e of run.filter((e) => e.tag === "Budget")) assert.ok(sum(e.bars.budget) <= 1000, e.label);
    assert.ok(run.at(-1).bars.budget.every((s) => s.actor === "session"), "only reported usage remains");
    // Two responses of 48 tokens each, as examples/24_trajectory.py prints.
    assert.equal(sum(run.at(-1).bars.budget), 96);
    outcomes[grading] = run.at(-1).counter.value;
    if (grading === "none") {
      assert.deepEqual(
        run.filter((e) => e.skipped).map((e) => code[e.line].trim()),
        ["trial.environment = observe()", "failed += grade(trial)"],
        "observe and grade never run",
      );
      assert.ok(!labels(run.at(-1).bars.evidence).includes("files: []"));
    }
  }
  // Only answer-only grading passes; a grader that raises turns the pass into an error, never a pass.
  assert.deepEqual(outcomes, { none: "passed", backend: "failed", down: "error" });
  const down = events("trajectory", { grading: "down" }).events;
  const raised = down.findIndex((e) => e.label.startsWith("observe() → ConnectionError"));
  assert.equal(down[raised - 1].counter.value, "passed");
  assert.equal(down[raised + 1].counter.value, "error");
});

test("the swarm film fills at most max_running slots, keeps the table in item order and makes a failure one row", () => {
  const finish = {};
  for (const maxRunning of [1, 3, 6]) {
    const run = events("swarm", { maxRunning }).events;
    for (const e of run) {
      const busy = e.bars.slots.filter((s) => s.pending).length;
      assert.ok(busy <= maxRunning, `${maxRunning}: ${e.label} has ${busy} clerks running`);
      // From the first clerk on, the table keeps one place per item, in item order, whatever order they finish in.
      if (e.kind === "child" || e.bars.table.length) assert.deepEqual(labels(e.bars.table).map((label) => label.split(" · ")[0]),
        ["travel", "meals", "software", "hardware", "training", "office"]);
    }
    // Clerks start in item order, and the hardware clerk's failure is its row, not the end of the swarm.
    const started = run.filter((e) => e.kind === "child" && e.status === "running").map((e) => e.label.split(" start ")[1]);
    assert.deepEqual(started, ["travel", "meals", "software", "hardware", "training", "office"]);
    const end = run.at(-1).bars.table;
    assert.equal(end.find((s) => s.label.startsWith("hardware")).actor, "error");
    assert.equal(end.filter((s) => s.actor === "tool").length, 5);
    finish[maxRunning] = run.at(-1).counter.value;
  }
  // The table is complete when the longest lane ends: every item one after another, the first slot's two, or the
  // slowest alone. The parent answers two units later.
  assert.deepEqual(finish, { 1: "t = 20", 3: "t = 9", 6: "t = 7" });
});

test("the handoffs film changes the role at the end of the batch, counts the first transfer and keeps the history", () => {
  for (const batch of ["one", "two"]) {
    const run = events("handoffs", { batch }).events;
    // The history only grows: each request carries every message before it, after the role's section.
    const history = run.map((e) => e.bars.request.slice(2).map((s) => s.label));
    history.forEach((messages, i) => i && assert.deepEqual(messages.slice(0, history[i - 1].length), history[i - 1]));
    // A transfer is hatched until its batch is recorded; the next request is the new role's.
    const transfer = run.findIndex((e) => e.tool === "transfer_to_policy");
    assert.ok(run[transfer].bars.role[0].pending && run[transfer].bars.role[0].label === "active: triage");
    const next = run.findIndex((e, i) => i > transfer && e.label.startsWith("request #"));
    assert.match(run[next].label, /^request #2 · policy/);
    assert.equal(run[next].bars.request[1].label, "policy section, tools");
    // The next question starts with the role the session stored.
    assert.match(run.find((e) => e.label.startsWith("request #4")).label, /· policy ·/);
  }
  const refused = events("handoffs", { batch: "two" }).events.find((e) => e.tool === "transfer_to_writer");
  assert.equal(refused.status, "error");
  assert.match(refused.label, /policy took over earlier in this batch/);
});

test("the teams film delivers mail before a busy teammate's next request and lets it wake an idle one", () => {
  const busy = events("teams", { checker: "busy" }).events;
  const sent = busy.findIndex((e) => e.tool === "send_message");
  const returned = busy.findIndex((e) => e.label.startsWith('expenses("travel") →'));
  const delivered = busy.findIndex((e) => e.label.startsWith("inbox → [Team message] from drafter"));
  // The message waits in the mailbox while the call runs, and enters only between the batch and the next request.
  assert.ok(sent < returned && returned < delivered);
  for (const e of busy.slice(sent, delivered)) assert.equal(e.bars.mailbox.length, 1, e.label);
  assert.equal(busy[delivered].bars.mailbox.length, 0);
  assert.match(busy[delivered + 1].label, /^request → checker/);
  // The example's run: with max_running=1 the drafter waits for the slot, and the note wakes the idle checker once
  // the drafter's run has ended.
  const idle = events("teams", { checker: "idle" }).events;
  assert.equal(events("teams").events.length, idle.length);
  const woke = idle.findIndex((e) => e.label.startsWith("wake: notice stored") && e.tag === "checker");
  // The drafter's run ends and the checker, waiting, takes the slot at once (Team._next), before the lead hears; the
  // lead's runs take no slot, so its wake comes between, and then the checker's run starts on the note (ML8-01).
  const ended = idle.findIndex((e) => e.label.startsWith("drafter’s run ends"));
  assert.equal(idle[ended + 1].label, "checker waiting → running · the freed slot");
  assert.deepEqual([idle[ended].counter.value, idle[ended + 1].counter.value], ["checker waiting", "checker running"]);
  assert.ok(ended < woke && idle.slice(ended + 2, woke).every((e) => e.tag === "lead"));
  assert.equal(idle[woke].counter.value, "checker running");
  assert.equal(idle[woke].bars.mailbox.length, 0);
  assert.equal(idle[woke - 1].bars.mailbox.length, 1);
  const order = (run, ...starts) => starts.map((start) => run.findIndex((e) => e.label.startsWith(start)));
  // Either way a claim before T3's needs is refused, the drafter publishes before it messages, the checker's second
  // claim of T3 succeeds, and the lead hears each run that ended, with its answer.
  for (const run of [busy, idle]) {
    assert.equal(run.find((e) => e.label.startsWith('claim_task("T3")')).status, "error");
    const steps = order(run, 'claim_task("T3") refused', 'claim_task("T1")', "publish_task T1, T2", "send_message",
      'claim_task("T3") at revision 0', "publish_task T3", "[Teammate idle] checker: Totals check: 1050");
    assert.ok(steps.every((at, i) => at > (steps[i - 1] ?? -1)), JSON.stringify(steps));
    assert.match(run.at(-1).counter.detail, /^T1 completed · T2 completed · T3 completed$/);
  }
  // Each idle notice wakes the lead, which answers it before the next notice comes: the notices never pile up.
  assert.deepEqual(labels(idle.at(-1).bars.lead),
    ["checker idle", "lead waits", "drafter idle", "lead waits", "checker idle", "shutdown × 2"]);
  assert.deepEqual(labels(busy.at(-1).bars.lead), ["drafter idle", "lead waits", "checker idle", "shutdown × 2"]);
  for (const run of [busy, idle]) {
    run.forEach((e, at) => {
      if (!/’s run ends → idle/.test(e.label)) return;
      const next = run.slice(at + 1).find((later) => later.tag === "lead");
      assert.ok(/^wake: notice stored · resume the lead$|^\[Teammate idle\] /.test(next.label), next.label);
      assert.equal(next.line, 7, next.label);
    });
  }
});
