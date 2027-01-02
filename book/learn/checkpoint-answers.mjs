// One way to design the report assistant at each stage. The evidence gives the reader something to check.
export const checkpointAnswers = {
  basics: {
    answer: "By the call’s id. The model’s reply gives each call one, and the app writes the same id into the tool "
      + "message that carries the result. The Loop sends the reply and the result together in the next request.",
    evidence: "In that request, the tool message’s tool_call_id is the id of the call in the reply before it.",
  },
  context: {
    answer: "Reopen the saved Session after a restart. It holds the questions, replies and completed calls with "
      + "their results. Context can send a summary of the travel turn alongside the recent meals turn.",
    evidence: "Look for the travel total in the summary and the nine original receipts in Session.",
  },
  extensions: {
    answer: "For Ada’s report, offer read_skill locally and read_receipts from an MCP server named expenses. "
      + "A hook adds Ada’s preference for short answers. The system prompt lists the expenses skill in one line.",
    evidence: "Look for mcp__expenses__read_receipts in the request. The full instructions arrive after read_skill.",
  },
  safety: {
    answer: "The rule restricts which programs may run. Approval lets Ada decide whether to proceed. "
      + "The sandbox lets the script write draft.md inside the workspace and blocks the SSH edit.",
    evidence: "Without a sandbox the approved setup script changes a mock SSH config. The sandbox blocks it.",
  },
  coding: {
    answer: "Search for the total function and read lines 4 and 5 of report_export.py. "
      + "The text expenses[1:] occurs twice, on line 5 and in reminders(). Copy more of line 5, so that the old text "
      + "occurs only once, and replace it.",
    evidence: "The first test run reports 275 where it expects 585. After the edit, the same test exits with code 0.",
  },
  verification: {
    answer: "Each final answer goes to the done check, a command that Kim wrote, before the Loop saves it. The "
      + "command reads the workspace: if it fails, the answer goes back with the line it printed, while a round is "
      + "left. If it cannot run, the answer is kept under a notice, and the result’s check says could_not_run.",
    evidence: "Look at the result’s check: verified, unverified or could_not_run, with the exit code behind it.",
  },
  "long-running": {
    answer: "It may resume the run, but not repeat the call: the model is told that it was interrupted. "
      + "Nobody knows yet whether the order is recorded, so look in the order system before recording it again. "
      + "A tool the app has marked safe to repeat may run again, under the same operation ID.",
    evidence: "The run journal shows an attempt with no result. The order system shows order 41 once, or not at all.",
  },
  "tools-at-scale": {
    answer: "See what fills the requests. Tool Search leaves out the tool definitions this task does not need, and a "
      + "tool program keeps the expense rows to itself. Then see what the run waits for. MCP Loading starts a server "
      + "only at its first call, a tool program takes one request for all its calls, and background tools run slow "
      + "reads together.",
    evidence: "Count the tool definitions in the first request and the expense rows in the last one. Three slow reads "
      + "should take as long as the longest of them: 30 seconds in place of 60.",
  },
  "multi-agent": {
    answer: "Give the receipts to a subagent: only its total comes back. Hand the refund over: the other agent gets "
      + "the whole conversation and goes on with Ada itself. Send a message about receipt 42. It saves a read only "
      + "if it arrives before the other clerk starts on that receipt.",
    evidence: "Look at what passed: a task and an answer, the whole conversation with nothing back, or a sentence in "
      + "the other clerk’s next request.",
  },
  "many-agents": {
    answer: "The hardware clerk frees its slot, and the office clerk takes it. The parent gets one table: five totals "
      + "and one error.",
    evidence: "Look for the office clerk’s start right after the hardware clerk stops, and for the error in hardware’s "
      + "own row.",
  },
  orchestration: {
    answer: "Give each worker a worktree on a branch of its own. The one with a question asks and ends its turn, so it "
      + "holds no slot, and Kim’s answer is its next prompt. The merge that fails is undone, and the check’s output "
      + "goes back to that branch’s worker.",
    evidence: "While the question waits, no process runs for that task. The queue’s branch never holds the merge that "
      + "counts 1100 where the rows hold 1070.",
  },
  evaluation: {
    answer: "Try the grader on agents whose result you know: one that does nothing, one that saves an empty report, "
      + "one that always writes the same total, and one that does the work. The first three must fail and the last must "
      + "pass. Only then does five of six say something about your agent.",
    evidence: "A grader that looks only for the file passes an empty report in three of three trials.",
  },
  "self-improvement": {
    answer: "A rising score shows that the agent got better, and the proposer may be the one you began with. Give the "
      + "old proposer and the new one the same starting agent and the same number of rounds. Then compare what each "
      + "one’s agent scores on tasks that neither proposer has read.",
    evidence: "In example 85 proposer 1’s agent passes 3 of 3 exam tasks, and proposer 0’s agent 2 of 3.",
  },
};
