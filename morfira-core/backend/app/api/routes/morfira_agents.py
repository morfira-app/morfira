"""Bridge to Morfira for agents (ADR-086).

Morfira is the place where people build, start and oversee agents. Up to
here that only worked through administration with the **admin key** — for instance admins. For
every person's oversight, the workflow step, the page element and an app's agents, Morfira's
**server** needs a path that does not hang on this key: the same group of endpoints as operating
state, bookings and events (``/v1/morfira/…``), only for ``act_as`` (Morfira's server) and
``admin``.

**Who may do what is decided by Morfira** — it knows roles, app managers and those responsible; the
Core only knows keys. The bridge trusts Morfira's server as it does with the note anchors (ADR-063)
and writes into the record **for whom** it acts (``X-End-User`` → ``started_by``,
``decided_by``). An ordinary key gets 403.
"""

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from app.agents import autonomy, bridge, person_memory, questions, runs
from app.agents.params import describe, with_overrides
from app.agents.registry import get_agent_registry
from app.agents.run_values import RUN_STATUSES, RUN_TRIGGERS, TRIGGER_ANSWER, TRIGGER_SUBAGENT
from app.api.agent_run_response import respond
from app.api.auth import SCOPE_ACT_AS, SCOPE_ADMIN, require_api_key
from app.api.rate_limit import rate_limit
from app.api.routes import (
    admin_agents,
    admin_approval_rules,
    admin_knowledge,
    admin_mcp,
    admin_models,
    admin_skills,
    admin_tools,
)
from app.autonomy import approval_rules, approvals
from app.autonomy.audit import audit
from app.core.errors import ApiError
from app.db import agent_activity_service, monitoring_service
from app.db.database import get_session_factory
from app.db.models import AgentRun
from app.db.settings_service import get_settings_service

router = APIRouter(
    prefix="/v1/morfira",
    tags=["morfira"],
    dependencies=[
        Depends(require_api_key),
        Depends(rate_limit("gateway", "rate_limit_gateway_per_minute", 120)),
    ],
)

#: Trigger of a run that Morfira starts (step, element, workplace, person).
TRIGGER_MORFIRA = "morfira"


def _guard(request: Request) -> None:
    scopes = {str(scope) for scope in getattr(request.state, "scopes", ())}
    if not scopes & {SCOPE_ACT_AS, SCOPE_ADMIN}:
        raise ApiError(
            403,
            "AGENT_BRIDGE_FORBIDDEN",
            "Only the Morfira server key (act_as) or an admin key may use the agent bridge",
        )


def _instance_admin(request: Request) -> bool:
    """Does the call act as instance admin (ADR-109)? An admin key always; Morfira's key
    (``act_as``) only if Morfira says so with :data:`bridge.INSTANCE_ADMIN_HEADER`."""
    scopes = {str(scope) for scope in getattr(request.state, "scopes", ())}
    if SCOPE_ADMIN in scopes:
        return True
    return (request.headers.get(bridge.INSTANCE_ADMIN_HEADER) or "").strip().lower() == "true"


def _person(request: Request) -> str:
    return (getattr(request.state, "end_user", None) or "").strip() or "morfira"


async def _serialized(name: str) -> dict[str, Any]:
    """The agent as it runs — a personal one with what its template says today
    (ADR-094)."""
    agent_id = await bridge.agent_id_by_name(name)
    for item in await bridge.effective_views():
        if item["id"] == str(agent_id):
            return item
    raise ApiError(404, "AGENT_NOT_FOUND", f"Agent '{name}' not found")


# ── Lesen ───────────────────────────────────────────────────────────────────────────────────


