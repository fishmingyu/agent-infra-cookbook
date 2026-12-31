// One motion for every played figure: the lesson diagrams (lesson-diagram-motion.mjs) and the flow figures
// (flow-motion.mjs) plan their changes with these tokens and play them with this runner. The settled frame owns the
// content; these effects carry the reader's eye from what was on screen to it, and stop wherever playback stops, even
// in the middle of a transfer.
//
// The tokens: a thing that appears, leaves or changes its words fades in place; a seek settles what has a place or a
// size with one short glide; a transfer travels. On a time axis the clock is linear and equal units take equal time,
// a share of the figure's own frame. The stylesheets mirror them as `--motion-*` in tokens.css.
export const MOTION = {
  fade: 200,
  fadeEase: "ease-out",
  grow: 480,
  ease: "cubic-bezier(0.16, 1, 0.3, 1)",
  travel: 560,
  travelEase: "cubic-bezier(0.32, 0, 0.22, 1)",
  // A message on its way, which keeps an even pace, at most 1.7 times its mean, so it never darts across the middle.
  flightEase: "cubic-bezier(0.42, 0, 0.58, 1)",
  stagger: 120,
  unit: 0.35,
};
// A thing on its way is seen whole for this share of its flight; then what it carries lands.
export const LANDS = 0.83;
// How long a message takes on its way, by how far it goes in its figure's own pixels: never less than 1.45 times
// `travel`, so even a short hop is followed by the eye, and a long trip more, up to 2.2 times, at about one pace.
export const travelFor = distance =>
  Math.round(Math.min(MOTION.travel * 2.2, Math.max(MOTION.travel * 1.45, 480 + distance * 1.3)));
// The time at which the flight's easing, cubic-bezier(0.42, 0, 0.58, 1), has covered `progress` of the way, found by
// halving, and exact at either end.
function flightAt(progress) {
  if (progress <= 0 || progress >= 1) return progress <= 0 ? 0 : 1;
  const curve = (t, a, b) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  let [low, high] = [0, 1];
  for (let i = 0; i < 30; i++) {
    const mid = (low + high) / 2;
    if (curve(mid, 0, 1) < progress) low = mid;
    else high = mid;
  }
  return curve((low + high) / 2, 0.42, 0.58);
}
// A message's way along `points` in its figure's own units, leaving at `at` milliseconds: it takes `travelFor` the
// way's length, at the flight's even pace along every bend, and is seen whole for LANDS of it, fading in as it leaves
// and out as it lands. Returns a step every 8 of the way, and at least eight, so even a short way fades over steps of
// its own, `{ t, x, y, opacity }`, with when it lands, `lands`, and when it is there, `end`. Its keyframes play
// `linear`, since its steps hold the easing (engineering.mjs, swarm-figures.mjs).
export function flight(points, at = 0) {
  const lengths = points.slice(1).map(([x, y], i) => Math.hypot(x - points[i][0], y - points[i][1]));
  const length = lengths.reduce((sum, n) => sum + n, 0);
  const duration = travelFor(length);
  const marks = Math.max(8, Math.ceil(length / 8));
  const steps = [];
  for (let m = 0; m <= marks; m++) {
    let left = (m / marks) * length, i = 0;
    while (i < lengths.length - 1 && left > lengths[i]) left -= lengths[i++];
    const [[ax, ay], [bx, by]] = [points[i], points[i + 1]];
    const share = lengths[i] ? left / lengths[i] : 0;
    const way = m / marks;
    const shown = way < 1 - LANDS ? way / (1 - LANDS) : way > LANDS ? (1 - way) / (1 - LANDS) : 1;
    steps.push({ t: at + flightAt(way) * duration, x: ax + (bx - ax) * share, y: ay + (by - ay) * share,
      opacity: Math.round(Math.min(1, shown) * 1000) / 1000 });
  }
  const end = at + duration;
  return { steps, duration, lands: end - duration * (1 - LANDS), end };
}
// While it is on its way a message stands over everything it passes, on its own ground and a soft shadow, so its words
// never mix with the words it passes over (flow-motion.mjs, lesson-diagram-motion.mjs).
const RESTING = { zIndex: 6, filter: "drop-shadow(0 0 0 rgb(0 0 0 / 0))" };
const LIFTED = { zIndex: 6, filter: "drop-shadow(0 6px 10px rgb(0 0 0 / 0.16))" };
export const FLYING = [{ ...RESTING, offset: 0 }, { ...LIFTED, offset: 0.12 }, { ...LIFTED, offset: 0.85 },
  { ...RESTING, offset: 1 }];
