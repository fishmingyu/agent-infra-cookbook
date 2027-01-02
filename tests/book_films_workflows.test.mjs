// What the planning, program and async films teach, pinned against the runtime's contracts.
import assert from "node:assert/strict";
import test from "node:test";
import { events, films } from "../book/learn/films.mjs";

const sum = (list) => list.reduce((total, s) => total + s.size, 0);

test("the planning film runs a step once the steps it needs are verified, and resets what needs a changed one", () => {
  const run = events("planning", { verify: "check" }).events;
  const status = (event) => Object.fromEntries(event.bars.steps.map((s) => [s.step, s.label.split(" ")[1]]));
  // The comparison runs only while both of the steps it needs are verified.
  const compares = run.filter((e) => e.tag === "compare" && !e.skipped);
  assert.equal(compares.length, 1);
  for (const event of compares) assert.deepEqual([status(event).a, status(event).b], ["verified", "verified"]);
  // An export that stops early raises no error, yet fails the app's check, and the step that needs it is refused.
  const failed = run.findIndex((e) => e.actor === "error" && e.tag === "verify");
  assert.equal(status(run[failed]).a, "failed");
  const refused = run.findIndex((e) => e.actor === "error" && e.label.includes("dependencies are not verified"));
  assert.ok(refused > failed);
  assert.ok(run[refused + 1].skipped && run[refused + 1].tag === "compare");
  // Changing a resets it and the step that needs it, and keeps b, which does not.
  const changed = run.findIndex((e) => e.label.startsWith("invalidated"));
  assert.equal(status(run[changed - 1]).b, "verified");
  assert.deepEqual(status(run[changed]), { a: "eligible", b: "verified", compare: "blocked" });
  // plan.history only grows, and keeps the failed attempt after the change.
  for (const [i, event] of run.entries()) {
    if (i) assert.deepEqual(event.bars.history.slice(0, run[i - 1].bars.history.length), run[i - 1].bars.history);
  }
  assert.deepEqual(run.at(-1).bars.history.map((s) => s.label),
    ["a failed", "b verified", "a verified", "compare verified"]);
  assert.equal(run.at(-1).counter.value, "3 / 3");

  // A check that accepts anything lets the short export through: no refusal, a wrong comparison.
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
  assert.equal(program.at(-1).bars.local.length, 4);
  // Every inner call runs inside the one run_program call, after the whole program was checked and the guard ran.
  const inner = program.map((e, i) => [e, i]).filter(([e]) => e.tag === "members" || e.tag === "expense");
  const checked = program.findIndex((e) => e.label.startsWith("check AST"));
  const guarded = program.findIndex((e) => e.tag === "guard");
  const second = program.findIndex((e) => e.label.startsWith("request #2"));
  assert.equal(inner.length, 4);
  assert.ok(inner.every(([, i]) => i > checked && i < second));
  assert.ok(inner.filter(([e]) => e.tag === "expense").every(([, i]) => i > guarded));
  // Only {result, calls} returns.
  assert.deepEqual(program.at(-1).bars.request.map((s) => s.label), ["user", "program", "result", "answer"]);

  const calls = events("program", { mode: "calls" }).events;
  assert.equal(calls.at(-1).counter.value, "5");
  assert.equal(rows(calls.at(-1)), 3);
  assert.ok(calls.every((e) => e.bars.local.length === 0));
  // Each row is in history before the request that asks for the next one.
  for (const [i, e] of calls.entries()) {
    if (e.actor === "model" && e.label.startsWith("request #")) assert.ok(calls[i - 1].bars.request.every((s) => !s.pending));
  }
  assert.ok(sum(calls.at(-1).bars.request) > 3 * sum(program.at(-1).bars.request));
  assert.equal(calls.at(-1).label, program.at(-1).label);

  // An exhausted call budget stops the program before the call runs, with no result and no rows sent.
  const budget = events("program", { mode: "budget" }).events;
  assert.ok(budget.some((e) => e.actor === "error" && e.label.includes("max_calls 3")));
  assert.deepEqual(
    budget.filter((e) => e.skipped).map((e) => e.label),
    ['expense(member="cy") · never runs', "result = total · never assigned"],
  );
  assert.equal(budget.filter((e) => e.tag === "expense" && !e.skipped).length, 2);
  assert.ok(budget.every((e) => rows(e) === 0));
  assert.ok(!budget.at(-1).bars.request.some((s) => s.label === "result"));
  assert.ok(!budget.at(-1).label.includes("1,005"));
});

// When each read of the async film runs, [start, end) in seconds, from its bar: what it waited, then what it ran.
const ranAt = (event) => Object.fromEntries(Object.entries(event.bars).map(([tool, parts]) => {
  const size = (actor) => parts.filter((part) => part.actor === actor).reduce((sum, part) => sum + part.size, 0);
  return [tool, [size("reserve"), size("reserve") + size("tool")]];
}));

test("the async film delivers a finished result only at the next request boundary", () => {
  const run = events("async", { tools: "async" }).events;
  const time = (event) => Number(event.counter.value.match(/^(\d+) s$/)[1]);
  const at = (rows, label) => rows.findIndex((event) => event.label.startsWith(label));
  // A background call answers with a task id, so the first batch and the next request are out before any read is done.
  const ids = at(run, "3 task ids");
  assert.deepEqual([run[ids].status, time(run[ids]), run[ids + 1].label], ["running", 0, "request #2 · inbox → nothing"]);
  // Each finished read is a row of its own, in the order the reads end. The wait ends with it and reports counts only;
  // the result arrives once, in the inbox of the request that goes out next, at the same second.
  const finished = run.map((e, i) => [e, i]).filter(([e]) => / done · /.test(e.label));
  assert.deepEqual(finished.map(([e]) => [e.label.split(" ")[0], time(e)]),
    [["read_card", 10], ["read_cash", 20], ["read_bank", 30]]);
  for (const [n, [e, i]] of finished.entries()) {
    const tool = e.label.split(" ")[0];
    assert.equal(e.status, "completed");
    assert.equal(run[i + 1].label, `wait_tasks → {"ready": 1, "pending": ${finished.length - 1 - n}}`);
    assert.equal(run[i + 2].label, `request #${n + 3} · inbox → ${tool}`);
    assert.equal(time(run[i + 2]), time(e), tool);
    assert.equal(run.filter((row) => row.label.endsWith(`inbox → ${tool}`)).length, 1, `${tool} is delivered once`);
  }
  // No row carries a chip of its own: a call's status says whether it runs in the background.
  assert.ok(run.every((e) => !e.tag));
  // The three reads run side by side from the start, so Ada waits as long as the longest of them.
  assert.deepEqual(ranAt(run.at(-1)), { read_bank: [0, 30], read_cash: [0, 20], read_card: [0, 10] });
  assert.equal(time(run.at(-1)), 30);

  const plain = events("async", { tools: "plain" }).events;
  assert.ok(!plain.some((e) => e.label.includes("inbox")));
  // Without AsyncTools a batch's calls run one after another while the model waits: each read starts as the one before
  // it ends, and the second request goes out after all three times added up.
  assert.deepEqual(ranAt(plain.at(-1)), { read_bank: [0, 30], read_cash: [30, 50], read_card: [50, 60] });
  assert.equal(time(plain[at(plain, "request #2")]), 60);
  assert.equal(time(plain.at(-1)), 60);
  assert.equal(run.at(-1).label, plain.at(-1).label);
});
