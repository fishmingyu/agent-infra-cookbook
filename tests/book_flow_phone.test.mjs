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
// The lines of a row the phone folds: a message's or an entry's, or a command's.
const saidLines = (row) => [...(row.split('class="flow-said-lines">')[1] ?? "").matchAll(SAID)]
  .map(([, line]) => decode(line.replace(/<[^>]+>/g, "")));
// How tall a row stands (tools-walkthrough.css): a message or an entry 30 for its role or name and 18 a line; an empty
// row 34, or 48 on two lines; the pills 27; a message of Sessions 34, or 52 on its way, the part it comes from over it;
// its saved file 40 and the note that Context is cleared 22; the size of a request 20, or 52 as a gauge with its bar.
// Tool search's message or entry stands its role or name right over its lines, with less padding: 26 and 18 a line.
// Evolve a program's floor: a part as tall as two squares, 104, the candidate in hand on one line of 18, its program on
// two, 36, the report 23 and a score 22. Its archive: the places 96, and a candidate in one of them 40.
const heightOf = (row, id) => {
  if (row.includes("flow-head-count")) return 20;
  if (row.startsWith('<div class="flow-window"')) return 52;
  if (row.includes("flow-said-lines")) return (id === "discovery" ? 26 : 30) + 18 * saidLines(row).length;
  if (row.includes("is-empty is-wrapped")) return 48;
  if (row.includes("is-empty")) return 34;
  if (id === "evolve") return Object.entries({ "flow-room": 104, "floor-places": 96, "floor-kept": 40, "flow-moves": 36,
    "floor-report": 23, "flow-score": 22 }).find(([name]) => row.includes(name))?.[1] ?? 18;
  if (row.includes("flow-pill")) return 27;
  // An arrow from one of Branches' messages to the one before it, as tall as its drawing.
  if (row.startsWith('<svg class="flow-before"')) return Number(row.match(/height="(\d+)"/)[1]);
  if (row.includes("flow-origin")) return 52;
  if (row.startsWith('<div class="flow-line">')) return 34;
  if (row.includes("session-file")) return 40;
  if (row.includes("flow-none")) return 22;
  throw new Error(`no height for ${row.slice(0, 80)}`);
};
// Each figure's panels, top to bottom, and a part `inside` a panel stands within it. A message's line fits 33
// characters, set at 15px where one stands 9 wide in a row 312 wide.
const FIGURES = {
  evolve: { panels: ["floorPanel", "keptPanel"], inside: { program: "floorPanel" }, columns: 33 },
  skills: { panels: ["detailFiles", "detailContext"], columns: 33 },
  memory: { panels: ["detailMemory", "detailFirst", "detailSecond"], columns: 33 },
  "memory-flush": { panels: ["detailMemory", "detailLater"], columns: 33 },
  discovery: { panels: ["offered", "said", "held"], columns: 33 },
  // Structured Output, Sessions and Branches stand a row's role or name over its lines, as the first stage's figures
  // do; Branches' journal is a tree of them, two boxes 152 wide side by side. What Structured Output's Loop holds
  // stands under Context, as it does wide, over what parse_output reads; its frames move the three, Context
  // as tall as what it holds and the other two under it (R15 UI).
  output: { panels: ["detailContext", "detailHeld", "detailCheck"], columns: 33 },
  sessions: { panels: ["detailSession", "detailContext"], columns: 33 },
  branches: { panels: ["detailJournal", "detailContext"], columns: 33 },
  hooks: { panels: ["detailTools", "detailRequest"], columns: 33 },
  mcp: { panels: ["detailTools", "detailWire", "detailMessages"], columns: 33 },
};

