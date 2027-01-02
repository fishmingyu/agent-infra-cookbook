"""The README in Chinese says what the English one says: the same links, commands, options and rows."""

from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
ENGLISH, CHINESE = (ROOT / name for name in ("README.md", "README.zh-CN.md"))
BOOK = "https://fishmingyu.github.io/agent-infra-cookbook/"


def parts(path: Path) -> dict[str, list[str]]:
    """What a translation keeps: each link's target outside the page, each command, each piece of code and each table
    row's code. Order inside a sentence is the language's own, so links and code are compared sorted."""
    text = path.read_text(encoding="utf-8")
    fences = re.findall(r"```(\w+)\n(.*?)```", text, re.S)
    prose = re.sub(r"```.*?```", "", text, flags=re.S)
    targets = re.findall(r"\]\(([^)\s]+)\)", prose) + re.findall(r'(?:href|src|srcset)="([^"]+)"', prose)
    return {
        # The two pages link to each other, and a link inside the page names a heading in its language. Each opens the
        # book in its own language, and once in the other.
        "links": sorted(target.replace(f"{BOOK}zh/", BOOK) for target in targets
                        if not target.startswith(("#", "README"))),
        "code": sorted(re.findall(r"`[^`]+`", prose)),
        "commands": [line.split("  #")[0].rstrip() for kind, body in fences if kind != "text" for line in body.splitlines()],
        # The layout names each file and package, then says what it holds in the page's language.
        "layout": [name for kind, body in fences if kind == "text" for name in re.findall(r"[\w/]+(?:\.py|/)", body)],
        "rows": [sorted(re.findall(r"`[^`]+`|\]\([^)]+\)", line)) for line in prose.splitlines() if line.startswith("|")],
        "headings": re.findall(r"^#+(?= )", prose, re.M),
    }


def test_both_readmes_hold_the_same_links_commands_and_rows():
    english, chinese = parts(ENGLISH), parts(CHINESE)
    for name in english:
        assert english[name], name
        assert chinese[name] == english[name], name
    # Of the links to the book, all but one open it in the page's own language.
    opened = {page: re.findall(rf"{BOOK}(zh/)?", page.read_text(encoding="utf-8")) for page in (ENGLISH, CHINESE)}
    assert opened[ENGLISH].count("zh/") == 1 and opened[CHINESE].count("") == 1


def test_each_readme_links_to_the_other_and_to_its_own_headings():
    for page, other in ((ENGLISH, CHINESE), (CHINESE, ENGLISH)):
        text = page.read_text(encoding="utf-8")
        assert f'<a href="{other.name}">' in text
        # GitHub's anchor for a heading: its words in lower case, with a hyphen for each space.
        anchors = {re.sub(r"[^\w\- ]", "", heading).strip().lower().replace(" ", "-")
                   for heading in re.findall(r"^#+ (.+)$", text, re.M)}
        inside = re.findall(r'href="#([^"]+)"', text)
        assert inside and [link for link in inside if link not in anchors] == []
