import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BUDGET_RUN, flowMarkup, flowStages, flowState, TRACE_INPUT, TRACE_SPANS } from "../book/learn/flow.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";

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
  return (key) => figure.match(new RegExp(`data-thing="${key}">([\\s\\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)`))[1]
    .replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, "").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
};
const number = (text) => Number(text.replace(/,/g, "").match(/\d+/)[0]);

test("the budget figure plays the example's ledger: each request's reservation, its state and what it reported", (t) => {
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
  // The ledger's table holds the example's first three rows in its order: each label, what it reserved, and what it
  // reported. The fourth, the parent's stream, stands under Go deeper.
  const allowance = spent + available, settledBefore = spent - rows[3].spent;
  rows.slice(0, 3).forEach((row, n) => {
    assert.deepEqual([thing(`r${n + 1}`), number(thing(`v${n + 1}`)), thing(`s${n + 1}s`), number(thing(`n${n + 1}`))],
      [row.label, row.reserved, "settled", row.spent], row.label);
  });
  assert.ok(!flowMarkup("budget").includes('data-thing="r4"'));
  const run = frames("budget");
  // One bar says what is spent, reserved and available, and the three add up to the allowance at every step.
  const bar = (state) => {
    const [key] = Object.keys(BUDGET_RUN.bars).filter((name) => state.things[name].show);
    return thing(key).match(/\d+/g).map(Number);
  };
  for (const state of run) assert.equal(bar(state).reduce((a, b) => a + b), allowance, state.caption);
  // Child b is refused while child a's tokens are reserved: less is available than it asks for, no row is written
  // for it, and the refusal is the runtime's ("cannot reserve <tokens> of <allowance> tokens").
  const refused = run.find((state) => state.things.x1.show);
  assert.ok(bar(refused)[2] < rows[2].reserved && !refused.things.r3.show, "a refused child sends nothing");
  assert.match(thing("x1"), new RegExp(`cannot reserve ${rows[2].reserved} of ${allowance} tokens$`));
  assert.match(read("agent/ext/evaluation/budget.py"), /f"cannot reserve \{tokens\} of \{self\.max_tokens\} tokens"/);
  // Once child a's usage is recorded, the bar reads as the example prints it, and child b asks again after that.
  const settled = run.find((state) => state.things.s2s.show);
  assert.deepEqual(bar(settled).slice(0, 2), [afterA, heldA]);
  assert.ok(run.indexOf(settled) < run.findIndex((state) => state.things.r3.show));
  // The figure ends on what the three requests have cost of the allowance.
  const end = run.at(-1);
  assert.deepEqual(bar(end), [settledBefore, 0, allowance - settledBefore]);
  assert.equal(end.caption,
    `Together the three runs have spent ${settledBefore} of the one allowance of ${allowance}.`);
  // Under Go deeper, what the example does next: a stream that drops leaves its cost unknown, which stops a request
  // that would fit, until the app settles the row from the provider's records, as the example's resolve() call does.
  const stream = leadSections("budget").at(-1);
  const cells = [...stream.figure.split("<tbody>")[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)]
    .map(([, cell]) => cell.replace(/<[^>]+>/g, "").trim());
  assert.match(stream.sub, new RegExp(`with ${rows[3].reserved} tokens reserved$`));
  assert.ok(known < rows[3].spent && allowance - settledBefore - rows[3].reserved >= rows[3].reserved);
  assert.deepEqual(cells, [`The connection drops after ${known} tokens.`, `${rows[3].reserved} reserved, cost unknown`,
    `refused, though ${allowance - settledBefore - rows[3].reserved} are available`,
    "The app finds the cost in the provider’s records.", `settled at ${rows[3].spent}`,
    `sent, with ${available} available`]);
  assert.ok(stream.figure.includes(`A new request for ${rows[3].reserved}`));
  assert.match(stream.text, /\*\*refuses every new request\*\* until the app settles that row\.$/);
  assert.match(read("agent/ext/evaluation/budget.py"), /token scope has unresolved usage; reconcile it before another request/);
  assert.ok(read("examples/29_shared_budget.py").includes("ledger.resolve(row['id'], row['revision'], 40, "
    + "actor='host', reason='authored provider accounting receipt')"));
});

