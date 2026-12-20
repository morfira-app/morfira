"""ADR-070 against a real PostgreSQL: budget and overview read the same derivation.

**Why separate:** `app/autonomy/usage.py` groups over `agent_runs` ⋈ `agents`, `chat_history`
(with `count(tokens_in)` and the filter `usage_logged_in IS NULL`) and `council_runs` — on SQLite
the suite only checks its reading; in operation `timestamptz`, `uuid` and the grouping run on
PostgreSQL (including migrations, which the lifespan brings up here).

**Run** like `tests/test_note_search_postgres.py` (instructions there). Without
`TEST_POSTGRES_URL` the module skips itself — except in CI. The three consumption tables are
emptied: never point it at a production database.
"""

import os
import uuid

import pytest

from tests.test_note_search_postgres import POSTGRES_URL

if os.environ.get("CI") and not POSTGRES_URL:
    raise RuntimeError("TEST_POSTGRES_URL fehlt in der CI — der Postgres-Dienst ist Pflicht.")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="TEST_POSTGRES_URL nicht gesetzt — echtes PostgreSQL nötig"
)


@pytest.fixture()
def pg_client(make_client, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", POSTGRES_URL)
    return make_client()


def test_budget_und_uebersicht_zaehlen_auf_postgres_dasselbe(pg_client):
    from sqlalchemy import delete

    from app.autonomy import budgets
    from app.db import monitoring_service
    from app.db.database import get_session_factory
    from app.db.models import Agent, AgentRun, ChatHistory, CouncilRun, LlmModel

    kennung = uuid.uuid4().hex[:8]

    async def szenario():
        async with get_session_factory()() as session:
            # Empty only the consumption tables — the rest of the database belongs to other tests.
            for tabelle in (ChatHistory, AgentRun, CouncilRun):
                await session.execute(delete(tabelle))
            modell = LlmModel(
                name=f"pg-modell-{kennung}",
                provider="fake-llm",
                litellm_model="fake/model",
                cost_per_1k_in=1.0,
                cost_per_1k_out=2.0,
            )
            session.add(modell)
            await session.flush()
            agent = Agent(name=f"pg-agent-{kennung}", model_id=modell.id)
            session.add(agent)
            await session.flush()
            session.add_all(
                [
                    AgentRun(agent_id=agent.id, trigger="heartbeat", tokens_in=30, tokens_out=20),
                    # Gateway without a session, with a session (question without tokens + answer),
                    # internal.
                    ChatHistory(
                        session_id="(ohne Sitzung)",
                        role="erased",
                        content="",
                        model=modell.name,
                        tokens_in=7,
                        tokens_out=5,
                    ),
                    ChatHistory(session_id="s", role="user", content="?", model=modell.name),
                    ChatHistory(
                        session_id="s",
                        role="assistant",
                        content="!",
                        model=modell.name,
                        tokens_in=7,
                        tokens_out=5,
                    ),
                    ChatHistory(
                        session_id="(intern: ace)",
                        role="erased",
                        content="",
                        model=modell.name,
                        tokens_in=7,
                        tokens_out=5,
                    ),
                    # The conversation row of an agent run does not count a second time.
                    ChatHistory(
                        session_id="s2",
                        role="assistant",
                        content="!",
                        model="agentisch",
                        tokens_in=500,
                        tokens_out=500,
                        usage_logged_in="agent_runs",
                    ),
                    CouncilRun(setup_slug="rat", tokens_in=40, tokens_out=60, cost=1.5),
                ]
            )
            await session.commit()
        async with get_session_factory()() as session:
            budget = await budgets._global_usage(session)
        kosten = await monitoring_service.cost_breakdown("24h")
        stats = await monitoring_service.collect_stats()
        reihe = await monitoring_service.timeseries("24h")
        return budget, kosten, stats, reihe

    (tokens, kosten_budget), kosten, stats, reihe = pg_client.portal.call(szenario)

    # 50 Agent + 3 × 12 Gateway + 100 Council; Kosten 0,03+0,04 (Agent) + 3 × 0,017 + 1,5.
    assert tokens == 50 + 36 + 100
    assert kosten_budget == pytest.approx(0.07 + 0.051 + 1.5)
    assert kosten["total_tokens"] == tokens
    assert kosten["total_cost"] == pytest.approx(kosten_budget, abs=1e-4)
    assert stats["cost_24h"] == pytest.approx(kosten_budget, abs=1e-4)
    assert sum(p["cost"] for p in reihe["series"]) == pytest.approx(kosten_budget, abs=1e-3)
    gateway = {r["model"]: r["messages"] for r in kosten["by_model"]}
    assert gateway == {f"pg-modell-{kennung}": 3}
    assert [r["setup"] for r in kosten["by_council"]] == ["rat"]
