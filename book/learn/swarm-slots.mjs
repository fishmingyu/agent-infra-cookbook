// The Agent Swarm lesson's knob: the same six July categories as its diagram, run with any `max_running` from one to
// six, drawn as the schedule run_swarm keeps. Nothing plays: the reader picks the number and reads when the table is
// complete and what it cost. Elapsed time falls with more slots, down to the slowest clerk's; the clerks' requests
// stay twelve however many run at once.
import { markEdges, watchEdges } from "./edges.mjs";
import { ANSWER, ITEMS, swarmSchedule } from "./film-swarm.mjs";
import { emphasis } from "./text.mjs";
import { focusShows, PHONE_QUERY } from "./timeline.mjs";

// The schedule is the Run trace's, so the knob, the trace and the diagram keep one clock.
export { swarmSchedule };

export const SLOTS = ITEMS.length;
export const START = 3; // the lesson's diagram runs three clerks at a time
// A clerk's row is its total or, for the clerk that failed, the diagram's word for it, each a status pill as the
// diagram's last frame draws it, so the two figures read alike.
const UNREADABLE = "Unreadable";
export const COLUMNS = ITEMS.reduce((sum, { time }) => sum + time, 0) + ANSWER;

const escape = (value) => String(value).replace(/[&<>"']/g,
  (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const title = (item) => item[0].toUpperCase() + item.slice(1);

// The sentence under the figure: how many items wait for a slot, and what sets the time the table is complete.
export function slotsLine(maxRunning) {
  const { lanes, table, waiting } = swarmSchedule(maxRunning);
  const slowest = ITEMS.reduce((a, b) => (b.time > a.time ? b : a));
  if (maxRunning === 1) return `**One clerk at a time**: the table is complete at **${table}**, the six categories read one after another.`;
  if (table === slowest.time)
    return `${waiting ? `**${waiting === 1 ? "One item waits" : `${waiting} items wait`}**, yet the` : "**No item waits**. The"
    } table is complete at **${table}**: the slowest clerk, ${slowest.item}, sets it.`;
  const busiest = lanes.filter((lane) => lane.end === table)[0].slot;
  const ran = lanes.filter((lane) => lane.slot === busiest).map((lane) => lane.item);
  return `**${waiting} items wait** for a slot. The table is complete at **${table}**, when slot ${busiest + 1} has run ${
    ran.join(", then ")}.`;
}

const metric = (key, label) => `<div class="ss-metric"><span>${label}</span><strong data-metric="${key}"></strong></div>`;

// The axis the chart draws for `maxRunning` slots: one slot runs every category in turn, so its axis is the whole run;
// two to six share a shorter one, so their bars stand twice as wide and one pick can be set against another.
export const axisSpan = (maxRunning) => (maxRunning === 1 ? COLUMNS : swarmSchedule(2).answer + 1);
// An amount is shown whole or not at all: never cut. A bar is this many pixels wider than the words it shows; its
// pill is this many wider than its words (6px of padding a side, a 6px dot and its 5px gap), and, past a bar too
// short for it, this many, its dot left out and 4px of padding a side. A pill past its bar keeps this much clear of
// the next bar's pill, and may reach this far past the axis's end, into the chart's padding.
const BAR_INSET = 17, PILL = 23, PILL_PAST = 8, CLEAR = 4, PAST_END = 12;
const FORMS = ["is-over", "is-tight"];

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
    <div class="scroll-frame"><div class="ss-chart" data-scroll-name="The slots over time">
      <div class="ss-axis"><span class="ss-name">Time (illustrative)</span><div class="ss-ticks">${ticks.map((tick) =>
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
    </div></div>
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
  // A status stands in its bar where the bar, at the width it is moving to, holds it whole. Where it does not, as
  // for a two-unit clerk when one slot runs all six, it stands past the bar's end, its dot left out (`is-over`), if
  // the lane leaves it room before the next bar's status or the chart's edge; only where even that is short is it
  // hidden whole (`is-tight`), and the bar's title still says it. The bars keep their size either way. Every bar is
  // read before any changes, so the chart is laid out once; it is first fitted as it is first laid out, before it is
  // painted (`laid`).
  let laid = false;
  const words = document.createRange();
  const fit = () => {
    if (!laid) return;
    const plan = swarmSchedule(shown), span = axisSpan(shown), unit = bars.clientWidth / span;
    const placed = [...plan.lanes.map((lane) => [lane.item, lane.slot, lane.start, lane.end]),
      ["wait", "parent", 0, plan.table], ["answer", "parent", plan.table, plan.answer]];
    const forms = placed.map(([key, lane, start, end]) => {
      const bar = el.querySelector(`[data-bar="${key}"]`);
      words.selectNodeContents(bar.querySelector("span"));
      const width = words.getBoundingClientRect().width;
      if (width + PILL + BAR_INSET <= (end - start) * unit) return [bar, ""];
      const next = Math.min(span, ...placed.filter(([, other, from]) => other === lane && from >= end)
        .map(([, , from]) => from));
      const room = (next - start) * unit - CLEAR + (next === span ? PAST_END : 0);
      return [bar, width + PILL_PAST <= room ? "is-over" : "is-tight"];
    });
    for (const [bar, form] of forms) for (const name of FORMS) bar.classList.toggle(name, form === name);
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
  // Where the chart scrolls inside the card, as on a phone, its right edge fades where it holds more; its left edge
  // holds the lanes' names, pinned over the time that scrolls under them. A pick changes how much time there is to
  // scroll through, which the chart's own size does not show and the bars' does, so as they glide to the pick's span
  // the chart says again whether it holds more. Above a phone it clips without scrolling and says nothing (markEdges).
  const chart = el.querySelector(".ss-chart");
  if (typeof ResizeObserver === "function") new ResizeObserver(() => {
    laid = true;
    fit();
    markEdges(chart, "x");
  }).observe(bars);
  if (typeof ResizeObserver === "function") watchEdges(chart, "x", { fade: "right" });
  // The keyboard's focus brings the figure into view, as it does every figure (timeline.mjs): a Tab onto a pick from
  // 1024 to 1440 left the slots' last rows under the screen's foot.
  focusShows(el);
  show(START);
}
