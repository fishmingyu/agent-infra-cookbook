// The Steering lesson keeps the contract of agent/loop.py and agent/ext/long_running/inputs.py: a steering input joins the
// history after the tool batch in progress is recorded and before the next request; a follow-up waits for a final
// answer; each boundary takes at most one input. Its figure, its requests to scale and its film are checked here
// against the runtime's code, against the runtime run on the words of the figure, and against example 38 run for real.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { events } from "../book/learn/films.mjs";
import { flowMarkup, flowStages, flowState, flowTimeline, STEERING_RUN } from "../book/learn/flow.mjs";
import { leadIn } from "../book/learn/lead-ins.mjs";
import { captionFits } from "./captions.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = course.lessons.find((item) => item.id === "steering");
const plan = flowTimeline("steering");
const states = Array.from({ length: plan.end + 1 }, (_, to) => {
  const stage = plan.offsets.findLastIndex((offset) => offset <= to);
  return flowState("steering", stage, to - plan.offsets[stage]);
});
// What each row of the wide figure says: its role, or what kind of input it is, then its lines joined, and its lines.
const said = Object.fromEntries(flowMarkup("steering").split('data-thing="').slice(1).map((chunk) => {
  const key = chunk.slice(0, chunk.indexOf('"'));
  const html = chunk.slice(chunk.indexOf(">") + 1).split('<div class="flow-thing"')[0];
  const head = html.match(/class="(?:player-chip|flow-source)[^"]*">([^<]+)</)?.[1];
  const spans = html.match(/class="flow-said-lines">((?:<span>[^<]*<\/span>)*)/)?.[1] ?? "";
  const lines = [...spans.matchAll(/<span>([^<]*)<\/span>/g)].map(([, line]) => line.replaceAll("&quot;", '"'));
  return [key, [head, lines.join(" "), lines]];
}));
// The kinds of the inputs that wait in the App in a frame, in the order they were typed.
const waitingIn = (state) => STEERING_RUN.inputs.filter((_, i) => state.things[`i${i}`].show).map(([kind]) => kind);
const first = (key) => states.findIndex((state) => state.things[key].show);
// The frames in which a request goes out, in order.
const sends = states.flatMap((state, frame) => (state.active.includes("request") ? [frame] : []));

// The examples run offline with the standard library; python3 is skipped only where it is missing.
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 60000 });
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
  assert.equal(sends.length, 3);
  sends.forEach((frame, n) => {
    assert.deepEqual(rows.filter((key) => states[frame].things[key].show), rows.slice(0, STEERING_RUN.sent[n]));
    assert.deepEqual(rows.filter((key) => states[frame].active.includes(key)), rows.slice(0, STEERING_RUN.sent[n]));
    assert.deepEqual(states[frame].metrics.requests, [String(n + 1)]);
  });
  // You type both while read_a runs and read_b has yet to start, and they wait in the App: Context holds nothing of them.
  const [steered, followed] = [first("i0"), first("i1")];
  const [reply, toolA, toolB, steer, answer, follow] = [1, 2, 3, 4, 5, 6].map((n) => first(`c${n}`));
  assert.ok(steered > first("aRuns") && followed === steered + 1 && followed < toolA);
  for (const frame of [steered, followed]) assert.ok(states[frame].things.aRuns.show && states[frame].things.bNext.show);
  for (const state of states.slice(steered, steer)) assert.ok(!state.things.c4.show && state.things.i0.show);
  const next = states[followed + 1];
  assert.ok(next.things.bRuns.show && next.active.includes("call") && !next.active.includes("app"), "read_b runs next");
  // The batch is added whole, the reply with its two results in one step, once both calls are done.
  assert.ok(reply === toolA && toolA === toolB && states[reply].things.aDone.show && states[reply].things.bDone.show);
  // The steering lands only after both tool results, marked as new, as the Loop takes it from the App: never while
  // the batch runs, and before request 2.
  assert.deepEqual([said.c2[0], said.c3[0], said.c4[0]], ["tool", "tool", "user"]);
  assert.ok(toolB < steer && steer < sends[1]);
  // The follow-up waits for the final answer, and only request 3 sends it.
  assert.ok(answer > sends[1] && follow > answer && follow < sends[2]);
  for (const state of states.slice(followed, follow)) assert.ok(state.things.i1.show);
  for (const [frame, row, input] of [[steer, "c4", "i0"], [follow, "c6", "i1"]]) {
    assert.equal(states[frame].things[row].is, "is-new");
    assert.ok(["app", "input", "loop", "add", "context"].every((id) => states[frame].active.includes(id)), row);
    assert.ok(!states[frame].things[input].show, "it leaves the App as it lands");
    assert.deepEqual(states[frame].last, [row], "played, it stands in Context once its arrow has landed");
  }
  // The trouble is the message that has to wait, and the way out is seen to work in the answer that follows it.
  assert.deepEqual(states.flatMap((state, i) => state.tag ? [[i, state.tag]] : []), [[steered, "problem"], [answer, "fix"]]);
  // The readout counts the rows, and the panel says so in words when none is left.
  for (const state of states) {
    assert.equal(state.metrics.waiting[0], String(waitingIn(state).length));
    assert.equal(state.things.noInput.show, waitingIn(state).length === 0);
  }
  // The code card marks the one call of the App at the two stages that take an input.
  assert.deepEqual(flowStages("steering").map((stage) => stage.name),
    ["First request", "While it works", "Next request", "Follow-up"]);
  assert.deepEqual(Object.keys(lesson.codeSteps), ["Next request", "Follow-up"]);
});

