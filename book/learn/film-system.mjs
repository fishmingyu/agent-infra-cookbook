import { plural, recorder } from "./film-kit.mjs";

// The rule is set once, before the first question, and no line of the program sets it again.
const RULE = { text: "Answer in one sentence.", short: "one sentence" };
const SYSTEM_CODE = [
  'system = "Answer in one sentence."',
  "for q in questions:",
  '    messages.append({"role": "user", "content": q})',
  '    head = {"role": "system", "content": system}',
  "    raw = client.chat([head, *messages], MODEL)",
  "    r = extract_response(raw, include_message=True)",
  '    messages.append(r["message"])',
];

// Three parties, as in the film before this one: you, the app and the model. The app's rows are not messages.
const APP = { tag: "app", aside: true };

function systemFilm() {
  const code = SYSTEM_CODE;
  const request = [];
  const kept = [];
  const current = RULE;
  let preview = true;
  const f = recorder(() => ({
    value: current.short,
    label: "current system prompt",
    detail: preview ? "next request · not sent" : `in front of ${plural(request.length - 1, "message")}`,
  }));
  f.bars.request = request;
  f.bars.kept = kept;
  // The rule is the app's, set outside the conversation: it takes the app's colour, not the Session's.
  const head = f.segment("runtime", current.short, 1, { message: { role: "system", content: current.text } });
  const send = () => request.splice(0, request.length, head, ...kept.map((m) => ({ ...m })));
  const commit = () => kept.forEach((m) => delete m.pending);
  // The panel shows the request: before it is sent, the one the app would build now from the rule and the session;
  // once sent, the one the Request bar holds. Each message stands on two lines, its role and then its content, so no
  // line passes the film's 52 characters. `line` names a line as if each message had one; the view marks the first
  // of that message's two lines.
  const inspect = (line = null, shown = preview ? [head, ...kept] : request) => ({
    title: preview ? "Next request preview" : "Sent request",
    code: [
      `system = ${JSON.stringify(current.text)}`,
      "request = [",
      ...shown.flatMap(({ message }) => [`  {"role": ${JSON.stringify(message.role)},`,
        `   "content": ${JSON.stringify(message.content)}},`]),
      "]",
    ],
    line: line === null || line === 0 ? line : 2 + 2 * (line - 2),
  });
  const initialView = inspect(null, []);
  const record = (actor, label, note, { viewLine = null, ...extra } = {}) =>
    f.event(actor, label, note, { ...extra, view: inspect(viewLine) });

  f.phase("The rule", "The app sets a general instruction for the conversation: answer in one sentence.");
  record("runtime", 'system = "Answer in one sentence."', "This rule guides replies across turns. Each request carries it as a system message.", {
    ...APP,
    line: 0,
    viewLine: 0,
  });

  f.phase("Turn 1", "The app puts the rule at the front of the request and the session behind it. Only the session grows.");
  kept.push(f.segment("you", "context window?", 1, {
    message: { role: "user", content: "What is a context window?" },
  }));
  record("you", '"What is a context window?"', 'Your message joins the session, with role "user".', {
    size: "+1 msg",
    seen: true,
    line: 2,
    viewLine: 3,
  });
  send();
  preview = false;
  record("runtime", "chat([system, *messages]) · rule + 1 message", 'The rule goes first, with role "system". Your message follows.', {
    ...APP,
    line: 4,
    viewLine: 2,
  });
  kept.push(f.segment("model", "The text it reads.", 1, {
    pending: true, message: { role: "assistant", content: "The text a model can read at once." },
  }));
  record("model", '"The text a model can read at once."', "One sentence, as the rule asks.", { seen: true, line: 5 });
  commit();
  record("runtime", 'messages.append(r["message"]) · 2 msgs', "The session holds your question and the reply. The rule is not in it.", {
    ...APP,
    size: "+1 msg",
    line: 6,
  });

  f.phase("Turn 2 · the request", "The model kept nothing, the rule included. The app builds the request again: "
    + "the same rule in front, the longer session behind it.");
  // Nothing of the first request is left, as in the film before this one: the next is built when chat() sends it.
  request.length = 0;
  preview = true;
  kept.push(f.segment("you", "a token?", 1, {
    message: { role: "user", content: "And what is a token?" },
  }));
  record("you", '"And what is a token?"', "Your second message joins the session, which now holds 3 messages.", {
    size: "+1 msg",
    seen: true,
    line: 2,
    viewLine: 5,
  });
  send();
  preview = false;
  record("runtime", "chat([system, *messages]) · rule + 3 messages", "The same rule, sent again, in front of the whole session.", {
    ...APP,
    line: 4,
    viewLine: 2,
  });

  f.phase("Turn 2 · the answer", "The rule holds because this request carried it. The model did not remember it.");
  kept.push(f.segment("model", "A piece of a word.", 1, {
    pending: true,
    message: { role: "assistant", content: "A piece of a word the model reads." },
  }));
  record("model", '"A piece of a word the model reads."', "One sentence again.", { seen: true, line: 5 });
  commit();
  record("runtime", 'messages.append(r["message"]) · 4 msgs', "The session grew by one exchange. The rule is still outside it.", {
    ...APP,
    size: "+1 msg",
    line: 6,
  });
  return { id: "system", code, initialView, phases: f.phases };
}

export const film = {
  title: "A Rule in Front of Every Request",
  // The box holds the request itself, as the example builds it, not code.
  source: "examples/47_system_prompt.py",
  shows: "the request it builds",
  // As the film before it: one line of head, the setting at its right, the bars named at their left. The lesson
  // before taught the list of messages and its name, so here it is the Session.
  lean: true,
  bars: [
    { key: "request", label: "Request", capacity: 4, unit: "message" },
    { key: "kept", label: "Session", capacity: 4, unit: "message" },
  ],
  // The lesson compares nothing, so the film has no setting: a rule is set once and stays.
  controls: [],
  defaults: {},
  build: systemFilm,
};
