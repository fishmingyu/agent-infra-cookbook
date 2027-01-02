// The Run trace of each multi-agent and long-running lesson plays its example. Each test here runs the example for
// real and holds the film to it wherever the two share words: the task, the tool calls and their arguments, the
// errors the runtime raises, the statuses it gives, the order things happen in and the answer. A film may play a
// setting the example does not run; only the setting the example runs is compared, unless a test says otherwise.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { events } from "../book/learn/films.mjs";

const root = new URL("../", import.meta.url);
const printed = new Map();
// What an example prints, run once per file; null where no Python is found.
function run(module) {
  if (!printed.has(module)) {
    try {
      printed.set(module, execFileSync(process.env.PYTHON ?? "python3", ["-m", `examples.${module}`],
        { cwd: root, encoding: "utf8", timeout: 60000 }));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      printed.set(module, null);
    }
  }
  return printed.get(module);
}
const skip = { skip: run("10_subagents") === null };
const source = module => readFileSync(new URL(`examples/${module}.py`, root), "utf8");
const lines = text => text.split("\n").filter(Boolean);
// The text after a printed line's prefix, for the first line that starts with it.
const after = (text, prefix) => {
  const line = lines(text).find(each => each.startsWith(prefix));
  assert.ok(line !== undefined, `no line starts with ${prefix}`);
  return line.slice(prefix.length);
};
const labels = (id, settings) => events(id, settings).events.map(event => event.label);
const find = (id, pattern, settings) => {
  const event = events(id, settings).events.find(each => pattern.test(each.label));
  assert.ok(event, `${id}: no event matches ${pattern}`);
  return event;
};
// The film's words for something the example prints, with the film's ellipsis taken as "and the rest".
const opening = label => label.replace(/\s*….*$/, "");

