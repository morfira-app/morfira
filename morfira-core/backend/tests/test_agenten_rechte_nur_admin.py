"""ADR-109 — rights are given over the bridge only by the instance admin.

An app manager (Morfira calls with ``act_as`` and without ``X-Morfira-Instance-Admin``) creates
agents
of their app and changes them. Tools, skills, knowledge, MCP servers, model, a parent agent
outside their app, app and template property (``bridge.GRANT_FIELDS``) they may keep or
take away, never add. Until ADR-109 the bridge passed everything through, and a manager could
give their agent the MCP server of a foreign app (release check 2026-12, C1).
"""

import pytest

from app.agents.bridge import widened_grants
from tests.conftest import ADMIN_HEADERS
from tests.test_agenten_bruecke import _bridge
from tests.test_agents import create_agent
from tests.test_knowledge_api import setup_collection
from tests.test_openai_gateway import setup_fake_model
from tests.test_tool_calling import setup_mcp_server

B = "/v1/morfira"
ECHO = "mcp_fake-server_echo_tool"
WRITE = "mcp_fake-server_write_tool"


def _admin(client, user: str = "root") -> dict[str, str]:
    return {**_bridge(client, user), "X-Morfira-Instance-Admin": "true"}


def _welt(client) -> None:
    setup_fake_model(client)
    setup_mcp_server(client)
    setup_collection(client, "fremdes-wissen")
    create_agent(client, "lager-chef", app_slug="lager")
    create_agent(client, "dach-chef", app_slug="dach")
    create_agent(
        client,
        "berater",
        app_slug="dach",
        tools=[{"tool": ECHO, "require_approval": True}],
    )


# ── Anlegen ─────────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("feld", "wert"),
    [
        ("mcp_servers", ["fake-server"]),
        ("tools", [{"tool": ECHO}]),
        ("tools", [{"tool": ECHO, "config_override": {"url": "http://fremd"}}]),
        ("collections", ["fremdes-wissen"]),
        ("model", "test-model"),
        ("parent", "lager-chef"),
        ("is_template", True),
    ],
)
def test_verwalter_legt_an_ohne_rechte(client, feld, wert):
    _welt(client)
    res = client.post(
        f"{B}/agents",
        headers=_bridge(client, "anna"),
        json={"name": "neu", "app_slug": "dach", feld: wert},
    )
    assert res.status_code == 403, res.text
    assert res.json()["code"] == "AGENT_GRANT_ADMIN_ONLY"
    assert feld in res.json()["message"]
    assert client.get(f"{B}/agents/neu", headers=_admin(client)).status_code == 404


def test_verwalter_legt_einen_agenten_seiner_app_an(client):
    _welt(client)
    res = client.post(
        f"{B}/agents",
        headers=_bridge(client, "anna"),
        json={"name": "neu", "app_slug": "dach", "profile_md": "Hilft.", "parent": "dach-chef"},
    )
    assert res.status_code == 201, res.text


def test_ein_agent_ohne_app_gehoert_dem_admin(client):
    _welt(client)
    res = client.post(f"{B}/agents", headers=_bridge(client, "anna"), json={"name": "neu"})
    assert res.status_code == 403
    assert "app_slug" in res.json()["message"]
    assert (
        client.post(f"{B}/agents", headers=_admin(client), json={"name": "neu"}).status_code == 201
    )


# ── Changing ────────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("feld", "wert"),
    [
        ("mcp_servers", ["fake-server"]),
        ("tools", [{"tool": ECHO, "require_approval": True}, {"tool": WRITE}]),
        ("tools", [{"tool": ECHO, "require_approval": True, "config_override": {"x": 1}}]),
        ("tools", [{"tool": ECHO, "require_approval": False}]),
        ("collections", ["fremdes-wissen"]),
        ("model", "test-model-2"),
        ("parent", "lager-chef"),
        ("app_slug", "lager"),
        ("is_template", True),
    ],
)
def test_verwalter_fuegt_keine_rechte_hinzu(client, feld, wert):
    _welt(client)
    vorher = client.get(f"{B}/agents/berater", headers=_admin(client)).json()
    res = client.put(f"{B}/agents/berater", headers=_bridge(client, "anna"), json={feld: wert})
    assert res.status_code == 403, f"{feld}: {res.text}"
    assert res.json()["code"] == "AGENT_GRANT_ADMIN_ONLY"
    nachher = client.get(f"{B}/agents/berater", headers=_admin(client)).json()
    assert nachher[feld] == vorher[feld]


