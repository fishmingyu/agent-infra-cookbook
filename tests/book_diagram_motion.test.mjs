// Every played figure moves the same way, with one set of tokens (figure-motion.mjs). A lesson diagram
// (lesson-diagram-motion.mjs) has one linear clock tied to the figure's frameMs, bars that grow with it, a transfer that
// leaves after its source changes and lands before its target changes, and a seek that settles at once; the stylesheet
// keeps the cursor under the bars and a bar's words inside the bar. A flow figure (flow-motion.mjs) moves the same way:
// a thing that changes place travels, what it acts on changes as it lands, a seek sends nothing traveling, and reduced
// motion settles.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { LANDS, MOTION as SHARED } from "../book/learn/figure-motion.mjs";
import { flowMarkup, flowMotionPlan, flowStages, flowState, flowTimeline, hasFlow } from "../book/learn/flow.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { carryStop, passOver, wayShare } from "../book/learn/flow-motion.mjs";
import {
  flight, MOTION, motionPlan, planTransfer, rehearsals, restsAt, routeAround, spotAt, wayBetween,
} from "../book/learn/lesson-diagram-motion.mjs";
import { holdFor, lessonDiagramMarkup, lessonDiagramState, sentencePlan } from "../book/learn/lesson-diagrams.mjs";
import { timelineFrame } from "../book/learn/timeline.mjs";

const read = name => readFileSync(new URL(`../book/learn/${name}`, import.meta.url), "utf8");
const css = "\n" + read("lesson-diagrams.css");
const rule = selector => {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, selector);
  return css.slice(at, css.indexOf("}", at));
};
// Every frame of every diagram, each with the state before it.
const steps = Object.entries(lessonDiagrams).flatMap(([id, diagram]) => {
  const count = diagram.stages.flatMap(stage => stage.frames).length;
  return Array.from({ length: count - 1 }, (_, index) => ({
    id, diagram, before: lessonDiagramState(id, index), after: lessonDiagramState(id, index + 1),
  }));
});

test("cause before effect: a transfer leaves once its source has changed and lands before its target changes", () => {
  let moves = 0;
  for (const { id, diagram, before, after } of steps) {
    const plan = motionPlan(before, after, diagram, "play");
    const clock = plan.clock?.duration ?? 0;
    for (const move of plan.transfers) {
      moves++;
      const where = `${id} ${after.position} ${move.from}→${move.to}`;
      // A transfer happens at the frame's time, after the clock; a source that changes shows it first.
      assert.ok(move.depart >= clock, where);
      if (plan.moments[move.from] !== undefined && after.cells[move.from].tone !== "idle") {
        assert.ok(plan.moments[move.from] + MOTION.fade <= move.depart, where);
      }
      if (plan.moments[move.to] !== undefined) assert.ok(plan.moments[move.to] >= move.land, where);
      assert.ok(move.land > move.depart && move.depart + MOTION.travel <= plan.evidence, where);
    }
    // What the transfers carry has landed before the cells it acts on change.
    const landed = Math.max(...plan.transfers.map(move => move.land));
    for (const key of after.then ?? []) assert.ok(plan.moments[key] >= landed, `${id} ${key}`);
    // The sentence shows once everything has moved.
    if (plan.evidence) assert.ok(plan.end <= plan.evidence, `${id} ${after.position}`);
  }
  assert.ok(moves > 25, moves);
});

// A pill's place, as the motion module takes it: a box around its middle.
const pillAt = ([x, y], { width, height }) => ({ left: x - width / 2, top: y - height / 2, right: x + width / 2,
  bottom: y + height / 2 });
const meet = (a, b, gap = 0) => a.left < b.right + gap && b.left < a.right + gap && a.top < b.bottom + gap
  && b.top < a.bottom + gap;

test("a pill opens over its source and lands at its target's edge, beside words, never over them", () => {
  const size = { width: 60, height: 20 }, bounds = { left: -400, top: -400, right: 800, bottom: 800 };
  // A source cell whose middle holds another cell's words, as a role's chip under another's: the pill opens on the
  // cell, but off those words.
  const cell = { left: 0, top: 0, right: 200, bottom: 60 }, words = { left: 60, top: 20, right: 140, bottom: 40 };
  const opens = spotAt([100, 30], cell, size, [words], bounds);
  assert.ok(!meet(pillAt(opens, size), words, 2), `${opens}`);
  assert.ok(meet(pillAt(opens, size), cell, 6), `${opens}`);
  // Coming from the left to a target whose words start at its left edge, it lands at that edge, before the words, on
  // a way clear of them.
  const target = { left: 300, top: 0, right: 500, bottom: 30 }, name = { left: 304, top: 6, right: 380, bottom: 24 };
  const lands = spotAt([300, 15], target, size, [name], bounds, { from: [100, 15], keep: [name] });
  const pill = pillAt(lands, size);
  assert.ok(!meet(pill, name, 2) && pill.right <= name.left, `${lands}`);
  assert.ok(meet(pill, target, 6), `${lands}`);
});

test("a pill by right angles goes round another's place by the gaps, and lands inside its target's facing edge", () => {
  const size = { width: 60, height: 20 }, bounds = { left: 0, top: 0, right: 600, bottom: 400 };
  // Its own column on the left, the target in the column on the right, and a third place standing between them.
  const places = [{ left: 0, top: 0, right: 180, bottom: 400 }, { left: 420, top: 0, right: 600, bottom: 400 }];
  const wall = { left: 200, top: 0, right: 400, bottom: 300 };
  const target = { left: 440, top: 200, right: 580, bottom: 240 };
  const way = routeAround([90, 40], { box: target, edge: "top", ideal: [510, 200], home: 1 }, size,
    { places, others: [wall], bounds });
  assert.deepEqual(way[0], [90, 40]);
  // Inside the row, 2px in from its top, never on the seam between it and the row over it.
  assert.equal(way.at(-1)[1], 200 + size.height / 2 + 2);
  for (let i = 1; i < way.length; i++) {
    const [[x0, y0], [x1, y1]] = [way[i - 1], way[i]];
    assert.ok(x0 === x1 || y0 === y1, `a slanted leg: ${way[i - 1]} → ${way[i]}`);
    for (let share = 0; share <= 1; share += 0.05) {
      const pill = pillAt([x0 + (x1 - x0) * share, y0 + (y1 - y0) * share], size);
      assert.ok(!meet(pill, { left: 204, top: 4, right: 396, bottom: 296 }), `over the other place: ${way}`);
    }
  }
  // Where it may, it crosses a line of words at its end, and with no way round it, still lands.
  const row = { box: { left: 0, top: 100, right: 180, bottom: 120 }, toll: 60 };
  const through = routeAround([90, 40], { box: { left: 0, top: 200, right: 180, bottom: 240 }, edge: "top",
    ideal: [90, 200], home: 0 }, size, { words: [row], places: [places[0]], bounds: { ...bounds, right: 180 } });
  assert.equal(through.at(-1)[1], 212);
});

test("a pill by right angles lands inside its row: the target, or the row round a target too short to hold it", () => {
  const size = { width: 60, height: 20 }, bounds = { left: 0, top: 0, right: 600, bottom: 400 };
  // A one-line answer 16px tall in a Reply row 36px tall whose top is the seam under the row over it, as Handoffs'
  // answer is: it lands inside the Reply row, not across the seam.
  const reply = { left: 150, top: 207, right: 580, bottom: 223 }, row = { left: 0, top: 200, right: 600, bottom: 236 };
  const into = routeAround([300, 40], { box: reply, row, edge: "top", ideal: [300, reply.top] }, size, { bounds });
  assert.equal(into.at(-1)[1], row.top + size.height / 2 + 2);
  // Where no spot just inside the row stands 6px off the words on screen as it lands, it lands as far inside as one
  // does, 3px at a time out toward the edge: 209, 7px over the words under it.
  const under = { left: 0, top: 226, right: 600, bottom: 234 };
  const edge = routeAround([300, 40], { box: reply, row, edge: "top", ideal: [300, reply.top] }, size,
    { bounds, lands: [under] });
  assert.equal(edge.at(-1)[1], 209);
  // Where the row's top is a hairline (`seams`), it keeps off it before it keeps 6px off the words: just inside the
  // row, 4px over them, not across the line.
  const seam = { left: 0, top: 199.5, right: 600, bottom: 200.5 };
  const off = routeAround([300, 40], { box: reply, row, edge: "top", ideal: [300, reply.top] }, size,
    { bounds, lands: [under], seams: [seam] });
  assert.equal(off.at(-1)[1], row.top + size.height / 2 + 2);
  // It lands in what shows of the scene, where the view glides as the frame begins.
  const view = { left: 400, top: 0, right: 600, bottom: 400 };
  const shown = routeAround([500, 380], { box: row, edge: "bottom", ideal: [300, row.bottom], view }, size, { bounds });
  assert.ok(shown.at(-1)[0] - size.width / 2 >= view.left, JSON.stringify(shown));
  // From below, as Agent Teams' pills come up from the lane, it lands 2px over the row's bottom.
  const up = routeAround([300, 380], { box: row, edge: "bottom", ideal: [300, row.bottom] }, size, { bounds });
  assert.equal(up.at(-1)[1], row.bottom - size.height / 2 - 2);
  // The page reads that row round a short target for a pill that goes by right angles.
  assert.match(read("lesson-diagram-motion.mjs"), new RegExp(String.raw`while \(row\.parentElement !== scene && `
    + String.raw`row\.getBoundingClientRect\(\)\.height < height \+ 4\) row = row\.parentElement;`));
});

