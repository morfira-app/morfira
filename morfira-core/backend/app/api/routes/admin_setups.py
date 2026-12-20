"""Admin CRUD for setups including prompt blocks, collection assignments
and config versioning (every save writes a snapshot; restore endpoint)."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import (
    Agent,
    Collection,
    LlmModel,
    McpServer,
    Setup,
    SetupCollection,
    SetupMcpServer,
    SetupPrompt,
    SetupSkill,
    SetupTool,
    Skill,
    ToolDefinition,
)
from app.db.versioning import get_snapshot, list_versions, purge_snapshots, write_snapshot
from app.gateway.execution import execution_mode_names
from app.gateway.recipes import RECIPES, get_recipe
from app.gateway.resolver import get_setup_resolver

PROMPT_TYPES = {"system", "context", "example", "constraint"}
AUTH_MODES = {"api_key", "public"}

router = APIRouter(
    prefix="/setups",
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)


class PromptIn(BaseModel):
    type: str
    content: str
    order_index: int = 0


class SetupCollectionIn(BaseModel):
    collection: str  # collection name
    top_k: int | None = None
    max_distance: float | None = None


class SetupToolIn(BaseModel):
    tool: str  # tool_definitions.name
    config_override: dict[str, Any] = Field(default_factory=dict)


class SetupIn(BaseModel):
    slug: str
    name: str
    mode: str = "rag"
    model: str | None = None  # llm_models.name
    config: dict[str, Any] = Field(default_factory=dict)
    variables: dict[str, Any] = Field(default_factory=dict)  # template variables
    auth_mode: str = "api_key"
    rate_limit: int | None = None
    prompts: list[PromptIn] = Field(default_factory=list)
    collections: list[SetupCollectionIn] = Field(default_factory=list)
    tools: list[SetupToolIn] = Field(default_factory=list)
    skills: list[str] = Field(default_factory=list)  # skill names
    mcp_servers: list[str] = Field(default_factory=list)  # server names
    root_agent: str | None = None  # agent name (mode=agent)
    active: bool = True


class SetupPatch(BaseModel):
    name: str | None = None
    mode: str | None = None
    model: str | None = None
    config: dict[str, Any] | None = None
    variables: dict[str, Any] | None = None
    auth_mode: str | None = None
    rate_limit: int | None = None
    prompts: list[PromptIn] | None = None  # None = unchanged, list = replace
    collections: list[SetupCollectionIn] | None = None
    tools: list[SetupToolIn] | None = None
    skills: list[str] | None = None
    mcp_servers: list[str] | None = None
    root_agent: str | None = None
    active: bool | None = None


def _validate(mode: str | None, auth_mode: str | None, prompts: list[PromptIn] | None) -> None:
    valid_modes = execution_mode_names()
    if mode is not None and mode not in valid_modes:
        raise ApiError(400, "INVALID_MODE", f"mode must be one of {valid_modes}")
    if auth_mode is not None and auth_mode not in AUTH_MODES:
        raise ApiError(400, "INVALID_AUTH_MODE", f"auth_mode must be one of {sorted(AUTH_MODES)}")
    for prompt in prompts or []:
        if prompt.type not in PROMPT_TYPES:
            raise ApiError(
                400, "INVALID_PROMPT_TYPE", f"prompt type must be one of {sorted(PROMPT_TYPES)}"
            )


async def _resolve_model_id(session: AsyncSession, model: str | None) -> uuid.UUID | None:
    if not model:
        return None
    row = (
        await session.execute(select(LlmModel).where(LlmModel.name == model))
    ).scalar_one_or_none()
    if row is None:
        raise ApiError(404, "MODEL_NOT_FOUND", f"Unknown model '{model}'")
    return row.id


async def _resolve_agent_id(session: AsyncSession, agent: str | None) -> uuid.UUID | None:
    if not agent:
        return None
    row = (
        await session.execute(select(Agent).where(Agent.name == agent, Agent.deleted_at.is_(None)))
    ).scalar_one_or_none()
    if row is None:
        raise ApiError(404, "AGENT_NOT_FOUND", f"Unknown agent '{agent}'")
    return row.id


async def _resolve_collection_ids(
    session: AsyncSession, items: list[SetupCollectionIn]
) -> list[tuple[uuid.UUID, SetupCollectionIn]]:
    resolved = []
    for item in items:
        row = (
            await session.execute(select(Collection).where(Collection.name == item.collection))
        ).scalar_one_or_none()
        if row is None:
            raise ApiError(404, "COLLECTION_NOT_FOUND", f"Unknown collection '{item.collection}'")
        resolved.append((row.id, item))
    return resolved


async def _serialize(session: AsyncSession, setup: Setup) -> dict[str, Any]:
    prompts = (
        (
            await session.execute(
                select(SetupPrompt)
                .where(SetupPrompt.setup_id == setup.id)
                .order_by(SetupPrompt.order_index)
            )
        )
        .scalars()
        .all()
    )
    collections = (
        await session.execute(
            select(SetupCollection, Collection.name)
            .join(Collection, Collection.id == SetupCollection.collection_id)
            .where(SetupCollection.setup_id == setup.id)
        )
    ).all()
    tools = (
        await session.execute(
            select(SetupTool, ToolDefinition.name)
            .join(ToolDefinition, ToolDefinition.id == SetupTool.tool_id)
            .where(SetupTool.setup_id == setup.id)
        )
    ).all()
    skills = (
        (
            await session.execute(
                select(Skill.name)
                .join(SetupSkill, SetupSkill.skill_id == Skill.id)
                .where(SetupSkill.setup_id == setup.id)
            )
        )
        .scalars()
        .all()
    )
    servers = (
        (
            await session.execute(
                select(McpServer.name)
                .join(SetupMcpServer, SetupMcpServer.server_id == McpServer.id)
                .where(SetupMcpServer.setup_id == setup.id)
            )
        )
        .scalars()
        .all()
    )
    model_name = None
    if setup.model_id is not None:
        model = await session.get(LlmModel, setup.model_id)
        model_name = model.name if model else None
    agent_name = None
    if setup.root_agent_id is not None:
        agent = await session.get(Agent, setup.root_agent_id)
        agent_name = agent.name if agent else None
    return {
        "id": str(setup.id),
        "slug": setup.slug,
        "name": setup.name,
        "mode": setup.mode,
        "model": model_name,
        "root_agent": agent_name,
        "config": setup.config or {},
        "variables": setup.variables or {},
        "auth_mode": setup.auth_mode,
        "rate_limit": setup.rate_limit,
        "active": setup.active,
        "prompts": [
            {"type": p.type, "content": p.content, "order_index": p.order_index} for p in prompts
        ],
        "collections": [
            {"collection": name, "top_k": sc.top_k, "max_distance": sc.max_distance}
            for sc, name in collections
        ],
        "tools": [
            {"tool": name, "config_override": st.config_override or {}} for st, name in tools
        ],
        "skills": list(skills),
        "mcp_servers": list(servers),
    }


def _snapshot_of(serialized: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in serialized.items() if key != "id"}


async def _delete_all(session: AsyncSession, model, setup_id: uuid.UUID) -> None:
    for row in (
        (await session.execute(select(model).where(model.setup_id == setup_id))).scalars().all()
    ):
        await session.delete(row)


async def _resolve_by_name(session: AsyncSession, model, name: str, code: str):
    row = (await session.execute(select(model).where(model.name == name))).scalar_one_or_none()
    if row is None:
        raise ApiError(404, code, f"Unknown {model.__tablename__} entry '{name}'")
    return row


async def _replace_assignments(
    session: AsyncSession,
    setup: Setup,
    prompts: list[PromptIn] | None,
    collections: list[SetupCollectionIn] | None,
    tools: list[SetupToolIn] | None = None,
    skills: list[str] | None = None,
    mcp_servers: list[str] | None = None,
) -> None:
    if prompts is not None:
        await _delete_all(session, SetupPrompt, setup.id)
        for prompt in prompts:
            session.add(
                SetupPrompt(
                    setup_id=setup.id,
                    type=prompt.type,
                    content=prompt.content,
                    order_index=prompt.order_index,
                )
            )
    if collections is not None:
        await _delete_all(session, SetupCollection, setup.id)
        for collection_id, item in await _resolve_collection_ids(session, collections):
            session.add(
                SetupCollection(
                    setup_id=setup.id,
                    collection_id=collection_id,
                    top_k=item.top_k,
                    max_distance=item.max_distance,
                )
            )
    if tools is not None:
        await _delete_all(session, SetupTool, setup.id)
        for tool_item in tools:
            tool = await _resolve_by_name(session, ToolDefinition, tool_item.tool, "TOOL_NOT_FOUND")
            session.add(
                SetupTool(
                    setup_id=setup.id, tool_id=tool.id, config_override=tool_item.config_override
                )
            )
    if skills is not None:
        await _delete_all(session, SetupSkill, setup.id)
        for name in skills:
            skill = await _resolve_by_name(session, Skill, name, "SKILL_NOT_FOUND")
            session.add(SetupSkill(setup_id=setup.id, skill_id=skill.id))
    if mcp_servers is not None:
        await _delete_all(session, SetupMcpServer, setup.id)
        for name in mcp_servers:
            server = await _resolve_by_name(session, McpServer, name, "MCP_SERVER_NOT_FOUND")
            session.add(SetupMcpServer(setup_id=setup.id, server_id=server.id))


@router.get("")
async def list_setups() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (await session.execute(select(Setup).order_by(Setup.slug))).scalars().all()
        return [await _serialize(session, row) for row in rows]


@router.post("", status_code=201)
async def create_setup(body: SetupIn) -> dict[str, Any]:
    _validate(body.mode, body.auth_mode, body.prompts)
    async with get_session_factory()() as session:
        existing = (
            await session.execute(select(Setup).where(Setup.slug == body.slug))
        ).scalar_one_or_none()
        if existing is not None:
            raise ApiError(409, "SETUP_EXISTS", f"Setup '{body.slug}' already exists")
        setup = Setup(
            slug=body.slug,
            name=body.name,
            mode=body.mode,
            model_id=await _resolve_model_id(session, body.model),
            root_agent_id=await _resolve_agent_id(session, body.root_agent),
            config=body.config,
            variables=body.variables,
            auth_mode=body.auth_mode,
            rate_limit=body.rate_limit,
            active=body.active,
        )
        session.add(setup)
        await session.flush()
        await _replace_assignments(
            session,
            setup,
            body.prompts,
            body.collections,
            body.tools,
            body.skills,
            body.mcp_servers,
        )
        await session.flush()
        serialized = await _serialize(session, setup)
        await write_snapshot(session, "setup", setup.id, _snapshot_of(serialized), "api")
        await session.commit()
    get_setup_resolver().invalidate()
    return serialized


class RecipeApplyIn(BaseModel):
    slug: str
    name: str | None = None
    model: str  # llm_models.name to bind the new setup to
    collection: str | None = None  # required for recipes with needs_collection


@router.get("/recipes")
async def list_recipes() -> list[dict[str, Any]]:
    """First-party setup blueprints — instantiate one with /recipes/{key}/apply."""
    return [
        {
            "key": recipe.key,
            "name": recipe.name,
            "description": recipe.description,
            "mode": recipe.mode,
            "needs_collection": recipe.needs_collection,
            "tools": list(recipe.tools),
        }
        for recipe in RECIPES
    ]


@router.post("/recipes/{key}/apply", status_code=201)
async def apply_recipe(key: str, body: RecipeApplyIn) -> dict[str, Any]:
    """Create a real setup from a recipe, bound to the operator's chosen model (and collection)."""
    recipe = get_recipe(key)
    if recipe is None:
        raise ApiError(404, "RECIPE_NOT_FOUND", f"Unknown recipe '{key}'")
    if recipe.needs_collection and not body.collection:
        raise ApiError(400, "COLLECTION_REQUIRED", f"Recipe '{key}' requires a collection")
    setup_in = SetupIn(
        slug=body.slug,
        name=body.name or recipe.name,
        mode=recipe.mode,
        model=body.model,
        prompts=[
            PromptIn(type=prompt.type, content=prompt.content, order_index=index)
            for index, prompt in enumerate(recipe.prompts)
        ],
        collections=(
            [SetupCollectionIn(collection=body.collection)]
            if recipe.needs_collection and body.collection
            else []
        ),
        tools=[SetupToolIn(tool=tool) for tool in recipe.tools],
    )
    return await create_setup(setup_in)


