"""SQL guard (pure) + sql_query/table_schema tool integration."""

import pytest
from sql_tools import SqlQueryTool, TableSchemaTool, validate_query

from app.pluginkernel.contracts import ToolContext


class StubSettings:
    def get_json(self, key, default=None):
        return default

    def get_int(self, key, default=0):
        return default


def make_ctx(tool_config: dict) -> ToolContext:
    return ToolContext(settings=StubSettings(), session_factory=None, tool_config=tool_config)  # type: ignore[arg-type]


# --- pure guard ---


def test_select_passes_and_limit_appended():
    sql = validate_query("SELECT * FROM items", ["items"], 50)
    assert sql.endswith("LIMIT 50")


def test_existing_limit_is_capped():
    sql = validate_query("SELECT * FROM items LIMIT 9999", ["items"], 50)
    assert "LIMIT 50" in sql and "9999" not in sql


@pytest.mark.parametrize(
    "bad",
    [
        "INSERT INTO items VALUES (1)",
        "DELETE FROM items",
        "DROP TABLE items",
        "UPDATE items SET a=1",
        "SELECT * FROM items; DROP TABLE items",
        "CREATE TABLE x (a int)",
        "WITH x AS (SELECT 1) SELECT * FROM x",
        "PRAGMA table_info(items)",
        "",
    ],
)
def test_dangerous_queries_blocked(bad):
    with pytest.raises(ValueError):
        validate_query(bad, ["items"], 50)


def test_table_allowlist_enforced():
    with pytest.raises(ValueError, match="allowlist"):
        validate_query("SELECT * FROM secrets", ["items"], 50)
    with pytest.raises(ValueError, match="allowlist"):
        validate_query("SELECT * FROM items JOIN secrets ON 1=1", ["items"], 50)


def test_empty_allowlist_rejects_everything():
    with pytest.raises(ValueError):
        validate_query("SELECT * FROM items", [], 50)


def test_comments_are_stripped():
    sql = validate_query("SELECT * FROM items -- DROP TABLE items", ["items"], 10)
    assert "DROP" not in sql.upper()


# --- tool integration against a real SQLite file ---


@pytest.fixture()
async def sqlite_db(tmp_path):
    import aiosqlite

    path = tmp_path / "data.sqlite"
    async with aiosqlite.connect(path) as db:
        await db.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)")
        await db.execute("INSERT INTO items (name) VALUES ('Apfel'), ('Birne')")
        await db.commit()
    return f"sqlite+aiosqlite:///{path}"


async def test_sql_query_tool_returns_rows(sqlite_db):
    tool = SqlQueryTool()
    ctx = make_ctx({"database_url": sqlite_db, "allowed_tables": ["items"]})
    result = await tool.run({"sql": "SELECT name FROM items ORDER BY id"}, ctx)
    assert result.error is False
    assert "Apfel" in result.content and "Birne" in result.content
    assert result.data["row_count"] == 2


async def test_sql_query_tool_rejects_write(sqlite_db):
    tool = SqlQueryTool()
    ctx = make_ctx({"database_url": sqlite_db, "allowed_tables": ["items"]})
    result = await tool.run({"sql": "DELETE FROM items"}, ctx)
    assert result.error is True
    assert "rejected" in result.content.lower()


async def test_table_schema_tool(sqlite_db):
    tool = TableSchemaTool()
    ctx = make_ctx({"database_url": sqlite_db, "allowed_tables": ["items"]})
    result = await tool.run({"table": "items"}, ctx)
    assert result.error is False
    assert "name" in result.content
    blocked = await tool.run({"table": "sqlite_master"}, ctx)
    assert blocked.error is True


# --- ADR-037: every table reference, every function, the database as a second safeguard ---
#
# Every bypass below **also** names an allowed table: the old check only took the first
# name after FROM/JOIN — without an allowed table it would already have failed on "no table
# recognized",
# and the test would prove nothing about the allowlist.

ALLOWED = ["items", "orders", "reporting.totals"]


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT * FROM items, secrets",
        "SELECT * FROM items i, secrets s WHERE i.id = s.id",
        'SELECT * FROM items JOIN "secrets" ON true',
        "SELECT * FROM items JOIN other_schema.items ON true",
        "SELECT * FROM other_schema.items",
        "SELECT * FROM items WHERE id IN (SELECT id FROM secrets)",
        "SELECT (SELECT name FROM secrets) FROM items",
        "SELECT * FROM items UNION SELECT * FROM secrets",
        "SELECT * FROM (items JOIN secrets ON true)",
        "SELECT * FROM items WHERE id IN (TABLE secrets)",
        "SELECT * FROM items CROSS JOIN LATERAL (SELECT * FROM secrets) s",
        "SELECT extract(year FROM (SELECT ts FROM secrets)) FROM items",
        'SELECT * FROM "Items"',  # quoted = as written: a different table than items
    ],
)
def test_every_table_reference_is_checked(sql):
    with pytest.raises(ValueError, match="allowlist"):
        validate_query(sql, ALLOWED, 50)


