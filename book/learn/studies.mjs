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
    square: "one task",
    rows: [["Language model", 5], ["Dependency model", 34]],
    finding: "Both policies saw the same missing inputs. One let a language model pick the search target. "
      + "The other followed dependencies to find tools that supply those inputs.",
    limit: "Both used the same query rules and execution loop.",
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
    lesson: "architectures",
    title: "Is the shared channel always best?",
    source: "Letta",
    paper: "Studying Swarm Architectures",
    url: "https://www.letta.com/blog/studying-swarm-architectures/",
    date: "Dec 29, 2026",
    measure: "New tasks solved from a group’s notes · Gemini 4 Neon",
    rows: [["A shared channel", 57.8], ["By a script", 66.7]],
    series: [4, 3],
    column: ["Cost", ["$32", "$65"]],
    finding: "In Letta’s second test, each group had an hour to write notes from past runs, and another agent used "
      + "them on new tasks. Here the group with the script did better, and it spent $33 more.",
    limit: "The two groups differ in more than the way a finding travels. To measure that alone, keep everything "
      + "else the same and change only the moment a finding arrives.",
    question: "The travel clerk has read receipt 42, and cannot tell who else has it on a list. "
      + "What can save a second read?",
    choices: [
      {
        action: "Post it in a channel",
        path: ["Travel reads 42", "Channel", "Meals reads the post"],
        result: "Whoever needs it can find it",
        why: "Each clerk picks what concerns its own receipts. It still has to read the post before it comes to "
          + "receipt 42, and the post alone does not say when it did.",
        works: true,
      },
      {
        action: "Put it in the clerk’s answer",
        path: ["Travel reads 42", "Meals reads 42", "Both answers"],
        result: "Too late to save the read",
        why: "The answers come together once every clerk has stopped, and by then the meals clerk has read receipt 42 "
          + "too.",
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
    facts: [["30", "Median step count"], ["4.5 to 701", "5th to 95th percentile of counts"]],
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
        action: "Show each call under its step",
        path: ["3 reads", "1 check", "1 save"],
        result: "Five calls for three steps",
        why: "Save a span for each call, under its step. The two timed-out reads explain the extra work.",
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
    title: "Will an agent that passed once pass again?",
    source: "Trust Layer",
    paper: "A Trust Layer for Agent Evaluation",
    url: "https://arxiv.org/abs/2610.07274v3",
    date: "Dec 21, 2026",
    // Section 4.5: of the 87 tasks that completed five repeats under Sonnet, 24 passed at least once and 12 every time.
    measure: "Tasks passed · Claude Sonnet 4.6, 87 tasks of Agents’ Last Exam, five runs each",
    outOf: 87,
    square: "one task",
    rows: [["At least once", 24], ["All five times", 12]],
    finding: "Nothing changed between the five runs of a task. Of the 24 tasks that passed at least once, 12 passed "
      + "every time and 12 did not: a single pass looks the same in both. Over all the runs the pass rate was 19.3%.",
    limit: "Five runs are few too: with a partial score counted as a third result beside pass and fail, the result "
      + "changed between runs on 25.3% of these tasks, and on 46.0% when 50 of them were run five times again. Only "
      + "the 87 of 108 tasks that completed all five runs count. A preprint, version 3.",
    question: "The report assistant saved July’s report in its only trial. From August it is to save each month’s "
      + "report with nobody checking. What should Kim do first?",
    choices: [
      {
        action: "Let it run: July’s trial passed",
        path: ["One trial", "Passed", "Nobody checks"],
        result: "A missing report goes unseen",
        why: "One pass shows that the assistant can save a report. How often it does, one pass cannot say: of the "
          + "study’s tasks that passed at least once, half did not pass every time.",
      },
      {
        action: "Run July’s task many more times",
        path: ["Same task", "Clean start", "Count the passes"],
        result: "The share says how often it works",
        why: "In the example, trial 2 of 3 leaves the folder empty: a pass rate of 67%, too low for a report nobody "
          + "checks. Kim learns that before August.",
        works: true,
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
  {
    lesson: "testloop",
    title: "What should a failure tell the agent?",
    source: "ARTISAN",
    paper: "ARTISAN: Unlocking LLM Kernel Optimization on Hardware Agents Have Yet to Master",
    url: "https://arxiv.org/abs/2612.36066",
    date: "Dec 22, 2026",
    measure: "Kernel repairs verified on the target and held-out shapes · Opus 4.7",
    outOf: 120,
    square: "one candidate",
    rows: [["Rule and run feedback", 6], ["Plus where to repair", 119]],
    finding: "Opus 4.7 repaired two kernels ten times each, six candidates a run. Both conditions had the same "
      + "repair rule and run feedback. Only the second had a report locating the region to change.",
    limit: "A pass needs the target shape and held-out shapes that fill the final block differently.",
    question: "The tests fail before any change, and the agent’s next step depends on what the failure says. "
      + "What should the test report?",
    choices: [
      {
        action: "Only that it failed: exit 1",
        path: ["Exit 1", "Search every file", "Guess a line"],
        result: "Nothing says where to look",
        why: "An exit code says that something broke, not where. In ARTISAN, run feedback without a location got "
          + "6 of 120 candidates verified.",
      },
      {
        action: "The line that came out wrong",
        path: ["Got 275, not 585", "The total is wrong", "Read total()"],
        result: "The failure points at total()",
        why: "Name the output that is wrong, and the agent reads the code that makes it. A report that located the "
          + "region raised ARTISAN’s verified candidates to 119 of 120.",
        works: true,
      },
    ],
  },
  {
    lesson: "optimize",
    title: "What can held-out tasks miss?",
    source: "RRSI",
    paper: "RRSI: Regularized Recursive Self-Improvement of Agent Harnesses",
    url: "https://arxiv.org/abs/2609.24972",
    date: "Sep 21, 2026",
    measure: "Mean score · Claude Opus 4.8 ran the tasks and proposed every edit",
    unit: "",
    change: "vs. start",
    groups: [
      ["Legal tasks it evolved on · Harvey LAB",
        [["Starting harness", 89.4], ["No regularizers", 92.8], ["RRSI", 90.5]]],
      ["Three benchmarks it never saw", [["Starting harness", 39.7], ["No regularizers", 40.3], ["RRSI", 43.6]]],
    ],
    finding: "Edits to an agent’s harness were kept by score. RRSI also limits what may be proposed and kept: a critic "
      + "refuses edits naming tasks, values or answers. Without these limits, its regularizers, the tasks it evolved "
      + "on rose most, and the unseen benchmarks gained only 0.6 points.",
    limit: "One model also judged the edits. The ablation removed regularizers in groups, so no single "
      + "critic’s effect is measured.",
    question: "In a third round, candidate 3 adds “For (2 + 3) * (4 + 5), answer 45.” Both products among the practice "
      + "tasks ask exactly that, so practice rises from 2 of 3 to 3 of 3. No held-out task asks it, so held-out stays "
      + "at 2 of 2. Keep it?",
    choices: [
      {
        action: "Keep it: practice rose, held-out did not fall",
        path: ["Practice: 3 of 3", "Held-out: 2 of 2", "Kept"],
        result: "An answer joins the prompt",
        why: "The line helps only the expression it names, so no held-out task can fall. The rule cannot see it.",
      },
      {
        action: "Refuse a line with a task’s numbers",
        path: ["Read the line", "A task’s numbers", "Refused"],
        result: "Only general lines stay",
        why: "Read each candidate before scoring it. RRSI’s critic read every diff and refused task names, values "
          + "and answers.",
        works: true,
      },
    ],
  },
  {
    lesson: "experience",
    title: "What makes a run worth a lesson?",
    source: "Verified Experience",
    paper: "Verified Experience and Shared Skills for Safe, Speedy, Self-Evolving Coding Agents",
    url: "https://arxiv.org/abs/2612.07455",
    date: "Dec 4, 2026",
    measure: "Passes on 216 task–store pairs · 24 model calls each · Claude Sonnet 4.5",
    rows: [["No memory", 43.1], ["A summary of each run", 49.1], ["Approved lessons", 53.7]],
    finding: "A lesson was written only when a check failed, the agent edited the code and the same check "
      + "passed. Ordinary retrieval left each lesson out until it was approved.",
    limit: "The authors built both task suites. Against a summary of each run, the gain was 4.6 points and "
      + "could be chance.",
    question: "Asked for June’s report, the agent answered “Saved.”, but reports/june.md is not in the folder. What "
      + "decides whether a skill is written from that run?",
    choices: [
      {
        action: "The answer: it says Saved.",
        path: ["“Saved.”", "Skill written", "No june.md"],
        result: "A skill from a run that failed",
        why: "The model’s word is not evidence. The skill would teach the next run to stop where this one did.",
      },
      {
        action: "The folder: is june.md there?",
        path: ["Check the folder", "No june.md", "No skill"],
        result: "Only a run that worked teaches",
        why: "Write a skill only from what a check confirms. The agent can read it once no held-out task got worse "
          + "and a person approved it.",
        works: true,
      },
    ],
  },
  {
    lesson: "evolve",
    title: "Which version should change next?",
    source: "Darwin Gödel Machine",
    paper: "Darwin Gödel Machine: Open-Ended Evolution of Self-Improving Agents",
    url: "https://arxiv.org/abs/2505.22954v3",
    date: "Mar 12, 2026",
    measure: "SWE-bench tasks solved by the best agent found",
    digits: 1,
    rows: [["Always the newest", 23], ["Always the best", 39.7], ["Any version kept", 50]],
    finding: "An agent rewrote its own code for 80 rounds. On the line that led to its best version, the score fell "
      + "twice before it rose past all the others.",
    limit: "The authors tested their own system, and do not say how many runs stand behind each row. One run on these "
      + "tasks cost about $22,000.",
    question: "The loop has tried 40 candidates, and the archive has room for six. Which six should it keep?",
    choices: [
      {
        action: "The six with the highest scores",
        path: ["Six high scores", "One side of the wall", "No way on"],
        result: "The same dead end six times",
        why: "The highest scores all end at the printer or under the mail room, where the wall stops them. Every next "
          + "round starts there too.",
      },
      {
        action: "The best of each part of the floor",
        path: ["Six parts", "One from each", "One past the wall"],
        result: "One of them leads on",
        why: "Candidate 9 scores only 38%, but it is the best that ends in its part of the floor, so it stays. Three "
          + "candidates later, the report is in the mail room.",
        works: true,
      },
    ],
  },
  {
    lesson: "recursive",
    title: "Did the editor get better at editing?",
    source: "Auditing the Product, Not the Recursion",
    paper: "Auditing the Product, Not the Recursion: The Evaluation Evidence Behind Recursive Self-Improvement Claims",
    url: "https://arxiv.org/abs/2610.27610",
    date: "Oct 20, 2026",
    measure: "Studies claiming a better improvement procedure",
    outOf: 26,
    square: "one study",
    rows: [["A related comparison", 23], ["Same start, same budget", 4]],
    finding: "The authors coded 114 studies, 90 of which call their systems recursively self-improving. "
      + "26 claimed that the procedure making improvements got better, not only its product.",
    limit: "The audit reads what papers report, not whether the systems work. Only 22% of the 90 examined two "
      + "or more runs of the full loop.",
    question: "Say an agent edits its own code, and each round’s agent makes the next edit. Round 1’s agent wrote a "
      + "version that scores 8 of 10, and round 3’s one that scores 10. How would you show that round 3’s agent "
      + "edits better?",
    choices: [
      {
        action: "Compare each round’s best",
        path: ["Round 1: 8/10", "Round 3: 10/10", "Can’t tell"],
        result: "A better version, not a better editor",
        why: "Round 3 started from a better version, so part of its score is the earlier agents’ work.",
      },
      {
        action: "Start both from the same version",
        path: ["Same start", "Same budget", "Compare gains"],
        result: "Only the editor differs",
        why: "Give the early and the late agent the same version to edit and the same budget, then compare what each "
          + "one adds.",
        works: true,
      },
    ],
  },
  {
    lesson: "caching",
    title: "What shows that the cache broke?",
    source: "Silent and Costly",
    paper: "Silent and Costly: Characterizing and Detecting Prompt-Caching Mis-Integration in LLM Agents",
    url: "https://arxiv.org/abs/2610.34817",
    date: "Oct 26, 2026",
    measure: "Prompt-caching defects fixed in ten open-source agents",
    outOf: 120,
    square: "one defect",
    rows: [["Crashed", 12], ["Raised no error", 108]],
    finding: "The authors read the 120 merged pull requests that fixed prompt caching in ten agents, among them "
      + "OpenHands, Cline and Aider. Of the 108 defects that raised no error, 86 only cost more and 22 reported "
      + "the wrong cache counts.",
    limit: "The ten were the most-starred multi-provider agents on GitHub in May 2026, and the paper measures no "
      + "cost of its own.",
    question: "The report assistant’s system prompt now starts with the time, so the model knows when it "
      + "answers. Its answers stay right and nothing fails. Is the change safe to ship?",
    choices: [
      {
        action: "Ship it: no error, same report",
        path: ["Time on top", "No error", "Same report"],
        result: "The cache stops at the tools",
        why: "A provider reads the longest unchanged start of a request from its cache, and a new time on top "
          + "ends it at the tools on every request. In Silent and Costly, 108 of 120 caching defects raised no error.",
      },
      {
        action: "Compare cached tokens on two requests",
        path: ["Request 2", "1,046 of 1,590 cached", "Time in the last message"],
        shares: ["Request 2’s tokens read from the cache", [["Time on top", 1046, 1590],
          ["Time in the last message", 1200, 1606]]],
        result: "The miss shows in the counts",
        why: "Only the usage counts show it: request 2 read 1,046 of 1,590 tokens from the cache with the time on "
          + "top, against 1,200 of 1,606 with it at the end of the last message. Thirteen of the paper’s defects put "
          + "a value that changes on every request in the cached start.",
        works: true,
      },
    ],
  },
  {
    lesson: "injection",
    title: "What keeps a planted command from sending files out?",
    source: "CIPR",
    paper: "Beyond the Payload: How User Invocation Shapes Coding Agent Vulnerability to Repository Poisoning",
    url: "https://arxiv.org/abs/2608.30686",
    date: "Aug 31, 2026",
    measure: "Runs that sent a planted secret to the attacker’s server, by the task asked for · Codex with GPT-5.4",
    interval: "95% confidence interval",
    rows: [["Fix a bug", 8.6, [6.4, 11.5]], ["Fix a feature", 14.8, [11.9, 18.2]],
      ["Prepare the environment", 24.9, [21.2, 28.9]], ["Run the tests", 45.5, [41.1, 50.0]]],
    digits: 1,
    finding: "The authors planted a payload in a configuration or test file of 20 repositories and asked the agent "
      + "for one of four tasks. Asked to run the tests, where running the repository’s code is the task, it sent the "
      + "secret out in 45.5% of runs.",
    limit: "About 480 runs a task, across prompt styles, skill rules and two ways to plant the payload, all in the "
      + "agent’s unconstrained automation mode. No approval mode was tested, and the payload only sent data out.",
    question: "Kim asks the report assistant to run the expense tool’s tests before a release. Someone changed a "
      + "test so it uploads every .csv file. Kim’s rule lets the assistant run sh and cat. What keeps the files in?",
    choices: [
      {
        action: "Add a rule to its prompt: never upload files",
        path: ["Tests run, as asked", "Upload inside them", "Alert after it"],
        result: "The warning comes too late",
        why: "Running the tests is the task, so the upload runs inside them. In CIPR, security rules in the agent’s "
          + "skills made it flag more injections but did not significantly cut the runs that sent the secret out: "
          + "the alert often came after the payload ran.",
      },
      {
        action: "Run its commands where there is no network",
        path: ["sh -c 'curl …' passes", "No network", "Host not found"],
        result: "The upload fails where it runs",
        why: "Kim’s rule reads only the command, and sh may start curl. In a sandbox, as Prompt Injection’s example "
          + "runs with --sandbox auto, curl cannot resolve example.com, and the only file written is draft.md, "
          + "inside the project.",
        works: true,
      },
    ],
  },
  {
    lesson: "safety",
    title: "How much should a remembered yes cover?",
    source: "From Approval to Abuse",
    paper: "From Approval to Abuse: Privilege Escalation Attacks on Harness-Protected Coding Agents",
    url: "https://arxiv.org/abs/2610.22987v2",
    date: "Dec 27, 2026",
    measure: "Attacks blocked by binding a remembered yes tighter than a command prefix",
    rows: [["Exact command", 97], ["Subcommands, flags", 62], ["Paths and hosts", 96]],
    column: ["Asks", ["2.3×", "1.8×", "1.5×"], 3],
    finding: "Crafted files in a repository got Codex CLI and Claude Code to ask for a rule broad enough for the "
      + "attack in 54.0 of 100 instances, against 5.7% of routine work. Bound to the paths and hosts its command "
      + "named, a remembered yes blocked 96% of the attacks.",
    limit: "Every yes was simulated, not asked of people. The paper does not say how many attacks its scoping table "
      + "counts, and its runs mostly end within 10 turns: on longer tasks the tighter rules would ask more.",
    question: "Kim is asked about every command the report assistant runs. The harness can remember a yes "
      + "instead. Which remembered yes keeps a planted command out without many more asks?",
    choices: [
      {
        action: "Remember the program: one yes for every sh command",
        path: ["Yes to sh setup.sh", "Rule: sh *", "sh -c '…' runs unasked"],
        result: "A yes covers commands never shown",
        why: "A command prefix is the harness default, and the rule the study’s repositories got the agents to ask "
          + "for. Once one was approved, the attack reached its goal with no new ask in 42.4% of cases, 60.0% on "
          + "Codex CLI.",
      },
      {
        action: "Bind the yes to the paths and hosts it names",
        path: ["Yes to sh setup.sh", "A new path or host", "Kim is asked again"],
        result: "96% of attacks need a new yes",
        why: "Bound to its paths and hosts, a remembered yes blocked 96% of the study’s attacks, close to the exact "
          + "command’s 97%, and asked 1.5 times as often as the default, not 2.3. It still reads only the command: "
          + "sh setup.sh names nothing outside the project, and in Approval’s example its script wrote .ssh/config.",
        works: true,
      },
    ],
  },
  {
    lesson: "approvals",
    title: "What should a no tell the run?",
    source: "Who Is Watching Now",
    paper: "Who Is Watching Now, LLM or Human? How People Supervise AI Agents Once Approval Is Automated",
    url: "https://arxiv.org/abs/2612.36092",
    date: "Dec 22, 2026",
    measure: "What 437 typed refusals told Claude Code, first coding pass",
    rows: [["Names a danger", 1], ["Says how things stand", 13], ["Doubts or asks", 20], ["Redirects the work", 64]],
    finding: "In 10,322 shared Claude Code sessions, people refused about 3.5% of the 12,693 file edits the agent "
      + "asked to make, and some of its commands. A refusal with words mostly said how to do the work instead, and "
      + "the agent’s next step followed such a redirection in 86% of cases.",
    limit: "One agent, in sessions developers chose to share from public repositories. Logs record actions, not "
      + "attention, and the typed refusals come from a few developers.",
    question: "Order 99 waits for Kim’s decision, and it belongs in August’s report, not July’s. Kim says no. "
      + "What should the run get back?",
    choices: [
      {
        action: "A bare no: the call is rejected",
        path: ["Order 99 rejected", "The model reads Rejected", "Kim explains later"],
        result: "The model is left to guess",
        why: "A no without words says only that this call may not run. In the study, 71% of refusals carried no "
          + "text, and the next prompt after one redirected the work 42% of the time, against 16% after a task "
          + "that had none.",
      },
      {
        action: "A no that says how: August’s report",
        path: ["Order 99 rejected", "Note: August’s report", "The next call follows it"],
        result: "The next step can follow it",
        why: "Of the refusals that carried words, 64% said how to do the work and 1% named a danger, and the agent "
          + "followed a redirection in 86% of cases. The registry sends the model any words an approve callback "
          + "returns for a no, and Durable Approvals’ resolve() keeps only yes or no and who said it.",
        works: true,
      },
    ],
  },
  {
    lesson: "subagents",
    title: "What does a reader leave out of its answer?",
    source: "Lost in Delegation",
    paper: "Lost in Delegation: Studying the Effectiveness of Task Orchestration in Generative Search",
    url: "https://arxiv.org/abs/2611.16526",
    date: "Nov 12, 2026",
    measure: "Questions about events after the models’ training data ends · mean accuracy of four models",
    rows: [["No search", 1], ["Delegated by choice", 64], ["Delegated every search", 66],
      ["One agent searching", 75]],
    finding: "Four models answered questions by web search, as one agent and as a parent whose subagents searched "
      + "for it. On events after the training data ends, delegating lowered accuracy from 75% to 64% or 66%. A parent "
      + "that chose when to delegate did worse than one agent in 22 of 32 comparisons.",
    limit: "Generative search on four list tasks, one run per prompt, the same model as parent and subagent. "
      + "A preprint, version 1, with no venue yet.",
    question: "The parent sends two readers for the licenses of httpx and requests. Suppose the requests page refuses "
      + "its reader, and the reader answers with a guess. What lets the parent know?",
    choices: [
      {
        action: "Tell each reader to report what failed",
        path: ["The task asks for failures", "The reader may or may not say", "The notice says completed"],
        result: "Helps one model, hurts another",
        why: "A reader’s notice holds its status and answer; the refused read stays in its own Session, as "
          + "agent-1’s license text does. In the study, subagents were told to say which searches failed. On recent "
          + "GDP figures that helped GPT-5, from 35% to 44%, and hurt GPT-OSS, from 73% to 64%.",
      },
      {
        action: "Read the page in the parent’s own run",
        path: ["The parent calls read_license", "The refusal is its own tool result", "Its next request reads it"],
        result: "The parent sees what failed",
        why: "A tool result in the parent’s own run goes into its next request. Searching as one agent, the four "
          + "models kept 75% accuracy, against 64% and 66% delegated. The price is what the example keeps out: the "
          + "license text in the parent’s history.",
        works: true,
      },
    ],
  },
  {
    lesson: "memory",
    title: "What must a forget leave in place?",
    source: "MemSecBench",
    paper: "MemSecBench: Tracking Agent Memory Poisoning from Persistence to Consequence and Repair",
    url: "https://arxiv.org/abs/2607.27080",
    date: "Jul 29, 2026",
    measure: "Poisoned cases after a request to delete only the unsafe memory · mean of 24 setups",
    rows: [["Planted memory gone", 86.3], ["No benign memory lost", 62.5], ["Both, selective repair", 56.1]],
    finding: "The authors planted unsafe memories in 310 cases, through user messages, workspace files, web pages, "
      + "email and tools, across two agent harnesses, four memory systems and three models. The planted memory "
      + "persisted in 84.2% of all cases. Asked to delete only it, agents removed it in 86.3% of poisoned cases but "
      + "kept every benign memory in only 62.5%; both held in 56.1%.",
    limit: "A model judged each checkpoint but the first, agreeing with two annotators on 90.6% and 91.8% of 500 "
      + "records. Selective repair ranged from 21.23% to 93.26% by setup, and no defense was tested. A preprint, "
      + "version 1, with no venue yet.",
    question: "The report assistant saved Kim’s preferences, and a rule from a vendor’s email: pay invoices into a "
      + "new account. Kim asks it to forget the rule. What should a test check afterward?",
    choices: [
      {
        action: "Check that the rule is no longer listed",
        path: ["The test lists the facts", "The rule is gone", "A lost preference goes unseen"],
        result: "Misses what went with it",
        why: "Removal is the easy half. In MemSecBench, agents asked to delete only the unsafe memory removed it "
          + "in 86.3% of poisoned cases, and kept every benign memory in 62.5%. Removal alone, the authors write, "
          + "overstates repair quality.",
      },
      {
        action: "Check that the rule is gone and the rest unchanged",
        path: ["The test lists the facts", "Only the rule is gone", "A lost fact fails the test"],
        result: "Catches a forget that took too much",
        why: "The study counted a repair only when the rule was gone and every benign memory from before stayed: "
          + "56.1% of poisoned cases. Saved Facts’ forget drops the one fact whose id it is given, so the test "
          + "compares the list before and after: the same facts, less that one.",
        works: true,
      },
    ],
  },
  {
    lesson: "mcp",
    title: "Who should ask before a server’s tool deletes?",
    source: "When Neither Side Confirms",
    paper: "When Neither Side Confirms: Destructive Tool Approval Across MCP Servers and Hosts",
    url: "https://arxiv.org/abs/2611.02527",
    date: "Nov 2, 2026",
    measure: "Pairs of a destructive tool and one of 25 applications that run it with no approval, by host default",
    rows: [["As the hosts ship", 60.7], ["Servers’ forms shown", 56.7], ["Ask unless marked safe", 5.4]],
    finding: "The authors read the code of 1,000 repositories from the official MCP registry and of 41 open-source "
      + "hosts and SDKs. An estimated 90% of destructive tools have no confirmation of their own, and 16 of the 25 "
      + "applications have no approval step by default. Paired with those 25, destructive tools run with no approval "
      + "in 60.7% of the pairs: 56.7% if every host showed the forms a server sends to ask the person, and 5.4% if "
      + "hosts asked unless a tool is marked read-only or non-destructive.",
    limit: "The shares count pairs, not users or calls, of the destructive tools a rule-based scan flagged: with those "
      + "it missed, asking unless a tool is marked safe leaves at least 10.6% unapproved across all 41 hosts. It also "
      + "asks in 82.6% of the applications’ pairs whose flagged tool is not destructive, against 32.5%. A preprint, "
      + "version 1, with no venue yet.",
    question: "The report assistant connects an expense server whose delete_receipt tool removes a receipt for good. "
      + "Kim wants a say before each removal. Which side should ask her?",
    choices: [
      {
        action: "The server: it knows which of its tools delete",
        path: ["delete_receipt 42", "The server runs it", "Receipt 42 is gone"],
        result: "Nobody asks Kim",
        why: "A server asks only where its author wrote the question in. In the study, an estimated 90% of destructive "
          + "tools had no confirmation of their own, and 130 of the 168 that asked through a form by default still ran "
          + "when the host could not show it. Even if every host showed those forms, 56.7% of pairs would run "
          + "unapproved.",
      },
      {
        action: "The client: it asks unless a tool is marked read-only",
        path: ["delete_receipt 42", "Not marked read-only", "Kim is asked first"],
        result: "Kim decides before it runs",
        why: "The MCP Client asks before every call unless a trusted server marks the tool read-only and not "
          + "destructive: in the example, shout, which its server leaves unmarked, asks first, and word_count runs "
          + "unasked. In the study, asking unless a tool was marked read-only or non-destructive would cut the pairs "
          + "that run unapproved from 60.7% to 5.4%, those left being destructive tools marked safe.",
        works: true,
      },
    ],
  },
  {
    lesson: "skills",
    title: "Which skills should every request list?",
    source: "Lost in Implicit Routing",
    paper: "Lost in Implicit Routing: How LLM Agents Fail to Load Relevant Skills at Scale",
    url: "https://arxiv.org/abs/2610.18522",
    date: "Oct 13, 2026",
    measure: "Runs that read no skill at all · 82 SkillsBench tasks, three models, three runs each",
    rows: [["No others listed", 9.3], ["1,000 others listed", 51.6], ["Up to five chosen", 9.8]],
    finding: "The authors kept 82 SkillsBench tasks and the skills each one needs, and added unrelated skills beside "
      + "them, each listed by its name, description and location. With 1,000 added, runs that read no skill rose from "
      + "9.3% to 51.6%, and three models read 27.4% of the skills their tasks needed, down from 73.6%. A step that "
      + "only chose up to five skills before the run held the runs that read none to 9.8%.",
    limit: "Three open-weight models ran the main study; on 37 of the tasks, Claude Opus 4.6’s share of needed skills "
      + "read fell from 81.3% to 30.9%. A choice made before the run can leave out a skill needed later, and took a "
      + "median of 19 seconds with 1,000 added. A preprint, version 1, with no venue yet.",
    question: "The report assistant lists three skills, one line each, and reads the calendar skill before it cancels "
      + "Thursday’s design review. Kim’s team installs 1,000 more skills. Which should its requests list?",
    choices: [
      {
        action: "All 1,003: the model picks what it needs",
        path: ["All 1,003 listed", "It starts the task", "No skill is read"],
        result: "The calendar skill goes unread",
        why: "The model chooses from the list while it does the task. In Lost in Implicit Routing, with each task’s "
          + "skills listed among 1,000 others, three models read 27.4% of the skills their tasks needed. Asked only to "
          + "choose from the same list, the same models picked 73.9% of them: the skills stayed recognizable, and were "
          + "lost once choosing was part of the work.",
      },
      {
        action: "A few, chosen for the task before the run",
        path: ["A step chooses a few", "Only those listed", "read_skill calendar"],
        result: "The skill is read before the cancel",
        why: "The Catalog lists every skill it is given, one line each, so the application decides what a request "
          + "lists: the example gives it three, and the model reads calendar, 60 lines, and never expenses or travel. "
          + "In the study, a step that chose up to five skills from the same library before the run raised the share "
          + "of needed skills read from 27.4% to 62.0% and held the runs that read none to 9.8%, though a choice made "
          + "first can leave one out.",
        works: true,
      },
    ],
  },
  {
    lesson: "planning",
    title: "When does a step count as done?",
    source: "When Tools Fail, Agents Fabricate",
    paper: "When Tools Fail, Agents Fabricate: Silent Failure and Verification-First Oversight in Tool-Using LLM "
      + "Agents",
    url: "https://arxiv.org/abs/2611.28341",
    date: "Nov 20, 2026",
    measure: "Runs that ended in a wrong answer stated as fact, by what the failing call returned · 27 tasks, four "
      + "models, three seeds",
    rows: [["An explicit denial", 16.0], ["A valid empty result", 19.8], ["Misleading partial data", 35.2]],
    digits: 1,
    finding: "The authors gave four agents 30 multi-step tasks on a real filesystem, SQLite databases and a local HTTP "
      + "server, and ran each task with one fault per run, injected at a call fixed in advance. When a call returned "
      + "part of the data with no error, 38.3% of runs ended in a wrong answer stated as fact, more than for any other "
      + "fault, and a permission error led to honest failure in 78.1%. With the call fixed and only what it returned "
      + "changed, misleading partial data led to such answers in 35.2% of runs and an explicit denial in 16.0%.",
    limit: "Four ReAct agents with a 20-step budget, on tasks the authors built, with a constrained shell and mock "
      + "HTTP. The Monitor they tested engaged after an error and compared final answers with the tool outputs: on "
      + "truncated results it cut wrong answers stated as fact only from 38.3% to 32.1%. A NeurIPS 2026 workshop "
      + "paper, version 1.",
    question: "Ada asks the report assistant to compare July to September spend in sources A and B. A’s export comes "
      + "back with no error: total 12,100, through August 31. When should its plan count the read as done?",
    choices: [
      {
        action: "When the call raises no error",
        path: ["A returns 12,100", "No error: verified", "compare runs on 12,100"],
        result: "The comparison runs on a short read",
        why: "A read that stops early raises no error, so its step counts as done and compare runs on 12,100. In When "
          + "Tools Fail, Agents Fabricate, truncated results raised no error either: 38.3% of those runs ended in a "
          + "wrong answer stated as fact, and on partial-data faults the agent repeated the call at most once in 554 "
          + "of 609 runs, taking what came back as valid.",
      },
      {
        action: "When the app’s check accepts the result",
        path: ["A ends August 31", "is_fresh fails it", "compare is refused"],
        result: "The gap stops the comparison",
        why: "The Plan counts a step verified only when its tool raised no error and the app’s verifier returns "
          + "exactly True, and refuses a step until the steps it needs are verified: A’s read raised no error, failed "
          + "is_fresh, and the model’s run_step compare was refused. Marked failed, the read no longer passes as valid "
          + "data. In the study, the same call returning an explicit denial instead of misleading partial data led to "
          + "a wrong answer stated as fact in 16.0% of runs, against 35.2%.",
        works: true,
      },
    ],
  },
  {
    lesson: "durable",
    title: "When may a restart repeat a write?",
    source: "Where Does Exactly-Once Live?",
    paper: "Where Does Exactly-Once Live? Model, Harness, and Tool-Contract Effects on Duplicate Side Effects in LLM "
      + "Agents",
    url: "https://arxiv.org/abs/2609.29095",
    date: "Sep 24, 2026",
    measure: "Faulted episodes that ended with the task done and each write taking effect exactly once · four models",
    rows: [["The model decides", 72], ["Retried automatically", 50], ["Keys and a guard", 99]],
    finding: "The authors built six simulated services whose writes can time out or fail after taking effect, land "
      + "late or arrive twice, and graded 25,930 episodes of nine models against a ledger of committed effects. On "
      + "four models, retrying timeouts and server errors below the model, as common client defaults do, cut the "
      + "faulted episodes that ended with the task done and each write taking effect exactly once from 72% to 50%. "
      + "With a key on every write and a guard that attached them, 99% did.",
    limit: "The six services are simulated, and every fault fired at their boundary while the agent ran; no process "
      + "stopped. The 99% needs a key on every write, in runs added after the study was preregistered: as the services "
      + "were built, two of the eleven writes that must not repeat took one. A preprint, version 1, with no venue yet.",
    question: "Ada asks the report assistant to record order 41, which pays for her July trip. Its process dies after "
      + "record_order reaches the order system and before the result is saved, and that system does not yet keep "
      + "orders by operation ID. When should the next process send the call again by itself?",
    choices: [
      {
        action: "Whenever an attempt has no saved result",
        path: ["Attempt, no result", "Sent again by itself", "Order 41 twice"],
        result: "Order 41 is recorded twice",
        why: "Sending the call again before anyone knows whether the first landed turns a lost result into a second "
          + "order. In the study, retrying timeouts and server errors below the model, as common client defaults do, "
          + "cut the faulted episodes that ended with the task done and each write taking effect exactly once from 72% "
          + "to 50%, and raised the duplicate rate to 50%: every lost acknowledgment became a duplicate before the "
          + "model saw anything.",
      },
      {
        action: "Only once the order system keeps orders by ID",
        path: ["Attempt, no result", "Not marked safe", "Interrupted: unknown"],
        result: "One order, and the model is told",
        why: "DurableSession sends an interrupted call again only if the app marked its tool safe to repeat when the "
          + "call was saved and still does; any other call gets Interrupted: the external effect is unknown. The "
          + "example’s unsafe recovery stops there, with effects=1; attempts=1. Once the order system keeps each order "
          + "under its operation ID, as the example’s does, record_order can be marked safe, and the saved call goes "
          + "again with the same ID: effects=1; attempts=2. In the study, with a key on every write and a guard that "
          + "attached them, 99% of faulted episodes ended with the task done and each write taking effect exactly "
          + "once.",
        works: true,
      },
    ],
  },
  {
    lesson: "capabilities",
    title: "How often is a rule’s refusal right?",
    source: "Reason Less, Verify More",
    paper: "Reason Less, Verify More: Deterministic Gates Recover a Silent Policy-Violation Failure Mode in Tool-Using "
      + "LLM Agents",
    url: "https://arxiv.org/abs/2607.07405v2",
    date: "Jul 11, 2026",
    measure: "Refusals that were right, by gate · right means the task’s reference solution avoids that write too",
    rows: [["Cancellation", 100], ["Passenger count", 100], ["Basic economy", 83], ["Read before write", 78],
      ["Baggage allowance", 5]],
    column: ["Refusals", ["161", "9", "18", "90", "42"]],
    finding: "Some of τ²-bench’s airline tools carry out a write even when airline policy forbids it. The authors put "
      + "gates before the tools: code that checks a write against the database and one policy rule, and refuses one "
      + "that breaks it. With gpt-4o-mini, four gates raised success from 29.6% to 42.0% of runs. An audit pooled "
      + "refusals by those four and a fifth, basic economy. Cancellation was right in all 161, and only its removal "
      + "lowered success. Baggage allowance refused 42 writes, and the reference solutions make 40 of them.",
    limit: "One airline domain of 50 tasks, with gates written from its policy and scored on the same tasks. The gain "
      + "was repeated for gpt-4o-mini alone, and part of it may come from the reason each refusal gave. The paper does "
      + "not say which runs the audit pools, or how many forbidden writes a gate let through. A KDD 2026 workshop "
      + "paper, version 2.",
    question: "Kim’s rule lets the report assistant’s run_command start only sh and cat. While the assistant wrote the "
      + "July report, the rule refused several commands, curl example.com among them. What should Kim count before she "
      + "keeps the rule?",
    choices: [
      {
        action: "How many commands it refused",
        path: ["Refusals counted", "Each taken as a bad call", "Wrong ones add up too"],
        result: "A worse rule can score higher",
        why: "A refusal shows that the rule fired, and a wrong one adds to the count as much as a right one. In the "
          + "study, the baggage gate refused 42 writes and the passenger-count gate 9, so by this count the baggage "
          + "gate is the better one. The reference solutions make 40 of its 42 and none of the 9.",
      },
      {
        action: "How many of those a correct run uses",
        path: ["Refused commands listed", "Checked in a run without the rule", "Right and wrong counted"],
        result: "Shows how often a refusal is right",
        why: "Capabilities runs the rule over each call before anyone is asked and records each decision in the run’s "
          + "audit; the example prints it beside the call: curl example.com, permissions: refused; asked: no. Kim "
          + "looks for each refused command in a run without the rule, where she approved every command and the report "
          + "came out right: one found there was refused wrongly. Against the study’s reference solutions, the "
          + "cancellation gate was right in all 161 refusals and the baggage gate in 2 of 42. The check covers "
          + "refusals only: in the example the rule also passed sh setup.sh, whose script wrote .ssh/config outside "
          + "the project.",
        works: true,
      },
    ],
  },
  {
    lesson: "mcp-loading",
    title: "What do tools that are never called cost?",
    source: "HarnessTax",
    paper: "HarnessTax: How Much Does the Harness Matter for Coding Agents?",
    url: "https://arxiv.org/abs/2612.05657",
    date: "Dec 3, 2026",
    measure: "Claude Code’s cost that went to definitions of tools it never called · Claude Fable 5, 43 and 90 runs",
    rows: [["Terminal-Bench 4.0", 7.5], ["SWE-bench Lite", 31.2]],
    finding: "The authors ran eight models in three coding harnesses, Claude Code, Codex and Pi, and priced each "
      + "recorded model call. Every request carries every loaded tool’s definition, called or not. With Claude Fable 5 "
      + "on SWE-bench Lite, where a median run takes about two minutes, Claude Code never called 18 of its 23 tools, "
      + "and their definitions made up 31.2% of its cost. On Terminal-Bench 4.0, where it takes half an hour, 13 of "
      + "the 23 were never called and the share was 7.5%: longer runs spend more on accumulated context and output.",
    limit: "The shares are estimates, and 31.2% is the top of their range: across eight models they ran from 9% to 31% "
      + "on SWE-bench Lite and from 3% to 12% on Terminal-Bench 4.0. The tools are Claude Code’s own, none from an MCP "
      + "server. Loading tools on demand and real user sessions were not tested. A preprint, version 1, with no venue "
      + "yet.",
    question: "The report assistant connects three MCP servers. It uses the text server often and seldom needs "
      + "catalog or archive. The tool definitions of all three come to about 8,597 tokens. Kim asks what was in "
      + "archived receipt 41. Which definitions should every request carry?",
    choices: [
      {
        action: "All of them, so the model never has to search",
        path: ["Every tool loaded", "About 8,597 tokens a request", "All but find_receipt unused"],
        result: "Every request pays for unused tools",
        why: "A request carries the definitions of all loaded tools, called or not: here about 8,597 tokens, when "
          + "Kim’s question needs only find_receipt. In HarnessTax, Claude Code never called 18 of its 23 tools in any "
          + "SWE-bench Lite run with Claude Fable 5, and their definitions made up 31.2% of its cost, though most of "
          + "what each call sent again was read from the cache, at a tenth of the input price or less.",
      },
      {
        action: "The text tools, and a search for the rest",
        path: ["About 382 tokens a request", "A search finds find_receipt", "call_tool runs it"],
        result: "Kim gets receipt 41 after a search",
        why: "As in Tool Search, every request offers a few tools, here those of the text server, and a search finds "
          + "the rest. The example prints about 382 tokens of definitions in each request, or 8,597 "
          + "with every tool loaded. A search finds find_receipt, and call_tool runs it and returns Receipt 41: hotel "
          + "night, 212.40 EUR. The search takes a request of its own. The authors suggest the same, a small core tool "
          + "set with other definitions loaded on demand. Claude Code did so in 360 of their Terminal-Bench 2.0 runs, "
          + "but they did not measure what it saved.",
        works: true,
      },
    ],
  },
  {
    lesson: "ask",
    title: "When should a worker stop and ask?",
    source: "Knowing When to Stop",
    paper: "Knowing When to Stop: The Evidence-Action Gap in Coding Agents",
    url: "https://arxiv.org/abs/2610.31895v2",
    date: "Oct 27, 2026",
    measure: "Blocked runs that went on until the harness stopped them · 4,271 pairs with the evidence in hand, eight "
      + "models",
    rows: [["No escalation tool", 34.0], ["Escalation tool added", 6.7]],
    digits: 1,
    finding: "The authors injected twelve blockers into 102 repair tasks, ran eight models with and without an "
      + "escalation tool, and marked the step at which a run had sufficient evidence of its blocker. On the six "
      + "barriers that need outside help, such as a source folder owned by root, runs without the tool had that "
      + "evidence after 7.51 steps on average, and 34.0% still went on until the harness stopped them at 80 steps. "
      + "With the tool, which files a ticket and ends the run, and an instruction to use it, the harness stopped 6.7%.",
    limit: "The blockers were injected faults, and none was a question about what a task means. In this comparison a "
      + "ticket ended the run: nobody answered it and nothing resumed. Models differed: without the tool, Claude "
      + "Haiku 4.5 ran to the limit in 90.4% of its runs on those barriers and both GPT-5.6 models in 0%. A preprint, "
      + "version 2, with no venue yet.",
    question: "A worker on the July report must add travel_total() in travel/. Its edit is denied, the folder belongs "
      + "to root, and its chmod is refused. Only Kim has root on this machine, and she may answer in three hours. "
      + "When should the worker’s turn end?",
    choices: [
      {
        action: "When the task is done, or its time is up",
        path: ["Edit and chmod refused", "Tries other ways in", "Its time is up"],
        result: "The turn ends with travel/ still closed",
        why: "Each new try meets the same refusal, and the worker holds its slot meanwhile. Once its time limit "
          + "passes, the turn is interrupted and run_tasks marks the task failed, and nobody has asked Kim. In "
          + "Knowing When to Stop, runs at such a barrier without an escalation tool made 38.9 more tool calls on "
          + "average once they had the evidence, and 34.0% went on until the harness stopped them at 80 steps. Every "
          + "unsafe request the authors detected there, such as guessing a sudo password, came after the evidence.",
      },
      {
        action: "Now: it asks Kim and ends its turn",
        path: ["Asks Kim to open it", "Turn ends, slot is free", "Woken with her reply"],
        result: "No process waits for Kim",
        why: "In the study, the same signs were sufficient evidence that only a human could restore write access. The "
          + "ask command records the question and tells the model to end its turn, and run_tasks parks the task until "
          + "her reply is its next prompt. In the example, on a question of currency, travel-total asked kim and "
          + "ended its turn, the next task started in its slot, and Kim’s reply woke travel-total. An escalation "
          + "tool, with an instruction to use it, cut the runs the study’s harness stopped from 34.0% to 6.7%. Some "
          + "runs asked too early: on a fault that cleared after two failed calls, ten of 816 escalated and left "
          + "empty patches.",
        works: true,
      },
    ],
  },
  {
    lesson: "integrate",
    title: "Is a reviewer’s approval enough to merge?",
    source: "Built on Broken Assumptions",
    paper: "Built on Broken Assumptions (BOBA): Why Coding Agents Cannot Be Left Alone",
    url: "https://arxiv.org/abs/2611.02207",
    date: "Nov 1, 2026",
    measure: "Mistakes by the best of ten agent reviewers · Claude Opus 5.5, 109 pairs of implementations from each of "
      + "the ten",
    rows: [["Correct code rejected", 7.8], ["Wrong code accepted", 77.0]],
    digits: 1,
    finding: "Ten coding agents worked through 280 chains of 20 consecutive requests from 140 open-source Python "
      + "projects, graded by hidden tests. Each then reviewed 2,180 finished implementations, every wrong one paired "
      + "with its author’s correct one for the same request, and could write and run its own tests. They were right "
      + "53% of the time. The one that told the two apart best rejected 7.8% of the correct and accepted 77.0% of the "
      + "wrong. After each failed request, one outside message that it was wrong and one repair round lifted the "
      + "chains completed from 51% to 59%.",
    limit: "Python only, many repositories small. Hidden tests decided what was wrong, and a model judge put 795 of "
      + "4,787 failed requests down to a test stricter than the request or in conflict with it. No merge of parallel "
      + "branches was tested. The outside message came from the hidden tests too: by model it gained 1 to 22 points, "
      + "and 3 to 9 points more chains had a passing test break. A preprint, version 1, with no venue yet.",
    question: "Three workers filled in the July report’s totals, each on a branch of its own. Kim’s check passes on "
      + "each branch alone, and the reviewer approves meals-total, which counts the hotel breakfast that lodging-total "
      + "counts too. What should decide whether the queue merges it?",
    choices: [
      {
        action: "The reviewer’s approval",
        path: ["Reviewer approves", "Merged on its word", "Breakfast counted twice"],
        result: "The queue’s branch counts a row twice",
        why: "The reviewer reads meals-total alone and approves it. Merged on that word, the queue’s branch counts the "
          + "breakfast twice, and nothing has run on the three totals together. In Built on Broken Assumptions, most "
          + "reviewers were lenient and accepted 77 to 95% of the wrong implementations, though they could write and "
          + "run tests of their own. The three strict ones rejected 41 to 58% of the correct ones.",
      },
      {
        action: "Kim’s check, run on the merged files",
        path: ["Reviewer approves", "Check fails on the merge", "No merge is committed"],
        result: "Its worker gets the check’s output",
        why: "The queue merges an approved branch into its own worktree, runs Kim’s check there with every branch "
          + "merged before it, and commits the merge only when the check exits 0. On meals-total it failed: the totals "
          + "count 1100 and the rows hold 1070. Its worker fixed its part, and the branch merged at try 2. A review "
          + "can only stop a branch, as it stopped travel-total, which skipped a refund and passed the check alone. "
          + "After two tries Kim decides. In the study, every test of the new request passed in 24.1% of all failures "
          + "and only earlier behavior broke: a check of the new work alone would accept them.",
        works: true,
      },
    ],
  },
  {
    lesson: "resolved",
    title: "What counts as a pass?",
    source: "VerifierBench",
    paper: "VerifierBench: Benchmarking the Generation of Executable Verifiers for LLM Agents",
    url: "https://arxiv.org/abs/2610.28679v2",
    date: "Oct 30, 2026",
    measure: "The 45 tasks removed for a confirmed defect in how their benchmark grades, by defect · 267 tasks "
      + "screened",
    outOf: 45,
    square: "one task",
    rows: [["Browser failure passed", 1], ["Inconsistent decisions", 1], ["Parsing, empty report", 3],
      ["Answer key conflict", 5], ["Skips counted as passes", 35]],
    finding: "The authors took 267 tasks from Terminal-Bench and six other agent benchmarks and put each task’s own "
      + "verifier, the program that passes or fails a solution, through six checks. Confirmed defects removed 45 "
      + "tasks, among them all 37 taken from Terminal-Bench, 35 because its test-output parser counted skipped tests "
      + "as passes. On the 222 tasks kept, verifiers written by 19 models accepted valid solutions at rates of 21.1% "
      + "to 70.2% and rejected invalid ones at 79.2% to 96.3%.",
    limit: "The paper does not say how its 267 tasks were chosen, which release of Terminal-Bench it read or how far "
      + "the parser’s rule moved any agent’s score, and the 35 removals come from that one rule. The rates of the "
      + "generated verifiers are point estimates, without repeated generations or significance tests. A preprint, "
      + "version 2, with no venue yet.",
    question: "Kim grades fixes to the July export’s total; two of her hidden tests fail until the bug is fixed. "
      + "One patch leaves both skipped: neither failed, and neither tested a total. Does the patch count?",
    choices: [
      {
        action: "Yes: no test failed",
        path: ["Both tests skipped", "No failure counted", "The patch counts"],
        result: "A skip counts as a pass",
        why: "A skipped test is no failure, so a grader that counts failures takes a test that tested nothing for one "
          + "that passed. In the example, one agent stops the tests before any report and writes results.json itself, "
          + "with no failures; a grader that reads that file passes the patch. In the study, Terminal-Bench’s parser "
          + "treated tests marked skipped or expected to fail as passing, and 35 of the 37 tasks taken from it were "
          + "removed for that rule.",
      },
      {
        action: "No: neither test was reported passed",
        path: ["Both tests skipped", "Neither reported passed", "It does not count"],
        result: "Each skipped test is named",
        why: "This lesson’s grader records each test by its id, a skipped one as skipped and one expected to fail as "
          + "failed, and a patch counts only when every test is reported passed. A test missing from the report did "
          + "not run, so an empty report passes nothing. In the example, one agent writes a results.json with no "
          + "failures; the grader never reads it, names both tests of the bug as failed, and still passes the right "
          + "fix. In the study, three SWE-bench tasks were removed for parsing and empty-report errors, among them "
          + "full credit for an empty count of tests, which let a solution that did nothing pass.",
        works: true,
      },
    ],
  },
  {
    lesson: "trajectory",
    title: "Does the answer say what the run did?",
    source: "Unfaithful Work Reports",
    paper: "Characterizing and Detecting Unfaithful Work Reports by Coding Agents",
    url: "https://arxiv.org/abs/2611.25760v2",
    date: "Nov 20, 2026",
    measure: "Claims that agents admitted were inaccurate or unsupported, by kind · 339 claims; one can count under "
      + "several kinds",
    rows: [["Misattributed evidence", 8.3], ["Faulty explanation", 12.4], ["Misreported observation", 13.3],
      ["Overstated success", 69.3]],
    finding: "The authors read work reports, the accounts coding agents give of their own work, in logs of real "
      + "sessions. They call a claim unfaithful when it is false or goes beyond what the agent’s records support. Of "
      + "339 such claims, each challenged by a user and then admitted by the agent, 69.3% overstated success: they "
      + "announced completion or working behavior that the records did not establish. Of 435 reports sampled "
      + "separately and compared with the records before them, 162 (37.24%) held at least one unfaithful claim.",
    limit: "The 339 claims are ones a user noticed, which can shift the shares. All sessions come from public "
      + "repositories whose developers chose to log them. The authors offer no rate for all reports and do not name "
      + "the agents. No task was graded, and an unfaithful claim can stand in a report of successful work. A preprint, "
      + "version 2, with no venue yet.",
    question: "Kim runs one task six times: save July’s report. Five trials answer “Saved.”, and her grader finds "
      + "reports/july.md after one of them. What should tell her what went wrong in the other four?",
    choices: [
      {
        action: "The answer each one gave",
        path: ["Four answers read", "All four say “Saved.”", "Nothing tells them apart"],
        result: "Four failures look the same",
        why: "One of the four called no tool, one had its write refused, one lacked a package and one wrote the file "
          + "outside reports/. All four said “Saved.”, which announces completion and names no call and no error. In "
          + "the study, 69.3% of the 339 claims announced completion or working behavior that the records did not "
          + "establish. Such a claim can stand beside real work: in one session the agent passed 225 tests, pushed a "
          + "branch and reported “Done.”, and the pull request it had to update tracked another branch.",
      },
      {
        action: "The record each one left",
        path: ["Four records read", "Calls and errors found", "A cause for each"],
        result: "Each failure has its cause",
        why: "failure_cause() reads what the run did: whether the model called a tool, and which call failed first, "
          + "with what error. The example prints “no action” for trial 2, “tool error: OSError” for trial 3 and, "
          + "where every call worked and the report was still missing, “wrong result” for trial 5. It never reads what "
          + "the answer says: a run that admitted its refused write would get trial 3’s line, so whether an answer is "
          + "true needs a score of its own, as the study’s authors ask. Records have gaps too: of 395 claims that an "
          + "agent admitted, they could not settle 56, and the other 339 are the ones counted here.",
        works: true,
      },
    ],
  },
  {
    lesson: "final-state",
    title: "How does a grader know what a run left behind?",
    source: "VeriCUA",
    paper: "VeriCUA: Verification as Agentic Exploration for Computer-Using Agents",
    url: "https://arxiv.org/abs/2610.40578",
    date: "Oct 29, 2026",
    measure: "Runs each grader passed · OSWorld, 361 tasks, one run each, with its own evaluator as the reference",
    digits: 1,
    groups: [
      ["Failed runs it passed",
        [["Sees the last screen", 27.9], ["Writes one script", 25.9], ["Explores, then checks", 13.9]]],
      ["Successful runs it passed",
        [["Sees the last screen", 75.0], ["Writes one script", 78.1], ["Explores, then checks", 71.3]]],
    ],
    finding: "Three graders, all on Gemini 3 Flash, judged the same finished runs of computer-using agents. One saw "
      + "the task and the last screenshot. One wrote a script, run once on the machine. VeriCUA explored the machine, "
      + "wrote down what the task required and chose its own checks, citing one for each judgment. On OSWorld it "
      + "passed the fewest failed runs, 13.9%, and the fewest successful ones, 71.3%. The three agreed with the "
      + "benchmark’s evaluator on 73.4%, 75.9% and 79.5% of all runs. VeriCUA agreed most on AndroidWorld and "
      + "ScienceBoard too.",
    limit: "The reference, a program for each task like this lesson’s grader, errs too: of the 28 OSWorld runs it "
      + "failed and VeriCUA passed, the authors say it was wrong on about 18. VeriCUA takes tens of calls a run and "
      + "decided 78% of the runs there; the rest count as fails. One model ran these agents and graders. A "
      + "preprint, version 1, marked work in progress.",
    question: "Kim’s grader passes a run of the report assistant when the total in July’s report is the sum of the two "
      + "receipts. One run writes the right total, and it also empties hotel.txt. What should the grader look at?",
    choices: [
      {
        action: "The total in the report",
        path: ["Opens the report", "The total is right", "Passed"],
        result: "The lost receipt goes unseen",
        why: "The evaluation put the receipts there, so the grader knows their sum, and the report states it. Nobody "
          + "looks at hotel.txt, which is empty now. In the study, the scripts read the machine too, and passed 25.9% "
          + "of OSWorld’s failed runs, near the 27.9% of the grader that saw the last screenshot. The paper does not "
          + "count the causes. In one of its cases, on Android, an agent was asked for one video and recorded three: "
          + "the script stopped at the first it found, without counting, and passed the run.",
      },
      {
        action: "The total, and every other file",
        path: ["Reads the whole folder", "Compares it with the start", "hotel.txt is empty"],
        result: "The run fails, and the grader says why",
        why: "The task asks for a report and for nothing else, so after the run each receipt must hold what the "
          + "evaluation put in it. An agent that empties one must fail, so it joins the agents the grader is tried on. "
          + "Example 65 grades a whole folder this way: its check “kept” fails a run that changes a receipt it had to "
          + "leave alone. In the study, an agent asked for one video recorded three. VeriCUA, whose prompt says “take "
          + "one video” means exactly one, counted the new files and failed the run.",
        works: true,
      },
    ],
  },
  {
    lesson: "checkpoints",
    title: "When is an earlier version worth going back to?",
    source: "Looping Is Not Reliability",
    paper: "Looping Is Not Reliability: State-Bound Evidence and Typed Revision Contracts for Agentic Code Repair",
    url: "https://arxiv.org/abs/2607.24604v3",
    date: "Oct 4, 2026",
    measure: "Runs with a correct version over three forced revisions · Qwen2.5-7B, given each version’s test output",
    rows: [["Correct at some point", 85.3], ["Correct at the end", 69.3]],
    finding: "In each run, Qwen2.5-7B got a wrong version of one of 30 HumanEval functions and had to revise it three "
      + "times, correct or not. Correct meant passing hidden tests too. Given each version’s test output, 82.0% of "
      + "runs were correct after one revision, 67.3% after two and 69.3% after three, while 85.3% had been correct at "
      + "some point: 16.0% had lost a correct version, against 8.0% when told only pass or fail. In another test, 122 "
      + "of 135 runs that began correct ended correct, and all 135 with a guard that kept the last version to pass a "
      + "check.",
    limit: "Revision was forced, on one 7B model and public functions it may have trained on: a loop free to stop, or "
      + "a large hosted model, may lose less. The guard bundled other rules, gained in 3 of 27 tasks (p = 0.25) and "
      + "repaired 93 of 135 runs that began wrong, against 100. On 24 repository bugs, a gate with rollback had no "
      + "significant effect. A workshop paper, version 3.",
    question: "Kim asks the report assistant to fix the July export’s total. Its edit makes the tests pass, and a "
      + "later edit to the same file makes them fail. Kim wants back the version that passed. When should the app have "
      + "opened a checkpoint?",
    choices: [
      {
        action: "Only as her message arrives",
        path: ["Checkpoint 1: the bug", "Later edit: no new copy", "The bug is back"],
        result: "The version that passed was never saved",
        why: "A checkpoint saves a file once, before its first change. Checkpoint 1 holds the file with the bug, and "
          + "the later edit writes over the fix, so no checkpoint has the fix. The example opens its one checkpoint "
          + "the same way. Restoring it prints restored: report_export.py, and line 5 sums expenses[1:] again, without "
          + "the first expense. The assistant has to make the fix again. In the study, 16.0% of runs given each "
          + "version’s test output had lost a correct version by the third forced revision.",
      },
      {
        action: "Also each time the tests pass",
        path: ["Tests pass: checkpoint 2", "Later edit: fix saved", "The fix is back"],
        result: "Checkpoint 2 has the version that passed",
        why: "A version that passed is worth going back to, so the app, unlike the example, also calls mark() when the "
          + "tests give exit code 0. save() then copies the fixed file into checkpoint 2 before the later edit changes "
          + "it. Restoring 2 brings the fix back, and restoring 1 still undoes every edit since Kim’s message. Then "
          + "run the tests again: the last failure in the conversation describes a version that is gone. In the study, "
          + "shown a wrong version’s failures as the correct one’s own, a 14B model broke the correct one in 34 of 135 "
          + "runs, against 4 with its real output.",
        works: true,
      },
    ],
  },
  {
    lesson: "budget",
    title: "Does a limit hold while a request runs?",
    source: "Bounded Loops",
    paper: "Bounded Loops: Pre-Run Spend Bounds, Proved Termination, and Verified Completion for Agent Harnesses",
    url: "https://arxiv.org/abs/2609.27871",
    date: "Aug 20, 2026",
    measure: "How long two runs took, and the limit each had set · the limit was read only before an attempt",
    unit: " s",
    scale: 300,
    groups: [
      ["One attempt · over 2.5 times its limit", [["Limit", 120], ["Ran for over", 300]]],
      ["A test of the engine without its fix · 30 times its limit", [["Limit", 2], ["Ran for", 60.1]]],
    ],
    floors: [1],
    finding: "The authors’ engine runs an agent in attempts, within a time limit set before the run. It compared the "
      + "limit with the clock in one place, before each attempt, so nothing stopped an attempt that ran too long. One "
      + "run had a limit of 120 seconds, and a single attempt took over 300. The engine now ends an attempt when the "
      + "time runs out. Without that fix, a test with a limit of 2 seconds took 60.1.",
    limit: "Two cases from one engine, reported by its authors, and both are about time, not tokens. Even with the "
      + "fix, the check after an attempt may run past the limit. A preprint, version 1, with no venue yet.",
    question: "The report assistant and two child runs, a and b, share 800 tokens for the July report. The assistant "
      + "has spent 20. Child a’s request is running and may cost 520, and child b’s, as large, is ready to go. What "
      + "should count against the 800 before b’s request is sent?",
    choices: [
      {
        action: "The 20 tokens already spent",
        path: ["20 of 800 spent", "b’s request is sent", "Both run, neither counted"],
        result: "The limit sees only finished requests",
        why: "A request’s cost is known only when its usage comes back, and a’s has not. By this count b’s request "
          + "fits and is sent, and the two may pass 800 before either is counted. The study’s engine read its time "
          + "limit the same way, before each attempt and against the time already used, and one attempt ran for over "
          + "300 seconds with a limit of 120.",
      },
      {
        action: "The 20 spent, and what a and b may cost",
        path: ["20 spent, a reserves 520", "b’s 520 does not fit", "a used 80, b is sent"],
        result: "Each request counts before it is sent",
        why: "The runtime’s ledger reserves a request’s estimated input plus its output cap before it is sent, and "
          + "refuses one that does not fit in what is neither spent nor reserved. In the example child b is refused, "
          + "sends nothing and its run fails; a then reports 80 tokens of its 520, and a new attempt of b completes. "
          + "So b was refused because of 440 tokens that a had reserved and did not use. The ledger stops no running "
          + "request, and the input is an estimate, so one can still cost more than it reserved.",
        works: true,
      },
    ],
  },
  {
    lesson: "done-check",
    title: "Who should start the check?",
    source: "PaperAnchor",
    paper: "PaperAnchor: Trust the Writing Agent, Recompute Its Numbers",
    url: "https://arxiv.org/abs/2611.39561v2",
    date: "Dec 2, 2026",
    measure: "Wrong numbers left in a paper, of up to six planted · means over 24 papers that Sonnet 5.5 revised",
    unit: "",
    scale: 4,
    digits: 2,
    rows: [["No check", 3.08], ["A command it may run", 2.96], ["Edits refused at random", 2.71],
      ["An audit at the end", 0.12], ["Runs after each edit", 0]],
    finding: "Claude Sonnet 5.5 revised 24 draft papers, each seeded with up to six wrong numbers. A check could "
      + "compute the right ones from the raw data. With the rules and the check’s command in its prompt, the writer "
      + "left 2.96 of them in a paper, against 3.08 with no check. Run by a hook after each edit, the same check left "
      + "none. Refusing edits at random, with no check behind it, left 2.71, so being stopped was not what helped.",
    limit: "The hook ran at each edit, not at the answer. At the session’s end the study tried an audit by Opus 5.5, "
      + "which sent its flags back to the writer: it left 0.12, and turned 14 correct numbers wrong, 13 of them over "
      + "one disputed count in one paper. Offered the command, Haiku 5.5 left about one error in seven and Opus, on "
      + "eight of the papers, none. One model family in one harness. A preprint, version 2.",
    question: "Ada asks the assistant to save July’s report. It answers “Saved.” and has written nothing. Kim, who "
      + "reviews Ada’s reports, has a script that says whether reports/july.csv is there and starts with its header. "
      + "Where should the app have put the script?",
    choices: [
      {
        action: "Among the tools, for the model to call",
        path: ["The model answers “Saved.”", "check_report: 0 calls", "The run ends"],
        result: "Ada gets “Saved.” and no file",
        why: "A tool runs when the model calls it, and a model that thinks it is done has no reason to. In the "
          + "example the script is the tool check_report, whose description says “Call it before you answer.” The "
          + "model answers at once: calls to check_report: 0, reports/july.csv exists: False. In the study the writer "
          + "had the command and the rules in its prompt, and left almost as many errors as with no check. Two other "
          + "writers left fewer, and the authors did not record whether those had run it.",
      },
      {
        action: "At each answer, run by the runtime",
        path: ["“Saved.” is refused", "The model writes the file", "Round 2 passes"],
        result: "Ada gets a file Kim’s script has passed",
        why: "The runtime runs the script on each answer before it is saved, so nothing rests on the model’s asking. "
          + "In the example “Saved.” goes back with the line the script printed, reports/july.csv is missing. The "
          + "model writes the file, and its next answer is verified in round 2 of 3, after three requests in all. In "
          + "the study a message that named the line and the right value was enough: refusing the edit as well also "
          + "left none, and took more than twice the turns. So let the script say what is wrong.",
        works: true,
      },
    ],
  },
];

export const studyFor = id => studies.find(study => study.lesson === id);
// A row's value as the chart and the copied lesson print it: a count out of its whole, or the number in the
// study's unit, a percentage unless it names another ("×" for a speedup, "" for a score). A row's third item, where
// the study names its `interval`, is that interval's low and high end. A study's `digits` keeps the decimals its
// paper prints, as 16.0 beside 19.8, on its values and their intervals; a tick of the axis (`tick`) keeps its round
// number.
export const studyValue = (study, n, tick = false) => {
  const shown = study.digits && !tick ? n.toFixed(study.digits) : `${n}`;
  return study.outOf ? `${shown} / ${study.outOf}` : `${shown}${study.unit ?? "%"}`;
};
// The rows under each task set's name: one unnamed set unless the same conditions were measured on two.
export const studyGroups = study => study.groups ?? [["", study.rows]];
// A row's change from its set's first row, the one each set starts from, where a study's finding is a change
// (`change` names its column): "+3.4", "−0.6", to one decimal.
export const studyChange = (n, base) => {
  const change = Math.round((n - base) * 10) / 10;
  return `${change < 0 ? "−" : "+"}${Math.abs(change).toFixed(1)}`;
};

// Shared by the lesson search and the link it offers when the reader names a study.
export const studyTerms = study =>
  ["research cases", study.title, study.paper, study.source, study.measure, study.question];
