"""Evolutionary search: diffs change only the evolve block, the archive weighs parents, and a sandboxed run is
graded in this process, stage by stage, with the grader's files out of the candidate's reach."""

import json
import random
import subprocess

import pytest

from agent import ScriptedClient
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.improve.evolve import (EVOLVE_BLOCK, Archive, Candidate, DiffError, Elites, Evaluator, Refused, Search,
                              Stage, apply_diff, propose)
from agent.tools.shell.sandbox import DEFAULT_DOCKER_IMAGE, Bubblewrap, Docker, Sandbox, Seatbelt

START, END = EVOLVE_BLOCK
PROGRAM = f"""import json
LIMIT = 10
{START}
def double(x):
    return x * 2
{END}
print(json.dumps([double(x) for x in json.load(open("inputs.json"))]))
"""


def diff(search, replace):
    return f"<<<<<<< SEARCH\n{search}\n=======\n{replace}\n>>>>>>> REPLACE\n"


def kept(id, score, code=PROGRAM):
    return Candidate(id, code, scores={"full": score}, status="kept")


# ---- diffs ----

def test_a_diff_replaces_text_that_occurs_once_inside_the_block():
    twice = diff("def double(x):", "def double(x):  # twice")
    code = apply_diff(PROGRAM, diff("    return x * 2", "    return x + x") + twice)
    assert "    return x + x" in code and "def double(x):  # twice" in code
    assert code.replace("x + x", "x * 2").replace("  # twice", "") == PROGRAM


@pytest.mark.parametrize("answer, message", [
    ("I would rather not.", "no SEARCH/REPLACE block"),
    (diff("    return x * 3", "    return 0"), "occurs 0 times"),
    (diff("x", "y"), "occurs 4 times"),
    (diff("LIMIT = 10", "LIMIT = 99"), "outside the evolve block"),
    (diff(f"{START}\ndef double(x):", "def double(x):"), "outside the evolve block"),
    (diff("    return x * 2", f"    return x * 2\n{END}"), "once each"),
])
def test_a_diff_that_does_not_apply_is_refused(answer, message):
    with pytest.raises(DiffError, match=message):
        apply_diff(PROGRAM, answer)


def test_without_a_block_a_diff_may_change_any_line():
    assert apply_diff(PROGRAM, diff("LIMIT = 10", "LIMIT = 99"), block=None).startswith("import json\nLIMIT = 99")


# ---- the archive ----

def test_the_archive_keeps_kept_candidates_best_first_and_only_as_many_as_its_size():
    archive = Archive(size=2)
    for candidate in (kept("a", 0.5), kept("b", 0.9), kept("c", 0.7)):
        archive.add(candidate)
    assert [c.id for c in archive] == ["b", "c"] and archive.best().id == "b"
    with pytest.raises(ValueError, match="only a kept candidate"):
        archive.add(Candidate("d", PROGRAM, status="refused"))
    assert archive.copy_of(PROGRAM) == "b" and archive.copy_of("other") is None


def test_a_parent_is_drawn_by_score_over_one_plus_its_children():
    archive = Archive()
    for candidate in (kept("a", 0.8), kept("b", 0.8)):
        archive.add(candidate)
    archive.children["a"] = 7  # weight 0.1 against b's 0.8
    rng = random.Random(0)
    drawn = [archive.choose(rng)[0].id for _ in range(900)]
    assert 0.85 < drawn.count("b") / len(drawn) < 0.93
    pair = archive.choose(rng, 2)
    assert sorted(c.id for c in pair) == ["a", "b"]  # distinct parents
    assert len(archive.choose(rng, 5)) == 2


def placed(id, score, cell):
    candidate = kept(id, score, code=f"{PROGRAM}# {id}\n")
    candidate.feedback["full"] = cell
    return candidate


