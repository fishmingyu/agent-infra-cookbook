"""Bounded HTTP reads and text extraction using only the standard library.

Timeouts limit each network wait. Text can be truncated; JSON must be complete.
No model credentials are attached, and private addresses are not filtered.
"""

import codecs
import json
import math
import urllib.parse
import urllib.request
import zlib
from html.parser import HTMLParser

from agent.client import USER_AGENT
from agent.errors import APIConnectionError, ExtractionError, translate_errors


def _inflate(raw: bytes, encoding: str, max_bytes: int) -> tuple[bytes, bool]:
    """Decode at most one byte beyond the output limit, including gzip members."""
    decoder = zlib.decompressobj(31 if encoding == "gzip" else zlib.MAX_WBITS)
    try:
        try:
            decoded = decoder.decompress(raw, max_bytes + 1)
        except zlib.error:
            if encoding != "deflate":
                raise
            decoder = zlib.decompressobj(-zlib.MAX_WBITS)
            decoded = decoder.decompress(raw, max_bytes + 1)
        while encoding == "gzip" and decoder.eof and decoder.unused_data and len(decoded) <= max_bytes:
            remaining = decoder.unused_data
            decoder = zlib.decompressobj(31)
            decoded += decoder.decompress(remaining, max_bytes + 1 - len(decoded))
        if encoding == "deflate" and decoder.unused_data:
            raise ExtractionError("invalid deflate response: trailing data")
        return decoded, decoder.eof
    except zlib.error as error:
        raise ExtractionError(f"invalid {encoding} response: {error}") from None


def _get(url: str, accept: str, timeout: float, max_bytes: int, *, truncate=False) -> tuple[str, bool, bool]:
    if not isinstance(url, str):
        raise ValueError("url must be an HTTP or HTTPS URL")
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ValueError("url must be an HTTP or HTTPS URL")
    if parts.username is not None or parts.password is not None:
        raise ValueError("credentials in URLs are not supported")
    if type(timeout) not in (int, float) or not math.isfinite(timeout) or timeout <= 0:
        raise ValueError("timeout must be a positive finite number")
    if type(max_bytes) is not int or max_bytes < 1:
        raise ValueError("max_bytes must be a positive integer")
    request = urllib.request.Request(url, headers={
        "Accept": accept, "Accept-Encoding": "identity", "User-Agent": USER_AGENT,
    })
    with translate_errors(max_error_bytes=max_bytes), urllib.request.urlopen(request, timeout=timeout) as response:
        raw = response.read(max_bytes + 1)
        cut = len(raw) > max_bytes
        if cut and not truncate:
            raise ExtractionError(f"response exceeds {max_bytes} bytes")
        if not cut and response.length:
            raise APIConnectionError(f"connection closed with {response.length} bytes missing")
        encoding = response.headers.get("Content-Encoding", "identity").strip().lower()
        if encoding in ("gzip", "deflate"):
            raw, complete = _inflate(raw, encoding, max_bytes)
            if len(raw) > max_bytes:
                if not truncate:
                    raise ExtractionError(f"decompressed response exceeds {max_bytes} bytes")
                cut = True
            if not complete and not cut:
                raise ExtractionError(f"invalid {encoding} response: incomplete stream")
        elif encoding not in ("", "identity"):
            raise ExtractionError(f"unsupported Content-Encoding: {encoding}")
        charset = response.headers.get_content_charset() or "utf-8"
        try:
            # A deliberate byte cut may split a character; only that tail is dropped.
            decoder = codecs.getincrementaldecoder(charset)()
            text = decoder.decode(raw[:max_bytes], final=not cut)
        except (UnicodeError, LookupError) as error:
            raise ExtractionError(f"cannot decode response as {charset}: {error}") from None
        content_type = response.headers.get_content_type()
        html = content_type in ("text/html", "application/xhtml+xml")
        if "Content-Type" not in response.headers:
            html = text.lstrip().startswith("<")
        return text, html, cut


class _PageText(HTMLParser):
    """Keep text and block boundaries, skipping non-body and executable content."""
    ignored = {"script", "style", "template", "title"}
    head_tags = {"base", "basefont", "bgsound", "link", "meta", "noframes", "noscript",
                 "script", "style", "template", "title"}
    blocks = {"article", "blockquote", "br", "dd", "div", "dl", "dt", "h1", "h2", "h3", "h4", "h5", "h6",
              "hr", "li", "main", "p", "pre", "section", "td", "th", "tr"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.hidden = 0
        self.in_head = False

    def handle_starttag(self, tag, attrs):
        if tag == "head":
            self.in_head = True
        elif self.in_head and not self.hidden and tag not in self.head_tags:
            self.in_head = False  # body content implicitly closes an omitted </head>
        if tag in self.ignored:
            self.hidden += 1
        if not self.in_head and not self.hidden and tag in self.blocks:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag == "head":
            self.in_head = False
        if tag in self.ignored:
            self.hidden = max(0, self.hidden - 1)
        if not self.in_head and not self.hidden and tag in self.blocks:
            self.parts.append("\n")

    def handle_data(self, data):
        if self.in_head and not self.hidden and data.strip():
            self.in_head = False  # a text-only body can also omit its start tag
        if not self.in_head and not self.hidden:
            self.parts.append(data)

    def text(self):
        lines = (" ".join(line.split()) for line in "".join(self.parts).splitlines())
        return "\n".join(line for line in lines if line)


def get_json(url: str, *, timeout: float = 10, max_bytes: int = 1_000_000):
    """GET and parse a complete JSON value; oversized responses raise."""
    text, _, _ = _get(url, "application/json", timeout, max_bytes)
    try:
        return json.loads(text)
    except (ValueError, RecursionError) as error:
        raise ExtractionError(f"invalid JSON response: {error}") from None


def get_text(url: str, *, timeout: float = 10, max_bytes: int = 1_000_000, raw_html: bool = False) -> str:
    """GET text or HTML body text, marking a prefix cut at the byte limit.

    raw_html=True preserves markup. Neither mode executes JavaScript.
    The cap applies to compressed and decoded source bytes before extraction;
    the truncation marker is extra. This is not a browser or readability engine.
    """
    if not isinstance(raw_html, bool):
        raise ValueError("raw_html must be a bool")
    text, html, cut = _get(url, "text/plain, text/html;q=0.9, */*;q=0.1", timeout, max_bytes, truncate=True)
    if html and not raw_html:
        parser = _PageText()
        parser.feed(text)
        if cut:
            # A tag boundary flushes buffered text but leaves unfinished markup pending.
            parser.feed("<")
        else:
            parser.close()
        text = parser.text()
    return text + f"\n[truncated at {max_bytes} bytes]" if cut else text
