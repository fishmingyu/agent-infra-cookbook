// The diagrams show one mechanism at a time. The corresponding films retain the full event traces
// and alternative settings. Within a diagram, a frame changes only the cells named in that frame.
const row = (name, part) => ({ name, part });
const cell = (id, title, detail = "") => ({ id, title, detail });
const bar = (id, row, column, span, title) => ({ ...cell(id, title), row, column, span });
const stage = (name, ...frames) => ({ name, frames });
// `sequence` sends a frame's transfers one after another; `hold` keeps the sentence back while the scene moves.
const frame = (caption, changes = {}, { during, links = [], time, transfers = [], sequence = false, hold } = {}) =>
  ({ caption, during, changes, links, time, transfers, sequence, hold });
const state = (status, tone = "active", detail) => ({ status, tone, detail });
const move = (from, to, text) => ({ from, to, text });

// The team in Programmatic Tools, as members() and expense() return it in examples/20_programmatic.py.
export const programMembers = [["ada", 310], ["bo", 275], ["cy", 420]];
export const programCode = 'total = 0\nfor person in members():\n    row = expense(member=person)\n    total = total + row["amount"]\nresult = total';
const dollars = amount => "$" + amount.toLocaleString("en-US");
const capital = name => name[0].toUpperCase() + name.slice(1);
const word = n => ["zero", "one", "two", "three", "four", "five", "six", "seven"][n] ?? String(n);
const programTotal = programMembers.reduce((sum, [, amount]) => sum + amount, 0);
const programAsk = `One total for ${word(programMembers.length)} members’ approved expenses.`;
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
  const said = name === "members" ? "Tools reads the members, and **the list enters Context**."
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

