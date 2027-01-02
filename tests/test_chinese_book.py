"""The book in Chinese is built from the English one: `book/zh` says its words, and nothing else about it changes."""

from collections import Counter
import json
from pathlib import Path
import re
import struct

import pytest

from scripts import build_book

ROOT = Path(__file__).resolve().parents[1]
CHINESE = ROOT / "book" / "zh"
HAN = "[\u3400-\u9fff]"
SITE = "https://fishmingyu.github.io/agent-infra-cookbook/"


@pytest.fixture(scope="module")
def book(tmp_path_factory) -> Path:
    out = tmp_path_factory.mktemp("book") / "html"
    build_book.build(out)  # Raises on Chinese whose English the book no longer says.
    return out


def course(site: Path) -> dict[str, dict]:
    read = json.loads((site / "learn" / "curriculum.json").read_text(encoding="utf-8"))
    return {lesson["id"]: lesson for lesson in [read["introduction"], *read["lessons"]]}


# The sentences of a lesson's entry that its page shows: what the lesson is about, the idea to keep, its concepts,
# tables and run.
SHOWN = ("summary", "takeaway", "takeaways", "concepts", "resources", "exampleAbout", "codeAbout")
# Core lessons that stand in English until their Chinese is written. The list only shrinks: a lesson leaves it with its
# file in `book/zh`.
WAITING = {"durable", "handoffs", "agent-messages", "eval", "trajectory", "final-state", "improve", "optimize",
           "recursive"}
# What an example sends a model stays as it sends it.
SENT = ("Compare the licenses of **", "Read the **", "Total the July **")


def test_every_core_lesson_is_in_chinese_and_a_lesson_that_is_not_says_so(book):
    english, chinese = course(book), course(book / "zh")
    assert list(chinese) == list(english)
    core = [name for name, lesson in english.items() if name == "request" or lesson.get("path") == "core"]
    translated = [name for name in english if (CHINESE / f"{name}.json").is_file()]
    assert len(core) > 20 and set(core) - set(translated) == WAITING
    left = [(name, key, text) for name in translated for key in SHOWN for text in prose(chinese[name].get(key, []))
            if not re.search(HAN, text) and not text.startswith(SENT)]
    assert not left
    for name, lesson in chinese.items():
        assert lesson["english"] == english[name]["title"], name
        assert lesson.get("inEnglish", False) is (name not in translated), name
        # One in English has its name and its line in Chinese, as the path and the search list it among the others. Its
        # page's words stay English, those too that a lesson in Chinese has as well.
        assert re.search(HAN, lesson["summary"]), name
        for key in build_book.PAGE_WORDS if name not in translated else ():
            assert lesson.get(key) == english[name].get(key), (name, key)


def test_the_code_a_lesson_shows_is_the_repositorys_own(book):
    english, chinese = course(book), course(book / "zh")
    for name, lesson in english.items():
        for key in ("snippets", "code", "folds", "example"):
            assert chinese[name].get(key) == lesson.get(key), (name, key)
        assert list(chinese[name].get("steps", {}).values()) == list(lesson.get("steps", {}).values()), name


def prose(value) -> list[str]:
    """The sentences a lesson's entry holds: each string with a stop inside or at its end, and no code of its own."""
    if isinstance(value, dict):
        return [text for key, item in value.items() if key not in ("code", "url", "href", "source")
                for text in prose(item)]
    if isinstance(value, list):
        return [text for item in value for text in prose(item)]
    words = re.sub(r"`[^`]*`|\[[^\]]*\]\([^)]*\)", "", value) if isinstance(value, str) else ""
    return [value] if re.search(r"[a-z]{2,} [a-z]+ [a-z]+.*[.?!]$", words) else []


def test_the_chinese_page_names_its_own_language_address_and_picture(book):
    page = (book / "zh" / "index.html").read_text(encoding="utf-8")
    assert '<html lang="zh-CN">' in page
    assert f'<link rel="canonical" href="{SITE}zh/" />' in page
    assert f'<meta property="og:url" content="{SITE}zh/" />' in page
    assert '<meta property="og:locale" content="zh_CN" />' in page
    [name] = re.findall(rf'<meta property="og:image" content="{SITE}(learn/[\w-]+\.png)" />', page)
    assert name == "learn/share-zh.png"
    assert struct.unpack(">II", (book / name).read_bytes()[16:24]) == (1200, 630)
    # Each page lists both languages, and English for a reader of neither.
    for site in (book, book / "zh"):
        text = (site / "index.html").read_text(encoding="utf-8")
        assert dict(re.findall(r'<link rel="alternate" hreflang="([\w-]+)" href="([^"]+)" />', text)) == {
            "en": SITE, "zh-CN": f"{SITE}zh/", "x-default": SITE}


def versions(site: Path) -> set[str]:
    return {version for path in [site / "index.html", *(site / "learn").glob("*.mjs")]
            for version in re.findall(r"\.(?:mjs|css|json)\?v=([0-9a-f]{12})", path.read_text(encoding="utf-8"))}


def test_both_books_carry_one_version_and_new_chinese_a_new_one(book, tmp_path, monkeypatch):
    assert len(versions(book)) == 1 and versions(book / "zh") == versions(book)
    assert "?v=" in (book / "zh" / "learn" / "request-ui.mjs").read_text(encoding="utf-8")
    monkeypatch.setattr(build_book, "CHINESE", tmp_path)
    built = []
    for says in ("学习路径", "课程"):
        (tmp_path / "site.json").write_text(json.dumps({"Learning path": says}), encoding="utf-8")
        build_book.build(tmp_path / "html")
        built.append(versions(tmp_path / "html"))
    assert built[0] != built[1]


