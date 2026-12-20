"""Daily cost/token budgets with warn-threshold alerting and optional
enforcement (ADR-013).

Usage is derived from the existing logs (``agent_runs`` / ``council_runs`` / ``chat_history``,
priced via ``llm_models.cost_per_1k_*`` — there is no separate counter table. The derivation lives
in ``app.autonomy.usage`` and is shared with the monitoring overview (ADR-070).
Alerts are emitted through the event engine (``budget.warning`` /
``budget.exhausted``) after the usage transaction committed, debounced per day
via ``last_alert_state``/``last_alert_date`` so a crossed threshold fires once.
"""

from __future__ import annotations

import logging
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime
from datetime import time as dt_time

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.autonomy.events import EVENT_BUDGET_EXHAUSTED, EVENT_BUDGET_WARNING, emit_event
from app.autonomy.usage import cost_of, price_maps, usage_since, usage_totals
from app.db.database import get_session_factory
from app.db.models import Agent, AgentRun, Budget, ChatHistory, CouncilRun

logger = logging.getLogger(__name__)

_STATE_RANK = {"ok": 0, "warning": 1, "exhausted": 2}

#: The scopes a budget can be bound to. ADR-013 had explicitly laid them out as
#: extensible; `mcp_client` is the first addition — a foreign project must not be able to
#: use up the house's quota.
SCOPE_GLOBAL = "global"
SCOPE_AGENT = "agent"
SCOPE_MCP_CLIENT = "mcp_client"
#: The second addition (ADR-020): a council multiplies every question by the number of its
#: members times the number of its rounds. Without a scope of its own, an operator who wants to cap
#: exactly
#: this multiplier would have to lower the global budget — and everything else with it.
SCOPE_COUNCIL = "council"
SCOPES = frozenset({SCOPE_GLOBAL, SCOPE_AGENT, SCOPE_MCP_CLIENT, SCOPE_COUNCIL})

#: Prefix of the `chat_history.session_id` of an MCP call. The same convention as the audit actor
#: (`mcp:<name>`) and as `username` in the Apps counterpart — a pattern that means the same
#: everywhere.
_MCP_SESSION_PREFIX = "mcp:"


def mcp_session_id(client: str) -> str:
    """Session identifier under which an MCP access's usage is booked."""
    return f"{_MCP_SESSION_PREFIX}{client}"


@dataclass(frozen=True)
class BudgetStatus:
    id: str
    scope_type: str
    scope_ref: str | None
    limit_cost: float | None
    limit_tokens: int | None
    used_cost: float
    used_tokens: int
    ratio: float
    state: str
    enforce: bool
    active: bool


def _start_of_day() -> datetime:
    return datetime.combine(datetime.now(UTC).date(), dt_time.min, tzinfo=UTC)


# Prices and usage are derived by `app.autonomy.usage` — the same calculation for budget and
# overview
# (ADR-070). The old names remain for the callers in this module.
_price_maps = price_maps
_cost = cost_of


async def cost_of_usage(usage: Iterable[tuple[str, int, int]]) -> float:
    """Price of a usage, given as ``(model name, tokens_in, tokens_out)``.

    For procedures that must check their budget **during** the run (council, ADR-020) — the
    daily budgets above compute from the logs, i.e. only *after* the run. Unknown models count
    as 0.0: a model without a maintained price must not abort a run just because its price
    is missing. One price lookup per call, no cache — the price list is small and a council makes
    model calls that take seconds anyway.
    """
    items = list(usage)
    if not items:
        return 0.0
    async with get_session_factory()() as session:
        by_name, _ = await _price_maps(session)
    return sum(
        _cost(tokens_in, tokens_out, by_name.get(model, (0.0, 0.0)))
        for model, tokens_in, tokens_out in items
    )


async def _agent_usage(session: AsyncSession, agent_name: str) -> tuple[int, float]:
    _, by_id = await _price_maps(session)
    row = (
        await session.execute(
            select(
                Agent.model_id,
                func.coalesce(func.sum(AgentRun.tokens_in), 0),
                func.coalesce(func.sum(AgentRun.tokens_out), 0),
            )
            .join(AgentRun, AgentRun.agent_id == Agent.id)
            .where(Agent.name == agent_name, AgentRun.created_at >= _start_of_day())
            .group_by(Agent.model_id)
        )
    ).first()
    if row is None:
        return 0, 0.0
    model_id, tin, tout = row
    return int(tin) + int(tout), _cost(int(tin), int(tout), by_id.get(model_id, (0.0, 0.0)))


