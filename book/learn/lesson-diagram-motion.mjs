// The motion of a lesson diagram, on the book's one motion (figure-motion.mjs): the plan of a frame's change, and the
// player that moves its cells, bars, cursor and transfers. On a time axis the clock is linear and equal units take
// equal time, a share of the figure's own frame.
import { LANDS, MOTION, motionRunner } from "./figure-motion.mjs";
import { eased, nameOut } from "./flow-motion.mjs";

export { MOTION };
export const FRAME_MS = 1850;

// How long one unit of the figure's time axis plays.
export const unitMs = diagram => Math.round((diagram.frameMs ?? FRAME_MS) * MOTION.unit);

// How long a pill takes on its way: 1.45 times `travel`, as a flow figure's shortest trip, and half again
// for one that goes by the lane between two places (down, across and up), so its speed stays near a straight trip's.
// A transfer's `path` says how it goes: none, straight from where it leaves to where it lands; "column", by right
// angles out of its own column into a row under or over it; "lane", down its column to the scene's lane, along the
// lane and up the column it goes to (Agent Teams).
const travelMs = move => Math.round(MOTION.travel * 1.45 * (move.path === "lane" ? 1.5 : 1));
// A pill opens from its middle out, at full strength, rather than fading in over the words it leaves from. The clip
// takes the pill's own corners (`--radius-sm`, lesson-diagrams.css), so its ring stands whole round them, and once open
// it reaches past the pill as far as its shadow falls, 6px at the sides and 12px below, so the shadow shows.
const SHUT = { clipPath: "inset(0 50% round var(--radius-sm))" };
const OPEN = { clipPath: "inset(0 -6px -12px round var(--radius-sm))" };
// A pill whose way is not yet planned: shut, as it stands until it opens.
const UNSEEN = { ...SHUT, opacity: 0 };
// The share of its flight by which a pill has opened, where it stands, before it moves (flight).
const OPENS = 0.14;

// Where a pill stands, in page pixels: boxes are { left, top, right, bottom }, a point is [x, y] and a pill's `size`
// is { width, height }. On its way a pill keeps 2px off any words it is not over by right (CLEAR); at rest, where it
// opens and where it lands, 6px (APART), so it never reads as one phrase with the words beside it. Where no spot near
// its cell stands 6px off them, it stands 2px off.
const CLEAR = 2, APART = 6;
// A pill at rest keeps 1px off a scene's hairlines and dividers, so it never stands across one (SEAM).
const SEAM = 1;
// A way shorter than this, in page pixels, is too short to be followed as travel, and would read as a blink: the pill
// opens where it lands and fades there instead (HOP).
const HOP = 40;
const boxAt = ([x, y], { width, height }) =>
  ({ left: x - width / 2, top: y - height / 2, right: x + width / 2, bottom: y + height / 2 });
const lengthOf = points =>
  points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i][0], y - points[i][1]), 0);
// Where a pill stands in a row it reaches by the row's `edge`, "top" or "bottom": just inside it, 2px in, where the
// row has room for it, so it never rides the seam between two rows that touch; else on the edge.
const inRow = (row, edge, height) => row.bottom - row.top < height + 4 ? row[edge]
  : edge === "top" ? row.top + height / 2 + 2 : row.bottom - height / 2 - 2;
const meets = (a, b, gap = 0) => a.left < b.right + gap && b.left < a.right + gap && a.top < b.bottom + gap
  && b.top < a.bottom + gap;
const inside = (a, b) => a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom;
// A pill whose edges are `left`, `top`, `right` and `bottom` meets `box`, or comes within `gap` of it (meets); a point
// stands in `place`, or within `slack` of its left or right edge.
const touches = (left, top, right, bottom, box, gap) => left < box.right + gap && box.left < right + gap
  && top < box.bottom + gap && box.top < bottom + gap;
const holds = (place, x, y, slack) => Boolean(place) && x >= place.left - slack && x <= place.right + slack
  && y >= place.top && y <= place.bottom;
// Whether a pill that goes straight from `from` to `to` passes clear of `words`, looked at every 4px of its way, and
// only against the words near it.
const clearWay = (from, to, size, words) => {
  const span = { left: Math.min(from[0], to[0]) - size.width, right: Math.max(from[0], to[0]) + size.width,
    top: Math.min(from[1], to[1]) - size.height, bottom: Math.max(from[1], to[1]) + size.height };
  const near = words.filter(line => meets(span, line, CLEAR));
  if (!near.length) return true;
  const { width, height } = size, count = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 4);
  for (let i = 0; i <= count; i++) {
    const share = count ? i / count : 1;
    const x = from[0] + (to[0] - from[0]) * share, y = from[1] + (to[1] - from[1]) * share;
    const left = x - width / 2, top = y - height / 2, right = x + width / 2, bottom = y + height / 2;
    for (let n = 0; n < near.length; n++) {
      const line = near[n];
      if (left < line.right + CLEAR && line.left < right + CLEAR && top < line.bottom + CLEAR
        && line.top < bottom + CLEAR) return false;
    }
  }
  return true;
};

// The spots near `box`, a cell, where a pill may open or land, `ideal` first and then every `step` pixels, column by
// column: touching the cell or 6px off it, inside `bounds`, and `gap` off every line of `words` and, for each of
// `more`, a list of boxes and the gap kept from them, as hairlines, off those; for each free one in that order its x,
// its y, and how far it stands from `ideal` (`costs`). A spot's top and bottom grow with its row, so the rows a line of
// words keeps a pill off are one run of them, found once for the line; a column then marks the runs of the lines it
// may meet, and a cell's spots cost what the words around it do, not every word on screen.
function freeAround(ideal, box, size, words, bounds, gap, step, more = []) {
  const { width, height } = size, [w, h] = [width / 2 + 6, height / 2 + 6];
  const free = { xs: [], ys: [], costs: [] };
  const keep = (x, y, cost) => {
    free.xs.push(x);
    free.ys.push(y);
    free.costs.push(cost);
  };
  // Every box it keeps off and the gap it keeps from each.
  const all = more.length ? [...words, ...more.flatMap(([boxes]) => boxes)] : words;
  const gaps = more.length ? [...words.map(() => gap), ...more.flatMap(([boxes, apart]) => boxes.map(() => apart))]
    : null;
  const most = gaps ? Math.max(gap, ...more.map(([, apart]) => apart)) : gap;
  words = all;
  const [x, y] = ideal;
  let clear = x - width / 2 >= bounds.left && x + width / 2 <= bounds.right && y - height / 2 >= bounds.top
    && y + height / 2 <= bounds.bottom;
  for (let n = 0; clear && n < words.length; n++) {
    const line = words[n], apart = gaps ? gaps[n] : gap;
    clear = !(x - width / 2 < line.right + apart && line.left < x + width / 2 + apart
      && y - height / 2 < line.bottom + apart && line.top < y + height / 2 + apart);
  }
  if (clear) keep(x, y, (x - ideal[0]) ** 2 + (2 * (y - ideal[1])) ** 2);
  const ys = [];
  for (let y = box.top - h; y <= box.bottom + h; y += step) ys.push(y);
  const rows = ys.length;
  if (!rows) return free;
  // Each row's top and bottom, whether it stands inside `bounds` up and down, and its share of the cost.
  const [tops, lows, inside, apart] = [new Float64Array(rows), new Float64Array(rows), new Uint8Array(rows),
    new Float64Array(rows)];
  for (let j = 0; j < rows; j++) {
    const top = ys[j] - height / 2, bottom = ys[j] + height / 2;
    tops[j] = top;
    lows[j] = bottom;
    inside[j] = top >= bounds.top && bottom <= bounds.bottom ? 1 : 0;
    apart[j] = (2 * (ys[j] - ideal[1])) ** 2;
  }
  // The first row at or past which `holds` holds, of rows where once it holds it goes on holding.
  const firstRow = holds => {
    let [low, high] = [0, rows];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (holds(middle)) high = middle;
      else low = middle + 1;
    }
    return low;
  };
  // The lines any spot may meet, a pixel more than the widest gap round them all, each with its gap and the rows it
  // keeps a pill off.
  const [low, high] = [ys[0] - height / 2 - most - 1, ys.at(-1) + height / 2 + most + 1];
  const reach = [box.left - w - width / 2 - most - 1, box.right + w + width / 2 + most + 1];
  const near = [], gapNear = [];
  words.forEach((line, n) => {
    if (!(line.top < high && line.bottom > low && line.left < reach[1] && line.right > reach[0])) return;
    near.push(line);
    gapNear.push(gaps ? gaps[n] : gap);
  });
  const [from, to] = [near.map((line, n) => firstRow(j => line.top < lows[j] + gapNear[n])),
    near.map((line, n) => firstRow(j => !(tops[j] < line.bottom + gapNear[n])))];
  const marked = new Int32Array(rows).fill(-1);
  let column = 0;
  for (let x = box.left - w; x <= box.right + w; x += step, column++) {
    const left = x - width / 2, right = x + width / 2;
    if (!(left >= bounds.left && right <= bounds.right)) continue;
    for (let n = 0; n < near.length; n++) {
      if (!(left < near[n].right + gapNear[n] && near[n].left < right + gapNear[n])) continue;
      for (let j = from[n]; j < to[n]; j++) marked[j] = column;
    }
    const across = (x - ideal[0]) ** 2;
    for (let j = 0; j < rows; j++) if (inside[j] && marked[j] !== column) keep(x, ys[j], across + apart[j]);
  }
  return free;
}

