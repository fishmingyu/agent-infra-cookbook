import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { flowMarkup, flowStages, flowState, flowTally, hasFlow } from "../book/learn/flow.mjs";
import { leadIn } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { plain as plainText } from "../book/learn/text.mjs";

const course = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = (id) => course.lessons.find((item) => item.id === id);
// Every frame of a figure, in order, with the name of its stage.
const frames = (id) => flowStages(id).flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState(id, s, frame) })));
const atEnd = (id, name) => frames(id).filter((state) => state.stage === name).at(-1);
const metric = (state, key) => state.metrics[key].join(" ").trim();
const box = (figure, part) => figure.replace(/\s+/g, " ")
  .match(new RegExp(`data-part="${part}"[^>]*left:(\\d+)px;top:(\\d+)px;width:(\\d+)px;height:(\\d+)px`)).slice(1).map(Number);
const HOLDERS = ["durable", "approvals", "coordination", "trajectory", "budget", "tracing"];
// The Coding Agents figures follow the same rules, but name the files the lesson changes, as a coding agent does.
const CODING = ["workspace", "testloop", "commands", "checkpoints"];

test("the figures of state holders say each step in one sentence, and mark a problem and its fix", () => {
  for (const id of HOLDERS) {
    const figure = flowMarkup(id);
    // The numbers to compare stand over the stage; under it stands one sentence, and no row of what changed. Shared
    // State shows the report and what each clerk read of it where they are kept, and Tracing what the trace
    // file holds in panels, as Skills does, so they have no numbers over their stage.
    if (["coordination", "tracing"].includes(id)) assert.ok(!figure.includes('class="flow-metrics"'), id);
    else assert.ok(figure.indexOf('class="flow-metrics"') >= 0
      && figure.indexOf('class="flow-metrics"') < figure.indexOf('class="flow-stage"'), id);
    assert.ok(!figure.includes("flow-changed") && !figure.includes("What changed"), id);
    // Every step says what is happening, in one short sentence, and no line of the figure is code to run.
    for (const { caption } of frames(id)) assert.ok(captionFits(caption), `${id}: ${caption}`);
    // The sentences beside the title are laid in the figure too, unseen; what is drawn carries no code.
    assert.ok(!/player-setting|\.py|journal\.|\(\)/.test(figure.replace(/<div class="flow-said-now">[\s\S]*?<\/div>/, "")), id);
    // The sentence is read out as it changes.
    assert.ok(figure.includes('data-flow-caption aria-live="polite"'), id);
  }
  // A problem is shown before the stage that fixes it, and only where the lesson is about that failure.
  const tags = (id) => flowStages(id).map((stage) => stage.tag).filter(Boolean);
  // Durable Execution plays two runs, and each is mended at one frame inside a stage: the call that may have run is
  // not run again, and the order system adds nothing to a repeat. Durable Approvals is mended where Kim's answer
  // reaches a process that never asked her. What the next process finds first has no tag.
  for (const id of ["durable", "approvals"]) assert.deepEqual(tags(id), ["problem"], id);
  for (const [id, name, mended] of [["durable", "Resume", /does not run it again/],
    ["durable", "Safe to repeat", /so it adds nothing/], ["approvals", "Decide", /Process B reads the approval/]]) {
    const run = frames(id).filter((state) => state.stage === name);
    const at = run.findIndex((state) => state.tag === "fix");
    assert.match(run[at].caption, mended);
    assert.deepEqual(run.map((state) => state.tag), run.map((_, n) => (n < at ? "" : "fix")), name);
  }
  // Shared State's file works until the second write lands, so only that frame is a problem. The numbers are seen to mend
  // it only where both lines stand in the report, the last frame.
  assert.deepEqual(tags("coordination"), []);
  assert.deepEqual(frames("coordination").map((state) => state.tag),
    ["", "", "", "problem", ...Array(10).fill(""), "fix"]);
  // Why a Trial Failed tags the step where the five failures look alike, and the one where the repaired trial passes:
  // to read the record repairs nothing yet.
  assert.deepEqual(tags("trajectory"), []);
  assert.deepEqual(frames("trajectory").map((state) => state.tag).filter(Boolean), ["problem", "fix"]);
  // Shared Budget plays one allowance at work, a refusal and all, and nothing in it goes wrong.
  assert.deepEqual(tags("budget"), []);
  // Tracing tags the report that lacks an amount, and the frame where the trace has given the cause.
  assert.deepEqual(tags("tracing"), ["problem"]);
  assert.deepEqual(frames("tracing").map((state) => state.tag).filter(Boolean), ["problem", "problem", "fix"]);
  // Workspace Tools, Edit, Test, Fix and Command Limits tag the frame where a failure shows, and the frame where its
  // repair is seen to work, and those after them, never a whole stage: under the sentence that only asks for a command,
  // "Problem" or "Fix" had nothing to point at.
  const spans = (id) => frames(id).reduce((all, { stage, tag }) => {
    if (!tag) return all;
    const last = all.at(-1);
    if (last?.[0] === stage && last[1] === tag) last[2] += 1;
    else all.push([stage, tag, 1]);
    return all;
  }, []);
  for (const id of ["workspace", "testloop", "commands"]) assert.deepEqual(tags(id), [], id);
  assert.deepEqual(spans("workspace"), [["Not unique", "problem", 2], ["Unique", "fix", 3]]);
  assert.deepEqual(spans("testloop"), [["Run first", "problem", 1], ["Run again", "fix", 2]]);
  assert.deepEqual(spans("commands"), [["Too slow", "problem", 1], ["A longer limit", "fix", 1]]);
  // Checkpoints plays an edit that is refused, which saves nothing, and one that lands and is put back: nothing in it
  // goes wrong, so it tags no stage.
  assert.deepEqual(tags("checkpoints"), []);
  assert.ok(!frames("checkpoints").some((state) => state.tag), "checkpoints");
  // In Edit, Test, Fix running the tests first is the habit taught: its stage is tagged a problem only from the
  // failure the run finds.
  const run = frames("testloop").filter((state) => state.stage === "Run first");
  assert.deepEqual(run.map((state) => state.tag), ["", "", "", "problem"]);
  assert.match(run[3].caption, /^One test fails/);
  for (const id of ["hooks", "safety", "compaction"]) assert.ok(!flowMarkup(id).includes("flow-step-tag"), id);
});

