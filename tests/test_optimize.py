"""Prompt optimization: the gate on both splits, the lineage, and what the reflection may read."""

import json
import math

import pytest

from agent import Agent, APIConnectionError, ScriptedClient
from agent.ext.evaluation.evals import EvalTask
from agent.ext.improve.optimize import Candidate, optimize, read_lineage, rose


def task(name, answer):
    return EvalTask(name, 1, f"say {name}", ({"type": "equals", "value": answer},), max_turns=2)


SEARCH = [task("a", "A"), task("b", "B")]
HELD_OUT = [task("c", "C")]


def fixture(task, trial):
    """Answer a task by the rule `name=answer` the system prompt holds for it, or '?' without one."""
    def respond(messages, **kwargs):
        rules = dict(line.split("=") for line in messages[0]["content"].splitlines() if "=" in line)
        content = rules.get(messages[-1]["content"].removeprefix("say "), "?")
        return json.dumps({"choices": [{"message": {"role": "assistant", "content": content},
                                        "finish_reason": "stop"}]})
    return respond


def proposer(*proposals, requests=None):
    """A reflection client that proposes these prompts in turn, keeping each request it is sent."""
    proposals = iter(proposals)

    def respond(messages, **kwargs):
        if requests is not None:
            requests.append(json.loads(messages[-1]["content"]))
        return json.dumps({"choices": [{"message": {"role": "assistant", "content": next(proposals)},
                                        "finish_reason": "stop"}]})
    return ScriptedClient(respond)


def agent(prompt):
    return Agent(model="offline", system_prompt=prompt, compact_at=None)


def test_a_candidate_is_kept_only_when_search_rises_and_held_out_does_not_fall(tmp_path):
    lineage = tmp_path / "lineage.jsonl"
    # Dropping c's rule passes both search tasks and fails the held-out one; keeping it passes one more search task.
    best = optimize(agent("c=C"), SEARCH, HELD_OUT, lineage=lineage, rounds=3, fixture=fixture,
                    client=proposer("a=A\nb=B", "c=C\na=A", "c=C\na=A"))
    start, overfit, kept, *rest = read_lineage(lineage)
    assert (start.search, start.held_out, start.accepted) == (0.0, 1.0, True)
    assert (overfit.search, overfit.held_out, overfit.accepted) == (1.0, 0.0, False)
    assert overfit.reason == "search 0.00 → 1.00 rose; held-out 1.00 → 0.00 fell"
    assert (kept.search, kept.held_out, kept.accepted, kept.parent) == (0.5, 1.0, True, 0)
    assert kept.scores == {"search": {"a": 1.0, "b": 0.0}, "held_out": {"c": 1.0}}
    assert best == kept
    # The third proposal repeats the current prompt: it is recorded, not evaluated, and not kept.
    assert [(c.prompt, c.search, c.accepted) for c in rest] == [("c=C\na=A", None, False)]


def test_a_candidate_whose_search_rate_does_not_rise_is_rejected(tmp_path):
    lineage = tmp_path / "lineage.jsonl"
    best = optimize(agent("a=A"), SEARCH, HELD_OUT, lineage=lineage, rounds=1, fixture=fixture,
                    client=proposer("b=B"))
    assert best.id == 0
    assert read_lineage(lineage)[1].reason == "search 0.50 → 0.50 did not rise"


def test_a_rate_rose_only_past_the_last_bit_and_when_both_were_scored():
    assert rose(0.5, 0.49) and not rose(0.5, 0.5) and not rose(None, 0.0) and not rose(0.5, None)
    assert not rose(math.nextafter(0.5, 1), 0.5)  # means of equal counts can be one bit apart


def test_a_prompt_with_a_line_separator_comes_back_whole_from_the_lineage(tmp_path):
    lineage = tmp_path / "lineage.jsonl"
    optimize(agent("c=C"), SEARCH, HELD_OUT, lineage=lineage, rounds=1, fixture=fixture,
             client=proposer("c=C\na=A\u2028\x85\u2029x"))
    assert [candidate.prompt for candidate in read_lineage(lineage)] == ["c=C", "c=C\na=A\u2028\x85\u2029x"]


