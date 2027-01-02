"""The book builds with the standard library, its links resolve, and the course points at real files."""

import json
from pathlib import Path
import re
import shutil
import subprocess
import threading

import pytest

from scripts import build_book

ROOT = Path(__file__).resolve().parents[1]
LEARN = ROOT / "book" / "learn"
SHEETS = ("styles.css", "scenes.css", "player.css", "elements.css")


def test_the_run_tab_says_an_example_in_the_book_apostrophe():
    assert build_book.curly("a run's events and the chunks' text, not `x['a']`") == (
        "a run\u2019s events and the chunks\u2019 text, not `x['a']`")
    course = build_book.with_code(json.loads((ROOT / "book" / "learn" / "curriculum.json").read_text(encoding="utf-8")))
    for lesson in course["lessons"]:
        prose = re.sub(r"`[^`]*`", "", lesson.get("exampleAbout", ""))
        assert not re.search(r"[A-Za-z0-9]'[a-z]", prose), (lesson["id"], prose)


def test_the_run_tab_sets_every_command_and_flag_as_code():
    # A flag or a shell command outside backticks is set as prose, and a phone breaks it after its dashes.
    course = build_book.with_code(json.loads((ROOT / "book" / "learn" / "curriculum.json").read_text(encoding="utf-8")))
    shown = 0
    for lesson in course["lessons"]:
        about = lesson.get("exampleAbout", "")
        prose = re.sub(r"`[^`]*`", "", about)
        assert not re.search(r"(?<![\w-])--\w", prose), (lesson["id"], prose)
        assert not re.search(r"\b(?:curl|sh|cat) (?:[\w~/.-]+\.\w+|>|-\w)", prose), (lesson["id"], prose)
        # A flag the command passes, other than --offline, is the run the tab describes, so the tab names it.
        for flag in re.findall(r"--(?!offline)[\w-]+", lesson.get("example", "")):
            if "--backend" not in flag:
                assert f"`{flag}" in about, (lesson["id"], flag)
                shown += 1
    assert shown >= 3
    # Sandbox's command adds --sandbox to example 08, whose docstring opens with the run without it: the lesson says
    # its own run.
    sandbox = next(lesson for lesson in course["lessons"] if lesson["id"] == "sandbox")
    assert sandbox["exampleAbout"].startswith("Offline: with `--sandbox auto`")


def test_every_run_tab_says_its_run_is_offline_first():
    # Every lesson's example runs without a model or a key, and its tab says so in the same words, so a reader learns
    # once that "Offline:" opens what the command does, whether the line is the docstring's or the lesson's own.
    course = build_book.with_code(json.loads((ROOT / "book" / "learn" / "curriculum.json").read_text(encoding="utf-8")))
    lines = {lesson["id"]: lesson["exampleAbout"] for lesson in course["lessons"] if "example" in lesson}
    assert len(lines) >= 50
    assert [lesson for lesson, line in lines.items() if not line.startswith("Offline: ")] == []


def test_every_object_in_the_curriculum_names_each_key_once():
    # JSON keeps the last of two equal keys without a word, so a merge that joins two edits can hide one of them.
    def once(pairs):
        keys = [key for key, _ in pairs]
        assert len(keys) == len(set(keys)), sorted({key for key in keys if keys.count(key) > 1})
        return dict(pairs)

    json.loads((ROOT / "book" / "learn" / "curriculum.json").read_text(encoding="utf-8"), object_pairs_hook=once)


