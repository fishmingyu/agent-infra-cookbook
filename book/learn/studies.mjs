// Published measurements and classroom decisions stay separate. A row compares like units, or a pair
// of facts names its own populations. The report cases are hypothetical and never run the study.
export const studies = [
  {
    lesson: "discovery",
    title: "Which tool should the agent find first?",
    source: "ToolDerive",
    paper: "Active Tool Discovery and Retrieval for LLM Agents: From Relevance to Execution",
    url: "https://arxiv.org/abs/2612.22756v2",
    date: "Dec 21, 2026",
    measure: "Tasks solved on PlanBench-XL",
    outOf: 60,
    rows: [["Language model", 5], ["Dependency model", 34]],
    finding: "Both policies saw the same missing inputs. One let a language model pick the search target. "
      + "The other followed dependencies to find tools that supply those inputs.",
    limit: "Both used the same query rules and execution loop. Each square counts one task.",
    question: "You need the July receipt. The download tool asks for a file ID. You only have the report name.",
    choices: [
      {
        action: "Search for another downloader",
        path: ["Report name", "Download", "ID missing"],
        result: "Still blocked",
        why: "Both downloaders require an ID. Rephrasing the goal finds another consumer of the same missing value.",
      },
      {
        action: "Find a tool that lists files",
        path: ["Report name", "List files", "ID 42"],
        result: "Ready to download",
        why: "Match the July report in the listing. Pass its file ID to the downloader and verify the receipt.",
        works: true,
      },
    ],
  },
  {
    lesson: "swarm",
    title: "When does a shared channel help?",
    source: "Letta",
    paper: "Studying Swarm Architectures",
    url: "https://www.letta.com/blog/studying-swarm-architectures/",
    date: "Dec 29, 2026",
    measure: "FrontierMemory pass rate · Gemini 4 Neon",
    rows: [["Message Board · $32", 57.8], ["Dynamic Workflows · $65", 66.7]],
    finding: "Each team had an hour to write memory. Another agent used it on new tasks. "
      + "The team with the higher score spent $33 more.",
    limit: "A different test showed a peer ruling out a dead end in 37 seconds. To isolate the effect, "
      + "change only when the peer gets the warning.",
    question: "A has verified receipt 42. B also has it on the list. "
      + "When can B skip a second lookup?",
    choices: [
      {
        action: "Share A’s verified result now",
        path: ["A checks 42", "Channel", "B reads"],
        result: "B can skip a lookup",
        why: "B needs to read the result before starting. A post alone does not tell us when B saw it.",
        works: true,
      },
      {
        action: "Wait for the final table",
        path: ["A checks 42", "B checks 42", "Lead reads"],
        result: "Too late to save the work",
        why: "The lead can still remove a duplicate charge. A result table alone cannot warn a running peer.",
      },
    ],
  },
  {
    lesson: "tracing",
    title: "How long is a long task?",
    source: "How Long Is Long-Horizon?",
    paper: "How Long Is Long-Horizon? What the Label Tells Us About Task Length for LLM Agents",
    url: "https://arxiv.org/abs/2612.43913",
    date: "Dec 27, 2026",
    measure: "Typical step counts across 369 papers",
    facts: [["30", "Median step count"], ["4.5 to 701", "Middle 90% of counts"]],
    finding: "The authors counted steps where papers on long tasks gave enough detail. "
      + "Even the middle half of those papers ranged from 12 to 84 steps.",
    limit: "These are paper-level estimates. A step can mean different amounts of work across environments.",
    question: "The plan says read, verify, save. The read times out twice before succeeding. "
      + "What should a trace tell the next engineer?",
    choices: [
      {
        action: "Report three steps",
        path: ["Read", "Verify", "Save"],
        result: "The plan hides retries",
        why: "Three describes the required steps. The next engineer still cannot tell where two extra calls went.",
      },
      {
        action: "Count attempts under each step",
        path: ["3 reads", "1 check", "1 save"],
        result: "Five attempts for three steps",
        why: "Keep one span per attempt under its step. The two timed-out reads explain the extra work.",
        works: true,
      },
    ],
  },
  {
    lesson: "compaction",
    title: "Can the next turn trust a summary?",
    source: "CompAct-Bench",
    paper: "CompAct-Bench: A Benchmark for Working-Context Compaction in Long-Horizon Agent Tasks",
    url: "https://arxiv.org/abs/2611.25673",
    date: "Nov 19, 2026",
    measure: "Task accuracy after compaction",
    rows: [["Mean across compactors", 56.7], ["Best compactor", 68.5]],
    finding: "The researchers chose 200 tasks that passed three times before compaction. "
      + "They targeted 10% of the original characters and averaged three continuations per summary.",
    limit: "The executor stayed fixed within each benchmark. The scores describe these selected tasks.",
    question: "Kim asked for the refund receipt. Nobody has confirmed the refund yet. "
      + "What should the next request carry when the conversation gets too long?",
    choices: [
      {
        action: "Refund pending, check receipt 42",
        path: ["Pending", "Read 42", "Verify"],
        result: "The next step survives",
        why: "The summary keeps the question open and says where to look. Check the receipt before changing travel.",
        works: true,
      },
      {
        action: "Refund approved, subtract 60",
        path: ["Approved", "Subtract 60", "Wrong draft"],
        result: "A question became a fact",
        why: "The summary invented approval. Compare the next action with the saved turn where Kim asked for evidence.",
      },
    ],
  },
  {
    lesson: "retrieval",
    title: "Is finding every receipt enough?",
    source: "Beyond Recall",
    paper: "Beyond Recall: A Fine-Grained Multimodal Benchmark for Agent Memory across Images, Videos, and Documents",
    url: "https://arxiv.org/abs/2612.18117",
    date: "Dec 11, 2026",
    measure: "Average results across memory systems",
    facts: [["70.0%", "All evidence found"], ["40.7%", "Correct when all was found"]],
    finding: "The benchmark spreads images, PDFs and videos across sessions. "
      + "Even with every required item available, agents often failed to combine them correctly.",
    limit: "Accuracy here covers only cases with complete evidence. The two percentages have different denominators.",
    question: "Search returned the hotel bill for 280 and a refund slip for 60. "
      + "The hotel line in the draft already says 220. What should you inspect?",
    choices: [
      {
        action: "Fetch more refund slips",
        path: ["Bill + slip", "More hits", "Still unsure"],
        result: "The calculation is still missing",
        why: "Both pieces of evidence are present. Extra copies cannot tell you whether the draft applied the credit.",
      },
      {
        action: "Rebuild the hotel line",
        path: ["280 − 60", "220", "Match"],
        result: "The draft already includes it",
        why: "Keep 220. Log evidence coverage and the final calculation separately so you can locate the next error.",
        works: true,
      },
    ],
  },
  {
    lesson: "eval",
    title: "Did a new grader change the result?",
    source: "Red-Teaming the Grader",
    paper: "Red-Teaming the Grader: Mutation-Validated Constraint Checking for Tool-Agent Benchmarks",
    url: "https://arxiv.org/abs/2612.25276",
    date: "Dec 15, 2026",
    measure: "Changed verdicts on 85,898 saved records",
    facts: [["482", "Fail to pass"], ["412", "Pass to fail"]],
    finding: "The researchers changed only the scorer for a video-editing benchmark. "
      + "A net gain of 70 passes hid 894 changed verdicts. They reused the saved outputs.",
    limit: "A changed verdict alone cannot tell you which grader is right. Inspect examples from both directions.",
    question: "A revised grader accepts one more report. It allows reordered rows and rejects duplicate IDs. "
      + "How can you find which reports changed grade?",
    choices: [
      {
        action: "Score the same files twice",
        path: ["Same files", "Two graders", "Compare IDs"],
        result: "Three changes can look like one",
        why: "Two new passes and one new failure would add one pass. Check each changed report against its receipts.",
        works: true,
      },
      {
        action: "Generate a fresh batch",
        path: ["New files", "New grader", "Two changes"],
        result: "The comparison mixes effects",
        why: "The files may have changed too. Score each saved output with both versions before comparing agents.",
      },
    ],
  },
  {
    lesson: "program",
    title: "When should a rule become code?",
    source: "Memory as Program",
    paper: "Memory as Program: Should Agents Run Their Experience Instead of Rereading It?",
    url: "https://arxiv.org/abs/2612.38570",
    date: "Dec 23, 2026",
    measure: "WebArena-Lite success rate · GPT-4o",
    rows: [["Memory in the prompt", 22.7], ["Full MemAP system", 57.9]],
    finding: "All variants shared the planner and outer loop. The system without memory scored 11.5%. "
      + "Full MemAP retrieves experience, filters and scores actions, and updates what it learns.",
    limit: "Several mechanisms changed together. This comparison cannot isolate the gain from a single check.",
    question: "The July batch contains receipt IDs 42, 51 and 42. Each ID must count once. "
      + "Where can you enforce that rule before adding the amounts?",
    choices: [
      {
        action: "Add a reminder to the prompt",
        path: ["42, 51, 42", "Reminder", "3 rows"],
        result: "The duplicate can still pass",
        why: "A reminder leaves every row available. Inspect what actually reaches the sum.",
      },
      {
        action: "Check IDs in the program",
        path: ["42, 51, 42", "Check IDs", "2 unique"],
        result: "The program catches the repeat",
        why: "Count identical rows once. If the two amounts for 42 differ, stop for review before summing.",
        works: true,
      },
    ],
  },
];

export const studyFor = id => studies.find(study => study.lesson === id);

// Shared by the lesson search and the link it offers when the reader names a study.
export const studyTerms = study =>
  ["research cases", study.title, study.paper, study.source, study.measure, study.question];
