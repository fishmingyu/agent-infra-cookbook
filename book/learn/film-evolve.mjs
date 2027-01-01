import { call, recorder } from "./film-kit.mjs";

// The two loops of examples/71_map_elites.py, each on its own 8,500 tokens, as the example runs them. The figure
// follows the way round the wall; this run adds what it leaves out: the changes that end no closer, the copies refused
// before a run, and where the tokens stop each loop. tests/book_evolve.test.mjs runs the example and compares.
const EVOLVE_CODE = [
  "parents = archive.choose(rng, 1)",
  "text, tokens = propose(client, prompt(parents))",
  "child.code = apply_diff(parents[0].code, text)",
  'if archive.copy_of(child.code): refuse("archive")',
  "evaluator.evaluate(child, stages)",
  'if child.status == "kept": archive.add(child)',
];

export const ALLOWANCE = 8500;
// What each round's request and its answer took, in order.
export const TOKENS = {
  best: [197, 207, 203, 207, 207, 203, 207, 207, 207, 207, 207, 207, 207, 203, 200, 207, 207, 207, 200, 207, 207, 200,
    207, 200, 200, 207, 203, 203, 200, 203, 207, 203, 207, 203, 200, 207, 207, 207, 203, 207, 207],
  parts: [197, 207, 203, 207, 207, 203, 207, 207, 207, 207, 219, 231, 219, 239, 235, 219, 243, 251, 243, 203, 207, 243,
    247, 235, 251, 251, 211, 215, 211, 215, 207, 215, 243, 215, 211, 219, 219, 243],
};
// The candidates a round could start from, in the order the example kept them: the one each starts from, what its
// change adds to the list of moves, and its score in percent.
export const KEPT = {
  0: { score: 70 },
  1: { from: 0, adds: "1 up", score: 79 },
  7: { from: 1, adds: "5 right", score: 28 },
  9: { from: 1, adds: "4 right", score: 38 },
  11: { from: 9, adds: "1 up", score: 47 },
  12: { from: 11, adds: "2 up", score: 56 },
  17: { from: 12, adds: "5 left", score: 95 },
  28: { from: 9, adds: "3 right for 4", score: 48 },
  38: { from: 12, adds: "2 left", score: 75 },
};
const sum = (list) => list.reduce((total, n) => total + n, 0);
const number = (n) => n.toLocaleString("en-US");

