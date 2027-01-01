"""Improving the proposer: the proposer kept writes the next, from one start, and the exam it never reads decides."""

import json

import pytest

from agent import Agent, AgentError, APIConnectionError, ScriptedClient
from agent.ext.evaluation.evals import EvalTask
from agent.ext.improve.optimize import REFLECT, optimize
from agent.ext.improve.proposer import improve_proposer


def task(name, answer):
    return EvalTask(name, 1, f"say {name}", ({"type": "equals", "value": answer},), max_turns=2)


SEARCH, HELD_OUT = [task("a", "A"), task("b", "B")], [task("c", "C")]
EXAM = [task("x", "X"), task("y", "Y")]


def reply(content):
    return json.dumps({"choices": [{"message": {"role": "assistant", "content": content}, "finish_reason": "stop"}]})


def fixture(task, trial):
    """Answer a task by the rule `name=answer` the system prompt holds for it, or '?' without one."""
    def respond(messages, **kwargs):
        rules = dict(line.split("=") for line in messages[0]["content"].splitlines() if "=" in line)
        return reply(rules.get(messages[-1]["content"].removeprefix("say "), "?"))
    return respond


def model(next_instructions, asked=None):
    """A proposer that writes `a=A` and the rules its own instructions name after "add:", and whose instructions
    become, in turn, each of `next_instructions`; an exception there is raised. `asked` keeps the instructions and
    the request of every call."""
    written = iter(next_instructions)

    def respond(messages, **kwargs):
        own, request = messages[0]["content"], json.loads(messages[-1]["content"])
        if asked is not None:
            asked.append((own, request))
        if "instructions" in request:
            if isinstance(text := next(written), Exception):
                raise text
            return reply(text)
        return reply("\n".join(filter(None, [request["system_prompt"], "a=A", *own.split("add:")[1:]])))
    return ScriptedClient(respond)


def agent(prompt="c=C"):
    return Agent(model="offline", system_prompt=prompt, compact_at=None)


def lossy(lost):
    """The fixture above, with the connection lost on each trial `lost(task, prompt)` names."""
    def build(task, trial):
        def respond(messages, **kwargs):
            if lost(task, messages[0]["content"]):
                raise APIConnectionError("connection lost")
            return fixture(task, trial)(messages, **kwargs)
        return respond
    return build


def improve(client, **options):
    options = {"instructions": "zero", "generations": 2, "rounds": 1, "fixture": fixture, "client": client, **options}
    return improve_proposer(options.pop("agent", agent()), SEARCH, HELD_OUT, options.pop("exam", EXAM), **options)


def test_the_proposer_that_was_kept_writes_the_next_one():
    asked = []
    proposers = improve(model(["one add:x=X", "two add:x=X\ny=Y"], asked))
    assert [(p.id, p.parent, p.instructions, p.exam, p.accepted) for p in proposers] == [
        (0, None, "zero", 0.0, True), (1, 0, "one add:x=X", 0.5, True), (2, 1, "two add:x=X\ny=Y", 1.0, True)]
    assert [p.reason for p in proposers] == ["the starting instructions", "exam 0.00 → 0.50 rose",
                                             "exam 0.50 → 1.00 rose"]
    # Each rewrite of the instructions is asked for under the instructions of the proposer that was kept.
    assert [own for own, request in asked if "instructions" in request] == ["zero", "one add:x=X"]


def test_a_proposer_whose_agent_does_no_better_is_refused_and_writes_nothing():
    asked = []
    proposers = improve(model(["one add:x=X", "two", "three add:x=X\ny=Y"], asked), generations=3)
    assert [(p.parent, p.accepted) for p in proposers] == [(None, True), (0, True), (1, False), (1, True)]
    assert proposers[2].reason == "exam 0.50 → 0.00 did not rise"
    assert [own for own, request in asked if "instructions" in request] == ["zero", "one add:x=X", "one add:x=X"]


def test_a_tie_is_refused():
    proposers = improve(model(["one add:x=X", "two add:y=Y"]))
    assert [(p.exam, p.accepted) for p in proposers] == [(0.0, True), (0.5, True), (0.5, False)]


def test_an_exam_that_lost_a_task_is_no_score_and_refuses_the_proposer():
    # Proposer 1 would pass x, and y is lost: 1 of 1 scored tasks must not beat proposer 0's 1 of 2.
    proposers = improve(model(["one add:x=X\nn=1"]), instructions="zero add:x=X", generations=1,
                        fixture=lossy(lambda task, prompt: task.id == "y" and "n=1" in prompt))
    assert [(p.exam, p.accepted, p.reason) for p in proposers] == [
        (0.5, True, "the starting instructions"), (None, False, "exam 0.50 → - did not rise")]


def test_a_first_exam_that_lost_a_task_raises_before_another_proposer_is_written():
    asked, worker = [], agent()
    with pytest.raises(AgentError, match="the first proposer's exam could not be scored"):
        improve(model(["one add:x=X"], asked), agent=worker, fixture=lossy(lambda task, prompt: task.id == "y"))
    assert ["instructions" in request for _, request in asked] == [False]  # its one rewrite of the agent's prompt
    assert worker.system_prompt == "c=C"


