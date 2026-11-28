// Shared Budget and Tracing show what examples/29_shared_budget.py and examples/36_tracing.py print. The figures'
// ledger, spans and numbers are checked here against the examples run for real, and against the runtime's own words:
// the states agent/ext/tracing.py gives a span, and the refusals agent/ext/budget.py raises.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

// The examples run offline with the standard library; python3 is skipped only where it is missing.
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 30000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// Every frame of a figure, in order, with its stage's name; and the words a thing shows, without its markup.
const frames = (id) => flowStages(id).flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState(id, s, frame) })));
const atEnd = (id, name) => frames(id).filter((state) => state.stage === name).at(-1);
const metric = (state, key) => state.metrics[key][0];
const said = (id) => {
  const figure = flowMarkup(id);
  return (key) => figure.match(new RegExp(`data-thing="${key}">([\\s\\S]*?)</div>`))[1]
    .replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, "").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
};
const number = (text) => Number(text.replace(/,/g, "").match(/\d+/)[0]);

test("the budget figure plays the example's ledger: its allowance, each request's reservation and what it spent", (t) => {
  const out = python(["-m", "examples.29_shared_budget"]);
  if (out === null) return t.skip("python3 is not installed");
  // ledger: <label> reserved <n>, <state> at <n>, one line for each request the ledger admitted, in order.
  const rows = [...out.matchAll(/^ledger: (.+) reserved (\d+), (\w+) at (\d+)$/gm)]
    .map(([, label, reserved, state, spent]) => ({ label, reserved: +reserved, state, spent: +spent }));
  assert.deepEqual(rows.map((row) => row.label), ["parent", "child a", "child b", "parent"]);
  assert.ok(rows.every((row) => row.state === "settled"));
  const [, afterA, heldA] = out.match(/^after child a: (\d+) spent; (\d+) held$/m).map(Number);
  const [, spent, available] = out.match(/^after reconciliation: (\d+) spent; (\d+) available$/m).map(Number);
  const [, known] = out.match(/^stream usage: uncertain, (\d+) known$/m).map(Number);
  assert.match(out, /^child b blocked before dispatch: True$/m);
  assert.match(out, /^unknown cost blocks otherwise affordable requests: True$/m);

  const thing = said("budget");
  // The allowance is what is spent and still free once nothing is held.
  assert.equal(number(thing("allowance")), spent + available);
  const allowance = spent + available;
  // Each run's reservation, its hold and what it spent are the example's rows, in the ledger's order.
  const figure = [["pReserve", "pHeld", "pSpent"], ["aReserve", "aHeld", "aSpent"], ["bReserve", "bHeld", "bSpent"],
    ["sReserve", "sHeld", "sSpent"]];
  figure.forEach(([reserve, held, spentAs], n) => {
    const row = rows[n];
    assert.equal(thing(reserve), `reserve ${row.reserved}`, reserve);
    assert.equal(thing(held), `${row.label} · ${row.reserved} held`, held);
    assert.ok(thing(spentAs).startsWith(`${row.label} · ${row.spent} spent`), spentAs);
  });
  // The last row was settled by the host, from the provider's records, and the stream had reported a lower bound.
  assert.ok(thing("sSpent").endsWith("· host"));
  assert.ok(thing("lost").includes(`${known} known`) && known < rows[3].spent);

  const run = frames("budget");
  // What is held, spent and free add up to the allowance at every step.
  for (const state of run) {
    assert.equal(Number(metric(state, "held")) + Number(metric(state, "spent")) + Number(metric(state, "free")),
      allowance, state.caption);
  }
  // Child b is refused while child a's reservation is held: what is free is less than it asks for, and the
  // refusal names it as agent/ext/budget.py does ("cannot reserve <tokens> of <allowance> tokens").
  const refused = run.find((state) => state.things.refused.show);
  assert.ok(Number(metric(refused, "free")) < rows[2].reserved);
  assert.equal(thing("refused"), `cannot reserve ${rows[2].reserved}`);
  assert.match(read("agent/ext/budget.py"), /f"cannot reserve \{tokens\} of \{self\.max_tokens\} tokens"/);
  assert.ok(!refused.things.bHeld.show && !refused.things.bRequest.show, "a refused child sends nothing");
  // Once child a's usage is recorded, the ledger reads as the example prints it, and child b is started again.
  const settled = run.find((state) => state.things.aSpent.show);
  assert.deepEqual([Number(metric(settled, "spent")), Number(metric(settled, "held"))], [afterA, heldA]);
  assert.ok(run.indexOf(settled) < run.findIndex((state) => state.things.bReserve.show));
  // An unknown cost stops a request that would fit; the refusal is the runtime's own.
  const frozen = atEnd("budget", "Cost unknown");
  assert.equal(metric(frozen, "admit"), "stopped");
  assert.ok(Number(metric(frozen, "free")) >= number(thing("again")));
  assert.equal(thing("frozen"), "unresolved usage");
  assert.match(read("agent/ext/budget.py"), /token scope has unresolved usage; reconcile it before another request/);
  // The host's settlement leaves the totals the example prints.
  const end = atEnd("budget", "Settle by hand");
  assert.deepEqual([Number(metric(end, "spent")), Number(metric(end, "free")), Number(metric(end, "held"))],
    [spent, available, 0]);
  assert.ok(end.caption.includes(`${available} tokens`));
});

