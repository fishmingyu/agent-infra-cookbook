// The motion of a flow figure, on the book's one motion (figure-motion.mjs), as a lesson diagram moves: what moves
// travels, a new thing fades in where it will stand, a thing that leaves fades out where it stood, changed words
// cross-fade through a ghost of the old ones, and within a frame cause comes before effect. A seek settles at once,
// with one short glide; reduced motion shows the settled frame.
//
// `planFlowMotion` says when each change moves, from two states of flow.mjs's `flowState`, without the page;
// `mountFlowMotion` plays a plan on the figure with the Web Animations API, so Pause and a seek stop it anywhere.
import { FLYING, LANDS, MOTION, motionRunner, travelFor } from "./figure-motion.mjs";

const TRAVELS = new Set(["travel", "emerge", "carry"]);
// A thing that sets off from where it was not shown opens from its middle out (enter).
const SHUT = { clipPath: "inset(-24px 50%)" }, OPEN = { clipPath: "inset(-24px -24px)" };
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
// The parts that hold a point, the innermost first. A line ends on a part's edge, so an edge counts as inside.
const holders = (boxes, [x, y]) => boxes
  .filter(({ box: [left, top, width, height] }) => x >= left - 1 && x <= left + width + 1 && y >= top - 1 && y <= top + height + 1)
  .sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3]).map(({ id }) => id);
// The share of its way, from `from` to `to`, at which a thing of `size`, [width, height], centered on its way, first
// meets `box`, [left, top, width, height]: 0 where it meets it already, 1 where it never does. A thing carried into a
// part stops there, at the part's edge, so it never stands over the part's name (planFlowMotion's `into`).
export function carryStop(from, to, [width, height], [left, top, boxWidth, boxHeight]) {
  let low = 0, high = 1;
  for (const [start, end, half, near, far] of [[from[0], to[0], width / 2, left, left + boxWidth],
    [from[1], to[1], height / 2, top, top + boxHeight]]) {
    const run = end - start;
    if (!run) {
      if (start + half <= near || start - half >= far) return 1;
      continue;
    }
    const [a, b] = [(near - half - start) / run, (far + half - start) / run];
    low = Math.max(low, Math.min(a, b));
    high = Math.min(high, Math.max(a, b));
  }
  return low <= high ? low : 1;
}
// How a part looks in a state: in use, faded, left out, or a process that has exited.
const partLook = (state, id) => [state.active.includes(id) || state.gate === id, state.off.includes(id),
  state.hide.includes(id), state.down.includes(id)].join();
// How a thing looks: its classes, and whether a step uses it.
const thingLook = (state, key) => `${state.things[key].is}|${state.active.includes(key)}`;
// Where a straight line starts and ends.
export const laneEnds = lane => lane.y !== undefined ? [[lane.from, lane.y], [lane.to, lane.y]]
  : lane.x !== undefined ? [[lane.x, lane.from], [lane.x, lane.to]] : null;
// Where a line drawn as a path of straight runs (`M`, then `H`, `V` or `L`) starts and ends, as Sessions' save line
// turns a corner; null for a path of more than one line.
const pathEnds = d => {
  let command = "", start = null, x = 0, y = 0;
  const tokens = d.match(/[MLHV]|-?[\d.]+/g) ?? [];
  for (let i = 0; i < tokens.length;) {
    if (/[MLHV]/.test(tokens[i])) { command = tokens[i++]; continue; }
    if (command === "H") x = Number(tokens[i++]);
    else if (command === "V") y = Number(tokens[i++]);
    else {
      if (command === "M" && start) return null;
      [x, y] = [Number(tokens[i]), Number(tokens[i + 1])];
      i += 2;
      start ??= [x, y];
    }
  }
  return start ? [start, [x, y]] : null;
};
export const lineEnds = lane => laneEnds(lane) ?? (lane.d ? pathEnds(lane.d) : null);
// How far along a line a point stands, from 0 at its start to 1 at its end, or undefined off it.
const along = ([[x1, y1], [x2, y2]], [x, y]) => {
  const length = Math.hypot(x2 - x1, y2 - y1);
  const share = ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / (length * length);
  const off = Math.abs((x - x1) * (y2 - y1) - (y - y1) * (x2 - x1)) / length;
  return off <= 2 && share >= 0 && share <= 1 ? share : undefined;
};
// How far a thing goes, straight, and a line, along its corners: what sets how long each takes (travelFor).
const distance = ([x1, y1], [x2, y2]) => Math.hypot(x2 - x1, y2 - y1);
const laneLength = lane => { const [[x1, y1], [x2, y2]] = lineEnds(lane); return Math.abs(x2 - x1) + Math.abs(y2 - y1); };
// When a line that draws over `duration` reaches a share of its length, along the flight's easing.
const [EX1, EY1, EX2, EY2] = MOTION.flightEase.match(/[\d.]+/g).map(Number);
const reaches = (share, duration) => {
  const curve = (s, a, b) => 3 * (1 - s) ** 2 * s * a + 3 * (1 - s) * s ** 2 * b + s ** 3;
  let [low, high] = [0, 1];
  for (let step = 0; step < 24; step++) {
    const mid = (low + high) / 2;
    if (curve(mid, EY1, EY2) < share) low = mid; else high = mid;
  }
  return Math.round(duration * curve((low + high) / 2, EX1, EX2));
};