@router.put("/{setup_id}")
async def update_setup(setup_id: uuid.UUID, body: SetupPatch) -> dict[str, Any]:
    changes = body.model_dump(exclude_unset=True)
    _validate(changes.get("mode"), changes.get("auth_mode"), body.prompts)
    async with get_session_factory()() as session:
        setup = await session.get(Setup, setup_id)
        if setup is None:
            raise ApiError(404, "SETUP_NOT_FOUND", f"Setup {setup_id} not found")
        if "model" in changes:
            setup.model_id = await _resolve_model_id(session, changes.pop("model"))
        if "root_agent" in changes:
            setup.root_agent_id = await _resolve_agent_id(session, changes.pop("root_agent"))
        for attr in ("name", "mode", "config", "variables", "auth_mode", "rate_limit", "active"):
            if attr in changes:
                setattr(setup, attr, changes[attr])
        await _replace_assignments(
            session,
            setup,
            body.prompts,
            body.collections,
            body.tools,
            body.skills,
            body.mcp_servers,
        )
        await session.flush()
        serialized = await _serialize(session, setup)
        await write_snapshot(session, "setup", setup.id, _snapshot_of(serialized), "api")
        await session.commit()
    get_setup_resolver().invalidate()
    return serialized


@router.delete("/{setup_id}", status_code=204)
async def delete_setup(setup_id: uuid.UUID) -> None:
    """Deleting a setup takes its version history with it — the snapshots hold the full config of
    every past state (prompts, model bindings, guardrail settings) and hang in the shared version
    store without a foreign key, so nothing else would ever clean them up."""
    async with get_session_factory()() as session:
        setup = await session.get(Setup, setup_id)
        if setup is None:
            raise ApiError(404, "SETUP_NOT_FOUND", f"Setup {setup_id} not found")
        await purge_snapshots(session, "setup", setup_id)
        await session.delete(setup)
        await session.commit()
    get_setup_resolver().invalidate()