@router.get("/agents")
async def list_agents(
    request: Request,
    app: str | None = Query(default=None, max_length=100),
    owner: str | None = Query(default=None, max_length=200),
) -> dict[str, Any]:
    """All agents as an overview (without prompt contents); ``app``/``owner`` narrow it down."""
    _guard(request)
    items = [bridge.summary(a) for a in await bridge.effective_views()]
    if app is not None:
        items = [a for a in items if a["app_slug"] == app]
    if owner is not None:
        items = [a for a in items if a["owner"] == owner]
    # ADR-113: when the schedule last ran and when it is due next — what happens by itself.
    times = await bridge.schedule_times()
    for item in items:
        item.update(times.get(item["name"], {"last_heartbeat_at": None, "next_run_at": None}))
    return {
        "agents_enabled": get_settings_service().get_bool("agents_enabled", True),
        # ADR-093: the schedules apply in this time zone — Morfira writes it along.
        "heartbeat_timezone": get_settings_service().get_str("heartbeat_timezone", "UTC") or "UTC",
        "agents": items,
    }


@router.get("/agents/{name}")
async def get_agent(name: str, request: Request) -> dict[str, Any]:
    """The whole configuration — for the workplace — together with what a caller may set."""
    _guard(request)
    item = await _serialized(name)
    resolved = await get_agent_registry().get(name)
    item["parameters"] = describe(resolved) if resolved is not None else []
    # ADR-119: how far it acts on its own — derived from tools, approvals and rules, never set.
    agent_id = uuid.UUID(str(item["id"]))
    level = (await autonomy.autonomy_levels({agent_id: name})).get(agent_id)
    item["autonomy"] = (
        {k: level[k] for k in ("level", "outward_tools", "rules")} if level is not None else None
    )
    return item


@router.get("/agents/{name}/runs")
async def agent_runs(
    name: str, request: Request, limit: int = Query(default=20, ge=1, le=200)
) -> list[dict[str, Any]]:
    _guard(request)
    return await monitoring_service.list_runs(limit=limit, agent=name)


@router.get("/agent-runs/{run_id}")
async def agent_run(run_id: uuid.UUID, request: Request) -> dict[str, Any]:
    _guard(request)
    detail = await monitoring_service.run_detail(run_id)
    if detail is None:
        raise ApiError(404, "RUN_NOT_FOUND", "Agent run not found")
    return detail


@router.get("/agent-catalog")
async def catalog(request: Request) -> dict[str, Any]:
    """What an agent can get: tools with category, MCP servers — for the selection."""
    _guard(request)
    tools = await admin_tools.list_tools()
    servers = await admin_mcp.list_servers()
    return {
        "tools": [
            {
                "name": t["name"],
                "description": t["description"],
                "kind": t["kind"],
                "category": t["category"],
                "requires_approval": t["requires_approval"],
                "active": t["active"],
            }
            for t in tools
        ],
        "mcp_servers": [{"name": s["name"], "active": s.get("active", True)} for s in servers],
        "models": [m.name for m in await admin_models.list_models()],
        "skills": [s["name"] for s in await admin_skills.list_skills()],
        "collections": [c["name"] for c in await admin_knowledge.list_collections()],
    }


# ── Bauen ───────────────────────────────────────────────────────────────────────────────────


@router.post("/agents", status_code=201)
async def create_agent(body: admin_agents.AgentIn, request: Request) -> dict[str, Any]:
    _guard(request)
    # ADR-109: only the instance admin grants permissions — an app manager creates an agent of their
    # app without tools, knowledge, MCP servers and model; the admin gives it those.
    if not _instance_admin(request):
        await bridge.check_grants(None, body.model_dump())
    return await admin_agents.create_agent(body)


@router.put("/agents/{name}")
async def update_agent(
    name: str, body: admin_agents.AgentPatch, request: Request
) -> dict[str, Any]:
    _guard(request)
    # ADR-093: on a personal agent only what belongs to the person remains.
    body = await bridge.personal_patch(name, body)
    # ADR-109: … and on every other one only the instance admin adds permissions.
    if not _instance_admin(request):
        await bridge.check_grants(name, body.model_dump(exclude_unset=True))
    await admin_agents.update_agent(await bridge.agent_id_by_name(name), body)
    # The response is what applies now — for a personal agent together with the template (ADR-094).
    return await _serialized(name)