test("a hop too short to be followed as travel opens where the pill lands and fades there, wherever it is", () => {
  const size = { width: 60, height: 20 }, bounds = { left: 0, top: 0, right: 600, bottom: 400 };
  const pill = (a, b, start, end) => ({ depart: 0, travel: 812, size, a, b, bounds, lines: [], was: [], changed: [],
    moments: {}, start, end });
  // Two rows that touch, one over the other, as an answer goes from a child's bar into its parent's: the
  // way inside each is shorter than 40px, so the pill stands at its landing from the start, and no keyframe moves it.
  const lower = { left: 0, top: 50, right: 300, bottom: 80, width: 300, height: 30 };
  const upper = { left: 0, top: 20, right: 300, bottom: 50, width: 300, height: 30 };
  const hop = planTransfer(pill(lower, upper, [150, 62], [150, 38]));
  assert.equal(hop.length, 2);
  assert.deepEqual(hop[0], hop[1]);
  const { keyframes } = flight(hop, bounds, 1);
  assert.ok(keyframes.every(frame => frame.transform === "translate(-50%, -50%) translate(0px, 0px)"), keyframes);
  // It still opens from its middle out, holds whole, and fades as it lands. Its clip takes the pill's own corners, so
  // its 1px ring stands whole round them, and once open reaches past it as far as its shadow falls.
  assert.deepEqual(keyframes.map(frame => frame.opacity), [1, 1, 1, 0]);
  assert.equal(keyframes[0].clipPath, "inset(0 50% round var(--radius-sm))");
  assert.equal(keyframes[1].clipPath, "inset(0 -6px -12px round var(--radius-sm))");
  assert.match(css, /\n\.diagram-transfer \{[^}]*border-radius: var\(--radius-sm\);/);
  // A way of 40px or more travels.
  const far = { left: 0, top: 120, right: 300, bottom: 150, width: 300, height: 30 };
  const trip = planTransfer(pill(far, upper, [150, 132], [150, 38]));
  assert.ok(trip[0][1] - trip.at(-1)[1] >= 40, JSON.stringify(trip));
  // Every pill the page drew follows the one rule: a way that moves is 40px long or more.
  for (const scene of recorded.scenes) for (const { points } of scene.pills) {
    const length = points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i][0], y - points[i][1]), 0);
    assert.ok(length === 0 || length >= 40, `${scene.lesson} ${scene.width}: ${JSON.stringify(points)}`);
  }
});

test("where the view glides as a frame begins, a pill opens and lands in what will show of the scene", () => {
  const size = { width: 60, height: 20 }, bounds = { left: -300, top: 0, right: 600, bottom: 400 };
  // A bar whose words the glide pins at the left fade, where they stand over the bar's middle: the pill opens off
  // them, inside the view, never in the part of the bar the view has scrolled past.
  const a = { left: -200, top: 200, right: 300, bottom: 250, width: 500, height: 50 };
  const b = { left: -200, top: 100, right: 300, bottom: 150, width: 500, height: 50 };
  const words = { box: { left: 40, top: 205, right: 140, bottom: 222 }, cell: "a", node: 1, mine: true, target: false,
    home: false };
  const view = { left: 28, top: 0, right: 330, bottom: 400 };
  const way = planTransfer({ depart: 0, travel: 812, size, a, b, bounds, view, lines: [words], was: [words],
    changed: [], moments: {}, start: [50, 215], end: [50, 135] });
  for (const [x] of [way[0], way.at(-1)]) assert.ok(x - size.width / 2 >= view.left, JSON.stringify(way));
  assert.ok(!meet(pillAt(way[0], size), words.box, 6), JSON.stringify(way));
  // A view that stands still shows only part of the scene all the same, as Teams' Board on a phone, cut by the card:
  // the pill opens and lands in that part of a cell wider than it, never past the card's edge (R6UI-1).
  const still = planTransfer({ depart: 0, travel: 812, size, a, b, bounds, view: { ...view, left: 22, right: 200 },
    lines: [], was: [], changed: [], moments: {}, start: [250, 225], end: [250, 125] });
  for (const [x] of [still[0], still.at(-1)]) assert.ok(x - size.width / 2 >= 22 && x + size.width / 2 <= 200,
    JSON.stringify(still));
  // Where the view goes on with the pill, it opens in what shows as it opens (`opens`) and lands in what shows as it
  // lands.
  const opens = { ...view, left: 22, right: 140 }, lands = { ...view, left: 160, right: 300 };
  const along = planTransfer({ depart: 0, travel: 812, size, a, b, bounds, view: lands, opens, lines: [], was: [],
    changed: [], moments: {}, start: [250, 225], end: [250, 125] });
  assert.ok(along[0][0] + size.width / 2 <= opens.right && along.at(-1)[0] - size.width / 2 >= lands.left,
    JSON.stringify(along));
  // The page says where each glide goes, a schedule's (follow) and a scene of places' (followCells), and plans its
  // pills with every box in a block pinned to the view's edge where the glide will leave it.
  const page = read("lesson-diagrams.mjs");
  assert.match(page, /if \(!instant\) glideTo = Math\.max\(0, Math\.min\(scroller\.scrollWidth/);
  assert.match(page, /if \(!instant\) glideTo = target;/);
  assert.match(page, /mountDiagramMotion\(canvas, cellNodes, settleReducedMotion, ahead\)/);
  const player = read("lesson-diagram-motion.mjs");
  assert.match(player, /const a = at\(source, anchor\(from, fromAnchor\)\), b = onto \?\? at\(target, anchor\(to, toAnchor\)\);/);
  // What shows is said whenever the scene scrolls, not only while it glides, each side inside its fade where more of
  // the scene lies past it; for each pill, where the view stands for it as it opens and as it lands (`ports`): the
  // stop a step goes to (stepsOf), the glide with the frame's last pill, or a schedule's glide to the bars it names.
  assert.match(page, /const \[opens, lands\] = ports\?\.\(index\) \?\? \[glideTo \?\? from, glideTo \?\? from\];/);
  assert.match(page, /ports = index => \[stops\[index\], stops\[index\]\];/);
  assert.match(page, /ports = index => index === transfers\.length - 1 \? \[start, end\] : \[start, start\];/);
  assert.match(page, /if \(!shown\(from\)\) ports = index => \[from, after\.names\.includes\(planned\.transfers\[index\]\?\.to\) \? target : from\];/);
  // A cell as wide as the view leads the view only where what shows of it cannot hold a pill: two REACH wide.
  assert.match(page, /if \(shows >= 2 \* REACH\) return null;/);
  // A schedule whose changed bars cannot all show keeps those its pills land on whole in view (R6UI-1, Steering 6).
  assert.match(page, /if \(lands\.some\(\(\[from, to\]\) => from < at \+ 12 \|\| to > at \+ view\.width - 12\)\)\n\s+left = clockFocus\(\{ clock, bars: lands \}, port\);/);
});

test("a pill that brings a bar its status lands on the slot where the status then shows, inside the bar", () => {
  const size = { width: 50, height: 26 }, bounds = { left: 0, top: 0, right: 600, bottom: 400 };
  // A bar 50px tall with its name over its status slot, as a schedule's: the pill comes up from a bar under it.
  const bar = { left: 100, top: 100, right: 300, bottom: 150 };
  const slot = { left: 104, top: 126, right: 160, bottom: 144, width: 56, height: 18 };
  const name = { box: { left: 104, top: 102, right: 160, bottom: 119 }, cell: "bar", node: 1, mine: false,
    target: true, home: false };
  const a = { left: 100, top: 300, right: 300, bottom: 350, width: 200, height: 50 };
  const given = { depart: 0, travel: 812, size, a, b: slot, bounds, lines: [name], was: [name], changed: [],
    moments: {}, start: [200, 325], end: [132, 135], holds: bar };
  const end = planTransfer(given).at(-1), pill = pillAt(end, size);
  // Over the slot, inside the bar, 2px or more off its name: never across its bottom edge, where the clock runs.
  assert.deepEqual(end, [132, 135]);
  assert.ok(pill.top >= bar.top && pill.bottom <= bar.bottom && !meet(pill, name.box, 2), JSON.stringify(pill));
  // Over the slot's middle, though the pill comes from a source whose near edge faces the slot's side, and though a
  // line stands across the straight way there: Remote agents' "No." stood beside "wait_agent" at 1024, off its slot.
  const across = { box: { left: 120, top: 200, right: 280, bottom: 217 }, cell: "other", node: 3, mine: false,
    target: false, home: false };
  const from = { ...given, end: [160, 135], lines: [name, across], was: [name, across] };
  assert.deepEqual(planTransfer(from).at(-1), [132, 135]);
  // Without the bar it keeps 6px off the name, and so stands across the bar's edge.
  const loose = pillAt(planTransfer({ ...given, holds: undefined }).at(-1), size);
  assert.ok(loose.bottom > bar.bottom || loose.top < bar.top || loose.right > bar.right, JSON.stringify(loose));
  // A bar that shows only in part holds the pill where it shows, as near the slot's middle as that part lets it.
  const cut = planTransfer({ ...given, view: { left: 0, top: 0, right: 158, bottom: 400 } }).at(-1);
  assert.ok(pillAt(cut, size).right <= 158 && pillAt(cut, size).left >= bar.left, JSON.stringify(cut));
  // The page lands it there for a schedule's bar whose status shows words.
  const player = read("lesson-diagram-motion.mjs");
  assert.match(player, /const slot = !toAnchor && target\.matches\("\.schedule-bar"\) \? target\.querySelector\("\.diagram-status > span"\) : null;/);
  assert.match(player, /\.\.\.onto && \{ holds: edges\(target\.getBoundingClientRect\(\)\) \}/);
  // The status it lands over fades out as it comes to rest there, not before, so none of it shows cut beside the
  // pill on its way (R6UI-9, Remote agents' Waiting under "No.").
  assert.match(player, /way\.depart \+ Math\.round\(LANDS \* way\.travel\) - MOTION\.fade \/ 2\]\)\.filter\(Boolean\)\);/);
  assert.match(read("figure-motion.mjs"),
    /animate\(ghost, \[\{ opacity: 1 \}, \{ opacity: 0 \}\], half, \{ delay: out, finish: \(\) => ghost\.remove\(\) \}\);/);
});

