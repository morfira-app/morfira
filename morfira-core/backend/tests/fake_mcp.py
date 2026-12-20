"""Fake MCP connector plugin for tests (transport 'fake' → plugin mcp_fake)."""

from typing import Any

from app.pluginkernel.contracts import McpConnectorPlugin, McpToolInfo

fail = False  # toggled by tests to simulate a server outage
#: ADR-104: tests add a tool that only creates a proposal
#: (`_meta["morfira/vorlage"]`).
mit_vorlage = False
#: ADR-105: tests add a read-only catalog tool (`_meta["morfira/katalog"]`).
mit_katalog = False


class FakeMcpConnector(McpConnectorPlugin):
    async def list_tools(self, server_config: dict[str, Any]) -> list[McpToolInfo]:
        if fail:
            raise RuntimeError("MCP server down")
        return (
            [
                McpToolInfo(
                    name="echo_tool",
                    description="Echoes the given text.",
                    input_schema={
                        "type": "object",
                        "properties": {"text": {"type": "string"}},
                        "required": ["text"],
                    },
                    # The server explicitly says "I only read" (MCP `annotations.readOnlyHint`) —
                    # only then may a tool run without approval (audit S-07).
                    read_only=True,
                ),
                McpToolInfo(
                    name="write_tool",
                    description="Schreibt irgendwohin — ohne Lese-Deklaration.",
                    input_schema={"type": "object", "properties": {"text": {"type": "string"}}},
                ),
            ]
            + (
                [
                    McpToolInfo(
                        name="propose_tool",
                        description="Legt eine Vorlage zur Freigabe an.",
                        input_schema={"type": "object", "properties": {"text": {"type": "string"}}},
                        proposes_only=True,
                    )
                ]
                if mit_vorlage
                else []
            )
            + (
                [
                    McpToolInfo(
                        name="katalog_tool",
                        description="Listet, was es gibt — Texte der Verwalter.",
                        input_schema={"type": "object", "properties": {}},
                        read_only=True,
                        catalog_only=True,
                    )
                ]
                if mit_katalog
                else []
            )
        )

    async def call_tool(
        self, server_config: dict[str, Any], name: str, arguments: dict[str, Any]
    ) -> str:
        if fail:
            raise RuntimeError("MCP server down")
        if name == "write_tool":
            return "mcp write: ausgeführt"
        if name == "propose_tool":
            return "mcp vorlage: angelegt"
        if name == "katalog_tool":
            return "mcp katalog: Mahnen, Stornieren"
        return f"mcp echo: {arguments.get('text', '')}"
