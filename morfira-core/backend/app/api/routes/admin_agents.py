"""Admin CRUD for agents (hierarchy, prompts, tools, skills, collections)
with config versioning and memory management. Delete is a soft delete."""

import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.registry import get_agent_registry
from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import (
    Agent,
    AgentCollection,
    AgentMcpServer,
    AgentMemory,
    AgentPrompt,
    AgentSkill,
    AgentTool,
    Collection,
    LlmModel,
    McpServer,
    Skill,
    ToolDefinition,
)
from app.db.versioning import get_snapshot, list_versions, write_snapshot
from app.gateway.resolver import get_setup_resolver

PROMPT_TYPES = {"system", "context", "example", "constraint"}
#: ADR-093: this long the own instruction on a personal agent may be.
PERSONAL_INSTRUCTIONS_MAX = 4000
PERSONAL_HEARTBEAT_MESSAGE = (
    "A personal agent does not yet run without its owner (no heartbeat) — it starts "
    "when the person starts it"
)
PERSONAL_MCP_MESSAGE = (
    "A personal agent gets no MCP server: its access does not belong to the person"
)

router = APIRouter(
    prefix="/agents",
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


class AgentToolIn(BaseModel):
    tool: str
    config_override: dict[str, Any] = Field(default_factory=dict)
    #: ADR-085: require approval even for an otherwise free tool (tightening only).
    require_approval: bool = False


class AgentIn(BaseModel):
    name: str
    parent: str | None = None  # agent name
    model: str | None = None  # llm_models.name
    profile_md: str = ""
    playbook_md: str | None = None
    variables: dict[str, Any] = Field(default_factory=dict)  # template variables
    temperature: float | None = None
    max_iterations: int = 5
    max_tokens_per_day: int | None = None
    output_schema: dict[str, Any] = Field(default_factory=dict)  # N3: structured-output schema
    routing_keywords: list[str] = Field(default_factory=list)
    pre_search: bool = False
    heartbeat_cron: str | None = None
    heartbeat_enabled: bool = False
    reflection_enabled: bool = False
    prompts: list[PromptIn] = Field(default_factory=list)
    tools: list[AgentToolIn] = Field(default_factory=list)
    skills: list[str] = Field(default_factory=list)
    collections: list[str] = Field(default_factory=list)
    mcp_servers: list[str] = Field(default_factory=list)  # ADR-085: ganze MCP-Server (Namen)
    active: bool = True
    paused: bool = False  # ADR-085
    responsible: str | None = Field(default=None, max_length=200)  # ADR-085
    app_slug: str | None = Field(default=None, max_length=100)  # ADR-086: belongs to an app
    param_policy: dict[str, Any] = Field(default_factory=dict)  # ADR-086: fixed/choice/free
    is_template: bool = False  # ADR-086: template for personal agents


class AgentPatch(BaseModel):
    parent: str | None = None
    model: str | None = None
    profile_md: str | None = None
    playbook_md: str | None = None
    variables: dict[str, Any] | None = None
    temperature: float | None = None
    max_iterations: int | None = None
    max_tokens_per_day: int | None = None
    output_schema: dict[str, Any] | None = None
    routing_keywords: list[str] | None = None
    pre_search: bool | None = None
    heartbeat_cron: str | None = None
    heartbeat_enabled: bool | None = None
    reflection_enabled: bool | None = None
    prompts: list[PromptIn] | None = None
    tools: list[AgentToolIn] | None = None
    skills: list[str] | None = None
    collections: list[str] | None = None
    mcp_servers: list[str] | None = None
    active: bool | None = None
    paused: bool | None = None
    responsible: str | None = Field(default=None, max_length=200)
    app_slug: str | None = Field(default=None, max_length=100)
    param_policy: dict[str, Any] | None = None
    is_template: bool | None = None
    #: ADR-093: the owner's own instruction — only on a personal agent.
    personal_instructions: str | None = Field(default=None, max_length=PERSONAL_INSTRUCTIONS_MAX)


def _invalidate() -> None:
    get_agent_registry().invalidate()
    get_setup_resolver().invalidate()


def _validate_prompts(prompts: list[PromptIn] | None) -> None:
    for prompt in prompts or []:
        if prompt.type not in PROMPT_TYPES:
            raise ApiError(
                400, "INVALID_PROMPT_TYPE", f"prompt type must be one of {sorted(PROMPT_TYPES)}"
            )


def _validate_policy(policy: dict[str, Any] | None) -> None:
    """ADR-086: per variable ``mode`` fixed/choice/free; a choice names its values."""
    from app.agents.params import policy_errors

    errors = policy_errors(policy or {})
    if errors:
        raise ApiError(400, "INVALID_PARAM_POLICY", "; ".join(errors))


def _require_responsible(agent: Agent) -> None:
    """Whoever runs without a human needs a responsible person (ADR-085:
    every system run has a responsible person)."""
    if agent.heartbeat_enabled and not (agent.responsible or "").strip():
        raise ApiError(
            400,
            "RESPONSIBLE_REQUIRED",
            "An agent with a heartbeat needs a responsible person (field responsible)",
        )


async def _require_personal_bounds(session: AsyncSession, agent: Agent) -> None:
    """What holds for **every** personal agent, no matter through which path it is written
    (ADR-093) — here, at the one place through which administration, bridge and restore go:

    - **No heartbeat.** A run without a human would have no session on which lock, role removal
      and the owner's departure hang. It comes back with the personal access.
    - **No MCP servers.** A server carries a fixed access — an app's toolbox that of a
      project, not that of the person. The personal agent would thereby act in Morfira with
      more permissions than its owner.
    - The own instruction exists only on a personal agent."""
    if not agent.owner:
        if agent.personal_instructions:
            raise ApiError(
                400,
                "NOT_A_PERSONAL_AGENT",
                "Only a personal agent carries its own instruction (personal_instructions)",
            )
        return
    if agent.heartbeat_enabled:
        raise ApiError(409, "PERSONAL_HEARTBEAT_DISABLED", PERSONAL_HEARTBEAT_MESSAGE)
    assigned = (
        await session.execute(
            select(AgentMcpServer.id).where(AgentMcpServer.agent_id == agent.id).limit(1)
        )
    ).first()
    if assigned is not None:
        raise ApiError(409, "PERSONAL_AGENT_NO_MCP", PERSONAL_MCP_MESSAGE)


async def _get_agent(session: AsyncSession, agent_id: uuid.UUID) -> Agent:
    agent = await session.get(Agent, agent_id)
    if agent is None or agent.deleted_at is not None:
        raise ApiError(404, "AGENT_NOT_FOUND", f"Agent {agent_id} not found")
    return agent


async def _resolve_parent(
    session: AsyncSession, parent_name: str | None, agent_id: uuid.UUID | None
) -> uuid.UUID | None:
    if not parent_name:
        return None
    parent = (
        await session.execute(
            select(Agent).where(Agent.name == parent_name, Agent.deleted_at.is_(None))
        )
    ).scalar_one_or_none()
    if parent is None:
        raise ApiError(404, "AGENT_NOT_FOUND", f"Unknown parent agent '{parent_name}'")
    # Cycle guard: walk up the ancestor chain of the new parent.
    current: Agent | None = parent
    for _ in range(50):
        if current is None:
            break
        if agent_id is not None and current.id == agent_id:
            raise ApiError(400, "AGENT_CYCLE", "Parent assignment would create a cycle")
        if current.parent_agent_id is None:
            break
        current = await session.get(Agent, current.parent_agent_id)
    return parent.id


async def _resolve_model(session: AsyncSession, model: str | None) -> uuid.UUID | None:
    if not model:
        return None
    row = (
        await session.execute(select(LlmModel).where(LlmModel.name == model))
    ).scalar_one_or_none()
    if row is None:
        raise ApiError(404, "MODEL_NOT_FOUND", f"Unknown model '{model}'")
    return row.id


async def _replace_assignments(
    session: AsyncSession,
    agent: Agent,
    prompts: list[PromptIn] | None,
    tools: list[AgentToolIn] | None,
    skills: list[str] | None,
    collections: list[str] | None,
    mcp_servers: list[str] | None = None,
) -> None:
    async def _delete_all(model) -> None:
        for row in (
            (await session.execute(select(model).where(model.agent_id == agent.id))).scalars().all()
        ):
            await session.delete(row)

    if prompts is not None:
        await _delete_all(AgentPrompt)
        for prompt in prompts:
            session.add(
                AgentPrompt(
                    agent_id=agent.id,
                    type=prompt.type,
                    content=prompt.content,
                    order_index=prompt.order_index,
                )
            )
    if tools is not None:
        await _delete_all(AgentTool)
        for item in tools:
            tool = (
                await session.execute(
                    select(ToolDefinition).where(ToolDefinition.name == item.tool)
                )
            ).scalar_one_or_none()
            if tool is None:
                raise ApiError(404, "TOOL_NOT_FOUND", f"Unknown tool '{item.tool}'")
            session.add(
                AgentTool(
                    agent_id=agent.id,
                    tool_id=tool.id,
                    config_override=item.config_override,
                    require_approval=item.require_approval,
                )
            )
    if skills is not None:
        await _delete_all(AgentSkill)
        for name in skills:
            skill = (
                await session.execute(select(Skill).where(Skill.name == name))
            ).scalar_one_or_none()
            if skill is None:
                raise ApiError(404, "SKILL_NOT_FOUND", f"Unknown skill '{name}'")
            session.add(AgentSkill(agent_id=agent.id, skill_id=skill.id))
    if collections is not None:
        await _delete_all(AgentCollection)
        for name in collections:
            collection = (
                await session.execute(select(Collection).where(Collection.name == name))
            ).scalar_one_or_none()
            if collection is None:
                raise ApiError(404, "COLLECTION_NOT_FOUND", f"Unknown collection '{name}'")
            session.add(AgentCollection(agent_id=agent.id, collection_id=collection.id))
    if mcp_servers is not None:
        await _delete_all(AgentMcpServer)
        for name in mcp_servers:
            server = (
                await session.execute(select(McpServer).where(McpServer.name == name))
            ).scalar_one_or_none()
            if server is None:
                raise ApiError(404, "MCP_SERVER_NOT_FOUND", f"Unknown MCP server '{name}'")
            session.add(AgentMcpServer(agent_id=agent.id, server_id=server.id))


async def _serialize(session: AsyncSession, agent: Agent) -> dict[str, Any]:
    parent_name = None
    if agent.parent_agent_id is not None:
        parent = await session.get(Agent, agent.parent_agent_id)
        parent_name = parent.name if parent else None
    model_name = None
    if agent.model_id is not None:
        model = await session.get(LlmModel, agent.model_id)
        model_name = model.name if model else None
    prompts = (
        (
            await session.execute(
                select(AgentPrompt)
                .where(AgentPrompt.agent_id == agent.id)
                .order_by(AgentPrompt.order_index)
            )
        )
        .scalars()
        .all()
    )
    tools = (
        await session.execute(
            select(AgentTool, ToolDefinition.name)
            .join(ToolDefinition, ToolDefinition.id == AgentTool.tool_id)
            .where(AgentTool.agent_id == agent.id)
        )
    ).all()
    skills = (
        (
            await session.execute(
                select(Skill.name)
                .join(AgentSkill, AgentSkill.skill_id == Skill.id)
                .where(AgentSkill.agent_id == agent.id)
            )
        )
        .scalars()
        .all()
    )
    collections = (
        (
            await session.execute(
                select(Collection.name)
                .join(AgentCollection, AgentCollection.collection_id == Collection.id)
                .where(AgentCollection.agent_id == agent.id)
            )
        )
        .scalars()
        .all()
    )
    mcp_servers = (
        (
            await session.execute(
                select(McpServer.name)
                .join(AgentMcpServer, AgentMcpServer.server_id == McpServer.id)
                .where(AgentMcpServer.agent_id == agent.id)
            )
        )
        .scalars()
        .all()
    )
    return {
        "id": str(agent.id),
        "name": agent.name,
        "parent": parent_name,
        "model": model_name,
        "profile_md": agent.profile_md,
        "playbook_md": agent.playbook_md,
        "playbook_suggestion": agent.playbook_suggestion,
        "variables": agent.variables or {},
        "temperature": agent.temperature,
        "max_iterations": agent.max_iterations,
        "max_tokens_per_day": agent.max_tokens_per_day,
        "output_schema": agent.output_schema or {},
        "routing_keywords": agent.routing_keywords or [],
        "pre_search": agent.pre_search,
        "heartbeat_cron": agent.heartbeat_cron,
        "heartbeat_enabled": agent.heartbeat_enabled,
        "reflection_enabled": agent.reflection_enabled,
        "active": agent.active,
        "paused": bool(agent.paused),
        "responsible": agent.responsible,
        "app_slug": agent.app_slug,
        "param_policy": agent.param_policy or {},
        "is_template": bool(agent.is_template),
        "template_of": agent.template_of,
        "owner": agent.owner,
        "expires_at": agent.expires_at.isoformat() if agent.expires_at else None,
        "personal_instructions": agent.personal_instructions,
        "prompts": [
            {"type": p.type, "content": p.content, "order_index": p.order_index} for p in prompts
        ],
        "tools": [
            {
                "tool": name,
                "config_override": at.config_override or {},
                "require_approval": bool(at.require_approval),
            }
            for at, name in tools
        ],
        "skills": list(skills),
        "collections": list(collections),
        "mcp_servers": sorted(mcp_servers),
    }


def _snapshot_of(serialized: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in serialized.items() if key != "id"}


_SCALAR_FIELDS = (
    "profile_md",
    "playbook_md",
    "variables",
    "temperature",
    "max_iterations",
    "max_tokens_per_day",
    "output_schema",
    "routing_keywords",
    "pre_search",
    "heartbeat_cron",
    "heartbeat_enabled",
    "reflection_enabled",
    "active",
    "paused",
    "responsible",
    "app_slug",
    "param_policy",
    "is_template",
    "personal_instructions",
)


@router.get("")
async def list_agents() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Agent).where(Agent.deleted_at.is_(None)).order_by(Agent.name)
                )
            )
            .scalars()
            .all()
        )
        return [await _serialize(session, row) for row in rows]


