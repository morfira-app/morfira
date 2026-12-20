"""ADR-087 — agent expansion: real token streaming,
adaptive iteration limit and context compression, approval rules, agents as members of a
council, agent chains."""

import json

import pytest

import app.gateway.execution_modes  # noqa: F401  (registers the built-in modes)
from app.agents import executor
from app.gateway.execution import execution_mode_names
from app.pluginkernel.contracts import ChatMessage
from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.fake_llm import FakeLlmProvider
from tests.test_agenten_steuerung import _runs
from tests.test_agents import _act_as_key, create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup
from tests.test_tool_calling import setup_mcp_server

ECHO = "mcp_fake-server_echo_tool"
WRITE = "mcp_fake-server_write_tool"
AGENTS = "/api/v1/admin/agents"
RULES = "/api/v1/admin/approval-rules"


def _set(client, key: str, value: str) -> None:
    response = client.put(
        f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value}
    )
    assert response.status_code == 200, response.text


def _stream(client, agent_id: str, question: str = "Hallo") -> list[dict]:
    events = []
    with client.stream(
        "POST",
        f"{AGENTS}/{agent_id}/run",
        headers=ADMIN_HEADERS,
        json={"question": question, "mode": "stream"},
    ) as response:
        for line in response.iter_lines():
            if line.startswith("data: "):
                events.append(json.loads(line[6:]))
    return events


def _run(client, agent_id: str, question: str = "x") -> dict:
    response = client.post(
        f"{AGENTS}/{agent_id}/run", headers=ADMIN_HEADERS, json={"question": question}
    )
    assert response.status_code == 200, response.text
    return response.json()


def _pending(client) -> list[dict]:
    return client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json()


# --- Token-Streaming ------------------------------------------------------------------------------


@pytest.fixture
def streamt(monkeypatch):
    """The fake behaves like LiteLLM: it also streams with tools."""
    monkeypatch.setattr(FakeLlmProvider, "streams_tool_calls", True)


def test_antwort_kommt_wort_fuer_wort_und_nur_einmal(client, streamt):
    setup_fake_model(client)
    fake_llm.stream_piece_size = 3
    agent = create_agent(client, "erzaehler")
    events = _stream(client, agent["id"], "Hallo Welt")
    tokens = [e["token"] for e in events if e["type"] == "token"]
    assert len(tokens) > 1
    assert "".join(tokens) == "echo: Hallo Welt"
    assert events[-1]["type"] == "done"
    assert events[-1]["answer"] == "echo: Hallo Welt"


def test_streaming_mit_werkzeugen_wenn_der_anbieter_es_kann(client, streamt):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "werker", tools=[{"tool": ECHO}])
    fake_llm.plan_tool_calls([(ECHO, {"text": "hallo"})])
    events = _stream(client, agent["id"])
    types = [e["type"] for e in events]
    assert "tool_call" in types
    tokens = "".join(e["token"] for e in events if e["type"] == "token")
    assert "mcp echo: hallo" in tokens
    assert types.index("tool_call") < types.index("token")


def test_ohne_faehigkeit_des_anbieters_kommt_die_antwort_am_stueck(client):
    setup_fake_model(client)
    fake_llm.stream_piece_size = 3
    agent = create_agent(client, "am-stueck")
    tokens = [e["token"] for e in _stream(client, agent["id"]) if e["type"] == "token"]
    assert tokens == ["echo: Hallo"]


def test_streaming_abschaltbar(client, streamt):
    setup_fake_model(client)
    _set(client, "agent_token_streaming", "false")
    agent = create_agent(client, "still")
    events = _stream(client, agent["id"])
    assert not [e for e in events if e["type"] == "token"]
    assert events[-1]["answer"] == "echo: Hallo"


def test_ausgabe_schema_wird_nicht_gestreamt(client, streamt):
    setup_fake_model(client)
    fake_llm.plan_replies('{"ok": true}')
    agent = create_agent(
        client,
        "strukturiert",
        output_schema={"type": "object", "properties": {"ok": {"type": "boolean"}}},
    )
    events = _stream(client, agent["id"])
    assert not [e for e in events if e["type"] == "token"]
    assert events[-1]["output_valid"] is True


def test_setup_strom_sendet_gestreamte_antwort_nicht_doppelt(client, streamt):
    setup_fake_model(client)
    fake_llm.stream_piece_size = 4
    create_agent(client, "kopf")
    create_setup(client, "kopf-setup", mode="agent", model=None, root_agent="kopf")
    events = []
    with client.stream(
        "POST",
        "/api/v1/x/kopf-setup",
        headers=API_HEADERS,
        json={"question": "Hallo Welt", "stream": True},
    ) as response:
        for line in response.iter_lines():
            if line.startswith("data: "):
                events.append(json.loads(line[6:]))
    tokens = "".join(e["token"] for e in events if e.get("type") == "token")
    assert tokens == "echo: Hallo Welt"


