import { plural, recorder } from "./film-kit.mjs";

const LOOP_CODE = [
  "while True:",
  "    response = ask_model(messages)",
  "    if not response.tool_calls:",
  "        return response.content",
  "    messages.extend(run_calls(response))",
];

// One task per option. The same five lines and the same two tools run each of them; only the replies differ.
const TASKS = {
  hello: {
    ask: "Say hello.",
    turns: [{ calls: [], answer: "Hello!", note: "No tool is needed, so the first reply is already the answer." }],
  },
  files: {
    ask: "What do a.txt and b.txt say?",
    turns: [
      {
        calls: [
          ['read_file("a.txt")', '"milk"'],
          ['read_file("b.txt")', '"eggs"'],
        ],
        note: "Neither read needs the other, so one reply asks for both. Nothing has run yet.",
      },
      { calls: [], answer: "milk and eggs", note: "The model read both files in the request and has nothing left to ask for." },
    ],
  },
  copy: {
    ask: "Copy notes.txt to copy.txt.",
    turns: [
      {
        say: "OK.",
        calls: [['read_file("notes.txt")', '"hi Ada"']],
        note: "The model cannot ask for the write yet: it has not seen the text.",
      },
      {
        calls: [['write_file("copy.txt", "hi Ada")', '"saved"']],
        note: "The model read the file in the request. Only now does it know what to write.",
      },
      { calls: [], answer: "Copied.", note: "The model read the result of the write in the request and has nothing left to ask for." },
    ],
  },
};

function loopFilm({ task = "copy" } = {}) {
  const { ask, turns } = TASKS[task];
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
  f.event("you", ask, "Your message is the whole conversation so far.", { size: "+1 msg", seen: true });

  for (const [index, turn] of turns.entries()) {
    const n = index + 1;
    const done = !turn.calls.length;
    f.phase(
      `Request ${n}`,
      done
        ? `No tool calls, so this reply is the answer. ${plural(n, "request")}, and the code never said how many.`
        : "The reply asks for tools, so it is not the answer. The loop runs them and asks again.",
    );
    requests = n;
    f.event("loop", `request #${n} → model · ${plural(history.length, "message")}`, n === 1
      ? "The request sends your message and the two tools on offer: read_file and write_file."
      : "The same line of code as before. This time the request also carries the earlier replies and their results.", {
      line: 1,
    });
    // A reply that asks for tools waits, with their results, until the whole batch is appended.
    history.push(f.segment("model", done ? "answer" : `calls ×${turn.calls.length}`, 1, { pending: !done }));
    f.event(
      "model",
      // One line for each part of the reply: its text, then its tool calls.
      done
        ? `content: "${turn.answer}"\nno tool calls`
        : `${turn.say ? `content: "${turn.say}"\n` : ""}tool_calls: ${turn.calls.map(([call]) => call).join(", ")}`,
      turn.note,
      { line: 1, ...(done ? { size: "+1 msg" } : {}) },
    );
    // The one check, after every reply.
    f.event(
      "loop",
      done ? "no tool calls → this reply is the answer" : `execute the ${turn.calls.length === 1 ? "tool" : "tools"}`,
      `After every reply the loop asks one thing: are there tool calls? ${done ? "There are none, so it stops asking." : "There are, so it goes on."}`,
      { line: 2 },
    );
    if (done) {
      f.event("loop", `return "${turn.answer}"`, "The loop stops here. This is the first thing you see since asking.", {
        line: 3,
        seen: true,
      });
      break;
    }
    for (const [call, result] of turn.calls) {
      ran += 1;
      history.push(f.segment("tool", String(result), 1, { pending: true }));
      f.event("tool", `${call} → ${result}`, "The program runs the function. The result waits with the reply until the whole batch is in.", {
        line: 4,
      });
    }
    for (const message of history) delete message.pending;
    f.event("loop", `messages.extend(run_calls(response)) · ${plural(history.length, "msg")}`,
      "The reply and all its results enter the list together, before the next request is built.", {
        line: 4,
        size: `+${turn.calls.length + 1} msgs`,
      });
  }
  return { id: "loop", code: LOOP_CODE, phases: f.phases };
}

export const film = {
  title: "One Run of the Agent Loop",
  subtitle: "Ask, run the calls, ask again, until a reply has none",
  source: "agent/loop.py",
  // As the two films before it: one line of head, the setting at its right, the bar named at its left.
  lean: true,
  bars: [{ key: "history", label: "Next request", capacity: 6, unit: "message" }],
  controls: [
    {
      key: "task",
      label: "Task",
      options: [
        { value: "hello", label: "Say hello" },
        { value: "files", label: "Read two files" },
        { value: "copy", label: "Read, then write" },
      ],
    },
  ],
  defaults: { task: "copy" },
  intro: "Press play to watch one run, or step through it with the arrow keys. Then change the task and see how many times the model is asked.",
  build: loopFilm,
};
