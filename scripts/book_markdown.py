"""Markdown to HTML for the subset this project's docs use, with the standard library only.

Supported: ATX headings with GitHub-style ids, paragraphs, fenced code, tables with column alignment,
ordered, unordered and task lists whose items continue on the following lines, and inline code, images,
links, bold and emphasis. Any other syntax is escaped and shown as written.
"""

from dataclasses import dataclass, field
import html
import io
import keyword
import re
import tokenize
from typing import Callable

FENCE = re.compile(r"^(`{3,})\s*([\w+-]*)\s*$")
HEADING = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
ITEM = re.compile(r"^(\s*)([-*+]|\d+\.)\s+(.*)$")
TASK = re.compile(r"^\[([ xX])\]\s+")
TABLE_RULE = re.compile(r"^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$")
INLINE = re.compile(
    r"(?P<code>(?<!`)(?P<ticks>`+)(?!`)(?P<body>.+?)(?<!`)(?P=ticks)(?!`))"
    r"|(?P<image>!\[(?P<alt>[^\]]*)\]\((?P<src>[^)\s]+)\))"
    r"|(?P<link>\[(?P<label>(?:`[^`]*`|[^\]])+)\]\((?P<url>[^)\s]+)\))"
    r"|(?P<strong>\*\*(?P<strong_body>.+?)\*\*)"
    r"|(?P<em>(?<![\w*])\*(?P<em_body>[^*\s](?:.*?[^*\s])?)\*(?![\w*]))"
    r"|(?P<escape>\\[\\`*_{}\[\]()#+\-.!|])",
    re.S,
)
TAG = re.compile(r"<[^>]+>")


@dataclass
class Heading:
    level: int
    id: str
    text: str


@dataclass
class Document:
    """A rendered page: its HTML, its headings in order, and the plain text under each heading for search."""

    html: str
    headings: list[Heading] = field(default_factory=list)
    sections: list[tuple[Heading | None, str]] = field(default_factory=list)

    @property
    def title(self) -> str:
        return next((h.text for h in self.headings if h.level == 1), "")


def escape(text: str) -> str:
    return html.escape(text, quote=False)


def plain(markup: str) -> str:
    return html.unescape(TAG.sub("", markup))


def slug(text: str, seen: dict[str, int]) -> str:
    """GitHub's heading id: lowercase, punctuation dropped, spaces as hyphens, repeats numbered."""
    base = re.sub(r"[^\w\- ]", "", text.lower()).replace(" ", "-")
    count = seen.get(base, 0)
    seen[base] = count + 1
    return f"{base}-{count}" if count else base


def inline(text: str, link: Callable[[str], str]) -> str:
    out, pos = [], 0
    for m in INLINE.finditer(text):
        out.append(escape(text[pos:m.start()]))
        if m["code"]:
            body = m["body"].replace("\n", " ")
            if len(body) > 2 and body[0] == body[-1] == " ":
                body = body[1:-1]
            out.append(f"<code>{escape(body)}</code>")
        elif m["image"]:
            out.append(f'<img src="{html.escape(link(m["src"]))}" alt="{html.escape(plain(inline(m["alt"], link)))}">')
        elif m["link"]:
            out.append(f'<a href="{html.escape(link(m["url"]))}">{inline(m["label"], link)}</a>')
        elif m["strong"]:
            out.append(f"<strong>{inline(m['strong_body'], link)}</strong>")
        elif m["em"]:
            out.append(f"<em>{inline(m['em_body'], link)}</em>")
        else:
            out.append(escape(m["escape"][1]))
        pos = m.end()
    out.append(escape(text[pos:]))
    return "".join(out)


# The classes of book/learn/highlight.mjs, whose colours styles.css holds: the book colours code by one rule.
JSON_TOKEN = re.compile(r'"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?\b')


def highlight_json(code: str) -> str:
    """Mark keys, strings, and numbers and literals in JSON text. A string followed by a colon is a key."""
    out, pos = [], 0
    for match in JSON_TOKEN.finditer(code):
        token = match[0]
        key = code[match.end():].lstrip().startswith(":")
        kind = "number" if not token.startswith('"') else "key" if key else "string"
        out.append(escape(code[pos:match.start()]) + f'<span class="syntax-{kind}">{escape(token)}</span>')
        pos = match.end()
    return "".join(out) + escape(code[pos:])


def highlight_python(code: str) -> str:
    """Mark keywords, defined names, strings, numbers and comments; escaped plain text if the code won't tokenize."""
    try:
        tokens = list(tokenize.generate_tokens(io.StringIO(code).readline))
    except (tokenize.TokenError, IndentationError, SyntaxError):
        return escape(code)
    starts = [0]
    for line in code.splitlines(keepends=True):
        starts.append(starts[-1] + len(line))
    strings = {tokenize.STRING} | {getattr(tokenize, name) for name in
                                   ("FSTRING_START", "FSTRING_MIDDLE", "FSTRING_END") if hasattr(tokenize, name)}
    out, pos, defining = [], 0, False
    for token in tokens:
        kind = None
        if token.type == tokenize.NAME:
            kind = "def" if defining else "keyword" if keyword.iskeyword(token.string) else None
        elif token.type in strings:
            kind = "string"
        elif token.type == tokenize.NUMBER:
            kind = "number"
        elif token.type == tokenize.COMMENT:
            kind = "comment"
        defining = token.type == tokenize.NAME and token.string in ("def", "class")
        if kind is None:
            continue
        start = starts[token.start[0] - 1] + token.start[1]
        end = starts[token.end[0] - 1] + token.end[1]
        if start < pos:
            continue
        out.append(escape(code[pos:start]) + f'<span class="syntax-{kind}">{escape(code[start:end])}</span>')
        pos = end
    out.append(escape(code[pos:]))
    result = "".join(out)
    return result if plain(result) == code else escape(code)


