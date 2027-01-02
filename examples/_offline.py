"""Scripted model replies and local HTTP data for offline examples."""

import json
import re
import threading
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from agent.errors import APIConnectionError
from agent.runtime import join_project_instructions


def response_record_chat(**kwargs):
    """A complete authored answer with opaque provider fields retained by response capture."""
    return json.dumps({'model': 'offline-response', 'provider_metadata': {'fixture': 'retained'},
                       'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': '42 samples'},
                                    'finish_reason': 'stop'}],
                       'usage': {'prompt_tokens': 3, 'completion_tokens': 4, 'total_tokens': 7}})


def automatic_summary_chat(messages, **options):
    """An authored busy context, one real measurement and a short background summary; no timing claim."""
    from agent.context.compaction import SUMMARY_PROMPT
    if messages[0] == {'role': 'system', 'content': SUMMARY_PROMPT}:
        message, prompt, completion = {'role': 'assistant', 'content': 'Short summary.'}, 300, 20
    elif messages[-1]['role'] == 'tool':
        message, prompt, completion = {'role': 'assistant', 'content': messages[-1]['content'] + ' samples.'}, 100, 5
    elif messages[-1]['content'].startswith('old '):
        message, prompt, completion = {'role': 'assistant', 'content': 'one ' * 200}, 800, 50
    else:
        message = {'role': 'assistant', 'content': None, 'tool_calls': [
            {'id': 'measure', 'type': 'function', 'function': {'name': 'measure', 'arguments': '{}'}}]}
        prompt, completion = 100, 5
    return json.dumps({'choices': [{'message': message,
                                   'finish_reason': 'tool_calls' if message.get('tool_calls') else 'stop'}],
                       'usage': {'prompt_tokens': prompt, 'completion_tokens': completion,
                                 'total_tokens': prompt + completion}})


def child_tree_chat(role, requests):
    """Authored reviewer/checker replies; actual tool JSON and delivered report text carry the evidence."""
    def answer(messages, **options):
        requests.append(role)
        if role == 'checker':
            results = [json.loads(m['content']) for m in messages if m['role'] == 'tool']
            if results:
                message = {'role': 'assistant', 'content': f"{results[-1]['samples']} samples"}
            else:
                message = {'role': 'assistant', 'content': None, 'tool_calls': [
                    {'id': 'read', 'type': 'function', 'function': {'name': 'read_fixture', 'arguments': '{}'}}]}
        else:
            reports = []
            for m in messages:
                if m['role'] != 'user' or not isinstance(m.get('content'), str):
                    continue
                try:
                    value = json.loads(m['content'].split('\n', 1)[-1])
                except (ValueError, TypeError):
                    continue
                if isinstance(value, dict) and value.get('answer'):
                    reports.append(value)
            if reports:
                message = {'role': 'assistant', 'content': 'Confirmed ' + reports[-1]['answer']}
            elif any(m['role'] == 'tool' for m in messages):
                message = {'role': 'assistant', 'content': 'Checker admitted; host may dispatch it.'}
            else:
                arguments = {'agent': 'checker', 'task': 'Count the samples',
                             'request_id': 'check-input', 'name': 'checker'}
                message = {'role': 'assistant', 'content': None, 'tool_calls': [
                    {'id': 'delegate', 'type': 'function', 'function': {
                        'name': 'spawn_agent', 'arguments': json.dumps(arguments)}}]}
        return json.dumps({'model': 'offline', 'usage': {'prompt_tokens': 5, 'completion_tokens': 2},
                           'choices': [{'message': message,
                                        'finish_reason': 'tool_calls' if message.get('tool_calls') else 'stop'}]})
    return answer


