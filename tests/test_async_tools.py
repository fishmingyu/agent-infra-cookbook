"""Background execution preserves tool policy, context, complete batches and first-completion delivery."""

import json
import threading
from copy import deepcopy

import pytest

from agent import Agent, JSONSession, ScriptedClient, Tool, ToolRegistry
from agent.errors import Cancelled
from agent.ext.scale.async_tools import NOTIFICATION, AsyncTools
from agent.tools.registry import cancel_requested, run_context


def call(name, **arguments):
    return {"id": f"call-{name}", "type": "function", "function": {
        "name": name, "arguments": json.dumps(arguments),
    }}


def start(registry, name, **arguments):
    return json.loads(registry.execute(call(name, **arguments))["content"])


def test_wait_reports_first_completion_without_a_batch_barrier_and_never_duplicates_it():
    release = threading.Event()
    with AsyncTools([Tool("slow", "Blocked", {}, lambda: release.wait(2)),
                     Tool("fast", "Ready", {}, lambda: {"value": 7})]) as tasks:
        registry = ToolRegistry(tasks.tools())
        try:
            slow = start(registry, "slow")
            fast = start(registry, "fast")
            report = tasks.wait(1)
            assert [item["id"] for item in report["completed"]] == [fast["id"]]
            assert report["pending"] == [slow["id"]]
            assert tasks.finished() == []
        finally:
            release.set()
        assert tasks.wait(1)["completed"][0]["id"] == slow["id"]
        assert tasks.wait(0) == {"completed": [], "pending": []}
        assert len(tasks.delivered) == 2


def test_a_wrapped_tool_keeps_its_arguments_whatever_their_names():
    install = Tool("install", "Install", {}, lambda tool, self: f"{tool} for {self}")
    with AsyncTools([install]) as tasks:
        start(ToolRegistry(tasks.tools()), "install", tool="ripgrep", self="ada")
        [report] = tasks.wait(1)["completed"]
    assert report["status"] == "completed" and report["content"] == "ripgrep for ada"


def test_original_approval_is_decided_on_the_parent_thread_before_a_worker_can_start():
    effect = threading.Event()
    caller = threading.get_ident()
    asked = []
    tool = Tool("write", "Protected", {}, lambda: effect.set(), needs_approval=lambda args: True)
    with AsyncTools([tool]) as tasks:
        registry = ToolRegistry(tasks.tools())
        denied = json.loads(registry.execute(call("write"))["content"])
        assert denied["error"]["type"] == "Rejected"
        assert tasks.records == [] and not effect.is_set()
        def approve(request):
            asked.append(threading.get_ident())
            assert request["function"]["name"] == "write"
            return True
        receipt = json.loads(registry.execute(call("write"), approve=approve)["content"])
        assert tasks.wait(1)["completed"][0]["id"] == receipt["id"]
        assert effect.is_set() and asked == [caller]


def test_guards_refuse_before_dispatch_and_context_reaches_the_worker():
    seen = []
    with AsyncTools([Tool("read", "Read", {}, lambda: seen.append(run_context()) or "ok")]) as tasks:
        registry = ToolRegistry(tasks.tools())
        refusal = registry.execute(call("read"), check=lambda name, args: "wrong scope")
        assert json.loads(refusal["content"])["error"]["type"] == "Refused"
        assert tasks.records == []
        registry.execute(call("read"), context={"user": "ada"})
        tasks.wait(1)
        registry.execute(call("read"), context={"user": "bo"})
        tasks.wait(1)
        assert seen == [{"user": "ada"}, {"user": "bo"}]