test("the coding figures say each step in a short sentence, and name no runtime source", () => {
  for (const id of CODING) {
    const figure = flowMarkup(id);
    // No numbers over the stage: the panels show the messages and the files themselves.
    assert.ok(!figure.includes('class="flow-metrics"'), id);
    for (const { caption } of frames(id)) assert.ok(captionFits(caption), `${id}: ${caption}`);
    // The files are the workspace's own; no path into the runtime, no setting to choose.
    const drawn = figure.replace(/<div class="flow-said-now">[\s\S]*?<\/div>/, "");
    assert.ok(!/player-setting|agent\//.test(drawn), id);
  }
  // Old text that occurs twice changes nothing; naming more of line 5 changes that line alone, and line 15 stays.
  const refused = atEnd("workspace", "Not unique").things;
  assert.ok(refused.refused.show && refused.refused.is === "is-stopped" && refused.f5.show && !refused.fixed.show);
  const edited = atEnd("workspace", "Unique").things;
  assert.ok(edited.fixed.show && !edited.f5.show && edited.f15.show && edited.edited.show);
  // A test run passes on its exit code, and the model answers after it; a command that runs too long is killed, and
  // the limit can be raised.
  const passed = atEnd("testloop", "Run again").things;
  assert.ok(passed.passed.show && passed.answer.show && passed.fixed.show);
  assert.equal(atEnd("commands", "Too slow").things.timedOut.is, "is-stopped");
  assert.ok(atEnd("commands", "A longer limit").things.slowPassed.show);
  // A restore puts the saved copy back, and the checkpoint keeps it.
  const restored = atEnd("checkpoints", "Restore").things;
  assert.ok(restored.f5.show && !restored.fixed.show && restored.copy.show);
});

test("a worker and the one that replaces it share a place, so one of them is drawn at every frame", () => {
  for (const id of HOLDERS) {
    const figure = flowMarkup(id);
    if (!figure.includes('data-part="worker-b"')) continue;
    assert.deepEqual(box(figure, "worker-a"), box(figure, "worker-b"), id);
    frames(id).forEach((state, n) => {
      const drawn = ["worker-a", "worker-b"].filter((part) => !state.hide.includes(part));
      assert.equal(drawn.length, 1, `${id} frame ${n}: ${drawn.join(", ")}`);
    });
  }
});

// The journal's panel and the order system's, as tables: the names of their columns, and, at a frame, each row they
// show, by the text of its first cell, with the cells laid over it (the text of each, its tone, by its column's name).
function tables(id) {
  const bodies = Object.fromEntries([...flowMarkup(id).matchAll(/data-thing="([^"]+)">([\s\S]*?)<\/div>/g)].map((m) => [m[1], m[2]]));
  const spans = (body) => [...body.matchAll(/<span>([^<]*)<\/span>/g)].map((m) => m[1]);
  const heads = Object.fromEntries(Object.entries(bodies).filter(([, body]) => body.includes("is-cells is-head"))
    .map(([key, body]) => [key, { columns: spans(body), widths: body.match(/grid-template-columns:([^"]+)"/)[1].split(" ").map(parseFloat) }]));
  return (state) => Object.entries(heads).map(([key, { columns, widths }]) => {
    const [, top] = state.things[key].at;
    // A row's cells start at the row's left, 10 in from the panel's padding; a cell stands centered in its column.
    const left = state.things[key].at[0] - 300 + 10;
    const centers = widths.map((width, n) => left + widths.slice(0, n).reduce((sum, each) => sum + each, 0) + width / 2);
    const shown = Object.entries(state.things).filter(([, thing]) => thing.show);
    const rows = shown.filter(([name]) => bodies[name].includes('class="flow-line is-cells"')
      && state.things[name].at[1] > top && state.things[name].at[1] < top + 40 * 4)
      .sort(([, a], [, b]) => a.at[1] - b.at[1]).map(([name, thing]) => {
        const row = { [columns[0]]: spans(bodies[name])[0] };
        for (const [cell, { at: [x, y] }] of shown.filter(([other]) => bodies[other].includes("flow-cell"))) {
          if (y !== thing.at[1]) continue;
          const text = bodies[cell].match(/>([^<]*)<\/span>/)[1], tone = bodies[cell].match(/flow-cell(?: is-(\w+))?/)[1];
          row[columns[centers.findIndex((center) => Math.abs(center - x) < 1)]] = tone ? `${text} ${tone}`.trim() : text;
        }
        return row;
      });
    return { columns, rows };
  });
}

// The Session's panel at a frame: each message it shows, top to bottom, as [role, text], its lines joined by spaces.
function sessionRows(id) {
  const plain = (html) => html.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  const rows = /data-thing="([^"]+)"><div class="flow-line is-said[^"]*">(.*?)<\/div>/g;
  const said = Object.fromEntries([...flowMarkup(id).matchAll(rows)]
    .map(([, key, body]) => [key, [body.match(/player-chip[^>]*>([^<]+)</)[1],
      plain([...body.matchAll(/<span>([^<]*)<\/span>/g)].map(([, line]) => line).join(" "))]]));
  return (state) => Object.entries(state.things).filter(([key, thing]) => key in said && thing.show)
    .sort(([, a], [, b]) => a.at[1] - b.at[1]).map(([key]) => said[key]);
}

test("a crash takes the worker process and its memory, and the journal and the order system keep theirs", () => {
  const figure = flowMarkup("durable");
  // One process outline for each worker, in the same place; the journal and the order system stand outside it, and a
  // panel magnifies each of them beside it.
  assert.deepEqual(box(figure, "worker-a"), box(figure, "worker-b"));
  const [x, , w] = box(figure, "worker-a");
  for (const part of ["store", "outside"]) assert.ok(box(figure, part)[0] > x + w, part);
  for (const [panel, part] of [["journal", "store"], ["orders", "outside"]])
    assert.ok(box(figure, panel)[0] > box(figure, part)[0] + box(figure, part)[2], panel);
  assert.ok(figure.includes(">Process A<") && figure.includes(">Process B<"));
  // The write to the order system runs below the journal, not across it. The Session stands over the journal,
  // outside the process too, and its panel over the journal's; the Loop adds to it along a line of its own.
  const [, sy, , sh] = box(figure, "store");
  assert.ok(/data-edge="write"\s+d="M162 300H236"/.test(figure) && 300 > sy + sh);
  assert.ok(box(figure, "session")[0] > x + w && box(figure, "session")[1] + box(figure, "session")[3] < sy);
  assert.ok(box(figure, "sessionPanel")[1] + box(figure, "sessionPanel")[3] < box(figure, "journal")[1]);
  assert.match(figure, /data-edge="add"\s+d="M146 140V52H236"/);

  const run = frames("durable"), table = tables("durable"), session = sessionRows("durable");
  const journal = (state) => table(state)[0].rows, orders = (state) => table(state)[1].rows;
  const request = [["user", "Record order #41."]];
  // The call is saved before it runs: a row with no attempt and no result, and no order yet.
  const saved = atEnd("durable", "Save the call");
  assert.deepEqual(journal(saved), [{ call: "record_order(order-41)", "safe to repeat": "no", attempts: "0" }]);
  assert.deepEqual([orders(saved), metric(saved, "orders")], [[], "0"]);
  // Attempt 1 is saved before Tools records the order, and the order lands in the order system as that line does.
  const attempt = run.findIndex((state) => journal(state)[0]?.attempts === "1");
  const order = run.findIndex((state) => orders(state).length);
  assert.ok(attempt > 0 && order === attempt + 1 && run[order].active.includes("write"));
  assert.deepEqual(orders(run[order]), [{ "operation ID": "order-41" }]);
  const wrote = atEnd("durable", "Run the call");
  assert.ok(wrote.things.call.show && metric(wrote, "orders") === "1");
  // The crash takes the Loop's call; the journal keeps attempt 1 with its result cell empty.
  const crash = atEnd("durable", "Crash");
  assert.deepEqual([crash.down, crash.off], [["worker-a"], ["loop", "tools"]]);
  assert.ok(!crash.things.call.show);
  assert.deepEqual(journal(crash), [{ call: "record_order(order-41)", "safe to repeat": "no", attempts: "1",
    result: "none" }]);
  assert.deepEqual(orders(crash), [{ "operation ID": "order-41" }]);
  // The model is told nothing until Process B saves a result, and that result is that the call was interrupted:
  // its answer is the Session's last row, added in the frame that says it.
  const told = run.find((state) => session(state).length === 4);
  assert.equal(told.stage, "Resume");
  const answers = run.filter((state) => /\b(?:adds its|the model’s) answer: /.test(state.caption));
  assert.equal(answers[0], told);
  assert.deepEqual(answers.map((state) => session(state).at(-1)),
    [["assistant", "Interrupted; inspect the backend."], ["assistant", "Recorded order #41."]]);
  assert.ok(answers.every((state) => !session(run[run.indexOf(state) - 1]).some(([, text]) => text.startsWith(
    session(state).at(-1)[1]))));
  const resumed = atEnd("durable", "Resume");
  assert.deepEqual([resumed.hide, resumed.down], [["worker-a"], []]);
  assert.deepEqual(journal(resumed)[0], { call: "record_order(order-41)", "safe to repeat": "no", attempts: "1",
    result: "Interrupted warn" });
  // Safe to repeat: a second run opens on its own crash, which leaves what the first run's left, its call saved as safe
  // to repeat: the one cell that differs is the one marked. Process B saves attempt 2 and records the order again under
  // the same operation ID, which the order system already holds, so it keeps one row.
  const replay = run.filter((state) => state.stage === "Safe to repeat");
  assert.deepEqual([journal(replay[0]), orders(replay[0]), session(replay[0]), replay[0].down, replay[0].off],
    [[{ ...journal(crash)[0], "safe to repeat": "yes" }], orders(crash), request, crash.down, crash.off]);
  const marked = Object.entries(replay[0].things).filter(([, thing]) => thing.show && thing.is).map(([key]) => key);
  assert.deepEqual(marked, ["safe1"]);
  const [, finds, sends, held41] = replay;
  assert.ok(finds.active.includes("read") && !finds.active.includes("write"));
  assert.deepEqual([journal(finds), finds.hide, finds.down], [journal(replay[0]), ["worker-a"], []]);
  assert.ok(sends.active.indexOf("save") < sends.active.indexOf("write"));
  assert.equal(journal(sends)[0].attempts, "2");
  assert.ok(held41.active.includes("order") && held41.things.confirmed.show);
  const last = run.at(-1);
  assert.deepEqual(journal(last), [{ call: "record_order(order-41)", "safe to repeat": "yes", attempts: "2",
    result: "recorded: true ok" }]);
  assert.deepEqual([orders(last), metric(last, "orders")], [[{ "operation ID": "order-41" }], "1 ok"]);
  assert.ok(replay.every((state) => orders(state).length === 1), "the replay adds no row");
  // The Session gets a call only with its result (durable.py: only complete batches enter conversation history), so
  // across each crash it holds the request alone, and it gets the call and its result in one frame, once the journal
  // holds the result, along the line from the Loop: in the first run in a frame that says so, and in the second, which
  // plays only what differs, with the answer. The frame after the first crash says it holds neither, the Session lit
  // (R17-C1).
  const sizes = run.map((state) => session(state).length);
  assert.deepEqual(sizes, [...Array(9).fill(1), 3, 4, ...Array(5).fill(1), 4]);
  for (const [n, state] of run.entries()) {
    if (sizes[n] < 3 || sizes[n - 1] !== 1) continue;
    assert.ok(state.active.includes("add"), state.caption);
    if (sizes[n] === 3) assert.match(state.caption, /\bSession\b/);
    assert.ok(!["none", undefined].includes(journal(run[n - 1])[0].result), state.caption);
    assert.deepEqual(session(state).slice(0, 2), [...request, ["assistant", "Tool call: record_order(order-41)"]]);
  }
  const [dies, held] = run.filter((state) => state.stage === "Crash");
  assert.deepEqual([dies.about, dies.caption], [["worker-a"],
    "Process A dies before it saves the result, which was only in its memory."]);
  assert.deepEqual([held.stage, held.active, held.about, session(held)],
    ["Crash", ["session"], ["sessionPanel"], request]);
  // The user's message, so as not to be read as a model request (R18).
  assert.match(held.caption,
    /^The Session holds the user’s message, and nothing of the call\. It cannot tell that a tool ran\.$/);
  assert.ok(held.things.sNone.show, "the Session says it holds no call yet");
});

test("the process that runs is named at every step of Durable Execution, over the stage and in its held foot", () => {
  // Two processes take turns in one place, and a phone's view leaves it for the journal and the Session, so the one
  // that runs is also the figure's first number, which the held foot says again once the tiles are out of view.
  const tiles = flowMarkup("durable").matchAll(/data-metric="([^"]+)"[^>]*><span>([^<]+)</g);
  assert.deepEqual([...tiles].map(([, key, label]) => [key, label]),
    [["process", "Process"], ["orders", "Orders in the order system"]]);
  flowStages("durable").forEach((stage, s) => {
    for (let frame = 0; frame < stage.frames; frame++) {
      const state = flowState("durable", s, frame);
      const [drawn] = ["worker-a", "worker-b"].filter((part) => !state.hide.includes(part));
      const name = drawn === "worker-a" ? "A" : "B", dead = state.down.includes(drawn);
      const foot = `Process ${name}${dead ? " died" : ""} · Orders `;
      assert.equal(metric(state, "process"), dead ? `${name} died bad` : name, state.caption);
      for (const layout of ["wide", "phone"])
        assert.ok(flowTally("durable", s, frame, { layout }).startsWith(foot), foot);
      // A sentence that names a process names the one drawn.
      for (const [, said] of state.caption.matchAll(/Process ([AB])/g)) assert.equal(said, name, state.caption);
    }
  });
});

// The examples, run for real: examples/16_durable.py's worker stopped where the figure stops it, its journal read after
// each crash and each recovery; examples/21_approvals.py with its journal read after each resume and Kim's decision.
// Each prints its records last, as JSON: each call of durable_calls, with its decision from durable_approvals, the
// order system's table, and the Session's messages, as the model reads them.
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: new URL("../", import.meta.url), encoding: "utf8",
      timeout: 60000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
const skip = { skip: python(["--version"]) === null };
const READ = `
import json, sqlite3
from pathlib import Path
def read(journal, orders, table, column):
    with sqlite3.connect(journal) as db:
        decided = {call_id: (decision, actor) for call_id, decision, actor
                   in db.execute('SELECT call_id, decision, actor FROM durable_approvals')}
        rows = [{'call': json.loads(call), 'replay_safe': safe, 'attempts': attempts, 'decision': decided.get(call_id),
                 'result': result and json.loads(json.loads(result)['content'])} for call_id, call, safe, attempts, result
                in db.execute('SELECT call_id, call, replay_safe, attempts, result FROM durable_calls ORDER BY rowid')]
        messages = [message for message in (json.loads(row[0]) for row
                    in db.execute('SELECT message FROM durable_messages ORDER BY seq'))
                    if message['role'] in ('user', 'assistant', 'tool')]
    kept = []
    if Path(orders).exists():
        with sqlite3.connect(orders) as db:
            kept = [row[0] for row in db.execute(f'SELECT {column} FROM {table}')]
    return {'rows': rows, 'orders': kept, 'messages': messages}
`;
const DURABLE_RUN = `${READ}
import subprocess, sys, tempfile
seen = {}
with tempfile.TemporaryDirectory() as folder:
    for policy, point in [('unsafe', 'intent'), ('unsafe', 'effect'), ('safe', 'effect')]:
        journal, orders = (str(Path(folder) / f'{policy}-{point}{suffix}') for suffix in ('.sqlite', '-backend.sqlite'))
        worker = [sys.executable, '-m', 'examples.16_durable', '--worker', journal, orders]
        assert subprocess.run([*worker, point, policy], capture_output=True).returncode == 17
        seen[f'{policy} {point}'] = read(journal, orders, 'effects', 'operation_id')
        if point == 'effect':
            subprocess.run([*worker, 'none', policy], capture_output=True, check=True)
            seen[f'{policy} resumed'] = read(journal, orders, 'effects', 'operation_id')
print(json.dumps(seen))
`;
const APPROVALS_RUN = `${READ}
import importlib, tempfile
from agent.ext.long_running.durable import DurableSession
example = importlib.import_module('examples.21_approvals')
seen, resume, resolve = [], example.resume, DurableSession.resolve
with tempfile.TemporaryDirectory() as folder:
    path = Path(folder) / 'approval.sqlite'
    def reading(step, run):
        def wrapped(*args):
            out = run(*args)
            seen.append([step, read(path, str(path) + '.backend', 'orders', 'id')])
            return out
        return wrapped
    example.resume, DurableSession.resolve = reading('resume', resume), reading('resolve', resolve)
    example.worker(path)
    example.worker(path, 'approve')
print(json.dumps(seen))
`;
import { captionFits } from "./captions.mjs";
// A record as the journal's panel shows it: the call by its tool and order, and each cell the panel fills. What the
// journal keeps as `replay_safe`, 0 or 1, the panel calls safe to repeat, no or yes: beside a count of attempts a
// number read as a count too.
const shown = ({ call, replay_safe, attempts, decision, result }, columns) => Object.fromEntries(Object.entries({
  call: `${call.function.name}(${JSON.parse(call.function.arguments).operation_id})`,
  "safe to repeat": ["no", "yes"][replay_safe],
  decision: decision && (decision[1] ? `${decision[0]} · ${decision[1]}` : decision[0]),
  attempts: String(attempts), result: result && (result.error ? result.error.type : `recorded: ${result.recorded}`),
}).filter(([column, text]) => columns.includes(column) && text));
// A row of the figure without its tones, and with no result where the cell is the empty one a crash leaves.
const plain = (row) => Object.fromEntries(Object.entries(row).map(([column, text]) => [column, text.replace(/ (ok|warn)$/, "")])
  .filter(([column, text]) => !(column === "result" && text === "none")));

test("the Durable Execution figure holds the records examples/16_durable.py writes, at each crash and recovery", skip, () => {
  const seen = JSON.parse(python(["-c", DURABLE_RUN]).trim().split("\n").at(-1));
  const run = frames("durable"), table = tables("durable"), session = sessionRows("durable");
  const columns = table(run[0])[0].columns;
  const panel = (state) => ({ rows: table(state)[0].rows.map(plain),
    orders: table(state)[1].rows.map((row) => row["operation ID"]), messages: session(state) });
  // A message as the Session's panel shows it: its role, and its text, or the call by its tool and order.
  const called = ({ function: { name, arguments: args } }) => `${name}(${JSON.parse(args).operation_id})`;
  const said = ({ role, content, tool_calls: calls }) => [role, calls ? `Tool call: ${calls.map(called)}` : content];
  const record = (key) => ({ rows: seen[key].rows.map((row) => shown(row, columns)), orders: seen[key].orders,
    messages: seen[key].messages.map(said) });
  // The call saved before it runs; attempt 1 with no result once the write has landed; the result Process B saves.
  assert.deepEqual(panel(atEnd("durable", "Save the call")), record("unsafe intent"));
  assert.deepEqual(panel(atEnd("durable", "Crash")), record("unsafe effect"));
  assert.deepEqual(panel(atEnd("durable", "Resume")), record("unsafe resumed"));
  const replay = run.filter((state) => state.stage === "Safe to repeat");
  assert.deepEqual(panel(replay[0]), record("safe effect"));
  assert.deepEqual(panel(replay.at(-1)), record("safe resumed"));
  // What the example prints: the model's answer after each recovery, one order each time, and the attempts.
  const printed = python(["-m", "examples.16_durable"]).trim().split("\n");
  const answer = (state) => session(state).at(-1)[1];
  assert.equal(printed[0], `unsafe recovery: ${answer(atEnd("durable", "Resume"))} effects=1; attempts=1`);
  assert.equal(printed[1], `safe recovery: ${answer(run.at(-1))} effects=1; attempts=2`);
  assert.deepEqual([metric(atEnd("durable", "Resume"), "orders"), metric(run.at(-1), "orders")], ["1", "1 ok"]);
});

test("the Durable Approvals figure holds the records examples/21_approvals.py writes, before and after Kim decides", skip, () => {
  const seen = JSON.parse(python(["-c", APPROVALS_RUN]).trim().split("\n").at(-1));
  const run = frames("approvals"), table = tables("approvals");
  const columns = table(run[0])[0].columns;
  const panel = (state) => ({ rows: table(state)[0].rows.map(plain),
    orders: table(state)[1].rows.map((row) => row["operation ID"]) });
  const record = ([, { rows, orders }]) => ({ rows: rows.map((row) => shown(row, columns)), orders });
  // Process A's resume pauses; Process B's pauses again; Kim's decision is saved; the last resume records order 41.
  assert.deepEqual(seen.map(([step]) => step), ["resume", "resume", "resolve", "resume"]);
  assert.deepEqual(panel(atEnd("approvals", "Process stops")), record(seen[0]));
  assert.deepEqual(panel(atEnd("approvals", "Resume")), record(seen[1]));
  const decided = run.find((state) => state.active.includes("decide"));
  assert.deepEqual(panel(decided), record(seen[2]));
  assert.deepEqual(panel(run.at(-1)), record(seen[3]));
});

test("Durable approvals plays Durable execution's steps again, with a decision before the attempt", () => {
  const captions = (id) => Object.fromEntries(flowStages(id).map((stage, s) =>
    [stage.name, [...Array(stage.frames).keys()].map((frame) => flowState(id, s, frame).caption)]));
  assert.deepEqual(captions("durable"), {
    "Save the call": ["The model’s reply asks for one call: record order 41, which pays for Ada’s July trip.",
      "Before the call runs, Process A saves it in the run journal."],
    "Run the call": ["Just before the tool starts, Process A saves attempt 1. From here on, the order may be recorded.",
      "Tools runs the call and records order 41 in the order system."],
    Crash: ["Process A dies before it saves the result, which was only in its memory.",
      "The Session holds the user’s message, and nothing of the call. It cannot tell that a tool ran."],
    Resume: ["The program starts again, as Process B, and opens the same run journal.",
      "It finds attempt 1 and no result: the order may be recorded, or not.",
      "The tool is not marked safe to repeat, so Process B does not run it again. It saves `Interrupted` as the result.",
      "Now the call has a result, so Loop adds the call and its result to the Session.",
      // The model's answer names a backend, which the sentence says is the order system of every other step.
      "Loop asks the model again and adds its answer: someone must check the backend (the order system)."],
    // The second run says that it starts over and the one thing that differs: the tool is marked safe to repeat, so the
    // call runs again.
    "Safe to repeat": [
      "Start again, with one change: the app marks the tool safe to repeat. Process A dies at the same step.",
      "Process B finds attempt 1 and no result, as before. But this time the tool is marked safe to repeat.",
      "It saves attempt 2, then records order 41 again under the same operation ID.",
      "The order system has that operation ID already, so it adds nothing. Ada’s trip is paid once.",
      "Process B saves the result in the run journal.",
      "Loop adds the call and its result to the Session, then the model’s answer: order 41 is recorded."],
  });
  assert.deepEqual(captions("approvals"), {
    Ask: ["One reply asks for two calls: record orders 41 and 99. Each has to wait for Kim.",
      "Process A saves both calls in the run journal before either runs.",
      "Order 41 comes first. Kim has not decided on it, so its decision is saved as `pending`.",
      // What the app that resumed the run gets back from it (DurableSession.approve raises Paused), and only then the
      // question: the app looks up what waits once the run has paused.
      "The run pauses: the exception `Paused` tells the app that a call waits for a person.",
      "The app finds order 41 in the run journal and asks Kim to review it."],
    "Process stops": ["Process A stops before Kim answers: it crashed, or the app was updated. "
      + "The question stays in the journal."],
    Resume: ["Process B starts, opens the same run journal and resumes the run.",
      "It finds order 41 still `pending`, so the run pauses again. Kim is not asked twice."],
    // Once approved, the call runs as Durable Execution's does, in the order that lesson teaches: one frame for the
    // attempt and the order, and one for the result, which is saved after the order is recorded.
    Decide: ["Kim approves order 41, and the app saves her decision in the run journal, beside the call.",
      "The app resumes the run, and Process B reads the approval: the call may run.",
      "It saves attempt 1, and Tools records order 41 in the order system.",
      "Then it saves the result in the run journal, as in Durable Execution."],
    // Order 99 waits because a decision is for one call (DurableSession.approve), which the frame says.
    "A second call": ["Kim’s decision was for one call only, so the run pauses again, now for order 99."],
  });
  // The second figure is the first one with the app where the Session stands, over the journal: the same parts and
  // lines, and no Session's panel.
  const parts = (id) => Object.fromEntries(flowParts(id).map(({ part, box: at }) => [part, at]));
  const [first, second] = [parts("durable"), parts("approvals")];
  for (const part of ["worker-a", "worker-b", "loop", "tools", "store", "outside"])
    assert.deepEqual(second[part], first[part], part);
  assert.deepEqual(second.app.slice(0, 3), first.session.slice(0, 3));
  assert.deepEqual(Object.keys(second).sort(),
    [...Object.keys(first).filter((part) => !["session", "sessionPanel"].includes(part)), "app"].sort());
});

test("the Session gets a call only with its result, which is why the journal is what a new process reads", () => {
  const terms = lesson("durable").resources.find((block) => block.title === "What each place knows after a crash");
  const [session, journal] = terms.items.map(([, meaning]) => meaning);
  assert.match(session, /A reply’s calls are saved here once all have results, so a crash midway leaves none\./);
  // The call is saved first, before it runs, and then each attempt, which the page names as one start of its tool.
  assert.match(journal, /It saves the call first, then each \*\*attempt\*\* \(one start of its tool\), then the result\./);
  const source = readFileSync(new URL("../agent/ext/long_running/durable.py", import.meta.url), "utf8");
  assert.match(source, /Only complete batches enter conversation history\./);
  assert.match(source, /reruns only if its tool was replay-safe both at admission and now/);
});

test("the panels name what durable.py and the examples keep: the journal's columns, the call, the order", () => {
  const source = readFileSync(new URL("../agent/ext/long_running/durable.py", import.meta.url), "utf8");
  const columnsOf = (code, name) => code.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${name} \\(([\\s\\S]+?)\\)[;']`))[1]
    .split(",").map((column) => column.trim().split(/\s+/)[0]);
  const calls = columnsOf(source, "durable_calls"), approvals = columnsOf(source, "durable_approvals");
  const [durableJournal, durableOrders] = tables("durable")(frames("durable").at(-1));
  const [approvalJournal, approvalOrders] = tables("approvals")(frames("approvals").at(-1));
  // Durable execution's journal shows durable_calls; Durable approvals' puts durable_approvals' decision in its place.
  // A column stands under the page's own word for it, and the page names the code's beside it once.
  const KEPT_AS = { "safe to repeat": "replay_safe" };
  assert.deepEqual(durableJournal.columns, ["call", "safe to repeat", "attempts", "result"]);
  assert.deepEqual(approvalJournal.columns, ["call", "decision", "attempts", "result"]);
  for (const column of durableJournal.columns) assert.ok(calls.includes(KEPT_AS[column] ?? column), column);
  const next = lesson("durable").resources.find((block) => block.title === "What the next process can do");
  assert.ok(next.rows.some(([, can]) => can.includes("marked safe to repeat (`replay_safe`)")));
  assert.ok(approvals.includes("decision") && approvals.includes("actor"));
  // The order systems are the examples' own tables, effects in examples/16_durable.py and orders in 21_approvals.py:
  // one column each, its key, which holds the call's operation ID, as the panels name it.
  const example = (name) => readFileSync(new URL(`../examples/${name}.py`, import.meta.url), "utf8");
  for (const [orders, name, table, column] of [[durableOrders, "16_durable", "effects", "operation_id"],
    [approvalOrders, "21_approvals", "orders", "id"]]) {
    assert.deepEqual([orders.columns, columnsOf(example(name), table)], [["operation ID"], [column]], name);
    assert.ok(example(name).includes(`execute('INSERT OR IGNORE INTO ${table} VALUES (?)', (operation_id,))`), name);
  }
  // The call is record_order with the operation ID the example's model sends.
  const offline = readFileSync(new URL("../examples/_offline.py", import.meta.url), "utf8");
  const sent = offline.slice(offline.indexOf("def durable_chat")).match(/reply\(calls=\[\('(\w+)', \{'operation_id': '([\w-]+)'\}\)\]\)/);
  assert.deepEqual(durableJournal.rows.map((row) => row.call), [`${sent[1]}(${sent[2]})`]);
  assert.deepEqual(durableOrders.rows, [{ "operation ID": sent[2] }]);
  const ORDERS = example("21_approvals").match(/^ORDERS = \[([^\]]+)\]/m)[1].split(",").map((name) => name.trim().slice(1, -1));
  assert.deepEqual(approvalJournal.rows.map((row) => row.call), ORDERS.map((name) => `record_order(${name})`));
  // A decision is saved as pending, then as what the app decided and who: durable.py's values, Kim's name.
  assert.match(source, /'pending', time\.time\(\)\)\)/);
  assert.match(source, /return approval\[1\] == 'approved'/);
  assert.match(example("21_approvals"), /session\.resolve\(request\['id'\], decision == 'approve', 'kim'\)/);
  assert.deepEqual(approvalJournal.rows.map((row) => row.decision), ["approved · kim ok", "pending warn"]);
});

