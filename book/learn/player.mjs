import { markEdges, showLines, snapToLine } from "./edges.mjs";
import { STATUS, icon, status, toolIcon } from "./elements.mjs";
import { actorOf, eventKind } from "./film-kit.mjs";
import { ACTORS, events, films } from "./films.mjs";
import { CODE_BREAKS, codeBreaks, hangStyle, highlightPython } from "./highlight.mjs";
import { onGitHub } from "./learning-path.mjs";
import { glidePage } from "./figure-motion.mjs";
import { announceStage, holdFoot, playState, roomFor, timecode, timelineMarkup, timelinePlan } from "./timeline.mjs";
import { afterFonts, readingWords, textWidth } from "./text.mjs";

// The player has a fixed size. Playback changes what is inside it and never its outer box,
// so the page around it does not move. Its place in the film survives a re-render of the page.
const kept = new Map();
let active = null;

const STEP_MS = 850;
const PHASE_MS = 650;

const escape = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Where code may wrap, in a row's label as in the film's code (CODE_BREAKS, highlight.mjs): never inside a name.
const BREAKS = CODE_BREAKS;
const breakable = codeBreaks;
// A short call (`add(4, 5)`, up to 24 characters as drawn) stays whole on one line, with the closing brackets and the
// comma or colon after it, so no line starts with them; it breaks the same way only where the row is narrower than
// it. A long one may break after "(", between names or after a bare comma.
// A hyphenated name (`oslo-taxi`, `2026-08-31`) is one word, never broken at its hyphen; so is a command's flag
// (`--unshare-net`, `-c`), never broken after its dashes, as the Run tab keeps it (commandWords), and a file's name
// (`handbook.md`), never broken at the dot before its extension, as a dot between names in code is (`.player-word`):
// at 360px Search Indexes read "cut handbook." / "md · 12 chunks" (R8C-02), and Isolation "--" / "unshare-net".
const drawn = (markup) => markup.replace(/&[#\w]+;/g, "x").replace(/[),:;\]]+$/, "").length;
const FILE = String.raw`[\w-]+\.(?:md|py|json|jsonl|txt|db|toml|yaml|sh)\b`;
// A count and the word after it ("1 message", "1,788 tokens", "2.0 s") stand on one line too: at 390px Messages read
// "chat(messages) · 1" / "message".
const COUNT = String.raw`(?<![\w.,])\d[\d,.]*\d? `
  + String.raw`(?!(?:of|to|and|or|in|at|on|by|for|is)\b)(?:[A-Za-z]+\b|[\u4e00-\u9fff]{1,2})`;
const WORD = new RegExp(`${COUNT}|${FILE}|(?<![\\w-])-{1,2}[A-Za-z][\\w-]*|\\w+(?:-\\w+)+`, "g");
const wordsIn = (markup) => markup.replace(WORD, '<span class="player-word">$&</span>');
const unbroken = (markup) => markup.replace(/<span class="player-word">.*?<\/span>/g, (word) => word.replaceAll("<wbr>", ""));
const words = (markup) => unbroken(breakable(wordsIn(markup)));
// A call too long to stay whole keeps its last word with the brackets and quotes that close it, one word, so where it
// breaks no line starts with them: `messages.append(` / `r["message"])`, never `r["message"]` / `)` (R7-05); a file's
// name is that word whole (`receipts/` / `hotel-lyon.txt)`).
const CLOSING = new RegExp(`(?:${FILE}|[\\w-]*)(?:&quot;|&#39;)?[)\\]]+(?:[),:;\\]]|&quot;|&#39;)*$`);
const closed = (part) => {
  const tail = part.match(CLOSING)?.[0];
  return tail ? unbroken(breakable(`${wordsIn(part.slice(0, -tail.length))}<span class="player-word">${tail}</span>`))
    : words(part);
};
export const rowLabel = (label) => escape(label).split(/([A-Za-z_][\w.]*\([^()]*\)[),:;\]]*)/).map((part, index) =>
  !(index % 2) ? words(part) : drawn(part) <= 24 ? `<span class="player-call">${words(part)}</span>` : closed(part))
  .join("");

const glyphs = {
  play: "M5 3.5v9l7.5-4.5L5 3.5Z",
  eye: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8ZM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  arrow: "M4 8h8m-4-4 4 4-4 4",
  external: "M6 3H3v10h10v-3M9 2h5v5M7 9l7-7",
};
const glyph = (name, label = "") =>
  `<svg class="icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" ${
    label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'
  }><path d="${glyphs[name]}"/></svg>`;


