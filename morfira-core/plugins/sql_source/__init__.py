"""First-party data source plugin: ingest rows of a SQL query as documents.

Config (the connection URL carries credentials, so it comes from the source's encrypted secret):
  {
    "url": "postgresql+asyncpg://user:pass@host/db",   # SQLAlchemy URL (from the secret)
    "query": "SELECT id, title, body FROM articles WHERE published",
    "id_column": "id",            # stable per-row document id (else a content hash is used)
    "title_column": "title",      # optional — prepended to the document text
    "content_columns": ["title", "body"],  # optional — default: all selected columns
    "max_documents": 500
  }

Each row becomes one plain-text document (``col: value`` lines). The query is enforced read-only
(SELECT / WITH only) — the URL/query are admin-/operator-trusted config, but this prevents an
accidental write. Connects via SQLAlchemy async (e.g. asyncpg for PostgreSQL); add a LIMIT to the
query for very large tables (``max_documents`` is a post-fetch cap)."""

import hashlib
import re
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app.pluginkernel.contracts import DataSourcePlugin, RawDocument, SourceItem

DEFAULT_MAX_DOCUMENTS = 500
_LEADING = re.compile(r"^(?:\s+|--[^\n]*\n|/\*.*?\*/)+", re.DOTALL)


def _assert_read_only(query: str) -> None:
    """Only **one** read query (audit S-18).

    The leading word alone says nothing about the rest: `SELECT 1; DELETE FROM t` passes the check,
    and a driver that executes batches executes both. In addition there is the transaction backstop
    in
    `discover` — a data-modifying CTE (`WITH x AS (DELETE …) SELECT …`) gets stuck on neither the
    leading word nor the semicolon, only on `READ ONLY`."""
    stripped = _LEADING.sub("", query).lstrip()
    if not re.match(r"(?:select|with)\b", stripped, re.IGNORECASE):
        raise ValueError("only SELECT / WITH queries are allowed for a SQL data source")
    if _has_statement_separator(stripped):
        raise ValueError("only a single statement is allowed for a SQL data source")


def _has_statement_separator(sql: str) -> bool:
    """Whether another statement follows after a `;` — strings and comments skipped.

    A semicolon *in* a value (`WHERE a = 'x;y'`) ends nothing; a guard that raises the alarm
    there forbids legitimate queries and gets switched off."""
    index = 0
    while index < len(sql):
        char, nxt = sql[index], sql[index + 1 : index + 2]
        if char == "-" and nxt == "-":
            end = sql.find("\n", index)
            index = len(sql) if end == -1 else end + 1
        elif char == "/" and nxt == "*":
            end = sql.find("*/", index + 2)
            index = len(sql) if end == -1 else end + 2
        elif char in "'\"":
            index = _skip_quoted(sql, index, char)
        elif char == ";":
            rest = re.sub(r"(--[^\n]*\n?|/\*.*?\*/|\s)+", "", sql[index + 1 :], flags=re.DOTALL)
            return rest != ""
        else:
            index += 1
    return False


def _skip_quoted(sql: str, start: int, quote: str) -> int:
    index = start + 1
    while index < len(sql):
        if sql[index] == quote:
            if sql[index + 1 : index + 2] == quote:  # verdoppeltes Zeichen = Escape
                index += 2
                continue
            return index + 1
        index += 1
    return len(sql)


#: How a connection is set to "read only". The backstop behind the text check: what looks like
#: a read query but writes (data-modifying CTE) fails at the database
#: itself — the same doubling that the Apps side already has on PostgreSQL/MySQL.
_READ_ONLY_STATEMENT = {
    "postgresql": "SET TRANSACTION READ ONLY",
    "mysql": "SET TRANSACTION READ ONLY",
    "mariadb": "SET TRANSACTION READ ONLY",
    "sqlite": "PRAGMA query_only = ON",
}


async def _enforce_read_only(conn: Any, dialect: str) -> None:
    """Pin the connection to reading where the dialect can.

    **Honest limit:** MSSQL and Oracle have no such switch at connection level; there
    it stays with the text check (one statement, starting with SELECT/WITH) and the advice to store
    a
    read-only login. Silently passing over that would be worse than naming it."""
    statement = _READ_ONLY_STATEMENT.get(dialect)
    if statement:
        await conn.execute(text(statement))


def _row_to_text(
    row: dict[str, Any], content_columns: list[str] | None, title_column: str | None
) -> str:
    columns = content_columns if content_columns else list(row.keys())
    lines: list[str] = []
    if title_column and row.get(title_column) is not None:
        lines.extend([str(row[title_column]), ""])
    lines.extend(f"{column}: {row[column]}" for column in columns if column in row)
    return "\n".join(lines).strip()


def _doc_id(row: dict[str, Any], id_column: str | None, text_body: str) -> str:
    if id_column and row.get(id_column) is not None:
        return str(row[id_column])
    if row.get("id") is not None:
        return str(row["id"])
    return hashlib.sha256(text_body.encode("utf-8")).hexdigest()[:16]


class SqlSource(DataSourcePlugin):
    async def discover(self, config: dict[str, Any]) -> list[SourceItem]:
        url = config.get("url")
        query = config.get("query")
        if not url or not query:
            raise ValueError("SQL data source config requires 'url' and 'query'")
        _assert_read_only(query)
        max_documents = int(config.get("max_documents", DEFAULT_MAX_DOCUMENTS))
        id_column = config.get("id_column")
        title_column = config.get("title_column")
        content_columns = config.get("content_columns")

        engine = create_async_engine(url)
        try:
            async with engine.connect() as conn:
                await _enforce_read_only(conn, engine.dialect.name)
                result = await conn.execute(text(query))
                rows = [dict(row) for row in result.mappings().all()[:max_documents]]
        finally:
            await engine.dispose()

        items: list[SourceItem] = []
        for row in rows:
            text_body = _row_to_text(row, content_columns, title_column)
            doc_id = _doc_id(row, id_column, text_body)
            items.append(SourceItem(uri=f"sql:{doc_id}", metadata={"text": text_body}))
        return items

    async def fetch(self, item: SourceItem, config: dict[str, Any]) -> RawDocument:
        # The row text was built in discover() — fetch is a no-op DB-wise (one query per sync).
        text_body = str(item.metadata.get("text") or "")
        return RawDocument(
            content=text_body.encode("utf-8"), filename=item.uri, mime_type="text/plain"
        )
