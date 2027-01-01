import { call, recorder } from "./film-kit.mjs";

const AGENT_MESSAGES_CODE = [
  "def send(self, sender, to, text):  # send_message",
  "    return self.board.send(sender, to, text)",
  "def __call__(self):  # a mailbox, as a Loop's inbox",
  "    return [notice(mail) for mail in self.settle()]",
  "# the other agent's Loop, before each request",
  "self._commit(run, self.inbox())",
];

// examples/84_message_an_agent.py: two clerks whose lists share receipt 42, in its three runs. `message` says which:
// none; the travel clerk's message in time, while the meals clerk's first read is under way; or the same one too late,
// while the meals clerk reads 42 itself. Each clerk runs in a thread of its own, and the events stand in the order the
// example gives their steps. A Session stores a call with its result, so a read joins the bar once it returns.
const FOUND = {
  "42": "room 389.00, dinner 44.00",
  "41, 43": "train 96.40, flight 412.80",
  "51, 52, 53": "38.50, 61.20, 27.90",
};

function agentMessagesFilm({ message = "time" } = {}) {
  let reads = 0;
  let doing = "starting"; // what the meals clerk is at, which decides whether a message is in time
  const sessions = { travel: [], meals: [] };
  const mailbox = [];
  const f = recorder(() => ({
    value: ["not read", "read once", "read twice"][reads],
    label: "receipt 42",
    over: reads === 2,
    detail: `meals clerk: ${doing}`,
  }));
  Object.assign(f.bars, { travel: sessions.travel, mailbox, meals: sessions.meals });
  const store = (who, ...entries) => sessions[who].push(...entries.map(([actor, label]) => f.segment(actor, label, 1)));
  const start = (who, list, note) => {
    store(who, ["you", "list"]);
    f.event("app", `team.add("${who}", …) · receipts ${list}`, note);
  };
  const asks = (who, numbers, note) => {
    if (who === "meals") doing = `reading ${numbers}`;
    f.event("model", `tool_calls · read_receipts(${numbers})`, note, { tag: who });
  };
  const returns = (who, numbers, note) => {
    if (who === "meals") doing = "before its next request";
    store(who, ["model", "call"], ["tool", "result"]);
    f.event("tool", `read_receipts(${numbers}) → ${FOUND[numbers]}`, note, { ...call("read_receipts"), tag: who });
  };
  const tells = () => {
    f.event("model", 'tool_calls · send_message("meals", …)',
      "The text: “Receipt 42 is a hotel bill: room 389.00, dinner 44.00.”", { tag: "travel" });
    store("travel", ["model", "call"], ["tool", "result"]);
    mailbox.push(f.segment("tool", "from travel", 1, { pending: true }));
    f.event("tool", 'send_message → {"id": 1, "to": "meals"}',
      "The message is in the meals clerk’s mailbox, with its sender’s name, which the app wrote.",
      { ...call("send_message"), tag: "travel", line: 1 });
  };
  // Before each request the Loop asks the mailbox; what waits there joins the Session, and then the request is sent.
  const nothingWaits = (note) => f.event("loop", "inbox() → nothing", note, { tag: "meals", line: 3 });
  const messageWaits = (note) => {
    f.event("loop", "inbox() → 1 message, from travel", note, { tag: "meals", line: 3 });
    mailbox.length = 0;
    store("meals", ["runtime", "notice"]);
    f.event("session", 'notice · [Team message] {"from": "travel", …}',
      "The message joins the Session as a notice, and the mailbox is empty again.", { tag: "meals", line: 5 });
  };
  const answers = (who, text, note) => {
    if (who === "meals") doing = "done";
    store(who, ["model", "answer"]);
    f.event("model", `content · "${text}"`, note, { tag: who });
  };
  const counts = (times, note) => f.event("app", `receipt 42 was read ${times}`, note, { seen: true });
  const MEALS = "Meals: 4 receipts, 171.60 EUR.";
  const TRAVEL = "Travel: 3 receipts, 898.20 EUR.";

  f.phase("Two lists, one receipt",
    "Two agents work at the same time, each in a Session of its own. Receipt 42 is on both lists.");
  start("travel", "42, 41, 43", "The app gives the travel clerk its list, and tells it the meals clerk’s.");
  start("meals", "51, 52, 53, 42", "The meals clerk starts beside it, in a Session of its own.");
  asks("meals", "51, 52, 53", "It begins with the first three receipts on its list.");
  if (message === "late")
    returns("meals", "51, 52, 53", "This time its read returns first. One receipt on its list is left: 42.");
  asks("travel", "42", "Receipt 42 comes first on the travel clerk’s list.");
  reads = 1;
  returns("travel", "42", "A hotel bill with a dinner on it. The call and its result join the Session together.");

  if (message === "none") {
    f.phase("No message", "Nothing in the meals clerk’s Session tells it what receipt 42 says.");
    returns("travel", "41, 43", "The travel clerk goes on with the rest of its list, and tells nobody what 42 says.");
    returns("meals", "51, 52, 53", "The read returns. One receipt on its list is left: 42.");
    nothingWaits("The mailbox is empty, so the next request holds only what the meals clerk read itself.");
    asks("meals", "42", "So it asks for the last receipt on its list.");
    reads = 2;
    returns("meals", "42", "The same bill, read a second time.");
    f.phase("Two totals", "Both totals are right, but one receipt was read twice.");
    answers("travel", TRAVEL, "389.00 + 96.40 + 412.80: of receipt 42 it takes the room.");
    answers("meals", MEALS, "38.50 + 61.20 + 27.90 + 44.00: of receipt 42 it takes the dinner.");
    counts("twice", "The example counts the numbers its read_receipts tool was given.");
    return { id: "agent-messages", code: AGENT_MESSAGES_CODE, phases: f.phases };
  }

  if (message === "late") {
    f.phase("Read again", "The meals clerk reaches receipt 42 before any message does.");
    nothingWaits("No message waits yet, so the request is sent as it is.");
    asks("meals", "42", "It asks for the last receipt on its list.");
    reads = 2;
    f.event("tool", "read_receipts(42) · running", "The tool reads the bill a second time. It has not returned yet.",
      { ...call("read_receipts", { status: "running" }), tag: "meals" });
  }
  f.phase("The message", message === "late"
    ? "The same message, but the read it could have saved has already begun."
    : "The message waits in the mailbox while the meals clerk reads. It interrupts nothing.");
  tells();
  returns("travel", "41, 43", "The travel clerk does not wait for the meals clerk: it goes on with its list.");

  f.phase("Before the next request",
    "The Loop adds what waits in the mailbox to the Session, and then sends the next request.");
  if (message === "late") returns("meals", "42", "The read returns, so the Session already holds the whole bill.");
  else returns("meals", "51, 52, 53", "The read returns. One receipt on its list is left: 42.");
  messageWaits("The next request is about to be sent, so the Loop asks the mailbox what has come.");
  f.event("loop", `request #${message === "late" ? 3 : 2} · ${sessions.meals.length} entries`, message === "late"
    ? "The message goes along, and says what the meals clerk has read already."
    : "The message goes along, so the model sees the dinner on receipt 42: 44.00.", { tag: "meals" });
  answers("meals", MEALS, message === "late" ? "The same answer it would have given without the message."
    : "38.50 + 61.20 + 27.90 + 44.00. It answers without reading receipt 42.");

  f.phase("Two totals", message === "late"
    ? "A message can change only what comes next. This one came after the read."
    : "Both totals are right, and receipt 42 was read once.");
  answers("travel", TRAVEL, "389.00 + 96.40 + 412.80: of receipt 42 it takes the room.");
  counts(message === "late" ? "twice" : "once", "The example counts the numbers its read_receipts tool was given.");
  return { id: "agent-messages", code: AGENT_MESSAGES_CODE, phases: f.phases };
}

export const film = {
  title: "One Message, in Time or Too Late",
  source: "agent/ext/agents/team.py",
  bars: [
    { key: "travel", label: "travel clerk’s Session", capacity: 8, unit: "entry" },
    { key: "mailbox", label: "meals clerk’s mailbox · not yet read", capacity: 1, unit: "message" },
    { key: "meals", label: "meals clerk’s Session", capacity: 8, unit: "entry" },
  ],
  controls: [
    {
      key: "message",
      label: "the message",
      options: [
        { value: "none", label: "none" },
        { value: "time", label: "in time" },
        { value: "late", label: "too late" },
      ],
    },
  ],
  defaults: { message: "time" },
  build: agentMessagesFilm,
};
