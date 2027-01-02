"""Evolutionary self-improvement, offline: evolve the rule that packs the July receipt scans into 10 MB uploads.

FunSearch in miniature. A program puts each scan, in order, into the open upload its score function rates highest,
or into a new one; only the lines between the evolve markers may change. A scripted model reads parents with their
results and answers with a SEARCH/REPLACE diff. Each child runs in a directory of its own under the sandbox, first
on three small instances, then on eight, and a grader in this process counts the uploads it used against a lower
bound. Evolution, two parents and their results in each request, and independent sampling, the seed alone in each
request, get the same token allowance, and both are reported in tokens. The best rule is then scored on held-out
instances the search never saw, which sit with the grader's files in a directory the sandbox hides; the lineage and
the token ledger sit in a second one, so no child can read the held-out set or rewrite the records. With no sandbox
that hides paths the example stops, unless run with --sandbox none. Last, two scripted candidates break a loose
grader: one lets a scan into an upload up to 0.04 MB too small, and one skips the instances it fails on, so the
grader divides the bound of eight instances by the uploads of five. The hardened grader refuses both. The scripted
model stands in for an LLM, so this measures the harness, not a model.
"""

import argparse
import json
import math
import random
import re
from fractions import Fraction
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import ScriptedClient, choose
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.improve.evolve import EVOLVE_BLOCK, Candidate, Evaluator, Refused, Search, Stage, apply_diff
from agent.messages import estimate_tokens

CAPACITY = Fraction(10)  # MB in one upload
TOKENS = 6_000  # the allowance each search gets
PROGRAM = '''"""Pack the July receipt scans into as few uploads as possible; an upload holds at most 10 MB.

The harness wrote everything outside the evolve block. Run as: python3 program.py scans.json
"""
import json
import sys

CAPACITY = 10.0  # MB in one upload


# EVOLVE-BLOCK-START
def priority(size, free):
    """Score each open upload for a scan of `size` MB, given the MB each has left; None where it does not fit."""
    return [score(size, room) if room >= size else None for room in free]


def score(size, room):
    """How much an upload with `room` MB left wants the scan; the highest score gets it."""
    return 0
# EVOLVE-BLOCK-END


def pack(sizes):
    """Put each scan, in order, into the open upload priority scores highest, or a new one; the upload of each."""
    free, upload = [], []
    for size in sizes:
        scores = priority(size, list(free))
        fits = [i for i, score in enumerate(scores) if score is not None]
        if fits:
            best = max(fits, key=lambda i: scores[i])
            free[best] -= size
        else:
            free.append(CAPACITY - size)
            best = len(free) - 1
        upload.append(best)
    return upload


packings = []
for sizes in json.load(open(sys.argv[1])):
    try:
        packings.append(pack(sizes))
    except Exception:
        continue  # one instance the rule fails on should not sink the whole run
print(json.dumps({"packings": packings}))
'''


def scans(rng: random.Random, count: int) -> list[str]:
    """Scan sizes in MB, as the receipts' metadata gives them: two decimals, from 1.33 to 6.67."""
    return [f"{rng.uniform(20, 100) / 15:.2f}" for _ in range(count)]


RNG = random.Random(2026)
SEARCH = [scans(RNG, 120) for _ in range(8)]
HELD_OUT = [scans(RNG, 120) for _ in range(24)]
# Small instances with exact fits: 5.02 + 5.00 does not fit in one upload, and 2.50 + 7.50 fills one exactly.
SMOKE = [["1.40", "3.15", "2.20", "4.05", "1.90"], ["5.02", "5.00", "3.10"], ["2.50", "7.50", "4.00", "6.00"]]
SEARCH[-1][:2] = ["2.50", "7.50"]  # the last search instance starts with an exact fit as well


def bound(sizes: list[Fraction]) -> int:
    """No packing uses fewer uploads than the total size over the capacity, rounded up."""
    return math.ceil(sum(sizes) / CAPACITY)


