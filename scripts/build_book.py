"""Build or serve the book: the Agent Lab, a course in the browser. Fail on a broken local link."""

import argparse
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import shutil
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
    # Version the interactive assets together so a rebuilt book cannot mix old and new modules.
    assets = sorted(path for path in (BOOK / "learn").iterdir()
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
