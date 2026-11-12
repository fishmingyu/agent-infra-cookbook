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
const call = {
  id: "call_1",
  type: "function",
  function: { name: "read_file", arguments: '{"path":"notes.txt"}' },
};
const messages = [
  { role: "system", content: "Help the user inspect their notes." },
  { role: "user", content: "What does notes.txt say?" },
];
const handler = [
  "from pathlib import Path",
  "",
  "def read_file(path):",
  '    return Path(path).read_text(',
  '        encoding="utf-8")',
  "",
  'tools = ToolRegistry([Tool("read_file",',
  '    "Read the text of a local file.",',
  '    schema, read_file)])',
];

function highlighted(text, python = false) {
  const token = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#[^\n]*|\b[A-Za-z_]\w*\b/g;
  const keywords = new Set(["from", "import", "def", "return", "True", "False", "None"]);
  let result = "", at = 0;
  for (const match of text.matchAll(token)) {
    result += escape(text.slice(at, match.index));
    const value = match[0];
    const property = !python && value.startsWith('"') && text.slice(match.index + value.length).trimStart().startsWith(":");
    const kind = property ? "property" : /^["']/.test(value) ? "string"
      : value.startsWith("#") ? "comment" : python && keywords.has(value) ? "keyword" : "";
    let content = escape(value);
    if (!property && kind !== "comment") content = content.replace(/\b(?:read_file|notes\.txt|call_1)\b/g,
      '<mark class="tw-match">$&</mark>');
    result += kind ? `<span class="tw-${kind}">${content}</span>` : content;
    at = match.index + value.length;
  }
  return result + escape(text.slice(at));
}

const code = (text, python = false, focus = []) => `<pre class="${python ? "tw-python" : "tw-json"}"><code>${
  text.split("\n").map((line, index) => `<span class="tw-code-line${focus.includes(index) ? " tw-focus-line" : ""}">${
    highlighted(line, python) || " "}</span>`).join("\n")}</code></pre>`;
const json = (value) => code(JSON.stringify(value, null, 2)
  .replace(/\{\n\s+"path": \{\n\s+"type": "string"\n\s+\}\n\s+\}/g,
    '{ "path": { "type": "string" } }')
  .replace(/\[\n\s+"path"\n\s+\]/g, '["path"]'));
const pane = (title, content, actor = "runtime") =>
  `<section class="tw-pane"><h4><span class="tw-dot tw-dot-${actor}" aria-hidden="true"></span>${title}</h4>${content}</section>`;
const arrow = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 8h10m-4-4 4 4-4 4"/></svg>';
const stages = [
  {
    name: "Define the tool", title: "One name. A **description** for the model, a **function** for the program.",
    note: "The registry keeps the **Python function**. definitions() produces the description sent to the model.",
    panes: () => pane("Python · kept by the app", code(handler.join("\n"), true, [2]) +
      '<div class="tw-binding"><code>"read_file"</code>' + arrow + '<code>read_file(path)</code><span>registered handler</span></div>') +
      pane("Tool definition · sent to the model", json(definition), "model"),
  },
  {
    name: "Send the request", title: "The request carries **messages** and the available **tools**.",
    note: "**tools** is a request field alongside **messages**. The model receives the tool description, not the Python code.",
    panes: () => pane("messages", json(messages), "you") + pane("tools", json([definition]), "model"),
  },
  {
    name: "Receive a call", title: "The model **names a tool**. The program turns it into a **function call**.",
    note: "**Nothing has read the file yet.** Run the function to pass notes.txt to the registered Python handler.",
    panes: () => pane("Model response · assistant", json({ role: "assistant", tool_calls: [call] }), "model") +
      pane("Runtime · resolve and call", code([
        'name = call["function"]["name"]',
        'args = json.loads(',
        '    call["function"]["arguments"])',
        "",
        'function = handlers[name]',
        'result = function(**args)',
      ].join("\n"), true, [4, 5]) + '<div class="tw-binding"><code>"read_file"</code>' + arrow +
        '<code>read_file(path="notes.txt")</code></div><p class="tw-waiting">Function calls run: <strong>0</strong></p>'),
  },
  {
    name: "Return the result", title: "The **file content** becomes a **tool message**.",
    note: "**tool_call_id** matches **call_1** in the model response. The next request can carry this result back to the model.",
    panes: (result) => pane("notes.txt · file content", '<div class="tw-file">' + code(FILE_TEXT) +
      '</div><p class="tw-read">read_file(path="notes.txt") returned this text.</p><p class="tw-waiting">Function calls run: <strong>1</strong></p>', "tool") +
      pane("Tool result message", json(result), "tool"),
  },
];

// A scripted local fixture, like the course films. No model or filesystem I/O.
function executeCall() {
  const handlers = { read_file: ({ path }) => {
    if (path !== "notes.txt") throw new Error("This walkthrough contains notes.txt only.");
    return FILE_TEXT;
  } };
  const args = JSON.parse(call.function.arguments);
  return { role: "tool", tool_call_id: call.id, content: handlers[call.function.name](args) };
}

let savedStage = 0;

// One authored state. Only the final state runs the local fixture; no model or filesystem I/O.
export function toolsStep(index) {
  const current = stages[index];
  const result = index === 3 ? executeCall() : null;
  return { name: current.name, title: current.title, note: current.note, result, panes: current.panes(result) };
}

export function toolsWalkthroughMarkup() {
  return `<section class="tools-walkthrough" aria-label="From a tool definition to a file read" tabindex="-1">
    <header class="tw-head"><h2>From a tool definition to a file read</h2><span>Scripted walkthrough</span></header>
    <nav class="tw-stages" aria-label="Tool call stages">${stages.map((stage, index) =>
      `<button type="button" data-tw-stage="${index}" aria-current="${index === savedStage ? "step" : "false"}"><span>${String(index + 1).padStart(2, "0")}</span>${stage.name}</button>`).join("")}</nav>
    <div class="tw-scene" aria-live="polite"></div>
    <footer class="tw-controls"><button type="button" class="button" data-tw="back">Previous</button>
      <button type="button" class="button" data-tw="play">Play</button><span data-tw-count></span>
      <button type="button" class="button primary" data-tw="next">Next ${arrow}</button></footer>
  </section>`;
}

export function mountToolsWalkthrough(root) {
  const el = root.querySelector(".tools-walkthrough");
  if (!el) return;
  let stage = savedStage, timer = 0, playing = false;
  const nextButton = el.querySelector('[data-tw="next"]');
  const playButton = el.querySelector('[data-tw="play"]');

  function paint() {
    savedStage = stage;
    const current = toolsStep(stage);
    el.querySelector(".tw-scene").innerHTML = `<div class="tw-scene-heading"><h3>${emphasis(current.title)}</h3></div>
      <div class="tw-panes">${current.panes}</div><p class="tw-note">${emphasis(current.note)}</p>`;
    el.querySelectorAll("[data-tw-stage]").forEach((button, index) => {
      button.setAttribute("aria-current", index === stage ? "step" : "false");
    });
    el.querySelector('[data-tw="back"]').disabled = stage === 0;
    el.querySelector("[data-tw-count]").textContent = `${stage + 1} / 4`;
    nextButton.innerHTML = stage === 2 ? `Run read_file ${arrow}` : stage === 3 ? `Start again ${arrow}` : `Next ${arrow}`;
    playButton.textContent = playing ? "Pause" : stage === 3 ? "Replay" : "Play";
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
import { emphasis } from "./predict.mjs";
