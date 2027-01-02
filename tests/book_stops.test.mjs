// Where the page stops for a step of a figure taller than the screen: what the frame brings stands in the room the
// held foot leaves, and neither a thing it brings nor a name is left cut in two by the header or by the foot's fade.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { flowRows } from "../book/learn/flow-motion.mjs";
import { FOOT_FADE, PLACE_GAP, rowsAim, rowsFocus } from "../book/learn/timeline.mjs";

const read = (name) => readFileSync(new URL(`../book/learn/${name}`, import.meta.url), "utf8");

// A phone at 390x844: under the 56px header, over a foot of 143 and its fade. 12px in from each: 68 to 673.
const room = { above: 56, below: 844 - 143 - FOOT_FADE };

// A film's parts and lines as its markup places them, and the step that ends on the frame with this sentence.
const PART = new RegExp(String.raw`data-part="([^"]+)"[^>]*?left:([\d.]+)px;top:([\d.]+)px;` +
  String.raw`width:([\d.]+)px;height:([\d.]+)px`, "g");
const parts = (html) => ({
  boxes: [...html.matchAll(PART)].map(([, id, ...box]) => ({ id, box: box.map(Number) })),
  lanes: [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, id, d]) => ({ id, d })),
});
const stepTo = (id, layout, sentence) => {
  const frames = flowStages(id).flatMap(({ frames: count }, stage) =>
    Array.from({ length: count }, (_, frame) => flowState(id, stage, frame, { layout })));
  const to = frames.findIndex((state) => state.caption.startsWith(sentence));
  assert.ok(to > 0, `${id}: ${sentence}`);
  return [frames[to - 1], frames[to]];
};
// Each thing's top and bottom on the stage, by the height the page draws it at.
const boxOf = (state, heights) => (key) => {
  const [, y] = state.things[key].at;
  return [y - heights[key] / 2, y + heights[key] / 2];
};
// Whether the header or the fade cuts a box in two, as the page counts it: more than a pixel on each side.
const cutBy = (edge) => ([from, till]) => from < edge - 1 && till > edge + 1;

