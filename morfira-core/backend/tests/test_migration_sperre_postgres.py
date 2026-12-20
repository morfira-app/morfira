"""Two Alembic runs at the same time do not apply the same migrations twice.

Bundle limitation “database updates run without a lock” (fixed 2026-12): Alembic ran all pending
revisions in one transaction, but without a lock. Two runs at once — two upgrades, `core-migrate`
started again by hand — read the same revision and applied the same migrations in parallel. Now
`alembic/env.py` takes a transaction advisory lock first; the second run waits and finds nothing
left to do.

**Run** against a throwaway server (the test creates and drops a database of its own):

    TEST_POSTGRES_URL=postgresql+asyncpg://user:pass@host:5499/irgendeine_db \\
        uv run python -m pytest tests/test_migration_sperre_postgres.py
"""

import asyncio
import os
import subprocess
import sys
import uuid
from pathlib import Path

import pytest

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

if os.environ.get("CI") and not POSTGRES_URL:
    raise RuntimeError(
        "TEST_POSTGRES_URL fehlt in der CI — der Postgres-Dienst im Workflow ist Pflicht "
        "(.github/workflows/ci.yml, Job 'core-backend')."
    )

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="TEST_POSTGRES_URL nicht gesetzt — echtes PostgreSQL nötig"
)

BACKEND = Path(__file__).resolve().parents[1]


def _url(database: str, driver: str = "postgresql+asyncpg") -> str:
    from urllib.parse import urlsplit, urlunsplit

    parts = urlsplit(POSTGRES_URL.replace("postgresql+asyncpg://", "postgresql://"))
    return urlunsplit((driver, parts.netloc, f"/{database}", "", ""))


def _basis_db() -> str:
    return POSTGRES_URL.rsplit("/", 1)[1].split("?", 1)[0]


@pytest.fixture()
def frische_db():
    import asyncpg

    name = "migration_sperre_" + uuid.uuid4().hex[:8]

    async def admin(sql: str) -> None:
        conn = await asyncpg.connect(_url(_basis_db(), driver="postgresql"))
        try:
            await conn.execute(sql)
        finally:
            await conn.close()

    asyncio.run(admin(f'CREATE DATABASE "{name}"'))
    try:
        yield name
    finally:
        asyncio.run(admin(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))


def test_zwei_gleichzeitige_laeufe_wenden_jede_migration_einmal_an(frische_db):
    import asyncpg

    env = {**os.environ, "DATABASE_URL": _url(frische_db)}
    laeufe = [
        subprocess.Popen(
            [sys.executable, "-m", "alembic", "upgrade", "head"],
            cwd=BACKEND,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        for _ in range(2)
    ]
    ergebnisse = [(lauf.wait(timeout=600), lauf.communicate()[1]) for lauf in laeufe]
    for code, fehler in ergebnisse:
        assert code == 0, fehler[-3000:]

    async def version() -> list[str]:
        conn = await asyncpg.connect(_url(frische_db, driver="postgresql"))
        try:
            rows = await conn.fetch("SELECT version_num FROM core.alembic_version")
            return [r["version_num"] for r in rows]
        finally:
            await conn.close()

    kopf = subprocess.run(
        [sys.executable, "-m", "alembic", "heads"],
        cwd=BACKEND,
        env=env,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split()[0]
    assert asyncio.run(version()) == [kopf]