# --- Adaptive limit and compression ---------------------------------------------------------------


def test_neue_schritte_verlaengern_die_grenze(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "fleissig", tools=[{"tool": ECHO}], max_iterations=1)
    fake_llm.plan_tool_calls([(ECHO, {"text": "a"})], [(ECHO, {"text": "b"})])
    body = _run(client, agent["id"])
    assert body["finish_reason"] == "stop"
    assert [c["arguments"]["text"] for c in body["tool_calls"]] == ["a", "b"]


def test_ohne_verlaengerung_endet_der_lauf_an_der_grenze(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    _set(client, "agent_iteration_extension", "0")
    agent = create_agent(client, "knapp", tools=[{"tool": ECHO}], max_iterations=1)
    fake_llm.plan_tool_calls([(ECHO, {"text": "a"})], [(ECHO, {"text": "b"})])
    body = _run(client, agent["id"])
    assert body["finish_reason"] == "max_iterations"
    assert len(body["tool_calls"]) == 1


def test_wiederholte_aufrufe_beenden_den_lauf_frueh(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "kreisel", tools=[{"tool": ECHO}], max_iterations=10)
    same = [(ECHO, {"text": "nochmal"})]
    fake_llm.plan_tool_calls(same, same, same, same, same)
    body = _run(client, agent["id"])
    assert body["finish_reason"] == "loop_detected"
    assert len(body["tool_calls"]) == executor.LOOP_REPEAT_LIMIT - 1


class _Settings:
    def __init__(self, limit: int):
        self.limit = limit

    def get_int(self, key: str, default: int) -> int:
        return self.limit if key == "agent_context_max_chars" else default


def test_kompression_kuerzt_aeltere_werkzeug_ergebnisse(monkeypatch):
    monkeypatch.setattr(executor, "get_settings_service", lambda: _Settings(2000))
    messages = [
        ChatMessage(role="system", content="S" * 100),
        ChatMessage(role="user", content="Frage"),
        ChatMessage(role="tool", content="A" * 1500, tool_call_id="1"),
        ChatMessage(role="tool", content="B" * 1500, tool_call_id="2"),
    ]
    events: list[dict] = []
    shortened = executor.compress_context(messages, events.append, "x")
    assert shortened == 1
    assert messages[2].text_content().startswith("A" * executor.COMPRESSED_TOOL_CHARS)
    assert "[shortened: 1100 characters]" in messages[2].text_content()
    assert messages[3].text_content() == "B" * 1500  # the most recent result stays whole
    assert messages[2].tool_call_id == "1"
    assert events == [{"type": "compressed", "agent": "x", "messages": 1}]


def test_kompression_aus_oder_unter_der_grenze(monkeypatch):
    messages = [ChatMessage(role="tool", content="A" * 5000, tool_call_id="1")] * 2
    monkeypatch.setattr(executor, "get_settings_service", lambda: _Settings(0))
    assert executor.compress_context(list(messages), None, "x") == 0
    monkeypatch.setattr(executor, "get_settings_service", lambda: _Settings(100000))
    assert executor.compress_context(list(messages), None, "x") == 0


# --- Freigabe-Regeln ------------------------------------------------------------------------------


def _rule(client, **overrides) -> dict:
    body = {
        "name": "kleine-notizen",
        "agent": "notar",
        "tool": WRITE,
        "conditions": {"text": {"prefix": "ok"}},
        "max_per_day": 5,
        **overrides,
    }
    response = client.post(RULES, headers=ADMIN_HEADERS, json=body)
    assert response.status_code == 201, response.text
    return response.json()


def test_regel_gibt_passende_aktion_sofort_frei(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "notar", tools=[{"tool": WRITE}], responsible="admin:bob")
    _rule(client)
    fake_llm.plan_tool_calls([(WRITE, {"text": "ok-1"})])
    body = _run(client, agent["id"])
    assert "approval rule 'kleine-notizen'" in body["answer"]
    assert body["approvals"] == []
    assert _pending(client) == []
    done = client.get("/api/v1/approvals?status=executed", headers=ADMIN_HEADERS).json()
    assert [a["decided_by"] for a in done] == ["regel:kleine-notizen"]


def test_regel_greift_nicht_bei_anderen_argumenten(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "notar", tools=[{"tool": WRITE}], responsible="admin:bob")
    _rule(client)
    fake_llm.plan_tool_calls([(WRITE, {"text": "nein"})])
    _run(client, agent["id"])
    assert [a["action_type"] for a in _pending(client)] == [WRITE]


def test_regel_braucht_einen_verantwortlichen(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "notar", tools=[{"tool": WRITE}])
    _rule(client)
    fake_llm.plan_tool_calls([(WRITE, {"text": "ok-1"})])
    _run(client, agent["id"])
    assert len(_pending(client)) == 1


def test_tageshoechstzahl_begrenzt_die_regel(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "notar", tools=[{"tool": WRITE}], responsible="admin:bob")
    _rule(client, max_per_day=1)
    fake_llm.plan_tool_calls([(WRITE, {"text": "ok-1"})])
    _run(client, agent["id"])
    fake_llm.plan_tool_calls([(WRITE, {"text": "ok-2"})])
    _run(client, agent["id"])
    assert len(_pending(client)) == 1


def test_inaktive_regel_greift_nicht(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "notar", tools=[{"tool": WRITE}], responsible="admin:bob")
    rule = _rule(client)
    off = client.put(f"{RULES}/{rule['id']}", headers=ADMIN_HEADERS, json={"active": False})
    assert off.json()["active"] is False
    fake_llm.plan_tool_calls([(WRITE, {"text": "ok-1"})])
    _run(client, agent["id"])
    assert len(_pending(client)) == 1


@pytest.mark.parametrize(
    "conditions",
    [{"text": {"like": "x"}}, {"n": {"max": "viel"}}, {"x": {"in": "a"}}, {"x": "y"}],
)
def test_ungueltige_bedingungen_werden_abgewiesen(client, conditions):
    response = client.post(
        RULES,
        headers=ADMIN_HEADERS,
        json={"name": "r", "agent": "a", "tool": "t", "conditions": conditions},
    )
    assert response.status_code == 400
    assert response.json()["code"] == "INVALID_APPROVAL_RULE"


def test_regeln_ueber_die_bruecke(client):
    h = {**_act_as_key(client), "X-End-User": "anna", "X-Morfira-Usage": "apps"}
    created = client.post(
        "/v1/morfira/approval-rules",
        headers=h,
        json={"name": "r1", "agent": "a", "tool": "t", "conditions": {"n": {"max": 5}}},
    )
    assert created.status_code == 201, created.text
    assert created.json()["created_by"] == "morfira:anna"
    listed = client.get("/v1/morfira/approval-rules?agent=a", headers=h).json()
    assert [r["name"] for r in listed] == ["r1"]
    gone = client.delete(f"/v1/morfira/approval-rules/{created.json()['id']}", headers=h)
    assert gone.status_code == 204
    assert client.get("/v1/morfira/approval-rules", headers=API_HEADERS).status_code == 403


# --- Agents in the council
# --------------------------------------------------------------------------


def test_agent_als_mitglied_eines_gremiums(client):
    setup_fake_model(client)
    create_agent(client, "berater", profile_md="Du berätst.")
    config = {
        "processType": "parallel",
        "outputFormat": "raw",
        "members": [
            {"id": "agent", "label": "Berater", "agent": "berater"},
            {"id": "modell", "label": "Modell", "systemPrompt": "Du bist Modell."},
        ],
    }
    create_setup(client, "rat-mit-agent", mode="council", config=config)
    response = client.post(
        "/api/v1/x/rat-mit-agent", headers=API_HEADERS, json={"question": "Sollen wir?"}
    )
    assert response.status_code == 200, response.text
    turns = {t["memberId"]: t for t in response.json()["council"]["turns"]}
    assert turns["agent"]["model"] == "agent:berater"
    assert turns["agent"]["content"]
    [run] = _runs(client, "berater")
    assert run["trigger"] == "council"


def test_fehlender_agent_im_gremium_ist_ein_ausfall(client):
    setup_fake_model(client)
    config = {
        "processType": "parallel",
        "outputFormat": "raw",
        "members": [
            {"id": "geist", "agent": "gibt-es-nicht"},
            {"id": "modell", "systemPrompt": "Du bist Modell."},
        ],
    }
    create_setup(client, "rat-luecke", mode="council", config=config)
    body = client.post(
        "/api/v1/x/rat-luecke", headers=API_HEADERS, json={"question": "Sollen wir?"}
    ).json()
    assert body["council"]["failed"] == ["geist"]


# --- Agenten-Ketten -------------------------------------------------------------------------------


def test_kette_ist_ein_registrierter_modus():
    assert "agent_chain" in execution_mode_names()


def test_kette_reicht_das_ergebnis_weiter(client):
    setup_fake_model(client)
    create_agent(client, "recherche")
    create_agent(client, "schreiber")
    create_setup(
        client,
        "kette",
        mode="agent_chain",
        model=None,
        config={
            "chain": [
                {"agent": "recherche"},
                {"agent": "schreiber", "instruction": "Fasse zusammen."},
            ]
        },
    )
    fake_llm.plan_replies("Fakten A", "Zusammenfassung B")
    response = client.post("/api/v1/x/kette", headers=API_HEADERS, json={"question": "Thema?"})
    assert response.status_code == 200, response.text
    assert response.json()["answer"] == "Zusammenfassung B"
    last_user = [c for r, c in fake_llm.received["messages"] if r == "user"][-1]
    assert "Result of the previous station (recherche):\nFakten A" in last_user
    assert "Fasse zusammen." in last_user
    assert _runs(client, "recherche")[0]["trigger"] == "chain"
    assert _runs(client, "schreiber")[0]["trigger"] == "chain"


def test_kette_haelt_an_einer_wartenden_freigabe(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "vorbereiter", tools=[{"tool": WRITE}])
    create_agent(client, "nachfolger")
    create_setup(
        client,
        "kette-halt",
        mode="agent_chain",
        model=None,
        config={"chain": [{"agent": "vorbereiter"}, {"agent": "nachfolger"}]},
    )
    fake_llm.plan_tool_calls([(WRITE, {"text": "x"})])
    response = client.post("/api/v1/x/kette-halt", headers=API_HEADERS, json={"question": "Los"})
    assert response.status_code == 200, response.text
    assert response.json()["finish_reason"] == "chain_pending"
    assert _runs(client, "nachfolger") == []


def test_kette_ohne_stationen_ist_ein_fehler(client):
    setup_fake_model(client)
    create_setup(client, "leer", mode="agent_chain", model=None, config={"chain": []})
    response = client.post("/api/v1/x/leer", headers=API_HEADERS, json={"question": "Los"})
    assert response.status_code == 422
    assert response.json()["code"] == "CHAIN_CONFIG_INVALID"


def test_genehmigte_aktion_mit_autonomie_werkzeug_wird_ausgefuehrt(client):
    """Live finding ADR-087: the dispatcher gave the tool no gateways — every approved
    `create_task` action ended as `failed` ("Autonomy gateway is not available"), whether approved
    by hand or
    by rule."""
    setup_fake_model(client)
    agent = create_agent(
        client,
        "planer",
        tools=[{"tool": "create_task", "require_approval": True}],
        responsible="admin:bob",
    )
    _rule(client, agent="planer", tool="create_task", conditions={"title": {"prefix": "ok"}})
    fake_llm.plan_tool_calls([("create_task", {"title": "ok: per Regel"})])
    _run(client, agent["id"])
    fake_llm.plan_tool_calls([("create_task", {"title": "von Hand"})])
    _run(client, agent["id"])
    [pending] = _pending(client)
    client.post(f"/api/v1/approvals/{pending['id']}/approve", headers=ADMIN_HEADERS)
    assert client.post("/api/v1/approvals/dispatch", headers=ADMIN_HEADERS).json()["executed"] == 1
    assert client.get("/api/v1/approvals?status=failed", headers=ADMIN_HEADERS).json() == []
    titles = {t["title"] for t in client.get("/api/v1/tasks", headers=ADMIN_HEADERS).json()}
    assert titles == {"ok: per Regel", "von Hand"}


def test_ausgabe_schema_gilt_auch_an_der_grenze(client):
    """V4 finding (dunning run): if a run ended at `max_iterations`, the output schema was not
    required and not checked — a workflow got free text instead of data."""
    setup_fake_model(client)
    setup_mcp_server(client)
    _set(client, "agent_iteration_extension", "0")
    agent = create_agent(
        client,
        "grenzfall",
        tools=[{"tool": ECHO}],
        max_iterations=1,
        output_schema={
            "type": "object",
            "properties": {"ok": {"type": "boolean"}},
            "required": ["ok"],
        },
    )
    fake_llm.plan_tool_calls([(ECHO, {"text": "a"})], [(ECHO, {"text": "b"})])
    fake_llm.plan_replies("kein JSON", '{"ok": true}')
    body = _run(client, agent["id"])
    assert body["finish_reason"] == "max_iterations"
    assert body["output_valid"] is True
    assert json.loads(body["answer"]) == {"ok": True}
    assert "exclusively as JSON" in fake_llm.received["messages"][-3][1]


def test_agent_sieht_sein_ausgabe_schema(client):
    """V4 finding (dunning run): the schema was checked but never shown — the model guessed the
    shape
    ("mahner" instead of "mahnungen"), and the repair round named only the error."""
    setup_fake_model(client)
    schema = {
        "type": "object",
        "properties": {"mahnungen": {"type": "array"}},
        "required": ["mahnungen"],
    }
    agent = create_agent(client, "formtreu", output_schema=schema)
    fake_llm.plan_replies('{"mahner": []}', '{"mahnungen": []}')
    body = _run(client, agent["id"])
    assert body["output_valid"] is True
    assert '"mahnungen"' in fake_llm.received["system"]
    reparatur = [c for r, c in fake_llm.received["messages"] if r == "user"][-1]
    assert '"mahnungen"' in reparatur and "without a code block" in reparatur
