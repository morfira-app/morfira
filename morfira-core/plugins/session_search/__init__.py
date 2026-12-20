"""First-party tool: search the chat history (keyword-based v1;
semantic session search follows with history embeddings)."""

from typing import Any

from app.pluginkernel.contracts import (
    ToolCategory,
    ToolContext,
    ToolPlugin,
    ToolResult,
    ToolSpec,
)


class SessionSearchTool(ToolPlugin):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="session_search",
            description="Search previous chat sessions for a keyword or phrase.",
            parameters_schema={
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Keyword or phrase"},
                    "limit": {"type": "integer", "description": "Max results (default 5)"},
                },
                "required": ["query"],
            },
            category=ToolCategory.READ,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        if ctx.knowledge is None:
            return ToolResult(error=True, content="Knowledge gateway is not available")
        query = str(args.get("query") or "")
        limit = int(args.get("limit") or 5)
        rows = await ctx.knowledge.search_sessions(query, limit)
        if not rows:
            return ToolResult(content="No matching chat messages found.")
        lines = [f"[{row['session_id']}] {row['role']}: {row['content']}" for row in rows]
        return ToolResult(content="\n".join(lines), data={"count": len(rows)})
