"""Build or serve the book: the Agent Lab, the reference chapters and the source pages. Fail on a broken local link."""

import argparse
from hashlib import sha256
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from urllib.parse import unquote, urlsplit, urlunsplit

try:  # imported as scripts.build_book
    from .book_markdown import escape, highlight_json, highlight_python, render
except ImportError:  # run as python3 scripts/build_book.py
    from book_markdown import escape, highlight_json, highlight_python, render

ROOT = Path(__file__).resolve().parents[1]
BOOK = ROOT / "book"
HTML = BOOK / "html"
NAME = "Agent Infra Cookbook"
REPOSITORY = "https://github.com/fishmingyu/agent-infra-cookbook"
CODE_ROOTS = ("agent", "examples", "tests", "config", "evals", "scripts", "book/learn")
SOURCE_SUFFIXES = (".py", ".json", ".md", ".toml", ".mjs", ".js", ".css", ".html", ".svg")
ICONS = {  # the Agent Lab's icon paths (book/learn/app.mjs)
    "arrow": "M4 8h12m-5-5 5 5-5 5",
    "external": "M6 3H3v10h10v-3M9 2h5v5M7 9l7-7",
    "search": "m11 11 4 4M12 7a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z",
    "chevron": "m6 3 5 5-5 5",
    "moon": "M13 10A6 6 0 0 1 6 2a6 6 0 1 0 7 8Z",
    "sun": "M8 1v1m0 12v1M1 8h1m12 0h1M3 3l1 1m8 8 1 1M3 13l1-1m8-8 1-1M11 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
    "menu": "M2 4h12M2 8h12M2 12h12",
}


# Applies a saved dark theme before the page paints, as the Agent Lab does.
THEME = ('<script>try{if(JSON.parse(localStorage.getItem("agent-lab-theme-v1"))==="dark")'
         'document.documentElement.dataset.theme="dark"}catch{}</script>')


# Reopens the parts and restores the scroll the contents had on the last page, before this one paints, then scrolls
# only as far as it takes to show the current link. reference.mjs saves them when the page goes away.
NAV_PLACE = ('<script>try{const n=document.querySelector(".lesson-nav"),s=JSON.parse(sessionStorage.getItem('
             '"agent-lab-nav"))||{};n.querySelectorAll("details").forEach(d=>{if((s.open||[]).includes(d.dataset.part))'
             'd.open=true});n.scrollTop=s.top||0;const c=n.querySelector("[aria-current]");if(c){const a=c.getBoundingClientRect(),'
             'b=n.getBoundingClientRect();if(a.top<b.top)n.scrollTop-=b.top-a.top;else if(a.bottom>b.bottom)'
             'n.scrollTop+=a.bottom-b.bottom}}catch{}</script>')


def icon(name: str, cls: str = "") -> str:
    return (f'<svg class="icon {cls}" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" '
            f'stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
            f'<path d="{ICONS[name]}"/></svg>')


def relative(target: Path, page: Path) -> str:
    """A link from one output page to another; both are relative to the output directory."""
    return Path(os.path.relpath(target, page.parent)).as_posix()


def book_pages() -> tuple[dict[Path, Path], dict[Path, Path], dict[Path, Path]]:
    """Map each document, tracked source file and source directory to its page in the output directory."""
    documents = {
        ROOT / "README.md": Path("reference.html"),
        ROOT / "ROADMAP.md": Path("roadmap.html"),
        BOOK / "README.md": Path("building.html"),
        **{path: path.relative_to(ROOT).with_suffix(".html") for path in sorted((ROOT / "docs").rglob("*.md"))},
    }
    tracked = subprocess.check_output(["git", "ls-files", "-z", "--", *CODE_ROOTS], cwd=ROOT).decode().split("\0")
    files = sorted(ROOT / name for name in tracked
                   if name and Path(name).suffix in SOURCE_SUFFIXES and not (ROOT / name).is_symlink())
    directories = sorted({parent for path in files for parent in path.parents if ROOT in parent.parents})
    sources = {path: Path("source") / f"{path.relative_to(ROOT).as_posix()}.html" for path in files}
    folders = {path: Path("source") / path.relative_to(ROOT) / "index.html" for path in directories}
    return documents, sources, folders


