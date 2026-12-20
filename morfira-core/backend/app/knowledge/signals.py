"""Signals from usage (knowledge expansion M3, Core ADR-059).

Which note needs maintenance the most? Three answers that only usage knows: one that often
serves as evidence and was never confirmed; one that was reported as wrong (`feedback`,
ADR-058); and one that is searched for and missing. This module counts the first and the last —
the middle one is already in `feedback`.

Three decisions carry it:

1. **Counting happens in `retrieve()`** (spike V4) — every answer path passes through there:
   gateway, council, MCP, agent tool and context. A counter at only one entrance would say the
   wrong thing (pattern "protection armed at only one entrance"). Whoever does *not* back an
   answer (reference suggestions, the administration's retrieval test) says so explicitly with
   `record_usage=False`.
2. **Without personal reference** (decision E3-A). The evidence counter knows neither question
   nor person, the gap list only the normalized question text, cleaned of detected personal
   values — with a counter, without a session. **Honest limit:** the detector does not recognize
   names; therefore a gap only appears in the report from `knowledge_gap_min_count` identical
   questions.
3. **A signal must not cost an answer.** If writing fails, it is logged, not raised — the same
   rule as for the mirror.
"""

import logging
import re
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import KnowledgeGap, NoteCitation, PassageCitation
from app.db.settings_service import get_settings_service
from app.gateway.pii import PII_TYPES, redact

logger = logging.getLogger(__name__)

#: Length to which a question is shortened for the gap list.
MAX_QUESTION_CHARS = 300

#: A search of fewer than one word with three characters is not a wish for knowledge, but
#: a typo or an attempt at an abbreviation.
_MEANINGFUL = re.compile(r"\w{3,}", re.UNICODE)


def normalize_question(text: str) -> str:
    """The form in which a question is counted (pure): without personal values, whitespace
    collapsed, without punctuation at the end, lower case (otherwise "Wie melde ich
    mich krank?" and "wie melde ich mich krank" would count as two gaps), shortened."""
    redacted, _ = redact(text or "", PII_TYPES, placeholder="⟨{type}⟩")
    collapsed = " ".join(redacted.split()).strip(" ?!.,;:").casefold()
    return collapsed[:MAX_QUESTION_CHARS]


def display_question(question: str) -> str:
    """For humans: the first letter capitalized, a question mark after it."""
    text = question[:1].upper() + question[1:]
    return text if text.endswith("?") else f"{text}?"


def _insert(session: AsyncSession, table: Any) -> Any:
    """`INSERT … ON CONFLICT` in the dialect of the connection — PostgreSQL in operation, SQLite in
    test."""
    dialect = session.get_bind().dialect.name
    return (postgresql.insert if dialect == "postgresql" else sqlite.insert)(table)


async def record_retrieval(
    collection_id: uuid.UUID,
    query: str,
    scored: list[tuple[str | None, str, float]],
) -> None:
    """Count evidence and keep the gap list — after every answer from the knowledge.

    `scored` are the delivered sections with their match score. **Evidence is only what fits:** a
    section under the threshold was in the context, but proves nothing — otherwise every question
    about the radiator would have counted the vacation note too (seen like this in the walkthrough,
    when the existing data is small and every section lands among the first five). The same
    threshold decides about the gap: "usable" has one meaning, not two."""
    try:
        threshold = get_settings_service().get_float("knowledge_gap_score", 0.75)
        today = datetime.now(UTC).date()
        best = max((score for _, _, score in scored), default=None)
        cited = {
            (str(document_id), heading[:500])
            for document_id, heading, score in scored
            if document_id and (threshold <= 0 or score >= threshold)
        }
        async with get_session_factory()() as session:
            for document_id, heading in sorted(cited):
                passage = _insert(session, PassageCitation).values(
                    document_id=uuid.UUID(document_id), heading=heading, day=today, count=1
                )
                await session.execute(
                    passage.on_conflict_do_update(
                        index_elements=["document_id", "heading", "day"],
                        set_={"count": PassageCitation.count + 1},
                    )
                )
            # Once per note per answer, no matter how many of its sections are in it.
            for document_id in sorted({document_id for document_id, _ in cited}):
                note = _insert(session, NoteCitation).values(
                    document_id=uuid.UUID(document_id), day=today, count=1
                )
                await session.execute(
                    note.on_conflict_do_update(
                        index_elements=["document_id", "day"],
                        set_={"count": NoteCitation.count + 1},
                    )
                )
            if threshold > 0:
                if best is None or best < threshold:
                    await _count_gap(session, collection_id, "question", query, best)
                else:
                    # The same question now finds something — the gap is closed.
                    await session.execute(
                        delete(KnowledgeGap).where(
                            KnowledgeGap.collection_id == collection_id,
                            KnowledgeGap.kind == "question",
                            KnowledgeGap.question == normalize_question(query),
                        )
                    )
            await session.commit()
    except Exception as exc:  # noqa: BLE001 — a signal must not cost an answer
        logger.warning("usage signal not saved: %s", exc)