def test_the_book_builds_with_the_standard_library_and_every_local_link_resolves(tmp_path):
    out = tmp_path / "html"
    build_book.build(out)  # ends with check(), which raises on a broken local link, anchor or asset

    entry = (out / "index.html").read_text()
    assert re.search(r'learn/app\.mjs\?v=[0-9a-f]{12}', entry)
    assert re.sub(r"\?v=[0-9a-f]{12}", "", entry) == (ROOT / "book" / "learn" / "index.html").read_text()
    assert re.search(r'request-model\.mjs\?v=[0-9a-f]{12}',
                     (out / "learn" / "request-ui.mjs").read_text())
    # Resource versions go on module imports and asset URLs only, never into the text a lesson shows.
    for module in (out / "learn").glob("*.mjs"):
        for line in module.read_text().splitlines():
            if "?v=" in line:
                assert re.search(r"\bfrom\s*[\"']|\bimport\s*\(?\s*[\"']|\bnew\s+URL\(", line), (module.name, line)
    # The book is the course: no reference chapters, source pages or search index of its own.
    assert not any((out / name).exists() for name in ("reference.html", "docs", "source", "search-index.json"))
    assert sorted(path.name for path in (out / "learn").glob("*.html")) == \
        ["ai-elements.html", "request.html", "timeline-demos.html"]
    # Each question carries the code it shows, read from this checkout, and an index for language models lists them.
    built = json.loads((out / "learn" / "curriculum.json").read_text(encoding="utf-8"))
    assert all(lesson["snippets"] for lesson in [built["introduction"], *built["lessons"]])
    index = (out / "llms.txt").read_text(encoding="utf-8")
    assert all(f"[{lesson['title']}](" in index for lesson in [built["introduction"], *built["lessons"]])


def test_the_check_reports_missing_pages_and_anchors(tmp_path):
    (tmp_path / "a.html").write_text('<a href="b.html#here">b</a><a href="c.html">c</a><a href="b.html#there">b</a>')
    (tmp_path / "b.html").write_text('<h2 id="there">B</h2>')

    with pytest.raises(ValueError) as error:
        build_book.check(tmp_path)
    assert str(error.value).splitlines() == ["a.html: missing anchor b.html#here", "a.html: missing c.html"]


def test_learning_questions_link_to_an_existing_chapter_and_implementation():
    course = json.loads((ROOT / "book" / "learn" / "curriculum.json").read_text(encoding="utf-8"))
    ids = [lesson["id"] for lesson in course["lessons"]]
    assert len(ids) == len(set(ids))
    groups = {group["id"] for group in course["groups"]}
    for lesson in course["lessons"]:
        assert lesson["group"] in groups
        assert (ROOT / lesson["source"]).is_file(), lesson["source"]
        assert lesson["doc"].endswith(".md") and (ROOT / lesson["doc"]).is_file(), lesson["doc"]
        # A research guide that goes past the chapter is a document of its own, with a title and a note.
        if "guide" in lesson:
            guide = lesson["guide"]
            assert guide["doc"] != lesson["doc"] and (ROOT / guide["doc"]).is_file(), guide["doc"]
            assert guide["title"] and guide["note"], lesson["id"]


def test_each_question_shows_code_that_this_checkout_defines():
    course = json.loads((ROOT / "book" / "learn" / "curriculum.json").read_text(encoding="utf-8"))
    for lesson in [course["introduction"], *course["lessons"]]:
        assert lesson["code"], lesson["id"]
        for reference in lesson["code"]:
            shown = build_book.snippet(reference)
            name = reference.rpartition(".")[2] if "." in reference.partition("::")[2] else reference.partition("::")[2]
            # A definition, or a name the file's own statement assigns, as examples/50_workspace.py's STEPS.
            assert re.match(rf"(@.*\n)*((async def|def|class) {name}\b|{name}(: [^=]+)? = )", shown["text"]), reference
            source = (ROOT / shown["file"]).read_text(encoding="utf-8").splitlines()
            assert source[shown["line"] - 1].strip() == shown["text"].splitlines()[0].strip(), reference


def test_a_code_reference_the_file_does_not_define_fails_the_build():
    with pytest.raises(ValueError, match="agent/loop.py defines no Loop.nowhere"):
        build_book.snippet("agent/loop.py::Loop.nowhere")
    # A name the file assigns is shown whole, from its first line to its last.
    steps = build_book.snippet("examples/50_workspace.py::STEPS")
    assert steps["text"].startswith("STEPS = [\n") and steps["text"].endswith("\n]")
    source = (ROOT / "examples/50_workspace.py").read_text(encoding="utf-8").splitlines()
    assert source[steps["line"] - 1] == "STEPS = ["
    # A name used, but never assigned, is not one the file defines.
    with pytest.raises(ValueError, match="examples/50_workspace.py defines no TEST_RESULT"):
        build_book.snippet("examples/50_workspace.py::TEST_RESULT")
    with pytest.raises(ValueError, match="learning question x: agent/loop.py defines no gone"):
        build_book.with_code({"lessons": [{"id": "x", "code": ["agent/loop.py::gone"]}]})


