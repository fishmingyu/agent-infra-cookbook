// Shared timeline for authored lesson frames. A lesson chooses its own reading pace.
import { wordBreaks } from "./text.mjs";

const escape = value => String(value).replace(/[&<>"']/g,
  char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

// A figure's stage fits the card it stands in: a card narrower than the stage scales it to the card's width. Where
// that would leave its words too small to read, it stops and scrolls inside the card instead: on a phone at `least`,
// and above a phone at `above`, LEAST_ZOOM by default, at which a stage's smallest words, set at 13px (`--text-xs`),
// stand at 11px on the screen.
export const PHONE_QUERY = "(max-width: 600px)";
export const LEAST_ZOOM = 11 / 13;
export function stageZoom(room, width, phone, least = 0.8, above = LEAST_ZOOM) {
  const fit = width > 0 ? Math.min(1, room / width) : 1;
  return Math.max(phone ? least : above, fit);
}
// Above a phone a stage also shrinks so that its whole figure shows in one window, and the page need not move while it
// plays: `over` is how far the figure, its stage `height` tall at its own size and drawn at `zoom`, passes the room.
// One that would pass it even at LEAST_ZOOM keeps its size, and its foot is held instead (holdFoot).
export function windowZoom(zoom, height, over) {
  const fit = zoom - Math.max(0, over) / height;
  return fit >= LEAST_ZOOM ? fit : zoom;
}

export function timelinePlan(stages, { frameMs = 900 } = {}) {
  const offsets = stages.map((_, index) => stages.slice(0, index).reduce((sum, stage) => sum + stage.frames, 0));
  return { stages, offsets, end: offsets.at(-1) + stages.at(-1).frames - 1, frameMs };
}

export function timelineFrame(plan, position) {
  const index = Math.max(0, Math.min(plan.end, position));
  const stage = plan.offsets.findLastIndex(offset => offset <= index);
  return { stage, frame: index - plan.offsets[stage] };
}

// Each stage occupies the same track length, regardless of how many frames it contains.
export function timelinePosition(plan, position) {
  if (plan.end === 0) return 0;
  if (position >= plan.end) return plan.stages.length * 100;
  const { stage, frame } = timelineFrame(plan, position);
  const intervals = plan.stages[stage].frames - (stage === plan.stages.length - 1 ? 1 : 0);
  return (stage + frame / Math.max(1, intervals)) * 100;
}

// The frame drawn nearest a place on the track. A stage's dot stands where its first frame is drawn, and a press on
// the dot lands on that frame: the track reads a press by its pixel, so a press on the dot's center or its left half
// reads just short of the stage, which is nearer the stage's first frame than the last frame of the stage before.
export function timelineSeek(plan, value) {
  let nearest = 0;
  for (let frame = 1; frame <= plan.end; frame++)
    if (Math.abs(timelinePosition(plan, frame) - value) < Math.abs(timelinePosition(plan, nearest) - value)) nearest = frame;
  return nearest;
}

export const stepIcon = next => `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="${next ? "M12 3v10M4 4l4 4-4 4" : "M4 3v10M12 4 8 8l4 4"}"/></svg>`;

// The frame the figure stands on, and the last, as a clock reads: two digits each, so the readout keeps its width.
const frameCount = (at, end) => `${String(at + 1).padStart(2, "0")}<span>/${String(end + 1).padStart(2, "0")}</span>`;
export function timecode(root, at, end) {
  const output = root.querySelector("[data-timecode]");
  if (output) output.innerHTML = frameCount(at, end);
}

/** What a figure's slider says of where it stands: the stage, the sentence the frame shows and the frame, counted
 *  along the whole figure, as "Refuse: The model proposes a command. 1 of 14". */
export const positionText = (stage, sentence, at, end) => `${stage}: ${sentence} ${at + 1} of ${end + 1}`;

// How long Play's first move waits once it is pressed: what is left of the sentence's `hold` ms, where the reader came to
// the figure at `shownAt`, and never less than START_MS, in which the eye goes from the button to the picture. All of
// it is left for a reader who presses Play on reaching the figure, or before (`shownAt` is Infinity).
const START_MS = 1000;
export const waitLeft = (hold, shownAt) =>
  Math.max(Math.min(hold, START_MS), hold - Math.max(0, performance.now() - shownAt));
// Calls `seen` once, when the reader first comes to `figure`: the screen shows 80% of it, or of what it can hold of one
// taller than the screen. A page opens with the top of its figure in view, and the held foot its sentence, under the
// heading the reader is still on. Returns a function that stops watching.
const COME_TO = 0.8;
export function watchSeen(figure, seen) {
  const watch = new IntersectionObserver((entries) => {
    const { intersectionRect, boundingClientRect } = entries.at(-1);
    if (!intersectionRect.height
      || intersectionRect.height < COME_TO * Math.min(boundingClientRect.height, innerHeight)) return;
    watch.disconnect();
    seen();
  }, { threshold: Array.from({ length: 21 }, (_, n) => n / 20) });
  watch.observe(figure);
  return () => watch.disconnect();
}

// Play's three words stand in one cell, the two not said unseen, so the button is as wide as the widest and the
// clock and the track beside it never move when Play turns into Pause or Replay. `playState` says which it is.
export const PLAY_WORDS = { play: "Play", pause: "Pause", replay: "Replay" };
export const playButton = (state = "play", extra = "") =>
  `<button type="button" class="button primary tw-play" data-tw="play" data-state="${state}"${extra}>${
    Object.entries(PLAY_WORDS).map(([key, word]) => `<span data-play="${key}">${word}</span>`).join("")}</button>`;
/** Shows `state`, one of play, pause and replay, on a Play button drawn by `playButton`. */
export function playState(button, state) {
  if (button && button.dataset.state !== state) button.dataset.state = state;
}

/** Every figure's transport: back, Play and next, then the clock, the frame shown and the last. `step` names what
 *  the circles step by, a frame or an event; `counter: false` leaves the clock out, as a place's controls do; `stage`,
 *  where it is given, is the name of the stage shown, beside the clock, which a phone shows, its track out of view. */
export function transportMarkup({ end = 0, step = "frame", counter = true, stage = null } = {}) {
  return `<div class="flow-transport">
      <button type="button" class="button secondary" data-tw="frame-back" aria-label="Previous ${step}"
        title="Previous ${step}">${stepIcon(false)}</button>
      ${playButton()}
      <button type="button" class="button secondary" data-tw="frame-next" aria-label="Next ${step}"
        title="Next ${step}">${stepIcon(true)}</button>${counter ? `
      <output class="flow-timecode" data-timecode aria-hidden="true">${frameCount(0, end)}</output>` : ""}${
      stage === null ? "" : `<span class="flow-stage-name" data-stage-name aria-hidden="true">${
        wordBreaks(escape(stage))}</span>`}
    </div>`;
}

/** The transport beside the track. Each stage of the plan is marked on the track, its number and name under it;
 *  `marks: false` leaves the track plain, as a film's is, whose events are not stages. */
export function timelineMarkup(plan, currentStage = 0, { marks = true, step = "frame",
  label = "Playback position", end = plan.end ?? 0, max = plan.stages.length * 100, classes = "", after = "",
  named = false } = {}) {
  const stages = marks ? plan.stages : [];
  return `<footer class="tw-controls flow-timeline${marks ? "" : " is-plain"}${classes ? ` ${classes}` : ""}">
    ${transportMarkup({ end, step, stage: named ? plan.stages[currentStage]?.name ?? "" : null })}
    <div class="flow-scrubber">
      ${marks ? `<svg class="flow-timeline-guides" aria-hidden="true">${stages.map((_, index) =>
        `<path data-time-guide="${index}"/>`).join("")}</svg>` : ""}
      <div class="flow-track"><input type="range" min="0" max="${max}" value="0" step="${marks ? "any" : 1}"
        aria-label="${escape(label)}"/>
        ${marks ? `<div class="flow-marker-rail" aria-hidden="true">${stages.map((_, index) =>
          `<span class="flow-time-mark" data-time-mark="${index}" style="--at:${index / stages.length * 100}%"></span>`).join("")}</div>` : ""}
      </div>
      ${marks ? `<div class="flow-checkpoints" style="--tw-count:${stages.length}">${stages.map((stage, index) =>
        `<button type="button" data-tw-stage="${index}" aria-current="${index === currentStage ? "step" : "false"}"
          style="--point:${index / stages.length}"><b>${index + 1}</b><strong>${escape(stage.name)}</strong>
        </button>`).join("")}<p class="flow-stage-now" aria-hidden="true">${escape(stages[currentStage]?.name ?? "")}</p></div>` : ""}
    </div>${after}
  </footer>`;
}

// The least room between two stage names that stand under their numbers: closer than this, two names read as one
// phrase ("Cut and save Search"), so the numbers stand alone instead.
export const NAME_GAP = 12;

// Where a figure's stage names stand, from what its track measures. Each number and its name stand on one line while
// every button ends 4px before the next one starts and the last ends inside the track: `buttons` are their [left,
// right] so drawn, and `end` is the track's right edge.
export const namesCrowd = (buttons, end) => buttons.some(([left], index) => index > 0 && buttons[index - 1][1] + 4 > left)
  || buttons.at(-1)[1] > end + 1;
// Stood under their numbers, the names are each on one line: one is cut where it is wider than its button's room, so
// would wrap or run past its button, or stands within NAME_GAP of the next. `names` are { left, right, room } so drawn,
// on one line however long. A cut name sends every name off, and the numbers stand alone.
export const namesCut = (names) => names.some(({ left, right, room }, index) => right - left > room + 1
  || (index > 0 && names[index - 1].right + NAME_GAP > left));

// Stage labels sit directly below their marks; guides connect the dot to its numbered label.
export function mountTimelineGuides(root) {
  const panel = root.querySelector(".flow-scrubber");
  const svg = panel?.querySelector(".flow-timeline-guides");
  if (!svg) return () => {};
  const marks = [...panel.querySelectorAll("[data-time-mark]")];
  const numbers = [...panel.querySelectorAll("[data-tw-stage] > b")];
  const track = panel.querySelector(".flow-checkpoints");
  const stages = [...track.querySelectorAll("[data-tw-stage]")];
  const now = track.querySelector(".flow-stage-now");
  // A stage's number and name stand on one line while every name ends before the next number; where one would not,
  // every name stands under its number, on one line. Where a name would then be wider than its button or stand closer
  // than 12px to the next, the numbers stand alone and the current stage's name stands whole under its own number: a
  // name is whole on one line or not shown, so none wraps in any figure. Each button keeps its name for a screen
  // reader, and on hover once it is not shown.
  function fit() {
    track.classList.remove("is-stacked", "is-numbered");
    const box = (node) => node.getBoundingClientRect();
    const crowded = namesCrowd(stages.map((stage) => [box(stage).left, box(stage).right]), box(track).right);
    track.classList.toggle("is-stacked", crowded);
    const cut = crowded && namesCut(stages.map((stage) => {
      const name = stage.querySelector("strong"), style = getComputedStyle(stage);
      const room = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const { left, width } = box(name);
      return { left, right: left + Math.max(width, name.scrollWidth), room };
    }));
    track.classList.toggle("is-numbered", cut);
    for (const stage of stages) {
      if (cut) stage.title = stage.querySelector("strong").textContent;
      else stage.removeAttribute("title");
    }
  }
  // The current stage's name starts under its own number, as the first stage's does when names stack, and stays
  // inside the track: a later one ends at the track's end, and one wider than the track reaches left from there.
  function name() {
    const current = stages.find((stage) => stage.getAttribute("aria-current") === "step");
    now.textContent = current ? current.querySelector("strong").textContent : "";
    if (!current || !track.classList.contains("is-numbered")) return;
    const at = current.querySelector("b").getBoundingClientRect().left - track.getBoundingClientRect().left;
    now.style.left = `${Math.min(Math.max(at, 0), track.clientWidth - now.offsetWidth)}px`;
  }
  // The guides are read whole before any is drawn, so the panel is laid out once for them. They are first drawn as the
  // panel is first laid out, before it is painted, and again only where its size has changed.
  let drawnAt = "";
  function draw() {
    fit();
    name();
    const bounds = panel.getBoundingClientRect();
    drawnAt = `${bounds.width} ${bounds.height}`;
    const guides = marks.map((mark, index) => {
      const from = mark.getBoundingClientRect(), to = numbers[index].getBoundingClientRect();
      const x1 = from.left + from.width / 2 - bounds.left, y1 = from.bottom - bounds.top;
      const x2 = to.left + to.width / 2 - bounds.left, y2 = to.top - bounds.top;
      return `M${x1} ${y1}L${x2} ${y2}`;
    });
    svg.setAttribute("viewBox", `0 0 ${bounds.width} ${bounds.height}`);
    guides.forEach((guide, index) => svg.querySelector(`[data-time-guide="${index}"]`).setAttribute("d", guide));
  }
  const resize = new ResizeObserver(() => {
    const { width, height } = panel.getBoundingClientRect();
    if (`${width} ${height}` !== drawnAt) draw();
  });
  resize.observe(panel);
  const watch = new MutationObserver(name);
  for (const stage of stages) watch.observe(stage, { attributes: true, attributeFilter: ["aria-current"] });
  return () => {
    resize.disconnect();
    watch.disconnect();
  };
}

// A figure taller than the screen, as a lesson diagram of places is on a phone, keeps its foot, the sentence over the
// controls (`.figure-foot`; the controls alone, or a figure's caption over them), at the screen's foot while any of
// it shows (`is-tall`, tools-walkthrough.css), so Pause and what is happening stay in view wherever the reader has
// scrolled to. The two stand as one, so the controls never cover the sentence. On a phone the held foot is the
// sentence and the transport's one row: what stands under that row, the track and the stages' names, hangs past the
// screen's foot (`--foot-hung`, `footHung`) and comes into view with the figure's own foot, so the foot covers as
// little of the figure as it can (`--foot-held` is how tall it stands). Returns a function that stops watching.
export const isTall = (height, screen, header) => height > screen - header;
// How much of a foot that ends at `bottom` hangs past the screen's foot, where its transport's row ends at `row`: all
// of it but the `gap` under the row, as the band's own room over the row.
export const footHung = (bottom, row, gap = 12) => Math.max(0, Math.round(bottom - row - gap));
// How far the page goes so that a figure, `top` to `bottom` on the screen, stands in view as the keyboard's focus
// comes into it: whole, `margin` under the `header` or `margin` over the `screen`'s foot, whichever moves it less;
// or, taller than that room, its top `margin` under the header, so its stage stands over its held foot. Null where it
// already stands so.
export function figureInView({ top, bottom }, { header, screen, margin = 8 }) {
  const [low, high] = [header + margin, screen - margin];
  const by = bottom - top > high - low ? top - low : Math.min(top - low, Math.max(bottom - high, 0));
  return Math.abs(by) < 1 ? null : Math.round(by);
}
export const headerHeight = () =>
  parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height")) || 0;
// The keyboard's focus brings its figure into view (`figureInView`): a figure that fits the screen stands whole while
// the focus is in it, and a taller one shows its top as the focus comes into it from outside (`enters`). The browser
// centers a stop it focuses, and a flow figure's first stop, Play at its foot, left the figure's top under the header
// for the whole of its play (R10-01).
function showFigure(el, enters) {
  const figure = (el.closest(".figure-block") ?? el).getBoundingClientRect();
  const room = { header: headerHeight(), screen: innerHeight };
  const by = (enters || figure.height <= room.screen - room.header - 16) && figureInView(figure, room);
  if (by) scrollTo({ top: Math.max(0, scrollY + by), behavior: "instant" });
}
// A figure that holds no foot, as Updates & Expiry's week, comes into view as the keyboard's focus moves in it all
// the same. Returns a function that stops it.
export function focusShows(el) {
  let frame = 0, entering = false;
  const focused = ({ target, relatedTarget }) => {
    entering ||= !el.contains(relatedTarget);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const enters = entering;
      entering = false;
      if (target.matches(":focus-visible")) showFigure(el, enters);
    });
  };
  el.addEventListener("focusin", focused);
  return () => {
    cancelAnimationFrame(frame);
    el.removeEventListener("focusin", focused);
  };
}
export function holdFoot(el) {
  const foot = el.querySelector(":scope > :is(.figure-foot, .tw-controls)");
  if (!foot) return focusShows(el);
  const phone = matchMedia(PHONE_QUERY);
  // Everything is read before anything is written, so the figure is laid out once; holding the foot changes where it
  // stands, not how tall it is. The two lengths are written only as they change, each where it is read: how far the
  // foot hangs on the foot, and how tall it stands on the figure, and neither is inherited (tools-walkthrough.css), so
  // a write restyles no node of the scene. The figure is first measured as it is first laid out, before it is
  // painted (`sizes`).
  const measure = () => {
    const tall = isTall(el.offsetHeight, innerHeight, headerHeight());
    const row = foot.querySelector(".flow-transport");
    const hung = tall && phone.matches && row
      ? footHung(foot.getBoundingClientRect().bottom, row.getBoundingClientRect().bottom) : 0;
    const held = foot.offsetHeight - hung;
    el.classList.toggle("is-tall", tall);
    for (const [node, name, length] of [[foot, "--foot-hung", hung], [el, "--foot-held", held]])
      if (node.style.getPropertyValue(name) !== `${length}px`) node.style.setProperty(name, `${length}px`);
  };
  // At a new width the stage and its labels have just fitted themselves. Read their final heights before
  // paint, then resume watching next frame, so their changes cannot resize an observed ancestor in this pass.
  let width = -1, resume = 0;
  const sizes = new ResizeObserver(() => {
    const next = foot.offsetWidth;
    measure();
    if (next === width) return;
    width = next;
    sizes.disconnect();
    resume = requestAnimationFrame(watch);
  });
  function watch() {
    sizes.observe(el);
    sizes.observe(foot);
  }
  watch();
  addEventListener("resize", measure);
  phone.addEventListener("change", measure);
  // The keyboard's focus on what the held foot or the header covers, as a film's row or a card on a stage, brings it
  // into the room the foot leaves (roomFor), once the browser has scrolled it into the screen, so a focused control
  // is never hidden (WCAG 2.4.11). Focus in the foot raises the whole foot instead (tools-walkthrough.css).
  // A stop taller than that room, as a flow's stage is on a small phone, lets the foot go while it has the focus
  // (`is-foot-free`), so the stop's ring stands whole on the screen; the foot holds again as the focus leaves it.
  // Before all that, the keyboard's focus brings the figure into view (showFigure).
  let frame = 0, entering = false;
  const focused = ({ target, relatedTarget }) => {
    entering ||= !el.contains(relatedTarget);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      el.classList.remove("is-foot-free");
      const enters = entering;
      entering = false;
      if (!target.matches(":focus-visible")) return;
      showFigure(el, enters);
      if (target === el || foot.contains(target)) return;
      const box = target.getBoundingClientRect();
      const held = parseFloat(el.style.getPropertyValue("--foot-held")) || 0;
      el.classList.toggle("is-foot-free", el.classList.contains("is-tall")
        && box.height > innerHeight - headerHeight() - held - FOOT_FADE - 24);
      const to = roomFor(el, [box]);
      if (to !== null) scrollTo({ top: to, behavior: "instant" });
    });
  };
  const left = ({ relatedTarget }) => { if (!el.contains(relatedTarget)) el.classList.remove("is-foot-free"); };
  el.addEventListener("focusin", focused);
  el.addEventListener("focusout", left);
  return () => {
    sizes.disconnect();
    cancelAnimationFrame(resume);
    cancelAnimationFrame(frame);
    el.removeEventListener("focusin", focused);
    el.removeEventListener("focusout", left);
    removeEventListener("resize", measure);
    phone.removeEventListener("change", measure);
  };
}

