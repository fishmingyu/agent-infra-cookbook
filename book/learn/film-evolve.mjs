import { call, plural, recorder } from "./film-kit.mjs";

const EVOLVE_CODE = [
  "parents = archive.choose(rng, 2)  # or [seed]",
  "text, tokens = propose(client, prompt(parents))",
  "child.code = apply_diff(parent.code, text)",
  'if archive.copy_of(child.code): refuse("archive")',
  "evaluator.evaluate(child, [smoke, search])",
  'if child.status == "kept": archive.add(child)',
  "write_lineage(lineage, child)",
];

export const ALLOWANCE = 6000;
// examples/62_evolve_program.py: each request's tokens, [what the model was sent, its diff], in order. Evolution sends
// two parents and their results; independent sampling sends the seed alone. The book's context bars draw the same.
export const REQUESTS = {
  evolution: [[332, 39], [551, 39], [554, 51], [551, 52], [561, 62], [564, 62], [560, 62], [564, 52], [564, 52],
    [564, 63]],
  independent: [[255, 39], [255, 39], [255, 49], [255, 50], [255, 39], [255, 49], [255, 39], [255, 39], [255, 49],
    [255, 39], [255, 50], [255, 48], [255, 49], [255, 49], [255, 39], [255, 49], [255, 49], [255, 48], [255, 49]],
};
// The evolution's candidates (the code's children), as the example prints them: parent, rule, and what the grader said.
export const CHILDREN = [
  { id: "c1", from: "c0", rule: "best fit", kept: "92.6%" },
  { id: "c2", from: "c0", rule: "worst fit", kept: "85.8%" },
  { id: "c3", from: "c1", rule: "a misspelt name", refused: "smoke: 3 instances, 0 packings" },
  { id: "c4", from: "c2", rule: "minus 1 for a gap under 1.6 MB", kept: "92.6%" },
  { id: "c5", from: "c4", rule: "minus 1 for a gap under 2 MB", kept: "93.3%" },
  { id: "c6", from: "c4", rule: "minus 2 for a gap under 1.6 MB", kept: "91.7%" },
  { id: "c7", from: "c5", rule: "minus 1 for a gap under 2.4 MB", kept: "93.0%" },
  { id: "c8", from: "c1", rule: "c6’s rule again", refused: "archive: the same code as c6" },
  { id: "c9", from: "c2", rule: "c5’s rule again", refused: "archive: the same code as c5" },
  { id: "c10", from: "c4", rule: "minus 0.5 for a gap under 1.6 MB", kept: "92.6%" },
];
const SUM = (pairs) => pairs.reduce((total, [sent, diff]) => total + sent + diff, 0);

