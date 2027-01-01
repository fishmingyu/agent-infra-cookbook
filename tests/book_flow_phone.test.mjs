// The phone layouts of the flow figures whose panels hold sentences: Evolve a program, Skills, Saved facts, Tool
// search, Structured Output, Sessions, Branches, Hooks and MCP. At 390px their wide stages scrolled inside the card
// and cut their rows at its right edge; Hooks and MCP left the Loop, Tools and the tab bar out of view.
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
// it comes from over it; its saved file 40 and the note that Context is cleared 22; the size of a request 20, or 52
// as a gauge with its bar. Tool
// search's message or entry stands its role or name right over its lines, with less padding: 26 and 18 a line.
const heightOf = (row, id) => {
  if (row.includes("flow-head-count")) return 20;
  if (row.startsWith('<div class="flow-window"')) return 52;
  if (row.includes("flow-said-lines")) return (id === "discovery" ? 26 : 30) + 18 * saidLines(row).length;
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
  // Structured Output, Sessions and Branches stand a row's role or name over its lines, as the first stage's figures
  // do; Branches' sessions stand over its messages, so a frame that names both shows both. What Structured Output's
  // Loop holds stands under Context, as it does wide, over what parse_output reads; its frames move the three, Context
  // as tall as what it holds and the other two under it (R15 UI).
  output: { panels: ["detailContext", "detailHeld", "detailCheck"], columns: 33 },
  sessions: { panels: ["detailSession", "detailContext"], columns: 33 },
  branches: { panels: ["detailHeads", "detailJournal", "detailContext"], columns: 33 },
  hooks: { panels: ["detailTools", "detailRequest"], columns: 33 },
  mcp: { panels: ["detailTools", "detailWire"], columns: 33 },
};

test("on a phone the figures whose panels hold sentences stand those panels under the overview", () => {
  assert.ok(css.includes('.flow[data-layout="phone"][data-flow="discovery"] .flow-line.is-block '
    + "{ gap: 0; padding-block: 3px; }"));
  assert.match(css, /:is\(\[data-flow="memory"\], \[data-flow="skills"\], \[data-flow="discovery"\]\) \.flow-stage \{\n {2}--row-width: 312px;/);
  assert.match(css, /\[data-flow="evolve"\]\[data-layout="phone"\] \.flow-stage \{ --row-width: 312px; \}/);
  assert.match(css, /\.flow\[data-layout="phone"\]:is\(\[data-flow="output"\], \[data-flow="sessions"\], \[data-flow="branches"\]\) \.flow-stage \{\n {2}--row-width: 312px;/);
  assert.match(css, /\.flow\[data-layout="phone"\]:is\(\[data-flow="hooks"\], \[data-flow="mcp"\]\) \.flow-stage \{ --row-width: 312px; \}/);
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
    for (const part of [...panels, ...Object.keys(instead)]) {
      assert.deepEqual([box(part)[0], box(part)[2]], [4, 328], id);
    }
    for (const [part, of] of Object.entries(instead)) assert.equal(box(part)[1], box(of)[1], `${id} ${part}`);
    // Where a frame moves a part (`boxes`), it stands there; the stage ends with the lowest any frame puts one.
    const boxesIn = (state) => boxes.map(({ id: part, box: each }) => ({ id: part, box: state.boxes[part] ?? each }));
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
      heights[key] = heightOf(row, id);
    }
    const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
    const plan = flowTimeline(id);
    const at = (to, layout) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout });
    };
    const lowest = [...Array(plan.end + 1).keys()].flatMap((to) => boxesIn(at(to, "phone")))
      .map(({ box: [, y, , h] }) => y + h);
    assert.equal(Math.max(...lowest), height, id);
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
      const span = flowRows(before, after, { boxes: boxesIn(after), lanes }, heights);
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

