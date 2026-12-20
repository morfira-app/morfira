"""The event log (ADR-073): every core event, even without a channel — and the pickup by
Morfira.

**Morfira delivers, the Core reports to
Morfira.** Until here an event lived only as long as the call of `emit_event`: without an
active channel and without a rule — the normal case on the instance (0 channels, 0 rules) — nobody
saw it, not even an agent's approval request. Now `emit_event` writes a row here **first**;
Morfira picks it up via `GET /v1/morfira/events` (like the own runs via
`/v1/morfira/usage`, ADR-071) and assigns it to recipients.

- **The mark is the identifier.** `event_log.id` counts continuously; Morfira asks “everything after
  ``after``”. A row appears only when it is {@link SETTLE_SECONDS} old: an identifier is assigned
  on insert, it becomes visible on commit — without a gap, a smaller identifier could become
  visible after a larger one, and the mark would run past it.
- **Idempotent:** the same mark returns the same rows; Morfira creates each identifier only once.
- **Fault tolerant:** if the log fails, the event still goes to channels, handlers and
  rules — a log must never topple the operation it records.
"""

import logging
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select

logger = logging.getLogger(__name__)

#: How old a row must be at least before Morfira picks it up (see module doc). Shorter than
#: for the bookings (30 s, ADR-071): an event is a single short transaction, and an
#: approval should reach a human soon.
SETTLE_SECONDS = 10
EXPORT_LIMIT_MAX = 500
#: At most this much text per value in the log — an event is a message, not an archive.
_MAX_TEXT = 1000


def _kuerzen(payload: dict[str, Any]) -> dict[str, Any]:
    """Shorten texts, nested things as text — the row should stay small and JSON-safe."""
    ergebnis: dict[str, Any] = {}
    for key, value in list(payload.items())[:30]:
        if value is None or isinstance(value, bool | int | float):
            ergebnis[str(key)] = value
        elif isinstance(value, str):
            ergebnis[str(key)] = value[:_MAX_TEXT]
        else:
            ergebnis[str(key)] = str(value)[:_MAX_TEXT]
    return ergebnis


async def protokolliere(event: str, payload: dict[str, Any]) -> None:
    """One row into the log — **never raises** (the event afterwards goes to the recipients)."""
    try:
        from app.db.database import get_session_factory
        from app.db.models import EventLog

        async with get_session_factory()() as session:
            session.add(EventLog(event=event[:100], payload=_kuerzen(payload)))
            await session.commit()
    except Exception:
        logger.warning("event log write failed for %r", event, exc_info=True)


async def events_for_morfira(
    after: int, limit: int, *, now: datetime | None = None, settle_seconds: int | None = None
) -> dict[str, Any]:
    """The response of ``GET /v1/morfira/events`` (ADR-073): events after the mark ``after``, in
    order of the identifier, at most ``limit``; ``next`` is the new mark (without a new row the
    old one), ``more`` says whether more are waiting. ``latest`` is the highest identifier overall —
    if
    Morfira's mark is above it, the log is younger than the mark (a restored Core)."""
    from sqlalchemy import func

    from app.db.database import get_session_factory
    from app.db.models import EventLog

    limit = max(1, min(limit, EXPORT_LIMIT_MAX))
    settle = SETTLE_SECONDS if settle_seconds is None else settle_seconds
    until = (now or datetime.now(UTC)) - timedelta(seconds=settle)
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(EventLog)
                    .where(EventLog.id > after, EventLog.created_at <= until)
                    .order_by(EventLog.id)
                    .limit(limit + 1)
                )
            )
            .scalars()
            .all()
        )
        latest = (await session.execute(select(func.max(EventLog.id)))).scalar_one_or_none()
    more = len(rows) > limit
    rows = list(rows[:limit])
    return {
        "events": [
            {
                "id": row.id,
                "event": row.event,
                "payload": row.payload or {},
                "created_at": _aware(row.created_at).isoformat(),
            }
            for row in rows
        ],
        "next": rows[-1].id if rows else after,
        "more": more,
        "latest": latest or 0,
    }


def _aware(value: datetime) -> datetime:
    """SQLite returns timestamps without a zone — they are UTC (``func.now()``)."""
    return value if value.tzinfo else value.replace(tzinfo=UTC)


async def notification_routes() -> dict[str, Any]:
    """Where the Core itself reports to today — for Morfira's overview “Wer bekommt was?” (who gets
    what?) (ADR-073).

    Per channel name, plugin, subscribed events and whether active — **without** `config` and secret
    (the overview does not need the addresses and webhook URLs, ADR-032). Per rule event, action
    and whether active. Plus the core events, so that Morfira can check whether it assigns every
    one.
    """
    from app.autonomy.events import KERN_EREIGNISSE
    from app.db.database import get_session_factory
    from app.db.models import EventRule, NotificationChannel

    async with get_session_factory()() as session:
        channels = (
            (await session.execute(select(NotificationChannel).order_by(NotificationChannel.name)))
            .scalars()
            .all()
        )
        rules = (await session.execute(select(EventRule).order_by(EventRule.event))).scalars().all()
    return {
        "events": list(KERN_EREIGNISSE),
        "channels": [
            {
                "name": c.name,
                "plugin": c.plugin,
                "events": list(c.events or []),
                "active": bool(c.active),
            }
            for c in channels
        ],
        "rules": [{"event": r.event, "action": r.action, "active": bool(r.active)} for r in rules],
    }
