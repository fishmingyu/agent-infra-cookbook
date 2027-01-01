import { markEdges } from "./edges.mjs";
import { lessonDiagrams } from "./lesson-diagram-content.mjs";
import { FRAME_MS, mountDiagramMotion } from "./lesson-diagram-motion.mjs";
import { glideFor, glidePage, MOTION, panAlong, panStops } from "./figure-motion.mjs";
import { lessonDiagramScene } from "./lesson-diagram-scenes.mjs";
import { afterFonts, emphasis, plain, readingWords } from "./text.mjs";
import { announceStage, holdFoot, mountTimelineGuides, PHONE_QUERY, playState, positionText, roomFor, stageZoom,
  timecode, timelineFrame, timelineMarkup, timelinePlan, timelinePosition, timelineSeek } from "./timeline.mjs";

const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const positions = new Map();
const planFor = diagram => timelinePlan(diagram.stages.map(stage => ({
  name: stage.name, frames: stage.frames.length,
})), { frameMs: diagram.frameMs ?? FRAME_MS });

// What the sentence under a diagram says as a frame comes in. Cause comes before effect: under Play and the next-frame
// button alike, a frame whose motion carries what it says (a clock that runs, a pill that travels, a measure that
// fills) keeps the sentence until that motion is over, saying meanwhile its cue (`during`), if it has one, or still
// the last frame's sentence; the frame's own sentence shows at `at`, never before its cue has been read. A frame that
// only cross-fades, and a seek back or across frames (`jump`), which settles at once, show it at once. `evidence` is
// when the frame's motion is over (motionPlan); `now` is what to say at once, or null to keep what is said.
export function sentencePlan(frame, mode, evidence) {
  if (mode === "jump" || !evidence) return { now: frame.caption, at: 0 };
  const cue = frame.during ? readingWords(frame.during) * 220 : 0;
  return { now: frame.during ?? null, at: Math.max(evidence, cue) };
}

// How long Play keeps a frame once its sentence shows: long enough to read it, less the time it has already been read
// (`shownFor`, in ms), and never less than the figure's frame.
export const holdFor = (text, frameMs, shownFor = 0) =>
  Math.max(frameMs, 350 + readingWords(text) * 230 - shownFor);

export function lessonDiagramState(id, position) {
  const diagram = lessonDiagrams[id];
  const frames = diagram.stages.flatMap(stage => stage.frames);
  const index = Math.max(0, Math.min(frames.length - 1, position));
  const cells = Object.fromEntries(diagram.cells.map(cell => [cell.id, { status: "", tone: "idle", detail: cell.detail }]));
  for (const frame of frames.slice(0, index + 1)) {
    for (const [key, update] of Object.entries(frame.changes)) {
      Object.assign(cells[key], update, { detail: update.detail ?? cells[key].detail });
    }
    if (frame.time !== undefined) {
      for (const { id: key, column, span } of diagram.cells) {
        const cell = cells[key];
        if (cell.tone === "idle") continue;
        // A second schedule starts its own clock. Keep the finished first schedule for comparison.
        cell.elapsed = Math.max(cell.elapsed ?? 0, Math.min(1, (frame.time - column) / span));
      }
    }
  }
  const { caption, during, links, changes, time, transfers, sequence, hold, then, cascade, names } = frames[index];
  return { position: index, caption, during, links, time, transfers, sequence, hold, then, cascade, names, cells,
    changed: Object.keys(changes) };
}

/** The cells a frame ends on where all it changes is taller than the room a phone's held foot leaves (followRows): the
 *  cells its sentence is about (`names`), as Handoffs' "Its result names the move" names the reply's row (ML8-05);
 *  else what its cascade changes last, where its last pill lands and what that makes appear (`then`). A pill that
 *  lands in a cell the frame leaves as it was, as the checker's refused claim lands on T3, has no effect there: the
 *  refusal in the checker's Session is the effect, and T3 may go under the foot (ML8-04). */
export function endsOf(after) {
  if (after.names) return after.names;
  const transfers = after.transfers ?? [];
  const changes = new Set([...(after.cascade ?? []).flat(), ...after.changed, ...(after.then ?? [])]);
  const effects = (after.cascade ?? []).slice(transfers.length ? 0 : 1);
  return [...(effects.at(-1) ?? []), ...transfers.slice(-1).map(({ to }) => to).filter((to) => changes.has(to)),
    ...(after.then ?? [])];
}

// Where a scene of places that scrolls inside its card keeps what a frame does (followCells), in the screen's x: `xs`,
// the middles of the cells the frame changes, its cause first; `effects`, the groups of its cascade that follow the
// cause, the last group last; `from` and `to`, where its last pill leaves and lands; `view`, what shows, and `reach`,
// the room kept round each middle. All of it is set in the middle if it fits. Else the view ends on the cascade's
// effects, or its last group, else where the pill lands, else on what the frame changes first, its cause; a pill
// that sets off farther from there than the view shows starts the view at its source (`start`), so the source is
// seen to change and the pill to leave, and the view goes on to `end` with it. Null where everything already shows.
// The room kept round a cell's middle as the view follows it; the fade at an edge of a scene that scrolls; and how
// far apart a frame's moves play where the view goes from one to the next (stepsOf).
const REACH = 96, EDGE_FADE = 28, STEP_GAP = MOTION.travel + 400;
export function cellsFocus({ xs, effects = [], from, to }, { left, width, reach = REACH }) {
  if (!xs.length) return null;
  const [low, high] = [Math.min(...xs) - reach, Math.max(...xs) + reach];
  if (low >= left && high <= left + width) return null;
  if (high - low <= width) return { start: null, end: (low + high) / 2 };
  const middle = list => (Math.min(...list) + Math.max(...list)) / 2;
  const fits = list => Math.max(...list) - Math.min(...list) <= width - 2 * reach;
  const last = effects.at(-1) ?? [];
  const end = effects.length && fits(effects.flat()) ? middle(effects.flat()) : last.length && fits(last) ? middle(last)
    : to ?? xs[0];
  if (from === undefined) return { start: null, end };
  return fits([from, end]) ? { start: null, end: (from + end) / 2 } : { start: from, end };
}

/** Whether what shows of a bar, from `edge`, where pinned words stand, to the bar's `right`, holds its words, each
 *  of `widths` wide, with 4px to spare: only then are they pinned at the edge as the schedule scrolls (pinWords). */
export const holdsWords = (right, edge, widths) => right - edge >= Math.max(0, ...widths) + 4;

/** Whether every one of `xs`, the middles of the cells a frame changes on the screen, stands out of `view`, what a
 *  scene that scrolls inside its card shows (its left and width): the view then glides to them before they change. */
export const offView = (xs, { left, width }) => xs.length > 0 && xs.every(x => x < left || x > left + width);

