// The figure of Updates & expiry: a week of saves under two keys on one time axis, and what a search finds at the
// day the reader picks. Time is the lesson's subject, so the axis is real time and not a playback position: the
// reader moves "now" and reads the answer under it. A save under a key that exists replaces the older one; a save
// may expire; a key may be deleted. In all three cases a search finds the newest entry or nothing, never an older one.
// The week is examples/19_retrieval.py's, which prints what a search finds on each day.

import { watchEdges } from "./edges.mjs";
import { focusShows } from "./timeline.mjs";

const escape = (value) => String(value).replace(/[&<>"']/g,
  (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// What happens to each key, by day. A save holds from its day until `ends`, the day something ends it.
// Each key is saved twice, so the newer save's end shows that the older one does not come back.
export const KEYS = [
  { key: "language", saves: [
    { day: 0, text: "Use Python examples.", ends: 2, how: "replaced" },
    { day: 2, text: "Use Rust examples.", ends: 4, how: "expired" },
  ] },
  { key: "deadline", saves: [
    { day: 1, text: "Report due Friday.", ends: 3, how: "replaced" },
    { day: 3, text: "Report due Monday.", ends: 5, how: "deleted" },
  ] },
];
const WHY = {
  none: "Nothing has been saved under this key yet.",
  first: "The only save under this key.",
  newest: "The newest save. The one before it no longer counts.",
  expired: "The newest save has expired. The one it replaced does not come back.",
  deleted: "The newest save is a delete, which hides the key. The saves before it do not come back.",
};

// What a search for `key` finds on `day`: the newest save's text while it holds, or nothing, and why.
export function searchAt(key, day) {
  const saves = KEYS.find((item) => item.key === key).saves.filter((save) => save.day <= day);
  const newest = saves.at(-1);
  if (!newest) return { text: null, why: WHY.none };
  if (newest.ends <= day) return { text: null, why: WHY[newest.how] };
  return { text: newest.text, why: saves.length > 1 ? WHY.newest : WHY.first };
}

const result = (key, day) => {
  const found = searchAt(key, day);
  return `<div class="ta-result${found.text ? "" : " is-nothing"}" data-result="${key}">
    <span class="ta-key">${key}</span><strong>${escape(found.text || "Nothing found")}</strong><span>${escape(found.why)}</span></div>`;
};

// The word at a save's end stands in the last day it holds, so an expiry or a delete, after which no save follows,
// names the day it happens; a replaced save's day is where the next save's bar begins.
export const endWord = (save) => save.how === "replaced" ? save.how : `${save.how} ${DAYS[save.ends]}`;

const START = 3;
export const hasTimeAxis = (id) => id === "revisions";

export function timeAxisMarkup() {
  return `<section class="walkthrough time-axis" aria-label="What a search finds, day by day" style="--now:${START}">
    <header class="tw-head"><h2>What a Search Finds, Day by Day</h2></header>
    <div class="ta-body">
      <div class="ta-scroll" data-scroll-name="The saves, day by day">
        <div class="ta-grid">
          <span class="ta-corner">saved under</span>
          ${DAYS.map((day, index) => `<span class="ta-day" data-day="${index}">${day}</span>`).join("")}
          ${KEYS.map(({ key, saves }, row) => `<span class="ta-key" style="grid-row:${row + 2}">${key}</span>
            <span class="ta-track" style="grid-row:${row + 2}"></span>
            ${saves.map((save, index) => `<span class="ta-save is-${save.how}" data-save="${key}:${index}"
              style="grid-row:${row + 2};grid-column:${save.day + 2} / ${save.ends + 2}" title="${escape(save.text)} ${
              save.how} on ${DAYS[save.ends]}"><b>${escape(save.text)}</b><small>${endWord(save)}</small></span>`)
              .join("")}`).join("")}
          <span class="ta-now" aria-hidden="true"></span>
        </div>
        <label class="ta-slider"><span>Move “now”</span><input type="range" min="0" max="${DAYS.length - 1}" step="1"
          value="${START}" style="--fill:${START / (DAYS.length - 1) * 100}%" aria-label="The day of the search"
          aria-valuetext="${DAYS[START]}"/></label>
      </div>
      <div class="ta-results" aria-live="polite"><h3>A search on <span data-now>${DAYS[START]}</span> finds</h3>
        <div data-results>${KEYS.map(({ key }) => result(key, START)).join("")}</div></div>
    </div>
  </section>`;
}

// The saves a search finds on `day`, as "key:index" of KEYS, the newest first: the one saved last before the day.
export function foundOn(day) {
  return KEYS.flatMap(({ key, saves }) => {
    const index = saves.findLastIndex((save) => save.day <= day);
    return index >= 0 && saves[index].ends > day ? [{ id: `${key}:${index}`, from: saves[index].day }] : [];
  }).sort((a, b) => b.from - a.from).map(({ id }) => id);
}

// Where a week that scrolls inside its card stands, so that what the day picked shows whole: `spans` are [from, to]
// in the week's own x, most wanted first (the day, the newest save found on it, then the other); as many as fit
// between the pinned keys (`key` wide) and the faded right edge (`fade` wide) stand in view, the view moved as little
// as it can. `left` is where it stands, `width` what it shows, `max` the farthest it scrolls; null where it stays.
export function axisScroll(spans, { left, width, key, fade, max }) {
  let [from, to] = spans[0];
  for (const [a, b] of spans.slice(1)) {
    const both = [Math.min(from, a), Math.max(to, b)];
    if (both[1] - both[0] <= width - key - fade) [from, to] = both;
  }
  let next = left;
  if (from < left + key) next = from - key;
  else if (to > left + width - fade) next = to - width + fade;
  next = Math.max(0, Math.min(max, Math.round(next)));
  return Math.abs(next - left) < 1 ? null : next;
}

export function mountTimeAxis(root) {
  const el = root.querySelector(".time-axis");
  if (!el) return () => {};
  const input = el.querySelector('input[type="range"]');
  const scroller = el.querySelector(".ta-scroll");
  // Where the week scrolls inside the card, as on a phone, the edge it holds more past fades; its left edge holds the
  // keys, pinned over the days that scroll under them, so only its right edge does.
  const releaseEdges = watchEdges(scroller, "x", { fade: "right" });
  // The keyboard's focus brings the figure into view, as it does every figure (timeline.mjs).
  const releaseFocus = focusShows(el);
  const show = (instant = false) => {
    const day = Number(input.value);
    el.style.setProperty("--now", day);
    input.style.setProperty("--fill", `${day / (DAYS.length - 1) * 100}%`);
    input.setAttribute("aria-valuetext", DAYS[day]);
    el.querySelector("[data-now]").textContent = DAYS[day];
    el.querySelector("[data-results]").innerHTML = KEYS.map(({ key }) => result(key, day)).join("");
    el.querySelectorAll("[data-day]").forEach((node) => node.classList.toggle("is-now", Number(node.dataset.day) === day));
    // A week that scrolls inside the card, as on a phone, keeps the day picked in view, and with it each save a search
    // finds that day whole, its words and how it ends, the newest first (axisScroll); it opens so, at once.
    if (scroller.scrollWidth <= scroller.clientWidth + 1) return;
    const view = scroller.getBoundingClientRect();
    const span = (node) => { const box = node.getBoundingClientRect();
      return [box.left - view.left + scroller.scrollLeft, box.right - view.left + scroller.scrollLeft]; };
    // A save shows whole where its words and how it ends show: from its start to the end of the longer of the two,
    // which on a small phone, its two lines one over the other, is less than its two days (R7C-02).
    const words = (node) => [span(node)[0], Math.max(...[...node.children].map((child) => span(child)[1]))];
    const left = axisScroll([span(el.querySelector(`[data-day="${day}"]`)), ...foundOn(day)
      .map((id) => words(el.querySelector(`[data-save="${id}"]`)))], { left: scroller.scrollLeft,
      width: scroller.clientWidth, key: el.querySelector(".ta-corner").offsetWidth, fade: 28,
      max: scroller.scrollWidth - scroller.clientWidth });
    if (left !== null) scroller.scrollTo({ left,
      behavior: instant || matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };
  const pick = () => show();
  input.addEventListener("input", pick);
  show(true);
  return () => {
    input.removeEventListener("input", pick);
    releaseEdges();
    releaseFocus();
  };
}
