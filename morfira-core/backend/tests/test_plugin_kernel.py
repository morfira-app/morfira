"""Plugin kernel: seeding, toggle without restart, failure isolation."""

import importlib.util

import pytest

from app.pluginkernel.registry import get_plugin_registry
from tests.conftest import ADMIN_HEADERS

URL = "/api/v1/admin/plugins"


def _plugin(client, name: str) -> dict:
    rows = client.get(URL, headers=ADMIN_HEADERS).json()
    return next(row for row in rows if row["name"] == name)


def test_seeded_plugins_are_loaded(client):
    rows = client.get(URL, headers=ADMIN_HEADERS).json()
    by_name = {row["name"]: row for row in rows}
    assert by_name["plaintext_parser"]["loaded"] is True
    assert by_name["plaintext_parser"]["last_error"] is None
    assert by_name["http_request"]["loaded"] is True
    registry = get_plugin_registry()
    assert registry.get_tool("http_request") is not None
    parser_types = {type(parser).__name__ for parser in registry.parsers()}
    assert {"PlaintextParser", "MarkdownParser", "PdfParser"} <= parser_types


def test_toggle_plugin_without_restart(client):
    row = _plugin(client, "http_request")

    deactivated = client.put(
        f"{URL}/{row['id']}", headers=ADMIN_HEADERS, json={"active": False}
    ).json()
    assert deactivated["loaded"] is False
    assert get_plugin_registry().get_tool("http_request") is None

    reactivated = client.put(
        f"{URL}/{row['id']}", headers=ADMIN_HEADERS, json={"active": True}
    ).json()
    assert reactivated["loaded"] is True
    assert get_plugin_registry().get_tool("http_request") is not None


def test_broken_plugin_is_isolated(client):
    response = client.post(
        URL,
        headers=ADMIN_HEADERS,
        json={
            "name": "broken",
            "type": "tool",
            "module_path": "module_that_does_not_exist",
            "entrypoint": "Nope",
        },
    )
    assert response.status_code == 201
    body = response.json()
    assert body["loaded"] is False
    assert body["last_error"]
    # Other plugins keep working, the app stays healthy.
    assert get_plugin_registry().get_tool("http_request") is not None
    assert client.get("/health").status_code == 200


def test_contract_violation_is_reported(client):
    response = client.post(
        URL,
        headers=ADMIN_HEADERS,
        json={
            "name": "wrong_contract",
            "type": "tool",
            "module_path": "plaintext_parser",
            "entrypoint": "PlaintextParser",
        },
    )
    body = response.json()
    assert body["loaded"] is False
    assert "contract" in body["last_error"].lower()


def test_unknown_contract_type_rejected(client):
    response = client.post(
        URL,
        headers=ADMIN_HEADERS,
        json={"name": "x", "type": "warp_drive", "module_path": "x", "entrypoint": "X"},
    )
    assert response.status_code == 400
    assert response.json()["code"] == "UNKNOWN_CONTRACT_TYPE"


def test_duplicate_name_rejected(client):
    response = client.post(
        URL,
        headers=ADMIN_HEADERS,
        json={
            "name": "http_request",
            "type": "tool",
            "module_path": "http_request_tool",
            "entrypoint": "HttpRequestTool",
        },
    )
    assert response.status_code == 409
    assert response.json()["code"] == "PLUGIN_EXISTS"


def test_delete_plugin(client):
    created = client.post(
        URL,
        headers=ADMIN_HEADERS,
        json={"name": "tmp", "type": "tool", "module_path": "nope", "entrypoint": "X"},
    ).json()
    assert client.delete(f"{URL}/{created['id']}", headers=ADMIN_HEADERS).status_code == 204
    names = {row["name"] for row in client.get(URL, headers=ADMIN_HEADERS).json()}
    assert "tmp" not in names


def test_reload_endpoint(client):
    response = client.post(f"{URL}/reload", headers=ADMIN_HEADERS)
    assert response.status_code == 200
    assert {row["name"] for row in response.json()} >= {"plaintext_parser", "http_request"}


