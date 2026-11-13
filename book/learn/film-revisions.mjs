import { plural, recorder } from "./film-kit.mjs";

// Knowledge in agent/ext/retrieval.py, used for facts that change: every save and every deletion appends a row,
// and a search reads only the latest row of each key, while it has not expired.
const CODE = [
  "put(key, text, source, now() + expires_in)",
  "INSERT ... COALESCE(MAX(revision), 0) + 1",
  "SELECT ... FROM knowledge k",
  "WHERE id = (SELECT MAX(id) ... key = k.key)",
  "  AND deleted = 0",
  "  AND (expires IS NULL OR expires > now)",
  "ranked = bm25(query, rows)  # drops score 0",
];

// BM25 as Knowledge.search scores it: the key and text of each eligible row against the query's words.
function bm25(query, rows) {
  const words = (text) => text.toLowerCase().match(/\w+/g) || [];
  const documents = rows.map((row) => words(`${row.key} ${row.text}`));
  const terms = new Set(words(query));
  const average = documents.reduce((sum, doc) => sum + doc.length, 0) / Math.max(1, documents.length) || 1;
  return documents.map((doc) => {
    let score = 0;
    for (const term of terms) {
      const frequency = doc.filter((word) => word === term).length;
      const containing = documents.filter((other) => other.includes(term)).length;
      const idf = Math.log(1 + (documents.length - containing + 0.5) / (containing + 0.5));
      score += (idf * frequency * 2.2) / (frequency + 1.2 * (0.25 + (0.75 * doc.length) / average));
    }
    return score;
  });
}

const QUERY = "language examples";