// Where the page goes so that what a frame changes, `span`, its top and bottom on the screen, stands in the room a held
// foot leaves: from `above`, the header's foot, to `below`, the top of the held foot and its fade, `margin` in from
// each. Null where it already does; else how far the page scrolls, as little as it must. The things the frame says its
// sentence is about (`lead`, their top and bottom) stand there with it, as the system prompt the frame leaves as it was
// over the summary it brings, and alone where the two do not fit together, over the rows the change ends on: of every
// stop that holds them, the one that cuts the fewest of the things the stage shows (`rows`), then shows the most of
// what the frame brings. Where it names none, or they do not fit, and the span is taller than the room, the frame's
// effect (`end`: where its pills land, what its cascade changes
// last) does, with as much of the rest as the room holds, as a stage that scrolls sideways ends on it; where that is
// taller too, what the frame marks with what it brings into view unmarked and the parts it names (`adds`), as an
// Orchestration overview's pill for a worker's turn over the row the turn adds to a panel; then what it marks (`marks`:
// the rows it adds, marks or lights) with what it brings (`brings`, each thing's top and bottom: what it shows that was
// not shown or stood elsewhere, marks as it was not, or names); then what it brings alone, as a message that lands in
// Context and in Session while a gauge far over them only loses its light; then what it marks alone, as a phone's stage
// that stacks its panels under the overview keeps the rows its sentence names. With none of them fitting, the lowest of
// the places it brings things to that fit together stand in the room (`places`), as the rows a call adds to Context
// under the file it wrote far above them; where the lowest place is too tall alone, the lowest of its things that fit
// together do, as the last seven of the nine parts of Prompt Caching's sixth request on a phone; and else the span's
// top stands at the room's top, so what a frame starts with shows. `rowsAim` also says what the stop keeps in the room,
// `aim`.
// The page never stops with a thing the frame changes (`shown`, each one that shows once it has, or what it brings
// where that is not given) cut in two by the header, nor with one it brings cut by the foot's fade, nor, where it
// moves, with a name (`names`, each one's top and bottom: a tile, a part's name) cut by the header. One the header
// cuts stands whole under it or is gone above it, and one the fade cuts stands whole over it, so the page goes no
// farther than what it cuts is tall, and never out of `reach`, the least and the most it can move. Of those stops
// that still keep the aim in the room, it takes the one that cuts the fewest, then shows the most of them whole,
// then is nearest, as a pill for a worker's turn 12px under the header stands whole once the page stops that much
// short, and a gauge that only dims keeps its label clear of the header. With none better it stops where it went.
export const PLACE_GAP = 72;
const extentOf = (list) => [Math.min(...list.map(([top]) => top)), Math.max(...list.map(([, bottom]) => bottom))];
// The places a frame brings things to, top to bottom: those within `gap` of one another stand in one place, as a
// panel's rows do, and a part's pill and a panel's rows far under it in two. With a gap of -1 each thing is a place of
// its own, and only those that overlap by more than a pixel are one.
const places = (boxes, gap = PLACE_GAP) => [...boxes].sort((a, b) => a[0] - b[0]).reduce((runs, [top, bottom]) => {
  const last = runs[runs.length - 1];
  if (last && top - last[1] <= gap) last[1] = Math.max(last[1], bottom);
  else runs.push([top, bottom]);
  return runs;
}, []);
export function rowsAim({ span: [top, bottom], end = null, adds = null, marks = null, brings = null, shown = null,
  lead = null, rows = null }, { above, below, margin = 12, names = [], reach = [-Infinity, Infinity] }) {
  const [low, high] = [above + margin, below - margin], each = brings ?? [];
  const fits = (target) => target && target[1] - target[0] <= high - low;
  const into = ([from, to]) => (from >= low && to <= high ? null : from < low ? Math.round(from - low) : Math.round(to - high));
  const brought = each.length ? extentOf(each) : null;
  const led = lead && [extentOf([[top, bottom], lead]), lead].find(fits);
  const both = marks && brought && extentOf([marks, brought]);
  let aim = led || [[top, bottom], end, adds, both, brought, marks].find(fits);
  const lowest = (runs) => runs.map(([from]) => [from, runs[runs.length - 1][1]]).find(fits);
  const whole = led ? rows : shown ?? each;
  aim ??= lowest(places(each)) ?? lowest(places(each, -1));
  const by = aim ? into(aim) : top >= low && top <= low + 1 ? null : Math.round(top - low);
  aim ??= [top, top];
  const cut = (edge, move) => ([from, till]) => from - move < edge - 1 && till - move > edge + 1;
  const under = (move) => [...whole, ...names].filter(cut(above, move));
  const over = (move) => (led ? rows : each).filter(cut(below, move));
  const start = Math.max(reach[0], Math.min(reach[1], by ?? 0));
  if (by === null && !led && !under(0).some((box) => whole.includes(box)) && !over(0).length) return { by, aim };
  const holds = (move) => move >= reach[0] && move <= reach[1]
    && aim[0] - move >= above - 1 && aim[1] - move <= below + 1;
  const clears = (move) => [...under(move).flatMap(([from, till]) => [from - above, till - above]),
    ...over(move).map(([, till]) => till - below)].map(Math.round).filter(holds);
  // A stop that clears one thing may cut the next, so the search goes on from it, three times at most.
  let stops = [start];
  for (let round = 0; round < 3; round++) stops = [...new Set([...stops, ...stops.flatMap(clears)])];
  if (led) for (let move = Math.ceil(aim[1] - below); move <= aim[0] - above; move++) if (holds(move)) stops.push(move);
  const score = (move) => [under(move).length + over(move).length,
    -(led ? each : [...whole, ...names]).filter(([from, till]) => from - move >= above - 1 && till - move <= below + 1)
      .length,
    Math.abs(move - start)];
  const better = (a, b) => { const [x, y] = [score(a), score(b)], at = x.findIndex((value, n) => value !== y[n]);
    return at >= 0 && x[at] < y[at]; };
  const best = stops.reduce((best, move) => (better(move, best) ? move : best), start);
  return { by: best || null, aim };
}
export const rowsFocus = (targets, room) => rowsAim(targets, room).by;

