"""Build or serve the book: the Agent Lab, a course in the browser, in English and in Chinese. Fail on a broken local
link, and on Chinese whose English the book no longer says."""

import argparse
from array import array
import ast
from collections.abc import Callable
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import shutil
import textwrap
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
BOOK = ROOT / "book"
HTML = BOOK / "html"
CHINESE = BOOK / "zh"


def build(out: Path = HTML) -> None:
    """Write the Agent Lab into out, and in Chinese into out/zh, with their modules versioned together, then check
    their links."""
    files = chinese_words()  # Read first, so a mistake in one of them leaves the book that stands in out.
    if out.exists():
        shutil.rmtree(out)
    (out / "learn").mkdir(parents=True)
    for path in (BOOK / "learn").iterdir():
        if path.is_file() and path.name != "index.html":
            shutil.copy2(path, out / "learn" / path.name)
    shutil.copy2(BOOK / "learn" / "index.html", out / "index.html")
    # Each question shows its code and the command that runs its example, read from this checkout.
    course = with_code(json.loads((BOOK / "learn" / "curriculum.json").read_text(encoding="utf-8")))
    (out / "learn" / "curriculum.json").write_text(json.dumps(course, indent=2, ensure_ascii=False) + "\n",
                                                   encoding="utf-8")
    (out / "llms.txt").write_text(llms_text(course), encoding="utf-8")
    build_chinese(out, files)
    # Version the interactive assets together so a rebuilt book cannot mix old and new modules; the code a question
    # shows is part of what is versioned.
    sites = [out, out / "zh"]
    assets = sorted(path for site in sites for path in (site / "learn").iterdir()
                    if path.is_file() and path.suffix in (".mjs", ".css", ".html", ".json"))
    revision = sha256(Path(__file__).read_bytes() + b"".join(
        path.name.encode() + path.read_bytes() for path in assets)).hexdigest()[:12]
    references = [
        re.compile(r"(\bfrom\s*|\bimport\s*(?:\(\s*)?)([\"'])([^\"'\s?]+\.mjs)\2"),
        re.compile(r"(\bnew\s+URL\(\s*)([\"'])([^\"'\s?]+\.(?:mjs|css|json|html))\2"),
    ]
    html_assets = re.compile(r"(\b(?:src|href)=)([\"'])([^\"'\s?]+\.(?:mjs|css))\2")
    for path in [*(site / "index.html" for site in sites), *assets]:
        if path.suffix in (".html", ".mjs"):
            text = path.read_text(encoding="utf-8")
            for pattern in [*references, *([html_assets] if path.suffix == ".html" else [])]:
                text = pattern.sub(lambda match: f"{match[1]}{match[2]}{match[3]}?v={revision}{match[2]}", text)
            path.write_text(text, encoding="utf-8")
    print(f"Built the Agent Lab, revision {revision}.", flush=True)
    check(out)