// When each change from `before` to `after` moves, in ms from the start. `boxes` are the scene's parts, each
// `{ id, box }`; `lanes` its lines, each `{ id, from, to, y | x }` or `{ id, d }`; `mirrors` names, for a detail
// panel, the part of the overview it magnifies, so what appears in the panel appears as what lands in that part
// lands; `start` says `after` is a stage's first frame.
// `play` is a frame's own motion, from Play or the next-frame button: a thing that changes place travels, leaving
// once its source part has changed, and what it acts on changes when it lands: the part it lands in, a thing there,
// the metrics. A line a step starts to use draws with what travels it. `jump` settles a seek, backwards or across
// frames, at once: a thing that changes place glides there, everything else fades, and nothing travels, since the
// moves between are not the last frame's. `settle`, for reduced motion, moves nothing.
export function planFlowMotion(before, after, { boxes, lanes, mirrors = {}, start = false }, mode = "play") {
  const none = { mode, things: {}, parts: {}, lanes: {}, metrics: 0, end: 0 };
  if (mode === "settle") return none;
  const play = mode === "play";
  const things = {};
  for (const key of Object.keys(after.things)) {
    const was = before.things[key], now = after.things[key];
    const moved = !same(was.at, now.at), look = thingLook(before, key) !== thingLook(after, key);
    let kind = null;
    if (was.show && now.show) kind = moved ? (play ? "travel" : "glide") : look ? "look" : null;
    // A thing put out of sight where it starts comes out of there; one that left elsewhere appears where it stands.
    else if (!was.show && now.show) kind = play && moved && before.origins?.includes(key) ? "emerge" : "appear";
    // A thing taken out of sight somewhere else is carried there, unless a stage starts and lets it go.
    else if (was.show && !now.show) kind = play && moved && !start ? "carry" : "leave";
    // A thing a step starts to use lights up: what the step does is there, as on a line it starts to use.
    if (kind) things[key] = { kind, look, from: was.at, to: now.at, lit: now.show && after.active.includes(key)
      && !before.active.includes(key) };
    // A thing carried into a part goes as far as its edge, the innermost part it goes into: the box it stops at.
    if (kind === "carry") {
      const into = holders(boxes, now.at).find(id => !holders(boxes, was.at).includes(id));
      if (into !== undefined) things[key].into = boxes.find(({ id }) => id === into).box;
    }
  }
  const ids = boxes.map(({ id }) => id);
  const changed = new Set(ids.filter(id => partLook(before, id) !== partLook(after, id)));
  // A line a step starts to use draws from its start to its end, with whatever travels it.
  const lit = play ? lanes.filter(lane => lane.id && lineEnds(lane)
    && after.active.includes(lane.id) && !before.active.includes(lane.id)) : [];
  const moving = Object.entries(things).filter(([, item]) => TRAVELS.has(item.kind));
  const routes = [...moving.map(([, item]) => [item.from, item.to]), ...lit.map(lineEnds)];
  const landsIn = new Set(routes.flatMap(([, to]) => holders(boxes, to)));
  // A source shows its change, then what it sends leaves.
  const lead = routes.some(([from]) => {
    const source = holders(boxes, from)[0];
    return source !== undefined && changed.has(source) && !landsIn.has(source);
  }) ? MOTION.fade : 0;
  // Every trip of a frame takes one time, set by its longest (travelFor), so what sets off together lands together and
  // a long trip is never a flash. A thing carried into a part goes only as far as the part's edge, so that is its way.
  const way = item => distance(item.from, item.to) * (item.into ? carryStop(item.from, item.to, [0, 0], item.into) : 1);
  const duration = travelFor(Math.max(0, ...moving.map(([, item]) => way(item)), ...lit.map(laneLength)));
  // Things that leave one place together set off a little apart, so each is seen.
  const left = [];
  for (const [, item] of moving) {
    const source = holders(boxes, item.from)[0] ?? item.from.join();
    item.depart = lead + left.filter(other => other === source).length * MOTION.stagger;
    item.duration = duration;
    item.land = item.depart + Math.round(item.duration * LANDS);
    left.push(source);
  }
  const draws = {};
  const first = moving.length ? Math.min(...moving.map(([, item]) => item.depart)) : lead;
  // Lines a step starts to use draw in the order the step names them, each once what lands in the part it leaves
  // has landed there, so Context loads from Session after the save reaches Session; the first set off together.
  const chain = [...lit].sort((a, b) => after.active.indexOf(a.id) - after.active.indexOf(b.id));
  for (const lane of chain) {
    const source = holders(boxes, lineEnds(lane)[0])[0];
    const fed = source === undefined ? [] : [
      ...chain.filter(other => draws[other.id] && holders(boxes, lineEnds(other)[1]).includes(source))
        .map(other => draws[other.id].land),
      ...moving.filter(([, item]) => holders(boxes, item.to).includes(source)).map(([, item]) => item.land)];
    const depart = Math.max(first, ...fed);
    draws[lane.id] = { draw: true, depart, duration, land: depart + Math.round(duration * LANDS) };
  }
  const arrivals = [...moving.map(([, item]) => item), ...lit.map(lane => ({ to: lineEnds(lane)[1], land: draws[lane.id].land }))];
  const landed = arrivals.length ? Math.max(...arrivals.map(item => item.land)) : 0;
  // The moment what lands at a point, or in a part, arrives.
  const landsAt = point => {
    const times = arrivals.filter(item => same(item.to, point)).map(item => item.land);
    return times.length ? Math.min(...times) : undefined;
  };
  const landsInPart = id => {
    const times = arrivals.filter(item => holders(boxes, item.to).includes(id)).map(item => item.land);
    return times.length ? Math.min(...times) : undefined;
  };
  // A detail panel changes as what lands in the part it magnifies lands.
  const landsFor = id => landsInPart(id) ?? (mirrors[id] === undefined ? undefined : landsInPart(mirrors[id]));
  const effect = point => {
    if (!play) return undefined;
    const host = holders(boxes, point)[0];
    return landsAt(point) ?? (host === undefined ? undefined : landsFor(host));
  };
  const ends = [landed];
  for (const [key, item] of Object.entries(things)) {
    const at = after.things[key].at;
    if (TRAVELS.has(item.kind)) {
      // A thing that changes its look on the way shows the new one when it lands.
      item.moment = item.land;
      ends.push(item.depart + item.duration, item.land + MOTION.fade);
    } else if (item.kind === "glide") {
      item.moment = 0;
      ends.push(MOTION.grow);
    } else {
      // A thing that leaves where something lands gives way as it arrives; one that appears or changes there is what
      // the arrival does. One that appears on a line that starts to draw appears as the line's tip reaches it.
      const line = item.kind === "appear" && lit.find(lane => laneEnds(lane) && along(laneEnds(lane), at) !== undefined);
      const arrival = line ? draws[line.id].depart + reaches(along(laneEnds(line), at), draws[line.id].duration)
        : effect(item.kind === "leave" ? before.things[key].at : at);
      item.moment = arrival === undefined ? 0 : item.kind === "leave" ? Math.max(0, arrival - MOTION.fade) : arrival;
      ends.push(item.moment + MOTION.fade);
    }
  }
  const parts = Object.fromEntries(ids.map(id => [id, play && changed.has(id) ? landsFor(id) ?? 0 : 0]));
  for (const id of changed) ends.push(parts[id] + MOTION.fade);
  const lines = Object.fromEntries(lanes.filter(lane => lane.id).map(lane => [lane.id, draws[lane.id] ?? { moment: 0 }]));
  for (const { depart, duration } of Object.values(draws)) ends.push(depart + duration);
  // A metric that counts what arrives changes as it lands.
  const metrics = landed;
  ends.push(metrics + MOTION.fade);
  return { mode, things, parts, lanes: lines, metrics, end: Math.max(0, ...ends) };
}