// The spots near `box`, a cell, where a pill may open or land, the nearest `ideal` first: touching the cell or 6px
// off it, inside `bounds`, and `gap` off every line of `words`; of two as near, the one looked at first.
const freeSpots = (ideal, box, size, words, bounds, gap = CLEAR, step = 3) => {
  const { xs, ys, costs } = freeAround(ideal, box, size, words, bounds, gap, step);
  return costs.map((cost, n) => ({ spot: [xs[n], ys[n]], cost })).sort((p, q) => p.cost - q.cost);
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
// words and the gap it keeps from them, any other boxes it keeps off with their gaps, as a scene's hairlines, and
// `whole`, those it may cover, each of which it covers whole or keeps 2px off, as its source's own words, the
// strictest first, the nearest free spot over `box` and the nearest off each of its sides and each of its corners, so
// a narrow cell, as a bar that has just started, still has spots above and below it, each with its tier and how far
// it stands from `ideal`, the nearest first. A pill that may go off one side or another of its cell so chooses the
// side whose way is clear (`wayBetween`).
export function restsAt(ideal, box, size, tiers, bounds, step = 3) {
  const rests = [];
  tiers.forEach(([words, gap, more = [], whole = []], tier) => {
    // The nearest of each side, by its number in SIDES, and of two as near, the one found first.
    const { xs, ys, costs } = freeAround(ideal, box, size, words, bounds, gap, step, more);
    const nearest = new Int32Array(SIDES.length).fill(-1);
    for (let n = 0; n < costs.length; n++) {
      if (whole.length) {
        const pill = boxAt([xs[n], ys[n]], size);
        if (whole.some(line => meets(pill, line, CLEAR) && !inside(line, pill))) continue;
      }
      const side = (ys[n] < box.top ? 0 : ys[n] > box.bottom ? 3 : 6)
        + (xs[n] < box.left ? 0 : xs[n] > box.right ? 1 : 2);
      if (nearest[side] < 0 || costs[n] < costs[nearest[side]]) nearest[side] = n;
    }
    const sides = [...nearest.keys()].filter(side => nearest[side] >= 0)
      .sort((p, q) => costs[nearest[p]] - costs[nearest[q]] || nearest[p] - nearest[q]);
    for (const side of sides) {
      const n = nearest[side];
      rests.push({ spot: [xs[n], ys[n]], tier, cost: costs[n], side: SIDES[side] });
    }
  });
  return rests.length ? rests : [{ spot: ideal, tier: tiers.length, cost: 0, side: "over" }];
}
// The sides of a cell a spot may stand off, above it, below it or neither, then left of it, right of it or neither.
const SIDES = ["top-left", "top-right", "top", "bottom-left", "bottom-right", "bottom", "left", "right", "over"];

// The way a pill goes straight, from one of `starts` to one of `ends` (restsAt): a pair whose way passes clear of
// `way`, the words it must not cross (or, given a function, the words it must not cross from a spot), or else of
// `keep`, its target's words, the strictest tiers and the spots nearest their ideals first, and of pairs as good, the
// first; `clear` says whether its way passes clear of `way`. The pairs are looked at in that order, so the search
// stops at the first that passes.
export function wayBetween(starts, ends, size, way, keep = []) {
  const pairs = starts.flatMap(start => ends.map(end => ({ start, end, tier: start.tier + end.tier,
    cost: start.cost + end.cost })));
  pairs.sort((p, q) => p.tier - q.tier || p.cost - q.cost);
  const words = new Map();
  const wordsFrom = start => {
    if (typeof way !== "function") return way;
    if (!words.has(start)) words.set(start, way(start.spot));
    return words.get(start);
  };
  const clear = pairs.find(({ start, end }) => clearWay(start.spot, end.spot, size, wordsFrom(start)));
  const best = clear ?? pairs.find(({ start, end }) => clearWay(start.spot, end.spot, size, keep)) ?? pairs[0];
  return { points: [best.start.spot, best.end.spot], clear: Boolean(clear) };
}
// What a pill on its way costs over a line of words that runs on past one of its ends, more than the share of the pill
// the line is under, by `hidden`, how many pixels of the line it hides: little where the line runs on only before it,
// so it hides the line's end, more where words run on `after` it, as where it hides the line's start or its middle,
// and the more the more of the line it hides. A line it hides whole, where the row the line starts goes on to its
// right (rowEnd), as a tool's name with its result beside it, costs half what a cut at the line's end does
// (`rowOn`): the row reads cut at its start, though no word of the line shows cut. So where it must cross a row it
// crosses the row's end, by as little of it as it can, and in a one-column layout it goes by the rows' right ends.
const cutCost = (hidden, after, rowOn = false) => (0.5 + hidden / (after ? 3 : 12)) / (rowOn ? 2 : 1);
// Where a line's row ends: the right of the last line of its cell beside it, the lines of a cell beside one another
// standing across some of the same height; a line in no cell ends its own row.
const rowEnd = (line, all) => line.cell === null ? line.box.right : Math.max(line.box.right, ...all
  .filter(other => other.cell === line.cell && other.box.top < line.box.bottom && line.box.top < other.box.bottom)
  .map(other => other.box.right));
// Whether a way of straight legs passes clear of `words`, and how much of them it covers on its way, looked at every
// 4px: the share of the pill each line is under, and for a line that runs on past its ends, or whose row does past
// the pill's right (`end`), what that cut costs.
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
        const hidden = Math.min(pill.right, line.right) - Math.max(pill.left, line.left);
        sum += area / (size.width * size.height) + (line.right > pill.right + 1 ? cutCost(hidden, true)
          : line.left < pill.left - 1 ? cutCost(hidden, false)
            : (line.end ?? line.right) > pill.right + 1 ? cutCost(hidden, false, true) : 0);
      }
    }
  });
  return sum;
};
// A box's edges, and with `size` its width and height, as plain numbers, so a plan of a pill's way needs no page.
const edges = (box, size = false) => size
  ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height }
  : { left: box.left, top: box.top, right: box.right, bottom: box.bottom };

