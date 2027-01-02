import { call, plural, recorder } from "./film-kit.mjs";
import { ASYNC_ANSWER, ASYNC_CONTEXT, ASYNC_READS } from "./flow.mjs";

// The loop in agent/loop.py with AsyncTools from agent/ext/scale/async_tools.py as its tools and inbox.
// The player draws the code once, so it covers both settings: one after another there is no inbox, and
// execute(call) runs the read instead of starting a thread.
const CODE = [
  "for turn in range(1, max_turns + 1):",
  "    messages += inbox()  # background.finished",
  "    response = ask_model(messages)",
  "    for call in response.tool_calls:",
  "        results.append(execute(call))",
  "    messages += [response, *results]",
  "# a read’s thread: self._ready.append(task.id)",
  "# wait_tasks: block until _ready, return counts",
];

// Two runs of examples/15_async_tools.py on its own clock, which counts the reads and no time for a model request:
// Ada's request, the three reads as the lesson's figure has them, and its answer.
const ASK = ASYNC_CONTEXT[0][2];
const NAMES = ASYNC_READS.map(([tool]) => tool).join(", ");
// When each read runs, [start, end) in seconds: all from second 0 in the background, else each after the one before.
const schedule = (background) => {
  let now = 0;
  return ASYNC_READS.map(([tool, seconds, found]) => {
    const start = background ? 0 : now;
    now = start + seconds;
    return { tool, found, start, end: now };
  });
};

function asyncFilm({ tools = "async" } = {}) {
  const reads = schedule(tools === "async");
  let [now, requests, arrived] = [0, 0, 0];
  const f = recorder(() => ({
    value: `${now} s`,
    label: "Ada has waited",
    detail: `${plural(requests, "model request")} · ${arrived} of ${reads.length} results in`,
  }));
  // Each read has a bar of the seconds it waited and ran. Its parts keep their ids, so the player grows them in place.
  const parts = reads.map(({ tool, start, end }) => ({ start, end, list: f.bars[tool] = [],
    waits: f.segment("reserve", "waiting", 0), runs: f.segment("tool", "running", 0) }));
  const at = (t) => {
    now = t;
    for (const { start, end, list, waits, runs } of parts) {
      list.length = 0;
      if (start && now) list.push({ ...waits, size: Math.min(start, now) });
      if (now > start) list.push({ ...runs, size: Math.min(end, now) - start, ...now < end && { pending: true } });
    }
  };
  const asks = (note) => {
    at(0);
    f.event("you", ASK, `Three sources, each slow to read: ${ASYNC_READS.map(([, seconds]) => seconds).join(", ")
      .replace(/, (?=\d+$)/, " and ")} seconds.`, { seen: true });
    requests = 1;
    f.event("model", `tool_calls · ${NAMES}`, note, { line: 2 });
  };

  if (tools !== "async") {
    f.phase("Three calls, one at a time",
      "The Loop runs a reply’s calls in order, and the next request waits for the last of them.");
    asks("The reply to request 1 asks for all three reads.");
    const notes = ["execute(call) holds the Loop for 30 seconds, and the other two reads wait.",
      "It started when the bank’s export was in, and took 20 seconds.",
      "The quickest read waited 50 seconds before it could start."];
    for (const [n, { tool, found, end }] of reads.entries()) {
      at(end);
      f.event("tool", `${tool} → ${found}`, notes[n], { ...call(tool), line: 4 });
    }
    arrived = reads.length;
    f.event("session", "commit · assistant + 3 results", "All three results join the conversation together.",
      { line: 5, size: "+4 msgs" });
    f.phase("The answer after 60 seconds",
      "The three times add up: 30 + 20 + 10. Two requests are enough, but Ada waits for every read in turn.");
    requests = 2;
    f.event("loop", "request #2 → model · 5 messages",
      "Each result came back as its own call’s, so there is no inbox here.", { line: 2 });
    f.event("model", ASYNC_ANSWER, "The reply to request 2, after 60 seconds.", { line: 2, seen: true });
    return { id: "async", code: CODE, phases: f.phases };
  }

  // A read that ends, and the wait that ends with it; then the request its result joins.
  const order = [...reads].sort((a, b) => a.end - b.end);
  const ends = (n, note, waited) => {
    at(order[n].end);
    f.event("tool", `${order[n].tool} done · ${order[n].found}`, note, { ...call(order[n].tool), line: 6 });
    f.event("tool", `wait_tasks → {"ready": 1, "pending": ${reads.length - 1 - n}}`, waited,
      { ...call("wait_tasks"), line: 7 });
  };
  const joins = (n, note) => {
    requests += 1;
    arrived = n + 1;
    f.event("runtime", `request #${requests} · inbox → ${order[n].tool}`, note, { line: 1, size: "+1 msg" });
  };

  f.phase("Three calls, three task ids", "Each call starts its read in a thread and returns a task id at once, "
    + "so the next request can go out while the reads run.");
  asks("The reply to request 1 asks for all three reads.");
  f.event("tool", '3 task ids · {"status": "running"}',
    "Each call returns {id, tool, status} at once, and all three reads run together.",
    { kind: "call", status: "running", line: 4, size: "+4 msgs" });

  f.phase("Nothing to add up yet",
    "wait_tasks returns as soon as any read is done. It returns counts; the result itself goes to the inbox.");
  requests = 2;
  f.event("runtime", "request #2 · inbox → nothing",
    "Before each request the Loop takes the results that are in. None is yet.", { line: 1 });
  f.event("model", "tool_calls · wait_tasks()", "It has three task ids and no amount, so it waits.", { line: 2 });
  ends(0, "Done after 10 seconds, though it was called last. Its result stays in the inbox until the next request.",
    "One read is done and two still run.");

  f.phase("Results join as they come",
    "Each request starts with the results that are in, each a notice under its task id. The model says what it has.");
  joins(0, "The result joins the conversation as a notice, and the model reads it as a user message.");
  f.event("model", ASYNC_CONTEXT.at(-1)[2].split("\n")[0],
    "It tells Ada what is in, and the same reply calls wait_tasks again.", { line: 2, seen: true });
  ends(1, "Done after 20 seconds, since it ran beside the other two.", "Only the bank’s export still runs.");
  joins(1, "The second result joins the same way, under its own task id.");
  f.event("model", "275 EUR so far, 1 read to go.", "215 and 60. The same reply waits for the last read.",
    { line: 2, seen: true });
  ends(2, "Done after 30 seconds: the longest read, and the last wait.", "No read is left.");

  f.phase("The answer after 30 seconds",
    "Ada waited as long as the longest read. One after another, the same three reads take 60 seconds.");
  joins(2, "The last result joins the conversation.");
  f.event("model", ASYNC_ANSWER, "The reply to request 5, after 30 seconds.", { line: 2, seen: true });
  return { id: "async", code: CODE, phases: f.phases };
}

export const film = {
  title: "Three Slow Reads, Second by Second",
  source: "agent/ext/scale/async_tools.py",
  bars: ASYNC_READS.map(([tool, seconds]) => ({ key: tool, label: `${tool} · takes ${seconds} s`, capacity: 60,
    unit: "second" })),
  controls: [
    {
      key: "tools",
      label: "reads",
      options: [
        { value: "async", label: "in the background" },
        { value: "plain", label: "one after another" },
      ],
    },
  ],
  defaults: { tools: "async" },
  build: asyncFilm,
};