// A plan held back `wait` ms, as while a view that scrolls inside its card glides to where what travels sets off
// (figure-motion.mjs `panAlong`): every change moves that much later, and the frame's sentence with them.
export function deferPlan(plan, wait) {
  if (!wait) return plan;
  const each = (group, move) => Object.fromEntries(Object.entries(group)
    .map(([key, value]) => [key, move(key, value)]));
  const timed = item => each(item, (key, value) => ["depart", "land", "moment"].includes(key) ? value + wait : value);
  return { ...plan, wait, things: each(plan.things, (_, item) => timed(item)),
    parts: each(plan.parts, (_, at) => at + wait), lanes: each(plan.lanes, (_, item) => timed(item)),
    metrics: plan.metrics + wait, end: plan.end + wait };
}

// The spans a follow keeps in view, each the stage's x from `from` to `to`, `at` the moment it acts and `head` the
// left edge of the part it starts in, where that part names itself.
const extent = items => [Math.min(...items.map(item => item.from)), Math.max(...items.map(item => item.to))];
const headOf = (boxes, point) => boxes.find(({ id }) => id === holders(boxes, point)[0])?.box[0] ?? point[0];
const thingSpan = (boxes, [x, y], width = 0) => ({ from: x - width / 2, to: x + width / 2, head: headOf(boxes, [x - width / 2, y]) });
// What a frame acts on, with the whole of the part each line lands in (`reach`), to show where that fits the view.
const reach = items => extent(items.flatMap(item => item.reach ? [item, { from: item.reach[0], to: item.reach[1] }]
  : [item]));
const focusOf = (spans, last, move = null) => ({ span: extent(spans), whole: reach(spans), last: extent(last),
  head: Math.min(...last.map(item => item.head)), move });

