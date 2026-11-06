"""Show reviewed upstream pins offline, or report repository changes with --check; never rewrite evidence."""

import argparse
from datetime import date
import json
from pathlib import Path
import re
from urllib.parse import quote
from urllib.request import Request, urlopen


REGISTRY = Path(__file__).with_name('frontier_sources.json')


def load_registry(path: Path) -> dict:
    """Read review evidence from a JSON file; malformed repository identities or commit pins raise ValueError."""
    data = json.loads(path.read_text(encoding='utf-8'))
    date.fromisoformat(data['reviewed_on'])
    if not data['repositories']:
        raise ValueError('source registry needs at least one reviewed repository')
    for source in data['repositories']:
        if (not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', source['repository'])
                or not re.fullmatch(r'[a-f0-9]{40}', source['commit']) or not source['branch']):
            raise ValueError('source needs a public repository identity, branch and full reviewed commit')
    repositories = {source['repository'] for source in data['repositories']}
    for review in data.get('scoped_reviews', []):
        date.fromisoformat(review['reviewed_on'])
        if (review['repository'] not in repositories or not re.fullmatch(r'[a-f0-9]{40}', review['commit'])
                or not isinstance(review['scope'], str) or not review['scope'].strip() or not review['documents']):
            raise ValueError('scoped review needs a known repository, full commit, date, scope and documents')
    return data


def fetch_head(repository: str, branch: str) -> str:
    """Read the public branch's commit via GitHub; HTTP or malformed-response failures propagate."""
    url = f'https://api.github.com/repos/{repository}/commits/{quote(branch, safe="")}'
    req = Request(url, headers={'Accept': 'application/vnd.github+json', 'User-Agent': 'cookbook-frontier-review'})
    with urlopen(req, timeout=15) as response:
        body = response.read(1_000_001)
    if len(body) > 1_000_000:
        raise ValueError('upstream metadata exceeded the byte limit')
    sha = json.loads(body)['sha']
    if not isinstance(sha, str) or not re.fullmatch(r'[a-f0-9]{40}', sha):
        raise ValueError('upstream returned no full commit identity')
    return sha


def main(argv=None) -> int:
    """Exit 0 for offline display/unchanged pins, 1 for changes, 2 for unknown state or invalid evidence."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='compare public upstream branches; needs network access')
    parser.add_argument('--registry', type=Path, default=REGISTRY)
    args = parser.parse_args(argv)
    try:
        registry = load_registry(args.registry)
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f'invalid source registry: {error}')
        return 2
    print(f"reviewed: {registry['reviewed_on']}; no review dates or pins will be changed")
    result = 0
    for source in registry['repositories']:
        repository, old = source['repository'], source['commit']
        if not args.check:
            print(f'{repository}: reviewed {old}')
            continue
        try:
            current = fetch_head(repository, source['branch'])
        except (OSError, ValueError, KeyError, TypeError) as error:
            print(f'{repository}: UNKNOWN ({error})')
            result = 2
            continue
        if old != current:
            print(f'{repository}: REVIEW NEEDED {old} -> {current}')
            result = max(result, 1)
        else:
            print(f'{repository}: unchanged at {old}')
    for review in registry.get('scoped_reviews', []):
        print(f"scoped review: {review['repository']}@{review['commit'][:7]} "
              f"({review['reviewed_on']}): {review['scope']}; broader pin unchanged")
    print('API/model pages require manual review; a matching repository HEAD does not verify them.')
    return result


if __name__ == '__main__':
    raise SystemExit(main())
