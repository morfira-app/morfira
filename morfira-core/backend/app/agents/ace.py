"""ACE — Agentic Context Engineering: a Reflector→Curator loop that turns an agent's own run history
into an improved playbook.

The Reflector distills what worked/failed from recent runs; the Curator rewrites the working
instruction accordingly. The result is stored as an INACTIVE suggestion (``playbook_suggestion``) —
agentisch erzeugte Anweisungen brauchen menschliche Freigabe: the operator reviews and applies it
explicitly (auto-versioned via the agent's snapshot history)."""

import uuid
from typing import Any

from sqlalchemy import select

from app.agents.registry import get_agent_registry
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Agent, AgentRun
from app.llm.booking import complete_booked
from app.pluginkernel.contracts import ChatMessage

_REFLECT_PROMPT = (
    "You are a reflector. Analyze the following runs of an AI agent and name briefly: what went "
    "well, what went wrong and which recurring patterns you see.\n\nRuns:\n{runs}"
)
_CURATE_PROMPT = (
    "You are a curator. Improve the agent's working instructions (playbook) based on the "
    "reflection so that future runs become more reliable. Keep the language of the current "
    "playbook. Return ONLY the improved playbook, without preamble.\n\n"
    "Current playbook:\n{current}\n\nReflection:\n{reflection}"
)


def _summarize(runs: list[AgentRun]) -> str:
    lines: list[str] = []
    for run in runs:
        answer = (run.answer or "")[:200]
        entry = f"[{run.status}] Question: {run.question[:200]} → Answer: {answer}"
        if run.status == "error" and run.error:
            entry += f" (Error: {run.error[:150]})"
        lines.append(entry)
    return "\n".join(lines)


async def reflect_and_curate(agent_id: uuid.UUID, limit: int = 10) -> dict[str, Any]:
    """Reflect on recent runs and curate a playbook draft; persist it as ``playbook_suggestion``."""
    async with get_session_factory()() as session:
        agent = await session.get(Agent, agent_id)
        if agent is None:
            raise ApiError(404, "AGENT_NOT_FOUND", "Agent not found")
        runs = list(
            (
                await session.execute(
                    select(AgentRun)
                    .where(AgentRun.agent_id == agent_id)
                    .order_by(AgentRun.created_at.desc())
                    .limit(max(1, limit))
                )
            )
            .scalars()
            .all()
        )
        name, current = agent.name, agent.playbook_md or ""
    if not runs:
        return {
            "agent": name,
            "runs_considered": 0,
            "reflection": "",
            "suggestion": None,
            "message": "No runs to reflect on.",
        }
    resolved = await get_agent_registry().get(name)
    if resolved is None or not resolved.model_name:
        raise ApiError(409, "AGENT_WITHOUT_MODEL", f"Agent '{name}' has no model")
    model = resolved.model_name

    reflection = (
        await complete_booked(
            "ace",
            model,
            [ChatMessage(role="user", content=_REFLECT_PROMPT.format(runs=_summarize(runs)))],
        )
    ).content.strip()
    suggestion = (
        await complete_booked(
            "ace",
            model,
            [
                ChatMessage(
                    role="user",
                    content=_CURATE_PROMPT.format(
                        current=current or "(none yet)", reflection=reflection
                    ),
                )
            ],
        )
    ).content.strip()

    async with get_session_factory()() as session:
        agent = await session.get(Agent, agent_id)
        if agent is not None:
            agent.playbook_suggestion = suggestion
            await session.commit()
    return {
        "agent": name,
        "runs_considered": len(runs),
        "reflection": reflection,
        "suggestion": suggestion,
    }
