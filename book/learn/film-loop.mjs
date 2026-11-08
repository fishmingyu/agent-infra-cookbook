import { plural, recorder } from "./film-kit.mjs";

const LOOP_CODE = [
  "for turn in range(1, max_turns + 1):",
  "    response = ask_model(messages)",
  "    if not response.tool_calls:",
  "        return response.content",
  "    if turn == max_turns:",
  "        raise MaxTurnsExceeded(max_turns)",
  "    messages.extend(execute_whole_batch(response))",
];

function loopFilm({ maxTurns = 3 } = {}) {
  let requests = 0;
  let ran = 0;
  const history = [];
  const f = recorder(() => ({
    value: `${requests} / ${maxTurns}`,
    label: "model requests",
    detail: `${plural(ran, "tool call")} run · ${plural(history.filter((m) => !m.pending).length, "message")} stored`,
  }));
  f.bars.history = history;
  const turns = [
    {
      calls: [
        ["add(2, 3)", 5],
        ["add(4, 5)", 9],
      ],
      said: "tool_calls · add(2, 3), add(4, 5)",
      note: "Two independent additions in one response. The model only proposes them; nothing has run yet.",
      takeaway: "The model proposes calls; the loop runs them. Both results are recorded together, as one batch.",
    },
    {
      calls: [["add(5, 9)", 14]],
      said: "tool_calls · add(5, 9)",
      note: "The model read 5 and 9 from the batch in its input and asks for the last addition.",
      takeaway: "This request carries the whole first batch. The model knows 5 and 9 only because they are in history.",
    },
    {
      calls: [],
      said: 'content · "14" · no tool calls',
      note: "A response without tool calls is the answer.",
      takeaway: "No tool calls means an answer. Three requests ran three tool calls, in two batches.",
    },
  ];

  f.phase("You ask", "Everything the model will know arrives in the messages the loop sends. So far that is one message.");
  history.push(f.segment("you", "you", 1));
  f.event("you", "Compute (2 + 3) + (4 + 5).", "Your message is the whole conversation so far.", {
    size: "+1 msg",
    seen: true,
  });

  for (const [index, turn] of turns.entries()) {
    const n = index + 1;
    const last = n === maxTurns && turn.calls.length > 0;
    f.phase(
      `Request ${n}`,
      last
        ? "max_turns counts model requests. The last one allowed still asked for tools, so the loop stops before running them."
        : turn.takeaway,
    );
    requests = n;
    f.event("loop", `request #${n} → model · ${plural(history.length, "message")}`, `Request ${n} of at most ${maxTurns}. It sends every stored message and the add tool.`, {
      line: 1,
    });
    const reply = f.segment("model", turn.calls.length ? `calls ×${turn.calls.length}` : "answer", 1, {
      pending: turn.calls.length > 0,
    });
    history.push(reply);
    f.event("model", turn.said, turn.note, { line: 1, size: "+1 msg" });

    if (!turn.calls.length) {
      f.event("loop", 'no tool calls → return "14"', "The loop records the answer and returns it. This is the first thing you see since asking.", {
        line: 3,
        seen: true,
      });
      return { id: "loop", code: LOOP_CODE, phases: f.phases };
    }
    if (last) {
      history.pop();
      f.event("error", `turn ${n} = max_turns → MaxTurnsExceeded`, "The check comes before any call runs. The error carries the pending calls; the response is not recorded.", {
        line: 5,
        seen: true,
      });
      f.event(
        "tool",
        `${turn.calls.map(([call]) => call).join(", ")} · never ${turn.calls.length === 1 ? "runs" : "run"}`,
        "Pending calls do not execute after the last allowed request.",
        { line: 5, skipped: true },
      );
      f.event("session", `history keeps ${plural(history.length, "message")}`, n > 1
        ? "Every batch completed before the limit is still in the session, so the run can be inspected or resumed."
        : "Only your message was recorded. No tool ran.", { line: 5 });
      return { id: "loop", code: LOOP_CODE, phases: f.phases };
    }
    f.event("loop", `turn ${n} < max_turns ${maxTurns} → run the calls`, "There is budget for another request, so the proposed calls run now.", {
      line: 4,
    });
    for (const [call, result] of turn.calls) {
      ran += 1;
      history.push(f.segment("tool", String(result), 1, { pending: true }));
      f.event("tool", `${call} → ${result}`, "The result waits with the batch. It is not in history until the whole batch is.", {
        line: 6,
        size: "+1 msg",
      });
    }
    for (const message of history) delete message.pending;
    f.event("session", `commit the batch · assistant + ${plural(turn.calls.length, "result")}`, "The response and all its results enter history together, before the next request is built.", {
      line: 6,
      size: `+${turn.calls.length + 1} msgs`,
    });
  }
  return { id: "loop", code: LOOP_CODE, phases: f.phases };
}

export const film = {
  title: "One run of the agent loop",
  subtitle: "(2 + 3) + (4 + 5), one model request at a time",
  source: "agent/loop.py",
  bars: [{ key: "history", label: "History the next request carries", capacity: 8, unit: "message" }],
  controls: [{ key: "maxTurns", label: "max_turns", options: [1, 2, 3, 4].map((n) => ({ value: n, label: String(n) })) }],
  defaults: { maxTurns: 3 },
  intro: "Press play to watch one run, or step through it with the arrow keys. Click any event to inspect it.",
  build: loopFilm,
};