@router.delete("/agents/{name}", status_code=204)
async def delete_agent(name: str, request: Request, forget_memory: bool = False) -> None:
    """Removes an agent. The memory of a personal agent is the person's and stays
    with them (ADR-097, E15) — ``forget_memory`` deletes it too at their request."""
    _guard(request)
    agent_id = await bridge.agent_id_by_name(name)
    await bridge.forget_personal(agent_id, forget_memory=forget_memory)
    await admin_agents.delete_agent(agent_id)


class PersonalIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    owner: str = Field(min_length=1, max_length=200)
    instructions: str = Field(default="", max_length=4000)
    variables: dict[str, Any] = Field(default_factory=dict)
    heartbeat_cron: str | None = Field(default=None, max_length=100)
    heartbeat_enabled: bool = False
    days: int = Field(default=bridge.PERSONAL_MAX_DAYS, ge=1, le=bridge.PERSONAL_MAX_DAYS)


@router.post("/agents/{template}/personal", status_code=201)
async def derive_personal(template: str, body: PersonalIn, request: Request) -> dict[str, Any]:
    """A personal agent from a template (E17/E18)."""
    _guard(request)
    return await bridge.derive_personal(
        template,
        body.owner,
        body.name,
        instructions=body.instructions,
        variables=body.variables,
        heartbeat_cron=body.heartbeat_cron,
        heartbeat_enabled=body.heartbeat_enabled,
        days=body.days,
    )


@router.post("/agents/{name}/apply-suggestion")
async def apply_suggestion(name: str, request: Request) -> dict[str, Any]:
    """Adopt the proposal (reflection or ACE) as a work instruction — a human
    decides."""
    _guard(request)
    return await admin_agents.apply_suggestion(await bridge.agent_id_by_name(name))


@router.post("/agents/{name}/extend")
async def extend_personal(name: str, request: Request) -> dict[str, Any]:
    _guard(request)
    return {"expires_at": await bridge.extend_personal(name)}


# ── Toolbox of an app (I3) ────────────────────────────────────────────────────────────────────


class ToolboxIn(BaseModel):
    """An MCP server that Morfira created for **one** agent: Morfira's own MCP endpoint
    with the token of an access that knows only the agent's app and names the agent's
    responsible person."""

    server: str = Field(min_length=1, max_length=100)
    endpoint: str = Field(min_length=1, max_length=500)
    token: str = Field(min_length=10, max_length=500)


@router.post("/agents/{name}/toolbox")
async def connect_toolbox(name: str, body: ToolboxIn, request: Request) -> dict[str, Any]:
    """Creates the MCP server (or renews its token), discovers its tools and assigns it
    to the agent. The category of the tools comes from Morfira's `readOnlyHint` — whatever writes
    needs an approval (audit S-07)."""
    _guard(request)
    agent_id = await bridge.agent_id_by_name(name)
    if (await _serialized(name)).get("owner"):
        # ADR-093: the toolbox's access belongs to the app, not the person — rejected
        # **before** a server with this token is created.
        raise ApiError(409, "PERSONAL_AGENT_NO_MCP", admin_agents.PERSONAL_MCP_MESSAGE)
    headers = {"Authorization": f"Bearer {body.token}"}
    existing = next((s for s in await admin_mcp.list_servers() if s["name"] == body.server), None)
    if existing is None:
        created = await admin_mcp.create_server(
            admin_mcp.McpServerIn(
                name=body.server, transport="http", endpoint=body.endpoint, headers=headers
            )
        )
        server_id = uuid.UUID(created["id"])
    else:
        server_id = uuid.UUID(existing["id"])
        await admin_mcp.change_server(
            server_id,
            admin_mcp.McpServerPatch(endpoint=body.endpoint, headers=headers, active=True),
            toolbox=True,
        )
    # ADR-118: Morfira set this server up itself — its proposal tools need no second approval in
    # the Core. Marked before the discovery, which sets the categories from it.
    await admin_mcp.mark_toolbox(server_id)
    discovered = await admin_mcp.discover_tools(server_id)
    current = await _serialized(name)
    servers = sorted(set(current.get("mcp_servers", [])) | {body.server})
    await admin_agents.update_agent(agent_id, admin_agents.AgentPatch(mcp_servers=servers))
    return {"server": body.server, "tools": discovered.get("tools", []), "mcp_servers": servers}


