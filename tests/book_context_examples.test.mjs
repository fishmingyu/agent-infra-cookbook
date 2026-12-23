// The Context and Memory lessons show what their examples print. Each test here runs a lesson's example for real,
// reads its output back and compares it with the figure, the still sections or the film on the lesson's page, as
// tests/book_indexes.test.mjs does for Search Indexes. The examples run offline with the standard library.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { ANSWER, FLUSH_FACT, FLUSH_REMINDER, FLUSH_SUMMARY, LIMIT, SCORES, flowMarkup, flowStages, flowState,
  handbookPassages } from "../book/learn/flow.mjs";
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
  // The model's one tool is the runtime's search, and its call says so, with the limit the example's model asks
  // for: the figure returns that many, which the code card's default of five would not explain (R10C-04).
  assert.match(documents, /tools \['search_knowledge'\]/);
  const limit = Number(read("examples/49_documents.py").match(/arguments = \{"query": last\["content"\], "limit": (\d+)\}/)[1]);
  assert.deepEqual([limit, found.length], [LIMIT, LIMIT]);
  assert.match(read("agent/ext/memory/retrieval.py"), /def search\(self, query: str, limit: int = 5\)/);
  assert.equal(text(thing("retrieval", "call")), `assistant Tool call: search_knowledge, limit ${limit}`);
  const returned = frames("retrieval").find((state) => state.things.c1.show && !state.things.result.show);
  assert.equal(returned.caption, "The call asked for two, so the two with the highest scores are returned.");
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
    // The figure does what the example does: the session gains the summary, and the request carries it instead.
    const end = frames("compaction").at(-1).things;
    assert.ok(end.stored.set.entry > 0 && end.sent.set.sum === end.stored.set.entry);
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
test("Prompt Caching draws the requests examples/55_prompt_cache.py reports, cached tokens of all it sends",
  { skip: skip(cache) }, () => {
    // The example's three conversations, each its requests as "cached of sent".
    const conversations = Object.fromEntries(cache.split(/\n(?=\S)/).map((part) => {
      const [title, ...lines] = part.trim().split("\n");
      const requests = Object.fromEntries(lines.filter((line) => /^ {2}(request \d|summary)/.test(line)).map((line) => {
        const [, name, sent, cached] = line.match(/^ {2}(request \d|summary) +([\d,]+) tokens +([\d,]+) cached$/);
        return [name, `${cached} of ${sent}`];
      }));
      return [title, requests];
    }));
    const groups = lesson("caching").resources.find((block) => block.kind === "context").groups;
    const notes = (label) => groups.find((group) => group.label === label).rows.map(([, , note]) => note);
    const segmentsOf = (label, name) => groups.find((group) => group.label === label).rows.find(([row]) => row === name)[1];
    const stable = conversations["A stable system prompt"];
    const clock = conversations["The time at the top of the system prompt"];
    const compacts = conversations["A conversation that compacts"];
    assert.deepEqual(notes("A stable system prompt"), [stable["request 1"], stable["request 2"], stable["request 3"]]);
    assert.deepEqual(notes("A clock in the system prompt"), [clock["request 1"], clock["request 2"]]);
    assert.deepEqual(notes("A conversation that compacts"),
      [compacts.summary, compacts["request 5"], compacts["request 6"]]);
    // The compacting conversation asks for its summary in the prefix form, as the page says.
    assert.match(read("examples/55_prompt_cache.py"),
      /"A conversation that compacts", compact_at=[\d.]+, summarize_with_prefix=True/);
    // How requests are counted comes before the rows; the note under them says why the third starts at its summary
    // request, what that request resends, and that the prefix form is an option.
    const drawn = lesson("caching").resources.find((block) => block.kind === "context");
    assert.ok(groups.length === 3 && drawn.note.includes("summarize_with_prefix"));
    assert.ok(!drawn.text.join(" ").includes("summarize_with_prefix"));
    for (const requests of Object.values(conversations))
      assert.equal(Object.keys(requests).filter((name) => name.startsWith("request")).length, 6);
    // Two requests a question, a row for each request drawn, and only a few of each conversation's: the note
    // under the rows says why the third's rows start at its summary request.
    assert.match(drawn.text[1], new RegExp("in its three conversations, each question in two requests: one calls a " +
      "tool, one answers\\. A row is one request, and the figure draws a few of each conversation’s\\. "));
    assert.ok(!drawn.note.includes("each question in two requests"));
    assert.deepEqual(Object.keys(compacts).slice(0, 4).map((name) => compacts[name]),
      ["request 1", "request 2", "request 3", "request 4"].map((name) => stable[name]));
    // It names no row the figure leaves out: what the summary request repeats is said as the conversation up to the
    // first answer, which its bar draws.
    assert.match(drawn.note, new RegExp("^The third conversation’s first four requests are the first’s, so its rows " +
      "start where it compacts\\. Its summary request repeats the conversation up to the first answer, then adds an " +
      "instruction to summarize that question and answer: all but the instruction, " +
      // The example's own count, cached of sent: "1,606 of 1,788".
      `${compacts.summary.replace(" of ", " of its ")} tokens, comes from the cache\\.`));
    assert.doesNotMatch(drawn.note, /request 4/);
    // What it resends ends with the first question's answer: the next row, request 5, starts with the second question.
    const summaryParts = segmentsOf("A conversation that compacts", "Summary request").map(([, , tone]) => tone);
    assert.deepEqual(summaryParts.slice(2), ["user cached", "assistant cached", "tool cached", "assistant cached", "user"]);
    assert.deepEqual(segmentsOf("A conversation that compacts", "Request 5").slice(2, 4).map(([, , tone]) => tone),
      ["summary", "user"]);
    // The segment the note calls the instruction is named so on the Summary request's bar.
    assert.equal(segmentsOf("A conversation that compacts", "Summary request").at(-1)[0], "instruction");
    assert.deepEqual(Object.keys(compacts).slice(3, 5), ["request 4", "summary"]);
    // The specimen over the figure says first why a clock matters, in the words of the rule the next section gives,
    // then names the example and Ada, and shows the clock before the rows draw it; then the cache and the rule come
    // first, and how to read the rows stands apart, just above them.
    const [specimen] = lesson("caching").resources;
    assert.equal(specimen.kind, "specimen");
    // The prompt cache is named where the page first leans on it, and the second section only uses the name.
    assert.match(specimen.text, new RegExp("^A provider keeps \\*\\*the prompt cache\\*\\*, its store of what " +
      "earlier requests began with, and reads a request from it only as far as the request matches an earlier one, "));
    assert.ok(!drawn.text[0].includes("its store of") && drawn.text[0].includes("the prompt cache"));
    assert.match(specimen.text, /\. In examples\/55_prompt_cache\.py a report assistant helps Ada, who is preparing her /);
    assert.equal(drawn.text.length, 2);
    assert.match(drawn.text[1], /^Below, the report assistant answers the same three July questions from Ada/);
    // The bracket under a request spans what it read from the cache, not the part that differs.
    assert.match(drawn.text[1],
      new RegExp("The \\*\\*bracket under a request\\*\\* spans what it read from the cache, and the numbers beside it " +
        "are its cached tokens and all it sends\\."));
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
