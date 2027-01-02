import { call, child, plural, recorder } from "./film-kit.mjs";

const REMOTE_CODE = [
  'card = get("/.well-known/agent-card.json")',
  "task = send(text, return_immediately=True)",
  'while task["status"]["state"] not in TERMINAL:',
  '    task = get_task(task["id"])  # 50 ms, doubling',
  "answer = artifact_text(task)",
  "# on the server, for each message:",
  "session = contexts[context_id].session",
  "agent.run(text, session=session, cancel=...)",
  'task.move("TASK_STATE_COMPLETED", artifact=answer)',
];

// examples/75_a2a.py: a policy agent served by A2AServer on loopback, reached by RemoteAgent as a child of Subagents,
// then asked a second question over a stream. The parent's history and the policy agent's Session are drawn apart:
// only the task's text and its answer cross. Sizes are illustrative tokens.
export const REMOTE = {
  card: ["policy", "Answers questions about the expense rules."],
  face: "JSONRPC 1.0 /a2a",
  skill: "expense-rules",
  question: "Can I expense the hotel minibar?",
  task: "Is the hotel minibar reimbursable?",
  answer: "No. The hotel minibar is not reimbursable under the expense rules.",
  parent: "No: the expense rules exclude the minibar.",
  second: "Is a taxi to the airport reimbursable?",
  streamed: [
    ["task", "TASK_STATE_SUBMITTED"],
    ["statusUpdate", "TASK_STATE_WORKING"],
    ["statusUpdate", "TASK_STATE_WORKING (Calling read_policy)"],
    ["artifactUpdate", "Yes. Taxis to and from the airport are reimbursable."],
    ["statusUpdate", "TASK_STATE_COMPLETED"],
  ],
};
const short = (state) => state.replace("TASK_STATE_", "");
const clip = (text, n) => (text.length <= n ? text : `${text.slice(0, n - 1).trimEnd()}…`);

