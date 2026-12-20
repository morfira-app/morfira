"""Tool-RAG: select the task-relevant tools (pure) + bind only those in an agent run."""

import tests.fake_llm as fake_llm
from app.agents.tool_rag import select_relevant_tools
from app.tools.binder import BoundTool
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup


def _tool(name: str, description: str) -> BoundTool:
    return BoundTool(name=name, description=description, parameters_schema={})


def test_selects_most_relevant_tool():
    tools = [
        _tool("knowledge_search", "Semantic search in the knowledge base"),
        _tool("sql_query", "Run a read-only SQL query against a database"),
        _tool("send_email", "Send an email message to a recipient"),
    ]
    chosen = select_relevant_tools("search the knowledge base", tools, 1)
    assert [t.name for t in chosen] == ["knowledge_search"]


def test_keeps_all_below_cap():
    tools = [_tool("a", "alpha"), _tool("b", "beta")]
    assert select_relevant_tools("anything", tools, 5) == tools


def test_preserves_original_order_among_selected():
    tools = [
        _tool("email", "send an email"),
        _tool("search", "search the web for info"),
        _tool("calc", "do some math"),
    ]
    chosen = select_relevant_tools("search and email", tools, 2)
    assert [t.name for t in chosen] == ["email", "search"]


def test_agent_binds_only_relevant_tools_when_tool_rag_on(client):
    setup_fake_model(client)
    client.put(
        "/api/v1/admin/settings/agent_tool_rag", headers=ADMIN_HEADERS, json={"value": "true"}
    )
    client.put(
        "/api/v1/admin/settings/agent_tool_rag_top_k", headers=ADMIN_HEADERS, json={"value": "1"}
    )
    create_agent(
        client,
        "rechercheur",
        tools=[{"tool": "knowledge_search"}, {"tool": "sql_query"}, {"tool": "session_search"}],
    )
    create_setup(client, "rech", mode="agent", model=None, root_agent="rechercheur")

    res = client.post(
        "/api/v1/x/rech", headers=API_HEADERS, json={"question": "search the knowledge base"}
    )
    assert res.status_code == 200, res.text

    received = set(fake_llm.received["tools"])
    assert "knowledge_search" in received  # most relevant catalog tool
    assert "memory" in received  # core tool — never filtered
    assert "sql_query" not in received
    assert "session_search" not in received