def test_a_stage_marks_the_lines_its_anchors_name_and_an_unclear_anchor_fails_the_build():
    snippets = [{"line": 10, "text": "def total(items):\n    for each_item in items:\n        yield each_item in items\n    return None"},
                {"line": 11, "text": "def other_function():\n    return the_other_thing"}]
    # A range names its snippet, so the two snippets' overlapping line numbers never share a mark.
    assert build_book.code_steps({"Loop": [["for each_item", "yield each_item"]], "End": ["def other_function"],
                                  "Rest": [["for each_item", 3]]}, snippets) == {
        "Loop": [[0, 11, 12]], "End": [[1, 11, 11]], "Rest": [[0, 11, 13]]}
    with pytest.raises(ValueError, match="2 lines hold 'each_item in items'"):
        build_book.code_steps({"Loop": ["each_item in items"]}, snippets)
    with pytest.raises(ValueError, match="0 lines hold 'nowhere at all'"):
        build_book.code_steps({"Loop": ["nowhere at all"]}, snippets)
    with pytest.raises(ValueError, match="'return' is too short"):
        build_book.code_steps({"End": ["return"]}, snippets)
    with pytest.raises(ValueError, match="in different snippets"):
        build_book.code_steps({"Both": [["for each_item", "return the_other_thing"]]}, snippets)
    with pytest.raises(ValueError, match="'for each_item' comes before 'yield each_item'"):
        build_book.code_steps({"Loop": [["yield each_item", "for each_item"]]}, snippets)
    with pytest.raises(ValueError, match="run past its snippet"):
        build_book.code_steps({"Loop": [["for each_item", 4]]}, snippets)
    # Pieces joined by a newline name lines one after another, where no one of them names one line alone.
    assert build_book.code_steps({"Body": ["for each_item in items:\nyield each_item in items"]}, snippets) == {
        "Body": [[0, 11, 12]]}
    # Every lesson's anchors hold in this checkout.
    course = build_book.with_code(json.loads((ROOT / "book" / "learn" / "curriculum.json").read_text(encoding="utf-8")))
    assert all(lesson["steps"].keys() == lesson["codeSteps"].keys()
               for lesson in course["lessons"] if "codeSteps" in lesson)


def test_a_note_stands_over_its_lines_and_the_lines_nothing_is_about_fold():
    body = ["def total(items):", "    result = 0"] + [f"    check_number_{n}(items)" for n in range(6)] + [
        "    for each_item in items:", "        result += each_item", "    return result"]
    snippets = [{"name": "total", "line": 10, "text": "\n".join(body)},
                {"name": "other_function", "line": 40, "text": "def other_function():\n    return the_other_thing"}]
    notes = build_book.code_notes([["return the_other_thing", "Said last."],
                                   [["for each_item", "result += each_item"], "Adds each item."]], snippets)
    # In the code's order, whatever order the lesson writes them in.
    assert notes == [[0, 18, 19, "Adds each item."], [1, 41, 41, "Said last."]]
    # The first line stays in view and holds the lines up to the next that shows; a line a stage marks shows too. One
    # line between two that show stays, as line 20 does after the loop, and so does a short snippet whole.
    assert build_book.code_rest(notes, {}, snippets) == [[0, 10, 17]]
    assert build_book.code_rest(notes, {"Check": [[0, 13, 13]]}, snippets) == [[0, 10, 12], [0, 13, 17]]
    with pytest.raises(ValueError, match="two notes are about line 18"):
        build_book.code_notes([["for each_item", "One."], [["for each_item", 2], "Two."]], snippets)
    with pytest.raises(ValueError, match="no note is about other_function"):
        build_book.code_notes([["for each_item", "One."]], snippets)
    with pytest.raises(ValueError, match="0 lines hold 'nowhere at all'"):
        build_book.code_notes([["nowhere at all", "One."]], snippets)


def test_the_tools_lessons_list_their_code_in_the_order_their_figures_mark_it():
    # Skills lists Catalog.listing before Catalog.read: its figure lists the skills before it reads one.
    course = build_book.with_code(json.loads((ROOT / "book" / "learn" / "curriculum.json").read_text(encoding="utf-8")))
    ids = {"hooks", "skills", "mcp", "safety", "capabilities", "sandbox", "injection", "discovery", "program", "async"}
    for lesson in course["lessons"]:
        if lesson["id"] in ids and "steps" in lesson:
            firsts = [min(snippet for snippet, _, _ in ranges) for ranges in lesson["steps"].values()]
            assert firsts[0] == 0 and firsts == sorted(firsts), lesson["id"]