// Where a frame's moves stand in columns of their own that a view in its card cannot show at once, as on a phone,
// it plays them one after another, its pills in a sequence or its cascade's groups, STEP_GAP apart, so the view can go
// to each as it starts and hold there while it shows (ML7-07, R7-02): `middle(key)` is a cell's x on the screen, or
// null for one as wide as the view; `groups` are those x for each move, and `times(planned)` when each starts, from
// the frame's plan (motionPlan). Null where they show together, or where one alone is wider than the view.
export function stepsOf(after, middle, width) {
  const transfers = after.transfers ?? [];
  const keys = transfers.length > 1 ? transfers.map(({ from, to }) => [from, to]) : transfers.length ? []
    : after.cascade ?? [];
  const groups = keys.map(group => group.map(middle).filter(x => x !== null));
  const span = list => Math.max(...list) - Math.min(...list);
  if (groups.length < 2 || groups.some(group => !group.length) || span(groups.flat()) + 2 * REACH <= width
    || groups.some(group => span(group) + 2 * REACH > width)) return null;
  return transfers.length > 1
    ? { groups, frame: { sequence: true, gap: STEP_GAP }, times: planned => planned.transfers.map(move => move.depart) }
    : { groups, frame: { stagger: STEP_GAP },
      times: planned => keys.map(group => Math.min(...group.map(key => planned.moments[key] ?? Infinity))) };
}

// The newest version a growing figure shows at `at`: the one that frame adds, or the last added before it, and the
// parent its line comes from (R7-C3).
export function newestShown(id, at) {
  const shows = state => Object.keys(state.cells).filter(key => state.cells[key].tone !== "idle");
  let newest = shows(lessonDiagramState(id, 0))[0];
  for (let frame = at; frame > 0; frame--) {
    const was = shows(lessonDiagramState(id, frame - 1));
    const added = shows(lessonDiagramState(id, frame)).filter(key => !was.includes(key));
    if (added.length) { newest = added.at(-1); break; }
  }
  return { newest, parent: lessonDiagrams[id].links.find(([, to]) => to === newest)?.[0] };
}

// Where a schedule that scrolls inside its card stands to keep a frame in view (follow), in the screen's x: `clock`,
// where the frame's clock stands, and `bars`, the [left, right] of each bar the frame changes, as far as its name and
// status reach; `view`, what shows. Null where the clock shows, `margin` in from either edge, and so does every one of
// those bars. Else the earliest of them, or the clock, starts `edge` in from the left edge, where the clock still shows
// with it; else the clock stands two thirds of the way in going forward, a third going back.
export function clockFocus({ clock, bars = [] }, { left, width, margin = 48, edge = 12 }) {
  const right = left + width;
  const shows = clock > left + margin && clock < right - margin;
  if (shows && bars.every(([from, to]) => from >= left + edge && to <= right - edge)) return null;
  const first = Math.min(clock - margin, ...bars.map(([from]) => from - edge));
  if (clock + margin - first <= width) return first;
  return shows ? null : clock - width * (clock >= right - margin ? 2 / 3 : 1 / 3);
}

// The least width of one unit of a schedule's time at which nothing in it is cut: every bar holds its name and the
// widest status it ever takes (`content`, over `span` units), and every time on the axis stands clear of the next
// one shown (each stands at unit `at`, reaching `before` it and `after` it). A schedule on a phone keeps this width
// and scrolls inside its card.
export function leastUnit(bars, ticks, gap = 8) {
  let unit = 0;
  for (const { content, span } of bars) unit = Math.max(unit, content / span);
  const shown = ticks.filter(tick => tick.before + tick.after > 0);
  for (let i = 1; i < shown.length; i++)
    unit = Math.max(unit, (shown[i - 1].after + shown[i].before + gap) / (shown[i].at - shown[i - 1].at));
  return Math.ceil(unit);
}

// Every status each cell of a diagram takes over its frames.
function cellStatuses(diagram) {
  const statuses = new Map(diagram.cells.map(cell => [cell.id, new Set()]));
  for (const { frames } of diagram.stages) for (const { changes } of frames)
    for (const [key, change] of Object.entries(changes)) if (change.status) statuses.get(key)?.add(change.status);
  return statuses;
}

// How wide each bar's status pill is with each status its frames give it (`statuses`, cellStatuses), whole (""), and
// without its dot ("is-tight"): bar → `${narrowed}:${words}` → px. Each is set in a copy of the pill laid unseen beside
// it, out of the flow, so every width is read in one layout and no pill on the page changes its words to be measured.
const PILL_FORMS = ["", "is-tight"];
function pillWidths(bars, statuses) {
  const copies = bars.flatMap(bar => {
    const pill = bar.querySelector(".diagram-status > span");
    return [...statuses.get(bar.dataset.cell)].flatMap(words => PILL_FORMS.map(narrowed => {
      const copy = document.createElement("span");
      copy.className = narrowed;
      copy.textContent = words;
      copy.style.cssText = "position: absolute; visibility: hidden";
      pill.after(copy);
      return { bar, key: `${narrowed}:${words}`, copy };
    }));
  });
  const widths = new Map(bars.map(bar => [bar, new Map()]));
  for (const { bar, key, copy } of copies) widths.get(bar).set(key, copy.offsetWidth);
  for (const { copy } of copies) copy.remove();
  return widths;
}

// The same, measured on the scene as it is drawn: each bar's name, with its mark, and each status its frames give it,
// as `widths` holds them (pillWidths).
function scheduleUnit(canvas, diagram, widths) {
  const bars = [...canvas.querySelectorAll(".schedule-bar")].map(bar => {
    const cell = diagram.cells.find(item => item.id === bar.dataset.cell);
    const style = getComputedStyle(bar);
    const name = bar.querySelector(".diagram-name"), label = name.querySelector(".diagram-label");
    const status = Math.max(0, ...[...widths.get(bar)].filter(([key]) => key.startsWith(":")).map(([, px]) => px));
    // Measured on the screen, since a wide bar's name is pinned (sticky), and so the label's offsetParent.
    const named = label.scrollWidth + label.getBoundingClientRect().left - name.getBoundingClientRect().left;
    const content = style.display === "flex" ? named + parseFloat(style.columnGap || 0) + status : Math.max(named, status);
    const edges = ["paddingLeft", "paddingRight", "marginLeft", "marginRight"].reduce((sum, key) => sum + parseFloat(style[key]), 0);
    return { content: content + edges + 1, span: cell.span };
  });
  // A time stands centered on its mark, or from it where the axis starts.
  const ticks = [...canvas.querySelectorAll("[data-diagram-tick]")].map((tick, at) => {
    if (!tick.textContent) return { at, before: 0, after: 0 };
    const shift = new DOMMatrixReadOnly(getComputedStyle(tick).transform).m41;
    return { at, before: -shift, after: tick.offsetWidth + shift };
  });
  return leastUnit(bars, ticks);
}

