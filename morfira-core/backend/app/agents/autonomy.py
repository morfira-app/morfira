"""ADR-119 — how far an agent acts on its own, derived; and which approval rule has earned itself.

The level is **shown, never
set**. A switch would be a second truth next to what really decides — the category of each tool,
the approval a person asks for on top, and the approval rules. So the level is read from exactly
those:

- ``reads`` — every tool of its own only reads.
- ``proposes`` — it changes things only inside (tasks, notes, proposals that a person approves in
  the app); nothing goes outward without a human.
- ``with_approval`` — at least one tool acts outward; each such call waits for a human.
- ``by_rules`` — like ``with_approval``, and active approval rules let some of those calls through
  without asking (ADR-087).

Core tools every agent has (memory, the question to its responsible person) are left out: they are
the same for all and say nothing about the agent. Sub-agents are not folded in — each has its own
level, and its outward calls wait for approval like any.

**Rule suggestion** (I8): the same tool of the same agent approved by humans at least
:data:`RULE_SUGGESTION_MIN` times in the period and never rejected, with no active rule for it yet,
is proposed for a rule. Creating it stays with the person (ADR-087): the suggestion names the tool
and the count, not conditions.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import select

from app.db.database import get_session_factory
from app.db.models import AgentMcpServer, AgentTool, ApprovalRule, ToolDefinition
from app.pluginkernel.contracts import ToolCategory
from app.pluginkernel.registry import get_plugin_registry
from app.tools import categories

READS, PROPOSES, WITH_APPROVAL, BY_RULES = "reads", "proposes", "with_approval", "by_rules"
LEVELS: tuple[str, ...] = (READS, PROPOSES, WITH_APPROVAL, BY_RULES)

#: This many human approvals of one tool, none rejected, before a rule is suggested.
RULE_SUGGESTION_MIN = 5

#: Decided by a rule or by the system — not a human's yes (ADR-087, ADR-085).
_NOT_HUMAN_PREFIXES = ("regel:", "system:")
#: The human said yes: whatever happened afterwards (executed, failed, uncertain), it was a yes.
_HUMAN_YES = frozenset({"approved", "dispatching", "executed", "failed", "uncertain"})


def _effective(row: ToolDefinition) -> ToolCategory | None:
    """The category that applies when the tool is bound — the same reading as the binder."""
    if row.kind == "mcp":
        declared = categories.mcp_declared(row.category)
    else:
        plugin = get_plugin_registry().get_tool(row.plugin or "")
        if plugin is None:
            return None  # not loaded: it cannot run, it does not count
        declared = plugin.spec().category
    return categories.stricter(declared, categories.parse(row.category_override, declared))


async def autonomy_levels(agents: dict[uuid.UUID, str]) -> dict[uuid.UUID, dict[str, Any]]:
    """Level per agent (id → name given), with the tools that act outward and the active rules."""
    if not agents:
        return {}
    ids = list(agents)
    async with get_session_factory()() as session:
        own = (
            await session.execute(
                select(AgentTool.agent_id, AgentTool.require_approval, ToolDefinition)
                .join(ToolDefinition, ToolDefinition.id == AgentTool.tool_id)
                .where(
                    AgentTool.agent_id.in_(ids),
                    AgentTool.active.is_(True),
                    ToolDefinition.active.is_(True),
                )
            )
        ).all()
        served = (
            await session.execute(
                select(AgentMcpServer.agent_id, ToolDefinition)
                .join(ToolDefinition, ToolDefinition.mcp_server_id == AgentMcpServer.server_id)
                .where(AgentMcpServer.agent_id.in_(ids), ToolDefinition.active.is_(True))
            )
        ).all()
        rules = (
            await session.execute(
                select(ApprovalRule.agent, ApprovalRule.tool).where(
                    ApprovalRule.agent.in_(list(agents.values())),
                    ApprovalRule.active.is_(True),
                )
            )
        ).all()

    tools: dict[uuid.UUID, list[tuple[ToolDefinition, bool]]] = {i: [] for i in ids}
    for agent_id, require_approval, row in own:
        tools[agent_id].append((row, bool(require_approval)))
    for agent_id, row in served:
        tools[agent_id].append((row, False))
    rules_by_agent: dict[str, list[str]] = {}
    for agent, tool in rules:
        rules_by_agent.setdefault(agent, []).append(tool)

    result: dict[uuid.UUID, dict[str, Any]] = {}
    for agent_id, name in agents.items():
        outward: set[str] = set()
        inside = False
        # What a person recognises: the name the server gave the tool, not the catalog name with
        # the server in front (`apps_run_action`, not `mcp_morfira-dach-mahnwesen_apps_run_action`).
        labels = {row.name: row.mcp_tool or row.name for row, _ in tools[agent_id]}
        for row, require_approval in tools[agent_id]:
            category = _effective(row)
            if category is None:
                continue
            if category == ToolCategory.EXTERNAL_WRITE or require_approval:
                outward.add(row.name)
            elif category == ToolCategory.INTERNAL_WRITE:
                inside = True
        agent_rules = sorted(rules_by_agent.get(name, []))
        if outward and agent_rules:
            level = BY_RULES
        elif outward:
            level = WITH_APPROVAL
        elif inside:
            level = PROPOSES
        else:
            level = READS
        result[agent_id] = {
            "level": level,
            "outward_tools": sorted(outward),
            "rules": len(agent_rules),
            "rule_tools": agent_rules,
            "labels": labels,
        }
    return result


def rule_suggestions(
    approvals: list[tuple[str, str | None, str | None]],
    rule_tools: list[str],
    labels: dict[str, str] | None = None,
) -> list[dict[str, Any]]:
    """Suggestions for one agent from its approvals in the period: ``(tool, status, decided_by)``.

    Only a human's decision counts; a rejection of the tool rules it out; a tool that already has
    an active rule is not suggested again."""
    yes: dict[str, int] = {}
    rejected: set[str] = set()
    for tool, status, decided_by in approvals:
        if not tool:
            continue
        decider = decided_by or ""
        if not decider or decider.startswith(_NOT_HUMAN_PREFIXES):
            continue
        if status == "rejected":
            rejected.add(tool)
        elif status in _HUMAN_YES:
            yes[tool] = yes.get(tool, 0) + 1
    covered = set(rule_tools)
    return sorted(
        (
            {"tool": tool, "label": (labels or {}).get(tool, tool), "approved": count}
            for tool, count in yes.items()
            if count >= RULE_SUGGESTION_MIN and tool not in rejected and tool not in covered
        ),
        key=lambda s: (-s["approved"], s["tool"]),
    )
