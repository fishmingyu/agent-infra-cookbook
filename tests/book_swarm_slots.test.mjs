import assert from "node:assert/strict";
import test from "node:test";

import { ITEMS } from "../book/learn/film-swarm.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { COLUMNS, SLOTS, slotsLine, swarmSchedule, swarmSlotsMarkup } from "../book/learn/swarm-slots.mjs";

test("three slots keep the schedule the lesson's diagram draws, bar for bar", () => {
  const { cells, rows } = lessonDiagrams.swarm;
  const drawn = Object.fromEntries(cells.filter((cell) => ITEMS.some(({ item }) => item === cell.id))
    .map((cell) => [cell.id, [rows[cell.row].name, cell.column, cell.column + cell.span]]));
  const { lanes, table } = swarmSchedule(3);
  assert.deepEqual(Object.fromEntries(lanes.map((lane) => [lane.item, [`Slot ${lane.slot + 1}`, lane.start, lane.end]])), drawn);
  assert.equal(table, cells.find((cell) => cell.id === "parent-join").column);
});

test("more slots never make the table later, the requests stay twelve, and no more run than there are slots", () => {
  let before = Infinity;
  for (let n = 1; n <= SLOTS; n += 1) {
    const plan = swarmSchedule(n);
    assert.ok(plan.table <= before, n);
    before = plan.table;
    assert.equal(plan.requests, 12);
    // At no moment do more than n clerks run.
    for (let t = 0; t < plan.table; t += 1)
      assert.ok(plan.lanes.filter((lane) => lane.start <= t && t < lane.end).length <= n, `${n} at ${t}`);
    // Items start in item order.
    assert.deepEqual(plan.lanes.map((lane) => lane.start), [...plan.lanes.map((lane) => lane.start)].sort((a, b) => a - b));
  }
  assert.equal(swarmSchedule(1).table, ITEMS.reduce((sum, { time }) => sum + time, 0));
  assert.equal(swarmSchedule(SLOTS).table, Math.max(...ITEMS.map(({ time }) => time)));
  assert.ok(swarmSchedule(1).answer <= COLUMNS);
});

test("the figure always has six lanes and every line it may say, so picking a number moves nothing", () => {
  const markup = swarmSlotsMarkup();
  assert.equal((markup.match(/class="ss-lane" data-slot=/g) ?? []).length, SLOTS);
  for (let n = 1; n <= SLOTS; n += 1) assert.ok(markup.includes(slotsLine(n).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")), n);
  assert.match(markup, /data-slots="3"\s+aria-checked="true"/);
  assert.match(slotsLine(1), /One clerk at a time/);
  assert.match(slotsLine(6), /No item waits/);
});
