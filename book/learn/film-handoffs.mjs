import { call, plural, recorder } from "./film-kit.mjs";

const HANDOFFS_CODE = [
  "def transfer():  # transfer_to_policy",
  '    run_context().request("handoffs.transfer", ...)',
  "def after(self, value, state):",
  '    if value["from"] != state["active"]:',
  '        raise ValueError("only the first counts")',
  '    return {"active": value["to"], ...}',
  "def prompt(self, view):  # the active role's section",
  "    return roles[active(view.state)].prompt",
];

// examples/52_handoffs.py: triage hands the refund question to policy, which reads the policy and answers; the next
// question starts with policy, which hands it to writer. Sizes are illustrative tokens.
const BASE = 600;
const ROLE = { triage: 360, policy: 780, writer: 700 };
const TOOLS = {
  triage: "transfer_to_policy, transfer_to_writer",
  policy: "read_policy + 2 transfers",
  writer: "read_draft, add_to_draft + 1 transfer",
};

function handoffsFilm({ batch = "one" } = {}) {
  let active = "triage";
  let requests = 0;
  const request = [];
  const role = [];
  const f = recorder(() => ({
    value: `role ${active}`,
    label: "the active role, in state",
    // The base prompt and the role's section are one system message, as the example counts its messages.
    detail: `${plural(requests, "request")} · ${plural(request.length - 1, "message")}`,
  }));
  f.bars.request = request;
  f.bars.role = role;
  // The next request: the base prompt, the active role's section and tools, then every message so far.
  const prompt = () => {
    request.splice(0, 2, f.segment("loop", "base prompt", BASE), f.segment("session", `${active} section, tools`, ROLE[active]));
  };
  const add = (actor, label, size) => request.push(f.segment(actor, label, size));
  const state = (pending) => role.splice(0, role.length, f.segment("session", `active: ${active}`, 1, { pending }));
  const ask = (note) => {
    requests += 1;
    prompt();
    f.event("loop", `request #${requests} · ${active} · ${TOOLS[active]}`, note, { line: 7 });
  };
  const commit = (to, note) => {
    active = to;
    state(false);
    prompt();
    f.event("session", `commit batch · state active: ${to}`, note, { line: 5 });
  };

  request.push(f.segment("loop", "base prompt", BASE), f.segment("session", "triage section, tools", ROLE.triage));
  state(false);
  f.phase("Triage first", "One conversation and one active role. Triage sees the question with its own section and tools.");
  add("you", "question", 60);
  f.event("you", "Why was my hotel refund rejected?", "A question for the expense policy, which triage cannot read.", {
    size: "+1 msg",
    seen: true,
  });
  ask("Only triage’s tools are offered: one transfer per role it may hand to.");

  f.phase("Hand it on", batch === "two"
    ? "Two transfers in one reply. The first counts; the second is refused with the name of the role that took over."
    : "The transfer is a tool call. The change waits for its whole batch, then the next request has policy’s section.");
  add("model", "transfer", 40);
  f.event("model", batch === "two" ? "tool_calls · transfer_to_policy, transfer_to_writer" : "tool_calls · transfer_to_policy",
    batch === "two" ? "Two targets at once: the model could not decide." : "No arguments: policy reads the conversation for the reason.",
    { tag: "triage" });
  add("tool", "result", 30);
  state(true);
  f.event("tool", '→ {"from": "triage", "to": "policy"}', "The tool asks for the change; it is hatched until the batch is recorded.", {
    ...call("transfer_to_policy"),
    line: 1,
  });
  if (batch === "two") {
    add("tool", "error", 30);
    f.event("error", "ValueError: policy took over earlier in this batch", "The second transfer is the tool’s error, which the model reads. Writer never answers this.", {
      ...call("transfer_to_writer", { status: "error" }),
      line: 4,
    });
  }
  commit("policy", "The new state is stored with the batch, in the same write. Nothing is removed from the history.");

  f.phase("Policy answers", "Policy’s section and tools, over the same history: the question and the transfer are still there.");
  ask("Policy’s tools replace triage’s, and tool definitions come first, so this request reads nothing from the cache.");
  add("model", "call", 40);
  f.event("model", "tool_calls · read_policy", "Only policy has read_policy. Triage could not have called it.", { tag: "policy" });
  add("tool", "policy", 1400);
  f.event("tool", 'read_policy("hotel") → hotel refunds need an itemised …', "The policy text joins the history every later role reads.", {
    ...call("read_policy"),
  });
  f.event("session", "commit batch · active stays policy", "A batch with no transfer leaves the state as it was.", { line: 5 });
  ask("No transfer this time: policy answers the user itself.");
  add("model", "answer", 120);
  f.event("model", "It was rejected under the expense policy: …", "Policy answers from the policy text: a card statement is not an itemised receipt. Nothing goes back to triage.", {
    tag: "policy",
    size: "+1 msg",
    seen: true,
  });

  f.phase("The next question", "The role is in the session’s state, so the next question starts with policy, not with triage.");
  add("you", "question", 40);
  f.event("you", "Add it to the July report", "A change to the report, which policy cannot write.", { size: "+1 msg", seen: true });
  ask("Policy answers first: the stored state named it, not the first role.");
  add("model", "transfer", 40);
  f.event("model", "tool_calls · transfer_to_writer", "The work changed, so the conversation changes hands again.", { tag: "policy" });
  add("tool", "result", 30);
  state(true);
  f.event("tool", '→ {"from": "policy", "to": "writer"}', "A new user request, so the count of handoffs starts again at 1.", {
    ...call("transfer_to_writer"),
    line: 1,
  });
  commit("writer", "Writer’s section and tools from the next request on.");
  ask("Writer reads policy’s answer from the history and copies it.");
  add("model", "call", 40);
  f.event("model", "tool_calls · add_to_draft", "The line it adds is policy’s answer, read from the history the roles share.", { tag: "writer" });
  add("tool", "result", 30);
  f.event("tool", '→ {"month": "July", "lines": 1}', "Only writer has add_to_draft. The report now holds one line.", { ...call("add_to_draft") });
  f.event("session", "commit batch · active stays writer", "No transfer in this batch, so the state still names writer.", { line: 5 });
  ask("No transfer this time: writer answers the user itself.");
  add("model", "answer", 30);
  f.event("model", "Added it to the July report.", "The answer comes from writer, the role the second question ended with.", {
    tag: "writer",
    size: "+1 msg",
    seen: true,
  });
  return { id: "handoffs", code: HANDOFFS_CODE, phases: f.phases };
}

export const film = {
  title: "One Conversation, Three Roles",
  source: "agent/ext/agents/handoffs.py",
  bars: [
    { key: "request", label: "next request · prompt, role, history", capacity: 3600, unit: "token" },
    { key: "role", label: "extension state · active role", capacity: 1, unit: "role" },
  ],
  controls: [
    {
      key: "batch",
      label: "transfers in a reply",
      options: [
        { value: "one", label: "one" },
        { value: "two", label: "two" },
      ],
    },
  ],
  defaults: { batch: "one" },
  build: handoffsFilm,
};
