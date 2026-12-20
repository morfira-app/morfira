"""First-party data source plugin: ingest web pages (intranet wiki, docs site).

Config:
  {
    "urls": ["https://intranet/a", "https://intranet/b"],  # explicit pages, OR / AND
    "sitemap": "https://intranet/sitemap.xml",              # expand a sitemap into pages
    "max_documents": 200,                                    # safety cap on discovered pages
    "timeout_s": 20,                                         # per-request timeout
    "max_bytes": 20971520,                                   # per-response cap (ADR-039)
    "user_agent": "Morfira-Core web_source/0.1.0"
  }

HTML responses are converted to plain text in-process (stdlib, dependency-free) and handed to
the plaintext parser; non-HTML responses (PDF, txt, md) pass through with the server-declared
mime so the matching parser ingests them.

Trust model: a data source is admin-configured and operator-trusted (like the filesystem scan).
Reaching private/intranet hosts is therefore intentional — that is the primary use case — so the
URLs the operator **configured** are fetched as given.

**What a third party determines is checked (Core ADR-039).** The entries of a sitemap and the
targets
of a redirect are not in the configuration but come from the server. Before, the
plugin followed both unchecked — a sitemap (or a redirect) with `http://169.254.169.254/…` or
`http://db:5432/` let Core read from the internal network and write the content into the knowledge
base.
Now the following applies per follow-up step: **the same host** as the configured starting point is
allowed (that is the intranet case), a **different** host only if it resolves exclusively to
public addresses. Redirects are followed individually and checked per hop, and every
response has a size limit (`max_bytes`, default 20 MB) that aborts while reading.
"""

import asyncio
import ipaddress
import logging
import re
from html import unescape
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urljoin, urlsplit

import httpx

from app.pluginkernel.contracts import DataSourcePlugin, RawDocument, SourceItem

logger = logging.getLogger(__name__)

DEFAULT_MAX_DOCUMENTS = 200
DEFAULT_TIMEOUT_S = 20
DEFAULT_USER_AGENT = "Morfira-Core web_source/0.1.0"
DEFAULT_MAX_BYTES = 20 * 1024 * 1024
MAX_REDIRECTS = 5


async def _resolve(host: str) -> list[str]:
    infos = await asyncio.get_running_loop().getaddrinfo(host, None)
    return [str(info[4][0]) for info in infos]


def _host(url: str) -> str:
    return (urlsplit(url).hostname or "").lower()


async def _read_capped(response: httpx.Response, max_bytes: int) -> bytes:
    """Read the body and abort when `max_bytes` is exceeded, rather than reading to the end."""
    declared = response.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > max_bytes:
        raise ValueError(f"Antwort zu groß ({declared} Byte, erlaubt {max_bytes})")
    buffer = bytearray()
    async for chunk in response.aiter_bytes():
        buffer.extend(chunk)
        if len(buffer) > max_bytes:
            raise ValueError(f"Antwort zu groß (mehr als {max_bytes} Byte)")
    return bytes(buffer)


# Sitemap <loc> entries — parsed via regex on purpose: it avoids any XML entity-expansion (XXE)
# surface that a full XML parser would open, while covering the only shape a sitemap uses.
_LOC_RE = re.compile(r"<loc>\s*(.*?)\s*</loc>", re.IGNORECASE | re.DOTALL)


class _HtmlToText:
    """Minimal, dependency-free HTML→text extraction.

    Drops <script>/<style> bodies, inserts line breaks at block-level boundaries and collapses
    runs of whitespace. Good enough to feed clean text into chunking/embeddings — not a renderer.
    """

    _DROP_TAGS = {"script", "style", "noscript", "template", "head"}
    _BLOCK_TAGS = {
        "p",
        "div",
        "section",
        "article",
        "header",
        "footer",
        "br",
        "li",
        "tr",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "ul",
        "ol",
        "table",
        "blockquote",
        "pre",
    }

    def convert(self, html: str) -> str:
        parts: list[str] = []
        drop_depth = 0

        class _Parser(HTMLParser):
            def handle_starttag(self, tag: str, attrs: Any) -> None:
                nonlocal drop_depth
                if tag in _HtmlToText._DROP_TAGS:
                    drop_depth += 1
                elif tag in _HtmlToText._BLOCK_TAGS:
                    parts.append("\n")

            def handle_endtag(self, tag: str) -> None:
                nonlocal drop_depth
                if tag in _HtmlToText._DROP_TAGS and drop_depth > 0:
                    drop_depth -= 1
                elif tag in _HtmlToText._BLOCK_TAGS:
                    parts.append("\n")

            def handle_data(self, data: str) -> None:
                if drop_depth == 0:
                    parts.append(data)

        parser = _Parser(convert_charrefs=True)
        parser.feed(html)
        parser.close()
        text = unescape("".join(parts))
        # Collapse intra-line whitespace, then trim blank-line runs to at most one.
        lines = [re.sub(r"[ \t\f\v]+", " ", line).strip() for line in text.splitlines()]
        out: list[str] = []
        for line in lines:
            if line or (out and out[-1]):
                out.append(line)
        return "\n".join(out).strip()


