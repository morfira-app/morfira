"""Governance telemetry: pure aggregation (metrics/handoffs/alerts) + endpoint over real runs."""

from app.agents.telemetry import aggregate
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

AGENTS = "/api/v1/admin/agents"


def test_aggregate_metrics_handoffs_and_alerts():
    runs = [
        {
            "agent": "A",
            "status": "ok",
            "trigger": "chat",
            "tokens_in": 10,
            "tokens_out": 5,
            "duration_ms": 100,
            "agent_path": ["A", "B"],
        },
        {
            "agent": "B",
            "status": "ok",
            "trigger": "subagent",
            "tokens_in": 2,
            "tokens_out": 1,
            "duration_ms": 50,
            "agent_path": ["A", "B"],
        },
        {
            "agent": "A",
            "status": "error",
            "trigger": "chat",
            "tokens_in": 0,
            "tokens_out": 0,
            "duration_ms": 20,
            "agent_path": ["A"],
        },
    ]
    out = aggregate(runs, error_rate_threshold=0.4, min_runs=2)

    a = next(x for x in out["agents"] if x["agent"] == "A")
    assert a["runs"] == 2 and a["errors"] == 1 and a["error_rate"] == 0.5
    assert a["by_trigger"] == {"chat": 2}
    assert a["tokens_in"] == 10

    # Handoff A->B counted once (only the non-subagent root run carries the chain).
    assert {"from": "A", "to": "B", "count": 1} in out["handoffs"]
    # A breaches: error_rate 0.5 > 0.4 with runs 2 >= 2.
    assert any(al["agent"] == "A" and al["type"] == "high_error_rate" for al in out["alerts"])


def test_aggregate_no_alert_below_min_runs():
    runs = [{"agent": "X", "status": "error", "trigger": "chat", "agent_path": ["X"]}]
    assert aggregate(runs, error_rate_threshold=0.1, min_runs=5)["alerts"] == []


def test_telemetry_endpoint_aggregates_real_runs(client):
    setup_fake_model(client)
    create_agent(client, "solo")
    create_setup(client, "s", mode="agent", model=None, root_agent="solo")
    for _ in range(2):
        client.post("/api/v1/x/s", headers=API_HEADERS, json={"question": "hi"})

    tel = client.get(f"{AGENTS}/telemetry", headers=ADMIN_HEADERS).json()
    solo = next(a for a in tel["agents"] if a["agent"] == "solo")
    assert solo["runs"] == 2
    assert solo["error_rate"] == 0.0
    assert tel["handoffs"] == []  # no sub-agents involved
