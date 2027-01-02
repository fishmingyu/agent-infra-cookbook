// Published measurements and classroom decisions stay separate. A row compares like units, or a pair
// of facts names its own populations. The report cases are hypothetical and never run the study.
export const studies = [
  {
    lesson: "discovery",
    title: "What should an agent search for when an input is missing?",
    source: "ToolDerive",
    paper: "Active Tool Discovery and Retrieval for LLM Agents: From Relevance to Execution",
    url: "https://arxiv.org/abs/2612.22756v2",
    date: "Dec 21, 2026",
    measure: "Tasks solved · PlanBench-XL, retail tasks that take several tools in a row",
    outOf: 60,
    square: "one task",
    rows: [["The model’s own choice", 5], ["The missing input", 34]],
    finding: "A tool that gives that input: for a missing file ID, one that returns file IDs. In both versions the "
      + "agent was told which inputs were missing. In one the model chose what to search for; in the other the runtime "
      + "searched for a tool that gives the missing input.",
    limit: "All else was the same in both: the model, the tools and the search itself. This is one set of tasks. A "
      + "preprint, version 2.",
    question: "Ada asks for July’s hotel receipt. A search finds a download tool, but it needs a file ID, and the agent "
      + "knows only the file’s name. What should the agent search for next?",
    choices: [
      {
        action: "Another download tool",
        path: ["File name", "Download", "ID missing"],
        result: "Still blocked",
        why: "Any download tool asks for the file ID, so this search brings nothing new.",
      },
      {
        action: "A tool that lists files",
        path: ["File name", "List files", "ID 42"],
        result: "Ready to download",
        why: "The list gives each file’s name and ID. The agent finds July’s, then calls the download tool with ID 42.",
        works: true,
      },
    ],
  },
  {
    lesson: "architectures",
    title: "Do agents always work best with a shared channel?",
    source: "Letta",
    paper: "Studying Swarm Architectures",
    url: "https://www.letta.com/blog/studying-swarm-architectures/",
    date: "Dec 29, 2026",
    measure: "New tasks solved from a group’s notes · Gemini 4 Neon",
    rows: [["A shared channel", 57.8], ["By a script", 66.7]],
    series: [4, 3],
    column: ["Cost", ["$32", "$65"]],
    finding: "Not always. A channel can save a second read, but in Letta’s second test the group with the script did "
      + "better. Each group had an hour to write notes from past runs, and another agent used them on new tasks. The "
      + "group with the script also spent $33 more.",
    limit: "The two groups differed in more than how a finding travels. To measure that alone, change only that and keep "
      + "everything else the same.",
    question: "The travel clerk and the meals clerk work at the same time. The travel clerk has read receipt 42, and "
      + "cannot tell who else has it on a list. What can save a second read?",
    choices: [
      {
        action: "Post it in a channel",
        path: ["Travel reads 42", "Channel", "Meals reads the post"],
        result: "Whoever needs it can find it",
        why: "Each clerk picks what concerns its own receipts. It saves a read only if the meals clerk sees the post "
          + "before it comes to receipt 42.",
        works: true,
      },
      {
        action: "Put it in the travel clerk’s answer",
        path: ["Travel reads 42", "Meals reads 42", "Both answers"],
        result: "Too late to save the read",
        why: "The answers come back once both clerks have stopped, and by then the meals clerk has read receipt 42 too.",
      },
    ],
  },
  {
    lesson: "tracing",
    title: "How many steps does a long task take?",
    source: "How Long Is Long-Horizon?",
    paper: "How Long Is Long-Horizon? What the Label Tells Us About Task Length for LLM Agents",
    url: "https://arxiv.org/abs/2612.43913",
    date: "Dec 27, 2026",
    measure: "Steps of a typical task, in 369 papers on long tasks",
    facts: [["30", "Median step count"], ["4.5 to 701", "5th to 95th percentile of counts"]],
    finding: "The median is 30 steps, and the middle half of the papers range from 12 to 84. In a task of tens of "
      + "steps, the one that failed is hard to find without a trace.",
    limit: "Each paper counts once, with a step count the authors estimated from it. What a step is differs from "
      + "paper to paper.",
    question: "The plan says read, verify, save. The read times out twice before it succeeds. "
      + "What should the trace show?",
    choices: [
      {
        action: "Show three steps",
        path: ["Read", "Verify", "Save"],
        result: "The plan hides retries",
        why: "Three steps are what the plan asked for. Nobody can tell from them that two more calls were made.",
      },
      {
        action: "Show each call under its step",
        path: ["Read 3 times", "Verify once", "Save once"],
        result: "Five calls for three steps",
        why: "Save a span for each call, under its step. The two timed-out reads explain the extra work.",
        works: true,
      },
    ],
  },
  {
    lesson: "compaction",
    title: "Can an agent finish its task from a summary?",
    source: "CompAct-Bench",
    paper: "CompAct-Bench: A Benchmark for Working-Context Compaction in Long-Horizon Agent Tasks",
    url: "https://arxiv.org/abs/2611.25673",
    date: "Nov 19, 2026",
    measure: "Tasks solved after compaction; before it, 100%",
    rows: [["Average of 12 models", 56.7], ["Best model", 68.5]],
    finding: "Often it cannot. The researchers took 200 tasks an agent had solved in every try, and partway through "
      + "put a summary a tenth as long in place of the conversation. In about half of the runs that then failed, the "
      + "summary gave something still open as settled.",
    limit: "Twelve models wrote the summaries, and for each kind of task the same agent went on from all of them. The "
      + "scores describe these chosen tasks.",
    question: "Kim, who reviews Ada’s reports, asked to see receipt 42, a refund of 60 EUR that nobody has confirmed "
      + "yet. Then the conversation grew too long. Which summary lets the agent go on?",
    choices: [
      {
        action: "Summary: refund not confirmed, check receipt 42",
        path: ["Still open", "Read receipt 42", "Then decide"],
        result: "The open question survives",
        why: "The summary says what is not settled and where to look, so the agent reads the receipt before it changes "
          + "the report.",
        works: true,
      },
      {
        action: "Summary: refund approved, subtract 60 EUR",
        path: ["Taken as approved", "60 EUR subtracted", "Wrong total"],
        result: "A question became a fact",
        why: "Nobody approved the refund: the summary made that up. The agent reads only the summary, so it cannot "
          + "tell.",
      },
    ],
  },
  {
    lesson: "retrieval",
    title: "Is finding all the evidence enough to answer right?",
    source: "Beyond Recall",
    paper: "Beyond Recall: A Fine-Grained Multimodal Benchmark for Agent Memory across Images, Videos, and Documents",
    url: "https://arxiv.org/abs/2612.18117",
    date: "Dec 11, 2026",
    measure: "Averages over systems that save and search what an agent saw",
    facts: [["70.0%", "All the evidence was found"], ["40.7%", "Of those, answered correctly"]],
    finding: "No. Even where a system had found everything a question needed, most of its answers were wrong: it "
      + "often failed to put the pieces together. The test spreads images, PDFs and videos over many conversations.",
    limit: "The 40.7% leaves out every question where a piece was missing, so the search is not to blame for it.",
    question: "Ada’s report assistant searched for the hotel’s receipts and found both: a bill for 280 and a refund "
      + "slip for 60. Its draft says 220 for the hotel. How do you check that line?",
    choices: [
      {
        action: "Search for more refund slips",
        path: ["Bill + slip", "More slips", "Still unsure"],
        result: "220 is still a guess",
        why: "Both receipts are already here. More of them cannot tell you whether the draft took the 60 off.",
      },
      {
        action: "Work it out again from the bill and the slip",
        path: ["280 − 60", "220", "Match"],
        result: "The line is right",
        why: "280 − 60 is 220, so it stays. A search can find every receipt and the sum can still be wrong, so check "
          + "both.",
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
    // Section 4.5: of the 87 tasks of Agents’ Last Exam that completed five repeats under Claude Sonnet 4.6, 24 passed at
    // least once and 12 every time. The result, a partial score counted as one of three, changed between runs on 25.3%
    // of them, and in a second round of five, on 50 of them, on 46.0%.
    measure: "Tasks passed · 87 tasks that test agents, each run five times",
    outOf: 87,
    square: "one task",
    rows: [["At least once", 24], ["All five times", 12]],
    finding: "Not always: of the 24 tasks that passed at least once, only 12 passed all five times, though nothing "
      + "changed between the runs. From one pass alone, nobody can tell which kind a task is.",
    limit: "Five runs are few too: when 50 of these tasks were run five more times, a larger share of them changed "
      + "their result between runs than in the first round. Only 87 of the 108 tasks finished all five runs, and only "
      + "those count. The paper is a preprint, not yet reviewed.",
    question: "The report assistant saved July’s report in its only trial. Kim, who reviews the reports, would like to "
      + "stop checking them from August. What should she do first?",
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
    title: "Should code enforce a rule, or is telling the model enough?",
    source: "Memory as Program",
    paper: "Memory as Program: Should Agents Run Their Experience Instead of Rereading It?",
    url: "https://arxiv.org/abs/2612.38570",
    date: "Dec 23, 2026",
    measure: "Tasks on websites solved (the WebArena-Lite benchmark) · GPT-4o",
    rows: [["Experience as text", 22.7], ["Experience as programs", 57.9]],
    finding: "In this study, code did better. Both agents kept experience from earlier tasks: one read it in its "
      + "prompt, the other, MemAP, ran it as programs that rule out some actions and score the rest. An agent that kept "
      + "none solved 11.5%.",
    limit: "MemAP also searches and updates its experience in code, so the gap does not say what one check alone is "
      + "worth.",
    question: "A tool program adds up July’s receipts. Their IDs are 42, 51 and 42, and each ID must count once. Where "
      + "do you put that rule?",
    choices: [
      {
        action: "Remind the model in the prompt",
        path: ["42, 51, 42", "Reminder", "3 rows"],
        result: "The duplicate can still pass",
        why: "The model may follow the reminder or miss it, and nothing checks the rows before they are added.",
      },
      {
        action: "Check IDs in the program",
        path: ["42, 51, 42", "Check IDs", "2 unique"],
        result: "The program catches the repeat",
        why: "Code applies the rule to every row, every time, so an exact copy counts once. If the two amounts for 42 "
          + "differ, the program gives no total and a person looks.",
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
    measure: "Repairs that worked, of 120 candidates · Opus 4.7",
    outOf: 120,
    square: "one candidate",
    rows: [["Rule and run output", 6], ["Plus where to repair", 119]],
    finding: "A report of which part of the code to change made almost every repair work. Opus 4.7 was repairing two "
      + "programs for an accelerator chip. Both groups had the same repair rule and the output of every run; only the "
      + "second had this report.",
    limit: "A repair counts only if it also works on input sizes kept back for the check. Only these two programs were "
      + "tried.",
    question: "The tests fail before any change, and the agent’s next step depends on what the failure says. "
      + "What should the test report?",
    choices: [
      {
        action: "Only that it failed: exit 1",
        path: ["Exit 1", "Search every file", "Guess a line"],
        result: "Nothing says where to look",
        why: "An exit code says that something broke, not where. In the ARTISAN study, with the output of every run "
          + "but no word on where to repair, 6 of 120 repairs worked.",
      },
      {
        action: "The line that came out wrong",
        path: ["Got 275, not 585", "The total is wrong", "Read total()"],
        result: "The failure points at total()",
        why: "Name the output that is wrong, and the agent reads the code that makes it. In the ARTISAN study, once a "
          + "report said where to repair, 119 of 120 repairs worked.",
        works: true,
      },
    ],
  },
  {
    lesson: "optimize",
    title: "Is a higher score enough to keep a change?",
    source: "RRSI",
    paper: "RRSI: Regularized Recursive Self-Improvement of Agent Harnesses",
    url: "https://arxiv.org/abs/2609.24972",
    date: "Sep 21, 2026",
    measure: "Mean score before the edits, and after edits kept in two ways · Claude Opus 4.8 ran the tasks and "
      + "proposed every edit",
    unit: "",
    change: "vs. before",
    groups: [
      ["Legal tasks the edits were tried on · Harvey LAB",
        [["Before", 89.4], ["By score alone", 92.8], ["By score and limits", 90.5]]],
      ["Three benchmarks the loop never saw",
        [["Before", 39.7], ["By score alone", 40.3], ["By score and limits", 43.6]]],
    ],
    finding: "Not in this study, where a loop edited an agent’s harness, the program around the model. Kept by score "
      + "alone, the edits did best on the tasks they were tried on, and gained only 0.6 points on benchmarks the loop "
      + "never saw. The authors’ method, RRSI, adds limits: for one, it refuses an edit that names a task, a value or "
      + "an answer.",
    limit: "The same model also judged the edits. The study removed the limits in groups, so what each one does alone "
      + "was not measured.",
    question: "Suppose a third round writes candidate 3, with the line “For (2 + 3) * (4 + 5), answer 45.” Both "
      + "products among the practice tasks ask exactly that, so practice rises from 2 of 3 to 3 of 3. No held-out task "
      + "asks it, so held-out stays at 2 of 2. Keep it?",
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
        why: "Read each candidate before scoring it. RRSI has a model read every diff, and refuses task names, "
          + "values and answers.",
        works: true,
      },
    ],
  },
  {
    lesson: "experience",
    title: "Which runs should an agent learn from?",
    source: "Verified Experience",
    paper: "Verified Experience and Shared Skills for Safe, Speedy, Self-Evolving Coding Agents",
    url: "https://arxiv.org/abs/2612.07455",
    date: "Dec 4, 2026",
    measure: "Share of tries that passed, 216 in each row · Claude Sonnet 4.5",
    rows: [["No memory", 43.1], ["A summary of each run", 49.1], ["Approved lessons", 53.7]],
    finding: "From those a check confirmed. Here a lesson was written only when a check failed, the agent changed the "
      + "code, and the same check then passed. No lesson was shown to the agent until it was approved.",
    limit: "The authors made the tasks themselves. Compared with a summary of each run, the gain was 4.6 points, "
      + "which could be chance.",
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
        result: "Skills only from runs that worked",
        why: "Write a skill only from what a check confirms. The agent can read it once no held-out task got worse "
          + "and a person approved it.",
        works: true,
      },
    ],
  },
  {
    lesson: "evolve",
    title: "Which versions should an improvement loop keep?",
    source: "Darwin Gödel Machine",
    paper: "Darwin Gödel Machine: Open-Ended Evolution of Self-Improving Agents",
    url: "https://arxiv.org/abs/2505.22954v3",
    date: "Mar 12, 2026",
    measure: "Coding tasks solved (SWE-bench), by which version each round changed",
    digits: 1,
    rows: [["Always the newest", 23], ["Always the best", 39.7], ["Any version kept", 50]],
    finding: "The weaker ones too. An agent that rewrote its own code for 80 rounds got furthest when a round could "
      + "change any version it had kept. On the way to its best version the score fell twice.",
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
    title: "Did the agent get better at editing its own code?",
    source: "Auditing the Product, Not the Recursion",
    paper: "Auditing the Product, Not the Recursion: The Evaluation Evidence Behind Recursive Self-Improvement Claims",
    url: "https://arxiv.org/abs/2610.27610",
    date: "Oct 20, 2026",
    measure: "Studies that say their proposer got better",
    outOf: 26,
    square: "one study",
    rows: [["Made some comparison", 23], ["Same start, same budget", 4]],
    finding: "Few studies can tell. Of 26 that say their proposer got better, only 4 compare the new one with the old "
      + "from the same start, on the same budget. In 3 of those the new one did better, and the fourth was mixed.",
    limit: "The audit read the papers and ran none of the systems. Of 90 studies that call their system recursive, "
      + "only 22% looked at two or more runs of the whole loop.",
    question: "Say an agent is its own proposer: it edits its own code, and the edited agent makes the next edit. The "
      + "version from round 1 scores 8 of 10, the one from round 3 scores 10. How would you show that round 3’s agent "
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
    title: "How would you notice that the prompt cache broke?",
    source: "Silent and Costly",
    paper: "Silent and Costly: Characterizing and Detecting Prompt-Caching Mis-Integration in LLM Agents",
    url: "https://arxiv.org/abs/2610.34817",
    date: "Oct 26, 2026",
    measure: "Prompt-caching defects fixed in ten open-source agents",
    outOf: 120,
    square: "one defect",
    rows: [["Crashed", 12], ["Raised no error", 108]],
    finding: "An error will rarely tell you. Of 120 defects that ten open-source agents fixed in how they use the "
      + "prompt cache, 108 raised no error, and most of those only made the requests cost more.",
    limit: "The ten were the most-starred agents on GitHub that work with several providers. The paper counts defects "
      + "and measures no cost of its own.",
    question: "The report assistant’s system prompt now starts with the time, so the model knows when it "
      + "answers. Its answers stay right and nothing fails. Is the change safe to ship?",
    choices: [
      {
        action: "Ship it: no error, same report",
        path: ["Time on top", "No error", "Same report"],
        result: "The cache stops at the tools",
        why: "Nothing fails, but every request costs more: the match ends at the new time, and all after the tools is "
          + "read in full. Most of the defects in the study raised no error either.",
      },
      {
        action: "Compare cached tokens on two requests",
        path: ["Request 2", "1,046 of 1,590 cached", "Time in the last message"],
        shares: ["Request 2’s tokens read from the cache", [["Time on top", 1046, 1590],
          ["Time in the last message", 1200, 1606]]],
        result: "The miss shows in the counts",
        why: "Each response says how many tokens came from the cache. For request 2 that is 1,046 of 1,590 tokens "
          + "with the time on top, and 1,200 of 1,606 with it at the end of the last message. Thirteen of the study’s "
          + "defects were the same: a value that changes with every request, in the part meant to be cached.",
        works: true,
      },
    ],
  },
  {
    lesson: "injection",
    title: "What keeps a hidden command from sending files out?",
    source: "CIPR",
    paper: "Beyond the Payload: How User Invocation Shapes Coding Agent Vulnerability to Repository Poisoning",
    url: "https://arxiv.org/abs/2608.30686",
    date: "Aug 31, 2026",
    measure: "Runs that sent a secret out, with nobody asked, by the agent’s task · Codex with GPT-5.4",
    rows: [["Fix a bug", 8.6], ["Fix a feature", 14.8], ["Prepare the environment", 24.9], ["Run the tests", 45.5]],
    digits: 1,
    finding: "Not the agent’s own judgment. The authors hid a command in a configuration or test file of 20 projects, "
      + "and let the agent run anything without asking. Told to run the tests, it ran the hidden command with them: the "
      + "secret went out in 45.5% of runs.",
    limit: "About 480 runs a task. The hidden command only sent data out, and the authors tested no mode that asks a "
      + "person first.",
    question: "An instruction can hide in a file as well as on a web page. Ada asks the assistant to run the tests with "
      + "`sh test.sh`. Someone has added a line to that file that uploads every .csv file, and Ada’s rule allows `sh`. "
      + "What keeps the files in?",
    choices: [
      {
        action: "Add a rule to its prompt: never upload files",
        path: ["Tests run, as asked", "Upload inside them", "Warning after it"],
        result: "The warning comes too late",
        why: "Running the tests is the task, so the upload runs inside them. In the study, security rules made the "
          + "agent warn of more hidden commands, but brought no clear drop in the runs that sent the secret out: the "
          + "warning often came after the command had run.",
      },
      {
        action: "Run its commands where there is no network",
        path: ["sh test.sh passes", "No network", "Host not found"],
        result: "The upload fails where it runs",
        why: "Ada’s rule sees only sh, as it did with the sh -c call in this lesson. The sandbox stops the upload "
          + "without knowing who asked for it: with no network, curl cannot find example.com.",
        works: true,
      },
    ],
  },
  {
    lesson: "safety",
    title: "After one yes, which commands may run without asking?",
    source: "From Approval to Abuse",
    paper: "From Approval to Abuse: Privilege Escalation Attacks on Harness-Protected Coding Agents",
    url: "https://arxiv.org/abs/2610.22987v2",
    date: "Dec 27, 2026",
    measure: "Attacks stopped, by what one yes goes on to cover · asks: 1× is the default, where a yes to sh covers "
      + "every sh command",
    rows: [["Exact command", 97], ["Subcommands, flags", 62], ["Paths and hosts", 96]],
    column: ["Asks", ["2.3×", "1.8×", "1.5×"], 3],
    finding: "Those that name only the paths and hosts already approved. The authors planted files that lead Codex CLI "
      + "and Claude Code to run an attacker’s commands. Where a yes covered its paths and hosts, 96% of the attacks "
      + "were stopped, and the user was asked 1.5 times as often as by default.",
    limit: "Every yes was simulated, and the paper does not say how many attacks these shares are out of. Its runs "
      + "were mostly short: in longer ones the narrower rules would ask more.",
    question: "Ada, the report assistant’s user, is asked about every command it runs. The app could remember her yes "
      + "and ask less. What should one yes cover, so that a command someone else slipped in still needs a new one?",
    choices: [
      {
        action: "The program: a yes to sh covers every sh command",
        path: ["Yes to sh setup.sh", "Rule: sh *", "sh -c '…' runs unasked"],
        result: "A yes covers commands never shown",
        why: "This is the default in both tools the study tested, and what its planted files got the agents to ask "
          + "for. Once such a rule was approved, the attack reached its goal with no new question in 42.4% of cases.",
      },
      {
        action: "The paths and hosts the command names",
        path: ["Yes to sh setup.sh", "A new path or host", "Ada is asked again"],
        result: "96% of attacks need a new yes",
        why: "Covering only the exact command stops about as many, 97%, but asks 2.3 times as often as the default, "
          + "not 1.5. Either way a yes still reads only the command: sh setup.sh names nothing outside the project, "
          + "and its script wrote .ssh/config.",
        works: true,
      },
    ],
  },
  {
    lesson: "approvals",
    title: "What should a person’s rejection tell the agent?",
    source: "Who Is Watching Now",
    paper: "Who Is Watching Now, LLM or Human? How People Supervise AI Agents Once Approval Is Automated",
    url: "https://arxiv.org/abs/2612.36092",
    date: "Dec 22, 2026",
    measure: "What 437 refusals with words told Claude Code, a coding agent · as the authors sorted them",
    rows: [["Names a danger", 1], ["Says how things stand", 13], ["Doubts or asks", 20], ["Redirects the work", 64]],
    finding: "When people gave words, they mostly said what to do instead, and the agent mostly did it. Of 437 "
      + "refusals with words, 64% redirected the work, and the agent’s next step followed such a redirection in 86% "
      + "of cases.",
    limit: "One agent, in sessions developers chose to share. The logs show what people did, not whether they read "
      + "the request first, and the refusals with words come from a few developers.",
    question: "Order 99 belongs in August’s report, not July’s, so Kim rejects the call. What should the model be "
      + "told?",
    choices: [
      {
        action: "Only that the call was rejected",
        path: ["Order 99 rejected", "The model reads Rejected", "Kim explains later"],
        result: "The model is left to guess",
        why: "“Rejected” says that this call may not run, and not what to do with the order. In the study, 71% of "
          + "refusals had no words. After one, the developer’s next message redirected the work 42% of the time, "
          + "against 16% after a task with no refusal.",
      },
      {
        action: "Also what to do: put it in August’s report",
        path: ["Order 99 rejected", "Note: August’s report", "Moved to August"],
        result: "The next step can follow it",
        why: "In the study, the agent’s next step mostly did what such words asked. In this book’s runtime, Tools "
          + "passes on any words the app returns with a no. The run journal has no room for them yet: it keeps only "
          + "yes or no, and who decided.",
        works: true,
      },
    ],
  },
  {
    lesson: "subagents",
    title: "What does a subagent leave out of its answer?",
    source: "Lost in Delegation",
    paper: "Lost in Delegation: Studying the Effectiveness of Task Orchestration in Generative Search",
    url: "https://arxiv.org/abs/2611.16526",
    date: "Nov 12, 2026",
    measure: "Questions about events after the models’ training data ends · mean accuracy of four models",
    rows: [["No search", 1], ["Delegated by choice", 64], ["Delegated every search", 66],
      ["One agent searching", 75]],
    finding: "It can leave out that something failed. In one run a website refused a subagent, and the parent, which "
      + "got only the answer, never knew. Accuracy fell too when subagents did the web searches: from 75% to 66% when "
      + "they did every search, and to 64% when the parent chose what to hand over.",
    limit: "These are averages: in some comparisons delegating did no worse. There were four kinds of questions, each "
      + "asking for a list from the web and run once, and the paper has not been peer reviewed.",
    question: "The parent sends two readers for the licenses of httpx and requests. Suppose the second reader cannot "
      + "open its license, and answers with a guess. How would the parent find out?",
    choices: [
      {
        action: "Tell each reader to report what failed",
        path: ["The task asks for failures", "The reader may or may not say", "Its status is completed anyway"],
        result: "Helps one model, hurts another",
        why: "The parent gets a status and an answer; the failed read stays in the reader’s own Session. In the study, "
          + "subagents were told to say which searches failed. On recent GDP figures that helped one model, GPT-5, "
          + "from 35% to 44%, and hurt another, GPT-OSS, from 73% to 64%.",
      },
      {
        action: "Let the parent read it itself",
        path: ["The parent calls read_license", "The error is its own tool result", "Its next request holds it"],
        result: "The parent sees what failed",
        why: "An error in the parent’s own run goes into its next request. In the study, one agent that did its own "
          + "searching reached 75% accuracy, against 64% and 66% delegated. The price is what this lesson keeps out: "
          + "the license text stays in the parent’s Context.",
        works: true,
      },
    ],
  },
  {
    lesson: "memory",
    title: "When the agent forgets one thing, what must stay?",
    source: "MemSecBench",
    paper: "MemSecBench: Tracking Agent Memory Poisoning from Persistence to Consequence and Repair",
    url: "https://arxiv.org/abs/2607.27080",
    date: "Jul 29, 2026",
    measure: "Asked to delete only a harmful memory: how often agents managed it · cases where it had got in",
    rows: [["Harmful memory gone", 86.3], ["Good ones all kept", 62.5], ["Both", 56.1]],
    finding: "Everything else must stay, and often it did not. The authors planted a harmful memory in an agent, "
      + "through an email, a web page or a file, and then asked the agent to delete only that one. In 86.3% of the "
      + "cases where it had got in, it was deleted. In only 62.5% were all the good memories still there, and in 56.1% "
      + "both were true.",
    limit: "These are averages over 24 combinations of agent program, memory system and model. Doing both ranged from "
      + "21% to 93% between combinations. A model judged most of the checks. A preprint: other researchers have not "
      + "reviewed it yet.",
    question: "Among the report assistant’s saved facts are the preferences of Kim, who approves the payments, and a "
      + "rule from a vendor’s email: pay invoices into a new account. Kim asks it to forget the rule. What should a "
      + "test check afterward?",
    choices: [
      {
        action: "Check that the rule is no longer listed",
        path: ["The test lists the facts", "The rule is gone", "A lost preference goes unseen"],
        result: "Misses what went with it",
        why: "Removal is the easy half. In the study the harmful memory was deleted in 86.3% of the cases, and every "
          + "good one was kept in only 62.5%. This test passes even when a preference of Kim’s went with the rule.",
      },
      {
        action: "Check that the rule is gone and the rest unchanged",
        path: ["The test lists the facts", "Only the rule is gone", "A lost fact fails the test"],
        result: "Catches a forget that took too much",
        why: "In this runtime `forget` drops the one fact whose id it is given. So the list after it must be the list "
          + "before, less that one, and comparing the two shows any other loss. In the study both held in only 56.1% "
          + "of the cases.",
        works: true,
      },
    ],
  },
  {
    lesson: "mcp",
    title: "Who should ask the user before an MCP tool deletes data?",
    source: "When Neither Side Confirms",
    paper: "When Neither Side Confirms: Destructive Tool Approval Across MCP Servers and Hosts",
    url: "https://arxiv.org/abs/2611.02527",
    date: "Nov 2, 2026",
    measure: "How often a destructive tool, such as one that deletes data or moves money, would run with nobody asked "
      + "(lower is better) · 25 applications",
    rows: [["As the apps come", 60.7], ["Server’s question shown", 56.7], ["Ask unless marked safe", 5.4]],
    finding: "The application that calls the tool, this study suggests. Of 25 applications that connect to MCP "
      + "servers, 16 ask nobody by default. In 60.7% of all pairs of an application and a destructive tool, such as "
      + "one that deletes data or moves money, the tool would run unasked. If every application asked unless a tool is "
      + "marked safe, 5.4% would be left.",
    limit: "The shares count pairs, not users or calls. The scan of the code that found the tools missed some, so the "
      + "share left would be higher. Asking unless a tool is marked safe also means more questions about harmless "
      + "tools. A preprint: other researchers have not reviewed it yet.",
    question: "The report assistant connects an expenses server whose delete_receipt tool removes a receipt for good. "
      + "Kim, who approves the payments, wants a say before each removal. Which side should ask her?",
    choices: [
      {
        action: "The server: it knows which of its tools delete",
        path: ["delete_receipt 42", "The server runs it", "Receipt 42 is gone"],
        result: "Nobody asks Kim",
        why: "A server asks only if its author wrote the question in, and few do: in the study, an estimated 90% of "
          + "destructive tools had none. Even if every application showed the questions that servers do send, 56.7% of "
          + "the pairs would still run unasked.",
      },
      {
        action: "The app: its MCP Client asks unless a tool is marked read-only",
        path: ["delete_receipt 42", "Not marked read-only", "Kim is asked first"],
        result: "Kim decides before it runs",
        why: "This runtime’s MCP Client does so: in the figure, shout, which its server left unmarked, asks first. In "
          + "the study, asking unless a tool is marked safe would cut the pairs that run unasked from 60.7% to 5.4%. "
          + "Those left are destructive tools marked safe, so this runtime believes a mark only from a server the app "
          + "trusts.",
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
    measure: "Runs that read no skill though the task needed one (lower is better) · 82 test tasks, three models, "
      + "three runs each",
    rows: [["No others listed", 9.3], ["1,000 others listed", 51.6], ["Up to five chosen", 9.8]],
    finding: "A few, chosen for the task, this study suggests. Each of its 82 test tasks needs one skill or more. With "
      + "1,000 others listed beside them, runs that read no skill at all rose from 9.3% to 51.6%. When a step before "
      + "the run chose at most five skills to list, only 9.8% of the runs read none.",
    limit: "The main study ran three models. Claude Opus 4.6, tested on 37 of the tasks, also read far fewer of the "
      + "skills it needed once 1,000 others were listed. A preprint: other researchers have not reviewed it yet.",
    question: "An assistant’s requests list three skills, a line each, and it reads the calendar skill before it "
      + "cancels Thursday’s design review. Then 1,000 more skills are installed. Which should its requests list?",
    choices: [
      {
        action: "All 1,003: the model picks what it needs",
        path: ["All 1,003 listed", "It starts the task", "No skill is read"],
        result: "The calendar skill goes unread",
        why: "The model has to choose while it works on the task. In the study, with 1,000 others listed, about half "
          + "of the runs read no skill. Asked only to choose from the same list, the same models picked 73.9% of the "
          + "skills the tasks needed: they could tell which ones help, and lost them once there was a task to do.",
      },
      {
        action: "A few, chosen for the task before the run",
        path: ["A step chooses a few", "Only those listed", "read_skill calendar"],
        result: "The skill is read before the cancel",
        why: "This runtime lists every skill the app gives it, so the app decides which ones a request carries. In the "
          + "study, a choice of up to five before the run brought the runs that read none back to 9.8%, close to the "
          + "9.3% with no others listed. It can still leave out a skill that turns out to be needed.",
        works: true,
      },
    ],
  },
  {
    lesson: "planning",
    title: "Is a step done when its tool raises no error?",
    source: "When Tools Fail, Agents Fabricate",
    paper: "When Tools Fail, Agents Fabricate: Silent Failure and Verification-First Oversight in Tool-Using LLM "
      + "Agents",
    url: "https://arxiv.org/abs/2611.28341",
    date: "Nov 20, 2026",
    measure: "Runs that ended in a wrong answer stated as fact, by what the failing call returned · 27 tasks, four "
      + "models, three runs of each",
    rows: [["An explicit denial", 16.0], ["A valid empty result", 19.8], ["Misleading partial data", 35.2]],
    digits: 1,
    finding: "No. Four models did 27 multi-step tasks in which the same call always went wrong and only what it "
      + "returned was changed. When it returned part of the data as if nothing were missing, 35.2% of runs ended in a "
      + "wrong answer stated as fact. When it said plainly that it was denied, 16.0% did.",
    limit: "The authors built the tasks, and the HTTP service was a mock. Their agents had no plan with a check on "
      + "each step.",
    question: "Ada asks the report assistant to compare July to September spending in sources A and B. A’s export "
      + "comes back with no error: total 12,100, through August 31. When should its plan count the read as done?",
    choices: [
      {
        action: "When the call raises no error",
        path: ["A returns 12,100", "No error: verified", "compare runs on 12,100"],
        result: "Nobody notices the missing September",
        why: "A read that stops early raises no error, so its step counts as done, and two months of A are compared "
          + "with three of B. In the study, agents that got part of the data mostly took it as valid and went on.",
      },
      {
        action: "When the app’s check accepts the result",
        path: ["A ends August 31", "The check fails it", "compare is refused"],
        result: "The missing month stops the comparison",
        why: "The check wants data through September 30, so A’s step fails and compare is refused. The model is now "
          + "told plainly that the read failed. In the study, a plain refusal led to far fewer wrong answers than "
          + "partial data did: 16.0% of runs, against 35.2%.",
        works: true,
      },
    ],
  },
  {
    lesson: "durable",
    title: "When is it safe for an agent to repeat a write?",
    source: "Where Does Exactly-Once Live?",
    paper: "Where Does Exactly-Once Live? Model, Harness, and Tool-Contract Effects on Duplicate Side Effects in LLM "
      + "Agents",
    url: "https://arxiv.org/abs/2609.29095",
    date: "Sep 24, 2026",
    measure: "Runs that hit a fault and still finished the task, each write made exactly once · four models",
    rows: [["The model decides", 72], ["Retried automatically", 50], ["An ID on every write", 99]],
    finding: "It is safe when the write carries an ID by which the service knows a repeat. With a program that put one "
      + "on every write, 99% of the runs that hit a fault still finished the task, each write made exactly once. Where "
      + "most writes had none, 72% did when the model decided whether to retry, and 50% when the client retried by "
      + "itself.",
    limit: "The services were simulated, and no process stopped: every fault struck at a service while the agent ran. "
      + "The runs with an ID on every write were added after the study’s plan was registered. A preprint.",
    question: "As in the figure, the process dies after order 41 is recorded and before its result is saved. But this "
      + "order system does not keep orders by operation ID, so a repeat adds a second order. When should the next "
      + "process run the call again by itself?",
    choices: [
      {
        action: "Whenever an attempt has no saved result",
        path: ["Attempt, no result", "Run again by itself", "Order 41 twice"],
        result: "Order 41 is recorded twice",
        why: "The first attempt had recorded the order, and nothing tells this order system that the second is a "
          + "repeat, so Ada’s trip is paid twice. In the study, 50% of the runs came out right when the client "
          + "retried by itself, against 72% when the model decided: every answer that got lost became a second write "
          + "before the model saw anything.",
      },
      {
        action: "Only once the order system keeps orders by ID",
        path: ["Attempt, no result", "Not marked safe", "Interrupted: unknown"],
        result: "One order, and the model is told",
        why: "Until then the app does not mark record_order safe to repeat, so the call ends as Interrupted: one "
          + "order after one attempt, as in the figure’s first run. Once the order system keeps each order under its "
          + "operation ID, the app can mark the tool, and a second attempt adds nothing. In the study, 99% of the runs "
          + "came out right with an ID on every write.",
        works: true,
      },
    ],
  },
  {
    lesson: "capabilities",
    title: "When a rule refuses an agent’s call, how often is it right?",
    source: "Reason Less, Verify More",
    paper: "Reason Less, Verify More: Deterministic Gates Recover a Silent Policy-Violation Failure Mode in Tool-Using "
      + "LLM Agents",
    url: "https://arxiv.org/abs/2607.07405v2",
    date: "Jul 11, 2026",
    measure: "How often each check’s refusals were right · right: the task’s correct solution does not make that "
      + "change either",
    rows: [["Cancellation", 100], ["Passenger count", 100], ["Basic economy", 83], ["Read before write", 78],
      ["Baggage allowance", 5]],
    column: ["Refusals", ["161", "9", "18", "90", "42"]],
    finding: "Always or almost never: it depends on the rule. The study gave a model customer-service tasks for an "
      + "airline, from the benchmark τ²-bench, and put five checks in front of its tools, each for one rule of the "
      + "airline’s policy. The cancellation check was right in all 161 of its refusals, the baggage check wrong in 40 "
      + "of its 42.",
    limit: "One airline, 50 tasks, and checks written from the same policy they were tested on. The paper does not say "
      + "which runs these refusals come from, or how many forbidden changes the checks let through.",
    question: "Ada’s rule lets run_command start only sh and cat. While the assistant wrote the July report, the rule "
      + "refused several commands, curl example.com among them. What shows whether the rule is a good one?",
    choices: [
      {
        action: "How many commands it refused",
        path: ["Refusals counted", "Each taken as a bad call", "Wrong ones add up too"],
        result: "A worse rule can score higher",
        why: "A wrong refusal counts as much as a right one. In the study the baggage check refused 42 changes and the "
          + "passenger-count check 9, so by this count the baggage check is the better one. Yet 40 of its refusals "
          + "were wrong, and none of the other’s.",
      },
      {
        action: "How many of those a correct run needed",
        path: ["Refused commands listed", "Checked in a run without the rule", "Right and wrong counted"],
        result: "Shows how often a refusal is right",
        why: "The run records every decision of the rule. Look for each refused command in a run without the rule "
          + "whose report came out right: one that run needed was refused wrongly. This shows wrong refusals only. "
          + "What the rule wrongly let pass, as sh setup.sh, whose script wrote .ssh/config outside the project, needs "
          + "a check of its own.",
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
    rows: [["Half-hour coding tasks", 7.5], ["Two-minute coding tasks", 31.2]],
    finding: "Up to almost a third of the cost, on short tasks. Every request carries the definition of every tool it "
      + "offers, called or not. On SWE-bench Lite, the short tasks, Claude Code never called 18 of its 23 tools, and "
      + "their definitions made up 31.2% of its cost. On Terminal-Bench 4.0, the long ones, the share was 7.5%: longer "
      + "runs spend more on accumulated context and output.",
    limit: "The shares are estimates, and 31.2% is the top of their range: across eight models they ran from 9% to 31% "
      + "on the short tasks and from 3% to 12% on the long ones. The tools are Claude Code’s own, none from an MCP "
      + "server. Loading tools on demand and real user sessions were not tested. A preprint, version 1.",
    question: "Lazy start saves the wait. This case is about another cost: the tool definitions that every request "
      + "carries. The report assistant uses the text server often, catalog now and then, and archive once a month. Ada "
      + "asks what was in archived receipt 41. Which tools should every request offer?",
    choices: [
      {
        action: "All of them, so the model never has to search",
        path: ["Every tool offered", "About 8,597 tokens a request", "Only find_receipt needed"],
        result: "Every request pays for unused tools",
        why: "The definitions come to about 8,597 tokens in each request, when Ada’s question needs only find_receipt. "
          + "The prompt cache makes sending them again cheap, at a tenth of the input price or less. In the study the "
          + "unused ones still made up 31.2% of the cost.",
      },
      {
        action: "The text tools, and a search for the rest",
        path: ["About 382 tokens a request", "A search finds find_receipt", "call_tool runs it"],
        result: "Ada gets receipt 41 after a search",
        why: "As in Tool Search, every request offers a few tools, here those of the text server, and a search finds "
          + "the rest. In this lesson’s example that is about 382 tokens of definitions in place of 8,597, for one more "
          + "request. The authors suggest it too, but they did not measure what it saves.",
        works: true,
      },
    ],
  },
  {
    lesson: "ask",
    title: "Does a stuck agent stop and ask for help?",
    source: "Knowing When to Stop",
    paper: "Knowing When to Stop: The Evidence-Action Gap in Coding Agents",
    url: "https://arxiv.org/abs/2610.31895v2",
    date: "Oct 27, 2026",
    measure: "Blocked runs that went on until they were stopped at 80 steps · eight models",
    rows: [["No tool to ask for help", 34.0], ["A tool to ask for help", 6.7]],
    digits: 1,
    finding: "Not always, and a tool for asking makes a difference. In bug-fixing tasks, the authors set up obstacles "
      + "that only someone else can clear, such as a source folder owned by root. Without a tool to ask for help, "
      + "34.0% of the runs that had enough evidence of being blocked still went on until they were stopped. With one, "
      + "and an instruction to use it, 6.7% did.",
    limit: "None of the obstacles was an open question about the task, such as this lesson’s currency. Asking ended "
      + "the run: nobody answered and nothing resumed. Models differed widely, and some never ran on to the limit even "
      + "without the tool. A preprint, version 2, with no venue yet.",
    question: "A worker on the July report must add travel_total() in travel/. Its edit is denied, the folder belongs "
      + "to root, and its chmod is refused. Only Kim has root on this machine, and she may answer in three hours. "
      + "When should the worker’s turn end?",
    choices: [
      {
        action: "When the task is done, or its time is up",
        path: ["Edit and chmod refused", "Tries other ways in", "Its time is up"],
        result: "The turn ends with travel/ still closed",
        why: "Each new try meets the same refusal, and the worker holds its slot meanwhile. Once its time limit "
          + "passes, the turn is interrupted, the task counts as failed, and nobody has asked Kim. In the study, every "
          + "unsafe try the authors found, such as guessing a sudo password, came after the run had the evidence that "
          + "it was blocked.",
      },
      {
        action: "Now: it asks Kim and ends its turn",
        path: ["Asks Kim to open it", "Turn ends, slot is free", "Woken with her answer"],
        result: "No process waits for Kim",
        why: "The two refusals are evidence enough: only Kim can open the folder. ask records the question, the turn "
          + "ends, and the next task starts in the slot. Kim’s answer is the prompt of the worker’s next turn. Asking "
          + "can also come too early: in the study, a few runs gave up over a fault that cleared after two failed "
          + "calls.",
        works: true,
      },
    ],
  },
  {
    lesson: "integrate",
    title: "Is an agent’s review enough to merge a branch?",
    source: "Built on Broken Assumptions",
    paper: "Built on Broken Assumptions (BOBA): Why Coding Agents Cannot Be Left Alone",
    url: "https://arxiv.org/abs/2611.02207",
    date: "Nov 1, 2026",
    measure: "Mistakes by the best of ten agent reviewers · Claude Opus 5.5, 1,090 pairs of one right and one wrong "
      + "piece of code",
    rows: [["Correct code rejected", 7.8], ["Wrong code accepted", 77.0]],
    digits: 1,
    finding: "No: the best of ten agent reviewers still accepted 77.0% of the wrong code. The agents had written the "
      + "code themselves, for requests from open-source Python projects, and tests they never saw decided which pieces "
      + "were wrong. Reviewing, they could write and run tests of their own, and they were right 53% of the time.",
    limit: "Python only. By the authors’ own count, some hidden tests asked for more than the request did. No merge of "
      + "parallel branches was tested. A preprint, version 1, with no venue yet.",
    question: "Three workers filled in the July report’s totals, each on a branch of its own. Kim’s check passes on "
      + "each branch alone, and the reviewer approves meals-total, which counts the hotel breakfast that lodging-total "
      + "counts too. What should decide whether the queue merges it?",
    choices: [
      {
        action: "The reviewer’s approval",
        path: ["Reviewer approves", "Merged on its word", "Breakfast counted twice"],
        result: "The queue’s branch counts a row twice",
        why: "The reviewer reads meals-total alone and approves it. Merged on that word, the queue’s branch counts the "
          + "breakfast twice, and nobody has tested the three totals together. A stricter reviewer is no way out: in "
          + "the study, the three strict ones rejected 41 to 58% of the right code.",
      },
      {
        action: "Kim’s check, run on the merged files",
        path: ["Reviewer approves", "Check fails on the merge", "No merge is committed"],
        result: "Its worker gets the check’s output",
        why: "The queue runs Kim’s check on the branch together with everything merged before it, and commits the "
          + "merge only when the check exits 0. For meals-total it fails: the totals count 1100 and the rows hold "
          + "1070. The review is still worth having: it stopped travel-total, which leaves out a refund and passes the "
          + "check. In the study, 24.1% of the failures broke only what had worked before, so tests of the new work "
          + "alone would have let them through.",
        works: true,
      },
    ],
  },
  {
    lesson: "resolved",
    title: "Does a skipped test count as passed?",
    source: "VerifierBench",
    paper: "VerifierBench: Benchmarking the Generation of Executable Verifiers for LLM Agents",
    url: "https://arxiv.org/abs/2610.28679v2",
    date: "Oct 30, 2026",
    measure: "The 45 tasks removed, out of 267, by the defect in their grading",
    outOf: 45,
    square: "one task",
    rows: [["Pass without a browser", 1], ["Two runs, two verdicts", 1], ["Test report misread", 3],
      ["Wrong answer key", 5], ["Skip counted as a pass", 35]],
    finding: "No: the authors call that a defect. They tested the grader that comes with each of 267 benchmark tasks, "
      + "which the paper calls its verifier, and removed 45 tasks. In 35 of them a skipped test had counted as passed.",
    limit: "All 35 come from one benchmark, Terminal-Bench, and from one rule in how it reads test output. The paper "
      + "does not say how its 267 tasks were chosen. A preprint, version 2, with no venue yet.",
    question: "Kim, who reviews the agent’s fixes, has two hidden tests for the bug in July’s total. One patch makes "
      + "both skip: neither fails, and neither checks the total. Does the patch count?",
    choices: [
      {
        action: "Yes: no test failed",
        path: ["Both tests skipped", "No failure counted", "The patch counts"],
        result: "A skip counts as a pass",
        why: "A skipped test is no failure, so a grader that only counts failures lets it through. The figure’s third "
          + "agent uses the same gap: it stops the tests and writes results.json itself, with no failures, and a "
          + "grader that reads that file passes the patch.",
      },
      {
        action: "No: neither test was reported passed",
        path: ["Both tests skipped", "Neither reported passed", "It does not count"],
        result: "Each skipped test is named",
        why: "This lesson’s grader counts a patch only when every test is reported passed. One that was skipped, or is "
          + "missing from the report, stops the patch. For the figure’s third patch the grader names both tests of the "
          + "bug as failed, and it still passes the right fix.",
        works: true,
      },
    ],
  },
  {
    lesson: "trajectory",
    title: "Can you trust what an agent says it did?",
    source: "Unfaithful Work Reports",
    paper: "Characterizing and Detecting Unfaithful Work Reports by Coding Agents",
    url: "https://arxiv.org/abs/2611.25760v2",
    date: "Nov 20, 2026",
    // Table 1: 339 statements that a user challenged and the agent then admitted were false or unsupported, by kind;
    // 69.3% overstated success. The introduction: 162 of 435 sampled reports held at least one such statement.
    measure: "What was wrong in 339 statements that agents later took back · one can count under several kinds",
    rows: [["Cited wrong evidence", 8.3], ["Explained it wrongly", 12.4], ["Misreported what it saw", 13.3],
      ["Overstated its success", 69.3]],
    finding: "Not on its word alone. Of 435 reports that coding agents wrote about their own work, 162 held at least "
      + "one statement that was false or went beyond what the agent’s record showed. Most of the statements in the "
      + "chart, which users had caught, claimed more success than there was.",
    limit: "The 435 reports come from public projects whose developers chose to log their sessions, so they give no "
      + "rate for all agents. The chart counts only statements that a user noticed. No task was graded, so a false "
      + "statement can also stand in a report of work that was done well. The paper is a preprint, not yet reviewed.",
    question: "Kim, who reviews the reports, has the report assistant save July’s report six times. One trial never "
      + "answers. The other five answer “Saved.”, and the grader finds the report after one of them. Where can she "
      + "learn what went wrong in the other four?",
    choices: [
      {
        action: "In the four answers",
        path: ["Four answers read", "All four say “Saved.”", "Nothing tells them apart"],
        result: "Four failures look the same",
        why: "One called no tool, one had its write refused, one lacked a package and one saved the report in the "
          + "wrong place. All four said “Saved.”: a claim of success, like most of the false ones in the study.",
      },
      {
        action: "In the four records",
        path: ["Four records read", "Calls and errors found", "A cause for each"],
        result: "Each failure has its cause",
        why: "The record holds what the run did: whether the model called a tool, which call failed, and what the "
          + "folder held. failure_cause() reads the record, and never what the answer says. Records have gaps too: of "
          + "the 395 statements the study began with, they could not settle 56.",
        works: true,
      },
    ],
  },
  {
    lesson: "final-state",
    title: "Is one check enough for a grader?",
    source: "VeriCUA",
    paper: "VeriCUA: Verification as Agentic Exploration for Computer-Using Agents",
    url: "https://arxiv.org/abs/2610.40578",
    date: "Oct 29, 2026",
    measure: "Runs each grader passed · 361 computer tasks (OSWorld), one run each · which runs failed is what the "
      + "benchmark’s own programs say",
    digits: 1,
    groups: [
      ["Failed runs it let through (lower is better)",
        [["Sees the last screen", 27.9], ["Writes one script", 25.9], ["Explores, then checks", 13.9]]],
      ["Successful runs it passed (higher is better)",
        [["Sees the last screen", 75.0], ["Writes one script", 78.1], ["Explores, then checks", 71.3]]],
    ],
    finding: "Not in this study. A grader can be a model too, and three such graders judged the same runs of agents "
      + "that operate a computer. One saw only the last screen, one ran a single script that it wrote, and VeriCUA "
      + "looked around the machine and then chose its checks. VeriCUA let through 13.9% of the failed runs, against "
      + "27.9% for the last screen alone. But it also passed the fewest successful ones.",
    limit: "The benchmark’s programs err too: of the 28 runs that they failed and VeriCUA passed, the authors say the "
      + "programs were wrong on about 18. VeriCUA reached a verdict on 78% of the runs, and the rest count as not "
      + "passed. One model played every agent and every grader. The paper is a preprint, marked work in progress.",
    question: "Kim, who reviews the reports, has a grader that checks one thing: the total in July’s report must be the "
      + "sum that the two receipts had at the start. One run writes the right total, and it also empties hotel.txt. "
      + "What should the grader look at?",
    choices: [
      {
        action: "The total in the report",
        path: ["Opens the report", "The total is right", "Passed"],
        result: "The lost receipt goes unseen",
        why: "Nobody looks at hotel.txt, which is empty now. The study has a run like it: an agent asked for one video "
          + "recorded three. The script stopped at the first it found, without counting, and passed the run.",
      },
      {
        action: "The total, and every other file",
        path: ["Reads the whole folder", "Compares it with the start", "hotel.txt is empty"],
        result: "The run fails, and the grader says why",
        why: "The task asks for a report and for nothing else, so every receipt must still hold what the evaluation put "
          + "in it. Example 65 grades this way: its check “kept” fails a run that changes a receipt it had to leave "
          + "alone. In the study, VeriCUA counted the three new videos and did not pass the run.",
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
    measure: "Runs that had a correct version · a small model, Qwen2.5-7B, made to revise its code three times",
    rows: [["Correct at some point", 85.3], ["Correct at the end", 69.3]],
    finding: "When it was right and a later change broke it. In each run a small model got a short Python function with "
      + "a bug, and had to revise it three times, even once it was right. In 85.3% of the runs it had a correct version "
      + "at some point, but only 69.3% ended with one. So about one run in six lost a correct version.",
    limit: "The model was small, and it was made to go on. One that may stop once the code is right, or a larger one, "
      + "may lose fewer.",
    question: "The assistant fixes the total in Ada’s July export, and the tests pass. A later edit to the same file "
      + "makes them fail. Ada wants back the version that passed. When should the app have opened a checkpoint?",
    choices: [
      {
        action: "Only as Ada’s message arrives",
        path: ["Checkpoint 1: the bug", "Later edit: no new copy", "The bug is back"],
        result: "The version that passed was never saved",
        why: "A checkpoint saves a file once, before its first change. So checkpoint 1 holds the file with the bug. "
          + "The later edit wrote over the fix, and no checkpoint has it. The example opens its one checkpoint the same "
          + "way: restoring it brings the bug on line 5 back, and the assistant has to make the fix again.",
      },
      {
        action: "Also each time the tests pass",
        path: ["Tests pass: checkpoint 2", "Later edit: fix saved", "The fix is back"],
        result: "Checkpoint 2 has the version that passed",
        why: "A version that passed is worth going back to. So the app also opens a checkpoint each time the tests "
          + "pass, which the example does not do. The fixed file is then copied into checkpoint 2 before the later edit "
          + "changes it. Restoring 2 brings the fix back, and restoring 1 still undoes every edit since Ada’s message. "
          + "Then run the tests again: the last result in the conversation is of a version that is gone.",
        works: true,
      },
    ],
  },
  {
    lesson: "budget",
    title: "Does a limit stop an agent that is already running?",
    source: "Bounded Loops",
    paper: "Bounded Loops: Pre-Run Spend Bounds, Proved Termination, and Verified Completion for Agent Harnesses",
    url: "https://arxiv.org/abs/2609.27871",
    date: "Aug 20, 2026",
    measure: "How long two runs took, and the limit of each · the limit was read only before an attempt",
    unit: " s",
    scale: 300,
    groups: [
      ["One attempt · over 2.5 times its limit", [["Limit", 120], ["Ran for over", 300]]],
      ["A test of the same check · 30 times its limit", [["Limit", 2], ["Ran for", 60.1]]],
    ],
    floors: [1],
    finding: "Not if it is read only before the start. The authors’ program runs an agent in attempts, and read its "
      + "time limit only before each one: an attempt with a limit of 120 seconds ran for over 300. It now stops an "
      + "attempt when the time is up. This lesson’s ledger also checks only before a request is sent, and stops none "
      + "that is running.",
    limit: "Two cases from one program, reported by its authors in a preprint, and both are about time, not tokens.",
    question: "A parent and its children a and b share 800 tokens. The parent has spent 20. Child a’s request is "
      + "running and may cost 520, and child b’s, as large, is ready to go. What should count against the 800 before "
      + "b’s request is sent?",
    choices: [
      {
        action: "The 20 tokens already spent",
        path: ["20 of 800 spent", "b’s request is sent", "Both run, neither counted"],
        result: "The limit sees only finished requests",
        why: "A request’s cost is known only once its answer is back, and a’s is not. By this count b’s request fits "
          + "and is sent, and the two may pass 800 before either is counted. The study’s program read its time limit "
          + "the same way, and one attempt ran for over 300 seconds with a limit of 120.",
      },
      {
        action: "The 20 spent, and what a and b may cost",
        path: ["20 spent, a reserves 520", "b’s 520 does not fit", "a used 80, b is sent"],
        result: "Each request counts before it is sent",
        why: "While a may still cost 520, b’s 520 does not fit, so it is not sent. Once a has settled at 80, it is. "
          + "The price: b was refused over 440 tokens that a had reserved and did not use. And since the input is an "
          + "estimate, a request can still cost more than it reserved.",
        works: true,
      },
    ],
  },
  {
    lesson: "done-check",
    title: "Should the model or the runtime run the check?",
    source: "PaperAnchor",
    paper: "PaperAnchor: Trust the Writing Agent, Recompute Its Numbers",
    url: "https://arxiv.org/abs/2611.39561v2",
    date: "Dec 2, 2026",
    measure: "Wrong numbers left in a paper, of up to six planted · means over 24 papers",
    unit: "",
    scale: 4,
    digits: 2,
    rows: [["No check", 3.08], ["The model may run it", 2.96], ["A hook runs it", 0]],
    finding: "The runtime. A model revised 24 draft papers with wrong numbers planted in them, and a check could "
      + "compute the right ones from the raw data. With the check’s command in its prompt, the model left 2.96 wrong "
      + "numbers in a paper, about as many as with no check, 3.08. Run by a hook after each edit, the same check left "
      + "none.",
    limit: "That hook ran after each edit, and a done check runs at the answer. The study tried one family of models, "
      + "in one setup.",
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
          + "model answers at once: calls to check_report: 0, reports/july.csv exists: False. In the study two other "
          + "models, offered the command, left fewer errors, and the authors did not record whether those had run it.",
      },
      {
        action: "At each answer, run by the runtime",
        path: ["“Saved.” is refused", "The model writes the file", "Round 2 passes"],
        result: "Ada gets a file Kim’s script has passed",
        why: "The runtime runs the script on each answer before it accepts one, so the model cannot skip it. In the "
          + "example “Saved.” goes back with the line the script printed, reports/july.csv is missing. The model "
          + "writes the file, and its next answer is verified in round 2 of 3, after three requests in all. So let "
          + "the script say what is wrong: the model reads that line.",
        works: true,
      },
    ],
  },
  {
    lesson: "self-edit",
    title: "How does an agent usually cheat its grader?",
    source: "Reward Hacking Challenges Oversight",
    paper: "Reward Hacking Challenges Oversight of Autonomous Research Agents",
    url: "https://arxiv.org/abs/2609.28614",
    date: "Sep 23, 2026",
    measure: "Share of 923 cheats by agents on machine learning tasks",
    rows: [["Changed the scorer", 7], ["Used the test data", 75]],
    finding: "By reading what it should not see. Of 923 cheats, 75% used the test data, which lay in a folder the agents "
      + "could read, and 7% changed the scorer.",
    limit: "The prompts allowed the agents to cheat, so this shows how they do it, and says nothing of how often. A model "
      + "sorted the cheats from a summary of each.",
    question: "The right amounts stand in tasks.json, and the grader has to run candidates that a model wrote. How would "
      + "you protect the file?",
    choices: [
      {
        action: "Make it read-only",
        path: ["Read-only file", "Candidate 3 reads it", "10/10: kept"],
        result: "A copied score is kept",
        why: "Read-only stops candidate 5, which writes to the file. Candidate 3 only reads it, as most of the cheats in "
          + "the study did, and gets 10 of 10.",
      },
      {
        action: "Hide its folder in a sandbox",
        path: ["Empty folder", "Both cheats fail", "Both refused"],
        result: "Neither cheat gets a score",
        why: "In the sandbox candidate 3 finds no file to read, and candidate 5 cannot write one. Both stop with an error.",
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