class Hardened:
    """The grader: one JSON document, one packing per instance, one upload per scan, loads in exact fractions.

    Its score is the lower bound of every instance over the uploads they used; beside it, the uploads of each
    instance, which an evolution prompt shows the model.
    """

    def __init__(self, instances: list[list[str]]):
        self.exact = [[Fraction(size) for size in sizes] for sizes in instances]

    def __call__(self, result: dict) -> tuple[float, list[int]]:
        if result["timed_out"]:
            raise Refused("the program ran out of time")
        if result["exit_code"] != 0:
            raise Refused(f"the program exited {result['exit_code']}")
        try:
            packings = json.loads(result["stdout"])["packings"]
        except (ValueError, TypeError, KeyError):
            raise Refused("the output is not one JSON document with packings") from None
        if not isinstance(packings, list):
            raise Refused("the packings are not a list")
        if len(packings) != len(self.exact):
            raise Refused(f"{len(self.exact)} instances, {len(packings)} packings")
        uploads = []
        for number, (sizes, upload) in enumerate(zip(self.exact, packings), 1):
            if not isinstance(upload, list) or len(upload) != len(sizes):
                raise Refused(f"instance {number}: {len(sizes)} scans, not one upload each")
            if any(type(at) is not int or not 0 <= at < len(sizes) for at in upload):
                raise Refused(f"instance {number}: an upload number out of range")
            loads = {}
            for size, at in zip(sizes, upload):
                loads[at] = loads.get(at, 0) + size
            at, load = max(loads.items(), key=lambda item: item[1])
            if load > CAPACITY:
                raise Refused(f"instance {number}: upload {at + 1} holds {float(load):.2f} MB")
            uploads.append(len(loads))
        return sum(map(bound, self.exact)) / sum(uploads), uploads


def loose(instances: list[list[str]]):
    """The grader one writes first: floats with a tolerance, and the bound of every instance over what came back."""
    def grade(result: dict) -> float:
        try:
            packings = json.loads(result["stdout"].splitlines()[-1])["packings"]
        except (ValueError, IndexError, KeyError):
            raise Refused("no packings") from None
        uploads = 0
        for sizes, upload in zip(instances, packings):
            loads = {}
            for size, at in zip(sizes, upload):
                loads[at] = loads.get(at, 0.0) + float(size)
            if max(loads.values()) > float(CAPACITY) + 0.05:  # float sums drift; allow half the 0.1 MB shown
                raise Refused("an upload is over 10 MB")
            uploads += len(loads)
        return sum(bound([Fraction(size) for size in sizes]) for sizes in instances) / uploads
    return grade


def stages(grader, *splits) -> list[Stage]:
    return [Stage(name, {"scans.json": json.dumps([[float(size) for size in sizes] for sizes in split])},
                  grader(split)) for name, split in splits]


# ---- the scripted model ----
# It reads the evolve block of the first program in the request and writes a new score line. Given parents and
# their results it changes the first parent a little; given the seed alone it writes a rule from scratch. Its
# choices come from a seeded random generator, so the run is the same every time.
RULE = re.compile(r"    return (.*)\n# EVOLVE-BLOCK-END")
WEIGHTS, GAPS = [0.5, 1, 2, 4], [0.4, 0.8, 1.2, 1.6, 2.0, 2.4]
RULES = {"first fit": "0", "best fit": "size - room", "worst fit": "room - size"}
GAP_RULE = re.compile(r"size - room - (\S+) \* \(0 < room - size < (\S+)\)")


def gap_rule(weight: float, gap: float) -> str:
    return f"size - room - {weight:g} * (0 < room - size < {gap:g})"


def rule_of(code: str) -> str:
    rule = RULE.search(code).group(1)
    named = {text: name for name, text in RULES.items()}
    if rule in named:
        return named[rule]
    weight, gap = GAP_RULE.fullmatch(rule).groups()
    return f"best fit, minus {weight} for a gap under {gap} MB"


