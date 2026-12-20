"""Dry run: the agent thinks and reads, nothing it would change happens (ADR-114).

Before someone switches on a schedule, they want to see what the agent **would** do — without a
mail going out, a proposal landing in an app or the memory changing. A dry run is a real run with
the real model, the real prompt and real reads; every call that would change something is recorded
instead of executed, and the model is told so that it goes on as if it had worked.

**One choke point:** the executor's tool call (`executor.run_call`). Every tool of an agent passes
it — plugin tools, MCP tools, the core tools (memory, notes, skills) and sub-agents, which share the
handle of the root run and are therefore dry as well.

What counts as "would change something" (:func:`suppresses`):

- a tool whose category is not ``read`` (``internal_write``, ``external_write``);
- a tool that needs an approval although it reads (``require_approval`` on the binding) — its call
  would create an approval request, and that is a change in someone's inbox;
- unless the tool says for this call that it only reads (``BoundTool.writes``, e.g. ``memory``
  with ``action: list``).

Deliberately not in the binder: it has two binding paths and knows nothing of the core tools — the
gap that audit S-07 closed for approvals would open again for dry runs.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.agents.run_context import RunHandle, current_agent_run
from app.pluginkernel.contracts import ToolCategory, ToolResult

if TYPE_CHECKING:
    from app.tools.binder import BoundTool

#: `tool_executions.status` of a call that a dry run recorded instead of executing.
STATUS_DRY = "dry"
#: A dry run records at most this many actions — a loop must not fill the answer.
MAX_ACTIONS = 200


def suppresses(tool: BoundTool, args: dict[str, Any]) -> bool:
    """Would this call change something — so that a dry run must not execute it?"""
    if tool.writes is not None:
        return tool.writes(args)
    return tool.category != ToolCategory.READ or tool.needs_approval


async def record(
    handle: RunHandle, agent: str, tool: BoundTool, args: dict[str, Any]
) -> tuple[dict[str, Any], ToolResult]:
    """Records the call instead of executing it. Returns the entry (for the live event) and what
    the model gets to read."""
    from app.tools.binder import _log_execution

    entry = {
        "agent": agent,
        "tool": tool.name,
        "arguments": args,
        "category": str(tool.category),
        # In a real run this call would wait for a human instead of taking effect.
        "needs_approval": tool.category == ToolCategory.EXTERNAL_WRITE or tool.needs_approval,
    }
    if len(handle.dry_actions) < MAX_ACTIONS:
        handle.dry_actions.append(entry)
    await _log_execution(None, tool.name, args, STATUS_DRY, 0, run_id=current_agent_run.get())
    return entry, ToolResult(
        content=(
            f"DRY RUN: '{tool.name}' was recorded, not executed — nothing was changed. "
            "Continue as if it had succeeded, and say in your answer what you would have done."
        )
    )