class OnBehalfIn(BaseModel):
    """Morfira's MCP endpoint **on behalf of** (ADR-094): an access for the Core that may do nothing
    itself. The Core names the person per call, Morfira computes their permissions."""

    server: str = Field(min_length=1, max_length=100)
    endpoint: str = Field(min_length=1, max_length=500)
    token: str = Field(min_length=10, max_length=500)
    #: Agents (templates) that get the server — in addition to those that already have it.
    agents: list[str] = Field(default_factory=list, max_length=50)


@router.post("/on-behalf-server")
async def connect_on_behalf(body: OnBehalfIn, request: Request) -> dict[str, Any]:
    """Creates the server (or renews its token), discovers its tools and gives it to the named
    agents. It carries ``forward_end_user``: without a person the Core does not call it, and a
    personal agent inherits it from its template, because it carries no access of its own."""
    _guard(request)
    headers = {"Authorization": f"Bearer {body.token}"}
    existing = next((s for s in await admin_mcp.list_servers() if s["name"] == body.server), None)
    if existing is None:
        created = await admin_mcp.create_server(
            admin_mcp.McpServerIn(
                name=body.server,
                transport="http",
                endpoint=body.endpoint,
                headers=headers,
                forward_end_user=True,
            )
        )
        server_id = uuid.UUID(created["id"])
    else:
        server_id = uuid.UUID(existing["id"])
        await admin_mcp.update_server(
            server_id,
            admin_mcp.McpServerPatch(
                endpoint=body.endpoint, headers=headers, active=True, forward_end_user=True
            ),
        )
    discovered = await admin_mcp.discover_tools(server_id)
    attached: list[str] = []
    for name in body.agents:
        agent_id = await bridge.agent_id_by_name(name)
        current = next(
            (a for a in await admin_agents.list_agents() if a["id"] == str(agent_id)), None
        )
        if current is None or current.get("owner"):
            continue  # a personal agent inherits it — it never gets it itself (ADR-093)
        servers = sorted(set(current.get("mcp_servers", [])) | {body.server})
        await admin_agents.update_agent(agent_id, admin_agents.AgentPatch(mcp_servers=servers))
        attached.append(name)
    get_agent_registry().invalidate()
    return {"server": body.server, "tools": discovered.get("tools", []), "agents": attached}


@router.post("/on-behalf-server/{server}/discover")
async def rediscover_on_behalf(server: str, request: Request) -> dict[str, Any]:
    """Re-reads the tools of the on-behalf server (ADR-104) — without a new token. Morfira
    calls this after an update: a tool that the new version offers would otherwise only arrive at
    the next time the assistant is enabled. Only for a server with ``forward_end_user``."""
    _guard(request)
    existing = next((s for s in await admin_mcp.list_servers() if s["name"] == server), None)
    if existing is None or not existing.get("forward_end_user"):
        raise ApiError(404, "SERVER_NOT_FOUND", f"No server on behalf of '{server}'")
    discovered = await admin_mcp.discover_tools(uuid.UUID(existing["id"]))
    get_agent_registry().invalidate()
    return {"server": server, "tools": discovered.get("tools", [])}


# ── Starten, beobachten, abbrechen ──────────────────────────────────────────────────────────


class HistoryMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=20000)


#: This many earlier contributions a run takes along at most (ADR-095) — the caller trims, the Core
#: only rejects what is obviously no longer a conversation.
HISTORY_MAX = 40


class BridgeRunIn(BaseModel):
    question: str = Field(min_length=1, max_length=20000)
    variables: dict[str, Any] = Field(default_factory=dict)
    mode: Literal["wait", "stream", "background"] = "wait"
    #: ADR-095: the conversation up to here. Only `user` and `assistant` — a system message or a
    #: tool result cannot be slipped to the agent by the caller this way.
    history: list[HistoryMessage] = Field(default_factory=list, max_length=HISTORY_MAX)
    #: ADR-101: the names of the other accounts. The memory's content rule uses them to recognize
    #: a bare first name as a person. Only for this run, stored nowhere.
    people: list[Annotated[str, Field(max_length=80)]] = Field(
        default_factory=list, max_length=person_memory.PEOPLE_MAX
    )
    #: ADR-102: No earlier answer in the history called a tool — so the history carries
    #: no third-party text and does not taint the run. Without a statement, a history with answers
    #: counts as tainted (safe default).
    history_clean: bool = False
    #: ADR-116: the run this one repeats — same agent, a root run. The repetition names it as its
    #: predecessor; nothing else of the first run is taken over.
    retry_of: uuid.UUID | None = None
    #: ADR-114: a dry run is a **path** (``/dry-run``), not a field. The field exists only to be
    #: refused — a caller that sets it here would otherwise get a real run without noticing.
    dry_run: bool = False


@router.post("/agents/{name}/run")
async def run_agent(name: str, body: BridgeRunIn, request: Request) -> Any:
    """Starts an agent **on behalf of** the person from ``X-End-User`` (E7 c). Variables only
    as far as ``param_policy`` releases them (``400 PARAM_NOT_ALLOWED``)."""
    if body.dry_run:
        raise ApiError(400, "DRY_RUN_ROUTE", "A dry run is started with /agents/{name}/dry-run")
    return await _start_run(name, body, request, dry_run=False)


@router.post("/agents/{name}/dry-run")
async def dry_run_agent(name: str, body: BridgeRunIn, request: Request) -> Any:
    """The same run as a **dry run** (ADR-114): the agent thinks and reads; what it would change
    is recorded and reported, not done.

    Its own path on purpose: a Core that does not know dry runs answers ``404`` here. A field on
    ``/run`` would be ignored by such a Core — and the rehearsal would silently be a real run."""
    return await _start_run(name, body, request, dry_run=True)


async def _start_run(name: str, body: BridgeRunIn, request: Request, *, dry_run: bool) -> Any:
    _guard(request)
    agent = await get_agent_registry().get(name)
    if agent is None:
        raise ApiError(404, "AGENT_NOT_FOUND", f"Agent '{name}' not found or inactive")
    if body.retry_of is not None:
        await _check_retry_of(body.retry_of, agent.id)
    agent = with_overrides(agent, body.variables)
    person = _person(request)
    return await respond(
        agent,
        body.question,
        body.mode,
        trigger=TRIGGER_MORFIRA,
        person=person,
        started_by=person if person != "morfira" else None,
        history=[(m.role, m.content) for m in body.history],
        people=person_memory.clean_people(body.people),
        history_clean=body.history_clean,
        dry_run=dry_run,
        previous_run_id=body.retry_of,
    )


async def _check_retry_of(run_id: uuid.UUID, agent_id: uuid.UUID) -> None:
    """ADR-116: only a root run of the same agent can be repeated — the link must not point
    anywhere else."""
    async with get_session_factory()() as session:
        run = await session.get(AgentRun, run_id)
    if run is None or run.agent_id != agent_id or run.trigger == TRIGGER_SUBAGENT:
        raise ApiError(400, "RETRY_OF_UNKNOWN", "The run to repeat is not a run of this agent")