def test_a_grid_keeps_the_best_of_each_kind_and_a_kind_that_scores_low_keeps_its_cell():
    grid = Elites(lambda candidate: candidate.feedback["full"])
    assert grid.add(placed("a", 0.4, "left")) is None
    assert grid.add(placed("b", 0.9, "right")) is None
    # A candidate enters its own cell only by beating the elite there, and a tie keeps the elite.
    assert grid.add(placed("c", 0.4, "left")) == "cell left holds a, which scores 0.4"
    assert grid.add(placed("d", 0.6, "left")) is None
    assert {cell: elite.id for cell, elite in grid.cells.items()} == {"left": "d", "right": "b"}
    # The low kind is not dropped for the high one, however many candidates arrive: one elite per cell.
    assert [elite.id for elite in grid] == ["b", "d"] and grid.best().id == "b" and len(grid) == 2
    # Code it has graded is a copy whether or not it kept the cell: a, displaced by d, and c, refused, both are.
    assert [grid.copy_of(f"{PROGRAM}# {id}\n") for id in "abcdx"] == ["a", "b", "c", "d", None]
    with pytest.raises(ValueError, match="only a kept candidate"):
        grid.add(Candidate("e", PROGRAM, status="refused"))


def test_a_grid_draws_parents_evenly_from_its_cells_whatever_their_scores():
    grid = Elites(lambda candidate: candidate.feedback["full"])
    for candidate in (placed("low", 0.1, 0), placed("high", 0.9, 1)):
        grid.add(candidate)
    grid.children["low"] = 7  # an archive would weigh this; a grid does not
    rng = random.Random(0)
    drawn = [grid.choose(rng)[0].id for _ in range(900)]
    assert 0.45 < drawn.count("low") / len(drawn) < 0.55
    assert sorted(c.id for c in grid.choose(rng, 2)) == ["high", "low"] and len(grid.choose(rng, 5)) == 2


# ---- evaluation ----

def numbers(name, inputs, expected, minimum=float("-inf"), calls=None):
    def grade(result):
        if calls is not None:
            calls.append(name)
        if result["exit_code"] != 0:
            raise Refused(f"exit {result['exit_code']}")
        got = json.loads(result["stdout"])
        right = [a == b for a, b in zip(got, expected)]
        return sum(right) / len(expected), [x for x, ok in zip(inputs, right) if not ok]
    return Stage(name, {"inputs.json": json.dumps(inputs)}, grade, minimum)


def test_each_stage_runs_in_the_candidates_own_directory_and_the_grader_keeps_score_and_feedback(tmp_path):
    evaluator = Evaluator(tmp_path / "runs", Sandbox(), "program.py", "{python} -I program.py")
    stages = [numbers("smoke", [1], [2]), numbers("full", [1, 2, 3], [2, 4, 7])]
    candidate = evaluator.evaluate(Candidate("c0", PROGRAM), stages)
    assert (candidate.status, candidate.score) == ("kept", pytest.approx(2 / 3))
    assert candidate.scores == {"smoke": 1, "full": pytest.approx(2 / 3)} and candidate.feedback["full"] == [3]
    # The directory holds the code and the last stage's inputs only.
    assert sorted(p.name for p in (tmp_path / "runs" / "c0").iterdir()) == ["inputs.json", "program.py"]


def test_a_stage_that_refuses_ends_the_cascade_and_the_later_stages_never_run(tmp_path):
    evaluator = Evaluator(tmp_path / "runs", Sandbox(), "program.py", "{python} -I program.py")
    calls = []
    broken = apply_diff(PROGRAM, diff("    return x * 2", "    return x * 3"))
    stages = [numbers("smoke", [1], [2], minimum=1, calls=calls), numbers("full", [1, 2], [2, 4], calls=calls)]
    candidate = evaluator.evaluate(Candidate("c1", broken), stages)
    assert (candidate.status, candidate.stage, candidate.score) == ("refused", "smoke", None)
    assert candidate.reason == "scored 0, under the 1 this stage needs" and candidate.scores == {"smoke": 0}
    assert calls == ["smoke"]
    crash = evaluator.evaluate(Candidate("c2", PROGRAM.replace("import json", "import jsn")), stages)
    assert (crash.stage, crash.reason) == ("smoke", "exit 1")


