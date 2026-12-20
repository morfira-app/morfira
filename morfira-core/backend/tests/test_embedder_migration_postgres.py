"""The embedder migration against a real PostgreSQL (ADR-022).

**Why separate:** On SQLite the vectors live in `chunks.embedding`; the tables
`chunk_vectors_<dim>`, the migration's staging area and the switch in one transaction exist
only here. That is exactly where the defect the spike measured sat — retrieval searched in
`chunk_vectors_128` while the vectors lay in `chunk_vectors_64`.

Run like `test_note_search_postgres.py` (the same throwaway database, the same extensions);
without `TEST_POSTGRES_URL` the module skips itself — except in CI, where it is mandatory.
The given database is **migrated and emptied** — never point it at a production one.
"""

import asyncio
import os
import time

import pytest

from app.knowledge.embedder_identity import embedder_fingerprint

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

if os.environ.get("CI") and not POSTGRES_URL:
    raise RuntimeError(
        "TEST_POSTGRES_URL fehlt in der CI — der Postgres-Dienst im Workflow ist Pflicht "
        "(.github/workflows/ci.yml, Job 'core-backend')."
    )

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="TEST_POSTGRES_URL nicht gesetzt — echtes PostgreSQL nötig"
)

COLLECTIONS = "/api/v1/admin/collections"


def _sql(statement: str, params: dict | None = None) -> list[tuple]:
    """Own short-lived engine: the app's belongs to the test client's event loop."""

    async def run() -> list[tuple]:
        from sqlalchemy import text
        from sqlalchemy.ext.asyncio import create_async_engine

        engine = create_async_engine(POSTGRES_URL)
        try:
            async with engine.begin() as conn:
                await conn.execute(text("SET search_path TO core, public"))
                result = await conn.execute(text(statement), params or {})
                return [tuple(row) for row in result.all()] if result.returns_rows else []
        finally:
            await engine.dispose()

    return asyncio.run(run())


def _wipe() -> None:
    _sql("TRUNCATE collections, documents RESTART IDENTITY CASCADE")
    for (table,) in _sql(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'core' "
        "AND table_name LIKE 'chunk\\_vectors\\_mig\\_%'"
    ):
        _sql(f"DROP TABLE IF EXISTS {table}")


@pytest.fixture()
def pg_client(make_client, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", POSTGRES_URL)
    client = make_client()
    _wipe()
    yield client


def _setup(pg_client, plugins=("fake-embedder",)) -> tuple[str, dict[str, str]]:
    from tests.conftest import ADMIN_HEADERS

    for name in plugins:
        pg_client.post(
            "/api/v1/admin/plugins",
            headers=ADMIN_HEADERS,
            json={
                "name": name,
                "type": "embedder",
                "module_path": "tests.fake_embedder",
                "entrypoint": "FakeEmbedder",
            },
        )
    coll = pg_client.post(
        COLLECTIONS,
        headers=ADMIN_HEADERS,
        json={"name": "umzug", "embedder_plugin": "fake-embedder", "embedding_dim": 8},
    ).json()
    key = pg_client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "umzug-pg", "scopes": ["api", "act_as"]},
    ).json()["key"]
    return coll["id"], {"X-API-Key": key, "X-End-User": "alice"}


def _note(pg_client, headers, title: str, body: str) -> None:
    res = pg_client.post(
        "/api/v1/notes",
        headers=headers,
        json={"collection": "umzug", "title": title, "body_md": body},
    )
    assert res.status_code == 201, res.text


def _wait(pg_client, collection_id: str, timeout: float = 30.0) -> dict:
    from tests.conftest import ADMIN_HEADERS

    deadline = time.monotonic() + timeout
    rows: list[dict] = []
    while time.monotonic() < deadline:
        rows = pg_client.get(
            f"{COLLECTIONS}/{collection_id}/migrations", headers=ADMIN_HEADERS
        ).json()
        if rows and rows[0]["status"] != "running":
            return rows[0]
        time.sleep(0.05)
    raise AssertionError(f"Umzug nicht beendet: {rows}")


def _vector_rows(dim: int, collection_id: str) -> int:
    if not _sql(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'core' AND table_name = :t",
        {"t": f"chunk_vectors_{dim}"},
    ):
        return 0
    return _sql(
        f"SELECT count(*) FROM chunk_vectors_{dim} WHERE collection_id = :c", {"c": collection_id}
    )[0][0]


def _chunk_spaces(collection_id: str) -> set[str | None]:
    return {
        row[0]
        for row in _sql(
            "SELECT embedding_space FROM chunks WHERE collection_id = :c", {"c": collection_id}
        )
    }


