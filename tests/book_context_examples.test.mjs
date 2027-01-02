// The Context and Memory lessons show what their examples print. Each test here runs a lesson's example for real,
// reads its output back and compares it with the figure, the still sections or the film on the lesson's page, as
// tests/book_indexes.test.mjs does for Search Indexes. The examples run offline with the standard library.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { ANSWER, BRANCH_RUN, CACHE_READS, FLUSH_ANSWER, FLUSH_FACT, FLUSH_PAST, FLUSH_REMINDER, FLUSH_SIZES,
  FLUSH_SUMMARY, FLUSH_UNSENT, JULY_PARTS, JULY_REQUESTS, JULY_SUMMARY, LIMIT, RETRIEVAL_CONTEXT, RETRIEVAL_SENT,
  SCORES, SESSION_RUN, WEEK, WEEK_CONTEXT, WEEK_ROWS, WEEK_TOOLS,
  flowMarkup, flowMotionPlan, flowStages, flowState, foundOn, handbookPassages } from "../book/learn/flow.mjs";
import { REPORTED, SUMMARY } from "../book/learn/film-caching.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";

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

// examples/19_retrieval.py's week, with a spy that prints the rows Knowledge holds at the end and Friday's run as the
// model reads it: its messages, and the tools its request offers.
const week = spied(`
import json, runpy, sys
from agent import Agent
from agent.ext.memory.retrieval import Knowledge
runs, rows = [], []
ran, closed = Agent.run, Knowledge.close
def run(self, *args, **kwargs):
    result = ran(self, *args, **kwargs)
    runs.append({"tools": [tool.name for tool in self.tools], "messages": result.messages})
    return result
def close(self):
    rows.extend(self._db.execute("SELECT key, revision, text, expires, deleted FROM knowledge ORDER BY id").fetchall())
    closed(self)
Agent.run, Knowledge.close = run, close
sys.argv = ["examples.19_retrieval", "--offline"]
runpy.run_module("examples.19_retrieval", run_name="__main__")
print("SPY " + json.dumps({"runs": runs, "rows": rows}))
`);
const weekOut = week && execFileSync(process.env.PYTHON ?? "python3", ["-m", "examples.19_retrieval", "--offline"],
  { cwd: root, encoding: "utf8", timeout: 60000 });
