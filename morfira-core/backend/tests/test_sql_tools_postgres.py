"""`sql_query` against a real PostgreSQL: read-only transaction and runtime limit (ADR-037).

**Why separate:** `SET TRANSACTION READ ONLY` and `SET LOCAL statement_timeout` are
PostgreSQL SQL; on SQLite a different switch applies (`PRAGMA query_only`), and a
runtime limit does not exist there at all. Whether the safeguard sits **inside the transaction** in
which the
query runs — and not in an earlier one that SQLAlchemy has already ended — is shown only by the
real database.

**Running it:** like `test_note_search_postgres.py` (the instructions are there); this module needs
no
extension and no migration, it creates its own schema `sql_tools_probe` and cleans it up:

    TEST_POSTGRES_URL=postgresql+asyncpg://user:pass@host:5435/morfira_search_test \\
        uv run python -m pytest tests/test_sql_tools_postgres.py

Without the variable the module skips itself — **except in CI** (the service is mandatory there).
Never point it at a production database.
"""

import os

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

SCHEMA = "sql_tools_probe"


class _Settings:
    def get_int(self, key, default=0):
        return default


def _ctx(**config):
    from app.pluginkernel.contracts import ToolContext

    base = {"database_url": POSTGRES_URL, "allowed_tables": [f"{SCHEMA}.items"]}
    return ToolContext(settings=_Settings(), session_factory=None, tool_config=base | config)  # type: ignore[arg-type]


@pytest.fixture()
async def probe_schema():
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import create_async_engine

    engine = create_async_engine(POSTGRES_URL)
    try:
        async with engine.begin() as conn:
            await conn.execute(text(f"DROP SCHEMA IF EXISTS {SCHEMA} CASCADE"))
            await conn.execute(text(f"CREATE SCHEMA {SCHEMA}"))
            await conn.execute(text(f"CREATE TABLE {SCHEMA}.items (id int, name text)"))
            await conn.execute(text(f"INSERT INTO {SCHEMA}.items VALUES (1, 'a'), (2, 'b')"))
            await conn.execute(text(f"CREATE SEQUENCE {SCHEMA}.counter"))
        yield
    finally:
        async with engine.begin() as conn:
            await conn.execute(text(f"DROP SCHEMA IF EXISTS {SCHEMA} CASCADE"))
        await engine.dispose()


@pytest.fixture()
def without_text_guard(monkeypatch):
    """The text check off — what is tested is what the **database** allows."""
    import sql_tools

    monkeypatch.setattr(sql_tools, "validate_query", lambda sql, *args, **kwargs: sql)


async def test_an_allowed_query_runs(probe_schema):
    from sql_tools import SqlQueryTool

    result = await SqlQueryTool().run(
        {"sql": f"SELECT name FROM {SCHEMA}.items ORDER BY id"}, _ctx()
    )
    assert result.error is False, result.content
    assert result.data["row_count"] == 2


async def test_the_query_runs_inside_a_read_only_transaction(probe_schema, without_text_guard):
    from sql_tools import SqlQueryTool

    result = await SqlQueryTool().run({"sql": "SHOW transaction_read_only"}, _ctx())
    assert result.error is False, result.content
    assert result.content.splitlines()[-1] == "on"


async def test_a_writing_function_fails_at_the_database(probe_schema, without_text_guard):
    """`nextval()` sits in a SELECT list and writes anyway — exactly the class that no
    text rule reliably detects."""
    from sql_tools import SqlQueryTool

    result = await SqlQueryTool().run({"sql": f"SELECT nextval('{SCHEMA}.counter')"}, _ctx())
    assert result.error is True
    assert "read-only transaction" in result.content


async def test_a_long_statement_is_cut_off(probe_schema, without_text_guard):
    from sql_tools import SqlQueryTool

    result = await SqlQueryTool().run({"sql": "SELECT pg_sleep(5)"}, _ctx(statement_timeout_s=1))
    assert result.error is True
    assert "statement timeout" in result.content
