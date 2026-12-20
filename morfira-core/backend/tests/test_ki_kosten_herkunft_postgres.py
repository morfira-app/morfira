"""ADR-071 against a real PostgreSQL: origin and identifier of the bookings, pickup by Morfira.

**Why separate:** The pickup (`usage.bookings_for_morfira`) orders over three tables by
`timestamptz` and `uuid`, filters on the columns from migration 0055 and reads the marker back with
microseconds — on SQLite the suite only checks the reading (there is neither `timestamptz`
nor a `uuid` type there). Here migrations, gateway and pickup run on PostgreSQL.

**Run** like `tests/test_note_search_postgres.py` (instructions there). Without
`TEST_POSTGRES_URL` the module skips itself — except in CI. The three consumption tables are
emptied: never point it at a production database.
"""

import os
import uuid
from datetime import UTC, datetime, timedelta

import pytest

from tests.conftest import ADMIN_HEADERS
from tests.test_note_search_postgres import POSTGRES_URL
from tests.test_openai_gateway import setup_fake_model

if os.environ.get("CI") and not POSTGRES_URL:
    raise RuntimeError("TEST_POSTGRES_URL fehlt in der CI — der Postgres-Dienst ist Pflicht.")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="TEST_POSTGRES_URL nicht gesetzt — echtes PostgreSQL nötig"
)


@pytest.fixture()
def pg_client(make_client, monkeypatch):
    from app.autonomy import usage

    monkeypatch.setenv("DATABASE_URL", POSTGRES_URL)
    monkeypatch.setattr(usage, "SETTLE_SECONDS", 0)
    return make_client()


async def _leeren() -> None:
    from sqlalchemy import delete

    from app.db.database import get_session_factory
    from app.db.models import AgentRun, ChatHistory, CouncilRun

    async with get_session_factory()() as session:
        # Only the consumption tables — the rest of the database belongs to other tests.
        for tabelle in (ChatHistory, AgentRun, CouncilRun):
            await session.execute(delete(tabelle))
        await session.commit()


