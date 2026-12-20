"""Setup recipes: list first-party blueprints + instantiate them into real setups."""

from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection
from tests.test_openai_gateway import setup_fake_model

RECIPES = "/api/v1/admin/setups/recipes"
SETUPS = "/api/v1/admin/setups"


def test_list_recipes_includes_first_party_blueprints(client):
    recipes = client.get(RECIPES, headers=ADMIN_HEADERS).json()
    keys = {r["key"] for r in recipes}
    assert {"faq_bot", "document_triage", "research_agent"} <= keys
    faq = next(r for r in recipes if r["key"] == "faq_bot")
    assert faq["needs_collection"] is True
    assert faq["mode"] == "rag"


def test_apply_passthrough_recipe_creates_setup(client):
    setup_fake_model(client)
    res = client.post(
        f"{RECIPES}/document_triage/apply",
        headers=ADMIN_HEADERS,
        json={"slug": "triage", "model": "test-model"},
    )
    assert res.status_code == 201, res.text
    setup = res.json()
    assert setup["slug"] == "triage"
    assert setup["mode"] == "passthrough"
    assert any(p["type"] == "system" for p in setup["prompts"])  # the recipe prompt is attached

    slugs = {s["slug"] for s in client.get(SETUPS, headers=ADMIN_HEADERS).json()}
    assert "triage" in slugs  # it is a real setup now


def test_apply_rag_recipe_binds_collection(client):
    setup_fake_model(client)
    setup_collection(client)  # creates "docs"
    res = client.post(
        f"{RECIPES}/faq_bot/apply",
        headers=ADMIN_HEADERS,
        json={"slug": "faq", "model": "test-model", "collection": "docs"},
    )
    assert res.status_code == 201, res.text
    setup = res.json()
    assert setup["mode"] == "rag"
    assert any(c["collection"] == "docs" for c in setup["collections"])


def test_apply_agent_recipe_wires_tool(client):
    setup_fake_model(client)
    res = client.post(
        f"{RECIPES}/research_agent/apply",
        headers=ADMIN_HEADERS,
        json={"slug": "researcher", "model": "test-model"},
    )
    assert res.status_code == 201, res.text
    setup = res.json()
    assert setup["mode"] == "tool_calling"
    assert any(t["tool"] == "knowledge_search" for t in setup["tools"])


def test_apply_rag_recipe_requires_collection(client):
    setup_fake_model(client)
    res = client.post(
        f"{RECIPES}/faq_bot/apply",
        headers=ADMIN_HEADERS,
        json={"slug": "faq2", "model": "test-model"},
    )
    assert res.status_code == 400


def test_apply_unknown_recipe_is_404(client):
    res = client.post(
        f"{RECIPES}/nope/apply", headers=ADMIN_HEADERS, json={"slug": "x", "model": "test-model"}
    )
    assert res.status_code == 404
