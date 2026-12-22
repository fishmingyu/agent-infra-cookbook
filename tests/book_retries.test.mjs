// The Retries lesson keeps the contract of _with_retries, _should_retry and _backoff in agent/model/client.py, and
// plays the answers examples/54_retries.py gets: what is sent again, how long the client waits, and when it stops.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ANSWERS, DEFAULT_MAX_RETRIES, DRAW, INITIAL_RETRY_DELAY, MAX_RETRY_AFTER, MAX_RETRY_DELAY, NEXT, backoff, shouldRetry }
  from "../book/learn/film-retries.mjs";
import { events } from "../book/learn/films.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramMarkup, lessonDiagramState } from "../book/learn/lesson-diagrams.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { MARKS } from "../book/learn/marks.mjs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const client = read("agent/model/client.py");
const example = read("examples/54_retries.py");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = course.lessons.find(item => item.id === "retries");
const diagram = lessonDiagrams.retries;
const cell = id => diagram.cells.find(item => item.id === id);
const end = id => cell(id).column + cell(id).span;
const frames = diagram.stages.flatMap(stage => stage.frames);
const final = lessonDiagramState("retries", Infinity).cells;

test("the figure and the film use the client's own numbers and its rule for what is sent again", () => {
  const constant = name => Number(client.match(new RegExp(`^${name} = ([\\d.]+)`, "m"))[1]);
  assert.deepEqual([DEFAULT_MAX_RETRIES, INITIAL_RETRY_DELAY, MAX_RETRY_DELAY, MAX_RETRY_AFTER],
    ["DEFAULT_MAX_RETRIES", "INITIAL_RETRY_DELAY", "MAX_RETRY_DELAY", "MAX_RETRY_AFTER"].map(constant));
  // The server's x-should-retry is read before the status, and decides when it is "true" or "false".
  const rule = client.slice(client.indexOf("def _should_retry"), client.indexOf("def _retry_after"));
  assert.ok(rule.indexOf('"x-should-retry"') < rule.indexOf("error.status in (408, 409, 429) or error.status >= 500"));
  assert.match(client, /delay = min\(INITIAL_RETRY_DELAY \* 2 \*\* retries, MAX_RETRY_DELAY\)\n\s+return delay \* \(1 - 0\.25 \* random\(\)\)/);
  assert.match(client, /if after is not None and after <= MAX_RETRY_AFTER:\n\s+return after/);
  for (const status of [408, 409, 429, 500, 503, 529]) assert.equal(shouldRetry(status), true, status);
  for (const status of [400, 401, 403, 404, 413, 422]) assert.equal(shouldRetry(status), false, status);
  assert.deepEqual([shouldRetry(503, "false"), shouldRetry(400, "true"), shouldRetry(400, "maybe")], [false, true, false]);
  // retry-after is taken as it is up to 120 s; past that, and for a 503 that names none, the client backs off: 0.5 s
  // doubled per retry before it, at most 8 s, less up to a quarter at random.
  assert.deepEqual([backoff(0, 2, 0.9), backoff(0, MAX_RETRY_AFTER, 0.9), backoff(0, MAX_RETRY_AFTER + 1, 0)], [2, 120, 0.5]);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(retries => backoff(retries, undefined, 0)), [0.5, 1, 2, 4, 8, 8, 8]);
  assert.ok(backoff(1, undefined, 0.999) > 0.75 && backoff(1, undefined, 0.999) < 1);
});