// What a change of look animates: colors, and for a figure's lines and stores their strokes and fills.
export const PAINT = ["color", "backgroundColor", "borderColor"];

// A chart drawn once on the screen: it waits undrawn (`data-reveal="wait"`) until `share` of it is seen, or it fills
// `share` of the screen, as a figure taller than the screen does before half of it can be on it, then draws (`"draw"`),
// as its stylesheet says, and is watched no more. With reduced motion it is never marked and stands whole, as it does
// before a script runs. Returns a function that stops watching.
export const seenEnough = ({ isIntersecting, intersectionRatio, intersectionRect, rootBounds }, share = 0.5) =>
  isIntersecting
  && (intersectionRatio >= share || intersectionRect.height >= (rootBounds?.height ?? innerHeight) * share);
export function drawOnce(figures, share = 0.5) {
  if (!figures.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const seen = new IntersectionObserver(entries => {
    for (const entry of entries) if (seenEnough(entry, share)) {
      entry.target.dataset.reveal = "draw";
      seen.unobserve(entry.target);
    }
  }, { threshold: Array.from({ length: 21 }, (_, i) => i / 20) });
  for (const figure of figures) {
    figure.dataset.reveal = "wait";
    seen.observe(figure);
  }
  return () => seen.disconnect();
}

// The runner of one figure: every effect it starts, so a seek can clear them, Pause can hold them and the reader's
// reduced-motion setting can drop them. `root` is the element whose effects, and CSS transitions, it pauses.
export function motionRunner(root) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const running = new Set();
  let held = [];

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
    held = [];
    for (const ghost of root.querySelectorAll(".figure-ghost")) ghost.remove();
  }

  const shown = node => node.getClientRects().length > 0 && getComputedStyle(node).visibility === "visible";
  const look = (node, keys = PAINT) => {
    if (!node) return null;
    const style = getComputedStyle(node);
    return Object.fromEntries(keys.map(key => [key, style[key]]));
  };
  const fit = node => ["is-tight", "is-dot"].filter(name => node.classList.contains(name)).join(" ");
  // Words as the reader sees them, read before the next frame is painted.
  const words = node => {
    if (!node || !node.textContent || !shown(node)) return null;
    return { text: node.textContent, html: node.innerHTML, rect: node.getBoundingClientRect(), font: getComputedStyle(node).font,
      fit: fit(node), ...look(node) };
  };

  const fadeIn = (node, delay, to = 1) => animate(node, [{ opacity: 0 }, { opacity: to }], MOTION.fade, { delay });
  // What leaves stays where it was, as it was, while it fades; the settled frame has already let it go.
  const fadeOut = (node, delay, was = {}) => animate(node,
    [{ ...was, opacity: was.opacity ?? 1, visibility: "visible" }, { ...was, opacity: 0, visibility: "visible" }],
    MOTION.fade, { delay });
  // A changed look fades from the old to the new; until `delay` the old one holds.
  const recolor = (node, was, delay, keys = PAINT) => {
    if (!node || !was) return;
    const now = getComputedStyle(node);
    const from = {}, to = {};
    for (const key of keys) if (was[key] !== undefined && was[key] !== now[key]) [from[key], to[key]] = [was[key], now[key]];
    if (Object.keys(from).length) animate(node, [from, to], MOTION.fade, { delay });
  };

  // Words that change are laid over their old words, which fade out where they stood while the new ones fade in.
  // With `apart`, as a status's words, which stand on one spot, the old words fade out over the first half of the
  // time and the new ones fade in over the second, so two words never share the spot; with `out`, the old words fade
  // out then instead, as a status a pill lands over goes as the pill comes to rest on it.
  function crossfade(node, was, delay, { apart = false, out = null } = {}) {
    if (!node) return;
    const now = node.textContent && shown(node) ? node : null;
    if (was && (!now || was.text !== now.textContent || was.color !== getComputedStyle(now).color || was.fit !== fit(now))) {
      const ghost = { node, was, now, delay, apart, out: out === null ? delay : Math.min(out, delay) };
      if (waiting) waiting.push(ghost);
      else layOver([ghost]);
    } else if (!was && now) fadeIn(now, delay);
  }
  // While a frame's changes are entered `together`, the old words wait, and are laid over the new ones at its end.
  let waiting = null;
  function together(work) {
    waiting = [];
    try {
      work();
    } finally {
      const ghosts = waiting;
      waiting = null;
      layOver(ghosts);
    }
  }
  // The old words of each are put in the page, then each is placed where its words stood, and then each fades out
  // over its new words: so the page lays itself out once for them all, however many there are.
  function layOver(ghosts) {
    const made = ghosts.map(({ node, was }) => {
      const ghost = document.createElement(node.tagName === "P" ? "p" : "span");
      ghost.className = `figure-ghost ${was.fit}`.trim();
      ghost.setAttribute("aria-hidden", "true");
      ghost.innerHTML = was.html;
      node.after(ghost);
      return ghost;
    });
    // It stands where the words stood, against the box it is placed in: its positioned ancestor, or the page. A
    // figure scaled to its card draws in its own pixels, which are the page's divided by its zoom.
    const placed = made.map(ghost => {
      const box = ghost.offsetParent && getComputedStyle(ghost.offsetParent).position !== "static" ? ghost.offsetParent : null;
      return { parent: box ? box.getBoundingClientRect() : { left: -scrollX, top: -scrollY },
        edge: box ? [box.clientLeft, box.clientTop] : [0, 0], zoom: ghost.currentCSSZoom || 1 };
    });
    ghosts.forEach(({ was, now, delay, apart, out }, index) => {
      const [ghost, { parent, edge, zoom }] = [made[index], placed[index]];
      Object.assign(ghost.style, {
        left: `${(was.rect.left - parent.left) / zoom - edge[0]}px`, top: `${(was.rect.top - parent.top) / zoom - edge[1]}px`,
        width: `${was.rect.width / zoom}px`, height: `${was.rect.height / zoom}px`, font: was.font, visibility: "visible",
        ...Object.fromEntries(PAINT.map(key => [key, was[key]])),
      });
      const half = apart ? MOTION.fade / 2 : MOTION.fade;
      animate(ghost, [{ opacity: 1 }, { opacity: 0 }], half, { delay: out, finish: () => ghost.remove() });
      if (now && apart) animate(now, [{ opacity: 0 }, { opacity: 1 }], half, { delay: delay + half });
      else if (now) fadeIn(now, delay);
    });
  }

  // Pause holds every effect where it stands, the stylesheet's own transitions too; Play lets them go on.
  function pause() {
    for (const effect of root.getAnimations({ subtree: true })) {
      if (effect.playState !== "running") continue;
      const instant = effect.currentTime;
      effect.pause();
      if (instant !== null) effect.currentTime = instant;
      held.push(effect);
    }
  }
  function resume() {
    for (const effect of held) if (effect.playState === "paused") effect.play();
    held = [];
  }

  return { reduced, running, animate, clear, shown, look, words, fadeIn, fadeOut, recolor, crossfade, together, pause,
    resume };
}

