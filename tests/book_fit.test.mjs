// Layout shared by every lesson: figures that fit their card from 1024px up, a tall figure's foot that stays in view,
// scrollers that fade the edge they hold more past, code that breaks only between names, and pictures that stop.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { codeCardMarkup } from "../book/learn/code-card.mjs";
import { moreOf, scrollerRole, snapToLine } from "../book/learn/edges.mjs";
import { flowMarkup, hasFlow } from "../book/learn/flow.mjs";
import { glidePage, MOTION, panStops } from "../book/learn/figure-motion.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { motionPlan } from "../book/learn/lesson-diagram-motion.mjs";
import { codeBreaks } from "../book/learn/highlight.mjs";
import { leadIn, LOOP_CYCLES, loopPlay, motionControl } from "../book/learn/lead-ins.mjs";
import { lessonDiagramMarkup, lessonDiagramState, newestShown, stepsOf } from "../book/learn/lesson-diagrams.mjs";
import { cachedBars, playerMarkup } from "../book/learn/player.mjs";
import { newestScroll } from "../book/learn/stream-replay.mjs";
import { structuredOutputMarkup, TOOL_EFFECT, TOOL_FRAMES, toolLayout } from "../book/learn/structured-output.mjs";
import { toolsStep } from "../book/learn/tools-walkthrough.mjs";
import { axisScroll, foundOn } from "../book/learn/time-axis.mjs";
import { footHung, isTall, LEAST_ZOOM, rowsFocus, stageZoom } from "../book/learn/timeline.mjs";

const read = (name) => readFileSync(new URL(`../book/learn/${name}`, import.meta.url), "utf8");
const course = JSON.parse(read("curriculum.json"));
// The rules a stylesheet sets for one selector, where a rule starts with it.
const rule = (css, selector) =>
  css.match(new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
// The text of the first `@media` block whose condition is `condition` and that holds `marker`.
const block = (css, condition, marker) => {
  for (let at = css.indexOf(condition); at >= 0; at = css.indexOf(condition, at + 1)) {
    let depth = 0, end = css.indexOf("{", at);
    for (let i = end; i < css.length; i++) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}" && --depth === 0) { end = i; break; }
    }
    const body = css.slice(at, end);
    if (body.includes(marker)) return body;
  }
  return "";
};