export function lessonDiagramMarkup(id) {
  const diagram = lessonDiagrams[id];
  const position = positions.get(id) ?? 0;
  const plan = planFor(diagram);
  const current = lessonDiagramState(id, position);
  const { stage } = timelineFrame(plan, position);
  // A diagram with a `subtitle` stands under a heading of its own, outside the card; the card holds the figure alone.
  const title = `<h2 id="lesson-diagram-title">${escape(diagram.title)}</h2>`;
  // The line that says what is happening, read out as it changes, over every line the figure says, laid unseen in
  // one cell so the foot is as tall as the longest and keeps its height from step to step.
  const said = [...new Set(diagram.stages.flatMap(({ frames }) => frames.flatMap(({ caption, during }) =>
    during ? [caption, during] : [caption])))];
  const now = `<div class="flow-said-now"><p aria-live="polite">${emphasis(current.caption)}</p>${
    said.map(text => `<p aria-hidden="true">${emphasis(text)}</p>`).join("")}</div>`;
  const figure = `<section class="walkthrough lesson-diagram${diagram.subtitle ? " has-outside-title" : ""}" data-lesson-diagram="${id}"
    aria-labelledby="lesson-diagram-title" tabindex="0">
    ${diagram.subtitle ? "" : `<header class="tw-head is-ruled">${title}</header>`}
    <div class="scroll-frame"><div class="lesson-diagram-scroll" data-scroll-name="${escape(diagram.title)}">${
      lessonDiagramScene(id, diagram, current, stage)}</div></div>
    <div class="figure-foot"><div class="flow-foot${diagram.footRule ? " is-ruled" : ""}"><div class="flow-step-said">${
      now}</div></div>
    ${timelineMarkup(plan, stage)}</div>
  </section>`;
  return diagram.subtitle ? `<div class="figure-block"><div class="lead-heading figure-heading">${title}<p>${
    escape(diagram.subtitle)}</p></div>${figure}</div>` : figure;
}