test("Subagents' trace plays examples/10_subagents.py: its question, waits, notice, refusal, answer and where each history is kept", skip, () => {
  const out = run("10_subagents");
  const film = events("subagents").events;
  assert.equal(film[0].label, after(out, "you: "));
  // Both children answer as the example's do, agent-1 first; the parent waits for agent-2 only.
  for (const [id, answer] of [["agent-1", "httpx: BSD-3-Clause"], ["agent-2", "requests: Apache-2.0"]]) {
    assert.ok(out.includes(`(${id} completed: ${answer})`), answer);
    assert.ok(film.some(event => event.label.endsWith(`· ${answer}`) && event.tag.replace("⁠", "") === id), answer);
  }
  assert.ok(labels("subagents").includes('tool_calls · wait_agent("agent-2")'));
  assert.match(out, /^ {2}wait_agent\(\{"id": "agent-2"/m);
  // agent-1 stopped unwaited: it reaches the parent as a notice before the next request.
  assert.ok(labels("subagents").includes("inbox → [Subagent finished] agent-1"));
  assert.match(out, /notice before the next request: \[Subagent finished\] \{"id": "agent-1"/);
  // The parent's last request carries every entry of its history but the answer.
  const history = after(out, "parent's history: ").split(", ");
  assert.equal(find("subagents", /^request #3/).label, `request #3 → parent · ${history.length - 1} messages`);
  // The answer is the last thing the reader of the program sees; the last phase then says where each history is kept.
  assert.equal(film.findLast(event => event.seen).label, after(out, "assistant: "));
  for (const id of ["agent-1", "agent-2"]) {
    const roles = after(out, `${id}: `).split("; its history: ")[1];
    const kept = film.find(event => event.tag?.replace("⁠", "") === id && event.label.startsWith("its history · "));
    assert.equal(kept?.label, `its history · ${roles}`, id);
  }
  const counts = {};
  for (const role of history) counts[role] = (counts[role] ?? 0) + 1;
  assert.equal(find("subagents", /^parent’s history · /).label,
    `parent’s history · ${Object.entries(counts).map(([role, n]) => `${n} ${role}`).join(", ")}`);
  assert.equal(after(out, "license text in the parent's history: "), "False");
  // With max_running = 1 the second spawn is refused with the runtime's words.
  const refused = find("subagents", /^ValueError/, { maxRunning: 1 }).label.replace("ValueError: ", "");
  assert.ok(after(out, "  the second spawn is refused: ").startsWith(refused), refused);
});

test("Agent Swarm's trace plays examples/51_agent_swarm.py: start and finish order, rows, cost and answer", skip, () => {
  const out = run("51_agent_swarm");
  const film = events("swarm").events;
  assert.equal(film[0].label, after(out, "you: "));
  // The clerks start, and stop, in the order the example's do.
  const said = lines(out).filter(line => /^\w+: (started|completed|failed)$/.test(line));
  const played = film.map(event => event.label.match(/→ start (\w+)$/)?.[1] && `${event.label.match(/→ start (\w+)$/)[1]}: started`
    || event.label.match(/^(\w+) completed at/)?.[1] && `${event.label.match(/^(\w+) completed at/)[1]}: completed`
    || event.label.match(/^(\w+): MaxTurnsExceeded/)?.[1] && `${event.label.match(/^(\w+): MaxTurnsExceeded/)[1]}: failed`)
    .filter(Boolean);
  assert.deepEqual(played, said);
  // Each completed clerk's total is its row of the example's table, and the failure is the table's error row.
  for (const event of film.filter(each => / completed at t=\d+ · /.test(each.label))) {
    const [, item, amount] = event.label.match(/^(\w+) completed at t=\d+ · (.+)$/);
    assert.match(out, new RegExp(`^\\[\\d\\] ${item}: \\d+ receipts, ${amount.replace(".", "\\.")}$`, "m"));
  }
  const error = film.find(event => event.label.startsWith("[4] hardware")).label;
  assert.ok(lines(out).some(line => line.startsWith(error)), error);
  assert.match(film.at(-1).note, /2 parent requests and 12 clerk requests/);
  assert.match(out, /^model requests: parent 2, clerks 12, at most 3 at a time$/m);
  assert.equal(film.at(-1).label, after(out, "answer: "));
});

test("Handoffs' trace plays examples/52_handoffs.py: each request's agent, messages, call and answer", skip, () => {
  const out = run("52_handoffs");
  const film = events("handoffs").events;
  assert.deepEqual(film.filter(event => event.actor === "you").map(event => event.label),
    lines(out).filter(line => line.startsWith("you: ")).map(line => line.slice(5)));
  // Every request: the agent that answers it, the tools it is offered and how many messages it carries.
  const requests = [...out.matchAll(/^ {2}request (\d+) {2}(\w+) +(\d+) messages {2}tools: (.+)$/gm)];
  const asked = film.filter(event => /^request #\d+ · /.test(event.label));
  assert.equal(asked.length, requests.length);
  asked.forEach((event, index) => {
    const [, n, agent, count, tools] = requests[index];
    const [, number, named, offered] = event.label.match(/^request #(\d+) · (\w+) · (.+)$/);
    assert.deepEqual([number, named], [n, agent]);
    assert.ok(event.counter.detail.endsWith(`· ${count} messages`), `${event.label}: ${event.counter.detail}`);
    for (const tool of offered.match(/\b[a-z]+_[a-z_]+\b/g))
      assert.ok(tools.split(", ").includes(tool), `${agent}: ${tool}`);
  });
  // The calls the model makes, in order.
  assert.deepEqual(film.filter(event => event.label.startsWith("tool_calls · ")).map(event => event.label.slice(13)),
    [...out.matchAll(/^ {13}calls (\w+)$/gm)].map(match => match[1]));
  const policy = find("handoffs", /^read_policy\(/).label;
  assert.match(source("52_handoffs"), /read_policy\(topic: str\)/);
  assert.ok(out.includes(opening(policy.split(" → ")[1])), policy);
  const answers = film.filter(event => event.actor === "model" && event.seen).map(event => opening(event.label));
  const said = lines(out).filter(line => line.startsWith("answer: ")).map(line => line.slice(8));
  assert.equal(answers.length, said.length);
  answers.forEach((answer, index) => assert.ok(said[index].startsWith(answer), `${answer} | ${said[index]}`));
});

test("Shared State's trace plays examples/22_coordination.py: each read and write, file and Board", skip, () => {
  // The film says "the travel line" for the line the example prints.
  const said = { travel: "Travel: 3 receipts, 898.20 EUR", meals: "Meals: 4 receipts, 171.60 EUR" };
  const inFull = label => label.replace(/the (travel|meals) line/g, (_, clerk) => said[clerk]);
  const parts = run("22_coordination").split(/^\d\. .+$/m).slice(1);
  for (const [n, keeper] of ["file", "board"].entries()) {
    const film = events("coordination", { keeper }).events;
    // A clerk's calls in the example's order, under the tools' names, each with the revision it names and what came of
    // it. What came of a write on the Board is the next event that saves it or refuses it.
    const made = film.filter(event => event.tool).map(event => {
      const [, from] = event.label.match(/base_revision=(\d)/) ?? [];
      const later = film.slice(film.indexOf(event) + 1);
      const came = from === undefined ? event.label.split(" → ")[1]
        : later.find(({ label }) => /^(saved as|artifact conflict)/.test(label)).label;
      return { clerk: event.tag, call: event.tool + (from === undefined ? "" : ` from revision ${from}`),
        status: event.status, came: inFull(came.split(" · ")[0]) };
    });
    const printed = [...parts[n].matchAll(/^ {2}(travel|meals) +([^:]+): (refused: )?(.+)$/gm)]
      .map(([, clerk, call, refused, came]) => ({ clerk, call, status: refused ? "error" : "completed", came }));
    assert.equal(made.length, printed.length, keeper);
    made.forEach(({ came, ...call }, index) => {
      const { came: told, ...rest } = printed[index];
      assert.deepEqual(call, rest);
      if (came.endsWith("…")) assert.ok(told.startsWith(opening(came)), `${came} | ${told}`);
      else assert.equal(came, told);
    });
    // The report the app reads at the end.
    assert.ok(parts[n].includes(`\n  ${inFull(film.at(-1).label)}\n`), film.at(-1).label);
  }
});

test("Agent Teams' trace plays examples/53_agent_team.py: the refusal, statuses, message and totals", skip, () => {
  const out = run("53_agent_team");
  const film = events("teams").events;
  // The refusal is the runtime's error, word for word.
  const refusal = film.find(event => event.kind === "call" && event.status === "error").label;
  assert.ok(refusal.endsWith(`refused: ${after(out, "checker  claim_task T3 refused: ")}`), refusal);
  // The shared list's bar names each task by the Board's own status, and it is the example's list after each change.
  const statuses = new Set(film.flatMap(event => event.bars.board.map(segment => segment.label.split(/ · | /)[1])));
  assert.deepEqual([...statuses].sort(), ["completed", "pending", "running"]);
  const drawn = film.filter(event => ["claim_task", "publish_task"].includes(event.tool) && event.status !== "error")
    .map(event => event.bars.board.map(segment => segment.label.replace(/ · /g, " ")).join(" | "));
  assert.deepEqual(drawn, lines(out).filter(line => line.startsWith("list ")).map(line => line.slice(9)));
  // Each claim and each result is a line the example prints, by the member that sends the call and in the same order.
  const printedCalls = lines(out).filter(line => /^\w+ +(claim|publish)_task /.test(line))
    .map(line => line.replace(/ +/, " ").replace(/(claim_task) (T\d)/, '$1("$2")'));
  assert.deepEqual(film.filter(event => ["claim_task", "publish_task"].includes(event.tool))
    .map(event => `${event.tag} ${event.label}`), printedCalls);
  // The message is the drafter's, and it wakes the checker.
  const sent = film.findIndex(event => event.label.startsWith("send_message("));
  const note = opening(film[sent].label.match(/^send_message\("checker", "(.+)"\)$/)[1]);
  assert.ok(after(out, "checker  woken by drafter: ").startsWith(note), note);
  assert.ok(film.findIndex(event => event.label.startsWith("the message wakes the checker")) > sent);
  // Each run that ends brings the lead a notice with the teammate's answer, which starts the lead's next run. What the
  // lead does first in that run is what the example prints under the notice.
  const ended = film.flatMap((event, at) => /’s run ends → idle/.test(event.label) ? [at] : []);
  const heard = lines(out).filter(line => /^\w+ idle: /.test(line));
  assert.deepEqual(ended.map(at => `${film[at].tag} idle: ${film[at].note.match(/^Its answer: “(.+?)”/)[1]}`), heard);
  const answered = lines(out).filter(line => line.startsWith("  lead: ")).map(line => line.slice(8));
  const did = ended.map(at => film.slice(at + 1).find(event => event.tag === "lead").label.split(" · ")[0]);
  assert.deepEqual(did.map(label => label.replace(/^(\w+) × 2$/, "$1, $1")), answered);
  assert.equal(answered.filter(answer => answer === "Waiting for the team.").length, 2);
  // What Ada reads is the lead's answer, its middle left out.
  const [opens, closes] = film.at(-1).label.split(" … ");
  assert.ok(after(out, "lead: ").startsWith(opens) && after(out, "lead: ").endsWith(closes), film.at(-1).label);
});

test("Checked Steps' trace plays examples/18_planning.py: reads, refusal, changed step, history and answer", skip, () => {
  const out = run("18_planning");
  const film = events("planning").events;
  assert.ok(source("18_planning").includes(`"${film[0].label}"`), film[0].label);
  const fetched = film.filter(event => event.label.startsWith("fetch(")).map(event => event.label.split(" → ")[1]);
  const read = lines(out).filter(line => /^run_step [ab]: /.test(line)).map(line => line.match(/(through \S+),/)[1]);
  assert.deepEqual(fetched, read);
  const refused = film.find(event => event.label.startsWith("ValueError: ")).label.slice(12);
  assert.equal(after(out, "run_step compare: refused: "), refused);
  assert.ok(film.some(event => event.label.startsWith("invalidated [a, compare]")));
  assert.equal(after(out, "revise_step a: "), "invalidated a, compare");
  const compared = film.findLast(event => event.label.startsWith("compare(ids=")).label.split(" → ")[1];
  assert.ok(after(out, "run_step compare: verified, ") === compared, compared);
  // plan.history, as the film's second bar ends, is the example's verification history.
  const history = film.at(-1).bars.history.map(segment => segment.label);
  assert.deepEqual(history, after(out, "verification history: ").split(", "));
  assert.match(film.at(-1).counter.detail, new RegExp(`^changes ${after(out, "revisions: ")} / 3`));
  assert.equal(film.at(-1).label, after(out, "answer: "));
});

// The run Plan Mode's trace plays when it starts in build mode: the example's rule, its tools and its module, and a
// model that edits both functions.
const CARELESS = `import contextlib, io, json, runpy, tempfile
from pathlib import Path
from agent import Agent, ScriptedClient, file_tools
from examples._offline import sequence_chat
with contextlib.redirect_stdout(io.StringIO()):
    example = runpy.run_module("examples.72_plan_mode")
path = {"path": "report_export.py"}
steps = [[("read_file", path)], [("edit_file", example["FIX"]),
         ("edit_file", {**path, "old_text": "return expenses[1:]", "new_text": "return expenses"})], "Done."]
with tempfile.TemporaryDirectory() as directory:
    workspace = Path(directory).resolve()
    (workspace / "report_export.py").write_text(example["EXPORT"])
    tools = file_tools(workspace, writable=True)
    agent = Agent(model="offline", tools=tools, hooks=[example["plan_mode"](tools)],
                  client=ScriptedClient(sequence_chat(steps)), compact_at=None)
    run = agent.run("Plan the fix.", context={"mode": "build", "workspace": workspace})
    print(json.dumps({"results": [m["content"] for m in run.messages if m["role"] == "tool"],
                      "files": [p.name for p in workspace.iterdir()],
                      "module": (workspace / "report_export.py").read_text()}))`;

test("Plan Mode's trace plays examples/72_plan_mode.py: each call, its verdict, the plan and both answers", skip, () => {
  const out = run("72_plan_mode");
  const code = source("72_plan_mode");
  const film = events("plan-mode").events;
  // Each run opens with the example's task, and the app starts the two in the modes the example gives them.
  const tasks = [...code.matchAll(/\("(plan|build)", "(.+)"\)/g)].map(([, mode, task]) => [mode, task]);
  assert.equal(tasks.length, 2);
  for (const [mode, task] of tasks) {
    const at = film.findIndex(event => event.actor === "you" && event.label === task);
    assert.ok(at >= 0 && film[at + 1].label === `agent.run(task, context={"mode": "${mode}", …})`, task);
  }
  // The calls the model makes, in the example's order, and after each what the rule said of it: the tool ran, or the
  // refusal in the runtime's words.
  const ruled = lines(out).map(line => line.match(/^(plan|build) +(\w+_file) (\S+): (.+)$/)).filter(Boolean);
  const calls = film.flatMap((event, n) => event.label.startsWith("tool_calls · ") ? [n] : []);
  assert.equal(calls.length, ruled.length);
  ruled.forEach(([, mode, tool, path, verdict], n) => {
    const [asked, answered] = [film[calls[n]], film[calls[n] + 1]];
    assert.ok(asked.label.startsWith(`tool_calls · ${tool}("${path}"`), asked.label);
    assert.equal(asked.counter.value, `${mode} mode`);
    assert.deepEqual([answered.kind, answered.tool, answered.status],
      ["call", tool, verdict === "allowed" ? "completed" : "error"], asked.label);
    if (verdict !== "allowed") assert.equal(answered.label.toLowerCase(), verdict);
  });
  assert.equal(film.at(-1).counter.detail, `calls allowed ${ruled.filter(([, , , , said]) => said === "allowed").length
    } · refused ${ruled.filter(([, , , , said]) => said !== "allowed").length}`);
  // plan.md's two lines stand from the write on, and only total() has changed at the end.
  const wrote = film.findIndex(event => event.label.startsWith("write_file → "));
  assert.ok(film.every((event, n) => event.bars.plan.length === (n < wrote ? 0 : 2)));
  assert.match(out, /^ {2}1\. total\(\) .*sum every expense\.\n {2}2\. Leave reminders\(\) as it is/m);
  assert.deepEqual(film.at(-1).bars.code.map(segment => segment.label), ["total() changed", "reminders()"]);
  // The person approves between the two runs, and both answers are the example's.
  const approved = film.findIndex(event => event.kind === "approval");
  assert.ok(approved > wrote && film[approved + 1].label === tasks[1][1]);
  assert.deepEqual(film.filter(event => event.actor === "model" && !event.label.startsWith("tool_calls")).map(event =>
    event.label), lines(out).filter(line => /^(plan|build) +answer: /.test(line)).map(line => line.split("answer: ")[1]));
  // Started in build mode, the same rule lets both edits through: reminders() changes too, and nobody wrote a plan.
  const { results, files, module } = JSON.parse(execFileSync(process.env.PYTHON ?? "python3", ["-c", CARELESS],
    { cwd: root, encoding: "utf8", timeout: 60000 }));
  const careless = events("plan-mode", { first: "build" }).events;
  assert.deepEqual(careless.filter(event => event.label.startsWith("edit_file → ")).map(event =>
    `Edited report_export.py: ${event.label.slice(12)}.`), results.slice(1));
  assert.deepEqual(files, ["report_export.py"]);
  assert.match(module, /expense in expenses\)\n[\s\S]*\n {4}return expenses\n$/);
  assert.deepEqual(careless.at(-1).bars.code.map(segment => segment.label), ["total() changed", "reminders() changed"]);
  assert.deepEqual(careless.at(-1).bars.plan, []);
});

test("Durable Execution's trace plays examples/16_durable.py: one order, then one or two attempts", skip, () => {
  const out = run("16_durable");
  const code = source("16_durable");
  const submitted = labels("durable")[0].match(/^submit\("([\w-]+)", "(.+)"\)$/);
  assert.ok(code.includes(`submit('${submitted[1]}', '${submitted[2]}')`), submitted[0]);
  assert.ok(code.includes("os._exit(17)") && labels("durable").some(label => label.includes("os._exit(17)")));
  // Not replay-safe: the effect is unknown and nothing runs again. Replay-safe with a key: attempt 2, one order.
  for (const [setting, policy] of [["never", "unsafe"], ["keyed", "safe"]]) {
    const film = events("durable", { replay: setting }).events;
    const [, answer, effects, attempts] = out.match(new RegExp(`^${policy} recovery: (.+) effects=(\\d+); attempts=(\\d+)$`, "m"));
    assert.equal(film.findLast(event => event.actor === "model").label, `"${answer}"`);
    assert.equal(film.at(-1).counter.value, `${effects} order`);
    assert.match(film.at(-1).counter.detail, new RegExp(`· attempts ${attempts} ·`));
  }
  assert.ok(labels("durable").includes('submit("job-41", …) → status "pending"'));
  assert.match(out, /^duplicate submission: inputs=1; no new execution$/m);
});

test("Durable Approvals' trace plays examples/21_approvals.py: two orders, Kim's decision and a second pause", skip, () => {
  const out = run("21_approvals");
  const code = source("21_approvals");
  const film = events("approvals").events;
  const submitted = film[0].label.match(/^submit\("([\w-]+)", "(.+)"\)$/);
  assert.ok(code.includes(`submit('${submitted[1]}', '${submitted[2]}')`), submitted[0]);
  const orders = film[1].label.match(/order-\d+/g);
  assert.deepEqual(orders, [...code.match(/ORDERS = \[(.+)\]/)[1].matchAll(/'(order-\d+)'/g)].map(match => match[1]));
  // The first worker pauses at the first order and spends no attempt.
  const paused = lines(out).filter(line => line.startsWith("paused: "));
  assert.equal(paused[0], `paused: ${orders[0]} waits for a decision; attempts: ${orders[0]} 0, ${orders[1]} 0`);
  assert.ok(film.some(event => event.label === `pending_approvals → [a1 · record_order ${orders[0]}]`));
  // The next process resumes before Kim has decided, and pauses again at the same order with no attempt spent; only
  // after her decision does it resume once more.
  assert.equal(paused[1], paused[0]);
  assert.ok(out.indexOf(paused[0], out.indexOf("orders recorded:")) < out.indexOf("approved: "));
  const again = film.findIndex(event => event.label === "raise Paused · attempts still 0");
  const resolved = film.findIndex(event => event.label.startsWith("resolve(a1, approved=True"));
  assert.ok(again > film.findIndex(event => event.label === "Process A exits") && again < resolved);
  assert.ok(film.slice(resolved).some(event => event.label === "resume · recovery finishes batch b1"));
  // Kim approves it; it runs once, and the second order waits for a decision of its own.
  const actor = film[resolved].label.match(/actor="(\w+)"/)[1];
  assert.equal(after(out, "approved: "), `${orders[0]}, by ${actor}`);
  assert.ok(film.some(event => event.label === `record_order("${orders[0]}") · committed`));
  assert.equal(after(out, "orders recorded: order"), orders[0].slice(5));
  assert.equal(film.at(-1).label, "raise Paused · pending_approvals → [a2]");
  assert.equal(film.at(-1).bars.approvals.at(-1).order, orders[1]);
  assert.equal(paused.at(-1), `paused: ${orders[1]} waits for a decision; attempts: ${orders[0]} 1, ${orders[1]} 0`);
  assert.equal(paused.length, 3);
  assert.match(film.at(-1).counter.detail, /orders 1$/);
});

test("Steering's trace plays examples/38_interactive_inputs.py: the inputs, the order of requests and the answer", skip, () => {
  const out = run("38_interactive_inputs");
  const film = events("steering").events;
  // The example's sources say only A and B, so the trace has the words of the lesson's figure, and the two are compared
  // by which input each request brings. Both are asked the same first.
  const asked = film.filter(event => /^request #\d+ · /.test(event.label)).map(event => event.label.replace(/^request #\d+ · /, ""));
  const typed = film.filter(event => event.label.startsWith("enqueue(")).map(event => event.label.match(/^enqueue\("(\w+)", "([^"]+)"/).slice(1));
  const order = after(out, "request order: ").split(" -> ");
  assert.equal(asked[0], order[0]);
  assert.deepEqual(asked.slice(1), typed.map(([, text]) => text));
  assert.deepEqual(typed.map(([id]) => id), order.slice(1).map(text =>
    source("38_interactive_inputs").match(new RegExp(`enqueue\\('(\\w+)', '${text}'`))[1]));
  // The trace starts at request 1: the example's stop before it, and the first input it saved, are its chapter's.
  assert.deepEqual(["root", ...typed.map(([id]) => id)], after(out, "input receipts: ").split(", "));
  assert.equal(after(out, "requests before reopen: "), "0");
  assert.match(film[0].label, /^request #1 · /);
  // The run returns the answer to the last input: in the example the summary that `Summarize the answer` asks for.
  const last = film.findLastIndex(event => event.actor === "model");
  assert.ok(film[last - 1].label.endsWith(` · ${typed.at(-1)[1]}`));
  assert.ok(order.at(-1).startsWith("Summarize") && after(out, "answer: ").startsWith("Summary: "));
  // No input waits at the end, so a run started again finds nothing to do.
  assert.ok(film.at(-1).label.endsWith("nothing waits · run ends"));
  assert.equal(after(out, "idle activation: "), "None");
});

test("Always-On Agents' trace plays examples/57_always_on.py: each run, what woke it, its answer and the webhook", skip, () => {
  const out = run("57_always_on");
  const film = events("always-on").events;
  const runs = film.filter(event => / step\(\) → run \d+ · woken by /.test(event.label)).map(event => {
    const [, number, woken] = event.label.match(/run (\d+) · woken by (\w+)$/);
    const index = film.indexOf(event);
    const answer = film.slice(index).find(each => each.actor === "model" && each.seen).label;
    return `run ${number}, woken by ${woken}: ${answer}`;
  });
  assert.deepEqual(runs, lines(out).filter(line => line.startsWith("  run ")).map(line => line.trim()));
  // The webhook's receipt, as the example puts it, and the receipts that lie in the folder.
  const [, receipt] = source("57_always_on").match(/^WEBHOOK = "(.+)"$/m);
  const put = film.find(event => event.label === `put("webhook", "Receipt from ${receipt}.")`);
  assert.ok(put && out.includes(`  ${put.counter.value} a webhook brings a fourth receipt; it waits for the next run`));
  const inFolder = Number(out.match(/^08:00 receipts in the folder: (\d+), filed: 0; the first tick is at 09:00$/m)[1]);
  assert.ok(film.some(event => event.label === `read_folder() → ${inFolder} receipts`));
  assert.match(film[0].label, /every=3600\) · next tick 09:00$/);
});
