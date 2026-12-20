"""The house's usage — **one** derivation for budget and overview (ADR-013/039/070).

Core has no usage table; it derives from three booking places, each for what only it
knows correctly:

- ``agent_runs`` — agent runs with the agent's model (also heartbeat and sub-agents),
- ``council_runs`` — council runs with their already computed cost across all members,
- ``chat_history`` — everything else that ran through a gateway or was booked internally
  (``history.book_usage``); rows with ``usage_logged_in`` have already been booked by a run log,
  they do not count here.

Until ADR-070 the overview (``monitoring_service.cost_breakdown``, ``collect_stats``,
``timeseries``) computed a second sum only from ``chat_history`` and without this filter: heartbeats
and
council were missing, agent setups with a session appeared twice, and setup calls cost 0 because
their own price list did not know the setup slug. That is why budget and overview have read
**these** functions ever since — a second calculation next to them would be a second truth.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.autonomy.usage_context import SOURCE_APPS, BookingRef
from app.db.models import Agent, AgentRun, ChatHistory, CouncilRun, LlmModel, Setup

ORIGIN_GATEWAY = "gateway"
ORIGIN_AGENT = "agent"
ORIGIN_COUNCIL = "council"

#: **The currency of every price and every cost figure of the Core** (ADR-071). The prices
#: (`llm_models.cost_per_1k_*`) carry no currency — it was only a comment on the budget
#: (“EUR / day”) and a formatting in the Core UI, while the pages of the
#: Core administration in Morfira showed “$”. One constant instead of a setting: a setting
#: would, when switched, silently reinterpret every stored price and every budget limit as another
#: currency without converting a single amount. Whoever wants to maintain another currency some day
#: needs a column per price and a conversion — then again with an ADR.
COST_CURRENCY = "EUR"

#: A conversation row counts only if no run log has already booked it (ADR-039).
GATEWAY_COUNTED = ChatHistory.usage_logged_in.is_(None)

logger = logging.getLogger(__name__)

PriceMaps = tuple[dict[str, tuple[float, float]], dict[uuid.UUID, tuple[float, float]]]


@dataclass(frozen=True)
class UsageLine:
    """Usage of an origin, grouped by its key.

    ``label`` is, for ``gateway``, the booked model name (or setup slug), for ``agent`` the
    agent name, for ``council`` the setup slug. ``count`` counts bookings or runs.
    """

    origin: str
    label: str
    tokens_in: int
    tokens_out: int
    count: int
    cost: float

    @property
    def tokens(self) -> int:
        return self.tokens_in + self.tokens_out


async def price_maps(session: AsyncSession) -> PriceMaps:
    """Prices per model name and per model identifier (per 1k tokens, ``llm_models.cost_per_1k_*``).

    A model **without** a price (both fields empty) is not in it — every caller reads with
    ``.get(…, (0.0, 0.0))`` and computes it as before with 0; whoever needs to know whether there
    was a price
    (``usage.cost`` of the gateway, the pickup by Morfira, ADR-071) asks ``in``.
    """
    rows = (
        await session.execute(
            select(LlmModel.id, LlmModel.name, LlmModel.cost_per_1k_in, LlmModel.cost_per_1k_out)
        )
    ).all()
    by_name: dict[str, tuple[float, float]] = {}
    by_id: dict[uuid.UUID, tuple[float, float]] = {}
    for mid, name, cin, cout in rows:
        if cin is None and cout is None:
            continue
        pair = (float(cin or 0.0), float(cout or 0.0))
        by_name[name] = pair
        by_id[mid] = pair
    # A setup call is booked under the **slug** (the session thus shows which setup
    # answered) — but the slug is in no price list, and a cost budget measured €0 for
    # every setup call. It therefore carries the price of its model (ADR-039). A model
    # of the same name takes precedence.
    setups = (await session.execute(select(Setup.slug, Setup.model_id))).all()
    for slug, model_id in setups:
        if model_id in by_id:
            by_name.setdefault(slug, by_id[model_id])
    return by_name, by_id


def cost_of(tokens_in: int, tokens_out: int, price: tuple[float, float]) -> float:
    return tokens_in / 1000 * price[0] + tokens_out / 1000 * price[1]


async def usage_since(session: AsyncSession, since: datetime) -> list[UsageLine]:
    """Every model call since ``since`` **exactly once**, grouped by origin."""
    by_name, by_id = await price_maps(session)
    lines: list[UsageLine] = []

    agent_rows = (
        await session.execute(
            select(
                Agent.name,
                Agent.model_id,
                func.coalesce(func.sum(AgentRun.tokens_in), 0),
                func.coalesce(func.sum(AgentRun.tokens_out), 0),
                func.count(),
            )
            .join(Agent, Agent.id == AgentRun.agent_id)
            .where(AgentRun.created_at >= since)
            .group_by(Agent.name, Agent.model_id)
        )
    ).all()
    for name, model_id, tin, tout, cnt in agent_rows:
        price = by_id.get(model_id, (0.0, 0.0)) if model_id else (0.0, 0.0)
        cost = cost_of(int(tin), int(tout), price)
        lines.append(UsageLine(ORIGIN_AGENT, name, int(tin), int(tout), int(cnt), cost))

    chat_rows = (
        await session.execute(
            select(
                ChatHistory.model,
                func.coalesce(func.sum(ChatHistory.tokens_in), 0),
                func.coalesce(func.sum(ChatHistory.tokens_out), 0),
                # Bookings, not rows: a conversation's question row carries no tokens.
                func.count(ChatHistory.tokens_in),
            )
            .where(ChatHistory.created_at >= since, GATEWAY_COUNTED)
            .group_by(ChatHistory.model)
        )
    ).all()
    for model, tin, tout, cnt in chat_rows:
        if not cnt and not tin and not tout:
            continue
        price = by_name.get(model or "", (0.0, 0.0))
        lines.append(
            UsageLine(
                ORIGIN_GATEWAY,
                model or "—",
                int(tin),
                int(tout),
                int(cnt),
                cost_of(int(tin), int(tout), price),
            )
        )

    council_rows = (
        await session.execute(
            select(
                CouncilRun.setup_slug,
                func.coalesce(func.sum(CouncilRun.tokens_in), 0),
                func.coalesce(func.sum(CouncilRun.tokens_out), 0),
                func.coalesce(func.sum(CouncilRun.cost), 0.0),
                func.count(),
            )
            .where(CouncilRun.created_at >= since)
            .group_by(CouncilRun.setup_slug)
        )
    ).all()
    for slug, tin, tout, cost, cnt in council_rows:
        lines.append(
            UsageLine(ORIGIN_COUNCIL, slug, int(tin), int(tout), int(cnt), float(cost or 0.0))
        )
    return lines


def usage_totals(lines: Iterable[UsageLine]) -> tuple[int, float]:
    """Tokens and cost across all origins — the number that the global budget measures."""
    tokens = 0
    cost = 0.0
    for line in lines:
        tokens += line.tokens
        cost += line.cost
    return tokens, cost


async def usage_timeline(session: AsyncSession, since: datetime) -> list[tuple[datetime, float]]:
    """The same bookings as :func:`usage_since`, per row with timestamp and cost.

    For the overview's cost curve: the time series thus counts exactly what the sum counts —
    the same three sources, the same filter, the same prices.
    """
    by_name, by_id = await price_maps(session)
    points: list[tuple[datetime, float]] = []
    agent_rows = (
        await session.execute(
            select(AgentRun.created_at, Agent.model_id, AgentRun.tokens_in, AgentRun.tokens_out)
            .join(Agent, Agent.id == AgentRun.agent_id)
            .where(AgentRun.created_at >= since)
        )
    ).all()
    for created, model_id, tin, tout in agent_rows:
        price = by_id.get(model_id, (0.0, 0.0)) if model_id else (0.0, 0.0)
        points.append((created, cost_of(int(tin or 0), int(tout or 0), price)))
    chat_rows = (
        await session.execute(
            select(
                ChatHistory.created_at,
                ChatHistory.model,
                ChatHistory.tokens_in,
                ChatHistory.tokens_out,
            ).where(ChatHistory.created_at >= since, GATEWAY_COUNTED)
        )
    ).all()
    for created, model, tin, tout in chat_rows:
        price = by_name.get(model or "", (0.0, 0.0))
        points.append((created, cost_of(int(tin or 0), int(tout or 0), price)))
    council_rows = (
        await session.execute(
            select(CouncilRun.created_at, CouncilRun.cost).where(CouncilRun.created_at >= since)
        )
    ).all()
    for created, cost in council_rows:
        points.append((created, float(cost or 0.0)))
    return points


# ── Cost per call and pickup by Morfira (ADR-071) ─────────────────────────────────────────────


def _aware(value: datetime) -> datetime:
    """SQLite returns timestamps without a zone — they are UTC (columns ``timezone=True``)."""
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def _council_cost(cost: float | None, tokens_in: int, tokens_out: int) -> float | None:
    """A council computes its cost itself (models without a price with 0). If it has tokens and
    costs
    nothing, every price was missing — “without a price”, not 0."""
    value = float(cost or 0.0)
    if value == 0.0 and (tokens_in or tokens_out):
        return None
    return value


async def cost_of_bookings(session: AsyncSession, refs: Sequence[BookingRef]) -> float | None:
    """What these bookings cost — the same prices as budget and overview.

    For the gateway's ``usage.cost``: exactly the rows that the budget counts for this
    call are counted (the collector in ``usage_context``), with sub-agents and council members.
    ``None`` if none of them had a price — a caller should be able to tell “without a price” from
    “€0”.
    """
    if not refs:
        return None
    by_name, by_id = await price_maps(session)
    ids: dict[str, list[uuid.UUID]] = {}
    for ref in refs:
        ids.setdefault(ref.table, []).append(ref.id)
    total = 0.0
    priced = False
    if ids.get("chat_history"):
        chat_rows = (
            await session.execute(
                select(ChatHistory.model, ChatHistory.tokens_in, ChatHistory.tokens_out).where(
                    ChatHistory.id.in_(ids["chat_history"])
                )
            )
        ).all()
        for model, tin, tout in chat_rows:
            price = by_name.get(model or "")
            if price is not None:
                priced = True
                total += cost_of(int(tin or 0), int(tout or 0), price)
    if ids.get("agent_runs"):
        agent_rows = (
            await session.execute(
                select(Agent.model_id, AgentRun.tokens_in, AgentRun.tokens_out)
                .join(Agent, Agent.id == AgentRun.agent_id)
                .where(AgentRun.id.in_(ids["agent_runs"]))
            )
        ).all()
        for model_id, tin, tout in agent_rows:
            price = by_id.get(model_id) if model_id else None
            if price is not None:
                priced = True
                total += cost_of(int(tin or 0), int(tout or 0), price)
    if ids.get("council_runs"):
        council_rows = (
            await session.execute(
                select(CouncilRun.cost, CouncilRun.tokens_in, CouncilRun.tokens_out).where(
                    CouncilRun.id.in_(ids["council_runs"])
                )
            )
        ).all()
        for cost, tin, tout in council_rows:
            value = _council_cost(cost, int(tin or 0), int(tout or 0))
            if value is not None:
                priced = True
                total += value
    return total if priced else None


#: How old a booking must be at least before Morfira picks it up. A row becomes visible only on
#: commit, but its timestamp can be older than that of one already visible — without a
#: gap the mark would run past it, and it would be missing forever.
SETTLE_SECONDS = 30
EXPORT_LIMIT_MAX = 1000


@dataclass(frozen=True)
class ExportedBooking:
    """A booking as Morfira picks it up (``GET /v1/morfira/usage``)."""

    id: str
    created_at: datetime
    source: str
    type: str
    name: str | None
    model: str | None
    tokens_in: int
    tokens_out: int
    cost: float | None
    ok: bool
    request_id: str | None

    @property
    def key(self) -> tuple[datetime, str]:
        return (self.created_at, self.id)

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "created_at": self.created_at.isoformat(),
            "source": self.source,
            "type": self.type,
            "name": self.name,
            "model": self.model,
            "tokens_in": self.tokens_in,
            "tokens_out": self.tokens_out,
            "cost": None if self.cost is None else round(self.cost, 10),
            "ok": self.ok,
            "request_id": self.request_id,
        }


def booking_key(table: str, row_id: uuid.UUID) -> str:
    """The identifier of a booking across all three places: ``agent_runs:<uuid>``."""
    return f"{table}:{row_id}"


def parse_marker(marker: str | None) -> tuple[datetime, str] | None:
    """The mark ``<ISO timestamp>|<identifier>`` — the last booking picked up."""
    if not marker:
        return None
    when, sep, key = marker.partition("|")
    if not sep:
        raise ValueError("marker must be '<iso timestamp>|<booking id>'")
    return (_aware(datetime.fromisoformat(when)), key)


def format_marker(booking: ExportedBooking) -> str:
    return f"{booking.created_at.isoformat()}|{booking.id}"


async def bookings_for_morfira(
    session: AsyncSession,
    after: tuple[datetime, str] | None,
    limit: int,
    *,
    now: datetime | None = None,
    settle_seconds: int = SETTLE_SECONDS,
) -> tuple[list[ExportedBooking], bool]:
    """The Core's own bookings after the mark ``after`` — **without** origin ``apps``.

    Morfira counts every call it sends through its counting point itself (``source = 'apps'``);
    here is everything else: heartbeats, MCP accesses, internal calls, administration, foreign keys.
    Rows without an origin stem from before ADR-071 and stay out — whether Morfira counted them can
    no longer be said. Ordered by ``(created_at, id)`` across all three places; a row
    appears only when it is ``settle_seconds`` old. Returns: at most ``limit`` bookings and
    whether more are waiting after that. Idempotent: the same mark returns the same rows, and
    Morfira creates
    each only once (unique identifier).
    """
    limit = max(1, min(limit, EXPORT_LIMIT_MAX))
    moment = now or datetime.now(UTC)
    until = moment - timedelta(seconds=settle_seconds)
    since = after[0] if after else None
    by_name, by_id = await price_maps(session)
    model_names = {
        mid: name for mid, name in (await session.execute(select(LlmModel.id, LlmModel.name))).all()
    }
    # A bit more than the limit per place: rows with the same timestamp as the mark only drop out
    # in Python (the identifiers of the three places cannot be compared
    # dialect-safely in SQL).
    fetch = limit + 50
    rows: list[ExportedBooking] = []
    full = False

    def own(column: Any) -> Any:
        return [column.is_not(None), column != SOURCE_APPS]

    agent_q = (
        select(
            AgentRun.id,
            AgentRun.created_at,
            AgentRun.source,
            AgentRun.request_id,
            AgentRun.tokens_in,
            AgentRun.tokens_out,
            AgentRun.status,
            Agent.name,
            Agent.model_id,
        )
        .join(Agent, Agent.id == AgentRun.agent_id)
        .where(*own(AgentRun.source), AgentRun.created_at <= until)
    )
    if since is not None:
        agent_q = agent_q.where(AgentRun.created_at >= since)
    agent_rows = (await session.execute(agent_q.order_by(AgentRun.created_at).limit(fetch))).all()
    full = full or len(agent_rows) == fetch
    for rid, created, source, request_id, tin, tout, status, name, model_id in agent_rows:
        price = by_id.get(model_id) if model_id else None
        rows.append(
            ExportedBooking(
                id=booking_key("agent_runs", rid),
                created_at=_aware(created),
                source=source,
                type=ORIGIN_AGENT,
                name=name,
                model=model_names.get(model_id) if model_id else None,
                tokens_in=int(tin or 0),
                tokens_out=int(tout or 0),
                cost=cost_of(int(tin or 0), int(tout or 0), price) if price else None,
                ok=status == "ok",
                request_id=request_id,
            )
        )

    chat_q = select(
        ChatHistory.id,
        ChatHistory.created_at,
        ChatHistory.source,
        ChatHistory.request_id,
        ChatHistory.tokens_in,
        ChatHistory.tokens_out,
        ChatHistory.model,
    ).where(
        *own(ChatHistory.source),
        GATEWAY_COUNTED,
        or_(ChatHistory.tokens_in.is_not(None), ChatHistory.tokens_out.is_not(None)),
        ChatHistory.created_at <= until,
    )
    if since is not None:
        chat_q = chat_q.where(ChatHistory.created_at >= since)
    chat_rows = (await session.execute(chat_q.order_by(ChatHistory.created_at).limit(fetch))).all()
    full = full or len(chat_rows) == fetch
    for rid, created, source, request_id, tin, tout, model in chat_rows:
        price = by_name.get(model or "")
        rows.append(
            ExportedBooking(
                id=booking_key("chat_history", rid),
                created_at=_aware(created),
                source=source,
                type=ORIGIN_GATEWAY,
                name=None,
                model=model,
                tokens_in=int(tin or 0),
                tokens_out=int(tout or 0),
                cost=cost_of(int(tin or 0), int(tout or 0), price) if price else None,
                ok=True,
                request_id=request_id,
            )
        )

    council_q = select(
        CouncilRun.id,
        CouncilRun.created_at,
        CouncilRun.source,
        CouncilRun.request_id,
        CouncilRun.tokens_in,
        CouncilRun.tokens_out,
        CouncilRun.cost,
        CouncilRun.status,
        CouncilRun.setup_slug,
    ).where(*own(CouncilRun.source), CouncilRun.created_at <= until)
    if since is not None:
        council_q = council_q.where(CouncilRun.created_at >= since)
    council_rows = (
        await session.execute(council_q.order_by(CouncilRun.created_at).limit(fetch))
    ).all()
    full = full or len(council_rows) == fetch
    for rid, created, source, request_id, tin, tout, cost, status, slug in council_rows:
        rows.append(
            ExportedBooking(
                id=booking_key("council_runs", rid),
                created_at=_aware(created),
                source=source,
                type=ORIGIN_COUNCIL,
                name=slug,
                model=slug,
                tokens_in=int(tin or 0),
                tokens_out=int(tout or 0),
                cost=_council_cost(cost, int(tin or 0), int(tout or 0)),
                ok=status != "error",
                request_id=request_id,
            )
        )

    if after is not None:
        rows = [row for row in rows if row.key > after]
    rows.sort(key=lambda row: row.key)
    more = full or len(rows) > limit
    return rows[:limit], more


async def cost_of_request(refs: Sequence[BookingRef]) -> float | None:
    """:func:`cost_of_bookings` with its own session — for the gateway (routes open none)."""
    if not refs:
        return None
    # lazy: keeps the module importable without a DB
    from app.db.database import get_session_factory

    async with get_session_factory()() as session:
        return await cost_of_bookings(session, refs)


async def usage_with_cost(
    tokens_in: int | None, tokens_out: int | None, refs: Sequence[BookingRef]
) -> dict[str, Any]:
    """The ``usage`` block of a gateway response, with ``cost`` and ``currency`` (ADR-071).

    The same field that OpenRouter sends and that Morfira already reads there (Apps ADR 0180):
    Morfira
    thereby books the Core's cost as reported by the provider, instead of guessing a price of its
    own.
    Without a price the field is absent — a 0 would look like “free”.
    """
    tin, tout = int(tokens_in or 0), int(tokens_out or 0)
    usage: dict[str, Any] = {
        "prompt_tokens": tin,
        "completion_tokens": tout,
        "total_tokens": tin + tout,
    }
    try:
        cost = await cost_of_request(refs)
    except Exception:  # pragma: no cover - a price lookup must not fail the answer
        logger.warning("failed to price gateway usage", exc_info=True)
        cost = None
    if cost is not None:
        usage["cost"] = round(cost, 10)
        usage["currency"] = COST_CURRENCY
    return usage


async def export_for_morfira(marker: str | None, limit: int) -> dict[str, Any]:
    """The response of ``GET /v1/morfira/usage`` (ADR-071): bookings after the mark, the next
    mark and whether more are waiting. Without a new booking the mark stays as it was."""
    # lazy: keeps the module importable without a DB
    from app.db.database import get_session_factory

    after = parse_marker(marker)
    async with get_session_factory()() as session:
        rows, more = await bookings_for_morfira(
            session, after, limit, settle_seconds=SETTLE_SECONDS
        )
    return {
        "currency": COST_CURRENCY,
        "bookings": [row.as_dict() for row in rows],
        "next": format_marker(rows[-1]) if rows else marker,
        "more": more,
    }
