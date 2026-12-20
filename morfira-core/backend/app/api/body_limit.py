"""Upper limit for request bodies — in code, not only at the proxy (ADR-038).

So far only nginx limited (`client_max_body_size 50m`), and only on the path through the
interface. Morfira addresses Core in the bundle **directly** (`core-backend:8000`), the
MCP server is not behind nginx at all — there Core read in every body completely before
any check looked at it (`ingestion/upload` entirely, note attachments up to the 25 MB check
*after* reading in).

The limit therefore sits as ASGI middleware **before** reading in: an announced
`Content-Length` above the limit is rejected immediately, without reading a byte; a body without
announcement (chunked) is counted along and aborted when it exceeds the limit. That also applies to
multipart uploads, which Starlette would otherwise spool completely to disk before the handler.

The default (`request_body_max_mb`, 50) matches nginx: what passes through the interface passes
directly too. 0 switches the limit off.
"""

from __future__ import annotations

from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.errors import ApiError
from app.db.settings_service import get_settings_service

DEFAULT_MAX_MB = 50


def max_request_body_bytes() -> int:
    """The limit in bytes; 0 = off. Before startup (no SettingsService) the default applies."""
    try:
        mb = get_settings_service().get_int("request_body_max_mb", DEFAULT_MAX_MB)
    except RuntimeError:
        mb = DEFAULT_MAX_MB
    return max(mb, 0) * 1024 * 1024


def _declared_length(scope: Scope) -> int | None:
    for name, value in scope.get("headers", []):
        if name == b"content-length":
            try:
                return int(value)
            except ValueError:
                return None
    return None


class BodySizeLimitMiddleware:
    """Rejects bodies that are too large before they are read (pure ASGI, no buffering)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        limit = max_request_body_bytes()
        if limit <= 0:
            await self.app(scope, receive, send)
            return

        declared = _declared_length(scope)
        if declared is not None and declared > limit:
            response = JSONResponse(
                {"code": "PAYLOAD_TOO_LARGE", "message": _message(limit)}, status_code=413
            )
            await response(scope, receive, send)
            return

        received = 0

        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    # A Starlette HTTPException, because FastAPI would otherwise reinterpret errors
                    # while reading the body
                    # as a 400 "error parsing the body" — this one passes it through.
                    raise StarletteHTTPException(413, _message(limit))
            return message

        await self.app(scope, limited_receive, send)


def _message(limit: int) -> str:
    return f"Request body exceeds the limit ({limit // (1024 * 1024)} MB)"


async def read_body_limited(request: Request, limit: int, code: str, what: str) -> bytes:
    """Read the body, but **abort** when `limit` is exceeded instead of reading to the end.

    For routes with a narrower limit than the general one (note attachments: 25 MB). The
    announced length is checked first, then counting along — a body without
    `Content-Length` thus does not get past the limit."""
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > limit:
        raise ApiError(413, code, f"{what} exceeds the size limit")
    buffer = bytearray()
    async for chunk in request.stream():
        buffer.extend(chunk)
        if len(buffer) > limit:
            raise ApiError(413, code, f"{what} exceeds the size limit")
    return bytes(buffer)