async def _global_usage(session: AsyncSession) -> tuple[int, float]:
    """The daily usage of the whole house — every model call **exactly once** (ADR-039).

    The derivation lives in `app.autonomy.usage.usage_since` (three booking places, conversation
    rows with
    `usage_logged_in` do not count); the overview in monitoring has read the same since ADR-070, so
    that
    it shows the sum that the budget measures.
    """
    return usage_totals(await usage_since(session, _start_of_day()))


async def _mcp_client_usage(session: AsyncSession, client: str) -> tuple[int, float]:
    """What a single MCP access has used today.

    Derived from `chat_history` like the global usage — only narrowed to this access's
    sessions (`mcp_session_id`). No counter of its own: a second bookkeeping next to the
    existing logs would be a second truth about the same usage.
    """
    by_name, _ = await _price_maps(session)
    rows = (
        await session.execute(
            select(
                ChatHistory.model,
                func.coalesce(func.sum(ChatHistory.tokens_in), 0),
                func.coalesce(func.sum(ChatHistory.tokens_out), 0),
            )
            .where(
                ChatHistory.session_id == mcp_session_id(client),
                ChatHistory.created_at >= _start_of_day(),
            )
            .group_by(ChatHistory.model)
        )
    ).all()
    tokens = 0
    cost = 0.0
    for model, tin, tout in rows:
        tokens += int(tin) + int(tout)
        cost += _cost(int(tin), int(tout), by_name.get(model or "", (0.0, 0.0)))
    return tokens, cost


async def _council_usage(session: AsyncSession, setup_slug: str) -> tuple[int, float]:
    """What a single council setup has used today — from its run log.

    **Not** from ``chat_history``: a setup run only lands there if the caller sent a
    ``session_id`` along (``dynamic.py``). A budget that depended on that would be ineffective for
    every
    machine caller without a session — that is, for the majority. ``council_runs``
    on the other hand is written by the run itself, as an agent run writes ``agent_runs``.

    The cost is already calculated there (the run knows its models, the slug would be in
    no price list), so this function sums it instead of pricing it anew.
    """
    row = (
        await session.execute(
            select(
                func.coalesce(func.sum(CouncilRun.tokens_in + CouncilRun.tokens_out), 0),
                func.coalesce(func.sum(CouncilRun.cost), 0.0),
            ).where(
                CouncilRun.setup_slug == setup_slug,
                CouncilRun.created_at >= _start_of_day(),
            )
        )
    ).one()
    return int(row[0] or 0), float(row[1] or 0.0)


async def _usage(
    session: AsyncSession, scope_type: str, scope_ref: str | None
) -> tuple[int, float]:
    if scope_type == SCOPE_AGENT and scope_ref:
        return await _agent_usage(session, scope_ref)
    if scope_type == SCOPE_MCP_CLIENT and scope_ref:
        return await _mcp_client_usage(session, scope_ref)
    if scope_type == SCOPE_COUNCIL and scope_ref:
        return await _council_usage(session, scope_ref)
    return await _global_usage(session)


def _covers(budget: Budget, scope_type: str, scope_ref: str | None) -> bool:
    """Does this budget apply to the requested scope?

    The global budget covers everything, a scope-bound one only its own scope. The
    check is deliberately a **positive selection**: before, it said “everything except the budget of
    a
    foreign agent”, which was still right with exactly two scopes — with the third, a foreign MCP
    access's
    budget would have blocked an agent run.
    """
    if budget.scope_type == SCOPE_GLOBAL:
        return True
    return budget.scope_type == scope_type and budget.scope_ref == scope_ref


async def _block_reason(scope_type: str, scope_ref: str | None) -> str | None:
    """Reason to reject a call if an enforcing budget of this scope
    is exhausted; ``None`` if it may run."""
    async with get_session_factory()() as session:
        budgets = (
            (
                await session.execute(
                    select(Budget).where(Budget.active.is_(True), Budget.enforce.is_(True))
                )
            )
            .scalars()
            .all()
        )
        for budget in budgets:
            if not _covers(budget, scope_type, scope_ref):
                continue
            used_tokens, used_cost = await _usage(session, budget.scope_type, budget.scope_ref)
            status = _status(budget, used_tokens, used_cost)
            if status.state == "exhausted":
                scope = budget.scope_ref if budget.scope_type != SCOPE_GLOBAL else SCOPE_GLOBAL
                return (
                    f"Budget for {budget.scope_type} '{scope}' is exhausted "
                    f"(cost {status.used_cost}/{budget.limit_cost}, "
                    f"tokens {status.used_tokens}/{budget.limit_tokens})"
                )
    return None


