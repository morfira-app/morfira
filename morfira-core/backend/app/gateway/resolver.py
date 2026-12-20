"""Setup resolver: loads active setup compositions with a TTL cache
(ADR-002). Admin CRUD invalidates — setup changes apply without restart."""

import asyncio
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db.models import (
    Agent,
    Collection,
    LlmModel,
    Setup,
    SetupCollection,
    SetupMcpServer,
    SetupPrompt,
    SetupSkill,
    SetupTool,
    Skill,
    SkillItem,
    ToolDefinition,
)
from app.db.settings_service import get_settings_service

PROMPT_TYPE_ORDER = {"system": 0, "context": 1, "example": 2, "constraint": 3}


@dataclass(frozen=True)
class SetupPromptBlock:
    type: str
    content: str
    order_index: int = 0


@dataclass(frozen=True)
class SetupCollectionRef:
    name: str
    top_k: int | None = None
    max_distance: float | None = None


@dataclass(frozen=True)
class SetupToolRef:
    name: str
    config_override: dict[str, Any] = field(default_factory=dict)
    #: ADR-085: require approval even for an otherwise free tool (agent bindings only).
    require_approval: bool = False


@dataclass(frozen=True)
class ResolvedSkill:
    name: str
    prompts: tuple[str, ...] = ()
    examples: tuple[str, ...] = ()
    tool_refs: tuple[str, ...] = ()


@dataclass(frozen=True)
class ResolvedSetup:
    id: uuid.UUID
    slug: str
    name: str
    mode: str
    model_name: str | None
    config: dict[str, Any] = field(default_factory=dict)
    variables: dict[str, Any] = field(default_factory=dict)
    auth_mode: str = "api_key"
    rate_limit: int | None = None
    prompts: tuple[SetupPromptBlock, ...] = ()
    collections: tuple[SetupCollectionRef, ...] = ()
    tools: tuple[SetupToolRef, ...] = ()
    skills: tuple[ResolvedSkill, ...] = ()
    mcp_server_ids: tuple[uuid.UUID, ...] = ()
    root_agent: str | None = None  # agent name (mode=agent)


def sort_prompt_blocks(blocks: list[SetupPromptBlock]) -> list[SetupPromptBlock]:
    return sorted(blocks, key=lambda b: (PROMPT_TYPE_ORDER.get(b.type, 99), b.order_index))