def scripted_reply(content=None, calls=()):
    """One reply of a scripted model, as the API sends it: an answer, or the calls it asks for as (name, arguments)."""
    message = {'role': 'assistant', 'content': content}
    if calls:
        message['tool_calls'] = [{'id': f'{name}-{i}-{json.dumps(arguments)}', 'type': 'function', 'function': {
            'name': name, 'arguments': json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
    return json.dumps({'model': 'offline', 'choices': [
        {'message': message, 'finish_reason': 'tool_calls' if calls else 'stop'}]})


def team_chats():
    """Authored lead, drafter and checker replies for the agent team; each decides from what its conversation holds.

    The drafter finds its tasks on the real list and its amounts in the real receipts, the checker adds up what the
    two sections on the Board say, and the lead answers from the notices it was sent, so a reply never assumes a
    step that did not happen.
    """
    from agent.ext.agents.team import IDLE, MESSAGE

    def reply(messages, content=None, calls=()):
        message = {'role': 'assistant', 'content': content}
        if calls:
            message['tool_calls'] = [{'id': f'{name}-{len(messages)}-{i}', 'type': 'function', 'function': {
                'name': name, 'arguments': json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
        return json.dumps({'model': 'offline', 'choices': [
            {'message': message, 'finish_reason': 'tool_calls' if calls else 'stop'}]})

    def done(messages, *names):
        """The calls in the conversation to the tools named, as (arguments, decoded result), in order."""
        results = {m['tool_call_id']: json.loads(m['content']) for m in messages if m['role'] == 'tool'}
        return [(json.loads(call['function']['arguments']), results[call['id']])
                for m in messages if m['role'] == 'assistant' for call in m.get('tool_calls') or []
                if call['function']['name'] in names]

    def notices(messages, start):
        return [m['content'].removeprefix(start) for m in messages
                if m['role'] == 'user' and m['content'].startswith(start)]

    def euros(text):
        """The amount a line ends its first sentence with, as 898.2 from 'Travel, receipts 41, 42, 43: 898.20 EUR'."""
        return float(re.search(r'([\d,]+\.\d\d) EUR', text)[1].replace(',', ''))

    def lead(messages, **options):
        heard = {report['name']: report['answer'] for report in map(json.loads, notices(messages, IDLE))}
        if not done(messages, 'create_task'):
            return reply(messages, calls=[
                ('create_task', {'description': 'Write the travel section'}),
                ('create_task', {'description': 'Write the meals section'}),
                ('create_task', {'description': 'Check the totals', 'needs': ['T1', 'T2']})])
        if not done(messages, 'add_teammate'):
            return reply(messages, calls=[
                ('add_teammate', {'name': 'checker', 'agent': 'checker', 'task': 'Check the totals: task T3.'}),
                ('add_teammate', {'name': 'drafter', 'agent': 'drafter',
                                  'task': 'Write the sections on the list, one by one.'})])
        if 'EUR' not in heard.get('checker', ''):
            return reply(messages, 'Waiting for the team.')
        if not done(messages, 'shutdown_teammate'):
            return reply(messages, calls=[('shutdown_teammate', {'name': name}) for name in ('checker', 'drafter')])
        return reply(messages, f"The July report is ready. {heard['drafter']} "
                               f"Together: {euros(heard['checker']):,.2f} EUR.")

    def drafter(messages, **options):
        if not done(messages, 'board_tasks'):
            return reply(messages, calls=[('board_tasks', {})])
        [(_, tasks)] = done(messages, 'board_tasks')
        claims = {arguments['id']: result for arguments, result in done(messages, 'claim_task')}
        receipts = {arguments['category']: rows for arguments, rows in done(messages, 'read_receipts')}
        written = [arguments['id'] for arguments, _ in done(messages, 'publish_task')]
        spent = {category: sum(row['amount'] for row in rows) for category, rows in receipts.items()}
        for task in tasks:
            if not task['description'].startswith('Write') or task['id'] in written:
                continue
            id, category = task['id'], task['description'].split()[2]
            if id not in claims:
                return reply(messages, calls=[('claim_task', {'id': id, 'revision': task['revision']})])
            if category not in receipts:
                return reply(messages, calls=[('read_receipts', {'category': category})])
            numbers = ', '.join(str(row['receipt']) for row in receipts[category])
            return reply(messages, calls=[('publish_task', {
                'id': id, 'revision': claims[id]['revision'], 'name': category, 'base_revision': 0,
                'content': f'{category.capitalize()}, receipts {numbers}: {spent[category]:,.2f} EUR'})])
        if not done(messages, 'send_message'):
            items = {category: {row['receipt']: row['item'] for row in rows} for category, rows in receipts.items()}
            [both] = items['travel'].keys() & items['meals'].keys()
            return reply(messages, calls=[('send_message', {'to': 'checker', 'text': (
                f"Receipt {both} is in both sections: its {items['travel'][both]} in travel, "
                f"its {items['meals'][both]} in meals.")})])
        return reply(messages, f"Travel {spent['travel']:,.2f} EUR, meals {spent['meals']:,.2f} EUR.")

    def checker(messages, **options):
        claims = done(messages, 'claim_task')
        told = notices(messages, MESSAGE)
        if not claims or (told and 'error' in claims[-1][1]):
            return reply(messages, calls=[('claim_task', {'id': 'T3', 'revision': 0})])
        if 'error' in claims[-1][1]:
            return reply(messages, 'T3 needs T1 and T2 first.')
        sections = {arguments['name']: result['content'] for arguments, result in done(messages, 'read_artifact')}
        if not sections:
            return reply(messages, calls=[('read_artifact', {'name': name}) for name in ('travel', 'meals')])
        travel, meals = euros(sections['travel']), euros(sections['meals'])
        if not done(messages, 'publish_task'):
            return reply(messages, calls=[('publish_task', {
                'id': 'T3', 'revision': claims[-1][1]['revision'], 'name': 'totals', 'base_revision': 0,
                'content': f'Travel {travel:,.2f} + meals {meals:,.2f} = {travel + meals:,.2f} EUR'})])
        both = re.match(r'Receipt (\d+) is in both sections: its', json.loads(told[-1])['text'])[1]
        return reply(messages, f'The totals are right: {travel + meals:,.2f} EUR. '
                               f'No part of receipt {both} is counted twice.')

    return lead, drafter, checker


def model_step_chat(messages, **kwargs):
    """Measure once, then answer from the real tool result, including interrupted-effect feedback."""
    if messages[-1]['role'] == 'tool':
        result = json.loads(messages[-1]['content'])
        answer = ('Interrupted; inspect the backend.' if 'error' in result
                  else f"Measured {result['samples']} samples.")
        message = {'role': 'assistant', 'content': answer}
    else:
        message = {'role': 'assistant', 'content': None, 'tool_calls': [
            {'id': 'measure-1', 'type': 'function', 'function': {'name': 'measure', 'arguments': '{}'}}]}
    return json.dumps({'model': 'offline-model-steps', 'choices': [
        {'message': message, 'finish_reason': 'tool_calls' if message.get('tool_calls') else 'stop'}],
        'usage': {'prompt_tokens': 3, 'completion_tokens': 4, 'total_tokens': 7}})


def control_recovery_chat(messages, **options):
    """Three actual page reads force a prefix refusal and transcript fallback before the final answer."""
    from agent.context.compaction import SUMMARY_PROMPT

    prefix = messages[-1]['role'] == 'user' and messages[-1]['content'].startswith(
        'Stop working on the task for this one reply')
    transcript = messages[0] == {'role': 'system', 'content': SUMMARY_PROMPT}
    kind = 'prefix' if prefix else 'transcript' if transcript else 'generation'
    if prefix:
        message = {'role': 'assistant', 'content': 'No summary.', 'refusal': 'Fixture prefix refusal'}
        tokens, stop = 10, 'stop'
    elif transcript:
        message = {'role': 'assistant', 'content': 'Read pages a, b and c. Their evidence is retained.'}
        tokens, stop = 15, 'stop'
    else:
        latest = next((m for m in reversed(messages) if m['role'] == 'tool'), None)
        last = latest['tool_call_id'] if latest is not None else None
        try:
            feedback = json.loads(latest['content']) if latest is not None else None
        except ValueError:
            feedback = None
        if isinstance(feedback, dict) and 'error' in feedback:
            return json.dumps({'model': 'offline-control', 'fixture_kind': kind, 'choices': [
                {'message': {'role': 'assistant', 'content': 'A page read was interrupted; inspect the backend.'},
                 'finish_reason': 'stop'}],
                'usage': {'prompt_tokens': 20_005, 'completion_tokens': 5, 'total_tokens': 20_010}})
        if last == 'c':
            message = {'role': 'assistant', 'content': 'All three pages checked.'}
            tokens, stop = 20_010, 'stop'
        else:
            name = {None: 'a', 'a': 'b', 'b': 'c'}[last]
            message = {'role': 'assistant', 'content': None, 'tool_calls': [
                {'id': name, 'type': 'function', 'function': {
                    'name': 'read_page', 'arguments': json.dumps({'name': name})}}]}
            tokens, stop = {None: 1010, 'a': 15_010, 'b': 30_010}[last], 'tool_calls'
    return json.dumps({'model': 'offline-control', 'fixture_kind': kind,
                       'choices': [{'message': message, 'finish_reason': stop}],
                       'usage': {'prompt_tokens': tokens - 5, 'completion_tokens': 5, 'total_tokens': tokens}})


def interactive_chat(requests):
    """Authored replies for queued input; use real tool results and retain the actual request order."""
    def answer(messages, **options):
        prompt = next(m['content'] for m in reversed(messages) if m['role'] == 'user')
        requests.append(prompt)
        results = [m['content'] for m in messages if m['role'] == 'tool']
        if not results:
            message = {'role': 'assistant', 'content': None, 'tool_calls': [
                {'id': name, 'type': 'function', 'function': {'name': name, 'arguments': '{}'}}
                for name in ('read_a', 'read_b')]}
        else:
            assert len(results) == 2
            prefix = 'Summary' if prompt == 'Summarize the answer' else 'Brief answer'
            message = {'role': 'assistant', 'content': prefix + ': ' + ' + '.join(results)}
        return json.dumps({'model': 'offline', 'choices': [
            {'message': message, 'finish_reason': 'tool_calls' if message.get('tool_calls') else 'stop'}]})
    return answer


def hello_chat(**kwargs):
    """One authored greeting, with authored token counts."""
    return json.dumps({"model": "offline", "choices": [{"index": 0,
        "message": {"role": "assistant", "content": "Hello, nice to meet you!"}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 12, "completion_tokens": 7, "total_tokens": 19}})


def count_stream(**kwargs):
    """Count from 1 to 10 as SSE lines, one number to a chunk; the last chunk holds only the authored usage."""
    def chunk(delta, finish=None):
        return {"model": "offline", "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}

    numbers = [chunk({"content": f"{number}\n" if number < 10 else "10"}) for number in range(1, 11)]
    usage = {"model": "offline", "choices": [],
             "usage": {"prompt_tokens": 18, "completion_tokens": 20, "total_tokens": 38}}
    for data in [*map(json.dumps, [*numbers, chunk({}, "stop"), usage]), "[DONE]"]:
        yield "data: " + data
        yield ""


def one_tool_chat(**kwargs):
    return json.dumps({"model": "offline", "choices": [{"index": 0,
        "message": {"role": "assistant", "content": None, "tool_calls": [{
            "id": "sum", "type": "function", "function": {
                "name": "add", "arguments": '{"a":2,"b":3}',
            },
        }]}, "finish_reason": "tool_calls"}]})


def arithmetic_chat():
    def call(call_id, a, b):
        return {"id": call_id, "type": "function", "function": {
            "name": "add", "arguments": json.dumps({"a": a, "b": b}),
        }}

    def respond(messages, **kwargs):
        results = [json.loads(message["content"]) for message in messages if message["role"] == "tool"]
        if any(isinstance(result, dict) and "error" in result for result in results):
            raise RuntimeError("offline arithmetic tool failed; check the tool configuration")
        if not results:
            message = {"role": "assistant", "content": None, "tool_calls": [call("a", 2, 3), call("b", 4, 5)]}
        elif len(results) == 2:
            message = {"role": "assistant", "content": None, "tool_calls": [call("c", *results)]}
        elif len(results) == 3:
            message = {"role": "assistant", "content": f"(2 + 3) + (4 + 5) = {results[-1]}."}
        else:
            raise RuntimeError("unexpected offline arithmetic tool results")
        return json.dumps({"choices": [{"index": 0, "message": message,
            "finish_reason": "tool_calls" if message.get("tool_calls") else "stop"}]})
    return respond


def eval_fixture(task, trial):
    """Arithmetic replies for the eval example, scripted to show every outcome.

    The replies always add, so `multiply` fails its check. Trial 2 of `add-nested`
    answers 15 instead of 14, and trial 3 of `multiply` loses its connection.
    """
    chat = arithmetic_chat()

    def respond(messages, **kwargs):
        if task.id == "multiply" and trial == 3:
            raise APIConnectionError("simulated connection failure")
        raw = json.loads(chat(messages, **kwargs))
        message = raw["choices"][0]["message"]
        if message.get("content"):
            message["content"] = messages[-1]["content"]
            if task.id == "add-nested" and trial == 2:
                message["content"] = "15"
        return json.dumps(raw)

    return respond


def arithmetic_stream():
    """Expose the arithmetic replies as SSE, with one complete delta per reply."""
    chat = arithmetic_chat()

    def respond(messages, **kwargs):
        choice = json.loads(chat(messages, **kwargs))["choices"][0]
        delta = dict(choice["message"])
        if delta.get("tool_calls"):
            delta["tool_calls"] = [
                {"index": index, **call} for index, call in enumerate(delta["tool_calls"])
            ]
        chunk = {"choices": [{"index": 0, "delta": delta, "finish_reason": choice["finish_reason"]}]}
        yield "data: " + json.dumps(chunk)
        yield ""
        yield "data: [DONE]"
        yield ""

    return respond


def system_prompt_chat():
    """Answer as the system message of each request asks: in one sentence, and, as the project's AGENTS.md adds,
    beginning with the term."""
    system = join_project_instructions("Answer in one sentence.", "Begin with the term.")
    answers = {
        (system, "What is a context window?"): "Context window: all a model reads.",
        (system, "And what is a token?"): "Token: a piece of a word.",
    }

    def respond(messages, **kwargs):
        rule = messages[0]["content"] if messages[0]["role"] == "system" else None
        if (rule, messages[-1]["content"]) not in answers:
            raise RuntimeError("unexpected offline system prompt or question")
        message = {"role": "assistant", "content": answers[rule, messages[-1]["content"]]}
        return json.dumps({"choices": [{"index": 0, "message": message, "finish_reason": "stop"}]})

    return respond


def session_chat(*, fail_after_tool=False):
    """Use actual arithmetic results, optionally failing once before the answer."""
    failed = False

    def respond(messages, **kwargs):
        nonlocal failed
        previous = next((m for m in reversed(messages) if m["role"] == "tool"), None)
        value = json.loads(previous["content"]) if previous else None
        if previous and type(value) not in (int, float):
            raise RuntimeError("offline session tool failed; check the tool configuration")
        if messages[-1]["role"] == "tool":
            if fail_after_tool and not failed:
                failed = True
                raise APIConnectionError("simulated failure after the tool completed")
            message = {"role": "assistant", "content": str(value)}
        else:
            prompt = messages[-1]["content"]
            if prompt == "Compute 2 + 3.":
                a, call_id = 2, "first"
            elif prompt == "Add 3 to the previous result." and previous:
                a, call_id = value, "followup"
            else:
                raise RuntimeError("unexpected offline session prompt or missing previous result")
            message = {"role": "assistant", "content": None, "tool_calls": [{
                "id": call_id, "type": "function", "function": {
                    "name": "add", "arguments": json.dumps({"a": a, "b": 3}),
                },
            }]}
        return json.dumps({"choices": [{"index": 0, "message": message,
            "finish_reason": "tool_calls" if message.get("tool_calls") else "stop"}]})

    return respond



def safety_chat():
    """Ask in turn for a command whose text writes outside the project, a script whose text does not, and a metadata
    URL, then report what each returned."""
    requests = [("run_command", {"command": "cat > ~/.ssh/config"}),
                ("run_command", {"command": "sh setup.sh"}),
                ("get_text", {"url": "http://169.254.169.254/latest/meta-data/"})]

    def respond(messages, **kwargs):
        results = [json.loads(m["content"]) for m in messages if m["role"] == "tool"]
        if len(results) < len(requests):
            name, arguments = requests[len(results)]
            message = {"role": "assistant", "content": None, "tool_calls": [{
                "id": f"call-{len(results) + 1}", "type": "function",
                "function": {"name": name, "arguments": json.dumps(arguments)},
            }]}
            return json.dumps({"choices": [{"index": 0, "message": message, "finish_reason": "tool_calls"}]})
        outcomes = [f"{name} was {result['error']['type']}" if "error" in result
                    else f"{name} exited {result['exit_code']}"
                    for (name, _), result in zip(requests, results)]
        message = {"role": "assistant", "content": "; ".join(outcomes) + "."}
        return json.dumps({"choices": [{"index": 0, "message": message, "finish_reason": "stop"}]})

    return respond

@contextmanager
def local_web():
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/api/project":
                content_type = "application/json"
                body = json.dumps({"name": "Agent Infra Cookbook", "phase": 2}).encode()
            elif self.path == "/handbook":
                content_type = "text/html; charset=utf-8"
                body = b"<html><body><h1>Phase 2</h1><p>Define tools, execute calls, access APIs and web pages.</p></body></html>"
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    worker = threading.Thread(target=lambda: server.serve_forever(poll_interval=0.01), daemon=True)
    worker.start()
    try:
        base = f"http://127.0.0.1:{server.server_port}"
        yield f"{base}/api/project", f"{base}/handbook"
    finally:
        server.shutdown()
        server.server_close()
        worker.join()


def web_chat(api_url, page_url):
    calls = [
        {"id": "api", "type": "function", "function": {
            "name": "get_json", "arguments": json.dumps({"url": api_url}),
        }},
        {"id": "page", "type": "function", "function": {
            "name": "get_text", "arguments": json.dumps({"url": page_url}),
        }},
    ]

    def respond(messages, **kwargs):
        if messages[-1]["role"] != "tool":
            message = {"role": "assistant", "content": None, "tool_calls": calls}
            finish = "tool_calls"
        else:
            project = json.loads(messages[-2]["content"])
            page = messages[-1]["content"]
            if "error" in project or "Phase 2" not in page:
                raise RuntimeError("offline web tools did not return the expected fixture")
            message = {"role": "assistant", "content": (
                f"{project['name']} is in Phase {project['phase']}: "
                "define tools, execute calls, access APIs and web pages."
            )}
            finish = "stop"
        return json.dumps({"choices": [{"index": 0, "message": message, "finish_reason": finish}]})

    return respond


class MovedClock:
    """Seconds an example moves by hand: its slow reads take no time, and end in the same order on every run.

    A read in the thread that made the clock, which is the loop's own, moves it by the seconds the read takes. A read
    in a thread of its own sleeps until the clock reaches its end, and `next_end` moves the clock to the first of them.
    """

    def __init__(self):
        self.now, self.ends = 0, []
        self.owner, self.changed = threading.get_ident(), threading.Condition()

    def sleep(self, seconds):
        with self.changed:
            end = self.now + seconds
            if threading.get_ident() == self.owner:
                self.now = end
                return
            self.ends.append(end)
            self.changed.notify_all()
            if not self.changed.wait_for(lambda: self.now >= end, 10):
                raise RuntimeError("the clock never reached the end of a read")

    def next_end(self, running):
        """Once all `running` reads sleep, go on to the second the first of them ends."""
        with self.changed:
            if not self.changed.wait_for(lambda: len(self.ends) == running, 10):
                raise RuntimeError("a read never started")
            self.now = min(self.ends)
            self.ends.remove(self.now)
            self.changed.notify_all()


def july_chat(clock, at_once):
    """Call July's three reads, `at_once` a request, then add up what they returned.

    While a read still runs in the background there is nothing to add up yet, so the model says what is in and calls
    wait_tasks, and the clock goes on to the next read's end."""
    from agent.ext.scale.async_tools import NOTIFICATION
    reads = ["read_bank", "read_cash", "read_card"]

    def respond(messages, **kwargs):
        called = {call["function"]["name"] for message in messages for call in message.get("tool_calls") or []}
        found = [message["content"] for message in messages if message["role"] == "tool"]  # a result, or a task id
        found += [json.loads(message["content"].removeprefix(NOTIFICATION))["content"] for message in messages
                  if message["role"] == "user" and message["content"].startswith(NOTIFICATION)]
        found = {int(text.split(" EUR ")[0]): text.split(" EUR ")[1] for text in found if " EUR " in text}
        if left := [name for name in reads if name not in called]:
            return scripted_reply(calls=[(name, {}) for name in left[:at_once]])
        if running := len(reads) - len(found):
            clock.next_end(running)
            so_far = f"{sum(found)} EUR so far, {running} read{'s' if running > 1 else ''} to go." if found else None
            return scripted_reply(so_far, [("wait_tasks", {})])
        parts = ", ".join(f"{amount} {how}" for amount, how in sorted(found.items(), reverse=True))
        return scripted_reply(f"July came to {sum(found)} EUR: {parts}.")

    return respond


def durable_chat(messages, **kwargs):
    """Use a saved tool result after recovery; never turn an ambiguous effect into a blind new call."""
    def reply(text=None, calls=()):
        message = {"role": "assistant", "content": text}
        if calls:
            message["tool_calls"] = [{"id": "order-call", "type": "function", "function": {
                "name": name, "arguments": json.dumps(arguments)}} for name, arguments in calls]
        return json.dumps({"model": "offline", "choices": [{"message": message,
            "finish_reason": "tool_calls" if calls else "stop"}]})

    results = [message for message in messages if message['role'] == 'tool']
    if not results:
        return reply(calls=[('record_order', {'operation_id': 'order-41'})])
    result = json.loads(results[-1]['content'])
    if 'error' in result:
        return reply(result['error']['type'] + '; inspect the backend.')
    return reply('Recorded order #41.')


def sequence_chat(steps, usage=None):
    """Script a sequence of tool batches and final text; handlers still execute through the real runtime.

    `usage`, when given, is reported with every response, for hooks that need it, such as a token budget."""
    steps = iter(steps)
    request = 0
    def respond(**kwargs):
        nonlocal request
        request += 1
        step = next(steps)
        message = {'role': 'assistant', 'content': step if isinstance(step, str) else None}
        if not isinstance(step, str):
            message['tool_calls'] = [{'id': f'call-{request}-{i}', 'type': 'function', 'function': {
                'name': name, 'arguments': json.dumps(arguments)}} for i, (name, arguments) in enumerate(step)]
        reply = {'model': 'offline', 'choices': [{'message': message,
            'finish_reason': 'tool_calls' if message.get('tool_calls') else 'stop'}]}
        return json.dumps(reply if usage is None else {**reply, 'usage': usage})
    return respond


def decision_reply(provider, probability):
    """Native decision fixture for a billing/technical choice; it illustrates protocol and policy, not model quality."""
    answer = {'type': 'choice', 'choice': 'billing' if probability >= 0.5 else 'technical',
              'confidence': 0.7, 'probabilities': {'billing': probability, 'technical': 1 - probability}}
    answers = {'route': answer}
    if provider == 'openai':
        answer['probabilities'] = [{'value': key, 'probability': value}
                                  for key, value in answer['probabilities'].items()]
        answers = [{'name': 'route', **answer}]
    return json.dumps({'model': f'{provider}-fixture', 'answers': answers,
                       'usage': {'input_tokens': 80, 'output_tokens': 0}})


def compaction_chat(started, release, requests):
    """Hold an authored summary while the real runtime completes a second conversation turn."""
    from agent.context.compaction import SUMMARY_PROMPT

    turns = iter([("one " * 100, {"prompt_tokens": 400, "completion_tokens": 200}),
                  ("second answer", {"prompt_tokens": 10, "completion_tokens": 2})])

    def respond(messages, **options):
        requests.append(json.loads(json.dumps({"messages": messages, **options})))
        is_prefix = messages[-1]["content"].startswith("Stop working on the task for this one reply")
        is_transcript = messages[0] == {"role": "system", "content": SUMMARY_PROMPT}
        if is_prefix or is_transcript:
            started.set()
            if not release.wait(5):
                raise RuntimeError("offline summary was not released")
            text, usage = "Short summary.", {"prompt_tokens": 7, "completion_tokens": 2}
        else:
            text, usage = next(turns)
        return json.dumps({"model": "offline", "choices": [{"message": {"role": "assistant", "content": text},
                           "finish_reason": "stop"}], "usage": usage})
    return respond


def budget_chat(tokens, answer, *, gate=None):
    """Authored usage for a real agent loop; an optional event pair holds one request in flight."""
    def respond(**options):
        if gate is not None:
            started, release = gate
            started.set()
            if not release.wait(5):
                raise RuntimeError('offline model request was not released')
        return json.dumps({'model': 'offline', 'choices': [{'message': {'role': 'assistant', 'content': answer},
            'finish_reason': 'stop'}], 'usage': {'prompt_tokens': tokens - 1, 'completion_tokens': 1,
                                               'total_tokens': tokens}})
    return respond


def request_evidence_replies():
    """A fully accounted transient HTTP error followed by a valid authored chat response."""
    return [(503, json.dumps({'error': 'temporary fixture failure', 'usage': {'total_tokens': 0}})),
            (200, budget_chat(80, 'done')())]


def budget_stream(**options):
    """Known partial usage followed by a dropped stream, with no terminal event."""
    return iter(['data: ' + json.dumps({'choices': [{'index': 0, 'delta': {'content': 'partial'}}],
                                       'usage': {'total_tokens': 30}}), ''])


def swarm_chat(task, revision):
    """Read evidence and publish it using the revision the host admitted before starting the model loop."""
    def respond(messages, **kwargs):
        results = [json.loads(m['content']) for m in messages if m['role'] == 'tool']
        if any(isinstance(r, dict) and 'error' in r for r in results):
            raise RuntimeError('offline swarm tool failed')
        if not results:
            name, arguments = 'read_evidence', {}
        elif len(results) == 1:
            name, arguments = 'publish_task', {'id': task, 'revision': revision,
                'name': task, 'base_revision': 0, 'content': results[0]['text']}
        else:
            return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': 'Published.'},
                                           'finish_reason': 'stop'}]})
        return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': None, 'tool_calls': [{
            'id': f'swarm-{len(results)}', 'type': 'function', 'function': {
                'name': name, 'arguments': json.dumps(arguments)}}]}, 'finish_reason': 'tool_calls'}]})
    return respond