def linker(original: Path, page: Path, pages: dict[Path, Path]):
    """Resolve a Markdown link against its original file and point it at that file's page."""
    def link(url: str) -> str:
        parts = urlsplit(url)
        if parts.scheme or parts.netloc or not parts.path:
            return url
        target = (original.parent / unquote(parts.path)).resolve()
        if target not in pages:
            raise ValueError(f"{original.relative_to(ROOT)}: no book page for {url}")
        return urlunsplit(("", "", relative(pages[target], page), parts.query, parts.fragment))
    return link


def navigation(pages: dict[Path, Path]) -> list[tuple[str, list[tuple[str, Path]]]]:
    """The parts and chapters listed in book/SUMMARY.md, then the source browser."""
    parts: list[tuple[str, list[tuple[str, Path]]]] = [("", [])]
    for line in (BOOK / "SUMMARY.md").read_text(encoding="utf-8").splitlines():
        if heading := re.match(r"#\s+(.+)", line):
            if heading[1] != "Summary":
                parts.append((heading[1], []))
        elif entry := re.match(r"\s*(?:-\s+)?\[([^\]]+)\]\(([^)]+)\)", line):
            target = (BOOK / entry[2]).resolve()
            if target not in pages:
                raise ValueError(f"book/SUMMARY.md: no book page for {entry[2]}")
            parts[-1][1].append((entry[1], pages[target]))
    parts.append(("Implementation", [("Browse the implementation", Path("source/index.html"))]))
    return [part for part in parts if part[1]]


def sidebar(nav, path: Path, root: str) -> str:
    """The book's parts, with the current page's part open."""
    current = next((part for part, entries in nav if any(target == path for _, target in entries)),
                   "Implementation" if path.parts[0] == "source" else "")
    groups = []
    for part, entries in nav:
        links = []
        for name, target in entries:
            state = ' class="ref-link current" aria-current="page"' if target == path else ' class="ref-link"'
            links.append(f'<a{state} href="{root}{target.as_posix()}">{escape(name)}</a>')
        if part:
            opened = " open" if part == current else ""
            groups.append(f'<details class="nav-group" data-part="{escape(part)}"{opened}>'
                          f'<summary><h2>{escape(part)}</h2>{icon("chevron")}'
                          f'</summary>{"".join(links)}</details>')
        else:
            groups.append(f'<div class="ref-intro">{"".join(links)}</div>')
    return (f'<aside class="sidebar" aria-label="Reference contents"><nav class="lesson-nav ref-nav">{"".join(groups)}'
            f'</nav>{NAV_PLACE}<div class="sidebar-bottom"><a class="sidebar-source" href="{REPOSITORY}">Explore the '
            f'source {icon("external")}</a></div></aside>')


def outline(toc, github: str) -> str:
    """The right column: this page's sections and its file on GitHub."""
    parts = []
    if toc:
        parts.append("<p>On this page</p>")
        parts += [f'<a class="toc-{level}" href="#{anchor}">{escape(text)}</a>' for level, anchor, text in toc]
    if github:
        parts.append(f'<a class="ref-github" href="{github}">View on GitHub {icon("external")}</a>')
    return f'<aside class="ref-toc" aria-label="On this page">{"".join(parts)}</aside>' if parts else ""


def pager(previous, following, root: str) -> str:
    links = []
    for kind, label, entry in (("previous", "Previous", previous), ("next", "Next", following)):
        if entry:
            name, target = entry
            links.append(f'<a class="footer-{kind}" href="{root}{target.as_posix()}"><span>{label}</span>'
                         f"<strong>{escape(name)}</strong></a>")
        else:
            links.append("<span></span>")
    return f'<footer class="page-footer ref-pager">{"".join(links)}</footer>' if previous or following else ""


