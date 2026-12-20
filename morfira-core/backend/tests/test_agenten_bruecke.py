"""ADR-086 — agent bridge to Morfira (`/v1/morfira/agents…`): only Morfira's server,
runs on behalf of a person, parameter approval at one choke point, approvals from the oversight
executed immediately, personal agents from templates."""

from datetime import UTC, datetime, timedelta

from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import _act_as_key, create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_tool_calling import setup_mcp_server

B = "/v1/morfira"
WRITE = "mcp_fake-server_write_tool"


def _bridge(client, user: str = "anna") -> dict[str, str]:
    return {**_act_as_key(client), "X-End-User": user, "X-Morfira-Usage": "apps"}


def test_nur_der_server_von_morfira_darf(client):
    response = client.get(f"{B}/agents", headers=API_HEADERS)
    assert response.status_code == 403
    assert response.json()["code"] == "AGENT_BRIDGE_FORBIDDEN"


def test_uebersicht_und_einzelansicht(client):
    setup_fake_model(client)
    create_agent(
        client,
        "berater",
        app_slug="dach",
        variables={"ton": "sachlich", "kunde": ""},
        param_policy={
            "ton": {"mode": "choice", "choices": ["sachlich", "freundlich"]},
            "kunde": {"mode": "free"},
        },
    )
    create_agent(client, "fremd")
    h = _bridge(client)
    body = client.get(f"{B}/agents?app=dach", headers=h).json()
    assert [a["name"] for a in body["agents"]] == ["berater"]
    assert body["agents_enabled"] is True
    detail = client.get(f"{B}/agents/berater", headers=h).json()
    assert detail["app_slug"] == "dach"
    assert {p["name"]: p["mode"] for p in detail["parameters"]} == {
        "kunde": "free",
        "ton": "choice",
    }


def test_ungueltige_parameter_freigabe_wird_abgewiesen(client):
    setup_fake_model(client)
    response = client.post(
        "/api/v1/admin/agents",
        headers=ADMIN_HEADERS,
        json={"name": "x", "param_policy": {"ton": {"mode": "choice"}}},
    )
    assert response.status_code == 400
    assert response.json()["code"] == "INVALID_PARAM_POLICY"


def test_lauf_im_auftrag_mit_freigegebenen_parametern(client):
    setup_fake_model(client)
    create_agent(
        client,
        "schreiber",
        variables={"ton": "sachlich", "geheim": "x"},
        param_policy={"ton": {"mode": "choice", "choices": ["sachlich", "freundlich"]}},
        prompts=[{"type": "system", "content": "Ton: {{ton}}"}],
    )
    h = _bridge(client, "bernd")
    ok = client.post(
        f"{B}/agents/schreiber/run",
        headers=h,
        json={"question": "Hallo", "variables": {"ton": "freundlich"}},
    )
    assert ok.status_code == 200, ok.text
    assert "Ton: freundlich" in fake_llm.received["messages"][0][1]
    run = client.get(f"/api/v1/admin/runs/{ok.json()['run_id']}", headers=ADMIN_HEADERS).json()
    assert run["started_by"] == "bernd"
    assert run["trigger"] == "morfira"

    for variables, grund in (
        ({"geheim": "y"}, "fixed"),
        ({"ton": "frech"}, "only"),
        ({"gibts": "1"}, "unknown variable"),
    ):
        bad = client.post(
            f"{B}/agents/schreiber/run",
            headers=h,
            json={"question": "x", "variables": variables},
        )
        assert bad.status_code == 400
        assert bad.json()["code"] == "PARAM_NOT_ALLOWED"
        assert grund in bad.json()["message"]


