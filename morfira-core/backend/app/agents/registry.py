"""Agent registry: TTL-cached agent configurations and hierarchy
(ADR-008). Graceful degradation: if a refresh fails, the last cache
state is kept."""

import asyncio
import logging
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db.models import (
    Agent,
    AgentCollection,
    AgentMcpServer,
    AgentPrompt,
    AgentSkill,
    AgentTool,
    Collection,
    LlmModel,
    McpServer,
    Skill,
    SkillItem,
    ToolDefinition,
)
from app.db.settings_service import get_settings_service
from app.gateway.resolver import ResolvedSkill, SetupToolRef, sort_prompt_blocks
from app.gateway.resolver import SetupPromptBlock as PromptBlock

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class ResolvedAgent:
    id: uuid.UUID
    name: str
    parent_id: uuid.UUID | None
    model_name: str | None
    profile_md: str = ""
    playbook_md: str | None = None
    variables: dict[str, Any] = field(default_factory=dict)
    temperature: float | None = None
    max_iterations: int = 5
    max_tokens_per_day: int | None = None
    output_schema: dict[str, Any] = field(default_factory=dict)  # N3: structured-output schema
    routing_keywords: tuple[str, ...] = ()
    pre_search: bool = False
    heartbeat_cron: str | None = None
    heartbeat_enabled: bool = False
    reflection_enabled: bool = False
    prompts: tuple[PromptBlock, ...] = ()
    tools: tuple[SetupToolRef, ...] = ()
    skills: tuple[ResolvedSkill, ...] = ()
    collections: tuple[str, ...] = ()
    children: tuple[str, ...] = ()  # child agent names
    paused: bool = False  # ADR-085
    responsible: str | None = None  # ADR-085
    mcp_server_ids: tuple[uuid.UUID, ...] = ()  # ADR-085: ganze MCP-Server
    app_slug: str | None = None  # ADR-086
    param_policy: dict[str, Any] = field(default_factory=dict)  # ADR-086
    is_template: bool = False  # ADR-086
    owner: str | None = None  # ADR-086: personal agent
    expires_at: datetime | None = None  # ADR-086
    personal_instructions: str | None = None  # ADR-093
    template_of: str | None = None  # ADR-094: the template it reads from on every run
    template_missing: bool = False  # ADR-094: personal agent without an (active) template


