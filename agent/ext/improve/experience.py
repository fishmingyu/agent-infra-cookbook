"""Draft a skill from a verified success, and admit it only after held-out replays and a person's approval.

A draft is written into a staging directory that no Catalog reads. admit() replays held-out tasks without and
with it, refuses it on any task that does worse, then asks `approve` as a run asks before a tool that needs
approval; only then is it moved into the root that installed() reads for a Catalog. See
docs/phase23-prompts-and-skills.md.
"""

from dataclasses import dataclass, field
import json
from pathlib import Path
import re
import shutil
from typing import Callable, Iterable

from agent.ext.evaluation.evals import EvalTask, Trial, run_eval
from agent.ext.scale.skills import MAX_FILE, NAME, Skill
from agent.runtime import Agent
from agent.tools.registry import Tool, ToolRegistry

DRAFT = """You write a skill from a task an agent completed and a grader confirmed.
Reply with a SKILL.md file and nothing else: YAML frontmatter with a lowercase hyphenated `name` and a one-line
`description`, then numbered steps another run can follow. Leave out what only held for this one task."""


@dataclass(frozen=True)
class Admission:
    """What admit() decided for one draft: whether it is in the root now, why, and each held-out task's pass@1
    without the draft (`before`) and with it (`after`)."""

    name: str
    admitted: bool
    reason: str
    before: dict = field(default_factory=dict)
    after: dict = field(default_factory=dict)


def installed(root: str | Path) -> list[Skill]:
    """The admitted skills: every directory of `root` that holds a SKILL.md, by name. Pass them to a Catalog."""
    root = Path(root)
    if not root.is_dir():
        return []
    return [Skill.load(path) for path in sorted(root.iterdir()) if (path / "SKILL.md").is_file()]


def draft_skill(trial: Trial, staging: str | Path, *, grade: Callable[[Trial], list[str]], model: str,
                client) -> Skill | None:
    """Ask the model to write a skill from a trial, into `staging`, and return it loaded.

    Only a trial that passed, whose environment was observed and that `grade`, the application's grader of that
    environment, still passes is drafted from: a passing answer alone is the model's word. Any other returns
    None and sends nothing. The reply must be a SKILL.md whose name is not staged yet; one that is not raises
    ValueError and leaves nothing behind."""
    if trial.outcome != "passed" or trial.environment is None or grade(trial):
        return None
    run = {"task": trial.task, "answer": trial.answer, "environment": trial.environment,
           "messages": [message for message in trial.messages if message["role"] != "system"]}
    drafter = Agent(model=model, client=client, system_prompt=DRAFT, compact_at=None)
    text = (drafter.run(json.dumps(run, ensure_ascii=False, indent=1), max_turns=1).content or "").strip() + "\n"
    if len(text.encode("utf-8")) > MAX_FILE:
        raise ValueError("drafted skill exceeds the text limit")
    found = re.search(r"^name:\s*['\"]?([^'\"\s]+)", text, re.MULTILINE)
    if found is None or not NAME.fullmatch(found.group(1)):
        raise ValueError("drafted skill has no valid name")
    directory = Path(staging) / found.group(1)
    if directory.exists():
        raise ValueError(f"a skill named {found.group(1)} is already staged")
    directory.mkdir(parents=True)
    try:
        (directory / "SKILL.md").write_text(text, encoding="utf-8")
        return Skill.load(directory)
    except BaseException:
        shutil.rmtree(directory)
        raise


def admit(skill: Skill, root: str | Path, build: Callable[[list[Skill]], Agent], held_out: Iterable[EvalTask], *,
          approve: Callable[[dict], bool | str] | None, trials: int = 1, fixture=None, prepare=None, observe=None,
          grade=None) -> Admission:
    """Move a staged skill into `root` if no held-out task does worse with it and `approve` allows it.

    `build(skills)` returns the application's agent with those skills in its Catalog. The held-out tasks run
    with the admitted skills, then with them and the draft; a task whose pass@1 falls, or that either run leaves
    without a score, refuses it before anyone is asked. Then `approve` receives the call to admit_skill, whose
    arguments hold the skill's name, its SKILL.md text and each task's two scores, under the rule of a tool
    that needs approval: True moves the directory, anything else refuses it, with the reason when it returns
    one. An empty `held_out` raises ValueError. `fixture`, `prepare`, `observe` and `grade` go to run_eval."""
    root, held_out = Path(root), list(held_out)
    if not held_out:
        raise ValueError("admission needs at least one held-out task")
    if (root / skill.name).exists():
        return Admission(skill.name, False, f"{skill.name} is already admitted")
    options = {"trials": trials, "fixture": fixture, "prepare": prepare, "observe": observe, "grade": grade}
    current = installed(root)
    before = {task.task: task.pass_at(1) for task in run_eval(build(current), held_out, **options).tasks}
    after = {task.task: task.pass_at(1) for task in run_eval(build([*current, skill]), held_out, **options).tasks}
    unscored = [name for name in after if None in (before[name], after[name])]
    if unscored:  # every trial an error: without both scores, a task that got worse would not show
        return Admission(skill.name, False, f"held-out tasks could not be scored: {', '.join(unscored)}", before, after)
    worse = [name for name in after if after[name] < before[name]]
    if worse:
        return Admission(skill.name, False, f"held-out tasks did worse with it: {', '.join(worse)}", before, after)

    def admit_skill(name: str, text: str, held_out: dict):
        if (root / name).exists():  # admitted while the replays ran or the person read
            raise ValueError(f"{name} is already admitted")
        root.mkdir(parents=True, exist_ok=True)
        shutil.move(str(skill.directory), str(root / name))
        return f"{name} admitted"

    arguments = {"name": skill.name, "text": skill.read(),
                 "held_out": {name: [before[name], after[name]] for name in after}}
    call = {"id": f"admit-{skill.name}", "type": "function",
            "function": {"name": "admit_skill", "arguments": json.dumps(arguments, ensure_ascii=False)}}
    tool = Tool("admit_skill", "Move a staged skill into the root its Catalog reads.", {"type": "object"},
                admit_skill, needs_approval=True)
    execution = ToolRegistry([tool]).perform(call, approve)
    if not execution.ran or execution.failed:
        reason = json.loads(execution.message["content"])["error"]["message"]
        return Admission(skill.name, False, f"not approved: {reason}" if not execution.ran else reason, before, after)
    return Admission(skill.name, True, "no held-out task did worse, and it was approved", before, after)
