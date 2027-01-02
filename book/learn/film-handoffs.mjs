import { call, plural, recorder } from "./film-kit.mjs";

const HANDOFFS_CODE = [
  "def transfer():  # transfer_to_policy",
  '    run_context().request("handoffs.transfer", ...)',
  "def after(self, value, state):",
  '    if value["from"] != state["active"]:',
  '        raise ValueError("only the first counts")',
  '    return {"active": value["to"], ...}',
  "def prompt(self, view):  # the agent's instructions",
  "    return roles[active(view.state)].prompt",
];

// examples/52_handoffs.py: triage hands the refund question to policy, which reads the expense rules and answers; the
// next message starts with policy, which hands it to writer. Sizes are illustrative tokens.
const BASE = 600;
const AGENT = { triage: 360, policy: 780, writer: 700 };
const TOOLS = {
  triage: "transfer_to_policy, transfer_to_writer",
  policy: "read_policy + 2 handoffs",
  writer: "read_draft, add_to_draft + 1 handoff",
};

function handoffsFilm({ batch = "one" } = {}) {
  let active = "triage";
  let requests = 0;
  const request = [];
  const turn = [];
  const f = recorder(() => ({
    value: active,
    label: "active agent, in the Session",
    // The app's prompt and the agent's instructions are one system message, as the example counts its messages.
    detail: `${plural(requests, "request")} · ${plural(request.length - 1, "message")}`,
  }));
  f.bars.request = request;
  f.bars.turn = turn;
  // The next request: the app's prompt, the active agent's instructions and tools, then every message so far.
  const prompt = () => {
    request.splice(0, 2, f.segment("loop", "app’s prompt", BASE),
      f.segment("session", `${active}’s instructions, tools`, AGENT[active]));
  };
  const add = (actor, label, size) => request.push(f.segment(actor, label, size));
  const state = (pending) => turn.splice(0, turn.length, f.segment("session", `active: ${active}`, 1, { pending }));
  const ask = (note) => {
    requests += 1;
    prompt();
    f.event("loop", `request #${requests} · ${active} · ${TOOLS[active]}`, note, { line: 7 });
  };
  const commit = (to, note) => {
    active = to;
    state(false);
    prompt();
    f.event("session", `commit batch · active agent: ${to}`, note, { line: 5 });
  };

  request.push(f.segment("loop", "app’s prompt", BASE),
    f.segment("session", "triage’s instructions, tools", AGENT.triage));
  state(false);
  f.phase("Triage first",
    "One agent is active at a time. Triage is first, so the request holds its instructions and tools.");
  add("you", "question", 60);
  f.event("you", "Why was my hotel refund rejected?",
    "All she sent was a card statement. The answer is in the expense rules, which triage cannot read.", {
      size: "+1 msg",
      seen: true,
    });
  ask("Only triage’s tools are offered: one for each agent it may hand the conversation to.");

  f.phase("Hand it over", batch === "two"
    ? "Two handoffs in one reply. The first counts; the second is refused with the name of the agent that took over."
    : "The handoff is a tool call. Once its batch is saved, the next request holds policy’s instructions and tools.");
  add("model", "handoff", 40);
  f.event("model", batch === "two" ? "tool_calls · transfer_to_policy, transfer_to_writer" : "tool_calls · transfer_to_policy",
    batch === "two" ? "Two agents at once: the model could not decide."
      : "No arguments: policy reads the conversation for the reason.",
    { tag: "triage" });
  add("tool", "result", 30);
  state(true);
  f.event("tool", '→ {"from": "triage", "to": "policy"}',
    "The tool asks for the change, which takes effect once the batch is saved.", {
      ...call("transfer_to_policy"),
      line: 1,
    });
  if (batch === "two") {
    add("tool", "error", 30);
    f.event("error", "ValueError: policy took over earlier in this batch",
      "The second handoff is refused: the model reads the tool’s error, and writer does not answer this question.", {
        ...call("transfer_to_writer", { status: "error" }),
        line: 4,
      });
  }
  commit("policy", "The active agent is saved with the batch, in one write. Every message stays.");

  f.phase("Policy answers",
    "Policy’s instructions and tools, over the same messages: the question and the handoff are still there.");
  ask("Policy’s tools replace triage’s, and tool definitions come first, so this request reads nothing from the cache.");
  add("model", "call", 40);
  f.event("model", "tool_calls · read_policy", "Only policy has read_policy. Triage could not have called it.", { tag: "policy" });
  add("tool", "rule", 1400);
  f.event("tool", 'read_policy("hotel") → hotel refunds need an itemized …',
    "The rule joins the messages, which every later agent reads.", { ...call("read_policy") });
  f.event("session", "commit batch · active stays policy",
    "A batch with no handoff leaves the active agent as it was.", { line: 5 });
  ask("No handoff this time: policy answers Ada itself.");
  add("model", "answer", 120);
  f.event("model", "It was rejected under the expense rules: …",
    "Policy answers from the rule: a card statement is not an itemized receipt. Nothing goes back to triage.", {
      tag: "policy",
      size: "+1 msg",
      seen: true,
    });

  f.phase("The next message", "The Session keeps who is active, so Ada’s second message goes to policy.");
  add("you", "question", 40);
  f.event("you", "Add it to the July report", "A change to the report, which policy has no tool for.", {
    size: "+1 msg",
    seen: true,
  });
  ask("Policy gets it first: the Session names it as the active agent.");
  add("model", "handoff", 40);
  f.event("model", "tool_calls · transfer_to_writer", "The work changed, so the conversation changes hands again.", { tag: "policy" });
  add("tool", "result", 30);
  state(true);
  f.event("tool", '→ {"from": "policy", "to": "writer"}',
    "The tool asks for the change, which takes effect once the batch is saved.",
    { ...call("transfer_to_writer"), line: 1 });
  commit("writer", "Writer’s instructions and tools go into the next request.");
  ask("Writer finds policy’s answer in the messages and copies it.");
  add("model", "call", 40);
  f.event("model", "tool_calls · add_to_draft",
    "The line it adds is policy’s answer, read in the conversation they share.", { tag: "writer" });
  add("tool", "result", 30);
  f.event("tool", '→ {"month": "July", "lines": 1}', "Only writer has add_to_draft. The report now holds one line.", { ...call("add_to_draft") });
  f.event("session", "commit batch · active stays writer", "No handoff in this batch, so writer stays active.",
    { line: 5 });
  ask("No handoff this time: writer answers Ada itself.");
  add("model", "answer", 30);
  f.event("model", "Added it to the July report.",
    "Writer answers Ada. It is the active agent now, so a third message would go to it.", {
    tag: "writer",
    size: "+1 msg",
    seen: true,
  });
  return { id: "handoffs", code: HANDOFFS_CODE, phases: f.phases };
}

export const film = {
  title: "One Conversation, Three Agents",
  source: "agent/ext/agents/handoffs.py",
  bars: [
    { key: "request", label: "next request · prompt and messages", capacity: 3600, unit: "token" },
    { key: "turn", label: "Session · active agent", capacity: 1, unit: "agent" },
  ],
  controls: [
    {
      key: "batch",
      label: "handoffs in a reply",
      options: [
        { value: "one", label: "one" },
        { value: "two", label: "two" },
      ],
    },
  ],
  defaults: { batch: "one" },
  build: handoffsFilm,
};
