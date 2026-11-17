// The memory, retrieval, skills and MCP films keep the contracts of agent/ext/memory.py, retrieval.py, skills.py
// and agent/mcp/: what reaches a request, what a store keeps, and what a setting breaks.
import assert from "node:assert/strict";
import test from "node:test";
import { events, films } from "../book/learn/films.mjs";

const ids = (segments) => segments.map((s) => s.id);
const sum = (segments) => segments.reduce((total, s) => total + s.size, 0);
const inPhases = (run, from) => run.events.filter((e) => e.phase >= from);

test("the memory film carries a saved fact into a new conversation, and none of its messages", () => {
  const run = events("memory", { memory: true });
  // Phases: save a preference, a new conversation that uses it, a third that forgets it.
  assert.equal(run.phases.length, 3);
  const fresh = run.events.filter((e) => e.phase === 1);
  assert.equal(fresh[0].bars.request.length, 2, "a new conversation starts with the system prompt and one message");
  assert.ok(fresh.at(-1).bars.request.some((s) => s.fact === 1), "and the saved fact is listed in it");
  // forget empties the file, and the listing goes with it.
  assert.deepEqual(run.events.at(-1).bars.store, []);
  assert.ok(!run.events.at(-1).bars.request.some((s) => s.fact));
  assert.equal(run.events.at(-1).counter.detail, "next_id 2");
});

test("the memory film saves only after approval", () => {
  const run = events("memory", { memory: true }).events;
  const saved = run.findIndex((e) => e.bars.store.length === 1);
  assert.ok(saved > 0);
  assert.ok(run[saved - 1].label.startsWith("approve remember?"));
  assert.ok(run.slice(0, saved).every((e) => e.bars.store.length === 0));
});

test("the memory film without memory saves nothing and lists nothing in the new conversation", () => {
  const run = events("memory", { memory: false });
  assert.ok(run.events.every((e) => e.bars.store.length === 0 && !e.bars.request.some((s) => s.fact)));
  // The new conversation's last request: system prompt, the question and the long reply.
  assert.equal(run.events.at(-1).bars.request.length, 3);
});
test("the revisions film searches only the latest revision of each key", () => {
  for (const state of ["live", "expired", "forgotten"]) {
    const run = events("revisions", { state }).events;
    // The archive is append-only: every event keeps every earlier row, in order.
    for (const [i, event] of run.entries()) {
      const before = i ? run[i - 1].bars.archive : [];
      assert.deepEqual(ids(event.bars.archive).slice(0, before.length), ids(before), `${state}: ${event.label}`);
    }
    const latest = new Map(run.at(-1).bars.archive.map((r) => [r.key, r.id]));
    const step = run.findIndex((e) => e.label.startsWith("MAX(id) per key"));
    assert.ok(step > 0, `${state}: a latest-revision step`);
    for (const event of run.slice(step))
      for (const row of event.bars.pool) assert.equal(row.id, latest.get(row.key), `${state}: ${event.label} keeps only the latest revision`);
    // A superseded revision is shown as never taking part.
    assert.ok(run.slice(step).some((e) => e.skipped && e.label.startsWith("language r1")), state);
    // Every write after the archive was set up asks first.
    for (const [i, event] of run.entries())
      if (event.phase > 0 && event.size === "+1 row") assert.ok(run[i - 2].label.startsWith("approve ") || run[i - 1].label.startsWith("approve "), event.label);
  }
});

test("the revisions film finds the live revision and revives nothing once it expires or is forgotten", () => {
  const found = events("revisions", { state: "live" }).events.at(-1).bars.pool;
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].key, found[0].revision, found[0].source], ["language", 2, "profile-v2"]);
  assert.ok(found[0].score > 0);
  for (const state of ["expired", "forgotten"])
    assert.equal(events("revisions", { state }).events.at(-1).bars.pool.length, 0, `${state}: r1 does not stand in`);
  assert.equal(events("revisions", { state: "expired" }).events.at(-1).counter.value, "now = 30");
  const forgotten = events("revisions", { state: "forgotten" }).events.at(-1).bars.archive;
  assert.equal(forgotten.length, 4);
  assert.equal(forgotten.at(-1).deleted, true, "a forget appends a tombstone");
});

test("the retrieval film sends two of four saved passages, and the request fits", () => {
  const run = events("retrieval", { search: true }).events;
  const inRequest = (e) => e.bars.request.filter((s) => s.passage).map((s) => s.label);
  // A passage reaches the request only as the search's result.
  const result = run.findIndex((e) => e.label.startsWith("→ 2 passages"));
  assert.ok(result > 0);
  assert.ok(run.slice(0, result).every((e) => inRequest(e).length === 0));
  assert.deepEqual(inRequest(run.at(-1)), ["leave", "part-time"]);
  assert.equal(run.at(-1).bars.store.length, 4);
  assert.ok(run.every((e) => !e.counter.over));
  assert.ok(sum(run.at(-1).bars.request) <= 20000);
  assert.ok(run.at(-1).label.includes("handbook.md:3-4"), "the answer names its passage");
  assert.ok(run.some((e) => e.skipped && e.label.includes("not sent")));
});

test("the retrieval film with the handbook pasted is refused for its size", () => {
  const run = events("retrieval", { search: false }).events;
  assert.equal(run[0].bars.request.filter((s) => s.passage).length, 4);
  assert.ok(run.every((e) => e.bars.store.length === 0));
  // Pasting saves nothing, so the store bar is shown only when the film searches.
  const store = films.retrieval.bars.find((bar) => bar.key === "store");
  assert.equal(store.when({ search: false }), false);
  assert.equal(store.when({ search: true }), true);
  const refused = run.findIndex((e) => e.actor === "error" && e.label.includes("ContextLimitExceeded"));
  assert.ok(refused > 0 && run[refused].counter.over);
  assert.ok(sum(run[refused].bars.request) > 20000);
  assert.ok(run.slice(refused).every((e) => e.actor !== "model" || e.skipped));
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
