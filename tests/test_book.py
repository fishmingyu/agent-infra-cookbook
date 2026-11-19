"""The book builds with the standard library, its links resolve, and the course points at real files."""

import json
from pathlib import Path
import re
import shutil
import subprocess

import pytest

from scripts import book_markdown, build_book

ROOT = Path(__file__).resolve().parents[1]
LEARN = ROOT / "book" / "learn"
SHEETS = ("styles.css", "scenes.css", "player.css", "reference.css", "lab.css", "branch-context.css",
          "decision-calibration.css", "swarm-dispatch.css", "response-records.css")


SAMPLE = """# Title with `code`

Intro with **bold**, *em*, `a | b`, a [link](other.md#part) and <tag> & co.
It continues on a second line.

![A figure](assets/figure.svg)

## Title with `code`

| Left | Right |
| :--- | ---: |
| `x \\| y` | [doc](other.md) |

1. First item
   continues here.
2. Second item

   A second paragraph.

- [x] Done
- [ ] Open

```python
def f():  # note
    return "s"
```
"""


def test_markdown_renders_the_subset_the_docs_use():
    doc = book_markdown.render(SAMPLE, link=lambda url: url.replace(".md", ".html"))

    assert [(h.level, h.id) for h in doc.headings] == [(1, "title-with-code"), (2, "title-with-code-1")]
    assert doc.title == "Title with code"
    assert ("<strong>bold</strong>, <em>em</em>, <code>a | b</code>, a "
            '<a href="other.html#part">link</a> and &lt;tag&gt; &amp; co.') in doc.html
    assert '<p><img src="assets/figure.svg" alt="A figure"></p>' in doc.html
    assert '<th style="text-align:left">Left</th><th style="text-align:right">Right</th>' in doc.html
    assert '<td style="text-align:left"><code>x | y</code></td>' in doc.html
    assert ("<ol><li>First item continues here.</li>"
            "<li><p>Second item</p><p>A second paragraph.</p></li></ol>") in doc.html
    assert '<li class="task"><input type="checkbox" disabled checked> Done</li>' in doc.html
    assert '<li class="task"><input type="checkbox" disabled> Open</li>' in doc.html
    assert ('<span class="syntax-keyword">def</span> <span class="syntax-def">f</span>():  '
            '<span class="syntax-comment"># note</span>') in doc.html
    assert [h.text for h, _ in doc.sections] == ["Title with code", "Title with code"]
    assert "A second paragraph." in doc.sections[1][1] and "return" not in doc.sections[1][1]


def test_images_render_with_escaped_targets_and_plain_accessible_labels():
    doc = book_markdown.render('![An **agent** & "its" tree](figure.svg)',
                               link=lambda url: '../assets/' + url + '?label="a&b"')
    assert '<img src="../assets/figure.svg?label=&quot;a&amp;b&quot;" ' \
           'alt="An agent &amp; &quot;its&quot; tree">' in doc.html
    assert '!<a' not in doc.html


def test_python_highlighting_keeps_the_code_and_falls_back_to_plain_text():
    for code in ('x = f"{y}"  # done', "a < b", 'class A:\n    """Doc."""\n'):
        assert book_markdown.plain(book_markdown.highlight_python(code)) == code
    assert '<span class="syntax-string">' in book_markdown.highlight_python('x = f"{y}"')
    assert book_markdown.highlight_python("call(1,\n") == "call(1,\n"  # an unfinished call does not tokenize


def test_json_highlighting_tells_keys_from_strings_and_keeps_the_text():
    code = '{"name": "add", "n": 2, "ok": true, "note": "a < \\"b\\""}'
    marked = book_markdown.highlight_json(code)
    assert book_markdown.plain(marked) == code
    assert '<span class="syntax-key">"name"</span>: <span class="syntax-string">"add"</span>' in marked
    assert '<span class="syntax-number">2</span>' in marked and '<span class="syntax-number">true</span>' in marked
    assert '<span class="syntax-number">2</span>' in book_markdown.render("```json\n[2]\n```").html


