// The phone layouts of Shared State, of Planning's plan mode and of Agent Teams, flow figures whose boxes hold the rows
// of a report and what its clerks read, of a rule and a workspace, and of each member's Session. At 390px their wide
// stages would show a box's rows cut at the card's right edge; a phone stands the boxes one under another, under the
// overview where a figure has one, with the same frames.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { MOTION } from "../book/learn/figure-motion.mjs";
import { flowMarkup, flowMotionPlan, flowState, flowTimeline } from "../book/learn/flow.mjs";
import { flowRows } from "../book/learn/flow-motion.mjs";
import { rowsFocus, stageZoom } from "../book/learn/timeline.mjs";

const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decode = (text) => text.replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity);
const ROW = /data-thing="(\w+)"(?: data-of="\w+")?>([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g;
const rows = (id, layout) => Object.fromEntries([...flowMarkup(id, layout).matchAll(ROW)].map(([, key, row]) => [key, row.trim()]));
const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
const SAID = /<span(?: class="is-added")?>([\s\S]*?)<\/span>(?=<span|<\/span>)/g;
const saidLines = (row) => [...(row.split('class="flow-said-lines">')[1] ?? "").matchAll(SAID)]
  .map(([, line]) => decode(line.replace(/<[^>]+>/g, "")));
// How tall a row stands (tools-walkthrough.css): a row with a name over its lines 30 and 18 a line, and Agent Teams'
// folded row, with no name, 8 and 18 a line; a card 92, or 84 for a task of Agent Teams', whose owner and status
// share a line with its result under it; a row of a table, a line of text or an empty panel's note 34; a table's
// names 24; a cell 26, and 22 where it holds a result; a pill 27; "idle" or "stopped" in a teammate's box 20; a
// file's name 19, and a line of it 19 for each line it wraps to, as its style says.
const heightOf = (row, id) => {
  if (row.includes("is-folded")) return 8 + 18 * saidLines(row).length;
  if (row.includes("flow-said-lines")) return 30 + 18 * saidLines(row).length;
  if (row.startsWith('<span class="team-state">')) return 20;
  if (row.startsWith('<div class="flow-code is-file"')) return 19;
  const code = row.match(/^<div class="flow-code" style="height:(\d+)px"/);
  if (code) return Number(code[1]);
  if (row.startsWith('<span class="flow-mode"')) return 20;
  if (row.includes("is-card")) return id === "teams" ? 84 : 92;
  if (row.includes("is-head")) return 24;
  if (/^<div class="flow-line (is-cells|is-text|is-empty)/.test(row)) return 34;
  if (row.startsWith('<span class="flow-cell')) return row.includes("is-words") ? 22 : 26;
  if (row.includes("flow-pill")) return 27;
  throw new Error(`no height for ${row.slice(0, 80)}`);
};
// Each figure's panels, top to bottom, and the names a card gives its lines, which the wide table has over its columns.
// Shared State has no overview: the report stands between its two clerks, in the file or in the Board, which take
// turns in one place, and no row of it is a card.
const FIGURES = { coordination: { panels: ["travel", "file", "board", "meals"], names: [] },
  // Plan mode's files stand first, so that the refusal that leaves report_export.py as it was, and Ada's approval of
  // plan.md, show the file (R17-C1); the rules' panel stands under them.
  "plan-mode": { panels: ["planPanel", "modulePanel", "rulePanel"], names: ["check", "call"] },
  // Agent Teams' list, which every step reads or changes, stands over the members, and their Sessions under them.
  teams: { panels: ["checkerSession", "drafterSession", "leadSession"], names: ["owner", "status", "needs"] } };

test("on a phone Shared State, Plan mode and Agent Teams stand their panels one under another, a table's row a card",
  () => {
  const phone = { layout: "phone" };
  for (const [id, { panels, names: cardNames }] of Object.entries(FIGURES)) {
    const html = flowMarkup(id, phone);
    const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1).map(Number);
    // A 360px screen's card leaves its stage 269 wide, a 390px one's 299: the stage stands whole in either.
    const zoom = stageZoom(299, width, true);
    assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${id}: ${width}`);
    // The panels, 328 wide, stand one under another, under the overview, and the stage ends with the lowest.
    const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
    const box = (part) => boxes.find((each) => each.id === part).box;
    const overview = boxes.filter((each) => !panels.includes(each.id));
    const tops = panels.map((part) => box(part)[1]);
    if (id === "coordination") assert.deepEqual(box("file"), box("board"));
    // Agent Teams' teammates share one place (flow.mjs `shares`), each row of theirs hidden with its Session.
    const shared = id === "teams" ? ["checkerSession", "drafterSession"] : [];
    if (shared.length) {
      assert.deepEqual(box(shared[0]), box(shared[1]));
      const of = (key) => shared.find((part) => RegExp(`^${part.replace("Session", "(\\d|Waits)$")}`).test(key));
      for (const key of Object.keys(rows(id, phone)).filter(of))
        assert.ok(html.includes(`data-thing="${key}" data-of="${of(key)}"`), key);
    }
    assert.deepEqual(tops, [...tops].sort((a, b) => a - b), id);
    assert.ok(tops[0] > Math.max(...overview.map(({ box: [, y, , h] }) => y + h)), id);
    for (const part of panels) assert.deepEqual([box(part)[0], box(part)[2]], [4, 328], id);
    assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height, id);
    // A row holds what it holds on a desktop: the same words, a card adding the names its columns had over them, and
    // no line past the row's 33 characters at 15px, or a file's 34 at 13px after its number, which a character under 8
    // wide stands whole in: so plan.md's first line takes three lines, and Ada and the plan fit one screen. A folded
    // row, in the sans at 13px, holds 48: its longest, of 47, takes 265 of the 288 between its paddings.
    const [desk, small] = [rows(id), rows(id, phone)];
    const words = (row) => decode(row.replace(/<[^>]+>/g, " ")).split(/\s+/).filter(Boolean);
    const heights = {};
    for (const [key, row] of Object.entries(small)) {
      const names = row.includes("is-card") ? cardNames : [];
      assert.deepEqual(words(row).filter((word) => !names.includes(word)), words(desk[key]), `${id} ${key}`);
      const most = row.includes("is-folded") ? 48 : 33;
      for (const line of saidLines(row)) assert.ok(line.length <= most, `${id} ${key}: ${line}`);
      const code = row.replace(/<span class="syntax-\w+">([^<]*)<\/span>/g, "$1")
        .match(/^<div class="flow-code[^>]*><span class="flow-ln">[^<]*<\/span><span>([\s\S]*?)<\/span>/);
      if (code) for (const line of decode(code[1]).split("\n")) assert.ok(line.length <= 34, `${id} ${key}: ${line}`);
      heights[key] = heightOf(row, id);
    }
    // A table's names stand over its columns on a desktop; on a phone each card names its own.
    assert.deepEqual(Object.keys(desk).filter((key) => !(key in small)), cardNames.length ? ["head"] : []);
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
        [caption, hide.filter((part) => !shared.includes(part)), off, down, active, about, metrics, tag];
      assert.deepEqual(frame(after), frame(wide), `${id} ${to}`);
      // The shared place shows the drafter's Session from the step it claims its first task (the 6th) until its message
      // wakes the checker (the 10th), and the checker's at every other step; the wide layout hides neither.
      if (shared.length) {
        assert.deepEqual(after.hide.filter((part) => shared.includes(part)),
          [to >= 5 && to <= 8 ? "checkerSession" : "drafterSession"], `${id} ${to}`);
        assert.ok(!wide.hide.some((part) => shared.includes(part)), `${id} ${to}`);
      }
      for (const [key, thing] of Object.entries(after.things)) {
        assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${id} ${to} ${key}`);
        const [x, y] = thing.at, half = small[key].startsWith('<div class="flow-line') ? 156 : 0;
        if (thing.show) assert.ok(x - half >= 0 && x + half <= width && y <= height, `${id} ${to} ${key}`);
      }
      if (to === 0) continue;
      // What a step marks stands in the room the held foot leaves (rowsFocus): at 360x780, under the 56px header and
      // over a foot of 143 and its 16px fade, and at 390x844. Wherever the reader stood, the page ends with each row
      // the step marks in that room: one that appears, takes a mark or is lit, and each its sentence names (`lead`), as
      // the tasks Agent Teams' checker finds completed.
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
            shown: span.shown && span.shown.map(screen), lead: span.lead && screen(span.lead),
            rows: span.rows && span.rows.map(screen) }, { above: 56, below });
          for (const key of new Set([...marked, ...after.lead ?? []])) {
            const [, y] = after.things[key].at;
            const [low, high] = screen([y - heights[key] / 2, y + heights[key] / 2]).map((edge) => edge - (by ?? 0));
            assert.ok(low >= 56 - 1 && high <= below + 1, `${id} ${to} ${key} from ${top}: ${low}–${high}`);
          }
        }
      }
    }
  }
});

