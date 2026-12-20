"""Monitoring aggregation service.

All business logic for the admin dashboard / monitoring views lives here so the
router stays thin (convention: no business logic in routers). Time bucketing and
percentiles are computed in Python rather than via ``date_trunc`` /
``percentile_cont`` so the same code runs on PostgreSQL (production) and SQLite
(tests).
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, select

from app.autonomy.usage import (
    COST_CURRENCY,
    ORIGIN_AGENT,
    ORIGIN_COUNCIL,
    ORIGIN_GATEWAY,
    usage_since,
    usage_timeline,
    usage_totals,
)
from app.db.database import get_session_factory
from app.db.models import (
    Agent,
    AgentRun,
    ApiLog,
    Approval,
    AuditLog,
    Document,
    Feedback,
    LlmModel,
    Setup,
    Task,
    ToolExecution,
)

# Allowed look-back windows (hours) for the time-window selector.
WINDOWS: dict[str, int] = {"1h": 1, "24h": 24, "7d": 24 * 7, "30d": 24 * 30}


def window_key(window: str) -> str:
    """The window that is actually evaluated: the key itself, or ``24h`` for an unknown key.

    Responses name **this** window, not the requested one — a ``?window=720h`` (or a
    wrong parameter like ``?hours=720``) has always computed 24 hours but did not say so
    clearly (ADR-070).
    """
    return window if window in WINDOWS else "24h"


def resolve_window(window: str) -> int:
    """Map a window key (``24h``) to hours; fall back to 24h for unknown keys."""
    return WINDOWS[window_key(window)]


def _aware(value: datetime | None) -> datetime | None:
    """Normalise possibly-naive timestamps (SQLite) to aware UTC."""
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _percentile(values: list[float], pct: float) -> float:
    """Nearest-rank percentile (engine-independent)."""
    if not values:
        return 0.0
    ordered = sorted(values)
    rank = max(0, min(len(ordered) - 1, round(pct / 100 * (len(ordered) - 1))))
    return float(ordered[rank])


def _bucket_size(hours: int) -> timedelta:
    """Pick a bucket granularity proportional to the window."""
    if hours <= 1:
        return timedelta(minutes=5)
    if hours <= 24:
        return timedelta(hours=1)
    return timedelta(days=1)


async def collect_stats() -> dict[str, Any]:
    """Headline counters for the dashboard (24h window + bestand)."""
    since = datetime.now(UTC) - timedelta(hours=24)
    async with get_session_factory()() as session:

        async def count(query) -> int:
            return int((await session.execute(query)).scalar() or 0)

        requests_24h = await count(
            select(func.count()).select_from(ApiLog).where(ApiLog.created_at >= since)
        )
        tokens = (
            await session.execute(
                select(
                    func.coalesce(func.sum(ApiLog.tokens_in), 0),
                    func.coalesce(func.sum(ApiLog.tokens_out), 0),
                ).where(ApiLog.created_at >= since)
            )
        ).one()
        runs_24h = await count(
            select(func.count()).select_from(AgentRun).where(AgentRun.created_at >= since)
        )
        failed_runs_24h = await count(
            select(func.count())
            .select_from(AgentRun)
            .where(AgentRun.created_at >= since, AgentRun.status == "error")
        )
        tool_calls_24h = await count(
            select(func.count()).select_from(ToolExecution).where(ToolExecution.created_at >= since)
        )
        failed_tool_calls_24h = await count(
            select(func.count())
            .select_from(ToolExecution)
            .where(ToolExecution.created_at >= since, ToolExecution.status == "error")
        )
        pending_approvals = await count(
            select(func.count())
            .select_from(Approval)
            .where(Approval.deleted_at.is_(None), Approval.status == "pending")
        )
        documents = await count(select(func.count()).select_from(Document))
        setups = await count(select(func.count()).select_from(Setup))
        agents = await count(
            select(func.count()).select_from(Agent).where(Agent.deleted_at.is_(None))
        )
        models = await count(select(func.count()).select_from(LlmModel))

        # The same sum that the global budget measures (ADR-070) — before, only `chat_history`.
        _, cost_24h = usage_totals(await usage_since(session, since))

    return {
        "requests_24h": requests_24h,
        "tokens_in_24h": int(tokens[0]),
        "tokens_out_24h": int(tokens[1]),
        "agent_runs_24h": runs_24h,
        "failed_runs_24h": failed_runs_24h,
        "tool_calls_24h": tool_calls_24h,
        "failed_tool_calls_24h": failed_tool_calls_24h,
        "cost_24h": round(cost_24h, 4),
        "pending_approvals": pending_approvals,
        "documents": documents,
        "setups": setups,
        "agents": agents,
        "models": models,
    }


async def timeseries(window: str) -> dict[str, Any]:
    """Bucketed request/error/token/cost series for the chosen window."""
    hours = resolve_window(window)
    now = datetime.now(UTC)
    since = now - timedelta(hours=hours)
    bucket = _bucket_size(hours)

    # Pre-create empty buckets so the chart has a continuous x-axis.
    buckets: list[datetime] = []
    cursor = _floor(since, bucket)
    while cursor <= now:
        buckets.append(cursor)
        cursor += bucket
    index = {ts: i for i, ts in enumerate(buckets)}
    series: list[dict[str, Any]] = [
        {
            "bucket": ts.isoformat(),
            "requests": 0,
            "errors": 0,
            "tokens_in": 0,
            "tokens_out": 0,
            "cost": 0.0,
        }
        for ts in buckets
    ]

    async with get_session_factory()() as session:
        api_rows = (
            await session.execute(
                select(
                    ApiLog.created_at,
                    ApiLog.status_code,
                    ApiLog.tokens_in,
                    ApiLog.tokens_out,
                ).where(ApiLog.created_at >= since)
            )
        ).all()
        for created, status, tin, tout in api_rows:
            slot = _slot(_aware(created), since, bucket, index, buckets)
            if slot is None:
                continue
            series[slot]["requests"] += 1
            if status and status >= 400:
                series[slot]["errors"] += 1
            series[slot]["tokens_in"] += int(tin or 0)
            series[slot]["tokens_out"] += int(tout or 0)

        # Cost from the same derivation as sum and budget (ADR-070): agent runs, council
        # and gateway — before, only `chat_history`, without the filter `usage_logged_in`.
        for created, cost in await usage_timeline(session, since):
            slot = _slot(_aware(created), since, bucket, index, buckets)
            if slot is None:
                continue
            series[slot]["cost"] += cost

    for point in series:
        point["cost"] = round(point["cost"], 4)
    return {
        "window": window_key(window),
        "hours": hours,
        "bucket_seconds": int(bucket.total_seconds()),
        "series": series,
    }


def _floor(value: datetime, bucket: timedelta) -> datetime:
    epoch = datetime(1970, 1, 1, tzinfo=UTC)
    size = int(bucket.total_seconds())
    seconds = int((value - epoch).total_seconds())
    return epoch + timedelta(seconds=seconds - seconds % size)


def _slot(
    created: datetime | None,
    since: datetime,
    bucket: timedelta,
    index: dict[datetime, int],
    buckets: list[datetime],
) -> int | None:
    if created is None:
        return None
    floored = _floor(created, bucket)
    slot = index.get(floored)
    if slot is not None:
        return slot
    # Clamp out-of-range (clock skew) into the last bucket.
    return len(buckets) - 1 if buckets else None


async def tool_stats(window: str) -> list[dict[str, Any]]:
    """Per-tool call counts, error rate and latency percentiles."""
    hours = resolve_window(window)
    since = datetime.now(UTC) - timedelta(hours=hours)
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(
                    ToolExecution.tool_name,
                    ToolExecution.status,
                    ToolExecution.duration_ms,
                ).where(ToolExecution.created_at >= since)
            )
        ).all()
    grouped: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"calls": 0, "errors": 0, "durations": []}
    )
    for name, status, duration in rows:
        entry = grouped[name]
        entry["calls"] += 1
        if status == "error":
            entry["errors"] += 1
        entry["durations"].append(float(duration or 0))
    result = []
    for name, entry in grouped.items():
        durations = entry["durations"]
        result.append(
            {
                "tool_name": name,
                "calls": entry["calls"],
                "errors": entry["errors"],
                "error_rate": round(entry["errors"] / entry["calls"], 4) if entry["calls"] else 0,
                "avg_ms": round(sum(durations) / len(durations)) if durations else 0,
                "p95_ms": round(_percentile(durations, 95)),
            }
        )
    result.sort(key=lambda r: r["calls"], reverse=True)
    return result


async def route_stats(window: str) -> list[dict[str, Any]]:
    """Per-route request counts, error rate and latency percentiles."""
    hours = resolve_window(window)
    since = datetime.now(UTC) - timedelta(hours=hours)
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(
                    ApiLog.route,
                    ApiLog.method,
                    ApiLog.status_code,
                    ApiLog.duration_ms,
                ).where(ApiLog.created_at >= since)
            )
        ).all()
    grouped: dict[tuple[str, str], dict[str, Any]] = defaultdict(
        lambda: {"count": 0, "errors": 0, "durations": []}
    )
    for route, method, status, duration in rows:
        entry = grouped[(route, method)]
        entry["count"] += 1
        if status and status >= 400:
            entry["errors"] += 1
        entry["durations"].append(float(duration or 0))
    result = []
    for (route, method), entry in grouped.items():
        durations = entry["durations"]
        result.append(
            {
                "route": route,
                "method": method,
                "count": entry["count"],
                "errors": entry["errors"],
                "error_rate": round(entry["errors"] / entry["count"], 4) if entry["count"] else 0,
                "avg_ms": round(sum(durations) / len(durations)) if durations else 0,
                "p95_ms": round(_percentile(durations, 95)),
                "max_ms": round(max(durations)) if durations else 0,
            }
        )
    result.sort(key=lambda r: r["p95_ms"], reverse=True)
    return result


async def cost_breakdown(window: str) -> dict[str, Any]:
    """Cost and tokens in the window — the same derivation the global budget uses (ADR-070).

    ``total_cost`` is the sum of **all** origins: ``by_model`` (gateway and internally booked
    calls, without the conversation rows that a run has already booked), ``by_agent`` (agent runs,
    heartbeats too) and ``by_council`` (council runs). Until ADR-070 the sum was only
    ``by_model`` — without heartbeats and council, and an agent setup with a session was in
    ``by_model`` and ``by_agent`` at the same time.
    """
    key = window_key(window)
    hours = WINDOWS[key]
    since = datetime.now(UTC) - timedelta(hours=hours)
    async with get_session_factory()() as session:
        lines = await usage_since(session, since)

    by_model: list[dict[str, Any]] = [
        {
            "model": line.label,
            "tokens_in": line.tokens_in,
            "tokens_out": line.tokens_out,
            "messages": line.count,
            "cost": round(line.cost, 4),
        }
        for line in lines
        if line.origin == ORIGIN_GATEWAY
    ]
    by_agent: list[dict[str, Any]] = [
        {
            "agent": line.label,
            "tokens_in": line.tokens_in,
            "tokens_out": line.tokens_out,
            "runs": line.count,
            "cost": round(line.cost, 4),
        }
        for line in lines
        if line.origin == ORIGIN_AGENT
    ]
    by_council: list[dict[str, Any]] = [
        {
            "setup": line.label,
            "tokens_in": line.tokens_in,
            "tokens_out": line.tokens_out,
            "runs": line.count,
            "cost": round(line.cost, 4),
        }
        for line in lines
        if line.origin == ORIGIN_COUNCIL
    ]
    for rows in (by_model, by_agent, by_council):
        rows.sort(key=lambda r: r["cost"], reverse=True)
    total_tokens, total_cost = usage_totals(lines)
    return {
        "window": key,
        "hours": hours,
        # The currency of every cost figure of the Core, explicitly (ADR-071).
        "currency": COST_CURRENCY,
        "total_cost": round(total_cost, 4),
        "total_tokens": total_tokens,
        "by_origin": {
            origin: round(sum(line.cost for line in lines if line.origin == origin), 4)
            for origin in (ORIGIN_GATEWAY, ORIGIN_AGENT, ORIGIN_COUNCIL)
        },
        "by_model": by_model,
        "by_agent": by_agent,
        "by_council": by_council,
    }


def _run_filters(
    stmt: Any,
    agent: str | None,
    status: str | None,
    trigger: str | None,
    request_id: str | None,
) -> Any:
    """The filters of the run list — one place for list, page and CSV.

    ``request_id`` finds the runs of **one** call (ADR-074): the id the caller sent (Morfira's run
    id, ADR-021) or the one Core minted, as booked since ADR-071. It is how Morfira jumps from a run
    to what Core did with it — the same thread the trace list follows.
    """
    if agent:
        stmt = stmt.where(Agent.name == agent)
    if status:
        stmt = stmt.where(AgentRun.status == status)
    if trigger:
        stmt = stmt.where(AgentRun.trigger == trigger)
    if request_id:
        stmt = stmt.where(AgentRun.request_id == request_id)
    return stmt


async def list_runs(
    limit: int = 50,
    agent: str | None = None,
    status: str | None = None,
    trigger: str | None = None,
    request_id: str | None = None,
) -> list[dict[str, Any]]:
    """Recent agent runs with optional filters."""
    async with get_session_factory()() as session:
        query = _run_filters(
            select(AgentRun, Agent.name)
            .join(Agent, Agent.id == AgentRun.agent_id)
            .order_by(AgentRun.created_at.desc()),
            agent,
            status,
            trigger,
            request_id,
        )
        rows = (await session.execute(query.limit(min(limit, 200)))).all()
    return [_run_dict(run, name) for run, name in rows]


async def list_runs_page(
    limit: int = 25,
    offset: int = 0,
    agent: str | None = None,
    status: str | None = None,
    trigger: str | None = None,
    request_id: str | None = None,
) -> dict[str, Any]:
    """A limit/offset slice of agent runs plus the matching total count (server-side paging)."""

    def _filtered(stmt: Any) -> Any:
        return _run_filters(stmt, agent, status, trigger, request_id)

    async with get_session_factory()() as session:
        total = (
            await session.execute(
                _filtered(
                    select(func.count())
                    .select_from(AgentRun)
                    .join(Agent, Agent.id == AgentRun.agent_id)
                )
            )
        ).scalar_one()
        query = _filtered(
            select(AgentRun, Agent.name)
            .join(Agent, Agent.id == AgentRun.agent_id)
            .order_by(AgentRun.created_at.desc())
        )
        rows = (
            await session.execute(query.limit(max(1, min(limit, 200))).offset(max(0, offset)))
        ).all()
    return {"items": [_run_dict(run, name) for run, name in rows], "total": int(total)}


def _run_dict(run: AgentRun, name: str) -> dict[str, Any]:
    return {
        "id": str(run.id),
        "agent": name,
        "trigger": run.trigger,
        "question": run.question,
        "answer": run.answer,
        "agent_path": run.agent_path or [],
        "tokens_in": run.tokens_in,
        "tokens_out": run.tokens_out,
        "duration_ms": run.duration_ms,
        "status": run.status,
        "error": run.error,
        # ADR-113: how the run ended — why the loop stopped, whether the answer matched the output
        # schema, how many tools it called (each NULL where unknown).
        "finish_reason": run.finish_reason,
        "output_valid": run.output_valid,
        "tool_calls": run.tool_calls,
        # ADR-114: a dry run — nothing it would have changed happened.
        "dry_run": bool(run.dry_run),
        # ADR-116: the run this one repeats or continues.
        "previous_run_id": str(run.previous_run_id) if run.previous_run_id else None,
        # ADR-119: the feedback on the result — never who gave it (E5).
        "rating": run.rating,
        # Origin and identifier (ADR-071): ``apps`` with the identifier of the Morfira run — so that
        # administration jumps back to it (ADR-074).
        "source": run.source,
        "request_id": run.request_id,
        # ADR-085: who was responsible for the agent at the time of the run.
        "responsible": run.responsible,
        # ADR-086: who started the run in Morfira (step, element, person).
        "started_by": run.started_by,
        "created_at": run.created_at.isoformat() if run.created_at else None,
    }


async def run_detail(run_id: uuid.UUID) -> dict[str, Any] | None:
    """A single run plus its recorded tool executions (drilldown)."""
    async with get_session_factory()() as session:
        row = (
            await session.execute(
                select(AgentRun, Agent.name)
                .join(Agent, Agent.id == AgentRun.agent_id)
                .where(AgentRun.id == run_id)
            )
        ).first()
        if row is None:
            return None
        run, name = row
        tools = (
            (
                await session.execute(
                    select(ToolExecution)
                    .where(ToolExecution.run_id == run_id)
                    .order_by(ToolExecution.created_at.asc())
                )
            )
            .scalars()
            .all()
        )
    detail = _run_dict(run, name)
    detail["tools"] = [
        {
            "tool_name": t.tool_name,
            "status": t.status,
            "duration_ms": t.duration_ms,
            "args_redacted": t.args_redacted,
            "created_at": t.created_at.isoformat() if t.created_at else None,
        }
        for t in tools
    ]
    return detail


async def autonomy_metrics(window: str) -> dict[str, Any]:
    """Approval throughput / latency and task backlog."""
    hours = resolve_window(window)
    since = datetime.now(UTC) - timedelta(hours=hours)
    async with get_session_factory()() as session:
        approvals = (
            (
                await session.execute(
                    select(Approval).where(
                        Approval.deleted_at.is_(None), Approval.created_at >= since
                    )
                )
            )
            .scalars()
            .all()
        )

        async def task_count(*conditions) -> int:
            return int(
                (
                    await session.execute(select(func.count()).select_from(Task).where(*conditions))
                ).scalar()
                or 0
            )

        open_tasks = await task_count(Task.status == "open")
        in_progress_tasks = await task_count(Task.status == "in_progress")
        done_tasks = await task_count(Task.status == "done", Task.created_at >= since)
        now = datetime.now(UTC)
        overdue_tasks = await task_count(
            Task.status.in_(("open", "in_progress")), Task.due_at.is_not(None), Task.due_at < now
        )

    status_counts: dict[str, int] = defaultdict(int)
    decision_latencies: list[float] = []
    exec_latencies: list[float] = []
    for ap in approvals:
        status_counts[ap.status] += 1
        created = _aware(ap.created_at)
        decided = _aware(ap.decided_at)
        executed = _aware(ap.executed_at)
        if created and decided:
            decision_latencies.append((decided - created).total_seconds())
        if decided and executed:
            exec_latencies.append((executed - decided).total_seconds())

    return {
        "window": window,
        "approvals_total": len(approvals),
        "approvals_by_status": dict(status_counts),
        "avg_decision_seconds": round(sum(decision_latencies) / len(decision_latencies))
        if decision_latencies
        else 0,
        "avg_execution_seconds": round(sum(exec_latencies) / len(exec_latencies))
        if exec_latencies
        else 0,
        "tasks_open": open_tasks,
        "tasks_in_progress": in_progress_tasks,
        "tasks_done_window": done_tasks,
        "tasks_overdue": overdue_tasks,
    }


async def health() -> dict[str, Any]:
    """Lightweight system health snapshot for the dashboard banner."""
    now = datetime.now(UTC)
    since = now - timedelta(hours=1)
    db_ok = True
    async with get_session_factory()() as session:
        try:
            await session.execute(select(func.count()).select_from(Setup))
        except Exception:  # pragma: no cover - defensive
            db_ok = False

        requests_1h = int(
            (
                await session.execute(
                    select(func.count()).select_from(ApiLog).where(ApiLog.created_at >= since)
                )
            ).scalar()
            or 0
        )
        errors_1h = int(
            (
                await session.execute(
                    select(func.count())
                    .select_from(ApiLog)
                    .where(ApiLog.created_at >= since, ApiLog.status_code >= 400)
                )
            ).scalar()
            or 0
        )
        pending_approvals = int(
            (
                await session.execute(
                    select(func.count())
                    .select_from(Approval)
                    .where(Approval.deleted_at.is_(None), Approval.status == "pending")
                )
            ).scalar()
            or 0
        )
        last_heartbeat = (await session.execute(select(func.max(Agent.last_heartbeat_at)))).scalar()
        active_heartbeats = int(
            (
                await session.execute(
                    select(func.count())
                    .select_from(Agent)
                    .where(Agent.deleted_at.is_(None), Agent.heartbeat_enabled.is_(True))
                )
            ).scalar()
            or 0
        )

    error_rate = round(errors_1h / requests_1h, 4) if requests_1h else 0.0
    status = "ok"
    if not db_ok:
        status = "down"
    elif error_rate >= 0.2 and requests_1h >= 5:
        status = "degraded"
    return {
        "status": status,
        "db_ok": db_ok,
        "requests_1h": requests_1h,
        "errors_1h": errors_1h,
        "error_rate_1h": error_rate,
        "pending_approvals": pending_approvals,
        "active_heartbeats": active_heartbeats,
        "last_heartbeat_at": last_hb.isoformat() if (last_hb := _aware(last_heartbeat)) else None,
    }


async def record_feedback(
    message_id: str,
    rating: int,
    session_id: str | None = None,
    setup_slug: str | None = None,
    category: str | None = None,
    comment: str | None = None,
    document_id: uuid.UUID | None = None,
    heading: str | None = None,
) -> uuid.UUID:
    """Persist a single feedback entry; returns its id."""
    entry = Feedback(
        message_id=message_id,
        session_id=session_id,
        setup_slug=setup_slug,
        rating=rating,
        category=category,
        comment=comment,
        document_id=document_id,
        heading=heading,
        # Set in Python, not by the server: the maintenance report compares with `reviewed_at`,
        # which
        # also comes from Python — SQLite truncates `now()` to seconds (ADR-059).
        created_at=datetime.now(UTC),
    )
    async with get_session_factory()() as session:
        session.add(entry)
        await session.commit()
    return entry.id


async def feedback_summary(window: str) -> dict[str, Any]:
    """Aggregate ratings plus the most recent comments for the window."""
    hours = resolve_window(window)
    since = datetime.now(UTC) - timedelta(hours=hours)
    async with get_session_factory()() as session:
        rows = (
            (await session.execute(select(Feedback).where(Feedback.created_at >= since)))
            .scalars()
            .all()
        )
        recent = (
            (
                await session.execute(
                    select(Feedback)
                    .where(Feedback.created_at >= since, Feedback.comment.is_not(None))
                    .order_by(Feedback.created_at.desc())
                    .limit(50)
                )
            )
            .scalars()
            .all()
        )

    total = len(rows)
    positive = sum(1 for r in rows if r.rating > 0)
    negative = sum(1 for r in rows if r.rating < 0)
    by_category: dict[str, int] = defaultdict(int)
    for r in rows:
        if r.category:
            by_category[r.category] += 1
    avg_rating = round(sum(r.rating for r in rows) / total, 2) if total else 0.0
    return {
        "window": window,
        "total": total,
        "positive": positive,
        "negative": negative,
        "avg_rating": avg_rating,
        "by_category": dict(by_category),
        "recent_comments": [
            {
                "rating": r.rating,
                "category": r.category,
                "comment": r.comment,
                "setup_slug": r.setup_slug,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in recent
        ],
    }


async def audit_trail(limit: int = 100) -> list[dict[str, Any]]:
    """The most recent entries of the audit trail (S-14).

    Lives here and not in the router, because DB access belongs in services — the same rule that the
    lint guard enforces for `app/api/routes/`."""
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(AuditLog)
                    .order_by(AuditLog.created_at.desc())
                    .limit(min(max(limit, 1), 500))
                )
            )
            .scalars()
            .all()
        )
    return [
        {
            "id": str(row.id),
            "actor": row.actor,
            "method": row.method,
            "route": row.route,
            "status_code": row.status_code,
            "detail": row.detail,
            "created_at": row.created_at.isoformat(),
        }
        for row in rows
    ]
