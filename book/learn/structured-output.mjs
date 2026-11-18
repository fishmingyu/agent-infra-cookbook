import { highlightJSON } from "./highlight.mjs";
import { partsFigure } from "./lead-ins.mjs";

const escape = value => String(value).replace(/[&<>"']/g,
  char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const arrow = `<svg viewBox="0 0 24 16" aria-hidden="true"><path d="M2 8h19m-6-5 6 5-6 5"/></svg>`;
const check = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8 3 3 7-7"/></svg>`;
const json = value => highlightJSON(JSON.stringify(value, null, 2));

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
  decode(PREFIX, "score", "Calculate **next-token probabilities** for the text so far.", first),
  decode(PREFIX, "filter", "**Block invalid tokens.** Rescale the remaining probabilities to 100%.", first),
  decode(PREFIX, "sample", "Select `1` from the **allowed tokens**.", first, { selected: "1" }),
  decode(PREFIX + "1", "append", "Add `1` to the generated text.", first, { appended: "1" }),
  decode(PREFIX + "1", "score", "Update the choices after `1`.", second),
  decode(PREFIX + "1", "filter", "`total` already has a number, so `}` is **allowed**.", second),
  decode(PREFIX + "1", "sample", "Choose `2`, the **most likely allowed token**.", second,
    { selected: "2" }),
  decode(PREFIX + "12", "append", "Append `2` to continue `total`.", second,
    { appended: "2" }),
  decode(PREFIX + "12", "score", "Update the choices after `12`.", third),
  decode(PREFIX + "12", "filter", "`]` cannot close this object: **its probability becomes 0**.", third),
  decode(PREFIX + "12", "sample", "Select `5` from the remaining probabilities.", third, { selected: "5" }),
  decode(PREFIX + "125", "append", "`total` is now `125`.", third, { appended: "5" }),
  decode(PREFIX + "125", "score", "Update the choices after `125`.", last),
  decode(PREFIX + "125", "filter", "**No extra fields:** `,` cannot start another field.", last),
  decode(PREFIX + "125", "sample", "Select `}` to **close the object**.", last, { selected: "}" }),
  decode(PREFIX + "125}", "append", "Add `}` to finish the JSON object.", last, { appended: "}" }),
  decode(PREFIX + "125}", "complete", "**Schema matched:** required fields, correct types, no extras.", [],
    { complete: true }),
];

export const DECODING_MOTION = {
  typing: 1200, exit: 650, gap: 160, enter: 900, token: 760, probabilityMove: 700, probabilityReveal: 500,
};
export function candidateTransition(frame, previous) {
  if (frame.phase !== "score" || previous.phase !== "append") return null;
  return { exit: DECODING_MOTION.exit, gap: DECODING_MOTION.gap, enter: DECODING_MOTION.enter };
}

export function frameDuration(frame) {
  if (frame.duration) return frame.duration;
  return ["score", "filter"].includes(frame.phase) ? 3600 : frame.phase === "prefix" ? 2800 : 2400;
}
const captionHTML = text => escape(text).replace(/`([^`]+)`/g, "<code>$1</code>")
  .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
const captionText = text => text.replace(/[*`]/g, "");

