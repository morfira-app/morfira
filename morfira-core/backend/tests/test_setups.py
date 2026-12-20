"""Setups: dynamic endpoints, mode cascade, versioning/restore,
OpenAI model mapping (Phase 5 acceptance)."""

import json

from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS, versions_of
from tests.test_knowledge_api import setup_collection, upload_text
from tests.test_openai_gateway import setup_fake_model

SETUPS_URL = "/api/v1/admin/setups"


def create_setup(client, slug: str, **overrides) -> dict:
    body = {
        "slug": slug,
        "name": slug,
        "mode": "rag",
        "model": "test-model",
        "prompts": [],
        "collections": [],
        **overrides,
    }
    response = client.post(SETUPS_URL, headers=ADMIN_HEADERS, json=body)
    assert response.status_code == 201, response.text
    return response.json()


def _prepare_two_collections(client):
    setup_collection(client, "docs")
    client.post(
        "/api/v1/admin/collections",
        headers=ADMIN_HEADERS,
        json={"name": "other", "embedder_plugin": "fake-embedder", "embedding_dim": 8},
    )
    setup_fake_model(client)
    upload_text(client, "docs", "alpha.txt", "aaa abba accb: das Alpha-Dokument")
    upload_text(client, "other", "omega.txt", "zzz zyzy xzxz: das Omega-Dokument")


def test_two_setups_answer_differently(client):
    _prepare_two_collections(client)
    create_setup(
        client,
        "support",
        prompts=[{"type": "system", "content": "Du bist Support-Bot A."}],
        collections=[{"collection": "docs"}],
    )
    create_setup(
        client,
        "intern",
        prompts=[{"type": "system", "content": "Du bist Intern-Bot B."}],
        collections=[{"collection": "other"}],
    )

    first = client.post(
        "/api/v1/x/support", headers=API_HEADERS, json={"question": "aaa abba?"}
    ).json()
    assert first["sources"][0]["uri"] == "alpha.txt"
    assert "Support-Bot A" in fake_llm.received["system"]
    assert "Alpha-Dokument" in fake_llm.received["system"]

    second = client.post("/api/v1/x/intern", headers=API_HEADERS, json={"question": "zzz?"}).json()
    assert second["sources"][0]["uri"] == "omega.txt"
    assert "Intern-Bot B" in fake_llm.received["system"]
    assert "Omega-Dokument" in fake_llm.received["system"]


def test_setup_change_applies_without_restart(client):
    setup_fake_model(client)
    created = create_setup(
        client,
        "mutable",
        mode="passthrough",
        prompts=[{"type": "system", "content": "Version eins"}],
    )
    client.post("/api/v1/x/mutable", headers=API_HEADERS, json={"question": "hi"})
    assert "Version eins" in fake_llm.received["system"]

    client.put(
        f"{SETUPS_URL}/{created['id']}",
        headers=ADMIN_HEADERS,
        json={"prompts": [{"type": "system", "content": "Version zwei"}]},
    )
    client.post("/api/v1/x/mutable", headers=API_HEADERS, json={"question": "hi"})
    assert "Version zwei" in fake_llm.received["system"]


def test_versioning_and_restore(client):
    setup_fake_model(client)
    created = create_setup(
        client,
        "versioned",
        mode="passthrough",
        prompts=[{"type": "system", "content": "Version eins"}],
    )
    client.put(
        f"{SETUPS_URL}/{created['id']}",
        headers=ADMIN_HEADERS,
        json={"prompts": [{"type": "system", "content": "Version zwei"}]},
    )

    versions = client.get(f"{SETUPS_URL}/{created['id']}/versions", headers=ADMIN_HEADERS).json()
    assert [v["version"] for v in versions] == [2, 1]

    restored = client.post(
        f"{SETUPS_URL}/{created['id']}/versions/1/restore", headers=ADMIN_HEADERS
    )
    assert restored.status_code == 200
    assert restored.json()["prompts"][0]["content"] == "Version eins"

    client.post("/api/v1/x/versioned", headers=API_HEADERS, json={"question": "hi"})
    assert "Version eins" in fake_llm.received["system"]

    versions = client.get(f"{SETUPS_URL}/{created['id']}/versions", headers=ADMIN_HEADERS).json()
    assert versions[0]["version"] == 3
    assert versions[0]["created_by"] == "restore:v1"


def test_delete_setup_erases_its_history(client):
    """A deleted setup otherwise leaves its configuration history behind — prompts, model and
    guardrail settings of every earlier version, invisible to the API but in the DB."""
    setup_fake_model(client)
    created = create_setup(
        client, "wegwerf", prompts=[{"type": "system", "content": "geheime Anweisung"}]
    )
    client.put(
        f"{SETUPS_URL}/{created['id']}",
        headers=ADMIN_HEADERS,
        json={"prompts": [{"type": "system", "content": "geheime Anweisung, Fassung 2"}]},
    )
    assert versions_of("setup", created["id"]) != []

    assert client.delete(f"{SETUPS_URL}/{created['id']}", headers=ADMIN_HEADERS).status_code == 204
    assert versions_of("setup", created["id"]) == []


