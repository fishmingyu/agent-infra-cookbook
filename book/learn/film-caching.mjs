import { call, recorder } from "./film-kit.mjs";

// The provider's cache from examples/55_prompt_cache.py, and the summary request of agent/context/compaction.py.
// The player draws the code once, so it names every setting's line instead of changing with it.
const CODE = [
  "def cached_prefix(parts, earlier):",
  "    for part, other in zip(parts, before):",
  "        if part != other: break",
  "        tokens += estimate_tokens([part])",
  "history.append(message)  # the prefix stays",
  'system = f"Today is {now}.\\n{system}"',
  'content = f"{content}\\n\\nToday is {now}."',
  "prefix_summary_request([*repeated, *since])",
  'usage["prompt_tokens_details"]["cached_tokens"]',
];

// The tokens of each part of a request as examples/55_prompt_cache.py estimates them, and the prompt and cached
// tokens each request reported there. A request's cached part covers whole parts from its start.
export const SIZE = {
  tools: 1046, system: 117, clock: 131, travel: 22, travelCall: 67, travelReceipts: 324, travelTotal: 30,
  meals: 15, mealsCall: 67, mealsReceipts: 424, mealsTotal: 29, report: 20, reportCalls: 127, added: 33,
  instruction: 182, summary: 127,
};
// The same messages with the time at their end, as the example's EndClock writes them.
const STAMPED = { travel: 37, travelReceipts: 339, meals: 30, mealsReceipts: 439, report: 35, added: 48 };
export const REPORTED = {
  nothing: [[1185, 0], [1576, 1185], [1621, 1576], [2112, 1621], [2161, 2112], [2354, 2161]],
  clock: [[1199, 0], [1590, 1046], [1635, 1046], [2126, 1046], [2175, 1046], [2368, 1046]],
  end: [[1200, 0], [1606, 1200], [1666, 1606], [2172, 1666], [2236, 2172], [2459, 2236]],
  history: [[1185, 0], [1576, 1185], [1621, 1576], [2112, 1621], [1845, 1163], [2038, 1845]],
};
export const SUMMARY = [1788, 1606];
const n = (value) => value.toLocaleString("en-US");

