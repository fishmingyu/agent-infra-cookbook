"""Real HTTP fixtures: no external service or model key is required."""

import bz2
import gzip
import json
import zlib

import pytest

from agent import (
    APIConnectionError, APIStatusError, APITimeoutError, ExtractionError,
    Tool, ToolRegistry, get_json, get_text,
)


@pytest.mark.parametrize("value", [{"name": "\u5de5\u5177"}, [1, 2]])
def test_json_and_no_model_credentials(web, monkeypatch, value):
    base, routes, requests = web
    monkeypatch.setenv("OPENROUTER_API_KEY", "model-secret")
    routes["/api"] = (json.dumps(value, ensure_ascii=False).encode(), {}, 200, 0)
    assert get_json(base + "/api") == value
    assert requests[0][1]["Accept"] == "application/json"
    assert "Authorization" not in requests[0][1]


def test_text_charset_and_redirect(web):
    base, routes, requests = web
    routes["/redirect"] = (b"", {"Location": "/page"}, 302, 0)
    routes["/page"] = ("<p>café</p>".encode("latin-1"),
                       {"Content-Type": "text/html; charset=iso-8859-1"}, 200, 0)
    assert get_text(base + "/redirect") == "café"
    assert [path for path, _ in requests] == ["/redirect", "/page"]


@pytest.mark.parametrize("shown, sent", [
    ("/wiki/\u5317\u4eac?q=\u00e9", "/wiki/%E5%8C%97%E4%BA%AC?q=%C3%A9"), ("/a b", "/a%20b"), ("/page \n", "/page"),
    ("/wiki/%E5%8C%97?a=b+c&d=%zz", "/wiki/%E5%8C%97?a=b+c&d=%zz"),  # already escaped, or meant as it is
])
def test_an_address_may_be_written_as_a_browser_shows_it(web, shown, sent):
    base, routes, requests = web
    routes[sent] = (b"found", {"Content-Type": "text/plain"}, 200, 0)
    assert get_text(base + shown) == "found" and requests[0][0] == sent


def test_gzip_api_and_page_are_decoded_and_bounded(web):
    base, routes, requests = web
    routes["/api"] = (gzip.compress(b'{"phase":2}'), {"Content-Encoding": "gzip"}, 200, 0)
    routes["/page"] = (gzip.compress(b"<h1>Phase 2</h1>"), {"Content-Encoding": "gzip"}, 200, 0)
    assert get_json(base + "/api") == {"phase": 2}
    assert get_text(base + "/page") == "Phase 2"
    assert requests[0][1]["Accept-Encoding"] == "identity"
    routes["/large"] = (gzip.compress(b"x" * 1000), {"Content-Encoding": "gzip"}, 200, 0)
    assert get_text(base + "/large", max_bytes=100) == "x" * 100 + "\n[truncated at 100 bytes]"
    with pytest.raises(ExtractionError, match="decompressed response exceeds"):
        get_json(base + "/large", max_bytes=100)
    routes["/broken"] = (b"not a gzip stream", {"Content-Encoding": "gzip"}, 200, 0)
    with pytest.raises(ExtractionError, match="invalid gzip response"):
        get_text(base + "/broken")


def test_http_status_becomes_tool_feedback(web):
    base, routes, _ = web
    # Phase 1 already covers status subclasses; this checks web -> tool feedback.
    routes["/error"] = (b'{"error":{"message":"service unavailable"}}', {}, 404, 0)
    with pytest.raises(APIStatusError) as caught:
        get_json(base + "/error")
    assert caught.value.status == 404
    tools = ToolRegistry([Tool("get_json", "Read an API", {}, get_json)])
    result = tools.execute({"id": "api", "function": {
        "name": "get_json", "arguments": json.dumps({"url": base + "/error"}),
    }})
    assert result["tool_call_id"] == "api"
    assert "service unavailable" in json.loads(result["content"])["error"]["message"]


