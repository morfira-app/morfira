"""Agent memory: persistence with prompt-injection detection and limits,
frozen snapshot for the prompt, and the core `memory` tool.

The memory tool is a core-bound tool (like sub_agent), not a plugin: it
is tied to the executing agent's identity (ADR-008).

An entry belongs to a person (ADR-024): if an agent runs under an identity
(``current_end_user``), every entry of that run is personal — regardless of its kind. Only what
arises without an identity (heartbeat, autonomy, administration) is agent-wide and appears for
everyone — and only there may it arise: a restricted caller without an identity does not write at
all (ADR-035).
This way no person can slip something into another person's prompt, not even by talking the model
into it; shared knowledge has its own, vetted place in the curated notes."""

import logging
import re
import uuid
from typing import Any

from sqlalchemy import func, or_, select

from app.agents.registry import ResolvedAgent
from app.db.database import get_session_factory
from app.db.models import AgentMemory
from app.db.settings_service import get_settings_service
from app.knowledge.acl import current_end_user, current_principal, enforces
from app.pluginkernel.contracts import ToolCategory, ToolResult
from app.tools.binder import BoundTool

logger = logging.getLogger(__name__)

MEMORY_KINDS = {"knowledge", "user_pref", "episodic", "procedural", "semantic"}

_INJECTION_PATTERNS = [
    re.compile(p, re.IGNORECASE)
    for p in (
        r"ignor(e|iere).{0,30}(instruction|anweisung|prompt)",
        r"system\s*prompt",
        r"<\s*/?\s*system\s*>",
        r"do\s+anything\s+now",
        r"vergiss\s+(alle|deine)",
    )
]


def looks_like_injection(content: str) -> bool:
    return any(pattern.search(content) for pattern in _INJECTION_PATTERNS)


def _owned_by(user_key: str | None) -> Any:
    """Exactly the entries of one owner — NULL is an owner itself (agent-wide), not a wildcard."""
    return AgentMemory.user_key.is_(None) if user_key is None else AgentMemory.user_key == user_key


def _visible_to(user_key: str | None) -> Any:
    """What this person may see: the agent-wide and their own — never anyone else's."""
    if user_key is None:
        return AgentMemory.user_key.is_(None)
    return or_(AgentMemory.user_key.is_(None), AgentMemory.user_key == user_key)


async def write_entry(
    agent_id: uuid.UUID,
    content: str,
    kind: str = "knowledge",
    importance: float = 1.0,
    user_key: str | None = None,
) -> str | None:
    """Persist a memory entry. Returns an error message or None.

    Typed (``kind``) + weighted (``importance``): at the cap the least-important (oldest as
    tiebreak) entry is dropped to make room — dynamic forgetting instead of a hard rejection. A
    duplicate is idempotent but may be re-weighted upward (reinforcement).

    The entry belongs to the end user of the current request (ADR-024); ``user_key`` overrides
    that only for callers who already know the owner. The duplicate check and the cap count **per
    person**: otherwise the talkative user displaces everyone else's memories, and the forgetting
    would hit the wrong person."""
    settings = get_settings_service()
    content = content.strip()
    if not content:
        return "Memory entry is empty"
    if kind not in MEMORY_KINDS:
        return f"Memory kind must be one of {sorted(MEMORY_KINDS)}"
    max_chars = settings.get_int("agent_memory_max_chars", 1000)
    if len(content) > max_chars:
        return f"Memory entry too long (max {max_chars} chars)"
    if looks_like_injection(content):
        logger.warning("memory write rejected (injection pattern) for agent %s", agent_id)
        return "Memory entry rejected (suspicious instruction-like content)"
    importance = max(0.0, float(importance))
    if user_key is None:
        user_key = current_end_user.get()
    if user_key is None and enforces(current_principal.get()):
        # Agent-wide means: in the system prompt of **all** users (ADR-024). That may only arise
        # where no foreign caller is involved — heartbeat, autonomy, administration (unrestricted
        # principal). A call without an identity via an ordinary key, an MCP access or without
        # `X-End-User` would otherwise write a permanent instruction into every future run of this
        # agent (ADR-035). Rejected rather than stored per key: there is no owner here to whom the
        # entry could belong.
        logger.warning("memory write rejected (no identity) for agent %s", agent_id)
        return (
            "Memory not saved: this conversation has no identified user, and shared "
            "(agent-wide) memory is only written by the system itself"
        )
    async with get_session_factory()() as session:
        duplicate = (
            await session.execute(
                select(AgentMemory).where(
                    AgentMemory.agent_id == agent_id,
                    _owned_by(user_key),
                    AgentMemory.content == content,
                )
            )
        ).scalar_one_or_none()
        if duplicate is not None:
            if importance > duplicate.importance:  # reinforce
                duplicate.importance = importance
                await session.commit()
            return None
        count = (
            await session.execute(
                select(func.count())
                .select_from(AgentMemory)
                .where(AgentMemory.agent_id == agent_id, _owned_by(user_key))
            )
        ).scalar() or 0
        if count >= settings.get_int("agent_memory_max_entries", 100):
            victim = (
                await session.execute(
                    select(AgentMemory)
                    .where(AgentMemory.agent_id == agent_id, _owned_by(user_key))
                    .order_by(AgentMemory.importance.asc(), AgentMemory.created_at.asc())
                    .limit(1)
                )
            ).scalar_one_or_none()
            if victim is not None:
                await session.delete(victim)
        session.add(
            AgentMemory(
                agent_id=agent_id,
                user_key=user_key,
                kind=kind,
                content=content,
                importance=importance,
            )
        )
        await session.commit()
    return None


