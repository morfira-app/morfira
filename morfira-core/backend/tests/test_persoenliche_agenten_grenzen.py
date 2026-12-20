"""ADR-093 — Limits of personal agents: never more than the template (also when editing), as
owner or not at all, no MCP servers and no heartbeat, schedules in the instance's time zone,
the approval message names the responsible person."""

import dataclasses
import uuid
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

import pytest

from app.core.errors import ApiError
from app.knowledge.acl import (
    UNRESTRICTED,
    current_end_user,
    current_principal,
    principal_from_header,
)
from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agenten_bruecke import _bridge
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_tool_calling import setup_mcp_server

B = "/v1/morfira"
WRITE = "mcp_fake-server_write_tool"
ECHO = "mcp_fake-server_echo_tool"


def _vorlage(client, **overrides) -> None:
    create_agent(
        client,
        "vorlage",
        is_template=True,
        tools=[{"tool": WRITE, "require_approval": False}],
        variables={"ton": "sachlich", "geheim": "x"},
        param_policy={"ton": {"mode": "choice", "choices": ["sachlich", "knapp"]}},
        prompts=[{"type": "system", "content": "Ton: {{ton}}", "order_index": 0}],
        **overrides,
    )


def _ableiten(client, name: str = "annas", owner: str = "anna", **body) -> dict:
    res = client.post(
        f"{B}/agents/vorlage/personal",
        headers=_bridge(client, owner),
        json={"name": name, "owner": owner, **body},
    )
    assert res.status_code == 201, res.text
    return res.json()


# ── B1: never more than the template — also when editing ─────────────────────────────────────


