"""The orchestrator as an agent: a model that writes the task list, answers a worker, queues the merges and picks the
harness, through tools that call the functions of the package."""

import json
import os
import shutil

import pytest

from agent import Agent, JSONSession
from agent.ext.orchestration.ask import Asks
from agent.ext.orchestration.conversation import Conversation
from agent.ext.orchestration.harness import Scripted, Worker
from agent.ext.orchestration.orchestrator import PROBLEM_BYTES, Orchestrator
from agent.ext.orchestration.tasks import git, read_tasks
from agent.model.client import ScriptedClient
from agent.tools.shell.command import command_tool
from agent.tools.shell.sandbox import Policy, choose

pytestmark = pytest.mark.skipif(os.name != "posix" or shutil.which("git") is None,
                                reason="needs process groups and git")

STARTED = {"type": "thread.started", "thread_id": "$session"}
COMPLETED = {"type": "turn.completed", "usage": {"input_tokens": 0, "output_tokens": 0}}
TRAVEL = {"name": "travel", "prompt": "Add travel.py.", "writes": ["travel.py"]}
MEALS = {"name": "meals", "prompt": "Add meals.py.", "writes": ["meals.py"]}
CHECK = "if grep -l BAD *.py; then exit 1; fi"  # fails, naming the files, while a Python file holds BAD


def says(text):
    return {"type": "item.completed", "item": {"type": "agent_message", "text": text}}


def writes(path, content="new\n"):
    return {"write": path, "content": content}


def turn(*steps, answer="done"):
    return [STARTED, *steps, says(answer), COMPLETED]


def reply(content=None, calls=()):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = [{"id": f"c{i}-{name}", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
    return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}]})


class Bench:
    """A repository with one commit on main, a scripted harness for each task, and an Orchestrator over them.
    `turns` holds, by task name, the turns its harness plays; `run()` gives the lead one message from the person
    and the replies its model makes, and returns the tool results of that run."""

    def __init__(self, tmp_path, **turns):
        self.tmp_path, self.repo, self.session = tmp_path, tmp_path / "july", JSONSession()
        self.repo.mkdir()
        git(self.repo, "init", "--quiet", "--initial-branch", "main")
        for name, value in (("user.name", "Kim"), ("user.email", "kim@example.com"), ("commit.gpgsign", "false")):
            git(self.repo, "config", name, value)
        (self.repo / "report.py").write_text("ROWS = []\n", encoding="utf-8")
        git(self.repo, "add", "--all")
        git(self.repo, "commit", "--quiet", "-m", "the July report")
        self.asks = Asks(tmp_path / "asks.jsonl")
        for name, played in turns.items():
            (tmp_path / f"{name}.json").write_text(json.dumps({"turns": played}), encoding="utf-8")

    def worker(self, task, directory):
        return Worker(Scripted(self.tmp_path / f"{task.name}.json", self.tmp_path / "home"), directory,
                      self.tmp_path / f"{task.name}.jsonl", env=self.asks.env(task.name))

    def orchestrator(self, **options):
        return Orchestrator(self.repo, self.tmp_path / "worktrees", self.worker, self.tmp_path / "tasks.json",
                            self.tmp_path / "record.jsonl", **options)

    def run(self, orchestrator, said, *replies, beside=()):
        self.offered, replies = [], iter(replies)
        def respond(messages, **params):
            self.offered.append([tool["function"]["name"] for tool in params.get("tools", [])])
            return next(replies)
        lead = Agent(model="offline", client=ScriptedClient(respond), tools=[*orchestrator.tools(), *beside],
                     compact_at=None)
        before = len(self.session.get_items())
        self.answer = lead.run(said, session=self.session).content
        return [json.loads(message["content"]) for message in self.session.get_items()[before:]
                if message["role"] == "tool"]

    def prompts(self, name):
        lines = (self.tmp_path / f"{name}.jsonl").read_text(encoding="utf-8").splitlines()
        return [record["prompt"] for record in map(json.loads, lines) if record["record"] == "launch"]

    def asking(self, to, question):
        return {"run": [*self.asks.program(), "--to", to, question]}


def test_the_model_writes_the_task_list_and_each_task_ends_on_its_own_branch(tmp_path):
    bench = Bench(tmp_path, travel=[turn(writes("travel.py"))], meals=[turn(writes("meals.py"))])
    [ran] = bench.run(bench.orchestrator(), "Add a travel and a meals module to the July report.",
                      reply(calls=[("run_tasks", {"tasks": [TRAVEL, MEALS]})]), reply("Both modules are written."))

    assert ran == [{"task": "travel", "status": "done", "turns": 1}, {"task": "meals", "status": "done", "turns": 1}]
    assert bench.answer == "Both modules are written." and bench.offered[0] == ["run_tasks"]
    assert git(bench.repo, "ls-tree", "--name-only", "travel").split("\n") == ["report.py", "travel.py"]
    assert git(bench.repo, "ls-tree", "--name-only", "main") == "report.py"  # the person's branch is as it was
    assert [task.name for task in read_tasks(tmp_path / "tasks.json")] == ["travel", "meals"]  # as tasks.py reads it
    assert bench.prompts("travel")[0].startswith("Add travel.py.")