test("on a phone Isolation Levels stands its panels under the overview, and the level a step acts on in view", () => {
  // The lesson's figure was four columns of levels side by side, which a phone scrolled sideways: Docker's column stood
  // cut at the card's edge, and the last frame, about gVisor and a microVM, showed bubblewrap and Docker. A phone draws
  // its own layout, the same frames on a stage 336 wide: the machine's panel, then a card for each level under it.
  assert.match(css, /\.flow\[data-flow="isolation"\]\[data-layout="phone"\] \.flow-stage \{ --row-width: 312px; \}/);
  assert.match(css, new RegExp(String.raw`\.flow\[data-flow="isolation"\] \.flow-line\.is-card \{\n {2}display: grid; `
    + String.raw`grid-template: 28px repeat\(4, 26px\) \/ 104px 1fr;[^}]*height: 136px;`));
  const id = "isolation", phone = { layout: "phone" };
  const html = flowMarkup(id, phone);
  const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1)
    .map(Number);
  const zoom = stageZoom(299, width, true);
  assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${id}: ${width}`);
  const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
  const box = (part) => boxes.find((each) => each.id === part).box;
  const panels = ["detailMachine", "detailLevels"];
  const overview = boxes.filter((each) => !panels.includes(each.id));
  const tops = panels.map((part) => box(part)[1]);
  assert.ok(tops[0] < tops[1] && tops[0] > Math.max(...overview.map(({ box: [, y, , h] }) => y + h)));
  for (const part of panels) assert.deepEqual([box(part)[0], box(part)[2]], [4, 328]);
  assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height);
  // A row holds the words it holds on a desktop, a card adding its columns' names; the table's names stand over its
  // columns on a desktop only, and no field's line passes the row's 33 characters.
  const [desk, small] = [rows(id), rows(id, phone)];
  assert.deepEqual(Object.keys(desk).filter((key) => !(key in small)), ["head"]);
  const words = (row) => decode(row.replace(/<[^>]+>/g, " ")).split(/\s+/).filter(Boolean);
  const names = ["kernel", "~/.aws", "example.com", "way", "out"];
  const heights = {};
  for (const [key, row] of Object.entries(small)) {
    const card = row.includes("is-card");
    assert.deepEqual(words(row).filter((word) => !card || !names.includes(word)), words(desk[key]), key);
    for (const line of saidLines(row)) assert.ok(line.length <= 33, `${key}: ${line}`);
    // The line that says the last two levels are not in this runtime is 22 high (tools-walkthrough.css).
    heights[key] = row.includes("flow-said-lines") ? 30 + 18 * saidLines(row).length : card ? 136
      : row.startsWith('<span class="flow-cell') ? 26 : row.includes("flow-pill") ? 27
      : row.includes("is-absent-line") ? 22 : null;
    assert.ok(heights[key], key);
  }
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
  const plan = flowTimeline(id);
  const at = (to, layout) => {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    return flowState(id, stage, to - plan.offsets[stage], { layout });
  };
  const levels = ["process", "container", "gvisor", "microvm"];
  const levelOf = (key) => levels.find((level) => key.startsWith(level));
  let acted = 0;
  for (let to = 0; to <= plan.end; to++) {
    const [wide, after] = [at(to), at(to, "phone")];
    const frame = ({ caption, hide, off, down, active, about, metrics, tag }) =>
      [caption, hide, off, down, active, about, metrics, tag];
    assert.deepEqual(frame(after), frame(wide), `${to}`);
    for (const [key, thing] of Object.entries(after.things)) {
      assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${to} ${key}`);
      const [x, y] = thing.at, half = small[key].startsWith('<div class="flow-line') ? 156 : 0;
      if (thing.show) assert.ok(x - half >= 0 && x + half <= width && y <= height, `${to} ${key}`);
    }
    if (to === 0) continue;
    // What a step marks stands in the room the held foot leaves (rowsFocus), at 360x780 and at 390x844, wherever the
    // reader stood: the levels whose cells it adds or lights, and the machine's row it lights with them.
    const before = at(to - 1, "phone");
    const span = flowRows(before, after, { boxes, lanes }, heights);
    const look = (state, key) =>
      JSON.stringify([state.things[key].show, state.things[key].is, state.active.includes(key)]);
    const marked = Object.keys(after.things).filter((key) => after.things[key].show
      && look(before, key) !== look(after, key)
      && (after.things[key].is || after.active.includes(key) || after.about.includes(key)));
    if (marked.some(levelOf)) acted++;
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
          assert.ok(low >= 56 - 1 && high <= below + 1, `${to} ${key} from ${top}: ${low}–${high}`);
        }
      }
    }
  }
  // Every frame but the first three, the page's order and the machine's rows it is after, and the three that carry a
  // command into the Sandbox, acts on a level.
  assert.equal(acted, plan.end + 1 - 6);
  // The frame before the last lights bubblewrap's keys and its network beside the domain they could go to; the last
  // the key file on the machine and the cell bubblewrap's cat gets once deny_read hides it, where the key stood.
  const [before, last] = [at(plan.end - 1, "phone"), at(plan.end, "phone")];
  assert.ok(["processFiles", "processNetwork", "allowedRow"].every((key) => before.active.includes(key)));
  assert.ok(["machine", "keyRow", "processHidden"].every((key) => last.active.includes(key)));
  assert.ok(!last.things.processFiles.show && last.things.processHidden.show);
});

