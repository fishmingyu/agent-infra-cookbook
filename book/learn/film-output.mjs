import { plural, recorder } from "./film-kit.mjs";

const outputCode = (maxTurns) => [
  `agent.run(p, output_schema=schema, max_turns=${maxTurns})`,
  "response = respond(client, request.chat_messages())",
  "try: run.output = parse_output(content, schema)",
  "except ValueError as error:",
  "    self._commit(run, [message, notice(error)])",
  "    if turn == max_turns: raise MaxTurnsExceeded",
  "    continue",
  "self._commit(run, [message]); return run",
];

// The scripted model's three answers. parse_output checks syntax, type, required fields, then values;
// each answer gets as far as its `passed` parts, then stops at `failed`.
const ANSWERS = [
  {
    title: "Answer 1: prose",
    content: 'content "Ada is a viewer."',
    short: "prose",
    passed: [],
    failed: { label: "not JSON", event: "parse_output → the answer is not JSON", note: "json.loads fails at the first character. The loop catches the ValueError instead of stopping the run." },
    notice: 'The rejected answer stays, then a notice: "[Output check] the answer is not JSON: … Answer again with only the JSON."',
    takeaway: "Prose fails the first check. It is recorded with a notice saying what is wrong, and the run asks again.",
  },
  {
    title: "Answer 2: wrong shape",
    content: `content '{"name": "Ada"}'`,
    short: '{"name"}',
    passed: [["JSON object", 2, 'json.loads → {"name": "Ada"} · an object', "Syntax and type pass. Parsing is only the first of the checks."]],
    failed: { label: "required", event: "_mismatch → $ is missing role", note: "The schema requires name and role, so the answer does not match the schema: $ is missing role." },
    notice: 'Stored as before: "[Output check] the answer does not match the schema: $ is missing role. Answer again…"',
    takeaway: "Valid JSON passes only the first check. A missing required field is rejected the same way, and costs another turn.",
  },
  {
    title: "Answer 3: matches",
    content: `content '{"name": "Ada", "role": "viewer"}'`,
    short: "{name, role}",
    passed: [
      ["JSON · object · required", 3, "json.loads → object · name, role present", "Syntax, type and both required fields pass."],
      ["values", 1, 'name is a string · "viewer" in enum', "Each property matches its schema. Enum matching never treats true as 1."],
    ],
    failed: null,
    takeaway: "Only an answer that passes every check is published. run.output holds the decoded object; history keeps every answer.",
  },
];

function outputFilm({ maxTurns = 3 } = {}) {
  const history = [];
  const checks = [];
  let turns = 0;
  let rejected = 0;
  let output = null;
  const f = recorder(() => ({
    value: `${turns} / ${maxTurns}`,
    label: "model turns",
    detail: `run.output ${output ? "{name, role}" : "None"} · ${rejected} rejected`,
  }));
  f.bars.history = history;
  f.bars.checks = checks;
  const commit = () => history.forEach((m) => delete m.pending);

  f.phase("Ask with a schema", "The schema is checked once, then sent as response_format. Asking a provider for JSON is a request, not a guarantee.");
  history.push(f.segment("you", "user", 1));
  f.event("you", `"Give Ada's contact."`, "The program needs an object with a name and a role it can read without guessing.", {
    size: "+1 msg",
    seen: true,
    line: 0,
  });
  f.event("loop", "check_schema(schema) · no $ref to follow", "Checked before any request: a $ref the check could not follow would let any answer pass.", { line: 0 });
  f.event("runtime", 'response_format = {"type": "json_schema", …}', "Every request in this run asks for JSON matching the schema. Not every model or provider keeps to it.", {
    line: 0,
  });

  for (const [index, answer] of ANSWERS.entries()) {
    const turn = index + 1;
    const last = turn === maxTurns && answer.failed;
    f.phase(
      answer.title,
      last ? "The last allowed answer failed. It is recorded with its notice, then MaxTurnsExceeded ends the run with run.output None." : answer.takeaway,
    );
    turns = turn;
    checks.splice(0, checks.length);
    f.event("loop", `request #${turn} → model · ${plural(history.length, "message")}`, turn === 1
      ? `Request 1 of at most ${maxTurns}. A correction, if one is needed, must fit in the same budget.`
      : "The notice goes out as a user message, so the model reads what was wrong with its last answer.", { line: 1 });
    history.push(f.segment("model", answer.short, 1, { pending: true }));
    f.event("model", answer.content, turn === 3 ? "A matching object, with no tool calls." : "A final answer with no tool calls, so the loop checks it against the schema.", {
      size: "+1 msg",
      line: 1,
    });
    for (const [label, size, event, note] of answer.passed) {
      checks.push(f.segment("runtime", label, size));
      f.event("runtime", event, note, { tag: "check", line: 2 });
    }
    if (!answer.failed) {
      output = { name: "Ada", role: "viewer" };
      f.event("runtime", 'run.output = {"name": "Ada", "role": "viewer"}', "Set only now, after every check passed. Your program reads a dict it can trust.", {
        seen: true,
        line: 2,
      });
      commit();
      f.event("session", "commit · assistant · return run", "The answer joins history and the run returns. Both rejected answers stay before it.", {
        size: "+1 msg",
        line: 7,
      });
      break;
    }
    checks.push(f.segment("error", answer.failed.label, 1));
    f.event("error", answer.failed.event, answer.failed.note, { tag: "check", line: 2 });
    rejected += 1;
    commit();
    history.push(f.segment("runtime", "notice", 1));
    f.event("session", "commit · assistant + notice", answer.notice, {
      size: "+2 msgs",
      line: 4,
    });
    if (last) {
      f.event("error", `turn ${turn} = max_turns → MaxTurnsExceeded`, "Raised after the commit, so error.run holds every rejected answer and its notice.", {
        seen: true,
        line: 5,
      });
      f.event("session", `run.output is None · ${plural(history.length, "message")} kept`, "Nothing invalid was published. The correction history is there to inspect or log.", { line: 5 });
      break;
    }
    f.event("loop", `turn ${turn} < max_turns ${maxTurns} → continue`, "Budget remains, so the loop yields output_rejected and sends another request.", { line: 6 });
  }
  return { id: "output", code: outputCode(maxTurns), phases: f.phases };
}

export const film = {
  title: "An answer that must match a schema",
  subtitle: "Prose, then partial JSON, then a match: when is output set?",
  source: "agent/model/output.py",
  bars: [
    { key: "history", label: "History · run.messages", capacity: 6, unit: "message" },
    { key: "checks", label: "parse_output's checks on this answer", capacity: 4, unit: "check" },
  ],
  controls: [{ key: "maxTurns", label: "max_turns", options: [1, 2, 3].map((n) => ({ value: n, label: String(n) })) }],
  defaults: { maxTurns: 3 },
  intro: "Press play to watch three answers meet one schema, or step with the arrow keys. Watch when run.output is set.",
  build: outputFilm,
};