// The way of one pill, in page pixels, from what the page measured as it set off (transfer): `a` and `b`, the boxes it
// leaves and reaches; its `size`; the scene's `bounds`; where the scene scrolls inside its card, `view`, what shows of
// it where the pill lands, once a glide of the view as the frame begins is over, and `opens`, what shows where it
// opens, where that differs, as where the view goes on with the pill; `lines`, the lines of words the scene shows now,
// and `was`, those it showed before the frame, each { box, cell, node, mine, target, home, chip }: the cell it is in,
// the number of the element that holds it, whether it is the source's, the target's, or in the place the pill leaves,
// and whether it is a status pill, whose fill counts as its words where the pill rests; `seams`, the scene's hairlines
// and dividers, which it never stands across where it rests if it can help it; `changed` and `moments`, when each cell
// changes (motionPlan); `depart` and `travel`, when it sets off and how long it takes; `holds`, the bar whose status
// slot `b` is, where it brings the bar its status. With a `path` it goes by right angles: `home`, `places`, the place
// it leaves and the one it reaches, `rows`, the other places' rows, `beside`, those places, `lane`, and `row`, the row
// it lands in (`b`, or where `b` is too short to hold it, the box round `b` that is); without one it goes straight,
// from about `start` to about `end`. A way shorter than HOP is the spot it lands at, twice: it opens there and fades
// there. Where the scene shows two ways side by side, `fence` is the box of the way the pill is sent in: it never leaves
// it, so no call seems to go to the other way.
export function planTransfer(measured) {
  const points = planWay(measured);
  return lengthOf(points) < HOP ? [points.at(-1), points.at(-1)] : points;
}
function planWay({ depart, travel: T, size, a, b, bounds, fence = bounds, view, opens: opensView, lines: after, was,
  seams = [], holds, pills = [], changed: changes, moments, path, home, places, rows, beside, lane, row = b,
  start: [startX, startY] = [], end: [endX, endY] = [] }) {
  const { width } = size;
  // The words on screen between two moments of its way, `t0` and `t1`: a cell's old words until it has changed, its
  // new ones once it changes; words in no cell, before and after alike; and the other pills of its frame planned
  // before it (`pills`), each where it rests from `from` to `to`, which it keeps off as it keeps off words.
  const changed = new Set(changes);
  const moment = ({ cell }) => cell !== null && changed.has(cell) ? moments[cell] : null;
  // Whether two lines of words are one, the same words where they stood; a line in no cell that the scene showed
  // before stays on screen unless it shows now as well.
  const oneLine = line => other => other.node === line.node && Math.abs(other.box.left - line.box.left) < 0.5
    && Math.abs(other.box.top - line.box.top) < 0.5;
  const holding = new Map();
  for (const line of after) holding.set(line.node, holding.get(line.node) ?? []).get(line.node).push(line);
  const stays = new Set(was.filter(line => line.cell === null && !holding.get(line.node)?.some(oneLine(line))));
  const onScreen = (t0, t1) => [
    ...after.filter(line => moment(line) === null || moment(line) < t1),
    ...was.filter(line => moment(line) === null ? stays.has(line) : moment(line) + MOTION.fade > t0),
    ...pills.filter(pill => pill.from <= t1 && pill.to >= t0).map(({ box }) => ({ box, cell: null })),
  ];
  const gone = depart + T;
  // It opens 6px off every line of words it does not cover, its source's own included where it can, and else over
  // those but off every other cell's; it lands 6px off every line on screen as it lands, its source's and its
  // target's, where it can, else 2px. Where it rests it covers no status pill, keeping 2px off its fill (as it lands,
  // 6px where it can), its own source's as it opens where it can; on its way it covers no words but those it opened
  // over, where it can help it.
  const mine = line => line.mine;
  const boxes = list => list.map(line => line.box);
  const others = list => boxes(list.filter(line => !mine(line)));
  const lines = onScreen(depart + 0.15 * T, depart + 0.8 * T).filter(line => !line.chip);
  const [opening, landing] = [onScreen(depart, depart), onScreen(gone, gone)];
  const words = list => list.filter(line => !line.chip), chips = list => list.filter(line => line.chip);
  const [opens, lands] = [others(words(opening)), boxes(words(landing))];
  const room = { left: fence.left + 1, top: fence.top + 1, right: fence.right - 1, bottom: fence.bottom - 1 };
  // It opens and lands where the reader sees it, in what shows of the scene where it opens and where it lands, and
  // goes between them inside what shows on its way, where it can; where no spot near its cell shows, anywhere.
  const seen = port => port
    ? { ...room, left: Math.max(room.left, port.left), right: Math.min(room.right, port.right) } : room;
  const shown = seen(view), opensIn = opensView ? seen(opensView) : shown;
  const trip = view ? { ...room, left: Math.min(opensIn.left, shown.left), right: Math.max(opensIn.right, shown.right) }
    : room;
  const restsIn = (ideal, box, tiers, port) => {
    const spots = restsAt(ideal, box, size, tiers, port);
    return spots[0].tier === tiers.length && port !== room ? restsAt(ideal, box, size, tiers, room) : spots;
  };
  // Where it rests it stands off the scene's hairlines, then 6px off the words beside it, where it can (SEAM): a pill
  // across a line between two rows or columns reads as riding the seam. A scene with none keeps the tiers of words.
  const all = [...opens, ...boxes(words(opening).filter(mine))];
  const [fills, ownFills, landFills] = [others(chips(opening)), boxes(chips(opening).filter(mine)),
    boxes(chips(landing))];
  const kept = (list, more = []) => list.length ? [[list, CLEAR], ...more] : more;
  // Over its source it covers each of the source's lines and status pills whole, or keeps 2px off it, so no word of
  // it shows cut at the pill's end.
  const own = [...boxes(words(opening).filter(mine)), ...ownFills];
  const rests = [[all, APART, kept([...fills, ...ownFills])], [opens, APART, kept(fills), own],
    [opens, CLEAR, kept(fills), own]];
  const landings = [...landFills.length ? [[lands, APART, [[landFills, APART]]]] : [], [lands, APART, kept(landFills)],
    [lands, CLEAR, kept(landFills)]];
  if (seams.length) {
    rests.unshift(...rests.map(([list, gap, more, whole]) => [list, gap, [...more, [seams, SEAM]], whole]));
    landings.unshift(...landings.map(([list, gap, more]) => [list, gap, [...more, [seams, SEAM]]]));
  }
  // The words of its source it covers as it opens at `start`, which it may leave; any other it keeps off.
  const left = start => line => mine(line) && meets(boxAt(start, size), line.box, CLEAR);
  // Where a way by right angles may set out or end, each at its `cost`: the strictest spot over the cell and those
  // off its sides in the strictest tier they have. A line is cheap to leave only near the spot that opened over it.
  const restsFor = (spots, cost) => {
    const over = spots.find(rest => rest.side === "over"), off = spots.filter(rest => rest.side !== "over");
    return [over, ...off.filter(rest => rest.tier === off[0]?.tier)].filter(Boolean)
      .map(rest => [rest.spot, cost(rest, rest === over)]);
  };
  // A row's end counts for the words of other cells; its source's own it leaves as it always does.
  const tolls = (starts, toll, words = lines) => words.map(line => ({ box: line.box,
    end: mine(line) ? line.box.right : rowEnd(line, lines), toll: toll(line),
    leaves: starts.map(([spot]) => spot).filter(spot => left(spot)(line)) }));
  const wayFrom = start => lines.filter(line => !left(start)(line)).map(line => ({ ...line.box,
    end: mine(line) ? line.box.right : rowEnd(line, lines) }));
  // A way by right angles inside what shows where it can (`trip`), and else anywhere in its `bounds`.
  const routed = (start, land, options) => (trip === room ? null
    : routeAround(start, land, size, { ...options, inside: trip, unreached: null }))
    ?? routeAround(start, land, size, options);

  if (path) {
    // It opens over its cell where it may, what goes by right angles is seen to leave the row it comes from, and else
    // off the side whose way covers least: of the spots over the cell the strictest, and of those off its sides the
    // strictest tier's.
    const starts = restsFor(restsIn([a.left + a.width / 2, a.top + a.height / 2], a, rests, opensIn),
      (rest, over) => 60 * rest.tier + (over ? 0 : 120));
    const start = starts[0][0];
    // It reaches a place by the edge that faces the way it comes: from the lane, from below; and lands just inside the
    // row there, as a straight trip does.
    const below = path === "lane" || b.top + b.height / 2 < start[1];
    const x = path === "lane" ? b.right - width / 2
      : Math.max(b.left + width / 2, Math.min(b.right - width / 2, start[0]));
    // It gets off what it opened over by the shortest way, and crosses its own place's words before any other.
    const toll = line => line.cell === null && line.home ? 150 : 400;
    const land = { box: b, row, edge: below ? "bottom" : "top", ideal: [x, below ? b.bottom : b.top], home,
      view: view && shown };
    // It comes into that row only as its way ends, so the words there are those still on screen then: a reply that
    // has faded as the next one is sent no longer stands in its way.
    const arriving = onScreen(depart + 0.8 * T, gone).filter(line => meets(line.box, row));
    const way = [...lines.filter(line => !meets(line.box, row)), ...arriving];
    return routed(starts, land, {
      words: tolls(starts, toll, way), lands, fills: landFills, seams, places, others: rows, beside, bounds: room,
      ways: path === "lane" ? [lane] : undefined,
    });
  }
  // Of the spots it may open at, over its source or off one of its sides, and those it may land at, the pair whose
  // straight way passes clear of the words on screen, or else of its target's; where none passes clear, it goes by
  // right angles round the words (routeAround) if that crosses none, or covers far less than the straight way, a line
  // whose words run on after the pill counting as routeAround counts it (cutCost).
  const keep = boxes(lines.filter(line => line.target));
  const openings = restsIn([startX, startY], a, rests, opensIn);
  // What brings a bar its status lands on the slot where those words then show, over the status the bar shows until
  // then (transfer leaves the slot's words out), inside the bar where it shows, 2px under the bar's words over the
  // slot and off its others, at the one spot nearest the slot's middle the bar lets it, whatever way leads there;
  // else as any pill does.
  const hold = holds && { left: Math.max(shown.left, holds.left + 1), top: Math.max(shown.top, holds.top + 1),
    right: Math.min(shown.right, holds.right - 1), bottom: Math.min(shown.bottom, holds.bottom - 1) };
  const within = (at, low, high, half) => Math.max(low + half, Math.min(high - half, at));
  const under = hold && Math.max(hold.top, ...lands.filter(box => inside(box, holds) && box.bottom <= b.top + 1)
    .map(box => box.bottom + CLEAR));
  const slot = hold && restsAt([within(b.left + b.width / 2, hold.left, hold.right, width / 2),
    within(b.top + b.height / 2, under, hold.bottom, size.height / 2)], b, size, [[lands, CLEAR, kept(landFills)]], hold);
  const endings = slot?.[0].tier === 0 ? slot.slice(0, 1) : restsIn([endX, endY], b, landings, shown);
  const way = wayBetween(openings, endings, size, wayFrom, keep);
  let points = way.points;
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
    const round = routed(departs, { at }, { bounds: near, words: tolls(departs, () => 400) });
    const over = crossed(points, size, wayFrom(points[0])), by = crossed(round, size, wayFrom(round[0]));
    if (clearRoute(round, size, wayFrom(round[0])) || by < over / 2) points = round;
  }
  return points;
}

