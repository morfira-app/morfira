"""The Core **as the runtime role** against a real PostgreSQL (ADR-045, ADR-046).

**Why this test exists:** `test_db_rollen_postgres.py` checks the roles on a reconstructed
stock — what each role may and may not do. Whether the *application* runs with these rights was
checked by
nobody. On 2026-10-03 the role separation went live, and from the first restart on every
note save, every knowledge question and every import failed: the vector store created its tables
at runtime with `CREATE TABLE IF NOT EXISTS`, and PostgreSQL demands the structure privilege for
that
even if the table already exists. All other Postgres tests run as superuser and
could not see that.

Here the bundle's procedure is replayed: `scripts/db/rollen.sql` as superuser, Alembic as
`core_owner` (the one-off service `core-migrate`), the application as `core_rt` with
`AUTO_MIGRATE=false`. Then it does what failed in operation.

**Run** like `test_db_rollen_postgres.py` — the test creates a database of its own and removes
it along with the roles; it aborts if the roles already exist on the server:

    TEST_POSTGRES_URL=postgresql+asyncpg://user:pass@host:5499/irgendeine_db \\
        uv run python -m pytest tests/test_laufzeitrolle_postgres.py

Never point it at a production database.
"""

import asyncio
import os
import subprocess
import sys
import time
import uuid
from pathlib import Path

import pytest

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

if os.environ.get("CI") and not POSTGRES_URL:
    raise RuntimeError(
        "TEST_POSTGRES_URL fehlt in der CI — der Postgres-Dienst im Workflow ist Pflicht "
        "(.github/workflows/ci.yml, Job 'core-backend'). Ein stilles Überspringen wäre ein "
        "grüner Lauf ohne Prüfung."
    )

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="TEST_POSTGRES_URL nicht gesetzt — echtes PostgreSQL nötig"
)

BACKEND = Path(__file__).resolve().parents[1]
ROLLEN_SQL = BACKEND.parents[1] / "scripts" / "db" / "rollen.sql"
ROLLEN = ["app_owner", "core_owner", "app_rt", "core_rt", "app_reader", "morfira_backup"]
PASSWORT = "laufzeit-probe-" + uuid.uuid4().hex[:12]
COLLECTIONS = "/api/v1/admin/collections"


def _url(database: str, user: str | None = None, driver: str = "postgresql+asyncpg") -> str:
    from urllib.parse import urlsplit, urlunsplit

    parts = urlsplit(POSTGRES_URL.replace("postgresql+asyncpg://", "postgresql://"))
    netloc = parts.netloc
    if user is not None:
        netloc = f"{user}:{PASSWORT}@{netloc.rsplit('@', 1)[1]}"
    return urlunsplit((driver, netloc, f"/{database}", "", ""))


def _basis_db() -> str:
    """The database from `TEST_POSTGRES_URL` — only the entry point, the new one is created next to
    it."""
    return POSTGRES_URL.rsplit("/", 1)[1].split("?", 1)[0]


@pytest.fixture()
def rollen_db():
    """A fresh database with the bundle's roles, migrated as the owner role."""
    import asyncpg

    name = "laufzeit_probe_" + uuid.uuid4().hex[:8]

    async def anlegen() -> None:
        admin = await asyncpg.connect(_url(_basis_db(), driver="postgresql"))
        try:
            vorhanden = await admin.fetch(
                "SELECT rolname FROM pg_roles WHERE rolname = ANY($1)", ROLLEN
            )
            if vorhanden:
                pytest.fail(
                    "Rollen existieren schon auf diesem Server: "
                    + ", ".join(r["rolname"] for r in vorhanden)
                    + " — dieser Test gehört an einen Wegwerf-Server."
                )
            await admin.execute(f'CREATE DATABASE "{name}"')
        finally:
            await admin.close()
        db = await asyncpg.connect(_url(name, driver="postgresql"))
        try:
            await db.execute("BEGIN;\n" + ROLLEN_SQL.read_text(encoding="utf-8") + "\nCOMMIT;")
            for rolle in ROLLEN:
                await db.execute(f"ALTER ROLE {rolle} PASSWORD '{PASSWORT}'")
        finally:
            await db.close()

    async def wegraeumen() -> None:
        admin = await asyncpg.connect(_url(_basis_db(), driver="postgresql"))
        try:
            await admin.execute(
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1", name
            )
            await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
            for rolle in ROLLEN:
                await admin.execute(f"DROP ROLE IF EXISTS {rolle}")
        finally:
            await admin.close()

    asyncio.run(anlegen())
    try:
        # Like `core-migrate` in the bundle: Alembic as owner, in a process of its own.
        env = {**os.environ, "DATABASE_URL": _url(name, "core_owner")}
        lauf = subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", "head"],
            cwd=BACKEND,
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        assert lauf.returncode == 0, lauf.stderr[-3000:]
        yield name
    finally:
        asyncio.run(wegraeumen())


