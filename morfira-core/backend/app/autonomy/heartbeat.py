"""Heartbeat service (ADR-009): proactive agent execution.

4-phase cycle per agent:
  A — process unread messages + dispatch approved actions
  B — derive today's tasks from the playbook (once per day)
  C — work on the oldest open task
  D — playbook reflection as a proposal (opt-in, once per day, when no open tasks remain; ADR-085)

Scheduling: cron expressions (croniter) checked by a tick loop; cycles
run in parallel, capped by a semaphore. Phases are failure-isolated.

The schedule is read in the instance's time zone (``heartbeat_timezone``, ADR-093) — “werktags
7 Uhr” (weekdays at 7 o'clock) means the clock on the wall. **Personal agents have no heartbeat**
(ADR-093): a run without a human would have no session on which the owner's lock and role
withdrawal hang."""

import asyncio
import logging
import uuid
from datetime import UTC, datetime
from datetime import time as dt_time
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import func, select

from app.agents.executor import agents_enabled, execute_agent
from app.agents.registry import ResolvedAgent, get_agent_registry
from app.autonomy import approvals, messages, tasks
from app.autonomy.audit import audit
from app.autonomy.usage_context import SOURCE_HEARTBEAT, booking_scope
from app.core import scheduler_state
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Agent, AgentRun
from app.db.settings_service import get_settings_service
from app.pluginkernel.contracts import ChatMessage

logger = logging.getLogger(__name__)


async def _run(agent: ResolvedAgent, question: str, trigger: str = "heartbeat") -> str | None:
    """Run the agent once; phase errors degrade to None."""
    try:
        result = await execute_agent(
            agent, [ChatMessage(role="user", content=question)], trigger=trigger
        )
        return result.content
    except ApiError as exc:
        logger.warning("heartbeat run failed for %r: %s", agent.name, exc.message)
        return None


async def _reflected_today(agent_id: uuid.UUID) -> bool:
    start_of_day = datetime.combine(datetime.now(UTC).date(), dt_time.min, tzinfo=UTC)
    async with get_session_factory()() as session:
        total = (
            await session.execute(
                select(func.count())
                .select_from(AgentRun)
                .where(
                    AgentRun.agent_id == agent_id,
                    AgentRun.trigger == "reflection",
                    AgentRun.created_at >= start_of_day,
                )
            )
        ).scalar()
    return int(total or 0) > 0


async def _propose_playbook(agent: ResolvedAgent, new_playbook: str) -> None:
    """The reflection **proposes**, it does not rewrite (ADR-085, decision E5).

    Until here phase D overwrote `playbook_md` directly — the only way in which an agent changed its
    own work instruction without a human. Now the text lands where ACE also
    puts it (`playbook_suggestion`), and a human adopts it via `apply-suggestion`."""
    async with get_session_factory()() as session:
        row = await session.get(Agent, agent.id)
        if row is None:
            return
        row.playbook_suggestion = new_playbook
        await session.commit()
    get_agent_registry().invalidate()
    audit("agent_reflection_proposed", agent=agent.name)


async def run_heartbeat_cycle(agent_name: str) -> dict[str, Any]:
    """One cycle — every booking in it carries the origin `heartbeat` (ADR-071), even if
    administration triggers it by hand: it remains the Core's own run, which Morfira picks up."""
    with booking_scope(SOURCE_HEARTBEAT):
        return await _heartbeat_cycle(agent_name)


async def _heartbeat_cycle(agent_name: str) -> dict[str, Any]:
    agent = await get_agent_registry().get(agent_name)
    if agent is None:
        return {"agent": agent_name, "error": "not found"}
    if agent.owner:
        # ADR-093 — not even by hand from administration: the cycle works through messages and
        # tasks without humans.
        return {"agent": agent.name, "error": "personal agents have no heartbeat"}
    summary: dict[str, Any] = {
        "agent": agent.name,
        "messages": 0,
        "derived": False,
        "task_done": False,
        "reflected": False,
    }

    try:
        # Phase A: dispatch approved actions + process unread messages.
        try:
            await approvals.dispatch_approved(requester=agent.name)
        except Exception:
            logger.warning("heartbeat phase A dispatch failed", exc_info=True)
        for message in await messages.unread_for(agent.name):
            question = (
                f"Neue Nachricht von {message.sender}"
                f"{' — ' + message.subject if message.subject else ''}:\n{message.body}"
            )
            await _run(agent, question)
            await messages.mark_read(message.id)
            summary["messages"] += 1

        # Phase B: derive today's tasks from the playbook (once per day).
        if agent.playbook_md and await tasks.created_today_by(agent.name) == 0:
            await _run(
                agent,
                "Derive today's pending tasks from your working instructions and create each one "
                "with the tool create_task. Then answer briefly.",
            )
            summary["derived"] = True

        # Phase C: work on the oldest open task.
        task = await tasks.next_open_task(agent.name)
        if task is not None:
            await tasks.set_status(task.id, "in_progress")
            answer = await _run(agent, f"Work on the following task:\n{task.title}\n\n{task.body}")
            if answer is None:
                await tasks.set_status(task.id, "open")
            else:
                await tasks.set_status(task.id, "done", result=answer)
                summary["task_done"] = True

        # Phase D: playbook reflection (opt-in, once per day, all tasks done).
        if (
            agent.reflection_enabled
            and agent.playbook_md
            and await tasks.open_tasks_for(agent.name) == 0
            and not await _reflected_today(agent.id)
        ):
            answer = await _run(
                agent,
                "Review your working instructions for improvements based on today's work. Keep "
                "their language. Answer EXCLUSIVELY with the complete new working instructions.",
                trigger="reflection",
            )
            if answer:
                await _propose_playbook(agent, answer)
                summary["reflected"] = True
    finally:
        # Always stamp last_heartbeat_at — even if a phase raised — so a persistently failing
        # agent backs off to its cron cadence instead of re-running every scheduler tick.
        async with get_session_factory()() as session:
            row = await session.get(Agent, agent.id)
            if row is not None:
                row.last_heartbeat_at = datetime.now(UTC)
                await session.commit()
    return summary