class RatingIn(BaseModel):
    #: +1 of use, -1 not of use, ``null`` takes the feedback back.
    rating: Literal[-1, 1] | None


@router.post("/agent-runs/{run_id}/rating")
async def rate_run(run_id: uuid.UUID, body: RatingIn, request: Request) -> dict[str, Any]:
    """ADR-119: feedback on a run's result, booked to the run. Morfira decides who may (the person
    who started it); the Core keeps one feedback per run — a second replaces the first. Only a root
    run: a sub-agent's answer went to its parent, not to a person."""
    _guard(request)
    async with get_session_factory()() as session:
        run = await session.get(AgentRun, run_id)
        if run is None or run.trigger == TRIGGER_SUBAGENT:
            raise ApiError(404, "RUN_NOT_FOUND", f"Run {run_id} not found")
        run.rating = body.rating
        run.rated_by = _person(request) if body.rating is not None else None
        run.rated_at = datetime.now(UTC) if body.rating is not None else None
        await session.commit()
    audit("run_rated", run_id=str(run_id), rating=body.rating, by=_person(request))
    return {"run_id": str(run_id), "rating": body.rating}


# ── Questions to the responsible person (ADR-117) ─────────────────────────────────────────────────


@router.get("/agent-questions")
async def list_agent_questions(
    request: Request, status: str | None = Query(default="open", max_length=20)
) -> list[dict[str, Any]]:
    """Questions of agents — Morfira shows each person their part (like the approvals)."""
    _guard(request)
    return await questions.list_questions(status or None)


class AnswerIn(BaseModel):
    answer: str = Field(min_length=1, max_length=questions.ANSWER_MAX)


@router.post("/agent-questions/{question_id}/answer")
async def answer_agent_question(
    question_id: uuid.UUID, body: AnswerIn, request: Request
) -> dict[str, Any]:
    """Answers a question — exactly once — and starts the follow-up run on behalf of whoever
    answered (trigger ``answer``, predecessor = the asking run). Who may answer, Morfira decides
    (the responsible person or an admin), as with approvals."""
    _guard(request)
    by = _person(request)
    row, name = await questions.answer(question_id, body.answer, by)
    agent = await get_agent_registry().get(name)
    problem: ApiError | None = None
    if agent is None:
        problem = ApiError(409, "AGENT_NOT_AVAILABLE", f"Agent '{name}' is inactive or gone")
    elif agent.paused:
        problem = ApiError(409, "AGENT_PAUSED", f"Agent '{name}' is paused")
    elif not get_settings_service().get_bool("agents_enabled", True):
        problem = ApiError(503, "AGENTS_DISABLED", "Agents are switched off")
    if problem is not None or agent is None:
        # The answer must not get lost: the question waits again until the agent can run.
        await questions.reopen(question_id)
        raise problem or ApiError(409, "AGENT_NOT_AVAILABLE", f"Agent '{name}' is not available")
    history, followup = questions.followup_task(row, body.answer.strip(), by)
    followup_id = uuid.uuid4()
    await respond(
        agent,
        followup,
        "background",
        trigger=TRIGGER_ANSWER,
        person=by,
        started_by=by if by != "morfira" else None,
        history=history,
        history_clean=not row.tainted,
        previous_run_id=row.run_id,
        run_id=followup_id,
    )
    await questions.note_followup(question_id, followup_id)
    return {**questions.serialize(row, name), "followup_run_id": str(followup_id)}


@router.get("/agent-runs")
async def active_runs(request: Request) -> dict[str, Any]:
    """What is running right now — Morfira shows each person their part."""
    _guard(request)
    return {
        "agents_enabled": get_settings_service().get_bool("agents_enabled", True),
        "runs": runs.list_active(),
    }


