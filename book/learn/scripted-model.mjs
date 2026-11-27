// The book's model for the first and the streaming lessons: a script, not a provider. It answers each preset message with a reply written in
// advance, shaped by the request's own fields as a provider would shape it: the system prompt, JSON mode, the
// offered tools, stop sequences and max_tokens. A token here is one word with the space after it, so the counts
// are simple to check by eye; in the tool definitions, which are JSON with no spaces, each word and each run of
// marks is one. Nothing leaves the page.

// Milliseconds between two stream chunks by default, and the words each chunk carries.
const PACE = 140;
const WORDS = 2;

// The replies, by preset message: what the script says with and without a one-sentence rule, and with JSON mode on.
const REPLIES = {
  http: {
    text: "An HTTP request is a message a client sends to a server: a method such as GET or POST, a path, headers and "
      + "sometimes a body. The server answers with a response that carries a status code, its own headers and usually "
      + "a body.",
    short: "An HTTP request is a message a client sends to a server, naming a method, a path, headers and an optional body.",
  },
  add: { text: "2 + 3 = 5.", short: "5.", call: { name: "add", arguments: '{"a": 2, "b": 3}' } },
  // The streaming lesson's reply says something before its call, so text and arguments arrive in one stream.
  compute: { text: "Let me add those.", short: "Let me add those.", say: true, call: { name: "add", arguments: '{"a": 2, "b": 3}' } },
  json: {
    text: 'Here is the object:\n\n{"country": "France", "capital": "Paris"}',
    short: 'Here is the object: {"country": "France", "capital": "Paris"}',
    json: '{"country": "France", "capital": "Paris"}',
  },
};

/** The messages a reader can send, in the order the page offers them. */
export const MESSAGES = [
  { id: "http", text: "Explain what an HTTP request is in two sentences." },
  { id: "add", text: "What is 2 + 3?" },
  { id: "json", text: "Return a JSON object with the name and capital of France." },
];

// Messages the script answers that the first lesson does not offer: the streaming lesson's.
const OTHER = [{ id: "compute", text: "Compute 2 + 3." }];

/** The headers the page shows. The key is a placeholder: this page never holds one. */
export const HEADERS = { "Content-Type": "application/json", Authorization: "Bearer <your API key>" };

const tokens = (text) => text.match(/\S+\s*|\s+/g) || [];
const words = (value) => tokens(typeof value === "string" ? value : JSON.stringify(value)).length;
// A tool definition counted by its pieces: each word of its JSON and each run of marks between words.
export const pieces = (value) => (JSON.stringify(value).match(/\w+|[^\w\s]+/g) || []).length;

/**
 * The scripted model's whole reply to a request body: { content, call, finish, usage }. `call` is the add call when
 * the add tool is offered for the addition, else null. `finish` is "length" when max_tokens cut the reply, "stop"
 * when it ended or met a stop sequence, and "tool_calls" when it ends with a call.
 */
export function scriptedReply(body) {
  const user = body.messages.at(-1).content;
  const known = [...MESSAGES, ...OTHER].find((m) => m.text === user);
  if (!known) throw new Error(`The scripted model has no reply for ${JSON.stringify(user)}.`);
  const reply = REPLIES[known.id];
  const oneSentence = body.messages.some((m) => m.role === "system");
  const offered = (body.tools || []).some((tool) => tool.function?.name === reply.call?.name);
  let content = body.response_format && reply.json ? reply.json : oneSentence ? reply.short : reply.text;
  let call = offered ? reply.call : null;
  if (call && !reply.say) content = "";
  let finish = call ? "tool_calls" : "stop";
  for (const stop of body.stop || []) {
    const at = content.indexOf(stop);
    if (at !== -1) content = content.slice(0, at);
  }
  // max_tokens counts every generated token: the text first, then the call's name and its arguments.
  const text = tokens(content);
  const args = call ? tokens(call.arguments) : [];
  const generated = text.length + (call ? 1 + args.length : 0);
  if (body.max_tokens !== undefined && generated > body.max_tokens) {
    let left = body.max_tokens;
    content = text.slice(0, left).join("");
    left -= Math.min(left, text.length);
    call = call && left ? { ...call, arguments: args.slice(0, left - 1).join("") } : null;
    finish = "length";
  }
  const prompt = body.messages.reduce((sum, m) => sum + words(m.content), 0) + (body.tools ? pieces(body.tools) : 0);
  const completion = tokens(content).length + (call ? 1 + tokens(call.arguments).length : 0);
  return { content, call, finish, usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion } };
}

const id = "chatcmpl-scripted";

/**
 * What the page receives for one send, in order, as [milliseconds to wait, event]: the request it would dispatch,
 * then either the stream's lines or one JSON body, the HTTP outcome and the end. `pace` is the wait before each
 * stream line; a whole body arrives when the same reply streamed would have finished.
 */
export function scriptedEvents(body, { pace = PACE } = {}) {
  const { content, call, finish, usage } = scriptedReply(body);
  const events = [[0, { type: "request", method: "POST", url: "/chat/completions", body, headers: HEADERS }]];
  if (!body.stream) {
    const message = { role: "assistant", content: call && !content ? null : content,
      ...(call ? { tool_calls: [{ id: "call_1", type: "function", function: call }] } : {}) };
    const data = { id, object: "chat.completion", model: body.model, choices: [{ index: 0, message, finish_reason: finish }], usage };
    const streamed = scriptedEvents({ ...body, stream: true, stream_options: { include_usage: true } }, { pace });
    const pause = streamed.reduce((sum, [wait]) => sum + wait, 0);
    return [...events, [pause, { type: "raw", text: JSON.stringify(data) }], [0, { type: "http", status: 200, outcome: "complete" }],
      [0, { type: "done" }]];
  }
  const chunk = (delta, finishReason = null) => ({ id, object: "chat.completion.chunk", model: body.model,
    choices: [{ index: 0, delta, finish_reason: finishReason }] });
  const sse = (data) => [[pace, { type: "sse", text: `data: ${typeof data === "string" ? data : JSON.stringify(data)}` }],
    [0, { type: "sse", text: "" }]];
  events.push([pace, { type: "http", status: 200, outcome: "streaming" }], ...sse(chunk({ role: "assistant", content: "" })));
  const text = tokens(content);
  for (let at = 0; at < text.length; at += WORDS) events.push(...sse(chunk({ content: text.slice(at, at + WORDS).join("") })));
  if (call) {
    events.push(...sse(chunk({ tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: call.name, arguments: "" } }] })));
    const args = tokens(call.arguments);
    for (let at = 0; at < args.length; at += WORDS) {
      events.push(...sse(chunk({ tool_calls: [{ index: 0, function: { arguments: args.slice(at, at + WORDS).join("") } }] })));
    }
  }
  events.push(...sse(chunk({}, finish)));
  if (body.stream_options?.include_usage) events.push(...sse({ id, object: "chat.completion.chunk", model: body.model, choices: [], usage }));
  return [...events, ...sse("[DONE]"), [0, { type: "done" }]];
}
