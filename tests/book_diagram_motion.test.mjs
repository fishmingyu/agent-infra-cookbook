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
import { eased, LANDS, MOTION as SHARED } from "../book/learn/figure-motion.mjs";
import { ENTRY_SHARE, flowArriving, flowComing, flowMarkup, flowMotionPlan, flowStages, flowState, flowTally,
  flowTimeline, hasFlow, SEEN_SHARE, tallyName, VALUE_SHOWN } from "../book/learn/flow.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { carryStop, enterPlan, flowRows, giveWay, hastenPlan, nameOut, passOver, reaches, tailEase, UNSEEN, wayShare }
  from "../book/learn/flow-motion.mjs";
import {
  crossing, flight, flightPoint, MOTION, motionPlan, planTransfer, rehearsals, restsAt, routeAround, spotAt,
  wayBetween,
} from "../book/learn/lesson-diagram-motion.mjs";
import { holdFor, lessonDiagramMarkup, lessonDiagramState, sentencePlan } from "../book/learn/lesson-diagrams.mjs";
import { readingMs } from "../book/learn/text.mjs";
import { timelineFrame, waitLeft } from "../book/learn/timeline.mjs";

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
      // A transfer happens at the frame's time, after the clock; a source that changes shows it first, unless its
      // change is one of the effects the frame's cascade lists, which follow the pill's landing.
      assert.ok(move.depart >= clock, where);
      const effect = (after.cascade ?? []).flat().includes(move.from);
      if (plan.moments[move.from] !== undefined && effect) assert.ok(plan.moments[move.from] >= move.land, where);
      else if (plan.moments[move.from] !== undefined && after.cells[move.from].tone !== "idle") {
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
  // Fewer since Agent Teams and Handoffs became flow figures.
  assert.ok(moves >= 10, moves);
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
  // A one-line answer 16px tall in a reply's row 36px tall whose top is the seam under the row over it: it lands
  // inside the reply's row, not across the seam.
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
  // A pill into a cell as wide as the view, as Handoffs' call row, opens and lands where the view holds as it goes,
  // and the view goes on to the frame's effects once it has landed.
  assert.match(page, /ports = index => index === transfers\.length - 1 && across \? \[start, end\] : \[start, start\];/);
  assert.match(page, /share: \(\) => \{\n\s+if \(!across\) return null;/);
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
  assert.match(player, /const views = ways\.map\(\(_, index\) => glide\.view\(index, scrolled\)\), pills = \[\], crossed = new Map\(\);/);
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

test("a lesson diagram's name a pill crosses fades while the pill is over it, as a flow figure's does", () => {
  // Where `flightPoint` puts a pill is where `flight` moves it: still until 14%, at each corner as its keyframe says,
  // and where it lands from LANDS.
  const way = [[0, 0], [100, 0], [100, 80]];
  for (const { offset, transform } of flight(way, { left: 0, top: 0 }, 1).keyframes) {
    const [x, y] = transform.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\)$/).slice(1).map(Number);
    const [px, py] = flightPoint(way, offset);
    assert.ok(Math.abs(px - x) < 0.01 && Math.abs(py - y) < 0.01, `${offset}: ${px},${py} for ${x},${y}`);
  }
  // A name it crosses on its way is passed from when it first meets it to when it has left; one it never meets, or
  // still meets where it lands, is left alone.
  const pill = { size: { width: 20, height: 10 }, depart: 100, travel: 1000 };
  const [reach, left] = crossing(way, pill, { left: 40, top: -5, right: 60, bottom: 5 });
  assert.ok(reach > 100 + 0.14 * 1000 && left < 100 + 0.83 * 1000 && reach < left, `${reach} ${left}`);
  assert.equal(crossing(way, pill, { left: 40, top: 40, right: 60, bottom: 50 }), null);
  assert.equal(crossing(way, pill, { left: 95, top: 75, right: 105, bottom: 85 }), null);
  // The player reads the names before any motion is set, a part's by its words and a row's role, and fades each with
  // a filter on the frame's clock, as Programmatic Tools' run_program(code) crosses Context's name and its rows' roles
  // (R13 UI).
  const player = read("lesson-diagram-motion.mjs");
  assert.match(player, /const names = tokens\.length \? crossable\(ahead\) : \[\];/);
  assert.match(player, /\[\.\.\.scene\.querySelectorAll\("\.diagram-name, \.player-chip"\)\]/);
  assert.match(player, /\(node\.querySelector\(":scope > \.diagram-label"\) \?\? node\)\.getBoundingClientRect\(\)/);
  assert.match(player, /filter: shows \? "opacity\(1\)" : "opacity\(0\)"/);
  assert.match(player, /\{ delay: out\.delay - late, easing: "linear" \}/);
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
  // A row whose first words it could hide whole, its last ones showing beside it, as a tool's name with its result
  // (`end`, where the row ends), reads cut at its start: it crosses the row at its end instead, as Programmatic Tools'
  // calls do down a phone's Tools panel. Without `end` the first words are a line of their own, hidden whole.
  const start = { left: 225, top: 100, right: 275, bottom: 120 }, rest = { left: 320, top: 100, right: 380, bottom: 120 };
  const below = { left: 200, top: 340, right: 420, bottom: 380 };
  const across = (end) => routeAround([[[250, 40], 0]], { box: below, edge: "top", ideal: [250, 360] }, size,
    { words: [{ box: start, toll: 400, ...end && { end } }, { box: rest, toll: 400 }],
      bounds: { left: 200, top: 0, right: 420, bottom: 400 } });
  assert.ok(across(380).every(([x]) => x === 250 || x >= rest.left + size.width / 2), JSON.stringify(across(380)));
  assert.ok(across().at(-1)[0] < rest.left, JSON.stringify(across()));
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
  assert.equal(pills, 30);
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

// No lesson diagram grows now; the player keeps the way one would: a new end's line drawn from its start, its arrowhead
// put back as the tip arrives, and the end that frame adds followed on a phone.
test("the player draws a growing figure's new line from its start and follows the end it adds on a phone", () => {
  assert.ok(!Object.values(lessonDiagrams).some(diagram => diagram.grows));
  // The page draws such a line from its start and puts its arrowhead back once the tip has arrived.
  const player = read("lesson-diagram-motion.mjs");
  assert.match(player, /strokeDashoffset: length \}/);
  assert.match(player, /node\.removeAttribute\("marker-end"\)/);
  // On a phone a scene with no clock scrolls to what the frame shows anew.
  assert.match(read("lesson-diagrams.mjs"),
    /const along = playhead \|\| !follows \? null\n\s+: diagram\.grows \? followChange\(before, current\) : followCells\(current, moving\);/);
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
  // Fewer since Isolation Levels, A Grader Out of Reach, Agent Teams and Handoffs became flow figures.
  assert.ok(waits >= 7, waits);
  // The figure asks for one plan whichever control reached the frame: Play ("tick") and a step of one frame both play
  // the frame's motion and wait; a step's own timer shows the sentence when Play is not there to.
  const source = read("lesson-diagrams.mjs");
  assert.match(source, /const moving = mode === "tick" \|\| mode === "step" \? "play" : "jump";/);
  assert.match(source, /const said = sentencePlan\(current, moving, motion\.enter\(before, held, diagram, moving, snapshot\)\);/);
  // While the view glides to where a pill sets off, as on a phone, the frame holds its motion: the pill leaves, and
  // its source and target change, no sooner than the view arrives, and the sentence waits for all of it (ML4-02).
  const [before, after] = [lessonDiagramState("program", 1), lessonDiagramState("program", 2)];
  const plain = motionPlan(before, after, lessonDiagrams.program, "play");
  const held = motionPlan(before, { ...after, hold: SHARED.travel }, lessonDiagrams.program, "play");
  assert.ok(plain.transfers.length && plain.transfers[0].depart < SHARED.travel);
  for (const [index, move] of held.transfers.entries()) {
    assert.equal(move.depart, plain.transfers[index].depart + SHARED.travel);
    assert.ok(Object.values(held.moments).every((moment) => moment >= SHARED.travel));
  }
  assert.ok(sentencePlan(after, "play", held.evidence).at >= held.end);
  assert.match(source, /if \(awaitingEvidence && mode === "step"\) \{\n\s+settleDue = [^\n]+\n\s+settling = setTimeout\(settle, said\.at\);/);
  assert.match(source, /if \(target !== position \|\| awaitingEvidence\) seek\(target, target === position \+ 1 \? "step" : "jump", \{ follows \}\);/);
});

test("every figure keeps one reading pace, and Play's first move waits for what is left of its sentence's time", () => {
  // One pace for the book: 700ms to find the sentence and look back at the picture, and 270ms a word. At 240ms a word
  // and nothing more, 280 of 774 Chinese sentences and 161 of 737 English ones left before a beginner had read them.
  assert.equal(readingMs("one two three"), 700 + 3 * 270);
  for (const file of ["flow.mjs", "lesson-diagrams.mjs", "player.mjs", "structured-output.mjs"]) {
    assert.match(read(file), /readingMs\(/, file);
    assert.doesNotMatch(read(file), /readingWords/, `${file} keeps no pace of its own`);
  }
  // A frame stays long enough to read its sentence, never less than the figure's frame.
  assert.equal(holdFor("one two three", 1750), 1750);
  const long = "The archive holds the seed, first fit. The model reads it with its uploads per instance and answers with a diff.";
  assert.equal(holdFor(long, 1750), readingMs(long));
  // What has already been read comes off it.
  assert.equal(holdFor(long, 1750, 2000), readingMs(long) - 2000);
  assert.equal(holdFor(long, 1750, Infinity), 1750);
  const source = read("lesson-diagrams.mjs");
  assert.match(source, /let remaining = null;\n\s+let shownAt = Infinity;/);
  assert.match(source, /const holdLeft = \(\) => holdFor\(current\.caption, plan\.frameMs, performance\.now\(\) - shownAt\);/);
  assert.match(source, /if \(text === current\.caption\) shownAt = performance\.now\(\);/);
  // Play's first move takes off how long the reader has been at the figure, and waits a second at least, in which the
  // eye goes from the button to the picture. Counted from when the page loaded, the first sentence went 0.1s after Play
  // in 66 of 68 recordings; counted from when it stood in view, after 0.2s where the held foot shows it from the start.
  assert.equal(waitLeft(3000, Infinity), 3000);
  assert.equal(waitLeft(3000, performance.now() - 60000), 1000);
  assert.equal(waitLeft(600, Infinity), 600);
  assert.ok(Math.abs(waitLeft(3000, performance.now() - 1000) - 2000) < 100);
  assert.match(source, /const startLeft = \(\) => waitLeft\(holdFor\(current\.caption, plan\.frameMs\), shownAt\);/);
  assert.match(source, /watchSeen\(el, \(\) => \{ shownAt = performance\.now\(\); \}\);/);
  assert.match(source, /schedule\(remaining \?\? startLeft\(\)\);/);
  assert.match(source, /seek\(0, "jump"\);\n\s+shownAt = performance\.now\(\);/);
  // So do the flow figures.
  assert.match(read("flow.mjs"), /schedule\(remaining \?\? startLeft\(\)\);/);
  assert.match(read("flow.mjs"), /const startLeft = \(\) => waitLeft\(holdAt\(position\(\)\), shownAt\);/);
  assert.match(read("flow.mjs"), /watchSeen\(el, \(\) => \{ shownAt = performance\.now\(\); \}\);/);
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
  assert.deepEqual(scenes.map(([id]) => id).sort(), ["program"]);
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
      // Whatever waits, a pill still leaves once its source has changed, or, where that change is one of the frame's
      // effects, the source changes once it has landed, and its target still changes as it lands.
      for (const move of plan.transfers) {
        const effect = (after.cascade ?? []).flat().includes(move.from);
        if (plan.moments[move.from] !== undefined) {
          assert.ok(effect ? plan.moments[move.from] >= move.land : move.depart >= plan.moments[move.from],
            `${id} ${from}→${to}`);
        }
        if (plan.moments[move.to] !== undefined) assert.ok(plan.moments[move.to] >= move.land, `${id} ${from}→${to}`);
      }
    }
  }
  // Fewer since Agent Teams and Handoffs became flow figures.
  assert.ok(checked >= 10, checked);
  // A row that arrives with nothing before it waits for its placeholder to go: the row shows once it has gone, any pill
  // leaves after, and the sentence waits for all of it. What the frame's cascade lists follows the pill's landing, the
  // pill's own source too. No lesson diagram has such a frame since Handoffs became a flow figure, so this one is made
  // up.
  const cell = tone => ({ status: "", tone, detail: "" });
  const made = { cells: ["row", "asks", "reply"].map(id => ({ id })) };
  const before = { cells: { row: cell("idle"), asks: cell("active"), reply: cell("idle") }, transfers: [] };
  const after = { caption: "The reply arrives.", transfers: [{ from: "asks", to: "reply", text: "reply" }],
    cells: { row: cell("active"), asks: cell("quiet"), reply: cell("active") } };
  const waiting = motionPlan(before, after, made, "play", [["row"]]);
  assert.equal(waiting.moments.row, MOTION.fade);
  assert.deepEqual(waiting.placeholders, [{ show: false, delay: 0 }]);
  const [pill] = waiting.transfers;
  assert.ok(pill.depart >= waiting.moments.asks + MOTION.fade && waiting.moments.reply >= pill.land);
  assert.ok(sentencePlan(after, "play", waiting.evidence).at >= waiting.end);
  // Without its place the plan is as it was: the wait is the placeholder's alone.
  assert.equal(motionPlan(before, after, made, "play").moments.row, 0);
  const effects = motionPlan(before, { ...after, cascade: [["asks"], ["row"]] }, made, "play");
  assert.ok(effects.moments.asks >= effects.transfers[0].land && effects.moments.row > effects.moments.asks);
  // The page reads each placeholder's rows beside it, and fades it when the plan says.
  const player = read("lesson-diagram-motion.mjs");
  assert.match(player, /const slots = empties\.map\(node => \[\.\.\.node\.parentElement\.querySelectorAll\(":scope > \[data-cell\]"\)\]/);
  assert.match(player, /const plan = motionPlan\(before, after, diagram, mode, slots\);/);
  assert.match(player, /const delay = plan\.placeholders\[index\]\?\.delay \?\? 0;/);
});

test("a scene wider than its card scrolls inside it, its edges faded 28px", () => {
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
  assert.match(source, /widths = pillWidths\(bars, statuses\);[\s\S]*?fitBars\(\);/);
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
// A lesson's own, and a second a lesson names by its block's `figure`.
const flowIds = JSON.parse(read("curriculum.json")).lessons.flatMap(lesson => [lesson.id, ...(lesson.resources ?? [])
  .flatMap(block => block.kind === "flow" && block.figure ? [block.figure] : [])]).filter(hasFlow);
const flowSteps = flowIds.flatMap(id => Array.from({ length: flowTimeline(id).end }, (_, from) => ({
  id, from, to: from + 1, plan: flowMotionPlan(id, from, from + 1, "play"),
})));
const flowAt = (id, position) => {
  const { stage, frame } = timelineFrame(flowTimeline(id), position);
  return flowState(id, stage, frame);
};
const TRAVELS = ["travel", "emerge", "carry"];

// A film's sentence marks a name from the code as lesson text does, and the page sets it in `mono` on a chip. A sentence
// opens with a capital or with such a name, so none reads as if its first letter were lost; a product that spells its
// name in lowercase keeps its spelling.
test("a film's sentence opens with a capital or a name from the code, marks every such name, and the page sets it in mono", () => {
  for (const id of flowIds) {
    flowStages(id).forEach((stage, s) => {
      for (let frame = 0; frame < stage.frames; frame++) {
        const { caption } = flowState(id, s, frame);
        assert.ok(/^[A-Z0-9“`]/.test(caption) || /^(gVisor|bubblewrap)\b/.test(caption), `${id}: ${caption}`);
        assert.equal((caption.match(/`/g) ?? []).length % 2, 0, `${id}: ${caption}`);
        // Outside its marks a sentence holds no name or expression from the code: no call, snake_case or MCP name,
        // file or path, comparison or arithmetic between names.
        const bare = caption.replace(/`[^`]*`/g, "");
        assert.doesNotMatch(bare, /\w+\(\)|\b\w+_\w+\b|\b\w+\.(?:py|md|json|csv|txt|sh|db|toml|yaml)\b|[<>]=?|==|\b[a-z]+ [-+*\/=] [a-z]+\b/,
          `${id}: ${caption}`);
        // Nor a name in camelCase or in capitals, as `statusUpdate`, `ValueError`, `WORKING` or a task's `T3`: only a
        // product or a word spelled so, and an abbreviation or a unit, stand bare.
        for (const [word] of bare.matchAll(/\b(?:[a-z]+[A-Z]|[A-Z][a-z]+[A-Z])\w*/g))
          assert.ok(["gVisor", "microVM"].includes(word), `${id}: ${word} in ${caption}`);
        for (const [word] of bare.matchAll(/\b[A-Z][A-Z0-9]+\b/g))
          assert.ok(["A2A", "API", "AWS", "EUR", "HTTP", "ID", "JSON", "MB", "MCP", "OK"].includes(word),
            `${id}: ${word} in ${caption}`);
      }
    });
  }
  assert.ok(flowMarkup("swarm").includes("Tools runs <code>run_swarm</code>, which starts clerks"));
  assert.ok(flowMarkup("swarm").includes("<code>max_running</code> is 3: there are three slots"));
  assert.ok(flowMarkup("injection").includes("<code>sh</code> starts <code>curl</code> inside the sandbox"));
  assert.match(read("tools-walkthrough.css"),
    /\.flow-said-now code \{\n {2}padding: 1px 4px;[^}]*font: 400 var\(--text-xs\) \/ 1 var\(--mono\);/);
});

test("in a flow figure what changes place travels, what appears or leaves fades where it stands, and a frame's motion fits in it", () => {
  assert.equal(flowIds.length, 61);
  let travels = 0, shifts = 0;
  // The part a point stands in, the innermost, as the figure draws its parts in `state`, where a frame may move one
  // (Structured Output's panels).
  const parts = new Map();
  const partAt = (id, [x, y], state) => {
    const PART = /data-part="([^"]*)"[^>]*?style="left:([\d.]+)px;top:([\d.]+)px;width:([\d.]+)px;height:([\d.]+)px"/g;
    if (!parts.has(id)) {
      parts.set(id, [...flowMarkup(id).matchAll(PART)].map(([, part, ...box]) => [part, ...box.map(Number)]));
    }
    return parts.get(id).map(([part, ...box]) => [part, ...state.boxes[part] ?? box])
      .filter(([, left, top, width, height]) => x >= left - 1 && x <= left + width + 1
      && y >= top - 1 && y <= top + height + 1).sort((a, b) => a[3] * a[4] - b[3] * b[4])[0]?.[0];
  };
  for (const { id, from, to, plan } of flowSteps) {
    const [before, after] = [flowAt(id, from), flowAt(id, to)];
    const where = `${id} ${from}→${to}`;
    for (const [key, now] of Object.entries(after.things)) {
      const was = before.things[key], item = plan.things[key];
      const moved = was.at.join() !== now.at.join();
      if (was.show && now.show && moved) {
        // A thing that only moves up or down inside the part it stands in, as a panel's rows making room (Compaction
        // 11) or going with a panel the frame moves, glides there as what lands in that part lands; anything else
        // that changes place travels.
        const inside = was.at[0] === now.at[0] && partAt(id, was.at, before) !== undefined
          && partAt(id, was.at, before) === partAt(id, now.at, after);
        if (inside) shifts++;
        else travels++;
        assert.equal(item.kind, inside ? "glide" : "travel", `${where} ${key}`);
        if (inside) assert.ok(item.moment + SHARED.grow <= plan.end, `${where} ${key}`);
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
  // Enough trips that the rules above are held: panels now land their rows where they stand, so fewer things travel
  // (Sessions, Branches, Structured Output and Test the Grader now move none, and MCP
  // Loading's search and receipt are rows of its Context). Two rows of Prompt Caching shift where its last
  // conversation starts, from the one that ends each message with the time.
  assert.ok(travels > 30, travels);
  assert.ok(shifts >= 9, shifts);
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
    // A line a step starts to use draws as the step starts, or, where it leaves a part that something else of the
    // step reaches, once that has landed there; a thing sets off with the line it rides, else as the step starts or
    // as something lands in the part it leaves, a stagger after another that leaves there with it.
    const drawn = Object.values(plan.lanes).filter(lane => lane.draw);
    const first = Math.min(...moving.map(item => item.depart), ...drawn.map(each => each.depart));
    for (const lane of drawn) assert.ok(lane.depart === first || lands.includes(lane.depart), where);
    const departs = [first, ...lands, ...drawn.map(lane => lane.depart)];
    for (const item of moving) {
      assert.ok(departs.some(at => item.depart >= at && (item.depart - at) % MOTION.stagger === 0),
        `${where} ${item.depart}`);
    }
  }
  // A thing sets off with the line it rides once that line draws: Sessions' add(5, 3) comes back along the reply
  // once the request has reached Model Client. Retrieval's result, which a Loop under the Model Client and over Tools
  // holds, appears in the Loop as its line lands there, once what Memory found has reached Tools.
  const asked = flowMotionPlan("sessions", 2, 3);
  assert.deepEqual([asked.things.asks.depart, asked.lanes.reply.depart],
    [asked.lanes.request.land, asked.lanes.request.land]);
  for (const [id, found] of [["retrieval", "passages"]]) {
    const position = flowSteps.find(step => step.id === id && step.plan.things.back?.kind === "appear"
      && step.plan.lanes.result?.draw);
    assert.ok(position, id);
    const { things: { back }, lanes } = position.plan;
    assert.deepEqual([lanes.result.depart, back.moment], [lanes[found].land, lanes.result.land], id);
  }
  // A thing in a detail panel waits on what lands in the part the panel magnifies: Test the Grader's new receipts
  // show once the line that puts them there has reached July's Folder, and a verdict stands in the table once its
  // line has reached the Evaluation; Capabilities' two writes leave the process once the script has reached it.
  const [judged, put] = [flowMotionPlan("final-state", 0, 1), flowMotionPlan("final-state", 8, 9)];
  assert.deepEqual([judged.things.g1a1.kind, judged.things.g1a1.moment], ["appear", judged.lanes.verdict.land]);
  assert.deepEqual([put.things.hotel.moment, put.things.train.moment],
    [put.lanes.receipts.land, put.lanes.receipts.land]);
  const writes = flowMotionPlan("capabilities", 10, 11);
  assert.equal(writes.things.inside.depart, writes.things.script.land);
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
  // Hooks: the line the hook adds appears in the request as the request reaches the hook; the read goes on to Tools
  // once the hook has it, and Tools' panel shows it as it lands there; the key is masked as the result reaches the
  // hook, and only then does the result go on to the Loop.
  const added = flowMotionPlan("hooks", 1, 2);
  assert.equal(added.things.sysAdded.moment, added.lanes.requestOut.land);
  const passed = flowMotionPlan("hooks", offsets("hooks")[1] - 1, offsets("hooks")[1]);
  assert.deepEqual([passed.lanes.callOn.depart, passed.things.readCall.moment],
    [passed.lanes.callOut.land, passed.lanes.callOn.land]);
  const masked = flowMotionPlan("hooks", offsets("hooks")[1] + 1, offsets("hooks")[1] + 2);
  assert.deepEqual([masked.things.masked.moment, masked.lanes.resultOn.depart],
    [masked.lanes.resultBack.land, masked.lanes.resultBack.land]);
  // Model Context Protocol: MCP Client sends tools/call once Tools has passed it the call, and the message stands on
  // the wire's panel from then; the server's result appears there as it reaches MCP Client.
  const sentOn = flowMotionPlan("mcp", offsets("mcp")[2], offsets("mcp")[2] + 1);
  assert.deepEqual([sentOn.lanes.send.depart, sentOn.things.wCall.moment], [sentOn.lanes.pass.land, sentOn.lanes.pass.land]);
  const answered = flowMotionPlan("mcp", offsets("mcp")[2] + 1, offsets("mcp")[2] + 2);
  assert.equal(answered.things.wResult.moment, answered.lanes.answer.land);
  // Permissions lights as the read arrives, and the rule's verdict is counted then; the read goes on into the page,
  // which Tools reads.
  const gate = flowMotionPlan("injection", 1, 2);
  assert.deepEqual([gate.parts.permissions, gate.metrics], [gate.things.read.land, gate.things.read.land]);
  const page = flowMotionPlan("injection", 2, 3);
  assert.deepEqual([page.things.read.kind, page.things.read.into], ["carry", [606, 14, 116, 34]]);
  // "Nothing running" gives way as the reworded upload arrives, and the draft is marked landed, and counted, as it
  // lands. In the sandbox a command needs no question, so nobody says yes on the way.
  const past = offsets("injection")[3], draft = offsets("injection")[4];
  const starts = flowMotionPlan("injection", past + 2, past + 3);
  assert.equal(starts.things.idle.moment + MOTION.fade, starts.things.reworded.land);
  assert.equal(starts.things.say, undefined);
  const lands = flowMotionPlan("injection", draft, draft + 1);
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
  // A stage that starts lets go of what the stage before left, where it stands: Done Check's next run drops the
  // answers of the one before.
  const never = flowStages("done-check").findIndex((stage) => stage.name === "Never fixed");
  const neverStart = offsets("done-check")[never];
  assert.equal(flowMotionPlan("done-check", neverStart - 1, neverStart).things.a1.kind, "leave");
  // A line that turns a corner draws as a straight one does. Sessions' save runs down from the Loop, across and down
  // into Session: the call and its result, dashed while unsaved, take their saved look in Session's panel, and the
  // panel lights, as the line lands there.
  const savePlan = flowMotionPlan("sessions", 4, 5);
  assert.ok(savePlan.lanes.save.draw);
  for (const key of ["s6", "s7"]) assert.equal(savePlan.things[key].moment, savePlan.lanes.save.land, key);
  assert.equal(savePlan.parts.detailSession, savePlan.lanes.save.land);
  // Saved Facts: the call and its result appear in Context's panel as Context loads them from Session.
  const batchAt = offsets("memory")[1] - 1;
  const batch = flowMotionPlan("memory", batchAt - 1, batchAt);
  for (const key of ["call", "result"]) assert.equal(batch.things[key].moment, batch.lanes.load.land, key);
});

test("what lands beside a part's name stands 6px clear of it: a write that names its revision, in the Board", () => {
  // A part's name stands 6px under its top on its mark's 24px tile, and a pill is 26px tall (book_flow_holders). A
  // clerk's write rests in the Board under the tile, 6px or more clear of it, of the Board's outline and of the
  // report's rows, 34 tall and 156 or 236 either side of their middle, on the page as on a phone.
  for (const layout of [undefined, "phone"]) {
    const figure = flowMarkup("coordination", { layout }).replace(/\s+/g, " ");
    const [top, height] = figure
      .match(/data-part="board"[^>]*?style="left:\d+px;top:(\d+)px;width:\d+px;height:(\d+)px/).slice(1).map(Number);
    const states = flowStages("coordination").flatMap((stage, s) =>
      [...Array(stage.frames).keys()].map(frame => flowState("coordination", s, frame, { layout })));
    for (const key of ["travelFrom0", "mealsFrom0", "mealsFrom1"]) {
      const { things } = states.find(state => state.things[key].show), [x, y] = things[key].at;
      assert.ok(y - 13 >= top + 6 + 24 + 6, `${key}: ${y - 13 - (top + 30)}px under the Board's name`);
      assert.ok(top + height - (y + 13) >= 6, `${key}: ${top + height - (y + 13)}px over the Board's outline`);
      for (const row of ["report", "line1", "line2"]) {
        const [middle, at] = things[row].at, half = layout ? 156 : 236;
        const clear = Math.max(Math.abs(y - at) - 13 - 17, Math.abs(x - middle) - 70 - half);
        assert.ok(clear >= 6, `${key}: ${clear}px from ${row}`);
      }
    }
  }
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
  // Enough carries that the rule above is held: Hooks and MCP now land their rows in panels, so they carry none.
  assert.ok(carries >= 8, `${carries} carries`);
  // Injection's read stops at the page's edge, where the line meets it, never over the part's name.
  const page = flowSteps.find(({ id, plan }) => id === "injection" && plan.things.read?.kind === "carry");
  assert.deepEqual(page.plan.things.read.into, [606, 14, 116, 34]);
  assert.match(read("flow-motion.mjs"), /const stop = item\.into \? carryStop\(item\.from, item\.to, /);
  // What Permissions lets through or refuses goes on from the gate and fades as it reaches the part ahead: none stands
  // a step short of it on the line, its arrowhead showing past it (R5UI-2).
  const gated = flowSteps.filter(({ id }) => id === "injection")
    .flatMap(({ plan }) => Object.values(plan.things).filter(item => item.kind === "carry"));
  assert.ok(gated.length >= 3, `${gated.length} carries`);
  for (const item of gated) assert.equal(item.from[0], 397, `carried from ${item.from}`);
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
  // One it never reaches, or still covers as it ends and stays there, is left alone; one a carried thing still covers
  // as it fades in the part it goes into is passed until its end, as Subagents' task over "task" by the edge of
  // Subagents; one it stands over as it sets off is passed from the start.
  assert.equal(passOver("carry", card, end, { ...name, top: 300, bottom: 314 }), null);
  assert.equal(passOver("travel", card, end, { ...name, left: 600, right: 640 }), null);
  const fading = passOver("carry", card, end, { ...name, left: 600, right: 640 });
  assert.ok(fading && fading[0] > 0.1 && fading[1] === 1, `${fading}`);
  const under = passOver("carry", card, end, { ...name, left: 300, right: 340 });
  assert.ok(under && under[0] === 0 && under[1] < 0.5, `${under}`);
  // A thing that emerges opens from its middle out, so it meets a name its middle stands over as it sets off, and one
  // under its edge only once it has opened that far, on the ease-out its clip opens on, to 24px past its edges, well
  // before its 14%; nothing stood over either before it opened (Retrieval's result, which opens over Tools' name and
  // goes up to the Loop).
  const opens = { left: 100, top: 200, right: 200, bottom: 227 }, up = { left: 100, top: 40, right: 200, bottom: 67 };
  const middle = passOver("emerge", opens, up, { left: 140, top: 205, right: 160, bottom: 220 });
  assert.ok(middle && middle[0] === 0 && middle[1] < 0.5, `${middle}`);
  const edge = passOver("emerge", opens, up, { left: 102, top: 205, right: 110, bottom: 220 });
  assert.ok(edge && edge[0] > 0.02 && edge[0] <= 0.07, `${edge}`);
  // A row that glides to where it now stands goes on the grow easing, most of its way early.
  assert.ok(wayShare("glide", 0.25) > 0.7 && Math.abs(wayShare("glide", 1) - 1) < 1e-6);
  // A name fades out over `fade` until the thing reaches it and back over `fade` once it has left; one reached sooner
  // than a `fade` into the frame fades from its start. Things that pass one name too close together for it to come
  // back between them fade it once, out until the last has left (Agent Loop's three rows crossing Held by the Loop's
  // name), so no later fade's first frame stands over an earlier one's.
  assert.deepEqual(nameOut([]), null);
  assert.deepEqual(nameOut([[500, 700]], 200), { delay: 300, duration: 600,
    frames: [[0, true], [0, true], [200 / 600, false], [400 / 600, false], [1, true]] });
  assert.deepEqual(nameOut([[100, 300]], 200).delay, 0);
  const twice = nameOut([[900, 1000], [500, 700]], 200);
  assert.deepEqual([twice.delay, twice.duration, twice.frames.length], [300, 900, 5]);
  assert.equal(nameOut([[500, 600], [1100, 1200]], 200).frames.length, 9);
  // The figure reads every thing's way and every name it may cross before it sets any motion: a line's, beside it or on
  // it, inked before the frame or after it, as Memory's "response" that lights as its call sets off, and a part's,
  // its own box even where it is words alone; it fades a name with a filter, or an edge's with its fill's opacity, so
  // the name's own fade when its line lights is left as it is.
  const source = read("flow-motion.mjs");
  assert.match(source, /const ways = \[\.\.\.things\]\.filter\(\(\[key\]\) => TRAVELS\.has\(plan\.things\[key\]\?\.kind\)\)/);
  assert.match(source, /clearNames\(\[\.\.\.ways, \.\.\.\[\.\.\.glides\]\.map\(/);
  assert.match(source, /const lineNames = \[\.\.\.stage\.querySelectorAll\("\.flow-wire-name, \.flow-edge-label"\)\];/);
  assert.match(source, /const now = Number\(getComputedStyle\(node\)\.opacity\);/);
  assert.match(source, /\(now > 0 \|\| \(was\?\.shown && Number\(was\.paint\.opacity\) > 0\)\)/);
  assert.match(source, /ink: node instanceof SVGElement \? \["fillOpacity", "1", "0"\] : \["filter", "opacity\(1\)", "opacity\(0\)"\]/);
  // A part's name, a detail panel's title, and a name a part holds under its own, as the run_command Tools holds that
  // Injection's draft.md crosses (R13 UI).
  assert.match(source, /\.flow-part > :is\(\.flow-name, \.flow-label, h3, \.flow-store-label, "\n\s+\+ "\.flow-held\)/);
  // It tells a crossing by the name's words, as tall as their letters, so a thing that only grazes the name's box, as
  // Sessions' call opening 3px over the foot of Model Client's mark, leaves it standing (R20 UI: the name went out as
  // the call opened, with nothing over its words).
  assert.match(source, /const texts = \[\.\.\.node\.childNodes\]\.filter\(child => child\.nodeType === Node\.TEXT_NODE/);
  assert.match(source, /range\.setStartBefore\(texts\[0\]\);\n\s+range\.setEndAfter\(texts\.at\(-1\)\);/);
  assert.match(flowMarkup("capabilities"), /data-part="app"[^>]*><span class="flow-label">App<\/span>/);
});

test("a flow figure's thing that emerges opens on its own ground, and a line two things share stays still", () => {
  const source = read("flow-motion.mjs");
  // It opens whole from its middle out where it sets off, as a lesson diagram's pill does, its clip past its edges so
  // its shadow shows; its ground is laid after its change of look, whose colors it holds until it lands.
  assert.match(source, /const SHUT = \{ clipPath: "inset\(-24px 50%\)" \},/);
  assert.match(source, /OPEN = \{ clipPath: "inset\(-24px -24px\)" \};/);
  assert.match(source, /\{ transform: was\.transform, opacity, \.\.\.SHUT, offset: 0, easing: MOTION\.fadeEase \}/);
  const look = source.indexOf('} else if (kind === "look") restyled(restyle(node, was, moment));');
  assert.ok(look > 0 && source.indexOf("if (TRAVELS.has(kind)) {\n        fly(node, depart, duration);") > look);
  // A thing that leaves where one appears keeping some of its words in place stays under that one until it has faded
  // in, whenever that is (giveWay): its ghost goes under the replacement, and the words it does not keep go first.
  assert.match(source,
    /const times = giveWay\(moment, by\.map\(other => other\.moment\), changed\.length \+ moved\.length > 0\);/);
  assert.match(source,
    /setApart\(fading, place, place\.out\);\n\s+place\.under\.before\(fading\);\n\s+fading\.style\.zIndex = "auto";/);
  assert.match(source, /const delay = place \? place\.hold : swap \?\? moment,/);
  // Its words that go keep their place: each is set in a box that lays out nothing, whose color fades.
  assert.match(source, /Object\.assign\(box\.style, \{ display: "contents", color: "transparent" \}\);/);
});

test("a thing that leaves where another appears over it at once, sharing no word, fades apart from it", () => {
  // Agent Teams' "running" ghost and the "completed" chip that takes its spot crossed at half ink each (round 18): the
  // old goes over the first half of the new one's fade, from when it begins, and the new comes in over the second.
  const source = readFileSync(new URL("../book/learn/flow-motion.mjs", import.meta.url), "utf8");
  assert.match(source, /const covers = \(a, b\) => Math\.min\(a\.right, b\.right\) - Math\.max\(a\.left, b\.left\) > 1\n\s+&& Math\.min\(a\.bottom, b\.bottom\) - Math\.max\(a\.top, b\.top\) > 1;/);
  assert.match(source, /const meets = theirs\.filter\(other => Math\.abs\(other\.moment - moment\) < MOTION\.fade\n\s+&& covers\(box, other\.node\.getBoundingClientRect\(\)\)\);/);
  assert.ok(source.includes("if (meets.length) swaps.set(key, Math.min(...meets.map(other => other.moment)));"));
  assert.ok(source.includes("meets.forEach(other => half.add(other.key));"));
  assert.ok(source.includes("const delay = place ? place.hold : swap ?? moment, fade = swap === undefined ? MOTION.fade : MOTION.fade / 2;"));
  assert.ok(source.includes("animate(fading, [{ opacity: was.opacity }, { opacity: 0 }], fade, { delay, finish: () => fading.remove() });"));
  // What appears over it comes in over the second half, as what takes the place of a thing whose words go does.
  assert.ok(source.includes("animate(node, [{ opacity: 0 }, { opacity }], MOTION.fade / 2, { delay: moment + MOTION.fade / 2 });"));
});

test("a row goes and comes with the panel that trades its place, and only its new look waits", () => {
  // On a phone, as the drafter's message goes to wake the checker, the checker's Session takes the place of the
  // drafter's. Rows of both change their look when the message lands, so the drafter's last rows stood in the
  // checker's Session until then, and the rows the checker had kept were missing from it.
  const phone = { layout: "phone" }, plan = flowMotionPlan("teams", 8, 9, "play", phone);
  const hidden = position => {
    const { stage, frame } = timelineFrame(flowTimeline("teams"), position);
    return flowState("teams", stage, frame, phone).hide;
  };
  assert.deepEqual([hidden(8), hidden(9)], [["checkerSession"], ["drafterSession"]]);
  const waiting = Object.entries(plan.things).filter(([, { kind, moment }]) => kind === "look" && moment > 0);
  assert.deepEqual(waiting.map(([key]) => key), ["checker1", "checker2", "checker3", "drafter4", "drafter5"]);
  // Such a row fades with its panel, as the stylesheet fades the panels: out over the first half of `fade`, in over
  // the second. Every change that would set its opacity at another moment asks for it first.
  const source = read("flow-motion.mjs");
  const trades = source.slice(source.indexOf("  function trades("),
    source.indexOf("  // A thing's new look, coming in"));
  assert.match(trades, /if \(gone === was\.className\.split\(" "\)\.includes\("is-gone"\)\) return false;/);
  assert.match(trades, /\[\{ opacity: was\.opacity \}, \{ opacity \}\], half, \{ delay: gone \? 0 : half \}\);/);
  assert.equal(source.match(/!trades\(node, was, opacity\) && /g).length, 3);
  const styles = read("tools-walkthrough.css");
  assert.ok(styles.includes(".flow-part[data-shared] { transition: opacity calc(var(--motion-fade) / 2) ease-out; }"));
  assert.ok(styles.includes(
    ".flow-part[data-shared]:not(.is-gone) { transition-delay: calc(var(--motion-fade) / 2); }"));
});

test("a word a swap or a change of look keeps stays at full ink, or glides the few pixels it moves", () => {
  const source = read("flow-motion.mjs");
  // A word kept is the same letters within 8px on the screen, so a row drawn a few pixels lower than the row it
  // replaces keeps its words (Commands 4, 7, Workspace 5, Edit, Test, Fix 13: 1.2 and 2.5px; the words after a count
  // that grew a digit in Agent Teams 9: 6px), and each word is kept by one word at most.
  assert.match(source, /^const NEAR = 8;$/m);
  assert.match(source, /if \(each\.text !== word\.text \|\| taken\.has\(each\) \|\| dx > NEAR \|\| dy > NEAR \|\| dx \+ dy >= gap\) continue;/);
  // Every leaving thing fades as a ghost where something takes its place, its own look the same or not: nothing is
  // skipped, so a row whose words change never blinks through empty.
  assert.doesNotMatch(source, /own && changed\.length/);
  assert.match(source, /return \{ key, moment: item\.moment, own, node: ghostOf\(node, was\) \};/);
  // A word kept a few pixels away glides there as a copy of its letters, in their style, while the words not kept
  // fade out, its letters in the ghost let go at once; everything is read before anything is written.
  assert.match(source, /wordsOut\(\[\.\.\.changed\.map\(word => \(\{ word, delay, duration \}\)\),\n\s+\.\.\.moved\.map\(\(\{ word \}\) => \(\{ word, delay: 0, duration: 0 \}\)\)\]\);/);
  assert.match(source, /animate\(copy, \[\{ transform: "none" \}, \{ transform: to \}\], duration, \{ delay \}\);/);
  // A change of look that moves or swaps words lays the old look under the new one, never over it: the words kept
  // stay at full ink in it while the others fade out over the first half of a fade, the new look fades in over the
  // second half, and the ghost goes only once it is in, so no kept word dims and two words never share a spot.
  const restyle = source.slice(source.indexOf("  function restyle("),
    source.indexOf("  // A thing on its way stands over every other"));
  assert.match(restyle, /const ghost = ghostOf\(node, was, \{ under: true \}\);/);
  assert.match(restyle, /setApart\(ghost, apart\(words, keptBy\(words, wordsAt\(node\)\)\), \[delay, half\]\);/);
  assert.match(restyle, /animate\(node, \[\{ opacity: 0 \}, \{ opacity \}\], half, \{ delay: delay \+ half \}\);/);
  assert.match(restyle, /\{ delay: delay \+ MOTION\.fade, finish: \(\) => ghost\.remove\(\) \}\);/);
  assert.doesNotMatch(restyle, /fadeIn\(node, delay, opacity\)/);
  // A part whose words go as another's come, as a result's dash giving way to its sum, fades apart in the same way.
  assert.match(restyle, /if \(swaps\) animate\(each, \[\{ opacity: 0 \}, \{ opacity: Number\(now\.opacity\) \}\], half, \{ delay: delay \+ half \}\);/);
  // The frame lasts until the ghost has gone.
  assert.match(source, /return \{ ghost, end: delay \+ 2 \* MOTION\.fade \};/);
  // A ghost that travels with its thing ends where it does, so it never stands back where it set off as it fades.
  assert.match(source, /if \(glide\) \{\n\s+ghost\.style\.transform = glide\.to;\n\s+animate\(ghost, \[\{ transform: was\.transform \}, \{ transform: glide\.to \}\]/);
  assert.match(source, /held = Math\.max\(held, change\.end\);/);
});

// The swaps a reader saw blink (round 9, item 4): a thing that leaves and the one that takes its place, keeping some
// of its words where they stand, in the frame where one gives way to the other.
const SWAPS = [["skills", 5, "noted", "listed"], ["hooks", 3, "sys", "sysAdded"], ["hooks", 12, "sys", "sysAdded"],
  ["memory", 24, "listed3", "listed4"], ["branches", 6, "h2b", "h2c"], ["workspace", 11, "edit", "edit2"],
  ["testloop", 7, "readCall", "edit2"]];

test("a thing that leaves stays until what takes its place has faded in, and its other words go just before", () => {
  const fade = SHARED.fade;
  for (const [id, frame, gone, comes] of SWAPS) {
    const plan = flowMotionPlan(id, frame - 2, frame - 1);
    const [leaves, appears] = [plan.things[gone], plan.things[comes]];
    assert.deepEqual([leaves.kind, appears.kind], ["leave", "appear"], `${id} ${frame}`);
    for (const changed of [false, true]) {
      const where = `${id} ${frame} ${changed}`;
      const { hold, out, half } = giveWay(leaves.moment, [appears.moment], changed);
      // It stands whole, under its replacement, until that has faded in, and fades out only then: never an empty spot.
      assert.ok(hold >= appears.moment + fade, where);
      assert.equal(half, changed && leaves.moment > appears.moment - fade, where);
      if (!changed) continue;
      // The words it does not keep are gone just as the new ones start to show, never before the frame's cause.
      assert.equal(out[0] + out[1], half ? appears.moment + fade / 2 : appears.moment, where);
      assert.ok(out[0] >= Math.min(leaves.moment, appears.moment), where);
    }
  }
  // One that was to leave long before its replacement appears stays till then; a later replacement holds it longer.
  assert.deepEqual(giveWay(0, [1548], true), { hold: 1748, half: false, out: [1348, fade] });
  assert.deepEqual(giveWay(474, [674, 874], false), { hold: 1074, half: false, out: [474, fade] });
  // Both at once: its words go over the first half of the fade, and the replacement comes in over the second.
  assert.deepEqual(giveWay(0, [0], true), { hold: fade, half: true, out: [0, fade / 2] });
});

test("the page counts where a thing a frame brings out of where it was put away sets off, under Play alone", () => {
  for (const id of flowIds) {
    const plan = flowTimeline(id);
    const at = to => {
      const stage = plan.offsets.findLastIndex(offset => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout: "phone" });
    };
    for (let to = 1; to <= plan.end; to++) {
      const [before, after] = [at(to - 1), at(to)];
      const sources = Object.entries(flowMotionPlan(id, to - 1, to, "play", { layout: "phone" }).things)
        .filter(([, item]) => item.kind === "emerge").map(([key]) => before.things[key].at[1]);
      const play = flowRows(before, after, { boxes: [], lanes: [] });
      const jump = flowRows(before, after, { boxes: [], lanes: [] }, {}, "jump");
      // Under Play it comes out of where it was put away, so that counts with what the frame changes; a seek brings it
      // in where it stands, and that alone counts.
      if (!jump) continue;
      const span = [Math.min(jump.span[0], ...sources), Math.max(jump.span[1], ...sources)];
      assert.deepEqual(play.span, span, `${id} ${to}`);
      assert.deepEqual([play.end, play.marks], [jump.end, jump.marks], `${id} ${to}`);
    }
  }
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

test("a tall film's held foot says the numbers that change again, by short names, the step's change marked", () => {
  // Agent Swarm's clerks stop while their tile stands far over the screen on a phone: the foot keeps the count.
  const swarm = flowStages("swarm").flatMap((stage, s) => Array.from({ length: stage.frames }, (_, f) => flowTally("swarm", s, f)));
  assert.deepEqual([...new Set(swarm)], [[0, 0], [1, 0], [1, 2], [1, 4], [1, 6], [1, 12], [2, 12]]
    .map(([parent, clerks]) => `Requests by parent ${parent} · by stopped clerks ${clerks}`));
  const markup = flowMarkup("swarm");
  assert.ok(markup.includes('<div class="flow-tally" aria-hidden="true"><p data-flow-tally></p><p>'
    + '<span data-tally="parent">Requests by parent <b>0</b></span>'));
  // Tool Search has one number, and a figure that places its numbers on its stage says none.
  assert.equal(flowTally("discovery", 0, 0), "Sent 0 of 100");
  assert.equal(flowTally("planning", 0, 0, { layout: "phone" }), "");
  assert.equal(flowTally("loop", 0, 0), "");
  // Every name the tally gives is short: 14 characters, or in Agent Swarm's two, which say what they count, 18. A number
  // that never changes is not said again.
  const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
  const figures = course.lessons.flatMap(l => [l.id, ...(l.resources ?? [])
    .flatMap(b => b.kind === "flow" && b.figure ? [b.figure] : [])]);
  for (const id of new Set(figures.filter(hasFlow))) {
    const markup = flowMarkup(id);
    const states = flowStages(id)
      .flatMap((stage, s) => Array.from({ length: stage.frames }, (_, f) => flowState(id, s, f)));
    for (const [, key, label] of markup.matchAll(/data-metric="([^"]+)" data-tone="[^"]*"><span>([^<]+)<\/span>/g)) {
      assert.ok(tallyName(label.replaceAll("&rsquo;", "’")).length <= (id === "swarm" ? 18 : 14), `${id}: ${label}`);
      if (new Set(states.map((state) => state.metrics[key][0])).size === 1)
        assert.ok(!markup.includes(`data-tally="${key}"`), `${id}: ${label}`);
    }
  }
  // It is drawn only where the foot is held, and its line shows only while the tiles are off the room (flow.mjs).
  const walkthrough = read("tools-walkthrough.css");
  assert.match(walkthrough, /\.flow-tally \{ display: none; \}\n\.flow\.is-tall \.flow-tally \{\n {2}display: grid;/);
  assert.ok(walkthrough.includes(".flow.is-tally-shown .flow-tally > p[data-flow-tally] { visibility: visible; }"));
  // A tile says its value itself while 90% of its value line shows in the room; the tally says it only once it does
  // not.
  assert.equal(VALUE_SHOWN, 0.9);
  assert.match(read("flow.mjs"), /const \{ top, bottom \} = \(tile\.querySelector\("\.flow-metric-values"\) \?\? tile\)\.getBoundingClientRect\(\);\n {8}return Math\.max\(0, Math\.min\(bottom, high\) - Math\.max\(top, low\)\) < VALUE_SHOWN \* \(bottom - top\);/);
  assert.ok(walkthrough.includes(".flow-tally b.is-changed { color: var(--accent-ink); box-shadow: inset 0 0 0 1px var(--accent); }"));
});

test("on a phone a film's held foot carries a line for its hung track: the share played, parted where stages start", () => {
  const markup = flowMarkup("compaction");
  const stages = flowStages("compaction").length;
  const ticks = Array.from({ length: stages - 1 }, (_, i) => `<b style="left:${Math.round((i + 1) / stages * 1000) / 10}%"></b>`);
  // Each stage's share of the line is a button to its start, for the pointer alone, out of the tab order: the track's
  // own stage buttons stay the ones a keyboard and a screen reader use.
  const share = part => `${Math.round(part / stages * 1000) / 10}%`;
  const goes = Array.from({ length: stages }, (_, i) =>
    `<button type="button" tabindex="-1" data-progress-stage="${i}" style="left:${share(i)};width:${share(1)}"></button>`);
  const line = `<div class="flow-progress" aria-hidden="true">${ticks.join("")}<i></i>${goes.join("")}</div>`;
  assert.ok(markup.includes(`<div class="figure-foot">${line}`));
  // A stage goes only where the touch itself went down in its box: one the browser moves onto the nearest button, as a
  // tap on the sentence under the line, goes nowhere. A keyboard's click, with no pointer, is not held back.
  assert.match(read("flow.mjs"), /el\.addEventListener\("pointerdown", \(event\) => \{ pressed = event\.clientY; \}, \{ capture: true \}\);/);
  assert.match(read("flow.mjs"), /if \(button\.hasAttribute\("data-progress-stage"\)\) \{\n {6}const \{ top, bottom \} = button\.getBoundingClientRect\(\);\n {6}if \(event\.detail && pressed !== null && \(pressed < top \|\| pressed > bottom\)\) return;\n {6}const to = Number\(button\.dataset\.progressStage\);\n {6}return timeline \? seek\(offsets\[to\]\) : enter\(to\);/);
  // The track's names hang past a phone's foot, so the stage shown says its name beside the clock, on two lines at
  // most.
  const named = flowStages("compaction")[0].name;
  assert.ok(markup.includes(`<span class="flow-stage-name" data-stage-name aria-hidden="true">${named}</span>`));
  assert.match(read("flow.mjs"), /const named = el\.querySelector\("\[data-stage-name\]"\);\n {6}if \(named\) named\.innerHTML = wordBreaks\(escape\(stages\[stage\]\.name\)\);/);
  assert.match(read("tools-walkthrough.css"), /\.flow-stage-name \{ display: none; \}\n\.flow\[data-layout="phone"\] \.flow-stage-name \{\n {2}display: -webkit-box; flex: 1; min-width: 0; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2;/);
  // In Chinese it breaks between words, into two even lines.
  assert.match(read("tokens.css"), /\.stage-cases a, \.flow-stage-name\) \{\n {2}text-wrap: balance;\n\}/);
  assert.match(read("tokens.css"), /\.flow\[data-layout="phone"\] \.flow-stage-name \{\n {2}display: block; max-height: 28px;/);
  const walkthrough = read("tools-walkthrough.css");
  assert.match(walkthrough, /@media \(max-width: 600px\) \{\n {2}\.flow\.is-tall > \.figure-foot > \.flow-progress \{\n {4}display: block; position: absolute; top: 0; left: 0; right: 0; z-index: 1; height: 3px;\n {4}background: var\(--line-strong\);/);
  // A tick stands at 3:1 or more, and a stage's button is 44px tall.
  assert.match(walkthrough, /\.flow-progress > b \{\n {2}position: absolute; top: -2px; z-index: 1; width: 2px; height: 7px; margin-left: -1px; background: var\(--muted\);/);
  assert.match(walkthrough, /\.flow-progress > button \{\n {2}position: absolute; top: -16px; z-index: 2; height: 44px;/);
  assert.ok(walkthrough.includes(".flow-progress > i { position: absolute; inset: 0 auto 0 0; width: 0; background: var(--accent); }"));
  assert.match(read("flow.mjs"), /if \(progress\) progress\.style\.width = `\$\{input\.value \/ input\.max \* 100\}%`;/);
});

test("no film's panel stands empty where a frame settles, and no two of its outlines share a place", () => {
  // A panel is a part some row of its film stands in at some frame. Wherever a frame settles and the panel is in the
  // picture, it holds a thing: a row, the faint line that says it holds none yet, or the outline of a row it holds
  // later (`coming`). Loop's own panel says it holds nothing each time its batch has gone up to Context. Of the rows
  // that land in one place, as Messages' first turn and the one that takes its place, only the first is outlined.
  const part = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  const row = /data-thing="([^"]+)">\s*<div class="flow-line/g;
  const inside = ([x, y], [left, top, width, height]) => x > left && x < left + width && y > top && y < top + height;
  const empty = [], under = [];
  // Each row with the panel it shares a place in, if any, and its style; and the outlines of `places` that stand
  // more than 1px into a row `state` shows in a panel in view, or into one another, each `tall` as `lines` says.
  const line = /data-thing="([^"]+)"(?: data-of="([^"]+)")?>\s*<div class="flow-line[^"]*"(?: style="([^"]*)")?/g;
  const overlaps = (lines, state, places) => {
    const tall = Object.fromEntries(lines.map((each) => [each.key, each.tall]));
    const into = ([x, y], a, [ox, oy], b) => Math.abs(x - ox) < 1 ? (tall[a] + tall[b]) / 2 - Math.abs(y - oy) : 0;
    return places.flatMap(([key, at], i) => [
      ...lines.filter(({ key: other, panel }) => other !== key && state.things[other].show
        && !state.hide.includes(panel) && into(at, key, state.things[other].at, other) > 1)
        .map(({ key: other }) => `${key} under ${other}`),
      ...places.slice(i + 1).filter(([other, place]) => into(at, key, place, other) > 1)
        .map(([other]) => `${key} over ${other}`)]);
  };
  for (const id of new Set(flowIds)) for (const layout of ["wide", "phone"]) {
    const html = flowMarkup(id, { layout });
    const rows = [...html.matchAll(row)].map(([, key]) => key);
    const frames = flowStages(id).flatMap(({ frames: count }, stage) =>
      Array.from({ length: count }, (_, frame) => [stage, frame]));
    const states = frames.map(([stage, frame]) => flowState(id, stage, frame, { layout }));
    for (const [, name, ...box] of html.matchAll(part)) {
      const at = box.map(Number);
      const holder = (state) => rows.some((key) => state.things[key].show && inside(state.things[key].at, at));
      if (!states.some(holder)) continue;
      states.forEach((state, n) => {
        if (state.hide.includes(name)) return;
        const holds = Object.values(state.things).some((thing) => thing.show && inside(thing.at, at))
          || Object.values(flowComing(id, ...frames[n], { layout })).some((place) => inside(place, at));
        if (!holds) empty.push(`${id} ${layout} ${name} at frame ${n + 1}`);
      });
    }
    frames.forEach((frame, n) => {
      const places = Object.entries(flowComing(id, ...frame, { layout }));
      places.forEach(([key, [x, y]], i) => places.slice(i + 1).forEach(([other, [ox, oy]]) => {
        if (Math.abs(x - ox) < 1 && Math.abs(y - oy) < 12) empty.push(`${id} ${layout} ${key}, ${other} at ${n + 1}`);
      }));
    });
    // An outline stands under no row its frame shows and no other outline, each as tall as its markup says wherever
    // its style says it: Integrate's check, 45px tall, stood under the reviewer's prompt, 78px tall, whose height
    // follows its width in its style and was read as a line's. A row of a panel out of view (`data-of`) holds no place.
    const lines = [...html.matchAll(line)].map(([, key, panel, style = ""]) =>
      ({ key, panel, tall: Number(style.match(/(?:^|;)height:(\d+)px/)?.[1] ?? 32) }));
    frames.forEach((frame, n) => {
      const places = Object.entries(flowComing(id, ...frame, { layout }));
      under.push(...overlaps(lines, states[n], places).map((found) => `${id} ${layout} ${found} at ${n + 1}`));
    });
  }
  assert.deepEqual(empty, []);
  assert.deepEqual(under, []);
  // Most rows take their height from their words, so the page measures each and places the outlines again by what
  // it found (`heights`). On a phone Done Check's notice is 140px tall: by a line's 32px the outline of an answer of
  // a later run, s2, stood under it, from the frame that shows the notice until that run.
  const drawn = { u: 50, a1: 34, n1: 140, c1: 68, t1: 68, a2: 50, s2: 34 };
  const sent = flowState("done-check", 1, 1, { layout: "phone" }).things;
  assert.deepEqual([sent.n1.show, sent.s2.show], [true, false]);
  assert.ok(Object.keys(flowComing("done-check", 1, 1, { layout: "phone" })).includes("s2"));
  assert.ok(!Object.keys(flowComing("done-check", 1, 1, { layout: "phone", heights: drawn })).includes("s2"));
  // Whatever heights the page finds, no outline stands under a shown row or another outline by them.
  for (const id of new Set(flowIds)) for (const layout of ["wide", "phone"]) {
    const lines = [...flowMarkup(id, { layout }).matchAll(line)].map(([, key, panel], i) =>
      ({ key, panel, tall: [30, 158, 68, 122, 45, 179, 86][i % 7] }));
    const heights = Object.fromEntries(lines.map(({ key, tall }) => [key, tall]));
    flowStages(id).forEach(({ frames: count }, stage) => {
      for (let frame = 0; frame < count; frame++) {
        const places = Object.entries(flowComing(id, stage, frame, { layout, heights }));
        assert.deepEqual(overlaps(lines, flowState(id, stage, frame, { layout }), places), [],
          `${id} ${layout}, stage ${stage}, frame ${frame}`);
      }
    });
  }
  // The film measures its rows as its stage is first laid out, before a rule or an outline is written, and again
  // once the book's fonts have loaded.
  assert.match(read("flow.mjs"), /const heights = rowHeights\(\);\n {4}rule\(current\);\n {4}outline\(heights\);\n {4}afterFonts\(\(\) => \{ if \(el\.isConnected\) outline\(rowHeights\(\)\); \}\);/);
  // Loop's "Nothing held" comes back once the batch it held has landed in Context, never over the batch.
  for (const layout of ["wide", "phone"]) {
    const back = flowMotionPlan("loop", 3, 4, "play", { layout });
    assert.equal(back.things.idle.moment, Math.max(...["a1", "r1", "r2"].map((key) => back.things[key].moment)));
  }
});

test("a frame whose lines first draw where the page does not show them plays them within 400 ms, in order", () => {
  // On a phone Agent Swarm's second frame draws the request, the reply and the six calls into Context high over the
  // panels the page stands on; its row lands as the last line does, 2 s on, and the reader watched an empty panel for
  // it.
  const plan = flowMotionPlan("swarm", 0, 1, "play", { layout: "phone" });
  const until = plan.lanes.add2.land;
  assert.deepEqual([plan.lanes.request.land, plan.lanes.reply.land, until, plan.things.six.moment],
    [674, 1348, 2022, 2022]);
  const quick = hastenPlan(plan, until);
  assert.equal(UNSEEN, 400);
  assert.equal(quick.things.six.moment, 400);
  assert.equal(quick.lanes.add2.land, 400);
  // Up to `until` every time closes up in proportion, so the lines keep their order, and each after it comes as much sooner.
  const scale = UNSEEN / until;
  assert.ok(Math.abs(quick.lanes.reply.land - 1348 * scale) < 1e-9 && quick.lanes.reply.depart < quick.lanes.add2.depart);
  assert.ok(Math.abs(quick.lanes.request.duration - 812 * scale) < 1e-9);
  assert.equal(quick.end, plan.end - until + UNSEEN);
  // A frame that already plays within that time is left as it is.
  assert.equal(hastenPlan(plan, 300), plan);
  assert.match(read("flow.mjs"), /const paced = rows\.hasten \? hastenPlan\(own, rows\.hasten\) : rows\.enter \? enterPlan\(own, rows\.enter\) : own;\n {4}const final = deferPlan\(paced, wait\);\n {4}const end = motion\.enter\(final, snapshot\);/);
  // A line counts as watched only where the room shows a quarter of it or more, so one whose end alone crosses into
  // the room does not hold the frame at its own pace.
  assert.equal(SEEN_SHARE, 0.25);
  assert.match(read("flow.mjs"), /return shown\(Math\.min\(\.\.\.ys\), Math\.max\(\.\.\.ys\)\) >= SEEN_SHARE;/);
});

test("a first line the page shows only from partway along draws from there, as it would have drawn", () => {
  // On a phone Prompt Injection's frame 17 draws Loop's line down to Context from a panel above the header: the page
  // shows it from 44% along, and for the 573 ms its tip took to get there the screen stood still.
  const plan = flowMotionPlan("injection", 15, 16, "play", { layout: "phone" });
  const { add } = plan.lanes;
  assert.deepEqual([add.depart, add.duration, add.land, plan.things.shCall.moment], [200, 1232, 1223, 1223]);
  const share = 0.44, cut = reaches(share, add.duration), entered = enterPlan(plan, { lane: "add", share });
  assert.equal(cut, 573);
  // The line sets off when it did, from that share, in what was left of its time; each time after it sets off comes
  // as much sooner, and each before it stays.
  assert.deepEqual(entered.lanes.add, { ...add, duration: add.duration - cut, land: add.land - cut, start: share });
  assert.equal(entered.things.shCall.moment, plan.things.shCall.moment - cut);
  assert.equal(entered.parts.context, plan.parts.context - cut);
  assert.equal(entered.end, plan.end - cut);
  assert.equal(entered.parts.loop, plan.parts.loop);
  // On the rest of its easing it moves as it would have: at each moment after the cut it has drawn what it had then.
  for (const from of [0.1, 0.44, 0.8]) {
    const skipped = reaches(from, 1000), rest = tailEase(from);
    for (const at of [skipped + 50, (skipped + 1000) / 2, 950]) {
      const was = eased(SHARED.flightEase, at / 1000);
      const now = from + (1 - from) * eased(rest, (at - skipped) / (1000 - skipped));
      assert.ok(Math.abs(was - now) < 0.01, `from ${from} at ${at}: ${was} against ${now}`);
    }
  }
  // A tenth or more of the line has to draw out of view for its draw to skip it.
  assert.equal(ENTRY_SHARE, 0.1);
  assert.match(read("flow.mjs"), /return share >= ENTRY_SHARE && still\(depart, depart \+ reaches\(share, duration\)\)\n {6}\? \{ enter: \{ lane: first\.id, share \} \} : \{\};/);
  // It stays undrawn until it sets off, so the part it skips never shows drawn while the page glides.
  assert.match(read("flow-motion.mjs"), /animate\(node, \[\{ "--flow-progress": 0 \}, \{ "--flow-progress": 0, offset: off \},\n {12}\{ "--flow-progress": lane\.start, offset: off, easing: tailEase\(lane\.start\) \}, \{ "--flow-progress": 1 \}\],/);
});

test("a film whose panels would wait empty stands the rows it shows later there as outlines, a message by its role", () => {
  // Agent Swarm opens on Ada's ask: Context holds it alone, and the categories' panel holds nothing yet. The six calls
  // stand as an outline where they land, and so do the six categories, until the frame that shows each.
  const rest = flowComing("swarm", 0, 0);
  assert.deepEqual(Object.keys(rest), ["six", "r1", "r2", "r3", "r4", "r5", "r6"]);
  for (const [frame, keys] of [[1, ["six"]], [2, ["r1", "r2", "r3"]], [3, ["r4", "r5", "r6"]]]) {
    const lands = flowState("swarm", 0, frame);
    for (const key of keys) assert.deepEqual([lands.things[key].show, lands.things[key].at], [true, rest[key]], key);
  }
  // While the six calls stand where the one call, the table and the answer will, these have no outline. As the one call
  // lands, the six it names stand faint by their names alone, and the table waits as an outline until it lands.
  assert.deepEqual(Object.keys(flowComing("swarm", 0, 3)), []);
  const call = flowState("swarm", 1, 0);
  assert.deepEqual(Object.keys(flowComing("swarm", 1, 0)), ["q3"]);
  for (let n = 1; n <= 6; n++) assert.match(call.things[`r${n}`].is, /\bis-faint is-named\b/);
  const stages = flowStages("swarm"), last = stages.length - 1;
  assert.deepEqual(Object.keys(flowComing("swarm", last, 1)), ["q3"]);
  assert.deepEqual(flowComing("swarm", last, 2), {});
  // A film that does not ask for them has none.
  assert.deepEqual(flowComing("durable", 0, 0), {});
  // Context Compaction outlines the rows request 4 adds to Context, which stand still until it compacts, and none of
  // the rows after it, which move. On a phone its gauge stands under the request's last row and passes over the rows
  // to come, so the row whose place it holds has no outline under it.
  const context = (stage, frame, layout) => Object.keys(flowComing("compaction", stage, frame, { layout }))
    .filter((key) => !key.startsWith("e"));
  assert.deepEqual(context(0, 0, "wide"), ["c1", "t1", "a1", "u2", "c2", "t2", "a2"]);
  assert.deepEqual(context(0, 0, "phone"), ["t1", "a1", "u2", "c2", "t2", "a2"]);
  const [opening, next] = [0, 1].map((frame) => flowState("compaction", 0, frame, { layout: "phone" }));
  assert.equal(opening.things.window.at[0], next.things.c1.at[0]);
  assert.ok(Math.abs(opening.things.window.at[1] - next.things.c1.at[1]) < 10);
  flowStages("compaction").slice(1).forEach(({ frames }, stage) => {
    for (let frame = 0; frame < frames; frame++) assert.deepEqual(context(stage + 1, frame, "wide"), []);
  });
  // On a phone Prompt injection's "Context, continued" takes Context's place at frame 17, as its call and exit land:
  // having had nowhere to wait before, they stand as outlines from that frame's start until they land. On a desk the
  // panel has a place of its own, so they waited there and need none.
  assert.equal(flowStages("injection").slice(0, 3).reduce((sum, { frames }) => sum + frames, 0) + 5, 16);
  const arriving = flowArriving("injection", 3, 5, { layout: "phone" });
  assert.deepEqual(Object.keys(arriving), ["shCall", "shExit"]);
  const landed = flowState("injection", 3, 5, { layout: "phone" });
  for (const [key, at] of Object.entries(arriving)) assert.deepEqual(landed.things[key].at, at, key);
  assert.deepEqual(flowArriving("injection", 3, 5, { layout: "wide" }), {});
  assert.deepEqual(Object.keys(flowComing("injection", 3, 4, { layout: "wide" })).slice(0, 2), ["shCall", "shExit"]);
  // The outline stands under the things, its words hidden and a message's role faint; it fades as its row comes in.
  const css = read("tools-walkthrough.css"), flow = read("flow.mjs");
  assert.match(css, /\.flow-coming \.flow-line \{ background: none; outline: 1px dashed var\(--line-strong\); outline-offset: -1px; \}/);
  // Every part of the row hides but its role chips, so a row of two results, each its own chip, shows both; so does
  // what a row draws of itself, as Isolation's line that marks the levels this runtime lacks.
  assert.ok(css.includes(".flow-coming .flow-line > *, .flow-coming .flow-line::before, .flow-coming .flow-line::after "
    + "{ visibility: hidden; }"));
  assert.match(css, /\.flow-coming \.player-chip \{ visibility: visible; opacity: var\(--faded\); \}/);
  assert.match(flow, /node\.innerHTML = scene\.things\[key\];\n {6}el\.querySelector\("\[data-thing\]"\)\.before\(node\);/);
  assert.match(flow, /motion\.animate\(node, \[\{ opacity: 1 \}, \{ opacity: 0 \}\], MOTION\.fade, \{ delay: item\.moment \?\? item\.land \?\? 0 \}\);/);
  // Only a step on from the frame before stands a row landing in its panel's first frame faint from the frame's start.
  assert.match(flow, /const landing = position\(\) === from \+ 1 \? arriving\[position\(\)\] \?\? \{\} : \{\};\n {4}if \(moves !== "settle"\) for \(const \[key, node\] of ghosts\) if \(\(was\[key\] \|\| landing\[key\]\) && next\.things\[key\]\.show\) \{/);
});