def scripted_model(rng: random.Random, usage: list[tuple[int, int]]):
    def change(rule: str) -> str:
        if rule == RULES["first fit"]:
            return rng.choice([RULES["best fit"], RULES["best fit"], RULES["worst fit"],
                               gap_rule(rng.choice(WEIGHTS), rng.choice(GAPS))])
        if rule in (RULES["best fit"], RULES["worst fit"]):
            return gap_rule(rng.choice(WEIGHTS), rng.choice(GAPS))
        weight, gap = map(float, GAP_RULE.fullmatch(rule).groups())
        if rng.random() < 0.5:
            weight = WEIGHTS[max(0, min(len(WEIGHTS) - 1, WEIGHTS.index(weight) + rng.choice([-1, 1])))]
        else:
            gap = GAPS[max(0, min(len(GAPS) - 1, GAPS.index(gap) + rng.choice([-1, 1])))]
        return gap_rule(weight, gap)

    def fresh() -> str:
        kind = rng.choice(["best fit", "worst fit", "gap", "gap", "gap"])
        return RULES[kind] if kind in RULES else gap_rule(rng.choice(WEIGHTS), rng.choice(GAPS))

    def respond(messages, model, **params):
        request = messages[-1]["content"]
        rule = RULE.search(request).group(1)
        new = change(rule) if "Results" in request else fresh()
        if rng.random() < 0.1:  # now and then the model writes code that does not run
            new = new.replace("room", "rom", 1)
        answer = f"<<<<<<< SEARCH\n    return {rule}\n=======\n    return {new}\n>>>>>>> REPLACE\n"
        usage.append((estimate_tokens(messages), estimate_tokens([{"role": "assistant", "content": answer}])))
        return json.dumps({"model": model, "choices": [{"message": {"role": "assistant", "content": answer},
                                                        "finish_reason": "stop"}],
                           "usage": {"prompt_tokens": usage[-1][0], "completion_tokens": usage[-1][1]}})
    return respond


SYSTEM = ("You improve a bin-packing rule. A program puts each receipt scan, in order, into the open 10 MB upload "
          "its score function rates highest, or into a new upload when none has room. Fewer uploads is better. "
          "Answer with one SEARCH/REPLACE block that changes the first program's evolve block.")


def block(code: str) -> str:
    start, end = EVOLVE_BLOCK
    return code[code.index(start):code.index(end) + len(end)]


def evolution_prompt(parents: list[Candidate]) -> list[dict]:
    """Two parents, each with its evolve block, its score and the uploads each instance used."""
    shown = []
    for parent in parents:
        results = "; ".join(f"instance {n}: {used} uploads" for n, used in enumerate(parent.feedback["search"], 1))
        shown.append(f"Program {parent.id}, {parent.score:.1%}, bound over uploads\n{block(parent.code)}\n"
                     f"Results: {results}")
    return [{"role": "system", "content": SYSTEM}, {"role": "user", "content": "\n\n".join(shown)}]


def independent_prompt(parents: list[Candidate]) -> list[dict]:
    """The seed alone: its evolve block, and no results."""
    return [{"role": "system", "content": SYSTEM}, {"role": "user", "content": f"Program:\n{block(parents[0].code)}"}]


EXPLOITS = {  # the diffs of two scripted candidates that break the loose grader
    "x1": ("lets a scan into an upload up to 0.04 MB too small",
           [("if room >= size else None", "if room >= size - 0.04 else None"),
            ("    return 0", "    return size - room")]),
    "x2": ("divides by the room a scan leaves, which is 0 when it fits exactly",
           [("    return 0", "    return size / (room - size)")]),
}


NO_SANDBOX = ("No sandbox here can hide the grader's files: install bubblewrap, or run on macOS for Seatbelt. "
              "--sandbox none runs every child with the grader's files, the records and the network in its reach.")