@pytest.mark.parametrize("body, headers", [
    (b"<html>not JSON</html>", {}),
    (b'{"x":"\xff"}', {}),
    (b"{}", {"Content-Type": "application/json; charset=not-a-charset"}),
])
def test_invalid_responses(web, body, headers):
    base, routes, _ = web
    routes["/bad"] = (body, headers, 200, 0)
    with pytest.raises(ExtractionError):
        get_json(base + "/bad")


def test_a_charset_cannot_decompress_a_page_past_the_cap(web):
    base, routes, _ = web
    routes["/bomb"] = (bz2.compress(b"x" * 1_000_000), {"Content-Type": "text/plain; charset=bz2"}, 200, 0)
    with pytest.raises(ExtractionError, match="cannot decode response as bz2"):  # one of Python's codecs, but no text
        get_text(base + "/bomb", max_bytes=1000)


def test_size_limit_and_truncated_body(web):
    base, routes, _ = web
    routes["/large"] = (b"12345", {}, 200, 0)
    assert get_text(base + "/large", max_bytes=5) == "12345"
    assert get_text(base + "/large", max_bytes=4) == "1234\n[truncated at 4 bytes]"
    with pytest.raises(ExtractionError, match="exceeds"):
        get_json(base + "/large", max_bytes=4)
    routes["/partial"] = (b"{}", {"Content-Length": "20"}, 200, 0)
    with pytest.raises(APIConnectionError, match="missing"):
        get_json(base + "/partial")
    routes["/large_error"] = (b"upstream error" * 100, {}, 503, 0)
    with pytest.raises(APIStatusError) as caught:
        get_json(base + "/large_error", max_bytes=8)
    assert caught.value.status == 503
    assert caught.value.body == "upstream"


def test_timeout(web):
    base, routes, _ = web
    routes["/slow"] = (b"{}", {}, 200, 0.2)
    with pytest.raises(APITimeoutError):
        get_json(base + "/slow", timeout=0.03)


@pytest.mark.parametrize("url, options", [
    ("file:///etc/passwd", {}), ("https:///missing-host", {}), (None, {}),
    ("http://user:secret@example.com/", {}),
    ("https://example.com", {"timeout": 0}),
    ("https://example.com", {"timeout": float("nan")}),
    ("https://example.com", {"max_bytes": True}),
])
def test_invalid_options_do_not_make_requests(monkeypatch, url, options):
    monkeypatch.setattr("urllib.request.urlopen", lambda *a, **k: pytest.fail("unexpected HTTP request"))
    with pytest.raises(ValueError):
        get_text(url, **options)


@pytest.mark.parametrize("raw_deflate", [False, True])
def test_deflate_is_decoded_and_bounded(web, raw_deflate):
    base, routes, _ = web
    def compress(body):
        encoder = zlib.compressobj(wbits=-zlib.MAX_WBITS if raw_deflate else zlib.MAX_WBITS)
        return encoder.compress(body) + encoder.flush()
    compressed = compress(b"<h1>tools</h1>")
    routes["/page"] = (compressed, {"Content-Encoding": "deflate"}, 200, 0)
    assert get_text(base + "/page") == "tools"
    routes["/large"] = (compress(b"x" * 1000), {"Content-Encoding": "deflate"}, 200, 0)
    assert get_text(base + "/large", max_bytes=100) == "x" * 100 + "\n[truncated at 100 bytes]"
    with pytest.raises(ExtractionError, match="decompressed response exceeds"):
        get_json(base + "/large", max_bytes=100)
    routes["/broken"] = (compressed[:-1], {"Content-Encoding": "deflate"}, 200, 0)
    with pytest.raises(ExtractionError, match="invalid deflate response"):
        get_text(base + "/broken")


def test_html_body_extraction_and_raw_override(web):
    base, routes, _ = web
    page = '<html><head><title>Title</title><style>.x{color:red}</style></head><body><h1>Python</h1><p>A <b>language</b> &amp; tools.</p><script>danger()</script><template>hidden</template><!-- comment --></body></html>'
    routes["/page"] = (page.encode(), {"Content-Type": "text/html"}, 200, 0)
    assert get_text(base + "/page") == "Python\nA language & tools."
    assert get_text(base + "/page", raw_html=True) == page
    routes["/plain"] = (b"literal <script>text</script>", {"Content-Type": "text/plain"}, 200, 0)
    assert get_text(base + "/plain") == "literal <script>text</script>"


