"""First-party tool plugin: HTTP requests with SSRF protection.

Read-only by design (GET/HEAD). State-changing methods are rejected:
this tool deliberately offers no writes; an `external_write` variant
running through the approval workflow is a documented open item
(see IMPLEMENTIERUNGSPLAN, Ausbaustufen).

SSRF protection: http(s) only, URL allowlist from settings (same origin + path prefix)
(empty = deny all), DNS resolution check, non-public IPs blocked,
redirects not followed.
"""

import asyncio
import ipaddress
from typing import Any
from urllib.parse import urlparse

import httpx

from app.pluginkernel.contracts import (
    ToolCategory,
    ToolContext,
    ToolPlugin,
    ToolResult,
    ToolSpec,
)

ALLOWED_METHODS = ("GET", "HEAD")


_DEFAULT_PORTS = {"http": 80, "https": 443}


def _origin(parsed: Any) -> tuple[str, str, int | None]:
    port = parsed.port if parsed.port is not None else _DEFAULT_PORTS.get(parsed.scheme)
    return parsed.scheme, (parsed.hostname or "").lower(), port


def _covered(url: str, entry: str) -> bool:
    """Does the allowlist entry cover the URL? **Same origin, path below** (Core ADR-039).

    Before it was `url.startswith(prefix)`: the entry `https://firma.de` thereby also covered
    `https://firma.de.evil.net` and `https://firma.de@evil.net` — the prefix ends in the middle of
    the
    hostname or before the user info. Now scheme, host and port are compared, and
    the path must begin at a segment boundary (`/api` covers `/api/x`, not `/apix`)."""
    ziel, eintrag = urlparse(url), urlparse(entry)
    try:
        if _origin(ziel) != _origin(eintrag) or not eintrag.hostname:
            return False
    except ValueError:  # kaputter Port
        return False
    if ziel.username is not None or ziel.password is not None:
        return False  # user info in the URL is never meant here
    basis = eintrag.path.rstrip("/")
    return not basis or ziel.path == basis or ziel.path.startswith(basis + "/")


def check_url_allowed(url: str, allowlist: list[str]) -> str | None:
    """Pure allowlist/scheme validation. Returns an error message or None."""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        return f"Blocked URL scheme '{parsed.scheme}' (only http/https)"
    if not parsed.hostname:
        return "URL has no hostname"
    if not allowlist:
        return (
            "URL allowlist is empty — configure 'http_request_url_allowlist' before using this tool"
        )
    if not any(_covered(url, str(entry)) for entry in allowlist):
        return f"URL is not covered by the allowlist: {url}"
    return None


async def ensure_public_host(hostname: str) -> str | None:
    """Resolve the host and block non-public addresses. Returns error or None."""
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(hostname, None)
    except OSError:
        return f"DNS resolution failed for '{hostname}'"
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            return f"Blocked non-public address {ip} for host '{hostname}'"
    return None


class HttpRequestTool(ToolPlugin):
    # Test hook: inject an httpx transport (e.g. MockTransport).
    transport: httpx.AsyncBaseTransport | None = None

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="http_request",
            description=(
                "Perform a read-only HTTP request (GET/HEAD) against an "
                "allow-listed URL and return status and body."
            ),
            parameters_schema={
                "type": "object",
                "properties": {
                    "url": {
                        "type": "string",
                        "description": "Target URL (must match the configured allowlist)",
                    },
                    "method": {
                        "type": "string",
                        "enum": list(ALLOWED_METHODS),
                        "default": "GET",
                    },
                },
                "required": ["url"],
            },
            category=ToolCategory.READ,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        url = str(args.get("url") or "")
        method = str(args.get("method") or "GET").upper()
        if method not in ALLOWED_METHODS:
            return ToolResult(
                error=True,
                content=(
                    f"Method '{method}' is not allowed: this tool is read-only (GET/HEAD). "
                    "State-changing requests would be external writes requiring the "
                    "approval workflow — use a dedicated external_write tool for that."
                ),
            )

        allowlist = ctx.settings.get_json("http_request_url_allowlist", [])
        error = check_url_allowed(url, allowlist)
        if error is None:
            hostname = urlparse(url).hostname or ""
            error = await ensure_public_host(hostname)
        if error is not None:
            return ToolResult(error=True, content=error)

        timeout = ctx.settings.get_int("http_request_timeout_s", 20)
        max_chars = ctx.settings.get_int("http_request_max_response_chars", 10000)
        try:
            async with httpx.AsyncClient(
                transport=self.transport, follow_redirects=False, timeout=timeout
            ) as client:
                response = await client.request(method, url)
        except httpx.HTTPError as exc:
            return ToolResult(error=True, content=f"HTTP request failed: {exc}")

        body = response.text[:max_chars]
        return ToolResult(
            content=f"HTTP {response.status_code}\n{body}",
            data={"status_code": response.status_code, "truncated": len(response.text) > max_chars},
        )
