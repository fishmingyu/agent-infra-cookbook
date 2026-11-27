// One motion for every lesson diagram. The settled frame owns the content; these effects carry the reader's eye from
// what was on screen to it, and stop wherever playback stops, even in the middle of a transfer.
//
// The tokens, after the flow figures (tools-walkthrough.css): a thing that appears, leaves or changes its words fades
// in place; a jump settles the clock and the bars as a flow part settles; a transfer is a pill that travels. On a time
// axis the clock is linear and equal units take equal time, a share of the figure's own frame.
export const MOTION = {
  fade: 200,
  fadeEase: "ease-out",
  grow: 480,
  ease: "cubic-bezier(0.16, 1, 0.3, 1)",
  travel: 560,
  travelEase: "cubic-bezier(0.32, 0, 0.22, 1)",
  stagger: 120,
  unit: 0.35,
};
export const FRAME_MS = 1850;
// A pill is seen whole for this share of its flight, then fades as what it carries appears.
const LANDS = 0.83;

// How long one unit of the figure's time axis plays.
export const unitMs = diagram => Math.round((diagram.frameMs ?? FRAME_MS) * MOTION.unit);

const same = (a, b) => a.status === b.status && a.tone === b.tone && a.detail === b.detail
  && (a.elapsed ?? 0) === (b.elapsed ?? 0) && a.coverage === b.coverage;

// When each part of the change from `before` to `after` moves, in ms from the start. `play` is a frame's own motion,
// whether Play or the next-frame button reached it: the clock runs to the frame's time, a bar grows while the clock is
// on it, and a transfer leaves its source once the source has changed and lands before its target changes. `jump`
// settles a seek, backwards or across frames, at once: the clock and the bars glide, the words cross-fade, and no pill
// travels, since the moves between are not the last frame's.
export function motionPlan(before, after, diagram, mode = "play") {
  const play = mode === "play";
  const byId = new Map(diagram.cells.map(cell => [cell.id, cell]));
  const changed = diagram.cells.map(cell => cell.id).filter(id => !same(before.cells[id], after.cells[id]));
  const timed = diagram.columns !== undefined && before.time !== undefined && after.time !== undefined;
  const ticking = play && timed && after.time > before.time;
  const unit = unitMs(diagram);
  const clockMs = ticking ? (after.time - before.time) * unit : 0;
  // The moment the clock stands at `time`, within this frame.
  const at = time => ticking ? Math.max(0, Math.min(clockMs, (time - before.time) * unit)) : 0;
  const clock = !timed || before.time === after.time ? null
    : play && after.time < before.time ? { restart: true, delay: 0, duration: MOTION.fade }
      : play ? { delay: 0, duration: clockMs, easing: "linear" } : { delay: 0, duration: MOTION.grow, easing: MOTION.ease };

  const bars = [];
  for (const id of changed) {
    const { column, span } = byId.get(id);
    const from = before.cells[id].elapsed ?? 0, to = after.cells[id].elapsed ?? 0;
    if (column === undefined || from === to) continue;
    // A bar grows with the cursor across the part of it the clock passes, so its edge is the cursor.
    if (ticking && to > from) {
      const delay = at(column + from * span);
      bars.push({ id, from, to, delay, duration: at(column + to * span) - delay, easing: "linear" });
    } else bars.push({ id, from, to, delay: 0, duration: MOTION.grow, easing: MOTION.ease });
  }

  const coverage = changed.filter(id => after.cells[id].coverage !== undefined
    && after.cells[id].coverage !== before.cells[id].coverage).map(id => ({
    id, from: before.cells[id].coverage ?? 0, to: after.cells[id].coverage,
    delay: 0, duration: MOTION.grow, easing: play ? "linear" : MOTION.ease,
  }));
  // A frame that moves the scene itself, or fills a measure, holds its changes until that is done.
  const base = play ? Math.max(clockMs, after.hold ?? 0, coverage.length ? MOTION.grow : 0) : 0;

  const transfers = [];
  if (play) {
    const lead = after.transfers.some(move => changed.includes(move.from)) ? MOTION.fade : 0;
    let leave = base + lead;
    for (const [index, move] of after.transfers.entries()) {
      // Pills that leave one place together set off a little apart, so each is seen.
      const twins = after.transfers.slice(0, index).filter(other => other.from === move.from).length;
      const depart = after.sequence ? leave : base + lead + twins * MOTION.stagger;
      const land = depart + Math.round(MOTION.travel * LANDS);
      transfers.push({ ...move, depart, land });
      if (after.sequence) leave = land + MOTION.fade;
    }
  }
  const landed = Math.max(base, ...transfers.map(move => move.land));
  const moments = {};
  for (const id of changed) {
    const cell = byId.get(id), was = before.cells[id], now = after.cells[id];
    const arrival = transfers.find(move => move.to === id);
    const sent = transfers.find(move => move.from === id);
    if (!play) moments[id] = 0;
    else if (arrival) moments[id] = arrival.land;
    // A source that leaves goes as its pill sets off; one that stays shows its change first.
    else if (sent) moments[id] = now.tone === "idle" ? sent.depart : base;
    else if (after.then?.includes(id)) moments[id] = landed;
    // A bar the clock reaches starts as the cursor reaches it, and one that ends in this frame changes as it ends;
    // any other change is the state at the frame's time, where the clock stops.
    else if (ticking && cell.column !== undefined) {
      const stops = cell.column + cell.span;
      moments[id] = was.tone === "idle" ? at(cell.column) : stops > before.time && stops < after.time ? at(stops) : clockMs;
    } else moments[id] = base;
  }

  const ends = [
    clock?.duration ?? 0,
    ...bars.map(bar => bar.delay + bar.duration),
    ...coverage.map(item => item.delay + item.duration),
    ...transfers.map(move => move.depart + MOTION.travel),
    ...Object.values(moments).map(moment => moment + MOTION.fade),
  ];
  const end = Math.max(0, ...ends);
  // The sentence waits for what it describes when something travels; a cross-fade alone is read as it happens.
  const evidence = play && (clockMs || transfers.length || after.hold || coverage.length) ? end : 0;
  return { mode, changed, clock, bars, coverage, transfers, moments, end, evidence };
}

