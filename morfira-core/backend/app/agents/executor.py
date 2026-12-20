"""Agent executor (ADR-008): layered prompt, bound tools + core tools
(memory, sub-agents), tool loop with parallel execution, cycle/depth/
budget guards, lightweight routing, run logging and live events.

Sub-agent tools are core-bound (structural), never plugins. Events are
emitted via an optional callback: agent_start, tool_call, agent_end."""

import asyncio
import json
import logging
import re
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from datetime import time as dt_time
from typing import Any

from sqlalchemy import func, select

from app.agents import befleckung, person_memory, questions
from app.agents import dry_run as dry_runs
from app.agents.guardrails import validate_args, validate_output
from app.agents.memory import make_memory_tool, memory_snapshot
from app.agents.prompt_builder import build_system_prompt, output_schema_instruction
from app.agents.registry import ResolvedAgent, get_agent_registry
from app.agents.retrieval_tool import make_note_tool, make_read_note_tool, make_retrieval_tool
from app.agents.run_context import RunCancelled, RunHandle, current_agent_run, current_run_handle
from app.agents.runs import cancellable, check_cancelled, withdraw_open_approvals
from app.agents.runs import register as register_run
from app.agents.runs import unregister as unregister_run
from app.agents.skill_authoring import make_skill_tool
from app.agents.tool_rag import select_relevant_tools
from app.agents.tool_text import (
    STEPS_USED_UP_HINT,
    STEPS_USED_UP_TEXT_HINT,
    TOOL_TEXT_HINT,
    steps_used_up_answer,
    tool_call_in_text,
    tool_text_answer,
)
from app.autonomy import budgets
from app.autonomy.usage_context import note_booking, stamp
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import AgentRun
from app.db.settings_service import get_settings_service
from app.gateway.executor import SetupInvocation
from app.gateway.resolver import ResolvedSetup
from app.knowledge.acl import current_end_user, current_principal, enforces, principal_from_header
from app.knowledge.retriever import retrieve
from app.llm import factory
from app.pluginkernel.contracts import ChatMessage, ToolResult
from app.prompts.language import is_german
from app.tools.binder import ACCESS_DENIED, BoundTool, bind_tools
from app.tools.runner import to_openai_tools
from app.tracing import span

logger = logging.getLogger(__name__)

EventCallback = Callable[[dict[str, Any]], None]


@dataclass
class AgentRunResult:
    content: str
    finish_reason: str = "stop"
    tokens_in: int = 0
    tokens_out: int = 0
    agent_path: list[str] = field(default_factory=list)
    tool_events: list[dict[str, Any]] = field(default_factory=list)
    # N3: None = agent had no output_schema; True/False = final answer matched the declared schema.
    output_valid: bool | None = None
    output_error: str | None = None
    #: ADR-086: Identifier of the root run and the approvals requested in it.
    run_id: str | None = None
    approvals: list[str] = field(default_factory=list)
    #: ADR-087: The answer already arrived as `token` events — do not send it a second time.
    streamed: bool = False
    #: ADR-114: a dry run, and what it recorded instead of executing.
    dry_run: bool = False
    dry_actions: list[dict[str, Any]] = field(default_factory=list)
    #: ADR-117: the run ended with a question to the responsible person (id and text).
    question: dict[str, Any] | None = None


#: ADR-087: The same tool call (name and arguments) this many times ⇒ the agent is going in circles.
LOOP_REPEAT_LIMIT = 3
#: ADR-087: This much remains of an older tool result when the history gets too long.
COMPRESSED_TOOL_CHARS = 400


def compress_context(
    messages: list[ChatMessage], emit: EventCallback | None, agent_name: str
) -> int:
    """Shortens older tool results when the history exceeds ``agent_context_max_chars``
    (ADR-087). Deterministic, without a model call: the most recent result stays whole, older ones
    keep
    their beginning and a note on how much is missing. System prompt, question and the model's
    answers
    stay untouched. Returns how many messages were shortened."""
    limit = get_settings_service().get_int("agent_context_max_chars", 60000)
    if limit <= 0:
        return 0

    def size() -> int:
        return sum(len(m.text_content()) for m in messages)

    if size() <= limit:
        return 0
    tool_idx = [i for i, m in enumerate(messages) if m.role == "tool"]
    shortened = 0
    for i in tool_idx[:-1]:
        text = messages[i].text_content()
        if len(text) <= COMPRESSED_TOOL_CHARS:
            continue
        rest = len(text) - COMPRESSED_TOOL_CHARS
        messages[i] = ChatMessage(
            role="tool",
            content=f"{text[:COMPRESSED_TOOL_CHARS]}… [shortened: {rest} characters]",
            tool_call_id=messages[i].tool_call_id,
        )
        shortened += 1
        if size() <= limit:
            break
    if shortened:
        _emit(emit, {"type": "compressed", "agent": agent_name, "messages": shortened})
    return shortened


def _emit(emit: EventCallback | None, event: dict[str, Any]) -> None:
    if emit is not None:
        try:
            emit(event)
        except Exception:
            logger.warning("agent event callback failed", exc_info=True)


