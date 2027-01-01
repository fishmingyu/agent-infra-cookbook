// The phone layouts of Retrieval, Context Compaction, Prompt Caching, Prompt Injection and the three control lessons,
// Approval, Permissions and Sandbox. Each keeps its wide frames; its overview narrows to a stage 336 wide, its panels
// stand under it, and its rows fold, never shrink. Last, the parts the core lessons' sentences name, seen on a phone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { flowMarkup, flowState, flowTimeline } from "../book/learn/flow.mjs";
import { flowRows } from "../book/learn/flow-motion.mjs";
import { rowsFocus, stageZoom } from "../book/learn/timeline.mjs";

const css = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");
const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decode = (text) => text.replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity);
// A row a phone stands in a shared place names the panel it belongs to (`data-of`).
const ROW = /data-thing="(\w+)"(?: data-of="\w+")?>([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g;
const rows = (id, layout) =>
  Object.fromEntries([...flowMarkup(id, layout).matchAll(ROW)].map(([, key, row]) => [key, row]));
const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
const plain = (row) => decode(row.replace(/<[^>]+>/g, "")).replace(/\s+/g, "");
// A row's lines, as flow.mjs broke them: the spans of its `flow-said-lines`, each a line, marks inside it included;
// or a row of one line, its text beside its head. A row of two faces, as a passage of Retrieval is, holds the same
// lines in each: its first face's are read.
const text = (line) => decode(line.replace(/<[^>]+>/g, ""));
const lines = (whole) => {
  const row = whole.replace(/^<span class="flow-face">/, "");
  if (row.includes('class="flow-said-lines">'))
    return row.split('class="flow-said-lines">')[1].split("</span></span>")[0].split(/<\/span><span>/).map(text);
  const one = row.match(new RegExp(String.raw`^<div class="flow-line[^"]*">`
    + String.raw`<span class="(?:player-chip|flow-source)[^"]*">[^<]*</span><span>(.*?)</span>`));
  return one ? [text(one[1])] : [];
};
// How tall a thing stands on a phone (tools-walkthrough.css): a row its role's chip, 20, or a name, 17, over lines 18
// apart, in 4px of padding top and bottom, 2px apart; a stored message, an empty row, a row of a table or a line of a
// file 32, a table's names 24; a score 22; the count a panel's header says, 20; Context Compaction's window, 52; and
// the control lessons' cards, 19 a row, and pills.
const cardRows = (row) => (row.match(/class="flow-row/g) ?? []).length;
const heightOf = (row) => {
  if (row.startsWith('<div class="flow-head-count"')) return 20;
  if (row.startsWith('<div class="flow-window"')) return 52;
  if (row.includes("flow-said-lines")) return (row.includes('"flow-source"') ? 27 : 30) + 18 * lines(row).length;
  if (row.startsWith('<div class="flow-line is-cells is-head"')) return 24;
  if (row.startsWith('<div class="flow-line') || row.startsWith('<div class="flow-code"')) return 32;
  if (row.includes("is-score")) return 22;
  if (row.startsWith('<div class="flow-card is-page"')) return 50;
  if (row.startsWith('<div class="flow-card is-call"')) return 14 + 19 * cardRows(row);
  if (row.startsWith('<div class="flow-card"')) return 15 + 20 * cardRows(row);
  if (row.includes("flow-pill")) return 27;
  if (row.includes("flow-idle")) return 22;
  if (row.includes("flow-say")) return 0;
  // What Approval does with a call: a note of one line, or of two where it asks nobody in a sandbox.
  if (row.includes("flow-asked")) return row.includes("</span><span>") ? 40 : 23;
  throw new Error(`no height for ${row.slice(0, 80)}`);
};
// The control lessons, whose last frames name a panel as their subject.
const CONTROLS = new Set(["safety", "capabilities", "sandbox"]);
// Each figure's panels, top to bottom.
const FIGURES = {
  retrieval: ["detailMemory", "detailContext"],
  revisions: ["detailRows", "detailFound", "detailContext"],
  compaction: ["detailContext", "detailSession"],
  caching: ["detailRequest"],
  // Injection's Context goes on in its own place once the reworded upload's rows come in (`shares`).
  injection: ["context", "contextLater"],
  // A rule's table first, right under Tools and the gate whose decisions it holds, inset beside the command's line
  // down from Tools, with the command's place under it; then, under the whole overview, setup.sh's lines, near the
  // command that runs them, inset 12 more from the left so the Loop's line down the stage's left edge passes beside
  // them to Context, which stands last, with or without a rule.
  safety: ["setup", "context"],
  capabilities: ["checks", "setup", "context"],
  sandbox: ["checks", "setup", "context"],
};

test("on a phone Retrieval, Updates & Expiry, Compaction, Caching, Injection and the controls fold rows at 34 under the "
  + "overview", () => {
  assert.match(css, new RegExp(String.raw`:is\(\[data-flow="retrieval"\], \[data-flow="revisions"\], `
    + String.raw`\[data-flow="compaction"\], \[data-flow="caching"\],\n {2}\[data-flow="injection"\]\)`
    + String.raw`\[data-layout="phone"\]\n {2}\.flow-stage \{ --row-width: 292px; \}`));
  assert.match(css, new RegExp(String.raw`\.flow:is\(\[data-flow="safety"\], \[data-flow="capabilities"\], `
    + String.raw`\[data-flow="sandbox"\]\)\[data-layout="phone"\] \.flow-stage \{\n {2}--row-width: 292px;\n\}`));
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
    const under = panels.filter((part) => part !== "checks");
    assert.ok(box(under[0])[1] > Math.max(...overview.map(({ box: [, y, , h] }) => y + h)), id);
    const over = (part) => panels.indexOf(part) < panels.indexOf("context");
    for (const part of under) assert.deepEqual([box(part)[0], box(part)[2]], over(part) ? [24, 300] : [12, 312], id);
    if (panels.includes("checks")) {
      // The rule's table stands 16 under Tools, right of the command's line down from Tools, and over the command.
      const [x, y, w, h] = box("checks"), tools = box("tools")[1] + box("tools")[3];
      const down = Number(html.match(new RegExp(`d="M(\\d+) ${tools}V\\d+"`))[1]);
      assert.deepEqual([y - tools, x - down, x + w], [16, 12, 324], id);
      assert.ok(box("process")[1] > y + h && box("project")[1] > y + h, id);
    }
    // The Loop's line to Context reaches Context's top, beside every panel over it.
    const add = html.match(/data-edge="add"\s+d="M(\d+) \d+V(\d+)"/);
    if (add) {
      const [x, to] = add.slice(1).map(Number);
      assert.equal(to, box("context")[1], id);
      for (const part of panels.slice(0, panels.indexOf("context"))) assert.ok(x < box(part)[0] - 4, `${id} ${part}`);
    }
    assert.ok(overview.every(({ box: [x, , w] }) => x >= 0 && x + w <= width), id);
    assert.equal(Math.max(...boxes.map(({ box: [, y, , h] }) => y + h)), height, id);
    // A row holds what it holds on a desktop, folded at 34 characters, a line it continues indented: the same
    // characters, only its spaces moved. Context Compaction's rows keep their first line, cut at a word or a field
    // with " …" where the message runs on, all but the summary, which the frames about it read whole.
    const [desk, small] = [rows(id), rows(id, phone)];
    assert.deepEqual(Object.keys(small), Object.keys(desk), id);
    const heights = {};
    for (const [key, row] of Object.entries(small)) {
      const said = lines(row), cut = id === "compaction" && key !== "summary" && plain(row) !== plain(desk[key]);
      if (cut) {
        assert.ok(said.length === 1 && said[0].endsWith(" …"), `${id} ${key}: ${said}`);
        assert.ok(plain(lines(desk[key]).join("")).startsWith(plain(said[0].slice(0, -2))), `${id} ${key}`);
      } else assert.equal(plain(row), plain(desk[key]), `${id} ${key}`);
      for (const line of said) assert.ok(line.length <= 34, `${id} ${key}: ${line}`);
      // A line that goes on from the one before is indented; any other starts a line of the wide row, a cut one up to
      // its " …".
      for (const line of said.filter((each) => !each.startsWith("  ")).map((each) => cut ? each.slice(0, -2) : each))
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
    const shared = [...html.matchAll(/data-part="([^"]+)" data-shared/g)].map(([, part]) => part);
    for (let to = 0; to <= plan.end; to++) {
      // The same frames as the wide layout: each caption, part and thing as it is there; only where it stands differs,
      // and panels a phone stands in one place (`shares`) are hidden by turns, which the wide stage never does.
      const [wide, after] = [at(to), at(to, "phone")];
      const frame = ({ caption, gate, hide, off, down, active, about, metrics, tag }) =>
        [caption, gate, hide.filter((part) => !shared.includes(part)), off, down, active, about, metrics, tag];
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
      // part of each request it sends, and its sixth is more than a screen holds: there the page shows the last of
      // them, the new parts after the cached ones, and cuts none in two.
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
        const kept = fits ? marked : [marked.sort((a, b) => after.things[b].at[1] - after.things[a].at[1])[0]];
        if (!fits) assert.equal(id, "caching", `${id} ${to}: ${marked.join(" ")}`);
        for (const top of [-800, -600, -400, -200, 0, 150, 300, 450]) {
          const screen = ([a, b]) => [top + a * scale, top + b * scale];
          const by = span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
            adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks),
            brings: span.brings && span.brings.map(screen),
            shown: span.shown && span.shown.map(screen) }, { above: 56, below });
          for (const key of kept) {
            const [, y] = after.things[key].at;
            const [low, high] = screen([y - heights[key] / 2, y + heights[key] / 2]).map((edge) => edge - (by ?? 0));
            assert.ok(low >= 56 - 1 && high <= below + 1, `${id} ${to} ${key} from ${top}: ${low}–${high}`);
          }
          for (const key of fits ? [] : marked) {
            const [, y] = after.things[key].at;
            const [low, high] = screen([y - heights[key] / 2, y + heights[key] / 2]).map((edge) => edge - (by ?? 0));
            for (const edge of [56, below])
              assert.ok(low >= edge - 1 || high <= edge + 1, `${id} ${to} ${key} from ${top}, ${edge}: ${low}–${high}`);
          }
          // In the control lessons what a frame names as its subject (`about`) stands in the room too, a panel whole,
          // as the last frames set the call that was read beside setup.sh's two lines.
          for (const key of CONTROLS.has(id) ? after.about : []) {
            const [y, h] = key in after.things ? [after.things[key].at[1] - heights[key] / 2, heights[key]]
              : [box(key)[1], box(key)[3]];
            const [low, high] = screen([y, y + h]).map((edge) => edge - (by ?? 0));
            assert.ok(low >= 56 - 1 && high <= below + 1, `${id} ${to} ${key} from ${top}: ${low}–${high}`);
          }
        }
      }
    }
  }
});

