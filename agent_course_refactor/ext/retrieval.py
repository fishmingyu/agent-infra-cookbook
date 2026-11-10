"""Lesson 12 · retrieval: you write Knowledge.scope_of_identity, write_revision, forget and search: select current
scoped evidence before
ranking; expiry and deletion do not bring old revisions back.

The rest is provided in retrieval_base.py.
"""

import math

from agent.tools.tool import run_context
from agent.ext.retrieval_base import KnowledgeBase, words_of


class Knowledge(KnowledgeBase):
    """SQLite facts searchable in the current trusted scope; changes append revisions instead of replacing history."""

    def scope_of_identity(self):
        return self.scope(run_context()) if self.scope is not None else 'default'

    def write_revision(self, key, text, source, expires_at, deleted):
        for value, limit, label in [(key, 128, 'key'), (text, 10000, 'text'), (source, 1024, 'source')]:
            if not isinstance(value, str) or not value.strip() or len(value) > limit:
                raise ValueError(f'{label} must be nonempty text of at most {limit} characters')
        if expires_at is not None and (type(expires_at) not in (int, float) or not math.isfinite(expires_at)):
            raise ValueError('expires_at must be finite seconds or null')
        if expires_at is not None and expires_at <= self.now():  # it would hide the older revision, unseen
            raise ValueError('expires_at has already passed')
        scope = self.scope_of_identity()
        with self._lock, self._db:
            cursor = self._db.execute("INSERT INTO knowledge (scope, key, revision, text, source, expires, deleted) "
                "SELECT ?, ?, COALESCE(MAX(revision), 0) + 1, ?, ?, ?, ? FROM knowledge WHERE scope = ? AND key = ?",
                (scope, key, text, source, expires_at, int(deleted), scope, key))
            row = self._db.execute('SELECT id, revision FROM knowledge WHERE id = ?', (cursor.lastrowid,)).fetchone()
            return {'id': row[0], 'key': key, 'revision': row[1], 'source': source, 'deleted': deleted}

    def forget(self, key: str, source: str) -> dict:
        """Append a tombstone: the key is not found again until a later put(). Returns the tombstone's record."""
        return self.write_revision(key, '[deleted]', source, None, True)

    def search(self, query: str, limit: int = 5) -> list[dict]:
        """Rank the current, unexpired, undeleted revision of each key in this scope against `query`, by BM25.

        Returns up to `limit` (1 to 20) {id, key, revision, text, source, expires_at, score, trust} records,
        best first, then newest; facts sharing no word with the query are left out.
        """
        if not isinstance(query, str) or not query.strip() or len(query) > 1000:
            raise ValueError('query must contain 1–1000 characters')
        if type(limit) is not int or not 1 <= limit <= 20:
            raise ValueError('limit must be an integer between 1 and 20')
        scope, now = self.scope_of_identity(), self.now()
        with self._lock:
            rows = self._db.execute('SELECT id, key, revision, text, source, expires FROM knowledge k '
                'WHERE scope = ? AND id = (SELECT MAX(id) FROM knowledge WHERE scope = k.scope AND key = k.key) '
                'AND deleted = 0 AND (expires IS NULL OR expires > ?)', (scope, now)).fetchall()
        documents = [words_of(key + ' ' + text) for _, key, _, text, _, _ in rows]
        terms = set(words_of(query))
        average = sum(map(len, documents)) / max(1, len(documents)) or 1
        frequencies = {term: sum(term in doc for doc in documents) for term in terms}
        ranked = []
        for row, words in zip(rows, documents):
            score = 0
            for term in terms:
                frequency = words.count(term)
                idf = math.log(1 + (len(documents) - frequencies[term] + .5) / (frequencies[term] + .5))
                score += idf * frequency * 2.2 / (frequency + 1.2 * (.25 + .75 * len(words) / average))
            if score:
                id, key, revision, text, source, expires = row
                ranked.append({'id': id, 'key': key, 'revision': revision, 'text': text, 'source': source,
                               'expires_at': expires, 'score': score, 'trust': 'retrieved-data'})
        return sorted(ranked, key=lambda item: (-item['score'], -item['id']))[:limit]