HIGHLIGHT = {"python": highlight_python, "json": highlight_json}


def code_block(language: str, code: str, github: str | None) -> str:
    body = HIGHLIGHT.get(language, escape)(code)
    block = f'<pre><code class="language-{language or "text"}">{body}</code></pre>'
    if language == "mermaid":
        drawn = f' <a href="{html.escape(github)}">GitHub draws it</a>.' if github else ""
        caption = f"<figcaption>A diagram in Mermaid notation.{drawn}</figcaption>"
        return f'<figure class="diagram-source">{block}{caption}</figure>'
    return block


def cells(row: str) -> list[str]:
    row = row.strip().removeprefix("|").removesuffix("|")
    return [cell.strip().replace("\\|", "|") for cell in re.split(r"(?<!\\)\|", row)]


def table_row(values: list[str], tag: str, align: list[str], link: Callable[[str], str]) -> str:
    out = []
    for value, side in zip(values, align + [""] * len(values)):
        style = f' style="text-align:{side}"' if side else ""
        out.append(f"<{tag}{style}>{inline(value, link)}</{tag}>")
    return "<tr>" + "".join(out) + "</tr>"


def render(text: str, link: Callable[[str], str] = lambda url: url, github: str | None = None) -> Document:
    """Render Markdown; link maps each link target, and github is where a reader can see the page drawn by GitHub."""
    lines = text.splitlines()
    doc, seen, out = Document(""), {}, []
    heading: Heading | None = None
    words: list[str] = []

    def emit(markup: str, searchable: bool = True) -> None:
        out.append(markup)
        if searchable:
            words.append(plain(markup))

    def starts_block(line: str) -> bool:
        return bool(FENCE.match(line) or HEADING.match(line) or ITEM.match(line))

    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.strip():
            i += 1
        elif fence := FENCE.match(line):
            ticks, body = fence[1], []
            i += 1
            while i < len(lines) and not (lines[i].strip().startswith(ticks) and set(lines[i].strip()) == {"`"}):
                body.append(lines[i])
                i += 1
            i += 1
            emit(code_block(fence[2], "\n".join(body), github), searchable=False)
        elif match := HEADING.match(line):
            doc.sections.append((heading, " ".join(words)))
            words = []
            content = inline(match[2], link)
            heading = Heading(len(match[1]), slug(plain(content), seen), plain(content))
            doc.headings.append(heading)
            emit(f'<h{heading.level} id="{heading.id}">{content}<a class="anchor" href="#{heading.id}" '
                 f'aria-label="Link to this section">#</a></h{heading.level}>', searchable=False)
            i += 1
        elif line.lstrip().startswith("|") and i + 1 < len(lines) and TABLE_RULE.match(lines[i + 1]):
            head = cells(line)
            align = [("center" if c.startswith(":") and c.endswith(":") else "right" if c.endswith(":")
                      else "left" if c.startswith(":") else "") for c in cells(lines[i + 1])]
            i += 2
            rows = []
            while i < len(lines) and lines[i].lstrip().startswith("|"):
                rows.append(table_row(cells(lines[i]), "td", align, link))
                i += 1
            emit(f'<div class="table-wrap"><table><thead>{table_row(head, "th", align, link)}</thead>'
                 f'<tbody>{"".join(rows)}</tbody></table></div>')
        elif first := ITEM.match(line):
            ordered = first[2][0].isdigit()
            items: list[list[list[str]]] = []
            while i < len(lines):
                item = ITEM.match(lines[i])
                if item and item[2][0].isdigit() == ordered and len(item[1]) == len(first[1]):
                    items.append([[item[3]]])
                elif not lines[i].strip():
                    j = i
                    while j < len(lines) and not lines[j].strip():
                        j += 1
                    following = ITEM.match(lines[j]) if j < len(lines) else None
                    if following and following[2][0].isdigit() == ordered and len(following[1]) == len(first[1]):
                        i = j
                        continue
                    if j < len(lines) and lines[j].startswith("  ") and not starts_block(lines[j]):
                        items[-1].append([])
                        i = j
                        continue
                    break
                elif FENCE.match(lines[i]) or HEADING.match(lines[i]):
                    break
                else:
                    items[-1][-1].append(lines[i].strip())
                i += 1
            start = int(first[2][:-1]) if ordered else 1
            tag = "ol" if ordered else "ul"
            numbering = f' start="{start}"' if start != 1 else ""
            parts = []
            for paragraphs in items:
                texts = [inline(" ".join(p), link) for p in paragraphs if p]
                task = TASK.match(" ".join(paragraphs[0]))
                if task:
                    texts[0] = inline(TASK.sub("", " ".join(paragraphs[0]), count=1), link)
                    box = f'<input type="checkbox" disabled{" checked" if task[1] != " " else ""}> '
                    texts[0] = box + texts[0]
                body = texts[0] if len(texts) == 1 else "".join(f"<p>{t}</p>" for t in texts)
                parts.append(f'<li class="task">{body}</li>' if task else f"<li>{body}</li>")
            emit(f"<{tag}{numbering}>{''.join(parts)}</{tag}>")
        else:
            paragraph = []
            while i < len(lines) and lines[i].strip() and not starts_block(lines[i]) and not (
                    lines[i].lstrip().startswith("|") and i + 1 < len(lines) and TABLE_RULE.match(lines[i + 1])):
                paragraph.append(lines[i].strip())
                i += 1
            emit(f"<p>{inline(chr(10).join(paragraph), link)}</p>")
    doc.sections.append((heading, " ".join(words)))
    doc.sections = [(h, " ".join(t.split())) for h, t in doc.sections if t.strip() or h]
    doc.html = "\n".join(out)
    return doc