def test_a_failed_request_ends_that_proposer_and_keeps_the_ones_before_it():
    lost = APIConnectionError("connection lost")
    proposers = improve(model(["one add:x=X", lost, "", "four add:x=X\ny=Y"]), generations=4)
    assert [(p.parent, p.accepted) for p in proposers] == [(None, True), (0, True), (1, False), (1, False), (1, True)]
    assert [p.reason for p in proposers[2:4]] == ["APIConnectionError: connection lost",
                                                  "AgentError: model stopped without final answer text"]


def test_every_proposer_starts_from_the_same_agent_whose_prompt_is_put_back():
    asked, worker = [], agent()
    proposers = improve(model(["one add:x=X", "two add:x=X\ny=Y"], asked), agent=worker)
    assert [request["system_prompt"] for _, request in asked if "system_prompt" in request] == ["c=C"] * 3
    assert [p.prompt for p in proposers] == ["c=C\na=A", "c=C\na=A\nx=X", "c=C\na=A\nx=X\ny=Y"]
    assert worker.system_prompt == "c=C"


def test_the_prompt_is_put_back_when_an_exam_trial_raises():
    def broken(task, trial):
        if task.id == "x":
            raise RuntimeError("a bug in the fixture")
        return fixture(task, trial)
    worker = agent()
    with pytest.raises(RuntimeError):
        improve(model([]), agent=worker, fixture=broken)
    assert worker.system_prompt == "c=C"


def test_every_trial_is_prepared_so_state_an_agent_keeps_does_not_reach_the_next_proposer():
    saved = set()  # what the agent's tools keep between runs: an exam task it has seen once it can answer

    def remembering(task, trial):
        def respond(messages, **kwargs):
            known = task.id in saved
            saved.add(task.id)
            return reply(task.id.upper() if known else "?")
        return respond
    # Left alone, what the first proposer's agent remembers looks like the second one's skill.
    assert improve(model(["one"]), generations=1, fixture=remembering)[1].accepted
    proposers = improve(model(["one"]), generations=1, fixture=remembering, prepare=lambda task, trial: saved.clear())
    assert [(p.exam, p.accepted) for p in proposers] == [(0.0, True), (0.0, False)]


def test_a_proposer_reads_its_own_rewrites_and_never_an_exam_task():
    asked = []
    improve(model(["one add:x=X", "two"], asked))
    first = next(request for _, request in asked if "instructions" in request)
    assert first["instructions"] == "zero"
    assert first["rewrites"] == [{"prompt": "c=C\na=A", "kept": True,
                                  "reason": "search 0.00 → 0.50 rose; held-out 1.00 → 1.00 did not fall"}]
    assert "say x" not in json.dumps([request for _, request in asked])


def test_a_proposer_is_shown_the_instructions_it_wrote_that_were_not_kept():
    asked = []
    improve(model(["one add:x=X", "two", " ", "three", "four"], asked), generations=5)
    assert [request["not_kept"] for _, request in asked if "instructions" in request] == [
        [], [], ["two"], ["two"], ["two", "three"]]


def test_blank_or_repeated_instructions_are_refused_without_a_trial():
    asked = []
    proposers = improve(model([" \n", "zero", "one", "one"], asked), generations=4, instructions="zero\n")
    assert [(p.instructions, p.reason, p.rewrites) for p in proposers if p.exam is None] == [
        (text, "no new instructions were written", []) for text in ("", "zero", "one")]
    assert sum("system_prompt" in request for _, request in asked) == 2  # only proposers 0 and 3 worked on the agent


def test_an_exam_that_is_empty_or_holds_a_task_of_a_split_is_an_error():
    with pytest.raises(ValueError, match="tasks in the exam and in a split: a, c"):
        improve(model([]), exam=[*SEARCH[:1], *HELD_OUT, *EXAM])
    with pytest.raises(ValueError, match="the exam needs at least one task"):
        improve(model([]), exam=[])
    with pytest.raises(ValueError, match="generations must be a positive integer"):
        improve(model([]), generations=0)


def test_the_splits_may_be_iterators_and_trials_reach_the_exam():
    seen = []

    def counting(task, trial):
        seen.append((task.id, trial))
        return fixture(task, trial)
    proposers = improve_proposer(agent(), iter(SEARCH), iter(HELD_OUT), iter(EXAM), instructions="zero", generations=1,
                                rounds=1, trials=2, fixture=counting, client=model(["one"]))
    assert proposers[0].rewrites[0].reason.endswith("held-out 1.00 → 1.00 did not fall")
    assert seen[-4:] == [("x", 1), ("x", 2), ("y", 1), ("y", 2)]


def test_by_default_proposer_0_is_the_request_of_optimize_and_the_agents_client_writes(tmp_path):
    asked, worker = [], agent()
    worker.client = model(["one add:x=X"], asked)
    proposers = improve_proposer(worker, SEARCH, HELD_OUT, EXAM, generations=1, rounds=1, fixture=fixture)
    assert proposers[0].instructions == REFLECT and proposers[1].accepted
    optimize(worker, SEARCH, HELD_OUT, lineage=tmp_path / "lineage.jsonl", rounds=1, fixture=fixture)
    assert asked[0][0] == asked[-1][0] == REFLECT


def test_optimize_writes_each_rewrite_from_the_instructions_it_is_given(tmp_path):
    asked = []
    optimize(agent(), SEARCH, HELD_OUT, lineage=tmp_path / "lineage.jsonl", rounds=1, fixture=fixture,
             client=model([], asked), instructions="mine add:b=B")
    assert [own for own, _ in asked] == ["mine add:b=B"]