test("the budget's notes say when the ledger refuses, and its numbers stay level two to a row on a phone", () => {
  // Usage over a reservation is recorded in full; the ledger refuses later requests once the allowance is overdrawn,
  // as reserve() does when spent and held pass max_tokens.
  const course = JSON.parse(read("book/learn/curriculum.json"));
  const concept = course.lessons.find((item) => item.id === "budget").concepts
    .find((item) => item.title === "An estimate, then the real cost").text;
  assert.match(concept, /\*\*recorded in full\*\*, and once the allowance is overdrawn, later requests are refused\.$/);
  assert.match(read("agent/ext/evaluation/budget.py"), /'overrun': max\(0, spent \+ held - self\.max_tokens\)/);
  assert.match(read("agent/ext/evaluation/budget.py"), /if tokens > state\['available'\] or state\['overrun'\]:/);
  // Labels short enough to share a phone's row; and there each name and value are two rows of the grid the numbers
  // share, so two in a row stand level under names of one line or two.
  for (const label of ["Asks for", "The ledger"]) assert.ok(flowMarkup("budget").includes(`<span>${label}</span>`), label);
  assert.match(read("book/learn/tools-walkthrough.css"),
    /@media \(max-width: 600px\) \{\n[^}]*\}\n {2}\.flow-metric \{ grid-row: span 2; grid-template-rows: subgrid; \}/);
});

