"""Admin API: named prompt templates (reusable building blocks) + the
variable catalog (ADR-012). Templates are referenced from setup/agent prompts
via ``{{> name}}`` and rendered through the template engine."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import PromptTemplate
from app.gateway.resolver import get_setup_resolver
from app.prompts import get_prompt_template_service, render, variable_catalog
from app.prompts.engine import TemplateContext
from app.prompts.versioning import (
    get_version,
    list_versions,
    restore_version,
    snapshot_version,
)

router = APIRouter(
    prefix="/prompt-templates",
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)

_NAME_RE = r"^[a-zA-Z_][a-zA-Z0-9_.]*$"


class TemplateIn(BaseModel):
    name: str = Field(pattern=_NAME_RE, max_length=100)
    description: str = Field(default="", max_length=255)
    body: str = ""
    active: bool = True


class TemplatePatch(BaseModel):
    description: str | None = Field(default=None, max_length=255)
    body: str | None = None
    active: bool | None = None


class PreviewIn(BaseModel):
    text: str
    variables: dict[str, str] = Field(default_factory=dict)


def _serialize(row: PromptTemplate) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "name": row.name,
        "description": row.description,
        "body": row.body,
        "active": row.active,
    }


async def _reload_templates() -> None:
    await get_prompt_template_service().load()


@router.get("/variables")
async def list_variables() -> list[dict[str, str]]:
    """The variable catalog available in every prompt."""
    return variable_catalog()


@router.post("/preview")
async def preview(body: PreviewIn) -> dict[str, str]:
    """Render arbitrary template text with the named-template cache + the given
    ad-hoc variables (live preview for the editor)."""
    ctx = TemplateContext(variables=body.variables)
    rendered = render(body.text, ctx, get_prompt_template_service().templates())
    return {"rendered": rendered}


@router.get("")
async def list_templates() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (
            (await session.execute(select(PromptTemplate).order_by(PromptTemplate.name)))
            .scalars()
            .all()
        )
    return [_serialize(row) for row in rows]


@router.post("", status_code=201)
async def create_template(body: TemplateIn) -> dict[str, Any]:
    async with get_session_factory()() as session:
        existing = (
            await session.execute(select(PromptTemplate).where(PromptTemplate.name == body.name))
        ).scalar_one_or_none()
        if existing is not None:
            raise ApiError(409, "TEMPLATE_EXISTS", f"Template '{body.name}' already exists")
        row = PromptTemplate(
            name=body.name, description=body.description, body=body.body, active=body.active
        )
        session.add(row)
        await session.flush()
        await snapshot_version(session, row)  # initial version 1
        serialized = _serialize(row)
        await session.commit()
    await _reload_templates()
    get_setup_resolver().invalidate()
    return serialized


@router.put("/{template_id}")
async def update_template(template_id: uuid.UUID, body: TemplatePatch) -> dict[str, Any]:
    changes = body.model_dump(exclude_unset=True)
    async with get_session_factory()() as session:
        row = await session.get(PromptTemplate, template_id)
        if row is None:
            raise ApiError(404, "TEMPLATE_NOT_FOUND", f"Template {template_id} not found")
        for attr in ("description", "body", "active"):
            if attr in changes:
                setattr(row, attr, changes[attr])
        await session.flush()
        await snapshot_version(session, row)  # snapshot the new state
        serialized = _serialize(row)
        await session.commit()
    await _reload_templates()
    get_setup_resolver().invalidate()
    return serialized


@router.get("/{template_id}/versions")
async def get_versions(template_id: uuid.UUID) -> list[dict[str, Any]]:
    """Version history of a template, newest first."""
    return await list_versions(template_id)


@router.get("/{template_id}/versions/{version}")
async def get_version_snapshot(template_id: uuid.UUID, version: int) -> dict[str, Any]:
    """One version's content — for a diff-before-restore."""
    snapshot = await get_version(template_id, version)
    if snapshot is None:
        raise ApiError(404, "VERSION_NOT_FOUND", f"Version {version} not found")
    return {"version": version, "snapshot": snapshot}


@router.post("/{template_id}/versions/{version}/restore")
async def restore(template_id: uuid.UUID, version: int) -> dict[str, Any]:
    """Set the template back to a prior version (itself recorded as a new version)."""
    result = await restore_version(template_id, version)
    await _reload_templates()
    get_setup_resolver().invalidate()
    return result


@router.delete("/{template_id}", status_code=204)
async def delete_template(template_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await session.get(PromptTemplate, template_id)
        if row is None:
            raise ApiError(404, "TEMPLATE_NOT_FOUND", f"Template {template_id} not found")
        await session.delete(row)
        await session.commit()
    await _reload_templates()
    get_setup_resolver().invalidate()