def test_the_book_builds_with_the_standard_library_and_every_local_link_resolves(tmp_path):
    out = tmp_path / "html"
    build_book.build(out)  # ends with check(), which raises on a broken local link, anchor or asset

    entry = (out / "index.html").read_text()
    assert re.search(r'learn/app\.mjs\?v=[0-9a-f]{12}', entry)
    assert re.sub(r"\?v=[0-9a-f]{12}", "", entry) == (ROOT / "book" / "learn" / "index.html").read_text()
    assert re.search(r'request-model\.mjs\?v=[0-9a-f]{12}',
                     (out / "learn" / "request-ui.mjs").read_text())
    # Resource versions must not rewrite filenames shown in the teaching code.
    assert 'memory = Memory("memory.json")' in (out / "learn" / "film-memory.mjs").read_text()
    assert 'id="quickstart"' in (out / "reference.html").read_text()
    # Reading links keep the runnable experiment and original figure; source pages remain separate.
    chapter = (out / "docs" / "reference" / "child-tree.html").read_text()
    assert 'href="../../learn/child-tree.html"' in chapter
    assert 'src="../assets/child-tree.svg"' in chapter
    assert (out / "docs" / "assets" / "child-tree.svg").read_bytes() == \
        (ROOT / "docs" / "assets" / "child-tree.svg").read_bytes()
    assert (out / "source" / "book" / "learn" / "child-tree.html.html").is_file()
    source = (out / "source" / "agent" / "loop.py.html").read_text()
    assert 'id="L1"' in source and '<span class="syntax-keyword">import</span>' in source
    # A chapter opens a standalone experiment; the source appendix keeps its HTML.
    assert 'href="../learn/decision-calibration.html"' in (out / "docs" / "phase17-decisions.html").read_text()
    assert (out / "source" / "book" / "learn" / "decision-calibration.html.html").exists()
    # A figure keeps its place beside the chapter; check() above confirmed the copy exists.
    assert '<img src="assets/task-phases.svg"' in (out / "docs" / "phase8-durable.html").read_text()
    index = json.loads((out / "search-index.json").read_text())
    urls = {entry["url"] for entry in index}
    assert "docs/phase8-durable.html#what-commits-when" in urls
    assert "index.html#/lesson/loop/0" in urls
    assert "source/agent/loop.py.html" in urls


def test_a_link_to_a_file_without_a_page_fails_the_build():
    design = ROOT / "docs" / "design.md"
    link = build_book.linker(design, Path("docs/design.html"), {design: Path("docs/design.html")})

    assert link("design.md#layers") == "design.html#layers"
    assert link("https://example.com/notes.md") == "https://example.com/notes.md"
    assert link("#layers") == "#layers"
    with pytest.raises(ValueError, match="no book page for missing.md"):
        link("missing.md")


def test_the_check_reports_missing_pages_and_anchors(tmp_path):
    (tmp_path / "a.html").write_text('<a href="b.html#here">b</a><a href="c.html">c</a><a href="b.html#there">b</a>')
    (tmp_path / "b.html").write_text('<h2 id="there">B</h2>')

    with pytest.raises(ValueError) as error:
        build_book.check(tmp_path)
    assert str(error.value).splitlines() == ["a.html: missing anchor b.html#here", "a.html: missing c.html"]


