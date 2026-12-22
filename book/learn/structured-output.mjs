import { watchEdges } from "./edges.mjs";
import { glidePage } from "./figure-motion.mjs";
import { hangingLines, hangStyle, highlightJSON } from "./highlight.mjs";
import { map, outside, part, sides } from "./lead-ins.mjs";
import { holdFoot, PLAY_WORDS, playState, roomFor, timecode, timelineMarkup, timelinePlan } from "./timeline.mjs";

const escape = value => String(value).replace(/[&<>"']/g,
  char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const arrow = `<svg viewBox="0 0 24 16" aria-hidden="true"><path d="M2 8h19m-6-5 6 5-6 5"/></svg>`;
const check = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8 3 3 7-7"/></svg>`;

export const REPORT_SCHEMA = {
  type: "object",
  properties: { title: { type: "string" }, total: { type: "number" } },
  required: ["title", "total"],
  additionalProperties: false,
};
export const REPORT = { title: "Travel report", total: 125 };
export const REPORT_REQUEST = {
  model: "your-model",
  messages: [{ role: "user", content: "Summarize travel costs: train $80 and hotel $45." }],
  response_format: { type: "json_schema", json_schema: { name: "report", strict: true, schema: REPORT_SCHEMA } },
};
export function answerTool(schema) {
  return { name: "StructuredOutput", description: "Return the final answer.", strict: false, input_schema: schema };
}
export const ANSWER_TOOL = answerTool(REPORT_SCHEMA);
const PREFIX = '{"title":"Travel report","total":';

// A validator for this lesson's report, not a general JSON Schema implementation.
export function reportProblem(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "The answer must be an object.";
  if (!Object.hasOwn(value, "title")) return "title is required.";
  if (!Object.hasOwn(value, "total")) return "total is required.";
  if (typeof value.title !== "string") return "title must be a string.";
  if (typeof value.total !== "number" || !Number.isFinite(value.total)) return "total must be a number.";
  if (Object.keys(value).some(key => !["title", "total"].includes(key))) return "Extra fields are not allowed.";
  return null;
}

// The same request under the three settings of response_format, and an answer each may bring back. Whether an
// answer is JSON, and whether it is the report, is worked out from the answer itself.
export const FORMAT_ANSWERS = [
  { name: "No format", setting: "response_format not set", answer: "Train $80 and hotel $45 come to $125." },
  { name: "JSON object mode", setting: '{"type": "json_object"}',
    answer: JSON.stringify({ title: "Travel report", total: "125" }, null, 2) },
  { name: "JSON Schema", setting: '{"type": "json_schema", …}', answer: JSON.stringify(REPORT, null, 2) },
];
export function answerChecks(answer) {
  let value;
  try { value = JSON.parse(answer); } catch { return { json: false, schema: false }; }
  return { json: true, schema: reportProblem(value) === null };
}
const verdict = (met, label) => `<li class="${met ? "is-met" : "is-unmet"}">${met ? check : cross}<span>${label}</span>
  <span class="sr-only">: ${met ? "yes" : "no"}</span></li>`;
function formatsMarkup() {
  return `<div class="so-formats">${FORMAT_ANSWERS.map(({ name, setting, answer }) => {
    const { json: isJSON, schema } = answerChecks(answer);
    return `<div class="so-format"><h3>${escape(name)}</h3><code class="so-format-setting">${escape(setting)}</code>
      <pre><code>${isJSON ? highlightJSON(answer) : escape(answer)}</code></pre>
      <ul>${verdict(isJSON, "Valid JSON")}${verdict(schema, "Matches the schema")}</ul></div>`;
  }).join("")}</div>`;
}

// The two ways the lesson shows, on the four parts of the Loop's lesson in its places: where the schema is held
// to. The model does it as it generates; or, in a harness that offers the answer as a tool, as Claude Code does,
// Tools does it to a call, and an error goes back for another try. This runtime does neither itself: parse_output
// checks the answer after it arrives, which the page says under In this cookbook, since the map has no room for it
// under the Loop, where the request's arrow leaves. The second way is played after the Code card (answerToolMarkup).
const WAY_LINKS = [{ from: [0, 0], to: [0, 1], there: "request", back: "response" }, { from: [0, 1], to: [1, 1], back: "" }];
const way = (tools, model, links = []) => map([[0, 0, part("loop", "Loop")], [1, 0, ...tools],
  [0, 1, part("client", "Model Client")], [1, 1, ...model]], [...links, ...WAY_LINKS]);
function waysMarkup() {
  return `<div class="lead-figure so-ways">${sides(
    ["Constrained decoding", way([part("tools", "Tools"), "idle"],
      [`${outside("Model")}<small>filters tokens</small>`, "on"])],
    ["Answer via a tool call", way([`${part("tools", "Tools")}<small>validates the call</small>`, "on"],
      [outside("Model")], [{ from: [0, 0], to: [1, 0], there: "tool call", back: "error" }])])}</div>`;
}

// Unshown allowed tokens retain their probability mass. The visual ellipsis is not a token.
export function tokenChoices(entries, probabilities) {
  const tokens = entries.map(([token, valid, reason], index) =>
    ({ token, valid, reason, probability: probabilities[index] }));
  tokens.push({ token: null, group: true, valid: true, probability: probabilities.at(-1) });
  const allowedMass = tokens.reduce((sum, token) => sum + (token.valid ? token.probability : 0), 0);
  return tokens.map(token => ({ ...token, filtered: token.valid ? token.probability / allowedMass : 0 }));
}

const decode = (text, phase, caption, choices = [], options = {}) => ({
  text, phase, caption, candidates: choices, masked: ["filter", "sample", "append", "complete"].includes(phase),
  selected: null, appended: null, complete: false, ...options,
});
const first = tokenChoices([
  ["1", true, "Start a number"], ['"', false, "A string is not a number"], ["}", false, "A value is still missing"],
], [0.2, 0.6, 0.15, 0.05]);
const second = tokenChoices([
  ["}", true, "Close the object"], ["2", true, "Continue the number"], [",", false, "No extra fields are allowed"],
], [0.16, 0.56, 0.2, 0.08]);
const third = tokenChoices([
  ["5", true, "Continue the number"], ["]", false, "This is an object, not an array"],
  ["0", true, "Continue the number"],
], [0.45, 0.25, 0.15, 0.15]);
const last = tokenChoices([
  [",", false, "No extra fields are allowed"], ["0", true, "Continue the number"], ["}", true, "Close the object"],
], [0.2, 0.2, 0.5, 0.1]);

export const DECODING_FRAMES = [
  decode("", "start", "Start with an **empty answer**."),
  decode(PREFIX, "prefix", "Generate `title`, then begin `total`."),
  decode(PREFIX, "score", "Calculate the **next-token probabilities** for the text so far.", first),
  decode(PREFIX, "filter", "**Filter by schema:** block invalid tokens, rescale the rest to 100%.", first),
  decode(PREFIX, "sample", "Choose `1` from the **allowed tokens**.", first, { selected: "1" }),
  decode(PREFIX + "1", "append", "Append `1` to the generated text.", first, { appended: "1" }),
  decode(PREFIX + "1", "score", "Calculate the probabilities after `1`.", second),
  decode(PREFIX + "1", "filter", "`total` already has a number, so `}` is **allowed**.", second),
  decode(PREFIX + "1", "sample", "Choose `2`, the **most likely allowed token**.", second,
    { selected: "2" }),
  decode(PREFIX + "12", "append", "Append `2` to continue `total`.", second,
    { appended: "2" }),
  decode(PREFIX + "12", "score", "Calculate the probabilities after `12`.", third),
  decode(PREFIX + "12", "filter", "`]` cannot close this object: **its probability becomes 0**.", third),
  decode(PREFIX + "12", "sample", "Choose `5` from the remaining probabilities.", third, { selected: "5" }),
  decode(PREFIX + "125", "append", "Append `5`: `total` is now `125`.", third, { appended: "5" }),
  decode(PREFIX + "125", "score", "Calculate the probabilities after `125`.", last),
  decode(PREFIX + "125", "filter", "**No extra fields:** the comma that would start one is blocked.", last),
  decode(PREFIX + "125", "sample", "Choose `}` to **close the object**.", last, { selected: "}" }),
  decode(PREFIX + "125}", "append", "Append `}` to finish the JSON object.", last, { appended: "}" }),
  decode(PREFIX + "125}", "complete", "**Schema matched:** required fields, correct types, no extras.", [],
    { complete: true }),
];

export const DECODING_MOTION = {
  typing: 900, exit: 400, gap: 80, enter: 600, token: 520, probabilityMove: 600, probabilityReveal: 400,
};
export function candidateTransition(frame, previous) {
  if (frame.phase !== "score" || previous.phase !== "append") return null;
  return { exit: DECODING_MOTION.exit, gap: DECODING_MOTION.gap, enter: DECODING_MOTION.enter };
}

export function frameDuration(frame) {
  if (frame.duration) return frame.duration;
  return { score: 2000, filter: 2200, prefix: 1800, start: 1000 }[frame.phase] ?? 1300;
}
const captionHTML = text => escape(text).replace(/`([^`]+)`/g, "<code>$1</code>")
  .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
const captionText = text => text.replace(/[*`]/g, "");

