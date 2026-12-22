import { markEdges } from "./edges.mjs";
import { glidePage, MOTION } from "./figure-motion.mjs";
import { hangStyle, highlightJSON, highlightPython } from "./highlight.mjs";
import { mark as partMark } from "./marks.mjs";
import { announceStage, holdFoot, mountTimelineGuides, playState, roomFor, timecode, timelineMarkup, timelinePlan,
  timelinePosition, timelineSeek } from "./timeline.mjs";

const escape = (value) => String(value).replace(/[&<>"']/g,
  (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

// What examples/03_tools.py --offline runs, field for field: the tools config/tools.json registers, the one message it
// sends with their definitions, the call the scripted model answers with, and the tool message the registry returns.
// tests/book_basics_examples.test.mjs runs the example and compares.
const numbers = (does) => ({ description: does, parameters: { type: "object", properties: { a: { type: "number" },
  b: { type: "number" } }, required: ["a", "b"], additionalProperties: false } });
const address = (does) => ({ description: does, parameters: { type: "object", properties: { url: { type: "string" } },
  required: ["url"], additionalProperties: false } });
const define = (name, spec) => ({ type: "function", function: { name, ...spec } });
// The definitions Tools holds, in the order the example registers them. The lesson follows add; picking another card
// shows its definition, in the same form.
export const DEFINITIONS = {
  add: define("add", numbers("Add two finite numbers.")),
  multiply: define("multiply", numbers("Multiply two finite numbers.")),
  get_json: define("get_json", address("Read JSON from an HTTP API.")),
  get_text: define("get_text", address("Read text or the body text of a web page; oversized pages are truncated.")),
};
export const CALL = {
  id: "sum",
  type: "function",
  function: { name: "add", arguments: '{"a":2,"b":3}' },
};
export const MESSAGES = [{ role: "user", content: "Use add to calculate 2 + 3." }];

// Matching tool names and call ids share one mark across the panes; on the first stage the mark follows the tool
// whose definition is shown.
const marker = (tool) => (text) => text.replace(new RegExp(`\\b(?:${tool}|sum)\\b`, "g"),
  '<mark class="tw-match">$&</mark>');
const matched = marker("add");
const highlighted = (text, python = false, mark = matched) => (python ? highlightPython : highlightJSON)(text, mark);

// `boxes` puts a line in a box of its part's color: the line's number to the classes it takes.
const code = (text, python = false, focus = [], boxes = () => ({}), mark = matched) => {
  const lines = text.split("\n"), boxed = boxes(lines);
  return `<pre class="${python ? "tw-python" : "tw-json"}"><code>${lines.map((line, index) =>
    `<span class="tw-code-line${focus.includes(index) ? " tw-focus-line" : ""}${boxed[index] ? ` ${boxed[index]}` : ""}"${
      hangStyle(line)}>${highlighted(line, python, mark) || " "}</span>`).join("\n")}</code></pre>`;
};
// A parameter's type on one line, an object of one parameter on one line, and a list of names on one line.
const json = (value, boxes, mark) => code(JSON.stringify(value, null, 2)
  .replace(/("\w+": )\{\n\s+"type": "(\w+)"\n\s+\}/g, '$1{ "type": "$2" }')
  .replace(/\{\n\s+("\w+": \{ "type": "\w+" \})\n\s+\}/g, "{ $1 }")
  .replace(/\[\n\s+((?:"\w+",\n\s+)*"\w+")\n\s+\]/g, (_, names) => `[${names.replace(/,\n\s+/g, ", ")}]`),
  false, [], boxes, mark);
// The three things Tools holds for a tool, each in a color of its own, on a tool's card and in its definition: a
// box on the card and the same box around the lines of the definition that say it.
const PARTS = [["name", "is-name"], ["description", "is-does"], ["parameters", "is-takes"]];
const definitionBoxes = (lines) => Object.fromEntries(PARTS.flatMap(([key, tone]) => {
  const first = lines.findIndex((line) => line.trimStart().startsWith(`"${key}":`));
  const indent = lines[first].match(/^ */)[0];
  // A value that opens a brace runs to the line that closes it at the same depth.
  const last = /\{$/.test(lines[first]) ? lines.findIndex((line, at) => at > first && line.startsWith(`${indent}}`)) : first;
  return lines.slice(first, last + 1).map((_, at) => [first + at,
    `tw-part ${tone}${at === 0 ? " is-first" : ""}${first + at === last ? " is-last" : ""}`]);
}));
const pane = (title, content, actor = "runtime") =>
  `<section class="tw-pane" data-scroll-name="${escape(title)}"><h4><span class="tw-dot tw-dot-${actor}"
    aria-hidden="true"></span>${escape(title)}</h4>${content}</section>`;
const arrow = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 8h10m-4-4 4 4-4 4"/></svg>';
const PYTHON = `<svg class="tw-py" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M14.25.18l.9.2.73.26.59.3.45.32.34.34.25.34.16.33.1.3.04.26.02.2-.01.13V8.5l-.05.63-.13.55-.21.46-.26.38-.3.31-.33.25-.35.19-.35.14-.33.1-.3.07-.26.04-.21.02H8.77l-.69.05-.59.14-.5.22-.41.27-.33.32-.27.35-.2.36-.15.37-.1.35-.07.32-.04.27-.02.21v3.06H3.17l-.21-.03-.28-.07-.32-.12-.35-.18-.36-.26-.36-.36-.35-.46-.32-.59-.28-.73-.21-.88-.14-1.05-.05-1.23.06-1.22.16-1.04.24-.87.32-.71.36-.57.4-.44.42-.33.42-.24.4-.16.36-.1.32-.05.24-.01h.16l.06.01h8.16v-.83H6.18l-.01-2.75-.02-.37.05-.34.11-.31.17-.28.25-.26.31-.23.38-.2.44-.18.51-.15.58-.12.64-.1.71-.06.77-.04.84-.02 1.27.05zm-6.3 1.98l-.23.33-.08.41.08.41.23.34.33.22.41.09.41-.09.33-.22.23-.34.08-.41-.08-.41-.23-.33-.33-.22-.41-.09-.41.09zm13.09 3.95l.28.06.32.12.35.18.36.27.36.35.35.47.32.59.28.73.21.88.14 1.04.05 1.23-.06 1.23-.16 1.04-.24.86-.32.71-.36.57-.4.45-.42.33-.42.24-.4.16-.36.09-.32.05-.24.02-.16-.01h-8.22v.82h5.84l.01 2.76.02.36-.05.34-.11.31-.17.29-.25.25-.31.24-.38.2-.44.17-.51.15-.58.13-.64.09-.71.07-.77.04-.84.01-1.27-.04-1.07-.14-.9-.2-.73-.25-.59-.3-.45-.33-.34-.34-.25-.34-.16-.33-.1-.3-.04-.25-.02-.2.01-.13v-5.34l.05-.64.13-.54.21-.46.26-.38.3-.32.33-.24.35-.2.35-.14.33-.1.3-.06.26-.04.21-.02.13-.01h5.84l.69-.05.59-.14.5-.21.41-.28.33-.32.27-.35.2-.36.15-.36.1-.35.07-.32.04-.28.02-.21V6.07h2.09l.14.01zm-6.47 14.25l-.23.33-.08.41.08.41.23.33.33.23.41.08.41-.08.33-.23.23-.33.08-.41-.08-.41-.23-.33-.33-.23-.41-.08-.41.08z"/></svg>`;
// The functions a program has, and what Tools holds for each: its name, what it is for, and its parameters. The
// lesson follows the first; the others are there because Tools holds more than one. A tool's name need not be its
// function's: get_json runs read_json. The fourth, get_text, is the "…".
const TOOLS = [
  ["add", "add", "a: number, b: number"],
  ["multiply", "multiply", "a: number, b: number"],
  ["get_json", "read_json", "url: string"],
].map(([name, fn, takes]) => [name, DEFINITIONS[name].function.description, takes, fn]);
const up = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M8 13V3m-4 4 4-4 4 4"/></svg>';
// More tools than are drawn: three dots, drawn as the book's icons are, not a character of the font.
const more = '<span class="tw-more" role="img" aria-label="and more"><svg width="16" height="16" viewBox="0 0 16 16" '
  + 'fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/>'
  + '<circle cx="13" cy="8" r="1.4"/></svg></span>';
// The first stage's left pane: Tools above, a card for each tool; the actual functions below, each under the card
// it is registered as. The cards arrive one after another. A card or a function is a button: it shows that tool's
// definition on the right.
const registered = (tool) => {
  const mark = marker(tool);
  const pick = (name) => `type="button" data-tw-tool="${name}" aria-pressed="${name === tool}"`;
  return `<section class="tw-pane is-registry"><div class="tw-blocks">
  <div class="tw-block is-tools"><h5>${partMark("tools", 14)}Tools<span class="tw-pick-hint">Pick one to see its definition</span></h5><div class="tw-cards">${
    TOOLS.map(([name, does, takes], i) => `<button class="tw-card${name === tool ? " is-picked" : ""}" ${pick(name)} style="--i:${i}"><code class="tw-card-name tw-part is-name">${mark(name)}</code>
      <span class="tw-part is-does">${escape(does)}</span><code class="tw-card-takes tw-part is-takes">${takes.split(", ").map((one) => `<span>${escape(one)}</span>`).join("")}</code></button>`).join("")}${more}</div></div>
  <div class="tw-ups">${TOOLS.map(() => `<span>${up}</span>`).join("")}<span></span></div>
  <div class="tw-block"><h5>The actual functions</h5><div class="tw-cards">${
    TOOLS.map(([name, , , fn]) => `<button class="tw-fn${name === tool ? " is-picked" : ""}" ${pick(name)}>${PYTHON}<code>${mark(fn)}</code></button>`).join("")}${more}</div></div>
</div></section>`;
};
const stages = [
  {
    // The two panes show it: the functions and what Tools holds for them, and the definition of one; the line over
    // them says what they show, as every stage's does. Every definition is laid unseen under the one shown, so
    // picking another moves nothing. On a phone the held foot says the same sentence (toolsWalkthroughMarkup). The
    // note says why a card and the function under it may differ in name, where the two are drawn.
    name: "Define the tool", title: "Tools holds a **definition** for each function it can run.",
    note: "The model sees **definitions**, not code, so a tool’s name need not be its function’s: "
      + "**get_json** runs **read_json**.",
    panes: (result, tool) => registered(tool) + pane("Tool definition", `<div class="tw-definitions">${
      [tool, ...Object.keys(DEFINITIONS).filter((name) => name !== tool)].map((name, index) =>
        `<div${index ? ' class="is-unseen" aria-hidden="true"' : ""}>${json(DEFINITIONS[name], definitionBoxes, marker(name))}</div>`)
        .join("")}</div>`, "model"),
  },
  {
    name: "Send the request", title: "The request carries **messages** and the available **tools**.", note: "",
    panes: () => pane("messages", json(MESSAGES), "you") + pane("tools", json(Object.values(DEFINITIONS)), "model"),
  },
  {
    // What a stage ends on, where the scene is taller than the room a phone's held foot leaves: the lines that turn
    // the name into a call, and the tool message the return value becomes, each with the note under it (`effect`,
    // followStage). The stage's title stands in the held foot there, so it is always in view.
    name: "Receive a call", title: "The model **names a tool**. **Tools** turns it into a **function call**.",
    effect: ".tw-focus-line, .tw-binding, .tw-waiting, .tw-note",
    note: "The call’s **arguments** arrive as a JSON string, which Tools parses. **Nothing has added the numbers yet**: "
      + "the next stage runs add with a=2 and b=3.",
    // The lines ToolRegistry._run runs for a call, as the code card under the figure marks them.
    panes: () => pane("Model response · assistant", json({ role: "assistant", content: null, tool_calls: [CALL] }), "model") +
      pane("Tools · resolve and call", code([
        'name = call["function"]["name"]',
        "arguments = json.loads(",
        '    call["function"]["arguments"])',
        "",
        "tool = self._tools[name]",
        "result = tool.function(**arguments)",
      ].join("\n"), true, [4]) + '<div class="tw-binding"><code>"add"</code>' + arrow +
        '<code>add(a=2, b=3)</code></div><p class="tw-waiting">Function calls run: <strong>0</strong></p>'),
  },
  {
    name: "Return the result", title: "The **return value** becomes a **tool message**.",
    effect: ".tw-pane:last-child, .tw-note",
    note: "**tool_call_id** is **sum**, the id of the call it answers. The next request can carry this result back to the model.",
    // What the function returned, as the tool message's content holds it.
    panes: (result) => pane("add(a=2, b=3) · return value", '<div class="tw-file"><pre class="tw-json"><code><span class="tw-code-line">' +
      escape(result.content) + "</span></code></pre>" +
      `</div><p class="tw-read">add(a=2, b=3) returned ${escape(result.content)}.</p><p class="tw-waiting">Function calls run: <strong>1</strong></p>`, "tool") +
      pane("Tool result message", json(result), "tool"),
  },
];

/** The walkthrough's stages by name, as it announces them to the code card under it. */
export const TOOLS_STAGES = stages.map((stage) => stage.name);

// A scripted local fixture, like the course films: add's handler, and the registry's tool message, whose content is
// the return value as JSON. No model or network I/O.
function executeCall() {
  const handlers = { add: ({ a, b }) => a + b };
  const args = JSON.parse(CALL.function.arguments);
  return { role: "tool", tool_call_id: CALL.id, content: JSON.stringify(handlers[CALL.function.name](args)) };
}

let savedStage = 0, savedTool = "add";

// One authored state. Only the final state runs the local fixture; no model or network I/O. `tool` is the card
// picked on the first stage; the later stages follow add.
export function toolsStep(index, tool = "add") {
  const current = stages[index];
  const result = index === 3 ? executeCall() : null;
  const shown = TOOLS.some(([name]) => name === tool) ? tool : "add"; // `steps.map(toolsStep)` passes an index here
  return { name: current.name, title: current.title, note: current.note, effect: current.effect, result,
    said: current.title, panes: current.panes(result, shown) };
}

// The four stages follow one another, so they play on the shared timeline, one frame each: Play runs them to the
// end, and each is a numbered mark on the track.
const STAGE_MS = 4500;
export const toolsTimeline = () => timelinePlan(stages.map(({ name }) => ({ name, frames: 1 })), { frameMs: STAGE_MS });

// On a phone the panes stand one over the other and the walkthrough is taller than the screen, so a stage's title
// stands in the foot it holds, over the transport, as a lesson diagram's sentence does, and so is always in view; the
// scene leaves it out (tools-walkthrough.css). Every stage's sentence is laid unseen in one cell, so the foot keeps
// one height. Above a phone the foot holds the transport alone, and the title heads the scene.
export function toolsWalkthroughMarkup() {
  const said = stages.map((_, index) => toolsStep(index).said);
  return `<section class="walkthrough tools-walkthrough" aria-label="From a tool definition to a tool result" tabindex="-1">
    <header class="tw-head"><h2>From a Tool Definition to a Tool Result</h2><span>Scripted walkthrough</span></header>
    <div class="tw-scene" aria-live="polite"></div>
    <div class="figure-foot"><div class="flow-foot is-ruled tw-said"><div class="flow-step-said"><div class="flow-said-now"><p
      aria-live="polite">${emphasis(said[savedStage])}</p>${said.map((text) => `<p aria-hidden="true">${emphasis(text)}</p>`)
      .join("")}</div></div></div>
    ${timelineMarkup(toolsTimeline(), savedStage)}</div>
  </section>`;
}

export function mountToolsWalkthrough(root) {
  const el = root.querySelector(".tools-walkthrough");
  if (!el) return;
  let stage = savedStage, tool = savedTool, timer = 0, playing = false;
  // When the stage shown was shown: Play's first move waits only for what is left of a stage's time since then, and
  // the stage the page opens on has stood since it loaded, so Play moves at once.
  let shownAt = -Infinity;
  const plan = toolsTimeline();
  const playButton = el.querySelector('[data-tw="play"]');
  const input = el.querySelector('input[type="range"]');

  const scene = el.querySelector(".tw-scene");
  const said = el.querySelector(".tw-said .flow-said-now > p[aria-live]");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  // A pane that holds more than it shows, as the four definitions a request sends, scrolls and fades the edge it holds
  // more past (edges.mjs), so its last line in view is never cut through its letters.
  const panes = () => {
    for (const pane of scene.querySelectorAll(".tw-pane")) {
      pane.dataset.fade = "y";
      markEdges(pane);
    }
  };
  scene.addEventListener("scroll", (event) => { if (event.target.matches?.(".tw-pane")) markEdges(event.target); },
    { capture: true, passive: true });
  const sizes = new ResizeObserver(panes);
  sizes.observe(scene);
  let drawn = "";

  // A stage that changes cross-fades: the old one, laid over the new where it stood, fades out over the book's `fade`
  // and the new one shows through it. The scene keeps one height from stage to stage, so nothing moves.
  function draw(current, picked) {
    const ghost = !reduced.matches && scene.childElementCount ? scene.cloneNode(true) : null;
    if (ghost) {
      const at = scene.getBoundingClientRect(), box = el.getBoundingClientRect();
      ghost.removeAttribute("aria-live");
      ghost.setAttribute("aria-hidden", "true");
      ghost.inert = true;
      ghost.classList.add("tw-ghost");
      Object.assign(ghost.style, { left: `${at.left - box.left - el.clientLeft}px`, top: `${at.top - box.top - el.clientTop}px`,
        width: `${at.width}px`, height: `${at.height}px` });
      for (const [index, pane] of [...scene.querySelectorAll(".tw-pane")].entries())
        ghost.querySelectorAll(".tw-pane")[index].dataset.scroll = pane.scrollTop;
    }
    // The held foot's sentence, where it shows (on a phone), cross-fades with the scene: the old words laid over the
    // new where they stood.
    const words = emphasis(current.said);
    if (said.innerHTML !== words) {
      if (ghost && said.offsetParent) {
        const old = said.cloneNode(true);
        old.removeAttribute("aria-live");
        old.setAttribute("aria-hidden", "true");
        old.className = "tw-said-ghost";
        said.after(old);
        old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOTION.fade, easing: MOTION.fadeEase })
          .finished.finally(() => old.remove());
      }
      said.innerHTML = words;
    }
    // A pick redraws the first stage in place: the cards do not arrive again.
    scene.classList.toggle("is-picked", picked);
    scene.innerHTML = `${current.title
      ? `<div class="tw-scene-heading"><h3>${emphasis(current.title)}</h3></div>` : ""}
      <div class="tw-panes">${current.panes}</div>${current.note ? `<p class="tw-note">${emphasis(current.note)}</p>` : ""}`;
    // A stage with no line over or under its panes gives that room to the panes, so the controls stay where they
    // are and no empty band stands around the panes.
    scene.classList.toggle("has-no-note", !current.note);
    scene.classList.toggle("has-no-title", !current.title);
    panes();
    if (!ghost) return;
    scene.after(ghost);
    for (const pane of ghost.querySelectorAll(".tw-pane")) pane.scrollTop = Number(pane.dataset.scroll);
    // The ghost is opaque, so as it fades the new stage shows through it in the same measure.
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOTION.fade, easing: MOTION.fadeEase })
      .finished.finally(() => ghost.remove());
  }

  function paint(picked = false) {
    savedStage = stage; savedTool = tool;
    const current = toolsStep(stage, tool);
    // The scene is drawn again only when its stage or the tool picked changes, so Play and Pause move nothing.
    if (drawn !== `${stage} ${tool}`) draw(current, picked);
    drawn = `${stage} ${tool}`;
    el.querySelectorAll("[data-tw-stage]").forEach((button, index) => {
      button.setAttribute("aria-current", index === stage ? "step" : "false");
    });
    el.querySelectorAll("[data-time-mark], [data-time-guide]").forEach((mark) =>
      mark.classList.toggle("is-current", Number(mark.dataset.timeMark ?? mark.dataset.timeGuide) === stage));
    input.value = timelinePosition(plan, stage);
    input.style.setProperty("--fill", `${input.value / input.max * 100}%`);
    input.setAttribute("aria-valuetext", `${current.name} ${stage + 1} of ${stages.length}`);
    timecode(el, stage, plan.end);
    el.querySelector('[data-tw="frame-back"]').disabled = stage === 0;
    el.querySelector('[data-tw="frame-next"]').disabled = stage === plan.end;
    playState(playButton, playing ? "pause" : stage === plan.end ? "replay" : "play");
    el.dataset.playing = String(Boolean(playing));
    announceStage(el, current.name);
  }

  // A walkthrough taller than the screen, as it is on a phone, keeps the stage it shows in the room its held foot
  // leaves (roomFor): what the scene holds where it fits, else what the stage ends on (`effect`), else the scene's
  // top. On a phone the scene keeps its tallest stage's height, and the slack under a shorter one is not followed
  // (tools-walkthrough.css). The page glides there as a lesson diagram's does (R7-03).
  let stopGlide = () => {};
  function followStage() {
    stopGlide();
    const effect = toolsStep(stage, tool).effect;
    const ends = effect ? [...scene.querySelectorAll(effect)].map((node) => node.getBoundingClientRect()) : [];
    const shown = [...scene.children].filter((node) => node.getClientRects().length);
    const to = roomFor(el, shown.map((node) => node.getBoundingClientRect()), ends);
    stopGlide = to === null ? () => {} : glidePage(to, { on: scene, instant: reduced.matches }).stop;
  }
  function pause() { clearTimeout(timer); playing = false; }
  function go(to, { follow = true } = {}) {
    stage = to;
    shownAt = performance.now();
    if (to !== 0) scene.classList.remove("is-arriving");
    paint();
    if (follow) followStage();
  }
  function tick() {
    if (!el.isConnected) return pause();
    if (stage === plan.end) { pause(); paint(); return; }
    go(stage + 1);
    if (stage === plan.end) { pause(); paint(); return; }
    timer = setTimeout(tick, STAGE_MS);
  }
  function play() {
    if (playing) { pause(); paint(); return; }
    // Played again from its start, the cards arrive one after another (tools-walkthrough.css); a visit draws them at
    // rest.
    if (stage === plan.end) {
      scene.classList.add("is-arriving");
      go(0);
    }
    playing = true;
    paint();
    timer = setTimeout(tick, Math.max(0, STAGE_MS - (performance.now() - shownAt)));
  }
  el.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || !el.contains(button)) return;
    if (button.dataset.tw === "play") return play();
    pause();
    if (button.dataset.twTool) {
      // The redraw replaces the buttons, so the focus moves to the new one of the same kind for the tool just picked.
      const focused = document.activeElement === button;
      const kind = button.classList.contains("tw-fn") ? ".tw-fn" : ".tw-card";
      tool = button.dataset.twTool; paint(true);
      if (focused) el.querySelector(`${kind}[data-tw-tool="${tool}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (button.hasAttribute("data-tw-stage")) go(Number(button.dataset.twStage));
    else if (button.dataset.tw === "frame-next") go(Math.min(plan.end, stage + 1));
    else if (button.dataset.tw === "frame-back") go(Math.max(0, stage - 1));
  });
  // A drag passes the stages: the page follows once, to the stage it is let go at.
  input.addEventListener("input", () => { pause(); go(timelineSeek(plan, Number(input.value)), { follow: false }); });
  input.addEventListener("change", followStage);
  // The arrows step from stage to stage, on the slider as anywhere else in the walkthrough; the slider also takes Up
  // and Down, and Home and End go to the first stage and the last.
  el.addEventListener("keydown", (event) => {
    const keys = event.target === input ? ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
    if (!keys.includes(event.key)) return;
    event.preventDefault(); pause();
    go(Math.max(0, Math.min(plan.end, stage + (["ArrowRight", "ArrowUp"].includes(event.key) ? 1 : -1))));
  });
  const releaseGuides = mountTimelineGuides(el);
  const releaseFoot = holdFoot(el);
  paint();
  return () => { pause(); stopGlide(); releaseGuides(); releaseFoot(); sizes.disconnect(); };
}
import { emphasis } from "./text.mjs";
