import { mark } from "./marks.mjs";
import { emphasis } from "./text.mjs";

// One pass of the Agent Loop, as The Agent Loop draws it: the steps of Loop.run in order, each with the part that
// does it (none for the check). Both that lesson's figure and the strip under a later lesson's heading draw these.
export const LOOP_STEPS = [
  { id: "request", part: "loop", name: "Build the request" },
  { id: "model", part: "client", name: "Ask the model" },
  { id: "check", part: "", name: "Any tool calls?" },
  { id: "run", part: "tools", name: "Run the calls" },
  { id: "add", part: "loop", name: "Add to messages" },
];
// The places a lesson can light, beyond the steps themselves: a part of the request, the check's way out with the
// answer, and a check on a call before it runs. Each belongs to a step, which the strip lights with it.
export const LOOP_PLACES = { system: "request", tools: "request", messages: "request", answer: "check", gate: "run" };
const FAMILY = { loop: "runs", client: "reach", tools: "reach" };

const escape = (value) => String(value).replace(/[&<>"']/g,
  (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

// Where a lesson acts in one pass: its `pass` names the places it lights (`at`), the word on a gate it lights, and
// one sentence that names the step in bold. The strip draws every step, quiet, and lights those; the sentence says
// it in words, so the strip itself is hidden from assistive technology. "" for a lesson with no `pass`.
export function loopMap(lesson) {
  const pass = lesson.pass;
  if (!pass) return "";
  const lit = new Set(pass.at.map((place) => LOOP_PLACES[place] ?? place));
  const parts = pass.at.filter((place) => LOOP_PLACES[place] === "request");
  const step = ({ id, part, name }) => {
    const on = lit.has(id) ? " is-lit" : "";
    if (id === "check") return `<span class="loop-map-step is-check${on}"><small class="loop-map-exit${
      pass.at.includes("answer") ? " is-lit" : ""}">answer</small>${escape(name)}</span>`;
    const gate = id === "run" && pass.at.includes("gate")
      ? `<span class="loop-map-gate is-lit">${escape(pass.gate)}</span>` : "";
    const chips = id === "request" ? parts.map((one) => `<i class="loop-map-part">${escape(one)}</i>`).join("") : "";
    const box = `<span class="loop-map-step c-${FAMILY[part]}${on}">${mark(part, 14)}${escape(name)}${chips}</span>`;
    // A gate and the step it guards are one item, so a wrapped strip never parts them.
    return gate ? `<span class="loop-map-guarded">${gate}${box}</span>` : box;
  };
  return `<div class="loop-map"><div class="loop-map-strip" aria-hidden="true">${LOOP_STEPS.map(step).join("")}</div>
    <p class="loop-map-caption">${emphasis(pass.text)}</p></div>`;
}