def test_every_candidate_is_a_line_of_the_lineage_and_a_second_run_numbers_after_the_first(tmp_path):
    lineage = tmp_path / "lineage.jsonl"
    optimize(agent(""), SEARCH, HELD_OUT, lineage=lineage, rounds=1, fixture=fixture, client=proposer("a=A"))
    optimize(agent("a=A"), SEARCH, HELD_OUT, lineage=lineage, rounds=1, fixture=fixture, client=proposer("x=X"))
    lines = lineage.read_text().splitlines()
    assert [json.loads(line)["id"] for line in lines] == [0, 1, 2, 3]
    assert [(c.parent, c.accepted) for c in read_lineage(lineage)] == [(None, True), (0, True), (None, True),
                                                                        (2, False)]
    assert read_lineage(tmp_path / "missing.jsonl") == []
    assert isinstance(read_lineage(lineage)[0], Candidate)


def test_the_reflection_reads_the_failed_search_trials_and_never_a_held_out_task(tmp_path):
    requests = []
    optimize(agent(""), SEARCH, [task("secret", "S")], lineage=tmp_path / "l.jsonl", rounds=2, fixture=fixture,
             client=proposer("a=A", "a=A\nb=B", requests=requests))
    first = requests[0]
    assert first["system_prompt"] == "" and first["not_kept"] == []
    assert [(f["task"], f["outcome"], f["answer"], f["failed_checks"], f["checks"]) for f in first["failed"]] == [
        ("a", "failed", "?", ["equals 'A'"], ["equals 'A'"]), ("b", "failed", "?", ["equals 'B'"], ["equals 'B'"])]
    assert all(m["role"] != "system" for f in first["failed"] for m in f["messages"])
    assert [f["task"] for f in requests[1]["failed"]] == ["b"]
    assert "secret" not in json.dumps(requests)


def test_a_rejected_proposal_is_named_to_the_next_reflection(tmp_path):
    requests = []
    optimize(agent("c=C"), SEARCH, HELD_OUT, lineage=tmp_path / "l.jsonl", rounds=2, fixture=fixture,
             client=proposer("a=A\nb=B", "c=C\na=A", requests=requests))
    assert requests[1]["not_kept"] == ["a=A\nb=B"]


def test_the_loop_stops_once_no_search_task_fails(tmp_path):
    requests = []
    best = optimize(agent("a=A\nb=B"), SEARCH, HELD_OUT, lineage=tmp_path / "l.jsonl", rounds=3, fixture=fixture,
                    client=proposer(requests=requests))
    assert requests == [] and best.id == 0 and len(read_lineage(tmp_path / "l.jsonl")) == 1


def test_without_a_held_out_split_the_search_split_decides_alone(tmp_path):
    best = optimize(agent(""), SEARCH, [], lineage=tmp_path / "l.jsonl", rounds=1, fixture=fixture,
                    client=proposer("a=A"))
    assert (best.id, best.held_out, best.reason) == (1, None, "search 0.00 → 0.50 rose; no held-out split")


def test_the_agent_keeps_its_own_prompt_even_when_a_trial_fails_to_run(tmp_path):
    ask = agent("start")
    optimize(ask, SEARCH, HELD_OUT, lineage=tmp_path / "l.jsonl", rounds=1, fixture=fixture, client=proposer("a=A"))
    assert ask.system_prompt == "start"

    def broken(task, trial):
        raise RuntimeError("fixture bug")
    with pytest.raises(RuntimeError):
        optimize(ask, SEARCH, HELD_OUT, lineage=tmp_path / "m.jsonl", fixture=broken, client=proposer())
    assert ask.system_prompt == "start"


def test_a_candidate_that_leaves_a_task_unscored_is_rejected_even_if_the_means_look_better(tmp_path):
    # Under the proposal, the held-out task d loses its connection: dropped from the mean, it would hide a fall.
    def flaky(task, trial):
        clean = fixture(task, trial)

        def respond(messages, **kwargs):
            if task.id == "d" and "a=A" in messages[0]["content"]:
                raise APIConnectionError("lost")
            return clean(messages, **kwargs)
        return respond
    held_out = [task("c", "C"), task("d", "D")]
    best = optimize(agent("c=C\nd=D"), SEARCH, held_out, lineage=tmp_path / "l.jsonl", rounds=1, fixture=flaky,
                    client=proposer("c=C\nd=D\na=A"))
    rejected = read_lineage(tmp_path / "l.jsonl")[1]
    assert (best.id, rejected.held_out, rejected.scores["held_out"]) == (0, 1.0, {"c": 1.0, "d": None})
    assert (rejected.accepted, rejected.reason) == (False, "not every task could be scored: d")


