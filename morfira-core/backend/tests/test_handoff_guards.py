"""Reliability guard: a per-request handoff budget caps total delegations (beyond depth/cycle)."""

import tests.fake_llm as fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup


def _chain(client) -> None:
    setup_fake_model(client)
    create_agent(client, "a1")
    create_agent(client, "a2", parent="a1")
    create_agent(client, "a3", parent="a2")
    create_setup(client, "chain", mode="agent", model=None, root_agent="a1")


def _set(client, key: str, value: str) -> None:
    client.put(f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value})


def test_handoff_budget_blocks_beyond_limit(client):
    _chain(client)
    _set(client, "agent_max_handoffs", "1")  # only one delegation allowed
    fake_llm.plan_tool_calls([("agent_a2", {"task": "weiter"})], [("agent_a3", {"task": "tiefer"})])
    body = client.post("/api/v1/x/chain", headers=API_HEADERS, json={"question": "los"}).json()

    blocked = next(e for e in body["tool_calls"] if e["tool"] == "agent_a3")
    assert blocked["error"] is True
    # a3 is blocked by the handoff budget (depth would allow it) → chain stops at a2.
    assert body["agent_path"] == ["a1", "a2"]


def test_handoff_budget_allows_within_limit(client):
    _chain(client)
    _set(client, "agent_max_handoffs", "2")
    fake_llm.plan_tool_calls([("agent_a2", {"task": "weiter"})], [("agent_a3", {"task": "tiefer"})])
    body = client.post("/api/v1/x/chain", headers=API_HEADERS, json={"question": "los"}).json()
    assert body["agent_path"] == ["a1", "a2", "a3"]
