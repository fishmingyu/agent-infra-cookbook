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

test("the film of the shared report lets no write from an old revision change it", () => {
  const run = events("coordination", { keeper: "board" }).events;
  const held = (event) => labels(event.bars.report);
  // A line the Board has saved is in every version after it.
  run.slice(1).forEach((event, i) =>
    assert.ok(held(run[i]).every((line) => held(event).includes(line)), event.label));
  // The meals clerk names 0, the revision it read, when the report is at 1. From its call to its next read the report,
  // its revision and what each clerk read stay as they were.
  const writes = run.filter((event) => event.tool === "publish_task");
  assert.deepEqual(writes.map((event) => [event.tag, event.label.match(/base_revision=(\d)/)[1], event.status]),
    [["travel", "0", "completed"], ["meals", "0", "error"], ["meals", "1", "completed"]]);
  const refused = run.indexOf(writes[1]);
  const again = run.findIndex((event, i) => i > refused && event.tool === "read_artifact");
  assert.ok(run[again - 1].label.startsWith("artifact conflict"));
  for (const event of run.slice(refused, again)) {
    assert.deepEqual(event.bars, run[refused - 1].bars, event.label);
    assert.equal(event.counter.value, "revision 1", event.label);
  }
  // Each accepted write is one revision more, and the last holds both lines.
  const saved = run.filter((event) => event.label.startsWith("saved as"));
  assert.deepEqual(saved.map((event) => event.counter.value), ["revision 1", "revision 2"]);
  assert.deepEqual(held(run.at(-1)), ["the travel line", "the meals line"]);
  assert.ok(!run.some((event) => event.counter.over));
});

test("the film of the shared report shows a plain file lose a line and say nothing", () => {
  const { code, events: run } = events("coordination", { keeper: "file" });
  const writes = run.filter((event) => event.tool === "write_report");
  assert.deepEqual(writes.map((event) => [event.tag, event.status]), [["travel", "completed"], ["meals", "completed"]]);
  assert.ok(writes.every((event) => event.label.includes("saved")));
  // Nothing in this run has a revision, so the step it lacks is the Board's comparison. The first line written is lost.
  assert.ok(!run.some((event) => /revision|conflict/.test(`${event.label} ${event.counter.value}`)));
  assert.deepEqual(run.filter((event) => event.skipped).map((event) => code[event.line].trim()),
    ['if revision_of("report") != base_revision:']);
  assert.deepEqual(writes.map((event) => labels(event.bars.report)), [["the travel line"], ["the meals line"]]);
  assert.deepEqual([run.at(-1).actor, run.at(-1).counter.over], ["error", true]);
});

test("the eval film starts every trial clean and grades it once its run is over", () => {
  const run = events("eval", {}).events;
  const starts = run.flatMap((e, at) => e.tag === "prepare" ? [at] : []);
  assert.equal(starts.length, 3);
  const results = [];
  starts.forEach((at, n) => {
    const trial = run.slice(at, starts[n + 1] ?? run.findIndex((e) => e.tag === "printed"));
    // The folder is empty and the Session holds no message, whatever the trial before left; then it holds the task.
    assert.deepEqual([labels(trial[0].bars.session), trial[0].counter.detail], [[], "reports/: empty"]);
    assert.deepEqual(labels(trial[1].bars.session), ["task"]);
    // The answer ends the run. Then the evaluation reads the folder, and the grader says whether the trial passed.
    const [answer, look, grade] = trial.slice(-3);
    assert.equal(answer.bars.session.at(-1).label, "answer");
    assert.deepEqual([look.tag, grade.tag], ["observe", "grader"]);
    const saved = trial.some((e) => e.label.startsWith("write_file → saved "));
    assert.equal(look.label, saved ? "observe → reports/july.md" : "observe → nothing");
    results.push(saved ? "passed" : "failed");
    assert.deepEqual(labels(look.bars.graded), results.slice(0, -1), "no result before the grader");
    assert.deepEqual(labels(grade.bars.graded), results);
  });
  assert.deepEqual(results, ["passed", "failed", "passed"]);
});

