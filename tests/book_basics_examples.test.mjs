// The first stage's lessons show what their examples print. Each example runs here for real, offline, and what it
// prints is held against the page: the Message History and System Prompt films against examples 66 and 47, the Tools
// walkthrough against example 03, the Agent Loop film against example 04, the Streaming panel against example 67,
// and the Retries figure against example 54.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ANSWERS } from "../book/learn/film-retries.mjs";
import { TASKS } from "../book/learn/film-loop.mjs";
import { leadIn } from "../book/learn/lead-ins.mjs";
import { events } from "../book/learn/films.mjs";
import { readSSE } from "../book/learn/request-model.mjs";
import { replay } from "../book/learn/stream-replay.mjs";
import { CALL, DEFINITIONS, MESSAGES, toolsStep } from "../book/learn/tools-walkthrough.mjs";

const root = new URL("../", import.meta.url);
const course = JSON.parse(readFileSync(new URL("book/learn/curriculum.json", root), "utf8"));
const lesson = (id) => course.lessons.find((item) => item.id === id);

// The examples run offline with the standard library; python3 is skipped only where it is missing.
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 60000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
const run = (example) => python(["-m", ...lesson(example.lesson).example.split(" -m ")[1].split(" ")]);
const missing = python(["-c", "pass"]) === null && "python3 is missing";
const field = (lines, name) => lines.filter((line) => line.startsWith(`${name}:`)).map((line) => line.slice(name.length + 1).trim());
const quoted = (label) => JSON.parse(label.split("\n")[0].replace(/^content: /, ""));
const roles = (segments) => segments.map((segment) => ({ you: "user", model: "assistant", runtime: "system" })[segment.actor]);

test("Message History plays what example 66 prints, with and without the history", { skip: missing }, () => {
  assert.equal(lesson("messages").example, "uv run python -m examples.66_message_history");
  const [withHistory, without] = run({ lesson: "messages" }).split("---- send history: no ----").map((part) => part.split("\n"));
  for (const [printed, history] of [[withHistory, true], [without, false]]) {
    const film = events("messages", { history }).events;
    // What you typed, what the model answered, and the roles each request carried.
    assert.deepEqual(field(printed, "user"), film.filter((e) => e.actor === "you").map((e) => JSON.parse(e.label)));
    assert.deepEqual(field(printed, "assistant"), film.filter((e) => e.actor === "model").map((e) => JSON.parse(e.label)));
    const posts = film.filter((e) => e.label.startsWith("chat("));
    assert.deepEqual([field(printed, "request 1")[0], field(printed, "request 2")[0]],
      posts.map((post) => roles(post.bars.request).join(", ")));
    assert.equal(field(printed, "list")[0], roles(film.at(-1).bars.kept).join(", "));
    // The bar names each message by its row's own words, in the order the list holds them.
    const [said, answered] = [field(printed, "user"), field(printed, "assistant")];
    assert.deepEqual(film.at(-1).bars.kept.map((m) => m.label), [said[0], answered[0], said[1], answered[1]]);
  }
});

test("System Prompt plays what example 47 prints: the rule and the project's file, in front of every request, never stored",
  { skip: missing }, () => {
  const printed = run({ lesson: "system" }).trimEnd().split("\n");
  const film = events("system").events;
  assert.deepEqual(field(printed, "system"), [JSON.parse(film[0].label.replace(/^system = /, ""))]);
  assert.deepEqual(field(printed, "AGENTS.md"), [JSON.parse(film[1].label.replace(/^AGENTS\.md · /, ""))]);
  assert.deepEqual(field(printed, "user"), film.filter((e) => e.actor === "you").map((e) => JSON.parse(e.label)));
  assert.deepEqual(field(printed, "assistant"), film.filter((e) => e.actor === "model").map((e) => JSON.parse(e.label)));
  const posts = film.filter((e) => e.label.startsWith("chat("));
  assert.deepEqual(field(printed, "request"), posts.map((post) => roles(post.bars.request).join(", ")));
  assert.equal(field(printed, "session")[0], roles(film.at(-1).bars.kept).join(", "));
});