def test_learning_questions_link_to_existing_implementation_and_reference_sources():
    course = json.loads((ROOT / "book" / "learn" / "curriculum.json").read_text(encoding="utf-8"))
    ids = [lesson["id"] for lesson in course["lessons"]]
    assert len(ids) == len(set(ids))
    groups = {group["id"] for group in course["groups"]}
    for lesson in course["lessons"]:
        assert lesson["group"] in groups
        assert (ROOT / lesson["source"]).is_file(), lesson["source"]
        assert (ROOT / lesson["doc"].replace(".html", ".md")).is_file(), lesson["doc"]
        if "predict" in lesson:  # a lesson that opens with a figure may have no experiment behind it
            assert lesson["predict"]["type"] in ("turns", "marks"), lesson["id"]
        check = lesson.get("debug")
        if check is None:  # a lesson may end without a check
            continue
        if check.get("type") == "assemble":
            assert len(check["parts"]) >= 2
            assert len({part["id"] for part in check["parts"]}) == len(check["parts"])
            assert {part["role"] for part in check["parts"]} == {"system", "user"}
            assert all(part["text"] for part in check["parts"])
            assert sum(option["id"] == check["followup"]["answer"] for option in check["followup"]["options"]) == 1
            continue
        if check.get("type") == "cards":
            assert check["mode"] in ("group", "order"), lesson["id"]
            assert len({card["id"] for card in check["cards"]}) == len(check["cards"]) >= 3
            assert all(card["text"] and card["why"] for card in check["cards"])
            if check["mode"] == "order":  # a step is a chip and what it does
                assert all(card["role"] in ("user", "assistant", "tool", "app") for card in check["cards"])
            continue
        if check.get("type") == "choice":
            options = check["options"]
            assert 0 <= check["answer"] < len(options) and len(options) >= 2
            assert [option["why"].startswith("This is it") for option in options].count(True) == 1, lesson["id"]
            continue
        lines = check["lines"]
        assert 0 <= check["answer"] < len(lines)
        assert [line["why"].startswith("This is it") for line in lines].count(True) == 1, lesson["id"]


def test_learning_routes_and_reference_navigation_cover_the_reorganized_course():
    course = json.loads((ROOT / "book" / "learn" / "curriculum.json").read_text(encoding="utf-8"))
    guide = (ROOT / "docs" / "learning-path.md").read_text(encoding="utf-8")
    summary = (ROOT / "book" / "SUMMARY.md").read_text(encoding="utf-8")
    for number, group in enumerate(course['groups'], 1):
        assert f"# {number}. {group['label']}" in summary
    pages = [course['introduction'], *course['lessons']]
    assert [page['id'] for page in pages[:2]] == ['request', 'messages']
    numbers = build_book.lesson_numbers(pages)
    assert [numbers[page['id']] for page in pages[:4]] == ['01', '02-a', '02-b', '03']
    assert numbers[pages[-1]['id']] == f"{sum('parent' not in page for page in pages):02}"
    for position, lesson in enumerate(pages):
        assert f"| {numbers[lesson['id']]}. {lesson['title']} |" in guide
        if 'parent' in lesson:
            # A part comes right after its unit, in the same stage, and the unit has a name for its row.
            unit = next(page for page in pages[:position] if page['id'] == lesson['parent'])
            assert 'unit' in unit and 'parent' not in unit and unit['group'] == lesson['group']
            assert all(page.get('parent') == unit['id'] for page in pages[pages.index(unit) + 1:position])
        target = lesson['doc'].replace('.html', '.md')
        assert f"(../{target})" in summary
        assert summary.count(f"(../{target})") == 1


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js is needed for browser-simulation contract tests")
def test_learning_simulations_preserve_the_runtime_contracts():
    suites = sorted(str(path.relative_to(ROOT)) for path in (ROOT / "tests").glob("book_*.test.mjs"))
    result = subprocess.run(["node", "--test", *suites], cwd=ROOT, capture_output=True, text=True, timeout=60)
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js exports the film's teaching code")
def test_system_lesson_code_sends_the_one_rule_on_both_requests():
    from agent import ScriptedClient, extract_response

    result = subprocess.run([
        "node", "--input-type=module", "-e",
        'import { events } from "./book/learn/films.mjs"; '
        'console.log(JSON.stringify({code: events("system").code.join("\\n")}))',
    ], cwd=ROOT, capture_output=True, text=True, check=True, timeout=10)
    lesson = next(item for item in json.loads((LEARN / "curriculum.json").read_text())["lessons"]
                  if item["id"] == "system")
    # The film's code panel and the lesson's sketch are one program: a rule set once, before the first question.
    film = json.loads(result.stdout)["code"]
    assert film == lesson["code"]
    assert film.count("system = ") == 1
    sent = []

    def respond(messages, **kwargs):
        sent.append(json.loads(json.dumps(messages)))
        return json.dumps({"choices": [{"message": {"role": "assistant", "content": "One sentence."}}]})

    history = []
    exec(film, {"messages": history, "questions": ["First question?", "Second question?"],
                "MODEL": "test", "client": ScriptedClient(respond), "extract_response": extract_response})
    assert len(sent) == 2
    rule = {"role": "system", "content": "Answer in one sentence."}
    assert sent[0][0] == rule and sent[1][0] == rule
    assert sent[1][1:] == history[:3]
    assert all(message["role"] != "system" for message in history)
    assert [message["content"] for message in history[1::2]] == ["One sentence.", "One sentence."]
    assert [message["role"] for message in history] == ["user", "assistant", "user", "assistant"]


