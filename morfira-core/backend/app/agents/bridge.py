"""Agents for Morfira (ADR-086): lookup by name, personal agents from templates.

The bridge ``/v1/morfira/agents…`` (``api/routes/morfira_agents.py``) addresses agents by their
**name** — that is how Morfira knows them in steps and elements, and how they travel in an
app's bundle. Administration works with identifiers; this service translates.

**Personal agents**: a person derives their own agent
from a
**template** (``is_template``). Tools, skills, knowledge, model, profile,
work instruction and output schema come **from the template** — the person determines only what the
template releases (variables according to ``param_policy``), plus their own instruction, schedule
and pause
(:data:`PERSONAL_FIELDS`). The person is responsible for it themselves, it runs for at most 90 days
(E18) and can
never do more than the template.

**"Never more than the template" holds when changing as well as when deriving** (ADR-093):
:func:`personal_patch`
is the one place through which every change over the bridge goes. The MCP servers of the template do
not
travel along, and for personal agents there is no heartbeat for the time being — both would carry an
access that does not belong to the person (``admin_agents._require_personal_bounds``).

**Permissions are granted only by the instance admin** (ADR-109): tools, skills, knowledge, MCP
servers, model, a
parent agent outside the own app, app and the template property (:data:`GRANT_FIELDS`). Whoever
changes over
the bridge without an admin marker — an app manager — may keep or remove them,
but not add them (:func:`check_grants`). Until then Morfira passed the whole body through, and
an app manager could give their agent the MCP server of a foreign app.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any

from sqlalchemy import delete, select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Agent, AgentMemory

if TYPE_CHECKING:
    from app.api.routes.admin_agents import AgentPatch

#: ADR-093: What on the personal agent belongs to **the person**. Everything else comes from the
#: template
#: and cannot be changed over the bridge — for nobody, not even for an admin at the
#: workstation: whoever wants more changes the template or builds an agent of the instance.
PERSONAL_FIELDS = frozenset({"personal_instructions", "variables", "heartbeat_cron", "paused"})

#: ADR-109: What gives an agent **permissions** — access to data, tools, models or the
#: place in another agent's team. Over the bridge only someone acting as instance admin grants them
#: (admin key or :data:`INSTANCE_ADMIN_HEADER`); everyone else may keep or
#: remove them. Morfira keeps the same list (`agenten-rechte.ts`, `RECHTE_FELDER`); guard there.
GRANT_FIELDS = frozenset(
    {"tools", "skills", "collections", "mcp_servers", "model", "parent", "app_slug", "is_template"}
)

#: ADR-109: With this header Morfira says that the person behind ``X-End-User`` is instance admin.
#: Unsigned like ``X-End-User`` (ADR-018: whoever has the ``act_as`` key is Morfira) — the header
#: does not make the boundary forgery-proof, but **closed on failure**: if Morfira forgets
#: it, even the admin gets 403, and never does a manager get the permissions of an admin.
INSTANCE_ADMIN_HEADER = "x-morfira-instance-admin"

#: E18: A personal agent runs for this long at most, then the person has to extend it.
PERSONAL_MAX_DAYS = 90


async def agent_id_by_name(name: str) -> uuid.UUID:
    async with get_session_factory()() as session:
        row = (
            await session.execute(
                select(Agent.id).where(Agent.name == name, Agent.deleted_at.is_(None))
            )
        ).scalar_one_or_none()
    if row is None:
        raise ApiError(404, "AGENT_NOT_FOUND", f"Agent '{name}' not found")
    return row


def summary(serialized: dict[str, Any]) -> dict[str, Any]:
    """What Morfira needs for selection lists, oversight and permission checks — without prompt
    contents."""
    return {
        "name": serialized["name"],
        "parent": serialized.get("parent"),
        "model": serialized.get("model"),
        "profile": (serialized.get("profile_md") or "")[:300],
        "active": serialized.get("active"),
        "paused": serialized.get("paused"),
        "responsible": serialized.get("responsible"),
        "app_slug": serialized.get("app_slug"),
        "is_template": serialized.get("is_template"),
        "template_of": serialized.get("template_of"),
        "owner": serialized.get("owner"),
        "expires_at": serialized.get("expires_at"),
        "heartbeat_enabled": serialized.get("heartbeat_enabled"),
        "heartbeat_cron": serialized.get("heartbeat_cron"),
        "has_output_schema": bool(serialized.get("output_schema")),
        "output_schema": serialized.get("output_schema") or {},
        "tools": [t["tool"] for t in serialized.get("tools", [])],
        "mcp_servers": serialized.get("mcp_servers", []),
        "playbook_suggestion": bool(serialized.get("playbook_suggestion")),
        "template_missing": bool(serialized.get("template_missing")),
    }


#: What the effective view takes over from the template — the representation of
#: `personal.INHERITED`.
_FROM_TEMPLATE = (
    "model",
    "profile_md",
    "playbook_md",
    "temperature",
    "max_iterations",
    "max_tokens_per_day",
    "output_schema",
    "pre_search",
    "prompts",
    "tools",
    "skills",
    "collections",
    "param_policy",
)


def effective(item: dict[str, Any], by_name: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """A personal agent as it **runs** (ADR-094): what belongs to the template comes from the
    template
    — the same rule as `personal.inherit`, here for display and comparison. Otherwise Morfira would
    show
    the state of the day of deriving, and a form would send it back as "unchanged".

    ``by_name`` are all agents in their representation; the template's ``servers`` count only as far
    as
    they work on behalf of a person (the callers do not know that via ``item['_forwarding']`` — the
    list
    therefore already arrives filtered from :func:`effective_views`)."""
    if not item.get("owner") or not item.get("template_of"):
        return item
    template = by_name.get(item["template_of"])
    if template is None or not template.get("is_template") or not template.get("active"):
        return {**item, "template_missing": True, "tools": [], "mcp_servers": []}
    from app.agents.personal import merged_variables

    return {
        **item,
        **{key: template.get(key) for key in _FROM_TEMPLATE},
        "variables": merged_variables(
            template.get("variables") or {},
            template.get("param_policy") or {},
            item.get("variables") or {},
        ),
        "mcp_servers": list(template.get("_forwarding_servers", [])),
        "template_missing": False,
    }


async def effective_views() -> list[dict[str, Any]]:
    """All agents in their effective representation — the basis of every answer of the bridge."""
    from app.api.routes.admin_agents import list_agents
    from app.db.models import McpServer

    items = await list_agents()
    async with get_session_factory()() as session:
        forwarding = set(
            (await session.execute(select(McpServer.name).where(McpServer.forward_end_user)))
            .scalars()
            .all()
        )
    by_name = {
        item["name"]: {
            **item,
            "_forwarding_servers": [s for s in item.get("mcp_servers", []) if s in forwarding],
        }
        for item in items
    }
    return [effective(item, by_name) for item in items]


async def schedule_times() -> dict[str, dict[str, str | None]]:
    """Per agent: when its schedule last ran and when it is due next (ADR-113).

    ``next_run_at`` only where a run would really start: schedule switched on, agent active and
    not paused, agents not stopped — a time next to a switched-off schedule would be a promise
    nobody keeps. Read here and not in the serialization of an agent: that one feeds the version
    snapshots, and a timestamp that moves with every cycle is no configuration.
    """
    from app.autonomy.heartbeat import next_due, schedule_anchor, schedule_zone
    from app.db.settings_service import get_settings_service

    running = get_settings_service().get_bool("agents_enabled", True)
    zone = schedule_zone()
    now = datetime.now(UTC)
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(
                    Agent.name,
                    Agent.heartbeat_cron,
                    Agent.heartbeat_enabled,
                    Agent.last_heartbeat_at,
                    Agent.heartbeat_since,
                    Agent.active,
                    Agent.paused,
                ).where(Agent.deleted_at.is_(None))
            )
        ).all()
    times: dict[str, dict[str, str | None]] = {}
    for name, cron, enabled, last, since, active, paused in rows:
        due = (
            next_due(cron, schedule_anchor(last, since), now, zone)
            if running and enabled and cron and active and not paused
            else None
        )
        if last is not None and last.tzinfo is None:
            last = last.replace(tzinfo=UTC)
        times[name] = {
            "last_heartbeat_at": last.isoformat() if last is not None else None,
            "next_run_at": due.astimezone(UTC).isoformat() if due is not None else None,
        }
    return times


def _same(key: str, wanted: Any, current: Any) -> bool:
    """Does the caller mean by ``wanted`` the state that already applies?

    Read generously, and that is harmless: a locked field is **never** applied. This
    comparison only decides whether a field sent along silently drops out (a form that sends back
    the
    whole agent) or is rejected with 403 (someone wanted to change it)."""
    if key == "tools":

        def norm(items: Any) -> list[tuple[str, str, bool]]:
            return sorted(
                (
                    str(t.get("tool")),
                    str(sorted((t.get("config_override") or {}).items())),
                    bool(t.get("require_approval")),
                )
                for t in (items or [])
            )

        return norm(wanted) == norm(current)
    if key == "prompts":

        def blocks(items: Any) -> list[tuple[str, str]]:
            ordered = sorted(
                enumerate(items or []), key=lambda p: (p[1].get("order_index", 0), p[0])
            )
            return [(str(p.get("type")), str(p.get("content"))) for _, p in ordered]

        return blocks(wanted) == blocks(current)
    if key in {"skills", "collections", "mcp_servers"}:
        return sorted(wanted or []) == sorted(current or [])
    if isinstance(wanted, str) or isinstance(current, str):
        return (wanted or "").strip() == (current or "").strip()
    return (wanted or None) == (current or None)


async def personal_patch(name: str, body: AgentPatch) -> AgentPatch:
    """The change that is allowed on this agent over the bridge (ADR-093).

    For an ordinary agent: ``body`` unchanged — who may change it is decided by Morfira.
    For a **personal** one only :data:`PERSONAL_FIELDS` remain; another field that deviates from the
    state is ``403 PERSONAL_AGENT_LOCKED``. Variables go through the same chokepoint as on
    a run (``param_policy``) and are **merged**: what the change does not name stays."""
    from app.agents.params import override_errors
    from app.api.routes.admin_agents import (
        PERSONAL_HEARTBEAT_MESSAGE,
        AgentPatch,
        _serialize,  # noqa: PLC2701 — dieselbe Darstellung
    )

    async with get_session_factory()() as session:
        row = (
            await session.execute(
                select(Agent).where(Agent.name == name, Agent.deleted_at.is_(None))
            )
        ).scalar_one_or_none()
        if row is None:
            raise ApiError(404, "AGENT_NOT_FOUND", f"Agent '{name}' not found")
        if not row.owner:
            return body
        own = await _serialize(session, row)
    # Compared is what Morfira **shows**: the effective view from the template (ADR-094)
    current = next((a for a in await effective_views() if a["name"] == name), own)
    changes = body.model_dump(exclude_unset=True)
    if changes.get("heartbeat_enabled") is True:
        raise ApiError(409, "PERSONAL_HEARTBEAT_DISABLED", PERSONAL_HEARTBEAT_MESSAGE)
    locked = sorted(
        key
        for key, value in changes.items()
        if key not in PERSONAL_FIELDS and not _same(key, value, current.get(key))
    )
    if locked:
        raise ApiError(
            403,
            "PERSONAL_AGENT_LOCKED",
            "These fields come from the template and cannot be changed on the personal agent: "
            f"{', '.join(locked)}",
        )
    allowed = {key: value for key, value in changes.items() if key in PERSONAL_FIELDS}
    if "variables" in allowed:
        before = current.get("variables") or {}
        wanted = allowed["variables"] or {}
        diff = {k: v for k, v in wanted.items() if k not in before or before[k] != v}
        errors = override_errors(before, current.get("param_policy") or {}, diff)
        if errors:
            raise ApiError(400, "PARAM_NOT_ALLOWED", "; ".join(errors))
        # Only what the person has set **themselves** is stored — the rest comes from the template
        # on every
        # run (ADR-094). Otherwise a save would freeze the state of the template.
        allowed["variables"] = {**(own.get("variables") or {}), **diff}
    return AgentPatch(**allowed)


def widened_grants(
    changes: dict[str, Any], current: dict[str, Any], agents: dict[str, dict[str, Any]]
) -> list[str]:
    """The fields from :data:`GRANT_FIELDS` with which ``changes`` gives the agent **more** than it
    has
    in ``current`` (ADR-109). Less or equal is free: a form sends back the whole
    agent, and whoever removes an access only restricts.

    ``agents`` are the agents by name (for the parent agent): a place in the team gives the
    agent the task of the parent agent — allowed only under an agent of the same app."""
    out: list[str] = []
    for key in ("skills", "collections", "mcp_servers"):
        if key in changes and set(changes[key] or []) - set(current.get(key) or []):
            out.append(key)
    if "tools" in changes:
        before = {str(t.get("tool")): t for t in current.get("tools") or []}
        for item in changes["tools"] or []:
            old = before.get(str(item.get("tool")))
            if (
                old is None
                or (item.get("config_override") or {}) != (old.get("config_override") or {})
                or (bool(old.get("require_approval")) and not item.get("require_approval"))
            ):
                out.append("tools")
                break
    if "model" in changes and not _same("model", changes["model"], current.get("model")):
        out.append("model")
    if "parent" in changes:
        wanted = (changes["parent"] or "").strip() or None
        if wanted and not _same("parent", wanted, current.get("parent")):
            parent = agents.get(wanted)
            slug = current.get("app_slug")
            if (
                parent is None
                or not slug
                or parent.get("owner")
                or parent.get("is_template")
                or parent.get("app_slug") != slug
            ):
                out.append("parent")
    if "app_slug" in changes and not _same(
        "app_slug", changes["app_slug"], current.get("app_slug")
    ):
        out.append("app_slug")
    if changes.get("is_template") and not current.get("is_template"):
        out.append("is_template")
    return out


def _grant_error(fields: list[str]) -> ApiError:
    return ApiError(
        403,
        "AGENT_GRANT_ADMIN_ONLY",
        "These fields give the agent permissions, and only an instance admin grants them: "
        f"{', '.join(sorted(set(fields)))}. You may keep them or remove them.",
    )


async def check_grants(name: str | None, changes: dict[str, Any]) -> None:
    """Rejects when a change without an admin marker **adds** permissions (ADR-109).

    ``name=None`` means creating: it is compared with an empty agent of the same app, and an
    agent without an app (one of the whole instance) belongs to the admin only. A personal agent has
    already
    gone through :func:`personal_patch` — it has no permission fields left."""
    from app.api.routes.admin_agents import list_agents

    agents = {a["name"]: a for a in await list_agents()}
    if name is None:
        slug = (changes.get("app_slug") or "").strip() or None
        if slug is None:
            raise _grant_error(["app_slug"])
        current: dict[str, Any] = {"app_slug": slug}
    else:
        found = agents.get(name)
        if found is None:
            raise ApiError(404, "AGENT_NOT_FOUND", f"Agent '{name}' not found")
        if found.get("owner"):
            return
        current = found
    fields = widened_grants(changes, current, agents)
    if fields:
        raise _grant_error(fields)


async def derive_personal(
    template: str,
    owner: str,
    name: str,
    *,
    instructions: str = "",
    variables: dict[str, Any] | None = None,
    heartbeat_cron: str | None = None,
    heartbeat_enabled: bool = False,
    days: int = PERSONAL_MAX_DAYS,
) -> dict[str, Any]:
    """Creates the personal agent ``name`` from the template ``template``."""
    from app.agents.params import with_overrides
    from app.agents.registry import get_agent_registry
    from app.api.routes.admin_agents import (
        PERSONAL_INSTRUCTIONS_MAX,
        AgentIn,
        AgentToolIn,
        PromptIn,
        create_agent,
    )

    owner = owner.strip()
    if not owner:
        raise ApiError(400, "OWNER_REQUIRED", "A personal agent needs an owner")
    if heartbeat_enabled:
        from app.api.routes.admin_agents import PERSONAL_HEARTBEAT_MESSAGE

        raise ApiError(409, "PERSONAL_HEARTBEAT_DISABLED", PERSONAL_HEARTBEAT_MESSAGE)
    resolved = await get_agent_registry().get(template)
    if resolved is None or not resolved.is_template:
        raise ApiError(404, "TEMPLATE_NOT_FOUND", f"'{template}' is not an active template")
    # Only what the template releases — the same chokepoint as on a run.
    with_overrides(resolved, variables)
    days = max(1, min(days, PERSONAL_MAX_DAYS))
    from app.api.routes.admin_agents import _serialize  # noqa: PLC2701 — dieselbe Darstellung

    async with get_session_factory()() as session:
        row = await session.get(Agent, resolved.id)
        assert row is not None
        source = await _serialize(session, row)
    prompts = [PromptIn(**p) for p in source.get("prompts", [])]
    body = AgentIn(
        name=name,
        model=source.get("model"),
        profile_md=source.get("profile_md") or "",
        playbook_md=source.get("playbook_md"),
        # Only what the person sets themselves — the rest comes from the template on every run
        # (ADR-094); a copy would freeze the state of the template.
        variables=dict(variables or {}),
        temperature=source.get("temperature"),
        max_iterations=source.get("max_iterations") or 5,
        max_tokens_per_day=source.get("max_tokens_per_day"),
        output_schema=source.get("output_schema") or {},
        pre_search=bool(source.get("pre_search")),
        heartbeat_cron=heartbeat_cron,
        heartbeat_enabled=False,
        prompts=prompts,
        tools=[AgentToolIn(**t) for t in source.get("tools", [])],
        skills=list(source.get("skills", [])),
        collections=list(source.get("collections", [])),
        # ADR-093: The MCP servers of the template do **not** travel along. A server carries a fixed
        # access — an app's toolbox that of a project —, and the personal agent
        # would thereby act in Morfira with more permissions than the person it belongs to.
        mcp_servers=[],
        responsible=owner,
        app_slug=source.get("app_slug"),
        param_policy=source.get("param_policy") or {},
    )
    revived = await _revive_removed(
        name, owner, template, instructions, variables, heartbeat_cron, days
    )
    if revived is not None:
        return revived
    created = await create_agent(body)
    async with get_session_factory()() as session:
        row = await session.get(Agent, uuid.UUID(created["id"]))
        assert row is not None
        expires = datetime.now(UTC) + timedelta(days=days)
        row.owner = owner
        row.template_of = template
        row.expires_at = expires
        row.personal_instructions = instructions.strip()[:PERSONAL_INSTRUCTIONS_MAX] or None
        await session.commit()
    get_agent_registry().invalidate()
    return {
        **created,
        "owner": owner,
        "template_of": template,
        "expires_at": expires.isoformat(),
        "personal_instructions": instructions.strip()[:PERSONAL_INSTRUCTIONS_MAX] or None,
    }


async def _revive_removed(
    name: str,
    owner: str,
    template: str,
    instructions: str,
    variables: dict[str, Any] | None,
    heartbeat_cron: str | None,
    days: int,
) -> dict[str, Any] | None:
    """Brings back the **removed** personal agent ``name`` of the same person (ADR-096).

    Agents are soft-deleted (their runs stay traceable), but their name stays
    unique — a removed assistant would thus block forever the name under which the person
    wants to set it up anew. Only what belonged to the same person from the same template is
    brought back; everything else stays an occupied name (409). What the person had set does not
    apply any longer: the agent comes back as if newly created.
    """
    from app.agents.registry import get_agent_registry
    from app.api.routes.admin_agents import (
        PERSONAL_INSTRUCTIONS_MAX,
        _serialize,  # noqa: PLC2701 — dieselbe Darstellung
    )

    async with get_session_factory()() as session:
        row = (
            await session.execute(
                select(Agent).where(Agent.name == name, Agent.deleted_at.is_not(None))
            )
        ).scalar_one_or_none()
        if row is None or row.owner != owner or row.template_of != template:
            return None
        expires = datetime.now(UTC) + timedelta(days=days)
        row.deleted_at = None
        row.active = True
        row.expires_at = expires
        row.responsible = owner
        row.variables = dict(variables or {})
        row.heartbeat_cron = heartbeat_cron
        row.heartbeat_enabled = False
        row.personal_instructions = instructions.strip()[:PERSONAL_INSTRUCTIONS_MAX] or None
        await session.commit()
        await session.refresh(row)
        serialized = await _serialize(session, row)
    get_agent_registry().invalidate()
    return {
        **serialized,
        "owner": owner,
        "template_of": template,
        "expires_at": expires.isoformat(),
        "personal_instructions": instructions.strip()[:PERSONAL_INSTRUCTIONS_MAX] or None,
    }


async def forget_personal(agent_id: uuid.UUID, *, forget_memory: bool = False) -> int:
    """Cleans up when removing a **personal** agent (ADR-096, ADR-097).

    The memory hangs on the person, not on this agent (``person_memory``): it stays
    when the agent goes — a new assistant knows the person again. ``forget_memory`` deletes it too
    at the person's request. What the agent itself still holds in ``agent_memory`` (from the time
    before
    ADR-097) is deleted in any case: after the soft removal nobody could reach it anymore.
    An ordinary agent is not affected."""
    from app.agents import person_memory

    async with get_session_factory()() as session:
        row = await session.get(Agent, agent_id)
        if row is None or not row.owner:
            return 0
        owner = row.owner
        result = await session.execute(delete(AgentMemory).where(AgentMemory.agent_id == agent_id))
        await session.commit()
    deleted = int(getattr(result, "rowcount", 0) or 0)
    if forget_memory:
        deleted += await person_memory.forget_all(owner)
    return deleted


async def extend_personal(name: str, days: int = PERSONAL_MAX_DAYS) -> str:
    """Extends a personal agent by 90 days at most from today (E18)."""
    from app.agents.registry import get_agent_registry

    days = max(1, min(days, PERSONAL_MAX_DAYS))
    async with get_session_factory()() as session:
        row = (
            await session.execute(
                select(Agent).where(Agent.name == name, Agent.deleted_at.is_(None))
            )
        ).scalar_one_or_none()
        if row is None or not row.owner:
            raise ApiError(404, "PERSONAL_AGENT_NOT_FOUND", f"'{name}' is not a personal agent")
        row.expires_at = datetime.now(UTC) + timedelta(days=days)
        await session.commit()
        expires = row.expires_at
    get_agent_registry().invalidate()
    return expires.isoformat()
