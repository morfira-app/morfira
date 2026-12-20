"""Unit tests for the sql_source data source plugin (offline, against a temp SQLite DB)."""

import asyncio

import pytest
from sql_source import SqlSource
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine


async def _populate(url: str) -> None:
    engine = create_async_engine(url)
    async with engine.begin() as conn:
        await conn.execute(
            text("CREATE TABLE articles (id INTEGER PRIMARY KEY, title TEXT, body TEXT)")
        )
        await conn.execute(
            text(
                "INSERT INTO articles (id, title, body) VALUES "
                "(1, 'Eins', 'Inhalt eins'), (2, 'Zwei', 'Inhalt zwei')"
            )
        )
    await engine.dispose()


def _url(tmp_path) -> str:
    db = tmp_path / "articles.db"
    url = f"sqlite+aiosqlite:///{db}"
    asyncio.run(_populate(url))
    return url


_QUERY = "SELECT id, title, body FROM articles ORDER BY id"


def test_discover_maps_rows_to_documents(tmp_path):
    config = {"url": _url(tmp_path), "query": _QUERY, "id_column": "id", "title_column": "title"}
    items = asyncio.run(SqlSource().discover(config))
    assert [item.uri for item in items] == ["sql:1", "sql:2"]

    doc = asyncio.run(SqlSource().fetch(items[0], config))
    body = doc.content.decode("utf-8")
    assert doc.mime_type == "text/plain"
    assert body.startswith("Eins")  # title prepended
    assert "body: Inhalt eins" in body


def test_discover_respects_max_documents(tmp_path):
    config = {"url": _url(tmp_path), "query": _QUERY, "id_column": "id", "max_documents": 1}
    items = asyncio.run(SqlSource().discover(config))
    assert len(items) == 1
    assert items[0].uri == "sql:1"


def test_rejects_non_select_query():
    config = {"url": "sqlite+aiosqlite:///unused", "query": "DELETE FROM articles"}
    with pytest.raises(ValueError, match="SELECT"):
        asyncio.run(SqlSource().discover(config))


def test_requires_url_and_query():
    with pytest.raises(ValueError, match="url"):
        asyncio.run(SqlSource().discover({"query": _QUERY}))
