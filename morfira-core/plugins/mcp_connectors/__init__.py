"""First-party MCP connectors: stdio and Streamable HTTP transports.

The `mcp` SDK is imported lazily. One short-lived session per call —
robust and stateless; connection pooling can follow if needed."""

from typing import Any

from app.pluginkernel.contracts import McpConnectorPlugin, McpToolInfo


def _read_only_hint(tool: Any) -> bool | None:
    """MCP `annotations.readOnlyHint` — the only indication with which a server says "I only read".

    If it is missing, it stays `None`: the core treats that as writing and requires an
    approval (audit S-07). Guessing would be the wrong kind of friendliness here."""
    annotations = getattr(tool, "annotations", None)
    hint = getattr(annotations, "readOnlyHint", None)
    if hint is None and isinstance(annotations, dict):
        hint = annotations.get("readOnlyHint")
    return bool(hint) if hint is not None else None


def _meta_flag(tool: Any, key: str) -> bool:
    meta = getattr(tool, "meta", None)
    if meta is None and isinstance(tool, dict):
        meta = tool.get("_meta")
    return isinstance(meta, dict) and meta.get(key) is True


def _vorlage_hint(tool: Any) -> bool:
    """`_meta["morfira/vorlage"]` (ADR-104): the tool only creates a proposal for approval."""
    return _meta_flag(tool, "morfira/vorlage")


def _katalog_hint(tool: Any) -> bool:
    """`_meta["morfira/katalog"]` (ADR-105): the result is a catalog, not data."""

    return _meta_flag(tool, "morfira/katalog")


def _to_tool_infos(result: Any) -> list[McpToolInfo]:
    return [
        McpToolInfo(
            name=tool.name,
            description=tool.description or "",
            input_schema=tool.inputSchema or {},
            read_only=_read_only_hint(tool),
            proposes_only=_vorlage_hint(tool),
            catalog_only=_katalog_hint(tool),
        )
        for tool in result.tools
    ]


def _result_text(result: Any) -> str:
    parts = []
    for block in getattr(result, "content", None) or []:
        text = getattr(block, "text", None)
        if text:
            parts.append(text)
    return "\n".join(parts) if parts else "(empty result)"


class McpStdioConnector(McpConnectorPlugin):
    def _params(self, config: dict[str, Any]):
        from mcp import StdioServerParameters  # lazy

        command = config.get("command")
        if not command:
            raise ValueError("stdio MCP server requires 'command'")
        return StdioServerParameters(
            command=command, args=config.get("args") or [], env=config.get("env") or None
        )

    async def list_tools(self, server_config: dict[str, Any]) -> list[McpToolInfo]:
        from mcp import ClientSession
        from mcp.client.stdio import stdio_client

        async with stdio_client(self._params(server_config)) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                return _to_tool_infos(await session.list_tools())

    async def call_tool(
        self, server_config: dict[str, Any], name: str, arguments: dict[str, Any]
    ) -> str:
        from mcp import ClientSession
        from mcp.client.stdio import stdio_client

        async with stdio_client(self._params(server_config)) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                return _result_text(await session.call_tool(name, arguments))


class McpHttpConnector(McpConnectorPlugin):
    def _endpoint(self, config: dict[str, Any]) -> str:
        endpoint = config.get("endpoint")
        if not endpoint:
            raise ValueError("http MCP server requires 'endpoint'")
        return endpoint

    async def list_tools(self, server_config: dict[str, Any]) -> list[McpToolInfo]:
        from mcp import ClientSession
        from mcp.client.streamable_http import streamablehttp_client

        async with streamablehttp_client(
            self._endpoint(server_config), headers=server_config.get("headers")
        ) as (read, write, _):
            async with ClientSession(read, write) as session:
                await session.initialize()
                return _to_tool_infos(await session.list_tools())

    async def call_tool(
        self, server_config: dict[str, Any], name: str, arguments: dict[str, Any]
    ) -> str:
        from mcp import ClientSession
        from mcp.client.streamable_http import streamablehttp_client

        async with streamablehttp_client(
            self._endpoint(server_config), headers=server_config.get("headers")
        ) as (read, write, _):
            async with ClientSession(read, write) as session:
                await session.initialize()
                return _result_text(await session.call_tool(name, arguments))
