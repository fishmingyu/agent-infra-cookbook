"""Build or serve the local mdBook; fail on missing source links or generated HTML targets."""

import argparse
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from urllib.parse import unquote, urlsplit, urlunsplit


ROOT = Path(__file__).resolve().parents[1]
BOOK = ROOT / "book"
SOURCE = BOOK / "src"
HTML = BOOK / "html"
LINK = re.compile(r"(!?\[[^\]\n]*\]\()([^\s)]+)(\))")
CODE_ROOTS = ("agent", "examples", "tests", "config", "evals", "scripts", "book/learn")
LANGUAGES = {".py": "python", ".json": "json", ".md": "markdown", ".toml": "toml",
             ".mjs": "javascript", ".js": "javascript", ".css": "css", ".html": "html", ".svg": "xml"}


def relative(target: Path, page: Path) -> str:
    return Path(os.path.relpath(target, page.parent)).as_posix()


def rewrite(text: str, original: Path, page: Path, targets: dict[Path, Path]) -> str:
    """Resolve Markdown links against the original file and map them to book pages."""
    def replace(match: re.Match) -> str:
        parts = urlsplit(match[2])
        if parts.scheme or parts.netloc or not parts.path:
            return match[0]
        target = (original.parent / unquote(parts.path)).resolve()
        if target not in targets:
            raise ValueError(f"{original.relative_to(ROOT)}: no book target for {match[2]}")
        link = urlunsplit(("", "", relative(targets[target], page), parts.query, parts.fragment))
        return f"{match[1]}{link}{match[3]}"

    return LINK.sub(replace, text)


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def prepare() -> None:
    """Generate the tutorial and a source appendix from selected project files."""
    if SOURCE.exists():
        shutil.rmtree(SOURCE)
    SOURCE.mkdir()
    documents = {
        ROOT / "README.md": SOURCE / "index.md",
        ROOT / "ROADMAP.md": SOURCE / "roadmap.md",
        BOOK / "README.md": SOURCE / "building.md",
        **{path: SOURCE / path.relative_to(ROOT) for path in (ROOT / "docs").rglob("*.md")},
    }
    assets = {path: SOURCE / path.relative_to(ROOT) for path in (ROOT / 'docs' / 'assets').rglob('*')
              if path.is_file() and not path.is_symlink()}
    tracked = subprocess.check_output(
        ["git", "ls-files", "-z", "--", *CODE_ROOTS], cwd=ROOT
    ).decode().split("\0")
    files = sorted(
        ROOT / name for name in tracked
        if name and Path(name).suffix in LANGUAGES and not (ROOT / name).is_symlink()
    )
    directories = sorted({
        parent for path in files for parent in path.parents if parent != ROOT and ROOT in parent.parents
    })
    targets = {
        **documents,
        **assets,
        **{path: SOURCE / "source" / f"{path.relative_to(ROOT)}.md" for path in files},
        **{path: SOURCE / "source" / path.relative_to(ROOT) / "index.md" for path in directories},
    }
    document_targets = {**targets, **{path: SOURCE / 'learn' / path.name for path in files
                        if path.parent == BOOK / 'learn' and path.suffix == '.html' and path.name != 'index.html'}}
    for original, destination in documents.items():
        write(destination, rewrite(original.read_text(encoding="utf-8"), original, destination, document_targets))
    for original, destination in assets.items():
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(original, destination)
    for path in files:
        text = path.read_text(encoding="utf-8")
        fence = "`" * max(3, max((len(m[0]) for m in re.finditer(r"`+", text)), default=0) + 1)
        name = path.relative_to(ROOT).as_posix()
        write(targets[path], f"# {name}\n\n{fence}{LANGUAGES[path.suffix]}\n{text.rstrip()}\n{fence}\n")
    for directory in directories:
        page = targets[directory]
        children = sorted(path for path in targets if path.parent == directory and path != directory)
        links = "\n".join(f"- [{path.name}]({relative(targets[path], page)})" for path in children)
        write(page, f"# {directory.relative_to(ROOT).as_posix()}/\n\n{links}\n")
    source_index = SOURCE / "source/index.md"
    links = "\n".join(f"- [{name}/]({name}/index.md)" for name in CODE_ROOTS)
    write(source_index, f"# Browse the Implementation\n\nRead-only project files from this checkout.\n\n{links}\n")
    summary = rewrite((BOOK / "SUMMARY.md").read_text(), BOOK / "SUMMARY.md", SOURCE / "SUMMARY.md", targets)
    summary += "\n# Implementation\n\n- [Browse the Implementation](source/index.md)\n"

    def add_directory(directory: Path, depth: int) -> str:
        page = targets[directory].relative_to(SOURCE).as_posix()
        entries = f"{'    ' * depth}- [{directory.name}/]({page})\n"
        for child in sorted(path for path in targets if path.parent == directory):
            if child.is_dir():
                entries += add_directory(child, depth + 1)
            else:
                page = targets[child].relative_to(SOURCE).as_posix()
                entries += f"{'    ' * (depth + 1)}- [{child.name}]({page})\n"
        return entries

    for name in CODE_ROOTS:
        summary += add_directory(ROOT / name, 1)
    write(SOURCE / "SUMMARY.md", summary)
    print(f"Prepared {len(documents)} reading pages and {len(files)} source files.", flush=True)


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


