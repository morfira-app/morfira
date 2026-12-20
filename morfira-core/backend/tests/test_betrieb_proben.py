"""K2/K3: try out a model and a channel before relying on them.

Both probes follow the MCP test (`app/tools/mcp.py`): a failed attempt is a
**result** (`{ok: false, error}`), not a server error. The reason is in the response — it is
the whole point of the exercise.
"""

import pytest

from tests import fake_llm, fake_notify
from tests.conftest import ADMIN_HEADERS
from tests.test_openai_gateway import setup_fake_model
from tests.test_tool_calling import register_plugin


def _model_id(client, name: str = "test-model") -> str:
    models = client.get("/api/v1/admin/models", headers=ADMIN_HEADERS).json()
    return next(m["id"] for m in models if m["name"] == name)


def _channel(client, name: str, plugin: str) -> str:
    response = client.post(
        "/api/v1/admin/channels",
        headers=ADMIN_HEADERS,
        json={"name": name, "plugin": plugin, "events": ["*"]},
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


# --- K2: Modell testen ---------------------------------------------------------------


def test_modell_probe_meldet_erfolg(client):
    setup_fake_model(client)
    response = client.post(f"/api/v1/admin/models/{_model_id(client)}/test", headers=ADMIN_HEADERS)
    assert response.status_code == 200, response.text
    assert response.json()["ok"] is True
    # The provider was really contacted — otherwise the test would only check the route.
    assert fake_llm.call_count == 1
    assert fake_llm.received["messages"][-1][1] == "ping"


def test_modell_probe_nennt_den_grund_statt_zu_werfen(client, monkeypatch):
    """The actual value: `complete()` normalizes every provider error to
    “LLM call failed” and throws the reason away. A probe that did that too would be useless."""
    setup_fake_model(client)

    async def abgelehnt(self, request):
        raise RuntimeError("401 Unauthorized: invalid api key")

    monkeypatch.setattr(fake_llm.FakeLlmProvider, "complete", abgelehnt)

    response = client.post(f"/api/v1/admin/models/{_model_id(client)}/test", headers=ADMIN_HEADERS)
    # No 502: the attempt ran, its outcome is the response.
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["ok"] is False
    assert "invalid api key" in body["error"]


def test_modell_probe_kennt_das_modell_nicht(client):
    response = client.post(
        "/api/v1/admin/models/00000000-0000-0000-0000-000000000000/test", headers=ADMIN_HEADERS
    )
    assert response.status_code == 404


def test_modell_probe_braucht_den_admin_schluessel(client):
    setup_fake_model(client)
    response = client.post(f"/api/v1/admin/models/{_model_id(client)}/test")
    assert response.status_code == 401


# --- K3: Kanal testen ----------------------------------------------------------------


def test_kanal_probe_stellt_zu(client):
    register_plugin(client, "fake-notifier", "notifier", "tests.fake_notify", "FakeNotifier")
    channel_id = _channel(client, "probe-kanal", "fake-notifier")

    response = client.post(f"/api/v1/admin/channels/{channel_id}/test", headers=ADMIN_HEADERS)
    assert response.status_code == 200, response.text
    assert response.json() == {"ok": True}

    assert len(fake_notify.notified) == 1
    event, payload, _config = fake_notify.notified[0]
    assert event == "test"
    assert payload["channel"] == "probe-kanal"


def test_kanal_probe_umgeht_den_ereignis_filter(client):
    """A channel with a narrow event list is exactly the one you are unsure about —
    if the test went through the filter, it could never be tried out."""
    register_plugin(client, "fake-notifier", "notifier", "tests.fake_notify", "FakeNotifier")
    response = client.post(
        "/api/v1/admin/channels",
        headers=ADMIN_HEADERS,
        json={"name": "eng", "plugin": "fake-notifier", "events": ["budget.exhausted"]},
    )
    channel_id = response.json()["id"]

    assert client.post(
        f"/api/v1/admin/channels/{channel_id}/test", headers=ADMIN_HEADERS
    ).json() == {"ok": True}
    assert len(fake_notify.notified) == 1


def test_kanal_probe_meldet_nicht_geladenes_plugin(client):
    """The most common real case — and the only one the operator can fix themselves.

    Since ADR-070 Core rejects an **unknown** plugin name already on creation; an
    installed plugin that does not load remains the probe's case."""
    register_plugin(client, "gibt-es-nicht", "notifier", "tests.gibt_es_nicht", "Fehlt")
    channel_id = _channel(client, "ohne-plugin", "gibt-es-nicht")

    response = client.post(f"/api/v1/admin/channels/{channel_id}/test", headers=ADMIN_HEADERS)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["ok"] is False
    assert "gibt-es-nicht" in body["error"]


def test_kanal_probe_meldet_den_zustellfehler(client, monkeypatch):
    register_plugin(client, "fake-notifier", "notifier", "tests.fake_notify", "FakeNotifier")
    channel_id = _channel(client, "kaputt", "fake-notifier")

    async def scheitert(self, event, payload, channel_config):
        raise RuntimeError("Connection refused: mail.local:25")

    monkeypatch.setattr(fake_notify.FakeNotifier, "send", scheitert)

    body = client.post(f"/api/v1/admin/channels/{channel_id}/test", headers=ADMIN_HEADERS).json()
    assert body["ok"] is False
    assert "Connection refused" in body["error"]


def test_kanal_probe_kennt_den_kanal_nicht(client):
    response = client.post(
        "/api/v1/admin/channels/00000000-0000-0000-0000-000000000000/test", headers=ADMIN_HEADERS
    )
    assert response.status_code == 404


def test_kanal_probe_braucht_den_admin_schluessel(client):
    register_plugin(client, "fake-notifier", "notifier", "tests.fake_notify", "FakeNotifier")
    channel_id = _channel(client, "geschuetzt", "fake-notifier")
    assert client.post(f"/api/v1/admin/channels/{channel_id}/test").status_code == 401


# --- The change to `emit_event` must not have broken anything --------------------------


@pytest.mark.parametrize("plugin", ["fake-notifier", "gibt-es-nicht"])
def test_ereignis_stirbt_nicht_am_empfaenger(client, plugin):
    """`send_via_channel` now throws when the plugin is not loaded — `emit_event` must
    keep swallowing that, otherwise one broken channel tears down the whole dispatch."""
    import asyncio

    from app.autonomy.events import emit_event

    register_plugin(client, "fake-notifier", "notifier", "tests.fake_notify", "FakeNotifier")
    # Installed but does not load (ADR-070: an unknown name would not even get this far).
    register_plugin(client, "gibt-es-nicht", "notifier", "tests.gibt_es_nicht", "Fehlt")
    _channel(client, f"kanal-{plugin}", plugin)

    asyncio.get_event_loop_policy().new_event_loop().run_until_complete(
        emit_event("approval.requested", {"x": 1})
    )
    # No blow-up; the loaded channel delivered, the other did not.
    assert len(fake_notify.notified) == (1 if plugin == "fake-notifier" else 0)
