// Layout shared by every lesson: figures that fit their card from 1024px up, a tall figure's foot that stays in view,
// scrollers that fade the edge they hold more past, code that breaks only between names, and pictures that stop.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { moreOf, snapToLine } from "../book/learn/edges.mjs";
import { flowMarkup, hasFlow } from "../book/learn/flow.mjs";
import { codeBreaks } from "../book/learn/highlight.mjs";
import { LOOP_CYCLES, loopPlay } from "../book/learn/lead-ins.mjs";
import { lessonDiagramMarkup } from "../book/learn/lesson-diagrams.mjs";
import { newestScroll } from "../book/learn/stream-replay.mjs";
import { axisScroll, foundOn } from "../book/learn/time-axis.mjs";
import { isTall, LEAST_ZOOM, stageZoom } from "../book/learn/timeline.mjs";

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

test("Play never moves the page, and a figure taller than the screen keeps its sentence and controls in view", () => {
  // Subagents (1,177px), Agent Teams, Isolation and Programmatic Tools are taller than a phone's screen.
  assert.equal(isTall(1177, 844, 56), true);
  assert.equal(isTall(700, 844, 56), false);
  const css = read("tools-walkthrough.css");
  // The sentence and the controls stand as one, so as a tall figure comes into view the controls never cover it.
  assert.match(css, /\.walkthrough\.is-tall > :is\(\.figure-foot, \.tw-controls\) \{ position: sticky; bottom: 0; z-index: 6; \}/);
  assert.match(css, /\.walkthrough\.is-tall > \.figure-foot \{ background: var\(--surface\); \}/);
  assert.match(lessonDiagramMarkup("teams"), /<div class="figure-foot"><div class="flow-foot[^"]*">[\s\S]*?<footer class="tw-controls[\s\S]*?<\/footer><\/div>\s*<\/section>/);
  assert.match(flowMarkup("durable"), /<div class="figure-foot"><div class="flow-foot[^"]*">[\s\S]*?<footer class="tw-controls[\s\S]*?<\/footer><\/div>\s*<\/section>/);
  // The controls keep their band and their own rules' weight inside the foot (`:where` adds none).
  assert.match(read("stage.css"), /:is\(\.walkthrough, :where\(\.walkthrough > \.figure-foot\), \.player, \.so-figure\) > \.tw-controls \{ background: var\(--band\); \}/);
  const timeline = read("timeline.mjs");
  assert.match(timeline, /el\.classList\.toggle\("is-tall", isTall\(el\.offsetHeight, innerHeight, header\)\);/);
  for (const file of ["flow.mjs", "lesson-diagrams.mjs", "tools-walkthrough.mjs"]) {
    const source = read(file);
    assert.match(source, /const releaseFoot = holdFoot\(el\);/, file);
    // Nothing a figure's controls do scrolls the page (ML5-01): not Play, not a step, not a stage.
    assert.doesNotMatch(source, /window\.scrollBy|window\.scrollTo|[^.\w]scrollTo\(\{ top|reveal\(\)/, file);
  }
  // Agent Teams' Session rows sit closer on a phone, so the room the lead's four rows keep is shorter.
  const phone = block(read("lesson-diagrams.css"), "@media (max-width: 600px)", ".team-board-head");
  assert.match(phone, /\.team-row \{ min-height: 26px; padding: 3px 8px; column-gap: 6px; \}/);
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
  // Talk to an LLM's workbench: side by side each column's view scrolls on its own under its tabs (R5-02).
  const wide = block(read("request.css"), "@media (min-width: 1101px)", "tabpanel");
  assert.match(wide, /\.rq-workbench \{ height: var\(--workbench-height\); grid-template-rows: minmax\(0, 1fr\); overflow: clip; \}/);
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

test("code in a figure's row breaks after its bracket, never inside a name", () => {
  // Programmatic Tools' calls at 390 read "expense(" / "member="ada")", not "member="a" / "da")" (R5-03).
  const markup = lessonDiagramMarkup("program");
  for (const name of ["ada", "bo", "cy"]) assert.ok(markup.includes(`expense(<wbr>member=&quot;${name}&quot;)`), name);
  assert.equal(codeBreaks("messages.extend(run_calls(response))"), "messages.<wbr>extend(<wbr>run_calls(<wbr>response))");
});

test("a picture that keeps moving plays its cycles on the screen, then rests as it stands without motion", () => {
  // WCAG 2.2.2: the MCP opener's two streams, Talk to an LLM's round trip and Streaming's pieces stop (R5-05).
  assert.equal(LOOP_CYCLES, 3);
  assert.equal(loopPlay([{ duration: 7600, delay: 0 }, { duration: 7600, delay: 600 }]), 3 * 7600 + 600);
  assert.equal(loopPlay([]), 0);
  const css = read("lead-ins.css");
  assert.match(css, /\.lead-figure\[data-motion="paused"\] \* \{ animation-play-state: paused; \}/);
  for (const still of [
    /\.lead-figure\[data-motion="still"\] :is\(\.sf-flowline \.is-head, \.sf-flowline \.is-head \.is-light\) \{\s+display: none; animation: none;\s+\}/,
    /\.lead-figure\[data-motion="still"\] :is\(\.sf-piece, \.sf-joined, \.sf-joined i, \.sf-there, \.sf-back\) \{ animation: none; \}/,
    /\.lead-figure\[data-motion="still"\] :is\(\.sf-trip \.sf-there, \.sf-trip \.sf-back\) \{\s+transform:/]) assert.match(css, still);
  // Without motion a piece the picture does not show takes no room, so the frame never scrolls for it.
  assert.match(css, /\.sf-piece:nth-child\(n \+ 4\) \{ display: none; \}/);
  assert.match(read("app.mjs"), /const \[stills, loops\] = \[fitStills\(app\), restLoops\(app\)\];/);
});
