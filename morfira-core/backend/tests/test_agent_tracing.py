"""Agent-step tracing: an agent run forms a trace tree (agent.run → agent.tool → llm.complete)."""

import tests.fake_llm as fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup


def test_agent_run_and_tool_calls_are_traced(client):
    client.put(
        "/api/v1/admin/settings/tracing_enabled", headers=ADMIN_HEADERS, json={"value": "true"}
    )
    setup_fake_model(client)
    create_agent(client, "merker")
    create_setup(client, "memo", mode="agent", model=None, root_agent="merker")
    fake_llm.plan_tool_calls([("memory", {"action": "save", "content": "Erika mag Espresso"})])

    res = client.post("/api/v1/x/memo", headers=API_HEADERS, json={"question": "merk dir das"})
    assert res.status_code == 200, res.text

    traces = client.get("/api/v1/admin/traces", headers=ADMIN_HEADERS).json()
    assert len(traces) >= 1
    spans = client.get(
        f"/api/v1/admin/traces/{traces[0]['trace_id']}", headers=ADMIN_HEADERS
    ).json()
    names = {s["name"] for s in spans}
    assert {"agent.run", "agent.tool", "llm.complete"} <= names

    root = next(s for s in spans if s["parent_id"] is None)
    assert root["name"] == "agent.run"
    assert root["attributes"]["agent"] == "merker"

    tool_span = next(s for s in spans if s["name"] == "agent.tool")
    assert tool_span["attributes"]["tool"] == "memory"
    assert tool_span["attributes"]["agent"] == "merker"


def test_no_agent_spans_without_tracing(client):
    setup_fake_model(client)
    create_agent(client, "merker")
    create_setup(client, "memo", mode="agent", model=None, root_agent="merker")
    fake_llm.plan_tool_calls([("memory", {"action": "save", "content": "x"})])

    client.post("/api/v1/x/memo", headers=API_HEADERS, json={"question": "merk dir das"})
    assert client.get("/api/v1/admin/traces", headers=ADMIN_HEADERS).json() == []
