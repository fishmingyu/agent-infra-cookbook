// The Steering lesson keeps the contract of agent/loop.py and agent/ext/long_running/inputs.py: a steering input joins the
// history after the tool batch in progress is recorded and before the next request; a follow-up waits for a final
// answer; each boundary takes at most one input. Its figure, its requests to scale and its film are checked here
// against the runtime's code and against example 38 run for real.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { events } from "../book/learn/films.mjs";
import { flowMarkup, flowStages, flowState, flowTimeline, STEERING_RUN } from "../book/learn/flow.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = course.lessons.find((item) => item.id === "steering");
const plan = flowTimeline("steering");
const states = Array.from({ length: plan.end + 1 }, (_, to) => {
  const stage = plan.offsets.findLastIndex((offset) => offset <= to);
  return flowState("steering", stage, to - plan.offsets[stage]);
});
// What each thing of the wide figure says: a row's role and its lines joined, or a cell's text.
const said = Object.fromEntries(flowMarkup("steering").split('data-thing="').slice(1).map((chunk) => {
  const key = chunk.slice(0, chunk.indexOf('"'));
  const html = chunk.slice(chunk.indexOf(">") + 1).split('<div class="flow-thing"')[0];
  const role = html.match(/class="player-chip[^"]*">([^<]+)</)?.[1];
  const spans = html.match(/class="flow-said-lines">((?:<span>[^<]*<\/span>)*)/)?.[1] ?? "";
  const lines = [...spans.matchAll(/<span>([^<]*)<\/span>/g)].map(([, line]) => line.replaceAll("&quot;", '"'));
  return [key, role ? [role, lines.join(" "), lines] : [html.replace(/<[^>]+>/g, "")]];
}));
// The state cell each journal row shows in a frame, by the row: the cells are named for their state and row.
const STATE = { queued: "queued", selected: "selected", done: "delivered" };
const journalIn = (state) => Object.fromEntries(Object.entries(state.things)
  .filter(([key, thing]) => thing.show && /^(queued|selected|done)\d$/.test(key))
  .map(([key]) => [STEERING_RUN.inputs[key.at(-1)][0], STATE[key.slice(0, -1)]]));
const first = (key) => states.findIndex((state) => state.things[key].show);

// The examples run offline with the standard library; python3 is skipped only where it is missing.
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 30000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

test("the runtime selects steering only before a request, and steering then one follow-up when idle", () => {
  const loop = read("agent/loop.py");
  const method = (name) => { const at = loop.indexOf(`    def ${name}(`); return loop.slice(at, loop.indexOf("\n    def ", at)); };
  const run = method("run");
  // Steering is selected at the top of a turn, before its request; a batch is recorded whole before the next turn.
  const turn = run.slice(run.indexOf("for turn in range(1, self.max_turns + 1):"));
  assert.ok(turn.indexOf("yield from self._begin_turn(run, input_ready)") < turn.indexOf("yield from self._send(run, request)"));
  assert.ok(method("_begin_turn").includes('self._inputs(run, "request")'));
  const execute = loop.slice(loop.indexOf("    def _execute("), loop.indexOf("    def _call("));
  assert.ok(execute.indexOf("self._commit(run, batch)") < execute.indexOf("return batch"));
  // Input waiting for an answer is selected only once a reply with no calls is committed.
  const answered = turn.slice(turn.indexOf("if not calls:"), turn.indexOf("for call in calls:"));
  assert.ok(answered.indexOf("self._commit(run, [response.message])") < answered.indexOf('self._inputs(run, "idle")'));
  assert.ok(answered.includes('self._inputs(run, "idle")') && !turn.slice(turn.indexOf("for call in calls:")).includes("_inputs("));
  const inputs = read("agent/ext/long_running/inputs.py");
  const select = inputs.slice(inputs.indexOf("    def _select("), inputs.indexOf("    def _claim("));
  assert.match(select, /AND \(\? = 'idle' OR mode = 'steering'\)/);
  assert.match(select, /ORDER BY CASE mode WHEN 'steering' THEN 0 ELSE 1 END, id LIMIT 1/);
  assert.match(inputs, /def enqueue\(self, request_id, text, \*, mode='follow_up'\)/);
});

