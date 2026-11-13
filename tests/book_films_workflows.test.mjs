// What the planning, program, async and sessions films teach, pinned against the runtime's contracts.
import assert from "node:assert/strict";
import test from "node:test";
import { events, films } from "../book/learn/films.mjs";

const sum = (list) => list.reduce((total, s) => total + s.size, 0);

test("the planning film releases a step only on verified prerequisites and revises only the subgraph", () => {
  const run = events("planning", { verify: "check" }).events;
  const status = (event) => Object.fromEntries(event.bars.steps.map((s) => [s.step, s.label.split(" ")[1]]));
  // The comparison runs only while both of its prerequisites are verified.
  const compares = run.filter((e) => e.tag === "compare" && !e.skipped);
  assert.equal(compares.length, 1);
  for (const event of compares) assert.deepEqual([status(event).a, status(event).b], ["verified", "verified"]);
  // A normal return from a stale source fails the independent check, and the dependent is refused.
  const failed = run.findIndex((e) => e.actor === "error" && e.tag === "verify");
  assert.equal(status(run[failed]).a, "failed");
  const refused = run.findIndex((e) => e.actor === "error" && e.label.includes("dependencies are not verified"));
  assert.ok(refused > failed);
  assert.ok(run[refused + 1].skipped && run[refused + 1].tag === "compare");
  // A revision resets a and its descendant, and keeps independent verified work.
  const revised = run.findIndex((e) => e.label.startsWith("invalidated"));
  assert.equal(status(run[revised - 1]).b, "verified");
  assert.deepEqual(status(run[revised]), { a: "eligible", b: "verified", compare: "blocked" });
  // plan.history only grows, and keeps the failed attempt after the revision.
  for (const [i, event] of run.entries()) {
    if (i) assert.deepEqual(event.bars.history.slice(0, run[i - 1].bars.history.length), run[i - 1].bars.history);
  }
  assert.deepEqual(run.at(-1).bars.history.map((s) => s.label), ["a r0 failed", "b r0 verified", "a r1 verified", "compare r1 verified"]);
  assert.equal(run.at(-1).counter.value, "3 / 3");

  // A verifier that accepts any return releases the stale source: no refusal, a wrong comparison.
  const bypass = events("planning", { verify: "always" }).events;
  assert.ok(!bypass.some((e) => e.actor === "error"));
  assert.ok(!bypass.some((e) => e.label.startsWith("revise_step")));
  const fetches = bypass.filter((e) => e.tag === "fetch" && e.label.includes('"A"'));
  assert.deepEqual(fetches.map((e) => e.label.includes("2026-08-31")), [true]);
  assert.ok(bypass.some((e) => e.tag === "compare" && !e.skipped));
  assert.ok(bypass.at(-1).bars.history.every((s) => s.label.endsWith("verified")));
  assert.notEqual(bypass.findLast((e) => e.seen).label, run.findLast((e) => e.seen).label);
});