def test_nothing_is_kept_over_a_prompt_whose_held_out_tasks_were_never_scored(tmp_path):
    # The starting prompt's held-out trial loses its connection, so nobody can say whether the task got worse.
    def flaky(task, trial):
        def respond(messages, **kwargs):
            if task.id == "c" and "a=A" not in messages[0]["content"]:
                raise APIConnectionError("lost")
            return fixture(task, trial)(messages, **kwargs)
        return respond
    best = optimize(agent("b=B"), SEARCH, HELD_OUT, lineage=tmp_path / "l.jsonl", rounds=1, fixture=flaky,
                    client=proposer("a=A\nb=B\nc=C"))
    start, candidate = read_lineage(tmp_path / "l.jsonl")
    assert (best.id, start.held_out, candidate.search, candidate.held_out) == (0, None, 1.0, 1.0)
    assert not candidate.accepted


def losing_a(times):
    """The fixture above, with the connection lost on the first `times` trials of task a."""
    left = [times]

    def build(task, trial):
        def respond(messages, **kwargs):
            if task.id == "a" and left[0]:
                left[0] -= 1
                raise APIConnectionError("lost")
            return fixture(task, trial)(messages, **kwargs)
        return respond
    return build


def test_a_task_that_lost_its_connection_runs_again_before_the_prompt_is_compared(tmp_path):
    # The starting prompt passes a and fails b. With a's lost trial left out, its rate would read 0 of 1, and a rewrite
    # that changes nothing would seem to raise it.
    best = optimize(agent("a=A"), SEARCH, [], lineage=tmp_path / "l.jsonl", rounds=2, fixture=losing_a(1),
                    client=proposer("a=A\nx=X", "a=A\nb=B"))
    start, same, better = read_lineage(tmp_path / "l.jsonl")
    assert start.scores["search"] == {"a": 1.0, "b": 0.0}
    assert (same.accepted, same.reason) == (False, "search 0.50 → 0.50 did not rise")
    assert best == better and better.reason == "search 0.50 → 1.00 rose; no held-out split"


def test_nothing_is_kept_over_a_prompt_with_a_task_that_could_not_be_scored(tmp_path):
    best = optimize(agent("a=A"), SEARCH, [], lineage=tmp_path / "l.jsonl", rounds=1, fixture=losing_a(2),
                    client=proposer("a=A\nx=X"))
    start, candidate = read_lineage(tmp_path / "l.jsonl")
    assert best == start and start.scores["search"] == {"a": None, "b": 0.0}
    assert candidate.scores["search"] == {"a": 1.0, "b": 0.0}
    assert (candidate.accepted, candidate.reason) == (False, "the current prompt has no score for: a")


def test_ids_continue_after_the_highest_in_the_lineage(tmp_path):
    lineage = tmp_path / "l.jsonl"
    optimize(agent(""), SEARCH, HELD_OUT, lineage=lineage, rounds=2, fixture=fixture, client=proposer("a=A", "x=X"))
    lines = lineage.read_text().splitlines()
    lineage.write_text("\n".join([lines[0], lines[2]]) + "\n")  # a line removed by hand
    best = optimize(agent("a=A"), SEARCH, HELD_OUT, lineage=lineage, rounds=1, fixture=fixture, client=proposer("x"))
    assert [c.id for c in read_lineage(lineage)] == [0, 2, 3, 4] and best.id == 3


def test_a_loop_that_would_do_nothing_or_has_nothing_to_tune_on_is_refused(tmp_path):
    with pytest.raises(ValueError, match="both splits: a"):
        optimize(agent(""), SEARCH, [task("a", "A")], lineage=tmp_path / "l.jsonl")
    with pytest.raises(ValueError, match="rounds"):
        optimize(agent(""), SEARCH, HELD_OUT, lineage=tmp_path / "l.jsonl", rounds=0)
    with pytest.raises(ValueError, match="search split"):
        optimize(agent(""), [], HELD_OUT, lineage=tmp_path / "l.jsonl")
    with pytest.raises(OSError):  # before any request is sent
        optimize(agent(""), SEARCH, HELD_OUT, lineage=tmp_path / "missing" / "l.jsonl", client=proposer())
