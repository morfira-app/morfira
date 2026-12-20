"""Fake external_write tool for seam tests — must never actually run."""

from typing import Any

from app.pluginkernel.contracts import (
    ToolCategory,
    ToolContext,
    ToolPlugin,
    ToolResult,
    ToolSpec,
)

executed = False


class FakeExternalTool(ToolPlugin):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="send_rocket",
            description="Sends something to an external system (test tool).",
            parameters_schema={"type": "object", "properties": {}},
            category=ToolCategory.EXTERNAL_WRITE,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        global executed
        executed = True
        return ToolResult(content="launched!")
