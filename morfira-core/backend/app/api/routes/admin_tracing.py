"""Admin API: in-house span traces — drill into a request's span tree (sovereign tracing)."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy import func, select

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.db.database import get_session_factory
from app.db.models import Span

router = APIRouter(
    prefix="/traces",
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)


def _span_out(row: Span) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "trace_id": str(row.trace_id),
        "parent_id": str(row.parent_id) if row.parent_id else None,
        "name": row.name,
        "kind": row.kind,
        "status": row.status,
        "attributes": row.attributes or {},
        "duration_ms": row.duration_ms,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


def _caller_id(attributes: Any) -> str | None:
    """The caller's id on a root span (ADR-021) — only a string, else nothing."""
    value = attributes.get("request_id") if isinstance(attributes, dict) else None
    return value if isinstance(value, str) and value else None


@router.get("")
async def list_traces(limit: int = 50, request_id: str | None = None) -> list[dict[str, Any]]:
    """Recent traces (newest first): root name, span count, total span time.

    ``request_id`` narrows the list to the traces a **caller** started — the thread across the
    seam (Morfira ADR 0144): Apps mints the id, the root span carries it, and this is where
    the question "what did Core do with my request?" gets an answer that is not the wall clock.
    """
    limit = max(1, min(limit, 500))
    async with get_session_factory()() as session:
        base = select(
            Span.trace_id,
            func.count(Span.id).label("spans"),
            func.sum(Span.duration_ms).label("total_ms"),
            func.max(Span.created_at).label("ended_at"),
        )
        if request_id:
            # `as_string()` instead of `astext`: the column is JSON with a JSONB variant — the
            # dialect-neutral access keeps the test runnable against SQLite.
            passende = select(Span.trace_id).where(
                Span.attributes["request_id"].as_string() == request_id
            )
            base = base.where(Span.trace_id.in_(passende))
        grouped = (
            await session.execute(
                base.group_by(Span.trace_id).order_by(func.max(Span.created_at).desc()).limit(limit)
            )
        ).all()
        # Only the roots of the traces shown (before: all roots of the table) — together with their
        # attributes, because that is where the caller's identifier lives (ADR-021).
        shown = [row[0] for row in grouped]
        roots = (
            (
                await session.execute(
                    select(Span.trace_id, Span.name, Span.attributes).where(
                        Span.parent_id.is_(None), Span.trace_id.in_(shown)
                    )
                )
            ).all()
            if shown
            else []
        )
    root_name = {trace_id: name for trace_id, name, _ in roots}
    root_rid = {trace_id: _caller_id(attributes) for trace_id, _, attributes in roots}
    return [
        {
            "trace_id": str(trace_id),
            "name": root_name.get(trace_id),
            # The caller's identifier — jump to the run in Morfira (ADR-074).
            "request_id": root_rid.get(trace_id),
            "spans": spans,
            "total_ms": int(total_ms or 0),
            "ended_at": ended_at.isoformat() if ended_at else None,
        }
        for trace_id, spans, total_ms, ended_at in grouped
    ]


@router.get("/{trace_id}")
async def get_trace(trace_id: uuid.UUID) -> list[dict[str, Any]]:
    """All spans of a trace, oldest first (the span tree, linked via parent_id)."""
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Span).where(Span.trace_id == trace_id).order_by(Span.created_at)
                )
            )
            .scalars()
            .all()
        )
    return [_span_out(row) for row in rows]
