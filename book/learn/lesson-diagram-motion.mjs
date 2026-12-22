// The motion of a lesson diagram, on the book's one motion (figure-motion.mjs): the plan of a frame's change, and the
// player that moves its cells, bars, cursor and transfers. On a time axis the clock is linear and equal units take
// equal time, a share of the figure's own frame.
import { LANDS, MOTION, motionRunner } from "./figure-motion.mjs";

export { MOTION };
export const FRAME_MS = 1850;

// How long one unit of the figure's time axis plays.
export const unitMs = diagram => Math.round((diagram.frameMs ?? FRAME_MS) * MOTION.unit);

// How long a pill takes on its way: 1.45 times `travel`, as a flow figure's shortest trip, and half again
// for one that goes by the lane between two places (down, across and up), so its speed stays near a straight trip's.
// A transfer's `path` says how it goes: none, straight from where it leaves to where it lands; "column", by right
// angles out of its own column, as a call goes down a role's column into the reply (Handoffs); "lane", down its column
// to the scene's lane, along the lane and up the column it goes to (Agent Teams).
const travelMs = move => Math.round(MOTION.travel * 1.45 * (move.path === "lane" ? 1.5 : 1));
// A pill opens from its middle out, at full strength, rather than fading in over the words it leaves from.
const SHUT = { clipPath: "inset(0 50% round 999px)" }, OPEN = { clipPath: "inset(0 0% round 999px)" };

// Where a pill stands, in page pixels: boxes are { left, top, right, bottom }, a point is [x, y] and a pill's `size`
// is { width, height }. On its way a pill keeps 2px off any words it is not over by right (CLEAR); at rest, where it
// opens and where it lands, 6px (APART), so it never reads as one phrase with the words beside it. Where no spot near
// its cell stands 6px off them, it stands 2px off.
const CLEAR = 2, APART = 6;
const boxAt = ([x, y], { width, height }) =>
  ({ left: x - width / 2, top: y - height / 2, right: x + width / 2, bottom: y + height / 2 });
const meets = (a, b, gap = 0) => a.left < b.right + gap && b.left < a.right + gap && a.top < b.bottom + gap
  && b.top < a.bottom + gap;
const inside = (a, b) => a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom;
// Whether a pill that goes straight from `from` to `to` passes clear of `words`, looked at every 4px of its way.
const clearWay = (from, to, size, words) => {
  const span = { left: Math.min(from[0], to[0]) - size.width, right: Math.max(from[0], to[0]) + size.width,
    top: Math.min(from[1], to[1]) - size.height, bottom: Math.max(from[1], to[1]) + size.height };
  const near = words.filter(line => meets(span, line, CLEAR));
  const count = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 4);
  for (let i = 0; i <= count; i++) {
    const share = count ? i / count : 1;
    const pill = boxAt([from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share], size);
    if (near.some(line => meets(pill, line, CLEAR))) return false;
  }
  return true;
};

// The spots near `box`, a cell, where a pill may open or land, the nearest `ideal` first: touching the cell or 6px
// off it, inside `bounds`, and `gap` off every line of `words`.
const freeSpots = (ideal, box, size, words, bounds, gap = CLEAR, step = 3) => {
  const spots = [ideal], [w, h] = [size.width / 2 + 6, size.height / 2 + 6];
  for (let x = box.left - w; x <= box.right + w; x += step)
    for (let y = box.top - h; y <= box.bottom + h; y += step) spots.push([x, y]);
  const cost = ([x, y]) => (x - ideal[0]) ** 2 + (2 * (y - ideal[1])) ** 2;
  spots.sort((p, q) => cost(p) - cost(q));
  return spots.filter(spot => {
    const pill = boxAt(spot, size);
    return inside(pill, bounds) && !words.some(line => meets(pill, line, gap));
  }).map(spot => ({ spot, cost: cost(spot) }));
};