test("on a phone Checked Steps stands its panels under the overview, a call and a step each a card",
  () => {
  // At 390px the wide stage, 1040 wide, would stand at 0.29. A phone draws its own layout, the same frames on a stage
  // 336 wide: the Plan's panel, then the calls', under the overview, so the plan the first frame names stands in the
  // first screen (R15-C1); a call a card with its result's words broken under it, and a step a card with its state
  // beside its id, so a step's state and the call that changed it fit the room.
  const id = "planning", phone = { layout: "phone" };
  const html = flowMarkup(id, phone);
  const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1)
    .map(Number);
  const zoom = stageZoom(299, width, true);
  assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${width}`);
  const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
  const box = (part) => boxes.find((each) => each.id === part).box;
  const overview = boxes.filter((each) => !["detailCalls", "detailPlan"].includes(each.id));
  assert.ok(box("detailPlan")[1] > Math.max(...overview.map(({ box: [, y, , h] }) => y + h)));
  assert.ok(box("detailCalls")[1] > box("detailPlan")[1] + box("detailPlan")[3]);
  // The page does not scroll as a figure opens: the Plan's three steps end over the foot at 360x780 and 390x844, with
  // the card's top under the header and the stage 143px down.
  assert.ok(143 + (box("detailPlan")[1] + box("detailPlan")[3]) * 0.8 <= 780 - 143 - 16);
  assert.ok(143 + (box("detailPlan")[1] + box("detailPlan")[3]) * zoom <= 844 - 143 - 16);
  assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height);
  // A row holds the words it holds on a desktop, where a step is a card too; no line of a result is longer than its
  // card holds, 29 characters at 15px.
  const [desk, small] = [rows(id), rows(id, phone)];
  const words = (row) => decode(row.replace(/<[^>]+>/g, " ")).split(/\s+/).filter(Boolean);
  for (const [key, row] of Object.entries(small)) {
    assert.deepEqual(words(row), words(desk[key]), key);
    for (const [, line] of row.matchAll(/<span>([^<]*)<\/span>/g))
      assert.ok(decode(line).length <= 29, `${key}: ${line}`);
  }
  assert.deepEqual(Object.keys(desk).filter((key) => !(key in small)), ["callHead"]);
  // How tall each thing stands (tools-walkthrough.css): a call's card 64, or 82 with its arguments; a step's a line of
  // 26 and one of 19 for each thing it names, with 1 over and under them; a result 36, what a step's tool returned 19,
  // a state 26.
  const css = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");
  assert.match(css, /\[data-flow="planning"\] \.flow-line\.is-card\.is-call \{ display: block; height: 64px;/);
  assert.match(css, /\[data-flow="planning"\] \.flow-line\.is-card\.is-call\.is-args \{ height: 82px; \}/);
  assert.match(css, new RegExp(String.raw`\[data-flow="planning"\] \.flow-line\.is-card \{\s+display: grid; `
    + String.raw`grid-template: 26px / 88px 1fr; grid-auto-rows: 19px;[^}]* height: auto;\s+padding: 1px 6px;`));
  assert.match(css, /\[data-flow="planning"\] \.flow-cell\.is-found \{ height: 19px; line-height: 19px; \}/);
  const heights = Object.fromEntries(Object.entries(small).map(([key, row]) => [key, row.includes("is-call")
    ? (row.includes("is-args") ? 82 : 64) : row.includes("is-card") ? 28 + 19 * (row.match(/is-value/g).length)
      : row.includes("is-lines") ? 36 : row.includes("is-found") ? 19 : row.includes("is-empty") ? 34 : 26]));
  assert.deepEqual(["a", "b", "compare"].map((step) => heights[step]), [66, 66, 85]);
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
  const plan = flowTimeline(id);
  const at = (to, layout) => {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    return flowState(id, stage, to - plan.offsets[stage], { layout });
  };
  for (let to = 0; to <= plan.end; to++) {
    const [wide, after] = [at(to), at(to, "phone")];
    const frame = ({ caption, hide, off, down, active, about, metrics, tag }) =>
      [caption, hide, off, down, active, about, metrics, tag];
    assert.deepEqual(frame(after), frame(wide), `${to}`);
    for (const [key, thing] of Object.entries(after.things)) {
      assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${to} ${key}`);
      const [x, y] = thing.at;
      if (thing.show) assert.ok(x >= 0 && x <= width && y <= height, `${to} ${key}`);
    }
    if (to === 0) continue;
    // Wherever the reader stood, the page ends with what the step marks in the room the held foot leaves: a call that
    // lands, its result and a state that changes, at 360x780 and at 390x844.
    const before = at(to - 1, "phone");
    const span = flowRows(before, after, { boxes, lanes }, heights);
    const look = (state, key) => JSON.stringify([state.things[key].show, state.things[key].is]);
    const changed = Object.keys(after.things).filter((key) => after.things[key].show
      && look(before, key) !== look(after, key)
      && after.things[key].is);
    if (to < plan.end) assert.ok(changed.length, `${to}: the step marks nothing`);
    // A 390px screen's card, measured, leaves the stage 314 wide under a foot of 147, more than stageZoom says.
    for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16], [314 / width, 844 - 147 - 16]]) {
      for (const top of [-800, -600, -400, -200, 0, 150, 300, 450]) {
        const screen = ([a, b]) => [top + a * scale, top + b * scale];
        const by = span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
          adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks),
          brings: span.brings && span.brings.map(screen),
          shown: span.shown && span.shown.map(screen) }, { above: 56, below });
        for (const key of changed) {
          const [, y] = after.things[key].at;
          const [low, high] = screen([y - heights[key] / 2, y + heights[key] / 2]).map((edge) => edge - (by ?? 0));
          assert.ok(low >= 56 - 1 && high <= below + 1, `${to} ${key} from ${top}: ${low}–${high}`);
        }
      }
    }
  }
});

