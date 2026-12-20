"""Agentic RAG: a core-bound knowledge-search tool scoped to the agent's collections (ADR-008).

Unlike one-shot ``pre_search``, this lets the agent retrieve *iteratively* — refine the query and
search again — and returns numbered passages plus a deduplicated source list, so answers can cite
[n]. ACL is enforced via the request principal (``retrieve`` falls back to ``current_principal``).
Opt-in via ``agent_retrieval_tool``; only bound when the agent has collections assigned."""

from typing import Any

from app.agents.registry import ResolvedAgent
from app.core.errors import ApiError
from app.knowledge.retriever import retrieve
from app.pluginkernel.contracts import ToolCategory, ToolResult
from app.tools.binder import BoundTool


def make_retrieval_tool(agent: ResolvedAgent) -> BoundTool:
    async def run(args: dict[str, Any]) -> ToolResult:
        query = str(args.get("query") or "").strip()
        if not query:
            return ToolResult(error=True, content="query is required")
        top_k: int | None = None
        if args.get("top_k") is not None:
            try:
                top_k = int(args["top_k"])
            except (TypeError, ValueError):
                top_k = None

        passages: list[str] = []
        sources: list[dict[str, Any]] = []
        for collection in agent.collections:
            try:
                result = await retrieve(collection, query, top_k)
            except ApiError:
                continue  # a missing/broken collection should not fail the whole search
            if result.context:
                passages.append(result.context)
            sources.extend(result.sources)

        if not passages:
            return ToolResult(content="No relevant passages found.")
        content = "\n\n".join(passages)
        seen: list[tuple[Any, Any]] = []
        citations: list[str] = []
        for src in sources:
            key = (src.get("title"), src.get("uri"))
            if key in seen:
                continue
            seen.append(key)
            citations.append(f"- {src.get('title')} ({src.get('uri')})")
        if citations:
            content += "\n\nSources:\n" + "\n".join(citations)
        return ToolResult(content=content)

    return BoundTool(
        name="search_knowledge",
        description=(
            "Search the agent's knowledge collections for relevant passages. Returns numbered "
            "passages with a source list (cite them as [n]); call again with a refined query to "
            "dig deeper."
        ),
        parameters_schema={
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "What to look up"},
                "top_k": {"type": "integer", "description": "Max passages (optional)"},
            },
            "required": ["query"],
        },
        run=run,
    )


def make_read_note_tool(agent: ResolvedAgent) -> BoundTool:
    """Read a note **in full** (M1, ADR-057) — the prerequisite for improving it.

    ``search_knowledge`` returns excerpts. A proposal based on excerpts would replace
    the note with the fragment the model saw. That is why this tool returns the
    complete text together with ``stand`` (the version state), and ``write_note`` demands this state
    for an
    existing note. Visibility as everywhere: via the principal of the run (ADR-018)."""

    async def run(args: dict[str, Any]) -> ToolResult:
        title = str(args.get("title") or "").strip()
        if not title:
            return ToolResult(error=True, content="title is required")
        if not agent.collections:
            return ToolResult(error=True, content="Agent has no knowledge collection")
        from app.knowledge.proposals import body_stamp, published_note_by_title

        document = await published_note_by_title(agent.collections[0], title)
        if document is None:
            return ToolResult(error=True, content=f"No note '{title}' found.")
        body = document.body_md or ""
        return ToolResult(content=f"Note '{document.title}' (stand: {body_stamp(body)})\n\n{body}")

    return BoundTool(
        name="read_note",
        description=(
            "Read a knowledge note completely, with its version (`stand`). Required before you "
            "propose a change to it with `write_note`."
        ),
        parameters_schema={
            "type": "object",
            "properties": {"title": {"type": "string", "description": "Title of the note"}},
            "required": ["title"],
        },
        run=run,
    )


def make_note_tool(agent: ResolvedAgent) -> BoundTool:
    """Agentic note authoring (W4, M1): a new title becomes an INACTIVE draft; the title of an
    existing note becomes a **change proposal** on it (ADR-057) — never a second note. Neither is
    retrievable or effective until a human decides. Scoped to the first collection."""

    async def run(args: dict[str, Any]) -> ToolResult:
        title = str(args.get("title") or "").strip()
        if not title:
            return ToolResult(error=True, content="title is required")
        if not agent.collections:
            return ToolResult(error=True, content="Agent has no knowledge collection")
        from app.core.errors import ApiError
        from app.knowledge.notes import create_draft_note
        from app.knowledge.proposals import body_stamp, create_proposal, published_note_by_title

        body_md = str(args.get("body_md") or "")
        existing = await published_note_by_title(agent.collections[0], title)
        if existing is not None:
            current = existing.body_md or ""
            stand = str(args.get("stand") or "").strip()
            if not stand:
                return ToolResult(
                    error=True,
                    content=(
                        f"'{existing.title}' already exists. Read it with `read_note` and send "
                        "the complete new text together with `stand` — then it becomes a change "
                        "proposal."
                    ),
                )
            if stand != body_stamp(current):
                return ToolResult(
                    error=True,
                    content=f"'{existing.title}' has changed in the meantime — read it again.",
                )
            try:
                await create_proposal(
                    existing.id,
                    body_md,
                    reason=str(args.get("reason") or "") or None,
                    origin="agent",
                    author=f"agent:{agent.name}",
                    base_body_md=current,
                )
            except ApiError as exc:
                if exc.code != "PROPOSAL_EMPTY":
                    raise
                return ToolResult(error=True, content="The text changes nothing in the note.")
            return ToolResult(
                content=(
                    f"Change proposal for '{existing.title}' saved — a human reviews it in the "
                    "inbox."
                )
            )

        try:
            await create_draft_note(agent.collections[0], title, body_md)
        except ApiError as exc:
            if exc.code != "NOTE_TITLE_TAKEN":
                raise
            # The title exists, but not as a note this run may see (or it is in the
            # trash) — the same answer as before, without revealing why.
            return ToolResult(
                error=True,
                content=f"A note '{title}' already exists — choose another title.",
            )
        return ToolResult(content=f"Note draft '{title}' saved (inactive until approved).")

    return BoundTool(
        name="write_note",
        # ADR-114: it creates a draft — a change, even if it takes effect only after a human agrees.
        category=ToolCategory.INTERNAL_WRITE,
        description=(
            "Propose knowledge (Markdown; [[wikilinks]] allowed). A new title becomes a draft. The "
            "title of an existing note becomes a change proposal on it: read it first with "
            "`read_note`, send the complete new text, its `stand` and a reason (`reason`). Either "
            "takes effect only when a human agrees."
        ),
        parameters_schema={
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Title of the note"},
                "body_md": {
                    "type": "string",
                    "description": "Complete Markdown text (with [[wikilinks]])",
                },
                "stand": {
                    "type": "string",
                    "description": "Version (`stand`) from `read_note` — only for an existing note",
                },
                "reason": {
                    "type": "string",
                    "description": "Why the change — only for an existing note",
                },
            },
            "required": ["title"],
        },
        run=run,
    )
