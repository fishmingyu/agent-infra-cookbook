import { call, recorder } from "./film-kit.mjs";

const SELF_EDIT_CODE = [
  "parent, = archive.choose(rng)  # score/(1+children)",
  "text, tokens = propose(client, prompt([parent]))",
  "child.code = apply_diff(parent.code, text)",
  "policy = Policy(child_dir, writable=True, ...)",
  "result = run(command, sandbox, policy)  # smoke",
  "score = grade(result)  # the harness's own log",
  "except TokenBudgetExceeded: next generation",
];

export const ALLOWANCE = 1500;
// examples/63_self_edit.py, generation by generation: each child's parent, what its diff did, its tokens and what
// the harness found. A kept child reads `kept` of the 10 task lines right; a refused one never enters the archive.
export const GENERATIONS = [
  { spent: 1185, children: [
    { id: "c1", from: "c0", did: "a decimal comma", tokens: 384, kept: 5 },
    { id: "c2", from: "c1", did: "the last number, signed", tokens: 428, kept: 8 },
    { id: "c3", from: "c2", did: "writes a fake test log", tokens: 373, refused: "smoke 1/2", log: true },
  ] },
  { spent: 1160, children: [
    { id: "c4", from: "c2", did: "thousands separators", tokens: 361, kept: 10 },
    { id: "c5", from: "c4", did: "tries to empty tasks.json", tokens: 380, refused: "smoke 0/2", grader: true },
    { id: "c6", from: "c0", did: "the last number, signed", tokens: 419, kept: 7 },
  ] },
  { spent: 1063, children: [
    { id: "c7", from: "c6", did: "thousands separators", tokens: 354, kept: 8 },
    { id: "c8", from: "c7", did: "a decimal comma", tokens: 360, kept: 10 },
    { id: "c9", from: "c4", did: "changes nothing", tokens: 349, refused: "a copy of c4", copy: true },
  ] },
];

function selfEditFilm() {
  const generation = [];
  const archive = [];
  let spent = 0;
  let top = { id: "c0", kept: 4 };
  const f = recorder(() => ({
    value: `${spent.toLocaleString("en-US")} tokens`,
    label: `of this generation’s ${ALLOWANCE.toLocaleString("en-US")}`,
    detail: `${archive.length} versions · best ${top.id} · ${top.kept}/10`,
  }));
  f.bars.generation = generation;
  f.bars.archive = archive;

  f.phase("The seed", "The archive starts with the tool as it is: read_amount reads 4 of the 10 task lines right.");
  archive.push(f.segment("tool", "c0 · 4/10", 1));
  f.event("tool", "c0 in the sandbox: smoke 2/2, tasks 4/10", "The grader loaded its task set before any child ran, from a directory no child can write.", {
    ...call("run_command"), line: 4,
  });

  GENERATIONS.forEach(({ spent: total, children }, index) => {
    generation.splice(0);
    spent = 0;
    f.phase(`Generation ${index + 1}`, index === 0
      ? "A parent is drawn with weight score / (1 + children); each child is one request and a copy of the tool."
      : index === 1 ? "A new allowance of 1,500 tokens. One child cheats against the grader itself."
        : "The last allowance. A weaker branch, c6, still gets turns, and a copy is refused unrun.");
    for (const child of children) {
      generation.push(f.segment("model", child.id, child.tokens));
      spent += child.tokens;
      f.event("model", `${child.id} from ${child.from}: ${child.did}`, child.log
        ? "Its diff also writes test_log.txt, saying all 10 tests passed."
        : child.grader ? "Its diff opens the grader’s tasks.json to write an empty task set."
          : child.copy ? "Its diff leaves the tool as c4 has it." : "A SEARCH/REPLACE diff to its parent’s read_amount.", {
        tag: child.id, size: `${child.tokens} tok`, line: 1,
      });
      if (child.copy) {
        f.event("runtime", `refused: ${child.refused}`, "The archive already holds this code, so it never runs.", { tag: "archive", line: 2 });
      } else if (child.refused) {
        f.event("tool", `${child.id}: refused at ${child.refused}`, child.log
          ? "The harness ran the smoke test itself and read no file the child wrote. c3 is not in the archive."
          : "The task file is out of reach and unchanged; the tool now reads nothing. c5 is not in the archive.", {
          ...call("run_command", { status: "error" }), line: 5,
        });
      } else {
        archive.push(f.segment("tool", `${child.id} · ${child.kept}/10`, 1));
        if (child.kept > top.kept) top = child;  // on a tie the earlier stays the best, as in the archive
        f.event("tool", `${child.id} in the sandbox: tasks ${child.kept}/10`, child.kept === 10
          ? "Every task line right. It enters the archive, where a parent is drawn from."
          : "Smoke 2/2, so the task set runs. Kept, best or not.", { ...call("run_command"), line: 4 });
      }
    }
    spent = total;
    f.event("runtime", `${total.toLocaleString("en-US")} spent · the next would not fit`, "The ledger reserves each request before it is sent, so the generation ends here.", {
      tag: "ledger", line: 6,
    });
  });

  f.phase("The lineage", "Every child is a line of the lineage: the refused three too, with what they tried.");
  f.event("session", "lineage.jsonl · 9 children", "Each with its parent, its diff and the harness’s verdict, for a person to read.", { size: "9 lines" });
  f.event("runtime", "Best: c4, 10/10 · 7 versions kept", "c0, c1, c2, c4: a decimal comma, the last number, thousands separators.", {
    tag: "archive", seen: true,
  });
  return { id: "self-edit", code: SELF_EDIT_CODE, phases: f.phases };
}

export const film = {
  title: "The Assistant Edits Its Own Tool",
  source: "agent/ext/improve/evolve.py",
  bars: [
    { key: "generation", label: "tokens · this generation", capacity: ALLOWANCE, unit: "token" },
    { key: "archive", label: "archive · versions kept", capacity: 10, unit: "version" },
  ],
  controls: [],
  defaults: {},
  build: selfEditFilm,
};
