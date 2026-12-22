// The motion of a lesson diagram, on the book's one motion (figure-motion.mjs): the plan of a frame's change, and the
// player that moves its cells, bars, cursor and transfers. On a time axis the clock is linear and equal units take
// equal time, a share of the figure's own frame.
import { LANDS, MOTION, motionRunner } from "./figure-motion.mjs";

export { MOTION };
export const FRAME_MS = 1850;

// How long one unit of the figure's time axis plays.
export const unitMs = diagram => Math.round((diagram.frameMs ?? FRAME_MS) * MOTION.unit);

// How long a pill takes on its way: 1.45 times `travel`, as a flow figure's shortest trip, and half again
// for one that goes by the lane between two places (down, across and up), so its speed stays near a straight trip's. A transfer's `path` says how it goes: none, straight from
// where it leaves to where it lands; "column", straight down or up its own column; "lane", down its column to the
// scene's lane, along the lane and up the column it goes to (Agent Teams).
export // A pill opens from its middle out, at full strength, rather than fading in over the words it leaves from.
const SHUT = { clipPath: "inset(0 50% round 999px)" }, OPEN = { clipPath: "inset(0 0% round 999px)" };
const travelMs = move => Math.round(MOTION.travel * 1.45 * (move.path === "lane" ? 1.5 : 1));

const same = (a, b) => a.status === b.status && a.tone === b.tone && a.detail === b.detail
  && (a.elapsed ?? 0) === (b.elapsed ?? 0) && a.coverage === b.coverage;