class WebSource(DataSourcePlugin):
    def __init__(self, transport: httpx.AsyncBaseTransport | None = None) -> None:
        super().__init__()
        # Tests inject an httpx.MockTransport; the registry instantiates no-arg (real network).
        self._transport = transport
        # Test hook like `transport`: name resolution for foreign hosts (sitemap/redirect).
        self.resolve = _resolve

    def _client(self, config: dict[str, Any]) -> httpx.AsyncClient:
        timeout = float(config.get("timeout_s", DEFAULT_TIMEOUT_S))
        user_agent = str(config.get("user_agent") or DEFAULT_USER_AGENT)
        return httpx.AsyncClient(
            transport=self._transport,
            # Redirects are followed by `_get` itself — checked per hop (ADR-039).
            follow_redirects=False,
            timeout=timeout,
            headers={"User-Agent": user_agent},
        )

    async def follow_blocked(self, origin_host: str, target: str) -> str | None:
        """May a target that a server named be followed? Reason or None.

        The same host as the configured starting point: yes (the operator chose it).
        A different host: only if **all** its addresses are public — a foreign server
        must not send Core into the internal network."""
        parts = urlsplit(target)
        if parts.scheme not in ("http", "https"):
            return f"Schema '{parts.scheme}' nicht erlaubt"
        host = (parts.hostname or "").lower()
        if not host:
            return "Ziel ohne Host"
        if host == origin_host:
            return None
        try:
            addresses = await self.resolve(host)
        except OSError:
            return f"Host '{host}' nicht auflösbar"
        if not addresses:
            return f"Host '{host}' nicht auflösbar"
        for address in addresses:
            if not ipaddress.ip_address(address.split("%", 1)[0]).is_global:
                return f"fremder Host '{host}' zeigt auf nicht-öffentliche Adresse {address}"
        return None

    async def _get(
        self, client: httpx.AsyncClient, url: str, config: dict[str, Any]
    ) -> tuple[httpx.Response, bytes]:
        """GET with checked redirects and size limit (ADR-039)."""
        origin_host = _host(url)
        max_bytes = int(config.get("max_bytes", DEFAULT_MAX_BYTES))
        current = url
        for _ in range(MAX_REDIRECTS + 1):
            async with client.stream("GET", current) as response:
                if response.is_redirect:
                    target = urljoin(str(response.url), response.headers.get("location", ""))
                    blocked = await self.follow_blocked(origin_host, target)
                    if blocked is not None:
                        raise ValueError(f"Weiterleitung von {current} abgelehnt: {blocked}")
                    current = target
                    continue
                response.raise_for_status()
                return response, await _read_capped(response, max_bytes)
        raise ValueError(f"Zu viele Weiterleitungen ab {url}")

    async def discover(self, config: dict[str, Any]) -> list[SourceItem]:
        max_documents = int(config.get("max_documents", DEFAULT_MAX_DOCUMENTS))
        ordered: list[tuple[str, str]] = []  # (uri, via)

        for url in config.get("urls", []) or []:
            if isinstance(url, str) and url.strip():
                ordered.append((url.strip(), "url"))

        sitemap = config.get("sitemap")
        if isinstance(sitemap, str) and sitemap.strip():
            sitemap_host = _host(sitemap.strip())
            async with self._client(config) as client:
                response, body = await self._get(client, sitemap.strip(), config)
                text = body.decode(response.encoding or "utf-8", errors="replace")
                for loc in _LOC_RE.findall(text):
                    loc = loc.strip()
                    if not loc:
                        continue
                    # A sitemap entry is a statement of the server, not of the operator.
                    blocked = await self.follow_blocked(sitemap_host, loc)
                    if blocked is not None:
                        logger.warning("web_source: sitemap entry %s skipped: %s", loc, blocked)
                        continue
                    ordered.append((loc, "sitemap"))

        seen: set[str] = set()
        items: list[SourceItem] = []
        for uri, via in ordered:
            if uri in seen:
                continue
            seen.add(uri)
            items.append(SourceItem(uri=uri, metadata={"via": via}))
            if len(items) >= max_documents:
                break
        return items

    async def fetch(self, item: SourceItem, config: dict[str, Any]) -> RawDocument:
        async with self._client(config) as client:
            response, body = await self._get(client, item.uri, config)

        content_type = (response.headers.get("content-type") or "").split(";", 1)[0].strip()
        mime_type = content_type or None
        looks_like_html = mime_type == "text/html" or (
            mime_type is None and b"<html" in body[:512].lower()
        )
        if looks_like_html:
            text = _HtmlToText().convert(
                body.decode(response.encoding or "utf-8", errors="replace")
            )
            return RawDocument(
                content=text.encode("utf-8"), filename=item.uri, mime_type="text/plain"
            )
        return RawDocument(content=body, filename=item.uri, mime_type=mime_type)