test("a stop keeps what a frame brings in the room: with what it marks, else alone, else its lowest places", () => {
  // Compaction's twelfth step lands a message in Context and in Session while the gauge over them only loses its
  // light. The gauge and the message in Context are marked and stood in the room already, so the page stayed, and
  // Session's new row ended under the foot. What the frame brings now stands in the room with what it marks.
  assert.equal(rowsFocus({ span: [-200, 900], marks: [300, 500] }, room), null);
  assert.equal(rowsFocus({ span: [-200, 900], marks: [300, 500], brings: [[480, 500], [660, 690]] }, room), 690 - 673);
  // Where the two do not fit together, what it brings stands there alone, before what it marks alone.
  assert.equal(rowsFocus({ span: [-300, 900], marks: [-300, 500], brings: [[480, 500], [660, 690]] }, room), 690 - 673);
  assert.equal(rowsFocus({ span: [-300, 900], marks: [300, 500], brings: [[-300, -280], [860, 900]] }, room), null);
  // The targets before them keep their order: the span, the effect, what the frame adds.
  assert.equal(rowsFocus({ span: [-200, 760], end: [700, 760], brings: [[-200, -180], [700, 760]] }, room), 760 - 673);
  // With none of them fitting, the lowest of the places it brings things to that fit together stand in the room, as
  // the three rows a call adds to Context, 6px apart, under the file it wrote a screen above them.
  const far = { span: [-100, 740], brings: [[-100, -70], [500, 700], [706, 740]] };
  assert.deepEqual(rowsAim(far, room), { by: 740 - 673, aim: [500, 740] });
  // Things within PLACE_GAP of one another stand in one place, and those farther apart in two.
  assert.equal(PLACE_GAP, 72);
  assert.deepEqual(rowsAim({ span: [0, 700], brings: [[0, 30], [102, 132], [650, 700]] }, room).aim, [650, 700]);
  assert.deepEqual(rowsAim({ span: [0, 701], brings: [[0, 30], [103, 133], [651, 701]] }, room).aim, [103, 701]);
  // Where one place alone is taller than the room, the lowest of its things that fit together stand there: the five
  // lower of these six rows, and the page goes on until the first of them is gone.
  const list = Array.from({ length: 6 }, (_, n) => [100 + n * 126, 220 + n * 126]);
  assert.deepEqual(rowsAim({ span: [100, 850], brings: list }, { ...room, below: 715 }),
    { by: 220 - 56, aim: [226, 850] });
  // Two places, the lower of them too tall: the same holds for it.
  assert.deepEqual(rowsAim({ span: [-400, 850], brings: [[-400, -380], ...list] }, { ...room, below: 715 }),
    { by: 220 - 56, aim: [226, 850] });
  // Things that overlap, as a row with its tag, are one thing.
  assert.deepEqual(rowsAim({ span: [100, 1200], brings: [[100, 500], [506, 900], [880, 1200]] }, room),
    { by: 100 - 68, aim: [100, 100] });
  // With nothing brought, or its lowest thing taller than the room, the span's top shows, as before.
  assert.equal(rowsFocus({ span: [300, 1200] }, room), 300 - 68);
  assert.equal(rowsFocus({ span: [300, 1200], brings: [[300, 400], [406, 1200]] }, room), 300 - 68);
  // Without anything brought or named, the page stops where it always did.
  const old = ({ span: [top, bottom], end = null, adds = null, marks = null }, { above, below, margin = 12 }) => {
    const [low, high] = [above + margin, below - margin];
    const into = ([from, to]) => (from >= low && to <= high ? null
      : from < low ? Math.round(from - low) : Math.round(to - high));
    if (bottom - top <= high - low) return into([top, bottom]);
    for (const target of [end, adds, marks]) if (target && target[1] - target[0] <= high - low) return into(target);
    return top >= low && top <= low + 1 ? null : Math.round(top - low);
  };
  let seed = 7;
  const next = (most) => (seed = (seed * 1103515245 + 12345) % 2147483648) % most;
  for (let n = 0; n < 4000; n++) {
    const top = next(2400) - 1200, span = [top, top + 20 + next(1500)];
    const inside = () => {
      const from = span[0] + next(span[1] - span[0]);
      return [from, from + next(span[1] - from + 1)];
    };
    const [end, adds, marks] = [0, 0, 0].map(() => (next(3) ? inside() : null));
    const targets = { span, end, adds, marks };
    const here = { above: [56, 64][next(2)], below: 500 + next(300) };
    assert.equal(rowsFocus(targets, here), old(targets, here), JSON.stringify([targets, here]));
  }
});