export const TOOL_DEFINITION = ANSWER_TOOL;
// How fast the box of the second figure travels, in pixels a second, and how long a step stays after it arrives.
export const TOOL_MOTION = { typing: 1000, speed: 200, hold: 800 };
export function assistantToolMessage(input, id = "call_1") {
  return { role: "assistant", content: [{ type: "tool_use", id, name: ANSWER_TOOL.name, input }] };
}
const badReport = { ...REPORT, total: "125" };
const badMessage = assistantToolMessage(badReport);
const goodMessage = assistantToolMessage(REPORT, "call_2");
export const TOOL_ERROR = {
  role: "user", content: [{ type: "tool_result", tool_use_id: badMessage.content[0].id,
    is_error: true, content: reportProblem(badReport) }],
};
export const TOOL_RETRY_REQUEST = { messages: [REPORT_REQUEST.messages[0], badMessage, TOOL_ERROR] };

// The second figure plays on the parts every harness has, here Claude Code's, which this runtime's lessons name the
// same way: where each stands, as the left and top of its box, and which of them talk. One box rides the arrows from
// part to part as the steps go. At full width the parts stand in two rows; a narrower figure closes up its columns while the widest box still rests on a line between two parts, and narrower
// still the parts stand in three rows of two. Where even then a line is shorter than the box, the box travels as a
// dot: a name is shown whole or not at all.
const LINKS = [["interface", "loop"], ["loop", "tools"], ["loop", "client"], ["client", "model"]];
const NAMES = { interface: "App", loop: "Loop", tools: "Tools", client: "Model Client" };
// The widest box, "prompt + schema" (130px), and a pixel either side of it on a line.
const REST = 132;
// The least width a part of the three-row layout takes: Model Client's mark and name, 113px, and 4px each side, as a
// small phone pads a part (structured-output.css).
const PART_LEAST = 121;
export function toolLayout(width = 824) {
  const pitch = Math.min(338, (width - 148) / 2);
  if (pitch - 148 - 16 >= REST) {
    return { name: "wide", part: 148, width: 2 * pitch + 148, height: 144, spot: { interface: [0, 0], loop: [pitch, 0],
      tools: [2 * pitch, 0], client: [pitch, 100], model: [2 * pitch, 100] } };
  }
  // On a small phone the parts narrow, as far as Model Client's name allows, so the two columns and the 40px between
  // them fit the card and the map does not scroll (R7-09).
  const part = Math.max(PART_LEAST, Math.min(132, Math.floor((width - 40) / 2)));
  const right = Math.max(width - part, part + 40);
  return { name: right - part - 16 >= REST ? "narrow" : "dot", part, width: right + part, height: 236,
    spot: { interface: [0, 0], loop: [0, 96], tools: [right, 96], client: [0, 192], model: [right, 192] } };
}
const WIDE = toolLayout();
const center = (id, layout = WIDE) => [layout.spot[id][0] + layout.part / 2, layout.spot[id][1] + 22];
const at = ([x, y]) => `translate(calc(${x}px - 50%), calc(${y}px - 50%))`;
/** The way a step's box travels: its length, and each part it passes with how far along that is, 0 to 1. */
export function carryWay(frame, layout = WIDE) {
  const points = frame.path.map(id => center(id, layout));
  const lengths = points.slice(1).map(([x, y], index) => Math.hypot(x - points[index][0], y - points[index][1]));
  const length = lengths.reduce((sum, value) => sum + value, 0);
  let gone = 0;
  return { length, points: points.map((point, index) =>
    ({ point, offset: index ? (gone += lengths[index - 1]) / length : 0 })) };
}
// Where the box stands when a step is shown without motion: on the last arrow of its way.
const carryRest = (frame, layout = WIDE) => {
  const [[ax, ay], [bx, by]] = frame.path.slice(-2).map(id => center(id, layout));
  return [(ax + bx) / 2, (ay + by) / 2];
};
// A step lasts as long as its box travels, and then holds.
const toolFrame = (phase, caption, carry, path, options = {}) => {
  const frame = { phase, caption, carry, path, response: badMessage, accepted: null, error: null, feedback: null,
    ...options };
  return { ...frame, duration: Math.round(carryWay(frame).length / TOOL_MOTION.speed * 1000) + TOOL_MOTION.hold };
};
export const TOOL_FRAMES = [
  toolFrame("send", "The request offers `StructuredOutput`: its `input_schema` is **your output schema**.",
    "prompt + schema", ["interface", "loop", "client", "model"]),
  toolFrame("call", "The model calls `StructuredOutput` with its answer in `input`.",
    "tool call", ["model", "client", "loop"]),
  toolFrame("inspect", "Tools validates `input` against **the same schema**.",
    "tool call", ["loop", "tools"], { highlight: "invalid" }),
  toolFrame("reject", "`\"125\"` is a string, not a number: **the error goes back** to the model.",
    "error", ["tools", "loop", "client", "model"],
    { highlight: "invalid", error: reportProblem(badReport), feedback: TOOL_ERROR }),
  toolFrame("retry", "The model calls again, with `125` as a **number**.",
    "tool call", ["model", "client", "loop", "tools"], { response: goodMessage, highlight: "correct" }),
  toolFrame("accept", "The check passes: `input` is the **final answer**, and the Loop hands it on.",
    "answer", ["tools", "loop", "interface"], { response: goodMessage, highlight: "correct", accepted: REPORT }),
];

