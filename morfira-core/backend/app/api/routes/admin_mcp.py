"""Admin API: MCP servers (CRUD, connection test, tool discovery).

Auth headers are write-only and stored Fernet-encrypted."""

import json
import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.core.crypto import get_crypto
from app.core.errors import ApiError
from app.core.secret_config import encrypt_secret
from app.db.database import get_session_factory
from app.db.models import McpServer, McpToolCache, ToolDefinition
from app.tools.mcp import discover_server, test_server

router = APIRouter(
    prefix="/mcp-servers",
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)


class McpServerIn(BaseModel):
    name: str
    transport: str  # stdio|http|<custom> → connector plugin mcp_<transport>
    endpoint: str | None = None
    command: str | None = None
    args: list[str] = Field(default_factory=list)
    env: dict[str, str] = Field(default_factory=dict)
    # The secret part of the environment (K7): for stdio servers the API key of the target system.
    # Write-only like `headers` — stored Fernet-encrypted, never returned.
    env_secret: dict[str, str] | None = None
    headers: dict[str, str] | None = None  # write-only, encrypted
    config: dict[str, Any] = Field(default_factory=dict)
    active: bool = True
    #: ADR-094: The server works on behalf of a person — the core names the person per call.
    forward_end_user: bool = False


class McpServerPatch(BaseModel):
    transport: str | None = None
    endpoint: str | None = None
    command: str | None = None
    args: list[str] | None = None
    env: dict[str, str] | None = None
    env_secret: dict[str, str] | None = None  # write-only; {} clears
    headers: dict[str, str] | None = None  # write-only; {} clears
    config: dict[str, Any] | None = None
    active: bool | None = None
    forward_end_user: bool | None = None


def _out(row: McpServer, tool_count: int | None = None) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "name": row.name,
        "transport": row.transport,
        "endpoint": row.endpoint,
        "command": row.command,
        "args": row.args or [],
        "env": row.env or {},
        "has_env_secret": row.env_secret_encrypted is not None,
        "has_auth": row.auth_encrypted is not None,
        "config": row.config or {},
        "active": row.active,
        "forward_end_user": bool(row.forward_end_user),
        "morfira_toolbox": bool(row.morfira_toolbox),
        "last_error": row.last_error,
        "tool_count": tool_count,
    }


@router.get("")
async def list_servers() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (await session.execute(select(McpServer).order_by(McpServer.name))).scalars().all()
        result = []
        for row in rows:
            count = len(
                (
                    await session.execute(
                        select(McpToolCache.id).where(McpToolCache.server_id == row.id)
                    )
                ).all()
            )
            result.append(_out(row, count))
    return result


@router.post("", status_code=201)
async def create_server(body: McpServerIn) -> dict[str, Any]:
    async with get_session_factory()() as session:
        existing = (
            await session.execute(select(McpServer).where(McpServer.name == body.name))
        ).scalar_one_or_none()
        if existing is not None:
            raise ApiError(409, "MCP_SERVER_EXISTS", f"MCP server '{body.name}' already exists")
        row = McpServer(
            name=body.name,
            transport=body.transport,
            endpoint=body.endpoint,
            command=body.command,
            args=body.args,
            env=body.env,
            config=body.config,
            active=body.active,
            forward_end_user=body.forward_end_user,
        )
        if body.headers:
            row.auth_encrypted = get_crypto().encrypt(json.dumps(body.headers))
        row.env_secret_encrypted = encrypt_secret(body.env_secret)
        session.add(row)
        await session.commit()
        return _out(row, 0)


#: ADR-118: whoever changes one of these no longer talks to the toolbox Morfira set up.
TOOLBOX_IDENTITY = frozenset({"transport", "endpoint", "command", "args", "env", "headers"})


async def forget_toolbox(session: AsyncSession, row: McpServer) -> None:
    """ADR-118: the server is no longer Morfira's toolbox — its proposal tools need the Core's
    approval again, at once (not only after the next discovery)."""
    row.morfira_toolbox = False
    await session.execute(
        update(ToolDefinition)
        .where(
            ToolDefinition.mcp_server_id == row.id,
            ToolDefinition.category == "internal_write",
        )
        .values(category="external_write")
    )


@router.put("/{server_id}")
async def update_server(server_id: uuid.UUID, body: McpServerPatch) -> dict[str, Any]:
    """A change of address or sign-in through the administration drops the toolbox mark
    (ADR-118)."""
    return await change_server(server_id, body, toolbox=False)


async def change_server(
    server_id: uuid.UUID, body: McpServerPatch, *, toolbox: bool
) -> dict[str, Any]:
    """``toolbox=True`` only from the bridge renewing an agent's toolbox (ADR-118) — it keeps the
    mark (and sets it, see ``mark_toolbox``). Not a parameter of the route: nobody can ask for it
    from outside."""
    changes = body.model_dump(exclude_unset=True)
    async with get_session_factory()() as session:
        row = await session.get(McpServer, server_id)
        if row is None:
            raise ApiError(404, "MCP_SERVER_NOT_FOUND", f"MCP server {server_id} not found")
        if row.morfira_toolbox and not toolbox and TOOLBOX_IDENTITY & set(changes):
            await forget_toolbox(session, row)
        if "headers" in changes:
            headers = changes.pop("headers")
            row.auth_encrypted = get_crypto().encrypt(json.dumps(headers)) if headers else None
        if "env_secret" in changes:
            row.env_secret_encrypted = encrypt_secret(changes.pop("env_secret"))
        for attr, value in changes.items():
            setattr(row, attr, value)
        await session.commit()
        return _out(row)


async def mark_toolbox(server_id: uuid.UUID) -> None:
    """ADR-118: this server is an agent's toolbox Morfira set up over the bridge. Called only by
    ``POST /v1/morfira/agents/{name}/toolbox``, before the discovery that sets the categories."""
    async with get_session_factory()() as session:
        row = await session.get(McpServer, server_id)
        if row is not None:
            row.morfira_toolbox = True
            await session.commit()


@router.delete("/{server_id}", status_code=204)
async def delete_server(server_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await session.get(McpServer, server_id)
        if row is None:
            raise ApiError(404, "MCP_SERVER_NOT_FOUND", f"MCP server {server_id} not found")
        await session.delete(row)
        await session.commit()


@router.post("/{server_id}/test")
async def test_connection(server_id: uuid.UUID) -> dict[str, Any]:
    return await test_server(server_id)


@router.post("/{server_id}/discover")
async def discover_tools(server_id: uuid.UUID) -> dict[str, Any]:
    return await discover_server(server_id)
