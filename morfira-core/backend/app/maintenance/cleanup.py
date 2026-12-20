"""Retention cleanup jobs (configurable via runtime settings):
chat history, api_log, tool_executions, agent_runs, decided/old
approvals (audit trail remains in the structured audit log) and the
event log (ADR-073)."""

import asyncio
import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from sqlalchemy import CursorResult, Result, delete

from app.core import scheduler_state
from app.db.database import get_session_factory
from app.db.models import (
    AgentRun,
    ApiLog,
    Approval,
    ChatHistory,
    CleanupRun,
    EventLog,
    ToolExecution,
)
from app.db.settings_service import get_settings_service

logger = logging.getLogger(__name__)


#: Default retention of the event log (setting `event_log_retention_days`).
EVENT_LOG_FRIST_TAGE = 30


def _deleted(result: Result[Any]) -> int:
    """DML returns a CursorResult with rowcount at runtime — execute() only promises Result."""
    return cast(CursorResult[Any], result).rowcount or 0


async def run_cleanup(trigger: str = "schedule") -> dict[str, int]:
    """Clean up and log the run (K9).

    **Every** run is written, also one without a single deletion: otherwise "there was nothing
    to do" cannot be told apart from "it did not run" — and that very difference is the
    reason the log exists.

    The log is fault-tolerant like the audit log: if it cannot be written, it
    must not topple the run it logs.
    """
    run_id = await _protokoll_start(trigger)
    try:
        counts = await _cleanup_ausfuehren()
    except Exception as exc:
        await _protokoll_ende(run_id, status="failed", counts={}, error=str(exc)[:500])
        raise
    await _protokoll_ende(run_id, status="done", counts=counts, error=None)
    return counts


async def _cleanup_ausfuehren() -> dict[str, int]:
    settings = get_settings_service()
    now = datetime.now(UTC)

    def cutoff(setting_key: str, fallback: int) -> datetime:
        return now - timedelta(days=max(1, settings.get_int(setting_key, fallback)))

    counts: dict[str, int] = {}
    async with get_session_factory()() as session:
        result = await session.execute(
            delete(ChatHistory).where(
                ChatHistory.created_at < cutoff("chat_history_retention_days", 90)
            )
        )
        counts["chat_history"] = _deleted(result)
        log_cutoff = cutoff("log_retention_days", 90)
        result = await session.execute(delete(ApiLog).where(ApiLog.created_at < log_cutoff))
        counts["api_log"] = _deleted(result)
        result = await session.execute(
            delete(ToolExecution).where(ToolExecution.created_at < log_cutoff)
        )
        counts["tool_executions"] = _deleted(result)
        result = await session.execute(
            delete(AgentRun).where(AgentRun.created_at < cutoff("agent_run_retention_days", 90))
        )
        counts["agent_runs"] = _deleted(result)
        # Decided approvals past retention are hard-deleted. After that the only trace is the
        # `core.audit` logger, i.e. the container log, which rotates (a known limit, listed in
        # SECURITY.md). Pending ones stay.
        result = await session.execute(
            delete(Approval).where(
                Approval.status != "pending",
                Approval.created_at < cutoff("approval_retention_days", 90),
            )
        )
        counts["approvals"] = _deleted(result)
        # The event log (ADR-073): Morfira fetches it every minute; what is older than the
        # deadline Morfira already has — or there was no Morfira, then nobody reads it.
        result = await session.execute(
            delete(EventLog).where(
                EventLog.created_at < cutoff("event_log_retention_days", EVENT_LOG_FRIST_TAGE)
            )
        )
        counts["event_log"] = _deleted(result)
        await session.commit()
    # Evidence counter and gap list (knowledge expansion M3, ADR-059) — without retention both would
    # grow
    # with every day and every question.
    from app.knowledge.signals import purge_old_signals

    counts.update(await purge_old_signals(cutoff("knowledge_signal_retention_days", 365)))
    if any(counts.values()):
        logger.info("cleanup removed rows: %s", counts)
    return counts