async def _tokens_used_today(agent_id: uuid.UUID) -> int:
    start_of_day = datetime.combine(datetime.now(UTC).date(), dt_time.min, tzinfo=UTC)
    async with get_session_factory()() as session:
        total = (
            await session.execute(
                select(func.coalesce(func.sum(AgentRun.tokens_in + AgentRun.tokens_out), 0)).where(
                    AgentRun.agent_id == agent_id, AgentRun.created_at >= start_of_day
                )
            )
        ).scalar()
    return int(total or 0)


async def _check_budget(agent: ResolvedAgent) -> str | None:
    # Per-agent token cap (legacy, always enforced) ...
    if agent.max_tokens_per_day is not None:
        used = await _tokens_used_today(agent.id)
        if used >= agent.max_tokens_per_day:
            return (
                f"Agent '{agent.name}' has exhausted its daily token budget "
                f"({used}/{agent.max_tokens_per_day})"
            )
    # ... plus configurable cost/token budgets (agent + global, ADR-013).
    return await budgets.block_reason_for_agent(agent.name)


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def agents_enabled() -> bool:
    """Kill switch for all agents (ADR-084): ``agents_enabled=false`` lets no new run start —
    neither through a setup nor from the heartbeat. Read at **every** start, not at
    process start: a kill switch that takes effect only after a restart is none."""
    return get_settings_service().get_bool("agents_enabled", True)


async def _log_run(
    agent: ResolvedAgent,
    trigger: str,
    question: str,
    result: AgentRunResult | None,
    error: str | None,
    duration_ms: int,
    agent_path: list[str],
    run_id: uuid.UUID | None = None,
    count_tokens: bool = True,
    status: str | None = None,
    tool_calls: int | None = None,
) -> None:
    """Books a run. ``run_id`` is assigned by the executor at the start (tool calls already carry
    it);
    ``count_tokens=False`` for a run that only forwarded — the tokens were already booked by the
    subagent under its own run (ADR-084, finding B4). ``tool_calls`` counts the tool calls of this
    level including its sub-agents; with the result it says how the run ended (ADR-113)."""
    run_id = run_id or uuid.uuid4()
    status = status or ("ok" if error is None else "error")
    handle = current_run_handle.get()
    tokens_in = result.tokens_in if result and count_tokens else 0
    tokens_out = result.tokens_out if result and count_tokens else 0
    try:
        async with get_session_factory()() as session:
            session.add(
                AgentRun(
                    id=run_id,
                    agent_id=agent.id,
                    trigger=trigger,
                    question=question[:2000],
                    answer=(result.content[:4000] if result else None),
                    agent_path=agent_path,
                    tokens_in=tokens_in,
                    tokens_out=tokens_out,
                    duration_ms=duration_ms,
                    status=status,
                    error=error,
                    finish_reason=(result.finish_reason or "")[:40] or None if result else None,
                    output_valid=result.output_valid if result else None,
                    tool_calls=tool_calls,
                    dry_run=bool(handle is not None and handle.dry_run),
                    # ADR-116: only the root run follows another — not its sub-agents.
                    previous_run_id=(
                        handle.previous_run_id
                        if handle is not None and run_id == handle.run_id
                        else None
                    ),
                    responsible=handle.responsible if handle is not None else None,
                    started_by=handle.started_by if handle is not None else None,
                    **stamp(),
                )
            )
            await session.commit()
    except Exception:
        logger.warning("failed to log agent run", exc_info=True)
        return
    note_booking("agent_runs", run_id)

    if error is None or status == "cancelled":
        return
    # `run.failed` has been in the event list since ADR-009 and until here had **no**
    # trigger: a failed agent run landed in `agent_runs` and waited for someone to
    # look. Reported after the commit (binding convention, `autonomy/events.py`).
    #
    # Deliberately without debouncing: a run is an event, not a permanent state. Whoever finds that
    # too loud
    # takes `run.failed` out of the event list of their channel — that is what it is for.
    try:
        from app.autonomy.events import EVENT_RUN_FAILED, emit_event

        await emit_event(
            EVENT_RUN_FAILED,
            {
                "agent": agent.name,
                "trigger": trigger,
                "error": error[:500],
                "duration_ms": duration_ms,
            },
        )
    except Exception:  # pragma: no cover - an alert must not fail the run afterwards
        logger.warning("failed to emit run.failed", exc_info=True)


def _sanitize_tool_name(name: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]", "_", name)[:60]


