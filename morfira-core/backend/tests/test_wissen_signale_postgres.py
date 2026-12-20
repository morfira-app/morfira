"""Evidence counter and gap list against a real PostgreSQL (knowledge expansion M3, ADR-059).

**Why separate:** counting uses `INSERT … ON CONFLICT DO UPDATE` in the dialect of the connection.
The suite on SQLite checks the SQLite branch; what runs in production is the PostgreSQL branch —
including
migration 0050, which the lifespan brings up here.

The question goes through a real answer path (`core_search_knowledge` via `/mcp`), not past
`retrieve()`: the counter should sit where the paths converge.

**Running it** like `tests/test_note_search_postgres.py` (the instructions are there). Without
`TEST_POSTGRES_URL` the module skips itself — except in CI.
"""

import os

import pytest

from tests.test_note_search_postgres import POSTGRES_URL, _setup, _wipe_notes

if os.environ.get("CI") and not POSTGRES_URL:
    raise RuntimeError("TEST_POSTGRES_URL fehlt in der CI — der Postgres-Dienst ist Pflicht.")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="TEST_POSTGRES_URL nicht gesetzt — echtes PostgreSQL nötig"
)

NOTES = "/api/v1/notes"


@pytest.fixture()
def pg_client(make_client, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", POSTGRES_URL)
    client = make_client()
    _wipe_notes()
    yield client


def _frage(pg_client, query: str) -> None:
    from tests.conftest import ADMIN_HEADERS

    response = pg_client.post(
        "/mcp",
        headers=ADMIN_HEADERS,
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {
                "name": "core_search_knowledge",
                "arguments": {"query": query, "collection": "suche"},
            },
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["result"]["isError"] is False, response.text


def test_citations_and_gaps_are_counted_by_upsert(pg_client):
    from tests.conftest import ADMIN_HEADERS

    pg_client.put(
        "/api/v1/admin/settings/mcp_server_enabled", headers=ADMIN_HEADERS, json={"value": "true"}
    )
    headers = _setup(pg_client)
    res = pg_client.post(
        NOTES,
        headers=headers,
        json={
            "collection": "suche",
            "title": "Regiestunden",
            "body_md": "# Regiestunden\n\nStundensatz 55 €.\n",
        },
    )
    assert res.status_code == 201, res.text
    note_id = res.json()["id"]

    def setting(key: str, value: str) -> None:
        pg_client.put(f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value})

    setting("knowledge_gap_score", "0.01")  # the test embedder hits weakly
    for _ in range(3):
        _frage(pg_client, "Regiestunden Stundensatz")
    read = pg_client.get(f"{NOTES}/{note_id}", headers=headers).json()
    assert read["citation_count"] == 3, "drei Antworten, drei Belege — in einer Tageszeile"

    setting("knowledge_gap_score", "0.99")
    for _ in range(3):
        _frage(pg_client, "Wo liegt der Containerschlüssel")
    setting("knowledge_gap_min_count", "3")
    report = pg_client.get(f"{NOTES}/gardening?collection=suche", headers=headers).json()
    asked = [f for f in report["findings"] if f["kind"] == "asked_unanswered"]
    assert [(f["title"], f["detail"]["count"]) for f in asked] == [
        ("Wo liegt der containerschlüssel?", 3)
    ]
