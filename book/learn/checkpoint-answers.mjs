// One way to design the report assistant at each stage. The evidence gives the reader something to check.
export const checkpointAnswers = {
  basics: {
    answer: "The model requests July’s travel receipts. The app parses the tool name, arguments and call ID. "
      + "The runtime calls the tool. The Loop sends the call and its result together in the next request.",
    evidence: "The tool message carries the same call ID. In this report, nine receipts total 1,416.40 EUR.",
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
  "tools-at-scale": {
    answer: "Offer one tool definition, run_program. The program reads the member list, then waits for three "
      + "expense lookups. It sends the total and call count back to the model, with zero expense rows.",
    evidence: "Four tool calls inside the program yield $1,005. The model takes two requests to answer.",
  },
  "multi-agent": {
    answer: "In order: a subagent, a handoff, a message, and one record on the Board. A swarm is right when the same "
      + "task goes to many items, here six categories, and no clerk needs another’s total.",
    evidence: "For each job, ask what the other agent needs: a task, the whole conversation, a few sentences, or "
      + "one record that both write. In the swarm’s table, a clerk that fails is one row, and the others keep their "
      + "totals.",
  },
  "long-running": {
    answer: "Read A and B independently. Each export must cover July through September 30. "
      + "The comparison waits for both reads to pass, then checks that the totals match.",
    evidence: "A stops at August 31, so refresh only A. B stays verified and both exports now show $18,240.",
  },
  coding: {
    answer: "Search for the total function and read lines 4 and 5 of report_export.py. "
      + "The slice that skips the first expense occurs twice. Match the loop on line 5 to replace just its slice "
      + "with the full list.",
    evidence: "The first test reports 275 where it expects 585. After the edit, the same test exits with code 0.",
  },
  evaluation: {
    answer: "Check the folder for reports/q3.md even when the answer says “Saved.” "
      + "For the export fix, run the tests on fresh copies. FAIL_TO_PASS tests must fail before the gold patch "
      + "and pass afterward. PASS_TO_PASS tests must pass both times.",
    evidence: "A refused write leaves the folder empty. Reject a task if a listed FAIL_TO_PASS test already passes.",
  },
  verification: {
    answer: "The Loop hands each final answer to the done check before it saves it. Kim’s command reads the workspace: "
      + "if it fails, the answer goes back with the line it printed, while a round is left. If it cannot run, the "
      + "answer is kept under a notice, and the result’s check says could_not_run.",
    evidence: "Look at the result’s check: verified, unverified or could_not_run, with the exit code behind it.",
  },
  orchestration: {
    answer: "Commit a completed turn only if every changed file belongs to its task. Failed, interrupted and exited "
      + "turns give no answer. For an unknown turn, confirm the old process is gone before resuming. "
      + "Send a failed merge check back to the branch’s worker.",
    evidence: "A currency question frees the slot until Kim replies. When Claude Code resumes, send only the missed "
      + "Codex exchange and Kim’s next question.",
  },
  "self-improvement": {
    answer: "The agent can rewrite a prompt or the rule for packing July receipts. "
      + "A fixed grader decides what to keep. Isolate it so the agent cannot alter scores or read hidden cases. "
      + "A prompt must improve on practice tasks without losing ground on held-out tasks.",
    evidence: "Always answering 45 for products passes all three practice tasks but fails a held-out one.",
  },
};
