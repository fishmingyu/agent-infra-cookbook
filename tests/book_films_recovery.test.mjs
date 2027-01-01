// What the durable and approvals films teach: the invariant the runtime keeps under
// every setting, and the failure the other setting shows. Labels are matched by the names they carry, never whole.
import assert from "node:assert/strict";
import test from "node:test";
import { events } from "../book/learn/films.mjs";

const run = (id, settings) => events(id, settings).events;
const committed = (segments) => segments.filter((s) => !s.pending);
const labels = (segments) => segments.map((s) => s.label);
const index = (list, predicate) => {
  const at = list.findIndex(predicate);
  assert.ok(at >= 0, "event exists");
  return at;
};

test("the durable film keeps what was committed and never assumes an unrecorded effect", () => {
  const runs = Object.fromEntries(["never", "keyed", "unkeyed"].map((replay) => [replay, run("durable", { replay })]));
  for (const [replay, film] of Object.entries(runs)) {
    // The call and the attempt are on disk before the order system sees anything.
    const effect = index(film, (e) => e.bars.orders.length > 0);
    assert.ok(labels(film[effect].bars.journal).includes("call saved"), replay);
    assert.ok(labels(film[effect].bars.journal).some((l) => l.startsWith("attempts")), replay);
    // Nothing committed to the journal is lost; the crash takes only the result that lived in memory.
    for (const [i, e] of film.entries()) {
      if (i === 0) continue;
      const now = new Set(e.bars.journal.map((s) => s.id));
      for (const s of committed(film[i - 1].bars.journal)) assert.ok(now.has(s.id), `${replay}: ${e.label} keeps ${s.label}`);
    }
    const crash = index(film, (e) => e.actor === "error" && e.label.startsWith("Process A dies"));
    assert.ok(film[crash - 1].bars.journal.some((s) => s.pending));
    assert.ok(!film[crash].bars.journal.some((s) => s.pending));
    assert.ok(film[crash + 1].skipped && film[crash + 1].label.startsWith("record("));
    // Reopening runs nothing: no order is added between the crash and the recovery decision.
    const decision = index(film, (e, i) => i > crash && e.label.startsWith("claim(call_1) · attempts 1 ·"));
    assert.ok(film.slice(crash, decision + 1).every((e) => e.bars.orders.length === 1), replay);
    // The answer comes only once the call and its result are in the Session.
    const answer = film.find((e) => e.actor === "model" && e.seen);
    assert.ok(labels(answer.bars.journal).includes("call + result"), replay);
  }

  const never = runs.never;
  assert.ok(never.some((e) => e.actor === "error" && e.label.startsWith("Interrupted")));
  assert.ok(never.some((e) => e.skipped && e.label.includes("not called again")));
  assert.equal(never.at(-1).bars.orders.length, 1);
  assert.equal(never.at(-1).counter.detail.includes("attempts 1"), true);

  for (const replay of ["keyed", "unkeyed"]) {
    assert.ok(!runs[replay].some((e) => e.label.startsWith("Interrupted")), replay);
    assert.ok(runs[replay].at(-1).counter.detail.includes("attempts 2"), replay);
  }
  assert.equal(runs.keyed.at(-1).bars.orders.length, 1);
  assert.ok(!runs.keyed.some((e) => e.counter.over));
  // A false replay_safe declaration duplicates the effect, and the answer looks the same.
  assert.equal(runs.unkeyed.at(-1).bars.orders.length, 2);
  assert.equal(runs.unkeyed.at(-1).counter.over, true);
  assert.equal(runs.unkeyed.at(-1).actor, "error");
  assert.equal(runs.unkeyed.at(-2).label, runs.keyed.at(-1).label);
});

test("the approvals film keeps the wait on disk and binds each decision to one call", () => {
  const runs = Object.fromEntries(["approved", "rejected", "pending"].map((decision) => [decision, run("approvals", { decision })]));
  for (const [decision, film] of Object.entries(runs)) {
    // Waiting holds no attempt: whenever the process is paused or gone, no attempt is counted and unspent.
    for (const e of film) {
      if (e.counter.value !== "running") assert.ok(!e.bars.attempts.some((s) => s.pending), `${decision}: ${e.label}`);
    }
    // The request survives the restart.
    const exit = index(film, (e) => e.label === "Process A exits");
    assert.deepEqual(labels(film[exit + 1].bars.approvals), labels(film[exit].bars.approvals));
    assert.ok(labels(film[exit + 1].bars.approvals)[0].startsWith("a1"));
    // The handler runs only after Kim approved, and only for call_1.
    const resolved = film.findIndex((e) => e.label.startsWith("resolve(a1, approved=True"));
    for (const [i, e] of film.entries()) {
      if (committed(e.bars.attempts).length) {
        assert.ok(resolved >= 0 && i > resolved, `${decision}: ${e.label}`);
        assert.deepEqual(labels(committed(e.bars.attempts)), ["call_1 · ran"]);
      }
    }
    assert.ok(/Paused/.test(film.at(-1).label));
    assert.equal(film.at(-1).counter.value, "Paused");
  }

  const approved = runs.approved;
  assert.equal(approved.filter((e) => e.size === "+1 order").length, 1);
  // a1 does not reach call_2: the same tool with other arguments gets its own request.
  assert.deepEqual(
    approved.at(-1).bars.approvals.map((s) => [s.label.split(" · ")[0], Boolean(s.pending)]),
    [
      ["a1", false],
      ["a2", true],
    ],
  );

  const rejected = runs.rejected;
  assert.ok(rejected.some((e) => e.actor === "error" && e.label.startsWith("Rejected")));
  assert.ok(!rejected.some((e) => e.size === "+1 order"));
  assert.equal(rejected.at(-1).bars.approvals.length, 2);

  const pending = runs.pending;
  assert.ok(pending.length < approved.length);
  assert.ok(pending.some((e) => e.skipped && e.label.startsWith("resolve(a1")));
  assert.equal(pending.at(-1).bars.attempts.length, 0);
  assert.equal(pending.at(-1).bars.approvals.length, 1);
});