// The run of the figure, made by the runtime on the words it is given: `ask`, the first input; `typed`, what is typed
// while read_a runs, each as its id, its mode and its text; `results`, what the two tools return; `answers`, what the
// model says to each prompt once it has the results. Each request comes back with its messages, as the figure writes a
// message (a reply's calls as "Tool calls: " and their names), its reply, and the ids of the inputs that waited as it
// went out; then comes the history the runtime recorded, an input by its id and every other entry by its role.
const RUNTIME = `
import json, sys
from pathlib import Path
from tempfile import TemporaryDirectory
from agent import Agent, ScriptedClient, Tool
from agent.ext.long_running.inputs import InputJournal
words, requests = json.loads(sys.argv[1]), []
def said(message):
    names = ', '.join(c['function']['name'] for c in message.get('tool_calls') or [])
    return [message['role'], f'Tool calls: {names}' if names else message['content']]
with TemporaryDirectory() as directory:
    queue = InputJournal(Path(directory) / 'inputs.sqlite', scope='lesson')
    queue.enqueue('ask', words['ask'])
    def read_a():
        for name, mode, text in words['typed']:
            queue.enqueue(name, text, mode=mode)
        return words['results'][0]
    def respond(messages, **options):
        if any(m['role'] == 'tool' for m in messages):
            asked = next(m['content'] for m in reversed(messages) if m['role'] == 'user')
            reply = {'role': 'assistant', 'content': words['answers'][asked]}
        else:
            reply = {'role': 'assistant', 'content': None, 'tool_calls': [
                {'id': name, 'type': 'function', 'function': {'name': name, 'arguments': '{}'}}
                for name in ('read_a', 'read_b')]}
        requests.append({'messages': [said(m) for m in messages], 'reply': said(reply),
                         'waiting': [e['request'] for e in queue.entries() if e['state'] == 'queued']})
        return json.dumps({'model': 'offline', 'choices': [
            {'message': reply, 'finish_reason': 'tool_calls' if reply.get('tool_calls') else 'stop'}]})
    queue.run(Agent(model='offline', compact_at=None, client=ScriptedClient(respond), tools=[
        Tool('read_a', 'Read source A', {}, read_a),
        Tool('read_b', 'Read source B', {}, lambda: words['results'][1])]))
    print(json.dumps({'requests': requests, 'history': [m['request_id'] if m['role'] == 'input' else m['role']
                                                         for m in queue.history()]}))
`;
const runtime = (words) => JSON.parse(python(["-c", RUNTIME, JSON.stringify(words)]));
// The figure's own words, as the runtime takes them: the ids are the example's.
const [[, ASK], , [, TRAVEL], [, MEALS], [, STEER], [, TOTAL], [, FOLLOW], [, MORE]] = STEERING_RUN.context;
const IDS = ["steer", "follow"];
const typedWords = STEERING_RUN.inputs.map(([kind, text], i) => [IDS[i], kind.replace("-", "_"), text]);
const figureWords = { ask: ASK, typed: typedWords, results: [TRAVEL, MEALS], answers: { [STEER]: TOTAL, [FOLLOW]: MORE } };

