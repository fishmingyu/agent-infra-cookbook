// The diagrams show one mechanism at a time. The corresponding films retain the full event traces
// and alternative settings. Within a diagram, a frame changes only the cells named in that frame.
const row = (name, part) => ({ name, part });
const cell = (id, title, detail = "") => ({ id, title, detail });
const bar = (id, row, column, span, title) => ({ ...cell(id, title), row, column, span });
const stage = (name, ...frames) => ({ name, frames });
const frame = (caption, changes = {}, { links = [], time, transfer } = {}) =>
  ({ caption, changes, links, time, transfer });
const state = (status, tone = "active", detail) => ({ status, tone, detail });
const move = (from, to, text, tone = "active") => ({ from, to, text, tone });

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
      bar("parallel-compare", 3, 3, 2, "Compare"),
    ],
    stages: [
      stage("Serial Reads",
        frame("The parent needs both licenses before it can compare them.", {
          "serial-a": state("Starts at 0"),
        }, { time: 0 }),
        frame("With one child at a time, the **second read starts at 2**.", {
          "serial-a": state("2 units", "ok"), "serial-b": state("3 units"),
        }, { time: 2 }),
        frame("The second read ends at 5. The comparison ends at 7.", {
          "serial-b": state("3 units", "ok"), "serial-compare": state("Ends at 7", "ok"),
        }, { time: 7 })),
      stage("Parallel Reads",
        frame("Two children can start both reads at 0.", {
          "parallel-a": state("2 units"), "parallel-b": state("3 units"),
        }, { time: 0 }),
        frame("The first license is ready at 2. The parent still needs the second.", {
          "parallel-a": state("Ready", "ok"),
        }, { time: 2 })),
      stage("Comparison",
        frame("The second license arrives at 3, so the parent can compare.", {
          "parallel-b": state("Ready", "ok"), "parallel-compare": state("Starts at 3"),
        }, { time: 3 }),
        frame("The comparison ends at 5. A third child cannot make either input arrive earlier.", {
          "parallel-compare": state("Ends at 5", "ok"),
        }, { time: 5 })),
    ],
  },
  coordination: {
    title: "Shared Publication",
    frameMs: 2050,
    cells: [
      cell("ada", "Introduction", "Ada's draft"),
      cell("bo", "Appendix", "Bo's draft"),
      cell("older", "Revision 1", "Introduction"),
      cell("latest", "Revision 2"),
    ],
    stages: [
      stage("Separate Drafts",
        frame("Ada and Bo start from revision 0 and write different sections in separate drafts."),
        frame("Ada publishes the introduction as revision 1.", {
          ada: state("Published", "ok"), older: state("Current", "ok"),
        }, { transfer: move("ada", "older", "Introduction") })),
      stage("Revision Conflict",
        frame("Bo tries to publish the appendix against the original revision.", {
          bo: state("Based on revision 0"),
        }),
        frame("The Board rejects Bo's old revision. The shared report **stays at revision 1**.", {
          bo: state("Publication refused", "bad"),
        }, { transfer: move("bo", "older", "Appendix", "refused") })),
      stage("Merge",
        frame("Bo reads revision 1 and adds the appendix to the introduction.", {
          bo: state("Merged with revision 1"), older: state("Read"),
        }),
        frame("The Board accepts the merged report as revision 2.", {
          older: state("Superseded", "quiet"), latest: state("Current", "ok", "Introduction + appendix"),
        }, { transfer: move("bo", "latest", "Merged report") })),
    ],
  },
  planning: {
    title: "Verified Dependencies",
    cells: [
      cell("source-a", "Read Source A", "Expense records"),
      cell("source-b", "Read Source B", "Expense records"),
      cell("compare", "Compare Totals"),
    ],
    links: [["source-a", "compare"], ["source-b", "compare"]],
    stages: [
      stage("Dependencies",
        frame("Compare Totals needs usable records from both sources.")),
      stage("Verification",
        frame("Source A returns, but its records are a month out of date.", {
          "source-a": state("Check failed", "bad", "Old expense records"),
        }),
        frame("Source B passes its check. Compare Totals still waits for Source A.", {
          "source-b": state("Verified", "ok"), compare: state("Waiting for Source A", "quiet"),
        }, { links: [1] })),
      stage("Revision",
        frame("The agent refreshes Source A and checks it again. Source B stays verified.", {
          "source-a": state("Verified", "ok", "Current expense records"),
        }, { links: [0] })),
      stage("Comparison",
        frame("Both inputs are **verified**. The comparison can now run.", {
          compare: state("Ready"),
        }, { links: [0, 1] }),
        frame("The totals agree at $18,240.", {
          compare: state("Verified", "ok", "$18,240 from both sources"),
        }, { links: [0, 1] })),
    ],
  },
  program: {
    title: "Tool Calls and Programs",
    cells: [
      cell("first", "Read Members"),
      cell("rows", "Read Expenses"),
      cell("sum", "Total"),
      cell("program", "Read and Sum", "Members + expenses"),
      cell("result", "Total"),
    ],
    stages: [
      stage("Individual Calls",
        frame("Both approaches total expenses for the same four members."),
        frame("With individual calls, the member list comes back to Context.", {
          first: state("4 members in Context", "ok"),
        }),
        frame("Four more calls bring the expense rows to Context. The model adds them.", {
          rows: state("4 results in Context", "ok"), sum: state("6 model requests", "quiet", "$1,240"),
        })),
      stage("Program",
        frame("A single tool call runs a program that reads and adds the same rows.", {
          program: state("Rows stay in the program"),
        })),
      stage("Result",
        frame("The program returns the **total** to Context. The intermediate rows stay local.", {
          program: state("Total in Context", "ok"), result: state("2 model requests", "quiet", "$1,240"),
        }, { transfer: move("program", "result", "$1,240") })),
    ],
  },
  async: {
    title: "Model and Tool Overlap",
    frameMs: 1900,
    columns: 8,
    ticks: ["0", "1", "2", "3", "4", "5", "6", "7", "8"],
    axis: "Seconds",
    rows: [row("Model"), row("Read Page"), row("Read Sheet"), row("Read Style")],
    cells: [
      bar("request-1", 0, 0, 3, "Request 1"),
      bar("request-2", 0, 3, 1, "Wait"),
      bar("request-3", 0, 5, 3, "Request 3"),
      bar("page", 1, 3, 4, "Page"),
      bar("sheet", 2, 3, 2, "Sheet"),
      bar("style", 3, 3, 3, "Style"),
    ],
    stages: [
      stage("Tool Start",
        frame("The model requests three independent reads.", { "request-1": state("Proposes tool calls") }, { time: 0 }),
        frame("Tools start together and return receipts so the Harness can make another request.", {
          "request-1": state("Sent", "ok"), "request-2": state("Pending"), page: state("Running"), sheet: state("Running"), style: state("Running"),
        }, { time: 3 })),
      stage("Overlap",
        frame("At 5 s the sheet is ready. The Harness sends it with request 3.", {
          sheet: state("Delivered", "ok"), "request-2": state("Ready", "ok"), "request-3": state("Uses the sheet"),
        }, { time: 5 }),
        frame("Style finishes at 6 s while the model is already generating.", {
          style: state("Ready · queued", "quiet"),
        }, { time: 6 }),
        frame("The page also finishes while request 3 is in progress.", {
          page: state("Ready · queued", "quiet"),
        }, { time: 7 })),
      stage("Result Delivery",
        frame("At 8 s the Harness can send the page and style with the **next request**.", {
          "request-3": state("Complete", "ok"), page: state("Delivered", "ok"), style: state("Delivered", "ok"),
        }, { time: 8 })),
    ],
  },
  durable: {
    title: "Crash Recovery",
    cells: [
      cell("call", "Place Order 41"),
      cell("crash", "Worker Stops"),
      cell("resume", "Resume"),
      cell("intent", "Order 41", "Call recorded"),
      cell("result", "Tool Result"),
      cell("decision", "Replay Decision"),
      cell("order", "Order 41"),
    ],
    stages: [
      stage("Recorded Call",
        frame("The model asks the tool to place order 41.", { call: state("Tool requested") }),
        frame("The Harness saves the call in the journal before attempting it.", { intent: state("Saved", "ok") })),
      stage("External Effect",
        frame("The order system accepts order 41.", { order: state("Placed", "ok") }),
        frame("The worker stops **before the tool result reaches the journal**.", {
          crash: state("Crashed", "bad"), result: state("No saved result", "quiet"),
        })),
      stage("Recovery",
        frame("On restart, the Harness finds the attempted call without a saved result.", {
          resume: state("Reads the journal"), intent: state("Call found"),
        }),
        frame("The Harness leaves the uncertain call stopped unless the tool is safe to repeat.", {
          decision: state("Hold for review", "quiet"),
        })),
    ],
  },
  approvals: {
    title: "Approval Across Restart",
    cells: [
      cell("review-a", "Order 41"),
      cell("review-b", "Order 99"),
      cell("journal-a", "Order 41 Request"),
      cell("journal-b", "Order 99 Request"),
      cell("tool-a", "Place Order 41"),
      cell("tool-b", "Place Order 99"),
    ],
    links: [["review-a", "journal-a"], ["journal-a", "tool-a"], ["journal-b", "review-b"]],
    stages: [
      stage("Pending Decision",
        frame("The Harness saves a request for approval of order 41.", {
          "journal-a": state("Waiting for approval"), "tool-a": state("Paused", "quiet"),
        }),
        frame("The worker restarts. The same request is still waiting in the journal.", {
          "journal-a": state("Still pending", "quiet"),
        })),
      stage("Saved Approval",
        frame("The reviewer approves order 41. The Harness saves that decision.", {
          "review-a": state("Approved", "ok"), "journal-a": state("Decision saved", "ok"),
        }, { links: [0], transfer: move("review-a", "journal-a", "Order 41 approval") }),
        frame("The Harness rechecks tool policy and runs the approved call.", {
          "tool-a": state("Order placed", "ok"),
        }, { links: [1], transfer: move("journal-a", "tool-a", "Order 41 approval") })),
      stage("New Arguments",
        frame("The next call uses the same tool for order 99. It needs **its own approval**.", {
          "review-b": state("Decision needed", "quiet"), "journal-b": state("Waiting for approval"), "tool-b": state("Paused", "quiet"),
        }, { links: [2], transfer: move("journal-b", "review-b", "Order 99 request") })),
    ],
  },
  eval: {
    title: "Repeated Trials",
    cells: [
      cell("one", "Trial 1"),
      cell("two", "Trial 2"),
      cell("three", "Trial 3"),
      cell("four", "Trial 4"),
      cell("scored", "Single Trial"),
      cell("any", "At Least One"),
      cell("all", "All Three"),
    ],
    stages: [
      stage("Task",
        frame("Each trial starts a fresh Session and answers the same problem: (2 + 3) + (4 + 5).")),
      stage("Outcomes",
        frame("The check looks for 14. Trial 1 passes, and trial 2 gives a wrong answer.", {
          one: state("Passed", "ok", "14"), two: state("Failed", "bad", "15"),
        }),
        frame("Trial 3 passes. Trial 4 ends with a connection error before the model answers.", {
          three: state("Passed", "ok", "14"), four: state("Error", "quiet", "No answer"),
        })),
      stage("Scoring",
        frame("The report lists four trials. The pass rate uses the **three scored trials**.", {
          scored: state("2 of 3 passed", "ok", "1 error reported separately"),
        }),
        frame("The same trials distinguish a single success from repeated success.", {
          any: state("100%"), all: state("0%"),
        })),
    ],
  },
  trajectory: {
    title: "Outcome Evidence",
    cells: [
      cell("answer", "Model Answer"),
      { ...cell("tool", "Tool Record"), part: "tools" },
      cell("world", "File System"),
      cell("text-grade", "Answer Check"),
      cell("world-grade", "Outcome Check"),
    ],
    stages: [
      stage("Tool Result",
        frame("The agent is asked to save a report. The write fails.", {
          tool: state("Save failed", "bad"), world: state("Report missing", "quiet"),
        })),
      stage("Answer",
        frame("The model replies “Saved.”", { answer: state("“Saved.”") }),
        frame("The reply matches the expected text, so the answer check passes.", {
          "text-grade": state("Passed", "ok"),
        })),
      stage("Observed Outcome",
        frame("The grader inspects the File System and finds no report.", {
          world: state("Report missing", "bad"),
        }),
        frame("A **missing report** fails the outcome check. The trial is scored as a failure.", {
          "world-grade": state("Failed", "bad"),
        }, { transfer: move("world", "world-grade", "Report missing", "bad") })),
    ],
  },
};
