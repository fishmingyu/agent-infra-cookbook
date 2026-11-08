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

function messagesFilm({ history = true } = {}) {
  const request = [];
  const kept = [];
  let requests = 0;
  const f = recorder(() => ({
    value: `${request.length} / ${kept.filter((m) => !m.pending).length}`,
    label: "messages in request / list",
    detail: `${plural(requests, "request")} sent · provider keeps 0`,
  }));
  f.bars.request = request;
  f.bars.kept = kept;
  const send = (messages) => request.splice(0, request.length, ...messages.map((m) => ({ ...m })));
  const commit = () => kept.forEach((m) => delete m.pending);

  f.phase("Turn 1", "chat() sends exactly the list it is given. The reply comes back as raw JSON text, and the app must keep it.");
  kept.push(f.segment("you", "my name is Ada", 1));
  f.event("you", '"My name is Ada."', "You type the first message. The app keeps it in its own list, messages.", {
    size: "+1 msg",
    seen: true,
    line: 0,
  });
  send(kept);
  f.event("runtime", 'body = {model, messages, "stream": false}', "chat() builds the request body from the list it was given, and nothing else.", {
    tag: "client",
    line: 1,
  });
  requests = 1;
  f.event("model", "POST /chat/completions · 1 message", "One HTTP request. Everything the model reads this turn is inside its body.", {
    tag: "provider",
    line: 1,
  });
  kept.push(f.segment("model", "Hello, Ada.", 1, { pending: true }));
  f.event("model", '200 · content "Hello, Ada." · finish stop', "The provider answers with raw JSON text. The reply is in no list yet.", {
    line: 1,
  });
  f.event("runtime", 'extract_response(raw) → "Hello, Ada."', "Only choices[0] is read. include_message=True also returns the whole message dict, ready to resend.", {
    tag: "parser",
    seen: true,
    line: 2,
  });
  commit();
  f.event("session", 'messages.append(r["message"]) · 2 msgs', "The app records the reply itself. Skip this line and no later request can carry it.", {
    tag: "messages",
    size: "+1 msg",
    line: 3,
  });

  f.phase("Between requests", "Nothing links one call to the next. The Client holds connection settings, and the provider keeps no thread.");
  send([]);
  f.event("runtime", "response read · connection closed", "chat() returns the body text and closes the connection. The request it sent is gone.", {
    tag: "client",
    line: 1,
  });
  f.event("model", "recall turn 1 on the next call", "Chat Completions has no thread id. Each call is read alone; nothing from an earlier call is added.", {
    tag: "provider",
    skipped: true,
  });
  f.event("runtime", "Client keeps base_url, api_key, timeout", "The client holds connection settings only. Reusing it, or the same model name, restores no messages.", {
    tag: "client",
    line: 1,
  });

  f.phase(
    "Turn 2 · the request",
    history
      ? "The app appends your question and sends its whole list. The fact about Ada travels as messages[0]."
      : "The app still holds both earlier messages, but this request carries one. Keeping history is not sending it.",
  );
  kept.push(f.segment("you", "what is my name?", 1));
  f.event("you", '"What is my name?"', "Your second message joins the app's list, which now holds 3 messages.", {
    size: "+1 msg",
    seen: true,
    line: 4,
  });
  send(history ? kept : kept.slice(-1));
  f.event(
    "you",
    history ? "sent = messages · 3 messages" : "sent = messages[-1:] · 1 message",
    history
      ? "The whole list goes into the body, in order: your fact, the reply, then the question."
      : "The slice keeps only the last message. Both earlier messages stay behind.",
    { tag: "app", line: 5 },
  );
  if (!history) {
    f.event("session", '"My name is Ada." · left out of the body', "The fact is still in the app's list. It never leaves the process, so the model cannot read it.", {
      tag: "messages",
      skipped: true,
      line: 5,
    });
  }
  requests = 2;
  f.event("model", `POST /chat/completions · ${plural(request.length, "message")}`, "Same client, same model, same endpoint as turn 1. Only the body differs.", {
    tag: "provider",
    line: 6,
  });

  f.phase(
    "Turn 2 · the answer",
    history
      ? "The model finds the name in the request it was sent. Conversation memory is the list your program keeps and resends."
      : "The model answered correctly from its evidence. The bug is the line that built the request.",
  );
  f.event(
    "model",
    history ? 'reads messages[0]: "My name is Ada."' : 'finds "My name is Ada." in its input',
    history
      ? "The name is evidence inside this request. The model needs no memory of turn 1."
      : "The body holds one message, the question. Nothing in it names you.",
    { skipped: !history, line: 6 },
  );
  kept.push(f.segment("model", history ? "Your name is Ada." : "I don't know.", 1, { pending: true }));
  f.event(
    "model",
    history ? 'content "Your name is Ada."' : `content "I don't know your name."`,
    history
      ? "A grounded answer. The app shows it once extract_response has read it."
      : "A model might guess a name. Saying it has no evidence is the correct answer to this request.",
    { seen: true, line: 6 },
  );
  commit();
  f.event(
    "session",
    'messages.append(r["message"]) · 4 msgs',
    history
      ? "The list grows by one exchange per turn. The next request will carry all 4 messages, plus the new one."
      : "The app's list is complete and correct. It just was not sent.",
    { tag: "messages", size: "+1 msg", line: 3 },
  );
  return { id: "messages", code: MESSAGES_CODE, phases: f.phases };
}

export const film = {
  title: "What the model sees of a chat",
  subtitle: "Tell it your name, then ask for it in the next request",
  source: "agent/model/client.py",
  bars: [
    { key: "request", label: "The request body carries", capacity: 4, unit: "message" },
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