@router.get("/telemetry")
async def agent_telemetry(
    error_rate_threshold: float = 0.5, min_runs: int = 5, limit: int = 500
) -> dict[str, Any]:
    """Governance view: per-agent metrics + handoff graph + anomaly alerts from the run history."""
    from app.agents.telemetry import agent_telemetry as compute

    return await compute(error_rate_threshold=error_rate_threshold, min_runs=min_runs, limit=limit)


@router.get("/hygiene")
async def agent_hygiene(overlap_threshold: float = 0.4) -> dict[str, Any]:
    """Registry hygiene: flag sprawl — unused/undefined agents, ambiguous routing keywords,
    overlapping profiles (advisory hints; the operator prunes/clarifies)."""
    from app.agents.hygiene import agent_hygiene as compute

    return await compute(overlap_threshold=overlap_threshold)


@router.post("", status_code=201)
async def create_agent(body: AgentIn) -> dict[str, Any]:
    _validate_prompts(body.prompts)
    _validate_policy(body.param_policy)
    async with get_session_factory()() as session:
        existing = (
            await session.execute(select(Agent).where(Agent.name == body.name))
        ).scalar_one_or_none()
        if existing is not None:
            raise ApiError(409, "AGENT_EXISTS", f"Agent '{body.name}' already exists")
        agent = Agent(
            name=body.name,
            parent_agent_id=await _resolve_parent(session, body.parent, None),
            model_id=await _resolve_model(session, body.model),
            profile_md=body.profile_md,
            playbook_md=body.playbook_md,
            variables=body.variables,
            temperature=body.temperature,
            max_iterations=body.max_iterations,
            max_tokens_per_day=body.max_tokens_per_day,
            output_schema=body.output_schema,
            routing_keywords=body.routing_keywords,
            pre_search=body.pre_search,
            heartbeat_cron=body.heartbeat_cron,
            heartbeat_enabled=body.heartbeat_enabled,
            reflection_enabled=body.reflection_enabled,
            active=body.active,
            paused=body.paused,
            responsible=(body.responsible or "").strip() or None,
            app_slug=(body.app_slug or "").strip() or None,
            param_policy=body.param_policy,
            is_template=body.is_template,
        )
        _require_responsible(agent)
        session.add(agent)
        await session.flush()
        await _replace_assignments(
            session,
            agent,
            body.prompts,
            body.tools,
            body.skills,
            body.collections,
            body.mcp_servers,
        )
        await session.flush()
        serialized = await _serialize(session, agent)
        await write_snapshot(session, "agent", agent.id, _snapshot_of(serialized), "api")
        await session.commit()
    _invalidate()
    return serialized


