// The runtime lessons' films keep the contracts of the code they show: what a request carries, who runs a
// tool call, when a streamed call may run, what a hook may change, and when structured output is published.
import assert from "node:assert/strict";
import test from "node:test";
import { events } from "../book/learn/films.mjs";

const run = (id, settings = {}) => events(id, settings).events;
const labels = (segments) => segments.map((s) => s.label);
const index = (list, test) => {
  const at = list.findIndex(test);
  assert.ok(at >= 0, `no event matches ${test}`);
  return at;
};

test("the messages film sends only what the app puts in the request", () => {
  for (const history of [true, false]) {
    const all = run("messages", { history });
    const posts = all.filter((e) => e.label.startsWith("chat("));
    assert.equal(posts.length, 2);
    // A request is built from the app's own list, and only from what that list has recorded.
    for (const post of posts) {
      const kept = post.bars.kept.filter((m) => !m.pending).map((m) => m.label);
      assert.ok(post.bars.request.length > 0);
      assert.ok(labels(post.bars.request).every((label) => kept.includes(label)), post.label);
    }
    // Between the two calls nothing is held anywhere but the app's list.
    for (const e of all.filter((e) => e.phase === 1)) assert.deepEqual(e.bars.request, []);
    assert.equal(all.at(-1).bars.kept.length, 4, "the app keeps the same list either way");
  }
  const full = run("messages", { history: true });
  const [, second] = full.filter((e) => e.label.startsWith("chat("));
  assert.deepEqual(labels(second.bars.request), labels(second.bars.kept));
  assert.equal(second.bars.request[0].label, "my name is Ada");
  assert.ok(full.some((e) => e.actor === "model" && e.seen && e.label.includes("Ada")));
  assert.ok(!full.some((e) => e.skipped && e.actor === "model" && e.label.includes("Ada")));
  assert.equal(full.at(-1).counter.value, "3 / 4");

  const alone = run("messages", { history: false });
  const [, last] = alone.filter((e) => e.label.startsWith("chat("));
  assert.deepEqual(labels(last.bars.request), ["what is my name?"]);
  assert.ok(labels(last.bars.kept).includes("my name is Ada"), "the fact is kept but not sent");
  assert.ok(alone.some((e) => e.skipped && e.actor === "model" && e.label.includes("My name is Ada")));
  assert.ok(alone.some((e) => e.actor === "model" && e.seen && e.label.includes("don't know")));
  assert.equal(alone.at(-1).counter.value, "1 / 4");
});

test("the tools film runs a handler only after the registry resolves and decodes the call", () => {
  const handled = (all) => all.filter((e) => e.actor === "tool" && !e.skipped);
  const proposal = (all) => all.find((e) => e.label.startsWith("tool_calls:"));

  const valid = run("tools", { call: "valid" });
  assert.equal(handled(valid).length, 1);
  const handler = valid.indexOf(handled(valid)[0]);
  for (const step of ["in _tools", "json.loads", "check →"]) assert.ok(index(valid, (e) => e.label.includes(step)) < handler, step);
  assert.deepEqual(labels(valid.at(-1).bars.steps), ["resolve add", "json.loads", "check", "add(2, 3)", "tool msg"]);
  assert.equal(valid.at(-1).counter.value, "1 / 1");

  // A proposal waits, unanswered, until its tool message exists; a rejected call is answered all the same.
  for (const call of ["valid", "json"]) {
    const all = run("tools", { call });
    const proposed = all.indexOf(proposal(all));
    const answered = index(all, (e) => e.label.startsWith("tool message"));
    all.slice(proposed).forEach((e, i) => {
      assert.equal(Boolean(e.bars.conversation[1].pending), proposed + i < answered, `${call}: ${e.label}`);
    });
  }

  const json = run("tools", { call: "json" });
  assert.equal(handled(json).length, 0);
  assert.ok(json.some((e) => e.skipped && e.actor === "tool"));
  assert.ok(json.some((e) => e.label === "ToolExecution(ran=False, failed=True)"));
  assert.ok(labels(json.at(-1).bars.steps).includes("not JSON"));
  assert.ok(!labels(json.at(-1).bars.steps).includes("add(2, 3)"));
  assert.ok(json.at(-1).bars.conversation.some((m) => m.actor === "error"), "the error is recorded as the result");

  // With no executor the same proposal does nothing, and a session will not store it unanswered.
  const ignored = run("tools", { call: "ignored" });
  assert.equal(proposal(ignored).label, proposal(valid).label);
  assert.equal(handled(ignored).length, 0);
  assert.ok(ignored.find((e) => e.label.startsWith("tools.execute(call)")).skipped);
  assert.ok(!ignored.some((e) => e.label.startsWith("execute(call)")));
  assert.deepEqual(ignored.at(-1).bars.steps, []);
  assert.ok(ignored.at(-1).bars.conversation.at(-1).pending);
  assert.ok(ignored.at(-1).actor === "error" && ignored.at(-1).label.includes("unfinished tool calls"));
  assert.equal(ignored.at(-1).counter.value, "0 / 1");
});