def _sub_agent_tool(
    child: ResolvedAgent,
    depth: int,
    visited: frozenset[uuid.UUID],
    emit: EventCallback | None,
    path: list[str],
    tool_events: list[dict[str, Any]],
    handoffs: list[int],
) -> BoundTool:
    description = f"Delegate a subtask to the agent '{child.name}'."
    if child.profile_md:
        description += f" Responsibility: {child.profile_md[:200]}"

    async def run(args: dict[str, Any]) -> ToolResult:
        check_cancelled()  # no more handoff after a cancel (ADR-085)
        max_depth = get_settings_service().get_int("agent_max_depth", 5)
        if child.id in visited:
            return ToolResult(
                error=True, content=f"Cycle detected: agent '{child.name}' is already running"
            )
        if depth + 1 >= max_depth:
            return ToolResult(error=True, content=f"Maximum agent depth ({max_depth}) reached")
        max_handoffs = get_settings_service().get_int("agent_max_handoffs", 20)
        if handoffs[0] >= max_handoffs:
            return ToolResult(
                error=True, content=f"Handoff budget ({max_handoffs}) exhausted for this request"
            )
        budget_error = await _check_budget(child)
        if budget_error:
            return ToolResult(error=True, content=budget_error)
        handoffs[0] += 1
        task = str(args.get("task") or "")
        try:
            sub = await execute_agent(
                child,
                [ChatMessage(role="user", content=task)],
                trigger="subagent",
                depth=depth + 1,
                visited=visited,
                emit=emit,
                path=path,
                tool_events=tool_events,
                handoffs=handoffs,
            )
        except ApiError as exc:
            return ToolResult(error=True, content=exc.message)
        return ToolResult(content=sub.content)

    return BoundTool(
        name=f"agent_{_sanitize_tool_name(child.name)}",
        description=description,
        parameters_schema={
            "type": "object",
            "properties": {"task": {"type": "string", "description": "Task for the agent"}},
            "required": ["task"],
        },
        run=run,
    )


def _route_child(children: list[ResolvedAgent], last_user: str) -> ResolvedAgent | None:
    """Lightweight routing: exactly one child with keyword hits → direct
    delegation without an LLM call."""
    text = last_user.lower()
    matches = [
        child
        for child in children
        if child.routing_keywords
        and any(keyword.lower() in text for keyword in child.routing_keywords)
    ]
    return matches[0] if len(matches) == 1 else None


async def _presearch_context(agent: ResolvedAgent, query: str) -> str:
    contexts = []
    for collection in agent.collections:
        try:
            result = await retrieve(collection, query)
            if result.context:
                contexts.append(result.context)
        except ApiError:
            logger.warning("pre-search failed for collection %r", collection)
    return "\n\n".join(contexts)


#: The answer of a run whose access a tool refused (ADR-094) — fixed, not from the
#: model: it should not explain here what it does not know. A person reads it, so it comes in
#: their language (AP9).
ACCESS_DENIED_ANSWERS = {
    "de": (
        "Ich habe dafür gerade keinen Zugang: Ein Werkzeug hat ihn verweigert. Das passiert, wenn "
        "der Assistent pausiert oder nicht mehr freigegeben ist oder Ihnen die Berechtigung fehlt."
    ),
    "en": (
        "I have no access to that right now: a tool refused it. That happens when the assistant "
        "is paused or no longer enabled, or when you lack the permission."
    ),
}


def access_denied_answer() -> str:
    """The fixed answer in the language of the person (German or English)."""
    return ACCESS_DENIED_ANSWERS["de" if is_german() else "en"]


@contextmanager
def as_owner(agent: ResolvedAgent) -> Iterator[None]:
    """**A personal agent runs as its owner — or not at all** (ADR-093).

    Until here the *caller* determined through whose eyes the run saw. A run without a human
    (heartbeat, event rule) had none and inherited the system context: unrestricted
    visibility (``UNRESTRICTED``) — foreign private notes, every conversation in ``session_search``
    —
    and memory that arose agent-wide instead of personally. Now the *agent* decides:

    - **The owner themselves** (``X-End-User`` over the bridge): the run keeps their view including
      groups. If an admin key speaks for them, the unrestricted view is narrowed to theirs.
    - **Nobody, from the system context** (event rule, administration): the run gets the identity
      and view of the owner — without groups, because only a session knows those. Narrower than the
      human, never wider.
    - **Anyone else** — another person, an anonymous caller with an ordinary key:
      ``403 PERSONAL_AGENT_FOREIGN``. Otherwise whoever starts the agent would read, through its
      answer, the
      private notes of its owner.

    Applies on every level, also as a subagent: the context is set for the duration of the run and
    reset afterwards."""
    if not agent.owner:
        yield
        return
    acting = current_end_user.get()
    scope = current_principal.get()
    if acting == agent.owner:
        narrowed = scope if enforces(scope) else principal_from_header(None, agent.owner)
    elif acting is None and not enforces(scope):
        narrowed = principal_from_header(None, agent.owner)
    else:
        raise ApiError(
            403,
            "PERSONAL_AGENT_FOREIGN",
            f"The personal agent '{agent.name}' only runs for its owner",
        )
    user_token = current_end_user.set(agent.owner)
    scope_token = current_principal.set(narrowed)
    try:
        yield
    finally:
        current_principal.reset(scope_token)
        current_end_user.reset(user_token)


