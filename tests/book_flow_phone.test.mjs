// The phone layouts of the flow figures whose panels hold sentences: Evolve a program, Skills, Saved facts, Tool
// search and Sessions. At 390px their wide stages scrolled inside the card and cut their rows at its right edge.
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
const plain = (row) => decode(row.replace(/<[^>]+>/g, "")).replace(/\s+/g, "");
const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
const SAID = /<span(?: class="is-added")?>([\s\S]*?)<\/span>(?=<span|<\/span>)/g;
// The lines of a row the phone folds: a message's or an entry's, or a program's code, face by face.
const saidLines = (row) => [...(row.split('class="flow-said-lines">')[1] ?? "").matchAll(SAID)]
  .map(([, line]) => decode(line.replace(/<[^>]+>/g, "")));
const codeLines = (row) => {
  if (row.startsWith('<div class="flow-line is-code">')) return [...row.matchAll(/<span>([\s\S]*?)<\/span>(?=<span>|<\/div>)/g)]
    .map(([, line]) => decode(line.replace(/<[^>]+>/g, "")));
  if (!row.startsWith('<div class="flow-evolve-code')) return [];
  return row.split('<span class="flow-face">').slice(1).flatMap((face) => decode(face.replace(/<[^>]+>/g, "")).split("\n"));
};
// How tall a row stands (tools-walkthrough.css): a message or an entry 30 for its role or name and 18 a line; the
// program 16 and 18 a line; its changed lines 18 each; a count or an archived program 48; an empty row 34, or 48 on
// two lines; the pills 27; the program's line of who made it 19; a message of Sessions 34, or 52 on its way, the part
// it comes from over it; its saved file 40 and the note that Context is cleared 22.
const heightOf = (row) => {
  if (row.includes("flow-said-lines")) return 30 + 18 * saidLines(row).length;
  if (row.startsWith('<div class="flow-line is-code">')) return 16 + 18 * codeLines(row).length;
  const lines = row.match(/^<div class="flow-evolve-code is-(two|three)"/);
  if (lines) return 18 * { two: 2, three: 3 }[lines[1]];
  if (/^<div class="flow-line is-passage is-(count|kept)"/.test(row) || row.includes("is-empty is-wrapped")) return 48;
  if (row.includes("is-empty")) return 34;
  if (row.includes("flow-pill")) return 27;
  if (row.includes("flow-evolve-who")) return 19;
  if (row.includes("flow-origin")) return 52;
  if (row.startsWith('<div class="flow-line">')) return 34;
  if (row.includes("session-file")) return 40;
  if (row.includes("flow-none")) return 22;
  throw new Error(`no height for ${row.slice(0, 80)}`);
};
// Each figure's panels, top to bottom; the panels that stand in the place of another share its top. A message's line
// fits 33 characters, set at 15px where one stands 9 wide in a row 312 wide; the program's 38, set at 13px.
const FIGURES = {
  evolve: { panels: ["detailSearch", "detailArchive"], columns: 38 },
  skills: { panels: ["detailFiles", "detailContext"], columns: 33 },
  memory: { panels: ["detailMemory", "detailFirst", "detailSecond"], instead: { detailLater: "detailFirst" }, columns: 33 },
  discovery: { panels: ["offered", "said", "held"], columns: 33 },
  // Sessions' messages keep their one line beside their role: 22 characters at 9 wide after a role 80 wide.
  sessions: { panels: ["detailMemory", "detailStore"], columns: 0, beside: 22 },
};

test("on a phone Evolve, Skills, Saved facts, Tool search and Sessions stand their panels under the overview", () => {
  assert.match(css, /:is\(\[data-flow="memory"\], \[data-flow="skills"\], \[data-flow="discovery"\]\) \.flow-stage \{\n {2}--row-width: 312px;/);
  assert.match(css, /\[data-flow="evolve"\]\[data-layout="phone"\] \.flow-stage \{ --row-width: 312px; \}/);
  assert.match(css, /\[data-flow="sessions"\]\[data-layout="phone"\] \.flow-stage \{ --row-width: 312px; \}/);
  const phone = { layout: "phone" };
  for (const [id, { panels, instead = {}, columns, beside = 0 }] of Object.entries(FIGURES)) {
    const html = flowMarkup(id, phone);
    const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1)
      .map(Number);
    // A 360px screen's card leaves its stage 269 wide, a 390px one's 299: the stage stands whole in either, so nothing
    // scrolls sideways and no word stands cut at the view's edge.
    const zoom = stageZoom(299, width, true);
    assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${id}: ${width}`);
    // The panels, 328 wide, stand under the overview one under another, and the stage ends with the lowest.
    const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
    const box = (part) => boxes.find((each) => each.id === part).box;
    const overview = boxes.filter((each) => !panels.includes(each.id) && !(each.id in instead));
    const tops = panels.map((part) => box(part)[1]);
    assert.deepEqual(tops, [...tops].sort((a, b) => a - b), id);
    assert.ok(tops[0] > Math.max(0, ...overview.map(({ box: [, y, , h] }) => y + h)), id);
    for (const part of [...panels, ...Object.keys(instead)]) assert.deepEqual([box(part)[0], box(part)[2]], [4, 328], id);
    for (const [part, of] of Object.entries(instead)) assert.equal(box(part)[1], box(of)[1], `${id} ${part}`);
    assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height, id);
    // A row holds what it holds on a desktop, folded: the same characters, only its spaces moved, and the dot that
    // joins two parts on one line gone where a phone stands them on lines of their own; no line past the row's
    // columns.
    const [desk, small] = [rows(id), rows(id, phone)];
    assert.deepEqual(Object.keys(small), Object.keys(desk), id);
    const heights = {};
    for (const [key, row] of Object.entries(small)) {
      assert.equal(plain(row).replace(/·/g, ""), plain(desk[key]).replace(/·/g, ""), `${id} ${key}`);
      for (const line of [...saidLines(row), ...codeLines(row)]) assert.ok(line.length <= columns, `${id} ${key}: ${line}`);
      const words = beside && row.match(/<\/span><span>([^<]*)<\/span><\/div>/);
      if (words) assert.ok(decode(words[1]).length <= beside, `${id} ${key}: ${words[1]}`);
      heights[key] = heightOf(row);
    }
    const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
    const plan = flowTimeline(id);
    const at = (to, layout) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout });
    };
    for (let to = 0; to <= plan.end; to++) {
      // The same frames as the wide layout: each caption, part and thing as it is there; only where it stands differs.
      const [wide, after] = [at(to), at(to, "phone")];
      const frame = ({ caption, hide, off, down, active, about, metrics, tag }) =>
        [caption, hide, off, down, active, about, metrics, tag];
      assert.deepEqual(frame(after), frame(wide), `${id} ${to}`);
      assert.deepEqual(Object.keys(after.things), Object.keys(wide.things), `${id} ${to}`);
      for (const [key, thing] of Object.entries(after.things)) {
        assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${id} ${to} ${key}`);
        const [x, y] = thing.at, half = small[key].startsWith('<div class="flow-line') ? 156 : 0;
        if (thing.show) assert.ok(x - half >= 0 && x + half <= width && y <= height, `${id} ${to} ${key}`);
      }
      if (to === 0) continue;
      // What a step marks stands in the room the held foot leaves (rowsFocus): at 360x780, under the 56px header and
      // over a foot of 143 and its 16px fade, and at 390x844. Wherever the reader stood, the page ends with each row
      // the step marks in that room: one that appears, takes a mark or is lit.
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
            marks: span.marks && screen(span.marks) }, { above: 56, below });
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
