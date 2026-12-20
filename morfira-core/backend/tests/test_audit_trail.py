"""Audit trail for configuration changes (audit S-14).

Core logged requests (`api_log`, with a retention period) and versioned entities
(`config_versions`) — but nothing that answers the first question after an incident: *Who* changed
*what* *when*? For a platform whose configuration decides which model sees which
data, that is the accountability duty under Art. 5(2) GDPR.

It is written in the middleware — **complete by construction**: A new route cannot forget the
entry. That is exactly what these tests check."""

from tests.conftest import ADMIN_HEADERS, API_HEADERS

AUDIT = "/api/v1/admin/audit"


def _trail(client) -> list[dict]:
    response = client.get(AUDIT, headers=ADMIN_HEADERS)
    assert response.status_code == 200, response.text
    return list(response.json())


def test_a_configuration_change_lands_in_the_trail(client):
    client.put("/api/v1/admin/settings/retriever_top_k", headers=ADMIN_HEADERS, json={"value": "7"})
    entry = next(e for e in _trail(client) if e["route"].endswith("retriever_top_k"))
    assert entry["method"] == "PUT"
    assert entry["status_code"] == 200
    assert entry["created_at"]


def test_reading_does_not_fill_the_trail(client):
    """A log that contains every list view does not get read."""
    client.get("/api/v1/admin/settings", headers=ADMIN_HEADERS)
    client.get("/api/v1/admin/collections", headers=ADMIN_HEADERS)
    assert [e for e in _trail(client) if e["method"] == "GET"] == []


def test_a_rejected_change_is_not_recorded_as_one(client):
    """A 4xx changed nothing — recording it as a change would make the trail useless."""
    client.put("/api/v1/admin/settings/gibt-es-nicht", headers=ADMIN_HEADERS, json={"value": "x"})
    assert [e for e in _trail(client) if "gibt-es-nicht" in e["route"]] == []


def test_end_user_writes_stay_out_of_the_configuration_trail(client):
    """Notes have their own history (`config_versions`). Two truths about the same
    operation would be worse than one — and the configuration trail would drown in everyday
    noise."""
    from tests.test_knowledge_api import setup_collection

    setup_collection(client)
    client.post(
        "/api/v1/notes",
        headers=API_HEADERS,
        json={"collection": "docs", "title": "Egal", "body_md": "Text"},
    )
    assert [e for e in _trail(client) if e["route"] == "/api/v1/notes"] == []


def test_the_query_string_travels_along(client):
    """`?permanent=true` is, for some calls, the actual statement."""
    setup = client.post(
        "/api/v1/admin/collections",
        headers=ADMIN_HEADERS,
        json={"name": "spur", "embedder_plugin": "none", "embedding_dim": 8},
    )
    assert setup.status_code in (201, 400, 422)
    client.put(
        "/api/v1/admin/settings/retriever_top_k?grund=test",
        headers=ADMIN_HEADERS,
        json={"value": "5"},
    )
    entry = next(e for e in _trail(client) if e["route"].endswith("retriever_top_k"))
    assert entry["detail"] == {"query": "grund=test"}
