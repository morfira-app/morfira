"""Write access to the audit trail — the one place that fills `audit_log`.

Until here only the `AuditTrailMiddleware` wrote, and that was right: a trail is only
worth something if it is complete, so no single route may forget it. But the
middleware sees only HTTP — method, path, status. For the MCP server that is not enough: there
**all** calls arrive as `POST /mcp`, and a trail in which a hundred entries say “POST /mcp”
does not answer the question “who called which setup?”.

That is why two callers, but **one** writer: both paths go through `record()`, which is the only
place in the system that creates an `AuditLog`. Whoever needs a third path extends this file — and
thereby sees the rules that apply to all (fault tolerant, no payload data).
"""

import logging
from typing import Any

from app.db.database import get_session_factory
from app.db.models import AuditLog

logger = logging.getLogger(__name__)

#: From here a field is truncated instead of losing the row — `audit_log.route` is
#: `String(255)`, and a value that is too long would otherwise topple the whole entry.
_MAX_ROUTE = 255


def urheber(actor: str | None, end_user: str | None) -> str | None:
    """The entry in the `actor` field — who it was (K5).

    Prefix convention as on the MCP path (`mcp:<name>`): `<role>:<human>`. “admin” becomes
    “admin:alice” as soon as the caller says on whose behalf they speak.

    **No new column**, although that would be the obvious way: `actor` is `String(100)`, the
    convention already exists, and every evaluation that filters for “admin” today keeps finding
    everything with a prefix comparison. A second column would have meant that every existing
    query has to read two fields to answer the same question.
    """
    if not end_user:
        return actor
    if not actor:
        return end_user[:100]
    return f"{actor}:{end_user}"[:100]


async def record(
    *,
    actor: str | None,
    method: str,
    route: str,
    status_code: int,
    detail: dict[str, Any] | None = None,
    end_user: str | None = None,
    actor_key: str | None = None,
) -> None:
    """Creates an entry in the audit trail.

    Fault tolerant like every log: a write error must not topple the operation that it
    logs. But it is logged **loudly**, not swallowed — a trail that has recorded
    nothing for weeks otherwise looks like a quiet system.

    `end_user` is the human behind the call (K5), `actor_key` the key with which they came.
    The key name goes into `detail` instead of a column of its own: it answers a
    side question (“which access?”), and `detail` is the place for side questions.
    """
    try:
        if actor_key and actor_key != actor:
            detail = {**(detail or {}), "key": actor_key}
        async with get_session_factory()() as session:
            session.add(
                AuditLog(
                    actor=urheber(actor, end_user),
                    method=method,
                    route=route[:_MAX_ROUTE],
                    status_code=status_code,
                    detail=detail,
                )
            )
            await session.commit()
    except Exception:
        logger.error("AUDIT-TRAIL: entry could not be written", exc_info=True)


async def log_mcp_call(
    *,
    principal: str | None,
    jsonrpc_method: str,
    tool: str | None,
    status_code: int,
    detail: dict[str, Any] | None = None,
    end_user: str | None = None,
    actor_key: str | None = None,
) -> None:
    """Logs a call at the MCP server — **every** one, including a rejected one.

    The MCP path was the only way out of the platform that left no trace: the
    `AuditTrailMiddleware` filters on `/api/v1/admin`, `/mcp` lay outside. For data that
    the house releases through a foreign access, that is the first question in an emergency — and
    the
    GDPR commitment (Art. 5 para. 2) depends on it.

    **What does not go in: the data itself.** Neither the caller's question nor the setup's
    answer. A log that records both is a second copy of the stock with
    weaker protection — and it migrates into every backup. Metrics are recorded: how
    long the answer was, how many tokens it cost, how long it took.

    Unlike the middleware, this function also logs **rejected** calls (unknown
    setup, exhausted budget, failed execution). With a modifying administration request
    a 4xx changed nothing and therefore does not belong in the trail; with a foreign access
    the rejected attempt is precisely the interesting row.

    The caller appears as ``mcp:<name>`` — the same convention as in the Apps counterpart
    (`auditMcpCall`), so that both trails can be searched with the same pattern.

    **Who is behind it** (Apps ADR 0420): an admin key is in the
    name condensed to `admin` — before, every admin call over MCP was just ``mcp:admin``,
    without key and without person. Now as in administration: the human behind ``X-End-User``
    (only from `admin`/`act_as`, set in `_apply_identity`) as ``mcp:admin:alice``, the key
    under ``detail.key``. An MCP access with its own name does not need the key again.
    """
    await record(
        actor=f"mcp:{principal}" if principal else "mcp:anonymous",
        end_user=end_user,
        actor_key=actor_key if actor_key and actor_key != principal else None,
        method="POST",
        # Not a real endpoint — the server listens only on `/mcp`. But the tool name is the
        # address that matters in substance; without it every row in the trail would be
        # identical.
        route=f"/mcp/{tool}" if tool else "/mcp",
        status_code=status_code,
        detail={"method": jsonrpc_method, **(detail or {})},
    )
