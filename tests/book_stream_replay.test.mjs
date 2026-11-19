import assert from "node:assert/strict";
import test from "node:test";

import { acceptResponse, emptyResult, readSSE } from "../book/learn/request-model.mjs";
import { answer, replay, replayRequest, streamReplayMarkup } from "../book/learn/stream-replay.mjs";

// The answer after each piece of the response, as the panel assembles it.
function answers(stream) {
  const result = emptyResult();
  const seen = [];
  let sse = "";
  for (const [, event] of replay(stream)) {
    if (event.type === "raw") seen.push(structuredClone(answer(acceptResponse(result, JSON.parse(event.text)))));
    if (event.type !== "sse") continue;
    if (event.text) sse += event.text + "\n";
    else {
      const data = readSSE(sse);
      if (data) seen.push(structuredClone(answer(acceptResponse(result, data))));
      sse = "";
    }
  }
  return seen;
}
const parses = (text) => { try { JSON.parse(text); return true; } catch { return false; } };

test("a replayed stream assembles the answer a response without a stream carries whole", () => {
  const streamed = answers(true);
  const whole = answers(false);
  assert.equal(whole.length, 1);
  assert.deepEqual(streamed.at(-1), whole[0]);
  assert.equal(whole[0].finish_reason, "tool_calls");
  assert.equal(whole[0].message.content, "Let me add those.");
});

test("the text is whole before the call starts, and the arguments parse before the response has finished", () => {
  const streamed = answers(true);
  const firstCall = streamed.findIndex((a) => a.message.tool_calls);
  assert.equal(streamed[firstCall - 1].message.content, "Let me add those.");
  assert.ok(streamed.slice(0, firstCall).every((a) => !("tool_calls" in a.message)));
  const args = streamed.map((a) => a.message.tool_calls?.[0].function.arguments);
  const complete = args.findIndex((text) => text !== undefined && parses(text) && text !== "");
  const finished = streamed.findIndex((a) => a.finish_reason);
  // The moment the lesson is about: complete arguments, and still no finish_reason.
  assert.ok(complete > firstCall && complete < finished);
  assert.equal(streamed[complete].finish_reason, null);
  assert.deepEqual(JSON.parse(args[complete]), { a: 2, b: 3 });
  assert.ok(!parses(args[complete - 1]), "the fragment before it is not JSON yet");
});

test("the replay sends the events the first lesson's panel receives, in its order", () => {
  const kinds = (stream) => replay(stream).map(([, event]) => event.type);
  const streamed = replay(true);
  assert.deepEqual([...new Set(kinds(true))], ["request", "http", "sse", "done"]);
  assert.deepEqual(kinds(false), ["request", "raw", "http", "done"]);
  assert.equal(streamed.filter(([, e]) => e.type === "sse" && e.text).at(-1)[1].text, "data: [DONE]");
  // Every wait is long enough to read a line, and the two modes take about as long.
  const total = (stream) => replay(stream).reduce((sum, [wait]) => sum + wait, 0);
  assert.ok(streamed.filter(([, e]) => e.type === "sse" && e.text.startsWith("data: {")).every(([wait]) => wait >= 500));
  assert.ok(Math.abs(total(true) - total(false)) <= 1000);
});

test("the request and the panel are the first lesson's, with the stream switch", () => {
  const on = replayRequest(true);
  const off = replayRequest(false);
  assert.equal(on.stream, true);
  assert.deepEqual(on.stream_options, { include_usage: true });
  assert.equal(off.stream, false);
  assert.ok(!("stream_options" in off));
  assert.equal(on.messages.at(-1).content, "Compute 2 + 3.");
  assert.equal(on.tools[0].function.name, "add");
  const markup = streamReplayMarkup();
  for (const view of ["request", "raw", "events"]) assert.ok(markup.includes(`data-view="${view}"`), view);
  assert.ok(markup.includes('id="answer"') && markup.includes('role="switch"'));
  assert.ok(!markup.includes("player-chip"), "the panel has no actor chips");
  assert.ok(markup.includes("no request leaves this page."));
});
