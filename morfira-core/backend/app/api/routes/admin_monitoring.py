"""Admin monitoring: thin router over ``monitoring_service``.

Aggregation logic lives in the service (convention: no business logic in
routers). Adds time-series, tool/route/cost breakdowns, run drilldown,
autonomy + feedback metrics, CSV export and an SSE live log/run tail."""

import asyncio
import csv
import io
import json
import uuid
from collections.abc import AsyncGenerator
from typing import Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.core.errors import ApiError
from app.core.logging import get_recent_logs
from app.db import monitoring_service

router = APIRouter(
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)

_WINDOW = Query("24h", description="Time window: 1h|24h|7d|30d")


@router.get("/stats")
async def get_stats() -> dict[str, Any]:
    return await monitoring_service.collect_stats()


@router.get("/timeseries")
async def get_timeseries(window: str = _WINDOW) -> dict[str, Any]:
    return await monitoring_service.timeseries(window)


@router.get("/tool-stats")
async def get_tool_stats(window: str = _WINDOW) -> list[dict[str, Any]]:
    """Calls, errors and duration per tool in the time window.

    Was called ``/tools`` until 2026-09-17 — and was thereby **unreachable**: the tool catalog
    (``admin_tools``) hangs on the same path and is included earlier, so it won every request.
    Monitoring showed the catalog in the "Tools" tab, and nobody noticed, because a catalog
    looks like an answer. The monitoring router deliberately has no prefix (``/stats``,
    ``/runs``, ``/logs`` …) — that is why the statistics now carry a name of their own.
    """
    return await monitoring_service.tool_stats(window)


@router.get("/routes")
async def get_route_stats(window: str = _WINDOW) -> list[dict[str, Any]]:
    return await monitoring_service.route_stats(window)


@router.get("/cost")
async def get_cost(window: str = _WINDOW) -> dict[str, Any]:
    return await monitoring_service.cost_breakdown(window)


@router.get("/autonomy")
async def get_autonomy(window: str = _WINDOW) -> dict[str, Any]:
    return await monitoring_service.autonomy_metrics(window)


@router.get("/health")
async def get_health() -> dict[str, Any]:
    return await monitoring_service.health()


@router.get("/runs")
async def list_runs(
    limit: int = 50,
    agent: str | None = None,
    status: str | None = None,
    trigger: str | None = None,
    request_id: str | None = None,
) -> list[dict[str, Any]]:
    return await monitoring_service.list_runs(
        limit=limit, agent=agent, status=status, trigger=trigger, request_id=request_id
    )


@router.get("/runs/page")
async def list_runs_paged(
    limit: int = 25,
    offset: int = 0,
    agent: str | None = None,
    status: str | None = None,
    trigger: str | None = None,
    request_id: str | None = None,
) -> dict[str, Any]:
    """Server-side paging slice of runs ({items, total}) — for a serverMode table.

    ``request_id`` narrows to the runs of one call (ADR-074) — Morfira links here with its run id.
    """
    return await monitoring_service.list_runs_page(
        limit=limit,
        offset=offset,
        agent=agent,
        status=status,
        trigger=trigger,
        request_id=request_id,
    )


@router.get("/runs/{run_id}")
async def get_run(run_id: uuid.UUID) -> dict[str, Any]:
    detail = await monitoring_service.run_detail(run_id)
    if detail is None:
        raise ApiError(404, "run_not_found", "Agent run not found.")
    return detail


@router.get("/logs")
async def list_logs(limit: int = 200) -> list[dict[str, Any]]:
    return get_recent_logs(min(limit, 1000))


@router.get("/feedback")
async def get_feedback(window: str = _WINDOW) -> dict[str, Any]:
    return await monitoring_service.feedback_summary(window)


def _csv_response(
    rows: list[dict[str, Any]], fields: list[str], filename: str
) -> StreamingResponse:
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=fields, extrasaction="ignore")
    writer.writeheader()
    for row in rows:
        writer.writerow({k: _flatten(row.get(k)) for k in fields})
    buffer.seek(0)
    return StreamingResponse(
        iter([buffer.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _flatten(value: Any) -> Any:
    if isinstance(value, list | dict):
        return json.dumps(value, ensure_ascii=False)
    return value


@router.get("/runs.csv")
async def export_runs(
    limit: int = 200,
    agent: str | None = None,
    status: str | None = None,
    trigger: str | None = None,
    request_id: str | None = None,
) -> StreamingResponse:
    rows = await monitoring_service.list_runs(
        limit=limit, agent=agent, status=status, trigger=trigger, request_id=request_id
    )
    fields = [
        "created_at",
        "agent",
        "trigger",
        "agent_path",
        "status",
        "source",
        "request_id",
        "tokens_in",
        "tokens_out",
        "duration_ms",
        "question",
        "answer",
        "error",
    ]
    return _csv_response(rows, fields, "agent_runs.csv")


@router.get("/logs.csv")
async def export_logs(limit: int = 1000) -> StreamingResponse:
    rows = get_recent_logs(min(limit, 1000))
    return _csv_response(rows, ["ts", "level", "logger", "message"], "logs.csv")


@router.get("/live")
async def live_stream(interval: float = 3.0) -> StreamingResponse:
    """SSE tail of new log entries and recent runs (poll-based, server-pushed).

    Token streaming for runs follows; this surfaces the existing ring-buffer
    logs and the latest runs without client-side polling."""
    interval = min(max(interval, 1.0), 30.0)

    async def events() -> AsyncGenerator[str, None]:
        seen_ts: str | None = None
        try:
            while True:
                logs = get_recent_logs(200)
                new_logs = [entry for entry in logs if seen_ts is None or entry["ts"] > seen_ts]
                if logs:
                    seen_ts = logs[-1]["ts"]
                runs = await monitoring_service.list_runs(limit=10)
                payload = {"logs": new_logs, "runs": runs}
                yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
                await asyncio.sleep(interval)
        except asyncio.CancelledError:  # pragma: no cover - client disconnect
            return

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/audit")
async def get_audit_trail(limit: int = 100) -> list[dict[str, Any]]:
    """Who changed what and when (audit S-14) — most recent entries first.

    A trail that nobody can read is none. Deliberately without a filter toolkit: the question after
    an incident is "what happened last", and the list is enough for that."""
    return await monitoring_service.audit_trail(limit)
