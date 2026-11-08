// The memory, retrieval, skills and MCP films keep the contracts of agent/ext/memory.py, retrieval.py, skills.py
// and agent/mcp/: what reaches a request, what a store keeps, and what a setting breaks.
import assert from "node:assert/strict";
import test from "node:test";
import { events } from "../book/learn/films.mjs";

const ids = (segments) => segments.map((s) => s.id);
const sum = (segments) => segments.reduce((total, s) => total + s.size, 0);
const inPhases = (run, from) => run.events.filter((e) => e.phase >= from);

test("the memory film carries a fact to the same person's next conversation and to no one else", () => {
  const run = events("memory", { scope: "user" });
  // Phases: Ada saves, Ada's new conversation, then Bo's conversation in two phases.
  assert.equal(run.phases.length, 4);
  const fresh = run.events.filter((e) => e.phase === 1);
  assert.equal(fresh[0].bars.request.filter((s) => s.owner).length, 0, "a new conversation starts with no listed fact");
  assert.equal(fresh[0].bars.request.length, 2, "and with none of conversation 1's messages");
  assert.ok(fresh.at(-1).bars.request.some((s) => s.owner === "ada"), "the hook lists Ada's fact again");
  // Bo's requests never carry Ada's fact; the one listing it is struck out.
  for (const event of inPhases(run, 2)) assert.ok(event.bars.request.every((s) => !s.owner || s.owner === "bo"), event.label);
  assert.ok(run.events.some((e) => e.phase === 2 && e.skipped && e.line === 5));
  assert.ok(run.events.every((e) => !e.counter.over));
  const store = run.events.at(-1).bars.store;
  assert.deepEqual(store.map((s) => [s.scope, s.fact]), [["ada", 1], ["bo", 2]], "one counter: Bo's fact gets id 2");
});

test("the memory film saves only after approval and never rewrites a saved fact", () => {
  for (const scope of ["user", "none"]) {
    const run = events("memory", { scope }).events;
    let approved = false;
    for (const [i, event] of run.entries()) {
      if (event.tag === "approve") approved = true;
      const before = i ? run[i - 1].bars.store : [];
      if (event.bars.store.length > before.length) {
        assert.ok(approved, `${scope}: ${event.label} saves only after an approval`);
        approved = false;
      }
      assert.deepEqual(ids(event.bars.store).slice(0, before.length), ids(before), `${scope}: memory.json only grows`);
    }
  }
});

test("the memory film without a scope leaks Ada's preference into Bo's requests", () => {
  const run = events("memory", { scope: "none" });
  const bo = inPhases(run, 2);
  assert.ok(bo.some((e) => e.bars.request.some((s) => s.owner === "ada")), "Bo's request lists Ada's fact");
  assert.ok(!run.events.some((e) => e.skipped), "nothing keeps it out");
  assert.equal(run.events.at(-1).counter.over, true);
  assert.deepEqual(new Set(run.events.at(-1).bars.store.map((s) => s.scope)), new Set(["default"]));
  assert.ok(!run.events.some((e) => e.actor === "error"), "a shared scope fails silently");
});

test("the retrieval film searches only the current revision of each key in the trusted scope", () => {
  for (const state of ["live", "expired", "forgotten"]) {
    const run = events("retrieval", { state }).events;
    // The archive is append-only: every event keeps every earlier row, in order.
    for (const [i, event] of run.entries()) {
      const before = i ? run[i - 1].bars.archive : [];
      assert.deepEqual(ids(event.bars.archive).slice(0, before.length), ids(before), `${state}: ${event.label}`);
    }
    const archive = run.at(-1).bars.archive;
    const latest = new Map(archive.filter((r) => r.scope === "ada").map((r) => [r.key, r.id]));
    const step = run.findIndex((e) => e.line === 4 && !e.skipped);
    assert.ok(step > 0, `${state}: a latest-revision step`);
    assert.ok(run[step - 1].bars.pool.every((r) => r.scope === "ada"), `${state}: the scope comes first`);
    for (const event of run.slice(step)) {
      for (const row of event.bars.pool) {
        assert.equal(row.scope, "ada", `${state}: ${event.label}`);
        assert.equal(row.id, latest.get(row.key), `${state}: ${event.label} keeps only the latest revision`);
      }
    }
    // A superseded revision is shown as never taking part.
    assert.ok(run.some((e) => e.skipped && e.line === 4), state);
    // Every write after the archive was set up needs an approval first.
    for (const [i, event] of run.entries()) {
      if (event.phase > 0 && event.size === "+1 row") assert.ok(run.slice(0, i).some((e) => e.tag === "approve"), event.label);
    }
  }
});