test("a stop leaves nothing the frame brings cut in two by the header or the fade, and goes no farther for it", () => {
  // Workers' fourth step marks three cells that fit the room where the page stands, and brings a pill for the
  // worker's turn a screen above them, which the header cut 12px into. The page stops that much short, so the pill
  // stands whole under the header.
  const cells = { span: [-700, 900], marks: [600, 660], brings: [[-700, -650], [44, 71], [600, 660]] };
  assert.deepEqual(rowsAim(cells, room), { by: 44 - 56, aim: [600, 660] });
  // Where stopping short would put what it marks under the fade, it goes on until the pill is gone.
  const low = { span: [-700, 900], marks: [600, 680], brings: [[-700, -650], [44, 71], [600, 680]] };
  assert.deepEqual(rowsAim(low, room), { by: 71 - 56, aim: [600, 680] });
  // A thing the fade cuts stands whole over it.
  const faded = { span: [-900, 900], marks: [80, 300], brings: [[-900, -880], [640, 700]] };
  assert.deepEqual(rowsAim(faded, room), { by: 700 - 685, aim: [80, 300] });
  // The stops it weighs come from what is cut, so it never trades a row under the fade for a stop a screen away:
  // Evals' seventh step at 360x780 keeps the prompt where it stands, and the trial's row stays under the fade.
  const trial = { span: [-100, 676], end: [134, 676], adds: [134, 676], marks: [134, 191],
    brings: [[134, 191], [575, 676]] };
  assert.deepEqual(rowsAim(trial, { above: 56, below: 578 }), { by: null, aim: [134, 191] });
  // Where the page moves, a name the header would cut stands whole under it where the aim still fits the room...
  assert.equal(rowsFocus({ span: [500, 760] }, room), 760 - 673);
  assert.equal(rowsFocus({ span: [500, 760] }, { ...room, names: [[130, 152]] }), 130 - 56);
  // ...or is gone above it;
  assert.equal(rowsFocus({ span: [95, 700] }, room), 700 - 673);
  assert.equal(rowsFocus({ span: [95, 700] }, { ...room, names: [[69, 92]] }), 92 - 56);
  // two names one over the other are cleared together, where a pass that cleared the first it met left the other cut.
  assert.equal(rowsFocus({ span: [500, 759] }, { ...room, names: [[140, 156], [129, 150]] }), 129 - 56);
  assert.equal(rowsFocus({ span: [95, 700] }, { ...room, names: [[69, 92], [80, 96]] }), 96 - 56);
  // A page that stays where the reader left it stays for a name too.
  assert.equal(rowsFocus({ span: [200, 600] }, { ...room, names: [[40, 70]] }), null);
  // Whatever else the frame changes and still shows is kept clear of the header too, though not of the fade, which
  // only softens what goes on under it: Compaction's gauge dims as Ada's message lands 400px under it, and the page
  // stops 11px short of where the message's rows took it, so the gauge's label stands whole.
  const dims = { span: [75, 660], marks: [75, 465], brings: [[430, 465], [620, 660]] };
  const desk = { above: 64, below: 651 };
  assert.deepEqual(rowsAim(dims, desk), { by: 660 - 639, aim: [430, 660] });
  assert.deepEqual(rowsAim({ ...dims, shown: [[75, 127], [430, 465], [620, 660]] }, desk),
    { by: 75 - 64, aim: [430, 660] });
  const under = { span: [-900, 900], marks: [80, 300], brings: [[80, 300]], shown: [[80, 300], [640, 700]] };
  assert.deepEqual(rowsAim(under, room), { by: null, aim: [80, 300] });
  // A page that would stay moves for a changed thing the header cuts, by as little as shows it.
  const stays = { span: [40, 900], end: [200, 600], brings: [[200, 600]] };
  assert.equal(rowsFocus(stays, room), null);
  assert.equal(rowsFocus({ ...stays, shown: [[40, 80], [200, 600], [860, 900]] }, room), 40 - 56);
  // A name and a thing the frame brings are weighed in one search: Prompt Injection's last step on a phone showed the
  // three rows it adds to Context, then went 3px on to hide a part's name and cut the file's pill by as much. It
  // stops 11px short, with the name, the pill and the rows all whole.
  const rows = { span: [-200, 829], brings: [[256, 281], [638, 829]] }, here = { above: 56, below: 642 };
  assert.deepEqual(rowsAim(rows, here), { by: 829 - 630, aim: [638, 829] });
  assert.deepEqual(rowsAim(rows, { ...here, names: [[244, 260]] }), { by: 244 - 56, aim: [638, 829] });
  // The page goes no farther than it can: past neither end.
  assert.equal(rowsFocus({ span: [500, 760] }, { ...room, reach: [-100, 50] }), 50);
  assert.equal(rowsFocus({ span: [500, 760] }, { ...room, reach: [0, 0] }), null);
  assert.equal(rowsFocus({ span: [500, 760] }, { ...room, names: [[130, 152]], reach: [80, 400] }), 152 - 56);

  // Whatever a frame brings and names: the aim stays in the room, the stop cuts no more than going straight to the
  // aim would, and it is no farther from there than three of the things it could cut are tall.
  let seed = 11;
  const next = (most) => (seed = (seed * 1103515245 + 12345) % 2147483648) % most;
  for (let n = 0; n < 6000; n++) {
    const here = { above: [56, 64][next(2)], below: 480 + next(300) }, [low, high] = [here.above + 12, here.below - 12];
    const box = (tall) => { const from = next(1800) - 600; return [from, from + 8 + next(tall)]; };
    const brings = Array.from({ length: 1 + next(7) }, () => box(170));
    const names = Array.from({ length: next(4) }, () => box(20));
    const extent = (list) => [Math.min(...list.map(([a]) => a)), Math.max(...list.map(([, b]) => b))];
    const marks = next(2) ? extent(brings.slice(0, 1 + next(brings.length))) : null;
    const span = extent([...brings, ...(next(2) ? [box(400)] : [])]);
    // What it changes and still shows: what it brings, and now and then a thing or two that only dim.
    const shown = next(2) ? [...brings, ...Array.from({ length: next(3) }, () => box(120))] : undefined;
    const targets = { span: extent([span, ...(shown ?? [])]), end: extent(shown ?? brings), adds: extent(brings), marks,
      brings, shown };
    const { by, aim } = rowsAim(targets, { ...here, names });
    // Straight to the aim: into the room as little as it takes, or, with nothing fitting, its top to the room's top.
    const straight = aim[1] === aim[0] ? (aim[0] >= low && aim[0] <= low + 1 ? 0 : Math.round(aim[0] - low))
      : aim[0] < low ? Math.round(aim[0] - low) : aim[1] > high ? Math.round(aim[1] - high) : 0;
    const cuts = (move) => [...(shown ?? brings), ...names].filter(([a, b]) => cutBy(here.above)([a - move, b - move]))
      .length + brings.filter(([a, b]) => cutBy(here.below)([a - move, b - move])).length;
    const note = JSON.stringify([targets, here, names, by, aim]);
    if (aim[1] > aim[0]) {
      assert.ok(aim[0] - (by ?? 0) >= here.above - 1 && aim[1] - (by ?? 0) <= here.below + 1, note);
      assert.ok(aim[1] - aim[0] <= high - low, note);
    }
    if (by === null && straight !== 0) assert.fail(note);
    if (by !== null) assert.ok(cuts(by) <= cuts(straight), note);
    const tallest = Math.max(...[...(shown ?? brings), ...names].map(([a, b]) => b - a));
    assert.ok(Math.abs((by ?? 0) - straight) <= 3 * tallest + 3, note);
  }
});