// What a frame acts on, for a stage that scrolls inside its card to keep in view, as on a phone: `span`, the stage's
// x from its left to its right; `whole`, the same with the parts its lines land in; `last`, the same for what the
// frame finishes with; `head`, where the part `last` starts in names itself; and `move`, what travels to `last`,
// from `source`, as `{ key }` for a thing or `{ lane }` for a line, with the x its middle leaves from and lands at.
// `plan` is the frame's own motion (`play`), `after` the state it ends in, and `widths` each thing's width, so a card
// is kept whole.
// What a frame acts on, the strongest first: each thing that travels, comes out, is carried or glides; else the end
// of each line a step starts to draw, each thing that appears and each thing a step starts to use, as a row of a
// panel that lights; else the part whose gate acts. What it finishes with is the latest of the strongest, so a line
// drawn from where a thing appears ends the frame where it lands, and the view goes along it (`move`, followPath); a
// line's span holds the part it lands in, so that part shows whole where it fits. A frame that names its subject
// (`about`) finishes with it, and keeps what it acts on beside it where both fit; a frame that does none of that keeps
// in view what changes its look, and else where a thing fades out. A row that appears in a detail panel as the line
// into the part the panel magnifies lands (`mirrors`) is what the frame finishes with, and the line's end gives way to
// it, so the view stands on the panel's rows. Null when nothing changes.
export function flowFocus(plan, after, { boxes, lanes, mirrors = {} }, widths = {}, view = null) {
  const thing = ([key, item]) => ({ ...thingSpan(boxes, item.kind === "leave" ? item.from : item.to, widths[key]),
    at: item.land ?? item.moment ?? 0, key, item });
  const moves = Object.entries(plan.things);
  const of = (test) => moves.filter(([, item]) => test(item)).map(thing);
  const gate = boxes.find(({ id }) => id === after.gate);
  const drawn = lanes.filter(lane => lane.id && plan.lanes[lane.id]?.draw && laneEnds(lane));
  const ranked = [
    of(item => TRAVELS.has(item.kind) || item.kind === "glide"),
    [...drawn.map(lane => {
      const [begin, end] = laneEnds(lane), [start] = begin;
      const into = boxes.find(({ id }) => id === holders(boxes, end)[0])?.box;
      // The part a line leaves, as the Workspace the tests import the code from, is where it is seen to come from.
      const out = boxes.find(({ id }) => id === holders(boxes, begin)[0])?.box;
      return { from: end[0], to: end[0], at: plan.lanes[lane.id].land, head: headOf(boxes, end), lane: lane.id, start,
        end, reach: into && [into[0], into[0] + into[2]], out: out && [out[0], out[0] + out[2]] };
    }), ...of(item => item.kind === "appear" || (item.kind === "look" && item.lit))],
    gate ? [{ from: gate.box[0], to: gate.box[0] + gate.box[2], at: plan.parts[gate.id] ?? 0, head: gate.box[0] }] : [],
  ];
  const acts = ranked.flat();
  const named = subjectOf(after, boxes, widths);
  if (named.length) return focusOf([...named, ...(ranked.find(group => group.length) ?? [])], named);
  const spans = acts.length ? acts : of(item => item.kind === "look").length ? of(item => item.kind === "look")
    : of(item => item.kind === "leave");
  if (!spans.length) return null;
  const strongest = acts.length ? ranked.find(group => group.length) : spans;
  const end = Math.max(...strongest.map(item => item.at));
  const mirrored = new Set(strongest.filter(item => item.at === end && item.key !== undefined)
    .map(item => mirrors[holders(boxes, item.item.kind === "leave" ? item.item.from : item.item.to)[0]]));
  const last = strongest.filter(item => item.at === end
    && !(item.lane && holders(boxes, item.end).some(id => mirrored.has(id))));
  // What carries the reader's eye to the end: a thing on its way there, or else the tip of a line drawn there.
  const goes = last.find(item => TRAVELS.has(item.item?.kind) && item.item.from[0] !== item.item.to[0]);
  // Of two lines drawn at once, as Test Loop's run and import, the one whose source stands farther out of `view`, what
  // shows of the stage ([left, right]), is the one the view goes along, so the part it comes from is seen (R8-C2).
  const outside = (item) => (view && item.out ? Math.max(0, view[0] - item.out[0], item.out[1] - view[1]) : 0);
  const tip = last.filter(item => item.lane && item.start !== item.from)
    .reduce((best, item) => (!best || outside(item) > outside(best) ? item : best), null);
  const move = goes ? { key: goes.key, from: goes.item.from[0], to: goes.item.to[0],
    source: extent([thingSpan(boxes, goes.item.from, widths[goes.key])]) }
    : tip ? { lane: tip.lane, from: tip.start, to: tip.from, source: tip.out ?? [tip.start, tip.start] } : null;
  return focusOf(spans, last, move);
}

// What a frame changes, as the stage's y from its top to its bottom, for a figure taller than the screen to keep in
// the room its held foot leaves (timeline.mjs `roomFor`), as Tool Search's new Context rows: each thing that moves,
// appears, leaves or changes its look, where it stood and where it stands (`heights` gives each thing's height, `at`
// being its middle); each part whose look changes, its gate's included; each line a step starts to use; and the parts
// the frame names (`about`): `span`, from its top to its bottom; `end`, where the things it changes stand after it,
// its effect, or null; and `marks`, where those of them it marks stand (a class, as a new row's, or lit or named), or
// null. Null where nothing changes.
export function flowRows(before, after, { boxes, lanes }, heights = {}) {
  const ys = [], ends = [], marks = [];
  const thing = ([, y], height = 0, into = ys) => into.push(y - height / 2, y + height / 2);
  const marked = (key) => after.things[key].is || after.active.includes(key) || (after.about ?? []).includes(key);
  for (const key of Object.keys(after.things)) {
    const was = before.things[key], now = after.things[key];
    if (was.show === now.show && same(was.at, now.at) && thingLook(before, key) === thingLook(after, key)) continue;
    if (was.show) thing(was.at, heights[key]);
    if (now.show) [ys, ends, ...(marked(key) ? [marks] : [])].forEach(into => thing(now.at, heights[key], into));
  }
  for (const { id, box: [, y, , height] } of boxes)
    if (partLook(before, id) !== partLook(after, id) || (after.about ?? []).includes(id)) ys.push(y, y + height);
  for (const lane of lanes) {
    const line = lane.id && after.active.includes(lane.id) && !before.active.includes(lane.id) && lineEnds(lane);
    if (line) ys.push(...line.map(([, y]) => y));
  }
  const extent = list => [Math.min(...list), Math.max(...list)];
  return ys.length ? { span: extent(ys), end: ends.length ? extent(ends) : null,
    marks: marks.length ? extent(marks) : null } : null;
}