test("the stream film runs a call only after a complete, normal response, and records it before reporting it", () => {
  const full = run("stream", { end: "tool_calls" });
  const order = [
    (e) => e.label === "data: [DONE]",
    (e) => e.label.startsWith("check_tool_calls"),
    (e) => e.label.startsWith("_check_response"),
    (e) => e.label.includes('"type": "tool_call"'),
    (e) => e.actor === "tool" && !e.skipped,
    (e) => e.label.startsWith("add_items([assistant, tool])"),
    (e) => e.label.includes('"type": "tool_result"'),
  ].map((match) => index(full, match));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  // Until the batch is recorded, the response is only pieces: shown, perhaps, but not in history.
  const recorded = order[5];
  for (const e of full.slice(0, recorded)) {
    assert.equal(e.bars.history.length, 1, e.label);
    assert.ok(e.bars.response.every((s) => s.pending), e.label);
  }
  assert.ok(full.slice(0, recorded).some((e) => e.seen && e.label.includes('"content"')), "text is printed before it is recorded");
  assert.ok(full[recorded].bars.response.every((s) => !s.pending));
  assert.equal(full.at(-1).bars.history.length, 4);

  for (const end of ["length", "cut"]) {
    const all = run("stream", { end });
    assert.ok(all.some((e) => e.seen && e.label.includes('"content"')), `${end}: text was printed`);
    assert.ok(!all.some((e) => e.actor === "tool" && !e.skipped), `${end}: no handler ran`);
    assert.ok(all.some((e) => e.actor === "tool" && e.skipped));
    assert.ok(!all.some((e) => e.label.includes('"type": "tool_call"')), `${end}: no call was announced`);
    assert.equal(all.at(-1).bars.history.length, 1, `${end}: only the question is recorded`);
    assert.ok(all.at(-1).bars.response.every((s) => s.pending));
  }
  const length = run("stream", { end: "length" });
  assert.ok(length.some((e) => e.actor === "error" && e.label === "AgentError: model did not finish normally: length"));
  assert.ok(labels(length.at(-1).bars.response).includes(' "b": 3}'), "the arguments were complete, and still nothing ran");
  const cut = run("stream", { end: "cut" });
  assert.ok(cut.some((e) => e.actor === "error" && e.label.startsWith("APIConnectionError")));
  assert.ok(!cut.some((e) => e.label === "data: [DONE]"));
  assert.equal(cut.at(-1).bars.response.at(-1).label, '{"a": 2,');
  assert.ok(cut.some((e) => e.label.startsWith("no retry")));
});