@pytest.mark.parametrize("body", [
    "</head><body><p>Visible</p></body>",
    "<body><p>Visible</p></body>",
    "<p>Visible</p>",
    "Visible",
    "<template><div>Hidden</div></template><p>Visible</p>",
])
def test_omitted_head_end_tag_keeps_body_text(web, body):
    base, routes, _ = web
    page = '<!doctype html><html><head><meta charset="utf-8"><title>Hidden</title><style>hidden{}</style>' + body
    routes["/page"] = (page.encode(), {"Content-Type": "text/html"}, 200, 0)
    assert get_text(base + "/page") == "Visible"


@pytest.mark.parametrize("items", [
    "<dt>Project</dt><dd>Cookbook</dd><dt>Phase</dt><dd>2</dd>",
    "<dt>Project<dd>Cookbook<dt>Phase<dd>2",
])
def test_definition_list_preserves_item_boundaries(web, items):
    base, routes, _ = web
    routes["/page"] = (f"<dl>{items}</dl>".encode(), {"Content-Type": "text/html"}, 200, 0)
    assert get_text(base + "/page") == "Project\nCookbook\nPhase\n2"


def test_truncation_handles_multibyte_boundaries_and_incomplete_tags(web):
    base, routes, _ = web
    routes["/text"] = ("a\u4f60\u597d".encode(), {"Content-Type": "text/plain"}, 200, 0)
    assert get_text(base + "/text", max_bytes=5) == "a\u4f60\n[truncated at 5 bytes]"
    routes["/page"] = (b'<p>Visible</p><div class="very-long-value">hidden</div>',
                       {"Content-Type": "text/html"}, 200, 0)
    assert get_text(base + "/page", max_bytes=20) == "Visible\n[truncated at 20 bytes]"
    assert get_text(base + "/page", max_bytes=20, raw_html=True).endswith("[truncated at 20 bytes]")


@pytest.mark.parametrize("encoding", ["gzip", "deflate"])
def test_compressed_wire_limit_returns_prefix_instead_of_invalid_stream(web, encoding):
    base, routes, _ = web
    text = "0123456789" * 10
    encoded = gzip.compress(text.encode()) if encoding == "gzip" else zlib.compress(text.encode())
    routes["/page"] = (encoded, {"Content-Encoding": encoding, "Content-Type": "text/plain"}, 200, 0)
    result = get_text(base + "/page", max_bytes=20)
    prefix, marker = result.split("\n")
    assert prefix and text.startswith(prefix) and len(prefix.encode()) <= 20
    assert marker == "[truncated at 20 bytes]"
    with pytest.raises(ExtractionError, match="exceeds"):
        get_json(base + "/page", max_bytes=20)


def test_gzip_members_and_corrupt_checksums(web):
    base, routes, _ = web
    body = gzip.compress(b"first ") + gzip.compress(b"second")
    routes["/page"] = (body, {"Content-Encoding": "gzip"}, 200, 0)
    assert get_text(base + "/page") == "first second"
    corrupt = bytearray(gzip.compress(b"body"))
    corrupt[-8] ^= 1
    routes["/bad"] = (bytes(corrupt), {"Content-Encoding": "gzip"}, 200, 0)
    with pytest.raises(ExtractionError, match="invalid gzip response"):
        get_text(base + "/bad")


def test_truncated_html_preserves_literal_less_than(web):
    base, routes, _ = web
    routes["/page"] = (b"<p>Use x < 10 and y</p>", {"Content-Type": "text/html"}, 200, 0)
    assert get_text(base + "/page", max_bytes=19) == "Use x < 10 and y\n[truncated at 19 bytes]"


def test_truncated_html_preserves_text_buffered_before_entity(web):
    base, routes, _ = web
    routes["/page"] = (b"<p>Important text &amp; more text</p>", {"Content-Type": "text/html"}, 200, 0)
    assert get_text(base + "/page", max_bytes=19) == "Important text &\n[truncated at 19 bytes]"