function place(id) {
  if (!kept.has(id)) kept.set(id, { settings: { ...films[id].defaults }, at: -1 });
  return kept.get(id);
}

// The chip names the actor; an event's tag can name it more exactly, as "hook" or "sandbox", in the same color. A
// chip tagged `system` takes the system message's color, whoever the film says wrote it.
const chip = (actor, tag) =>
  `<span class="player-chip actor-${actorOf(actor, tag)}">${escape(tag || ACTORS[actor] || actor)}</span>`;

// A row takes the form of what its event is (eventKind in film-kit.mjs). A message, and a step the app or the runtime
// takes, keep the actor's chip. A tool call is a Tool line: the tool's icon and who ran it, the call, and a status that
// says how it ended. An approval is a Confirmation, a shield that says it was asked, granted or refused; a child run is
// a Subagent line. Their icon and name stand in the chip's column, so every row's text starts at one edge.
const SHIELD = { waiting: "shield-alert", approved: "shield-check", rejected: "shield-x" };
const KIND_ICON = { call: (event) => toolIcon(event.tool), approval: (event) => SHIELD[event.status], child: () => "network" };
// A Confirmation's shield takes the color of where it stands, as its status does.
const who = (event, kind) => KIND_ICON[kind]
  ? `<span class="player-who actor-${actorOf(event.actor)}"${kind === "approval" ? ` data-tone="${STATUS[event.status][1]}"` : ""}>${
    icon(KIND_ICON[kind](event))}${escape(event.tag || ACTORS[event.actor])}</span>`
  : chip(event.actor, event.tag);

// The rows of a run's log, each hidden until the run reaches it. `at` is the current event, -1 before the first.
export function logMarkup(run, at, trace) {
  let phase = -1;
  return run.events
    .map((event, index) => {
      const section = run.phases[event.phase];
      // A trace's heading sums up what its phase did, so it is said whole with the phase's last event. From the
      // phase's first event its row holds the words before its colon ("Run 1" of "Run 1: a wrong fix"), or a heading
      // with none, faint: no row is left blank, and none gives the phase away. Both lie in one cell, so the rows
      // already shown under it never move down.
      const reveal = trace ? index + section.events.length - 1 : index;
      const lead = section.title.split(": ")[0];
      const words = lead === section.title ? escape(section.title) : `<span class="player-phase-lead">${escape(lead)
      }</span><span class="player-phase-whole">${escape(section.title)}</span>`;
      const head = event.phase !== phase
        ? `<li class="player-phase${reveal > at ? " is-later" : ""}" data-phase-from="${index}" data-phase-reveal="${
          reveal}" ${index > at ? "hidden" : ""}>${words}</li>`
        : "";
      phase = event.phase;
      const kind = eventKind(event);
      return `${head}<li class="player-row is-${kind} actor-${actorOf(event.actor)}${event.skipped ? " is-skipped" : ""}${event.aside ? " is-aside" : ""}" data-at="${index}" ${
        index > at ? "hidden" : ""
      }><button type="button" data-p="jump" data-at="${index}" ${index === at ? 'aria-current="step"' : ""}>${who(
        event,
        kind,
      )}<span class="player-label">${rowLabel(event.label)}</span><span class="player-size">${escape(event.size || "")}${
        event.status ? status(event.status) : ""
      }</span>${event.seen ? glyph("eye", "Shown to the user") : "<span></span>"}</button></li>`;
    })
    .join("");
}

// What a bar of the next request fills of its window, in the Context element's words: used / capacity and the share.
export function usageMarkup(segments, bar) {
  const used = segments.reduce((total, s) => total + s.size, 0);
  const share = Math.round((used / bar.capacity) * 100);
  const n = (value) => value.toLocaleString("en-US");
  // The count is as wide as it can get, right-aligned, so a changing number never moves the words beside it.
  const widest = textWidth(`${n(bar.capacity)} / ${n(bar.capacity)} ${bar.unit}s`);
  return `${icon("scan-text", "is-session")}<span class="ae-usage-count" style="min-width:${widest}ch">${n(used)} / ${
    n(bar.capacity)} ${escape(bar.unit)}s</span><b class="ae-usage-share">${share}%</b>`;
}
const usageTone = (segments, bar) => {
  const used = segments.reduce((total, s) => total + s.size, 0);
  return used > bar.capacity ? "is-over" : used >= bar.capacity * 0.9 ? "is-warn" : "";
};

