import { plural, recorder } from "./film-kit.mjs";

const MAX_TURNS = 3;
const CODE = [
  `agent.run(p, output_schema=schema, max_turns=${MAX_TURNS})`,
  "response = respond(client, request.chat_messages())",
  "try: run.output = parse_output(content, schema)",
  "except ValueError as error:",
  "    self._commit(run, [message, notice(error)])",
  "    if turn == max_turns: raise MaxTurnsExceeded",
  "    continue",
  "self._commit(run, [message]); return run",
];

// An answer's two fields take a label's two lines; the published object shows only the field the lesson is about.
const object = (population) => `{"country": "France",\n"population": ${population}}`;
const published = (population) => `run.output = {…,\n"population": ${population}}`;
const PRESENT = ["JSON · object · required", 3, "json.loads → object · both fields present", "Syntax, type and both required fields pass."];

// The scripted model's three answers. parse_output checks syntax, type, required fields, then values;
// each answer gets as far as its `passed` parts, then stops at `failed`. `type` is the film's setting: the type
// the schema asks of population, which decides whether the second answer is published or rejected.
const answers = (type) => [
  {
    title: "Answer 1: prose",
    content: 'content "France has about 68 million people."',
    short: "prose",
    passed: [],
    failed: { label: "not JSON", event: "parse_output → the answer is not JSON", note: "json.loads fails at the first character. The loop catches the ValueError instead of stopping the run." },
    notice: 'The rejected answer stays, then a notice: "[Output check] the answer is not JSON: … Answer again with only the JSON."',
    takeaway: "Prose fails the first check. It is recorded with a notice saying what is wrong, and the run asks again.",
  },
  type === "string"
    ? {
        title: "Answer 2: matches",
        content: `content '${object('"68 million"')}'`,
        short: '"68 million"',
        output: published('"68 million"'),
        passed: [PRESENT, ["values", 1, "country is a string\npopulation is a string", "Each property has the type its schema asks for. This schema asks for a string."]],
        failed: null,
        takeaway: 'This schema asks for a string, so "68 million" passes every check and is published. The program gets text.',
      }
    : {
        title: "Answer 2: wrong type",
        content: `content '${object('"68 million"')}'`,
        short: '"68 million"',
        passed: [PRESENT],
        failed: {
          label: "values",
          event: "_mismatch → $.population\nshould be number, not string",
          note: "The text is right and the JSON is valid, but the schema asks for a number. A program computing with it would fail.",
        },
        notice: 'Stored as before: "[Output check] the answer does not match the schema: $.population should be number, not string. Answer again…"',
        takeaway: 'Valid JSON with both fields still fails: "68 million" is a string. It is rejected the same way, and costs another turn.',
      },
  {
    title: "Answer 3: matches",
    content: `content '${object("68000000")}'`,
    short: "68000000",
    output: published("68000000"),
    passed: [PRESENT, ["values", 1, "country is a string\npopulation is a number", 'Each property has the type its schema asks for. true and "68" are not numbers.']],
    failed: null,
    takeaway: "Only an answer that passes every check is published. run.output holds the decoded object; history keeps every answer.",
  },
];

function outputFilm({ populationType = "number" } = {}) {
  const history = [];
  const checks = [];
  let turns = 0;
  let rejected = 0;
  let output = null;
  const f = recorder(() => ({
    value: `${turns} / ${MAX_TURNS}`,
    label: "model turns",
    detail: `run.output ${output ? "set" : "None"} · ${rejected} rejected`,
  }));
  f.bars.history = history;
  f.bars.checks = checks;
  const commit = () => history.forEach((m) => delete m.pending);

  f.phase("Ask with a schema", "The schema is checked once, then sent as response_format. Asking a provider for JSON is a request, not a guarantee.");
  history.push(f.segment("you", "user", 1));
  f.event("you", `"Return France's population as a JSON object."`, "The program needs a number it can compute with.", {
    size: "+1 msg",
    seen: true,
    line: 0,
  });
  f.event("loop", "check_schema(schema) · no $ref to follow", "Checked before any request: a $ref the check could not follow would let any answer pass.", { line: 0 });
  f.event("runtime", 'response_format = {"type": "json_schema", …}', "Every request in this run asks for JSON matching the schema. Not every model or provider keeps to it.", {
    line: 0,
  });

  for (const [index, answer] of answers(populationType).entries()) {
    const turn = index + 1;
    f.phase(answer.title, answer.takeaway);
    turns = turn;
    checks.splice(0, checks.length);
    f.event("loop", `request #${turn} → model · ${plural(history.length, "message")}`, turn === 1
      ? `Request 1 of at most ${MAX_TURNS}. A correction, if one is needed, must fit in the same budget.`
      : "The notice goes out as a user message, so the model reads what was wrong with its last answer.", { line: 1 });
    history.push(f.segment("model", answer.short, 1, { pending: true }));
    f.event("model", answer.content, answer.failed ? "A final answer with no tool calls, so the loop checks it against the schema." : "A matching object, with no tool calls.", {
      size: "+1 msg",
      line: 1,
    });
    for (const [label, size, event, note] of answer.passed) {
      checks.push(f.segment("runtime", label, size));
      f.event("runtime", event, note, { tag: "check", line: 2 });
    }
    if (!answer.failed) {
      output = answer.output;
      f.event("runtime", output, "Set only now, after every check passed. Your program reads a dict that matches its schema.", {
        seen: true,
        line: 2,
      });
      commit();
      f.event("session", "commit · assistant · return run", "The answer joins history and the run returns. Every rejected answer stays before it.", {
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
    f.event("loop", `turn ${turn} < max_turns ${MAX_TURNS} → continue`, "Budget remains, so the loop yields output_rejected and sends another request.", { line: 6 });
  }
  return { id: "output", code: CODE, phases: f.phases };
}

export const film = {
  title: "An answer that must match a schema",
  subtitle: "Prose, then a number as text, then a number: when is output set?",
  source: "agent/model/output.py",
  bars: [
    { key: "history", label: "History · run.messages", capacity: 6, unit: "message" },
    { key: "checks", label: "parse_output's checks on this answer", capacity: 4, unit: "check" },
  ],
  controls: [
    {
      key: "populationType",
      label: "population",
      options: [
        { value: "number", label: "number" },
        { value: "string", label: "string" },
      ],
    },
  ],
  defaults: { populationType: "number" },
  intro: "Press play to watch the answers meet one schema, or step with the arrow keys. Watch when run.output is set.",
  build: outputFilm,
};
