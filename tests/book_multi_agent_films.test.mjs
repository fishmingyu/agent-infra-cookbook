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

test("Handoffs' trace plays examples/52_handoffs.py: each request's role, messages and call, and both answers", skip, () => {
  const out = run("52_handoffs");
  const film = events("handoffs").events;
  assert.deepEqual(film.filter(event => event.actor === "you").map(event => event.label),
    lines(out).filter(line => line.startsWith("you: ")).map(line => line.slice(5)));
  // Every request: the role that answers it, the tools it is offered and how many messages it carries.
  const requests = [...out.matchAll(/^ {2}request (\d+) {2}(\w+) +(\d+) messages {2}tools: (.+)$/gm)];
  const asked = film.filter(event => /^request #\d+ · /.test(event.label));
  assert.equal(asked.length, requests.length);
  asked.forEach((event, index) => {
    const [, n, role, count, tools] = requests[index];
    const [, number, named, offered] = event.label.match(/^request #(\d+) · (\w+) · (.+)$/);
    assert.deepEqual([number, named], [n, role]);
    assert.ok(event.counter.detail.endsWith(`· ${count} messages`), `${event.label}: ${event.counter.detail}`);
    for (const tool of offered.match(/\b[a-z]+_[a-z_]+\b/g)) assert.ok(tools.split(", ").includes(tool), `${role}: ${tool}`);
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

test("Agent Coordination's trace plays examples/22_coordination.py: drafts, publications, the refusal and the mail", skip, () => {
  const out = run("22_coordination");
  const film = labels("coordination");
  for (const worker of ["ada", "bo"]) {
    assert.ok(film.includes(`write_draft("report.md") → drafts/${worker}/report.md`), worker);
    assert.match(out, new RegExp(`^${worker} +write_draft report\\.md: in ${worker}'s own folder$`, "m"));
  }
  // Each publication names its task and the revision it starts from, as the example's do.
  const published = film.filter(label => label.startsWith("publish_task(")).map(label => {
    const [, task, base] = label.match(/^publish_task\("(\w+)", 1, "report", (\d), …\)$/);
    return `${task} from report revision ${base}`;
  });
  assert.deepEqual(published, [...out.matchAll(/publish_task (\w+ from report revision \d)/g)].map(match => match[1]));
  assert.ok(film.includes("ValueError: artifact conflict"));
  assert.match(out, /refused: artifact conflict: read the newer revision with read_artifact and merge it/);
  // After the refusal Bo reads the newer revision with his own tool, as the example's Bo does.
  assert.ok(film.includes('read_artifact("report") → revision 1 · intro'));
  assert.match(out, /^bo {3}read_artifact report: revision 1: Introduction: /m);
  // Bo's mail, sent through his own tool; Ada reads it twice, acknowledges it, and her inbox is empty.
  const [, to, text] = film.find(label => label.startsWith("send_mail(")).match(/^send_mail\("(\w+)", "(.+)"\)$/);
  assert.match(out, new RegExp(`^bo +send_mail ${to}: mail 1 from bo$`, "m"));
  assert.equal(lines(out).filter(line => line === `ada  read_mail: mail 1 from bo: ${text}`).length, 2);
  assert.ok(film.includes("read_mail() → mail 1 from bo · again → the same"));
  assert.ok(film.includes("ack_mail(1) → read_mail() → nothing"));
  assert.match(out, /^ada {2}ack_mail 1: mail 1 acknowledged\nada {2}read_mail: nothing$/m);
  // The board bar names each task by the board's own status, and both end completed, as the example's do.
  const statuses = new Set(["merge", "refuse", "unchecked"].flatMap(publish => events("coordination", { publish }).events
    .flatMap(event => event.bars.board.map(segment => segment.label.split(" ")[1]))));
  assert.deepEqual([...statuses].sort(), ["completed", "pending", "running"]);
  const board = events("coordination").events.at(-1).bars.board.map(segment => segment.label.split(" · ")[0]);
  assert.deepEqual(board, lines(out).filter(line => line.startsWith("task states: ")).at(-1).slice(13).split(", "));
});

test("Agent Teams' trace plays examples/53_agent_team.py: the refusal, the board's statuses, the note and the totals", skip, () => {
  const out = run("53_agent_team");
  const film = events("teams").events;
  // The refusal is the runtime's error, word for word.
  const refusal = film.find(event => event.kind === "call" && event.status === "error").label;
  assert.ok(refusal.endsWith(`refused: ${after(out, "checker  claim_task T3 refused: ")}`), refusal);
  // The board bar names each task by the board's own status, and ends as the example's task list does.
  const statuses = new Set(film.flatMap(event => event.bars.board.map(segment => segment.label.split(/ · | /)[1])));
  assert.deepEqual([...statuses].sort(), ["completed", "pending", "running"]);
  const end = film.at(-1).bars.board.map(segment => segment.label.replace(/ · /g, " "));
  const tasks = lines(out).filter(line => line.startsWith("tasks ")).at(-1).slice(9).split(" | ")
    .map(task => task.replace(/ r\d+$/, ""));
  assert.deepEqual(end, tasks);
  for (const [who, task] of [["drafter", "T1"], ["drafter", "T2"], ["checker", "T3"]]) {
    assert.ok(film.some(event => event.label === `claim_task("${task}") at revision 0 → 1` && event.tag === who), task);
    assert.match(out, new RegExp(`^${who} +claim_task ${task} at revision 0, now 1$`, "m"));
  }
  const note = opening(film.find(event => event.label.startsWith("send_message(")).label.match(/, "(.+)"\)$/)[1]);
  assert.ok(after(out, "mail     drafter -> checker (woke it): ").startsWith(note), note);
  const totals = film.find(event => event.label.startsWith("publish_task T3 · ")).label.slice(18);
  assert.equal(totals.toLowerCase(), after(out, "published totals: ").toLowerCase());
  const heard = film.find(event => event.label.startsWith("[Teammate idle] checker: ")).label.slice(25);
  assert.ok(after(out, "checker idle: Totals").startsWith(heard.slice(6)), heard);
  // Each idle notice wakes the lead, and what the lead says first in that run is what the example prints under it.
  const answered = lines(out).filter(line => line.startsWith("  lead: ")).map(line => line.slice(8));
  const woken = film.flatMap((event, at) => /’s run ends → idle/.test(event.label) ? [at] : [])
    .map(at => film.slice(at + 1).find(event => event.tag === "lead" && ["model", "tool"].includes(event.actor)))
    .map(event => event.label.split(" · ")[0]);
  assert.deepEqual(woken, answered);
  assert.equal(answered.filter(answer => answer === "Waiting for the team.").length, 2);
  assert.ok(after(out, "lead: ").startsWith(opening(film.at(-1).label)));
});

test("Plans & Verification's trace plays examples/18_planning.py: reads, refusal, revision, history and answer", skip, () => {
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
  const history = film.at(-1).bars.history.map(segment => segment.label.replace(/ r\d+ /, " "));
  assert.deepEqual(history, after(out, "verification history: ").split(", "));
  assert.match(film.at(-1).counter.detail, new RegExp(`^revisions ${after(out, "revisions: ")} / 3`));
  assert.equal(film.at(-1).label, after(out, "answer: "));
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
  assert.ok(again > film.findIndex(event => event.label === "worker process exits") && again < resolved);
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
  const asked = film.filter(event => /^request #\d+ · /.test(event.label)).map(event => event.label.replace(/^request #\d+ · /, ""));
  assert.deepEqual(asked, after(out, "request order: ").split(" -> "));
  const inputs = film.filter(event => event.label.startsWith("enqueue(")).map(event => event.label.match(/^enqueue\("(\w+)"/)[1]);
  assert.deepEqual(inputs, after(out, "input receipts: ").split(", "));
  assert.ok(film.some(event => event.label.includes("0 requests")));
  assert.equal(after(out, "requests before reopen: "), "0");
  assert.equal(film.findLast(event => event.actor === "model").label, after(out, "answer: "));
  assert.ok(film.at(-1).label.endsWith(`→ ${after(out, "idle activation: ")}`));
});

test("Always-On Agents' trace plays examples/57_always_on.py: each turn, what woke it, its answer and the webhook", skip, () => {
  const out = run("57_always_on");
  const film = events("always-on").events;
  const turns = film.filter(event => / step\(\) → turn \d+ · woken by /.test(event.label)).map(event => {
    const [, turn, woken] = event.label.match(/turn (\d+) · woken by (\w+)$/);
    const index = film.indexOf(event);
    const answer = film.slice(index).find(each => each.actor === "model" && each.seen).label;
    return `turn ${turn}, woken by ${woken}: ${answer}`;
  });
  assert.deepEqual(turns, lines(out).filter(line => line.startsWith("  turn ")).map(line => line.trim()));
  // The webhook's receipt, as the example puts it.
  const [, vendor, category, amount] = source("57_always_on").match(/WEBHOOK = \("(.+)", "(\w+)", ([\d.]+)\)/);
  assert.ok(film.some(event => event.label === `put("receipts", "Receipt from ${vendor}: ${category} ${Number(amount).toFixed(2)} EUR.")`));
  assert.match(film[0].label, /every=3600\) · next tick 09:00$/);
  assert.match(out, /^08:00 asleep; the first tick is at 09:00$/m);
});