def topbar(root: str) -> str:
    """The Agent Lab's header, with Reference as the current tab."""
    return f"""<header class="topbar">
<a class="brand" href="{root}index.html" aria-label="The Agent Lab home">
<img class="brand-mark" src="{root}learn/mark.svg" alt="" width="30" height="30">
<span>The Agent Lab<span class="brand-sub">Agent Infra Cookbook</span></span></a>
<nav class="top-nav" aria-label="Main navigation"><a href="{root}index.html" class="top-link">Learn by doing</a>
<a href="{root}reference.html" class="top-link active">Reference</a></nav>
<div class="top-actions">
<button class="search-button" data-action="search" aria-label="Search the reference">{icon("search")}
<span>Search the reference</span><kbd>/</kbd></button>
<button class="icon-button theme-button" data-action="theme" aria-label="Switch between light and dark">
{icon("moon", "theme-moon")}{icon("sun", "theme-sun")}</button>
<button class="icon-button mobile-menu" data-action="menu" aria-label="Show the contents" aria-expanded="false">
{icon("menu")}</button>
</div>
</header>"""


def page(path: Path, title: str, article: str, nav, crumbs: list[tuple[str, Path | None]],
         toc=(), around=(None, None), github: str = "") -> str:
    """A reference page in the Agent Lab's frame: its header, the book's parts and a reading column."""
    root = "../" * (len(path.parts) - 1)
    trail = icon("chevron").join(
        f'<a href="{root}{target.as_posix()}">{escape(name)}</a>' if target not in (None, path)
        else f"<span>{escape(name)}</span>" for name, target in crumbs)
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(title if title == NAME else f'{title} — {NAME}')}</title>
<link rel="icon" href="{root}learn/mark.svg" type="image/svg+xml">
<link rel="preload" href="{root}learn/lab-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="{root}learn/lab-mono.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="{root}learn/tokens.css">
<link rel="stylesheet" href="{root}learn/styles.css">
<link rel="stylesheet" href="{root}learn/reference.css">
{THEME}
<script type="module" src="{root}learn/reference.mjs"></script>
</head>
<body data-root="{root}">
<a class="skip-link" href="#main">Skip to the reference</a>
{topbar(root)}
{sidebar(nav, path, root)}
<main id="main" class="main ref-main" tabindex="-1">
<div class="ref-layout">
<article class="ref-article">
<nav class="lesson-crumbs" aria-label="Breadcrumb">{trail}</nav>
<div class="prose">
{article}
</div>
{pager(*around, root)}
</article>
{outline(toc, github)}
</div>
</main>
<dialog id="search-dialog" aria-labelledby="search-title"></dialog>
</body>
</html>
"""


def on_github(name: str, kind: str = "blob") -> str:
    return f'<a href="{REPOSITORY}/{kind}/main/{name}">View on GitHub {icon("external")}</a>'


def source_article(path: Path) -> str:
    text = path.read_text(encoding="utf-8").rstrip("\n")
    name = path.relative_to(ROOT).as_posix()
    code = {".py": highlight_python, ".json": highlight_json}.get(path.suffix, escape)(text)
    count = text.count("\n") + 1
    gutter = "\n".join(f'<span id="L{n}">{n}</span>' for n in range(1, count + 1))
    return (f'<h1 class="source-title"><code>{escape(name)}</code></h1>'
            f'<p class="source-meta"><span>{count} lines, read-only from this checkout</span>{on_github(name)}</p>'
            f'<div class="source-view"><pre class="source-gutter">{gutter}</pre>'
            f'<pre class="source-code"><code>{code}</code></pre></div>')


def lesson_numbers(pages: list[dict]) -> dict[str, str]:
    """Map each lesson id to the number the course shows for it.

    A lesson with a "parent" is a part of that lesson: the unit shares one number and its pages take letters
    (02-a, 02-b), so a part does not move the numbers after it.
    """
    numbers = {}
    for position, top in enumerate((page for page in pages if "parent" not in page), 1):
        unit = [top, *(page for page in pages if page.get("parent") == top["id"])]
        for letter, page in zip("abcdefgh", unit):
            numbers[page["id"]] = f"{position:02}-{letter}" if len(unit) > 1 else f"{position:02}"
    return numbers


def build(out: Path = HTML) -> None:
    """Write the Agent Lab, every reference and source page and the search index into out, then check its links."""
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
    # Figures in docs/assets keep their place next to the chapters that show them.
    assets = {path: path.relative_to(ROOT) for path in sorted((ROOT / "docs" / "assets").rglob("*"))
              if path.is_file() and not path.is_symlink()}
    for path, target in assets.items():
        (out / target).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, out / target)

    documents, sources, folders = book_pages()
    pages = {**documents, **sources, **folders}
    # A chapter's link to a standalone experiment opens it; its source page still shows the HTML.
    experiments = {path: Path("learn") / path.name for path in (BOOK / "learn").glob("*.html")
                   if path.name != "index.html"}
    nav = navigation(pages)
    order = [entry for _, entries in nav for entry in entries]
    part_of = {target: part for part, entries in nav for _, target in entries}
    index = []

    def write(path: Path, markup: str) -> None:
        (out / path).parent.mkdir(parents=True, exist_ok=True)
        (out / path).write_text(markup, encoding="utf-8")

    for original, target in documents.items():
        name = original.relative_to(ROOT).as_posix()
        doc = render(original.read_text(encoding="utf-8"), linker(original, target, {**pages, **experiments, **assets}),
                     f"{REPOSITORY}/blob/main/{name}")
        title = doc.title or target.stem
        position = next((i for i, (_, path) in enumerate(order) if path == target), None)
        around = (None, None) if position is None else (
            order[position - 1] if position > 0 else None, order[position + 1] if position + 1 < len(order) else None)
        crumbs = [(NAME, Path("reference.html"))] + (
            [(part_of[target], None)] if part_of.get(target) else [])
        toc = [(h.level, h.id, h.text) for h in doc.headings if h.level in (2, 3)]
        write(target, page(target, title, doc.html, nav, crumbs, toc, around, f"{REPOSITORY}/blob/main/{name}"))
        for heading, text in doc.sections:
            anchor = f"#{heading.id}" if heading and heading.level > 1 else ""
            index.append({"page": title, "section": heading.text if heading and heading.level > 1 else "",
                          "url": target.as_posix() + anchor, "text": text})

    browse = [("Implementation", Path("source/index.html"))]
    listed = {**sources, **folders}
    for original, target in sources.items():
        name = original.relative_to(ROOT).as_posix()
        crumbs = browse + [(parent.name, folders[parent]) for parent in reversed(original.parents)
                           if parent in folders]
        write(target, page(target, name, source_article(original), nav, crumbs))
        index.append({"page": "Source", "section": name, "url": target.as_posix(), "text": ""})
    for directory, target in folders.items():
        name = directory.relative_to(ROOT).as_posix()
        children = sorted((path for path in listed if path.parent == directory),
                          key=lambda path: (path not in folders, path.name))
        items = "".join(f'<li><a href="{relative(listed[child], target)}">{escape(child.name)}'
                        f'{"/" if child in folders else ""}</a></li>' for child in children)
        crumbs = browse + [(parent.name, folders[parent]) for parent in reversed(directory.parents)
                           if parent in folders]
        write(target, page(target, f"{name}/", f'<h1 class="source-title"><code>{escape(name)}/</code></h1>'
                           f'<p class="source-meta">{on_github(name, "tree")}</p><ul class="source-list">{items}</ul>',
                           nav, crumbs))
    roots = "".join(f'<li><a href="{name}/index.html">{name}/</a></li>' for name in CODE_ROOTS)
    write(Path("source/index.html"), page(
        Path("source/index.html"), "Browse the implementation",
        f"<h1>Browse the implementation</h1><p>Read-only copies of the project's files from this checkout.</p>"
        f'<ul class="source-list">{roots}</ul>', nav,
        [(NAME, Path("reference.html")), ("Implementation", None)], around=(order[-2], None)))

    course = json.loads((BOOK / "learn" / "curriculum.json").read_text(encoding="utf-8"))
    pages = [course["introduction"], *course["lessons"]]
    numbers = lesson_numbers(pages)
    for lesson in pages:
        index.append({"page": f"Question {numbers[lesson['id']]}", "section": lesson["title"],
                      "url": f"index.html#/lesson/{lesson['id']}/0", "text": lesson["summary"].replace("**", "")})
    write(Path("search-index.json"), json.dumps(index, ensure_ascii=False, separators=(",", ":")))
    print(f"Built {len(documents)} reference pages and {len(sources)} source pages.", flush=True)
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
    """Check local links, fragments and assets in the built book, and each question's reference and source pages."""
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
    if curriculum.exists():
        for lesson in lessons:
            for link in (lesson["doc"], f"source/{lesson['source']}.html"):
                checked += 1
                if not (out / link).is_file():
                    failures.append(f"learning question {lesson['id']}: missing {link}")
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