test("what a frame brings is what it shows anew or marks anew, not what only dims or turns its face", () => {
  // Compaction on a desk: the message lands in Context and in Session, whose rows are a line of 26; the summary only
  // loses its new mark and the gauge its light.
  const desk = stepTo("compaction", "wide", "Ada asks to add both totals");
  const drawn = { summary: 98, u3: 32, eu3: 26, window: 52 };
  const landed = flowRows(...desk, parts(flowMarkup("compaction")), drawn, "settle");
  assert.deepEqual(landed.brings, [boxOf(desk[1], drawn)("u3"), boxOf(desk[1], drawn)("eu3")]);
  assert.deepEqual(landed.brings, [[476, 508], [571, 597]]);
  assert.deepEqual(landed.marks, [60, 508]);
  // What it changes and still shows holds those too: all four.
  assert.deepEqual(landed.shown, ["summary", "u3", "eu3", "window"].map(boxOf(desk[1], drawn)));
  // A Grader Out of Reach on a phone: five of the ten lines change, as candidate 2 reads four of them in another way
  // and the fifth loses its mark. The three it now has right take a mark; its name, its change and its score are new.
  const run = stepTo("self-edit", "phone", "Candidate 2 takes the last number on a line");
  const turned = Object.keys(run[1].things).filter((key) => /^t\d$/.test(key)
    && run[0].things[key].is !== run[1].things[key].is);
  assert.deepEqual(turned, ["t3", "t4", "t6", "t7", "t8"]);
  const tall = Object.fromEntries(Object.keys(run[1].things).map((key) => [key, 24]));
  const brought = flowRows(...run, parts(flowMarkup("self-edit", { layout: "phone" })), tall, "settle").brings;
  assert.deepEqual(brought, ["w2", "d2", "t6", "t7", "t8", "v2"].map(boxOf(run[1], tall)));
  // Harness as a Worker on a phone: the row the sentence names is brought as it loses its new mark.
  const killed = stepTo("harness", "phone", "Your program is killed");
  assert.ok(killed[1].about.includes("process") && killed[1].things.process.is === "");
  const each = Object.fromEntries(Object.keys(killed[1].things).map((key) => [key, 26]));
  const named = flowRows(...killed, parts(flowMarkup("harness", { layout: "phone" })), each, "settle").brings;
  assert.deepEqual(named, ["process", "killed"].map(boxOf(killed[1], each)));
  // The page passes them on, each a box of its own, with the tiles the frame names.
  const flow = read("flow.mjs");
  assert.match(flow, /const brings = \[\.\.\.\(rows\?\.brings \?\? \[\]\)\.map\(onScreen\), \.\.\.tiles\];/);
  assert.match(flow, /const shown = \[\.\.\.\(rows\?\.shown \?\? \[\]\)\.map\(onScreen\), \.\.\.tiles\];/);
  assert.match(flow, /let to = roomFor\(el, span, ends, scrollY, marks, adds, brings, shown, \.\.\.led\);/);
  assert.match(flow, /\(at\) => roomFor\(el, span, ends, at, marks, adds, brings, shown, \.\.\.led\) \?\? at \}\);/);
  // It reads the names off the figure and how far it can go, and rowsAim weighs them with what the frame brings.
  const timeline = read("timeline.mjs");
  assert.match(timeline, /const names = \[\.\.\.el\.querySelectorAll\(NAMED\)\]\.map\(\(node\) => there\(\[node\.getBoundingClientRect\(\)\]\)\);/);
  assert.match(timeline, /\{ above: headerHeight\(\), below, names, reach: \[-from, most - from\] \}\);\n\s+return by === null \? null : from \+ by;/);
});

