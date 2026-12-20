"""Eval-driven instruction (playbook) optimization — DSPy-style, sovereign + human-in-the-loop.

For an agent (addressed via its agent-setup): generate candidate playbooks with the local model,
score each against an eval dataset through the in-house eval loop — using the ``playbook_override``,
so nothing is mutated — and return the RANKED candidates. The optimizer **suggests**; the operator
reviews and applies the winning playbook (agentisch erzeugte Änderungen brauchen Freigabe)."""

import uuid
from typing import Any

from sqlalchemy import select

from app.agents.prompt_builder import playbook_override
from app.agents.registry import ResolvedAgent, get_agent_registry
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import EvalCase, EvalDataset, EvalRun
from app.eval.runner import run_eval
from app.gateway.resolver import get_setup_resolver
from app.llm.booking import complete_booked
from app.pluginkernel.contracts import ChatMessage

_GENERATE_PROMPT = (
    "You optimize the working instructions (playbook) of an AI agent. Improve the following "
    "instructions so that the agent solves the task more reliably — more precise, clearer, with "
    "the right steps. Keep the language of the current instructions. Return ONLY the improved "
    "instructions, without preamble.\n\n"
    "Task (example inputs):\n{task}\n\nCurrent instructions:\n{current}"
)


async def _generate_candidates(current: str, task_hint: str, n: int, model: str) -> list[str]:
    prompt = _GENERATE_PROMPT.format(task=task_hint, current=current or "(none yet)")
    candidates: list[str] = []
    for _ in range(max(1, n)):
        result = await complete_booked(
            "optimizer", model, [ChatMessage(role="user", content=prompt)], temperature=0.7
        )
        text = result.content.strip()
        if text:
            candidates.append(text)
    return candidates


async def _score(
    setup_slug: str, dataset_id: uuid.UUID, evaluator: str, playbook: str | None
) -> float:
    token = playbook_override.set(playbook)
    try:
        run_id = await run_eval(dataset_id, setup_slug, evaluator)
    finally:
        playbook_override.reset(token)
    async with get_session_factory()() as session:
        run = await session.get(EvalRun, run_id)
        return float(run.score) if run and run.score is not None else 0.0


async def _resolve_agent(setup_slug: str) -> tuple[ResolvedAgent, str]:
    setup = await get_setup_resolver().get(setup_slug)
    if setup is None or not setup.root_agent:
        raise ApiError(400, "NOT_AN_AGENT_SETUP", f"Setup '{setup_slug}' has no root agent")
    agent = await get_agent_registry().get(setup.root_agent)
    if agent is None or not agent.model_name:
        raise ApiError(
            409, "AGENT_WITHOUT_MODEL", f"Agent '{setup.root_agent}' is missing or has no model"
        )
    return agent, setup.root_agent


async def optimize_instructions(
    setup_slug: str, dataset_name: str, evaluator: str = "contains", num_candidates: int = 3
) -> dict[str, Any]:
    """Generate + score candidate playbooks; return them ranked (best first). Suggest-only."""
    agent, agent_name = await _resolve_agent(setup_slug)
    async with get_session_factory()() as session:
        dataset = (
            await session.execute(select(EvalDataset).where(EvalDataset.name == dataset_name))
        ).scalar_one_or_none()
        if dataset is None:
            raise ApiError(404, "DATASET_NOT_FOUND", f"Dataset '{dataset_name}' not found")
        dataset_id = dataset.id
        inputs = (
            (
                await session.execute(
                    select(EvalCase.input).where(EvalCase.dataset_id == dataset_id).limit(5)
                )
            )
            .scalars()
            .all()
        )
    task_hint = "\n".join(f"- {value}" for value in inputs) or "(no examples)"

    current = agent.playbook_md or ""
    assert agent.model_name is not None  # _resolve_agent already raises 409 without a model
    candidates = await _generate_candidates(current, task_hint, num_candidates, agent.model_name)

    ranked: list[dict[str, Any]] = [
        {
            "label": "current",
            "instruction": current,
            "score": await _score(setup_slug, dataset_id, evaluator, None),
        }
    ]
    for index, candidate in enumerate(candidates, start=1):
        ranked.append(
            {
                "label": f"candidate_{index}",
                "instruction": candidate,
                "score": await _score(setup_slug, dataset_id, evaluator, candidate),
            }
        )
    ranked.sort(key=lambda entry: entry["score"], reverse=True)
    return {"agent": agent_name, "best": ranked[0], "ranked": ranked}
