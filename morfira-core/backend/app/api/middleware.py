"""Request middleware: correlation id, ACL scope (fail-closed), answer language and request logging
→ api_log."""

import logging
import re
import time

from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import Response

from app.autonomy.usage_context import (
    SOURCE_API,
    new_request_id,
    set_request_id,
    set_source,
)
from app.db import audit_service
from app.db.database import get_session_factory
from app.db.models import ApiLog
from app.db.settings_service import get_settings_service
from app.knowledge.acl import current_end_user, current_principal
from app.prompts.language import LANGUAGE_HEADER, current_language, language_from_headers
from app.tracing.tracer import set_inbound_request_id

logger = logging.getLogger(__name__)

# A caller-supplied id is only trusted as a log/trace key if it looks like one (no log forging) —
# the same shape Morfira mints (`resolveRequestId`).
_SAFE_REQUEST_ID = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


class RequestIdMiddleware(BaseHTTPMiddleware):
    """Take the caller's ``X-Request-Id`` and carry it through the request (Morfira ADR 0144).

    Core has had its own tracing since ADR-035, but it read **no** incoming id: a KI call coming
    from Morfira had a trace id here that Apps did not know, and a request id over there that
    Core did not know. The only link between the two halves was the wall clock.

    The id is not adopted as the trace id — a UUID from another system would collide with the
    span-id scheme. It rides as an attribute on the root span, and it is echoed in the response so
    the caller sees that it arrived.
    """

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        incoming = request.headers.get("x-request-id", "")
        request_id = incoming if _SAFE_REQUEST_ID.match(incoming) else None
        set_inbound_request_id(request_id)
        request.state.request_id = request_id
        # Every booking of this request carries the caller's identifier, otherwise a generated one,
        # and the
        # origin `api`, until authentication determines it more precisely (ADR-071).
        set_request_id(request_id or new_request_id())
        set_source(SOURCE_API)
        response = await call_next(request)
        if request_id:
            response.headers["X-Request-Id"] = request_id
        return response


class PrincipalMiddleware(BaseHTTPMiddleware):
    """Give **every** HTTP request a restrictive ACL scope up front (ADR-018).

    Retrieval enforcement used to be wired per route, so the routes that never set a principal
    (`dynamic`, `mcp_server`) silently returned every document regardless of its ACL — audit S-02.
    Doing it here means a route cannot forget: the request starts out seeing only public documents,
    and the auth layer widens the scope afterwards for callers that have earned it
    (`admin` scope → unrestricted; `act_as` scope → the end user's groups).

    Code outside an HTTP request (heartbeats, evaluation runs, scheduled agents) keeps the
    ``UNRESTRICTED`` default of the context variable — there is no external caller to restrict.
    """

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        # Empty token set = fail-closed: public documents only until auth says otherwise.
        scope_token = current_principal.set(frozenset())
        user_token = current_end_user.set(None)
        # The language the model answers in (AP9). Not a permission, so it is read for every
        # caller, before authentication — a wrong language costs readability, not access.
        language_token = current_language.set(
            language_from_headers(
                request.headers.get(LANGUAGE_HEADER), request.headers.get("accept-language")
            )
        )
        try:
            return await call_next(request)
        finally:
            current_principal.reset(scope_token)
            current_end_user.reset(user_token)
            current_language.reset(language_token)


#: Modifying methods — only they go into the trail. A GET changes nothing, and a log
#: in which every list view appears is not read.
_MUTATING = frozenset({"POST", "PUT", "PATCH", "DELETE"})

#: Only the administration area. End-user write access (notes) has its own history
#: (`config_versions`); this is about the **configuration** of the platform. In addition the
#: administration routes that for historical reasons do not hang under `/admin` but since
#: ADR-035/036 demand the admin key: approval decisions, messages and tasks to
#: agents, ingesting, deleting and synchronizing documents. An approval without a trace of who
#: granted it is not an approval in the sense of the approval workflow.
_AUDITED_PREFIXES = (
    "/api/v1/admin",
    "/api/v1/approvals",
    "/api/v1/messages",
    "/api/v1/tasks",
    "/api/v1/documents",
    "/api/v1/ingestion",
    "/api/v1/sync",
    # ADR-086: Morfira builds, starts, cancels and decides approvals over the agent bridge —
    # the same trace as in administration, with the person from `X-End-User`.
    "/v1/morfira/agent",
    "/v1/morfira/approvals",
    "/v1/morfira/approval-rules",
)


class AuditTrailMiddleware(BaseHTTPMiddleware):
    """Who changed what and when (audit S-14).

    Core logged requests and versioned entities — but nothing that answers the question after an
    incident: *Who* switched the model configuration, turned off the guardrail,
    created an API key? For a platform whose configuration decides which
    model sees which data, that is the first question — and Art. 5(2) GDPR demands it.

    It is decided **here** and not in the routes: that way no new route can forget the entry,
    and there is no second way around it. Before/after values are deliberately not
    included — the versioned entities have them in `config_versions`.

    It is written through `audit_service.record` — the same place that the MCP server uses too
    (it does not hang under `/api/v1/admin` and needs the JSON-RPC semantics that an HTTP filter
    does not see). Two callers, one writer; the fault tolerance lies there."""

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        response = await call_next(request)
        if (
            request.method in _MUTATING
            and request.url.path.startswith(_AUDITED_PREFIXES)
            and response.status_code < 400
        ):
            await audit_service.record(
                actor=getattr(request.state, "principal", None),
                # Who really (K5): the human from `X-End-User` and the key with which they
                # came. Without both, every change from the console showed "admin" here.
                end_user=getattr(request.state, "end_user", None),
                actor_key=getattr(request.state, "actor_key", None),
                method=request.method,
                route=request.url.path,
                status_code=response.status_code,
                # The query parameters often carry the actual statement (`?permanent=true`).
                detail={"query": str(request.url.query)} if request.url.query else None,
            )
        return response


class RequestLoggingMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        start = time.monotonic()
        response = await call_next(request)
        duration_ms = int((time.monotonic() - start) * 1000)
        try:
            await self._log(request, response.status_code, duration_ms)
        except Exception:
            # Logging must never break the request.
            logger.warning("failed to write api_log entry", exc_info=True)
        return response

    async def _log(self, request: Request, status_code: int, duration_ms: int) -> None:
        settings = get_settings_service()
        if not settings.get_bool("request_log_enabled", True):
            return
        excluded = settings.get_json("request_log_exclude_paths", ["/health"])
        if request.url.path in excluded:
            return
        async with get_session_factory()() as session:
            session.add(
                ApiLog(
                    route=request.url.path[:255],
                    method=request.method,
                    status_code=status_code,
                    duration_ms=duration_ms,
                    principal=getattr(request.state, "principal", None),
                    tokens_in=getattr(request.state, "tokens_in", None),
                    tokens_out=getattr(request.state, "tokens_out", None),
                )
            )
            await session.commit()