def lesson_numbers(pages: list[dict]) -> dict[str, str]:
    """Each lesson id and the number the course shows for it, as learning-path.mjs numbers them.

    A lesson with a "parent" is a part of that lesson: the unit shares one number and its pages take letters
    (02-a, 02-b), so a part does not move the numbers after it.
    """
    numbers = {}
    for position, top in enumerate((page for page in pages if "parent" not in page), 1):
        unit = [top, *(page for page in pages if page.get("parent") == top["id"])]
        for letter, page in zip("abcdefgh", unit):
            numbers[page["id"]] = f"{position:02}-{letter}" if len(unit) > 1 else f"{position:02}"
    return numbers


def test_the_learning_path_guide_lists_the_reorganized_course():
    course = json.loads((ROOT / "book" / "learn" / "curriculum.json").read_text(encoding="utf-8"))
    guide = (ROOT / "docs" / "learning-path.md").read_text(encoding="utf-8")
    pages = [course['introduction'], *course['lessons']]
    assert [page['id'] for page in pages[:2]] == ['request', 'messages']
    numbers = lesson_numbers(pages)
    assert [numbers[page['id']] for page in pages[:4]] == ['01', '02-a', '02-b', '03']
    assert numbers[pages[-1]['id']] == f"{sum('parent' not in page for page in pages):02}"
    # The counts the guide states are the course's own: a lesson added or moved fails here until the guide follows.
    # A lesson counts by its number, so a lesson in parts counts once; minutes count every part.
    numbered = [page for page in pages if 'parent' not in page]
    core = [page for page in numbered if page['path'] != 'deep-dive']
    minutes = round(sum(page['minutes'] for page in pages if page['path'] != 'deep-dive'), -1)
    assert numbers[pages[-1]['id']][:2] == f"{len(numbered):02}"
    assert (f"one course of {len(numbered)} lessons in thirteen stages, "
            f"read in order and numbered 01 to {len(numbered)}.") in guide
    assert f"**Core lessons:** {len(core)} lessons, the introduction and {len(core) - 1} more, about {minutes}" in guide
    assert f"**Optional deep dives:** {len(numbered) - len(core)} lessons" in guide
    for position, lesson in enumerate(pages):
        assert f"| {numbers[lesson['id']]}. {lesson['title']} |" in guide
        if 'parent' in lesson:
            # A part comes right after its unit, in the same stage, and the unit has a name for its row.
            unit = next(page for page in pages[:position] if page['id'] == lesson['parent'])
            assert 'unit' in unit and 'parent' not in unit and unit['group'] == lesson['group'] \
                and unit['path'] == lesson['path']
            assert all(page.get('parent') == unit['id'] for page in pages[pages.index(unit) + 1:position])
    # The design page's table of the lessons with resources gives each the same number.
    design = (ROOT / "docs" / "learning-design.md").read_text(encoding="utf-8")
    titles = {page['title'].lower(): numbers[page['id']] for page in pages}
    rows = re.findall(r"^\| (\d\d(?:-[a-z])?) · ([^|]+) \|", design, flags=re.M)
    assert len(rows) > 20 and [(titles[name.lower()], name) for _, name in rows] == rows


def node_major() -> int:
    """The major version of the Node.js on the PATH, 0 when there is none."""
    if shutil.which("node") is None:
        return 0
    version = re.match(r"v(\d+)", subprocess.run(["node", "--version"], capture_output=True, text=True).stdout)
    return int(version[1]) if version else 0


