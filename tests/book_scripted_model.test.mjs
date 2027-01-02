import assert from "node:assert/strict";
import test from "node:test";

import { acceptResponse, emptyResult, initial, readSSE, requestBody } from "../book/learn/request-model.mjs";
import { HEADERS, MESSAGES, scriptedEvents, scriptedReply } from "../book/learn/scripted-model.mjs";

// The result the first lesson's panel assembles from the scripted model's events, read as the panel reads them.
function assembled(body) {
  const result = emptyResult();
  let sse = "";
  for (const [, event] of scriptedEvents(body)) {
    if (event.type === "raw") acceptResponse(result, JSON.parse(event.text));
    if (event.type !== "sse") continue;
    if (event.text) sse += event.text + "\n";
    else { const data = readSSE(sse); if (data) acceptResponse(result, data); sse = ""; }
  }
  return result;
}
const body = (changes) => requestBody({ ...initial, ...changes });
const [sky, add, json] = MESSAGES.map((m) => m.text);

test("every preset message has a reply, and the panel's first message is one of them", () => {
  assert.ok(MESSAGES.some((m) => m.text === initial.message));
  for (const message of MESSAGES) {
    const reply = scriptedReply(body({ message: message.text }));
    assert.ok(reply.content.length > 0, message.id);
    assert.equal(reply.finish, "stop", message.id);
  }
});

test("a stream and a whole body assemble the same reply, usage included", () => {
  for (const changes of [{}, { message: add, toolsOn: true }, { limit: 5 }, { message: json, json: true }]) {
    const streamed = assembled(body({ ...changes, stream: true }));
    const whole = assembled(body({ ...changes, stream: false }));
    assert.equal(streamed.content, whole.content, JSON.stringify(changes));
    assert.deepEqual(streamed.calls, whole.calls, JSON.stringify(changes));
    assert.equal(streamed.finish, whole.finish, JSON.stringify(changes));
    assert.deepEqual(streamed.usage, whole.usage, JSON.stringify(changes));
  }
});

test("the request's fields shape the reply as a provider's would", () => {
  // A system prompt asks for one sentence.
  assert.ok(scriptedReply(body({ systemOn: true })).content.length < scriptedReply(body({})).content.length);
  // An offered tool turns the addition into a call; the answer then has no text.
  const call = scriptedReply(body({ message: add, toolsOn: true }));
  assert.equal(call.finish, "tool_calls");
  assert.equal(call.content, "");
  assert.deepEqual(JSON.parse(call.call.arguments), { a: 2, b: 3 });
  assert.equal(scriptedReply(body({ message: sky, toolsOn: true })).call, null, "no call when the tool does not fit");
  // JSON mode returns the object alone.
  assert.deepEqual(JSON.parse(scriptedReply(body({ message: json, json: true })).content), { country: "France", capital: "Paris" });
  assert.throws(() => JSON.parse(scriptedReply(body({ message: json })).content));
  // A stop sequence ends the text before it.
  assert.equal(scriptedReply(body({ stopOn: true, stop: "scatter" })).content, "Sunlight is a mix of all colors, and the molecules of the air ");
});

test("max_tokens cuts the reply at that many tokens and ends it with length", () => {
  const cut = scriptedReply(body({ limit: 4 }));
  assert.equal(cut.finish, "length");
  assert.equal(cut.content, "Sunlight is a mix ");
  assert.equal(cut.usage.completion_tokens, 4);
  // The cut can fall inside a call's arguments: the text that arrives is not JSON yet.
  const partial = scriptedReply(body({ message: add, toolsOn: true, limit: 3 }));
  assert.equal(partial.finish, "length");
  assert.throws(() => JSON.parse(partial.call.arguments));
  assert.equal(scriptedReply(body({ limitOn: false })).finish, "stop");
});

test("nothing is sent: the request event carries the body and a placeholder key", () => {
  const sent = body({});
  const [first] = scriptedEvents(sent).map(([, event]) => event);
  assert.equal(first.type, "request");
  assert.deepEqual(first.body, sent);
  assert.deepEqual(first.headers, HEADERS);
  assert.match(first.headers.Authorization, /<your API key>/);
  const kinds = (stream) => [...new Set(scriptedEvents(body({ stream })).map(([, event]) => event.type))];
  assert.deepEqual(kinds(true), ["request", "http", "sse", "done"]);
  assert.deepEqual(kinds(false), ["request", "raw", "http", "done"]);
  assert.equal(scriptedEvents(body({ stream: true })).filter(([, e]) => e.type === "sse" && e.text).at(-1)[1].text, "data: [DONE]");
});
