"""MCP server administration: discovery (tool cache + catalog upsert)
and connection test."""

import logging
import re
import uuid
from typing import Any, cast

from sqlalchemy import delete, select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import McpServer, McpToolCache, ToolDefinition
from app.pluginkernel.contracts import McpConnectorPlugin
from app.pluginkernel.registry import get_plugin_registry
from app.tools.binder import server_config

logger = logging.getLogger(__name__)


def _sanitize(name: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]", "_", name)


def catalog_name(server_name: str, tool_name: str) -> str:
    return _sanitize(f"mcp_{server_name}_{tool_name}")[:100]


def _connector(server: McpServer) -> McpConnectorPlugin:
    plugin = get_plugin_registry().get(McpConnectorPlugin.contract_type, f"mcp_{server.transport}")
    if plugin is None:
        raise ApiError(
            503,
            "CONNECTOR_NOT_AVAILABLE",
            f"No MCP connector plugin for transport '{server.transport}' (mcp_{server.transport})",
        )
    return cast(McpConnectorPlugin, plugin)


async def _load_server(server_id: uuid.UUID) -> McpServer:
    async with get_session_factory()() as session:
        server = await session.get(McpServer, server_id)
    if server is None:
        raise ApiError(404, "MCP_SERVER_NOT_FOUND", f"MCP server {server_id} not found")
    return server


async def _set_last_error(server_id: uuid.UUID, error: str | None) -> None:
    async with get_session_factory()() as session:
        server = await session.get(McpServer, server_id)
        if server is not None:
            server.last_error = error
            await session.commit()


async def test_server(server_id: uuid.UUID) -> dict[str, Any]:
    server = await _load_server(server_id)
    connector = _connector(server)
    try:
        tools = await connector.list_tools(server_config(server))
    except Exception as exc:
        await _set_last_error(server_id, str(exc)[:500])
        return {"ok": False, "error": str(exc)[:200]}
    await _set_last_error(server_id, None)
    return {"ok": True, "tools": len(tools)}


async def discover_server(server_id: uuid.UUID) -> dict[str, Any]:
    """Refresh the tool cache and upsert catalog entries for a server."""
    server = await _load_server(server_id)
    connector = _connector(server)
    try:
        tools = await connector.list_tools(server_config(server))
    except Exception as exc:
        await _set_last_error(server_id, str(exc)[:500])
        raise ApiError(502, "MCP_DISCOVERY_FAILED", f"Discovery failed: {str(exc)[:200]}") from None

    names: list[str] = []
    async with get_session_factory()() as session:
        await session.execute(delete(McpToolCache).where(McpToolCache.server_id == server.id))
        existing = {
            row.name: row
            for row in (
                (
                    await session.execute(
                        select(ToolDefinition).where(ToolDefinition.mcp_server_id == server.id)
                    )
                )
                .scalars()
                .all()
            )
        }
        for tool in tools:
            session.add(
                McpToolCache(
                    server_id=server.id,
                    name=tool.name,
                    description=tool.description,
                    input_schema=tool.input_schema,
                )
            )
            name = catalog_name(server.name, tool.name)
            names.append(name)
            row = existing.pop(name, None)
            # Fail-closed: without an explicit `readOnlyHint` an MCP tool counts as writing
            # and thereby as requiring approval (audit S-07). ADR-104: a tool that only creates a
            # proposal for approval needs no second approval in the core — the core
            # believes that only of a server acting on behalf (Morfira), never of a foreign one.
            # ADR-118: … or of an agent's toolbox that Morfira itself set up over the bridge.
            morfira = bool(server.forward_end_user or server.morfira_toolbox)
            if tool.read_only:
                category = "read"
            elif tool.proposes_only and morfira:
                category = "internal_write"
            else:
                category = "external_write"
            # ADR-105: a read-only catalog of a server acting on behalf does not taint (H9) —
            # nor does the confirmation of a proposal tool: it is Morfira's own answer to
            # what the model submitted, not foreign text (addendum H12; ADR-118 for the toolbox).
            clean = bool(
                (server.forward_end_user and tool.read_only and tool.catalog_only)
                or (morfira and tool.proposes_only)
            )
            if row is None:
                session.add(
                    ToolDefinition(
                        name=name,
                        kind="mcp",
                        category=category,
                        mcp_server_id=server.id,
                        mcp_tool=tool.name,
                        description=tool.description,
                        parameters_schema=tool.input_schema,
                        clean_result=clean,
                        active=True,
                    )
                )
            else:
                row.mcp_tool = tool.name
                row.description = tool.description
                row.parameters_schema = tool.input_schema
                row.category = category
                row.clean_result = clean
        # Remove catalog entries for tools the server no longer offers.
        for stale in existing.values():
            await session.delete(stale)
        db_server = await session.get(McpServer, server.id)
        if db_server is not None:
            db_server.last_error = None
        await session.commit()
    return {"discovered": len(tools), "tools": names}
