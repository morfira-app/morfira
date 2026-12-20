"""The pair comparison of the content gardener against a real PostgreSQL (M7, ADR-062).

**Why separate:** On PostgreSQL `VectorStore.similar_pairs` compares the vectors in **one**
query over the partition `chunk_vectors_<dim>` (pgvector `<=>`, `= ANY(:ids)`). The suite on
SQLite only checks the fallback path in Python; what runs in operation is this one — including
migration 0052,
which the lifespan brings up here.

**Run** like `tests/test_note_search_postgres.py` (instructions there). Without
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


def _note(pg_client, headers, title: str, body: str) -> None:
    res = pg_client.post(
        NOTES,
        headers=headers,
        json={"collection": "suche", "title": title, "body_md": body, "visibility": "shared"},
    )
    assert res.status_code == 201, res.text


def test_similar_pairs_find_the_candidate_and_a_verdict_sticks(pg_client):
    from tests.conftest import ADMIN_HEADERS

    pg_client.put(
        "/api/v1/admin/settings/gardener_contradiction_similarity",
        headers=ADMIN_HEADERS,
        json={"value": "0.5"},
    )
    headers = {**_setup(pg_client), "X-End-User-Groups": "admin"}
    _note(pg_client, headers, "Preise", "# Preise\n\nDer Stundensatz eines Gesellen: 58 € netto.\n")
    _note(
        pg_client,
        headers,
        "Kalkulation",
        "# Kalkulation\n\nIm Angebot rechnen wir die Gesellenstunde mit 54 € netto.\n",
    )
    _note(pg_client, headers, "Lager", "# Lager\n\nDas Lager liegt hinter der Halle.\n")
    res = pg_client.get(f"{NOTES}/contradiction-candidates?collection=suche", headers=headers)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["open"] == 1, body
    candidate = body["candidates"][0]
    assert {candidate["a"]["title"], candidate["b"]["title"]} == {"Preise", "Kalkulation"}
    assert 0.5 <= candidate["similarity"] <= 1.0

    res = pg_client.post(
        f"{NOTES}/contradiction-checks",
        headers=headers,
        json={
            "collection": "suche",
            "results": [
                {
                    "pair_key": candidate["pair_key"],
                    "chunk_a": candidate["a"]["chunk_id"],
                    "chunk_b": candidate["b"]["chunk_id"],
                    "verdict": "contradiction",
                    "reason": "58 € gegen 54 € für dieselbe Gesellenstunde.",
                }
            ],
        },
    )
    assert res.json() == {"stored": 1, "stale": 0}, res.text
    report = pg_client.get(f"{NOTES}/gardening?collection=suche", headers=headers).json()
    assert report["counts"]["contradiction"] == 1
    assert report["counts"]["contradiction_open"] == 0