class SetupResolver:
    def __init__(self, session_factory: async_sessionmaker[AsyncSession]):
        self._session_factory = session_factory
        self._cache: dict[str, ResolvedSetup] = {}
        self._loaded_at: float | None = None
        self._lock = asyncio.Lock()

    def _is_fresh(self) -> bool:
        if self._loaded_at is None:
            return False
        ttl = get_settings_service().get_int("setup_cache_ttl_s", 30)
        return time.monotonic() - self._loaded_at < ttl

    async def _ensure_fresh(self) -> None:
        if self._is_fresh():
            return
        async with self._lock:
            if self._is_fresh():
                return
            async with self._session_factory() as session:
                setups = (await session.execute(select(Setup).where(Setup.active))).scalars().all()
                prompts = (await session.execute(select(SetupPrompt))).scalars().all()
                setup_collections = (
                    await session.execute(
                        select(SetupCollection, Collection.name).join(
                            Collection, Collection.id == SetupCollection.collection_id
                        )
                    )
                ).all()
                models = {
                    row.id: row.name
                    for row in (await session.execute(select(LlmModel))).scalars().all()
                }
                agents = {
                    row.id: row.name
                    for row in (await session.execute(select(Agent))).scalars().all()
                }
                setup_tools = (
                    await session.execute(
                        select(SetupTool, ToolDefinition.name)
                        .join(ToolDefinition, ToolDefinition.id == SetupTool.tool_id)
                        .where(SetupTool.active)
                    )
                ).all()
                setup_skills = (
                    await session.execute(
                        select(SetupSkill.setup_id, Skill)
                        .join(Skill, Skill.id == SetupSkill.skill_id)
                        .where(Skill.active)
                    )
                ).all()
                skill_items = (
                    (await session.execute(select(SkillItem).order_by(SkillItem.order_index)))
                    .scalars()
                    .all()
                )
                setup_servers = (await session.execute(select(SetupMcpServer))).scalars().all()
            items_by_skill: dict[uuid.UUID, list[SkillItem]] = {}
            for item in skill_items:
                items_by_skill.setdefault(item.skill_id, []).append(item)
            tools_by_setup: dict[uuid.UUID, list[SetupToolRef]] = {}
            for st, tool_name in setup_tools:
                tools_by_setup.setdefault(st.setup_id, []).append(
                    SetupToolRef(tool_name, st.config_override or {})
                )
            skills_by_setup: dict[uuid.UUID, list[ResolvedSkill]] = {}
            for setup_id, skill in setup_skills:
                items = items_by_skill.get(skill.id, [])
                skills_by_setup.setdefault(setup_id, []).append(
                    ResolvedSkill(
                        name=skill.name,
                        prompts=tuple(i.content for i in items if i.type == "prompt"),
                        examples=tuple(i.content for i in items if i.type == "example"),
                        tool_refs=tuple(i.content for i in items if i.type == "tool_ref"),
                    )
                )
            servers_by_setup: dict[uuid.UUID, list[uuid.UUID]] = {}
            for link in setup_servers:
                servers_by_setup.setdefault(link.setup_id, []).append(link.server_id)
            prompts_by_setup: dict[uuid.UUID, list[SetupPromptBlock]] = {}
            for prompt in prompts:
                prompts_by_setup.setdefault(prompt.setup_id, []).append(
                    SetupPromptBlock(prompt.type, prompt.content, prompt.order_index)
                )
            collections_by_setup: dict[uuid.UUID, list[SetupCollectionRef]] = {}
            for sc, collection_name in setup_collections:
                collections_by_setup.setdefault(sc.setup_id, []).append(
                    SetupCollectionRef(collection_name, sc.top_k, sc.max_distance)
                )
            self._cache = {
                setup.slug: ResolvedSetup(
                    id=setup.id,
                    slug=setup.slug,
                    name=setup.name,
                    mode=setup.mode,
                    model_name=models.get(setup.model_id) if setup.model_id else None,
                    config=setup.config or {},
                    variables=dict(setup.variables or {}),
                    auth_mode=setup.auth_mode,
                    rate_limit=setup.rate_limit,
                    prompts=tuple(sort_prompt_blocks(prompts_by_setup.get(setup.id, []))),
                    collections=tuple(collections_by_setup.get(setup.id, [])),
                    tools=tuple(tools_by_setup.get(setup.id, [])),
                    skills=tuple(skills_by_setup.get(setup.id, [])),
                    mcp_server_ids=tuple(servers_by_setup.get(setup.id, [])),
                    root_agent=agents.get(setup.root_agent_id) if setup.root_agent_id else None,
                )
                for setup in setups
            }
            self._loaded_at = time.monotonic()

    async def get(self, slug: str) -> ResolvedSetup | None:
        await self._ensure_fresh()
        return self._cache.get(slug)

    async def list(self) -> list[ResolvedSetup]:
        await self._ensure_fresh()
        return [self._cache[slug] for slug in sorted(self._cache)]

    def invalidate(self) -> None:
        self._loaded_at = None


_resolver: SetupResolver | None = None


def init_setup_resolver(session_factory: async_sessionmaker[AsyncSession]) -> SetupResolver:
    global _resolver
    _resolver = SetupResolver(session_factory)
    return _resolver


def get_setup_resolver() -> SetupResolver:
    if _resolver is None:
        raise RuntimeError("SetupResolver is not initialized (app startup did not run)")
    return _resolver


def reset_setup_resolver() -> None:
    global _resolver
    _resolver = None
