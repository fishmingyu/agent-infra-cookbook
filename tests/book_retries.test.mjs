// The Retries lesson keeps the contract of _with_retries, _should_retry and _backoff in agent/model/client.py, and
// plays the answers examples/54_retries.py gets: what is sent again, how long the client waits, and when it stops.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ANSWERS, DEFAULT_MAX_RETRIES, DRAW, INITIAL_RETRY_DELAY, MAX_RETRY_AFTER, MAX_RETRY_DELAY, NEXT, backoff, shouldRetry }
  from "../book/learn/film-retries.mjs";
import { events } from "../book/learn/films.mjs";
import { RETRY_ROWS, flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const client = read("agent/model/client.py");
const example = read("examples/54_retries.py");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = course.lessons.find(item => item.id === "retries");
// The figure's frames in order, each with its stage's name.
const frames = flowStages("retries").flatMap((stage, s) =>
  Array.from({ length: stage.frames }, (_, f) => ({ stage: stage.name, ...flowState("retries", s, f) })));
const metric = (frame, id) => [].concat(frame.metrics[id])[0];
// A row as the page shows it: its lines' text, one under the other.
const text = key => RETRY_ROWS[key].lines.map(line => [].concat(line)[0]);
const shownAt = key => frames.findIndex(frame => frame.things[key].show);
const printed = (() => {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", ["-m", "examples.54_retries"],
      { cwd: new URL("../", import.meta.url), encoding: "utf8", timeout: 30000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
})();
const skip = { skip: printed === null && "python3 is not installed" };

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
  // The waits stand in a table of their own, by the client's numbers. The 429 the figure's first stage plays is not
  // shown over it as well: a picture of that answer stood there, and the figure replayed it (R16).
  assert.doesNotMatch(markup, /class="resource-specimen"/);
  const waits = lesson.resources.find(block => block.title === "How long the client waits");
  // The figure plays the rules first, on the example's answers; the two tables stand after it, for reference: ten rows
  // of statuses and waits before it played any of them made the reader hold them unplayed (R18).
  assert.deepEqual(lesson.resources.map(block => block.title ?? block.kind),
    ["flow", "What the client sends again", "How long the client waits"]);
  assert.match(waits.rows[0][0], new RegExp(`\`retry-after\` of ${MAX_RETRY_AFTER} s or less`));
  assert.match(waits.rows[0][1], new RegExp(`retry-after: ${ANSWERS[0].retryAfter}\`, that is ${ANSWERS[0].retryAfter} s`));
  // One row says the client's own wait, and what a backoff is: the two waits this client can take, the doubling
  // between them, and where it stops. The random part is the table's last line, with what it is for.
  assert.equal(waits.rows.length, 2);
  assert.deepEqual([...waits.rows[1][1].matchAll(/([\d.]+) s\b/g)].map(([, seconds]) => Number(seconds)),
    [backoff(0, undefined, 0), backoff(1, undefined, 0), MAX_RETRY_DELAY]);
  assert.match(waits.rows[1][1], /the wait doubles each time \(a \*\*backoff\*\*\)/);
  assert.equal(backoff(4, undefined, 0), MAX_RETRY_DELAY);
  assert.match(waits.footer[1], /cut by up to a quarter at random, so that many clients do not all come back at once/);
  assert.doesNotMatch(markup, /\*\*/);
  assert.match(lesson.summary, /^[^*]+\.$/);
  assert.match(lesson.takeaway, /\*\*.+\*\*/);
  assert.ok(lesson.concepts.every(item => /\*\*.+\*\*/.test(item.text)));
  assert.equal(lesson.concepts[0].title, `A wait over ${MAX_RETRY_AFTER} s`);
});