test("Updates & expiry draws the week examples/19_retrieval.py replays, day by day", { skip: skip(week) }, () => {
  const days = weekOut.split("\n").filter((line) => WEEK.includes(line.slice(0, 3)));
  assert.deepEqual(days.map((line) => line.slice(0, 3)), WEEK);
  // What each day's search finds of each key is what the example prints, its text and revision, or nothing.
  for (const [day, line] of days.entries()) {
    for (const key of ["language", "deadline"]) {
      const printed = line.split(`${key}: `)[1].split(/ {2}|$/)[0];
      const { row } = foundOn(key, WEEK[day]);
      assert.equal(row ? `${row.text} (revision ${row.revision})` : "nothing", printed, `${WEEK[day]} ${key}`);
    }
  }
  // The rows are the store's own, in order: every save and the delete, each with its key's revision; the second
  // language save expires on Friday, as the example saves it, and the delete is a tombstone.
  const DAY = 24 * 60 * 60;
  assert.deepEqual(week.rows, WEEK_ROWS.map(({ key, revision, text, expires, deleted }) =>
    [key, revision, text, expires ? WEEK.indexOf(expires) * DAY : null, deleted ? 1 : 0]));
  assert.match(days[2], /^Wed {2}save language until Fri/);
  assert.match(days[4], /^Fri {2}language expires/);
  assert.match(days[5], /^Sat {2}delete deadline/);
  // Friday's run is the figure's: the tools offered, the question, the search, its empty result and the answer.
  const [friday] = week.runs;
  assert.deepEqual(friday.tools, WEEK_TOOLS);
  const said = (message) => message.tool_calls
    ? `Tool call: ${message.tool_calls[0].function.name} ${message.tool_calls[0].function.arguments}` : message.content;
  assert.deepEqual(friday.messages.map((message) => [message.role, said(message)]),
    WEEK_CONTEXT.map(([, role, text]) => [role, text]));
  assert.match(weekOut, /the model searches 'Python examples': 0 found\nSat/);
  assert.match(weekOut, /older saves found: 0\n$/);
  const tool = text(thing("revisions", "none"));
  assert.equal(tool, "tool [] 0 found");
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
    assert.equal(text(thing("memory-flush", "fact2")), `fact 2 ${FLUSH_FACT}`);
    const reminder = JSON.parse(read("agent/ext/memory/memory.py").match(/^FLUSH = \(("[^"]*")\s+("[^"]*")\)$/m)
      .slice(1).join("").replace('""', ""));
    assert.ok(FLUSH_REMINDER.every((part) => reminder.includes(part)), reminder);
    const prefix = read("agent/context/compaction.py").match(/^SUMMARY_PREFIX = \("([^"]*)"/m)[1];
    assert.ok(prefix.startsWith(FLUSH_SUMMARY[0]) && prefix.includes(FLUSH_SUMMARY[1]), prefix);
    assert.equal(read("examples/73_memory_flush.py").match(/^SUMMARY = "(.*)"$/m)[1], FLUSH_SUMMARY[2]);
    assert.ok(text(thing("memory-flush", "part4")).endsWith(flush.match(/you: (July export, part 4, .*)/)[1]));
    assert.ok(text(thing("memory-flush", "part5")).endsWith(flush.match(/you: (July export, part 5, .*)/)[1]));
    // In the example and the figure alike: the reminder, then the save, then the summary, then both facts listed.
    const from = flush.indexOf("part 4");
    const order = ["reminder:", "saved:", "compaction:", "listed: [1] "].map((word) => flush.indexOf(word, from));
    assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), order);
    // It is a figure of its own, under the one that saves and lists a fact, which plays none of it.
    const run = frames("memory-flush");
    assert.deepEqual(flowStages("memory-flush").map((stage) => stage.name), ["Before compaction", "Compaction"]);
    assert.ok(!flowMarkup("memory").includes(FLUSH_FACT));
    const at = (key) => run.findIndex((state) => state.things[key].show);
    // Its stage names say which side of compaction a step is on: the reminder and the save come before it, and the
    // stage that holds part 5 past 80%, the summary and both facts listed is named for it (R23).
    const compacting = run.findIndex((state) => state.stage === "Compaction");
    assert.ok(compacting > at("answer4") && compacting === at("part5") && compacting < at("summary"));
    assert.ok(run.slice(compacting).every((state) => state.stage === "Compaction"));
    assert.ok(at("part4") < at("reminder") && at("reminder") < at("fact2") && at("fact2") < at("summary"));
    assert.ok(at("summary") <= at("listed4") && text(thing("memory-flush", "listed4")).endsWith(`[2] ${FLUSH_FACT}`));
    // The model saves the fact while the reminder that asked for it stands in Context, in one step, as the first
    // figure drew the call's round trip (R22); Context holds the call only once it is saved with its result. The
    // reminder is part of one request: the batch the call brings is kept, the reminder is not.
    const called = at("fact2");
    assert.ok(run[called].things.reminder.show && !run[called].things.call3.show);
    assert.ok(["reply", "execute", "save"].every((lane) => run[called].active.includes(lane)));
    assert.equal(run[called].caption, "The model calls remember, and Tools saves the currency to Memory as fact 2.");
    const kept = at("call3");
    assert.equal(run[kept].things.call3.is, "is-new");
    assert.ok(kept === called + 1 && !run[kept].things.reminder.show && run[kept].things.result3.show
      && run[kept].active.includes("session"));
    assert.equal(run[kept].caption,
      "Session keeps the call and its result. The reminder went out with that one request and is not kept.");
    // Then the model answers that request, and Session stores the answer after the tool's result and before part 5,
    // as the example prints it and its roles: Context holds it from the next frame until the summary (R21-A).
    assert.equal(text(thing("memory-flush", "answer4")), `assistant ${FLUSH_ANSWER}`);
    assert.equal(flush.slice(flush.indexOf("saved: ")).match(/answer: (.*)/)[1], FLUSH_ANSWER);
    assert.match(flush.match(/^stored: (.*)$/m)[1], /, user, assistant, tool, assistant, user, compaction, assistant$/);
    const answered = at("answer4");
    assert.equal(answered, kept + 1);
    assert.equal(run[answered].things.answer4.is, "is-new");
    assert.equal(run[answered].caption, `The model answers “${FLUSH_ANSWER}”, and Session keeps that answer too.`);
    assert.ok(run[answered].things.result3.at[1] < run[answered].things.answer4.at[1]);
    // The figure opens on the conversation, in words a reader knows: the page names the example it plays under Go
    // deeper, beside the command that runs it, and neither the figure nor what stands before it does.
    const played = lesson("memory").moreExamples.find(({ example }) => example.endsWith("examples.73_memory_flush"));
    assert.match(played.note, /^The second figure: the reminder at 66% of the window, .* the summary at 84%$/);
    assert.ok(!flowMarkup("memory-flush").includes("73_memory_flush"));
    assert.ok(!leadIn("memory", "before").includes("73_memory_flush"));
    // The panel's header says the size of the request it holds, each as the example prints it: after part 3, then
    // with part 4, the first past 60%; with the call and its result; with part 5, past 80%; after the summary.
    const printed = [...flush.matchAll(/request: ([\d,]+ of 2,000 tokens \(\d+%\))/g)].map(([, size]) => size);
    // The rows under the header are a request not sent yet once the answer joins them, and once the summary lands.
    // The header then keeps the last size it knew and says whose it is, "last request" or "before the summary", so
    // the window never looks emptied and no size passes for the one of the rows under it: 645 is the first size it
    // gives the request the summary starts, as it lists both facts (R21-A: 1,676 stood over the summary).
    const gauge = thing("memory-flush", "size");
    const size = ([tokens, share]) => `${tokens.toLocaleString("en-US")} of 2,000 tokens (${share}%)`;
    const faces = [...gauge.matchAll(new RegExp('<span class="flow-face(?: is-(warn|past))?">'
      + '<span class="flow-window-say">(.*?)</span>'
      + '<span class="flow-window-bar">(?:<i style="width:([0-9]+)%"></i>)?', "g"))];
    assert.deepEqual(faces.map(([, , face]) => text(face)), [...FLUSH_SIZES.map((each) => `request: ${size(each)}`),
      FLUSH_UNSENT, ...FLUSH_PAST.map(({ says, size: at }) => `${says} ${size(FLUSH_SIZES[at])}`)]);
    assert.deepEqual(FLUSH_SIZES.map(size), printed.slice(3, 8));
    assert.deepEqual(FLUSH_PAST.map(({ says }) => says), ["last request:", "before the summary:"]);
    // The gauge's bar fills to each share, past the reminder's mark in the warning's tone and gray for a size that is
    // not the rows' own, and its two marks are the runtime's: the reminder at 60% of the window, compaction at 80%.
    // The second frame names both, before any request fills it.
    assert.deepEqual(faces.map(([, tone, , share]) => [Number(share ?? 0), tone]),
      [...FLUSH_SIZES.map(([, share]) => [share, share >= 60 ? "warn" : undefined]), [0, undefined],
        ...FLUSH_PAST.map(({ size: at }) => [FLUSH_SIZES[at][1], "past"])]);
    assert.match(read("examples/73_memory_flush.py"), /memory\.flush_reminder\(0\.6\)[\s\S]*compact_at=0\.8\)/);
    assert.deepEqual([...gauge.matchAll(/style="left:(\d+)%"><small>(\w+) \1%</g)].map(([, share, name]) =>
      [Number(share), name]), [[60, "remind"], [80, "compact"]]);
    assert.ok(run[1].things.size.show && run[1].things.size.is === "face-5" && /60%.*80%/.test(run[1].caption));
    const shown = (key) => run.find((state) => state.things[key].show && state.things[key].is === "is-new").things.size.is;
    assert.deepEqual(["euros", "part4", "result3", "answer4", "part5", "summary", "listed4"].map(shown),
      ["face-0", "face-1", "face-2", "face-6", "face-3", "face-7", "face-4"]);
    // The size past compaction's mark stands over the request it counts: part 5 under the call and its result, which
    // the next frame's summary replaces (R20). Until then the list holds the first fact alone, while Memory holds
    // both: the second shows as the call that saved it, and that frame's sentence names the call.
    const over = at("part5"), summed = at("summary");
    assert.equal(summed, over + 1);
    assert.ok(["call3", "result3", "answer4", "part4", "listed3", "fact2"].every((key) => run[over].things[key].show));
    assert.equal(over, answered + 1);
    assert.ok(!run[over].things.summary.show && run[over].active.includes("size"));
    assert.equal(run[over].caption, "Part 5 would take the request to 84% of the window, past compaction’s 80%.");
    assert.ok(!run[summed].things.call3.show && !run[summed].things.answer4.show && run[summed].things.part5.show
      && run[summed].things.listed3.show);
    assert.ok(run[summed].things.part5.at[1] < run[over].things.part5.at[1]);
    assert.match(run[summed].caption, /become a summary\. It leaves out that the receipts are in euros/);
    assert.ok(!FLUSH_SUMMARY.join(" ").includes("euro"));
    assert.equal(at("listed4"), summed + 1);
    assert.ok(run.every((state) => state.things.size.show));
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
  // Context's panel shows that result trimmed to what the lesson is about: each passage's key, the first three words
  // of its text, which Knowledge's panel just above shows whole, and its score to two places, as Knowledge's panel
  // has it, and "…" for the rest and the fields later lessons read.
  const shown = text(thing("retrieval", "found"));
  const result = JSON.parse(searched[RETRIEVAL_CONTEXT.findIndex(([key]) => key === "found")].content);
  for (const { key, text: passage, score } of result) {
    const start = `${passage.split(" ").slice(0, 3).join(" ")}…`;
    const fields = `{"key": "${key}", "text": ${JSON.stringify(start)}, "score": ${score.toFixed(2)}, …}`;
    assert.ok(shown.includes(fields), key);
  }
  assert.doesNotMatch(shown, /revision|expires_at|trust|"id"/);
  // The model is sent two messages, then four: the figure counts them as it sends them, in Context's panel, by the
  // request sent, so the count stands where the reader looks as it is sent (R18: a strip over the stage stood out of
  // view at 1440 while the sentence showed, and read "—" on a phone).
  const printed = [...documents.matchAll(/request: (\d) messages/g)].map(([, count]) => Number(count));
  assert.deepEqual(printed, [2, 4]);
  assert.deepEqual(RETRIEVAL_SENT, printed);
  const faces = [...thing("retrieval", "count").matchAll(/<span class="flow-face">(.*?)<\/span>/g)]
    .map(([, face]) => face.replace(/<[^>]+>/g, ""));
  assert.deepEqual(faces, printed.map((count, index) => `Request ${index + 1} sent: ${count} messages`));
  const run = frames("retrieval");
  const sent = run.filter((state, at) => state.things.count.show
    && state.things.count.is !== run[at - 1]?.things.count.is);
  assert.deepEqual(sent.map((state) => [state.things.count.is, state.caption.split(" ").slice(0, 3).join(" ")]),
    [["face-0", "Request 1 goes"], ["face-1", "Request 2 sends"]]);
  // It is lit as it changes, while the sentence names the request it counts.
  assert.ok(!sent[0].active.includes("count") && sent[1].active.includes("count"));
  assert.ok(sent.every((state) => state.active.includes("detailContext")));
  assert.ok(!flowMarkup("retrieval").includes("flow-metric"));
});