def test_task_cancellation_is_cooperative_and_a_handler_that_ignores_it_is_not_claimed_stopped():
    entered = threading.Event()
    def cooperative():
        entered.set()
        while not cancel_requested():
            threading.Event().wait(.001)
        raise Cancelled("stopped cooperatively")
    with AsyncTools([Tool("work", "Work", {}, cooperative)]) as tasks:
        id = start(ToolRegistry(tasks.tools()), "work")["id"]
        assert entered.wait(1)
        tasks.cancel(id)
        report = tasks.wait(1)["completed"][0]
        assert report["status"] == "cancelled"
        assert report["cancel_requested"] is True
    release, entered = threading.Event(), threading.Event()
    def uncooperative():
        entered.set()
        release.wait(2)
        return "effect completed"
    with AsyncTools([Tool("work", "Work", {}, uncooperative)]) as tasks:
        id = start(ToolRegistry(tasks.tools()), "work")["id"]
        assert entered.wait(1)
        tasks.cancel(id)
        release.set()
        report = tasks.wait(1)["completed"][0]
        assert report["status"] == "completed"
        assert "effect completed" in report["content"]
        assert report["cancel_requested"] is True


def test_parent_cancellation_reaches_background_handlers():
    entered, cancelled = threading.Event(), threading.Event()
    def work():
        entered.set()
        while not cancel_requested():
            cancelled.wait(.001)
        cancelled.set()
        raise Cancelled("parent cancelled")
    parent_cancel = threading.Event()
    with AsyncTools([Tool("work", "Work", {}, work)]) as tasks:
        ToolRegistry(tasks.tools()).execute(call("work"), cancel=parent_cancel)
        assert entered.wait(1)
        parent_cancel.set()
        assert cancelled.wait(1)
        assert tasks.wait(1)["completed"][0]["status"] == "cancelled"


def test_capacity_errors_and_worker_failures_do_not_lose_slots_or_correlations():
    release = threading.Event()
    with AsyncTools([Tool("work", "Work", {}, lambda: release.wait(2))], max_running=1) as tasks:
        registry = ToolRegistry(tasks.tools())
        first = start(registry, "work")
        try:
            assert "limit" in start(registry, "work")["error"]["message"]
        finally:
            release.set()
        assert tasks.wait(1)["completed"][0]["id"] == first["id"]
        second = start(registry, "work")
        assert second["id"] != first["id"]
        tasks.wait(1)
    def fail():
        raise KeyboardInterrupt("worker exit")  # which the registry does not turn into feedback
    with AsyncTools([Tool("fail", "Fail", {}, fail)]) as tasks:
        start(ToolRegistry(tasks.tools()), "fail")
        report = tasks.wait(1)["completed"][0]
        assert report["status"] == "failed" and "KeyboardInterrupt" in report["error"]


def test_tool_errors_and_output_limits_use_the_original_registry_contract():
    def fail():
        raise ValueError("bad input")
    with AsyncTools([Tool("fail", "Fail", {}, fail),
                     Tool("large", "Large", {}, lambda: "x" * 1000, max_result_bytes=32)]) as tasks:
        registry = ToolRegistry(tasks.tools())
        start(registry, "fail")
        assert json.loads(tasks.wait(1)["completed"][0]["content"])["error"]["type"] == "ValueError"
        start(registry, "large")
        report = tasks.wait(1)["completed"][0]
        assert "bytes omitted" in report["content"] and len(report["content"]) < 100


def test_notices_enter_only_between_requests_and_session_batches_remain_complete():
    release = threading.Event()
    finished = threading.Event()
    requests = []
    def work():
        release.wait(2)
        finished.set()
        return {"value": 9}
    def respond(messages, **kwargs):
        requests.append(messages)
        if len(requests) == 1:
            message = {"role": "assistant", "content": None, "tool_calls": [call("work")]}
        elif len(requests) == 2:
            assert not any("[Task finished]" in str(m) for m in messages)
            release.set()
            assert finished.wait(1)
            assert not any("[Task finished]" in str(m) for m in messages)
            message = {"role": "assistant", "content": None, "tool_calls": [call("wait_tasks", timeout=1)]}
        else:
            assert any('"value"' in (m.get("content") or "").replace('\\"', '"') for m in messages)
            message = {"role": "assistant", "content": "9"}
        return json.dumps({"choices": [{"message": message,
            "finish_reason": "tool_calls" if message.get("tool_calls") else "stop"}]})
    with AsyncTools([Tool("work", "Work", {}, work)]) as tasks:
        session = JSONSession()
        result = Agent(model="offline", tools=tasks.tools(), inbox=tasks.finished, compact_at=None,
                       client=ScriptedClient(respond)).run("Start the task", session=session)
        assert result.content == "9"
        history = session.get_items()
        tool_calls = [c for m in history for c in m.get("tool_calls", [])]
        tool_results = [m for m in history if m["role"] == "tool"]
        assert [c["id"] for c in tool_calls] == [m["tool_call_id"] for m in tool_results]
        assert session.get_items() == result.messages