def test_get_single_version_snapshot(client):
    setup_fake_model(client)
    created = create_setup(
        client,
        "versioned2",
        mode="passthrough",
        prompts=[{"type": "system", "content": "Version eins"}],
    )
    client.put(
        f"{SETUPS_URL}/{created['id']}",
        headers=ADMIN_HEADERS,
        json={"prompts": [{"type": "system", "content": "Version zwei"}]},
    )
    # The single-version GET returns the snapshot content — for a diff-before-restore.
    res = client.get(f"{SETUPS_URL}/{created['id']}/versions/1", headers=ADMIN_HEADERS)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["version"] == 1
    assert body["snapshot"]["prompts"][0]["content"] == "Version eins"

    missing = client.get(f"{SETUPS_URL}/{created['id']}/versions/99", headers=ADMIN_HEADERS)
    assert missing.status_code == 404


def test_openai_model_maps_to_setup(client):
    _prepare_two_collections(client)
    create_setup(
        client,
        "mapped",
        prompts=[{"type": "system", "content": "Mapped-Setup"}],
        collections=[{"collection": "docs"}],
    )
    response = client.post(
        "/v1/chat/completions",
        headers=API_HEADERS,
        json={"model": "mapped", "messages": [{"role": "user", "content": "aaa?"}]},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["model"] == "mapped"
    assert body["sources"][0]["uri"] == "alpha.txt"
    assert "Mapped-Setup" in fake_llm.received["system"]

    models = client.get("/v1/models", headers=API_HEADERS).json()
    mapped = next(m for m in models["data"] if m["id"] == "mapped")
    assert mapped["owned_by"] == "morfira-core-setup"


def test_streaming_setup_endpoint(client):
    _prepare_two_collections(client)
    create_setup(client, "streamer", collections=[{"collection": "docs"}])
    events = []
    with client.stream(
        "POST",
        "/api/v1/x/streamer",
        headers=API_HEADERS,
        json={"question": "aaa?", "stream": True},
    ) as response:
        for line in response.iter_lines():
            if line.startswith("data: "):
                events.append(json.loads(line[6:]))
    types = [event["type"] for event in events]
    assert types[0] == "sources"
    assert "token" in types
    done = events[-1]
    assert done["type"] == "done"
    assert done["usage"]["total_tokens"] == 12


def test_unknown_and_inactive_setup_404(client):
    setup_fake_model(client)
    assert (
        client.post("/api/v1/x/nope", headers=API_HEADERS, json={"question": "x"}).status_code
        == 404
    )
    created = create_setup(client, "off", mode="passthrough")
    client.put(f"{SETUPS_URL}/{created['id']}", headers=ADMIN_HEADERS, json={"active": False})
    assert (
        client.post("/api/v1/x/off", headers=API_HEADERS, json={"question": "x"}).status_code == 404
    )


def test_agent_mode_without_agent_conflict(client):
    # Since Phase 7 the agent mode is available; without a root agent → 409.
    setup_fake_model(client)
    create_setup(client, "agentic", mode="agent")
    response = client.post("/api/v1/x/agentic", headers=API_HEADERS, json={"question": "x"})
    assert response.status_code == 409
    assert response.json()["code"] == "SETUP_WITHOUT_AGENT"


def test_invalid_mode_rejected(client):
    setup_fake_model(client)
    response = client.post(
        SETUPS_URL,
        headers=ADMIN_HEADERS,
        json={"slug": "bad", "name": "bad", "mode": "warp", "model": "test-model"},
    )
    assert response.status_code == 400


def test_setup_auth_modes(client):
    setup_fake_model(client)
    create_setup(client, "secured", mode="passthrough")
    assert client.post("/api/v1/x/secured", json={"question": "x"}).status_code == 401

    create_setup(client, "open", mode="passthrough", auth_mode="public")
    assert client.post("/api/v1/x/open", json={"question": "x"}).status_code == 200


def test_per_setup_rate_limit(client):
    setup_fake_model(client)
    create_setup(client, "limited", mode="passthrough", rate_limit=2)
    assert (
        client.post("/api/v1/x/limited", headers=API_HEADERS, json={"question": "1"}).status_code
        == 200
    )
    assert (
        client.post("/api/v1/x/limited", headers=API_HEADERS, json={"question": "2"}).status_code
        == 200
    )
    blocked = client.post("/api/v1/x/limited", headers=API_HEADERS, json={"question": "3"})
    assert blocked.status_code == 429


def test_missing_input_rejected(client):
    setup_fake_model(client)
    create_setup(client, "strict", mode="passthrough")
    response = client.post("/api/v1/x/strict", headers=API_HEADERS, json={})
    assert response.status_code == 400
    assert response.json()["code"] == "MISSING_INPUT"


def test_setup_without_model_conflict(client):
    create_setup(client, "modelless", mode="passthrough", model=None)
    response = client.post("/api/v1/x/modelless", headers=API_HEADERS, json={"question": "x"})
    assert response.status_code == 409
    assert response.json()["code"] == "SETUP_WITHOUT_MODEL"


def test_session_persistence_via_setup(client):
    setup_fake_model(client)
    create_setup(client, "remember", mode="passthrough")
    client.post(
        "/api/v1/x/remember",
        headers=API_HEADERS,
        json={"question": "merken", "session_id": "setup-sess"},
    )
    rows = client.get("/api/v1/sessions/setup-sess", headers=ADMIN_HEADERS).json()
    by_role = {row["role"]: row for row in rows}
    assert by_role["assistant"]["model"] == "remember"