test("the figure shows each line the example's server answers and its client logs, as they arrive", skip, () => {
  const lines = printed.split("\n").map(line => line.trim());
  const answered = lines.filter(line => line.startsWith("request "));
  // Request 1 is sent three times, byte for byte: the server counts a retry only when the body is the one before, and
  // the rows of the second and the third attempt say so.
  assert.deepEqual(answered.map(line => line.match(/^request (\d), attempt (\d)/).slice(1).join(".")),
    ["1.1", "1.2", "1.3", "2.1", "3.1"]);
  assert.deepEqual([text("a2"), text("a3")], [["the same request"], ["the same request"]]);
  // Each question is the user's line of its request, as the example asks it.
  const asked = lines.filter(line => line.startsWith("you: ")).map(line => line.slice(5));
  assert.deepEqual([text("a1")[1], text("c1")[1]], asked.map(question => `user: ${question}`));
  // Each answer's status, and the headers the client reads, as the server sent them.
  const status = line => line.replace(/^request \d, attempt \d( after [\d.]+ s)?: /, "").split(", ");
  assert.deepEqual(text("r429"), status(answered[0]));
  assert.deepEqual(text("r503"), status(answered[1]));
  assert.deepEqual(text("r200")[0], status(answered[2])[0]);
  assert.deepEqual(text("r400"), status(answered[3]));
  assert.deepEqual(text("r503x"), status(answered[4]));
  assert.deepEqual(RETRY_ROWS.r429.lines.concat(RETRY_ROWS.r503.lines, RETRY_ROWS.r400.lines, RETRY_ROWS.r503x.lines)
    .filter(Array.isArray).map(([line, tone]) => [line.slice(0, 3), tone]),
    [["429", "warn"], ["503", "warn"], ["400", "bad"], ["503", "bad"]]);
  // The reply's tool call is the one the example scripts, which the loop then runs.
  assert.match(example, /"function": \{"name": "read_receipts", "arguments": json\.dumps\(\{"month": "July"\}\)\}/);
  assert.equal(text("r200")[1], 'tool call: read_receipts {"month": "July"}');
  assert.ok(lines.includes("loop: read_receipts(month='July') -> 3 receipts"));
  // The client's log lines; the backoff is drawn at random, and the figure draws the Run trace's draw.
  const logged = lines.filter(line => line.startsWith("client: ")).map(line => line.slice(8));
  assert.deepEqual(text("w1"), [logged[0]]);
  const drawn = backoff(1, undefined, DRAW).toFixed(1);
  assert.equal(text("w2")[0], logged[1].replace(/retrying in [\d.]+s/, `retrying in ${drawn}s`));
  assert.ok(Number(logged[1].match(/retrying in ([\d.]+)s/)[1]) >= 0.7 && Number(drawn) <= 1);
  // Request 2 carries the tool's result, as the history the run stopped with does; each stop is the line printed.
  assert.equal(text("b1")[1], lines.find(line => line.startsWith("history: ")).slice(9));
  assert.deepEqual([text("x1")[0], text("x2")[0]], lines.filter(line => line.startsWith("stopped: ")));
});

test("an answer lands on the ground of what it means: orange waits, red stops the run, green is sent or came back", () => {
  // Every row that arrived was green, a 429 and a 503 with them, so a failure read as good news (R10).
  const ground = key => frames[shownAt(key)].things[key].is;
  const keys = is => Object.keys(RETRY_ROWS).filter(key => ground(key) === is).sort();
  assert.deepEqual(keys("is-warned"), ["r429", "r503", "w1", "w2"]);
  assert.deepEqual(keys("is-stopped"), ["r400", "r503x", "x1", "x2"]);
  assert.deepEqual(keys("is-new"), ["a1", "a2", "a3", "b1", "c1", "r200"]);
  assert.match(read("book/learn/tools-walkthrough.css"),
    /\.flow\[data-flow="retries"\] \.flow-thing\.is-warned \.flow-line \{ background: var\(--warn-pale\); \}/);
});