// The way a pill takes by right angles from `start`, a point, or the cheapest of a list of [point, cost] where it may
// set out, to the edge of `land.box` that faces it (`land.edge`, "top" or "bottom"), just inside the row there
// (`land.row`, the box itself or one round it: inRow) or, where no spot inside stands 6px off the words, on the edge,
// inside `land.view` where it is given, from inside the place it stands in (`land.home`, its index in `places`, or -1
// for none); or to the spot `land.at`, or the cheapest of a list of [point, cost] there; the corners where it turns
// included, through a grid inside `bounds`: lines every `step` pixels and down the middle of every gap between words
// where the pill fits. It keeps its whole box out of `others`, the boxes it must never stand over (another place's
// rows), and goes from one of its own `places` (where it leaves and where it lands) to the other only out of both; over
// the empty rest of the places in `beside` it may lean, by no more than half its width past its own place's edge and at
// a toll, where its own place leaves no clear way, as down the edge of the column next to its own; where `ways` are
// given, as Agent Teams' lane, out of its places it keeps to them. Each line of `words` has its `toll`, what a pixel of
// way over it costs more than one in the clear, and 8 while the pill still meets one of the line's `leaves`, the spots
// it may open at over that line, which it is free to leave: it crosses words only where no way is clear, however long,
// and then the fewest it can, where it covers least, a whole short line rather than part of a long one, whose ends
// would show beside it, and a row's end rather than its start or middle, whose words would run on after it (to a
// line's `end`, where its row ends, where it is given); it keeps a little off them where it can and turns as seldom as
// it can. It lands over none of
// `lands`, the words on screen as it lands, 6px off them where it can, and off `seams`, the scene's hairlines, before
// that, and 2px off `fills`, the status pills on screen, as near `land.ideal` as the way lets it; where `inside` is
// given, its whole box stays between that box's left and right on the way. Where nothing reaches where it lands, it
// goes straight there, or gives `unreached` where that is given.
export function routeAround(start, land, size, { words = [], lands: landWords = [], fills = [], seams = [], places = [],
  others = [], beside = [], ways, bounds, inside: keptIn, step = 6, unreached }) {
  const starts = typeof start[0] === "number" ? [[start, 0]] : start;
  const { box, edge, home: landsIn = -1, row = box, view } = land;
  const spots = land.at && (typeof land.at[0] === "number" ? [[land.at, 0]] : land.at);
  const ideal = spots ? spots[0][0] : land.ideal;
  // The heights it may land at: just inside the row, then every 3px out to the edge, and on the edge.
  const inner = spots ? ideal[1] : inRow(row, edge, size.height), out = spots ? 0 : Math.sign(box[edge] - inner);
  const heights = [inner];
  for (let y = inner + 3 * out; out && (y - box[edge]) * out < 0; y += 3 * out) heights.push(y);
  if (out) heights.push(box[edge]);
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
  const ends = spots ?? heights.map(y => [[ideal[0], y], 0]);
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
  const home = new Int8Array(nx * ny), toll = new Float32Array(nx * ny), known = new Uint8Array(nx * ny);
  const goal = new Float32Array(nx * ny).fill(Infinity);
  const { width, height } = size, area = size.width * size.height;
  // The rows of the grid each line of words may come within 10px of, and a pixel more: from the first row below
  // `from`, to the last above `to`.
  const rowAfter = v => {
    let [low, high] = [0, ny];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (ys[middle] <= v) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const rows = words.map(({ box: line }) => [rowAfter(line.top - 10 - height / 2 - 1),
    rowAfter(line.bottom + 10 + height / 2 + 1) - 1]);
  // Where the pill opens over a line of words, the boxes it stands in there.
  const opened = words.map(line => line.leaves?.map(spot => boxAt(spot, size)));
  // What each column of the grid may meet, looked up the first time the way comes to it: the words, by their place in
  // `words`, those each of its rows may meet listed one row after another (`starting` says where each row's start),
  // in the order of `words`; the walls; and the places beside, with their edges 4px in.
  const reach = (list, box, i, gap) => list.filter(item => box(item).left < xs[i] + size.width / 2 + gap
    && box(item).right > xs[i] - size.width / 2 - gap);
  // The columns each line of words may come within 10px of, from the first to the one past the last: the grid's
  // columns stand in order, so those are one run of them.
  const columnAfter = holds => {
    let [low, high] = [0, nx];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (holds(middle)) high = middle;
      else low = middle + 1;
    }
    return low;
  };
  const spans = words.map(({ box: line }) => [columnAfter(i => line.left < xs[i] + size.width / 2 + 10),
    columnAfter(i => !(line.right > xs[i] - size.width / 2 - 10))]);
  const columns = [];
  const columnAt = i => {
    if (columns[i]) return columns[i];
    const near = [], starting = new Array(ny + 1).fill(0);
    for (let index = 0; index < words.length; index++) {
      if (spans[index][0] <= i && i < spans[index][1]) near.push(index);
    }
    for (const index of near) for (let j = rows[index][0]; j <= rows[index][1]; j++) starting[j + 1]++;
    for (let j = 0; j < ny; j++) starting[j + 1] += starting[j];
    const listed = new Array(starting[ny]), filled = starting.slice(0, ny);
    for (const index of near) for (let j = rows[index][0]; j <= rows[index][1]; j++) listed[filled[j]++] = index;
    return (columns[i] = { starting, listed, walls: reach(walls, w => w, i, 0),
      beside: reach(beside, place => inset(place), i, 0).map(inset) });
  };
  // Which place a point of the grid stands in, and what a pixel of way through it costs, worked out the first time the
  // way comes to it.
  const look = k => {
    if (known[k]) return;
    known[k] = 1;
    const i = k % nx, j = (k - i) / nx, column = columnAt(i), x = xs[i], y = ys[j];
    const left = x - width / 2, top = y - height / 2, right = x + width / 2, bottom = y + height / 2;
    home[k] = -1;
    for (let n = 0; n < places.length && home[k] < 0; n++) if (holds(places[n], x, y, 0)) home[k] = n;
    // Into another place it leans, by no more than half its width past the edge of its own, never deeper.
    let into = false, leans = false, walled = false, kept = !ways;
    for (let n = 0; home[k] < 0 && !into && n < beside.length; n++) into = holds(beside[n], x, y, 0);
    for (let n = 0; into && !leans && n < places.length; n++) leans = holds(places[n], x, y, size.width / 2);
    for (let n = 0; !walled && n < column.walls.length; n++) {
      walled = touches(left, top, right, bottom, column.walls[n], 0);
    }
    for (let n = 0; !kept && n < ways.length; n++) kept = y >= ways[n].top && y <= ways[n].bottom;
    walled ||= Boolean(keptIn) && (left < keptIn.left || right > keptIn.right);
    if (!setOut.has(k) && (walled || into && !leans || ways && home[k] < 0 && !leans && !kept)) {
      toll[k] = Infinity;
      return;
    }
    // Over words, the toll grows with how much of the pill they are under, and more where a line runs on past either
    // of its ends, the more the more of it the pill hides, and most where its words run on after the pill (cutCost),
    // so where it must cross a row it crosses the row's end, by as little of it as it can, or a short line whole,
    // rather than its start or its middle; a line it opened over it leaves by the shorter way, either side.
    let over = 0, close = false;
    for (let at = column.starting[j]; at < column.starting[j + 1]; at++) {
      const index = column.listed[at], line = words[index], { box: word, end = word.right } = line;
      if (!touches(left, top, right, bottom, word, 10)) continue;
      close = true;
      if (!touches(left, top, right, bottom, word, CLEAR)) continue;
      const covered = Math.max(0, Math.min(right, word.right + CLEAR) - Math.max(left, word.left - CLEAR))
        * Math.max(0, Math.min(bottom, word.bottom + CLEAR) - Math.max(top, word.top - CLEAR));
      const hidden = Math.min(right, word.right) - Math.max(left, word.left);
      let leaving = false;
      for (let n = 0; !leaving && n < (opened[index]?.length ?? 0); n++) {
        leaving = touches(left, top, right, bottom, opened[index][n], 0);
      }
      const after = word.right > right + 1, rowOn = !after && word.left >= left - 1 && end > right + 1;
      const cut = touches(left, top, right, bottom, word, 0) && (word.left < left - 1 || after || rowOn)
        ? cutCost(hidden, after && !leaving, rowOn) : 0;
      over += (leaving ? 8 : line.toll) * (0.2 + covered / area + cut);
    }
    // Over another place, where it goes only where its own leaves no clear way, each pixel costs a little more.
    let leant = false;
    for (let n = 0; !leant && n < column.beside.length; n++) {
      leant = touches(left, top, right, bottom, column.beside[n], 0);
    }
    toll[k] = over + (leant ? 3 : 0) || (close ? 0.6 : 0);
  };
  // It lands at the height `edgeY`, just inside the target's row or on its edge, from inside the target's place,
  // which that edge may bound to the pixel, or at its spot; off the hairlines, then 6px off the words on screen, where
  // it can, else 2px.
  const landing = (gap, edgeY, off = false) => {
    if (spots) {
      for (const [spot, cost] of spots) {
        const k = pointAt(spot);
        if (k >= 0) look(k);
        if (k >= 0 && toll[k] < Infinity) goal[k] = Math.min(goal[k], cost);
      }
      return goal.some(cost => cost < Infinity);
    }
    const j = ys.indexOf(near(edgeY));
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i, point = [xs[i], ys[j]], pill = boxAt(point, size);
      if (j < 0) continue;
      look(k);
      if (toll[k] === Infinity) continue;
      const lands = (landsIn < 0 ? home[k] < 0 : within(places[landsIn], point, 1))
        && pill.right > box.left && pill.left < box.right && !landWords.some(line => meets(pill, line, gap))
        && !fills.some(fill => meets(pill, fill, CLEAR)) && (!off || !seams.some(line => meets(pill, line, SEAM)))
        && (!view || pill.left >= view.left && pill.right <= view.right);
      if (lands) goal[k] = 0.3 * Math.abs(xs[i] - ideal[0]);
    }
    return goal.some(cost => cost < Infinity);
  };
  // The first height with room for it to land 6px off the words, inside the row, else on its edge; where neither has,
  // the first with room 2px off them; off the hairlines first, where the scene has any.
  const tiers = [APART, CLEAR].flatMap(gap => heights.map(y => [gap, y]));
  const edgeY = ((seams.length ? tiers.map(([gap, y]) => [gap, y, true]) : []).concat(tiers)
    .find(([gap, y, off]) => landing(gap, y, off)) ?? [APART, heights.at(-1)])[1];
  // The least way left from a point to the height it lands at, or to the nearest spot.
  const [toX, toY] = [Float64Array.from(spots ?? [], ([p]) => p[0]), Float64Array.from(spots ?? [], ([p]) => p[1])];
  const toward = k => {
    const x = xs[k % nx], y = ys[Math.floor(k / nx)];
    if (!spots) return Math.abs(y - edgeY);
    let left = Infinity;
    for (let n = 0; n < toX.length; n++) left = Math.min(left, Math.abs(x - toX[n]) + Math.abs(y - toY[n]));
    return left;
  };
  // How far each line of the grid stands from the next, either way.
  const across = Float64Array.from(xs.slice(1), (x, i) => Math.abs(x - xs[i]));
  const down = Float64Array.from(ys.slice(1), (y, j) => Math.abs(y - ys[j]));
  const SINK = nx * ny * 5, back = search(nx, ny, across, down, setOut, { toll, home, known, look, goal, toward });
  if (back[SINK] < 0) return unreached === undefined ? [starts[0][0], [ideal[0], edgeY]] : unreached;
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

