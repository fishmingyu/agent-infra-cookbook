
// The diagrams show one mechanism at a time. The corresponding films retain the full event traces
// and alternative settings. Within a diagram, a frame changes only the cells named in that frame.
const row =(name, part) => ({ name, part });
const cell = (id, title, detail = "") => ({ id, title, detail });
const bar = (id, row, column, span, title) => ({ ...cell(id, title), row, column, span });
const stage = (name, ...frames) => ({ name, frames });
// `sequence` sends a frame's transfers one after another; `hold` keeps the sentence back while the scene moves; `then`
// names the cells whose change is an effect of what the transfers carry, so they change once those have landed;
// `cascade` lists groups of cells that follow one cause in order, a `stagger` apart, from where the pill lands or,
// where nothing travels, from the frame's start. `names` lists the cells the sentence is about, which a phone keeps
// in view over the rest of what the frame changes (lesson-diagrams.mjs, followRows).
const frame = (caption, changes = {}, { during, links = [], time, transfers = [], sequence = false, hold, then = [],
  cascade = [], names } = {}) => ({ caption, during, changes, links, time, transfers, sequence, hold, then, cascade,
  names });
const state = (status, tone = "active", detail) => ({ status, tone, detail });
const move = (from, to, text) => ({ from, to, text });
// Handoffs' pills go down (or up) their own column (lesson-diagram-motion.mjs), never across another role's rows.
const down = (from, to, text) => ({ ...move(from, to, text), path: "column" });

// The team in Programmatic Tools, as members() and expense() return it in examples/20_programmatic.py.
export const programMembers = [["eli", 310], ["bo", 275], ["cy", 420]];
export const programCode = 'total = 0\nfor person in members():\n    row = expense(member=person)\n    total = total + row["amount"]\nresult = total';
const dollars = amount => "$" + amount.toLocaleString("en-US");
const capital = name => name[0].toUpperCase() + name.slice(1);
const word = n => ["zero", "one", "two", "three", "four", "five", "six", "seven"][n] ?? String(n);
const programTotal = programMembers.reduce((sum, [, amount]) => sum + amount, 0);
// What the user asks and the model answers in examples/20_programmatic.py, as it sends and prints them.
export const programAsk = "Total the approved expenses for my team.";
export const programAnswer = `Approved total: ${dollars(programTotal)}.`;
const shown = detail => state("", "quiet", detail);
const requests = n => `${n} model request${n === 1 ? "" : "s"}`;
// A Context row says who wrote it; a Tools item is a call and what it returned.
const message = (id, role, text, prose = role === "user") => ({ ...cell(id, text), role, prose });
const called = (id, text) => ({ ...cell(id, text), kind: "call" });
const expenseCall = name => `expense(member="${name}")`;
const programCalls = [
  ["members", "members()", programMembers.map(([name]) => name).join(" · ")],
  ...programMembers.map(([name, amount]) => [name, expenseCall(name), dollars(amount)]),
];
// One call: the model's request adds its call to Context; then the call goes up to Tools and its result comes down.
const oneCall = (n, name, call, result) => {
  const said = name === "members" ? "Tools reads the members, and **the list enters Context**, which builds every later request."
    : `Tools reads them, and **${result} enters Context**.`;
  return [
    frame(n === 1 ? "Request 1: the model asks for **the member list**." : `Request ${n}: the model asks for **${capital(name)}’s expenses**.`, {
      [`l-ask-${n}`]: shown(), "l-requests": shown(requests(n)),
    }),
    frame(said, { [`l-run-${n}`]: shown(`→ ${result}`), [`l-got-${n}`]: shown() }, {
      during: said, sequence: true,
      transfers: [move(`l-ask-${n}`, `l-run-${n}`, call), move(`l-run-${n}`, `l-got-${n}`, result)],
    }),
  ];
};

// The rows a frame of Programmatic Tools adds, marked (`ok`) for that frame alone, so the row its sentence names is
// found among the others: each row of `keys` a frame first shows takes the mark, and the next frame clears it.
const markAdded = (stages, keys) => {
  let marked = {};
  return stages.map(({ name, frames }) => ({ name, frames: frames.map(each => {
    const changes = { ...each.changes };
    const fresh = Object.fromEntries(Object.entries(changes)
      .filter(([key, update]) => keys.includes(key) && update.tone === "quiet" && !(key in marked)));
    for (const [key, update] of Object.entries(marked)) if (!(key in changes)) changes[key] = update;
    for (const [key, update] of Object.entries(fresh)) changes[key] = { ...update, tone: "ok" };
    marked = fresh;
    return { ...each, changes };
  }) }));
};

