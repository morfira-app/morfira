"""The migration check against a real PostgreSQL (K1).

**Why separate:** The rest of the suite runs on in-memory SQLite, and there the check is
explicitly `skipped` — the schema is created via `create_all`, Alembic does not run at all
(`db/database.py`). So SQLite can **in principle say nothing** about this code.

The first attempt proved that: the check built itself a second, synchronous engine from the
`database_url` and left out the driver name. Right on paper, green in every test — and
live it reported `No module named 'psycopg2'`. The driver is not in the image and has no
business there; the application runs `asyncpg`. Found only by a call against the
running installation.

**How to run:**

    createdb morfira_ops_test
    psql -d morfira_ops_test -c "CREATE SCHEMA IF NOT EXISTS core;"

    TEST_POSTGRES_URL=postgresql+asyncpg://user:pass@host:5435/morfira_ops_test \\
        uv run python -m pytest tests/test_betrieb_status_postgres.py

Without the variable the module skips itself — **except in CI**, where the Postgres service
is set up. A silent skip would be worse there than no test.
"""

import os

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


async def test_der_migrationsstand_wird_ohne_zweiten_treiber_gelesen(monkeypatch):
    """The check borrows the existing connection instead of opening an engine.

    This is exactly where the live error lay: `create_engine("postgresql://…")` looks for
    `psycopg2`. The test
    takes the same route as operations — via the application's async engine.
    """
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    import app.db.database as db
    from app.core.config import get_config
    from app.maintenance.ops import pruefe_migrationen

    engine = create_async_engine(POSTGRES_URL)
    monkeypatch.setattr(db, "_engine", engine)
    monkeypatch.setattr(db, "_session_factory", async_sessionmaker(engine, expire_on_commit=False))
    monkeypatch.setattr(get_config(), "database_url", POSTGRES_URL)

    try:
        check = await pruefe_migrationen()
    finally:
        await engine.dispose()

    # No `skipped` (that would be SQLite) and no module error — the check really read.
    assert check.status in {"ok", "fail"}, check.detail
    assert "psycopg2" not in check.detail, check.detail
    assert "nicht ermittelbar" not in check.detail, check.detail
    assert check.data is not None
    # `head` comes from the file system and is always there; `current` is the database's state.
    assert check.data["head"], "die erwartete Revision muss ermittelbar sein"