@pytest.fixture()
def als_laufzeit(rollen_db, make_client, monkeypatch):
    """A client whose app runs as `core_rt` and migrates nothing — like `core-backend`."""
    monkeypatch.setenv("DATABASE_URL", _url(rollen_db, "core_rt"))
    monkeypatch.setenv("AUTO_MIGRATE", "false")
    return make_client


def _einrichten(client) -> tuple[str, dict[str, str]]:
    from tests.conftest import ADMIN_HEADERS

    res = client.post(
        "/api/v1/admin/plugins",
        headers=ADMIN_HEADERS,
        json={
            "name": "fake-embedder",
            "type": "embedder",
            "module_path": "tests.fake_embedder",
            "entrypoint": "FakeEmbedder",
        },
    )
    assert res.status_code in (200, 201), res.text
    coll = client.post(
        COLLECTIONS,
        headers=ADMIN_HEADERS,
        json={"name": "rolle", "embedder_plugin": "fake-embedder", "embedding_dim": 8},
    )
    assert coll.status_code in (200, 201), coll.text
    key = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "rolle-pg", "scopes": ["api", "act_as"]},
    ).json()["key"]
    return coll.json()["id"], {"X-API-Key": key, "X-End-User": "alice"}


def test_laufzeitrolle_speichert_sucht_und_zieht_um(als_laufzeit):
    from tests.conftest import ADMIN_HEADERS

    client = als_laufzeit()
    collection_id, headers = _einrichten(client)

    # Create: the first note needs the table chunk_vectors_8 — created via the owner role's
    # function, not by the runtime itself.
    res = client.post(
        "/api/v1/notes",
        headers=headers,
        json={"collection": "rolle", "title": "Alpha", "body_md": "aaa abba Alpha"},
    )
    assert res.status_code == 201, res.text
    note_id = res.json()["id"]

    # Change after a **restart** — exactly the case that failed live: the table exists,
    # the process just does not know it yet.
    client = als_laufzeit()
    res = client.put(
        f"/api/v1/notes/{note_id}",
        headers=headers,
        json={"body_md": "aaa abba Alpha\n\nZweiter Absatz über Omega."},
    )
    assert res.status_code == 200, res.text
    assert res.json()["status"] == "processed"
    assert res.json()["index_error"] is None

    hits = client.get("/api/v1/notes/search?collection=rolle&q=Alpha", headers=headers).json()
    assert hits and hits[0]["title"] == "Alpha"
    assert hits[0]["signals"].get("vector", 0) > 0, "der Vektor-Kanal muss als core_rt laufen"

    # Embedder migration: create and remove the staging area, create the new dimension.
    res = client.post(
        f"{COLLECTIONS}/{collection_id}/migrations",
        headers=ADMIN_HEADERS,
        json={
            "embedder_plugin": "fake-embedder",
            "embedding_dim": 16,
            "embedder_options": {"dim": 16},
        },
    )
    assert res.status_code == 202, res.text
    deadline = time.monotonic() + 30
    rows: list[dict] = []
    while time.monotonic() < deadline:
        rows = client.get(f"{COLLECTIONS}/{collection_id}/migrations", headers=ADMIN_HEADERS).json()
        if rows and rows[0]["status"] != "running":
            break
        time.sleep(0.05)
    assert rows and rows[0]["status"] == "done", rows


def test_laufzeitrolle_kann_die_funktionen_nicht_missbrauchen(rollen_db):
    """The functions run as owner — they may only touch their one kind of table."""
    import asyncpg

    async def pruefen() -> None:
        conn = await asyncpg.connect(_url(rollen_db, "core_rt", driver="postgresql"))
        try:
            await conn.execute("SET search_path TO core")
            for sql in (
                "CREATE TABLE core.chunk_vectors_9 (a int)",  # creating it yourself stays forbidden
                "DROP TABLE core.chunks",
            ):
                with pytest.raises(asyncpg.exceptions.InsufficientPrivilegeError):
                    await conn.execute(sql)
            for sql in (
                "SELECT vektor_ablage_entfernen('chunks')",
                "SELECT vektor_ablage_entfernen('chunk_vectors_8')",
                "SELECT vektor_ablage_anlegen('x; DROP TABLE chunks', 8)",
                "SELECT vektor_partition_sichern(0, 16, 64)",
                "SELECT vektor_partition_sichern(8, 16, 100000)",
            ):
                with pytest.raises(asyncpg.exceptions.RaiseError):
                    await conn.execute(sql)
            assert await conn.fetchval("SELECT to_regclass('core.chunks') IS NOT NULL")
        finally:
            await conn.close()
        # What the function creates belongs to the owner role — not to the runtime.
        conn = await asyncpg.connect(_url(rollen_db, "core_rt", driver="postgresql"))
        try:
            await conn.execute("SET search_path TO core")
            await conn.execute("SELECT vektor_partition_sichern(12, 16, 64)")
            owner = await conn.fetchval(
                "SELECT pg_get_userbyid(relowner) FROM pg_class "
                "WHERE oid = 'core.chunk_vectors_12'::regclass"
            )
            assert owner == "core_owner"
        finally:
            await conn.close()

    asyncio.run(pruefen())