def test_a_list_the_runner_would_refuse_is_the_models_error_and_nothing_is_kept_or_run(tmp_path):
    bench = Bench(tmp_path, travel=[turn(writes("travel.py"))])
    shared = {"name": "meals", "prompt": "Add meals.py.", "writes": ["travel.py"]}
    results = bench.run(bench.orchestrator(), "Add both.",
                        reply(calls=[("run_tasks", {"tasks": [TRAVEL, shared]})]),
                        reply(calls=[("run_tasks", {"tasks": [{"name": "a b", "prompt": "x", "writes": []}]})]),
                        reply(calls=[("run_tasks", {"tasks": "travel"})]),
                        reply(calls=[("run_tasks", {})]), reply("I could not start."))

    assert [result["error"]["type"] for result in results] == ["ValueError"] * 4
    assert "travel.py has two owners, travel and meals" in results[0]["error"]["message"]
    assert "a task's name is a branch and a directory" in results[1]["error"]["message"]
    assert results[2]["error"]["message"] == "`tasks` is a list of tasks"
    assert results[3]["error"]["message"] == "there is no task yet: give `tasks`"
    assert not (tmp_path / "tasks.json").exists() and not (tmp_path / "travel.jsonl").exists()


def test_a_later_call_adds_tasks_goes_on_without_any_and_refuses_a_known_name_with_another_task(tmp_path):
    bench = Bench(tmp_path, travel=[turn(writes("travel.py"))], meals=[turn(writes("meals.py"))],
                  export=[turn(writes("export.py"))])
    orchestrator = bench.orchestrator()
    bench.run(orchestrator, "Add travel.", reply(calls=[("run_tasks", {"tasks": [TRAVEL]})]), reply("Done."))
    export = {"name": "export", "prompt": "Add export.py.", "writes": ["export.py"], "after": ["travel", "meals"]}
    changed = {**TRAVEL, "prompt": "Add travel.py with a total."}
    added, again, refused = bench.run(
        orchestrator, "Now meals, and an export of both.",
        reply(calls=[("run_tasks", {"tasks": [TRAVEL, MEALS, export]})]),  # the first task given again as it was
        reply(calls=[("run_tasks", {})]), reply(calls=[("run_tasks", {"tasks": [changed]})]), reply("Done."))

    assert [(one["task"], one["status"], one["turns"]) for one in added] == [
        ("travel", "done", 0), ("meals", "done", 1), ("export", "done", 1)]  # the done task is not run again
    assert [one["turns"] for one in again] == [0, 0, 0]
    assert refused["error"]["message"].startswith("task travel is listed already")
    assert sorted(git(bench.repo, "ls-tree", "--name-only", "export").split("\n")) == [
        "export.py", "meals.py", "report.py", "travel.py"]  # it started from the two it is after
    assert len(bench.prompts("travel")) == 1

    # An Orchestrator made again on the same files goes on with the list the first one kept.
    [resumed] = bench.run(bench.orchestrator(), "Where do the tasks stand?", reply(calls=[("run_tasks", {})]),
                          reply("All three are done."))
    assert [(one["task"], one["status"]) for one in resumed] == [("travel", "done"), ("meals", "done"),
                                                                ("export", "done")]


def test_a_worker_that_asked_is_returned_with_its_question_and_the_models_answer_wakes_it(tmp_path):
    bench = Bench(tmp_path)
    (tmp_path / "travel.json").write_text(json.dumps({"turns": [
        [STARTED, bench.asking("orchestrator", "Which currency?"), COMPLETED], turn(writes("travel.py"))]}),
        encoding="utf-8")
    (tmp_path / "meals.json").write_text(json.dumps({"turns": [turn(writes("meals.py"))]}), encoding="utf-8")
    orchestrator = bench.orchestrator(asks=bench.asks)
    parked, answered, woken = bench.run(
        orchestrator, "Add travel and meals, in US dollars.",
        reply(calls=[("run_tasks", {"tasks": [TRAVEL, MEALS]})]),
        reply(calls=[("answer", {"ask": "travel-1", "text": "US dollars."})]),
        reply(calls=[("run_tasks", {})]), reply("Both are written, in US dollars."))

    assert bench.offered[0] == ["run_tasks", "answer"]
    assert parked == [{"task": "travel", "status": "asked", "turns": 1,
                       "asks": [{"ask": "travel-1", "to": "orchestrator", "question": "Which currency?"}]},
                      {"task": "meals", "status": "done", "turns": 1}]
    assert answered == {"ask": "travel-1", "task": "travel"}
    assert [(one["task"], one["status"]) for one in woken] == [("travel", "done"), ("meals", "done")]
    assert bench.prompts("travel")[1] == ("The answer to your question travel-1 (Which currency?), from "
                                          "orchestrator: US dollars.")


