"""Execution-mode registry (ADR-011): registration + unified gateway entry
(budget enforcement now covers non-agent modes too)."""

import app.gateway.execution_modes  # noqa: F401  (registers the built-in modes)
from app.gateway.execution import execution_mode_names, get_execution_mode
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

BUDGETS_URL = "/api/v1/admin/budgets"


def test_builtin_modes_registered():
    names = execution_mode_names()
    assert names == ["agent", "agent_chain", "council", "passthrough", "rag", "tool_calling"]
    assert get_execution_mode("agent") is not None
    assert get_execution_mode("does-not-exist") is None


def test_global_budget_blocks_non_agent_setup_at_gateway(client):
    """A global enforcing budget exhausted by an agent run blocks a later
    passthrough setup call — gateway-level enforcement via the unified entry."""
    setup_fake_model(client)
    create_agent(client, "verbraucher")
    create_setup(client, "agent-setup", mode="agent", model=None, root_agent="verbraucher")
    create_setup(client, "passthrough-setup", mode="passthrough")
    client.post(BUDGETS_URL, headers=ADMIN_HEADERS, json={"limit_tokens": 5, "enforce": True})

    first = client.post("/api/v1/x/agent-setup", headers=API_HEADERS, json={"question": "hi"})
    assert first.status_code == 200  # accrues > 5 tokens globally

    blocked = client.post(
        "/api/v1/x/passthrough-setup", headers=API_HEADERS, json={"question": "hi"}
    )
    assert blocked.status_code == 429
    assert blocked.json()["code"] == "BUDGET_EXCEEDED"


def test_openai_gateway_setup_still_serves_after_refactor(client):
    """Smoke: a tool_calling setup through the OpenAI endpoint returns the
    normalised result (tool_calls key present, OpenAI shape intact)."""
    setup_fake_model(client)
    create_setup(client, "oai-tools", mode="tool_calling")
    response = client.post(
        "/v1/chat/completions",
        headers=API_HEADERS,
        json={"model": "oai-tools", "messages": [{"role": "user", "content": "hi"}]},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["object"] == "chat.completion"
    assert "tool_calls" in body
