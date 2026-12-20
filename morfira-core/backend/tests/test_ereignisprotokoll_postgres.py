"""ADR-073 against real PostgreSQL: migration 0056, identifier as marker, pickup, retention.

**Why separate:** On SQLite `create_all` creates the table; here migration 0056 runs with an
`IDENTITY` identifier and JSONB, and the pickup orders by the running identifier. Run like
`tests/test_note_search_postgres.py` (instructions there). Without `TEST_POSTGRES_URL` the
module skips itself — except in CI. The event log is emptied: never point it at a production
database.
"""

import os
from datetime import UTC, datetime, timedelta

import pytest

from tests.conftest import ADMIN_HEADERS
from tests.test_note_search_postgres import POSTGRES_URL

if os.environ.get("CI") and not POSTGRES_URL:
    raise RuntimeError("TEST_POSTGRES_URL fehlt in der CI — der Postgres-Dienst ist Pflicht.")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="TEST_POSTGRES_URL nicht gesetzt — echtes PostgreSQL nötig"
)


@pytest.fixture()
def pg_client(make_client, monkeypatch):
    from app.autonomy import event_log

    monkeypatch.setenv("DATABASE_URL", POSTGRES_URL)
    monkeypatch.setattr(event_log, "SETTLE_SECONDS", 0)
    return make_client()


async def _leeren() -> None:
    from sqlalchemy import delete

    from app.db.database import get_session_factory
    from app.db.models import EventLog

    async with get_session_factory()() as session:
        await session.execute(delete(EventLog))
        await session.commit()


def test_protokoll_abholung_und_aufbewahrung_auf_postgres(pg_client):
    from sqlalchemy import select, update

    from app.autonomy import events
    from app.db.database import get_session_factory
    from app.db.models import EventLog
    from app.maintenance.cleanup import run_cleanup

    pg_client.portal.call(_leeren)
    pg_client.portal.call(events.emit_event, events.EVENT_APPROVAL_REQUESTED, {"approval_id": "a1"})
    pg_client.portal.call(events.emit_event, events.EVENT_SYNC_FAILED, {"source": "imap", "n": 3})

    erste = pg_client.get("/v1/morfira/events", headers=ADMIN_HEADERS).json()
    namen = [e["event"] for e in erste["events"]]
    assert namen == ["approval.requested", "sync.failed"]
    assert erste["events"][1]["payload"] == {"source": "imap", "n": 3}  # JSONB, Typen bleiben
    ids = [e["id"] for e in erste["events"]]
    assert ids == sorted(ids) and erste["next"] == ids[-1] == erste["latest"]

    zweite = pg_client.get(
        "/v1/morfira/events", params={"after": erste["next"]}, headers=ADMIN_HEADERS
    ).json()
    assert zweite["events"] == []

    async def altern() -> None:
        async with get_session_factory()() as session:
            await session.execute(
                update(EventLog)
                .where(EventLog.id == ids[0])
                .values(created_at=datetime.now(UTC) - timedelta(days=40))
            )
            await session.commit()

    async def rest() -> list[int]:
        async with get_session_factory()() as session:
            return list((await session.execute(select(EventLog.id))).scalars().all())

    pg_client.portal.call(altern)
    zaehler = pg_client.portal.call(run_cleanup, "manual")
    assert zaehler["event_log"] == 1
    assert pg_client.portal.call(rest) == [ids[1]]