test("the figure adds the steering to Context after both tool results, and the follow-up after the answer", () => {
  // Context's rows are request 3's messages and its answer; each request sends the rows so far, lit as it goes.
  const rows = STEERING_RUN.context.map((_, i) => `c${i}`);
  const requests = states.flatMap((state, frame) => (state.active.includes("request") ? [frame] : []));
  assert.equal(requests.length, 3);
  requests.forEach((frame, n) => {
    assert.deepEqual(rows.filter((key) => states[frame].things[key].show), rows.slice(0, STEERING_RUN.sent[n]));
    assert.deepEqual(rows.filter((key) => states[frame].active.includes(key)), rows.slice(0, STEERING_RUN.sent[n]));
    assert.deepEqual(states[frame].metrics.requests, [String(n + 1)]);
  });
  // The steering lands only after both tool results, marked as new, as the journal gives it to the Loop: never while
  // the batch runs, and before request 2.
  const [toolA, toolB, steer, answer, follow] = [2, 3, 4, 5, 6].map((n) => first(`c${n}`));
  assert.deepEqual([said.c2[0], said.c3[0], said.c4[0]], ["tool", "tool", "user"]);
  assert.ok(toolA === toolB && toolB < steer && steer < requests[1]);
  assert.equal(states[steer].things.c4.is, "is-new");
  assert.ok(states[steer].active.includes("input") && states[steer].things.selected1.show);
  // While the batch runs, both inputs are queued in the journal and Context holds nothing of them.
  const typed = first("queued1");
  assert.ok(typed > first("c1") && typed < toolA && first("queued2") < toolA);
  for (const state of states.slice(typed, steer)) assert.ok(!state.things.c4.show && state.things.queued1.show);
  // The follow-up waits for the final answer, and only request 3 sends it.
  assert.ok(answer > requests[1] && follow > answer && follow < requests[2]);
  for (const state of states.slice(first("queued2"), follow)) assert.ok(state.things.queued2.show);
  assert.equal(states.at(-1).metrics.queued[0], "0");
  // Stage names are the code card's steps.
  assert.deepEqual(flowStages("steering").map((stage) => stage.name), Object.keys(lesson.codeSteps));
});

// Example 38 as it runs, its messages and its journal: each request's messages, as the figure writes a message
// (a reply's calls as "Tool calls: " and their names), its reply, and the journal's states as it was sent; then the
// journal's rows once the run is over.
const SPY = `
import importlib, json
import examples._offline as offline
from agent.ext.long_running import inputs
journals, requests, ends = [], [], []
opened = inputs.InputJournal.__init__
def opening(self, *args, **kwargs):
    opened(self, *args, **kwargs)
    journals.append(self)
inputs.InputJournal.__init__ = opening
ran = inputs.InputJournal.run
def running(self, agent, **options):
    result = ran(self, agent, **options)
    ends.append([[e['request'], e['mode'], e['prompt'], e['state']] for e in self.entries()])
    return result
inputs.InputJournal.run = running
def said(message):
    calls = message.get('tool_calls') or []
    names = ', '.join(c['function']['name'] for c in calls)
    return [message['role'], f'Tool calls: {names}' if calls else message['content']]
chat = offline.interactive_chat
def spied(order):
    answer = chat(order)
    def reply(messages, **options):
        out = answer(messages, **options)
        requests.append({'messages': [said(m) for m in messages],
                         'reply': said(json.loads(out)['choices'][0]['message']),
                         'states': {e['request']: e['state'] for e in journals[-1].entries()}})
        return out
    return reply
example = importlib.import_module('examples.38_interactive_inputs')
example.interactive_chat = spied
example.main()
print(json.dumps({'requests': requests, 'entries': ends[0]}))
`;

test("the figure's messages and journal are example 38's, request by request",
  { skip: python(["--version"]) === null }, () => {
  const real = JSON.parse(python(["-c", SPY]).trim().split("\n").at(-1));
  const last = real.requests.at(-1);
  // Context is request 3's messages and its answer; request 1 sends the first of them, request 2 the first five.
  assert.deepEqual(STEERING_RUN.context, [...last.messages, last.reply]);
  assert.deepEqual(STEERING_RUN.sent, real.requests.map(({ messages }) => messages.length));
  real.requests.forEach(({ messages }, n) =>
    assert.deepEqual(messages, STEERING_RUN.context.slice(0, messages.length), `request ${n + 1}`));
  // The rows the figure draws are those messages, broken at spaces into lines of at most 52 characters.
  STEERING_RUN.context.forEach(([role, text], i) => {
    assert.deepEqual(said[`c${i}`].slice(0, 2), [role, text]);
    assert.ok(said[`c${i}`][2].every((line) => line.length <= 52));
  });
  // The journal's rows are the example's, with its states as each request was sent, and at the end.
  assert.deepEqual(STEERING_RUN.inputs, real.entries.map((entry) => entry.slice(0, 3)));
  const sends = states.flatMap((state, frame) => (state.active.includes("request") ? [frame] : []));
  sends.forEach((frame, n) => assert.deepEqual(journalIn(states[frame]), real.requests[n].states, `request ${n + 1}`));
  assert.deepEqual(journalIn(states.at(-1)),
    Object.fromEntries(real.entries.map(([request, , , state]) => [request, state])));
  for (const [key, [text]] of Object.entries(said)) if (/^(queued|selected|done)\d$/.test(key))
    assert.equal(text, STATE[key.slice(0, -1)], key);
});

