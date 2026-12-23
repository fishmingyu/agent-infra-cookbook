// The phone layouts of Agent Coordination and of Planning's plan mode, flow figures whose panels hold the rows of a
// Board, and of a rule and a workspace. At 390px their wide stages would show a panel's rows cut at the card's right edge; a phone
// stands the panels under the overview, with the same frames.
import assert from "node:assert/strict";
import test from "node:test";

import { flowMarkup, flowState, flowTimeline } from "../book/learn/flow.mjs";
import { flowRows } from "../book/learn/flow-motion.mjs";
import { rowsFocus, stageZoom } from "../book/learn/timeline.mjs";

const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decode = (text) => text.replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity);
const ROW = /data-thing="(\w+)">([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g;
const rows = (id, layout) => Object.fromEntries([...flowMarkup(id, layout).matchAll(ROW)].map(([, key, row]) => [key, row.trim()]));
const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
const SAID = /<span(?: class="is-added")?>([\s\S]*?)<\/span>(?=<span|<\/span>)/g;
const saidLines = (row) => [...(row.split('class="flow-said-lines">')[1] ?? "").matchAll(SAID)]
  .map(([, line]) => decode(line.replace(/<[^>]+>/g, "")));
// How tall a row stands (tools-walkthrough.css): a row with a name over its lines 30 and 18 a line; a card 92; a row
// of a table, a line of text or an empty panel's note 34; a table's names 24; a cell 26; a pill 27; a file's name 19,
// and a line of it 19 for each line it wraps to, as its style says.
const heightOf = (row) => {
  if (row.includes("flow-said-lines")) return 30 + 18 * saidLines(row).length;
  if (row.startsWith('<div class="flow-code is-file"')) return 19;
  const code = row.match(/^<div class="flow-code" style="height:(\d+)px"/);
  if (code) return Number(code[1]);
  if (row.includes("is-card")) return 92;
  if (row.includes("is-head")) return 24;
  if (/^<div class="flow-line (is-cells|is-text|is-empty)/.test(row)) return 34;
  if (row.startsWith('<span class="flow-cell')) return 26;
  if (row.includes("flow-pill")) return 27;
  throw new Error(`no height for ${row.slice(0, 80)}`);
};
// Each figure's panels, top to bottom, and the names a card gives its lines, which the wide table has over its columns.
const FIGURES = { coordination: { panels: ["detailTasks", "detailReport"], names: ["owner", "status"] },
  planning: { panels: ["rulePanel", "filesPanel"], names: ["check", "call"] } };

test("on a phone Agent Coordination and Plan mode stand their panels under the overview, a row of a table a card", () => {
  const phone = { layout: "phone" };
  for (const [id, { panels, names: cardNames }] of Object.entries(FIGURES)) {
    const html = flowMarkup(id, phone);
    const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1).map(Number);
    // A 360px screen's card leaves its stage 269 wide, a 390px one's 299: the stage stands whole in either.
    const zoom = stageZoom(299, width, true);
    assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${id}: ${width}`);
    // The panels, 328 wide, stand under the overview one under another, and the stage ends with the lowest.
    const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
    const box = (part) => boxes.find((each) => each.id === part).box;
    const overview = boxes.filter((each) => !panels.includes(each.id));
    const tops = panels.map((part) => box(part)[1]);
    assert.deepEqual(tops, [...tops].sort((a, b) => a - b), id);
    assert.ok(tops[0] > Math.max(...overview.map(({ box: [, y, , h] }) => y + h)), id);
    for (const part of panels) assert.deepEqual([box(part)[0], box(part)[2]], [4, 328], id);
    assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height, id);
    // A row holds what it holds on a desktop: the same words, a card adding the names its columns had over them, and
    // no line past the row's 33 characters at 15px, or a file's 32 at 13px after its number.
    const [desk, small] = [rows(id), rows(id, phone)];
    const words = (row) => decode(row.replace(/<[^>]+>/g, " ")).split(/\s+/).filter(Boolean);
    const heights = {};
    for (const [key, row] of Object.entries(small)) {
      const names = row.includes("is-card") ? cardNames : [];
      assert.deepEqual(words(row).filter((word) => !names.includes(word)), words(desk[key]), `${id} ${key}`);
      for (const line of saidLines(row)) assert.ok(line.length <= 33, `${id} ${key}: ${line}`);
      const code = row.match(/^<div class="flow-code[^>]*><span class="flow-ln">[^<]*<\/span><span>([\s\S]*?)<\/span>/);
      if (code) for (const line of decode(code[1]).split("\n")) assert.ok(line.length <= 32, `${id} ${key}: ${line}`);
      heights[key] = heightOf(row);
    }
    // A table's names stand over its columns on a desktop; on a phone each card names its own.
    assert.deepEqual(Object.keys(desk).filter((key) => !(key in small)), ["head"]);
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
