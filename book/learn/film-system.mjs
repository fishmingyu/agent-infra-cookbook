import { plural, recorder } from "./film-kit.mjs";

const RULES = {
  sentence: { text: "Answer in one sentence.", short: "one sentence" },
  french: { text: "Answer in French.", short: "in French" },
};

// The line that replaces the rule is part of the program only when the switch asks for another rule.
const systemCode = (changed) => [
  'system = "Answer in one sentence."',
  "for q in questions:",
  '    messages.append({"role": "user", "content": q})',
  '    head = {"role": "system", "content": system}',
  "    raw = client.chat([head, *messages], MODEL)",
  "    r = extract_response(raw, include_message=True)",
  '    messages.append(r["message"])',
  ...(changed ? ['    system = "Answer in French."'] : []),
];

// Three parties, as in the film before this one: you, the app and the model. The app's rows are not messages.
const APP = { tag: "app", aside: true };

function systemFilm({ rule = "sentence" } = {}) {
  const changed = rule !== "sentence";
  const code = systemCode(changed);
  const request = [];
  const kept = [];
  let current = RULES.sentence;
  let preview = true;
  const f = recorder(() => ({
    value: current.short,
    label: "current system prompt",
    detail: preview ? "next request · not sent" : `in front of ${plural(request.length - 1, "message")}`,
  }));
  f.bars.request = request;
  f.bars.kept = kept;
  let head = f.segment("session", current.short, 1, { message: { role: "system", content: current.text } });
  const send = () => request.splice(0, request.length, head, ...kept.map((m) => ({ ...m })));
  const commit = () => kept.forEach((m) => delete m.pending);
  const inspect = (line = null) => ({
    title: preview ? "Next request preview" : "Sent request",
    code: [
      `system = ${JSON.stringify(current.text)}`,
      "request = [",
      ...request.map(({ message }) => `  {"role": ${JSON.stringify(message.role)}, "content": ${JSON.stringify(message.content)}},`),
      "]",
    ],
    line,
  });
  const initialView = inspect();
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

  f.phase(
    "Between requests",
    changed
      ? "The app replaces the rule. The session is not touched: the English reply stays as it was."
      : "The model keeps nothing between calls, the rule included. The app still holds it.",
  );
  preview = true;
  send();
  record("runtime", "next request · not sent", "Each call is stateless. The app keeps the next request preview here.", { ...APP });
  if (changed) {
    current = RULES[rule];
    head = { ...head, label: current.short, message: { role: "system", content: current.text } };
    request[0] = head;
    record("runtime", `system = "${current.text}"`, "The app replaces the rule. Nothing in the session changes.", {
      ...APP,
      line: 7,
      viewLine: 0,
    });
  }

  f.phase(
    "Turn 2 · the request",
    changed
      ? "The request is built again: the new rule in front, the same session behind it."
      : "The request is built again: the same rule in front, the longer session behind it.",
  );
  kept.push(f.segment("you", "a token?", 1, {
    message: { role: "user", content: "And what is a token?" },
  }));
  send();
  record("you", '"And what is a token?"', "Your second message joins the session, which now holds 3 messages.", {
    size: "+1 msg",
    seen: true,
    line: 2,
    viewLine: 5,
  });
  send();
  preview = false;
  record(
    "runtime",
    "chat([system, *messages]) · rule + 3 messages",
    changed
      ? "The new rule goes in front. Behind it are the same 3 messages, the English reply among them."
      : "The same rule, sent again, in front of the whole session.",
    { ...APP, line: 4, viewLine: 2 },
  );

  f.phase(
    "Turn 2 · the answer",
    changed
      ? "The new rule holds from the very next request, and no stored message was rewritten."
      : "The rule holds because this request carried it. The model did not remember it.",
  );
  kept.push(f.segment("model", changed ? "Un morceau de mot." : "A piece of a word.", 1, {
    pending: true,
    message: { role: "assistant", content: changed ? "Un morceau de mot que le modèle lit." : "A piece of a word the model reads." },
  }));
  record(
    "model",
    changed ? '"Un morceau de mot que le modèle lit."' : '"A piece of a word the model reads."',
    changed ? "French, one request after the app changed the rule." : "One sentence again.",
    { seen: true, line: 5 },
  );
  commit();
  record(
    "runtime",
    'messages.append(r["message"]) · 4 msgs',
    changed
      ? "The session holds an English reply and a French one. The rule that shaped each is not in it."
      : "The session grew by one exchange. The rule is still outside it.",
    { ...APP, size: "+1 msg", line: 6 },
  );
  return { id: "system", code, initialView, phases: f.phases };
}

export const film = {
  title: "A Rule in Front of Every Request",
  subtitle: "Set a rule, then pick the rule for the second turn",
  source: "agent/loop.py",
  // As the film before it: one line of head, the setting at its right, the bars named at their left. The lesson
  // before taught the list of messages and its name, so here it is the Session.
  lean: true,
  bars: [
    { key: "request", label: "Request", capacity: 4, unit: "message" },
    { key: "kept", label: "Session", capacity: 4, unit: "message" },
  ],
  // The setting names the rule itself: what the second request is sent under. Keeping the first rule and replacing
  // it are the two choices, said as the rule the reader will see in front of that request.
  controls: [
    {
      key: "rule",
      label: "Rule for turn 2",
      options: [
        { value: "sentence", label: "One sentence" },
        { value: "french", label: "In French" },
      ],
    },
  ],
  defaults: { rule: "sentence" },
  replayOnChange: false,
  settingHint: "Change it to compare the current step.",
  intro: "Press play to watch two requests, or step with the arrow keys. Watch where the rule sits, and what changes when the app replaces it.",
  build: systemFilm,
};
