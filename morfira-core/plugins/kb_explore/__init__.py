"""First-party tool: navigate the knowledge base like a shell.

Gives an agent a file-system-style view over its knowledge so it can discover *what* exists before
searching — capable models chain `collections` → `documents` → `search` far more reliably than a
single blind semantic search. One tool, one `op`:

  - op="collections"           list the available knowledge collections
  - op="documents"  collection list the documents in a collection (title, status, uri, chunks)
  - op="search"     collection semantic search within a collection (query required)

Read-only; all access goes through the injected KnowledgeGateway — the plugin never touches
knowledge internals directly."""

from typing import Any

from app.pluginkernel.contracts import (
    ToolCategory,
    ToolContext,
    ToolPlugin,
    ToolResult,
    ToolSpec,
)


class KbExploreTool(ToolPlugin):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="kb_explore",
            description=(
                "Navigate the knowledge base: list collections, list a collection's documents, "
                "or search within a collection. Start with op='collections' to see what exists."
            ),
            parameters_schema={
                "type": "object",
                "properties": {
                    "op": {
                        "type": "string",
                        "enum": ["collections", "documents", "search"],
                        "description": "What to do",
                    },
                    "collection": {
                        "type": "string",
                        "description": "Collection name (required for 'documents' and 'search')",
                    },
                    "query": {
                        "type": "string",
                        "description": "Search query (required for 'search')",
                    },
                    "limit": {"type": "integer", "description": "Max rows / results"},
                },
                "required": ["op"],
            },
            category=ToolCategory.READ,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        if ctx.knowledge is None:
            return ToolResult(error=True, content="Knowledge gateway is not available")
        op = str(args.get("op") or "").strip()
        collection = ctx.tool_config.get("collection") or args.get("collection")

        if op == "collections":
            cols = await ctx.knowledge.list_collections()
            if not cols:
                return ToolResult(content="No collections.", data={"collections": []})
            lines = "\n".join(
                f"- {c['name']} (embedder={c.get('embedder')}, dim={c.get('dimension')})"
                for c in cols
            )
            return ToolResult(content=lines, data={"collections": cols})

        if op == "documents":
            if not collection:
                return ToolResult(error=True, content="op 'documents' requires a 'collection'")
            limit = int(args.get("limit") or 50)
            docs = await ctx.knowledge.list_documents(collection, limit)
            if not docs:
                return ToolResult(
                    content=f"No documents in '{collection}'.", data={"documents": []}
                )
            lines = "\n".join(
                f"- {d['title']} [{d.get('status')}] {d['uri']} ({d.get('chunks')} chunks)"
                for d in docs
            )
            return ToolResult(content=lines, data={"documents": docs})

        if op == "search":
            if not collection:
                return ToolResult(error=True, content="op 'search' requires a 'collection'")
            query = str(args.get("query") or "")
            try:
                result = await ctx.knowledge.search(collection, query, args.get("limit"))
            except Exception as exc:
                return ToolResult(error=True, content=f"Knowledge search failed: {exc}")
            return ToolResult(
                content=result.get("context") or "No hits.",
                data={"sources": result.get("sources", [])},
            )

        return ToolResult(
            error=True, content=f"Unknown op '{op}' (use: collections, documents, search)"
        )
