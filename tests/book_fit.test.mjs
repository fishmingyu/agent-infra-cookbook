// Layout shared by every lesson: figures that fit their card from 1024px up, a tall figure's foot that stays in view,
// scrollers that fade the edge they hold more past, code that breaks only between names, and pictures that stop.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { codeCardMarkup } from "../book/learn/code-card.mjs";
import { moreOf, scrollerRole, scrollsOn, snapToLine } from "../book/learn/edges.mjs";
import { flowMarkup, hasFlow } from "../book/learn/flow.mjs";
import { glidePage, MOTION, panStops } from "../book/learn/figure-motion.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { motionPlan } from "../book/learn/lesson-diagram-motion.mjs";
import { codeBreaks } from "../book/learn/highlight.mjs";
import { leadIn, LOOP_CYCLES, loopPlay, motionControl } from "../book/learn/lead-ins.mjs";
import { endsOf, holdsWords, lessonDiagramMarkup, lessonDiagramState, newestShown, offView, stepsOf }
  from "../book/learn/lesson-diagrams.mjs";
import { cachedBars, codeMarkup, playerMarkup, rowLabel } from "../book/learn/player.mjs";
import { newestScroll } from "../book/learn/stream-replay.mjs";
import { answerToolMarkup, DECODING_FRAMES, decodingView, structuredOutputMarkup, TOOL_CHECKED_LINE, TOOL_EFFECT, TOOL_FRAMES,
  TOOL_PLACES, toolCallMarkup, toolCompares, toolDefinitionText, toolLayout, toolResponseText }
  from "../book/learn/structured-output.mjs";
import { toolsStep, toolsWalkthroughMarkup } from "../book/learn/tools-walkthrough.mjs";
import { axisScroll, foundOn } from "../book/learn/time-axis.mjs";
import { figureInView, FOOT_FADE, footHung, isTall, LEAST_ZOOM, rowsFocus, stageZoom } from "../book/learn/timeline.mjs";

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
  assert.match(css, /:is\(\.walkthrough, \.so-figure, \.player\)\.is-tall > :is\(\.figure-foot, \.tw-controls\) \{\n {2}position: sticky; bottom: calc\(-1 \* var\(--foot-hung, 0px\)\); z-index: 6;\n/);
  // The held foot is painted on a layer of its own, which the card's clip does not round: it and the band it ends on
  // take the card's lower corners, so at rest no square corner stands past the card's curve.
  assert.match(css, /z-index: 6;\n {2}border-radius: 0 0 var\(--radius-card\) var\(--radius-card\);\n\}/);
  assert.match(css, /:is\(\.walkthrough, \.so-figure\)\.is-tall > \.figure-foot > :last-child \{ border-radius: inherit; \}/);
  assert.match(css, /:is\(\.walkthrough, \.so-figure\)\.is-tall > \.figure-foot \{ background: var\(--surface\); \}/);
  // Structured Output's caption holds its sentence over its transport, one foot, so as the figure comes into view
  // from below the two never stand over each other (the layout smoke's R6-01 overlap).
  for (const markup of [structuredOutputMarkup(), answerToolMarkup()])
    assert.match(markup, /<figcaption class="figure-foot"><div class="so-caption-stack">[\s\S]*?<\/div>\s*<footer class="tw-controls[\s\S]*?<\/footer><\/figcaption>\s*<\/figure>/);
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
  assert.match(timeline, /const held = foot\.offsetHeight - hung;\n\s+el\.classList\.toggle\("is-tall", tall\);/);
  assert.match(timeline, new RegExp(String.raw`for \(const \[node, name, length\] of ` +
    String.raw`\[\[foot, "--foot-hung", hung\], ` +
    String.raw`\[el, "--foot-held", held\]\]\)\n\s+if \(node\.style\.getPropertyValue\(name\) !== ` +
    "`\\$\\{length\\}px`" + String.raw`\) node\.style\.setProperty\(name, `));
  // Neither length is inherited, so measuring a figure as it is first laid out restyles no node of its scene.
  const walkthrough = read("tools-walkthrough.css");
  for (const name of ["--foot-hung", "--foot-held"])
    assert.match(walkthrough, new RegExp(`@property ${name} \\{ syntax: "\\*"; inherits: false; \\}`));
  // The figure is first measured as it is first laid out, before it is painted, by the observer of its size.
  assert.match(timeline, /const sizes = new ResizeObserver\(measure\);\n\s+sizes\.observe\(el\);/);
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
  // The walkthrough ends "Receive a call" on the lines that make the call, each with the note under it, which stood
  // under the screen at "Receive a call" and under the held foot at "Return the result" at 390 and 360 (R8-02).
  // Structured Output's tool figure ends every step on the map and the call's pane (the next test).
  assert.equal(toolsStep(2).effect, ".tw-focus-line, .tw-binding, .tw-waiting, .tw-note");
  assert.equal(toolsStep(3).effect, ".tw-pane:last-child, .tw-note");
  // On a phone the walkthrough's stage title stands in its held foot, over the transport, as a lesson diagram's
  // sentence does: every stage's sentence laid unseen in one cell, so the foot keeps one height, and the scene leaves
  // its title out. Stage 1 says its title there too, as it does over its panes (R8-02).
  const walk = toolsWalkthroughMarkup();
  assert.match(walk, /<div class="figure-foot"><div class="flow-foot is-ruled tw-said"><div class="flow-step-said"><div class="flow-said-now"><p\s+aria-live="polite">[\s\S]*?<\/div><\/div><\/div>\s*<footer class="tw-controls[\s\S]*?<\/footer><\/div>\s*<\/section>/);
  assert.deepEqual([0, 1, 2, 3].map((index) => toolsStep(index).said), [toolsStep(0).said,
    ...[1, 2, 3].map((index) => toolsStep(index).title)]);
  assert.match(toolsStep(0).said, /\*\*definition\*\*/);
  assert.equal((walk.match(/<p aria-hidden="true">/g) || []).length, 4);
  const phoneWalk = block(css, "@container tools-walkthrough (max-width: 600px)", ".tw-said");
  assert.match(phoneWalk, /\.tw-scene-heading \{ display: none; \}\n\s+\.tw-said \{ display: grid; padding-inline: 16px; \}/);
  // Each pane is as tall as what it holds (R9-02); the scene keeps the tallest stage's height (the next test).
  assert.match(phoneWalk, /\.tw-panes, \.tw-scene\.has-no-note \.tw-panes, \.tw-scene\.has-no-note\.has-no-title \.tw-panes \{\n\s+grid-template-columns: minmax\(0, 1fr\); grid-template-rows: auto; height: auto; border-top: 0;\n\s+\}/);
  assert.match(css, /\.tw-said \{ display: none; \}/);
  // From 1024 up "Receive a call"'s model response needs 367px of its pane: the panes hold 372, the title's room 60,
  // so every stage keeps 495px, and no pane is a stop for the keyboard that fades its closing brackets (R8-04).
  assert.match(css, /\.tw-scene-heading \{ display: flex; align-items: center; min-height: 60px; padding: 12px 20px; \}/);
  assert.match(rule(css, ".tw-panes"), /height: 372px;/);
  assert.equal(60 + 372 + 63, 495);
  assert.match(css, /\.tw-scene\.has-no-note \.tw-panes \{ height: 435px; border-bottom: 0; \}/);
  assert.match(css, /\.tw-scene\.has-no-note\.has-no-title \.tw-panes \{ height: 495px; \}/);
  // The keyboard's focus is never under the held foot (R7-02, WCAG 2.4.11): in the foot it raises the whole foot,
  // and elsewhere in the figure it brings what it focuses into the room the foot leaves, which a raised foot shrinks.
  assert.match(css, /:is\(\.walkthrough, \.so-figure, \.player\)\.is-tall > :is\(\.figure-foot, \.tw-controls\):has\(:focus-visible\) \{ bottom: 0; \}/);
  assert.match(timeline, /if \(!target\.matches\(":focus-visible"\)\) return;/);
  assert.match(timeline, /if \(target === el \|\| foot\.contains\(target\)\) return;\n\s+const box = target\.getBoundingClientRect\(\);/);
  // Before that, the focus brings the figure into view (R10-01): Chrome centers a stop it focuses in the room the page
  // keeps for it, 72px under the 64px header to 8px over the screen's foot, so Tab onto a flow's Play, at its foot,
  // left the figure's top under the header for the whole of its play: Injection's 214px at 1440 by 900. A figure that
  // fits stands whole, 8px under the header or over the screen's foot, whichever moves it less, while the focus is in
  // it; a taller one, as the focus comes into it from outside, stands its top 8px under the header.
  const play = 36, under = 70;
  for (const [width, screen] of [[1440, 900], [1280, 800], [1024, 768]]) {
    const header = 64, room = { header, screen };
    const center = (header + 72 + screen - 8) / 2;
    for (const height of [380, 520, 640, screen - header - 16, screen - header + 40, 1300]) {
      // Play centered: the figure's top stands where its foot puts Play in the middle of that room.
      const top = center + play / 2 + under - height, bottom = top + height;
      const by = figureInView({ top, bottom }, room) ?? 0;
      const [now, end] = [top - by, bottom - by];
      if (height <= screen - header - 16) {
        assert.ok(now >= header + 8 - 0.5 && end <= screen - 8 + 0.5, `${width}x${screen}, ${height}: ${now}..${end}`);
        // whichever moves it less: one of its edges stands 8px in, where it had to move
        assert.ok(!by || Math.abs(now - header - 8) < 1 || Math.abs(end - screen + 8) < 1);
      } else assert.ok(Math.abs(now - header - 8) < 1, `${width}x${screen}, ${height}: ${now}`);
    }
  }
  assert.equal(figureInView({ top: 100, bottom: 600 }, { header: 64, screen: 900 }), null);
  assert.equal(figureInView({ top: -150, bottom: 500 }, { header: 64, screen: 900 }), -150 - 72);
  assert.equal(figureInView({ top: 400, bottom: 1000 }, { header: 64, screen: 900 }), 1000 - 892);
  assert.match(timeline, /entering \|\|= !el\.contains\(relatedTarget\);/);
  assert.match(timeline, /const by = \(enters \|\| figure\.height <= room\.screen - room\.header - 16\) && figureInView\(figure, room\);\n\s+if \(by\) scrollTo\(\{ top: Math\.max\(0, scrollY \+ by\), behavior: "instant" \}\);/);
  assert.match(timeline, /if \(!target\.matches\(":focus-visible"\)\) return;\n\s+showFigure\(el, enters\);/);
  // A figure that holds no foot comes into view all the same: Agent Swarm's slots, whose pick at the top of the card
  // left its last rows under the screen's foot from 1024 to 1440, and Updates & Expiry's week.
  assert.match(timeline, /if \(!foot\) return focusShows\(el\);/);
  assert.match(read("swarm-slots.mjs"), /\n {2}focusShows\(el\);\n/);
  assert.match(read("time-axis.mjs"), /const releaseFocus = focusShows\(el\);/);
  assert.match(timeline, /const to = roomFor\(el, \[box\]\);/);
  assert.match(timeline, /const held = raised \? raised\.offsetHeight : parseFloat/);
  // A stop taller than that room, as Saved Facts' stage at 360, lets the foot go while it has the focus, so its ring
  // stands whole on the screen; the foot holds again as the focus moves on (R8 context nit).
  assert.match(timeline, /el\.classList\.toggle\("is-foot-free", el\.classList\.contains\("is-tall"\)\n\s+&& box\.height > innerHeight - headerHeight\(\) - held - FOOT_FADE - 24\);/);
  assert.match(timeline, /const left = \(\{ relatedTarget \}\) => \{ if \(!el\.contains\(relatedTarget\)\) el\.classList\.remove\("is-foot-free"\); \};/);
  assert.match(timeline, /const below = el\.classList\.contains\("is-foot-free"\) \? innerHeight : innerHeight - held - FOOT_FADE;/);
  assert.match(css, /:is\(\.walkthrough, \.so-figure, \.player\)\.is-tall\.is-foot-free > :is\(\.figure-foot, \.tw-controls\) \{ position: relative; \}/);
  // Agent Teams' Session rows sit closer on a phone, so the room the lead's four rows keep is shorter.
  const phone = block(read("lesson-diagrams.css"), "@media (max-width: 600px)", ".team-board-head");
  assert.match(phone, /\.team-row \{ min-height: 26px; padding: 3px 8px; column-gap: 6px; \}/);
});