const observed = example("07_observe");
test("Context compaction names what examples/07_observe.py prints: every entry kept, the summary added and sent",
  { skip: skip(observed) }, () => {
    const before = Number(observed.match(/done: stored=(\d+)/)[1]);
    const after = Number(observed.match(/stored entries after compaction: (\d+)/)[1]);
    const sent = Number(observed.match(/model context messages after compaction: (\d+)/)[1]);
    assert.deepEqual([before, after, sent], [7, 8, 1]);
    // The run is another example's, not the figure's, so the page says it under Go deeper, past the lesson's idea,
    // and nowhere after the figure; the Run tab plays the figure's example (R18: the reader followed two runs).
    const said = leadSections("compaction").find((section) => section.text?.includes("**every turn**"));
    assert.equal(said.title, "A window too small for a turn");
    assert.ok(leadIn("compaction", "deeper").includes("A window too small for a turn"));
    assert.ok(!leadIn("compaction", "after").includes("07_observe"));
    // Its window is too small to keep the run's one turn, unlike the figure's request, which keeps its newest turns;
    // the section says why, a marker's turns may fill a quarter of the window (KEEP_SHARE), and that the summary then
    // replaces every turn, so the one message sent, the summary, does not contradict the figure.
    assert.equal(sent, 1);
    assert.equal(after, before + 1);
    assert.equal(said.sub, "What examples/07_observe.py shows, in an 800-token window");
    assert.equal(said.text, "The turns a marker keeps may fill at most **a quarter of the window**. If not even the "
      + "turn that just ended fits, the summary replaces **every turn**: the next request carries nothing else of the "
      + "conversation.");
    assert.match(read("examples/07_observe.py"), /context_window=800\)/);
    assert.match(read("agent/context/compaction.py"), /^KEEP_SHARE = 0\.25$/m);
    // The figure plays example 55's conversation that compacts, and does what this run does: Session gains the
    // summary and keeps every message, and the request carries the summary instead of the turn it replaces.
    const end = frames("compaction").at(-1).things;
    assert.ok(end.emarker.show && ["eu1", "ec1", "et1", "ea1"].every((key) => end[key].show));
    assert.ok(end.summary.show && ["u1", "c1", "t1", "a1"].every((key) => !end[key].show));
  });