def check() -> None:
    """Check local HTML links, anchors and referenced assets in the built book."""
    pages = {path.resolve(): Page(path) for path in HTML.rglob("*.html")}
    failures = []
    checked = 0
    for path, page in pages.items():
        for link in page.links:
            parts = urlsplit(link)
            if parts.scheme or parts.netloc:
                continue
            base = HTML if parts.path.startswith("/") else path.parent
            target = base / unquote(parts.path).lstrip("/")
            target = target.resolve() if parts.path else path
            if target.is_dir():
                target /= "index.html"
            checked += 1
            if not target.is_file():
                failures.append(f"{path.relative_to(HTML)}: missing {link}")
            elif parts.fragment and target in pages and unquote(parts.fragment) not in pages[target].ids:
                failures.append(f"{path.relative_to(HTML)}: missing anchor {link}")
    curriculum = HTML / "learn" / "curriculum.json"
    if curriculum.exists():
        for lesson in json.loads(curriculum.read_text(encoding="utf-8"))["lessons"]:
            for link in (lesson["doc"], f"source/{lesson['source']}.html"):
                checked += 1
                if not (HTML / link).is_file():
                    failures.append(f"learning question {lesson['id']}: missing {link}")
    if failures:
        raise ValueError("\n".join(failures))
    if not pages:
        raise ValueError("No built HTML pages found")
    print(f"Checked {len(pages)} HTML pages and {checked} local links/assets: OK", flush=True)


def limit_themes() -> None:
    """Keep only the built-in Light and Coal themes, labeling Coal as Dark."""
    for path in HTML.rglob("*.html"):
        text = re.sub(
            r'<li role="none"><button[^>]+id="mdbook-theme-(?:default_theme|rust|navy|ayu)">[^<]*</button></li>',
            "", path.read_text(encoding="utf-8"),
        )
        write(path, text.replace('id="mdbook-theme-coal">Coal</button>', 'id="mdbook-theme-coal">Dark</button>'))


def install_learning() -> None:
    """Use the interactive course as the entry page, retaining mdBook's introduction and reference pages."""
    shutil.copy2(HTML / "index.html", HTML / "reference.html")
    for path in HTML.rglob("*.html"):
        def reference_link(match):
            parts = urlsplit(match[1])
            if (not parts.scheme and not parts.netloc and parts.path
                    and (path.parent / parts.path).resolve() == (HTML / "index.html").resolve()):
                target = urlunsplit(("", "", relative(HTML / "reference.html", path), parts.query, parts.fragment))
                return f'href="{target}"'
            return match[0]
        target = relative(HTML / "index.html", path)
        text = re.sub(r'href="([^"]*)"', reference_link, path.read_text(encoding="utf-8"))
        write(path, text.replace("<main>", '<main><a class="learning-return" href="' + target
                                + '">← Back to the interactive learning path</a>', 1))
    for path in HTML.glob("searchindex*"):
        if path.suffix in (".js", ".json"):
            write(path, path.read_text(encoding="utf-8").replace('"index.html', '"reference.html'))
    for path in HTML.glob("toc-*.js"):
        write(path, path.read_text(encoding="utf-8").replace('href="index.html', 'href="reference.html'))
    destination = HTML / "learn"
    destination.mkdir(exist_ok=True)
    for path in (BOOK / "learn").iterdir():
        if path.is_file() and path.name != "index.html":
            shutil.copy2(path, destination / path.name)
    write(HTML / "index.html", (BOOK / "learn" / "index.html").read_text(encoding="utf-8"))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("build", "serve", "check"))
    parser.add_argument("--port", type=int, default=3000)
    args = parser.parse_args()
    if args.command == "check":
        check()
        return
    if args.command == "build":
        prepare()
        subprocess.run(["mdbook-mermaid", "install", str(BOOK)], cwd=ROOT, check=True)
        init = BOOK / "mermaid-init.js"
        write(init, init.read_text().replace("['ayu', 'navy', 'coal']", "['coal']")
              .replace("['light', 'rust']", "['light']"))
        subprocess.run(["mdbook", "build", str(BOOK)], cwd=ROOT, check=True)
        limit_themes()
        install_learning()
        check()
    else:
        from functools import partial
        from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

        if not (HTML / "index.html").is_file():
            parser.error("Build the book first: python3 scripts/build_book.py build")
        handler = partial(SimpleHTTPRequestHandler, directory=str(HTML))
        with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
            print(f"Local book: http://127.0.0.1:{args.port}/", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    main()