// A language preference: Python, then Rust until time 20. The search runs at 10, at 30, or after a forget.
function revisionsFilm({ state = "live" } = {}) {
  const searchAt = state === "expired" ? 30 : 10;
  let now = 5;
  const archive = [];
  const pool = [];
  let searched = false;
  const f = recorder(() => ({
    value: `now = ${now}`,
    label: "the store's clock",
    detail: `${plural(archive.length, "row")} archived${searched ? ` · ${pool.length} in the search` : ""}`,
  }));
  f.bars.archive = archive;
  f.bars.pool = pool;
  // What the store does is the application's work, not a message: those rows are grey.
  const record = f.event;
  f.event = (actor, label, note, extra = {}) =>
    record(actor, label, note, actor === "runtime" || actor === "session" ? { ...extra, tag: "app", aside: true } : extra);
  const film = { id: "revisions", code: CODE, phases: f.phases };

  const insert = (row) => {
    const segment = f.segment(row.deleted ? "runtime" : "session", `${row.key} r${row.revision}`, 1, row);
    archive.push(segment);
    return segment;
  };
  const drop = (test) => {
    const before = pool.length;
    for (let i = pool.length - 1; i >= 0; i -= 1) if (test(pool[i])) pool.splice(i, 1);
    return before - pool.length;
  };

  f.phase("The archive", "Every save appends a row under its key. Nothing is updated in place, so the history stays whole.");
  insert({ key: "language", revision: 1, text: "Use Python examples.", source: "profile-v1" });
  f.event("session", 'language r1 · "Use Python examples."', "Saved earlier from profile-v1. A row carries key, revision, source and an optional expiry.", {
    size: "+1 row",
    line: 1,
  });
  insert({ key: "project", revision: 1, text: "Python stdlib runtime.", source: "README" });
  f.event("session", 'project r1 · "Python stdlib runtime."', "Another key, from the README. It mentions Python too.", { size: "+1 row", line: 1 });

  f.phase("You change your mind", "r2 supersedes r1 the moment it is written. r1 stays in the archive, but it is no longer the key's current value.");
  f.event("you", '"Use Rust examples until time 20."', "The store's clock reads 5. You want Rust examples for a while.", { seen: true });
  f.event("model", 'save_knowledge(key="language", expires_in=15)', "The model has no clock, so it gives seconds from now. The same key means this replaces the preference.");
  f.event("you", "approve save_knowledge? → yes", "Writes to the store ask first. A saved fact shapes later answers.", { seen: true });
  f.event("tool", "expires_at = now() + 15 = 20", "The tool turns the relative expiry into a time on the store's own clock.", { line: 0 });
  const rust = insert({ key: "language", revision: 2, text: "Use Rust examples.", source: "profile-v2", expires: 20 });
  f.event("session", "INSERT language r2 · expires 20", 'r2 is "Use Rust examples.", with revision MAX(revision) + 1 for this key. r1 is untouched, and superseded.', {
    size: "+1 row",
    line: 1,
  });

  let latest = rust;
  if (state === "forgotten") {
    f.phase("You forget it", "A deletion is one more revision. The tombstone is now the key's latest row, so r1 and r2 both sit behind it.");
    now = 8;
    f.event("you", '"Forget my language preference."', "The clock reads 8. You withdraw the preference before it expires.", { seen: true });
    f.event("model", 'forget_knowledge(key="language")', "Forgetting is a write too, so it asks in the same way.");
    f.event("you", "approve forget_knowledge? → yes", "Deletions ask first, as saves do.", { seen: true });
    latest = insert({ key: "language", revision: 3, text: "[deleted]", source: "user request", deleted: true });
    f.event("session", 'INSERT language r3 · "[deleted]"', "A tombstone row with deleted = 1. Nothing is removed, and no older row can come back.", {
      size: "+1 row",
      line: 1,
    });
  }

  f.phase(
    `Search at now=${searchAt}`,
    {
      live: "The latest row per key first, then expiry and deletion. Only then does ranking see a row.",
      expired: "The latest revision expired, so the key has no current value. The superseded r1 is never reconsidered.",
      forgotten: "The tombstone is the key's latest revision, so the key has no current value. Older rows stay behind it.",
    }[state],
  );
  now = searchAt;
  f.event(
    "you",
    '"Which language should examples use?"',
    {
      live: "The clock reads 10. The Rust preference holds until 20.",
      expired: "The clock now reads 30. The Rust preference expired at 20.",
      forgotten: "The clock reads 10. The preference was forgotten at 8.",
    }[state],
    { seen: true },
  );
  searched = true;
  pool.push(...archive.map((s) => ({ ...s })));
  f.event("model", `search_knowledge(query="${QUERY}")`, "Both words appear in every language row, Python and Rust alike, so only the filters decide.");
  const stale = drop((s) => s.key === "language" && s.id !== latest.id);
  f.event("session", `MAX(id) per key → language r${latest.revision}, project r1`, "One latest row per key, chosen before any check of time or deletion.", {
    size: `−${plural(stale, "row")}`,
    line: 3,
  });
  f.event(
    "session",
    'language r1 · "Use Python examples."',
    {
      live: "r1 matches both query words, but a newer revision of its key exists, so it never takes part.",
      expired: "r2 has expired, and r1 still stays out. Expiry does not undo the update that superseded it.",
      forgotten: "Neither r1 nor r2 returns. The tombstone is the latest revision of the key.",
    }[state],
    { line: 3, skipped: true },
  );
  if (state === "live") {
    f.event("session", "expires 20 > now 10 → r2 stays", "The current revision has not expired, so it reaches the ranking.", { line: 5 });
  } else if (state === "expired") {
    drop((s) => s.id === rust.id);
    f.event("session", "expires 20 ≤ now 30 → r2 out", "The current revision has expired. Nothing replaces it: the key has no value now.", { size: "−1 row", line: 5 });
  } else {
    drop((s) => s.id === latest.id);
    f.event("session", "r3 deleted = 1 → out", "The latest revision is a tombstone, so the key is left out.", { size: "−1 row", line: 4 });
  }

  f.phase(
    "Rank and answer",
    state === "live"
      ? "Ranking runs only over current rows. The answer cites the revision and source it came from."
      : "No eligible row matches, so the search is empty and the model asks. Python does not come back.",
  );
  const scores = bm25(QUERY, pool);
  const kept = pool.filter((_, i) => scores[i] > 0);
  const scored = Object.fromEntries(pool.map((s, i) => [s.id, scores[i]]));
  pool.splice(0, pool.length, ...kept.map((s) => ({ ...s, actor: "tool", label: `${s.key} r${s.revision} · ${scored[s.id].toFixed(2)}`, score: scored[s.id] })));
  f.event(
    "tool",
    kept.length ? `BM25 → language r2 ${scored[rust.id].toFixed(2)} · project r1 0` : "BM25 → project r1 scores 0 · dropped",
    kept.length
      ? "Scored by shared words. The project row shares none with the query, so it is left out."
      : "The only row left shares no word with the query, so the search returns nothing.",
    { line: 6 },
  );
  f.event(
    "tool",
    kept.length ? '→ [{"key": "language", "revision": 2, …}]' : "→ []",
    kept.length
      ? 'The result keeps its source, profile-v2, and trust "retrieved-data". It is tool output, not an instruction.'
      : state === "expired"
        ? "An empty list. No older revision stands in for the one that expired."
        : "An empty list. The tombstone hides every revision of the key.",
    { size: "+1 msg" },
  );
  f.event(
    "model",
    kept.length ? '"Rust, until time 20 (profile-v2)."' : '"No current preference. Python or Rust?"',
    kept.length
      ? "The answer names its revision and source. At time 20 it would no longer be found."
      : "The model asks instead of guessing. The archive still holds r1, but it is history, not the answer.",
    { seen: true },
  );
  return film;
}

export const film = {
  title: "A preference with revisions",
  subtitle: "A language preference: Python, then Rust until time 20",
  source: "agent/ext/retrieval.py",
  bars: [
    { key: "archive", label: "facts.sqlite · every revision", capacity: 4, unit: "row" },
    { key: "pool", label: "Rows this search can still return", capacity: 4, unit: "row" },
  ],
  controls: [
    {
      key: "state",
      label: "language",
      options: [
        { value: "live", label: "live" },
        { value: "expired", label: "expired" },
        { value: "forgotten", label: "forgotten" },
      ],
    },
  ],
  defaults: { state: "live" },
  intro: "Press play to watch a search narrow the archive to current rows, or step with the arrow keys. Click any event to inspect it.",
  build: revisionsFilm,
};
