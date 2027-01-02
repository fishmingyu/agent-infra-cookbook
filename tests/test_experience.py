"""Skills from experience: drafting only from verified successes, and admission by held-out replay and approval."""

import json

import pytest

from agent import Agent, APIConnectionError, ScriptedClient
from agent.ext.evaluation.evals import EvalTask, Trial
from agent.ext.improve.experience import admit, draft_skill, installed
from agent.ext.scale.skills import Catalog, Skill


def reply(content=None, calls=()):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = [{"id": f"call-{i}", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
    return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}]})


def drafter(text, requests=None):
    def respond(messages, **kwargs):
        if requests is not None:
            requests.append(json.loads(messages[-1]["content"]))
        return reply(text)
    return ScriptedClient(respond)


SKILL = "---\nname: {name}\ndescription: {about}\n---\nAnswer Y.\n"


def trial(outcome="passed", environment=None):
    return Trial("t", 1, 1, outcome, answer="Saved.", environment=environment,
                 messages=[{"role": "system", "content": "rules"}, {"role": "user", "content": "save it"}])


def saved(record):
    """The application's grader: the folder must hold the report."""
    return [] if record.environment.get("saved") else ["no report"]


def test_only_a_passed_trial_whose_environment_the_grader_confirms_is_drafted_from(tmp_path):
    requests = []
    client = drafter(SKILL.format(name="saver", about="Save a file."), requests)
    assert draft_skill(trial("failed", {"saved": False}), tmp_path, grade=saved, model="m", client=client) is None
    assert draft_skill(trial("passed", None), tmp_path, grade=saved, model="m", client=client) is None  # the answer alone
    # Observed but not graded when it ran: the grader passed here reads the folder, and it holds nothing.
    assert draft_skill(trial("passed", {"saved": False}), tmp_path, grade=saved, model="m", client=client) is None
    assert requests == []
    skill = draft_skill(trial("passed", {"saved": True}), tmp_path, grade=saved, model="m", client=client)
    assert (skill.name, skill.description, skill.directory) == ("saver", "Save a file.", (tmp_path / "saver").resolve())
    assert requests[0]["environment"] == {"saved": True}
    assert [m["role"] for m in requests[0]["messages"]] == ["user"]  # the run's own system prompt is left out


def test_a_draft_that_is_not_a_skill_is_too_large_or_is_staged_already_leaves_nothing_behind(tmp_path):
    def draft(text):
        return draft_skill(trial(environment={"saved": True}), tmp_path, grade=saved, model="m", client=drafter(text))
    with pytest.raises(ValueError, match="no valid name"):
        draft("Just do it.")
    with pytest.raises(ValueError, match="description"):
        draft("---\nname: bare\n---\nSteps.\n")
    with pytest.raises(ValueError, match="text limit"):
        draft(SKILL.format(name="huge", about="Big.") + "x" * 100_000)
    assert list(tmp_path.iterdir()) == []
    draft(SKILL.format(name="saver", about="Save."))
    with pytest.raises(ValueError, match="already staged"):
        draft(SKILL.format(name="saver", about="x"))


def staged(folder, name, about="Answer yes."):
    (folder / name).mkdir(parents=True)
    (folder / name / "SKILL.md").write_text(SKILL.format(name=name, about=about))
    return Skill.load(folder / name)


def fixture(task, trial):
    """Read a listed skill whose name the task mentions, then answer Y if a skill said so, and N otherwise."""
    def respond(messages, **kwargs):
        system, asked = messages[0]["content"], messages[1]["content"]
        read = [m for m in messages if m["role"] == "tool"]
        names = [line[2:].split(":")[0] for line in system.splitlines() if line.startswith("- ")]
        wanted = [name for name in names if name in asked]
        if wanted and not read:
            return reply(calls=[("read_skill", {"name": wanted[0]})])
        return reply("Y" if read and "Answer Y." in json.loads(read[0]["content"])["text"] else "N")
    return respond


def build(skills):
    catalog = Catalog([], skills)
    return Agent(model="offline", system_prompt="Answer.", tools=catalog.tools(), hooks=[catalog.hook()],
                 compact_at=None)


# The "please" skill helps the first task and leaves the second; the "yes" skill is read on both and breaks it.
HELD_OUT = [EvalTask("asked", 1, "yes please", ({"type": "equals", "value": "Y"},)),
            EvalTask("other", 1, "yes or no", ({"type": "equals", "value": "N"},))]


def test_a_skill_no_held_out_task_does_worse_with_is_admitted_once_approved(tmp_path):
    staging, root, asked = tmp_path / "staging", tmp_path / "skills", []
    skill = staged(staging, "please")
    admission = admit(skill, root, build, HELD_OUT, approve=lambda call: asked.append(call) or True, fixture=fixture)
    assert (admission.admitted, admission.before, admission.after) == (True, {"asked": 0.0, "other": 1.0},
                                                                        {"asked": 1.0, "other": 1.0})
    call = asked[0]
    assert call["function"]["name"] == "admit_skill"
    # The person is shown what they admit: the instructions themselves, and what the replays found.
    assert json.loads(call["function"]["arguments"]) == {"name": "please", "text": SKILL.format(name="please",
                                                                                                about="Answer yes."),
                                                         "held_out": {"asked": [0.0, 1.0], "other": [1.0, 1.0]}}
    assert [s.name for s in installed(root)] == ["please"] and list(staging.iterdir()) == []