export const lessonDiagrams = {
  subagents: {
    title: "Compare Two Licenses, With One Child or Two",
    // The figure ends in bare text, a time axis, so a line stands between it and the sentence.
    footRule: true,
    frameMs: 1750,
    columns: 7,
    ticks: ["0", "1", "2", "3", "4", "5", "6", "7"],
    axis: "Time Units",
    rows: [
      row("One Child at a Time", "multi"),
      row("First Child"),
      row("Second Child"),
      row("Parent", "loop"),
    ],
    cells: [
      bar("serial-a", 0, 0, 2, "Read httpx"),
      bar("serial-b", 0, 2, 3, "Read requests"),
      bar("serial-compare", 0, 5, 2, "Compare"),
      bar("parallel-a", 1, 0, 2, "Read httpx"),
      bar("parallel-b", 2, 0, 3, "Read requests"),
      bar("parent-wait", 3, 0, 3, "Waiting for results"),
      bar("parallel-compare", 3, 3, 2, "Compare"),
    ],
    stages: [
      stage("Serial Reads",
        frame("With **one child at a time**, httpx gets the first slot.", {
          "serial-a": state("Reading"),
        }, { time: 0 }),
        frame("The httpx read frees the slot at 2. **Only then can requests start.**", {
          "serial-a": state("Ready", "ok"), "serial-b": state("Reading"),
        }, { time: 2, during: "**Reading httpx**" }),
        frame("At 5 the second license is ready. **The parent can compare them.**", {
          "serial-b": state("Ready", "ok"), "serial-compare": state("Starts at 5"),
        }, { time: 5, during: "**Reading requests**" }),
        frame("Two more units for comparison. **The one-child run finishes at 7.**", {
          "serial-compare": state("Ends at 7", "ok"),
        }, { time: 7, during: "**Comparing the licenses**" })),
      stage("Parallel Reads",
        frame("Keep the top row for comparison. With **two children**, both reads start at 0.", {
          "parallel-a": state("Reading"), "parallel-b": state("Reading"),
          "parent-wait": state("No reports yet", "quiet"),
        }, { time: 0 }),
        frame("At 2, **httpx is ready**. The requests child and the waiting parent still share the clock.", {
          "parallel-a": state("Finished", "ok"),
        }, { time: 2, during: "**Reading both licenses**" })),
      stage("Comparison",
        frame("At 3 the parent has **both licenses** and can start comparing.", {
          "parallel-a": state("BSD-3-Clause", "ok"), "parallel-b": state("Apache-2.0", "ok"),
          "parallel-compare": state("Starts at 3"),
          "parent-wait": state("Both reported", "ok"),
        }, { time: 3, during: "**Finishing the second read**" }),
        frame("The same comparison ends at **5 instead of 7**. Overlapping the reads saved two units.", {
          "parallel-compare": state("Ends at 5", "ok"),
        }, { time: 5, during: "**Comparing the licenses**" })),
    ],
  },
  planning: {
    title: "Two Expense Sources, Checked for July to September",
    cells: [
      cell("source-a", "Read Source A", "Expense records"),
      cell("source-b", "Read Source B", "Expense records"),
      cell("compare", "Compare Totals"),
    ],
    links: [["source-a", "compare"], ["source-b", "compare"]],
    stages: [
      stage("Source Records",
        frame("Both sources must cover **July through September** before their totals can be compared.", {
          compare: state("Waiting for inputs", "quiet"),
        })),
      stage("Date Checks",
        frame("A stops on **August 31**. The empty September slot shows what its read missed.", {
          "source-a": { ...state("Check failed", "bad", "Through August 31"), coverage: 2 / 3 },
        }, { during: "**Checking A’s dates**" }),
        frame("B reaches **September 30** and passes. Only one input is ready.", {
          "source-b": { ...state("Verified", "ok", "Through September 30"), coverage: 1 },
          compare: state("Waiting for Source A", "quiet"),
        }, { links: [1], during: "**Checking B’s dates**" })),
      stage("Refresh",
        frame("The refreshed A now includes **September**. It still needs to pass its check.", {
          "source-a": { ...state("Check pending", "active", "Through September 30"), coverage: 1 },
        }, { links: [1], during: "**Refreshing A’s records**" })),
      stage("Comparison",
        frame("Source A passes. With **both inputs verified**, the comparison can start.", {
          "source-a": state("Verified", "ok"), compare: state("Ready"),
        }, { links: [0, 1] }),
        frame("The comparison finds **$18,240 in each source** for the full quarter.", {
          compare: state("Verified", "ok", "$18,240 each"),
        }, { links: [0, 1] })),
    ],
  },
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
      message("r-ask", "assistant", "tool_calls: run_program(code)"),
      { ...cell("r-run", "run_program(code)"), kind: "program" },
      message("r-got", "tool", `${dollars(programTotal)} · ${programCalls.length} calls`),
      message("r-answer", "assistant", `The total is ${dollars(programTotal)}.`, true),
      { ...cell("r-requests", "", requests(0)), kind: "count" },
    ],
    stages: [
      stage("One Call at a Time",
        frame(`The user asks for **one total** for ${word(programMembers.length)} team members’ approved expenses.`, { "l-user": shown() }),
        ...programCalls.flatMap(([name, call, result], index) => oneCall(index + 1, name, call, result)),
        frame(`Request ${programCalls.length + 1}: the model adds the ${word(programMembers.length)} amounts **itself**.`, {
          "l-sum": shown(), "l-requests": shown(requests(programCalls.length + 1)),
        })),
      stage("One Program",
        frame("The same task again. This time the model writes **one program**.", { "r-user": shown() },
          { during: "The same task again. This time the model writes **one program**.", hold: 900 }),
        frame("Request 1: the model asks Tools to **run the program**.", { "r-ask": shown(), "r-requests": shown(requests(1)) }),
        frame("Tools runs the program. The program calls members() and expense() **itself**.", { "r-run": shown() }, {
          during: "Tools runs the program. The program calls members() and expense() **itself**.",
          transfers: [move("r-ask", "r-run", "run_program(code)")],
        }),
        frame(`**Only its result** enters Context: the total and ${word(programCalls.length)} calls.`, { "r-got": shown() }, {
          during: `**Only its result** enters Context: the total and ${word(programCalls.length)} calls.`,
          transfers: [move("r-run", "r-got", `${dollars(programTotal)} · ${programCalls.length} calls`)],
        }),
        frame("Request 2: the model **answers**.", { "r-answer": shown(), "r-requests": shown(requests(2)) })),
      stage("Compare",
        frame(`The same ${dollars(programTotal)}: **${word(programCalls.length + 1)} requests** with every row in Context, or **two** with only the result.`, {
          "l-requests": state("", "active", requests(programCalls.length + 1)), "r-requests": state("", "active", requests(2)),
        })),
    ],
  },
  async: {
    title: "When a Finished Read Reaches the Model",
    // The figure ends in bare text, a time axis, so a line stands between it and the sentence.
    footRule: true,
    frameMs: 1900,
    columns: 10,
    ticks: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
    axis: "Example Time (s)",
    rows: [row("Model"), row("Read Page"), row("Read Sheet"), row("Read Style"), row("Find Contacts")],
    cells: [
      bar("request-1", 0, 0, 3, "Request 1"),
      bar("request-2", 0, 3, 1, "Wait"),
      bar("request-3", 0, 5, 3, "Request 3"),
      bar("request-4", 0, 8, 2, "Request 4"),
      bar("page", 1, 3, 4, "Page"),
      bar("sheet", 2, 3, 2, "Sheet"),
      bar("style", 3, 3, 3, "Style"),
      { ...bar("page-wait", 1, 7, 1, "Queued"), waiting: true },
      { ...bar("style-wait", 3, 6, 2, "Queued"), waiting: true },
      bar("contacts", 4, 8, 2, "Contact lookup"),
    ],
    stages: [
      stage("File Reads",
        frame("For the event announcement, the model prepares **three file reads**.", {
          "request-1": state("Choosing reads"),
        }, { time: 0 }),
        frame("Request 2 receives **three task IDs** while the files are still being read.", {
          "request-1": state("Sent", "ok"), "request-2": state("3 IDs"),
          page: state("Running"), sheet: state("Running"), style: state("Running"),
        }, { time: 3 })),
      stage("Overlap",
        frame("At 5, **the sheet enters request 3**. The page and style reads are still running.", {
          sheet: state("Delivered", "ok"), "request-2": state("Ready", "ok"), "request-3": state("Sheet"),
        }, { time: 5, during: "Follow **the sheet**.", transfers: [move("sheet", "request-3", "Sheet")] }),
        frame("Style finishes at 6. Request 3 already has its input, so **style waits**.", {
          style: state("Ready · queued", "quiet"), "style-wait": state(""),
        }, { time: 6 }),
        frame("Page finishes at 7. **Two results now wait** for the next request.", {
          page: state("Ready · queued", "quiet"), "page-wait": state(""),
        }, { time: 7 }),
        frame("Request 3 finishes at 8 and asks for **contacts from the sheet**. Both results are still queued.", {
          "request-3": state("Requests contacts", "ok"),
        }, { time: 8 })),
      stage("Next Request",
        frame("The queued **style and page enter request 4 together**. The contact lookup starts below.", {
          "request-4": state("Style + page"),
          contacts: state("Running"),
          page: state("Delivered", "ok"), style: state("Delivered", "ok"),
        }, { time: 8, during: "**Request 4** opens.", transfers: [
          { ...move("style", "request-4", "Style"), fromAnchor: "style-wait", toAnchor: "style-arrival" },
          { ...move("page", "request-4", "Page"), fromAnchor: "page-wait", toAnchor: "page-arrival" },
        ] }),
        frame("With the page in its input, the model **asks for the PDF** while the contact lookup runs.", {
          "request-4": state("Proposes PDF", "ok"),
        }, { time: 10 })),
    ],
  },
};
