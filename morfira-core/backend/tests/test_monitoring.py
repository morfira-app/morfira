"""Admin monitoring endpoints (stats, runs, logs) for the frontend."""

import asyncio
import json

from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup


def test_stats_counts(client):
    setup_fake_model(client)
    create_agent(client, "statistiker")
    create_setup(client, "stat-setup", mode="agent", model=None, root_agent="statistiker")
    client.post("/api/v1/x/stat-setup", headers=API_HEADERS, json={"question": "hi"})

    stats = client.get("/api/v1/admin/stats", headers=ADMIN_HEADERS).json()
    # Three: the one created here plus the shipped templates — gardener (ADR-025) and assistant
    # (ADR-094). The tile counts what exists — inactive or not; the operator should see what
    # is available.
    assert stats["agents"] == 3
    assert stats["setups"] == 1
    assert stats["models"] == 1
    assert stats["agent_runs_24h"] == 1
    assert stats["requests_24h"] >= 1
    assert stats["pending_approvals"] == 0


def test_runs_listing(client):
    setup_fake_model(client)
    create_agent(client, "laeufer")
    create_setup(client, "run-setup", mode="agent", model=None, root_agent="laeufer")
    fake_llm.plan_tool_calls([("memory", {"action": "save", "content": "Notiz eins"})])
    client.post("/api/v1/x/run-setup", headers=API_HEADERS, json={"question": "merken"})

    runs = client.get("/api/v1/admin/runs", headers=ADMIN_HEADERS).json()
    assert runs[0]["agent"] == "laeufer"
    assert runs[0]["status"] == "ok"
    assert runs[0]["agent_path"] == ["laeufer"]
    assert runs[0]["tokens_in"] > 0


def test_runs_page_slice_and_total(client):
    setup_fake_model(client)
    create_agent(client, "pager")
    create_setup(client, "page-setup", mode="agent", model=None, root_agent="pager")
    for _ in range(3):
        client.post("/api/v1/x/page-setup", headers=API_HEADERS, json={"question": "hi"})

    first = client.get("/api/v1/admin/runs/page?limit=2&offset=0", headers=ADMIN_HEADERS).json()
    assert first["total"] == 3
    assert len(first["items"]) == 2
    assert first["items"][0]["agent"] == "pager"

    second = client.get("/api/v1/admin/runs/page?limit=2&offset=2", headers=ADMIN_HEADERS).json()
    assert second["total"] == 3
    assert len(second["items"]) == 1  # the remainder


def test_logs_endpoint(client):
    logs = client.get("/api/v1/admin/logs", headers=ADMIN_HEADERS)
    assert logs.status_code == 200
    assert isinstance(logs.json(), list)


def test_stats_has_cost_and_tool_fields(client):
    stats = client.get("/api/v1/admin/stats", headers=ADMIN_HEADERS).json()
    for key in ("cost_24h", "tool_calls_24h", "failed_tool_calls_24h"):
        assert key in stats


def test_timeseries_shape(client):
    setup_fake_model(client)
    create_agent(client, "ts-agent")
    create_setup(client, "ts-setup", mode="agent", model=None, root_agent="ts-agent")
    client.post("/api/v1/x/ts-setup", headers=API_HEADERS, json={"question": "hi"})

    res = client.get("/api/v1/admin/timeseries?window=24h", headers=ADMIN_HEADERS).json()
    assert res["window"] == "24h"
    assert res["bucket_seconds"] == 3600
    assert isinstance(res["series"], list) and res["series"]
    point = res["series"][-1]
    assert {"bucket", "requests", "errors", "tokens_in", "tokens_out", "cost"} <= point.keys()


def test_tool_and_route_and_cost_and_autonomy_and_health(client):
    setup_fake_model(client)
    for endpoint in ("tool-stats", "routes", "autonomy", "health", "cost"):
        res = client.get(f"/api/v1/admin/{endpoint}?window=24h", headers=ADMIN_HEADERS)
        assert res.status_code == 200
    cost = client.get("/api/v1/admin/cost?window=24h", headers=ADMIN_HEADERS).json()
    assert {"total_cost", "by_model", "by_agent"} <= cost.keys()
    health = client.get("/api/v1/admin/health", headers=ADMIN_HEADERS).json()
    assert health["status"] in ("ok", "degraded", "down")
    assert health["db_ok"] is True