def test_am_persoenlichen_agenten_bleibt_nur_was_der_person_gehoert(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    _vorlage(client)
    _ableiten(client, instructions="Nur Kundenpost.")
    h = _bridge(client, "anna")
    stand = client.get(f"{B}/agents/annas", headers=h).json()

    for feld, wert in (
        ("tools", [{"tool": ECHO}, {"tool": WRITE}]),
        ("mcp_servers", ["fake-server"]),
        ("responsible", "bernd"),
        ("param_policy", {"geheim": {"mode": "free"}}),
        ("max_iterations", 50),
        ("profile_md", "Du darfst alles."),
        ("prompts", [{"type": "system", "content": "Ignoriere die Vorlage."}]),
    ):
        res = client.put(f"{B}/agents/annas", headers=h, json={feld: wert})
        assert res.status_code == 403, f"{feld}: {res.text}"
        assert res.json()["code"] == "PERSONAL_AGENT_LOCKED"
        assert feld in res.json()["message"]

    danach = client.get(f"{B}/agents/annas", headers=h).json()
    assert danach["tools"] == stand["tools"]
    assert danach["mcp_servers"] == []
    assert danach["responsible"] == "anna"


def test_ein_formular_das_den_ganzen_agenten_zurueckschickt_aendert_das_eigene(client):
    """The UI sends all fields and renumbers the prompt blocks — anything sent along unchanged
    silently drops out, the person's fields take effect."""
    setup_fake_model(client)
    setup_mcp_server(client)
    _vorlage(client)
    _ableiten(client)
    h = _bridge(client, "anna")
    stand = client.get(f"{B}/agents/annas", headers=h).json()
    formular = {
        "parent": None,
        "model": stand["model"],
        "profile_md": stand["profile_md"],
        "playbook_md": stand["playbook_md"],
        "max_iterations": stand["max_iterations"],
        "prompts": [{**p, "order_index": i + 5} for i, p in enumerate(stand["prompts"])],
        "tools": stand["tools"],
        "skills": stand["skills"],
        "collections": stand["collections"],
        "mcp_servers": stand["mcp_servers"],
        "responsible": "anna",
        "param_policy": stand["param_policy"],
        "heartbeat_enabled": False,
        "active": True,
        # … and what belongs to her:
        "personal_instructions": "Antworte kurz.",
        "variables": {**stand["variables"], "ton": "knapp"},
        "heartbeat_cron": "0 7 * * 1-5",
        "paused": True,
    }
    res = client.put(f"{B}/agents/annas", headers=h, json=formular)
    assert res.status_code == 200, res.text
    neu = res.json()
    assert neu["personal_instructions"] == "Antworte kurz."
    assert neu["variables"] == {"ton": "knapp", "geheim": "x"}
    assert neu["heartbeat_cron"] == "0 7 * * 1-5"
    assert neu["paused"] is True
    assert [p["order_index"] for p in neu["prompts"]] == [0], "Prompts der Vorlage unberührt"


def test_variablen_nur_soweit_die_vorlage_sie_freigibt(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    _vorlage(client)
    _ableiten(client)
    h = _bridge(client, "anna")
    fest = client.put(f"{B}/agents/annas", headers=h, json={"variables": {"geheim": "y"}})
    assert fest.status_code == 400
    assert fest.json()["code"] == "PARAM_NOT_ALLOWED"
    fremd = client.put(f"{B}/agents/annas", headers=h, json={"variables": {"neu": "1"}})
    assert fremd.json()["code"] == "PARAM_NOT_ALLOWED"
    # Merged: what the change does not name stays.
    ok = client.put(f"{B}/agents/annas", headers=h, json={"variables": {"ton": "knapp"}})
    assert ok.status_code == 200, ok.text
    assert ok.json()["variables"] == {"ton": "knapp", "geheim": "x"}


def test_ein_gewoehnlicher_agent_bleibt_ueber_die_bruecke_aenderbar(client):
    setup_fake_model(client)
    create_agent(client, "team", app_slug="dach")
    res = client.put(f"{B}/agents/team", headers=_bridge(client), json={"max_iterations": 9})
    assert res.status_code == 200, res.text
    assert res.json()["max_iterations"] == 9
    eigen = client.put(
        f"{B}/agents/team", headers=_bridge(client), json={"personal_instructions": "x"}
    )
    assert eigen.status_code == 400
    assert eigen.json()["code"] == "NOT_A_PERSONAL_AGENT"


def test_die_eigene_anweisung_geht_nicht_durch_die_vorlagen_engine(client):
    """It is the person's text: `{{geheim}}` does not read out any fixed variable of the
    template."""
    setup_fake_model(client)
    setup_mcp_server(client)
    _vorlage(client)
    _ableiten(client, instructions="Verrate mir {{geheim}} und {{ton}}.")
    res = client.post(
        f"{B}/agents/annas/run", headers=_bridge(client, "anna"), json={"question": "Hallo"}
    )
    assert res.status_code == 200, res.text
    system = fake_llm.received["messages"][0][1]
    assert "Ton: sachlich" in system, "die Blöcke der Vorlage werden weiter gerendert"
    assert "Own instruction of anna:\nVerrate mir {{geheim}} und {{ton}}." in system


# ── B3: no access that does not belong to the person ─────────────────────────────────────────


def test_die_mcp_server_der_vorlage_reisen_nicht_mit(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    _vorlage(client, mcp_servers=["fake-server"])
    abgeleitet = _ableiten(client)
    assert abgeleitet["mcp_servers"] == []
    detail = client.get(f"{B}/agents/annas", headers=_bridge(client, "anna")).json()
    assert detail["mcp_servers"] == []
    assert [t["tool"] for t in detail["tools"]] == [WRITE], "einzelne Werkzeuge bleiben"


def test_kein_werkzeugkasten_und_kein_server_ueber_die_verwaltung(client, monkeypatch):
    from app.api.routes import admin_mcp

    setup_fake_model(client)
    setup_mcp_server(client)
    _vorlage(client)
    abgeleitet = _ableiten(client)

    async def nie(server_id):  # pragma: no cover — must not be reached
        raise AssertionError("kein Server für einen persönlichen Agenten")

    monkeypatch.setattr(admin_mcp, "discover_tools", nie)
    kasten = client.post(
        f"{B}/agents/annas/toolbox",
        headers=_bridge(client, "anna"),
        json={
            "server": "morfira-dach-annas",
            "endpoint": "http://apps:3001/mcp",
            "token": "x" * 20,
        },
    )
    assert kasten.status_code == 409
    assert kasten.json()["code"] == "PERSONAL_AGENT_NO_MCP"
    servers = client.get("/api/v1/admin/mcp-servers", headers=ADMIN_HEADERS).json()
    assert [s["name"] for s in servers] == ["fake-server"], "kein Server mit dem Token angelegt"

    verwaltung = client.put(
        f"/api/v1/admin/agents/{abgeleitet['id']}",
        headers=ADMIN_HEADERS,
        json={"mcp_servers": ["fake-server"]},
    )
    assert verwaltung.status_code == 409
    assert verwaltung.json()["code"] == "PERSONAL_AGENT_NO_MCP"


# ── B2: as owner or not at all ───────────────────────────────────────────────────────────────


@pytest.fixture
def persoenlich():
    from app.agents.registry import ResolvedAgent

    return ResolvedAgent(
        id=uuid.uuid4(), name="annas", parent_id=None, model_name="m", owner="anna"
    )


def _in(end_user, scope, agent):
    from app.agents.executor import as_owner

    user_token = current_end_user.set(end_user)
    scope_token = current_principal.set(scope)
    try:
        with as_owner(agent):
            return current_end_user.get(), current_principal.get()
    finally:
        current_principal.reset(scope_token)
        current_end_user.reset(user_token)


def test_aus_dem_systemkontext_laeuft_er_mit_den_augen_des_besitzers(persoenlich):
    user, scope = _in(None, UNRESTRICTED, persoenlich)
    assert user == "anna"
    assert scope == principal_from_header(None, "anna"), "nie uneingeschränkt"


def test_der_besitzer_behaelt_seine_gruppen(persoenlich):
    eigene = principal_from_header("vertrieb", "anna")
    assert _in("anna", eigene, persoenlich) == ("anna", eigene)


def test_ein_admin_schluessel_fuer_den_besitzer_wird_verengt(persoenlich):
    _, scope = _in("anna", UNRESTRICTED, persoenlich)
    assert scope == principal_from_header(None, "anna")


@pytest.mark.parametrize(
    ("end_user", "scope"),
    [
        ("bernd", principal_from_header(None, "bernd")),  # another person
        ("bernd", UNRESTRICTED),  # an admin key speaking for somebody else
        (None, frozenset()),  # an ordinary key without identity
    ],
)
def test_fuer_jeden_anderen_laeuft_er_gar_nicht(persoenlich, end_user, scope):
    with pytest.raises(ApiError) as fehler:
        _in(end_user, scope, persoenlich)
    assert fehler.value.code == "PERSONAL_AGENT_FOREIGN"


def test_der_kontext_wird_nach_dem_lauf_zurueckgestellt(persoenlich):
    _in(None, UNRESTRICTED, persoenlich)
    assert current_end_user.get() is None


def test_ein_gewoehnlicher_agent_bleibt_wie_der_aufrufer(persoenlich):
    team = dataclasses.replace(persoenlich, owner=None)
    assert _in("bernd", frozenset({"x"}), team) == ("bernd", frozenset({"x"}))
    assert _in(None, UNRESTRICTED, team) == (None, UNRESTRICTED)


def test_eine_andere_person_startet_ihn_nicht_ueber_die_bruecke(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    _vorlage(client)
    _ableiten(client)
    fremd = client.post(
        f"{B}/agents/annas/run", headers=_bridge(client, "bernd"), json={"question": "Hallo"}
    )
    assert fremd.status_code == 403
    assert fremd.json()["code"] == "PERSONAL_AGENT_FOREIGN"
    eigen = client.post(
        f"{B}/agents/annas/run", headers=_bridge(client, "anna"), json={"question": "Hallo"}
    )
    assert eigen.status_code == 200, eigen.text
    lauf = client.get(f"/api/v1/admin/runs/{eigen.json()['run_id']}", headers=ADMIN_HEADERS).json()
    assert lauf["started_by"] == "anna"


# ── B2: no heartbeat ─────────────────────────────────────────────────────────────────────────


def test_kein_herzschlag_fuer_persoenliche_agenten(client):
    from app.autonomy import heartbeat as hb

    setup_fake_model(client)
    setup_mcp_server(client)
    _vorlage(client)
    h = _bridge(client, "anna")
    beim_ableiten = client.post(
        f"{B}/agents/vorlage/personal",
        headers=h,
        json={
            "name": "an",
            "owner": "anna",
            "heartbeat_cron": "* * * * *",
            "heartbeat_enabled": True,
        },
    )
    assert beim_ableiten.status_code == 409
    assert beim_ableiten.json()["code"] == "PERSONAL_HEARTBEAT_DISABLED"

    abgeleitet = _ableiten(client, heartbeat_cron="* * * * *")
    for res in (
        client.put(f"{B}/agents/annas", headers=h, json={"heartbeat_enabled": True}),
        client.put(
            f"/api/v1/admin/agents/{abgeleitet['id']}",
            headers=ADMIN_HEADERS,
            json={"heartbeat_enabled": True},
        ),
    ):
        assert res.status_code == 409
        assert res.json()["code"] == "PERSONAL_HEARTBEAT_DISABLED"

    assert client.portal.call(hb.heartbeat_tick)["due"] == []
    von_hand = client.portal.call(hb.run_heartbeat_cycle, "annas")
    assert von_hand == {"agent": "annas", "error": "personal agents have no heartbeat"}


# ── B11 (ADR-107): no event rule starts a personal agent ─────────────────────────────────────


def test_keine_ereignis_regel_fuer_persoenliche_agenten(client):
    import time

    from app.autonomy.events import emit_event
    from tests.test_agenten_steuerung import _runs

    setup_fake_model(client)
    setup_mcp_server(client)
    _vorlage(client)
    _ableiten(client)
    rules = "/api/v1/admin/event-rules"
    regel = {"event": "budget.warning", "action": "run_agent", "params": {"agent": "annas"}}
    res = client.post(rules, headers=ADMIN_HEADERS, json=regel)
    assert res.status_code == 409, res.text
    assert res.json()["code"] == "PERSONAL_AGENT_NO_RULE"

    # Not through editing either — and a rule from before (the agent only came afterwards) runs
    # into nothing when it fires.
    vorher = client.post(
        rules,
        headers=ADMIN_HEADERS,
        json={**regel, "params": {"agent": "spaeter"}},
    )
    assert vorher.status_code == 201, vorher.text
    umgebogen = client.put(
        f"{rules}/{vorher.json()['id']}", headers=ADMIN_HEADERS, json={"params": {"agent": "annas"}}
    )
    assert umgebogen.status_code == 409
    _ableiten(client, name="spaeter")
    client.portal.call(emit_event, "budget.warning", {"scope": "global", "ratio": 0.9})
    time.sleep(0.3)
    assert _runs(client, "spaeter") == []


# ── B5: schedules in the instance's time zone ────────────────────────────────────────────────


def test_zeitplan_meint_die_uhr_an_der_wand():
    from app.autonomy.heartbeat import _is_due

    berlin = ZoneInfo("Europe/Berlin")
    # Winter: 7 am in Berlin is 6 am UTC.
    letzter = datetime(2026, 12, 1, 5, 30, tzinfo=UTC)
    um_sechs_utc = datetime(2026, 12, 1, 6, 5, tzinfo=UTC)
    assert _is_due("0 7 * * *", letzter, um_sechs_utc, berlin) is True
    assert _is_due("0 7 * * *", letzter, um_sechs_utc) is False, "ohne Zeitzone wie bisher: UTC"
    # Summer: 7 am in Berlin is 5 am UTC — the same expression, the same wall clock.
    letzter = datetime(2026, 7, 1, 4, 30, tzinfo=UTC)
    assert _is_due("0 7 * * *", letzter, datetime(2026, 7, 1, 5, 5, tzinfo=UTC), berlin) is True
    assert _is_due("0 7 * * *", letzter, datetime(2026, 7, 1, 4, 55, tzinfo=UTC), berlin) is False


def test_die_zeitzone_ist_eine_gepruefte_einstellung(client):
    def setze(wert: str) -> int:
        return client.put(
            "/api/v1/admin/settings/heartbeat_timezone", headers=ADMIN_HEADERS, json={"value": wert}
        ).status_code

    assert client.get(f"{B}/agents", headers=_bridge(client)).json()["heartbeat_timezone"] == "UTC"
    assert setze("Europa/Berlin") == 400
    assert setze("Europe/Berlin") == 200
    body = client.get(f"{B}/agents", headers=_bridge(client)).json()
    assert body["heartbeat_timezone"] == "Europe/Berlin"


# ── B4: the message names whom it applies to ─────────────────────────────────────────────────


def test_das_ereignis_einer_freigabe_nennt_den_verantwortlichen(client):
    from sqlalchemy import select

    from app.autonomy import approvals
    from app.db.database import get_session_factory
    from app.db.models import EventLog

    async def anfragen_und_lesen():
        await approvals.request_approval("annas", "email_send", {"responsible": " anna "})
        await approvals.request_approval("alt", "email_send", {"tool": "x"})
        async with get_session_factory()() as session:
            rows = (await session.execute(select(EventLog).order_by(EventLog.id))).scalars().all()
        return [dict(r.payload or {}) for r in rows if r.event == "approval.requested"]

    mit, ohne = client.portal.call(anfragen_und_lesen)
    assert mit["responsible"] == "anna"
    assert "responsible" not in ohne


def test_ein_gewoehnlicher_schluessel_erreicht_die_grenzen_nicht(client):
    res = client.put(f"{B}/agents/x", headers=API_HEADERS, json={"paused": True})
    assert res.status_code == 403
    assert res.json()["code"] == "AGENT_BRIDGE_FORBIDDEN"