test("in the guard figures a proposed call waits at the Loop, and joins Context with its result, one batch", () => {
  // As the model proposed a call, its row landed in Context, so on a phone the page went down to Context and the call
  // set off for its gate above the view. The runtime saves a call with its result, one batch, so Context holds the
  // call only then; as the model proposes it only the Loop lights, where it waits.
  const CALLS = { safety: ["plainCall", "scriptCall"], capabilities: ["otherCall", "scriptCall"],
    sandbox: ["scriptCall"] };
  for (const [id, calls] of Object.entries(CALLS)) {
    const plan = flowTimeline(id);
    const frames = [...Array(plan.end + 1).keys()].map((to) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout: "phone" });
    });
    const proposed = frames.filter((state) => state.caption.startsWith("The model proposes"));
    const added = frames.filter((state) => state.caption.includes("adds it to Context"));
    assert.equal(proposed.length, calls.length, id);
    assert.equal(added.length, calls.length, id);
    calls.forEach((key, n) => {
      assert.deepEqual(proposed[n].active, ["loop"], `${id} ${key}`);
      assert.ok(!proposed[n].things[key].show, `${id} ${key}`);
      const first = frames.findIndex((state) => state.things[key].show);
      assert.equal(frames[first], added[n], `${id} ${key}`);
      assert.ok(added[n].active.includes("add") && added[n].active.includes("context"), `${id} ${key}`);
    });
  }
});

