"""Skills: prompt items in the system prompt, tool bundles, versioning."""

from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS, versions_of
from tests.test_knowledge_api import setup_collection, upload_text
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

SKILLS_URL = "/api/v1/admin/skills"


def create_skill(client, name: str, items: list[dict]) -> dict:
    response = client.post(SKILLS_URL, headers=ADMIN_HEADERS, json={"name": name, "items": items})
    assert response.status_code == 201, response.text
    return response.json()


def test_skill_prompts_enter_system_prompt(client):
    setup_fake_model(client)
    create_skill(
        client,
        "hoeflichkeit",
        [
            {"type": "prompt", "content": "Antworte immer höflich."},
            {"type": "example", "content": "Frage: Hi → Antwort: Guten Tag!"},
        ],
    )
    create_setup(client, "polite", mode="passthrough", skills=["hoeflichkeit"])
    client.post("/api/v1/x/polite", headers=API_HEADERS, json={"question": "hi"})
    system = fake_llm.received["system"]
    assert "Antworte immer höflich." in system
    assert "Example:" in system and "Guten Tag!" in system


def test_skill_tool_ref_binds_tool(client):
    setup_collection(client, "docs")
    setup_fake_model(client)
    upload_text(client, "docs", "a.txt", "aaa skill-wissen")
    create_skill(
        client,
        "recherche",
        [
            {"type": "prompt", "content": "Recherchiere vor jeder Antwort."},
            {"type": "tool_ref", "content": "knowledge_search"},
        ],
    )
    # Tool comes ONLY via the skill; collection via the catalog default_config.
    tools = client.get("/api/v1/admin/tools", headers=ADMIN_HEADERS).json()
    ks = next(t for t in tools if t["name"] == "knowledge_search")
    client.put(
        f"/api/v1/admin/tools/{ks['id']}",
        headers=ADMIN_HEADERS,
        json={"default_config": {"collection": "docs"}},
    )
    create_setup(client, "researcher", mode="tool_calling", skills=["recherche"])
    fake_llm.plan_tool_calls([("knowledge_search", {"query": "aaa"})])
    response = client.post("/api/v1/x/researcher", headers=API_HEADERS, json={"question": "?"})
    body = response.json()
    assert body["tool_calls"][0]["tool"] == "knowledge_search"
    assert "skill-wissen" in body["answer"]


def test_skill_versioning_and_restore(client):
    created = create_skill(client, "v", [{"type": "prompt", "content": "Eins"}])
    client.put(
        f"{SKILLS_URL}/{created['id']}",
        headers=ADMIN_HEADERS,
        json={"items": [{"type": "prompt", "content": "Zwei"}]},
    )
    versions = client.get(f"{SKILLS_URL}/{created['id']}/versions", headers=ADMIN_HEADERS).json()
    assert [v["version"] for v in versions] == [2, 1]
    restored = client.post(
        f"{SKILLS_URL}/{created['id']}/versions/1/restore", headers=ADMIN_HEADERS
    ).json()
    assert restored["items"][0]["content"] == "Eins"


def test_delete_skill_erases_its_history(client):
    """A deleted skill otherwise leaves behind the full text of every earlier prompt building
    block."""
    created = create_skill(client, "wegwerf", [{"type": "prompt", "content": "Eins"}])
    client.put(
        f"{SKILLS_URL}/{created['id']}",
        headers=ADMIN_HEADERS,
        json={"items": [{"type": "prompt", "content": "Zwei"}]},
    )
    assert versions_of("skill", created["id"]) != []

    assert client.delete(f"{SKILLS_URL}/{created['id']}", headers=ADMIN_HEADERS).status_code == 204
    assert versions_of("skill", created["id"]) == []


def test_invalid_item_type_rejected(client):
    response = client.post(
        SKILLS_URL,
        headers=ADMIN_HEADERS,
        json={"name": "bad", "items": [{"type": "magic", "content": "x"}]},
    )
    assert response.status_code == 400


def test_duplicate_skill_rejected(client):
    create_skill(client, "dup", [])
    response = client.post(SKILLS_URL, headers=ADMIN_HEADERS, json={"name": "dup"})
    assert response.status_code == 409
