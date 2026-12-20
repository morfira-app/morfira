"""First-party tool: explicitly request a human approval for an action
that the agent cannot perform itself (dispatched manually by humans)."""

from typing import Any

from app.pluginkernel.contracts import (
    ToolCategory,
    ToolContext,
    ToolPlugin,
    ToolResult,
    ToolSpec,
)


class RequestApprovalTool(ToolPlugin):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="request_approval",
            description=(
                "Request human approval for an external action. The action is "
                "described, not executed."
            ),
            parameters_schema={
                "type": "object",
                "properties": {
                    "action_type": {"type": "string", "description": "Short action label"},
                    "details": {"type": "string", "description": "What should happen and why"},
                },
                "required": ["action_type", "details"],
            },
            category=ToolCategory.INTERNAL_WRITE,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        if ctx.approvals is None:
            return ToolResult(error=True, content="Approval gateway is not available")
        approval_id = await ctx.approvals.request(
            ctx.actor or "unknown",
            str(args.get("action_type") or "manual"),
            {"details": str(args.get("details") or "")},
        )
        return ToolResult(content=f"Genehmigungsanfrage {approval_id} erstellt (Status: pending).")
