"""Always offline: persist three native results, recover a lost return and retain refusal/unknown usage."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from agent.ext.evaluation.budget import TokenLedger
from agent.ext.decisions.decision_journal import DecisionDefinition, DecisionJournal
from agent.ext.decisions.decisions import ChoicePolicy, estimate_decision_input
from agent.ext.recovery.requests import RequestJournal
from agent.model.decisions import DecisionClient, Question
from examples._offline import decision_reply


class AccountThenFail:
    """An authored observer failure after recording usage; the native response has already been captured."""
    def __init__(self, delegate):
        self.id, self.delegate = delegate.id, delegate

    def record(self, *args, **options):
        self.delegate.record(*args, **options)
        raise RuntimeError('authored observation failure after accounting')


def main():
    calls = []
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass
        def do_POST(self):
            self.rfile.read(int(self.headers['Content-Length']))
            provider, mode = self.path.strip('/').split('/')
            calls.append(provider)
            data = json.loads(decision_reply(provider, .95))
            if mode == 'refusal':
                data['answers'] = ([{'name': 'route', 'type': 'refusal'}] if provider == 'openai'
                                   else {'route': {'type': 'refusal'}})
                del data['usage']
            body = json.dumps(data).encode()
            self.send_response(200)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = Thread(target=server.serve_forever, kwargs={'poll_interval': .01}, daemon=True)
    thread.start()
    try:
        with TemporaryDirectory() as directory:
            root = Path(directory)
            ledger = TokenLedger(root / 'tokens.sqlite', 'decision-job', 2000)
            requests = RequestJournal(root / 'requests.sqlite')
            questions = (Question('route', 'choice', 'Which queue handles this?',
                                 choices={'billing': 'Charges', 'technical': 'Product failures'}),)
            def spec(name, provider, mode='known'):
                admit = ledger.observer(name, estimate=estimate_decision_input, reserve_output=16)
                observer = requests.observer(name, protocol='native-' + provider, target='owned local fixture',
                    policy_version='support-v1',
                    admit=(lambda body: AccountThenFail(admit(body))) if mode == 'failure' else admit)
                client = DecisionClient(provider, provider+'-fixture', api_key='offline', on_attempt=observer,
                    endpoint=f'http://127.0.0.1:{server.server_port}/{provider}/{mode}')
                return DecisionDefinition(name, client, questions)
            definitions = [spec(provider, provider) for provider in ('jev', 'pplx', 'openai')]
            definitions += [spec('lost-return', 'openai', 'failure'), spec('refusal', 'pplx', 'refusal')]
            saved = DecisionJournal(root / 'decisions.sqlite', definitions, scope='support')
            policy = ChoicePolicy()
            for provider in ('jev', 'pplx', 'openai'):
                job = saved.submit(provider+'-ticket', provider, 'Charged twice.')
                saved.run(job['id'])
                reopened = DecisionJournal(saved.path, definitions, scope='support')
                restored = reopened.run(job['id'])
                route = policy.select(restored.answers['route'])
                print(f'{provider}: {route}; source requests={calls.count(provider)}')
            job = saved.submit('lost-ticket', 'lost-return', 'Charged twice.')
            try:
                saved.run(job['id'])
            except RuntimeError:
                pass
            [attempt] = saved.attempts(job['id'])
            print('response saved despite observer failure:', attempt['raw'] is not None)
            before = len(calls)
            reopened = DecisionJournal(saved.path, definitions, scope='support')
            reopened.recover(job['id'], reopened.get(job['id'])['revision'], actor='host',
                             reason='fixture invocation returned; saved response inspected')
            reopened.run(job['id'])
            print('recovered without another request:', len(calls) == before)
            print('known usage:', ledger.snapshot()['spent'])
            refused = saved.submit('refused-ticket', 'refusal', 'Ambiguous request.')
            saved.run(refused['id'])
            restored = reopened.run(refused['id'])
            print('refusal restored:', policy.select(restored.answers['route']))
            print('missing usage stays unknown:', restored.usage is None and ledger.snapshot()['uncertain'] == 1)
    finally:
        server.shutdown()
        server.server_close()
        thread.join(5)


if __name__ == '__main__':
    main()