@pytest.mark.skipif(node_major() < 22, reason="the book's contract tests need Node.js 22 or later")
def test_the_book_s_figures_and_films_keep_the_runtime_contracts():
    suites = sorted(str(path.relative_to(ROOT)) for path in (ROOT / "tests").glob("book_*.test.mjs"))
    argv = ["node", "--test", "--test-reporter=spec", *suites]  # this reporter names the failures last
    result = subprocess.run(argv, cwd=ROOT, capture_output=True, text=True, timeout=300)
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js exports the film's teaching code")
def test_system_film_code_sends_the_rule_and_the_project_file_on_both_requests(tmp_path):
    from agent import ScriptedClient, extract_response
    from agent.runtime import join_project_instructions, project_instructions

    result = subprocess.run([
        "node", "--input-type=module", "-e",
        'import { events } from "./book/learn/films.mjs"; '
        'console.log(JSON.stringify({code: events("system").code.join("\\n")}))',
    ], cwd=ROOT, capture_output=True, text=True, check=True, timeout=10)
    # The film's code panel is one program: the rules set once, before the first question.
    film = json.loads(result.stdout)["code"]
    before, loop = film.split("for q in questions:")
    assert before.startswith('system = "Answer in one sentence."') and "system = " not in loop
    (tmp_path / "AGENTS.md").write_text("Begin with the term.\n", encoding="utf-8")
    sent = []

    def respond(messages, **kwargs):
        sent.append(json.loads(json.dumps(messages)))
        return json.dumps({"choices": [{"message": {"role": "assistant", "content": "One sentence."}}]})

    history = []
    exec(film, {"messages": history, "questions": ["First question?", "Second question?"], "workspace": tmp_path,
                "project_instructions": project_instructions, "join_project_instructions": join_project_instructions,
                "MODEL": "test", "client": ScriptedClient(respond), "extract_response": extract_response})
    assert len(sent) == 2
    rules = {"role": "system",
             "content": "Answer in one sentence.\n\nProject instructions, from AGENTS.md:\nBegin with the term."}
    assert sent[0][0] == rules and sent[1][0] == rules
    assert sent[1][1:] == history[:3]
    assert all(message["role"] != "system" for message in history)
    assert [message["content"] for message in history[1::2]] == ["One sentence.", "One sentence."]
    assert [message["role"] for message in history] == ["user", "assistant", "user", "assistant"]


def css_rules(sheet: str) -> list[tuple[str, str]]:
    """Each (selector, declarations) in a stylesheet, including those inside media queries."""
    text = re.sub(r"/\*.*?\*/", "", (LEARN / sheet).read_text(encoding="utf-8"), flags=re.S)
    return [(m[1].strip(), m[2]) for m in re.finditer(r"([^{}@;]+)\{([^{}]*)\}", text)]


@pytest.mark.parametrize("sheet", SHEETS)
def test_a_stylesheet_reads_its_colors_and_faces_from_the_tokens(sheet):
    for selector, body in css_rules(sheet):
        assert not re.search(r"#[0-9a-fA-F]{3,8}\b", body), f"{sheet} {selector}: a color belongs in tokens.css"
        assert not re.search(r"Georgia|Inter\b|serif;|ui-monospace", body), f"{sheet} {selector}: use --sans or --mono"
        for size in re.findall(r"font-size:\s*([^;]+);", body):
            assert size.startswith(("var(--text-", "inherit", "0.875em")), f"{sheet} {selector}: {size} is off the scale"


@pytest.mark.parametrize("sheet", SHEETS)
def test_a_state_change_never_moves_or_resizes_text(sheet):
    state = re.compile(r"aria-pressed|aria-current|:hover|\.(active|current|selected)\b")
    for selector, body in css_rules(sheet):
        if state.search(selector):
            assert not re.search(r"font-weight|font-size|letter-spacing|transform:", body), f"{sheet}: {selector}"


def test_every_button_takes_a_style_of_the_book():
    # A bare .button would fall back to the browser's own colors, a gray block with white text in the dark theme.
    for path in sorted([*LEARN.glob("*.mjs"), *LEARN.glob("*.html")]):
        for classes in re.findall(r'class="([^"]*)"', path.read_text(encoding="utf-8")):
            if re.search(r"(^|\s)button(\s|$)", classes):  # a class list may go on in a template
                assert re.search(r"(^|\s)(primary|secondary)\b", classes), f"{path.name}: class=\"{classes}\""


def test_only_send_submits_the_request_form():
    # A button in a form submits it unless it says otherwise: Copy JSON would send the request.
    page = (LEARN / "request.html").read_text(encoding="utf-8")
    form = page[page.index('<form id="request-form"'):page.index("</form>")]
    buttons = re.findall(r"<button\b[^>]*>", form)
    assert buttons and [button for button in buttons if 'type="button"' not in button] == []
    assert re.findall(r'<button type="submit" form="request-form" id="([^"]+)"', page) == ["send"]