test("where a pill rests it stands off the scene's hairlines and off every status pill, as off words", () => {
  const size = { width: 60, height: 20 }, bounds = { left: 0, top: 0, right: 600, bottom: 400 };
  // A divider through the middle of the cell: the spot nearest the ideal that stands off it, though farther.
  const cell = { left: 100, top: 100, right: 300, bottom: 160 };
  const seam = { left: 100, top: 129.5, right: 300, bottom: 130.5 };
  const [first] = restsAt([200, 130], cell, size, [[[], 6, [[[seam], 1]]], [[], 6]], bounds);
  assert.equal(first.tier, 0);
  assert.ok(!meet(pillAt(first.spot, size), seam, 1), JSON.stringify(first));
  // A status pill beside where it lands counts as words: it never covers it, as Teams' Pending under a claim, and
  // lands 6px off it where a spot leaves that, as Isolation's under a wall's words (R6UI-9).
  const b = { left: 100, top: 100, right: 300, bottom: 160, width: 200, height: 60 };
  const chip = { box: { left: 180, top: 125, right: 240, bottom: 141 }, cell: "t1", node: 2, mine: false,
    target: true, home: false, chip: true };
  const a = { left: 100, top: 300, right: 300, bottom: 350, width: 200, height: 50 };
  const way = planTransfer({ depart: 0, travel: 812, size, a, b, bounds, lines: [chip], was: [chip], changed: [],
    moments: {}, start: [200, 325], end: [200, 133] });
  assert.ok(!meet(pillAt(way.at(-1), size), chip.box, 6), JSON.stringify(way));
  // The page reads every status pill as a line of its own, and the scene's bordered boxes as hairlines.
  const player = read("lesson-diagram-motion.mjs");
  assert.match(player, /for \(const chip of scene\.querySelectorAll\("\.diagram-status > span:not\(\.figure-ghost\)"\)\)/);
  assert.match(player, /const seams = tokens\.length \? hairlines\(ahead\) : \[\];/);
});

