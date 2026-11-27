import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initial, requestDraft, requestBody, emptyResult, acceptResponse, readSSE, JSON_MODE_PROBLEM, problemShown }
  from "../book/learn/request-model.mjs";

test("disabled options are absent and every request has only its own input", () => {
  const body = requestBody({ ...initial });
  assert.deepEqual(body.messages, [{ role: "user", content: initial.message }]);
  assert.equal(body.stream_options.include_usage, true);
  for (const field of ["temperature", "top_p", "response_format", "tools", "stop"]) assert.equal(field in body, false);
  const next = requestBody({ ...initial, stream: false, message: "new input", systemOn: true });
  assert.equal("stream_options" in next, false);
  assert.equal(next.messages.length, 2);
  assert.equal(next.messages[1].content, "new input");
});

test("enabled controls map onto their actual API fields", () => {
  const body = requestBody({ ...initial, temperatureOn: true, temperature: 0, topPOn: true,
    topP: 0.8, json: true, message: "Return a JSON object.", toolsOn: true, stopOn: true, stop: "END\nSTOP" });
  assert.equal(body.temperature, 0);
  assert.equal(body.top_p, 0.8);
  assert.deepEqual(body.response_format, { type: "json_object" });
  assert.equal(body.tools[0].function.name, "add");
  assert.deepEqual(body.stop, ["END", "STOP"]);
  assert.equal(body.tool_choice, "auto");
  assert.throws(() => requestBody({ ...initial, toolsOn: true, tools: "{" }));
  assert.throws(() => requestBody({ ...initial, message: " " }));
});

test("SSE deltas assemble content and tool arguments without dropping usage", () => {
  const result = emptyResult();
  for (const data of [
    { choices: [{ delta: { content: "hel", tool_calls: [{ index: 0, id: "c1", function: { name: "add", arguments: '{"a":' } }] } }] },
    { choices: [{ delta: { content: "lo", tool_calls: [{ index: 0, function: { arguments: "2}" } }] }, finish_reason: "tool_calls" }] },
    { choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } },
  ]) acceptResponse(result, readSSE("data: " + JSON.stringify(data)));
  assert.equal(result.content, "hello");
  assert.equal(result.calls[0].function.arguments, '{"a":2}');
  assert.equal(result.usage.prompt_tokens, 10);
  assert.equal(result.finish, "tool_calls");
  assert.equal(readSSE("data: [DONE]"), null);
  assert.throws(() => acceptResponse(result, { error: { message: "refused" } }), /refused/);
});

test("JSON mode requires an instruction in messages that are actually sent", () => {
  assert.throws(() => requestBody({ ...initial, json: true }), /JSON mode needs a JSON instruction/);
  assert.throws(() => requestBody({ ...initial, json: true, system: "Return JSON.", systemOn: false }), /JSON mode/);
  const system = requestBody({ ...initial, json: true, systemOn: true, system: "Return JSON." });
  assert.deepEqual(system.response_format, { type: "json_object" });
  const user = requestBody({ ...initial, json: true, message: "Return a json object with an answer field." });
  assert.equal(user.messages[0].content, "Return a json object with an answer field.");
  assert.equal("response_format" in requestBody({ ...initial }), false);
});

test("a draft's problem is said once: JSON mode's under its switch, any other over Send", () => {
  const problem = (state) => { try { requestBody(state); } catch (error) { return problemShown(error); } return problemShown(null); };
  assert.deepEqual(problem({ ...initial, json: true }), { json: JSON_MODE_PROBLEM, form: "" });
  assert.deepEqual(problem({ ...initial, message: "" }), { json: "", form: "Choose a user message before sending." });
  assert.deepEqual(problem(initial), { json: "", form: "" });
  // The page writes both places from that one answer, on every edit and on Send.
  const ui = readFileSync(new URL("../book/learn/request-ui.mjs", import.meta.url), "utf8");
  assert.match(ui, /\$\("form-error"\)\.textContent = problem\.form;\n\s+\$\("json-warning"\)\.hidden = !problem\.json;/);
  assert.equal(ui.match(/\$\("form-error"\)\.textContent =/g).length, 1);
});

test("invalid drafts still reflect edits while sending stays validated", () => {
  const empty = { ...initial, message: "" };
  assert.equal(requestDraft(empty).messages[0].content, "");
  assert.throws(() => requestBody(empty), /Choose a user message/);
  const json = { ...initial, json: true, message: "An edited message without the required format instruction." };
  assert.equal(requestDraft(json).messages[0].content, json.message);
  assert.deepEqual(requestDraft(json).response_format, { type: "json_object" });
  assert.throws(() => requestBody(json), /JSON mode/);
  const tools = { ...initial, toolsOn: true, tools: "{", message: "A new input while editing tools." };
  assert.equal(requestDraft(tools).tools, "{");
  assert.equal(requestDraft(tools).messages[0].content, tools.message);
  assert.throws(() => requestBody(tools));
  assert.deepEqual(requestDraft(initial), requestBody(initial));
});

test("Send comes before the response's tabs in the page, so focus meets it where a phone draws it", () => {
  const read = (name) => readFileSync(new URL(`../book/learn/${name}`, import.meta.url), "utf8");
  const page = read("request.html");
  assert.ok(page.indexOf('id="send"') < page.indexOf('aria-label="Response views"'));
  // Beside the tabs it stands at their right; on a phone it takes its own row over them, in the page's order.
  const css = read("request.css");
  assert.match(css, /\n\.rq-response > \.rq-section-heading \.rq-primary \{ order: 1; \}/);
  assert.match(css, /@media \(max-width: 560px\) \{[^}]*\}\n {2}\.rq-response > \.rq-section-heading \.rq-primary \{ order: 0; flex: 1 0 100%;/);
  assert.doesNotMatch(css, /order: -1/);
  // On a phone the picture over the workbench is as wide as the workbench.
  assert.match(read("lead-ins.css"), /@media \(max-width: 600px\) \{\n {2}\.lead-section\.is-figure-first \.lead-figure:has\([^)]*\.sf-trip[^)]*\),\n {2}\.lead-figure\.is-small:has\([^)]*\) \{\n {4}width: auto; justify-items: center;/);
});

test("every raw pane wraps a line under its own start, and compact JSON between its fields", () => {
  const source = readFileSync(new URL("../book/learn/request-ui.mjs", import.meta.url), "utf8");
  // The request's JSON and headers, the proposed calls and a response without a stream: a line to a block that
  // hangs two places past its own indent (hangingLines).
  assert.match(source, /\$\("request-body"\)\.innerHTML = hangingLines\(JSON\.stringify\(body, null, 2\)\);/);
  assert.match(source, /\$\("request-headers"\)\.innerHTML = hangingLines\(/);
  assert.match(source, /\$\("calls"\)\.innerHTML = hangingLines\(JSON\.stringify\(result\.calls, null, 2\)\);/);
  assert.match(source, /\$\("raw"\)\.innerHTML = hangingLines\(JSON\.stringify\(data, null, 2\)\);/);
  // A raw SSE line is a block of its own too, and breaks after a comma between fields, as its event does.
  assert.match(source, /\$\("raw"\)\.insertAdjacentHTML\("beforeend", hangingLines\(event\.text, \(line\) => fieldBreaks\(highlightJSON\(line\)\)\)\);/);
  assert.match(source, /row\.kind === "SSE" \? fieldBreaks\(highlightJSON\(row\.detail\)\)/);
  assert.doesNotMatch(source, /innerHTML = highlightJSON\(/);
});