// Where a step stops in a room of the page's own: its header, the foot the figure holds there and the fade over it,
// and the stage's scale, with each thing as tall as the page draws it. `tops` are where the stage's top may stand on
// the screen as the step starts: wherever the reader stood.
const tops = Array.from({ length: 61 }, (_, n) => 100 - n * 20);
const stop = (rows, scale, here, top) => {
  const on = (box) => box && [top + box[0] * scale, top + box[1] * scale];
  const by = rowsFocus({ span: on(rows.span), end: on(rows.end), adds: on(rows.adds), marks: on(rows.marks),
    brings: rows.brings?.map(on), shown: rows.shown?.map(on), lead: on(rows.lead), rows: rows.rows?.map(on) }, here);
  return (box) => on(box).map((edge) => edge - (by ?? 0));
};
const whole = ([from, till], here) => from >= here.above - 1 && till <= here.below + 1;

test("at 1280x800 and at 390x844 the steps a review found cut end with their change in the room and no row cut", () => {
  const without = ({ brings, shown, ...rows }) => rows;

  // Context Compaction on a desk, 1280x800: the header is 64, the foot holds 133 and the stage draws at 0.8964.
  // Session's new row ended 9px under the foot. Session's rows are shorter now, so the room holds all the step
  // changes: both rows and the gauge over them, which only dims, stand whole there from wherever the reader stood.
  const desk = { above: 64, below: 800 - 133 - FOOT_FADE };
  const compaction = stepTo("compaction", "wide", "Ada asks to add both totals");
  const drawn = { summary: 98, u3: 32, eu3: 26, window: 52 };
  const landed = flowRows(...compaction, parts(flowMarkup("compaction")), drawn, "settle");
  for (const top of tops) {
    const at = stop(landed, 0.8964, desk, top);
    for (const key of ["window", "summary", "u3", "eu3"])
      assert.ok(whole(at(boxOf(compaction[1], drawn)(key)), desk), `compaction ${key} from ${top}`);
  }

  // Prompt Injection on a phone, 390x844: the header is 56, the foot holds 186 and the stage draws at 0.9107. The
  // call, its exit and the answer landed under the foot, a screen under the file the call wrote, while the uploads' rows
  // stood over them. With one row in the place of those (flow.mjs INJECTION_FOLDED) the three stand near enough to be
  // whole from anywhere, whether or not the step names its places.
  const phone = { above: 56, below: 844 - 186 - FOOT_FADE };
  const injection = stepTo("injection", "phone", "`draft.md` lands in `project/`");
  const sized = { written: 27, draftCall: 66, draftExit: 84, answer: 48 };
  const wrote = flowRows(...injection, parts(flowMarkup("injection", { layout: "phone" })), sized, "settle");
  assert.equal(wrote.brings.length, 4);
  let left = 0;
  for (const top of tops) {
    const at = stop(wrote, 0.9107, phone, top);
    for (const key of ["draftCall", "draftExit", "answer"])
      assert.ok(whole(at(boxOf(injection[1], sized)(key)), phone), `injection ${key} from ${top}`);
    assert.ok(!cutBy(phone.above)(at(boxOf(injection[1], sized)("written"))), `injection written from ${top}`);
    left += whole(stop(without(wrote), 0.9107, phone, top)(boxOf(injection[1], sized)("answer")), phone) ? 0 : 1;
  }
  assert.equal(left, 0, "the step needs its places again to keep the answer in the room");

  // Workers on a phone, 390x844: the foot holds 164 and the stage draws at 0.9345. The header cut the pill for the
  // worker's turn 12px into.
  const narrow = { above: 56, below: 844 - 164 - FOOT_FADE };
  const workers = stepTo("workers", "phone", "`meals-total` starts too");
  const cells = { run0: 26, one0: 26, run1: 26, one1: 26, wait2: 26, t1: 27 };
  const started = flowRows(...workers, parts(flowMarkup("workers", { layout: "phone" })), cells, "settle");
  left = 0;
  for (const top of tops) {
    const at = stop(started, 0.9345, narrow, top);
    for (const key of ["run1", "one1", "wait2"])
      assert.ok(whole(at(boxOf(workers[1], cells)(key)), narrow), `workers ${key} from ${top}`);
    assert.ok(!cutBy(narrow.above)(at(boxOf(workers[1], cells)("t1"))), `workers t1 from ${top}`);
    left += cutBy(narrow.above)(stop(without(started), 0.9345, narrow, top)(boxOf(workers[1], cells)("t1"))) ? 1 : 0;
  }
  assert.ok(left > 0, "the step no longer needs what it brings to keep the pill whole");

  // Prompt Caching on a phone: the foot holds 186. Its sixth request lights nine parts, and from the request's top the
  // fade cut the seventh in two. At 390x844, where the stage draws at 0.9345, the nine stand whole in the room, now
  // that a call, an answer and a result are a line each. At 375x667, at 0.8899, they are 539px over a room of 409, and
  // the page goes on to the last eight, each whole, with the line between the cached parts and the new ones among them.
  const caching = stepTo("caching", "phone", "Request 6 starts with all of request 5");
  const order = ["summary", "u2", "c2", "t2", "a2", "u3", "c3", "r1", "r2"];
  const request = { ...Object.fromEntries(order.map((key) => [key, 48])), summary: 174 };
  const sent = flowRows(...caching, parts(flowMarkup("caching", { layout: "phone" })), request, "settle");
  assert.equal(sent.brings.length, order.length);
  for (const [screen, scale, kept] of [[844, 0.9345, order], [667, 0.8899, order.slice(1)]]) {
    const held = { above: 56, below: screen - 186 - FOOT_FADE };
    for (const top of tops) {
      const at = stop(sent, scale, held, top), on = (key) => at(boxOf(caching[1], request)(key));
      assert.deepEqual(order.filter((key) => whole(on(key), held)), kept, `caching at ${screen} from ${top}`);
      for (const key of order) for (const edge of [held.above, held.below])
        assert.ok(!cutBy(edge)(on(key)), `caching ${key} at ${screen} from ${top}`);
    }
  }
});