def test_a_question_the_model_cannot_answer_ends_its_run_and_the_persons_reply_is_the_next_run(tmp_path):
    bench = Bench(tmp_path)
    (tmp_path / "travel.json").write_text(json.dumps({"turns": [
        [STARTED, bench.asking("orchestrator", "Which currency?"), COMPLETED], turn(writes("travel.py"))]}),
        encoding="utf-8")
    orchestrator = bench.orchestrator(asks=bench.asks)
    bench.run(orchestrator, "Add travel.", reply(calls=[("run_tasks", {"tasks": [TRAVEL]})]),
              reply("The travel worker asks: which currency?"))
    assert bench.answer == "The travel worker asks: which currency?" and len(bench.prompts("travel")) == 1

    answered, woken = bench.run(orchestrator, "Euros.",
                                reply(calls=[("answer", {"ask": "travel-1", "text": "Euros."})]),
                                reply(calls=[("run_tasks", {})]), reply("Travel is written, in euros."))
    assert answered["task"] == "travel" and woken == [{"task": "travel", "status": "done", "turns": 1}]
    said = [message["content"] for message in bench.session.get_items() if message["role"] == "user"]
    assert said == ["Add travel.", "Euros."]  # one Session: the second run sees the first


def test_an_answer_to_no_ask_or_to_an_answered_one_or_with_no_text_is_the_models_error(tmp_path):
    bench = Bench(tmp_path)
    (tmp_path / "travel.json").write_text(json.dumps({"turns": [
        [STARTED, bench.asking("orchestrator", "Which currency?"), COMPLETED], turn(writes("travel.py"))]}),
        encoding="utf-8")
    results = bench.run(
        bench.orchestrator(asks=bench.asks), "Add travel.", reply(calls=[("run_tasks", {"tasks": [TRAVEL]})]),
        reply(calls=[("answer", {"ask": "travel-9", "text": "Euros."})]),
        reply(calls=[("answer", {"ask": "travel-1", "text": " "})]),
        reply(calls=[("answer", {"ask": "travel-1", "text": "Euros."})]),
        reply(calls=[("answer", {"ask": "travel-1", "text": "Dollars."})]), reply("Answered."))

    assert results[1]["error"]["message"] == "no ask 'travel-9'; without an answer: travel-1"
    assert results[2]["error"]["message"] == "an answer must be text, not empty"
    assert results[3] == {"ask": "travel-1", "task": "travel"}
    assert results[4]["error"]["message"] == "travel-1 is answered already"
    assert [ask.answer for ask in bench.asks.all()] == ["Euros."]


def test_merge_queues_the_done_tasks_and_returns_what_stopped_the_one_that_is_held(tmp_path):
    bad = writes("meals.py", "BAD\n" + "x" * (PROBLEM_BYTES * 2) + "\n")
    bench = Bench(tmp_path, travel=[turn(writes("travel.py"))], meals=[turn(bad), turn(bad)])
    tasks, candidates = [], []
    orchestrator = bench.orchestrator(check="if grep BAD *.py; then exit 1; fi", tries=2,
                                      on_task=lambda result: tasks.append((result.task, result.status)),
                                      on_candidate=lambda one: candidates.append((one.task, one.status)))
    ran, merged = bench.run(orchestrator, "Add travel and meals, then merge them.",
                            reply(calls=[("run_tasks", {"tasks": [TRAVEL, MEALS]})]), reply(calls=[("merge", {})]),
                            reply("Travel is merged; meals fails the check."))

    assert bench.offered[0] == ["run_tasks", "merge"]
    assert [one["status"] for one in ran] == ["done", "done"]
    assert merged[0] == {"task": "travel", "status": "merged", "tries": 1}
    assert (merged[1]["task"], merged[1]["status"], merged[1]["tries"], merged[1]["found"]) == (
        "meals", "held", 2, "check")
    assert "BAD" in merged[1]["problem"] and len(merged[1]["problem"].encode()) < PROBLEM_BYTES + 200  # cut
    assert git(bench.repo, "ls-tree", "--name-only", "queue").split("\n") == ["report.py", "travel.py"]
    assert git(bench.repo, "ls-tree", "--name-only", "main") == "report.py"
    # what moved while each call ran, which the model reads only at its end
    assert sorted(tasks) == [("meals", "done"), ("meals", "running"), ("travel", "done"), ("travel", "running")]
    assert candidates[:2] == [("travel", "checking"), ("travel", "merged")] and candidates[-1] == ("meals", "held")