def test_a_skill_that_makes_a_held_out_task_worse_is_refused_before_anyone_is_asked(tmp_path):
    staging, root = tmp_path / "staging", tmp_path / "skills"
    skill = staged(staging, "yes")
    asked = []
    admission = admit(skill, root, build, HELD_OUT, approve=lambda call: asked.append(call) or True, fixture=fixture)
    assert (admission.admitted, admission.reason) == (False, "held-out tasks did worse with it: other")
    assert admission.after == {"asked": 1.0, "other": 0.0}
    assert asked == [] and installed(root) == [] and (staging / "yes" / "SKILL.md").exists()


def test_the_replay_runs_with_the_skills_already_admitted(tmp_path):
    root = tmp_path / "skills"
    admit(staged(tmp_path / "staging", "please"), root, build, HELD_OUT, approve=lambda call: True, fixture=fixture)
    later = admit(staged(tmp_path / "staging", "never", about="Unused."), root, build, HELD_OUT,
                  approve=lambda call: True, fixture=fixture)
    assert later.before == {"asked": 1.0, "other": 1.0}  # please is in the catalog for both replays
    assert [s.name for s in installed(root)] == ["never", "please"]


def test_without_approval_the_skill_stays_in_staging(tmp_path):
    staging, root = tmp_path / "staging", tmp_path / "skills"
    skill = staged(staging, "please")
    refused = admit(skill, root, build, HELD_OUT, approve=lambda call: "not this week", fixture=fixture)
    assert (refused.admitted, refused.reason) == (False, "not approved: not this week")
    nobody = admit(skill, root, build, HELD_OUT, approve=None, fixture=fixture)
    assert nobody.reason == "not approved: this call needs approval, and no one can approve calls in this run"
    assert installed(root) == [] and (staging / "please").exists()


def test_a_held_out_task_that_cannot_be_scored_with_the_draft_refuses_it(tmp_path):
    def broken(task, trial):
        clean = fixture(task, trial)

        def respond(messages, **kwargs):
            if any(m["role"] == "tool" for m in messages):
                raise APIConnectionError("lost")
            return clean(messages, **kwargs)
        return respond
    admission = admit(staged(tmp_path / "staging", "please"), tmp_path / "skills", build, HELD_OUT,
                      approve=lambda call: True, fixture=broken)
    assert (admission.admitted, admission.after["asked"]) == (False, None)
    assert admission.reason == "held-out tasks could not be scored: asked"


def test_a_held_out_task_that_could_not_be_scored_without_the_draft_refuses_it_too(tmp_path):
    # The draft breaks this task. The run without it loses its connection, so nothing would show that the task passed.
    lost = iter([True])

    def flaky(task, trial):
        def respond(messages, **kwargs):
            if task.id == "other" and next(lost, False):
                raise APIConnectionError("lost")
            return fixture(task, trial)(messages, **kwargs)
        return respond
    asked = []
    admission = admit(staged(tmp_path / "staging", "yes"), tmp_path / "skills", build, HELD_OUT,
                      approve=lambda call: asked.append(call) or True, fixture=flaky)
    assert (admission.before["other"], admission.after["other"]) == (None, 0.0)
    assert (admission.admitted, admission.reason) == (False, "held-out tasks could not be scored: other")
    assert asked == [] and installed(tmp_path / "skills") == []


def test_a_name_already_admitted_is_refused(tmp_path):
    root = tmp_path / "skills"
    staged(root, "please")
    admission = admit(staged(tmp_path / "staging", "please"), root, build, HELD_OUT, approve=lambda call: True,
                      fixture=fixture)
    assert (admission.admitted, admission.reason) == (False, "please is already admitted")
    assert installed(tmp_path / "nothing") == []


def test_a_name_admitted_while_the_person_reads_is_not_overwritten(tmp_path):
    root, staging = tmp_path / "skills", tmp_path / "staging"

    def meanwhile(call):
        staged(root, "please", about="Admitted elsewhere.")
        return True
    admission = admit(staged(staging, "please"), root, build, HELD_OUT, approve=meanwhile, fixture=fixture)
    assert (admission.admitted, admission.reason) == (False, "please is already admitted")
    assert [s.description for s in installed(root)] == ["Admitted elsewhere."] and (staging / "please").exists()


def test_admission_with_no_held_out_task_would_check_nothing_and_is_refused(tmp_path):
    with pytest.raises(ValueError, match="held-out"):
        admit(staged(tmp_path / "staging", "please"), tmp_path / "skills", build, [], approve=lambda call: True)