// A figure taller than the screen that holds its foot (`is-tall`) keeps what a frame changes in the room the foot
// leaves, as a stage that scrolls inside its card keeps it between its edges: `boxes` are the screen's boxes of what
// the frame changes, `ends` those of its effect, `marks` those it marks, `adds` those it marks, brings into view or
// names, `brings` each thing it brings, `shown` each it changes, `lead` those its sentence is about and `rows` each
// thing the stage shows where the frame says which those are. Returns where the page goes (rowsAim), or null
// where it stays: the figure is not tall, stands off the screen, or already shows them. A foot the keyboard's focus
// has raised holds its whole height. `from` is where the
// page stands when it goes, as a frame's moves that follow one another are shown in turn: the boxes, measured where the
// page stands now, are taken as they will stand there. A tile or a part's name (`NAMED`) is one of the names the stop
// never leaves half under the header (rowsAim).
const extent = boxes => [Math.min(...boxes.map(box => box.top)), Math.max(...boxes.map(box => box.bottom))];
export function roomFor(el, boxes, ends = [], from = scrollY, marks = [], adds = [], brings = [],
  shown = null, lead = null, rows = null) {
  if (!el.classList.contains("is-tall") || !boxes.length) return null;
  const figure = el.getBoundingClientRect();
  if (figure.bottom <= 0 || figure.top >= innerHeight) return null;
  const raised = el.querySelector(":scope > :is(.figure-foot, .tw-controls):has(:focus-visible)");
  const held = raised ? raised.offsetHeight : parseFloat(el.style.getPropertyValue("--foot-held")) || 0;
  const there = list => extent(list.map(box => ({ top: box.top - from + scrollY,
    bottom: box.bottom - from + scrollY })));
  // A foot let go (`is-foot-free`, holdFoot) leaves the whole screen under the header.
  const below = el.classList.contains("is-foot-free") ? innerHeight : innerHeight - held - FOOT_FADE;
  const some = list => (list.length ? there(list) : null);
  const names = [...el.querySelectorAll(NAMED)].map((node) => there([node.getBoundingClientRect()]));
  const most = document.documentElement.scrollHeight - innerHeight;
  const { by } = rowsAim({ span: there(boxes), end: some(ends), adds: some(adds), marks: some(marks),
    brings: brings.map((box) => there([box])), shown: shown?.map((box) => there([box])),
    lead: lead && there([lead]), rows: rows?.map((box) => there([box])) },
  { above: headerHeight(), below, names, reach: [-from, most - from] });
  return by === null ? null : from + by;
}
// The names a page's stop never leaves cut in two by the header: a figure's tiles, whether they stand over its stage
// or are placed in it, and its parts' names (flow.mjs).
const NAMED = ".flow-metrics > .flow-metric, .flow-part :is(.flow-name, .flow-label, .flow-store-label)";
// The fade over a held foot's top (tools-walkthrough.css).
export const FOOT_FADE = 16;

// A figure says which of its stages it shows, by name, so that the code card under it can mark the lines that stage
// runs. It says so again only when the stage changes; `data-figure-stage` keeps the latest for a card mounted later.
export function announceStage(el, name) {
  if (!name || el.dataset.figureStage === name) return;
  el.dataset.figureStage = name;
  el.dispatchEvent(new CustomEvent("figure-stage", { bubbles: true, detail: { name } }));
}