const branched = example("37_branches");
// The example's toast once its session 1 is rewound: what the head moved back sends, and what a fork at the formal
// draft does.
const undone = spied(`
import json, tempfile
from pathlib import Path
from agent.context.branches import BranchJournal
with tempfile.TemporaryDirectory() as directory:
    tree = BranchJournal(Path(directory) / "toast.sqlite", scope="toast")
    first = tree.fork("session 1")
    points = []
    for role, text in ${JSON.stringify(BRANCH_RUN.first)}:
        first.add_items([{"role": role, "content": text}])
        points.append(first.head)
    sends = lambda session: [item["content"] for item in session.get_items()]
    first.rewind(points[1])
    said = {"rewound": sends(first)}
    first.rewind(points[3])
    print("SPY " + json.dumps({**said, "moved": sends(first), "forked": sends(tree.fork("session 3", points[3]))}))
`);
test("Branches draws the fork and the rewind examples/37_branches.py makes, and what each session sends next",
  { skip: skip(branched) }, () => {
    const printed = (who) => branched.match(new RegExp(`^${who} sends: (.*)$`, "m"))[1].split(" | ");
    // What each session sends is the figure's to say, its journal and what Context loads: no still section after it
    // lists those lines again.
    assert.equal(leadIn("branches", "after"), "");
    // The journal holds session 1's four messages, then the two session 2 adds after the first draft, each a box with
    // the message as the example has it.
    const [one, two, rewound] = [printed("session 1"), printed("session 2"), printed("session 1 after the rewind")];
    const said = (key) => text(thing("branches", key).split('<div class="figure-foot"')[0]);
    const boxes = ["j1", "j2", "j3", "j4", "j5", "j6"];
    assert.deepEqual([...BRANCH_RUN.first, ...BRANCH_RUN.second].map(([, words]) => words), [...one, ...two.slice(2)]);
    assert.deepEqual(boxes.map(said), [...BRANCH_RUN.first, ...BRANCH_RUN.second].map(([role, words]) =>
      `${role} ${words}`));
    const all = frames("branches"), end = all.at(-1).things;
    const words = (key) => said(key).split(" ").slice(1).join(" ");
    const holds = (message) => boxes.find((key) => words(key) === message);
    // An arrow leads from each message to the one before it on its session's line, from box to box: Shorter's goes to
    // the first draft, not to the formal one. A box is 290 wide and 34 tall here.
    const arrows = ["p2", "p3", "p4", "p5", "p6"].map((key) => {
      const [, width, height, tail, tip] = thing("branches", key).match(
        /width="(\d+)" height="(\d+)"[^>]*><path d="M(\d+ \d+)[^"]*"\/><path class="is-tip" d="M\d+ \d+L(\d+ \d+)/);
      const stands = (point) => point.split(" ").map(Number).map((at, axis) =>
        end[key].at[axis] - [width, height][axis] / 2 + at);
      const on = (point) => boxes.find((box) => end[box].at.every((at, axis) =>
        Math.abs(stands(point)[axis] - at) <= [145, 17][axis] + 1));
      return [on(tail), on(tip)];
    });
    const follows = (line) => line.slice(1).map((message, n) => [holds(message), holds(line[n])]);
    assert.deepEqual(new Set(arrows.map(String)), new Set([...follows(one), ...follows(two)].map(String)));
    // Each session is a label, its head, under the last message it holds: session 1's under the formal draft until
    // the rewind, session 2's at the fork point and then under each message it adds.
    const over = (state, head) => boxes.filter((key) => state.things[key].show
      && state.things[key].at[0] === state.things[head].at[0] && state.things[key].at[1] < state.things[head].at[1])
      .sort((a, b) => state.things[b].at[1] - state.things[a].at[1]).map(words)[0];
    assert.deepEqual([said("h1"), said("h2")], ["session 1’s head", "session 2’s head"]);
    const moves = (head) =>
      [...new Set(all.filter((state) => state.things[head].show).map((state) => over(state, head)))];
    assert.deepEqual(moves("h1"), [one.at(-1), rewound.at(-1)]);
    assert.deepEqual(moves("h2"), two.slice(1));
    // Context loads a session's line: session 2's request carries its line up to Shorter, and after the rewind
    // session 1's line is what the example prints it sends. The boxes Context passes light, and no other.
    const shown = (state) => ["c1", "c2", "c3"].filter((key) => state.things[key].show).map(words);
    const loads = all.filter((state) => state.active.includes("load"));
    assert.deepEqual(loads.map(shown), [two.slice(0, 3), rewound]);
    assert.deepEqual(loads.map((state) => boxes.filter((key) => state.active.includes(key)).map(words)),
      [two.slice(0, 3), rewound]);
    // The rewind leaves the formal draft stored, faded, with no head under it, and the last step says how to use it
    // again: the head moved back to it, or a fork there, sends the four messages as before.
    assert.deepEqual(undone, { rewound, moved: one, forked: one });
    assert.match(branched, /^formal draft still stored: True$/m);
    for (const key of ["j3", "j4"]) assert.ok(end[key].show && end[key].is === "is-faint", key);
    assert.ok(boxes.every((key) => end[key].show));
    assert.match(all.at(-1).caption,
      / stay stored\. Move the head back, or fork at Formal draft, to use them again\.$/);
    // The Run tab says which of the example's lines are the lesson's: the first four, what the page draws and lists.
    const about = read("examples/37_branches.py").split('"""')[1].split("\n\n")[0].replace(/\s+/g, " ");
    assert.match(about, /The first four lines are the Branches lesson's: what each session sends next, and that the formal draft stays stored\./);
    assert.deepEqual(branched.split("\n").slice(0, 4).map((line) => line.split(":")[0]),
      ["session 1 sends", "session 2 sends", "session 1 after the rewind sends", "formal draft still stored"]);
    // The code card shows the fork, how a session's line is read from its head, message by message, and the rewind, each
    // in its stage; and the text over it gives the two calls the example makes.
    assert.deepEqual(lesson("branches").code, ["agent/context/branches.py::BranchJournal.fork",
      "agent/context/branches.py::BranchJournal._lineage", "agent/context/branches.py::BranchSession.get_log",
      "agent/context/branches.py::BranchSession.rewind"]);
    for (const call of ["tree.fork('session 2', first_draft)", "first.rewind(first_draft)"])
      assert.ok(read("examples/37_branches.py").includes(call) && lesson("branches").codeAbout.includes(call), call);
    assert.deepEqual(Object.keys(lesson("branches").codeSteps), flowStages("branches").map((stage) => stage.name));
  });