function cachingFilm({ change = "history" } = {}) {
  const [time, end] = [change === "clock", change === "end"];
  const sizes = end ? { ...SIZE, ...STAMPED } : SIZE;
  // What a step says in the conversation with the time at the top, in the one with it at the end, and in the others.
  const say = (others, atTop = others, atEnd = others) => time ? atTop : end ? atEnd : others;
  const request = [];
  let sent = 0;
  let last = [0, 0];
  let second = 7;
  const f = recorder(() => ({
    value: `${n(last[1])} cached`,
    label: "the last request’s usage",
    detail: `${sent} requests · ${n(last[0])} tokens in the last`,
  }));
  f.bars.request = request;
  const now = () => {
    const text = ` · 09:41:${String(second).padStart(2, "0")}`;
    second += 4;
    return text;
  };
  const add = (actor, label, key) => request.push(f.segment(actor, end && key in STAMPED ? label + now() : label,
    sizes[key]));
  const system = () => time ? f.segment("runtime", `system${now()}`, SIZE.clock)
    : f.segment("runtime", "system", SIZE.system);
  // A request's cached part: the parts from its start that its usage covers, bracketed under the bar.
  const mark = (cached) => {
    let covered = 0;
    for (const part of request) {
      covered += part.size;
      if (covered <= cached) part.cached = true;
      else delete part.cached;
    }
  };
  const ask = (note, line) => {
    if (time && sent > 0) request.splice(1, 1, system());
    last = REPORTED[change][sent];
    sent += 1;
    const total = request.reduce((sum, part) => sum + part.size, 0);
    if (total !== last[0]) throw new Error(`request ${sent} holds ${total} tokens, not ${last[0]}`);
    mark(last[1]);
    f.event("loop", `request ${sent} · ${n(last[0])} tokens · ${n(last[1])} cached`, note, { line });
  };

  request.push(f.segment("runtime", "tools", SIZE.tools), system());
  f.phase("First request", say("Nothing is cached yet. The provider reads the whole request, and keeps it.",
    "The time stands at the top of the system prompt. The tool definitions come before it.",
    "The time stands at the end of the question. The system prompt says nothing of it."));
  add("you", "question", "travel");
  f.event("you", "What did I spend on travel in July?", say("The first question of the conversation.", undefined,
    "The app writes the time under the question, and the history keeps both."), { seen: true });
  ask(say("The cache is empty: all 1,185 tokens are read, and kept for the next request.",
    "The clock reads 09:41:07. There is nothing earlier to match, so all of it is read.",
    "The cache is empty: all 1,200 tokens are read, and kept for the next request."), 0);
  add("model", "call", "travelCall");
  f.event("model", "tool_calls · read_receipts(travel)", "The model reads the receipts before it states an amount.");
  add("tool", "receipts", "travelReceipts");
  f.event("tool", "→ 9 receipts", say("The result is appended. It is new to the cache once, in the next request.",
    undefined, "The hook puts a new time at the end of the result before it is recorded."), {
    ...call("read_receipts"),
    line: end ? 6 : 4,
  });

  f.phase(time ? "A new time" : "Append", say(
    "Each request starts with the whole of the one before, so only what was added since is read again.",
    "Each request has a new time, so the cache stops after the tool definitions. All after them is read again.",
    "A new time comes with each new message, and the earlier ones stay, so each request starts as the last one did."));
  ask(say("Request 1 is the start of request 2, so its 1,185 tokens come from the cache. 391 are new.",
    "09:41:11 differs from 09:41:07: the cache stops at the system prompt and covers only the tools.",
    "09:41:07 still stands where it was written, so all 1,200 tokens of request 1 come from the cache."), time ? 2 : 3);
  add("model", "travel total", "travelTotal");
  f.event("model", "Travel came to 1,416.40 EUR over 9 receipts.", "The answer is appended too.", { seen: true });
  add("you", "question", "meals");
  f.event("you", "And on meals?", "A second question in the same conversation.", { seen: true });
  ask(say("Request 2 is its start, so 1,576 of its 1,621 tokens come from the cache.",
    "The same tools, a new time: 1,046 cached, and the travel receipts read once more.",
    "Request 2 is its start, so 1,606 of its 1,666 tokens come from the cache."), time ? 5 : 3);
  add("model", "call", "mealsCall");
  f.event("model", "tool_calls · read_receipts(meals)", "Another read, appended after the last answer.");
  add("tool", "receipts", "mealsReceipts");
  f.event("tool", "→ 12 receipts", "The meals receipts join the end of the history.", {
    ...call("read_receipts"),
    line: end ? 6 : 4,
  });
  ask(say("Only the call and the 424 tokens of receipts are new.",
    "2,126 tokens, and only the 1,046 of the tool definitions from the cache.",
    "Only the call and the 439 tokens of receipts and their time are new."), time ? 2 : 8);
  add("model", "meals total", "mealsTotal");
  f.event("model", "Meals came to 397.50 EUR over 12 receipts.",
    "The second answer ends the second turn: a question and all that answers it.", { seen: true });

  if (change === "history") {
    f.phase("Compact", "The summary request repeats the request it replaces, so the cache covers all but the instruction.");
    // The prefix form resends request 4, the run's last, up to the turn the marker keeps, then the instruction.
    request.splice(6, request.length - 6, f.segment("you", "instruction", SIZE.instruction));
    last = SUMMARY;
    mark(SUMMARY[1]);
    f.event("runtime", `summary request · ${n(SUMMARY[0])} tokens · ${n(SUMMARY[1])} cached`,
      "Request 4 as it went out, up to the turn it keeps, then the instruction: only the instruction is new.",
      { line: 7 });
    f.event("model", "summary: travel 1,416.40 EUR over 9 receipts", "The summary keeps the travel total. The receipts are left out.");
    request.splice(2, request.length - 2, f.segment("session", "summary", SIZE.summary),
      f.segment("you", "question", SIZE.meals), f.segment("model", "call", SIZE.mealsCall),
      f.segment("tool", "receipts", SIZE.mealsReceipts), f.segment("model", "meals total", SIZE.mealsTotal));
    mark(SIZE.tools + SIZE.system);
    f.event("session", "store marker · summary, last turn kept", "From the summary on, the history differs from every request so far.", {
      line: 2,
    });
  }

  // The third question, in each setting: its phase, then what its two requests read.
  const third = {
    nothing: ["Keep appending", "Six requests, and each read only what the one before did not hold.",
      ["Only the meals total and the question are new: 2,112 of 2,161 cached.", 3],
      ["2,161 of 2,354 tokens come from the cache.", 8]],
    clock: ["Every request new", "Six requests, and only the tool definitions came from the cache in any of them.",
      ["A new time again, and 1,129 tokens read again.", 5],
      ["2,368 tokens, 1,046 from the cache: the time changed again.", 2]],
    end: ["Keep appending", "Six requests, and each read only what the one before did not hold, its new time included.",
      ["The meals total, the question and its time are new: 2,172 of 2,236 cached.", 3],
      ["2,236 of 2,459 tokens come from the cache.", 8]],
    history: ["Start again", "The cache holds the tools and the system prompt. The summary and the kept turn are read again, once.",
      ["The cache stops at the summary: 1,163 tokens of tools and system prompt, then 682 new.", 2],
      ["The new start is cached now: 1,845 of 2,038 tokens.", 3]],
  }[change];
  f.phase(third[0], third[1]);
  add("you", "question", "report");
  f.event("you", "Add both to the July report.", "The third question.", { seen: true });
  ask(...third[2]);
  add("model", "calls", "reportCalls");
  f.event("model", "tool_calls · add_to_report ×2", "One call for each category, in one reply.");
  add("tool", "line", "added");
  f.event("tool", "→ travel line added", "The first of the two results.", { ...call("add_to_report") });
  add("tool", "line", "added");
  f.event("tool", "→ meals line added", "The batch is recorded whole before the next request.", {
    ...call("add_to_report"),
    line: 4,
  });
  ask(...third[3]);
  request.push(f.segment("model", "answer", 26));
  f.event("model", "Added travel and meals to the July report.", "The conversation ends here.", { seen: true });
  return { id: "caching", code: CODE, phases: f.phases };
}

export const film = {
  title: "Three July Questions and the Cache",
  source: "examples/55_prompt_cache.py",
  // No window is the subject, so the bar reads out no share of one: 3,000 tokens is only its scale, and each
  // request's tokens and cached tokens stand in its row.
  bars: [{ key: "request", label: "request · bracket: read from cache", capacity: 3000, unit: "token" }],
  controls: [
    {
      key: "change",
      // The four conversations of the page, in its words.
      label: "conversation",
      options: [
        { value: "nothing", label: "stable prompt" },
        { value: "clock", label: "a clock in it" },
        { value: "end", label: "a clock at the end" },
        { value: "history", label: "compacts" },
      ],
    },
  ],
  defaults: { change: "history" },
  build: cachingFilm,
};