export function toolDefinitionText() {
  return JSON.stringify(TOOL_DEFINITION, null, 2)
    .replace(/"(title|total)": \{\n\s+"type": "(string|number)"\n\s+\}/g, '"$1": {"type":"$2"}')
    .replace(/"required": \[\n\s+"title",\n\s+"total"\n\s+\]/, '"required": ["title","total"]');
}
export function toolResponseText(frame) {
  return JSON.stringify(frame.response, null, 2).replace('"content": [\n    {', '"content": [{')
    .replace('    }\n  ]', '  }]');
}
function toolJSONLines(source, frame, definition = false, writing = false) {
  const input = frame.response.content[0].input;
  const value = escape(JSON.stringify(input.total));
  const lines = source.split("\n");
  return lines.map((line, index) => {
    const name = line.includes('"name":');
    const constraint = definition && line.includes('"total":');
    const field = !definition && line.includes('"total":');
    const shape = definition && ['"input_schema":', '"title":', '"total":'].some(key => line.includes(key));
    const callShape = !definition && ['"type":', '"input":'].some(key => line.includes(key));
    const active = frame.phase === "send" ? name || shape
      : ["call", "retry"].includes(frame.phase) ? !definition && (name || callShape) : constraint || field;
    const inside = token => field && frame.highlight && token === value
      ? `<mark class="so-value-${frame.highlight}">${token}</mark>` : token;
    const caret = writing && index === lines.length - 1 ? '<i class="so-tool-caret" aria-hidden="true"></i>' : "";
    return `<span data-tool-line="${index}" class="so-tool-json-line${active ? " is-active" : ""}"${hangStyle(line)}>${
      highlightJSON(line, inside)}${caret}</span>`;
  }).join("");
}

const percent = value => `${Math.round(value * 1000) / 10}%`;
export function visibleTokenChoices(frame) {
  return (frame.candidates.length ? frame.candidates : first).filter(item => !item.group)
    .sort((a, b) => b.probability - a.probability);
}
const steps = ["Calculate probabilities", "Filter by schema", "Choose & append"];
const stageIndex = { start: 0, prefix: 0, score: 0, filter: 1, sample: 2, append: 2, complete: 2 };
function schemaMap() {
  return `<div class="so-schema-map" aria-label="Required fields: title is a string, total is a number">
    <span class="so-schema-label">Schema</span><span class="so-field"><code>title</code>
      <span class="so-type"><b>Aa</b> string</span></span><span class="so-field is-current"><code>total</code>
      <span class="so-type"><b>123</b> number</span></span></div>`;
}
// The generated text may break only after a comma between its fields, where a small phone's box cannot hold it on one
// line (structured-output.css): `{"title":"Travel report",` / `"total":125}` (R8-03). Each field is a run that never
// breaks, and the token just appended, a box of its own so that it can fly in, stands inside the last run.
const fields = (markup, tail = "") => markup.split(/(?<=,)(?![^<]*>)/).map((run, index, runs) =>
  `<span class="so-run">${run}${index === runs.length - 1 ? tail : ""}</span>`).join("<wbr>");
export function decodingView(frame) {
  const text = frame.appended
    ? fields(highlightJSON(frame.text.slice(0, -frame.appended.length)), `<span class="so-fragment"
      data-output-fragment>${escape(frame.appended)}</span>`)
    : `<span${frame.phase === "prefix" ? ' data-output-prefix' : ""}>${fields(highlightJSON(frame.text))}</span>`;
  const cards = frame.complete
    ? ["JSON object", "title: string", "total: number"].map(label =>
      `<div class="so-candidate is-valid so-check" data-output-check="${label}">
        <span class="so-token-box">${check}</span>
        <strong>${label}</strong><span>Matches schema</span></div>`).join("")
    : visibleTokenChoices(frame).map(item => {
      const selected = (frame.selected || frame.appended) === item.token;
      const state = frame.masked ? item.valid ? "is-valid" : "is-blocked" : "";
      const probability = frame.masked ? item.filtered : item.probability;
      return `<div class="so-candidate ${state}${frame.masked ? " is-filtered" : ""}${selected ? " is-selected" : ""}"
        data-output-choice="${escape(item.token)}">
        <div class="so-token-head"><span class="so-token-box"><code data-output-token>${
          escape(item.token)}</code></span><strong class="so-token-status">${selected ? "Selected" : frame.masked
            ? item.valid ? "Allowed" : "Blocked" : "Possible"}</strong></div>
        <div class="so-probability"><del class="so-model-probability">${percent(item.probability)}</del>
          <strong class="so-new-probability" aria-hidden="${!frame.masked}">${percent(probability)}</strong></div>
        <div class="so-probability-bar" aria-hidden="true"><i style="transform:scaleX(${probability})"></i></div>
        <span class="so-token-reason${frame.masked ? "" : " is-unrevealed"}">${escape(item.reason)}</span></div>`;
    }).join("");
  return `<div class="so-provider"><div class="so-provider-head">${schemaMap()}</div>
    <div class="so-pipeline"><span class="so-stage-indicator" aria-hidden="true"></span>${steps.map((label, index) =>
      `${index ? `<span class="so-arrow">${arrow}</span>` : ""}
      <div class="so-stage${stageIndex[frame.phase] === index ? " is-active" : ""}">${label}</div>`).join("")}</div>
    <div class="so-generated"><span>Generated text</span><pre><code><span class="so-generated-text">${text}</span><span
      class="so-caret"${frame.complete ? " hidden" : ""}></span></code></pre></div>
    <div class="so-candidate-head"><span>${frame.complete ? "Schema checks" : ["sample", "append"].includes(frame.phase)
      ? "Selected token" : "Possible next tokens"}</span>
      <small>${frame.complete ? "Complete answer" : "Probability: model → after filtering"}</small></div>
    <div class="so-candidate-row${!frame.candidates.length && !frame.complete ? " is-unrevealed" : ""}">
      <div class="so-candidates">${cards}</div><span class="so-more${frame.complete ? " is-unrevealed" : ""}"
        aria-label="Other possible tokens" title="Other possible tokens are not shown">…</span></div>
  </div>`;
}

