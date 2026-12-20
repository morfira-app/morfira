"""ACE Reflector→Curator: reflect on runs → inactive playbook draft → human-applied (versioned)."""

from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

AGENTS = "/api/v1/admin/agents"


def test_reflect_curates_suggestion_then_apply(client):
    setup_fake_model(client)
    agent = create_agent(client, "berater", playbook_md="Sei hilfreich.")
    create_setup(client, "ber", mode="agent", model=None, root_agent="berater")

    # A run to reflect on.
    run = client.post("/api/v1/x/ber", headers=API_HEADERS, json={"question": "hallo"})
    assert run.status_code == 200, run.text

    res = client.post(f"{AGENTS}/{agent['id']}/reflect", headers=ADMIN_HEADERS).json()
    assert res["runs_considered"] == 1
    assert res["suggestion"]  # a non-empty curated draft

    # Suggestion is stored as an inactive draft; the live playbook is untouched.
    fetched = next(
        a for a in client.get(AGENTS, headers=ADMIN_HEADERS).json() if a["name"] == "berater"
    )
    assert fetched["playbook_suggestion"] == res["suggestion"]
    assert fetched["playbook_md"] == "Sei hilfreich."

    # Human applies it → becomes the live playbook, suggestion cleared, auto-versioned.
    applied = client.post(f"{AGENTS}/{agent['id']}/apply-suggestion", headers=ADMIN_HEADERS).json()
    assert applied["playbook_md"] == res["suggestion"]
    assert applied["playbook_suggestion"] is None
    assert len(client.get(f"{AGENTS}/{agent['id']}/versions", headers=ADMIN_HEADERS).json()) >= 1


def test_reflect_without_runs_makes_no_suggestion(client):
    setup_fake_model(client)
    agent = create_agent(client, "neuling")
    res = client.post(f"{AGENTS}/{agent['id']}/reflect", headers=ADMIN_HEADERS).json()
    assert res["runs_considered"] == 0
    assert res["suggestion"] is None


def test_apply_without_suggestion_is_rejected(client):
    setup_fake_model(client)
    agent = create_agent(client, "leer")
    res = client.post(f"{AGENTS}/{agent['id']}/apply-suggestion", headers=ADMIN_HEADERS)
    assert res.status_code == 409
