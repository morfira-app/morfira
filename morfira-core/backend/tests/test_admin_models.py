"""Admin model CRUD: keys write-only, changes apply without restart."""

from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_openai_gateway import CHAT_URL, setup_fake_model

MODELS_URL = "/api/v1/admin/models"


def test_api_key_is_write_only(client):
    created = setup_fake_model(client, api_key="topsecret")
    assert created["has_api_key"] is True
    assert "api_key" not in created
    listed = client.get(MODELS_URL, headers=ADMIN_HEADERS).json()
    assert all("api_key" not in row for row in listed)
    assert "topsecret" not in client.get(MODELS_URL, headers=ADMIN_HEADERS).text


def test_update_without_key_keeps_key(client):
    created = setup_fake_model(client, api_key="keep-me")
    response = client.put(
        f"{MODELS_URL}/{created['id']}",
        headers=ADMIN_HEADERS,
        json={"temperature_default": 0.5},
    )
    assert response.status_code == 200
    assert response.json()["has_api_key"] is True
    client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "test-model", "messages": [{"role": "user", "content": "x"}]},
    )
    assert fake_llm.received["api_key"] == "keep-me"
    assert fake_llm.received["temperature"] == 0.5


def test_clear_api_key(client):
    created = setup_fake_model(client, api_key="gone-soon")
    response = client.put(
        f"{MODELS_URL}/{created['id']}", headers=ADMIN_HEADERS, json={"api_key": ""}
    )
    assert response.json()["has_api_key"] is False


def test_duplicate_model_name(client):
    setup_fake_model(client)
    response = client.post(
        MODELS_URL,
        headers=ADMIN_HEADERS,
        json={"name": "test-model", "provider": "fake-llm", "litellm_model": "fake/x"},
    )
    assert response.status_code == 409
    assert response.json()["code"] == "MODEL_EXISTS"


def test_delete_model_takes_effect_immediately(client):
    created = setup_fake_model(client)
    assert client.delete(f"{MODELS_URL}/{created['id']}", headers=ADMIN_HEADERS).status_code == 204
    response = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "test-model", "messages": [{"role": "user", "content": "x"}]},
    )
    assert response.status_code == 404


def test_deactivate_model(client):
    created = setup_fake_model(client)
    client.put(f"{MODELS_URL}/{created['id']}", headers=ADMIN_HEADERS, json={"active": False})
    response = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "test-model", "messages": [{"role": "user", "content": "x"}]},
    )
    assert response.status_code == 404


def test_missing_provider_plugin_returns_503(client):
    client.post(
        MODELS_URL,
        headers=ADMIN_HEADERS,
        json={"name": "orphan", "provider": "not-loaded", "litellm_model": "x/y"},
    )
    response = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "orphan", "messages": [{"role": "user", "content": "x"}]},
    )
    assert response.status_code == 503
    assert response.json()["code"] == "PROVIDER_NOT_AVAILABLE"
