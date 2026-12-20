"""Task pool with status transitions (open → in_progress → done/cancelled)."""

import uuid
from datetime import UTC, datetime
from datetime import time as dt_time
from typing import Any

from sqlalchemy import func, select

from app.db.database import get_session_factory
from app.db.models import Task

STATUSES = {"open", "in_progress", "done", "cancelled"}


def _out(row: Task) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "title": row.title,
        "body": row.body,
        "status": row.status,
        "created_by": row.created_by,
        "assigned_to": row.assigned_to,
        "result": row.result,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


async def create_task(
    created_by: str, title: str, body: str = "", assigned_to: str | None = None
) -> str:
    async with get_session_factory()() as session:
        row = Task(
            title=title[:200],
            body=body,
            created_by=created_by,
            assigned_to=assigned_to or created_by,
        )
        session.add(row)
        await session.commit()
        return str(row.id)


async def list_tasks(
    assigned_to: str | None = None, status: str | None = None, limit: int = 20
) -> list[dict[str, Any]]:
    query = select(Task).order_by(Task.created_at).limit(limit)
    if assigned_to is not None:
        query = query.where(Task.assigned_to == assigned_to)
    if status is not None:
        query = query.where(Task.status == status)
    async with get_session_factory()() as session:
        rows = (await session.execute(query)).scalars().all()
    return [_out(row) for row in rows]


async def next_open_task(assigned_to: str) -> Task | None:
    async with get_session_factory()() as session:
        return (
            await session.execute(
                select(Task)
                .where(Task.assigned_to == assigned_to, Task.status == "open")
                .order_by(Task.created_at)
                .limit(1)
            )
        ).scalar_one_or_none()


async def set_status(task_id: uuid.UUID, status: str, result: str | None = None) -> bool:
    if status not in STATUSES:
        raise ValueError(f"status must be one of {sorted(STATUSES)}")
    async with get_session_factory()() as session:
        row = await session.get(Task, task_id)
        if row is None:
            return False
        row.status = status
        if result is not None:
            row.result = result[:4000]
        await session.commit()
        return True


async def update_task(
    task_id: uuid.UUID,
    *,
    status: str | None = None,
    result: str | None = None,
    body: str | None = None,
    assigned_to: str | None = None,
) -> dict[str, Any] | None:
    """Changes the given fields of a task, the rest stay (ADR-084, finding B5).

    Administration edits tasks column by column in the table and sends **one** field. Until
    here the route knew only ``status`` (required) and ``result`` — whoever changed the text or the
    responsibility got 422, and the table offered it anyway."""
    if status is not None and status not in STATUSES:
        raise ValueError(f"status must be one of {sorted(STATUSES)}")
    if assigned_to is not None and not assigned_to.strip():
        raise ValueError("assigned_to must not be empty")
    async with get_session_factory()() as session:
        row = await session.get(Task, task_id)
        if row is None:
            return None
        if status is not None:
            row.status = status
        if result is not None:
            row.result = result[:4000]
        if body is not None:
            row.body = body
        if assigned_to is not None:
            row.assigned_to = assigned_to.strip()
        await session.commit()
        await session.refresh(row)
        return _out(row)


async def created_today_by(creator: str) -> int:
    start_of_day = datetime.combine(datetime.now(UTC).date(), dt_time.min, tzinfo=UTC)
    async with get_session_factory()() as session:
        total = (
            await session.execute(
                select(func.count())
                .select_from(Task)
                .where(Task.created_by == creator, Task.created_at >= start_of_day)
            )
        ).scalar()
    return int(total or 0)


async def open_tasks_for(assigned_to: str) -> int:
    async with get_session_factory()() as session:
        total = (
            await session.execute(
                select(func.count())
                .select_from(Task)
                .where(Task.assigned_to == assigned_to, Task.status.in_(["open", "in_progress"]))
            )
        ).scalar()
    return int(total or 0)
