"""Unit tests for the web_source data source plugin.

Runs fully offline via httpx.MockTransport — no network, no DB. Covers sitemap expansion,
url-list + sitemap dedup, the max_documents cap and HTML→text conversion."""

import asyncio

import httpx
from web_source import WebSource

from app.pluginkernel.contracts import SourceItem

SITEMAP = """<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://intranet.example/wiki/a</loc></url>
  <url><loc>https://intranet.example/wiki/b</loc></url>
</urlset>"""

PAGE_A = (
    "<html><head><title>A</title><style>.x{color:red}</style></head>"
    "<body><h1>Titel</h1><p>Hallo Welt</p><script>ignore()</script></body></html>"
)


def _handler(request: httpx.Request) -> httpx.Response:
    path = request.url.path
    if path.endswith("sitemap.xml"):
        return httpx.Response(200, text=SITEMAP, headers={"content-type": "application/xml"})
    if path.endswith("/wiki/a"):
        return httpx.Response(
            200, text=PAGE_A, headers={"content-type": "text/html; charset=utf-8"}
        )
    return httpx.Response(404)


def _plugin() -> WebSource:
    return WebSource(transport=httpx.MockTransport(_handler))


def test_discover_expands_sitemap_and_dedups_url_list():
    config = {
        "urls": ["https://intranet.example/wiki/a"],
        "sitemap": "https://intranet.example/sitemap.xml",
    }
    items = asyncio.run(_plugin().discover(config))
    # url-list first, sitemap appended; the duplicate /wiki/a is kept only once.
    assert [item.uri for item in items] == [
        "https://intranet.example/wiki/a",
        "https://intranet.example/wiki/b",
    ]
    assert items[0].metadata["via"] == "url"
    assert items[1].metadata["via"] == "sitemap"


def test_discover_respects_max_documents():
    config = {"sitemap": "https://intranet.example/sitemap.xml", "max_documents": 1}
    items = asyncio.run(_plugin().discover(config))
    assert len(items) == 1


def test_fetch_html_is_converted_to_plain_text():
    doc = asyncio.run(_plugin().fetch(SourceItem(uri="https://intranet.example/wiki/a"), {}))
    assert doc.mime_type == "text/plain"
    text = doc.content.decode("utf-8")
    assert "Titel" in text
    assert "Hallo Welt" in text
    assert "ignore()" not in text  # <script> body dropped
    assert "color:red" not in text  # <style> body dropped