// When each part of the change from `before` to `after` moves, in ms from the start. `play` is a frame's own motion,
// whether Play or the next-frame button reached it: the clock runs to the frame's time, a bar grows while the clock is
// on it, and a transfer leaves its source once the source has changed and lands before its target changes. `jump`
// settles a seek, backwards or across frames, at once: the clock and the bars glide, the words cross-fade, and no pill
// travels, since the moves between are not the last frame's. `slots` are the rows of each place a placeholder holds
// while none of them shows ("Nothing run yet"), each a list of cell ids, in the order the scene draws the placeholders.
export function motionPlan(before, after, diagram, mode = "play", slots = []) {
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
      // What it carries shows once it has gone, so the place it reaches never shows its new words under it.
      const land = depart + travelMs(move);
      transfers.push({ ...move, depart, land });
      // In a sequence the next pill leaves once this one's change has shown, or `gap` later, where the view must go
      // from one to the next between them, as on a phone (followCells).
      if (after.sequence) leave = land + (after.gap ?? MOTION.fade);
    }
  }
  const landed = Math.max(base, ...transfers.map(move => move.land));
  // A cascade is the effects of one cause, in the order they follow it: each group a `stagger` after the one before,
  // from where the pill lands, or from the frame's start where nothing travels; a frame may set its own `stagger`,
  // where the view goes from group to group, as on a phone.
  const cascade = new Map((after.cascade ?? []).flatMap((group, index) => group.map(id => [id, index])));
  const stagger = after.stagger ?? MOTION.stagger;
  // What a pill makes appear shows as it lands; in a sequence with one for each pill, as its own pill lands.
  const thenAt = id => after.sequence && after.then.length === transfers.length
    ? transfers[after.then.indexOf(id)].land : landed;
  const moments = {};
  for (const id of changed) {
    const cell = byId.get(id), was = before.cells[id], now = after.cells[id];
    const arrival = transfers.find(move => move.to === id);
    const sent = transfers.find(move => move.from === id);
    if (!play) moments[id] = 0;
    else if (cascade.has(id)) moments[id] = (transfers.length ? landed : base) + cascade.get(id) * stagger;
    else if (arrival) moments[id] = arrival.land;
    // A source that leaves goes as its pill sets off; one that stays shows its change first.
    else if (sent) moments[id] = now.tone === "idle" ? sent.depart : base;
    else if (after.then?.includes(id)) moments[id] = thenAt(id);
    // A bar the clock reaches starts as the cursor reaches it, and one that ends in this frame changes as it ends;
    // any other change is the state at the frame's time, where the clock stops.
    else if (ticking && cell.column !== undefined) {
      const stops = cell.column + cell.span;
      moments[id] = was.tone === "idle" ? at(cell.column) : stops > before.time && stops < after.time ? at(stops) : clockMs;
    } else moments[id] = base;
  }
  // In a figure that grows, a line to a new end is drawn from the end it leaves, and the new end stands as the line's
  // tip reaches it, so a child is seen to come from its parent.
  const lines = [];
  if (play && diagram.grows) {
    diagram.links.forEach(([, to], index) => {
      if (!changed.includes(to) || before.cells[to].tone !== "idle" || after.cells[to].tone === "idle") return;
      lines.push({ index, delay: moments[to], duration: MOTION.grow });
      moments[to] += Math.round(MOTION.grow * LANDS);
    });
  }

  // A placeholder gives way as the first row of its place arrives and returns as the last one leaves, never over it:
  // it has gone as the row starts to show, and comes back once the row has gone, so their words never share the spot.
  // A row that would come sooner than the placeholder can go waits for it: under Play the whole frame waits, so what
  // the row causes still follows it; in a seek, where nothing travels, the row alone.
  const shows = (state, ids) => ids.filter(id => state.cells[id].tone !== "idle");
  const first = ids => Math.min(...shows(after, ids).map(id => moments[id]));
  const opening = slots.filter(ids => !shows(before, ids).length && shows(after, ids).length);
  const wait = Math.max(0, ...opening.map(ids => MOTION.fade - first(ids)));
  if (wait && play) {
    if (clock) clock.delay += wait;
    for (const item of [...bars, ...coverage, ...lines]) item.delay += wait;
    for (const move of transfers) [move.depart, move.land] = [move.depart + wait, move.land + wait];
    for (const id of Object.keys(moments)) moments[id] += wait;
  } else if (wait) for (const ids of opening) for (const id of shows(after, ids)) moments[id] += wait;
  const placeholders = slots.map(ids => {
    const [was, now] = [!shows(before, ids).length, !shows(after, ids).length];
    if (was === now) return null;
    if (!now) return { show: false, delay: Math.max(0, first(ids) - MOTION.fade) };
    const rows = shows(before, ids).map(id => moments[id]).filter(moment => moment !== undefined);
    return { show: true, delay: Math.max(0, ...rows) + (rows.length ? MOTION.fade : 0) };
  });

  const ends = [
    ...lines.map(line => line.delay + line.duration),
    clock?.duration ?? 0,
    ...bars.map(bar => bar.delay + bar.duration),
    ...coverage.map(item => item.delay + item.duration),
    ...transfers.map(move => move.depart + travelMs(move)),
    ...Object.values(moments).map(moment => moment + MOTION.fade),
  ];
  const end = Math.max(0, ...ends);
  // The sentence waits for what it describes when something travels, a line grows to a new end or a row waits for its
  // placeholder to go, so it never names a child before the child stands; a cross-fade alone is read as it happens.
  const evidence = play && (clockMs || transfers.length || lines.length || after.hold || coverage.length || wait
    || after.stagger) ? end : 0;
  return { mode, changed, clock, bars, coverage, transfers, lines, moments, placeholders, end, evidence };
}

const clipTo = elapsed => `inset(0 ${(1 - elapsed) * 100}% 0 0)`;