test("The Tools walkthrough plays example 03: its tools, its message, the call and the tool message", { skip: missing }, () => {
  assert.equal(lesson("tools").example, "uv run python -m examples.03_tools --offline");
  const printed = run({ lesson: "tools" }).split("\n");
  const after = (heading) => printed[printed.indexOf(heading) + 1];
  // The call the model writes, as the raw body carries it, and the tool message the registry returns for it.
  const [call] = JSON.parse(after("---- raw body ----")).choices[0].message.tool_calls;
  assert.deepEqual(CALL, call);
  assert.deepEqual(JSON.parse(after("---- tool results ----")), toolsStep(3).result);
  // The tools the example registers, as their definitions go in the request, and the one message it sends.
  const definitions = JSON.parse(python(["-c",
    "import json; from agent import ToolRegistry; print(json.dumps(ToolRegistry.from_file().definitions()))"]));
  assert.deepEqual(Object.values(DEFINITIONS), definitions);
  const source = readFileSync(new URL("examples/03_tools.py", root), "utf8");
  assert.ok(source.includes(`messages=[${JSON.stringify(MESSAGES[0]).replaceAll(",", ", ").replaceAll(":", ": ")}]`));
});

test("The Tools walkthrough says why a card and the function under it differ in name, as config/tools.json maps them", () => {
  const config = JSON.parse(readFileSync(new URL("config/tools.json", root), "utf8"));
  const tools = Array.isArray(config) ? config : config.tools;
  assert.equal(tools.find((tool) => tool.name === "get_json").handler, "agent.tools.builtin:read_json");
  // The first stage draws the card get_json over the function read_json, and says why there: the model sees the
  // definition, never the function. Its note keeps to one line at 1100.
  assert.match(toolsStep(0).panes,
    /class="tw-fn"[^>]*data-tw-tool="get_json"[^>]*><svg[^<]*<path[^>]*><\/svg><code>read_json<\/code>/);
  const { name, note } = toolsStep(0);
  assert.equal(name, "Define the tool");
  assert.equal(note, "The model sees **definitions**, not code, so a tool’s name need not be its function’s: "
    + "**get_json** runs **read_json**.");
  assert.ok(note.replace(/\*\*/g, "").length <= 107);
});