def test_a_shell_beside_the_tools_reads_a_branch_commits_a_fix_and_brings_the_queue_into_main(tmp_path):
    sandbox = choose()
    if not sandbox.isolated:
        pytest.skip("needs a sandbox")
    bench = Bench(tmp_path, travel=[turn(writes("travel.py", "TOTAL = 360\n"))])
    (bench.repo / "notes.md").write_text("Kim's own, not committed\n")
    def shell(*commands):
        return reply(calls=[("run_command", {"command": command}) for command in commands])

    _, read, refused, *fixed, merged, landed = bench.run(
        bench.orchestrator(check="test -f ready.py"), "Add a travel module and merge it.",
        reply(calls=[("run_tasks", {"tasks": [TRAVEL]})]), shell("git show travel:travel.py"),
        reply(calls=[("merge", {})]),
        shell("echo > ready.py && git add ready.py", "git commit -qm 'a first check' -- ready.py"),
        reply(calls=[("merge", {})]), shell("git merge -q --ff-only queue"), reply("Merged."),
        beside=[command_tool(sandbox, Policy(bench.repo, writable=True, git=True))])

    assert bench.offered[0] == ["run_tasks", "merge", "run_command"]
    assert (read["exit_code"], read["stdout"]) == (0, "TOTAL = 360\n")
    assert "error" in refused and [result["exit_code"] for result in fixed] == [0, 0]
    assert merged[0]["status"] == "merged" and landed["exit_code"] == 0, (merged, landed)
    assert (bench.repo / "travel.py").read_text() == "TOTAL = 360\n"
    assert git(bench.repo, "status", "--short") == "?? notes.md"


def test_merge_before_any_task_is_done_is_the_models_error(tmp_path):
    bench = Bench(tmp_path)
    [refused] = bench.run(bench.orchestrator(check=CHECK), "Merge.", reply(calls=[("merge", {})]), reply("Nothing."))
    assert refused["error"]["message"] == "no task is done: call run_tasks first"


def test_send_worker_asks_the_harness_the_model_names_and_carries_the_turns_it_missed(tmp_path):
    bench = Bench(tmp_path)
    logs = {}
    for name, answers in (("claude", ["Added the total.", "Fixed it."]), ("codex", ["Off by one in line 3."])):
        (tmp_path / f"{name}.json").write_text(json.dumps({"turns": [turn(answer=answer) for answer in answers]}),
                                               encoding="utf-8")
        logs[name] = Worker(Scripted(tmp_path / f"{name}.json", tmp_path / "home"), bench.repo,
                            tmp_path / f"{name}.jsonl")
    orchestrator = bench.orchestrator(talk=Conversation(tmp_path / "conversation.jsonl", logs))
    first, second, third, unknown, empty = bench.run(
        orchestrator, "Have Claude add the total and Codex check it.",
        reply(calls=[("send_worker", {"worker": "claude", "prompt": "Add the travel total."})]),
        reply(calls=[("send_worker", {"worker": "codex", "prompt": "Is that total right?"})]),
        reply(calls=[("send_worker", {"worker": "claude", "prompt": "Apply what Codex found."})]),
        reply(calls=[("send_worker", {"worker": "gemini", "prompt": "And you?"})]),
        reply(calls=[("send_worker", {"worker": "codex", "prompt": ""})]), reply("The total is fixed."))

    assert bench.offered[0] == ["run_tasks", "send_worker"]
    assert first == {"turn": 1, "worker": "claude", "status": "completed", "answer": "Added the total."}
    assert (second["turn"], second["answer"]) == (2, "Off by one in line 3.")
    assert third == {"turn": 3, "worker": "claude", "status": "completed", "answer": "Fixed it."}
    assert bench.prompts("codex")[0].endswith("Your turn: Is that total right?")
    assert "Turn 1, claude answered: Added the total." in bench.prompts("codex")[0]
    assert "Turn 2, codex answered: Off by one in line 3." in bench.prompts("claude")[1]
    assert unknown["error"]["message"] == "unknown worker: gemini; choose one of claude, codex"
    assert empty["error"]["message"] == "prompt must be text, not empty"
    # given a conversation and nothing of a repository, send_worker is the one tool
    assert [tool.name for tool in Orchestrator(talk=orchestrator.talk).tools()] == ["send_worker"]
