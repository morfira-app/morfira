"""First-party tool: the maintenance report of the Knowledge gardener (K9, §8 point 3).

The tool **only reads**. It supplies an agent with the findings — overdue confirmations,
named gaps, orphaned notes, possible duplicates — and the agent turns them into a
proposal via `write_note`, that is a **draft** that stays inactive until human approval.
This division of labor keeps the promise: "Results are always
proposals, never silent changes."

The findings themselves arise deterministically (`app/knowledge/gardener.py`), not in the model. The
model is responsible for what it can do: turning a finding into a usable sentence.
"""

from typing import Any

from app.pluginkernel.contracts import (
    ToolCategory,
    ToolContext,
    ToolPlugin,
    ToolResult,
    ToolSpec,
)


class KnowledgeGardeningTool(ToolPlugin):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="knowledge_gardening",
            description=(
                "Maintenance report of a knowledge collection: what has not been confirmed for a "
                "long time, where a linked note is missing, what hangs without any connection, "
                "what is duplicated, what contradicts itself or is outdated. "
                "Returns findings with reasons — you may not change anything; propose a draft "
                "via write_note instead."
            ),
            parameters_schema={
                "type": "object",
                "properties": {
                    "collection": {
                        "type": "string",
                        "description": "Collection name (omitted when preconfigured)",
                    },
                    "stale_days": {
                        "type": "integer",
                        "description": "Days without confirmation after which a note is overdue",
                    },
                },
                "required": [],
            },
            category=ToolCategory.READ,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        if ctx.knowledge is None:
            return ToolResult(error=True, content="Knowledge gateway is not available")
        collection = ctx.tool_config.get("collection") or args.get("collection")
        if not collection:
            # V4 finding: the shipped template names no
            # collection, and the model knows no names — it called the tool four times with `{}`.
            # If there is exactly one, that is the one meant; otherwise the error names the names.
            names = [str(c.get("name")) for c in await ctx.knowledge.list_collections()]
            if len(names) == 1:
                collection = names[0]
            else:
                return ToolResult(
                    error=True,
                    content=(
                        "No collection given — pass 'collection'. Available: "
                        + (", ".join(names) if names else "none")
                    ),
                )
        raw_days = args.get("stale_days") or ctx.tool_config.get("stale_days") or 90
        try:
            stale_days = int(raw_days)
        except (TypeError, ValueError):
            stale_days = 90
        try:
            report = await ctx.knowledge.gardening(str(collection), stale_days)
        except Exception as exc:
            return ToolResult(error=True, content=f"Maintenance run failed: {exc}")
        # The text is the agent input, the raw data hangs on it for tool chains.
        return ToolResult(content=report.get("text") or "Nothing to do.", data=report)
