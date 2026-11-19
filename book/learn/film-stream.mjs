import { plural, recorder } from "./film-kit.mjs";

const STREAM_CODE = [
  "for chunk in iter_sse_data(lines):  # until [DONE]",
  "    for kind, text in acc.feed(chunk).items():",
  '        if text: yield {"type": kind, "text": text}',
  'check_tool_calls(acc.result()["tool_calls"])',
  "_check_response(response)  # stop or tool_calls",
  'yield {"type": "tool_call", "call": call}',
  "batch = self._execute(run, message, calls, req)",
  'yield {"type": "tool_result", "message": m}',
];

function streamFilm({ end = "tool_calls" } = {}) {
  const response = [];
  const history = [];
  let chunks = 0;
  let ran = 0;
  let finish = null;
  const f = recorder(() => ({
    value: plural(chunks, "chunk"),
    label: "SSE chunks received",
    detail: `${finish ? `finish ${finish}` : "no finish_reason"} · add() ran ${ran}×`,
  }));
  f.bars.response = response;
  f.bars.history = history;
  // Every piece of a response waits, hatched, until its message is recorded.
  const piece = (label, size) => response.push(f.segment("model", label, size, { pending: true }));
  const chunk = (label, note, extra = {}) => {
    chunks += 1;
    f.event("model", label, note, { tag: "sse", line: 1, ...extra });
  };

  f.phase("Text streams", "Content is yielded the moment it arrives, so the app can print it. Printed text is not yet a recorded reply.");
  history.push(f.segment("you", "user", 1));
  f.event("you", '"Compute 2 + 3."', "run_stream stores your message in the session before the first request.", { size: "+1 msg", seen: true });
  f.event("loop", "request #1 · chat_stream(…, stream=True)", "The body asks for a stream, with usage in the last chunk. Each line is read the moment it arrives.", {
    line: 0,
  });
  piece("Let me add ", 11);
  chunk('delta {"content": "Let me add "}', "acc.feed(chunk) returns the new text, and the loop yields it as a content event at once.", {
    size: "+11",
    seen: true,
  });
  piece("those.", 6);
  chunk('delta {"content": "those."}', "The app prints as it goes. The reply exists only as pieces in the accumulator.", { size: "+6", seen: true });

  f.phase("A call arrives in pieces", "Tool call fragments are joined by index, silently. Nothing announces the call while the response is still open.");
  piece("add", 3);
  chunk('tool_calls[0] · id "call_1", name "add"', "The accumulator opens call 0. No event is yielded for it: tool fragments are not text.", { size: "+3" });
  piece('{"a": 2,', 8);
  chunk(`tool_calls[0].arguments += '{"a": 2,'`, "The scenario's fragment. It is not JSON yet, and nothing tries to parse it.", { size: "+8" });

  if (end === "cut") {
    f.phase("The stream breaks", "A stream that stops before [DONE] is incomplete. Nothing in it runs, and what was printed is not recorded.");
    f.event("model", "lines end · no finish_reason, no [DONE]", 'The connection drops mid-call. The arguments are still the fragment {"a": 2,.', { tag: "sse", line: 0 });
    f.event("error", "APIConnectionError: stream ended before [DONE]", "iter_sse_data raises: the response is incomplete. error.partial keeps what arrived.", {
      seen: true,
      line: 0,
    });
    f.event("runtime", "no retry · text was already printed", "Only opening a stream is retried. Sending it again would repeat text the app has shown.", {
      tag: "client",
      line: 0,
    });
    f.event("tool", `add('{"a": 2,') · never runs`, "No complete call ever existed, so there was nothing to execute.", { skipped: true, line: 6 });
    f.event("session", "history keeps 1 message · your question", '"Let me add those." was printed but is in no history. A resumed run starts from your question.', {
      line: 6,
    });
    return { id: "stream", code: STREAM_CODE, phases: f.phases };
  }

  piece(' "b": 3}', 8);
  chunk(`tool_calls[0].arguments += ' "b": 3}'`, "The argument text now parses. The runtime still waits: the response has not finished.", { size: "+8" });

  f.phase(
    "The response ends",
    end === "length"
      ? "Arguments that parse are not enough. A response cut off by max_tokens fails the stop rules, so none of its calls run."
      : "Only a complete response, ended by [DONE] with finish_reason stop or tool_calls, has its calls run.",
  );
  finish = end;
  chunk(
    `finish_reason "${end}" · usage`,
    end === "length"
      ? "The model hit max_tokens. The arguments happen to parse, but the response did not finish normally."
      : "The model stopped to call a tool. The last chunk also carries the token usage.",
  );
  f.event("model", "data: [DONE]", "iter_sse_data returns. Only a stream that reaches [DONE] counts as complete.", { tag: "sse", line: 0 });
  f.event("runtime", "check_tool_calls → call_1 complete", "The joined call has a nonempty id, a name, and arguments as a string.", { tag: "parser", line: 3 });

  if (end === "length") {
    f.event("error", "AgentError: model did not finish normally: length", "_check_response rejects the response. The loop raises with error.run; the reply is not recorded.", {
      seen: true,
      line: 4,
    });
    f.event("tool", "add(a=2, b=3) · never runs", "Complete argument text was never the condition. A normal finish is.", { skipped: true, line: 6 });
    f.event("session", "history keeps 1 message · your question", '"Let me add those." was printed but is in no history. Streamed text was only ever progress.', {
      line: 6,
    });
    return { id: "stream", code: STREAM_CODE, phases: f.phases };
  }

  f.event("loop", '_check_response · finish "tool_calls" ok', "The stop rules: a normal finish, no refusal, and either tool calls or answer text.", { line: 4 });

  f.phase("Run, record, report", "The batch is in history before the first tool_result event. A streamed run records what a synchronous run would.");
  f.event("loop", 'yield {"type": "tool_call", "call": add}', "The call is announced before it runs. An app must not treat this event as a receipt.", { line: 5 });
  ran = 1;
  f.event("tool", "add(a=2, b=3) → 5", "The registry decodes the complete arguments and runs the handler.", { tag: "handler", line: 6 });
  response.forEach((s) => delete s.pending);
  history.push(f.segment("model", "call add", 1), f.segment("tool", "5", 1));
  f.event("session", "add_items([assistant, tool]) · whole batch", "on_messages stores the reply and its result together, before any result is reported.", {
    size: "+2 msgs",
    line: 6,
  });
  f.event("loop", 'yield {"type": "tool_result", "message": …}', "The app shows 5. It is already in history, so what was shown is what was kept.", { seen: true, line: 7 });

  f.phase("The answer streams", "The second response streams the same way: printed as it arrives, recorded once it is complete.");
  response.splice(0, response.length);
  f.event("loop", `request #2 · ${plural(history.length, "message")}`, "The new request carries the recorded batch, so the model can read the result.", { line: 0 });
  piece("2 + 3 = 5.", 10);
  chunk('delta {"content": "2 + 3 = 5."}', "Printed at once, like the first text.", { size: "+10", seen: true });
  finish = "stop";
  chunk('finish_reason "stop" · [DONE]', "A normal finish with answer text and no calls: this response is the answer.");
  response.forEach((s) => delete s.pending);
  history.push(f.segment("model", "2 + 3 = 5.", 1));
  f.event("session", 'add_items([assistant]) · yield "done"', "The answer is recorded, then the done event hands the app the finished run.", { size: "+1 msg" });
  return { id: "stream", code: STREAM_CODE, phases: f.phases };
}

export const film = {
  title: "A tool call arrives in pieces",
  subtitle: "Streaming add(2, 3): what is shown, and when it may run",
  source: "agent/model/stream.py",
  bars: [
    { key: "response", label: "The response so far, in StreamAccumulator", capacity: 40, unit: "char" },
    { key: "history", label: "History in the session", capacity: 4, unit: "message" },
  ],
  controls: [
    {
      key: "end",
      label: "stream ends",
      options: [
        { value: "tool_calls", label: "tool_calls" },
        { value: "length", label: "length" },
        { value: "cut", label: "cut off" },
      ],
    },
  ],
  defaults: { end: "tool_calls" },
  intro: "Press play to watch the chunks arrive, or step with the arrow keys. Watch when the call becomes something that runs.",
  build: streamFilm,
};