function evolveFilm({ search = "evolution" } = {}) {
  const tokens = [];
  let spent = 0;
  let best = "c0 · 92.4%";
  const f = recorder(() => ({
    value: `${spent.toLocaleString("en-US")} tokens`,
    label: `of the ${ALLOWANCE.toLocaleString("en-US")} allowance`,
    detail: `best ${best}`,
  }));
  f.bars.tokens = tokens;
  const request = ([sent, diff], label) => {
    tokens.push(f.segment("loop", `${label} sent`, sent), f.segment("model", "diff", diff));
    spent += sent + diff;
  };

  f.phase("The seed", "The seed is graded like every candidate: first fit uses 420 uploads for a bound of 388.");
  f.event("you", "Pack July’s scans into as few 10 MB uploads as possible.", "The program’s rule decides which open upload each scan goes to.", { seen: true });
  f.event("tool", "c0 in the sandbox: valid, then 92.4%", "Three small instances, then eight. The grader counts the uploads from what c0 printed.", {
    ...call("run_command"), line: 4,
  });

  if (search === "evolution") {
    f.phase("Two parents a request", "The archive draws two parents; the model reads their rules and results and changes the first.");
    REQUESTS.evolution.forEach((pair, index) => {
      const child = CHILDREN[index];
      request(pair, child.id);
      f.event("model", `${child.id} from ${child.from}: ${child.rule}`, index === 0
        ? "The archive holds only the seed, so it is the one parent. The answer is a SEARCH/REPLACE diff."
        : `${pair[0]} tokens sent: two parents, their rules and the uploads each instance used.`, {
        tag: child.id, size: `${pair[0] + pair[1]} tok`, line: index === 0 ? 0 : 1,
      });
      if (child.refused?.startsWith("archive")) {
        f.event("runtime", `refused at ${child.refused}`, "The archive already holds this code, so it never runs.", {
          tag: "archive", line: 3,
        });
      } else if (child.refused) {
        f.event("tool", `${child.id}: refused at ${child.refused}`, "It fails as soon as it runs, so the smoke test refuses it and the search split never runs.", {
          ...call("run_command", { status: "error" }), line: 4,
        });
      } else {
        if (child.id === "c5") best = "c5 · 93.3%";
        else if (child.id === "c1") best = "c1 · 92.6%";
        f.event("tool", `${child.id} in the sandbox: valid, then ${child.kept}`, child.id === "c5"
          ? "416 uploads for a bound of 388: the best so far, and it enters the archive."
          : "Kept: it enters the archive, best or not, and can be drawn as a parent.", {
          ...call("run_command"), line: 5,
        });
      }
    });
  } else {
    f.phase("The seed alone", "Each request sends the seed and nothing else, so it costs about half as much.");
    REQUESTS.independent.slice(0, 10).forEach((pair, index) => request(pair, `i${index + 1}`));
    f.event("model", "i1–i10 from c0: 10 diffs", `${SUM(REQUESTS.independent.slice(0, 10)).toLocaleString("en-US")} tokens, about half of what evolution spent on its 10.`, {
      tag: "i1–i10", line: 1,
    });
    best = "92.6%";
    f.event("tool", "the best of i1–i10: 92.6%", "Compared by proposals, evolution leads: 93.3% after its 10.", {
      ...call("run_command"), line: 4,
    });
    REQUESTS.independent.slice(10).forEach((pair, index) => request(pair, `i${index + 11}`));
    f.event("model", "i11–i19 from c0: 9 diffs", "The rest of the allowance buys nine more proposals.", { tag: "i11–i19", line: 1 });
    best = "i18 · 92.8%";
    f.event("tool", "i18: minus 2 for a gap under 2 MB, 92.8%", "The best of 19 proposals, at the tokens evolution spent on 10.", {
      ...call("run_command"), line: 4,
    });
    f.event("runtime", "6 copies refused, 2 did not run", "Written from the seed alone, many proposals repeat one another.", { tag: "archive", line: 3 });
  }

  const pairs = REQUESTS[search];
  f.phase("Out of tokens", "The ledger reserves each request before it is sent; the next one would not fit.");
  f.event("runtime", `next request refused · ${SUM(pairs).toLocaleString("en-US")} spent`, `${plural(pairs.length, "proposal")} in ${ALLOWANCE.toLocaleString("en-US")} tokens.`, {
    tag: "ledger", line: 1,
  });
  f.phase("Held-out", "The winner meets instances the search never saw, kept in the grader’s hidden directory.");
  f.event("tool", "c5 on 24 held-out instances: 93.4%", "The seed gets 92.8% on them. The search’s winner, c5, holds up.", {
    ...call("run_command"), line: 4,
  });
  f.event("runtime", "Evolution 93.3% · independent 92.8%", "At equal tokens the two searches end close: compare searches by tokens, not by proposals.", {
    tag: "result", seen: true,
  });
  return { id: "evolve", code: EVOLVE_CODE, phases: f.phases };
}

export const film = {
  title: "Two Searches, 6,000 Tokens Each",
  source: "agent/ext/improve/evolve.py",
  bars: [{ key: "tokens", label: "tokens · what was sent, then the diff", capacity: ALLOWANCE, unit: "token" }],
  controls: [{ key: "search", label: "search", options: [
    { value: "evolution", label: "Evolution" }, { value: "independent", label: "Independent" }] }],
  defaults: { search: "evolution" },
  build: evolveFilm,
};
