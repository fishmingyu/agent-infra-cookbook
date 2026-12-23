// The phone layouts of Retrieval, Context Compaction, Prompt Caching and Prompt Injection. Each keeps its wide frames;
// its overview narrows to a stage 336 wide, its panels stand under it, and its rows fold, never shrink.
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
const rows = (id, layout) =>
  Object.fromEntries([...flowMarkup(id, layout).matchAll(ROW)].map(([, key, row]) => [key, row]));
const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
const plain = (row) => decode(row.replace(/<[^>]+>/g, "")).replace(/\s+/g, "");
// A row's lines, as flow.mjs broke them: the spans of its `flow-said-lines`, each a line, marks inside it included;
// or a row of one line, its text beside its head.
const text = (line) => decode(line.replace(/<[^>]+>/g, ""));
const lines = (row) => {
  if (row.includes('class="flow-said-lines">'))
    return row.split('class="flow-said-lines">')[1].split("</span></span>")[0].split(/<\/span><span>/).map(text);
  const one = row.match(new RegExp(String.raw`^<div class="flow-line[^"]*">`
    + String.raw`<span class="(?:player-chip|flow-source)[^"]*">[^<]*</span><span>(.*?)</span>`));
  return one ? [text(one[1])] : [];
};
// How tall a thing stands on a phone (tools-walkthrough.css): a row its role's chip, 20, or a name, 17, over lines 18
// apart, in 4px of padding top and bottom, 2px apart; a stored message or an empty row 32; a score 22; and Prompt
// Injection's cards and pills as the Sandbox lesson draws them.
const heightOf = (row) => {
  if (row.includes("flow-said-lines")) return (row.includes('"flow-source"') ? 27 : 30) + 18 * lines(row).length;
  if (row.startsWith('<div class="flow-line')) return 32;
  if (row.includes("is-score")) return 22;
  if (row.startsWith('<div class="flow-card is-page"')) return 50;
  if (row.startsWith('<div class="flow-card is-call"')) return row.includes("example.com") ? 71 : 52;
  if (row.startsWith('<div class="flow-card"')) return 75;
  if (row.includes("flow-pill")) return 27;
  if (row.includes("flow-idle")) return 22;
  if (row.includes("flow-say")) return 0;
  throw new Error(`no height for ${row.slice(0, 80)}`);
};
// Each figure's panels, top to bottom.
const FIGURES = {
  retrieval: ["detailMemory", "detailContext"],
  compaction: ["detailContext", "detailSession"],
  caching: ["detailRequest"],
  injection: ["context"],
};

