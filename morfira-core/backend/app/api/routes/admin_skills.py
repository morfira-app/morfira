"""Admin API: skills (prompt items, examples, tool refs) with config
versioning (snapshot per save, restore endpoint)."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Skill, SkillItem
from app.db.versioning import get_snapshot, list_versions, purge_snapshots, write_snapshot
from app.gateway.resolver import get_setup_resolver

ITEM_TYPES = {"prompt", "example", "tool_ref"}

router = APIRouter(
    prefix="/skills",
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)


class SkillItemIn(BaseModel):
    type: str
    content: str
    order_index: int = 0


class SkillIn(BaseModel):
    name: str
    description: str = ""
    items: list[SkillItemIn] = Field(default_factory=list)
    active: bool = True


class SkillPatch(BaseModel):
    description: str | None = None
    items: list[SkillItemIn] | None = None
    active: bool | None = None


def _validate_items(items: list[SkillItemIn] | None) -> None:
    for item in items or []:
        if item.type not in ITEM_TYPES:
            raise ApiError(
                400, "INVALID_ITEM_TYPE", f"item type must be one of {sorted(ITEM_TYPES)}"
            )


async def _serialize(session: AsyncSession, skill: Skill) -> dict[str, Any]:
    items = (
        (
            await session.execute(
                select(SkillItem)
                .where(SkillItem.skill_id == skill.id)
                .order_by(SkillItem.order_index)
            )
        )
        .scalars()
        .all()
    )
    return {
        "id": str(skill.id),
        "name": skill.name,
        "description": skill.description,
        "active": skill.active,
        "items": [
            {"type": i.type, "content": i.content, "order_index": i.order_index} for i in items
        ],
    }


def _snapshot_of(serialized: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in serialized.items() if key != "id"}


async def _replace_items(
    session: AsyncSession, skill: Skill, items: list[SkillItemIn] | None
) -> None:
    if items is None:
        return
    for row in (
        (await session.execute(select(SkillItem).where(SkillItem.skill_id == skill.id)))
        .scalars()
        .all()
    ):
        await session.delete(row)
    for item in items:
        session.add(
            SkillItem(
                skill_id=skill.id,
                type=item.type,
                content=item.content,
                order_index=item.order_index,
            )
        )


@router.get("")
async def list_skills() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (await session.execute(select(Skill).order_by(Skill.name))).scalars().all()
        return [await _serialize(session, row) for row in rows]


@router.post("", status_code=201)
async def create_skill(body: SkillIn) -> dict[str, Any]:
    _validate_items(body.items)
    async with get_session_factory()() as session:
        existing = (
            await session.execute(select(Skill).where(Skill.name == body.name))
        ).scalar_one_or_none()
        if existing is not None:
            raise ApiError(409, "SKILL_EXISTS", f"Skill '{body.name}' already exists")
        skill = Skill(name=body.name, description=body.description, active=body.active)
        session.add(skill)
        await session.flush()
        await _replace_items(session, skill, body.items)
        await session.flush()
        serialized = await _serialize(session, skill)
        await write_snapshot(session, "skill", skill.id, _snapshot_of(serialized), "api")
        await session.commit()
    get_setup_resolver().invalidate()
    return serialized


@router.put("/{skill_id}")
async def update_skill(skill_id: uuid.UUID, body: SkillPatch) -> dict[str, Any]:
    _validate_items(body.items)
    changes = body.model_dump(exclude_unset=True)
    async with get_session_factory()() as session:
        skill = await session.get(Skill, skill_id)
        if skill is None:
            raise ApiError(404, "SKILL_NOT_FOUND", f"Skill {skill_id} not found")
        for attr in ("description", "active"):
            if attr in changes:
                setattr(skill, attr, changes[attr])
        await _replace_items(session, skill, body.items)
        await session.flush()
        serialized = await _serialize(session, skill)
        await write_snapshot(session, "skill", skill.id, _snapshot_of(serialized), "api")
        await session.commit()
    get_setup_resolver().invalidate()
    return serialized


@router.delete("/{skill_id}", status_code=204)
async def delete_skill(skill_id: uuid.UUID) -> None:
    """Deleting a skill takes its version history with it — the snapshots hold the full text of
    every past prompt item and hang in the shared version store without a foreign key, so nothing
    else would ever clean them up."""
    async with get_session_factory()() as session:
        skill = await session.get(Skill, skill_id)
        if skill is None:
            raise ApiError(404, "SKILL_NOT_FOUND", f"Skill {skill_id} not found")
        await purge_snapshots(session, "skill", skill_id)
        await session.delete(skill)
        await session.commit()
    get_setup_resolver().invalidate()


@router.get("/{skill_id}/versions")
async def list_skill_versions(skill_id: uuid.UUID) -> list[dict[str, Any]]:
    return await list_versions("skill", skill_id)


@router.get("/{skill_id}/versions/{version}")
async def get_skill_version(skill_id: uuid.UUID, version: int) -> dict[str, Any]:
    """One version's snapshot — for a diff-before-restore."""
    snapshot = await get_snapshot("skill", skill_id, version)
    if snapshot is None:
        raise ApiError(404, "VERSION_NOT_FOUND", f"Version {version} not found")
    return {"version": version, "snapshot": snapshot}


@router.post("/{skill_id}/versions/{version}/restore")
async def restore_skill_version(skill_id: uuid.UUID, version: int) -> dict[str, Any]:
    snapshot = await get_snapshot("skill", skill_id, version)
    if snapshot is None:
        raise ApiError(404, "VERSION_NOT_FOUND", f"Version {version} not found")
    async with get_session_factory()() as session:
        skill = await session.get(Skill, skill_id)
        if skill is None:
            raise ApiError(404, "SKILL_NOT_FOUND", f"Skill {skill_id} not found")
        skill.description = snapshot.get("description", "")
        skill.active = snapshot.get("active", True)
        items = [SkillItemIn(**item) for item in snapshot.get("items", [])]
        await _replace_items(session, skill, items)
        await session.flush()
        serialized = await _serialize(session, skill)
        await write_snapshot(
            session, "skill", skill.id, _snapshot_of(serialized), f"restore:v{version}"
        )
        await session.commit()
    get_setup_resolver().invalidate()
    return serialized
