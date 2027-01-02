import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BUDGET_RUN, flowMarkup, flowStages, flowState, TRACE_RUN } from "../book/learn/flow.mjs";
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
    /@media \(max-width: 600px\) \{\n[^}]*\}\n {2}\.flow-metric \{\n {4}display: grid; grid-row: span 2; grid-template-rows: subgrid;/);
});

test("the budget figure marks a row sent as its request goes out, in the page's words for the ledger's states", () => {
  // Reservation.start moves a row from reserved to active before any I/O; only an unstarted one can be released.
  const source = read("agent/ext/evaluation/budget.py");
  assert.match(source, /def start\(self\) -> None:\n.*\n\s+self\.revision = self\.ledger\._change\(self, 'reserved', 'active'\)/);
  assert.match(source, /def release\(self\) -> None:\n.*\n\s+self\.revision = self\.ledger\._change\(self, 'reserved', 'released'/);
  const course = JSON.parse(read("book/learn/curriculum.json"));
  const lesson = course.lessons.find((item) => item.id === "budget");
  // The observer writes a request's row and starts it before the request leaves, and the first step marks both lines.
  assert.match(source, /receipt = self\.reserve\(.*\)\n\s+receipt\.start\(\)\n\s+return receipt/);
  assert.ok(lesson.code.includes("agent/ext/evaluation/budget.py::TokenLedger.observer"));
  assert.ok(lesson.codeSteps.Reserve[0].includes("receipt.start()"));
  // The page has one word for each state and the code's words stand in the code: a row that is sent is `active` there,
  // one whose cost is unknown `uncertain`, which the note over the line that settles a row says too, and nowhere else
  // does the page say them, `held`, or the host for the app.
  for (const code of Object.values(BUDGET_RUN.states)) assert.ok(source.includes(`'${code}'`), code);
  const thing = said("budget");
  for (const [key, word] of [["s1r", "reserved"], ["s1a", "sent"], ["s1s", "settled"]]) {
    assert.equal(thing(key), word);
    assert.ok(word in BUDGET_RUN.states, word);
  }
  assert.equal(lesson.codeNotes.at(-1)[1], "Settle the row at its cost, or mark it `uncertain` if none was reported.");
  const words = [...frames("budget").map((state) => state.caption), lesson.takeaway, lesson.exampleAbout, lesson.codeAbout,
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
  assert.match(run[first("s1a")].caption, /^The parent marks its row as sent, and its request goes to the model\.$/);
  // Each request travels to the model in the step that marks its row sent, and the refused one never does.
  const requests = (state) => state.active.filter((part) => part.endsWith("Request"));
  assert.deepEqual(run.flatMap(requests), ["pRequest", "aRequest", "bRequest"]);
  for (const n of [1, 2, 3]) assert.equal(requests(run[first(`s${n}a`)]).length, 1, `row ${n}`);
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
  for (const label of ["Model", "Parent", "Child a", "Child b", "Ledger"])
    assert.ok(flowMarkup("budget").includes(`>${label}<`), label);
});

// Tracing's trace file at a frame, as its panel shows it: each span, top to bottom, as [its name, the span that started
// it, its state, how many levels its name stands in]. The name and the state are cells laid over the row.
const LEVEL = 24;
const traceAt = (state) => {
  const thing = said("tracing"), { things } = state;
  return TRACE_RUN.spans.map((_, n) => n).filter((n) => things[`r${n}`].show).map((n) => {
    const states = [`s${n}`, `e${n}`].filter((key) => things[key].show);
    assert.ok(things[`n${n}`].show && states.length === 1, `${state.caption} ${n}`);
    for (const key of [`n${n}`, ...states])
      assert.equal(things[key].at[1], things[`r${n}`].at[1], `${state.caption} ${key}`);
    return [thing(`n${n}`), thing(`r${n}`), thing(states[0]), (things[`n${n}`].at[0] - things.n0.at[0]) / LEVEL];
  });
};

test("the tracing figure plays the example's run: the report it prints, and its trace as the tree Kim reads", (t) => {
  const out = python(["-m", "examples.36_tracing"]);
  if (out === null) return t.skip("python3 is not installed");
  // The report, then a line for each span, two spaces further in than the span that started it: its name and state.
  const [report, ...lines] = out.trimEnd().split("\n");
  assert.equal(report, `July's report: ${said("tracing")("report")}`);
  const tree = lines.map((line) => line.match(/^((?: {2})*)(\w+): (.+)$/))
    .map(([, inset, name, state]) => ({ name, state, depth: inset.length / 2 }));
  const startedBy = (n) => tree.slice(0, n).findLast((span) => span.depth < tree[n].depth)?.name ?? "—";
  const printed = tree.map(({ name, state, depth }, n) => [name, startedBy(n), state, depth]);
  assert.deepEqual(printed.map(([name]) => name), ["assistant", "reader", "request", "request"]);
  const run = frames("tracing");
  assert.deepEqual(traceAt(run.at(-1)), printed);
  // Until Kim opens the trace, every name stands at its column's edge. Then each stands as far in as the example prints
  // it, and a branch joins each span to the one that started it.
  const opened = run.findIndex((state) => state.stage === "Read the trace");
  run.forEach((state, n) => {
    traceAt(state).forEach(([, , , depth], row) => assert.equal(depth, n < opened ? 0 : printed[row][3], `frame ${n}`));
    assert.deepEqual(["b1", "b2", "b3"].map((key) => state.things[key].show), Array(3).fill(n >= opened), `frame ${n}`);
  });
  // The report lacks an amount while the assistant's own span ended ok; read from the top, the trace goes one level
  // down at a time, to the requests and the Model API that failed them.
  const found = run[opened - 1];
  assert.match(found.caption, /^Kim, who reviews the reports, finds no amount for the train\.$/);
  assert.ok(found.things.report.show && found.things.report.is === "is-stopped" && found.active.includes("kim"));
  assert.match(said("tracing")("report"), /train missing$/);
  assert.equal(traceAt(found)[0][2], "ok");
  assert.deepEqual(run.slice(opened + 1).map((state) => state.about), [["r0", "r1"], ["r2", "r3"]]);
  assert.ok(run.at(-1).active.includes("model") && !run.at(-2).active.includes("model"));
  // Opening the trace repairs nothing, so the tag stands where the cause is found.
  assert.deepEqual(run.slice(opened).map((state) => state.tag), ["", "", "fix"]);
  // `ok` says that no error stopped the work, so the page says so where the report is wrong under it.
  assert.match(run[opened - 2].caption, / No error stopped it, so its span ends ok\.$/);
  // The states are the runtime's: active while the work runs, then the end that tracing.py saves.
  const source = read("agent/ext/long_running/tracing.py");
  const ends = new Set(source.match(/_STATES = \{([^}]+)\}/)[1].match(/'(\w+)'/g).map((word) => word.slice(1, -1)));
  assert.match(source, /VALUES \(\?, \?, \?, \?, \?, \?, 'active', 0, \?\)/);
  for (const state of run)
    for (const [, , text] of traceAt(state)) assert.ok(text === "active" || ends.has(text.split(",")[0]), text);
  assert.ok(!flowMarkup("tracing").includes('class="flow-metrics"'));
});

// The example's own run with its Model API watched: the trace file as each request arrives, so before its answer, and
// once the report is written. A span is [name, the index of the span that started it, state]. The last line is what the
// two ids that pass to the reader's process hold. Prints one line of JSON.
const WATCHED = String.raw`
import json, tempfile
from http.server import ThreadingHTTPServer
from importlib import import_module
from threading import Thread

example, seen = import_module('examples.36_tracing'), []

def look():
    spans = example.trace_file(folder).spans()
    at = {span['id']: n for n, span in enumerate(spans)}
    status = [(span['terminal'] or {}).get('http_status') for span in spans]
    seen.append({'traces': len({span['trace'] for span in spans}), 'spans': [[span['name'], at.get(span['parent']),
        span['state'] + (f', HTTP {status[n]}' if status[n] else '')] for n, span in enumerate(spans)]})

class Watched(example.ModelAPI):
    def do_POST(self):
        look()
        super().do_POST()

with tempfile.TemporaryDirectory() as folder:
    server = ThreadingHTTPServer(('127.0.0.1', 0), Watched)
    Thread(target=server.serve_forever, kwargs={'poll_interval': .01}, daemon=True).start()
    report = example.assistant(folder, f'http://127.0.0.1:{server.server_port}')
    look()
    with example.trace_file(folder).span('another task') as span:
        ids = json.loads(span.context.carrier())
    server.shutdown()
print(json.dumps({'report': report, 'seen': seen, 'ids': ids}))
`;

test("the tracing figure saves each span before its work, as the two processes do in the example's own run", (t) => {
  const out = python(["-c", WATCHED]);
  if (out === null) return t.skip("python3 is not installed");
  const { report, seen, ids } = JSON.parse(out.trim().split("\n").at(-1));
  assert.equal(report, TRACE_RUN.report);
  // Each request finds its own span saved, still active, under the reader's, whose process saved it; the last look
  // finds every span ended. The spans of both processes are one trace at each look.
  assert.deepEqual(seen.map(({ traces, spans }) => [traces, spans.length]), [[1, 3], [1, 4], [1, 4]]);
  const rows = ({ spans }) => spans.map(([name, by, state]) => [name, by === null ? "—" : spans[by][0], state]);
  const run = frames("tracing"), first = (key) => run.find((state) => state.things[key].show);
  const shown = (state) => traceAt(state).map((row) => row.slice(0, 3));
  assert.deepEqual([first("r2"), first("r3"), first("report")].map(shown), seen.map(rows));
  // The frame that saves a request's span sends nothing yet: the request leaves, and HTTP 503 comes back, on the next.
  for (const key of ["r2", "r3"]) {
    const n = run.indexOf(first(key));
    assert.ok(run[n].active.includes("b-save") && !run[n].active.includes("request"), run[n].caption);
    assert.ok(["request", "reply"].every((lane) => run[n + 1].active.includes(lane)), run[n + 1].caption);
  }
  // A row comes in marked new as its process saves it: the assistant's from Process A, the others from Process B.
  TRACE_RUN.spans.forEach((_, n) => {
    const state = first(`r${n}`);
    assert.equal(state.things[`r${n}`].is, "is-new", state.caption);
    assert.ok(state.active.includes("store") && state.active.includes(n === 0 ? "a-save" : "b-save"), state.caption);
  });
  // What the assistant hands over beside the receipt is two ids, the trace's and its own span's, and nothing else.
  assert.deepEqual(Object.keys(ids).filter((key) => key !== "v").sort(), ["span_id", "trace_id"]);
  const handed = run.filter((state) => state.stage === "Hand over");
  // The receipt goes along one arrow and stays with the reader until it stops; the ids go beside it along their own.
  assert.deepEqual(handed.map((state) => state.active.filter((id) => ["task", "ids"].includes(id))),
    [["task"], ["ids"], []]);
  assert.match(flowMarkup("tracing"), />2 ids</);
  const stopped = run.findIndex((state) => /^The second error stops the reader/.test(state.caption));
  run.forEach((state, n) => assert.equal(state.things.receipt.show, n >= 2 && n <= stopped, state.caption));
  assert.match(handed[1].caption, /^It sends two ids along: the trace’s, and its own span’s\.$/);
});

test("Tracing shows the two records nothing joins, says its two words, and keeps the scheduler off the page", () => {
  const lesson = JSON.parse(read("book/learn/curriculum.json")).lessons.find((item) => item.id === "tracing");
  const [records, span, ...more] = leadSections("tracing");
  assert.deepEqual([records.title, span.title, more.length], ["Two processes, two records", "Span", 0]);
  // The trouble first: each process's record holds its own half of the run the figure plays, and the one that holds
  // the two failed requests does not say whom it worked for. No word of the lesson's own is used yet.
  const text = (markup) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const [assistant, reader] = records.figure.split('class="sf-side"').slice(1).map(text);
  assert.match(assistant, /Process A: the assistant hotel 310 EUR train handed to a reader, and no amount came back/);
  assert.match(reader, /Process B: the reader task Which amount is on this receipt\?(?: request HTTP 503){2}/);
  assert.match(records.text, /a \*\*reader\*\*, a subagent in another process\./);
  assert.match(records.text, / does not say \*\*whom it worked for\*\*\.$/);
  assert.ok(!/\b(span|trace)s?\b/.test(records.sub + records.text + records.note + text(records.figure)));
  // Then a span, by the columns the figure's table heads, and a trace, and the file the figure draws.
  const heads = flowMarkup("tracing").match(/data-thing="head">([\s\S]*?)<\/div>/)[1].match(/(?<=<span>)[^<]+/g);
  assert.deepEqual(heads, ["span", "started by", "state"]);
  assert.deepEqual([...span.figure.matchAll(/<tr><th[^>]*>([^<]+)<\/th><td/g)].map(([, name]) => name), heads);
  for (const [name] of TRACE_RUN.spans) assert.ok(span.figure.includes(`<code>${name}</code>`), name);
  for (const word of ["**span**", "**which span started it**", "**trace**"]) assert.ok(span.text.includes(word), word);
  assert.match(span.text, / spans form a tree, and the whole tree is one \*\*trace\*\*\.$/);
  assert.match(span.note, /in one file, the \*\*trace file\*\*\.$/);
  // The figure hands two ids over, so the table has said what an id is for; and what `ok` leaves open.
  assert.match(span.note, /^Each trace and each span has its own id\. /);
  assert.match(text(span.figure), / started by the id of the span that started it, which the figure shows by name;/);
  assert.match(text(span.figure), / error if an error stopped it; ok does not say that the result is right $/);
  // The scheduler that recovers a child's input, and the code's names for a span's parts, are the chapter's
  // (docs/reference/tracing.md): the page a cold reader lost his way in was half about them.
  const page = [lesson.summary, lesson.takeaway, lesson.exampleAbout, ...lesson.concepts.flatMap(Object.values),
    ...[records, span].flatMap((section) => [section.sub, section.text, section.note, text(section.figure)]),
    ...frames("tracing").map((state) => state.caption)].join(" ");
  assert.doesNotMatch(page, /\b(host|attempt|queue|activation|replay|journal|parent|child|worker)/i);
  // The code card holds what the figure plays: a span saved before its work, and the two ids handed over and read.
  assert.deepEqual(lesson.code.map((anchor) => anchor.split("::")[1]), ["TraceJournal.span", "assistant", "reader"]);
  const example = read("examples/36_tracing.py");
  assert.match(example, /ids = span\.context\.carrier\(\)\s+child = subprocess\.run\(\s+\[\*command, '[^']+', ids\]/);
  assert.match(example, /with trace\.span\('reader', parent=TraceContext\.parse\(ids\)\):/);
  // Its notes say where an id is written and where it is read, and its words name no current span.
  const notes = lesson.codeNotes.map(([, says]) => says);
  assert.ok(notes.some((says) => says.includes("`carrier` writes them as text"))
    && notes.some((says) => says.startsWith("`parse` reads the two ids back")));
  assert.doesNotMatch([lesson.codeAbout, ...notes].join(" "), /current/);
  // The note on a crash is the tests': a killed process leaves its span active, and the mark runs nothing again.
  assert.match(read("tests/test_tracing.py"),
    /worker\.kill\(\)[\s\S]*journal\.recover\(span\['id'\], span\['revision'\], actor='host'/);
});
