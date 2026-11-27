import { highlightJSON, highlightPython } from "./highlight.mjs";
import { mark as partMark } from "./marks.mjs";

const escape = (value) => String(value).replace(/[&<>"']/g,
  (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

const FILE_TEXT = "Team sync: Thursday at 10:00.";
const definition = {
  type: "function",
  function: {
    name: "read_file",
    description: "Read the text of a local file.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
};
// The definitions of the three tools on the first stage's cards. The lesson follows read_file; picking another card
// shows its definition, in the same form.
const DEFINITIONS = {
  read_file: definition,
  add: { type: "function", function: { name: "add", description: "Add two numbers.", parameters: {
    type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] } } },
  web_search: { type: "function", function: { name: "web_search", description: "Search the web.", parameters: {
    type: "object", properties: { query: { type: "string" } }, required: ["query"] } } },
};
const call = {
  id: "call_1",
  type: "function",
  function: { name: "read_file", arguments: '{"path":"notes.txt"}' },
};
const messages = [
  { role: "system", content: "Help the user inspect their notes." },
  { role: "user", content: "What does notes.txt say?" },
];

// Matching tool names, paths and call ids share one mark across the panes; on the first stage the mark follows the
// tool whose definition is shown.
const marker = (tool) => (text) => text.replace(new RegExp(`\\b(?:${tool}|notes\\.txt|call_1)\\b`, "g"),
  '<mark class="tw-match">$&</mark>');
const matched = marker("read_file");
const highlighted = (text, python = false, mark = matched) => (python ? highlightPython : highlightJSON)(text, mark);

// `boxes` puts a line in a box of its part's colour: the line's number to the classes it takes.
const code = (text, python = false, focus = [], boxes = () => ({}), mark = matched) => {
  const lines = text.split("\n"), boxed = boxes(lines);
  return `<pre class="${python ? "tw-python" : "tw-json"}"><code>${lines.map((line, index) =>
    `<span class="tw-code-line${focus.includes(index) ? " tw-focus-line" : ""}${boxed[index] ? ` ${boxed[index]}` : ""}">${
      highlighted(line, python, mark) || " "}</span>`).join("\n")}</code></pre>`;
};
// A parameter's type on one line, an object of one parameter on one line, and a list of names on one line.
const json = (value, boxes, mark) => code(JSON.stringify(value, null, 2)
  .replace(/("\w+": )\{\n\s+"type": "(\w+)"\n\s+\}/g, '$1{ "type": "$2" }')
  .replace(/\{\n\s+("\w+": \{ "type": "\w+" \})\n\s+\}/g, "{ $1 }")
  .replace(/\[\n\s+((?:"\w+",\n\s+)*"\w+")\n\s+\]/g, (_, names) => `[${names.replace(/,\n\s+/g, ", ")}]`),
  false, [], boxes, mark);
// The three things Tools holds for a tool, each in a colour of its own, on a tool's card and in its definition: a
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
  `<section class="tw-pane"><h4><span class="tw-dot tw-dot-${actor}" aria-hidden="true"></span>${title}</h4>${content}</section>`;
const arrow = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 8h10m-4-4 4 4-4 4"/></svg>';
const PYTHON = `<svg class="tw-py" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M14.25.18l.9.2.73.26.59.3.45.32.34.34.25.34.16.33.1.3.04.26.02.2-.01.13V8.5l-.05.63-.13.55-.21.46-.26.38-.3.31-.33.25-.35.19-.35.14-.33.1-.3.07-.26.04-.21.02H8.77l-.69.05-.59.14-.5.22-.41.27-.33.32-.27.35-.2.36-.15.37-.1.35-.07.32-.04.27-.02.21v3.06H3.17l-.21-.03-.28-.07-.32-.12-.35-.18-.36-.26-.36-.36-.35-.46-.32-.59-.28-.73-.21-.88-.14-1.05-.05-1.23.06-1.22.16-1.04.24-.87.32-.71.36-.57.4-.44.42-.33.42-.24.4-.16.36-.1.32-.05.24-.01h.16l.06.01h8.16v-.83H6.18l-.01-2.75-.02-.37.05-.34.11-.31.17-.28.25-.26.31-.23.38-.2.44-.18.51-.15.58-.12.64-.1.71-.06.77-.04.84-.02 1.27.05zm-6.3 1.98l-.23.33-.08.41.08.41.23.34.33.22.41.09.41-.09.33-.22.23-.34.08-.41-.08-.41-.23-.33-.33-.22-.41-.09-.41.09zm13.09 3.95l.28.06.32.12.35.18.36.27.36.35.35.47.32.59.28.73.21.88.14 1.04.05 1.23-.06 1.23-.16 1.04-.24.86-.32.71-.36.57-.4.45-.42.33-.42.24-.4.16-.36.09-.32.05-.24.02-.16-.01h-8.22v.82h5.84l.01 2.76.02.36-.05.34-.11.31-.17.29-.25.25-.31.24-.38.2-.44.17-.51.15-.58.13-.64.09-.71.07-.77.04-.84.01-1.27-.04-1.07-.14-.9-.2-.73-.25-.59-.3-.45-.33-.34-.34-.25-.34-.16-.33-.1-.3-.04-.25-.02-.2.01-.13v-5.34l.05-.64.13-.54.21-.46.26-.38.3-.32.33-.24.35-.2.35-.14.33-.1.3-.06.26-.04.21-.02.13-.01h5.84l.69-.05.59-.14.5-.21.41-.28.33-.32.27-.35.2-.36.15-.36.1-.35.07-.32.04-.28.02-.21V6.07h2.09l.14.01zm-6.47 14.25l-.23.33-.08.41.08.41.23.33.33.23.41.08.41-.08.33-.23.23-.33.08-.41-.08-.41-.23-.33-.33-.23-.41-.08-.41.08z"/></svg>`;
// The functions a program has, and what Tools holds for each: its name, what it is for, and its parameters. The
// lesson follows the first; the others are there because Tools holds more than one.
const TOOLS = [
  ["read_file", "Read the text of a local file.", "path: string"],
  ["add", "Add two numbers.", "a: number, b: number"],
  ["web_search", "Search the web.", "query: string"],
];
const up = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M8 13V3m-4 4 4-4 4 4"/></svg>';
const more = '<span class="tw-more" aria-label="and more">…</span>';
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
    TOOLS.map(([name]) => `<button class="tw-fn${name === tool ? " is-picked" : ""}" ${pick(name)}>${PYTHON}<code>${mark(name)}</code></button>`).join("")}${more}</div></div>
</div></section>`;
};
const stages = [
  {
    // The two panes say it: the functions and what Tools holds for them, and the definition of one. No line over
    // or under them. Every definition is laid unseen under the one shown, so picking another moves nothing.
    name: "Define the tool", title: "", note: "",
    panes: (result, tool) => registered(tool) + pane("Tool definition", `<div class="tw-definitions">${
      [tool, ...Object.keys(DEFINITIONS).filter((name) => name !== tool)].map((name, index) =>
        `<div${index ? ' class="is-unseen" aria-hidden="true"' : ""}>${json(DEFINITIONS[name], definitionBoxes, marker(name))}</div>`)
        .join("")}</div>`, "model"),
  },
  {
    name: "Send the request", title: "The request carries **messages** and the available **tools**.",
    note: "**tools** is a request field alongside **messages**. The model receives the tool description, not the Python code.",
    panes: () => pane("messages", json(messages), "you") + pane("tools", json([definition]), "model"),
  },
  {
    name: "Receive a call", title: "The model **names a tool**. The program turns it into a **function call**.",
    note: "**Nothing has read the file yet.** The next stage runs the registered Python handler with notes.txt.",
    // The lines ToolRegistry._run runs for a call, as the code card under the figure marks them.
    panes: () => pane("Model response · assistant", json({ role: "assistant", tool_calls: [call] }), "model") +
      pane("Tools · resolve and call", code([
        'name = call["function"]["name"]',
        "arguments = json.loads(",
        '    call["function"]["arguments"])',
        "",
        "tool = self._tools[name]",
        "result = tool.function(**arguments)",
      ].join("\n"), true, [4, 5]) + '<div class="tw-binding"><code>"read_file"</code>' + arrow +
        '<code>read_file(path="notes.txt")</code></div><p class="tw-waiting">Function calls run: <strong>0</strong></p>'),
  },
  {
    name: "Return the result", title: "The **file content** becomes a **tool message**.",
    note: "**tool_call_id** matches **call_1** in the model response. The next request can carry this result back to the model.",
    // The file is text, not code, so it keeps the text colour.
    panes: (result) => pane("notes.txt · file content", '<div class="tw-file"><pre class="tw-json"><code><span class="tw-code-line">' +
      escape(FILE_TEXT) + "</span></code></pre>" +
      '</div><p class="tw-read">read_file(path="notes.txt") returned this text.</p><p class="tw-waiting">Function calls run: <strong>1</strong></p>', "tool") +
      pane("Tool result message", json(result), "tool"),
  },
];

/** The walkthrough's stages by name, as it announces them to the code card under it. */
export const TOOLS_STAGES = stages.map((stage) => stage.name);

// A scripted local fixture, like the course films. No model or filesystem I/O.
function executeCall() {
  const handlers = { read_file: ({ path }) => {
    if (path !== "notes.txt") throw new Error("This walkthrough contains notes.txt only.");
    return FILE_TEXT;
  } };
  const args = JSON.parse(call.function.arguments);
  return { role: "tool", tool_call_id: call.id, content: handlers[call.function.name](args) };
}

let savedStage = 0, savedTool = "read_file";

// One authored state. Only the final state runs the local fixture; no model or filesystem I/O. `tool` is the card
// picked on the first stage; the later stages follow read_file.
export function toolsStep(index, tool = "read_file") {
  const current = stages[index];
  const result = index === 3 ? executeCall() : null;
  const shown = Object.hasOwn(DEFINITIONS, tool) ? tool : "read_file"; // `steps.map(toolsStep)` passes an index here
  return { name: current.name, title: current.title, note: current.note, result, panes: current.panes(result, shown) };
}

export function toolsWalkthroughMarkup() {
  return `<section class="walkthrough tools-walkthrough" aria-label="From a tool definition to a file read" tabindex="-1">
    <header class="tw-head"><h2>From a Tool Definition to a File Read</h2><span>Scripted walkthrough</span></header>
    <nav class="tw-stages" aria-label="Tool call stages">${stages.map((stage, index) =>
      `<button type="button" data-tw-stage="${index}" aria-current="${index === savedStage ? "step" : "false"}"><span>${String(index + 1).padStart(2, "0")}</span>${stage.name}</button>`).join("")}</nav>
    <div class="tw-scene" aria-live="polite"></div>
    <footer class="tw-controls"><div class="flow-transport">
      <button type="button" class="button secondary" data-tw="back" aria-label="Previous stage" title="Previous stage">${
        stepIcon(false)}</button>
      <button type="button" class="button primary" data-tw="play">Play</button>
      <button type="button" class="button secondary" data-tw="next" aria-label="Next stage" title="Next stage">${
        stepIcon(true)}</button>
      <output class="flow-timecode" data-tw-counter aria-hidden="true">${counter(savedStage)}</output></div></footer>
  </section>`;
}
// The stage the walkthrough stands on and the last, as a figure's transport counts them.
const counter = (stage) => `${stage + 1}<span> / ${stages.length}</span>`;
const stepIcon = (next) => `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="${next ? "M12 3v10M4 4l4 4-4 4" : "M4 3v10M12 4 8 8l4 4"}"/></svg>`;

export function mountToolsWalkthrough(root) {
  const el = root.querySelector(".tools-walkthrough");
  if (!el) return;
  let stage = savedStage, tool = savedTool, timer = 0, playing = false;
  const nextButton = el.querySelector('[data-tw="next"]');
  const playButton = el.querySelector('[data-tw="play"]');

  function paint(picked = false) {
    savedStage = stage; savedTool = tool;
    const current = toolsStep(stage, tool);
    // A pick redraws the first stage in place: the cards do not arrive again.
    el.querySelector(".tw-scene").classList.toggle("is-picked", picked);
    el.querySelector(".tw-scene").innerHTML = `${current.title
      ? `<div class="tw-scene-heading"><h3>${emphasis(current.title)}</h3></div>` : ""}
      <div class="tw-panes">${current.panes}</div>${current.note ? `<p class="tw-note">${emphasis(current.note)}</p>` : ""}`;
    // A stage with no line over or under its panes gives that room to the panes, so the controls stay where they
    // are and no empty band stands around the panes.
    el.querySelector(".tw-scene").classList.toggle("has-no-note", !current.note);
    el.querySelector(".tw-scene").classList.toggle("has-no-title", !current.title);
    el.querySelectorAll("[data-tw-stage]").forEach((button, index) => {
      button.setAttribute("aria-current", index === stage ? "step" : "false");
    });
    el.querySelector('[data-tw="back"]').disabled = stage === 0;
    // On the third stage the next one runs the function; on the last, the next one starts again.
    const label = stage === 2 ? "Run read_file" : stage === 3 ? "Start again" : "Next stage";
    nextButton.setAttribute("aria-label", label); nextButton.title = label;
    el.querySelector("[data-tw-counter]").innerHTML = counter(stage);
    playButton.textContent = playing ? "Pause" : stage === 3 ? "Replay" : "Play";
    el.dataset.playing = String(Boolean(playing));
    // The code card under the walkthrough marks the lines this stage runs.
    announceStage(el, stages[stage].name);
  }

  function pause() { clearTimeout(timer); playing = false; }
  function go(to) {
    stage = to;
    paint();
  }
  function tick() {
    if (!el.isConnected) return pause();
    if (stage === 3) { pause(); paint(); return; }
    go(stage + 1);
    if (stage === 3) { pause(); paint(); return; }
    timer = setTimeout(tick, 4500);
  }
  function play() {
    if (playing) { pause(); paint(); return; }
    if (stage === 3) go(0);
    playing = true;
    paint();
    timer = setTimeout(tick, 4500);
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
    else if (button.dataset.tw === "next") go((stage + 1) % stages.length);
    else if (button.dataset.tw === "back") go(Math.max(0, stage - 1));
  });
  el.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault(); pause();
    go(Math.max(0, Math.min(stages.length - 1, stage + (event.key === "ArrowRight" ? 1 : -1))));
  });
  paint();
  return pause;
}
import { emphasis } from "./text.mjs";
import { announceStage } from "./timeline.mjs";
