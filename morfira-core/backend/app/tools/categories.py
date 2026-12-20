"""Effective category of a tool (ADR-085).

The category decides whether a tool may run without humans (ADR-009): ``external_write``
always creates an approval. It comes from the **declaration** — the plugin spec or, for MCP,
``readOnlyHint`` (without a statement writing, audit S-07). An admin can **tighten** it in the
catalog
(``tool_definitions.category_override``), never loosen: the stricter of the two is always effective.
This way a wrong read declaration of a foreign server stays correctable, without a
setting being able to lift the approval requirement of a writing tool.
"""

from __future__ import annotations

from app.pluginkernel.contracts import ToolCategory

_RANK = {
    ToolCategory.READ: 0,
    ToolCategory.INTERNAL_WRITE: 1,
    ToolCategory.EXTERNAL_WRITE: 2,
}

CATEGORIES = tuple(c.value for c in ToolCategory)


def parse(value: str | None, default: ToolCategory) -> ToolCategory:
    try:
        return ToolCategory(value) if value else default
    except ValueError:
        return default


def mcp_declared(category: str | None) -> ToolCategory:
    """MCP: only an explicit ``read`` is read-only; ``internal_write`` is set by discovery
    only for a proposal tool of a server acting on behalf (ADR-104); otherwise it counts as
    writing."""
    if category == "read":
        return ToolCategory.READ
    if category == "internal_write":
        return ToolCategory.INTERNAL_WRITE
    return ToolCategory.EXTERNAL_WRITE


def stricter(a: ToolCategory, b: ToolCategory | None) -> ToolCategory:
    if b is None:
        return a
    return a if _RANK[a] >= _RANK[b] else b


def is_loosening(declared: ToolCategory, override: ToolCategory) -> bool:
    return _RANK[override] < _RANK[declared]
