"""First-party data source plugin: ingest files from a WebDAV share (Nextcloud / ownCloud / …).

Config (the password is merged in from the source's encrypted secret — see effective_config):
  {
    "base_url": "https://cloud.example/remote.php/dav/files/alice",  # WebDAV root
    "username": "alice",
    "password": "app-password",   # from the encrypted secret, never plaintext config
    "path": "/Wissen",            # optional sub-path to scan (default the root)
    "extensions": [".pdf", ".md", ".txt"],  # optional file-extension filter
    "max_documents": 500,
    "timeout_s": 30
  }

Walks the share recursively (PROPFIND Depth:1 per collection) and fetches each file with GET; the
bytes pass through with the server's MIME so the matching parser ingests them (PDF/Markdown/text).
Incremental sync keys on the file URL. The WebDAV server is operator-trusted config (Basic auth)."""

from typing import Any
from urllib.parse import unquote, urlsplit, urlunsplit
from xml.etree import ElementTree as ET

import httpx

from app.pluginkernel.contracts import DataSourcePlugin, RawDocument, SourceItem

DEFAULT_MAX_DOCUMENTS = 500
DEFAULT_TIMEOUT_S = 30


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _parse_propfind(xml_text: str) -> list[tuple[str, bool, str | None]]:
    """Return (href, is_collection, content_type) per <response> in a WebDAV multistatus."""
    entries: list[tuple[str, bool, str | None]] = []
    root = ET.fromstring(xml_text)  # noqa: S314 — operator-trusted WebDAV server
    for response in root:
        if _local(response.tag) != "response":
            continue
        href: str | None = None
        is_collection = False
        content_type: str | None = None
        for element in response.iter():
            name = _local(element.tag)
            if name == "href" and href is None:
                href = (element.text or "").strip()
            elif name == "collection":
                is_collection = True
            elif name == "getcontenttype":
                content_type = (element.text or "").strip() or None
        if href:
            entries.append((href, is_collection, content_type))
    return entries


class WebdavSource(DataSourcePlugin):
    def __init__(self, transport: httpx.BaseTransport | None = None) -> None:
        super().__init__()
        # Tests inject an httpx.MockTransport; the registry instantiates no-arg (real network).
        self._transport = transport

    def _client(self, config: dict[str, Any]) -> httpx.AsyncClient:
        timeout = float(config.get("timeout_s", DEFAULT_TIMEOUT_S))
        username = config.get("username")
        password = config.get("password")
        auth = httpx.BasicAuth(str(username), str(password)) if username else None
        return httpx.AsyncClient(
            transport=self._transport, timeout=timeout, follow_redirects=True, auth=auth
        )

    def _absolute(self, base: str, href: str) -> str | None:
        """A `href` from PROPFIND as a URL **at the configured origin** — otherwise None.

        The basic auth hangs on the client, i.e. on every request it makes. An absolute
        `href` used to be taken over unchanged: a server (or whoever determines its
        response) could, with `<d:href>https://fremd.example/x</d:href>`, get Core to send the
        credentials there (Core ADR-039). Absolute entries now only count if
        scheme and host:port match `base_url`; everything else is skipped.
        """
        split = urlsplit(href)
        base_split = urlsplit(base)
        if split.scheme or split.netloc:
            same_origin = (
                split.scheme.lower() == base_split.scheme.lower()
                and split.netloc.lower() == base_split.netloc.lower()
            )
            return href if same_origin else None
        return urlunsplit((base_split.scheme, base_split.netloc, split.path, "", ""))

    async def discover(self, config: dict[str, Any]) -> list[SourceItem]:
        base = str(config.get("base_url", "")).rstrip("/")
        sub_path = str(config.get("path") or "/")
        if not sub_path.startswith("/"):
            sub_path = "/" + sub_path
        max_documents = int(config.get("max_documents", DEFAULT_MAX_DOCUMENTS))
        extensions = config.get("extensions")
        allowed = {str(ext).lower() for ext in extensions} if extensions else None

        items: list[SourceItem] = []
        async with self._client(config) as client:
            queue = [base + sub_path.rstrip("/") + "/"]
            visited: set[str] = set()
            while queue and len(items) < max_documents:
                url = queue.pop(0)
                key = _path_key(url)
                if key in visited:
                    continue
                visited.add(key)
                response = await client.request("PROPFIND", url, headers={"Depth": "1"})
                response.raise_for_status()
                for href, is_collection, content_type in _parse_propfind(response.text):
                    full = self._absolute(base, href)
                    if full is None:
                        continue  # foreign origin — no credentials go there

                    if _path_key(full) == key:
                        continue  # the collection itself
                    if is_collection:
                        queue.append(full.rstrip("/") + "/")
                    elif allowed is None or _extension(full) in allowed:
                        items.append(SourceItem(uri=full, metadata={"content_type": content_type}))
                        if len(items) >= max_documents:
                            break
        return items

    async def fetch(self, item: SourceItem, config: dict[str, Any]) -> RawDocument:
        async with self._client(config) as client:
            response = await client.get(item.uri)
            response.raise_for_status()
        mime = (response.headers.get("content-type") or "").split(";", 1)[0].strip() or (
            item.metadata.get("content_type")
        )
        filename = unquote(urlsplit(item.uri).path).rstrip("/").rsplit("/", 1)[-1]
        return RawDocument(content=response.content, filename=filename or item.uri, mime_type=mime)


def _path_key(url: str) -> str:
    return unquote(urlsplit(url).path).rstrip("/")


def _extension(url: str) -> str:
    name = unquote(urlsplit(url).path).rsplit("/", 1)[-1]
    return name[name.rfind(".") :].lower() if "." in name else ""