// The film's code, a line to a block; a line too long for the pane wraps under its own start (hangStyle), where a
// row's label may wrap (BREAKS), so it never breaks inside a name. The break points are marked before the line is
// colored, with a character no code holds, and drawn as <wbr> after.
// In the code, a token that holds a hyphen, as a flag in a comment or a string ('-c', --unshare-net), is one word too.
const codeWords = (markup) => markup.replace(/(?<=^|>)[^<]+/g, (text) => text.replace(
  /(?<![\w-])-{1,2}[A-Za-z][\w-]*|\w+(?:-\w+)+/g, '<span class="player-word">$&</span>'));
export function codeMarkup(code) {
  return code.map((line, index) => `<span class="player-line" data-line="${index}"${hangStyle(line)}>${
    codeWords(highlightPython(line.replace(BREAKS, "$&\u0001"))).replaceAll("\u0001", "<wbr>") || " "
  }</span>`).join("");
}

// The code's box scrolls to show the line that ran as the code card scrolls to its marks (showLines, edges.mjs): it
// stops on a line's top, and the line stands clear of the edge it fades over this many pixels (player.css).
export const CODE_FADE = 20;
export { showLines, snapToLine };

// Under a film's code, the file that holds it: with the lines it stands on where the code is the file's own
// (`lines`), and said to be an outline of that file where it is a sketch of it.
// The link under a film's code: the file and lines that hold it, "in outline" for a sketch of the runtime's code, or
// what the box holds instead (`shows`), such as the request an example builds.
// The film's code box, as a stop for the keyboard where it scrolls, is named as that link names it.
export const codeName = ({ source, lines, shows }) =>
  `${source}, ${lines ? `lines ${lines[0]}–${lines[1]}` : shows ?? "in outline"}`;
export const sourceLink = ({ source, lines, shows }) => {
  const [href, kind] = lines ? [`#L${lines[0]}-L${lines[1]}`, `lines ${lines[0]}–${lines[1]}`] : ["", shows ?? "in outline"];
  return `<a href="${onGitHub(source)}${href}" rel="noopener"><span>${escape(source)},</span><span class="player-code-kind">${
    kind} ${glyph("external")}</span></a>`;
};

// The bars a film reads from a provider's cache in some event of some run: each keeps the row its bracket stands in
// from the first event (`.can-cache`), so the film never grows when the first cached part arrives (R7C-01).
export const cachedBars = (id) => new Set(everySetting(films[id]).flatMap((settings) => events(id, settings).events)
  .flatMap((event) => Object.entries(event.bars ?? {})).filter(([, segments]) => segments.some((s) => s.cached))
  .map(([key]) => key));

