"""First-party data source plugin: ingest Confluence pages (Cloud or Server/DC).

Config (the API token is merged in from the source's encrypted secret — see effective_config):
  {
    "base_url": "https://your-domain.atlassian.net/wiki",  # Confluence base (…/wiki on Cloud)
    "email": "user@example.com",   # Cloud: Basic auth email; omit on Server → Bearer (PAT)
    "api_token": "…",              # from the encrypted secret, never plaintext config
    "space": "ENG",                # optional space key filter
    "max_documents": 200,
    "timeout_s": 30
  }

Each page's storage (XHTML) body is converted to plain text in-process (stdlib, dependency-free)
and handed to the plaintext parser; stable page ids drive incremental sync. Per-page Confluence
restrictions are not mirrored here — set a source-level ACL (config.acl) to scope the source."""

import re
from html import unescape
from html.parser import HTMLParser
from typing import Any

import httpx

from app.pluginkernel.contracts import DataSourcePlugin, RawDocument, SourceItem

DEFAULT_MAX_DOCUMENTS = 200
DEFAULT_TIMEOUT_S = 30
_PAGE_SIZE = 50
_DROP_TAGS = {"script", "style"}
_BLOCK_TAGS = {"p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "table", "pre"}


class _HtmlToText(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._parts: list[str] = []
        self._drop = 0

    def handle_starttag(self, tag: str, attrs: Any) -> None:
        if tag in _DROP_TAGS:
            self._drop += 1
        elif tag in _BLOCK_TAGS:
            self._parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in _DROP_TAGS and self._drop > 0:
            self._drop -= 1
        elif tag in _BLOCK_TAGS:
            self._parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self._drop == 0:
            self._parts.append(data)

    def text(self) -> str:
        joined = unescape("".join(self._parts))
        lines = [re.sub(r"[ \t]+", " ", line).strip() for line in joined.splitlines()]
        out: list[str] = []
        for line in lines:
            if line or (out and out[-1]):
                out.append(line)
        return "\n".join(out).strip()


def _html_to_text(html: str) -> str:
    parser = _HtmlToText()
    parser.feed(html)
    parser.close()
    return parser.text()


class ConfluenceSource(DataSourcePlugin):
    def __init__(self, transport: httpx.BaseTransport | None = None) -> None:
        super().__init__()
        # Tests inject an httpx.MockTransport; the registry instantiates no-arg (real network).
        self._transport = transport

    def _client(self, config: dict[str, Any]) -> httpx.AsyncClient:
        timeout = float(config.get("timeout_s", DEFAULT_TIMEOUT_S))
        token = str(config.get("api_token") or config.get("token") or "")
        email = config.get("email")
        auth = httpx.BasicAuth(str(email), token) if email else None
        headers = {"Authorization": f"Bearer {token}"} if not email and token else {}
        return httpx.AsyncClient(
            transport=self._transport,
            timeout=timeout,
            follow_redirects=True,
            auth=auth,
            headers=headers,
        )

    async def discover(self, config: dict[str, Any]) -> list[SourceItem]:
        base = str(config.get("base_url", "")).rstrip("/")
        max_documents = int(config.get("max_documents", DEFAULT_MAX_DOCUMENTS))
        items: list[SourceItem] = []
        start = 0
        async with self._client(config) as client:
            while len(items) < max_documents:
                params: dict[str, Any] = {"type": "page", "start": start, "limit": _PAGE_SIZE}
                if config.get("space"):
                    params["spaceKey"] = config["space"]
                response = await client.get(f"{base}/rest/api/content", params=params)
                response.raise_for_status()
                results = response.json().get("results", [])
                for page in results:
                    page_id = str(page.get("id"))
                    items.append(
                        SourceItem(
                            uri=f"{base}/pages/{page_id}",
                            metadata={"id": page_id, "title": page.get("title", page_id)},
                        )
                    )
                    if len(items) >= max_documents:
                        break
                if len(results) < _PAGE_SIZE:
                    break
                start += _PAGE_SIZE
        return items

    async def fetch(self, item: SourceItem, config: dict[str, Any]) -> RawDocument:
        base = str(config.get("base_url", "")).rstrip("/")
        page_id = item.metadata.get("id") or item.uri.rsplit("/", 1)[-1]
        async with self._client(config) as client:
            response = await client.get(
                f"{base}/rest/api/content/{page_id}", params={"expand": "body.storage"}
            )
            response.raise_for_status()
            data = response.json()
        title = str(data.get("title") or "")
        html = (((data.get("body") or {}).get("storage") or {}).get("value")) or ""
        text = _html_to_text(html)
        body = f"{title}\n\n{text}" if title else text
        return RawDocument(content=body.encode("utf-8"), filename=item.uri, mime_type="text/plain")
