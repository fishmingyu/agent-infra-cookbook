import { recorder } from "./film-kit.mjs";

const COMPACTION_CODE = [
  "size = estimate(view) + tools + max_output_tokens",
  "if compact_at and size >= compact_at * window:",
  "    summary = summarize(older_turns(view))",
  "    session.add_items([marker(summary, keep=3)])",
  "    view = model_view(session)  # summary + recent",
  "response = send(view, max_output_tokens)",
];

function compactionFilm({ compact = true } = {}) {
  const window = 1200;
  const threshold = 960;
  const request = [];
  const stored = [];
  const total = () => request.reduce((sum, s) => sum + s.size, 0);
  const f = recorder(() => ({
    value: `${total().toLocaleString("en-US")} / ${window.toLocaleString("en-US")}`,
    label: "units in the next request",
    over: total() > window,
    detail: `stored session ${stored.reduce((sum, s) => sum + s.size, 0)} · ${compact ? `compact at ${threshold}` : "compact_at=None"}`,
  }));
  f.bars.request = request;
  f.bars.stored = stored;
  // What the runtime and the session do is the application's work, not a message: those rows are grey.
  const record = f.event;
  f.event = (actor, label, note, extra = {}) =>
    record(actor, label, note, actor === "runtime" || actor === "session" ? { ...extra, tag: "app", aside: true } : extra);
  // History goes in before the reserved output, which always closes the request.
  const say = (actor, label, size) => {
    const reserve = request.findIndex((s) => s.actor === "reserve");
    const segment = f.segment(actor, label, size, { turn: f.phases.length });
    request.splice(reserve < 0 ? request.length : reserve, 0, segment);
    stored.push({ ...segment });
  };
  const check = (note) => {
    const size = total();
    f.event("runtime", `check ${size} ${size >= threshold ? "≥" : "<"} ${threshold}`, note, { line: 1 });
  };

  f.phase("Before you type", "A model reads at most one context window per request. The system prompt, tool schemas and room for the answer already fill part of it.");
  request.push(f.segment("runtime", "system", 60));
  f.event("runtime", "system prompt", "Sent with every request, before any conversation.", { size: "+60" });
  request.push(f.segment("runtime", "tools", 120));
  f.event("runtime", "tool schemas · read_file, search", "Each offered tool costs its schema on every request, used or not.", {
    size: "+120",
    line: 0,
  });
  request.push(f.segment("reserve", "max output", 200));
  f.event("runtime", "reserve max output tokens = 200", "The reply needs room too. The size counts the most the model may write, not only what is sent.", {
    size: "+200",
    line: 0,
  });

  f.phase("Turn 1", "Tool results are usually the largest part of history. One file read costs more than the whole conversation.");
  say("you", "user", 40);
  f.event("you", "Summarize the Q3 expenses.", "Your message joins the stored session and the next request.", { size: "+40", seen: true });
  check("Below the threshold, so the request goes out as it is.");
  say("model", "call", 30);
  f.event("model", 'read_file("q3.csv")', "The model asks for the file.", { size: "+30" });
  say("tool", "q3.csv", 340);
  f.event("tool", "q3.csv · 51 rows", "The rows come back as a tool result, and every later request carries them.", { size: "+340" });
  check("Still below. The model gets the rows.");
  say("model", "reply", 110);
  f.event("model", "Q3 spend was $18,240; travel led.", "The answer you see, also kept in history.", { size: "+110", seen: true });

  f.phase("Turn 2", "Each turn adds to every later request. The next file read pushes the request past the threshold.");
  say("you", "user", 30);
  f.event("you", "Compare it with Q2.", "A short question, but the request already carries all of turn 1.", { size: "+30", seen: true });
  check("Closer to the threshold, but still below it.");
  say("model", "call", 30);
  f.event("model", 'read_file("q2.csv")', "Another file read.", { size: "+30" });
  say("tool", "q2.csv", 120);
  f.event("tool", "q2.csv · 18 rows", "A small file, but with turn 1 still in the request it crosses the threshold.", { size: "+120" });

  if (!compact) {
    f.phase("Nothing shrinks", "Without compact_at nothing shrinks the view. It grows with every turn until the provider refuses it.");
    f.event("loop", `send ${total()} units · window ${window}`, "No threshold is set, so the runtime sends the request as it stands. This one still fits.", { line: 5 });
    say("model", "reply", 100);
    f.event("model", "Q3 is up 6% on Q2; travel drove it.", "The answer you see. The request keeps both turns.", { size: "+100", seen: true });
    say("you", "user", 30);
    f.event("you", "Which category grew most?", "One more short question.", { size: "+30", seen: true });
    f.event("loop", `send ${total()} units · window ${window}`, "Nothing was removed, so the request is now larger than the window.", { line: 5 });
    f.event("error", "context length exceeded → ContextLimitExceeded", "The input plus the max output tokens is larger than the window. The provider refuses the whole request.", {
      seen: true,
    });
    return { id: "compaction", code: COMPACTION_CODE, phases: f.phases, threshold: null };
  }

  f.phase("Compact the view", "Compaction shrinks what is sent. The session keeps every original message and gains a marker.");
  check("At or above 80% of the window: compact before sending.");
  f.event("model", "summarize turn 1 → 90 units", "A separate model call writes a handoff summary of the older turn.", { line: 2 });
  stored.push(f.segment("session", "marker", 10));
  f.event("session", 'add_items([{"role": "compaction", "keep": 3}])', "Nothing is deleted. The marker records the summary and how many recent messages stay in view.", {
    line: 3,
    size: "+10",
  });
  const older = request.filter((s) => s.turn === 2);
  const start = request.indexOf(older[0]);
  request.splice(start, older.length, f.segment("session", "summary", 90));
  f.event("runtime", `view = summary + turn 2 → ${total()}`, "The model now sees the summary and the kept turn. Turn 1 stays in the session but is not sent again.", {
    line: 4,
    size: `−${older.reduce((sum, s) => sum + s.size, 0) - 90}`,
  });
  check("Well below the threshold again, with room for more turns.");
  f.event("loop", `send ${total()} units`, "The smaller request goes out.", { line: 5 });
  say("model", "reply", 100);
  f.event("model", "Q3 is up 6% on Q2; travel drove it.", "The answer you see. You never notice the summary.", { size: "+100", seen: true });
  return { id: "compaction", code: COMPACTION_CODE, phases: f.phases, threshold };
}

export const film = {
  title: "A conversation outgrows its window",
  subtitle: "Two turns with file reads, in a 1,200-unit window",
  source: "agent/context/compaction.py",
  bars: [
    { key: "request", label: "Next request", capacity: 1200, scale: 1320, threshold: 960, thresholdLabel: "compact at", unit: "unit" },
    { key: "stored", label: "Stored session", capacity: 1200, scale: 1320, unit: "unit" },
  ],
  controls: [
    {
      key: "compact",
      label: "compact_at",
      options: [
        { value: true, label: "0.8" },
        { value: false, label: "None" },
      ],
    },
  ],
  defaults: { compact: true },
  intro: "Press play to watch the request fill its window, or step with the arrow keys. Click any event to inspect it.",
  build: compactionFilm,
};
