"""No lesson: provided as it is, and kept only in the reference (agent_ref).

Transaction-local task ownership, invocation-end evidence and durable dependency selections.

DurableTasks owns the connection, revisioned task writes and phase execution. This helper runs no handler.
Its caller holds the task transaction for every write. Waits, held outcomes and invocation ends are JSON
records in that same journal; neither a cancellation mark nor a missing local Future proves settlement.
"""

from hashlib import sha256
import json


def _json(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False)


def _digest(value):
    return sha256(_json(value).encode()).hexdigest()


def _read(body, digest):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('duplicate task graph record key')
            result[key] = value
        return result
    def invalid(value):
        raise ValueError('non-finite task graph record')
    value = json.loads(body, object_pairs_hook=unique, parse_constant=invalid)
    if _digest(value) != digest:
        raise ValueError('task graph record digest mismatch')
    return value


class TaskGraph:
    """Use the task journal's transaction and public read/save hooks; publish no independent effects.

    Enabling is an atomic version-two upgrade at the first owned admission or wait. Old readers refuse the
    new store. Legacy tasks keep their snapshot shape. Immutable metadata is checked against actual task
    admissions; partial archives and missing promised children require reconciliation, not new admission.
    """

    TABLES = {'phase_owners', 'phase_waits', 'phase_ends', 'phase_outcomes', 'phase_cancellations'}

    def __init__(self, db, journal_id, get, tasks, save):
        self.db, self.journal_id, self.get, self.tasks, self.save = db, journal_id, get, tasks, save
        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if not self.enabled and self.TABLES & tables:
            raise ValueError('task ownership/wait records require a version-two archive')
        if self.enabled:
            if not self.TABLES <= tables:
                raise ValueError('incomplete task ownership/wait archive')
            parents = {}
            for identity, admission in db.execute('SELECT id,admission FROM phase_tasks'):
                admitted = json.loads(admission)
                actual = self.owner(identity)
                if len(admitted) == 5 and (not isinstance(admitted[4], dict)
                        or set(admitted[4]) != {'owner'} or not isinstance(admitted[4]['owner'], str)
                        or not admitted[4]['owner'] or actual != admitted[4]['owner']):
                    raise ValueError('a promised task owner disappeared from the archive')
                if actual is not None:
                    parents[identity] = actual
            for identity, in db.execute('SELECT task FROM phase_owners'):
                self.owner(identity)
            for identity in parents:
                trail, current = set(), identity
                while current in parents:
                    if current in trail:
                        raise ValueError('cycle in stored task ownership')
                    trail.add(current)
                    current = parents[current]
            for identity, revision in db.execute('SELECT task,revision FROM phase_waits'):
                self.wait(identity, revision)
            for identity, claim in db.execute('SELECT task,claim FROM phase_ends'):
                self.end_receipt(identity, claim)

    @property
    def enabled(self):
        return self.db.execute('PRAGMA user_version').fetchone()[0] == 2

    def enable(self):
        """Enable inside the caller's write transaction; never turn a partial version-two archive into empty state."""
        if self.enabled:
            return
        schema = '''
        CREATE TABLE phase_owners (task TEXT PRIMARY KEY, body TEXT NOT NULL, digest TEXT NOT NULL);
        CREATE TABLE phase_waits (task TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL,
            digest TEXT NOT NULL, receipt TEXT, receipt_digest TEXT, PRIMARY KEY(task,revision));
        CREATE TABLE phase_ends (task TEXT NOT NULL, claim INTEGER NOT NULL, body TEXT NOT NULL,
            digest TEXT NOT NULL, PRIMARY KEY(task,claim));
        CREATE TABLE phase_outcomes (task TEXT PRIMARY KEY, body TEXT NOT NULL, digest TEXT NOT NULL);
        CREATE TABLE phase_cancellations (task TEXT PRIMARY KEY, actor TEXT NOT NULL, reason TEXT NOT NULL);
        '''
        for statement in schema.split(';'):
            if statement.strip():
                self.db.execute(statement)
        self.db.execute('PRAGMA user_version=2')

    def admission(self, task):
        row = self.db.execute('SELECT admission FROM phase_tasks WHERE id=?', (task,)).fetchone()
        if row is None:
            raise ValueError('a promised task is missing from its ownership/wait archive: ' + task)
        return _digest(json.loads(row[0]))

    def owner(self, task):
        if not self.enabled:
            return None
        row = self.db.execute('SELECT body,digest FROM phase_owners WHERE task=?', (task,)).fetchone()
        if row is None:
            return None
        value = _read(*row)
        if (not isinstance(value, dict) or set(value) != {'task', 'parent', 'admission', 'parent_admission'}
                or value['task'] != task or not isinstance(value['parent'], str) or not value['parent']
                or value['parent'] == task or value['admission'] != self.admission(task)
                or value['parent_admission'] != self.admission(value['parent'])):
            raise ValueError('invalid task ownership binding')
        stored = json.loads(self.db.execute('SELECT admission FROM phase_tasks WHERE id=?', (task,)).fetchone()[0])
        if len(stored) != 5 or stored[4] != {'owner': value['parent']}:
            raise ValueError('task ownership differs from its admitted input')
        return value['parent']

    def admit(self, task, parent):
        """Bind an actual new admission to a live parent; called after its task row was inserted."""
        self.enable()
        owner = self.get(parent)
        if parent == task or owner['status'] in ('completed', 'failed', 'cancelled', 'completing'):
            raise ValueError('new owned work requires an existing live parent')
        if owner.get('cancel_requested'):
            raise ValueError('a cancellation-marked parent cannot acquire children')
        value = {'task': task, 'parent': parent, 'admission': self.admission(task),
                 'parent_admission': self.admission(parent)}
        self.db.execute('INSERT INTO phase_owners VALUES (?,?,?)', (task, _json(value), _digest(value)))

    def children(self, task):
        if not self.enabled:
            return []
        return [row[0] for row in self.db.execute('SELECT task FROM phase_owners ORDER BY rowid')
                if self.owner(row[0]) == task]

    def project(self, task):
        """Add only enabled graph data to a stored snapshot; ordinary legacy records keep their keys."""
        if not self.enabled:
            return task
        owner = self.owner(task['id'])
        if owner is not None:
            task['owner'] = owner
        cancellation = self.db.execute('SELECT actor,reason FROM phase_cancellations WHERE task=?',
                                        (task['id'],)).fetchone()
        if cancellation is not None:
            if any(not isinstance(value, str) or not value.strip() for value in cancellation):
                raise ValueError('invalid stored task cancellation identity')
            task['cancel_requested'] = True
        if task['status'] == 'waiting':
            record = self.wait(task['id'], task['revision'])
            if (record['receipt'] is not None or record['spec']['phase'] != task['phase']
                    or record['spec']['state_digest'] != _digest(task['state'])):
                raise ValueError('waiting checkpoint differs from its exact dependency record')
            task['wait'] = record['spec']
        if task['status'] == 'completing':
            task['outcome_status'] = self.held(task)['status']
        return task

    def ended(self, task, claim, *, kind, actor=None, reason=None):
        """Record this exact invocation's return/raise, or an explicit host's stopped-owner join."""
        if not self.enabled:
            return None
        row = self.db.execute('SELECT invocation FROM phase_invocations WHERE task=? AND revision=?',
                              (task, claim)).fetchone()
        started = self.db.execute("SELECT 1 FROM phase_events WHERE task=? AND revision=? AND action='started'",
                                  (task, claim)).fetchone()
        if row is None and not (kind == 'joined' and started is not None):
            raise ValueError('invocation-end evidence requires its actual running claim')
        existing = self.end_receipt(task, claim)
        if existing is not None:
            return existing
        value = {'task': task, 'claim': claim, 'invocation': row[0] if row is not None else None,
                 'admission': self.admission(task),
                 'kind': kind, 'actor': actor, 'reason': reason}
        self.db.execute('INSERT INTO phase_ends VALUES (?,?,?,?)', (task, claim, _json(value), _digest(value)))
        return value

    def end_receipt(self, task, claim):
        """Read checked claim-end evidence; absence remains unknown and never writes a joined receipt."""
        if not self.enabled:
            return None
        row = self.db.execute('SELECT body,digest FROM phase_ends WHERE task=? AND claim=?', (task, claim)).fetchone()
        if row is None:
            return None
        value = _read(*row)
        invocation = self.db.execute('SELECT invocation FROM phase_invocations WHERE task=? AND revision=?',
                                     (task, claim)).fetchone()
        started = self.db.execute("SELECT 1 FROM phase_events WHERE task=? AND revision=? AND action='started'",
                                  (task, claim)).fetchone()
        if (not isinstance(value, dict) or value.get('task') != task or type(value.get('claim')) is not int
                or value['claim'] != claim or claim < 1
                or value.get('admission') != self.admission(task)
                or value.get('kind') not in ('returned', 'raised', 'joined')
                or invocation is None and (value['kind'] != 'joined' or started is None)
                or value.get('invocation') != (invocation[0] if invocation is not None else None)
                or value['kind'] == 'joined' and any(not isinstance(value.get(key), str) or not value[key].strip()
                                                    for key in ('actor', 'reason'))):
            raise ValueError('invocation-end receipt changed its binding')
        return value

    def unfinished(self, task):
        return [row[0] for row in self.db.execute("SELECT revision FROM phase_events WHERE task=? "
                "AND action='started' ORDER BY revision", (task,)) if self.end_receipt(task, row[0]) is None]

    def settled(self, task, trail=None):
        """A completed result is known; a cancellation also needs joined invocations and drained children."""
        current = self.get(task)
        if current['status'] in ('completed', 'failed'):
            return True
        if current['status'] != 'cancelled' or self.unfinished(task):
            return False
        trail = set() if trail is None else trail
        if task in trail:
            raise ValueError('cycle in stored task ownership')
        return all(self.settled(child, {*trail, task}) for child in self.children(task))

    def drained(self, task):
        return all(self.settled(child) for child in self.children(task))

    def terminal(self, task, after, status):
        """Hold an immutable decided result while owned work is live; no further handler may run for it."""
        if not self.enabled or self.drained(task['id']):
            return after
        value = {'task': task['id'], 'admission': self.admission(task['id']), 'status': status,
                 'result_digest': _digest(after['result'])}
        self.db.execute('INSERT INTO phase_outcomes VALUES (?,?,?)',
                         (task['id'], _json(value), _digest(value)))
        if status == 'failed':
            for child in self.children(task['id']):
                if not self.settled(child):
                    self.cancel(self.get(child), 'held failure', 'the owner has a decided failure outcome')
        after['status'] = 'completing'
        return after

    def held(self, task):
        row = self.db.execute('SELECT body,digest FROM phase_outcomes WHERE task=?', (task['id'],)).fetchone()
        if row is None:
            raise ValueError('a completing task lost its decided outcome')
        value = _read(*row)
        if (not isinstance(value, dict) or value.get('task') != task['id']
                or value.get('admission') != self.admission(task['id'])
                or value.get('status') not in ('completed', 'failed')
                or value.get('result_digest') != _digest(task['result'])):
            raise ValueError('a held task outcome changed')
        return value

    def cancel(self, task, actor, reason):
        """Propagate intent down actual ownership only; keep held outcomes and live invocation evidence."""
        todo, seen = [task['id']], set()
        while todo:
            identity = todo.pop(0)
            if identity in seen:
                raise ValueError('cycle in stored task ownership')
            seen.add(identity)
            current = self.get(identity)
            todo.extend(self.children(identity))
            if current['status'] in ('completed', 'failed', 'cancelled') or current.get('cancel_requested'):
                continue
            self.db.execute('INSERT OR IGNORE INTO phase_cancellations VALUES (?,?,?)',
                             (identity, actor, reason))
            after = dict(current, until=None,
                         status='completing' if current['status'] == 'completing' else 'cancelled')
            self.save(current, after, 'cancel_requested', actor, reason)

    def _edges(self, task):
        current = self.get(task)
        edges = [child for child in self.children(task) if not self.settled(child)]
        if current['status'] == 'waiting':
            edges.extend(item['id'] for item in current['wait']['dependencies'])
        return edges

    def park(self, task, after, on, policy):
        """Publish an exact dependency set with the waiting transition; owner edges participate in cycle checks."""
        self.enable()
        if policy not in ('allSettled', 'failFast') or not on or len(set(on)) != len(on):
            raise ValueError('wait needs distinct dependencies and a known join policy')
        dependencies = []
        for identity in on:
            target = self.get(identity)
            if policy == 'failFast' and self.owner(identity) != task['id']:
                raise ValueError('failFast can cancel only the waiting task\'s actual owned children')
            dependencies.append({'id': identity, 'admission': self.admission(identity)})
            todo, seen = [identity], set()
            while todo:
                vertex = todo.pop()
                if vertex == task['id']:
                    raise ValueError('wait closes an ownership/dependency cycle')
                if vertex not in seen:
                    seen.add(vertex)
                    todo.extend(self._edges(vertex))
        value = {'version': 1, 'journal': self.journal_id, 'task': task['id'],
                 'admission': self.admission(task['id']), 'phase': after['phase'],
                 'state_digest': _digest(after['state']), 'policy': policy, 'dependencies': dependencies}
        previous = self.db.execute('SELECT digest FROM phase_waits WHERE task=? ORDER BY revision DESC LIMIT 1',
                                   (task['id'],)).fetchone()
        if previous is not None and previous[0] == _digest(value):
            raise ValueError('a repeated wait must change its checkpoint or dependency set')
        self.db.execute('INSERT INTO phase_waits VALUES (?,?,?,?,NULL,NULL)',
                         (task['id'], task['revision'] + 1, _json(value), _digest(value)))
        return dict(after, status='waiting', until=None)

    def wait(self, task, revision=None):
        """Read a checked wait and any immutable selection; no scheduling, recovery or new source read is granted."""
        if not self.enabled:
            return None
        query = 'SELECT revision,body,digest,receipt,receipt_digest FROM phase_waits WHERE task=?'
        args = (task,)
        if revision is not None:
            query += ' AND revision=?'
            args += (revision,)
        row = self.db.execute(query + ' ORDER BY revision DESC LIMIT 1', args).fetchone()
        if row is None:
            if revision is not None:
                raise ValueError('the waiting task lost its exact dependency record')
            return None
        spec = _read(row[1], row[2])
        if (type(row[0]) is not int or row[0] < 1
                or not isinstance(spec, dict) or type(spec.get('version')) is not int or spec['version'] != 1
                or spec.get('journal') != self.journal_id or spec.get('task') != task
                or spec.get('admission') != self.admission(task) or spec.get('policy') not in ('allSettled', 'failFast')
                or not isinstance(spec.get('phase'), str) or not spec['phase']
                or not isinstance(spec.get('state_digest'), str) or len(spec['state_digest']) != 64
                or any(c not in '0123456789abcdef' for c in spec['state_digest'])
                or not isinstance(spec.get('dependencies'), list) or not spec['dependencies']):
            raise ValueError('invalid stored dependency wait')
        for item in spec['dependencies']:
            if (not isinstance(item, dict) or not isinstance(item.get('id'), str) or not item['id']
                    or item['id'] == task
                    or item.get('admission') != self.admission(item['id'])):
                raise ValueError('wait dependency admission changed or disappeared')
        identities = [item['id'] for item in spec['dependencies']]
        if len(set(identities)) != len(identities):
            raise ValueError('duplicate stored wait dependency')
        if spec['policy'] == 'failFast' and any(self.owner(identity) != task for identity in identities):
            raise ValueError('a stored failFast wait lost its actual owned dependencies')
        if (row[3] is None) != (row[4] is None):
            raise ValueError('dependency receipt digest is missing')
        receipt = _read(row[3], row[4]) if row[3] is not None else None
        if receipt is not None and (not isinstance(receipt, dict)
                                    or receipt.get('wait_digest') != row[2] or receipt.get('revision') != row[0]
                                    or receipt.get('task') != task):
            raise ValueError('dependency selection belongs to another wait')
        if receipt is not None:
            outcomes = receipt.get('outcomes')
            if (not isinstance(outcomes, list) or len(outcomes) != len(identities)
                    or any(not isinstance(item, dict) or item.get('id') != identities[n]
                           or type(item.get('revision')) is not int or item['revision'] < 0
                           or item.get('status') not in ('completed', 'failed', 'cancelled')
                           or not {'state', 'result'} <= item.keys() for n, item in enumerate(outcomes))):
                raise ValueError('invalid stored dependency selection')
        return {'revision': row[0], 'digest': row[2], 'spec': spec, 'receipt': receipt}

    def _failed_join(self, task):
        if task['status'] != 'waiting' or task['wait']['policy'] != 'failFast':
            return []
        members = [self.get(item['id']) for item in task['wait']['dependencies']]
        if any(item['status'] in ('failed', 'cancelled') or item['status'] == 'completing'
               and self.held(item)['status'] == 'failed' for item in members):
            return [item for item in members if not self.settled(item['id'])
                    and item['status'] != 'cancelled' and not item.get('cancel_requested')]
        return []

    def advice(self):
        """Read ready waits/finalizations and blockers without committing or invoking a handler."""
        ready, finalize, blocked, cancel = [], [], [], []
        if not self.enabled:
            return {'ready': ready, 'finalize': finalize, 'blocked': blocked, 'cancel': cancel}
        for task in self.tasks():
            if task['status'] == 'waiting':
                if self._failed_join(task):
                    cancel.append(task['id'])
                remaining = [item['id'] for item in task['wait']['dependencies'] if not self.settled(item['id'])]
                (blocked if remaining else ready).append(
                    {'task': task['id'], 'on': remaining} if remaining else task['id'])
            elif task['status'] == 'completing' and self.drained(task['id']):
                finalize.append(task['id'])
        return {'ready': ready, 'finalize': finalize, 'blocked': blocked, 'cancel': cancel}

    def reconcile(self):
        """Commit ready selections and held outcomes on the host; invoke no handler or stopped-owner recovery."""
        changed = []
        if not self.enabled:
            return changed
        for task in self.tasks():
            for member in self._failed_join(task):
                self.cancel(member, 'owned join', 'another selected owned dependency did not complete')
        # A finalization can release another owner or wait. Iterate pure journal transitions to a fixed point.
        while True:
            advice = self.advice()
            if not advice['ready'] and not advice['finalize']:
                break
            for identity in advice['finalize']:
                task = self.get(identity)
                self.save(task, dict(task, status=self.held(task)['status']), 'finalized')
                changed.append(identity)
            for identity in advice['ready']:
                task, wait = self.get(identity), self.wait(identity)
                outcomes = [{key: self.get(item['id'])[key] for key in
                             ('id', 'revision', 'status', 'state', 'result')}
                            for item in wait['spec']['dependencies']]
                receipt = {'task': identity, 'revision': wait['revision'], 'wait_digest': wait['digest'],
                           'outcomes': outcomes}
                self.db.execute('UPDATE phase_waits SET receipt=?,receipt_digest=? WHERE task=? AND revision=? '
                                'AND receipt IS NULL', (_json(receipt), _digest(receipt), identity, wait['revision']))
                self.save(task, dict(task, status='ready'), 'dependencies_settled')
                changed.append(identity)
        return changed
