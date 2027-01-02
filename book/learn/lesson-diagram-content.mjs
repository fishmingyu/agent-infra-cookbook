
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
// in view over the rest of what the frame changes (lesson-diagrams.mjs, followRows). `lingerMs` keeps a frame with more
// to think over than its words say that much longer under Play (holdFor).
const frame = (caption, changes = {}, { during, links = [], time, transfers = [], sequence = false, hold, then = [],
  cascade = [], names, lingerMs } = {}) => ({ caption, during, changes, links, time, transfers, sequence, hold, then,
  cascade, names, lingerMs });
const state = (status, tone = "active", detail) => ({ status, tone, detail });
const move = (from, to, text) => ({ from, to, text });

// The team in Programmatic Tools, as members() and expense() return it in examples/20_programmatic.py: a list of names,
// and for each name a dictionary, whose `amount` the program reads; "…" stands for its other field, `detail`.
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
// A Context row says who wrote it; a Tools item is a call. What a call returned travels to Context, and shows there.
const message = (id, role, text, prose = role === "user") => ({ ...cell(id, text), role, prose });
const called = (id, text) => ({ ...cell(id, text), kind: "call" });
const expenseCall = name => `expense(member="${name}")`;
// Each call with what it returns and, for an expense, its amount as the sentences say it.
const programCalls = [
  ["members", "members()", `[${programMembers.map(([name]) => `"${name}"`).join(", ")}]`],
  ...programMembers.map(([name, amount]) => [name, expenseCall(name), `{"amount": ${amount}, …}`, dollars(amount)]),
];
// What the program returns, as run_program hands it back.
const programResult = `{"result": ${programTotal}, "calls": ${programCalls.length}}`;
// One call: the model's request adds its call to Context; then the call goes down to Tools and its result comes up.
const oneCall = (n, name, call, result, amount) => {
  const said = name === "members" ? "Tools reads the members, and **the list enters Context**, so every later request carries it."
    : `Tools reads them, and **${amount} enters Context**.`;
  return [
    frame(n === 1 ? "Request 1: the model asks for **the member list**." : `Request ${n}: the model asks for **${capital(name)}’s approved expenses**.`, {
      [`l-ask-${n}`]: shown(), "l-requests": shown(requests(n)),
    }),
    frame(said, { [`l-run-${n}`]: shown(), [`l-got-${n}`]: shown() }, {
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
      message("r-got", "tool", programResult),
      message("r-answer", "assistant", programAnswer, true),
      { ...cell("r-requests", "", requests(0)), kind: "count" },
      // On a phone, where the two ways stand one under the other, both totals side by side under them, so the last
      // frame shows the two at once (lesson-diagrams.css); a wider card shows them in the two Contexts' heads.
      { ...cell("totals", "Model requests for the same total"), kind: "totals",
        ways: [["One call at a time", requests(programCalls.length + 1)], ["One program", requests(2)]] },
    ],
    stages: markAdded([
      stage("One call at a time",
        frame(`The user asks for **one total** of ${word(programMembers.length)} team members’ approved expenses.`, { "l-user": shown() }),
        ...programCalls.flatMap((call, index) => oneCall(index + 1, ...call)),
        frame(`Request ${programCalls.length + 1}: the model adds the ${word(programMembers.length)} amounts **itself**.`, {
          "l-sum": shown(), "l-requests": shown(requests(programCalls.length + 1)),
        })),
      stage("One program",
        // It clears the mark on the first way's last row, which a phone stands far over this one: the sentence's row is
        // the one a phone keeps in view.
        frame("Start again with the same task. This time the model has a tool that runs **a whole program**.", { "r-user": shown() },
          { during: "Start again with the same task. This time the model has a tool that runs **a whole program**.", hold: 900,
            names: ["r-user"] }),
        // It names Tools' item too, where the program will run, so a phone holds the call and that item in one view
        // before the call goes down there.
        frame("Request 1: the model writes the program and asks Tools to **run it**.", { "r-ask": shown(), "r-requests": shown(requests(1)) },
          { names: ["r-run", "r-ask"] }),
        // The program shows whole here for the first time, and the lesson turns on it: five lines of code, read beside
        // the sentence that says what they do.
        frame(`Tools runs the program. It makes all **${word(programCalls.length)} calls itself** and adds up the amounts, with no request in between.`, { "r-run": shown() }, {
          during: `Tools runs the program. It makes all **${word(programCalls.length)} calls itself** and adds up the amounts, with no request in between.`,
          transfers: [move("r-ask", "r-run", "run_program(code)")], lingerMs: 3000,
        }),
        frame("**Only its result** enters Context: the total, and how many calls it made.", { "r-got": shown() }, {
          during: "**Only its result** enters Context: the total, and how many calls it made.",
          transfers: [move("r-run", "r-got", programResult)],
        }),
        frame("Request 2: the model reads the total and **answers**.", { "r-answer": shown(), "r-requests": shown(requests(2)) })),
      // The five, then the two, as the sentence says them. On a phone, where the two ways stand one under the other,
      // the page goes to each in turn and ends on the totals under both, which show the two side by side (followRows).
      stage("Compare",
        frame(`The same ${dollars(programTotal)}: **${word(programCalls.length + 1)} requests** with every person’s amount in Context, or **two** with only the result.`, {
          "l-requests": state("", "active", requests(programCalls.length + 1)), "r-requests": state("", "active", requests(2)),
          totals: state("", "active"),
        }, { cascade: [["l-requests"], ["r-requests"], ["totals"]], names: ["totals"] })),
    ], ["l-user", "l-sum", "r-user", "r-ask", "r-run", "r-got", "r-answer",
      ...programCalls.flatMap((_, index) => [`l-ask-${index + 1}`, `l-got-${index + 1}`])]),
  },
};