def test_freigabe_aus_der_aufsicht_laeuft_sofort(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "mit-freigabe", tools=[{"tool": WRITE}], responsible="anna")
    h = _bridge(client, "bernd")
    fake_llm.plan_tool_calls([(WRITE, {"text": "x"})])
    result = client.post(f"{B}/agents/mit-freigabe/run", headers=h, json={"question": "x"}).json()
    assert len(result["approvals"]) == 1
    [pending] = client.get(f"{B}/approvals", headers=h).json()
    assert pending["id"] == result["approvals"][0]
    assert pending["payload"]["responsible"] == "anna"
    assert pending["payload"]["started_by"] == "bernd"

    decided = client.post(
        f"{B}/approvals/{pending['id']}/decide",
        headers=_bridge(client, "anna"),
        json={"approve": True},
    ).json()
    assert decided["status"] == "executed", "erteilt läuft sofort, nicht erst im Herzschlag"
    assert decided["decided_by"] == "morfira:anna"
    assert "mcp write: ausgeführt" in decided["result"]

    rows = client.get("/api/v1/admin/audit?limit=50", headers=ADMIN_HEADERS).json()
    assert any(r["route"].endswith("/decide") and "anna" in (r["actor"] or "") for r in rows), (
        "die Entscheidung steht mit der Person im Audit-Trail"
    )


def test_abgelehnt_wird_nicht_ausgefuehrt(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "abgelehnt", tools=[{"tool": WRITE}])
    h = _bridge(client)
    fake_llm.plan_tool_calls([(WRITE, {"text": "x"})])
    client.post(f"{B}/agents/abgelehnt/run", headers=h, json={"question": "x"})
    [pending] = client.get(f"{B}/approvals", headers=h).json()
    decided = client.post(
        f"{B}/approvals/{pending['id']}/decide", headers=h, json={"approve": False}
    ).json()
    assert decided["status"] == "rejected"


def test_not_aus_ueber_die_bruecke(client):
    h = _bridge(client)
    assert client.post(f"{B}/agents-control/emergency-stop", headers=h).json() == {
        "agents_enabled": False,
        "cancelled": 0,
    }
    assert client.get(f"{B}/agent-runs", headers=h).json()["agents_enabled"] is False
    client.post(f"{B}/agents-control/resume", headers=h)
    assert client.get(f"{B}/agent-runs", headers=h).json()["agents_enabled"] is True