def test_abholung_ueber_drei_orte_nur_eigene_und_idempotent(pg_client):
    from app.autonomy.usage import bookings_for_morfira, format_marker, parse_marker
    from app.db.database import get_session_factory
    from app.db.models import Agent, AgentRun, ChatHistory, CouncilRun, LlmModel

    kennung = uuid.uuid4().hex[:8]
    jetzt = datetime.now(UTC)

    async def szenario():
        await _leeren()
        async with get_session_factory()() as session:
            modell = LlmModel(
                name=f"pg-k3-{kennung}",
                provider="fake-llm",
                litellm_model="fake/model",
                cost_per_1k_in=1.0,
                cost_per_1k_out=2.0,
            )
            session.add(modell)
            await session.flush()
            agent = Agent(name=f"pg-k3-agent-{kennung}", model_id=modell.id)
            session.add(agent)
            await session.flush()
            t = [jetzt - timedelta(minutes=10 - i) for i in range(6)]
            session.add_all(
                [
                    # A call from Morfira (conversation row) — Morfira counts it itself.
                    ChatHistory(
                        session_id="(ohne Sitzung)",
                        role="erased",
                        content="",
                        model=modell.name,
                        tokens_in=7,
                        tokens_out=5,
                        source="apps",
                        request_id="aus-apps",
                        created_at=t[0],
                    ),
                    # A heartbeat in the Core.
                    AgentRun(
                        agent_id=agent.id,
                        trigger="heartbeat",
                        tokens_in=30,
                        tokens_out=20,
                        source="heartbeat",
                        request_id="hb-1",
                        created_at=t[1],
                    ),
                    # Booked before migration 0055 — origin unknown, is not picked up.
                    AgentRun(
                        agent_id=agent.id,
                        trigger="chat",
                        tokens_in=1,
                        tokens_out=1,
                        created_at=t[2],
                    ),
                    # An MCP access, a panel of the administration, an internal call.
                    ChatHistory(
                        session_id="mcp:claude",
                        role="assistant",
                        content="!",
                        model=modell.name,
                        tokens_in=7,
                        tokens_out=5,
                        source="mcp:claude",
                        request_id="mcp-1",
                        created_at=t[3],
                    ),
                    CouncilRun(
                        setup_slug="rat",
                        tokens_in=40,
                        tokens_out=60,
                        cost=1.5,
                        source="admin",
                        request_id="rat-1",
                        created_at=t[4],
                    ),
                    ChatHistory(
                        session_id="(intern: ace)",
                        role="erased",
                        content="",
                        model="ohne-preis",
                        tokens_in=7,
                        tokens_out=5,
                        source="internal:ace",
                        request_id="ace-1",
                        created_at=t[5],
                    ),
                ]
            )
            await session.commit()

        async with get_session_factory()() as session:
            alle, mehr = await bookings_for_morfira(session, None, 100, settle_seconds=0)
            # Page by page with the marker via the string — the way Morfira sends it back.
            seiten: list[str] = []
            marke = None
            for _ in range(10):
                rows, weiter = await bookings_for_morfira(
                    session, parse_marker(marke), 1, settle_seconds=0
                )
                seiten += [r.request_id or "" for r in rows]
                if rows:
                    marke = format_marker(rows[-1])
                if not weiter:
                    break
            nochmal, _ = await bookings_for_morfira(
                session, parse_marker(marke), 100, settle_seconds=0
            )
            # Only retrievable once it is old enough.
            frisch, _ = await bookings_for_morfira(
                session, None, 100, now=jetzt - timedelta(minutes=8), settle_seconds=0
            )
        return alle, mehr, seiten, nochmal, frisch

    alle, mehr, seiten, nochmal, frisch = pg_client.portal.call(szenario)

    assert [b.request_id for b in alle] == ["hb-1", "mcp-1", "rat-1", "ace-1"]
    assert mehr is False
    assert [b.source for b in alle] == ["heartbeat", "mcp:claude", "admin", "internal:ace"]
    lauf, mcp, rat, intern = alle
    assert lauf.type == "agent" and lauf.cost == pytest.approx(0.03 + 0.04)
    assert mcp.cost == pytest.approx(0.007 + 0.01)
    assert rat.cost == pytest.approx(1.5)
    assert intern.cost is None  # model without a price: “without a price”, not 0
    assert seiten == ["hb-1", "mcp-1", "rat-1", "ace-1"]  # each exactly once
    assert nochmal == []
    assert [b.request_id for b in frisch] == ["hb-1"]


def test_gateway_bucht_herkunft_und_kennung_auf_postgres(pg_client):
    """Migration 0055 is applied, and the gateway writes both columns — from Morfira with the
    caller's identifier, without a header as an ordinary key."""
    from sqlalchemy import select

    from app.db.database import get_session_factory
    from app.db.models import ChatHistory, LlmModel

    pg_client.portal.call(_leeren)

    async def modell_weg():
        from sqlalchemy import delete

        async with get_session_factory()() as session:
            await session.execute(delete(LlmModel).where(LlmModel.name == "pg-k3-gateway"))
            await session.commit()

    pg_client.portal.call(modell_weg)
    setup_fake_model(pg_client, name="pg-k3-gateway", cost_per_1k_in=1.0, cost_per_1k_out=2.0)
    antwort = pg_client.post(
        "/v1/chat/completions",
        headers={**ADMIN_HEADERS, "X-Morfira-Usage": "apps", "X-Request-Id": "pg-apps-1"},
        json={"model": "pg-k3-gateway", "messages": [{"role": "user", "content": "x"}]},
    ).json()
    assert antwort["usage"]["cost"] == pytest.approx(0.017)
    assert antwort["usage"]["currency"] == "EUR"

    async def lesen():
        async with get_session_factory()() as session:
            rows = (await session.execute(select(ChatHistory))).scalars().all()
            return [(r.source, r.request_id) for r in rows if r.tokens_in is not None]

    assert pg_client.portal.call(lesen) == [("apps", "pg-apps-1")]
    abgeholt = pg_client.get("/v1/morfira/usage", headers=ADMIN_HEADERS).json()
    assert abgeholt["bookings"] == []
    pg_client.portal.call(modell_weg)