def build_chinese(out: Path, files: dict[str, dict[str, str]]) -> None:
    """Write the Chinese book into out/zh: every file of the English book in out, its words in Chinese where `files`,
    those of `book/zh`, say them. Raises ValueError for a piece of English they hold and the book does not say."""
    words = {piece: says for file in files.values() for piece, says in file.items()}
    english, found = [], set()

    def chinese(text: str) -> str:
        said, held = in_chinese(text, words)
        english.append(text)
        found.update(held)
        return COUNT_SPACE.sub("\u00a0", MARK_SPACE.sub(r"\1", said))

    (out / "zh" / "learn").mkdir(parents=True)
    for path in [out / "index.html", *(out / "learn").iterdir()]:
        copy = out / "zh" / path.relative_to(out)
        if path.name == "curriculum.json":
            course = chinese_course(json.loads(path.read_text(encoding="utf-8")), chinese)
            copy.write_text(json.dumps(course, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        elif path.suffix in (".mjs", ".html"):
            copy.write_text(chinese(path.read_text(encoding="utf-8")), encoding="utf-8")
        else:
            shutil.copy2(path, copy)
    if stale := [(name, piece) for name, file in files.items() for piece in file if piece not in found]:
        texts = [one_line(text)[0] for text in english]
        gone = [f"{name}: {piece}" for name, piece in stale if not any(piece in text for text in texts)]
        inside = [f"{name}: {piece}" for name, piece in stale if any(piece in text for text in texts)]
        raise ValueError("\n".join([
            *(["The book no longer says these, so say them anew in book/zh or take them out:", *gone] if gone else []),
            *(["The book says these only inside a longer piece, so take them out or give the whole of what stands "
               "there:", *inside] if inside else [])]))


# What a lesson's entry holds of its page's own words, apart from its name and the line under it.
PAGE_WORDS = ("takeaway", "concepts", "resources", "reading", "codeAbout", "codeNotes", "notes", "exampleAbout",
              "moreExamples")


def chinese_course(course: dict, chinese: Callable[[str], str]) -> dict:
    """The course in Chinese. The code its lessons show stays as the repository has it, docstrings too. A lesson keeps
    its English title, which readers search for too, and one that `book/zh` has no file for says its page is in
    English, and keeps the page's words so, those too that another lesson says in Chinese."""
    lessons = [course["introduction"], *course["lessons"]]
    snippets = [lesson.pop("snippets", None) for lesson in lessons]
    said = json.loads(chinese(json.dumps(course, indent=2, ensure_ascii=False)))
    for lesson, original, code in zip([said["introduction"], *said["lessons"]], lessons, snippets):
        lesson["english"] = original["title"]
        if code is not None:
            lesson["snippets"] = code
        if "steps" in lesson:  # Named as `codeSteps` names them: a piece may name the stage in that place alone.
            lesson["steps"] = dict(zip(lesson["codeSteps"], lesson["steps"].values(), strict=True))
        if not (CHINESE / f"{lesson['id']}.json").is_file():
            lesson["inEnglish"] = True
            lesson.update({name: original[name] for name in PAGE_WORDS if name in original})
    return said


# What a template writes in its place: `${...}`, with the braces it holds.
EXPRESSION = re.compile(r"\$\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}")


def chinese_words() -> dict[str, dict[str, str]]:
    """Each file of `book/zh`, by its name, with the pieces of the book's English it says and their Chinese: one a
    lesson, by its id, and the rest for what lessons share, as `site.json` for the page round them. Raises ValueError,
    naming the file, for one that is not JSON, a piece said in two ways, and prose in straight double quotes, which
    would end the string it stands in."""
    files, said = {}, {}
    for path in sorted(CHINESE.glob("*.json")):
        try:
            pairs = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=list)
        except ValueError as error:
            raise ValueError(f"{path.name}: {error}") from error
        for english, chinese in pairs:
            first, name = said.setdefault(english, (chinese, path.name))
            if first != chinese:
                raise ValueError(f"{path.name} and {name} say this in two ways: {english}")
            if '"' not in english and '"' in EXPRESSION.sub("", chinese):
                raise ValueError(f"{path.name} holds a straight quote, where “ and ” would stand: {chinese}")
        files[path.name] = dict(pairs)
    return files


# A Chinese mark holds the space around it: none follows a mark, over a tag too, and none comes before one.
MARK_SPACE = re.compile(r"([，。；：？！、）》](?:<[^<>]*>)*) +(?=\S)|(?<=\S) +(?=[，。；：？！、（《])")
# A number keeps to its line with the word that counts it, as in 第 5 行, 3 条 and 10 MB: the space between them never
# breaks.
COUNT_SPACE = re.compile(r"(?<=[\d%}]) (?=[\u3400-\u9fff])|(?<=第) (?=[\d$])|(?<=\d) (?=[KMG]B\b)")

# Where a source breaks a piece of prose: a string joined to the next one with +, or spaces and line ends.
SEAM = re.compile(r"""(["'`])\s*\+\s*\1|\s+""")
# What stands before a whole piece, and what after it: the quote that opened it, or after a tag or a `${...}` any.
OPENS, CLOSES = re.compile(r"""["'`>}] ?(?! )"""), re.compile(r""" ?(["'`<$])""")


def one_line(source: str) -> tuple[str, array]:
    """A source with each piece of prose on one line, however it breaks there, and where in the source each character
    of that stands."""
    flat, places, at = [], array("L"), 0
    for seam in SEAM.finditer(source):
        flat.append(source[at:seam.start()])
        places.extend(range(at, seam.start()))
        if not seam[1]:
            flat.append(" ")
            places.append(seam.start())
        at = seam.end()
    flat.append(source[at:])
    places.extend(range(at, len(source)))
    return "".join(flat), places


def in_chinese(source: str, words: dict[str, str]) -> tuple[str, set[str]]:
    """A file of the book with the pieces of `words` it holds in Chinese, and those pieces.

    A piece is prose as the source writes it, with its `${...}`, its marks and its inline tags, however the source
    breaks it over lines: spaces and line ends read as one space, and strings joined with + as one string. It counts
    only where it is whole: a string, or the text between two tags or two `${...}`, so a heading is never found inside
    a sentence. Of two that start together the longer counts. A piece that holds a double quote, such as
    `label: "save"`, names a place in the code: it counts wherever it stands, and before the others.
    """
    text, places = one_line(source)
    longest = sorted(words, key=len, reverse=True)
    spans = []
    for piece in (piece for piece in longest if '"' in piece):
        start = text.find(piece)
        while start >= 0:
            if all(start >= end or start + len(piece) <= begin for begin, end, _ in spans):
                spans.append((start, start + len(piece), piece))
            start = text.find(piece, start + len(piece))
    by_head = {}
    for piece in (piece for piece in longest if '"' not in piece):
        by_head.setdefault(piece[:2], []).append(piece)
    placed, done = sorted(spans), 0
    for opening in OPENS.finditer(text):
        start = opening.end()
        if start < done:
            continue
        for piece in by_head.get(text[start:start + 2], ()):
            end = start + len(piece)
            closes = text.startswith(piece, start) and CLOSES.match(text, end)
            if closes and (opening[0][0] in ">}" or closes[1] in "<$" + opening[0][0]):
                if all(start >= stop or end <= begin for begin, stop, _ in placed):
                    spans.append((start, end, piece))
                    done = end
                    break
    translated, at = [], 0
    for start, end, piece in sorted(spans):
        translated += [source[at:places[start]], words[piece]]
        at = places[end - 1] + 1
    return "".join([*translated, source[at:]]), {piece for _, _, piece in spans}


def snippet(reference: str) -> dict:
    """The source of `file::Name` or `file::Class.method` in this checkout: {file, name, line, text}.

    A name is a function or class the file defines, or a name a statement of the file's own assigns, as
    `STEPS = [...]` does. `line` is the first line's number in the file, its decorators included. Raises ValueError
    for a name the file does not define at that place, and OSError or SyntaxError for a file that cannot be read as
    Python.
    """
    file, _, name = reference.partition("::")
    source = (ROOT / file).read_text(encoding="utf-8")
    node = ast.parse(source)

    def names(child) -> list[str]:
        if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            return [child.name]
        targets = child.targets if isinstance(child, ast.Assign) else [child.target] if isinstance(
            child, ast.AnnAssign) else []
        return [target.id for target in targets if isinstance(target, ast.Name)]

    for part in name.split("."):
        node = next((child for child in getattr(node, "body", []) if part in names(child)), None)
        if node is None:
            raise ValueError(f"{file} defines no {name}")
    first = min([node.lineno, *(decorator.lineno for decorator in getattr(node, "decorator_list", []))])
    text = textwrap.dedent("\n".join(source.splitlines()[first - 1:node.end_lineno]))
    return {"file": file, "name": name, "line": first, "text": text}


# An anchor shorter than this, such as `raise` or `break`, is likely to be held by another line after a change.
SHORTEST_ANCHOR = 11


def code_steps(steps: dict, snippets: list[dict]) -> dict:
    """Each figure stage's lines in the snippets: {stage: [[snippet, first, last], ...]}, numbered as in their files.

    `steps` maps a stage's name to anchors. An anchor is a piece of text that one line of the snippets holds, or
    pieces joined by a newline that lines one after another hold, one each; a pair of them marks the lines from the
    first to the second, and a piece of text with a count marks that many lines from the one that holds it. A range
    stays inside one snippet. Raises ValueError for an anchor that no line or more than one line holds, one shorter
    than SHORTEST_ANCHOR, a pair split between snippets or out of order, and a count that runs past its snippet, so a
    change to the code stops the build rather than leave a mark on a line it did not mean.
    """
    lines = [(index, item["line"] + number, text) for index, item in enumerate(snippets)
             for number, text in enumerate(item["text"].splitlines())]

    def find(anchor: str) -> tuple[int, int, int]:
        if len(anchor.strip()) < SHORTEST_ANCHOR:
            raise ValueError(f"{anchor!r} is too short to name one line")
        pieces = anchor.split("\n")
        found = [(index, number, number + len(pieces) - 1) for at, (index, number, _) in enumerate(lines)
                 if all(at + k < len(lines) and lines[at + k][0] == index and piece in lines[at + k][2]
                        for k, piece in enumerate(pieces))]
        if len(found) != 1:
            raise ValueError(f"{len(found)} lines hold {anchor!r}")
        return found[0]

    resolved = {}
    for stage, anchors in steps.items():
        ranges = []
        for anchor in anchors:
            if isinstance(anchor, str):
                index, first, last = find(anchor)
            elif isinstance(anchor[1], int):
                index, first, _ = find(anchor[0])
                last = first + anchor[1] - 1
                item = snippets[index]
                if anchor[1] < 1 or last >= item["line"] + len(item["text"].splitlines()):
                    raise ValueError(f"{stage}: {anchor[1]} lines from {anchor[0]!r} run past its snippet")
            else:
                (index, first, _), (other, _, last) = find(anchor[0]), find(anchor[1])
                if other != index:
                    raise ValueError(f"{stage}: {anchor[0]!r} and {anchor[1]!r} are in different snippets")
                if last < first:
                    raise ValueError(f"{stage}: {anchor[1]!r} comes before {anchor[0]!r}")
            ranges.append([index, first, last])
        resolved[stage] = ranges
    return resolved


# A snippet of up to this many lines shows whole, whatever its lesson says of it.
WHOLE_SNIPPET = 8


def code_notes(notes: list, snippets: list[dict]) -> list:
    """What a question says of its code, a sentence for the few lines it is about: [[snippet, first, last, words], ...]
    in the code's order. `notes` pairs each sentence with an anchor, as `code_steps` reads them. Raises ValueError for
    two that share a line, and for a snippet none is about."""
    noted = sorted([*code_steps({"note": [anchor]}, snippets)["note"][0], words] for anchor, words in notes)
    for (index, _, last, _), (other, first, _, _) in zip(noted, noted[1:]):
        if other == index and first <= last:
            raise ValueError(f"two notes are about line {first}")
    if silent := {item["name"] for n, item in enumerate(snippets) if all(index != n for index, *_ in noted)}:
        raise ValueError(f"no note is about {', '.join(sorted(silent))}")
    return noted


def code_rest(notes: list, steps: dict, snippets: list[dict]) -> list:
    """The lines of a question's snippets that no note is about and no stage marks, folded until the reader opens
    them, as [snippet, first, last]: `first` is the line in view before them. A snippet's first line stays in view, and
    so do a single line between two that do, whose pill would take as much room, and a snippet of up to
    WHOLE_SNIPPET lines."""
    folds = []
    for index, item in enumerate(snippets):
        start, count = item["line"], len(item["text"].splitlines())
        ranges = [note[:3] for note in notes] + [one for ranges in steps.values() for one in ranges]
        seen = {start, *(line for at, first, last in ranges if at == index for line in range(first, last + 1))}
        edges = [*sorted(seen), start + count]
        if count > WHOLE_SNIPPET:
            folds += [[index, line, after - 1] for line, after in zip(edges, edges[1:]) if after - line > 2]
    return folds


def curly(text: str) -> str:
    """`text` with the book's apostrophe: a straight one inside or after a word (it's, Kim's, the chunks') turns curly,
    except inside `code`, which keeps its own quotes."""
    parts = re.split(r"(`[^`]*`)", text)
    return "".join(part if part.startswith("`") else re.sub(r"(?<=[A-Za-z0-9])'(?=[a-z])|(?<=[a-z]s)'(?=\s)", "\u2019", part)
                   for part in parts)


def with_code(course: dict) -> dict:
    """The course with each question's `snippets`, from its `code` references, the lines each stage of its figure
    runs (`steps`, from `codeSteps`), what it says of its lines (`notes`, from `codeNotes`), the rest of the lines,
    which fold (`folds`), and the docstring of its example, unless the question says its run in its own
    `exampleAbout`."""
    failures = []
    for lesson in [course.get("introduction", {}), *course.get("lessons", [])]:
        if "code" in lesson:
            try:
                lesson["snippets"] = [snippet(reference) for reference in lesson["code"]]
                if "codeSteps" in lesson:
                    lesson["steps"] = code_steps(lesson["codeSteps"], lesson["snippets"])
                lesson["notes"] = code_notes(lesson.get("codeNotes", []), lesson["snippets"])
                lesson["folds"] = code_rest(lesson["notes"], lesson.get("steps", {}), lesson["snippets"])
            except (OSError, SyntaxError, ValueError) as error:
                failures.append(f"learning question {lesson['id']}: {error}")
        # A lesson whose command's flags change what the example does, or whose page would not use its docstring's
        # words, says that run in its own `exampleAbout`.
        if "example" in lesson and "exampleAbout" not in lesson:
            module = re.search(r"-m (examples\.\w+)", lesson["example"])[1]
            path = ROOT / (module.replace(".", "/") + ".py")
            if path.is_file():
                about = ast.get_docstring(ast.parse(path.read_text(encoding="utf-8"))) or ""
                first = about.split("\n\n")[0].replace("\n", " ")
                # The book names chapters by title, so a docstring's leading phase number is left out.
                first = re.sub(r"^Phase [\d.+ ]+[,:] ?(\w)", lambda match: match[1].upper(), first)
                lesson["exampleAbout"] = curly(first)
    if failures:
        raise ValueError("\n".join(failures))
    return course


REPOSITORY = "https://github.com/fishmingyu/agent-infra-cookbook/blob/main/"


def llms_text(course: dict) -> str:
    """An llms.txt index of the course, as llmstxt.org lays one out: by stage, each question with its line, its
    chapter and its code."""
    lines = ["# The Agent Lab", "",
             "> A course that builds an agent runtime with Python's standard library, one question at a time.", ""]
    lessons = [course["introduction"], *course["lessons"]] if course.get("introduction") else course.get("lessons", [])
    for group in course.get("groups", []):
        members = [lesson for lesson in lessons if lesson.get("group") == group["id"]]
        if members:
            lines += [f"## {group.get('label', group['id'])}", ""]
        for lesson in members:
            summary = re.sub(r"\*\*|\[([^\]]+)\]\([^)]+\)", lambda m: m[1] or "", lesson["summary"]).strip()
            summary += "" if summary.endswith(("?", "!", ".")) else "."
            lines.append(f"- [{lesson['title']}]({REPOSITORY}{lesson['doc']}): {summary} "
                         f"Code: {REPOSITORY}{lesson['source']}")
        if members:
            lines.append("")
    return "\n".join(lines)


class Page(HTMLParser):
    def __init__(self, path: Path):
        super().__init__(convert_charrefs=True)
        self.ids: set[str] = set()
        self.links: list[str] = []
        self.feed(path.read_text(encoding="utf-8"))

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        if values.get("id"):
            self.ids.add(values["id"])
        attribute = "href" if tag in ("a", "link") else "src" if tag in ("img", "script", "iframe") else None
        if attribute and values.get(attribute):
            self.links.append(values[attribute])


def check(out: Path = HTML) -> None:
    """Check local links, fragments and assets in the built book, and that each question's chapter and code exist.

    A question links to its chapter and its code on GitHub, so those are checked against this checkout.
    """
    pages = {path.resolve(): Page(path) for path in out.rglob("*.html")}
    curriculum = out / "learn" / "curriculum.json"
    course = json.loads(curriculum.read_text(encoding="utf-8")) if curriculum.exists() else {}
    lessons = course.get("lessons", [])
    if course.get("introduction"):
        lessons = [course["introduction"], *lessons]
    routes = {"/"} | {f"/lesson/{lesson['id']}/{step}" for lesson in lessons for step in range(4)}
    entries = {(site / "index.html").resolve() for site in (out, out / "zh")}
    failures = []
    checked = 0
    for path, page in pages.items():
        for link in page.links:
            parts = urlsplit(link)
            if parts.scheme or parts.netloc:
                continue
            base = out if parts.path.startswith("/") else path.parent
            target = base / unquote(parts.path).lstrip("/")
            target = target.resolve() if parts.path else path
            if target.is_dir():
                target /= "index.html"
            checked += 1
            if not target.is_file():
                failures.append(f"{path.relative_to(out)}: missing {link}")
            elif (parts.fragment and target in pages and unquote(parts.fragment) not in pages[target].ids
                  and not (target in entries and parts.fragment in routes)):
                failures.append(f"{path.relative_to(out)}: missing anchor {link}")
    for lesson in lessons:
        for name in (lesson["doc"], lesson["source"]):
            checked += 1
            if not (ROOT / name).is_file():
                failures.append(f"learning question {lesson['id']}: missing {name}")
    if failures:
        raise ValueError("\n".join(failures))
    if not pages:
        raise ValueError("No built HTML pages found")
    print(f"Checked {len(pages)} HTML pages and {checked} local links/assets: OK", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("build", "serve", "check"))
    parser.add_argument("--port", type=int, default=3000)
    args = parser.parse_args()
    if args.command == "build":
        build()
    elif args.command == "check":
        check()
    else:
        from functools import partial
        from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

        class Handler(SimpleHTTPRequestHandler):
            """Serve the built book unchanged; no-store, so a rebuild never meets a stale module."""

            def end_headers(self):
                self.send_header("Cache-Control", "no-store")
                super().end_headers()

        if not (HTML / "index.html").is_file():
            parser.error("Build the book first: uv run python scripts/build_book.py build")
        handler = partial(Handler, directory=str(HTML))
        with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
            print(f"Local book: http://127.0.0.1:{args.port}/", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    main()
