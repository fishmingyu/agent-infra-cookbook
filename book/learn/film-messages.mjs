import { plural, recorder } from "./film-kit.mjs";

// examples/66_message_history.py, lines 32 to 46, without the lines that print: both turns, each to its append.
const MESSAGES_CODE = [
  'messages = [{"role": "user", "content": INTRO}]',
  "raw = client.chat(messages, model=MODEL)",
  "r = extract_response(raw, include_message=True)",
  'messages.append(r["message"])',
  'messages.append({"role": "user", "content": ASK})',
  "sent = messages if history else messages[-1:]",
  "raw = client.chat(sent, model=MODEL)",
  "r = extract_response(raw, include_message=True)",
  'messages.append(r["message"])',
];

// Three parties: you, the app that keeps the list and sends requests, and the model. The app's rows are not messages.
const APP = { tag: "app", aside: true };

function messagesFilm({ history = true } = {}) {
  const request = [];
  const kept = [];
  let requests = 0;
  const f = recorder(() => ({
    value: `${request.length} / ${kept.filter((m) => !m.pending).length}`,
    label: "messages in request / list",
    detail: `${plural(requests, "request")} sent · model keeps 0`,
  }));
  f.bars.request = request;
  f.bars.kept = kept;
  const send = (messages) => request.splice(0, request.length, ...messages.map((m) => ({ ...m })));
  const commit = () => kept.forEach((m) => delete m.pending);

  f.phase("Turn 1", "The app sends its list and the model answers from it, keeping no record. The app must keep the reply itself.");
  kept.push(f.segment("you", "My name is Ada.", 1));
  f.event("you", '"My name is Ada."', 'You type the first message. The app keeps it in its list, messages, with role "user".', {
    size: "+1 msg",
    seen: true,
    line: 0,
  });
  send(kept);
  requests = 1;
  f.event("runtime", "chat(messages) · 1 message", "One request. Everything the model reads this turn is inside it.", {
    ...APP,
    line: 1,
  });
  kept.push(f.segment("model", "Hello, Ada.", 1, { pending: true }));
  f.event("model", '"Hello, Ada."', "The model answers from that one message. The reply is in no list yet.", {
    seen: true,
    line: 2,
  });
  commit();
  f.event("runtime", 'messages.append(r["message"]) · 2 msgs', 'The app records the reply itself, with role "assistant". Skip this line and no later request can carry it.', {
    ...APP,
    size: "+1 msg",
    line: 3,
  });

  f.phase(
    "Turn 2 · the request",
    history
      ? "The app appends your question and sends its whole list. The fact about Ada travels as messages[0]."
      : "The app still holds both earlier messages, but this request carries only your question.",
  );
  // Nothing of the first request is left: the next one is built from the app's list alone.
  send([]);
  kept.push(f.segment("you", "What is my name?", 1));
  f.event("you", '"What is my name?"', "Your second message joins the app’s list, which now holds 3 messages.", {
    size: "+1 msg",
    seen: true,
    line: 4,
  });
  send(history ? kept : kept.slice(-1));
  requests = 2;
  f.event(
    "runtime",
    history ? "chat(messages) · 3 messages" : "chat(messages[-1:]) · 1 message",
    history
      ? "The whole list goes into the request, in order: your fact, the reply, then the question."
      : "The slice keeps only the last message. Both earlier messages stay behind.",
    { ...APP, line: 6 },
  );
  if (!history) {
    f.event("runtime", '"My name is Ada." · left out of the request', "The fact is still in the app’s list. It never leaves the app, so the model cannot read it.", {
      ...APP,
      skipped: true,
      line: 5,
    });
  }

  f.phase(
    "Turn 2 · the answer",
    history
      ? "The model finds the name in the request it was sent. Conversation memory is the list your program keeps and resends."
      : "The model answered correctly from what it was sent. The bug is the line that built the request.",
  );
  kept.push(f.segment("model", history ? "Your name is Ada." : "I don't know your name.", 1, { pending: true }));
  f.event(
    "model",
    history ? '"Your name is Ada."' : `"I don't know your name."`,
    history
      ? "An answer grounded in the request."
      : "A model might guess a name. Saying it has no evidence is the correct answer to this request.",
    { seen: true, line: 7 },
  );
  commit();
  f.event(
    "runtime",
    'messages.append(r["message"]) · 4 msgs',
    history
      ? "The list grows by one exchange per turn. The next request will carry all 4 messages, plus the new one."
      : "The app’s list is complete and correct. It just was not sent.",
    { ...APP, size: "+1 msg", line: 8 },
  );
  return { id: "messages", code: MESSAGES_CODE, phases: f.phases };
}

export const film = {
  title: "The Model Keeps No History",
  source: "examples/66_message_history.py",
  lines: [32, 46],
  // One line of head, the setting at its right, and the two bars named at their left: what this request holds,
  // and the history the app keeps.
  lean: true,
  bars: [
    { key: "request", label: "Request", capacity: 4, unit: "message" },
    { key: "kept", label: "Message history", capacity: 4, unit: "message" },
  ],
  controls: [
    {
      key: "history",
      label: "Send history",
      options: [
        { value: true, label: "Yes" },
        { value: false, label: "No" },
      ],
    },
  ],
  defaults: { history: true },
  build: messagesFilm,
};
