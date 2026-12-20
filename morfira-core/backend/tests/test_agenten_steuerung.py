"""ADR-085 — controlling agents: start, cancel, pause,
emergency stop, responsible person, MCP server per agent, approval per binding, tightenable
category,
reflection as a proposal (in `test_autonomy.py`), event starts agent."""

import asyncio
import json
import time
import uuid

import pytest

from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup
from tests.test_tool_calling import setup_mcp_server

ECHO = "mcp_fake-server_echo_tool"
WRITE = "mcp_fake-server_write_tool"
AGENTS = "/api/v1/admin/agents"


def _wait_for(predicate, timeout: float = 10.0):
    """Waiting happens **in memory** (run registry, counters), never via HTTP: the test database is
    SQLite in memory with **one** shared connection (StaticPool) — a query that writes alongside
    a background run disturbs its transaction. Under PostgreSQL that does not exist."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(0.2)
    raise AssertionError("Bedingung nicht eingetreten")


def _runs(client, agent: str) -> list[dict]:
    return client.get(f"/api/v1/admin/runs?agent={agent}", headers=ADMIN_HEADERS).json()


def _active(client) -> dict:
    response = client.get("/api/v1/admin/runs/active", headers=ADMIN_HEADERS)
    assert response.status_code == 200, response.text
    return response.json()


def _running() -> list[dict]:
    from app.agents import runs

    return runs.list_active()


@pytest.fixture
def slow_after(monkeypatch):
    """From the n-th model call on, the model hangs (until canceled). Returns a function
    that becomes true as soon as the model hangs."""
    from app.agents import executor

    original = executor.factory.complete
    calls = {"n": 0, "hanging": False}

    def arm(first_slow_call: int):
        async def complete(*args, **kwargs):
            calls["n"] += 1
            if calls["n"] >= first_slow_call:
                calls["hanging"] = True
                await asyncio.sleep(30)
            return await original(*args, **kwargs)

        monkeypatch.setattr(executor.factory, "complete", complete)
        return lambda: calls["hanging"]

    return arm


# --- Starten -------------------------------------------------------------------------------------


def test_agent_direkt_starten_und_abwarten(client):
    setup_fake_model(client)
    agent = create_agent(client, "direkt")
    response = client.post(
        f"{AGENTS}/{agent['id']}/run", headers=ADMIN_HEADERS, json={"question": "Hallo"}
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["answer"].startswith("echo:")
    [run] = _runs(client, "direkt")
    assert run["id"] == body["run_id"]
    assert run["trigger"] == "manual"


def test_agent_im_hintergrund_starten(client):
    setup_fake_model(client)
    agent = create_agent(client, "hinten")
    response = client.post(
        f"{AGENTS}/{agent['id']}/run",
        headers=ADMIN_HEADERS,
        json={"question": "Hallo", "mode": "background"},
    )
    assert response.status_code == 202
    run_id = response.json()["run_id"]
    _wait_for(lambda: not _running())
    assert _runs(client, "hinten")[0]["id"] == run_id


def test_agent_starten_mit_ereignisstrom(client):
    setup_fake_model(client)
    agent = create_agent(client, "strom")
    events = []
    with client.stream(
        "POST",
        f"{AGENTS}/{agent['id']}/run",
        headers=ADMIN_HEADERS,
        json={"question": "Hallo", "mode": "stream"},
    ) as response:
        for line in response.iter_lines():
            if line.startswith("data: "):
                events.append(json.loads(line[6:]))
    assert events[0]["type"] == "run"
    # The answer itself arrives since ADR-087 as `token` events in between.
    types = [e["type"] for e in events if e["type"] != "token"]
    assert types[1:3] == ["agent_start", "agent_end"]
    assert events[-1]["type"] == "done"
    assert events[-1]["run_id"] == events[0]["run_id"] == events[1]["run_id"]


def test_unbekannter_agent_404(client):
    response = client.post(
        f"{AGENTS}/00000000-0000-0000-0000-000000000000/run",
        headers=ADMIN_HEADERS,
        json={"question": "x"},
    )
    assert response.status_code == 404


# --- Abbrechen -----------------------------------------------------------------------------------


def test_lauf_abbrechen_zieht_offene_freigaben_zurueck(client, slow_after):
    """The agent requests an approval, the model hangs afterwards — the cancel ends the run
    immediately, books it as `cancelled` and pulls back the open approval."""
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "abbruch", tools=[{"tool": WRITE}])
    fake_llm.plan_tool_calls([(WRITE, {"text": "x"})])
    hanging = slow_after(2)  # 1st call: tool, 2nd call: hangs

    run_id = client.post(
        f"{AGENTS}/{agent['id']}/run",
        headers=ADMIN_HEADERS,
        json={"question": "schreib", "mode": "background"},
    ).json()["run_id"]
    _wait_for(hanging)
    assert _active(client)["runs"][0]["run_id"] == run_id
    pending = client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json()
    assert pending[0]["payload"]["run_id"] == run_id

    started = time.monotonic()
    # In process, not via HTTP: a request's login writes the key's `last_used_at`.
    # On the tests' shared SQLite connection (StaticPool) this session overlapped
    # with the pulling back and swallowed it in about two of three runs — under
    # PostgreSQL every session has its connection. The route itself is checked by the tests below.
    from app.agents import runs

    assert client.portal.call(runs.cancel, uuid.UUID(run_id), "admin")
    _wait_for(lambda: not _running())
    # The model would hang 30 s — the cancel ends the waiting call immediately (spike V1).
    assert time.monotonic() - started < 2.0
    runs = _runs(client, "abbruch")
    assert runs[0]["status"] == "cancelled"
    assert _active(client)["runs"] == []
    withdrawn = client.get("/api/v1/approvals?status=withdrawn", headers=ADMIN_HEADERS).json()
    assert [a["id"] for a in withdrawn] == [pending[0]["id"]]
    assert withdrawn[0]["decided_by"].startswith("system:abbruch:")


def test_abbruch_erreicht_den_unteragenten(client, slow_after):
    setup_fake_model(client)
    chef = create_agent(client, "chef2")
    create_agent(client, "helfer2", parent="chef2")
    fake_llm.plan_tool_calls([("agent_helfer2", {"task": "prüfe"})])
    hanging = slow_after(2)  # boss delegates, the helper's model hangs

    run_id = client.post(
        f"{AGENTS}/{chef['id']}/run",
        headers=ADMIN_HEADERS,
        json={"question": "Fall", "mode": "background"},
    ).json()["run_id"]
    _wait_for(hanging)
    assert _running()[0]["current_agent"] == "helfer2"
    client.post(f"/api/v1/admin/runs/{run_id}/cancel", headers=ADMIN_HEADERS)
    _wait_for(lambda: not _running())
    assert _runs(client, "helfer2")[0]["status"] == "cancelled"
    assert _runs(client, "chef2")[0]["status"] == "cancelled"


def test_abbruch_eines_beendeten_laufs_404(client):
    response = client.post(
        "/api/v1/admin/runs/00000000-0000-0000-0000-000000000000/cancel", headers=ADMIN_HEADERS
    )
    assert response.status_code == 404


def test_not_aus_bricht_laufende_ab_und_sperrt_neue(client, slow_after):
    setup_fake_model(client)
    agent = create_agent(client, "notaus")
    hanging = slow_after(1)
    client.post(
        f"{AGENTS}/{agent['id']}/run",
        headers=ADMIN_HEADERS,
        json={"question": "x", "mode": "background"},
    )
    _wait_for(hanging)
    stop = client.post(f"{AGENTS}/emergency-stop", headers=ADMIN_HEADERS).json()
    assert stop == {"agents_enabled": False, "cancelled": 1}
    _wait_for(lambda: not _running())
    assert _runs(client, "notaus")[0]["status"] == "cancelled"
    assert _active(client) == {"agents_enabled": False, "runs": []}
    again = client.post(
        f"{AGENTS}/{agent['id']}/run", headers=ADMIN_HEADERS, json={"question": "x"}
    )
    assert again.json()["code"] == "AGENTS_DISABLED"
    client.post(f"{AGENTS}/resume", headers=ADMIN_HEADERS)
    assert _active(client)["agents_enabled"] is True


def test_strom_abbruch_des_clients_beendet_den_setup_lauf(client, slow_after):
    """If the client leaves the stream of an agent setup, the run stops too."""
    from app.gateway.execution import get_execution_mode
    from app.gateway.executor import SetupInvocation
    from app.gateway.resolver import get_setup_resolver
    from app.pluginkernel.contracts import ChatMessage

    setup_fake_model(client)
    create_agent(client, "zuschauer")
    create_setup(client, "zuschau", mode="agent", model=None, root_agent="zuschauer")
    slow_after(1)

    async def open_and_leave():
        setup = await get_setup_resolver().get("zuschau")
        stream = get_execution_mode("agent").stream(
            setup, SetupInvocation(messages=[ChatMessage(role="user", content="hi")])
        )
        first = await anext(stream)
        assert first["type"] == "agent_start"
        await stream.aclose()

    client.portal.call(open_and_leave)
    _wait_for(lambda: not _running())
    assert _runs(client, "zuschauer")[0]["status"] == "cancelled"


# --- Pausieren -----------------------------------------------------------------------------------


def test_pausierter_agent_nimmt_nichts_an_und_bleibt_in_der_hierarchie(client):
    from app.autonomy import heartbeat as hb

    setup_fake_model(client)
    leiter = create_agent(client, "leiter")
    pausiert = create_agent(
        client,
        "pausiert",
        parent="leiter",
        paused=True,
        heartbeat_enabled=True,
        heartbeat_cron="* * * * *",
        responsible="admin:test",
    )
    assert pausiert["paused"] is True
    direct = client.post(
        f"{AGENTS}/{pausiert['id']}/run", headers=ADMIN_HEADERS, json={"question": "x"}
    )
    assert direct.status_code == 409
    assert direct.json()["code"] == "AGENT_PAUSED"
    assert client.portal.call(hb.heartbeat_tick)["due"] == []

    # As a sub-agent it stays visible — the lead gets an error message as the result.
    fake_llm.plan_tool_calls([("agent_pausiert", {"task": "x"})])
    body = client.post(
        f"{AGENTS}/{leiter['id']}/run", headers=ADMIN_HEADERS, json={"question": "x"}
    )
    assert body.status_code == 200
    assert "pausiert" in body.json()["answer"]


# --- Verantwortlicher ----------------------------------------------------------------------------


def test_herzschlag_verlangt_einen_verantwortlichen(client):
    setup_fake_model(client)
    ohne = client.post(
        AGENTS,
        headers=ADMIN_HEADERS,
        json={"name": "ohne", "model": "test-model", "heartbeat_enabled": True},
    )
    assert ohne.status_code == 400
    assert ohne.json()["code"] == "RESPONSIBLE_REQUIRED"
    agent = create_agent(client, "mit")
    patch = client.put(
        f"{AGENTS}/{agent['id']}", headers=ADMIN_HEADERS, json={"heartbeat_enabled": True}
    )
    assert patch.json()["code"] == "RESPONSIBLE_REQUIRED"
    ok = client.put(
        f"{AGENTS}/{agent['id']}",
        headers=ADMIN_HEADERS,
        json={"heartbeat_enabled": True, "responsible": "admin:alice"},
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["responsible"] == "admin:alice"


def test_lauf_und_freigabe_nennen_den_verantwortlichen(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "verantwortet", tools=[{"tool": WRITE}], responsible="admin:bob")
    fake_llm.plan_tool_calls([(WRITE, {"text": "x"})])
    client.post(f"{AGENTS}/{agent['id']}/run", headers=ADMIN_HEADERS, json={"question": "x"})
    [approval] = client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json()
    assert approval["payload"]["responsible"] == "admin:bob"
    [run] = _runs(client, "verantwortet")
    detail = client.get(f"/api/v1/admin/runs/{run['id']}", headers=ADMIN_HEADERS).json()
    assert detail["responsible"] == "admin:bob"


# --- Werkzeuge -----------------------------------------------------------------------------------


def test_ganzer_mcp_server_am_agenten(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "mcp-agent", mcp_servers=["fake-server"])
    assert agent["mcp_servers"] == ["fake-server"]
    fake_llm.plan_tool_calls([(ECHO, {"text": "hallo"})])
    body = client.post(f"{AGENTS}/{agent['id']}/run", headers=ADMIN_HEADERS, json={"question": "x"})
    assert "mcp echo: hallo" in body.json()["answer"]
    unknown = client.post(
        AGENTS, headers=ADMIN_HEADERS, json={"name": "x", "mcp_servers": ["gibt-es-nicht"]}
    )
    assert unknown.status_code == 404


def test_freigabe_je_bindung_auch_fuer_ein_lesendes_werkzeug(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "vorsichtig", tools=[{"tool": ECHO, "require_approval": True}])
    assert agent["tools"][0]["require_approval"] is True
    fake_llm.plan_tool_calls([(ECHO, {"text": "geheim"})])
    body = client.post(f"{AGENTS}/{agent['id']}/run", headers=ADMIN_HEADERS, json={"question": "x"})
    assert "mcp echo" not in body.json()["answer"]
    pending = client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json()
    assert [a["action_type"] for a in pending] == [ECHO]
    # After approving, the dispatcher executes it like any other approval.
    client.post(f"/api/v1/approvals/{pending[0]['id']}/approve", headers=ADMIN_HEADERS)
    assert client.post("/api/v1/approvals/dispatch", headers=ADMIN_HEADERS).json()["executed"] == 1


def test_kategorie_laesst_sich_nur_verschaerfen(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    tools = {t["name"]: t for t in client.get("/api/v1/admin/tools", headers=ADMIN_HEADERS).json()}
    assert tools[ECHO]["category"] == "read"
    assert tools[WRITE]["category"] == "external_write"
    assert tools[WRITE]["requires_approval"] is True
    assert tools["email_send"]["declared_category"] == "external_write"

    loosen = client.put(
        f"/api/v1/admin/tools/{tools[WRITE]['id']}",
        headers=ADMIN_HEADERS,
        json={"category_override": "read"},
    )
    assert loosen.status_code == 400
    assert loosen.json()["code"] == "CATEGORY_LOOSENING"

    tighten = client.put(
        f"/api/v1/admin/tools/{tools[ECHO]['id']}",
        headers=ADMIN_HEADERS,
        json={"category_override": "external_write"},
    ).json()
    assert (tighten["declared_category"], tighten["category"]) == ("read", "external_write")

    # Takes effect on binding: the otherwise free echo now needs an approval — also in the setup.
    create_setup(client, "echobot", mode="tool_calling", mcp_servers=["fake-server"])
    fake_llm.plan_tool_calls([(ECHO, {"text": "x"})])
    answer = client.post("/api/v1/x/echobot", headers=API_HEADERS, json={"question": "x"}).json()
    assert "requires human approval" in answer["answer"]

    reset = client.put(
        f"/api/v1/admin/tools/{tools[ECHO]['id']}",
        headers=ADMIN_HEADERS,
        json={"category_override": None},
    ).json()
    assert reset["category"] == "read"


# --- Ereignis startet Agent ----------------------------------------------------------------------


def test_ereignis_regel_startet_einen_agenten(client):
    from app.autonomy.events import emit_event

    setup_fake_model(client)
    create_agent(client, "waechter")
    rules = "/api/v1/admin/event-rules"
    assert (
        client.post(
            rules, headers=ADMIN_HEADERS, json={"event": "x", "action": "run_agent"}
        ).json()["code"]
        == "MISSING_PARAM"
    )
    assert (
        client.post(rules, headers=ADMIN_HEADERS, json={"event": "x", "action": "boom"}).status_code
        == 400
    )
    rule = client.post(
        rules,
        headers=ADMIN_HEADERS,
        json={
            "event": "budget.warning",
            "action": "run_agent",
            "params": {"agent": "waechter", "question": "Prüfe das Budget."},
        },
    ).json()
    changed = client.put(
        f"{rules}/{rule['id']}",
        headers=ADMIN_HEADERS,
        json={"params": {"agent": "waechter", "question": "Sieh dir das Budget an."}},
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["params"]["question"] == "Sieh dir das Budget an."

    client.portal.call(emit_event, "budget.warning", {"scope": "global", "ratio": 0.9})
    time.sleep(0.2)  # the run starts in the background
    _wait_for(lambda: not _running())
    runs = _runs(client, "waechter")
    assert runs[0]["trigger"] == "event"
    assert "Sieh dir das Budget an." in runs[0]["question"]
    assert "budget.warning" in runs[0]["question"]