function evolveFilm({ keeps = "parts" } = {}) {
  const parts = keeps === "parts", tokens = TOKENS[keeps], spent = [], open = [];
  let best = 0;
  const f = recorder(() => ({
    value: `${KEPT[best].score}%`,
    label: `best score, candidate ${best}`,
    detail: `${number(sum(spent.map((part) => part.size)))} of ${number(ALLOWANCE)} tokens`,
  }));
  Object.assign(f.bars, { tokens: spent, open });
  // The tokens of the rounds up to and with `last`, and what they add up to.
  const rounds = (last) => {
    const made = tokens.slice(spent.length, last);
    made.forEach((size) => spent.push(f.segment("model", "one round", size)));
    return `${number(sum(made))} tok`;
  };
  // A round can start from candidate `n`, in the place of `beaten` when there is one.
  const keep = (n, beaten) => {
    const row = f.segment("session", `${n} · ${KEPT[n].score}%`, 1), at = open.findIndex((part) => part.of === beaten);
    open.splice(at < 0 ? open.length : at, at < 0 ? 0 : 1, { ...row, of: n });
    if (KEPT[n].score > KEPT[best].score) best = n;
  };
  const proposed = (label, note, last) => f.event("model", label, note, { size: rounds(last), line: 1 });
  const ran = (label, note, line = parts ? 5 : 4) => f.event("tool", label, note, { ...call("run_command"), line });
  const copies = (label, note) => f.event("runtime", label, note, { tag: "archive", line: 3 });

  f.phase("Round 1",
    "Each round changes the list of moves of one candidate. Round 1 starts from the program as it was written.");
  f.event("you", "Carry the printed July report to the mail room.",
    "The candidate is a small program, and only its list of moves may change.", { seen: true });
  keep(0);
  ran("candidate 0: no moves, 70%", "The report stays at the printer, three squares from the mail room.", 4);
  proposed(`candidate 1 from candidate 0: ${KEPT[1].adds}`,
    "The proposer reads the program, where it ends and its score.", 1);
  keep(1, 0);
  ran("candidate 1 ends under the mail room: 79%", parts
    ? "It ends in the same part of the floor as candidate 0 and scores higher, so it takes its place."
    : "The best so far, so the next round starts from it.");

  f.phase("Rounds 2 to 10", parts
    ? "All nine start from candidate 1. Two of them end in another part of the floor, and the better one stays."
    : "All nine start from candidate 1, and none of them scores higher.");
  proposed("candidates 2 to 6 from candidate 1",
    "Three go back down to the printer, and two go up against the wall.", 6);
  ran("2, 3, 4 and 5 run: 68%, 79%, 68%, 68%", parts
    ? "All four end in candidate 1’s part of the floor, and none scores higher, so they are refused."
    : "None scores higher than candidate 1, so the next round starts from it again.", 4);
  copies("6 is a copy of 3: refused before a run",
    "The loop has graded this program already, so a run would show nothing new.");
  proposed(`candidate 7 from candidate 1: ${KEPT[7].adds}`,
    "The way up is closed by the wall, so the change goes to the right.", 7);
  if (parts) keep(7);
  ran("candidate 7 ends at the right edge: 28%", parts
    ? "It is the first to end in its part of the floor, so it is kept."
    : "No round starts from it: candidate 1 is still the best.");
  proposed("candidates 8 to 10 from candidate 1",
    "8 and 10 go back down to the printer: 68%, and a copy of 4. 9 goes 4 right.", 10);
  if (parts) keep(9, 7);
  ran("candidate 9 ends one square short of the edge: 38%", parts
    ? "It ends in the same part of the floor as candidate 7 and scores higher, so it takes its place."
    : "It stands where the wall ends, and this loop never starts from it.");

  if (parts) {
    f.phase("Rounds 11 to 17",
      "A round can now start from candidate 9 too, and three changes lead on from it to the mail room.");
    proposed(`candidate 11 from candidate 9: ${KEPT[11].adds}`, "From here the way up is open.", 11);
    keep(11);
    ran("candidate 11 ends past the wall: 47%", "The first to end in its part of the floor.");
    proposed(`candidate 12 from candidate 11: ${KEPT[12].adds}`,
      "One square is left above it, and the move stops at the edge.", 12);
    keep(12, 11);
    ran("candidate 12 ends in the top row: 56%", "It takes candidate 11’s place.");
    proposed("candidates 13 to 16 from candidates 9 and 12",
      "Two go back left under the wall, one goes up a square less, one drops a move.", 16);
    ran("13, 14 and 16 run: 77%, 56%, 77%",
      "Where each ends, the candidate kept there scores as high or higher. 15 is a copy of 11.", 4);
    proposed(`candidate 17 from candidate 12: ${KEPT[17].adds}`, "The way left is open, all along the top row.", 17);
    keep(17);
    ran("candidate 17 ends in the mail room: 95%", "It loses 1 for each of its five moves.");

    f.phase("Rounds 18 to 38",
      "The loop is not told that it has arrived, and goes on until its tokens are spent.");
    proposed("candidates 18 to 38 from 1, 9, 12, 17 and 28",
      "A round is as likely to start from the weakest of them as from the best.", 38);
    copies("13 of them are copies: refused before a run",
      "Six more run and score no higher than what is kept where they end.");
    keep(28);
    keep(38);
    ran("28 ends under the wall: 48%. 38 ends above it: 75%",
      "Each is the first in its part, so all six parts now hold a candidate.");
  } else {
    f.phase("Rounds 11 to 41",
      "All 31 start from candidate 1 again, and most of them repeat a change that was tried before.");
    proposed("candidates 11 to 41 from candidate 1", "A few squares up, down or right, or no move at all.", 41);
    copies("25 of them are copies: refused before a run",
      "One change to the same program makes only a few different ones.");
    ran("the other six run: 28% to 79%", "None scores higher than candidate 1.", 4);
  }

  f.phase("Out of tokens",
    `Each loop gets ${number(ALLOWANCE)} tokens, and stops at the first request that could pass them.`);
  f.event("runtime", `next request refused · ${number(sum(tokens))} tokens spent`, `That is ${tokens.length} rounds.`,
    { tag: "ledger", line: 1 });
  f.event("runtime", `best: candidate ${best}, ${KEPT[best].score}%`, parts ? "The report is in the mail room."
    : "The report is under the mail room, on the wrong side of the wall.", { tag: "result", seen: true });
  return { id: "evolve", code: EVOLVE_CODE, phases: f.phases };
}

export const film = {
  title: "Two Loops, 8,500 Tokens Each",
  source: "agent/ext/improve/evolve.py",
  bars: [
    { key: "open", label: "a round can start from", capacity: 6, unit: "candidate" },
    { key: "tokens", label: "tokens spent", capacity: ALLOWANCE, unit: "token" },
  ],
  controls: [{ key: "keeps", label: "the loop keeps", options: [
    { value: "parts", label: "The best of each part" }, { value: "best", label: "Only the best" }] }],
  defaults: { keeps: "parts" },
  build: evolveFilm,
};
