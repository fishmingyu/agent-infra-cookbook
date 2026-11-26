// The runtime lessons' films keep the contracts of the code they show: what a request carries, who runs a
// tool call, when a streamed call may run, what a hook may change, and when structured output is published.
import assert from "node:assert/strict";
import test from "node:test";
import { events, films } from "../book/learn/films.mjs";
import { toolsStep } from "../book/learn/tools-walkthrough.mjs";

const run = (id, settings = {}) => events(id, settings).events;
const labels = (segments) => segments.map((s) => s.label);
const index = (list, test) => {
  const at = list.findIndex(test);
  assert.ok(at >= 0, `no event matches ${test}`);
  return at;
};

test("the tool walkthrough keeps a proposed call separate from its correlated execution result", () => {
  const states = [0, 1, 2, 3].map(toolsStep);
  assert.deepEqual(states.map(s => s.name), ["Define the tool", "Send the request", "Receive a call", "Return the result"]);
  for (const state of states.slice(0, 3)) assert.equal(state.result, null);
  const text = state => state.panes.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"');
  // The first stage shows no code: three functions by name, and for each what Tools holds, a name, what it is
  // for and its parameters. The definition beside them is the first one's.
  for (const name of ["read_file", "add", "web_search"]) assert.equal(text(states[0]).split(name).length - 1 >= 2, true, name);
  assert.match(text(states[0]), /Read the text of a local file\.[\s\S]*path: string/);
  assert.ok(!/def |import |ToolRegistry|kept by|sent to the model/.test(text(states[0])));
  // A tool's name, what it is for and its parameters each sit in a box of one colour, on all three cards and
  // around the lines of the definition that say the same thing: one line, one line, and the whole parameters block.
  // The definition shown is the first in its pane; the others under it are unseen.
  const seen = states[0].panes.split('<div class="is-unseen"')[0];
  const boxes = (tone) => [...seen.matchAll(new RegExp(`class="([^"]*tw-part ${tone}[^"]*)"`, "g"))].map((m) => m[1]);
  for (const tone of ["is-name", "is-does", "is-takes"]) assert.equal(boxes(tone).filter((c) => !c.includes("tw-code-line")).length, 3, tone);
  const lines = (tone) => boxes(tone).filter((c) => c.includes("tw-code-line"));
  assert.deepEqual(["is-name", "is-does", "is-takes"].map((tone) => lines(tone).length), [1, 1, 5]);
  for (const tone of ["is-name", "is-does", "is-takes"]) {
    assert.ok(lines(tone)[0].includes("is-first") && lines(tone).at(-1).includes("is-last"), tone);
  }
  assert.ok(!states[1].panes.includes("tw-part"), "only the stage that sets the card beside the definition boxes them");
  // Each card is a button; picking one shows that tool's definition, boxed the same way, and later stages still
  // follow read_file.
  assert.equal((states[0].panes.match(/data-tw-tool="/g) || []).length, 6);
  for (const [tool, takes] of [["add", ["a", "b"]], ["web_search", ["query"]]]) {
    const picked = toolsStep(0, tool);
    // The definition shown comes first; every other is laid unseen under it, so the pane keeps one height.
    const [seen, ...unseen] = picked.panes.split("Tool definition")[1].split('<div class="is-unseen" aria-hidden="true">');
    const shown = text({ panes: seen });
    assert.equal(unseen.length, 2, tool);
    assert.match(shown, new RegExp(`"name": "${tool}"`), tool);
    for (const name of takes) assert.match(shown, new RegExp(`"${name}": \\{ "type"`), `${tool}.${name}`);
    assert.match(picked.panes, new RegExp(`class="tw-card is-picked" type="button" data-tw-tool="${tool}" aria-pressed="true"`));
    assert.match(toolsStep(1, tool).panes, /read_file/);
  }
  assert.match(text(states[1]), /"system"/);
  assert.match(text(states[1]), /"user"/);
  assert.match(text(states[2]), /"call_1"/);
  assert.match(text(states[2]), /Nothing|Function calls run: 0/);
  assert.deepEqual(states[3].result, {
    role: "tool", tool_call_id: "call_1", content: "Team sync: Thursday at 10:00.",
  });
  assert.match(text(states[3]), /Function calls run: 1/);
  assert.match(text(states[3]), /"tool_call_id": "call_1"/);
  assert.equal(toolsStep(2).result, null, "returning to a proposal does not retain an execution result");
});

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
    assert.deepEqual(all.find((e) => e.label === '"What is my name?"').bars.request, []);
    // Every row under the model's name is a message it wrote.
    for (const e of all.filter((e) => e.actor === "model")) assert.ok(e.seen && !e.skipped, e.label);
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
  assert.ok(alone.some((e) => e.skipped && e.actor === "runtime" && e.label.includes("My name is Ada")));
  assert.ok(alone.some((e) => e.actor === "model" && e.seen && e.label.includes("don't know")));
  assert.equal(alone.at(-1).counter.value, "1 / 4");
});

test("the system film puts one rule in front of each request and never in the session", () => {
  const all = run("system");
  const posts = all.filter((e) => e.label.startsWith("chat("));
  assert.equal(posts.length, 2);
  for (const post of posts) {
    const [head, ...rest] = post.bars.request;
    assert.equal(head.actor, "session", "the rule is the first segment of the request");
    assert.equal(head.label, "one sentence");
    assert.equal(head.message.content, "Answer in one sentence.");
    assert.deepEqual(labels(rest), labels(post.bars.kept));
  }
  // The rule is never stored: no state of the session holds it.
  for (const e of all) assert.ok(e.bars.kept.every((m) => m.actor !== "session"), e.label);
  assert.equal(all.at(-1).bars.kept.length, 4);
  // The rule is set once, before the first question. No row and no line of the code sets it again, and the film
  // offers no setting: a lesson that compares nothing has none.
  assert.equal(all.filter((e) => e.label.startsWith("system = ")).length, 1);
  assert.equal(all.findIndex((e) => e.label.startsWith("system = ")), 0);
  assert.deepEqual(films.system.controls, []);
  assert.ok(!JSON.stringify(all).includes("French"));
  // A setting left over from an older link changes nothing.
  assert.deepEqual(run("system", { rule: "french" }).map((e) => e.label), all.map((e) => e.label));
});

test("the system film keeps the next request in view between turns", () => {
  const all = run("system");
  const between = index(all, (e) => e.label === "next request · not sent");
  assert.equal(all[between].view.title, "Next request preview");
  assert.equal(all[between].view.code[0], 'system = "Answer in one sentence."');
  // Once a request is visible, the between-turn transition never blanks it.
  for (const e of all.slice(2)) assert.ok(e.bars.request.length > 0, e.label);
  const sent = all.filter((e) => e.label.startsWith("chat("));
  for (const e of sent) {
    assert.equal(e.view.title, "Sent request");
    const shown = e.view.code.slice(2, -1).map((line) => JSON.parse(line.replace(/,$/, "")));
    assert.deepEqual(shown, e.bars.request.map((m) => m.message));
  }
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

test("the hooks film refuses the write outside drafts/ and never stores what before_request adds", () => {
  const at = (list, start) => index(list, (e) => e.label.startsWith(start));
  const guarded = run("hooks", { guard: true });
  const open = run("hooks", { guard: false });
  for (const [name, list] of [["guard", guarded], ["none", open]]) {
    // The session holds messages only: the line a hook adds to a request is in no stored entry.
    for (const e of list) assert.ok(!labels(e.bars.stored).some((label) => label.includes("Friday")), `${name}: ${e.label}`);
    assert.equal(list.at(-1).bars.stored.length, 5, name);
  }
  // before_request runs for every request, on a request rebuilt from the session.
  const adds = guarded.filter((e) => e.label.startsWith("before_request →"));
  assert.equal(adds.length, 2);
  for (const e of adds) assert.equal(labels(e.bars.request)[1], "Today is Friday.");
  assert.ok(!labels(guarded[at(guarded, "request #2")].bars.request).includes("Today is Friday."));
  // before_tool comes before the refusal, and a refused call has no handler row that ran.
  assert.ok(at(guarded, 'before_tool("write_file", {"path": "config.env"})') < at(guarded, "Refused:"));
  assert.ok(guarded.some((e) => e.skipped && e.actor === "tool" && e.label.includes("config.env")));
  assert.deepEqual(labels(guarded.at(-1).bars.log), ["write_file · refused", "write_file · ran"]);
  assert.equal(guarded.at(-1).counter.value, "1 / 2");
  // With no hook both writes run, nothing is logged and no hook row does anything.
  assert.equal(open.at(-1).counter.value, "2 / 2");
  assert.equal(open.at(-1).counter.over, true);
  assert.deepEqual(open.at(-1).bars.log, []);
  assert.ok(open.filter((e) => /^(before|after)_/.test(e.label)).every((e) => e.skipped));
});
test("the output film publishes output only after every check, and keeps every rejected answer", () => {
  // The schema's type for population decides which answer is the first to pass: the third, or the second.
  for (const [populationType, answers, value] of [
    ["number", 3, "68000000"],
    ["string", 2, '"68 million"'],
  ]) {
    const all = run("output", { populationType });
    const where = `population: ${populationType}`;
    assert.equal(all.filter((e) => e.label.startsWith("request #")).length, answers, where);
    // A request never goes out with an unrecorded answer in its history.
    for (const e of all.filter((e) => e.label.startsWith("request #"))) assert.ok(e.bars.history.every((m) => !m.pending), where);
    // Every rejected answer stays, followed by the notice that says what was wrong.
    const history = all.at(-1).bars.history;
    history.forEach((m, i) => {
      if (m.actor === "model" && i < history.length - 1) assert.equal(history[i + 1].label, "notice", where);
    });
    const published = index(all, (e) => e.label.startsWith("run.output ="));
    for (const e of all.slice(0, published)) assert.ok(e.counter.detail.includes("None"), where);
    assert.ok(all[published].label.endsWith(`"population": ${value}}`), where);
    const checks = all[published - 1].bars.checks;
    assert.equal(checks.reduce((total, s) => total + s.size, 0), 4);
    assert.ok(checks.every((s) => s.actor !== "error"));
    assert.ok(all.at(-1).counter.detail.startsWith("run.output set"), where);
    assert.equal(history.filter((m) => m.label === "notice").length, answers - 1, where);
    assert.equal(history.length, 2 * answers, where);
    assert.ok(!all.some((e) => e.label.includes("MaxTurnsExceeded")), where);
  }
  // Valid JSON with every field gets further through the checks than prose, and still fails on a value's type.
  const failures = run("output", { populationType: "number" }).filter((e) => e.actor === "error" && e.tag === "check");
  assert.deepEqual(failures.map((e) => labels(e.bars.checks)), [["not JSON"], ["JSON · object · required", "values"]]);
  assert.equal(failures[1].label, "_mismatch → $.population\nshould be number, not string");
  // A schema that asks for a string rejects only the prose.
  const loose = run("output", { populationType: "string" }).filter((e) => e.actor === "error" && e.tag === "check");
  assert.deepEqual(loose.map((e) => labels(e.bars.checks)), [["not JSON"]]);
});
