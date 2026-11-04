// A deterministic crash-window model. The real subprocess experiment lives in examples/16_durable.py.
export const durableDefaults = { crashAt: 3, replay: "unsafe", backendKey: true, journal: true };
export const durableStages = [
  "Intent committed",
  "Attempt committed",
  "External effect",
  "Result committed",
  "Batch published",
];

export function durableRecovery(settings = {}) {
  const p = { ...durableDefaults, ...settings };
  const at = Number(p.crashAt);
  if (!Number.isInteger(at) || at < 1 || at > 5) throw new Error("Choose one of the five crash boundaries.");
  const before = {
    intent: p.journal,
    attempts: at >= 2 ? 1 : 0,
    effects: at >= 3 ? 1 : 0,
    result: p.journal && at >= 4,
    published: at >= 5,
  };
  const cached = before.result || before.published;
  const retry = !cached && (!p.journal || before.attempts === 0 || p.replay === "safe");
  const interrupted = !cached && !retry;
  const effects = retry ? (p.backendKey ? 1 : before.effects + 1) : before.effects;
  return {
    before,
    after: {
      attempts: before.attempts + Number(retry),
      effects,
      result: interrupted ? "Interrupted" : "completed",
      published: true,
    },
    retry,
    cached,
    interrupted,
    duplicate: effects > 1,
    decision: cached ? "Reuse saved result" : retry ? "Run an attempt" : "Report unknown effect",
    stableRequestId: "job-41",
    operationId: "order-41",
    stages: p.journal
      ? durableStages
      : ["Before dispatch", "Before handler", "External effect", "Tool returned (not published)", "Batch published"],
    crashAt: at,
  };
}