@router.put("/{agent_id}")
async def update_agent(agent_id: uuid.UUID, body: AgentPatch) -> dict[str, Any]:
    _validate_prompts(body.prompts)
    _validate_policy(body.param_policy)
    changes = body.model_dump(exclude_unset=True)
    if "app_slug" in changes:
        changes["app_slug"] = (changes["app_slug"] or "").strip() or None
    if changes.get("param_policy") is None:
        changes.pop("param_policy", None)
    if "personal_instructions" in changes:
        changes["personal_instructions"] = (changes["personal_instructions"] or "").strip() or None
    async with get_session_factory()() as session:
        agent = await _get_agent(session, agent_id)
        if "parent" in changes:
            agent.parent_agent_id = await _resolve_parent(session, changes.pop("parent"), agent.id)
        if "model" in changes:
            agent.model_id = await _resolve_model(session, changes.pop("model"))
        if "responsible" in changes:
            changes["responsible"] = (changes["responsible"] or "").strip() or None
        for attr in _SCALAR_FIELDS:
            if attr in changes:
                setattr(agent, attr, changes[attr])
        _require_responsible(agent)
        await _replace_assignments(
            session,
            agent,
            body.prompts,
            body.tools,
            body.skills,
            body.collections,
            body.mcp_servers,
        )
        await session.flush()
        await _require_personal_bounds(session, agent)
        serialized = await _serialize(session, agent)
        await write_snapshot(session, "agent", agent.id, _snapshot_of(serialized), "api")
        await session.commit()
    _invalidate()
    return serialized