async def record_empty_search(collection_id: uuid.UUID, query: str) -> None:
    """A search without a single hit onto the gap list (kind `search`)."""
    if not _MEANINGFUL.search(query or ""):
        return
    try:
        async with get_session_factory()() as session:
            await _count_gap(session, collection_id, "search", query, None)
            await session.commit()
    except Exception as exc:  # noqa: BLE001
        logger.warning("search signal not saved: %s", exc)


async def _count_gap(
    session: AsyncSession,
    collection_id: uuid.UUID,
    kind: str,
    query: str,
    best_score: float | None,
) -> None:
    question = normalize_question(query)
    if not question:
        return
    now = datetime.now(UTC)
    stmt = _insert(session, KnowledgeGap).values(
        id=uuid.uuid4(),
        collection_id=collection_id,
        kind=kind,
        question=question,
        count=1,
        best_score=best_score,
        first_seen=now,
        last_seen=now,
    )
    await session.execute(
        stmt.on_conflict_do_update(
            index_elements=["collection_id", "kind", "question"],
            set_={
                "count": KnowledgeGap.count + 1,
                "best_score": stmt.excluded.best_score,
                "last_seen": now,
            },
        )
    )


def _since(days: int | None = None) -> date:
    span = days if days is not None else get_settings_service().get_int("knowledge_signal_days", 90)
    return datetime.now(UTC).date() - timedelta(days=max(1, span))


async def citation_counts(document_ids: list[uuid.UUID]) -> dict[str, int]:
    """Evidence per note in the period (`knowledge_signal_days`)."""
    if not document_ids:
        return {}
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(NoteCitation.document_id, func.sum(NoteCitation.count))
                .where(NoteCitation.document_id.in_(document_ids), NoteCitation.day >= _since())
                .group_by(NoteCitation.document_id)
            )
        ).all()
    return {str(document_id): int(total or 0) for document_id, total in rows}


async def citation_summary(document_id: uuid.UUID) -> dict[str, Any]:
    """For the note: how often evidence and since when — over the whole retention, not only the
    period of the maintenance report. "Evidence 31 times since July" is information, not a
    finding."""
    async with get_session_factory()() as session:
        total, first = (
            await session.execute(
                select(func.sum(NoteCitation.count), func.min(NoteCitation.day)).where(
                    NoteCitation.document_id == document_id
                )
            )
        ).one()
    count = int(total or 0)
    return {
        "citation_count": count,
        "cited_since": first.isoformat() if first else None,
        "citation_label": (
            f"{count}× als Beleg seit {first:%d.%m.%Y}" if count and first else None
        ),
    }


async def open_gaps(collection_id: uuid.UUID) -> list[KnowledgeGap]:
    """Gaps that belong in the report: asked often enough, in the period, not dismissed."""
    settings = get_settings_service()
    min_count = max(1, settings.get_int("knowledge_gap_min_count", 2))
    since = datetime.combine(_since(), datetime.min.time(), tzinfo=UTC)
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(KnowledgeGap)
                    .where(
                        KnowledgeGap.collection_id == collection_id,
                        KnowledgeGap.count >= min_count,
                        KnowledgeGap.last_seen >= since,
                        KnowledgeGap.dismissed_at.is_(None),
                    )
                    .order_by(KnowledgeGap.count.desc(), KnowledgeGap.last_seen.desc())
                )
            )
            .scalars()
            .all()
        )
    return list(rows)


async def dismiss_gap(collection_id: uuid.UUID, gap_id: str) -> None:
    """“Needs no note” — the question stays counted, but no longer appears in the report."""
    try:
        key = uuid.UUID(gap_id)
    except ValueError as exc:
        raise ApiError(404, "GAP_NOT_FOUND", "Gap not found") from exc
    async with get_session_factory()() as session:
        result = await session.execute(
            update(KnowledgeGap)
            .where(KnowledgeGap.id == key, KnowledgeGap.collection_id == collection_id)
            .values(dismissed_at=datetime.now(UTC))
        )
        await session.commit()
    if not getattr(result, "rowcount", 0):
        raise ApiError(404, "GAP_NOT_FOUND", "Gap not found")


async def purge_old_signals(older_than: datetime) -> dict[str, int]:
    """Clean up (`knowledge_signal_retention_days`): old daily counters and questions that have
    not been asked for a long time."""
    async with get_session_factory()() as session:
        citations = await session.execute(
            delete(NoteCitation).where(NoteCitation.day < older_than.date())
        )
        passages = await session.execute(
            delete(PassageCitation).where(PassageCitation.day < older_than.date())
        )
        gaps = await session.execute(
            delete(KnowledgeGap).where(KnowledgeGap.last_seen < older_than)
        )
        await session.commit()
    return {
        "note_citations": int(getattr(citations, "rowcount", 0) or 0),
        "passage_citations": int(getattr(passages, "rowcount", 0) or 0),
        "knowledge_gaps": int(getattr(gaps, "rowcount", 0) or 0),
    }
