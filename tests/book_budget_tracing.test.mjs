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
    assert.equal(thing(held), `${row.label} · ${row.reserved} reserved`, held);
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
  // refusal names it as agent/ext/evaluation/budget.py does ("cannot reserve <tokens> of <allowance> tokens").
  const refused = run.find((state) => state.things.refused.show);
  assert.ok(Number(metric(refused, "free")) < rows[2].reserved);
  assert.equal(thing("refused"), `cannot reserve ${rows[2].reserved}`);
  assert.match(read("agent/ext/evaluation/budget.py"), /f"cannot reserve \{tokens\} of \{self\.max_tokens\} tokens"/);
  assert.ok(!refused.things.bHeld.show && !refused.things.bRequest.show, "a refused child sends nothing");
  // Once child a's usage is recorded, the ledger reads as the example prints it, and child b is started again.
  const settled = run.find((state) => state.things.aSpent.show);
  assert.deepEqual([Number(metric(settled, "spent")), Number(metric(settled, "held"))], [afterA, heldA]);
  assert.ok(run.indexOf(settled) < run.findIndex((state) => state.things.bReserve.show));
  // An unknown cost stops a request that would fit; the refusal is the runtime's own.
  const frozen = atEnd("budget", "Cost unknown");
  assert.equal(metric(frozen, "admit"), "stopped");
  assert.ok(Number(metric(frozen, "free")) >= number(thing("again")));
  // The refusal is named as the rest of the page names it, and its sentence gives the runtime's own words.
  assert.equal(thing("frozen"), "cost unknown");
  const refusal = run.find((state) => state.things.frozen.show);
  assert.match(refusal.caption, /“unresolved usage”/);
  assert.match(read("agent/ext/evaluation/budget.py"), /token scope has unresolved usage; reconcile it before another request/);
  // The host's settlement leaves the totals the example prints. The host settles from the provider's records, not by
  // hand, as the example's resolve() call does, and the stage says so.
  assert.match(read("examples/29_shared_budget.py"), /ledger\.resolve\(row\['id'\], row\['revision'\], 40, actor='host'/);
  const end = atEnd("budget", "The host settles");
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
  assert.match(read("agent/ext/evaluation/budget.py"), /'overrun': max\(0, spent \+ held - self\.max_tokens\)/);
  assert.match(read("agent/ext/evaluation/budget.py"), /if tokens > state\['available'\] or state\['overrun'\]:/);
  // A label short enough to share a phone's row; and there each name and value are two rows of the grid the numbers
  // share, so two in a row stand level under names of one line or two.
  assert.ok(flowMarkup("budget").includes("<span>Reserved</span>"));
  assert.match(read("book/learn/tools-walkthrough.css"),
    /@media \(max-width: 600px\) \{\n[^}]*\}\n {2}\.flow-metric \{ grid-row: span 2; grid-template-rows: subgrid; \}/);
});

