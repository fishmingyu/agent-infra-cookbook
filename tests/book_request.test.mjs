import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { initial, requestDraft, requestBody, emptyResult, acceptResponse, readSSE, JSON_MODE_PROBLEM, problemShown,
  NAMED_FIELDS, FIELD_MARKS, REQUEST_FIELDS, REQUEST_MARKS, jsonLines } from "../book/learn/request-model.mjs";
import { scriptedEvents, scriptedReply } from "../book/learn/scripted-model.mjs";

test("disabled options are absent and every request has only its own input", () => {
  // The first lesson sends a whole response unless the reader turns streaming on.
  const body = requestBody({ ...initial });
  assert.deepEqual(body.messages, [{ role: "user", content: initial.message }]);
  assert.equal(body.stream, false);
  assert.equal("stream_options" in body, false);
  for (const field of ["temperature", "top_p", "response_format", "tools", "stop"]) assert.equal(field in body, false);
  assert.ok(!/id="stream"[^>]* checked/.test(readFileSync(new URL("../book/learn/request.html", import.meta.url), "utf8")));
  const next = requestBody({ ...initial, stream: true, message: "new input", systemOn: true });
  assert.equal(next.stream_options.include_usage, true);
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
  // In the dark theme Send darkens on hover as the page's one action does, never toward white (R9 UI: it turned pale
  // blue, rgb(160, 213, 254), while Play darkened).
  const styles = read("styles.css");
  const darkHover = /:root\[data-theme="dark"\] \.(?:rq-)?primary:hover \{\s*background: ([^;]+);/;
  assert.equal(css.match(darkHover)[1], styles.match(darkHover)[1]);
  // The columns' tab rows scroll with the page: held under the top bar they slid over the rows under them and cut
  // their letters, with no fade (R6UI-5).
  assert.match(css, /\n\.rq-config > \.rq-section-heading, \.rq-response > \.rq-section-heading \{ background: var\(--surface\); flex-shrink: 0; \}/);
  assert.doesNotMatch(css, /\.rq-section-heading[^{]*\{[^}]*position: sticky/);
  // On a phone the picture over the workbench is as wide as the workbench.
  assert.match(read("lead-ins.css"), /@media \(max-width: 600px\) \{\n {2}\.lead-section\.is-figure-first \.lead-figure:has\([^)]*\.sf-trip[^)]*\),\n {2}\.lead-figure\.is-small:has\([^)]*\) \{\n {4}width: auto; justify-items: center;/);
});

test("every raw pane wraps a line under its own start, and compact JSON between its fields", () => {
  const source = readFileSync(new URL("../book/learn/request-ui.mjs", import.meta.url), "utf8");
  // The request's JSON and headers, the proposed calls and a response without a stream: a line to a block that
  // hangs two places past its own indent (hangingLines).
  assert.match(source, /\$\("request-body"\)\.innerHTML = rawLines\(body, REQUEST_FIELDS, REQUEST_MARKS\);/);
  assert.match(source, /\$\("request-headers"\)\.innerHTML = hangingLines\(/);
  assert.match(source, /\$\("calls"\)\.innerHTML = hangingLines\(JSON\.stringify\(result\.calls, null, 2\)\);/);
  assert.match(source, /\$\("raw"\)\.innerHTML = rawLines\(data\);/);
  assert.match(source, /const rawLines = \(data, fields = undefined, marks = FIELD_MARKS\) => jsonLines\(data, fields\)\.map\(\(\{ text, named, starts,\n\s+field \}\) => `<span class="code-hang\$\{named \? " rq-named" : ""\}\$\{starts \? " rq-starts" : ""\}"\$\{starts\n\s+\? ` data-mark="\$\{marks\[field\]\}"` : ""\}\$\{hangStyle\(text\)\}>\$\{highlightJSON\(text\) \|\| " "\}<\/span>`\)/);
  // A raw SSE line is a block of its own too, and breaks after a comma between fields, as its event does.
  assert.match(source, /\$\("raw"\)\.insertAdjacentHTML\("beforeend", hangingLines\(event\.text, \(line\) => fieldBreaks\(highlightJSON\(line\)\)\)\);/);
  assert.match(source, /row\.kind === "stream" \? fieldBreaks\(highlightJSON\(row\.detail\)\)/);
  assert.doesNotMatch(source, /innerHTML = highlightJSON\(/);
});

const readLearn = (name) => readFileSync(new URL(`../book/learn/${name}`, import.meta.url), "utf8");

test("the workbench stands its columns side by side by its own width, so from 1024px under the drawer as at 1280px", () => {
  const css = readLearn("request.css");
  // No rule keys the workbench on the window's width, as rules did beside the sidebar before it became a drawer.
  assert.doesNotMatch(css, /@media \((?:min|max)-width: (?:1100|1101|1400)px\)/);
  // The form stands over the response, and beside it where the workbench is 900 wide or more: 941 at 1024px,
  // 1017 at 1100px, 975 at 1280px.
  assert.match(css, /\n\.rq-workbench \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(css, /\n\.request-main \{ container: rq-page \/ inline-size; \}\n@container rq-page \(min-width: 900px\) \{\n {2}\.rq-workbench \{ grid-template-columns: minmax\(340px, \.85fr\) minmax\(0, 1\.15fr\);/);
  // Stacked, the three response panes share one cell, so a change of tab moves nothing: the Raw response grew the
  // workbench from 989 to 3,949px at 390, and a change of tab moved the page by thousands of pixels (R7-04). The cell
  // is as tall as the tallest, so the reply the page opens on shows its Raw response whole, finish_reason and usage
  // in view with no scroll inside (R18: a 420px pane hid both at 390); past 760px a pane scrolls inside.
  const stacked = css.match(/@container rq-page \(max-width: 899px\) \{\n([\s\S]*?)\n\}/)[1];
  assert.match(stacked, /\.rq-workbench #panel-request \{ height: 420px; overflow-y: auto; overscroll-behavior: contain; \}/);
  assert.match(stacked, /\.rq-response \{ display: grid; grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(stacked,
    /\.rq-response > \.rq-output-panel \{\n {4}grid-area: 3 \/ 1; max-height: 760px; overflow-y: auto; overscroll-behavior: contain;\n {2}\}/);
  assert.match(stacked, /\.rq-response > \.rq-output-panel\[hidden\] \{ display: block !important; visibility: hidden; \}/);
  assert.match(stacked, /\.rq-response > \.rq-metrics \{ grid-row: 4; \}/);
  assert.doesNotMatch(stacked, /\.rq-output-panel \{ height: 420px/);
  assert.match(readLearn("request-ui.mjs"), /\.rq-workbench \[role=tabpanel\]"\)\]\.map\(\(panel\) => watchEdges\(panel\)\)/);
  // Where the reply's column cannot hold the four measurements on one line, they stand two by two.
  assert.match(css, /\n\.rq-response \{ container: rq-response \/ inline-size; \}\n@container rq-response \(400px <= width < 600px\) \{\n {2}\.rq-response > \.rq-metrics \{ display: grid; grid-template-columns: repeat\(2, max-content\);/);
});

test("where its row is narrow the raw request's endpoint takes a line of its own, whole, under the badge and the buttons", () => {
  // At 390 the one row cut the endpoint to "/chat/co…" (R12 UI), and at 1024, beside the reply, to "/chat/completio…"
  // (R13 UI): a name is never cut. The query is on the row, so it holds at every width the row is narrow.
  const css = readLearn("request.css");
  assert.match(css, /\n\.rq-request-toolbar \{ container: rq-toolbar \/ inline-size; flex-wrap: wrap; row-gap: 0; \}\n/);
  assert.ok(css.includes("@container rq-toolbar (width < 430px) {"));
  const narrow = css.slice(css.indexOf("@container rq-toolbar (width < 430px) {"));
  assert.match(narrow, /\.rq-request-toolbar \.rq-endpoint \{ order: 1; flex: 1 0 100%; padding-bottom: 6px; \}/);
  assert.match(narrow, /\.rq-request-toolbar \.rq-endpoint span \{ overflow: visible; white-space: normal; overflow-wrap: anywhere; \}/);
  assert.ok(!css.includes("@media (max-width: 600px) {\n  .rq-request-toolbar"));
});

test("the Output limit row keeps its help button's ring clear of its label, and hides max_tokens only in a narrow form", () => {
  const css = readLearn("request.css");
  // The button stands as far from its label as on every other row, and its ring hugs the button.
  assert.doesNotMatch(css, /\.rq-limit-row \.rq-label-with-help \{[^}]*gap/);
  assert.match(css, /\n\.rq-label-with-help \{ display: inline-flex; align-items: center; gap: 6px;/);
  assert.match(css, /\n\.request-page \.rq-help-trigger:focus-visible \{ outline-offset: 0; \}/);
  // The field's code name gives way only where the form's own column is under 410 wide, whatever the window: at
  // 1024px (400) and on a phone, not at 1100px (432), 1280px (414) or 1440px (446).
  const hiding = css.split("\n").filter((line) => /rq-limit-row[^{]*code \{ display: none; \}/.test(line));
  assert.equal(hiding.length, 1);
  assert.match(css, /\n\.rq-config \{ container: rq-form \/ inline-size; \}\n@container rq-form \(max-width: 409px\) \{\n {2}\.rq-limit-row > \.rq-label-with-help code \{ display: none; \}\n\}/);
});

test("Elapsed and Tokens explain themselves with a help button a keyboard and a tap reach, in the workbench", async () => {
  for (const [name, markup] of [["request.html", readLearn("request.html")]]) {
    for (const [label, id, words] of [["Elapsed", "elapsed-help", "Seconds from clicking Send"],
      ["Tokens", "usage-help", "The scripted model counts a word as a token"]]) {
      const metric = markup.match(new RegExp(`<div([^>]*)><span>${label}</span>(<span class="rq-hint">[\\s\\S]*?</span></span>)<output`));
      assert.ok(metric, `${name}: ${label} has a help button`);
      // A title on a box nothing can focus is read by a pointer alone.
      assert.doesNotMatch(metric[1], /title=/, `${name}: ${label}`);
      assert.match(metric[2], new RegExp(`<button type="button" class="rq-help-trigger" aria-label="[^"]+" aria-describedby="${id}">`));
      assert.match(metric[2], new RegExp(`<span id="${id}" class="rq-tooltip" role="tooltip">[^<]*${words}`));
    }
  }
  assert.match(readLearn("request-ui.mjs"), /const hints = mountHints\(root\);/);
  // A measurement's name is set faint; the explanation it opens keeps the tooltip's own color.
  assert.doesNotMatch(readLearn("request.css"), /\.rq-metrics span[ ,{]/);
});

// A stand-in for a workbench's help buttons: each hint holds its button and its explanation, and keeps the listeners
// it is given, as do the workbench and the window.
function helpButtons(count) {
  const node = (extra = {}) => {
    const listeners = {};
    return { listeners, dataset: {}, style: {}, addEventListener: (type, listener) => { listeners[type] = listener; },
      removeAttribute(name) { if (name === "data-open") delete this.dataset.open; },
      hasAttribute(name) { return name === "data-open" && "open" in this.dataset; }, ...extra };
  };
  const hints = Array.from({ length: count }, (_, n) => {
    const button = node(), tip = node({ offsetWidth: 290, offsetHeight: 60 });
    const hint = node({ getBoundingClientRect: () => ({ left: 100 + 50 * n, top: 400, bottom: 424 }),
      querySelector: (selector) => (selector === "button" ? button : tip), contains: (other) => other === button });
    return { hint, button, tip };
  });
  return { root: node({ querySelectorAll: () => hints.map(({ hint }) => hint) }), window: node(), hints };
}

test("a help button opens on focus and on a tap, and keeps what focus opened through a scroll", async () => {
  const { mountHints } = await import("../book/learn/hints.mjs");
  const page = helpButtons(2);
  const saved = { window: globalThis.window, document: globalThis.document, innerWidth: globalThis.innerWidth,
    innerHeight: globalThis.innerHeight };
  Object.assign(globalThis, { window: page.window, document: { activeElement: null }, innerWidth: 1024, innerHeight: 768 });
  try {
    const hints = mountHints(page.root);
    const [first, second] = page.hints;
    const open = () => page.hints.map(({ hint }) => hint.hasAttribute("data-open"));
    // Tab reaches the button: its explanation opens under it, where the window has room.
    first.button.listeners.focus();
    document.activeElement = first.button;
    assert.deepEqual(open(), [true, false]);
    assert.deepEqual([first.tip.style.left, first.tip.style.top], ["100px", "430px"]);
    // The browser scrolls the button into view, or a tap's pointer leaves: the explanation stays open with its button.
    page.window.listeners.scroll();
    first.hint.listeners.mouseleave();
    assert.deepEqual(open(), [true, false]);
    first.button.listeners.blur();
    assert.deepEqual(open(), [false, false]);
    first.button.listeners.focus();
    // A tap opens another, and one is open at a time; Escape closes it.
    second.button.listeners.click();
    assert.deepEqual(open(), [false, true]);
    second.button.listeners.keydown({ key: "Escape", preventDefault() {}, stopPropagation() {} });
    assert.deepEqual(open(), [false, false]);
    // One the pointer opened closes as the pointer leaves or on a scroll, and a press elsewhere in the workbench
    // closes any.
    document.activeElement = null;
    first.hint.listeners.mouseenter();
    assert.deepEqual(open(), [true, false]);
    first.hint.listeners.mouseleave();
    assert.deepEqual(open(), [false, false]);
    first.hint.listeners.mouseenter();
    page.window.listeners.scroll();
    assert.deepEqual(open(), [false, false]);
    first.button.listeners.click();
    assert.deepEqual(open(), [true, false]);
    page.root.listeners.pointerdown({ target: { closest: () => null } });
    assert.deepEqual(open(), [false, false]);
    hints.release();
  } finally {
    Object.assign(globalThis, saved);
  }
});

test("the page opens on the starting request already answered, offline, and marks nothing until a Send", () => {
  // On mount the scripted model's events for the starting form are read at once; onSend, which marks the lesson
  // begun, is called only from the form's submit, and the note says the page opens on that reply.
  const ui = readFileSync(new URL("../book/learn/request-ui.mjs", import.meta.url), "utf8");
  const mount = ui.slice(ui.indexOf('$("request-form").addEventListener("submit"'));
  const opened = mount.slice(mount.indexOf("syncForm(); themeLabel(); preview();"));
  assert.ok(opened.includes("for (const [wait, item] of scriptedEvents(requestBody(state))) "
    + "{ paced = (paced ?? 0) + wait; consume(item); }"));
  assert.ok(!opened.includes("onSend()") && !/\bfetch\(/.test(ui));
  assert.equal(ui.match(/onSend\(\);/g).length, 1);
  const page = readFileSync(new URL("../book/learn/request.html", import.meta.url), "utf8");
  assert.ok(page.includes("A scripted model answers here, and the page opens on its reply to the starting request."));
  // Its counts would teach that a token is a word, nine words counted as nine, so the note under them says whose count
  // it is, in plain sight and not in a tooltip alone; the table over the workbench says what a token is.
  assert.ok(page.includes("It counts each word as one token; a real model usually counts more.</p>"));
  assert.match(leadIn("request", "before"), /A token is the unit a model reads and writes text in, a word or a piece of one/);
});

test("the fields are a row each, named as the panel marks them, and the one thing to try cuts the reply short", () => {
  // Two cells of five fields each read as one long list (the first walk through the book). A row's name is the mark
  // the raw views give its field; the options stand in the JSON with no mark.
  const rows = [...leadIn("request", "before").replaceAll("<wbr>", "").matchAll(/<tr><th>([^<]+)<\/th><td><code>([^<]+)<\/code>/g)]
    .map(([, name, field]) => [name.toLowerCase(), field]);
  const path = (field) => field.reduce((text, step) => text + (typeof step === "number" ? `[${step}]` : `${text && "."}${step}`), "");
  assert.deepEqual(rows.filter(([name]) => name !== "options"), [
    ...REQUEST_FIELDS.map((field, n) => [REQUEST_MARKS[n], path(field)]),
    ...NAMED_FIELDS.map((field, n) => [FIELD_MARKS[n].replace("why it stopped", "why the model stopped"), path(field)]),
  ]);
  // Try It's line asks for an output limit of 10: the reply stops at ten tokens and says so, as the table's row does.
  const limit = Number(leadSections("request").at(-1).sub.match(/set Output limit to (\d+) and send/)[1]);
  const cut = scriptedReply(requestBody({ ...initial, limit }));
  assert.deepEqual([cut.finish, cut.usage.completion_tokens], ["length", limit]);
  assert.match(leadIn("request", "before"), /<code>length<\/code> when <code>max_tokens<\/code> cut it short/);
});

test("Raw response marks the lines of the three fields the table names, and the JSON reads as it is", () => {
  // The table under "Request and response" names choices[0].message, choices[0].finish_reason and usage; nothing
  // marked them in the raw body (R16).
  assert.deepEqual(NAMED_FIELDS, [["choices", 0, "message"], ["choices", 0, "finish_reason"], ["usage"]]);
  const raw = scriptedEvents(requestBody({ ...initial })).map(([, item]) => item).find((item) => item.type === "raw");
  const data = JSON.parse(raw.text);
  const lines = jsonLines(data);
  assert.equal(lines.map(({ text }) => text).join("\n"), JSON.stringify(data, null, 2));
  const named = lines.filter((line) => line.named).map(({ text }) => text.trim());
  assert.equal(named[0], '"message": {');
  assert.ok(named.includes(`"content": ${JSON.stringify(data.choices[0].message.content)}`));
  assert.ok(named.includes('"finish_reason": "stop"'));
  assert.deepEqual(named.slice(-5), ['"usage": {', '"prompt_tokens": 9,', '"completion_tokens": 44,', '"total_tokens": 53', "}"]);
  // Nothing else is marked: the response's id, its model and the choice's index stay plain.
  assert.equal(named.length, 4 + 1 + 5);
  // Each field's first line starts a band of its own, so message and finish_reason, one under the other, read as two
  // (R17): three bands, as the lead says.
  assert.deepEqual(lines.filter((line) => line.starts).map(({ text }) => text.trim()),
    ['"message": {', '"finish_reason": "stop"', '"usage": {']);
  assert.ok(lines.every((line) => !line.starts || line.named));
  // Each band is named on its first line, so the three marks read as the table's three fields, not as one color
  // (R18): the reply, why it stopped, token counts.
  assert.deepEqual(lines.filter((line) => line.starts).map(({ field }) => FIELD_MARKS[field]),
    ["the reply", "why it stopped", "token counts"]);
  assert.ok(lines.every((line) => line.starts === ("field" in line)));
  const marked = readFileSync(new URL("../book/learn/request.css", import.meta.url), "utf8");
  assert.match(marked, /:is\(#raw, #request-body\) > \.rq-starts\[data-mark\]::before \{\n {2}content: attr\(data-mark\); float: right;/);
  const css = readFileSync(new URL("../book/learn/request.css", import.meta.url), "utf8");
  assert.match(css, /:is\(#raw, #request-body\) > \.rq-named \+ \.rq-named\.rq-starts \{\n {2}background: linear-gradient\(var\(--accent\), var\(--accent\)\) 0 3px/);
  const text = readFileSync(new URL("../book/learn/lead-ins.mjs", import.meta.url), "utf8");
  assert.match(text, /"The request and the response are each \*\*one JSON body\*\*\. The \*\*Try It\*\* panel below shows both, with "/);
});