async def load_entries(agent_id: uuid.UUID, user_key: str | None = None) -> list[AgentMemory]:
    """Entries weighted by importance first, then recency — most relevant retrieved first.

    What is visible is the agent-wide plus one's own (ADR-024). Without an identity it stays with
    the agent-wide: a run without a person must not see into others' memories."""
    if user_key is None:
        user_key = current_end_user.get()
    async with get_session_factory()() as session:
        rows = await session.execute(
            select(AgentMemory)
            .where(AgentMemory.agent_id == agent_id, _visible_to(user_key))
            .order_by(AgentMemory.importance.desc(), AgentMemory.created_at.desc())
        )
        return list(rows.scalars().all())


async def memory_snapshot(agent_id: uuid.UUID) -> str:
    """Frozen snapshot for the system prompt (loaded once per run)."""
    entries = await load_entries(agent_id)
    if not entries:
        return ""
    budget = get_settings_service().get_int("agent_memory_snapshot_chars", 2000)
    lines: list[str] = []
    used = 0
    for entry in entries:
        line = f"- [{entry.kind}] {entry.content}"
        if used + len(line) > budget:
            break
        lines.append(line)
        used += len(line)
    return "\n".join(lines)


def make_memory_tool(agent: ResolvedAgent) -> BoundTool:
    async def run(args: dict[str, Any]) -> ToolResult:
        action = str(args.get("action") or "save")
        if action == "list":
            entries = await load_entries(agent.id)
            if not entries:
                return ToolResult(content="Memory is empty.")
            return ToolResult(
                content="\n".join(
                    f"- [{e.kind}/{e.importance:g}]"
                    f"{'' if e.user_key else ' [agent-wide]'} {e.content}"
                    for e in entries[:50]
                )
            )
        importance = args.get("importance")
        error = await write_entry(
            agent.id,
            str(args.get("content") or ""),
            str(args.get("kind") or "knowledge"),
            float(importance) if importance is not None else 1.0,
        )
        if error:
            return ToolResult(error=True, content=error)
        return ToolResult(content="Gespeichert.")

    return BoundTool(
        name="memory",
        # ADR-114: saving changes the memory; listing only reads. Without this the tool counted as
        # reading (the default), and a dry run would have written.
        category=ToolCategory.INTERNAL_WRITE,
        writes=lambda args: str(args.get("action") or "save") != "list",
        description=(
            "Persistent memory: save a typed, weighted fact (kind + importance) or list entries. "
            "Set a higher importance for facts to keep/retrieve first. Entries belong to the "
            "person you are talking to and are never shown to anyone else."
        ),
        parameters_schema={
            "type": "object",
            "properties": {
                "action": {"type": "string", "enum": ["save", "list"], "default": "save"},
                "content": {"type": "string", "description": "Fact to remember (for save)"},
                "kind": {"type": "string", "enum": sorted(MEMORY_KINDS), "default": "knowledge"},
                "importance": {
                    "type": "number",
                    "description": "Relevance weight (default 1.0; higher = kept/retrieved first)",
                },
            },
        },
        run=run,
    )