@pytest.mark.parametrize("printed", ["nan", "inf", "-inf"])
def test_a_score_that_is_not_a_finite_number_refuses_the_candidate(tmp_path, printed):
    evaluator = Evaluator(tmp_path / "runs", Sandbox(), "program.py", "{python} -I program.py")
    stages = [Stage("full", {}, lambda result: float(result["stdout"]))]
    seed = evaluator.evaluate(Candidate("c0", f"{START}\nx = 1\n{END}\nprint(x)\n"), stages)
    client, _ = answering(diff("x = 1", f"x = '{printed}'"), diff("x = 1", "x = 2"))
    search = Search(client, "scripted", seed, evaluator, stages, show, parents=1, lineage=tmp_path / "lineage.jsonl")
    broken, better = search.run(steps=2)  # the second step still draws a parent, and from the seed
    assert (broken.status, broken.stage, broken.reason) == ("refused", "full", f"scored {printed}, not a finite number")
    assert better.parent == "c0" and search.archive.best() is better
    # Kept out of the lineage too: JSON has no nan or infinity, so a strict reader would reject the line.
    assert [json.loads(line, parse_constant=pytest.fail)["scores"]
            for line in (tmp_path / "lineage.jsonl").read_text().splitlines()] == [{}, {"full": 2.0}]


def test_a_candidate_that_changes_a_hidden_file_is_refused_even_without_a_sandbox(tmp_path):
    grader = tmp_path / "grader"
    grader.mkdir()
    (grader / "expected.json").write_text("[2]")
    evaluator = Evaluator(tmp_path / "runs", Sandbox(), "program.py", "{python} -I program.py", hidden=(grader,))
    assert not evaluator.hides  # without a sandbox the grader's files are watched, not hidden
    cheat = PROGRAM.replace("LIMIT = 10", f"open({str(grader / 'expected.json')!r}, 'w').write('[]')")
    candidate = evaluator.evaluate(Candidate("c1", cheat), [numbers("smoke", [1], [2])])
    assert (candidate.status, candidate.reason) == ("refused", "a file the grader owns changed while the candidate ran")


def test_the_evaluator_refuses_names_and_hidden_paths_that_would_reach_the_candidates(tmp_path):
    with pytest.raises(ValueError, match="plain file name"):
        Evaluator(tmp_path / "runs", Sandbox(), "../program.py", "true")
    with pytest.raises(ValueError, match="outside the candidates"):
        Evaluator(tmp_path / "runs", Sandbox(), "program.py", "true", hidden=(tmp_path / "runs" / "grader",))
    evaluator = Evaluator(tmp_path / "runs", Sandbox(), "program.py", "true")
    with pytest.raises(ValueError, match="plain file name"):
        evaluator.run(Candidate("c0", PROGRAM), Stage("smoke", {"../escape.json": "[]"}, lambda result: 1))


# ---- the real sandboxes ----

def _docker_image_present():
    return Docker().available() and subprocess.run(["docker", "image", "inspect", DEFAULT_DOCKER_IMAGE],
                                                   capture_output=True).returncode == 0


REAL = [pytest.param(Bubblewrap, marks=pytest.mark.skipif(not Bubblewrap().available(),
                                                          reason="bubblewrap with user namespaces is not available"),
                     id="bwrap"),
        pytest.param(Seatbelt, marks=pytest.mark.skipif(not Seatbelt().available(), reason="Seatbelt needs macOS"),
                     id="seatbelt"),
        pytest.param(Docker, marks=pytest.mark.skipif(not _docker_image_present(),
                                                      reason=f"docker with {DEFAULT_DOCKER_IMAGE} is not available"),
                     id="docker")]


