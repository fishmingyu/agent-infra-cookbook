"""Upstream checks distinguish change from unknown state and never turn a fetch into a claimed review."""

import json

from scripts import check_frontier


def test_default_is_offline_and_never_refreshes_evidence(monkeypatch, capsys):
    before = check_frontier.REGISTRY.read_bytes()
    def unexpected(*args):
        raise AssertionError('offline display attempted a network request')
    monkeypatch.setattr(check_frontier, 'fetch_head', unexpected)
    assert check_frontier.main([]) == 0
    text = capsys.readouterr().out
    assert 'earendil-works/pi: reviewed ' in text and 'deepseek-ai/deepseek-harness: reviewed ' in text
    assert 'manual review' in text
    assert check_frontier.REGISTRY.read_bytes() == before


def test_changed_and_unavailable_sources_are_reported_separately(tmp_path, monkeypatch, capsys):
    path = tmp_path / 'sources.json'
    data = json.loads(check_frontier.REGISTRY.read_text())
    path.write_text(json.dumps(data))
    before = path.read_bytes()
    def changed(repository, branch):
        if repository == 'earendil-works/pi':
            return 'f' * 40
        raise OSError('unavailable')
    monkeypatch.setattr(check_frontier, 'fetch_head', changed)
    assert check_frontier.main(['--check', '--registry', str(path)]) == 2
    text = capsys.readouterr().out
    assert 'REVIEW NEEDED' in text and 'UNKNOWN (unavailable)' in text
    assert path.read_bytes() == before


def test_changed_head_requires_review_even_if_other_repository_is_unchanged(monkeypatch, capsys):
    sources = check_frontier.load_registry(check_frontier.REGISTRY)['repositories']
    pins = {s['repository']: s['commit'] for s in sources}
    monkeypatch.setattr(check_frontier, 'fetch_head', lambda repo, branch: pins[repo] if repo.endswith('/pi') else 'a' * 40)
    assert check_frontier.main(['--check']) == 1
    text = capsys.readouterr().out
    assert 'unchanged at' in text and 'REVIEW NEEDED' in text


def test_scoped_ownership_reviews_do_not_advance_broader_pins_or_fetch_on_offline_display(monkeypatch, capsys):
    before = check_frontier.REGISTRY.read_bytes()
    data = check_frontier.load_registry(check_frontier.REGISTRY)
    pins = {source['repository']: source['commit'] for source in data['repositories']}
    required = {'P2 branch context and per-input subagent report destination',
                'Subagent ancestry, live invocation authority, names and shared activation capacity'}
    assert required <= {review['scope'] for review in data['scoped_reviews']}
    assert all(review['commit'] != pins[review['repository']]
               for review in data['scoped_reviews'] if review['scope'] in required)
    monkeypatch.setattr(check_frontier, 'fetch_head', lambda *args: (_ for _ in ()).throw(AssertionError('network')))
    assert check_frontier.main([]) == 0
    output = capsys.readouterr().out
    assert output.count('scoped review:') == len(data['scoped_reviews']) and 'broader pin unchanged' in output
    assert check_frontier.REGISTRY.read_bytes() == before
