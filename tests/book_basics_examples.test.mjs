// The first stage's lessons show what their examples print. Each example runs here for real, offline, and what it
// prints is held against the page: the Message History and System Prompt figures, and the films their Run traces
// play, against examples 66 and 47, the Tools & Execution figure against example 03, the Agent Loop figure and film
// against example 04, the Streaming figure against example 67's own data: lines, and the Retries figure against
// example 54.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ANSWERS } from "../book/learn/film-retries.mjs";
import { TASKS } from "../book/learn/film-loop.mjs";
import { leadIn } from "../book/learn/lead-ins.mjs";
import { flowMarkup, flowStages, flowState, HISTORY_RUN, LOOP_RUN, LOOP_STEPS, STREAM_RUN, SYSTEM_RUN, TOOLS_RUN }
  from "../book/learn/flow.mjs";
import { events } from "../book/learn/films.mjs";
import { plain } from "../book/learn/text.mjs";
import { captionFits } from "./captions.mjs";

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

// A flow figure's rows as its markup draws them: each row's role or name, its lines as written before they were
// wrapped (a piece indented two places goes on the line before it), what Streaming's Model Client has, and its tag.
const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decode = (text) => text.replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity);
const unwrap = (pieces) => pieces.reduce((lines, piece) => (piece.startsWith("  ") && lines.length
  ? [...lines.slice(0, -1), `${lines.at(-1)} ${piece.slice(2)}`] : [...lines, piece]), []);
const column = (row, name) => unwrap([...(row.split(`class="${name}">`)[1] ?? "").split("</span></span>")[0]
  .matchAll(/<span(?: class="is-added")?>([^<]*)/g)].map(([, line]) => decode(line)));