const cross = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8"/></svg>';
// Each link is one line with a head at both ends: things go both ways along it.
const stageLines = layout => LINKS.map(([from, to]) => {
  const [ax, ay] = layout.spot[from], [bx, by] = layout.spot[to], half = layout.part / 2, end = ax + layout.part;
  return ay === by
    ? `<path d="M${end + 8} ${ay + 22}H${bx - 8}M${end + 14} ${ay + 18}l-6 4 6 4M${bx - 14} ${ay + 18}l6 4-6 4"/>`
    : `<path d="M${ax + half} ${ay + 50}V${by - 6}M${ax + half - 4} ${ay + 56}l4-6 4 6M${ax + half - 4} ${
      by - 12}l4 6 4-6"/>`;
}).join("");
// What Tools found stands under it: nothing until a call has been checked. Its words are wider than Tools, which
// stands at the figure's right edge in every layout, so it keeps to that edge and never passes it.
function toolStage(frame, layout = WIDE) {
  const verdict = frame.accepted ? ["yes", check, "Matches the schema"]
    : frame.phase === "reject" ? ["no", cross, frame.error.replace(/\.$/, "")] : ["", "", ""];
  const [tx, ty] = layout.spot.tools;
  const place = `left:${tx + layout.part}px;top:${ty + 52}px;--so-verdict-x:-100%`;
  return `<div class="so-map-frame" data-scroll-name="The parts the answer passes between">
    <div class="so-map${layout.name === "dot" ? " is-dot" : ""}" data-layout="${
    layout.name}:${layout.width}" style="width:${layout.width}px;height:${layout.height}px" role="img"
    aria-label="The parts the answer passes between">
    <svg viewBox="0 0 ${layout.width} ${layout.height}" width="${layout.width}" height="${layout.height}"
      aria-hidden="true">${stageLines(layout)}</svg>
    <span class="sf-box so-carry${frame.error ? " is-error" : ""}" data-tool-carry style="transform:${
      at(carryRest(frame, layout))}">${escape(frame.carry)}</span>
    ${Object.entries(layout.spot).map(([id, [x, y]]) => `<span class="so-spot" style="left:${x}px;top:${y}px;width:${
      layout.part}px">${id === "model" ? outside("Model") : part(id, NAMES[id])}</span>`).join("")}
    <span class="so-verdict${verdict[0] ? ` is-${verdict[0]}` : ""}" data-tool-verdict style="${place}">${
      verdict[1]}<span>${escape(verdict[2])}</span></span>
  </div></div>`;
}
// The definition's line that Tools checks the call's `total` against. A step that checks the call lights it in both.
export const TOOL_CHECKED_LINE = toolDefinitionText().split("\n").find(line => line.includes('"total":')).trim();
export const toolCompares = frame => ["inspect", "reject", "accept"].includes(frame.phase);
// The two panes stand side by side; on a phone they take turns in one place under the map (structured-output.css):
// the definition while the request offers it, then the call, with the line it is checked against over it, lit as the
// definition's is. The call's pane keeps the room of its whole text from the first step, under a copy no one sees, so
// nothing moves as it is written.
export function toolCallMarkup(frame, layout = WIDE) {
  const room = toolResponseText({ response: badMessage }).split("\n").map(line =>
    `<span class="so-tool-json-line"${hangStyle(line)}>${escape(line)}</span>`).join("");
  return `${toolStage(frame, layout)}<div class="so-tool-json-flow" data-phase="${frame.phase}">
    <section class="so-tool-json-pane"><div class="so-tool-pane-heading"><h3>Tool definition</h3></div>
      <pre class="so-tool-json"><code data-tool-definition>${
        toolJSONLines(toolDefinitionText(), frame, true)}</code></pre>
    </section>
    <section class="so-tool-json-pane"><div class="so-tool-pane-heading"><h3>Assistant tool call</h3>
      <span class="so-tool-diff${["retry", "accept"].includes(frame.phase) ? "" : " is-unrevealed"}"
        data-tool-diff><del>"125"</del>${arrow}<strong>125</strong></span></div>
      <p class="so-tool-against${toolCompares(frame) ? " is-lit" : ""}" data-tool-against><span>Schema</span>
        <code>${escape(TOOL_CHECKED_LINE)}</code></p>
      <pre class="so-tool-json"><code data-tool-response>${
        frame.phase === "send" ? "" : toolJSONLines(toolResponseText(frame), frame)}</code><code
        class="so-tool-room" aria-hidden="true">${room}</code></pre>
    </section>
  </div>`;
}

// What a step ends on, by its phase, where the figure is taller than the room a phone's held foot leaves
// (followStep): the stage and the tokens it weighs, the text it writes. Every step of the tool figure plays on the
// map and in the call's pane under it, where the definition stands first on a phone: the box rides the map while the
// definition is offered, the call is written, checked against the line over it and passed, so each step ends on the
// two, and the page goes there once and stays for the whole run (R10-01).
const DECODING_EFFECT = { prefix: ".so-pipeline, .so-generated", append: ".so-pipeline, .so-generated",
  score: ".so-pipeline, .so-candidate-row", filter: ".so-pipeline, .so-candidate-row",
  sample: ".so-pipeline, .so-candidate-row", complete: ".so-generated, .so-candidate-row" };
export const TOOL_PLACES = ".so-map-frame, .so-tool-json-pane:last-child";
export const TOOL_EFFECT = Object.fromEntries(TOOL_FRAMES.map(({ phase }) => [phase, TOOL_PLACES]));
const scenes = {
  decoding: { name: "constrained decoding", title: "The Model Writes the Report’s Total, One Token at a Time",
    frames: DECODING_FRAMES, view: decodingView, effect: DECODING_EFFECT },
  tool: { name: "answer via tool call", title: "In Claude Code: A Total Sent as a String Goes Back for Another Try",
    frames: TOOL_FRAMES, view: toolCallMarkup, effect: TOOL_EFFECT },
};
// A figure is a stage: its title in a band over the scene, and its caption over the transport in a band under it,
// with the step it stands on and the last; the two are one foot (`figure-foot`), which a figure taller than the
// screen holds at the screen's foot (holdFoot), so they never part or overlap.
function figure(id) {
  const scene = scenes[id];
  return `<figure class="so-figure" data-output-figure="${id}" aria-labelledby="so-${id}-figure">
    <header class="so-head"><h3 id="so-${id}-figure">${escape(scene.title)}</h3></header>
    <div class="so-animation">${scene.view(scene.frames[0])}</div>
    <figcaption class="figure-foot"><div class="so-caption-stack">${scene.frames.map((frame, index) =>
      `<p data-output-caption="${index}" class="${index === 0 ? "is-current" : ""}" aria-hidden="${index !== 0}">${
        captionHTML(frame.caption)}</p>`).join("")}</div>
    ${timelineMarkup(timelinePlan([{ name: scene.name, frames: scene.frames.length }]), 0, {
      // Every figure's transport, over a plain track: the steps are one run, not stages.
      marks: false, step: "step", label: `${scene.name} position`, max: scene.frames.length - 1 })}</figcaption>
  </figure>`;
}

// What examples/13_output.py prints, row for row: the runtime asks for an answer that matches a schema, checks each
// answer with parse_output, and sends one that fails back to the model as a notice that says what is wrong.
// tests/book_output.test.mjs runs the example and compares.
export const COOKBOOK_RUN = {
  task: "Return France's population as a JSON object.",
  messages: [
    ["assistant", "France has about 68 million people."],
    ["notice", "[Output check] the answer is not JSON: Expecting value: line 1 column 1 (char 0). Answer again with"
      + " only the JSON."],
    ["assistant", '{"country": "France", "population": "68 million"}'],
    ["notice", "[Output check] the answer does not match the schema: $.population should be number, not string."
      + " Answer again with only the JSON."],
    ["assistant", '```json\n{"country": "France", "population": 68000000}\n```'],
  ],
  output: "{'country': 'France', 'population': 68000000}",
  turns: 3,
};
const ROLE_ACTOR = { user: "you", assistant: "model", notice: "runtime" };
function cookbookRun() {
  const row = (role, text) => `<li${role === "notice" ? ' class="is-aside"' : ""}><span class="player-chip actor-${
    ROLE_ACTOR[role]}">${role}</span><code>${escape(text)}</code></li>`;
  return `<ol class="concept-rows so-run" aria-label="The messages of the run examples/13_output.py makes">${row("user", COOKBOOK_RUN.task)}${
    COOKBOOK_RUN.messages.map(([role, text]) => row(role, text)).join("")}</ol>
    <p class="so-run-result"><code>parse_output</code> strips the code fence around the third answer, so
      <code>result.output</code> is <code>${escape(COOKBOOK_RUN.output)}</code>, after ${COOKBOOK_RUN.turns} model
      requests.</p>`;
}

