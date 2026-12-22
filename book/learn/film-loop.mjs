import { call, plural, recorder } from "./film-kit.mjs";

// Loop.run in agent/loop.py, in outline: the turns it allows, the request, the one check, and the batch it records.
const LOOP_CODE = [
  "for turn in range(max_turns):",
  "    response = ask_model(messages)",
  "    if not response.tool_calls:",
  "        return response.content",
  "    messages.extend(run_calls(response))",
];

// One task per option. The same five lines run each of them; only the replies differ. A call is its tool, what the
// model wrote and what the tool returned. The sum is examples/04_agent_loop.py --offline, call for call: two sums
// that need nothing else in one reply, then the sum of their results, then the answer.
export const TASKS = {
  hello: {
    ask: "Say hello.",
    turns: [{ calls: [], answer: "Hello!", note: "No tool is needed, so the first reply is already the answer." }],
  },
  sum: {
    ask: "Compute (2 + 3) + (4 + 5).",
    turns: [
      {
        calls: [
          ["add", "add(2, 3)", "5"],
          ["add", "add(4, 5)", "9"],
        ],
        note: "Neither sum needs the other, so one reply asks for both. Nothing has run yet.",
      },
      {
        calls: [["add", "add(5, 9)", "14"]],
        note: "The model read both results in the request. Only now can it ask to add them.",
      },
      {
        calls: [],
        answer: "(2 + 3) + (4 + 5) = 14.",
        note: "The model read the last result in the request and has nothing left to ask for.",
      },
    ],
  },
};

// The steps the Loop takes between messages are its own, not the app's: their chip names the Loop, in the gray of
// the runtime's code, as the Retries film names it.
const LOOP = { tag: "loop" };

function loopFilm({ task = "sum" } = {}) {
  const { ask, turns } = TASKS[task] ?? TASKS.sum;
  let requests = 0;
  let ran = 0;
  const history = [];
  const f = recorder(() => ({
    value: String(requests),
    label: requests === 1 ? "model request" : "model requests",
    detail: `${plural(ran, "tool call")} run · ${plural(history.filter((m) => !m.pending).length, "message")} stored`,
  }));
  f.bars.history = history;

  f.phase("You ask", "The loop starts with one message: yours.");
  history.push(f.segment("you", "user", 1));
  f.event("you", ask, "Your message starts the list. The system prompt is kept outside it.",
    { size: "+1 msg", seen: true });

  for (const [index, turn] of turns.entries()) {
    const n = index + 1;
    const done = !turn.calls.length;
    // A request is named by what its reply brings, so the code card under the film marks the lines it runs.
    f.phase(
      `Request ${n} · ${done ? "the answer" : "tool calls"}`,
      done
        ? `A reply with no tool calls is the answer, and the loop stops. The run took ${plural(n, "request")
          }; max_turns, the most it may send, is only a cap.`
        : "A reply that asks for tools is not the answer: the loop runs them and asks again.",
    );
    requests = n;
    f.event("loop", `request #${n} → model · ${plural(history.length, "message")}`, n === 1
      ? "The request sends the system prompt, your message and the tools on offer, add among them."
      : "The same line of code as before. This time the request also carries the earlier replies and their results.", {
      ...LOOP,
      line: 1,
    });
    // A reply that asks for tools waits, with their results, until the whole batch is appended.
    history.push(f.segment("model", done ? "answer" : `calls ×${turn.calls.length}`, 1, { pending: !done }));
    f.event(
      "model",
      // One line for each part of the reply: its text, then its tool calls.
      done
        ? `content: "${turn.answer}"\nno tool calls`
        : `tool_calls: ${turn.calls.map(([, asked]) => asked).join(", ")}`,
      turn.note,
      { line: 1, ...(done ? { size: "+1 msg" } : {}) },
    );
    // The one check, after every reply.
    f.event(
      "loop",
      done ? "no tool calls → this reply is the answer" : `execute the ${turn.calls.length === 1 ? "tool" : "tools"}`,
      `After every reply the loop asks one thing: are there tool calls? ${done ? "There are none, so it stops asking." : "There are, so it goes on."}`,
      { ...LOOP, line: 2 },
    );
    if (done) {
      f.event("loop", `return "${turn.answer}"`, "The loop stops here. This is the first thing you see since asking.", {
        ...LOOP,
        line: 3,
        seen: true,
      });
      break;
    }
    for (const [tool, asked, result] of turn.calls) {
      ran += 1;
      history.push(f.segment("tool", String(result), 1, { pending: true }));
      f.event("tool", `${asked} → ${result}`, "Tools runs the function. The result waits with the reply until the whole batch is in.", {
        ...call(tool),
        line: 4,
      });
    }
    for (const message of history) delete message.pending;
    f.event("loop", `messages.extend(run_calls(response)) · ${plural(history.length, "msg")}`,
      "The reply and all its results enter the list together, before the next request is built.", {
        ...LOOP,
        line: 4,
        size: `+${turn.calls.length + 1} msgs`,
      });
  }
  return { id: "loop", code: LOOP_CODE, phases: f.phases };
}

export const film = {
  title: "One Run of the Agent Loop",
  source: "agent/loop.py",
  // As the two films before it: one line of head, the setting at its right, the bar named at its left. The bar is
  // the list of messages the run holds, which the next request carries; it has no window, since the loop stops on an
  // answer and never for want of room.
  lean: true,
  bars: [{ key: "history", label: "Messages", capacity: 7, unit: "message" }],
  controls: [
    {
      key: "task",
      label: "Task",
      options: [
        { value: "hello", label: "Say hello" },
        { value: "sum", label: "Compute a sum" },
      ],
    },
  ],
  defaults: { task: "sum" },
  build: loopFilm,
};