test("each frame of the figure says what it shows in one plain sentence", () => {
  const captions = states.map((state) => state.caption);
  assert.deepEqual(captions, [
    // The first input is a follow-up, which the lead-in says waits for an answer, yet request 1 sends it: the frames
    // say a follow-up waits only for a run in progress, and that delivered means the journal found it saved, as each
    // input's state goes (R22-C1).
    "You type “Read both sources”: saved as root, a follow-up by default.",
    "A follow-up waits only while a run is in progress; none is: selected.",
    // The example stops and reopens its journal before request 1, which is when root is found and delivered; the
    // figure says so, since a run that goes on marks an input at the journal's next selection (R23-C1).
    "The example stops here and reopens its journal, as after a restart.",
    "The journal finds it saved, so it is delivered: request 1 sends it.",
    "The model calls `read_a` and `read_b`: one batch of two calls.",
    "Tools runs `read_a`, the first call of the batch.",
    "You steer while it runs: the app saves your message, queued.",
    "You queue a follow-up too, for after the answer.",
    "Tools runs `read_b` next: nothing joins in the middle of a batch.",
    "Both results come back, and the batch is added whole.",
    "Only now does the journal give the Loop your steering.",
    "Request 2 sends it last, after both tool results.",
    "The model answers briefly, as you asked: Brief answer: A + B.",
    "After that answer, the journal finds your steering saved: delivered.",
    "With no steering waiting, it gives the Loop the follow-up.",
    "Request 3 sends it, after the answer it asks about.",
    "The model answers the follow-up: Summary: A + B.",
    "Nothing is queued, so the run ends; each input went once.",
  ]);
  for (const caption of captions) {
    assert.ok(caption.length <= 72, caption);
    assert.match(caption, /^[A-Z][^*]*\.$/);
  }
  // The figure replaces the schedule the lesson had, and keeps its note on the third input under it.
  const block = lesson.resources.find((item) => item.kind === "flow");
  assert.match(block.note, /^A third input, an \*\*interrupt\*\*, cancels the run instead\./);
  assert.ok(!lesson.resources.some((item) => item.kind === "diagram"));
});

test("the requests to scale end with the input each one delivers", () => {
  const context = lesson.resources.find((block) => block.kind === "context");
  const rows = context.groups[0].rows;
  // Each block is one message, and each request sends as many as the figure's Context holds when it is sent.
  const size = (segments) => segments.reduce((sum, [, units]) => sum + units, 0);
  assert.ok(rows.every(([, segments]) => segments.every(([, units]) => units === 1)));
  assert.deepEqual(rows.map(([, segments]) => size(segments)), STEERING_RUN.sent);
  for (const [, segments, note] of rows)
    assert.equal(note, `${size(segments)} message${size(segments) === 1 ? "" : "s"}`);
  assert.deepEqual(rows.map(([, segments]) => segments.map(([, , tone]) => tone)),
    STEERING_RUN.sent.map((count) => STEERING_RUN.context.slice(0, count).map(([role]) => role)));
  // The journal is named before the figure that draws it, with the three states an input passes through, in a
  // sentence of their own: after a colon they read as what "one at a time" means (R19-C1).
  assert.match([context.text].flat().join(" "),
    new RegExp(String.raw`\*\*input journal\*\*, which hands them to the Loop one at a time\. `
      + String.raw`Each is queued, then selected for a request, then delivered once the journal finds it saved in the `
      + String.raw`Session\.`));
  const [first, second, third] = rows.map(([, segments]) => segments.map(([, , tone]) => tone));
  // Each request is the one before with what happened since: the history only grows.
  assert.deepEqual(second.slice(0, first.length), first);
  assert.deepEqual(third.slice(0, second.length), second);
  // The steering comes after both tool results; the follow-up after the answer that request 2 gave.
  assert.deepEqual(second.slice(first.length), ["assistant", "tool", "tool", "user"]);
  assert.deepEqual(third.slice(second.length), ["assistant", "user"]);
});

