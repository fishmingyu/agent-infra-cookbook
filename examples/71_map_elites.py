"""Keep more than the best, offline: evolve the route that carries the printed July report past a wall to the mail room.

The program is a list of legs, such as 4 squares right then 3 up, and only that list may change. A scripted model
reads a parent's route and where it ends and extends it toward the mail room, or changes or drops its last leg;
it never walks into a wall it can see. A grader in this process walks the route on the floor plan and scores how
close it ends, less a little for each leg. The wall makes the problem deceptive: the closest a route gets without
going round it is right under the mail room, and every route round it starts by moving away.

Three searches get the same token allowance. The first always changes the best route it has, as a loop that keeps
only improvements does. The second keeps an open archive, every route that runs, and draws parents by score over one
plus children. The third keeps a MAP-Elites grid: the floor in 2 by 2 blocks, one route per block where routes end,
the best of each, and parents drawn evenly from the blocks. Each child runs in a directory of its own under the
sandbox. All three find routes past the wall's end; they differ in how often they draw one as a parent. The searches
then run on 100 more seeds with the same allowance, graded in this process from the route itself, with the grid's
cells chosen four ways: the block where a route ends, the rightmost column it reaches, its number of legs, and its
code's length. The scripted model stands in for an LLM, so this measures the program database, not a model.
"""

import ast
import json
import random
import re
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import ScriptedClient, choose
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.improve.evolve import Archive, Candidate, Elites, Evaluator, Refused, Search, Stage
from agent.messages import estimate_tokens

FLOOR = [  # the printer at S, the mail room at M, a wall of cabinets between them
    "M.....",
    "####..",
    "......",
    "S.....",
]
WIDTH, HEIGHT = len(FLOOR[0]), len(FLOOR)
START, MAIL = [next((x, y) for y, row in enumerate(FLOOR) for x, c in enumerate(row) if c == mark) for mark in "SM"]
STEP = {"U": (0, -1), "D": (0, 1), "L": (-1, 0), "R": (1, 0)}
LEGS, SQUARES = 5, 6  # at most 5 legs, each of 1 to 6 squares
TOKENS = 8_500  # the allowance each search gets
SWEEP = 100  # more seeds, graded in this process

PROGRAM = '''"""Carry the printed July report from the printer to the mail room. Run as: python3 program.py"""
import json

# EVOLVE-BLOCK-START
ROUTE = []  # legs: a direction, U, D, L or R, and how many squares
# EVOLVE-BLOCK-END

print(json.dumps({"route": ROUTE}))
'''
ROUTE = re.compile(r"ROUTE = (\[.*?\])  # legs")


def walk(route: list) -> tuple[int, int]:
    """Where a route ends: each leg goes square by square and stops at a wall or the floor's edge."""
    x, y = START
    for direction, squares in route:
        dx, dy = STEP[direction]
        for _ in range(squares):
            if not (0 <= x + dx < WIDTH and 0 <= y + dy < HEIGHT) or FLOOR[y + dy][x + dx] == "#":
                break
            x, y = x + dx, y + dy
    return x, y


def distance(at: tuple[int, int]) -> int:
    return abs(at[0] - MAIL[0]) + abs(at[1] - MAIL[1])


def grade(route) -> tuple[float, dict]:
    """The score of a route the grader has checked, and where it ends: closeness to the mail room, less 0.01 a leg."""
    if (not isinstance(route, list) or len(route) > LEGS
            or any(not isinstance(leg, list) or len(leg) != 2 or leg[0] not in STEP
                   or type(leg[1]) is not int or not 1 <= leg[1] <= SQUARES for leg in route)):
        raise Refused(f"a route is up to {LEGS} legs, each a direction and 1 to {SQUARES} squares")
    end = walk(route)
    return round(1 - distance(end) / (WIDTH + HEIGHT) - 0.01 * len(route), 4), {"end": list(end)}


def graded(result: dict) -> tuple[float, dict]:
    """The stage's grader: what the run printed, walked on the floor plan here, never as the program reports it."""
    if result["timed_out"]:
        raise Refused("the program ran out of time")
    if result["exit_code"] != 0:
        raise Refused(f"the program exited {result['exit_code']}")
    try:
        route = json.loads(result["stdout"])["route"]
    except (ValueError, TypeError, KeyError):
        raise Refused("the output is not one JSON document with a route") from None
    return grade(route)


STAGES = [Stage("floor", {}, graded)]


def block(candidate: Candidate) -> tuple[int, int]:
    """The grid's cell: the 2 by 2 block of the floor where a route ends."""
    x, y = candidate.feedback["floor"]["end"]
    return x // 2, y // 2


def rightmost(candidate: Candidate) -> int:
    """Another cell: the rightmost column a route reaches on its way."""
    return max(walk(route_of(candidate.code)[:leg])[0] for leg in range(len(route_of(candidate.code)) + 1))


def leg_count(candidate: Candidate) -> int:
    """Another: how many legs a route has."""
    return len(route_of(candidate.code))


