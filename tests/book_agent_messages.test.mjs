// Messages Between Agents' figure plays the three runs of examples/84_message_an_agent.py: no message, one in time and
// the same one too late. Each row is what a clerk's Session of that run holds, a message waits in the mailbox until the
// other clerk's next request, and the Run trace plays the same runs in the order the example gives their steps.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { events } from "../book/learn/films.mjs";
import { MESSAGE_RUN, flowMarkup, flowMotionPlan, flowStages, flowState, flowTimeline } from "../book/learn/flow.mjs";
import { flowRows } from "../book/learn/flow-motion.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
import { plain } from "../book/learn/text.mjs";
import { rowsFocus, stageZoom } from "../book/learn/timeline.mjs";
import { captionFits } from "./captions.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const lesson = JSON.parse(read("book/learn/curriculum.json")).lessons.find((item) => item.id === "agent-messages");
const LAYOUTS = ["wide", "phone"];
const framesOf = (layout) => flowStages("agent-messages").flatMap((stage, s) => [...Array(stage.frames).keys()]
  .map((frame) => ({ stage: stage.name, ...flowState("agent-messages", s, frame, { layout }) })));
const frames = framesOf("wide");

// The example's three runs as it plays them: what it prints, and every clerk's Session once its team closes.
const SCRIPT = `import contextlib, io, json, runpy
from agent.ext.agents.team import Team
kept, close, printed = [], Team.close, io.StringIO()
def spy(self, *args, **options):
    close(self, *args, **options)
    kept.append({name: member.session.get_items() for name, member in self._members.items()})
Team.close = spy
with contextlib.redirect_stdout(printed):
    ns = runpy.run_module("examples.84_message_an_agent", run_name="__main__")
print(json.dumps({"sessions": kept, "printed": printed.getvalue(), "steps": list(ns["RUNS"].values()),
                  "receipts": ns["RECEIPTS"], "lists": {"travel": ns["TRAVEL"], "meals": ns["MEALS"]},
                  "found": ns["FOUND"]}))`;