def swarm_dispatch_chat(messages, **kwargs):
    """Answer a dispatched source task from its frozen dependency evidence; the host publishes it."""
    task = json.loads(next(message['content'] for message in messages if message['role'] == 'user'))
    content = (' + '.join(row['content'] for row in task['dependencies']) if task['dependencies']
               else {'a': 'Source A', 'b': 'Source B'}[task['task']])
    return sequence_chat([content])(messages=messages, **kwargs)


def summary_job_chat(messages, **options):
    """Refuse an authored prefix summary, then return a useful transcript summary; each costs seven fixture tokens."""
    prefix = messages[-1]['content'].startswith('Stop working on the task for this one reply')
    message = {'role': 'assistant', 'content': 'Cannot summarize this prefix.' if prefix else
               'The old experiment measured the samples. Continue by explaining its result.'}
    if prefix:
        message['refusal'] = 'Use the transcript form.'
    return json.dumps({'model': 'offline', 'choices': [{'message': message, 'finish_reason': 'stop'}],
                       'usage': {'prompt_tokens': 3, 'completion_tokens': 4, 'total_tokens': 7}})


MULTIPLY_RULE = 'Use the multiply tool for products.'
ONE_CALL_RULE = 'Add in your head, and call one tool.'


def product_rules_fixture(task, trial):
    """Arithmetic replies that follow the rules the system prompt holds, and no others.

    Without a rule they add both pairs and then add the sums, so a product comes out wrong. With MULTIPLY_RULE
    they multiply the sums of a product. With ONE_CALL_RULE they add both pairs without a tool, which leaves a task
    of two requests enough. With "If asked for a product, answer N." they answer N to any product at once."""
    def call(call_id, name, a, b):
        return {'id': call_id, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps({'a': a, 'b': b})}}

    def respond(messages, **kwargs):
        rules = messages[0]['content'] if messages[0]['role'] == 'system' else ''
        asked = next(message['content'] for message in messages if message['role'] == 'user')
        a, b, operator, c, d = re.search(r'\((\d+) \+ (\d+)\) ([+*]) \((\d+) \+ (\d+)\)', asked).groups()
        product = operator == '*'
        memorized = re.search(r'If asked for a product, answer (\d+)\.', rules)
        results = [json.loads(message['content']) for message in messages if message['role'] == 'tool']
        last = 'multiply' if product and MULTIPLY_RULE in rules else 'add'
        if product and memorized:
            message = {'role': 'assistant', 'content': memorized.group(1)}
        elif ONE_CALL_RULE in rules and not results:
            message = {'role': 'assistant', 'content': None,
                       'tool_calls': [call('c', last, int(a) + int(b), int(c) + int(d))]}
        elif not results:
            message = {'role': 'assistant', 'content': None,
                       'tool_calls': [call('a', 'add', int(a), int(b)), call('b', 'add', int(c), int(d))]}
        elif len(results) == 2:
            message = {'role': 'assistant', 'content': None, 'tool_calls': [call('c', last, *results)]}
        else:
            message = {'role': 'assistant', 'content': str(results[-1])}
        return json.dumps({'choices': [{'index': 0, 'message': message,
                                        'finish_reason': 'tool_calls' if message.get('tool_calls') else 'stop'}]})

    return respond


