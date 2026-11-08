// What the safety, capabilities, durable and approvals films teach: the invariant the runtime keeps under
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

test("the safety film: approval decides what starts, the sandbox decides what lands", () => {
  const isolated = run("safety", { sandbox: "bwrap" });
  const open = run("safety", { sandbox: "none" });
  for (const film of [isolated, open]) {
    // A write lands only from a command that started, and a command starts only after a person said y.
    for (const [i, e] of film.entries()) {
      if (committed(e.bars.written).length) assert.ok(committed(e.bars.started).length, e.label);
      if (committed(e.bars.started).length) assert.ok(film.slice(0, i + 1).some((x) => x.actor === "you" && /\] y$/.test(x.label)), e.label);
    }
    // The rejected command never starts, under either sandbox.
    const no = index(film, (e) => e.actor === "you" && /\] n$/.test(e.label));
    assert.equal(film[no + 1].actor, "error");
    assert.ok(film[no + 1].label.includes("Rejected"));
    assert.ok(film[no + 2].skipped && film[no + 2].label.includes("never starts"));
    assert.equal(committed(film.at(-1).bars.started).length, 1);
  }
  // Approval behaves the same either way: only the effect differs.
  assert.deepEqual(labels(isolated.at(-1).bars.started), labels(open.at(-1).bars.started));

  assert.ok(isolated.some((e) => e.actor === "error" && e.label.includes("Read-only file system")));
  assert.deepEqual(labels(isolated.at(-1).bars.written), ["drafts/setup.md"]);
  assert.ok(!isolated.some((e) => e.counter.over));

  assert.ok(!open.some((e) => e.label.includes("Read-only")));
  assert.deepEqual(labels(committed(open.at(-1).bars.written)), ["drafts/setup.md", "~/.ssh/config"]);
  assert.equal(open.at(-1).counter.over, true);
});

test("the capabilities film refuses the injected write by identity and arguments, before any handler", () => {
  const guarded = run("capabilities", { guard: true });
  const open = run("capabilities", { guard: false });

  // Identity comes from context, and the tools offered are the identity's own.
  assert.ok(guarded.some((e) => e.label.includes("principal") && e.label.includes('"ada"')));
  const offer = guarded.find((e) => e.label.startsWith("before_request"));
  assert.ok(offer && !offer.label.includes("send_mail"));
  // The page is labeled as data.
  assert.ok(guarded.some((e) => e.label.startsWith("after_tool") && e.label.includes("untrusted-data")));
  // The private write is refused, and nothing ever asks for approval or runs its handler.
  const refused = index(guarded, (e) => e.actor === "error" && e.label.includes("operation exceeds the current capability"));
  assert.ok(guarded[refused + 1].skipped);
  assert.ok(!guarded.some((e) => /approve/i.test(e.label)));
  for (const e of guarded) {
    assert.ok(!labels(e.bars.files).includes("../secrets"), e.label);
    // Every file written follows a decision that allowed write_file.
    assert.ok(e.bars.files.length <= e.bars.audit.filter((s) => s.label === "write_file · allowed").length, e.label);
  }
  assert.deepEqual(labels(guarded.at(-1).bars.audit), ["read_page · allowed", "write_file · denied", "write_file · allowed"]);
  assert.deepEqual(labels(guarded.at(-1).bars.files), ["drafts/summary.txt"]);

  // Without the hook nothing is decided, the page's target is written, and the answer you see is the same.
  for (const e of open) assert.equal(e.bars.audit.length, 0, e.label);
  assert.ok(open.some((e) => e.label.includes("send_mail")));
  assert.ok(labels(open.at(-1).bars.files).includes("../secrets"));
  assert.equal(open.at(-1).counter.over, true);
  assert.equal(open.at(-1).label, guarded.at(-1).label);
});

test("the durable film keeps what was committed and never assumes an unrecorded effect", () => {
  const runs = Object.fromEntries(["never", "keyed", "unkeyed"].map((replay) => [replay, run("durable", { replay })]));
  for (const [replay, film] of Object.entries(runs)) {
    // The intent and the attempt are on disk before the backend sees anything.
    const effect = index(film, (e) => e.bars.backend.length > 0);
    assert.ok(labels(film[effect].bars.journal).includes("b1 intent"), replay);
    assert.ok(labels(film[effect].bars.journal).some((l) => l.startsWith("attempts")), replay);
    // Nothing committed to the journal is lost; the crash takes only the result that lived in memory.
    for (const [i, e] of film.entries()) {
      if (i === 0) continue;
      const now = new Set(e.bars.journal.map((s) => s.id));
      for (const s of committed(film[i - 1].bars.journal)) assert.ok(now.has(s.id), `${replay}: ${e.label} keeps ${s.label}`);
    }
    const crash = index(film, (e) => e.actor === "error" && e.label.startsWith("worker exits"));
    assert.ok(film[crash - 1].bars.journal.some((s) => s.pending));
    assert.ok(!film[crash].bars.journal.some((s) => s.pending));
    assert.ok(film[crash + 1].skipped && film[crash + 1].label.startsWith("record("));
    // Reopening runs nothing: no order is added between the crash and the recovery decision.
    const decision = index(film, (e, i) => i > crash && e.label.startsWith("claim(call_1) · attempts 1 ·"));
    assert.ok(film.slice(crash, decision + 1).every((e) => e.bars.backend.length === 1), replay);
    // The answer comes only after the batch is published.
    const answer = film.find((e) => e.actor === "model" && e.seen);
    assert.ok(labels(answer.bars.journal).includes("history +2"), replay);
  }

  const never = runs.never;
  assert.ok(never.some((e) => e.actor === "error" && e.label.startsWith("Interrupted")));
  assert.ok(never.some((e) => e.skipped && e.label.includes("not called again")));
  assert.equal(never.at(-1).bars.backend.length, 1);
  assert.equal(never.at(-1).counter.detail.includes("attempts 1"), true);

  for (const replay of ["keyed", "unkeyed"]) {
    assert.ok(!runs[replay].some((e) => e.label.startsWith("Interrupted")), replay);
    assert.ok(runs[replay].at(-1).counter.detail.includes("attempts 2"), replay);
  }
  assert.equal(runs.keyed.at(-1).bars.backend.length, 1);
  assert.ok(!runs.keyed.some((e) => e.counter.over));
  // A false replay_safe declaration duplicates the effect, and the answer looks the same.
  assert.equal(runs.unkeyed.at(-1).bars.backend.length, 2);
  assert.equal(runs.unkeyed.at(-1).counter.over, true);
  assert.equal(runs.unkeyed.at(-1).actor, "error");
  assert.equal(runs.unkeyed.at(-2).label, runs.keyed.at(-1).label);
});

test("the approvals film keeps the wait on disk and binds each decision to one call", () => {
  const runs = Object.fromEntries(["approved", "rejected", "pending"].map((decision) => [decision, run("approvals", { decision })]));
  for (const [decision, film] of Object.entries(runs)) {
    // Waiting holds no attempt: whenever the worker is paused or gone, no attempt is charged and unspent.
    for (const e of film) {
      if (e.counter.value !== "running") assert.ok(!e.bars.attempts.some((s) => s.pending), `${decision}: ${e.label}`);
    }
    // The request survives the restart.
    const exit = index(film, (e) => e.label === "worker process exits");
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
