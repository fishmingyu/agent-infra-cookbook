"""Provided.

Source-bound compaction publication receipts, committed with their marker by a Session's transaction.

The backend owns the connection, complete-history validation, append and commit. Workers never receive it.
Store identity includes path/backend/conversation, so identical text is not target authority. Published and
discarded receipts are immutable: replay neither adds another marker nor resurrects a superseded summary.
Undoing or deleting a receipted marker is visible as a reconciliation error, not permission to publish again.
"""

from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
from typing import Protocol
from uuid import uuid4


class CompactionTarget(Protocol):
    """Persistent publication on the Session's coordinating thread; no live Session is used by a worker."""

    def compaction_identity(self) -> dict: ...
    def compaction_receipt(self, journal_id: str, job_id: str) -> dict | None: ...
    def publish_compaction(self, journal_id: str, job_id: str, snapshot: list[dict], marker: dict,
                           *, source_identity: dict) -> dict: ...


def _json(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=True, allow_nan=False)


def snapshot_digest(items: list[dict]) -> str:
    """Hash the canonical full snapshot, including metadata rather than only its model-visible text."""
    return sha256(_json(items).encode()).hexdigest()


def check_compaction_receipt(value):
    """Check typed marker provenance read from a file or entering conversation storage; raise ValueError."""
    if (not isinstance(value, dict) or set(value) != {'journal_id', 'job_id', 'source_digest'}
            or not isinstance(value['journal_id'], str) or len(value['journal_id']) != 32
            or any(c not in '0123456789abcdef' for c in value['journal_id'])
            or not isinstance(value['job_id'], str) or not value['job_id'].strip() or len(value['job_id']) > 256
            or not isinstance(value['source_digest'], str) or len(value['source_digest']) != 64
            or any(c not in '0123456789abcdef' for c in value['source_digest'])):
        raise ValueError('invalid compaction publication provenance')


def _read(text):
    def unique(pairs):
        result = {}
        for key, item in pairs:
            if key in result:
                raise ValueError('duplicate compaction publication key')
            result[key] = item
        return result
    def invalid(value):
        raise ValueError('non-finite compaction publication value')
    return json.loads(text, object_pairs_hook=unique, parse_constant=invalid)