// Example 38 as it runs: the same of each of its requests, and its journal's rows once the run is over.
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
    ends.append([[e['request'], e['mode'], e['prompt']] for e in self.entries()])
    return result
inputs.InputJournal.run = running
def said(message):
    names = ', '.join(c['function']['name'] for c in message.get('tool_calls') or [])
    return [message['role'], f'Tool calls: {names}' if names else message['content']]
chat = offline.interactive_chat
def spied(order):
    answer = chat(order)
    def reply(messages, **options):
        out = answer(messages, **options)
        requests.append({'messages': [said(m) for m in messages],
                         'reply': said(json.loads(out)['choices'][0]['message']),
                         'waiting': [e['request'] for e in journals[-1].entries() if e['state'] == 'queued']})
        return out
    return reply
example = importlib.import_module('examples.38_interactive_inputs')
example.interactive_chat = spied
example.main()
print(json.dumps({'requests': requests, 'entries': ends[0]}))
`;

test("the figure's messages and the inputs that wait are the runtime's, request by request",
  { skip: python(["--version"]) === null }, () => {
  const { requests } = runtime(figureWords);
  const last = requests.at(-1);
  // Context is request 3's messages and its answer; request 1 sends the first of them, request 2 the first five.
  assert.deepEqual(STEERING_RUN.context, [...last.messages, last.reply]);
  assert.deepEqual(STEERING_RUN.sent, requests.map(({ messages }) => messages.length));
  requests.forEach(({ messages }, n) =>
    assert.deepEqual(messages, STEERING_RUN.context.slice(0, messages.length), `request ${n + 1}`));
  // The rows the figure draws are those messages, broken at spaces into lines of at most 52 characters.
  STEERING_RUN.context.forEach(([role, text], i) => {
    assert.deepEqual(said[`c${i}`].slice(0, 2), [role, text]);
    assert.ok(said[`c${i}`][2].every((line) => line.length <= 52));
  });
  // What you typed stands in the App for as long as the journal has it queued.
  STEERING_RUN.inputs.forEach((input, i) => assert.deepEqual(said[`i${i}`].slice(0, 2), input));
  sends.forEach((frame, n) => assert.deepEqual(waitingIn(states[frame]),
    requests[n].waiting.map((id) => STEERING_RUN.inputs[IDS.indexOf(id)][0]), `request ${n + 1}`));
  assert.deepEqual(waitingIn(states.at(-1)), []);
  // The answers say what the results add up to, and which is more.
  const amount = (text) => Number(text.match(/([\d.]+) EUR/)[1]);
  assert.equal(amount(TOTAL), amount(TRAVEL) + amount(MEALS));
  assert.ok(amount(TRAVEL) > amount(MEALS) && MORE.startsWith("Travel") && amount(MORE) === amount(TRAVEL));
});

// Example 38 reads sources that say only A and B, so the figure has words of its own; the run is the same one. What the
// example prints before request 1 (`first delivery`, `requests before reopen`) and after the last answer (`idle
// activation`) is its stop and its reopening, which the chapter explains.
test("the figure's run is example 38's: the same messages in the same order, and the same inputs waiting",
  { skip: python(["--version"]) === null }, () => {
  const [real, figure] = [JSON.parse(python(["-c", SPY]).trim().split("\n").at(-1)), runtime(figureWords)];
  const shape = ({ requests }) => requests.map(({ messages, reply, waiting }) =>
    ({ sent: messages.map(([role]) => role), reply: reply[0], waiting }));
  assert.deepEqual(shape(figure), shape(real));
  // Both are asked the same and call the same tools, and both inputs come in the modes the figure writes.
  assert.deepEqual(real.requests.at(-1).messages.slice(0, 2), STEERING_RUN.context.slice(0, 2));
  const [asked, ...typed] = real.entries;
  assert.equal(asked[2], ASK);
  assert.deepEqual(typed.map(([id, mode]) => [id, mode]), typedWords.map(([id, mode]) => [id, mode]));
});