test("on a phone Compaction shows the travel turn fade as Context leaves it out of the next request", () => {
  // The frame took the travel turn's rows out and changed the gauge, far down Context's panel, so a phone's page went
  // to the gauge and left the rows the sentence names above the screen (R19). The rows now fade where they stand,
  // and the gauge changes as the summary goes in, a frame on: the page goes to the faded rows.
  const html = flowMarkup("compaction", { layout: "phone" });
  const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, lane, d]) => ({ id: lane, d }));
  const heights = Object.fromEntries(Object.entries(rows("compaction", { layout: "phone" }))
    .map(([key, row]) => [key, heightOf(row)]));
  const plan = flowTimeline("compaction");
  const at = (to) => {
    const stage = plan.offsets.findLastIndex((offset) => offset <= to);
    return flowState("compaction", stage, to - plan.offsets[stage], { layout: "phone" });
  };
  const to = [...Array(plan.end + 1).keys()]
    .find((frame) => at(frame).caption === "Context leaves the travel turn out of the next request.");
  const [before, after] = [at(to - 1), at(to)];
  assert.ok(["u1", "c1", "t1", "a1"].every((key) => after.things[key].show && after.things[key].is === "is-faint"));
  assert.equal(after.things.window.is, before.things.window.is);
  assert.notEqual(at(to + 1).things.window.is, after.things.window.is);
  const span = flowRows(before, after, { boxes, lanes }, heights);
  // The travel turn whole, wherever the reader stood.
  const seen = ["u1", "c1", "t1", "a1"].map((key) => [key, after.things[key].at[1] - heights[key] / 2,
    after.things[key].at[1] + heights[key] / 2]);
  const zoom = stageZoom(299, 336, true);
  for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
    for (const top of [-800, -600, -400, -200, 0, 150]) {
      const screen = ([a, b]) => [top + a * scale, top + b * scale];
      const by = rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
        adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks),
        brings: span.brings && span.brings.map(screen),
        shown: span.shown && span.shown.map(screen) }, { above: 56, below }) ?? 0;
      for (const [key, a, b] of seen) {
        const [low, high] = screen([a, b]).map((edge) => edge - by);
        assert.ok(low >= 56 && high <= below, `${key} from ${top} at ${scale}: ${low}–${high}`);
      }
    }
  }
});