// Handoffs: the roles of examples/52_handoffs.py, each its section of the system prompt and the tools a request offers
// while it is active, its own and then a transfer for each role it may hand to, as the example prints them.
export const HANDOFF_ROLES = [
  ["triage", "You are triage. Hand questions about expenses and refunds to policy, and changes to the report to "
    + "writer. Do not answer yourself.", ["transfer_to_policy", "transfer_to_writer"]],
  ["policy", "You are policy. Answer from the expense policy, which read_policy returns. Hand changes to the report "
    + "to writer.", ["read_policy", "transfer_to_triage", "transfer_to_writer"]],
  ["writer", "You are writer. Change the July report with the draft tools, then say what changed.",
    ["read_draft", "add_to_draft", "transfer_to_policy"]],
];
export const HANDOFF_ANSWERS = ["It was rejected under the expense policy: hotel refunds need an itemized receipt, "
  + "and a card statement is not one.", "Added it to the July report."];
// What each request sends, as examples/52_handoffs.py sends it: the agent's system prompt with the active role's
// section after it, the tools it offers, and the history, every message of the conversation so far, a call as its
// tool's name and its arguments. `HANDOFF_SENT` is each request's role and how many of the history's messages it
// carries, after the system prompt.
export const HANDOFF_SYSTEM = "You help with expense reports.";
export const HANDOFF_HISTORY = [
  ["user", "Why was my hotel refund rejected?"],
  ["assistant", "transfer_to_policy({})"],
  ["tool", '{"from": "triage", "to": "policy"}'],
  ["assistant", 'read_policy({"topic": "hotel"})'],
  ["tool", "hotel refunds need an itemized receipt, and a card statement is not one"],
  ["assistant", HANDOFF_ANSWERS[0]],
  ["user", "Add it to the July report"],
  ["assistant", "transfer_to_writer({})"],
  ["tool", '{"from": "policy", "to": "writer"}'],
  ["assistant", `add_to_draft({"line": "${HANDOFF_ANSWERS[0]}"})`],
  ["tool", '{"month": "July", "lines": 1}'],
];
export const HANDOFF_SENT = [["triage", 1], ["policy", 3], ["policy", 5], ["policy", 7], ["writer", 9], ["writer", 11]];
// A role, each tool it is offered, and a place of the runtime's under the three: what you wrote last, the extension's
// state and the reply's batch, one at a time. Under them the Request panel: what the next request sends, the active
// role's section and its tools, each role's in one place, and the history, the messages each request adds after
// those of the one before (`sent-N`).
const role = (id, section) => ({ ...cell(id, capital(id)), kind: "role", section });
const offered = (owner, name) => ({ ...cell(`${owner}-${name}`, name), kind: "tool", member: owner });
const place = (id, title, detail = "") => ({ ...cell(id, title, detail), kind: "place" });
const reply = (id, title) => ({ ...cell(id, title), kind: "reply" });
const sentRole = (id, part) => ({ ...cell(`sent-${part}-${id}`, id), kind: `sent-${part}`, of: id });
const sentGroup = n => ({ ...cell(`sent-${n}`, `Request ${n}`), kind: "sent",
  earlier: HANDOFF_SENT[n - 2]?.[1] ?? 0, said: HANDOFF_HISTORY.slice(HANDOFF_SENT[n - 2]?.[1] ?? 0, HANDOFF_SENT[n - 1][1])
    .map(([speaker, text]) => ({ role: speaker, text, prose: speaker === "user" || (speaker === "assistant" && !text.endsWith(")")) })) });
// What the active role does and what changes with it: its head and its tools light, every other role's go quiet.
const activeRole = name => Object.fromEntries(HANDOFF_ROLES.flatMap(([id, , tools]) => [
  [id, id === name ? state("Active", "active", "") : state("", "quiet", "")],
  ...tools.map(tool => [`${id}-${tool}`, state("", id === name ? "active" : "quiet", "")])]));
