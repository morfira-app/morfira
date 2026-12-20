"""Unit tests for the confluence_source data source plugin.

Runs fully offline via httpx.MockTransport — no network, no DB. Covers page discovery (with the
max_documents cap) and storage-XHTML→text extraction."""

import asyncio

import httpx
from confluence_source import ConfluenceSource

from app.pluginkernel.contracts import SourceItem

CONFIG = {"base_url": "https://wiki.example/wiki", "api_token": "secret-token"}

_PAGES = {
    "1": {"title": "Seite Eins", "value": "<p>Hallo <b>Welt</b></p><script>track()</script>"},
    "2": {"title": "Seite Zwei", "value": "<p>Inhalt zwei</p>"},
}


def _handler(request: httpx.Request) -> httpx.Response:
    path = request.url.path
    if path.endswith("/rest/api/content"):
        start = int(request.url.params.get("start", "0"))
        if start == 0:
            results = [{"id": pid, "title": page["title"]} for pid, page in _PAGES.items()]
        else:
            results = []
        return httpx.Response(200, json={"results": results, "start": start, "limit": 50})
    for pid, page in _PAGES.items():
        if path.endswith(f"/rest/api/content/{pid}"):
            return httpx.Response(
                200, json={"title": page["title"], "body": {"storage": {"value": page["value"]}}}
            )
    return httpx.Response(404)


def _plugin() -> ConfluenceSource:
    return ConfluenceSource(transport=httpx.MockTransport(_handler))


def test_discover_lists_pages():
    items = asyncio.run(_plugin().discover(CONFIG))
    assert [i.uri for i in items] == [
        "https://wiki.example/wiki/pages/1",
        "https://wiki.example/wiki/pages/2",
    ]
    assert items[0].metadata == {"id": "1", "title": "Seite Eins"}


def test_discover_respects_max_documents():
    items = asyncio.run(_plugin().discover({**CONFIG, "max_documents": 1}))
    assert len(items) == 1


def test_fetch_converts_storage_xhtml_to_text():
    item = SourceItem(uri="https://wiki.example/wiki/pages/1", metadata={"id": "1"})
    doc = asyncio.run(_plugin().fetch(item, CONFIG))
    assert doc.mime_type == "text/plain"
    text = doc.content.decode("utf-8")
    assert "Seite Eins" in text  # title prepended
    assert "Hallo Welt" in text
    assert "track()" not in text  # <script> body dropped
