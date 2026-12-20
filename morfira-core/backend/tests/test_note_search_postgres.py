"""The two SQL signals of note search against a real PostgreSQL (K4).

**Why separate:** the rest of the test suite runs on in-memory SQLite — which has neither
`tsvector` nor `pg_trgm`. The search service has an explicitly named fallback path for that, but
it proves nothing about what actually runs in production: the German language configuration,
the title-before-text weighting, the generated column from migration 0028 and the
trigram similarity that catches German compounds.

**Running it** — the throwaway database needs both extensions beforehand, because the application
does not create them itself and `search_path` is pinned to the table schema:

    createdb morfira_search_test
    psql -d morfira_search_test -c "CREATE SCHEMA IF NOT EXISTS core;
        CREATE EXTENSION IF NOT EXISTS vector SCHEMA core;
        CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public;"

    TEST_POSTGRES_URL=postgresql+asyncpg://user:pass@host:5435/morfira_search_test \\
        uv run python -m pytest tests/test_note_search_postgres.py

The split deliberately mirrors the grown installation (`vector` in `core`, `pg_trgm` in
`public`) — while this test was being built, it brought a real bug to light: unqualified,
`gin_trgm_ops` was invisible to the application.

Without the variable the module skips itself — **except in CI**: a Postgres service is set up
there, and a silent skip would be worse than no test. Anyone who removes the service or forgets
the variable gets a red run instead of a green one without a check.

The given database is **migrated and emptied** — never point it at a production one.
"""

import asyncio
import os

import pytest

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

# Guard against silent fallback: in CI the service **must** be present. A skipped
# test is not neutral there — it looks like a passed one, and this very code
# (full text, trigram, pgvector, migration 0028) is what SQLite fundamentally cannot check.
if os.environ.get("CI") and not POSTGRES_URL:
    raise RuntimeError(
        "TEST_POSTGRES_URL fehlt in der CI — der Postgres-Dienst im Workflow ist Pflicht "
        "(.github/workflows/ci.yml, Job 'core-backend'). Ein stilles Überspringen wäre ein "
        "grüner Lauf ohne Prüfung."
    )

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="TEST_POSTGRES_URL nicht gesetzt — echtes PostgreSQL nötig"
)

NOTES = "/api/v1/notes"
SEARCH = f"{NOTES}/search"


def _wipe_notes() -> None:
    """Empties collections and documents before every test.

    On SQLite every test gets a fresh in-memory database; here it is real and
    persists. Without this cleanup the tests see the notes of their predecessors and the
    hit lists are only right on the first run — the most unpleasant kind of bug, because it is
    green on its own. A separate, short-lived engine: the app's belongs to the event-loop context
    of the test client."""

    async def run() -> None:
        from sqlalchemy import text as sql
        from sqlalchemy.ext.asyncio import create_async_engine

        engine = create_async_engine(POSTGRES_URL)
        try:
            async with engine.begin() as conn:
                await conn.execute(sql("SET search_path TO core"))
                await conn.execute(sql("TRUNCATE collections, documents RESTART IDENTITY CASCADE"))
        finally:
            await engine.dispose()

    asyncio.run(run())


@pytest.fixture()
def pg_client(make_client, monkeypatch):
    """A client whose app runs against PostgreSQL instead of SQLite.

    On PostgreSQL the app's lifespan brings up the Alembic migrations — so this
    test checks migration 0028 as well, not just the queries against it."""
    monkeypatch.setenv("DATABASE_URL", POSTGRES_URL)
    client = make_client()
    _wipe_notes()
    yield client


def _setup(pg_client) -> dict[str, str]:
    from tests.conftest import ADMIN_HEADERS

    pg_client.post(
        "/api/v1/admin/plugins",
        headers=ADMIN_HEADERS,
        json={
            "name": "fake-embedder",
            "type": "embedder",
            "module_path": "tests.fake_embedder",
            "entrypoint": "FakeEmbedder",
        },
    )
    pg_client.post(
        "/api/v1/admin/collections",
        headers=ADMIN_HEADERS,
        json={"name": "suche", "embedder_plugin": "fake-embedder", "embedding_dim": 8},
    )
    key = pg_client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "suche-pg", "scopes": ["api", "act_as"]},
    ).json()["key"]
    return {"X-API-Key": key, "X-End-User": "alice"}


def _note(pg_client, headers, title: str, body: str) -> None:
    res = pg_client.post(
        NOTES, headers=headers, json={"collection": "suche", "title": title, "body_md": body}
    )
    assert res.status_code == 201, res.text