test("the program film keeps intermediate rows out of the model's context and still guards inner calls", () => {
  const rows = (event) => event.bars.request.filter((s) => s.row).length;
  const program = events("program", { mode: "program" }).events;
  assert.equal(program.at(-1).counter.value, "2");
  assert.ok(program.every((e) => rows(e) === 0));
  assert.equal(program.at(-1).bars.local.length, 5);
  // Every inner call runs inside the one run_program call, after the whole program was checked and the guard ran.
  const inner = program.map((e, i) => [e, i]).filter(([e]) => e.tag === "members" || e.tag === "expense");
  const checked = program.findIndex((e) => e.label.startsWith("check AST"));
  const guarded = program.findIndex((e) => e.tag === "guard");
  const second = program.findIndex((e) => e.label.startsWith("request #2"));
  assert.equal(inner.length, 5);
  assert.ok(inner.every(([, i]) => i > checked && i < second));
  assert.ok(inner.filter(([e]) => e.tag === "expense").every(([, i]) => i > guarded));
  // Only {result, calls} returns.
  assert.deepEqual(program.at(-1).bars.request.map((s) => s.label), ["user", "program", "result", "answer"]);

  const calls = events("program", { mode: "calls" }).events;
  assert.equal(calls.at(-1).counter.value, "6");
  assert.equal(rows(calls.at(-1)), 4);
  assert.ok(calls.every((e) => e.bars.local.length === 0));
  // Each row is in history before the request that asks for the next one.
  for (const [i, e] of calls.entries()) {
    if (e.actor === "model" && e.label.startsWith("request #")) assert.ok(calls[i - 1].bars.request.every((s) => !s.pending));
  }
  assert.ok(sum(calls.at(-1).bars.request) > 4 * sum(program.at(-1).bars.request));
  assert.equal(calls.at(-1).label, program.at(-1).label);

  // An exhausted call budget stops the program before the call runs, with no result and no rows sent.
  const budget = events("program", { mode: "budget" }).events;
  assert.ok(budget.some((e) => e.actor === "error" && e.label.includes("max_calls 4")));
  assert.deepEqual(
    budget.filter((e) => e.skipped).map((e) => e.label),
    ['expense(member="dee") · never runs', "result = total · never assigned"],
  );
  assert.equal(budget.filter((e) => e.tag === "expense" && !e.skipped).length, 3);
  assert.ok(budget.every((e) => rows(e) === 0));
  assert.ok(!budget.at(-1).bars.request.some((s) => s.label === "result"));
  assert.ok(!budget.at(-1).label.includes("1,240"));
});

// Seconds on the shared axis where the model decodes while a tool runs.
function overlap(event) {
  const spans = (list, actor) => {
    let t = 0;
    return list.flatMap((s) => {
      t += s.size;
      return s.actor === actor ? [[t - s.size, t]] : [];
    });
  };
  let total = 0;
  for (const [a, b] of spans(event.bars.model, "model")) {
    for (const [c, d] of spans(event.bars.tools, "tool")) total += Math.max(0, Math.min(b, d) - Math.max(a, c));
  }
  return total;
}

test("the async film delivers a finished result only at the next request boundary", () => {
  const run = events("async", { tools: "async" }).events;
  const time = (event) => Number(event.counter.value.match(/[\d.]+/)[0]);
  const boundaries = run.map((e, i) => [e, i]).filter(([e]) => e.label.includes("· inbox →"));
  // A wrapped call answers with a receipt, so the first batch commits before any read has finished.
  const receipts = run.find((e) => e.label.startsWith("3 receipts"));
  assert.equal(time(receipts), 3);
  for (const [e, i] of run.map((e, i) => [e, i]).filter(([e]) => e.tag === "worker")) {
    const tool = e.label.split(" ")[0];
    const delivered = boundaries.filter(([b]) => b.label.includes(tool));
    assert.equal(delivered.length, 1, `${tool} is delivered once`);
    assert.ok(delivered[0][1] > i, `${tool} is delivered after it finished`);
  }
  // read_html finished while request #3 was decoding; that request's input never changes, so #4 delivers it.
  const third = run.findIndex((e) => e.label.startsWith("request #3"));
  const html = run.findIndex((e) => e.label.startsWith("read_html done"));
  assert.ok(html > third && !run[third].label.includes("read_html"));
  assert.ok(run.find((e) => e.label.startsWith("request #4")).label.includes("read_html"));
  // wait_tasks reports readiness counts; the report itself arrives through the inbox.
  const waited = run.findIndex((e) => e.tag === "wait");
  assert.match(run[waited].label, /"ready": 1/);
  assert.ok(run[waited + 1].label.includes("inbox → read_xls"));
  // The decoder and background tools work at the same time: 5 of the 14 seconds overlap.
  assert.equal(overlap(run.at(-1)), 5);
  // send is proposed only after all three of its inputs were delivered.
  const send = run.findIndex((e) => e.label.includes("send(pdf, contacts, style)"));
  assert.ok(boundaries.every(([, i]) => i < send));

  const plain = events("async", { tools: "plain" }).events;
  assert.ok(!plain.some((e) => e.label.includes("inbox")));
  // Without AsyncTools a batch's calls run one after another while the model waits.
  assert.equal(overlap(plain.at(-1)), 0);
  assert.equal(time(plain.find((e) => e.label.startsWith("request #2"))), 12);
  assert.equal(time(run.at(-1)), 14);
  assert.equal(time(plain.at(-1)), 24);
  assert.equal(run.at(-1).label, plain.at(-1).label);
});