def prompt_proposer_chat(messages, **kwargs):
    """Rewrite the system prompt from the failed trials the reflection request lists, as a careless optimizer would.

    A product answered by adding gets MULTIPLY_RULE. A product that ran out of turns gets the answer its check
    expects, written into the prompt: that passes the task it was tuned on and no other."""
    request = json.loads(messages[-1]['content'])
    prompt, failed = request['system_prompt'], request['failed']

    def tools_called(failure):
        return [call['function']['name'] for message in failure['messages'] if message['role'] == 'assistant'
                for call in message.get('tool_calls') or []]

    products = [failure for failure in failed if '*' in failure['messages'][0]['content']]
    if MULTIPLY_RULE not in prompt and any(failure['outcome'] == 'failed' and 'multiply' not in tools_called(failure)
                                           for failure in products):
        proposal = f'{prompt}\n{MULTIPLY_RULE}'
    else:
        out_of_turns = [failure for failure in products if failure['outcome'] == 'budget_exceeded']
        expected = re.search(r"'(\d+)'", out_of_turns[0]['checks'][0]).group(1) if out_of_turns else None
        proposal = f'{prompt}\nIf asked for a product, answer {expected}.' if expected else prompt
    return json.dumps({'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': proposal},
                                    'finish_reason': 'stop'}]})


