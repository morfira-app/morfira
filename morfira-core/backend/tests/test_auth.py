from tests.conftest import ADMIN_HEADERS, API_HEADERS

SETTINGS_URL = "/api/v1/admin/settings"


def test_missing_key_rejected(client):
    response = client.get(SETTINGS_URL)
    assert response.status_code == 401
    assert response.json()["code"] == "UNAUTHORIZED"


def test_wrong_key_rejected(client):
    response = client.get(SETTINGS_URL, headers={"X-Admin-Key": "wrong"})
    assert response.status_code == 401


def test_api_key_not_sufficient_for_admin(client):
    response = client.get(SETTINGS_URL, headers=API_HEADERS)
    assert response.status_code == 401


def test_admin_key_accepted(client):
    response = client.get(SETTINGS_URL, headers=ADMIN_HEADERS)
    assert response.status_code == 200


def test_admin_key_via_bearer(client):
    response = client.get(SETTINGS_URL, headers={"Authorization": "Bearer test-admin-key"})
    assert response.status_code == 200


# --- DB-managed keys + scopes (ADR-010) ---

KEYS_URL = "/api/v1/admin/api-keys"
SESSION_URL = "/api/v1/sessions/probe"  # require_api_key only


def _create_key(client, scopes: list[str], name: str = "k") -> str:
    response = client.post(KEYS_URL, headers=ADMIN_HEADERS, json={"name": name, "scopes": scopes})
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["key"].startswith("kih_")  # plaintext returned once
    return body["key"]


def test_db_api_key_grants_api_scope_only(client):
    key = _create_key(client, ["api"])
    assert client.get(SESSION_URL, headers={"X-API-Key": key}).status_code == 200
    # ... but not admin routes.
    assert client.get(SETTINGS_URL, headers={"X-API-Key": key}).status_code == 401


def test_db_admin_key_grants_admin(client):
    key = _create_key(client, ["admin", "api"], name="boss")
    assert client.get(SETTINGS_URL, headers={"X-Admin-Key": key}).status_code == 200


def test_db_key_via_bearer(client):
    key = _create_key(client, ["api"])
    assert client.get(SESSION_URL, headers={"Authorization": f"Bearer {key}"}).status_code == 200


def test_revoked_key_rejected(client):
    create = client.post(KEYS_URL, headers=ADMIN_HEADERS, json={"name": "tmp", "scopes": ["api"]})
    key_id = create.json()["id"]
    key = create.json()["key"]
    assert client.delete(f"{KEYS_URL}/{key_id}", headers=ADMIN_HEADERS).status_code == 204
    assert client.get(SESSION_URL, headers={"X-API-Key": key}).status_code == 401


def test_inactive_key_rejected(client):
    create = client.post(KEYS_URL, headers=ADMIN_HEADERS, json={"name": "off", "scopes": ["api"]})
    key_id = create.json()["id"]
    key = create.json()["key"]
    client.put(f"{KEYS_URL}/{key_id}", headers=ADMIN_HEADERS, json={"active": False})
    assert client.get(SESSION_URL, headers={"X-API-Key": key}).status_code == 401


def test_key_listing_never_exposes_secret(client):
    _create_key(client, ["api"], name="listed")
    rows = client.get(KEYS_URL, headers=ADMIN_HEADERS).json()
    assert rows and all("key" not in row and "key_hash" not in row for row in rows)


def test_invalid_scopes_rejected(client):
    response = client.post(
        KEYS_URL, headers=ADMIN_HEADERS, json={"name": "bad", "scopes": ["root"]}
    )
    assert response.status_code == 422


def test_every_scope_is_grantable(client):
    """Guard against the gap that prompted this test.

    `mcp` was introduced in `auth.py`, but the administration API maintained its own
    scope list — and nobody updated it. An MCP access could therefore only be created by hand in
    the database, that is, past every validation. A scope that is declared
    but cannot be granted is a dead scope."""
    from app.api import auth

    declared = {value for name, value in vars(auth).items() if name.startswith("SCOPE_")}
    assert declared == set(auth.KNOWN_SCOPES)

    for scope in sorted(declared):
        response = client.post(
            KEYS_URL, headers=ADMIN_HEADERS, json={"name": f"k-{scope}", "scopes": [scope]}
        )
        assert response.status_code == 201, f"{scope} nicht vergebbar: {response.text}"


def test_an_mcp_key_carries_its_groups(client):
    """The groups decide which documents the access sees — they must be settable
    **and** readable, otherwise nobody can judge what they have granted."""
    created = client.post(
        KEYS_URL,
        headers=ADMIN_HEADERS,
        json={"name": "partner", "scopes": ["mcp"], "principal_groups": ["vertrieb", "public"]},
    )
    assert created.status_code == 201, created.text
    assert created.json()["principal_groups"] == ["vertrieb", "public"]

    rows = client.get(KEYS_URL, headers=ADMIN_HEADERS).json()
    listed = next(r for r in rows if r["name"] == "partner")
    assert listed["principal_groups"] == ["vertrieb", "public"]


def test_groups_without_the_mcp_scope_are_rejected(client):
    """A field that stands there set and does nothing reads like a restriction
    that does not actually exist — `_apply_acl_scope` evaluates the groups only for `mcp`."""
    response = client.post(
        KEYS_URL,
        headers=ADMIN_HEADERS,
        json={"name": "irrefuehrend", "scopes": ["api"], "principal_groups": ["vertrieb"]},
    )
    assert response.status_code == 422


def test_dropping_the_mcp_scope_does_not_leave_groups_behind(client):
    """Otherwise the groups would hang on the key ineffective — and be live again immediately,
    as soon as someone grants `mcp` again."""
    created = client.post(
        KEYS_URL,
        headers=ADMIN_HEADERS,
        json={"name": "wechsler", "scopes": ["mcp"], "principal_groups": ["vertrieb"]},
    )
    key_id = created.json()["id"]

    downgrade = client.put(f"{KEYS_URL}/{key_id}", headers=ADMIN_HEADERS, json={"scopes": ["api"]})
    assert downgrade.status_code == 422

    # The honest way: clear the groups in the same step.
    both = client.put(
        f"{KEYS_URL}/{key_id}",
        headers=ADMIN_HEADERS,
        json={"scopes": ["api"], "principal_groups": []},
    )
    assert both.status_code == 200, both.text
    assert both.json()["principal_groups"] == []


def test_creating_keys_requires_admin(client):
    key = _create_key(client, ["api"])
    # An api-scoped key may not manage keys.
    assert client.get(KEYS_URL, headers={"X-API-Key": key}).status_code == 401