test("the budget figure starts each hold before its request goes out, and says why an unknown cost stops the rest", () => {
  // Reservation.start moves a hold from reserved to active before any I/O; only an unstarted hold can be released.
  const source = read("agent/ext/evaluation/budget.py");
  assert.match(source, /def start\(self\) -> None:\n.*\n\s+self\.revision = self\.ledger\._change\(self, 'reserved', 'active'\)/);
  assert.match(source, /def release\(self\) -> None:\n.*\n\s+self\.revision = self\.ledger\._change\(self, 'reserved', 'released'/);
  const course = JSON.parse(read("book/learn/curriculum.json"));
  const lesson = course.lessons.find((item) => item.id === "budget");
  assert.ok(lesson.code.includes("agent/ext/evaluation/budget.py::Reservation.start"));
  assert.ok(lesson.codeSteps.Reserve.includes("self.ledger._change(self, 'reserved', 'active')"));
  // Every request the figure sends has its hold marked started first, in the ledger, and the first shows the step.
  const run = frames("budget");
  const thing = said("budget");
  for (const [active, request, label] of [["pActive", "pRequest", "parent · 120"], ["aActive", "aRequest", "child a · 520"],
    ["bActive", "bRequest", "child b · 520"], ["sActive", "sRequest", "parent · 120"]]) {
    assert.equal(thing(active), `${label} reserved · started`);
    const sent = run.find((state) => state.things[request].show);
    assert.ok(sent.things[active].show, `${request} goes out while ${active} is drawn`);
  }
  assert.ok(run.findIndex((state) => state.things.pStart.show) < run.findIndex((state) => state.things.pActive.show));
  // Once new requests are stopped, the figure says why: the hold rests on an estimated input, as the observer reserves
  // estimate(body) plus the cap sent, so the stream may have cost more and what reads as free may be spent.
  const stopped = run.filter((state) => state.stage === "Cost unknown" && metric(state, "admit") === "stopped");
  const why = /^The 20 in was only estimated, so the stream may have cost more than 120\.$/;
  assert.ok(stopped.some((state) => why.test(state.caption)));
  assert.match(source, /receipt = self\.reserve\(input_tokens \+ output, label=label/);
  // Once started, a hold is never given back as unspent, the words the table under "One allowance" uses.
  assert.ok(run.some((state) => /is not given back as unspent; only a known cost settles it/.test(state.caption)));
  assert.ok(stopped.some((state) => state.metrics.free[1] === "warn" && /may already be spent/.test(state.caption)));
  // The lead-in names the guessed output, and the notes say the ledger reaches one machine.
  assert.ok(lesson.concepts.some((item) => item.title === "One machine" && /SQLite/.test(item.text)));
  assert.match(read("book/learn/lead-ins.mjs"), /or a guessed cap when the request sets none/);
  // The note says what the lead-in does not: the guess is the ledger's alone, as the observer's contract says.
  assert.ok(lesson.concepts.some((item) => /guessed cap is \*\*not sent to the model\*\*/.test(item.text)));
  assert.match(source, /The fallback is an estimate and does not set a wire cap\./);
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
  // What the parent saves for the child is a record naming its parent, drawn beside the spans and not one of them;
  // the code calls it a binding, which the code card's docstring names. A span is one attempt at a request.
  const binding = run.findIndex((state) => state.things.binding.show);
  assert.match(run[binding - 1].caption, /^A record naming the child’s parent goes to the Trace Journal\.$/);
  assert.match(run[binding].caption, /^That record is not a span: /);
  assert.equal(metric(run[binding], "spans"), "1");
  assert.match(read("agent/ext/long_running/tracing.py"), /an orphan binding starts no work/);
  assert.match(JSON.parse(read("book/learn/curriculum.json")).lessons.find((item) => item.id === "tracing").codeAbout,
    /`admit_child` saves the record naming the child’s parent, which the code calls a binding, /);
  assert.match(run.find((state) => state.things.try1.show).caption, /^Its first attempt at a request gets a span too/);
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
  const depth = { runDone: 0, act1: 1, act1Done: 1, act2Done: 1, try1Done: 2, try2: 2, rerunDone: 2 };
  const left = Object.fromEntries(Object.keys(depth).map((key) => [key, end.things[key].at[0]]));
  for (const [key, n] of Object.entries(depth)) assert.equal(left[key] - left.runDone, n * (left.act1 - left.runDone), key);
  assert.ok(left.act1 > left.runDone);
  assert.ok(flowMarkup("tracing").match(/data-thing="act1">\s*<span class="flow-pill is-tree/), "a span is a row of a tree");
  const states = new Set(read("agent/ext/long_running/tracing.py").match(/_STATES = \{([^}]+)\}/)[1].match(/'(\w+)'/g)
    .map((word) => word.slice(1, -1)));
  for (const key of ["run", "runDone", "act1", "act1Done", "try1", "try1Done", "try2", "act2", "act2Done", "rerun",
    "rerunDone"]) {
    const state = thing(key).split(" · ").at(-1);
    assert.ok(state === "open" || states.has(state), `${key}: ${state}`);
  }
  // At the end every span has ended, and the journal holds the six the figure saved: the rerun's request is one.
  assert.deepEqual([metric(end, "spans"), metric(end, "open")], ["6", "0"]);
  assert.equal(["runDone", "act1Done", "try1Done", "try2", "act2Done", "rerunDone"]
    .filter((key) => end.things[key].show).length, 6);
  // The lead-in's table names the spans as the runtime does, and says which stages the example runs: the crash and
  // the span marked interrupted are the test's, as the example's docstring says.
  const [, lead] = leadSections("tracing");
  const body = lead.figure.slice(lead.figure.indexOf("<tbody>"));
  const names = [...body.matchAll(/<tr><th[^>]*>([^<]+)<\/th>/g)].map(([, name]) => name.replace(/ \d$/, ""));
  assert.deepEqual([...new Set(names)], [...new Set(spans.map(({ name }) => name))]);
  assert.ok(lead.figure.includes(">interrupted<") && !out.includes("interrupted"));
  // After the figure, and not before it, a sentence names the stages the example plays and the test the crash
  // comes from: it kills the process, and the host marks the spans interrupted, as test_tracing.py's journal.recover
  // does. The host and the input it queues again are said before the figure.
  const after = leadSections("tracing").at(-1);
  assert.ok(after && !after.title && !after.figure);
  assert.deepEqual(flowStages("tracing").map((stage) => stage.name).slice(0, 2).map((name) => after.text.includes(`**${name}**`)), [true, true]);
  assert.match(after.text, /^The example plays the figure’s first two stages, /);
  assert.match(after.text, /The crash comes from tests\/test_tracing\.py, which kills a process mid-run\.$/);
  assert.ok(!leadSections("tracing").slice(0, 3).some((section) => /figure’s first two stages/.test(section.text + (section.note ?? ""))));
  assert.match(leadSections("tracing")[2].text, /^The \*\*host\*\* is the process that schedules children/);
  assert.match(read("tests/test_tracing.py"), /worker\.kill\(\)[\s\S]*journal\.recover\(span\['id'\], span\['revision'\], actor='host'/);
  assert.match(read("examples/36_tracing.py"),
    /tests\/test_tracing\.py kills a worker mid-run, and the host marks the spans it\s+left open interrupted\./);
});

test("the tracing figure draws the host its sentences name, and what it does stands in it on those frames only", () => {
  // The host schedules children: it queues the input as the parent ends, queues it again after the crash and marks
  // the span left open, so it is a process of its own in the figure, and the three frames whose sentences name it
  // show what it does there.
  const figure = flowMarkup("tracing");
  assert.match(figure, /class="flow-part is-frame" data-part="host"/);
  assert.ok(figure.includes(">Host<"));
  const thing = said("tracing");
  assert.deepEqual([thing("queue"), thing("requeue"), thing("mark")],
    ["queue the child’s input", "queue the input again", "mark activation 1"]);
  const run = frames("tracing");
  run.forEach((state, n) => {
    const named = /\bthe host /i.test(state.caption) && state.caption !== run[n - 1]?.caption;
    const acting = ["queue", "requeue", "mark"].some((key) => state.things[key].show && !run[n - 1]?.things[key].show);
    assert.equal(acting, named, `frame ${n}: ${state.caption}`);
  });
  assert.equal(run.filter((state) => state.things.queue.show).length, 1);
  assert.equal(run.filter((state) => state.things.requeue.show).length, 1);
  // The sentence above the table says what an activation and an attempt are, which the table's rows are, before
  // the reader meets them there; the note under it says where a span is saved, the journal the figure draws, and what
  // a crash leaves.
  const [, spans] = leadSections("tracing");
  assert.match(spans.text, /Here a \*\*child\.activation\*\* is a child’s run in one process, a \*\*model\.attempt\*\* one try at a request\.$/);
  assert.match(spans.note, /kept in the \*\*trace journal\*\*: a SQLite file another process can open\. /);
  assert.match(spans.note, /Each span is saved there \*\*before\*\* its work starts, so a crash leaves the span open\.$/);
  assert.match(read("agent/ext/long_running/tracing.py"), /db = sqlite3\.connect\(self\.path, timeout=10\)/);
});

// The restart the tracing figure draws, run for real and offline with the example's reader: worker A dies with its
// request in flight (os._exit in its model call, as a kill would), a new worker's activation of the input it left
// active, the host's recovery of that input, and a new activation after it. Prints one line of JSON.
const RESTART = String.raw`
import json, subprocess, sys, tempfile
from pathlib import Path
from agent import Agent, ScriptedClient
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.long_running.tracing import TraceHook, TraceJournal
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
  // which queues it again, since no answer was saved, the reader is replay-safe and it has attempts left. The rerun
  // is attempt 2, and it sends its request anew.
  assert.deepEqual(run, { admitted: "queued", "worker A exit": 9, "after crash": "active",
    "activation before recovery": "blocked", "after recovery": "queued", "activation after recovery": ["completed", 2],
    "while it runs": ["active"], "after it runs": "completed" });
  // The figure's input takes those statuses in that order, in the runtime's words.
  const states = frames("tracing");
  const inputs = states.map((state) => metric(state, "input")).filter((value, i, all) => value !== all[i - 1]);
  assert.deepEqual(inputs, ["—", run.admitted, run["after crash"], run["after recovery"], ...run["while it runs"],
    run["after it runs"]]);
  // Start again opens with the host's recovery, before Worker B's span: no worker runs the input while it is active.
  // Its sentence gives recover's reason to queue it again: the reader is replay-safe and under max_attempts (its runs
  // left); a lost input that is not would become uncertain instead.
  const start = states.findIndex((state) => state.stage === "Start again");
  assert.match(states[start].caption, /^The host queues the input again: it is safe to repeat and has runs left\.$/);
  assert.match(read("agent/ext/scheduling/children.py"), /and item\['replay_safe'\] and item\['attempts'\] < self\.max_attempts/);
  assert.equal(metric(states[start], "input"), run["after recovery"]);
  assert.ok(states.findIndex((state) => state.things.act2.show) > start);
  // The rerun sends its request anew: a model.attempt span of its own under the new activation, then the request.
  const saved = states.findIndex((state) => state.things.rerun.show);
  assert.ok(saved > states.findIndex((state) => state.things.act2.show));
  assert.ok(states.findIndex((state) => state.things.request2.show) > saved);
  assert.equal(states.at(-1).things.rerunDone.at[0] - states.at(-1).things.act2Done.at[0],
    states.at(-1).things.try1Done.at[0] - states.at(-1).things.act1Done.at[0]);
  // The code card holds only what the page explains: a span saved before its work, the parent saved before a child
  // is admitted, and the mark that ends an old span. Starting again marks the span that the new activation saves.
  const lesson = JSON.parse(read("book/learn/curriculum.json")).lessons.find((item) => item.id === "tracing");
  assert.deepEqual(lesson.code.map((anchor) => anchor.split("::")[1]),
    ["TraceJournal.span", "TraceJournal.admit_child", "TraceJournal.recover"]);
  assert.deepEqual(lesson.codeSteps["Start again"], [["span = self.start(name, **options)", "token = _CURRENT.set(span.context)"]]);
  assert.match(read("agent/ext/long_running/tracing.py"), /with self\.span\('child\.activation', parent=parent,/);
  assert.match(read("agent/ext/scheduling/children.py"), /if item is None or item\['status'\] != 'queued':\n\s+return \{'id': child, 'status': 'blocked' if item else 'completed'\}/);
});

// The restart the tracing figure draws, run for real in the figure's order with examples/36_tracing.py's own
// configuration, its HTTP client against a local server: worker A gets the 503, retries, gets a response and stops
// before the reader saves its answer; the host recovers the input; worker B runs the reader, its observer reading the
// journal once its activation, its request and the response are saved; the host marks the first activation
// interrupted. After each step, the reader's input, how many spans are open, and every span in the order saved, as
// [name, the index of the span it runs under, state, attempt]. Prints one line of JSON.
const REAL_RESTART = String.raw`
import json, os, subprocess, sys, tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib import import_module
from pathlib import Path
from threading import Thread
from agent.ext.long_running.tracing import TraceJournal
from examples._offline import budget_chat, request_evidence_replies

configuration = import_module('examples.36_tracing').configuration

def look(directory, children):
    spans = TraceJournal(Path(directory) / 'traces.sqlite', scope='workflow').spans()
    at = {span['id']: n for n, span in enumerate(spans)}
    [child] = children.children()
    return {'input': children.inputs(child['id'])[0]['status'], 'open': sum(s['state'] == 'active' for s in spans),
            'spans': [[s['name'], at.get(s['parent']), s['state'], (s['attributes'] or {}).get('attempt')]
                      for s in spans]}

class Watch:
    def __init__(self, inner, on):
        self.inner, self.on = inner, on
    def new_series(self):
        return Watch(self.inner.new_series(), self.on)
    def __call__(self, body):
        self.on('activation saved')
        receipt = self.inner(body)
        self.on('request saved')
        return Watch(receipt, self.on)
    def __getattr__(self, name):
        return getattr(self.inner, name)
    def outcome(self, kind, **options):
        self.inner.outcome(kind, **options)
        self.on(kind)

if len(sys.argv) > 1:
    mode, directory, endpoint = sys.argv[1:4]
    trace, children, _, _ = configuration(Path(directory), endpoint)
    def on(step):
        if mode == 'A' and step == 'response':
            os._exit(9)
        if mode == 'B':
            print(json.dumps([step, look(directory, children)]), flush=True)
    agent = children.definitions['reader'].agent
    agent.client.on_attempt = Watch(agent.client.on_attempt, on)
    [child] = children.children()
    trace.activate_child(children, child['id'])
    sys.exit(0)

replies, received = [*request_evidence_replies(), (200, budget_chat(80, 'done again')())], []
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass
    def do_POST(self):
        self.rfile.read(int(self.headers['Content-Length']))
        status, text = replies[len(received)]
        received.append(status)
        data = text.encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Retry-After', '0')
        self.end_headers()
        self.wfile.write(data)

http = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
Thread(target=http.serve_forever, kwargs={'poll_interval': .01}, daemon=True).start()
endpoint = f'http://127.0.0.1:{http.server_port}'
with tempfile.TemporaryDirectory() as directory:
    trace, children, _, _ = configuration(Path(directory), endpoint)
    worker = lambda mode: subprocess.run([sys.executable, '-c', SOURCE, mode, directory, endpoint],
                                         capture_output=True, text=True, timeout=30)
    with trace.span('parent.run'):
        trace.admit_child(children, 'accepted-work', 'reader', 'Read one record')
    steps = [['parent ends', look(directory, children)]]
    a = worker('A')
    steps.append(['worker A stops', look(directory, children)])
    [child] = children.children()
    children.recover(child['id'], children.inputs(child['id'])[0]['revision'], actor='host', reason='worker A stopped')
    steps.append(['host recovers', look(directory, children)])
    b = worker('B')
    steps += [json.loads(line) for line in b.stdout.splitlines()]
    steps.append(['reader finishes', look(directory, children)])
    for span in trace.spans():
        if span['name'] == 'child.activation' and span['state'] == 'active':
            trace.recover(span['id'], span['revision'], actor='host', reason='worker A stopped')
    steps.append(['host marks interrupted', look(directory, children)])
    print(json.dumps({'worker A exit': a.returncode, 'worker B exit': b.returncode, 'requests': received,
                      'steps': steps}))
http.shutdown()
`;

test("the tracing figure's journal is the one the runtime saves across the restart, step by step", (t) => {
  // The script runs itself as each worker, which is why it is given its own source.
  const out = python(["-c", `SOURCE = ${JSON.stringify(REAL_RESTART)}\n${REAL_RESTART}`]);
  if (out === null) return t.skip("python3 is not installed");
  const run = JSON.parse(out.trim().split("\n").at(-1));
  assert.deepEqual([run["worker A exit"], run["worker B exit"], run.requests], [9, 0, [503, 200, 200]]);
  assert.deepEqual(run.steps.map(([name]) => name), ["parent ends", "worker A stops", "host recovers",
    "activation saved", "request saved", "response", "reader finishes", "host marks interrupted"]);
  const step = Object.fromEntries(run.steps);

  // A span as the figure draws it: a step in under the span it runs in, the book's number for an activation, the
  // span's own attempt for a request, and its state, "open" while it is active.
  const name = (spans, n) => {
    const [span, , , attempt] = spans[n];
    const activation = spans.slice(0, n + 1).filter(([other]) => other === "child.activation").length;
    return `${span}${span === "child.activation" ? ` ${activation}` : attempt ? ` ${attempt}` : ""}`;
  };
  const label = (spans) => spans.map(([, under, state], n) =>
    `${under === null ? "" : "↳ "}${name(spans, n)} · ${state === "active" ? "open" : state}`);
  const depth = (spans, n) => (spans[n][1] === null ? 0 : 1 + depth(spans, spans[n][1]));
  // The spans the figure's journal shows at a frame, top to bottom.
  const thing = said("tracing");
  const keys = [...flowMarkup("tracing").matchAll(/data-thing="(\w+)">\s*<span class="flow-pill is-tree/g)]
    .map(([, key]) => key);
  const drawn = (state) => keys.filter((key) => state.things[key].show)
    .sort((a, b) => state.things[a].at[1] - state.things[b].at[1]);
  const states = frames("tracing");
  const indent = states.at(-1).things.act1Done.at[0] - states.at(-1).things.runDone.at[0];

  // Each step's frame: the trace drawn in the journal, how far each span stands in, and the spans saved, still open
  // and the reader's input.
  const first = (key) => states.find((state) => state.things[key].show);
  const recovery = states.find((state) => state.caption.startsWith("The host queues"));
  const frameOf = { "parent ends": atEnd("tracing", "Save first"), "worker A stops": atEnd("tracing", "Crash"),
    "host recovers": recovery, "activation saved": first("act2"), "request saved": first("rerun"),
    response: first("rerunDone"), "reader finishes": first("act2Done"),
    "host marks interrupted": atEnd("tracing", "Close") };
  for (const [name, real] of run.steps) {
    const state = frameOf[name];
    assert.deepEqual(drawn(state).map((key) => thing(key).replace("still open", "open")), label(real.spans), name);
    assert.deepEqual(drawn(state).map((key) => (state.things[key].at[0] - state.things.runDone.at[0]) / indent),
      real.spans.map((_, n) => depth(real.spans, n)), name);
    assert.deepEqual([metric(state, "spans"), metric(state, "open"), metric(state, "input")],
      [String(real.spans.length), String(real.open), real.input], name);
  }
  // The rerun's request is a new one under the second activation, so its attempts count from 1 again, as the
  // sentence says; the lead-in's table lists the spans as the runtime leaves them.
  const end = step["host marks interrupted"].spans;
  assert.deepEqual(end.at(-1), ["model.attempt", 4, "response", 1]);
  assert.match(first("rerun").caption, /its new request counts its attempts from 1\.$/);
  const [, lead] = leadSections("tracing");
  const rows = [...lead.figure.slice(lead.figure.indexOf("<tbody>")).matchAll(/<tr>([\s\S]*?)<\/tr>/g)]
    .map(([, row]) => [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(([, cell]) => cell.replace(/<[^>]+>/g, "")));
  assert.deepEqual(rows, end.map(([, under, state], n) => [name(end, n), under === null ? "—" : name(end, under), state]));

  // The host's step changes the child journal and no span. On its frame the trace stands as the crash left it, no
  // worker stands in the worker's place, the reader is faded, and the input the reader holds goes from active to
  // queued where it stood. Worker B comes in on the next frame, with a sentence of its own, and the reader lights.
  const [before, after] = [states[states.indexOf(recovery) - 1], states[states.indexOf(recovery) + 1]];
  assert.deepEqual(step["host recovers"].spans, step["worker A stops"].spans);
  assert.deepEqual(drawn(recovery), drawn(before));
  assert.ok(["worker-a", "worker-b"].every((part) => recovery.hide.includes(part)) && recovery.off.includes("reader"));
  assert.deepEqual([thing("inActive"), thing("inQueued")],
    [`input · ${step["worker A stops"].input}`, `input · ${step["host recovers"].input}`]);
  assert.ok(before.things.inActive.show && !recovery.things.inActive.show && recovery.things.inQueued.show);
  assert.deepEqual(recovery.things.inQueued.at, before.things.inActive.at);
  assert.ok(!after.hide.includes("worker-b") && !after.off.includes("reader") && !after.things.inQueued.show);
  assert.match(after.caption, /^Process B /);
  // The input's pill comes in as worker A stops, with the sentence that says so.
  assert.equal(first("inActive").stage, "Crash");
  assert.match(first("inActive").caption, /^Process A stops .*input stays active\.$/);
});