export function requestParts() {
  const before = `{\n  "model": ${JSON.stringify(REPORT_REQUEST.model)},
  "messages": [{"role": "user",
    "content": ${JSON.stringify(REPORT_REQUEST.messages[0].content)}}],
  "response_format": {"type": "json_schema",
    "json_schema": {"name": "report", "strict": true,`;
  const fields = Object.entries(REPORT_SCHEMA.properties)
    .map(([name, type]) => `          ${JSON.stringify(name)}: ${JSON.stringify(type)}`).join(",\n");
  const schema = `      "schema": {
        "type": "object",
        "properties": {\n${fields}\n        },
        "required": ${JSON.stringify(REPORT_SCHEMA.required)},
        "additionalProperties": false
      }`;
  return { before, schema, after: "    }}\n}" };
}

export function structuredOutputMarkup() {
  return `<div class="so-lesson">
    <section class="so-intro" aria-labelledby="so-shape-title">
      <div class="so-intro-heading"><h2 id="so-shape-title">Schema</h2>
        <p class="so-subtitle">The fields an answer must have and the type of each, written as JSON Schema;
          <code>strict</code> asks the provider to enforce it</p></div>
      <div class="so-contract"><div class="so-request-source"><h3>Request</h3>
        <div class="so-request-code" aria-label="Request JSON with the output schema highlighted">
          <pre class="so-request-context"><code>${hangingLines(requestParts().before)}</code></pre>
          <pre class="so-request-focus"><code>${hangingLines(requestParts().schema)}</code></pre>
          <pre class="so-request-context"><code>${hangingLines(requestParts().after)}</code></pre>
        </div></div><span class="so-arrow" aria-hidden="true">${arrow}</span>
        <div class="so-example"><h3>Response · Answer</h3><span>JSON in <code>message.content</code></span>
          <pre><code>${hangingLines(JSON.stringify(REPORT, null, 2))}</code></pre></div></div>
    </section>
    <section class="so-section" aria-labelledby="so-formats-title">
      <div class="so-intro-heading"><h2 id="so-formats-title">Response format</h2>
        <p class="so-subtitle">An answer to the same request under each setting, and what the app can count on</p></div>
      ${formatsMarkup()}
      <p class="so-note">Valid JSON can still be the wrong shape:
        <code>"total": "125"</code> is a string where the schema asks for a number.</p>
    </section>
    <section class="so-section" aria-labelledby="so-ways-title">
      <div class="so-intro-heading"><h2 id="so-ways-title">Where a schema is enforced</h2>
        <p class="so-subtitle">At the provider as the model writes, or in Tools when the answer comes as a tool
          call</p></div>
      ${waysMarkup()}
    </section>
    <section class="so-section" aria-labelledby="so-decoding-title">
      <div class="so-intro-heading"><h2 id="so-decoding-title">Constrained decoding</h2>
        <p class="so-subtitle">How strict mode makes the answer match the schema</p></div>
      <p>In strict mode the provider sets invalid tokens to <strong>probability 0 before sampling</strong>.
        This runs during generation, <strong>at the provider</strong>, when the request asks for it.</p>
      ${figure("decoding")}
    </section>
    <section class="so-section so-cookbook" aria-labelledby="so-example-title">
      <div class="so-intro-heading"><h2 id="so-example-title">In this cookbook</h2>
        <p class="so-subtitle">The runtime asks for strict mode, and still checks each answer</p></div>
      <p>Pass the schema to <code>agent.run</code> as <code>output_schema</code>, and the runtime puts it in
        <code>response_format</code>. It sets <code>strict</code> only for a closed schema: every object requires all
        its fields and allows no others. Not every model has <strong>strict mode</strong>, so <code>parse_output</code>
        checks each answer.</p>
      <p>An answer that fails goes back to the model as a <strong>notice</strong> that says what is wrong: an entry the
        runtime adds in a role of its own, sent as a user message. In <code>examples/13_output.py</code> the scripted
        model needs three answers:</p>
      ${cookbookRun()}
      <p class="so-note">A schema checks only the form. Check the values against the source data.</p>
    </section>
  </div>`;
}

// The map's second way, Claude Code's, which this runtime does not have: it stands at the lesson's end, after the
// Code card and the idea to keep (LEAD.output.end, lead-ins.mjs), a lead-in section around the page's second
// figure, which keeps the styles of the page's figures (`so-lesson`) and mounts with them (mountStructuredOutput).
export function answerToolMarkup() {
  return `<section class="lead-section" aria-labelledby="so-tool-title">
    <div class="lead-heading"><h2 id="so-tool-title">Answer via a tool call</h2>
      <p>Claude Code’s way: the same schema, as a tool’s input</p></div>
    <p class="lead-text">Claude Code, Anthropic’s coding agent, takes the second way on the map above. It adds a tool
      named <strong><code>StructuredOutput</code></strong>, whose <strong><code>input_schema</code> is your output
      schema</strong>: the model answers by calling it, and Claude Code checks the call. This runtime has no such
      tool. The figure draws Claude Code with this book’s parts, in Claude’s own message format: a call is a
      <code>tool_use</code> block, its arguments in <code>input</code>.</p>
    <div class="so-lesson">${figure("tool")}</div>
    <p class="lead-note">With <code>"strict": false</code> the model may send a wrong type, as it does here, and
      Tools catches it.</p>
  </section>`;
}