# ── Active means loaded (ADR-023) ─────────────────────────────────────────────
#
# Until 2026-09 an activation stayed in place that the core could not load: the administration
# showed
# "active", `loaded` was false, and the error only came at the first call of the plugin. For an
# embedder that means: when saving a note, long after the decision.

COLLECTIONS = "/api/v1/admin/collections"


def _register_broken(client, name: str, *, active: bool) -> dict:
    return client.post(
        URL,
        headers=ADMIN_HEADERS,
        json={
            "name": name,
            "type": "embedder",
            "module_path": "module_that_does_not_exist",
            "entrypoint": "Nope",
            "active": active,
        },
    ).json()


def test_activating_an_unloadable_plugin_is_refused(client):
    row = _register_broken(client, "kaputt_inaktiv", active=False)
    assert row["active"] is False

    response = client.put(f"{URL}/{row['id']}", headers=ADMIN_HEADERS, json={"active": True})
    assert response.status_code == 422
    body = response.json()
    assert body["code"] == "PLUGIN_NOT_LOADABLE"
    # The reason is in the refusal, not only in the log.
    assert "module_that_does_not_exist" in body["message"]

    # And the state stays honest: inactive, not "active but dead".
    after = _plugin(client, "kaputt_inaktiv")
    assert after["active"] is False
    assert after["loaded"] is False
    assert after["last_error"]
    # The remaining plugins keep running, the instance stays healthy.
    assert get_plugin_registry().get_tool("http_request") is not None
    assert client.get("/health").status_code == 200


def test_registering_with_active_true_does_not_activate_what_cannot_load(client):
    """Creating succeeds (registering is documentation, ADR-001) — it does not become active."""
    body = _register_broken(client, "kaputt_aktiv", active=True)
    assert body["active"] is False
    assert body["loaded"] is False
    assert body["last_error"]


def test_collection_refuses_an_embedder_that_is_not_loaded(client):
    _register_broken(client, "embedder_ohne_modul", active=False)

    angelegt = client.post(
        COLLECTIONS,
        headers=ADMIN_HEADERS,
        json={
            "name": "mit-totem-embedder",
            "embedder_plugin": "embedder_ohne_modul",
            "embedding_dim": 8,
        },
    )
    assert angelegt.status_code == 422
    assert angelegt.json()["code"] == "EMBEDDER_NOT_AVAILABLE"

    # Not afterwards either: an existing collection does not accept the name.
    ok = client.post(
        COLLECTIONS,
        headers=ADMIN_HEADERS,
        json={
            "name": "mit-echtem-embedder",
            "embedder_plugin": "hash_embedder",
            "embedding_dim": 64,
        },
    )
    assert ok.status_code == 201
    umgestellt = client.put(
        f"{COLLECTIONS}/{ok.json()['id']}",
        headers=ADMIN_HEADERS,
        json={"embedder_plugin": "embedder_ohne_modul"},
    )
    assert umgestellt.status_code == 422
    assert umgestellt.json()["code"] == "EMBEDDER_NOT_AVAILABLE"


@pytest.mark.skipif(
    importlib.util.find_spec("sentence_transformers") is not None,
    reason="Abbild mit dem Extra local-embeddings: dann trägt das Plugin und darf aktiv sein",
)
def test_sentence_transformers_cannot_be_activated_without_its_library(client):
    """The plugin is shipped and seeded inactive; its dependency is not in the image. Until
    2026-09-13 it could be activated anyway, because the core only imports the plugin MODULE and
    loads the library only when embedding. The refusal must fall at the decision.
    """
    row = _plugin(client, "sentence_transformers")
    assert row["active"] is False

    antwort = client.put(f"{URL}/{row['id']}", headers=ADMIN_HEADERS, json={"active": True})
    assert antwort.status_code == 422
    body = antwort.json()
    assert body["code"] == "PLUGIN_NOT_LOADABLE"
    # The message names the missing dependency and the recommended way to fix it.
    assert "sentence-transformers" in body["message"]
    assert "embedder.yml" in body["message"]

    nachher = _plugin(client, "sentence_transformers")
    assert nachher["active"] is False
    assert nachher["loaded"] is False
