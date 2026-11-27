// The Agent Swarm lesson's knob: the same six July categories as its diagram, run with any `max_running` from one to
// six, drawn as the schedule run_swarm keeps. Nothing plays: the reader picks the number and reads when the table is
// complete and what it cost. Elapsed time falls with more slots, down to the slowest clerk's; the clerks' requests
// stay twelve however many run at once.
import { watchEdges } from "./edges.mjs";
import { ITEMS } from "./film-swarm.mjs";
import { emphasis } from "./text.mjs";
import { PHONE_QUERY } from "./timeline.mjs";

export const SLOTS = ITEMS.length;
export const START = 3; // the lesson's diagram runs three clerks at a time
const ANSWER = 2; // the parent reads the table and answers, as the diagram draws it
// A clerk's row is its total or, for the clerk that failed, the diagram's word for it, each a status pill as the
// diagram's last frame draws it, so the two figures read alike.
const UNREADABLE = "Unreadable";
const REQUESTS = 2; // every clerk makes two requests; the hardware clerk ran out of turns at its second
export const COLUMNS = ITEMS.reduce((sum, { time }) => sum + time, 0) + ANSWER;

const escape = (value) => String(value).replace(/[&<>"']/g,
  (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const title = (item) => item[0].toUpperCase() + item.slice(1);

// The schedule run_swarm keeps with `maxRunning` slots. Items start in item order while a slot is free, and the next
// item waiting takes the slot of the clerk that stops first; on a tie, the lower slot. Each lane is an item's slot,
// start and end; `table` is when the last clerk stops and the table is complete, `answer` when the parent has read it.
export function swarmSchedule(maxRunning) {
  const free = Array.from({ length: maxRunning }, (_, slot) => ({ slot, at: 0 }));
  const lanes = ITEMS.map(({ item, time, answer, error }, index) => {
    free.sort((a, b) => a.at - b.at || a.slot - b.slot);
    const { slot, at } = free.shift();
    free.push({ slot, at: at + time });
    return { item, index, slot, start: at, end: at + time, answer, error };
  });
  const table = Math.max(...lanes.map((lane) => lane.end));
  return {
    lanes, table, answer: table + ANSWER, requests: ITEMS.length * REQUESTS,
    waiting: lanes.filter((lane) => lane.start > 0).length,
    atOnce: Math.min(maxRunning, ITEMS.length),
  };
}

// The sentence under the figure: how many items wait for a slot, and what sets the time the table is complete.
export function slotsLine(maxRunning) {
  const { lanes, table, waiting } = swarmSchedule(maxRunning);
  const slowest = ITEMS.reduce((a, b) => (b.time > a.time ? b : a));
  if (maxRunning === 1) return `**One clerk at a time**: the table is complete at **${table}**, the six piles read in turn.`;
  if (table === slowest.time)
    return `${waiting ? `**${waiting === 1 ? "One item waits" : `${waiting} items wait`}**, yet the` : "**No item waits**. The"
    } table is complete at **${table}**: the slowest clerk, ${slowest.item}, sets it.`;
  const busiest = lanes.filter((lane) => lane.end === table)[0].slot;
  const ran = lanes.filter((lane) => lane.slot === busiest).map((lane) => lane.item);
  return `**${waiting} items wait** for a slot. The table is complete at **${table}**, when slot ${busiest + 1} has run ${
    ran.join(", then ")}.`;
}

const metric = (key, label) => `<div class="ss-metric"><span>${label}</span><strong data-metric="${key}"></strong></div>`;

// The axis the chart draws for `maxRunning` slots: one slot runs every pile in turn, so its axis is the whole run;
// two to six share a shorter one, so their bars stand twice as wide and one pick can be set against another.
export const axisSpan = (maxRunning) => (maxRunning === 1 ? COLUMNS : swarmSchedule(2).answer + 1);
// An amount is shown whole or not at all: never cut. A bar is this many pixels wider than the words it shows.
const BAR_INSET = 17;

// On a phone a bar has room for its name alone, and a title shows nowhere there, so the table the parent gets stands
// under the chart in words: each item's row in item order, its total or the failed clerk's word in the bar's pill, and
// the parent's answer. Its rows are the same for any number picked, so it never changes. Wider, the bars hold them.
export const tableMarkup = () => `<div class="ss-table">
      <p>The table run_swarm returns, in item order</p>
      <ul>${ITEMS.map(({ item, answer, error }) => `<li${error ? ' class="is-error"' : ""}><span>${title(item)}</span><span
        class="ss-pill">${escape(error ? UNREADABLE : answer)}</span></li>`).join("")}<li class="is-answer"><span>Answer</span><span
        class="ss-pill">${ITEMS.filter((item) => !item.error).length} of ${SLOTS} totals</span></li></ul>
    </div>`;

export function swarmSlotsMarkup() {
  const ticks = Array.from({ length: COLUMNS / 2 + 1 }, (_, i) => i * 2);
  const lines = [...new Set(Array.from({ length: SLOTS }, (_, n) => slotsLine(n + 1)))];
  return `<section class="walkthrough swarm-slots" data-swarm-slots aria-labelledby="swarm-slots-title"
    style="--ss-span:${axisSpan(START)}">
    <header class="tw-head is-ruled"><h2 id="swarm-slots-title">The Same Six, One to Six Clerks at a Time</h2>
      <div class="ss-knob"><code>max_running</code><div class="player-segmented" role="radiogroup" aria-label="max_running">${
        Array.from({ length: SLOTS }, (_, n) => `<button type="button" role="radio" data-slots="${n + 1}"
          aria-checked="${n + 1 === START}">${n + 1}</button>`).join("")}</div></div>
    </header>
    <div class="ss-metrics">${metric("table", "Table complete at")}${metric("answer", "Parent answers at")}${
      metric("requests", "Clerk requests")}${metric("atOnce", "At most at once")}</div>
    <div class="ss-chart">
      <div class="ss-axis"><span class="ss-name">Time Units</span><div class="ss-ticks">${ticks.map((tick) =>
        `<span data-tick="${tick}" style="--tick:${tick}"${tick > axisSpan(START) ? ' class="is-past"' : ""}>${tick}</span>`)
        .join("")}</div></div>
      <div class="ss-lane is-parent"><span class="ss-name">Parent</span><div class="ss-track">
        <div class="ss-bar is-wait" data-bar="wait"><b>Waiting for the table</b><span>${SLOTS} rows</span></div>
        <div class="ss-bar is-answer" data-bar="answer"><b>Answer</b><span>${
          ITEMS.filter((item) => !item.error).length} of ${SLOTS} totals</span></div></div></div>
      <div class="ss-slots">
        ${Array.from({ length: SLOTS }, (_, slot) => `<div class="ss-lane" data-slot="${slot}"><span class="ss-name">Slot ${
          slot + 1}</span><div class="ss-track"></div></div>`).join("")}
        <div class="ss-bars">${ITEMS.map(({ item, answer, error }) => `<div class="ss-bar${error ? " is-error" : ""}"
          data-bar="${item}" title="${escape(`${title(item)}: ${error ?? answer}`)}"><b>${title(item)}</b><span>${
          escape(error ? UNREADABLE : answer)}</span></div>`).join("")}</div>
      </div>
    </div>
    ${tableMarkup()}
    <div class="flow-foot is-ruled"><div class="flow-said-now"><p aria-live="polite" data-slots-line></p>${
      lines.map((line) => `<p aria-hidden="true">${emphasis(line)}</p>`).join("")}</div></div>
  </section>`;
}

// Picking a number redraws the schedule in place: the axis takes the pick's span, each item's bar moves to its slot
// and time, and a slot past the number stands unused, so the figure keeps its height whatever is picked. The axis,
// the ticks and the bars all glide together, as their four numbers are registered in the stylesheet.
export function mountSwarmSlots(root) {
  const el = root.querySelector("[data-swarm-slots]");
  if (!el) return;
  const bars = el.querySelector(".ss-bars");
  let shown = START;
  // A status stays only where the bar, at the width it is moving to, holds it whole.
  const fit = () => {
    const plan = swarmSchedule(shown), unit = bars.clientWidth / axisSpan(shown);
    const spans = [...plan.lanes.map((lane) => [lane.item, lane.end - lane.start]), ["wait", plan.table],
      ["answer", plan.answer - plan.table]];
    for (const [key, span] of spans) {
      const bar = el.querySelector(`[data-bar="${key}"]`);
      bar.classList.toggle("is-tight", bar.querySelector("span").scrollWidth + BAR_INSET > span * unit);
    }
  };
  const show = (maxRunning) => {
    shown = maxRunning;
    const plan = swarmSchedule(maxRunning), span = axisSpan(maxRunning);
    el.style.setProperty("--ss-span", span);
    for (const tick of el.querySelectorAll("[data-tick]")) tick.classList.toggle("is-past", Number(tick.dataset.tick) > span);
    for (const button of el.querySelectorAll("[data-slots]")) {
      const on = Number(button.dataset.slots) === maxRunning;
      button.setAttribute("aria-checked", String(on));
      button.tabIndex = on ? 0 : -1;
    }
    for (const lane of plan.lanes) {
      const bar = el.querySelector(`[data-bar="${lane.item}"]`);
      bar.style.cssText = `--ss-slot:${lane.slot};--ss-from:${lane.start};--ss-to:${lane.end}`;
    }
    el.querySelector('[data-bar="wait"]').style.cssText = `--ss-from:0;--ss-to:${plan.table}`;
    el.querySelector('[data-bar="answer"]').style.cssText = `--ss-from:${plan.table};--ss-to:${plan.answer}`;
    for (const lane of el.querySelectorAll("[data-slot]")) lane.classList.toggle("is-unused", Number(lane.dataset.slot) >= maxRunning);
    for (const [key, value] of Object.entries({ table: plan.table, answer: plan.answer, requests: plan.requests, atOnce: plan.atOnce }))
      el.querySelector(`[data-metric="${key}"]`).textContent = value;
    el.querySelector("[data-slots-line]").innerHTML = emphasis(slotsLine(maxRunning));
    fit();
  };
  // On a phone a unit of time keeps the least width at which every bar holds its name whole, for any number picked,
  // and the chart scrolls inside the card (lesson-diagrams.css); wider, the chart keeps the card's width.
  const phone = matchMedia(PHONE_QUERY);
  const room = (bar) => {
    const style = getComputedStyle(bar), name = bar.querySelector("b");
    return name.scrollWidth + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 4;
  };
  const unitMin = () => {
    el.style.removeProperty("--unit-min");
    if (!phone.matches) return;
    let least = 0;
    for (let n = 1; n <= SLOTS; n++) {
      const plan = swarmSchedule(n);
      for (const lane of plan.lanes)
        least = Math.max(least, room(el.querySelector(`[data-bar="${lane.item}"]`)) / (lane.end - lane.start));
      least = Math.max(least, room(el.querySelector('[data-bar="wait"]')) / plan.table,
        room(el.querySelector('[data-bar="answer"]')) / (plan.answer - plan.table));
    }
    el.style.setProperty("--unit-min", `${Math.ceil(least)}px`);
  };
  phone.addEventListener("change", unitMin);
  unitMin();
  el.addEventListener("click", (event) => {
    const button = event.target.closest("[data-slots]");
    if (button) show(Number(button.dataset.slots));
  });
  el.querySelector('[role="radiogroup"]').addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const now = Number(el.querySelector('[data-slots][aria-checked="true"]').dataset.slots);
    const next = Math.max(1, Math.min(SLOTS, now + (["ArrowRight", "ArrowUp"].includes(event.key) ? 1 : -1)));
    show(next);
    el.querySelector(`[data-slots="${next}"]`).focus();
  });
  if (typeof ResizeObserver === "function") new ResizeObserver(fit).observe(bars);
  // Where the chart scrolls inside the card, as on a phone, its right edge fades where it holds more; its left edge
  // holds the lanes' names, pinned over the time that scrolls under them.
  if (typeof ResizeObserver === "function") watchEdges(el.querySelector(".ss-chart"), "x", { fade: "right" });
  show(START);
}