test("on a phone Tracing stands the trace file's rows and July's report under the overview, each frame's rows in view",
  () => {
  // At 390px the wide stage, 1040 wide, would stand at 0.29, and its rows about 320px right of the view (R8, item
  // 10). A phone draws its own layout, the same frames on a stage 336 wide: the trace file's spans, then the report,
  // under the overview; a span a card, its state beside its name and who started it under it (R15-C1).
  const id = "tracing", phone = { layout: "phone" };
  const html = flowMarkup(id, phone);
  const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1)
    .map(Number);
  const zoom = stageZoom(299, width, true);
  assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${width}`);
  const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
  const box = (part) => boxes.find((each) => each.id === part).box;
  const overview = boxes.filter((each) => !["spansPanel", "reportPanel"].includes(each.id));
  assert.ok(box("spansPanel")[1] > Math.max(...overview.map(({ box: [, y, , h] }) => y + h)));
  assert.ok(box("reportPanel")[1] > box("spansPanel")[1] + box("spansPanel")[3]);
  assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height);
  // A row holds the words it holds on a desktop. There who started a span stands in the row, under the name of its
  // column; here it stands under the span's name, as `started by`, and moves in with it as Kim reads the trace.
  const [desk, small] = [rows(id), rows(id, phone)];
  const words = (row) => decode(row.replace(/<[^>]+>/g, " ")).split(/\s+/).filter(Boolean);
  const spans = Object.keys(small).filter((key) => /^r\d$/.test(key));
  assert.equal(spans.length, 4);
  for (const key of spans) {
    const name = key.replace("r", "n");
    assert.deepEqual([words(small[key]), words(small[name])],
      [[], [...words(desk[name]), "started", "by", ...words(desk[key])]], key);
  }
  for (const key of Object.keys(small).filter((key) => !/^[rn]\d$/.test(key)))
    assert.deepEqual(words(small[key]), words(desk[key]), key);
  assert.deepEqual(Object.keys(desk).filter((key) => !(key in small)), ["head"]);
  // Nothing is drawn under 10px at 0.8: a span's name, who started it and its state at 15px, `started by` at 13px;
  // and each cell's words, 9 wide a letter at 15px and 8 at 13px, stand in its cell, 6px in from its edges.
  const css = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");
  const rule = (selector) => css.match(new RegExp(`${selector.replace(/[[\]().*>]/g, "\\$&")} \\{([^}]*)\\}`))[1];
  assert.match(rule('[data-flow="tracing"] .flow-line.is-card.is-span'), /height: 52px;/);
  assert.match(rule('[data-flow="tracing"][data-layout="phone"] .flow-cell.is-span'),
    /height: 48px; background: none;/);
  assert.match(rule('[data-flow="tracing"] .flow-cell.is-span small'), /font: 400 var\(--text-xs\)/);
  assert.match(rule('[data-flow="tracing"] .flow-cell.is-span i'), /font-size: var\(--text-sm\)/);
  const nameBox = Number(rule('[data-flow="tracing"] .flow-cell.is-span > b')
    .match(/width: (\d+)px; height: 26px;/)[1]);
  for (const [key, row] of Object.entries(small).filter(([, row]) => row.startsWith('<span class="flow-cell'))) {
    const room = Number(row.match(/width:(\d+)px/)[1]) - 12, [name, by] = row.split("<small>started by ");
    assert.ok(words(name).join(" ").length * 9 <= (by ? nameBox - 12 : room), key);
    if (by) assert.ok("started by ".length * 8 + words(by).join(" ").length * 9 <= room, key);
  }
  // How tall each thing stands: a span's card 52, its name over who started it 48, a state 26, a branch as its style
  // says, a pill 27, a line 34.
  const heights = Object.fromEntries(Object.entries(small).map(([key, row]) => [key, row.includes("is-card") ? 52
    : row.includes("is-span") ? 48 : row.startsWith('<span class="flow-cell') ? 26
      : row.includes("flow-branch") ? Number(row.match(/height:(\d+)px/)[1]) : row.includes("flow-pill") ? 27 : 34]));
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
  const plan = flowTimeline(id);
  const at = (to, layout) => {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    return flowState(id, stage, to - plan.offsets[stage], { layout });
  };
  // The page does not scroll as the figure opens: the assistant's span, which its first frame saves, ends over the
  // foot at 360x780 and 390x844, with the card's top under the header and the stage 143px down.
  const [, first] = at(0, "phone").things.r0.at;
  assert.ok(143 + (first + 26) * 0.8 <= 780 - 143 - 16 && 143 + (first + 26) * zoom <= 844 - 143 - 16, `${first}`);
  for (let to = 0; to <= plan.end; to++) {
    const [wide, after] = [at(to), at(to, "phone")];
    const frame = ({ caption, hide, off, down, active, about, metrics, tag }) =>
      [caption, hide, off, down, active, about, metrics, tag];
    assert.deepEqual(frame(after), frame(wide), `${to}`);
    for (const [key, thing] of Object.entries(after.things)) {
      if (!(key in wide.things)) continue;
      assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${to} ${key}`);
      const [x, y] = thing.at;
      if (thing.show) assert.ok(x >= 0 && x <= width && y <= height, `${to} ${key}`);
    }
    // The box of a span's name, which a mark fills and which moves on its own ground, ends before its state's begins,
    // however far in the name has moved: no state is hidden on the way, as `error` was for a second.
    for (const key of spans.filter((row) => after.things[row].show)) {
      const [name, active, ended] = ["n", "s", "e"].map((cell) => key.replace("r", cell));
      const state = after.things[active].show ? active : ended;
      const left = (cell) => after.things[cell].at[0] - Number(small[cell].match(/width:(\d+)px/)[1]) / 2;
      assert.ok(left(name) + nameBox <= left(state), `${to}: ${name} covers ${state}`);
    }
    if (to === 0) continue;
    // Wherever the reader stood, the page ends with what the step marks and what its sentence names in the room the
    // held foot leaves, at 360x780 and at 390x844: the row a save lands, a state that changes, the names that move in
    // under the span that started each, the rows Kim reads.
    const before = at(to - 1, "phone");
    const span = flowRows(before, after, { boxes, lanes }, heights);
    const look = (state, key) => JSON.stringify([state.things[key].show, state.things[key].is]);
    const named = Object.keys(after.things).filter((key) => after.things[key].show && (after.about.includes(key)
      || (look(before, key) !== look(after, key) && after.things[key].is)));
    // Two steps mark no row: the receipt stands on the reader as a pill, and then the two ids go to the reader along
    // an arrow of their own, which is in view from end to end.
    const handed = after.things.receipt.show && !before.things.receipt.show;
    const along = lanes.find((lane) => lane.id === "ids" && after.active.includes("ids"));
    assert.ok(named.length || ((handed || along) && after.active.includes("reader")), `${to}: the step marks nothing`);
    const shown = [...[...named, ...(handed ? ["receipt"] : [])].map((key) =>
      [key, [-1, 1].map((side) => after.things[key].at[1] + side * heights[key] / 2)]),
    ...(along ? [["ids", along.d.match(/^M\d+ (\d+)V(\d+)$/).slice(1).map(Number)]] : [])];
    for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16], [314 / width, 844 - 147 - 16]]) {
      for (const top of [-600, -400, -200, 0, 150, 300]) {
        const screen = ([a, b]) => [top + a * scale, top + b * scale];
        const by = span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
          adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks),
          brings: span.brings && span.brings.map(screen),
          shown: span.shown && span.shown.map(screen) }, { above: 56, below });
        for (const [key, ends] of shown) {
          const [low, high] = screen(ends).map((edge) => edge - (by ?? 0));
          assert.ok(low >= 56 - 1 && high <= below + 1, `${to} ${key} from ${top}: ${low}–${high}`);
        }
      }
    }
  }
});

