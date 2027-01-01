"""Build or serve the book: the Agent Lab, a course in the browser. Fail on a broken local link."""

import argparse
import ast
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


def build(out: Path = HTML) -> None:
    """Write the Agent Lab into out, with its modules versioned together, then check its links."""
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
    # Version the interactive assets together so a rebuilt book cannot mix old and new modules; the code a question
    # shows is part of what is versioned.
    assets = sorted(path for path in (out / "learn").iterdir()
                    if path.is_file() and path.suffix in (".mjs", ".css", ".html", ".json"))
    revision = sha256(Path(__file__).read_bytes() + b"".join(
        path.name.encode() + path.read_bytes() for path in assets)).hexdigest()[:12]
    references = [
        re.compile(r"(\bfrom\s*|\bimport\s*(?:\(\s*)?)([\"'])([^\"'\s?]+\.mjs)\2"),
        re.compile(r"(\bnew\s+URL\(\s*)([\"'])([^\"'\s?]+\.(?:mjs|css|json|html))\2"),
    ]
    html_assets = re.compile(r"(\b(?:src|href)=)([\"'])([^\"'\s?]+\.(?:mjs|css))\2")
    for path in [out / "index.html", *sorted((out / "learn").iterdir())]:
        if path.is_file() and path.suffix in (".html", ".mjs"):
            text = path.read_text(encoding="utf-8")
            for pattern in [*references, *([html_assets] if path.suffix == ".html" else [])]:
                text = pattern.sub(lambda match: f"{match[1]}{match[2]}{match[3]}?v={revision}{match[2]}", text)
            path.write_text(text, encoding="utf-8")
    print(f"Built the Agent Lab, revision {revision}.", flush=True)
    check(out)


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


def code_folds(anchors: list, snippets: list[dict], steps: dict) -> list:
    """The blocks a question folds in its snippets, as [snippet, first, last] ranges: each block's first line stays in
    view, and the lines under it fold until the reader opens them. Anchors are as `code_steps` reads them. Raises
    ValueError for a fold that would hide a line a stage marks, since that stage would open it as it plays, and for
    one that would hide a single line, since the pill that stands in its place takes as much room as the line."""
    folds = code_steps({"fold": anchors}, snippets)["fold"]
    for index, first, last in folds:
        if last - first < 2:
            raise ValueError(f"a fold from line {first} hides one line, and its pill takes as much room")
        for stage, ranges in steps.items():
            for other, start, end in ranges:
                if other == index and start <= last and end > first:
                    hidden = max(start, first + 1)
                    raise ValueError(f"{stage}: a fold from line {first} hides line {hidden}, which it marks")
    return folds


def curly(text: str) -> str:
    """`text` with the book's apostrophe: a straight one inside or after a word (it's, Kim's, the chunks') turns curly,
    except inside `code`, which keeps its own quotes."""
    parts = re.split(r"(`[^`]*`)", text)
    return "".join(part if part.startswith("`") else re.sub(r"(?<=[A-Za-z0-9])'(?=[a-z])|(?<=[a-z]s)'(?=\s)", "\u2019", part)
                   for part in parts)


def with_code(course: dict) -> dict:
    """The course with each question's `snippets`, from its `code` references, the lines each stage of its figure
    runs (`steps`, from `codeSteps`), the blocks it folds (`folds`, from `codeFolds`) and the docstring of its
    example, unless the question says its run in its own `exampleAbout`."""
    failures = []
    for lesson in [course.get("introduction", {}), *course.get("lessons", [])]:
        if "code" in lesson:
            try:
                lesson["snippets"] = [snippet(reference) for reference in lesson["code"]]
                if "codeSteps" in lesson:
                    lesson["steps"] = code_steps(lesson["codeSteps"], lesson["snippets"])
                if "codeFolds" in lesson:
                    lesson["folds"] = code_folds(lesson["codeFolds"], lesson["snippets"], lesson.get("steps", {}))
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
                  and not (target == (out / "index.html").resolve() and parts.fragment in routes)):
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
            parser.error("Build the book first: python3 scripts/build_book.py build")
        handler = partial(Handler, directory=str(HTML))
        with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
            print(f"Local book: http://127.0.0.1:{args.port}/", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    main()
