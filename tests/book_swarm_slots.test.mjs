import assert from "node:assert/strict";
import test from "node:test";

import { events } from "../book/learn/films.mjs";
import { ITEMS } from "../book/learn/film-swarm.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { readFileSync } from "node:fs";
import { COLUMNS, SLOTS, axisSpan, slotsLine, swarmSchedule, swarmSlotsMarkup } from "../book/learn/swarm-slots.mjs";

test("three slots keep the schedule the lesson's diagram draws, bar for bar", () => {
  const { cells, rows } = lessonDiagrams.swarm;
  const drawn = Object.fromEntries(cells.filter((cell) => ITEMS.some(({ item }) => item === cell.id))
    .map((cell) => [cell.id, [rows[cell.row].name, cell.column, cell.column + cell.span]]));
  const { lanes, table } = swarmSchedule(3);
  assert.deepEqual(Object.fromEntries(lanes.map((lane) => [lane.item, [`Slot ${lane.slot + 1}`, lane.start, lane.end]])), drawn);
  assert.equal(table, cells.find((cell) => cell.id === "parent-join").column);
});

test("the Run trace, the diagram and the knob keep one clock: when each clerk stops, the table, the answer", () => {
  for (let n = 1; n <= SLOTS; n += 1) {
    const plan = swarmSchedule(n), run = events("swarm", { maxRunning: n }).events;
    // Each clerk stops in the trace at its lane's end.
    for (const { item, end, error } of plan.lanes) {
      const stop = run.find((event) => event.label.startsWith(error ? `${item}: ${error}` : `${item} completed at`));
      assert.equal(stop.counter.value, `t = ${end}`, `${n}: ${item}`);
    }
    // The table is complete at the knob's time; the parent reads it and answers at the knob's time too.
    assert.equal(run.find((event) => event.label.startsWith("wait(id) × 6")).counter.value, `t = ${plan.table}`, n);
    assert.equal(run.find((event) => event.label.startsWith("reading the table")).label,
      `reading the table · t=${plan.table} → ${plan.answer}`, n);
    assert.equal(run.at(-1).counter.value, `t = ${plan.answer}`, n);
    assert.match(run.at(-1).note, new RegExp(`^The answer at t=${plan.answer}: `), n);
  }
  // The diagram draws three slots: its Answer bar runs from the table to the answer, and its last frame stands there.
  const { cells, columns, stages } = lessonDiagrams.swarm, plan = swarmSchedule(3);
  const answer = cells.find((cell) => cell.id === "parent-join");
  assert.deepEqual([answer.column, answer.column + answer.span, columns], [plan.table, plan.answer, plan.answer]);
  const frames = stages.flatMap((stage) => stage.frames);
  assert.deepEqual([frames.at(-2).time, frames.at(-1).time], [plan.table, plan.answer]);
  // A clerk's result shows in the first frame at or after its end, and it starts reading in the frame at its start.
  for (const { item, start, end } of plan.lanes) {
    const reads = frames.findIndex((frame) => frame.changes[item]?.status === "Reading");
    const done = frames.findIndex((frame) => frame.changes[item] && frame.changes[item].status !== "Reading");
    assert.equal(frames[reads].time, start, item);
    assert.ok(frames[done].time >= end && frames[done - 1].time < end, item);
  }
});

test("a clerk's caption says it finished first only when an earlier item's clerk is still at work", () => {
  for (let n = 1; n <= SLOTS; n += 1) {
    const { lanes } = swarmSchedule(n), run = events("swarm", { maxRunning: n }).events;
    for (const lane of lanes.filter((each) => !each.error)) {
      const { note } = run.find((event) => event.label.startsWith(`${lane.item} completed at`));
      // Earlier items still running when this clerk stops end later; on a tie the earlier item stops first.
      const ahead = lanes.filter((other) => other.index < lane.index && other.end > lane.end);
      const named = note.match(/finished before (.+?)\. /)?.[1].split(/, | and /) ?? [];
      assert.deepEqual(named, ahead.map((other) => other.item), `${n}: ${lane.item}`);
      assert.match(note, new RegExp(`takes row ${lane.index + 1}`), `${n}: ${lane.item}`);
    }
  }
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
  // A radio says it is checked; aria-pressed belongs to a toggle button, not a radio.
  assert.doesNotMatch(markup, /aria-pressed/);
});

test("the axis spans what the pick needs, and an amount is shown whole or not at all", () => {
  // One slot needs the whole run; two to six share a shorter axis that still holds the parent's answer.
  assert.equal(axisSpan(1), COLUMNS);
  for (let n = 2; n <= SLOTS; n += 1) {
    assert.equal(axisSpan(n), axisSpan(2));
    assert.ok(swarmSchedule(n).answer <= axisSpan(n), n);
  }
  assert.ok(axisSpan(2) < COLUMNS / 1.5);
  // The amount never ends in an ellipsis. A bar too short for it lets it stand past its end, its dot left out, where
  // the lane leaves room before the next bar's amount, so one slot running all six shows every total as three slots
  // do; the bar keeps its size, so a pick moves nothing. Where even that room is short, the bar hides it whole, and
  // its title still says it.
  const css = readFileSync(new URL("../book/learn/lesson-diagrams.css", import.meta.url), "utf8");
  const rule = (selector) => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\>]/g, "\\$&")} \\{([^}]*)\\}`))[1];
  assert.doesNotMatch(rule(".ss-bar > span"), /ellipsis/);
  assert.match(rule(".ss-bar.is-over"), /^ overflow: visible; $/);
  assert.match(rule(".ss-bar.is-over > span::before"), /display: none/);
  assert.match(rule(".ss-bar.is-tight > span"), /visibility: hidden/);
  const slots = readFileSync(new URL("../book/learn/swarm-slots.mjs", import.meta.url), "utf8");
  assert.match(slots, /return \[bar, width \+ PILL_PAST <= room \? "is-over" : "is-tight"\];/);
  for (const { item, answer, error } of ITEMS) assert.match(swarmSlotsMarkup(), new RegExp(`data-bar="${item}" title="[^"]*${error ?? answer}"`));
  // A phone shows no title, and its bars no amount, so the table run_swarm returns stands under the chart in words
  // there: every row in item order with the pill its bar has, the failure in danger, and the parent's answer.
  const table = swarmSlotsMarkup().match(/<div class="ss-table">([\s\S]*?)<\/div>/)[1];
  const rows = [...table.matchAll(/<li( class="([\w-]+)")?><span>([^<]+)<\/span><span\s+class="ss-pill">([^<]+)<\/span><\/li>/g)]
    .map(([, , tone, name, pill]) => [name, pill, tone ?? ""]);
  assert.deepEqual(rows, [...ITEMS.map(({ item, answer, error }) => [item[0].toUpperCase() + item.slice(1),
    error ? "Unreadable" : answer, error ? "is-error" : ""]), ["Answer", "5 of 6 totals", "is-answer"]]);
  const parent = lessonDiagrams.swarm.stages.at(-1).frames.at(-1).changes["parent-join"].status;
  assert.equal(rows.at(-1)[1], parent);
  const phone = css.slice(css.indexOf("@media (max-width: 600px) {\n  .swarm-slots"));
  assert.match(rule(".ss-table"), /display: none/);
  assert.match(phone, /\.ss-table \{ display: grid;/);
  assert.match(phone, /\.ss-bar > span \{ display: none; \}/);
  // The bars and the axis glide on registered numbers of the knob's own, which no other figure reads.
  for (const name of ["span", "from", "to", "slot"]) assert.match(css, new RegExp(`@property --ss-${name} \\{ syntax: "<number>"`));
});
