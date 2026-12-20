"""Registry hygiene: flag agent sprawl so the operator can prune/clarify (Web 2026: agent sprawl =
too many poorly-defined agents with overlapping responsibilities).

Surfaces four hints (advisory, never auto-acting): undefined responsibility (empty profile), unused
agents (no runs), ambiguous routing (a keyword claimed by several agents), and overlapping profiles
(high lexical similarity). The core ``analyze`` is pure; the wrapper loads agents + run counts."""

import re
from itertools import combinations
from typing import Any

from sqlalchemy import func, select

from app.db.database import get_session_factory
from app.db.models import Agent, AgentRun

_WORD = re.compile(r"[a-zäöüß0-9]+")


def _terms(text: str | None) -> set[str]:
    return {token for token in _WORD.findall((text or "").lower()) if len(token) > 3}


def analyze(
    agents: list[dict[str, Any]], run_counts: dict[str, int], *, overlap_threshold: float = 0.4
) -> dict[str, Any]:
    issues: list[dict[str, Any]] = []
    active = [a for a in agents if a.get("active", True)]

    for agent in active:
        if not (agent.get("profile_md") or "").strip():
            issues.append({"type": "no_profile", "agent": agent["name"]})
    for agent in active:
        if run_counts.get(agent["name"], 0) == 0:
            issues.append({"type": "unused", "agent": agent["name"]})

    keyword_map: dict[str, list[str]] = {}
    for agent in active:
        for keyword in agent.get("routing_keywords") or []:
            keyword_map.setdefault(keyword.lower(), []).append(agent["name"])
    for keyword, names in sorted(keyword_map.items()):
        if len(names) > 1:
            issues.append(
                {"type": "keyword_collision", "keyword": keyword, "agents": sorted(names)}
            )

    termsets = {agent["name"]: _terms(agent.get("profile_md")) for agent in active}
    for first, second in combinations(sorted(termsets), 2):
        terms_a, terms_b = termsets[first], termsets[second]
        if not terms_a or not terms_b:
            continue
        similarity = len(terms_a & terms_b) / len(terms_a | terms_b)
        if similarity >= overlap_threshold:
            issues.append(
                {"type": "overlap", "agents": [first, second], "similarity": round(similarity, 2)}
            )

    return {"issues": issues, "agent_count": len(active)}


async def agent_hygiene(*, overlap_threshold: float = 0.4) -> dict[str, Any]:
    async with get_session_factory()() as session:
        rows = list(
            (await session.execute(select(Agent).where(Agent.deleted_at.is_(None)))).scalars().all()
        )
        counts = (
            await session.execute(
                select(AgentRun.agent_id, func.count()).group_by(AgentRun.agent_id)
            )
        ).all()
    id_to_name = {row.id: row.name for row in rows}
    run_counts = {id_to_name.get(agent_id, str(agent_id)): count for agent_id, count in counts}
    agents = [
        {
            "name": row.name,
            "profile_md": row.profile_md,
            "routing_keywords": row.routing_keywords or [],
            "active": row.active,
        }
        for row in rows
    ]
    return analyze(agents, run_counts, overlap_threshold=overlap_threshold)
