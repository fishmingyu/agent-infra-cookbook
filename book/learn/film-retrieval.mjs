import { plural, recorder } from "./film-kit.mjs";

const RETRIEVAL_CODE = [
  "put(key, text, source, now() + expires_in)",
  "INSERT ... COALESCE(MAX(revision), 0) + 1",
  "SELECT ... FROM knowledge k",
  "WHERE scope = ?  -- scope(run_context())",
  "  AND id = (SELECT MAX(id) ... key = k.key)",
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

// Ada's language preference: Python, then Rust until time 20. The search runs at 10, at 30, or after a forget.
function retrievalFilm({ state = "live" } = {}) {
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
  const film = { id: "retrieval", code: RETRIEVAL_CODE, phases: f.phases };

  const insert = (row) => {
    const segment = f.segment(row.deleted ? "runtime" : "session", `${row.scope} ${row.key} r${row.revision}`, 1, row);
    archive.push(segment);
    return segment;
  };
  const drop = (test) => {
    const before = pool.length;
    for (let i = pool.length - 1; i >= 0; i -= 1) if (test(pool[i])) pool.splice(i, 1);
    return before - pool.length;
  };

  f.phase("The archive", "Every save appends a row under its scope and key. Nothing is updated in place, so the history stays whole.");
  insert({ scope: "ada", key: "language", revision: 1, text: "Use Python examples.", source: "profile-v1" });
  f.event("session", 'ada · language r1 · "Use Python examples."', "Saved earlier from profile-v1. A row carries scope, key, revision, source and an optional expiry.", {
    tag: "sqlite",
    size: "+1 row",
    line: 1,
  });
  insert({ scope: "ada", key: "project", revision: 1, text: "Python stdlib runtime.", source: "README" });
  f.event("session", 'ada · project r1 · "Python stdlib runtime."', "Another key in Ada's scope, from the README. It mentions Python too.", {
    tag: "sqlite",
    size: "+1 row",
    line: 1,
  });
  insert({ scope: "bo", key: "language", revision: 1, text: "Use Python examples.", source: "bo-profile" });
  f.event("session", 'bo · language r1 · "Use Python examples."', "Bo's preference, in Bo's scope. Same key and same words as Ada's first row.", {
    tag: "sqlite",
    size: "+1 row",
    line: 1,
  });

  f.phase("Ada changes her mind", "r2 supersedes r1 the moment it is written. r1 stays in the archive, but it is no longer the key's current value.");
  f.event("you", "ada: Use Rust examples until time 20.", "The store's clock reads 5. Ada wants Rust examples for a while.", { seen: true });
  f.event("model", 'save_knowledge(key="language", expires_in=15)', "The model has no clock, so it gives seconds from now. The same key means this replaces her preference.");
  f.event("you", "approve save_knowledge? → yes", "Knowledge writes need approval by default. A saved fact shapes every later answer in this scope.", {
    tag: "approve",
    seen: true,
  });
  f.event("tool", "expires_at = now() + 15 = 20", "The tool turns the relative expiry into a time on the store's own clock.", { tag: "save", line: 0 });
  const rust = insert({ scope: "ada", key: "language", revision: 2, text: "Use Rust examples.", source: "profile-v2", expires: 20 });
  f.event("session", "INSERT ada · language r2 · expires 20", 'r2 is "Use Rust examples.", revision MAX(revision) + 1 for this scope and key. r1 is untouched, and superseded.', {
    tag: "sqlite",
    size: "+1 row",
    line: 1,
  });

  let latest = rust;
  if (state === "forgotten") {
    f.phase("Ada forgets it", "A deletion is one more revision. The tombstone is now the key's latest row, so r1 and r2 both sit behind it.");
    now = 8;
    f.event("you", "ada: Forget my language preference.", "The clock reads 8. Ada withdraws the preference before it expires.", { seen: true });
    f.event("model", 'forget_knowledge(key="language")', "Forgetting is a write too, so it goes through the same approval.");
    f.event("you", "approve forget_knowledge? → yes", "Knowledge writes need approval by default, deletions included.", { tag: "approve", seen: true });
    latest = insert({ scope: "ada", key: "language", revision: 3, text: "[deleted]", source: "ada request", deleted: true });
    f.event("session", 'INSERT ada · language r3 · "[deleted]"', "A tombstone row with deleted = 1. Nothing is removed, and no older row can come back.", {
      tag: "sqlite",
      size: "+1 row",
      line: 1,
    });
  }

  f.phase(
    `Search at now=${searchAt}`,
    {
      live: "Scope first, then the latest row per key, then expiry and deletion. Only then does ranking see a row.",
      expired: "The latest revision expired, so the key has no current value. The superseded r1 is never reconsidered.",
      forgotten: "The tombstone is the key's latest revision, so the key has no current value. Older rows stay behind it.",
    }[state],
  );
  now = searchAt;
  f.event(
    "you",
    "ada: Which language should examples use?",
    {
      live: "The clock reads 10. The Rust preference holds until 20.",
      expired: "The clock now reads 30. The Rust preference expired at 20.",
      forgotten: "The clock reads 10. Ada forgot the preference at 8.",
    }[state],
    { seen: true },
  );
  searched = true;
  pool.push(...archive.map((s) => ({ ...s })));
  f.event("model", `search_knowledge(query="${QUERY}")`, "Both words appear in every language row, Python and Rust alike, so only the filters decide.");
  drop((s) => s.scope !== "ada");
  f.event("runtime", 'WHERE scope = "ada" → Bo\'s row out', "The scope comes from run_context(), set by the application. The query cannot name another person.", {
    tag: "scope",
    size: "−1 row",
    line: 3,
  });
  const stale = drop((s) => s.key === "language" && s.id !== latest.id);
  f.event("session", `MAX(id) per key → language r${latest.revision}, project r1`, "One latest row per key, chosen before any check of time or deletion.", {
    tag: "sqlite",
    size: `−${plural(stale, "row")}`,
    line: 4,
  });
  f.event(
    "session",
    'language r1 · "Use Python examples."',
    {
      live: "r1 matches both query words, but a newer revision of its key exists, so it never takes part.",
      expired: "r2 has expired, and r1 still stays out. Expiry does not undo the update that superseded it.",
      forgotten: "Neither r1 nor r2 returns. The tombstone is the latest revision of the key.",
    }[state],
    { tag: "sqlite", line: 4, skipped: true },
  );
  if (state === "live") {
    f.event("session", "expires 20 > now 10 → r2 stays", "The current revision has not expired, so it reaches the ranking.", { tag: "sqlite", line: 6 });
  } else if (state === "expired") {
    drop((s) => s.id === rust.id);
    f.event("session", "expires 20 ≤ now 30 → r2 out", "The current revision has expired. Nothing replaces it: the key has no value now.", {
      tag: "sqlite",
      size: "−1 row",
      line: 6,
    });
  } else {
    drop((s) => s.id === latest.id);
    f.event("session", "r3 deleted = 1 → out", "The latest revision is a tombstone, so the key is left out.", { tag: "sqlite", size: "−1 row", line: 5 });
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
    { tag: "bm25", line: 7 },
  );
  f.event(
    "tool",
    kept.length ? '→ [{"key": "language", "revision": 2, …}]' : "→ []",
    kept.length
      ? 'The result keeps its source, profile-v2, and trust "retrieved-data". It is tool output, not an instruction.'
      : state === "expired"
        ? "An empty list. No older revision stands in for the one that expired."
        : "An empty list. The tombstone hides every revision of the key.",
    { tag: "search", size: "+1 msg" },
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
  subtitle: "Ada's language: Python, then Rust until time 20",
  source: "agent/ext/retrieval.py",
  bars: [
    { key: "archive", label: "facts.sqlite · every revision", capacity: 6, unit: "row" },
    { key: "pool", label: "Rows this search can still return", capacity: 6, unit: "row" },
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
  build: retrievalFilm,
};
