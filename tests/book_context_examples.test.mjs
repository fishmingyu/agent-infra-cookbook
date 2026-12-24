// The Context and Memory lessons show what their examples print. Each test here runs a lesson's example for real,
// reads its output back and compares it with the figure, the still sections or the film on the lesson's page, as
// tests/book_indexes.test.mjs does for Search Indexes. The examples run offline with the standard library.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { ANSWER, CACHE_READS, FLUSH_FACT, FLUSH_REMINDER, FLUSH_SUMMARY, JULY_PARTS, JULY_REQUESTS, JULY_SUMMARY, LIMIT,
  RETRIEVAL_CONTEXT, SCORES, flowMarkup, flowStages, flowState, handbookPassages } from "../book/learn/flow.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
import { DAYS, KEYS, searchAt } from "../book/learn/time-axis.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = (id) => course.lessons.find((item) => item.id === id);
// Every frame of a figure, in order, as the timeline plays them.
const frames = (id) => flowStages(id).flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState(id, s, frame) })));
// The text a thing of a figure shows, without its markup.
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const thing = (id, key) => {
  const figure = flowMarkup(id);
  const at = figure.indexOf(`data-thing="${key}"`);
  return figure.slice(figure.indexOf(">", at) + 1, figure.indexOf('<div class="flow-thing"', at + 1));
};