function remoteFilm({ parent = "waits" } = {}) {
  const waits = parent === "waits";
  let state = "no task";
  let requests = 0;
  const here = [];
  const there = [];
  const f = recorder(() => ({
    value: state,
    label: "the task, on the server",
    detail: `parent: ${plural(requests, "request")} · remote: ${plural(there.length, "entry")}`,
  }));
  f.bars.here = here;
  f.bars.there = there;
  const server = (label, note, extra = {}) => f.event("runtime", label, note, { tag: "server", ...extra });
  const ask = () => { requests += 1; };

  f.phase("Read the card",
    "The A2A client reads the card at its well-known path and picks the interface it speaks, JSON-RPC.");
  f.event("runtime", "GET /.well-known/agent-card.json", "The card is public, even when the calls need a token.", { line: 0 });
  server(`card · ${REMOTE.card[0]} · ${REMOTE.face}`, "It names the agent, its skills, and where and how to reach it.", { seen: true });
  f.event("app", 'Subagent("policy", remote.about(), remote)', "about() turns the card’s description and skills into the line the parent model reads.");

  f.phase("Delegate",
    "The parent spawns the remote agent like any subagent. run() sends the task, then asks until it is done.");
  here.push(f.segment("you", "question", 60));
  f.event("you", REMOTE.question, "A policy question, which the parent has no tool to answer.", { size: "+1 msg", seen: true });
  ask();
  here.push(f.segment("model", "spawn_agent", 60));
  f.event("model", "tool_calls · spawn_agent(policy)", "The same tool as for a local child, with the task in its own words.");
  state = short("TASK_STATE_SUBMITTED");
  there.push(f.segment("you", "task", 60));
  f.event("runtime", "SendMessage · returnImmediately", "Every request carries A2A-Version: 1.0. The reply comes back at once, with the task’s id.", {
    ...child("running", { tag: "agent-1" }),
    line: 1,
  });
  server("task · SUBMITTED · a new contextId", "A message without a contextId gets a new one, and a Session of its own.", { line: 6 });

  if (waits) {
    f.phase("On the server",
      "The policy agent runs on its own Session. Its tool call and the expense rules stay there.");
    ask();
    here.push(f.segment("model", "wait_agent", 40));
    f.event("model", "tool_calls · wait_agent(agent-1)", "The parent waits, as it would for a local child.");
    state = short("TASK_STATE_WORKING");
    server("agent.run(task, session=…) · WORKING", "One task at a time per context: a second message now would be refused.", { line: 7 });
    there.push(f.segment("model", "call", 40), f.segment("tool", "expense rules", 600));
    f.event("tool", "read_policy → Taxis … are reimbursable. The minibar …",
      "The expense rules enter the policy agent’s Session, never the parent’s.", { ...call("read_policy") });
    state = short("TASK_STATE_COMPLETED");
    there.push(f.segment("model", "answer", 60));
    server("COMPLETED · the answer", "The task now holds the run’s answer, which is also its last message.",
      { line: 8 });
    f.event("runtime", "GetTask · COMPLETED", "The poll waited 50 ms, then twice as long each time, up to a second.", { line: 3 });

    f.phase("Answer", "Only the answer crossed. The task holds 2 messages; the tool call stayed on the server.");
    here.push(f.segment("tool", "answer", 60));
    f.event("tool", `→ completed: ${clip(REMOTE.answer, 46)}`, "The answer is the text the task brought back.", {
      ...call("wait_agent"),
      seen: true,
      line: 4,
    });
    ask();
    here.push(f.segment("model", "answer", 40));
    f.event("model", REMOTE.parent, "The parent answers from what the remote agent said: it cannot see how.", { size: "+1 msg", seen: true });

    f.phase("Stream", "stream() keeps the connection open: the task, each update, then the server closes it.");
    f.event("runtime", "SendStreamingMessage · a taxi question", "The same client, a new context. Each update arrives as one SSE line.");
    for (const [kind, text] of REMOTE.streamed) {
      const note = {
        task: "First the task as it was submitted.",
        statusUpdate: text.includes("Calling") ? "Before each tool call, an update names the tool, never its arguments."
          : text.endsWith("COMPLETED") ? "No final flag: the server closes the stream after this event." : "The run has started.",
        artifactUpdate: "The answer, before the last status.",
      }[kind];
      server(`${kind} · ${clip(short(text), 42)}`, note, { seen: true });
    }
  } else {
    f.phase("Cancel", "cancel_agent sets the child’s cancel event. run() sends CancelTask, and the run stops.");
    ask();
    here.push(f.segment("model", "cancel_agent", 40));
    f.event("model", "tool_calls · cancel_agent(agent-1)", "The user no longer needs the answer.");
    f.event("runtime", "CancelTask · the task’s id", "run() polls with the cancel event, so it sees it within one pause.", { line: 3 });
    state = short("TASK_STATE_CANCELED");
    server("CANCELED · the run stops", "The server sets the run’s cancel event, and the loop stops at its next check.", { line: 7 });
    here.push(f.segment("tool", "status", 30));
    f.event("tool", "→ agent-1: cancelled", "Reported like a local child that was cancelled.", {
      ...call("cancel_agent"),
      seen: true,
    });
  }
  return { id: "remote-agents", code: REMOTE_CODE, phases: f.phases };
}

export const film = {
  title: "A Policy Agent Served Over A2A",
  source: "agent/ext/agents/a2a.py",
  bars: [
    { key: "here", label: "parent · its history", capacity: 1000, unit: "token" },
    { key: "there", label: "policy agent · its Session, on the server", capacity: 1000, unit: "token" },
  ],
  controls: [
    {
      key: "parent",
      label: "the parent",
      options: [
        { value: "waits", label: "waits" },
        { value: "cancels", label: "cancels" },
      ],
    },
  ],
  defaults: { parent: "waits" },
  build: remoteFilm,
};
