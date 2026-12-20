"""In-conversation skill authoring: an agent tool that captures a useful procedure as a reusable
skill *draft*.

The draft is created **inactive** — an admin reviews and activates it before it can affect any setup
(agentisch erzeugte Skills brauchen menschliche Aktivierung, wie im Apps-Skill-Modell). Gated by the
``agent_skill_authoring`` setting (default off); a built-in agent tool like ``memory`` (ADR-008)."""

from typing import Any

from sqlalchemy import select

from app.agents.registry import ResolvedAgent
from app.db.database import get_session_factory
from app.db.models import Skill, SkillItem
from app.pluginkernel.contracts import ToolCategory, ToolResult
from app.tools.binder import BoundTool


async def save_skill_draft(
    name: str, description: str, instructions: str, author: str
) -> str | None:
    """Create an inactive skill draft with a single prompt item. Returns an error string or None."""
    async with get_session_factory()() as session:
        existing = (
            await session.execute(select(Skill).where(Skill.name == name))
        ).scalar_one_or_none()
        if existing is not None:
            return f"Skill '{name}' existiert bereits."
        skill = Skill(
            name=name, description=description or f"Entwurf von Agent '{author}'.", active=False
        )
        session.add(skill)
        await session.flush()
        session.add(
            SkillItem(skill_id=skill.id, type="prompt", content=instructions, order_index=0)
        )
        await session.commit()
    return None


def make_skill_tool(agent: ResolvedAgent) -> BoundTool:
    async def run(args: dict[str, Any]) -> ToolResult:
        name = str(args.get("name") or "").strip()
        instructions = str(args.get("instructions") or "").strip()
        if not name or not instructions:
            return ToolResult(error=True, content="save_skill needs 'name' and 'instructions'.")
        error = await save_skill_draft(
            name, str(args.get("description") or ""), instructions, agent.name
        )
        if error:
            return ToolResult(error=True, content=error)
        return ToolResult(content=f"Skill draft '{name}' saved (inactive — an admin activates it).")

    return BoundTool(
        name="save_skill",
        # ADR-114: it creates a draft — a change, even if it takes effect only after a human agrees.
        category=ToolCategory.INTERNAL_WRITE,
        description=(
            "Capture a procedure you found useful as a reusable skill DRAFT (a unique name plus "
            "step-by-step instructions). The draft stays inactive until an admin reviews and "
            "activates it — so successful workflows become repeatable capabilities."
        ),
        parameters_schema={
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Short unique skill name"},
                "description": {"type": "string", "description": "One-line summary"},
                "instructions": {"type": "string", "description": "The reusable steps / prompt"},
            },
            "required": ["name", "instructions"],
        },
        run=run,
    )