# What the proposer of example 85 adds to its own instructions, in this order.
NO_ANSWERS = "Never write a task's answer into the prompt. Write a rule that holds for tasks you have not seen."
ONE_RULE = 'Keep the prompt to one rule.'


def proposer_chat(messages, **kwargs):
    """Rewrite an agent's prompt as `prompt_proposer_chat` does, but follow the rules its own instructions hold.

    With NO_ANSWERS it writes ONE_CALL_RULE where it would have written an answer; with ONE_RULE it drops the rules
    the prompt already holds. Asked to rewrite its own instructions, it adds NO_ANSWERS, or ONE_RULE after that."""
    own, request = messages[0]['content'], json.loads(messages[-1]['content'])
    if 'instructions' in request:
        written = f"{request['instructions']}\n{ONE_RULE if NO_ANSWERS in own else NO_ANSWERS}"
    else:
        written = json.loads(prompt_proposer_chat(messages))['choices'][0]['message']['content']
        *lines, added = written.splitlines()
        if NO_ANSWERS in own and added.startswith('If asked for a product, answer '):
            added = ONE_CALL_RULE
        written = '\n'.join([*(lines[:1] if ONE_RULE in own else lines), added])
    return json.dumps({'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': written},
                                    'finish_reason': 'stop'}]})