// The spot nearest `ideal` where a pill opens at, or lands at, `box`, a cell: touching the cell or 6px off it, inside
// `bounds`, and `gap` off every line of `words`, the lines of words it must not cover (at its source, every line but
// the source's own; where it lands, the target's too). A pill that comes straight from `from` lands where its way there
// passes clear of the words on `way`, or else of `keep` alone, the target's words, which it never crosses. Where no
// spot near the cell is clear, the ideal one.
export function spotAt(ideal, box, size, words, bounds, { from, way = words, keep = [], step = 3, gap = CLEAR } = {}) {
  const free = freeSpots(ideal, box, size, words, bounds, gap, step).map(({ spot }) => spot);
  if (!from) return free[0] ?? ideal;
  const near = free.slice(0, 2400);
  return near.find(spot => clearWay(from, spot, size, way)) ?? near.find(spot => clearWay(from, spot, size, keep))
    ?? free[0] ?? ideal;
}

// The places a pill may rest at, as it opens over its source or lands at its target: for each of `tiers`, a list of
// words and the gap it keeps from them, the strictest first, the nearest free spot over `box` and the nearest off each
// of its sides and each of its corners, so a narrow cell, as a bar that has just started, still has spots above and
// below it, each with its tier and how far it stands from `ideal`. A pill that may go off one side or another of its
// cell so chooses the side whose way is clear (`wayBetween`).
export function restsAt(ideal, box, size, tiers, bounds, step = 3) {
  const side = ([x, y]) => [y < box.top ? "top" : y > box.bottom ? "bottom" : "",
    x < box.left ? "left" : x > box.right ? "right" : ""].filter(Boolean).join("-") || "over";
  const rests = [];
  tiers.forEach(([words, gap], tier) => {
    const seen = new Set();
    for (const { spot, cost } of freeSpots(ideal, box, size, words, bounds, gap, step)) {
      if (seen.has(side(spot))) continue;
      seen.add(side(spot));
      rests.push({ spot, tier, cost, side: side(spot) });
    }
  });
  return rests.length ? rests : [{ spot: ideal, tier: tiers.length, cost: 0, side: "over" }];
}

// The way a pill goes straight, from one of `starts` to one of `ends` (restsAt): a pair whose way passes clear of
// `way`, the words it must not cross, or else of `keep`, its target's words, the strictest tiers and the spots
// nearest their ideals first; `clear` says whether its way passes clear of `way`.
export function wayBetween(starts, ends, size, way, keep = []) {
  let best = null;
  for (const start of starts) for (const end of ends) {
    const words = typeof way === "function" ? way(start.spot) : way;
    const fault = clearWay(start.spot, end.spot, size, words) ? 0 : clearWay(start.spot, end.spot, size, keep) ? 1 : 2;
    const rank = [fault, start.tier + end.tier, start.cost + end.cost];
    if (!best || sooner(rank, best.rank)) best = { rank, points: [start.spot, end.spot] };
  }
  return { points: best.points, clear: best.rank[0] === 0 };
}
// Whether one ranking comes before another, its first values first.
const sooner = (a, b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
};
// Whether a way of straight legs passes clear of `words`, and how much of them it covers on its way, looked at every
// 4px: the share of the pill each line is under, and one more for a line that runs on past its ends.
const clearRoute = (points, size, words) =>
  points.slice(1).every((point, i) => clearWay(points[i], point, size, words));