test("the film records the batch before the steering joins, and the follow-up waits for the answer", () => {
  for (const mode of ["steering", "follow_up"]) {
    const run = events("steering", { mode }).events;
    const at = (prefix) => run.findIndex((event) => event.label.startsWith(prefix));
    const commit = at("commit batch");
    assert.ok(at('read_b()') < commit, mode);
    // Before the commit the batch is hatched, and no input joins it.
    for (const event of run.slice(at("tool_calls"), commit)) {
      assert.ok(event.bars.history.some((part) => part.pending), `${mode}: ${event.label}`);
      assert.ok(!event.bars.history.some((part) => part.label === "steer"), `${mode}: ${event.label}`);
    }
    assert.ok(run[commit].bars.history.every((part) => !part.pending));
    const request = (n) => run.findIndex((event) => event.label.startsWith(`request #${n} `));
    const steer = at('inputs("request") → steer'), follow = at('inputs("idle") → follow');
    if (mode === "steering") assert.ok(commit < steer && steer < request(2), "steering joins between the batch and request 2");
    else assert.equal(steer, -1, "a follow-up is never taken before a request");
    // The follow-up is taken after a final answer, and only then does its request go.
    assert.ok(run[follow - 1].actor === "model" && !run[follow - 1].label.startsWith("tool_calls"), mode);
    assert.ok(follow < request(mode === "steering" ? 3 : 4), mode);
    // Between two requests, at most one input joins the history.
    const starts = run.flatMap((event, index) => event.label.startsWith("request #") ? [index] : []);
    for (const [i, start] of starts.entries()) {
      const joined = run.slice(start + 1, starts[i + 1]).filter((event) => event.label.includes("recorded"));
      assert.ok(joined.length <= 1, `${mode}: after request ${i + 1}`);
    }
  }
});

test("the film plays example 38: its request order and the inputs it records", { skip: python(["--version"]) === null }, () => {
  const printed = python(["-m", "examples.38_interactive_inputs"]);
  const line = (name) => printed.match(new RegExp(`^${name}: (.*)$`, "m"))[1];
  const run = events("steering").events;
  const requests = run.filter((event) => event.label.startsWith("request #")).map((event) => event.label.split(" · ")[1]);
  assert.deepEqual(requests, line("request order").split(" -> "));
  assert.equal(line("input receipts"), "root, steer, follow");
  const inputs = run.at(-1).bars.history.filter((part) => part.actor === "you").map((part) => part.label);
  assert.deepEqual(inputs, line("input receipts").split(", "));
  assert.equal(line("idle activation"), "None");
  assert.ok(run.at(-1).label.endsWith("→ None"));
});

// Example 38 with the second input's mode as the film's setting: the history the runtime records, entry by entry.
const COUNTERFACTUAL = `
import json, sys
from pathlib import Path
from tempfile import TemporaryDirectory
from agent import Agent, ScriptedClient, Tool
from agent.ext.long_running.inputs import InputJournal
from examples._offline import interactive_chat
with TemporaryDirectory() as directory:
    queue = InputJournal(Path(directory) / 'inputs.sqlite', scope='lesson')
    queue.enqueue('root', 'Read both sources')
    requests = []
    def read_a():
        queue.enqueue('steer', 'Keep the answer brief', mode=sys.argv[1])
        queue.enqueue('follow', 'Summarize the answer')
        return 'A'
    agent = Agent(model='offline', compact_at=None, client=ScriptedClient(interactive_chat(requests)), tools=[
        Tool('read_a', 'Read source A', {}, read_a), Tool('read_b', 'Read source B', {}, lambda: 'B')])
    queue.run(agent)
    print(json.dumps({'requests': requests, 'history': [m['request_id'] if m['role'] == 'input' else m['role']
                                                         for m in queue.history()]}))
`;

test("with either mode the film records the history the runtime records", { skip: python(["--version"]) === null }, () => {
  const role = { you: null, model: "assistant", tool: "tool" };
  for (const mode of ["steering", "follow_up"]) {
    const real = JSON.parse(python(["-c", COUNTERFACTUAL, mode]));
    const run = events("steering", { mode }).events;
    const history = run.at(-1).bars.history.filter((part) => part.actor !== "loop")
      .map((part) => role[part.actor] ?? part.label);
    assert.deepEqual(history, real.history, mode);
    const requests = run.filter((event) => event.label.startsWith("request #")).map((event) => event.label.split(" · ")[1]);
    assert.deepEqual(requests, real.requests, mode);
  }
});
