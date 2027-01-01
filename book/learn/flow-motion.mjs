// The motion of a flow figure, on the book's one motion (figure-motion.mjs), as a lesson diagram moves: what moves
// travels, a new thing fades in where it will stand, a thing that leaves fades out where it stood, changed words
// cross-fade through a ghost of the old ones, and within a frame cause comes before effect. A seek settles at once,
// with one short glide; reduced motion shows the settled frame.
//
// `planFlowMotion` says when each change moves, from two states of flow.mjs's `flowState`, without the page;
// `mountFlowMotion` plays a plan on the figure with the Web Animations API, so Pause and a seek stop it anywhere.
import { FLYING, LANDS, MOTION, motionRunner, travelFor } from "./figure-motion.mjs";

export const TRAVELS = new Set(["travel", "emerge", "carry"]);
// A thing that sets off from where it was not shown opens from its middle out (enter).
const SHUT = { clipPath: "inset(-24px 50%)" }, OPEN = { clipPath: "inset(-24px -24px)" };
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
// The parts that hold a point, the innermost first. A line ends on a part's edge, so an edge counts as inside.
const holders = (boxes, [x, y]) => boxes
  .filter(({ box: [left, top, width, height] }) => x >= left - 1 && x <= left + width + 1 && y >= top - 1 && y <= top + height + 1)
  .sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3]).map(({ id }) => id);
// Where the part a thing sets off from at `point` stands, as the stage's y from its top as far down as its name stands,
// [top, bottom], or null where it sets off from none: a part as short as a node, which a sentence names as the one
// that acts (Loop, Tools), not a panel whose rows a thing leaves.
const SOURCE = 72;
export function sourceOf(boxes, point) {
  const part = boxes.find(({ id }) => id === holders(boxes, point)[0]);
  return part && part.box[3] <= 2 * SOURCE ? [part.box[1], part.box[1] + Math.min(part.box[3], SOURCE)] : null;
}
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
const curve = (s, a, b) => 3 * (1 - s) ** 2 * s * a + 3 * (1 - s) * s ** 2 * b + s ** 3;
// Where along the easing's curve, from 0 to 1, the line has drawn `share` of its length.
const reachedAt = share => {
  let [low, high] = [0, 1];
  for (let step = 0; step < 24; step++) {
    const mid = (low + high) / 2;
    if (curve(mid, EY1, EY2) < share) low = mid; else high = mid;
  }
  return (low + high) / 2;
};
export const reaches = (share, duration) => Math.round(duration * curve(reachedAt(share), EX1, EX2));
// The rest of the flight's easing once a line has drawn `share` of its length, as a timing function of its own: the
// curve's tail past that point, split off by de Casteljau and scaled to run from 0 to 1, so a line drawn from there
// on it moves as it would have moved had it drawn from its start (enterPlan).
export function tailEase(share) {
  const s = reachedAt(share), mix = (a, b) => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];
  const [p1, p2, p3] = [[EX1, EY1], [EX2, EY2], [1, 1]];
  const [a, b, c] = [mix([0, 0], p1), mix(p1, p2), mix(p2, p3)];
  const [ab, bc] = [mix(a, b), mix(b, c)], at = mix(ab, bc);
  const scaled = ([x, y]) => [(x - at[0]) / (1 - at[0]), (y - at[1]) / (1 - at[1])];
  const [[x1, y1], [x2, y2]] = [scaled(bc), scaled(c)];
  const clamp = x => Math.max(0, Math.min(1, x));
  return `cubic-bezier(${[clamp(x1), y1, clamp(x2), y2].map(v => Math.round(v * 1e4) / 1e4).join(", ")})`;
}

