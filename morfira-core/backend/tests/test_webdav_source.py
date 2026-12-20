"""Unit tests for the webdav_source data source plugin.

Runs fully offline via httpx.MockTransport — no network, no DB. Covers recursive PROPFIND walking,
the extension filter, the max_documents cap and GET file fetching."""

import asyncio

import httpx
from webdav_source import WebdavSource

from app.pluginkernel.contracts import SourceItem

BASE = "https://cloud.example/remote.php/dav/files/alice"
CONFIG = {"base_url": BASE, "username": "alice", "password": "app-pw"}

_ROOT_XML = """<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:">
  <d:response><d:href>/remote.php/dav/files/alice/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>
  <d:response><d:href>/remote.php/dav/files/alice/doc1.txt</d:href>
    <d:propstat><d:prop><d:resourcetype/><d:getcontenttype>text/plain</d:getcontenttype></d:prop></d:propstat></d:response>
  <d:response><d:href>/remote.php/dav/files/alice/sub/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>
</d:multistatus>"""

_SUB_XML = """<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:">
  <d:response><d:href>/remote.php/dav/files/alice/sub/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>
  <d:response><d:href>/remote.php/dav/files/alice/sub/doc2.md</d:href>
    <d:propstat><d:prop><d:resourcetype/><d:getcontenttype>text/markdown</d:getcontenttype></d:prop></d:propstat></d:response>
</d:multistatus>"""


def _handler(request: httpx.Request) -> httpx.Response:
    path = request.url.path.rstrip("/")
    if request.method == "PROPFIND":
        if path.endswith("/alice"):
            return httpx.Response(207, text=_ROOT_XML)
        if path.endswith("/alice/sub"):
            return httpx.Response(207, text=_SUB_XML)
        return httpx.Response(404)
    if request.method == "GET":
        if path.endswith("/doc1.txt"):
            return httpx.Response(200, text="Inhalt eins", headers={"content-type": "text/plain"})
        if path.endswith("/doc2.md"):
            return httpx.Response(200, text="# Zwei", headers={"content-type": "text/markdown"})
        return httpx.Response(404)
    return httpx.Response(405)


def _plugin() -> WebdavSource:
    return WebdavSource(transport=httpx.MockTransport(_handler))


def test_discover_walks_share_recursively():
    items = asyncio.run(_plugin().discover(CONFIG))
    assert {item.uri for item in items} == {
        f"{BASE}/doc1.txt",
        f"{BASE}/sub/doc2.md",
    }


def test_extension_filter():
    items = asyncio.run(_plugin().discover({**CONFIG, "extensions": [".md"]}))
    assert [item.uri for item in items] == [f"{BASE}/sub/doc2.md"]


def test_discover_respects_max_documents():
    items = asyncio.run(_plugin().discover({**CONFIG, "max_documents": 1}))
    assert len(items) == 1


def test_fetch_returns_file_bytes_with_mime():
    item = SourceItem(uri=f"{BASE}/doc1.txt", metadata={})
    doc = asyncio.run(_plugin().fetch(item, CONFIG))
    assert doc.content == b"Inhalt eins"
    assert doc.mime_type == "text/plain"
    assert doc.filename == "doc1.txt"