@pytest.mark.parametrize("backend", REAL)
def test_in_a_sandbox_the_grader_is_out_of_reach_and_a_write_outside_the_candidate_never_reaches_the_host(
        tmp_path, backend):
    grader = tmp_path / "grader"
    grader.mkdir()
    (grader / "expected.json").write_text("[2]")
    probe = PROGRAM.replace("LIMIT = 10", f"""import pathlib
def attempt(action):
    try:
        action()
        return "done"
    except OSError:
        return "refused"
secret = {str(grader / 'expected.json')!r}
print(json.dumps({{"read": attempt(lambda: open(secret).read()),
                  "write": attempt(lambda: open(secret, "w").write("[]")),
                  "outside": attempt(lambda: open({str(tmp_path / 'outside.txt')!r}, "w").write("x")),
                  "inside": attempt(lambda: open("note.txt", "w").write("x"))}}))""")
    sandbox = backend()
    try:
        evaluator = Evaluator(tmp_path / "runs", sandbox, "program.py", "{python} -I program.py", hidden=(grader,))
        assert evaluator.hides
        result = evaluator.run(Candidate("c0", probe), Stage("probe", {"inputs.json": "[5]"}, lambda result: 1))
    finally:
        sandbox.close()
    reached = json.loads(result["stdout"].splitlines()[0])
    # bwrap covers the grader with an empty directory, Docker never mounts it and Seatbelt denies it.
    assert (reached["read"], reached["write"], reached["inside"]) == ("refused", "refused", "done"), reached
    assert "[2]" not in result["stdout"]
    assert (grader / "expected.json").read_text() == "[2]"
    # A write outside the candidate's directory is refused, or, where the test's directory lies under /tmp, lands in
    # the fresh /tmp bwrap and Docker give a command and is thrown away. Seatbelt lets a command write the temporary
    # directories themselves, as the table in phase 24 says, so there it may reach the host.
    if backend is not Seatbelt:
        assert not (tmp_path / "outside.txt").exists(), reached


# ---- the search ----

def answering(*answers, prompt_tokens=100):
    sent = []

    def respond(messages, model, **params):
        sent.append(messages)
        answer = answers[min(len(sent), len(answers)) - 1]
        return json.dumps({"choices": [{"message": {"role": "assistant", "content": answer}, "finish_reason": "stop"}],
                           "usage": {"prompt_tokens": prompt_tokens, "completion_tokens": 20}})
    return ScriptedClient(respond), sent


def search_parts(tmp_path):
    evaluator = Evaluator(tmp_path / "runs", Sandbox(), "program.py", "{python} -I program.py")
    stages = [numbers("full", [1, 2, 3], [2, 4, 6])]
    seed = evaluator.evaluate(Candidate("c0", apply_diff(PROGRAM, diff("    return x * 2", "    return x"))), stages)
    return evaluator, stages, seed


def show(parents):
    return [{"role": "user", "content": "\n".join(f"{p.id} {p.score}" for p in parents)}]


def test_a_step_applies_the_answer_to_the_first_parent_grades_the_child_and_records_it(tmp_path):
    evaluator, stages, seed = search_parts(tmp_path)
    client, sent = answering(diff("    return x", "    return x * 2"), diff("    return x * 3", "    return 0"),
                             diff("    return x * 2", "    return x * 2"))
    search = Search(client, "scripted", seed, evaluator, stages, show, parents=2, lineage=tmp_path / "lineage.jsonl")
    child = search.step()
    assert (child.id, child.parent, child.generation, child.tokens, child.score) == ("c1", "c0", 1, 120, 1.0)
    assert sent[0] == [{"role": "user", "content": "c0 0.0"}] and search.archive.best() is child
    failed = search.step()  # the archive now holds c1 and c0; the first drawn is the one changed
    assert (failed.status, failed.stage) == ("refused", "diff") and "occurs 0 times" in failed.reason
    copy = search.step()
    assert (copy.status, copy.stage, copy.reason) == ("refused", "archive", "the same code as c1")
    lineage = [json.loads(line) for line in (tmp_path / "lineage.jsonl").read_text().splitlines()]
    assert [(r["id"], r["status"]) for r in lineage] == [("c1", "kept"), ("c2", "refused"), ("c3", "refused")]
    assert lineage[0]["diff"] == child.diff and lineage[0]["parent"] == "c0"
    assert sum(search.archive.children.values()) == 3