def test_tool_stats_is_not_the_tool_catalog(client):
    """Two endpoints, two answers — the catalog has the path ``/tools`` to itself.

    Until 2026-09-17 the statistics sat on the same path and lost: FastAPI takes the route
    included first, and that is the catalog. The test therefore checks the **shape** of both
    responses, not just the status — that is exactly where it had slipped past.
    """
    setup_fake_model(client)
    katalog = client.get("/api/v1/admin/tools", headers=ADMIN_HEADERS)
    assert katalog.status_code == 200
    assert all({"name", "kind", "active"} <= row.keys() for row in katalog.json())

    stats = client.get("/api/v1/admin/tool-stats?window=24h", headers=ADMIN_HEADERS)
    assert stats.status_code == 200
    assert all({"tool_name", "calls", "errors"} <= row.keys() for row in stats.json())


def test_run_detail_drilldown(client):
    setup_fake_model(client)
    create_agent(client, "detail-agent")
    create_setup(client, "detail-setup", mode="agent", model=None, root_agent="detail-agent")
    client.post("/api/v1/x/detail-setup", headers=API_HEADERS, json={"question": "hi"})

    run_id = client.get("/api/v1/admin/runs", headers=ADMIN_HEADERS).json()[0]["id"]
    detail = client.get(f"/api/v1/admin/runs/{run_id}", headers=ADMIN_HEADERS).json()
    assert detail["id"] == run_id
    assert isinstance(detail["tools"], list)

    missing = client.get(
        "/api/v1/admin/runs/00000000-0000-0000-0000-000000000000", headers=ADMIN_HEADERS
    )
    assert missing.status_code == 404


def test_runs_filter_by_status(client):
    setup_fake_model(client)
    create_agent(client, "filter-agent")
    create_setup(client, "filter-setup", mode="agent", model=None, root_agent="filter-agent")
    client.post("/api/v1/x/filter-setup", headers=API_HEADERS, json={"question": "hi"})

    ok = client.get("/api/v1/admin/runs?status=ok", headers=ADMIN_HEADERS).json()
    assert all(r["status"] == "ok" for r in ok)
    none = client.get("/api/v1/admin/runs?status=error", headers=ADMIN_HEADERS).json()
    assert none == []


def test_feedback_submit_and_summary(client):
    submit = client.post(
        "/api/v1/feedback",
        headers=API_HEADERS,
        json={"message_id": "m1", "rating": 1, "category": "accuracy", "comment": "Top"},
    )
    assert submit.status_code == 201
    client.post(
        "/api/v1/feedback",
        headers=API_HEADERS,
        json={"message_id": "m2", "rating": -1, "category": "accuracy"},
    )

    summary = client.get("/api/v1/admin/feedback?window=24h", headers=ADMIN_HEADERS).json()
    assert summary["total"] == 2
    assert summary["positive"] == 1
    assert summary["negative"] == 1
    assert summary["by_category"]["accuracy"] == 2
    assert summary["recent_comments"][0]["comment"] == "Top"


def test_feedback_rejects_zero_rating(client):
    res = client.post(
        "/api/v1/feedback", headers=API_HEADERS, json={"message_id": "m1", "rating": 0}
    )
    assert res.status_code == 422


def test_csv_export(client):
    res = client.get("/api/v1/admin/runs.csv", headers=ADMIN_HEADERS)
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/csv")
    assert "agent" in res.text.splitlines()[0]


def test_live_stream_yields_event(client):
    """Drive the SSE generator directly (TestClient would hang on the infinite
    stream); assert the first server-pushed event is valid SSE JSON."""
    from app.api.routes.admin_monitoring import live_stream

    async def first_event() -> str:
        response = await live_stream(interval=1.0)
        async for chunk in response.body_iterator:
            await response.body_iterator.aclose()
            return chunk if isinstance(chunk, str) else chunk.decode()
        raise AssertionError("no event emitted")

    raw = asyncio.run(first_event())
    assert raw.startswith("data: ")
    payload = json.loads(raw[len("data: ") :])
    assert "logs" in payload and "runs" in payload
