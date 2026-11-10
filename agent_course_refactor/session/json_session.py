"""Lesson 02 · messages: you write JSONSession.add_items: a batch is stored completely or not at all.

The rest of JSONSession is provided: reading it back (session.py), and saving it to a file (json_files.py, lesson
18).
"""

import json

from agent.session.json_files import JSONFiles
from agent.session.base import JSONSessionBase, validate_batch


class JSONSession(JSONFiles, JSONSessionBase):
    """Messages in memory; nothing reaches disk until `save()`."""

    def add_items(self, items: list[dict]) -> None:
        # The JSON round trip copies the batch and rejects what save() could not write.
        # TODO · Lesson 02 messages: write JSONSession.add_items
        raise NotImplementedError('Lesson 02 messages: JSONSession.add_items not written yet')