@router.delete("/{agent_id}", status_code=204)
async def delete_agent(agent_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        agent = await _get_agent(session, agent_id)
        agent.deleted_at = datetime.now(UTC)
        agent.active = False
        await session.commit()
    _invalidate()


@router.get("/{agent_id}/versions")
async def list_agent_versions(agent_id: uuid.UUID) -> list[dict[str, Any]]:
    return await list_versions("agent", agent_id)


@router.get("/{agent_id}/versions/{version}")
async def get_agent_version(agent_id: uuid.UUID, version: int) -> dict[str, Any]:
    """One version's snapshot — for a diff-before-restore."""
    snapshot = await get_snapshot("agent", agent_id, version)
    if snapshot is None:
        raise ApiError(404, "VERSION_NOT_FOUND", f"Version {version} not found")
    return {"version": version, "snapshot": snapshot}


@router.post("/{agent_id}/versions/{version}/restore")
async def restore_agent_version(agent_id: uuid.UUID, version: int) -> dict[str, Any]:
    snapshot = await get_snapshot("agent", agent_id, version)
    if snapshot is None:
        raise ApiError(404, "VERSION_NOT_FOUND", f"Version {version} not found")
    async with get_session_factory()() as session:
        agent = await _get_agent(session, agent_id)
        agent.parent_agent_id = await _resolve_parent(session, snapshot.get("parent"), agent.id)
        agent.model_id = await _resolve_model(session, snapshot.get("model"))
        for attr in _SCALAR_FIELDS:
            if attr in snapshot:
                setattr(agent, attr, snapshot[attr])
        await _replace_assignments(
            session,
            agent,
            [PromptIn(**p) for p in snapshot.get("prompts", [])],
            [AgentToolIn(**t) for t in snapshot.get("tools", [])],
            snapshot.get("skills", []),
            snapshot.get("collections", []),
            # Versions before ADR-085 know no MCP servers — then the current assignment stays.
            snapshot.get("mcp_servers"),
        )
        _require_responsible(agent)
        await session.flush()
        await _require_personal_bounds(session, agent)
        serialized = await _serialize(session, agent)
        await write_snapshot(
            session, "agent", agent.id, _snapshot_of(serialized), f"restore:v{version}"
        )
        await session.commit()
    _invalidate()
    return serialized


@router.post("/{agent_id}/reflect")
async def reflect_agent(agent_id: uuid.UUID) -> dict[str, Any]:
    """ACE: reflect on recent runs and curate a playbook draft (stored as inactive suggestion)."""
    from app.agents.ace import reflect_and_curate

    return await reflect_and_curate(agent_id)


@router.post("/{agent_id}/apply-suggestion")
async def apply_suggestion(agent_id: uuid.UUID) -> dict[str, Any]:
    """Apply the ACE playbook suggestion as the agent's playbook (auto-versioned), then clear it."""
    async with get_session_factory()() as session:
        agent = await _get_agent(session, agent_id)
        if not agent.playbook_suggestion:
            raise ApiError(409, "NO_SUGGESTION", "Agent has no playbook suggestion to apply")
        agent.playbook_md = agent.playbook_suggestion
        agent.playbook_suggestion = None
        await session.flush()
        serialized = await _serialize(session, agent)
        await write_snapshot(session, "agent", agent.id, _snapshot_of(serialized), "ace:apply")
        await session.commit()
    _invalidate()
    return serialized


@router.get("/{agent_id}/memory")
async def list_memory(agent_id: uuid.UUID, owner: str | None = None) -> list[dict[str, Any]]:
    """All entries of the agent. ``owner`` narrows to one human (ADR-024).

    Administration sees **every entry** — it must be able to delete what it would otherwise never
    see
    —, but no longer every **content** (ADR-097, E5): what belongs to a person is shown
    only with kind, owner, date and size. Agent-wide entries belong to operations and stay
    readable."""
    async with get_session_factory()() as session:
        await _get_agent(session, agent_id)
        query = select(AgentMemory).where(AgentMemory.agent_id == agent_id)
        if owner is not None:
            query = query.where(AgentMemory.user_key == owner)
        rows = (
            (await session.execute(query.order_by(AgentMemory.created_at.desc()))).scalars().all()
        )
    return [
        {
            "id": str(row.id),
            "kind": row.kind,
            "content": None if row.user_key else row.content,
            "chars": len(row.content),
            # NULL means agent-wide — the difference between "belongs to Alice" and "applies to
            # everyone".
            "owner": row.user_key,
            "created_at": row.created_at.isoformat() if row.created_at else None,
        }
        for row in rows
    ]


@router.delete("/{agent_id}/memory", status_code=200)
async def forget_owner(agent_id: uuid.UUID, owner: str) -> dict[str, int]:
    """Right to be forgotten: delete everything that belongs to a human (ADR-024).

    Without this path administration would have to search for the entries one by one — and a human
    who leaves
    would stay in the prompt. Agent-wide entries stay untouched; they belong to operations, not to
    a person, and are deleted individually."""
    owner = owner.strip()
    if not owner:
        raise ApiError(400, "OWNER_REQUIRED", "owner must name a person")
    async with get_session_factory()() as session:
        await _get_agent(session, agent_id)
        rows = (
            (
                await session.execute(
                    select(AgentMemory).where(
                        AgentMemory.agent_id == agent_id, AgentMemory.user_key == owner
                    )
                )
            )
            .scalars()
            .all()
        )
        for row in rows:
            await session.delete(row)
        await session.commit()
    return {"deleted": len(rows)}


@router.delete("/{agent_id}/memory/{entry_id}", status_code=204)
async def delete_memory_entry(agent_id: uuid.UUID, entry_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await session.get(AgentMemory, entry_id)
        if row is None or row.agent_id != agent_id:
            raise ApiError(404, "MEMORY_NOT_FOUND", f"Memory entry {entry_id} not found")
        await session.delete(row)
        await session.commit()