class AgentRegistry:
    def __init__(self, session_factory: async_sessionmaker[AsyncSession]):
        self._session_factory = session_factory
        self._cache: dict[str, ResolvedAgent] = {}
        self._loaded_at: float | None = None
        self._lock = asyncio.Lock()

    def _is_fresh(self) -> bool:
        if self._loaded_at is None:
            return False
        ttl = get_settings_service().get_int("agent_cache_ttl_s", 30)
        return time.monotonic() - self._loaded_at < ttl

    async def _ensure_fresh(self) -> None:
        if self._is_fresh():
            return
        async with self._lock:
            if self._is_fresh():
                return
            try:
                self._cache = await self._load()
                self._loaded_at = time.monotonic()
            except Exception:
                # Graceful degradation: keep the previous cache state.
                logger.warning("agent registry refresh failed — keeping cache", exc_info=True)
                self._loaded_at = time.monotonic()

    async def _load(self) -> dict[str, ResolvedAgent]:
        async with self._session_factory() as session:
            agents = (
                (
                    await session.execute(
                        select(Agent).where(Agent.active, Agent.deleted_at.is_(None))
                    )
                )
                .scalars()
                .all()
            )
            models = {
                row.id: row.name
                for row in (await session.execute(select(LlmModel))).scalars().all()
            }
            prompts = (await session.execute(select(AgentPrompt))).scalars().all()
            agent_tools = (
                await session.execute(
                    select(AgentTool, ToolDefinition.name)
                    .join(ToolDefinition, ToolDefinition.id == AgentTool.tool_id)
                    .where(AgentTool.active)
                )
            ).all()
            agent_skills = (
                await session.execute(
                    select(AgentSkill.agent_id, Skill)
                    .join(Skill, Skill.id == AgentSkill.skill_id)
                    .where(Skill.active)
                )
            ).all()
            skill_items = (
                (await session.execute(select(SkillItem).order_by(SkillItem.order_index)))
                .scalars()
                .all()
            )
            agent_mcp = (
                await session.execute(select(AgentMcpServer.agent_id, AgentMcpServer.server_id))
            ).all()
            forwarding = set(
                (await session.execute(select(McpServer.id).where(McpServer.forward_end_user)))
                .scalars()
                .all()
            )
            agent_collections = (
                await session.execute(
                    select(AgentCollection.agent_id, Collection.name).join(
                        Collection, Collection.id == AgentCollection.collection_id
                    )
                )
            ).all()

        items_by_skill: dict[uuid.UUID, list[SkillItem]] = {}
        for item in skill_items:
            items_by_skill.setdefault(item.skill_id, []).append(item)
        prompts_by_agent: dict[uuid.UUID, list[PromptBlock]] = {}
        for prompt in prompts:
            prompts_by_agent.setdefault(prompt.agent_id, []).append(
                PromptBlock(prompt.type, prompt.content, prompt.order_index)
            )
        tools_by_agent: dict[uuid.UUID, list[SetupToolRef]] = {}
        for at, tool_name in agent_tools:
            tools_by_agent.setdefault(at.agent_id, []).append(
                SetupToolRef(tool_name, at.config_override or {}, bool(at.require_approval))
            )
        skills_by_agent: dict[uuid.UUID, list[ResolvedSkill]] = {}
        for agent_id, skill in agent_skills:
            items = items_by_skill.get(skill.id, [])
            skills_by_agent.setdefault(agent_id, []).append(
                ResolvedSkill(
                    name=skill.name,
                    prompts=tuple(i.content for i in items if i.type == "prompt"),
                    examples=tuple(i.content for i in items if i.type == "example"),
                    tool_refs=tuple(i.content for i in items if i.type == "tool_ref"),
                )
            )
        collections_by_agent: dict[uuid.UUID, list[str]] = {}
        for agent_id, name in agent_collections:
            collections_by_agent.setdefault(agent_id, []).append(name)
        mcp_by_agent: dict[uuid.UUID, list[uuid.UUID]] = {}
        for agent_id, server_id in agent_mcp:
            mcp_by_agent.setdefault(agent_id, []).append(server_id)
        children_by_parent: dict[uuid.UUID, list[str]] = {}
        for agent in agents:
            if agent.parent_agent_id is not None:
                children_by_parent.setdefault(agent.parent_agent_id, []).append(agent.name)

        resolved = {
            agent.name: ResolvedAgent(
                id=agent.id,
                name=agent.name,
                parent_id=agent.parent_agent_id,
                model_name=models.get(agent.model_id) if agent.model_id else None,
                profile_md=agent.profile_md or "",
                playbook_md=agent.playbook_md,
                variables=dict(agent.variables or {}),
                temperature=agent.temperature,
                max_iterations=agent.max_iterations,
                max_tokens_per_day=agent.max_tokens_per_day,
                output_schema=dict(agent.output_schema or {}),
                routing_keywords=tuple(agent.routing_keywords or []),
                pre_search=agent.pre_search,
                heartbeat_cron=agent.heartbeat_cron,
                heartbeat_enabled=agent.heartbeat_enabled,
                reflection_enabled=agent.reflection_enabled,
                prompts=tuple(sort_prompt_blocks(prompts_by_agent.get(agent.id, []))),
                tools=tuple(tools_by_agent.get(agent.id, [])),
                skills=tuple(skills_by_agent.get(agent.id, [])),
                collections=tuple(collections_by_agent.get(agent.id, [])),
                children=tuple(sorted(children_by_parent.get(agent.id, []))),
                paused=bool(agent.paused),
                responsible=agent.responsible,
                mcp_server_ids=tuple(mcp_by_agent.get(agent.id, [])),
                app_slug=agent.app_slug,
                param_policy=dict(agent.param_policy or {}),
                is_template=bool(agent.is_template),
                owner=agent.owner,
                expires_at=agent.expires_at,
                personal_instructions=agent.personal_instructions,
                template_of=agent.template_of,
            )
            for agent in agents
        }
        # ADR-094: A personal agent reads what belongs to the template from the template.
        from app.agents.personal import inherit  # local: personal imports this file

        for name, personal in list(resolved.items()):
            if personal.owner and personal.template_of:
                resolved[name] = inherit(personal, resolved.get(personal.template_of), forwarding)
        return resolved

    async def get(self, name: str) -> ResolvedAgent | None:
        await self._ensure_fresh()
        return self._cache.get(name)

    async def get_by_id(self, agent_id: uuid.UUID) -> ResolvedAgent | None:
        await self._ensure_fresh()
        return next((a for a in self._cache.values() if a.id == agent_id), None)

    async def list(self) -> list[ResolvedAgent]:
        await self._ensure_fresh()
        return [self._cache[name] for name in sorted(self._cache)]

    def invalidate(self) -> None:
        self._loaded_at = None


_registry: AgentRegistry | None = None


def init_agent_registry(session_factory: async_sessionmaker[AsyncSession]) -> AgentRegistry:
    global _registry
    _registry = AgentRegistry(session_factory)
    return _registry


def get_agent_registry() -> AgentRegistry:
    if _registry is None:
        raise RuntimeError("AgentRegistry is not initialized (app startup did not run)")
    return _registry


def reset_agent_registry() -> None:
    global _registry
    _registry = None