export function mountLessonDiagram(root, id) {
  const el = root.querySelector("[data-lesson-diagram]");
  const canvas = el.querySelector(".diagram-scene");
  const diagram = lessonDiagrams[id];
  const plan = planFor(diagram);
  const cellNodes = new Map([...el.querySelectorAll("[data-cell]")].map(node => [node.dataset.cell, node]));
  const stageNodes = [...el.querySelectorAll("[data-tw-stage]")];
  const marks = [...el.querySelectorAll("[data-time-mark], [data-time-guide]")];
  const caption = el.querySelector(".flow-said-now > p[aria-live]");
  const input = el.querySelector("input[type=range]");
  const play = el.querySelector('[data-tw="play"]');
  const previous = el.querySelector('[data-tw="frame-back"]');
  const next = el.querySelector('[data-tw="frame-next"]');
  const linkNodes = [...el.querySelectorAll("[data-link]")];
  const playhead = el.querySelector(".diagram-time-cursor");
  const ticks = [...el.querySelectorAll("[data-diagram-tick]")];
  // Where the view's glide (follow, followCells) leaves the scroller, while one is under way, so a pill is planned in
  // what will show of the scene and off the words that stand still on the screen as the scene scrolls under them
  // (`ahead`): `shift(holder)`, how far right of where it stands now, in the page's pixels, `holder` will stand once the
  // view has scrolled (left where it is less than 0), where it is in a block pinned to the view's left edge
  // (lesson-diagrams.css): a lane's or a group's name, 12px in from the card's edge; a bar's name and status, at the
  // left fade, a wide bar's always and another's while what shows of the bar holds them (pinWords); and Agent Teams'
  // Board and Handoffs' places, at the card's edge. `view(index)` is what shows of a scene that scrolls in its card, in
  // the page's pixels as the scene stands now, inside the fades it then has, as the frame's pill `index` opens and as
  // it lands: where the view stands, or will once it has glided (`glideTo`), or where followCells takes it as the pill
  // goes (`ports`); null where the whole scene shows.
  let glideTo = null, ports = null;
  const gliding = () => glideTo === null ? 0 : glideTo - scroller.scrollLeft;
  const PINNED = ".schedule-bar:not(.schedule-queue) > :is(.diagram-name, .diagram-status), "
    + ":is(.diagram-axis, .diagram-lane, .schedule-group) > .diagram-name, :is(.team-board, .hand-runtime)";
  const ahead = {
    shift(holder) {
      const by = gliding();
      const block = by ? holder.closest(PINNED) : null;
      if (!block) return 0;
      const port = scroller.getBoundingClientRect().left, style = getComputedStyle(block);
      const holds = block.parentElement, room = holds.getBoundingClientRect(), own = block.getBoundingClientRect();
      // Where the block stands when nothing pins it, and the furthest right what holds it lets a pin take it.
      const start = room.left + parseFloat(getComputedStyle(holds).paddingLeft) + parseFloat(style.marginLeft);
      const end = Math.max(start, room.right - parseFloat(getComputedStyle(holds).paddingRight) - own.width);
      let pin = style.position === "sticky" ? parseFloat(style.left) : null;
      if (holds.matches(".schedule-bar:not(.is-wide)")) {
        const parts = [...holds.querySelectorAll(":scope > :is(.diagram-name, .diagram-status)")];
        const kept = glideTo > 1 && holdsWords(room.right, port + EDGE_FADE + by, parts.map(part => part.scrollWidth));
        pin = kept ? EDGE_FADE : null;
      }
      if (pin === null) return style.position === "sticky" ? start - own.left : 0;
      return Math.min(end, Math.max(start, port + pin + by)) - own.left;
    },
    scrolled: () => scroller.scrollLeft,
    view(index, from = scroller.scrollLeft) {
      const most = scroller.scrollWidth - scroller.clientWidth;
      if (most <= 1) return null;
      const box = scroller.getBoundingClientRect();
      // What shows with the view at `at`, in the page as it stood scrolled `from`: a side fades where there is more of
      // the scene past it.
      const port = at => {
        const by = at - from, left = at > 0.5 ? EDGE_FADE : 0, right = at < most - 0.5 ? EDGE_FADE : 0;
        return new DOMRect(box.left + by + left, box.top, box.width - left - right, box.height);
      };
      const [opens, lands] = ports?.(index) ?? [glideTo ?? from, glideTo ?? from];
      return { opens: port(opens), lands: port(lands) };
    },
  };
  const motion = mountDiagramMotion(canvas, cellNodes, settleReducedMotion, ahead);
  let position = positions.get(id) ?? 0;
  let timer = null;
  let dueAt = 0;
  let current = lessonDiagramState(id, position);
  // What is left of a paused frame's time, or null when Play goes on from the sentence (holdFor). Play's first move
  // waits only for what is left of its sentence's time (startLeft): the sentence the page opens on has stood since it
  // loaded (`shownAt` is -Infinity), so Play moves at once.
  let remaining = null;
  let shownAt = -Infinity;
  let finished = position === plan.end;
  let awaitingEvidence = false;
  const holdLeft = () => holdFor(current.caption, plan.frameMs, performance.now() - shownAt);
  const startLeft = () => Math.max(0, holdFor(current.caption, plan.frameMs) - (performance.now() - shownAt));

  function showCaption(text) {
    caption.innerHTML = emphasis(text);
    caption.dataset.position = position;
    if (text === current.caption) shownAt = performance.now();
  }

  function markTime(time) {
    for (const [index, tick] of ticks.entries()) {
      tick.classList.toggle("is-current", index === time);
      tick.setAttribute("aria-current", index === time ? "time" : "false");
    }
  }

  // A bar's name and status stay inside the bar, each whole or not at all: a name the bar cannot hold is left out,
  // and a status pill too wide for it first gives up its dot, then its words, keeping the dot alone. The bar's title
  // holds both in full. One rule holds for the whole diagram: where one bar cannot hold the widest status it ever
  // takes with its dot, every status goes without (`tight`), so a dot never comes and goes with a word's length.
  // Every bar is read first and changed after, so the scene is laid out once for all of them; the widths of its
  // statuses are measured once for the scene's width (pillWidths, fitScene).
  const room = cell => {
    const style = getComputedStyle(cell);
    const inside = cell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) + 0.5;
    return inside - (style.display === "flex" ? cell.querySelector(".diagram-label").scrollWidth + parseFloat(style.columnGap) : 0);
  };
  const bars = [...cellNodes.values()].filter(cell => cell.classList.contains("schedule-bar"));
  const statuses = cellStatuses(diagram);
  let widths = new Map();
  let tight = false;
  // The scene's width on the screen the bars were last fitted at, so a refit at the same width is skipped.
  let barsAt = -1;
  const widthOf = (bar, words, narrowed = "") => widths.get(bar)?.get(`${narrowed}:${words}`) ?? Infinity;
  // A bar wider than what the scene shows, as one that spans most of the axis can be on a phone, keeps its words in
  // view while the scene scrolls under them (`.is-wide`, lesson-diagrams.css), so they show wherever the clock stands.
  function fitBars() {
    if (!bars.length || fitted < 0) return;
    const view = el.querySelector(".lesson-diagram-scroll").clientWidth;
    barsAt = canvas.getBoundingClientRect().width;
    const seen = bars.map(cell => {
      const label = cell.querySelector(".diagram-label");
      return { cell, label, status: cell.querySelector(".diagram-status > span"), space: room(cell),
        wide: cell.getBoundingClientRect().width > view, unnamed: label.scrollWidth > label.clientWidth + 0.5 };
    });
    tight = seen.some(({ cell, space }) =>
      [...statuses.get(cell.dataset.cell)].some(words => widthOf(cell, words) > space));
    for (const { cell, label, status, space, wide, unnamed } of seen) {
      cell.classList.toggle("is-wide", wide);
      label.classList.toggle("is-unnamed", unnamed);
      const words = status.textContent;
      // The first form, with its dot or, in a tight scene, without, that the bar has room for; else the dot alone.
      const forms = tight ? ["is-tight"] : PILL_FORMS;
      status.className = words ? forms.find(narrowed => widthOf(cell, words, narrowed) <= space) ?? "is-dot" : "";
    }
  }

  // Once a schedule has scrolled on a phone, a bar that starts under the left fade keeps its name and status just past
  // it while what shows of the bar holds them (`data-pinned`, lesson-diagrams.css); a bar that shows less lets them
  // go under the fade with it, so neither is cut through its letters at the edge (R8-02, safety and tools). Every bar
  // is read before any is marked, so the scene is laid out once.
  function pinWords() {
    if (fitted < 0) return;
    const edge = el.querySelector(".lesson-diagram-scroll").getBoundingClientRect().left + EDGE_FADE;
    const pinned = [...el.querySelectorAll(".schedule-bar:not(.schedule-queue)")].map(bar => {
      const words = [...bar.querySelectorAll(":scope > :is(.diagram-name, .diagram-status)")];
      return [bar, holdsWords(bar.getBoundingClientRect().right, edge, words.map(word => word.scrollWidth))];
    });
    for (const [bar, holds] of pinned) bar.toggleAttribute("data-pinned", holds);
  }

  function paint() {
    const { stage } = timelineFrame(plan, position);
    const { cells, links, time } = current;
    canvas.dataset.frame = position;
    canvas.dataset.stage = stage;
    announceStage(el, plan.stages[stage].name);
    for (const [key, cell] of cellNodes) {
      const { status, tone, detail, elapsed, coverage } = cells[key];
      cell.dataset.tone = tone;
      if (cell.hasAttribute("data-reveal")) cell.setAttribute("aria-hidden", String(tone === "idle"));
      if (playhead) cell.style.setProperty("--elapsed", elapsed ?? 0);
      if (coverage !== undefined) cell.style.setProperty("--coverage", coverage);
      else if (cell.style.getPropertyValue("--coverage")) cell.style.removeProperty("--coverage");
      const label = cell.querySelector(".diagram-status > span");
      const description = cell.querySelector(".diagram-detail");
      if (label.textContent !== status) label.textContent = status;
      if (description.textContent !== detail) description.textContent = detail;
      if (cell.classList.contains("schedule-bar"))
        cell.title = [cell.querySelector(".diagram-label").textContent, status].filter(Boolean).join(" · ");
    }
    fitBars();
    linkNodes.forEach((node, index) => {
      const active = links.includes(index);
      // In a figure that grows, a line stands only once both its ends do, and one to a refused end is a failure's.
      const [, to] = diagram.links[index];
      if (diagram.grows) {
        node.classList.toggle("is-unseen", cells[to].tone === "idle");
        node.classList.toggle("is-refused", cells[to].tone === "bad");
      }
      node.classList.toggle("is-current", active);
      node.setAttribute("marker-end", `url(#lesson-diagram-${id}-${active ? "active" : "rest"})`);
    });
    if (playhead) {
      playhead.style.setProperty("--time", (time / diagram.columns * 100) + "%");
      markTime(time);
      follow(time);
    }
    stageNodes.forEach((node, index) => node.setAttribute("aria-current", index === stage ? "step" : "false"));
    for (const node of marks) node.classList.toggle("is-current", Number(node.dataset.timeMark ?? node.dataset.timeGuide) === stage);
    input.value = timelinePosition(plan, position);
    input.style.setProperty("--fill", `${input.value / input.max * 100}%`);
    // The slider says what the frame shows, as a flow figure's does: the stage, its sentence, and where it is.
    input.setAttribute("aria-valuetext",
      positionText(plan.stages[stage].name, plain(current.caption), position, plan.end));
    timecode(el, position, plan.end);
    previous.disabled = position === 0;
    next.disabled = position === plan.end;
    pinWords();
    paintPlay();
  }

  // A schedule that scrolls inside its card, as on a phone, keeps the clock in view, and with it the bars the frame
  // changes, their names and statuses whole (clockFocus): where either stands past an edge of what shows, the scene
  // scrolls so the earliest of them starts at the left edge, or else puts the clock two thirds of the way in. A bar
  // wider than the view keeps its own words in view, so it is left out. Where they cannot all show, the bars the
  // frame's pills land on do, with the clock, so a pill lands on its bar in view and its words show whole there.
  function follow(time) {
    const scroller = el.querySelector(".lesson-diagram-scroll");
    glideTo = null;
    ports = null;
    if (fitted < 0 || scroller.scrollWidth <= scroller.clientWidth + 1) return;
    const guides = playhead.parentElement.getBoundingClientRect(), view = scroller.getBoundingClientRect();
    const keys = current.changed.filter(key => {
      const cell = cellNodes.get(key);
      return cell?.classList.contains("schedule-bar") && !cell.classList.contains("is-wide")
        && current.cells[key].tone !== "idle";
    });
    const span = key => {
      const cell = cellNodes.get(key), box = cell.getBoundingClientRect();
      const words = [...cell.querySelectorAll(".diagram-name, .diagram-status")]
        .map(node => node.getBoundingClientRect().right);
      return [box.left, Math.min(box.right, Math.max(box.left, ...words))];
    };
    const bars = keys.map(span);
    const clock = guides.left + time / diagram.columns * guides.width, port = { left: view.left, width: view.width };
    let left = clockFocus({ clock, bars }, port);
    const at = left ?? view.left;
    // A bar wider than the view keeps its status pinned at the left fade, but where the view nears its end the status
    // goes with it, under the fade: there the bar a pill lands on shows its status whole, clear of the fade.
    const landing = (current.transfers ?? []).map(move => move.to);
    const lands = current.changed.filter(key => landing.includes(key) && current.cells[key].tone !== "idle"
      && cellNodes.get(key)?.classList.contains("schedule-bar")).map(key => {
      const cell = cellNodes.get(key);
      if (!cell.classList.contains("is-wide")) return span(key);
      const box = cell.getBoundingClientRect();
      const status = cell.querySelector(".diagram-status > span")?.getBoundingClientRect().width ?? 0;
      const from = box.right - status - 5;
      return from >= at + EDGE_FADE ? null : [from - (EDGE_FADE - 12), box.right];
    }).filter(Boolean);
    if (lands.some(([from, to]) => from < at + 12 || to > at + view.width - 12))
      left = clockFocus({ clock, bars: lands }, port);
    if (left === null) return;
    const instant = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!instant) glideTo = Math.max(0, Math.min(scroller.scrollWidth - scroller.clientWidth,
      scroller.scrollLeft + left - view.left));
    scroller.scrollTo({ left: scroller.scrollLeft + left - view.left, behavior: instant ? "instant" : "smooth" });
  }

  // A schedule's frame that names the bars it ends on (`names`), as Resolved's "so no test is flaky: draft 2 is valid"
  // names a bar the clock has passed, keeps the clock in view as it runs (follow), then, where those bars do not show
  // there, glides back to them so that it arrives as they change, the glide on the figure's clock, which Pause holds
  // (R8-E3).
  function followNamed(after, planned) {
    const scroller = el.querySelector(".lesson-diagram-scroll");
    if (scroller.scrollWidth <= scroller.clientWidth + 1) return;
    const view = scroller.getBoundingClientRect();
    const boxes = after.names.map(key => cellNodes.get(key)?.getBoundingClientRect()).filter(box => box?.width);
    if (!boxes.length) return;
    const inScene = x => x - view.left + scroller.scrollLeft;
    const [low, high] = [Math.min(...boxes.map(box => inScene(box.left))), Math.max(...boxes.map(box => inScene(box.right)))];
    const target = Math.max(0, Math.min(scroller.scrollWidth - scroller.clientWidth, low - EDGE_FADE));
    const due = Math.max(0, ...after.names.map(key => planned.moments[key] ?? 0));
    // A pill that brings one of those bars its words lands in what shows once the view is there; it opens before.
    const from = glideTo ?? scroller.scrollLeft;
    const shown = at => low >= at + EDGE_FADE && high <= at + scroller.clientWidth - EDGE_FADE;
    if (!shown(from)) ports = index => [from, after.names.includes(planned.transfers[index]?.to) ? target : from];
    const clock = canvas.animate([], { duration: Math.max(1, due - MOTION.travel) });
    stopPan = () => clock.cancel();
    clock.finished.then(() => {
      const shows = low >= scroller.scrollLeft + EDGE_FADE && high <= scroller.scrollLeft + scroller.clientWidth - EDGE_FADE;
      if (shows) return;
      stopPan = panStops({ get: () => scroller.scrollLeft, set: x => { scroller.scrollLeft = x; }, on: canvas,
        stops: [[MOTION.travel, target]] });
    }, () => {});
  }

  // A scene with no clock that scrolls inside its card, as a tree does on a phone, keeps in view what the frame
  // shows: the newest version it shows, the one it adds or, on a step back, the last added before it, with the parent
  // its line comes from, both where they fit, else the version; it is brought to the middle of what shows when it
  // stands past either edge. A step back so lands on the frame's own subject, never on the version it takes away
  // (R7-C3). A frame that changes only which lines it marks, as one that names a path does, keeps the cells those
  // lines join in view: all of them where they fit; else the view stands on the first line's parent and goes along
  // the path, a `travel` for each line, to the last line's end, as Pause holds it.
  function followChange(before, after) {
    stopPan();
    const scroller = el.querySelector(".lesson-diagram-scroll");
    if (scroller.scrollWidth <= scroller.clientWidth + 1) return;
    const changed = [...cellNodes].filter(([key]) => before.cells[key].tone !== after.cells[key].tone
      || before.cells[key].status !== after.cells[key].status);
    const { newest, parent } = changed.length ? newestShown(id, after.position) : {};
    const cell = newest === undefined ? null : cellNodes.get(newest);
    const marked = String(after.links) === String(before.links) ? [] : after.links.flatMap(index => diagram.links[index]);
    const boxes = (cell ? [newest, parent].filter(key => key !== undefined) : marked)
      .map(key => cellNodes.get(key).getBoundingClientRect());
    if (!boxes.length) return;
    const view = scroller.getBoundingClientRect();
    const [left, right] = [Math.min(...boxes.map(box => box.left)), Math.max(...boxes.map(box => box.right))];
    if (left >= view.left + 8 && right <= view.right - 8) return;
    // Where the scroller stands to put the middle of the screen's x `x` in the middle of what shows.
    const scrollFor = x => Math.max(0, Math.min(scroller.scrollWidth - scroller.clientWidth,
      scroller.scrollLeft + x - view.left - scroller.clientWidth / 2));
    const middle = box => box.left + box.width / 2;
    const instant = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // A pair a little too wide to stand clear of both edges, as a parent and its child are at 360px (304px in a view
    // of 316), stands from the parent's left edge, where both cards name themselves, not centered on the child (R8-C1).
    if (right - left > view.width - 16 && right - left <= view.width && cell) {
      scroller.scrollTo({ left: Math.max(0, Math.min(scroller.scrollWidth - scroller.clientWidth,
        scroller.scrollLeft + left - view.left - 2)), behavior: instant ? "instant" : "smooth" });
      return;
    }
    if (right - left <= view.width - 16 || cell || instant) {
      const x = right - left <= view.width - 16 ? (left + right) / 2 : middle(cell ? boxes[0] : boxes.at(-1));
      scroller.scrollTo({ left: scrollFor(x), behavior: instant ? "instant" : "smooth" });
      return;
    }
    const [start, end] = [scrollFor(middle(boxes[0])), scrollFor(middle(boxes.at(-1)))];
    const wait = glideFor(scroller.scrollLeft, start), along = MOTION.travel * after.links.length;
    const clock = canvas.animate([], { duration: wait + along });
    const halt = panAlong(scroller, { start, end, wait, on: canvas,
      share: () => ((clock.currentTime ?? wait + along) - wait) / along,
      done: () => !["running", "paused"].includes(clock.playState) });
    stopPan = () => { halt(); clock.cancel(); };
  }

  // A scene of places that scrolls inside its card, as Agent Teams does on a phone, keeps what a frame does in view
  // (cellsFocus): the cells the frame itself changes and where its pill leaves and lands. A cell as wide as the card,
  // as a task on the Board is, always shows in part and leads nowhere while what shows of it holds a pill, two REACH
  // wide; else the view goes to the end of it nearest what shows, so a pill lands inside it in view. What travels is
  // drawn in the scene, so it scrolls with it; where the view goes with a pill, it does so in step with it once the
  // pill is drawn (`pan`), and stops where the pill stops. Where it stands far from where the pill sets off, it glides
  // there first, and the frame holds its motion that long (`wait`). A seek follows the frame it reaches, as a step
  // does. Each pill opens and lands in what shows where the view stands for it then (`ports`).
  let stopPan = () => {};
  function followCells(after, mode) {
    stopPan();
    glideTo = null;
    ports = null;
    const scroller = el.querySelector(".lesson-diagram-scroll");
    if (scroller.scrollWidth <= scroller.clientWidth + 1) return null;
    const view = scroller.getBoundingClientRect();
    const boxOf = key => {
      const box = cellNodes.get(key)?.getBoundingClientRect();
      if (!box?.width || box.width < view.width) return box?.width ? box : null;
      const shows = Math.min(box.right, view.right - EDGE_FADE) - Math.max(box.left, view.left + EDGE_FADE);
      if (shows >= 2 * REACH) return null;
      const near = box.right < view.left + view.width / 2 ? box.right - 2 * REACH : box.left;
      return new DOMRect(near, box.top, 2 * REACH, box.height);
    };
    const middle = key => { const box = boxOf(key); return box ? box.left + box.width / 2 : null; };
    const present = keys => keys.map(middle).filter(x => x !== null);
    const transfers = after.transfers ?? [];
    const groups = (after.cascade ?? []).slice(transfers.length ? 0 : 1).map(present).filter(group => group.length);
    const move = transfers.at(-1);
    const [from, to] = move ? [middle(move.from) ?? undefined, middle(move.to) ?? undefined] : [];
    const keys = [...(after.cascade ?? []).flat(), ...after.changed,
      ...transfers.flatMap(each => [each.from, each.to])];
    const xs = present(keys);
    const focus = cellsFocus({ xs, effects: groups, from: mode === "play" ? from : undefined, to },
      { left: view.left, width: view.width });
    if (!focus) return null;
    const scrollFor = x => scroller.scrollLeft + x - view.left - view.width / 2;
    const instant = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // In the scene's own x, which does not move as it scrolls.
    const inScene = x => x - view.left + scroller.scrollLeft;
    const inside = x => Math.max(0, Math.min(scroller.scrollWidth - scroller.clientWidth, x));
    // The cells a frame changes that stand in one column no wider than the view show whole, their edge clear of the
    // fade, as the role chips of Programmatic Tools' Context column (R7-05).
    const boxes = keys.map(boxOf).filter(Boolean);
    const [low, high] = [Math.min(...boxes.map(box => inScene(box.left))),
      Math.max(...boxes.map(box => inScene(box.right)))];
    const pad = high - low <= view.width - 2 * EDGE_FADE ? EDGE_FADE : 0;
    const whole = at => boxes.length && high - low <= view.width
      ? Math.min(Math.max(at, high + pad - view.width), low - pad) : at;
    // A frame whose moves do not show at once, each in a column of its own, plays them one after another, and the view
    // goes to each as it happens (stepsOf).
    const steps = mode === "play" && !instant ? stepsOf(after, middle, view.width) : null;
    if (steps) {
      const stops = steps.groups.map(group => inside(scrollFor((Math.min(...group) + Math.max(...group)) / 2)));
      // Each pill opens and lands where the view holds for it.
      ports = index => [stops[index], stops[index]];
      return { wait: glideFor(scroller.scrollLeft, stops[0]), frame: steps.frame, pan: (_pill, planned) => {
        stopPan = panStops({ get: () => scroller.scrollLeft, set: x => { scroller.scrollLeft = x; }, on: canvas,
          stops: steps.times(planned).map((time, index) => [time, stops[index]]) });
      } };
    }
    if (focus.start === null || instant) {
      const target = inside(whole(inside(scrollFor(focus.end))));
      // A frame that sends nothing and changes only what stands out of view, as the lead's answer after the view went
      // on to the drafter, glides there first, and its change and its sentence wait for the view to arrive.
      if (mode === "play" && !instant && !transfers.length && offView(xs, view)) {
        const wait = glideFor(scroller.scrollLeft, target);
        return { wait, frame: {}, pan: () => {
          stopPan = panStops({ get: () => scroller.scrollLeft, set: x => { scroller.scrollLeft = x; }, on: canvas,
            stops: [[wait, target]] });
        } };
      }
      if (!instant) glideTo = target;
      scroller.scrollTo({ left: target, behavior: instant ? "instant" : "smooth" });
      return null;
    }
    // Where the pill leaves and lands; the view goes with the frame's last pill, and stands where it leaves while any
    // pill before it goes. A pill into a cell as wide as the view, as Handoffs' call row, which a saved transfer's
    // effects follow in another column, has no way across the scene to go with: the view holds where it leaves while
    // it goes, and goes on to the effects once it has landed.
    const [start, end] = [inside(scrollFor(focus.start)), inside(whole(inside(scrollFor(focus.end))))];
    const [leaves, lands] = [inScene(from), inScene(to)];
    const across = to !== undefined;
    ports = index => index === transfers.length - 1 && across ? [start, end] : [start, start];
    const wait = glideFor(scroller.scrollLeft, start);
    return { wait, pan: (pill) => {
      stopPan = panAlong(scroller, { start, end, wait, on: canvas, done: () => !pill.isConnected,
        share: () => {
          if (!across) return null;
          const box = pill.getBoundingClientRect(), now = scroller.getBoundingClientRect();
          return (box.left + box.width / 2 - now.left + scroller.scrollLeft - leaves) / (lands - leaves);
        } });
    } };
  }

  // A figure taller than the screen, as Subagents, Agent Teams and Handoffs are on a phone, keeps what a frame changes
  // in the room its held foot leaves (roomFor): every cell the frame changes or makes appear, as wide as a task on
  // the Board is, and where its pills leave and land; where that is taller than the room, its effect, as followCells
  // ends on it: where its last pill lands, what that makes appear (`then`), as the refusal that enters the checker's
  // Session (ML7-10), and the last group its cascade changes. The page glides there as a view in its card does, and
  // under Play or a step the frame holds its motion that long (`wait`), so what moves is seen to move. Where the cause
  // and the effect do not fit the room together, the page shows the cause as the pill sets off and goes with it to
  // the effect, and a cascade that does not fit plays its groups one after another, the page going to each (ML7-08).
  // A pill that goes by the lane under Agent Teams' mailboxes is seen along it, so the lane counts with the cells.
  let stopRows = () => {};
  function followRows(after, mode) {
    stopRows();
    stopRows = () => {};
    const transfers = after.transfers ?? [];
    const boxesOf = keys => [...new Set(keys)].map(key => cellNodes.get(key)?.getBoundingClientRect())
      .filter(box => box?.height);
    const lane = transfers.some(({ path }) => path === "lane")
      ? [el.querySelector("[data-lane]").getBoundingClientRect()] : [];
    const boxes = [...boxesOf([...(after.cascade ?? []).flat(), ...after.changed, ...(after.then ?? []),
      ...(after.names ?? []), ...transfers.flatMap(({ from, to }) => [from, to])]), ...lane];
    const ends = boxesOf(endsOf(after));
    const to = roomFor(el, boxes, ends);
    const instant = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const page = { get: () => scrollY, set: y => { document.scrollingElement.scrollTop = y; }, on: canvas };
    if (mode === "play" && !instant && transfers.length) {
      const cause = boxesOf([transfers.at(-1).from]);
      const start = roomFor(el, cause) ?? scrollY, end = to ?? scrollY;
      if (cause.length && roomFor(el, cause, [], end) !== null && glideFor(start, end)) {
        const wait = glideFor(scrollY, start);
        return { wait, pan: planned => {
          stopRows = panStops({ ...page, stops: [[wait, start], [planned.transfers.at(-1).land, end]] });
        } };
      }
    }
    const groups = (after.cascade ?? []).map(keys => [keys, boxesOf(keys)]).filter(([, group]) => group.length);
    if (mode === "play" && !instant && !transfers.length && to !== null && groups.length > 1
      && roomFor(el, groups.at(-1)[1], [], to) === null
      && groups.some(([, group]) => roomFor(el, group, [], to) !== null)) {
      const stops = [];
      for (const [, group] of groups) {
        const from = stops.at(-1) ?? scrollY;
        stops.push(roomFor(el, group, [], from) ?? from);
      }
      const wait = glideFor(scrollY, stops[0]);
      return { wait, frame: { stagger: STEP_GAP }, pan: planned => {
        stopRows = panStops({ ...page, stops: groups.map(([keys], index) =>
          [Math.min(...keys.map(key => planned.moments[key] ?? Infinity)), stops[index]])
          .filter(([time]) => Number.isFinite(time)) });
      } };
    }
    if (to === null) return null;
    const glide = glidePage(to, { on: canvas, instant });
    stopRows = glide.stop;
    return { wait: mode === "play" ? glide.wait : 0 };
  }

  function paintPlay() {
    playState(play, timer !== null ? "pause" : finished ? "replay" : "play");
    el.dataset.playing = String(timer !== null);
  }

  // Every change of frame moves the same way. Play ("tick") and the next-frame button, or a step of the slider or the
  // arrow keys ("step"), play the frame's own motion and hold its sentence until that motion is over (sentencePlan);
  // a seek back or across frames settles at once ("jump"). Under Play the next tick shows the sentence; after a step,
  // `settling` does, unless Play takes over first.
  let settling = null;
  let settleDue = 0;
  function settle() {
    clearTimeout(settling);
    settling = null;
    awaitingEvidence = false;
    canvas.dataset.settled = "true";
    markTime(current.time);
    showCaption(current.caption);
  }
  function seek(to, mode, { follows = true } = {}) {
    const snapshot = motion.capture();
    motion.clear();
    clearTimeout(settling);
    settling = null;
    const before = current;
    position = Math.max(0, Math.min(plan.end, to));
    positions.set(id, position);
    current = lessonDiagramState(id, position);
    const moving = mode === "tick" || mode === "step" ? "play" : "jump";
    canvas.dataset.settled = String(moving === "jump");
    paint();
    // A figure that grows follows the version a frame shows anew; a scene of places, the place a frame acts on.
    stopPan();
    const along = playhead || !follows ? null
      : diagram.grows ? followChange(before, current) : followCells(current, moving);
    // While the view glides to where the pill sets off (followCells), or the page to where the frame's change shows
    // (followRows), the frame holds its motion.
    const rows = follows ? followRows(current, moving) : null;
    const wait = Math.max(along?.wait ?? 0, rows?.wait ?? 0);
    // On a phone a frame may play its moves one after another, so the view can go to each (stepsOf, followRows).
    const paced = { ...current, ...along?.frame, ...rows?.frame };
    const held = wait ? { ...paced, hold: Math.max(current.hold ?? 0, wait) } : paced;
    const said = sentencePlan(current, moving, motion.enter(before, held, diagram, moving, snapshot));
    // The pill of the frame's last transfer is drawn now, and the view goes with it.
    const pill = [...canvas.querySelectorAll(".diagram-motions > .diagram-transfer")].at(-1);
    const planned = motion.planned();
    if (along?.frame && planned) along.pan(pill, planned);
    else if (along && pill) along.pan(pill);
    if (rows?.pan && planned) rows.pan(planned);
    if (playhead && follows && moving === "play" && current.names && planned) followNamed(current, planned);
    awaitingEvidence = said.at > 0;
    canvas.dataset.settled = String(!awaitingEvidence);
    if (awaitingEvidence && before.time !== current.time) markTime(null);
    if (said.now !== null) showCaption(said.now);
    if (awaitingEvidence && mode === "step") {
      settleDue = performance.now() + said.at;
      settling = setTimeout(settle, said.at);
    }
    return said.at;
  }

  function pause() {
    if (timer === null) return;
    remaining = Math.max(0, dueAt - performance.now());
    clearTimeout(timer);
    timer = null;
    motion.pause();
    paintPlay();
  }

  function tick() {
    timer = null;
    if (awaitingEvidence) {
      settle();
      schedule(holdLeft());
      return;
    }
    if (position === plan.end) {
      finished = true;
      paintPlay();
      return;
    }
    const evidenceAt = seek(position + 1, "tick");
    schedule(evidenceAt || holdLeft());
  }

  function schedule(delay) {
    remaining = delay;
    dueAt = performance.now() + delay;
    timer = setTimeout(tick, delay);
    paintPlay();
  }

  function settleReducedMotion() {
    if (!awaitingEvidence) return;
    settle();
    remaining = null;
    if (timer !== null) {
      clearTimeout(timer);
      schedule(holdLeft());
    }
  }

  function togglePlayback() {
    if (timer !== null) return pause();
    // Replay goes back to the first frame and holds it as long as any frame, since it has only now come back.
    if (finished) {
      finished = false;
      seek(0, "jump");
      shownAt = performance.now();
      remaining = null;
    }
    // Play takes over a step still under way: its tick shows the sentence when the motion is over, then holds it.
    if (settling !== null) {
      clearTimeout(settling);
      settling = null;
      remaining = Math.max(0, settleDue - performance.now());
    }
    motion.resume();
    schedule(remaining ?? startLeft());
  }

  function manualSeek(to, { follows = true } = {}) {
    clearTimeout(timer);
    timer = null;
    const target = Math.max(0, Math.min(plan.end, to));
    finished = target >= plan.end;
    if (target !== position || awaitingEvidence) seek(target, target === position + 1 ? "step" : "jump", { follows });
    else paintPlay();
    remaining = null;
  }

  el.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button === play) togglePlayback();
    else if (button === previous) manualSeek(position - 1);
    else if (button === next) manualSeek(position + 1);
    else if (button.hasAttribute("data-tw-stage")) manualSeek(plan.offsets[Number(button.dataset.twStage)]);
  });
  // Dragging the slider passes many frames: the scene follows once, to the frame it is let go at.
  input.addEventListener("input", () => manualSeek(timelineSeek(plan, Number(input.value)), { follows: false }));
  input.addEventListener("change", () => {
    followRows(current, "jump");
    if (playhead) return;
    if (diagram.grows) followChange(lessonDiagramState(id, Math.max(0, position - 1)), current);
    else followCells(current, "jump");
  });
  el.addEventListener("keydown", event => {
    if (event.target !== input && event.target !== el) return;
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Home") manualSeek(0);
    else if (event.key === "End") manualSeek(plan.end);
    else manualSeek(position + (["ArrowRight", "ArrowUp"].includes(event.key) ? 1 : -1));
  });

  function hide() {
    pause();
  }
  const offscreen = new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) hide(); });
  offscreen.observe(el);
  const visibility = () => { if (document.hidden) hide(); };
  document.addEventListener("visibilitychange", visibility);

  // The bars refit as the scene changes width on the screen, not as it is first observed, at the width it was just
  // fitted at (fitBars).
  const refit = new ResizeObserver(() => {
    if (fitted >= 0 && canvas.getBoundingClientRect().width !== barsAt) fitBars();
  });
  if (bars.length) refit.observe(canvas);
  // A scene scaled to its card draws in its own pixels, which are the page's divided by its zoom. Every cell is read
  // before any line is drawn, and the lines are drawn again only where the scene's size has changed.
  let drawnAt = "";
  const drawLinks = () => {
    const box = canvas.getBoundingClientRect(), zoom = canvas.currentCSSZoom || 1;
    drawnAt = `${box.width} ${box.height}`;
    const paths = diagram.links.map(([from, to], index) => {
      const a = cellNodes.get(from).getBoundingClientRect(), b = cellNodes.get(to).getBoundingClientRect();
      const forward = b.left > a.right;
      const x1 = ((forward ? a.right + 3 : a.left - 3) - box.left) / zoom, y1 = (a.top - box.top + a.height / 2) / zoom;
      const x2 = ((forward ? b.left - 3 : b.right + 3) - box.left) / zoom;
      const sourceShift = id === "planning" ? (index === 0 ? -16 : 16) : 0;
      const y2 = (b.top - box.top + b.height / 2) / zoom + sourceShift;
      return `M${x1} ${y1}H${(x1 + x2) / 2}V${y2}H${x2}`;
    });
    paths.forEach((path, index) => linkNodes[index].setAttribute("d", path));
  };
  const resize = new ResizeObserver(() => {
    const box = canvas.getBoundingClientRect();
    if (fitted >= 0 && `${box.width} ${box.height}` !== drawnAt) drawLinks();
  });
  if (linkNodes.length) resize.observe(canvas);
  // A scene wider than its card is scaled to the card's width, with no least zoom above a phone, where a schedule
  // keeps its lanes' names beside its axis; on a phone it keeps its size and scrolls inside the card instead. Its least
  // width is the scene's own `min-width`, which on a phone a schedule takes from its least unit of time (scheduleUnit).
  // It is first fitted as it is first laid out, before it is painted (`sizing`): until then nothing in it is measured
  // (`fitted` is -1), so drawing a page lays it out once, and a scene the browser has not laid out is not measured.
  const scroller = el.querySelector(".lesson-diagram-scroll");
  const phone = matchMedia(PHONE_QUERY);
  let fitted = -1;
  const fitScene = (again = false) => {
    if (scroller.clientWidth === fitted && !again) return;
    const first = fitted < 0;
    fitted = scroller.clientWidth;
    canvas.style.zoom = "";
    if (bars.length) {
      widths = pillWidths(bars, statuses);
      canvas.style.setProperty("--schedule-unit", `${scheduleUnit(canvas, diagram, widths)}px`);
    }
    const least = parseFloat(getComputedStyle(canvas).minWidth) || 0;
    const zoom = stageZoom(scroller.clientWidth, least, phone.matches, 1, 0);
    if (zoom < 1) canvas.style.zoom = String(zoom);
    // A scaled scene's statuses are measured again in its own pixels, as its bars' room is.
    if (zoom < 1 && bars.length) widths = pillWidths(bars, statuses);
    fitBars();
    reserve();
    if (linkNodes.length) drawLinks();
    edges();
    // What paint() measures of the frame the scene opens on is measured now, and again once the book's fonts have
    // loaded, where they are loading.
    if (!first) return;
    if (playhead) follow(current.time);
    afterFonts(() => { if (el.isConnected) fitScene(true); });
  };
  // A slot whose cells take turns in one place, as Handoffs' Reply, keeps the height of the tallest words any frame
  // puts there at the scene's width (`data-reserve`), so a reply that wraps to a second line never grows the figure
  // and moves Play from under the pointer (ML7-04).
  const slotText = new Map();
  for (const { frames } of diagram.stages) for (const { changes } of frames)
    for (const [key, { detail, status }] of Object.entries(changes)) {
      if (!slotText.has(key)) slotText.set(key, { details: new Set([""]), statuses: new Set([""]) });
      if (detail) slotText.get(key).details.add(detail);
      if (status) slotText.get(key).statuses.add(status);
    }
  // Each words a cell takes stands in a copy of the cell laid unseen in the slot's one place, so the slot, as tall as
  // the tallest of them, is laid out once, and no cell on the page changes its words to be measured.
  function reserve() {
    for (const slot of canvas.querySelectorAll("[data-reserve]")) {
      slot.style.minHeight = "";
      const copies = [...slot.querySelectorAll("[data-cell]")].flatMap(cell => {
        const { details = [], statuses = [] } = slotText.get(cell.dataset.cell) ?? {};
        return [...details].flatMap(words => [...statuses].map(state => {
          const copy = cell.cloneNode(true);
          copy.removeAttribute("data-cell");
          copy.setAttribute("aria-hidden", "true");
          copy.style.visibility = "hidden";
          copy.querySelector(".diagram-detail").textContent = words;
          copy.querySelector(".diagram-status > span").textContent = state;
          slot.append(copy);
          return copy;
        }));
      });
      // In its own pixels, which a scene scaled to its card divides by its zoom; whole, so no fraction is lost.
      const tallest = slot.getBoundingClientRect().height / (slot.currentCSSZoom || 1);
      for (const copy of copies) copy.remove();
      slot.style.minHeight = `${Math.ceil(tallest)}px`;
    }
  }
  // A scene that scrolls says on which side there is more of it: that edge fades (lesson-diagrams.css), and it is a
  // named stop for the keyboard (markEdges).
  const edges = () => { markEdges(scroller, "x"); pinWords(); };
  scroller.addEventListener("scroll", edges, { passive: true });
  const sizing = new ResizeObserver(() => fitScene());
  sizing.observe(scroller);
  const refitPhone = () => fitScene(true);
  phone.addEventListener("change", refitPhone);
  const releaseGuides = mountTimelineGuides(el);
  const releaseFoot = holdFoot(el);
  paint();
  return () => {
    clearTimeout(timer);
    clearTimeout(settling);
    stopPan();
    stopRows();
    motion.dispose();
    offscreen.disconnect();
    resize.disconnect();
    refit.disconnect();
    sizing.disconnect();
    scroller.removeEventListener("scroll", edges);
    phone.removeEventListener("change", refitPhone);
    document.removeEventListener("visibilitychange", visibility);
    releaseGuides();
    releaseFoot();
  };
}