// An example's output, or null where python3 is missing.
function example(name) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", ["-m", `examples.${name}`],
      { cwd: root, encoding: "utf8", timeout: 60000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
const skip = (out) => out === null && "python3 is missing";
// What a spy prints after an example's own lines, the line that starts with "SPY ", read back; null where python3 is
// missing.
function spied(code) {
  try {
    const out = execFileSync(process.env.PYTHON ?? "python3", ["-c", code],
      { cwd: root, encoding: "utf8", timeout: 60000 });
    return JSON.parse(out.split("\n").find((line) => line.startsWith("SPY ")).slice(4));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

const week = example("19_retrieval");
test("Updates & expiry draws the week examples/19_retrieval.py replays, day by day", { skip: skip(week) }, () => {
  const days = week.split("\n").filter((line) => DAYS.includes(line.slice(0, 3)));
  assert.deepEqual(days.map((line) => line.slice(0, 3)), DAYS);
  for (const [day, line] of days.entries()) {
    for (const { key } of KEYS) {
      const printed = line.split(`${key}: `)[1].split(/ \(revision \d+\)| {2}|$/)[0];
      assert.equal(searchAt(key, day).text ?? "nothing", printed, `${DAYS[day]} ${key}`);
    }
  }
  // Each key is saved twice, and the newer save's end is what the example does on that day: it expires on Friday,
  // and the key is deleted on Saturday. Neither brings the older save back, through the store or the model's tool.
  const ends = Object.fromEntries(KEYS.map(({ key, saves }) => [key, saves.at(-1)]));
  assert.deepEqual(KEYS.map(({ saves }) => saves.length), [2, 2]);
  assert.match(days[ends.language.ends], /^Fri {2}language expires/);
  assert.equal(ends.language.how, "expired");
  assert.match(days[ends.deadline.ends], /^Sat {2}delete deadline/);
  assert.equal(ends.deadline.how, "deleted");
  assert.match(week, /the model searches 'Python examples': 0 found\nSat/);
  assert.match(week, /older saves found: 0\n$/);
  // The revision a search reads is the newest: the second save of each key, once it is made.
  assert.match(days[3], /Use Rust examples\. \(revision 2\).*Report due Monday\. \(revision 2\)/);
  // The code card shows the store that keeps every revision and the search that reads the newest of a key.
  assert.deepEqual(lesson("revisions").code, ["agent/ext/memory/retrieval.py::Knowledge._write",
    "agent/ext/memory/retrieval.py::Knowledge.search"]);
});

const facts = example("14_memory");
test("Saved facts lists the fact as examples/14_memory.py does: a user message under the runtime's heading",
  { skip: skip(facts) }, () => {
    const [saved, used] = facts.split("you: ").slice(1);
    const fact = saved.split("\n")[0].replace(/^Remember: /, "");
    // The user's words, the fact the model saves and the answer of the second conversation are the example's.
    assert.equal(text(thing("memory", "said")), `user Remember: ${fact}`);
    assert.equal(text(thing("memory", "call")), "assistant Tool call: remember");
    assert.equal(text(thing("memory", "fact")), `fact 1 ${fact}`);
    assert.equal(used.split("\n")[0], text(thing("memory", "asked")).replace(/^user /, ""));
    assert.equal(used.match(/answer: (.*)/)[1], text(thing("memory", "answer")).replace(/^assistant /, ""));
    assert.ok(used.includes(`listed: '[1] ${fact}'`));
    // The list is a user message after the system prompt, opening with memory.py's heading and the fact by its id.
    const heading = read("agent/ext/memory/memory.py").match(/^HEADING = "(.*)"$/m)[1];
    // The runtime writes it, not the person, and the row says so under its role.
    const tagged = text(thing("memory", "listed"));
    assert.ok(tagged.startsWith("user by the runtime "), tagged);
    const listed = tagged.replace(/^user by the runtime /, "user ");
    assert.ok(listed.startsWith(`user ${heading.split(" (")[0]} (…):`), listed);
    assert.ok(listed.endsWith(`[1] ${fact}`), listed);
    assert.match(read("agent/ext/memory/memory.py"), /return \{"role": "user", "content": f"\{HEADING\}\\n\{listed\}"\}/);
    const run = frames("memory");
    const shownAt = run.findIndex((state) => state.things.listed.show);
    const { system2, listed: row, asked } = run[shownAt + 1].things;
    assert.ok(system2.at[1] < row.at[1] && row.at[1] < asked.at[1]);
  });

const flush = example("73_memory_flush");
test("Saved facts saves before compaction as examples/73_memory_flush.py does: reminder, save, then summary",
  { skip: skip(flush) }, () => {
    // The fact the model saves, the reminder that asks for it and the summary are the example's and the runtime's.
    assert.ok(flush.includes(`saved: '${FLUSH_FACT}'`));
    assert.equal(text(thing("memory", "fact2")), `fact 2 ${FLUSH_FACT}`);
    const reminder = JSON.parse(read("agent/ext/memory/memory.py").match(/^FLUSH = \(("[^"]*")\s+("[^"]*")\)$/m)
      .slice(1).join("").replace('""', ""));
    assert.ok(FLUSH_REMINDER.every((part) => reminder.includes(part)), reminder);
    const prefix = read("agent/context/compaction.py").match(/^SUMMARY_PREFIX = \("([^"]*)"/m)[1];
    assert.ok(prefix.startsWith(FLUSH_SUMMARY[0]) && prefix.includes(FLUSH_SUMMARY[1]), prefix);
    assert.equal(read("examples/73_memory_flush.py").match(/^SUMMARY = "(.*)"$/m)[1], FLUSH_SUMMARY[2]);
    assert.ok(text(thing("memory", "part4")).endsWith(flush.match(/you: (July export, part 4, .*)/)[1]));
    assert.ok(text(thing("memory", "part5")).endsWith(flush.match(/you: (July export, part 5, .*)/)[1]));
    // In the example and the figure alike: the reminder, then the save, then the summary, then both facts listed.
    const from = flush.indexOf("part 4");
    const order = ["reminder:", "saved:", "compaction:", "listed: [1] "].map((word) => flush.indexOf(word, from));
    assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), order);
    const run = frames("memory").filter((state) => state.stage === "Before compaction");
    const at = (key) => run.findIndex((state) => state.things[key].show);
    assert.ok(at("part4") < at("reminder") && at("reminder") < at("fact2") && at("fact2") < at("summary"));
    assert.ok(at("summary") <= at("listed4") && text(thing("memory", "listed4")).endsWith(`[2] ${FLUSH_FACT}`));
    // The reminder is part of one request: the batch the model's call brings is kept, the reminder is not.
    const kept = at("call3");
    assert.ok(!run[kept].things.reminder.show && run[kept].things.result3.show && run[kept].active.includes("session"));
  });

const documents = example("49_documents");
// The messages of example 49's run, as its model reads them in the second request.
const searched = documents && spied(`
import json, runpy
from agent import Agent
ran = Agent.run
def run(self, *args, **kwargs):
    result = ran(self, *args, **kwargs)
    print("SPY " + json.dumps(result.messages))
    return result
Agent.run = run
runpy.run_module("examples.49_documents", run_name="__main__")
`);
test("Retrieval cuts, scores and answers as examples/49_documents.py does", { skip: skip(documents) }, () => {
  // The figure's handbook is the example's: the same passages, under the same names.
  const handbook = read("examples/49_documents.py").match(/HANDBOOK = """([\s\S]*?)"""/)[1];
  const pieces = handbook.split("\n\n").filter((piece) => !piece.startsWith("#"));
  assert.deepEqual(handbookPassages.map(({ text }) => text), pieces);
  assert.match(documents, new RegExp(`^handbook: ${handbookPassages.length} passages saved`));
  // The two passages the search returns, with their scores, and the answer that names the first.
  const found = [...documents.matchAll(/found: (\S+) · score ([\d.]+) · /g)].map(([, key, score]) => [key, score]);
  const ranked = handbookPassages.map(({ source }, index) => [source, SCORES[index].toFixed(2)])
    .sort((a, b) => b[1] - a[1]).slice(0, 2);
  assert.deepEqual(found, ranked);
  assert.equal(documents.match(/answer: (.*)/)[1], ANSWER);
  assert.ok(flowMarkup("retrieval").includes(ANSWER));
  // The model's one tool is the runtime's search, with the limit the example's model asks for: the figure returns
  // that many, which the code card's default of five would not explain (R10C-04).
  assert.match(documents, /tools \['search_knowledge'\]/);
  const limit = Number(read("examples/49_documents.py").match(/arguments = \{"query": last\["content"\], "limit": (\d+)\}/)[1]);
  assert.deepEqual([limit, found.length], [LIMIT, LIMIT]);
  assert.match(read("agent/ext/memory/retrieval.py"), /def search\(self, query: str, limit: int = 5\)/);
  // Context's rows are the run's messages, a call as "Tool call: name arguments" and the search's result as the JSON
  // the model reads; only a score's last digits may differ, as Python and the figure add up BM25 in their own order.
  const said = (message) => message.tool_calls
    ? `Tool call: ${message.tool_calls.map(({ function: called }) => `${called.name} ${called.arguments}`).join(", ")}`
    : message.content;
  assert.deepEqual(RETRIEVAL_CONTEXT.map(([, role]) => role), searched.map((message) => message.role));
  RETRIEVAL_CONTEXT.forEach(([key, role, text], index) => {
    if (role !== "tool") return assert.equal(text, said(searched[index]), key);
    const [drawn, sent] = [JSON.parse(text), JSON.parse(searched[index].content)];
    assert.deepEqual(drawn.map(({ score, ...rest }) => rest), sent.map(({ score, ...rest }) => rest));
    drawn.forEach(({ score }, at) => assert.ok(Math.abs(score - sent[at].score) < 1e-9, String(score)));
  });
  // The model is sent two messages, then four: the figure counts them as it sends them.
  assert.deepEqual([...documents.matchAll(/request: (\d) messages/g)].map(([, count]) => count), ["2", "4"]);
  const requests = frames("retrieval")
    .filter((state, at, run) => state.metrics.request[0] !== run[at - 1]?.metrics.request[0]);
  assert.deepEqual(requests.slice(1).map((state) => state.metrics.sent[0]), ["2", "4"]);
});

const observed = example("07_observe");
test("Context compaction names what examples/07_observe.py prints: every entry kept, the summary added and sent",
  { skip: skip(observed) }, () => {
    const before = Number(observed.match(/done: stored=(\d+)/)[1]);
    const after = Number(observed.match(/stored entries after compaction: (\d+)/)[1]);
    const sent = Number(observed.match(/model context messages after compaction: (\d+)/)[1]);
    assert.deepEqual([before, after, sent], [7, 8, 1]);
    const said = leadSections("compaction").find((section) => !section.title && section.text.includes("07_observe"));
    // Its window is too small to keep the run's one turn, unlike the figure's request, which keeps its newest turns;
    // the sentence says the summary replaces every turn, so the one message sent does not contradict the figure.
    assert.equal(said.text, `In examples/07_observe.py the window is so small that the summary replaces every turn. ` +
      `The session goes from **${before} entries** to **${after}**; the next request is **${sent} message**, the summary.`);
    assert.match(read("examples/07_observe.py"), /context_window=800\)/);
    // The figure plays example 55's conversation that compacts, and does what this run does: Session gains the
    // summary and keeps every message, and the request carries the summary instead of the turn it replaces.
    const end = frames("compaction").at(-1).things;
    assert.ok(end.emarker.show && ["eu1", "ec1", "et1", "ea1"].every((key) => end[key].show));
    assert.ok(end.summary.show && ["u1", "c1", "t1", "a1"].every((key) => !end[key].show));
  });