const clipTo = elapsed => `inset(0 ${(1 - elapsed) * 100}% 0 0)`;
const PAINT = ["color", "backgroundColor", "borderColor"];

export function mountDiagramMotion(scene, cells, settleReducedMotion) {
  const overlay = scene.querySelector(".diagram-motions");
  const cursor = scene.querySelector(".diagram-time-cursor");
  const links = [...scene.querySelectorAll("[data-link]")];
  const empties = [...scene.querySelectorAll("[data-empty]")];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const running = new Set();

  function animate(node, keyframes, duration, { delay = 0, easing = MOTION.fadeEase, finish = () => {} } = {}) {
    const effect = node.animate(keyframes, { duration, delay, fill: "both", easing });
    running.add(effect);
    const clean = () => { running.delete(effect); finish(); };
    effect.finished.then(() => { effect.cancel(); clean(); }, clean);
    return effect;
  }

  function clear() {
    for (const effect of running) effect.cancel();
    running.clear();
    overlay.replaceChildren();
    for (const ghost of scene.querySelectorAll(".diagram-ghost")) ghost.remove();
  }

  const shown = node => node.getClientRects().length > 0 && getComputedStyle(node).visibility === "visible";
  // What the reader sees now, read before the next frame is painted, so each change starts from where the eye is,
  // even when a seek interrupts a change still under way.
  function capture() {
    const words = node => {
      if (!node || !node.textContent || !shown(node)) return null;
      const style = getComputedStyle(node);
      return {
        text: node.textContent, rect: node.getBoundingClientRect(), font: style.font,
        fit: ["is-tight", "is-dot"].filter(name => node.classList.contains(name)).join(" "),
        ...Object.fromEntries(PAINT.map(key => [key, style[key]])),
      };
    };
    const look = node => node && Object.fromEntries(PAINT.map(key => [key, getComputedStyle(node)[key]]));
    const state = new Map();
    for (const [key, node] of cells) {
      const fill = node.querySelector(".schedule-elapsed");
      state.set(key, {
        shown: shown(node), look: look(node), name: look(node.querySelector(".diagram-name")),
        status: words(node.querySelector(".diagram-status > span")), detail: words(node.querySelector(".diagram-detail")),
        fill: fill && { look: look(fill), clip: getComputedStyle(fill).clipPath },
      });
    }
    return {
      cells: state,
      cursor: cursor && { left: cursor.offsetLeft, top: cursor.offsetTop, height: cursor.offsetHeight },
      links: links.map(shown),
      empties: empties.map(shown),
    };
  }

  function transfer({ from, to, fromAnchor, toAnchor, text }, delay, state) {
    const bounds = scene.getBoundingClientRect();
    const anchor = (cellId, part) => {
      const child = part && cells.get(cellId).querySelector(`[data-anchor="${CSS.escape(part)}"]`);
      if (child) return child.getBoundingClientRect();
      const key = cells.has(part) ? part : cellId;
      const box = cells.get(key).getBoundingClientRect();
      const { elapsed } = state.cells[key];
      if (elapsed === undefined) return box;
      return new DOMRect(box.left, box.top, Math.max(2, box.width * elapsed), box.height);
    };
    const a = anchor(from, fromAnchor), b = anchor(to, toAnchor);
    let startX = a.left + a.width / 2, endX = b.left + b.width / 2;
    if (a.right < b.left) {
      startX = a.right - Math.min(12, a.width / 2);
      endX = b.left + Math.min(12, b.width / 2);
    } else if (b.right < a.left) {
      startX = a.left + Math.min(12, a.width / 2);
      endX = b.right - Math.min(12, b.width / 2);
    }
    const x = startX - bounds.left, y = a.top + a.height / 2 - bounds.top;
    const dx = endX - startX, dy = b.top + b.height / 2 - bounds.top - y;
    const token = document.createElement("span");
    token.className = "diagram-transfer";
    token.textContent = text;
    token.style.left = x + "px";
    token.style.top = y + "px";
    overlay.append(token);
    const travel = (fraction, opacity) => ({
      transform: `translate(-50%, -50%) translate(${dx * fraction}px, ${dy * fraction}px)`, opacity,
    });
    // Each leg keeps its own easing, so the pill is in the air for the planned time and lands when the plan says.
    animate(token, [
      { ...travel(0, 0), offset: 0, easing: MOTION.fadeEase },
      { ...travel(0.05, 1), offset: 0.14, easing: MOTION.travelEase },
      { ...travel(0.98, 1), offset: LANDS, easing: MOTION.fadeEase },
      { ...travel(1, 0), offset: 1 },
    ], MOTION.travel, { delay, easing: "linear", finish: () => token.remove() });
  }

  const fadeIn = (node, delay) => animate(node, [{ opacity: 0 }, { opacity: 1 }], MOTION.fade, { delay });
  // What leaves stays where it was, as it was, while it fades; the settled frame has already let it go.
  const fadeOut = (node, delay, look = {}) => animate(node,
    [{ ...look, opacity: 1, visibility: "visible" }, { ...look, opacity: 0, visibility: "visible" }], MOTION.fade, { delay });
  const recolor = (node, was, delay) => {
    if (!node || !was) return;
    const now = getComputedStyle(node);
    const from = {}, to = {};
    for (const key of PAINT) if (was[key] !== now[key]) [from[key], to[key]] = [was[key], now[key]];
    if (Object.keys(from).length) animate(node, [from, to], MOTION.fade, { delay });
  };

  // Words that change are laid over their old words, which fade out where they stood while the new ones fade in.
  function crossfade(node, was, delay) {
    if (!node) return;
    const now = node.textContent && shown(node) ? node : null;
    if (was && (!now || was.text !== now.textContent || was.color !== getComputedStyle(now).color
      || was.fit !== ["is-tight", "is-dot"].filter(name => now.classList.contains(name)).join(" "))) {
      const ghost = document.createElement("span");
      ghost.className = `diagram-ghost ${was.fit}`.trim();
      ghost.setAttribute("aria-hidden", "true");
      ghost.textContent = was.text;
      node.after(ghost);
      const parent = ghost.offsetParent?.getBoundingClientRect() ?? was.rect;
      const edge = ghost.offsetParent ? [ghost.offsetParent.clientLeft, ghost.offsetParent.clientTop] : [0, 0];
      Object.assign(ghost.style, {
        left: `${was.rect.left - parent.left - edge[0]}px`, top: `${was.rect.top - parent.top - edge[1]}px`,
        width: `${was.rect.width}px`, height: `${was.rect.height}px`, font: was.font,
        ...Object.fromEntries(PAINT.map(key => [key, was[key]])),
      });
      animate(ghost, [{ opacity: 1 }, { opacity: 0 }], MOTION.fade, { delay, finish: () => ghost.remove() });
      if (now) fadeIn(now, delay);
    } else if (!was && now) fadeIn(now, delay);
  }

  function enter(before, after, diagram, mode, snapshot) {
    if (reduced.matches) return 0;
    const plan = motionPlan(before, after, diagram, mode);

    // The cursor starts where it stands, which is mid-way when a seek interrupts it, and so does each bar.
    if (cursor && snapshot.cursor) {
      const was = snapshot.cursor;
      const box = { left: cursor.offsetLeft, top: cursor.offsetTop, height: cursor.offsetHeight };
      if (plan.clock?.restart) animate(cursor, [{ opacity: 0 }, { opacity: 1 }], plan.clock.duration);
      else if (["left", "top", "height"].some(key => was[key] !== box[key])) {
        const { duration, easing } = plan.clock?.duration ? plan.clock : { duration: MOTION.grow, easing: MOTION.ease };
        animate(cursor, [
          { left: `${was.left}px`, top: `${was.top}px`, height: `${was.height}px` },
          { left: `${box.left}px`, top: `${box.top}px`, height: `${box.height}px` },
        ], duration, { easing });
      }
    }
    for (const bar of plan.bars) {
      const fill = cells.get(bar.id).querySelector(".schedule-elapsed");
      const from = snapshot.cells.get(bar.id).fill?.clip ?? clipTo(bar.from);
      animate(fill, [{ clipPath: from }, { clipPath: clipTo(bar.to) }], bar.duration, { delay: bar.delay, easing: bar.easing });
    }
    for (const item of plan.coverage) {
      animate(cells.get(item.id).querySelector(".plan-coverage-fill"), [
        { transform: `scaleX(${item.from})` }, { transform: `scaleX(${item.to})` },
      ], item.duration, { delay: item.delay, easing: item.easing });
    }
    for (const move of plan.transfers) transfer(move, move.depart, after);

    for (const key of plan.changed) {
      const node = cells.get(key), was = snapshot.cells.get(key), delay = plan.moments[key];
      const now = shown(node);
      if (!was.shown && now) fadeIn(node, delay);
      else if (was.shown && !now) fadeOut(node, delay, was.look);
      if (!was.shown || !now) continue;
      recolor(node, was.look, delay);
      recolor(node.querySelector(".diagram-name"), was.name, delay);
      if (was.fill) recolor(node.querySelector(".schedule-elapsed"), was.fill.look, delay);
      crossfade(node.querySelector(".diagram-status > span"), was.status, delay);
      crossfade(node.querySelector(".diagram-detail"), was.detail, delay);
    }

    // A placeholder gives way as the first row arrives and returns as the last one leaves.
    empties.forEach((node, index) => {
      const now = shown(node);
      if (now === snapshot.empties[index]) return;
      const rows = [...node.parentElement.querySelectorAll(":scope > [data-cell]")]
        .map(row => plan.moments[row.dataset.cell]).filter(moment => moment !== undefined);
      if (now) fadeIn(node, Math.max(0, ...rows));
      else fadeOut(node, rows.length ? Math.min(...rows) : 0);
    });
    // A line stands with the end it leads to.
    links.forEach((node, index) => {
      const now = shown(node);
      if (now === snapshot.links[index]) return;
      const delay = plan.moments[diagram.links[index][1]] ?? 0;
      if (now) fadeIn(node, delay);
      else fadeOut(node, delay);
    });
    return plan.evidence;
  }

  function reduceMotion() {
    if (!reduced.matches) return;
    clear();
    settleReducedMotion();
  }
  reduced.addEventListener("change", reduceMotion);
  return {
    capture, enter, clear,
    pause() {
      for (const effect of running) {
        const instant = effect.currentTime;
        effect.pause();
        if (instant !== null) effect.currentTime = instant;
      }
    },
    resume: () => { for (const effect of running) effect.play(); },
    dispose() {
      clear();
      reduced.removeEventListener("change", reduceMotion);
    },
  };
}
