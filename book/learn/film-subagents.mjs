import { plural, recorder } from "./film-kit.mjs";

const SUBAGENTS_CODE = [
  "def spawn(agent, task):  # the spawn_agent tool",
  "    if running >= self.max_running: raise ValueError",
  "    start(agent.run, task, session=JSONSession())",
  "def wait(id):  # wait_agent: blocks until it stops",
  "    deliver(child); return child.report()",
  "def finished():  # the parent's inbox",
  "    return [notice(c) for c in stopped_unreported]",
];

// Reading httpx's licence takes 2 units, reading requests' takes 3, and the parent's comparison takes 2.
const READS = [
  { id: "agent-1", read: "read httpx", time: 2, answer: "httpx: BSD-3-Clause" },
  { id: "agent-2", read: "read requests", time: 3, answer: "requests: Apache-2.0" },
];
const COMPARE = 2;
// A word joiner after the hyphen keeps "agent-1" on one line in its chip.
const chip = (id) => id.replace("-", "-⁠");

function subagentsFilm({ maxRunning = 2 } = {}) {
  let t = 0;
  let requests = 0;
  let messages = 0;
  const ends = {};
  const running = new Set();
  const reported = new Set();
  const parent = [];
  const lanes = { "agent-1": [], "agent-2": [] };
  const f = recorder(() => ({
    value: `t = ${t}`,
    label: "illustrative time units",
    detail: `${running.size} of ${maxRunning} running · ${reported.size} reported`,
  }));
  f.bars.parent = parent;
  f.bars.one = lanes["agent-1"];
  f.bars.two = lanes["agent-2"];

  const request = (note) => {
    requests += 1;
    f.event("loop", `request #${requests} → parent · ${plural(messages, "message")}`, note);
  };
  const inbox = (note) => f.event("loop", "inbox → finished() → []", note, { line: 5 });
  const commit = (results, note) => {
    messages += results + 1;
    f.event("session", `commit · assistant + ${plural(results, "result")}`, note, { size: `+${results + 1} msgs` });
  };
  // A child starts on its own thread; its lane shows the read in flight until it stops.
  const spawn = (child, note) => {
    running.add(child.id);
    const lane = lanes[child.id];
    if (t > 0) lane.push(f.segment("reserve", "not started", t));
    lane.push(f.segment("tool", child.read, child.time, { pending: true }));
    ends[child.id] = t + child.time;
    f.event("runtime", `${running.size - 1} running < ${maxRunning} → start ${child.id}`, note, { tag: "spawn", line: 2 });
  };
  const finish = (child, note) => {
    t = ends[child.id];
    running.delete(child.id);
    delete lanes[child.id].at(-1).pending;
    f.event("tool", `completed at t=${t} · ${child.answer}`, note, { tag: chip(child.id) });
  };
  // The parent's lane shows its wait from the moment it asks.
  const waitFor = (child) => parent.push(f.segment("reserve", `wait ${child.id}`, ends[child.id] - t, { pending: true }));
  const delivered = (child, note) => {
    delete parent.at(-1).pending;
    reported.add(child.id);
    f.event("runtime", `wait_agent → ${child.id} completed · reported`, note, { tag: "wait", line: 4 });
  };

  f.phase("You ask", "The parent's model decides how to split the work. The reads are independent; the comparison needs both.");
  messages = 1;
  f.event("you", "Compare the licences of httpx and requests.", "One question, two sources to read, one comparison at the end.", {
    size: "+1 msg",
    seen: true,
  });

  const [a, b] = READS;
  if (maxRunning === 1) {
    f.phase("One slot", "max_running caps the children running at once. The second spawn fails as a tool error the model can read.");
    request("The parent's tools are spawn_agent, wait_agent and cancel_agent.");
    f.event("model", "tool_calls · spawn_agent ×2", "Two reads in one response. Each task names its source, since a child sees only its task.", {
      tag: "parent",
      line: 0,
    });
    spawn(a, "A thread with an empty JSONSession: the child sees its task and none of the parent's history.");
    f.event("error", "ValueError: 1 subagents are already running", "Refused before any thread starts. The model reads: wait for or cancel one first.", {
      tag: "spawn",
      line: 1,
    });
    commit(2, "The batch is recorded whole: one id, one error. Only agent-1 exists.");

    f.phase("Wait, then start B", "The second read starts only when the slot frees up, at t=2. One slot turns parallel reads into a queue.");
    inbox("The loop reads the inbox before every request. No child has stopped yet.");
    request("History shows one running child and one refused spawn.");
    waitFor(a);
    f.event("model", "tool_calls · wait_agent, spawn_agent", 'wait_agent("agent-1") first. The calls run in order, so the spawn waits for the wait.', {
      tag: "parent",
      line: 3,
    });
    finish(a, "The only running child stops, which frees the slot.");
    delivered(a, "wait_agent returns the answer and marks agent-1 reported, so no notice will repeat it.");
    spawn(b, "Now no child runs, so the spawn that failed at t=0 succeeds at t=2.");
    commit(2, "One answer and one new id enter history together.");

    f.phase("Wait for B", "The read of requests runs alone from t=2 to t=5. Nothing else can use the time.");
    inbox("agent-2 is still running, so there is nothing to report.");
    request("The model has httpx's licence and waits for the other.");
    waitFor(b);
    f.event("model", 'tool_calls · wait_agent("agent-2")', "Nothing else can run until this read ends.", { tag: "parent", line: 3 });
    finish(b, "The second read ends three units after it started.");
    delivered(b, "Both children are reported, each exactly once, both by wait_agent.");
    commit(1, "Both answers are now in the parent's history.");
  } else {
    f.phase("Spawn both", "spawn_agent returns at once with an id. Both children work while the parent's run goes on.");
    request("The parent's tools are spawn_agent, wait_agent and cancel_agent.");
    f.event("model", "tool_calls · spawn_agent ×2", "Two reads in one response. Each task names its source, since a child sees only its task.", {
      tag: "parent",
      line: 0,
    });
    spawn(a, "A thread with an empty JSONSession: the child sees its task and none of the parent's history.");
    spawn(b, `${maxRunning > 2 ? "Two of four slots are now used." : "Both slots are now used."} The two reads overlap from t=0.`);
    commit(2, 'Both results read {"status": "running"}. The batch is recorded while the children work.');
    if (maxRunning > 2) {
      f.event("runtime", "spawn the comparison now · it has no inputs", "Two slots are free, but the comparison needs both answers. No slot can start it before t=3.", {
        tag: "spawn",
        line: 0,
        skipped: true,
      });
    }

    f.phase("Wait for agent-2", "The parent waits for one child. The other stops unwaited and is kept until the parent can be told.");
    inbox("The loop reads the inbox before every request. At t=0 no child has stopped.");
    request("History holds both ids. Neither answer exists yet.");
    waitFor(b);
    f.event("model", 'tool_calls · wait_agent("agent-2")', "One wait is enough: a child that stops unwaited is reported before the next request.", {
      tag: "parent",
      line: 3,
    });
    finish(a, "It stops while the parent waits for agent-2. Its record is kept; the parent has not been told.");
    finish(b, "The slower read ends. It sets the earliest time the comparison can start.");
    delivered(b, "wait_agent returns the answer and marks agent-2 reported, so no notice will repeat it.");
    commit(1, "One answer is in history. agent-1's is still waiting.");
  }

  const saved = { 1: "One slot costs two units.", 2: "Two slots save two units.", 4: "Extra slots save nothing more." }[maxRunning];
  f.phase("Compare", `The comparison starts when its last input exists, t=${t}, and ends at t=${t + COMPARE}. ${saved}`);
  const unreported = READS.filter((child) => !reported.has(child.id));
  if (unreported.length) {
    for (const child of unreported) reported.add(child.id);
    messages += 1;
    f.event("loop", `inbox → [Subagent finished] ${unreported[0].id}`, "agent-1 stopped unwaited, so it is reported now, as a notice: its own role, not a tool result.", {
      line: 6,
      size: "+1 msg",
    });
  } else {
    inbox("Both children were reported by wait_agent. The inbox has nothing to add.");
  }
  request("The request carries both answers. Only now can the model compare them.");
  parent.push(f.segment("model", "compare", COMPARE, { pending: true }));
  f.event("model", `writing the comparison · t=${t} → ${t + COMPARE}`, "The comparison is the parent's own work. No number of children can start it earlier.", {
    tag: "parent",
  });
  t += COMPARE;
  delete parent.at(-1).pending;
  messages += 1;
  f.event("model", "httpx: BSD-3-Clause. requests: Apache-2.0.", `The answer you see, at t=${t}, after ${plural(requests, "parent request")} and two children.`, {
    tag: "parent",
    size: "+1 msg",
    seen: true,
  });
  return { id: "subagents", code: SUBAGENTS_CODE, phases: f.phases };
}

const lane = (key, label) => ({ key, label, capacity: 7, unit: "time unit" });

export const film = {
  title: "Two children, one comparison",
  subtitle: "Read two licences in parallel, then compare them",
  source: "agent/ext/subagents.py",
  bars: [
    lane("parent", "parent · waits, then compares"),
    lane("one", "agent-1 · reads httpx, 2 units"),
    lane("two", "agent-2 · reads requests, 3 units"),
  ],
  controls: [{ key: "maxRunning", label: "max_running", options: [1, 2, 4].map((n) => ({ value: n, label: String(n) })) }],
  defaults: { maxRunning: 2 },
  intro: "Press play to watch the children share a clock, or step with the arrow keys. Click any event to inspect it.",
  build: subagentsFilm,
};