test("The Agent Loop's sum is example 04's run, call for call", { skip: missing }, () => {
  const printed = run({ lesson: "loop" }).split("\n");
  const conversation = printed.filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
  // The replies that ask for calls, as the film writes each: add(a, b), and what each call returned.
  const asked = conversation.filter((m) => m.role === "assistant" && m.tool_calls).map((m) => m.tool_calls.map((c) => {
    const { a, b } = JSON.parse(c.function.arguments);
    return `${c.function.name}(${a}, ${b})`;
  }));
  const results = conversation.filter((m) => m.role === "tool").map((m) => m.content);
  const turns = TASKS.sum.turns;
  assert.deepEqual(asked, turns.filter((turn) => turn.calls.length).map((turn) => turn.calls.map(([, call]) => call)));
  assert.deepEqual(results, turns.flatMap((turn) => turn.calls.map(([, , result]) => result)));
  assert.equal(conversation.at(-1).content, turns.at(-1).answer);
  assert.equal(field(printed, "model turns")[0], String(turns.length));
  assert.equal(printed.find((line) => line.startsWith("content:")).slice(8).trim(), turns.at(-1).answer);
  // The film's bar ends on as many messages as the run holds: the task, then every reply and result.
  assert.equal(events("loop", { task: "sum" }).events.at(-1).bars.history.length, conversation.length + 1);
  assert.equal(TASKS.sum.ask, "Compute (2 + 3) + (4 + 5).");
  assert.match(readFileSync(new URL("examples/04_agent_loop.py", root), "utf8"), /agent\.run\("Compute \(2 \+ 3\) \+ \(4 \+ 5\)\."/);
  // The lesson's picture of one pass shows the same run: the request the example sends first, with the default
  // system prompt and tools it loads, then the first reply, its results and the answer.
  const card = (name) => {
    const at = pass.indexOf(`<h4>${name}</h4>`);
    assert.ok(at > 0, name);
    const rows = /<div class="sf-row"><span class="[^"]*">([^<]*)<\/span><span>([^<]*)<\/span>/g;
    const shown = pass.slice(at, pass.indexOf("</div></div>", at));
    return [...shown.matchAll(rows)].map(([, role, text]) => `${role} ${text}`);
  };
  const pass = leadIn("loop", "before");
  const system = readFileSync(new URL("config/system.md", root), "utf8");
  const tools = JSON.parse(readFileSync(new URL("config/tools.json", root), "utf8")).map((tool) => tool.name);
  const [prompt, offered, user] = card("Request #1");
  assert.ok(prompt.startsWith("system ") && system.startsWith(prompt.slice(7).replace(/…$/, "")), prompt);
  assert.deepEqual([offered, user], [`tools ${tools.join(", ")}`, `user ${TASKS.sum.ask}`]);
  const first = asked[0].join(", ");
  assert.deepEqual(card("Reply"), [`assistant tool_calls: ${first}`]);
  assert.deepEqual(card("Results"), asked[0].map((call, n) => `tool ${call} → ${results[n]}`));
  assert.deepEqual(card("Added, for request #2"),
    [`assistant tool_calls: ${first}`, ...results.slice(0, asked[0].length).map((result) => `tool ${result}`)]);
  // The answer card says how far off it is, since the picture shows only the first request: two requests later.
  assert.equal(turns.length, 3);
  assert.deepEqual(card(`The answer, two requests later: the reply to request #${turns.length}`),
    [`assistant ${conversation.at(-1).content}`]);
  // At the lesson's end, ReAct's text stands beside the same run as messages: the task, then every reply and result.
  const react = leadIn("loop", "end").split("<section").find((section) => section.includes("ReAct: one text"));
  const messages = react.split("This loop: messages</h4>")[1];
  const shown = [...messages.matchAll(/<div class="sf-row"><span class="[^"]*">([^<]*)<\/span><span>([^<]*)<\/span>/g)]
    .map(([, role, text]) => `${role} ${text}`);
  const said = conversation.filter((m) => m.role !== "user").map((m) => m.role === "tool" ? `tool ${m.content}`
    : m.tool_calls ? `assistant tool_calls: ${asked.shift().join(", ")}` : `assistant ${m.content}`);
  assert.deepEqual(shown, [`user ${TASKS.sum.ask}`, ...said]);
});

test("Streaming's panel receives the pieces example 67 prints, and its call only once the stream has ended", { skip: missing }, () => {
  const printed = run({ lesson: "stream" }).trimEnd().split("\n");
  // The page's scripted stream for the same request, event by event, as its panel reads them.
  const data = [];
  let lines = "";
  for (const [, event] of replay(true)) {
    if (event.type !== "sse") continue;
    if (event.text) { lines += event.text + "\n"; continue; }
    const read = readSSE(lines);
    if (read?.choices?.length) data.push(read.choices[0]);
    lines = "";
  }
  const text = data.map((choice) => choice.delta.content).filter(Boolean);
  const name = data.flatMap((choice) => choice.delta.tool_calls ?? []).map((call) => call.function.name).filter(Boolean);
  const args = data.flatMap((choice) => choice.delta.tool_calls ?? []).map((call) => call.function.arguments).filter(Boolean);
  assert.deepEqual(field(printed, "text").map((piece) => JSON.parse(piece)), text);
  assert.deepEqual(field(printed, "call").map((line) => line.split(" ")[0]), name);
  assert.deepEqual(field(printed, "arguments").map((piece) => JSON.parse(piece)), args);
  assert.equal(field(printed, "finish")[0], data.at(-1).finish_reason);
  // The call is printed whole only after the stream has finished.
  assert.ok(printed.findIndex((line) => line.startsWith("complete:")) > printed.findIndex((line) => line.startsWith("finish:")));
  assert.equal(field(printed, "complete")[0], `${name[0]}(${args.join("")}) may run now`);
});

test("Retries draws the waits example 54's client takes: retry-after: 2, then a backoff of at most 1 s", { skip: missing }, () => {
  const printed = run({ lesson: "retries" }).split("\n");
  assert.ok(printed.includes(`  request 1, attempt 1: 429 Too Many Requests, retry-after: ${ANSWERS[0].retryAfter}`));
  assert.ok(printed.includes(`  client: HTTP 429: Rate limit exceeded; retrying in ${ANSWERS[0].retryAfter.toFixed(1)}s (1/2)`));
  const backoff = Number(printed.find((line) => line.includes("(2/2)")).match(/retrying in ([\d.]+)s/)[1]);
  assert.ok(backoff >= 0.7 && backoff <= 1, String(backoff));
  assert.deepEqual(printed.filter((line) => /^ {2}request 1, attempt/.test(line)).map((line) => line.match(/: (\d{3})/)[1]),
    ["429", "503", "200"]);
  assert.ok(printed.includes("stopped: HTTP 400: Invalid request"));
  // The 429 the lesson shows is the one the example's server sends, body and all.
  const [specimen] = lesson("retries").resources[0].parts;
  const [head, body] = specimen.code.split("\n\n");
  assert.deepEqual(head.split("\n"), ["HTTP/1.1 429 Too Many Requests", "content-type: application/json", "retry-after: 2"]);
  assert.deepEqual(JSON.parse(body), JSON.parse(python(["-c",
    "import json, runpy; print(json.dumps(runpy.run_module('examples.54_retries')['ANSWERS'][0][2]))"]).trim().split("\n").at(-1)));
  // The figure draws an attempt a second long, which the example does not take, and says so under it.
  assert.match(lesson("retries").resources.find((block) => block.kind === "diagram").note, /answers at once/);
});