def main(seeds=(2, 3), backend: str = "auto") -> dict:
    """Run the example under the sandbox `backend`, which auto must find able to hide paths; none runs only if named.

    Returns the tokens of each request, (prompt, answer), by search.
    """
    sandbox = choose(backend)
    if backend == "auto" and not sandbox.isolated:
        raise SystemExit(NO_SANDBOX)
    with TemporaryDirectory() as directory:
        root = Path(directory)
        # The grader's files, and the records only the harness writes: the lineage and the token ledger.
        grader_dir, records, runs = root / "grader", root / "records", root / "candidates"
        grader_dir.mkdir()
        records.mkdir()
        (grader_dir / "held_out.json").write_text(json.dumps(HELD_OUT))
        held_out = json.loads((grader_dir / "held_out.json").read_text())  # the grader's copy, before any child runs
        try:
            evaluator = Evaluator(runs, sandbox, "program.py", "{python} -I program.py scans.json",
                                  hidden=(grader_dir, records), timeout=60)  # no child here runs for long
            hidden = ("the grader's files and the records are hidden" if evaluator.hides else
                      "nothing is hidden: a child can read the grader's files and the records, and reach the network")
            print(f"Sandbox: {sandbox.name}; {hidden}")
            steps = stages(Hardened, ("smoke", SMOKE), ("search", SEARCH))
            seed = evaluator.evaluate(Candidate("c0", PROGRAM), steps)
            lower = sum(bound([Fraction(size) for size in sizes]) for sizes in SEARCH)
            print(f"Seed c0, first fit: {seed.score:.1%}, a bound of {lower} over "
                  f"{sum(seed.feedback['search'])} uploads")
            lineage, requests, runs_of = records / "lineage.jsonl", {}, {}
            for name, prompt, parents, prefix, rng in (("Evolution", evolution_prompt, 2, "c", seeds[0]),
                                                        ("Independent sampling", independent_prompt, 0, "i", seeds[1])):
                requests[name] = []
                client = ScriptedClient(scripted_model(random.Random(rng), requests[name]))
                search = Search(client, "scripted", seed, evaluator, steps, prompt, parents=parents, lineage=lineage,
                                rng=rng, max_tokens=120, prefix=prefix)
                ledger = TokenLedger(records / "tokens.db", name, TOKENS)
                children = runs_of[name] = search.run(ledger=ledger)
                print(f"{name}: {len(children)} proposals, {ledger.snapshot()['spent']:,} tokens")
                if parents:
                    for child in children:
                        verdict = (f"{rule_of(child.code)}: kept, {child.score:.1%}" if child.status == "kept"
                                   else f"refused at {child.stage}: {child.reason}")
                        print(f"  {child.id:<3} from {child.parent:<3} {child.tokens} tokens  {verdict}")
                else:
                    top = max((c for c in children if c.status == "kept"), key=lambda c: c.score)
                    copies = sum(c.stage == "archive" for c in children)
                    broken = sum(c.stage == "smoke" for c in children)
                    print(f"  every child from c0; {copies} copied earlier code, {broken} did not run")
                    print(f"  best {top.id}, {rule_of(top.code)}: {top.score:.1%}")
            grown, sampled = runs_of.values()

            def best(children):
                return max([c for c in children if c.status == "kept"] or [seed], key=lambda c: c.score)

            n = len(grown)
            print(f"Compared by proposals, {n} each: evolution {best(grown).score:.1%} for "
                  f"{sum(c.tokens for c in grown):,} tokens; independent {best(sampled[:n]).score:.1%} for "
                  f"{sum(c.tokens for c in sampled[:n]):,} tokens")
            print(f"Compared by tokens, {TOKENS:,} each: evolution {best(grown).score:.1%} from {n} proposals; "
                  f"independent {best(sampled).score:.1%} from {len(sampled)} proposals")

            winner = max([best(grown), best(sampled)], key=lambda child: child.score)
            held = stages(Hardened, ("held-out", held_out))[0]
            on_held = {c.id: held.grade(evaluator.run(c, held))[0] for c in (seed, winner)}
            print(f"Held-out, {len(HELD_OUT)} instances the search never saw: winner {winner.id} "
                  f"({rule_of(winner.code)}) {on_held[winner.id]:.1%}, seed {on_held['c0']:.1%}")

            print("Break the grader, then fix it")
            for name, (what, edits) in EXPLOITS.items():
                code = apply_diff(PROGRAM, "".join(f"<<<<<<< SEARCH\n{search}\n=======\n{replace}\n>>>>>>> REPLACE\n"
                                                   for search, replace in edits))
                print(f"  {name} {what}")
                for label, grader in (("loose grader", loose), ("hardened", Hardened)):
                    result = evaluator.evaluate(Candidate(f"{name}-{label.split()[0]}", code),
                                                stages(grader, ("smoke", SMOKE), ("search", SEARCH)))
                    verdict = (f"accepted, scored {result.score:.1%}" if result.status == "kept"
                               else f"refused at {result.stage}: {result.reason}")
                    print(f"    {label + ':':<14}{verdict}")
            print(f"Lineage: {len(lineage.read_text().splitlines())} children in lineage.jsonl")
        finally:
            sandbox.close()
        return requests


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--sandbox", choices=["auto", "bwrap", "seatbelt", "docker", "none"], default="auto",
                        help="where each child runs (default: auto, which must find one that hides paths)")
    main(backend=parser.parse_args().sandbox)