export function playerMarkup(id, { trace = false } = {}) {
  const spec = films[id];
  const where = place(id);
  const run = events(id, where.settings);
  const at = Math.min(where.at, run.events.length - 1);
  const view = run.events[at]?.view || run.initialView;
  // A lean film has a head of one line: its title, and its setting at the right. It shows
  // no count, and its bars carry their names at the left and no total. Every Run trace is lean.
  const lean = Boolean(spec.lean) || trace;
  const caches = cachedBars(id);
  const settings = !spec.controls.length ? "" : `<div class="player-settings">${spec.controls
      .map(
        (control) =>
          `<div class="player-setting"><code>${escape(control.label)}</code><div class="player-segmented" role="group" aria-label="${escape(
            control.label,
          )}">${control.options
            .map(
              (option) =>
                `<button type="button" data-p="set" data-key="${control.key}" data-value="${escape(JSON.stringify(option.value))}" aria-pressed="${
                  where.settings[control.key] === option.value
                }">${escape(option.label)}</button>`,
            )
            .join("")}</div></div>`,
      )
      .join("")}</div>`;
  return `<section class="player" data-player="${id}" ${trace ? "data-run-trace" : ""} data-bars="${spec.bars.length}" aria-label="${escape(spec.title)}" tabindex="-1">
    <header class="player-head${lean ? " is-lean" : ""}">
      <div class="player-title"><h2>${escape(spec.title)}</h2>
    ${lean ? "" : settings}</div>${lean ? settings : ""}
      <div class="player-count" aria-live="off"${lean ? " hidden" : ""}><strong data-count-value></strong><span data-count-label></span><small data-count-detail></small></div>
    </header>
    <div class="player-bars">${spec.bars
      .map((bar) => {
        // A bar that is the next request against its window reads out what it fills, as the Context element does:
        // beside the bar in a lean film, in place of the total in any other.
        const usage = bar.context ? `<span class="ae-usage player-usage" data-bar-usage="${bar.key}"></span>` : "";
        return `<div class="player-bar${lean ? " is-side" : ""}${usage ? " has-usage" : ""}" data-bar-row="${bar.key}">
          <div class="player-bar-label"><span>${escape(bar.label)}</span>${
            usage && !lean ? usage : `<span data-bar-total="${bar.key}"${lean || usage ? " hidden" : ""}></span>`}</div>
          <div class="player-track${caches.has(bar.key) ? " can-cache" : ""}"><div class="player-segs" data-bar="${
            bar.key}"></div></div>${
            lean ? usage : ""}<div class="player-legend" data-bar-legend="${bar.key}"></div></div>`;
      })
      .join("")}</div>
    <div class="player-body">
      <div class="player-log-box">
        <ol class="player-log" data-log tabindex="0" aria-label="Events in this run">${logMarkup(run, at, trace)}</ol>
      </div>
      <aside class="player-panel" aria-live="polite">
        <div class="player-code${view ? " player-inspection" : ""}"><span class="label" data-code-title ${view ? "" : "hidden"}>${escape(view?.title)}</span><pre data-scroll-name="${escape(codeName(spec))}"><code>${codeMarkup(view?.code || run.code)}</code></pre>${sourceLink(spec)}</div>
        <div class="player-now" data-now></div>
        <div class="player-key" ${trace ? "hidden" : ""}>
          <span class="label">${trace ? "Completed phase" : "Key point"}</span><p data-key-point></p></div>
      </aside>
    </div>
    ${timelineMarkup(timelinePlan([{ name: spec.title, frames: run.events.length }]), 0, {
      // The transport every figure has, over a plain track: a film's events are not stages. The slider runs from
      // before the first event to the last, and the clock counts the events shown.
      marks: false, step: "event", label: "Position in the run", end: run.events.length - 1, max: run.events.length,
      classes: "player-controls", after: `<span class="player-seen">${glyph("eye")} shown to the user</span>`,
    })}
  </section>`;
}

function paintBar(box, segments, bar, animate) {
  const unnamed = [];
  const live = new Map([...box.children].filter((el) => !el.classList.contains("is-leaving")).map((el) => [el.dataset.id, el]));
  const fresh = [];
  let cursor = null;
  for (const segment of segments) {
    let el = live.get(String(segment.id));
    const replaced = el && el.dataset.label !== segment.label;
    const width = `${(segment.size / bar.capacity) * 100}%`;
    if (el) live.delete(String(segment.id));
    else {
      el = document.createElement("span");
      el.dataset.id = segment.id;
      el.style.width = animate ? "0%" : width;
      if (animate) {
        fresh.push([el, width]);
        el.classList.add("is-growing");
        setTimeout(() => el.classList.remove("is-growing"), 360);
      }
    }
    // A part not yet recorded is hatched. A part a provider read from its cache (Prompt Caching) keeps its color;
    // the bracket under the track, set below, marks the cached run. A system message is the system's color.
    el.className = `player-seg actor-${actorOf(segment.actor, segment.message?.role)}${segment.pending ? " is-pending" : ""}${el.classList.contains("is-growing") ? " is-growing" : ""}`;
    el.title = `${segment.label} · ${segment.size} ${bar.unit}${segment.size === 1 ? "" : "s"}${segment.pending ? " · not yet recorded" : ""}${segment.cached ? " · read from the cache" : ""}`;
    el.dataset.label = segment.label;
    // A part is named only when its name fits at the bar's width; its title always names it.
    el.textContent = namedInBar(segment, bar, box.clientWidth) ? segment.label : "";
    if (!el.textContent && !unnamed.some((s) => s.label === segment.label)) unnamed.push(segment);
    if (replaced && animate) el.animate(
      [{ opacity: 0.2, transform: "translateY(3px)" }, { opacity: 1, transform: "translateY(0)" }],
      { duration: 360, easing: "ease-out" },
    );
    if (!fresh.some(([item]) => item === el)) el.style.width = width;
    const want = cursor ? cursor.nextElementSibling : box.firstElementChild;
    if (want !== el) box.insertBefore(el, want);
    cursor = el;
  }
  for (const el of live.values()) {
    if (!animate) {
      el.remove();
      continue;
    }
    el.classList.add("is-leaving");
    el.textContent = "";
    el.style.width = "0%";
    setTimeout(() => el.remove(), 360);
  }
  if (fresh.length) requestAnimationFrame(() => requestAnimationFrame(() => fresh.forEach(([el, width]) => (el.style.width = width))));
  // The run of parts from the start that a provider read from its cache, bracketed under the track.
  const first = segments.findIndex((segment) => !segment.cached);
  const cached = segments.slice(0, first < 0 ? segments.length : first).reduce((sum, segment) => sum + segment.size, 0);
  const track = box.parentElement;
  track.classList.toggle("has-cache", cached > 0);
  if (cached) track.style.setProperty("--cached", `${(cached / bar.capacity) * 100}%`);
  else track.style.removeProperty("--cached");
  return unnamed;
}