test("the budget's notes say when the ledger refuses, and its numbers stay level two to a row on a phone", () => {
  // Usage over a reservation is recorded in full; the ledger refuses later requests once the allowance is overdrawn,
  // as reserve() does when spent and held pass max_tokens.
  const course = JSON.parse(read("book/learn/curriculum.json"));
  const concept = course.lessons.find((item) => item.id === "budget").concepts
    .find((item) => item.title === "An estimate, then the real count").text;
  assert.match(concept, /recorded in full, even past the allowance, and once the allowance is overdrawn, later requests are refused\.$/);
  assert.match(read("agent/ext/budget.py"), /'overrun': max\(0, spent \+ held - self\.max_tokens\)/);
  assert.match(read("agent/ext/budget.py"), /if tokens > state\['available'\] or state\['overrun'\]:/);
  // A label short enough to share a phone's row; and there each name and value are two rows of the grid the numbers
  // share, so two in a row stand level under names of one line or two.
  assert.ok(flowMarkup("budget").includes("<span>Held in flight</span>"));
  assert.match(read("book/learn/tools-walkthrough.css"),
    /@media \(max-width: 600px\) \{\n[^}]*\}\n {2}\.flow-metric \{ grid-row: span 2; grid-template-rows: subgrid; \}/);
});