def test_persoenlicher_agent_aus_einer_vorlage(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(
        client,
        "postfach-vorlage",
        is_template=True,
        tools=[{"tool": WRITE, "require_approval": False}],
        variables={"ton": "sachlich"},
        param_policy={"ton": {"mode": "choice", "choices": ["sachlich", "knapp"]}},
    )
    create_agent(client, "keine-vorlage")
    h = _bridge(client)
    nicht = client.post(
        f"{B}/agents/keine-vorlage/personal", headers=h, json={"name": "a", "owner": "anna"}
    )
    assert nicht.status_code == 404

    zu_viel = client.post(
        f"{B}/agents/postfach-vorlage/personal",
        headers=h,
        json={"name": "annas-postfach", "owner": "anna", "variables": {"ton": "laut"}},
    )
    assert zu_viel.json()["code"] == "PARAM_NOT_ALLOWED"

    created = client.post(
        f"{B}/agents/postfach-vorlage/personal",
        headers=h,
        json={
            "name": "annas-postfach",
            "owner": "anna",
            "instructions": "Nur Kundenpost.",
            "variables": {"ton": "knapp"},
        },
    )
    assert created.status_code == 201, created.text
    detail = client.get(f"{B}/agents/annas-postfach", headers=h).json()
    assert detail["owner"] == "anna"
    assert detail["responsible"] == "anna"
    assert detail["template_of"] == "postfach-vorlage"
    assert [t["tool"] for t in detail["tools"]] == [WRITE]
    assert detail["variables"]["ton"] == "knapp"
    assert detail["personal_instructions"] == "Nur Kundenpost."  # ADR-093: eigene Spalte
    expires = datetime.fromisoformat(detail["expires_at"])
    expires = expires if expires.tzinfo else expires.replace(tzinfo=UTC)
    assert timedelta(days=89) < expires - datetime.now(UTC) <= timedelta(days=90)
    mine = client.get(f"{B}/agents?owner=anna", headers=h).json()["agents"]
    assert [a["name"] for a in mine] == ["annas-postfach"]


def test_abgelaufener_agent_laeuft_nicht(client):
    from app.agents.registry import get_agent_registry
    from app.db.database import get_session_factory
    from app.db.models import Agent

    setup_fake_model(client)
    agent = create_agent(client, "alt")

    async def expire():
        import uuid

        async with get_session_factory()() as session:
            row = await session.get(Agent, uuid.UUID(agent["id"]))
            row.expires_at = datetime.now(UTC) - timedelta(days=1)
            await session.commit()
        get_agent_registry().invalidate()

    client.portal.call(expire)
    response = client.post(f"{B}/agents/alt/run", headers=_bridge(client), json={"question": "x"})
    assert response.status_code == 409
    assert response.json()["code"] == "AGENT_EXPIRED"


def test_werkzeugkasten_ordnet_den_server_dem_agenten_zu(client, monkeypatch):
    """I3: Morfira creates an access per agent; Core enters the MCP server, discovers its
    tools and gives it to the agent — a second connection only renews the token."""
    from app.api.routes import admin_mcp

    setup_fake_model(client)
    create_agent(client, "kasten", app_slug="dach", responsible="anna")
    entdeckt: list[str] = []

    async def fake_discover(server_id):
        entdeckt.append(str(server_id))
        return {"tools": ["morfira-dach-kasten_apps_query_view"]}

    monkeypatch.setattr(admin_mcp, "discover_tools", fake_discover)
    h = _bridge(client, "anna")
    body = {"server": "morfira-dach-kasten", "endpoint": "http://apps:3001/mcp", "token": "x" * 20}
    first = client.post(f"{B}/agents/kasten/toolbox", headers=h, json=body)
    assert first.status_code == 200, first.text
    assert first.json()["mcp_servers"] == ["morfira-dach-kasten"]
    again = client.post(
        f"{B}/agents/kasten/toolbox", headers=h, json={**body, "token": "y" * 20}
    ).json()
    assert again["mcp_servers"] == ["morfira-dach-kasten"]
    assert len(set(entdeckt)) == 1, "derselbe Server, kein zweiter"
    servers = client.get("/api/v1/admin/mcp-servers", headers=ADMIN_HEADERS).json()
    assert [s["name"] for s in servers] == ["morfira-dach-kasten"]
    assert servers[0]["has_auth"] is True


def test_katalog_nennt_modelle_skills_und_wissen(client):
    setup_fake_model(client)
    body = client.get(f"{B}/agent-catalog", headers=_bridge(client)).json()
    assert "test-model" in body["models"]
    assert isinstance(body["skills"], list)
    assert isinstance(body["collections"], list)
    assert all("category" in t for t in body["tools"])


def test_vorschlag_uebernehmen_ueber_die_bruecke(client):
    from app.agents.registry import get_agent_registry
    from app.db.database import get_session_factory
    from app.db.models import Agent

    setup_fake_model(client)
    agent = create_agent(client, "lernend", playbook_md="alt")

    async def vorschlag():
        import uuid

        async with get_session_factory()() as session:
            row = await session.get(Agent, uuid.UUID(agent["id"]))
            row.playbook_suggestion = "neu"
            await session.commit()
        get_agent_registry().invalidate()

    client.portal.call(vorschlag)
    r = client.post(f"{B}/agents/lernend/apply-suggestion", headers=_bridge(client))
    assert r.status_code == 200, r.text
    detail = client.get(f"{B}/agents/lernend", headers=_bridge(client)).json()
    assert (detail["playbook_md"], detail["playbook_suggestion"]) == ("neu", None)
