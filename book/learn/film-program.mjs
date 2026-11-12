import { plural, recorder } from "./film-kit.mjs";

// ProgramTools.run in agent/ext/program.py, and the program the model sends to run_program.
// The player draws the code once, so it names the setting instead of changing with it: without
// ProgramTools the model runs the same steps itself, one tool call per request.
const CODE = [
  "program = ProgramTools(reads, max_calls=max_calls)",
  "agent = Agent(tools=program.tools())  # or reads",
  "people = members()",
  "total = 0",
  "for person in people:",
  "    row = expense(member=person)",
  '    total = total + row["amount"]',
  "result = total  # all run_program returns",
];

const MEMBERS = [
  ["ada", 310],
  ["bo", 275],
  ["cy", 420],
  ["dee", 235],
];
const ROW = 150; // one expense record, receipts and notes included
const ASK = "Total the approved expenses for my team.";
const ANSWER = "Your team's approved total is $1,240.";

function programFilm({ mode = "program" } = {}) {
  const request = [];
  const local = [];
  let requests = 0;
  let calls = 0;
  const sum = (list) => list.reduce((total, s) => total + s.size, 0);
  const f = recorder(() => ({
    value: String(requests),
    label: "model requests",
    detail: `${plural(calls, "tool call")} · rows in history: ${request.filter((s) => s.row).length}`,
  }));
  f.bars.request = request;
  f.bars.local = local;
  const commit = () => request.forEach((s) => delete s.pending);
  const ask = () => {
    f.phase(
      mode === "calls" ? "Request 1: list members" : "One request, one program",
      mode === "calls"
        ? "Every tool result becomes a message. The model needs another request to read it and pick the next call."
        : "The model writes the loop once. One tool, run_program, carries the whole orchestration.",
    );
    request.push(f.segment("you", "user", 40));
    f.event("you", ASK, "Four members, one expense record each, one sum.", { size: "+40", seen: true });
    requests = 1;
  };

  if (mode === "calls") {
    ask();
    f.event("loop", "request #1 → model · tools: members, expense", "The model sees the two read tools themselves and calls them one at a time.", {
      line: 1,
    });
    request.push(f.segment("model", "call", 20, { pending: true }));
    f.event("model", "tool_calls · members()", "First it needs the names.", { line: 2, size: "+20" });
    calls += 1;
    request.push(f.segment("tool", "names", 60));
    commit();
    f.event("tool", 'members() → ["ada", "bo", "cy", "dee"]', "The list joins history with its call, as one batch.", { tag: "members", line: 2, size: "+60" });

    f.phase("One row per request", "Four rows, four requests. Each full row enters history, and every later request carries all of them.");
    for (const [index, [name, amount]] of MEMBERS.entries()) {
      requests += 1;
      request.push(f.segment("model", "call", 20, { pending: true }));
      f.event("model", `request #${requests} → expense(member="${name}")`, index === 0
        ? `Request ${requests} carries the member list. The model asks for the first record.`
        : `Request ${requests} carries every record so far, to ask for one more.`, { line: 5, size: "+20" });
      calls += 1;
      request.push(f.segment("tool", name, ROW, { row: true }));
      commit();
      f.event("tool", `expense(member="${name}") → amount ${amount}`, index === 0
        ? "The whole record, receipts and notes, joins history. The model needs only its amount."
        : `Another ${ROW} units in history for one number.`, { tag: "expense", line: 5, size: `+${ROW}` });
    }

    f.phase("Request 6: add up", "Six requests to add four numbers. The model does the sum itself, reading 600 units of rows in its input.");
    requests += 1;
    f.event("loop", `request #${requests} → model · ${sum(request)} units`, "The last request carries every row. No tool is needed now.", { line: 6 });
    request.push(f.segment("model", "answer", 30));
    f.event("model", ANSWER, "Right, after six requests. The model added 310 + 275 + 420 + 235 itself.", { size: "+30", seen: true, line: 7 });
    return { id: "program", code: CODE, phases: f.phases };
  }

  const budget = mode === "budget" ? 4 : 20;
  ask();
  f.event("loop", "request #1 → model · tools: run_program", "One tool is offered. Its description names what a program may call: expense, members.", {
    line: 1,
  });
  request.push(f.segment("model", "program", 90, { pending: true }));
  f.event("model", 'tool_calls · run_program(code="people = …")', "Six lines of Python-subset code, sent as one tool argument.", {
    line: 1,
    size: "+90",
  });

  f.phase(
    "Check, then run inside",
    "Rows land in variables, not in history. Every inner call still passes the program's check and the run's hooks.",
  );
  f.event("runtime", "check AST · no import, attribute or while", "run_program checks every node before running any of it. An unsupported one raises ValueError first.", {
    tag: "program",
    line: 0,
  });
  calls += 1;
  local.push(f.segment("tool", "names", 60));
  f.event("tool", 'members() → ["ada", "bo", "cy", "dee"]', "An inner call goes through the registry like any call. Its result lands in people, not in history.", {
    tag: "members",
    line: 2,
    size: "+60",
  });
  f.event("runtime", 'check("expense", {"member": "ada"}) → None', "Each inner call passes the program's check, then the run's before_tool hooks. Approval is never assumed.", {
    tag: "guard",
    line: 5,
  });
  let total = 0;
  for (const [index, [name, amount]] of MEMBERS.entries()) {
    if (calls === budget) {
      f.phase("The budget stops it", "The fifth call is refused before it runs. No result is assigned, and calls already made are not undone.");
      f.event("error", `call ${calls + 1} > max_calls ${budget} → ValueError`, '"program tool-call budget exhausted". The count is checked before the registry, so the call never runs.', {
        line: 5,
      });
      f.event("tool", `expense(member="${name}") · never runs`, "The last record is never read.", { tag: "expense", line: 5, skipped: true });
      f.event("runtime", "result = total · never assigned", "A program returns a result only if it reaches the end. The partial total stays inside.", {
        tag: "program",
        line: 7,
        skipped: true,
      });
      request.push(f.segment("error", "error", 40));
      commit();
      f.event("tool", "run_program → ValueError: budget exhausted", 'The tool result is {"error": {"type": "ValueError", …}}. The model sees the error, not a partial sum.', {
        tag: "program",
        line: 7,
        size: "+40",
      });
      f.phase("Request 2: no total", "A program is not a transaction. It stopped after four calls, and the model can only report that it did.");
      requests = 2;
      f.event("loop", `request #2 → model · ${sum(request)} units`, "The request carries the call and its error. No record reached history.", { line: 1 });
      request.push(f.segment("model", "answer", 30));
      f.event("model", "I could not total them: max_calls ran out.", "The three records it read never reach the model. A larger max_calls would let the program finish.", {
        size: "+30",
        seen: true,
      });
      return { id: "program", code: CODE, phases: f.phases };
    }
    calls += 1;
    total += amount;
    local.push(f.segment("tool", name, ROW));
    f.event("tool", `expense(member="${name}") → amount ${amount}`, index === 0
      ? `A ${ROW}-unit record held in row. Only its amount is added to total.`
      : `row is replaced and total is ${total.toLocaleString("en-US")}. Nothing has been sent to the model.`, {
      tag: "expense",
      line: index === 0 ? 5 : 6,
      size: `+${ROW}`,
    });
  }

  f.phase("Only result returns", `Only {result, calls} returns to the model. ${sum(local)} units of rows stayed in the interpreter.`);
  f.event("runtime", `result = ${total} · calls = ${calls}`, "The program reached its end and assigned result, the one value run_program hands back.", {
    tag: "program",
    line: 7,
  });
  request.push(f.segment("tool", "result", 20));
  commit();
  f.event("tool", `run_program → {"result": ${total}, "calls": ${calls}}`, "This small result commits with its call, as one batch. It is the program's only output.", {
    tag: "program",
    line: 7,
    size: "+20",
  });
  f.event("runtime", `locals dropped · ${sum(local)} units never sent`, "people, row and every record go away with the interpreter. The model never reads them.", {
    tag: "program",
  });

  f.phase("Request 2: answer", `Two requests instead of six, and the last one carries ${sum(request)} units instead of 800.`);
  requests = 2;
  f.event("loop", `request #2 → model · ${sum(request)} units`, "The second request holds your question, the program and its result.", { line: 1 });
  request.push(f.segment("model", "answer", 30));
  f.event("model", ANSWER, "The same answer as six separate calls would give, from two requests.", { size: "+30", seen: true, line: 7 });
  return { id: "program", code: CODE, phases: f.phases };
}

export const film = {
  title: "One program instead of six turns",
  subtitle: "Four members, four expense records, one sum",
  source: "agent/ext/program.py",
  bars: [
    { key: "request", label: "History the next request carries", capacity: 1000, unit: "unit" },
    { key: "local", label: "Read inside run_program, never sent", capacity: 1000, unit: "unit" },
  ],
  controls: [
    {
      key: "mode",
      label: "mode",
      options: [
        { value: "calls", label: "calls" },
        { value: "program", label: "program" },
        { value: "budget", label: "max_calls=4" },
      ],
    },
  ],
  defaults: { mode: "program" },
  intro: "Press play to watch the run, or step with the arrow keys. Click any event to inspect it.",
  build: programFilm,
};