@router.post("/agent-runs/{run_id}/cancel", status_code=202)
async def cancel_run(run_id: uuid.UUID, request: Request) -> dict[str, Any]:
    _guard(request)
    if not await runs.cancel(run_id, f"morfira:{_person(request)}"):
        raise ApiError(404, "RUN_NOT_ACTIVE", f"Run {run_id} is not running")
    return {"run_id": str(run_id), "cancelling": True}


@router.post("/agents-control/emergency-stop")
async def emergency_stop(request: Request) -> dict[str, Any]:
    _guard(request)
    await get_settings_service().set("agents_enabled", "false")
    cancelled = await runs.cancel_all(f"morfira:{_person(request)}:not-aus")
    return {"agents_enabled": False, "cancelled": cancelled}


@router.post("/agents-control/resume")
async def resume(request: Request) -> dict[str, Any]:
    _guard(request)
    await get_settings_service().set("agents_enabled", "true")
    return {"agents_enabled": True}


# ── Freigabe-Regeln (ADR-087) ───────────────────────────────────────────────────────────────


@router.get("/approval-rules")
async def list_approval_rules(request: Request, agent: str | None = None) -> list[dict[str, Any]]:
    _guard(request)
    return await approval_rules.list_rules(agent)


@router.post("/approval-rules", status_code=201)
async def create_approval_rule(
    body: admin_approval_rules.ApprovalRuleIn, request: Request
) -> dict[str, Any]:
    _guard(request)
    return await approval_rules.create_rule(
        body.name,
        body.agent,
        body.tool,
        body.conditions,
        body.max_per_day,
        f"morfira:{_person(request)}",
    )


@router.put("/approval-rules/{rule_id}")
async def update_approval_rule(
    rule_id: uuid.UUID, body: admin_approval_rules.ApprovalRulePatch, request: Request
) -> dict[str, Any]:
    _guard(request)
    return await approval_rules.update_rule(rule_id, body.model_dump(exclude_none=True))


@router.delete("/approval-rules/{rule_id}", status_code=204)
async def delete_approval_rule(rule_id: uuid.UUID, request: Request) -> None:
    _guard(request)
    await approval_rules.delete_rule(rule_id)


# ── Activity and metrics (ADR-113) ──────────────────────────────────────────────────────────


def _own_person(request: Request) -> str | None:
    """The person of the call, if Morfira named one — her own personal agents are included."""
    person = _person(request)
    return None if person == "morfira" else person


def _checked(value: str | None, allowed: tuple[str, ...], name: str) -> str | None:
    if value is not None and value not in allowed:
        raise ApiError(400, "INVALID_FILTER", f"Unknown {name} '{value}'")
    return value


