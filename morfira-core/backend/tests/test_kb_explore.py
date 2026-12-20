"""Tests for the kb_explore tool + the KnowledgeGateway navigation methods.

Tool routing is checked with a fake gateway (no DB); the new gateway methods run against a
self-contained in-memory SQLite engine, so neither test needs the app/lifespan."""

from types import SimpleNamespace

import pytest
from kb_explore import KbExploreTool
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.db.models import Base, Collection, Document
from app.tools.binder import KnowledgeGatewayImpl


class _FakeGateway:
    async def list_collections(self):
        return [{"name": "docs", "embedder": "x", "dimension": 3}]

    async def list_documents(self, collection, limit=50):
        return [{"title": "Handbuch", "uri": "h.txt", "status": "processed", "chunks": 2}]

    async def search(self, collection, query, top_k=None):
        return {"context": "Treffer-Text", "sources": [{"uri": "h.txt"}]}


def _ctx(**config):
    return SimpleNamespace(knowledge=_FakeGateway(), tool_config=config)


async def test_op_collections_lists_names():
    res = await KbExploreTool().run({"op": "collections"}, _ctx())
    assert not res.error
    assert "docs" in res.content
    assert res.data["collections"][0]["name"] == "docs"


async def test_op_documents_requires_collection():
    res = await KbExploreTool().run({"op": "documents"}, _ctx())
    assert res.error


async def test_op_documents_lists_documents():
    res = await KbExploreTool().run({"op": "documents", "collection": "docs"}, _ctx())
    assert not res.error
    assert "Handbuch" in res.content
    assert res.data["documents"][0]["uri"] == "h.txt"


async def test_op_search_returns_context():
    res = await KbExploreTool().run({"op": "search", "collection": "docs", "query": "x"}, _ctx())
    assert res.content == "Treffer-Text"
    assert res.data["sources"][0]["uri"] == "h.txt"


async def test_unknown_op_errors():
    res = await KbExploreTool().run({"op": "nope"}, _ctx())
    assert res.error


async def test_pinned_collection_from_tool_config():
    # The collection may be pinned via tool_config instead of passed as an argument.
    res = await KbExploreTool().run({"op": "documents"}, _ctx(collection="docs"))
    assert not res.error


@pytest.fixture()
async def gateway_factory(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", poolclass=StaticPool)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr("app.tools.binder.get_session_factory", lambda: factory)
    async with factory() as session:
        coll = Collection(name="docs", embedder_plugin="x", embedding_dim=3, active=True)
        session.add(coll)
        await session.flush()
        session.add(
            Document(
                collection_id=coll.id,
                title="Handbuch",
                uri="h.txt",
                content_hash="abc",
                status="processed",
                chunk_count=2,
            )
        )
        await session.commit()
    yield factory
    await engine.dispose()


async def test_gateway_list_collections_and_documents(gateway_factory):
    gw = KnowledgeGatewayImpl()
    cols = await gw.list_collections()
    assert [c["name"] for c in cols] == ["docs"]

    docs = await gw.list_documents("docs")
    assert docs == [{"title": "Handbuch", "uri": "h.txt", "status": "processed", "chunks": 2}]

    assert await gw.list_documents("missing") == []