def test_a_call_starts_from_one_result_while_another_read_still_runs():
    checked = threading.Event()
    statuses = []

    def check_limit(spent):
        statuses.extend((record["tool"], record["status"]) for record in tasks.records)
        checked.set()
        return f"{spent} is under the limit"

    def respond(messages, **kwargs):
        called = [c["function"]["name"] for m in messages for c in m.get("tool_calls") or []]
        reports = [json.loads(m["content"].removeprefix(NOTIFICATION)) for m in messages
                   if m["role"] == "user" and m["content"].startswith(NOTIFICATION)]
        done = {report["tool"]: report["content"] for report in reports}
        if not called:
            calls = [call("read_bank"), call("read_card")]
        elif "read_card" in done and "check_limit" not in called:
            calls = [call("check_limit", spent=done["read_card"])]
        else:
            calls = [] if len(done) == 3 else [{**call("wait_tasks", timeout=5), "id": f"wait-{len(messages)}"}]
        message = {"role": "assistant", "content": None if calls else done["check_limit"]}
        return json.dumps({"choices": [{"message": {**message, **({"tool_calls": calls} if calls else {})},
                                       "finish_reason": "tool_calls" if calls else "stop"}]})

    spent = {"type": "object", "properties": {"spent": {"type": "string"}}, "required": ["spent"]}
    # The bank's read ends only once check_limit has started, which takes what the card's read returned.
    with AsyncTools([Tool("read_bank", "Slow", {}, lambda: checked.wait(5) and "310 EUR"),
                     Tool("read_card", "Fast", {}, lambda: "215 EUR"),
                     Tool("check_limit", "Check what was spent", spent, check_limit)]) as tasks:
        run = Agent(model="offline", tools=tasks.tools(), inbox=tasks.finished, compact_at=None,
                    client=ScriptedClient(respond)).run("Is the card under its limit?")
    assert statuses == [("read_bank", "running"), ("read_card", "completed"), ("check_limit", "running")]
    assert run.content == "215 EUR is under the limit"


def test_close_rejects_further_dispatch_and_keeps_completion_records():
    with AsyncTools([Tool("work", "Work", {}, lambda: 3)]) as tasks:
        registry = ToolRegistry(tasks.tools())
        id = start(registry, "work")["id"]
        tasks.wait(1)
    assert tasks.records[0]["id"] == id
    assert "closed" in start(registry, "work")["error"]["message"]


def test_completion_redaction_runs_before_delivery_and_fails_closed():
    tool = Tool("secret", "Sensitive", {}, lambda: "private-value")
    with AsyncTools([tool], filter_result=lambda name, value: value.replace("private-value", "[masked]")) as tasks:
        start(ToolRegistry(tasks.tools()), "secret")
        assert tasks.wait(1)["completed"][0]["content"] == "[masked]"
        assert "private-value" not in str(tasks.records)
    def broken(name, value):
        raise ValueError("private-value")
    with AsyncTools([tool], filter_result=broken) as tasks:
        start(ToolRegistry(tasks.tools()), "secret")
        report = tasks.wait(1)["completed"][0]
        assert report["status"] == "failed" and "content" not in report
        assert "private-value" not in str(report)


def test_wait_tool_leaves_large_results_queued_instead_of_losing_an_oversized_aggregate():
    content = "x" * 100_000
    with AsyncTools([Tool("large", "Large", {}, lambda: content)]) as tasks:
        registry = ToolRegistry(tasks.tools())
        start(registry, "large")
        ready = start(registry, "wait_tasks", timeout=1)
        assert ready["ready"] == 1
        reports = tasks.finished()
        assert len(reports) == 1 and reports[0]["role"] == "notice"
        assert json.loads(reports[0]["content"].split(" ", 2)[-1])["content"] == content
        assert tasks.finished() == []


