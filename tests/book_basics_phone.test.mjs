// The phone layouts of the first stage's figures: Message History, System Prompt, Tools & Execution, The Agent Loop
// and Streaming. Each keeps its wide frames; its panels stand under the overview, its rows folded, never shrunk.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { flowMarkup, flowState, flowTimeline } from "../book/learn/flow.mjs";
import { flowRows } from "../book/learn/flow-motion.mjs";
import { rowsFocus, stageZoom } from "../book/learn/timeline.mjs";

const css = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");
const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decode = (text) => text.replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity);
const ROW = /data-thing="(\w+)">([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g;
const rows = (id, layout) => Object.fromEntries([...flowMarkup(id, layout).matchAll(ROW)].map(([, key, row]) => [key, row]));
const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
// A row's lines, column by column: a message's or an entry's, then, in Streaming, what Model Client has.
const column = (row, name) => [...(row.split(`class="${name}">`)[1] ?? "").split("</span></span>")[0]
  .matchAll(/<span(?: class="is-added")?>([^<]*)/g)].map(([, line]) => decode(line));
const lines = (row) => [...column(row, "flow-said-lines"), ...column(row, "flow-has")];
const joined = (list) => list.map((line) => line.trim()).join(" ").replace(/\s+/g, " ");
// How tall a row stands on a phone (tools-walkthrough.css): its role, name or data: 20 over lines 18 apart, in 4px of
// padding top and bottom, 2px apart, and in Streaming the 4px over what Model Client has; Streaming’s head, two names.
const heightOf = (row) => {
  if (row.includes("is-head")) return 46;
  if (row.includes("is-stream")) return 36 + 18 * lines(row).length;
  return 30 + 18 * lines(row).length;
};
// Each figure's panels, top to bottom.
const FIGURES = {
  messages: ["detailSession", "detailContext"],
  // Context first: the rule frame 1 names stood under an empty Session, out of view at 390x844 (R16).
  system: ["detailContext", "detailSession"],
  tools: ["detailTools", "detailContext"],
  // What the Loop holds stands between its steps and Context, so a call, Tools and the step that runs it show in one
  // screen, and the page stays where it is while they run.
  loop: ["detailLoop", "detailHeld", "detailContext"],
  // What the Loop holds first, near the Loop: its text, and at the end the call (R22).
  stream: ["detailHeld", "detailWire"],
};

test("on a phone the first stage's figures stand their panels under the overview, their rows folded at 33", () => {
  assert.match(css, /\.flow\[data-layout="phone"\]:is\(\[data-flow="messages"\], \[data-flow="system"\], \[data-flow="tools"\], \[data-flow="loop"\],\n {2}\[data-flow="stream"\]\) \.flow-stage \{\n {2}--row-width: 312px;/);
  const phone = { layout: "phone" };
  for (const [id, panels] of Object.entries(FIGURES)) {
    const html = flowMarkup(id, phone);
    const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1)
      .map(Number);
    // A 360px screen's card leaves its stage 269 wide, a 390px one's 299: the stage stands whole in either.
    const zoom = stageZoom(299, width, true);
    assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${id}: ${width}`);
    const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
    const box = (part) => boxes.find((each) => each.id === part).box;
    // The Loop's steps stand inside its panel; every other part is the overview, over the panels.
    const inside = (part) => panels.some((panel) => {
      const [x, y, w, h] = box(panel), [px, py, pw, ph] = box(part);
      return part !== panel && px >= x && py >= y && px + pw <= x + w && py + ph <= y + h;
    });
    const overview = boxes.filter((each) => !panels.includes(each.id) && !inside(each.id));
    const tops = panels.map((part) => box(part)[1]);
    assert.deepEqual(tops, [...tops].sort((a, b) => a - b), id);
    assert.ok(tops[0] > Math.max(...overview.map(({ box: [, y, , h] }) => y + h)), id);
    for (const part of panels) assert.deepEqual([box(part)[0], box(part)[2]], [4, 328], id);
    assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height, id);
    // A row holds what it holds on a desktop, folded at 33 characters, a line it continues indented: the same words,
    // only where they break moved.
    const [desk, small] = [rows(id), rows(id, phone)];
    assert.deepEqual(Object.keys(small), Object.keys(desk), id);
    const heights = {};
    for (const [key, row] of Object.entries(small)) {
      for (const name of ["flow-said-lines", "flow-has"])
        assert.equal(joined(column(row, name)), joined(column(desk[key], name)), `${id} ${key}`);
      for (const line of lines(row)) assert.ok(line.length <= 33, `${id} ${key}: ${line}`);
      heights[key] = heightOf(row);
    }
    const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
    const plan = flowTimeline(id);
    const at = (to, layout) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout });
    };
    // The first frame is not followed: System Prompt's rule stands in the first panel, at once under the overview, and
    // the second says it holds nothing yet.
    const [, top, , tall] = box(panels[0]);
    const shown = Object.entries(at(0, "phone").things).filter(([key, thing]) => thing.show && !key.startsWith("bare_"));
    if (id === "system") for (const [key, { at: [, y] }] of shown) {
      assert.ok(y - heights[key] / 2 >= top && y + heights[key] / 2 <= top + tall, `${id} ${key}`);
    }
    for (let to = 0; to <= plan.end; to++) {
      // The same frames as the wide layout: each caption, part and thing as it is there; only where it stands differs.
      const [wide, after] = [at(to), at(to, "phone")];
      const frame = ({ caption, hide, off, down, active, about, metrics, tag }) =>
        [caption, hide, off, down, active, about, metrics, tag];
      assert.deepEqual(frame(after), frame(wide), `${id} ${to}`);
      for (const [key, thing] of Object.entries(after.things)) {
        assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${id} ${to} ${key}`);
        const [x, y] = thing.at;
        if (thing.show) assert.ok(x - 156 >= 0 && x + 156 <= width && y <= height, `${id} ${to} ${key}`);
      }
      if (to === 0) continue;
      // What a step marks stands in the room the held foot leaves (rowsFocus): at 360x780, under the 56px header and
      // over a foot of 143 and its 16px fade, and at 390x844, wherever the reader stood.
      const before = at(to - 1, "phone");
      const span = flowRows(before, after, { boxes, lanes }, heights);
      const look = (state, key) =>
        JSON.stringify([state.things[key].show, state.things[key].is, state.active.includes(key)]);
      const marked = Object.keys(after.things).filter((key) => after.things[key].show
        && look(before, key) !== look(after, key)
        && (after.things[key].is || after.active.includes(key) || after.about.includes(key)));
      for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
        for (const top of [-800, -600, -400, -200, 0, 150, 300, 450]) {
          const screen = ([a, b]) => [top + a * scale, top + b * scale];
          const by = span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
            adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks),
            brings: span.brings && span.brings.map(screen),
            shown: span.shown && span.shown.map(screen) }, { above: 56, below });
          for (const key of marked) {
            const [, y] = after.things[key].at;
            const [low, high] = screen([y - heights[key] / 2, y + heights[key] / 2]).map((edge) => edge - (by ?? 0));
            assert.ok(low >= 56 - 1 && high <= below + 1, `${id} ${to} ${key} from ${top}: ${low}–${high}`);
          }
        }
      }
    }
  }
});