// Keep the scene mounted while candidate groups change out of view.
function updateDecoding(host, fresh, frame, previous) {
  for (const selector of [".so-candidate-head > span", ".so-candidate-head > small"])
    host.querySelector(selector).textContent = fresh.querySelector(selector).textContent;
  host.querySelectorAll(".so-stage").forEach((node, index) => {
    node.className = fresh.querySelectorAll(".so-stage")[index].className;
  });
  const stage = host.querySelector(".so-stage.is-active"), indicator = host.querySelector(".so-stage-indicator");
  const left = stage.offsetLeft, right = indicator.parentElement.clientWidth - left - stage.offsetWidth;
  indicator.dataset.heading = left < parseFloat(indicator.style.left || 0) ? "back" : "on";
  Object.assign(indicator.style, { left: `${left}px`, right: `${right}px`, top: `${stage.offsetTop}px`,
    height: `${stage.offsetHeight}px` });
  if (frame.text !== previous.text) {
    host.querySelector(".so-generated pre code").innerHTML = fresh.querySelector(".so-generated pre code").innerHTML;
  }
  host.querySelector(".so-caret").hidden = frame.complete;
}

function updateChoices(host, fresh) {
  for (const selector of [".so-candidate-row", ".so-more"])
    host.querySelector(selector).className = fresh.querySelector(selector).className;
  const list = host.querySelector(".so-candidates");
  for (const [at, next] of [...fresh.querySelector(".so-candidates").children].entries()) {
    const existing = list.children[at];
    if (!existing) { list.append(next.cloneNode(true)); continue; }
    existing.className = next.className;
    if (next.dataset.outputChoice !== undefined && existing.dataset.outputChoice !== undefined) {
      existing.dataset.outputChoice = next.dataset.outputChoice;
      for (const selector of ["[data-output-token]", ".so-token-status", ".so-model-probability",
        ".so-new-probability", ".so-token-reason"]) {
        const live = existing.querySelector(selector), value = next.querySelector(selector);
        live.textContent = value.textContent; live.className = value.className;
      }
      existing.querySelector(".so-new-probability").setAttribute("aria-hidden",
        next.querySelector(".so-new-probability").getAttribute("aria-hidden"));
      existing.querySelector(".so-probability-bar i").style.transform =
        next.querySelector(".so-probability-bar i").style.transform;
    } else {
      existing.innerHTML = next.innerHTML;
      delete existing.dataset.outputChoice; delete existing.dataset.outputCheck;
      Object.assign(existing.dataset, next.dataset);
    }
  }
  while (list.children.length > fresh.querySelector(".so-candidates").children.length) list.lastElementChild.remove();
}

function updateTool(host, fresh) {
  // A figure that changed width stands its parts again for the width it has.
  const map = host.querySelector(".so-map"), fitted = fresh.querySelector(".so-map");
  if (map.dataset.layout !== fitted.dataset.layout) map.replaceWith(fitted.cloneNode(true));
  for (const selector of ["[data-tool-definition]", "[data-tool-response]"]) {
    const live = host.querySelector(selector), next = fresh.querySelector(selector);
    [...next.children].forEach((line, index) => {
      const current = live.children[index];
      if (!current) { live.append(line.cloneNode(true)); return; }
      current.className = line.className;
      if (current.innerHTML !== line.innerHTML) current.innerHTML = line.innerHTML;
    });
    while (live.children.length > next.children.length) live.lastElementChild.remove();
  }
  host.querySelector(".so-tool-json-flow").dataset.phase = fresh.querySelector(".so-tool-json-flow").dataset.phase;
  for (const selector of ["[data-tool-diff]", "[data-tool-against]"])
    host.querySelector(selector).className = fresh.querySelector(selector).className;
  const verdict = host.querySelector("[data-tool-verdict]"), next = fresh.querySelector("[data-tool-verdict]");
  verdict.className = next.className; verdict.innerHTML = next.innerHTML;
  const carry = host.querySelector("[data-tool-carry]"), carried = fresh.querySelector("[data-tool-carry]");
  carry.textContent = carried.textContent; carry.className = carried.className;
}