def test_redaction_also_applies_to_unhandled_worker_errors():
    def exit_with_private_message():
        raise KeyboardInterrupt("private-value")
    with AsyncTools([Tool("exit", "Exit", {}, exit_with_private_message)],
                    filter_result=lambda name, value: value.replace("private-value", "[masked]")) as tasks:
        start(ToolRegistry(tasks.tools()), "exit")
        report = tasks.wait(1)["completed"][0]
        assert report["status"] == "failed" and "[masked]" in report["error"]
        assert "private-value" not in str(report)


def test_parent_cancellation_is_reported_even_when_a_handler_ignores_it():
    entered, release, parent = threading.Event(), threading.Event(), threading.Event()
    def work():
        entered.set()
        release.wait(2)
        return "completed effect"
    with AsyncTools([Tool("work", "Work", {}, work)]) as tasks:
        ToolRegistry(tasks.tools()).execute(call("work"), cancel=parent)
        assert entered.wait(1)
        parent.set()
        assert tasks.records[0]["cancel_requested"] is True
        release.set()
        report = tasks.wait(1)["completed"][0]
        assert report["status"] == "completed" and report["cancel_requested"] is True


@pytest.mark.parametrize('executor', ['program', 'plan'])
def test_background_nested_calls_never_run_parent_hooks_or_mutate_a_completed_run(executor):
    from agent.ext.safety.capabilities import Capabilities
    from agent.ext.long_running.planning import Plan, Step
    from agent.ext.scale.program import ProgramTools
    from examples._offline import sequence_chat
    release = threading.Event()
    effects, checked = [], []
    inner = Tool('read', 'Read', {}, lambda: effects.append(True) or 1)
    check = lambda *args: checked.append(threading.get_ident())
    program = ProgramTools([inner], check=check)
    plan = Plan([Step('read', 'read', {})], [inner], check=check, verify=lambda *args: True)
    def work():
        assert release.wait(5)
        if executor == 'program':
            return program.run('result = read()')
        return plan.execute('read')
    policy = Capabilities({'ada': {'work': lambda *args: True, 'read': lambda *args: True}})
    with AsyncTools([Tool('work', 'Work', {}, work)]) as tasks:
        try:
            run = Agent(model='offline', tools=tasks.tools(), hooks=[policy], compact_at=None,
                        client=ScriptedClient(sequence_chat([[('work', {})], 'done']))).run(
                            'Start', context={'user': 'ada'})
            audit = deepcopy(run.audit)
        finally:
            release.set()
        report = tasks.wait(1)['completed'][0]
        assert 'another thread' in report['content']
        assert run.audit == audit and effects == [] and checked == []


def test_background_child_run_owns_its_nested_guards_and_audit():
    from agent.ext.safety.capabilities import Capabilities
    from agent.ext.scale.program import ProgramTools
    from examples._offline import sequence_chat
    release = threading.Event()
    children = []
    program = ProgramTools([Tool('read', 'Read', {}, lambda: 7)])
    child_policy = Capabilities({'ada': {'run_program': lambda *args: True, 'read': lambda *args: True}})
    def work():
        assert release.wait(5)
        child = Agent(model='offline', tools=program.tools(), hooks=[child_policy], compact_at=None,
                      client=ScriptedClient(sequence_chat([
                          [('run_program', {'code': 'result = read()'})], '7']))).run('Read', context=run_context())
        children.append(child)
        return child.content
    policy = Capabilities({'ada': {'work': lambda *args: True}})
    with AsyncTools([Tool('work', 'Work', {}, work)]) as tasks:
        try:
            parent = Agent(model='offline', tools=tasks.tools(), hooks=[policy], compact_at=None,
                           client=ScriptedClient(sequence_chat([[('work', {})], 'done']))).run(
                               'Start', context={'user': 'ada'})
            audit = deepcopy(parent.audit)
        finally:
            release.set()
        assert tasks.wait(1)['completed'][0]['content'] == '7'
        assert parent.audit == audit
        assert any(row.get('tool') == 'read' and row.get('allowed') is True for row in children[0].audit)