const branched = example("37_branches");
test("Branches draws the fork and the rewind examples/37_branches.py makes, and what each session sends next",
  { skip: skip(branched) }, () => {
    const printed = (who) => branched.match(new RegExp(`^${who} sends: (.*)$`, "m"))[1].split(" | ");
    // The still section after the figure lists, in three columns, what the example prints for each session.
    const after = leadSections("branches").find((section) => section.title === "What each session sends next");
    const columns = after.figure.split('<div class="sf-list">').slice(1)
      .map((list) => [...list.matchAll(/<\/span><span>([^<]+)<\/span>/g)].map(([, words]) => words));
    assert.deepEqual(columns, [printed("session 1"), printed("session 2"), printed("session 1 after the rewind")]);
    // The figure holds the same six messages, and the rewind leaves the formal draft stored.
    const figure = flowMarkup("branches");
    for (const words of new Set([...printed("session 1"), ...printed("session 2")])) assert.ok(figure.includes(words), words);
    assert.match(branched, /^formal draft still stored: True$/m);
    const end = frames("branches").at(-1).things;
    assert.ok(end.a2.show && end.first.at[0] === end.a1.at[0]);
    // A line to a message is drawn only once the message is there: the fork's reply line waits for its reply.
    for (const state of frames("branches")) {
      assert.equal(state.hide.includes("forkReply"), !state.things.a3.show, state.caption);
      if (state.things.u3.show) assert.ok(!state.hide.includes("fork"), state.caption);
    }
    // The Run tab says which of the example's lines are the lesson's: the first four, what the page draws and lists.
    const about = read("examples/37_branches.py").split('"""')[1].split("\n\n")[0].replace(/\s+/g, " ");
    assert.match(about, /The first four lines are the Branches lesson's: what each session sends next, and that the formal draft stays stored\./);
    assert.deepEqual(branched.split("\n").slice(0, 4).map((line) => line.split(":")[0]),
      ["session 1 sends", "session 2 sends", "session 1 after the rewind sends", "formal draft still stored"]);
    // The code card shows the fork and the rewind, each marked in its stage.
    assert.deepEqual(lesson("branches").code, ["agent/context/branches.py::BranchJournal.fork",
      "agent/context/branches.py::BranchSession.rewind"]);
    assert.deepEqual(Object.keys(lesson("branches").codeSteps), flowStages("branches").map((stage) => stage.name));
  });

const cache = example("55_prompt_cache");
// Every request example 55 sends, conversation by conversation, as its provider reads it: the tools' names and
// tokens, then each message with its tokens; and the third conversation's Session, as it stores it after the run.
const july = cache && spied(`
import json, importlib
from agent.messages import estimate_tokens
example = importlib.import_module("examples.55_prompt_cache")
conversations, sessions = [], []
provider = example.PrefixCache.__call__
def read(self, messages, model, tools=(), **params):
    conversations[-1].append({"tools": [tool["function"]["name"] for tool in tools],
                              "tokens": sum(estimate_tokens([tool]) for tool in tools),
                              "messages": [{**message, "tokens": estimate_tokens([message])} for message in messages]})
    return provider(self, messages, model, tools, **params)
example.PrefixCache.__call__ = read
class Kept(example.JSONSession):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        sessions.append(self)
example.JSONSession = Kept
asked = example.conversation
def conversation(title, **options):
    conversations.append([])
    asked(title, **options)
example.conversation = conversation
example.main()
print("SPY " + json.dumps({"requests": conversations, "stored": sessions[-1].get_items()}))
`);
// A row shows its part's lines, a line ending in an ellipsis standing for the rest of it; what it shows of a message
// is its content, or its calls as "Tool call: name arguments".
const said = (message) => message.tool_calls ? `Tool call${message.tool_calls.length > 1 ? "s" : ""}: ${
  message.tool_calls.map(({ function: called }) => `${called.name} ${called.arguments}`).join(", ")}` : message.content;
function shows(lines, text, key) {
  let at = 0;
  lines.forEach((line, index) => {
    const cut = line.endsWith("…"), piece = cut ? line.slice(0, -1).trimEnd() : line;
    const found = text.indexOf(piece, at);
    assert.ok(index ? found >= at : found === 0, `${key}: ${piece}`);
    at = found + piece.length;
    if (!cut && index === lines.length - 1) assert.equal(at, text.length, key);
  });
}
// The parts a figure's request draws are the ones the example's provider read, each with its head, tokens and text.
function sends(keys, request) {
  assert.deepEqual([keys[0], ...JULY_PARTS.tools.slice(1)], ["tools", [request.tools.join(", ")], request.tokens]);
  const messages = keys.slice(1);
  assert.deepEqual(messages.map((key) => JULY_PARTS[key][0]), request.messages.map((message) => message.role));
  messages.forEach((key, index) => {
    assert.equal(JULY_PARTS[key][2], request.messages[index].tokens, key);
    shows(JULY_PARTS[key][1], said(request.messages[index]), key);
  });
}

test("Context Compaction plays the conversation of examples/55_prompt_cache.py that compacts, request by request",
  { skip: skip(cache) }, () => {
    const [stable, , compacts] = july.requests;
    // Its first four requests are the stable conversation's; then the summary request, and the two after it.
    assert.deepEqual(compacts.slice(0, 4), stable.slice(0, 4));
    JULY_REQUESTS.stable.forEach((keys, index) => sends(keys, compacts[index]));
    sends(JULY_REQUESTS.summary, compacts[4]);
    JULY_REQUESTS.compacted.forEach((keys, index) => sends(keys, compacts[5 + index]));
    assert.equal(compacts.length, 7);
    assert.match(read("examples/55_prompt_cache.py"), /context_window=3000/);
    assert.match(read("examples/55_prompt_cache.py"), /"A conversation that compacts", compact_at=0\.7,/);
    // Session stores the summary after the eight messages of the first two questions, as a marker that keeps four,
    // and deletes none: the third question's messages come after it.
    const roles = july.stored.map((item) => item.role);
    assert.deepEqual(roles.slice(0, 9),
      ["user", "assistant", "tool", "assistant", "user", "assistant", "tool", "assistant", "compaction"]);
    const marker = july.stored[8];
    assert.deepEqual([marker.summary, marker.keep], [JULY_SUMMARY, 4]);
    assert.equal(roles.indexOf("compaction"), roles.lastIndexOf("compaction"));
    assert.equal(roles.length, 9 + 1 + compacts[6].messages.length - compacts[5].messages.length + 1);
    // The figure's Session holds those messages, each its role and tokens, and the marker.
    const figure = flowMarkup("compaction");
    for (const key of ["u1", "c1", "t1", "a1", "u2", "c2", "t2", "a2", "u3"])
      assert.match(figure, new RegExp(`data-thing="e${key}"><div class="flow-line is-stored">`
        + `<span class="player-chip [^"]+">${JULY_PARTS[key][0]}</span><span>${JULY_PARTS[key][2]} tokens</span>`));
    assert.ok(figure.includes(`<span class="player-chip actor-session">compaction</span>`
      + `<span>summary, keep ${marker.keep}</span>`));
    // The request that would have gone uncompacted: the stable conversation's fifth, which the figure names.
    assert.equal(stable[4].messages.reduce((sum, message) => sum + message.tokens, stable[4].tokens), 2161);
    assert.ok(frames("compaction").some((state) => state.caption.includes("without compaction it would be 2,161")));
  });

test("Prompt Caching draws the requests examples/55_prompt_cache.py reports, cached tokens of all it sends",
  { skip: skip(cache) }, () => {
    // The example's three conversations, each its requests as [name, sent, cached].
    const conversations = Object.fromEntries(cache.split(/\n(?=\S)/).map((part) => {
      const [title, ...lines] = part.trim().split("\n");
      return [title, lines.filter((line) => /^ {2}(request \d|summary)/.test(line))
        .map((line) => line.match(/^ {2}(request \d|summary) +([\d,]+) tokens +([\d,]+) cached$/).slice(1))];
    }));
    const stable = conversations["A stable system prompt"];
    const clock = conversations["The time at the top of the system prompt"];
    const compacts = conversations["A conversation that compacts"];
    assert.deepEqual(CACHE_READS, [...stable.slice(0, 3), ...clock.slice(0, 3), ...compacts.slice(4, 7)]);
    for (const requests of Object.values(conversations))
      assert.equal(requests.filter(([name]) => name.startsWith("request")).length, 6);
    assert.deepEqual(compacts.slice(0, 4), stable.slice(0, 4));
    // Each request it draws is the one the provider read, part for part, the clock's time four seconds on each time.
    const [stableSent, clockSent] = july.requests;
    JULY_REQUESTS.stable.slice(0, 3).forEach((keys, index) => sends(keys, stableSent[index]));
    JULY_REQUESTS.clock.forEach((keys, index) => sends(keys, clockSent[index]));
    // The compacting conversation asks for its summary in the prefix form, as the note under the figure says.
    assert.match(read("examples/55_prompt_cache.py"),
      /"A conversation that compacts", compact_at=[\d.]+, summarize_with_prefix=True/);
    const drawn = lesson("caching").resources.find((block) => block.kind === "flow");
    assert.ok(drawn.note.startsWith("The third conversation’s first four requests are the first’s, "
      + "so the figure picks it up where it compacts. "), drawn.note);
    assert.ok(drawn.note.includes("`summarize_with_prefix`"));
    // The specimen over the figure says first what the cache is and why it matters, then names the example and Ada,
    // and shows the clock before the figure plays it.
    const [specimen] = lesson("caching").resources;
    assert.equal(specimen.kind, "specimen");
    assert.match(specimen.text, new RegExp("^A provider keeps \\*\\*the prompt cache\\*\\*, its store of what " +
      "earlier requests began with, and reads a request from it only as far as the request matches an earlier one, "));
    assert.match(specimen.text, /It charges less for the tokens it reads from the cache, and answers sooner\./);
    assert.match(specimen.text, /\. In examples\/55_prompt_cache\.py a report assistant helps Ada, who is preparing her /);
  });

// The Sessions example as its lesson runs it: with SQLite, which saves each batch as the figure's Loop does.
const sessionRun = (() => {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", ["-m", "examples.06_session", "--offline", "--backend", "sqlite"],
      { cwd: root, encoding: "utf8", timeout: 60000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
})();
test("Sessions says what examples/06_session.py prints: a resumed run answers from the stored tool result",
  { skip: skip(sessionRun) }, () => {
    assert.equal(lesson("sessions").example, "uv run python -m examples.06_session --offline --backend sqlite");
    const [, second] = sessionRun.split(/^Stored completed history after .*$/m);
    const calls = [...sessionRun.matchAll(/"name": "add", "arguments": "\{\\"a\\": (\d+), \\"b\\": (\d+)\}"/g)];
    const result = second.match(/content: +(\d+)/)[1], turns = second.match(/model turns: +(\d+)/)[1];
    // The add of the second run was stored before the failure; resumed, it is not called again.
    assert.match(sessionRun, /Stored completed history after APIConnectionError: simulated failure after the tool completed/);
    assert.equal(new Set(calls.map(([call]) => call)).size, 2);
    assert.equal(second.match(/"id": "followup"/g).length, 1, "the resumed conversation holds one call of add");
    const [said] = leadSections("sessions").filter((section) => !section.title);
    // The two questions are the example's, 2 + 3 and then 3 more; its second run fails once the add has answered, a
    // failure its scripted model stages (examples/_offline.py), which the page says is on purpose.
    assert.deepEqual(calls.map(([, a, b]) => [Number(a), Number(b)]).filter((pair, i, all) =>
      all.findIndex((other) => other.join() === pair.join()) === i), [[2, 3], [5, 3]]);
    assert.match(read("examples/_offline.py"),
      /raise APIConnectionError\("simulated failure after the tool completed"\)/);
    assert.equal(said.text, "examples/06_session.py asks for 2 + 3, then 3 more, and on purpose fails the request " +
      `after add returns **${result}**. Resumed, it answers ${result} in **${turns} model request**, ` +
      "not calling add again.");
    assert.match(lesson("sessions").exampleAbout, /on purpose, a simulated dropped connection/);
    // The code card is the store that writes each batch through, and what a resumed run reads back.
    assert.deepEqual(lesson("sessions").code, ["agent/context/session.py::SQLiteSession.add_items",
      "agent/context/session.py::SQLiteSession.get_log"]);
    assert.deepEqual(Object.keys(lesson("sessions").codeSteps), ["Save results", "Resume"]);
  });
