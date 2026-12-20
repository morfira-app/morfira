"""Chat history persistence via the gateway session_id extension.

Reading is done with the admin key: the conversations arise here via a key without
identity, and such histories belong to nobody whom an ordinary key could represent
(ADR-035). The ownership rule itself is checked by
`test_documents_sessions_memory_access.py`."""

from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_openai_gateway import CHAT_URL, setup_fake_model


def test_session_persists_exchange(client):
    setup_fake_model(client)
    client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={
            "model": "test-model",
            "messages": [{"role": "user", "content": "Merk dir das"}],
            "session_id": "sess-1",
        },
    )
    rows = client.get("/api/v1/sessions/sess-1", headers=ADMIN_HEADERS).json()
    assert len(rows) == 2
    by_role = {row["role"]: row for row in rows}
    assert by_role["user"]["content"] == "Merk dir das"
    assert by_role["assistant"]["content"] == "echo: Merk dir das"
    assert by_role["assistant"]["tokens_in"] == 7
    assert by_role["assistant"]["tokens_out"] == 5


def test_streaming_persists_session(client):
    setup_fake_model(client)
    with client.stream(
        "POST",
        CHAT_URL,
        headers=API_HEADERS,
        json={
            "model": "test-model",
            "messages": [{"role": "user", "content": "Stream"}],
            "stream": True,
            "session_id": "sess-stream",
        },
    ) as response:
        for _ in response.iter_lines():
            pass
    rows = client.get("/api/v1/sessions/sess-stream", headers=ADMIN_HEADERS).json()
    by_role = {row["role"]: row for row in rows}
    assert by_role["assistant"]["content"] == "echo: Stream"


def test_no_session_no_persistence(client):
    setup_fake_model(client)
    client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "test-model", "messages": [{"role": "user", "content": "x"}]},
    )
    assert client.get("/api/v1/sessions/sess-none", headers=ADMIN_HEADERS).json() == []


def test_delete_session(client):
    setup_fake_model(client)
    client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={
            "model": "test-model",
            "messages": [{"role": "user", "content": "x"}],
            "session_id": "sess-del",
        },
    )
    assert client.delete("/api/v1/sessions/sess-del", headers=ADMIN_HEADERS).status_code == 204
    assert client.get("/api/v1/sessions/sess-del", headers=ADMIN_HEADERS).json() == []