// The progress of an easing written as `cubic-bezier(x1, y1, x2, y2)` at a share `x` of its time.
export function eased(curve, x) {
  const [x1, y1, x2, y2] = curve.match(/[\d.]+/g).map(Number);
  const at = (s, a, b) => 3 * (1 - s) ** 2 * s * a + 3 * (1 - s) * s ** 2 * b + s ** 3;
  let [low, high] = [0, 1];
  for (let step = 0; step < 24; step++) {
    const mid = (low + high) / 2;
    if (at(mid, x1, x2) < x) low = mid; else high = mid;
  }
  return at((low + high) / 2, y1, y2);
}

// How long a view that scrolls inside its card takes to glide to where what travels sets off, and the frame waits
// for it: `travel`, where it must go farther than GLIDE_FROM; a shorter way it goes in step with the pill alone.
export const GLIDE_FROM = 24;
export const glideFor = (from, to) => Math.abs(to - from) > GLIDE_FROM ? MOTION.travel : 0;

// The page goes to `to`, as a figure taller than the screen keeps what a frame changes in the room its held foot
// leaves (timeline.mjs `roomFor`): over `travel` on its easing, as a view that scrolls inside its card glides, its
// clock on `on`, an element of the figure whose effects Pause holds, so it stops with them; at once where `instant`.
// It gives way to the reader: once the page stands anywhere but where the glide put it, it stops there. Returns how
// long the frame waits for it, and a function that stops it.
export function glidePage(to, { on, instant = false }) {
  if (instant || Math.abs(to - scrollY) <= GLIDE_FROM) {
    scrollTo({ top: to, behavior: instant ? "instant" : "smooth" });
    return { wait: 0, stop: () => {} };
  }
  const from = scrollY;
  const clock = on.animate([], { duration: MOTION.travel });
  let frame = 0, at = from;
  const stop = () => { cancelAnimationFrame(frame); clock.cancel(); };
  const step = () => {
    if (Math.abs(scrollY - at) > 2) return stop();
    const share = Math.min(1, (clock.currentTime ?? MOTION.travel) / MOTION.travel);
    scrollTo({ top: from + (to - from) * eased(MOTION.travelEase, share), behavior: "instant" });
    at = scrollY;
    frame = share < 1 ? requestAnimationFrame(step) : 0;
  };
  frame = requestAnimationFrame(step);
  return { wait: MOTION.travel, stop };
}

