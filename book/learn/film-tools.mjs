import { plural, recorder } from "./film-kit.mjs";

const TOOLS_CODE = [
  'tools = ToolRegistry([Tool("add", ..., add)])',
  "raw = chat(msgs, model, tools=tools.definitions())",
  'call = extract_response(raw)["tool_calls"][0]',
  "message = tools.execute(call)  # inside it:",
  "    tool = _tools[name]  # else unknown tool",
  "    args = json.loads(arguments)  # an object",
  "    refusal = check(name, args)  # then approval",
  "    result = tool.function(**args)",
];

// The argument text the model sends: the same call, once as JSON and once not.
const VALID = '{"a": 2, "b": 3}';
const BROKEN = '{"a": 2, b: 3}';

function toolsFilm({ call = "valid" } = {}) {
  const args = call === "json" ? BROKEN : VALID;
  const steps = [];
  const conversation = [];
  let proposed = 0;
  let ran = 0;
  let answers = 0;
  const f = recorder(() => ({
    value: `${ran} / ${proposed}`,
    label: "calls run / proposed",
    detail: `${plural(answers, "tool message")} recorded`,
  }));
  f.bars.steps = steps;
  f.bars.conversation = conversation;
  const step = (actor, label) => steps.push(f.segment(actor, label, 1));
  const answer = (actor, label) => {
    conversation.forEach((m) => delete m.pending);
    conversation.push(f.segment(actor, label, 1));
    answers += 1;
  };

  f.phase("Offer the tool", "The model gets a name, a description and a schema. The Python function stays in the registry.");
  f.event("runtime", 'ToolRegistry([Tool("add", …, add)])', "The registry maps the name add to a Python function. The function never leaves this process.", {
    tag: "registry",
    line: 0,
  });
  f.event("runtime", "definitions() → add(a: number, b: number)", "Only the schema is sent: name, description, parameters. The model never sees the handler's code.", {
    tag: "registry",
    line: 1,
  });
  conversation.push(f.segment("you", "user", 1));
  f.event("you", '"Use add to calculate 2 + 3."', "Your request, with one tool offered beside it.", { size: "+1 msg", seen: true, line: 1 });
  f.event("model", "POST /chat/completions · tools=[add]", "Offering add gives the model a name it can propose, nothing more.", { tag: "provider", line: 1 });

  f.phase("The model proposes", "A tool call is JSON text in a reply. Holding one, valid or not, runs nothing.");
  proposed = 1;
  conversation.push(f.segment("model", "call add", 1, { pending: true }));
  f.event(
    "model",
    `tool_calls: add '${args}'`,
    call === "json"
      ? "The same call with an unquoted key. It looks right to the model; it is not JSON."
      : "A tool call: a name, an argument string and the id call_1. finish_reason is tool_calls.",
    { size: "+1 msg", line: 2 },
  );
  f.event("runtime", "check_tool_calls → id, name, arguments ok", "extract_response needs a distinct id, a function name and arguments as a string, or it rejects the reply.", {
    tag: "parser",
    line: 2,
  });
  f.event("loop", "call in hand · add() has not run", "Whatever its text, a call is data in a reply. Only tools.execute(call) can turn it into a Python call.", {
    line: 2,
  });

  if (call === "ignored") {
    f.phase("Nobody executes", "A proposal with no executor stays a proposal. It cannot even be stored without an answer.");
    f.event("you", "print(call)", "The app shows the proposal and moves on.", { tag: "app", seen: true });
    f.event("runtime", "tools.execute(call) · never called", "No registry sees the call, so nothing resolves the name or decodes the arguments.", {
      tag: "registry",
      skipped: true,
      line: 3,
    });
    f.event("tool", "add(a=2, b=3) · never runs", "No Python function ran. Valid JSON was never a receipt.", { skipped: true, line: 7 });
    f.event("error", "add_items([reply]) → unfinished tool calls", 'JSONSession refuses the reply: "session ends with unfinished tool calls". Every call needs its result.', {
      tag: "session",
      line: 3,
    });
    return { id: "tools", code: TOOLS_CODE, phases: f.phases };
  }

  f.phase(
    "The registry decides",
    call === "valid"
      ? "The registry resolves the name, decodes the arguments and lets hooks refuse. Only then does it call the handler."
      : "The registry stops the call before any handler. A rejected call is still answered, so the model learns why.",
  );
  step("runtime", "resolve add");
  f.event("runtime", 'execute(call) · "add" in _tools', "The name resolves only against this registry. Any other name would stop here as an unknown tool.", {
    tag: "registry",
    line: 4,
  });

  if (call === "json") {
    step("error", "not JSON");
    f.event("error", "json.loads(arguments) → JSONDecodeError", `'${BROKEN}': Expecting property name enclosed in double quotes. The registry catches it.`, {
      tag: "registry",
      line: 5,
    });
    f.phase("Answered, not run", "The handler never ran, yet call_1 has its answer: an error the model can read and act on.");
    f.event("tool", "add(…) · never runs", "No Python function was called for this proposal.", { skipped: true, line: 7 });
    f.event("runtime", "ToolExecution(ran=False, failed=True)", "The registry answered for the handler. ran=False records that nothing executed.", { tag: "registry", line: 3 });
    step("session", "tool msg");
    answer("error", "JSONDecodeError");
    f.event("session", "tool message · call_1 · JSONDecodeError", 'Content: {"error": {"type": "JSONDecodeError", …}}. The call is answered, so the conversation stays valid.', {
      size: "+1 msg",
      line: 3,
    });
    conversation.push(f.segment("model", "call add", 1, { pending: true }));
    f.event("model", `next request → add '${VALID}'`, "The model reads the error and corrects its call. A bad call costs a turn, not a crash.", { size: "+1 msg" });
    return { id: "tools", code: TOOLS_CODE, phases: f.phases };
  }

  step("runtime", "json.loads");
  f.event("runtime", `json.loads(arguments) → ${VALID}`, "Arguments arrive as a string and must decode to a JSON object. NaN and Infinity are refused too.", {
    tag: "registry",
    line: 5,
  });
  step("runtime", "check");
  f.event("runtime", "check → None · add needs no approval", "A before_tool hook could refuse here, and a tool marked needs_approval would wait for approve(call).", {
    tag: "registry",
    line: 6,
  });

  f.phase("The tool acts", "Only now does Python run. The result goes back as a tool message, matched to the call by its id.");
  ran = 1;
  step("tool", "add(2, 3)");
  f.event("tool", "add(a=2, b=3) → 5", "The one moment Python runs. add still checks its own values: both must be finite numbers.", { tag: "handler", line: 7 });
  f.event("runtime", 'json.dumps(5) → "5" · under 100,000 bytes', "A result that is not text is JSON-encoded, then bounded to max_result_bytes before it reaches the conversation.", {
    tag: "registry",
    line: 3,
  });
  f.event("runtime", "ToolExecution(ran=True, failed=False)", "How the call went, kept beside the message text. The agent loop's audit reads it.", { tag: "registry", line: 3 });
  step("session", "tool msg");
  answer("tool", "5");
  f.event("session", 'tool message · tool_call_id call_1 · "5"', "The answer to call_1. The proposal and its result now sit side by side in the conversation.", {
    size: "+1 msg",
    line: 3,
  });
  conversation.push(f.segment("model", "2 + 3 = 5.", 1));
  f.event("model", 'next request → "2 + 3 = 5."', "With the result in its input the model can answer. Sending that request is the agent loop's job.", {
    size: "+1 msg",
    seen: true,
  });
  return { id: "tools", code: TOOLS_CODE, phases: f.phases };
}

export const film = {
  title: "Who runs a tool call",
  subtitle: "The model asks for add(2, 3); the registry decides what runs",
  source: "agent/tools/registry.py",
  bars: [
    { key: "steps", label: "Steps of tools.execute(call)", capacity: 5, unit: "step" },
    { key: "conversation", label: "The conversation", capacity: 4, unit: "message" },
  ],
  controls: [
    {
      key: "call",
      label: "call",
      options: [
        { value: "valid", label: "valid" },
        { value: "json", label: "bad JSON" },
        { value: "ignored", label: "ignored" },
      ],
    },
  ],
  defaults: { call: "valid" },
  intro: "Press play to follow one tool call from proposal to result, or step with the arrow keys. Click any event to inspect it.",
  build: toolsFilm,
};