test("on a phone The Agent Loop goes back up to its Loop panel as a request is built again", () => {
  // A batch lands in Context, a screen under the Loop's steps: in the frames after it, 07/13 and 11/13, the lines and
  // steps they light, "again" and Build the request, then Ask the model, stood far above, and nothing in view changed
  // (R21-A).
  // Each names the Loop's panel (`about`): wherever the reader stood before the frame that adds the batch, once the
  // page has followed that frame, it goes up to the whole panel, at 360x780 and at 390x844; and stepping through from
  // where the figure first comes to rest, its card's top anywhere from the header down to where the page's own stop
  // leaves it, its stage 87 under that, the page goes there by less than 600px.
  const id = "loop", phone = { layout: "phone" };
  const html = flowMarkup(id, phone);
  const width = Number(html.match(/class="flow-stage[^"]*" style="width:(\d+)px/)[1]);
  const zoom = stageZoom(299, width, true);
  const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
  const heights = Object.fromEntries(Object.entries(rows(id, phone)).map(([key, row]) => [key, heightOf(row)]));
  const plan = flowTimeline(id);
  const at = (to) => {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    return flowState(id, stage, to - plan.offsets[stage], phone);
  };
  const [, panelTop, , panelHeight] = boxes.find((each) => each.id === "detailLoop").box;
  // How far the page goes for frame `to` from where the stage's top stands on the screen (rowsFocus, as flow.mjs
  // followRows gives it the span, the end, what the frame brings into view and what it marks).
  const follow = (to, top, scale, below) => {
    const span = flowRows(at(to - 1), at(to), { boxes, lanes }, heights);
    const screen = ([a, b]) => [top + a * scale, top + b * scale];
    return (span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
      adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks),
      brings: span.brings && span.brings.map(screen),
      shown: span.shown && span.shown.map(screen) }, { above: 56, below })) ?? 0;
  };
  const goes = [[6, "Loop builds request 2: everything in request 1, plus that batch.", ["stepBuild"]],
    [10, "Request 3 carries both batches, and Loop asks once more.", ["stepBuild", "stepAsk"]]];
  for (const [to, caption, steps] of goes) {
    const after = at(to);
    assert.equal(after.caption, caption);
    assert.deepEqual(after.about, ["detailLoop"]);
    assert.ok(["again", ...steps].every((key) => after.active.includes(key)), caption);
    assert.ok(Object.values(at(to - 1).things).some((thing) => thing.is === "is-new"), caption);
    for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
      const inView = (top, by) => [panelTop, panelTop + panelHeight].map((edge) => top + edge * scale - by)
        .every((edge) => edge >= 56 - 1 && edge <= below + 1);
      for (let start = -1600; start <= 400; start += 50) {
        const top = start - follow(to - 1, start, scale, below);
        assert.ok(inView(top, follow(to, top, scale, below)), `${to} from ${start}`);
      }
      for (const card of [56, 80, 104, 128]) {
        let top = card + 87;
        for (let step = 1; step < to; step++) top -= follow(step, top, scale, below);
        const by = follow(to, top, scale, below);
        assert.ok(Math.abs(by) < 600 && inView(top, by), `${to} from a card at ${card}: ${by}`);
      }
    }
  }
});