test("Compaction's gauge and its label stand inside Context's panel in every frame, clear of its border", () => {
  // On a phone the panel was as tall as the request the film opens with. The request after compaction is the taller
  // one there, since its summary is read whole, so from the frame Ada asks for the report the gauge under its rows
  // ended 8px past the panel's edge and the border crossed its label. The panel is as tall as the taller request.
  for (const layout of ["wide", "phone"]) {
    const html = flowMarkup("compaction", { layout });
    const [, top, , tall] = html.match(new RegExp(String.raw`data-part="detailContext"[^>]*?style="left:(\d+)px;` +
      String.raw`top:(\d+)px;width:(\d+)px;height:(\d+)px"`)).slice(1).map(Number);
    const plan = flowTimeline("compaction");
    let shown = 0;
    for (let to = 0; to <= plan.end; to++) {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      const state = flowState("compaction", stage, to - plan.offsets[stage], { layout });
      assert.ok(!state.boxes?.detailContext, `${layout} ${to}`);
      if (!state.things.window.show) continue;
      shown++;
      // The gauge's box is 52 tall, its label the last line of it, centred where the gauge stands.
      const [, y] = state.things.window.at;
      assert.ok(y - 26 >= top && top + tall - (y + 26) >= 8, `${layout} ${to}: ${top + tall - (y + 26)}`);
    }
    assert.equal(shown, plan.end + 1, layout);
  }
});