def code_length(candidate: Candidate) -> int:
    """Another: the program's length in ten bins of 70 characters, the length OpenEvolve's complexity axis measures."""
    return min(9, len(candidate.code) // 70)


AXES = {  # what makes a cell, as the sweep names it
    "the block where a route ends": block,
    "the rightmost column a route reaches": rightmost,
    "the number of legs": leg_count,
    "code length, in 10 bins of 70 characters": code_length,
}
PAST = 4  # the two columns past the wall's end start here


def route_of(code: str) -> list:
    return ast.literal_eval(ROUTE.search(code).group(1))


def legs(route: list) -> str:
    return ", ".join(f"{squares} {direction}" for direction, squares in route) or "no legs"


# ---- the scripted model ----
# It reads the first program's route and where it ends, and changes the route at its end: most often a new leg in
# a direction that is open there, toward the mail room when one is, then a longer or shorter last leg, or no last
# leg. Its choices come from a seeded random generator, so a run is the same every time.

def open_ways(at: tuple[int, int]) -> list[str]:
    x, y = at
    return [d for d, (dx, dy) in STEP.items()
            if 0 <= x + dx < WIDTH and 0 <= y + dy < HEIGHT and FLOOR[y + dy][x + dx] != "#"]


def scripted_model(rng: random.Random, usage: list[tuple[int, int]]):
    def change(route: list) -> list:
        route, r, end = [list(leg) for leg in route], rng.random(), walk(route)
        if not route or (r < 0.6 and len(route) < LEGS):
            closer = [d for d in open_ways(end) if distance((end[0] + STEP[d][0], end[1] + STEP[d][1])) < distance(end)]
            route.append([rng.choice(closer or open_ways(end)), rng.randint(1, SQUARES)])
        elif r < 0.85:
            route[-1][1] = max(1, min(SQUARES, route[-1][1] + rng.choice([-2, -1, 1, 2])))
        else:
            route.pop()
        return route

    def respond(messages, model, **params):
        old = ROUTE.search(messages[-1]["content"]).group(1)
        new = json.dumps(change(ast.literal_eval(old)))
        answer = f"<<<<<<< SEARCH\nROUTE = {old}  # legs\n=======\nROUTE = {new}  # legs\n>>>>>>> REPLACE\n"
        usage.append((estimate_tokens(messages), estimate_tokens([{"role": "assistant", "content": answer}])))
        return json.dumps({"model": model, "choices": [{"message": {"role": "assistant", "content": answer},
                                                        "finish_reason": "stop"}],
                           "usage": {"prompt_tokens": usage[-1][0], "completion_tokens": usage[-1][1]}})
    return respond


SYSTEM = ("You improve a route across an office floor. " + " / ".join(FLOOR) + " is the floor, row by row from the "
          "top: S the printer, M the mail room, # a wall. A leg goes square by square and stops at a wall or the edge. "
          "End as close to M as you can, in few legs. Answer with one SEARCH/REPLACE block that changes ROUTE.")


def prompt(parents: list[Candidate]) -> list[dict]:
    """The parent's route, where it ends and its score."""
    parent = parents[0]
    end = tuple(parent.feedback["floor"]["end"])
    shown = (f"Program {parent.id}, score {parent.score:.2f}: ends at {end}, {distance(end)} squares from M.\n"
             f"ROUTE = {json.dumps(route_of(parent.code))}  # legs")
    return [{"role": "system", "content": SYSTEM}, {"role": "user", "content": shown}]


class BestOnly(Archive):
    """An archive whose parent is always the best candidate it holds, so a worse one is never changed further."""

    def choose(self, rng: random.Random, k: int = 1) -> list[Candidate]:
        return [self.best()]


class Walked:
    """For the sweep: grade a child from its route in this process, as the stage's grader would grade its output."""

    def evaluate(self, candidate: Candidate, stages: list[Stage]) -> Candidate:
        try:
            score, feedback = grade(route_of(candidate.code))
        except Refused as refusal:
            candidate.status, candidate.stage, candidate.reason = "refused", "floor", str(refusal)
        else:
            candidate.scores["floor"], candidate.feedback["floor"], candidate.status = score, feedback, "kept"
        return candidate


def arrived(children: list[Candidate]) -> Candidate | None:
    """The first child whose route ends in the mail room."""
    return next((c for c in children if c.scores and tuple(c.feedback["floor"]["end"]) == MAIL), None)


def search(archive, seed, evaluator, rng, usage, prefix) -> Search:
    return Search(ScriptedClient(scripted_model(random.Random(rng), usage)), "scripted", seed, evaluator, STAGES,
                  prompt, parents=1, archive=archive, rng=rng, max_tokens=60, prefix=prefix)


def ends_of(archive) -> dict[tuple[int, int], int]:
    """How many of the routes an archive holds end on each square."""
    ends = {}
    for kept in archive:
        end = tuple(kept.feedback["floor"]["end"])
        ends[end] = ends.get(end, 0) + 1
    return ends


def within(found: Search, allowance: int) -> list[Candidate]:
    """For the sweep: step until the next request, as large as the last, would pass `allowance`, as a TokenLedger
    would refuse it, but kept in memory, since 600 searches would wait on a file's commits otherwise."""
    made, spent = [], 0
    while not made or spent + made[-1].tokens <= allowance:
        made.append(found.step())
        spent += made[-1].tokens
    return made


def floor_map(archive) -> list[str]:
    """The floor with each kept route marked where it ends: how many end on each square, + for ten or more."""
    ends = ends_of(archive)
    mark = {at: str(n) if n < 10 else "+" for at, n in ends.items()}
    return ["".join(mark.get((x, y), FLOOR[y][x]) for x in range(WIDTH))
            for y in range(HEIGHT)]


def corners(route: list) -> list[list[int]]:
    """The squares a route turns on, from the printer to its end, as the book draws it. Two legs one after the other
    in one direction make no turn, and a leg a wall stops before it moves makes none either."""
    def way(a, b):
        return (b[0] > a[0]) - (b[0] < a[0]), (b[1] > a[1]) - (b[1] < a[1])
    points = [list(START)]
    for leg in range(1, len(route) + 1):
        end = list(walk(route[:leg]))
        if end == points[-1]:
            continue
        if len(points) > 1 and way(points[-2], points[-1]) == way(points[-1], end):
            points[-1] = end
        else:
            points.append(end)
    return points


def main(rng=2) -> dict:
    """Run the example; return, by search, what the book draws: each child's route, end and fate, and the archive."""
    drawn = {}
    with TemporaryDirectory() as directory:
        sandbox = choose("auto")
        try:
            evaluator = Evaluator(Path(directory) / "candidates", sandbox, "program.py", "{python} -I program.py",
                                  timeout=60)  # no child here runs for long
            print(f"Sandbox: {sandbox.name}")
            seed = evaluator.evaluate(Candidate("c0", PROGRAM), STAGES)
            print(f"Seed c0, no legs: ends at the printer {START}, {distance(START)} squares from the mail room, "
                  f"score {seed.score:.2f}")
            for name, prefix, archive in (("best only", "b", BestOnly()), ("open archive", "a", Archive()),
                                          ("grid", "g", Elites(block))):
                usage = []
                ledger = TokenLedger(Path(directory) / "tokens.db", name, TOKENS)
                found = search(archive, seed, evaluator, rng, usage, prefix)
                children = found.run(ledger=ledger)
                end = {c.id: c.feedback["floor"]["end"] for c in [seed, *children] if c.scores}
                there = arrived(children)
                print(f"{name.capitalize()}: {len(children)} proposals, {ledger.snapshot()['spent']:,} tokens, "
                      f"{len(found.archive)} routes kept")
                for row in floor_map(found.archive):
                    print(f"  {row}")
                best = found.archive.best()
                print(f"  best {best.id}: {legs(route_of(best.code))}, ends at {tuple(best.feedback['floor']['end'])}"
                      f", score {best.score:.2f}")
                print(f"  reached the mail room: {f'{there.id}, {legs(route_of(there.code))}' if there else 'no'}")
                past = sum(end[child.parent][0] >= PAST for child in children)
                print(f"  parents drawn from past the wall's end: {past} of {len(children)}")
                if name == "grid" and there is not None:
                    line = {}
                    for child in children:
                        line[child.id] = child
                    path, at = [], there
                    while at is not None:
                        path.append(at)
                        at = line.get(at.parent)
                    print("  its line: " + " <- ".join(f"{c.id} ends at {tuple(c.feedback['floor']['end'])}, "
                                                      f"{c.score:.2f}" for c in path))
                drawn[name] = {
                    "children": [{"id": c.id, "parent": c.parent, "route": route_of(c.code), "status": c.status,
                                  "stage": c.stage, "end": c.feedback.get("floor", {}).get("end"),
                                  "score": c.scores.get("floor")} for c in children],
                    "kept": [c.id for c in found.archive], "arrived": there.id if there else None,
                    "ends": {f"{x},{y}": n for (x, y), n in sorted(ends_of(found.archive).items())},
                    "path": corners(route_of(there.code)) if there else None,
                    "cells": {f"{x},{y}": elite.id for (x, y), elite in found.archive.cells.items()}
                    if name == "grid" else None,
                    # Each cell's elites in the order they took it, the last still holding it, with their scores.
                    "history": {f"{x},{y}": [[c.id, c.score] for c in children if c.scores and block(c) == (x, y)
                                             and c.stage != "elite"] for (x, y) in found.archive.cells}
                    if name == "grid" else None,
                }
            print(f"On {SWEEP} more seeds, {TOKENS:,} tokens each, graded in this process, reached the mail room:")
            for name, kind, *cell in [("best only", BestOnly), ("open archive", Archive),
                                      *((f"grid by {axis}", Elites, cell) for axis, cell in AXES.items())]:
                reached = sum(arrived(within(search(kind(*cell), seed, Walked(), more, [], "s"), TOKENS)) is not None
                              for more in range(1000, 1000 + SWEEP))
                print(f"  {name}: {reached} of {SWEEP}")
        finally:
            sandbox.close()
    return drawn


if __name__ == "__main__":
    main()