test("on a phone a step stops on what its sentence is about, with its change where both fit, and cuts no row", () => {
  // The header is 56 and the stage draws at 0.8899. Each of these steps stopped on the end of its change, with what
  // its sentence names out of view over it or cut by the header: the summary, the clock's mark and the first two
  // levels.
  const caching = { tools: 63, system: 66, clock15: 102, summary: 174, u1: 66, c1: 48, t1: 48, a1: 48, u2: 48, c2: 48,
    t2: 48, a2: 48, u3: 48 };
  const isolation = { page: 66, kernelRow: 48, keyRow: 66, allowedRow: 48, absentLine: 22, process: 136,
    container: 136, gvisor: 136, microvm: 136 };
  for (const [id, sentence, held, tall, lead, seen] of [
    ["caching", "In request 5 the summary follows the system prompt", 186, caching, ["system", "summary"],
      ["u2", "c2"]],
    ["caching", "Request 3 has a new time again", 186, caching, ["tools", "clock15"], ["u1", "c1", "t1", "a1"]],
    ["isolation", "A command can run at four levels", 156, isolation, ["process", "container"], ["gvisor"]],
  ]) {
    const [before, after] = stepTo(id, "phone", sentence), box = boxOf(after, tall);
    const small = { above: 56, below: 667 - held - FOOT_FADE };
    assert.deepEqual(after.lead, lead);
    assert.deepEqual(before.lead, [], "a lead is its own frame's");
    const rows = flowRows(before, after, parts(flowMarkup(id, { layout: "phone" })), tall, "settle");
    const shown = Object.keys(after.things).filter((key) => after.things[key].show);
    assert.equal(rows.rows.length, shown.length);
    let hidden = 0;
    for (const top of tops) {
      const at = stop(rows, 0.8899, small, top);
      for (const key of lead) assert.ok(whole(at(box(key)), small), `${id} ${key} from ${top}`);
      for (const key of shown) for (const edge of [small.above, small.below])
        assert.ok(!cutBy(edge)(at(box(key))), `${id} ${key} cut from ${top}`);
      // Wherever the reader stood, the stop also shows as much as fits of the rows under them.
      assert.ok(seen.every((key) => whole(at(box(key)), small)), `${id} from ${top}`);
      hidden += lead.some((key) => !whole(stop({ ...rows, lead: null }, 0.8899, small, top)(box(key)), small)) ? 1 : 0;
    }
    assert.ok(hidden > 0, `${id}: the step no longer needs its lead`);
  }
  // The two searches need no lead, and wherever the reader stood the page stops with what their sentences name whole.
  // Tool Search draws six of its hundred tools, so the three found show with the call and every other row of Tools.
  // MCP Loading's search brings only the saved tool, its result a step of its own.
  const held = ["run_command", "calendar_cancel", "calendar_create", "calendar_search", "expenses_file", "travel_book"];
  const tools = { ...Object.fromEntries([...held, "run_command_offered", "asked"].map((key) => [key, 44])), more: 34,
    finder: 62, caller: 62, groups: 170, search: 62, runSearch: 27 };
  const servers = { rowText: 32, rowCatalog: 32, rowArchive: 32, savedFind: 27, savedList: 27, textRunning: 26,
    catalogRunning: 26, archiveWaiting: 26, cUser: 48, cFind: 66 };
  for (const [id, sentence, foot, tall, named] of [
    ["discovery", "Three tools have it", 225, tools, [...held, "more", "runSearch"]],
    ["mcp-loading", "Tools searches the saved list and finds `find_receipt`", 156, servers, ["savedFind"]],
  ]) {
    const [before, after] = stepTo(id, "phone", sentence), box = boxOf(after, tall);
    const small = { above: 56, below: 667 - foot - FOOT_FADE };
    assert.deepEqual(after.lead, []);
    const rows = flowRows(before, after, parts(flowMarkup(id, { layout: "phone" })), tall, "settle");
    for (const top of tops) {
      const at = stop(rows, 0.8899, small, top);
      for (const key of named) assert.ok(whole(at(box(key)), small), `${id} ${key} from ${top}`);
    }
  }
  // It comes before the change's effect, where that would fit too, and stands with the change where the two fit.
  const [first, effect] = [[100, 200], [700, 900]];
  const split = { span: [-200, 900], end: effect, brings: [effect], lead: first, rows: [first, effect] };
  assert.deepEqual(rowsAim(split, room).aim, first);
  assert.deepEqual(rowsAim({ ...split, lead: null }, room).aim, effect);
  const near = { span: [300, 500], brings: [[300, 500]], lead: [40, 90], rows: [[40, 90], [96, 290], [300, 500]] };
  assert.deepEqual(rowsAim(near, room), { by: 40 - 68, aim: [40, 500] });
  assert.equal(rowsFocus({ ...near, lead: null }, room), null);
  // A lead names things its own frame shows, in either layout.
  const framesOf = (id, layout) => flowStages(id).flatMap(({ frames }, stage) =>
    Array.from({ length: frames }, (_, frame) => flowState(id, stage, frame, { layout })));
  const leads = ["caching", "isolation", "mcp-loading", "discovery"]
    .flatMap((id) => [...framesOf(id, "wide"), ...framesOf(id, "phone")]).filter(({ lead }) => lead.length);
  assert.equal(leads.length, 2 * 3);
  for (const { lead, things, caption } of leads) assert.ok(lead.every((key) => things[key]?.show), caption);
  // At 390x844 the room holds the summary's change, and stopped with the system prompt, which the step leaves as it
  // was, 9px under the header. It holds both now, and cuts no row.
  const [before, after] = stepTo("caching", "phone", "In request 5 the summary follows the system prompt");
  const rows = flowRows(before, after, parts(flowMarkup("caching", { layout: "phone" })), caching, "settle");
  const large = { above: 56, below: 844 - 186 - FOOT_FADE }, box = boxOf(after, caching);
  const shown = Object.keys(caching).filter((key) => after.things[key].show);
  const cut = (stopped, keys) => keys.some((key) => [large.above, large.below].some((edge) =>
    cutBy(edge)(stopped(box(key)))));
  for (const top of tops) {
    const at = stop(rows, 0.9345, large, top);
    for (const key of ["system", "summary"]) assert.ok(whole(at(box(key)), large), `${key} from ${top}`);
    assert.ok(!cut(at, shown), `a row cut from ${top}`);
  }
  assert.ok(tops.some((top) => cut(stop({ ...rows, lead: null }, 0.9345, large, top), ["system"])));
});

