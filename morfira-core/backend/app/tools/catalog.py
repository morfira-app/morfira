"""Tool catalog sync: loaded tool plugins are mirrored into
tool_definitions (insert missing, refresh spec data). MCP entries are
managed by discovery (app/tools/mcp.py)."""

import logging
from typing import cast

from sqlalchemy import select

from app.db.database import get_session_factory
from app.db.models import ToolDefinition
from app.pluginkernel.contracts import ToolPlugin
from app.pluginkernel.registry import get_plugin_registry

logger = logging.getLogger(__name__)


async def sync_tool_catalog() -> int:
    """Returns the number of newly created catalog entries."""
    plugins = get_plugin_registry().named_by_type(ToolPlugin.contract_type)
    created = 0
    async with get_session_factory()() as session:
        rows = (
            (await session.execute(select(ToolDefinition).where(ToolDefinition.kind == "plugin")))
            .scalars()
            .all()
        )
        by_name = {row.name: row for row in rows}
        for plugin_name, instance in plugins:
            spec = cast(ToolPlugin, instance).spec()
            row = by_name.get(spec.name)
            if row is None:
                session.add(
                    ToolDefinition(
                        name=spec.name,
                        kind="plugin",
                        plugin=plugin_name,
                        description=spec.description,
                        parameters_schema=spec.parameters_schema,
                        default_config={},
                        active=True,
                    )
                )
                created += 1
            else:
                row.plugin = plugin_name
                row.parameters_schema = spec.parameters_schema
                if not row.description:
                    row.description = spec.description
        await session.commit()
    if created:
        logger.info("tool catalog: %d new plugin tool(s) registered", created)
    return created
