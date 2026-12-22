import { plural, recorder } from "./film-kit.mjs";

// The rule is set once, before the first question, and no line of the program sets it again. The project's file,
// AGENTS.md, which the people who work on the project wrote, joins it under a heading that names the file, as
// agent/runtime.py's join_project_instructions does: one system message carries both.
const RULE = { text: "Answer in one sentence.", short: "one sentence" };
export const PROJECT = {
  file: "AGENTS.md", text: "Begin with the term.", heading: "Project instructions, from AGENTS.md:",
};
const JOINED = { text: `${RULE.text}\n\n${PROJECT.heading}\n${PROJECT.text}`, short: "rule + AGENTS.md" };
const SYSTEM_CODE = [
  'system = "Answer in one sentence."',
  "project = project_instructions(workspace)",
  "system = join_project_instructions(system, project)",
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
  let current = RULE;
  let preview = true;
  const f = recorder(() => ({
    value: current.short,
    label: "current system prompt",
    detail: preview ? "next request · not sent" : `in front of ${plural(request.length - 1, "message")}`,
  }));
  f.bars.request = request;
  f.bars.kept = kept;
  // The rules are the app's, set outside the conversation: they take the app's color, not the history's. However
  // many files join it, the system prompt is one message, so it is one part of the bar.
  const head = f.segment("runtime", current.short, 1, { message: { role: "system", content: current.text } });
  const send = () => request.splice(0, request.length, head, ...kept.map((m) => ({ ...m })));
  const commit = () => kept.forEach((m) => delete m.pending);
  // The panel shows the request: before it is sent, the one the app would build now from the rules and the history;
  // once sent, the one the Request bar holds. Each message stands on two lines, its role and then its content, so no
  // line passes the film's 52 characters; a content of several lines goes on in strings Python joins, one a line.
  // `at` marks a line: "rule" or "project" the line that sets it, a number that message of the request.
  const messageLines = ({ role, content }) => {
    const [first, ...rest] = content.split(/(?<=\n)(?!\n)/).map((piece) => JSON.stringify(piece));
    const last = rest.length ? rest.length - 1 : -1;
    return [`  {"role": ${JSON.stringify(role)},`, `   "content": ${first}${last < 0 ? "}," : ""}`,
      ...rest.map((piece, at) => `     ${piece}${at === last ? "}," : ""}`)];
  };
  const inspect = (at = null, shown = preview ? [head, ...kept] : request) => {
    const lines = [`system = ${JSON.stringify(RULE.text)}`];
    if (current === JOINED) lines.push(`project = ${JSON.stringify(PROJECT.text)}  # ${PROJECT.file}`);
    lines.push("request = [");
    const starts = [];
    for (const { message } of shown) {
      starts.push(lines.length);
      lines.push(...messageLines(message));
    }
    lines.push("]");
    const line = at === null ? null : at === "rule" ? 0 : at === "project" ? 1 : starts[at];
    return { title: preview ? "Next request preview" : "Sent request", code: lines, line };
  };
  const initialView = inspect(null, []);
  const record = (actor, label, note, { at = null, ...extra } = {}) =>
    f.event(actor, label, note, { ...extra, view: inspect(at) });

  f.phase("The rules", "The app sets one rule. A second comes from AGENTS.md, a file of rules kept in the repository "
    + "the agent works in.");
  record("runtime", 'system = "Answer in one sentence."', "This rule guides every reply. Each request carries it as a system message.", {
    ...APP,
    line: 0,
    at: "rule",
  });
  current = JOINED;
  head.label = current.short;
  head.message.content = current.text;
  record("runtime", `${PROJECT.file} · ${JSON.stringify(PROJECT.text)}`,
    "The project’s own rule, read once from its file. It joins yours under a heading that names the file.", {
    ...APP,
    line: 2,
    at: "project",
  });

  f.phase("Request 1", "The app puts the rules at the front of the request and its message history, the list "
    + "messages, behind it. Only the history grows.");
  kept.push(f.segment("you", "context window?", 1, {
    message: { role: "user", content: "What is a context window?" },
  }));
  record("you", '"What is a context window?"', 'Your message joins the history, with role "user".', {
    size: "+1 msg",
    seen: true,
    line: 4,
    at: 1,
  });
  send();
  preview = false;
  record("runtime", "chat([system, *messages]) · rule + 1 message", 'The rules go first, in one message with role "system". Your message follows.', {
    ...APP,
    line: 6,
    at: 0,
  });
  kept.push(f.segment("model", "Context window: …", 1, {
    pending: true, message: { role: "assistant", content: "Context window: all a model reads." },
  }));
  record("model", '"Context window: all a model reads."', "One sentence that begins with its term, as the two rules ask.",
    { seen: true, line: 7 });
  commit();
  record("runtime", 'messages.append(r["message"]) · 2 msgs', "The history holds your question and the reply. The rules are not in it.", {
    ...APP,
    size: "+1 msg",
    line: 8,
  });

  f.phase("Request 2", "The model kept nothing, the rules included. The app builds the request again: "
    + "the same rules in front, the longer history behind it.");
  // Nothing of the first request is left, as in the film before this one: the next is built when chat() sends it.
  request.length = 0;
  preview = true;
  kept.push(f.segment("you", "a token?", 1, {
    message: { role: "user", content: "And what is a token?" },
  }));
  record("you", '"And what is a token?"', "Your second message joins the history, which now holds 3 messages.", {
    size: "+1 msg",
    seen: true,
    line: 4,
    at: 3,
  });
  send();
  preview = false;
  record("runtime", "chat([system, *messages]) · rule + 3 messages", "The same rules, sent again, in front of the whole history.", {
    ...APP,
    line: 6,
    at: 0,
  });

  f.phase("Request 2 · the answer", "The rules hold because this request carried them. The model did not remember them.");
  kept.push(f.segment("model", "Token: a piece …", 1, {
    pending: true,
    message: { role: "assistant", content: "Token: a piece of a word." },
  }));
  record("model", '"Token: a piece of a word."', "One sentence, its term first, again.", { seen: true, line: 7 });
  commit();
  record("runtime", 'messages.append(r["message"]) · 4 msgs', "The history grew by one exchange. The rules are still outside it.", {
    ...APP,
    size: "+1 msg",
    line: 8,
  });
  return { id: "system", code, initialView, phases: f.phases };
}

export const film = {
  title: "Rules in Front of Every Request",
  // The box holds the request itself, as the example builds it, not code.
  source: "examples/47_system_prompt.py",
  shows: "the request it builds",
  // As the film before it: one line of head, the setting at its right, the bars named at their left. The lesson
  // before taught the list of messages as the message history, so here it has that name.
  lean: true,
  bars: [
    { key: "request", label: "Request", capacity: 4, unit: "message" },
    { key: "kept", label: "Message history", capacity: 4, unit: "message" },
  ],
  // The lesson compares nothing, so the film has no setting: a rule is set once and stays.
  controls: [],
  defaults: {},
  build: systemFilm,
};
