"""First-party tool: semantic search in a knowledge collection.

The collection can be pinned via tool config ({"collection": "docs"}) or
passed as an argument by the LLM."""

from typing import Any

from app.pluginkernel.contracts import (
    ToolCategory,
    ToolContext,
    ToolPlugin,
    ToolResult,
    ToolSpec,
)


class KnowledgeSearchTool(ToolPlugin):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="knowledge_search",
            description=(
                "Semantic search in the knowledge base. Returns relevant text "
                "passages with their sources."
            ),
            parameters_schema={
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Search query"},
                    "collection": {
                        "type": "string",
                        "description": "Collection name (omit if preconfigured)",
                    },
                    "top_k": {"type": "integer", "description": "Number of results"},
                    "folder": {
                        "type": "string",
                        "description": (
                            "Restrict the answer to this folder and everything below it, "
                            "e.g. 'Personal/Formulare'"
                        ),
                    },
                    "tags": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": (
                            "Restrict the answer to documents carrying any of these tags"
                        ),
                    },
                    "anchor": {
                        "type": "string",
                        "description": (
                            "Restrict the answer to knowledge anchored at data in Morfira, "
                            "e.g. 'app:dach/auftraege' (a table) or 'app:dach' (an app)"
                        ),
                    },
                },
                "required": ["query"],
            },
            category=ToolCategory.READ,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        if ctx.knowledge is None:
            return ToolResult(error=True, content="Knowledge gateway is not available")
        collection = ctx.tool_config.get("collection") or args.get("collection")
        if not collection:
            return ToolResult(
                error=True, content="No collection specified (configure or pass 'collection')"
            )
        query = str(args.get("query") or "")
        top_k = args.get("top_k") or ctx.tool_config.get("top_k")
        # Config wins over the model's argument: a setup pinned to "Personalwissen" must stay
        # pinned, no matter what the model asks for.
        folder = ctx.tool_config.get("folder") or args.get("folder")
        raw_tags = ctx.tool_config.get("tags") or args.get("tags")
        tags = [str(tag) for tag in raw_tags] if isinstance(raw_tags, list) else None
        properties = _properties(ctx.tool_config.get("properties"), args.get("anchor"))
        try:
            result = await ctx.knowledge.search(
                collection, query, top_k, folder, tags, properties or None
            )
        except Exception as exc:
            return ToolResult(error=True, content=f"Knowledge search failed: {exc}")
        context = result.get("context") or "No hits."
        return ToolResult(content=context, data={"sources": result.get("sources", [])})


def _properties(preset: Any, anchor: Any) -> dict[str, str]:
    """Properties filter (K11) from configuration and model argument.

    As with the folder, the configuration wins: an agent that is set up for the table "Aufträge"
    (`{"properties": {"data_ref": "app:dach/auftraege"}}`) stays there, whatever
    the model names as `anchor` (knowledge expansion M4, ADR-063)."""
    out = (
        {str(key): str(value) for key, value in preset.items() if str(value).strip()}
        if isinstance(preset, dict)
        else {}
    )
    if isinstance(anchor, str) and anchor.strip() and "data_ref" not in out:
        out["data_ref"] = anchor.strip()
    return out