test("the table marks a status as sent again exactly when the client's rule retries it", () => {
  const table = lesson.resources.find(block => block.kind === "comparison");
  const tones = table.rows.map((row, index) => [row[0], table.rowTones[index]]);
  let checked = 0;
  for (const [what, tone] of tones) for (const status of (what.match(/\b\d{3}\b/g) ?? []).map(Number)) {
    assert.equal(shouldRetry(status), tone === "ok", `${what}: ${status}`);
    checked += 1;
  }
  assert.equal(checked, 8);
  assert.match(table.footer[1], new RegExp(`\\*\\*${DEFAULT_MAX_RETRIES} retries\\*\\*.*${DEFAULT_MAX_RETRIES + 1} attempts`));
  const markup = lessonResourcesMarkup(lesson);
  assert.match(markup, /<table/);
  assert.match(markup, /class="resource-specimen"/);
  assert.match(markup, /retry-after: <span class="syntax-number">2<\/span>/);
  assert.doesNotMatch(markup, /\*\*/);
  assert.match(lesson.summary, /^[^*]+\.$/);
  assert.match(lesson.takeaway, /\*\*.+\*\*/);
  assert.ok(lesson.concepts.every(item => /\*\*.+\*\*/.test(item.text)));
  assert.match(lesson.concepts[0].text, new RegExp(`over ${MAX_RETRY_AFTER} s`));
});

test("the figure plays the example's answers, one attempt each, in order", () => {
  const answers = [...example.matchAll(/^\s+\((\d{3}), (\{[^}]*\})/gm)].map(([, status, headers]) => [Number(status), headers]);
  assert.deepEqual(answers.map(([status]) => status), [429, 503, 200, 400, 503]);
  // The 429 names the wait the page draws, 2 s, in the header the page shows.
  assert.match(answers[0][1], new RegExp(`"retry-after": "${ANSWERS[0].retryAfter}"`));
  assert.match(answers[4][1], /"x-should-retry": "false"/);
  const attempts = diagram.cells.filter(item => item.id.startsWith("attempt-")).sort((a, b) => a.column - b.column);
  assert.deepEqual(attempts.map(item => final[item.id].status), ["429", "503", "200", "400"]);
  assert.deepEqual([...ANSWERS, NEXT].map(answer => String(answer.status)), ["429", "503", "200", "400"]);
  // Each part of the runtime carries its mark; every sentence marks its focus; the clock stays on the axis.
  for (const { part } of diagram.rows) if (part) assert.ok(MARKS[part], part);
  for (const frame of frames) {
    assert.match(frame.caption, /\*\*.+\*\*/);
    assert.ok(frame.time >= 0 && frame.time <= diagram.columns);
    for (const id of Object.keys(frame.changes)) assert.ok(cell(id), id);
    for (const move of frame.transfers) assert.ok(cell(move.from) && cell(move.to), move.from);
  }
  assert.match(lessonDiagramMarkup("retries"), /class="flow-scrubber"/);
  for (const stage of Object.keys(lesson.codeSteps)) assert.ok(diagram.stages.some(item => item.name === stage), stage);
});

test("the client waits exactly what retry-after says, then backs off from a 503, and sends one request three times", () => {
  // After the 429 the client sleeps the 2 s retry-after names, and sends attempt 2 the moment it ends.
  assert.equal(ANSWERS[0].retryAfter, 2);
  assert.deepEqual([cell("wait-retry-after").column, cell("wait-retry-after").span, cell("attempt-2").column],
    [end("attempt-1"), backoff(0, 2, DRAW), end("wait-retry-after")]);
  // The 503 names no wait: the second retry backs off 0.5 s doubled once, drawn at its longest, and says so.
  assert.deepEqual([cell("wait-backoff").column, cell("wait-backoff").span, cell("attempt-3").column],
    [end("attempt-2"), backoff(1, undefined, 0), end("wait-backoff")]);
  assert.equal(final["wait-backoff"].status, "≤1 s");
  // Two retries and three attempts; the loop waits through all of them for its one reply.
  assert.equal(diagram.cells.filter(item => item.id.startsWith("wait-")).length, DEFAULT_MAX_RETRIES);
  assert.equal(end("loop-request-1"), end("attempt-3"));
  // The failures stay in the client: nothing reaches the loop before the reply.
  const toLoop = frames.flatMap((frame, index) => frame.transfers.filter(move => move.to.startsWith("loop-")).map(move => [index, move]));
  assert.deepEqual(toLoop.map(([, move]) => [move.from, move.to]), [["attempt-3", "loop-request-1"], ["attempt-4", "loop-request-2"]]);
  const replied = toLoop[0][0];
  for (const state of frames.slice(0, replied).map((_, index) => lessonDiagramState("retries", index).cells))
    assert.equal(state["loop-request-1"].status, "Waiting");
  assert.deepEqual([final["loop-request-1"].status, final["loop-request-1"].tone], ["Reply", "ok"]);
});