async def execute_agent(
    agent: ResolvedAgent,
    messages: list[ChatMessage],
    *,
    trigger: str = "chat",
    depth: int = 0,
    visited: frozenset[uuid.UUID] = frozenset(),
    emit: EventCallback | None = None,
    path: list[str] | None = None,
    tool_events: list[dict[str, Any]] | None = None,
    handoffs: list[int] | None = None,
    run_id: uuid.UUID | None = None,
    started_by: str | None = None,
    dry_run: bool = False,
    previous_run_id: uuid.UUID | None = None,
) -> AgentRunResult:
    """Run an agent inside an ``agent.run`` trace span so the multi-agent execution (incl. sub-agent
    handoffs and tool calls) forms a replayable tree — recursive calls go through this wrapper, so
    every level/handoff gets its own span.

    A **root run** (no handle in the context) registers in the run registry (ADR-085): it is
    thereby visible and cancelable, no matter who started it. ``run_id`` is assigned by whoever
    needs the
    identifier in advance (start in the background); otherwise it arises here.

    Every run — root as well as subagent — goes through :func:`as_owner` (ADR-093): the one place
    where a personal agent gets the identity of its owner or is rejected.

    ``dry_run`` (ADR-114) applies to the **root run** and everything below it: calls that would
    change something are recorded instead of executed (`agents/dry_run.py`)."""
    with as_owner(agent):
        return await _execute(
            agent,
            messages,
            trigger=trigger,
            depth=depth,
            visited=visited,
            emit=emit,
            path=path,
            tool_events=tool_events,
            handoffs=handoffs,
            run_id=run_id,
            started_by=started_by,
            dry_run=dry_run,
            previous_run_id=previous_run_id,
        )


async def _execute(
    agent: ResolvedAgent,
    messages: list[ChatMessage],
    *,
    trigger: str,
    depth: int,
    visited: frozenset[uuid.UUID],
    emit: EventCallback | None,
    path: list[str] | None,
    tool_events: list[dict[str, Any]] | None,
    handoffs: list[int] | None,
    run_id: uuid.UUID | None,
    started_by: str | None,
    dry_run: bool = False,
    previous_run_id: uuid.UUID | None = None,
) -> AgentRunResult:
    if current_run_handle.get() is not None:
        async with span("agent.run", kind="agent", agent=agent.name, depth=depth, trigger=trigger):
            return await _run_agent(
                agent,
                messages,
                trigger=trigger,
                depth=depth,
                visited=visited,
                emit=emit,
                path=path,
                tool_events=tool_events,
                handoffs=handoffs,
            )
    handle = RunHandle(
        run_id=run_id or uuid.uuid4(),
        agent=agent.name,
        trigger=trigger,
        responsible=agent.responsible,
        started_by=started_by,
        dry_run=dry_run,
        previous_run_id=previous_run_id,
    )
    register_run(handle)
    token = current_run_handle.set(handle)
    try:
        async with span("agent.run", kind="agent", agent=agent.name, depth=depth, trigger=trigger):
            result = await _run_agent(
                agent,
                messages,
                trigger=trigger,
                depth=depth,
                visited=visited,
                emit=emit,
                path=path,
                tool_events=tool_events,
                handoffs=handoffs,
                run_id=handle.run_id,
            )
            result.run_id = str(handle.run_id)
            result.approvals = list(handle.approvals)
            result.dry_run = handle.dry_run
            result.dry_actions = list(handle.dry_actions)
            return result
    except RunCancelled:
        raise ApiError(
            409,
            "RUN_CANCELLED",
            f"Run cancelled{' by ' + handle.cancelled_by if handle.cancelled_by else ''}",
        ) from None
    finally:
        if handle.cancelled:
            await withdraw_open_approvals(handle)
            await questions.withdraw_for_run(handle.run_id)
        current_run_handle.reset(token)
        unregister_run(handle.run_id)