def css_rules(sheet: str) -> list[tuple[str, str]]:
    """Each (selector, declarations) in a stylesheet, including those inside media queries."""
    text = re.sub(r"/\*.*?\*/", "", (LEARN / sheet).read_text(encoding="utf-8"), flags=re.S)
    return [(m[1].strip(), m[2]) for m in re.finditer(r"([^{}@;]+)\{([^{}]*)\}", text)]


@pytest.mark.parametrize("sheet", SHEETS)
def test_a_stylesheet_reads_its_colours_and_faces_from_the_tokens(sheet):
    for selector, body in css_rules(sheet):
        assert not re.search(r"#[0-9a-fA-F]{3,8}\b", body), f"{sheet} {selector}: a colour belongs in tokens.css"
        assert not re.search(r"Georgia|Inter\b|serif;|ui-monospace", body), f"{sheet} {selector}: use --sans or --mono"
        for size in re.findall(r"font-size:\s*([^;]+);", body):
            assert size.startswith(("var(--text-", "inherit", "0.875em")), f"{sheet} {selector}: {size} is off the scale"


@pytest.mark.parametrize("sheet", SHEETS)
def test_a_state_change_never_moves_or_resizes_text(sheet):
    state = re.compile(r"aria-pressed|aria-current|:hover|\.(active|current|selected|is-right|is-wrong|is-checked)\b")
    for selector, body in css_rules(sheet):
        if state.search(selector):
            assert not re.search(r"font-weight|font-size|letter-spacing|transform:", body), f"{sheet}: {selector}"


def test_every_button_takes_a_style_of_the_book():
    # A bare .button would fall back to the browser's own colours, a grey block with white text in the dark theme.
    for path in sorted([*LEARN.glob("*.mjs"), *LEARN.glob("*.html")]):
        for classes in re.findall(r'class="([^"]*)"', path.read_text(encoding="utf-8")):
            if re.search(r"(^|\s)button(\s|$)", classes):  # a class list may go on in a template
                assert re.search(r"(^|\s)(primary|secondary)\b", classes), f"{path.name}: class=\"{classes}\""

def test_the_fonts_every_page_needs_are_in_the_course():
    tokens = (LEARN / "tokens.css").read_text(encoding="utf-8")
    for font in re.findall(r'url\("([^"]+)"\)', tokens):
        assert (LEARN / font).read_bytes()[:4] == b"wOF2"
    assert "font-display: optional" in tokens and "font-display: swap" not in tokens
    assert "SIL Open Font License" in (LEARN / "lab-fonts-OFL.txt").read_text(encoding="utf-8")