@pytest.mark.parametrize(
    "sql",
    [
        # A function is a table reference in disguise: it reads whatever its argument names.
        "SELECT query_to_xml('neutral', true, true, '') FROM items",
        "SELECT table_to_xml('neutral', true, true, '') FROM items",
        "SELECT pg_read_file('neutral') FROM items",
        "SELECT nextval('neutral') FROM items",
        "SELECT pg_catalog.lower(name) FROM items",
        "SELECT * FROM items, generate_series(1, 3)",
    ],
)
def test_functions_are_allow_listed_not_block_listed(sql):
    with pytest.raises(ValueError, match="function"):
        validate_query(sql, ALLOWED, 50)


def test_an_operator_can_extend_the_function_list():
    sql = "SELECT my_fn(name) FROM items"
    with pytest.raises(ValueError, match="function"):
        validate_query(sql, ALLOWED, 50)
    assert validate_query(sql, ALLOWED, 50, allowed_functions=["MY_FN"]).endswith("LIMIT 50")


@pytest.mark.parametrize(
    "sql",
    [
        # Where dialects disagree, where a text ends, the guard rejects instead of guessing.
        "SELECT * FROM items /* neutral */",
        "SELECT $$neutral$$ FROM items",
        "SELECT 'a\\'' FROM items",
        "SELECT 1 --1\nFROM items",
        "SELECT * FROM items # neutral",
        "SELECT a[(1)] FROM items",
    ],
)
def test_ambiguous_lexing_is_refused(sql):
    with pytest.raises(ValueError):
        validate_query(sql, ALLOWED, 50)


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT count(*), max(price) FROM items GROUP BY kind HAVING count(*) > 1",
        "SELECT i.name, o.total FROM items i JOIN orders o ON o.item_id = i.id",
        "SELECT * FROM items i LEFT JOIN orders AS o USING (id)",
        "SELECT * FROM items, orders WHERE items.id = orders.item_id",
        "SELECT * FROM items WHERE id IN (SELECT item_id FROM orders)",
        "SELECT * FROM (SELECT id FROM items) AS sub",
        "SELECT * FROM reporting.totals",
        'SELECT * FROM "items"',
        "SELECT EXTRACT(YEAR FROM created_at), date_trunc('month', created_at) FROM orders",
        "SELECT CAST(total AS numeric(10, 2)) FROM orders",
        "SELECT a FROM items WHERE a IS DISTINCT FROM b",
        "SELECT count(*) FILTER (WHERE x > 1) OVER (PARTITION BY k) FROM items",
        "SELECT * FROM items WHERE note = 'drop; delete -- x'",
    ],
)
def test_ordinary_reporting_queries_still_pass(sql):
    """A guard that prevents the usual gets switched off instead of used."""
    assert "LIMIT 50" in validate_query(sql, ALLOWED, 50)


async def test_the_row_cap_holds_when_only_a_subquery_has_a_limit(sqlite_db):
    """The old check found the LIMIT of the subquery and therefore appended none — the query ran
    without an upper bound. Now only the outer LIMIT counts, and the row cap when fetching remains
    the actual limit."""
    tool = SqlQueryTool()
    ctx = make_ctx({"database_url": sqlite_db, "allowed_tables": ["items"], "max_rows": 1})
    # The inner LIMIT is below the cap — the old check left it alone and appended nothing
    # outside; both rows came back.
    sql = "SELECT name FROM items WHERE id NOT IN (SELECT id FROM items WHERE name = 'x' LIMIT 1)"
    result = await tool.run({"sql": sql}, ctx)
    assert result.error is False, result.content
    assert result.data["row_count"] == 1


async def test_the_database_refuses_a_write_the_text_guard_missed(sqlite_db, monkeypatch):
    """The second safeguard (audit S-18, now here as well): what the text check lets through does
    not
    decide alone. The text check is deliberately switched off for this — what is tested is the
    database."""
    import sql_tools

    monkeypatch.setattr(sql_tools, "validate_query", lambda sql, *args, **kwargs: sql)
    tool = SqlQueryTool()
    ctx = make_ctx({"database_url": sqlite_db, "allowed_tables": ["items"]})
    result = await tool.run({"sql": "DELETE FROM items RETURNING id"}, ctx)
    assert result.error is True
    assert "readonly" in result.content.lower()

    rows = await tool.run({"sql": "SELECT count(*) FROM items"}, ctx)
    assert "2" in rows.content


def test_read_only_and_timeout_are_set_where_the_dialect_can():
    from sql_tools import _READ_ONLY_STATEMENT, _TIMEOUT_STATEMENT

    assert _READ_ONLY_STATEMENT["postgresql"] == "SET TRANSACTION READ ONLY"
    assert _READ_ONLY_STATEMENT["sqlite"] == "PRAGMA query_only = ON"
    assert "statement_timeout" in _TIMEOUT_STATEMENT["postgresql"]
    assert "mssql" not in _READ_ONLY_STATEMENT  # honest limit, named in the code
