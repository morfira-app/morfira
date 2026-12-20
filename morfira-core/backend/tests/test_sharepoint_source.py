"""Unit tests for the sharepoint_source data source plugin (Microsoft Graph, app-only).

Runs fully offline via httpx.MockTransport — covers the token request, recursive drive walking and
download-URL fetching."""

import asyncio

import httpx
from sharepoint_source import SharepointSource

from app.pluginkernel.contracts import SourceItem

CONFIG = {"tenant_id": "t1", "client_id": "c1", "client_secret": "s1", "drive_id": "d1"}


def _handler(request: httpx.Request) -> httpx.Response:
    host = request.url.host
    path = request.url.path
    if host == "login.microsoftonline.com" and request.method == "POST":
        return httpx.Response(200, json={"access_token": "tok", "expires_in": 3600})
    if host == "graph.microsoft.com":
        if path.endswith("/drives/d1/root/children"):
            return httpx.Response(
                200,
                json={
                    "value": [
                        {
                            "id": "f1",
                            "name": "doc1.pdf",
                            "file": {"mimeType": "application/pdf"},
                            "@microsoft.graph.downloadUrl": "https://dl.example/f1",
                        },
                        {"id": "fold1", "name": "Unterordner", "folder": {"childCount": 1}},
                    ]
                },
            )
        if path.endswith("/items/fold1/children"):
            return httpx.Response(
                200,
                json={
                    "value": [
                        {
                            "id": "f2",
                            "name": "doc2.txt",
                            "file": {"mimeType": "text/plain"},
                            "@microsoft.graph.downloadUrl": "https://dl.example/f2",
                        }
                    ]
                },
            )
    if host == "dl.example":
        body = b"PDF-Bytes" if path.endswith("/f1") else b"Text zwei"
        return httpx.Response(200, content=body)
    return httpx.Response(404)


def _plugin() -> SharepointSource:
    return SharepointSource(transport=httpx.MockTransport(_handler))


def test_discover_walks_drive_recursively():
    items = asyncio.run(_plugin().discover(CONFIG))
    assert {item.uri for item in items} == {"sharepoint:d1/f1", "sharepoint:d1/f2"}
    by_uri = {item.uri: item for item in items}
    assert by_uri["sharepoint:d1/f1"].metadata["mime"] == "application/pdf"


def test_extension_filter():
    items = asyncio.run(_plugin().discover({**CONFIG, "extensions": [".txt"]}))
    assert [item.uri for item in items] == ["sharepoint:d1/f2"]


def test_discover_respects_max_documents():
    items = asyncio.run(_plugin().discover({**CONFIG, "max_documents": 1}))
    assert len(items) == 1
    assert items[0].uri == "sharepoint:d1/f1"


def test_fetch_downloads_via_preauthenticated_url():
    item = SourceItem(
        uri="sharepoint:d1/f1",
        metadata={
            "download_url": "https://dl.example/f1",
            "name": "doc1.pdf",
            "mime": "application/pdf",
        },
    )
    doc = asyncio.run(_plugin().fetch(item, CONFIG))
    assert doc.content == b"PDF-Bytes"
    assert doc.mime_type == "application/pdf"
    assert doc.filename == "doc1.pdf"
