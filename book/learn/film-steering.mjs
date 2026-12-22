import { call, plural, recorder } from "./film-kit.mjs";

const STEERING_CODE = [
  'enqueue(id, text, mode="steering")  # or follow_up',
  "for turn in range(1, max_turns + 1):",
  '    self._inputs(run, "request")  # steering only',
  "    response = ask_model(model_messages(history))",
  "    if not response.tool_calls:",
  '        if self._inputs(run, "idle"): continue',
  "        return run",
  "    self._execute(run, response, calls)  # recorded",
];

// examples/38_interactive_inputs.py: "Read both sources" is saved and delivered while the agent is idle, then the
// journal is reopened and run. Request 1 asks for read_a and read_b; while read_a runs the user steers ("Keep the
// answer brief") and queues a follow-up ("Summarize the answer"). With `mode` "follow_up" the second input is queued
// as a follow-up instead, as a counterfactual. Sizes are illustrative tokens.
const ASK = "Read both sources";
const STEER = "Keep the answer brief";
const FOLLOW = "Summarize the answer";

function steeringFilm({ mode = "steering" } = {}) {
  const steering = mode === "steering";
  let requests = 0;
  let delivered = 0;
  const history = [];
  const queue = [];
  const f = recorder(() => ({
    value: plural(requests, "request"),
    label: "model requests in this run",
    detail: `${plural(queue.length, "input")} waiting · ${delivered} delivered`,
  }));
  f.bars.history = history;
  f.bars.queue = queue;
  const add = (actor, label, size, extra) => history.push(f.segment(actor, label, size, extra));
  // An input waits in the journal until a boundary selects it; it is then recorded in history before any request.
  const admit = (id, text) => queue.push(f.segment("you", `${id} · ${text}`, 1, { input: id }));
  const deliver = (id) => {
    queue.splice(queue.findIndex((s) => s.input === id), 1);
    add("you", id, 20);
    delivered += 1;
  };
  const ask = (text, note) => {
    requests += 1;
    f.event("loop", `request #${requests} · ${text}`, note, { line: 3 });
  };

  history.push(f.segment("loop", "prompt", 500));
  f.phase("Saved before it runs", "Each input is saved in the journal first. Nothing has run, so the first is delivered at once.");
  admit("root", ASK);
  f.event("you", `enqueue("root", "${ASK}")`, "A follow-up, the default mode. Saving the same id again adds nothing.", {
    seen: true,
    line: 0,
  });
  deliver("root");
  f.event("runtime", `idle → select root · history ← input`, "The agent has no answer to wait for, so the input goes into history.", {
    tag: "journal",
  });
  f.event("runtime", "stream closed · 0 requests · reopened", "The first activation stops after delivery. Reopened, it finds the input and sends it once.", {
    tag: "journal",
  });

  f.phase("Type while it works", steering
    ? "The reply to request 1 has two calls. While read_a runs you steer and queue a follow-up; both wait."
    : "The reply to request 1 has two calls. While read_a runs you queue two follow-ups; both wait.");
  ask(ASK, "The input in history starts the run; no other is selected before this request.");
  add("model", "calls", 40, { pending: true });
  f.event("model", "tool_calls · read_a, read_b", "Two calls in one reply: one batch, run in order.", { line: 3 });
  admit("steer", STEER);
  f.event("you", steering ? `enqueue("steer", "${STEER}", steering)` : `enqueue("steer", "${STEER}")`, steering
    ? "Typed while read_a runs. It is saved and waits for the next request."
    : "Typed while read_a runs, as a follow-up this time. It waits for an answer.", { seen: true, line: 0 });
  admit("follow", FOLLOW);
  f.event("you", `enqueue("follow", "${FOLLOW}")`, "A follow-up, queued at the same moment. It waits for an answer.", {
    seen: true,
    line: 0,
  });
  add("tool", "A", 320, { pending: true });
  f.event("tool", 'read_a() → "A"', "read_a returns. The batch is not recorded yet, so its parts are hatched.", {
    ...call("read_a"),
    line: 7,
  });
  add("tool", "B", 280, { pending: true });
  f.event("tool", 'read_b() → "B"', steering ? "The steering did not stop the batch: read_b still runs." : "Nothing stops the batch: read_b runs.", {
    ...call("read_b"),
    line: 7,
  });
  for (const part of history) part.pending = false;
  f.event("session", "commit batch · assistant + 2 results", "The whole batch is recorded at once. Only now may an input join.", {
    size: "+3 msgs",
    line: 7,
  });

  if (steering) {
    f.phase("The next request", "At the boundary the loop takes steering only, one input, and records it before the request.");
    deliver("steer");
    f.event("runtime", 'inputs("request") → steer · recorded', "Steering only here: the follow-up is not eligible yet.", {
      tag: "journal",
      line: 2,
    });
    ask(STEER, "The request ends with your steering, after both tool results.");
    add("model", "answer", 60);
    f.event("model", "Brief answer: A + B", "A final answer, written with the steering in view.", { seen: true, line: 4 });

    f.phase("The follow-up", "A final answer and no steering waiting: the follow-up is taken and gets a request of its own.");
    deliver("follow");
    f.event("runtime", 'inputs("idle") → follow · recorded', "Steering would go first, but none waits, so the follow-up goes.", {
      tag: "journal",
      line: 5,
    });
    ask(FOLLOW, "Its own request, with the brief answer and the follow-up last.");
  } else {
    f.phase("The next request", "No steering waits, so request 2 carries nothing new and the model answers in full.");
    f.event("runtime", 'inputs("request") → nothing: no steering', "A follow-up is never taken before a request; only steering is.", {
      tag: "journal",
      line: 2,
    });
    ask(ASK, "The last thing you asked is still the first request.");
    add("model", "answer", 60);
    f.event("model", "Answer: A + B, in full", "Nothing asked for brevity yet, so the answer is not brief.", { seen: true, line: 4 });

    f.phase("The follow-ups", "After each final answer the oldest follow-up is taken, and each gets a request of its own.");
    deliver("steer");
    f.event("runtime", 'inputs("idle") → steer · recorded', "The oldest follow-up goes first: the one you typed first.", {
      tag: "journal",
      line: 5,
    });
    ask(STEER, "The answer is asked for again, briefly this time.");
    add("model", "brief", 60);
    f.event("model", "Brief answer: A + B", "The answer is written again: one request more than steering took.", {
      seen: true,
      line: 4,
    });
    deliver("follow");
    f.event("runtime", 'inputs("idle") → follow · recorded', "Then the next follow-up, after the next final answer.", {
      tag: "journal",
      line: 5,
    });
    ask(FOLLOW, "Its own request again, with the follow-up last.");
  }
  add("model", "summary", 40);
  f.event("model", "Summary: A + B", "The follow-up’s answer, from the answer before it.", { seen: true, line: 4 });
  f.event("runtime", 'inputs("idle") → nothing queued · run ends', "No input waits, so this answer stands and the run returns.", {
    tag: "journal",
    line: 6,
  });
  f.event("app", "run(agent) again → None", "With nothing queued, a new activation finds no work.");
  return { id: "steering", code: STEERING_CODE, phases: f.phases };
}

export const film = {
  title: "Steered While the Sources Are Read",
  source: "agent/ext/long_running/inputs.py",
  bars: [
    { key: "history", label: "next request · prompt and history", capacity: 1600, unit: "token" },
    { key: "queue", label: "input journal · waiting", capacity: 3, unit: "input" },
  ],
  controls: [
    {
      key: "mode",
      label: "the second input’s mode",
      options: [
        { value: "steering", label: "steering" },
        { value: "follow_up", label: "follow-up" },
      ],
    },
  ],
  defaults: { mode: "steering" },
  build: steeringFilm,
};