def _titles(pg_client, headers, query: str) -> list[str]:
    res = pg_client.get(f"{SEARCH}?collection=suche&q={query}", headers=headers)
    assert res.status_code == 200, res.text
    return [r["title"] for r in res.json()]


def test_german_stemming_finds_the_inflected_form(pg_client):
    """The language configuration `german` stems — that is the basis of the first signal."""
    headers = _setup(pg_client)
    _note(pg_client, headers, "Buchhaltung", "Die Rechnungen wurden gebucht.")
    assert "Buchhaltung" in _titles(pg_client, headers, "Rechnung")


def test_compound_word_is_found_via_trigram(pg_client):
    """**The reason for the third signal.** `german` does not split compounds: a search for
    "Rechnung" does not find "Rechnungsnummer" via the full text (V6). The trigram catches it —
    if this test fails, K4 is blind in the practically most common German search case."""
    headers = _setup(pg_client)
    _note(pg_client, headers, "Buchung", "Die Rechnungsnummer steht oben rechts.")

    found = pg_client.get(f"{SEARCH}?collection=suche&q=Rechnung", headers=headers).json()
    assert [r["title"] for r in found] == ["Buchung"]
    assert "trigram" in found[0]["signals"], "gefunden werden musste es über das Trigramm"


def test_exact_identifier_survives(pg_client):
    """File numbers and error codes have no semantic features — exactly what pure
    vector search loses."""
    headers = _setup(pg_client)
    _note(pg_client, headers, "Vorgang", "Das Aktenzeichen AZ-2026-4711 ist vergeben.")
    _note(pg_client, headers, "Anderes", "Hier steht etwas völlig anderes über Kantinenessen.")
    assert _titles(pg_client, headers, "AZ-2026-4711")[0] == "Vorgang"


def test_title_outweighs_body(pg_client):
    """`setweight` A before B: whoever carries the term in the title is the note being looked
    for."""
    headers = _setup(pg_client)
    _note(pg_client, headers, "Datenschutz", "Kurzer Text.")
    _note(pg_client, headers, "Sonstiges", "Ein langer Text, in dem Datenschutz nur erwähnt wird.")
    assert _titles(pg_client, headers, "Datenschutz")[0] == "Datenschutz"


def test_gardener_finds_the_german_duplicate_case(pg_client):
    """The duplicate case that is fundamentally undiscoverable on SQLite.

    No full-text stemming separates "Rechnungsprüfung" and "Rechnungspruefung" — only the
    umlaut normalization in the title comparison brings them together (ADR-042). Exactly this pair
    was in this project's own existing data; the gardener must report it as **one** pair."""
    headers = _setup(pg_client)
    _note(pg_client, headers, "Rechnungsprüfung", "Ablauf der Prüfung von Rechnungen.")
    _note(pg_client, headers, "Rechnungspruefung", "Ablauf der Prüfung von Rechnungen.")

    report = pg_client.get(f"{NOTES}/gardening?collection=suche", headers=headers).json()
    duplicates = [f for f in report["findings"] if f["kind"] == "duplicate"]
    assert len(duplicates) == 1, duplicates
    assert duplicates[0]["detail"]["reason"] == "title"


def test_a_question_finds_its_note_through_the_words_on_postgres(pg_client):
    """The word channel of retrieval on PostgreSQL (ADR-043, spike V2): even if vector search lets
    nothing through, `websearch_to_tsquery` (OR, title weighted) brings the note into the
    findings — and without the channel it is missing, as on the instance on 2026-10-02."""
    from tests.conftest import ADMIN_HEADERS

    headers = _setup(pg_client)
    _note(
        pg_client, headers, "Geschaeftsidee", "Die Zielgruppen: Segment 0 sind Handwerksbetriebe."
    )
    _note(pg_client, headers, "Kantine", "Mittags gibt es warmes Essen.")

    def setze(key: str, value: str) -> None:
        res = pg_client.put(
            f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value}
        )
        assert res.status_code == 200, res.text

    def fundstellen() -> list[str]:
        res = pg_client.post(
            "/api/v1/admin/retrieval-test",
            headers=ADMIN_HEADERS,
            json={"collection": "suche", "query": "Welche Zielgruppe nennt die Geschäftsidee?"},
        )
        assert res.status_code == 200, res.text
        return [s["title"] for s in res.json()["sources"]]

    # The settings live in the real database and survive the test — hence reset them.
    try:
        setze("retriever_max_distance", "0.0001")
        assert "Geschaeftsidee" in fundstellen()
        assert "Kantine" not in fundstellen()
        setze("retriever_hybrid", "false")
        assert "Geschaeftsidee" not in fundstellen()
    finally:
        setze("retriever_max_distance", "0.8")
        setze("retriever_hybrid", "true")
