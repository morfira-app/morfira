"""Tool-RAG: bind only the tools most relevant to the task, not the whole catalog.

As the catalog (+ skills + MCP servers) grows, loading every tool into the agent context overloads
the window and confuses the model. Tool-RAG keeps the top-k tools whose name/description best match
the request — a sovereign, dependency-free lexical match (same idea as retrieval reranking). Core
tools (memory, sub-agents, save_skill) are appended afterwards and never filtered. Opt-in via the
``agent_tool_rag`` setting; below the cap all tools are kept."""

import re
from collections.abc import Sequence

from app.tools.binder import BoundTool

_WORD = re.compile(
    r"[a-z0-9]+"
)  # splits on underscores too, so "knowledge_search" → knowledge, search


def _terms(text: str) -> set[str]:
    return {token for token in _WORD.findall(text.lower()) if len(token) > 1}


def _relevance(query_terms: set[str], tool: BoundTool) -> int:
    return len(query_terms & _terms(f"{tool.name} {tool.description}"))


def select_relevant_tools(query: str, tools: Sequence[BoundTool], top_k: int) -> list[BoundTool]:
    """Keep the ``top_k`` tools most lexically relevant to ``query``; return them in the original
    order (stable). At most ``top_k`` tools → all are kept; ties fall back to the incoming order."""
    tools = list(tools)
    if top_k <= 0 or len(tools) <= top_k:
        return tools
    query_terms = _terms(query)
    ranked = sorted(enumerate(tools), key=lambda pair: (-_relevance(query_terms, pair[1]), pair[0]))
    chosen = {index for index, _ in ranked[:top_k]}
    return [tool for index, tool in enumerate(tools) if index in chosen]
