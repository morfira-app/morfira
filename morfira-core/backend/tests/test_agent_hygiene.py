"""Registry hygiene: pure sprawl analysis (4 hint types) + endpoint over real agents/runs."""

from app.agents.hygiene import analyze
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

AGENTS = "/api/v1/admin/agents"


def test_analyze_flags_all_sprawl_hints():
    agents = [
        {"name": "leer", "profile_md": "", "routing_keywords": [], "active": True},
        {
            "name": "rechnungA",
            "profile_md": "Bearbeitet Rechnungen und Mahnungen sorgfältig",
            "routing_keywords": ["rechnung"],
            "active": True,
        },
        {
            "name": "rechnungB",
            "profile_md": "Bearbeitet Rechnungen und Mahnungen sorgfältig genau",
            "routing_keywords": ["rechnung"],
            "active": True,
        },
        {
            "name": "lager",
            "profile_md": "Verwaltet komplett andere Lagerbestände",
            "routing_keywords": ["lager"],
            "active": True,
        },
    ]
    run_counts = {"rechnungA": 5, "rechnungB": 3, "lager": 2}  # 'leer' has no runs

    out = analyze(agents, run_counts, overlap_threshold=0.4)
    issues = out["issues"]

    assert any(i["type"] == "no_profile" and i["agent"] == "leer" for i in issues)
    assert any(i["type"] == "unused" and i["agent"] == "leer" for i in issues)
    assert any(i["type"] == "keyword_collision" and i["keyword"] == "rechnung" for i in issues)
    assert any(
        i["type"] == "overlap" and set(i["agents"]) == {"rechnungA", "rechnungB"} for i in issues
    )


def test_analyze_ignores_inactive_and_clean_registry():
    agents = [
        {"name": "ok", "profile_md": "Klar definiert", "routing_keywords": [], "active": True}
    ]
    assert analyze(agents, {"ok": 1})["issues"] == []


def test_hygiene_endpoint_flags_unused_agent(client):
    setup_fake_model(client)
    create_agent(client, "benutzt", profile_md="Verarbeitet Zahlungen")
    create_agent(client, "ungenutzt", profile_md="Verwaltet Lagerbestände")
    create_setup(client, "us", mode="agent", model=None, root_agent="benutzt")
    client.post("/api/v1/x/us", headers=API_HEADERS, json={"question": "hi"})  # only 'benutzt' runs

    hygiene = client.get(f"{AGENTS}/hygiene", headers=ADMIN_HEADERS).json()
    unused = [i["agent"] for i in hygiene["issues"] if i["type"] == "unused"]
    assert "ungenutzt" in unused
    assert "benutzt" not in unused