test("on a phone each Tools stage stands together in the room, and the walkthrough keeps its tallest stage's height", () => {
  // What a phone draws: each stage's panes as tall as what they hold, then its note, at 390 and 360 (R9-02). Panes of
  // 480 and 440px left 367px of "Return the result"'s room blank and its return value above the screen.
  const phoneWalk = block(read("tools-walkthrough.css"), "@container tools-walkthrough (max-width: 600px)", ".tw-said");
  const tallest = Number(phoneWalk.match(/\.tw-scene \{ min-height: (\d+)px; \}/)?.[1]);
  const tools = Number(phoneWalk.match(/\.tw-pane\[data-scroll-name="tools"\] \{ max-height: (\d+)px; \}/)?.[1]);
  const STAGES = {
    390: [[511, 466 + 1], [217, tools + 1, 90], [367, 335 + 1, 90], [200, 175 + 1, 90]],
    360: [[529, 466 + 1], [217, tools + 1, 90], [389, 360 + 1, 89], [200, 175 + 1, 90]],
  };
  const sum = (parts) => parts.reduce((total, part) => total + part, 0);
  // Under the 56px header, over the 134px held foot and its fade, 12px in (roomFor).
  const room = (height) => height - 134 - FOOT_FADE - 12 - (56 + 12);
  assert.deepEqual([room(844), room(780)], [614, 550]);
  for (const [width, stages] of Object.entries(STAGES)) {
    // The scene's height is the first stage's at 360, the narrowest, so no stage is taller and the transport stays.
    for (const stage of stages) assert.ok(sum(stage) <= tallest, `${width}: a stage of ${sum(stage)}px in ${tallest}`);
    // "Return the result": the return value, the calls run, the tool message and the note, at once.
    assert.ok(sum(stages[3]) <= room(780), `${width}: return the result, ${sum(stages[3])}px`);
  }
  assert.equal(sum(STAGES[360][0]), tallest);
  // "Send the request": the messages, the four definitions scrolling in their pane and the note, at 390x844.
  assert.ok(sum(STAGES[390][1]) <= room(844), `send the request, ${sum(STAGES[390][1])}px`);
  // The follow stands on what the scene holds, not on the slack under it.
  assert.match(read("tools-walkthrough.mjs"), /const shown = \[\.\.\.scene\.children\]\.filter\(\(node\) => node\.getClientRects\(\)\.length\);\n\s+const to = roomFor\(el, shown\.map\(\(node\) => node\.getBoundingClientRect\(\)\), ends\);/);
  assert.match(toolsStep(1).panes, /<section class="tw-pane" data-scroll-name="tools">/);
});