test("a pending decision outlives the worker and binds to the call it is for", () => {
  const run = frames("approvals"), table = tables("approvals");
  const journal = (state) => table(state)[0].rows, orders = (state) => table(state)[1].rows;
  // Both calls of the reply reach the journal in one step, as DurableSession.begin saves them, before any decision.
  const source = readFileSync(new URL("../agent/ext/long_running/durable.py", import.meta.url), "utf8");
  assert.match(source.slice(source.indexOf("    def begin(")), /^\s+self\._db\.executemany\("INSERT INTO durable_calls/m);
  const savedAt = run.findIndex((state) => journal(state).length);
  assert.deepEqual(journal(run[savedAt]), [{ call: "record_order(order-41)", attempts: "0" },
    { call: "record_order(order-99)", attempts: "0" }]);
  assert.ok(run[savedAt].active.includes("save"));
  // Order 41's decision is saved as pending, spending no attempt, and outlives Process A; Process B finds it pending.
  const stopped = atEnd("approvals", "Process stops"), resumed = atEnd("approvals", "Resume");
  for (const state of [stopped, resumed]) {
    assert.deepEqual(journal(state), [{ call: "record_order(order-41)", decision: "pending warn", attempts: "0" },
      { call: "record_order(order-99)", attempts: "0" }], state.stage);
    assert.deepEqual([orders(state), metric(state, "waiting"), metric(state, "orders")], [[], "order-41 warn", "0"]);
  }
  assert.deepEqual(stopped.down, ["worker-a"]);
  // The run pauses before Kim is asked, as in the example: resume raises Paused, and only then does the app read what
  // waits from the journal.
  const pausedAt = run.findIndex((state) => state.things.paused.show), askedAt = run.findIndex((state) => state.things.asked.show);
  assert.deepEqual([pausedAt, askedAt], [savedAt + 2, savedAt + 3]);
  assert.deepEqual([run[pausedAt].active, run[askedAt].active], [["loop", "app"], ["row41", "ask", "app"]]);
  assert.match(readFileSync(new URL("../examples/21_approvals.py", import.meta.url), "utf8"),
    /session\.resume\(agent, approve=session\.approve\)\n {4}except Paused:\n.*session\.pending_approvals/);
  // Process B's run pauses again on the pending decision, as DurableSession.claim raises Paused; only after Kim's
  // decision is saved beside the call does the app resume it, and Process B reads the approval.
  assert.ok(resumed.things.paused.show && resumed.active.includes("read"));
  const decided = run.findIndex((state) => journal(state)[0]?.decision === "approved · kim ok");
  assert.ok(run[decided].active.includes("decide") && run[decided].things.paused.show);
  assert.ok(!run[decided + 1].things.paused.show && run[decided + 1].active.includes("read"));
  assert.match(run[decided + 1].caption, /resumes the run/);
  // Nothing is recorded until then. Attempt 1 is saved and the order recorded in one frame, and the result is saved in
  // the next: in one frame, the journal showed the result while the order system still held no order.
  const orderAt = run.findIndex((state) => orders(state).length);
  assert.ok(orderAt > decided + 1 && run.slice(0, orderAt).every((state) => metric(state, "orders") === "0"));
  assert.deepEqual([journal(run[orderAt - 1])[0].attempts, journal(run[orderAt])[0].attempts], ["0", "1"]);
  assert.ok(run[orderAt].active.indexOf("save") < run[orderAt].active.indexOf("write"));
  assert.deepEqual(orders(run[orderAt]), [{ "operation ID": "order-41" }]);
  // Order 99's decision is saved only once order 41's result is, and in the same frame Kim is asked about it and the
  // run pauses on it, as the frames of order 41 have shown one by one.
  const resultAt = run.findIndex((state) => journal(state)[0]?.result);
  const decidedAt = run.findIndex((state) => journal(state)[1]?.decision);
  assert.ok(resultAt === orderAt + 1 && decidedAt === resultAt + 1);
  assert.deepEqual(run[resultAt].active, ["result", "loop", "save-again", "store"]);
  const asked99 = run.findIndex((state) => state.things.asked99.show), asks = run[asked99];
  assert.ok(asked99 === decidedAt && asked99 === run.length - 1);
  const line = (name) => asks.active.indexOf(name);
  assert.ok(line("save") >= 0 && line("save") < line("ask") && !asks.active.includes("write"));
  const last = run.at(-1);
  assert.ok(last.things.paused.show);
  assert.deepEqual(journal(last), [
    { call: "record_order(order-41)", decision: "approved · kim ok", attempts: "1", result: "recorded: true ok" },
    { call: "record_order(order-99)", decision: "pending warn", attempts: "0" }]);
  assert.deepEqual([metric(last, "orders"), metric(last, "waiting")], ["1", "order-99 warn"]);
});

test("a thing the Loop or Tools holds rests under the part's name, never over it", () => {
  // A part named at its top keeps its first 40px for its name: 8 of padding, the mark and the name, and a gap. A
  // thing is a pill about 24 high, so its center stands at least 12 under that band.
  for (const id of ["durable", "approvals"]) {
    const markup = flowMarkup(id);
    for (const part of ["loop", "tools"]) {
      const [left, top, width, height] = markup.match(new RegExp(`class="flow-part is-top[^"]*" data-part="${part}"\\s*`
        + "style=\"left:(\\d+)px;top:(\\d+)px;width:(\\d+)px;height:(\\d+)px\"")).slice(1).map(Number);
      for (const state of frames(id)) for (const [key, thing] of Object.entries(state.things)) {
        const [x, y] = thing.at;
        const inside = x > left && x < left + width && y > top && y < top + height;
        if (thing.show && inside) assert.ok(y - 12 >= top + 40, `${id} ${state.stage}: ${key} at ${y} covers ${part}'s name`);
      }
    }
  }
});

test("the Board accepts a write only from the revision its report is at, and a refused one changes nothing", () => {
  const shows = (state) => (key) => state.things[key].show;
  // The plain file takes both writes. The second holds no travel line, so the figure strikes that line out.
  const lost = atEnd("coordination", "The last write wins");
  assert.ok(["lost", "line2", "mealsWrites"].every(shows(lost)) && !["line1", "refusal"].some(shows(lost)));
  assert.deepEqual([lost.things.lost.is, lost.things.mealsWrites.is], ["is-stopped", "is-landed"]);
  // On the Board a write names a revision. It lands where the report is at that revision, and is refused where not.
  const writes = { travelFrom0: 0, mealsFrom0: 0, mealsFrom1: 1 }, came = {};
  for (const state of frames("coordination")) for (const [key, from] of Object.entries(writes)) {
    const { show, is } = state.things[key];
    if (!show || !is) continue;
    assert.equal(is, shows(state)(`rev${from}`) ? "is-landed" : "is-stopped", `${key}: ${state.caption}`);
    came[key] = is;
  }
  assert.deepEqual(came, { travelFrom0: "is-landed", mealsFrom0: "is-stopped", mealsFrom1: "is-landed" });
  // The refused write leaves the report as it was, at revision 1 with the travel line alone, until the meals clerk has
  // read it again. Then both lines stand in it, at revision 2.
  for (const name of ["Number the versions", "Read, add, write again"]) {
    const states = frames("coordination").filter((state) => state.stage === name);
    const held = name === "Number the versions" ? states.slice(-3) : states.slice(0, -1);
    for (const state of held)
      assert.ok(["rev1", "line1"].every(shows(state)) && !["rev0", "rev2", "line2"].some(shows(state)), state.caption);
  }
  const last = frames("coordination").at(-1);
  assert.ok(["rev2", "line1", "line2", "mealsRead2"].every(shows(last)) && !["rev1", "empty"].some(shows(last)));
});

test("a score shows that a trial failed and not why, until its record is read", () => {
  const graded = atEnd("trajectory", "Grade");
  assert.deepEqual(["score", "trial", "why"].map((key) => metric(graded, key)), ["1 of 6", "failed bad", "—"]);
  // The reason comes from the row of the record that holds the failed call's result, and the repair is the folder's.
  const read = frames("trajectory").filter((state) => state.stage === "Read the record");
  const [named, repaired] = [read.find((state) => metric(state, "why") !== "—"), read.at(-1)];
  assert.deepEqual([metric(named, "why"), named.things.e.is], ["read-only folder bad", "is-stopped"]);
  assert.deepEqual(["score", "trial", "why"].map((key) => metric(repaired, key)), ["2 of 6 ok", "passed ok", "—"]);
  assert.deepEqual(repaired.things.c.at, graded.things.c.at, "the same call as before the repair");
});

test("a lesson with resources shows its flow figure in place of a diagram; subagents compare requests to scale", () => {
  // The lessons without resources show their figure where a film would stand.
  for (const id of HOLDERS.filter((id) => lesson(id).resources)) {
    const markup = lessonResourcesMarkup(lesson(id));
    assert.ok(markup.includes(`data-flow="${id}"`) && !markup.includes("data-lesson-diagram"), id);
  }
  // What reaches Context is the Programmatic Tools lesson's figure, not a disclosure under it.
  const program = lessonResourcesMarkup(lesson("program"));
  assert.ok(program.includes('data-lesson-diagram="program"') && !program.includes("resource-replay"));
  // The figure says what a table beside it would: one call at a time against one program, and the page sets no table
  // between it and the code, nor after it: the chapter, under Go deeper, sets the program beside Code Mode, which the
  // figure does not draw.
  assert.ok(!lesson("program").resources.some((block) => block.kind === "comparison"));
  assert.equal(program.split("resource-table").length - 1, 0);
  assert.equal(leadIn("program", "end").split("<table").length - 1, 0);
  // Subagents: one agent's next request beside the parent's and its two readers', on one scale and with no window,
  // after the figure that plays them, so the reader knows which reader the parent waits for. It is the last resource
  // before the code. Anthropic's research system, set beside this runtime, waits under Go deeper, and send_agent in
  // the lesson on messages: this page has one way back, the answer.
  const subagents = lessonResourcesMarkup(lesson("subagents"));
  assert.ok(!subagents.includes("data-lesson-diagram"));
  assert.ok(subagents.indexOf('data-flow="subagents"') < subagents.indexOf('class="resource-context"'));
  assert.equal(lesson("subagents").resources.at(-1).kind, "context");
  const context = subagents.slice(subagents.indexOf('class="resource-context"'));
  assert.equal(leadIn("subagents", "after") + leadIn("subagents", "end"), "");
  assert.ok(leadIn("subagents", "deeper").includes("<table") && !leadIn("subagents", "before").includes("<table"));
  assert.ok(!["before", "deeper"].some((place) => leadIn("subagents", place).includes("send_agent")));
  assert.ok(!lesson("subagents").concepts.some(({ text }) => text.includes("send_agent")));
  assert.equal(context.split('class="sf-bar-row"').length - 1, 4);
  assert.ok(!context.includes("is-over") && context.split("sf-bar is-open").length - 1 === 4);
  const { groups } = lesson("subagents").resources.find((block) => block.kind === "context");
  const sizes = groups.map(({ rows }) => rows.map(([, segments]) => segments.reduce((sum, [, units]) => sum + units, 0)));
  assert.deepEqual(sizes, [[4800], [1730, 1660, 4060]]);
  for (const { rows } of groups) for (const [, segments, note] of rows)
    assert.equal(note, `${segments.reduce((sum, [, units]) => sum + units, 0).toLocaleString("en-US")} tokens`);
});

test("tool search counts the definitions the model has read as its figure plays, with no bars before it", async () => {
  // The figure starts in the first screen: no bars of what the definitions cost stand before it, since its one count
  // says as it plays what was sent: none, the one of the hundred a request offers, then the three found.
  const { leadIn } = await import("../book/learn/lead-ins.mjs");
  assert.ok(!leadIn("discovery", "before").includes("sf-bar"));
  const offered = [...new Set(frames("discovery").map((state) => metric(state, "offered")))];
  assert.deepEqual(offered, ["0 of 100", "1 of 100", "4 of 100"]);
  assert.equal(flowMarkup("discovery").split("data-metric=").length, 2);
});

test("a metric's box holds every value it takes, so a step that changes it moves nothing", () => {
  const figure = flowMarkup("approvals");
  const box = figure.slice(figure.indexOf('data-metric="waiting"'), figure.indexOf('class="flow-stage"'));
  assert.deepEqual([...box.matchAll(/<i aria-hidden="true">([^<]+)<\/i>/g)].map((m) => m[1]),
    ["—", "order-41", "order-99"]);
});

// Where a part's name stands and how large a pill is, at the book's sizes: a name is 15px Lab Sans at 600, under
// 7.6px a letter, after its mark's 24px tile and a 6px gap; a pill is one line of 13px Lab Mono, 7.5px a letter, with
// 10px of padding and a 1px border a side, a call's tool icon and gap before it, and 26px tall.
const NAME = { letter: 7.6, mark: 30, line: 18, tile: 24 };
const PILL = { letter: 7.5, edges: 22, icon: 19, height: 26 };
const strip = (markup) => markup.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, "").replace(/&[a-z#0-9]+;/g, "x").trim();
function flowParts(id) {
  const markup = flowMarkup(id).replace(/\s+/g, " ");
  return [...markup.matchAll(/<div class="flow-part([^"]*)" data-part="([^"]*)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px">(.*?)(?=<span class="flow-held"|<\/div>)/g)]
    .map(([, cls, part, x, y, w, h, body]) => ({ cls, part, box: [x, y, w, h].map(Number), marked: body.includes("part-mark"),
      name: partName(body), labelAt: Number(body.match(/^\s*<span style="top:(\d+)px">/)?.[1]) }));
}
// A part's name: its marked name, a pane's heading, the label a lesson's part sets, or the words it starts with.
const partName = (body) => strip(body.match(/<span class="flow-name">([\s\S]*?)<\/span>/)?.[1]
  ?? body.match(/<h3>([\s\S]*?)<\/h3>/)?.[1] ?? body.match(/^\s*<span style="top:\d+px">([\s\S]*?)<\/span>/)?.[1]
  ?? body.split("<")[0]);
// The box a part's name takes: where the lesson's part says, in its corner, at its top, at its left, or at its middle.
function nameBox({ cls, box: [x, y, w, h], marked, name, labelAt }) {
  const width = name.length * NAME.letter + (marked ? NAME.mark : 0), height = marked ? NAME.tile : NAME.line;
  if (/is-focus/.test(cls)) return [x + (w - width) / 2, y + labelAt - height / 2, width, height];
  if (/is-frame|is-record|is-pane/.test(cls)) return [x + 9, y + 7, width, height];
  if (/is-top/.test(cls)) return [x + (w - width) / 2, y + 6, width, height];
  if (/is-side/.test(cls)) return [x + 17, y + (h - height) / 2, width, height];
  return [x + (w - width) / 2, y + (h - height) / 2, width, height];
}
// A pill is a thing of one line, and the box it takes standing at `at`; any other thing has no size here.
function pillBox(body, [x, y]) {
  if (!/^<span class="flow-pill/.test(body.trim())) return null;
  // A secret and its mask take turns in one place, so the pill is as wide as the longer of the two.
  // So do a server's name for a tool and the name MCP Client gives it, and call_tool and the call Tools unwraps it into.
  const secret = body.match(/<span class="flow-secret">([^<]*)<\/span><span class="flow-masked">([^<]*)<\/span>/)
    ?? body.match(/<span class="flow-raw">([^<]*)<\/span><span\s+class="flow-named">([^<]*)<\/span>/)
    ?? body.match(/<span class="flow-called">([^<]*)<\/span><span\s+class="flow-unwrapped">([^<]*)<\/span>/);
  // A pill of lines (`flow-pill-lines`), as Sandbox Strength's longest command, is as wide as its longest line, and
  // 18 taller for each line after the first.
  const lines = body.match(/<span class="flow-pill-lines">((?:<span>[^<]*<\/span>)+)<\/span>/)?.[1]
    .match(/<span>[^<]*<\/span>/g).map(strip);
  const words = lines ? lines.reduce((longest, line) => (line.length > longest.length ? line : longest), "")
    : secret ? strip(body.replace(secret[0], secret[1].length >= secret[2].length ? secret[1] : secret[2]))
      : strip(body);
  const width = words.length * PILL.letter + PILL.edges + (body.includes("is-call") ? PILL.icon : 0);
  const height = PILL.height + 18 * ((lines?.length ?? 1) - 1);
  // A pill is placed by its center.
  return [x - width / 2, y - height / 2, width, height];
}
const meets = ([ax, ay, aw, ah], [bx, by, bw, bh]) => ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah;
// A pill's width is told to a few pixels, so one that stands within 3 of its part's edge counts as inside it.
const within = ([ax, ay, aw, ah], [bx, by, bw, bh]) => ax >= bx - 3 && ay >= by - 1 && ax + aw <= bx + bw + 3 && ay + ah <= by + bh + 1;

test("in the figures of who holds state a pill at rest always stands inside a part, never on a line or an outline", () => {
  // A request to review, a decision, a read of the journal, a write and its reply, and a clerk's write of the report:
  // each travels from the part that sends it into the part that takes it, and rests only there.
  const wrong = [];
  for (const id of ["durable", "approvals", "coordination"]) {
    const parts = flowParts(id);
    const bodies = Object.fromEntries([...flowMarkup(id).matchAll(/data-thing="([^"]+)">([\s\S]*?)<\/div>/g)].map((m) => [m[1], m[2]]));
    frames(id).forEach((state, n) => {
      for (const [key, thing] of Object.entries(state.things)) {
        const box = thing.show && pillBox(bodies[key] ?? "", thing.at);
        if (!box) continue;
        const [x, y] = thing.at;
        const holder = parts.filter(({ box: [px, py, pw, ph], part }) => x > px && x < px + pw && y > py && y < py + ph
          && !state.hide.includes(part)).sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3])[0];
        if (!holder) wrong.push(`${id} frame ${n + 1}: ${key} rests in no part`);
        else if (!within(box, holder.box)) wrong.push(`${id} frame ${n + 1}: ${key} crosses ${holder.part}'s outline`);
      }
    });
  }
  assert.deepEqual(wrong, []);
  // What travels between two parts goes along the line it lights: the question along "ask", the decision along
  // "decide", and a clerk's write along its own line to the report.
  const lanes = (id) => Object.fromEntries(flowMarkup(id).replace(/\s+/g, " ")
    .matchAll(/data-edge="([^"]+)"[^>]*d="M(\d+) (\d+)[HV](\d+)"/g).map(([, edge, x, y, end]) => [edge, [x, y, end].map(Number)]));
  // In Durable approvals the question leaves the journal for the app, where it rests, and the decision goes back.
  const run = frames("approvals"), ask = lanes("approvals"), app = box(flowMarkup("approvals"), "app");
  const [, storeTop] = box(flowMarkup("approvals"), "store");
  const asked = run.find((state) => state.active.includes("ask")), decided = run.find((state) => state.active.includes("decide"));
  const [ax, ay] = asked.things.asked.at;
  assert.ok(ax > app[0] && ax < app[0] + app[2] && ay > app[1] && ay < app[1] + app[3]);
  assert.deepEqual([ask.ask[1], ask.ask[2], ask.decide[1], ask.decide[2]], [storeTop, app[1] + app[3], app[1] + app[3], storeTop]);
  assert.ok(decided.things.approved41.show && !decided.things.asked.show);
  // In Shared State a clerk's write goes along its line into what holds the report, the file or the Board, and what
  // the clerk reads, or is told, comes back along another into the clerk.
  const shared = frames("coordination");
  const parts = Object.fromEntries(flowParts("coordination").map((p) => [p.part, p.box]));
  for (const [key, lane, part] of [["travelRead0", "travel-read", "travel"], ["mealsRead0", "meals-read", "meals"],
    ["travelWrites", "travel-write", "file"], ["mealsWrites", "meals-write", "file"],
    ["travelRead1", "travel-read", "travel"], ["mealsRead1", "meals-read", "meals"],
    ["travelFrom0", "travel-write", "board"], ["mealsFrom0", "meals-write", "board"],
    ["refusal", "meals-refused", "meals"], ["mealsRead2", "meals-read", "meals"],
    ["mealsFrom1", "meals-write", "board"]]) {
    const state = shared.find(({ things }) => things[key].show), [px, py, pw, ph] = parts[part];
    const [x, y] = state.things[key].at;
    assert.ok(state.active.includes(lane) && !state.hide.includes(part), `${key}: ${state.caption}`);
    assert.ok(x > px && x < px + pw && y > py && y < py + ph, `${key} rests in ${part}`);
  }
});

test("a pill resting in a part stands inside it and never on the part's name", () => {
  const ids = course.lessons.map((item) => item.id).filter(hasFlow);
  assert.ok(ids.length >= 20, ids.join());
  const wrong = [];
  for (const id of ids) {
    const parts = flowParts(id).filter((part) => !/is-divider|is-bare|is-store|is-filesystem/.test(part.cls) && part.name);
    const bodies = Object.fromEntries([...flowMarkup(id).matchAll(/data-thing="([^"]+)">([\s\S]*?)<\/div>/g)].map((m) => [m[1], m[2]]));
    flowStages(id).forEach((stage, s) => {
      for (let frame = 0; frame < stage.frames; frame++) {
        const state = flowState(id, s, frame);
        for (const [key, thing] of Object.entries(state.things)) {
          const box = thing.show && pillBox(bodies[key] ?? "", thing.at);
          if (!box) continue;
          // The part it rests in is the smallest that holds its middle; one on a line rests in none.
          const [x, y] = thing.at;
          const holder = parts.filter(({ box: [px, py, pw, ph], part }) => x > px && x < px + pw && y > py && y < py + ph
            && !state.hide.includes(part)).sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3])[0];
          if (!holder) continue;
          const where = `${id} · ${stage.name} ${frame + 1} · ${key} in ${holder.part}`;
          if (meets(box, nameBox(holder))) wrong.push(`${where} covers its name`);
          if (!within(box, holder.box)) wrong.push(`${where} leaves it`);
        }
      }
    });
  }
  assert.deepEqual(wrong, []);
});

test("a line's name between two parts stays in the gap between them, held at 11px on a stage shrunk to its card", () => {
  // At 1100 pixels a flow figure's card has 763 pixels for its stage; a line's name is scaled back up to 11px on the
  // screen (LEAST_NAME), so on a shrunk stage it takes more of the stage. A lower-case name in the book's sans is
  // about 0.42em a letter: "instructions" measured 55px at 11px.
  // A name that stands for a point between two parts' outlines keeps clear of each by CLEAR on the screen.
  const ROOM = 763, LETTER = 0.42 * 11, CLEAR = 4;
  const wrong = [];
  let points = 0;
  for (const id of course.lessons.map((item) => item.id).filter(hasFlow)) {
    const figure = flowMarkup(id);
    const zoom = Math.min(1, ROOM / Number(figure.match(/<svg class="flow-lines" width="(\d+)"/)[1]));
    for (const [, edge, x, y, body] of figure.matchAll(
      /<text class="flow-edge-label[^"]*" data-edge-label="([^"]+)"[^>]*\s+x="([\d.]+)" y="([\d.]+)" text-anchor="middle">([\s\S]*?)<\/text>/g)) {
      // A name set on several lines is as wide as its longest.
      const lines = body.split(/<tspan[^>]*>/).map((line) => line.replace(/<[^>]+>/g, "").replace(/&[a-z#0-9]+;/g, "x"));
      const name = lines.reduce((long, line) => line.length > long.length ? line : long, "");
      let gap = null, clear = 0;
      // A line that runs straight across between two parts has the gap between them.
      const run = figure.match(new RegExp(`data-edge="${edge}"\\s+d="M(\\d+) (\\d+)H(\\d+)"`));
      if (run && Math.abs(Number(run[2]) - Number(y)) <= 24) gap = [Number(run[1]), Number(run[3])].sort((a, b) => a - b);
      // A line that is a point, as the transport between two processes is, names the gap between the parts on its
      // left and right, at the height of the name's lines: the point stands over the name, a little above it.
      const point = figure.match(new RegExp(`d="M${x} (\\d+)"`));
      if (point && Number(y) - Number(point[1]) > 0 && Number(y) - Number(point[1]) <= 40) {
        const [top, bottom] = [Number(y) - 13, Number(y) + 18 * (lines.length - 1) + 4];
        const level = flowParts(id).filter(({ cls, box: [, py, , ph] }) => !/is-divider/.test(cls) && py < bottom && py + ph > top);
        const left = level.filter(({ box: [px, , pw] }) => px + pw <= Number(x)).map(({ box: [px, , pw] }) => px + pw);
        const right = level.filter(({ box: [px] }) => px >= Number(x)).map(({ box: [px] }) => px);
        if (left.length && right.length) [gap, clear] = [[Math.max(...left), Math.min(...right)], CLEAR, points++];
      }
      if (!gap) continue;
      const half = (name.length * LETTER + 2 * clear) / zoom / 2;
      const [from, to] = gap;
      if (Number(x) - half < from || Number(x) + half > to) wrong.push(`${id} · ${edge} "${name}" needs ${Math.round(half * 2)} of ${to - from}`);
    }
  }
  assert.deepEqual(wrong, []);
  // No figure names such a point now: MCP, whose transport was one, names it on the panel of its messages, and in its
  // first sentence, as the example's server talks over stdio.
  assert.equal(points, 0);
  assert.match(flowMarkup("mcp"), /data-part="detailWire"[\s\S]*?Messages over stdio/);
  assert.match(flowState("mcp", 0, 0).caption, /over stdio|by stdio/);
});
