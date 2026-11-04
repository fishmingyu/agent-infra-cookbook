"""Book packaging preserves reference links while the browser course teaches the runtime contracts."""

import json
from pathlib import Path
import shutil
import subprocess

import pytest

from scripts import build_book

ROOT = Path(__file__).resolve().parents[1]


def test_reading_figures_are_copied_as_assets_and_keep_valid_relative_image_targets(tmp_path, monkeypatch):
    root = tmp_path
    (root / 'docs' / 'assets').mkdir(parents=True)
    (root / 'docs' / 'reference').mkdir()
    (root / 'book').mkdir()
    for path in ('README.md', 'ROADMAP.md', 'book/README.md', 'book/SUMMARY.md'):
        (root / path).write_text('# Test\n')
    (root / 'docs' / 'phase.md').write_text('![Phases](assets/figure.svg)\n')
    (root / 'docs' / 'reference' / 'tasks.md').write_text('![Phases](../assets/figure.svg)\n')
    figure = b'<svg xmlns="http://www.w3.org/2000/svg"><title>Phase commits</title></svg>'
    (root / 'docs' / 'assets' / 'figure.svg').write_bytes(figure)
    monkeypatch.setattr(build_book, 'ROOT', root)
    monkeypatch.setattr(build_book, 'BOOK', root / 'book')
    monkeypatch.setattr(build_book, 'SOURCE', root / 'book' / 'src')
    monkeypatch.setattr(build_book, 'CODE_ROOTS', ())
    monkeypatch.setattr(build_book.subprocess, 'check_output', lambda *a, **kw: b'')
    build_book.prepare()
    source = root / 'book' / 'src'
    assert (source / 'docs' / 'assets' / 'figure.svg').read_bytes() == figure
    assert (source / 'docs' / 'phase.md').read_text() == '![Phases](assets/figure.svg)\n'
    assert (source / 'docs' / 'reference' / 'tasks.md').read_text() == '![Phases](../assets/figure.svg)\n'


def test_chapter_links_open_runnable_experiments_while_source_appendix_keeps_the_html(tmp_path, monkeypatch):
    root = tmp_path
    (root / 'docs').mkdir()
    (root / 'book' / 'learn').mkdir(parents=True)
    for name in ('README.md', 'ROADMAP.md', 'book/README.md', 'book/SUMMARY.md'):
        (root / name).write_text('# Test\n')
    (root / 'docs' / 'chapter.md').write_text('[Open](../book/learn/demo.html#main)\n')
    (root / 'book' / 'learn' / 'demo.html').write_text('<main id="main">Experiment</main>')
    monkeypatch.setattr(build_book, 'ROOT', root)
    monkeypatch.setattr(build_book, 'BOOK', root / 'book')
    monkeypatch.setattr(build_book, 'SOURCE', root / 'book' / 'src')
    monkeypatch.setattr(build_book, 'CODE_ROOTS', ('book/learn',))
    monkeypatch.setattr(build_book.subprocess, 'check_output', lambda *a, **kw: b'book/learn/demo.html\0')
    build_book.prepare()
    source = root / 'book' / 'src'
    assert (source / 'docs' / 'chapter.md').read_text() == '[Open](../learn/demo.html#main)\n'
    assert '<main id="main">Experiment</main>' in (source / 'source/book/learn/demo.html.md').read_text()


def test_learning_packaging_preserves_the_introduction_anchors_and_nested_source_links(tmp_path, monkeypatch):
    book = tmp_path / "book"
    html = book / "html"
    learn = book / "learn"
    (html / "docs").mkdir(parents=True)
    (html / "source" / "agent").mkdir(parents=True)
    learn.mkdir()
    (html / "index.html").write_text('<main><h1 id="quickstart">Original introduction</h1></main>')
    (html / "docs" / "chapter.html").write_text(
        '<main><a href="../index.html#quickstart">Setup</a></main>')
    (html / "source" / "agent" / "index.html").write_text('<main>Source directory</main>')
    (html / "searchindex-test.js").write_text(
        'const urls=["index.html#quickstart","source/agent/index.html"];')
    (html / "toc-test.js").write_text(
        '<a href="index.html">Introduction</a><a href="source/agent/index.html">Source</a>')
    (learn / "index.html").write_text('<main id="main">Learning path<a href="reference.html">Reference</a></main>')
    (learn / "app.mjs").write_text('// course entry')
    monkeypatch.setattr(build_book, "BOOK", book)
    monkeypatch.setattr(build_book, "HTML", html)

    build_book.install_learning()
    build_book.check()

    assert 'id="quickstart"' in (html / "reference.html").read_text()
    assert 'href="../reference.html#quickstart"' in (html / "docs" / "chapter.html").read_text()
    assert 'href="../index.html"' in (html / "docs" / "chapter.html").read_text()
    assert 'href="../../index.html"' in (html / "source" / "agent" / "index.html").read_text()
    assert '"reference.html#quickstart"' in (html / "searchindex-test.js").read_text()
    assert '"source/agent/index.html"' in (html / "searchindex-test.js").read_text()
    assert 'href="reference.html"' in (html / "toc-test.js").read_text()
    assert 'href="source/agent/index.html"' in (html / "toc-test.js").read_text()


def test_learning_questions_link_to_existing_implementation_and_reference_sources():
    course = json.loads((ROOT / "book" / "learn" / "curriculum.json").read_text(encoding="utf-8"))
    ids = [lesson["id"] for lesson in course["lessons"]]
    assert len(ids) == len(set(ids))
    groups = {group["id"] for group in course["groups"]}
    for lesson in course["lessons"]:
        assert lesson["group"] in groups
        assert (ROOT / lesson["source"]).is_file(), lesson["source"]
        assert (ROOT / lesson["doc"].replace(".html", ".md")).is_file(), lesson["doc"]
        assert len(lesson["recall"]["rubric"]) >= 2
        assert lesson["predict"]["type"] in ("turns", "marks"), lesson["id"]
        lines = lesson["debug"]["lines"]
        assert 0 <= lesson["debug"]["answer"] < len(lines)
        assert [line["why"].startswith("This is it") for line in lines].count(True) == 1, lesson["id"]


def test_learning_routes_and_reference_navigation_cover_the_reorganized_course():
    course = json.loads((ROOT / "book" / "learn" / "curriculum.json").read_text(encoding="utf-8"))
    guide = (ROOT / "docs" / "learning-path.md").read_text(encoding="utf-8")
    summary = (ROOT / "book" / "SUMMARY.md").read_text(encoding="utf-8")
    for number, group in enumerate(course['groups'], 1):
        assert f"# {number}. {group['question']}" in summary
    for number, lesson in enumerate(course['lessons'], 1):
        assert f"| {number:02}. {lesson['title']} |" in guide
        target = lesson['doc'].replace('.html', '.md')
        assert f"(../{target})" in summary
        assert summary.count(f"(../{target})") == 1


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js is needed for browser-simulation contract tests")
def test_learning_simulations_preserve_the_runtime_contracts():
    result = subprocess.run(["node", "--test", "tests/book_learning.test.mjs"], cwd=ROOT,
                            capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stdout + result.stderr
