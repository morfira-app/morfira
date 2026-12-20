"""Agentic RAG: the core-bound search_knowledge tool (passages + citations) + executor wiring."""

import asyncio

import app.agents.retrieval_tool as retrieval_tool
import tests.fake_llm as fake_llm
from app.agents.registry import ResolvedAgent
from app.agents.retrieval_tool import make_retrieval_tool
from app.knowledge.retriever import RetrievalResult
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup


def _agent() -> ResolvedAgent:
    return ResolvedAgent(id=None, name="r", parent_id=None, model_name="m", collections=("docs",))


def test_tool_returns_passages_with_deduplicated_citations(monkeypatch):
    async def fake_retrieve(collection, query, top_k=None):
        return RetrievalResult(
            context="[1] DocA:\nAlpha-Inhalt",
            sources=[
                {"title": "DocA", "uri": "doc://a", "distance": 0.1},
                {"title": "DocA", "uri": "doc://a", "distance": 0.2},  # duplicate
            ],
        )

    monkeypatch.setattr(retrieval_tool, "retrieve", fake_retrieve)
    tool = make_retrieval_tool(_agent())
    assert tool.name == "search_knowledge"

    result = asyncio.run(tool.run({"query": "alpha"}))
    assert "Alpha-Inhalt" in result.content
    assert result.content.count("DocA (doc://a)") == 1  # deduplicated
    assert "Sources:" in result.content


def test_tool_requires_query():
    assert asyncio.run(make_retrieval_tool(_agent()).run({"query": ""})).error is True


def test_tool_handles_no_results(monkeypatch):
    async def empty(collection, query, top_k=None):
        return RetrievalResult(context="", sources=[])

    monkeypatch.setattr(retrieval_tool, "retrieve", empty)
    result = asyncio.run(make_retrieval_tool(_agent()).run({"query": "nichts"}))
    assert "No relevant" in result.content


def _enable(client) -> None:
    client.put(
        "/api/v1/admin/settings/agent_retrieval_tool", headers=ADMIN_HEADERS, json={"value": "true"}
    )


def test_executor_binds_tool_when_collections_and_enabled(client):
    setup_fake_model(client)
    client.post(
        "/api/v1/admin/collections",
        headers=ADMIN_HEADERS,
        # The embedder is a side issue here — what is checked is that an agent WITH collections
        # binds the
        # knowledge tool. It must be loaded, though (ADR-023); this test, unlike the others,
        # registered
        # no plugin of its own and used the name only as a placeholder.
        json={"name": "docs", "embedder_plugin": "hash_embedder", "embedding_dim": 8},
    )
    _enable(client)
    create_agent(client, "rag", collections=["docs"])
    create_setup(client, "ragset", mode="agent", model=None, root_agent="rag")

    client.post("/api/v1/x/ragset", headers=API_HEADERS, json={"question": "hi"})
    assert "search_knowledge" in fake_llm.received["tools"]


def test_executor_omits_tool_without_collections(client):
    setup_fake_model(client)
    _enable(client)
    create_agent(client, "plain")
    create_setup(client, "plainset", mode="agent", model=None, root_agent="plain")

    client.post("/api/v1/x/plainset", headers=API_HEADERS, json={"question": "hi"})
    assert "search_knowledge" not in fake_llm.received["tools"]