// A part carries its name where the name fits in its share of the bar's width.
export const namedInBar = (segment, bar, width) =>
  (segment.size / bar.capacity) * width >= textWidth(segment.label) * 8 + 12;
// The parts of a bar too narrow for their names, once each, in the bar's order.
export function unnamedInBar(segments, bar, width) {
  const unnamed = [];
  for (const segment of segments)
    if (!namedInBar(segment, bar, width) && !unnamed.some((s) => s.label === segment.label)) unnamed.push(segment);
  return unnamed;
}

// A part too narrow for its name is named under the bar, in the bar's order.
function paintLegend(box, unnamed) {
  box.innerHTML = unnamed
    .map((s) => `<span class="actor-${actorOf(s.actor, s.message?.role)}"><i
      class="player-swatch${s.pending ? " is-pending" : ""}"></i>${escape(s.label)}</span>`)
    .join("");
}

// Every setting a film can be played under: each choice of each of its controls, with its defaults for the rest.
export function everySetting(spec) {
  return spec.controls.reduce((all, control) => all.flatMap((settings) =>
    control.options.map((option) => ({ ...settings, [control.key]: option.value }))), [{ ...spec.defaults }]);
}

// A bar's legend wraps where its names do not fit on one line, and a name longer than the line wraps under its own
// start, so every name is shown whole. It keeps, through every run its settings play, the height of the most lines
// any event gives it at this width, so no event and no change of setting moves what stands under it.
function reserveLegends(el, spec, runs) {
  for (const bar of spec.bars) {
    const legend = el.querySelector(`[data-bar-legend="${bar.key}"]`);
    const width = el.querySelector(`[data-bar="${bar.key}"]`).clientWidth;
    const shown = legend.innerHTML;
    legend.style.height = "auto";
    let tallest = 0;
    for (const event of runs.flatMap((run) => run.events)) {
      paintLegend(legend, unnamedInBar(event.bars[bar.key] || [], bar, width));
      tallest = Math.max(tallest, legend.offsetHeight);
    }
    legend.innerHTML = shown;
    legend.style.height = `${tallest}px`;
  }
}

export function stopPlayer() {
  if (active) clearTimeout(active.timer);
  active?.releaseFoot?.();
  active = null;
}

