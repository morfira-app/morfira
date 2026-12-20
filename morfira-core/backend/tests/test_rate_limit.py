from tests.conftest import ADMIN_HEADERS

SETTINGS_URL = "/api/v1/admin/settings"


def test_rate_limit_enforced_and_runtime_configurable(client):
    # Request 1: lower the admin group limit to 3/min at runtime.
    response = client.put(
        f"{SETTINGS_URL}/rate_limit_admin_per_minute",
        headers=ADMIN_HEADERS,
        json={"value": "3"},
    )
    assert response.status_code == 200

    # Requests 2 and 3 fill the window, request 4 must be rejected.
    assert client.get(SETTINGS_URL, headers=ADMIN_HEADERS).status_code == 200
    assert client.get(SETTINGS_URL, headers=ADMIN_HEADERS).status_code == 200
    blocked = client.get(SETTINGS_URL, headers=ADMIN_HEADERS)
    assert blocked.status_code == 429
    assert blocked.json()["code"] == "RATE_LIMITED"


def test_rate_limit_zero_disables(client):
    client.put(
        f"{SETTINGS_URL}/rate_limit_admin_per_minute",
        headers=ADMIN_HEADERS,
        json={"value": "0"},
    )
    for _ in range(10):
        assert client.get(SETTINGS_URL, headers=ADMIN_HEADERS).status_code == 200
