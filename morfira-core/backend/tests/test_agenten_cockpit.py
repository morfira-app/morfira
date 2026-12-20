"""ADR-113 — activity and figures of the agents for Morfira's cockpit: a run records how it ended,
runs across agents with a mandatory scope, figures per agent and never per person, the next due
run in the overview."""

import json
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path

from app.agents.run_values import RUN_STATUSES, RUN_TRIGGERS
from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import _act_as_key, create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_tool_calling import setup_mcp_server

B = "/v1/morfira"
ECHO = "mcp_fake-server_echo_tool"
WRITE = "mcp_fake-server_write_tool"
APP = Path(__file__).resolve().parents[1] / "app"


def _bridge(client, user: str = "anna") -> dict[str, str]:
    return {**_act_as_key(client), "X-End-User": user, "X-Morfira-Usage": "apps"}


def _run(client, agent: str, user: str = "anna", question: str = "x") -> dict:
    response = client.post(
        f"{B}/agents/{agent}/run", headers=_bridge(client, user), json={"question": question}
    )
    assert response.status_code == 200, response.text
    return response.json()


def _admin_run(client, run_id: str) -> dict:
    return client.get(f"/api/v1/admin/runs/{run_id}", headers=ADMIN_HEADERS).json()


# --- A run records how it ended ---------------------------------------------------------------


