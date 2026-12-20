"""First-party tool: compose an e-mail draft (no sending — dispatch of
external mails requires the approval workflow, Phase 8)."""

from typing import Any

from app.pluginkernel.contracts import (
    ToolCategory,
    ToolContext,
    ToolPlugin,
    ToolResult,
    ToolSpec,
)


class EmailDraftTool(ToolPlugin):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="email_draft",
            description=(
                "Compose an e-mail draft (recipient, subject, body). The draft is "
                "returned only — sending requires human approval."
            ),
            parameters_schema={
                "type": "object",
                "properties": {
                    "to": {"type": "string"},
                    "subject": {"type": "string"},
                    "body": {"type": "string"},
                },
                "required": ["to", "subject", "body"],
            },
            category=ToolCategory.INTERNAL_WRITE,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        draft = (
            f"To: {args.get('to', '')}\n"
            f"Subject: {args.get('subject', '')}\n\n"
            f"{args.get('body', '')}"
        )
        return ToolResult(content=f"E-mail draft created (not sent):\n\n{draft}")