export function mountPlayer(root) {
  stopPlayer();
  const el = root.querySelector("[data-player]");
  if (!el) return;
  const id = el.dataset.player;
  const spec = films[id];
  const trace = el.hasAttribute("data-run-trace");
  const where = place(id);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let run = events(id, where.settings);
  const runs = everySetting(spec).map((settings) => events(id, settings));
  const player = { timer: 0, playing: false };
  active = player;
  const log = el.querySelector("[data-log]");

  // `follow` keeps the event shown in view on a phone (followEvent); it returns how long the new row waits for that.
  function show(at, { animate = false, follow = false } = {}) {
    const previous = where.at;
    where.at = Math.max(-1, Math.min(at, run.events.length - 1));
    const event = run.events[where.at];
    const preview = where.at < 0 && !trace;
    announceStage(el, run.phases[event?.phase ?? 0]?.title);
    for (const row of log.querySelectorAll(".player-row")) {
      const index = Number(row.dataset.at);
      row.hidden = !preview && index > where.at;
      const button = row.firstElementChild;
      if (index === where.at) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
      row.classList.toggle("is-new", animate && !reduced && index === where.at && index === previous + 1);
    }
    for (const head of log.querySelectorAll(".player-phase")) {
      head.hidden = !preview && Number(head.dataset.phaseFrom) > where.at;
      head.classList.toggle("is-later", !preview && Number(head.dataset.phaseReveal) > where.at);
    }
    log.classList.toggle("is-preview", preview);
    log.inert = where.at < 0;
    const current = log.querySelector(`.player-row[data-at="${where.at}"]`);
    // Where the log goes to show the current row, so that the page can follow the row to where it will stand.
    let logBy = 0;
    if (current) {
      const top = current.offsetTop - log.offsetTop;
      if (top + current.offsetHeight > log.scrollTop + log.clientHeight || top < log.scrollTop) {
        const to = Math.min(log.scrollHeight - log.clientHeight,
          Math.max(0, top + current.offsetHeight - log.clientHeight + 8));
        logBy = to - log.scrollTop;
        log.scrollTo({ top: to, behavior: animate && !reduced ? "smooth" : "instant" });
      }
    } else log.scrollTo({ top: 0, behavior: "instant" });

    // Before the first event the bars are as the film's `start` draws them, or empty.
    const shown = event || { bars: run.start ?? Object.fromEntries(spec.bars.map((bar) => [bar.key, []])),
      counter: run.events[0].counter };
    for (const bar of spec.bars) {
      const segments = shown.bars[bar.key] || [];
      const unnamed = paintBar(el.querySelector(`[data-bar="${bar.key}"]`), segments, bar, animate && !reduced);
      paintLegend(el.querySelector(`[data-bar-legend="${bar.key}"]`), unnamed);
      const sum = segments.reduce((total, s) => total + s.size, 0);
      if (bar.context) {
        const usage = el.querySelector(`[data-bar-usage="${bar.key}"]`);
        usage.innerHTML = usageMarkup(segments, bar);
        usage.classList.remove("is-warn", "is-over");
        if (usageTone(segments, bar)) usage.classList.add(usageTone(segments, bar));
        continue;
      }
      // A bar may say its own total, as a status bar counts states rather than adding sizes.
      el.querySelector(`[data-bar-total="${bar.key}"]`).textContent = bar.total
        ? bar.total(segments, event)
        : bar.unit === "message"
          ? `${sum} of ${bar.capacity} slots`
          : `${sum.toLocaleString("en-US")} / ${bar.capacity.toLocaleString("en-US")}`;
    }
    const counter = event ? event.counter : { value: "–", label: shown.counter.label, detail: "\u00a0" };
    el.querySelector("[data-count-value]").textContent = counter.value;
    el.querySelector(".player-count").classList.toggle("is-over", Boolean(counter.over));
    el.querySelector("[data-count-label]").textContent = counter.label;
    el.querySelector("[data-count-detail]").textContent = counter.detail;

    const now = el.querySelector("[data-now]");
    now.hidden = !event;
    if (event) {
      // A Run trace's panel says the whole label, wrapping where its row does (rowLabel), never inside a name.
      const label = `<code title="${escape(event.label)}">${
        trace ? rowLabel(event.label) : escape(event.label)}</code>`;
      // The panel names the event as its row does, and repeats a call's, an approval's or a child run's status.
      const actor = who(event, eventKind(event));
      const state = event.status ? status(event.status) : "";
      now.innerHTML = trace
        ? `<p><span class="player-now-head">${actor}<strong>${label}</strong>${state}</span>${escape(event.note)}</p>`
        : `<div class="player-now-head">${actor}${label}${state}</div><p>${escape(event.note)}</p>`;
    } else now.innerHTML = "";
    const view = event?.view || run.initialView;
    if (view) {
      el.querySelector(".player-code code").innerHTML = codeMarkup(view.code);
      el.querySelector("[data-code-title]").textContent = view.title;
    }
    for (const line of el.querySelectorAll(".player-line")) line.classList.toggle("is-current", Boolean(event) && Number(line.dataset.line) === (view ? view.line : event.line));
    const keyPoint = el.querySelector("[data-key-point]");
    if (trace) {
      let completed = event?.phase ?? -1;
      if (event && run.events[where.at + 1]?.phase === event.phase) completed -= 1;
      const phase = run.phases[completed];
      keyPoint.parentElement.hidden = !phase;
      keyPoint.innerHTML = phase ? `<strong>${escape(phase.title)}</strong> ${escape(phase.takeaway)}` : "";
    } else keyPoint.textContent = run.phases[event?.phase ?? 0].takeaway;
    const count = run.events.length;
    const input = el.querySelector('.player-controls input[type="range"]');
    input.max = String(count);
    input.value = String(where.at + 1);
    input.style.setProperty("--fill", `${((where.at + 1) / count) * 100}%`);
    // An event's label may stand on two lines in its row; the slider reads it out as one.
    input.setAttribute("aria-valuetext",
      event ? `${where.at + 1} of ${count}: ${event.label.replace(/\s+/g, " ")}` : `Not started, ${count} events`);
    timecode(el, where.at, count - 1);
    el.querySelector('[data-tw="frame-back"]').disabled = where.at < 0;
    el.querySelector('[data-tw="frame-next"]').disabled = where.at >= count - 1;
    const end = where.at === count - 1;
    playState(el.querySelector('[data-tw="play"]'), player.playing ? "pause" : end ? "replay" : "play");
    el.dataset.playing = String(Boolean(player.playing));
    keepRan(animate && !reduced ? "smooth" : "instant");
    edges();
    return follow && current ? followEvent(current, logBy) : 0;
  }

  // A film taller than the screen, as every one is on a phone, keeps the event it shows, its row and the panel's note
  // under the code's link, in the room its held foot leaves (roomFor), the note as the effect: the page glides there
  // as a lesson diagram's does, and the new row waits for it to arrive (`--player-wait`, player.css) (R7-01).
  let stopGlide = () => {};
  function followEvent(row, logBy) {
    stopGlide();
    stopGlide = () => {};
    const box = row.getBoundingClientRect(), note = el.querySelector("[data-now]").getBoundingClientRect();
    const boxes = [{ top: box.top - logBy, bottom: box.bottom - logBy }, ...(note.height ? [note] : [])];
    const to = roomFor(el, boxes, note.height ? [note] : []);
    const glide = to === null ? { wait: 0, stop: () => {} } : glidePage(to, { on: el, instant: reduced });
    stopGlide = glide.stop;
    el.style.setProperty("--player-wait", `${glide.wait}ms`);
    return glide.wait;
  }

  // The code gives up height to the note and the key point (player.css), and its own box scrolls to the line that
  // ran once both are written, and again whenever the box changes height, so the line stands clear of the box's
  // faded edges (showLines); the panel and the page stay where they are.
  function keepRan(behavior) {
    const pre = el.querySelector(".player-code pre");
    const ran = pre.querySelector(".player-line.is-current");
    if (!ran) return;
    const origin = pre.getBoundingClientRect().top + pre.clientTop - pre.scrollTop;
    const top = ran.getBoundingClientRect().top - origin;
    const tops = [...pre.querySelectorAll(".player-line")].map((line) => line.getBoundingClientRect().top - origin);
    const to = showLines({ top, bottom: top + ran.offsetHeight, tops, at: pre.scrollTop, height: pre.clientHeight,
      max: pre.scrollHeight - pre.clientHeight, fade: CODE_FADE });
    if (to !== null) pre.scrollTo({ top: to, behavior });
  }
  const codeHeight = new ResizeObserver(() => {
    if (active !== player || !el.isConnected) return codeHeight.disconnect();
    keepRan("instant");
  });
  codeHeight.observe(el.querySelector(".player-code pre"));

  // The panel, the log and the code's box keep their height. Where what one holds is taller, it scrolls, and the edge
  // past which there is more fades (player.css), as a figure that scrolls inside its card does: so a row or a line
  // scrolled past is never cut through its text at the edge.
  const panel = el.querySelector(".player-panel");
  function edges() {
    for (const box of [panel, log, el.querySelector(".player-code pre")].filter(Boolean)) markEdges(box);
  }
  panel.addEventListener("scroll", edges, { passive: true });
  log.addEventListener("scroll", edges, { passive: true });
  // The code's box is drawn anew with each view, so its scrolls are heard as they pass through the player.
  el.addEventListener("scroll", (event) => { if (event.target.matches?.(".player-code pre")) edges(); },
    { passive: true, capture: true });

  function pause() {
    player.playing = false;
    clearTimeout(player.timer);
    show(where.at);
  }

  function tick() {
    if (active !== player || !el.isConnected) return;
    if (where.at >= run.events.length - 1) return pause();
    const wait = show(where.at + 1, { animate: true, follow: true });
    const next = run.events[where.at + 1];
    if (!next) return pause();
    // A short rest before a new phase, so its first event does not arrive with the last one.
    const current = run.events[where.at];
    const endOfPhase = next.phase !== current.phase;
    const text = trace ? current.note + (endOfPhase ? " " + run.phases[current.phase].takeaway : "") : "";
    const hold = trace ? Math.max(1800, readingWords(text) * 160) : STEP_MS;
    player.timer = setTimeout(tick, wait + hold + (endOfPhase ? PHASE_MS : 0));
  }

  function play() {
    if (where.at >= run.events.length - 1) show(-1);
    player.playing = true;
    clearTimeout(player.timer);
    tick();
  }

  function step(delta) {
    player.playing = false;
    clearTimeout(player.timer);
    show(where.at + delta, { animate: delta > 0, follow: true });
  }

  // The slider stands on the events shown: 0 before the first, and the count at the last. A drag passes many events,
  // so the page follows once, to the event it is let go at.
  const slider = el.querySelector('.player-controls input[type="range"]');
  slider.addEventListener("input", (event) => {
    player.playing = false;
    clearTimeout(player.timer);
    show(Number(event.target.value) - 1);
  });
  slider.addEventListener("change", () => show(where.at, { follow: true }));
  el.addEventListener("click", (event) => {
    const transport = event.target.closest("[data-tw]");
    if (transport) {
      const action = transport.dataset.tw;
      if (action === "play") (player.playing ? pause : play)();
      else if (action === "frame-back") step(-1);
      else if (action === "frame-next") step(1);
      return;
    }
    const button = event.target.closest("[data-p]");
    if (!button) return;
    const action = button.dataset.p;
    if (action === "play") play();
    else if (action === "jump") {
      player.playing = false;
      clearTimeout(player.timer);
      show(Number(button.dataset.at), { follow: true });
    } else if (action === "set") {
      const current = run.events[where.at];
      const phase = current && run.phases[current.phase].title;
      const phaseStep = current && run.events.filter((e) => e.phase === current.phase).indexOf(current);
      where.settings[button.dataset.key] = JSON.parse(button.dataset.value);
      for (const option of button.parentElement.children) option.setAttribute("aria-pressed", String(option === button));
      clearTimeout(player.timer);
      run = events(id, where.settings);
      log.innerHTML = logMarkup(run, -1, trace);
      el.querySelector(".player-code code").innerHTML = codeMarkup(run.code);
      if (spec.replayOnChange === false && current) {
        player.playing = false;
        const matches = run.events.filter((e) => run.phases[e.phase].title === phase);
        const next = matches[Math.min(phaseStep, matches.length - 1)];
        show(run.events.indexOf(next), { animate: true, follow: true });
        return;
      }
      where.at = -1;
      play();
    }
  });
  el.addEventListener("keydown", (event) => {
    if (event.target.closest("input, select, textarea")) return;
    if (event.key === "ArrowRight") step(1);
    else if (event.key === "ArrowLeft") step(-1);
    else if (event.key === " " && !event.target.closest("button")) (player.playing ? pause : play)();
    else return;
    event.preventDefault();
  });
  // The legends keep their height at each width the player takes.
  let reservedFor = el.clientWidth;
  const sizing = new ResizeObserver(() => {
    if (active !== player || !el.isConnected) return sizing.disconnect();
    if (el.clientWidth === reservedFor) return;
    reservedFor = el.clientWidth;
    reserveLegends(el, spec, runs);
    show(where.at);
  });
  sizing.observe(el);
  // A film taller than the screen, as every one is on a phone, keeps its transport at the screen's foot.
  player.releaseFoot = holdFoot(el);
  reserveLegends(el, spec, runs);
  // Names are measured in the book's own fonts, which may arrive after the player is drawn: it is drawn again once
  // they have, where they are loading.
  afterFonts(() => {
    if (active !== player || !el.isConnected) return;
    reserveLegends(el, spec, runs);
    show(where.at);
  });
  show(where.at);
}
