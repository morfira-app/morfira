"""ADR-084 — agent control: findings B1–B5 and the emergency stop. Every test names the finding
it guards."""

import asyncio
import json

from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent, setup_router_with_children
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup
from tests.test_tool_calling import setup_mcp_server

ECHO = "mcp_fake-server_echo_tool"
WRITE = "mcp_fake-server_write_tool"


def _runs(client, agent: str) -> list[dict]:
    response = client.get(f"/api/v1/admin/runs?agent={agent}", headers=ADMIN_HEADERS)
    assert response.status_code == 200, response.text
    return response.json()


def _set(client, key: str, value: str) -> None:
    response = client.put(
        f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value}
    )
    assert response.status_code == 200, response.text


# --- B1: an agent's own heartbeat executes a granted MCP approval of that agent ----------------


def test_b1_mcp_freigabe_eines_agenten_traegt_seinen_namen_und_laeuft_im_herzschlag(client):
    """Before, the approval carried `agent:<name>` (the protocol label), phase A of the heartbeat
    looked for `<name>` — the granted action sat there until someone pressed the global button."""
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "schreiber", tools=[{"tool": WRITE}])
    create_setup(client, "schreib-setup", mode="agent", model=None, root_agent="schreiber")

    fake_llm.plan_tool_calls([(WRITE, {"text": "Eintrag"})])
    client.post("/api/v1/x/schreib-setup", headers=API_HEADERS, json={"question": "schreib"})

    pending = client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json()
    approval = next(a for a in pending if a["action_type"] == WRITE)
    assert approval["requester"] == "schreiber"

    client.post(f"/api/v1/approvals/{approval['id']}/approve", headers=ADMIN_HEADERS)
    client.post("/api/v1/admin/heartbeat/schreiber/run", headers=ADMIN_HEADERS)

    executed = client.get("/api/v1/approvals?status=executed", headers=ADMIN_HEADERS).json()
    assert [a["id"] for a in executed] == [approval["id"]]
    assert "mcp write: ausgeführt" in executed[0]["result"]


def test_b1_mcp_freigabe_eines_setups_traegt_den_setup_akteur(client):
    """The same error in the setup path: plugin approvals carried `setup:<slug>`,
    MCP approvals only `<slug>`."""
    setup_fake_model(client)
    setup_mcp_server(client)
    create_setup(client, "writebot", mode="tool_calling", mcp_servers=["fake-server"])
    fake_llm.plan_tool_calls([(WRITE, {"text": "x"})])
    client.post("/api/v1/x/writebot", headers=API_HEADERS, json={"question": "schreib"})
    pending = client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json()
    assert {a["requester"] for a in pending if a["action_type"] == WRITE} == {"setup:writebot"}


# --- B3: the run detail shows the tool chain -----------------------------------------------------


def test_b3_werkzeugaufrufe_tragen_die_kennung_ihres_laufs(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "leser", tools=[{"tool": ECHO}])
    create_setup(client, "leser-setup", mode="agent", model=None, root_agent="leser")

    fake_llm.plan_tool_calls([(ECHO, {"text": "eins"})], [(ECHO, {"text": "zwei"})])
    client.post("/api/v1/x/leser-setup", headers=API_HEADERS, json={"question": "lies"})

    [run] = _runs(client, "leser")
    detail = client.get(f"/api/v1/admin/runs/{run['id']}", headers=ADMIN_HEADERS).json()
    assert [t["tool_name"] for t in detail["tools"]] == [ECHO, ECHO]
    assert all(t["status"] == "ok" for t in detail["tools"])


def test_b3_werkzeuge_eines_unteragenten_gehoeren_zu_dessen_lauf(client):
    """Sub-agents set their own identifier and then hand back that of the parent run."""
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "chef")
    create_agent(client, "helfer", parent="chef", tools=[{"tool": ECHO}])
    create_setup(client, "team", mode="agent", model=None, root_agent="chef")

    fake_llm.plan_tool_calls(
        [("agent_helfer", {"task": "prüfe"})],  # chef delegiert
        [(ECHO, {"text": "im helfer"})],  # helfer nutzt sein Werkzeug
    )
    client.post("/api/v1/x/team", headers=API_HEADERS, json={"question": "Fall"})

    [chef_run] = _runs(client, "chef")
    [helfer_run] = _runs(client, "helfer")
    chef = client.get(f"/api/v1/admin/runs/{chef_run['id']}", headers=ADMIN_HEADERS).json()
    helfer = client.get(f"/api/v1/admin/runs/{helfer_run['id']}", headers=ADMIN_HEADERS).json()
    assert [t["tool_name"] for t in helfer["tools"]] == [ECHO]
    assert [t["tool_name"] for t in chef["tools"]] == []


# --- B4: forwarding does not book tokens twice, `agent_end` comes once ---------------------------


def test_b4_routing_bucht_tokens_nur_beim_unteragenten(client):
    setup_router_with_children(client)
    client.post(
        "/api/v1/x/agents", headers=API_HEADERS, json={"question": "Wie ist der Lagerbestand?"}
    )
    [router] = _runs(client, "router")
    [lager] = _runs(client, "lager")
    assert router["agent_path"] == ["router", "lager"]
    assert router["tokens_in"] + router["tokens_out"] == 0
    assert lager["tokens_in"] + lager["tokens_out"] > 0


