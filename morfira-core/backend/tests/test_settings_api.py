from app.db.settings_service import get_settings_service
from tests.conftest import ADMIN_HEADERS

SETTINGS_URL = "/api/v1/admin/settings"


def test_seeds_are_listed(client):
    response = client.get(SETTINGS_URL, headers=ADMIN_HEADERS)
    keys = {entry["key"] for entry in response.json()}
    assert "rate_limit_admin_per_minute" in keys
    assert "request_log_enabled" in keys


def test_liste_traegt_standard_und_einheit(client):
    """What the service knows must also come out of the response.

    Migration, seed and UI were each right on their own and together produced nothing: the
    service kept `default_value` and `unit` in the cache, `SettingOut` did not know them, and
    `response_model` threw them out again. No test stood on this stretch — one
    checked the database row, the other fed the UI by hand.
    """
    eintraege = {e["key"]: e for e in client.get(SETTINGS_URL, headers=ADMIN_HEADERS).json()}
    tage = eintraege["agent_run_retention_days"]
    assert tage["default_value"] == "90"
    assert tage["unit"] == "Tage"


def test_einzelantwort_traegt_sie_auch(client):
    """The PUT answers via the same model — the UI reads back from it."""
    antwort = client.put(
        f"{SETTINGS_URL}/agent_run_retention_days",
        headers=ADMIN_HEADERS,
        json={"value": "30"},
    )
    assert antwort.status_code == 200
    # The value is now 30, the default stays 90 — exactly this difference is what the editor shows.
    assert antwort.json()["value"] == "30"
    assert antwort.json()["default_value"] == "90"
    assert antwort.json()["unit"] == "Tage"


def test_update_applies_without_restart(client):
    response = client.put(
        f"{SETTINGS_URL}/rate_limit_default_per_minute",
        headers=ADMIN_HEADERS,
        json={"value": "999"},
    )
    assert response.status_code == 200
    assert response.json()["value"] == "999"
    # The running service reflects the change immediately (no restart).
    assert get_settings_service().get_int("rate_limit_default_per_minute") == 999


def test_update_unknown_key(client):
    response = client.put(f"{SETTINGS_URL}/nope", headers=ADMIN_HEADERS, json={"value": "1"})
    assert response.status_code == 404
    assert response.json()["code"] == "SETTING_NOT_FOUND"


def test_update_invalid_int(client):
    response = client.put(
        f"{SETTINGS_URL}/rate_limit_default_per_minute",
        headers=ADMIN_HEADERS,
        json={"value": "abc"},
    )
    assert response.status_code == 400
    assert response.json()["code"] == "INVALID_VALUE"


def test_update_invalid_bool(client):
    response = client.put(
        f"{SETTINGS_URL}/request_log_enabled",
        headers=ADMIN_HEADERS,
        json={"value": "maybe"},
    )
    assert response.status_code == 400


def test_typed_getters_defaults(client):
    service = get_settings_service()
    assert service.get_str("missing", "fallback") == "fallback"
    assert service.get_int("missing", 7) == 7
    assert service.get_bool("missing", True) is True
    assert service.get_json("missing", []) == []
    assert service.get_json("request_log_exclude_paths") == ["/health"]