test("on a phone Hooks opens on its three methods, so building request 1 takes the page to its rows", () => {
  // Its first frame named the request's rows, which stood under a phone's fold as the figure came into view, and
  // nothing moved the page to them. It opens on the hook and its methods, the request still empty, and the next step
  // builds the request: the follow takes the page to its two rows (the panels' test above, from any place).
  const first = flowState("hooks", 0, 0, { layout: "phone" }), built = flowState("hooks", 0, 1, { layout: "phone" });
  assert.equal(first.caption, "The hook has three methods: `before_request`, `before_tool`, `after_tool`.");
  assert.deepEqual(first.active, ["hooks", "passRequest", "passCall", "passResult"]);
  assert.deepEqual(["noRequest", "sys", "task"].map((key) => first.things[key].show), [true, false, false]);
  assert.equal(built.caption, "Loop builds request 1: the system prompt, then the user’s task.");
  assert.deepEqual(["noRequest", "sys", "task"].map((key) => [built.things[key].show, built.things[key].is]),
    [[false, ""], [true, "is-new"], [true, "is-new"]]);
  // The empty row stands where the system prompt's first line will.
  assert.ok(Math.abs(first.things.noRequest.at[1] - built.things.sys.at[1]) <= 10);
  assert.match(css, /\.flow\[data-flow="hooks"\] \.flow-thing\.is-active > \.flow-pill\.is-pass \{/);
});

test("on a phone One Rule, Two Modes stands the files under the overview, so a frame about a file shows it", () => {
  // The rule's panel stood first, 600 tall, and the files under it: the refusal that leaves report_export.py as it
  // was, and Ada's approval of plan.md, showed neither file, and the page jumped 619px from the plan to Ada (R17-C1,
  // R10 UI). The files' panel now stands under the overview, its rows closer, and the rule's under the files.
  const id = "planning", phone = { layout: "phone" };
  const html = flowMarkup(id, phone);
  const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1)
    .map(Number);
  const zoom = stageZoom(299, width, true);
  const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
  const box = (part) => boxes.find((each) => each.id === part).box;
  const overview = boxes.filter((each) => !each.id.endsWith("Panel"));
  const [files, rule] = [box("filesPanel"), box("rulePanel")];
  assert.ok(files[1] > Math.max(...overview.map(({ box: [, y, , h] }) => y + h)) && rule[1] > files[1] + files[3]);
  for (const panel of [files, rule]) assert.deepEqual([panel[0], panel[2]], [4, 328]);
  assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height);
  // How tall a row stands (tools-walkthrough.css): a rule's card 92, a call's cell 26, the mode's row 34, a file's
  // name 19 and its lines 19 each.
  const small = rows(id, phone);
  const heights = Object.fromEntries(Object.entries(small).map(([key, row]) => [key,
    row.includes("is-card") ? 92 : row.startsWith('<span class="flow-cell') ? 26 : row.includes("is-field") ? 34
      : row.includes("is-file") ? 19 : Number(row.match(/^<div class="flow-code" style="height:(\d+)px"/)[1])]));
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
  const plan = flowTimeline(id);
  const at = (to) => {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    return flowState(id, stage, to - plan.offsets[stage], phone);
  };
  // What each step marks stands in the room the held foot leaves, wherever the reader stood; the refusal shows the
  // Loop it comes back to and line 2 it left as it was, and the approval Ada and both lines of plan.md.
  const want = { 4: [["loop", box("loop")], ["ex2"]], 7: [["ada", box("ada")], ["pl1"], ["pl2"]] };
  for (let to = 1; to <= plan.end; to++) {
    const [before, after] = [at(to - 1), at(to)];
    const span = flowRows(before, after, { boxes, lanes }, heights);
    const look = (state, key) =>
      JSON.stringify([state.things[key].show, state.things[key].is, state.active.includes(key)]);
    const marked = Object.keys(after.things).filter((key) => after.things[key].show
      && look(before, key) !== look(after, key)
      && (after.things[key].is || after.active.includes(key) || after.about.includes(key)));
    const extents = [...marked.map((key) => [key, after.things[key].at[1], heights[key]]),
      ...(want[to] ?? []).map(([key, part]) => part ? [key, part[1] + part[3] / 2, part[3]]
        : [key, after.things[key].at[1], heights[key]])];
    for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
      for (const top of [-800, -600, -400, -200, 0, 150, 300, 450]) {
        const screen = ([a, b]) => [top + a * scale, top + b * scale];
        const by = span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
          adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks),
          brings: span.brings && span.brings.map(screen),
          shown: span.shown && span.shown.map(screen) }, { above: 56, below });
        for (const [key, y, tall] of extents) {
          const [low, high] = screen([y - tall / 2, y + tall / 2]).map((edge) => edge - (by ?? 0));
          assert.ok(low >= 56 - 1 && high <= below + 1, `${to} ${key} from ${top}: ${low}–${high}`);
        }
      }
    }
  }
  assert.equal(at(4).caption, "The refusal comes back as the result; `report_export.py` stays as it was.");
  assert.equal(at(7).caption, "The run ends, and Ada approves the plan the model wrote.");
  // The first frame names context["mode"], the rule's first row, and the files' panel stands between it and the
  // overview: the frame is about the rule's panel, so as the figure comes to rest under the header, its stage 120 to
  // 170 down the screen, the page goes on to the panel (flow.mjs firstView), and the mode and its plan show (R18). It
  // is about the App's stretch of the wide stage's x too, which names no rows, so a wide stage that scrolls sideways
  // opens on the App beside the panel.
  const opening = at(0);
  assert.equal(opening.caption, 'The app starts the run with context["mode"] set to plan.');
  assert.deepEqual([opening.about, opening.things.modePlan.is], [["rulePanel", [20, 160]], "is-new"]);
  for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
    for (const top of [120, 170]) {
      const screen = ([a, b]) => [top + a * scale, top + b * scale];
      const by = rowsFocus({ span: screen([rule[1], rule[1] + rule[3]]) }, { above: 56, below }) ?? 0;
      for (const key of ["mode", "modePlan"]) {
        const [, y] = opening.things[key].at;
        const [low, high] = screen([y - heights[key] / 2, y + heights[key] / 2]).map((edge) => edge - by);
        assert.ok(low >= 56 - 1 && high <= below + 1, `0 ${key} from ${top}: ${low}–${high}`);
      }
    }
  }
});