def test_a_piece_is_found_however_the_source_breaks_it_and_only_where_it_is_whole():
    words = {"Loop asks the model.": "Loop 问模型。", "Loop": "循环", "the answer": "答案",
             'label: "save"': 'label: "存下"', "save": "保存", "${n} calls": "${n} 次调用", "The prompt": "提示词"}
    source = '''const a = "Loop asks the " +
      "model.";
    const b = `<b>Loop</b> asks, then gives the answer.`, c = { label: "save" }, d = ["save", "the answer"];
    const e = `${n} calls`, f = "Loops", g = "The prompt's lines", h = "The prompt";'''
    said, found = build_book.in_chinese(source, words)
    assert said == '''const a = "Loop 问模型。";
    const b = `<b>循环</b> asks, then gives the answer.`, c = { label: "存下" }, d = ["保存", "答案"];
    const e = `${n} 次调用`, f = "Loops", g = "The prompt's lines", h = "提示词";'''
    assert found == set(words)


def test_a_number_keeps_to_its_line_with_the_word_that_counts_it_and_a_mark_has_no_space_beside_it(book):
    text = "".join(path.read_text(encoding="utf-8") for path in (book / "zh" / "learn").iterdir()
                   if path.suffix in (".mjs", ".json", ".html"))
    assert not re.search(rf"[\d%}}] {HAN}|第 [\d$]|[，。；：？！、）》] +\S|\S +[，。；：？！、（《]", text)
    assert re.search(r"第\u00a0\$\{[^}]+\}\u00a0课", text) and re.search(r"\d\u00a0个", text)


def test_chinese_for_english_the_book_does_not_say_stops_the_build(tmp_path, monkeypatch):
    monkeypatch.setattr(build_book, "CHINESE", tmp_path)
    (tmp_path / "site.json").write_text(json.dumps({
        "Learning path": "学习路径", "A line long gone.": "早已不在的一行。", "Learning pa": "学习"}), encoding="utf-8")
    with pytest.raises(ValueError) as error:
        build_book.build(tmp_path / "html")
    gone, inside = str(error.value).split("The book says these only inside a longer piece")
    assert "site.json: A line long gone." in gone and "Learning pa" not in gone
    assert inside.endswith("\nsite.json: Learning pa")


@pytest.mark.parametrize(("files", "message"), [
    ({"loop": '{"Ask again": "再问一次"}', "tools": '{"Ask again": "重新发问"}'},
     "tools.json and loop.json say this in two ways: Ask again"),
    ({"loop": '{"Ask again": "再问一次", "Ask again": "重新发问"}'}, "loop.json and loop.json say this in two ways"),
    ({"loop": '{"Ask again": "再问一次",}'}, "loop.json: "),
    ({"loop": '{"Ask again": "再\\"问\\"一次"}'}, "loop.json holds a straight quote"),
])
def test_a_mistake_in_the_chinese_names_its_file_and_leaves_the_built_book(tmp_path, monkeypatch, files, message):
    monkeypatch.setattr(build_book, "CHINESE", tmp_path)
    for name, text in files.items():
        (tmp_path / f"{name}.json").write_text(text, encoding="utf-8")
    (tmp_path / "html").mkdir()
    (tmp_path / "html" / "index.html").write_text("the book that stands")
    with pytest.raises(ValueError, match=message):
        build_book.build(tmp_path / "html")
    assert (tmp_path / "html" / "index.html").read_text() == "the book that stands"


def pieces() -> list[tuple[str, str, str]]:
    return [(path.stem, english, chinese) for path in sorted(CHINESE.glob("*.json"))
            for english, chinese in json.loads(path.read_text(encoding="utf-8")).items()]


def test_each_piece_keeps_the_code_links_and_marks_of_its_english():
    for name, english, chinese in pieces():
        if english.startswith("`"):
            continue  # An expression of the page's own, whose strings alone are said in Chinese.
        for pattern in (r"`([^`$]+)`", r"\]\(([^)]*)\)", r"\*\*"):
            assert Counter(re.findall(pattern, english)) == Counter(re.findall(pattern, chinese)), (name, english)


# Names the Chinese of a piece uses and its English does not, both in reach where the piece stands.
IN_REACH = {"item", "counted"}


def test_an_expression_in_chinese_uses_the_names_of_its_english():
    for name, english, chinese in pieces():
        used = re.sub(r'"[^"]*"', "", "".join(build_book.EXPRESSION.findall(chinese)))
        names = set(re.findall(r"(?<![\w$])[A-Za-z_]\w*\b(?!:)", used)) - IN_REACH
        assert names <= set(re.findall(r"[A-Za-z_]\w*", english)), (name, english, chinese)


def test_chinese_stands_with_its_own_marks_and_a_space_beside_a_latin_word():
    for name, english, chinese in pieces():
        text = re.sub(r"\$\{[^}]*\}|`[^`]*`|<[^>]*>|https?://[^\s)）]+|\]\([^)]*\)|\\n", "\x01", chinese)
        for wrong in (rf"{HAN}[,;:?!](?![\w/])", rf"{HAN}\.(?:\s|$)", rf"{HAN}\(|\){HAN}", rf"{HAN} {HAN}",
                      rf"{HAN}[A-Za-z0-9]|[A-Za-z0-9%]{HAN}", "您"):
            assert not re.search(wrong, text), (name, english, chinese)