def _chunks(collection_id: str) -> int:
    return _sql("SELECT count(*) FROM chunks WHERE collection_id = :c", {"c": collection_id})[0][0]


def _staging_tables() -> list[tuple]:
    return _sql(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'core' "
        "AND table_name LIKE 'chunk\\_vectors\\_mig\\_%'"
    )


def test_startup_migrations_leave_the_application_loggers_alive(pg_client):
    """The app runs Alembic at startup; Alembic's ``fileConfig`` used to disable every existing
    logger — after each start on PostgreSQL the application's warnings went nowhere."""
    import logging

    for name in ("app.knowledge.migration", "app.knowledge.notes", "app.db.database"):
        assert not logging.getLogger(name).disabled, f"logger {name} was disabled by the migrations"


def test_migration_to_another_dimension_moves_the_vectors_between_tables(pg_client):
    from tests.conftest import ADMIN_HEADERS

    collection_id, headers = _setup(pg_client)
    for i, text in enumerate(["aaa abba Alpha", "zzz zyzy Omega", "mmm mnmn Mittel"]):
        _note(pg_client, headers, f"Notiz {i}", text)
    total = _chunks(collection_id)
    assert _vector_rows(8, collection_id) == total

    target = {
        "embedder_plugin": "fake-embedder",
        "embedding_dim": 16,
        "embedder_options": {"dim": 16},
    }
    res = pg_client.post(
        f"{COLLECTIONS}/{collection_id}/migrations", headers=ADMIN_HEADERS, json=target
    )
    assert res.status_code == 202, res.text
    finished = _wait(pg_client, collection_id)
    assert finished["status"] == "done"
    # Reported progress: the counter the Console shows while a migration runs.
    assert (finished["done"], finished["total"]) == (total, total)

    assert _vector_rows(8, collection_id) == 0  # the old space is gone entirely
    assert _vector_rows(16, collection_id) == total
    assert _chunk_spaces(collection_id) == {embedder_fingerprint("fake-embedder", {"dim": 16}, 16)}
    assert _staging_tables() == []

    hits = pg_client.get("/api/v1/notes/search?collection=umzug&q=Alpha", headers=headers).json()
    assert hits and hits[0]["title"] == "Notiz 0"
    assert hits[0]["signals"].get("vector", 0) > 0, "the vector signal must survive the switch"


def test_migration_in_the_same_dimension_replaces_the_space(pg_client):
    """Same dimension means the same table — the case where two spaces could have mixed."""
    from tests.conftest import ADMIN_HEADERS

    collection_id, headers = _setup(pg_client, plugins=("fake-embedder", "fake-embedder-b"))
    for i in range(3):
        _note(pg_client, headers, f"Notiz {i}", f"Text Nummer {i} mit etwas Inhalt")
    total = _chunks(collection_id)

    target = {"embedder_plugin": "fake-embedder-b", "embedding_dim": 8, "embedder_options": {}}
    pg_client.post(f"{COLLECTIONS}/{collection_id}/migrations", headers=ADMIN_HEADERS, json=target)
    assert _wait(pg_client, collection_id)["status"] == "done"

    assert _vector_rows(8, collection_id) == total  # replaced, not doubled
    assert _chunk_spaces(collection_id) == {embedder_fingerprint("fake-embedder-b", {}, 8)}
    assert _staging_tables() == []


def test_notes_written_during_the_migration_end_up_in_the_new_space(pg_client, monkeypatch):
    from app.knowledge import embeddings, migration
    from tests.conftest import ADMIN_HEADERS

    collection_id, headers = _setup(pg_client)
    for i in range(4):
        _note(pg_client, headers, f"Notiz {i}", f"Bestand {i} mit Inhalt")

    monkeypatch.setattr(migration, "BATCH_SIZE", 1)
    service = embeddings.get_embedding_service()
    original = service.embed_texts

    async def slow(collection, texts):
        await asyncio.sleep(0.2)
        return await original(collection, texts)

    monkeypatch.setattr(service, "embed_texts", slow)

    target = {
        "embedder_plugin": "fake-embedder",
        "embedding_dim": 16,
        "embedder_options": {"dim": 16},
    }
    pg_client.post(f"{COLLECTIONS}/{collection_id}/migrations", headers=ADMIN_HEADERS, json=target)
    _note(pg_client, headers, "Mittendrin", "Entstanden während des Umzugs")  # old embedder still

    assert _wait(pg_client, collection_id)["status"] == "done"
    total = _chunks(collection_id)
    assert _vector_rows(16, collection_id) == total
    assert _vector_rows(8, collection_id) == 0
    assert _chunk_spaces(collection_id) == {embedder_fingerprint("fake-embedder", {"dim": 16}, 16)}