def test_der_admin_gibt_rechte(client):
    _welt(client)
    for headers in (_admin(client), {**ADMIN_HEADERS, "X-End-User": "root"}):
        res = client.put(
            f"{B}/agents/berater",
            headers=headers,
            json={
                "mcp_servers": ["fake-server"],
                "tools": [{"tool": WRITE}],
                "parent": "lager-chef",
            },
        )
        assert res.status_code == 200, res.text
        assert res.json()["mcp_servers"] == ["fake-server"]


def test_ein_falsches_kennzeichen_ist_kein_admin(client):
    _welt(client)
    h = {**_bridge(client, "anna"), "X-Morfira-Instance-Admin": "ja"}
    res = client.put(f"{B}/agents/berater", headers=h, json={"mcp_servers": ["fake-server"]})
    assert res.status_code == 403


def test_das_formular_mit_dem_ganzen_agenten_geht_durch_und_wegnehmen_ist_frei(client):
    _welt(client)
    h = _bridge(client, "anna")
    stand = client.get(f"{B}/agents/berater", headers=h).json()
    formular = {
        key: stand[key]
        for key in (
            "parent",
            "model",
            "profile_md",
            "tools",
            "skills",
            "collections",
            "mcp_servers",
            "responsible",
            "max_iterations",
        )
    }
    formular["profile_md"] = "Neu formuliert."
    res = client.put(f"{B}/agents/berater", headers=h, json=formular)
    assert res.status_code == 200, res.text
    assert res.json()["profile_md"] == "Neu formuliert."

    weg = client.put(f"{B}/agents/berater", headers=h, json={"tools": [], "parent": "dach-chef"})
    assert weg.status_code == 200, weg.text
    assert weg.json()["tools"] == []
    assert weg.json()["parent"] == "dach-chef"


# ── The pure rule ───────────────────────────────────────────────────────────────────────────


def test_die_regel_ohne_datenbank():
    agenten = {
        "eigen": {"app_slug": "dach", "owner": None, "is_template": False},
        "fremd": {"app_slug": "lager", "owner": None, "is_template": False},
        "vorlage": {"app_slug": "dach", "owner": None, "is_template": True},
    }
    stand = {
        "app_slug": "dach",
        "model": "m",
        "parent": None,
        "tools": [{"tool": "a", "config_override": {}, "require_approval": False}],
        "skills": ["s"],
        "collections": [],
        "mcp_servers": [],
    }
    assert widened_grants(dict(stand), stand, agenten) == []
    assert widened_grants({"tools": [], "skills": []}, stand, agenten) == []
    assert widened_grants({"parent": "eigen"}, stand, agenten) == []
    assert widened_grants({"parent": None}, stand, agenten) == []
    assert widened_grants({"parent": "fremd"}, stand, agenten) == ["parent"]
    assert widened_grants({"parent": "vorlage"}, stand, agenten) == ["parent"]
    assert widened_grants({"parent": "gibt-es-nicht"}, stand, agenten) == ["parent"]
    assert widened_grants({"model": " m "}, stand, agenten) == []
    assert widened_grants({"model": None}, stand, agenten) == ["model"]
    assert widened_grants({"skills": ["s", "t"]}, stand, agenten) == ["skills"]
    assert (
        widened_grants(
            {"tools": [{"tool": "a", "config_override": {}, "require_approval": True}]},
            stand,
            agenten,
        )
        == []
    )
