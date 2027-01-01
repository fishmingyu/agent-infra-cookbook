// Pure request construction and response projection. No network or stored history.
// The message and the system prompt are presets: the scripted model has a reply written for each. The first lesson
// sends a whole response, as Raw response then shows it; streaming is the lesson of its own it can be tried before.
export const initial = {
  model: "your-model", message: "Explain what an HTTP request is in two sentences.",
  stream: false, systemOn: false, system: "Answer in one sentence.",
  limitOn: true, limit: 1024, temperatureOn: false, temperature: 0.7, topPOn: false, topP: 1,
  json: false, toolsOn: false, stopOn: false, stop: "END",
  tools: JSON.stringify([{ type: "function", function: { name: "add", description: "Add two numbers.",
    parameters: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } },
      required: ["a", "b"], additionalProperties: false } } }], null, 2),
};
// Drafts remain inspectable while the user is editing incomplete or invalid fields.
export function requestDraft(s) {
  const messages = [];
  if (s.systemOn) messages.push({ role: "system", content: s.system });
  messages.push({ role: "user", content: s.message });
  const body = { model: s.model.trim(), messages, stream: s.stream };
  if (s.stream) body.stream_options = { include_usage: true };
  if (s.limitOn) body.max_tokens = s.limit;
  if (s.temperatureOn) body.temperature = s.temperature;
  if (s.topPOn) body.top_p = s.topP;
  if (s.json) body.response_format = { type: "json_object" };
  if (s.toolsOn) {
    try { body.tools = JSON.parse(s.tools); } catch { body.tools = s.tools; }
    body.tool_choice = "auto";
  }
  if (s.stopOn) body.stop = s.stop.split("\n").filter(Boolean);
  return body;
}

export const JSON_MODE_PROBLEM =
  'JSON mode needs a JSON instruction in a sent message. For example: "Return a JSON object."';
// Where the form says what is wrong with a draft, once: JSON mode's problem under its switch, any other over Send.
export function problemShown(error) {
  const message = error?.message ?? "";
  return message === JSON_MODE_PROBLEM ? { json: message, form: "" } : { json: "", form: message };
}

// Only a validated body is sent to the scripted model.
export function requestBody(s) {
  if (!s.message.trim()) throw new Error("Choose a user message before sending.");
  const body = requestDraft(s);
  if (s.limitOn && (!Number.isInteger(s.limit) || s.limit < 1 || s.limit > 32768)) {
    throw new Error("Output limit must be 1–32768.");
  }
  const sampling = [[s.temperatureOn, s.temperature, "temperature", 2], [s.topPOn, s.topP, "top_p", 1]];
  for (const [on, value, key, max] of sampling) {
    if (on && (!Number.isFinite(value) || value < 0 || value > max)) {
      throw new Error(`${key} is outside its range.`);
    }
  }
  if (s.json && !body.messages.some(message => /json/i.test(message.content))) throw new Error(JSON_MODE_PROBLEM);
  if (s.toolsOn) {
    const tools = JSON.parse(s.tools);
    if (!Array.isArray(tools) || !tools.length) throw new Error("Tools must be a nonempty JSON array.");
  }
  if (s.stopOn && (!body.stop.length || body.stop.length > 4)) {
    throw new Error("Enter 1–4 stop sequences, one per line.");
  }
  return body;
}
/** A reply's token counts as the status bar shows them: "9 in · 44 out", or "—" before there are any. */
export const tokens = (usage) => usage?.prompt_tokens == null ? "—" : `${usage.prompt_tokens} in · ${usage.completion_tokens ?? "—"} out`;
/** An event's data as an Events row shows it: at most `limit` characters, and an ellipsis where it was cut. */
export const clipped = (text, limit = 160) => text.length > limit ? `${text.slice(0, limit - 1)}…` : text;

export function emptyResult() {
  return { content: "", reasoning: "", calls: [], usage: null, finish: null, model: null };
}
export function acceptResponse(result, data) {
  if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
  if (data.usage) result.usage = data.usage;
  if (data.model) result.model = data.model;
  const choice = data.choices?.[0];
  if (!choice) return result;
  const message = choice.delta || choice.message || {};
  result.content += message.content || "";
  result.reasoning += message.reasoning_content || message.reasoning || "";
  if (choice.finish_reason) result.finish = choice.finish_reason;
  for (const [position, call] of (message.tool_calls || []).entries()) {
    const index = call.index ?? position;
    const prev = result.calls[index] ||= { id: "", type: "function", function: { name: "", arguments: "" } };
    if (call.id) prev.id = call.id;
    prev.function.name += call.function?.name || "";
    prev.function.arguments += call.function?.arguments || "";
  }
  return result;
}
export function readSSE(event) {
  const data = event.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
  if (!data || data === "[DONE]") return null;
  return JSON.parse(data);
}

// The three fields of a response the lesson's table names, by their path: the reply, why the model stopped, and
// the tokens of the request and the reply; and the name Raw response gives each, on its first line.
export const NAMED_FIELDS = [["choices", 0, "message"], ["choices", 0, "finish_reason"], ["usage"]];
export const FIELD_MARKS = ["the reply", "why it stopped", "token counts"];
// The two fields of a request the table names first, and the name Raw request gives each, as Raw response names its
// three: the model to ask, and the conversation so far.
export const REQUEST_FIELDS = [["model"], ["messages"]];
export const REQUEST_MARKS = ["the model to ask", "the conversation so far"];
/**
 * A JSON value's lines as JSON.stringify(value, null, 2) writes them, each with `named`: whether it belongs to one of
 * the `fields` paths, so Raw response can mark the fields the table names; `starts`: whether it is the first line
 * of one, so two fields one under the other are marked apart; and `field`, on that first line, the index in `fields`
 * of the field it starts.
 */
export function jsonLines(value, fields = NAMED_FIELDS) {
  const lines = [];
  const within = (path) => fields.some((field) => field.every((step, i) => path[i] === step));
  const walk = (item, path, indent, key, last) => {
    const head = indent + (key === null ? "" : `${JSON.stringify(key)}: `), comma = last ? "" : ",";
    const named = within(path);
    const field = fields.findIndex((one) => one.length === path.length && one.every((step, i) => path[i] === step));
    const starts = field >= 0;
    const entries = item && typeof item === "object" ? Object.entries(item) : [];
    const opens = starts ? { field } : {};
    if (!entries.length) {
      lines.push({ text: head + JSON.stringify(item) + comma, named, starts, ...opens });
      return;
    }
    const array = Array.isArray(item);
    lines.push({ text: head + (array ? "[" : "{"), named, starts, ...opens });
    entries.forEach(([name, child], i) => walk(child, [...path, array ? i : name], `${indent}  `, array ? null : name,
      i === entries.length - 1));
    lines.push({ text: indent + (array ? "]" : "}") + comma, named, starts: false });
  };
  walk(value, [], "", null, true);
  return lines;
}