test("from 1024px up every figure fits its card with its words at 11px: the sidebar narrows, then stands aside", () => {
  const css = read("styles.css");
  assert.match(read("tokens.css"), /--sidebar-width: 264px;/);
  // Under 1340px the sidebar narrows and the column's gutters with it; under 1280px it is the phone's drawer, inert
  // while closed (app.mjs), and the column takes the whole width.
  const narrow = block(css, "@media (max-width: 1340px)", "--sidebar-width: 222px");
  assert.match(narrow, /\.main \{\s*padding-left: 34px;\s*padding-right: 34px;/);
  const drawer = block(css, "@media (max-width: 1279px)", "--sidebar-width: 0px");
  assert.match(drawer, /\.mobile-menu \{\s*display: grid;/);
  assert.match(drawer, /\.sidebar \{\s*width: 260px;\s*transform: translateX\(-100%\);/);
  assert.match(drawer, /\.menu-open \.sidebar \{\s*transform: translateX\(0\);/);
  assert.match(read("app.mjs"), /const drawer = matchMedia\("\(max-width: 1279px\)"\);/);
  // The column at each width: the page keeps 15px for its scroll bar (`scrollbar-gutter: stable`), then the sidebar
  // and two gutters. A flow figure's stage stands 20px in from its card's sides; a schedule fills its card.
  assert.match(css, /scrollbar-gutter: stable;/);
  const column = (w) => w - 15 - (w <= 1279 ? 0 : w <= 1340 ? 222 : 264) - 2 * (w <= 1340 ? 34 : 56);
  const widest = Math.max(...course.lessons.filter((lesson) => hasFlow(lesson.id)).map((lesson) =>
    Number(flowMarkup(lesson.id).match(/class="flow-stage"[^>]*style="[^"]*width:\s*(\d+)px/)[1])));
  assert.equal(widest, 1052);
  assert.match(read("lesson-diagrams.css"), /\.lesson-diagram \.diagram-scene:has\(\.diagram-schedule\) \{ min-width: 1040px; \}/);
  for (const w of [1024, 1100, 1200, 1279, 1280, 1300, 1340, 1341, 1366, 1440, 1599]) {
    // Coordination, Durable and Approvals were cut 31–201px at rest here; schedules stood at 0.76 at 1100 (9.9px).
    assert.ok((column(w) - 40) / widest >= LEAST_ZOOM && stageZoom(column(w) - 40, widest, false) * 13 >= 11, `flow ${w}`);
    assert.ok(column(w) / 1040 * 13 >= 11, `schedule ${w}`);
  }
  // A card is as wide as its column, never as wide as the stage it holds, though it clips without scrolling.
  assert.match(rule(read("tools-walkthrough.css"), ".walkthrough"), /min-width: 0;\s*overflow: clip;/);
});

test("a figure taller than the screen keeps its sentence and transport in view, and what a frame changes over them", () => {
  // Subagents (1,177px), Agent Teams, Isolation and Programmatic Tools are taller than a phone's screen.
  assert.equal(isTall(1177, 844, 56), true);
  assert.equal(isTall(700, 844, 56), false);
  const css = read("tools-walkthrough.css");
  // The sentence and the controls stand as one, so as a tall figure comes into view the controls never cover it: a
  // lesson diagram's, a flow's and a walkthrough's, a film's transport (R6-02) and Structured Output's caption over
  // its transport (R6-01), each card clipping without scrolling so its foot can hold.
  assert.match(css, /:is\(\.walkthrough, \.so-figure, \.player\)\.is-tall > :is\(\.figure-foot, \.tw-controls\) \{\n {2}position: sticky; bottom: calc\(-1 \* var\(--foot-hung, 0px\)\); z-index: 6;\n\}/);
  assert.match(css, /:is\(\.walkthrough, \.so-figure\)\.is-tall > \.figure-foot \{ background: var\(--surface\); \}/);
  // Structured Output's caption holds its sentence over its transport, one foot, so as the figure comes into view
  // from below the two never stand over each other (the layout smoke's R6-01 overlap).
  assert.match(structuredOutputMarkup(), /<figcaption class="figure-foot"><div class="so-caption-stack">[\s\S]*?<\/div>\s*<footer class="tw-controls[\s\S]*?<\/footer><\/figcaption>\s*<\/figure>/);
  assert.match(rule(read("player.css"), ".player"), /overflow: clip;/);
  assert.match(rule(read("structured-output.css"), ".so-figure"), /overflow: clip;/);
  assert.match(lessonDiagramMarkup("teams"), /<div class="figure-foot"><div class="flow-foot[^"]*">[\s\S]*?<footer class="tw-controls[\s\S]*?<\/footer><\/div>\s*<\/section>/);
  assert.match(flowMarkup("durable"), /<div class="figure-foot"><div class="flow-foot[^"]*">[\s\S]*?<footer class="tw-controls[\s\S]*?<\/footer><\/div>\s*<\/section>/);
  // The controls keep their band and their own rules' weight inside the foot (`:where` adds none).
  assert.match(read("stage.css"), /:is\(\.walkthrough, :where\(:is\(\.walkthrough, \.so-figure\) > \.figure-foot\), \.player, \.so-figure\) > \.tw-controls \{ background: var\(--band\); \}/);
  // On a phone the held foot is the sentence and the transport's one row: the track and the stages' names under it
  // hang past the screen's foot. Agent Teams' foot was 242px at 390×844 and covered the Board (ML6-02); it holds 143.
  assert.equal(footHung(944, 832), 100);
  assert.equal(footHung(844, 840), 0);
  const timeline = read("timeline.mjs");
  assert.match(timeline, /const hung = tall && phone\.matches && row\n\s+\? footHung\(foot\.getBoundingClientRect\(\)\.bottom, row\.getBoundingClientRect\(\)\.bottom\) : 0;/);
  assert.match(timeline, /el\.style\.setProperty\("--foot-held", `\$\{foot\.offsetHeight - hung\}px`\);/);
  for (const file of ["flow.mjs", "lesson-diagrams.mjs", "tools-walkthrough.mjs"])
    assert.match(read(file), /const releaseFoot = holdFoot\(el\);/, file);
  assert.match(read("player.mjs"), /player\.releaseFoot = holdFoot\(el\);/);
  assert.match(read("structured-output.mjs"), /const releaseFoot = holdFoot\(figure\);/);
  // What a frame changes stands in the room the held foot leaves, between the header and the foot's fade, 12px in:
  // the page scrolls as little as it must; where the change is taller than the room, its effect shows, else its top.
  const room = { above: 56, below: 844 - 143 - 16 };
  assert.equal(rowsFocus({ span: [200, 600] }, room), null);
  assert.equal(rowsFocus({ span: [500, 760] }, room), 760 - (685 - 12));
  assert.equal(rowsFocus({ span: [20, 300] }, room), 20 - 68);
  assert.equal(rowsFocus({ span: [-200, 760], end: [700, 760] }, room), 760 - 673);
  assert.equal(rowsFocus({ span: [300, 1200] }, room), 300 - 68);
  // Only that follow moves the page, gliding as a view in its card does, and the frame waits for it under Play.
  for (const file of ["flow.mjs", "lesson-diagrams.mjs", "tools-walkthrough.mjs", "player.mjs", "structured-output.mjs"]) {
    const source = read(file);
    assert.doesNotMatch(source, /window\.scrollBy|window\.scrollTo|[^.\w]scrollTo\(\{ top|reveal\(\)|scrollIntoView/, file);
    // Every one of them follows (R7-01, R7-03): films and their Run traces, the Tools walkthrough and Structured
    // Output's two figures held their foot on a phone but never glided, so a film's note stood under its transport.
    assert.match(source, /glidePage\(to, \{ on: \w+, instant[:,} ]/, file);
    assert.match(source, /const to = (rows && )?roomFor\((el|figure), /, file);
  }
  assert.match(read("lesson-diagrams.mjs"), /return \{ wait: mode === "play" \? glide\.wait : 0 \};/);
  // A film follows its current row and the panel's note, the note its effect, and the row waits for the page.
  const player = read("player.mjs");
  assert.match(player, /const to = roomFor\(el, boxes, note\.height \? \[note\] : \[\]\);/);
  assert.match(player, /const wait = show\(where\.at \+ 1, \{ animate: true, follow: true \}\);/);
  assert.match(player, /slider\.addEventListener\("change", \(\) => show\(where\.at, \{ follow: true \}\)\);/);
  assert.match(read("player.css"), /\.player-row\.is-new \{\n {2}animation: player-in 260ms ease-out var\(--player-wait, 0ms\) backwards;/);
  // The walkthrough ends "Receive a call" on the lines that make the call, and Structured Output's tool figure each
  // step on what it changes: the call as the model writes it, the lines Tools checks, Tools' verdict on the map.
  assert.equal(toolsStep(2).effect, ".tw-focus-line, .tw-binding, .tw-waiting");
  assert.equal(toolsStep(3).effect, ".tw-pane:last-child");
  assert.deepEqual(TOOL_FRAMES.map((frame) => TOOL_EFFECT[frame.phase]), [".so-tool-json-pane:first-child .is-active",
    ".so-tool-json-pane:last-child", ".so-tool-json .is-active", ".so-map-frame", ".so-tool-json-pane:last-child",
    ".so-map-frame"]);
  // The keyboard's focus is never under the held foot (R7-02, WCAG 2.4.11): in the foot it raises the whole foot,
  // and elsewhere in the figure it brings what it focuses into the room the foot leaves, which a raised foot shrinks.
  assert.match(css, /:is\(\.walkthrough, \.so-figure, \.player\)\.is-tall > :is\(\.figure-foot, \.tw-controls\):has\(:focus-visible\) \{ bottom: 0; \}/);
  assert.match(timeline, /if \(target === el \|\| foot\.contains\(target\) \|\| !target\.matches\(":focus-visible"\)\) return;\n\s+const to = roomFor\(el, \[target\.getBoundingClientRect\(\)\]\);/);
  assert.match(timeline, /const held = raised \? raised\.offsetHeight : parseFloat/);
  // Agent Teams' Session rows sit closer on a phone, so the room the lead's four rows keep is shorter.
  const phone = block(read("lesson-diagrams.css"), "@media (max-width: 600px)", ".team-board-head");
  assert.match(phone, /\.team-row \{ min-height: 26px; padding: 3px 8px; column-gap: 6px; \}/);
});

test("the page glides to what a frame changes on the travel easing, holds under Pause and gives way to the reader", () => {
  const saved = ["requestAnimationFrame", "cancelAnimationFrame", "scrollTo", "scrollY"].map((key) => globalThis[key]);
  const frames = [];
  globalThis.requestAnimationFrame = (step) => frames.push(step);
  globalThis.cancelAnimationFrame = () => {};
  globalThis.scrollY = 0;
  globalThis.scrollTo = ({ top }) => { globalThis.scrollY = Math.round(top); };
  try {
    const clock = { currentTime: 0, cancel() { this.cancelled = true; } };
    const on = { animate: (keyframes, { duration }) => (assert.equal(duration, MOTION.travel), clock) };
    // A short way goes at once, and the frame does not wait; a longer one glides over `travel`, and the frame waits.
    assert.equal(glidePage(20, { on }).wait, 0);
    globalThis.scrollY = 0;
    const { wait, stop } = glidePage(400, { on });
    assert.equal(wait, MOTION.travel);
    const seen = [];
    for (let time = 0; time <= MOTION.travel / 2; time += 16) {
      clock.currentTime = time;
      frames.shift()();
      seen.push(scrollY);
    }
    assert.ok(seen.every((y, i) => !i || y >= seen[i - 1]) && seen.at(-1) > 200 && seen.at(-1) < 400, seen.join(" "));
    // Paused, its clock stands still, and so does the page.
    const paused = scrollY;
    frames.shift()();
    assert.equal(scrollY, paused);
    // The reader scrolls: the glide stops where the reader has the page.
    globalThis.scrollY = paused + 120;
    clock.currentTime = MOTION.travel * 0.75;
    frames.shift()();
    assert.equal(scrollY, paused + 120);
    assert.equal(frames.length, 0);
    assert.ok(clock.cancelled);
    stop();
  } finally {
    ["requestAnimationFrame", "cancelAnimationFrame", "scrollTo", "scrollY"].forEach((key, i) => { globalThis[key] = saved[i]; });
  }
});

test("every scroller fades the edge it holds more past, and pinned names fade into what passes under them", () => {
  assert.equal(moreOf({ start: 0, size: 100, whole: 300 }), "below");
  assert.equal(moreOf({ start: 40, size: 100, whole: 300 }), "above below");
  assert.equal(moreOf({ start: 12, size: 100, whole: 300 }, "x"), "left right");
  const styles = read("styles.css");
  assert.match(styles, /\[data-fade="y"\]\[data-more="above below"\] \{\n {2}mask-image: linear-gradient\(to bottom, transparent, black var\(--fade-in\), black var\(--fade-out\), transparent\);/);
  assert.match(styles, /\[data-fade="x"\]\[data-more="right"\], \[data-fade="right"\]\[data-more~="right"\] \{/);
  assert.match(styles, /\[data-fade\]:focus-visible, \[data-fade\]:has\(\[data-open\] > \[role="tooltip"\]\) \{ mask-image: none; \}/);
  // Compaction's pinned row names fade into their rows once the stage has scrolled under them (C5-03).
  assert.match(read("tools-walkthrough.css"), /\.flow-viewport\[data-more~="left"\] \.flow-part\.is-side > :is\(\.flow-name, \.flow-rowname\)::after \{\n\s+content: ""; position: absolute; top: 0; bottom: 0; left: 100%; width: 16px; pointer-events: none;\n\s+background: inherit; mask-image: linear-gradient\(to right, black, transparent\);/);
  // Updates & Expiry: the week fades its right edge, its pinned keys fade into it, and the day picked shows with the
  // newest save a search finds on it whole (C5-05).
  assert.match(read("time-axis.mjs"), /watchEdges\(scroller, "x", \{ fade: "right" \}\)/);
  assert.match(block(read("lead-ins.css"), "@media (max-width: 600px)", ".ta-scroll"),
    /:is\(\.ta-corner, \.ta-grid > \.ta-key, \.ta-slider > span\)::after \{[^}]*left: 100%; width: 16px;/);
  assert.deepEqual(foundOn(3), ["deadline:1", "language:1"]);
  assert.deepEqual(foundOn(5), []);
  // At 390 the week shows 314px with an 84px key and a 28px fade, each day 89.7px: on Thursday the newest save, Report
  // due Monday (Thu–Fri), stands whole; Use Rust examples (Wed–Thu) does not fit beside it.
  const day = (d) => [84 + d * 89.7, 84 + (d + 1) * 89.7];
  const view = { left: 0, width: 314, key: 84, fade: 28, max: 398 };
  const thursday = axisScroll([day(3), [day(3)[0], day(4)[1]], [day(2)[0], day(3)[1]]], view);
  assert.ok(thursday + 84 <= day(3)[0] && day(4)[1] <= thursday + 314 - 28, String(thursday));
  assert.equal(axisScroll([day(0), [day(0)[0], day(1)[1]]], view), null);
  // At 360 the week shows 284px, 172 between the key and the fade, and a two-day save is 179px wide, so passed whole
  // it was cut under the fade ("Use Rust examp", "Report due Mo"). A save passes the span of its words and how it
  // ends, "Report due Monday" over "saved", 151px from its start, which fits (R7C-02).
  const narrow = { ...view, width: 284, max: 428 };
  const words = [day(3)[0], day(3)[0] + 151];
  const at = axisScroll([day(3), words, [day(2)[0], day(2)[0] + 151]], narrow);
  assert.ok(at + 84 <= words[0] && words[1] <= at + 284 - 28 + 0.5, String(at));
  assert.ok(day(4)[1] > axisScroll([day(3), [day(3)[0], day(4)[1]]], narrow) + 284 - 28);
  assert.match(read("time-axis.mjs"),
    /const words = \(node\) => \[span\(node\)\[0\], Math\.max\(\.\.\.\[\.\.\.node\.children\]\.map\(\(child\) => span\(child\)\[1\]\)\)\];/);
  // Talk to an LLM's workbench: side by side each column's view scrolls on its own under its tabs (R5-02).
  const wide = block(read("request.css"), "@container rq-page (min-width: 900px)", "tabpanel");
  assert.match(wide, /\.rq-workbench \{ grid-template-columns: [^;]+; height: var\(--workbench-height\);\s+grid-template-rows: minmax\(0, 1fr\); overflow: clip; \}/);
  assert.match(wide, /\.rq-workbench \[role="tabpanel"\] \{ flex: 1 1 0; min-height: 0; overflow-y: auto;/);
  assert.match(read("request-ui.mjs"), /root\.querySelectorAll\("\.rq-workbench \[role=tabpanel\]"\)\]\.map\(\(panel\) => watchEdges\(panel\)\)/);
  // Streaming's raw lines stand with the newest block's top at the panel's top, on a line's top (R5-03).
  assert.equal(newestScroll({ top: 300, bottom: 360, tops: [20, 40, 60, 300, 320, 340], pad: 20, height: 200, max: 400 }), 280);
  assert.equal(newestScroll({ top: 300, bottom: 360, tops: [20, 40, 60, 80, 100, 120, 300], pad: 20, height: 200, max: 90 }), 80);
  assert.equal(newestScroll({ top: 300, bottom: 360, tops: [20, 140, 160, 300, 320, 340], pad: 20, height: 200,
    max: 400, at: "bottom" }), 140);
  assert.match(read("stream-replay.mjs"), /box\.querySelectorAll\("\.rq-output-panel"\)\]\.map\(\(panel\) => watchEdges\(panel\)\)/);
  // A save's ending stands under its words wherever the week's card is narrow, whatever the window, as at 1280px
  // beside the narrowed sidebar ("Use Python examples." was cut there).
  assert.match(read("lead-ins.css"), /\.time-axis \{ container: time-axis \/ inline-size; \}\n@container time-axis \(max-width: 1020px\) \{/);
  // Agent Swarm's slots on a phone: the chart fades its right edge, and its pinned lane names fade into it.
  assert.match(read("swarm-slots.mjs"), /watchEdges\(el\.querySelector\("\.ss-chart"\), "x", \{ fade: "right" \}\)/);
  assert.match(block(read("lesson-diagrams.css"), "@media (max-width: 600px)", ".ss-chart"), /\.ss-name::after \{[^}]*left: 100%; width: 16px;/);
  // The Tools walkthrough's panes, as the four definitions a request sends (R5-12).
  assert.match(read("tools-walkthrough.mjs"), /pane\.dataset\.fade = "y";\n\s+markEdges\(pane\);/);
  // The home map scrolls inside its column on a phone and fades the edge it holds more past, as a figure does (R5-H1).
  assert.match(read("app.mjs"), /watchEdges\(app\.querySelector\("\.runtime-map > \.engineering-viewport"\), "x"\)/);
  // A scroll target stops on a line top the box can reach (R5-07).
  assert.equal(snapToLine(90, [8, 27, 46, 65, 84], 66), 65);
});

test("a box that scrolls is a named stop for the keyboard and wears the book's ring", () => {
  // Chrome makes a box that scrolls a Tab stop; Durable's code box took it with the browser's 1px ring and no name, so a
  // screen reader read the whole function (ML7-09). While it scrolls it is a region named for what it holds.
  assert.deepEqual(scrollerRole("DurableSession.claim, code", true),
    { tabindex: "0", role: "region", "aria-label": "DurableSession.claim, code" });
  assert.deepEqual(scrollerRole("DurableSession.claim, code", false), { tabindex: null, role: null, "aria-label": null });
  assert.match(read("edges.mjs"), /if \(box\.dataset\.more !== more\) box\.dataset\.more = more;\n {2}nameScroller\(box, more !== ""\);/);
  // Every scroller a lesson has carries its name: the code card's snippets, a film's code, the Tools walkthrough's
  // panes, a lesson diagram's scene, a flow's stage that is no place's panel, Structured Output's map, Agent Swarm's
  // slots and Updates & Expiry's week; a lesson diagram's scene and a flow's stage say what they hold through markEdges.
  assert.match(codeCardMarkup({ id: "durable", snippets: [{ file: "agent/ext/durable.py", name: "DurableSession.claim",
    line: 298, text: "def claim(self, call: dict) -> dict:\n    return call" }] }),
  /<pre class="code-block" data-scroll-name="DurableSession\.claim, code">/);
  assert.match(playerMarkup("loop"), /<pre data-scroll-name="agent\/loop\.py, [^"]+"><code>/);
  assert.match(toolsStep(2).panes, /<section class="tw-pane" data-scroll-name="Tools · resolve and call">/);
  assert.match(lessonDiagramMarkup("handoffs"), /<div class="lesson-diagram-scroll" data-scroll-name="[^"]+">/);
  assert.match(flowMarkup("durable"), /<div class="flow-viewport" data-scroll-name="Order 41 Across a Crash">/);
  assert.match(structuredOutputMarkup(), /<div class="so-map-frame" data-scroll-name="The parts the answer passes between">/);
  assert.match(read("swarm-slots.mjs"), /<div class="ss-chart" data-scroll-name="The slots over time">/);
  assert.match(read("time-axis.mjs"), /<div class="ta-scroll" data-scroll-name="The saves, day by day">/);
  for (const file of ["lesson-diagrams.mjs", "flow.mjs"]) assert.match(read(file), /markEdges\((scroller|viewport), "x"\)/, file);
  // The ring is a button's, 2px of accent; a figure's stage takes it inside its edge, and no fade cuts it.
  const styles = read("styles.css");
  assert.match(styles, /\[data-more\]:focus-visible \{ outline: 2px solid var\(--accent\); outline-offset: 2px; mask-image: none !important; \}/);
  assert.match(styles, /:is\(\.lesson-diagram-scroll, \.flow-viewport, \.ss-chart, \.ta-scroll, \.so-map-frame, \.tw-pane\):focus-visible \{\n {2}outline-offset: -2px;/);
  // Streaming's raw lines, which take the focus to scroll, are named and ringed too.
  assert.match(read("stream-replay.mjs"), /<div id="raw" class="stream-replay-raw" tabindex="0" role="region" aria-label="Raw response lines">/);
  assert.match(read("stream-replay.css"), /\.stream-replay-raw:focus-visible \{ outline: 2px solid var\(--accent\); outline-offset: -2px; \}/);
});

test("on a 360px phone a schedule keeps its bars' names, and a film keeps the row its cache bracket needs", () => {
  // Once a schedule has scrolled, a bar that starts under the left fade keeps its name and status just past it, as a
  // bar wider than the view does: Retries' last frame read "uest 1" and "ly" (R7-08).
  const phone = block(read("lesson-diagrams.css"), "@container (max-width: 560px)", ".schedule-bar.is-wide");
  assert.match(phone, /\.lesson-diagram-scroll\[data-more~="left"\] \.schedule-bar:not\(\.schedule-queue\) > :is\(\.diagram-name, \.diagram-status\) \{\n {4}position: sticky; left: 28px;/);
  // Prompt Caching's Run trace grew 12px at its fifth event, where the first cached part made room for its bracket
  // (R7C-01): a bar any run caches keeps that row from the first event, so no event changes the film's height.
  assert.deepEqual([...cachedBars("caching")], ["request"]);
  assert.equal(cachedBars("messages").size, 0);
  assert.match(playerMarkup("caching", { trace: true }), /<div class="player-track can-cache"><div class="player-segs" data-bar="request">/);
  assert.match(read("player.css"), /\.player-track:is\(\.has-cache, \.can-cache\) \{\n {2}margin-bottom: 12px;\n\}/);
});

test("on a phone a frame's moves that do not show at once play in turn, and the view goes to each", () => {
  // Isolation's "Kim's keys come back": two pills, one down bubblewrap's column and one down Docker's, 320px apart on a
  // view of 316. The view went straight to Docker's and bubblewrap's never showed (R7-02). They now play in turn, a
  // gap apart, each column's answer showing as its own pill lands, and the view goes to each as its pill sets off.
  const [iso, isoBefore] = [lessonDiagramState("isolation", 3), lessonDiagramState("isolation", 2)];
  const column = (state) => (key) => {
    const at = state.transfers.findIndex(({ from, to }) => from === key || to === key);
    return at < 0 ? null : 100 + 320 * at;
  };
  const steps = stepsOf(iso, column(iso), 316);
  assert.deepEqual(steps.frame, { sequence: true, gap: MOTION.travel + 400 });
  assert.deepEqual(steps.groups, [[100, 100], [420, 420]]);
  const plan = motionPlan(isoBefore, { ...iso, ...steps.frame }, lessonDiagrams.isolation, "play");
  assert.ok(plan.transfers[1].depart >= plan.transfers[0].land + MOTION.travel + 400);
  assert.deepEqual(iso.then.map((key) => plan.moments[key]), plan.transfers.map((move) => move.land));
  assert.deepEqual(steps.times(plan), plan.transfers.map((move) => move.depart));
  // Where the view holds both, nothing changes.
  assert.equal(stepsOf(iso, column(iso), 1200), null);
  // Agent Teams' shutdown: the lead, then the checker, then the drafter, each in a column of its own. The view went to
  // the drafter at once, past the lead's call (ML7-07); now each group changes as the view reaches it.
  const teamsAt = words => lessonDiagrams.teams.stages.flatMap(stage => stage.frames)
    .findIndex(frame => frame.caption.includes(words));
  const down = teamsAt("shuts both teammates down");
  const [teams, teamsBefore] = [lessonDiagramState("teams", down), lessonDiagramState("teams", down - 1)];
  const at = { lead: 100, "lead-heard-3": 100, checker: 400, drafter: 700 };
  const shutdown = stepsOf(teams, (key) => at[key] ?? null, 316);
  assert.deepEqual(shutdown.frame, { stagger: MOTION.travel + 400 });
  const paced = motionPlan(teamsBefore, { ...teams, ...shutdown.frame }, lessonDiagrams.teams, "play");
  assert.deepEqual(shutdown.times(paced), [0, 960, 1920]);
  assert.ok(paced.evidence >= 1920, "the sentence waits for the last group");
  // A run that ends hands its slot on in the same frame: the one that goes idle, then the one that takes the slot, in
  // turn on a phone, each changing as the view reaches its column (ML8-01).
  for (const [words, groups] of [["the drafter takes it", [["checker"], ["drafter"]]],
    ["the checker takes it", [["drafter"], ["checker"]]]]) {
    const frame = teamsAt(words);
    const [after, before] = [lessonDiagramState("teams", frame), lessonDiagramState("teams", frame - 1)];
    assert.deepEqual(after.cascade, groups, words);
    const handed = stepsOf(after, (key) => at[key] ?? null, 316);
    assert.deepEqual(handed.frame, { stagger: MOTION.travel + 400 }, words);
    assert.deepEqual(handed.times(motionPlan(before, { ...after, ...handed.frame }, lessonDiagrams.teams, "play")),
      [0, 960], words);
  }
  // The last frame changes only the lead, with the view on the drafter, where the shutdown ended: it holds its change,
  // and its sentence, while the view glides back to the lead, so the lead answers in view (ML8-03). So does the frame
  // that ends the lead's first run, after the view went on to the drafter.
  for (const index of [teamsAt("The lead’s run ends there"), down + 1]) {
    const [after, before] = [lessonDiagramState("teams", index), lessonDiagramState("teams", index - 1)];
    const plan = motionPlan(before, after, lessonDiagrams.teams, "play");
    assert.deepEqual(after.changed, ["lead"], after.caption);
    assert.ok(plan.moments.lead >= MOTION.travel && plan.evidence >= plan.moments.lead, after.caption);
  }
  assert.equal(down + 1, lessonDiagrams.teams.stages.flatMap(stage => stage.frames).length - 1);
  const diagrams = read("lesson-diagrams.mjs");
  assert.match(diagrams, /const steps = mode === "play" && !instant \? stepsOf\(after, middle, view\.width\) : null;/);
  assert.match(diagrams, /const paced = \{ \.\.\.current, \.\.\.along\?\.frame, \.\.\.rows\?\.frame \};/);
  // The page does the same down a figure taller than the screen: the cells a pill makes appear count among a frame's
  // ends (ML7-10), and where the cause and the effect do not fit the room together the page shows the cause as the
  // pill sets off and goes with it to the effect; a cascade that does not fit plays its groups in turn (ML7-08).
  assert.match(diagrams, /const ends = boxesOf\(\[\.\.\.\(effects\.at\(-1\) \?\? \[\]\), \.\.\.transfers\.slice\(-1\)\.map\(\(\{ to \}\) => to\),\n\s+\.\.\.\(after\.then \?\? \[\]\)\]\);/);
  assert.match(diagrams, /stops: \[\[wait, start\], \[planned\.transfers\.at\(-1\)\.land, end\]\]/);
  assert.match(diagrams, /return \{ wait, frame: \{ stagger: STEP_GAP \}, pan: planned => \{/);
  // Programmatic Tools' Context column stands whole where the cells a frame changes fit the view: at 360 its role
  // chips read "ssistant" (R7-05).
  assert.match(diagrams, /const whole = at => boxes\.length && high - low <= view\.width\n\s+\? Math\.min\(Math\.max\(at, high \+ pad - view\.width\), low - pad\) : at;/);
  // A growing figure follows the newest version a frame shows and the parent its line comes from, the same under
  // Next and Previous; frame 1 stands on the seed (R7-C3).
  assert.deepEqual(newestShown("self-edit", 0), { newest: "c0", parent: undefined });
  assert.deepEqual(newestShown("self-edit", 2), { newest: "c2", parent: "c1" });
  assert.deepEqual(newestShown("self-edit", 6), { newest: "c6", parent: "c0" });
  assert.deepEqual(newestShown("self-edit", 11), { newest: "c9", parent: "c4" });
  // Handoffs' Reply keeps the height of its longest reply at the scene's width, so the figure and Play stand still
  // from frame to frame at 1040–1366 (ML7-04).
  assert.match(lessonDiagramMarkup("handoffs"), /<div class="hand-slot" data-reserve>/);
  assert.match(diagrams, /slot\.style\.minHeight = `\$\{Math\.ceil\(tallest\)\}px`;/);
});

test("the view goes from stop to stop on the travel easing, holds under Pause and gives way to the reader", () => {
  const saved = ["requestAnimationFrame", "cancelAnimationFrame"].map((key) => globalThis[key]);
  const frames = [];
  globalThis.requestAnimationFrame = (step) => frames.push(step);
  globalThis.cancelAnimationFrame = () => {};
  try {
    const clock = { currentTime: 0, cancel() { this.cancelled = true; } };
    const on = { animate: () => clock };
    let at = 0;
    const stop = panStops({ get: () => at, set: (x) => { at = Math.round(x); }, on, stops: [[560, 100], [1520, 400]] });
    const seen = (time) => { clock.currentTime = time; frames.shift()(); return at; };
    // It glides to the first stop over `travel`, arriving as that move starts, holds there, then glides to the next.
    assert.ok(seen(280) > 0 && seen(560) === 100);
    // Paused, the clock stands still and so does the view.
    assert.equal(seen(900), 100);
    assert.equal(seen(900), 100);
    const gliding = seen(1240);
    assert.ok(gliding > 100 && gliding < 400, String(gliding));
    // The reader scrolls, and it stops where the reader has the view.
    at = 250;
    assert.equal(seen(1300), 250);
    assert.equal(frames.length, 0);
    assert.ok(clock.cancelled);
    stop();
    // Left alone, it arrives at the last stop as that move starts, and stops there.
    clock.cancelled = false;
    at = 0;
    panStops({ get: () => at, set: (x) => { at = Math.round(x); }, on, stops: [[560, 100], [1520, 400]] });
    for (const time of [560, 1000, 1520]) seen(time);
    assert.equal(at, 400);
    assert.equal(frames.length, 0);
  } finally {
    ["requestAnimationFrame", "cancelAnimationFrame"].forEach((key, i) => { globalThis[key] = saved[i]; });
  }
});

test("the sidebar, search's results and the code card's panels fit what they hold", () => {
  // The lesson list and the results scroll and fade the edge they hold more past, so a row is never cut through its
  // letters ("Saved Facts", "Tracing", R7-G1).
  const app = read("app.mjs");
  assert.match(app, /const nav = watchEdges\(app\.querySelector\("\.lesson-nav"\)\);/);
  assert.match(app, /releaseResults = watchEdges\(searchDialog\.querySelector\("\.search-results"\)\);/);
  // At every width each of the code card's panels takes its own height, so the Run tab leaves no empty band under it,
  // and the code's box finds its marks on its return.
  const styles = read("styles.css");
  assert.match(styles, /\n\.code-panel\[aria-hidden="true"\] \{ display: none; \}/);
  assert.ok(!/\.code-panel \{[^}]*grid-area/.test(styles), "the panels no longer share one cell");
  assert.match(read("code-card.mjs"), /if \(name === "code" && marked !== null\) mark\(marked, "instant"\);/);
});

test("code in a figure's row breaks after its bracket, never inside a name", () => {
  // Programmatic Tools' calls at 390 read "expense(" / "member="ada")", not "member="a" / "da")" (R5-03).
  const markup = lessonDiagramMarkup("program");
  for (const name of ["ada", "bo", "cy"]) assert.ok(markup.includes(`expense(<wbr>member=&quot;${name}&quot;)`), name);
  assert.equal(codeBreaks("messages.extend(run_calls(response))"), "messages.<wbr>extend(<wbr>run_calls(<wbr>response))");
});

test("a picture that keeps moving plays its cycles on the screen, then rests, and its control pauses it", () => {
  // WCAG 2.2.2: the MCP opener's two streams, Talk to an LLM's round trip and Streaming's pieces stop (R5-05).
  assert.equal(LOOP_CYCLES, 3);
  assert.equal(loopPlay([{ duration: 7600, delay: 0 }, { duration: 7600, delay: 600 }]), 3 * 7600 + 600);
  assert.equal(loopPlay([]), 0);
  const css = read("lead-ins.css");
  // The `animation` shorthand sets the play state back to running, so a hold weaker than the rule that sets it
  // paused nothing: the MCP Client's streams (`.sf-flowline .sf-run.is-out`, 0,3,0) kept cycling under Pause (R7-01).
  // The hold outranks every such rule, whatever its selector.
  assert.match(css, /\.lead-figure:is\(\[data-motion="paused"\], \[data-motion="held"\]\) \* \{ animation-play-state: paused !important; \}/);
  const shorthands = [...css.matchAll(/([^{}]+)\{[^{}]*\banimation:\s*(?!none)[^;}]+/g)].map((m) => m[1].trim());
  assert.ok(shorthands.some((selector) => selector.includes(".sf-flowline .sf-run.is-out")), shorthands.join(" | "));
  assert.doesNotMatch(css.replace(/animation-play-state: paused !important;/, ""), /animation-play-state/);
  // Three cycles are still 22.8s of the MCP opener: each moving picture has a control in its card's corner that
  // pauses it and plays it on (R6-10), and a picture with a control in it is a group, so the control stays in reach.
  for (const id of ["request", "stream", "mcp"]) {
    const markup = leadIn(id, "before") + leadIn(id, "after");
    const loops = [...markup.matchAll(/<div class="lead-figure[^"]*" role="(\w+)"[^>]*>/g)].filter((m) =>
      /sf-(trip|stream|flowline)/.test(markup.slice(m.index, markup.indexOf("</section>", m.index))));
    assert.ok(loops.length && loops.every((m) => m[1] === "group"), id);
    assert.equal((markup.match(/<button type="button" class="lead-motion" data-lead-motion aria-pressed="false"/g) ?? []).length,
      loops.length, id);
  }
  assert.match(motionControl(), /aria-label="Pause the motion" title="Pause the motion">/);
  const rest = read("lead-ins.mjs");
  assert.match(rest, /if \(figure\.dataset\.motion === "run"\) hold\(figure, "held"\);\n\s+else if \(figure\.dataset\.motion === "still"\) restart\(figure\);/);
  assert.match(rest, /if \(figure\.dataset\.motion === "still" \|\| figure\.dataset\.motion === "held"\) return;/);
  assert.match(css, /\.lead-motion \{\n {2}position: absolute; top: 12px; right: 12px;/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.lead-motion \{ display: none; \} \}/);
  for (const still of [
    /\.lead-figure\[data-motion="still"\] :is\(\.sf-flowline \.is-head, \.sf-flowline \.is-head \.is-light\) \{\s+display: none; animation: none;\s+\}/,
    /\.lead-figure\[data-motion="still"\] :is\(\.sf-piece, \.sf-joined, \.sf-joined i, \.sf-there, \.sf-back\) \{ animation: none; \}/,
    /\.lead-figure\[data-motion="still"\] :is\(\.sf-trip \.sf-there, \.sf-trip \.sf-back\) \{\s+transform:/]) assert.match(css, still);
  // Without motion a piece the picture does not show takes no room, so the frame never scrolls for it.
  assert.match(css, /\.sf-piece:nth-child\(n \+ 4\) \{ display: none; \}/);
  assert.match(read("app.mjs"), /const \[stills, loops\] = \[fitStills\(app\), restLoops\(app\)\];/);
});

test("on a small phone (360px) a card's head, a file, an answer and a map stand inside their card", () => {
  // The layout smoke at 360 found Agent Swarm's knob 22px and its title 8px past the card, the search demo's indexes
  // 8px, Test Loop's failing test 5px and Structured Output's answer 5px; its map of parts scrolled with no fade.
  const diagrams = read("lesson-diagrams.css");
  assert.match(diagrams, /\.swarm-slots \.tw-head > \* \{ max-width: 100%; \}/);
  assert.match(diagrams, /\.ss-knob \{ display: inline-flex; flex-wrap: wrap; justify-content: center;/);
  assert.match(read("lesson-resources.css"),
    /@media \(max-width: 380px\) \{ \.search-demo \.tw-head \.player-segmented button \{ padding-inline: 9px; \} \}/);
  assert.match(read("lead-ins.css"), /@media \(max-width: 380px\) \{ \.sf-doc \{ padding-inline: 10px; \} \}/);
  assert.match(read("structured-output.css"),
    /@media \(max-width: 380px\) \{ \.so-generated pre \{ padding-inline: 12px; \} \.so-spot > \.sf-part \{ padding-inline: 4px; \} \}/);
  // At 360 the tool figure's map scrolled 20px and cut "Matches the schema" (R7-09): its card leaves 284px, where its
  // parts narrow to 122px, as far as Model Client's name allows, and the map fits.
  for (const width of [284, 300, 314]) {
    const layout = toolLayout(width);
    assert.ok(layout.width <= width && layout.part >= 121, `${width}: ${layout.width}, ${layout.part}`);
  }
  assert.equal(toolLayout(284).part, 122);
  assert.match(read("structured-output.mjs"),
    /figure\.querySelectorAll\("\.so-map-frame"\)\]\.map\(\(frame\) => watchEdges\(frame, "x"\)\)/);
});