async def _run_agent(
    agent: ResolvedAgent,
    messages: list[ChatMessage],
    *,
    trigger: str = "chat",
    depth: int = 0,
    visited: frozenset[uuid.UUID] = frozenset(),
    emit: EventCallback | None = None,
    path: list[str] | None = None,
    tool_events: list[dict[str, Any]] | None = None,
    handoffs: list[int] | None = None,
    run_id: uuid.UUID | None = None,
) -> AgentRunResult:
    if not agent.model_name:
        raise ApiError(409, "AGENT_WITHOUT_MODEL", f"Agent '{agent.name}' has no model assigned")
    if not agents_enabled():
        raise ApiError(503, "AGENTS_DISABLED", "Agents are switched off (setting agents_enabled)")
    if agent.paused:
        raise ApiError(409, "AGENT_PAUSED", f"Agent '{agent.name}' is paused")
    if agent.expires_at is not None and _utc(agent.expires_at) <= datetime.now(UTC):
        raise ApiError(409, "AGENT_EXPIRED", f"Agent '{agent.name}' has expired")
    if agent.template_missing:
        raise ApiError(
            409,
            "TEMPLATE_GONE",
            f"The template '{agent.template_of}' of the personal agent '{agent.name}' no longer "
            "exists or is not an active template",
        )
    check_cancelled()
    if depth == 0:
        budget_error = await _check_budget(agent)
        if budget_error:
            raise ApiError(429, "AGENT_BUDGET_EXCEEDED", budget_error)

    path = path if path is not None else []
    tool_events = tool_events if tool_events is not None else []
    # The list is shared down the tree: what is added from here on belongs to this level and its
    # sub-agents (ADR-113, `agent_runs.tool_calls`).
    tools_before = len(tool_events)
    # Shared per-request handoff counter ([0] at the root): caps total delegations across the whole
    # run — complements depth (chain length) and cycle detection (repeats) against fan-out.
    handoffs = handoffs if handoffs is not None else [0]
    visited = visited | {agent.id}
    path.append(agent.name)
    run_id = run_id or uuid.uuid4()
    handle = current_run_handle.get()
    parent_agent = handle.current_agent if handle is not None else None
    if handle is not None:
        handle.current_agent = agent.name
    _emit(emit, {"type": "agent_start", "agent": agent.name, "depth": depth, "run_id": str(run_id)})
    start = time.monotonic()
    question = next((m.text_content() for m in reversed(messages) if m.role == "user"), "")
    registry = get_agent_registry()
    children = [c for c in [await registry.get(name) for name in agent.children] if c is not None]

    run_token = current_agent_run.set(run_id)
    try:
        # Lightweight routing: unique keyword match → delegate without LLM.
        routed = _route_child(children, question) if children else None
        max_handoffs = get_settings_service().get_int("agent_max_handoffs", 20)
        if routed is not None and routed.id not in visited and handoffs[0] < max_handoffs:
            max_depth = get_settings_service().get_int("agent_max_depth", 5)
            if depth + 1 < max_depth:
                handoffs[0] += 1
                _emit(emit, {"type": "routing", "agent": agent.name, "to": routed.name})
                routed_result = await execute_agent(
                    routed,
                    messages,
                    trigger="subagent",
                    depth=depth + 1,
                    visited=visited,
                    emit=emit,
                    path=path,
                    tool_events=tool_events,
                    handoffs=handoffs,
                )
                routed_result.agent_path = list(path)
                duration = int((time.monotonic() - start) * 1000)
                # The forwarding run books without tokens: it called no model, and the
                # subagent has already booked its tokens. Before, they appeared twice in
                # `agent_runs` — in the daily limit, in the budget and in the cost overview (B4).
                # `agent_end` is sent by the `finally` alone (before, twice).
                await _log_run(
                    agent,
                    trigger,
                    question,
                    routed_result,
                    None,
                    duration,
                    list(path),
                    run_id=run_id,
                    count_tokens=False,
                    tool_calls=len(tool_events) - tools_before,
                )
                if depth == 0:
                    await budgets.evaluate_and_alert(agent.name)
                return routed_result

        # Prompt layers
        # A personal agent knows the memory of its person, not one of its own (ADR-097).
        memory_text = (
            await person_memory.snapshot(agent.owner)
            if agent.owner
            else await memory_snapshot(agent.id)
        )
        presearch = ""
        if agent.pre_search and agent.collections and question:
            presearch = await _presearch_context(agent, question)
        # ADR-102: foreign text before the first model call — the prior context, and a history with
        # earlier answers, as long as the caller does not assure that none is in it.
        if presearch:
            befleckung.beflecken("vorab-kontext")
        if (
            depth == 0
            and any(m.role == "assistant" for m in messages)
            and not befleckung.verlauf_sauber.get()
        ):
            befleckung.beflecken("verlauf")
        # ADR-104: the wording of the person for the template — once, by the root run.
        if depth == 0 and handle is not None and handle.auftrag is None and question:
            handle.auftrag = question
        system = build_system_prompt(agent, memory_text, presearch)
        current: list[ChatMessage] = [ChatMessage(role="system", content=system), *messages]

        # Tools: catalog + skills, core memory tool, sub-agent tools.
        overrides: dict[str, dict[str, Any]] = {
            t.name: dict(t.config_override) for t in agent.tools
        }
        for skill in agent.skills:
            for ref in skill.tool_refs:
                overrides.setdefault(ref, {})
        bound = await bind_tools(
            f"agent:{agent.name}",
            overrides,
            agent.mcp_server_ids,
            actor=agent.name,
            require_approval=frozenset(t.name for t in agent.tools if t.require_approval),
        )
        if get_settings_service().get_bool("agent_tool_rag", False):
            # Tool-RAG: keep only the task-relevant catalog/skill/MCP tools (core tools follow).
            bound = select_relevant_tools(
                question, bound, get_settings_service().get_int("agent_tool_rag_top_k", 8)
            )
        bound.append(
            person_memory.make_tool(agent, question) if agent.owner else make_memory_tool(agent)
        )
        if agent.collections and get_settings_service().get_bool("agent_retrieval_tool", False):
            bound.append(make_retrieval_tool(agent))  # agentic RAG: iterative search + citations
        if agent.collections and get_settings_service().get_bool("agent_note_authoring", False):
            bound.append(make_read_note_tool(agent))  # whole note + stand, before proposing (M1)
            bound.append(make_note_tool(agent))  # drafts (W4) and change proposals (M1)
        if get_settings_service().get_bool("agent_skill_authoring", False):
            bound.append(make_skill_tool(agent))
        if depth == 0 and agent.owner is None and (agent.responsible or "").strip():
            # ADR-117: a root run of a team agent may ask the person responsible for it.
            bound.append(questions.make_question_tool(agent, question))
        for child in children:
            bound.append(_sub_agent_tool(child, depth, visited, emit, path, tool_events, handoffs))
        by_name = {tool.name: tool for tool in bound}
        schemas = to_openai_tools(bound)
        validate_args_enabled = get_settings_service().get_bool("agent_tool_arg_validation", False)

        tokens_in = tokens_out = 0
        result: AgentRunResult | None = None
        output_repairs = 0  # N3: bounded re-prompt when the final answer breaks the output_schema
        text_repairs = 0  # ADR-108: bounded re-prompt when a tool call arrives as text
        # ADR-087: real token streaming only on the top level, when someone is watching, and only
        # for free text (an output schema requires the check first, then the answer).
        streaming = (
            emit is not None
            and depth == 0
            and not agent.output_schema
            and get_settings_service().get_bool("agent_token_streaming", True)
        )
        streamed_any = False
        # ADR-087: adaptive limit — extend as long as every step does something new; cancel when
        # the same calls repeat (a loop costs without making progress).
        limit = max(1, agent.max_iterations)
        extension_left = max(0, get_settings_service().get_int("agent_iteration_extension", 2))
        seen_calls: dict[str, int] = {}
        loop_detected = False
        iteration = 0
        while iteration < limit:
            iteration += 1
            compress_context(current, emit, agent.name)
            if streaming:
                turn_text: list[str] = []

                def on_delta(text: str, _buf: list[str] = turn_text) -> None:
                    _buf.append(text)
                    _emit(emit, {"type": "token", "token": text})

                completion = await cancellable(
                    factory.stream_complete(
                        agent.model_name,
                        current,
                        agent.temperature,
                        None,
                        tools=schemas or None,
                        on_delta=on_delta,
                    )
                )
                if completion.tool_calls and turn_text:
                    # Text before a tool call is not part of the answer — whoever follows along
                    # discards it (Morfira); an OpenAI client already has it (boundary, ADR-087).
                    _emit(emit, {"type": "tokens_discarded", "agent": agent.name})
                elif turn_text:
                    streamed_any = True
            else:
                completion = await cancellable(
                    factory.complete(
                        agent.model_name, current, agent.temperature, None, tools=schemas or None
                    )
                )
            tokens_in += completion.tokens_in
            tokens_out += completion.tokens_out
            if completion.tool_calls:
                new_work = False
                for call in completion.tool_calls:
                    key = f"{call.name}:{json.dumps(call.arguments, sort_keys=True, default=str)}"
                    seen_calls[key] = seen_calls.get(key, 0) + 1
                    if seen_calls[key] == 1:
                        new_work = True
                    if seen_calls[key] >= LOOP_REPEAT_LIMIT:
                        loop_detected = True
                if loop_detected:
                    _emit(emit, {"type": "loop_detected", "agent": agent.name})
                    break
                if iteration == limit and new_work and extension_left > 0:
                    limit += 1
                    extension_left -= 1
                    _emit(emit, {"type": "extended", "agent": agent.name, "limit": limit})
            if not completion.tool_calls:
                # ADR-108: a tool call as text is not executed and is not an answer.
                # Ask once more; if the model writes text again, the run ends honestly.
                leaked = tool_call_in_text(completion.content, by_name)
                if leaked is not None:
                    if streaming and streamed_any:
                        _emit(emit, {"type": "tokens_discarded", "agent": agent.name})
                        streamed_any = False
                    _emit(emit, {"type": "tool_call_as_text", "agent": agent.name, "tool": leaked})
                    if text_repairs < 1:
                        text_repairs += 1
                        current.append(
                            ChatMessage(role="assistant", content=completion.content or "")
                        )
                        current.append(
                            ChatMessage(role="user", content=TOOL_TEXT_HINT.format(tool=leaked))
                        )
                        continue
                    result = AgentRunResult(
                        content=tool_text_answer(),
                        finish_reason="tool_call_as_text",
                        tokens_in=tokens_in,
                        tokens_out=tokens_out,
                        output_valid=False if agent.output_schema else None,
                        output_error="tool_call_as_text" if agent.output_schema else None,
                    )
                    break
                # N3: enforce the agent's structured-output schema — one bounded repair re-prompt.
                output_error = validate_output(completion.content, agent.output_schema)
                if output_error and output_repairs < 1:
                    output_repairs += 1
                    current.append(ChatMessage(role="assistant", content=completion.content or ""))
                    current.append(
                        ChatMessage(
                            role="user",
                            content=(
                                f"Your answer does not match the required output schema: "
                                f"{output_error}. " + output_schema_instruction(agent.output_schema)
                            ),
                        )
                    )
                    continue
                result = AgentRunResult(
                    content=completion.content,
                    finish_reason=completion.finish_reason,
                    tokens_in=tokens_in,
                    tokens_out=tokens_out,
                    output_valid=(output_error is None) if agent.output_schema else None,
                    output_error=output_error,
                )
                break
            current.append(
                ChatMessage(
                    role="assistant",
                    content=completion.content or "",
                    tool_calls=tuple(completion.tool_calls),
                )
            )

            async def run_call(call) -> ToolResult:
                tool = by_name.get(call.name)
                if tool is None:
                    return ToolResult(error=True, content=f"Unknown tool '{call.name}'")
                async with span("agent.tool", kind="tool", agent=agent.name, tool=call.name) as sp:
                    if validate_args_enabled:
                        violation = validate_args(call.arguments, tool.parameters_schema)
                        if violation:
                            sp.set("error", True)
                            sp.set("guardrail", "args")
                            return ToolResult(
                                error=True,
                                content=f"Invalid arguments for '{call.name}': {violation}",
                            )
                    # ADR-114: the one place every tool call of an agent passes — in a dry run a
                    # call that would change something is recorded here instead of executed.
                    running = current_run_handle.get()
                    if (
                        running is not None
                        and running.dry_run
                        and dry_runs.suppresses(tool, call.arguments)
                    ):
                        entry, recorded = await dry_runs.record(
                            running, agent.name, tool, call.arguments
                        )
                        sp.set("dry_run", True)
                        _emit(emit, {"type": "dry_action", **entry})
                        return recorded
                    tool_result = await tool.run(call.arguments)
                    if tool_result.error:
                        sp.set("error", True)
                    return tool_result

            results = await cancellable(
                asyncio.gather(*(run_call(c) for c in completion.tool_calls))
            )
            # ADR-102: foreign text comes with the **result**. Calls of the same step were written
            # by the
            # model before it saw this result — what comes afterwards is tainted.
            for c in completion.tool_calls:
                gebunden = by_name.get(c.name)
                if befleckung.befleckt_werkzeug(c.name) and not (
                    gebunden is not None and gebunden.clean_result  # ADR-105: Katalog
                ):
                    befleckung.beflecken(f"werkzeug:{c.name}")
            for call, tool_result in zip(completion.tool_calls, results, strict=True):
                event = {
                    "type": "tool_call",
                    "agent": agent.name,
                    "tool": call.name,
                    "arguments": call.arguments,
                    "error": tool_result.error,
                }
                tool_events.append(
                    {"tool": call.name, "arguments": call.arguments, "error": tool_result.error}
                )
                _emit(emit, event)
                current.append(
                    ChatMessage(role="tool", content=tool_result.content, tool_call_id=call.id)
                )
            asked = [
                tool_result.data
                for tool_result in results
                if isinstance(tool_result.data, dict)
                and tool_result.data.get(questions.QUESTION_ASKED)
            ]
            if asked:
                # ADR-117: the run ends with its question — no further model call, no slot held in
                # the run register while a human thinks. The answer starts a follow-up run.
                first = asked[0]
                _emit(
                    emit,
                    {
                        "type": "question",
                        "agent": agent.name,
                        "question_id": first[questions.QUESTION_ASKED],
                        "question": first.get("question"),
                    },
                )
                result = AgentRunResult(
                    content=questions.asked_answer(
                        str(first.get("question") or ""), agent.responsible or ""
                    ),
                    finish_reason="question",
                    tokens_in=tokens_in,
                    tokens_out=tokens_out,
                    output_valid=None,
                    output_error=None,
                    question={
                        "id": first[questions.QUESTION_ASKED],
                        "question": first.get("question"),
                    },
                )
                break
            denied = [
                call.name
                for call, tool_result in zip(completion.tool_calls, results, strict=True)
                if isinstance(tool_result.data, dict) and tool_result.data.get(ACCESS_DENIED)
            ]
            if denied:
                # ADR-094 (spike V1, F4): a refused access is not a disturbed tool. The
                # model would otherwise get an error message and answer without data — as if it knew
                # something. The run ends here, with its own outcome and without a further model
                # call.
                _emit(emit, {"type": "access_denied", "agent": agent.name, "tools": denied})
                result = AgentRunResult(
                    content=access_denied_answer(),
                    finish_reason="access_denied",
                    tokens_in=tokens_in,
                    tokens_out=tokens_out,
                    output_valid=False if agent.output_schema else None,
                    output_error="access_denied" if agent.output_schema else None,
                )
                break
        if result is None:
            compress_context(current, emit, agent.name)
            final_streamed: list[str] = []
            if not agent.output_schema:
                # ADR-122: say that the tools are gone — otherwise a model whose conversation is
                # full of calls writes the next one as text (spike V11, gemma).
                current.append(ChatMessage(role="user", content=STEPS_USED_UP_HINT))
            if streaming:

                def on_final(text: str) -> None:
                    final_streamed.append(text)
                    _emit(emit, {"type": "token", "token": text})

                final = await cancellable(
                    factory.stream_complete(
                        agent.model_name, current, agent.temperature, None, on_delta=on_final
                    )
                )
            else:
                if agent.output_schema:
                    # V4 finding: the output schema applies at the boundary too — otherwise a
                    # workflow that processes the result would get free text instead of data.
                    current.append(
                        ChatMessage(
                            role="user",
                            content=(
                                "The steps are used up. Answer now with what you have — "
                                "exclusively as JSON according to the required output schema."
                            ),
                        )
                    )
                final = await cancellable(
                    factory.complete(agent.model_name, current, agent.temperature, None)
                )
            output_error = None
            if agent.output_schema:
                output_error = validate_output(final.content, agent.output_schema)
                if output_error:
                    current.append(ChatMessage(role="assistant", content=final.content or ""))
                    current.append(
                        ChatMessage(
                            role="user",
                            content=(
                                f"Your answer does not match the required output schema: "
                                f"{output_error}. " + output_schema_instruction(agent.output_schema)
                            ),
                        )
                    )
                    repaired = await cancellable(
                        factory.complete(agent.model_name, current, agent.temperature, None)
                    )
                    tokens_in += final.tokens_in
                    tokens_out += final.tokens_out
                    final = repaired
                    output_error = validate_output(final.content, agent.output_schema)
            final_content = final.content
            leaked = None if agent.output_schema else tool_call_in_text(final.content, by_name)
            if leaked is not None:
                # ADR-122: the boundary answer is a call as text. Discard what was streamed of it,
                # ask once more without tools; if it is a call again, end with an honest answer.
                if final_streamed:
                    _emit(emit, {"type": "tokens_discarded", "agent": agent.name})
                    final_streamed = []
                _emit(emit, {"type": "tool_call_as_text", "agent": agent.name, "tool": leaked})
                current.append(ChatMessage(role="assistant", content=final.content or ""))
                current.append(
                    ChatMessage(role="user", content=STEPS_USED_UP_TEXT_HINT.format(tool=leaked))
                )
                repaired = await cancellable(
                    factory.complete(agent.model_name, current, agent.temperature, None)
                )
                tokens_in += final.tokens_in
                tokens_out += final.tokens_out
                final = repaired
                final_content = final.content
                if (
                    tool_call_in_text(final_content, by_name) is not None
                    or not (final_content or "").strip()
                ):
                    _emit(emit, {"type": "tool_call_as_text", "agent": agent.name, "tool": leaked})
                    final_content = steps_used_up_answer()
            streamed_any = streamed_any or bool(final_streamed)
            result = AgentRunResult(
                content=final_content,
                finish_reason="loop_detected" if loop_detected else "max_iterations",
                tokens_in=tokens_in + final.tokens_in,
                tokens_out=tokens_out + final.tokens_out,
                output_valid=(output_error is None) if agent.output_schema else None,
                output_error=output_error,
            )
        result.streamed = streamed_any
        result.agent_path = list(path)
        result.tool_events = tool_events
        duration = int((time.monotonic() - start) * 1000)
        await _log_run(
            agent,
            trigger,
            question,
            result,
            None,
            duration,
            list(path),
            run_id=run_id,
            tool_calls=len(tool_events) - tools_before,
        )
        if depth == 0:
            await budgets.evaluate_and_alert(agent.name)
        return result
    except ApiError:
        raise
    except (RunCancelled, asyncio.CancelledError):
        # Cancelled (ADR-085): every level books itself as `cancelled` — no `run.failed`, because
        # a human wanted it that way.
        duration = int((time.monotonic() - start) * 1000)
        await _log_run(
            agent,
            trigger,
            question,
            None,
            "abgebrochen",
            duration,
            list(path),
            run_id=run_id,
            status="cancelled",
            tool_calls=len(tool_events) - tools_before,
        )
        raise
    except Exception as exc:
        duration = int((time.monotonic() - start) * 1000)
        await _log_run(
            agent,
            trigger,
            question,
            None,
            str(exc)[:500],
            duration,
            list(path),
            run_id=run_id,
            tool_calls=len(tool_events) - tools_before,
        )
        logger.exception("agent run failed for %r", agent.name)
        raise ApiError(502, "AGENT_ERROR", "Agent run failed") from None
    finally:
        current_agent_run.reset(run_token)
        if handle is not None:
            handle.current_agent = parent_agent
        _emit(emit, {"type": "agent_end", "agent": agent.name, "depth": depth})


async def run_agent_setup(
    setup: ResolvedSetup,
    invocation: SetupInvocation,
    emit: EventCallback | None = None,
) -> AgentRunResult:
    """Entry point for setups in agent mode."""
    if not setup.root_agent:
        raise ApiError(409, "SETUP_WITHOUT_AGENT", f"Setup '{setup.slug}' has no root agent")
    agent = await get_agent_registry().get(setup.root_agent)
    if agent is None:
        raise ApiError(
            409, "AGENT_NOT_FOUND", f"Root agent '{setup.root_agent}' is missing or inactive"
        )
    return await execute_agent(agent, list(invocation.messages), emit=emit)
