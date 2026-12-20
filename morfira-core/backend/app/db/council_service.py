"""Read access to the council run transcripts (ADR-020).

The router holds no queries (convention “Keine Geschäftslogik in Routern”, no business logic in
routers); here lies what administration wants to know about past deliberations.
"""

import uuid
from typing import Any

from sqlalchemy import select

from app.db.database import get_session_factory
from app.db.models import CouncilRun


def _summary(row: CouncilRun) -> dict[str, Any]:
    """Metrics of a run — without the transcript.

    The separation is not stinginess: a transcript carries every voice of every round in full text,
    and a
    list of twenty runs would thereby hand out twenty complete deliberations.
    """
    return {
        "id": str(row.id),
        "setup_slug": row.setup_slug,
        "question": row.question,
        "process_type": row.process_type,
        "rounds_run": row.rounds_run,
        "member_count": row.member_count,
        "failed_count": row.failed_count,
        "consensus": row.consensus,
        "tokens_in": row.tokens_in,
        "tokens_out": row.tokens_out,
        "cost": round(row.cost, 6),
        "duration_ms": row.duration_ms,
        "status": row.status,
        "error": row.error,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


async def list_runs(setup: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
    """Most recent runs (newest first), optionally narrowed to one setup."""
    limit = max(1, min(limit, 500))
    async with get_session_factory()() as session:
        query = select(CouncilRun).order_by(CouncilRun.created_at.desc()).limit(limit)
        if setup:
            query = query.where(CouncilRun.setup_slug == setup)
        rows = (await session.execute(query)).scalars().all()
    return [_summary(row) for row in rows]


async def get_run(run_id: uuid.UUID) -> dict[str, Any] | None:
    """A run with its full transcript; ``None`` if it does not exist."""
    async with get_session_factory()() as session:
        row = (
            await session.execute(select(CouncilRun).where(CouncilRun.id == run_id))
        ).scalar_one_or_none()
    if row is None:
        return None
    return {**_summary(row), "answer": row.answer, "protocol": row.protocol or {}}