const cache = example("55_prompt_cache");
// Every request example 55 sends, conversation by conversation, as its provider reads it: the tools' names and
// tokens, then each message with its tokens; and the last conversation's Session, as it stores it after the run.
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
    const [stable, , , compacts] = july.requests;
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
    assert.ok(frames("compaction").some((state) => state.caption.includes("Without compaction it would be 2,161")));
    // The Run tab runs the same example, and says which of its runs the figure plays, by the numbers it prints.
    assert.equal(lesson("compaction").example, "uv run python -m examples.55_prompt_cache");
    const printed = example("55_prompt_cache");
    const third = printed.slice(printed.indexOf("A conversation that compacts"));
    assert.match(third, /request 4 {2}2,112 tokens/);
    assert.match(third, /request 5 {2}1,845 tokens/);
    assert.match(printed.slice(0, printed.indexOf("The time at the top")), /request 5 {2}2,161 tokens/);
    assert.ok(2112 > 0.7 * 3000);
    assert.match(lesson("compaction").exampleAbout, new RegExp("the last is the figure’s\\. For each request it prints "
      + "the tokens sent: request 4 sends 2,112, and request 5, after compaction, 1,845, where the first "
      + "conversation’s sends 2,161\\."));
  });

test("Prompt Caching draws the requests examples/55_prompt_cache.py reports, cached tokens of all it sends",
  { skip: skip(cache) }, () => {
    // The example's four conversations, each its requests as [name, sent, cached].
    const conversations = Object.fromEntries(cache.split(/\n(?=\S)/).map((part) => {
      const [title, ...lines] = part.trim().split("\n");
      return [title, lines.filter((line) => /^ {2}(request \d|summary)/.test(line))
        .map((line) => line.match(/^ {2}(request \d|summary) +([\d,]+) tokens +([\d,]+) cached$/).slice(1))];
    }));
    const stable = conversations["A stable system prompt"];
    const clock = conversations["The time at the top of the system prompt"];
    const end = conversations["The time at the end of each new message"];
    const compacts = conversations["A conversation that compacts"];
    assert.deepEqual(CACHE_READS, [...stable.slice(0, 3), ...clock.slice(0, 3), ...end.slice(0, 3),
      ...compacts.slice(4, 7)]);
    // What the Run tab says no cache covered, at the top and at the end, is what the example adds up.
    const uncached = [...cache.matchAll(/^ {2}uncached +([\d,]+) tokens in all$/gm)].map(([, tokens]) => tokens);
    assert.equal(uncached.length, 4);
    assert.ok(lesson("caching").exampleAbout.endsWith(`what no cache covered: ${uncached[1]} tokens with the time at `
      + `the top, ${uncached[2]} with it at the end.`), lesson("caching").exampleAbout);
    for (const requests of Object.values(conversations))
      assert.equal(requests.filter(([name]) => name.startsWith("request")).length, 6);
    assert.deepEqual(compacts.slice(0, 4), stable.slice(0, 4));
    // The run trace plays them whole: its six requests in each setting, and the summary request, are the example's.
    const counted = (request) => request.map((tokens) => tokens.toLocaleString("en-US"));
    const sixOf = (requests) => requests.filter(([name]) => name !== "summary").map(([, ...counts]) => counts);
    assert.deepEqual(["nothing", "clock", "end", "history"].map((change) => REPORTED[change].map(counted)),
      [stable, clock, end, compacts].map(sixOf));
    assert.deepEqual(counted(SUMMARY), compacts.find(([name]) => name === "summary").slice(1));
    // Each request it draws is the one the provider read, part for part, the clock's time four seconds on each time.
    const [stableSent, clockSent, endSent] = july.requests;
    JULY_REQUESTS.stable.slice(0, 3).forEach((keys, index) => sends(keys, stableSent[index]));
    JULY_REQUESTS.clock.forEach((keys, index) => sends(keys, clockSent[index]));
    JULY_REQUESTS.end.forEach((keys, index) => sends(keys, endSent[index]));
    // The compacting conversation asks for its summary in the prefix form, as the note under the figure says.
    assert.match(read("examples/55_prompt_cache.py"),
      /"A conversation that compacts", compact_at=[\d.]+, summarize_with_prefix=True/);
    const drawn = lesson("caching").resources.find((block) => block.kind === "flow");
    assert.ok(drawn.note.startsWith("The summary request can repeat the conversation because this `Agent` has the "
      + "option `summarize_with_prefix`. "), drawn.note);
    // Its first four requests are the first conversation's, as the step that picks it up says.
    assert.ok(frames("caching").some((state) =>
      state.caption.startsWith("A fourth conversation goes like the first for four requests. ")));
    // The specimen over the figure says first what is sent again and again, what the cache is, what it saves and where
    // it stops, and then, in a paragraph of its own, gives the time of day, which the figure plays at both places.
    const [specimen] = lesson("caching").resources;
    assert.equal(specimen.kind, "specimen");
    const [cached, clocked] = specimen.text;
    assert.match(cached, new RegExp("^Every request sends \\*\\*the whole conversation again\\*\\*\\. The provider, the "
      + "company that runs the model, keeps recent requests in its \\*\\*prompt cache\\*\\*\\. "));
    assert.match(cached, new RegExp("that part is read from the cache, cheaper and faster\\. "
      + "From the first difference on, everything is read in full\\.$"));
    assert.match(clocked, new RegExp("^An example is the time of day\\. At the top of the system prompt, "
      + ".* At the end of the newest message, "));
  });