@router.get("/{setup_id}/versions")
async def list_setup_versions(setup_id: uuid.UUID) -> list[dict[str, Any]]:
    return await list_versions("setup", setup_id)


@router.get("/{setup_id}/versions/{version}")
async def get_setup_version(setup_id: uuid.UUID, version: int) -> dict[str, Any]:
    """One version's snapshot — for a diff-before-restore."""
    snapshot = await get_snapshot("setup", setup_id, version)
    if snapshot is None:
        raise ApiError(404, "VERSION_NOT_FOUND", f"Version {version} not found")
    return {"version": version, "snapshot": snapshot}


@router.post("/{setup_id}/versions/{version}/restore")
async def restore_setup_version(setup_id: uuid.UUID, version: int) -> dict[str, Any]:
    snapshot = await get_snapshot("setup", setup_id, version)
    if snapshot is None:
        raise ApiError(404, "VERSION_NOT_FOUND", f"Version {version} not found")
    async with get_session_factory()() as session:
        setup = await session.get(Setup, setup_id)
        if setup is None:
            raise ApiError(404, "SETUP_NOT_FOUND", f"Setup {setup_id} not found")
        setup.name = snapshot.get("name", setup.name)
        setup.mode = snapshot.get("mode", setup.mode)
        setup.config = snapshot.get("config", {})
        setup.variables = snapshot.get("variables", {})
        setup.auth_mode = snapshot.get("auth_mode", "api_key")
        setup.rate_limit = snapshot.get("rate_limit")
        setup.active = snapshot.get("active", True)
        setup.model_id = await _resolve_model_id(session, snapshot.get("model"))
        setup.root_agent_id = await _resolve_agent_id(session, snapshot.get("root_agent"))
        prompts = [PromptIn(**p) for p in snapshot.get("prompts", [])]
        collections = [SetupCollectionIn(**c) for c in snapshot.get("collections", [])]
        tools = [SetupToolIn(**t) for t in snapshot.get("tools", [])]
        await _replace_assignments(
            session,
            setup,
            prompts,
            collections,
            tools,
            snapshot.get("skills", []),
            snapshot.get("mcp_servers", []),
        )
        await session.flush()
        serialized = await _serialize(session, setup)
        await write_snapshot(
            session, "setup", setup.id, _snapshot_of(serialized), f"restore:v{version}"
        )
        await session.commit()
    get_setup_resolver().invalidate()
    return serialized
