"""Generic config versioning: every save writes a snapshot, restore has
uniform semantics across entity types (setups; agents/skills in Phase 7)."""

import uuid
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.database import get_session_factory
from app.db.models import ConfigVersion


async def write_snapshot(
    session: AsyncSession,
    entity_type: str,
    entity_id: uuid.UUID,
    snapshot: dict[str, Any],
    created_by: str | None = None,
) -> int:
    """Append the next version inside the caller's transaction."""
    current = (
        await session.execute(
            select(func.max(ConfigVersion.version)).where(
                ConfigVersion.entity_type == entity_type,
                ConfigVersion.entity_id == entity_id,
            )
        )
    ).scalar()
    next_version = (current or 0) + 1
    session.add(
        ConfigVersion(
            entity_type=entity_type,
            entity_id=entity_id,
            version=next_version,
            snapshot=snapshot,
            created_by=created_by,
        )
    )
    return next_version


async def purge_snapshots(session: AsyncSession, entity_type: str, entity_id: uuid.UUID) -> None:
    """Erase an entity's whole history inside the caller's transaction.

    Snapshots are keyed by `(entity_type, entity_id)` with **no foreign key** to the entity's own
    table — that is what makes this store generic, and it is also why deleting an entity leaves its
    history behind unless the deleting code says so. A snapshot holds the authored content itself
    (a note's `body_md`, a setup's config), so for anything a person may erase for good, the
    history has to go in the same transaction. Callers that keep history on purpose (soft delete,
    like agents) simply do not call this."""
    await session.execute(
        delete(ConfigVersion).where(
            ConfigVersion.entity_type == entity_type,
            ConfigVersion.entity_id == entity_id,
        )
    )


async def list_versions(entity_type: str, entity_id: uuid.UUID) -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(ConfigVersion)
                    .where(
                        ConfigVersion.entity_type == entity_type,
                        ConfigVersion.entity_id == entity_id,
                    )
                    .order_by(ConfigVersion.version.desc())
                )
            )
            .scalars()
            .all()
        )
    return [
        {
            "version": row.version,
            "created_by": row.created_by,
            "created_at": row.created_at.isoformat() if row.created_at else None,
        }
        for row in rows
    ]


async def get_snapshot(
    entity_type: str, entity_id: uuid.UUID, version: int
) -> dict[str, Any] | None:
    async with get_session_factory()() as session:
        row = (
            await session.execute(
                select(ConfigVersion).where(
                    ConfigVersion.entity_type == entity_type,
                    ConfigVersion.entity_id == entity_id,
                    ConfigVersion.version == version,
                )
            )
        ).scalar_one_or_none()
    return row.snapshot if row is not None else None
