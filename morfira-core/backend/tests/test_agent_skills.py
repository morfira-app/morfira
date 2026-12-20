"""In-conversation agent skill authoring: an agent saves a reusable skill DRAFT (inactive)."""

import tests.fake_llm as fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

SKILLS = "/api/v1/admin/skills"


def _enable(client) -> None:
    res = client.put(
        "/api/v1/admin/settings/agent_skill_authoring",
        headers=ADMIN_HEADERS,
        json={"value": "true"},
    )
    assert res.status_code == 200, res.text


def _run_agent_saving(client, **skill_args):
    setup_fake_model(client)
    create_agent(client, "lerner")
    create_setup(client, "skiller", mode="agent", model=None, root_agent="lerner")
    fake_llm.plan_tool_calls([("save_skill", skill_args)])
    return client.post("/api/v1/x/skiller", headers=API_HEADERS, json={"question": "merke das"})


def test_agent_saves_inactive_skill_draft(client):
    _enable(client)
    res = _run_agent_saving(
        client,
        name="rechnungspruefung",
        description="Prüft eingehende Rechnungen",
        instructions="1. Betrag prüfen 2. Freigabe einholen",
    )
    assert res.status_code == 200, res.text

    skills = client.get(SKILLS, headers=ADMIN_HEADERS).json()
    skill = next(s for s in skills if s["name"] == "rechnungspruefung")
    assert skill["active"] is False  # draft — needs admin activation
    assert skill["items"][0]["type"] == "prompt"
    assert skill["items"][0]["content"] == "1. Betrag prüfen 2. Freigabe einholen"


def test_skill_authoring_disabled_by_default(client):
    res = _run_agent_saving(client, name="geheim", instructions="x")  # no _enable
    assert res.status_code == 200
    skills = client.get(SKILLS, headers=ADMIN_HEADERS).json()
    assert all(s["name"] != "geheim" for s in skills)  # tool not offered → no draft created