function figureRows(id) {
  const html = flowMarkup(id);
  const rows = {};
  for (const [, key, row] of html.matchAll(/data-thing="(\w+)">([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g)) {
    rows[key] = { said: row.match(/class="player-chip[^"]*">([^<]*)</)?.[1] ?? decode(row.match(/class="flow-source">([^<]*)</)?.[1] ?? ""),
      lines: column(row, "flow-said-lines"), has: column(row, "flow-has"),
      tag: decode(row.match(/class="flow-tag">([^<]*)</)?.[1] ?? ""), kind: row.match(/^<div class="([^"]+)"/)[1] };
  }
  const panels = [...html.matchAll(/data-part="(detail\w+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g)]
    .map(([, part, ...box]) => [part, box.map(Number)]);
  return { rows, panels };
}
// Every frame of a figure, by its stage's name: what each panel shows, top to bottom, and the state itself.
function figureFrames(id) {
  const { rows, panels } = figureRows(id);
  return flowStages(id).flatMap((stage, s) => Array.from({ length: stage.frames }, (_, f) => {
    const state = flowState(id, s, f);
    const shown = Object.entries(state.things).filter(([, thing]) => thing.show)
      .sort(([, a], [, b]) => a.at[1] - b.at[1]);
    const holds = Object.fromEntries(panels.map(([part, [x, y, w, h]]) => [part, shown
      .filter(([, { at: [px, py] }]) => px >= x && px <= x + w && py >= y && py <= y + h).map(([key]) => key)]));
    return { stage: stage.name, state, holds };
  }));
}
const ended = (frames, stage) => frames.filter((frame) => frame.stage === stage).at(-1);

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

test("Message History's figure is example 66's two runs: the whole history sent, then the last message only",
  { skip: missing }, () => {
  const [withHistory, without] = run({ lesson: "messages" }).split("---- send history: no ----").map((part) => part.split("\n"));
  const [said, answered, blind] = [field(withHistory, "user"), field(withHistory, "assistant"), field(without, "assistant")];
  assert.deepEqual(HISTORY_RUN, { intro: said[0], hello: answered[0], ask: said[1], answer: answered[1], blind: blind[1] });
  assert.equal(blind[0], answered[0]);
  // What each request carries is Context's rows when the request goes, and Session's rows are the list the app keeps.
  const { rows } = figureRows("messages");
  const frames = figureFrames("messages");
  const carried = (frame) => frame.holds.detailContext.map((key) => rows[key].said).join(", ");
  const kept = (frame) => frame.holds.detailSession.map((key) => rows[key].said).join(", ");
  const text = (frame, panel) => frame.holds[panel].map((key) => rows[key].lines.join(" "));
  const [first, second, last] = ["Request 1", "Request 2", "Last message only"].map((stage) => ended(frames, stage));
  assert.equal(carried(first), field(withHistory, "request 1")[0]);
  assert.equal(carried(second), field(withHistory, "request 2")[0]);
  assert.deepEqual(text(second, "detailContext"), [said[0], answered[0], said[1]]);
  assert.equal(kept(second), field(withHistory, "list")[0]);
  assert.deepEqual(text(second, "detailSession"), [said[0], answered[0], said[1], answered[1]]);
  // Without the history request 2 carries the question alone; the two it leaves out stand marked in Session.
  assert.equal(carried(last), field(without, "request 2")[0]);
  assert.deepEqual(text(last, "detailContext"), [without[without.indexOf(without.find((l) => l.startsWith("request 2"))) - 1]
    .replace(/^user:\s+/, "")]);
  assert.equal(kept(last), field(without, "list")[0]);
  assert.deepEqual(text(last, "detailSession"), [said[0], answered[0], said[1], blind[1]]);
  assert.deepEqual(last.holds.detailSession.filter((key) => rows[key].tag === "not sent"), ["sIntroOut", "sHelloOut"]);
  // The run without history builds request 2 as the example does.
  assert.match(readFileSync(new URL("examples/66_message_history.py", root), "utf8"), /messages\[-1:\]/);
  assert.ok(frames.some((frame) => plain(frame.state.caption).includes("messages[-1:]")));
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

test("System Prompt's figure puts example 47's rule and AGENTS.md in front of each request, under the file's heading",
  { skip: missing }, () => {
  const printed = run({ lesson: "system" }).trimEnd().split("\n");
  const [said, answered] = [field(printed, "user"), field(printed, "assistant")];
  assert.deepEqual([SYSTEM_RUN.rule], field(printed, "system"));
  assert.deepEqual([SYSTEM_RUN.project], field(printed, "AGENTS.md"));
  assert.deepEqual(SYSTEM_RUN.turns, said.map((question, n) => [question, answered[n]]));
  // The system message is the one join_project_instructions makes of the two.
  const joined = python(["-c", "from agent.runtime import join_project_instructions as j; "
    + `print(j(${JSON.stringify(SYSTEM_RUN.rule)}, ${JSON.stringify(SYSTEM_RUN.project)}))`]).trimEnd();
  const { rows } = figureRows("system");
  assert.deepEqual(rows.joined.lines, joined.split("\n").filter(Boolean));
  assert.equal(rows.joined.lines[1], SYSTEM_RUN.heading);
  const frames = figureFrames("system");
  const carried = (frame) => frame.holds.detailContext.map((key) => rows[key].said).join(", ");
  const requests = ["Request 1", "Request 2"].map((stage) => ended(frames, stage));
  assert.deepEqual(requests.map(carried), field(printed, "request"));
  assert.deepEqual(requests.map((frame) => frame.holds.detailContext[0]), ["joined", "joined"]);
  // Session never holds the system prompt.
  assert.equal(requests[1].holds.detailSession.map((key) => rows[key].said).join(", "), field(printed, "session")[0]);
  assert.ok(frames.every((frame) => frame.holds.detailSession.every((key) => rows[key].said !== "system")));
  // AGENTS.md's lines are the ones the frame that joins it adds. The line from the file is named "join", as the text
  // says the file is joined to the system prompt, never "read" into Context (R18); the sentence names the file and
  // that line, not the app, which the overview does not draw (R21).
  const join = frames.find((frame) => frame.state.active.includes("join"));
  assert.equal(join.state.things.joined.is, "is-new");
  assert.match(plain(join.state.caption), /^AGENTS\.md’s rule joins the system prompt: /);
  assert.ok(!flowMarkup("system").includes('data-part="app"'));
  assert.ok(flowMarkup("system").includes('data-edge="join"') && !flowMarkup("system").includes('data-edge="read"'));
  assert.ok(flowMarkup("system").includes('<span class="is-added">Begin with the term.</span>'));
});

test("a rule changed between two questions goes out with the next one, and no rule is stored",
  { skip: missing }, () => {
  // What System Prompt's opening, its last frame and its code say: the system message is made from the prompt as it is
  // when a question is asked (Agent._messages).
  const script = `
import json
from agent import Agent, JSONSession, ScriptedClient
sent = []
def reply(messages, **options):
    sent.append([message["content"] for message in messages])
    return json.dumps({"choices": [{"message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}]})
agent, session = Agent(system_prompt="rule A", tools=[], client=ScriptedClient(reply)), JSONSession()
agent.run("one", session=session)
agent.system_prompt = "rule B"
agent.run("two", session=session)
print(json.dumps([sent, [message["role"] for message in session.get_items()]]))`;
  const [sent, stored] = JSON.parse(python(["-c", script]));
  assert.deepEqual(sent, [["rule A", "one"], ["rule B", "one", "ok", "two"]]);
  assert.deepEqual(stored, ["user", "assistant", "user", "assistant"]);
  assert.match(figureFrames("system").at(-1).state.caption,
    /If the app changes a rule, the next question goes out with the new one\.$/);
});

test("Tools & Execution's figure is example 03's run: its tools, its message, the call and the tool message",
  { skip: missing }, () => {
  assert.equal(lesson("tools").example, "uv run python -m examples.03_tools --offline");
  const printed = run({ lesson: "tools" }).split("\n");
  const after = (heading) => printed[printed.indexOf(heading) + 1];
  // The call the model writes, as the raw body carries it, and the tool message the registry returns for it.
  const [call] = JSON.parse(after("---- raw body ----")).choices[0].message.tool_calls;
  assert.deepEqual([call.id, call.function.name, call.function.arguments],
    [TOOLS_RUN.call.id, TOOLS_RUN.call.name, TOOLS_RUN.call.arguments]);
  const message = JSON.parse(after("---- tool results ----"));
  assert.deepEqual(message, { role: "tool", tool_call_id: TOOLS_RUN.call.id, content: TOOLS_RUN.result });
  // The tools the example registers, with what each is for, the function config/tools.json runs for it and the
  // names of the parameters its definition sends.
  const definitions = JSON.parse(python(["-c",
    "import json; from agent import ToolRegistry; print(json.dumps(ToolRegistry.from_file().definitions()))"]));
  const config = JSON.parse(readFileSync(new URL("config/tools.json", root), "utf8"));
  assert.deepEqual(TOOLS_RUN.tools, definitions.map(({ function: { name, description, parameters } }) =>
    [name, description, (config.tools ?? config).find((tool) => tool.name === name).handler.split(":")[1],
      Object.keys(parameters.properties)]));
  const source = readFileSync(new URL("examples/03_tools.py", root), "utf8");
  assert.ok(source.includes(`messages=[{"role": "user", "content": ${JSON.stringify(TOOLS_RUN.ask)}}]`));
  // The figure: Tools holds the four, Context gathers what the request offers and carries, then the call, then the
  // tool message; Tools runs add between the two.
  const { rows } = figureRows("tools");
  const frames = figureFrames("tools");
  const last = frames.at(-1);
  // add's definition stands whole, in Tools and as the request carries it, by the names of its parts (R18: the caption
  // says the request carries a description and parameters, so one definition shows them); the other three, each with
  // the same parts, stand by name in Tools.
  const [{ function: add }, ...others] = definitions;
  const described = [`description: ${JSON.stringify(add.description)}`,
    `parameters: ${Object.keys(add.parameters.properties).join(", ")}`];
  assert.deepEqual(last.holds.detailContext.map((key) => [rows[key].said, ...rows[key].lines]), [
    ["tools", `name: ${JSON.stringify(add.name)}`, ...described, `and ${others.length} more definitions`],
    ["user", TOOLS_RUN.ask],
    ["assistant", `name: ${JSON.stringify(call.function.name)}`, `arguments: ${call.function.arguments}`,
      `id: ${JSON.stringify(call.id)}`],
    ["tool", `tool_call_id: ${JSON.stringify(message.tool_call_id)}`, `content: ${JSON.stringify(message.content)}`]]);
  assert.deepEqual(last.holds.detailTools.map((key) => [rows[key].said, ...rows[key].lines, rows[key].tag]), [
    [add.name, ...described, `function: ${TOOLS_RUN.tools[0][2]}`],
    [`${others.length} more`, others.map(({ function: { name } }) => name).join(", "), "the same four parts"],
    ["call", `add(2, 3) returns ${message.content}`, `id ${JSON.stringify(call.id)}`]]);
  for (const { function: each } of definitions) assert.deepEqual(Object.keys(each), ["name", "description", "parameters"]);
  // The model is sent all of a definition but the function, and the frame that says so tags add's function "stays in
  // Tools" (R17), which it says to the end.
  const why = frames.findIndex((frame) => plain(frame.state.caption).includes("stays in Tools"));
  assert.equal(plain(frames[why].state.caption),
    "The name, description and parameters are its definition, sent to the model. The function stays in Tools.");
  for (const [n, { state: { things: { def, keep } } }] of frames.entries())
    assert.deepEqual([def.show, keep.show, keep.at], [n < why, n >= why, def.at], String(n));
  assert.ok(flowMarkup("tools").includes(
    `<span class="flow-tag">function: ${TOOLS_RUN.tools[0][2]}<span class="flow-stays">stays in Tools</span></span>`));
  // The frame that brings the result lights the call's id, and nothing else of the call, beside the tool message's.
  const back = frames.find((frame) => frame.state.things.returned.show);
  assert.equal(back.state.things.calledId.is, "is-new");
  assert.deepEqual([...flowMarkup("tools").matchAll(/class="is-added">([^<]*)</g)].map(([, line]) => decode(line)),
    [`id: ${JSON.stringify(call.id)}`]);
  // The example sends nothing back: no frame lights the line from the Loop to the Model Client after the call.
  const called = frames.findIndex((frame) => frame.state.things.called.show);
  assert.ok(frames.slice(called + 1).every((frame) => !frame.state.active.includes("request")));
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
  // The figure plays the same run: the request the example sends first, with the default system prompt and tools it
  // loads, then each reply and its results, added as one batch, and the answer.
  const system = readFileSync(new URL("config/system.md", root), "utf8");
  const tools = JSON.parse(readFileSync(new URL("config/tools.json", root), "utf8")).map((tool) => tool.name);
  assert.ok(system.startsWith(LOOP_RUN.system) && LOOP_RUN.system.endsWith("."), LOOP_RUN.system);
  assert.deepEqual([LOOP_RUN.tools, LOOP_RUN.ask], [tools, TASKS.sum.ask]);
  const { rows } = figureRows("loop");
  const frames = figureFrames("loop");
  const holds = (frame) => frame.holds.detailContext.map((key) => `${rows[key].said} ${rows[key].lines.join(" ")}${
    rows[key].tag ? ` · ${rows[key].tag}` : ""}`);
  const stages = flowStages("loop");
  assert.equal(stages.length, turns.length);
  const calls = asked.map((batch) => `tool_calls: ${batch.join(", ")}`);
  // The system prompt by its first words, on one line.
  const [role] = holds(frames[0]);
  assert.ok(/^system .{20,} …$/.test(role) && system.startsWith(role.slice(7, -2)), role);
  const head = [role, `tools ${tools.join(", ")}`, `user ${TASKS.sum.ask}`];
  assert.deepEqual(holds(ended(frames, stages[0].name)),
    [...head, `assistant ${calls[0]}`, ...asked[0].map((call, n) => `tool ${results[n]} · ${call}`)]);
  assert.deepEqual(holds(frames.at(-1)), [...head, `assistant ${calls[0]}`,
    ...asked[0].map((call, n) => `tool ${results[n]} · ${call}`), `assistant ${calls[1]}`,
    `tool ${results.at(-1)} · ${asked[1][0]}`, `assistant ${conversation.at(-1).content}`]);
  // Context holds only what the next request carries (R17): a reply and its results stand in Held by the Loop until
  // the Loop adds them, together, in one frame, and the answer until the Loop adds it and stops.
  for (const batch of [["a1", "r1", "r2"], ["a2", "r3"], ["a3"]]) {
    const added = frames.findIndex((frame) => frame.holds.detailContext.includes(batch[0]));
    assert.ok(batch.every((key) => frames[added].state.things[key].is === "is-new"
      && frames[added].holds.detailContext.includes(key)), batch.join());
    assert.ok(batch.every((key) => frames[added - 1].holds.detailHeld.includes(key)
      && !frames[added - 1].holds.detailContext.includes(key)), batch.join());
    assert.ok(frames[added].state.active.includes(batch[0] === "a3" ? "stepStop" : "stepAdd"));
  }
  for (const frame of frames) for (const key of frame.holds.detailContext) assert.ok(!frame.holds.detailHeld.includes(key));
  // The Loop's panel is the outline's six steps; the answer leaves by the check's "no", and the last step adds it and
  // stops.
  assert.deepEqual(LOOP_STEPS, ["Build the request", "Ask the model", "Any tool calls?", "Run the calls",
    "Add to Context", "Add the answer, stop"]);
  const answer = frames.find((frame) => frame.state.things.a3.show);
  assert.ok(answer.state.active.includes("done") && answer.state.active.includes("stepCheck"));
  assert.ok(frames.at(-1).state.active.includes("stepStop") && !frames.at(-1).state.active.includes("stepAdd"));
  // At the lesson's end, ReAct's text stands beside the same run as messages: the task, then every reply and result.
  const react = leadIn("loop", "deeper").split("<section").find((section) => section.includes("ReAct: one text"));
  const messages = react.split("This loop: messages</h4>")[1];
  const shown = [...messages.matchAll(/<div class="sf-row"><span class="[^"]*">([^<]*)<\/span><span>([^<]*)<\/span>/g)]
    .map(([, role, text]) => `${role} ${text}`);
  const said = conversation.filter((m) => m.role !== "user").map((m) => m.role === "tool" ? `tool ${m.content}`
    : m.tool_calls ? `assistant tool_calls: ${asked.shift().join(", ")}` : `assistant ${m.content}`);
  assert.deepEqual(shown, [`user ${TASKS.sum.ask}`, ...said]);
});

test("Streaming's figure reads example 67's own data: lines, and the Loop gets the call only after [DONE]",
  { skip: missing }, () => {
  const printed = run({ lesson: "stream" }).trimEnd().split("\n");
  // The lines the example's scripted provider sends, from its own stream function.
  const lines = python(["-c", "import contextlib, io, runpy\nwith contextlib.redirect_stdout(io.StringIO()):\n"
    + "    found = runpy.run_module('examples.67_stream_pieces')\nprint('\\n'.join(found['stream']([], 'offline')))"])
    .split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6));
  const { rows } = figureRows("stream");
  const keys = ["open", "text1", "text2", "name", "args1", "args2", "finish", "done"];
  assert.equal(lines.length, keys.length);
  // What a line brings, each field by its name: the delta's own, a call's out of its nest, and the finish_reason. Two
  // things in a call's nest are left out, and they bring nothing: the index, 0 on every line, and the one type.
  const brings = ({ delta, finish_reason: finish }) => {
    const [call, ...others] = delta.tool_calls || [];
    if (call) assert.ok(!others.length && call.index === 0 && ["function", undefined].includes(call.type));
    const { name, arguments: args } = call?.function || {};
    return [...["role", "content"].filter((key) => key in delta).map((key) => `${key}: ${JSON.stringify(delta[key])}`),
      ...name ? [`name: ${JSON.stringify(name)}`, `id: ${JSON.stringify(call.id)}`] : [],
      ...args ? [`arguments: ${args}`] : [], ...finish ? [`finish_reason: ${JSON.stringify(finish)}`] : []];
  };
  lines.forEach((line, n) => assert.deepEqual(rows[keys[n]].lines.map((text) => text.trim()),
    line === "[DONE]" ? [line] : brings(JSON.parse(line).choices[0]).map((text) => text.trim()), keys[n]));
  assert.deepEqual(STREAM_RUN.text, field(printed, "text").map((piece) => JSON.parse(piece)));
  assert.deepEqual(STREAM_RUN.arguments, field(printed, "arguments").map((piece) => JSON.parse(piece)));
  assert.equal(field(printed, "call")[0].split(" ")[0], STREAM_RUN.call.name);
  // Beside each line, what Model Client has: the text as it grows, each piece passed on; the call's pieces kept,
  // grey, until [DONE] makes it whole.
  assert.deepEqual(rows.text2.has, [`content: ${field(printed, "content")[0]}`]);
  assert.deepEqual(["text1", "text2"].map((key) => rows[key].tag), Array(2).fill("this piece goes to the Loop"));
  assert.deepEqual(["name", "args1", "args2"].map((key) => [rows[key].tag, rows[key].kind.includes("is-held")]),
    Array(3).fill(["not passed on yet", true]));
  assert.equal(rows.args2.has[1], `arguments: ${STREAM_RUN.arguments.join("")}`);
  assert.equal(`${rows.done.has[0]} ${rows.done.tag}`, field(printed, "complete")[0]);
  assert.equal(rows.finish.has[0], `finish_reason: ${field(printed, "finish")[0]}`);
  // The Loop gets the text as it comes and the call only at the end: no frame of the call lights the line to it.
  const frames = figureFrames("stream");
  const reply = (stage) => frames.filter((frame) => frame.stage === stage).map((frame) => frame.state.active.includes("reply"));
  assert.deepEqual(reply("Text"), [false, false, true, true]);
  assert.deepEqual(reply("Tool call"), [false, false, false, false]);
  assert.deepEqual(reply("Stream ends"), [false, true]);
  assert.ok(frames.at(-1).state.active.includes("execute"));
  // What the Loop has says so in a panel of its own (R22): each text piece as it comes, and the call only in that
  // last frame, which a phone shows with the parts that pass it on, the panel standing first under the overview.
  const [done, last] = frames.slice(-2).map((frame) => frame.state);
  const held = (key) => frames.findIndex((frame) => frame.state.things[key].show);
  assert.deepEqual(["said1", "said2", "whole"].map(held), [2, 3, frames.length - 1]);
  assert.ok(["said1", "said2", "whole"].every((key) => frames[held(key)].state.active.includes("detailHeld")));
  assert.ok(frames.slice(3, -1).every((frame) => frame.holds.detailHeld.join() === "said2"));
  assert.equal(rows.said2.lines.join(" "), STREAM_RUN.text.join(""));
  // A response is one message: at the end one row holds its text and its call, where two read as two replies.
  assert.deepEqual(frames.at(-1).holds.detailHeld, ["whole"]);
  assert.deepEqual(rows.whole.lines, [STREAM_RUN.text.join(""), `tool_calls: ${rows.done.has[0]}`]);
  assert.deepEqual(last.about, ["client", "loop", "tools", "detailHeld"]);
  assert.ok(Object.keys(last.things).every((key) => ["said2", "whole"].includes(key)
    || JSON.stringify(last.things[key]) === JSON.stringify(done.things[key])));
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
  // The wait the lesson's table gives as its example is the retry-after the example's server sends with its 429.
  const waits = lesson("retries").resources.find((block) => block.title === "How long the client waits");
  const [status, headers] = JSON.parse(python(["-c",
    "import json, runpy; print(json.dumps(runpy.run_module('examples.54_retries')['ANSWERS'][0][:2]))"]).trim()
    .split("\n").at(-1));
  assert.equal(status, 429);
  assert.equal(waits.rows[0][1], `**What it asks.** For \`retry-after: ${headers["retry-after"]}\`, that is ${
    headers["retry-after"]} s.`);
  // The backoff is drawn at random: the figure shows one draw, and its sentence says it is this time's.
  const said = flowStages("retries").flatMap((stage, s) => Array.from({ length: stage.frames }, (_, f) =>
    flowState("retries", s, f).caption));
  // It follows the step that says the 503 names no wait, so the wait is the client's own, cut by a random part (R23).
  const step = said.indexOf("So the client backs off: 0.5 s for a first retry, doubled for each next. Here 1 s, minus a "
    + "random part: 0.9 s.");
  assert.ok(step > 0 && said[step - 1].endsWith("does not say how long to wait."), said[step - 1]);
});

test("the first stage's five figures are short, say a plain sentence or two a frame, and grow one overview", () => {
  const ids = ["messages", "system", "tools", "loop", "stream"];
  const PART = /data-part="(\w+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  const seen = {};
  for (const id of ids) {
    const frames = figureFrames(id);
    // 8 to 14 frames in three or four stages, each frame said as captions.mjs says.
    assert.ok(frames.length >= 8 && frames.length <= 14, `${id}: ${frames.length}`);
    assert.ok(flowStages(id).length >= 3 && flowStages(id).length <= 4, id);
    for (const { state: { caption } } of frames) {
      assert.ok(captionFits(caption), `${id}: ${caption}`);
      assert.ok(caption.split(/(?<=[.?!]) (?=[A-Z])/).length <= 2, `${id}: ${caption}`);
    }
    // Each part of the overview stands where it stands in every other figure of the stage, wide and on a phone.
    for (const layout of [undefined, "phone"]) {
      const parts = [...flowMarkup(id, layout && { layout }).matchAll(PART)].filter(([, part]) => !/^(detail|step)/.test(part));
      for (const [, part, ...box] of parts) {
        const where = `${layout ?? "wide"} ${part}`;
        seen[where] ??= box.join();
        assert.equal(box.join(), seen[where], `${id}: ${where}`);
      }
      const names = parts.map(([, part]) => part);
      for (const part of ["client", "loop", "context"]) assert.ok(names.includes(part), `${id}: ${part}`);
      assert.equal(names.includes("tools"), ["tools", "loop", "stream"].includes(id), id);
    }
  }
});
