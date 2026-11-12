import { plural, recorder } from "./film-kit.mjs";

const MESSAGES_CODE = [
  'messages = [{"role": "user", "content": intro}]',
  "raw = client.chat(messages, model=MODEL)",
  "r = extract_response(raw, include_message=True)",
  'messages.append(r["message"])',
  'messages.append({"role": "user", "content": ask})',
  "sent = messages if history else messages[-1:]",
  "raw = client.chat(sent, model=MODEL)",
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

  f.phase("Turn 1", "The app sends its list, and the model answers from it. The app must keep the reply itself.");
  kept.push(f.segment("you", "my name is Ada", 1));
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

  f.phase("Between requests", "Nothing links one call to the next. The model keeps no record of the request it just answered.");
  send([]);
  f.event("model", "recall turn 1 on the next call", "Each call is read alone. Reusing the same client or the same model name brings nothing back.", {
    skipped: true,
  });

  f.phase(
    "Turn 2 · the request",
    history
      ? "The app appends your question and sends its whole list. The fact about Ada travels as messages[0]."
      : "The app still holds both earlier messages, but this request carries only your question.",
  );
  kept.push(f.segment("you", "what is my name?", 1));
  f.event("you", '"What is my name?"', "Your second message joins the app's list, which now holds 3 messages.", {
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
    f.event("runtime", '"My name is Ada." · left out of the request', "The fact is still in the app's list. It never leaves the app, so the model cannot read it.", {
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
  f.event(
    "model",
    history ? 'reads messages[0]: "My name is Ada."' : 'finds "My name is Ada." in its input',
    history
      ? "The name is evidence inside this request. The model needs no memory of turn 1."
      : "The request holds one message, the question. Nothing in it names you.",
    { skipped: !history, line: 6 },
  );
  kept.push(f.segment("model", history ? "Your name is Ada." : "I don't know.", 1, { pending: true }));
  f.event(
    "model",
    history ? '"Your name is Ada."' : `"I don't know your name."`,
    history
      ? "An answer grounded in the request."
      : "A model might guess a name. Saying it has no evidence is the correct answer to this request.",
    { seen: true, line: 6 },
  );
  commit();
  f.event(
    "runtime",
    'messages.append(r["message"]) · 4 msgs',
    history
      ? "The list grows by one exchange per turn. The next request will carry all 4 messages, plus the new one."
      : "The app's list is complete and correct. It just was not sent.",
    { ...APP, size: "+1 msg", line: 3 },
  );
  return { id: "messages", code: MESSAGES_CODE, phases: f.phases };
}

export const film = {
  title: "What the model sees of a chat",
  subtitle: "Tell it your name, then ask for it in the next request",
  source: "agent/model/client.py",
  bars: [
    { key: "request", label: "The request carries", capacity: 4, unit: "message" },
    { key: "kept", label: "The app's messages list", capacity: 4, unit: "message" },
  ],
  controls: [
    {
      key: "history",
      label: "history",
      options: [
        { value: true, label: "True" },
        { value: false, label: "False" },
      ],
    },
  ],
  defaults: { history: true },
  intro: "Press play to watch two requests, or step with the arrow keys. Compare what the request carries with what the app keeps.",
  build: messagesFilm,
};