const roleCells = name => [name, ...HANDOFF_ROLES.find(([id]) => id === name)[2].map(tool => `${name}-${tool}`)];
// Request `n` as it is sent, in the panel: its number and how many messages it carries; the role's section and tools,
// marked where the role is new, the last role's gone; and the messages it adds, marked. The next frame clears the
// marks (settled): the messages the last request added stay `active`, the latest, which is all a phone shows of
// the history, under how many came before; the earlier ones go `quiet` with the next request.
const sent = n => {
  const [name, count] = HANDOFF_SENT[n - 1], [before] = HANDOFF_SENT[n - 2] ?? [];
  return {
    sent: state(`Request ${n}`, "active", `${count + 1} messages`),
    ...(name === before ? {} : Object.fromEntries(HANDOFF_ROLES.flatMap(([id]) => ["section", "tools"].map(part =>
      [`sent-${part}-${id}`, id === name ? state("", "ok", "") : state("", "idle", "")])))),
    ...(n > 1 ? { [`sent-${n - 1}`]: shown("") } : {}),
    [`sent-${n}`]: state("", "ok", ""),
  };
};
const sentCells = n => Object.keys(sent(n)).filter(key => !key.startsWith("sent-") || sent(n)[key].tone === "ok");
// A request whose messages were shown before it was sent, as request 2's are, has its history's mark cleared already.
const settled = (n, history = true) => ({
  ...(HANDOFF_SENT[n - 1][0] === HANDOFF_SENT[n - 2]?.[0] ? {} : Object.fromEntries(["section", "tools"].map(part =>
    [`sent-${part}-${HANDOFF_SENT[n - 1][0]}`, shown("")]))),
  ...(history ? { [`sent-${n}`]: state("", "active", "") } : {}),
});