test("on a phone Retrieval, Compaction, Caching and Injection stand panels under the overview, rows at 34", () => {
  assert.match(css, new RegExp(String.raw`:is\(\[data-flow="retrieval"\], \[data-flow="compaction"\], `
    + String.raw`\[data-flow="caching"\],\n {2}\[data-flow="injection"\]\)\[data-layout="phone"\]\n {2}`
    + String.raw`\.flow-stage \{ --row-width: 292px; \}`));
  const phone = { layout: "phone" };
  for (const [id, panels] of Object.entries(FIGURES)) {
    const html = flowMarkup(id, phone);
    const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1)
      .map(Number);
    // A 360px screen's card leaves its stage 269 wide, a 390px one's 299: the stage stands whole in either.
    const zoom = stageZoom(299, width, true);
    assert.ok(width === 336 && width * 0.8 <= 269 && width * zoom <= 299, `${id}: ${width}`);
    // The panels, 312 wide, stand under the overview one under another, and the stage ends with the lowest.
    const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
    const box = (part) => boxes.find((each) => each.id === part).box;
    const overview = boxes.filter((each) => !panels.includes(each.id));
    const tops = panels.map((part) => box(part)[1]);
    assert.deepEqual(tops, [...tops].sort((a, b) => a - b), id);
    assert.ok(tops[0] > Math.max(...overview.map(({ box: [, y, , h] }) => y + h)), id);
    for (const part of panels) assert.deepEqual([box(part)[0], box(part)[2]], [12, 312], id);
    assert.ok(overview.every(({ box: [x, , w] }) => x >= 0 && x + w <= width), id);
    assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height, id);
    // A row holds what it holds on a desktop, folded at 34 characters, a line it continues indented: the same
    // characters, only its spaces moved.
    const [desk, small] = [rows(id), rows(id, phone)];
    assert.deepEqual(Object.keys(small), Object.keys(desk), id);
    const heights = {};
    for (const [key, row] of Object.entries(small)) {
      assert.equal(plain(row), plain(desk[key]), `${id} ${key}`);
      for (const line of lines(row)) assert.ok(line.length <= 34, `${id} ${key}: ${line}`);
      // A line that goes on from the one before is indented; any other starts a line of the wide row.
      for (const line of lines(row).filter((each) => !each.startsWith("  ")))
        assert.ok(lines(desk[key]).some((wide) => wide.startsWith(line)), `${id} ${key}: ${line}`);
      heights[key] = heightOf(row);
    }
    const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)]
      .map(([, lane, d]) => ({ id: lane, d }));
    const plan = flowTimeline(id);
    const at = (to, layout) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout });
    };
    for (let to = 0; to <= plan.end; to++) {
      // The same frames as the wide layout: each caption, part and thing as it is there; only where it stands differs.
      const [wide, after] = [at(to), at(to, "phone")];
      const frame = ({ caption, gate, hide, off, down, active, about, metrics, tag }) =>
        [caption, gate, hide, off, down, active, about, metrics, tag];
      assert.deepEqual(frame(after), frame(wide), `${id} ${to}`);
      assert.deepEqual(Object.keys(after.things), Object.keys(wide.things), `${id} ${to}`);
      for (const [key, thing] of Object.entries(after.things)) {
        assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${id} ${to} ${key}`);
        const [x, y] = thing.at, half = small[key].startsWith('<div class="flow-line') ? 146 : 0;
        if (thing.show) assert.ok(x - half >= 0 && x + half <= width && y <= height, `${id} ${to} ${key}`);
      }
      if (to === 0) continue;
      // What a step marks stands in the room the held foot leaves (rowsFocus): at 360x780, under the 56px header and
      // over a foot of 143 and its 16px fade, and at 390x844, wherever the reader stood. Prompt Caching marks every
      // part of each request it sends, more than a screen holds: there the page shows the request from its start,
      // the first part the sentence names.
      const before = at(to - 1, "phone");
      const span = flowRows(before, after, { boxes, lanes }, heights);
      const look = (state, key) =>
        JSON.stringify([state.things[key].show, state.things[key].is, state.active.includes(key)]);
      const marked = Object.keys(after.things).filter((key) => after.things[key].show
        && look(before, key) !== look(after, key)
        && (after.things[key].is || after.active.includes(key) || after.about.includes(key)));
      const tall = (keys) => Math.max(...keys.map((key) => after.things[key].at[1] + heights[key] / 2))
        - Math.min(...keys.map((key) => after.things[key].at[1] - heights[key] / 2));
      for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
        const fits = tall(marked) * scale <= below - 56;
        const kept = fits ? marked : [marked.sort((a, b) => after.things[a].at[1] - after.things[b].at[1])[0]];
        if (!fits) assert.equal(id, "caching", `${id} ${to}: ${marked.join(" ")}`);
        for (const top of [-800, -600, -400, -200, 0, 150, 300, 450]) {
          const screen = ([a, b]) => [top + a * scale, top + b * scale];
          const by = span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
            marks: span.marks && screen(span.marks) }, { above: 56, below });
          for (const key of kept) {
            const [, y] = after.things[key].at;
            const [low, high] = screen([y - heights[key] / 2, y + heights[key] / 2]).map((edge) => edge - (by ?? 0));
            assert.ok(low >= 56 - 1 && high <= below + 1, `${id} ${to} ${key} from ${top}: ${low}–${high}`);
          }
        }
      }
    }
  }
});