test("each frame of the figure says what it shows in one plain sentence", () => {
  const captions = states.map((state) => state.caption);
  assert.deepEqual(captions, [
    "Request 1 carries what you asked: Read both sources.",
    "The model calls `read_a` and `read_b` in one reply: a batch. Tools runs them in turn, `read_a` first.",
    "You type a steering message: “Only the total, please”. The model cannot see it yet, so it waits in the App.",
    "You also type a follow-up: “Which cost more?” It must wait for the model’s answer.",
    "No message may come between a call and its result, and `read_b` has none yet. So `read_b` runs first.",
    "Both results are back, so the Loop adds the whole batch to Context: the reply and its two results.",
    "No call waits for a result now, so the Loop takes your steering message and adds it to Context.",
    "Request 2 carries it, right after the two tool results.",
    "The model does as you asked and gives only the total: 473.50 EUR.",
    "The answer is there, so the Loop takes the follow-up and adds it to Context.",
    "Request 3 carries it, right after that answer.",
    "The model answers the follow-up: Travel, with 435.00 EUR.",
  ]);
  for (const caption of captions) {
    assert.ok(captionFits(caption), caption);
    assert.match(caption, /^[A-Z][^*]*\.$/);
  }
  // The figure replaces the schedule the lesson had, and keeps its note on the third way to step in under it.
  const block = lesson.resources.find((item) => item.kind === "flow");
  assert.match(block.note, /^A third way to step in, an \*\*interrupt\*\*, sends no message: it cancels the run\./);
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
  // The section opens on the trouble, then says that you choose the kind of message, and where each of the two lands.
  assert.match(context.text[0], new RegExp("^The report assistant is still reading two expense sources, travel and meals, "
    + "when you decide that the total is enough\\."));
  assert.match(context.text[1], new RegExp("say which kind of message it is\\. A \\*\\*steering\\*\\* message joins the next "
    + "request, here request 2\\. A \\*\\*follow-up\\*\\* waits for the answer and joins request 3\\.$"));
  // Every block says which message it is, by one name wherever it stands.
  const names = ["task", "calls", "travel", "meals", "steer", "answer", "follow-up"];
  for (const [, segments] of rows) assert.deepEqual(segments.map(([label]) => label), names.slice(0, segments.length));
  assert.deepEqual(rows.map(([name]) => name), ["Request 1", "Request 2 · steering", "Request 3 · follow-up"]);
  const [first, second, third] = rows.map(([, segments]) => segments.map(([, , tone]) => tone));
  // Each request is the one before with what happened since: the history only grows.
  assert.deepEqual(second.slice(0, first.length), first);
  assert.deepEqual(third.slice(0, second.length), second);
  // The steering comes after both tool results; the follow-up after the answer that request 2 gave.
  assert.deepEqual(second.slice(first.length), ["assistant", "tool", "tool", "user"]);
  assert.deepEqual(third.slice(second.length), ["assistant", "user"]);
});

