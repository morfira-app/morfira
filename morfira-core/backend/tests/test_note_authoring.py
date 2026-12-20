"""Wissensgraph W4: agent proposes a note draft (inactive) → human approves → retrievable."""

import asyncio

import tests.fake_llm as fake_llm
from app.agents.registry import ResolvedAgent
from app.agents.retrieval_tool import make_note_tool
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_knowledge_api import setup_collection
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup


def test_note_tool_requires_title_and_collection():
    agent = ResolvedAgent(id=None, name="a", parent_id=None, model_name="m", collections=("vault",))
    assert asyncio.run(make_note_tool(agent).run({"title": ""})).error is True

    no_collection = ResolvedAgent(id=None, name="a", parent_id=None, model_name="m")
    assert asyncio.run(make_note_tool(no_collection).run({"title": "X"})).error is True


def _retrieval_hits(client, query="aaa abba"):
    body = client.post(
        "/api/v1/admin/retrieval-test",
        headers=ADMIN_HEADERS,
        json={"collection": "vault", "query": query},
    ).json()
    return {hit["uri"] for hit in body["hits"]}


def test_agent_note_draft_is_inactive_until_approved(client):
    setup_collection(client, "vault")  # registers fake-embedder + collection
    setup_fake_model(client)
    client.put(
        "/api/v1/admin/settings/agent_note_authoring", headers=ADMIN_HEADERS, json={"value": "true"}
    )
    create_agent(client, "schreiber", collections=["vault"])
    create_setup(client, "schr", mode="agent", model=None, root_agent="schreiber")
    fake_llm.plan_tool_calls(
        [("write_note", {"title": "Geheimnis", "body_md": "aaa abba accb geheim"})]
    )

    res = client.post("/api/v1/x/schr", headers=API_HEADERS, json={"question": "notiere das"})
    assert res.status_code == 200, res.text

    # The draft exists but is NOT retrievable (not embedded yet).
    assert "note://geheimnis" not in _retrieval_hits(client)

    # Drafts are in the review queue, not in the knowledge list (K9).
    notes = client.get(
        "/api/v1/admin/notes?collection=vault&drafts=true", headers=ADMIN_HEADERS
    ).json()
    draft = next(note for note in notes if note["title"] == "Geheimnis")
    approved = client.post(f"/api/v1/admin/notes/{draft['id']}/approve", headers=ADMIN_HEADERS)
    assert approved.status_code == 200

    # After approval it is live and retrievable.
    assert "note://geheimnis" in _retrieval_hits(client)