test("the sessions film carries a conversation from run to run only with a session", () => {
  const requests = (run) => run.filter((e) => e.label.startsWith("request #")).map((e) => e.bars.request.length);
  const by = Object.fromEntries(["none", "stored"].map((session) => [session, events("sessions", { session }).events]));
  // Messages in the requests of the three runs, all in one process.
  assert.deepEqual(requests(by.none), [1, 1, 1]);
  assert.deepEqual(requests(by.stored), [1, 3, 5]);
  for (const [session, run] of Object.entries(by)) {
    // Only add_items() writes to disk, and it writes at once: no step saves the session.
    for (const [i, event] of run.entries())
      if (i && event.bars.disk.length !== run[i - 1].bars.disk.length) assert.ok(event.label.startsWith("add_items("), event.label);
    // The lesson says "session", saves nothing by hand and has no restart: that is the resume lesson.
    assert.ok(run.every((e) => !/sqlite|json|save|process exits|restart/i.test(`${e.label} ${e.note}`)), session);
  }
  assert.ok(by.none.every((e) => e.bars.disk.length === 0));
  assert.deepEqual(
    by.none.filter((e) => e.actor === "model").map((e) => e.label),
    ['"5"', '"Add 3 to what?"', '"Double what?"'],
  );
  assert.deepEqual(
    by.stored.filter((e) => e.actor === "model").map((e) => e.label),
    ['"5"', '"8"', '"16"'],
  );
  assert.equal(by.stored.at(-1).bars.disk.length, 6);
});
test("the resume film keeps the effect, loses what the process held, and resumes from the stored batch", () => {
  assert.deepEqual(films.resume.controls, []);
  const run = events("resume").events;
  // Stored history never holds a call without its result.
  const whole = (list) => list.every((s, i) => s.label !== "call c1" || list[i + 1]?.label === "result c1");
  for (const event of run) assert.ok(whole(event.bars.disk), event.label);
  // Only add_items() writes to disk; a message is created in the process first.
  for (const [i, event] of run.entries()) {
    if (i && event.bars.disk.length !== run[i - 1].bars.disk.length) assert.ok(event.label.startsWith("add_items("), event.label);
  }
  assert.ok(run.every((e) => !/sqlite|json/i.test(`${e.label} ${e.note}`)));
  // The file write happens before any record of it, and outlives the process.
  const kill = run.findIndex((e) => e.label.startsWith("process killed"));
  const write = run.findIndex((e) => e.actor === "tool" && !e.skipped);
  const committed = run.findIndex((e) => e.label.startsWith("add_items([call c1"));
  assert.ok(write < committed && committed < run.findIndex((e) => e.label.startsWith("request #2")));
  assert.equal(run[write].counter.value, "1 line");
  assert.deepEqual(run[committed].bars.disk.map((s) => s.label), ["user", "call c1", "result c1"]);
  // The kill takes what the process held and leaves the stored batch.
  assert.equal(run[kill].bars.memory.length, 0);
  assert.equal(run[kill].bars.disk.length, 3);
  assert.equal(run[kill].counter.value, "1 line");
  // resume() does not run the stored call again, so the line is written once.
  assert.deepEqual(
    run.filter((e) => e.skipped).map((e) => e.label),
    ['append_line("order #41") · not run again'],
  );
  assert.equal(run.filter((e) => e.actor === "tool" && !e.skipped).length, 1);
  assert.equal(run.at(-1).counter.value, "1 line");
  assert.equal(run.at(-1).bars.disk.length, 4);
});