// A binary heap of states by cost, kept in typed arrays that double as they fill; `pop` leaves the cheapest state and
// its cost in `state` and `cost`.
class Queue {
  constructor() {
    this.costs = new Float64Array(1024);
    this.states = new Int32Array(1024);
    this.size = 0;
    this.cost = 0;
    this.state = 0;
  }

  push(cost, state) {
    if (this.size === this.costs.length) {
      const [costs, states] = [new Float64Array(this.size * 2), new Int32Array(this.size * 2)];
      costs.set(this.costs);
      states.set(this.states);
      [this.costs, this.states] = [costs, states];
    }
    const { costs, states } = this;
    let c = this.size++;
    while (c > 0 && costs[(c - 1) >> 1] > cost) {
      const p = (c - 1) >> 1;
      costs[c] = costs[p];
      states[c] = states[p];
      c = p;
    }
    costs[c] = cost;
    states[c] = state;
  }

  pop() {
    const { costs, states } = this;
    this.cost = costs[0];
    this.state = states[0];
    const size = --this.size, cost = costs[size], state = states[size];
    let p = 0;
    for (;;) {
      let m = 2 * p + 1;
      if (m >= size) break;
      if (m + 1 < size && costs[m + 1] < costs[m]) m++;
      if (costs[m] >= cost) break;
      costs[p] = costs[m];
      states[p] = states[m];
      p = m;
    }
    costs[p] = cost;
    states[p] = state;
  }
}