const crossed = (points, size, words) => {
  let sum = 0;
  points.slice(1).forEach((to, i) => {
    const from = points[i], count = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 4);
    for (let n = 1; n <= count; n++) {
      const pill = boxAt([from[0] + (to[0] - from[0]) * n / count, from[1] + (to[1] - from[1]) * n / count], size);
      for (const line of words) {
        if (!meets(pill, line)) continue;
        const area = (Math.min(pill.right, line.right) - Math.max(pill.left, line.left))
          * (Math.min(pill.bottom, line.bottom) - Math.max(pill.top, line.top));
        sum += area / (size.width * size.height) + (line.left < pill.left - 1 || line.right > pill.right + 1 ? 1 : 0);
      }
    }
  });
  return sum;
};
// The way a pill takes by right angles from `start`, a point, or the cheapest of a list of [point, cost] where it may
// set out, to the edge of `land.box` that faces it (`land.edge`, "top" or "bottom"), from inside the place it stands in
// (`land.home`, its index in `places`, or -1 for none), or to the spot `land.at`, or the cheapest of a list of [point,
// cost] there, the corners where it turns included, through a grid inside `bounds`: lines every `step` pixels and down
// the middle of every gap between words where the pill fits. It keeps its whole box out of `others`, the boxes it must
// never stand over (another place's rows), and goes from one of its own `places` (where it leaves and where it lands)
// to the other only out of both; over the empty rest of the places in `beside` it may lean, by no more than half its
// width past its own place's edge and at a toll, where its own place leaves no clear way, as down the edge of the
// column next to its own; where `ways` are given, as Agent Teams' lane, out of its places it keeps to them. Each line
// of `words` has its `toll`, what a pixel of way over it costs more than one in the clear, and 8 while the pill still
// meets one of the line's `leaves`, the spots it may open at over that line, which it is free to leave: it crosses
// words only where no way is clear, however long, and then the fewest it can, where it covers least, a whole short line
// rather than part of a long one, whose ends would show beside it; it keeps a little off them where it can and turns as
// seldom as it can. It lands over none of `lands`, the words on screen as it lands, 6px off them where it can, as near
// `land.ideal` as the way lets it. Where nothing reaches the edge, it goes straight there.
export function routeAround(start, land, size, { words = [], lands: landWords = [], places = [], others = [],
  beside = [], ways, bounds, step = 6 }) {
  const starts = typeof start[0] === "number" ? [[start, 0]] : start;
  const { box, edge, home: landsIn = -1 } = land;
  const spots = land.at && (typeof land.at[0] === "number" ? [[land.at, 0]] : land.at);
  const ideal = spots ? spots[0][0] : land.ideal;
  const edgeY = spots ? ideal[1] : edge === "top" ? box.top : box.bottom;
  const inset = ({ left, top, right, bottom }) => ({ left: left + 4, top: top + 4, right: right - 4,
    bottom: bottom - 4 });
  const walls = others.map(inset);
  // The grid's lines: every `step`; the middle of each gap between words or walls that the pill just fits, which the
  // steps might miss, or misses by a pixel, where no wider gap leads on; and each spot where the pill stands against a
  // wall, so where it must cross words it crosses as few of them as the wall lets it.
  const axis = (from, to, marks, lows, highs, room, edges) => {
    for (let v = from; v <= to; v += step) marks.push(v);
    for (const low of lows) for (const high of highs) {
      if (high - low >= room - 2 * CLEAR - 1 && high - low <= room + 2 * step) marks.push((low + high) / 2);
    }
    for (const [low, high] of edges) marks.push(low - room / 2, high + room / 2);
    return [...new Set(marks.map(v => Math.round(v * 2) / 2))].filter(v => v >= from && v <= to).sort((p, q) => p - q);
  };
  const within = (place, [x, y], slack = 0) => place && x >= place.left - slack && x <= place.right + slack
    && y >= place.top - slack && y <= place.bottom + slack;
  const lines = words.map(line => line.box);
  const ends = spots ?? [[[ideal[0], edgeY], 0]];
  const xs = axis(bounds.left + size.width / 2, bounds.right - size.width / 2,
    [...starts.map(([p]) => p[0]), ...ends.map(([p]) => p[0])],
    [...lines.map(l => l.right + CLEAR), ...walls.map(w => w.right)],
    [...lines.map(l => l.left - CLEAR), ...walls.map(w => w.left)],
    size.width, walls.map(w => [w.left, w.right]));
  const ys = axis(bounds.top + size.height / 2, bounds.bottom - size.height / 2,
    [...starts.map(([p]) => p[1]), ...ends.map(([p]) => p[1])],
    [...lines.map(l => l.bottom + CLEAR), ...walls.map(w => w.bottom)],
    [...lines.map(l => l.top - CLEAR), ...walls.map(w => w.top)],
    size.height, walls.map(w => [w.top, w.bottom]));
  const [nx, ny] = [xs.length, ys.length];
  const near = v => Math.round(v * 2) / 2;
  // The grid point at a spot, or -1 where the grid has none; and the cheapest cost of setting out from each.
  const pointAt = ([x, y]) => {
    const [i, j] = [xs.indexOf(near(x)), ys.indexOf(near(y))];
    return i < 0 || j < 0 ? -1 : j * nx + i;
  };
  const setOut = new Map();
  for (const [spot, cost] of starts) {
    const k = pointAt(spot);
    if (k >= 0 && !(setOut.get(k) <= cost)) setOut.set(k, cost);
  }
  const home = new Int8Array(nx * ny), toll = new Float32Array(nx * ny);
  const goal = new Float32Array(nx * ny).fill(Infinity);
  // What each column of the grid may meet, looked up once.
  const reach = (list, box, i, gap) => list.filter(item => box(item).left < xs[i] + size.width / 2 + gap
    && box(item).right > xs[i] - size.width / 2 - gap);
  const columns = xs.map((x, i) => ({ words: reach(words, line => line.box, i, 10), walls: reach(walls, w => w, i, 0),
    beside: reach(beside, place => inset(place), i, 0) }));
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const k = j * nx + i, point = [xs[i], ys[j]], pill = boxAt(point, size), column = columns[i];
    home[k] = places.findIndex(place => within(place, point));
    // Into another place it leans, by no more than half its width past the edge of its own, never deeper.
    const into = home[k] < 0 && beside.some(place => within(place, point));
    const leans = into && places.some(place => place && point[0] >= place.left - size.width / 2
      && point[0] <= place.right + size.width / 2 && point[1] >= place.top && point[1] <= place.bottom);
    if (!setOut.has(k) && (column.walls.some(wall => meets(pill, wall)) || into && !leans
      || ways && home[k] < 0 && !leans && !ways.some(way => point[1] >= way.top && point[1] <= way.bottom))) {
      toll[k] = Infinity;
      continue;
    }
    // Over words, the toll grows with how much of the pill they are under, and more where a line runs on past either
    // of its ends, the more the more of it the pill hides, so where it must cross a row it crosses the row's end, by as
    // little of it as it can, or a short line whole, rather than its middle.
    let over = 0, close = false;
    for (const line of column.words) {
      if (!meets(pill, line.box, 10)) continue;
      close = true;
      if (!meets(pill, line.box, CLEAR)) continue;
      const covered = Math.max(0, Math.min(pill.right, line.box.right + CLEAR)
        - Math.max(pill.left, line.box.left - CLEAR))
        * Math.max(0, Math.min(pill.bottom, line.box.bottom + CLEAR) - Math.max(pill.top, line.box.top - CLEAR));
      const hidden = Math.min(pill.right, line.box.right) - Math.max(pill.left, line.box.left);
      const cut = meets(pill, line.box) && (line.box.left < pill.left - 1 || line.box.right > pill.right + 1)
        ? 0.5 + hidden / 12 : 0;
      const leaving = line.leaves?.some(spot => meets(pill, boxAt(spot, size)));
      over += (leaving ? 8 : line.toll) * (0.2 + covered / (size.width * size.height) + cut);
    }
    // Over another place, where it goes only where its own leaves no clear way, each pixel costs a little more.
    toll[k] = over + (column.beside.some(place => meets(pill, inset(place))) ? 3 : 0) || (close ? 0.6 : 0);
  }
  // It lands on the target's edge from inside the target's place, which that edge may bound to the pixel, or at its
  // spot; 6px off the words on screen where it can, else 2px.
  const landing = gap => {
    if (spots) {
      for (const [spot, cost] of spots) {
        const k = pointAt(spot);
        if (k >= 0 && toll[k] < Infinity) goal[k] = Math.min(goal[k], cost);
      }
      return goal.some(cost => cost < Infinity);
    }
    for (let i = 0; i < nx; i++) {
      const j = ys.indexOf(near(edgeY)), k = j * nx + i, point = [xs[i], ys[j]], pill = boxAt(point, size);
      if (j < 0 || toll[k] === Infinity) continue;
      const lands = (landsIn < 0 ? home[k] < 0 : within(places[landsIn], point, 1))
        && pill.right > box.left && pill.left < box.right && !landWords.some(line => meets(pill, line, gap));
      if (lands) goal[k] = 0.3 * Math.abs(xs[i] - ideal[0]);
    }
    return goal.some(cost => cost < Infinity);
  };
  if (!landing(APART)) landing(CLEAR);
  // A* over (point, heading), a turn costing as much as 40px of way, guided by the least way left to the edge or the
  // spot; the way ends at the cheapest goal.
  const TURN = 40, steps = [[1, 0], [-1, 0], [0, 1], [0, -1]], SINK = nx * ny * 5;
  const best = new Float64Array(SINK + 1).fill(Infinity), back = new Int32Array(SINK + 1).fill(-1);
  // A binary heap of states by cost, kept in typed arrays that double as they fill.
  let costs = new Float64Array(1024), states = new Int32Array(1024), queued = 0;
  const push = (cost, state) => {
    if (queued === costs.length) {
      const [c, s] = [new Float64Array(queued * 2), new Int32Array(queued * 2)];
      c.set(costs);
      s.set(states);
      [costs, states] = [c, s];
    }
    let c = queued++;
    while (c > 0 && costs[(c - 1) >> 1] > cost) {
      const p = (c - 1) >> 1;
      costs[c] = costs[p];
      states[c] = states[p];
      c = p;
    }
    costs[c] = cost;
    states[c] = state;
  };
  const pop = () => {
    const top = [costs[0], states[0]], cost = costs[--queued], state = states[queued];
    let p = 0;
    for (;;) {
      let m = 2 * p + 1;
      if (m >= queued) break;
      if (m + 1 < queued && costs[m + 1] < costs[m]) m++;
      if (costs[m] >= cost) break;
      costs[p] = costs[m];
      states[p] = states[m];
      p = m;
    }
    costs[p] = cost;
    states[p] = state;
    return top;
  };
  const remaining = state => {
    if (state === SINK) return 0;
    const k = Math.floor(state / 5), x = xs[k % nx], y = ys[Math.floor(k / nx)];
    if (!spots) return Math.abs(y - edgeY);
    let least = Infinity;
    for (const [p] of spots) least = Math.min(least, Math.abs(x - p[0]) + Math.abs(y - p[1]));
    return least;
  };
  const offer = (cost, state, from) => {
    if (cost >= best[state]) return;
    best[state] = cost;
    back[state] = from;
    push(cost + remaining(state), state);
  };
  for (const [k, cost] of setOut) if (cost < best[k * 5 + 4]) offer(cost, k * 5 + 4, -1);
  while (queued) {
    const [rank, state] = pop(), cost = best[state];
    if (rank > cost + remaining(state) + 1e-6) continue;
    if (state === SINK) break;
    const k = Math.floor(state / 5), heading = state % 5;
    if (goal[k] < Infinity) offer(cost + goal[k], SINK, state);
    const [i, j] = [k % nx, Math.floor(k / nx)];
    for (let turn = 0; turn < 4; turn++) {
      const [ni, nj] = [i + steps[turn][0], j + steps[turn][1]];
      if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
      const n = nj * nx + ni;
      // From one of its places to the other only by the way out of both.
      if (toll[n] === Infinity || home[k] >= 0 && home[n] >= 0 && home[k] !== home[n]) continue;
      const length = Math.abs(xs[ni] - xs[i]) + Math.abs(ys[nj] - ys[j]);
      offer(cost + length * (1 + toll[n]) + (heading !== 4 && heading !== turn ? TURN : 0), n * 5 + turn, state);
    }
  }
  if (back[SINK] < 0) return [starts[0][0], [ideal[0], edgeY]];
  const way = [];
  for (let state = back[SINK]; state >= 0; state = back[state]) {
    const k = Math.floor(state / 5);
    way.unshift([xs[k % nx], ys[Math.floor(k / nx)]]);
  }
  // Only the corners: a point where the way goes on straight is dropped.
  return way.filter((point, index) => {
    if (index === 0 || index === way.length - 1) return true;
    const [p, q] = [way[index - 1], way[index + 1]];
    return !(p[0] === point[0] && q[0] === point[0]) && !(p[1] === point[1] && q[1] === point[1]);
  });
}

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
      lines: wordLines(),
    };
  }

  // Whether two lines of words are one, the same words where they stood.
  const oneLine = line => other => other.node === line.node && Math.abs(other.box.left - line.box.left) < 0.5
    && Math.abs(other.box.top - line.box.top) < 0.5;
  // The lines of words the scene shows now, in page pixels, each with the cell it is in: a pill keeps off them.
  function wordLines() {
    const lines = [], range = document.createRange();
    const walker = document.createTreeWalker(scene, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode, holder = text.parentElement;
      if (!text.textContent.trim() || overlay.contains(holder)) continue;
      if (getComputedStyle(holder).visibility !== "visible") continue;
      range.selectNodeContents(text);
      const cell = holder.closest("[data-cell]");
      for (const box of range.getClientRects()) if (box.width && box.height) lines.push({ box, cell, node: holder });
    }
    return lines;
  }

  // A pill opens whole over its source, where it covers no other cell's words, travels and lands at its target's
  // near edge, beside the target's words, never over them. Straight, it leaves a place one stands over the other by the
  // edge that faces where it goes, and else by the end that does, and lands at the edge of the target that faces it;
  // where no straight way is clear it goes by right angles round the words. With a `path` it goes by right angles
  // (`routeAround`): it opens over the middle of its source, or beside it, goes along the empty ways between rows, out
  // of every other place's rows, and turns down or up only where the way is clear.
  function transfer(move, plan, snapshot, state) {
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
    const token = document.createElement("span");
    token.className = "diagram-transfer";
    token.textContent = text;
    overlay.append(token);
    const { width, height } = token.getBoundingClientRect();
    const size = { width, height };
    // The words on screen between two moments of its way, `t0` and `t1`: a cell's old words until it has changed, its
    // new ones once it changes; words in no cell, before and after alike.
    const source = cells.get(from), target = cells.get(to);
    const changed = new Set(plan.changed), after = wordLines();
    const moment = ({ cell }) => cell && changed.has(cell.dataset.cell) ? plan.moments[cell.dataset.cell] : null;
    const onScreen = (t0, t1) => [
      ...after.filter(line => moment(line) === null || moment(line) < t1),
      ...snapshot.lines.filter(line => moment(line) === null ? !line.cell && !after.some(oneLine(line))
        : moment(line) + MOTION.fade > t0),
    ];
    const T = travelMs(move), gone = move.depart + T;
    // It opens 6px off every line of words it does not cover, its source's own included where it can, and else over
    // those but off every other cell's; it lands 6px off every line on screen as it lands, its source's and its
    // target's, where it can, else 2px. On its way it covers no words but those it opened over, where it can help it.
    const mine = line => line.cell === source || source.contains(line.cell);
    const boxes = list => list.map(line => line.box);
    const others = list => boxes(list.filter(line => !mine(line)));
    const lines = onScreen(move.depart + 0.15 * T, move.depart + 0.8 * T);
    const opening = onScreen(move.depart, move.depart);
    const [opens, lands] = [others(opening), boxes(onScreen(gone, gone))];
    const room = { left: bounds.left + 1, top: bounds.top + 1, right: bounds.right - 1, bottom: bounds.bottom - 1 };
    const rests = [[[...opens, ...boxes(opening.filter(mine))], APART], [opens, APART], [opens, CLEAR]];
    const landings = [[lands, APART], [lands, CLEAR]];
    // The words of its source it covers as it opens at `start`, which it may leave; any other it keeps off.
    const left = start => line => mine(line) && meets(boxAt(start, size), line.box, CLEAR);
    // Where a way by right angles may set out or end, each at its `cost`: the strictest spot over the cell and those
    // off its sides in the strictest tier they have. A line is cheap to leave only near the spot that opened over it.
    const restsFor = (spots, cost) => {
      const over = spots.find(rest => rest.side === "over"), off = spots.filter(rest => rest.side !== "over");
      return [over, ...off.filter(rest => rest.tier === off[0]?.tier)].filter(Boolean)
        .map(rest => [rest.spot, cost(rest, rest === over)]);
    };
    const tolls = (starts, toll) => lines.map(line => ({ box: line.box, toll: toll(line),
      leaves: starts.map(([spot]) => spot).filter(spot => left(spot)(line)) }));
    const wayFrom = start => boxes(lines.filter(line => !left(start)(line)));

    let points;
    if (move.path) {
      const place = node => node.closest("[data-member]");
      const [leaves, reaches] = [place(source), place(target)];
      // Another place's rows it never stands over; the empty rest of that place it may cross where its own leaves no
      // clear way.
      const beside = [...scene.querySelectorAll("[data-member]")].filter(node => node !== leaves && node !== reaches);
      const rows = beside.flatMap(node => [...node.querySelectorAll("[data-cell]")]).filter(node => shown(node))
        .map(node => node.getBoundingClientRect());
      // It opens over its cell where it may, what goes by right angles is seen to leave the row it comes from, and else
      // off the side whose way covers least: of the spots over the cell the strictest, and of those off its sides the
      // strictest tier's.
      const starts = restsFor(restsAt([a.left + a.width / 2, a.top + a.height / 2], a, size, rests, room),
        (rest, over) => 60 * rest.tier + (over ? 0 : 120));
      const start = starts[0][0];
      // It reaches a place by the edge that faces the way it comes: from the lane, from below.
      const below = move.path === "lane" || b.top + b.height / 2 < start[1];
      const x = move.path === "lane" ? b.right - width / 2
        : Math.max(b.left + width / 2, Math.min(b.right - width / 2, start[0]));
      // It gets off what it opened over by the shortest way, and crosses its own place's words before any other.
      const toll = line => !line.cell && leaves?.contains(line.node) ? 150 : 400;
      const land = { box: b, edge: below ? "bottom" : "top", ideal: [x, below ? b.bottom : b.top],
        home: !reaches ? -1 : reaches === leaves ? 0 : 1 };
      points = routeAround(starts, land, size, {
        words: tolls(starts, toll), lands,
        places: [leaves, reaches].map(node => node?.getBoundingClientRect()),
        others: rows, beside: beside.map(node => node.getBoundingClientRect()), bounds: room,
        ways: move.path === "lane" ? [scene.querySelector("[data-lane]").getBoundingClientRect()] : undefined,
      });
    } else {
      let startX = a.left + a.width / 2, endX = b.left + b.width / 2;
      let startY = a.top + a.height / 2, endY = b.top + b.height / 2;
      if (a.right < b.left) [startX, endX] = [a.right - Math.min(12, a.width / 2), b.left];
      else if (b.right < a.left) [startX, endX] = [a.left + Math.min(12, a.width / 2), b.right];
      // A bar wider than what the scene shows (`.is-wide`), as Evolve's archive is on a phone, is met straight across
      // the rows from the other end, so the pill never sets off from or lands at a part of it out of view.
      const across = (x, box) => Math.max(box.left + 12, Math.min(box.right - 12, x));
      if (cells.get(to).classList.contains("is-wide")) endX = across(startX, b);
      else if (cells.get(from).classList.contains("is-wide")) startX = across(endX, a);
      // One over the other, the pill leaves by the edge that faces where it goes and lands at that place's near edge,
      // so it never stands over the words of the row it leaves or of the one it reaches; just inside each, where the
      // row has room for it, so it never rides the seam between two rows that touch.
      const inRow = (box, edge) => box.height < height + 4 ? box[edge]
        : edge === "top" ? box.top + height / 2 + 2 : box.bottom - height / 2 - 2;
      const stacked = a.right >= b.left && b.right >= a.left && (b.bottom <= a.top || a.bottom <= b.top);
      if (stacked && b.bottom <= a.top) [startY, endY] = [inRow(a, "top"), inRow(b, "bottom")];
      else if (stacked) [startY, endY] = [inRow(a, "bottom"), inRow(b, "top")];
      // It goes straight across, from its source's middle where the two share it, as a wide bar is met (above).
      const wide = cells.get(to).classList.contains("is-wide") || cells.get(from).classList.contains("is-wide");
      if (stacked && !wide) {
        const [low, high] = [Math.max(a.left, b.left) + width / 2, Math.min(a.right, b.right) - width / 2];
        startX = Math.max(low, Math.min(high, startX));
        endX = Math.max(b.left + width / 2, Math.min(b.right - width / 2, startX));
      }
      // Of the spots it may open at, over its source or off one of its sides, and those it may land at, the pair whose
      // straight way passes clear of the words on screen, or else of its target's; where none passes clear, it goes
      // by right angles round the words (routeAround) if that crosses none, or covers far less than the straight way.
      const keep = boxes(lines.filter(line => line.cell === target || target.contains(line.cell)));
      const openings = restsAt([startX, startY], a, size, rests, room);
      const endings = restsAt([endX, endY], b, size, landings, room);
      const way = wayBetween(openings, endings, size, wayFrom, keep);
      points = way.points;
      if (!way.clear) {
        // By right angles it may open and land at any of the spots, the strictest and nearest the ideal first, inside
        // 160px round them.
        const cost = rest => 60 * rest.tier + Math.sqrt(rest.cost);
        const [departs, at] = [restsFor(openings, cost), restsFor(endings, cost)];
        const all = [...departs, ...at].map(([spot]) => spot);
        const [xs, ys, reach] = [all.map(spot => spot[0]), all.map(spot => spot[1]), 160];
        const near = {
          left: Math.max(room.left, Math.min(...xs) - reach), right: Math.min(room.right, Math.max(...xs) + reach),
          top: Math.max(room.top, Math.min(...ys) - reach), bottom: Math.min(room.bottom, Math.max(...ys) + reach),
        };
        const round = routeAround(departs, { at }, size, { bounds: near, words: tolls(departs, () => 400) });
        const over = crossed(points, size, wayFrom(points[0])), by = crossed(round, size, wayFrom(round[0]));
        if (clearRoute(round, size, wayFrom(round[0])) || by < over / 2) points = round;
      }
    }
    fly(token, points, travelMs(move), move.depart, bounds);
  }

  // The pill goes along `points`, page pixels, drawn in the scene's own: a scene scaled to its card draws in its own
  // pixels, which are the page's divided by its zoom. It opens where it leaves, whole from its middle out, so the
  // words it leaves from never show through it; eases into its way, keeps one speed round its corners, eases out and
  // fades as it lands, at the moment the plan says.
  function fly(token, points, duration, delay, bounds) {
    const zoom = overlay.currentCSSZoom || 1;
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
    // It opens nearly where it stands, and lands nearly where it fades: a long way moves it no more than a few pixels
    // while it opens or fades.
    const [lead, tail] = [Math.min(0.05, 6 / total), 1 - Math.min(0.02, 4 / total)];
    const corners = shares.slice(0, -1).filter(share => share > lead + 0.01 && share < tail - 0.01);
    const when = share => 0.14 + (LANDS - 0.14) * (share - lead) / (tail - lead);
    animate(token, [
      { ...pose(0, 1), ...SHUT, offset: 0, easing: MOTION.fadeEase },
      { ...pose(lead, 1), ...OPEN, offset: 0.14,
        easing: corners.length ? "cubic-bezier(0.42, 0, 1, 1)" : MOTION.flightEase },
      ...corners.map((share, i) => ({ ...pose(share, 1), ...OPEN, offset: when(share),
        easing: i === corners.length - 1 ? "cubic-bezier(0, 0, 0.58, 1)" : "linear" })),
      { ...pose(tail, 1), ...OPEN, offset: LANDS, easing: MOTION.fadeEase },
      { ...pose(1, 0), ...OPEN, offset: 1 },
    ], duration, { delay, easing: "linear", finish: () => token.remove() });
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
    for (const move of plan.transfers) transfer(move, plan, snapshot, after);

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