def _status(budget: Budget, used_tokens: int, used_cost: float) -> BudgetStatus:
    ratios = []
    if budget.limit_cost:
        ratios.append(used_cost / budget.limit_cost)
    if budget.limit_tokens:
        ratios.append(used_tokens / budget.limit_tokens)
    ratio = max(ratios) if ratios else 0.0
    if ratio >= 1.0:
        state = "exhausted"
    elif ratio >= budget.warn_pct / 100:
        state = "warning"
    else:
        state = "ok"
    return BudgetStatus(
        id=str(budget.id),
        scope_type=budget.scope_type,
        scope_ref=budget.scope_ref,
        limit_cost=budget.limit_cost,
        limit_tokens=budget.limit_tokens,
        used_cost=round(used_cost, 4),
        used_tokens=used_tokens,
        ratio=round(ratio, 4),
        state=state,
        enforce=budget.enforce,
        active=budget.active,
    )


async def list_statuses() -> list[BudgetStatus]:
    """Current status of every budget (for the admin Budgets view)."""
    async with get_session_factory()() as session:
        budgets = (await session.execute(select(Budget))).scalars().all()
        statuses = []
        for budget in budgets:
            used_tokens, used_cost = await _usage(session, budget.scope_type, budget.scope_ref)
            statuses.append(_status(budget, used_tokens, used_cost))
    return statuses


async def block_reason_global() -> str | None:
    """Reason to block a gateway call when an enforcing global budget is
    exhausted (ADR-011 unified entry); ``None`` to allow."""
    return await _block_reason(SCOPE_GLOBAL, None)


async def block_reason_for_agent(agent_name: str) -> str | None:
    """Reason to block a run when an enforcing budget covering this agent (or
    global) is exhausted; ``None`` to allow."""
    return await _block_reason(SCOPE_AGENT, agent_name)


async def block_reason_for_council(setup_slug: str) -> str | None:
    """Reason to reject a council run — checked **before** the first model call."""
    return await _block_reason(SCOPE_COUNCIL, setup_slug)


async def block_reason_for_mcp_client(client: str) -> str | None:
    """Reason to block an MCP tool call when this access (or the global budget)
    is exhausted; ``None`` to allow.

    The reason for the own scope: without it, all foreign accesses share the house's quota
    — a single project with a loop in its code then brings operations to a halt,
    and afterwards nobody can say which one it was.
    """
    return await _block_reason(SCOPE_MCP_CLIENT, client)


async def evaluate_and_alert(
    agent_name: str | None = None,
    mcp_client: str | None = None,
    council_setup: str | None = None,
) -> None:
    """Re-evaluate the budgets touched by a finished run and emit
    ``budget.warning``/``budget.exhausted`` on a (per-day) state upgrade."""
    today = datetime.now(UTC).date()
    fired: list[tuple[str, dict]] = []
    async with get_session_factory()() as session:
        conditions = [Budget.scope_type == SCOPE_GLOBAL]
        if agent_name:
            conditions.append((Budget.scope_type == SCOPE_AGENT) & (Budget.scope_ref == agent_name))
        if mcp_client:
            conditions.append(
                (Budget.scope_type == SCOPE_MCP_CLIENT) & (Budget.scope_ref == mcp_client)
            )
        if council_setup:
            conditions.append(
                (Budget.scope_type == SCOPE_COUNCIL) & (Budget.scope_ref == council_setup)
            )
        budgets = (
            (await session.execute(select(Budget).where(Budget.active.is_(True), or_(*conditions))))
            .scalars()
            .all()
        )
        for budget in budgets:
            used_tokens, used_cost = await _usage(session, budget.scope_type, budget.scope_ref)
            status = _status(budget, used_tokens, used_cost)
            prior = (
                budget.last_alert_state
                if budget.last_alert_date and budget.last_alert_date.date() == today
                else "ok"
            )
            if _STATE_RANK[status.state] > _STATE_RANK[prior]:
                budget.last_alert_state = status.state
                budget.last_alert_date = datetime.now(UTC)
                fired.append(
                    (
                        status.state,
                        {
                            "scope_type": budget.scope_type,
                            "scope_ref": budget.scope_ref,
                            "used_cost": status.used_cost,
                            "limit_cost": budget.limit_cost,
                            "used_tokens": status.used_tokens,
                            "limit_tokens": budget.limit_tokens,
                            "ratio": status.ratio,
                        },
                    )
                )
            elif budget.last_alert_date is None or budget.last_alert_date.date() != today:
                budget.last_alert_state = status.state
                budget.last_alert_date = datetime.now(UTC)
        await session.commit()

    # Emit only after commit (Seam: events follow the committed transaction).
    for state, payload in fired:
        event = EVENT_BUDGET_EXHAUSTED if state == "exhausted" else EVENT_BUDGET_WARNING
        try:
            await emit_event(event, payload)
        except Exception:  # pragma: no cover - defensive, never break a run
            logger.warning("failed to emit budget event %s", event, exc_info=True)