// What a frame is about, where it opens a figure or moves nothing: the parts and things it names in `about`, and any
// stretch of the stage it names by its x, `[from, to]`, as the end of a bar drawn to scale, as a focus of the stage's
// x. Null when it names none.
export function flowSubject(state, { boxes }, widths = {}) {
  const items = subjectOf(state, boxes, widths);
  return items.length ? focusOf(items, items) : null;
}
const subjectOf = (state, boxes, widths) => (state.about ?? []).flatMap(id => {
  if (Array.isArray(id)) return [{ from: id[0], to: id[1], head: id[0], at: 0 }];
  const part = boxes.find(box => box.id === id);
  if (part) return [{ from: part.box[0], to: part.box[0] + part.box[2], head: part.box[0], at: 0 }];
  const thing = state.things[id];
  return thing?.show ? [{ ...thingSpan(boxes, thing.at, widths[id]), at: 0 }] : [];
});

// Where a scroller that shows `width` from `left`, and scrolls as far as `max`, should stand to keep a frame's focus
// in view, at least `margin` in from either edge; null where it already does. A span that fits is centered, whole with
// the parts its lines land in where that fits too; where it is wider than the view, what the frame finishes with is.
// What the frame finishes with may itself be wider than the view, as a row of a panel is: then its start stands
// `margin` in from the left, and with it the name of the part it starts in (`head`) where that leaves a third of the
// view to the thing itself. Where names stand pinned at the view's left edge, `inset` wide, what the frame acts on
// keeps right of them, 12px clear.
export function followLeft({ span, whole = span, last, head }, { left, width, max, margin = 48, inset = 0 }) {
  const lead = inset ? inset + 12 : margin;
  const room = width - lead - margin;
  const [from, to] = [whole, span].find(([a, b]) => b - a <= room) ?? last;
  const next = to - from <= room
    ? from >= left + lead && to <= left + width - margin ? left : Math.round((from + to - width - lead + margin) / 2)
    : Math.round((head !== undefined && from - head <= room * 2 / 3 ? Math.min(head, from) : from) - lead);
  const clamped = Math.max(0, Math.min(max, next));
  return Math.abs(clamped - left) < 1 ? null : clamped;
}

// Where a stage that scrolls stands on a figure's first frame, whichever way the reader comes back to it (its stage,
// Home, Replay): where it opens, on what the frame is about (`focus`, as followLeft takes it) as seen from the stage's
// left edge, and at that edge where the frame names nothing.
export const flowOpening = (focus, view) => (focus && followLeft(focus, { ...view, left: 0 })) ?? 0;

// Where the view goes for a frame, so what the frame sends is seen to leave: `end`, where it stands once the frame
// has played (followLeft, or null where it stays), and `start`, where it stands as the frame begins, or null where
// it goes straight to `end`. Where what travels sets off (`move.source`) would show at `end`, or a view centered on
// both it and the focus would hold them, the view simply goes there; else it starts with the source in view and goes
// on with what travels to `end`.
export function followPath(focus, view) {
  const margin = view.margin ?? 48, lead = view.inset ? view.inset + 12 : margin;
  const end = followLeft(focus, view);
  const { move, span } = focus;
  const [from, to] = move?.source ?? [];
  if (!move || (from >= (end ?? view.left) && to <= (end ?? view.left) + view.width)) return { start: null, end };
  const both = [Math.min(span[0], from), Math.max(span[1], to)];
  if (both[1] - both[0] <= view.width - lead - margin) {
    return { start: null, end: followLeft({ span: both, last: both }, view) };
  }
  const start = followLeft({ span: move.source, last: move.source }, view) ?? view.left;
  return { start, end: followLeft(focus, { ...view, left: start }) ?? start };
}