// The Sessions example as its lesson runs it, with SQLite, which saves each batch as the figure's Loop does: what it
// prints, and every request its scripted model is sent, the one that fails included.
const sessionRun = spied(`
import contextlib, io, json, runpy, sys
from agent import ScriptedClient
requests, original = [], ScriptedClient.__init__
def spy(self, respond, *args, **kwargs):
    def recorded(messages, **params):
        requests.append(json.loads(json.dumps(messages)))
        return respond(messages, **params)
    original(self, recorded, *args, **kwargs)
ScriptedClient.__init__ = spy
sys.argv = ["06_session", "--offline", "--backend", "sqlite"]
printed = io.StringIO()
with contextlib.redirect_stdout(printed):
    runpy.run_module("examples.06_session", run_name="__main__")
print("SPY " + json.dumps({"printed": printed.getvalue(), "requests": requests}))
`);
test("Sessions plays what examples/06_session.py sends and stores: a batch saved, a request lost, a run resumed",
  { skip: skip(sessionRun) }, () => {
    assert.equal(lesson("sessions").example, "uv run python -m examples.06_session --offline --backend sqlite");
    const { printed, requests } = sessionRun;
    const [, second] = printed.split(/^Stored completed history after .*$/m);
    const answer = second.match(/content: +(\d+)/)[1], turns = second.match(/model turns: +(\d+)/)[1];
    // A message as a row of the figure says it: its role, then its text, a call as the call, and a result with the
    // call it answers.
    const called = ({ name, arguments: args }) => `${name}(${Object.values(JSON.parse(args)).join(", ")})`;
    const calls = Object.fromEntries(requests.flat().flatMap((message) => message.tool_calls ?? [])
      .map((call) => [call.id, called(call.function)]));
    const row = (message) => message.tool_calls
      ? `assistant tool_calls: ${message.tool_calls.map(({ id }) => calls[id])}`
      : message.role === "tool" ? `tool ${message.content} ${calls[message.tool_call_id]}`
        : `${message.role} ${message.content}`;
    const said = (key) => text(thing("sessions", key).split('<div class="figure-foot"')[0]);
    // Five requests: two in the first run, two in the second, the last of which fails, and the resumed one, which
    // sends what the failed one sent.
    assert.equal(requests.length, 5);
    assert.deepEqual(requests[4], requests[3]);
    const [system, ...sent] = requests[4];
    assert.ok(system.role === "system" && system.content.startsWith(`${SESSION_RUN.system}\n`));
    assert.equal(said("system"), `system ${SESSION_RUN.system} …`);
    // Context holds what that request carries, and Session the same seven messages and then the answer.
    assert.deepEqual(["c1", "c2", "c3", "c4", "c5", "c6", "c7"].map(said), sent.map(row));
    assert.deepEqual(["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"].map(said),
      [...sent.map(row), `assistant ${answer}`]);
    // The error is the one the example reports when it stores what was completed.
    const error = printed.match(/^Stored completed history after (APIConnectionError): (.*)$/m);
    assert.equal(said("failed"), `error ${error[1]}: ${error[2]}`);
    assert.equal(`${error[1]}: ${error[2]}`, SESSION_RUN.error);
    // The figure's story: the call and its result are saved as one batch and loaded into Context, the request after
    // them fails and takes Context's rows with it, and the resumed run sends them again and saves the answer.
    const all = frames("sessions");
    const saved = all.findIndex((state) =>
      state.caption === "Loop saves the call and its result to Session together, as one batch.");
    assert.ok(saved > 0 && ["s6", "s7"].every((key) => all[saved].things[key].is === "is-new"
      && !all[saved - 1].things[key].show));
    assert.equal(all[saved + 1].caption, "Context loads these two as well, for the next request.");
    // Context holds only what it loads from Session (R17): while the Loop holds the call and its result they travel
    // as pills, the call from the Model Client to the Loop and on to Tools, the 8 from Tools back to the Loop, which
    // holds it until it saves the batch (R9 UI), and Context's rows for them come only as it loads them.
    const asked = all.findIndex((state) => state.caption
      === "Loop builds the request and hands it to the Model Client. The model asks for add(5, 3).");
    assert.ok(asked > 0);
    for (const state of all.slice(0, saved + 1)) assert.ok(["c6", "c7"].every((key) => !state.things[key].show));
    assert.ok(["c6", "c7"].every((key) => all[saved + 1].things[key].show && all[saved + 1].things[key].is === "is-new"));
    const box = (part) => flowMarkup("sessions").match(new RegExp(`data-part="${part}"[^>]*?style="left:(\\d+)px;`
      + "top:(\\d+)px;width:(\\d+)px;height:(\\d+)px")).slice(1).map(Number);
    const inside = ([x, y], [left, top, width, height]) => x > left && x < left + width && y > top && y <= top + height;
    // The Model Client, the Loop and Tools are each 72 high with the name at the top (R10 UI). The call sets off
    // inside the Model Client, under its name, and goes into the Loop at that height, under the Loop's name, so it
    // neither opens on an outline nor crosses a name or the response's (R12 UI); it rests inside the Loop and is
    // carried on into Tools; the 8 opens whole inside Tools, under its name, and rests whole inside the Loop.
    for (const part of ["client", "loop", "tools"]) assert.equal(box(part)[3], 72, part);
    const [start, rest] = [all[asked - 1].things.asks.at, all[asked].things.asks.at];
    assert.ok(!all[asked - 1].things.asks.show && inside(start, box("client"))
      && start[1] - 14 >= box("client")[1] + 34);
    assert.equal(start[1], rest[1]);
    assert.ok(all[asked].things.asks.show && inside(rest, box("loop")) && rest[1] - 14 >= box("loop")[1] + 34);
    assert.ok(!all[asked + 1].things.asks.show && inside(all[asked + 1].things.asks.at, box("tools")));
    // Lesson 04 drew a tool's round trip a step each way, so here it is one step (R23): the call goes into Tools, and
    // the 8 comes back once it has landed there.
    assert.equal(all[asked + 1].caption, "Tools runs add(5, 3) and returns 8 to the Loop.");
    const trip = flowMotionPlan("sessions", asked, asked + 1);
    assert.ok(trip.things.returns.depart >= trip.things.asks.land && trip.lanes.return.depart >= trip.lanes.execute.land);
    // The 8 sets off where the call stood in Tools, and rests where the call rested in the Loop.
    assert.deepEqual([all[asked].things.returns.show, all[asked].things.returns.at],
      [false, all[asked + 1].things.asks.at]);
    assert.ok(all[asked + 1].things.returns.show);
    assert.deepEqual(all[asked + 1].things.returns.at, all[asked].things.asks.at);
    assert.equal(text(thing("sessions", "asks")), "add(5, 3)");
    assert.equal(text(thing("sessions", "returns")), "8");
    // The resumed run's answer lands in the frame that says the model answers (R22).
    const answered = all.findIndex((state) => state.things.answers.show);
    assert.match(text(thing("sessions", "answers")), /^answer: 8\b/);
    assert.ok(answered > 0 && all[answered].caption.includes("answers 8") && !all[answered].things.s8.show);
    // On a phone the Model Client stands over the Loop and Tools under it, so a pill that came down into the Loop or
    // up out of Tools would cross a name: the call and the 8 each start where they rest in the Loop, and appear there
    // as their line lands.
    const phone = flowStages("sessions").flatMap((stage, s) =>
      [...Array(stage.frames).keys()].map((frame) => flowState("sessions", s, frame, { layout: "phone" })));
    assert.deepEqual([phone[asked - 1].things.asks.at, phone[asked].things.returns.at],
      [phone[asked].things.asks.at, phone[asked].things.asks.at]);
    assert.deepEqual(phone[asked + 1].things.returns.at, phone[asked].things.asks.at);
    assert.ok(all[saved - 1].things.returns.show && !all[saved].things.returns.show);
    // The error stands under the request it ends, and both go in the frame that says the request is gone (R16): the
    // error stayed there alone, as if it had been saved. Context's panel then says why it is empty.
    const [failed, gone] = all.filter((state) => state.stage === "The request fails");
    assert.ok(failed.things.failed.show && ["system", "c1", "c7"].every((key) => failed.things[key].show));
    assert.ok(gone.caption.startsWith("Its request is gone")
      && ["system", "c1", "c7", "failed"].every((key) => !gone.things[key].show));
    assert.equal(text(thing("sessions", "lost")), "Lost: kept only in memory");
    assert.deepEqual(all.filter((state) => state.things.lost.show), [gone]);
    // Only the frame that fails is a problem, and only the frames where the resumed run answers are the fix: what
    // Session still holds is the good news between them.
    assert.deepEqual(all.filter((state) => state.tag === "problem"), [failed]);
    assert.deepEqual(all.filter((state) => state.tag === "fix"), all.slice(-2));
    // The frame that resumes says who does it and with what call, which is the example's own.
    const [resumed] = all.filter((state) => state.stage === "Resume");
    assert.match(resumed.caption, /^The app starts again, opens Session from its file and calls `agent\.resume\(session\)`/);
    assert.match(read("examples/06_session.py"), /agent\.resume\(session, /);
    assert.ok(failed.things.failed.at[1] > failed.things.c7.at[1]);
    // One frame says Session kept everything; no other repeats it.
    assert.equal(all.filter((state) => /Session still holds/.test(state.caption)).length, 1);
    const end = all.at(-1);
    assert.equal(end.stage, "Resume");
    assert.ok(end.things.s8.show && !end.things.failed.show && end.things.c7.show);
    assert.match(end.caption, new RegExp(`answer, ${answer}, after ${turns} model request`));
    assert.equal(turns, "1");
    // The page says nothing else about the example: the figure plays it.
    assert.deepEqual(leadSections("sessions").map((section) => section.title), ["Session and Context"]);
    assert.match(lesson("sessions").exampleAbout, /on purpose, a simulated dropped connection/);
    // The code card is the store that writes each batch through, what a resumed run reads back, and the call that
    // resumes it.
    assert.deepEqual(lesson("sessions").code, ["agent/context/session.py::SQLiteSession.add_items",
      "agent/context/session.py::SQLiteSession.get_log", "agent/runtime.py::Agent.resume"]);
    assert.deepEqual(Object.keys(lesson("sessions").codeSteps), ["Save each batch", "Resume"]);
    assert.ok(Object.keys(lesson("sessions").codeSteps).every((name) =>
      flowStages("sessions").some((stage) => stage.name === name)));
  });