// The reader met the example's stop and its reopened journal before any steering, in a lesson whose idea is where a
// message typed during a run lands. What survives a restart is Durable Execution's idea, and how the journal keeps an
// input is the chapter's.
test("the page says where each input lands, and leaves what survives a restart to the chapter", () => {
  const text = (value) => typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(text)
    : value && typeof value === "object" ? Object.values(value).flatMap(text) : [];
  const film = ["steering", "follow_up"].flatMap((mode) => events("steering", { mode }).phases
    .flatMap(({ title, takeaway, events: steps }) => [title, takeaway, ...steps.flatMap(({ label, note }) => [label, note])]));
  const page = [lesson.summary, lesson.takeaway, lesson.codeAbout, ...text(lesson.resources), ...text(lesson.concepts),
    ...states.map((state) => state.caption), flowMarkup("steering").replace(/<[^>]+>/g, " "), ...film].join("\n");
  assert.doesNotMatch(page, /journal|\broot\b|\bqueue|selected|delivered|restart|reopen/i);
  assert.deepEqual(lesson.code, ["agent/loop.py::Loop._inputs"]);
  assert.deepEqual(lesson.concepts.map(({ title }) => title), ["One at a time"]);
  assert.match(lesson.exampleAbout, /^Offline: the example first stops the run once and reopens it, which its chapter explains\./);
  const chapter = read(lesson.doc);
  assert.match(chapter, /admission, selection and delivery/i);
  // The table compares the three in this runtime; the same three in other agents stand under Go deeper, with the
  // pages that say so, which the chapter links too.
  const table = lesson.resources.find((block) => block.kind === "comparison");
  assert.deepEqual(table.rows.map(([name]) => name), ["Reaches the model", "The batch in progress"]);
  const others = leadIn("steering", "deeper");
  for (const name of ["Claude Code", "Codex", "Pi"]) assert.ok(others.includes(`>${name}</th>`) && chapter.includes(name), name);
  for (const { href } of lesson.reading) assert.ok(chapter.includes(href), href);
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
  // The film has the figure's words, so the two are compared by the input whose words each request ends with.
  const named = new Map([...read("examples/38_interactive_inputs.py").matchAll(/enqueue\('(\w+)', '([^']+)'/g)]
    .map(([, id, text]) => [text, id]));
  const typedIn = new Map(run.flatMap((event) => [...event.label.matchAll(/^enqueue\("(\w+)", "([^"]+)"/g)])
    .map(([, id, text]) => [text, id]));
  const requests = run.filter((event) => event.label.startsWith("request #")).map((event) => event.label.split(" · ")[1]);
  assert.equal(requests[0], ASK);
  assert.deepEqual(requests.map((text) => typedIn.get(text) ?? "root"),
    line("request order").split(" -> ").map((text) => named.get(text)));
  // The first input is what the run was asked; the two typed while it works keep the example's ids.
  const [asked, ...typed] = line("input receipts").split(", ");
  assert.deepEqual([asked, ...typed], ["root", ...IDS]);
  const inputs = run.at(-1).bars.history.filter((part) => part.actor === "you").map((part) => part.label);
  assert.deepEqual(inputs, ["ask", ...typed]);
  assert.ok(run.at(-1).label.endsWith("nothing waits · run ends"));
});

// The film's own words, and the second input's mode as its setting: the history the runtime records on them, entry by
// entry. Sent as a follow-up too, "Only the total, please" comes after an answer that gives every amount.
test("with either mode the film records the history the runtime records", { skip: python(["--version"]) === null }, () => {
  const role = { you: null, model: "assistant", tool: "tool" };
  for (const mode of ["steering", "follow_up"]) {
    const run = events("steering", { mode }).events;
    const answers = run.filter((event) => event.actor === "model" && event.seen).map((event) => event.label);
    if (mode === "follow_up") assert.match(answers[0], /435\.00.+38\.50.+473\.50/);
    const real = runtime({ ...figureWords, typed: typedWords.map(([id, given, text]) => [id, id === "steer" ? mode : given, text]),
      answers: { [ASK]: answers[0], ...figureWords.answers } });
    const history = run.at(-1).bars.history.filter((part) => part.actor !== "loop")
      .map((part) => role[part.actor] ?? part.label);
    assert.deepEqual(history, real.history, mode);
    const requests = run.filter((event) => event.label.startsWith("request #")).map((event) => event.label.split(" · ")[1]);
    assert.deepEqual(requests, real.requests.map(({ messages }) => messages.findLast(([who]) => who === "user")[1]), mode);
    // The film's answers are the figure's, and each tool returns what it returns there.
    assert.deepEqual(answers, real.requests.slice(1).map(({ reply }) => reply[1]), mode);
    for (const [name, result] of [["read_a", TRAVEL], ["read_b", MEALS]])
      assert.ok(run.some((event) => event.label === `${name}() → "${result}"`), `${mode}: ${name}`);
  }
});