test("the context film narrows each request, never the registry or the stored session", () => {
  const offers = (e) => labels(e.bars.request).filter((label) => label.endsWith("_file"));
  for (const role of ["viewer", "editor", "none"]) {
    for (const e of run("context", { role })) {
      assert.ok(e.bars.stored.every((s) => s.actor !== "runtime" && !s.label.endsWith("_file")), `${role}: ${e.label}`);
      assert.ok(!labels(e.bars.stored).some((label) => /viewer|editor|Ada|Bo\b/.test(label)), `${role}: no role stored`);
    }
  }
  const ada = run("context", { role: "viewer" });
  const posts = ada.filter((e) => e.label.startsWith("POST"));
  assert.ok(posts.length > 0);
  for (const post of posts) assert.deepEqual(offers(post), ["read_file"]);
  // Every request starts from the full registry; the hook's narrowing does not carry over.
  const rebuilt = index(ada, (e) => e.label.startsWith("request #2"));
  assert.deepEqual(offers(ada[rebuilt]), ["read_file", "write_file"]);
  assert.deepEqual(offers(ada[rebuilt + 1]), ["read_file"]);
  assert.ok(ada.some((e) => e.actor === "error" && e.label.includes("unknown tool")));
  assert.ok(ada.some((e) => e.skipped && e.actor === "tool" && e.label.startsWith("write_file")));
  assert.equal(ada.at(-1).bars.stored.at(-2).label, "unknown tool");

  const bo = run("context", { role: "editor" });
  for (const post of bo.filter((e) => e.label.startsWith("POST"))) assert.deepEqual(offers(post), ["read_file", "write_file"]);
  assert.ok(bo.some((e) => e.actor === "tool" && !e.skipped && e.label.startsWith("write_file")));
  assert.equal(bo.at(-1).bars.stored.length, ada.at(-1).bars.stored.length);

  const nobody = run("context", { role: "none" });
  assert.ok(nobody.some((e) => e.actor === "error" && e.label.includes("TypeError")));
  assert.ok(nobody.find((e) => e.label.startsWith("POST")).skipped);
  assert.ok(!nobody.some((e) => e.actor === "model" && !e.skipped));
  assert.equal(nobody.at(-1).bars.stored.length, 1);
  assert.deepEqual(nobody.at(-1).bars.request, []);
});

test("the output film publishes output only after every check, and keeps every rejected answer", () => {
  for (const maxTurns of [1, 2, 3]) {
    const all = run("output", { maxTurns });
    const where = `max_turns=${maxTurns}`;
    assert.equal(all.filter((e) => e.label.startsWith("request #")).length, maxTurns, where);
    // A request never goes out with an unrecorded answer in its history.
    for (const e of all.filter((e) => e.label.startsWith("request #"))) assert.ok(e.bars.history.every((m) => !m.pending), where);
    // Every rejected answer stays, followed by the notice that says what was wrong.
    const history = all.at(-1).bars.history;
    history.forEach((m, i) => {
      if (m.actor === "model" && i < history.length - 1) assert.equal(history[i + 1].label, "notice", where);
    });
    const published = all.findIndex((e) => e.label.startsWith("run.output ="));
    for (const e of all.slice(0, published < 0 ? all.length : published)) assert.ok(e.counter.detail.includes("None"), where);
    if (maxTurns < 3) {
      assert.equal(published, -1, where);
      const raised = index(all, (e) => e.actor === "error" && e.label.includes("MaxTurnsExceeded"));
      assert.ok(all[raised - 1].label.startsWith("commit · assistant + notice"), `${where}: recorded before raising`);
      assert.equal(history.length, 1 + 2 * maxTurns, where);
    } else {
      const checks = all[published - 1].bars.checks;
      assert.equal(checks.reduce((total, s) => total + s.size, 0), 4);
      assert.ok(checks.every((s) => s.actor !== "error"));
      assert.ok(all.at(-1).counter.detail.includes("{name, role}"));
      assert.equal(history.filter((m) => m.label === "notice").length, 2);
      assert.equal(history.length, 6);
    }
  }
  // Valid JSON gets further through the checks than prose, and still fails.
  const two = run("output", { maxTurns: 2 });
  const failures = two.filter((e) => e.actor === "error" && e.tag === "check");
  assert.deepEqual(failures.map((e) => labels(e.bars.checks)), [["not JSON"], ["JSON object", "required"]]);
});
