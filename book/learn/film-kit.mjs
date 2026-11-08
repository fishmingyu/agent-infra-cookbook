// The pieces every film is built from. A film is a deterministic teaching model of one lesson's run:
// it never calls a provider or runs a tool, and its sizes are illustrative.

// Who did each thing. The player colours a row and a bar part by its actor; an event's `tag` can rename the chip.
export const ACTORS = {
  you: "you",
  loop: "loop",
  model: "model",
  tool: "tool",
  session: "session",
  runtime: "runtime",
  error: "error",
};

// Collects phases and events. Each event keeps a copy of the bars and the counter as they stand after it.
export function recorder(status) {
  const phases = [];
  const bars = {};
  let nextId = 1;
  return {
    phases,
    bars,
    segment(actor, label, size, extra = {}) {
      return { id: nextId++, actor, label, size, ...extra };
    },
    phase(title, takeaway) {
      phases.push({ title, takeaway, events: [] });
    },
    event(actor, label, note, extra = {}) {
      const copy = Object.fromEntries(Object.entries(bars).map(([key, list]) => [key, list.map((s) => ({ ...s }))]));
      phases.at(-1).events.push({ actor, label, note, line: null, ...extra, bars: copy, counter: status() });
    },
  };
}

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