// When each change from `before` to `after` moves, in ms from the start. `boxes` are the scene's parts, each
// `{ id, box }`; `lanes` its lines, each `{ id, from, to, y | x }` or `{ id, d }`; `mirrors` names, for a detail
// panel, the part of the overview it magnifies, so what appears in the panel appears as what lands in that part
// lands; `stood` where the parts stood before, where a frame moves one (flow.mjs `boxes`), so where a thing sets off
// from is read there; `start` says `after` is a stage's first frame.
// `play` is a frame's own motion, from Play or the next-frame button: a thing that changes place travels, leaving
// once its source part has changed, and what it acts on changes when it lands: the part it lands in, a thing there,
// the metrics. A line a step starts to use draws with what travels it. A thing that only moves up or down inside the
// part it stands in, as a panel's rows making room, is going nowhere: it glides there as what lands in that part
// lands, or at once. `jump` settles a seek, backwards or across frames, at once: a thing that changes place glides
// there, everything else fades, and nothing travels, since the moves between are not the last frame's. `settle`, for
// reduced motion, moves nothing. A row that stays in a part the frame moves glides with it.
export function planFlowMotion(before, after, { boxes, lanes, mirrors = {}, stood = boxes, start = false },
  mode = "play") {
  const none = { mode, things: {}, parts: {}, moves: {}, lanes: {}, metrics: 0, end: 0 };
  if (mode === "settle") return none;
  const play = mode === "play";
  const shifts = (from, to) => from[0] === to[0] && holders(stood, from)[0] !== undefined
    && holders(stood, from)[0] === holders(boxes, to)[0];
  const things = {};
  for (const key of Object.keys(after.things)) {
    const was = before.things[key], now = after.things[key];
    const moved = !same(was.at, now.at), look = thingLook(before, key) !== thingLook(after, key);
    let kind = null;
    if (was.show && now.show)
      kind = moved ? (play && !shifts(was.at, now.at) ? "travel" : "glide") : look ? "look" : null;
    // A thing put out of sight where it starts comes out of there; one that left elsewhere appears where it stands.
    else if (!was.show && now.show) kind = play && moved && before.origins?.includes(key) ? "emerge" : "appear";
    // A thing taken out of sight somewhere else is carried there, unless a stage starts and lets it go.
    else if (was.show && !now.show) kind = play && moved && !start ? "carry" : "leave";
    // A thing a step starts to use lights up: what the step does is there, as on a line it starts to use.
    if (kind) things[key] = { kind, look, from: was.at, to: now.at, lit: now.show && after.active.includes(key)
      && !before.active.includes(key) };
    // A thing carried into a part goes as far as its edge, the innermost part it goes into: the box it stops at.
    if (kind === "carry") {
      const into = holders(boxes, now.at).find(id => !holders(stood, was.at).includes(id));
      if (into !== undefined) things[key].into = boxes.find(({ id }) => id === into).box;
    }
  }
  const ids = boxes.map(({ id }) => id);
  // A part the frame moves or resizes glides there over `grow` as the frame begins, so it makes room before anything
  // comes: a panel grows as a panel under it glides down as far, and what comes into it lands in the room it made.
  const moves = {};
  for (const { id, box } of boxes) {
    const old = stood.find(part => part.id === id)?.box ?? box;
    if (old.join() !== box.join()) moves[id] = { from: old, to: box, moment: 0 };
  }
  const changed = new Set(ids.filter(id => partLook(before, id) !== partLook(after, id)));
  // A line a step starts to use draws from its start to its end, with whatever travels it.
  const lit = play ? lanes.filter(lane => lane.id && lineEnds(lane)
    && after.active.includes(lane.id) && !before.active.includes(lane.id)) : [];
  const moving = Object.entries(things).filter(([, item]) => TRAVELS.has(item.kind));
  const routes = [...moving.map(([, item]) => [item.from, item.to]), ...lit.map(lineEnds)];
  const landsIn = new Set(routes.flatMap(([, to]) => holders(boxes, to)));
  // A source shows its change, then what it sends leaves.
  const lead = routes.some(([from]) => {
    const source = holders(stood, from)[0];
    return source !== undefined && changed.has(source) && !landsIn.has(source);
  }) ? MOTION.fade : 0;
  // Every trip of a frame takes one time, set by its longest (travelFor), so what sets off together lands together and
  // a long trip is never a flash. A thing carried into a part goes only as far as the part's edge, so that is its way.
  const way = item => distance(item.from, item.to) * (item.into ? carryStop(item.from, item.to, [0, 0], item.into) : 1);
  const duration = travelFor(Math.max(0, ...moving.map(([, item]) => way(item)), ...lit.map(laneLength)));
  // Lines a step starts to use draw in the order the step names them, each once what lands in the part it leaves
  // has landed there, so Context loads from Session after the save reaches Session; the first set off together. A
  // thing sets off with the line it rides, from the part the line leaves to the part it reaches, as Sessions' call
  // comes back from Model Client along the reply once the request has reached it; one that rides none sets off once
  // the lines and things that land in the part it leaves, or in the part its panel magnifies, have landed there, as
  // Capabilities' writes leave the process once the script has reached it and Final State's receipts move once the
  // line into July has, and before the lines after them. Each waits only on what comes before it, so
  // nothing waits on itself; things that leave one place together set off a little apart, so each is seen.
  const chain = [...lit].sort((a, b) => after.active.indexOf(a.id) - after.active.indexOf(b.id));
  const inner = point => holders(boxes, point)[0];
  // The part a thing sets off from, where it stood.
  const leaves = point => holders(stood, point)[0];
  const rides = item => chain.find(lane => inner(lineEnds(lane)[0]) === leaves(item.from)
    && inner(lineEnds(lane)[1]) === inner(item.to));
  // A detail panel is fed by what lands in the part it magnifies.
  const feeds = (lane, id) => holders(boxes, lineEnds(lane)[1]).some(at => at === id || at === mirrors[id]);
  const lastFeeding = item => Math.max(-1, ...chain.map((lane, n) => (feeds(lane, leaves(item.from)) ? n : -1)));
  const steps = chain.map((lane, n) => ({ lane, at: n, riders: [] }));
  for (const [, item] of moving) {
    const lane = rides(item), at = lastFeeding(item) + 0.5;
    const step = lane ? steps[chain.indexOf(lane)]
      : steps.find(other => !other.lane && other.at === at && leaves(other.riders[0].from) === leaves(item.from));
    if (step) step.riders.push(item);
    else steps.push({ at, riders: [item] });
  }
  steps.sort((a, b) => a.at - b.at);
  const draws = {}, done = [], left = [];
  for (const { lane, riders } of steps) {
    const source = lane ? inner(lineEnds(lane)[0]) : leaves(riders[0].from);
    const fed = source === undefined ? [] : done.filter(({ to }) => holders(boxes, to)
      .some(at => at === source || at === mirrors[source])).map(({ land }) => land);
    const depart = Math.max(lead, ...fed);
    if (lane) {
      draws[lane.id] = { draw: true, depart, duration, land: depart + Math.round(duration * LANDS) };
      done.push({ to: lineEnds(lane)[1], land: draws[lane.id].land });
    }
    for (const item of riders) {
      const from = leaves(item.from) ?? item.from.join();
      item.depart = depart + left.filter(other => other === from).length * MOTION.stagger;
      item.duration = duration;
      item.land = item.depart + Math.round(item.duration * LANDS);
      left.push(from);
      done.push(item);
    }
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
  const ends = [landed, ...Object.keys(moves).length ? [MOTION.grow] : []];
  for (const [key, item] of Object.entries(things)) {
    const at = after.things[key].at;
    if (TRAVELS.has(item.kind)) {
      // A thing that changes its look on the way shows the new one when it lands.
      item.moment = item.land;
      ends.push(item.depart + item.duration, item.land + MOTION.fade);
    } else if (item.kind === "glide") {
      // A row that makes room in its part moves as what lands there lands, and one in a part the frame moves with
      // it; a seek's glide starts at once.
      item.moment = holders(boxes, at)[0] in moves ? 0 : effect(at) ?? 0;
      ends.push(item.moment + MOTION.grow);
    } else {
      // A thing that leaves where something lands gives way as it arrives; one that appears or changes there is what
      // the arrival does. One that appears on a line that starts to draw appears as the line's tip reaches it.
      const line = item.kind === "appear" && lit.find(lane => laneEnds(lane) && along(laneEnds(lane), at) !== undefined);
      const arrival = line ? draws[line.id].depart + reaches(along(laneEnds(line), at), draws[line.id].duration)
        : effect(item.kind === "leave" ? before.things[key].at : at);
      item.moment = arrival === undefined ? 0 : item.kind === "leave" ? Math.max(0, arrival - MOTION.fade) : arrival;
      // One the frame names in `first` changes before anything sets off, and one it names in `last` once everything
      // has landed, so neither is cut by what passes over it, as Agent Teams' "idle" goes once the message that wakes
      // its teammate has come.
      if (play && after.first?.includes(key)) item.moment = 0;
      if (play && after.last?.includes(key)) item.moment = landed;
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
  return { mode, things, parts, moves, lanes: lines, metrics, end: Math.max(0, ...ends) };
}

// A plan held back `wait` ms, as while a view that scrolls inside its card glides to where what travels sets off
// (figure-motion.mjs `panAlong`): every change moves that much later, and the frame's sentence with them.
export function deferPlan(plan, wait) {
  if (!wait) return plan;
  const each = (group, move) => Object.fromEntries(Object.entries(group)
    .map(([key, value]) => [key, move(key, value)]));
  const timed = item => each(item, (key, value) => ["depart", "land", "moment"].includes(key) ? value + wait : value);
  return { ...plan, wait, things: each(plan.things, (_, item) => timed(item)),
    parts: each(plan.parts, (_, at) => at + wait), moves: each(plan.moves ?? {}, (_, item) => timed(item)),
    lanes: each(plan.lanes, (_, item) => timed(item)),
    metrics: plan.metrics + wait, end: plan.end + wait };
}

// A frame whose motion first plays where the page does not show it, as the request and reply a phone's film draws high
// over the panel its row lands in while the page stands on that panel, plays that part within `within` ms: every time
// up to `until` closes up in proportion, and each after it comes as much sooner, so what the reader watches for lands
// soon after the page arrives, in the order the frame plays it (flow.mjs followRows).
export const UNSEEN = 400;
export function hastenPlan(plan, until, within = UNSEEN) {
  if (until <= within) return plan;
  return retime(plan, t => (t <= until ? t * within / until : t - until + within));
}
// A plan with each of its times moved by `at`, a flight's or a line's duration with its ends.
function retime(plan, at) {
  const timed = item => {
    const next = { ...item };
    for (const key of ["depart", "land", "moment"]) if (key in item) next[key] = at(item[key]);
    if ("depart" in item && "duration" in item) next.duration = at(item.depart + item.duration) - next.depart;
    return next;
  };
  const each = (group, move) => Object.fromEntries(Object.entries(group ?? {})
    .map(([key, value]) => [key, move(value)]));
  return { ...plan, things: each(plan.things, timed), parts: each(plan.parts, at), moves: each(plan.moves, timed),
    lanes: each(plan.lanes, timed), metrics: at(plan.metrics), end: at(plan.end) };
}
// A frame whose first line comes into the room partway along, as a phone's line from a panel above the header down to
// the panel the page stands on, draws it from there (flow.mjs followRows): the line starts at `share` of its length
// on the rest of its easing (tailEase), and every time after it sets off comes as much sooner as its tip took to get
// that far, so what the reader watches draws as it would have, without the wait for the part the page does not show.
export function enterPlan(plan, { lane: id, share }) {
  const line = plan.lanes[id], duration = line.duration ?? MOTION.travel, cut = reaches(share, duration);
  if (cut <= 0) return plan;
  const next = retime(plan, t => (t <= line.depart ? t : Math.max(line.depart, t - cut)));
  next.lanes[id] = { ...next.lanes[id], depart: line.depart, duration: duration - cut, start: share };
  return next;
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

// What a frame changes, as the stage's y from its top to its bottom, for a figure taller than the screen to keep in the
// room its held foot leaves (timeline.mjs `roomFor`), as Tool Search's new Context rows: each thing that moves,
// appears, leaves or changes its look, where it stood and where it stands (`heights` gives each thing's height, `at`
// being its middle); each part whose look changes, its gate's included; each line a step starts to use; and the parts
// the frame names (`about`): `span`, from its top to its bottom; `end`, where the things it changes stand after it,
// with the parts it names, its effect, or null; `marks`, where those of them it marks stand (a class, as a new row's,
// or lit or named), or null; `adds`, where those it marks stand with those it brings into view unmarked, as a
// worker's pill for its turn, and the parts it names, as Final State's july/ over the files Tools moves in it, or
// null; and `brings`, each thing it brings, its top and bottom: one it shows that was not shown or stood elsewhere,
// that takes a look (an `is-` class) or the step's light it did not have, or that it names, and not one that only
// changes face or loses its light, as a gauge does once its request is sent, or null; and `shown`, each thing it
// changes that shows once it has, those it brings among them, or null. Where the frame says which things its sentence
// is about (`lead`), `lead` is their top and bottom, and `rows` each thing the stage shows then. Null where nothing
// changes. A thing put out
// of sight where it starts counts from there as it comes out (planFlowMotion's `emerge`) where `mode` is `play`, so
// where it sets off is kept with where it lands.
const looksOf = (is) => is.split(/\s+/).filter((look) => look.startsWith("is-"));
export function flowRows(before, after, { boxes, lanes }, heights = {}, mode = "play") {
  const ys = [], ends = [], marks = [], adds = [], brings = [], shown = [];
  const thing = ([, y], height = 0, into = ys) => into.push(y - height / 2, y + height / 2);
  const marked = (key) => after.things[key].is || after.active.includes(key) || (after.about ?? []).includes(key);
  const brought = (key, was, now) => !was.show || !same(was.at, now.at)
    || looksOf(now.is).some((look) => !looksOf(was.is).includes(look))
    || (after.active.includes(key) && !before.active.includes(key)) || (after.about ?? []).includes(key);
  for (const key of Object.keys(after.things)) {
    const was = before.things[key], now = after.things[key];
    if (was.show === now.show && same(was.at, now.at) && thingLook(before, key) === thingLook(after, key)) continue;
    const emerges = mode === "play" && !was.show && now.show && !same(was.at, now.at) && before.origins?.includes(key);
    if (was.show || emerges) thing(was.at, heights[key]);
    if (now.show) [ys, ends, ...(marked(key) ? [marks, adds] : was.show ? [] : [adds])]
      .forEach(into => thing(now.at, heights[key], into));
    if (now.show) {
      const half = (heights[key] ?? 0) / 2, box = [now.at[1] - half, now.at[1] + half];
      shown.push(box);
      if (brought(key, was, now)) brings.push(box);
    }
  }
  for (const { id, box: [, y, , height] } of boxes) {
    const named = (after.about ?? []).includes(id);
    if (partLook(before, id) !== partLook(after, id) || named) ys.push(y, y + height);
    if (named) [ends, adds].forEach(into => into.push(y, y + height));
  }
  for (const lane of lanes) {
    const line = lane.id && after.active.includes(lane.id) && !before.active.includes(lane.id) && lineEnds(lane);
    if (line) ys.push(...line.map(([, y]) => y));
  }
  const extent = list => [Math.min(...list), Math.max(...list)];
  const some = list => (list.length ? extent(list) : null);
  const boxOf = (key) => [-1, 1].map((side) => after.things[key].at[1] + side * (heights[key] ?? 0) / 2);
  const lead = some((after.lead ?? []).flatMap(boxOf));
  return ys.length ? { span: extent(ys), end: some(ends), marks: some(marks), adds: some(adds),
    brings: brings.length ? brings : null, shown: shown.length ? shown : null,
    ...lead && { lead, rows: Object.keys(after.things).filter((key) => after.things[key].show).map(boxOf) } } : null;
}

// Where the page goes for a frame of a figure taller than the screen whose things travel, come out of sight or are
// carried away, as a result carried from the gate up into Loop on a phone while Context's rows wait far below, so each
// is seen to set off and to land, and then what the frame changes (flow.mjs followRows). `from` is where the page
// stands; each box is `{ top, bottom }` on the screen: `cause` and `landing` where the things set off and land, `land`
// when the last lands and `arrive` when the last has wholly arrived, in the frame's own time; `targets` what the frame
// ends on, the best first (what it changes, its effect, what it marks with what it brings into view, what it marks),
// and `effect` when the last of the frame's changes lands. `room(boxes, at)` says where the page goes from `at` to show
// `boxes` in the room its held foot leaves, or null where they show there (timeline.mjs roomFor), and `rows(at)` where
// it goes from `at` for what the frame changes. Returns `{ start, stops, end }`, where the page ends: `start` null
// where it goes straight there, since there the trip shows whole, or a page showing the trip and one of the targets
// whole is found; else where it stands as they set off: where the whole trip shows, so the page stands still while they
// go, else where it is if that shows where they set off, or as near where they land as shows where they set off; then
// the page goes with them, at `stops` ([time, place], in the frame's time), to where they land as they land, and once
// they have arrived on to the end, arriving as the frame's last change lands, or a `travel` after they arrive where
// that has come before.
const EDGE = 12;
export function pagePath({ from, cause, landing, targets, land, arrive = land, effect }, { room, rows }) {
  // A box shows whole where its top and its bottom do, since one taller than the room counts as shown once its top
  // stands at the room's top; it is seen up to the room's own edges, not only inside the margin `room` keeps in from
  // them (rowsFocus's 12px), as Compaction's rows that slide up together stand in view at the end.
  const sees = (boxes, at) => boxes.every(({ top, bottom }) => [top + EDGE, bottom - EDGE]
    .every(edge => room([{ top: edge, bottom: edge }], at) === null));
  const trip = [...cause, ...landing];
  const to = rows(from);
  if (!trip.length || sees(trip, to)) return { start: null, stops: [], end: to };
  for (const target of targets.filter(boxes => boxes.length)) {
    const all = room([...trip, ...target], from) ?? from;
    if (sees(trip, all) && sees(target, all)) return { start: null, stops: [], end: all };
  }
  const whole = room(trip, from) ?? from, near = room(landing, from) ?? from;
  const start = sees(trip, whole) ? whole : sees(cause, from) ? from : room(cause, near) ?? near;
  const lands = room(landing, start) ?? start, end = rows(lands);
  return { start, stops: [[land, lands], [Math.max(effect, arrive + MOTION.travel), end]], end };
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

// How far apart on the screen, in each direction, a word may stand from the same word in what takes its place and be
// the word kept (mountFlowMotion's keptBy); and what a copy of a word that glides there takes from its letters' style.
const NEAR = 8;
const LETTERS = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "fontStretch", "fontVariant",
  "fontFeatureSettings", "fontVariationSettings", "fontKerning", "letterSpacing", "wordSpacing", "textTransform",
  "textDecoration", "color"];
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
export const eased = (curve, x) => {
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
// The share of its time over which a thing that emerges opens from its middle out (mountFlowMotion's `SHUT` and
// `OPEN`), as it moves the first 5% of its way, on `fadeEase` (CSS's ease-out), its clip ending 24px past its edges.
const OPENS = 0.14, OPENING = "cubic-bezier(0, 0, 0.58, 1)";
// How far along its way, from where it was (0) to where the frame puts it (1), a thing that travels stands at the share
// `t` of its time, as each kind's keyframes move it (mountFlowMotion's enter); a carried thing ends at `stop`.
export const wayShare = (kind, t, stop = 1) => {
  const flight = x => eased(MOTION.flightEase, Math.max(0, Math.min(1, x)));
  if (kind === "emerge") return t < OPENS ? 0.05 * t / OPENS : 0.05 + 0.95 * flight((t - OPENS) / (1 - OPENS));
  if (kind === "carry") return t < LANDS ? 0.98 * stop * flight(t / LANDS)
    : stop * (0.98 + 0.02 * (t - LANDS) / (1 - LANDS));
  if (kind === "glide") return eased(MOTION.ease, Math.max(0, Math.min(1, t)));
  return flight(t);
};
// The moments, as shares of its time, at which a thing on its way from `from` to `to`, two boxes, first meets `box`
// and last leaves it, or null where it never meets it or still meets it where it ends and stays. One that meets it
// where it sets off meets it from 0; one carried into a part fades as it ends, so one still over the box there, as
// Subagents' task over the name "task" by the edge it fades at, leaves it at 1; a thing that emerges is as wide as it
// has opened.
export function passOver(kind, from, to, box, stop = 1) {
  let first = null, last = null;
  const at = t => {
    const share = wayShare(kind, t, stop);
    const [dx, dy] = [(to.left - from.left) * share, (to.top - from.top) * share];
    const half = (from.right - from.left) / 2;
    const shut = kind === "emerge" ? Math.max(0, half - (half + 24) * eased(OPENING, Math.min(1, t / OPENS))) : 0;
    return { left: from.left + dx + shut, top: from.top + dy, right: from.right + dx - shut, bottom: from.bottom + dy };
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
  return first === null || (last === 1 && kind !== "carry") ? null : [first, Math.min(1, last + 0.01)];
}

// How a name that things on their way pass over fades, from `passes`, each [reach, left]: when a thing reaches it and
// when it has left it, in the frame's time. For each it fades out over `fade` until the thing reaches it, at once from
// the frame's start where that comes sooner, and back over `fade` once it has left; passes too close for it to come
// back between them run into one, so the name stays out until the last has left. Returns `{ delay, duration, frames }`,
// the frames as [share of the duration, shown], or null where nothing passes it.
export function nameOut(passes, fade = MOTION.fade) {
  if (!passes.length) return null;
  const spans = [];
  for (const [reach, left] of [...passes].sort((a, b) => a[0] - b[0])) {
    const last = spans.at(-1);
    if (last && reach - fade <= last[1] + fade) last[1] = Math.max(last[1], left);
    else spans.push([reach, left]);
  }
  const delay = Math.max(0, spans[0][0] - fade), duration = spans.at(-1)[1] + fade - delay;
  const at = (time) => Math.max(0, Math.min(1, (time - delay) / duration));
  return { delay, duration, frames: [[0, true], ...spans.flatMap(([reach, left]) => [[at(reach - fade), true],
    [at(reach), false], [at(left), false], [at(left + fade), true]])] };
}

// When a thing that leaves gives way to what takes its place, the things that appear keeping some of its words just
// where they stand (mountFlowMotion), from its own `moment`, the `moments` they appear at and whether it holds words
// they do not keep (`changed`). It stays as it was, under them, until the last has faded in (`hold`), and only then
// fades out, so the words they keep stand still and the place is never empty. Its other words go on their own first,
// so two words never share a spot (`out`, [delay, duration]): just before the first appears where it was to go by
// then, and else, so as not to go before the cause it gives way to, over the first half of that one's fade, the
// replacements fading in over the second (`half`).
export function giveWay(moment, moments, changed) {
  const first = Math.min(...moments), last = Math.max(...moments);
  const half = changed && moment > first - MOTION.fade;
  return { hold: Math.max(moment, last + MOTION.fade), half,
    out: half ? [first, MOTION.fade / 2] : [first - MOTION.fade, MOTION.fade] };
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
  // The lines that tie a panel a frame moves to the part of the overview it magnifies (flow.mjs `ties`).
  const ties = [...stage.querySelectorAll("[data-ties]")];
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
  // The sentence, with the tag its step carries after its last word (flow.mjs `sentenceMarkup`).
  const caption = root.querySelector("[data-flow-caption]");
  const metrics = [...root.querySelectorAll("[data-metric] b")];

  // Where each part of a thing stands within it, so a change that moves or swaps words is told from one of color.
  const shape = (node, box) => {
    if (!node.getClientRects().length) return "";
    const rect = node.getBoundingClientRect();
    return [rect.left - box.left, rect.top - box.top, rect.width, rect.height].map(Math.round).join();
  };
  const inside = node => [node, ...node.querySelectorAll("*")];

  // What the reader sees now, read before the next frame is painted, so each change starts from where the eye is,
  // even when a seek interrupts a change still under way. Given the frame's plan, the look of each part of a thing is
  // read only for a thing whose look the plan changes, the one thing `restyle` reads it for.
  function capture(plan = null) {
    const state = new Map();
    for (const [key, node] of things) {
      const style = getComputedStyle(node);
      const box = node.getBoundingClientRect();
      const looks = !plan || plan.things[key]?.look;
      state.set(key, {
        className: node.className, cssText: node.style.cssText, transform: style.transform, opacity: Number(style.opacity),
        box,
        paint: looks ? inside(node).map(each => look(each, [...THING_PAINT, "visibility"])) : [],
        shape: looks ? inside(node).map(each => shape(each, box)) : [],
      });
    }
    return {
      things: state,
      owned: owned.map(({ node }) => ({ shown: shown(node), paint: look(node, STAGE_PAINT) })),
      packets: packets.map(shown),
      ties: ties.map(node => node.getAttribute("d")),
      caption: words(caption),
      metrics: metrics.map(words),
    };
  }

  // A copy of a thing as it looked, laid over it, or, `under`, under it, for a change of look that moves or swaps its
  // words.
  function ghostOf(node, was, { under = false } = {}) {
    const ghost = node.cloneNode(true);
    ghost.removeAttribute("data-thing");
    ghost.className = `${was.className} figure-ghost`;
    ghost.style.cssText = was.cssText;
    Object.assign(ghost.style, { transform: was.transform, opacity: String(was.opacity) },
      under ? { zIndex: "auto" } : {});
    if (under) node.before(ghost);
    else node.after(ghost);
    return ghost;
  }
  // A row whose panel trades its place with another (flow.mjs `shares`) goes or comes with its panel, as the frame
  // begins: what leaves fades over the first half of `fade` and what comes over the second, as the panels do
  // (tools-walkthrough.css). Held until its own look changes, it would stand in the other's panel until then, and the
  // panel that came would wait without its rows, as the Session that Agent Teams' checker kept would until the
  // message comes. Returns whether the thing is such a row.
  function trades(node, was, opacity) {
    const gone = node.classList.contains("is-gone"), half = MOTION.fade / 2;
    if (gone === was.className.split(" ").includes("is-gone")) return false;
    if (was.opacity !== opacity) {
      animate(node, [{ opacity: was.opacity }, { opacity }], half, { delay: gone ? 0 : half });
    }
    return true;
  }
  // A thing's new look, coming in from the old one at `delay`: each part of it recolored, or, where its words move or
  // change, a ghost of the old thing under the new one, which keeps at full ink every word the new look keeps, those
  // a few pixels away gliding there, while its other words fade out over the first half of a `fade`; the new look
  // fades in over the second half, and the ghost goes once it is in, so a word kept never dims and two words never
  // share a spot. A part whose words go as another's come, as a result's dash giving way to its sum, fades so too.
  // The thing's own opacity is its caller's: it fades in, travels or dims. Returns the ghost, if any, and when the
  // change ends.
  function restyle(node, was, delay, { glide, emerging = false } = {}) {
    const box = node.getBoundingClientRect();
    const nodes = inside(node);
    const opacity = Number(getComputedStyle(node).opacity);
    const half = MOTION.fade / 2;
    if (!emerging && nodes.some((each, index) => shape(each, box) !== was.shape[index])) {
      const ghost = ghostOf(node, was, { under: true });
      const words = wordsAt(ghost);
      // A ghost that goes with its thing stays where that one ends: the runner lets each effect go as it finishes, so
      // the place it ends at is its own, and it never stands back where it set off while it fades.
      if (glide) {
        ghost.style.transform = glide.to;
        animate(ghost, [{ transform: was.transform }, { transform: glide.to }], glide.duration,
          { delay: glide.delay, easing: glide.easing });
      }
      setApart(ghost, apart(words, keptBy(words, wordsAt(node))), [delay, half]);
      animate(node, [{ opacity: 0 }, { opacity }], half, { delay: delay + half });
      animate(ghost, [{ opacity: was.opacity }, { opacity: 0 }], MOTION.fade,
        { delay: delay + MOTION.fade, finish: () => ghost.remove() });
      return { ghost, end: delay + 2 * MOTION.fade };
    }
    if (!emerging && !trades(node, was, opacity) && Math.abs(was.opacity - opacity) > 0.01) {
      animate(node, [{ opacity: was.opacity }, { opacity }], MOTION.fade, { delay });
    }
    const looks = nodes.map((each, index) => [each, was.paint[index], getComputedStyle(each)]);
    const turns = looks.filter(([, old, now], index) => index > 0 && old.visibility !== now.visibility);
    const swaps = turns.some(([, , now]) => now.visibility === "visible")
      && turns.some(([, , now]) => now.visibility !== "visible");
    looks.forEach(([each, old, now], index) => {
      const keys = ownKeys(each, THING_PAINT).filter(key => index > 0 || key !== "opacity");
      if (!turns.some(([turned]) => turned === each)) recolor(each, old, delay, keys);
      else if (now.visibility === "visible") {
        if (swaps) animate(each, [{ opacity: 0 }, { opacity: Number(now.opacity) }], half, { delay: delay + half });
        else fadeIn(each, delay, Number(now.opacity));
      } else if (swaps) {
        animate(each, [{ ...old, opacity: old.opacity ?? 1, visibility: "visible" },
          { ...old, opacity: 0, visibility: "visible" }], half, { delay });
      } else fadeOut(each, delay, old);
    });
    return { ghost: null, end: delay + MOTION.fade };
  }

  // A thing on its way stands over every other, on its own ground where it has none, from when it sets off until it
  // lands (FLYING), so it passes over rows and names and never mixes its words with theirs. The ground lies under what
  // it shows: a box that draws nothing and only holds one other gives it to that one, so no empty ground travels round
  // the thing.
  const clear = node => getComputedStyle(node).backgroundColor === "rgba(0, 0, 0, 0)";
  const holder = node => node.children.length === 1 && clear(node) && !parseFloat(getComputedStyle(node).borderTopWidth)
    && ![...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.data.trim());
  function fly(node, depart, duration) {
    animate(node, FLYING, duration, { delay: depart, easing: "linear" });
    let face = node.firstElementChild;
    while (face && holder(face)) face = face.firstElementChild;
    if (face && clear(face)) {
      const ground = { backgroundColor: getComputedStyle(node).getPropertyValue("--surface").trim() || "white" };
      animate(face, [ground, ground], duration, { delay: depart, easing: "linear" });
    }
  }

  // The words of a thing as the reader sees them, each run of letters between spaces where it stands, so a line that
  // keeps its words but one keeps them. A word whose letters stand in two texts side by side, as "unchanged):" where
  // the mark ends before "):", is one word, made of `pieces`, each a text and the letters of it the word holds.
  const wordsAt = node => {
    const words = [];
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (getComputedStyle(text.parentElement).visibility !== "visible") continue;
      for (const { 0: letters, index } of text.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(text, index);
        range.setEnd(text, index + letters.length);
        const box = range.getBoundingClientRect();
        if (!box.width) continue;
        const piece = { text, index, length: letters.length };
        const last = words.at(-1), end = last?.pieces.at(-1);
        if (end && index === 0 && end.index + end.length === end.text.data.length
          && Math.abs(box.top - last.box.top) < 1 && Math.abs(box.left - last.box.right) < 1) {
          last.text += letters;
          last.pieces.push(piece);
          last.box = { left: last.box.left, top: last.box.top, right: box.right };
        } else words.push({ text: letters, box: { left: box.left, top: box.top, right: box.right }, pieces: [piece] });
      }
    }
    return words;
  };
  const over = (a, b) => Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5;
  // Two boxes on the screen that share more than a sliver: a pixel each way, so things that touch at an edge do not.
  const covers = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
    && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  // The words of `words` that `others` keep, each paired with the one that keeps it: the same letters where they
  // stood, or within NEAR pixels of it on the screen, as the lines of a row drawn a few pixels lower than the row it
  // replaces (Commands' calls) or the words after a count that grew (Agent Teams' earlier messages); the nearest, each
  // of `others` keeping one word at most.
  const keptBy = (words, others) => {
    const pairs = [], taken = new Set();
    for (const word of words) {
      let best = null, gap = Infinity;
      for (const each of others) {
        const [dx, dy] = [Math.abs(each.box.left - word.box.left), Math.abs(each.box.top - word.box.top)];
        if (each.text !== word.text || taken.has(each) || dx > NEAR || dy > NEAR || dx + dy >= gap) continue;
        [best, gap] = [each, dx + dy];
      }
      if (best) {
        taken.add(best);
        pairs.push([word, best]);
      }
    }
    return pairs;
  };
  // A thing's old words against the words of what takes their place (keptBy's pairs): those it does not keep
  // (`changed`), and those it keeps a few pixels away, each with how far, [x, y] on the screen (`moved`).
  const apart = (words, pairs) => {
    const kept = new Set(pairs.map(([word]) => word));
    return { changed: words.filter(word => !kept.has(word)),
      moved: pairs.filter(([word, each]) => !over(word.box, each.box))
        .map(([word, each]) => ({ word, by: [each.box.left - word.box.left, each.box.top - word.box.top] })) };
  };
  // What takes the place of each thing that leaves: the things that appear keeping some of its words where they stand
  // or a few pixels away (keptBy), whenever they appear; when it gives way to them is giveWay's. `leaving` holds
  // `{ key, node, moment }`, `node` the ghost that fades out for it, and `appearing` `{ key, node, moment }`; gives
  // each leaving key giveWay's times with the words its replacements do not keep (`changed`) and those they keep a
  // few pixels away (`moved`, apart), and the replacement it goes under (`under`, the first in the stage), and names
  // each appearing key that fades in over the second half of its fade (`half`). A thing that leaves keeping none of
  // its words in what appears over it while it fades, as Agent Teams' "running" where "completed" takes its spot,
  // fades apart from it so two words never share the spot: out over the first half of that one's fade, from when it
  // begins (`swaps`, by key), the new one in over the second. A thing that leaves whose words all come back, in their
  // order and as one piece, in a thing that appears farther off than NEAR is the same row in a new place: it glides
  // there (`glides`, by key: what it becomes, `other`, and how far, `by`, [x, y] on the screen), and that one shows as
  // it arrives.
  function placesOf(leaving, appearing) {
    const all = appearing.map(item => ({ ...item, words: wordsAt(item.node) }));
    const holds = new Map(), half = new Set(), swaps = new Map(), glides = new Map(), taken = new Set();
    for (const { key, node } of leaving) {
      const words = wordsAt(node);
      for (const other of all) {
        const by = !taken.has(other) && shiftOf(words, other.words);
        if (!by) continue;
        glides.set(key, { other, by });
        taken.add(other);
        break;
      }
    }
    const theirs = all.filter(other => !taken.has(other));
    for (const { key, node, moment } of leaving.filter(each => !glides.has(each.key))) {
      const words = wordsAt(node), pairs = [];
      const by = theirs.filter(other => {
        const keeps = keptBy(words.filter(word => !pairs.some(([kept]) => kept === word)), other.words);
        pairs.push(...keeps);
        return keeps.length > 0;
      });
      if (!by.length) {
        const box = node.getBoundingClientRect();
        const meets = theirs.filter(other => Math.abs(other.moment - moment) < MOTION.fade
          && covers(box, other.node.getBoundingClientRect()));
        if (meets.length) swaps.set(key, Math.min(...meets.map(other => other.moment)));
        meets.forEach(other => half.add(other.key));
        continue;
      }
      const { changed, moved } = apart(words, pairs);
      const times = giveWay(moment, by.map(other => other.moment), changed.length + moved.length > 0);
      if (times.half) by.forEach(other => half.add(other.key));
      const first = other => by.every(({ node: each }) =>
        each === other || other.compareDocumentPosition(each) & Node.DOCUMENT_POSITION_FOLLOWING);
      holds.set(key, { ...times, changed, moved, under: by.map(other => other.node).find(first) });
    }
    return { holds, half, swaps, glides };
  }
  // How far, [x, y] on the screen, `words` stand from `others` that are the same words in the same order, each moved
  // as far as the first, where that is farther than NEAR; else null.
  const shiftOf = (words, others) => {
    if (!words.length || words.length !== others.length
      || words.some((word, n) => word.text !== others[n].text)) return null;
    const by = [others[0].box.left - words[0].box.left, others[0].box.top - words[0].box.top];
    const whole = words.every((word, n) => Math.abs(others[n].box.left - word.box.left - by[0]) < 1
      && Math.abs(others[n].box.top - word.box.top - by[1]) < 1);
    return whole && Math.max(Math.abs(by[0]), Math.abs(by[1])) > NEAR ? by : null;
  };
  // Words of a ghost let go, each `{ word, delay, duration }`: it fades out on its own at `delay` over `duration`, at
  // once where that is 0, and stays out while the ghost stands: each is set in a box that lays out nothing (display:
  // contents), so the line stands as it stood, and its color fades. Only a ghost's words are set so; the thing itself
  // is never changed. Every color is read before any word is set apart.
  function wordsOut(words) {
    const texts = new Map();
    for (const { word, delay, duration } of words) {
      for (const piece of word.pieces) {
        texts.set(piece.text, [...texts.get(piece.text) ?? [], { ...piece, delay, duration }]);
      }
    }
    const colors = new Map([...texts.keys()].map(text => [text, getComputedStyle(text.parentElement).color]));
    for (const [text, pieces] of texts) {
      const parts = [];
      let at = 0;
      for (const { index, length, delay, duration } of pieces.sort((a, b) => a.index - b.index)) {
        if (index > at) parts.push(document.createTextNode(text.data.slice(at, index)));
        const box = document.createElement("span");
        Object.assign(box.style, { display: "contents", color: "transparent" });
        box.textContent = text.data.slice(index, index + length);
        parts.push(box);
        if (duration) animate(box, [{ color: colors.get(text) }, { color: "transparent" }], duration, { delay });
        at = index + length;
      }
      if (at < text.data.length) parts.push(document.createTextNode(text.data.slice(at)));
      text.replaceWith(...parts);
    }
  }
  // A ghost's words set apart for what takes its place, over `out`, [delay, duration]: those the new words do not
  // keep fade out (`changed`), and those they keep a few pixels away glide there (`moved`, apart), so a word kept never
  // fades: each piece of its letters is laid over it as a copy in its own style, and its letters in the ghost are let
  // go at once. Everything is read before anything is written.
  function setApart(ghost, { changed, moved }, [delay, duration]) {
    const zoom = ghost.currentCSSZoom || 1, box = ghost.getBoundingClientRect();
    const [left, top] = [box.left + ghost.clientLeft * zoom, box.top + ghost.clientTop * zoom];
    const copies = moved.flatMap(({ word, by }) => word.pieces.map(({ text, index, length }) => {
      const range = document.createRange();
      range.setStart(text, index);
      range.setEnd(text, index + length);
      const rect = range.getBoundingClientRect(), style = getComputedStyle(text.parentElement);
      let opacity = 1;
      for (let each = text.parentElement; each && each !== ghost; each = each.parentElement) {
        opacity *= Number(getComputedStyle(each).opacity);
      }
      return { letters: text.data.slice(index, index + length), to: `translate(${by[0] / zoom}px, ${by[1] / zoom}px)`,
        look: { ...Object.fromEntries(LETTERS.map(key => [key, style[key]])), opacity: String(opacity),
          left: `${(rect.left - left) / zoom}px`, top: `${(rect.top - top) / zoom}px`,
          lineHeight: `${rect.height / zoom}px` } };
    }));
    wordsOut([...changed.map(word => ({ word, delay, duration })),
      ...moved.map(({ word }) => ({ word, delay: 0, duration: 0 }))]);
    for (const { letters, to, look } of copies) {
      const copy = document.createElement("span");
      copy.textContent = letters;
      Object.assign(copy.style, look,
        { position: "absolute", margin: "0", padding: "0", whiteSpace: "pre", transform: to });
      ghost.append(copy);
      animate(copy, [{ transform: "none" }, { transform: to }], duration, { delay });
    }
  }

  // A line's name that a thing on its way passes over and then leaves, as Hooks' request card leaves "request" just as
  // it stops at Model Client's edge, fades out as the thing reaches it and back once it has passed, so the name is
  // never seen cut at the thing's edge, a few letters at a time. That holds for a name beside its line (a wire's) and
  // one on it (an edge's), shown before the frame or after it, as Memory's "response", which lights as the call it
  // carries sets off, and for a part's name a thing crosses on its way in or out, as the Loop's that Memory's call
  // crosses to wait under it, or a panel's that the rows leaving it cross, as Held by the Loop's, and for a name a part
  // holds under its own, as the tools Tools holds, run_command crossed by Injection's draft.md. The fade is the
  // name's own filter, or for an edge's, in the drawing, its fill's opacity, so it goes over whatever fades the name in
  // or out; things passing one name one after another fade it once (`nameOut`). Read before any motion is set (`ways`).
  const lineNames = [...stage.querySelectorAll(".flow-wire-name, .flow-edge-label")];
  const partNames = [...stage.querySelectorAll(".flow-part > :is(.flow-name, .flow-label, h3, .flow-store-label, "
    + ".flow-held), .flow-part.is-focus > span:first-child")];
  function clearNames(ways, snapshot) {
    // A line's name counts where it is inked before the frame or after it.
    const inked = (node) => {
      const was = snapshot.owned[owned.findIndex(item => item.node === node)];
      const now = Number(getComputedStyle(node).opacity);
      return shown(node) && (now > 0 || (was?.shown && Number(was.paint.opacity) > 0));
    };
    // A name's own words, as tall as their letters, not its box's padding, its line's leading nor its mark's tile, so
    // a thing that only grazes it, as Sessions' call opening on the foot of Model Client's mark, leaves it standing.
    const words = (node) => {
      const texts = [...node.childNodes].filter(child => child.nodeType === Node.TEXT_NODE && child.data.trim());
      const range = document.createRange();
      if (texts.length) {
        range.setStartBefore(texts[0]);
        range.setEndAfter(texts.at(-1));
      } else range.selectNodeContents(node);
      const own = node instanceof SVGElement ? node.getBoundingClientRect() : range.getBoundingClientRect();
      const box = own.width ? own : node.getBoundingClientRect();
      return { left: box.left + 1, top: box.top + 1, right: box.right - 1, bottom: box.bottom - 1 };
    };
    const names = [...lineNames.filter(inked), ...partNames.filter(shown)].map(node => ({ node, box: words(node),
      ink: node instanceof SVGElement ? ["fillOpacity", "1", "0"] : ["filter", "opacity(1)", "opacity(0)"] }));
    for (const { node, box, ink: [key, full, none] } of names) {
      const passes = ways.map(({ kind, from, to, depart, duration, stop }) => {
        const pass = passOver(kind, from, to, box, stop);
        return pass && [depart + pass[0] * duration, depart + pass[1] * duration];
      }).filter(Boolean);
      const out = nameOut(passes);
      if (!out) continue;
      const frames = out.frames.map(([offset, shows]) => ({ [key]: shows ? full : none, offset }));
      animate(node, frames, out.duration, { delay: out.delay, easing: "linear" });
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
    // What leaves fades out where it stood, as it looked: a ghost of it laid there, or the thing itself where its look
    // is the same and nothing takes its place. Each ghost is read with what appears, before anything moves, to find
    // what takes its place (placesOf); one that something takes the place of always fades as a ghost, whose words are
    // set apart.
    const leaving = Object.entries(plan.things).filter(([, item]) => item.kind === "leave").map(([key, item]) => {
      const node = things.get(key), was = snapshot.things.get(key);
      const own = was.className === node.className && was.cssText === node.style.cssText;
      return { key, moment: item.moment, own, node: ghostOf(node, was) };
    });
    const appearing = Object.entries(plan.things).filter(([, item]) => item.kind === "appear")
      .map(([key, item]) => ({ key, node: things.get(key), moment: item.moment }));
    const { holds, half, swaps, glides } = placesOf(leaving, appearing);
    // A row that glides to where it now stands, as a ghost (glides), is on its way too.
    clearNames([...ways, ...[...glides].map(([key, { other, by }]) => {
      const from = snapshot.things.get(key).box;
      return { kind: "glide", from, to: { left: from.left + by[0], top: from.top + by[1], right: from.right + by[0],
        bottom: from.bottom + by[1] }, depart: other.moment, duration: MOTION.grow, stop: 1 };
    })], snapshot);
    // When each thing a gliding row becomes shows: once the row has arrived, gliding from when that one appears.
    const arrives = new Map([...glides.values()].map(({ other }) => [other.key, other.moment + MOTION.grow]));
    // A leaving thing held under its replacement fades out after the frame's other changes have ended, and so does
    // the ghost a change of look holds under the new one.
    let held = 0;
    for (const [key, node] of things) {
      const was = snapshot.things.get(key), item = plan.things[key];
      const style = getComputedStyle(node);
      const to = style.transform, opacity = Number(style.opacity);
      if (!item) {
        // A thing the frame leaves alone settles from wherever an interrupted motion left it.
        if (!trades(node, was, opacity) && (was.transform !== to || Math.abs(was.opacity - opacity) > 0.01)) {
          animate(node, [{ transform: was.transform, opacity: was.opacity }, { transform: to, opacity }], MOTION.grow,
            { easing: MOTION.ease });
        }
        continue;
      }
      const { kind, depart = 0, land = 0, moment, duration = MOTION.travel } = item;
      let ghost = null;
      const restyled = change => {
        ghost = change.ghost;
        held = Math.max(held, change.end);
      };
      if (kind === "travel" || kind === "glide") {
        const glide = kind === "travel" ? { to, duration, easing: MOTION.flightEase, delay: depart }
          : { to, duration: MOTION.grow, easing: MOTION.ease, delay: plan.mode === "play" ? moment : 0 };
        animate(node, [{ transform: was.transform }, { transform: to }], glide.duration,
          { delay: glide.delay, easing: glide.easing });
        if (item.look) restyled(restyle(node, was, moment, { glide }));
        else if (!trades(node, was, opacity) && Math.abs(was.opacity - opacity) > 0.01) {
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
        if (item.look) restyled(restyle(node, was, land, { emerging: true }));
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
        // What takes the place of a thing whose other words fade out as it arrives comes in over the second half; what
        // a row that glides becomes comes in over it as it arrives.
        if (arrives.has(key)) fadeIn(node, arrives.get(key), opacity);
        else if (half.has(key)) {
          animate(node, [{ opacity: 0 }, { opacity }], MOTION.fade / 2, { delay: moment + MOTION.fade / 2 });
        } else fadeIn(node, moment, opacity);
      } else if (kind === "leave" && glides.has(key)) {
        // A row whose words all come back elsewhere (placesOf's glides) stays as it was until what it becomes appears,
        // glides there, under it, and goes once that has faded in over it, so none of its words ever dims.
        const { node: fading, own } = leaving.find(each => each.key === key);
        const { other, by } = glides.get(key), zoom = fading.currentCSSZoom || 1, arrive = arrives.get(other.key);
        const there = `${was.transform === "none" ? "" : was.transform} translate(${by[0] / zoom}px, ${
          by[1] / zoom}px)`;
        other.node.before(fading);
        Object.assign(fading.style, { transform: there, zIndex: "auto" });
        animate(fading, [{ transform: was.transform }, { transform: there }], MOTION.grow,
          { delay: other.moment, easing: MOTION.ease });
        if (own) animate(node, [{ opacity: 0 }, { opacity: 0 }], arrive + 2 * MOTION.fade, { easing: "linear" });
        animate(fading, [{ opacity: was.opacity }, { opacity: 0 }], MOTION.fade,
          { delay: arrive + MOTION.fade, finish: () => fading.remove() });
        held = Math.max(held, arrive + 2 * MOTION.fade);
      } else if (kind === "leave") {
        // It fades out where it stood, as it looked, or, where something takes its place, under that once it has
        // faded in (placesOf): its ghost goes under it, the words it keeps a few pixels away glide to where they now
        // stand and the words it does not keep go first, so a word kept never fades; where what appears over it keeps
        // none of its words, it goes over the first half of that one's fade (swaps). The thing itself, where its look
        // stays the same, gives way at once under the ghost, which fades for it.
        const { node: fading, own } = leaving.find(each => each.key === key);
        const place = holds.get(key), swap = swaps.get(key);
        const delay = place ? place.hold : swap ?? moment, fade = swap === undefined ? MOTION.fade : MOTION.fade / 2;
        if (place) {
          setApart(fading, place, place.out);
          place.under.before(fading);
          fading.style.zIndex = "auto";
          if (own) animate(node, [{ opacity: 0 }, { opacity: 0 }], delay + MOTION.fade, { easing: "linear" });
        }
        held = Math.max(held, delay + fade);
        if (own && !place) {
          fading.remove();
          animate(node, [{ transform: was.transform, opacity: was.opacity }, { transform: was.transform, opacity: 0 }],
            fade, { delay });
        } else {
          animate(fading, [{ opacity: was.opacity }, { opacity: 0 }], fade, { delay, finish: () => fading.remove() });
        }
      } else if (kind === "look") restyled(restyle(node, was, moment));
      // On its way it stands on its own ground, set after its change of look so that look's colors, held until it
      // lands, never take the ground from under it; so does the ghost of its old look that goes with it.
      if (TRAVELS.has(kind)) {
        fly(node, depart, duration);
        if (ghost) fly(ghost, depart, duration);
      }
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
        if (lane?.draw && lane.start) {
          // A line drawn from where it comes into the room (enterPlan) stays undrawn until it sets off, then starts
          // at the share the page does not show, so the part it skips never shows drawn as the page glides.
          const duration = lane.duration ?? MOTION.travel, off = lane.depart / (lane.depart + duration);
          animate(node, [{ "--flow-progress": 0 }, { "--flow-progress": 0, offset: off },
            { "--flow-progress": lane.start, offset: off, easing: tailEase(lane.start) }, { "--flow-progress": 1 }],
          lane.depart + duration, { easing: "linear" });
        } else if (lane?.draw) {
          animate(node, [{ "--flow-progress": 0 }, { "--flow-progress": 1 }], lane.duration ?? MOTION.travel,
            { delay: lane.depart, easing: MOTION.flightEase });
        } else fadeIn(node, wait);
      } else if (was && !now) fadeOut(node, wait);
    });
    metrics.forEach((node, index) => crossfade(node, snapshot.metrics[index], plan.metrics));
    // A part the frame moves glides from where it stood, with its rows' rules and the lines that tie it to the
    // overview, as a row that makes room glides.
    const moves = plan.moves ?? {};
    const box = ([x, y, width, height]) =>
      ({ left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    for (const [id, { from, to, moment }] of Object.entries(moves)) {
      for (const node of stage.querySelectorAll(`[data-part="${id}"], [data-rules-for="${id}"]`))
        animate(node, [box(from), box(to)], MOTION.grow, { delay: moment, easing: MOTION.ease });
    }
    ties.forEach((node, index) => {
      const was = snapshot.ties[index], now = node.getAttribute("d");
      if (was !== now) animate(node, [{ d: `path("${was}")` }, { d: `path("${now}")` }], MOTION.grow,
        { delay: moves[node.dataset.ties]?.moment ?? 0, easing: MOTION.ease });
    });
    // The sentence says what is happening now: as the frame begins the old one fades out, then the new one in, so
    // two sentences never share the line; a step's tag goes and comes with its sentence.
    crossfade(caption, snapshot.caption, wait, { apart: true });
    return Math.max(plan.end, held);
  }

  return {
    capture, enter, reduced,
    animate: runner.animate,
    clear: runner.clear,
    pause: runner.pause,
    resume: runner.resume,
  };
}
