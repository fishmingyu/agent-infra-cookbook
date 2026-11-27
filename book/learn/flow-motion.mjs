// The motion of a flow figure, on the book's one motion (figure-motion.mjs), as a lesson diagram moves: what moves
// travels, a new thing fades in where it will stand, a thing that leaves fades out where it stood, changed words
// cross-fade through a ghost of the old ones, and within a frame cause comes before effect. A seek settles at once,
// with one short glide; reduced motion shows the settled frame.
//
// `planFlowMotion` says when each change moves, from two states of flow.mjs's `flowState`, without the page;
// `mountFlowMotion` plays a plan on the figure with the Web Animations API, so Pause and a seek stop it anywhere.
import { LANDS, MOTION, motionRunner } from "./figure-motion.mjs";

const TRAVELS = new Set(["travel", "emerge", "carry"]);
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
// The parts that hold a point, the innermost first. A line ends on a part's edge, so an edge counts as inside.
const holders = (boxes, [x, y]) => boxes
  .filter(({ box: [left, top, width, height] }) => x >= left - 1 && x <= left + width + 1 && y >= top - 1 && y <= top + height + 1)
  .sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3]).map(({ id }) => id);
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
// When a line that draws over `travel` reaches a share of its length, along its easing.
const [EX1, EY1, EX2, EY2] = MOTION.travelEase.match(/[\d.]+/g).map(Number);
const reaches = share => {
  const curve = (s, a, b) => 3 * (1 - s) ** 2 * s * a + 3 * (1 - s) * s ** 2 * b + s ** 3;
  let [low, high] = [0, 1];
  for (let step = 0; step < 24; step++) {
    const mid = (low + high) / 2;
    if (curve(mid, EY1, EY2) < share) low = mid; else high = mid;
  }
  return Math.round(MOTION.travel * curve((low + high) / 2, EX1, EX2));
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
    if (kind) things[key] = { kind, look, from: was.at, to: now.at };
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
  // Things that leave one place together set off a little apart, so each is seen.
  const left = [];
  for (const [, item] of moving) {
    const source = holders(boxes, item.from)[0] ?? item.from.join();
    item.depart = lead + left.filter(other => other === source).length * MOTION.stagger;
    item.land = item.depart + Math.round(MOTION.travel * LANDS);
    left.push(source);
  }
  const draws = {};
  const first = moving.length ? Math.min(...moving.map(([, item]) => item.depart)) : lead;
  for (const lane of lit) draws[lane.id] = { draw: true, depart: first, land: first + Math.round(MOTION.travel * LANDS) };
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
      ends.push(item.depart + MOTION.travel, item.land + MOTION.fade);
    } else if (item.kind === "glide") {
      item.moment = 0;
      ends.push(MOTION.grow);
    } else {
      // A thing that leaves where something lands gives way as it arrives; one that appears or changes there is what
      // the arrival does. One that appears on a line that starts to draw appears as the line's tip reaches it.
      const line = item.kind === "appear" && lit.find(lane => laneEnds(lane) && along(laneEnds(lane), at) !== undefined);
      const arrival = line ? draws[line.id].depart + reaches(along(laneEnds(line), at))
        : effect(item.kind === "leave" ? before.things[key].at : at);
      item.moment = arrival === undefined ? 0 : item.kind === "leave" ? Math.max(0, arrival - MOTION.fade) : arrival;
      ends.push(item.moment + MOTION.fade);
    }
  }
  const parts = Object.fromEntries(ids.map(id => [id, play && changed.has(id) ? landsFor(id) ?? 0 : 0]));
  for (const id of changed) ends.push(parts[id] + MOTION.fade);
  const lines = Object.fromEntries(lanes.filter(lane => lane.id).map(lane => [lane.id, draws[lane.id] ?? { moment: 0 }]));
  for (const { depart } of Object.values(draws)) ends.push(depart + MOTION.travel);
  // A metric that counts what arrives changes as it lands.
  const metrics = landed;
  ends.push(metrics + MOTION.fade);
  return { mode, things, parts, lanes: lines, metrics, end: Math.max(0, ...ends) };
}

// What a frame acts on, for a stage that scrolls inside its card to keep in view, as on a phone: `span`, the stage's
// x from its left to its right, and `last`, the same for what the frame finishes with. `plan` is the frame's own
// motion (`play`), `after` the state it ends in, and `widths` each thing's width, so a card is kept whole. What a
// frame acts on is where each thing that travels, comes out, is carried or appears ends up, the end of each line it
// starts to draw, and the part whose gate acts; a frame that does none of that keeps in view what changes its look,
// and else where a thing fades out. Null when nothing changes.
export function flowFocus(plan, after, { boxes, lanes }, widths = {}) {
  const thing = ([key, item]) => {
    const [x] = item.kind === "leave" ? item.from : item.to, half = (widths[key] ?? 0) / 2;
    return { from: x - half, to: x + half, at: item.land ?? item.moment ?? 0 };
  };
  const moves = Object.entries(plan.things);
  const of = (kinds) => moves.filter(([, item]) => kinds.includes(item.kind)).map(thing);
  const gate = boxes.find(({ id }) => id === after.gate);
  const acts = [...of(["travel", "emerge", "carry", "appear", "glide"]),
    ...lanes.filter(lane => lane.id && plan.lanes[lane.id]?.draw && laneEnds(lane))
      .map(lane => ({ from: laneEnds(lane)[1][0], to: laneEnds(lane)[1][0], at: plan.lanes[lane.id].land })),
    ...(gate ? [{ from: gate.box[0], to: gate.box[0] + gate.box[2], at: plan.parts[gate.id] ?? 0 }] : [])];
  const spans = acts.length ? acts : of(["look"]).length ? of(["look"]) : of(["leave"]);
  if (!spans.length) return null;
  const span = (items) => [Math.min(...items.map(item => item.from)), Math.max(...items.map(item => item.to))];
  const end = Math.max(...spans.map(item => item.at));
  return { span: span(spans), last: span(spans.filter(item => item.at === end)) };
}