test("however a step is reached, the page shows that step's own change, and not what a step back undid", () => {
  // Back into Streaming's ninth step on a phone, the page stood on the parts the tenth had lit, 800px over the event
  // the ninth's sentence names. It goes where Next into the step goes: to the change from the frame before it. The
  // first frame has none before it, and shows what the step changes.
  const flow = read("flow.mjs");
  assert.match(flow, /const rows = follows \? followRows\(prior\(\) \|\| before, mode, own\) : \{ wait: 0 \};/);
  // `prior` reads the frame the step has reached, so the step sets it first; the slider's release asks the same.
  const go = flow.slice(flow.indexOf("  function go(toStage, toFrame, mode"));
  assert.ok(go.indexOf("frame = toFrame;") < go.indexOf("followRows(prior() || before"));
  assert.match(flow, /const earlier = prior\(\);\n {4}if \(earlier\) followRows\(earlier, "jump"\);/);
  // The held foot marks the number that change is of. Back into a step, it marked a number that the next step had
  // changed, beside a sentence on the one this step changes, as Retries' third step waits two seconds and its fourth
  // sends attempt 2.
  assert.match(flow, /const since = prior\(\) \|\| painted;\n {6}tally\.innerHTML = tallyLine\(scene, state,/);
  const numbers = (from, to) => Object.keys(to.metrics).filter((key) => from.metrics[key][0] !== to.metrics[key][0]);
  const tries = flowStages("retries").flatMap(({ frames: count }, stage) =>
    Array.from({ length: count }, (_, frame) => flowState("retries", stage, frame, { layout: "phone" })));
  const waits = tries.findIndex(({ caption }) => caption.startsWith("A rate limit clears with time"));
  assert.deepEqual([numbers(tries[waits - 1], tries[waits]), numbers(tries[waits + 1], tries[waits])],
    [["slept"], ["attempt"]]);
  // The two stops differ: what the tenth step changes stands far over the ninth's event.
  const [before, after] = stepTo("stream", "phone", "`data: [DONE]` says the whole response has arrived");
  const frames = flowStages("stream").flatMap(({ frames: count }, stage) =>
    Array.from({ length: count }, (_, frame) => flowState("stream", stage, frame, { layout: "phone" })));
  const undone = frames[frames.findIndex((state) => state.caption === after.caption) + 1];
  const place = parts(flowMarkup("stream", { layout: "phone" }));
  const each = Object.fromEntries(Object.keys(after.things).map((key) => [key, 40]));
  const small = { above: 56, below: 667 - 186 - FOOT_FADE };
  const event = (from) =>
    stop(flowRows(from, after, place, each, "jump"), 0.8899, small, 100)(boxOf(after, each)("done"));
  assert.ok(whole(event(before), small));
  assert.ok(!whole(event(undone), small));
});