export function mountStructuredOutput(root) {
  const dispose = [];
  for (const figure of root.querySelectorAll("[data-output-figure]")) {
    const scene = scenes[figure.dataset.outputFigure];
    const host = figure.querySelector(".so-animation");
    const play = figure.querySelector('[data-tw="play"]');
    const position = figure.querySelector('input[type="range"]');
    const [back, next] = figure.querySelectorAll('[data-tw="frame-back"], [data-tw="frame-next"]');
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const animations = new Set(), valueTweens = new Map();
    let valueFrame = 0, renderId = 0, begun = false;
    let index = 0, timer = 0, running = false, due = 0, remaining = frameDuration(scene.frames[0]);
    let previous = scene.frames[0];
    function animate(node, frames, options, cleanup = () => {}, cancelled = cleanup) {
      const animation = node.animate(frames, options);
      animations.add(animation);
      animation.onfinish = () => { animations.delete(animation); cleanup(); };
      animation.oncancel = () => { animations.delete(animation); cancelled(); };
      return animation;
    }
    function sceneAnimations() {
      return host.getAnimations({ subtree: true }).filter(animation =>
        !animation.effect?.target?.matches?.(".so-caret, .so-tool-caret"));
    }
    function cancelMotion() {
      cancelAnimationFrame(valueFrame); valueFrame = 0; valueTweens.clear();
      for (const animation of [...animations]) animation.cancel();
      for (const animation of sceneAnimations()) animation.cancel();
    }
    function updateValues() {
      valueFrame = 0;
      for (const [animation, update] of valueTweens)
        update(animation.effect.getComputedTiming().progress ?? 0);
      if ([...valueTweens.keys()].some(animation => animation.playState === "running"))
        valueFrame = requestAnimationFrame(updateValues);
    }
    function animateBar(card, from, to, options, number = null) {
      const bar = card.querySelector(".so-probability-bar i");
      bar.style.transform = `scaleX(${to})`;
      const animation = animate(bar, [{ transform: `scaleX(${from})` }, { transform: `scaleX(${to})` }], options,
        () => { if (number) number.textContent = percent(to); valueTweens.delete(animation); },
        () => valueTweens.delete(animation));
      if (number) {
        number.textContent = percent(from);
        valueTweens.set(animation, progress => number.textContent = percent(from + (to - from) * progress));
        if (!valueFrame) valueFrame = requestAnimationFrame(updateValues);
      }
    }
    function revealCandidates(fresh, frame, duration, fade = true) {
      updateChoices(host, fresh);
      for (const card of host.querySelectorAll("[data-output-choice]")) {
        if (fade) for (const node of card.querySelectorAll("[data-output-token], .so-token-status, .so-token-reason"))
          animate(node, [{ opacity: 0 }, { opacity: 1 }], { duration, easing: "ease-in-out" });
        const value = visibleTokenChoices(frame).find(item => item.token === card.dataset.outputChoice).probability;
        animateBar(card, 0, value, { duration, easing: "ease-in-out" }, card.querySelector(".so-model-probability"));
      }
    }
    function replaceCandidates(fresh, frame, transition, revision) {
      const cards = [...host.querySelectorAll("[data-output-choice]")], fades = [];
      const anchor = cards[0].querySelector(".so-token-status");
      for (const card of cards) {
        card.classList.remove("is-valid", "is-blocked", "is-selected"); card.classList.add("is-resetting");
        for (const node of card.querySelectorAll(
          "[data-output-token], .so-token-status, .so-token-reason, .so-model-probability")) {
          if (node !== anchor) fades.push(animate(node, [{ opacity: 1 }, { opacity: 0 }],
            { duration: transition.exit, fill: "forwards", easing: "ease-in-out" }));
        }
        const value = Number(card.querySelector(".so-new-probability").textContent.replace("%", "")) / 100;
        animateBar(card, value, 0, { duration: transition.exit, easing: "ease-in-out" },
          card.querySelector(".so-new-probability"));
      }
      let exit;
      exit = animate(anchor, [{ opacity: 1 }, { opacity: 0 }],
        { duration: transition.exit, fill: "forwards", easing: "ease-in-out" }, () => {
          if (revision !== renderId) return;
          for (const card of cards) {
            card.className = "so-candidate is-resetting";
            for (const node of card.querySelectorAll("[data-output-token], .so-token-status, .so-token-reason"))
              node.textContent = "";
            card.querySelector(".so-model-probability").textContent = "0%";
            card.querySelector(".so-new-probability").textContent = "0%";
            card.querySelector(".so-probability-bar i").style.transform = "scaleX(0)";
          }
          exit.cancel(); for (const animation of fades) animation.cancel();
          let gap;
          gap = animate(anchor, [{ opacity: 0 }, { opacity: 0 }], { duration: transition.gap }, () => {
            gap.cancel();
            if (revision === renderId) revealCandidates(fresh, frame, transition.enter);
          }, () => {});
        }, () => {});
    }
    function filterCandidates(fresh) {
      const old = [...host.querySelectorAll("[data-output-choice]")].map(card => ({
        rect: card.querySelector(".so-model-probability").getBoundingClientRect(),
        value: Number(card.querySelector(".so-model-probability").textContent.replace("%", "")) / 100,
      }));
      updateChoices(host, fresh);
      host.querySelectorAll("[data-output-choice]").forEach((card, at) => {
        const model = card.querySelector(".so-model-probability"), target = model.getBoundingClientRect();
        const x = old[at].rect.left - target.left, y = old[at].rect.bottom - target.bottom;
        animate(model, [{ transform: `translate(${x}px, ${y}px) scale(1)` }, { transform: "scale(.67)" }],
          { duration: DECODING_MOTION.probabilityMove, easing: "ease-in-out" });
        animate(card.querySelector(".so-new-probability"), [{ opacity: 0 }, { opacity: 1 }],
          { duration: DECODING_MOTION.probabilityReveal, delay: 220, fill: "backwards", easing: "ease-out" });
        const value = Number(card.querySelector(".so-new-probability").textContent.replace("%", "")) / 100;
        animateBar(card, old[at].value, value,
          { duration: DECODING_MOTION.probabilityMove, easing: "ease-in-out" });
      });
    }
    function writeResponse(frame) {
      const code = host.querySelector("[data-tool-response]"), text = toolResponseText(frame), revision = renderId;
      const draw = progress => {
        if (revision !== renderId) return;
        const at = Math.floor(text.length * progress);
        code.innerHTML = toolJSONLines(text.slice(0, at), frame, false, at < text.length);
      };
      draw(0);
      const clock = animate(code, [{ opacity: 1 }, { opacity: 1 }],
        { duration: TOOL_MOTION.typing, easing: "linear" },
        () => { draw(1); valueTweens.delete(clock); }, () => valueTweens.delete(clock));
      valueTweens.set(clock, draw);
      if (!valueFrame) valueFrame = requestAnimationFrame(updateValues);
    }
    function controls() {
      const frame = scene.frames[index];
      position.value = index;
      position.style.setProperty("--fill", `${index / (scene.frames.length - 1) * 100}%`);
      position.setAttribute("aria-valuetext",
        `${captionText(frame.caption)} Step ${index + 1} of ${scene.frames.length}.`);
      timecode(figure, index, scene.frames.length - 1);
      const action = running ? "pause" : index === scene.frames.length - 1 ? "replay" : "play";
      playState(play, action); play.setAttribute("aria-label", `${PLAY_WORDS[action]} ${scene.name}`);
      back.disabled = index === 0; next.disabled = index === scene.frames.length - 1;
    }
    // A figure taller than the screen, as both are on a phone, keeps what a step changes in the room its held foot
    // leaves (roomFor): its scene where that fits, else what the step ends on (`effect`), else the scene's top. The
    // page glides there as a lesson diagram's does, and under Play or a step the step's motion holds until the page
    // is there (R7-03).
    let stopGlide = () => {}, holding = 0;
    function followStep(frame, smooth) {
      stopGlide();
      clearTimeout(holding);
      const effect = scene.effect[frame.phase];
      const ends = effect ? [...host.querySelectorAll(effect)].map(node => node.getBoundingClientRect()) : [];
      const to = roomFor(figure, [host.getBoundingClientRect()], ends);
      if (to === null) return 0;
      const glide = glidePage(to, { on: figure, instant: motion.matches });
      stopGlide = glide.stop;
      if (!smooth || !glide.wait) return 0;
      const held = sceneAnimations().filter(animation => animation.playState === "running");
      held.forEach(animation => animation.pause());
      const playing = running;
      holding = setTimeout(() => {
        if (playing && !running) return;
        held.forEach(animation => animation.playState === "paused" && animation.play());
        if (valueTweens.size && !valueFrame) valueFrame = requestAnimationFrame(updateValues);
      }, glide.wait);
      return glide.wait;
    }
    // Returns how long the step's motion holds while the page glides to it (`follow`).
    function render(moving = false, { follow = moving } = {}) {
      // A step taken while the last one still moves shows its frame settled: the motion it cuts short started from
      // a frame that is no longer the one before.
      const interrupted = animations.size > 0 || sceneAnimations().some(animation => animation.playState !== "finished");
      renderId += 1;
      const frame = scene.frames[index], smooth = moving && !motion.matches && !interrupted;
      if (!smooth) { cancelMotion(); host.classList.add("so-instant"); }
      const oldOutputWidth = host.querySelector(".so-generated-text")?.getBoundingClientRect().width;
      const sourceNode = smooth && frame.appended && previous.selected === frame.appended
        ? host.querySelector(".so-candidate.is-selected [data-output-token]") : null;
      const source = sourceNode?.getBoundingClientRect();
      const layout = scene === scenes.tool ? toolLayout(host.querySelector(".so-map-frame").clientWidth) : undefined;
      const template = document.createElement("template"); template.innerHTML = scene.view(frame, layout);
      const fresh = template.content;
      if (scene === scenes.decoding) {
        updateDecoding(host, fresh, frame, previous);
        const transition = smooth ? candidateTransition(frame, previous) : null;
        if (transition) replaceCandidates(fresh, frame, transition, renderId);
        else if (smooth && frame.phase === "filter") filterCandidates(fresh);
        else if (smooth && frame.phase === "score")
          revealCandidates(fresh, frame, DECODING_MOTION.enter, false);
        else updateChoices(host, fresh);
      }
      if (scene === scenes.tool) {
        updateTool(host, fresh);
        // Before the first step the box is still under the part it leaves from. A step played rides its way and
        // ends under the part it reaches; a step only shown stands on the last arrow of its way.
        const carry = host.querySelector("[data-tool-carry]"), way = carryWay(frame, layout);
        const waiting = index === 0 && !begun;
        // Before the first step the box waits unseen under the part it leaves from, out of the accessibility tree too.
        carry.style.visibility = waiting ? "hidden" : "";
        carry.style.transform = at(waiting ? way.points[0].point
          : smooth ? way.points.at(-1).point : carryRest(frame, layout));
        if (smooth && !waiting) {
          animate(carry, way.points.map(({ point, offset }) => ({ transform: at(point), offset })),
            { duration: frame.duration - TOOL_MOTION.hold, easing: "cubic-bezier(.4,0,.6,1)" });
          if (["call", "retry"].includes(frame.phase)) writeResponse(frame);
        }
      }
      figure.querySelectorAll("[data-output-caption]").forEach((node, at) => {
        node.classList.toggle("is-current", at === index); node.setAttribute("aria-hidden", at !== index);
      });
      if (smooth && frame.phase === "prefix") {
        const output = host.querySelector(".so-generated-text"), width = output.getBoundingClientRect().width;
        output.classList.add("is-typing");
        animate(output, [{ width: "0px" }, { width: `${width}px` }],
          { duration: DECODING_MOTION.typing, easing: `steps(${frame.text.length}, end)` },
          () => output.classList.remove("is-typing"));
      }
      if (source) {
        const landing = host.querySelector("[data-output-fragment]"), target = landing.getBoundingClientRect();
        const x = source.left + source.width / 2 - target.left - target.width / 2;
        const y = source.top + source.height / 2 - target.top - target.height / 2;
        const scale = parseFloat(getComputedStyle(sourceNode).fontSize)
          / parseFloat(getComputedStyle(landing).fontSize);
        animate(landing, [{ transform: `translate(${x}px, ${y}px) scale(${scale})`, opacity: 0.65 },
          { transform: "translate(0, 0) scale(1)", opacity: 1 }],
        { duration: DECODING_MOTION.token, easing: "cubic-bezier(.3,.05,.2,1)" });
        const output = host.querySelector(".so-generated-text"), width = output.getBoundingClientRect().width;
        animate(output, [{ width: `${oldOutputWidth}px` }, { width: `${width}px` }],
          { duration: DECODING_MOTION.token, easing: "steps(1, end)" });
      }
      if (!smooth) { host.getBoundingClientRect(); host.classList.remove("so-instant"); }
      previous = frame; controls();
      return follow ? followStep(frame, smooth) : 0;
    }
    function schedule() {
      due = performance.now() + remaining;
      timer = setTimeout(tick, remaining);
    }
    function pause() {
      if (!running) return;
      clearTimeout(timer); remaining = Math.max(0, due - performance.now()); running = false;
      for (const animation of sceneAnimations()) animation.pause();
      controls();
    }
    function tick() {
      if (!figure.isConnected || document.hidden) { pause(); return; }
      index += 1; remaining = frameDuration(scene.frames[index]);
      if (index === scene.frames.length - 1) running = false;
      remaining += render(true);
      if (running) schedule();
    }
    function toggle() {
      if (running) { pause(); return; }
      if (index === scene.frames.length - 1) {
        index = 0; begun = false; remaining = frameDuration(scene.frames[0]); render();
      }
      running = true;
      if (scene === scenes.tool && index === 0 && !begun) { begun = true; remaining += render(true); }
      for (const animation of sceneAnimations()) animation.play();
      if (valueTweens.size && !valueFrame) valueFrame = requestAnimationFrame(updateValues);
      controls(); schedule();
    }
    // A drag passes many steps: the page follows once, to the step it is let go at.
    function seek() {
      clearTimeout(timer); running = false; index = Number(position.value); begun = index !== 0;
      remaining = frameDuration(scene.frames[index]); render();
    }
    const settle = () => followStep(scene.frames[index], false);
    // One step: on goes to the next step and plays its motion, back shows the step before as it ended. Play plays
    // the step the figure stands on.
    function step(event) {
      const by = event.currentTarget.dataset.tw === "frame-next" ? 1 : -1;
      clearTimeout(timer); running = false;
      index = Math.max(0, Math.min(scene.frames.length - 1, index + by)); begun = true;
      remaining = frameDuration(scene.frames[index]); render(by > 0, { follow: true });
    }
    function motionChanged() { if (motion.matches) render(); }
    function visibility() {
      figure.classList.toggle("so-document-hidden", document.hidden);
      if (document.hidden) pause();
    }
    const viewport = new IntersectionObserver(entries => {
      figure.classList.toggle("so-outside", !entries[0].isIntersecting);
      if (!entries[0].isIntersecting) pause();
    });
    viewport.observe(figure);
    let width = figure.clientWidth;
    const size = new ResizeObserver(() => {
      if (figure.clientWidth === width) return;
      width = figure.clientWidth; render();
    });
    size.observe(figure);
    play.addEventListener("click", toggle); position.addEventListener("input", seek);
    position.addEventListener("change", settle);
    back.addEventListener("click", step); next.addEventListener("click", step);
    document.addEventListener("visibilitychange", visibility);
    motion.addEventListener("change", motionChanged);
    visibility(); render();
    // A figure taller than the screen, as both are on a phone, keeps its caption and transport at the screen's foot.
    const releaseFoot = holdFoot(figure);
    // The map of parts scrolls sideways where the card is narrower than it, as on a small phone, and fades that edge.
    const releaseEdges = [...figure.querySelectorAll(".so-map-frame")].map((frame) => watchEdges(frame, "x"));
    dispose.push(() => {
      clearTimeout(timer); clearTimeout(holding); stopGlide(); running = false; renderId += 1; cancelMotion();
      viewport.disconnect(); size.disconnect();
      releaseFoot();
      releaseEdges.forEach((release) => release());
      play.removeEventListener("click", toggle); position.removeEventListener("input", seek);
      position.removeEventListener("change", settle);
      back.removeEventListener("click", step); next.removeEventListener("click", step);
      document.removeEventListener("visibilitychange", visibility);
      motion.removeEventListener("change", motionChanged);
    });
  }
  return () => dispose.forEach(stop => stop());
}