export const TOOL_DEFINITION = ANSWER_TOOL;
export const TOOL_MOTION = { typing: 1300 };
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
const toolFrame = (phase, caption, options = {}) => ({
  phase, caption, response: badMessage, accepted: null, error: null, feedback: null, duration: 1400, ...options,
});
export const TOOL_FRAMES = [
  toolFrame("call", "The model calls `StructuredOutput` with its answer in `input`.", { duration: 2000 }),
  toolFrame("inspect", "Validate `input` against **the same schema**.", { duration: 1600, highlight: "invalid" }),
  toolFrame("reject", "Reject `\"125\"`: **a string is not a number**.",
    { highlight: "invalid", error: reportProblem(badReport), duration: 1000 }),
  toolFrame("feedback", "Return the **validation error** to the model.",
    { highlight: "invalid", error: reportProblem(badReport), feedback: TOOL_ERROR }),
  toolFrame("retry", "The model retries with `125` as a **number**.",
    { response: goodMessage, highlight: "correct", duration: 1800 }),
  toolFrame("accept", "Validation passes. Use `input` as the **final answer**.",
    { response: goodMessage, highlight: "correct", accepted: REPORT }),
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
    const active = frame.phase === "call" ? name || shape || callShape : constraint || field;
    const inside = token => field && frame.highlight && token === value
      ? `<mark class="so-value-${frame.highlight}">${token}</mark>` : token;
    const caret = writing && index === lines.length - 1 ? '<i class="so-tool-caret" aria-hidden="true"></i>' : "";
    return `<span data-tool-line="${index}" class="so-tool-json-line${active ? " is-active" : ""}">${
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
function decodingView(frame) {
  const text = frame.appended
    ? `${highlightJSON(frame.text.slice(0, -frame.appended.length))}<span class="so-fragment"
      data-output-fragment>${escape(frame.appended)}</span>`
    : `<span${frame.phase === "prefix" ? ' data-output-prefix' : ""}>${highlightJSON(frame.text)}</span>`;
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
  return `<div class="so-provider"><div class="so-provider-head"><h3>Model generation</h3>${schemaMap()}</div>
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

export function toolCallMarkup(frame) {
  const status = { call: "Receiving", inspect: "Validate", reject: "Rejected",
    feedback: "Retry", retry: "Receiving", accept: "Accepted" }[frame.phase];
  const detail = { call: "Model → harness", inspect: "total: number", reject: '"125" is a string',
    feedback: "total must be a number", retry: "New tool call", accept: "Use input as the answer" }[frame.phase];
  const state = frame.feedback ? "is-feedback" : frame.error || frame.highlight === "invalid" ? "is-rejected"
    : frame.accepted ? "is-accepted" : "";
  const icon = frame.accepted ? check : frame.error || frame.highlight === "invalid"
    ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8"/></svg>'
    : '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4"/><path d="m10 10 4 4"/></svg>';
  return `<div class="so-tool-json-flow">
    <section class="so-tool-json-pane"><div class="so-tool-pane-heading"><h3>Tool definition</h3></div>
      <pre class="so-tool-json"><code data-tool-definition>${
        toolJSONLines(toolDefinitionText(), frame, true)}</code></pre>
    </section>
    <div class="so-tool-check ${state}" data-tool-check>
      <div class="so-tool-pane-heading"><h3>Harness</h3></div><div class="so-tool-check-body">
      <span class="so-tool-wire so-from-schema" aria-hidden="true"><small>schema</small>${arrow}</span>
      <span class="so-tool-wire so-from-model" aria-hidden="true"><small>input</small>${arrow}</span>
      <div class="so-tool-check-core">${icon}<strong data-tool-status>${status}</strong></div>
      <p data-tool-detail>${escape(detail)}</p>
      <span class="so-tool-return${frame.feedback ? "" : " is-unrevealed"}">Return error ${arrow}</span>
    </div></div>
    <section class="so-tool-json-pane"><div class="so-tool-pane-heading"><h3>Assistant tool call</h3>
      <span class="so-tool-diff${["retry", "accept"].includes(frame.phase) ? "" : " is-unrevealed"}"
        data-tool-diff><del>"125"</del>${arrow}<strong>125</strong></span></div>
      <pre class="so-tool-json"><code data-tool-response>${toolJSONLines(toolResponseText(frame), frame)}</code></pre>
    </section>
  </div>`;
}

const scenes = {
  decoding: { name: "constrained decoding", frames: DECODING_FRAMES, view: decodingView },
  tool: { name: "answer via tool call", frames: TOOL_FRAMES, view: toolCallMarkup },
};
function figure(id) {
  const scene = scenes[id];
  return `<figure class="so-figure" data-output-figure="${id}" aria-label="${escape(scene.name)}">
    <div class="so-animation">${scene.view(scene.frames[0])}</div>
    <figcaption class="so-caption-stack">${scene.frames.map((frame, index) =>
      `<p data-output-caption="${index}" class="${index === 0 ? "is-current" : ""}" aria-hidden="${index !== 0}">${
        captionHTML(frame.caption)}</p>`).join("")}</figcaption>
    <div class="so-controls"><button class="button primary" type="button" data-output-play
      aria-label="Play ${scene.name}">Play</button><input type="range" min="0" max="${scene.frames.length - 1}"
      step="1" value="0" aria-label="${scene.name} position"><span data-output-step></span></div>
  </figure>`;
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
      <div class="so-intro-heading"><h2 id="so-shape-title">JSON Schema</h2>
        <p class="so-subtitle">An answer with a defined shape</p></div>
      <p>A schema defines the answer's <strong>fields, types and constraints</strong>.</p>
      ${partsFigure("output-schema")}
      <div class="so-contract"><div class="so-request-source"><h3>Request</h3>
        <div class="so-request-code" aria-label="Request JSON with the output schema highlighted">
          <pre class="so-request-context"><code>${highlightJSON(requestParts().before)}</code></pre>
          <pre class="so-request-focus"><code>${highlightJSON(requestParts().schema)}</code></pre>
          <pre class="so-request-context"><code>${highlightJSON(requestParts().after)}</code></pre>
        </div></div><span class="so-arrow" aria-hidden="true">${arrow}</span>
        <div class="so-example"><h3>Response · Answer</h3><span>JSON in <code>message.content</code></span>
          <pre><code>${json(REPORT)}</code></pre></div></div>
      <aside class="so-note" role="note"><p>Valid JSON can still violate the schema:
        <code>"125"</code> is a string; <code>125</code> is a number.</p></aside>
    </section>
    <section class="so-section" aria-labelledby="so-decoding-title">
      <div class="so-intro-heading"><h2 id="so-decoding-title">Constrained decoding</h2>
        <p class="so-subtitle">How the model makes its output match this schema</p></div>
      <p>The provider sets invalid tokens to <strong>probability 0 before sampling</strong>.
        This runs during generation, <strong>outside the harness</strong>.</p>
      ${figure("decoding")}
      <p class="so-footnote"><a
        href="https://openai.com/index/introducing-structured-outputs-in-the-api/" rel="noopener">How it works</a>.</p>
    </section>
    <section class="so-section" aria-labelledby="so-tool-title">
      <h2 id="so-tool-title">Answer via a tool call</h2>
      <p>Claude Code adds <strong><code>StructuredOutput</code></strong> to return the final answer.
        Its <strong><code>input_schema</code> comes from your output schema</strong>; the tool name stays the same.</p>
      ${partsFigure("output-tool")}
      ${figure("tool")}
      <p class="so-footnote">This example shows validation and retry.
        <a href="https://code.claude.com/docs/en/agent-sdk/structured-outputs#recognize-the-structuredoutput-tool-call"
          rel="noopener">Claude Code’s output tool</a>.</p>
    </section>
    <section class="so-section so-conclusion" aria-labelledby="so-example-title">
      <h2 id="so-example-title">In this cookbook</h2>
      <p>The runtime sends <code>response_format</code>, then <strong>validates JSON and retries</strong>.</p>
      <aside class="so-note" role="note"><p>Format does not verify facts.
        Check values against the source data.</p></aside>
    </section>
  </div>`;
}

// Keep the scene mounted while candidate groups change out of view.
function updateDecoding(host, fresh, frame, previous) {
  for (const selector of [".so-candidate-head > span", ".so-candidate-head > small"])
    host.querySelector(selector).textContent = fresh.querySelector(selector).textContent;
  host.querySelectorAll(".so-stage").forEach((node, index) => {
    node.className = fresh.querySelectorAll(".so-stage")[index].className;
  });
  const stage = host.querySelector(".so-stage.is-active"), indicator = host.querySelector(".so-stage-indicator");
  Object.assign(indicator.style, { width: `${stage.offsetWidth}px`, height: `${stage.offsetHeight}px`,
    transform: `translate(${stage.offsetLeft}px, ${stage.offsetTop}px)` });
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
  host.querySelector("[data-tool-check]").className = fresh.querySelector("[data-tool-check]").className;
  host.querySelector(".so-tool-check-core").innerHTML = fresh.querySelector(".so-tool-check-core").innerHTML;
  host.querySelector("[data-tool-detail]").textContent = fresh.querySelector("[data-tool-detail]").textContent;
  host.querySelector("[data-tool-diff]").className = fresh.querySelector("[data-tool-diff]").className;
  host.querySelector(".so-tool-return").className = fresh.querySelector(".so-tool-return").className;
}

export function mountStructuredOutput(root) {
  const dispose = [];
  for (const figure of root.querySelectorAll("[data-output-figure]")) {
    const scene = scenes[figure.dataset.outputFigure];
    const host = figure.querySelector(".so-animation");
    const play = figure.querySelector("[data-output-play]");
    const position = figure.querySelector('input[type="range"]');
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
      figure.querySelector("[data-output-step]").textContent = `Step ${index + 1} / ${scene.frames.length}`;
      position.value = index;
      position.setAttribute("aria-valuetext",
        `${captionText(frame.caption)} Step ${index + 1} of ${scene.frames.length}.`);
      const action = running ? "Pause" : index === scene.frames.length - 1 ? "Replay" : "Play";
      play.textContent = action; play.setAttribute("aria-label", `${action} ${scene.name}`);
    }
    function render(moving = false) {
      renderId += 1;
      const frame = scene.frames[index], smooth = moving && !motion.matches;
      if (!smooth) { cancelMotion(); host.classList.add("so-instant"); }
      const oldOutputWidth = host.querySelector(".so-generated-text")?.getBoundingClientRect().width;
      const sourceNode = smooth && frame.appended && previous.selected === frame.appended
        ? host.querySelector(".so-candidate.is-selected [data-output-token]") : null;
      const source = sourceNode?.getBoundingClientRect();
      const template = document.createElement("template"); template.innerHTML = scene.view(frame);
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
        if (index === 0 && !begun) host.querySelector("[data-tool-response]").innerHTML = "";
        else if (smooth && ["call", "retry"].includes(frame.phase)) writeResponse(frame);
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
      render(true);
      if (running) schedule();
    }
    function toggle() {
      if (running) { pause(); return; }
      if (index === scene.frames.length - 1) {
        index = 0; begun = false; remaining = frameDuration(scene.frames[0]); render();
      }
      running = true;
      if (scene === scenes.tool && index === 0 && !begun) { begun = true; render(true); }
      for (const animation of sceneAnimations()) animation.play();
      if (valueTweens.size && !valueFrame) valueFrame = requestAnimationFrame(updateValues);
      const box = figure.getBoundingClientRect();
      if (box.top < 80 || box.bottom > innerHeight - 12) scrollTo({ top: scrollY + box.top - 80,
        behavior: motion.matches ? "auto" : "smooth" });
      controls(); schedule();
    }
    function seek() {
      clearTimeout(timer); running = false; index = Number(position.value); begun = index !== 0;
      remaining = frameDuration(scene.frames[index]); render();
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
    document.addEventListener("visibilitychange", visibility);
    motion.addEventListener("change", motionChanged);
    visibility(); render();
    dispose.push(() => {
      clearTimeout(timer); running = false; renderId += 1; cancelMotion(); viewport.disconnect(); size.disconnect();
      play.removeEventListener("click", toggle); position.removeEventListener("input", seek);
      document.removeEventListener("visibilitychange", visibility);
      motion.removeEventListener("change", motionChanged);
    });
  }
  return () => dispose.forEach(stop => stop());
}