test("the note under the figure says how long it draws each attempt, as the figure and the film draw them", () => {
  const note = lesson.resources.find(block => block.kind === "diagram").note;
  assert.match(note, /^Only the \*\*waits\*\* are to scale\./);
  assert.match(note, /draws each answer \*\*one or two seconds\*\* wide/);
  const drawn = ["attempt-1", "attempt-2", "attempt-3", "attempt-4"].map(id => [final[id].status, cell(id).span]);
  assert.deepEqual(drawn, [["429", 1], ["503", 1], ["200", 2], ["400", 2]]);
  assert.deepEqual([...ANSWERS, NEXT].map(answer => [String(answer.status), answer.time]), drawn);
});

test("a 400 is not sent again: no wait follows it, and its error reaches the loop", () => {
  assert.equal(shouldRetry(NEXT.status), false);
  assert.equal(cell("attempt-4").column, cell("loop-request-2").column);
  assert.equal(end("attempt-4"), end("loop-request-2"));
  // The client sleeps only inside request 1.
  for (const wait of diagram.cells.filter(item => item.row === 1)) assert.ok(wait.column + wait.span <= cell("attempt-4").column);
  assert.deepEqual([final["attempt-4"].status, final["attempt-4"].tone], ["400", "bad"]);
  assert.deepEqual([final["loop-request-2"].status, final["loop-request-2"].tone], ["Error", "bad"]);
  assert.equal(frames.at(-1).time, diagram.columns);
});

test("the film spends at most max_retries retries, waits as the client does, and stops on the first 400", () => {
  const stops = {};
  for (const maxRetries of [0, 1, 2]) {
    const run = events("retries", { maxRetries }).events;
    const sent = run.filter(event => /^attempt \d/.test(event.label));
    const slept = run.filter(event => event.label.startsWith("sleep "));
    const firstRequest = sent.filter(event => event.phase <= ANSWERS.length);
    assert.equal(firstRequest.length, Math.min(maxRetries + 1, ANSWERS.length), `${maxRetries}: attempts`);
    assert.equal(slept.length, Math.min(maxRetries, ANSWERS.length - 1), `${maxRetries}: sleeps`);
    // The first sleep is the server's 2 s; the second is the backoff of the second retry, between 0.75 and 1 s.
    const seconds = slept.map(event => Number(event.label.match(/^sleep ([\d.]+) s/)[1]));
    assert.deepEqual(seconds, [2, backoff(1, undefined, DRAW)].slice(0, seconds.length).map(s => Number(s.toFixed(1))));
    if (seconds[1]) assert.ok(seconds[1] > 0.75 && seconds[1] <= 1);
    // A sleep comes only after an answer the client sends again, and never after the 400.
    for (const sleep of slept) {
      const before = run[run.indexOf(sleep) - 1];
      assert.ok(shouldRetry(Number(before.label.slice(0, 3))), before.label);
    }
    const last = run.at(-1);
    assert.equal(last.actor, "error");
    assert.ok(last.seen);
    stops[maxRetries] = last.label;
    // Every attempt's time and every sleep is on the client's bar, and the run's clock agrees with it.
    const drawn = last.bars.time.reduce((sum, part) => sum + part.size, 0);
    assert.equal(last.counter.value, `t = ${drawn.toFixed(1)} s`);
  }
  assert.deepEqual(stops, { 0: "RateLimitError → the run stops", 1: "InternalServerError → the run stops",
    2: "APIStatusError → the run stops" });
  const full = events("retries", {}).events;
  const refused = full.findIndex(event => event.label.startsWith("400 "));
  assert.deepEqual(full.slice(refused + 1).map(event => event.label), ["APIStatusError → the run stops"]);
  // The reply arrives once, after the third attempt, and its tool call runs before the next request.
  const reply = full.findIndex(event => event.actor === "model");
  assert.equal(full[reply - 1].label, "attempt 3 → the same body again");
  assert.ok(full.findIndex(event => event.label.startsWith("request #2")) > full.findIndex(event => event.actor === "tool"));
});