test("on a phone the figures whose panels hold sentences stand those panels under the overview", () => {
  assert.ok(css.includes('.flow[data-layout="phone"][data-flow="discovery"] .flow-line.is-block '
    + "{ gap: 0; padding-block: 3px; }"));
  assert.match(css, /:is\(\[data-flow\^="memory"\], \[data-flow="skills"\], \[data-flow="discovery"\]\) \.flow-stage \{\n {2}--row-width: 312px;/);
  assert.match(css, /\.flow\[data-layout="phone"\]:is\(\[data-flow="output"\], \[data-flow="sessions"\], \[data-flow="branches"\]\) \.flow-stage \{\n {2}--row-width: 312px;/);
  assert.match(css, /\.flow\[data-layout="phone"\]:is\(\[data-flow="hooks"\], \[data-flow="mcp"\]\) \.flow-stage \{ --row-width: 312px; \}/);
  const phone = { layout: "phone" };
  for (const [id, { panels, inside = {}, columns, beside = 0 }] of Object.entries(FIGURES)) {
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
    const overview = boxes.filter((each) => !panels.includes(each.id) && !(each.id in inside));
    for (const [part, panel] of Object.entries(inside)) {
      const [[x, y, w, h], [left, top, wide, high]] = [box(part), box(panel)];
      assert.ok(x >= left && y >= top && x + w <= left + wide && y + h <= top + high, `${id} ${part}`);
    }
    const tops = panels.map((part) => box(part)[1]);
    assert.deepEqual(tops, [...tops].sort((a, b) => a - b), id);
    assert.ok(tops[0] > Math.max(0, ...overview.map(({ box: [, y, , h] }) => y + h)), id);
    for (const part of panels) {
      assert.deepEqual([box(part)[0], box(part)[2]], [4, 328], id);
    }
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
      for (const line of saidLines(row)) assert.ok(line.length <= columns, `${id} ${key}: ${line}`);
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
        // Half a row's width: 312, or 152 for a box of Branches' journal.
        const [x, y] = thing.at, half = small[key].includes("is-node") ? 76
          : small[key].startsWith('<div class="flow-line') ? 156 : 0;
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

test("on a phone Sandbox Strength stands its panels under the overview, and the level a step acts on in view", () => {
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
      : row.includes("is-absent-line") ? 22 : row.includes("is-empty") ? 34 : null;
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
  // Every frame but the first three, the page's instruction and the machine's rows, the three that carry a command
  // into the Sandbox, and the one before the last acts on a level.
  assert.equal(acted, plan.end + 1 - 7);
  // The frame before the last keeps bubblewrap's keys lit and lights the domain they could go to; the last the key file
  // on the machine and the cell bubblewrap's cat gets once deny_read hides it, where the key stood.
  const [before, last] = [at(plan.end - 1, "phone"), at(plan.end, "phone")];
  assert.ok(["processFiles", "allowedRow"].every((key) => before.active.includes(key)));
  assert.ok(["machine", "keyRow", "processHidden"].every((key) => last.active.includes(key)));
  assert.ok(!last.things.processFiles.show && last.things.processHidden.show);
});

test("on a phone Hooks opens on its three methods, so building request 1 takes the page to its rows", () => {
  // Its first frame named the request's rows, which stood under a phone's fold as the figure came into view, and
  // nothing moved the page to them. It opens on the hook and its methods, the request still empty, and the next step
  // builds the request: the follow takes the page to its two rows (the panels' test above, from any place).
  const first = flowState("hooks", 0, 0, { layout: "phone" }), built = flowState("hooks", 0, 1, { layout: "phone" });
  assert.equal(first.caption,
    "The hook has one method for each place: `before_request`, `before_tool` and `after_tool`.");
  assert.deepEqual(first.active, ["hooks", "passRequest", "passCall", "passResult"]);
  assert.deepEqual(["noRequest", "sys", "task"].map((key) => first.things[key].show), [true, false, false]);
  assert.equal(built.caption, "Loop builds request 1: the system prompt, then the user’s task.");
  assert.deepEqual(["noRequest", "sys", "task"].map((key) => [built.things[key].show, built.things[key].is]),
    [[false, ""], [true, "is-new"], [true, "is-new"]]);
  // The empty row stands where the system prompt's first line will.
  assert.ok(Math.abs(first.things.noRequest.at[1] - built.things.sys.at[1]) <= 10);
  assert.match(css, /\.flow\[data-flow="hooks"\] \.flow-thing\.is-active > \.flow-pill\.is-pass \{/);
});

test("on a phone Plan Mode's figure stands the files under the overview, so a frame about a file shows it", () => {
  // The rules' panel stood first, 600 tall, and the files under it: the refusal that leaves report_export.py as it
  // was, and Ada's approval of plan.md, showed neither file, and the page jumped 619px from the plan to Ada (R17-C1,
  // R10 UI). The files' panels now stand under the overview, plan.md's first, and the rules' under them.
  const id = "plan-mode", phone = { layout: "phone" };
  const html = flowMarkup(id, phone);
  const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1)
    .map(Number);
  const zoom = stageZoom(299, width, true);
  const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
  const box = (part) => boxes.find((each) => each.id === part).box;
  const overview = boxes.filter((each) => !each.id.endsWith("Panel"));
  const panels = [box("planPanel"), box("modulePanel"), box("rulePanel")];
  panels.reduce((foot, [x, y, w, h]) => {
    assert.ok(y > foot, `${y} under ${foot}`);
    assert.deepEqual([x, w], [4, 328]);
    return y + h;
  }, Math.max(...overview.map(({ box: [, y, , h] }) => y + h)));
  assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height);
  // How tall a row stands (tools-walkthrough.css): a rule's card 92, a call's cell 26, the mode's name 20, the note of
  // an empty panel 34, and a file's lines 19 each.
  const small = rows(id, phone);
  const heights = Object.fromEntries(Object.entries(small).map(([key, row]) => [key,
    row.includes("is-card") ? 92 : row.startsWith('<span class="flow-cell') ? 26 : row.includes("flow-mode") ? 20
      : row.includes("is-empty") ? 34 : Number(row.match(/^<div class="flow-code" style="height:(\d+)px"/)[1])]));
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
  const plan = flowTimeline(id);
  const at = (to) => {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    return flowState(id, stage, to - plan.offsets[stage], phone);
  };
  // What each step marks stands in the room the held foot leaves, wherever the reader stood; the refusal shows the
  // Loop it comes back to and line 2 it left as it was, and Ada stands with both lines of plan.md as she gets the plan
  // and as she approves it.
  const approval = [["ada", box("ada")], ["pl1"], ["pl2"]];
  const want = { 4: [["loop", box("loop")], ["ex2"]], 7: approval, 8: approval };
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
  assert.equal(at(4).caption, "The refusal goes back to the model as the result; `report_export.py` stays as it was.");
  assert.equal(at(7).caption, "The run ends, and the app shows Ada the plan.");
  assert.match(at(8).caption, /^Ada reads that .* and approves the plan\.$/);
  // The first frame is about Ada, the App and the run it starts, all in the overview: as the figure comes to rest under
  // the header, its stage 120 to 170 down the screen, they show over the held foot, and the page moves nowhere. The
  // next frame, about a rule, brings the run's mode into view with it, at the head of the same panel.
  const opening = at(0);
  assert.equal(opening.caption, "Ada asks for a plan of the fix, so the app starts the run in plan mode.");
  assert.deepEqual([opening.about, opening.things.modePlan.is], [[], "is-new"]);
  const lit = overview.filter((part) => opening.active.includes(part.id));
  assert.deepEqual(lit.map((part) => part.id), ["ada", "app", "model", "loop"]);
  const [name, card] = ["mode", "r0"].map((key) => at(1).things[key].at[1]);
  assert.ok(at(1).active.includes("r0") && card + heights.r0 / 2 - (name - heights.mode / 2) < 160);
  for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]])
    for (const { id: part, box: [, y, , h] } of lit) assert.ok(170 + (y + h) * scale <= below, `0 ${part}`);
});

test("on a phone the coding figures and Checked Steps open with frame 01's row in view, unmoved", () => {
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
    checkpoints: ["label"], planning: ["compare"] };
  const opening = {
    workspace: "Ada’s task: `report_export.py` leaves the first expense out of its total. The model has not seen the "
      + "file yet.",
    testloop: "The first request carries Ada’s task: fix the total in `report_export.py`, then run the tests.",
    commands: "Ada asks what fails in a new, smaller report project. The model runs its tests with `run_command`.",
    checkpoints: "Ada’s message arrives. The app opens checkpoint 1 and labels it with her message.",
    planning: "The app’s plan has three steps, and none has run. The model can list them with `plan_status`." };
  // How tall each stands (tools-walkthrough.css): a line of the file 18, a message or a field 30 for its role or name
  // and 18 a line, a step's card 66, or 85 with the steps it needs.
  const heightOf = (row) => {
    const file = row.match(/<span class="flow-ln">\d+<\/span><span>([\s\S]*)<\/span><\/div>/);
    if (file) return 18 * file[1].split("\n").length;
    if (row.includes("flow-said-lines")) return 30 + 18 * (row.split('class="flow-said-lines">')[1].match(/<span/g)
      ?? []).length;
    if (row.includes("is-card")) return row.includes(">needs<") ? 85 : 66;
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
  // The part a lesson does without, faded on a desktop, is left out of its phone overview, and its lines with it. A part
  // no lesson has used yet stands in neither layout.
  const parts = (id, layout) => [...flowMarkup(id, layout).matchAll(PART)].map(([, part]) => part)
    .filter((part) => !part.startsWith("detail"));
  const edges = (id, layout) => [...flowMarkup(id, layout).matchAll(/data-edge="(\w+)"/g)].map(([, edge]) => edge);
  const lines = { store: ["save", "restore"], sandbox: ["run", "output", "open"] };
  for (const [id, off, ahead] of [["workspace", [], ["store", "sandbox"]], ["testloop", [], ["store"]],
    ["commands", [], ["store"]], ["checkpoints", ["sandbox"], []]]) {
    assert.deepEqual(parts(id, undefined).filter((part) => !parts(id, phone).includes(part)), off, id);
    const lost = edges(id, undefined).filter((edge) => !edges(id, phone).includes(edge));
    assert.deepEqual(lost, off.flatMap((part) => lines[part]), id);
    for (const layout of [undefined, phone]) for (const part of ahead) {
      assert.ok(!parts(id, layout).includes(part), `${id}: ${part}`);
      assert.ok(!edges(id, layout).some((edge) => lines[part].includes(edge)), `${id}: ${part}`);
    }
  }
  // The answer's tile stands at the right of the Model Client and the Loop, over the Plan.
  const html = flowMarkup("planning", phone);
  const tile = html.match(/class="flow-metrics is-placed" style="left:(\d+)px;top:(\d+)px;width:(\d+)px"/)
    .slice(1).map(Number);
  const box = (part) => html.match(new RegExp(`data-part="${part}"[^>]*?style="left:(\\d+)px;`
    + "top:(\\d+)px;width:(\\d+)px;height:(\\d+)px")).slice(1).map(Number);
  assert.ok(tile[0] > box("model")[0] + box("model")[2] && tile[0] + tile[2] <= 336 - 8 && tile[1] < box("loop")[1]);
  assert.ok(tile[0] >= box("plan")[0] - 40);
});