test("on a phone a sentence names only parts the page shows as its frame ends, in the core lessons", () => {
  // A sentence named the Loop or Tools while the page stood on rows a screen under them (R12 UI): either the page
  // goes to the part too (`about`), where the part and what the frame changes fit on the screen together, or the
  // sentence says what is seen. A part counts as shown where any part holding its name is, as Held by the Loop holds
  // the Loop's. The page walks the frames from the figure's top.
  const NAME = new RegExp(String.raw`data-part="([^"]+)"[^>]*?style="left:\d+px;top:(\d+)px;width:\d+px;height:(\d+)px"`
    + String.raw`[^>]*>(?:<span class="flow-name">([\s\S]*?)<\/span>)?`, "g");
  for (const id of ["tools", "loop", "sessions", "branches", "retrieval", "revisions", "memory"]) {
    const html = flowMarkup(id, { layout: "phone" });
    const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
    const named = [...html.matchAll(NAME)].map(([, , top, height, name = ""]) => ({ top: Number(top),
      bottom: Number(top) + Number(height), name: decode(name.replace(/<[^>]+>/g, "")).trim().toLowerCase() }));
    const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)]
      .map(([, lane, d]) => ({ id: lane, d }));
    const heights = Object.fromEntries(Object.entries(rows(id, { layout: "phone" })).map(([key, row]) => {
      try { return [key, heightOf(row)]; } catch { return [key, 40]; }
    }));
    const plan = flowTimeline(id);
    const at = (to) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout: "phone" });
    };
    // The page as it stands at 390x844 and at 360x780: a stage 314 and 284 wide, and a held foot of 124 over its fade.
    const pages = [[stageZoom(314, 336, true), 844 - 124 - 16], [stageZoom(284, 336, true), 780 - 124 - 16]];
    for (const [scale, below] of pages) {
      let top = 104;
      for (let to = 1; to <= plan.end; to++) {
        const [before, after] = [at(to - 1), at(to)];
        const span = flowRows(before, after, { boxes, lanes }, heights);
        const screen = ([a, b]) => [top + a * scale, top + b * scale];
        const by = span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
          adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks),
          brings: span.brings && span.brings.map(screen),
          shown: span.shown && span.shown.map(screen) }, { above: 56, below });
        top -= by ?? 0;
        const caption = after.caption.toLowerCase();
        const words = new Set(named.map(({ name }) => name).filter((name) => name.length >= 4
          && new RegExp(String.raw`\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\b`).test(caption)));
        for (const word of words) {
          const seen = named.some(({ name, top: a, bottom: b }) => name.includes(word)
            && top + b * scale > 56 + 8 && top + a * scale < below - 8);
          assert.ok(seen, `${id} ${to + 1} at ${scale}: “${after.caption}” names ${word}, out of view`);
        }
      }
    }
  }
});

test("on a phone Retrieval keeps the count of messages sent in Context's header, over its rows", () => {
  // The count stood at the right of the first row each request added on a phone: the tools row, then the model's
  // call, where "Request 2 sent: 4 messages" read as a note on that call (R21-A). It stands in Context's header there
  // too, as wide, at the panel's right over its first row, in every frame that shows it.
  const id = "retrieval";
  for (const layout of [undefined, "phone"]) {
    const html = flowMarkup(id, { layout });
    const [x, y, w] = html.match(/data-part="detailContext"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px/)
      .slice(1).map(Number);
    const plan = flowTimeline(id);
    let shown = 0;
    for (let to = 0; to <= plan.end; to++) {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      const { things } = flowState(id, stage, to - plan.offsets[stage], { layout });
      if (!things.count.show) continue;
      shown++;
      // A 20px line, 20 under the panel's top, in the header's 40; the first row, the tools on offer, under it.
      assert.deepEqual(things.count.at, [x + w - 14 - 90, y + 20], `${layout} ${to}`);
      const first = things.offered.at[1] - heightOf(rows(id, { layout }).offered) / 2;
      assert.ok(things.count.at[1] + 10 <= first, `${layout} ${to}: ${first}`);
    }
    assert.equal(shown, 9, layout);
  }
});