test("the retrieval film finds the live revision and revives nothing once it expires or is forgotten", () => {
  const live = events("retrieval", { state: "live" }).events;
  const found = live.at(-1).bars.pool;
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].key, found[0].revision, found[0].source], ["language", 2, "profile-v2"]);
  assert.ok(found[0].score > 0);
  for (const state of ["expired", "forgotten"]) {
    const run = events("retrieval", { state }).events;
    assert.equal(run.at(-1).bars.pool.length, 0, `${state}: nothing is retrieved, and r1 does not stand in`);
  }
  const expired = events("retrieval", { state: "expired" }).events;
  assert.equal(expired.at(-1).counter.value, "now = 30");
  const forgotten = events("retrieval", { state: "forgotten" }).events.at(-1).bars.archive;
  assert.equal(forgotten.length, 5);
  assert.equal(forgotten.at(-1).deleted, true, "a forget appends a tombstone");
});

test("the skills film offers a candidate only after a receipt, and never one the policy removed", () => {
  const run = events("skills", { hook: true }).events;
  const requests = run.filter((e) => e.actor === "loop" || e.actor === "model");
  for (const event of requests) assert.ok(sum(event.bars.offered) <= 101, `${event.label}: calendar_delete is never offered`);
  const first = run.find((e) => e.actor === "loop");
  assert.equal(sum(first.bars.offered), 2, "the first request offers the two controls");
  const receipt = run.findIndex((e) => e.tag === "catalog" && e.actor === "tool");
  const offeredAt = run.findIndex((e) => e.bars.offered.some((s) => s.tool === "calendar_search"));
  assert.ok(receipt > 0 && offeredAt > receipt, "calendar_search follows a find_tools receipt");
  assert.ok(run.slice(0, receipt).every((e) => !e.bars.offered.some((s) => s.tool === "calendar_search")));
  assert.equal(run.filter((e) => e.skipped).length, 1, "calendar_delete is struck out of the request");
  // Skill metadata costs a line before the first request; the body arrives only as read_skill's result.
  assert.ok(first.bars.skill.length === 1 && !first.bars.skill[0].body);
  const read = run.findIndex((e) => e.bars.skill.some((s) => s.body));
  assert.equal(run[read].actor, "tool");
  assert.equal(run[read - 1].actor, "model");
});

test("the skills film without catalog.hook() pays for every schema and still refuses calendar_delete", () => {
  const run = events("skills", { hook: false }).events;
  for (const event of run.filter((e) => e.actor === "loop")) assert.equal(sum(event.bars.offered), 101);
  assert.ok(run.every((e) => e.bars.skill.length === 0), "nothing lists the skill");
  for (const hook of [true, false]) {
    const each = events("skills", { hook }).events;
    const error = each.findIndex((e) => e.actor === "error");
    assert.ok(error > 0, `${hook}: the registry answers the unoffered call`);
    assert.ok(each.slice(error).every((e) => e.actor !== "tool"), `${hook}: nothing ran`);
  }
});

test("the mcp film offers only what the client fetched, and the client fetches only what the server lists", () => {
  const names = (segments) => new Set(segments.map((s) => s.tool));
  const within = (inner, outer) => [...names(inner)].every((name) => names(outer).has(name));
  for (const update of ["off", "on", "narrowed"]) {
    for (const event of events("mcp", { update }).events) {
      assert.ok(within(event.bars.request, event.bars.snapshot), `${update}: ${event.label}: request ⊆ snapshot`);
      assert.ok(within(event.bars.snapshot, event.bars.server), `${update}: ${event.label}: snapshot ⊆ server`);
    }
  }
  const on = events("mcp", { update: "on" }).events;
  const fetched = on.findIndex((e) => e.bars.snapshot.some((s) => s.tool === "weather"));
  assert.ok(on.findIndex((e) => e.bars.server.some((s) => s.tool === "weather")) < fetched, "the notification comes first");
  assert.equal(on[fetched].line, 5, "the snapshot changes only on refresh()");
  const call = on.findIndex((e) => e.actor === "model" && e.bars.request.some((s) => s.tool === "weather") && e.label.includes("weather("));
  assert.ok(call > fetched);
  assert.equal(on[call + 1].tag, "approve", "an untrusted server's call still asks first");
});

test("the mcp film keeps a stale registry without update() and a narrowed one narrow", () => {
  const off = events("mcp", { update: "off" }).events;
  assert.ok(off.every((e) => !e.bars.snapshot.some((s) => s.tool === "weather")), "nothing fetches the new list");
  assert.ok(off.at(-1).bars.server.some((s) => s.tool === "weather"));
  assert.equal(off.at(-1).bars.request.length, 2);
  assert.ok(off.some((e) => e.skipped && e.line === 2), "no hook calls update()");
  const narrowed = events("mcp", { update: "narrowed" }).events;
  for (const event of narrowed.slice(3)) assert.deepEqual([...event.bars.request.map((s) => s.tool)], ["echo"], event.label);
  assert.ok(narrowed.at(-1).bars.snapshot.some((s) => s.tool === "weather"), "the refresh still happened");
  assert.ok(!narrowed.some((e) => e.tag === "approve"), "no call was offered to approve");
});