def test_b4_routing_meldet_agent_end_einmal_je_agent(client):
    setup_router_with_children(client)
    events = []
    with client.stream(
        "POST",
        "/api/v1/x/agents",
        headers=API_HEADERS,
        json={"question": "Lagerbestand Artikel 7?", "stream": True},
    ) as response:
        for line in response.iter_lines():
            if line.startswith("data: "):
                events.append(json.loads(line[6:]))
    ends = [e["agent"] for e in events if e["type"] == "agent_end"]
    assert sorted(ends) == ["lager", "router"]
    starts = [e for e in events if e["type"] == "agent_start"]
    assert all(e.get("run_id") for e in starts), "jeder Start nennt die Kennung seines Laufs"


# --- B5: tasks can be changed field by field -----------------------------------------------------


def test_b5_aufgabe_feldweise_aendern(client):
    created = client.post(
        "/api/v1/tasks",
        headers=ADMIN_HEADERS,
        json={"title": "Bericht", "body": "alt", "assigned_to": "a1"},
    ).json()
    url = f"/api/v1/tasks/{created['id']}"

    body = client.put(url, headers=ADMIN_HEADERS, json={"body": "neu"})
    assert body.status_code == 200, body.text
    assert body.json()["body"] == "neu"
    assert body.json()["status"] == "open", "nicht genannte Felder bleiben"

    moved = client.put(url, headers=ADMIN_HEADERS, json={"assigned_to": "a2"}).json()
    assert moved["assigned_to"] == "a2"
    assert moved["body"] == "neu"

    done = client.put(url, headers=ADMIN_HEADERS, json={"status": "done", "result": "ok"}).json()
    assert (done["status"], done["result"]) == ("done", "ok")


def test_b5_leere_oder_falsche_aenderung_wird_abgewiesen(client):
    created = client.post("/api/v1/tasks", headers=ADMIN_HEADERS, json={"title": "x"}).json()
    url = f"/api/v1/tasks/{created['id']}"
    assert client.put(url, headers=ADMIN_HEADERS, json={}).status_code == 400
    assert client.put(url, headers=ADMIN_HEADERS, json={"status": "fertig"}).status_code == 400
    assert client.put(url, headers=ADMIN_HEADERS, json={"assigned_to": " "}).status_code == 400
    missing = "/api/v1/tasks/00000000-0000-0000-0000-000000000000"
    assert client.put(missing, headers=ADMIN_HEADERS, json={"body": "x"}).status_code == 404


# --- Not-Aus ------------------------------------------------------------------------------------


def test_not_aus_haelt_jeden_neuen_lauf_an(client):
    setup_fake_model(client)
    create_agent(client, "solo")
    create_setup(client, "solo-setup", mode="agent", model=None, root_agent="solo")
    _set(client, "agents_enabled", "false")

    response = client.post("/api/v1/x/solo-setup", headers=API_HEADERS, json={"question": "hi"})
    assert response.status_code == 503
    assert response.json()["code"] == "AGENTS_DISABLED"
    assert fake_llm.call_count == 0

    _set(client, "agents_enabled", "true")
    response = client.post("/api/v1/x/solo-setup", headers=API_HEADERS, json={"question": "hi"})
    assert response.status_code == 200, "ohne Neustart wieder an"


def test_not_aus_haelt_den_herzschlag_an(client):
    from app.autonomy import heartbeat as hb

    setup_fake_model(client)
    create_agent(
        client,
        "takt",
        heartbeat_enabled=True,
        heartbeat_cron="* * * * *",
        responsible="admin:test",
    )
    _set(client, "agents_enabled", "false")
    result = client.portal.call(hb.heartbeat_tick)
    assert result == {"due": [], "disabled": True}
    assert fake_llm.call_count == 0


def test_heartbeat_tick_s_null_ruht_ohne_neustart(client, monkeypatch):
    """`heartbeat_tick_s=0` promised "off", but only took effect at process start."""
    from app.autonomy import heartbeat as hb

    interval = {"value": 0}
    ticks: list[str] = []
    sleeps: list[float] = []

    class FakeSettings:
        def get_int(self, key: str, default: int = 0) -> int:
            assert key == "heartbeat_tick_s"
            return interval["value"]

    async def fake_tick():
        ticks.append("tick")
        return {}

    async def fake_sleep(seconds: float):
        sleeps.append(seconds)
        if len(sleeps) == 2:
            interval["value"] = 60  # someone switches it on again
        if len(sleeps) >= 4:
            raise asyncio.CancelledError

    monkeypatch.setattr(hb, "get_settings_service", FakeSettings)
    monkeypatch.setattr(hb, "heartbeat_tick", fake_tick)
    monkeypatch.setattr(hb.asyncio, "sleep", fake_sleep)

    async def run_loop():
        try:
            await hb.heartbeat_scheduler_loop()
        except asyncio.CancelledError:
            pass

    client.portal.call(run_loop)
    # Two rounds at rest (checking again at the interval _IDLE_RECHECK_S), then on again.
    assert sleeps == [hb._IDLE_RECHECK_S, hb._IDLE_RECHECK_S, 60, 60]
    assert ticks == ["tick"]