export function mountDiagramMotion(scene, cells, settleReducedMotion) {
  const overlay = scene.querySelector(".diagram-motions");
  const cursor = scene.querySelector(".diagram-time-cursor");
  const links = [...scene.querySelectorAll("[data-link]")];
  const empties = [...scene.querySelectorAll("[data-empty]")];
  // The rows each placeholder holds the place of: the cells beside it.
  const slots = empties.map(node => [...node.parentElement.querySelectorAll(":scope > [data-cell]")].map(row => row.dataset.cell));
  const runner = motionRunner(scene);
  const { reduced, animate, shown, look, words, fadeIn, fadeOut, recolor, crossfade } = runner;

  function clear() {
    runner.clear();
    overlay.replaceChildren();
  }

  // What the reader sees now, read before the next frame is painted, so each change starts from where the eye is,
  // even when a seek interrupts a change still under way.
  function capture() {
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

  // A pill that goes by right angles, as Agent Teams sends one. It keeps to its own column, as near the column's right
  // edge as its width lets it, where rows seldom have words: straight down (or up) the column to where it lands, or
  // down to the scene's lane (`[data-lane]`), along the lane and up the column it goes to. A column is a cell's
  // `[data-member]`; a cell in none, as a task on the Board is, is reached in the column the pill goes down.
  function routed(move, a, b, delay, bounds) {
    const zoom = overlay.currentCSSZoom || 1;
    const token = document.createElement("span");
    token.className = "diagram-transfer";
    token.textContent = move.text;
    overlay.append(token);
    const half = token.getBoundingClientRect().width / 2;
    const column = id => cells.get(id).closest("[data-member]")?.getBoundingClientRect();
    const x = (box, cell) => box ? box.right - half - 10 : cell.left + cell.width / 2;
    const x0 = x(column(move.from) ?? column(move.to), a);
    const [y0, y1] = [a.top + a.height / 2, b.top + b.height / 2];
    let points = [[x0, y0], [x0, y1]];
    if (move.path === "lane") {
      const lane = scene.querySelector("[data-lane]").getBoundingClientRect();
      const ly = lane.top + lane.height / 2, x1 = x(column(move.to), b);
      points = [[x0, y0], [x0, ly], [x1, ly], [x1, y1]];
    }
    // In the scene's own pixels, from where the pill sets off.
    const local = points.map(([px, py]) => [(px - bounds.left) / zoom, (py - bounds.top) / zoom]);
    const [sx, sy] = local[0];
    token.style.left = sx + "px";
    token.style.top = sy + "px";
    const legs = local.slice(1).map(([px, py], i) => Math.hypot(px - local[i][0], py - local[i][1]));
    const total = legs.reduce((sum, leg) => sum + leg, 0) || 1;
    const shares = legs.map((_, i) => legs.slice(0, i + 1).reduce((sum, leg) => sum + leg, 0) / total);
    const point = share => {
      const i = Math.max(0, shares.findIndex(end => share <= end + 1e-9));
      const start = i ? shares[i - 1] : 0, part = shares[i] > start ? (share - start) / (shares[i] - start) : 1;
      const [ax, ay] = local[i], [bx, by] = local[i + 1];
      return [ax + (bx - ax) * part, ay + (by - ay) * part];
    };
    const pose = (share, opacity) => {
      const [px, py] = point(share);
      return { transform: `translate(-50%, -50%) translate(${px - sx}px, ${py - sy}px)`, opacity };
    };
    // It opens where it leaves, whole from its middle out, so the words it leaves from never show through it; eases
    // into its way, keeps one speed round its corners, eases out and fades as it lands, at the moment the plan says.
    const corners = shares.slice(0, -1).filter(share => share > 0.06 && share < 0.97);
    const when = share => 0.14 + (LANDS - 0.14) * (share - 0.05) / 0.93;
    animate(token, [
      { ...pose(0, 1), ...SHUT, offset: 0, easing: MOTION.fadeEase },
      { ...pose(0.05, 1), ...OPEN, offset: 0.14, easing: corners.length ? "cubic-bezier(0.42, 0, 1, 1)" : MOTION.flightEase },
      ...corners.map((share, i) => ({ ...pose(share, 1), ...OPEN, offset: when(share),
        easing: i === corners.length - 1 ? "cubic-bezier(0, 0, 0.58, 1)" : "linear" })),
      { ...pose(0.98, 1), ...OPEN, offset: LANDS, easing: MOTION.fadeEase },
      { ...pose(1, 0), ...OPEN, offset: 1 },
    ], travelMs(move), { delay, easing: "linear", finish: () => token.remove() });
  }

  function transfer(move, delay, state) {
    const { from, to, fromAnchor, toAnchor, text } = move;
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
    if (move.path) return routed(move, a, b, delay, bounds);
    let startX = a.left + a.width / 2, endX = b.left + b.width / 2;
    if (a.right < b.left) {
      startX = a.right - Math.min(12, a.width / 2);
      endX = b.left + Math.min(12, b.width / 2);
    } else if (b.right < a.left) {
      startX = a.left + Math.min(12, a.width / 2);
      endX = b.right - Math.min(12, b.width / 2);
    }
    // A bar wider than what the scene shows (`.is-wide`), as Evolve's archive is on a phone, is met straight across
    // the rows from the other end, so the pill never sets off from or lands at a part of it out of view.
    const across = (x, box) => Math.max(box.left + 12, Math.min(box.right - 12, x));
    if (cells.get(to).classList.contains("is-wide")) endX = across(startX, b);
    else if (cells.get(from).classList.contains("is-wide")) startX = across(endX, a);
    // A scene scaled to its card draws in its own pixels, which are the page's divided by its zoom.
    // One over the other, the pill leaves by the edge that faces where it goes and lands at that place's near edge,
    // so it never stands over the words of the row it leaves or of the one it reaches.
    let startY = a.top + a.height / 2, endY = b.top + b.height / 2;
    if (a.right >= b.left && b.right >= a.left) {
      if (b.bottom <= a.top) [startY, endY] = [a.top, b.bottom];
      else if (a.bottom <= b.top) [startY, endY] = [a.bottom, b.top];
    }
    const zoom = overlay.currentCSSZoom || 1;
    const x = (startX - bounds.left) / zoom, y = (startY - bounds.top) / zoom;
    const dx = (endX - startX) / zoom, dy = (endY - bounds.top) / zoom - y;
    const token = document.createElement("span");
    token.className = "diagram-transfer";
    token.textContent = text;
    token.style.left = x + "px";
    token.style.top = y + "px";
    overlay.append(token);
    const travel = (fraction, opacity) => ({
      transform: `translate(-50%, -50%) translate(${dx * fraction}px, ${dy * fraction}px)`, opacity,
    });
    // Each leg keeps its own easing, so the pill is in the air for the planned time and lands when the plan says. It
    // opens whole where it leaves, as a routed one does.
    animate(token, [
      { ...travel(0, 1), ...SHUT, offset: 0, easing: MOTION.fadeEase },
      { ...travel(0.05, 1), ...OPEN, offset: 0.14, easing: MOTION.flightEase },
      { ...travel(0.98, 1), ...OPEN, offset: LANDS, easing: MOTION.fadeEase },
      { ...travel(1, 0), ...OPEN, offset: 1 },
    ], travelMs(move), { delay, easing: "linear", finish: () => token.remove() });
  }

  // The plan of the last change entered, whose times a view that goes from move to move follows (`planned`).
  let last = null;
  function enter(before, after, diagram, mode, snapshot) {
    last = null;
    if (reduced.matches) return 0;
    const plan = motionPlan(before, after, diagram, mode, slots);
    last = plan;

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
        ], duration, { delay: plan.clock?.delay ?? 0, easing });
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
      crossfade(node.querySelector(".diagram-status > span"), was.status, delay, { apart: true });
      crossfade(node.querySelector(".diagram-detail"), was.detail, delay);
    }

    // A placeholder goes before its place's first row shows, and comes back once the last has gone (motionPlan).
    empties.forEach((node, index) => {
      const now = shown(node);
      if (now === snapshot.empties[index]) return;
      const delay = plan.placeholders[index]?.delay ?? 0;
      if (now) fadeIn(node, delay);
      else fadeOut(node, delay);
    });
    // A line stands with the end it leads to; one the plan grows is drawn from its start, its arrowhead put back
    // once its tip has arrived.
    links.forEach((node, index) => {
      const now = shown(node);
      if (now === snapshot.links[index]) return;
      const line = now && plan.lines.find(item => item.index === index);
      const length = line && node.getTotalLength ? node.getTotalLength() : 0;
      if (length) {
        const head = node.getAttribute("marker-end");
        node.removeAttribute("marker-end");
        animate(node, [{ strokeDasharray: `${length}`, strokeDashoffset: length },
          { strokeDasharray: `${length}`, strokeDashoffset: 0 }], line.duration, {
          delay: line.delay, easing: MOTION.ease,
          finish: () => { if (head && !node.hasAttribute("marker-end")) node.setAttribute("marker-end", head); },
        });
        return;
      }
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
    planned: () => last,
    pause: runner.pause,
    resume: runner.resume,
    dispose() {
      clear();
      reduced.removeEventListener("change", reduceMotion);
    },
  };
}
