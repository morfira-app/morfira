"""First-party tools: messages and tasks (via the AutonomyGateway).

Sender/creator identity comes from `ctx.actor` (agent name or setup)."""

from typing import Any

from app.pluginkernel.contracts import (
    ToolCategory,
    ToolContext,
    ToolPlugin,
    ToolResult,
    ToolSpec,
)


class SendMessageTool(ToolPlugin):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="send_message",
            description="Send a message to another agent or a human (async inbox).",
            parameters_schema={
                "type": "object",
                "properties": {
                    "recipient": {"type": "string"},
                    "subject": {"type": "string"},
                    "body": {"type": "string"},
                },
                "required": ["recipient", "body"],
            },
            category=ToolCategory.INTERNAL_WRITE,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        if ctx.autonomy is None:
            return ToolResult(error=True, content="Autonomy gateway is not available")
        message_id = await ctx.autonomy.send_message(
            ctx.actor or "unknown",
            str(args.get("recipient") or ""),
            str(args.get("subject") or ""),
            str(args.get("body") or ""),
        )
        return ToolResult(content=f"Nachricht {message_id} gesendet.")


class CreateTaskTool(ToolPlugin):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="create_task",
            description="Create a task in the task pool (assigned to yourself by default).",
            parameters_schema={
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "body": {"type": "string"},
                    "assigned_to": {"type": "string", "description": "Agent/human (optional)"},
                },
                "required": ["title"],
            },
            category=ToolCategory.INTERNAL_WRITE,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        if ctx.autonomy is None:
            return ToolResult(error=True, content="Autonomy gateway is not available")
        task_id = await ctx.autonomy.create_task(
            ctx.actor or "unknown",
            str(args.get("title") or ""),
            str(args.get("body") or ""),
            args.get("assigned_to"),
        )
        return ToolResult(content=f"Task {task_id} created.")


class ListTasksTool(ToolPlugin):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="list_tasks",
            description="List tasks (own tasks by default; filter by status).",
            parameters_schema={
                "type": "object",
                "properties": {
                    "assigned_to": {"type": "string"},
                    "status": {
                        "type": "string",
                        "enum": ["open", "in_progress", "done", "cancelled"],
                    },
                },
            },
            category=ToolCategory.READ,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        if ctx.autonomy is None:
            return ToolResult(error=True, content="Autonomy gateway is not available")
        rows = await ctx.autonomy.list_tasks(
            args.get("assigned_to") or ctx.actor, args.get("status")
        )
        if not rows:
            return ToolResult(content="No tasks found.")
        lines = [f"- [{row['status']}] {row['title']} (id {row['id']})" for row in rows]
        return ToolResult(content="\n".join(lines), data={"count": len(rows)})