def test_the_fonts_every_page_needs_are_in_the_course():
    tokens = (LEARN / "tokens.css").read_text(encoding="utf-8")
    for font in re.findall(r'url\("([^"]+)"\)', tokens):
        assert (LEARN / font).read_bytes()[:4] == b"wOF2"
    assert "font-display: optional" in tokens and "font-display: swap" not in tokens
    assert "SIL Open Font License" in (LEARN / "lab-fonts-OFL.txt").read_text(encoding="utf-8")


def test_a_shared_link_shows_a_picture_the_site_serves():
    # A site that shows a link's picture runs no script and resolves no relative address: the entry page itself names
    # the picture in full, at an address the build puts the file at, with the size the file has.
    page = (LEARN / "index.html").read_text(encoding="utf-8")
    tags = dict(re.findall(r'<meta\s+(?:property|name)="([^"]+)"\s+content="([^"]*)"', page))
    site = tags["og:url"]
    assert site.startswith("https://") and site.endswith("/")
    assert f'<link rel="canonical" href="{site}" />' in page
    folder, _, name = tags["og:image"].removeprefix(site).partition("/")
    assert folder == "learn"
    picture = (LEARN / name).read_bytes()
    assert picture.startswith(b"\x89PNG")
    size = [int.from_bytes(picture[at:at + 4], "big") for at in (16, 20)]
    assert size == [int(tags["og:image:width"]), int(tags["og:image:height"])] == [1200, 630]
    assert len(picture) < 300_000  # past this some apps show no picture
    assert tags["twitter:card"] == "summary_large_image"
    assert all(tags[name] for name in ("og:title", "og:description", "og:image:alt", "og:site_name"))


def test_the_swarm_lesson_says_what_the_runtime_does_past_max_running():
    # The page's call fits run_swarm's parameters, and its figure's two halves hold: past max_running a spawn is
    # refused, while a swarm's items wait their turn.
    from agent import Agent, Tool
    from agent.ext.agents.subagents import Subagent, Subagents
    from agent.ext.agents.swarm import Swarm
    from agent.model.client import ScriptedClient

    course = json.loads((LEARN / "curriculum.json").read_text(encoding="utf-8"))
    swarm = next(lesson for lesson in course["lessons"] if lesson["id"] == "swarm")
    call = next(item for item in swarm["resources"] if item["kind"] == "specimen")["parts"][0]
    release = threading.Event()

    def respond(messages, **kwargs):
        if messages[-1]["role"] == "user" and messages[-1]["content"] == "hold":
            call = {"id": "c1", "type": "function", "function": {"name": "hold", "arguments": "{}"}}
            message, finish = {"role": "assistant", "content": None, "tool_calls": [call]}, "tool_calls"
        else:
            message, finish = {"role": "assistant", "content": "done"}, "stop"
        return json.dumps({"choices": [{"message": message, "finish_reason": finish}]})

    child = Agent(model="child", tools=[Tool("hold", "Hold", {}, lambda: release.wait(5) and "ok")], compact_at=None)
    subagents = Subagents([Subagent("worker", "Works", child)], client=ScriptedClient(respond), max_running=1)
    [tool] = Swarm(subagents).tools()
    assert tool.name in call["label"] and list(json.loads(call["code"])) == tool.parameters["required"]
    # When to use which: the note names the tools that start one child and that start a swarm by their names.
    use = next(note["text"] for note in swarm["concepts"] if note["title"] == "When to use it")
    assert set(re.findall(r"`(\w+)`", use)) <= {tool.name for tool in subagents.tools()}
    captions = (LEARN / "flow.mjs").read_text(encoding="utf-8")
    assert "The other three calls are refused: the parent must repeat them later." in captions
    assert "The clerks take the three slots. The other three items wait in line, and none is refused." in captions
    subagents.spawn("worker", "hold")
    with pytest.raises(ValueError, match="already running"):
        subagents.spawn("worker", "another")
    release.set()
    subagents.close(wait=5)
    assert Swarm(subagents).run("worker", "Do {item}", ["a", "b", "c"]).splitlines() == [
        "[1] a: done", "[2] b: done", "[3] c: done"]
