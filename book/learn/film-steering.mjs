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

// The run examples/38_interactive_inputs.py makes, in the words of the lesson's figure (flow.mjs STEERING_RUN): the
// reply to request 1 calls read_a and read_b; while read_a runs the user steers ("Only the total, please") and types a
// follow-up ("Which cost more?"). With `mode` "follow_up" the first of the two is a follow-up as well, as a
// counterfactual. The example also stops and reopens its journal before request 1: that is its chapter's, and the film
// leaves it out. Sizes are illustrative tokens.
const ASK = "Read both sources";
const TRAVEL = "Travel: 435.00 EUR";
const MEALS = "Meals: 38.50 EUR";
const STEER = "Only the total, please";
const TOTAL = "Total: 473.50 EUR";
const FOLLOW = "Which cost more?";
const MORE = "Travel, with 435.00 EUR";

function steeringFilm({ mode = "steering" } = {}) {
  const steering = mode === "steering";
  let requests = 0;
  const history = [];
  const waiting = [];
  const f = recorder(() => ({
    value: plural(requests, "request"),
    label: "model requests in this run",
    detail: `${plural(waiting.length, "input")} waiting`,
  }));
  f.bars.history = history;
  f.bars.waiting = waiting;
  const add = (actor, label, size, extra) => history.push(f.segment(actor, label, size, extra));
  // An input waits in the App until the Loop takes it; it is then recorded in history before any request.
  const type = (id, text) => waiting.push(f.segment("you", `${id} · ${text}`, 1, { input: id }));
  const join = (id) => {
    waiting.splice(waiting.findIndex((s) => s.input === id), 1);
    add("you", id, 20);
  };
  const ask = (text, note) => {
    requests += 1;
    f.event("loop", `request #${requests} · ${text}`, note, { line: 3 });
  };

  add("loop", "prompt", 500);
  add("you", "ask", 20);
  f.phase("First request", "You ask for both sources. No input waits, so request 1 sends only that.");
  ask(ASK, "What you asked comes last in the history, after the prompt.");
  add("model", "calls", 40, { pending: true });
  f.event("model", "tool_calls · read_a, read_b", "Two calls in one reply: one batch, run in order.", { line: 3 });

  f.phase("While it works", steering
    ? "While read_a runs you steer and add a follow-up; both wait."
    : "While read_a runs you type two follow-ups; both wait.");
  type("steer", STEER);
  f.event("you", steering ? `enqueue("steer", "${STEER}", steering)` : `enqueue("steer", "${STEER}")`, steering
    ? "Typed while read_a runs. It waits for the next request."
    : "Typed while read_a runs, as a follow-up this time. It waits for an answer.", { seen: true, line: 0 });
  type("follow", FOLLOW);
  f.event("you", `enqueue("follow", "${FOLLOW}")`, "A follow-up, typed at the same moment. It waits for an answer.", {
    seen: true,
    line: 0,
  });
  add("tool", "travel", 320, { pending: true });
  f.event("tool", `read_a() → "${TRAVEL}"`, "read_a returns. The batch is not recorded yet, so its parts are hatched.", {
    ...call("read_a"),
    line: 7,
  });
  add("tool", "meals", 280, { pending: true });
  f.event("tool", `read_b() → "${MEALS}"`, steering ? "The steering did not stop the batch: read_b still runs." : "Nothing stops the batch: read_b runs.", {
    ...call("read_b"),
    line: 7,
  });
  for (const part of history) part.pending = false;
  f.event("session", "commit batch · assistant + 2 results", "The whole batch is recorded at once. Only now may an input join.", {
    size: "+3 msgs",
    line: 7,
  });

  if (steering) {
    f.phase("Next request", "Before a request the loop takes steering only, one message, and records it first.");
    join("steer");
    f.event("loop", 'inputs("request") → steer · recorded', "Steering only here: the follow-up still waits for an answer.", {
      line: 2,
    });
    ask(STEER, "The request ends with your steering, after both tool results.");
    add("model", "total", 40);
    f.event("model", TOTAL, "The answer, written with your steering in view.", { seen: true, line: 4 });

    f.phase("Follow-up", "After the answer, with no steering waiting, the follow-up gets a request of its own.");
    join("follow");
    f.event("loop", 'inputs("idle") → follow · recorded', "Steering would go first, but none waits, so the follow-up goes.", {
      line: 5,
    });
    ask(FOLLOW, "Its own request, with the total and the follow-up last.");
  } else {
    f.phase("Next request", "No steering waits, so request 2 carries nothing new and the model answers in full.");
    f.event("loop", 'inputs("request") → nothing: no steering', "A follow-up is never taken before a request; only steering is.", {
      line: 2,
    });
    ask(ASK, "The last thing you asked is still to read both sources.");
    add("model", "report", 60);
    f.event("model", "Travel 435.00, meals 38.50, in all 473.50 EUR", "Your message still waits, so the answer gives every amount.", {
      seen: true,
      line: 4,
    });

    f.phase("Follow-up", "After each answer the oldest follow-up is taken, and each gets a request of its own.");
    join("steer");
    f.event("loop", 'inputs("idle") → steer · recorded', "The oldest follow-up goes first: the one you typed first.", {
      line: 5,
    });
    ask(STEER, "You ask again, for the total alone.");
    add("model", "total", 40);
    f.event("model", TOTAL, "A second answer: one request more than steering took.", {
      seen: true,
      line: 4,
    });
    join("follow");
    f.event("loop", 'inputs("idle") → follow · recorded', "Then the next follow-up, after the next answer.", {
      line: 5,
    });
    ask(FOLLOW, "Its own request again, with the follow-up last.");
  }
  add("model", "travel", 40);
  f.event("model", MORE, "The follow-up’s answer, from the results in the history.", { seen: true, line: 4 });
  f.event("loop", 'inputs("idle") → nothing waits · run ends', "No input waits, so this answer stands and the run returns.", {
    line: 6,
  });
  return { id: "steering", code: STEERING_CODE, phases: f.phases };
}

export const film = {
  title: "Steered While the Sources Are Read",
  source: "agent/ext/long_running/inputs.py",
  bars: [
    { key: "history", label: "next request · prompt and history", capacity: 1600, unit: "token" },
    { key: "waiting", label: "inputs that wait", capacity: 3, unit: "input" },
  ],
  controls: [
    {
      key: "mode",
      label: "the first input’s kind",
      options: [
        { value: "steering", label: "steering" },
        { value: "follow_up", label: "follow-up" },
      ],
    },
  ],
  defaults: { mode: "steering" },
  build: steeringFilm,
};
