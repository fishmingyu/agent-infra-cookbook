"""Native decisions and chat share an allowance, offline through a real local HTTP server.

All response probabilities and token counts are authored fixtures, not provider
measurements. Cancellation withholds the decision while preserving known usage.
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading

from agent import Agent, ScriptedClient
from agent.errors import Cancelled, ConfigError
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.decisions.decisions import estimate_decision_input
from agent.model.decisions import DecisionClient, Question
from examples._offline import budget_chat, decision_reply


cancel = threading.Event()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        self.rfile.read(int(self.headers['Content-Length']))
        provider, mode = self.path.strip('/').split('/')
        data = json.loads(decision_reply(provider, 0.95))
        if mode == 'unknown':
            del data['usage']
        elif mode == 'cancel':
            cancel.set()
        body = json.dumps(data).encode()
        self.send_response(200)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
worker = threading.Thread(target=server.serve_forever, kwargs={'poll_interval': 0.01})
worker.start()
try:
    with TemporaryDirectory() as directory:
        ledger = TokenLedger(Path(directory) / 'tokens.db', 'support-job', 2000)
        parent = Agent(model='chat-fixture', client=ScriptedClient(budget_chat(20, 'Prepared.'),
                       on_attempt=ledger.observer('parent')))
        parent.run('Prepare.', max_tokens=100)
        questions = [Question('route', 'choice', 'Choose a support queue.',
                             choices={'billing': 'Charges', 'technical': 'Product failures'})]

        def native(provider, mode='known'):
            return DecisionClient(provider, f'{provider}-fixture', api_key='offline',
                endpoint=f'http://127.0.0.1:{server.server_port}/{provider}/{mode}',
                on_attempt=ledger.observer(provider, estimate=estimate_decision_input, reserve_output=16))

        for provider in ('jev', 'pplx', 'openai'):
            result = native(provider).decide('Charged twice.', questions)
            print(f"{provider}: {result.answers['route'].value}; shared spent={ledger.snapshot()['spent']}")
        try:
            native('openai', 'cancel').decide('Charged twice.', questions, cancel=cancel)
        except Cancelled:
            print('cancelled reply withheld; shared spent=' + str(ledger.snapshot()['spent']))
        native('pplx', 'unknown').decide('Charged twice.', questions)
        try:
            parent.run('Continue.', max_tokens=100)
        except ConfigError:
            print('unknown decision usage blocks chat: True')
        row = ledger.attempts()[-1]
        ledger.resolve(row['id'], row['revision'], 90, actor='host', reason='authored provider accounting receipt')
        print('after host reconciliation: ' + str(ledger.snapshot()['spent']))
finally:
    server.shutdown()
    server.server_close()
    worker.join(5)