#: Setting: the time zone in which the agents' schedules are read (IANA name).
HEARTBEAT_TIMEZONE = "heartbeat_timezone"


def schedule_zone() -> ZoneInfo:
    """The time zone of the schedules. An unknown name falls back to UTC and is reported —
    the scheduler must not get stuck on a setting (when it is set it is validated,
    ``settings_service``)."""
    name = (get_settings_service().get_str(HEARTBEAT_TIMEZONE, "UTC") or "UTC").strip()
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        logger.warning("unknown %s %r — falling back to UTC", HEARTBEAT_TIMEZONE, name)
        return ZoneInfo("UTC")


def schedule_anchor(last: datetime | None, since: datetime | None) -> datetime | None:
    """From when the schedule counts (ADR-115): the last cycle or the moment it was armed,
    whichever is later. Switching on, resuming or changing the cron does not catch up on slots
    that passed while it was off. ``None`` only for a schedule armed before ADR-115 that never ran
    — that one stays due at once, as before."""
    moments = [
        m if m.tzinfo is not None else m.replace(tzinfo=UTC) for m in (last, since) if m is not None
    ]
    return max(moments) if moments else None


def _is_due(cron: str, last: datetime | None, now: datetime, zone: ZoneInfo | None = None) -> bool:
    """Has the schedule become due since ``last`` (the anchor of :func:`schedule_anchor`)?
    ``zone`` is the time zone in which the cron expression is meant (ADR-093); without it UTC,
    as until then."""
    if last is None:
        return True
    if last.tzinfo is None:
        last = last.replace(tzinfo=UTC)
    zone = zone or ZoneInfo("UTC")
    try:
        from croniter import croniter  # lazy

        return croniter(cron, last.astimezone(zone)).get_next(datetime) <= now.astimezone(zone)
    except Exception:
        logger.warning("invalid heartbeat cron %r", cron)
        return False


def next_due(
    cron: str, last: datetime | None, now: datetime, zone: ZoneInfo | None = None
) -> datetime | None:
    """When the schedule becomes due next — the same reading as :func:`_is_due` (ADR-113).
    ``last`` is the anchor of :func:`schedule_anchor` (ADR-115).

    Without an anchor it is due now. A time in the past means "due, waiting for the next
    tick" — it is returned as it is, so an overdue schedule stays visible. ``None`` for a cron
    expression that cannot be read.
    """
    if last is None:
        return now
    if last.tzinfo is None:
        last = last.replace(tzinfo=UTC)
    zone = zone or ZoneInfo("UTC")
    try:
        from croniter import croniter  # lazy

        due: datetime = croniter(cron, last.astimezone(zone)).get_next(datetime)
        return due
    except Exception:
        return None


async def heartbeat_tick() -> dict[str, Any]:
    """One scheduler tick: expire approvals, run due heartbeats in
    parallel (semaphore-capped). With the kill switch off (``agents_enabled=false``) only
    approvals expire — no cycle starts (ADR-084)."""
    await approvals.expire_due()
    from app.agents import questions  # local: questions imports the binder, which imports us

    await questions.expire_due()
    if not agents_enabled():
        return {"due": [], "disabled": True}
    now = datetime.now(UTC)
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Agent).where(
                        Agent.heartbeat_enabled,
                        Agent.active,
                        Agent.paused.is_(False),
                        Agent.deleted_at.is_(None),
                        Agent.heartbeat_cron.is_not(None),
                        Agent.owner.is_(None),  # ADR-093: no heartbeat for personal ones
                    )
                )
            )
            .scalars()
            .all()
        )
        zone = schedule_zone()
        due = [
            row.name
            for row in rows
            if _is_due(
                row.heartbeat_cron or "",
                schedule_anchor(row.last_heartbeat_at, row.heartbeat_since),
                now,
                zone,
            )
        ]

    max_parallel = get_settings_service().get_int("heartbeat_max_parallel", 3)
    semaphore = asyncio.Semaphore(max(1, max_parallel))

    async def guarded(name: str) -> None:
        async with semaphore:
            try:
                await run_heartbeat_cycle(name)
            except Exception:
                logger.warning("heartbeat cycle failed for %r", name, exc_info=True)

    await asyncio.gather(*(guarded(name) for name in due))
    return {"due": due}


#: How often a switched-off loop (``heartbeat_tick_s`` <= 0) checks whether it is on again.
_IDLE_RECHECK_S = 60


async def heartbeat_scheduler_loop() -> None:
    """Runs always and reads ``heartbeat_tick_s`` in **every** round (ADR-084): 0 switches off,
    a value > 0 switches on again — without a restart. Before, the loop was only created at startup
    if the value was > 0; setting it to 0 later did not stop it, although the setting
    promised “0 = off”."""
    while True:
        scheduler_state.tick("heartbeat")
        interval = get_settings_service().get_int("heartbeat_tick_s", 60)
        if interval <= 0:
            await asyncio.sleep(_IDLE_RECHECK_S)
            continue
        await asyncio.sleep(max(interval, 15))
        if get_settings_service().get_int("heartbeat_tick_s", 60) <= 0:
            continue
        try:
            await heartbeat_tick()
        except Exception:
            logger.warning("heartbeat tick failed", exc_info=True)
