"""Admin API: tool catalog (plugin tools synced, MCP tools discovered)."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import ToolDefinition
from app.pluginkernel.contracts import ToolCategory
from app.pluginkernel.registry import get_plugin_registry
from app.tools import categories
from app.tools.catalog import sync_tool_catalog

router = APIRouter(
    prefix="/tools",
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)


class ToolPatch(BaseModel):
    description: str | None = None
    default_config: dict[str, Any] | None = None
    active: bool | None = None
    #: ADR-085: tighten the category (``null`` takes the tightening back) — never loosen.
    category_override: str | None = None


def _declared(row: ToolDefinition) -> ToolCategory | None:
    """The declared category: MCP from the catalog (writing if not stated), plugin from the
    spec — ``None`` if the plugin is not loaded (then there is nothing to bind)."""
    if row.kind == "mcp":
        return categories.mcp_declared(row.category)
    plugin = get_plugin_registry().get_tool(row.plugin or "")
    return plugin.spec().category if plugin is not None else None


def _out(row: ToolDefinition) -> dict[str, Any]:
    declared = _declared(row)
    override = categories.parse(row.category_override, declared) if declared else None
    effective = categories.stricter(declared, override) if declared else None
    return {
        "id": str(row.id),
        "name": row.name,
        "kind": row.kind,
        "plugin": row.plugin,
        "mcp_server_id": str(row.mcp_server_id) if row.mcp_server_id else None,
        "mcp_tool": row.mcp_tool,
        "description": row.description,
        "parameters_schema": row.parameters_schema or {},
        "default_config": row.default_config or {},
        "active": row.active,
        "declared_category": declared.value if declared else None,
        "category_override": row.category_override,
        # ADR-105: the result does not taint (a server's catalog on behalf of someone) — for
        # oversight.
        "clean_result": bool(row.clean_result),
        # What applies when binding — `external_write` means: runs only with a human's approval.
        "category": effective.value if effective else None,
        "requires_approval": effective == ToolCategory.EXTERNAL_WRITE,
    }


@router.get("")
async def list_tools() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (
            (await session.execute(select(ToolDefinition).order_by(ToolDefinition.name)))
            .scalars()
            .all()
        )
    return [_out(row) for row in rows]


@router.post("/sync")
async def sync_catalog() -> dict[str, int]:
    return {"created": await sync_tool_catalog()}


@router.put("/{tool_id}")
async def update_tool(tool_id: uuid.UUID, body: ToolPatch) -> dict[str, Any]:
    async with get_session_factory()() as session:
        row = await session.get(ToolDefinition, tool_id)
        if row is None:
            raise ApiError(404, "TOOL_NOT_FOUND", f"Tool {tool_id} not found")
        changes = body.model_dump(exclude_unset=True)
        if changes.get("category_override") == "":
            changes["category_override"] = None  # empty selection = take the tightening back
        if changes.get("category_override") is not None:
            _check_override(row, changes["category_override"])
        for attr, value in changes.items():
            setattr(row, attr, value)
        await session.commit()
        return _out(row)


def _check_override(row: ToolDefinition, value: str) -> None:
    if value not in categories.CATEGORIES:
        raise ApiError(
            400, "INVALID_CATEGORY", f"category_override must be one of {categories.CATEGORIES}"
        )
    declared = _declared(row)
    if declared is not None and categories.is_loosening(declared, ToolCategory(value)):
        raise ApiError(
            400,
            "CATEGORY_LOOSENING",
            f"The category can only be tightened: declared is '{declared.value}'",
        )