// A* over (point, heading) on a grid of `nx` by `ny` points, `across` and `down` apart: a state is a point's number
// times 5 and its heading (0 right, 1 left, 2 down, 3 up, 4 none yet), past them all the goal. The way sets out from
// `setOut`, each point and what setting out from it costs; a step costs its length times one and the `toll` of the
// point it reaches, a turn as much as 40px of way, and the way ends at a point of `goal`, for what that costs, guided
// by `toward(k)`, the least way left from point `k`. `look(k)` works out a point's `toll` and `home`, the place it
// stands in, the first time the way comes to it (`known`). Returns the state each state was reached from.
function search(nx, ny, across, down, setOut, { toll, home, known, look, goal, toward }) {
  const TURN = 40, SINK = nx * ny * 5;
  const best = new Float64Array(SINK + 1).fill(Infinity), back = new Int32Array(SINK + 1).fill(-1);
  const queue = new Queue();
  // The least way left from each point, worked out once for each.
  const least = new Float64Array(nx * ny).fill(-1);
  const remaining = state => {
    if (state === SINK) return 0;
    const k = Math.floor(state / 5);
    return least[k] >= 0 ? least[k] : (least[k] = toward(k));
  };
  const offer = (cost, state, from) => {
    if (cost >= best[state]) return;
    best[state] = cost;
    back[state] = from;
    queue.push(cost + remaining(state), state);
  };
  // A step from `state`, at `cost`, to the point `n` beside it, `length` away, heading `turn`: from one of its places
  // to the other only by the way out of both.
  const step = (state, cost, heading, from, n, length, turn) => {
    if (!known[n]) look(n);
    if (toll[n] === Infinity || from >= 0 && home[n] >= 0 && from !== home[n]) return;
    offer(cost + length * (1 + toll[n]) + (heading !== 4 && heading !== turn ? TURN : 0), n * 5 + turn, state);
  };
  for (const [k, cost] of setOut) if (cost < best[k * 5 + 4]) offer(cost, k * 5 + 4, -1);
  while (queue.size) {
    queue.pop();
    const { cost: rank, state } = queue, cost = best[state];
    if (rank > cost + remaining(state) + 1e-6) continue;
    if (state === SINK) break;
    const k = Math.floor(state / 5), heading = state % 5;
    if (goal[k] < Infinity) offer(cost + goal[k], SINK, state);
    if (!known[k]) look(k);
    const i = k % nx, j = Math.floor(k / nx), from = home[k];
    // Right, left, down and up, in that order.
    if (i + 1 < nx) step(state, cost, heading, from, k + 1, across[i], 0);
    if (i > 0) step(state, cost, heading, from, k - 1, across[i - 1], 1);
    if (j + 1 < ny) step(state, cost, heading, from, k + nx, down[j], 2);
    if (j > 0) step(state, cost, heading, from, k - nx, down[j - 1], 3);
  }
  return back;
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

// How a pill goes along `points`, page pixels, drawn in the scene's own: a scene scaled to its card by `zoom` draws
// in its own pixels, which are the page's divided by its zoom, from the corner of its `bounds`. It opens where it
// leaves (`left`, `top`), whole from its middle out, so the words it leaves from never show through it; eases into its
// way, keeps one speed round its corners, eases out and fades as it lands. Returns where it stands and its keyframes.
export function flight(points, bounds, zoom) {
  const local = points.map(([px, py]) => [(px - bounds.left) / zoom, (py - bounds.top) / zoom]);
  const [sx, sy] = local[0];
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
  // It opens where it stands and fades where it lands, so it keeps the room each spot was chosen for while it opens
  // and while it fades; it moves between, from 14% of its time to LANDS.
  const corners = shares.slice(0, -1).filter(share => share > 0.01 && share < 0.99);
  const when = share => OPENS + (LANDS - OPENS) * share;
  return { left: sx, top: sy, keyframes: [
    { ...pose(0, 1), ...SHUT, offset: 0, easing: MOTION.fadeEase },
    { ...pose(0, 1), ...OPEN, offset: OPENS,
      easing: corners.length ? "cubic-bezier(0.42, 0, 1, 1)" : MOTION.flightEase },
    ...corners.map((share, i) => ({ ...pose(share, 1), ...OPEN, offset: when(share),
      easing: i === corners.length - 1 ? "cubic-bezier(0, 0, 0.58, 1)" : "linear" })),
    { ...pose(1, 1), ...OPEN, offset: LANDS, easing: MOTION.fadeEase },
    { ...pose(1, 0), ...OPEN, offset: 1 },
  ] };
}

// Where a pill that goes along `points` stands at the share `t` of its flight, as `flight` moves it: where it opens
// until OPENS, then along its way on the keyframes' easings, each leg in time as it is long, and where it lands from
// LANDS.
export function flightPoint(points, t) {
  const legs = points.slice(1).map(([px, py], i) => Math.hypot(px - points[i][0], py - points[i][1]));
  const total = legs.reduce((sum, leg) => sum + leg, 0) || 1;
  const shares = [0, ...legs.map((_, i) => legs.slice(0, i + 1).reduce((sum, leg) => sum + leg, 0) / total)];
  const u = Math.max(0, Math.min(1, (t - OPENS) / (LANDS - OPENS)));
  // A way with corners eases in over its first leg and out over its last, at one speed between; one with none eases
  // in and out over its whole length.
  const corners = shares.slice(1, -1).filter(share => share > 0.01 && share < 0.99);
  const marks = [0, ...corners, 1];
  const leg = Math.max(0, marks.findIndex((end, i) => i > 0 && u <= end + 1e-9) - 1);
  const [start, end] = [marks[leg], marks[leg + 1]];
  const curve = marks.length === 2 ? MOTION.flightEase : leg === 0 ? "cubic-bezier(0.42, 0, 1, 1)"
    : leg === marks.length - 2 ? "cubic-bezier(0, 0, 0.58, 1)" : "cubic-bezier(0, 0, 1, 1)";
  const share = start + (end - start) * eased(curve, end > start ? (u - start) / (end - start) : 1);
  const i = Math.max(0, shares.findIndex((at, n) => n > 0 && share <= at + 1e-9) - 1);
  const part = shares[i + 1] > shares[i] ? (share - shares[i]) / (shares[i + 1] - shares[i]) : 1;
  const [[ax, ay], [bx, by]] = [points[i], points[i + 1] ?? points[i]];
  return [ax + (bx - ax) * part, ay + (by - ay) * part];
}

// When a pill on its way along `points`, of `size`, from `depart` for `travel`, first meets `box` and last leaves it,
// in the frame's time, or null where it never meets it or still meets it where it lands.
export function crossing(points, { size, depart, travel }, box) {
  let first = null, last = null;
  for (let n = 0; n <= 100; n++) {
    const pill = boxAt(flightPoint(points, n / 100), size);
    if (!(pill.left < box.right && box.left < pill.right && pill.top < box.bottom && box.top < pill.bottom)) continue;
    first ??= n / 100;
    last = n / 100;
  }
  return first === null || last === 1 ? null : [depart + first * travel, depart + Math.min(1, last + 0.01) * travel];
}

const clipTo = elapsed => `inset(0 ${(1 - elapsed) * 100}% 0 0)`;

// Three pills of a made-up scene, as planTransfer takes them: three places side by side, each of three cells with two
// lines of words, a lane under them and a board under that. One goes straight from the first place to the last and
// finds no clear way, one goes by right angles down to the board, and one along the lane to the first place.
export function rehearsals() {
  const size = { width: 64, height: 26 }, bounds = { left: 0, top: 0, right: 690, bottom: 430 };
  const places = [0, 1, 2].map(n => ({ left: 20 + 210 * n, top: 20, right: 220 + 210 * n, bottom: 250 }));
  const cells = places.map(({ left, right }) => [0, 1, 2].map(row =>
    ({ left: left + 15, top: 30 + 70 * row, right: right - 15, bottom: 86 + 70 * row, width: 170, height: 56 })));
  const board = { left: 30, top: 330, right: 650, bottom: 370, width: 620, height: 40 };
  const words = cells.flatMap((column, n) => column.flatMap((cell, row) => [0, 1].map(line => ({
    box: { left: cell.left + 10, top: cell.top + 8 + 22 * line, right: cell.left + 140,
      bottom: cell.top + 22 + 22 * line },
    cell: `${n}-${row}`, node: 6 * n + 2 * row + line, home: false,
  }))));
  words.push({ box: { left: 40, top: 342, right: 300, bottom: 358 }, cell: null, node: 18, home: true });
  const lines = (from, to) => words.map(({ box, cell, node, home }) =>
    ({ box, cell, node, mine: cell === from, target: cell === to, home }));
  const rows = n => cells[n].slice(0, 2).map(({ left, top, right, bottom }) => ({ left, top, right, bottom }));
  const pill = (from, to, a, b, route) => ({ depart: 0, travel: 900, size, a, b, bounds, lines: lines(from, to),
    was: lines(from, to), changed: ["1-2"], moments: { "1-2": 300 }, ...route });
  return [
    pill("0-0", "2-2", cells[0][0], cells[2][2], { start: [193, 58], end: [455, 198] }),
    pill("1-1", null, cells[1][1], board, { path: "column", home: -1, places: [places[1], null],
      rows: [...rows(0), ...rows(2)], beside: [places[0], places[2]], lane: null }),
    pill("2-0", "0-2", cells[2][0], cells[0][2], { path: "lane", home: 1, places: [places[2], places[0]], rows: rows(1),
      beside: [places[1]], lane: { left: 20, top: 250, right: 650, bottom: 280 } }),
  ];
}

// Planning a pill's way is work over numbers that an engine runs three or four times faster once it has run it a few
// times, so the first Next a reader pressed would plan with code not yet compiled. Once a page shows a lesson diagram,
// it plans the made-up scene twice (rehearsals), a pill each idle moment: it measures nothing and keeps nothing.
let rehearsed = false;
function rehearse() {
  if (rehearsed) return;
  rehearsed = true;
  const idle = globalThis.requestIdleCallback ?? (work => setTimeout(work, 100));
  const pills = [...rehearsals(), ...rehearsals()];
  const next = () => {
    planTransfer(pills.shift());
    if (pills.length) idle(next);
  };
  idle(next);
}

// `glide` says what a glide of the view now under way changes once it is over, as a schedule's on a phone does
// (lesson-diagrams.mjs): `shift(holder)`, how far right, in page pixels, the words in `holder` will stand then, as a
// lane's name or a bar's words pinned at the left fade do; `scrolled()`, how far the scene stands scrolled now; and
// `view(index, at)`, where the scene scrolls inside its card, what will show of it as the frame's pill `index` opens
// and as it lands, { opens, lands }, in the page as it stood scrolled `at`, or null where all of it shows.
const STILL = { shift: () => 0, scrolled: () => 0, view: () => null };
export function mountDiagramMotion(scene, cells, settleReducedMotion, glide = STILL) {
  const overlay = scene.querySelector(".diagram-motions");
  const cursor = scene.querySelector(".diagram-time-cursor");
  const links = [...scene.querySelectorAll("[data-link]")];
  const empties = [...scene.querySelectorAll("[data-empty]")];
  // The rows each placeholder holds the place of: the cells beside it.
  const slots = empties.map(node => [...node.parentElement.querySelectorAll(":scope > [data-cell]")].map(row => row.dataset.cell));
  const runner = motionRunner(scene);
  const { reduced, animate, shown, look, words, fadeIn, fadeOut, recolor, crossfade, together } = runner;
  if (!reduced.matches) rehearse();

  let planning = 0;
  function clear() {
    cancelAnimationFrame(planning);
    planning = 0;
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

  // The lines of words the scene shows now, in page pixels, each with the cell it is in and its holder, named by a
  // number that stays the holder's from frame to frame: a pill keeps off them. A status pill that holds words is one
  // more, its whole fill, marked `chip`: a pill at rest keeps off it as off words, and may pass over it on its way.
  const ids = new WeakMap(), chipIds = new WeakMap();
  let named = 0;
  const idOf = (node, names = ids) => {
    if (!names.has(node)) names.set(node, named++);
    return names.get(node);
  };
  function wordLines() {
    const lines = [], range = document.createRange();
    const walker = document.createTreeWalker(scene, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode, holder = text.parentElement;
      if (!text.textContent.trim() || overlay.contains(holder)) continue;
      if (getComputedStyle(holder).visibility !== "visible") continue;
      range.selectNodeContents(text);
      const cell = holder.closest("[data-cell]");
      for (const box of range.getClientRects()) {
        if (box.width && box.height) lines.push({ box, cell, node: holder, id: idOf(holder) });
      }
    }
    for (const chip of scene.querySelectorAll(".diagram-status > span:not(.figure-ghost)")) {
      const box = chip.textContent.trim() && getComputedStyle(chip).visibility === "visible"
        && chip.getBoundingClientRect();
      const cell = chip.closest("[data-cell]");
      if (box?.width) lines.push({ box, cell, node: chip, id: idOf(chip, chipIds), chip: true });
    }
    return lines;
  }

  // The names a pill may cross on its way, each as wide as its words: a part's, as Context's, and a row's role, in the
  // page as it stands now. One pinned to the view's edge while the view glides moves under the pill, and is left out.
  function crossable(ahead) {
    return [...scene.querySelectorAll(".diagram-name, .player-chip")]
      .filter(node => !overlay.contains(node) && !node.closest(".figure-ghost") && shown(node) && !ahead(node))
      .map(node => {
        const box = (node.querySelector(":scope > .diagram-label") ?? node).getBoundingClientRect();
        return { node, box: { left: box.left + 1, top: box.top + 1, right: box.right - 1, bottom: box.bottom - 1 } };
      }).filter(({ box }) => box.right > box.left && box.bottom > box.top);
  }

  // The scene's hairlines and dividers, in page pixels, where `ahead` puts them: each side of an element that draws a
  // border on some of its sides and not all four, as the line between two members or two rows of Agent Teams; a box
  // ringed whole is a part, whose edge a pill may land at. Which sides an element draws is read once for each width of
  // the scene.
  let ruled = null;
  function hairlines(ahead) {
    if (ruled?.width !== scene.offsetWidth) {
      const sides = ["top", "right", "bottom", "left"];
      ruled = { width: scene.offsetWidth, nodes: [] };
      for (const node of scene.querySelectorAll("*")) {
        if (overlay.contains(node) || node.closest(".diagram-status, .figure-ghost")) continue;
        const style = getComputedStyle(node);
        const drawn = sides.filter(side => parseFloat(style[`border-${side}-width`]) > 0
          && style[`border-${side}-style`] !== "none" && style[`border-${side}-color`] !== "rgba(0, 0, 0, 0)");
        if (drawn.length && drawn.length < 4) ruled.nodes.push({ node, drawn });
      }
    }
    const seams = [];
    for (const { node, drawn } of ruled.nodes) {
      if (getComputedStyle(node).visibility !== "visible") continue;
      const box = node.getBoundingClientRect(), by = ahead(node);
      if (!box.width && !box.height) continue;
      const [left, right] = [box.left + by, box.right + by];
      for (const side of drawn) seams.push(side === "top" ? { left, top: box.top, right, bottom: box.top + 1 }
        : side === "bottom" ? { left, top: box.bottom - 1, right, bottom: box.bottom }
        : side === "left" ? { left, top: box.top, right: left + 1, bottom: box.bottom }
        : { left: right - 1, top: box.top, right, bottom: box.bottom });
    }
    return seams;
  }

  // A pill opens whole over its source, where it covers no other cell's words, travels and lands at its target's
  // near edge, beside the target's words, never over them. Straight, it leaves a place one stands over the other by the
  // edge that faces where it goes, and else by the end that does, and lands at the edge of the target that faces it;
  // where no straight way is clear it goes by right angles round the words. With a `path` it goes by right angles
  // (`routeAround`): it opens over the middle of its source, or beside it, goes along the empty ways between rows, out
  // of every other place's rows, and turns down or up only where the way is clear. What it measures here, planTransfer
  // plans from, without the page. `token` is the pill, already in the page, and `lines` the lines of words the scene
  // shows (wordLines): every pill of a frame is put in the page, and the page read for them all, before any sets off.
  // Where the scene scrolls inside its card, the pill opens and lands in what shows of it then, after any glide of the
  // view as the frame begins (`view`, glide.view), and the words that stand still on the screen as the scene scrolls
  // under them are read where they will stand (`ahead`). A schedule's bar takes what the pill brings in its status, so
  // the pill lands on that slot, inside the bar, where those words then show. `seams` are the scene's hairlines.
  function transfer(move, token, lines, plan, snapshot, state, ahead, index, seams) {
    const { from, to, fromAnchor, toAnchor } = move;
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
    // A box where it will stand as the pill goes, where the view glides under a block pinned to its edge (`ahead`).
    const at = (node, box = node.getBoundingClientRect()) =>
      ahead(node) ? new DOMRect(box.left + ahead(node), box.top, box.width, box.height) : box;
    const source = cells.get(from), target = cells.get(to);
    const slot = !toAnchor && target.matches(".schedule-bar") ? target.querySelector(".diagram-status > span") : null;
    const onto = slot?.textContent.trim() && shown(slot) ? at(slot, slot.getBoundingClientRect()) : null;
    const a = at(source, anchor(from, fromAnchor)), b = onto ?? at(target, anchor(to, toAnchor));
    const { width, height } = token.getBoundingClientRect();
    const place = node => node.closest("[data-member]"), way = source.closest("[data-way]");
    const [leaves, reaches] = move.path ? [place(source), place(target)] : [];
    // Each line of words, with the cell it is in, and whether it is the source's, the target's, or in the place the
    // pill leaves; but for the words of the slot it lands on, which it brings.
    const label = lines => lines.map(({ box, cell, node, id, chip }) => ({
      box: edges(at(node, box)),
      cell: cell?.dataset.cell ?? null, node: id,
      mine: cell === source || source.contains(cell), target: cell === target || target.contains(cell),
      home: Boolean(leaves?.contains(node)), ...chip && { chip },
    })).filter(line => !(onto && line.target && meets(line.box, onto)));
    const measured = {
      depart: move.depart, travel: travelMs(move), size: { width, height }, a: edges(a, true), b: edges(b, true),
      bounds: edges(bounds), ...way?.contains(target) && { fence: edges(way.getBoundingClientRect()) },
      lines: label(lines), was: label(snapshot.lines), changed: plan.changed, moments: plan.moments,
      ...seams.length && { seams }, ...onto && { holds: edges(target.getBoundingClientRect()) },
    };
    let route;
    if (move.path) {
      // Another place's rows it never stands over; the empty rest of that place it may cross where its own leaves no
      // clear way.
      const beside = [...scene.querySelectorAll("[data-member]")].filter(node => node !== leaves && node !== reaches);
      const rows = beside.flatMap(node => [...node.querySelectorAll("[data-cell]")]).filter(node => shown(node))
        .map(node => edges(at(node)));
      // It lands inside the row its target stands in: the target, or where that is too short to hold the pill, the
      // nearest box round it that can, as the row round a one-line answer.
      let row = target;
      while (row.parentElement !== scene && row.getBoundingClientRect().height < height + 4) row = row.parentElement;
      route = {
        path: move.path, home: !reaches ? -1 : reaches === leaves ? 0 : 1,
        places: [leaves, reaches].map(node => node ? edges(at(node)) : null),
        rows, beside: beside.map(node => edges(at(node))),
        lane: move.path === "lane" ? edges(scene.querySelector("[data-lane]").getBoundingClientRect()) : null,
        row: row.getBoundingClientRect().height < height + 4 ? edges(b) : edges(at(row)),
      };
    } else {
      let startX = a.left + a.width / 2, endX = b.left + b.width / 2;
      let startY = a.top + a.height / 2, endY = b.top + b.height / 2;
      if (a.right < b.left) [startX, endX] = [a.right - Math.min(12, a.width / 2), b.left];
      else if (b.right < a.left) [startX, endX] = [a.left + Math.min(12, a.width / 2), b.right];
      // A bar wider than what the scene shows (`.is-wide`), as one spanning most of the axis can be on a phone, is
      // met straight across the rows from the other end, so the pill never sets off from or lands at a part of it
      // out of view.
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
      if (onto) [endX, endY] = [onto.left + onto.width / 2, onto.top + onto.height / 2];
      route = { start: [startX, startY], end: [endX, endY] };
    }
    return { ...measured, ...route };
  }

  // What shows of a scene that scrolls inside its card as a pill opens and as it lands (glide.view), added to what was
  // measured for it; the opening only where it differs.
  const viewed = (measured, view) => {
    if (!view) return measured;
    const same = ["left", "right"].every(side => Math.abs(view.opens[side] - view.lands[side]) < 0.5);
    return { ...measured, view: edges(view.lands), ...!same && { opens: edges(view.opens) } };
  };

  // The ways the last frames planned, by everything each was planned from, so a frame played again, as after a step
  // back, plans none of them again: a way is the same wherever what it was planned from is.
  const planned = new Map();
  const wayOf = measured => {
    const key = JSON.stringify(measured);
    if (!planned.has(key)) planned.set(key, planTransfer(measured));
    while (planned.size > 32) planned.delete(planned.keys().next().value);
    return planned.get(key);
  };

  // Where a pill that goes along `points` rests, and when: where it opens, until it moves, and where it lands, from
  // then until it has faded; one spot all its flight for a pill that opens where it lands.
  const restsOf = (points, { size, depart, travel }) => {
    const [open, land] = [points[0], points.at(-1)].map(point => edges(boxAt(point, size)));
    const [moves, lands, gone] = [OPENS, LANDS, 1].map(share => depart + Math.round(share * travel));
    const still = points.length === 2 && points[0][0] === points[1][0] && points[0][1] === points[1][1];
    return still ? [{ box: open, from: depart, to: gone }]
      : [{ box: open, from: depart, to: moves }, { box: land, from: lands, to: gone }];
  };

  // The pill goes along `points` (flight), opening where it leaves and fading as it lands, on its `effect`, which
  // keeps the moment the plan says; `zoom` is the scene's, as the page draws it.
  function fly(token, effect, points, bounds, zoom) {
    const { left, top, keyframes } = flight(points, bounds, zoom);
    token.style.left = left + "px";
    token.style.top = top + "px";
    effect.effect.setKeyframes(keyframes);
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
    // Each pill is put in the page and measured, all of them before any sets off, so the page lays itself out once.
    const tokens = plan.transfers.map(({ text }) => {
      const token = document.createElement("span");
      token.className = "diagram-transfer";
      token.textContent = text;
      overlay.append(token);
      return token;
    });
    const lines = tokens.length ? wordLines() : [];
    const shifts = new Map();
    const ahead = node => shifts.get(node) ?? shifts.set(node, glide.shift(node)).get(node);
    // The names a pill may cross on its way, as it is measured, and when that was (crossable).
    const names = tokens.length ? crossable(ahead) : [];
    const began = document.timeline.currentTime;
    const seams = tokens.length ? hairlines(ahead) : [];
    const scrolled = glide.scrolled();
    const ways = plan.transfers.map((move, index) =>
      transfer(move, tokens[index], lines, plan, snapshot, after, ahead, index, seams));
    const zoom = overlay.currentCSSZoom || 1;
    // A bar a pill brings its status lands on the slot where the status shows (`holds`): the old status goes as the
    // pill comes to rest over it, so none of it shows cut beside the pill, and the new one shows once it has gone.
    const settles = new Map(ways.map((way, index) => way.holds && [plan.transfers[index].to,
      way.depart + Math.round(LANDS * way.travel) - MOTION.fade / 2]).filter(Boolean));
    // Each pill sets off shut, and its way is planned in the frame after the one that paints the change (fly): a
    // callback asked for now runs before that paint, so the plan waits for the one asked for from there. The frame's
    // change is painted first, and the pill opens only at 14% of its flight, well after that. What shows of the scene
    // as it opens and lands is read then too, from where the scene stood as it was measured, so a glide the frame
    // starts after this, as one to the bars a schedule's frame names (lesson-diagrams.mjs, followNamed), counts.
    const flights = ways.map((way, index) => {
      const move = plan.transfers[index], token = tokens[index];
      return animate(token, [UNSEEN, UNSEEN], travelMs(move), { delay: move.depart, easing: "linear",
        finish: () => token.remove() });
    });
    if (flights.length) planning = requestAnimationFrame(() => planning = requestAnimationFrame(() => {
      planning = 0;
      // What shows of the scene is read for every pill before any is set on its way, so the page lays itself out once;
      // each is planned off the spots where those planned before it rest, while it opens and while it lands.
      const views = ways.map((_, index) => glide.view(index, scrolled)), pills = [], crossed = new Map();
      ways.forEach((way, index) => {
        const points = wayOf(viewed(pills.length ? { ...way, pills: [...pills] } : way, views[index]));
        fly(tokens[index], flights[index], points, way.bounds, zoom);
        pills.push(...restsOf(points, way));
        for (const { node, box } of names) {
          const pass = crossing(points, way, box);
          if (pass) crossed.set(node, [...crossed.get(node) ?? [], pass]);
        }
      });
      // A name a pill crosses fades out as the pill reaches it and back once it has left, as in a flow figure
      // (flow-motion.mjs `clearNames`), by its own filter, on the frame's clock, which started before this plan.
      const late = document.timeline.currentTime - began;
      for (const [node, passes] of crossed) {
        const out = nameOut(passes);
        animate(node, out.frames.map(([offset, shows]) => ({ filter: shows ? "opacity(1)" : "opacity(0)", offset })),
          out.duration, { delay: out.delay - late, easing: "linear" });
      }
    }));

    // The old words of every cell are laid over its new ones together, once each cell has been read (together).
    together(() => {
      for (const key of plan.changed) {
        const node = cells.get(key), was = snapshot.cells.get(key), delay = plan.moments[key];
        const now = shown(node);
        if (!was.shown && now) fadeIn(node, delay);
        else if (was.shown && !now) fadeOut(node, delay, was.look);
        if (!was.shown || !now) continue;
        recolor(node, was.look, delay);
        recolor(node.querySelector(".diagram-name"), was.name, delay);
        if (was.fill) recolor(node.querySelector(".schedule-elapsed"), was.fill.look, delay);
        crossfade(node.querySelector(".diagram-status > span"), was.status, delay,
          { apart: true, out: settles.get(key) ?? null });
        crossfade(node.querySelector(".diagram-detail"), was.detail, delay);
      }
    });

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
      planned.clear();
      reduced.removeEventListener("change", reduceMotion);
    },
  };
}
