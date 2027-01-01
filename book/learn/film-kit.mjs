// The pieces every film is built from. A film is a deterministic teaching model of one lesson's run:
// it never calls a provider or runs a tool, and its sizes are illustrative.

// Who did each thing. The player colors a row and a bar part by its actor; an event's `tag` can rename the chip.
// You and the model are named by the role of the messages they write, `user` and `assistant`. The app is the
// reader's own code, which calls the runtime; the loop is the runtime's Loop, which sends each model request and
// runs the calls; the runtime is the rest of its code. All three are gray: none of them writes a message.
export const ACTORS = {
  you: "user",
  app: "app",
  loop: "loop",
  model: "assistant",
  tool: "tool",
  session: "session",
  runtime: "runtime",
  error: "error",
};

// A system message has one color wherever the book draws it, in a chip, a film's bar or a lead-in's bar: the gray
// of the app's own code, which writes it. It is never the Session's violet, since the Session does not hold it.
export const SYSTEM_ACTOR = "runtime";
/** The actor whose color a row, a chip or a bar's part takes: its own, the runtime's gray for the app, or the
 *  system's for a system message, named by a chip's tag or a part's message role. */
export const actorOf = (actor, role) => (role === "system" || actor === "app" ? SYSTEM_ACTOR : actor);

// What a row of the log is, which decides the form the player draws it in: a message you or the model wrote, a step
// the app or the runtime takes, a tool call, an approval put to someone or answered, or a child run. An event that is
// a call, an approval or a child run says so with `kind`, and how it stands with `status`, a key of STATUS in
// elements.mjs; a call names its `tool`, whose icon it takes. An event that says nothing is a message when you or the
// model wrote it, and a step otherwise.
export const KINDS = ["message", "step", "call", "approval", "child"];
export const eventKind = (event) => event.kind || (event.actor === "you" || event.actor === "model" ? "message" : "step");
// The fields of a call to `tool`. A call that never ran is skipped; one with no status otherwise completed.
export const call = (tool, extra = {}) => ({ kind: "call", tool, status: extra.skipped ? "skipped" : "completed", ...extra });
// An approval put to someone, and where it stands: waiting, approved or rejected.
export const approval = (status, extra = {}) => ({ kind: "approval", status, ...extra });
// A child run, started (running) or ended (completed or error).
export const child = (status, extra = {}) => ({ kind: "child", status, ...extra });

// Collects phases and events. Each event keeps a copy of the bars and the counter as they stand after it.
export function recorder(status) {
  const phases = [];
  const bars = {};
  let nextId = 1;
  const copy = () => Object.fromEntries(Object.entries(bars).map(([key, list]) => [key, list.map((s) => ({ ...s }))]));
  return {
    phases,
    bars,
    segment(actor, label, size, extra = {}) {
      return { id: nextId++, actor, label, size, ...extra };
    },
    phase(title, takeaway) {
      phases.push({ title, takeaway, events: [] });
    },
    event(actor, label, note, extra = {}) {
      // What the app or the loop does between messages is drawn as a gray row.
      const base = { actor, label, note, line: null, aside: actor === "app" || actor === "loop" };
      phases.at(-1).events.push({ ...base, ...extra, bars: copy(), counter: status() });
    },
    // The bars as they stand now, before any event: a film that draws something first, such as a file the run
    // starts from, returns this as its `start`, which the player shows before the first event.
    opening: copy,
  };
}

// A count and its noun: "1 entry", "2 entries", "3 rows". A noun ending in a consonant and y takes "ies".
export const plural = (n, word) => `${n} ${n === 1 ? word : /[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : `${word}s`}`;