test("on a phone the coding figures and Plans & Verification's steps open with frame 01's row in view, unmoved", () => {
  // At 390x844, the figure's title at the top of the screen, the row frame 01's sentence names stood under the held
  // foot: the coding figures' overview stacked seven parts in five rows, the Checkpoints and the Sandbox among them
  // drawn faded where the lesson never uses them, and the planning figure's tile for the model's answer, "—" until its
  // last frame, stood over its stage (R21-C1). A phone's overview now leaves those parts out and the tile stands on
  // the stage, beside the parts its last frame lights, so the row shows where the page first rests, before any glide:
  // with the card's top anywhere from the header's foot, 56, down to 128, where the page's own stop leaves it
  // (styles.css, scroll-padding-top: the header and 72px), and the stage 87 under the card's top, under a title of
  // two lines. The rows: report_export.py's first lines, through total(); the task; the tests' call; the checkpoint's
  // label; and the compare step.
  const phone = { layout: "phone" };
  const named = { workspace: ["f1", "f2", "f3", "f4", "f5"], testloop: ["task"], commands: ["tests"],
    checkpoints: ["label"], "plan-steps": ["compare"] };
  const opening = { workspace: "The file `report_export.py` has 15 lines; the model has seen none of them.",
    testloop: "The first request carries the task: fix `report_export.py`, run the tests.",
    commands: "The model asks `run_command` to run the report’s tests.",
    checkpoints: "Ada’s message arrives; the app opens checkpoint 1, with it as the label.",
    "plan-steps": "The app’s plan: three steps, all pending; compare needs steps a and b." };
  // How tall each stands (tools-walkthrough.css): a line of the file 18, a message or a field 30 for its role or name
  // and 18 a line, a step's card 66.
  const heightOf = (row) => {
    const file = row.match(/<span class="flow-ln">\d+<\/span><span>([\s\S]*)<\/span><\/div>/);
    if (file) return 18 * file[1].split("\n").length;
    if (row.includes("flow-said-lines")) return 30 + 18 * (row.split('class="flow-said-lines">')[1].match(/<span/g)
      ?? []).length;
    if (row.includes("is-card")) return 66;
    throw new Error(`no height for ${row.slice(0, 80)}`);
  };
  for (const [id, keys] of Object.entries(named)) {
    const html = flowMarkup(id, phone);
    const width = Number(html.match(/class="flow-stage[^"]*" style="width:(\d+)px/)[1]);
    const zoom = stageZoom(299, width, true);
    const first = flowState(id, 0, 0, phone), small = rows(id, phone);
    assert.equal(first.caption, opening[id], id);
    // The tile stands on the stage, so nothing stands between the card's title and the stage.
    assert.ok(!/<div class="flow-metrics">/.test(html), id);
    for (const key of keys) {
      assert.ok(first.things[key].show, `${id} ${key}`);
      const [, y] = first.things[key].at, tall = heightOf(small[key]);
      for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
        for (const card of [56, 80, 104, 128]) {
          const [low, high] = [y - tall / 2, y + tall / 2].map((edge) => card + 87 + edge * scale);
          assert.ok(low >= 56 - 1 && high <= below + 1, `${id} ${key} at ${scale}, card ${card}: ${low}–${high}`);
        }
      }
    }
  }
  // The parts a lesson never uses, faded on a desktop, are left out of its phone overview, and their lines with them.
  const parts = (id, layout) => [...flowMarkup(id, layout).matchAll(PART)].map(([, part]) => part)
    .filter((part) => !part.startsWith("detail"));
  const edges = (id, layout) => [...flowMarkup(id, layout).matchAll(/data-edge="(\w+)"/g)].map(([, edge]) => edge);
  for (const [id, off] of [["workspace", ["store", "sandbox"]], ["testloop", ["store"]], ["commands", ["store"]],
    ["checkpoints", ["sandbox"]]]) {
    assert.deepEqual(parts(id, undefined).filter((part) => !parts(id, phone).includes(part)), off, id);
    const lost = edges(id, undefined).filter((edge) => !edges(id, phone).includes(edge));
    assert.deepEqual(lost, [...off.includes("store") ? ["save", "restore"] : [],
      ...off.includes("sandbox") ? ["run", "output", "open"] : []], id);
  }
  // The answer's tile stands at the right of the Model Client and the Loop, over the Plan.
  const html = flowMarkup("plan-steps", phone);
  const tile = html.match(/class="flow-metrics is-placed" style="left:(\d+)px;top:(\d+)px;width:(\d+)px"/)
    .slice(1).map(Number);
  const box = (part) => html.match(new RegExp(`data-part="${part}"[^>]*?style="left:(\\d+)px;`
    + "top:(\\d+)px;width:(\\d+)px;height:(\\d+)px")).slice(1).map(Number);
  assert.ok(tile[0] > box("model")[0] + box("model")[2] && tile[0] + tile[2] <= 336 - 8 && tile[1] < box("loop")[1]);
  assert.ok(tile[0] >= box("plan")[0] - 40);
});
