"""ADR-118 — an agent's toolbox that Morfira set up proposes without a second approval in the Core.

Spike first, then build: a proposal through the tools of an
agent's app was approved twice — in the Core, then in the app. The Core now believes the proposal
mark of a toolbox **Morfira itself set up over the bridge**, like that of a server on behalf
(ADR-104). The spike's question is answered by these cases: the mark is set only by the bridge's
toolbox route; a server anyone else creates, or that anyone re-points, never carries it.
"""

import uuid

import pytest
from sqlalchemy import update

from app.db.database import get_session_factory
from app.db.models import McpServer
from tests import fake_llm, fake_mcp
from tests.conftest import ADMIN_HEADERS
from tests.test_agents import _act_as_key, create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_tool_calling import register_plugin

B = "/v1/morfira"
SERVER = "morfira-dach-mahner"
PROPOSE = f"mcp_{SERVER}_propose_tool"
WRITE = f"mcp_{SERVER}_write_tool"


@pytest.fixture(autouse=True)
def mit_vorlage(monkeypatch):
    monkeypatch.setattr(fake_mcp, "mit_vorlage", True)


def _bridge(client, user: str = "anna") -> dict[str, str]:
    return {**_act_as_key(client), "X-End-User": user, "X-Morfira-Usage": "apps"}


def _servers(client) -> dict[str, dict]:
    rows = client.get("/api/v1/admin/mcp-servers", headers=ADMIN_HEADERS).json()
    return {s["name"]: s for s in rows}


def _tools(client) -> dict[str, dict]:
    return {t["name"]: t for t in client.get("/api/v1/admin/tools", headers=ADMIN_HEADERS).json()}


def _fake_transport(client, server_id: str) -> None:
    """The bridge sets up an http server; the test talks to the fake connector instead — written
    straight to the row, as the administration route would drop the mark (that is the point)."""

    async def write() -> None:
        async with get_session_factory()() as session:
            await session.execute(
                update(McpServer)
                .where(McpServer.id == uuid.UUID(server_id))
                .values(transport="fake")
            )
            await session.commit()

    client.portal.call(write)


def _discover(client, server_id: str) -> None:
    response = client.post(f"/api/v1/admin/mcp-servers/{server_id}/discover", headers=ADMIN_HEADERS)
    assert response.status_code == 200, response.text


def _toolbox(client, monkeypatch) -> str:
    """Connect an agent's toolbox the way Morfira does, then discover it with the fake."""
    from app.api.routes import admin_mcp

    setup_fake_model(client)
    register_plugin(client, "mcp_fake", "mcp_connector", "tests.fake_mcp", "FakeMcpConnector")
    create_agent(client, "mahner", app_slug="dach", responsible="anna")

    async def ohne_entdecken(server_id):
        return {"tools": []}

    monkeypatch.setattr(admin_mcp, "discover_tools", ohne_entdecken)
    response = client.post(
        f"{B}/agents/mahner/toolbox",
        headers=_bridge(client),
        json={"server": SERVER, "endpoint": "http://apps:3001/mcp", "token": "x" * 20},
    )
    assert response.status_code == 200, response.text
    monkeypatch.undo()
    monkeypatch.setattr(fake_mcp, "mit_vorlage", True)
    server_id = _servers(client)[SERVER]["id"]
    _fake_transport(client, server_id)
    _discover(client, server_id)
    return server_id


def _run(client, agent: str = "mahner") -> dict:
    response = client.post(
        f"{B}/agents/{agent}/run", headers=_bridge(client), json={"question": "Mahnlauf"}
    )
    assert response.status_code == 200, response.text
    return response.json()


def _pending(client) -> list[dict]:
    return client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json()


def test_the_bridge_marks_the_toolbox_and_its_proposal_needs_no_core_approval(client, monkeypatch):
    _toolbox(client, monkeypatch)
    assert _servers(client)[SERVER]["morfira_toolbox"] is True
    tools = _tools(client)
    assert tools[PROPOSE]["category"] == "internal_write"
    assert tools[PROPOSE]["clean_result"] is True
    # Whatever else writes still waits for the Core: the mark covers proposals only.
    assert tools[WRITE]["category"] == "external_write"
    fake_llm.plan_tool_calls([(PROPOSE, {"text": "Mahnung an Meier"})])
    result = _run(client)
    assert result["approvals"] == []
    assert _pending(client) == []
    assert "mcp vorlage: angelegt" in result["answer"]


def test_counter_check_a_server_set_up_by_anyone_else_proposes_through_the_core(client):
    setup_fake_model(client)
    register_plugin(client, "mcp_fake", "mcp_connector", "tests.fake_mcp", "FakeMcpConnector")
    created = client.post(
        "/api/v1/admin/mcp-servers",
        headers=ADMIN_HEADERS,
        # The administration cannot hand out the mark — an unknown field is ignored.
        json={"name": SERVER, "transport": "fake", "morfira_toolbox": True},
    )
    assert created.status_code == 201, created.text
    assert created.json()["morfira_toolbox"] is False
    _discover(client, created.json()["id"])
    assert _tools(client)[PROPOSE]["category"] == "external_write"
    create_agent(client, "mahner", app_slug="dach", responsible="anna", mcp_servers=[SERVER])
    fake_llm.plan_tool_calls([(PROPOSE, {"text": "Mahnung an Meier"})])
    result = _run(client)
    assert len(result["approvals"]) == 1


def test_re_pointing_the_toolbox_drops_the_mark_at_once(client, monkeypatch):
    server_id = _toolbox(client, monkeypatch)
    response = client.put(
        f"/api/v1/admin/mcp-servers/{server_id}",
        headers=ADMIN_HEADERS,
        json={"endpoint": "http://anderswo:3001/mcp"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["morfira_toolbox"] is False
    # Not only after the next discovery: the proposal tool needs the Core's approval right away.
    assert _tools(client)[PROPOSE]["category"] == "external_write"
    # The query string cannot bring it back either.
    client.put(
        f"/api/v1/admin/mcp-servers/{server_id}?toolbox=true",
        headers=ADMIN_HEADERS,
        json={"active": True, "morfira_toolbox": True},
    )
    assert _servers(client)[SERVER]["morfira_toolbox"] is False


def test_switching_it_on_and_off_keeps_the_mark_and_renewing_the_toolbox_too(client, monkeypatch):
    server_id = _toolbox(client, monkeypatch)
    client.put(
        f"/api/v1/admin/mcp-servers/{server_id}", headers=ADMIN_HEADERS, json={"active": True}
    )
    assert _servers(client)[SERVER]["morfira_toolbox"] is True
    from app.api.routes import admin_mcp

    async def ohne_entdecken(server_id):
        return {"tools": []}

    monkeypatch.setattr(admin_mcp, "discover_tools", ohne_entdecken)
    renewed = client.post(
        f"{B}/agents/mahner/toolbox",
        headers=_bridge(client),
        json={"server": SERVER, "endpoint": "http://apps:3001/mcp", "token": "y" * 20},
    )
    assert renewed.status_code == 200, renewed.text
    assert _servers(client)[SERVER]["morfira_toolbox"] is True


def test_in_a_dry_run_the_proposal_is_recorded_not_made(client, monkeypatch):
    _toolbox(client, monkeypatch)
    fake_llm.plan_tool_calls([(PROPOSE, {"text": "Mahnung an Meier"})])
    response = client.post(
        f"{B}/agents/mahner/dry-run", headers=_bridge(client), json={"question": "Mahnlauf"}
    )
    assert response.status_code == 200, response.text
    assert [a["tool"] for a in response.json()["dry_actions"]] == [PROPOSE]