test("a step paints its frame first: each pill sets off shut and its way is planned in the frame after that paint", () => {
  // Planning a frame's ways took 40-70ms of Isolation's click on a phone (R6UI-4): the pill opens only at 14% of its
  // flight, so its way is set then, from what was measured at the click, all reads before any write.
  const player = read("lesson-diagram-motion.mjs");
  assert.match(player, /return animate\(token, \[UNSEEN, UNSEEN\], travelMs\(move\), \{ delay: move\.depart, easing: "linear",/);
  // A callback asked for in the click runs before the frame paints, so the plan waits a frame more.
  assert.match(player, /if \(flights\.length\) planning = requestAnimationFrame\(\(\) => planning = requestAnimationFrame\(\(\) => \{/);
  assert.match(player, /const views = ways\.map\(\(_, index\) => glide\.view\(index, scrolled\)\), pills = \[\];/);
  assert.match(player, /const points = wayOf\(viewed\(pills\.length \? \{ \.\.\.way, pills: \[\.\.\.pills\] \} : way, views\[index\]\)\);/);
  assert.match(player, /fly\(tokens\[index\], flights\[index\], points, way\.bounds, zoom\);\n\s+pills\.push\(\.\.\.restsOf\(points, way\)\);/);
  assert.match(player, /effect\.effect\.setKeyframes\(keyframes\);/);
  // A frame left before then plans nothing.
  assert.match(player, /cancelAnimationFrame\(planning\);/);
  // It opens where it stands and fades where it lands: no keyframe moves it before 14% of its time or after LANDS.
  const { keyframes } = flight([[0, 0], [100, 0], [100, 80]], { left: 0, top: 0 }, 1);
  const still = "translate(-50%, -50%) translate(0px, 0px)", there = "translate(-50%, -50%) translate(100px, 80px)";
  assert.deepEqual(keyframes.filter(frame => frame.offset <= 0.14).map(frame => frame.transform), [still, still]);
  assert.deepEqual(keyframes.filter(frame => frame.offset >= LANDS).map(frame => frame.transform), [there, there]);
});

test("a frame's pills rest off each other: each is planned off where those before it open and land, while they do", () => {
  // Two columns run one command at once, as Isolation's: a 139px pill is wider than the gutter between them, and the
  // second, planned alone, lands over the first (R6 follow-up, Isolation at 1440, Next 5).
  const size = { width: 139, height: 26 }, bounds = { left: 0, top: 0, right: 900, bottom: 700 };
  const from = { left: 260, top: 100, right: 470, bottom: 140 }, to = { left: 262, top: 400, right: 350, bottom: 418 };
  const given = { depart: 200, travel: 812, size, a: from, b: to, bounds, lines: [], was: [], changed: [], moments: {},
    start: [365, 120], end: [306, 400] };
  const alone = planTransfer(given);
  const first = { box: pillAt(alone.at(-1), size), from: 200 + Math.round(LANDS * 812), to: 1012 };
  const after = planTransfer({ ...given, pills: [first] });
  assert.ok(!meet(pillAt(after.at(-1), size), first.box, 2), JSON.stringify(after));
  // A pill that has gone before this one lands, or that rests only while this one is on its way, is not in its way.
  assert.deepEqual(planTransfer({ ...given, pills: [{ ...first, from: 200, to: 300 }] }), alone);
  // The page plans them in order, each off the rests of those before it: where it opens until 14% of its time, and
  // where it lands from LANDS until it has faded.
  const player = read("lesson-diagram-motion.mjs");
  assert.match(player, /const \[moves, lands, gone\] = \[OPENS, LANDS, 1\]\.map\(share => depart \+ Math\.round\(share \* travel\)\);/);
  assert.match(player, /\.\.\.pills\.filter\(pill => pill\.from <= t1 && pill\.to >= t0\)\.map\(\(\{ box \}\) => \(\{ box, cell: null \}\)\),/);
});

test("a pill at rest stands 6px off the words beside it where it can, and picks the side whose way is clear", () => {
  const size = { width: 60, height: 20 }, bounds = { left: -400, top: -400, right: 800, bottom: 800 };
  // A status at a bar's right end, as a child's Delivered: where the bar has no room, the pill opens off one of its
  // sides 6px clear of the status, never touching it.
  const bar = { left: 0, top: 0, right: 80, bottom: 40 }, status = { left: 20, top: 22, right: 76, bottom: 38 };
  const rests = restsAt([40, 20], bar, size, [[[status], 6], [[status], 2]], bounds);
  assert.ok(rests.length > 1 && rests.every(rest => !meet(pillAt(rest.spot, size), status, rest.tier ? 2 : 6)));
  for (const tier of [0, 1]) {
    const sides = rests.filter(rest => rest.tier === tier).map(rest => rest.side);
    assert.equal(new Set(sides).size, sides.length, `one spot to a side: ${sides}`);
  }
  // A bar that has just started is 2px wide and its name runs on past it: there is still a spot above the name.
  const started = { left: 100, top: 100, right: 102, bottom: 150 };
  const name = { left: 104, top: 102, right: 147, bottom: 119 };
  const around = restsAt([100, 125], started, size, [[[name], 6]], bounds);
  const above = ({ spot }) => pillAt(spot, size).bottom <= name.top - 6 && pillAt(spot, size).right > name.left;
  assert.ok(around.some(above), JSON.stringify(around));
  // Of the spots it may open and land at, the pair whose straight way is clear, though it stands farther from the
  // ideal: a line stands across the nearer way.
  const line = { left: 100, top: -20, right: 200, bottom: 40 };
  const way = wayBetween([{ spot: [0, 0], tier: 0, cost: 0 }, { spot: [0, 100], tier: 0, cost: 50 }],
    [{ spot: [300, 0], tier: 0, cost: 0 }, { spot: [300, 100], tier: 0, cost: 0 }], size, [line]);
  assert.deepEqual(way, { points: [[0, 100], [300, 100]], clear: true });
});

test("by right angles a pill sets out from its cheapest spot, leans into the next edge, crosses at a row's end", () => {
  const size = { width: 60, height: 20 }, bounds = { left: 0, top: 0, right: 600, bottom: 400 };
  const own = { left: 200, top: 0, right: 400, bottom: 400 }, next = { left: 400, top: 0, right: 600, bottom: 400 };
  const target = { left: 0, top: 360, right: 600, bottom: 400 };
  // Its own column is full of a line too long to pass; the next column's rows start at 460, so the way down is the
  // edge of its own column and of the next, never deeper into the next than half the pill.
  const line = { box: { left: 210, top: 100, right: 392, bottom: 120 }, toll: 400 };
  const rows = [{ left: 460, top: 90, right: 600, bottom: 130 }];
  const way = routeAround([[[300, 40], 0]], { box: target, edge: "top", ideal: [300, 360], home: -1 }, size,
    { words: [line], places: [own], beside: [next], others: rows, bounds: { ...bounds, left: 200 } });
  for (let i = 1; i < way.length; i++) {
    const [[x0, y0], [x1, y1]] = [way[i - 1], way[i]];
    for (let share = 0; share <= 1; share += 0.05) {
      const at = [x0 + (x1 - x0) * share, y0 + (y1 - y0) * share], pill = pillAt(at, size);
      assert.ok(!meet(pill, line.box), `over the line: ${way}`);
      assert.ok(at[0] <= own.right + size.width / 2, `deep in the next column: ${way}`);
    }
  }
  assert.ok(way.some(([x]) => x > own.right), `${way}`);
  // Of two spots it may set out from, the one whose way is cheaper, though it costs more to set out from.
  const two = routeAround([[[300, 40], 0], [[100, 40], 50]], { box: target, edge: "top", ideal: [100, 360] }, size,
    { words: [{ box: { left: 150, top: 100, right: 450, bottom: 120 }, toll: 400 }], bounds });
  assert.deepEqual(two[0], [100, 40]);
  // With no way round, it crosses a row at its end, against the wall that stands there, hiding as little as it can.
  const row = { box: { left: 210, top: 100, right: 380, bottom: 120 }, toll: 400 };
  const wall = { left: 404, top: 90, right: 600, bottom: 130 };
  const through = routeAround([300, 40], { box: target, edge: "top", ideal: [300, 360], home: -1 }, size,
    { words: [row], places: [own], others: [wall], bounds });
  const hidden = Math.max(...through.slice(1).flatMap((point, i) => {
    const [[x0, y0], [x1, y1]] = [through[i], point];
    return Array.from({ length: 21 }, (_, n) => pillAt([x0 + (x1 - x0) * n / 20, y0 + (y1 - y0) * n / 20], size))
      .filter(pill => meet(pill, row.box))
      .map(pill => Math.min(pill.right, row.box.right) - Math.max(pill.left, row.box.left));
  }));
  assert.ok(hidden <= 380 - (408 - 60) + 1, `hides ${hidden}px of the row: ${through}`);
  // A line costs little to cross only while the pill still meets the spot it opened at, over that line: farther on
  // it goes round it, and lands at the cheapest of its spots.
  const far = { box: { left: 250, top: 120, right: 350, bottom: 140 }, toll: 400, leaves: [[300, 40]] };
  const round = routeAround([300, 40], { at: [[[300, 250], 0], [[300, 300], 20]] }, size, { words: [far], bounds });
  assert.deepEqual(round.at(-1), [300, 250]);
  for (let i = 1; i < round.length; i++) {
    const [[x0, y0], [x1, y1]] = [round[i - 1], round[i]];
    for (let share = 0; share <= 1; share += 0.05) {
      assert.ok(!meet(pillAt([x0 + (x1 - x0) * share, y0 + (y1 - y0) * share], size), far.box), `${round}`);
    }
  }
});

// Every pill of every lesson diagram, at 1440, 1024 and 390 wide, as the page planned and drew it on each Next from
// the first frame to the last: what the page measured as the pill set off (`given`: the boxes it leaves and reaches,
// the lines of words on screen before and after the frame, each with its cell and holder, the other places' rows,
// the scene's hairlines, what shows of a scene that scrolls as the pill opens and lands, the bar whose status slot it
// lands on, and where the frame's pills planned before it rest), the points of its way and its keyframes, which hold
// its rest spots, its timing and its fade.
// Each scene keeps its boxes and its cells' names once; a line of words is four numbers: its box, its cell (-1 for
// none), its holder and its flags (1 the source's, 2 the target's, 4 in the place the pill leaves, 8 a status pill),
// and a hairline the number of its box.
const recorded = JSON.parse(gunzipSync(readFileSync(new URL("./book_diagram_routes.json.gz", import.meta.url))));
const boxOf = (scene, index) => {
  const [left, top, right, bottom] = scene.boxes[index];
  return { left, top, right, bottom };
};
const wordsOf = (scene, flat) => Array.from({ length: flat.length / 4 }, (_, i) => {
  const [box, cell, node, flags] = flat.slice(4 * i, 4 * i + 4);
  return { box: boxOf(scene, box), cell: cell < 0 ? null : scene.cells[cell], node,
    mine: Boolean(flags & 1), target: Boolean(flags & 2), home: Boolean(flags & 4), ...flags & 8 && { chip: true } };
});
const givenOf = (scene, given) => ({ ...given, lines: wordsOf(scene, given.lines), was: wordsOf(scene, given.was),
  ...given.seams && { seams: given.seams.map(index => boxOf(scene, index)) } });

test("every pill takes the way, the rest spots, the timing and the fade the page drew, at 1440, 1024 and 390 wide", () => {
  const sent = Object.keys(lessonDiagrams).filter(id => steps.some(step => step.id === id && step.after.transfers.length));
  assert.deepEqual(recorded.scenes.map(scene => `${scene.lesson} ${scene.width}`),
    sent.flatMap(id => [1440, 1024, 390].map(width => `${id} ${width}`)));
  let pills = 0;
  for (const scene of recorded.scenes) {
    for (const { step, given, zoom, points, keyframes } of scene.pills) {
      const where = `${scene.lesson} at ${scene.width}, Next ${step}`;
      const way = planTransfer(givenOf(scene, given));
      assert.deepEqual(way, points, where);
      assert.deepEqual(flight(way, given.bounds, zoom).keyframes, keyframes, where);
      assert.equal(given.travel, Math.round(MOTION.travel * 1.45 * (given.path === "lane" ? 1.5 : 1)), where);
      pills++;
    }
  }
  assert.equal(pills, 114);
  // The page is read once for all of a frame's pills before any is planned, and the old words of all its cells are
  // laid over the new ones together, so it lays itself out once for each.
  const player = read("lesson-diagram-motion.mjs");
  assert.match(player, /const lines = tokens\.length \? wordLines\(\) : \[\];/);
  assert.match(player, /together\(\(\) => \{\n\s+for \(const key of plan\.changed\) \{/);
});

test("a page with a lesson diagram plans a made-up scene in idle time, by the ways a reader's first Next plans", () => {
  // The straight pill finds no clear way and goes by right angles round the words, the others go by their paths, so
  // the rehearsal runs every part of the planner a frame's pills do; it keeps nothing, and the page measures nothing.
  const pills = rehearsals();
  assert.deepEqual(pills.map(pill => pill.path ?? "straight"), ["straight", "column", "lane"]);
  const [straight, column, lane] = pills.map(planTransfer);
  assert.ok(straight.length > 2, JSON.stringify(straight));
  assert.ok(lane.length > 3, JSON.stringify(lane));
  assert.deepEqual(column.at(-1), [column.at(-1)[0], pills[1].b.top + pills[1].size.height / 2 + 2]);
  const player = read("lesson-diagram-motion.mjs");
  assert.match(player, /if \(!reduced\.matches\) rehearse\(\);/);
  assert.match(player, /const idle = globalThis\.requestIdleCallback \?\? /);
  assert.match(player, /planTransfer\(pills\.shift\(\)\);\n\s+if \(pills\.length\) idle\(next\);/);
});

test("in a figure that grows, a new end's line is drawn from its parent and the end stands as the line reaches it", () => {
  const grown = steps.filter(({ diagram }) => diagram.grows);
  assert.ok(grown.length > 5);
  let drawn = 0;
  for (const { id, diagram, before, after } of grown) {
    const plan = motionPlan(before, after, diagram, "play");
    const born = diagram.links.map(([, to], index) => [index, to])
      .filter(([, to]) => before.cells[to].tone === "idle" && after.cells[to].tone !== "idle");
    assert.deepEqual(plan.lines.map(line => line.index), born.map(([index]) => index), `${id} ${after.position}`);
    for (const line of plan.lines) {
      const to = diagram.links[line.index][1];
      assert.equal(line.duration, MOTION.grow);
      assert.equal(plan.moments[to], line.delay + Math.round(MOTION.grow * LANDS), `${id}: ${to}`);
      assert.ok(plan.end >= line.delay + line.duration);
      // The sentence names the child only once it stands; meanwhile the cue names the parent its line leaves.
      const said = sentencePlan(after, "play", plan.evidence);
      assert.ok(said.at >= plan.moments[to] + MOTION.fade, `${id}: ${to}`);
      assert.equal(said.now, `${diagram.links[line.index][0]} is drawn as parent.`, `${id}: ${to}`);
      drawn++;
    }
    // A seek draws no line: it settles at once.
    assert.deepEqual(motionPlan(before, after, diagram, "jump").lines, []);
  }
  assert.ok(drawn >= 5, `${drawn} lines drawn`);
  // The page draws such a line from its start and puts its arrowhead back once the tip has arrived.
  const player = read("lesson-diagram-motion.mjs");
  assert.match(player, /strokeDashoffset: length \}/);
  assert.match(player, /node\.removeAttribute\("marker-end"\)/);
  // On a phone a scene with no clock scrolls to what the frame shows anew.
  assert.match(read("lesson-diagrams.mjs"),
    /const along = playhead \|\| !follows \? null\n\s+: diagram\.grows \? followChange\(before, current\) : followCells\(current, moving\);/);
  // There the tree is wide enough that a version's name stands beside a Refused pill.
  assert.match(css, /@media \(max-width: 600px\) \{\s*\[data-lesson-diagram="self-edit"\] \.diagram-scene \{ min-width: 860px; \}/);
});

test("the sentence says a frame once its motion is over, under Play and the next-frame button alike", () => {
  let waits = 0;
  for (const { id, diagram, before, after } of steps) {
    const plan = motionPlan(before, after, diagram, "play");
    const said = sentencePlan(after, "play", plan.evidence);
    const where = `${id} ${after.position}`;
    if (plan.evidence) {
      waits++;
      // Until everything has moved, the frame's cue says what is in flight, or the last sentence stays.
      assert.equal(said.now, after.during ?? null, where);
      assert.ok(said.at >= plan.end, where);
      for (const move of plan.transfers) assert.ok(said.at >= move.land + MOTION.fade, where);
    } else assert.deepEqual(said, { now: after.caption, at: 0 }, where);
    // A seek settles at once, its sentence too.
    const jump = motionPlan(before, after, diagram, "jump");
    assert.deepEqual(sentencePlan(after, "jump", jump.evidence), { now: after.caption, at: 0 }, where);
  }
  assert.ok(waits > 30, waits);
  // The figure asks for one plan whichever control reached the frame: Play ("tick") and a step of one frame both play
  // the frame's motion and wait; a step's own timer shows the sentence when Play is not there to.
  const source = read("lesson-diagrams.mjs");
  assert.match(source, /const moving = mode === "tick" \|\| mode === "step" \? "play" : "jump";/);
  assert.match(source, /const said = sentencePlan\(current, moving, motion\.enter\(before, held, diagram, moving, snapshot\)\);/);
  // While the view glides to where a pill sets off, as on a phone, the frame holds its motion: the pill leaves, and
  // its source and target change, no sooner than the view arrives, and the sentence waits for all of it (ML4-02).
  const [before, after] = [lessonDiagramState("teams", 7), lessonDiagramState("teams", 8)];
  const plain = motionPlan(before, after, lessonDiagrams.teams, "play");
  const held = motionPlan(before, { ...after, hold: SHARED.travel }, lessonDiagrams.teams, "play");
  assert.ok(plain.transfers.length && plain.transfers[0].depart < SHARED.travel);
  for (const [index, move] of held.transfers.entries()) {
    assert.equal(move.depart, plain.transfers[index].depart + SHARED.travel);
    assert.ok(Object.values(held.moments).every((moment) => moment >= SHARED.travel));
  }
  assert.ok(sentencePlan(after, "play", held.evidence).at >= held.end);
  assert.match(source, /if \(awaitingEvidence && mode === "step"\) \{\n\s+settleDue = [^\n]+\n\s+settling = setTimeout\(settle, said\.at\);/);
  assert.match(source, /if \(target !== position \|\| awaitingEvidence\) seek\(target, target === position \+ 1 \? "step" : "jump", \{ follows \}\);/);
});

test("Play's first move waits only for what is left of its sentence's time, so it moves at once on a page just opened", () => {
  // A frame stays long enough to read its sentence, never less than the figure's frame.
  assert.equal(holdFor("one two three", 1750), 1750);
  const long = "The archive holds the seed, first fit. The model reads it with its uploads per instance and answers with a diff.";
  assert.equal(holdFor(long, 1750), 350 + 21 * 230);
  // What has already been read comes off it: the sentence a page opens on has stood since the page loaded.
  assert.equal(holdFor(long, 1750, 2000), 350 + 21 * 230 - 2000);
  assert.equal(holdFor(long, 1750, Infinity), 1750);
  const source = read("lesson-diagrams.mjs");
  assert.match(source, /let remaining = null;\n\s+let shownAt = -Infinity;/);
  assert.match(source, /const holdLeft = \(\) => holdFor\(current\.caption, plan\.frameMs, performance\.now\(\) - shownAt\);/);
  assert.match(source, /if \(text === current\.caption\) shownAt = performance\.now\(\);/);
  // Play's first move takes off how long its sentence has stood, with no frame's floor; a frame after that holds a frame.
  assert.match(source, /const startLeft = \(\) => Math\.max\(0, holdFor\(current\.caption, plan\.frameMs\) - \(performance\.now\(\) - shownAt\)\);/);
  assert.match(source, /schedule\(remaining \?\? startLeft\(\)\);/);
  assert.match(source, /seek\(0, "jump"\);\n\s+shownAt = performance\.now\(\);/);
  // So do the flow figures.
  assert.match(read("flow.mjs"), /schedule\(remaining \?\? startLeft\(\)\);/);
  // A step or a seek leaves no time of its own: Play starts again from how long the sentence has stood.
  assert.match(source, /else paintPlay\(\);\n\s+remaining = null;/);
  assert.doesNotMatch(source, /remaining = holdFor\(/);
});

test("a seek, backwards or across frames, settles everything at once and sends no pill", () => {
  for (const [id, diagram] of Object.entries(lessonDiagrams)) {
    const last = diagram.stages.flatMap(stage => stage.frames).length - 1;
    for (const [from, to] of [[last, 0], [0, last], [last, last - 1]]) {
      const plan = motionPlan(lessonDiagramState(id, from), lessonDiagramState(id, to), diagram, "jump");
      assert.deepEqual(plan.transfers, [], id);
      assert.ok(Object.values(plan.moments).every(moment => moment === 0), id);
      assert.equal(plan.evidence, 0, id);
      for (const bar of plan.bars) assert.deepEqual([bar.delay, bar.duration], [0, MOTION.grow], id);
      if (plan.clock) assert.equal(plan.clock.duration, MOTION.grow, id);
    }
  }
});

// The rows each placeholder (`data-empty`) holds the place of, read from a diagram's markup as the player reads them
// from the page: the cells beside it, one list for each placeholder in the order the scene draws them.
const VOID = new Set(["br", "hr", "img", "input", "wbr"]);
function placeholderSlots(markup) {
  const root = { cells: [] }, stack = [root], holders = [];
  for (const [tag, close, name, attrs, self] of markup.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:\s+[^>]*?)?)(\/?)>/g)) {
    if (close) { stack.pop(); continue; }
    const cell = attrs.match(/\sdata-cell="([^"]+)"/)?.[1];
    if (cell) stack.at(-1).cells.push(cell);
    if (/\sdata-empty[\s>=]|\sdata-empty$/.test(attrs)) holders.push(stack.at(-1));
    if (!self && !VOID.has(name.toLowerCase())) stack.push({ tag, cells: [] });
  }
  return holders.map(parent => parent.cells);
}

test("a placeholder has gone before its place's first row shows, and comes back only once the last row has gone", () => {
  const shows = (state, ids) => ids.filter(key => state.cells[key].tone !== "idle");
  let checked = 0;
  const scenes = Object.entries(lessonDiagrams).map(([id, diagram]) => [id, diagram, placeholderSlots(lessonDiagramMarkup(id))])
    .filter(([, , slots]) => slots.length);
  assert.deepEqual(scenes.map(([id]) => id).sort(), ["handoffs", "isolation", "program", "teams"]);
  for (const [id, diagram, slots] of scenes) {
    const last = diagram.stages.flatMap(stage => stage.frames).length - 1;
    // Every Next and every Back, and a seek from one end to the other.
    const moves = [...Array(last).keys()].flatMap(n => [[n, n + 1, "play"], [n + 1, n, "jump"], [n, n + 1, "jump"]]);
    for (const [from, to, mode] of [...moves, [0, last, "jump"], [last, 0, "jump"]]) {
      const before = lessonDiagramState(id, from), after = lessonDiagramState(id, to);
      const plan = motionPlan(before, after, diagram, mode, slots);
      slots.forEach((ids, index) => {
        const [was, now] = [shows(before, ids), shows(after, ids)];
        const holder = plan.placeholders[index], where = `${id} ${mode} ${from}→${to} slot ${index}`;
        if (!was.length === !now.length) return assert.equal(holder, null, where);
        checked++;
        if (now.length) {
          // It fades out, and the first row fades in only once it has gone.
          const first = Math.min(...now.map(key => plan.moments[key]));
          assert.equal(holder.show, false, where);
          assert.ok(holder.delay + MOTION.fade <= first, `${where}: placeholder until ${holder.delay + MOTION.fade}, row at ${first}`);
        } else {
          const gone = Math.max(...was.map(key => plan.moments[key] ?? 0));
          assert.equal(holder.show, true, where);
          assert.ok(holder.delay >= gone + MOTION.fade, where);
        }
      });
      // Whatever waits, a pill still leaves once its source has changed, and its target still changes as it lands.
      for (const move of plan.transfers) {
        if (plan.moments[move.from] !== undefined) assert.ok(move.depart >= plan.moments[move.from], `${id} ${from}→${to}`);
        if (plan.moments[move.to] !== undefined) assert.ok(plan.moments[move.to] >= move.land, `${id} ${from}→${to}`);
      }
    }
  }
  assert.ok(checked > 40, checked);
  // Isolation's first lines arrive with nothing before them, so on Next the frame waits for "Nothing run yet" to go:
  // the line shows once it has gone, its pill leaves after, and the sentence waits for all of it.
  const [, iso, slots] = scenes.find(([id]) => id === "isolation");
  const [before, after] = [lessonDiagramState("isolation", 0), lessonDiagramState("isolation", 1)];
  const plan = motionPlan(before, after, iso, "play", slots);
  const lines = shows(after, slots.flat());
  assert.ok(lines.length >= 2, lines.join());
  for (const key of lines) assert.ok(plan.moments[key] >= MOTION.fade, `${key} at ${plan.moments[key]}`);
  assert.equal(Math.min(...lines.map(key => plan.moments[key])), MOTION.fade);
  assert.ok(plan.transfers.every(move => move.depart >= plan.moments[move.from] + MOTION.fade));
  assert.ok(sentencePlan(after, "play", plan.evidence).at >= plan.end);
  // Without its places the plan is as it was: the wait is the placeholder's alone.
  assert.equal(Math.min(...lines.map(key => motionPlan(before, after, iso, "play").moments[key])), 0);
  // The page reads each placeholder's rows beside it, and fades it when the plan says.
  const player = read("lesson-diagram-motion.mjs");
  assert.match(player, /const slots = empties\.map\(node => \[\.\.\.node\.parentElement\.querySelectorAll\(":scope > \[data-cell\]"\)\]/);
  assert.match(player, /const plan = motionPlan\(before, after, diagram, mode, slots\);/);
  assert.match(player, /const delay = plan\.placeholders\[index\]\?\.delay \?\? 0;/);
});

test("in Agent Teams one pill at most travels a step, by its own column or the lane, and what it causes waits for it", () => {
  const diagram = lessonDiagrams.teams;
  const cells = new Map(diagram.cells.map(cell => [cell.id, cell]));
  // The member a cell stands in, the one it is, or none for a task, whose row spans every column.
  const member = key => cells.get(key).kind === "member" ? key : cells.get(key).member ?? null;
  const teams = steps.filter(step => step.id === "teams");
  for (const { before, after } of teams) {
    const where = after.caption.slice(0, 40);
    // Parallel calls are one pill, and a call that only makes something appear sends none.
    assert.ok(after.transfers.length <= 1, `${where}: ${after.transfers.length} pills`);
    const plan = motionPlan(before, after, diagram, "play");
    const [move] = plan.transfers;
    if (move) {
      // A pill keeps to its own column: down (or up) it, to a task on the Board or a row of the same member; or, by
      // the lane under the mailboxes, to another member's mailbox, the last place in that column, or on through it
      // to the row it makes in that member's Session, the newest there, so it crosses nobody's rows.
      const [from, to] = [member(move.from), member(move.to)];
      if (move.path === "column") assert.ok(from === to || from === null || to === null, `${where}: ${move.from} → ${move.to}`);
      else {
        assert.equal(move.path, "lane", where);
        assert.ok(from && to && from !== to, `${where}: ${move.from} → ${move.to}`);
        if (cells.get(move.to).kind !== "mail") {
          assert.ok(after.then.includes(move.to), `${where}: ${move.to} is not what the pill makes`);
          const rows = diagram.cells.filter(cell => cell.member === to && cell.kind !== "mail");
          const below = rows.slice(rows.findIndex(cell => cell.id === move.to) + 1);
          assert.ok(below.every(cell => after.cells[cell.id].tone === "idle"), `${where}: a row stands under ${move.to}`);
        }
      }
      // Its source changes first; everything else it causes changes as it lands, or a stagger after. Only the mark of
      // the step before, a row's new fill settling, goes as the step starts.
      for (const key of plan.changed) {
        const [was, now] = [before.cells[key], after.cells[key]];
        if (key === move.from || was.tone === "ok" && now.tone === "quiet" && was.status === now.status) continue;
        assert.ok(plan.moments[key] >= move.land, `${where}: ${key} changes at ${plan.moments[key]}, before ${move.land}`);
      }
      assert.ok(plan.moments[move.from] === undefined || plan.moments[move.from] <= move.depart, where);
    } else if (after.cascade.length) {
      // With nothing traveling, the cause shows first and its effects follow it, a stagger apart.
      const order = after.cascade.map(group => Math.max(...group.map(key => plan.moments[key] ?? 0)));
      order.slice(1).forEach((moment, i) => assert.equal(moment - order[i], MOTION.stagger, where));
    }
  }
  assert.ok(teams.some(({ after }) => after.transfers[0]?.path === "lane"));
  // Each member's Session stands over its mailbox, and the lane runs under the mailboxes, between the members and the
  // Board, which a phone draws over the members (book_fit.test.mjs).
  const markup = lessonDiagramMarkup("teams");
  for (const section of markup.split('class="team-member"').slice(1))
    assert.ok(section.indexOf("<h4>Session</h4>") < section.indexOf("<h4>Mailbox</h4>"));
  assert.ok(markup.indexOf("data-lane") > markup.indexOf("team-members") && markup.indexOf("data-lane") < markup.indexOf("team-board"));
  // A member's rows keep their room while unseen, and "Empty" holds the first row's place, so nothing moves.
  assert.match(css, /:is\(\.team-row, \.team-task\)\[aria-hidden="true"\] \{ visibility: hidden; \}/);
  assert.match(markup, /class="team-empty" data-empty>Empty</);
  // On a phone each member is as wide as the view between its faded edges (28px each), so its rows wrap no more than
  // they must and the room they keep is small enough for the members' heads, the sentence and Play to share a screen.
  const phone = css.slice(css.indexOf("@media (max-width: 600px) {\n  /* The Board does not scroll"));
  const scroller = phone.indexOf('.lesson-diagram-scroll { container-type: inline-size; }');
  const wide = phone.indexOf('[data-lesson-diagram="teams"] .diagram-scene { min-width: calc(3 * (100cqw - 56px) + 2 * var(--scene-padding)); }');
  assert.ok(scroller > 0 && wide > scroller && wide < phone.indexOf("\n}\n"), "the members' width is the view's, on a phone");
  assert.ok(css.indexOf('[data-lesson-diagram="teams"] .diagram-scene { min-width: 680px; }') < css.indexOf(phone));
  assert.match(css, /\.lesson-diagram-scroll:not\(:has\(\.diagram-schedule\)\)\[data-more="left right"\] \{\s*mask-image: linear-gradient\(to right, transparent, black 28px, black calc\(100% - 28px\), transparent\);/);
});

test("the cursor stands under the bars, which are opaque, and a bar's words stay inside it", () => {
  assert.doesNotMatch(rule(".diagram-time-cursor"), /z-index/);
  const plan = rule(".schedule-bar::before");
  assert.match(plan, /z-index: -2;/);
  assert.match(plan, /background: var\(--surface\);/);
  assert.match(rule(".schedule-bar"), /grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(rule(".schedule-bar > :is(.diagram-name, .diagram-status)"), /min-width: 0; max-width: 100%;/);
  // A name stays inside its bar whole or not at all: never cut to an ellipsis, left out where it cannot fit.
  assert.match(rule(".schedule-bar .diagram-label"), /overflow: hidden; white-space: nowrap;/);
  assert.match(rule(".schedule-bar .diagram-label.is-unnamed"), /visibility: hidden/);
  // A fill grows from the left by clipping, so its corners and a wait's dashes stay as drawn.
  assert.match(rule(".schedule-elapsed"), /clip-path: inset\(0 calc\(\(1 - var\(--elapsed\)\) \* 100%\) 0 0\);/);
  for (const [id, diagram] of Object.entries(lessonDiagrams).filter(([, diagram]) => diagram.columns !== undefined)) {
    const markup = lessonDiagramMarkup(id);
    const bars = [...markup.matchAll(/class="diagram-datum schedule-bar[^"]*"[\s\S]*?<\/div>/g)];
    assert.equal(bars.length, diagram.cells.length, id);
    for (const [bar] of bars) assert.match(bar, /<span class="diagram-label">/, id);
  }
  // A pill too wide for its bar gives up its dot, then its words, at the same height.
  assert.match(rule(".diagram-status > span.is-tight::before"), /display: none;/);
  assert.match(rule(".diagram-status > span.is-dot"), /font-size: 0;/);
  // One rule for a whole diagram: where one bar cannot hold the widest status it ever takes with its dot, every
  // status starts without it, so the dot never comes and goes with the length of a word.
  const source = read("lesson-diagrams.mjs");
  assert.match(source, /const forms = tight \? \["is-tight"\] : PILL_FORMS;/);
  assert.match(source, new RegExp(String.raw`status\.className = words \? ` +
    String.raw`forms\.find\(narrowed => widthOf\(cell, words, narrowed\) <= space\) \?\? "is-dot" : "";`));
  assert.match(source, /const PILL_FORMS = \["", "is-tight"\];/);
  assert.match(source, new RegExp(String.raw`tight = seen\.some\(\(\{ cell, space \}\) =>\s+` +
    String.raw`\[\.\.\.statuses\.get\(cell\.dataset\.cell\)\]\.some\(words => widthOf\(cell, words\) > space\)\);`));
  // Each status a bar takes is measured in a copy of its pill laid out of the flow beside it, every width in one
  // layout, and the bars are fitted to those widths as the scene is.
  assert.match(source, /copy\.style\.cssText = "position: absolute; visibility: hidden";\n\s+pill\.after\(copy\);/);
  assert.match(source, /widths = pillWidths\(bars, statuses\);[\s\S]*?fitBars\(\);\n\s+reserve\(\);/);
});

test("one set of tokens: both figures move with figure-motion.mjs, and every stylesheet with its --motion-* mirror", () => {
  assert.equal(MOTION, SHARED);
  for (const name of ["lesson-diagram-motion.mjs", "flow-motion.mjs"]) {
    const source = read(name);
    assert.match(source, /from "\.\/figure-motion\.mjs";/, name);
    assert.doesNotMatch(source, /const MOTION = \{|\bmatchMedia\(|\.animate\(/, `${name} keeps no motion of its own`);
  }
  const tokens = read("tokens.css");
  const root = tokens.slice(tokens.indexOf(":root {"), tokens.indexOf(":root[data-theme"));
  assert.ok(root.includes(`--motion-fade: ${MOTION.fade}ms;`));
  assert.ok(root.includes(`--motion-grow: ${MOTION.grow}ms;`));
  assert.ok(root.includes(`--motion-ease: ${MOTION.ease};`));
  assert.ok(root.includes(`--motion-travel: ${MOTION.travel}ms;`));
  assert.ok(root.includes(`--motion-travel-ease: ${MOTION.travelEase};`));
  // What a flow figure's stylesheet still moves itself (a row that opens, a rule between rows) runs on those tokens;
  // where a thing stands and how it is colored, the script moves.
  const flow = read("tools-walkthrough.css");
  const transitions = [...flow.matchAll(/transition(?:-delay)?: ([^;]+);/g)].map(match => match[1]).filter(value => value !== "none");
  assert.ok(transitions.length >= 4);
  for (const value of transitions) {
    assert.doesNotMatch(value, /\d+m?s\b|cubic-bezier/, value);
    assert.doesNotMatch(value, /transform|color|background/, value);
  }
  assert.doesNotMatch(flow, /is-moving|is-seeking|flow-frame-ms/);
  // Without motion, nothing the stylesheets move themselves is left to transition.
  assert.match(css, /prefers-reduced-motion: reduce\) \{\n {2}\.lesson-diagram :is\([^)]*\.program-way\) \{ transition: none; \}/);
  assert.match(flow, new RegExp(String.raw`prefers-reduced-motion: reduce\) \{\n {2}`
    + String.raw`\.flow :is\(\.flow-added, \.flow-added > \.flow-row, \.flow-record-rule\) \{ transition: none; \}`));
});

// Every frame of every flow figure, each with the frame before it.
const flowIds = JSON.parse(read("curriculum.json")).lessons.map(lesson => lesson.id).filter(hasFlow);
const flowSteps = flowIds.flatMap(id => Array.from({ length: flowTimeline(id).end }, (_, from) => ({
  id, from, to: from + 1, plan: flowMotionPlan(id, from, from + 1, "play"),
})));
const flowAt = (id, position) => {
  const { stage, frame } = timelineFrame(flowTimeline(id), position);
  return flowState(id, stage, frame);
};
const TRAVELS = ["travel", "emerge", "carry"];

test("in a flow figure what changes place travels, what appears or leaves fades where it stands, and a frame's motion fits in it", () => {
  assert.equal(flowIds.length, 46);
  let travels = 0;
  for (const { id, from, to, plan } of flowSteps) {
    const [before, after] = [flowAt(id, from), flowAt(id, to)];
    const where = `${id} ${from}→${to}`;
    for (const [key, now] of Object.entries(after.things)) {
      const was = before.things[key], item = plan.things[key];
      const moved = was.at.join() !== now.at.join();
      if (was.show && now.show && moved) {
        travels++;
        assert.equal(item.kind, "travel", `${where} ${key}`);
      }
      if (!was.show && now.show) assert.ok(["appear", "emerge"].includes(item.kind), `${where} ${key}`);
      if (was.show && !now.show) assert.ok(["leave", "carry"].includes(item.kind), `${where} ${key}`);
      // Only a thing put out of sight at a place of its own comes out of there; any other fades in where it stands.
      if (item?.kind === "emerge") assert.ok(before.origins.includes(key), `${where} ${key}`);
      // Every trip of a frame takes one time, set by its longest, and never less than 1.45 times `travel`.
      if (TRAVELS.includes(item?.kind)) {
        assert.ok(item.duration >= MOTION.travel * 1.45 && item.duration <= MOTION.travel * 2.2, `${where} ${key}`);
        assert.equal(item.land, item.depart + Math.round(item.duration * LANDS), `${where} ${key}`);
        assert.ok(item.depart + item.duration <= plan.end, `${where} ${key}`);
      }
    }
    const trips = Object.values(plan.things).filter(item => TRAVELS.includes(item.kind)).map(item => item.duration);
    assert.ok(new Set(trips).size <= 1, `${where} one time for every trip`);
    // The frame's own motion is over before the next frame plays, so Play keeps the figure's pace.
    assert.ok(plan.end <= flowTimeline(id).frameMs, `${where} ends at ${plan.end}`);
  }
  // Enough trips that the rules above are held: panels now land their rows where they stand, so fewer things travel.
  assert.ok(travels > 50, travels);
});

test("cause before effect in a flow figure: the source changes, the thing travels, and what it acts on changes as it lands", () => {
  let effects = 0;
  for (const { id, from, to, plan } of flowSteps) {
    const [before, after] = [flowAt(id, from), flowAt(id, to)];
    const where = `${id} ${from}→${to}`;
    const moving = Object.values(plan.things).filter(item => TRAVELS.includes(item.kind));
    const lands = [...moving.map(item => item.land), ...Object.values(plan.lanes).filter(lane => lane.draw).map(lane => lane.land)];
    for (const item of moving) {
      // A thing that changes its look on the way shows the new one as it lands.
      if (item.look) assert.equal(item.moment, item.land, where);
    }
    // A part changes either at once, or as something lands in it.
    for (const [part, moment] of Object.entries(plan.parts)) {
      if (moment) {
        effects++;
        assert.ok(lands.includes(moment), `${where} ${part}`);
      }
    }
    // A metric that counts what arrives changes as the last of it lands.
    if (lands.length && JSON.stringify(before.metrics) !== JSON.stringify(after.metrics)) {
      effects++;
      assert.equal(plan.metrics, Math.max(...lands), where);
    }
    // A line a step starts to use draws with what travels it, or, where it leaves a part that something else of the
    // step reaches, once that has landed there.
    const drawn = Object.values(plan.lanes).filter(lane => lane.draw);
    for (const lane of drawn) {
      const first = moving.length ? Math.min(...moving.map(item => item.depart)) : Math.min(...drawn.map(each => each.depart));
      assert.ok(lane.depart === first || lands.includes(lane.depart), where);
    }
  }
  assert.ok(effects > 40, effects);
  // Saved Facts: Context loads from Session only once the save has reached Session, and uses it once loaded; a
  // result comes back to the Loop before the Loop saves it (R03).
  const stored = flowMotionPlan("memory", 0, 1);
  assert.equal(stored.lanes.load.depart, stored.lanes.keep.land);
  const saved = flowMotionPlan("memory", 4, 5);
  assert.deepEqual([saved.lanes.keep.depart, saved.lanes.load.depart], [saved.lanes.return.land, saved.lanes.keep.land]);
  const sent = flowMotionPlan("memory", 1, 2);
  assert.equal(sent.lanes.request.depart, sent.lanes.read.land);
  const offsets = id => flowTimeline(id).offsets;
  // The hook acts as the read reaches it, and lets the request go only once it has let go of it.
  const read = flowMotionPlan("hooks", offsets("hooks")[1] + 1, offsets("hooks")[1] + 2);
  assert.equal(read.parts.hooks, read.things.read.land);
  const onward = flowMotionPlan("hooks", 2, 3);
  assert.deepEqual([onward.parts.hooks, onward.things.request.depart], [0, MOTION.fade]);
  // Permissions lights as the read arrives, and the rule's verdict is counted then; the read goes on into the page,
  // which Tools reads.
  const gate = flowMotionPlan("injection", 1, 2);
  assert.deepEqual([gate.parts.permissions, gate.metrics], [gate.things.read.land, gate.things.read.land]);
  const page = flowMotionPlan("injection", 2, 3);
  assert.deepEqual([page.things.read.kind, page.things.read.into], ["carry", [474, 316, 230, 44]]);
  // "Nothing running" gives way as the command arrives, and the draft is marked landed, and counted, as it lands.
  // In the sandbox the command needs no question, so nobody says yes on the way.
  const inside = offsets("injection")[3];
  const starts = flowMotionPlan("injection", inside + 2, inside + 3);
  assert.equal(starts.things.idle.moment + MOTION.fade, starts.things.draft.land);
  assert.equal(starts.things.say, undefined);
  const lands = flowMotionPlan("injection", inside + 4, inside + 5);
  assert.deepEqual([lands.things.written.moment, lands.metrics], [lands.things.written.land, lands.things.written.land]);
  // Durable execution: Tools writes once the call has reached it, and the order appears in the order system's panel,
  // and is counted, as the write lands there.
  const write = flowMotionPlan("durable", 2, 3);
  assert.equal(write.lanes.write.depart, write.lanes.call.land);
  assert.deepEqual([write.things.order.kind, write.things.order.moment, write.metrics],
    ["appear", write.lanes.write.land, write.lanes.write.land]);
  // A thing on a line that starts to draw appears as the line's tip reaches it: the error in the record the Loop keeps,
  // at the end of the line back to the Loop, and a call in the panel that magnifies Context once the line into Context
  // has reached it.
  const error = flowMotionPlan("trajectory", 2, 3);
  assert.equal(error.things.e.kind, "appear");
  assert.equal(error.things.e.moment, error.lanes.result.land);
  const call = flowMotionPlan("workspace", 0, 1);
  assert.equal(call.things.search.moment, call.lanes.adds.land);
  // A stage that starts lets go of what the stage before left, where it stands.
  assert.equal(flowMotionPlan("final-state", 13, 14).things.json.kind, "leave");
  // A line that turns a corner draws as a straight one does. Sessions' save runs down from the Loop and across into
  // Session: the saved rows appear in the Session panel, and its count changes, as the line lands there.
  const savePlan = flowMotionPlan("sessions", 5, 6);
  assert.ok(savePlan.lanes.save.draw);
  for (const key of ["keptCall", "keptResult"]) assert.equal(savePlan.things[key].moment, savePlan.lanes.save.land, key);
  assert.deepEqual([savePlan.metrics, savePlan.parts.detailStore], [savePlan.lanes.save.land, savePlan.lanes.save.land]);
  // Saved Facts: the call and its result appear in Context's panel as Context loads them from Session.
  const batchAt = offsets("memory")[1] - 1;
  const batch = flowMotionPlan("memory", batchAt - 1, batchAt);
  for (const key of ["call", "result"]) assert.equal(batch.things[key].moment, batch.lanes.load.land, key);
});

test("what lands beside a part's name stands 6px clear of it: the revision Bo reads, under his draft", () => {
  // A part's name stands 6px under its top on its mark's 24px tile, and a pill is 26px tall (book_flow_holders): Bo's
  // draft rests under the tile, and the revision the Board hands him under the draft, each 6px or more clear of what
  // is over it and of his outline, on the page as on a phone.
  for (const layout of [undefined, "phone"]) {
    const figure = flowMarkup("coordination", { layout }).replace(/\s+/g, " ");
    const [top, height] = figure.match(/data-part="bo"[^>]*?style="left:\d+px;top:(\d+)px;width:\d+px;height:(\d+)px/)
      .slice(1).map(Number);
    const states = flowStages("coordination").flatMap((stage, s) =>
      [...Array(stage.frames).keys()].map(frame => flowState("coordination", s, frame, { layout })));
    const answered = states.find(state => state.active.includes("bo-result") && state.things.latest.show);
    const [, y] = answered.things.latest.at, [, draft] = answered.things.boDraft.at;
    assert.ok(draft - 13 >= top + 6 + 24 + 6, `${draft - 13 - (top + 30)}px under Bo's name`);
    assert.ok(y - 13 - (draft + 13) >= 6, `${y - 13 - (draft + 13)}px under the draft`);
    assert.ok(top + height - (y + 13) >= 6, `${top + height - (y + 13)}px over Bo's outline`);
  }
});

test("Planning's comparison keeps its name and status still while its detail comes and goes", () => {
  // The name and the status stand at the top of the box and the detail under them, so a refusal fading out is never
  // laid under the name re-centering over it; the box holds a refusal on two lines, as on a phone.
  assert.match(rule(".plan-comparison"), /align-content: start;/);
  assert.match(rule(".plan-comparison .diagram-detail"), /order: 1;/);
  const markup = lessonDiagramMarkup("planning");
  const compare = markup.slice(markup.indexOf('data-cell="compare"'));
  assert.ok(compare.indexOf("diagram-name") < compare.indexOf("diagram-status"));
});

test("a flow figure's thing carried into a part goes as far as the part's edge and fades there", () => {
  // The share of its way at which its box meets the part: none where it touches it already, all where it never does.
  assert.equal(carryStop([678, 150], [905, 150], [222, 63], [790, 40, 230, 148]), 1 / 227);
  assert.equal(carryStop([100, 100], [300, 100], [40, 20], [250, 50, 100, 100]), 0.65);
  assert.equal(carryStop([100, 100], [300, 100], [40, 20], [150, 300, 100, 100]), 1);
  let carries = 0;
  for (const { id, from, to, plan } of flowSteps) {
    for (const [key, item] of Object.entries(plan.things)) {
      if (item.kind !== "carry" || !item.into) continue;
      carries++;
      const [left, top, width, height] = item.into, holds = ([x, y]) => x >= left - 1 && x <= left + width + 1
        && y >= top - 1 && y <= top + height + 1;
      assert.ok(holds(item.to) && !holds(item.from), `${id} ${from}→${to} ${key}`);
    }
  }
  assert.ok(carries >= 10, `${carries} carries`);
  // Hooks' request card stops at Model Client's edge, where the line meets it, never over the part's name.
  const hooks = flowSteps.find(({ id, plan }) => id === "hooks" && plan.things.request?.kind === "carry");
  assert.deepEqual(hooks.plan.things.request.into, [790, 40, 230, 148]);
  assert.match(read("flow-motion.mjs"), /const stop = item\.into \? carryStop\(item\.from, item\.to, /);
  // Hooks' request and read go on from the gate and fade as they reach the part ahead: none stands a step short of it
  // on the line, its arrowhead showing past it (AHEAD, R5UI-2).
  const hookCarries = flowSteps.filter(({ id }) => id === "hooks")
    .flatMap(({ plan }) => Object.values(plan.things).filter(item => item.kind === "carry"));
  assert.ok(hookCarries.length >= 3, `${hookCarries.length} carries`);
  for (const item of hookCarries) assert.equal(item.from[0], 397, `carried from ${item.from}`);
  for (let at = 0; at <= flowTimeline("hooks").end; at++)
    for (const key of ["request", "read"]) {
      const thing = flowAt("hooks", at).things?.[key];
      assert.ok(!thing || thing.at?.[0] !== 678 || thing.show === false, `hooks ${at} ${key} rests at AHEAD`);
    }
  // A carry is timed by its way to the part's edge, where it fades, so its trip keeps the speed of a straight one.
  assert.match(read("flow-motion.mjs"),
    /const way = item => distance\(item\.from, item\.to\) \* \(item\.into \? carryStop\(item\.from, item\.to, \[0, 0\], item\.into\) : 1\);/);
});

test("a line's name a flow figure's thing passes over and then leaves fades while it passes, never seen cut", () => {
  // Each kind moves along its way as its keyframes say: from where it was (0) to where it ends, a carry at its stop.
  for (const kind of ["travel", "emerge", "carry"]) {
    assert.ok(Math.abs(wayShare(kind, 0)) < 1e-9, kind);
    for (let t = 0.05; t <= 1; t += 0.05) assert.ok(wayShare(kind, t) >= wayShare(kind, t - 0.05), kind);
  }
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  assert.ok(near(wayShare("travel", 1), 1) && near(wayShare("travel", 0.5), 0.5));
  assert.ok(near(wayShare("carry", LANDS, 0.5), 0.49) && near(wayShare("carry", 1, 0.5), 0.5));
  // Hooks' request card, 215 wide, goes on from the gate and stops at Model Client's edge, its left edge 5px past
  // "request": the name is under it from soon after it sets off until just before it stops, when the card's edge
  // would show it a few letters at a time ("reque").
  const card = { left: 290, top: 110, right: 505, bottom: 190 }, end = { left: 570, top: 110, right: 785, bottom: 190 };
  const name = { left: 520, top: 126, right: 565, bottom: 140 };
  const [gone, back] = passOver("carry", card, end, name);
  assert.ok(gone > 0.05 && gone < 0.3 && back > 0.6 && back < 1, `${gone} ${back}`);
  // One it never reaches, or still covers as it ends and fades, is left alone.
  assert.equal(passOver("carry", card, end, { ...name, top: 300, bottom: 314 }), null);
  assert.equal(passOver("carry", card, end, { ...name, left: 600, right: 640 }), null);
  // The figure reads every thing's way and every shown name before it sets any motion, and fades a name with a filter,
  // so the name's own fade when its line lights is left as it is.
  const source = read("flow-motion.mjs");
  assert.match(source, /const ways = \[\.\.\.things\]\.filter\(\(\[key\]\) => TRAVELS\.has\(plan\.things\[key\]\?\.kind\)\)/);
  assert.match(source, /clearNames\(ways, snapshot\);/);
  assert.match(source, /\{ filter: "opacity\(0\)", offset: \(back - start\) \/ total \},/);
});

test("a flow figure's thing that emerges opens on its own ground, and a line two things share stays still", () => {
  const source = read("flow-motion.mjs");
  // It opens whole from its middle out where it sets off, as a lesson diagram's pill does, its clip past its edges so
  // its shadow shows; its ground is laid after its change of look, whose colors it holds until it lands.
  assert.match(source, /const SHUT = \{ clipPath: "inset\(-24px 50%\)" \},/);
  assert.match(source, /OPEN = \{ clipPath: "inset\(-24px -24px\)" \};/);
  assert.match(source, /\{ transform: was\.transform, opacity, \.\.\.SHUT, offset: 0, easing: MOTION\.fadeEase \}/);
  const look = source.indexOf('} else if (kind === "look") restyle(node, was, moment);');
  assert.ok(look > 0 && source.indexOf("if (TRAVELS.has(kind)) fly(node, depart, duration);") > look);
  // A thing that leaves where one appears with every word of it in place stays under that one until it has faded in.
  assert.match(source, /\{ delay: kept\(ghost, moment, appearing\), finish: \(\) => ghost\.remove\(\) \}/);
  assert.match(source, /MOTION\.fade, \{ delay: kept\(node, moment, appearing\) \}/);
});

test("a seek in a flow figure, backwards or across frames, sends nothing traveling and settles at once", () => {
  for (const id of flowIds) {
    const last = flowTimeline(id).end;
    const seeks = [[last, 0], [0, last], ...Array.from({ length: last }, (_, at) => [at + 1, at])];
    for (const [from, to] of seeks) {
      const plan = flowMotionPlan(id, from, to, "jump");
      const where = `${id} ${from}→${to}`;
      for (const item of Object.values(plan.things)) {
        assert.ok(!TRAVELS.includes(item.kind), where);
        assert.equal(item.moment, 0, where);
      }
      assert.ok(Object.values(plan.parts).every(moment => moment === 0), where);
      assert.ok(Object.values(plan.lanes).every(lane => !lane.draw), where);
      assert.equal(plan.metrics, 0, where);
      // What changes place glides there in one short settle.
      assert.ok(plan.end <= MOTION.grow, where);
    }
  }
});

test("with reduced motion a flow figure shows each frame settled", () => {
  for (const { id, from, to } of flowSteps) {
    const plan = flowMotionPlan(id, from, to, "settle");
    assert.deepEqual([plan.things, plan.end], [{}, 0], id);
  }
  // The figure asks for the settled plan whenever the reader has asked for reduced motion, and plays nothing.
  assert.match(read("flow.mjs"), /motion\.reduced\.matches \? "settle" : mode/);
  assert.match(read("flow-motion.mjs"), /if \(reduced\.matches \|\| plan\.mode === "settle"\) return 0;/);
});