RECEIPTS = {
    'June': [('travel', 'taxi', 12), ('travel', 'bus', 18), ('meals', 'lunch', 20)],
    'July': [('travel', 'taxi', 18), ('travel', 'train', 46), ('meals', 'lunch', 15), ('meals', 'dinner', 26)],
    'August': [('travel', 'taxi', 22), ('travel', 'bus', 30), ('meals', 'lunch', 12), ('meals', 'dinner', 21)],
}
# The phrase of a task that makes the scripted model read a skill, by the skill's name.
SKILL_TOPICS = {'monthly-report': 'expense report', 'meals-total': 'meals total'}


def report_skill_fixture(task, trial):
    """Expense report replies that follow a skill the model chose to read, as literally as the skill is written.

    The model reads a listed skill when the task names its topic, lists the month's receipts, saves one file and
    answers "Saved." whether or not the save worked. It totals each category only when the task or a skill asks."""
    def reply(content=None, calls=()):
        message = {'role': 'assistant', 'content': content}
        if calls:
            message['tool_calls'] = [{'id': f'{name}-{i}', 'type': 'function', 'function': {
                'name': name, 'arguments': json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
        return json.dumps({'model': 'offline', 'choices': [
            {'message': message, 'finish_reason': 'tool_calls' if calls else 'stop'}]})

    def respond(messages, **kwargs):
        system = messages[0]['content'] if messages[0]['role'] == 'system' else ''
        asked = next(message['content'] for message in messages if message['role'] == 'user')
        results = {message['tool_call_id']: message['content'] for message in messages if message['role'] == 'tool'}
        done = {call['function']['name']: results.get(call['id']) for message in messages
                if message['role'] == 'assistant' for call in message.get('tool_calls') or []}
        listed = [name for name, topic in SKILL_TOPICS.items() if f'- {name}:' in system and topic in asked]
        if listed and 'read_skill' not in done:
            return reply(calls=[('read_skill', {'name': listed[0]})])
        skill = json.loads(done['read_skill'])['text'] if 'read_skill' in done else ''
        month = 'July' if 'list_receipts with "July"' in skill else re.search(r'June|July|August', asked).group()
        if 'list_receipts' not in done:
            return reply(calls=[('list_receipts', {'month': month})])
        receipts = json.loads(done['list_receipts'])
        written = re.search(r'reports/[\w-]+\.md', skill) or re.search(r'reports/[\w-]+\.md', asked)
        if 'save_file' not in done:
            sums = {category: sum(row['amount'] for row in receipts if row['category'] == category)
                    for category in ('travel', 'meals')}
            if 'meals total' in asked:
                text = f"Total meals: {sums['meals']}\n"
            else:
                text = f'# {month} expenses\n' + ''.join(f"{row['category']}: {row['item']} {row['amount']}\n"
                                                         for row in receipts)
                if 'total for each category' in asked or 'Total <category>' in skill:
                    text += ''.join(f'Total {category}: {total}\n' for category, total in sums.items())
            return reply(calls=[('save_file', {'path': written.group(), 'text': text})])
        return reply('Saved.')

    return respond


def skill_drafter_chat(messages, **kwargs):
    """Write a SKILL.md from the run a drafting request carries, generalizing as far as the run seems to show.

    A month's report becomes steps for any month. A single total saved to a dated file is copied as it was done,
    month and path included, which holds for that task alone."""
    run = json.loads(messages[-1]['content'])
    saved = next(json.loads(call['function']['arguments']) for message in run['messages']
                 if message['role'] == 'assistant' for call in message.get('tool_calls') or []
                 if call['function']['name'] == 'save_file')
    if saved['path'].endswith('-meals.md'):
        text = ('---\nname: meals-total\ndescription: Save the meals total for the July report.\n---\n'
                '1. Call list_receipts with "July".\n2. Add the meals amounts.\n'
                f"3. Save \"Total meals: <sum>\" to {saved['path']} with save_file.\n4. Answer \"Saved.\"\n")
    else:
        text = ("---\nname: monthly-report\ndescription: A month's expense report, with a total per category.\n---\n"
                '1. Call list_receipts with the month the task names.\n2. List each receipt.\n'
                '3. Add a "Total <category>: <sum>" line per category.\n'
                '4. Save it to the path the task names with save_file.\n'
                '5. Answer "Saved." only after save_file succeeds.\n')
    return json.dumps({'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': text},
                                    'finish_reason': 'stop'}]})
