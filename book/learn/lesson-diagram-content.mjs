// The diagrams show one mechanism at a time. The corresponding films retain the full event traces
// and alternative settings. Within a diagram, a frame changes only the cells named in that frame.
const row = (name, part) => ({ name, part });
const cell = (id, title, detail = "") => ({ id, title, detail });
const bar = (id, row, column, span, title) => ({ ...cell(id, title), row, column, span });
const stage = (name, ...frames) => ({ name, frames });
const frame = (caption, changes = {}, { during, links = [], time, transfers = [] } = {}) =>
  ({ caption, during, changes, links, time, transfers });
const state = (status, tone = "active", detail) => ({ status, tone, detail });
const move = (from, to, text, tone = "active") => ({ from, to, text, tone });

export const programExpenses = [
  { id: "local-ada", name: "Ada", amount: 310 },
  { id: "local-bo", name: "Bo", amount: 275 },
  { id: "local-cy", name: "Cy", amount: 420 },
  { id: "local-dee", name: "Dee", amount: 235 },
];
const readExpenses = records => Object.fromEntries(records.map(({ id, amount }) => [id, state(`$${amount}`)]));

export const lessonDiagrams = {
  subagents: {
    title: "Subagent Scheduling",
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
  coordination: {
    title: "Shared Publication",
    frameMs: 2050,
    cells: [
      cell("ada", "Introduction"),
      cell("bo", "Appendix"),
      cell("report", "Shared Report"),
      cell("check", "Publication Check"),
      cell("section-intro", "Introduction"),
      cell("section-appendix", "Appendix"),
    ],
    stages: [
      stage("Separate Drafts",
        frame("Ada and Bo claim **separate sections** of the same empty report.", {
          report: state("Revision 0", "quiet", "No sections"),
          ada: state("Task claimed", "active", "Draft based on revision 0"),
          bo: state("Task claimed", "active", "Draft based on revision 0"),
        }),
        frame("The introduction is now in **revision 1**. Ada’s task is complete.", {
          ada: state("Task complete", "ok"), report: state("Revision 1", "ok", "Introduction"),
          "section-intro": state("", "ok"),
        }, { during: "**Publishing Ada’s introduction**",
          transfers: [{ ...move("ada", "section-intro", "Introduction"), also: ["report"] }] })),
      stage("Bo’s Draft",
        frame("Bo submits an appendix based on **revision 0**. The shared report is already at 1.", {
          bo: state("Draft submitted"), check: state("Draft 0 · Report 1"),
        }),
        frame("**Bo keeps the draft and the task.** Revision 1 still contains only the introduction.", {
          bo: state("Task open · draft kept", "quiet"), check: state("Revisions do not match", "bad"),
        }, { during: "**Checking Bo’s revision**",
          transfers: [move("bo", "check", "Appendix", "refused")] })),
      stage("Current Report",
        frame("The app gives Bo **revision 1**. Bo adds the appendix to its introduction.", {
          bo: state("Draft updated", "active", "Draft based on revision 1"),
          check: state("Draft 1 · Report 1"),
        }, { during: "**Sending Bo revision 1**",
          transfers: [move("report", "bo", "Revision 1")] }),
        frame("**Revision 2 keeps the introduction and adds the appendix.** Bo’s task closes with the write.", {
          bo: state("Task complete", "ok"),
          report: state("Revision 2", "ok", "Introduction + appendix"),
          check: state("Accepted", "ok"),
          "section-appendix": state("", "ok"),
        }, { during: "**Publishing Bo’s appendix**",
          transfers: [{ ...move("bo", "section-appendix", "Appendix"), also: ["report", "check"] }] })),
    ],
  },
  planning: {
    title: "Checking Expense Records",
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
    title: "What Reaches Context?",
    cells: [
      cell("first", "Read Members"),
      cell("rows", "Read Expenses"),
      cell("members", "Member List"),
      cell("expenses", "Expense Records"),
      cell("sum", "Total"),
      ...programExpenses.map(({ id, name }) => cell(id, name)),
      cell("program", "Local Total"),
      cell("result", "Total"),
    ],
    stages: [
      stage("Individual Calls",
        frame("The user wants **one total** for four team members’ approved expenses."),
        frame("The **member list** enters Context. The model can now ask for each person’s expenses.", {
          first: state("Returned", "ok"), members: state("Ada · Bo · Cy · Dee", "ok"),
        }, { during: "Follow **the names**.", transfers: [move("first", "members", "Member list")] }),
        frame("Each expense comes back in its own turn. **All four amounts** are now in Context.", {
          rows: state("4 calls", "ok"), expenses: state("$310 · $275 · $420 · $235", "ok"),
        }, { during: "Follow **the records**.", transfers: [move("rows", "expenses", "Four records")] }),
        frame("In **request 6**, the model adds the four amounts and answers $1,240.", {
          sum: state("6 model requests", "quiet", "$1,240"),
        })),
      stage("Program",
        frame("The program reads the list, then Ada’s expense. Its **local total** starts at $310.", {
          ...readExpenses(programExpenses.slice(0, 1)), program: state("2 tool calls", "active", "$310"),
        }),
        frame("All four expenses have been added **inside the program**. Nothing has crossed into Context yet.", {
          ...readExpenses(programExpenses.slice(1)),
          program: state("5 tool calls", "active", "$1,240"),
        }, { during: "Watch the **local total**." })),
      stage("Result",
        frame("Only **$1,240 and the call count** enter Context for request 2. Compare the two results on the right.", {
          result: state("2 model requests", "quiet", "$1,240 · 5 calls"),
        }, { during: "**One result** crosses.", transfers: [move("program", "result", "$1,240 · 5 calls")] })),
    ],
  },
  async: {
    title: "When a Finished Read Reaches the Model",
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
  durable: {
    title: "An Order Across a Crash",
    cells: [
      cell("call", "Record Order 41"),
      cell("receipt", "Worker Memory"),
      cell("crash", "Worker Stops"),
      cell("resume", "Resume"),
      cell("intent", "Order 41"),
      cell("result", "Saved Result"),
      cell("decision", "Replay Decision"),
      cell("order", "Order 41"),
    ],
    stages: [
      stage("Tool Call",
        frame("The model asks the tool to **record order 41**.", { call: state("Tool requested") }),
        frame("The journal now holds **the proposed call**, before any order has been placed.", {
          intent: state("Call saved", "ok"),
        }, { during: "Save **the call**.", transfers: [move("call", "intent", "Order 41 call")] }),
        frame("The Harness records **the start of attempt 1** in the journal.", {
          intent: state("Attempt started", "active", "Call saved"),
        })),
      stage("Order System",
        frame("The order exists. Its **confirmation is in worker memory**. The journal still holds only the attempt.", {
          order: state("Recorded", "ok"), receipt: state("In memory only", "active", "Order 41 recorded"),
        }, { during: "Follow **the confirmation**.", transfers: [move("order", "receipt", "Order 41 recorded")] }),
        frame("The worker stops. **No confirmation was saved** in the journal. Order 41 still exists.", {
          receipt: state("", "idle", ""),
          crash: state("Crashed", "bad"), result: state("No saved result", "quiet"),
        }, { during: "Watch **worker memory**." })),
      stage("Recovery",
        frame("The new worker finds a **started attempt with no saved result**.", {
          resume: state("Reads the journal"), intent: state("Attempt found"),
        }, { during: "Read **the journal**.", transfers: [{ ...move("intent", "resume", "Recorded call"), via: "row-gap" }] }),
        frame("Repeating this call could duplicate the order. The worker reports **outcome unknown**.", {
          decision: state("Outcome unknown", "quiet", "No retry"),
        })),
    ],
  },
  approvals: {
    title: "Approval Across Restart",
    cells: [
      { ...cell("worker", "Loop"), part: "loop" },
      cell("review-a", "Order 41"),
      cell("review-b", "Order 99"),
      cell("journal-a", "Order 41 Request"),
      cell("journal-b", "Order 99 Request"),
      cell("tool-a", "Record Order 41"),
      cell("tool-b", "Record Order 99"),
    ],
    links: [["review-a", "journal-a"], ["journal-a", "tool-a"], ["journal-b", "review-b"]],
    stages: [
      stage("Review Request",
        frame("Kim receives a request to **record order 41**. The tool waits.", {
          worker: state("Waiting for review", "quiet"),
          "review-a": state("Decision pending", "quiet"),
          "journal-a": state("Waiting for approval"), "tool-a": state("Paused", "quiet"),
        }),
        frame("The **first worker stops**. Order 41 stays in the journal.", {
          worker: state("Worker stopped", "quiet"),
        })),
      stage("Restart",
        frame("The new worker finds **the same pending call**. Its tool is still paused.", {
          worker: state("New worker reads the journal"),
        }, { during: "The new worker **reads the journal**.", transfers: [move("journal-a", "worker", "Order 41 request")] })),
      stage("Reviewer Decision",
        frame("Kim’s approval is **saved with order 41**. The tool still waits.", {
          "review-a": state("Approved", "ok"), "journal-a": state("Decision saved", "ok"),
          worker: state("Checking this call"),
        }, { during: "Kim approves **order 41**.", links: [0], transfers: [move("review-a", "journal-a", "Approval · 41")] }),
        frame("The approved call **passes the current permission checks**. The tool may run.", {
          "tool-a": state("Checks passed", "active"),
        }, { during: "The worker **checks permission** for order 41.", links: [1],
          transfers: [{ ...move("journal-a", "tool-a", "Order 41"), toAnchor: "gate" }] }),
        frame("The tool **records order 41**. Its approval stays attached to this call.", {
          "tool-a": state("Order recorded", "ok"),
          worker: state("Call completed", "ok"),
        })),
      stage("Second Call",
        frame("The tool is the same. Order 99 **still needs its own approval**.", {
          "review-b": state("Decision needed", "quiet"), "journal-b": state("Waiting for approval"),
          "tool-b": state("Paused", "quiet"), worker: state("Waiting for review", "quiet"),
        }, { during: "A new call asks to **record order 99**.", links: [2], transfers: [move("journal-b", "review-b", "Order 99 request")] })),
    ],
  },
  trajectory: {
    title: "Outcome Evidence",
    cells: [
      cell("answer", "Model Answer"),
      { ...cell("tool", "Tool Record"), part: "tools" },
      cell("world", "Report folder"),
      cell("text-grade", "Answer Check"),
      cell("world-grade", "Outcome Check"),
      cell("verdict", "Trial Result"),
    ],
    stages: [
      stage("Save Request",
        frame("The user wants **a Q3 report in the folder**. The grader will inspect it after the run.", {
          world: state("Not inspected", "quiet"),
        }),
        frame("The **write fails** because the file system is read-only.", {
          tool: state("Save failed", "bad", "Read-only file system"),
        })),
      stage("Answer",
        frame("The next model response says **“Saved.”**", { answer: state("“Saved.”") }),
        frame("The words match the expected answer. **The text check passes**.", {
          "text-grade": state("Passed", "ok"),
        })),
      stage("File Check",
        frame("The grader opens the folder and finds **zero files**.", {
          world: state("Report missing", "bad", "0 files"),
        }, { during: "The grader **inspects the folder**." }),
        frame("The **file check fails**. The matching reply is still visible alongside it.", {
          "world-grade": state("Failed", "bad"),
        }),
        frame("Both checks must pass. The **missing report** makes the trial fail.", {
          verdict: state("Failed", "bad"),
        }, { during: "Read **both checks** together." })),
    ],
  },
};