@router.get("/agent-activity")
async def agent_activity(
    request: Request,
    agent: Annotated[list[str] | None, Query(max_length=50)] = None,
    app: str | None = Query(default=None, max_length=100),
    all_agents: bool = False,
    visible_to: str | None = Query(default=None, max_length=200),
    visible_app: Annotated[list[str] | None, Query(max_length=200)] = None,
    since: datetime | None = None,
    until: datetime | None = None,
    status: str | None = Query(default=None, max_length=20),
    trigger: str | None = Query(default=None, max_length=20),
    include_subagents: bool = False,
    include_content: bool = True,
    include_dry_runs: bool = False,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    """Runs across agents, with period, filters and paging.

    **The scope is mandatory and fails closed:** ``all_agents=true`` (an instance admin),
    ``visible_to`` (what this person oversees: started by her, under her responsibility, or of an
    app in ``visible_app``) or a list of ``agent``. A call that names none gets 400 — a forgotten
    filter must not turn into "everything". Runs of a personal agent appear only for its owner.
    """
    _guard(request)
    if not all_agents and visible_to is None and not agent:
        raise ApiError(
            400, "SCOPE_REQUIRED", "Name all_agents=true, visible_to or at least one agent"
        )
    scope = agent_activity_service.Scope(
        agents=tuple(agent) if agent else None,
        app=app,
        visible_to=None if all_agents else visible_to,
        visible_apps=tuple(visible_app or ()),
        personal_of=_own_person(request),
    )
    return await agent_activity_service.list_activity(
        scope,
        since=since,
        until=until,
        status=_checked(status, RUN_STATUSES, "status"),
        trigger=_checked(trigger, RUN_TRIGGERS, "trigger"),
        include_subagents=include_subagents,
        include_content=include_content,
        include_dry_runs=include_dry_runs,
        limit=limit,
        offset=offset,
    )


@router.get("/agent-metrics")
async def agent_metrics(
    request: Request,
    agent: Annotated[list[str] | None, Query(max_length=200)] = None,
    app: str | None = Query(default=None, max_length=100),
    all_agents: bool = False,
    since: datetime | None = None,
    until: datetime | None = None,
) -> dict[str, Any]:
    """Figures per agent for a period (default: the last 30 days).

    Per agent, **never per person** — nothing here is grouped by who started a run. Which agents a
    person may see figures of is Morfira's decision and arrives as the list ``agent``
    (``all_agents=true`` for an instance admin); without either: 400. A personal agent appears only
    for its owner.
    """
    _guard(request)
    if not all_agents and not agent:
        raise ApiError(400, "SCOPE_REQUIRED", "Name all_agents=true or at least one agent")
    scope = agent_activity_service.Scope(
        agents=None if all_agents and not agent else tuple(agent or ()),
        app=app,
        personal_of=_own_person(request),
    )
    return await agent_activity_service.agent_metrics(scope, since=since, until=until)


@router.get("/agent-queue")
async def agent_queue(
    request: Request,
    agent: Annotated[list[str] | None, Query(max_length=200)] = None,
    app: str | None = Query(default=None, max_length=100),
    all_agents: bool = False,
) -> dict[str, Any]:
    """What is waiting at each agent right now: open tasks and the next one, unread messages,
    pending approvals, running runs. The same mandatory scope as the figures — and the same two
    rules: a personal agent only for its owner, a template only when named."""
    _guard(request)
    if not all_agents and not agent:
        raise ApiError(400, "SCOPE_REQUIRED", "Name all_agents=true or at least one agent")
    scope = agent_activity_service.Scope(
        agents=None if all_agents and not agent else tuple(agent or ()),
        app=app,
        personal_of=_own_person(request),
    )
    return await agent_activity_service.agent_queue(scope)


# ── Freigaben ───────────────────────────────────────────────────────────────────────────────


@router.get("/approvals")
async def list_approvals(
    request: Request, status: str | None = Query(default="pending", max_length=20)
) -> list[dict[str, Any]]:
    _guard(request)
    return await approvals.list_approvals(status or None, limit=200)


class DecideIn(BaseModel):
    approve: bool
    #: ADR-116: approve with corrected arguments — executed exactly as given.
    arguments: dict[str, Any] | None = None


class ResolveIn(BaseModel):
    happened: bool


@router.post("/approvals/{approval_id}/resolve")
async def resolve(approval_id: uuid.UUID, body: ResolveIn, request: Request) -> dict[str, Any]:
    """Records the outcome of an uncertain approval (ADR-106) — only whoever granted it in Morfira.
    Never starts an execution."""
    _guard(request)
    return await approvals.resolve_uncertain(
        approval_id, body.happened, f"morfira:{_person(request)}"
    )


@router.post("/approvals/{approval_id}/decide")
async def decide(approval_id: uuid.UUID, body: DecideIn, request: Request) -> dict[str, Any]:
    """Decides a Core approval from Morfira's oversight. If granted, it runs **immediately**
    (E12)."""
    _guard(request)
    decided = await approvals.decide(
        approval_id, body.approve, f"morfira:{_person(request)}", body.arguments
    )
    if body.approve:
        executed = await approvals.dispatch_one(approval_id)
        if executed is not None:
            return executed
    return decided