// What a change of look animates on a thing and on the stage. A property the stylesheet moves itself it keeps.
const THING_PAINT = ["color", "backgroundColor", "borderColor", "boxShadow", "opacity", "fill", "stroke"];
const STAGE_PAINT = [...THING_PAINT, "strokeWidth", "borderStyle"];
const kebab = key => key.replace(/[A-Z]/g, char => `-${char.toLowerCase()}`);
function ownKeys(node, keys) {
  const style = getComputedStyle(node);
  const names = style.transitionProperty.split(", ");
  const times = style.transitionDuration.split(", ").map(parseFloat);
  const moved = new Set(names.filter((_, index) => times[index % times.length] > 0));
  return moved.has("all") ? [] : keys.filter(key => !moved.has(kebab(key)));
}
// The share of its way a curve `cubic-bezier(x1, y1, x2, y2)` has gone at the share `x` of its time.
const eased = (curve, x) => {
  const [x1, y1, x2, y2] = curve.match(/-?[\d.]+/g).map(Number);
  const at = (t, a, b) => 3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;
  let [low, high] = [0, 1];
  for (let i = 0; i < 24; i++) {
    const t = (low + high) / 2;
    if (at(t, x1, x2) < x) low = t;
    else high = t;
  }
  return at((low + high) / 2, y1, y2);
};
// How far along its way, from where it was (0) to where the frame puts it (1), a thing that travels stands at the share
// `t` of its time, as each kind's keyframes move it (mountFlowMotion's enter); a carried thing ends at `stop`.
export const wayShare = (kind, t, stop = 1) => {
  const flight = x => eased(MOTION.flightEase, Math.max(0, Math.min(1, x)));
  if (kind === "emerge") return t < 0.14 ? 0.05 * t / 0.14 : 0.05 + 0.95 * flight((t - 0.14) / 0.86);
  if (kind === "carry") return t < LANDS ? 0.98 * stop * flight(t / LANDS)
    : stop * (0.98 + 0.02 * (t - LANDS) / (1 - LANDS));
  return flight(t);
};
// The moments, as shares of its time, at which a thing on its way from `from` to `to`, two boxes, first meets `box`
// and last leaves it, or null where it never meets it, or meets it where it sets off or where it ends.
export function passOver(kind, from, to, box, stop = 1) {
  let first = null, last = null;
  const at = t => {
    const share = wayShare(kind, t, stop);
    const [dx, dy] = [(to.left - from.left) * share, (to.top - from.top) * share];
    return { left: from.left + dx, top: from.top + dy, right: from.right + dx, bottom: from.bottom + dy };
  };
  const meets = t => {
    const thing = at(t);
    return thing.left < box.right && box.left < thing.right && thing.top < box.bottom && box.top < thing.bottom;
  };
  for (let n = 0; n <= 100; n++) {
    if (!meets(n / 100)) continue;
    first ??= n / 100;
    last = n / 100;
  }
  return first === null || first === 0 || last === 1 ? null : [first, Math.min(1, last + 0.01)];
}

// A translation of a thing, part of the way from one place to the next.
const between = (from, to, share) => {
  const [a, b] = [new DOMMatrixReadOnly(from === "none" ? undefined : from), new DOMMatrixReadOnly(to === "none" ? undefined : to)];
  return `translate(${a.m41 + (b.m41 - a.m41) * share}px, ${a.m42 + (b.m42 - a.m42) * share}px)`;
};