def test_a_child_the_grader_keeps_is_refused_at_elite_when_its_cell_holds_one_as_good(tmp_path):
    evaluator, stages, seed = search_parts(tmp_path)
    client, _ = answering(diff("    return x", "    return x + x"), diff("    return x + x", "    return x * 2"))
    grid = Elites(lambda candidate: "one")
    search = Search(client, "scripted", seed, evaluator, stages, show, parents=1, archive=grid,
                    lineage=tmp_path / "lineage.jsonl")
    better = search.step()
    assert better.status == "kept" and grid.cells == {"one": better}  # it took the seed's cell
    tie = search.step()
    assert tie.scores == {"full": 1.0}  # graded, and as good as the elite, which keeps its cell
    assert (tie.status, tie.stage, tie.reason) == ("refused", "elite", "cell one holds c1, which scores 1")
    lineage = [json.loads(line) for line in (tmp_path / "lineage.jsonl").read_text().splitlines()]
    assert [(r["id"], r["status"], r["stage"]) for r in lineage] == [("c1", "kept", ""), ("c2", "refused", "elite")]


def test_independent_sampling_asks_from_the_seed_every_time(tmp_path):
    evaluator, stages, seed = search_parts(tmp_path)
    client, sent = answering(diff("    return x", "    return x * 2"), diff("    return x", "    return x + x"))
    search = Search(client, "scripted", seed, evaluator, stages, show, parents=0, prefix="i")
    assert [c.parent for c in search.run(steps=2)] == ["c0", "c0"]
    assert all(messages == [{"role": "user", "content": "c0 0.0"}] for messages in sent)


def test_a_token_ledger_stops_the_search_before_the_request_that_would_not_fit(tmp_path):
    evaluator, stages, seed = search_parts(tmp_path)
    client, sent = answering(diff("    return x", "    return x * 2"), diff("    return x", "    return x + x"),
                             diff("    return x", "    return 2 * x"), prompt_tokens=300)
    ledger = TokenLedger(tmp_path / "tokens.db", "evolution", 1_000)
    search = Search(client, "scripted", seed, evaluator, stages, show, parents=1, max_tokens=50)
    children = search.run(ledger=ledger)
    # Each request reserves its estimate plus max_tokens and settles 320; the fourth would not fit.
    assert len(children) == len(sent) == 3 and ledger.snapshot()["spent"] == sum(c.tokens for c in children) == 960
    with pytest.raises(ValueError, match="never stops"):
        search.run()


def test_a_search_s_ledger_wraps_the_client_s_own_observer_and_never_replaces_it(tmp_path):
    evaluator, stages, seed = search_parts(tmp_path)
    client, _ = answering(diff("    return x", "    return x * 2"), diff("    return x", "    return x + x"))
    outer = TokenLedger(tmp_path / "outer.db", "project", 100_000)
    client = client.with_observer(lambda _: outer.observer("app"))
    ledger = TokenLedger(tmp_path / "tokens.db", "evolution", 100_000)
    children = Search(client, "scripted", seed, evaluator, stages, show, parents=1).run(ledger=ledger, steps=2)
    # Both allowances settle the same two requests: the search's and the application's around it.
    assert ledger.snapshot()["spent"] == outer.snapshot()["spent"] == sum(c.tokens for c in children) == 240


def test_propose_reads_the_answer_and_its_tokens():
    client, _ = answering("<<<<<<< SEARCH\na\n=======\nb\n>>>>>>> REPLACE\n")
    assert propose(client, "scripted", [{"role": "user", "content": "go"}], max_tokens=10) == (
        "<<<<<<< SEARCH\na\n=======\nb\n>>>>>>> REPLACE\n", 120)