// Where a scroller that shows `width` from `left`, and scrolls as far as `max`, should stand to keep a frame's focus
// in view, at least `margin` in from either edge; null where it already does. A span that fits is centred; where it
// is wider than the view, what the frame finishes with is.
export function followLeft({ span, last }, { left, width, max, margin = 48 }) {
  const [from, to] = span[1] - span[0] <= width - 2 * margin ? span : last;
  if (from >= left + margin && to <= left + width - margin) return null;
  const next = Math.round(Math.max(0, Math.min(max, (from + to - width) / 2)));
  return Math.abs(next - left) < 1 ? null : next;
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

  // Where each part of a thing stands within it, so a change that moves or swaps words is told from one of colour.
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
  // A thing's new look, fading in from the old one at `delay`: each part of it recoloured, or, where its words move or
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

  function enter(plan, snapshot) {
    if (reduced.matches || plan.mode === "settle") return 0;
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
      const { kind, depart = 0, land = 0, moment } = item;
      if (kind === "travel" || kind === "glide") {
        const glide = kind === "travel" ? { to, duration: MOTION.travel, easing: MOTION.travelEase, delay: depart }
          : { to, duration: MOTION.grow, easing: MOTION.ease, delay: 0 };
        animate(node, [{ transform: was.transform }, { transform: to }], glide.duration,
          { delay: glide.delay, easing: glide.easing });
        if (item.look) restyle(node, was, moment, { glide });
        else if (Math.abs(was.opacity - opacity) > 0.01) animate(node, [{ opacity: was.opacity }, { opacity }], MOTION.fade);
      } else if (kind === "emerge") {
        // It fades in where it starts, travels, and takes its new look as it lands.
        animate(node, [
          { transform: was.transform, opacity: 0, offset: 0, easing: MOTION.fadeEase },
          { transform: between(was.transform, to, 0.05), opacity, offset: 0.14, easing: MOTION.travelEase },
          { transform: to, opacity, offset: 1 },
        ], MOTION.travel, { delay: depart, easing: "linear" });
        if (item.look) restyle(node, was, land, { emerging: true });
      } else if (kind === "carry") {
        // It travels as it was, and fades as it arrives.
        animate(node, [
          { transform: was.transform, opacity: was.opacity, offset: 0, easing: MOTION.travelEase },
          { transform: between(was.transform, to, 0.98), opacity: was.opacity, offset: LANDS, easing: MOTION.fadeEase },
          { transform: to, opacity: 0, offset: 1 },
        ], MOTION.travel, { delay: depart, easing: "linear" });
      } else if (kind === "appear") {
        fadeIn(node, moment, opacity);
      } else if (kind === "leave") {
        // It fades out where it stood, as it looked.
        if (was.className === node.className && was.cssText === node.style.cssText) {
          animate(node, [{ transform: was.transform, opacity: was.opacity }, { transform: was.transform, opacity: 0 }],
            MOTION.fade, { delay: moment });
        } else {
          const ghost = ghostOf(node, was);
          animate(ghost, [{ opacity: was.opacity }, { opacity: 0 }], MOTION.fade, { delay: moment, finish: () => ghost.remove() });
        }
      } else if (kind === "look") restyle(node, was, moment);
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
          animate(node, [{ "--flow-progress": 0 }, { "--flow-progress": 1 }], MOTION.travel,
            { delay: lane.depart, easing: MOTION.travelEase });
        } else fadeIn(node, 0);
      } else if (was && !now) fadeOut(node, 0);
    });
    metrics.forEach((node, index) => crossfade(node, snapshot.metrics[index], plan.metrics));
    if (tag) {
      const now = shown(tag);
      if (snapshot.tag.shown !== now) {
        if (now) fadeIn(tag, 0);
        else fadeOut(tag, 0, snapshot.tag.paint);
      } else if (now) {
        recolor(tag, snapshot.tag.paint, 0);
        crossfade(tag.querySelector("[data-flow-tag-word]"), snapshot.tag.word, 0);
      }
    }
    // The sentence says what is happening now: it cross-fades as the frame begins.
    crossfade(caption, snapshot.caption, 0);
    return plan.end;
  }

  return {
    capture, enter, reduced,
    clear: runner.clear,
    pause: runner.pause,
    resume: runner.resume,
  };
}