export const lessonDiagrams = {
  program: {
    title: "One Total for Three Team Members’ Expenses",
    // For a title set outside the figure: what the figure compares.
    code: programCode,
    cells: [
      message("l-user", "user", programAsk),
      ...programCalls.flatMap(([, call, result], index) => [
        message(`l-ask-${index + 1}`, "assistant", `tool_calls: ${call}`),
        called(`l-run-${index + 1}`, call),
        message(`l-got-${index + 1}`, "tool", result),
      ]),
      message("l-sum", "assistant", `${programMembers.map(([, amount]) => dollars(amount)).join(" + ")} = ${dollars(programTotal)}`),
      { ...cell("l-requests", "", requests(0)), kind: "count" },
      message("r-user", "user", programAsk),
      // The call carries the program as its code: its first two lines show, and the rest stands in Tools' item.
      { ...message("r-ask", "assistant", "tool_calls: run_program(code="), opening: programCode.split("\n").slice(0, 2) },
      { ...cell("r-run", "run_program(code)"), kind: "program" },
      message("r-got", "tool", `${dollars(programTotal)} · ${programCalls.length} calls`),
      message("r-answer", "assistant", programAnswer, true),
      { ...cell("r-requests", "", requests(0)), kind: "count" },
      // On a phone, where the two ways stand one under the other, both totals side by side under them, so the last
      // frame shows the two at once (lesson-diagrams.css); a wider card shows them in the two Contexts' heads.
      { ...cell("totals", "Model requests for the same total"), kind: "totals",
        ways: [["One call at a time", requests(programCalls.length + 1)], ["One program", requests(2)]] },
    ],
    stages: markAdded([
      stage("One call at a time",
        frame(`The user asks for **one total** for ${word(programMembers.length)} team members’ approved expenses.`, { "l-user": shown() }),
        ...programCalls.flatMap(([name, call, result], index) => oneCall(index + 1, name, call, result)),
        frame(`Request ${programCalls.length + 1}: the model adds the ${word(programMembers.length)} amounts **itself**.`, {
          "l-sum": shown(), "l-requests": shown(requests(programCalls.length + 1)),
        })),
      stage("One program",
        // It clears the mark on the first way's last row, which a phone stands far over this one: the sentence's row is
        // the one a phone keeps in view.
        frame("The same task again, and this time the model writes **one program**.", { "r-user": shown() },
          { during: "The same task again, and this time the model writes **one program**.", hold: 900,
            names: ["r-user"] }),
        // It names Tools' item too, where the program will run, so a phone holds the call and that item in one view
        // before the call goes up there.
        frame("Request 1: the model asks Tools to **run the program**.", { "r-ask": shown(), "r-requests": shown(requests(1)) },
          { names: ["r-run", "r-ask"] }),
        frame("Tools runs the program, which calls members() and expense() **itself**.", { "r-run": shown() }, {
          during: "Tools runs the program, which calls members() and expense() **itself**.",
          transfers: [move("r-ask", "r-run", "run_program(code)")],
        }),
        frame(`**Only its result** enters Context: the total and ${word(programCalls.length)} calls.`, { "r-got": shown() }, {
          during: `**Only its result** enters Context: the total and ${word(programCalls.length)} calls.`,
          transfers: [move("r-run", "r-got", `${dollars(programTotal)} · ${programCalls.length} calls`)],
        }),
        frame("Request 2: the model **answers**.", { "r-answer": shown(), "r-requests": shown(requests(2)) })),
      // The five, then the two, as the sentence says them. On a phone, where the two ways stand one under the other,
      // the page goes to each in turn and ends on the totals under both, which show the two side by side (followRows).
      stage("Compare",
        frame(`The same ${dollars(programTotal)}: **${word(programCalls.length + 1)} requests** with every row in Context, or **two** with only the result.`, {
          "l-requests": state("", "active", requests(programCalls.length + 1)), "r-requests": state("", "active", requests(2)),
          totals: state("", "active"),
        }, { cascade: [["l-requests"], ["r-requests"], ["totals"]], names: ["totals"] })),
    ], ["l-user", "l-sum", "r-user", "r-ask", "r-run", "r-got", "r-answer",
      ...programCalls.flatMap((_, index) => [`l-ask-${index + 1}`, `l-got-${index + 1}`])]),
  },
  // examples/52_handoffs.py, request by request: one conversation, three roles, and the active role in the handoffs
  // extension's state. Each request carries the active role's section and offers its tools over the same history, as
  // the Request panel shows it; a transfer is a tool call, and the role changes only once its whole batch is saved,
  // with the state, so the second question starts with policy. One pill travels a step: the reply's call, from the
  // tool it calls, or its answer, from the role, down the role's column into the reply. A frame that sends a request
  // changes the panel alone, so a phone, which stands the panel under the roles, shows it whole.
  // tests/book_multi_agent_examples.test.mjs runs the example and compares.
  handoffs: {
    title: "One Conversation Passed From Role to Role",
    cells: [
      ...HANDOFF_ROLES.flatMap(([id, section, tools]) => [role(id, section), ...tools.map(tool => offered(id, tool))]),
      place("you", "You"),
      place("state", "Handoffs State", "the active role, saved with each batch"),
      reply("call-1", "transfer_to_policy()"),
      reply("call-2", "read_policy(\"hotel\")"),
      reply("answer-1", HANDOFF_ANSWERS[0]),
      reply("call-3", "transfer_to_writer()"),
      reply("call-4", "add_to_draft(policy’s answer)"),
      reply("answer-2", HANDOFF_ANSWERS[1]),
      { ...cell("sent", "What the Request Sends"), kind: "request" },
      ...HANDOFF_ROLES.flatMap(([id]) => [sentRole(id, "section"), sentRole(id, "tools")]),
      ...HANDOFF_SENT.map((_, index) => sentGroup(index + 1)),
    ],
    stages: [
      stage("Triage first",
        frame("You ask why your hotel refund was rejected, and the state starts at **triage**.", {
          you: state("", "active", "Why was my hotel refund rejected?"), state: state("triage", "active"),
          ...activeRole("triage"),
        }, { cascade: [["you"], ["state"], roleCells("triage")] }),
        frame("**Request 1** carries the active role’s section and tools: **a transfer for each other role**.", sent(1),
          { names: sentCells(1) })),
      stage("Hand it on",
        frame("Triage cannot read the policy, so it calls **transfer_to_policy**.", {
          ...settled(1), "call-1": state("Running", "active", ""),
        }, { transfers: [down("triage-transfer_to_policy", "call-1", "transfer_to_policy()")], then: ["call-1"] }),
        // The move waits for the end of the batch: the result returns under triage, and the role changes as the batch
        // is saved. Then the saved batch shows in the history, under request 2's number, not yet sent: it stands
        // under the Request panel's head, which a phone sets below the room the state's frame fills. Request 2 then
        // swaps only the section and the tools.
        frame("Its result records **the move to policy**. The move takes effect once the call and its result are "
          + "saved as one **batch**.", {
          "call-1": state("Returned", "ok", "→ {\"from\": \"triage\", \"to\": \"policy\"}"),
        }, { names: ["call-1"] }),
        frame("The **batch** is saved, and the state with it, which now names **policy**.", {
          "call-1": state("Saved", "ok", "→ {\"from\": \"triage\", \"to\": \"policy\"}"), state: state("policy", "active"),
          ...activeRole("policy"),
        }, { cascade: [["call-1"], ["state"], roleCells("triage"), roleCells("policy")], names: ["state", "call-1"] }),
        frame("The saved batch joins **the history**, which request 2 will send.", {
          sent: state("Request 2", "quiet", "4 messages"), "sent-1": shown(""), "sent-2": state("", "ok", ""),
        }, { cascade: [["sent"], ["sent-2"]], names: ["sent", "sent-2"] })),
      stage("Policy answers",
        frame("**Request 2** swaps in policy’s section and tools over **the same history**.",
          { ...sent(2), "sent-2": state("", "active", "") }, { names: sentCells(2) }),
        frame("Policy calls **read_policy**, which only it has.", {
          ...settled(2, false), "call-1": state("", "idle", ""),
          "call-2": state("Saved", "ok", "→ hotel refunds need an itemized receipt, and a card statement is not one"),
        }, { transfers: [down("policy-read_policy", "call-2", "read_policy(\"hotel\")")], then: ["call-2"] }),
        frame("No transfer in that batch, so policy stays, and **request 3** carries the policy text it read.", sent(3),
          { names: sentCells(3) }),
        frame("Its reply is policy’s **answer** to you.", {
          ...settled(3), "call-2": state("", "idle", ""), "answer-1": state("Answered", "ok", ""),
        }, { transfers: [down("policy", "answer-1", "answer")], then: ["answer-1"] })),
      stage("The next question",
        frame("You ask to add it to the July report; the state still names **policy**.", {
          you: state("", "active", "Add it to the July report"), "answer-1": state("", "idle", ""),
        }, { cascade: [["you"], ["answer-1"]], names: ["you", "state"] }),
        frame("So **request 4** starts with policy, your words last in its history.", sent(4),
          { names: sentCells(4) }),
        frame("The report is writer’s work, so policy calls **transfer_to_writer**.", {
          ...settled(4), "call-3": state("Running", "active", ""),
        }, { transfers: [down("policy-transfer_to_writer", "call-3", "transfer_to_writer()")], then: ["call-3"] }),
        frame("Once that batch is saved, with the state, **writer is active**.", {
          "call-3": state("Saved", "ok", "→ {\"from\": \"policy\", \"to\": \"writer\"}"), state: state("writer", "active"),
          ...activeRole("writer"),
        }, { cascade: [["call-3"], ["state"], roleCells("policy"), roleCells("writer")], names: ["state", "call-3"] }),
        frame("**Request 5** swaps in writer’s section and tools, the move in its history.", sent(5),
          { names: sentCells(5) }),
        frame("Writer calls **add_to_draft** with policy’s answer, read from the history.", {
          ...settled(5), "call-3": state("", "idle", ""), "call-4": state("Saved", "ok", "→ {\"month\": \"July\", \"lines\": 1}"),
        }, { transfers: [down("writer-add_to_draft", "call-4", "add_to_draft(…)")], then: ["call-4"] }),
        frame("**Request 6** adds that call and its result to the history.", sent(6), { names: sentCells(6) }),
        frame("Its reply is writer’s **answer**: the line is in the July report.", {
          ...settled(6), "call-4": state("", "idle", ""), "answer-2": state("Answered", "ok", ""),
        }, { transfers: [down("writer", "answer-2", "answer")], then: ["answer-2"] })),
    ],
  },
};