let ran = null;
try {
  ran = JSON.parse(execFileSync(process.env.PYTHON ?? "python3", ["-c", SCRIPT],
    { cwd: root, encoding: "utf8", timeout: 60000 }));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const skip = { skip: ran ? false : "python3 is not installed" };
const PRINTED = ran?.printed.split(/^\d\. .+\n/m).slice(1);
// The figure's stages by the run they play, and the Run trace's setting for it.
const RUNS = [{ stages: ["No message"], message: "none" },
  { stages: ["Message sent", "Message read"], message: "time" }, { stages: ["Too late"], message: "late" }];

const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decode = (text) => text.replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity);
// Each message row the figure draws: its role, its lines, and its words with the lines it wraps to joined.
const rowsOf = (layout) => Object.fromEntries([...flowMarkup("agent-messages", { layout })
  .matchAll(/data-thing="(\w+)"(?: data-of="\w+")?><div class="flow-line is-said[^"]*"[^>]*>([\s\S]*?)<\/div>/g)]
  .map(([, key, row]) => {
    const [, role] = row.match(/<span class="player-chip[^"]*">([^<]*)</);
    const lines = [...row.split('class="flow-said-lines">')[1].matchAll(/<span>([^<]*)<\/span>/g)]
      .map(([, line]) => decode(line));
    return [key, { role, lines, words: lines.map((line) => line.trim()).join(" ") }];
  }));
// A message as the figure writes it: a call by its tool and its arguments' values, the rest by its text.
const written = ({ role, content, tool_calls: calls }) => [role, calls ? calls.map(({ function: call }) =>
  `Tool call: ${call.name}(${Object.values(JSON.parse(call.arguments)).flat().join(", ")})`).join(" ") : content];
// The rows of a clerk's Session that a state shows, from the top.
const shownRows = (state, rows, who) => Object.keys(rows)
  .filter((key) => key.startsWith(who[0]) && state.things[key].show)
  .sort((a, b) => state.things[a].at[1] - state.things[b].at[1]);

test("each run of the figure ends on the Sessions the example's two clerks end on, row by row", skip, () => {
  assert.deepEqual(flowStages("agent-messages").map(({ name }) => name), RUNS.flatMap(({ stages }) => stages));
  for (const layout of LAYOUTS) {
    const all = framesOf(layout), rows = rowsOf(layout);
    for (const [n, { stages }] of RUNS.entries()) {
      const end = all.findLast((state) => state.stage === stages.at(-1));
      for (const who of ["travel", "meals"])
        assert.deepEqual(shownRows(end, rows, who).map((key) => [rows[key].role, rows[key].words]),
          ran.sessions[n][who].map(written), `${layout} run ${n + 1} ${who}`);
      // At any earlier frame a Session holds the first of those messages and no other, in the same order. It stores a
      // call with its result, so a call that has none yet stands dashed under them, the one row that does, and the
      // receipts such a call asks for are the ones marked as being read.
      for (const state of all.filter(({ stage }) => stages.includes(stage))) for (const who of ["travel", "meals"]) {
        const keys = shownRows(state, rows, who), what = `${layout} ${state.caption}`;
        assert.deepEqual(keys, shownRows(end, rows, who).slice(0, keys.length), what);
        const waiting = keys.filter((key) => state.things[key].is === "is-pending");
        assert.deepEqual(waiting, rows[keys.at(-1)].words.startsWith("Tool call") ? [keys.at(-1)] : [], what);
        const reading = MESSAGE_RUN.lists[who].filter((n) => state.things[`${who[0]}${n}`].is === "is-trying");
        assert.deepEqual(reading, waiting.filter((key) => rows[key].words.includes("read_receipts("))
          .flatMap((key) => rows[key].words.match(/\d+/g).map(Number)), what);
      }
    }
  }
});

test("receipt 42 is read as often as the example counts, and a message in time spares the second read", skip, () => {
  const ends = RUNS.map(({ stages }) => frames.findLast((state) => state.stage === stages.at(-1)));
  assert.deepEqual(ends.map(({ metrics }) => metrics.reads), [["twice", "bad"], ["once", "ok"], ["twice", "bad"]]);
  for (const [n, { metrics, caption }] of ends.entries()) {
    assert.match(PRINTED[n], new RegExp(`receipt 42 was read ${metrics.reads[0]}\\n$`));
    assert.ok(caption.includes(`eceipt 42 was read ${metrics.reads[0]}`), caption);
  }
  // At each run's end every receipt is read, with a check, but the one a message told, which has its envelope.
  for (const [n, { things }] of ends.entries()) for (const [who, list] of Object.entries(MESSAGE_RUN.lists)) {
    const marks = list.map((number) => things[`${who[0]}${number}`].is);
    assert.deepEqual(marks, list.map((number) => n === 1 && who === "meals" && number === 42 ? "is-landed is-heard"
      : "is-landed"), `run ${n + 1} ${who}`);
  }
  // The lists, the message and what each receipt says are the example's own.
  assert.deepEqual(Object.fromEntries(Object.entries(MESSAGE_RUN.lists).map(([who, list]) => [who, list.map(String)])),
    ran.lists);
  assert.equal(MESSAGE_RUN.text, ran.found);
  assert.deepEqual(Object.assign({}, ...Object.values(MESSAGE_RUN.read).map(JSON.parse)), ran.receipts);
});

test("the message waits in the mailbox while the meals clerk reads, and joins its Session before a request", () => {
  const at = (start) => frames.findIndex(({ caption }) => caption.startsWith(start));
  const [calls, waits, returns, joins, answers] = ["The travel clerk finds", "The meals clerk is still reading",
    "The meals clerk’s read returns", "First, its Loop adds", "The model now sees"].map(at);
  assert.deepEqual([waits, returns, joins, answers].map((frame) => frame - calls), [1, 3, 4, 5]);
  // The sender does not wait for the other clerk: it reads the rest of its list while the message waits.
  assert.match(frames[waits + 1].caption, /^The travel clerk does not wait for an answer: it reads 41 and 43\.$/);
  assert.deepEqual([waits, waits + 1].map((frame) => frames[frame].things.tr2.show), [false, true]);
  const shows = (frame, key) => frames[frame].things[key].show;
  // `send_message` returns once the message is in the mailbox: until then its call has no result.
  assert.deepEqual([calls, waits, returns, joins].map((frame) => shows(frame, "message")), [false, true, true, false]);
  assert.deepEqual([calls, waits].map((frame) => [frames[frame].things.ts.is, shows(frame, "tk")]),
    [["is-pending", false], ["is-new", true]]);
  for (const layout of LAYOUTS) {
    const { things, lanes } = flowMotionPlan("agent-messages", calls, waits, "play", { layout });
    assert.deepEqual(["ts", "tk"].map((key) => things[key].moment), [lanes.message.land, lanes.message.land], layout);
  }
  for (const frame of [calls - 1, calls, waits, waits + 1]) {
    assert.deepEqual(["mc1", "mr1", "mn"].map((key) => shows(frame, key)), [true, false, false]);
    assert.equal(frames[frame].things.mc1.is, "is-pending");
  }
  // What a dashed call means is said where the first one stands.
  assert.match(frames[frames.findIndex(({ things }) => things.mc1.is === "is-pending")].caption,
    /its dashed call has no result yet\.$/);
  assert.deepEqual(["mr1", "mn"].map((key) => [returns, joins].map((frame) => shows(frame, key))),
    [[true, true], [false, true]]);
  assert.ok(!shows(joins, "ma") && shows(answers, "ma"));
  // The mailbox comes with the call that sends, so no empty part stands unexplained before it; and it stands when the
  // message sets off, since a part that comes into view shows only as something lands in it.
  assert.deepEqual(frames.map(({ hide }) => hide.includes("mailbox")), frames.map((_, frame) => frame < calls));
  assert.ok(!frames[calls].active.includes("message") && frames[waits].active.includes("message"));
  // The third run sends the same message while the meals clerk is already reading the receipt, so it joins the
  // Session beside that read's result.
  const late = frames.filter(({ stage }) => stage === "Too late");
  assert.deepEqual(late.map(({ things }) => [things.m42.is, things.mr2.show, things.message.show, things.mn.show,
    things.ma.show]), [["is-trying", false, false, false, false], ["is-trying", false, true, false, false],
    ["is-landed", true, false, true, false], ["is-landed", true, false, true, true]]);
  // The trouble is marked where receipt 42 has been read a second time, and its repair where the model answers without
  // that read.
  assert.deepEqual(frames.map(({ tag }, frame) => tag && [frame, tag]).filter(Boolean),
    [[4, "problem"], [5, "problem"], [answers, "fix"], [answers + 1, "fix"], [frames.length - 2, "problem"],
      [frames.length - 1, "problem"]]);
  for (const { tag, metrics } of frames) assert.equal(tag === "problem", metrics.reads[0] === "twice");
});

test("the page opens on the two lists the figure plays, and its code card marks the lines of both halves", skip, () => {
  const [lists] = leadSections("agent-messages");
  // Each list's receipts in the example's order, each named for what is on it; the one on both is marked in both.
  const shown = [...lists.figure.matchAll(/<div class="sf-side"><h4>([^<]*)<\/h4>([\s\S]*?)<\/div><\/div><\/div>/g)];
  assert.equal(shown.length, 2);
  for (const [[, title, body], who] of shown.map((each, n) => [each, ["travel", "meals"][n]])) {
    assert.equal(title, `The ${who} clerk’s list`);
    const rows = [...`${body}</div>`
      .matchAll(/class="sf-row([^"]*)"><span class="sf-name">(\d+)<\/span><span>([^<]*)<\/span>/g)];
    assert.deepEqual(rows.map(([, , number]) => number), ran.lists[who]);
    for (const [, mark, number, name] of rows) {
      assert.equal(mark.trim(), number === "42" ? "is-listed" : "", number);
      assert.deepEqual(number === "42" ? ["room", "dinner"] : [name.toLowerCase()], Object.keys(ran.receipts[number]));
    }
  }
  // What each clerk takes of the shared receipt, and what makes a clerk, said before the figure uses the word.
  assert.match(lists.figure, /the room[\s\S]*the dinner/);
  assert.match(lists.text, /^A \*\*clerk\*\* is an agent that/);
  // The first run needs no line of the runtime; sending is one of the card's steps and reading the other two.
  const names = flowStages("agent-messages").map(({ name }) => name);
  assert.deepEqual(Object.keys(lesson.codeSteps), names.slice(1));
  assert.deepEqual(names.slice(1).map((name) => lesson.codeSteps[name].length), [1, 2, 2]);
  assert.deepEqual(lesson.codeSteps["Too late"], lesson.codeSteps["Message read"]);
  assert.match(lesson.exampleAbout, /Without a message it is read twice; .* in time, once; .* too late, twice\.$/);
});

test("the Run trace plays the example's three runs in their steps' order, and ends on their Sessions", skip, () => {
  const ROLE = { you: "user", model: "assistant", tool: "tool", runtime: "notice" };
  for (const [n, { message }] of RUNS.entries()) {
    const run = events("agent-messages", { message }).events;
    // A step of the example is a clerk asking for receipts, the tool reading them, and the travel clerk's message; a
    // read the tool has done and not yet returned is the two steps `gets` and `has`.
    const steps = [], begun = new Set();
    for (const { label, tag } of run) {
      const number = label.match(/read_receipts\((\d+)/)?.[1];
      if (label.startsWith("tool_calls") && number) steps.push(`${tag} asks for ${number}`);
      else if (label.startsWith("send_message")) steps.push(`${tag} tells meals`);
      else if (number && begun.has(`${tag} ${number}`)) steps.push(`${tag} has ${number}`);
      else if (number) {
        begun.add(`${tag} ${number}`);
        steps.push(`${tag} gets ${number}`);
      }
    }
    const named = ran.steps[n];
    assert.deepEqual(steps.filter((step) => named.includes(step)), named, message);
    assert.ok(named.length >= 5);
    // Each Session's bar ends with the roles of the messages it holds, and the mailbox ends empty.
    const end = run.at(-1);
    for (const who of ["travel", "meals"]) assert.deepEqual(end.bars[who].map(({ actor }) => ROLE[actor]),
      ran.sessions[n][who].map(({ role }) => role), `${message} ${who}`);
    assert.deepEqual(end.bars.mailbox, []);
    // What it prints at the end, and each answer, is the example's line.
    assert.ok(PRINTED[n].trimEnd().endsWith(end.label) && end.seen, end.label);
    for (const who of ["travel", "meals"]) {
      const said = `content · "${ran.sessions[n][who].at(-1).content}"`;
      assert.ok(run.some(({ label }) => label === said), `${message} ${who}`);
    }
    // The request a message goes along with holds everything the Session held before the answer.
    for (const { label } of run.filter((event) => event.label.startsWith("request #"))) {
      const [requests, entries] = label.match(/\d+/g).map(Number);
      assert.equal(entries, ran.sessions[n].meals.length - 1, label);
      assert.equal(requests, ran.sessions[n].meals.filter(({ role }) => role === "assistant").length, label);
    }
    // What the tool found, as the example prints it.
    const reads = run.map(({ label }) => label.match(/^read_receipts\(([^)]*)\) → (.+)$/)).filter(Boolean);
    assert.equal(reads.length, message === "time" ? 3 : 4);
    for (const [, numbers, found] of reads) {
      const [, line] = PRINTED[n].match(new RegExp(`read_receipts ${numbers}: (.+)`));
      assert.deepEqual(found.match(/\d+\.\d\d/g), line.match(/\d+\.\d\d/g), numbers);
    }
  }
});

test("the lesson's part of its chapter quotes what the example prints, and the learning path links there", skip, () => {
  const part = read(lesson.doc).split("\n## One message between two agents\n")[1].split("\n## ")[0];
  assert.ok(part.includes(`\`\`\`bash\n${lesson.example}\n\`\`\``));
  assert.ok(part.includes(`\`\`\`text\n${ran.printed}\`\`\``));
  assert.match(read("docs/learning-path.md"),
    /\| \d\d\. Messages Between Agents \| Core \| \[[^\]]+\]\([^)]+#one-message-between-two-agents\) \|/);
});

test("on a phone the clerks stand side by side, the mailbox under its clerk, and the Sessions share a place", () => {
  const layout = "phone", html = flowMarkup("agent-messages", { layout });
  const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1)
    .map(Number);
  const zoom = stageZoom(299, width, true);
  assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${width}`);
  const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  const boxes = [...html.matchAll(PART)].map(([, id, ...box]) => ({ id, box: box.map(Number) }));
  const box = Object.fromEntries(boxes.map((each) => [each.id, each.box]));
  assert.equal(box.travel[1], box.meals[1]);
  assert.deepEqual([box.mailbox[0], box.mailbox[2]], [box.meals[0], box.meals[2]]);
  assert.ok(box.mailbox[1] > box.meals[1] + box.meals[3]);
  assert.deepEqual(box.travelSession, box.mealsSession);
  assert.ok(box.travelSession[1] > box.mailbox[1] + box.mailbox[3]);
  assert.equal(box.travelSession[1] + box.travelSession[3], height);
  const [desk, small] = [rowsOf("wide"), rowsOf(layout)];
  assert.equal(Object.keys(small).length, 15);
  for (const [key, { role, lines, words }] of Object.entries(small)) {
    assert.deepEqual([role, words], [desk[key].role, desk[key].words], key);
    for (const line of lines) assert.ok(line.length <= 33, `${key}: ${line}`);
  }
  // A row stands 34 and 18 a line, with its role over them; a pill 27.
  const heights = Object.fromEntries(Object.keys(frames[0].things).map((key) =>
    [key, small[key] ? 34 + 18 * small[key].lines.length : 27]));
  const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)].map(([, id, d]) => ({ id, d }));
  assert.deepEqual(lanes.map(({ id }) => id), ["message", "notice"]);
  const phone = framesOf(layout), sessions = ["travelSession", "mealsSession"];
  const held = phone.map(({ hide }) => sessions.filter((part) => !hide.includes(part)));
  assert.ok(held.every((parts) => parts.length === 1), "one Session at a time");
  assert.equal(phone.length, flowTimeline("agent-messages").end + 1);
  const seen = [];
  for (const [n, after] of phone.entries()) {
    const kept = ({ caption, hide, off, down, active, about, metrics, tag }) =>
      [caption, hide.filter((part) => !sessions.includes(part)), off, down, active, about, metrics, tag];
    assert.deepEqual(kept(after), kept(frames[n]), after.caption);
    for (const [key, { show, is, at: [x, y] }] of Object.entries(after.things)) {
      assert.deepEqual([show, is], [frames[n].things[key].show, frames[n].things[key].is], `${after.caption} ${key}`);
      if (show) assert.ok(x - (small[key] ? 156 : 0) >= 0 && x + (small[key] ? 156 : 0) <= width && y <= height, key);
    }
    if (!n) continue;
    // Wherever the reader stood, the page ends with what the step marks in the Session it shows, and with the parts it
    // names, as the meals clerk and the mailbox its message waits in, in the room that the held foot leaves at 360x780
    // and at 390x844, as the other phone layouts have it (book_team_phone.test.mjs).
    const before = phone[n - 1], span = flowRows(before, after, { boxes, lanes }, heights);
    const look = (state, key) => JSON.stringify([state.things[key].show, state.things[key].is]);
    const marked = Object.keys(small).filter((key) => after.things[key].show && after.things[key].is
      && look(before, key) !== look(after, key) && held[n][0].startsWith(key[0] === "t" ? "travel" : "meals"));
    const edges = (key) => [-1, 1].map((side) => after.things[key].at[1] + side * heights[key] / 2);
    const stands = [...marked.map((key) => [key, ...edges(key)]),
      ...after.about.map((id) => [id, box[id][1], box[id][1] + box[id][3]])];
    seen.push(stands.length);
    for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
      for (const top of [-800, -600, -400, -200, 0, 150, 300, 450]) {
        const screen = ([a, b]) => [top + a * scale, top + b * scale];
        const by = span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
          adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks),
          brings: span.brings && span.brings.map(screen),
          shown: span.shown && span.shown.map(screen) }, { above: 56, below });
        for (const [key, ...ends] of stands) {
          const [low, high] = screen(ends).map((edge) => edge - (by ?? 0));
          assert.ok(low >= 56 - 1 && high <= below + 1, `${after.caption} ${key} from ${top}: ${low}–${high}`);
        }
      }
    }
  }
  // Every step brings a row or names a part, the two that start again too, each with the call of the clerk still at it.
  assert.ok(seen.every(Boolean), `${seen}`);
  for (const { caption } of phone) assert.ok(captionFits(caption), caption);
});