test("the budget figure marks a row sent as its request goes out, in the page's words for the ledger's states", () => {
  // Reservation.start moves a row from reserved to active before any I/O; only an unstarted one can be released.
  const source = read("agent/ext/evaluation/budget.py");
  assert.match(source, /def start\(self\) -> None:\n.*\n\s+self\.revision = self\.ledger\._change\(self, 'reserved', 'active'\)/);
  assert.match(source, /def release\(self\) -> None:\n.*\n\s+self\.revision = self\.ledger\._change\(self, 'reserved', 'released'/);
  const course = JSON.parse(read("book/learn/curriculum.json"));
  const lesson = course.lessons.find((item) => item.id === "budget");
  assert.ok(lesson.code.includes("agent/ext/evaluation/budget.py::Reservation.start"));
  assert.ok(lesson.codeSteps.Reserve.includes("self.ledger._change(self, 'reserved', 'active')"));
  // The page has one word for each state and the code's words stand in the code: a row that is sent is `active` there,
  // one whose cost is unknown `uncertain`, and nowhere else does the page say them, `held`, or the host for the app.
  for (const code of Object.values(BUDGET_RUN.states)) assert.ok(source.includes(`'${code}'`), code);
  const thing = said("budget");
  for (const [key, word] of [["s1r", "reserved"], ["s1a", "sent"], ["s1s", "settled"]]) {
    assert.equal(thing(key), word);
    assert.ok(word in BUDGET_RUN.states, word);
  }
  assert.match(lesson.codeAbout, /sent, `active` in the code.*unknown, `uncertain` in the code/);
  const words = [...frames("budget").map((state) => state.caption), lesson.takeaway, lesson.exampleAbout,
    ...lesson.concepts.map((item) => item.text),
    ...leadSections("budget").map((section) => `${section.title} ${section.text} ${section.note ?? ""}`)].join(" ");
  assert.doesNotMatch(words, /\b(active|uncertain|held|holds?|hosts?|reconciles?|resolves?|admits?|admitted)\b/i);
  // Every row of the ledger reads sent before it is settled, and the first shows the step from reserved to sent, as
  // its request goes out; once sent, its tokens are never given back as unspent.
  const run = frames("budget");
  const first = (key) => run.findIndex((state) => state.things[key].show);
  for (const n of [1, 2, 3]) {
    assert.ok(first(`s${n}a`) >= 0 && first(`s${n}a`) < first(`s${n}s`), `row ${n}`);
    assert.equal(first(`r${n}`), first(n === 1 ? "s1r" : `s${n}a`), `row ${n}`);
  }
  assert.ok(first("s1r") < first("s1a"));
  assert.match(run[first("s1a")].caption, /^The parent marks the row as sent, and its request goes to the model\.$/);
  // A reservation rests on an estimated input, as the observer reserves estimate(body) plus the cap sent, so a stream
  // that breaks off may have cost more than it reserved, which Go deeper says.
  assert.match(source, /receipt = self\.reserve\(input_tokens \+ output, label=label/);
  assert.match(leadSections("budget").at(-1).text, /it may have cost more than it reserved/);
  // The notes say the ledger reaches one machine.
  assert.ok(lesson.concepts.some((item) => item.title === "One machine" && /SQLite/.test(item.text)));
  // A request that sets no cap reserves a guess, which the model is not told. Every request of the example sets one,
  // so the page leaves the guess to its chapter, which says it as the observer's contract does.
  assert.match(source, /The fallback is an estimate and does not set a wire cap\./);
  assert.match(read("docs/reference/shared-budget.md"),
    /`reserve_output` is an estimate; it does not add a\s+cap to the wire request\./);
});

test("Shared Budget opens on three runs that each keep their own limit, and the one allowance they then share", () => {
  // The picture's two bars stand on one scale: a limit of 800 for each of the three runs the figure names, 2,400
  // together, and one of 800 for all three, the allowance the figure and the example start with.
  const [trouble, allowance] = leadSections("budget");
  const rows = trouble.figure.split('<div class="sf-bar-row').slice(1).map((row) => ({
    names: [...row.matchAll(/data-name="([^"]+)"/g)].map(([, name]) => name),
    widths: [...row.matchAll(/style="width:([\d.]+)%"/g)].map(([, width]) => Number(width)),
    note: Number(row.match(/sf-bar-note">([\d,]+)</)[1].replace(",", "")),
  }));
  assert.deepEqual(rows.map(({ names }) => names), [["parent", "child a", "child b"], ["all three"]]);
  const { limit } = BUDGET_RUN, total = limit * 3;
  assert.deepEqual(rows.map(({ note }) => note), [total, limit]);
  for (const width of rows.flatMap(({ widths }) => widths)) assert.ok(Math.abs(width - limit / total * 100) < 0.01);
  assert.ok(trouble.text.includes(`**${total.toLocaleString("en-US")} together**`)
    && trouble.text.includes(`a limit of ${limit} on each`));
  assert.ok(allowance.text.includes(`one **allowance** of ${limit} tokens`));
  for (const word of ["allowance", "ledger", "reserves"]) assert.ok(allowance.text.includes(`**${word}**`), word);
  for (const label of ["Parent", "Child a", "Child b", "Ledger"])
    assert.ok(flowMarkup("budget").includes(`>${label}<`), label);
});

// Tracing's panels at a frame: the trace journal's spans, top to bottom, each [span, under, process, state], its state
// the cell laid over its row; the record naming the child's parent; and the host's record of the child's input, each
// of its cells by its column's name.
const SPAN_ROWS = TRACE_SPANS.map((_, n) => `r${n}`);
const STATE_CELLS = ["s0", "s0ok", "s1", "s1left", "s1int", "s2", "s2err", "s3", "s4", "s4ok", "s5"];
const INPUT_CELLS = { status: ["inQueued", "inActive", "inLeft", "inRequeued", "inActive2", "inDone"],
  attempts: ["tried0", "tried1", "tried2"], replay_safe: ["safe"] };
const shownAt = (state, keys, y) => keys.filter((key) => state.things[key].show && state.things[key].at[1] === y);
const journalAt = (state) => {
  const thing = said("tracing");
  return SPAN_ROWS.filter((key) => state.things[key].show).map((key) => {
    const states = shownAt(state, STATE_CELLS, state.things[key].at[1]);
    assert.equal(states.length, 1, `${state.caption} ${key}`);
    return [...TRACE_SPANS[Number(key.slice(1))], thing(states[0])];
  });
};
const inputAt = (state) => {
  const thing = said("tracing");
  if (!state.things.inRow.show) return null;
  return Object.fromEntries(Object.entries(INPUT_CELLS).map(([column, keys]) => {
    const shown = keys.filter((key) => state.things[key].show);
    assert.equal(shown.length, 1, `${state.caption} ${column}`);
    return [column, thing(shown[0])];
  }));
};

test("the tracing figure plays the example's trace: one parent, an activation under it and two attempts", (t) => {
  const out = python(["-m", "examples.36_tracing"]);
  if (out === null) return t.skip("python3 is not installed");
  // span <name>: under <parent name or ->, <state>, for each span of the parent's trace.
  const spans = [...out.matchAll(/^span ([\w.]+): under ([\w.-]+), (\w+)$/gm)]
    .map(([, name, under, state]) => [name, under === "-" ? "—" : under, state]);
  assert.deepEqual(spans.map(([name]) => name), ["parent.run", "child.activation", "model.attempt", "model.attempt"]);
  assert.match(out, /^restored caller: True$/m);
  const run = frames("tracing");
  // The example's run is the figure's first two stages: the parent's span, the activation under it, and the two
  // attempts side by side under the activation, the first the example's 503; each row as the example prints it, the
  // span that was still running as Process A stopped active. The activation the example ends ok is the one Process
  // B runs to its end.
  const attempts = atEnd("tracing", "Attempts");
  assert.deepEqual(journalAt(attempts).map(([name, under, , state]) => [name, under, state]),
    [spans[0], [...spans[1].slice(0, 2), "active"], spans[2], spans[3]]);
  assert.match(read("examples/_offline.py"), /def request_evidence_replies[\s\S]*?\(503, /);
  const end = journalAt(atEnd("tracing", "Close"));
  assert.deepEqual(end[4].slice(0, 2).concat(end[4][3]), spans[1]);
  // A span is saved before its work: the parent's in the Host, the others in the process that runs the child.
  assert.deepEqual(end.map(([, , process]) => process),
    ["Host", "Process A", "Process A", "Process A", "Process B", "Process B"]);
  // Each row lands in the journal's panel as the line that saves it lands in the Trace Journal, which the panel
  // magnifies, and comes in marked new; a state that changes is a cell of its own over the row, marked as it changes.
  const figure = flowMarkup("tracing");
  assert.match(figure, /data-part="detailTrace"/);
  SPAN_ROWS.forEach((key) => {
    const n = run.findIndex((state) => state.things[key].show);
    assert.ok(run[n].things[key].is === "is-new" && run[n].active.includes("store")
      && run[n].active.some((lane) => ["p-save", "w-save"].includes(lane)), key);
  });
  // The states are the runtime's: active while the work runs, then the end tracing.py saves.
  const states = new Set(read("agent/ext/long_running/tracing.py").match(/_STATES = \{([^}]+)\}/)[1].match(/'(\w+)'/g)
    .map((word) => word.slice(1, -1)));
  assert.match(read("agent/ext/long_running/tracing.py"), /VALUES \(\?, \?, \?, \?, \?, \?, 'active', 0, \?\)/);
  for (const state of run)
    for (const [, , , text] of journalAt(state)) assert.ok(text === "active" || states.has(text), text);
  assert.ok(end[1][3] === "interrupted" && !out.includes("interrupted"));
  // The input the parent hands the child is the example's, marked safe to repeat as its definition says.
  const example = read("examples/36_tracing.py");
  assert.match(example, new RegExp(`trace\\.admit_child\\(children, 'accepted-work', 'reader', '${TRACE_INPUT}'\\)`));
  assert.match(example, /ChildDefinition\('reader', 'Read', agent,\s+replay_safe=True\)/);
  assert.deepEqual(inputAt(atEnd("tracing", "Save first")), { status: "queued", attempts: "0", replay_safe: "1" });
  assert.ok(said("tracing")("inRow").startsWith(TRACE_INPUT));
  // No tile stands over the stage: what the host and the journal hold is in their panels.
  assert.ok(!figure.includes('class="flow-metrics"'));
  // The lead-in names the two kinds of span the journal's rows hold, under the names the runtime gives them, and
  // leaves the rows to the figure: no table repeats them. The crash and the span marked interrupted are the test's,
  // as the example's docstring says.
  const [, lead] = leadSections("tracing");
  assert.ok(!lead.figure && !leadIn("tracing", "before").includes("<table"));
  assert.deepEqual([...lead.text.matchAll(/\*\*([a-z]+\.[a-z]+)\*\*/g)].map(([, name]) => name),
    [...new Set(spans.map(([name]) => name))].filter((name) => name !== spans[0][0]));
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

test("the tracing figure saves the child's parent before its input, and draws the host its sentences name", () => {
  // The host schedules children: it runs the parent, keeps the child's input, queues it again after the crash and
  // marks the span left open. It is a process of its own in the figure, around the parent run, and on the three
  // frames whose sentences name it, what it does stands in it or runs along its line.
  const figure = flowMarkup("tracing");
  assert.match(figure, /class="flow-part is-frame" data-part="host"/);
  assert.ok(figure.includes(">Host<") && figure.includes(">Parent run<"));
  const thing = said("tracing");
  assert.deepEqual([thing("queue"), thing("requeue")], ["queue the input", "queue it again"]);
  const run = frames("tracing");
  run.forEach((state, n) => {
    const named = /\bthe host /i.test(state.caption) && state.caption !== run[n - 1]?.caption;
    const acting = ["queue", "requeue"].some((key) => state.things[key].show && !run[n - 1]?.things[key].show)
      || state.active.includes("mark");
    assert.equal(acting, named, `frame ${n}: ${state.caption}`);
    assert.equal(named, state.active.includes("host"), `frame ${n}: ${state.caption}`);
  });
  // The record naming the child's parent, which the code calls a binding, is saved in the trace journal before the
  // input is queued (admit_child's before_admit), and it is no span: it stands on a line of its own over the spans.
  const saved = run.findIndex((state) => state.things.parentSaved.show);
  assert.equal(run[saved].caption, "It saves the child’s parent: the span it will run under, parent.run.");
  assert.equal(thing("parentSaved"), "child’s parent parent.run");
  assert.equal(thing("noParent"), "child’s parent none saved yet");
  assert.ok(saved < run.findIndex((state) => state.things.inRow.show));
  assert.match(read("agent/ext/long_running/tracing.py"),
    /return children\.admit\(request_id, name, task,\s+before_admit=lambda: self\.remember\(/);
  assert.match(read("agent/ext/long_running/tracing.py"), /an orphan binding starts no work/);
  assert.match(JSON.parse(read("book/learn/curriculum.json")).lessons.find((item) => item.id === "tracing").codeAbout,
    /`admit_child` saves the record naming the child’s parent, which the code calls a binding, /);
  // The parent's span ends once its work is saved, before any process runs the child.
  const ended = run.findIndex((state) => state.things.s0ok.show);
  assert.ok(ended > saved && ended < run.findIndex((state) => state.things.r1.show));
  // The sentence above the journal says what an activation and an attempt are, which its rows are, before the reader
  // meets them there; the note under it says where a span is saved, the journal the figure draws, and what a crash
  // leaves: a span still active, as the journal's rows say it.
  const [, spans] = leadSections("tracing");
  assert.match(spans.text, /Here a \*\*child\.activation\*\* is a child’s run in one process, a \*\*model\.attempt\*\* one try at a request\.$/);
  assert.match(spans.note, /kept in the \*\*trace journal\*\*: a SQLite file another process can open\. /);
  assert.match(spans.note,
    /Each span is saved there \*\*before\*\* its work starts, so a crash leaves it \*\*active\*\*, never ended\.$/);
  assert.match(read("agent/ext/long_running/tracing.py"), /db = sqlite3\.connect\(self\.path, timeout=10\)/);
});

// The restart the tracing figure draws, run for real and offline with the example's reader: worker A dies with its
// request in flight (os._exit in its model call, as a kill would), a new worker's activation of the input it left
// active, the host's recovery of that input, and a new activation after it. After each step, the input's status,
// attempts and replay_safe, as ChildJournal holds them. Prints one line of JSON.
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
        seen.append(record())
        return budget_chat(80, 'done')(**options)
    trace, children = TraceJournal(root / 'traces.sqlite', scope='workflow'), journal(root, answer)
    with trace.span('parent.run'):
        trace.admit_child(children, 'accepted-work', 'reader', 'Read one record')
    [child] = children.children()
    def record():
        item = children.inputs(child['id'])[0]
        return {'status': item['status'], 'attempts': str(item['attempts']), 'replay_safe': str(item['replay_safe'])}
    out = {'prompt': children.inputs(child['id'])[0]['prompt'], 'admitted': record()}
    worker = subprocess.run([sys.executable, '-c', SOURCE, directory], timeout=30)
    out['worker A exit'], out['after crash'] = worker.returncode, record()
    out['activation before recovery'] = trace.activate_child(children, child['id'])['status']
    children.recover(child['id'], children.inputs(child['id'])[0]['revision'], actor='host', reason='worker A stopped')
    out['after recovery'] = record()
    activation = trace.activate_child(children, child['id'])
    out['activation after recovery'] = [activation['status'], activation['attempt']]
    out['while it runs'], out['after it runs'] = seen, record()
    print(json.dumps(out))
`;

test("a worker that starts again runs the reader only once the host recovers its input, as children.py does", (t) => {
  // The script runs itself as worker A, which is why it is given its own source.
  const out = python(["-c", `SOURCE = ${JSON.stringify(RESTART)}\n${RESTART}`]);
  if (out === null) return t.skip("python3 is not installed");
  const run = JSON.parse(out.trim().split("\n").at(-1));
  // A new worker cannot run an input still active: its activation is blocked until the host recovers the input,
  // which queues it again, since no answer was saved, the reader is replay-safe and it has attempts left. The rerun
  // is attempt 2.
  const record = (status, attempts) => ({ status, attempts, replay_safe: "1" });
  assert.deepEqual(run, { prompt: TRACE_INPUT, admitted: record("queued", "0"), "worker A exit": 9,
    "after crash": record("active", "1"), "activation before recovery": "blocked",
    "after recovery": record("queued", "1"), "activation after recovery": ["completed", 2],
    "while it runs": [record("active", "2")], "after it runs": record("completed", "2") });
  // The figure's record of the input takes those values in that order, the first active one as Process A takes it.
  const states = frames("tracing");
  const inputs = states.map((state) => JSON.stringify(inputAt(state))).filter((value, i, all) => value !== all[i - 1])
    .map((value) => JSON.parse(value));
  assert.deepEqual(inputs, [null, run.admitted, run["after crash"], run["after recovery"], ...run["while it runs"],
    run["after it runs"]]);
  // Start again opens with the host's recovery, before Process B's span: no process runs the input while it is
  // active. Its two sentences give recover's reasons to queue it again, in the words the page uses: the input is
  // marked safe to repeat, the replay_safe its record holds, outlined as the host reads it, and it has started fewer
  // than max_attempts times, 3 by default, the attempts it holds; a lost input that is not would become uncertain
  // instead. The host decides in the first, its pill in the Host, and the input is queued in the second.
  const start = states.findIndex((state) => state.stage === "Start again");
  assert.equal(states[start].caption, "The host checks the input: it is marked safe to repeat (`replay_safe` 1).");
  assert.equal(states[start + 1].caption, "It started once, under the host’s limit of 3, so it goes back to queued.");
  assert.deepEqual([states[start].about, states[start + 1].about], [["requeue", "safe"], ["inRequeued", "tried1"]]);
  assert.ok(states[start].active.includes("safe") && states[start + 1].active.includes("tried1"));
  assert.equal(inputAt(states[start]).replay_safe, run["after recovery"].replay_safe);
  assert.ok(Number(inputAt(states[start + 1]).attempts) < 3);
  assert.match(read("agent/ext/scheduling/children.py"), /and item\['replay_safe'\] and item\['attempts'\] < self\.max_attempts/);
  assert.match(read("agent/ext/scheduling/children.py"), /max_turns=10, max_attempts=3\)/);
  assert.deepEqual(inputAt(states[start + 1]), run["after recovery"]);
  assert.ok(states.findIndex((state) => state.things.r4.show) > start + 1);
  // replay_safe is fixed as the input is queued: no frame changes it.
  assert.ok(states.every((state) => !state.things.inRow.show || state.things.safe.show));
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
// interrupted. After each step, the reader's input, and every span in the order saved, as [name, the index of the
// span it runs under, state, attempt]. Prints one line of JSON.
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
    return {'input': children.inputs(child['id'])[0]['status'],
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
  // A span as the journal's panel draws it: its name, the name of the span it runs under, the process that saved it,
  // the host for the parent's and else the worker that was running, and its state.
  const process = (name, n) => (n === 0 ? "Host" : n < step["worker A stops"].spans.length ? "Process A" : "Process B");
  const rows = (spans) => spans.map(([name, under, state], n) =>
    [name, under === null ? "—" : spans[under][0], process(name, n), state]);
  const states = frames("tracing");
  const first = (key) => states.find((state) => state.things[key].show);
  // Each step's frame. The retry's span and Process B's request land with the response they get, as their sentences
  // say, so the request's own save has no frame of its own; the host's recovery is two frames, and the second holds
  // the input queued.
  const frameOf = { "parent ends": atEnd("tracing", "Save first"), "worker A stops": atEnd("tracing", "Crash"),
    "host recovers": states.find((state) => state.caption.startsWith("It started once")),
    "activation saved": first("r4"), response: first("r5"), "reader finishes": first("s4ok"),
    "host marks interrupted": atEnd("tracing", "Close") };
  for (const [name, real] of run.steps) {
    const state = frameOf[name];
    if (!state) continue;
    assert.deepEqual(journalAt(state), rows(real.spans), name);
    if (name !== "activation saved") assert.equal(inputAt(state).status, real.input, name);
  }
  // Process B's request is saved active and ends with its response, as the retry's did: the figure draws its row
  // with that response, on the frame whose sentence says the Model API responds.
  assert.deepEqual(step["request saved"].spans.at(-1).slice(0, 3), ["model.attempt", 4, "active"]);
  assert.match(first("r5").caption, /this time the Model API responds\.$/);
  // The rerun's request is a new one under the second activation, its attempts counting from 1 again.
  assert.deepEqual(step["host marks interrupted"].spans.at(-1), ["model.attempt", 4, "response", 1]);

  // The host's step changes the child journal and no span. On its frames the trace stands as the crash left it, no
  // worker stands in the worker's place, and the reader is faded; Process B comes in on the next frame, with a
  // sentence of its own, and the reader lights.
  const recovery = frameOf["host recovers"];
  const [before, after] = [states[states.indexOf(recovery) - 2], states[states.indexOf(recovery) + 1]];
  assert.deepEqual(step["host recovers"].spans, step["worker A stops"].spans);
  assert.deepEqual(journalAt(recovery), journalAt(before));
  assert.ok(["worker-a", "worker-b"].every((part) => recovery.hide.includes(part)) && recovery.off.includes("reader"));
  assert.ok(!after.hide.includes("worker-b") && !after.off.includes("reader"));
  assert.match(after.caption, /^Process B /);
  // The crash leaves the activation's span and the input active, both in the warning's tone.
  const crash = atEnd("tracing", "Crash");
  assert.match(crash.caption, /^Process A stops .*span and input stay active\.$/);
  assert.deepEqual([said("tracing")("s1left"), said("tracing")("inLeft")], ["active", "active"]);
  assert.match(flowMarkup("tracing"), /data-thing="inLeft">\s*<span class="flow-cell is-warn"/);
  assert.match(flowMarkup("tracing"), /data-thing="s1left">\s*<span class="flow-cell is-warn"/);
});