// A view that goes from stop to stop as a frame's moves follow one another, as on a phone where they do not show at
// once: `stops` are [time, position] in the frame's own time, in order. The view holds on each stop and glides on the
// travel easing to the next, over `travel` or the time between them where that is shorter, so it arrives as the move
// there starts. `get` and `set` read and move the view, a scroller's or the page's; the clock runs on `on`, an
// element of the figure whose effects Pause holds, so it stops with them. It gives way to the reader: once the view
// stands anywhere but where it put it, it stops there. Returns a function that stops it.
export function panStops({ get, set, stops, on }) {
  if (!stops.length) return () => {};
  const total = Math.max(1, stops.at(-1)[0]);
  const clock = on.animate([], { duration: total });
  const from = get();
  const at = (time) => {
    let [since, held] = [0, from];
    for (const [due, to] of stops) {
      if (time >= due) { [since, held] = [due, to]; continue; }
      const begin = Math.max(since, due - MOTION.travel);
      return time <= begin ? held : held + (to - held) * eased(MOTION.travelEase, (time - begin) / (due - begin));
    }
    return held;
  };
  let frame = 0, last = from;
  const stop = () => { cancelAnimationFrame(frame); clock.cancel(); };
  const step = () => {
    if (Math.abs(get() - last) > 2) return stop();
    const time = clock.currentTime ?? total;
    set(at(time));
    last = get();
    frame = time < total ? requestAnimationFrame(step) : 0;
  };
  frame = requestAnimationFrame(step);
  return stop;
}

// A figure that scrolls inside its card goes with what travels, as on a phone: `scroller` comes to `start` as the
// frame begins and holds there, so the source is seen to change and the pill to set off; then it scrolls on to
// `end` in step with the pill, whose share of its way `share()` reads from where the pill stands, and arrives as the
// pill lands. Where `wait` is set, the frame holds its motion that long while the view glides from where it stands
// to `start` on the travel easing; the glide keeps its time on `on`, an element of the figure whose effects Pause
// holds, so it stops with them. Else each step closes part of the gap, so the view never jumps, and it stops where
// the pill stops, as under Pause. `done()` says the pill's motion is over. It returns a function that stops it.
export function panAlong(scroller, { start, end, share, done, wait = 0, on = scroller }) {
  let frame = 0, at = scroller.scrollLeft;
  const from = at;
  const clock = wait ? on.animate([], { duration: wait }) : null;
  const step = () => {
    const over = done();
    const gone = clock ? Math.min(1, (clock.currentTime ?? wait) / wait) : 1;
    if (!over && gone < 1) at = from + (start - from) * eased(MOTION.travelEase, gone);
    else {
      const target = over ? end : start + (end - start) * Math.max(0, Math.min(1, share() ?? 0));
      at = Math.abs(target - at) < 0.5 ? target : at + (target - at) * 0.35;
    }
    scroller.scrollLeft = at;
    frame = over && at === end ? 0 : requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => { cancelAnimationFrame(frame); clock?.cancel(); };
}