class CompactionPublications:
    """A backend's transaction-local receipt store; callbacks access only that backend's owned connection.

    create allocates metadata, never history. With create=False, a first passive receipt read returns None.
    identity requires a persistent main database; a memory database cannot promise restart publication.
    publish must run under the backend's write transaction and append a complete batch through its callback.
    """

    def __init__(self, db, backend: str, conversation: str, *, create=False):
        self.db, self.backend, self.conversation = db, backend, conversation
        exists = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' "
                            "AND name='compaction_publication_owner'").fetchone()
        if exists is None and not create:
            self.identity = None
            return
        path = db.execute('PRAGMA database_list').fetchone()[2]
        if not path:
            raise ValueError('durable compaction publication needs a persistent source database')
        if create:
            db.execute('''CREATE TABLE IF NOT EXISTS compaction_publication_owner (
                singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL, version INTEGER NOT NULL)''')
            db.execute('INSERT OR IGNORE INTO compaction_publication_owner VALUES (1,?,1)', (uuid4().hex,))
            db.execute('''CREATE TABLE IF NOT EXISTS compaction_publications (
                backend TEXT NOT NULL, conversation TEXT NOT NULL, journal TEXT NOT NULL, job TEXT NOT NULL,
                body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(backend,conversation,journal,job))''')
        owner = db.execute('SELECT id,version FROM compaction_publication_owner WHERE singleton=1').fetchone()
        if (owner is None or type(owner[1]) is not int or owner[1] != 1 or not isinstance(owner[0], str)
                or len(owner[0]) != 32 or any(c not in '0123456789abcdef' for c in owner[0])):
            raise ValueError('invalid compaction source storage identity')
        self.identity = {'path': str(Path(path).resolve()), 'store_id': owner[0],
                         'backend': backend, 'conversation': conversation}

    def get(self, journal_id, job_id, history):
        """Read a checked receipt; a published marker must still be present at its actual source position."""
        if self.identity is None:
            return None
        row = self.db.execute('SELECT body,digest FROM compaction_publications WHERE backend=? '
                              'AND conversation=? AND journal=? AND job=?',
                              (self.backend, self.conversation, journal_id, job_id)).fetchone()
        if row is None:
            return None
        if sha256(row[0].encode()).hexdigest() != row[1]:
            raise ValueError('compaction publication receipt digest mismatch')
        value = _read(row[0])
        required = {'version', 'identity', 'receipt', 'length', 'base_marker', 'status', 'marker',
                    'position', 'publication_digest', 'reason'}
        if (not isinstance(value, dict) or not required <= value.keys() or type(value['version']) is not int
                or value['version'] != 1 or value['identity'] != self.identity
                or type(value['length']) is not int or value['length'] < 1
                or value['status'] not in ('published', 'stale', 'superseded')
                or not isinstance(value['base_marker'], dict)
                or value['base_marker'].get('role') != 'compaction'):
            raise ValueError('invalid compaction publication receipt')
        check_compaction_receipt(value['receipt'])
        if value['receipt']['journal_id'] != journal_id or value['receipt']['job_id'] != job_id:
            raise ValueError('compaction publication receipt belongs to another job')
        if value['status'] == 'published':
            if (type(value['position']) is not int or value['position'] < value['length']
                    or not isinstance(value['marker'], dict) or value['marker'].get('receipt') != value['receipt']
                    or not isinstance(value['publication_digest'], str) or len(value['publication_digest']) != 64
                    or any(c not in '0123456789abcdef' for c in value['publication_digest'])):
                raise ValueError('invalid published compaction marker position')
            items = history()
            positions = [i for i, item in enumerate(items) if item.get('role') == 'compaction'
                         and isinstance(item.get('receipt'), dict)
                         and item['receipt'].get('journal_id') == journal_id
                         and item['receipt'].get('job_id') == job_id]
            if (positions != [value['position']] or items[value['position']] != value['marker']
                    or snapshot_digest(items[:value['length']]) != value['receipt']['source_digest']
                    or snapshot_digest(items[:value['position'] + 1]) != value['publication_digest']):
                raise ValueError('the receipted compaction marker changed or disappeared; reconcile source history')
        elif value['marker'] is not None or value['position'] is not None or value['publication_digest'] is not None:
            raise ValueError('a discarded compaction cannot claim a published marker')
        return value

    def publish(self, journal_id, job_id, snapshot, marker, *, source_identity, history, append, validate,
                pending=lambda: False):
        """Publish or permanently discard once; the caller commits marker and receipt in one transaction."""
        if self.identity != source_identity:
            raise ValueError('the summary job belongs to a different source storage identity')
        if not snapshot or marker.get('role') != 'compaction' or 'receipt' in marker:
            raise ValueError('publication needs a frozen nonempty source and an unreceipted compaction marker')
        receipt = {'journal_id': journal_id, 'job_id': job_id, 'source_digest': snapshot_digest(snapshot)}
        check_compaction_receipt(receipt)
        existing = self.get(journal_id, job_id, history)
        if existing is not None:
            if (existing['receipt'] != receipt or existing['length'] != len(snapshot)
                    or existing['base_marker'] != marker):
                raise ValueError('the compaction job already published a different frozen intent')
            return existing
        if pending():
            raise ValueError('finish the pending tool batch before publishing a compaction')
        items = history()
        status, reason, added = 'published', None, items[len(snapshot):]
        if items[:len(snapshot)] != snapshot:
            status, reason = 'stale', 'source history no longer extends the frozen snapshot'
        elif any(item.get('role') == 'compaction' for item in added):
            status, reason = 'superseded', 'a newer compaction marker already owns the source view'
        published = None
        if status == 'published':
            published = {**deepcopy(marker), 'receipt': receipt}
            if added:
                published.update(keep=marker['keep'] + len(added), added=len(added))
            validate([*items, published])
            append([published])
        body = {'version': 1, 'identity': self.identity, 'receipt': receipt, 'length': len(snapshot),
                'base_marker': marker, 'status': status, 'marker': published,
                'position': len(items) if published is not None else None,
                'publication_digest': snapshot_digest([*items, published]) if published is not None else None,
                'reason': reason}
        encoded = _json(body)
        self.db.execute('INSERT INTO compaction_publications VALUES (?,?,?,?,?,?)',
                        (self.backend, self.conversation, journal_id, job_id,
                         encoded, sha256(encoded.encode()).hexdigest()))
        return _read(encoded)
