// The figures take the forms of the AI elements: a film's tool call is a Tool line, an approval a Confirmation and a
// child run a Subagent line; a flow's tool call carries its tool's icon; a schedule's status is a pill. The demo page
// and the figures draw them from one place.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { ICONS, STATUS, TOOL_ICONS, icon, status, toolIcon } from "../book/learn/elements.mjs";
import { KINDS, eventKind } from "../book/learn/film-kit.mjs";
import { events, films } from "../book/learn/films.mjs";
import { flowMarkup } from "../book/learn/flow.mjs";
import { lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { logMarkup, usageMarkup } from "../book/learn/player.mjs";

const learn = (name) => readFileSync(new URL(`../book/learn/${name}`, import.meta.url), "utf8");
const settingsOf = (spec) => spec.controls.reduce(
  (all, control) => all.flatMap((settings) => control.options.map((o) => ({ ...settings, [control.key]: o.value }))), [{}]);
const everyRun = () => Object.entries(films).flatMap(([id, spec]) => settingsOf(spec).map((settings) => [id, settings, events(id, settings)]));
const find = (run, label) => {
  const event = run.events.find((e) => e.label.startsWith(label));
  assert.ok(event, `no event ${label}`);
  return event;
};

test("an event that says nothing is a message when you or the model wrote it, and a step otherwise", () => {
  assert.equal(eventKind({ actor: "you", label: "Hi" }), "message");
  assert.equal(eventKind({ actor: "model", label: "Hello" }), "message");
  for (const actor of ["loop", "runtime", "session", "tool", "error"]) assert.equal(eventKind({ actor }), "step", actor);
  assert.equal(eventKind({ actor: "you", kind: "approval", status: "approved" }), "approval");
});

test("every call, approval and child run in a film says how it stands, and a call names a tool with an icon", () => {
  const states = { call: ["completed", "error", "running", "skipped"], approval: ["waiting", "approved", "rejected"],
    child: ["running", "completed", "error", "skipped"] };
  for (const [id, settings, run] of everyRun()) {
    for (const event of run.events) {
      const kind = eventKind(event);
      const what = `${id} ${JSON.stringify(settings)}: ${event.label}`;
      assert.ok(KINDS.includes(kind), what);
      if (kind === "message" || kind === "step") assert.equal(event.status, undefined, what);
      else assert.ok(states[kind].includes(event.status), `${what}: ${event.status}`);
      if (kind === "call") assert.ok(ICONS[toolIcon(event.tool)], `${what}: ${event.tool} has an icon`);
      // A call that never ran says so in its status as well as its line.
      if (event.skipped && kind === "call") assert.equal(event.status, "skipped", what);
      // Who wrote a message is still told by its role chip, so a message is never a call.
      if (event.actor === "model") assert.notEqual(kind, "call", what);
    }
  }
});

test("each film's calls, approvals and child runs are the events the run makes of them", () => {
  const loop = events("loop", { task: "sum" });
  assert.deepEqual(loop.events.filter((e) => eventKind(e) === "call").map((e) => [e.tool, e.status]),
    [["add", "completed"], ["add", "completed"], ["add", "completed"]]);
  // The model's reply that asks for the call stays a message; the call is the tool's row.
  assert.equal(eventKind(find(loop, "tool_calls: add(5, 9)")), "message");

  for (const [decision, word] of [["approved", "approved"], ["rejected", "rejected"], ["pending", "waiting"]]) {
    const run = events("approvals", { decision });
    const asked = find(run, "pending_approvals → [a1");
    assert.deepEqual([eventKind(asked), asked.status], ["approval", "waiting"]);
    const answer = find(run, "resolve(a1");
    assert.deepEqual([eventKind(answer), answer.status], ["approval", word], decision);
  }
  const rejected = events("approvals", { decision: "rejected" });
  assert.deepEqual([find(rejected, "record_order").kind, find(rejected, "record_order").status], ["call", "skipped"]);
  assert.equal(find(events("approvals", { decision: "approved" }), "record_order").status, "completed");

  const subagents = events("subagents", { maxRunning: 1 });
  assert.deepEqual([eventKind(find(subagents, "0 running < 1 → start agent-1")), find(subagents, "0 running").status],
    ["child", "running"]);
  assert.deepEqual([eventKind(find(subagents, "completed at t=2")), find(subagents, "completed at t=2").status],
    ["child", "completed"]);
  const refused = find(subagents, "ValueError: 1 subagents");
  assert.deepEqual([refused.kind, refused.tool, refused.status], ["call", "spawn_agent", "error"]);

  // The meals clerk's first write fails where the Board compares revisions, and goes through in a plain file.
  const second = (keeper) => events("coordination", { keeper }).events
    .find((e) => e.tag === "meals" && ["publish_task", "write_report"].includes(e.tool));
  assert.equal(second("board").status, "error");
  assert.equal(second("file").status, "completed");
  assert.equal(find(events("trajectory", {}), "write_file → OSError").status, "error");
});

test("a film's log draws a call as a Tool line, an approval as a Confirmation and a child run as a Subagent line", () => {
  const rows = (id, settings) => {
    const run = events(id, settings);
    const markup = logMarkup(run, run.events.length - 1, false);
    return markup.split("<li ").slice(1);
  };
  // A label may hold break opportunities, whole calls and whole hyphenated words (rowLabel), which the words it is
  // found by do not.
  const row = (list, text) => list.find((item) =>
    item.replaceAll("<wbr>", "").replace(/<span class="player-(?:call|word)">|<\/span>/g, "").includes(text));
  const loop = rows("loop", { task: "sum" });
  const added = row(loop, "add(2, 3) → 5");
  assert.match(added, /class="player-row is-call actor-tool"/);
  assert.ok(added.includes(icon("wrench")), "a tool the icons do not name takes the wrench");
  assert.ok(added.includes(status("completed")) && added.includes(">Completed</span>"), "its status is in words");
  assert.doesNotMatch(added, /player-chip/);
  // A file tool takes the file's icon.
  assert.ok(row(rows("resolved", films.resolved.defaults), "write_file(results.json)").includes(icon("file-pen-line")));
  // A message keeps its role chip.
  assert.match(row(loop, "Compute (2 + 3)"), /class="player-row is-message actor-you"[\s\S]*player-chip actor-you">user</);
  // A step of the Agent Loop's film is the Loop's own, not the app's, so its chip names the Loop, in the app's gray.
  assert.match(row(loop, "execute the tool"), /is-step[\s\S]*player-chip actor-loop">loop</);

  const approved = rows("approvals", { decision: "approved" });
  assert.match(row(approved, "pending_approvals"), /is-approval[\s\S]*data-tone="warn"[\s\S]*>Waiting</);
  assert.ok(row(approved, "pending_approvals").includes(icon("shield-alert")));
  assert.ok(row(approved, "resolve(a1").includes(icon("shield-check")) && row(approved, "resolve(a1").includes(">Approved<"));
  const rejected = rows("approvals", { decision: "rejected" });
  assert.ok(row(rejected, "resolve(a1").includes(icon("shield-x")) && row(rejected, "resolve(a1").includes(">Rejected<"));
  assert.ok(row(rejected, "never runs").includes(">Not run<"));

  const children = rows("subagents", { maxRunning: 2 });
  assert.match(row(children, "start agent-1"), /is-child[\s\S]*>Running</);
  assert.ok(row(children, "start agent-1").includes(icon("network")));
  assert.match(row(children, "completed at t=3"), /is-child[\s\S]*>Completed</);
  // A step or a message carries no status.
  assert.doesNotMatch(row(children, "commit · assistant"), /ae-status/);
});

test("the next request reads out what it fills of its window, at a width its numbers cannot change", () => {
  const bar = films.program.bars[0];
  assert.equal(bar.context, true);
  const markup = usageMarkup([{ size: 630 }], bar);
  assert.match(markup, /min-width:19ch">630 \/ 1,000 units<[\s\S]*>63%</);
  assert.ok(markup.includes(icon("scan-text", "is-session")));
  // The loop's bar is the list of messages the run holds: it has no window, since the loop never stops for room.
  assert.ok(!films.loop.bars[0].context);
});

test("a tool's icon is named by the tool, and every status has words and a tone", () => {
  for (const [tool, name] of Object.entries(TOOL_ICONS)) assert.ok(ICONS[name], `${tool}: ${name}`);
  assert.equal(toolIcon("read_file"), "file-text");
  assert.equal(toolIcon("run_command"), "terminal");
  assert.equal(toolIcon("an_unknown_tool"), "wrench");
  for (const [state, [words, tone]] of Object.entries(STATUS)) {
    assert.ok(words, state);
    assert.ok(["", "run", "ok", "warn", "bad"].includes(tone), state);
    assert.ok(status(state).includes(`${words}</span>`), state);
  }
  // Every icon is a Lucide drawing of lines on the 24-unit grid: no glyph, no fill of its own.
  for (const [name, drawing] of Object.entries(ICONS)) assert.match(drawing, /^(<(path|circle|rect|ellipse)\b[^>]*\/>)+$/, name);
});

test("a flow's tool call carries its tool's icon, and a call that is stopped keeps its width", () => {
  // A call names the tool it calls, which the tests read; the reader sees its icon.
  const calls = (id) => flowMarkup(id).replace(/ data-tool="[^"]+"/g, "");
  assert.match(flowMarkup("mcp-loading"), /flow-pill is-call" data-tool="find_tools">/);
  const loading = calls("mcp-loading");
  assert.ok(loading.includes(`flow-pill is-call">${icon("search", "flow-tool")}find_tools`));
  // A tool the book has no drawing for takes the wrench, as call_tool does.
  assert.ok(loading.includes(`flow-pill is-call">${icon("wrench", "flow-tool")}<span class="flow-called">call_tool`));
  for (const [id, name] of [["durable", "database"], ["approvals", "database"], ["coordination", "database"],
    ["injection", "globe"]]) {
    assert.ok(calls(id).includes(`flow-pill is-call">${icon(name, "flow-tool")}`), `${id}: ${name}`);
  }
  // A shell command the model proposes is a card with the terminal's icon on its first row. The Coding Agents figures
  // and Final State show a call as the message Context holds instead, its tool and arguments as the model sends them
  // (book_coding, book_final_state), and Outcomes as the trial's record keeps it (book_evidence_figures).
  assert.ok(flowMarkup("safety")
    .includes(`flow-card is-call"><span class="flow-row">${icon("terminal", "flow-tool")}`));
  const css = learn("tools-walkthrough.css");
  assert.match(css, /\.is-stopped :is\(\.flow-pill, \.flow-card\)\.is-call \.flow-tool \{ display: none; \}/);
});

test("a lesson diagram's status is a pill of its tone, so a schedule reads as a queue", () => {
  for (const id of Object.keys(lessonDiagrams)) {
    for (let at = 0; at < 30; at++) {
      for (const [cell, state] of Object.entries(lessonDiagramState(id, at).cells)) {
        assert.ok(["idle", "quiet", "active", "ok", "bad"].includes(state.tone), `${id} ${at} ${cell}: ${state.tone}`);
      }
    }
  }
  const css = learn("lesson-diagrams.css");
  for (const tone of ["active", "ok", "bad"]) assert.match(css, new RegExp(`\\.diagram-datum\\[data-tone="${tone}"\\] \\{ --pill-ink`));
  assert.match(css, /\.diagram-status > span::before \{[^}]*border-radius: 50%;[^}]*background: currentColor;/);
});

test("the demo page and the book load the same element styles and icons", () => {
  const demo = learn("ai-elements.html");
  assert.ok(demo.includes('href="./elements.css"'));
  assert.ok(learn("index.html").includes('href="learn/elements.css"'));
  // The demo's icons come from elements.mjs, so its page holds no drawing of its own.
  assert.doesNotMatch(demo, /<symbol /);
  assert.match(learn("ai-elements.mjs"), /import \{ sprite \} from "\.\/elements\.mjs"/);
  for (const [, name] of demo.matchAll(/<use href="#i-([a-z-]+)"/g)) assert.ok(ICONS[name], name);
  // A rule the figures share lives in elements.css alone.
  const own = learn("ai-elements.css");
  for (const selector of [".ae-status", ".ae-icon", ".ae-line", ".ae-usage", ".ae-pulse"]) {
    const rule = new RegExp(`^\\${selector} \\{`, "m");
    assert.match(learn("elements.css"), rule, selector);
    assert.doesNotMatch(own, rule, `${selector} is not drawn twice`);
  }
});
