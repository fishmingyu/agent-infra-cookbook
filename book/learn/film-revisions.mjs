import { plural, recorder } from "./film-kit.mjs";

// Knowledge in agent/ext/retrieval.py, used for facts that change: every save and every deletion adds a row,
// and a search reads only the newest row of each key, while it has not expired.
const CODE = [
  'facts = Knowledge("facts.sqlite")',
  'facts.put("language", "Use Rust examples.",',
  "          source, expires_at=20)",
  "# same key: the new save supersedes the old",
  'facts.forget("language", source)  # a deletion',
  'hits = facts.search("language examples")',
  "# per key, only the newest save counts;",
  "# expired or forgotten: nothing comes back",
];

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

  f.phase("The archive", "Every save adds a row under its key. Nothing is changed in place, so the history stays whole.");
  insert({ key: "language", revision: 1, text: "Use Python examples.", source: "profile-v1" });
  f.event("session", 'language r1 · "Use Python examples."', "Saved earlier from profile-v1. A row carries key, revision, source and an optional expiry.", { size: "+1 row" });

  f.phase("You change your mind", "r2 supersedes r1 the moment it is written. r1 stays in the archive, but it is no longer the key's current value.");
  f.event("you", '"Use Rust examples until time 20."', "The store's clock reads 5. You want Rust examples for a while.", { seen: true });
  f.event("model", 'save_knowledge(key="language", text="Use Rust examples.")', "The same key as r1, so this save replaces the preference. It expires at time 20.");
  const rust = insert({ key: "language", revision: 2, text: "Use Rust examples.", source: "profile-v2", expires: 20 });
  f.event("session", 'language r2 · "Use Rust examples." · expires at 20', "A new row with the next revision of this key. r1 is untouched, and superseded.", {
    size: "+1 row",
    line: 1,
  });

  let latest = rust;
  if (state === "forgotten") {
    f.phase("You forget it", "A deletion is one more revision. It is now the key's newest row, so r1 and r2 both sit behind it.");
    now = 8;
    f.event("you", '"Forget my language preference."', "The clock reads 8. You withdraw the preference before it expires.", { seen: true });
    f.event("model", 'forget_knowledge(key="language")', "Forgetting is a write too: it adds a row.", { line: 4 });
    latest = insert({ key: "language", revision: 3, text: "[deleted]", source: "user request", deleted: true });
    f.event("session", "language r3 · deleted", "A deletion is saved as one more row. Nothing is removed, and no older row can come back.", {
      size: "+1 row",
      line: 4,
    });
  }

  f.phase(
    `Search at now=${searchAt}`,
    {
      live: "The newest row of each key first, then expiry and deletion. Only a row left after both is returned.",
      expired: "The latest revision expired, so the key has no current value. The superseded r1 is never reconsidered.",
      forgotten: "The deletion is the key's newest revision, so the key has no current value. Older rows stay behind it.",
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
  f.event("model", `search_knowledge(query="${QUERY}")`, "Both words appear in every language row, Python and Rust alike, so only the newest-save rule decides.", { line: 5 });
  const stale = drop((s) => s.key === "language" && s.id !== latest.id);
  f.event("session", `newest save per key → language r${latest.revision}`, "One row per key, chosen before any check of time or deletion.", {
    size: `−${plural(stale, "row")}`,
    line: 6,
  });
  f.event(
    "session",
    'language r1 · "Use Python examples."',
    {
      live: "r1 matches both query words, but a newer revision of its key exists, so it never takes part.",
      expired: "r2 has expired, and r1 still stays out. Expiry does not undo the update that superseded it.",
      forgotten: "Neither r1 nor r2 returns. The deletion is the newest revision of the key.",
    }[state],
    { line: 6, skipped: true },
  );
  if (state === "live") {
    f.event("session", "expires 20 > now 10 → r2 stays", "The current revision has not expired, so the search returns it.", { line: 7 });
  } else if (state === "expired") {
    drop((s) => s.id === rust.id);
    f.event("session", "expires 20 ≤ now 30 → r2 out", "The current revision has expired. Nothing replaces it: the key has no value now.", { size: "−1 row", line: 7 });
  } else {
    drop((s) => s.id === latest.id);
    f.event("session", "r3 is a deletion → out", "The newest revision is a deletion, so the key is left out.", { size: "−1 row", line: 7 });
  }

  f.phase(
    "Answer",
    state === "live"
      ? "The search returns the current row. The answer cites the revision and source it came from."
      : "Nothing is left, so the search is empty and the model asks. Python does not come back.",
  );
  const kept = [...pool];
  pool.splice(0, pool.length, ...kept.map((s) => ({ ...s, actor: "tool", label: `${s.key} r${s.revision}` })));
  f.event(
    "tool",
    kept.length ? '→ [{"key": "language", "revision": 2, …}]' : "→ []",
    kept.length
      ? 'The result keeps its source, profile-v2, and trust "retrieved-data". It is tool output, not an instruction.'
      : state === "expired"
        ? "An empty list. No older revision stands in for the one that expired."
        : "An empty list. The deletion hides every revision of the key.",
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
    { key: "archive", label: "facts.sqlite · every revision", capacity: 3, unit: "row" },
    { key: "pool", label: "Rows this search can still return", capacity: 3, unit: "row" },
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