test("Agent Teams carries each call up to the list and each notice into the lead, and a phone keeps every pill inside",
  () => {
  // A pill of a call: its name in the 13px mono, 0.6em a character, beside a 13px mark, 7 between, 11 either side.
  const pill = (words) => words.length * 13 * 0.6 + 13 + 7 + 2 * 11;
  for (const layout of [undefined, "phone"]) {
    const html = flowMarkup("teams", { layout });
    const boxes = Object.fromEntries([...html.matchAll(PART)].map(([, part, ...box]) => [part, box.map(Number)]));
    const ends = (lane) => html.match(new RegExp(`data-edge="${lane}"\\s+d="M([\\d.]+) ([\\d.]+)([HV])([\\d.]+)"`))
      .slice(1).map((each) => (/[HV]/.test(each) ? each : Number(each)));
    const width = Number(html.match(/class="flow-stage[^"]*" style="width:(\d+)px/)[1]);
    const { list, checker, lead, drafter } = boxes, right = ([x, , w]) => x + w, foot = ([, y, , h]) => y + h;
    // Each line runs straight from one box's edge to another's: a call from its member up to the list, a notice across
    // to the lead, and the message to the checker, or to its Session, under the lead and all the lead's panel holds.
    for (const [member, lanes] of Object.entries({ lead: ["leadCall"], checker: ["checkerCall", "checkerCall2"],
      drafter: ["drafterCall", "drafterCall2"] })) for (const lane of lanes)
      assert.deepEqual(ends(lane), [boxes[member][0] + boxes[member][2] / 2, boxes[member][1], "V", foot(list)], lane);
    const [nx, ny, , nto] = ends("checkerNotice"), [dx, dy, , dto] = ends("drafterNotice");
    assert.deepEqual([nx, nto, dx, dto], [right(checker), lead[0], drafter[0], right(lead)], String(layout));
    assert.ok([ny, dy].every((y) => y > lead[1] && y < foot(lead)), String(layout));
    const [mx, my, , mto] = ends("message"), under = layout ? [drafter, lead, checker]
      : [boxes.drafterSession, boxes.leadSession, boxes.checkerSession];
    assert.deepEqual([mx, mto], [under[0][0], right(under[2])], String(layout));
    assert.ok(my > foot(under[1]) && my < Math.min(foot(under[0]), foot(under[2])), String(layout));
    const plan = flowTimeline("teams");
    const states = Array.from({ length: plan.end + 1 }, (_, to) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState("teams", stage, to - plan.offsets[stage], { layout });
    });
    // A call's pill stands whole in the stage, where it sets off and where it rests in the list, so a phone's figure
    // never grows wider than its card; and it rests under every row of the list.
    const lowest = Math.max(...["t1", "t2", "t3"].map((key) => states.at(-1).things[key].at[1])) + (layout ? 42 : 17);
    const calls = rows("teams", { layout });
    for (const state of states) for (const [key, { at: [x, y], show }] of Object.entries(state.things)) {
      if (!/^(createTasks|claim|finish)/.test(key)) continue;
      const half = pill(decode(calls[key].replace(/<[^>]+>/g, "")).trim()) / 2;
      assert.ok(x - half >= 0 && x + half <= width, `${layout} ${key}: ${x - half}–${x + half}`);
      if (show) assert.ok(y - 27 / 2 >= lowest && y + 27 / 2 <= foot(list), `${layout} ${key}: ${y}`);
    }
    // A run's end is one step: the notice's line is drawn from the teammate to the lead, and the row the notice is in
    // the lead's Session appears as the line lands.
    const noticed = [];
    for (let to = 1; to <= plan.end; to++) {
      const motion = flowMotionPlan("teams", to - 1, to, "play", { layout });
      for (const [member, moments] of [["checker", [2, 4]], ["drafter", [3]]]) for (const moment of moments) {
        const row = motion.things[`lead${moment}b`];
        if (row?.kind !== "appear") continue;
        const line = motion.lanes[`${member}Notice`];
        assert.ok(line.draw && row.moment === line.land, `${layout} ${to}`);
        noticed.push([to, member]);
      }
      // The message's pill goes into the checker with the next step, and "idle" goes as it arrives, with the row the
      // message is in the checker's Session.
      const { checker4, message, checkerIdle } = motion.things;
      if (checker4?.kind === "appear") assert.deepEqual([message.kind, checker4.moment, checkerIdle.moment],
        ["carry", message.land, message.land], `${layout} ${to}`);
    }
    assert.deepEqual(noticed, [[4, "checker"], [8, "drafter"], [12, "checker"]], String(layout));
  }
});