export function mountFlowMotion(root) {
  const stage = root.querySelector(".flow-stage");
  const runner = motionRunner(root);
  const { reduced, animate, shown, look, words, fadeIn, fadeOut, recolor, crossfade } = runner;
  const things = new Map([...stage.querySelectorAll("[data-thing]")].map(node => [node.dataset.thing, node]));
  const packets = [...stage.querySelectorAll("[data-flow-packet]")];
  // Everything else on the stage that a frame may change, with what it belongs to: a part, a line or a gate.
  const owner = node => {
    const part = node.closest("[data-part]");
    if (part) return { part: part.dataset.part };
    const lane = node.dataset.edge ?? node.dataset.edgeLabel ?? node.dataset.wire;
    if (lane) return { lane };
    if (node.dataset.gate) return { part: node.dataset.of ?? node.dataset.gate };
    if (node.dataset.of) return { part: node.dataset.of };
    return null;
  };
  const owned = [...stage.querySelectorAll("*")]
    .filter(node => !node.closest("[data-thing], [data-flow-packet], .flow-record-rules, defs"))
    .map(node => ({ node, owner: owner(node) })).filter(item => item.owner);
  const caption = root.querySelector("[data-flow-caption]");
  const tag = root.querySelector("[data-flow-tag]");
  const metrics = [...root.querySelectorAll("[data-metric] b")];

  // Where each part of a thing stands within it, so a change that moves or swaps words is told from one of color.
  const shape = (node, box) => {
    if (!node.getClientRects().length) return "";
    const rect = node.getBoundingClientRect();
    return [rect.left - box.left, rect.top - box.top, rect.width, rect.height].map(Math.round).join();
  };
  const inside = node => [node, ...node.querySelectorAll("*")];

  // What the reader sees now, read before the next frame is painted, so each change starts from where the eye is,
  // even when a seek interrupts a change still under way.
  function capture() {
    const state = new Map();
    for (const [key, node] of things) {
      const style = getComputedStyle(node);
      const box = node.getBoundingClientRect();
      state.set(key, {
        className: node.className, cssText: node.style.cssText, transform: style.transform, opacity: Number(style.opacity),
        box,
        paint: inside(node).map(each => look(each, [...THING_PAINT, "visibility"])),
        shape: inside(node).map(each => shape(each, box)),
      });
    }
    return {
      things: state,
      owned: owned.map(({ node }) => ({ shown: shown(node), paint: look(node, STAGE_PAINT) })),
      packets: packets.map(shown),
      caption: words(caption),
      tag: tag && { shown: shown(tag), paint: look(tag), word: words(tag.querySelector("[data-flow-tag-word]")) },
      metrics: metrics.map(words),
    };
  }

  // A copy of a thing as it looked, laid over it, for a change of look that moves or swaps its words.
  function ghostOf(node, was) {
    const ghost = node.cloneNode(true);
    ghost.removeAttribute("data-thing");
    ghost.className = `${was.className} figure-ghost`;
    ghost.style.cssText = was.cssText;
    Object.assign(ghost.style, { transform: was.transform, opacity: String(was.opacity) });
    node.after(ghost);
    return ghost;
  }
  // A thing's new look, fading in from the old one at `delay`: each part of it recolored, or, where its words move or
  // change, the old thing laid over the new one and faded out while the new one fades in. The thing's own opacity is
  // its caller's: it fades in, travels or dims.
  function restyle(node, was, delay, { glide, emerging = false } = {}) {
    const box = node.getBoundingClientRect();
    const nodes = inside(node);
    const opacity = Number(getComputedStyle(node).opacity);
    if (!emerging && nodes.some((each, index) => shape(each, box) !== was.shape[index])) {
      const ghost = ghostOf(node, was);
      if (glide) animate(ghost, [{ transform: was.transform }, { transform: glide.to }], glide.duration,
        { delay: glide.delay, easing: glide.easing });
      animate(ghost, [{ opacity: was.opacity }, { opacity: 0 }], MOTION.fade, { delay, finish: () => ghost.remove() });
      fadeIn(node, delay, opacity);
      return;
    }
    if (!emerging && Math.abs(was.opacity - opacity) > 0.01) animate(node, [{ opacity: was.opacity }, { opacity }], MOTION.fade, { delay });
    nodes.forEach((each, index) => {
      const old = was.paint[index];
      const now = getComputedStyle(each);
      const keys = ownKeys(each, THING_PAINT).filter(key => index > 0 || key !== "opacity");
      if (index > 0 && old.visibility !== now.visibility) {
        if (now.visibility === "visible") fadeIn(each, delay, Number(now.opacity));
        else fadeOut(each, delay, old);
      } else recolor(each, old, delay, keys);
    });
  }

  // A thing on its way stands over every other, on its own ground where it has none, from when it sets off until it
  // lands (FLYING), so it passes over rows and names and never mixes its words with theirs.
  function fly(node, depart, duration) {
    animate(node, FLYING, duration, { delay: depart, easing: "linear" });
    const face = node.firstElementChild;
    if (face && getComputedStyle(face).backgroundColor === "rgba(0, 0, 0, 0)") {
      const ground = { backgroundColor: getComputedStyle(node).getPropertyValue("--surface").trim() || "white" };
      animate(face, [ground, ground], duration, { delay: depart, easing: "linear" });
    }
  }

  // The words of a thing, each where its letters stand.
  const wordsAt = node => inside(node).filter(each => !each.childElementCount && each.textContent.trim())
    .map(each => {
      const range = document.createRange();
      range.selectNodeContents(each);
      return { text: each.textContent.trim(), box: range.getBoundingClientRect() };
    });
  const over = (a, b) => Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5;
  // When the thing that appears in a leaving thing's place holds every word of it just where it stands, the leaving
  // one stays under it until it has faded in, and only then fades out: those words stand still, and none shows twice.
  const kept = (node, moment, appearing) => {
    const words = wordsAt(node);
    const under = words.length && appearing.find(({ node: other, moment: at }) => at === moment
      && words.every(word => wordsAt(other).some(each => each.text === word.text && over(each.box, word.box))));
    return under ? moment + MOTION.fade : moment;
  };

  // A line's name that a thing on its way passes over and then leaves, as Hooks' request card leaves "request" just as
  // it stops at Model Client's edge, fades out as the thing reaches it and back once it has passed, so the name is
  // never seen cut at the thing's edge, a few letters at a time. Read before any motion is set (`ways`).
  const wireNames = [...stage.querySelectorAll(".flow-wire-name")];
  function clearNames(ways, snapshot) {
    const before = node => snapshot.owned[owned.findIndex(item => item.node === node)]?.shown;
    const names = wireNames.filter(node => shown(node) && before(node))
      .map(node => ({ node, box: node.getBoundingClientRect() }));
    for (const { kind, from, to, depart, duration, stop } of ways) {
      for (const { node, box } of names) {
        const pass = passOver(kind, from, to, box, stop);
        if (!pass) continue;
        const [gone, back] = [depart + pass[0] * duration - MOTION.fade, depart + pass[1] * duration];
        const start = Math.max(0, gone), total = back + MOTION.fade - start;
        animate(node, [
          { filter: "opacity(1)", offset: 0 },
          { filter: "opacity(0)", offset: Math.max(0, (gone + MOTION.fade - start) / total) },
          { filter: "opacity(0)", offset: (back - start) / total },
          { filter: "opacity(1)", offset: 1 },
        ], total, { delay: start, easing: "linear" });
      }
    }
  }

  function enter(plan, snapshot) {
    if (reduced.matches || plan.mode === "settle") return 0;
    // What a frame changes at its start waits with it while the view glides to it (deferPlan).
    const wait = plan.wait ?? 0;
    // Where each thing on its way sets off and ends, read before any motion is set.
    const ways = [...things].filter(([key]) => TRAVELS.has(plan.things[key]?.kind)).map(([key, node]) => {
      const item = plan.things[key], to = node.getBoundingClientRect();
      const stop = item.kind === "carry" && item.into
        ? carryStop(item.from, item.to, [node.offsetWidth, node.offsetHeight], item.into) : 1;
      return { kind: item.kind, from: snapshot.things.get(key).box, to, depart: item.depart ?? 0,
        duration: item.duration ?? MOTION.travel, stop };
    });
    clearNames(ways, snapshot);
    const appearing = Object.entries(plan.things).filter(([, item]) => item.kind === "appear")
      .map(([key, item]) => ({ node: things.get(key), moment: item.moment }));
    for (const [key, node] of things) {
      const was = snapshot.things.get(key), item = plan.things[key];
      const style = getComputedStyle(node);
      const to = style.transform, opacity = Number(style.opacity);
      if (!item) {
        // A thing the frame leaves alone settles from wherever an interrupted motion left it.
        if (was.transform !== to || Math.abs(was.opacity - opacity) > 0.01) {
          animate(node, [{ transform: was.transform, opacity: was.opacity }, { transform: to, opacity }], MOTION.grow,
            { easing: MOTION.ease });
        }
        continue;
      }
      const { kind, depart = 0, land = 0, moment, duration = MOTION.travel } = item;
      if (kind === "travel" || kind === "glide") {
        const glide = kind === "travel" ? { to, duration, easing: MOTION.flightEase, delay: depart }
          : { to, duration: MOTION.grow, easing: MOTION.ease, delay: 0 };
        animate(node, [{ transform: was.transform }, { transform: to }], glide.duration,
          { delay: glide.delay, easing: glide.easing });
        if (item.look) restyle(node, was, moment, { glide });
        else if (Math.abs(was.opacity - opacity) > 0.01) {
          animate(node, [{ opacity: was.opacity }, { opacity }], MOTION.fade, { delay: wait });
        }
      } else if (kind === "emerge") {
        // It opens whole from its middle out where it starts, on its own ground (fly), so the words it stands over
        // never show through it, as a lesson diagram's pill does; travels; and takes its new look as it lands. Its
        // clip reaches past its edges, so its shadow shows.
        animate(node, [
          { transform: was.transform, opacity, ...SHUT, offset: 0, easing: MOTION.fadeEase },
          { transform: between(was.transform, to, 0.05), opacity, ...OPEN, offset: 0.14, easing: MOTION.flightEase },
          { transform: to, opacity, ...OPEN, offset: 1 },
        ], duration, { delay: depart, easing: "linear" });
        if (item.look) restyle(node, was, land, { emerging: true });
      } else if (kind === "carry") {
        // It travels as it was, as far as the edge of the part it goes into, where the line meets it, and fades there
        // as it arrives, so it never stands over the part's name.
        const stop = item.into ? carryStop(item.from, item.to, [node.offsetWidth, node.offsetHeight], item.into) : 1;
        animate(node, [
          { transform: was.transform, opacity: was.opacity, offset: 0, easing: MOTION.flightEase },
          { transform: between(was.transform, to, 0.98 * stop), opacity: was.opacity, offset: LANDS,
            easing: MOTION.fadeEase },
          { transform: between(was.transform, to, stop), opacity: 0, offset: 1 },
        ], duration, { delay: depart, easing: "linear" });
      } else if (kind === "appear") {
        fadeIn(node, moment, opacity);
      } else if (kind === "leave") {
        // It fades out where it stood, as it looked.
        if (was.className === node.className && was.cssText === node.style.cssText) {
          animate(node, [{ transform: was.transform, opacity: was.opacity }, { transform: was.transform, opacity: 0 }],
            MOTION.fade, { delay: kept(node, moment, appearing) });
        } else {
          const ghost = ghostOf(node, was);
          animate(ghost, [{ opacity: was.opacity }, { opacity: 0 }], MOTION.fade,
            { delay: kept(ghost, moment, appearing), finish: () => ghost.remove() });
        }
      } else if (kind === "look") restyle(node, was, moment);
      // On its way it stands on its own ground, set after its change of look so that look's colors, held until it
      // lands, never take the ground from under it.
      if (TRAVELS.has(kind)) fly(node, depart, duration);
    }

    // The parts, lines and gates: each changes at its part's or its line's moment.
    owned.forEach(({ node, owner: { part, lane } }, index) => {
      const was = snapshot.owned[index], now = shown(node);
      const delay = part !== undefined ? plan.parts[part] ?? 0 : plan.lanes[lane]?.depart ?? plan.lanes[lane]?.moment ?? 0;
      if (was.shown !== now) {
        if (now) fadeIn(node, delay, Number(getComputedStyle(node).opacity));
        else fadeOut(node, delay, was.paint);
      } else if (now) recolor(node, was.paint, delay, ownKeys(node, STAGE_PAINT));
    });
    // A line a step starts to use draws from its start, its arrowhead at the tip, with what travels it.
    packets.forEach((node, index) => {
      const was = snapshot.packets[index], now = shown(node), lane = plan.lanes[node.dataset.flowPacket];
      if (!was && now) {
        if (lane?.draw) {
          animate(node, [{ "--flow-progress": 0 }, { "--flow-progress": 1 }], lane.duration ?? MOTION.travel,
            { delay: lane.depart, easing: MOTION.flightEase });
        } else fadeIn(node, wait);
      } else if (was && !now) fadeOut(node, wait);
    });
    metrics.forEach((node, index) => crossfade(node, snapshot.metrics[index], plan.metrics));
    if (tag) {
      const now = shown(tag);
      if (snapshot.tag.shown !== now) {
        if (now) fadeIn(tag, wait);
        else fadeOut(tag, wait, snapshot.tag.paint);
      } else if (now) {
        recolor(tag, snapshot.tag.paint, wait);
        crossfade(tag.querySelector("[data-flow-tag-word]"), snapshot.tag.word, wait);
      }
    }
    // The sentence says what is happening now: as the frame begins the old one fades out, then the new one in, so
    // two sentences never share the line.
    crossfade(caption, snapshot.caption, wait, { apart: true });
    return plan.end;
  }

  return {
    capture, enter, reduced,
    clear: runner.clear,
    pause: runner.pause,
    resume: runner.resume,
  };
}