// Each write in the chapter's table of the third way, State, run twice against SQLite: the second run reports the
// row count the table's last column says and leaves the orders as the first run left them. A late copy of the
// absolute value overwrites a refund, where the guarded change matches nothing, as the chapter says under the table.
// The lesson names the three ways and leaves the SQL to the chapter (docs/phase1-model.md).
const CHAPTER = readFileSync(new URL("../docs/phase1-model.md", import.meta.url), "utf8");
const SECOND = { "writes the same value": 1, "matches 0 rows": 0, "finds the row and inserts nothing": 0 };
const STATE_WRITES = [...CHAPTER.split("| Way | For example | The second time |")[1].split("\n\n")[0]
  .matchAll(/^\| ([^|]+) \| `([^`]+)`[^|]* \| ([^|]+) \|$/gm)]
  .map(([, way, sql, then]) => ({ way: way.trim(), sql, then: then.trim(), second: SECOND[then.trim()] }));
const sqlite = (writes, seed) => JSON.parse(execFileSync(process.env.PYTHON ?? "python3", ["-c", `
import json, sqlite3, sys
out = []
for sql in json.loads(sys.argv[1]):
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE orders (order_no INTEGER PRIMARY KEY, status TEXT NOT NULL)")
    if sys.argv[2]:
        db.execute("INSERT INTO orders VALUES (41, ?)", (sys.argv[2],))
    runs = []
    for _ in range(2):
        count = db.execute(sql).rowcount
        runs.append([count, db.execute("SELECT * FROM orders").fetchall()])
    out.append(runs)
print(json.dumps(out))
`, JSON.stringify(writes), seed], { encoding: "utf8", timeout: 30000 }));

test("the Retries lesson says why a timeout leaves a write unknown, and the three ways that make a repeat safe", () => {
  assert.deepEqual(leadSections("retries").map(section => section.title),
    ["Sent again, run twice", "A write made safe to repeat"]);
  // They stand at the lesson's end, after its idea to keep: the retries come first, and the writes after them.
  assert.equal(leadIn("retries", "before") + leadIn("retries", "after"), "");
  const markup = leadIn("retries", "end");
  // The lesson's own words: what the client does, and its limit, as the table above them gives it.
  assert.match(markup, new RegExp(`this client, at most ${["once", "twice"][DEFAULT_MAX_RETRIES - 1]}`));
  // The three ways, and where the third's SQL forms are: the chapter, which holds the three statements run below.
  for (const way of ["Idempotency key", "Dedupe table", "State"])
    assert.ok(markup.includes(`<th data-label="Way">${way}</th>`), way);
  assert.match(markup, /The chapter, under Go deeper, writes the third way out in SQL\./);
  assert.deepEqual(STATE_WRITES.map(({ way }) => way.split(",")[0]),
    ["Absolute value", "Guarded change", "Natural key"]);
});

test("each write in the state table leaves the orders as one run did, with the row count the table gives", () => {
  const writes = STATE_WRITES.map(({ sql }) => sql);
  const pending = sqlite(writes.slice(0, 2), "pending");
  const created = sqlite(writes.slice(2), "");
  for (const [{ way, then, second }, [first, again]] of STATE_WRITES.map((write, index) =>
    [write, [...pending, ...created][index]])) {
    assert.deepEqual(again[1], first[1], `${way}: the state after two runs is the state after one`);
    assert.equal(again[0], second, `${way}: ${then}`);
    if (second === 0) assert.match(then, /0 rows|nothing/);
  }
  assert.deepEqual(created[0][0][1], [[41, "pending"]]);
  // A late copy after a refund: the absolute value writes paid again, the guard matches 0 rows.
  const [blind, guarded] = sqlite(writes.slice(0, 2), "refunded");
  assert.deepEqual(blind[0], [1, [[41, "paid"]]]);
  assert.deepEqual(guarded[0], [0, [[41, "refunded"]]]);
});