def test_run_records_finish_reason_schema_match_and_tool_calls(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(
        client,
        "pruefer",
        tools=[{"tool": ECHO}],
        output_schema={
            "type": "object",
            "properties": {"ok": {"type": "boolean"}},
            "required": ["ok"],
        },
    )
    fake_llm.plan_tool_calls([(ECHO, {"text": "a"})])
    fake_llm.plan_replies('{"ok": true}')
    run = _admin_run(client, _run(client, "pruefer")["run_id"])
    assert run["status"] == "ok"
    assert run["finish_reason"] == "stop"
    assert run["output_valid"] is True
    assert run["tool_calls"] == 1


def test_run_without_tools_and_without_schema(client):
    setup_fake_model(client)
    create_agent(client, "plauderer")
    run = _admin_run(client, _run(client, "plauderer")["run_id"])
    assert run["tool_calls"] == 0
    assert run["output_valid"] is None  # no schema: nothing to match


def test_missed_schema_is_kept_not_only_returned(client):
    setup_fake_model(client)
    create_agent(
        client,
        "daneben",
        output_schema={
            "type": "object",
            "properties": {"ok": {"type": "boolean"}},
            "required": ["ok"],
        },
    )
    fake_llm.plan_replies("kein JSON", "immer noch keins")
    result = _run(client, "daneben")
    assert result["output_valid"] is False
    assert _admin_run(client, result["run_id"])["output_valid"] is False


def test_parent_counts_the_tools_of_its_subagent(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "leitung")
    create_agent(
        client, "fach", parent="leitung", tools=[{"tool": ECHO}], routing_keywords=["rechnung"]
    )
    fake_llm.plan_tool_calls([(ECHO, {"text": "a"})], [(ECHO, {"text": "b"})])
    result = _run(client, "leitung", question="Rechnung 7 bitte")
    assert result["agent_path"] == ["leitung", "fach"]
    runs = client.get(
        f"{B}/agent-activity?all_agents=true&include_subagents=true", headers=_bridge(client)
    ).json()["items"]
    assert {r["agent"]: r["tool_calls"] for r in runs} == {"leitung": 2, "fach": 2}


def test_value_sets_name_every_trigger_and_status_in_the_code():
    """Finding B3: the comment at the model named three triggers while nine were in use. Every
    literal that the code books must be in the set — otherwise a figure silently misses rows."""
    pattern = re.compile(r"""trigger(?:: str)? ?= ?"([a-z_]+)"|TRIGGER_[A-Z_]+ = "([a-z_]+)\"""")
    found: set[str] = set()
    for path in APP.rglob("*.py"):
        if path.parts[-2] == "maintenance":  # `cleanup.py`: the trigger of a cleanup job, no run
            continue
        if path.name == "admin_operations.py":  # likewise: a cleanup started by hand
            continue
        for match in pattern.finditer(path.read_text(encoding="utf-8")):
            found.add(match.group(1) or match.group(2))
    assert found, "the pattern no longer finds any trigger literal"
    assert found <= set(RUN_TRIGGERS), sorted(found - set(RUN_TRIGGERS))
    executor = (APP / "agents" / "executor.py").read_text(encoding="utf-8")
    booked = set(re.findall(r'status="([a-z]+)"', executor)) | {"ok", "error"}
    assert booked <= set(RUN_STATUSES)


# --- Activity ---------------------------------------------------------------------------------


def test_activity_only_for_morfiras_server(client):
    response = client.get(f"{B}/agent-activity?all_agents=true", headers=API_HEADERS)
    assert response.status_code == 403
    assert response.json()["code"] == "AGENT_BRIDGE_FORBIDDEN"


def test_activity_and_metrics_fail_closed_without_a_scope(client):
    h = _bridge(client)
    for path in ("agent-activity", "agent-metrics"):
        response = client.get(f"{B}/{path}", headers=h)
        assert response.status_code == 400, path
        assert response.json()["code"] == "SCOPE_REQUIRED"
    assert client.get(f"{B}/agent-activity?all_agents=true&status=kaputt", headers=h).json()[
        "code"
    ] == ("INVALID_FILTER")


def test_activity_shows_a_person_what_she_oversees(client):
    setup_fake_model(client)
    create_agent(client, "mahnwesen", app_slug="dach", responsible="anna")
    create_agent(client, "bestellung", app_slug="laden", responsible="carla")
    create_agent(client, "frei")
    _run(client, "mahnwesen", "bernd")  # anna is responsible
    _run(client, "bestellung", "anna")  # anna started it
    _run(client, "bestellung", "bernd")  # neither
    _run(client, "frei", "bernd")  # neither
    h = _bridge(client, "anna")

    def seen(query: str) -> list[tuple[str, str]]:
        body = client.get(f"{B}/agent-activity?{query}", headers=h).json()
        assert body["total"] == len(body["items"])
        return sorted((r["agent"], r["started_by"]) for r in body["items"])

    assert seen("visible_to=anna") == [("bestellung", "anna"), ("mahnwesen", "bernd")]
    # She manages the app `laden`: every run of its agents, also those of others.
    assert seen("visible_to=anna&visible_app=laden") == [
        ("bestellung", "anna"),
        ("bestellung", "bernd"),
        ("mahnwesen", "bernd"),
    ]
    assert len(seen("all_agents=true")) == 4
    assert seen("all_agents=true&app=dach") == [("mahnwesen", "bernd")]
    assert seen("visible_to=anna&agent=bestellung") == [("bestellung", "anna")]


def test_activity_pages_filters_and_can_leave_out_content(client):
    setup_fake_model(client)
    create_agent(client, "viel")
    for i in range(5):
        _run(client, "viel", question=f"Frage {i}")
    h = _bridge(client)
    page = client.get(f"{B}/agent-activity?agent=viel&limit=2&offset=2", headers=h).json()
    assert page["total"] == 5
    assert len(page["items"]) == 2
    assert page["items"][0]["question"].startswith("Frage")
    bare = client.get(f"{B}/agent-activity?agent=viel&include_content=false", headers=h).json()
    assert {(r["question"], r["answer"]) for r in bare["items"]} == {(None, None)}
    past = (datetime.now(UTC) - timedelta(days=2)).isoformat()
    older = client.get(
        f"{B}/agent-activity", headers=h, params={"agent": "viel", "until": past}
    ).json()
    assert older["total"] == 0
    assert client.get(f"{B}/agent-activity?agent=viel&status=error", headers=h).json()["total"] == 0


def test_activity_names_the_approvals_of_a_run(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "schreiber", tools=[{"tool": WRITE}], responsible="anna")
    fake_llm.plan_tool_calls([(WRITE, {"text": "x"})])
    result = _run(client, "schreiber")
    [row] = client.get(f"{B}/agent-activity?agent=schreiber", headers=_bridge(client)).json()[
        "items"
    ]
    assert row["id"] == result["run_id"]
    assert row["approvals"] == {"pending": 1}


def _personal(client, owner: str) -> str:
    name = f"assistent-{owner}"
    created = client.post(
        f"{B}/agents/vorlage/personal",
        headers=_bridge(client, owner),
        json={"name": name, "owner": owner},
    )
    assert created.status_code == 201, created.text
    return name


def test_personal_agent_appears_only_for_its_owner(client):
    setup_fake_model(client)
    create_agent(client, "vorlage", is_template=True)
    create_agent(client, "fach")
    mine = _personal(client, "anna")
    _run(client, mine, "anna")
    _run(client, "fach", "anna")

    def agents_in(path: str, user: str) -> set[str]:
        body = client.get(f"{B}/{path}", headers=_bridge(client, user)).json()
        return {r["agent"] for r in body.get("items", body.get("agents", []))}

    # An instance admin sees the fleet — not the assistant of a colleague.
    assert agents_in("agent-activity?all_agents=true", "chef") == {"fach"}
    fleet = agents_in("agent-metrics?all_agents=true", "chef")
    assert mine not in fleet
    assert "vorlage" not in fleet  # a template is a pattern, not a worker
    assert agents_in("agent-metrics?agent=vorlage", "chef") == {"vorlage"}
    assert agents_in(f"agent-metrics?agent={mine}", "chef") == set()
    # Its owner sees it.
    assert agents_in("agent-activity?visible_to=anna", "anna") == {"fach", mine}
    assert agents_in(f"agent-metrics?agent={mine}", "anna") == {mine}


# --- Figures ----------------------------------------------------------------------------------


def test_metrics_per_agent(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(
        client,
        "mahnwesen",
        app_slug="dach",
        responsible="anna",
        tools=[{"tool": ECHO}, {"tool": WRITE}],
        max_tokens_per_day=100000,
        output_schema={
            "type": "object",
            "properties": {"ok": {"type": "boolean"}},
            "required": ["ok"],
        },
    )
    create_agent(client, "ruht", app_slug="dach")
    fake_llm.plan_tool_calls([(ECHO, {"text": "a"})])
    fake_llm.plan_replies('{"ok": true}')
    _run(client, "mahnwesen", "bernd")
    fake_llm.plan_replies("kein JSON", "auch keins")
    _run(client, "mahnwesen", "carla")
    fake_llm.plan_tool_calls([(WRITE, {"text": "x"})])
    fake_llm.plan_replies('{"ok": false}')
    _run(client, "mahnwesen", "bernd")
    h = _bridge(client, "anna")
    [pending] = client.get(f"{B}/approvals", headers=h).json()
    client.post(f"{B}/approvals/{pending['id']}/decide", headers=h, json={"approve": False})

    body = client.get(f"{B}/agent-metrics?agent=mahnwesen&agent=ruht", headers=h).json()
    figures = {a["agent"]: a for a in body["agents"]}
    assert set(figures) == {"mahnwesen", "ruht"}  # also the agent that did not run
    m = figures["mahnwesen"]
    assert m["runs"] == 3
    assert m["by_status"] == {"ok": 3, "error": 0, "cancelled": 0}
    assert m["by_trigger"] == {"morfira": 3}
    assert m["error_rate"] == 0
    assert (m["output_checked"], m["output_valid"]) == (3, 2)
    assert (m["runs_tool_calls_known"], m["runs_without_tools"]) == (3, 1)
    assert m["finish_reasons"]["stop"] >= 1
    assert {t["tool"]: t["calls"] for t in m["tools"]} == {ECHO: 1, WRITE: 1}
    assert m["approvals"]["total"] == 1
    assert m["approvals"]["by_status"] == {"rejected": 1}
    assert m["approvals"]["by_rule"] == 0
    assert m["approvals"]["avg_decision_seconds"] is not None
    assert m["interventions"] == {"cancelled": 0, "rejected": 1, "rate": round(1 / 3, 3)}
    assert m["budget"]["max_tokens_per_day"] == 100000
    assert m["budget"]["tokens_today"] == m["tokens_in"] + m["tokens_out"] > 0
    assert m["last_run"]["status"] == "ok"
    newest = client.get(f"{B}/agent-activity?agent=mahnwesen&limit=1", headers=h).json()
    assert m["last_run"]["id"] == newest["items"][0]["id"]
    assert figures["ruht"]["runs"] == 0
    assert figures["ruht"]["last_run"] is None
    assert figures["ruht"]["error_rate"] is None
    assert body["totals"]["runs"] == 3
    assert body["totals"]["agents"] == 2
    assert body["statuses"] == list(RUN_STATUSES)
    assert body["triggers"] == list(RUN_TRIGGERS)
    [day] = body["timeline"]
    assert day["runs"] == 3
    assert day["day"] == datetime.now(UTC).date().isoformat()


def test_metrics_never_name_who_started_a_run(client):
    """Decision E5: figures are per agent. Nobody's name may reach an evaluation — the responsible
    person is the holder of a role and stands in the overview anyway."""
    setup_fake_model(client)
    create_agent(client, "fach", responsible="anna")
    _run(client, "fach", "bernd-der-starter")
    text = json.dumps(
        client.get(f"{B}/agent-metrics?all_agents=true", headers=_bridge(client)).json()
    )
    assert "bernd-der-starter" not in text
    assert "started_by" not in text


def test_metrics_count_approvals_given_by_a_rule(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "notar", tools=[{"tool": WRITE}], responsible="anna")
    rule = client.post(
        "/api/v1/admin/approval-rules",
        headers=ADMIN_HEADERS,
        json={
            "name": "kleine-notizen",
            "agent": "notar",
            "tool": WRITE,
            "conditions": {"text": {"prefix": "ok"}},
            "max_per_day": 5,
        },
    )
    assert rule.status_code == 201, rule.text
    fake_llm.plan_tool_calls([(WRITE, {"text": "ok-1"})])
    _run(client, "notar")
    [m] = client.get(f"{B}/agent-metrics?agent=notar", headers=_bridge(client)).json()["agents"]
    assert m["approvals"]["by_rule"] == 1
    # A rule is no human decision: it does not enter the time people take to decide.
    assert m["approvals"]["avg_decision_seconds"] is None
    assert m["interventions"]["rate"] == 0


def test_cost_at_the_price_of_the_model_and_unknown_is_not_zero(client):
    setup_fake_model(client, name="mit-preis", cost_per_1k_in=1.0, cost_per_1k_out=2.0)
    setup_fake_model(client, name="ohne-preis")
    create_agent(client, "teuer", model="mit-preis")
    create_agent(client, "unbekannt", model="ohne-preis")
    _run(client, "teuer")
    _run(client, "unbekannt")
    body = client.get(
        f"{B}/agent-metrics?agent=teuer&agent=unbekannt", headers=_bridge(client)
    ).json()
    figures = {a["agent"]: a for a in body["agents"]}
    teuer = figures["teuer"]
    assert teuer["cost"] == round(teuer["tokens_in"] / 1000 + teuer["tokens_out"] / 1000 * 2, 6)
    assert teuer["cost"] > 0
    assert figures["unbekannt"]["cost"] is None
    assert body["totals"]["cost"] == teuer["cost"]
    assert body["totals"]["cost_unknown"] == 1
    assert body["totals"]["currency"] == "EUR"


def test_delegated_runs_are_not_counted_as_asked(client):
    setup_fake_model(client)
    create_agent(client, "leitung")
    create_agent(client, "fach", parent="leitung", routing_keywords=["rechnung"])
    _run(client, "leitung", question="Rechnung 7 bitte")
    agents = client.get(f"{B}/agent-metrics?all_agents=true", headers=_bridge(client)).json()
    figures = {a["agent"]: a for a in agents["agents"]}
    assert (figures["leitung"]["runs"], figures["leitung"]["delegated_runs"]) == (1, 0)
    assert (figures["fach"]["runs"], figures["fach"]["delegated_runs"]) == (0, 1)
    assert agents["totals"]["runs"] == 1
    # It was never asked itself, but it has run: its last run is the delegated one.
    assert figures["fach"]["last_run"]["trigger"] == "subagent"
    assert figures["leitung"]["last_run"]["trigger"] == "morfira"


def test_last_run_is_the_first_row_of_the_activity_also_within_one_instant(client):
    """SQLite books with a resolution of one second: several runs share `created_at`. The figures
    and the activity list must then still name the same run as the latest (found in CI)."""
    setup_fake_model(client)
    create_agent(client, "schnell")
    for _ in range(6):
        _run(client, "schnell")
    h = _bridge(client)
    [m] = client.get(f"{B}/agent-metrics?agent=schnell", headers=h).json()["agents"]
    newest = client.get(f"{B}/agent-activity?agent=schnell&limit=1", headers=h).json()
    assert m["last_run"]["id"] == newest["items"][0]["id"]


# --- What happens by itself -------------------------------------------------------------------


def test_overview_names_the_next_due_run_only_where_one_would_start(client):
    setup_fake_model(client)
    create_agent(
        client, "woechentlich", heartbeat_cron="0 7 * * 1", heartbeat_enabled=True, responsible="a"
    )
    create_agent(client, "aus", heartbeat_cron="0 7 * * 1")
    create_agent(
        client,
        "pausiert",
        heartbeat_cron="0 7 * * 1",
        heartbeat_enabled=True,
        responsible="a",
        paused=True,
    )
    h = _bridge(client)

    def overview() -> dict[str, dict]:
        return {a["name"]: a for a in client.get(f"{B}/agents", headers=h).json()["agents"]}

    agents = overview()
    # Never run: due at the next slot after switching on (ADR-115), not at once.
    assert agents["woechentlich"]["last_heartbeat_at"] is None
    due = datetime.fromisoformat(agents["woechentlich"]["next_run_at"])
    assert timedelta(0) < due - datetime.now(UTC) <= timedelta(days=7)
    assert (due.weekday(), due.hour) == (0, 7)
    assert agents["aus"]["next_run_at"] is None
    assert agents["pausiert"]["next_run_at"] is None

    ran = client.post("/api/v1/admin/heartbeat/woechentlich/run", headers=ADMIN_HEADERS)
    assert ran.status_code == 200, ran.text
    agents = overview()
    last = datetime.fromisoformat(agents["woechentlich"]["last_heartbeat_at"])
    due = datetime.fromisoformat(agents["woechentlich"]["next_run_at"])
    assert timedelta(0) < due - last <= timedelta(days=7)
    assert due.weekday() == 0

    client.post(f"{B}/agents-control/emergency-stop", headers=h)
    assert overview()["woechentlich"]["next_run_at"] is None


def test_queue_names_what_is_waiting_at_each_agent(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "sachbearbeiter", tools=[{"tool": WRITE}], responsible="anna")
    create_agent(client, "frei")
    create_agent(client, "vorlage", is_template=True)
    h = _bridge(client)
    assert client.get(f"{B}/agent-queue", headers=h).json()["code"] == "SCOPE_REQUIRED"

    for title in ("Erste Aufgabe", "Zweite Aufgabe"):
        made = client.post(
            "/api/v1/tasks",
            headers=ADMIN_HEADERS,
            json={"title": title, "body": "geheimer Inhalt", "assigned_to": "sachbearbeiter"},
        )
        assert made.status_code == 201, made.text
    sent = client.post(
        "/api/v1/messages",
        headers=ADMIN_HEADERS,
        json={"recipient": "sachbearbeiter", "subject": "Hinweis", "body": "geheimer Inhalt"},
    )
    assert sent.status_code == 201, sent.text
    fake_llm.plan_tool_calls([(WRITE, {"text": "x"})])
    _run(client, "sachbearbeiter")

    body = client.get(f"{B}/agent-queue?all_agents=true", headers=h).json()
    queue = {a["agent"]: a for a in body["agents"]}
    assert "vorlage" not in queue
    waiting = queue["sachbearbeiter"]
    assert waiting["tasks_open"] == 2
    # The oldest open one, as the cycle takes it (both may share a second here).
    assert waiting["next_task"]["title"] in {"Erste Aufgabe", "Zweite Aufgabe"}
    assert waiting["messages_unread"] == 1
    assert waiting["approvals_pending"] == 1
    assert waiting["running"] == []
    assert queue["frei"] == {
        "agent": "frei",
        "tasks_open": 0,
        "tasks_in_progress": 0,
        "next_task": None,
        "messages_unread": 0,
        "approvals_pending": 0,
        "questions_open": 0,  # ADR-117
        "running": [],
    }
    # An overview: titles and counts, never the body of a task or message.
    assert "geheimer Inhalt" not in json.dumps(body)
    only = client.get(f"{B}/agent-queue?agent=frei", headers=h).json()
    assert [a["agent"] for a in only["agents"]] == ["frei"]


def test_queue_of_a_personal_agent_only_for_its_owner(client):
    setup_fake_model(client)
    create_agent(client, "vorlage", is_template=True)
    mine = _personal(client, "anna")

    def queued(user: str, query: str) -> list[str]:
        body = client.get(f"{B}/agent-queue?{query}", headers=_bridge(client, user)).json()
        return [a["agent"] for a in body["agents"]]

    assert mine not in queued("chef", "all_agents=true")
    assert queued("chef", f"agent={mine}") == []
    assert queued("anna", f"agent={mine}") == [mine]