test("the client's sleeps add up beside the rows: 2 s that retry-after names, then a backoff, 2.9 s for request 1", () => {
  // A row arrives as the line into the client lands; the wire is the client's.
  const markup = flowMarkup("retries");
  assert.match(markup, /data-part="wire"/);
  const slept = frames.map(frame => metric(frame, "slept"));
  const first = shownAt("w1"), second = shownAt("w2");
  assert.ok(first > 0 && second > first);
  assert.ok(slept.slice(0, first).every(value => value === "0 s" || value === undefined), slept.join());
  assert.equal(slept[first], `${backoff(0, ANSWERS[0].retryAfter, DRAW).toFixed(1)} s`);
  assert.equal(slept[second], `${(backoff(0, ANSWERS[0].retryAfter, DRAW) + backoff(1, undefined, DRAW)).toFixed(1)} s`);
  assert.equal(slept[second], "2.9 s");
  // Requests 2 and 3 go out once: the readout starts again at 0 s with request 2, and stays there (R17).
  const next = shownAt("b1");
  assert.ok(slept.slice(second, next).every(value => value === "2.9 s"), slept.join());
  assert.ok(slept.slice(next).every(value => value === "0 s"), slept.join());
  // The client sleeps after the 429 and the 503 only: each sleep's row comes right after its answer's.
  assert.equal(first, shownAt("r429") + 1);
  assert.equal(second, shownAt("r503") + 1);
  // One attempt at a time, the third the last of request 1; requests 2 and 3 go out once.
  assert.deepEqual(["a1", "a2", "a3", "b1", "c1"].map(key => metric(frames[shownAt(key)], "attempt")),
    ["1 of 3", "2 of 3", "3 of 3", "1 of 3", "1 of 3"]);
  assert.equal(DEFAULT_MAX_RETRIES + 1, 3);
});

test("the loop waits through request 1's failures for its one reply; a 400 and x-should-retry: false reach it", () => {
  const loop = frames.map(frame => metric(frame, "loop"));
  const replied = loop.indexOf("one reply");
  assert.equal(replied, shownAt("r200") + 1);
  assert.ok(loop.slice(0, replied).every(value => value === "waiting"));
  // The client returns the reply up the line to the loop, and the failures never cross it.
  for (const [index, frame] of frames.entries()) {
    const up = frame.active.includes("reply") || frame.active.includes("error");
    assert.equal(up, [replied, shownAt("x1"), shownAt("x2")].includes(index), `${index}: ${frame.caption}`);
  }
  // Neither error is sent again: the next row after each is the loop's stop, under no wait.
  for (const [answer, stop, status, header] of [["r400", "x1", 400, undefined], ["r503x", "x2", 503, "false"]]) {
    assert.equal(shouldRetry(status, header), false, answer);
    assert.equal(shownAt(stop), shownAt(answer) + 1);
    assert.equal(frames[shownAt(stop)].things[stop].is, "is-stopped");
    assert.match(metric(frames[shownAt(stop)], "loop"), new RegExp(`^stopped: HTTP ${status}$`));
  }
  assert.equal(shouldRetry(503), true);
  // The figure is a flow figure now; no lesson diagram or note under it stands for it.
  assert.equal(lessonDiagrams.retries, undefined);
  assert.deepEqual(lesson.resources.filter(block => ["diagram", "flow"].includes(block.kind)), [{ kind: "flow" }]);
  for (const stage of Object.keys(lesson.codeSteps)) assert.ok(frames.some(frame => frame.stage === stage), stage);
  assert.deepEqual([...new Set(frames.map(frame => frame.stage))],
    ["Retry-After", "Backoff", "Reply", "Not retried", "Server says no"]);
  for (const frame of frames) assert.ok(captionFits(frame.caption), frame.caption);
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
import { captionFits } from "./captions.mjs";

test("the Retries lesson says why a timeout leaves a write unknown, and the three ways that make a repeat safe", () => {
  assert.deepEqual(leadSections("retries").map(section => section.title),
    ["A failure that clears", "Sent again, run twice", "A write made safe to repeat"]);
  // The page opens on what one failure would cost and what the client does about it, before its two tables (R17); the
  // writes stand under Go deeper, after its idea to keep: the retries come first, and the writes after them.
  assert.match(leadIn("retries", "before"), /Without retries, one failed request would <strong>stop the whole run<\/strong>\./);
  assert.match(leadIn("retries", "before"), /the Model Client <strong>waits and sends the request again<\/strong>/);
  assert.equal(leadIn("retries", "after") + leadIn("retries", "end"), "");
  const markup = leadIn("retries", "deeper");
  // The lesson's own words: what the client does, and its limit, as the table above them gives it.
  assert.match(markup, new RegExp(`this client, at most ${["once", "twice"][DEFAULT_MAX_RETRIES - 1]}`));
  // The three ways, and where the third's SQL forms are: the chapter, which holds the three statements run below.
  for (const way of ["Idempotency key", "Dedupe table", "Set the state"])
    assert.ok(markup.includes(`<th data-label="Way">${way}</th>`), way);
  assert.match(markup, /The chapter linked above writes the third way out in SQL\./);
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