test("the trajectory film passes a trial only when its folder holds the report, and names what stopped it", () => {
  const outcomes = {}, causes = {};
  for (const trial of ["1", "2", "3", "5", "6"]) {
    const { code, events: run } = events("trajectory", { trial });
    const last = run.at(-1), observed = run.find((e) => e.label.startsWith("observe() → "));
    const graded = run.find((e) => e.label.startsWith("grade(record) → "));
    outcomes[trial] = last.counter.value;
    causes[trial] = last.label.replace("failure_cause(record) → ", "");
    // The answer is the same whether the report was saved or not, so it settles nothing.
    const answer = run.find((e) => e.label.startsWith("content · "));
    assert.equal(answer?.label, trial === "6" ? undefined : 'content · "Saved."', trial);
    // The grader comes after the folder is on the record, and passes the trial only if the report is in it.
    assert.ok(run.indexOf(observed) < run.indexOf(graded));
    assert.equal(graded.counter.value === "passed", observed.label.includes("reports/july.md"), trial);
    assert.equal(graded.label.endsWith("→ []"), graded.counter.value === "passed", trial);
    // The record keeps every entry once it holds it, a failed call as an error among them.
    for (const [at, e] of run.entries()) {
      const before = run[at - 1]?.bars.record ?? [];
      assert.deepEqual(e.bars.record.slice(0, before.length).map((entry) => entry.id), before.map((entry) => entry.id));
    }
    assert.equal(labels(last.bars.record).includes("error"), trial === "3");
    assert.ok(last.bars.record.every((entry) => !entry.pending));
    // The line it stops on is the one that reads the record, and only there is the cause named.
    assert.match(code[last.line], /^failure_cause\(record\)/);
    assert.ok(run.slice(0, -1).every((e) => !/^cause|nothing stopped/.test(e.counter.detail)), trial);
  }
  assert.deepEqual(outcomes, { 1: "passed", 2: "failed", 3: "failed", 5: "failed", 6: "out of turns" });
  assert.deepEqual(causes,
    { 1: "None", 2: '"no action"', 3: '"tool error: OSError"', 5: '"wrong result"', 6: '"out of turns"' });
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

test("the handoffs film changes the agent once its batch is saved, counts the first transfer, keeps history", () => {
  for (const batch of ["one", "two"]) {
    const run = events("handoffs", { batch }).events;
    // The history only grows: each request carries every message before it, after the agent's instructions and tools.
    const history = run.map((e) => e.bars.request.slice(2).map((s) => s.label));
    history.forEach((messages, i) => i && assert.deepEqual(messages.slice(0, history[i - 1].length), history[i - 1]));
    // A transfer is hatched until its batch is recorded; the next request is the new agent's.
    const transfer = run.findIndex((e) => e.tool === "transfer_to_policy");
    assert.ok(run[transfer].bars.turn[0].pending && run[transfer].bars.turn[0].label === "active: triage");
    const next = run.findIndex((e, i) => i > transfer && e.label.startsWith("request #"));
    assert.match(run[next].label, /^request #2 · policy/);
    assert.equal(run[next].bars.request[1].label, "policy’s instructions, tools");
    // The next question starts with the agent the session stored.
    assert.match(run.find((e) => e.label.startsWith("request #4")).label, /· policy ·/);
  }
  const refused = events("handoffs", { batch: "two" }).events.find((e) => e.tool === "transfer_to_writer");
  assert.equal(refused.status, "error");
  assert.match(refused.label, /policy took over earlier in this batch/);
});

test("the teams film brings a busy teammate its message before its next request, and wakes an idle one with it", () => {
  const busy = events("teams", { checker: "busy" }).events;
  const sent = busy.findIndex((e) => e.tool === "send_message");
  const returned = busy.findIndex((e) => e.label.startsWith('read_artifact("travel") →'));
  const delivered = busy.findIndex((e) => e.label.startsWith("inbox → the message from the drafter"));
  // The message waits in the mailbox while the call runs, and joins the Session after the call and its result.
  assert.ok(0 <= sent && sent < returned && returned < delivered);
  for (const e of busy.slice(sent, delivered)) assert.equal(e.bars.mailbox.length, 1, e.label);
  assert.equal(busy[delivered].bars.mailbox.length, 0);
  assert.equal(busy[delivered + 1].tag, "checker");
  // Busy, the checker works in one run from first to last; idle, as in the example, its first run ends at the refusal
  // and the message starts the second. Between the drafter's end and that second run only the lead acts.
  const ends = (run, who) => run.flatMap((e, at) => (e.label.startsWith(`${who}’s run ends → idle`) ? [at] : []));
  const idle = events("teams", { checker: "idle" }).events;
  assert.equal(events("teams").events.length, idle.length);
  assert.deepEqual([ends(busy, "checker").length, ends(idle, "checker").length], [1, 2]);
  const woke = idle.findIndex((e) => e.label.startsWith("the message wakes the checker") && e.tag === "checker");
  const [ended] = ends(idle, "drafter");
  assert.ok(ended < woke && idle.slice(ended + 1, woke).every((e) => e.tag === "lead"));
  assert.deepEqual([idle[woke - 1], idle[woke]].map((e) => e.bars.mailbox.length), [1, 0]);
  assert.ok(!busy.some((e) => e.label.startsWith("the message wakes")));
  const order = (run, ...starts) => starts.map((start) => run.findIndex((e) => e.label.startsWith(start)));
  // Either way a claim before T3's needs is refused, the drafter takes one task after the other and completes both
  // before it tells the checker, and the checker's second claim of T3 stands.
  for (const run of [busy, idle]) {
    assert.equal(run.find((e) => e.label.startsWith('claim_task("T3")')).status, "error");
    const steps = order(run, 'claim_task("T3") refused', 'claim_task("T1")', "publish_task T1", 'claim_task("T2")',
      "publish_task T2", "send_message", "publish_task T3", "shutdown_teammate × 2");
    assert.ok(steps.every((at, i) => at > (steps[i - 1] ?? -1)), JSON.stringify(steps));
    assert.ok(run.findIndex((e) => e.label === 'claim_task("T3")') > steps[5]);
    assert.deepEqual([run.at(-1).counter.value, run.at(-1).counter.detail],
      ["3 of 3", "T1 completed · T2 completed · T3 completed"]);
  }
  // Each notice starts the lead's next run, which acts before the next notice comes: the notices never pile up.
  assert.deepEqual(labels(idle.at(-1).bars.lead),
    ["checker idle", "lead waits", "drafter idle", "lead waits", "checker idle", "shutdown × 2"]);
  assert.deepEqual(labels(busy.at(-1).bars.lead), ["drafter idle", "lead waits", "checker idle", "shutdown × 2"]);
  for (const run of [busy, idle]) for (const who of ["checker", "drafter"]) for (const at of ends(run, who)) {
    assert.equal(run[at].line, 7, run[at].label);
    assert.equal(run[at + 1].tag, "lead", run[at].label);
  }
});
