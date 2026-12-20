def test_metrics_exposition_format(client):
    response = client.get("/metrics")
    assert response.status_code == 200
    assert "text/plain" in response.headers["content-type"]
    body = response.text

    # Liveness + build info always present.
    assert "morfira_up 1" in body
    assert "morfira_database_up 1" in body
    assert "# TYPE morfira_database_up gauge" in body
    assert 'morfira_build_info{version="' in body

    # Cheap inventory/backlog gauges, each with HELP + TYPE. Fresh in-memory DB → 0 — except for the
    # active agents: the template `assistent` arrives active (ADR-094), the gardener inactive.
    for name, wert in (
        ("morfira_agents_active", 1),
        ("morfira_approvals_pending", 0),
        ("morfira_tasks_open", 0),
    ):
        assert f"# TYPE {name} gauge" in body
        assert f"{name} {wert}" in body


def test_metrics_is_unauthenticated(client):
    # Scraped from within the deployment like /health — no API key required.
    assert client.get("/metrics").status_code == 200
