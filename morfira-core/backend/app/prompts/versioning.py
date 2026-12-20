"""Versioning for named prompt templates: every save snapshots the resulting state, so prompt
edits are auditable and any prior version can be restored — the prompt half of the LLMOps loop."""

import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import PromptTemplate, PromptTemplateVersion


async def snapshot_version(session: AsyncSession, template: PromptTemplate) -> int:
    """Append a snapshot of the template's current state within the caller's transaction.

    Returns the new (monotonic, 1-based) version number. The caller commits."""
    current_max = (
        await session.execute(
            select(func.max(PromptTemplateVersion.version)).where(
                PromptTemplateVersion.template_id == template.id
            )
        )
    ).scalar()
    version = (current_max or 0) + 1
    session.add(
        PromptTemplateVersion(
            template_id=template.id,
            version=version,
            description=template.description,
            body=template.body,
        )
    )
    return version


def _version_out(row: PromptTemplateVersion) -> dict[str, Any]:
    return {
        "version": row.version,
        "description": row.description,
        "body": row.body,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


async def list_versions(template_id: uuid.UUID) -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        if await session.get(PromptTemplate, template_id) is None:
            raise ApiError(404, "TEMPLATE_NOT_FOUND", f"Template {template_id} not found")
        rows = (
            (
                await session.execute(
                    select(PromptTemplateVersion)
                    .where(PromptTemplateVersion.template_id == template_id)
                    .order_by(PromptTemplateVersion.version.desc())
                )
            )
            .scalars()
            .all()
        )
        return [_version_out(row) for row in rows]


async def get_version(template_id: uuid.UUID, version: int) -> dict[str, Any] | None:
    """A single prior version's content ({description, body}) — for a diff-before-restore.

    Returns ``None`` when the version does not exist."""
    async with get_session_factory()() as session:
        row = (
            await session.execute(
                select(PromptTemplateVersion).where(
                    PromptTemplateVersion.template_id == template_id,
                    PromptTemplateVersion.version == version,
                )
            )
        ).scalar_one_or_none()
        if row is None:
            return None
        return {"description": row.description, "body": row.body}


async def restore_version(template_id: uuid.UUID, version: int) -> dict[str, Any]:
    """Set the template back to a prior version's content and snapshot the restored state."""
    async with get_session_factory()() as session:
        template = await session.get(PromptTemplate, template_id)
        if template is None:
            raise ApiError(404, "TEMPLATE_NOT_FOUND", f"Template {template_id} not found")
        snapshot = (
            await session.execute(
                select(PromptTemplateVersion).where(
                    PromptTemplateVersion.template_id == template_id,
                    PromptTemplateVersion.version == version,
                )
            )
        ).scalar_one_or_none()
        if snapshot is None:
            raise ApiError(404, "VERSION_NOT_FOUND", f"Version {version} not found")
        template.description = snapshot.description
        template.body = snapshot.body
        await snapshot_version(session, template)  # the restored state becomes a new version
        result = {
            "id": str(template.id),
            "name": template.name,
            "description": template.description,
            "body": template.body,
            "active": template.active,
        }
        await session.commit()
        return result
