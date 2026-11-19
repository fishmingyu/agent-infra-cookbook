import { recorder } from "./film-kit.mjs";

// Knowledge in agent/ext/retrieval.py, used as examples/49_documents.py uses it: the handbook is split into
// passages, each saved under the lines it came from, and the model searches them with search_knowledge.
// `search` is the film's setting: that, or the whole handbook pasted into the system prompt.
const CODE = {
  search: [
    'docs = Knowledge("docs.sqlite")',
    "for lines, text in passages(handbook):",
    '    docs.put(f"handbook.md:{lines}", text, source)',
    "agent = Agent(tools=[search_knowledge])",
    "hits = docs.search(query, limit=2)",
    "# the best 2 of 4; the rest are not sent",
  ],
  paste: ["system = RULES + handbook  # every passage", "agent = Agent(system_prompt=system)", 'agent.run("How many days of paid leave …?")'],
};

// What the application does around a request is not a message, so its rows are grey.
const APP = { tag: "app", aside: true };
const WINDOW = 20000;
// The four passages of the example's handbook, by topic (lines 3-4, 6, 10-11 and 15-16). Sizes are illustrative.
const PASSAGES = ["leave", "part-time", "expenses", "remote"];
const SIZE = { system: 1000, tool: 1000, user: 40, call: 40, passage: 5400, answer: 40 };

function retrievalFilm({ search = true } = {}) {
  const request = [];
  const store = [];
  const total = () => request.reduce((sum, s) => sum + s.size, 0);
  const f = recorder(() => ({
    value: `${total().toLocaleString("en-US")} / ${WINDOW.toLocaleString("en-US")}`,
    label: "units in the next request",
    over: total() > WINDOW,
    detail: search ? `${store.length} passages saved · ${request.filter((s) => s.passage).length} in the request` : "the whole handbook is in the system prompt",
  }));
  f.bars.request = request;
  f.bars.store = store;
  const film = { id: "retrieval", code: search ? CODE.search : CODE.paste, phases: f.phases };
  const passage = (label) => f.segment("session", label, SIZE.passage, { passage: true });
  const ask = () => {
    request.push(f.segment("you", "user", SIZE.user));
    f.event("you", '"How many days of paid leave do staff get?"', "The answer is in one passage of the handbook.", { size: `+${SIZE.user}`, seen: true });
  };

  if (!search) {
    f.phase("Paste the handbook", "With the handbook in the system prompt, every request carries every passage, whatever the question.");
    request.push(f.segment("runtime", "system", SIZE.system), ...PASSAGES.map(passage));
    f.event("runtime", "system = RULES + handbook · 4 passages", "All four passages go in, whether this question needs them or not.", {
      ...APP,
      size: `+${4 * SIZE.passage}`,
      line: 0,
    });
    ask();
    f.phase("It does not fit", "The request is larger than the window, so the provider refuses it. A longer handbook only makes it worse.");
    f.event("loop", `send ${total().toLocaleString("en-US")} units · window ${WINDOW.toLocaleString("en-US")}`, "Nothing chose what to send, so everything is sent.", { line: 2 });
    f.event("error", "context length exceeded → ContextLimitExceeded", "The provider refuses the whole request. No part of it is answered.", { seen: true, line: 2 });
    f.event("model", '"20 days a year." · never answered', "The passage that holds the answer was in the request, with three that did not matter.", { skipped: true });
    return film;
  }

  f.phase("Load the handbook", "The app splits the handbook into passages once, and saves each under the file and lines it came from.");
  f.event("runtime", "passages(handbook) → 4 passages", "Each passage covers one topic: leave, part-time work, expenses, remote work. Each is small enough to send whole.", { ...APP, line: 1 });
  store.push(...PASSAGES.map((label) => f.segment("session", label, 1)));
  f.event("runtime", "save 4 passages · each under file:lines", "Each passage is saved with a key that says where it came from.", {
    ...APP,
    size: "+4",
    line: 2,
  });

  f.phase("Ask", "The request carries the question and one tool. The model asks for passages instead of reading the handbook.");
  request.push(f.segment("runtime", "system", SIZE.system), f.segment("tool", "search_knowledge", SIZE.tool));
  ask();
  f.event("loop", "request #1 · system + tool + 1 message", "No part of the handbook is in the request yet.", { line: 3 });
  request.push(f.segment("model", "call", SIZE.call));
  f.event("model", 'search_knowledge(query="How many days of…", limit=2)', "The model passes the question on as the query.", { size: `+${SIZE.call}` });

  f.phase("Search", "The search ranks the saved passages by the query's words. The best two enter the request, each with its key.");
  f.event("tool", "search · leave and part-time share the most words", "The ranking counts words; it does not read meaning.", {
    line: 4,
  });
  request.push(passage(PASSAGES[0]), passage(PASSAGES[1]));
  f.event("tool", "→ 2 passages, each with its key", "The result is a tool message: the two passages and where each came from.", {
    size: `+${2 * SIZE.passage}`,
    line: 4,
  });
  f.event("runtime", "expenses · remote · not sent", "They stay saved. This request does not pay for them.", { ...APP, skipped: true, line: 5 });

  f.phase("Answer", "The model answers from the passages it was sent and names the one it used. The handbook was never in a request.");
  f.event("loop", `request #2 · ${total().toLocaleString("en-US")} units · window ${WINDOW.toLocaleString("en-US")}`, "The question and two passages fit.", { line: 3 });
  request.push(f.segment("model", "answer", SIZE.answer));
  f.event("model", '"20 days a year (handbook.md:3-4)."', "The answer names its passage, so a reader can check it.", { size: `+${SIZE.answer}`, seen: true });
  return film;
}

export const film = {
  title: "A handbook larger than the window",
  subtitle: "One question; its answer is in one of four passages",
  source: "agent/ext/retrieval.py",
  bars: [
    { key: "request", label: "Next request", capacity: WINDOW, scale: 24000, unit: "unit" },
    // Pasting saves nothing, so the store shows only when the film searches.
    {
      key: "store",
      label: "saved passages · by topic",
      capacity: 4,
      unit: "passage",
      when: (settings) => settings.search !== false,
      // The four passages are drawn on the bar; a count would repeat them.
      total: () => "",
    },
  ],
  controls: [
    {
      key: "search",
      label: "send",
      options: [
        { value: true, label: "matching passages" },
        { value: false, label: "whole handbook" },
      ],
    },
  ],
  defaults: { search: true },
  intro: "Press play to watch one question reach the handbook, or step with the arrow keys. Compare what is saved with what the request carries.",
  build: retrievalFilm,
};