async def _protokoll_start(trigger: str) -> uuid.UUID | None:
    try:
        async with get_session_factory()() as session:
            run = CleanupRun(status="running", trigger=trigger)
            session.add(run)
            await session.commit()
            return run.id
    except Exception:
        logger.warning("cleanup run could not be recorded", exc_info=True)
        return None


async def _protokoll_ende(
    run_id: uuid.UUID | None, *, status: str, counts: dict[str, int], error: str | None
) -> None:
    if run_id is None:
        return
    try:
        async with get_session_factory()() as session:
            run = await session.get(CleanupRun, run_id)
            if run is None:
                return
            run.status = status
            run.counts = counts
            run.removed_total = sum(counts.values())
            run.error = error
            run.finished_at = datetime.now(UTC)
            await session.commit()
    except Exception:
        logger.warning("cleanup run result could not be recorded", exc_info=True)


# Wait before the FIRST run. Before, the loop slept the full interval before it worked the
# first time — an instance that restarts daily therefore **never** cleaned up, and since
# a run without deletions logged nothing at all, nobody noticed.
#
# Starting immediately is wrong too, though: at startup the core loads plugins, applies migrations
# and fills registries — a deletion run over five tables does not belong in between.
CLEANUP_STARTVERZOEGERUNG_S = 60


async def cleanup_loop() -> None:
    wartezeit = CLEANUP_STARTVERZOEGERUNG_S
    while True:
        await asyncio.sleep(wartezeit)
        scheduler_state.tick("cleanup")
        try:
            await run_cleanup()
        except Exception:
            logger.warning("cleanup run failed", exc_info=True)
        wartezeit = max(get_settings_service().get_int("cleanup_interval_hours", 24), 1) * 3600


def describe_jobs() -> list[dict[str, Any]]:
    """Which table hangs on which setting — the coverage of the cleanup.

    It has stood here all along with the note "Used by the operations docs/endpoint if needed later"
    and was called by nothing; the operations endpoint (K9) is that caller.

    The list is also an honest statement about what is **not** covered: `spans`,
    `audit_log`, `council_runs` and the eval tables grow without limit.
    """
    return [
        {"table": "chat_history", "setting": "chat_history_retention_days"},
        {"table": "api_log", "setting": "log_retention_days"},
        {"table": "tool_executions", "setting": "log_retention_days"},
        {"table": "agent_runs", "setting": "agent_run_retention_days"},
        {"table": "approvals (entschieden)", "setting": "approval_retention_days"},
        {"table": "note_citations", "setting": "knowledge_signal_retention_days"},
        {"table": "passage_citations", "setting": "knowledge_signal_retention_days"},
        {"table": "knowledge_gaps", "setting": "knowledge_signal_retention_days"},
        {"table": "event_log", "setting": "event_log_retention_days"},
    ]


async def cleanup_status(limit: int = 10) -> dict[str, Any]:
    """What the operator wants to know about the cleanup (K9).

    Three parts that together answer the question "is it being cleaned up?": the last runs (with
    their numbers), the **effective** retention periods (not the intended ones — whoever changed
    them should see their value) and the coverage, that is which table hangs on which period.
    """
    from sqlalchemy import select

    settings = get_settings_service()
    async with get_session_factory()() as session:
        runs = list(
            (
                await session.execute(
                    select(CleanupRun).order_by(CleanupRun.created_at.desc()).limit(max(1, limit))
                )
            )
            .scalars()
            .all()
        )

    jobs = describe_jobs()
    fristen = {
        job["setting"]: settings.get_int(job["setting"], 90)
        for job in jobs
        if job["setting"] != "cleanup_interval_hours"
    }
    return {
        "interval_hours": settings.get_int("cleanup_interval_hours", 24),
        "retention_days": fristen,
        "coverage": jobs,
        "runs": [
            {
                "id": str(run.id),
                "status": run.status,
                "trigger": run.trigger,
                "counts": run.counts or {},
                "removed_total": run.removed_total,
                "error": run.error,
                "created_at": run.created_at.isoformat() if run.created_at else None,
                "finished_at": run.finished_at.isoformat() if run.finished_at else None,
            }
            for run in runs
        ],
    }
