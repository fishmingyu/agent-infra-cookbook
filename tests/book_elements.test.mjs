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
  const loop = events("loop", { task: "copy" });
  assert.deepEqual(loop.events.filter((e) => eventKind(e) === "call").map((e) => [e.tool, e.status]),
    [["read_file", "completed"], ["write_file", "completed"]]);
  // The model's reply that asks for the call stays a message; the call is the tool's row.
  assert.equal(eventKind(find(loop, "tool_calls: write_file")), "message");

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

  // Bo's stale publish fails where the board compares revisions, and goes through where it does not.
  const stale = (publish) => events("coordination", { publish }).events
    .find((e) => e.label.startsWith('publish_task("appendix", 1, "report", 0'));
  assert.equal(stale("refuse").status, "error");
  assert.equal(stale("unchecked").status, "completed");
  assert.equal(find(events("trajectory", {}), "save_file → OSError").status, "error");
});

test("a film's log draws a call as a Tool line, an approval as a Confirmation and a child run as a Subagent line", () => {
  const rows = (id, settings) => {
    const run = events(id, settings);
    const markup = logMarkup(run, run.events.length - 1, false);
    return markup.split("<li ").slice(1);
  };
  const row = (list, text) => list.find((item) => item.includes(text));
  const loop = rows("loop", { task: "copy" });
  const read = row(loop, "read_file(&quot;notes.txt&quot;) →");
  assert.match(read, /class="player-row is-call actor-tool"/);
  assert.ok(read.includes(icon("file-text")), "a read takes the file's icon");
  assert.ok(read.includes(status("completed")) && read.includes(">Completed</span>"), "its status is in words");
  assert.doesNotMatch(read, /player-chip/);
  assert.ok(row(loop, "&quot;hi Ada&quot;) → &quot;saved&quot;").includes(icon("file-pen-line")));
  // A message keeps its role chip.
  assert.match(row(loop, "Copy notes.txt"), /class="player-row is-message actor-you"[\s\S]*player-chip actor-you">user</);
  assert.match(row(loop, "execute the tool"), /is-step[\s\S]*player-chip actor-loop">app</);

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
  const bar = films.loop.bars[0];
  assert.equal(bar.context, true);
  const markup = usageMarkup([{ size: 1 }, { size: 3 }], bar);
  assert.match(markup, /ae-usage-count" style="min-width:14ch">4 \/ 6 messages</);
  assert.match(markup, /ae-usage-share">67%</);
  assert.ok(markup.includes(icon("scan-text", "is-session")));
  assert.match(usageMarkup([{ size: 630 }], films.program.bars[0]), /min-width:19ch">630 \/ 1,000 units<[\s\S]*>63%</);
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
  const hooks = flowMarkup("hooks");
  assert.ok(hooks.includes(`flow-pill is-call">${icon("file-text", "flow-tool")}read config.env`));
  assert.ok(hooks.includes(`flow-pill is-call">${icon("file-pen-line", "flow-tool")}`));
  for (const [id, name] of [["workspace", "search"], ["testloop", "terminal"], ["commands", "terminal"], ["durable", "database"],
    ["approvals", "database"], ["trajectory", "file-pen-line"], ["checkpoints", "file-pen-line"], ["mcp", "wrench"]]) {
    assert.ok(flowMarkup(id).includes(`flow-pill is-call">${icon(name, "flow-tool")}`), `${id}: ${name}`);
  }
  // A shell command the model proposes is a card with the terminal's icon on its first row.
  assert.ok(flowMarkup("safety").includes(`flow-card is-call"><span class="flow-row">${icon("terminal", "flow-tool")}`));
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