test("the tracing figure plays the example's trace: one parent, an activation under it and two attempts", (t) => {
  const out = python(["-m", "examples.36_tracing"]);
  if (out === null) return t.skip("python3 is not installed");
  // span <name>: under <parent name or ->, <state>, for each span of the parent's trace.
  const spans = [...out.matchAll(/^span ([\w.]+): under ([\w.-]+), (\w+)$/gm)]
    .map(([, name, under, state]) => ({ name, under, state }));
  assert.deepEqual(spans.map(({ name }) => name), ["parent.run", "child.activation", "model.attempt", "model.attempt"]);
  assert.match(out, /^restored caller: True$/m);

  const thing = said("tracing");
  const end = atEnd("tracing", "Close");
  const [parent, activation, ...attempts] = spans;
  // The parent's span ends once its work is saved, before any worker starts, as the example's does.
  assert.equal(thing("runDone"), `${parent.name} · ${parent.state}`);
  const run = frames("tracing");
  const ended = run.findIndex((state) => state.things.runDone.show);
  assert.ok(ended >= 0 && ended < run.findIndex((state) => state.things.read.show));
  // The worker reads the reader's parent from the journal, and the activation is saved under it.
  assert.equal(metric(atEnd("tracing", "Save first"), "parent"), activation.under);
  assert.ok(run.find((state) => state.things.act1.show).caption.includes(`under ${activation.under}`));
  // The two attempts end as the example's do, side by side under the activation; the first is the example's 503.
  assert.ok(attempts.every((span) => span.under === activation.name));
  // Each span is drawn under the name the runtime gives it, numbered where two share one.
  assert.deepEqual([thing("try1Done"), thing("try2")], attempts.map((span, n) => `↳ ${span.name} ${n + 1} · ${span.state}`));
  assert.equal(thing("failed"), "HTTP 503");
  assert.match(read("examples/_offline.py"), /def request_evidence_replies[\s\S]*?\(503, /);
  // The activation that a fresh worker starts ends as the example's does.
  assert.equal(thing("act2Done"), `↳ ${activation.name} 2 · ${activation.state}`);
  assert.equal(thing("act1"), `↳ ${activation.name} 1 · open`);
  // A span stands from its left edge, a step in for each span it runs under, so spans of one depth line up.
  const depth = { runDone: 0, act1: 1, act1Done: 1, act2Done: 1, try1Done: 2, try2: 2, try3Done: 2 };
  const left = Object.fromEntries(Object.keys(depth).map((key) => [key, end.things[key].at[0]]));
  for (const [key, n] of Object.entries(depth)) assert.equal(left[key] - left.runDone, n * (left.act1 - left.runDone), key);
  assert.ok(left.act1 > left.runDone);
  assert.ok(flowMarkup("tracing").match(/data-thing="act1">\s*<span class="flow-pill is-tree/), "a span is a row of a tree");
  // Every state a span is drawn in is one agent/ext/tracing.py gives a span, or open.
  const states = new Set(read("agent/ext/tracing.py").match(/_STATES = \{([^}]+)\}/)[1].match(/'(\w+)'/g)
    .map((word) => word.slice(1, -1)));
  for (const key of ["run", "runDone", "act1", "act1Done", "try1", "try1Done", "try2", "act2", "act2Done", "try3",
    "try3Done"]) {
    const state = thing(key).split(" · ").at(-1);
    assert.ok(state === "open" || states.has(state), `${key}: ${state}`);
  }
  // At the end every span has ended, and the journal holds the six the figure saved: the rerun's request is one.
  assert.deepEqual([metric(end, "spans"), metric(end, "open")], ["6", "0"]);
  assert.equal(["runDone", "act1Done", "try1Done", "try2", "act2Done", "try3Done"]
    .filter((key) => end.things[key].show).length, 6);
  // The lead-in's table names the spans as the runtime does, and says which stages the example runs: the crash and
  // the span marked interrupted are the test's, as the example's docstring says.
  const [, lead] = leadSections("tracing");
  const body = lead.figure.slice(lead.figure.indexOf("<tbody>"));
  const names = [...body.matchAll(/<tr><th[^>]*>([^<]+)<\/th>/g)].map(([, name]) => name.replace(/ \d$/, ""));
  assert.deepEqual([...new Set(names)], [...new Set(spans.map(({ name }) => name))]);
  assert.ok(lead.figure.includes(">interrupted<") && !out.includes("interrupted"));
  assert.deepEqual(flowStages("tracing").map((stage) => stage.name).slice(0, 2).map((name) => lead.note.includes(`**${name}**`)), [true, true]);
  // The note says the figure's stages are the figure's, and who does what in the test: it kills the worker, and the
  // host marks the spans interrupted, as test_tracing.py's journal.recover does.
  assert.match(lead.note, /^The example plays the figure’s first two stages, /);
  assert.match(lead.note, /tests\/test_tracing\.py kills a worker mid-run, and the host marks its spans interrupted\.$/);
  assert.match(read("tests/test_tracing.py"), /worker\.kill\(\)[\s\S]*journal\.recover\(span\['id'\], span\['revision'\], actor='host'/);
  assert.match(read("examples/36_tracing.py"), /tests\/test_tracing\.py kills a worker mid-run, and the host marks its spans\s+interrupted\./);
});

// The restart the tracing figure draws, run for real and offline with the example's reader: worker A dies with its
// request in flight (os._exit in its model call, as a kill would), a new worker's activation of the input it left
// active, the host's recovery of that input, and a new activation after it. Prints one line of JSON.
const RESTART = String.raw`
import json, subprocess, sys, tempfile
from pathlib import Path
from agent import Agent, ScriptedClient
from agent.ext.children import ChildDefinition, ChildJournal
from agent.ext.tracing import TraceHook, TraceJournal
from examples._offline import budget_chat

def journal(root, respond):
    return ChildJournal(root / 'children.sqlite', [ChildDefinition('reader', 'Read',
        Agent(client=ScriptedClient(respond), hooks=[TraceHook()], compact_at=None), replay_safe=True)],
        parent='supervisor')

if len(sys.argv) > 1:
    import os
    def crash(**options):
        os._exit(9)
    root = Path(sys.argv[1])
    children = journal(root, crash)
    [child] = children.children()
    TraceJournal(root / 'traces.sqlite', scope='workflow').activate_child(children, child['id'])
    sys.exit(0)

with tempfile.TemporaryDirectory() as directory:
    root, seen = Path(directory), []
    def answer(**options):
        seen.append(status())
        return budget_chat(80, 'done')(**options)
    trace, children = TraceJournal(root / 'traces.sqlite', scope='workflow'), journal(root, answer)
    with trace.span('parent.run'):
        trace.admit_child(children, 'accepted-work', 'reader', 'Read one record')
    [child] = children.children()
    status = lambda: children.inputs(child['id'])[0]['status']
    out = {'admitted': status()}
    worker = subprocess.run([sys.executable, '-c', SOURCE, directory], timeout=30)
    out['worker A exit'], out['after crash'] = worker.returncode, status()
    out['activation before recovery'] = trace.activate_child(children, child['id'])['status']
    children.recover(child['id'], children.inputs(child['id'])[0]['revision'], actor='host', reason='worker A stopped')
    out['after recovery'] = status()
    record = trace.activate_child(children, child['id'])
    out['activation after recovery'] = [record['status'], record['attempt']]
    out['while it runs'], out['after it runs'] = seen, status()
    print(json.dumps(out))
`;

test("a worker that starts again runs the reader only once the host recovers its input, as children.py does", (t) => {
  // The script runs itself as worker A, which is why it is given its own source.
  const out = python(["-c", `SOURCE = ${JSON.stringify(RESTART)}\n${RESTART}`]);
  if (out === null) return t.skip("python3 is not installed");
  const run = JSON.parse(out.trim().split("\n").at(-1));
  // A new worker cannot run an input still active: its activation is blocked until the host recovers the input,
  // which queues it again, since no answer was saved and the reader is replay-safe. The rerun is attempt 2, and it
  // sends its request anew.
  assert.deepEqual(run, { admitted: "queued", "worker A exit": 9, "after crash": "active",
    "activation before recovery": "blocked", "after recovery": "queued", "activation after recovery": ["completed", 2],
    "while it runs": ["active"], "after it runs": "completed" });
  // The figure's input takes those statuses in that order, in the runtime's words.
  const states = frames("tracing");
  const inputs = states.map((state) => metric(state, "input")).filter((value, i, all) => value !== all[i - 1]);
  assert.deepEqual(inputs, ["—", run.admitted, run["after crash"], run["after recovery"], ...run["while it runs"],
    run["after it runs"]]);
  // Start again opens with the host's recovery, before Worker B's span: no worker runs the input while it is active.
  const start = states.findIndex((state) => state.stage === "Start again");
  assert.match(states[start].caption, /^The host recovers the reader’s input and queues it/);
  assert.equal(metric(states[start], "input"), run["after recovery"]);
  assert.ok(states.findIndex((state) => state.things.act2.show) > start);
  // The rerun sends its request anew: a model.attempt span of its own under the new activation, then the request.
  const thing = said("tracing");
  const saved = states.findIndex((state) => state.things.try3.show);
  assert.ok(saved > states.findIndex((state) => state.things.act2.show));
  assert.ok(states.findIndex((state) => state.things.request2.show) > saved);
  assert.equal(thing("try3Done"), "↳ model.attempt 3 · response");
  assert.equal(states.at(-1).things.try3Done.at[0] - states.at(-1).things.act2Done.at[0],
    states.at(-1).things.try1Done.at[0] - states.at(-1).things.act1Done.at[0]);
  // The code card marks the line of ChildJournal.recover that queues the input again.
  const lesson = JSON.parse(read("book/learn/curriculum.json")).lessons.find((item) => item.id === "tracing");
  assert.ok(lesson.code.includes("agent/ext/children.py::ChildJournal.recover"));
  assert.ok(lesson.codeSteps["Start again"].includes("status = 'completed' if record else ('queued' if safe else 'uncertain')"));
  assert.match(read("agent/ext/children.py"), /if item is None or item\['status'\] != 'queued':\n\s+return \{'id': child, 'status': 'blocked' if item else 'completed'\}/);
});
