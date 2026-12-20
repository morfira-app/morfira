"""Origin and identifier of every booking (ADR-071).

Core books its usage in three places (``chat_history``, ``agent_runs``, ``council_runs``,
ADR-070). Until ADR-071 none of these rows said **who** triggered the call, and the
identifier ``X-Request-Id`` lay only in tracing spans. That is why nobody could answer the one
question
that a total sum needs: has Morfira already counted this call? A call Apps → Core →
provider stood in both counting points.

Every booking therefore carries two pieces of information from the call's context:

- ``source`` — the origin. ``apps`` means: Morfira sent this call through its counting point
  (``ai_usage``, Apps ADR 0180) and counts it itself. Everything else is an **own**
  run of the Core, which Morfira picks up (``GET /v1/morfira/usage``): ``heartbeat``,
  ``mcp:<access>``,
  ``internal:<origin>``, ``admin``, ``api``.
- ``request_id`` — the call's identifier: the caller's ``X-Request-Id``, otherwise a generated one.

The information travels in the context instead of through signatures — like ``current_end_user``
(ADR-018): a
parameter would be forgotten at the next booking place. They are set in exactly three places:
``RequestIdMiddleware`` (identifier, origin ``api`` as the default of an HTTP request), the
authentication (``auth._apply``: origin by key and header) and the heartbeat
(``heartbeat.run_heartbeat_cycle``). Outside a request, ``internal`` applies.

On top of that a **collector**: whoever needs to know what a call cost (the gateway for
``usage.cost``)
opens it with :func:`collect_bookings`; every counted booking reports there with table and
identifier. This way the gateway computes the cost from exactly the rows that the budget counts —
with
sub-agents and council members —, instead of putting a second calculation next to it.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass

#: Morfira sent the call through its counting point and counts it itself (Apps ADR 0463).
SOURCE_APPS = "apps"
#: A heartbeat cycle of an agent (ADR-009) — also triggered by hand.
SOURCE_HEARTBEAT = "heartbeat"
#: A foreign access through the MCP server; the booking carries ``mcp:<access>``.
SOURCE_MCP = "mcp"
#: An internal call outside the gateways (``booking.complete_booked``):
#: ``internal:<origin>``.
SOURCE_INTERNAL = "internal"
#: Administration (admin key) — playground, eval, Core UI.
SOURCE_ADMIN = "admin"
#: Every other caller with a gateway key (or a public setup).
SOURCE_API = "api"

#: The header with which Morfira says: “I count this call myself.” Set only by Apps'
#: OpenAI-compatible driver on the Core connection (``openai-compatible.ts``) — that is, exactly
#: where Apps books every call in ``ai_usage``. A feature of the path, not of the key: Apps
#: talks to the Core, depending on the installation, with the ``act_as`` key or with the
#: bootstrap key, and the same ``act_as`` key also calls endpoints that Apps does not
#: book.
APPS_USAGE_HEADER = "x-morfira-usage"
APPS_USAGE_VALUE = "apps"

#: Longest stored origin (column ``source``, migration 0055).
SOURCE_MAX = 120


@dataclass(frozen=True)
class BookingRef:
    """A counted booking — ``table``: ``chat_history``, ``agent_runs`` or ``council_runs``."""

    table: str
    id: uuid.UUID


@dataclass(frozen=True)
class BookingContext:
    """Origin and identifier, captured — for a stream that is iterated later."""

    source: str
    request_id: str | None


_source: ContextVar[str] = ContextVar("booking_source", default=SOURCE_INTERNAL)
_request_id: ContextVar[str | None] = ContextVar("booking_request_id", default=None)
_collected: ContextVar[list[BookingRef] | None] = ContextVar("booking_collected", default=None)


def new_request_id() -> str:
    return uuid.uuid4().hex


def set_source(source: str) -> None:
    _source.set(source[:SOURCE_MAX])


def current_source() -> str:
    return _source.get()


def set_request_id(request_id: str | None) -> None:
    _request_id.set(request_id)


def current_request_id() -> str:
    """The call's identifier — without one set, a fresh one (per booking, not stored)."""
    return _request_id.get() or new_request_id()


def snapshot() -> BookingContext:
    return BookingContext(_source.get(), _request_id.get())


def restore(ctx: BookingContext) -> None:
    """Sets a captured context — in the stream, which can run outside the request."""
    _source.set(ctx.source)
    _request_id.set(ctx.request_id)


@contextmanager
def booking_scope(source: str, request_id: str | None = None) -> Iterator[None]:
    """Origin and identifier for a run outside a request (heartbeat)."""
    source_token = _source.set(source[:SOURCE_MAX])
    id_token = _request_id.set(request_id or _request_id.get() or new_request_id())
    try:
        yield
    finally:
        _source.reset(source_token)
        _request_id.reset(id_token)


def stamp() -> dict[str, str]:
    """The ``source``/``request_id`` columns of a new booking row."""
    return {"source": current_source(), "request_id": current_request_id()}


def note_booking(table: str, row_id: uuid.UUID) -> None:
    """A **counted** booking reports to the open collector (without a collector: nothing)."""
    collected = _collected.get()
    if collected is not None:
        collected.append(BookingRef(table, row_id))


@contextmanager
def collect_bookings() -> Iterator[list[BookingRef]]:
    """Collects this call's counted bookings (also from sub-agents and members)."""
    collected: list[BookingRef] = []
    token = _collected.set(collected)
    try:
        yield collected
    finally:
        _collected.reset(token)


def start_collecting() -> list[BookingRef]:
    """Like :func:`collect_bookings`, without resetting — for a stream without a block end."""
    collected: list[BookingRef] = []
    _collected.set(collected)
    return collected