test("on a phone the tool figure's map and call hold each step's subject and change, and the page glides once", () => {
  // At 390x844 the page moved +583, -22, -474, +496 and -496px over the five steps: the definition stood between the
  // map and a call pane of 416px, so the map was above the screen while Tools checked the call, and the call under the
  // held foot as it was refused (R10-01). On a phone the definition and the call now take turns in one place under
  // the map, each as tall as what it holds, and the definition's line the call is checked against stands over it.
  const phone = block(read("structured-output.css"), "@container (max-width: 600px)", ".so-tool-against");
  assert.match(phone, /\.so-map-frame \{ margin-bottom: 12px; \}/);
  assert.match(phone, /\.so-tool-json-flow > \.so-tool-json-pane \{ grid-area: 1 \/ 1;/);
  assert.match(phone, new RegExp(String.raw`\.so-tool-json-flow\[data-phase="send"\] > \.so-tool-json-pane:last-child,\n\s+`
    + String.raw`\.so-tool-json-flow:not\(\[data-phase="send"\]\) > \.so-tool-json-pane:first-child \{ visibility: hidden; opacity: 0; \}`));
  assert.match(phone, /\.so-tool-pane-heading \{ min-height: 24px; \}/);
  assert.match(phone, /\.so-lesson \.so-tool-json \{ height: auto; padding-block: 8px; font-size: var\(--text-xs\); \}/);
  assert.match(phone,
    /\.so-lesson \.so-tool-against \{\n\s+display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; margin: 2px 0 6px;/);
  assert.match(phone, /\.so-tool-against code \{\n\s+padding: 2px 6px;[^}]*background: var\(--sunken\); color: var\(--muted\);/);
  assert.match(phone, /\.so-tool-against\.is-lit code \{ background: var\(--accent-pale\); color: var\(--accent-ink\); \}/);
  assert.match(rule(read("structured-output.css"), ".so-lesson .so-tool-against"), /display: none;/);
  // The line over the call is the definition's own, lit while the call is checked against it, as the steps that
  // check light it in the definition, and the call's pane keeps the room of its whole text from the first step.
  assert.equal(TOOL_CHECKED_LINE, '"total": {"type":"number"}');
  assert.ok(toolDefinitionText().split("\n").some((line) => line.trim() === TOOL_CHECKED_LINE));
  const lit = (markup, pane) => [...markup.split(`data-tool-${pane}>`)[1].split("</code>")[0]
    .matchAll(/data-tool-line="(\d+)" class="so-tool-json-line is-active"/g)].map((match) => Number(match[1]));
  for (const frame of TOOL_FRAMES) {
    const markup = toolCallMarkup(frame);
    assert.equal(/class="so-tool-against is-lit"/.test(markup), toolCompares(frame), frame.phase);
    assert.equal(lit(markup, "definition").length > 0 && frame.phase !== "send", toolCompares(frame), frame.phase);
    assert.match(markup, new RegExp(`<div class="so-tool-json-flow" data-phase="${frame.phase}">`));
    const room = markup.match(/class="so-tool-room" aria-hidden="true">([\s\S]*?)<\/code>/)[1];
    assert.equal((room.match(/class="so-tool-json-line"/g) || []).length, toolResponseText(frame).split("\n").length);
  }
  assert.deepEqual(TOOL_FRAMES.filter(toolCompares).map((frame) => frame.phase), ["inspect", "reject", "accept"]);

  // What a phone draws, from the scene's top: its 16px padding, the map, 12px, then the place the two panes share.
  // A pane is its 24px heading, the call's line over it, 8px, its lines at 13px x 1.45 and 8px; a line wider than the
  // pane's inside, 12px in at each side, at Lab Mono's 0.6em advance, wraps once more. Measured in the page: the map
  // [16, 252], the call's pane [264, 559] and the definition's [264, 606] at 360 (R10-01).
  const LINE = 13 * 1.45, AGAINST = 2 + (13 * 1.3 + 2 * 2) + 6;
  const rows = (text, pane) => text.split("\n").map((line) => Math.ceil(line.length * 13 * 0.6 / (pane - 24)));
  const sum = (list) => list.reduce((total, value) => total + value, 0);
  const PANE = { 360: 284, 390: 314 };
  for (const [width, height] of [[360, 780], [390, 844]]) {
    const pane = PANE[width], map = toolLayout(pane).height, slot = 16 + map + 12;
    const definition = rows(toolDefinitionText(), pane), call = rows(toolResponseText(TOOL_FRAMES[1]), pane);
    const panes = { definition: 24 + 16 + sum(definition) * LINE, call: 24 + AGAINST + 16 + sum(call) * LINE };
    // The definition is the taller, so the place, and the figure, keep one height from step to step.
    assert.ok(panes.definition > panes.call, `${width}: ${panes.definition} over ${panes.call}`);
    const scene = slot + panes.definition + 16;
    const line = (pane, list, index) => {
      const top = slot + 24 + (pane === "response" ? AGAINST : 0) + 8 + sum(list.slice(0, index)) * LINE;
      return [top, top + list[index] * LINE];
    };
    // Each step's subject, the map its box rides and Tools' verdict stands on, and what it changes: the definition's
    // lit lines as the request offers it, the call as the model writes it, else the line over the call and the
    // call's lines Tools checks.
    const boxes = (frame) => {
      const markup = toolCallMarkup(frame), list = [[16, 16 + map]];
      if (frame.phase === "send")
        list.push(...lit(markup, "definition").map((index) => line("definition", definition, index)));
      else if (!toolCompares(frame)) list.push([slot, slot + panes.call]);
      else list.push([slot + 24 + 2, slot + 24 + AGAINST - 6],
        ...lit(markup, "response").map((index) => line("response", call, index)));
      return [Math.min(...list.map(([top]) => top)), Math.max(...list.map(([, bottom]) => bottom))];
    };
    // Every step ends on the map and the call's pane (TOOL_PLACES), which hold each of those at once.
    const places = [16, slot + panes.call];
    for (const frame of TOOL_FRAMES) {
      assert.equal(TOOL_EFFECT[frame.phase], TOOL_PLACES);
      const [top, bottom] = boxes(frame);
      assert.ok(top >= places[0] && bottom <= places[1], `${width}, ${frame.phase}: [${top}, ${bottom}]`);
    }
    // The room the held foot leaves (roomFor): under the 56px header, over the sentence in two lines and the
    // transport's row, 132px, and its fade, 12px in. The first sentence took three lines at 360, and left 531px.
    const room = { above: 56, below: height - 132 - FOOT_FADE };
    const inside = room.below - 12 - (room.above + 12);
    assert.ok(places[1] - places[0] <= inside, `${width}: ${places[1] - places[0]}px in a room of ${inside}`);
    // So the page goes to them once, from wherever the reader stands, and stays for the run, Previous and a drag too.
    for (const start of [56 + 8 + 75, height - 120, -scene / 2]) {
      let top = start, glides = 0;
      for (const frame of [...TOOL_FRAMES, ...TOOL_FRAMES.slice(0, -1).reverse()]) {
        const by = rowsFocus({ span: [top, top + scene], end: [top + places[0], top + places[1]] }, room);
        // As roomFor, a move under a pixel is none.
        if (by !== null && Math.abs(by) >= 1) { top -= by; glides += 1; }
        const [from, to] = boxes(frame).map((y) => top + y);
        // rowsFocus moves by whole pixels.
        assert.ok(from >= room.above + 12 - 0.5 && to <= room.below - 12 + 0.5,
          `${width} from ${start}, ${frame.phase}: [${from}, ${to}]`);
      }
      assert.ok(glides <= 1, `${width} from ${start}: ${glides} glides`);
    }
  }
  assert.match(TOOL_PLACES, /^\.so-map-frame, \.so-tool-json-pane:last-child$/);
  assert.match(read("structured-output.mjs"), /const effect = scene\.effect\[frame\.phase\];/);
});

test("a lesson diagram that fits the screen comes whole into it, with its ring, when Tab focuses it", () => {
  // The browser's focus scroll fits the diagram's box, grown by its scroll margin, into the screen less the page's
  // scroll padding: 72px under the 56px header and 8px over the foot. Grown 66px at its top, Retries' 678px schedule
  // could not fit an 844px phone, and Tab left its ring 18px past the foot (R9-03); its margin now gives back all but
  // 8px of the 72, so a diagram of up to 772px stands whole, its 4px ring 4px from the header and from the foot.
  assert.match(read("lesson-diagrams.mjs"), /aria-labelledby="lesson-diagram-title" tabindex="0">/);
  const margin = rule(read("lesson-diagrams.css"), ".lesson-diagram");
  assert.match(margin, /scroll-margin-top: calc\(8px - 72px\);/);
  const [header, above, below, ring] = [56, 72, 8, 4];
  const fits = (height, screen) => height - (72 - 8) <= screen - (header + above) - below;
  assert.ok(fits(678, 844) && fits(678, 780) && fits(772, 844) && !fits(773, 844));
  // Placed at the room's top or foot, its ring stands inside the screen under the header.
  assert.ok(header + above - (72 - 8) - ring >= header && 844 - below + ring <= 844);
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
  assert.match(read("swarm-slots.mjs"), /watchEdges\(chart, "x", \{ fade: "right" \}\)/);
  // A pick changes how much time there is to scroll through: as the bars glide to its span the chart says again
  // whether it holds more, so no edge stays faded and no stop stays, after a pick that fits (ML8-06).
  assert.match(read("swarm-slots.mjs"), new RegExp(String.raw`new ResizeObserver\(\(\) => \{\n\s+laid = true;\n\s+` +
    String.raw`fit\(\);\n\s+markEdges\(chart, "x"\);\n\s+\}\)\.observe\(bars\);`));
  // Every bar is read before any is marked as its pill stands, and none is read before the chart is first laid out.
  assert.match(read("swarm-slots.mjs"),
    /for \(const \[bar, form\] of forms\) for \(const name of FORMS\) bar\.classList\.toggle\(name, form === name\);/);
  assert.match(block(read("lesson-diagrams.css"), "@media (max-width: 600px)", ".ss-chart"), /\.ss-name::after \{[^}]*left: 100%; width: 16px;/);
  // The Tools walkthrough's panes, as the four definitions a request sends (R5-12).
  assert.match(read("tools-walkthrough.mjs"), /pane\.dataset\.fade = "y";\n\s+markEdges\(pane\);/);
  // The home map scrolls inside its column on a phone and fades the edge it holds more past, as a figure does (R5-H1).
  assert.match(read("app.mjs"), /watchEdges\(main\.querySelector\("\.runtime-map > \.engineering-viewport"\), "x"\)/);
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
  // A box named otherwise, as a workbench's pane by its tab, keeps its role and name and is the one stop while it
  // scrolls, whatever it holds: Talk to an LLM's and Streaming's raw response put the focus on a pre or a list of lines
  // inside the pane, 3,244px tall in a pane of 420, whose ring never showed but at its sides (R8-01).
  assert.deepEqual(scrollerRole("", true), { tabindex: "0" });
  assert.deepEqual(scrollerRole("", false), { tabindex: null });
  assert.match(read("edges.mjs"), /const name = box\.dataset\.scrollName;\n {2}if \(name === undefined\) return;/);
  const request = read("request.html"), stream = read("stream-replay.mjs");
  for (const [source, panes] of [[request, ["answer", "raw", "events", "request"]], [stream, ["answer", "raw", "events", "request"]]])
    for (const pane of panes) assert.match(source, new RegExp(`<div[^>]* id="panel-${pane}"[^>]* data-scroll-name=""`), pane);
  for (const source of [request, stream]) {
    assert.doesNotMatch(source, /<pre id="(raw|request-body)"[^>]*tabindex/);
    assert.doesNotMatch(source, /<div id="raw"[^>]*tabindex/);
  }
  // The workbench itself never scrolls (it clips), so it is no stop (R8 basics nit).
  assert.match(request, /<div class="rq-workbench" role="region" aria-label="Request workbench">/);
  // A box that clips without scrolling on an axis, as Agent Swarm's chart above a phone, holds nothing a reader can
  // reach there: it fades no edge and is no stop, though its unused ticks run past it (ML8-06).
  assert.match(read("edges.mjs"), /const y = \(\) => \(scrollsOn\(style\.overflowY\)\n\s+\? moreOf/);
  assert.match(read("edges.mjs"), /const x = \(\) => \(scrollsOn\(style\.overflowX\)\n\s+\? moreOf/);
  assert.deepEqual(["auto", "scroll", "hidden", "clip", "visible"].map(scrollsOn), [true, true, false, false, false]);
  // Every scroller a lesson has carries its name: the code card's snippets, a film's code, the Tools walkthrough's
  // panes, a lesson diagram's scene, a flow's stage that is no place's panel, Structured Output's map, Agent Swarm's
  // slots and Updates & Expiry's week; a lesson diagram's scene and a flow's stage say what they hold through markEdges.
  assert.match(codeCardMarkup({ id: "durable", snippets: [{ file: "agent/ext/long_running/durable.py", name: "DurableSession.claim",
    line: 298, text: "def claim(self, call: dict) -> dict:\n    return call" }] }),
  /<pre class="code-block" data-scroll-name="DurableSession\.claim, code">/);
  assert.match(playerMarkup("loop"), /<pre data-scroll-name="agent\/loop\.py, [^"]+"><code>/);
  assert.match(toolsStep(2).panes, /<section class="tw-pane" data-scroll-name="Tools · resolve and call">/);
  // A figure's stage, as wide as its card, stands in a frame of its own that draws its ring (R10C-01).
  assert.match(lessonDiagramMarkup("handoffs"),
    /<div class="scroll-frame"><div class="lesson-diagram-scroll" data-scroll-name="[^"]+">/);
  assert.match(flowMarkup("durable"),
    /<div class="scroll-frame"><div class="flow-viewport" data-scroll-name="Order 41 Across a Crash">/);
  assert.match(flowMarkup("hooks"), /<div class="scroll-frame"><div class="flow-viewport" role="tabpanel"/);
  assert.match(answerToolMarkup(), /<div class="so-map-frame" data-scroll-name="The parts the answer passes between">/);
  assert.match(read("swarm-slots.mjs"), /<div class="scroll-frame"><div class="ss-chart" data-scroll-name="The slots over time">/);
  assert.match(read("time-axis.mjs"), /<div class="ta-scroll" data-scroll-name="The saves, day by day">/);
  for (const file of ["lesson-diagrams.mjs", "flow.mjs"]) assert.match(read(file), /markEdges\((scroller|viewport), "x"\)/, file);
  // The ring is a button's, 2px of accent, outside the box, where nothing it holds paints over it, as on the week, 16px
  // inside its card; no fade cuts it.
  const styles = read("styles.css");
  assert.match(styles, /\[data-more\]:focus-visible \{ outline: 2px solid var\(--accent\); outline-offset: 2px; mask-image: none !important; \}/);
  // A box as wide as a card that clips it, a workbench's pane, takes it inside its edge, so the card cannot cut it
  // (R8-01: the Events pane showed its ring's bottom line alone at 390); the pane's own padding stands between the
  // ring and its lines, so it no longer runs through each "data:".
  assert.match(styles, /:is\(\.so-map-frame, \.tw-pane, \.rq-output-panel\):focus-visible \{ outline-offset: -2px; \}/);
  // A figure's stage takes it inside its edge too, but drawn by the frame round it, which does not scroll, over all
  // the stage holds: the stage's cards and pinned names painted over a ring drawn on the stage itself, which broke
  // into pieces as the arrow keys scrolled it (R10C-01).
  assert.match(styles, /\.scroll-frame \{ position: relative; isolation: isolate; min-width: 0; \}/);
  assert.match(styles, /\.scroll-frame > :focus-visible \{ outline: none; \}/);
  assert.match(styles, /\.scroll-frame:has\(> :focus-visible\)::after \{\n {2}content: ""; position: absolute; inset: 0; z-index: 10; border: 2px solid var\(--accent\);/);
  // A stage at its card's top rounds its ring with the card's corners, which would cut it.
  assert.match(styles, /\.walkthrough > \.scroll-frame:first-child \{ border-radius: var\(--radius-card\) var\(--radius-card\) 0 0; \}/);
  // A tall figure's held foot hides its fade while a box that scrolls in it has the focus, so the fade never lies on
  // the ring's lower edge where a stage let go of the foot rests on it (R10C-01: Compaction at 360 by 640).
  assert.match(read("tools-walkthrough.css"), /:is\(\.walkthrough, \.so-figure, \.player\)\.is-tall:has\(\[data-more\]:focus-visible\) > :is\(\.figure-foot, \.tw-controls\)::before \{\n {2}visibility: hidden;/);
  assert.match(rule(read("request.css"), ".rq-output-panel"), /padding: 20px 24px;/);
  assert.doesNotMatch(read("stream-replay.css"), /\.stream-replay-raw:focus-visible/);
  // A control in a box that scrolls comes into its view with room for its ring.
  assert.match(styles, /:where\(\[data-more\]\) :is\(a, button, summary, input, select, textarea, \[tabindex\]\) \{ scroll-margin: 6px; \}/);
  // Tab's own scroll leaves every stop 8px over the screen's foot, with room for its 4px ring: a code card's box stood
  // with its ring 4px past it at 390 (R9-03).
  assert.match(styles, /html \{\n {2}scroll-padding-top: calc\(var\(--header-height\) \+ 72px\);\n {2}scroll-padding-bottom: 8px;/);
  // The rings of what stands in a box that scrolls or clips, as the panes' and the films' do: a workbench's tab, as
  // tall as its row at the top of a card that clips or in a list that scrolls, rings 2px inside its top and bottom and
  // 6px out at its sides; a film's row, as wide as its log, and the request's toolbar, at its pane's top, ring inside
  // themselves; a film's setting does not clip its buttons. Before, each showed two or three sides of its ring.
  const requestCss = read("request.css");
  assert.match(requestCss, /\.request-page \.rq-tabs \[role="tab"\]:focus-visible \{ outline: none; \}\n\.rq-tabs \[role="tab"\]:focus-visible::after \{\n {2}content: ""; position: absolute; inset: 2px -6px; border: 2px solid var\(--accent\);/);
  assert.match(requestCss, /\.request-page \.rq-request-toolbar \.rq-text-button:focus-visible \{ outline-offset: -2px; \}/);
  // The Run trace's log scrolls and clips its rows, and the row's button is its only control: the smoke found 15 to 25
  // cut rings a lesson there (Optimize the Prompt, Async Tools), each row's button now ringed inside itself.
  assert.match(read("player.css"), /\.player-row button:focus-visible \{\n {2}outline-offset: -2px;\n\}/);
  assert.doesNotMatch(read("player.mjs"), /<li class="player-row[^`]*<(a|input|select|summary)\b/);
  assert.doesNotMatch(rule(read("player.css"), ".player-segmented"), /overflow/);
  // A table's links stand at its edges, in a figure that scrolls sideways (Resolved's, Final State's and Evolve's
  // benchmarks, Search Indexes' foot): the figure keeps 4px round the table, where the table stood, for their rings.
  assert.match(read("lead-ins.css"), /\.lead-figure:has\(> \.sf-table\) \{ max-width: calc\(100% \+ 8px\); margin-inline: -4px; padding-inline: 4px; \}/);
  // A total keeps 4px under it; a conclusion, as Search Indexes' foot is, holds its link inside its panel's padding.
  assert.match(read("lesson-resources.css"), /\.resource-table > tfoot\.is-total :is\(th, td\) \{ padding-bottom: 4px;/);
  assert.match(read("lesson-resources.css"), /\.resource-conclusion \{\n {2}display: grid; gap: 4px; padding: 14px 20px 16px;/);
  // A button filled with the accent, as every figure's Play is, rings outside itself: an inset ring is drawn in its
  // own fill and shows nothing (R8-01, safety and tools). No rule that rings a figure's buttons inside them reaches a
  // filled one without this one winning.
  const walkCss = read("tools-walkthrough.css");
  assert.match(walkCss, /\.walkthrough button:focus-visible \{ outline: 2px solid var\(--accent\); outline-offset: -3px; \}\n[\s\S]*?\.walkthrough \.button\.primary:focus-visible \{ outline-offset: 2px; \}/);
  for (const name of ["styles.css", "stage.css", "player.css", "tools-walkthrough.css", "lesson-diagrams.css", "request.css",
    "structured-output.css", "lead-ins.css", "lesson-resources.css"]) {
    for (const [, selector, body] of read(name).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/outline-offset: -/.test(body)) continue;
      assert.doesNotMatch(selector, /primary|tw-play|\[aria-(pressed|checked|selected)/, `${name}: ${selector.trim()}`);
    }
  }
});

test("on a 360px phone a schedule keeps its bars' names, and a film keeps the row its cache bracket needs", () => {
  // Once a schedule has scrolled, a bar that starts under the left fade keeps its name and status just past it, as a
  // bar wider than the view does: Retries' last frame read "uest 1" and "ly" (R7-08).
  const phone = block(read("lesson-diagrams.css"), "@container (max-width: 560px)", ".schedule-bar.is-wide");
  // It keeps them so only while what shows of it holds them: at 390 Async's Style bar, scrolled mostly past the edge,
  // pinned "Ready · queued" into the 40px left of it and read "ady · queued", and Request 3 "quest 3" (R8-02, safety
  // and tools); a bar that shows less lets its words go under the fade with it.
  assert.match(phone, /\.lesson-diagram-scroll\[data-more~="left"\] \.schedule-bar\[data-pinned\]:not\(\.schedule-queue\) > :is\(\.diagram-name,\n {4}\.diagram-status\) \{\n {4}position: sticky; left: 28px;/);
  assert.equal(holdsWords(100 + 40, 100, [96, 60]), false);
  assert.equal(holdsWords(100 + 100, 100, [96, 60]), true);
  assert.equal(holdsWords(100 + 99, 100, [96]), false);
  // The axis's last time ends at its edge, as the first starts at it, so the scene's ring, focused at its end, never
  // runs through it: Always-On's "10:10" stood at the scroller's right edge at 390 and 360.
  assert.match(phone, /\.diagram-schedule \[data-diagram-tick\]\.is-end \{ transform: translateX\(-100%\); \}/);
  assert.match(lessonDiagramMarkup("always-on"), /<span data-diagram-tick="\d+" class="is-end" style="--at:100%">/);
  const diagrams = read("lesson-diagrams.mjs");
  assert.match(diagrams, /const edges = \(\) => \{ markEdges\(scroller, "x"\); pinWords\(\); \};/);
  assert.match(diagrams, /next\.disabled = position === plan\.end;\n {4}pinWords\(\);/);
  // Prompt Caching's Run trace grew 12px at its fifth event, where the first cached part made room for its bracket
  // (R7C-01): a bar any run caches keeps that row from the first event, so no event changes the film's height.
  assert.deepEqual([...cachedBars("caching")], ["request"]);
  assert.equal(cachedBars("messages").size, 0);
  assert.match(playerMarkup("caching", { trace: true }), /<div class="player-track can-cache"><div class="player-segs" data-bar="request">/);
  assert.match(read("player.css"), /\.player-track:is\(\.has-cache, \.can-cache\) \{\n {2}margin-bottom: 12px;\n\}/);
  // At 360 a Run trace's row leaves its label a column of 148px. Search Indexes' first row broke its file name at the
  // dot, "cut handbook." / "md · 12 chunks, 96 words", though "handbook.md" alone, about 86px, fits a line: a file's
  // name is one word, and so is a count with the word it counts, so the row breaks only at its other spaces, "cut" /
  // "handbook.md · 12 chunks," / "96 words" (R8C-02).
  // A call's file name stays whole too, with the bracket that closes the call.
  const label = rowLabel("cut handbook.md · 12 chunks, 96 words");
  assert.equal(label, 'cut <span class="player-word">handbook.md</span> · <span class="player-word">12 chunks</span>, '
      + '<span class="player-word">96 words</span>');
  const breaks = (markup) => markup.replace(/<span class="player-word">[^<]*<\/span>/g, "W").match(/<wbr>| /g) ?? [];
  assert.deepEqual(breaks(label), [" ", " ", " ", " "], "only its spaces");
  assert.ok("handbook.md".length * 7.8 < 148);
  assert.equal(rowLabel("move_file(receipts/hotel-lyon.txt)"),
    'move_file(<wbr>receipts/<span class="player-word">hotel-lyon.txt)</span>');
  assert.equal(rowLabel("lineage.jsonl · 9 children"),
    '<span class="player-word">lineage.jsonl</span> · <span class="player-word">9 children</span>');
  // An attribute or a call between names keeps its break at the dot.
  assert.match(rowLabel("index.search(query)"), /index\.<wbr>search/);
  // A command's flag is one word as well, in a row and in a film's code: Isolation's Run trace read "--" /
  // "unshare-net" in its row and "'-" / "c'" in its code at 390 and 360 (R8-03, safety and tools).
  assert.equal(rowLabel("bwrap --ro-bind / / --unshare-net … sh -c"), 'bwrap <span class="player-word">--ro-bind</span> / / '
    + '<span class="player-word">--unshare-net</span> … sh <span class="player-word">-c</span>');
  const code = codeMarkup(["argv = sandbox.wrap(['/bin/sh', '-c', command])", "# bwrap: --ro-bind / /, --unshare-net"]);
  assert.match(code, /&#39;<span class="player-word">-c<\/span>&#39;/);
  assert.match(code, /<span class="player-word">--ro-bind<\/span> \/ \/, <span class="player-word">--unshare-net<\/span>/);
  assert.match(read("player.css"), /\.player-code \.player-word \{ white-space: nowrap; \}/);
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
  // The last frame changes only the lead, with the view on the drafter, where the shutdown ended; so does the frame
  // that ends the lead's first run, after the view went on to the drafter. A frame that sends nothing and changes only
  // what stands out of view glides there first, and its change and its sentence wait for the view (ML8-03): the shared
  // follow does it, so neither frame holds a time of its own, which depended on how long a browser scrolls smoothly.
  for (const index of [teamsAt("the lead’s run ends"), down + 1]) {
    const after = lessonDiagramState("teams", index);
    assert.deepEqual(after.changed, ["lead"], after.caption);
    assert.equal(after.transfers.length, 0, after.caption);
    assert.equal(after.hold, undefined, after.caption);
  }
  assert.equal(offView([700], { left: 0, width: 316 }), true);
  assert.equal(offView([700, 100], { left: 0, width: 316 }), false);
  assert.equal(offView([], { left: 0, width: 316 }), false);
  assert.equal(down + 1, lessonDiagrams.teams.stages.flatMap(stage => stage.frames).length - 1);
  const diagrams = read("lesson-diagrams.mjs");
  assert.match(diagrams, /if \(mode === "play" && !instant && !transfers\.length && offView\(xs, view\)\) \{\n\s+const wait = glideFor\(scroller\.scrollLeft, target\);\n\s+return \{ wait, frame: \{\}, pan: \(\) => \{\n\s+stopPan = panStops\(/);
  assert.match(diagrams, /const held = wait \? \{ \.\.\.paced, hold: Math\.max\(current\.hold \?\? 0, wait\) \} : paced;/);
  assert.match(diagrams, /const steps = mode === "play" && !instant \? stepsOf\(after, middle, view\.width\) : null;/);
  assert.match(diagrams, /const paced = \{ \.\.\.current, \.\.\.along\?\.frame, \.\.\.rows\?\.frame \};/);
  // The page does the same down a figure taller than the screen: the cells a pill makes appear count among a frame's
  // ends (ML7-10), and where the cause and the effect do not fit the room together the page shows the cause as the
  // pill sets off and goes with it to the effect; a cascade that does not fit plays its groups in turn (ML7-08).
  assert.match(diagrams, /const ends = boxesOf\(endsOf\(after\)\);/);
  // A pill that lands in a cell the frame leaves as it was is no effect: the checker's refused claim of T3 ends on the
  // refusal in its Session, and T3 may go under the foot, where the page went down to T3 and left the checker's head
  // under the header at 390 (ML8-04). Elsewhere a landing is an end.
  const teamsFrames = lessonDiagrams.teams.stages.flatMap(stage => stage.frames);
  const refused = teamsFrames.findIndex(frame => frame.caption.includes("The Board refuses"));
  assert.deepEqual(endsOf(lessonDiagramState("teams", refused)), ["checker-refused"]);
  const succeeds = teamsFrames.findIndex(frame => frame.caption.includes("its claim of T3 succeeds"));
  assert.deepEqual(endsOf(lessonDiagramState("teams", succeeds)), ["t3"]);
  // A frame names the cells its sentence is about (`names`): Handoffs' "Its result names the move" ends on the reply's
  // row, and the frames that save a transfer's batch on the state and that row, which stood under the held foot at 360
  // while the page went on to the role cards (ML8-05).
  const handoffs = lessonDiagrams.handoffs.stages.flatMap(stage => stage.frames);
  for (const [words, ends] of [["Its result **names the move**", ["call-1"]], ["saved as one **batch**", ["state", "call-1"]],
    ["writer is active", ["state", "call-3"]]]) {
    const index = handoffs.findIndex(frame => frame.caption.includes(words));
    assert.ok(index >= 0, words);
    assert.deepEqual(endsOf(lessonDiagramState("handoffs", index)), ends, words);
  }
  assert.match(diagrams, /const boxes = \[\.\.\.boxesOf\(\[\.\.\.\(after\.cascade \?\? \[\]\)\.flat\(\), \.\.\.after\.changed, \.\.\.\(after\.then \?\? \[\]\),\n\s+\.\.\.\(after\.names \?\? \[\]\),/);
  // A schedule's frame that names a bar the clock has passed goes back to it as it changes, where the clock's view
  // does not show it: Resolved's "draft 2 is valid" turned Valid off the left edge at 360 (R8-E3).
  const resolved = lessonDiagrams.resolved.stages.flatMap(stage => stage.frames);
  assert.deepEqual(resolved.find(frame => frame.caption.includes("draft 2 is valid")).names, ["draft-2"]);
  assert.match(diagrams, /if \(playhead && follows && moving === "play" && current\.names && planned\) followNamed\(current, planned\);/);
  assert.match(diagrams, /const clock = canvas\.animate\(\[\], \{ duration: Math\.max\(1, due - MOTION\.travel\) \}\);/);
  // A tree's parent and child a little too wide to stand clear of both edges, 304px in a view of 316 at 360, stand
  // from the parent's left edge, both cards named, not centered on the child with the parent cut (R8-C1).
  assert.match(diagrams, /if \(right - left > view\.width - 16 && right - left <= view\.width && cell\) \{/);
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

test("on a phone Agent Teams' member and what a frame changes there and on the Board fit the room at 360x780", () => {
  // What a phone draws at 360x780: each cell's top and bottom in its block, the members' from their heads' top, every
  // column keeping the lead's six rows of room, and the Board's from its head's top, its hairline and padding under
  // its tasks; the lane runs under the mailboxes. Under the members the Board stood 45px below the lane's top, so a
  // member's head and T3 were 753px apart (ML8-04); over them it stands the scene's 14px gap above their heads.
  const MEMBERS = { height: 488, lead: [0, 56], "lead-task": [87, 113], "lead-heard-1": [116, 208],
    "lead-said-1": [211, 237], "lead-heard-2": [240, 314], "lead-said-2": [317, 343], "lead-heard-3": [346, 421],
    "lead-mail": [431, 459], checker: [0, 56], "checker-task": [87, 128], "checker-refused": [131, 205],
    "checker-note": [208, 283], "checker-mail": [431, 488], drafter: [0, 56], "drafter-task": [87, 128],
    lane: [488, 518] };
  const BOARD = { height: 288, t1: [42, 116], t2: [119, 195], t3: [198, 273] };
  const phone = block(read("lesson-diagrams.css"), "@media (max-width: 600px)", ".team-board-head");
  const over = /\n\s*\.team-board \{[^}]*\border: -1;/.test(phone);
  const at = over ? { board: 0, members: BOARD.height + 14 } : { members: 0, board: MEMBERS.height + 45 };
  const box = (key) => key in BOARD ? BOARD[key].map((y) => y + at.board) : MEMBERS[key].map((y) => y + at.members);
  // The room the held foot leaves (roomFor): under the 56px header, over the 143px foot and its 16px fade, 12px in.
  const room = 780 - 143 - FOOT_FADE - 12 - (56 + 12);
  assert.equal(room, 541);
  // Each member a frame acts on, with what the frame changes, makes appear, names or sends from or to in its column
  // and on the Board, and the lane where a pill goes by it (followRows), stands in the room at once.
  const cells = new Map(lessonDiagrams.teams.cells.map((cell) => [cell.id, cell]));
  const column = (key) => cells.get(key).kind === "member" ? key : cells.get(key).member ?? null;
  const frames = lessonDiagrams.teams.stages.flatMap((stage) => stage.frames);
  for (let index = 0; index < frames.length; index++) {
    const after = lessonDiagramState("teams", index);
    const keys = [...after.cascade.flat(), ...after.changed, ...after.then, ...(after.names ?? []),
      ...after.transfers.flatMap(({ from, to }) => [from, to])];
    const shared = [...keys.filter((key) => column(key) === null),
      ...(after.transfers.some(({ path }) => path === "lane") ? ["lane"] : [])];
    for (const member of new Set(keys.map(column).filter(Boolean))) {
      const boxes = [member, ...keys.filter((key) => column(key) === member), ...shared].map(box);
      const span = Math.max(...boxes.map(([, bottom]) => bottom)) - Math.min(...boxes.map(([top]) => top));
      assert.ok(span <= room, `frame ${index + 1}, ${member}: ${span}px in a room of ${room}`);
    }
  }
  assert.match(read("lesson-diagrams.mjs"),
    /const lane = transfers\.some\(\(\{ path \}\) => path === "lane"\)\n\s+\? \[el\.querySelector\("\[data-lane\]"\)/);
});

test("on a phone Handoffs' places stand over its roles, so a change of role and the reply it names fit 360x780", () => {
  // What a phone draws at 360x780, from the top of the first place: the places, then 24px down each role's head, its
  // tools (two for triage, three for the others) and its section. Under the roles the places put the heads 608px
  // above the reply's call at a change of role, and the heads stood under the header in frames 3 and 9 (ML9-04).
  const BOX = { you: [0, 54], state: [54, 126], request: [126, 199], reply: [199, 337], head: [360, 396],
    tools: { triage: [427, 479], policy: [427, 507], writer: [427, 507] } };
  const phone = block(read("lesson-diagrams.css"), "@media (max-width: 600px)", ".team-board-head");
  assert.match(phone, /\.hand-runtime \{ order: -1; padding: 0 0 6px; border-top: 0; border-bottom: 1px solid var\(--line\); \}/);
  assert.match(phone, /\.hand-place:has\(> \.hand-tools\) \{ order: 1; \}\n\s+\.hand-place:has\(> \.hand-section\) \{ order: 2; \}/);
  // The room the held foot leaves (roomFor): under the 56px header, over Handoffs' 165px foot and its fade, 12px in.
  const room = 780 - 165 - FOOT_FADE - 12 - (56 + 12);
  assert.equal(room, 519);
  const diagram = lessonDiagrams.handoffs;
  const cells = new Map(diagram.cells.map((cell) => [cell.id, cell]));
  const box = (key) => {
    const cell = cells.get(key);
    return cell.kind === "role" ? BOX.head : cell.kind === "tool" ? BOX.tools[cell.member]
      : cell.kind === "reply" ? BOX.reply : BOX[key];
  };
  const frames = diagram.stages.flatMap((stage) => stage.frames);
  for (let index = 0; index < frames.length; index++) {
    const after = lessonDiagramState("handoffs", index);
    const keys = [...after.cascade.flat(), ...after.changed, ...after.then, ...(after.names ?? []),
      ...after.transfers.flatMap(({ from, to }) => [from, to])];
    if (!keys.length) continue;
    const boxes = keys.map(box);
    const span = Math.max(...boxes.map(([, bottom]) => bottom)) - Math.min(...boxes.map(([top]) => top));
    assert.ok(span <= room, `frame ${index + 1}: ${span}px in a room of ${room}`);
  }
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
  assert.match(app, /const results = searchDialog\.querySelector\("#search-results"\);[\s\S]{0,200}watchEdges\(results\);/);
  // Search is drawn once, in idle time, a result for every lesson, and kept: opening it on the whole list puts the
  // list back at its top and builds nothing, a key typed moves results, and one past the list's edge is not laid out
  // (the dialog was drawn anew at every `/`, a 53-70ms frame at 1x, R5UI-8).
  assert.match(app, /\(window\.requestIdleCallback \?\? setTimeout\)\(searchPanel\);/);
  assert.match(app, /function searchPanel\(\) \{\n\s+if \(searchResults\) return searchDialog\.querySelector\("#search-results"\);/);
  assert.match(app, /results\.replaceChildren\(\.\.\.\(matched\.length \? matched\.map\(\(lesson\) => searchResults\.get\(lesson\.id\)\) : \[searchEmpty\]\)\);/);
  const opening = app.slice(app.indexOf("function openSearch("), app.indexOf("searchDialog.showModal();"));
  assert.match(opening, /if \(field\.value\) \{\n\s+field\.value = "";\n\s+search\(""\);\n\s+\} else activeResult\(0, \{ scroll: false \}\);/);
  assert.doesNotMatch(opening, /innerHTML/);
  assert.match(app, /searchDialog\.showModal\(\);\n.*\n\s+results\.scrollTop = 0;/);
  assert.match(read("styles.css"), /\.search-results > a \{[^}]*content-visibility: auto;\n\s+contain-intrinsic-block-size: auto 58px;/);
  // At every width each of the code card's panels takes its own height, so the Run tab leaves no empty band under it,
  // and the code's box finds its marks on its return.
  const styles = read("styles.css");
  assert.match(styles, /\n\.code-panel\[aria-hidden="true"\] \{ display: none; \}/);
  assert.ok(!/\.code-panel \{[^}]*grid-area/.test(styles), "the panels no longer share one cell");
  assert.match(read("code-card.mjs"), /if \(name === "code" && marked !== null\) mark\(marked, "instant"\);/);
});

test("code in a figure's row breaks after its bracket, never inside a name", () => {
  // Programmatic Tools' calls at 390 read "expense(" / "member="eli")", not "member="e" / "li")" (R5-03).
  const markup = lessonDiagramMarkup("program");
  for (const name of ["eli", "bo", "cy"]) assert.ok(markup.includes(`expense(<wbr>member=&quot;${name}&quot;)`), name);
  assert.equal(codeBreaks("messages.extend(run_calls(response))"), "messages.<wbr>extend(<wbr>run_calls(<wbr>response))");
});

test("a picture that keeps moving plays its cycles on the screen, then rests, and its control pauses it", () => {
  // WCAG 2.2.2: Talk to an LLM's round trip and Streaming's pieces stop (R5-05).
  assert.equal(LOOP_CYCLES, 3);
  assert.equal(loopPlay([{ duration: 7600, delay: 0 }, { duration: 7600, delay: 600 }]), 3 * 7600 + 600);
  assert.equal(loopPlay([]), 0);
  const css = read("lead-ins.css");
  // The `animation` shorthand sets the play state back to running, so a hold weaker than the rule that sets it
  // paused nothing: the MCP Client's streams, a picture since cut, kept cycling under Pause (R7-01). The hold
  // outranks every such rule, whatever its selector.
  assert.match(css, /\.lead-figure:is\(\[data-motion="paused"\], \[data-motion="held"\]\) \* \{ animation-play-state: paused !important; \}/);
  const shorthands = [...css.matchAll(/([^{}]+)\{[^{}]*\banimation:\s*(?!none)[^;}]+/g)].map((m) => m[1].trim());
  assert.ok(shorthands.length, "the stylesheet moves its pictures with the shorthand");
  assert.doesNotMatch(css.replace(/animation-play-state: paused !important;/, ""), /animation-play-state/);
  // Three cycles of a moving picture can still last 20s and more: each has a control in its card's corner that
  // pauses it and plays it on (R6-10), and a picture with a control in it is a group, so the control stays in reach.
  for (const id of ["request", "stream"]) {
    const markup = leadIn(id, "before") + leadIn(id, "after");
    const loops = [...markup.matchAll(/<div class="lead-figure[^"]*" role="(\w+)"[^>]*>/g)].filter((m) =>
      /sf-(trip|stream)/.test(markup.slice(m.index, markup.indexOf("</section>", m.index))));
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
    /\.lead-figure\[data-motion="still"\] :is\(\.sf-piece, \.sf-there, \.sf-back\) \{ animation: none; \}/,
    /\.lead-figure\[data-motion="still"\] :is\(\.sf-trip \.sf-there, \.sf-trip \.sf-back\) \{\s+transform:/]) assert.match(css, still);
  // Without motion a piece the picture does not show takes no room, so the frame never scrolls for it.
  assert.match(css, /\.sf-piece:nth-child\(n \+ 4\) \{ display: none; \}/);
  assert.match(read("app.mjs"), /const \[stills, loops\] = \[fitStills\(main\), restLoops\(main\)\];/);
  // A picture scaled before the book's fonts loaded passed its box by a pixel at 820px wide: the scale was worked
  // out from a width the fonts then changed, and from a width rounded to a whole pixel. It fits again once the fonts
  // have loaded, from its width in fractions of a pixel, and the scale is rounded down. A page drawn once they have
  // loaded, as every lesson after the first is, does not wait for them: reading `document.fonts.ready` lays out the
  // whole page.
  const lead = read("lead-ins.mjs");
  assert.match(lead, /if \(first\) afterFonts\(\(\) => \{ if \(root\.isConnected\) fit\(\); \}\);/);
  assert.match(read("text.mjs"),
    /if \(document\.fonts && document\.fonts\.status !== "loaded"\) document\.fonts\.ready\.then\(refit\);/);
  assert.match(lead, /const width = node\.getBoundingClientRect\(\)\.width \+/);
  assert.match(lead, /Math\.floor\(room \/ width \* 1000\) \/ 1000/);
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
  const output = read("structured-output.css");
  assert.match(output, /@media \(max-width: 380px\) \{ \.so-spot > \.sf-part \{ padding-inline: 4px; \} \}/);
  // Structured Output's generated JSON ran 17px out of its box at 360, `{"title":"Travel report","total":125}` being
  // 301px in a box of 284 (R8-03). Its box keeps 12px at its sides on a phone, so the answer stands whole on one line
  // at 390; narrower it breaks only after the comma between its fields, each field a run that never breaks and the
  // token just appended inside the last, and the box keeps room for both lines from the first frame.
  assert.match(output, /@media \(max-width: 400px\) \{ \.so-generated pre \{ padding-inline: 12px; \} \}/);
  const narrow = block(output, "@media (max-width: 387px)", ".so-run");
  assert.match(narrow, /\.so-generated pre \{ min-height: calc\(2 \* 1\.55em \+ 32px\); \}/);
  assert.match(narrow, /\.so-generated-text \{ display: inline; white-space: pre-wrap; \}\n\s+\.so-generated-text \.so-run \{ white-space: pre; \}/);
  assert.match(narrow, /\.so-generated \.so-caret \{ display: inline-block; margin-right: -3px;/);
  const generated = (frame) => decodingView(frame).match(/<span class="so-generated-text">([\s\S]*?)<\/span><span\s+class="so-caret"/)[1];
  const end = generated(DECODING_FRAMES.at(-2));
  assert.equal((end.match(/<span class="so-run">/g) || []).length, 2);
  assert.match(end, /&quot;Travel report&quot;<\/span>,<\/span><wbr><span class="so-run"><span class="syntax-key">&quot;total&quot;<\/span>:/);
  assert.match(end, /<span class="so-fragment"\s+data-output-fragment>\}<\/span><\/span>$/);
  assert.equal(end.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"'), '{"title":"Travel report","total":125}');
  // A check is as tall as the candidate it replaces, so the figure kept its height at the last frame on a phone,
  // which shrank by 33px (936 to 903 at 390).
  assert.match(output, /\.so-candidate\.so-check \{ grid-template-columns: auto minmax\(0, 1fr\); align-items: center; min-height: 96px; \}/);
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

test("a lesson's page opens on its first screen, and each figure is fitted as it is first laid out", () => {
  // The blocks of a lesson's column further down wait to be laid out, at a guessed height below the window, and are
  // laid out one a frame once the page has been painted; a page drawn again where the reader stands is drawn whole.
  const app = read("app.mjs");
  const raw = (...parts) => new RegExp(parts.join(""));
  assert.match(app, raw(String.raw`const BLOCKS = \["#main > \.lesson-body > \.lesson-primary > `,
    String.raw`:not\(\.lesson-resources, \.so-lesson, \.stream-replay\)",`));
  assert.match(app, raw(String.raw`"#main > \.lesson-body > \.lesson-primary > \.lesson-resources > \*", `,
    String.raw`"#main > \.lesson-more", "#main > \.lesson-footer"\]`));
  assert.match(app, /for \(const block of blocks\) block\.dataset\.arriving = "";/);
  assert.match(app, /let frame = requestAnimationFrame\(\(\) => \{ frame = requestAnimationFrame\(next\); \}\);/);
  // A block the browser has already drawn stays as it was drawn, so nothing on the screen is laid out anew.
  assert.match(app, /const seen = \(\{ target, skipped \}\) => \{ if \(!skipped\) drawn\.add\(target\); \};/);
  assert.match(app, /if \(!drawn\.has\(block\)\) block\.removeAttribute\("data-arriving"\);/);
  assert.match(app, raw(String.raw`const arriving = opening && route\.id && route\.id !== previous `,
    String.raw`\? arrive\(main\) : \(\) => \{\};`));
  assert.match(app,
    /render\(false, \{ opening: performance\.getEntriesByType\("navigation"\)\[0\]\?\.type === "navigate" \}\);/);
  assert.match(app, /render\(false\);\n\s+window\.scrollTo\(0, scroll\);/);
  const styles = read("styles.css");
  assert.match(styles, raw(String.raw`\[data-arriving\] \{\n {2}content-visibility: auto;\n {2}`,
    String.raw`contain-intrinsic-block-size: auto 600px;\n {2}overflow-clip-margin: 24px;\n\}`));
  // The sidebar keeps its place before any figure is fitted, so it reads a page no figure has changed; on a switch it
  // keeps it as the page shows, once it is marked for it (switchTo).
  const render = app.slice(app.indexOf("function render("));
  assert.ok(render.indexOf("const place = laidOut(") < render.indexOf("mountFigure(main)"));
  assert.ok(render.indexOf("switchTo(page, topbar, navTop)") < render.indexOf("const place = laidOut("));
  // A figure measures itself as it is first laid out: a lesson diagram, a flow's stage, its foot and guides, Agent
  // Swarm's slots, the code card's box and every faded edge. None reads the page as it is mounted.
  const edges = read("edges.mjs");
  assert.match(edges, raw(String.raw`export function laidOut\(node, measure\) \{\n\s+`,
    String.raw`const first = new ResizeObserver\(\(\) => \{\n\s+first\.disconnect\(\);\n\s+measure\(\);`));
  assert.match(edges, /const content = new MutationObserver\(\(\) => \{ if \(seen\) mark\(\); \}\);/);
  const diagrams = read("lesson-diagrams.mjs");
  assert.match(diagrams, /const sizing = new ResizeObserver\(\(\) => fitScene\(\)\);/);
  assert.doesNotMatch(diagrams, /\n {2}fitScene\(\);\n/);
  assert.match(diagrams, /if \(!bars\.length \|\| fitted < 0\) return;/);
  assert.doesNotMatch(read("timeline.mjs"), /\n {2}draw\(\);\n|\n {2}measure\(\);\n/);
  assert.match(read("flow.mjs"), /\n {2}paint\(\);\n {2}\/\/ The first fit, as the stage is first laid out/);
  // No figure waits on `document.fonts.ready` once the fonts have loaded (afterFonts, text.mjs).
  for (const name of ["lesson-diagrams.mjs", "lead-ins.mjs", "player.mjs"]) {
    assert.doesNotMatch(read(name), /document\.fonts\?\.ready/, name);
    assert.match(read(name), /afterFonts\(/, name);
  }
  // The system's fonts for a character the book's own lack, as Tracing's ↳, are asked for once the book is idle, in
  // the code font, so no switch waits on them (it waited 20ms at 1x CPU).
  assert.match(app, /\(window\.requestIdleCallback \?\? setTimeout\)\(askFallbacks\);/);
  const text = read("text.mjs");
  assert.match(text, /probe\.style\.cssText = "position: absolute; visibility: hidden; font: 13px var\(--mono\)";/);
  assert.match(text, /probe\.textContent = "\\u21b3";/);
});

test("a switch to another page prepares it out of sight, in short tasks, and shows it whole in one frame", () => {
  // The page left stands as it is while the next is drawn, parsed, laid out at the window's top under it, unseen, a few
  // of its blocks a step until it is whole, then has its figure mounted, then the rest it holds, and shows a frame
  // after, so a still fitted to its box as it is first laid out moves nothing as the page shows. Parts run in tasks of
  // about 12ms between frames, each laying out what it changes so the time counts it, and the figure is mounted first
  // in a task of its own. At 4x CPU the longest frame of a switch was 205ms (Agent Swarm), with the page drawn and
  // mounted in one task, then 120ms (home) with a part a frame; at 1x the page showed a median 106ms after the click
  // with a part a frame, and 90ms in short tasks. The sidebar is marked, and a stage it opens opens, in the swap's
  // frame, so nothing in it moves while the page left stands.
  const [app, styles] = [read("app.mjs"), read("styles.css")];
  const raw = (...parts) => new RegExp(parts.join(""));
  assert.match(app, /const switching = kept && focus && route\.id !== previous;/);
  assert.match(app, /function afterFrames\(parts, budget = 12\) \{/);
  assert.match(app, /const deadline = performance\.now\(\) \+ budget;\n\s+for \(let first = true; typeof parts\[0\] === "function"; first = false\) \{\n\s+const done = parts\[0\]\(deadline, first\);\n\s+if \(done === FRAME\) break;\n\s+if \(done !== false\) parts\.shift\(\);\n\s+if \(performance\.now\(\) >= deadline\) break;/);
  assert.match(app, /if \(parts\[0\] === FRAME\) parts\.shift\(\);/);
  const switching = app.slice(app.indexOf("function switchTo("), app.indexOf("function release("));
  const order = ["page = draw();", "holder.innerHTML = page;", "admit = holdBlocks(main);",
    'main.classList.add("is-staged");', "old.after(main);", "main.getBoundingClientRect();",
    "laid = !admit(deadline);", "if (!first) return FRAME;", "mountFigure(main);",
    "() => { mounted = mountRest(main); },", "FRAME,", "preparing = null;", 'app.querySelector(".topbar").outerHTML = topbar;',
    "old.remove();",
    'main.classList.remove("is-staged");', 'main.classList.add("is-arriving");',
    'markSidebar(app.querySelector(".sidebar"));', "keepNavPlace(navTop);",
    'window.scrollTo({ top: 0, behavior: "instant" });', "main.focus({ preventScroll: true });"];
  let at = 0;
  for (const step of order) {
    at = switching.indexOf(step, at);
    assert.ok(at >= 0, step);
    at += step.length;
  }
  // A switch made meanwhile drops the page being prepared, and the page left cannot complete the next lesson.
  assert.match(app, /function release\(\) \{\n\s+preparing\?\.\(\);\n\s+preparing = null;/);
  assert.match(app, /preparing = \(\) => \{ stop\(\); main\?\.remove\(\); \};/);
  assert.match(app, /action === "finish" && route\.id && !preparing/);
  // It stands where it will stand, unseen under the page left, which takes every press; it is staged by opacity,
  // stacking and a clip alone, so its arrival restyles nothing it holds, and the page left is drawn as it was, to the
  // letter (its text was drawn anew while a page lay under it unclipped). A held block waits its turn, about 400
  // elements a frame, and every block is laid out before the page shows, so a jump to its foot finds it whole.
  assert.match(styles, /\.main\.is-staged \{\n {2}position: fixed;\n {2}top: 0;\n {2}left: 0;\n {2}z-index: -1;\n/);
  assert.match(styles, /z-index: -1;\n {2}opacity: 0;\n {2}clip-path: inset\(0 0 100% 0\);\n\}/);
  assert.match(styles, /\[data-held\] \{ content-visibility: hidden; \}/);
  assert.match(app,
    /function holdBlocks\(main, room = 100\) \{\n\s+const held = \[\.\.\.main\.querySelectorAll\(HELD\)\];/);
  // Unseen, Structured Output's and Streaming's figures are held part by part too, and so is the home page, which was
  // laid out whole in one frame (78ms at 4x).
  assert.match(app, raw(String.raw`const HELD = \`\$\{BLOCKS\}, #main > \.lesson-body > \.lesson-primary > `,
    String.raw`:is\(\.so-lesson, \.stream-replay\) > \*, \`\n\s+\+ "#main\.home-main > \.hero > \*, `,
    String.raw`#main\.home-main > \.path-section > \*, #main\.home-main > \.page-footer";`));
  assert.match(app, /if \(used && used \+ size > room\) break;/);
  // Each step is laid out in the task that lets it in, and a task lets in steps until its deadline.
  assert.match(app, /if \(main\.isConnected\) main\.getBoundingClientRect\(\);\n\s+\} while \(held\.length && performance\.now\(\) < deadline\);/);
  // The home map is drawn in a task of its own, and kept for the lessons finished.
  assert.match(switching, /\(\) => \{ if \(!route\.id\) runtimeMap\(\); \},\n\s+\(\) => \{ page = draw\(\); \},/);
  // A page drawn where the sidebar is drawn anew, or drawn again in place, marks the sidebar at once.
  assert.match(app, /if \(kept && !switching\) \{\n\s+markSidebar\(side\);/);
  // The lengths an edge's fade is drawn with are the box's own, so marking a box that scrolls restyles nothing in it.
  for (const name of ["--fade-in", "--fade-out", "--more-above", "--more-below", "--more-left", "--more-right"])
    assert.match(styles, new RegExp(`@property ${name} \\{ syntax: "\\*"; inherits: false; \\}`), name);
});
