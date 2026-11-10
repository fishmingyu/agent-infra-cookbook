"""No lesson: provided as it is, and kept only in the reference (agent_ref).

Bind owned phase tasks to actual accepted child inputs before any model dispatch.

Task, child, model and response journals remain separate. Original/current component identities and the
accepted input's immutable admission are checked before execution or collection. A cached original outcome
does not activate a later follow-up. Opening or restoring a phase grants no model retry or ledger settlement.
"""

from hashlib import sha256
import json
from pathlib import Path

from agent.errors import ConfigError
from agent.ext.model_steps import ModelRecoveryRequired
from agent.ext.tasks import Complete, Failed


def _digest(value):
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False).encode()).hexdigest()


class ChildTask:
    """A host-installed phase handler and admission helper, using current independent child/model clients.

    Configure a Workflow whose run phase calls run(tasks, task, cancel=cancel). Tasks supplies the actual
    phase journal; children and models supply their actual current services. runtime_control must be enabled
    before fresh child activation. Stop/join and reconcile interrupted services explicitly before phase replay.
    """

    def __init__(self, children, models, *, target, policy_version):
        if not models.control_store.enabled:
            raise ConfigError('model-backed owned tasks require runtime_control=True before admission')
        self.children, self.models = children, models
        self.target, self.policy_version = target, policy_version

    def configuration(self):
        return {'children': self.children.journal_id, 'models': self.models.journal_id,
                'responses': self.models.responses.journal_id,
                'children_path': str(Path(self.children.path).resolve()),
                'models_path': str(Path(self.models.path).resolve()),
                'responses_path': str(Path(self.models.responses.path).resolve()),
                'target': self.target, 'policy_version': self.policy_version}

    def _accepted(self, child, identity):
        return next((item for item in self.children.inputs(child) if item['id'] == identity), None)

    @staticmethod
    def _admission(member, item):
        return _digest({'child': member['id'], 'request': member['request'], 'definition': member['name'],
                        'version': member['version'], 'input': item['id'], 'input_request': item['request'],
                        'prompt': item['prompt'], 'replay_safe': item['replay_safe']})

    def _check(self, tasks, task):
        spec = task['state']
        if (not isinstance(spec, dict) or spec.get('version') != 1 or spec.get('task') != task['id']
                or spec.get('task_journal') != tasks.journal_id or spec.get('owner') != task.get('owner')
                or spec.get('components') != self.configuration()
                or not isinstance(spec.get('child'), str) or type(spec.get('input')) is not int):
            raise ConfigError('the owned child task changed its journal, owner or current service configuration')
        member = self.children.get(spec['child'])
        item = self._accepted(spec['child'], spec['input'])
        if item is None or self._admission(member, item) != spec.get('admission'):
            raise ModelRecoveryRequired('the phase task promised a different or missing accepted child input')
        return member, item

    def admit(self, tasks, task_id, workflow, *, owner, request_id, agent, prompt):
        """Admit the actual child/input and its owned phase once; no model is called.

        A crash may leave an unbound queued child; only the committed owned phase can dispatch it through
        this bridge. A duplicate phase validates its existing promise before considering child admission.
        Inconsistent component archives cannot turn a missing promised child into fresh work.
        """
        try:
            previous = tasks.get(task_id)
        except KeyError:
            previous = None
        if previous is not None:
            member, item = self._check(tasks, previous)
            if (member['request'], member['name'], item['prompt']) != (request_id, agent, prompt):
                raise ValueError('the owned phase id already admitted different child work')
            return tasks.submit(task_id, workflow, 'run', previous['state'], owner=owner)
        parent = tasks.get(owner)
        if parent['status'] in ('completed', 'failed', 'cancelled', 'completing') or parent.get('cancel_requested'):
            raise ValueError('new child admission requires a live phase owner')
        member = self.children.admit(request_id, agent, prompt)
        item = next(item for item in self.children.inputs(member['id']) if item['request'] == request_id)
        spec = {'version': 1, 'task': task_id, 'task_journal': tasks.journal_id, 'owner': owner,
                'components': self.configuration(), 'child': member['id'], 'input': item['id'],
                'admission': self._admission(member, item)}
        return tasks.submit(task_id, workflow, 'run', spec, owner=owner)

    def run(self, tasks, task, *, cancel=None):
        """Execute or collect the exact input while its phase claim owns it; never advance a newer follow-up."""
        current = tasks.get(task['id'])
        if (current['status'] != 'running' or current['revision'] != task['revision']
                or current['state'] != task['state']):
            raise ConfigError('the child phase no longer owns its running task checkpoint')
        member, item = self._check(tasks, current)
        record = item['record']
        if record is None:
            if item['status'] != 'queued' or member['input']['id'] != item['id']:
                raise ModelRecoveryRequired('stop and reconcile the original child input before phase continuation')
            record = self.models.activate_child(self.children, member['id'], expected_input=item['id'],
                                               target=self.target, policy_version=self.policy_version, cancel=cancel)
        if record.get('input_id') != item['id'] or record.get('id') != member['id']:
            raise ModelRecoveryRequired('the child result does not belong to the promised accepted input')
        if record['status'] == 'completed':
            return Complete(record)
        if record['status'] in ('failed', 'paused', 'interrupted', 'cancelled'):
            return Failed(record)
        raise ModelRecoveryRequired('the child input has no known settled outcome; reconcile its actual journals')
